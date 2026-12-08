import crypto from 'node:crypto';
import {
  isPackageAntiBrickProtected,
  isPackageBlockedByPolicy,
} from '../../config/security-policy.js';
import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, asNumber, nowIso, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  decryptSensitive,
  encryptSensitive,
  randomId,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnprocessableError,
} from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalInt,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { findTenantResourceOr404, requirePartner } from '../auth/guard.js';
import { getCleanSummaryMapForDevices } from '../cleaner/service.js';
import { enqueueSyncConfigForDevices, issueSignedRemoteCommand } from '../commands/routes.js';
import {
  normalizeDeviceType,
  normalizeVpnOperationMode,
  VALID_VPN_OPERATION_MODES,
  type DeviceStorageTopApp,
  type VpnOperationMode,
} from '../diagnostics/analyzer.js';
import { enrichDeviceRowsBatch } from '../diagnostics/batch-enrichment.js';
import {
  assertAiAccessAllowed,
  getPartnerQuotaSummary,
  recordAiCustomerRegistrationsInTx,
} from '../commercial/monetization.js';
import {
  allocateUniquePixCentCode,
  assertFixedPlanHasClientSlot,
  assertTenantPlanActive,
  computeCustomerEffectivePixAmount,
  computeDueStatus,
  computeNextDueDate,
  deleteDeviceSafely,
  ensureCustomerPixCentCode,
  getTenantPlanSummary,
  markCustomerPaidAndAutoUnlock,
  normalizeDueDateInput,
  parseTenantPixConfig,
  reconcileStaleDevicesOffline,
  setDeviceLauncherLock,
} from '../commercial/service.js';
import { validateRemoteApkUrl } from '../vpn/isp-intelligence.js';
import { enforceVpnPackageAllowed } from '../vpn/policy.js';
import { dispatchCrmSyncEvent } from '../crm-sync/service.js';

const DEFAULT_LAUNCHER_APK_PATH = '/downloads/newlauncher-tv-v5.1.0-release.apk';
const ANDROID_PACKAGE_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

/**
 * Helper compartilhado por `PATCH /api/v1/partner/devices/:id/shield` e
 * `PATCH /api/v1/master/devices/:id/shield` (v5.0.0).
 * Valida proteção anti-brick + App de TV (422), persiste em `devices`, grava auditoria
 * e (quando `sync_now !== false`) enfileira `SET_DNS_SHIELD` / `QUARANTINE_APPS`.
 */
export async function applyDeviceShieldUpdate(
  app: AppContext,
  params: {
    device: Record<string, unknown>;
    tenantId: string;
    actorUserId: string;
    actorRole: string;
    ipAddress: string;
    body: Record<string, unknown>;
    auditAction: string;
    justification: string;
  },
): Promise<Record<string, unknown>> {
  const deviceId = String(params.device.id);
  const deviceType = normalizeDeviceType(params.device.device_type);
  const hasDnsShield = Object.prototype.hasOwnProperty.call(params.body, 'dns_shield_enabled');
  const hasQuarantineEnabled = Object.prototype.hasOwnProperty.call(
    params.body,
    'quarantine_enabled',
  );
  const hasQuarantinedPackages = Object.prototype.hasOwnProperty.call(
    params.body,
    'quarantined_packages',
  );
  const hasVpnOperationMode = Object.prototype.hasOwnProperty.call(
    params.body,
    'vpn_operation_mode',
  );

  if (
    !hasDnsShield &&
    !hasQuarantineEnabled &&
    !hasQuarantinedPackages &&
    !hasVpnOperationMode
  ) {
    throw new BadRequestError(
      'Informe ao menos um campo de blindagem: dns_shield_enabled, quarantine_enabled, quarantined_packages ou vpn_operation_mode.',
      'VALIDATION_ERROR',
    );
  }

  let nextVpnOperationMode: VpnOperationMode = normalizeVpnOperationMode(
    params.device.vpn_operation_mode,
  );
  if (hasVpnOperationMode) {
    const rawMode = optionalString(params.body, 'vpn_operation_mode');
    const upperMode = rawMode ? rawMode.toUpperCase() : '';
    if (!VALID_VPN_OPERATION_MODES.includes(upperMode as VpnOperationMode)) {
      throw new BadRequestError(
        `O campo 'vpn_operation_mode' deve ser um de: ${VALID_VPN_OPERATION_MODES.join(', ')}.`,
        'VALIDATION_ERROR',
      );
    }
    nextVpnOperationMode = upperMode as VpnOperationMode;
  }

  let nextDnsShield = asBool(params.device.dns_shield_enabled);
  if (hasDnsShield) {
    const parsed = optionalBoolean(params.body, 'dns_shield_enabled');
    if (parsed === null) {
      throw new BadRequestError(
        "O campo 'dns_shield_enabled' deve ser booleano (true/false).",
        'VALIDATION_ERROR',
      );
    }
    nextDnsShield = parsed;
  }

  let nextQuarantineEnabled = asBool(params.device.quarantine_enabled);
  if (hasQuarantineEnabled) {
    const parsed = optionalBoolean(params.body, 'quarantine_enabled');
    if (parsed === null) {
      throw new BadRequestError(
        "O campo 'quarantine_enabled' deve ser booleano (true/false).",
        'VALIDATION_ERROR',
      );
    }
    nextQuarantineEnabled = parsed;
  }

  let nextQuarantinedPackages = parseJsonSafe<string[]>(
    params.device.quarantined_packages_json,
    [],
  );
  if (hasQuarantinedPackages) {
    const cleaned = sanitizePackageList(params.body.quarantined_packages, 'quarantined_packages');
    if (cleaned.length > 100) {
      throw new BadRequestError(
        'Limite máximo de 100 pacotes em quarentena por dispositivo excedido.',
        'VALIDATION_ERROR',
      );
    }
    const extraProtected =
      typeof params.device.tv_app_package === 'string' && params.device.tv_app_package.trim()
        ? [params.device.tv_app_package.trim()]
        : [];
    for (const pkg of cleaned) {
      const check = isPackageAntiBrickProtected(pkg, app.policy, extraProtected);
      if (check.protected) {
        throw new UnprocessableError(check.reason, 'ANTI_BRICK_PACKAGE_FORBIDDEN', {
          package_name: pkg,
        });
      }
    }
    nextQuarantinedPackages = cleaned;
  }

  const now = nowIso();
  await app.db.execute(
    `UPDATE devices
     SET dns_shield_enabled = ?,
         quarantine_enabled = ?,
         quarantined_packages_json = ?,
         vpn_operation_mode = ?,
         updated_at = ?
     WHERE id = ? AND tenant_id = ?`,
    [
      nextDnsShield,
      nextQuarantineEnabled,
      JSON.stringify(nextQuarantinedPackages),
      nextVpnOperationMode,
      now,
      deviceId,
      params.tenantId,
    ],
  );

  const syncNow = optionalBoolean(params.body, 'sync_now') !== false;
  const issuedCommands: Array<Record<string, unknown>> = [];

  if (syncNow) {
    if (hasDnsShield) {
      const dnsCmd = await issueSignedRemoteCommand(app, {
        tenantId: params.tenantId,
        deviceId,
        actorUserId: params.actorUserId,
        ipAddress: params.ipAddress,
        body: {
          command_type: 'SET_DNS_SHIELD',
          payload: {
            enabled: nextDnsShield,
            dns_v4: app.config.dnsShieldServerIpv4,
            dns_v4_fallback: '1.1.1.1',
            apply_immediately: true,
          },
        },
      });
      issuedCommands.push(dnsCmd);
    }
    if (hasQuarantineEnabled || hasQuarantinedPackages) {
      const qCmd = await issueSignedRemoteCommand(app, {
        tenantId: params.tenantId,
        deviceId,
        actorUserId: params.actorUserId,
        ipAddress: params.ipAddress,
        body: {
          command_type: 'QUARANTINE_APPS',
          payload: {
            enabled: nextQuarantineEnabled,
            mode: 'REPLACE',
            packages: nextQuarantinedPackages,
            auto_block_known_risk: true,
          },
        },
      });
      issuedCommands.push(qCmd);
    }
    if (hasVpnOperationMode) {
      const syncCmd = await issueSignedRemoteCommand(app, {
        tenantId: params.tenantId,
        deviceId,
        actorUserId: params.actorUserId,
        ipAddress: params.ipAddress,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: {
            reason: 'VPN_OPERATION_MODE_CHANGED',
            vpn_operation_mode: nextVpnOperationMode,
          },
        },
      });
      issuedCommands.push(syncCmd);

      const tvPkg =
        typeof params.device.tv_app_package === 'string' && params.device.tv_app_package.trim()
          ? params.device.tv_app_package.trim()
          : null;
      if (
        nextVpnOperationMode === 'FIXED_24H' &&
        tvPkg &&
        !isPackageBlockedByPolicy(tvPkg, app.policy).blocked
      ) {
        try {
          await enforceVpnPackageAllowed(app, app.db, {
            packageName: tvPkg,
            tenantId: params.tenantId,
            actorUserId: params.actorUserId,
            deviceId,
            ipAddress: params.ipAddress,
            contextAction: 'SHIELD_FIXED_24H_ENABLE_TV_VPN',
          });
          const enableVpnCmd = await issueSignedRemoteCommand(app, {
            tenantId: params.tenantId,
            deviceId,
            actorUserId: params.actorUserId,
            ipAddress: params.ipAddress,
            body: {
              command_type: 'ENABLE_TV_VPN',
              payload: {
                package_name: tvPkg,
                reason: 'FIREVPN_FIXED_24H_MODE',
                vpn_operation_mode: 'FIXED_24H',
              },
            },
          });
          issuedCommands.push(enableVpnCmd);
        } catch {
          // Respeita regra P0 caso o pacote tenha sido adicionado a protected_applications no banco
        }
      }
    }
  }

  await recordAuditLog(app.db, {
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    targetTenantId: params.tenantId,
    action: params.auditAction,
    entityType: 'device',
    entityId: deviceId,
    justification: params.justification,
    ipAddress: params.ipAddress,
    before: {
      dns_shield_enabled: asBool(params.device.dns_shield_enabled),
      quarantine_enabled: asBool(params.device.quarantine_enabled),
      quarantined_packages: parseJsonSafe<string[]>(params.device.quarantined_packages_json, []),
      vpn_operation_mode: normalizeVpnOperationMode(params.device.vpn_operation_mode),
    },
    after: {
      dns_shield_enabled: nextDnsShield,
      quarantine_enabled: nextQuarantineEnabled,
      quarantined_packages: nextQuarantinedPackages,
      vpn_operation_mode: nextVpnOperationMode,
      sync_now: syncNow,
      issued_command_ids: issuedCommands.map((c) => c.id),
    },
  });

  return {
    device_id: deviceId,
    device_type: deviceType,
    vpn_operation_mode: nextVpnOperationMode,
    dns_shield_enabled: nextDnsShield,
    dns_shield_server_ready: app.config.dnsShieldEnabled,
    dns_shield_ipv4: app.config.dnsShieldServerIpv4,
    quarantine_enabled: nextQuarantineEnabled,
    quarantined_packages: nextQuarantinedPackages,
    quarantine_blocks_count: asNumber(params.device.quarantine_blocks_count, 0),
    sync_now: syncNow,
    issued_commands: issuedCommands,
    updated_at: now,
  };
}

