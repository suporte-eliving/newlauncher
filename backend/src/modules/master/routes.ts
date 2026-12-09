import { asBool, asNumber, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { hashPassword, randomId, toEpochMsSafe, toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalInt,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { normalizeRealWhatsapp } from '../../shared/pix-brcode.js';
import {
  buildSafeAutoTenantSlug,
  validateCustomTenantSlug,
} from '../../shared/slug.js';
import { requireMaster } from '../auth/guard.js';
import { getMasterAiMetrics } from '../ai/service.js';
import { parseTenantCrmSyncConfig } from '../crm-sync/service.js';
import { enrichDeviceRowsBatch } from '../diagnostics/batch-enrichment.js';
import { applyDeviceShieldUpdate } from '../partner/routes.js';
import {
  activateFixedPlanBenefitInTx,
  applyMasterQuotaAction,
  cancelUpgradeOrder,
  expireStaleUpgradeOrders,
  formatSettingsForMasterApi,
  formatUpgradeOrderRow,
  fulfillUpgradeOrder,
  getPartnerQuotaSummary,
  getPlatformMonetizationSettings,
  updatePlatformMonetizationSettings,
  VALID_MASTER_QUOTA_ACTIONS,
  type MasterQuotaAction,
} from '../commercial/monetization.js';
import {
  computeTrialAndExpiryMetrics,
  deleteDeviceSafely,
  reconcileStaleDevicesOffline,
  TRIAL_DURATION_HOURS,
  TRIAL_MAX_CLIENTS,
  TRIAL_PLAN_NAME,
  type BillingMode,
} from '../commercial/service.js';

const OWNER_EMAIL_SUBQUERY = `(SELECT u.email
  FROM users u
  WHERE (u.tenant_id = t.id AND u.role = 'reseller_owner')
     OR (u.home_tenant_id = t.id AND u.role = 'super_admin' AND u.status = 'ACTIVE')
  ORDER BY
    CASE
      WHEN u.role = 'reseller_owner' AND u.status = 'ACTIVE' THEN 0
      WHEN u.role = 'super_admin' AND u.status = 'ACTIVE' THEN 1
      ELSE 2
    END,
    u.created_at ASC
  LIMIT 1) AS owner_email`;

export function registerMasterRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/master/resellers & alias /api/v1/master/tenants
  const listResellersHandler = async (ctx: Parameters<Parameters<MiniRouter['get']>[1]>[0]) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(`
      SELECT
        t.id, t.id AS tenant_id, t.slug, t.name, t.status, t.plan_type,
        t.billing_mode, t.plan_name, t.plan_price_brl, t.max_clients, t.plan_expires_at,
        t.plan_activated_at, t.change_credits,
        t.free_image_quota_total, t.free_image_quota_used,
        t.free_app_quota_total, t.free_app_quota_used,
        t.free_pix_quota_total, t.free_pix_quota_used,
        t.ai_free_until, t.ai_paid_until, t.ai_demo_used,
        t.ai_cycle_registrations_used, t.ai_total_registrations,
        t.crm_sync_config_json,
        t.created_at, t.updated_at,
        rp.id AS profile_id, rp.brand_name, rp.support_whatsapp, rp.support_email,
        rp.credit_balance, rp.unit_price_cents, rp.default_offline_grace_hours,
        ${OWNER_EMAIL_SUBQUERY},
        (SELECT COUNT(*) FROM devices d WHERE d.tenant_id = t.id) AS devices_count,
        (SELECT COUNT(*) FROM customers c WHERE c.tenant_id = t.id AND c.status = 'ACTIVE') AS active_clients_count,
        (SELECT COUNT(*) FROM customers c WHERE c.tenant_id = t.id) AS customers_count,
        (SELECT COUNT(*) FROM licenses l WHERE l.tenant_id = t.id AND l.status = 'ACTIVE') AS active_licenses_count,
        (SELECT COUNT(*) FROM licenses l WHERE l.tenant_id = t.id AND l.status = 'ACTIVE') AS licenses_count
      FROM tenants t
      LEFT JOIN reseller_profiles rp ON rp.tenant_id = t.id
      ORDER BY t.created_at DESC
    `);

    const settings = await getPlatformMonetizationSettings(app.db);
    const enriched = [];
    for (const r of rows) {
      const rawMode = String(r.billing_mode ?? 'FIXED_PLAN').toUpperCase();
      const mode: BillingMode =
        rawMode === 'TRIAL' ? 'TRIAL' : rawMode === 'CREDITS' ? 'CREDITS' : 'FIXED_PLAN';
      const quotaSummary = await getPartnerQuotaSummary(app.db, String(r.id), { settings });
      const timing = computeTrialAndExpiryMetrics(mode, quotaSummary.plan_expires_at);
      const crmSyncCfg = parseTenantCrmSyncConfig(r.crm_sync_config_json, app.config.passwordPepper);
      const { crm_sync_config_json: _omitCrmJson, ...safeRow } = r;
      enriched.push({
        ...safeRow,
        billing_mode: mode,
        devices_count: asNumber(r.devices_count, 0),
        active_clients_count: asNumber(r.active_clients_count, 0),
        customers_count: asNumber(r.customers_count, 0),
        active_licenses_count: asNumber(r.active_licenses_count, 0),
        licenses_count: asNumber(r.licenses_count, 0),
        crm_sync_allowed: crmSyncCfg.allowed_by_master,
        crm_sync_enabled: crmSyncCfg.allowed_by_master && crmSyncCfg.enabled,
        ...timing,
        quota_summary: quotaSummary,
      });
    }

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  };

  router.get('/api/v1/master/resellers', listResellersHandler);
  router.get('/api/v1/master/tenants', listResellersHandler);

  // POST /api/v1/master/resellers & alias /api/v1/master/tenants
  const createResellerHandler = async (ctx: Parameters<Parameters<MiniRouter['post']>[1]>[0]) => {
    const master = await requireMaster(app, ctx);
    const name = requireString(ctx.body, 'name', 'nome do revendedor');
    const brandName = optionalString(ctx.body, 'brand_name') ?? name;
    const ownerEmail = requireString(ctx.body, 'owner_email', 'owner_email').toLowerCase();
    const ownerPassword = requireString(ctx.body, 'owner_password', 'owner_password');
    const explicitSlug = optionalString(ctx.body, 'slug');
    const slug = explicitSlug
      ? validateCustomTenantSlug(explicitSlug)
      : buildSafeAutoTenantSlug(name);

    if (ownerPassword.length < 8) {
      throw new BadRequestError('A senha inicial do revendedor deve ter pelo menos 8 caracteres.');
    }

    const existingEmail = await app.db.queryOne<{ id: string }>(
      'SELECT id FROM users WHERE email = ?',
      [ownerEmail],
    );
    if (existingEmail) {
      throw new ConflictError('Já existe uma conta cadastrada com este e-mail.');
    }

    const existingSlug = await app.db.queryOne<{ id: string }>(
      'SELECT id FROM tenants WHERE slug = ?',
      [slug],
    );
    if (existingSlug) {
      throw new ConflictError(`O identificador slug '${slug}' já está em uso.`);
    }

    const settings = await getPlatformMonetizationSettings(app.db);
    const startAsTrial = optionalBoolean(ctx.body, 'start_as_trial') === true;
    const billingModeRaw = (
      optionalString(ctx.body, 'billing_mode') ?? (startAsTrial ? 'TRIAL' : 'FIXED_PLAN')
    ).toUpperCase();
    if (!['TRIAL', 'FIXED_PLAN', 'CREDITS'].includes(billingModeRaw)) {
      throw new BadRequestError('billing_mode inválido. Use TRIAL, FIXED_PLAN ou CREDITS.');
    }
    const isTrial = billingModeRaw === 'TRIAL';
    const isFixedPlan = billingModeRaw === 'FIXED_PLAN';
    const trialHours = Math.max(
      0.5,
      optionalNumber(ctx.body, 'trial_hours') ?? settings.trial_duration_hours ?? TRIAL_DURATION_HOURS,
    );
    const planName =
      optionalString(ctx.body, 'plan_name') ??
      (isTrial ? TRIAL_PLAN_NAME : `Plano Fixo ${settings.base_plan_max_clients} Clientes`);
    const planPriceBrl =
      optionalNumber(ctx.body, 'plan_price_brl') ?? (isTrial ? 0 : settings.base_plan_price_brl);
    const maxClients =
      optionalInt(ctx.body, 'max_clients', { min: 1 }) ??
      Math.max(
        1,
        Math.floor(
          isTrial ? settings.trial_max_clients ?? TRIAL_MAX_CLIENTS : settings.base_plan_max_clients,
        ),
      );
    const planExpiresRaw = optionalString(ctx.body, 'plan_expires_at');
    const planExpiresAt = planExpiresRaw
      ? toIsoStringSafe(planExpiresRaw)
      : isTrial
        ? new Date(Date.now() + trialHours * 3600_000).toISOString()
        : new Date(Date.now() + 30 * 24 * 3600_000).toISOString();

    const unitPriceCents = optionalInt(ctx.body, 'unit_price_cents', { min: 0 }) ?? 1500;
    const initialCredits = optionalInt(ctx.body, 'initial_credits', { min: 0 }) ?? 0;
    const defaultGrace = optionalInt(ctx.body, 'default_offline_grace_hours', { min: 0 }) ?? 72;
    const planType = optionalString(ctx.body, 'plan_type') ?? (isTrial ? 'TRIAL' : 'PRO');
    const supportWhatsapp = normalizeRealWhatsapp(optionalString(ctx.body, 'support_whatsapp'));
    const supportEmail = optionalString(ctx.body, 'support_email') ?? ownerEmail;
    const justification =
      optionalString(ctx.body, 'justification') ??
      String(ctx.headers['x-audit-justification'] ?? 'Onboarding de novo revendedor');

    const tenantId = randomId();
    const profileId = randomId();
    const ownerUserId = randomId();
    const now = nowIso();
    // Blindagem #1: FIXED_PLAN recebe 1ª Montagem Completa Grátis + 7d IA; TRIAL recebe 0 cotas e ai_free_until = NULL!
    const planActivatedAt = isFixedPlan ? now : null;
    const freeImageTotal = isFixedPlan ? 1 : 0;
    const freeAppTotal = isFixedPlan ? 1 : 0;
    const freePixTotal = isFixedPlan && !settings.charge_first_pix_activation ? 1 : 0;
    const aiFreeUntil =
      isFixedPlan && settings.ai_free_days > 0
        ? new Date(Date.now() + settings.ai_free_days * 24 * 3600_000).toISOString()
        : null;
    const aiCycleStartedAt = isFixedPlan ? now : null;

    await app.db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO tenants (
          id, slug, name, status, plan_type,
          billing_mode, plan_name, plan_price_brl, max_clients, plan_expires_at, pix_config_json,
          plan_activated_at, change_credits,
          free_image_quota_total, free_image_quota_used,
          free_app_quota_total, free_app_quota_used,
          free_pix_quota_total, free_pix_quota_used,
          ai_free_until, ai_paid_until, ai_demo_used, ai_cycle_started_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, '{}', ?, 0, ?, 0, ?, 0, ?, 0, ?, NULL, 0, ?, ?, ?)`,
        [
          tenantId,
          slug,
          name,
          planType,
          billingModeRaw,
          planName,
          planPriceBrl,
          maxClients,
          planExpiresAt,
          planActivatedAt,
          freeImageTotal,
          freeAppTotal,
          freePixTotal,
          aiFreeUntil,
          aiCycleStartedAt,
          now,
          now,
        ],
      );

      await tx.execute(
        `INSERT INTO reseller_profiles (
          id, tenant_id, brand_name, support_whatsapp, support_email,
          credit_balance, unit_price_cents, default_offline_grace_hours, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          profileId,
          tenantId,
          brandName,
          supportWhatsapp,
          supportEmail,
          initialCredits,
          unitPriceCents,
          defaultGrace,
          now,
          now,
        ],
      );

      await tx.execute(
        `INSERT INTO users (
          id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled,
          failed_attempts, locked_until, status, token_state_json, created_at
        ) VALUES (?, ?, ?, ?, 'reseller_owner', NULL, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
        [ownerUserId, tenantId, ownerEmail, hashPassword(ownerPassword, app.config.passwordPepper), false, now],
      );

      if (initialCredits > 0) {
        await tx.execute(
          `INSERT INTO credit_transactions (
            id, tenant_id, actor_user_id, idempotency_key, type, amount,
            balance_before, balance_after, reference_type, reference_id, notes, created_at
          ) VALUES (?, ?, ?, ?, 'GRANT', ?, 0, ?, 'onboarding', ?, 'Créditos iniciais de cadastro', ?)`,
          [randomId(), tenantId, master.id, `onboard:${tenantId}`, initialCredits, initialCredits, tenantId, now],
        );
      }

      await tx.execute(
        `INSERT INTO launcher_profiles (
          id, tenant_id, scope, target_id, name, version, parent_profile_id,
          display_brand, primary_button_label, tv_app_package, show_common_apps_section,
          common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
          support_contact, is_active, created_at, updated_at
        ) VALUES (?, ?, 'TENANT_DEFAULT', NULL, 'Perfil Padrão', 1, NULL, ?, 'Assistir TV', NULL, ?, '["com.google.android.youtube.tv","com.netflix.ninja"]', '{"primary":"#0C5CAB","primaryColor":"#0C5CAB","background":"#09090b","backgroundColor":"#09090b","accent":"#10b981","accentColor":"#10b981","auto_open_tv_on_start":true,"auto_open_tv_on_boot":true,"auto_open_tv_delay_sec":3}', '{"heroRatio":"16:9","mode":"hero-cards","auto_open_tv_on_start":true,"auto_open_tv_on_boot":true,"auto_open_tv_delay_sec":3}', ?, 'Suporte oficial disponível', ?, ?, ?, ?)`,
        [randomId(), tenantId, brandName, true, `Bem-vindo à ${brandName}`, supportWhatsapp, true, now, now],
      );
    });

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'CREATE_RESELLER',
      entityType: 'tenant',
      entityId: tenantId,
      justification,
      ipAddress: ctx.ip,
      after: {
        tenant_id: tenantId,
        slug,
        name,
        owner_email: ownerEmail,
        billing_mode: billingModeRaw,
        plan_name: planName,
        plan_price_brl: planPriceBrl,
        max_clients: maxClients,
        initial_credits: initialCredits,
      },
    });

    const createdTiming = computeTrialAndExpiryMetrics(
      billingModeRaw as BillingMode,
      planExpiresAt,
    );
    const createdQuotaSummary = await getPartnerQuotaSummary(app.db, tenantId, { settings });
    sendJson(ctx.res, 201, {
      id: tenantId,
      tenant_id: tenantId,
      slug,
      name,
      brand_name: brandName,
      status: 'ACTIVE',
      plan_type: planType,
      billing_mode: billingModeRaw,
      plan_name: planName,
      plan_price_brl: planPriceBrl,
      max_clients: maxClients,
      ...createdTiming,
      credit_balance: initialCredits,
      unit_price_cents: unitPriceCents,
      owner_user: { id: ownerUserId, email: ownerEmail, role: 'reseller_owner' },
      quota_summary: createdQuotaSummary,
      created_at: now,
    });
  };

  router.post('/api/v1/master/resellers', createResellerHandler);
  router.post('/api/v1/master/tenants', createResellerHandler);

  // PATCH /api/v1/master/resellers/:id & alias /api/v1/master/tenants/:id
  const updateResellerHandler = async (ctx: Parameters<Parameters<MiniRouter['patch']>[1]>[0]) => {
    const master = await requireMaster(app, ctx);
    const tenantId = ctx.params.id!;
    const existing = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM tenants WHERE id = ?',
      [tenantId],
    );
    if (!existing) throw new NotFoundError('Revendedor não encontrado.');

    const now = nowIso();
    const status = optionalString(ctx.body, 'status');
    const name = optionalString(ctx.body, 'name');
    let planType = optionalString(ctx.body, 'plan_type');
    let billingMode = optionalString(ctx.body, 'billing_mode')?.toUpperCase() ?? null;
    let planName = optionalString(ctx.body, 'plan_name');
    let planPriceBrl = optionalNumber(ctx.body, 'plan_price_brl');
    let maxClients = optionalInt(ctx.body, 'max_clients', { min: 1 });
    const hasPlanExpiresField = Object.prototype.hasOwnProperty.call(ctx.body, 'plan_expires_at');
    const clearPlanExpiresAt = hasPlanExpiresField && ctx.body.plan_expires_at === null;
    const planExpiresRaw = optionalString(ctx.body, 'plan_expires_at');
    let planExpiresAt = planExpiresRaw ? toIsoStringSafe(planExpiresRaw) : null;

    const activateFixedPlan = optionalBoolean(ctx.body, 'activate_fixed_plan') === true;
    const extendTrialHours = optionalNumber(ctx.body, 'extend_trial_hours');

    if (activateFixedPlan) {
      billingMode = 'FIXED_PLAN';
      planType = planType ?? 'PRO';
      planName = planName ?? 'Plano Fixo 100 Clientes';
      planPriceBrl = planPriceBrl ?? 100;
      maxClients = maxClients ?? 100;
      planExpiresAt =
        planExpiresAt ?? new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
    } else if (extendTrialHours !== null) {
      if (!Number.isFinite(extendTrialHours) || extendTrialHours <= 0) {
        throw new BadRequestError('extend_trial_hours deve ser um número positivo.');
      }
      const currentExpMs = existing.plan_expires_at
        ? toEpochMsSafe(existing.plan_expires_at, 0)
        : 0;
      const baseMs = Math.max(Date.now(), currentExpMs);
      billingMode = 'TRIAL';
      planType = planType ?? 'TRIAL';
      planName = planName ?? TRIAL_PLAN_NAME;
      planPriceBrl = planPriceBrl ?? 0;
      maxClients = maxClients ?? TRIAL_MAX_CLIENTS;
      planExpiresAt = new Date(baseMs + extendTrialHours * 3600_000).toISOString();
    }

    const brandName = optionalString(ctx.body, 'brand_name');
    const unitPriceCents = optionalInt(ctx.body, 'unit_price_cents', { min: 0 });
    const defaultGrace = optionalInt(ctx.body, 'default_offline_grace_hours', { min: 0 });
    const supportWhatsapp =
      ctx.body.support_whatsapp !== undefined
        ? normalizeRealWhatsapp(optionalString(ctx.body, 'support_whatsapp'))
        : null;
    const supportEmail = optionalString(ctx.body, 'support_email');

    if (status && !['PENDING', 'ACTIVE', 'SUSPENDED', 'ARCHIVED'].includes(status)) {
      throw new BadRequestError('status inválido. Use PENDING, ACTIVE, SUSPENDED ou ARCHIVED.');
    }
    if (billingMode && !['TRIAL', 'FIXED_PLAN', 'CREDITS'].includes(billingMode)) {
      throw new BadRequestError('billing_mode inválido. Use TRIAL, FIXED_PLAN ou CREDITS.');
    }

    const settings = await getPlatformMonetizationSettings(app.db);

    await app.db.transaction(async (tx) => {
      if (activateFixedPlan) {
        await activateFixedPlanBenefitInTx(tx, {
          tenantId,
          actorUserId: master.id,
          settings,
          notes:
            optionalString(ctx.body, 'justification') ??
            'Ativação 1-clique do Plano Fixo via PATCH /master/resellers/:id',
          planPriceOverride: optionalNumber(ctx.body, 'plan_price_brl'),
          maxClientsOverride: optionalInt(ctx.body, 'max_clients', { min: 1 }),
          planExpiresAtOverride: planExpiresRaw ? toIsoStringSafe(planExpiresRaw) : null,
          planNameOverride: optionalString(ctx.body, 'plan_name'),
        });
        if (status || name) {
          await tx.execute(
            `UPDATE tenants
             SET status = COALESCE(?, status),
                 name = COALESCE(?, name),
                 updated_at = ?
             WHERE id = ?`,
            [status, name, now, tenantId],
          );
        }
      } else if (
        status ||
        name ||
        planType ||
        billingMode ||
        planName ||
        planPriceBrl !== null ||
        maxClients !== null ||
        planExpiresAt !== null ||
        clearPlanExpiresAt
      ) {
        const planExpiresSql = clearPlanExpiresAt
          ? 'plan_expires_at = NULL,'
          : 'plan_expires_at = COALESCE(?, plan_expires_at),';
        const params: Array<string | number | null> = [
          status,
          name,
          planType,
          billingMode,
          planName,
          planPriceBrl,
          maxClients !== null ? Math.max(1, Math.floor(maxClients)) : null,
        ];
        if (!clearPlanExpiresAt) {
          params.push(planExpiresAt);
        }
        params.push(now, tenantId);
        await tx.execute(
          `UPDATE tenants
           SET status = COALESCE(?, status),
               name = COALESCE(?, name),
               plan_type = COALESCE(?, plan_type),
               billing_mode = COALESCE(?, billing_mode),
               plan_name = COALESCE(?, plan_name),
               plan_price_brl = COALESCE(?, plan_price_brl),
               max_clients = COALESCE(?, max_clients),
               ${planExpiresSql}
               updated_at = ?
           WHERE id = ?`,
          params,
        );
      }

      if (
        brandName !== null ||
        unitPriceCents !== null ||
        defaultGrace !== null ||
        supportWhatsapp !== null ||
        supportEmail !== null
      ) {
        await tx.execute(
          `UPDATE reseller_profiles
           SET brand_name = COALESCE(?, brand_name),
               unit_price_cents = COALESCE(?, unit_price_cents),
               default_offline_grace_hours = COALESCE(?, default_offline_grace_hours),
               support_whatsapp = COALESCE(?, support_whatsapp),
               support_email = COALESCE(?, support_email),
               updated_at = ?
           WHERE tenant_id = ?`,
          [brandName, unitPriceCents, defaultGrace, supportWhatsapp, supportEmail, now, tenantId],
        );
      }
    });

    const updated = await app.db.queryOne<Record<string, unknown>>(
      `SELECT t.*, rp.brand_name, rp.credit_balance, rp.unit_price_cents, rp.default_offline_grace_hours
       FROM tenants t LEFT JOIN reseller_profiles rp ON rp.tenant_id = t.id WHERE t.id = ?`,
      [tenantId],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: activateFixedPlan
        ? 'ACTIVATE_FIXED_PLAN'
        : extendTrialHours !== null
          ? 'EXTEND_TRIAL_PLAN'
          : 'UPDATE_RESELLER',
      entityType: 'tenant',
      entityId: tenantId,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Atualização administrativa de revendedor'),
      ipAddress: ctx.ip,
      before: existing,
      after: updated,
    });

    if (updated) {
      const rawUpdatedMode = String(updated.billing_mode ?? 'FIXED_PLAN').toUpperCase();
      const updatedMode: BillingMode =
        rawUpdatedMode === 'TRIAL'
          ? 'TRIAL'
          : rawUpdatedMode === 'CREDITS'
            ? 'CREDITS'
            : 'FIXED_PLAN';
      const quotaSummary = await getPartnerQuotaSummary(app.db, tenantId, { settings });
      sendJson(ctx.res, 200, {
        ...updated,
        billing_mode: updatedMode,
        ...computeTrialAndExpiryMetrics(updatedMode, quotaSummary.plan_expires_at),
        quota_summary: quotaSummary,
      });
      return;
    }

    sendJson(ctx.res, 200, updated);
  };

  router.patch('/api/v1/master/resellers/:id', updateResellerHandler);
  router.patch('/api/v1/master/tenants/:id', updateResellerHandler);

  // ===========================================================================
  // [v4.0] MONETIZAÇÃO MASTER, PIX MASTER, PEDIDOS UPGRADE & AÇÕES DE COTA
  // ===========================================================================
  const getMasterMonetizationSettingsHandler = async (
    ctx: Parameters<Parameters<MiniRouter['get']>[1]>[0],
  ) => {
    await requireMaster(app, ctx);
    const settings = await getPlatformMonetizationSettings(app.db);
    const aiMetrics = await getMasterAiMetrics(app);
    sendJson(ctx.res, 200, {
      ...formatSettingsForMasterApi(settings, app),
      ai_metrics: aiMetrics,
      metrics: aiMetrics,
    });
  };

  router.get('/api/v1/master/monetization', getMasterMonetizationSettingsHandler);
  router.get('/api/v1/master/monetization/settings', getMasterMonetizationSettingsHandler);

  router.put('/api/v1/master/monetization/settings', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const updated = await updatePlatformMonetizationSettings(app, ctx.body, {
      id: master.id,
      role: master.role,
      ip: ctx.ip,
    });
    sendJson(ctx.res, 200, formatSettingsForMasterApi(updated, app));
  });

  router.get('/api/v1/master/upgrade-orders', async (ctx) => {
    await requireMaster(app, ctx);
    await expireStaleUpgradeOrders(app.db);
    const statusFilter = ctx.query.get('status')?.toUpperCase() ?? null;

    const rows =
      statusFilter && ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED'].includes(statusFilter)
        ? await app.db.query<Record<string, unknown>>(
            `SELECT o.*, t.name AS tenant_name, t.slug AS tenant_slug,
                    rp.brand_name,
                    ${OWNER_EMAIL_SUBQUERY}
             FROM reseller_upgrade_orders o
             LEFT JOIN tenants t ON t.id = o.tenant_id
             LEFT JOIN reseller_profiles rp ON rp.tenant_id = o.tenant_id
             WHERE o.status = ?
             ORDER BY o.created_at DESC
             LIMIT 200`,
            [statusFilter],
          )
        : await app.db.query<Record<string, unknown>>(
            `SELECT o.*, t.name AS tenant_name, t.slug AS tenant_slug,
                    rp.brand_name,
                    ${OWNER_EMAIL_SUBQUERY}
             FROM reseller_upgrade_orders o
             LEFT JOIN tenants t ON t.id = o.tenant_id
             LEFT JOIN reseller_profiles rp ON rp.tenant_id = o.tenant_id
             ORDER BY o.created_at DESC
             LIMIT 200`,
          );

    const formatted = rows.map(formatUpgradeOrderRow);
    const pendingCount = formatted.filter((r) => r.status === 'PENDING').length;
    const paidTotalBrl =
      Math.round(
        formatted
          .filter((r) => r.status === 'PAID')
          .reduce((acc, r) => acc + asNumber(r.amount_brl, 0), 0) * 100,
      ) / 100;

    sendJson(ctx.res, 200, formatted, {
      total: formatted.length,
      pending_count: pendingCount,
      paid_total_brl: paidTotalBrl,
    });
  });

  router.post('/api/v1/master/upgrade-orders/:id/confirm', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const result = await fulfillUpgradeOrder(app.db, {
      orderId: ctx.params.id!,
      paymentSource: 'MANUAL_MASTER',
      payerName: optionalString(ctx.body, 'payer_name') ?? 'Confirmação Manual Master',
      confirmedByUserId: master.id,
      actorRole: master.role,
      ipAddress: ctx.ip,
      justification:
        optionalString(ctx.body, 'justification') ??
        optionalString(ctx.body, 'notes') ??
        optionalString(ctx.body, 'reason') ??
        String(ctx.headers['x-audit-justification'] ?? 'Confirmação 1-clique de PIX Master'),
    });
    sendJson(ctx.res, 200, result);
  });

  router.post('/api/v1/master/upgrade-orders/:id/cancel', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const order = await cancelUpgradeOrder(app.db, {
      orderId: ctx.params.id!,
      actorUserId: master.id,
      actorRole: master.role,
      ipAddress: ctx.ip,
      justification:
        optionalString(ctx.body, 'justification') ??
        optionalString(ctx.body, 'notes') ??
        optionalString(ctx.body, 'reason') ??
        String(ctx.headers['x-audit-justification'] ?? 'Cancelamento manual de pedido PIX'),
    });
    sendJson(ctx.res, 200, { ...order, order });
  });

  const quotaActionHandler = async (
    ctx: Parameters<Parameters<MiniRouter['post']>[1]>[0],
  ) => {
    const master = await requireMaster(app, ctx);
    const rawAction = requireString(ctx.body, 'action', 'action').toUpperCase();
    if (!VALID_MASTER_QUOTA_ACTIONS.includes(rawAction as MasterQuotaAction)) {
      throw new BadRequestError(
        `Ação inválida. Use: ${VALID_MASTER_QUOTA_ACTIONS.join(', ')}.`,
      );
    }

    const result = await applyMasterQuotaAction(app, {
      tenantId: ctx.params.id!,
      action: rawAction as MasterQuotaAction,
      actorUserId: master.id,
      actorRole: master.role,
      ipAddress: ctx.ip,
      creditsAmount: optionalNumber(ctx.body, 'credits_amount'),
      aiDays: optionalNumber(ctx.body, 'ai_days'),
      extraClients: optionalNumber(ctx.body, 'extra_clients'),
      justification:
        optionalString(ctx.body, 'justification') ??
        (ctx.headers['x-audit-justification']
          ? String(ctx.headers['x-audit-justification'])
          : null),
    });

    sendJson(ctx.res, 200, result);
  };

  router.post('/api/v1/master/resellers/:id/quota-action', quotaActionHandler);
  router.post('/api/v1/master/tenants/:id/quota-action', quotaActionHandler);

  // GET /api/v1/master/devices (visão global + filtros + dados para Galeria Visual de Aparelhos)
  router.get('/api/v1/master/devices', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await reconcileStaleDevicesOffline(app.db);
    const tenantFilter = ctx.query.get('tenant_id');
    const statusFilter = ctx.query.get('online_status');
    const vpnFilter = ctx.query.get('vpn_status');
    const deviceTypeFilter = ctx.query.get('device_type');
    const modelFilter = ctx.query.get('model');

    const clauses: string[] = [];
    const params: string[] = [];
    if (tenantFilter) {
      clauses.push('d.tenant_id = ?');
      params.push(tenantFilter);
    }
    if (statusFilter) {
      clauses.push('d.online_status = ?');
      params.push(statusFilter);
    }
    if (vpnFilter) {
      clauses.push('d.vpn_status = ?');
      params.push(vpnFilter);
    }
    if (deviceTypeFilter) {
      clauses.push('d.device_type = ?');
      params.push(deviceTypeFilter.trim().toUpperCase());
    }
    if (modelFilter) {
      clauses.push('LOWER(d.model) LIKE ?');
      params.push(`%${modelFilter.toLowerCase()}%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT
        d.*,
        t.name AS reseller_name,
        t.name AS tenant_name,
        c.name AS customer_name,
        dc.is_device_owner AS device_owner_active,
        (SELECT l.status FROM licenses l WHERE l.device_id = d.id ORDER BY l.created_at DESC LIMIT 1) AS license_status,
        (SELECT l.plan_type FROM licenses l WHERE l.device_id = d.id ORDER BY l.created_at DESC LIMIT 1) AS license_plan,
        (SELECT COUNT(*) FROM alerts a WHERE a.device_id = d.id AND a.status = 'OPEN') AS open_alerts_count,
        (SELECT COUNT(*) FROM alerts a WHERE a.device_id = d.id AND a.status = 'OPEN') AS alerts_count
      FROM devices d
      LEFT JOIN tenants t ON t.id = d.tenant_id
      LEFT JOIN customers c ON c.id = d.customer_id
      LEFT JOIN device_capabilities dc ON dc.device_id = d.id AND dc.tenant_id = d.tenant_id
      ${where}
      ORDER BY d.updated_at DESC
      LIMIT 300`,
      params,
    );

    if (tenantFilter) {
      await recordAuditLog(app.db, {
        actorUserId: master.id,
        actorRole: master.role,
        targetTenantId: tenantFilter,
        action: 'MASTER_VIEW_TENANT_DEVICES',
        entityType: 'device',
        justification: String(ctx.headers['x-audit-justification'] ?? 'Consulta global de dispositivos no Painel Master'),
        ipAddress: ctx.ip,
      });
    }

    const enriched = await enrichDeviceRowsBatch(app, rows, tenantFilter ?? null);

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  // [v3.1] DELETE /api/v1/master/devices/:id (remoção segura global sem erro de FK + auditoria)
  router.delete('/api/v1/master/devices/:id', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const id = ctx.params.id!;
    const existing = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [id],
    );
    if (!existing) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const deleted = await deleteDeviceSafely(app.db, {
      deviceId: id,
      tenantId: String(existing.tenant_id),
      actorUserId: master.id,
      actorRole: master.role,
      ipAddress: ctx.ip,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Remoção administrativa de TV Box pelo Painel Master',
        ),
      deviceSnapshot: existing,
    });

    sendJson(ctx.res, 200, deleted);
  });

  // [v5.0.0] PATCH /api/v1/master/devices/:id/shield (Escudo DNS + Quarentena Ativa + auditoria obrigatória)
  router.patch('/api/v1/master/devices/:id/shield', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const id = ctx.params.id!;
    const existing = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [id],
    );
    if (!existing) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const result = await applyDeviceShieldUpdate(app, {
      device: existing,
      tenantId: String(existing.tenant_id),
      actorUserId: master.id,
      actorRole: master.role,
      ipAddress: ctx.ip,
      body: ctx.body,
      auditAction: 'MASTER_UPDATE_DEVICE_SHIELD',
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Atualização administrativa da blindagem v5.0.0 (Escudo DNS / Quarentena) no Painel Master',
        ),
    });

    sendJson(ctx.res, 200, result);
  });

  // GET /api/v1/master/customers
  router.get('/api/v1/master/customers', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT c.*, t.name AS reseller_name
       FROM customers c LEFT JOIN tenants t ON t.id = c.tenant_id
       ORDER BY c.created_at DESC LIMIT 300`,
    );
    // [A-02] Omite ciphertexts sensíveis (tv_password_enc, protected_doc_enc) da listagem global
    const sanitized = rows.map((r) => {
      const {
        tv_password_enc: tvPassEnc,
        protected_doc_enc: docEnc,
        ...safeRow
      } = r;
      return {
        ...safeRow,
        show_due_date_on_tv: asBool(r.show_due_date_on_tv),
        auto_lock_on_overdue: asBool(r.auto_lock_on_overdue),
        next_due_date: r.next_due_date ? toIsoStringSafe(r.next_due_date) : null,
        has_protected_data: Boolean(tvPassEnc || docEnc),
      };
    });
    sendJson(ctx.res, 200, sanitized, { total: sanitized.length });
  });

  // GET /api/v1/master/licenses
  router.get('/api/v1/master/licenses', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT l.*, t.name AS reseller_name, d.alias AS device_alias, c.name AS customer_name
       FROM licenses l
       LEFT JOIN tenants t ON t.id = l.tenant_id
       LEFT JOIN devices d ON d.id = l.device_id
       LEFT JOIN customers c ON c.id = l.customer_id
       ORDER BY l.created_at DESC LIMIT 300`,
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  // GET /api/v1/master/credits/transactions
  router.get('/api/v1/master/credits/transactions', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT ct.*, t.name AS reseller_name
       FROM credit_transactions ct
       LEFT JOIN tenants t ON t.id = ct.tenant_id
       ORDER BY ct.created_at DESC LIMIT 300`,
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  // GET /api/v1/master/profiles
  router.get('/api/v1/master/profiles', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT lp.*, t.name AS reseller_name
       FROM launcher_profiles lp
       LEFT JOIN tenants t ON t.id = lp.tenant_id
       WHERE lp.is_active = ?
       ORDER BY lp.updated_at DESC LIMIT 200`,
      [true],
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({
        ...r,
        is_active: asBool(r.is_active),
        theme: parseJsonSafe(r.theme_json, {}),
        layout: parseJsonSafe(r.layout_json, {}),
      })),
      { total: rows.length },
    );
  });

  // GET /api/v1/master/installation-jobs
  router.get('/api/v1/master/installation-jobs', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT ij.*, t.name AS reseller_name
       FROM installation_jobs ij LEFT JOIN tenants t ON t.id = ij.tenant_id
       ORDER BY ij.started_at DESC LIMIT 200`,
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  // GET /api/v1/master/update-jobs
  router.get('/api/v1/master/update-jobs', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT uj.*, t.name AS reseller_name, a.package_name
       FROM update_jobs uj
       LEFT JOIN tenants t ON t.id = uj.tenant_id
       LEFT JOIN applications a ON a.id = uj.application_id
       ORDER BY uj.created_at DESC LIMIT 200`,
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  // GET /api/v1/master/audit-logs
  router.get('/api/v1/master/audit-logs', async (ctx) => {
    await requireMaster(app, ctx);
    const limit = Math.min(500, Math.max(1, asNumber(ctx.query.get('limit'), 200)));
    const rows = await app.db.query<Record<string, unknown>>(
      'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?',
      [limit],
    );
    sendJson(ctx.res, 200, rows, { total: rows.length });
  });

  // GET /api/v1/master/security-events
  router.get('/api/v1/master/security-events', async (ctx) => {
    await requireMaster(app, ctx);
    const limit = Math.min(500, Math.max(1, asNumber(ctx.query.get('limit'), 200)));
    const rows = await app.db.query<Record<string, unknown>>(
      'SELECT * FROM security_events ORDER BY created_at DESC LIMIT ?',
      [limit],
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({ ...r, details: parseJsonSafe(r.details_json, {}) })),
      { total: rows.length },
    );
  });
}
