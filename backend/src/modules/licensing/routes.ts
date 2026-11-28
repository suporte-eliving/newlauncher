import { asBool, asNumber, nowIso } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError, UnprocessableError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import {
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  requirePartnerOwner,
} from '../auth/guard.js';
import {
  enforceVpnPackageAllowed,
  revokeDeviceVpnAccess,
  upsertSignedVpnPolicy,
} from '../vpn/policy.js';
import { assertTenantPlanActive } from '../commercial/service.js';
import {
  applyAtomicCreditTransaction,
  computeCreditsForPlan,
  computeLicenseExpiry,
  type LicensePlanType,
} from './service.js';

const VALID_PLANS: LicensePlanType[] = ['MONTHLY', 'ANNUAL', 'LIFETIME', 'TRIAL'];

export function registerLicensingRoutes(router: MiniRouter, app: AppContext): void {
  // POST /api/v1/master/credits/grant (com idempotency_key obrigatório)
  router.post('/api/v1/master/credits/grant', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const tenantId = requireString(ctx.body, 'tenant_id', 'tenant_id');
    const amount = optionalNumber(ctx.body, 'amount');
    const idempotencyKey =
      optionalString(ctx.body, 'idempotency_key') ??
      String(ctx.headers['x-idempotency-key'] ?? '').trim();

    if (!idempotencyKey) {
      throw new BadRequestError('idempotency_key é obrigatório para distribuição de créditos.');
    }
    if (amount === null || !Number.isInteger(amount) || amount <= 0) {
      throw new BadRequestError('amount deve ser um número inteiro positivo de créditos.');
    }

    const notes = optionalString(ctx.body, 'notes') ?? 'Créditos distribuídos pelo Painel Master';
    const result = await applyAtomicCreditTransaction(app, {
      tenantId,
      actorUserId: master.id,
      idempotencyKey,
      type: 'GRANT',
      delta: amount,
      referenceType: 'master_grant',
      referenceId: tenantId,
      notes,
    });

    if (!result.idempotentReplay) {
      await recordAuditLog(app.db, {
        actorUserId: master.id,
        actorRole: master.role,
        targetTenantId: tenantId,
        action: 'GRANT_CREDITS',
        entityType: 'reseller_profile',
        entityId: tenantId,
        justification:
          optionalString(ctx.body, 'justification') ??
          String(ctx.headers['x-audit-justification'] ?? notes),
        ipAddress: ctx.ip,
        after: { amount, balance_after: result.balanceAfter, idempotency_key: idempotencyKey },
      });
    }

    sendJson(
      ctx.res,
      result.idempotentReplay ? 200 : 201,
      {
        ...result.transaction,
        transaction: result.transaction,
        credit_balance: result.balanceAfter,
        idempotent_replay: result.idempotentReplay,
      },
    );
  });

  // GET /api/v1/partner/credits/transactions (restrito a reseller_owner)
  router.get('/api/v1/partner/credits/transactions', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const profile = await app.db.queryOne<{ credit_balance: number; unit_price_cents: number }>(
      'SELECT credit_balance, unit_price_cents FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );
    const rows = await app.db.query(
      'SELECT * FROM credit_transactions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200',
      [partner.tenantId],
    );
    sendJson(ctx.res, 200, rows, {
      credit_balance: asNumber(profile?.credit_balance, 0),
      unit_price_cents: asNumber(profile?.unit_price_cents, 1500),
      total: rows.length,
    });
  });

  // POST /api/v1/partner/credits/purchase (idempotência atômica; restrito a reseller_owner)
  router.post('/api/v1/partner/credits/purchase', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const amount = optionalNumber(ctx.body, 'amount');
    const idempotencyKey =
      optionalString(ctx.body, 'idempotency_key') ??
      String(ctx.headers['x-idempotency-key'] ?? '').trim();

    if (!idempotencyKey) {
      throw new BadRequestError('idempotency_key é obrigatório para compra de créditos.');
    }
    if (amount === null || !Number.isInteger(amount) || amount <= 0) {
      throw new BadRequestError('amount deve ser um número inteiro positivo.');
    }

    const result = await applyAtomicCreditTransaction(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      idempotencyKey,
      type: 'PURCHASE',
      delta: amount,
      referenceType: 'credit_purchase',
      referenceId: optionalString(ctx.body, 'payment_reference') ?? idempotencyKey,
      notes: optionalString(ctx.body, 'notes') ?? `Compra de ${amount} créditos`,
    });

    sendJson(ctx.res, result.idempotentReplay ? 200 : 201, {
      ...result.transaction,
      transaction: result.transaction,
      credit_balance: result.balanceAfter,
      idempotent_replay: result.idempotentReplay,
    });
  });

  // GET /api/v1/partner/licenses
  router.get('/api/v1/partner/licenses', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const licenses = await app.db.query<Record<string, unknown>>(
      `SELECT l.*, d.alias AS device_alias, c.name AS customer_name
       FROM licenses l
       LEFT JOIN devices d ON d.id = l.device_id AND d.tenant_id = l.tenant_id
       LEFT JOIN customers c ON c.id = l.customer_id AND c.tenant_id = l.tenant_id
       WHERE l.tenant_id = ?
       ORDER BY l.created_at DESC`,
      [partner.tenantId],
    );

    const enriched = [];
    for (const lic of licenses) {
      const ents = await app.db.query<Record<string, unknown>>(
        `SELECT le.*, a.name AS app_name, a.name AS application_name, a.package_name
         FROM license_entitlements le
         JOIN applications a ON a.id = le.application_id
         WHERE le.license_id = ? AND le.tenant_id = ?`,
        [String(lic.id), partner.tenantId],
      );
      enriched.push({
        ...lic,
        entitlements: ents.map((e) => ({
          ...e,
          is_primary_tv: asBool(e.is_primary_tv),
          vpn_authorized: asBool(e.vpn_authorized),
        })),
      });
    }

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  // POST /api/v1/partner/licenses (1 licença base por aparelho + 1 app comercial principal;
  // custo determinado EXCLUSIVAMENTE pelo plano — NUNCA aceita credits_override do cliente!)
  router.post('/api/v1/partner/licenses', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const deviceId = requireString(ctx.body, 'device_id', 'device_id');
    const planRaw = (optionalString(ctx.body, 'plan_type') ?? 'MONTHLY').toUpperCase() as LicensePlanType;
    if (!VALID_PLANS.includes(planRaw)) {
      throw new BadRequestError(`Plano inválido. Use: ${VALID_PLANS.join(', ')}.`);
    }

    const device = await findTenantResourceOr404<{ id: string; customer_id: string | null }>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    // [B-10] Valida customer_id contra acesso cross-tenant quando informado no body
    const explicitCustomerId = optionalString(ctx.body, 'customer_id');
    if (explicitCustomerId) {
      await findTenantResourceOr404(
        app.db,
        'customers',
        explicitCustomerId,
        partner,
        ctx.ip,
        'Cliente informado não encontrado.',
      );
    }

    const primaryAppId = optionalString(ctx.body, 'primary_application_id');
    const vpnAuthorized = optionalBoolean(ctx.body, 'vpn_authorized') ?? false;
    const idempotencyKey =
      (optionalString(ctx.body, 'idempotency_key') ??
        String(ctx.headers['x-idempotency-key'] ?? '').trim()) ||
      `lic:${partner.tenantId}:${deviceId}:${randomId()}`;

    let primaryApp: { id: string; package_name: string } | null = null;
    if (primaryAppId) {
      primaryApp = await app.db.queryOne<{ id: string; package_name: string }>(
        'SELECT id, package_name FROM applications WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)',
        [primaryAppId, partner.tenantId],
      );
      if (!primaryApp) {
        throw new NotFoundError('Aplicativo comercial principal não encontrado.');
      }
      if (vpnAuthorized) {
        await enforceVpnPackageAllowed(app, app.db, {
          packageName: primaryApp.package_name,
          tenantId: partner.tenantId,
          actorUserId: partner.id,
          deviceId,
          ipAddress: ctx.ip,
          contextAction: 'CREATE_LICENSE_PRIMARY_VPN',
        });
      }
    }

    // [B-08] Custo estritamente calculado no servidor pelo plano (sem credits_override!)
    // [v3.0/v3.1] Se o revendedor está em FIXED_PLAN ou TRIAL ativo, licença mensal/trial não exige créditos avulsos!
    const planSummary = await assertTenantPlanActive(app.db, partner.tenantId);
    const creditsRequired =
      (planSummary.billing_mode === 'FIXED_PLAN' || planSummary.billing_mode === 'TRIAL') &&
      (planRaw === 'MONTHLY' || planRaw === 'TRIAL')
        ? 0
        : computeCreditsForPlan(planRaw);
    const resellerProfile = await app.db.queryOne<{ default_offline_grace_hours: number }>(
      'SELECT default_offline_grace_hours FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );
    const offlineGraceHours =
      optionalNumber(ctx.body, 'offline_grace_hours') ??
      asNumber(resellerProfile?.default_offline_grace_hours, 72);

    const created = await app.db.transaction(async (tx) => {
      const existingTx = await tx.queryOne<{ reference_id: string | null; balance_after: number }>(
        'SELECT reference_id, balance_after FROM credit_transactions WHERE idempotency_key = ? AND tenant_id = ?',
        [idempotencyKey, partner.tenantId],
      );
      if (existingTx?.reference_id) {
        const existingLicense = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM licenses WHERE id = ? AND tenant_id = ?',
          [existingTx.reference_id, partner.tenantId],
        );
        if (existingLicense) {
          return {
            license: existingLicense,
            idempotentReplay: true,
            balanceAfter: asNumber(existingTx.balance_after, 0),
          };
        }
      }

      const licenseId = randomId();
      let balanceAfter: number | null = null;

      if (creditsRequired > 0) {
        const creditRes = await applyAtomicCreditTransaction(
          app,
          {
            tenantId: partner.tenantId,
            actorUserId: partner.id,
            idempotencyKey,
            type: 'CONSUME_LICENSE',
            delta: -creditsRequired,
            referenceType: 'license',
            referenceId: licenseId,
            notes: `Emissão de licença ${planRaw} para dispositivo ${deviceId}`,
          },
          tx,
        );
        balanceAfter = creditRes.balanceAfter;
      }

      const now = nowIso();
      const expiresAt = computeLicenseExpiry(planRaw);
      await tx.execute(
        `INSERT INTO licenses (
          id, tenant_id, device_id, customer_id, plan_type, status,
          starts_at, expires_at, offline_grace_hours, credits_charged, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`,
        [
          licenseId,
          partner.tenantId,
          deviceId,
          explicitCustomerId ?? device.customer_id,
          planRaw,
          now,
          expiresAt,
          offlineGraceHours,
          creditsRequired,
          now,
          now,
        ],
      );

      if (primaryApp) {
        await tx.execute(
          `INSERT INTO license_entitlements (
            id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [randomId(), licenseId, partner.tenantId, primaryApp.id, true, vpnAuthorized, now],
        );
      }

      const license = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM licenses WHERE id = ?',
        [licenseId],
      );
      return { license, idempotentReplay: false, balanceAfter };
    });

    sendJson(ctx.res, created.idempotentReplay ? 200 : 201, {
      ...(created.license ?? {}),
      license: created.license,
      credit_balance: created.balanceAfter,
      idempotent_replay: created.idempotentReplay,
    });
  });

  // POST /api/v1/partner/licenses/:id/suspend (suspende sem apagar dados do Android e revoga VPN)
  router.post('/api/v1/partner/licenses/:id/suspend', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const licenseId = ctx.params.id!;
    const lic = await findTenantResourceOr404<{ id: string; device_id: string; status: string }>(
      app.db,
      'licenses',
      licenseId,
      partner,
      ctx.ip,
      'Licença não encontrada.',
    );

    const now = nowIso();
    await app.db.execute(
      `UPDATE licenses SET status = 'SUSPENDED', updated_at = ? WHERE id = ? AND tenant_id = ?`,
      [now, lic.id, partner.tenantId],
    );
    await app.db.execute(
      `UPDATE devices SET online_status = 'BLOCKED', updated_at = ? WHERE id = ? AND tenant_id = ?`,
      [now, lic.device_id, partner.tenantId],
    );
    const vpnCleanup = await revokeDeviceVpnAccess(
      app.db,
      partner.tenantId,
      lic.device_id,
      'LICENSE_SUSPENDED',
    );
    const updated = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM licenses WHERE id = ?',
      [lic.id],
    );

    sendJson(ctx.res, 200, {
      ...(updated ?? {}),
      license_id: lic.id,
      status: 'SUSPENDED',
      android_data_preserved: true,
      vpn_revoked: vpnCleanup,
    });
  });

  // POST /api/v1/partner/licenses/:id/reactivate
  router.post('/api/v1/partner/licenses/:id/reactivate', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const licenseId = ctx.params.id!;
    const lic = await findTenantResourceOr404<{
      id: string;
      device_id: string;
      status: string;
      plan_type: LicensePlanType;
    }>(app.db, 'licenses', licenseId, partner, ctx.ip, 'Licença não encontrada.');

    if (lic.status === 'REVOKED') {
      throw new UnprocessableError('Licença revogada definitivamente não pode ser reativada.');
    }

    const now = nowIso();
    const renew = optionalBoolean(ctx.body, 'renew_period') ?? false;
    const newExpires = renew ? computeLicenseExpiry(lic.plan_type) : undefined;

    if (newExpires !== undefined) {
      await app.db.execute(
        `UPDATE licenses SET status = 'ACTIVE', expires_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
        [newExpires, now, lic.id, partner.tenantId],
      );
    } else {
      await app.db.execute(
        `UPDATE licenses SET status = 'ACTIVE', updated_at = ? WHERE id = ? AND tenant_id = ?`,
        [now, lic.id, partner.tenantId],
      );
    }

    await app.db.execute(
      `UPDATE devices SET online_status = 'OFFLINE', updated_at = ? WHERE id = ? AND tenant_id = ? AND online_status = 'BLOCKED'`,
      [now, lic.device_id, partner.tenantId],
    );

    const updated = await app.db.queryOne('SELECT * FROM licenses WHERE id = ?', [lic.id]);
    sendJson(ctx.res, 200, updated);
  });

  // POST /api/v1/partner/licenses/:id/transfer
  router.post('/api/v1/partner/licenses/:id/transfer', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const licenseId = ctx.params.id!;
    const targetDeviceId = requireString(ctx.body, 'target_device_id', 'target_device_id');

    const lic = await findTenantResourceOr404<{ id: string; device_id: string; status: string }>(
      app.db,
      'licenses',
      licenseId,
      partner,
      ctx.ip,
      'Licença não encontrada.',
    );
    await findTenantResourceOr404(
      app.db,
      'devices',
      targetDeviceId,
      partner,
      ctx.ip,
      'Dispositivo de destino não encontrado.',
    );

    await revokeDeviceVpnAccess(app.db, partner.tenantId, lic.device_id, 'LICENSE_TRANSFERRED');
    await app.db.execute(
      `UPDATE licenses SET device_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
      [targetDeviceId, nowIso(), lic.id, partner.tenantId],
    );

    const updated = await app.db.queryOne('SELECT * FROM licenses WHERE id = ?', [lic.id]);
    sendJson(ctx.res, 200, {
      transferred_from_device_id: lic.device_id,
      transferred_to_device_id: targetDeviceId,
      license: updated,
    });
  });

  // POST /api/v1/partner/licenses/:id/entitlements
  router.post('/api/v1/partner/licenses/:id/entitlements', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const licenseId = ctx.params.id!;
    const lic = await findTenantResourceOr404<{ id: string; device_id: string; status: string }>(
      app.db,
      'licenses',
      licenseId,
      partner,
      ctx.ip,
      'Licença não encontrada.',
    );

    const applicationId = optionalString(ctx.body, 'application_id');
    const explicitPackage = optionalString(ctx.body, 'package_name');
    const vpnAuthorized = optionalBoolean(ctx.body, 'vpn_authorized') ?? false;
    const isPrimaryTv = optionalBoolean(ctx.body, 'is_primary_tv') ?? false;
    const idempotencyKey =
      (optionalString(ctx.body, 'idempotency_key') ??
        String(ctx.headers['x-idempotency-key'] ?? '').trim()) ||
      `ent:${partner.tenantId}:${licenseId}:${applicationId ?? explicitPackage ?? randomId()}`;

    let appRow: { id: string; package_name: string; requires_extra_license: unknown } | null = null;
    if (applicationId) {
      appRow = await app.db.queryOne<{ id: string; package_name: string; requires_extra_license: unknown }>(
        'SELECT id, package_name, requires_extra_license FROM applications WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)',
        [applicationId, partner.tenantId],
      );
    }

    const packageToCheck = appRow?.package_name ?? explicitPackage;
    if (!packageToCheck) {
      throw new BadRequestError('Informe application_id ou package_name.');
    }

    // VALIDAÇÃO ABSOLUTA SMART VPN ANTES DE QUALQUER COBRANÇA OU PERSISTÊNCIA
    if (vpnAuthorized) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: packageToCheck,
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        deviceId: lic.device_id,
        ipAddress: ctx.ip,
        contextAction: 'ADD_LICENSE_ENTITLEMENT_VPN',
      });
    }

    if (!appRow) {
      throw new NotFoundError('Aplicativo não encontrado no catálogo do revendedor.');
    }

    const existingEnts = await app.db.query<{ id: string }>(
      `SELECT id FROM license_entitlements WHERE license_id = ? AND tenant_id = ? AND status = 'ACTIVE'`,
      [lic.id, partner.tenantId],
    );
    const shouldChargeExtra = !isPrimaryTv && (existingEnts.length >= 1 || asBool(appRow.requires_extra_license));

    const out = await app.db.transaction(async (tx) => {
      // [A-04] Evita duplicação de license_entitlements em replay de idempotency_key!
      const priorTx = await tx.queryOne<{ reference_id: string | null; balance_after: number }>(
        'SELECT reference_id, balance_after FROM credit_transactions WHERE idempotency_key = ? AND tenant_id = ?',
        [idempotencyKey, partner.tenantId],
      );
      if (priorTx?.reference_id) {
        const existingEnt = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM license_entitlements WHERE id = ? AND tenant_id = ?',
          [priorTx.reference_id, partner.tenantId],
        );
        if (existingEnt) {
          return {
            entitlement: {
              ...existingEnt,
              is_primary_tv: asBool(existingEnt.is_primary_tv),
              vpn_authorized: asBool(existingEnt.vpn_authorized),
            },
            vpn_policy: null,
            credit_balance: asNumber(priorTx.balance_after, 0),
            idempotent_replay: true,
          };
        }
      }

      const entId = randomId();
      let balanceAfter: number | null = null;
      if (shouldChargeExtra) {
        const creditRes = await applyAtomicCreditTransaction(
          app,
          {
            tenantId: partner.tenantId,
            actorUserId: partner.id,
            idempotencyKey,
            type: 'CONSUME_EXTRA_APP',
            delta: -1,
            referenceType: 'license_entitlement',
            referenceId: entId,
            notes: `Entitlement comercial adicional para pacote ${appRow!.package_name}`,
          },
          tx,
        );
        balanceAfter = creditRes.balanceAfter;
      }

      const now = nowIso();
      await tx.execute(
        `INSERT INTO license_entitlements (
          id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
        [entId, lic.id, partner.tenantId, appRow!.id, isPrimaryTv, vpnAuthorized, now],
      );

      let vpnPolicy: Record<string, unknown> | null = null;
      if (vpnAuthorized) {
        const latestVer = await tx.queryOne<{ cert_sha256: string }>(
          `SELECT cert_sha256 FROM application_versions
           WHERE application_id = ? AND status = 'ACTIVE'
           ORDER BY version_code DESC LIMIT 1`,
          [appRow!.id],
        );
        vpnPolicy = await upsertSignedVpnPolicy(app, tx, {
          tenantId: partner.tenantId,
          deviceId: lic.device_id,
          applicationId: appRow!.id,
          packageName: appRow!.package_name,
          certSha256: latestVer?.cert_sha256 ?? 'PENDING_APK_CERT',
          isPrimaryTv,
          actorUserId: partner.id,
          ipAddress: ctx.ip,
        });
      }

      return {
        entitlement: {
          id: entId,
          license_id: lic.id,
          tenant_id: partner.tenantId,
          application_id: appRow!.id,
          package_name: appRow!.package_name,
          is_primary_tv: isPrimaryTv,
          vpn_authorized: vpnAuthorized,
          extra_credit_charged: shouldChargeExtra ? 1 : 0,
          status: 'ACTIVE',
          created_at: now,
        },
        vpn_policy: vpnPolicy,
        credit_balance: balanceAfter,
        idempotent_replay: false,
      };
    });

    sendJson(ctx.res, out.idempotent_replay ? 200 : 201, out);
  });
}