function sanitizePackageList(raw: unknown, fieldName: string): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestError(
      `O campo '${fieldName}' deve ser uma lista (array) de pacotes.`,
      'VALIDATION_ERROR',
    );
  }
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new BadRequestError(
        `Todos os itens de '${fieldName}' devem ser textos (nomes de pacote).`,
        'VALIDATION_ERROR',
      );
    }
    const clean = item.trim();
    if (clean) unique.add(clean);
  }
  return Array.from(unique);
}

export function resolvePartnerQuickLinkOptions(app: AppContext): {
  publicBaseUrl: string;
  downloadApkUrl: string;
} {
  const publicBaseUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
  const downloadApkUrl =
    app.config.launcherApkDownloadUrl ?? `${publicBaseUrl}${DEFAULT_LAUNCHER_APK_PATH}`;
  return { publicBaseUrl, downloadApkUrl };
}

/**
 * Gera um código numérico criptograficamente aleatório de 6 dígitos (100000..999999)
 * garantindo unicidade global em `customers.quick_install_code` (inclusive sob PG16 FORCE RLS).
 */
export async function allocateUniqueQuickInstallCode(
  db: DbExecutor,
  excludeSet?: Set<string>,
): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (excludeSet?.has(code)) continue;
    const existing = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
      db.queryOne<{ id: string }>(
        'SELECT id FROM customers WHERE quick_install_code = ? LIMIT 1',
        [code],
      ),
    );
    if (!existing) {
      excludeSet?.add(code);
      return code;
    }
  }
  throw new ConflictError(
    'Não foi possível gerar um código de instalação único. Tente novamente.',
    'QUICK_INSTALL_CODE_EXHAUSTED',
  );
}

/**
 * Garante que um cliente existente possua `quick_install_code` de 6 dígitos persistido.
 */
export async function ensureCustomerQuickInstallCode(
  db: DbExecutor,
  tenantId: string,
  customerId: string,
  existingCode: unknown,
): Promise<string> {
  const current = typeof existingCode === 'string' ? existingCode.trim() : '';
  if (/^\d{6}$/.test(current)) {
    return current;
  }

  for (let retry = 0; retry < 3; retry++) {
    const code = await allocateUniqueQuickInstallCode(db);
    try {
      await db.execute(
        `UPDATE customers SET quick_install_code = ?
         WHERE id = ? AND tenant_id = ? AND (quick_install_code IS NULL OR quick_install_code = '')`,
        [code, customerId, tenantId],
      );
      const persisted = await db.queryOne<{ quick_install_code: string | null }>(
        'SELECT quick_install_code FROM customers WHERE id = ? AND tenant_id = ?',
        [customerId, tenantId],
      );
      if (persisted?.quick_install_code && /^\d{6}$/.test(persisted.quick_install_code)) {
        return persisted.quick_install_code;
      }
      return code;
    } catch {
      // Em caso de colisão rara por corrida no índice único, tenta novo código
    }
  }

  return allocateUniqueQuickInstallCode(db);
}

function formatCustomerForPartner(
  row: Record<string, unknown>,
  pepper: string,
  linkedDevices: Array<Record<string, unknown>> = [],
  pixOpts: { useUniqueCents: boolean; defaultAmountBrl: number } = {
    useUniqueCents: true,
    defaultAmountBrl: 35,
  },
  linkOpts: { publicBaseUrl: string; downloadApkUrl: string } = {
    publicBaseUrl: 'https://nossacidade.site',
    downloadApkUrl: `https://nossacidade.site${DEFAULT_LAUNCHER_APK_PATH}`,
  },
): Record<string, unknown> {
  const dueDay =
    row.billing_due_day !== null && row.billing_due_day !== undefined
      ? asNumber(row.billing_due_day, 0) || null
      : null;
  const nextDueIso = row.next_due_date ? toIsoStringSafe(row.next_due_date) : null;
  const dueInfo = computeDueStatus(nextDueIso, dueDay);

  const decryptedPassword = decryptSensitive(
    typeof row.tv_password_enc === 'string' ? row.tv_password_enc : null,
    pepper,
  );
  const decryptedDoc = decryptSensitive(
    typeof row.protected_doc_enc === 'string' ? row.protected_doc_enc : null,
    pepper,
  );

  const monthlyPriceBrl = asNumber(row.monthly_price_brl, pixOpts.defaultAmountBrl);
  const rawCent =
    row.pix_cent_code !== null && row.pix_cent_code !== undefined
      ? Math.floor(asNumber(row.pix_cent_code, 0))
      : null;
  const pixCentCode = rawCent && rawCent >= 1 && rawCent <= 99 ? rawCent : null;
  const effectivePixAmountBrl = computeCustomerEffectivePixAmount(
    monthlyPriceBrl,
    pixCentCode,
    pixOpts.useUniqueCents,
  );

  const rawQuickCode =
    typeof row.quick_install_code === 'string' && row.quick_install_code.trim()
      ? row.quick_install_code.trim()
      : null;
  const quickInstallUrl = rawQuickCode ? `${linkOpts.publicBaseUrl}/${rawQuickCode}` : null;
  const directApkUrl = rawQuickCode ? `${linkOpts.publicBaseUrl}/b/${rawQuickCode}` : null;
  const shortApkUrl = `${linkOpts.publicBaseUrl}/tv`;

  const { tv_password_enc: _p, protected_doc_enc: _d, ...rest } = row;
  return {
    ...rest,
    full_name: row.name,
    quick_install_code: rawQuickCode,
    quick_install_url: quickInstallUrl,
    direct_apk_url: directApkUrl,
    short_apk_url: shortApkUrl,
    download_apk_url: linkOpts.downloadApkUrl,
    last_download_ip: (row.last_download_ip as string | null) ?? null,
    last_download_at: row.last_download_at ? toIsoStringSafe(row.last_download_at) : null,
    billing_due_day: dueDay,
    next_due_date: nextDueIso,
    monthly_price_brl: monthlyPriceBrl,
    pix_cent_code: pixCentCode,
    effective_pix_amount_brl: effectivePixAmountBrl,
    show_due_date_on_tv: row.show_due_date_on_tv !== undefined ? asBool(row.show_due_date_on_tv) : true,
    auto_lock_on_overdue: asBool(row.auto_lock_on_overdue),
    due_status: dueInfo.due_status,
    days_until_due: dueInfo.days_until_due,
    due_label: dueInfo.due_label,
    due_tone: dueInfo.due_tone,
    tv_username: (row.tv_username as string | null) ?? null,
    tv_password: decryptedPassword,
    protected_doc: decryptedDoc,
    has_protected_data: Boolean(row.tv_username || decryptedPassword || decryptedDoc),
    devices_count: linkedDevices.length > 0 ? linkedDevices.length : asNumber(row.devices_count, 0),
    devices: linkedDevices.map((d) => ({
      id: d.id,
      alias: d.alias,
      model: d.model,
      device_type: normalizeDeviceType(d.device_type),
      vpn_operation_mode: normalizeVpnOperationMode(d.vpn_operation_mode),
      local_ip: (d.local_ip as string | null) ?? null,
      public_ip: (d.public_ip as string | null) ?? null,
      online_status: d.online_status,
      vpn_status: d.vpn_status,
      launcher_locked: asBool(d.launcher_locked),
      lock_message: (d.lock_message as string | null) ?? null,
    })),
  };
}

