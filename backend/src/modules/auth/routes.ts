import crypto from 'node:crypto';
import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  hashPassword,
  randomId,
  signJwt,
  verifyJwt,
  verifyPassword,
  verifyTotpCode,
} from '../../shared/crypto.js';
import {
  BadRequestError,
  ConflictError,
  LockedError,
  UnauthorizedError,
} from '../../shared/errors.js';
import {
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import {
  getPartnerQuotaSummary,
  getPlatformMonetizationSettings,
} from '../commercial/monetization.js';
import { normalizeRealWhatsapp } from '../../shared/pix-brcode.js';
import {
  buildSafeAutoTenantSlug,
  validateCustomTenantSlug,
} from '../../shared/slug.js';
import {
  getTenantPlanSummary,
  TRIAL_DURATION_HOURS,
  TRIAL_MAX_CLIENTS,
  TRIAL_PLAN_NAME,
} from '../commercial/service.js';
import { isTenantCrmSyncAllowed } from '../crm-sync/service.js';
import { authenticateUser, type UserTokenState } from './guard.js';

const ACCESS_TOKEN_TTL_SEC = 15 * 60; // 15 minutos
const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 60 * 60; // 30 dias
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_BASE_MINUTES = 15;

const MASTER_PERMISSIONS = [
  'master:overview',
  'master:resellers',
  'master:credits',
  'master:vpn-servers',
  'master:protected-apps',
  'master:devices',
  'master:alerts',
  'master:audit',
  'master:security',
  'master:metrics',
] as const;

const PARTNER_OWNER_PERMISSIONS = [
  'partner:overview',
  'partner:customers',
  'partner:devices',
  'partner:commands',
  'partner:licenses',
  'partner:credits',
  'partner:profiles',
  'partner:assets',
  'partner:applications',
  'partner:installations',
  'partner:updates',
  'partner:alerts',
] as const;

const PARTNER_TECH_PERMISSIONS = [
  'partner:overview',
  'partner:customers',
  'partner:devices',
  'partner:commands',
  'partner:installations',
  'partner:alerts',
] as const;

interface EffectiveTenantAuthContext {
  effectiveTenantId: string | null;
  homeTenantId: string | null;
  hasActiveHomeTenant: boolean;
  tenantSlug: string | null;
  brandName: string | null;
  publicPageUrl: string | null;
  crmSyncAllowed: boolean;
  resellerProfile: Record<string, unknown> | null;
}

async function resolveEffectiveTenantContext(
  app: AppContext,
  params: { tenantId: string | null; homeTenantId: string | null },
): Promise<EffectiveTenantAuthContext> {
  const candidateTenantId = params.tenantId ?? params.homeTenantId ?? null;
  if (!candidateTenantId) {
    return {
      effectiveTenantId: null,
      homeTenantId: null,
      hasActiveHomeTenant: false,
      tenantSlug: null,
      brandName: null,
      publicPageUrl: null,
      crmSyncAllowed: false,
      resellerProfile: null,
    };
  }

  const isFromHomeTenant = !params.tenantId && Boolean(params.homeTenantId);
  const tRow = await app.db.queryOne<{
    id: string;
    slug: string;
    name: string;
    status: string;
    crm_sync_config_json: string | null;
  }>('SELECT id, slug, name, status, crm_sync_config_json FROM tenants WHERE id = ?', [
    candidateTenantId,
  ]);

  // Se for home_tenant_id do super_admin e a revenda estiver suspensa/inativa/inexistente,
  // nunca bloqueia o login/sessão Master — apenas omite o contexto de revenda ativa.
  if (isFromHomeTenant && (!tRow || tRow.status !== 'ACTIVE')) {
    return {
      effectiveTenantId: null,
      homeTenantId: null,
      hasActiveHomeTenant: false,
      tenantSlug: null,
      brandName: null,
      publicPageUrl: null,
      crmSyncAllowed: false,
      resellerProfile: null,
    };
  }

  const resellerProfile = await app.db.queryOne<Record<string, unknown>>(
    'SELECT brand_name, support_whatsapp, support_email, credit_balance, unit_price_cents, default_offline_grace_hours FROM reseller_profiles WHERE tenant_id = ?',
    [candidateTenantId],
  );

  const tenantSlug = tRow?.slug ?? null;
  const profileBrand =
    typeof resellerProfile?.brand_name === 'string' && resellerProfile.brand_name.trim()
      ? resellerProfile.brand_name.trim()
      : null;
  const brandName = profileBrand ?? tRow?.name ?? null;
  const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
  const publicPageUrl = tenantSlug ? `${basePublicUrl}/${encodeURIComponent(tenantSlug)}` : null;
  const crmSyncAllowed = isTenantCrmSyncAllowed(tRow?.crm_sync_config_json);

  return {
    effectiveTenantId: candidateTenantId,
    homeTenantId: isFromHomeTenant ? candidateTenantId : (params.homeTenantId ?? null),
    hasActiveHomeTenant: isFromHomeTenant,
    tenantSlug,
    brandName,
    publicPageUrl,
    crmSyncAllowed,
    resellerProfile,
  };
}

function parseTokenState(raw: string | null | undefined): UserTokenState {
  const parsed = parseJsonSafe<UserTokenState>(raw, { active_jtis: [], revoked_jtis: [] });
  return {
    active_jtis: Array.isArray(parsed.active_jtis) ? parsed.active_jtis : [],
    revoked_jtis: Array.isArray(parsed.revoked_jtis) ? parsed.revoked_jtis : [],
  };
}

function trimTokenState(state: UserTokenState): UserTokenState {
  return {
    active_jtis: state.active_jtis.slice(-20),
    revoked_jtis: state.revoked_jtis.slice(-100),
  };
}

export function registerAuthRoutes(router: MiniRouter, app: AppContext): void {
  // POST /api/v1/auth/register & alias /api/v1/auth/register-partner (Auto-cadastro público Teste Grátis 2h / 5 clientes)
  const selfRegisterPartnerHandler = async (
    ctx: Parameters<Parameters<MiniRouter['post']>[1]>[0],
  ) => {
    app.rateLimiter.check(`register:${ctx.ip}`, 10, 3600_000);

    const name = requireString(ctx.body, 'name', 'nome da revenda');
    const brandName = optionalString(ctx.body, 'brand_name') ?? name;
    const email = requireString(ctx.body, 'email', 'e-mail').toLowerCase();
    const password = requireString(ctx.body, 'password', 'senha');
    const whatsapp = normalizeRealWhatsapp(
      optionalString(ctx.body, 'whatsapp') ?? optionalString(ctx.body, 'support_whatsapp'),
    );

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestError('Informe um endereço de e-mail válido.');
    }
    if (password.length < 8) {
      throw new BadRequestError('A senha deve ter pelo menos 8 caracteres.');
    }

    const requestedSlug = optionalString(ctx.body, 'slug');
    const baseSlug = requestedSlug
      ? validateCustomTenantSlug(requestedSlug)
      : buildSafeAutoTenantSlug(name);

    const created = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const existingEmail = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM users WHERE email = ?',
        [email],
      );
      if (existingEmail) {
        throw new ConflictError('Já existe uma conta cadastrada com este e-mail.');
      }

      let slug = baseSlug;
      const existingSlug = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?)',
        [slug],
      );
      if (existingSlug) {
        if (requestedSlug) {
          throw new ConflictError(
            `O endereço '/${slug}' já está em uso. Escolha outro slug exclusivo para sua revenda.`,
            'SLUG_ALREADY_IN_USE',
          );
        }
        slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
      }

      const settings = await getPlatformMonetizationSettings(app.db);
      const effectiveTrialHours = settings.trial_duration_hours || TRIAL_DURATION_HOURS;
      const effectiveTrialMaxClients = settings.trial_max_clients || TRIAL_MAX_CLIENTS;
      const effectiveTrialPlanName =
        effectiveTrialHours === TRIAL_DURATION_HOURS && effectiveTrialMaxClients === TRIAL_MAX_CLIENTS
          ? TRIAL_PLAN_NAME
          : `Teste Grátis ${effectiveTrialHours}h (até ${effectiveTrialMaxClients} clientes)`;

      const tenantId = randomId();
      const profileId = randomId();
      const ownerUserId = randomId();
      const now = nowIso();
      const planExpiresAt = new Date(
        Date.now() + effectiveTrialHours * 3600_000,
      ).toISOString();

      const access = signJwt(
        {
          sub: ownerUserId,
          typ: 'access',
          role: 'reseller_owner',
          tenant_id: tenantId,
          email,
        },
        app.config.jwtSecret,
        ACCESS_TOKEN_TTL_SEC,
      );
      const refresh = signJwt(
        {
          sub: ownerUserId,
          typ: 'refresh',
          role: 'reseller_owner',
          tenant_id: tenantId,
          email,
        },
        app.config.jwtRefreshSecret,
        REFRESH_TOKEN_TTL_SEC,
      );
      const tokenStateJson = JSON.stringify(
        trimTokenState({ active_jtis: [refresh.jti], revoked_jtis: [] }),
      );

      await app.db.transaction(async (tx) => {
        // Blindagem #1: Trial NUNCA recebe 7d IA nem cotas de produção (free_*_quota_total = 0, ai_free_until = NULL)
        await tx.execute(
          `INSERT INTO tenants (
            id, slug, name, status, plan_type,
            billing_mode, plan_name, plan_price_brl, max_clients, plan_expires_at, pix_config_json,
            plan_activated_at, change_credits,
            free_image_quota_total, free_image_quota_used,
            free_app_quota_total, free_app_quota_used,
            free_pix_quota_total, free_pix_quota_used,
            ai_free_until, ai_paid_until, ai_demo_used,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'ACTIVE', 'TRIAL', 'TRIAL', ?, 0, ?, ?, '{}', NULL, 0, 0, 0, 0, 0, 0, 0, NULL, NULL, 0, ?, ?)`,
          [
            tenantId,
            slug,
            name,
            effectiveTrialPlanName,
            effectiveTrialMaxClients,
            planExpiresAt,
            now,
            now,
          ],
        );

        await tx.execute(
          `INSERT INTO reseller_profiles (
            id, tenant_id, brand_name, support_whatsapp, support_email,
            credit_balance, unit_price_cents, default_offline_grace_hours, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, 1500, 72, ?, ?)`,
          [profileId, tenantId, brandName, whatsapp, email, now, now],
        );

        await tx.execute(
          `INSERT INTO users (
            id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled,
            failed_attempts, locked_until, status, token_state_json, created_at
          ) VALUES (?, ?, ?, ?, 'reseller_owner', NULL, ?, 0, NULL, 'ACTIVE', ?, ?)`,
          [
            ownerUserId,
            tenantId,
            email,
            hashPassword(password, app.config.passwordPepper),
            false,
            tokenStateJson,
            now,
          ],
        );

        await tx.execute(
          `INSERT INTO launcher_profiles (
            id, tenant_id, scope, target_id, name, version, parent_profile_id,
            display_brand, primary_button_label, tv_app_package, show_common_apps_section,
            common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
            support_contact, is_active, created_at, updated_at
          ) VALUES (?, ?, 'TENANT_DEFAULT', NULL, 'Perfil Padrão', 1, NULL, ?, 'Assistir TV', NULL, ?, '["com.google.android.youtube.tv","com.netflix.ninja"]', '{"primary":"#0C5CAB","primaryColor":"#0C5CAB","background":"#09090b","backgroundColor":"#09090b","accent":"#10b981","accentColor":"#10b981","auto_open_tv_on_start":true,"auto_open_tv_on_boot":true,"auto_open_tv_delay_sec":3}', '{"heroRatio":"16:9","mode":"hero-cards","auto_open_tv_on_start":true,"auto_open_tv_on_boot":true,"auto_open_tv_delay_sec":3}', ?, 'Suporte oficial disponível', ?, ?, ?, ?)`,
          [
            randomId(),
            tenantId,
            brandName,
            true,
            `Bem-vindo à ${brandName}`,
            whatsapp,
            true,
            now,
            now,
          ],
        );

        await recordAuditLog(tx, {
          actorUserId: ownerUserId,
          actorRole: 'reseller_owner',
          targetTenantId: tenantId,
          action: 'SELF_REGISTER_TRIAL_PARTNER',
          entityType: 'tenant',
          entityId: tenantId,
          justification: `Autocadastro público de novo revendedor no ${effectiveTrialPlanName}`,
          ipAddress: ctx.ip,
          after: {
            tenant_id: tenantId,
            slug,
            name,
            brand_name: brandName,
            email,
            billing_mode: 'TRIAL',
            max_clients: effectiveTrialMaxClients,
            plan_expires_at: planExpiresAt,
          },
        });
      });

      const planSummary = await getTenantPlanSummary(app.db, tenantId);
      const quotas = await getPartnerQuotaSummary(app.db, tenantId, { settings });
      return {
        mfa_required: false,
        access_token: access.token,
        refresh_token: refresh.token,
        expires_in: ACCESS_TOKEN_TTL_SEC,
        user: {
          id: ownerUserId,
          email,
          role: 'reseller_owner' as const,
          tenant_id: tenantId,
          home_tenant_id: null,
          mfa_enabled: false,
          brand_name: brandName,
          crm_sync_allowed: false,
        },
        tenant: {
          id: tenantId,
          slug,
          name,
          billing_mode: 'TRIAL' as const,
          plan_name: effectiveTrialPlanName,
          plan_price_brl: 0,
          max_clients: effectiveTrialMaxClients,
          plan_expires_at: planExpiresAt,
        },
        plan_summary: planSummary,
        quotas,
      };
    });

    sendJson(ctx.res, 201, created);
  };

  router.post('/api/v1/auth/register', selfRegisterPartnerHandler);
  router.post('/api/v1/auth/register-partner', selfRegisterPartnerHandler);

  // POST /api/v1/auth/login
  router.post('/api/v1/auth/login', async (ctx) => {
    app.rateLimiter.check(`login:${ctx.ip}`, 30, 60_000);

    const email = requireString(ctx.body, 'email', 'e-mail').toLowerCase();
    const password = requireString(ctx.body, 'password', 'senha');
    const totpCode = optionalString(ctx.body, 'totp_code');

    const user = await app.db.queryOne<{
      id: string;
      tenant_id: string | null;
      home_tenant_id: string | null;
      email: string;
      password_hash: string;
      role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
      mfa_secret: string | null;
      mfa_enabled: unknown;
      failed_attempts: number;
      locked_until: string | null;
      status: string;
      token_state_json: string;
    }>('SELECT * FROM users WHERE email = ?', [email]);

    if (!user) {
      await recordSecurityEvent(app.db, {
        eventType: 'AUTH_LOGIN_FAILED_UNKNOWN_EMAIL',
        severity: 'WARNING',
        ipAddress: ctx.ip,
        details: { email },
      });
      throw new UnauthorizedError('E-mail ou senha inválidos.');
    }

    if (user.status !== 'ACTIVE' && user.status !== 'LOCKED') {
      throw new UnauthorizedError('Conta desativada ou suspensa.');
    }

    // Verifica lockout ativo
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      await recordSecurityEvent(app.db, {
        tenantId: user.tenant_id,
        actorUserId: user.id,
        eventType: 'AUTH_LOGIN_BLOCKED_LOCKOUT',
        severity: 'WARNING',
        ipAddress: ctx.ip,
        details: { locked_until: user.locked_until },
      });
      throw new LockedError(
        `Conta temporariamente bloqueada após ${MAX_FAILED_ATTEMPTS} tentativas incorretas. Tente após ${user.locked_until}.`,
      );
    }

    // Se tenant estiver suspenso, bloqueia login
    if (user.tenant_id) {
      const tenant = await app.db.queryOne<{ status: string }>(
        'SELECT status FROM tenants WHERE id = ?',
        [user.tenant_id],
      );
      if (!tenant || tenant.status !== 'ACTIVE') {
        throw new UnauthorizedError('Conta de revendedor suspensa ou inativa.');
      }
    }

    const passwordValid = verifyPassword(password, user.password_hash, app.config.passwordPepper);
    if (!passwordValid) {
      const nextAttempts = Number(user.failed_attempts) + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + LOCKOUT_BASE_MINUTES * 60_000).toISOString()
        : null;

      await app.db.execute(
        'UPDATE users SET failed_attempts = ?, locked_until = ?, status = ? WHERE id = ?',
        [nextAttempts, lockedUntil, shouldLock ? 'LOCKED' : 'ACTIVE', user.id],
      );

      await recordSecurityEvent(app.db, {
        tenantId: user.tenant_id,
        actorUserId: user.id,
        eventType: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
        severity: shouldLock ? 'CRITICAL' : 'WARNING',
        ipAddress: ctx.ip,
        details: { email, failed_attempts: nextAttempts, locked_until: lockedUntil },
      });

      if (shouldLock) {
        await upsertGroupedAlert(app.db, {
          tenantId: user.tenant_id,
          severity: 'CRITICAL',
          category: 'SECURITY',
          fingerprint: `auth_lockout:${user.id}`,
          title: 'Conta bloqueada por múltiplas falhas de login',
          message: `O usuário ${user.email} atingiu ${nextAttempts} tentativas falhas consecutivas (IP ${ctx.ip}).`,
          webhookUrl: app.config.alertWebhookUrl,
        });
        throw new LockedError(
          `Conta bloqueada por ${LOCKOUT_BASE_MINUTES} minutos após ${MAX_FAILED_ATTEMPTS} tentativas incorretas.`,
        );
      }

      throw new UnauthorizedError('E-mail ou senha inválidos.');
    }

    // Verifica MFA TOTP se habilitado (obrigatório para super_admin com MFA ativo)
    const mfaEnabled = asBool(user.mfa_enabled);
    if (mfaEnabled) {
      if (!totpCode) {
        sendJson(ctx.res, 200, {
          mfa_required: true,
          access_token: null,
          refresh_token: null,
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            tenant_id: user.tenant_id,
            home_tenant_id: user.home_tenant_id ?? null,
            mfa_enabled: true,
          },
        });
        return;
      }

      if (!user.mfa_secret || !verifyTotpCode(user.mfa_secret, totpCode)) {
        const nextAttempts = Number(user.failed_attempts) + 1;
        const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
        const lockedUntil = shouldLock
          ? new Date(Date.now() + LOCKOUT_BASE_MINUTES * 60_000).toISOString()
          : null;

        await app.db.execute(
          'UPDATE users SET failed_attempts = ?, locked_until = ?, status = ? WHERE id = ?',
          [nextAttempts, lockedUntil, shouldLock ? 'LOCKED' : 'ACTIVE', user.id],
        );

        await recordSecurityEvent(app.db, {
          tenantId: user.tenant_id,
          actorUserId: user.id,
          eventType: 'AUTH_MFA_FAILED',
          severity: 'WARNING',
          ipAddress: ctx.ip,
          details: { email, failed_attempts: nextAttempts },
        });
        throw new UnauthorizedError('Código MFA TOTP inválido ou expirado.', 'INVALID_MFA_CODE');
      }
    }

    // Emite par de tokens (Access 15m + Refresh 30d)
    const access = signJwt(
      {
        sub: user.id,
        typ: 'access',
        role: user.role,
        tenant_id: user.tenant_id,
        email: user.email,
      },
      app.config.jwtSecret,
      ACCESS_TOKEN_TTL_SEC,
    );

    const refresh = signJwt(
      {
        sub: user.id,
        typ: 'refresh',
        role: user.role,
        tenant_id: user.tenant_id,
        email: user.email,
      },
      app.config.jwtRefreshSecret,
      REFRESH_TOKEN_TTL_SEC,
    );

    const tokenState = parseTokenState(user.token_state_json);
    tokenState.active_jtis.push(refresh.jti);

    await app.db.execute(
      'UPDATE users SET failed_attempts = 0, locked_until = NULL, status = ?, token_state_json = ? WHERE id = ?',
      ['ACTIVE', JSON.stringify(trimTokenState(tokenState)), user.id],
    );

    if (user.role === 'super_admin') {
      await recordAuditLog(app.db, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'MASTER_LOGIN',
        entityType: 'user',
        entityId: user.id,
        justification: 'Autenticação administrativa com MFA TOTP',
        ipAddress: ctx.ip,
      });
    }

    const tenantCtx = await resolveEffectiveTenantContext(app, {
      tenantId: user.tenant_id,
      homeTenantId: user.home_tenant_id ?? null,
    });

    sendJson(ctx.res, 200, {
      mfa_required: false,
      access_token: access.token,
      refresh_token: refresh.token,
      expires_in: ACCESS_TOKEN_TTL_SEC,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        tenant_id: tenantCtx.effectiveTenantId,
        home_tenant_id: tenantCtx.homeTenantId,
        tenant_slug: tenantCtx.tenantSlug,
        brand_name: tenantCtx.brandName,
        public_page_url: tenantCtx.publicPageUrl,
        mfa_enabled: mfaEnabled,
        crm_sync_allowed: tenantCtx.crmSyncAllowed,
        reseller_profile: tenantCtx.resellerProfile,
      },
    });
  });

  // POST /api/v1/auth/refresh (rotação + revogação do jti anterior + detecção de reuso)
  router.post('/api/v1/auth/refresh', async (ctx) => {
    app.rateLimiter.check(`refresh:${ctx.ip}`, 60, 60_000);
    const refreshToken = requireString(ctx.body, 'refresh_token', 'refresh_token');
    const payload = verifyJwt(refreshToken, app.config.jwtRefreshSecret);
    if (!payload || payload.typ !== 'refresh' || !payload.sub) {
      throw new UnauthorizedError('Refresh token inválido ou expirado.', 'INVALID_REFRESH_TOKEN');
    }

    const user = await app.db.queryOne<{
      id: string;
      tenant_id: string | null;
      email: string;
      role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
      mfa_enabled: unknown;
      status: string;
      token_state_json: string;
    }>('SELECT * FROM users WHERE id = ?', [payload.sub]);

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedError('Usuário inativo ou inexistente.');
    }

    const tokenState = parseTokenState(user.token_state_json);

    // Detecção de replay de refresh token já rotacionado/revogado!
    if (tokenState.revoked_jtis.includes(payload.jti)) {
      tokenState.revoked_jtis.push(...tokenState.active_jtis);
      tokenState.active_jtis = [];
      await app.db.execute('UPDATE users SET token_state_json = ? WHERE id = ?', [
        JSON.stringify(trimTokenState(tokenState)),
        user.id,
      ]);
      await recordSecurityEvent(app.db, {
        tenantId: user.tenant_id,
        actorUserId: user.id,
        eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { reused_jti: payload.jti },
      });
      throw new UnauthorizedError(
        'Reutilização de refresh token revogado detectada. Todas as sessões foram encerradas por segurança.',
        'REFRESH_TOKEN_REUSED',
      );
    }

    if (!tokenState.active_jtis.includes(payload.jti)) {
      throw new UnauthorizedError('Refresh token não reconhecido ou já revogado.', 'INVALID_REFRESH_TOKEN');
    }

    // Revoga jti anterior e emite novo par
    tokenState.active_jtis = tokenState.active_jtis.filter((j) => j !== payload.jti);
    tokenState.revoked_jtis.push(payload.jti);

    const newAccess = signJwt(
      {
        sub: user.id,
        typ: 'access',
        role: user.role,
        tenant_id: user.tenant_id,
        email: user.email,
      },
      app.config.jwtSecret,
      ACCESS_TOKEN_TTL_SEC,
    );
    const newRefresh = signJwt(
      {
        sub: user.id,
        typ: 'refresh',
        role: user.role,
        tenant_id: user.tenant_id,
        email: user.email,
      },
      app.config.jwtRefreshSecret,
      REFRESH_TOKEN_TTL_SEC,
    );
    tokenState.active_jtis.push(newRefresh.jti);

    await app.db.execute('UPDATE users SET token_state_json = ? WHERE id = ?', [
      JSON.stringify(trimTokenState(tokenState)),
      user.id,
    ]);

    sendJson(ctx.res, 200, {
      access_token: newAccess.token,
      refresh_token: newRefresh.token,
      expires_in: ACCESS_TOKEN_TTL_SEC,
      revoked_jti: payload.jti,
    });
  });

  // POST /api/v1/auth/logout
  router.post('/api/v1/auth/logout', async (ctx) => {
    const user = await authenticateUser(app, ctx);
    const refreshToken = optionalString(ctx.body, 'refresh_token');

    const row = await app.db.queryOne<{ token_state_json: string }>(
      'SELECT token_state_json FROM users WHERE id = ?',
      [user.id],
    );
    const tokenState = parseTokenState(row?.token_state_json);
    tokenState.revoked_jtis.push(user.jti);

    if (refreshToken) {
      const rp = verifyJwt(refreshToken, app.config.jwtRefreshSecret);
      if (rp && rp.sub === user.id) {
        tokenState.active_jtis = tokenState.active_jtis.filter((j) => j !== rp.jti);
        tokenState.revoked_jtis.push(rp.jti);
      }
    }

    await app.db.execute('UPDATE users SET token_state_json = ? WHERE id = ?', [
      JSON.stringify(trimTokenState(tokenState)),
      user.id,
    ]);

    sendJson(ctx.res, 200, { logged_out: true, revoked_jti: user.jti });
  });

  // POST /api/v1/auth/mfa/setup
  router.post('/api/v1/auth/mfa/setup', async (ctx) => {
    const user = await authenticateUser(app, ctx);
    const secret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri(user.email, secret, app.config.mfaIssuer);

    await app.db.execute('UPDATE users SET mfa_secret = ? WHERE id = ?', [secret, user.id]);

    sendJson(ctx.res, 200, {
      secret,
      otpauth_uri: otpauthUri,
      otpauth_url: otpauthUri,
      mfa_enabled: user.mfaEnabled,
    });
  });

  // POST /api/v1/auth/mfa/verify
  router.post('/api/v1/auth/mfa/verify', async (ctx) => {
    const user = await authenticateUser(app, ctx);
    const code = requireString(ctx.body, 'totp_code', 'totp_code');

    const row = await app.db.queryOne<{ mfa_secret: string | null }>(
      'SELECT mfa_secret FROM users WHERE id = ?',
      [user.id],
    );
    if (!row?.mfa_secret) {
      throw new BadRequestError('Execute /api/v1/auth/mfa/setup antes de verificar o código MFA.');
    }
    if (!verifyTotpCode(row.mfa_secret, code)) {
      throw new UnauthorizedError('Código TOTP inválido. Verifique o relógio do autenticador.', 'INVALID_MFA_CODE');
    }

    await app.db.execute('UPDATE users SET mfa_enabled = ? WHERE id = ?', [true, user.id]);

    await recordAuditLog(app.db, {
      actorUserId: user.id,
      actorRole: user.role,
      targetTenantId: user.tenantId,
      action: 'MFA_ENABLED',
      entityType: 'user',
      entityId: user.id,
      ipAddress: ctx.ip,
    });

    sendJson(ctx.res, 200, { mfa_enabled: true, verified_at: nowIso() });
  });

  // GET /api/v1/auth/me
  router.get('/api/v1/auth/me', async (ctx) => {
    const user = await authenticateUser(app, ctx);
    const tenantCtx = await resolveEffectiveTenantContext(app, {
      tenantId: user.tenantId,
      homeTenantId: user.homeTenantId,
    });

    const permissions =
      user.role === 'super_admin'
        ? tenantCtx.hasActiveHomeTenant
          ? Array.from(new Set([...MASTER_PERMISSIONS, ...PARTNER_OWNER_PERMISSIONS]))
          : [...MASTER_PERMISSIONS]
        : user.role === 'reseller_owner'
          ? [...PARTNER_OWNER_PERMISSIONS]
          : [...PARTNER_TECH_PERMISSIONS];

    sendJson(ctx.res, 200, {
      id: user.id,
      email: user.email,
      role: user.role,
      tenant_id: tenantCtx.effectiveTenantId,
      home_tenant_id: tenantCtx.homeTenantId,
      tenant_slug: tenantCtx.tenantSlug,
      brand_name: tenantCtx.brandName,
      public_page_url: tenantCtx.publicPageUrl,
      mfa_enabled: user.mfaEnabled,
      crm_sync_allowed: tenantCtx.crmSyncAllowed,
      permissions,
      reseller_profile: tenantCtx.resellerProfile,
    });
  });
}