export function registerPartnerRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // CLIENTES COMPLETOS v3.0/v3.2 (isolados estritamente por tenant_id do JWT!)
  // ===========================================================================
  const loadTenantPixOpts = async (tenantId: string) => {
    const t = await app.db.queryOne<{ pix_config_json: string | null }>(
      'SELECT pix_config_json FROM tenants WHERE id = ?',
      [tenantId],
    );
    const cfg = parseTenantPixConfig(t?.pix_config_json);
    return {
      useUniqueCents: cfg.use_unique_cents,
      defaultAmountBrl: cfg.default_amount_brl,
    };
  };

  router.get('/api/v1/partner/customers', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await reconcileStaleDevicesOffline(app.db, undefined, partner.tenantId);
    const pixOpts = await loadTenantPixOpts(partner.tenantId);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT c.*, (SELECT COUNT(*) FROM devices d WHERE d.customer_id = c.id AND d.tenant_id = c.tenant_id) AS devices_count
       FROM customers c
       WHERE c.tenant_id = ?
       ORDER BY c.created_at DESC`,
      [partner.tenantId],
    );

    const allDevices = await app.db.query<Record<string, unknown>>(
      `SELECT id, customer_id, alias, model, device_type, vpn_operation_mode, local_ip, public_ip, online_status, vpn_status, launcher_locked, lock_message
       FROM devices
       WHERE tenant_id = ? AND customer_id IS NOT NULL`,
      [partner.tenantId],
    );

    const devicesByCustomer = new Map<string, Array<Record<string, unknown>>>();
    for (const d of allDevices) {
      const cid = String(d.customer_id);
      const list = devicesByCustomer.get(cid) ?? [];
      list.push(d);
      devicesByCustomer.set(cid, list);
    }

    const linkOpts = resolvePartnerQuickLinkOptions(app);
    const enriched: Array<Record<string, unknown>> = [];
    for (const r of rows) {
      let rowEnriched = r;
      if (r.pix_cent_code === null || r.pix_cent_code === undefined) {
        const allocated = await ensureCustomerPixCentCode(
          app.db,
          partner.tenantId,
          String(r.id),
          r.pix_cent_code,
        );
        rowEnriched = { ...rowEnriched, pix_cent_code: allocated };
      }
      if (typeof r.quick_install_code !== 'string' || !/^\d{6}$/.test(r.quick_install_code.trim())) {
        const quickCode = await ensureCustomerQuickInstallCode(
          app.db,
          partner.tenantId,
          String(r.id),
          r.quick_install_code,
        );
        rowEnriched = { ...rowEnriched, quick_install_code: quickCode };
      }
      enriched.push(
        formatCustomerForPartner(
          rowEnriched,
          app.config.passwordPepper,
          devicesByCustomer.get(String(r.id)) ?? [],
          pixOpts,
          linkOpts,
        ),
      );
    }
    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  router.get('/api/v1/partner/customers/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const pixOpts = await loadTenantPixOpts(partner.tenantId);
    const linkOpts = resolvePartnerQuickLinkOptions(app);
    const customer = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'customers',
      ctx.params.id!,
      partner,
      ctx.ip,
      'Cliente não encontrado.',
    );
    const centCode = await ensureCustomerPixCentCode(
      app.db,
      partner.tenantId,
      String(customer.id),
      customer.pix_cent_code,
    );
    const quickCode = await ensureCustomerQuickInstallCode(
      app.db,
      partner.tenantId,
      String(customer.id),
      customer.quick_install_code,
    );
    const linked = await app.db.query<Record<string, unknown>>(
      `SELECT id, alias, model, device_type, vpn_operation_mode, local_ip, public_ip, online_status, vpn_status, launcher_locked, lock_message
       FROM devices WHERE tenant_id = ? AND customer_id = ?`,
      [partner.tenantId, String(customer.id)],
    );
    sendJson(
      ctx.res,
      200,
      formatCustomerForPartner(
        { ...customer, pix_cent_code: centCode, quick_install_code: quickCode },
        app.config.passwordPepper,
        linked,
        pixOpts,
        linkOpts,
      ),
    );
  });

  router.post('/api/v1/partner/customers', async (ctx) => {
    const partner = await requirePartner(app, ctx);

    // [v3.0/v3.1] Valida limite de clientes ativos no Plano Fixo / Trial (HTTP 409/403)
    await assertFixedPlanHasClientSlot(app.db, partner.tenantId);
    const pixOpts = await loadTenantPixOpts(partner.tenantId);

    const name =
      optionalString(ctx.body, 'name') ??
      optionalString(ctx.body, 'full_name') ??
      requireString(ctx.body, 'name', 'nome do cliente');

    const billingDueDayRaw = optionalNumber(ctx.body, 'billing_due_day');
    let billingDueDay: number | null = null;
    if (billingDueDayRaw !== null) {
      const dayInt = Math.floor(billingDueDayRaw);
      if (dayInt < 1 || dayInt > 31) {
        throw new BadRequestError('billing_due_day deve estar entre 1 e 31.');
      }
      billingDueDay = dayInt;
    }

    const nextDueRaw = optionalString(ctx.body, 'next_due_date');
    let explicitNextDueDate: string | null = null;
    if (nextDueRaw !== null) {
      explicitNextDueDate = normalizeDueDateInput(nextDueRaw);
      if (!explicitNextDueDate) {
        throw new BadRequestError('next_due_date inválida. Use YYYY-MM-DD ou ISO-8601.');
      }
    }
    const nextDueDate =
      explicitNextDueDate ?? (billingDueDay !== null ? computeNextDueDate(billingDueDay) : null);

    const monthlyPriceBrl = optionalNumber(ctx.body, 'monthly_price_brl') ?? 35;
    if (monthlyPriceBrl < 0) {
      throw new BadRequestError('monthly_price_brl não pode ser negativo.');
    }

    const markAsPaid = optionalBoolean(ctx.body, 'mark_as_paid') === true;
    const paymentAmountBrl =
      optionalNumber(ctx.body, 'payment_amount_brl') ?? optionalNumber(ctx.body, 'amount_brl');
    if (paymentAmountBrl !== null && paymentAmountBrl < 0) {
      throw new BadRequestError('payment_amount_brl não pode ser negativo.');
    }

    const showDueDateOnTv = optionalBoolean(ctx.body, 'show_due_date_on_tv') ?? true;
    const autoLockOnOverdue = optionalBoolean(ctx.body, 'auto_lock_on_overdue') ?? false;
    const tvUsername = optionalString(ctx.body, 'tv_username');
    const tvPasswordPlain = optionalString(ctx.body, 'tv_password');
    const protectedDocPlain = optionalString(ctx.body, 'protected_doc');

    const tvPasswordEnc = tvPasswordPlain
      ? encryptSensitive(tvPasswordPlain, app.config.passwordPepper)
      : null;
    const protectedDocEnc = protectedDocPlain
      ? encryptSensitive(protectedDocPlain, app.config.passwordPepper)
      : null;

    const id = randomId();
    const now = nowIso();
    const pixCentCode = await allocateUniquePixCentCode(app.db, partner.tenantId, id);
    const quickInstallCode = await allocateUniqueQuickInstallCode(app.db);
    const linkOpts = resolvePartnerQuickLinkOptions(app);

    await app.db.execute(
      `INSERT INTO customers (
        id, tenant_id, name, phone, email, notes, status,
        billing_due_day, next_due_date, monthly_price_brl, show_due_date_on_tv,
        tv_username, tv_password_enc, protected_doc_enc, auto_lock_on_overdue,
        pix_cent_code, quick_install_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        partner.tenantId,
        name,
        optionalString(ctx.body, 'phone'),
        optionalString(ctx.body, 'email'),
        optionalString(ctx.body, 'notes'),
        billingDueDay,
        nextDueDate,
        monthlyPriceBrl,
        showDueDateOnTv,
        tvUsername,
        tvPasswordEnc,
        protectedDocEnc,
        autoLockOnOverdue,
        pixCentCode,
        quickInstallCode,
        now,
        now,
      ],
    );

    if (markAsPaid) {
      await markCustomerPaidAndAutoUnlock(app, {
        tenantId: partner.tenantId,
        customerId: id,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        amountBrl: paymentAmountBrl ?? monthlyPriceBrl,
        payerName: name,
        source: 'MANUAL_CONFIRM',
        explicitNextDueDate,
      });
    }

    const created = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE id = ? AND tenant_id = ?',
      [id, partner.tenantId],
    );
    if (!markAsPaid) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'customer.created',
        customerId: id,
      });
    }
    sendJson(
      ctx.res,
      201,
      created
        ? formatCustomerForPartner(created, app.config.passwordPepper, [], pixOpts, linkOpts)
        : { id },
    );
  });

  // ===========================================================================
  // [v4.0] POST /api/v1/partner/customers/bulk — Importação Atômica em Lote (IA / Planilha)
  // ===========================================================================
  router.post('/api/v1/partner/customers/bulk', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const rawList = ctx.body.customers;
    if (!Array.isArray(rawList) || rawList.length === 0) {
      throw new BadRequestError(
        "O campo obrigatório 'customers' deve ser um array com pelo menos 1 cliente.",
        'VALIDATION_ERROR',
      );
    }
    if (rawList.length > 100) {
      throw new BadRequestError(
        'O limite máximo por importação em lote é de 100 clientes por vez.',
        'BULK_LIMIT_EXCEEDED',
      );
    }

    const source = (optionalString(ctx.body, 'source') ?? 'AI_BATCH').toUpperCase();
    const isAiSource = source.startsWith('AI');
    const pixOpts = await loadTenantPixOpts(partner.tenantId);

    // Pré-valida todos os itens antes de abrir transação
    const preparedItems = rawList.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BadRequestError(`Item #${idx + 1} do lote é inválido.`);
      }
      const item = raw as Record<string, unknown>;
      const name = (
        optionalString(item, 'full_name') ??
        optionalString(item, 'name') ??
        ''
      ).trim();
      if (!name) {
        throw new BadRequestError(`Cliente #${idx + 1} sem nome informado (full_name ou name).`);
      }

      const dueDayRaw =
        optionalNumber(item, 'billing_due_day') ?? optionalNumber(item, 'due_day');
      let billingDueDay: number | null = null;
      if (dueDayRaw !== null) {
        const dayInt = Math.floor(dueDayRaw);
        if (dayInt < 1 || dayInt > 31) {
          throw new BadRequestError(
            `Dia de vencimento inválido (${dayInt}) para o cliente '${name}'. Use 1 a 31.`,
          );
        }
        billingDueDay = dayInt;
      }

      const nextDueRaw = optionalString(item, 'next_due_date');
      const nextDueDate = nextDueRaw
        ? normalizeDueDateInput(nextDueRaw) ?? toIsoStringSafe(nextDueRaw)
        : billingDueDay !== null
          ? computeNextDueDate(billingDueDay)
          : null;

      let monthlyPriceBrl = optionalNumber(item, 'monthly_price_brl');
      if (monthlyPriceBrl === null) {
        const feeCents = optionalNumber(item, 'monthly_fee_cents');
        if (feeCents !== null && feeCents >= 0) {
          monthlyPriceBrl = Math.round(feeCents) / 100;
        } else {
          monthlyPriceBrl = pixOpts.defaultAmountBrl || 35;
        }
      }
      if (monthlyPriceBrl < 0) {
        throw new BadRequestError(`Valor mensal inválido para o cliente '${name}'.`);
      }

      const tvUsername =
        optionalString(item, 'tv_username') ?? optionalString(item, 'app_username');
      const tvPasswordPlain =
        optionalString(item, 'tv_password') ?? optionalString(item, 'app_password');
      const protectedDocPlain = optionalString(item, 'protected_doc');

      return {
        name,
        phone: optionalString(item, 'phone'),
        email: optionalString(item, 'email'),
        notes: optionalString(item, 'notes'),
        billingDueDay,
        nextDueDate,
        monthlyPriceBrl,
        showDueDateOnTv: optionalBoolean(item, 'show_due_date_on_tv') ?? true,
        autoLockOnOverdue: optionalBoolean(item, 'auto_lock_on_overdue') ?? false,
        tvUsername,
        tvPasswordEnc: tvPasswordPlain
          ? encryptSensitive(tvPasswordPlain, app.config.passwordPepper)
          : null,
        protectedDocEnc: protectedDocPlain
          ? encryptSensitive(protectedDocPlain, app.config.passwordPepper)
          : null,
      };
    });

    // Pré-aloca códigos quick_install_code FORA da transação (anti-pool-starvation em PG16 + RLS super_admin)
    const usedQuickCodes = new Set<string>();
    const preAllocatedQuickCodes: string[] = [];
    for (let i = 0; i < preparedItems.length; i++) {
      preAllocatedQuickCodes.push(await allocateUniqueQuickInstallCode(app.db, usedQuickCodes));
    }

    const createdRows = await app.db.transaction(async (tx) => {
      // 1. Verifica plano ativo e teto de clientes (HTTP 403 TRIAL_EXPIRED / 409 PLAN_CLIENT_LIMIT_REACHED)
      const planSummary = await assertTenantPlanActive(tx, partner.tenantId);
      if (
        (planSummary.billing_mode === 'FIXED_PLAN' || planSummary.billing_mode === 'TRIAL') &&
        planSummary.active_clients_count + preparedItems.length > planSummary.max_clients
      ) {
        const msg =
          planSummary.billing_mode === 'TRIAL'
            ? `Este lote de ${preparedItems.length} cliente(s) ultrapassa o limite do Teste Grátis (${planSummary.active_clients_count}/${planSummary.max_clients} ativos). Ative o Plano Fixo R$ 100 para até 100 clientes.`
            : `Este lote de ${preparedItems.length} cliente(s) ultrapassa o teto do seu plano (${planSummary.active_clients_count}/${planSummary.max_clients} ativos). Adquira +100 clientes por R$ 50 via PIX.`;
        throw new ConflictError(msg, 'PLAN_CLIENT_LIMIT_REACHED', {
          active_clients_count: planSummary.active_clients_count,
          max_clients: planSummary.max_clients,
          remaining_slots: planSummary.remaining_slots,
          attempted_count: preparedItems.length,
          billing_mode: planSummary.billing_mode,
          recommended_item_code:
            planSummary.billing_mode === 'TRIAL' ? 'ACTIVATE_PLAN_100' : 'EXTRA_100_CLIENTS',
        });
      }

      // 2. Se origem IA, valida cota/degustação/trava da IA para o tamanho completo do lote!
      if (isAiSource) {
        await assertAiAccessAllowed(tx, partner.tenantId, {
          requestedRegistrations: preparedItems.length,
        });
      }

      // 3. Insere todos os clientes atomicamente com pix_cent_code único, quick_install_code 6 dígitos e senhas AES-256-GCM
      const now = nowIso();
      const inserted: Array<Record<string, unknown>> = [];
      for (let i = 0; i < preparedItems.length; i++) {
        const item = preparedItems[i]!;
        const id = randomId();
        const pixCentCode = await allocateUniquePixCentCode(tx, partner.tenantId, id);
        const quickInstallCode = preAllocatedQuickCodes[i]!;
        await tx.execute(
          `INSERT INTO customers (
            id, tenant_id, name, phone, email, notes, status,
            billing_due_day, next_due_date, monthly_price_brl, show_due_date_on_tv,
            tv_username, tv_password_enc, protected_doc_enc, auto_lock_on_overdue,
            pix_cent_code, quick_install_code, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            partner.tenantId,
            item.name,
            item.phone,
            item.email,
            item.notes,
            item.billingDueDay,
            item.nextDueDate,
            item.monthlyPriceBrl,
            item.showDueDateOnTv,
            item.tvUsername,
            item.tvPasswordEnc,
            item.protectedDocEnc,
            item.autoLockOnOverdue,
            pixCentCode,
            quickInstallCode,
            now,
            now,
          ],
        );
        const row = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM customers WHERE id = ?',
          [id],
        );
        if (row) inserted.push(row);
      }

      // 4. Contabiliza uso da IA (ai_total_registrations, ai_cycle_registrations_used, ai_demo_used)
      if (isAiSource) {
        await recordAiCustomerRegistrationsInTx(tx, {
          tenantId: partner.tenantId,
          actorUserId: partner.id,
          count: inserted.length,
          source,
        });
      }

      return inserted;
    });

    const linkOpts = resolvePartnerQuickLinkOptions(app);
    const formatted = createdRows.map((row) =>
      formatCustomerForPartner(row, app.config.passwordPepper, [], pixOpts, linkOpts),
    );
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);
    const planSummary = await getTenantPlanSummary(app.db, partner.tenantId);

    if (createdRows.length > 0) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'sync.batch',
        customerIds: createdRows.map((row) => String(row.id)),
      });
    }

    sendJson(
      ctx.res,
      201,
      {
        imported_count: formatted.length,
        source,
        customers: formatted,
        quotas,
        plan_summary: planSummary,
      },
      { total: formatted.length },
    );
  });

  router.patch('/api/v1/partner/customers/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'customers',
      id,
      partner,
      ctx.ip,
      'Cliente não encontrado.',
    );

    const status = optionalString(ctx.body, 'status');
    if (status && !['ACTIVE', 'SUSPENDED', 'ARCHIVED'].includes(status)) {
      throw new BadRequestError('status inválido. Use ACTIVE, SUSPENDED ou ARCHIVED.');
    }

    const name = optionalString(ctx.body, 'name') ?? optionalString(ctx.body, 'full_name');
    const billingDueDayRaw = optionalNumber(ctx.body, 'billing_due_day');
    let billingDueDay: number | null | undefined = undefined;
    if (ctx.body.billing_due_day === null) {
      billingDueDay = null;
    } else if (billingDueDayRaw !== null) {
      const dayInt = Math.floor(billingDueDayRaw);
      if (dayInt < 1 || dayInt > 31) {
        throw new BadRequestError('billing_due_day deve estar entre 1 e 31.');
      }
      billingDueDay = dayInt;
    }

    const existingBillingDueDay =
      existing.billing_due_day !== null && existing.billing_due_day !== undefined
        ? Math.floor(asNumber(existing.billing_due_day, 0)) || null
        : null;
    const existingNextDueIso = existing.next_due_date
      ? normalizeDueDateInput(existing.next_due_date)
      : null;
    const existingNextDueYmd = existingNextDueIso ? existingNextDueIso.slice(0, 10) : null;

    let explicitNextDueDate: string | null = null;
    let explicitNextDueChanged = false;
    let nextDueDate: string | null | undefined = undefined;
    if (ctx.body.next_due_date === null) {
      nextDueDate = null;
    } else if (optionalString(ctx.body, 'next_due_date') !== null) {
      const rawNextDue = optionalString(ctx.body, 'next_due_date')!;
      const normalized = normalizeDueDateInput(rawNextDue);
      if (!normalized) {
        throw new BadRequestError('next_due_date inválida. Use YYYY-MM-DD ou ISO-8601.');
      }
      explicitNextDueDate = normalized;
      explicitNextDueChanged = normalized.slice(0, 10) !== existingNextDueYmd;
      nextDueDate = normalized;
    } else if (typeof billingDueDay === 'number') {
      // Só recalcula next_due_date se billing_due_day realmente mudou ou se ainda não existe next_due_date!
      if (billingDueDay !== existingBillingDueDay || !existingNextDueIso) {
        nextDueDate = computeNextDueDate(billingDueDay);
      }
    }

    const monthlyPriceBrl = optionalNumber(ctx.body, 'monthly_price_brl');
    if (monthlyPriceBrl !== null && monthlyPriceBrl < 0) {
      throw new BadRequestError('monthly_price_brl não pode ser negativo.');
    }

    const markAsPaid = optionalBoolean(ctx.body, 'mark_as_paid') === true;
    const paymentAmountBrl =
      optionalNumber(ctx.body, 'payment_amount_brl') ?? optionalNumber(ctx.body, 'amount_brl');
    if (paymentAmountBrl !== null && paymentAmountBrl < 0) {
      throw new BadRequestError('payment_amount_brl não pode ser negativo.');
    }

    const showDueDateOnTv = optionalBoolean(ctx.body, 'show_due_date_on_tv');
    const autoLockOnOverdue = optionalBoolean(ctx.body, 'auto_lock_on_overdue');

    const tvUsername =
      ctx.body.tv_username !== undefined
        ? optionalString(ctx.body, 'tv_username')
        : (existing.tv_username as string | null);

    const existingTvPasswordPlain = decryptSensitive(
      typeof existing.tv_password_enc === 'string' ? existing.tv_password_enc : null,
      app.config.passwordPepper,
    );
    let tvPasswordEnc = (existing.tv_password_enc as string | null) ?? null;
    let tvPasswordChanged = false;
    if (ctx.body.tv_password !== undefined) {
      const plain = optionalString(ctx.body, 'tv_password');
      tvPasswordEnc = plain ? encryptSensitive(plain, app.config.passwordPepper) : null;
      tvPasswordChanged = (plain ?? '') !== (existingTvPasswordPlain ?? '');
    }

    const finalBillingDueDay =
      billingDueDay !== undefined ? billingDueDay : (existing.billing_due_day as number | null);
    const finalNextDueDate = nextDueDate !== undefined ? nextDueDate : existingNextDueIso;
    const tvVisibleFieldsChanged =
      (finalNextDueDate ? finalNextDueDate.slice(0, 10) : null) !== existingNextDueYmd ||
      finalBillingDueDay !== existingBillingDueDay ||
      (monthlyPriceBrl !== null &&
        Math.abs(monthlyPriceBrl - asNumber(existing.monthly_price_brl, 0)) > 0.0001) ||
      (showDueDateOnTv !== null &&
        showDueDateOnTv !==
          (existing.show_due_date_on_tv !== undefined ? asBool(existing.show_due_date_on_tv) : true)) ||
      (ctx.body.tv_username !== undefined &&
        (tvUsername ?? '') !== String(existing.tv_username ?? '')) ||
      tvPasswordChanged;

    let protectedDocEnc = (existing.protected_doc_enc as string | null) ?? null;
    if (ctx.body.protected_doc !== undefined) {
      const plain = optionalString(ctx.body, 'protected_doc');
      protectedDocEnc = plain ? encryptSensitive(plain, app.config.passwordPepper) : null;
    }

    await app.db.execute(
      `UPDATE customers
       SET name = COALESCE(?, name),
           phone = COALESCE(?, phone),
           email = COALESCE(?, email),
           notes = COALESCE(?, notes),
           status = COALESCE(?, status),
           billing_due_day = ?,
           next_due_date = ?,
           monthly_price_brl = COALESCE(?, monthly_price_brl),
           show_due_date_on_tv = COALESCE(?, show_due_date_on_tv),
           tv_username = ?,
           tv_password_enc = ?,
           protected_doc_enc = ?,
           auto_lock_on_overdue = COALESCE(?, auto_lock_on_overdue),
           updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        name,
        optionalString(ctx.body, 'phone'),
        optionalString(ctx.body, 'email'),
        optionalString(ctx.body, 'notes'),
        status,
        billingDueDay !== undefined ? billingDueDay : (existing.billing_due_day as number | null),
        nextDueDate !== undefined
          ? nextDueDate
          : existingNextDueIso,
        monthlyPriceBrl,
        showDueDateOnTv,
        tvUsername,
        tvPasswordEnc,
        protectedDocEnc,
        autoLockOnOverdue,
        nowIso(),
        id,
        partner.tenantId,
      ],
    );

    if (markAsPaid) {
      await markCustomerPaidAndAutoUnlock(app, {
        tenantId: partner.tenantId,
        customerId: id,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        amountBrl: paymentAmountBrl,
        payerName: name ?? (existing.name as string | null),
        source: 'MANUAL_CONFIRM',
        explicitNextDueDate: explicitNextDueChanged ? explicitNextDueDate : null,
      });
    }

    const updated = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE id = ? AND tenant_id = ?',
      [id, partner.tenantId],
    );
    const pixOpts = await loadTenantPixOpts(partner.tenantId);
    const linkOpts = resolvePartnerQuickLinkOptions(app);
    const linked = await app.db.query<Record<string, unknown>>(
      `SELECT id, alias, model, device_type, vpn_operation_mode, local_ip, public_ip, online_status, vpn_status, launcher_locked, lock_message
       FROM devices WHERE tenant_id = ? AND customer_id = ?`,
      [partner.tenantId, id],
    );
    let formattedUpdated: Record<string, unknown> | null = null;
    if (updated) {
      const quickCode = await ensureCustomerQuickInstallCode(
        app.db,
        partner.tenantId,
        id,
        updated.quick_install_code,
      );
      formattedUpdated = formatCustomerForPartner(
        { ...updated, quick_install_code: quickCode },
        app.config.passwordPepper,
        linked,
        pixOpts,
        linkOpts,
      );
    }
    if (tvVisibleFieldsChanged && linked.length > 0) {
      await enqueueSyncConfigForDevices(app, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        deviceIds: linked.map((d) => String(d.id)),
        reason: 'CUSTOMER_UPDATED',
        extraPayload: { customer_id: id },
      });
    }
    if (!markAsPaid) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'customer.updated',
        customerId: id,
      });
    }
    sendJson(ctx.res, 200, formattedUpdated);
  });

  // [v3.0] DELETE /api/v1/partner/customers/:id (?lock_devices=true trava todas as TVs vinculadas!)
  router.delete('/api/v1/partner/customers/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'customers',
      id,
      partner,
      ctx.ip,
      'Cliente não encontrado.',
    );

    const lockDevices =
      ctx.query.get('lock_devices') === 'true' ||
      optionalBoolean(ctx.body, 'lock_devices') === true;

    const linkedDevices = await app.db.query<{ id: string }>(
      'SELECT id FROM devices WHERE tenant_id = ? AND customer_id = ?',
      [partner.tenantId, id],
    );

    let lockedCount = 0;
    if (lockDevices) {
      for (const d of linkedDevices) {
        await setDeviceLauncherLock(app, {
          tenantId: partner.tenantId,
          deviceId: d.id,
          actorUserId: partner.id,
          ipAddress: ctx.ip,
          locked: true,
          message:
            optionalString(ctx.body, 'lock_message') ??
            'Cadastro encerrado. Entre em contato com seu atendimento para reativar.',
          skipCrmSync: true,
        });
        lockedCount++;
      }
    }

    await app.db.transaction(async (tx) => {
      // Mantém integridade referencial de todas as FKs para customers(id)
      await tx.execute(
        'UPDATE devices SET customer_id = NULL, updated_at = ? WHERE tenant_id = ? AND customer_id = ?',
        [nowIso(), partner.tenantId, id],
      );
      await tx.execute(
        'UPDATE licenses SET customer_id = NULL, updated_at = ? WHERE tenant_id = ? AND customer_id = ?',
        [nowIso(), partner.tenantId, id],
      );
      await tx.execute(
        'UPDATE installation_jobs SET customer_id = NULL WHERE tenant_id = ? AND customer_id = ?',
        [partner.tenantId, id],
      );
      await tx.execute(
        'UPDATE pix_payments SET customer_id = NULL WHERE tenant_id = ? AND customer_id = ?',
        [partner.tenantId, id],
      );
      await tx.execute(
        'DELETE FROM enrollment_tokens WHERE tenant_id = ? AND customer_id = ?',
        [partner.tenantId, id],
      );
      await tx.execute('DELETE FROM customers WHERE id = ? AND tenant_id = ?', [
        id,
        partner.tenantId,
      ]);

      await recordAuditLog(tx, {
        actorUserId: partner.id,
        actorRole: partner.role,
        targetTenantId: partner.tenantId,
        action: 'DELETE_CUSTOMER',
        entityType: 'customer',
        entityId: id,
        justification: lockDevices
          ? `Cliente removido com trava de ${lockedCount} TV(s)`
          : 'Cliente removido pelo revendedor',
        ipAddress: ctx.ip,
        before: { id, name: existing.name, devices_count: linkedDevices.length },
        after: { deleted: true, locked_devices_count: lockedCount },
      });
    });

    // Regra de negócio: remover cliente da Launcher apenas desvincula a Launcher no CRM (NÃO cancela o serviço de TV!)
    void dispatchCrmSyncEvent(app, {
      tenantId: partner.tenantId,
      event: 'customer.unlinked',
      customerId: id,
      customerSnapshot: existing,
    });

    sendJson(ctx.res, 200, {
      deleted: true,
      customer_id: id,
      unlinked_devices_count: linkedDevices.length,
      locked_devices_count: lockedCount,
    });
  });

  // ===========================================================================
  // APARELHOS (com Galeria Visual, filtros, Clean On-Device e Trava v3.0)
  // ===========================================================================
  router.get('/api/v1/partner/devices', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await reconcileStaleDevicesOffline(app.db, undefined, partner.tenantId);
    const customerId = ctx.query.get('customer_id');
    const onlineStatus = ctx.query.get('online_status');
    const vpnStatus = ctx.query.get('vpn_status');
    const deviceTypeFilter = ctx.query.get('device_type');
    const model = ctx.query.get('model');

    const clauses = ['d.tenant_id = ?'];
    const params: string[] = [partner.tenantId];
    if (customerId) {
      clauses.push('d.customer_id = ?');
      params.push(customerId);
    }
    if (onlineStatus) {
      clauses.push('d.online_status = ?');
      params.push(onlineStatus);
    }
    if (vpnStatus) {
      clauses.push('d.vpn_status = ?');
      params.push(vpnStatus);
    }
    if (deviceTypeFilter) {
      clauses.push('d.device_type = ?');
      params.push(deviceTypeFilter.trim().toUpperCase());
    }
    if (model) {
      clauses.push('LOWER(d.model) LIKE ?');
      params.push(`%${model.toLowerCase()}%`);
    }

    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT
        d.*,
        t.name AS reseller_name,
        t.name AS tenant_name,
        c.name AS customer_name,
        c.tv_username AS customer_tv_username,
        dc.is_device_owner AS device_owner_active,
        (SELECT l.id FROM licenses l WHERE l.device_id = d.id AND l.tenant_id = d.tenant_id ORDER BY l.created_at DESC LIMIT 1) AS license_id,
        (SELECT l.status FROM licenses l WHERE l.device_id = d.id AND l.tenant_id = d.tenant_id ORDER BY l.created_at DESC LIMIT 1) AS license_status,
        (SELECT l.plan_type FROM licenses l WHERE l.device_id = d.id AND l.tenant_id = d.tenant_id ORDER BY l.created_at DESC LIMIT 1) AS license_plan,
        (SELECT COUNT(*) FROM alerts a WHERE a.device_id = d.id AND a.tenant_id = d.tenant_id AND a.status = 'OPEN') AS open_alerts_count,
        (SELECT COUNT(*) FROM alerts a WHERE a.device_id = d.id AND a.tenant_id = d.tenant_id AND a.status = 'OPEN') AS alerts_count
      FROM devices d
      LEFT JOIN tenants t ON t.id = d.tenant_id
      LEFT JOIN customers c ON c.id = d.customer_id AND c.tenant_id = d.tenant_id
      LEFT JOIN device_capabilities dc ON dc.device_id = d.id AND dc.tenant_id = d.tenant_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY d.updated_at DESC`,
      params,
    );

    const enriched = await enrichDeviceRowsBatch(app, rows, partner.tenantId);

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  router.get('/api/v1/partner/devices/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      id,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const capabilities = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM device_capabilities WHERE device_id = ? AND tenant_id = ?',
      [id, partner.tenantId],
    );
    const linkedCustomer =
      typeof device.customer_id === 'string' && device.customer_id
        ? await app.db.queryOne<{ name: string; tv_username: string | null }>(
            'SELECT name, tv_username FROM customers WHERE id = ? AND tenant_id = ?',
            [device.customer_id, partner.tenantId],
          )
        : null;
    const license = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM licenses WHERE device_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT 1',
      [id, partner.tenantId],
    );
    const vpnPolicy = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM vpn_app_policies WHERE device_id = ? AND tenant_id = ? AND enabled = ? ORDER BY policy_version DESC LIMIT 1',
      [id, partner.tenantId, true],
    );
    const recentHeartbeats = await app.db.query<Record<string, unknown>>(
      'SELECT * FROM device_heartbeats WHERE device_id = ? AND tenant_id = ? ORDER BY reported_at DESC LIMIT 10',
      [id, partner.tenantId],
    );
    const cleanMap = await getCleanSummaryMapForDevices(app.db, [id], partner.tenantId);
    const clean = cleanMap.get(id);

    sendJson(ctx.res, 200, {
      ...device,
      device_type: normalizeDeviceType(device.device_type),
      vpn_operation_mode: normalizeVpnOperationMode(device.vpn_operation_mode),
      direct_ok: asBool(device.direct_ok),
      launcher_locked: asBool(device.launcher_locked),
      device_owner_active: asBool(capabilities?.is_device_owner),
      customer_name: linkedCustomer?.name ?? null,
      customer_tv_username: linkedCustomer?.tv_username ?? null,
      locked_at: device.locked_at ? toIsoStringSafe(device.locked_at) : null,
      accessibility_enabled: asBool(device.accessibility_enabled),
      usage_stats_enabled: asBool(device.usage_stats_enabled),
      quarantine_enabled: asBool(device.quarantine_enabled),
      quarantined_packages: parseJsonSafe<string[]>(device.quarantined_packages_json, []),
      quarantine_blocks_count: asNumber(device.quarantine_blocks_count, 0),
      dns_shield_enabled: asBool(device.dns_shield_enabled),
      storage_top_apps: parseJsonSafe<DeviceStorageTopApp[]>(device.storage_top_apps_json, []),
      clean_health_status: clean?.clean_health_status ?? 'UNKNOWN',
      last_clean_at: clean?.last_clean_at ?? null,
      remaining_risk_count: clean?.remaining_risk_count ?? 0,
      capabilities,
      license,
      vpn_policy: vpnPolicy ? { ...vpnPolicy, enabled: asBool(vpnPolicy.enabled) } : null,
      recent_heartbeats: recentHeartbeats,
    });
  });

  // [v3.1] DELETE /api/v1/partner/devices/:id (remoção segura de TV Box antiga sem erro de FK)
  router.delete('/api/v1/partner/devices/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      id,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const deleted = await deleteDeviceSafely(app.db, {
      deviceId: id,
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      actorRole: partner.role,
      ipAddress: ctx.ip,
      justification:
        optionalString(ctx.body, 'justification') ??
        'Remoção de TV Box antiga pelo painel do revendedor',
      deviceSnapshot: existing,
    });

    const previousCustomerId =
      typeof existing.customer_id === 'string' && existing.customer_id.trim()
        ? existing.customer_id.trim()
        : null;
    if (previousCustomerId) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'customer.updated',
        customerId: previousCustomerId,
        force: true,
      });
    }

    sendJson(ctx.res, 200, deleted);
  });

  router.patch('/api/v1/partner/devices/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      id,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const hasCustomerIdField = Object.prototype.hasOwnProperty.call(ctx.body, 'customer_id');
    const customerId = optionalString(ctx.body, 'customer_id');
    if (customerId) {
      await findTenantResourceOr404(app.db, 'customers', customerId, partner, ctx.ip, 'Cliente não encontrado.');
    }

    const onlineStatus = optionalString(ctx.body, 'online_status')?.toUpperCase() ?? null;
    if (onlineStatus && !['ONLINE', 'PLAYING', 'OFFLINE', 'PENDING', 'BLOCKED'].includes(onlineStatus)) {
      throw new BadRequestError('online_status inválido. Use ONLINE, PLAYING, OFFLINE, PENDING ou BLOCKED.');
    }

    const nextAlias = optionalString(ctx.body, 'alias');
    const nextCustomerId = hasCustomerIdField
      ? customerId
      : ((existing.customer_id as string | null) ?? null);
    const now = nowIso();

    await app.db.execute(
      `UPDATE devices
       SET alias = COALESCE(?, alias),
           customer_id = ?,
           online_status = COALESCE(?, online_status),
           updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [nextAlias, nextCustomerId, onlineStatus, now, id, partner.tenantId],
    );

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_UPDATE_DEVICE',
      entityType: 'device',
      entityId: id,
      justification: 'Atualização cadastral / vínculo da TV Box pelo painel do revendedor',
      ipAddress: ctx.ip,
      before: {
        alias: existing.alias,
        customer_id: existing.customer_id ?? null,
        online_status: existing.online_status,
      },
      after: {
        alias: nextAlias ?? existing.alias,
        customer_id: nextCustomerId,
        online_status: onlineStatus ?? existing.online_status,
      },
    });

    const updated = await app.db.queryOne('SELECT * FROM devices WHERE id = ? AND tenant_id = ?', [
      id,
      partner.tenantId,
    ]);
    const previousCustomerId =
      typeof existing.customer_id === 'string' && existing.customer_id.trim()
        ? existing.customer_id.trim()
        : null;
    const affectedCustomerIds = new Set<string>();
    if (previousCustomerId) affectedCustomerIds.add(previousCustomerId);
    if (nextCustomerId) affectedCustomerIds.add(nextCustomerId);
    for (const cid of affectedCustomerIds) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'customer.updated',
        customerId: cid,
        force: true,
      });
    }
    sendJson(ctx.res, 200, updated);
  });

  // [v5.0.0] PATCH /api/v1/partner/devices/:id/shield (Escudo DNS + Quarentena Ativa com validação anti-brick 422)
  router.patch('/api/v1/partner/devices/:id/shield', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      id,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const result = await applyDeviceShieldUpdate(app, {
      device: existing,
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      actorRole: partner.role,
      ipAddress: ctx.ip,
      body: ctx.body,
      auditAction: 'PARTNER_UPDATE_DEVICE_SHIELD',
      justification:
        optionalString(ctx.body, 'justification') ??
        'Atualização da blindagem v5.0.0 (Escudo DNS / Quarentena) pelo painel do revendedor',
    });

    sendJson(ctx.res, 200, result);
  });

  // ===========================================================================
  // CONTROLE REMOTO AVANÇADO DA TV BOX (Purge Apps, Install APK, Credenciais)
  // ===========================================================================

  // POST /api/v1/partner/devices/:id/purge-apps
  router.post('/api/v1/partner/devices/:id/purge-apps', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const keepYoutube = optionalBoolean(ctx.body, 'keep_youtube') ?? true;
    const keepPackages = sanitizePackageList(ctx.body.keep_packages, 'keep_packages');
    const reason =
      optionalString(ctx.body, 'reason') ??
      'Remoção remota de aplicativos de terceiros solicitada pelo revendedor';

    const payload = {
      keep_youtube: keepYoutube,
      keep_packages: keepPackages,
      reason,
    };

    const command = await issueSignedRemoteCommand(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      body: {
        command_type: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
        payload,
        ttl_seconds: optionalNumber(ctx.body, 'ttl_seconds') ?? 900,
      },
    });

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_PURGE_DEVICE_APPS',
      entityType: 'device',
      entityId: deviceId,
      justification: reason,
      ipAddress: ctx.ip,
      after: {
        command_id: command.id,
        command_type: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
        keep_youtube: keepYoutube,
        keep_packages: keepPackages,
        reason,
      },
    });

    sendJson(ctx.res, 201, {
      id: command.id,
      command_id: command.id,
      command_type: command.command_type,
      status: command.status,
      nonce: command.nonce,
      expires_at: command.expires_at,
      device_id: deviceId,
      keep_youtube: keepYoutube,
      keep_packages: keepPackages,
      reason,
      command,
    });
  });

  // POST /api/v1/partner/devices/:id/install-apk
  router.post('/api/v1/partner/devices/:id/install-apk', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const updateLauncherSelf = optionalBoolean(ctx.body, 'update_launcher_self') === true;
    const updateFireVpnSelf = optionalBoolean(ctx.body, 'update_firevpn_self') === true;
    const isSelfUpdate = updateLauncherSelf || updateFireVpnSelf;
    const isFireStickDevice = normalizeDeviceType(device.device_type) === 'FIRESTICK_VPN_ONLY';
    const applicationId = optionalString(ctx.body, 'application_id');
    const versionId =
      optionalString(ctx.body, 'version_id') ?? optionalString(ctx.body, 'application_version_id');
    const directApkUrl = optionalString(ctx.body, 'apk_url');

    let apkUrl: string;
    let packageName: string | null = optionalString(ctx.body, 'package_name');
    let appName: string | null = optionalString(ctx.body, 'app_name');
    let versionCode: number | null = optionalNumber(ctx.body, 'version_code');
    let sha256: string | null =
      optionalString(ctx.body, 'sha256') ?? optionalString(ctx.body, 'file_sha256');
    let certSha256: string | null = optionalString(ctx.body, 'cert_sha256');
    let setAsPrimary = optionalBoolean(ctx.body, 'set_as_primary') ?? false;
    let autoOpen = optionalBoolean(ctx.body, 'auto_open') ?? false;
    let resolvedVersionId: string | null = null;

    if (isSelfUpdate) {
      if (isFireStickDevice || updateFireVpnSelf) {
        apkUrl = app.config.fireVpnApkDownloadUrl;
        packageName = 'com.newlauncher.firevpn';
        appName = 'NewLauncher Fire VPN';
      } else {
        const linkOpts = resolvePartnerQuickLinkOptions(app);
        apkUrl = app.config.launcherApkDownloadUrl ?? `${linkOpts.publicBaseUrl}/tv`;
        packageName = 'com.newlauncher.tv';
        appName = 'NewLauncher TV';
      }
      setAsPrimary = false;
      autoOpen = false;
      sha256 = null;
      certSha256 = null;
    } else if (applicationId) {
      const appRow = await app.db.queryOne<{
        id: string;
        tenant_id: string | null;
        name: string;
        package_name: string;
        status: string;
      }>(
        `SELECT id, tenant_id, name, package_name, status
         FROM applications
         WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL) AND status != 'ARCHIVED'`,
        [applicationId, partner.tenantId],
      );
      if (!appRow) {
        throw new NotFoundError('Aplicativo não encontrado para instalação remota.');
      }

      const verRow = versionId
        ? await app.db.queryOne<{
            id: string;
            version_code: number;
            version_name: string;
            file_sha256: string;
            cert_sha256: string;
            storage_path: string;
            status: string;
          }>(
            `SELECT id, version_code, version_name, file_sha256, cert_sha256, storage_path, status
             FROM application_versions
             WHERE id = ? AND application_id = ? AND status != 'BLOCKED'`,
            [versionId, appRow.id],
          )
        : await app.db.queryOne<{
            id: string;
            version_code: number;
            version_name: string;
            file_sha256: string;
            cert_sha256: string;
            storage_path: string;
            status: string;
          }>(
            `SELECT id, version_code, version_name, file_sha256, cert_sha256, storage_path, status
             FROM application_versions
             WHERE application_id = ? AND status = 'ACTIVE'
             ORDER BY version_code DESC, created_at DESC
             LIMIT 1`,
            [appRow.id],
          );

      if (!verRow) {
        throw new NotFoundError(
          'Nenhuma versão APK ativa encontrada para este aplicativo. Publique um APK antes de instalar.',
        );
      }

      const signed = app.storage.createSignedToken(
        verRow.storage_path,
        `${appRow.package_name}-${verRow.version_name}.apk`,
        'application/vnd.android.package-archive',
        Math.max(3600, app.config.fileTokenTtlSeconds),
      );

      resolvedVersionId = verRow.id;
      apkUrl = signed.url;
      packageName = appRow.package_name;
      appName = appName ?? appRow.name;
      versionCode = asNumber(verRow.version_code, 0) || null;
      sha256 = verRow.file_sha256 || null;
      certSha256 = verRow.cert_sha256 || null;
    } else if (directApkUrl) {
      apkUrl = validateRemoteApkUrl(directApkUrl);
    } else {
      throw new BadRequestError(
        'Informe application_id, apk_url ou update_launcher_self=true para instalar um APK à distância.',
        'VALIDATION_ERROR',
      );
    }

    const canSetAsPrimary =
      setAsPrimary &&
      Boolean(packageName) &&
      ANDROID_PACKAGE_NAME_REGEX.test(packageName!) &&
      packageName!.toLowerCase() !== 'com.newlauncher.tv' &&
      packageName!.toLowerCase() !== 'com.newlauncher.firevpn';

    if (canSetAsPrimary) {
      await app.db.execute(
        'UPDATE devices SET tv_app_package = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [packageName, nowIso(), deviceId, partner.tenantId],
      );
    }

    const commandPayload = {
      apk_url: apkUrl,
      package_name: packageName,
      app_name: appName,
      version_code: versionCode,
      sha256,
      cert_sha256: certSha256,
      set_as_primary: canSetAsPrimary,
      auto_open: autoOpen,
    };

    const command = await issueSignedRemoteCommand(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      skipApkUrlSsrfCheck: isSelfUpdate || Boolean(applicationId),
      body: {
        command_type: 'INSTALL_APK_REMOTE',
        payload: commandPayload,
        ttl_seconds: optionalNumber(ctx.body, 'ttl_seconds') ?? 1800,
      },
    });

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_REMOTE_INSTALL_APK',
      entityType: 'device',
      entityId: deviceId,
      justification: isSelfUpdate
        ? isFireStickDevice || updateFireVpnSelf
          ? 'Atualização remota do próprio NewLauncher Fire VPN solicitada pelo revendedor'
          : 'Atualização remota do próprio NewLauncher TV solicitada pelo revendedor'
        : `Instalação remota de APK (${packageName ?? appName ?? 'URL externa'}) solicitada pelo revendedor`,
      ipAddress: ctx.ip,
      after: {
        command_id: command.id,
        command_type: 'INSTALL_APK_REMOTE',
        update_launcher_self: updateLauncherSelf,
        update_firevpn_self: updateFireVpnSelf,
        application_id: applicationId,
        version_id: resolvedVersionId,
        package_name: packageName,
        app_name: appName,
        version_code: versionCode,
        set_as_primary: canSetAsPrimary,
        auto_open: autoOpen,
      },
    });

    sendJson(ctx.res, 201, {
      id: command.id,
      command_id: command.id,
      command_type: command.command_type,
      status: command.status,
      nonce: command.nonce,
      expires_at: command.expires_at,
      device_id: deviceId,
      update_launcher_self: updateLauncherSelf,
      update_firevpn_self: updateFireVpnSelf,
      ...commandPayload,
      command,
    });
  });

  // POST /api/v1/partner/devices/:id/send-credentials
  router.post('/api/v1/partner/devices/:id/send-credentials', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const username = requireString(ctx.body, 'username', 'usuário (username)');
    const password = requireString(ctx.body, 'password', 'senha (password)');
    const requestedCustomerId = optionalString(ctx.body, 'customer_id');
    const packageName =
      optionalString(ctx.body, 'package_name') ??
      (typeof device.tv_app_package === 'string' && device.tv_app_package.trim()
        ? device.tv_app_package.trim()
        : null);
    const appName = optionalString(ctx.body, 'app_name');
    const notes = optionalString(ctx.body, 'notes');
    const autoOpenApp = optionalBoolean(ctx.body, 'auto_open_app') ?? true;
    const now = nowIso();

    let effectiveCustomerId = (device.customer_id as string | null) ?? null;
    if (requestedCustomerId) {
      await findTenantResourceOr404(
        app.db,
        'customers',
        requestedCustomerId,
        partner,
        ctx.ip,
        'Cliente não encontrado.',
      );
      await app.db.execute(
        'UPDATE devices SET customer_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        [requestedCustomerId, now, deviceId, partner.tenantId],
      );
      effectiveCustomerId = requestedCustomerId;
    }

    if (effectiveCustomerId) {
      const tvPasswordEnc = encryptSensitive(password, app.config.passwordPepper);
      await app.db.execute(
        `UPDATE customers
         SET tv_username = ?, tv_password_enc = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [username, tvPasswordEnc, now, effectiveCustomerId, partner.tenantId],
      );
    }

    const command = await issueSignedRemoteCommand(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      body: {
        command_type: 'DELIVER_APP_CREDENTIALS',
        payload: {
          username,
          password,
          package_name: packageName,
          app_name: appName,
          notes,
          auto_open_app: autoOpenApp,
          show_overlay: true,
        },
        ttl_seconds: optionalNumber(ctx.body, 'ttl_seconds') ?? 900,
      },
    });

    // NUNCA gravar senha em texto puro no audit_logs (sempre mascarada como '***')
    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_DELIVER_APP_CREDENTIALS',
      entityType: 'device',
      entityId: deviceId,
      justification: 'Envio remoto de usuário e senha do app de TV diretamente para a TV Box',
      ipAddress: ctx.ip,
      after: {
        command_id: command.id,
        command_type: 'DELIVER_APP_CREDENTIALS',
        customer_id: effectiveCustomerId,
        customer_credentials_saved: Boolean(effectiveCustomerId),
        username,
        password: '***',
        package_name: packageName,
        app_name: appName,
        auto_open_app: autoOpenApp,
        show_overlay: true,
      },
    });

    const previousCustomerId =
      typeof device.customer_id === 'string' && device.customer_id.trim()
        ? device.customer_id.trim()
        : null;
    const affectedCustomerIds = new Set<string>();
    if (effectiveCustomerId) affectedCustomerIds.add(effectiveCustomerId);
    if (previousCustomerId) affectedCustomerIds.add(previousCustomerId);
    for (const cid of affectedCustomerIds) {
      void dispatchCrmSyncEvent(app, {
        tenantId: partner.tenantId,
        event: 'customer.updated',
        customerId: cid,
        force: true,
      });
    }

    sendJson(ctx.res, 201, {
      id: command.id,
      command_id: command.id,
      command_type: command.command_type,
      status: command.status,
      nonce: command.nonce,
      expires_at: command.expires_at,
      device_id: deviceId,
      customer_id: effectiveCustomerId,
      customer_saved: Boolean(effectiveCustomerId),
      customer_credentials_saved: Boolean(effectiveCustomerId),
      username,
      package_name: packageName,
      app_name: appName,
      auto_open_app: autoOpenApp,
      show_overlay: true,
      command,
    });
  });

  // ===========================================================================
  // JOBS DE INSTALAÇÃO (usado pelo NewLauncher Installer Windows!)
  // ===========================================================================
  router.get('/api/v1/partner/installation-jobs', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      'SELECT * FROM installation_jobs WHERE tenant_id = ? ORDER BY started_at DESC LIMIT 100',
      [partner.tenantId],
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({
        ...r,
        before_metrics: parseJsonSafe(r.before_metrics_json, {}),
        after_metrics: parseJsonSafe(r.after_metrics_json, {}),
        report: parseJsonSafe(r.report_json, {}),
      })),
      { total: rows.length },
    );
  });

  router.post('/api/v1/partner/installation-jobs', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const targetIp = requireString(ctx.body, 'target_ip', 'target_ip');
    const cleanMode = (optionalString(ctx.body, 'clean_mode') ?? 'NONE').toUpperCase();
    if (!['NONE', 'FAST', 'DEEP', 'FACTORY_RESET'].includes(cleanMode)) {
      throw new BadRequestError('clean_mode deve ser NONE, FAST, DEEP ou FACTORY_RESET.');
    }

    const customerId = optionalString(ctx.body, 'customer_id');
    if (customerId) {
      await findTenantResourceOr404(app.db, 'customers', customerId, partner, ctx.ip, 'Cliente não encontrado.');
    }

    const id = randomId();
    const now = nowIso();
    await app.db.execute(
      `INSERT INTO installation_jobs (
        id, tenant_id, customer_id, device_id, technician_user_id, target_ip, clean_mode,
        status, progress_percent, current_step, before_metrics_json, after_metrics_json,
        report_json, started_at, finished_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'RUNNING', 0, 'DISCOVERY', ?, '{}', '{}', ?, NULL)`,
      [
        id,
        partner.tenantId,
        customerId,
        partner.id,
        targetIp,
        cleanMode,
        JSON.stringify(ctx.body.before_metrics ?? {}),
        now,
      ],
    );

    const created = await app.db.queryOne('SELECT * FROM installation_jobs WHERE id = ?', [id]);
    sendJson(ctx.res, 201, created);
  });

  router.patch('/api/v1/partner/installation-jobs/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const existing = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'installation_jobs',
      id,
      partner,
      ctx.ip,
      'Job de instalação não encontrado.',
    );

    const status = optionalString(ctx.body, 'status');
    if (status && !['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'RESUMED'].includes(status)) {
      throw new BadRequestError('status de instalação inválido.');
    }

    const deviceId = optionalString(ctx.body, 'device_id');
    if (deviceId) {
      await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');
    }

    const finishedAt =
      status === 'COMPLETED' || status === 'FAILED'
        ? nowIso()
        : (existing.finished_at as string | null);

    await app.db.execute(
      `UPDATE installation_jobs
       SET device_id = COALESCE(?, device_id),
           status = COALESCE(?, status),
           progress_percent = COALESCE(?, progress_percent),
           current_step = COALESCE(?, current_step),
           before_metrics_json = COALESCE(?, before_metrics_json),
           after_metrics_json = COALESCE(?, after_metrics_json),
           report_json = COALESCE(?, report_json),
           finished_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        deviceId,
        status,
        optionalInt(ctx.body, 'progress_percent', { min: 0, max: 100 }),
        optionalString(ctx.body, 'current_step'),
        ctx.body.before_metrics !== undefined ? JSON.stringify(ctx.body.before_metrics) : null,
        ctx.body.after_metrics !== undefined ? JSON.stringify(ctx.body.after_metrics) : null,
        ctx.body.report !== undefined ? JSON.stringify(ctx.body.report) : null,
        finishedAt,
        id,
        partner.tenantId,
      ],
    );

    const updated = await app.db.queryOne('SELECT * FROM installation_jobs WHERE id = ? AND tenant_id = ?', [
      id,
      partner.tenantId,
    ]);
    sendJson(ctx.res, 200, updated);
  });

  // ===========================================================================
  // JOBS DE ATUALIZAÇÃO OTA (nunca trafegam pela VPN!)
  // ===========================================================================
  router.get('/api/v1/partner/update-jobs', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT uj.*, d.alias AS device_alias, a.name AS app_name, a.package_name, av.version_name
       FROM update_jobs uj
       JOIN devices d ON d.id = uj.device_id
       JOIN applications a ON a.id = uj.application_id
       JOIN application_versions av ON av.id = uj.target_version_id
       WHERE uj.tenant_id = ?
       ORDER BY uj.created_at DESC LIMIT 100`,
      [partner.tenantId],
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  router.post('/api/v1/partner/update-jobs', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = requireString(ctx.body, 'device_id', 'device_id');
    const applicationId = requireString(ctx.body, 'application_id', 'application_id');
    const targetVersionId = requireString(ctx.body, 'target_version_id', 'target_version_id');
    const channel = (optionalString(ctx.body, 'channel') ?? 'PRODUCTION').toUpperCase();

    if (!['TEST', 'PRODUCTION'].includes(channel)) {
      throw new BadRequestError('channel deve ser TEST ou PRODUCTION.');
    }

    await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');

    const ver = await app.db.queryOne<{ id: string }>(
      `SELECT av.id FROM application_versions av
       JOIN applications a ON a.id = av.application_id
       WHERE av.id = ? AND av.application_id = ? AND (a.tenant_id = ? OR a.tenant_id IS NULL)`,
      [targetVersionId, applicationId, partner.tenantId],
    );
    if (!ver) {
      throw new NotFoundError('Versão alvo do aplicativo não encontrada.');
    }

    const id = randomId();
    const now = nowIso();
    await app.db.execute(
      `INSERT INTO update_jobs (
        id, tenant_id, device_id, application_id, target_version_id, channel, status, error_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?)`,
      [id, partner.tenantId, deviceId, applicationId, targetVersionId, channel, now, now],
    );

    const created = await app.db.queryOne('SELECT * FROM update_jobs WHERE id = ?', [id]);
    sendJson(ctx.res, 201, created);
  });
}
