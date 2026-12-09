import { buildDeviceCleanerPolicyPayload } from '../../config/security-policy.js';
import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, asNumber, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  deriveDeviceCommandHmacSecret,
  deriveDevicePolicyHmacSecret,
  generateEnrollmentShortCode,
  normalizeEnrollmentShortCode,
  randomId,
  randomToken,
  sha256Hex,
  signJwt,
  signRemoteCommand,
  signVpnPolicy,
  timingSafeEqualHex,
  toEpochMsSafe,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import { getLocalDateBucket } from '../../shared/date.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  UnprocessableError,
} from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalInt,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type HttpRequestContext,
  type MiniRouter,
} from '../../shared/http.js';
import { pickRealWhatsapp } from '../../shared/pix-brcode.js';
import { logStructured } from '../../shared/logger.js';
import {
  authenticateDevice,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  resolveTenantActorUserId,
} from '../auth/guard.js';
import { ensureCustomerQuickInstallCode } from '../partner/routes.js';
import {
  compareSemver,
  computeStorageDropPercent7d,
  detectHardwareSpoofing,
  LATEST_FIREVPN_VERSION,
  LATEST_FIREVPN_VERSION_CODE,
  normalizeDeviceType,
  normalizeVpnOperationMode,
  normalizeStorageTopApps,
  VALID_DEVICE_TYPES,
  VALID_VPN_OPERATION_MODES,
  type DeviceType,
  type VpnOperationMode,
} from '../diagnostics/analyzer.js';
import {
  getRecommendedHeartbeatIntervalSeconds,
  isSupportFastPollActive,
  recordWifiSignalSample,
} from '../diagnostics/fast-poll.js';
import {
  assertTenantPlanActive,
  computeCustomerEffectivePixAmount,
  computeDueStatus,
  ensureCustomerPixCentCode,
  getTenantPlanSummary,
  parseTenantPixConfig,
  resolveCarouselSlidesForDevice,
  resolveFrontShortcutsForDevice,
} from '../commercial/service.js';
import {
  applyAtomicCreditTransaction,
  computeCreditsForPlan,
  computeLicenseExpiry,
  type LicensePlanType,
} from '../licensing/service.js';
import {
  extractDiagnosticEndpointsFromTechnicalProfile,
  probeUpstreamEndpoints,
  recordDeviceHeartbeatIntelligence,
} from '../vpn/isp-intelligence.js';
import {
  allocateOrReuseVpnPeer,
  buildCanonicalInputFromPolicyRow,
  enforceVpnPackageAllowed,
  ensureDevicePrimaryAppVpnPolicy,
  formatSignedVpnPolicyForApi,
  listEligibleVpnServers,
  reconcileObservedTvAppCertInVpnPolicy,
  upsertSignedVpnPolicy,
  type VpnPolicyDbRow,
} from '../vpn/policy.js';
import {
  batchLoadBrandingAssets,
  collectProfileRowAssetIds,
  collectVisualOverrideAssetIds,
  injectPinnedCardMessageIntoSlides,
  parseStoredDeviceVisualOverride,
  resolveEffectiveDeviceProfile,
} from '../whitelabel/override.js';
import { dispatchCrmSyncEvent } from '../crm-sync/service.js';

const DEVICE_TOKEN_TTL_SEC = 365 * 24 * 60 * 60;
const VALID_PLANS: LicensePlanType[] = ['MONTHLY', 'ANNUAL', 'LIFETIME', 'TRIAL'];

function buildFireVpnConfigBlock(
  app: AppContext,
  deviceType: DeviceType,
  vpnOperationMode: VpnOperationMode,
): {
  device_type: DeviceType;
  vpn_operation_mode: VpnOperationMode;
  auto_start_on_boot: true;
  protected_apps_excluded: true;
  firevpn_latest_version: string;
  firevpn_latest_version_code: number;
  firevpn_apk_url: string;
  firevpn_direct_apk_url: string;
} {
  const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
  return {
    device_type: deviceType,
    vpn_operation_mode: vpnOperationMode,
    auto_start_on_boot: true,
    protected_apps_excluded: true,
    firevpn_latest_version: LATEST_FIREVPN_VERSION,
    firevpn_latest_version_code: LATEST_FIREVPN_VERSION_CODE,
    firevpn_apk_url: `${basePublicUrl}/firevpn-apk`,
    firevpn_direct_apk_url: app.config.fireVpnApkDownloadUrl,
  };
}

interface PrimaryTvAppDownloadRow {
  application_id: string;
  name: string;
  package_name: string;
  version_code: number;
  version_name: string;
  file_sha256: string;
  cert_sha256: string;
  size_bytes: number;
  storage_path: string;
}

interface PrimaryTvAppDownloadPayload {
  application_id: string;
  name: string;
  package_name: string;
  version_code: number;
  version_name: string;
  file_sha256: string;
  cert_sha256: string;
  size_bytes: number;
  direct_download_url: string;
  download_via_vpn: false;
}

async function resolvePrimaryTvAppDownload(
  app: AppContext,
  tenantId: string,
  deviceId: string,
  launcherProfileTvPkg: unknown,
  deviceTvPkg: unknown,
): Promise<PrimaryTvAppDownloadPayload | null> {
  // (a) Prioridade máxima: atribuição PRIMARY_TV do dispositivo com última versão ACTIVE
  let resolved = await app.db.queryOne<PrimaryTvAppDownloadRow>(
    `SELECT a.id AS application_id, a.name, a.package_name,
            av.version_code, av.version_name, av.file_sha256, av.cert_sha256, av.size_bytes, av.storage_path
     FROM application_assignments aa
     JOIN applications a ON a.id = aa.application_id
     JOIN application_versions av ON av.application_id = a.id AND av.status = 'ACTIVE'
     WHERE aa.tenant_id = ? AND aa.device_id = ? AND aa.role = 'PRIMARY_TV'
       AND aa.status IN ('ASSIGNED', 'INSTALLED')
       AND a.status = 'ACTIVE'
     ORDER BY aa.updated_at DESC, av.version_code DESC, av.created_at DESC
     LIMIT 1`,
    [tenantId, deviceId],
  );

  // (b) App ativo do tenant correspondente a launcher_profile.tv_app_package ou device.tv_app_package
  if (!resolved) {
    const candidatePackages: string[] = [];
    if (typeof launcherProfileTvPkg === 'string' && launcherProfileTvPkg.trim()) {
      candidatePackages.push(launcherProfileTvPkg.trim());
    }
    if (
      typeof deviceTvPkg === 'string' &&
      deviceTvPkg.trim() &&
      !candidatePackages.some((p) => p.toLowerCase() === deviceTvPkg.trim().toLowerCase())
    ) {
      candidatePackages.push(deviceTvPkg.trim());
    }
    for (const pkg of candidatePackages) {
      resolved = await app.db.queryOne<PrimaryTvAppDownloadRow>(
        `SELECT a.id AS application_id, a.name, a.package_name,
                av.version_code, av.version_name, av.file_sha256, av.cert_sha256, av.size_bytes, av.storage_path
         FROM applications a
         JOIN application_versions av ON av.application_id = a.id AND av.status = 'ACTIVE'
         WHERE a.tenant_id = ? AND a.status = 'ACTIVE' AND LOWER(a.package_name) = LOWER(?)
         ORDER BY av.version_code DESC, av.created_at DESC
         LIMIT 1`,
        [tenantId, pkg],
      );
      if (resolved) break;
    }
  }

  // (c) Último app COMMERCIAL_TV ativo do tenant que possua versão APK ACTIVE publicada
  if (!resolved) {
    resolved = await app.db.queryOne<PrimaryTvAppDownloadRow>(
      `SELECT a.id AS application_id, a.name, a.package_name,
              av.version_code, av.version_name, av.file_sha256, av.cert_sha256, av.size_bytes, av.storage_path
       FROM applications a
       JOIN application_versions av ON av.application_id = a.id AND av.status = 'ACTIVE'
       WHERE a.tenant_id = ? AND a.category = 'COMMERCIAL_TV' AND a.status = 'ACTIVE'
       ORDER BY a.updated_at DESC, av.version_code DESC, av.created_at DESC
       LIMIT 1`,
      [tenantId],
    );
  }

  if (!resolved) return null;

  const signed = app.storage.createSignedToken(
    resolved.storage_path,
    `${resolved.package_name}-${resolved.version_name}.apk`,
    'application/vnd.android.package-archive',
    3600,
  );

  return {
    application_id: resolved.application_id,
    name: resolved.name,
    package_name: resolved.package_name,
    version_code: asNumber(resolved.version_code, 1),
    version_name: resolved.version_name,
    file_sha256: resolved.file_sha256,
    // Libera qualquer versão/assinatura de app de TV mesmo em TV Boxes ainda na v4.1/v4.2
    cert_sha256:
      resolved.package_name.toLowerCase() === 'com.newlauncher.tv'
        ? resolved.cert_sha256
        : 'PENDING_APK_CERT',
    size_bytes: asNumber(resolved.size_bytes, 0),
    direct_download_url: signed.url,
    download_via_vpn: false,
  };
}

async function resolveDeviceLauncherProfile(
  app: AppContext,
  tenantId: string,
  deviceId: string,
  explicitProfileId?: string | null,
  deviceOverrideRaw?: unknown,
): Promise<{
  profile: Record<string, unknown> | null;
  pinnedCardMessage: ReturnType<typeof parseStoredDeviceVisualOverride>['pinned_card_message'];
}> {
  const candidates = [
    explicitProfileId
      ? await app.db.queryOne<Record<string, unknown>>(
          'SELECT * FROM launcher_profiles WHERE id = ? AND tenant_id = ?',
          [explicitProfileId, tenantId],
        )
      : null,
    await app.db.queryOne<Record<string, unknown>>(
      `SELECT * FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'DEVICE' AND target_id = ? AND is_active = ?
       ORDER BY version DESC LIMIT 1`,
      [tenantId, deviceId, true],
    ),
    await app.db.queryOne<Record<string, unknown>>(
      `SELECT * FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
       ORDER BY version DESC LIMIT 1`,
      [tenantId, true],
    ),
  ];

  const baseProfile = candidates.find(Boolean) ?? null;
  let rawOverride = deviceOverrideRaw;
  if (rawOverride === undefined) {
    const devOverrideRow = await app.db.queryOne<{ visual_override: unknown }>(
      'SELECT visual_override FROM devices WHERE id = ? AND tenant_id = ?',
      [deviceId, tenantId],
    );
    rawOverride = devOverrideRow?.visual_override ?? {};
  }

  const parsedOverride = parseStoredDeviceVisualOverride(rawOverride);
  const assetIds = [
    ...collectProfileRowAssetIds(baseProfile),
    ...collectVisualOverrideAssetIds(parsedOverride),
  ];
  const assetCache = await batchLoadBrandingAssets(app.db, assetIds, tenantId);
  const resolved = await resolveEffectiveDeviceProfile(app, {
    tenantId,
    baseProfileRow: baseProfile,
    deviceOverrideRaw: parsedOverride,
    assetCache,
    ttlSeconds: 3600,
  });

  return {
    profile: resolved.effective_profile,
    pinnedCardMessage: parsedOverride.pinned_card_message ?? null,
  };
}

export function registerEnrollmentAndDeviceRoutes(router: MiniRouter, app: AppContext): void {
  // POST /api/v1/enrollment/tokens (auth revendedor/técnico)
  router.post('/api/v1/enrollment/tokens', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const customerId = requireString(ctx.body, 'customer_id', 'customer_id');
    const profileId = optionalString(ctx.body, 'profile_id');
    const tvAppId = optionalString(ctx.body, 'tv_app_id');
    const planType = (optionalString(ctx.body, 'plan_type') ?? 'MONTHLY').toUpperCase() as LicensePlanType;
    const ttlMinutes = Math.min(24 * 60, Math.max(5, optionalNumber(ctx.body, 'ttl_minutes') ?? 60));

    if (!VALID_PLANS.includes(planType)) {
      throw new BadRequestError(`plan_type inválido. Use: ${VALID_PLANS.join(', ')}.`);
    }

    const customerRow = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'customers',
      customerId,
      partner,
      ctx.ip,
      'Cliente não encontrado.',
    );

    // [v3.0/v3.1] Bloqueia trial expirado (403 TRIAL_EXPIRED) e excesso de cota (409 PLAN_CLIENT_LIMIT_REACHED)
    const planSummary = await assertTenantPlanActive(app.db, partner.tenantId);
    if (
      (planSummary.billing_mode === 'FIXED_PLAN' || planSummary.billing_mode === 'TRIAL') &&
      planSummary.active_clients_count > planSummary.max_clients
    ) {
      throw new ConflictError(
        planSummary.billing_mode === 'TRIAL'
          ? `Limite do teste grátis excedido (${planSummary.active_clients_count}/${planSummary.max_clients} clientes ativos).`
          : `Limite do plano fixo excedido (${planSummary.active_clients_count}/${planSummary.max_clients} clientes ativos).`,
        'PLAN_CLIENT_LIMIT_REACHED',
      );
    }

    if (profileId) {
      await findTenantResourceOr404(
        app.db,
        'launcher_profiles',
        profileId,
        partner,
        ctx.ip,
        'Perfil White Label não encontrado.',
      );
    }

    if (tvAppId) {
      const appRow = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM applications WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)',
        [tvAppId, partner.tenantId],
      );
      if (!appRow) {
        throw new NotFoundError('Aplicativo de TV informado não encontrado.');
      }
    }

    // Rotação limpa + verificação anti-colisão global sob RLS super_admin (evita colisão cross-tenant em PG16 FORCE RLS)
    const recycleCutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const rawToken = `nlenr_${randomToken(32)}`;
    const tokenHash = sha256Hex(rawToken);
    const { shortCode, shortCodeHash } = await runWithRlsContext(
      { role: 'super_admin', tenantId: null },
      async () => {
        await app.db.execute(
          `UPDATE enrollment_tokens
           SET short_code_hash = NULL
           WHERE short_code_hash IS NOT NULL
             AND (
               (status IN ('EXPIRED', 'REVOKED') AND expires_at < ?)
               OR (status = 'USED' AND created_at < ?)
             )`,
          [recycleCutoffIso, recycleCutoffIso],
        );

        let candidateCode = generateEnrollmentShortCode();
        let candidateHash = sha256Hex(normalizeEnrollmentShortCode(candidateCode));
        for (let attempt = 0; attempt < 15; attempt++) {
          const collisionToken = await app.db.queryOne<{ id: string }>(
            'SELECT id FROM enrollment_tokens WHERE short_code_hash = ?',
            [candidateHash],
          );
          const collisionCustomer = collisionToken
            ? null
            : await app.db.queryOne<{ id: string }>(
                'SELECT id FROM customers WHERE quick_install_code = ?',
                [candidateCode],
              );
          if (!collisionToken && !collisionCustomer) break;
          candidateCode = generateEnrollmentShortCode();
          candidateHash = sha256Hex(normalizeEnrollmentShortCode(candidateCode));
        }

        return { shortCode: candidateCode, shortCodeHash: candidateHash };
      },
    );

    const id = randomId();
    const now = nowIso();
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();

    await app.db.execute(
      `INSERT INTO enrollment_tokens (
        id, tenant_id, customer_id, created_by_user_id, token_hash, short_code_hash, profile_id,
        tv_app_id, plan_type, status, used_by_device_id, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?)`,
      [
        id,
        partner.tenantId,
        customerId,
        partner.id,
        tokenHash,
        shortCodeHash,
        profileId,
        tvAppId,
        planType,
        expiresAt,
        now,
      ],
    );

    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    const quickInstallCode = await ensureCustomerQuickInstallCode(
      app.db,
      partner.tenantId,
      customerId,
      customerRow.quick_install_code,
    );
    const downloadApkUrl =
      app.config.launcherApkDownloadUrl ??
      `${basePublicUrl}/downloads/newlauncher-tv-v5.1.0-release.apk`;

    sendJson(ctx.res, 201, {
      id,
      enrollment_token: rawToken,
      short_code: shortCode,
      quick_install_code: quickInstallCode,
      quick_install_url: `${basePublicUrl}/${quickInstallCode}`,
      download_apk_url: downloadApkUrl,
      customer_id: customerId,
      profile_id: profileId,
      tv_app_id: tvAppId,
      plan_type: planType,
      expires_at: expiresAt,
    });
  });

  // Handler compartilhado para POST /api/v1/device/enroll (canônica) + aliases
  // POST /api/v1/enrollment/activate-code e POST /api/v1/enrollment/enroll.
  // REGRA P0: JAMAIS ativa sem código/token válido (401 INVALID_ENROLLMENT_TOKEN / 409 ENROLLMENT_TOKEN_USED).
  const handleDeviceEnroll = async (
    ctx: HttpRequestContext,
    opts: { allowDeterministicDevicePublicKey?: boolean } = {},
  ) => {
    app.rateLimiter.check(`enroll:${ctx.ip}`, 15, 60_000);

    const rawToken =
      optionalString(ctx.body, 'enrollment_token') ??
      optionalString(ctx.body, 'short_code') ??
      optionalString(ctx.body, 'activation_code') ??
      optionalString(ctx.body, 'code');
    if (!rawToken) {
      throw new UnauthorizedError(
        'Código de ativação ou token de provisionamento é obrigatório.',
        'INVALID_ENROLLMENT_TOKEN',
      );
    }

    const rawDeviceType = optionalString(ctx.body, 'device_type');
    let deviceType: DeviceType = 'TV_BOX_LAUNCHER';
    if (ctx.body.device_type !== undefined && ctx.body.device_type !== null) {
      const upperType = rawDeviceType ? rawDeviceType.toUpperCase() : '';
      if (!VALID_DEVICE_TYPES.includes(upperType as DeviceType)) {
        throw new BadRequestError(
          `device_type inválido. Use: ${VALID_DEVICE_TYPES.join(', ')}.`,
          'VALIDATION_ERROR',
        );
      }
      deviceType = upperType as DeviceType;
    }

    const rawVpnMode = optionalString(ctx.body, 'vpn_operation_mode');
    let vpnOperationMode: VpnOperationMode = 'AUTO_ON_BLOCK';
    if (ctx.body.vpn_operation_mode !== undefined && ctx.body.vpn_operation_mode !== null) {
      const upperMode = rawVpnMode ? rawVpnMode.toUpperCase() : '';
      if (!VALID_VPN_OPERATION_MODES.includes(upperMode as VpnOperationMode)) {
        throw new BadRequestError(
          `vpn_operation_mode inválido. Use: ${VALID_VPN_OPERATION_MODES.join(', ')}.`,
          'VALIDATION_ERROR',
        );
      }
      vpnOperationMode = upperMode as VpnOperationMode;
    }

    const wgPublicKey = requireString(ctx.body, 'wg_public_key', 'wg_public_key');
    const providedDevicePublicKey = optionalString(ctx.body, 'device_public_key');
    const devicePublicKey = opts.allowDeterministicDevicePublicKey
      ? providedDevicePublicKey ?? sha256Hex(`firevpn-ed25519:${wgPublicKey}`)
      : requireString(ctx.body, 'device_public_key', 'device_public_key');
    const hardware = (ctx.body.hardware && typeof ctx.body.hardware === 'object'
      ? ctx.body.hardware
      : {}) as Record<string, unknown>;
    const capabilities = (ctx.body.capabilities && typeof ctx.body.capabilities === 'object'
      ? ctx.body.capabilities
      : {}) as Record<string, unknown>;

    if (devicePublicKey.length < 16 || wgPublicKey.length < 16) {
      throw new BadRequestError('Chaves públicas do dispositivo (Ed25519 e WireGuard) inválidas.');
    }

    const tokenHash = sha256Hex(rawToken);
    const normalizedShort = normalizeEnrollmentShortCode(rawToken);
    const isSixDigitNumeric = /^\d{6}$/.test(normalizedShort);
    const shortCodeHash =
      isSixDigitNumeric || /^[A-Z0-9]{6,8}$/.test(normalizedShort)
        ? sha256Hex(normalizedShort)
        : null;

    // [A-04] Consulta, validação e marcação USED do enrollment_token (ou vínculo por quick_install_code 6 dígitos)
    // 100% dentro da transação SQL atômica!
    const result = await app.db.transaction(async (tx) => {
      type EnrollmentTokenRow = {
        id: string;
        tenant_id: string;
        customer_id: string;
        created_by_user_id: string;
        profile_id: string | null;
        tv_app_id: string | null;
        plan_type: LicensePlanType;
        status: string;
        expires_at: string | Date;
      };
      type TvAppRow = {
        id: string;
        name: string;
        package_name: string;
        default_vpn_eligible: unknown;
        technical_profile_json: string;
      };

      let tokenRow: EnrollmentTokenRow | null = null;
      let tenantId: string;
      let customerId: string;
      let actorUserId: string | null = null;
      let profileId: string | null = null;
      let planType: LicensePlanType = 'MONTHLY';
      let tvApp: TvAppRow | null = null;
      let tvAppLatestVer: { id: string; version_name: string; cert_sha256: string } | null = null;
      let fallbackTvAppPackage: string | null = null;

      // Prioridade 1: busca em enrollment_tokens (tanto código rotativo de 6 números quanto legado 8 chars / token longo)
      const matchedEnrollmentToken = shortCodeHash
        ? await tx.queryOne<EnrollmentTokenRow>(
            'SELECT * FROM enrollment_tokens WHERE token_hash = ? OR short_code_hash = ?',
            [tokenHash, shortCodeHash],
          )
        : await tx.queryOne<EnrollmentTokenRow>(
            'SELECT * FROM enrollment_tokens WHERE token_hash = ?',
            [tokenHash],
          );

      if (!matchedEnrollmentToken && isSixDigitNumeric) {
        // [v4.1] Fallback: ativação direta pelo código numérico fixo de 6 dígitos do cliente (nossacidade.site/CODIGO)
        const quickCustomer = await tx.queryOne<{
          id: string;
          tenant_id: string;
          name: string;
          quick_install_code: string;
        }>(
          `SELECT c.id, c.tenant_id, c.name, c.quick_install_code
           FROM customers c
           JOIN tenants t ON t.id = c.tenant_id
           WHERE c.quick_install_code = ? AND c.status = 'ACTIVE' AND t.status = 'ACTIVE'
           LIMIT 1`,
          [normalizedShort],
        );

        if (!quickCustomer) {
          await recordSecurityEvent(tx, {
            eventType: 'ENROLLMENT_INVALID_TOKEN',
            severity: 'WARNING',
            ipAddress: ctx.ip,
            details: { reason: 'quick_install_code_not_found' },
          });
          throw new UnauthorizedError(
            'Código de instalação inválido ou cliente inativo.',
            'INVALID_ENROLLMENT_TOKEN',
          );
        }

        const quickPlan = await assertTenantPlanActive(tx, quickCustomer.tenant_id);
        if (
          (quickPlan.billing_mode === 'FIXED_PLAN' || quickPlan.billing_mode === 'TRIAL') &&
          quickPlan.active_clients_count > quickPlan.max_clients
        ) {
          throw new ConflictError(
            quickPlan.billing_mode === 'TRIAL'
              ? `Limite do teste grátis excedido (${quickPlan.active_clients_count}/${quickPlan.max_clients} clientes ativos).`
              : `Limite do plano fixo excedido (${quickPlan.active_clients_count}/${quickPlan.max_clients} clientes ativos).`,
            'PLAN_CLIENT_LIMIT_REACHED',
          );
        }

        tenantId = quickCustomer.tenant_id;
        customerId = quickCustomer.id;
        planType = 'MONTHLY';

        actorUserId = await resolveTenantActorUserId(tx, tenantId);

        const defaultProfile = await tx.queryOne<{ id: string; tv_app_package: string | null }>(
          `SELECT id, tv_app_package FROM launcher_profiles
           WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
           ORDER BY version DESC LIMIT 1`,
          [tenantId, true],
        );
        profileId = defaultProfile?.id ?? null;
        fallbackTvAppPackage =
          typeof defaultProfile?.tv_app_package === 'string' && defaultProfile.tv_app_package.trim()
            ? defaultProfile.tv_app_package.trim()
            : null;

        // Resolve app COMMERCIAL_TV ativo do tenant (preferência: app do launcher padrão -> app com APK publicado -> último app ativo)
        if (fallbackTvAppPackage) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT id, name, package_name, default_vpn_eligible, technical_profile_json
             FROM applications
             WHERE tenant_id = ? AND LOWER(package_name) = LOWER(?) AND status = 'ACTIVE'
             ORDER BY updated_at DESC LIMIT 1`,
            [tenantId, fallbackTvAppPackage],
          );
        }
        if (!tvApp) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT a.id, a.name, a.package_name, a.default_vpn_eligible, a.technical_profile_json
             FROM applications a
             WHERE a.tenant_id = ? AND a.category = 'COMMERCIAL_TV' AND a.status = 'ACTIVE'
               AND EXISTS (
                 SELECT 1 FROM application_versions av
                 WHERE av.application_id = a.id AND av.status = 'ACTIVE'
               )
             ORDER BY a.updated_at DESC, a.created_at DESC
             LIMIT 1`,
            [tenantId],
          );
        }
        if (!tvApp) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT id, name, package_name, default_vpn_eligible, technical_profile_json
             FROM applications
             WHERE tenant_id = ? AND category = 'COMMERCIAL_TV' AND status = 'ACTIVE'
             ORDER BY updated_at DESC, created_at DESC
             LIMIT 1`,
            [tenantId],
          );
        }
        if (tvApp) {
          tvAppLatestVer = await tx.queryOne<{ id: string; version_name: string; cert_sha256: string }>(
            `SELECT id, version_name, cert_sha256 FROM application_versions
             WHERE application_id = ? AND status = 'ACTIVE'
             ORDER BY version_code DESC LIMIT 1`,
            [tvApp.id],
          );
        }
      } else {
        tokenRow = matchedEnrollmentToken;

        if (!tokenRow) {
          await recordSecurityEvent(tx, {
            eventType: 'ENROLLMENT_INVALID_TOKEN',
            severity: 'WARNING',
            ipAddress: ctx.ip,
            details: { reason: 'token_not_found' },
          });
          throw new UnauthorizedError('Token de provisionamento inválido.', 'INVALID_ENROLLMENT_TOKEN');
        }

        if (tokenRow.status !== 'PENDING') {
          await recordSecurityEvent(tx, {
            tenantId: tokenRow.tenant_id,
            eventType: 'ENROLLMENT_TOKEN_REUSE_ATTEMPT',
            severity: 'CRITICAL',
            ipAddress: ctx.ip,
            details: { enrollment_token_id: tokenRow.id, status: tokenRow.status },
          });
          throw new ConflictError(
            'Este token de provisionamento já foi utilizado ou revogado.',
            'ENROLLMENT_TOKEN_USED',
          );
        }

        if (toEpochMsSafe(tokenRow.expires_at, 0) <= Date.now()) {
          await tx.execute(`UPDATE enrollment_tokens SET status = 'EXPIRED' WHERE id = ?`, [tokenRow.id]);
          throw new UnauthorizedError(
            'Token de provisionamento expirado. Gere um novo token no instalador.',
            'ENROLLMENT_TOKEN_EXPIRED',
          );
        }

        tenantId = tokenRow.tenant_id;
        customerId = tokenRow.customer_id;
        actorUserId = tokenRow.created_by_user_id;
        profileId = tokenRow.profile_id;
        planType = tokenRow.plan_type;

        // Carrega app de TV associado (se informado no token)
        if (tokenRow.tv_app_id) {
          tvApp = await tx.queryOne<TvAppRow>(
            'SELECT id, name, package_name, default_vpn_eligible, technical_profile_json FROM applications WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)',
            [tokenRow.tv_app_id, tenantId],
          );
          if (tvApp) {
            tvAppLatestVer = await tx.queryOne<{ id: string; version_name: string; cert_sha256: string }>(
              `SELECT id, version_name, cert_sha256 FROM application_versions
               WHERE application_id = ? AND status = 'ACTIVE'
               ORDER BY version_code DESC LIMIT 1`,
              [tvApp.id],
            );
          }
        }
      }

      // Garante vínculo imediato do App de TV tanto em quick_install_code quanto em enrollment_token sem tv_app_id explícito
      if (!tvApp) {
        if (!fallbackTvAppPackage) {
          const activeProfile = profileId
            ? await tx.queryOne<{ id: string; tv_app_package: string | null }>(
                'SELECT id, tv_app_package FROM launcher_profiles WHERE id = ? AND tenant_id = ? LIMIT 1',
                [profileId, tenantId],
              )
            : await tx.queryOne<{ id: string; tv_app_package: string | null }>(
                `SELECT id, tv_app_package FROM launcher_profiles
                 WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
                 ORDER BY version DESC LIMIT 1`,
                [tenantId, true],
              );
          if (!profileId && activeProfile?.id) {
            profileId = activeProfile.id;
          }
          fallbackTvAppPackage =
            typeof activeProfile?.tv_app_package === 'string' && activeProfile.tv_app_package.trim()
              ? activeProfile.tv_app_package.trim()
              : null;
        }

        if (fallbackTvAppPackage) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT id, name, package_name, default_vpn_eligible, technical_profile_json
             FROM applications
             WHERE tenant_id = ? AND LOWER(package_name) = LOWER(?) AND status = 'ACTIVE'
             ORDER BY updated_at DESC LIMIT 1`,
            [tenantId, fallbackTvAppPackage],
          );
        }
        if (!tvApp) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT a.id, a.name, a.package_name, a.default_vpn_eligible, a.technical_profile_json
             FROM applications a
             WHERE a.tenant_id = ? AND a.category = 'COMMERCIAL_TV' AND a.status = 'ACTIVE'
               AND EXISTS (
                 SELECT 1 FROM application_versions av
                 WHERE av.application_id = a.id AND av.status = 'ACTIVE'
               )
             ORDER BY a.updated_at DESC, a.created_at DESC
             LIMIT 1`,
            [tenantId],
          );
        }
        if (!tvApp) {
          tvApp = await tx.queryOne<TvAppRow>(
            `SELECT id, name, package_name, default_vpn_eligible, technical_profile_json
             FROM applications
             WHERE tenant_id = ? AND category = 'COMMERCIAL_TV' AND status = 'ACTIVE'
             ORDER BY updated_at DESC, created_at DESC
             LIMIT 1`,
            [tenantId],
          );
        }
        if (tvApp) {
          tvAppLatestVer = await tx.queryOne<{ id: string; version_name: string; cert_sha256: string }>(
            `SELECT id, version_name, cert_sha256 FROM application_versions
             WHERE application_id = ? AND status = 'ACTIVE'
             ORDER BY version_code DESC LIMIT 1`,
            [tvApp.id],
          );
        }
      }

      const now = nowIso();
      const deviceId = randomId();

      const defaultManufacturerLabel = deviceType === 'FIRESTICK_VPN_ONLY' ? 'Amazon' : 'TV';
      const defaultModelLabel = deviceType === 'FIRESTICK_VPN_ONLY' ? 'Fire TV Stick' : 'Box';
      const alias =
        optionalString(ctx.body, 'alias') ??
        `${optionalString(hardware, 'manufacturer') ?? defaultManufacturerLabel} ${optionalString(hardware, 'model') ?? defaultModelLabel}`.trim();

      const hasVpnService = optionalBoolean(capabilities, 'has_vpn_service') ?? true;
      const supportsPerAppVpn = optionalBoolean(capabilities, 'supports_per_app_vpn') ?? true;
      const sharedUidRisk = optionalBoolean(capabilities, 'shared_uid_risk') ?? false;
      const isDeviceOwner =
        optionalBoolean(capabilities, 'is_device_owner') ??
        optionalBoolean(capabilities, 'device_owner_active') ??
        optionalBoolean(ctx.body, 'is_device_owner') ??
        optionalBoolean(ctx.body, 'device_owner_active') ??
        false;
      const reportedTvAppPackage =
        optionalString(ctx.body, 'tv_app_package') ?? optionalString(hardware, 'tv_app_package');
      const initialVpnStatus = !hasVpnService || !supportsPerAppVpn ? 'UNSUPPORTED' : 'OFF';

      const resolvedTvAppPackage =
        tvApp?.package_name ?? fallbackTvAppPackage ?? reportedTvAppPackage ?? null;
      const resolvedPublicIp = ctx.ip || null;
      const resolvedCurrentLauncher =
        optionalString(hardware, 'current_launcher') ??
        (deviceType === 'FIRESTICK_VPN_ONLY' ? 'com.newlauncher.firevpn' : null);
      const resolvedLauncherVersion =
        deviceType === 'FIRESTICK_VPN_ONLY'
          ? optionalString(hardware, 'app_version') ??
            optionalString(hardware, 'launcher_version') ??
            LATEST_FIREVPN_VERSION
          : optionalString(hardware, 'launcher_version') ?? '2.0.0';

      // 1. Cria dispositivo com NewLauncher Device ID UUID e grava vínculo imediato + IP público da instalação
      await tx.execute(
        `INSERT INTO devices (
          id, tenant_id, customer_id, alias, model, manufacturer, android_version, api_level,
          firmware_build, abi, cpu_info, ram_mb, storage_total_mb, storage_free_mb, resolution,
          local_ip, public_ip, current_launcher, launcher_version, tv_app_package, tv_app_version,
          online_status, vpn_status, direct_ok, device_type, vpn_operation_mode,
          last_seen_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ONLINE', ?, ?, ?, ?, ?, ?, ?)`,
        [
          deviceId,
          tenantId,
          customerId,
          alias,
          optionalString(hardware, 'model'),
          optionalString(hardware, 'manufacturer'),
          optionalString(hardware, 'android_version'),
          optionalInt(hardware, 'api_level', { min: 0 }),
          optionalString(hardware, 'firmware_build'),
          optionalString(hardware, 'abi'),
          optionalString(hardware, 'cpu_info'),
          optionalInt(hardware, 'ram_mb', { min: 0 }),
          optionalInt(hardware, 'storage_total_mb', { min: 0 }),
          optionalInt(hardware, 'storage_free_mb', { min: 0 }),
          optionalString(hardware, 'resolution'),
          optionalString(hardware, 'local_ip'),
          resolvedPublicIp,
          resolvedCurrentLauncher,
          resolvedLauncherVersion,
          resolvedTvAppPackage,
          tvAppLatestVer?.version_name ?? null,
          initialVpnStatus,
          true,
          deviceType,
          vpnOperationMode,
          now,
          now,
          now,
        ],
      );

      // 1b. [A-04] Consome token atomicamente de forma condicional dentro da transação (anti-race em PG READ COMMITTED!)
      // Executado logo após inserir o device (FK) e ANTES de consumir créditos ou emitir licença.
      if (tokenRow) {
        const consumed = await tx.execute(
          `UPDATE enrollment_tokens
           SET status = 'USED', used_by_device_id = ?
           WHERE id = ? AND status = 'PENDING'`,
          [deviceId, tokenRow.id],
        );
        if (consumed.changes !== 1) {
          throw new ConflictError(
            'Este token de provisionamento já foi utilizado ou revogado.',
            'ENROLLMENT_TOKEN_USED',
          );
        }
      }

      // 2. Salva device_capabilities
      await tx.execute(
        `INSERT INTO device_capabilities (
          id, device_id, tenant_id, has_vpn_service, supports_per_app_vpn, shared_uid_risk,
          has_gms, is_device_owner, adb_wifi_supported, ethernet_available, firmware_notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomId(),
          deviceId,
          tenantId,
          hasVpnService,
          supportsPerAppVpn,
          sharedUidRisk,
          optionalBoolean(capabilities, 'has_gms') ?? false,
          isDeviceOwner,
          optionalBoolean(capabilities, 'adb_wifi_supported') ?? true,
          optionalBoolean(capabilities, 'ethernet_available') ?? false,
          optionalString(capabilities, 'firmware_notes'),
          now,
        ],
      );

      // 3. Emite device_token assinado e persiste em device_credentials
      const signedDeviceJwt = signJwt(
        {
          sub: deviceId,
          typ: 'device',
          role: 'device',
          tenant_id: tenantId,
          device_id: deviceId,
        },
        app.config.jwtSecret,
        DEVICE_TOKEN_TTL_SEC,
      );

      await tx.execute(
        `INSERT INTO device_credentials (
          id, device_id, tenant_id, public_key_ed25519, wg_public_key,
          token_hash, token_jti, version, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'ACTIVE', ?, ?)`,
        [
          randomId(),
          deviceId,
          tenantId,
          devicePublicKey,
          wgPublicKey,
          sha256Hex(signedDeviceJwt.token),
          signedDeviceJwt.jti,
          signedDeviceJwt.expiresAt,
          now,
        ],
      );

      // 4. Emite licença automática (no FIXED_PLAN e TRIAL ativo, licença mensal/trial não bloqueia por créditos avulsos!)
      // [v3.1] Rejeita com 403 TRIAL_EXPIRED se o teste grátis do revendedor já terminou!
      const tenantPlan = await assertTenantPlanActive(tx, tenantId);
      const creditsNeeded =
        (tenantPlan.billing_mode === 'FIXED_PLAN' || tenantPlan.billing_mode === 'TRIAL') &&
        (planType === 'MONTHLY' || planType === 'TRIAL')
          ? 0
          : computeCreditsForPlan(planType);
      const resellerProfile = await tx.queryOne<{ default_offline_grace_hours: number }>(
        'SELECT default_offline_grace_hours FROM reseller_profiles WHERE tenant_id = ?',
        [tenantId],
      );
      const licenseId = randomId();
      if (creditsNeeded > 0 && actorUserId) {
        await applyAtomicCreditTransaction(
          app,
          {
            tenantId,
            actorUserId,
            idempotencyKey: tokenRow ? `enroll_lic:${tokenRow.id}` : `enroll_quick:${deviceId}`,
            type: 'CONSUME_LICENSE',
            delta: -creditsNeeded,
            referenceType: 'license',
            referenceId: licenseId,
            notes: `Licença automática ${planType} criada no provisionamento do aparelho ${deviceId}`,
          },
          tx,
        );
      }

      const licenseExpiresAt = computeLicenseExpiry(planType);
      const offlineGraceHours = asNumber(resellerProfile?.default_offline_grace_hours, 72);
      await tx.execute(
        `INSERT INTO licenses (
          id, tenant_id, device_id, customer_id, plan_type, status,
          starts_at, expires_at, offline_grace_hours, credits_charged, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`,
        [
          licenseId,
          tenantId,
          deviceId,
          customerId,
          planType,
          now,
          licenseExpiresAt,
          offlineGraceHours,
          creditsNeeded,
          now,
          now,
        ],
      );

      // 5. Vincula app comercial principal + política VPN assinada (se elegível e não protegido)
      let vpnPolicy: Record<string, unknown> | null = null;
      const assignedApps: Record<string, unknown>[] = [];
      if (tvApp) {
        const allowVpn = asBool(tvApp.default_vpn_eligible);
        if (allowVpn) {
          await enforceVpnPackageAllowed(app, tx, {
            packageName: tvApp.package_name,
            tenantId,
            actorUserId,
            deviceId,
            ipAddress: ctx.ip,
            contextAction: 'DEVICE_ENROLL_PRIMARY_TV',
          });
        }

        await tx.execute(
          `INSERT INTO license_entitlements (
            id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [randomId(), licenseId, tenantId, tvApp.id, true, allowVpn, now],
        );

        await tx.execute(
          `INSERT INTO application_assignments (
            id, tenant_id, device_id, application_id, application_version_id, role, status, assigned_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'PRIMARY_TV', 'ASSIGNED', ?, ?)`,
          [randomId(), tenantId, deviceId, tvApp.id, tvAppLatestVer?.id ?? null, now, now],
        );

        assignedApps.push({
          application_id: tvApp.id,
          name: tvApp.name,
          package_name: tvApp.package_name,
          version_name: tvAppLatestVer?.version_name ?? null,
          role: 'PRIMARY_TV',
          vpn_authorized: allowVpn,
        });

        if (allowVpn) {
          const appDiagnosticEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
            tvApp.technical_profile_json,
          );
          vpnPolicy = await upsertSignedVpnPolicy(app, tx, {
            tenantId,
            deviceId,
            applicationId: tvApp.id,
            packageName: tvApp.package_name,
            certSha256: tvAppLatestVer?.cert_sha256 ?? 'PENDING_APK_CERT',
            allowedEndpoints: appDiagnosticEndpoints,
            diagnosticEndpoints: appDiagnosticEndpoints,
            actorUserId,
            ipAddress: ctx.ip,
          });
        }
      }

      // 6. Emite alerta informativo de novo aparelho provisionado
      await upsertGroupedAlert(tx, {
        tenantId,
        deviceId,
        severity: 'INFO',
        category: 'DEVICE_ENROLLED',
        fingerprint: `device_enrolled:${deviceId}`,
        title: 'Novo aparelho provisionado automaticamente',
        message: `Aparelho '${alias}' (${optionalString(hardware, 'model') ?? 'Android TV'}) vinculado com sucesso.`,
        webhookUrl: app.config.alertWebhookUrl,
      });

      const signingKeys = {
        policy_hmac_secret: deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, deviceId),
        command_hmac_secret: deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, deviceId),
      };

      return {
        tenantId,
        customerId,
        profileId,
        deviceId,
        deviceType,
        vpnOperationMode,
        tvAppPackage: resolvedTvAppPackage,
        publicIp: resolvedPublicIp,
        deviceToken: signedDeviceJwt.token,
        signingKeys,
        vpnPolicy,
        assignedApps,
        license: {
          id: licenseId,
          plan_type: planType,
          status: 'ACTIVE',
          starts_at: now,
          expires_at: licenseExpiresAt,
          offline_grace_hours: offlineGraceHours,
        },
      };
    });

    const { profile: launcherProfile } = await resolveDeviceLauncherProfile(
      app,
      result.tenantId,
      result.deviceId,
      result.profileId,
      {},
    );

    const enrollSyncNow = nowIso();
    await app.db.execute(
      'UPDATE devices SET last_config_sync_at = ? WHERE id = ? AND tenant_id = ?',
      [enrollSyncNow, result.deviceId, result.tenantId],
    );

    // [v4.3] Já devolve o link direto do App de TV na própria resposta do enroll (0 latência extra pós-ativação!)
    const primaryTvAppDownload = await resolvePrimaryTvAppDownload(
      app,
      result.tenantId,
      result.deviceId,
      launcherProfile?.tv_app_package,
      (result.assignedApps[0]?.package_name as string | undefined) ?? result.tvAppPackage,
    );
    if (launcherProfile && primaryTvAppDownload) {
      launcherProfile.tv_app_package = primaryTvAppDownload.package_name;
    }

    if (result.customerId) {
      void dispatchCrmSyncEvent(app, {
        tenantId: result.tenantId,
        event: 'customer.updated',
        customerId: result.customerId,
        force: true,
      });
    }

    const enrollServerNowMs = Date.now();
    sendJson(ctx.res, 201, {
      device_id: result.deviceId,
      tenant_id: result.tenantId,
      customer_id: result.customerId,
      device_type: result.deviceType,
      vpn_operation_mode: result.vpnOperationMode,
      fire_vpn_config: buildFireVpnConfigBlock(app, result.deviceType, result.vpnOperationMode),
      server_time: new Date(enrollServerNowMs).toISOString(),
      server_time_epoch_ms: enrollServerNowMs,
      tv_app_package: primaryTvAppDownload?.package_name ?? result.tvAppPackage,
      public_ip: result.publicIp,
      device_token: result.deviceToken,
      signing_keys: result.signingKeys,
      launcher_profile: launcherProfile,
      vpn_policy: result.vpnPolicy,
      assigned_apps: result.assignedApps,
      primary_tv_app_download: primaryTvAppDownload,
      license: result.license,
    });
  };

  router.post('/api/v1/device/enroll', (ctx) =>
    handleDeviceEnroll(ctx, { allowDeterministicDevicePublicKey: false }),
  );
  router.post('/api/v1/enrollment/activate-code', (ctx) =>
    handleDeviceEnroll(ctx, { allowDeterministicDevicePublicKey: true }),
  );
  router.post('/api/v1/enrollment/enroll', (ctx) =>
    handleDeviceEnroll(ctx, { allowDeterministicDevicePublicKey: false }),
  );

  // GET /api/v1/device/config
  router.get('/api/v1/device/config', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);

    const deviceRow = await app.db.queryOne<{
      tv_app_package: string | null;
      customer_id: string | null;
      launcher_locked: unknown;
      lock_message: string | null;
      locked_at: string | Date | null;
      direct_message_json: string | null;
      visual_override: unknown;
      quarantine_enabled: unknown;
      quarantined_packages_json: string | null;
      dns_shield_enabled: unknown;
      device_type: string | null;
      vpn_operation_mode: string | null;
    }>(
      `SELECT tv_app_package, customer_id, launcher_locked, lock_message, locked_at, direct_message_json, visual_override,
              quarantine_enabled, quarantined_packages_json, dns_shield_enabled, device_type, vpn_operation_mode
       FROM devices WHERE id = ? AND tenant_id = ?`,
      [dev.deviceId, dev.tenantId],
    );

    const { profile: launcherProfile, pinnedCardMessage } = await resolveDeviceLauncherProfile(
      app,
      dev.tenantId,
      dev.deviceId,
      null,
      deviceRow?.visual_override ?? {},
    );

    // [v4.4.0] Atualiza last_config_sync_at em toda sincronização bem-sucedida da TV Box
    const configSyncNow = nowIso();
    await app.db.execute(
      'UPDATE devices SET last_config_sync_at = ? WHERE id = ? AND tenant_id = ?',
      [configSyncNow, dev.deviceId, dev.tenantId],
    );

    // [v4.1/v4.3.2] Resolve download 1-clique do aplicativo de TV do revendedor ANTES da auto-cura VPN
    // para alimentar o fallback `deviceRow.tv_app_package || launcherProfile.tv_app_package || primaryTvAppDownload.package_name`.
    const primaryTvAppDownload = await resolvePrimaryTvAppDownload(
      app,
      dev.tenantId,
      dev.deviceId,
      launcherProfile?.tv_app_package,
      deviceRow?.tv_app_package,
    );
    if (launcherProfile && primaryTvAppDownload) {
      const currentTvPkg =
        typeof launcherProfile.tv_app_package === 'string'
          ? launcherProfile.tv_app_package.trim()
          : '';
      if (!currentTvPkg || currentTvPkg.toLowerCase() === 'com.global.unitviptv') {
        launcherProfile.tv_app_package = primaryTvAppDownload.package_name;
      }
    }

    const resolvedTargetTvPackage =
      (typeof deviceRow?.tv_app_package === 'string' && deviceRow.tv_app_package.trim()
        ? deviceRow.tv_app_package.trim()
        : null) ??
      (typeof launcherProfile?.tv_app_package === 'string' && launcherProfile.tv_app_package.trim()
        ? launcherProfile.tv_app_package.trim()
        : null) ??
      primaryTvAppDownload?.package_name ??
      null;

    // [v4.3.1/v4.3.2] Auto-cura segura de vpn_app_policies + license_entitlements.vpn_authorized
    // para dispositivos com licença ACTIVE cujo app de TV é COMMERCIAL_TV default_vpn_eligible=true (não protegido)
    const ensuredVpn = await ensureDevicePrimaryAppVpnPolicy(app, app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      targetPackageName: resolvedTargetTvPackage,
      actorUserId: null,
      ipAddress: ctx.ip,
      requireCertVersion: true,
    });
    const vpnPolicyRow: VpnPolicyDbRow | null = ensuredVpn.policyRow;

    const license = await app.db.queryOne<Record<string, unknown>>(
      `SELECT * FROM licenses
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [dev.tenantId, dev.deviceId],
    );

    const eligibleServers = await listEligibleVpnServers(app.db);
    const pendingUpdates = await app.db.query<Record<string, unknown>>(
      `SELECT uj.id, uj.application_id, uj.target_version_id, uj.channel, uj.status,
              a.name, a.package_name, av.version_code, av.version_name, av.file_sha256, av.cert_sha256, av.storage_path
       FROM update_jobs uj
       JOIN applications a ON a.id = uj.application_id
       JOIN application_versions av ON av.id = uj.target_version_id
       WHERE uj.tenant_id = ? AND uj.device_id = ? AND uj.status IN ('PENDING', 'DEFERRED')`,
      [dev.tenantId, dev.deviceId],
    );

    const updatesWithSignedUrl = pendingUpdates.map((u) => {
      const signed = app.storage.createSignedToken(
        String(u.storage_path),
        `${String(u.package_name)}-${String(u.version_name)}.apk`,
        'application/vnd.android.package-archive',
        1800,
      );
      return {
        update_job_id: u.id,
        application_id: u.application_id,
        package_name: u.package_name,
        version_code: u.version_code,
        version_name: u.version_name,
        file_sha256: u.file_sha256,
        cert_sha256:
          String(u.package_name ?? '').toLowerCase() === 'com.newlauncher.tv'
            ? u.cert_sha256
            : 'PENDING_APK_CERT',
        direct_download_url: signed.url,
        download_via_vpn: false,
        expires_at: signed.expiresAt,
      };
    });

    const protectedPackages = await app.db.query<{ package_name: string }>(
      'SELECT package_name FROM protected_applications',
    );

    // Coleta o(s) app(s) comercial(is) autorizado(s) deste dispositivo para inclusão garantida na safe_whitelist_packages do Clean On-Device
    const assignedAppRows = await app.db.query<{ package_name: string }>(
      `SELECT a.package_name
       FROM application_assignments aa
       JOIN applications a ON a.id = aa.application_id
       WHERE aa.tenant_id = ? AND aa.device_id = ? AND aa.status IN ('ASSIGNED', 'INSTALLED')`,
      [dev.tenantId, dev.deviceId],
    );

    const authorizedDeviceTvPackages: string[] = [];
    if (deviceRow?.tv_app_package) authorizedDeviceTvPackages.push(deviceRow.tv_app_package);
    if (vpnPolicyRow?.package_name) authorizedDeviceTvPackages.push(vpnPolicyRow.package_name);
    if (primaryTvAppDownload?.package_name) {
      authorizedDeviceTvPackages.push(primaryTvAppDownload.package_name);
    }
    if (typeof launcherProfile?.tv_app_package === 'string' && launcherProfile.tv_app_package.trim()) {
      authorizedDeviceTvPackages.push(launcherProfile.tv_app_package.trim());
    }
    for (const r of assignedAppRows) {
      if (r.package_name) authorizedDeviceTvPackages.push(r.package_name);
    }

    // [v3.0] Carrega cliente, tenant PIX config e perfil White Label para montar
    // customer_billing, pix_payment, carousel_slides, front_shortcuts, launcher_lock e direct_message
    const tenantRow = await app.db.queryOne<{ name: string; pix_config_json: string | null }>(
      'SELECT name, pix_config_json FROM tenants WHERE id = ?',
      [dev.tenantId],
    );
    const resellerRow = await app.db.queryOne<{
      brand_name: string;
      support_whatsapp: string | null;
    }>('SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?', [
      dev.tenantId,
    ]);
    const customerRow = deviceRow?.customer_id
      ? await app.db.queryOne<{
          id: string;
          name: string;
          billing_due_day: number | null;
          next_due_date: string | Date | null;
          monthly_price_brl: number | null;
          show_due_date_on_tv: unknown;
          pix_cent_code: number | null;
        }>(
          `SELECT id, name, billing_due_day, next_due_date, monthly_price_brl, show_due_date_on_tv, pix_cent_code
           FROM customers WHERE id = ? AND tenant_id = ?`,
          [deviceRow.customer_id, dev.tenantId],
        )
      : null;

    const pixConfig = parseTenantPixConfig(tenantRow?.pix_config_json, {
      brandName: resellerRow?.brand_name ?? tenantRow?.name,
      whatsapp: resellerRow?.support_whatsapp,
    });

    const themeObj =
      launcherProfile && typeof launcherProfile.theme === 'object' && launcherProfile.theme
        ? (launcherProfile.theme as Record<string, unknown>)
        : {};

    const profileShowDue =
      themeObj.show_due_date_on_tv !== undefined ? asBool(themeObj.show_due_date_on_tv) : true;
    const customerShowDue =
      customerRow && customerRow.show_due_date_on_tv !== undefined
        ? asBool(customerRow.show_due_date_on_tv)
        : true;
    const dueInfo = customerRow
      ? computeDueStatus(customerRow.next_due_date, customerRow.billing_due_day)
      : { due_status: 'OK' as const, days_until_due: null, due_label: null, due_tone: 'OK' as const };

    const customerBaseAmount = customerRow
      ? asNumber(customerRow.monthly_price_brl, pixConfig.default_amount_brl)
      : pixConfig.default_amount_brl;
    const customerCentCode = customerRow
      ? await ensureCustomerPixCentCode(app.db, dev.tenantId, customerRow.id, customerRow.pix_cent_code)
      : null;
    const effectivePixAmount = computeCustomerEffectivePixAmount(
      customerBaseAmount,
      customerCentCode,
      pixConfig.use_unique_cents,
    );

    const customerBilling = {
      show_due_date_on_tv: Boolean(customerRow && profileShowDue && customerShowDue && dueInfo.due_label),
      billing_due_day: customerRow?.billing_due_day ?? null,
      next_due_date: customerRow?.next_due_date ? toIsoStringSafe(customerRow.next_due_date) : null,
      monthly_price_brl: customerBaseAmount,
      pix_cent_code: customerCentCode,
      effective_pix_amount_brl: effectivePixAmount,
      due_label: dueInfo.due_label,
      due_tone: dueInfo.due_tone,
    };

    const effectiveSupportWhatsapp = pickRealWhatsapp(
      themeObj.support_whatsapp,
      pixConfig.support_whatsapp,
      resellerRow?.support_whatsapp,
      launcherProfile?.support_contact,
    );

    const profileShowPix =
      themeObj.show_pix_on_tv !== undefined ? asBool(themeObj.show_pix_on_tv) : pixConfig.show_pix_on_tv;
    const effectivePixConfig = { ...pixConfig, show_pix_on_tv: pixConfig.show_pix_on_tv && profileShowPix };

    const profileShowHeroText =
      launcherProfile?.show_hero_text !== undefined
        ? asBool(launcherProfile.show_hero_text)
        : themeObj.show_hero_text !== undefined
          ? asBool(themeObj.show_hero_text)
          : true;
    const profileHeroBanners = Array.isArray(launcherProfile?.hero_banners)
      ? launcherProfile.hero_banners
      : [];

    const { slides: resolvedCarouselSlides, pixBrCode } = resolveCarouselSlidesForDevice({
      configuredSlides: themeObj.carousel_slides,
      brandName:
        (typeof launcherProfile?.display_brand === 'string' && launcherProfile.display_brand) ||
        resellerRow?.brand_name ||
        'NewLauncher',
      bannerTitle: (launcherProfile?.banner_title as string | null) ?? null,
      bannerSubtitle: (launcherProfile?.banner_subtitle as string | null) ?? null,
      bannerImageUrl: (launcherProfile?.banner_image_url as string | null) ?? null,
      showHeroText: profileShowHeroText,
      respectExplicitEmpty: asBool(themeObj.carousel_slides_explicit_empty),
      supportWhatsapp: effectiveSupportWhatsapp,
      pixConfig: effectivePixConfig,
      customerAmountBrl: effectivePixAmount,
      txid: customerRow ? `CLI${customerRow.id.replace(/-/g, '').slice(0, 18).toUpperCase()}` : 'RENOVACAOTV',
    });

    // [v4.4.0] Injeta pinned_card_message individual como 1º slide fixo no carrossel lateral (visível em TVs v4.1–v4.4.0!)
    const carouselSlides = injectPinnedCardMessageIntoSlides(
      resolvedCarouselSlides,
      pinnedCardMessage,
    );

    // Garante que launcher_profile também exponha apenas slides e WhatsApp reais (zero vazamento legado)
    if (launcherProfile) {
      launcherProfile.support_contact = effectiveSupportWhatsapp;
      launcherProfile.carousel_slides = carouselSlides;
      if (typeof launcherProfile.theme === 'object' && launcherProfile.theme) {
        const lpTheme = launcherProfile.theme as Record<string, unknown>;
        lpTheme.carousel_slides = carouselSlides;
        lpTheme.support_whatsapp = effectiveSupportWhatsapp;
      }
    }

    const pixPayment = {
      enabled: effectivePixConfig.enabled && Boolean(pixBrCode),
      show_pix_on_tv: effectivePixConfig.enabled && effectivePixConfig.show_pix_on_tv && Boolean(pixBrCode),
      pix_key: effectivePixConfig.pix_key || null,
      merchant_name: effectivePixConfig.merchant_name,
      amount_brl: effectivePixAmount,
      brcode_payload: pixBrCode,
    };

    const frontShortcuts = resolveFrontShortcutsForDevice(themeObj.front_shortcuts);

    // [v4.1 Limpar TV Turbo] Coleta preferências do revendedor + pacotes escolhidos na tela inicial (front_shortcuts + common_apps)
    const allowedFrontShortcutPackages: string[] = [];
    for (const shortcut of frontShortcuts) {
      const pkg = shortcut.package_name.trim();
      if (
        pkg &&
        !pkg.toLowerCase().startsWith('internal://') &&
        !pkg.toLowerCase().startsWith('internal:')
      ) {
        allowedFrontShortcutPackages.push(pkg);
      }
    }
    if (Array.isArray(launcherProfile?.common_apps)) {
      for (const rawPkg of launcherProfile.common_apps) {
        if (typeof rawPkg === 'string') {
          const pkg = rawPkg.trim();
          if (
            pkg &&
            !pkg.toLowerCase().startsWith('internal://') &&
            !pkg.toLowerCase().startsWith('internal:')
          ) {
            allowedFrontShortcutPackages.push(pkg);
          }
        }
      }
    }

    const cleanerPolicy = buildDeviceCleanerPolicyPayload(app.policy, authorizedDeviceTvPackages, {
      keep_standard_streaming_apps:
        themeObj.cleaner_keep_standard_streaming !== undefined
          ? asBool(themeObj.cleaner_keep_standard_streaming)
          : undefined,
      auto_boost_ram_on_tv_launch:
        themeObj.cleaner_auto_boost_on_tv_launch !== undefined
          ? asBool(themeObj.cleaner_auto_boost_on_tv_launch)
          : undefined,
      auto_boost_ram_on_boot:
        themeObj.cleaner_auto_boost_on_boot !== undefined
          ? asBool(themeObj.cleaner_auto_boost_on_boot)
          : undefined,
      allowed_front_shortcut_packages: allowedFrontShortcutPackages,
    });

    const launcherLock = {
      locked: asBool(deviceRow?.launcher_locked),
      message:
        deviceRow?.lock_message ||
        (asBool(deviceRow?.launcher_locked)
          ? 'Acesso temporariamente suspenso. Realize o pagamento ou fale com seu atendimento.'
          : null),
      support_whatsapp: effectiveSupportWhatsapp,
      pix_brcode: pixBrCode,
      pix_key: effectivePixConfig.pix_key || null,
      amount_brl: effectivePixAmount,
    };

    const rawDirectMsg = parseJsonSafe<Record<string, unknown>>(deviceRow?.direct_message_json, {});
    const directMessage =
      typeof rawDirectMsg.id === 'string' && rawDirectMsg.id
        ? {
            id: rawDirectMsg.id,
            title: String(rawDirectMsg.title ?? 'Aviso do Atendimento'),
            body: String(rawDirectMsg.body ?? ''),
            show_qr: asBool(rawDirectMsg.show_qr),
            qr_mode: String(rawDirectMsg.qr_mode ?? 'WHATSAPP'),
            sent_at: rawDirectMsg.sent_at ? toIsoStringSafe(rawDirectMsg.sent_at) : null,
          }
        : null;

    const tenantPlanSummary = await getTenantPlanSummary(app.db, dev.tenantId);
    const deviceCapRow = await app.db.queryOne<{ is_device_owner: unknown }>(
      'SELECT is_device_owner FROM device_capabilities WHERE device_id = ? AND tenant_id = ?',
      [dev.deviceId, dev.tenantId],
    );

    const configServerNowMs = Date.now();
    const deviceSigningKeys = {
      policy_hmac_secret: deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, dev.deviceId),
      command_hmac_secret: deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, dev.deviceId),
    };

    const deviceType = normalizeDeviceType(deviceRow?.device_type);
    const vpnOperationMode = normalizeVpnOperationMode(deviceRow?.vpn_operation_mode);

    sendJson(ctx.res, 200, {
      device_id: dev.deviceId,
      tenant_id: dev.tenantId,
      device_type: deviceType,
      vpn_operation_mode: vpnOperationMode,
      fire_vpn_config: buildFireVpnConfigBlock(app, deviceType, vpnOperationMode),
      server_time: new Date(configServerNowMs).toISOString(),
      server_time_epoch_ms: configServerNowMs,
      signing_keys: deviceSigningKeys,
      device_owner_active: asBool(deviceCapRow?.is_device_owner),
      launcher_profile: launcherProfile,
      primary_tv_app_download: primaryTvAppDownload,
      vpn_policy: vpnPolicyRow ? formatSignedVpnPolicyForApi(vpnPolicyRow) : null,
      vpn_servers: eligibleServers.map((s) => ({
        id: s.id,
        name: s.name,
        region: s.region,
        city: s.city,
        endpoint_host: s.endpoint_host,
        wg_port: s.wg_port,
        public_key: s.public_key,
        latency_ms: s.latency_ms,
        priority: s.priority,
        health_status: s.health_status,
      })),
      protected_packages: protectedPackages.map((p) => p.package_name),
      never_route_prefixes: app.policy.never_route_prefixes,
      cleaner_policy: cleanerPolicy,
      shield_v5: {
        quarantine_enabled: asBool(deviceRow?.quarantine_enabled),
        quarantined_packages: parseJsonSafe<string[]>(deviceRow?.quarantined_packages_json, []),
        dns_shield_enabled: asBool(deviceRow?.dns_shield_enabled),
        dns_shield_ipv4: app.config.dnsShieldServerIpv4,
        dns_shield_server_ready: app.config.dnsShieldEnabled,
        tv_app_self_heal_cache_only: true,
        remote_assist_enabled: true,
      },
      customer_billing: customerBilling,
      pix_payment: pixPayment,
      show_hero_text: profileShowHeroText,
      hero_banners: profileHeroBanners,
      carousel_slides: carouselSlides,
      front_shortcuts: frontShortcuts,
      launcher_lock: launcherLock,
      direct_message: directMessage,
      tenant_trial: {
        is_trial: tenantPlanSummary.is_trial,
        trial_expired: tenantPlanSummary.trial_expired,
        remaining_seconds: tenantPlanSummary.remaining_seconds,
        plan_expires_at: tenantPlanSummary.plan_expires_at,
      },
      updates: updatesWithSignedUrl,
      license,
    });
  });

  // POST /api/v1/device/heartbeat
  router.post('/api/v1/device/heartbeat', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();

    const state = optionalString(ctx.body, 'state') ?? 'DIRECT_OK';
    const isPlaying = optionalBoolean(ctx.body, 'is_playing') ?? false;
    const directOk = optionalBoolean(ctx.body, 'direct_ok') ?? true;
    const vpnActive = optionalBoolean(ctx.body, 'vpn_active') ?? false;
    const networkType = optionalString(ctx.body, 'network_type') ?? 'WIFI';
    const wifiRssi = optionalInt(ctx.body, 'wifi_rssi');
    const vpnServerId = optionalString(ctx.body, 'vpn_server_id');
    const ramMbRaw = optionalInt(ctx.body, 'ram_mb', { min: 0 });
    const ramMb = ramMbRaw !== null && ramMbRaw > 0 ? ramMbRaw : null;
    const ramFreeMb = optionalInt(ctx.body, 'ram_free_mb', { min: 0 });
    const storageTotalMbRaw = optionalInt(ctx.body, 'storage_total_mb', { min: 0 });
    const storageTotalMb =
      storageTotalMbRaw !== null && storageTotalMbRaw > 0 ? storageTotalMbRaw : null;
    const storageFreeMb = optionalInt(ctx.body, 'storage_free_mb', { min: 0 });
    const rxBytes = Math.max(0, Math.floor(optionalNumber(ctx.body, 'rx_bytes') ?? 0));
    const txBytes = Math.max(0, Math.floor(optionalNumber(ctx.body, 'tx_bytes') ?? 0));
    const tvAppPackage = optionalString(ctx.body, 'tv_app_package');
    const tvAppVersion = optionalString(ctx.body, 'tv_app_version');
    const tvAppInstalled = optionalBoolean(ctx.body, 'tv_app_installed');
    const rawTvAppCert = optionalString(ctx.body, 'tv_app_cert_sha256');
    const tvAppCertSha256 = rawTvAppCert ? rawTvAppCert.replace(/[:\-\s]/g, '').toLowerCase() : null;
    const launcherVersion = optionalString(ctx.body, 'launcher_version');
    const localIp = optionalString(ctx.body, 'local_ip');
    const isDefaultHome = optionalBoolean(ctx.body, 'is_default_home');
    const installNonMarketApps = optionalInt(ctx.body, 'install_non_market_apps', { min: -1, max: 1 });
    const reportedStorageSpoofed = optionalBoolean(ctx.body, 'storage_spoofed');
    const accessibilityEnabled = optionalBoolean(ctx.body, 'accessibility_enabled');
    const usageStatsEnabled = optionalBoolean(ctx.body, 'usage_stats_enabled');
    const quarantineEnabled = optionalBoolean(ctx.body, 'quarantine_enabled');
    const quarantineBlocksCount = optionalInt(ctx.body, 'quarantine_blocks_count', { min: 0 });
    const dnsShieldEnabled =
      optionalBoolean(ctx.body, 'dns_shield_enabled') ??
      optionalBoolean(ctx.body, 'dns_shield_active');
    let reportedVpnOperationMode: VpnOperationMode | null = null;
    if (ctx.body.vpn_operation_mode !== undefined && ctx.body.vpn_operation_mode !== null) {
      const rawHbMode = optionalString(ctx.body, 'vpn_operation_mode');
      const upperHbMode = rawHbMode ? rawHbMode.toUpperCase() : '';
      if (!VALID_VPN_OPERATION_MODES.includes(upperHbMode as VpnOperationMode)) {
        throw new BadRequestError(
          `vpn_operation_mode inválido. Use: ${VALID_VPN_OPERATION_MODES.join(', ')}.`,
          'VALIDATION_ERROR',
        );
      }
      reportedVpnOperationMode = upperHbMode as VpnOperationMode;
    }
    const tvAppCrashRestarts24h = optionalInt(ctx.body, 'tv_app_crash_restarts_24h', { min: 0 });
    const hasStorageTopApps =
      Object.prototype.hasOwnProperty.call(ctx.body, 'storage_top_apps') &&
      Array.isArray(ctx.body.storage_top_apps);
    const storageTopAppsJson = hasStorageTopApps
      ? JSON.stringify(normalizeStorageTopApps(ctx.body.storage_top_apps))
      : null;

    const rawCapabilities =
      ctx.body.capabilities &&
      typeof ctx.body.capabilities === 'object' &&
      !Array.isArray(ctx.body.capabilities)
        ? (ctx.body.capabilities as Record<string, unknown>)
        : ctx.body.device_capabilities &&
            typeof ctx.body.device_capabilities === 'object' &&
            !Array.isArray(ctx.body.device_capabilities)
          ? (ctx.body.device_capabilities as Record<string, unknown>)
          : null;

    const reportedDeviceOwner =
      optionalBoolean(ctx.body, 'device_owner_active') ??
      optionalBoolean(ctx.body, 'is_device_owner') ??
      (rawCapabilities
        ? optionalBoolean(rawCapabilities, 'device_owner_active') ??
          optionalBoolean(rawCapabilities, 'is_device_owner')
        : null);

    const prevDeviceSeen = await app.db.queryOne<{ last_seen_at: string | Date | null }>(
      'SELECT last_seen_at FROM devices WHERE id = ? AND tenant_id = ?',
      [dev.deviceId, dev.tenantId],
    );

    await app.db.execute(
      `INSERT INTO device_heartbeats (
        id, device_id, tenant_id, state, is_playing, network_type, wifi_rssi,
        vpn_active, vpn_server_id, ram_free_mb, storage_free_mb, rx_bytes, tx_bytes, reported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomId(),
        dev.deviceId,
        dev.tenantId,
        state,
        isPlaying,
        networkType,
        wifiRssi,
        vpnActive,
        vpnServerId,
        ramFreeMb,
        storageFreeMb,
        rxBytes,
        txBytes,
        now,
      ],
    );

    const lic = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM licenses WHERE tenant_id = ? AND device_id = ? ORDER BY created_at DESC LIMIT 1',
      [dev.tenantId, dev.deviceId],
    );
    const onlineStatus =
      lic?.status === 'SUSPENDED' || lic?.status === 'REVOKED'
        ? 'BLOCKED'
        : isPlaying
          ? 'PLAYING'
          : 'ONLINE';
    const vpnStatus = vpnActive ? 'ACTIVE' : state === 'VPN_FAILED' ? 'FAILED' : 'OFF';

    const panelShieldAudit = await app.db.queryOne<{ id: string }>(
      `SELECT id FROM audit_logs
       WHERE target_tenant_id = ?
         AND entity_type = 'device'
         AND entity_id = ?
         AND action IN ('PARTNER_UPDATE_DEVICE_SHIELD', 'MASTER_UPDATE_DEVICE_SHIELD')
       LIMIT 1`,
      [dev.tenantId, dev.deviceId],
    );
    const panelControlsShield = Boolean(panelShieldAudit);
    // O painel/banco é fonte de verdade:
    // - dns_shield_enabled nunca é sobrescrito pelo heartbeat (só preenche se NULL no banco).
    // - Quando o painel já configurou blindagem (PATCH /shield), quarantine_enabled e vpn_operation_mode
    //   também jamais são sobrescritos por estado local antigo enviado pelo aparelho.
    // - Antes de PATCH /shield, quarantine_enabled nunca pode ser rebaixado de true para false via heartbeat.
    const quarantineUpdateSql =
      !panelControlsShield && quarantineEnabled === true
        ? 'COALESCE(?, quarantine_enabled)'
        : 'COALESCE(quarantine_enabled, ?)';
    const vpnModeUpdateSql = panelControlsShield
      ? 'COALESCE(vpn_operation_mode, ?)'
      : 'COALESCE(?, vpn_operation_mode)';

    await app.db.execute(
      `UPDATE devices
       SET online_status = ?, vpn_status = ?, direct_ok = ?,
           public_ip = COALESCE(?, public_ip),
           local_ip = COALESCE(?, local_ip),
           ram_mb = COALESCE(?, ram_mb),
           storage_total_mb = COALESCE(?, storage_total_mb),
           storage_free_mb = COALESCE(?, storage_free_mb),
           tv_app_package = COALESCE(?, tv_app_package),
           tv_app_version = COALESCE(?, tv_app_version),
           tv_app_cert_sha256 = COALESCE(?, tv_app_cert_sha256),
           is_default_home = COALESCE(?, is_default_home),
           install_non_market_apps = COALESCE(?, install_non_market_apps),
           launcher_version = COALESCE(?, launcher_version),
           accessibility_enabled = COALESCE(?, accessibility_enabled),
           usage_stats_enabled = COALESCE(?, usage_stats_enabled),
           quarantine_enabled = ${quarantineUpdateSql},
           quarantine_blocks_count = COALESCE(?, quarantine_blocks_count),
           dns_shield_enabled = COALESCE(dns_shield_enabled, ?),
           vpn_operation_mode = ${vpnModeUpdateSql},
           storage_top_apps_json = COALESCE(?, storage_top_apps_json),
           last_seen_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        onlineStatus,
        vpnStatus,
        directOk,
        ctx.ip || null,
        localIp,
        ramMb,
        storageTotalMb,
        storageFreeMb,
        tvAppPackage,
        tvAppVersion,
        tvAppCertSha256,
        isDefaultHome,
        installNonMarketApps,
        launcherVersion,
        accessibilityEnabled,
        usageStatsEnabled,
        quarantineEnabled,
        quarantineBlocksCount,
        dnsShieldEnabled,
        reportedVpnOperationMode,
        storageTopAppsJson,
        now,
        now,
        dev.deviceId,
        dev.tenantId,
      ],
    );

    if (tvAppCertSha256 && tvAppPackage) {
      await reconcileObservedTvAppCertInVpnPolicy(app, app.db, {
        tenantId: dev.tenantId,
        deviceId: dev.deviceId,
        packageName: tvAppPackage,
        observedCertSha256: tvAppCertSha256,
        ipAddress: ctx.ip,
      });
    }

    // Persiste capacidades de instalação silenciosa / Device Owner sem quebrar o schema existente
    if (reportedDeviceOwner !== null || rawCapabilities !== null) {
      const capHasVpnService = rawCapabilities ? optionalBoolean(rawCapabilities, 'has_vpn_service') : null;
      const capSupportsPerAppVpn = rawCapabilities
        ? optionalBoolean(rawCapabilities, 'supports_per_app_vpn')
        : null;
      const capSharedUidRisk = rawCapabilities ? optionalBoolean(rawCapabilities, 'shared_uid_risk') : null;
      const capHasGms = rawCapabilities ? optionalBoolean(rawCapabilities, 'has_gms') : null;
      const capAdbWifiSupported = rawCapabilities
        ? optionalBoolean(rawCapabilities, 'adb_wifi_supported')
        : null;
      const capEthernetAvailable = rawCapabilities
        ? optionalBoolean(rawCapabilities, 'ethernet_available')
        : null;
      const capFirmwareNotes = rawCapabilities ? optionalString(rawCapabilities, 'firmware_notes') : null;

      const existingCaps = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM device_capabilities WHERE device_id = ? AND tenant_id = ?',
        [dev.deviceId, dev.tenantId],
      );

      if (existingCaps) {
        await app.db.execute(
          `UPDATE device_capabilities
           SET has_vpn_service = COALESCE(?, has_vpn_service),
               supports_per_app_vpn = COALESCE(?, supports_per_app_vpn),
               shared_uid_risk = COALESCE(?, shared_uid_risk),
               has_gms = COALESCE(?, has_gms),
               is_device_owner = COALESCE(?, is_device_owner),
               adb_wifi_supported = COALESCE(?, adb_wifi_supported),
               ethernet_available = COALESCE(?, ethernet_available),
               firmware_notes = COALESCE(?, firmware_notes),
               updated_at = ?
           WHERE device_id = ? AND tenant_id = ?`,
          [
            capHasVpnService,
            capSupportsPerAppVpn,
            capSharedUidRisk,
            capHasGms,
            reportedDeviceOwner,
            capAdbWifiSupported,
            capEthernetAvailable,
            capFirmwareNotes,
            now,
            dev.deviceId,
            dev.tenantId,
          ],
        );
      } else {
        await app.db.execute(
          `INSERT INTO device_capabilities (
            id, device_id, tenant_id, has_vpn_service, supports_per_app_vpn, shared_uid_risk,
            has_gms, is_device_owner, adb_wifi_supported, ethernet_available, firmware_notes, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            randomId(),
            dev.deviceId,
            dev.tenantId,
            capHasVpnService ?? true,
            capSupportsPerAppVpn ?? true,
            capSharedUidRisk ?? false,
            capHasGms ?? false,
            reportedDeviceOwner ?? false,
            capAdbWifiSupported ?? true,
            capEthernetAvailable ?? false,
            capFirmwareNotes,
            now,
          ],
        );
      }
    }

    // Atualiza métricas de sessão direta (economia estimada proporcional ao intervalo real desde last_seen_at,
    // evitando inflação de 12x durante Fast-Poll de 5s)
    if (isPlaying && directOk && !vpnActive) {
      const periodBucket = getLocalDateBucket(new Date(nowMs));
      const prevSeenMs = prevDeviceSeen?.last_seen_at
        ? toEpochMsSafe(prevDeviceSeen.last_seen_at, 0)
        : 0;
      const elapsedSeconds =
        prevSeenMs > 0
          ? Math.max(1, Math.min(300, Math.round((nowMs - prevSeenMs) / 1000)))
          : 60;
      const estimatedChunkBytes = elapsedSeconds * 256_000; // ~2 Mbps proporcional ao tempo real

      await app.db.execute(
        `INSERT INTO traffic_metrics (
          id, tenant_id, vpn_server_id, device_id, period_bucket,
          measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count,
          vpn_sessions_count, estimated_saved_bytes, is_estimate_saved, updated_at
        ) VALUES (?, ?, NULL, ?, ?, 0, 0, 1, 0, ?, ?, ?)
        ON CONFLICT (tenant_id, device_id, period_bucket)
        WHERE vpn_server_id IS NULL
        DO UPDATE SET
          direct_sessions_count = traffic_metrics.direct_sessions_count + 1,
          estimated_saved_bytes = traffic_metrics.estimated_saved_bytes + EXCLUDED.estimated_saved_bytes,
          is_estimate_saved = EXCLUDED.is_estimate_saved,
          updated_at = EXCLUDED.updated_at`,
        [randomId(), dev.tenantId, dev.deviceId, periodBucket, estimatedChunkBytes, true, now],
      );
    }

    // Expira comandos vencidos e entrega comandos PENDING válidos assinados
    await app.db.execute(
      `UPDATE remote_commands SET status = 'EXPIRED'
       WHERE tenant_id = ? AND device_id = ? AND status IN ('PENDING', 'DELIVERED') AND expires_at <= ?`,
      [dev.tenantId, dev.deviceId, now],
    );

    const pendingCommands = await app.db.query<{
      id: string;
      tenant_id: string;
      device_id: string;
      command_type: string;
      payload_json: string;
      nonce: string;
      signature: string;
      expires_at: string;
      created_at: string;
    }>(
      `SELECT id, tenant_id, device_id, command_type, payload_json, nonce, signature, expires_at, created_at
       FROM remote_commands
       WHERE tenant_id = ? AND device_id = ? AND status = 'PENDING' AND expires_at > ?
       ORDER BY created_at ASC LIMIT 20`,
      [dev.tenantId, dev.deviceId, now],
    );

    for (const cmd of pendingCommands) {
      await app.db.execute(`UPDATE remote_commands SET status = 'DELIVERED' WHERE id = ?`, [cmd.id]);
    }

    // Inteligência Coletiva por Operadora/Sub-rede anônima (sem salvar IP pessoal em banco)
    const ispIntel = recordDeviceHeartbeatIntelligence({
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      clientIp: ctx.ip,
      directOk,
      vpnActive,
    });

    // [v4.4.0] Alertas proativos no heartbeat (disco < 300 MB ou vazando > 5%, Wi-Fi < -80 dBm 3x seguidas, App de TV ausente)
    try {
      const devMetaForAlerts = await app.db.queryOne<{
        abi: string | null;
        api_level: number | null;
        storage_total_mb: number | null;
      }>(
        'SELECT abi, api_level, storage_total_mb FROM devices WHERE id = ? AND tenant_id = ?',
        [dev.deviceId, dev.tenantId],
      );
      const effectiveStorageTotal = storageTotalMb ?? devMetaForAlerts?.storage_total_mb ?? null;
      const spoofInfo = detectHardwareSpoofing({
        abi: devMetaForAlerts?.abi,
        apiLevel: devMetaForAlerts?.api_level,
        storageTotalMb: effectiveStorageTotal,
        snapshotStorageSpoofed: reportedStorageSpoofed,
      });

      if (!spoofInfo.storage_spoofed && storageFreeMb !== null && storageFreeMb > 0) {
        if (storageFreeMb < 300) {
          await upsertGroupedAlert(app.db, {
            tenantId: dev.tenantId,
            deviceId: dev.deviceId,
            severity: storageFreeMb < 150 ? 'CRITICAL' : 'WARNING',
            category: 'DEVICE_LOW_STORAGE',
            fingerprint: `low_storage:${dev.deviceId}`,
            title:
              storageFreeMb < 150
                ? `Disco crítico na TV Box (${storageFreeMb} MB livres)`
                : `Pouco espaço livre na TV Box (${storageFreeMb} MB livres)`,
            message: `Armazenamento interno abaixo de 300 MB (${storageFreeMb} MB livres). Rode a Limpeza Remota.`,
            webhookUrl: app.config.alertWebhookUrl,
          });
        } else {
          await app.db.execute(
            `UPDATE alerts SET status = 'RESOLVED', last_seen_at = ?
             WHERE tenant_id = ? AND device_id = ? AND category = 'DEVICE_LOW_STORAGE' AND status != 'RESOLVED'`,
            [now, dev.tenantId, dev.deviceId],
          );
        }
      }

      // Detecta queda anormal de armazenamento (> 5% nos últimos 7 dias — inclusive em TV Boxes spoofed!)
      if (effectiveStorageTotal && effectiveStorageTotal > 0 && storageFreeMb !== null && storageFreeMb > 0) {
        const sevenDaysAgoIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
        const oldestHb = await app.db.queryOne<{ storage_free_mb: number | null; reported_at: string }>(
          `SELECT storage_free_mb, reported_at FROM device_heartbeats
           WHERE tenant_id = ? AND device_id = ? AND reported_at >= ? AND storage_free_mb IS NOT NULL AND storage_free_mb > 0
           ORDER BY reported_at ASC LIMIT 1`,
          [dev.tenantId, dev.deviceId, sevenDaysAgoIso],
        );
        if (oldestHb?.storage_free_mb) {
          const dropPct = computeStorageDropPercent7d(
            [oldestHb, { storage_free_mb: storageFreeMb, reported_at: now }],
            effectiveStorageTotal,
            storageFreeMb,
            nowMs,
          );
          if (dropPct !== null && dropPct > 5) {
            await upsertGroupedAlert(app.db, {
              tenantId: dev.tenantId,
              deviceId: dev.deviceId,
              severity: 'CRITICAL',
              category: 'DEVICE_STORAGE_LEAK',
              fingerprint: `storage_leak:${dev.deviceId}`,
              title: `Vazamento de armazenamento detectado (-${dropPct}% em 7 dias)`,
              message: `A TV Box perdeu ${dropPct}% do espaço livre em 7 dias${spoofInfo.storage_spoofed ? ' (disco adulterado de fábrica)' : ''}.`,
              webhookUrl: app.config.alertWebhookUrl,
            });
          }
        }
      }

      // Wi-Fi fraco (< -80 dBm) por 3 heartbeats consecutivos
      const weakWifiStreak = recordWifiSignalSample(dev.deviceId, networkType, wifiRssi, nowMs);
      if (weakWifiStreak >= 3) {
        await upsertGroupedAlert(app.db, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          severity: wifiRssi !== null && wifiRssi < -85 ? 'CRITICAL' : 'WARNING',
          category: 'DEVICE_WEAK_WIFI',
          fingerprint: `weak_wifi:${dev.deviceId}`,
          title: `Wi-Fi muito fraco persistente (${wifiRssi} dBm)`,
          message: `Sinal Wi-Fi abaixo de -80 dBm em ${weakWifiStreak} leituras seguidas. Oriente aproximar o roteador ou usar cabo.`,
          webhookUrl: app.config.alertWebhookUrl,
        });
      } else if (weakWifiStreak === 0) {
        await app.db.execute(
          `UPDATE alerts SET status = 'RESOLVED', last_seen_at = ?
           WHERE tenant_id = ? AND device_id = ? AND category = 'DEVICE_WEAK_WIFI' AND status != 'RESOLVED'`,
          [now, dev.tenantId, dev.deviceId],
        );
      }

      // App de TV desinstalado / ausente
      if (tvAppInstalled === false) {
        await upsertGroupedAlert(app.db, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          severity: 'CRITICAL',
          category: 'DEVICE_TV_APP_MISSING',
          fingerprint: `tv_app_missing:${dev.deviceId}`,
          title: 'App de TV não está instalado na TV Box',
          message: 'O heartbeat reportou que o aplicativo de TV principal não foi encontrado no aparelho.',
          webhookUrl: app.config.alertWebhookUrl,
        });
      } else if (tvAppInstalled === true) {
        await app.db.execute(
          `UPDATE alerts SET status = 'RESOLVED', last_seen_at = ?
           WHERE tenant_id = ? AND device_id = ? AND category = 'DEVICE_TV_APP_MISSING' AND status != 'RESOLVED'`,
          [now, dev.tenantId, dev.deviceId],
        );
      }

      // [v5.0.0] Alerta proativo para crash loop recorrente do App de TV
      if (tvAppCrashRestarts24h !== null && tvAppCrashRestarts24h >= 3) {
        await upsertGroupedAlert(app.db, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          severity: 'WARNING',
          category: 'DEVICE_TV_APP_CRASH_LOOP',
          fingerprint: `tv_app_crash_loop:${dev.deviceId}`,
          title: `App de TV reiniciou ${tvAppCrashRestarts24h}x por travamento nas últimas 24h`,
          message: 'Considere executar "Limpar só Cache" do App de TV no Raio-X (sem apagar login/senha).',
          webhookUrl: app.config.alertWebhookUrl,
        });
      }

      // Auto-resolve instabilidade de conectividade quando o aparelho voltou a ficar estável (0 falhas em 2h)
      if (directOk || vpnActive) {
        const twoHoursAgoIso = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
        const recentFails = await app.db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM connectivity_events
           WHERE tenant_id = ? AND device_id = ? AND occurred_at >= ?
             AND (
               new_state IN ('VPN_FAILED', 'ROUTE_FAILURE_SUSPECTED', 'DNS_FAILURE', 'DIRECT_DEGRADED', 'NETWORK_OFFLINE')
               OR reason_code = 'NO_AUTHORIZED_ENDPOINTS'
             )`,
          [dev.tenantId, dev.deviceId, twoHoursAgoIso],
        );
        if (asNumber(recentFails?.cnt, 0) === 0) {
          await app.db.execute(
            `UPDATE alerts SET status = 'RESOLVED', last_seen_at = ?
             WHERE tenant_id = ? AND device_id = ? AND category = 'DEVICE_CONNECTIVITY_INSTABILITY' AND status != 'RESOLVED'`,
            [now, dev.tenantId, dev.deviceId],
          );
        }
      }

      // Auto-conclui update_jobs pendentes quando o heartbeat confirma que a versão alvo já está instalada
      if ((tvAppPackage && tvAppVersion && tvAppInstalled !== false) || launcherVersion) {
        const openJobs = await app.db.query<{
          id: string;
          package_name: string;
          version_name: string;
        }>(
          `SELECT uj.id, a.package_name, av.version_name
           FROM update_jobs uj
           JOIN applications a ON a.id = uj.application_id
           JOIN application_versions av ON av.id = uj.target_version_id
           WHERE uj.tenant_id = ? AND uj.device_id = ?
             AND uj.status IN ('PENDING', 'DOWNLOADING', 'DEFERRED')`,
          [dev.tenantId, dev.deviceId],
        );
        for (const job of openJobs) {
          const jobPkg = String(job.package_name ?? '').trim().toLowerCase();
          const targetVer = String(job.version_name ?? '').trim();
          if (!jobPkg || !targetVer) continue;

          let installedVer: string | null = null;
          if (
            tvAppPackage &&
            tvAppVersion &&
            tvAppInstalled !== false &&
            tvAppPackage.trim().toLowerCase() === jobPkg
          ) {
            installedVer = tvAppVersion.trim();
          } else if (
            launcherVersion &&
            (jobPkg === 'com.newlauncher.tv' || jobPkg === 'com.newlauncher.firevpn')
          ) {
            installedVer = launcherVersion.trim();
          }

          if (installedVer && compareSemver(installedVer, targetVer) >= 0) {
            await app.db.execute(
              `UPDATE update_jobs
               SET status = 'INSTALLED', error_message = NULL, updated_at = ?
               WHERE id = ? AND tenant_id = ?`,
              [now, job.id, dev.tenantId],
            );
          }
        }
      }
    } catch {
      // Alertas proativos nunca devem derrubar o ACK do heartbeat
    }

    const recommendedHeartbeatIntervalSeconds = getRecommendedHeartbeatIntervalSeconds(
      dev.deviceId,
      nowMs,
    );
    const supportFastPollActive = isSupportFastPollActive(dev.deviceId, nowMs);
    const hbDeviceModeRow = await app.db.queryOne<{
      device_type: string | null;
      vpn_operation_mode: string | null;
    }>(
      'SELECT device_type, vpn_operation_mode FROM devices WHERE id = ? AND tenant_id = ?',
      [dev.deviceId, dev.tenantId],
    );

    sendJson(ctx.res, 200, {
      ack: true,
      tenant_id: dev.tenantId,
      device_type: normalizeDeviceType(hbDeviceModeRow?.device_type),
      vpn_operation_mode: normalizeVpnOperationMode(hbDeviceModeRow?.vpn_operation_mode),
      server_time: now,
      server_time_epoch_ms: nowMs,
      online_status: onlineStatus,
      license_status: lic?.status ?? 'UNKNOWN',
      direct_recovery_hint: ispIntel.direct_recovery_hint,
      recommended_direct_check_interval_seconds: ispIntel.recommended_direct_check_interval_seconds,
      recommended_heartbeat_interval_seconds: recommendedHeartbeatIntervalSeconds,
      support_fast_poll_active: supportFastPollActive,
      pending_commands: pendingCommands.map((c) => ({
        id: c.id,
        tenant_id: c.tenant_id,
        device_id: c.device_id,
        command_type: c.command_type,
        payload_json: c.payload_json,
        payload: parseJsonSafe<Record<string, unknown>>(c.payload_json, {}),
        nonce: c.nonce,
        signature: c.signature,
        expires_at: toIsoStringSafe(c.expires_at),
        created_at: toIsoStringSafe(c.created_at),
      })),
    });
  });

  // POST /api/v1/device/vpn/probe-upstream (Validação pós-VPN SSRF-safe contra endpoints do app)
  router.post('/api/v1/device/vpn/probe-upstream', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    app.rateLimiter.check(`probe_upstream:${dev.deviceId}`, 60, 60_000);

    let candidateEndpoints: string[] = [];
    const rawBodyEndpoints = ctx.body.endpoints;
    if (rawBodyEndpoints !== undefined && rawBodyEndpoints !== null) {
      if (Array.isArray(rawBodyEndpoints)) {
        for (const item of rawBodyEndpoints) {
          if (typeof item !== 'string') {
            throw new BadRequestError(
              'O campo endpoints deve ser uma lista de strings (URLs ou domínios).',
              'INVALID_ENDPOINTS',
            );
          }
          const trimmed = item.trim();
          if (trimmed) candidateEndpoints.push(trimmed);
        }
      } else if (typeof rawBodyEndpoints === 'string') {
        candidateEndpoints = rawBodyEndpoints
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        throw new BadRequestError(
          'O campo endpoints deve ser uma lista de URLs ou domínios.',
          'INVALID_ENDPOINTS',
        );
      }
    }

    // Se endpoints vier vazio, lê diagnostic_endpoints / allowed_endpoints da política ativa ou do technical_profile_json do app
    if (candidateEndpoints.length === 0) {
      const activePolicy = await app.db.queryOne<{
        application_id: string;
        allowed_endpoints_json: string;
        diagnostic_profile_json: string;
      }>(
        `SELECT application_id, allowed_endpoints_json, diagnostic_profile_json
         FROM vpn_app_policies
         WHERE tenant_id = ? AND device_id = ? AND enabled = ?
         ORDER BY policy_version DESC LIMIT 1`,
        [dev.tenantId, dev.deviceId, true],
      );

      if (activePolicy) {
        const diagProfile = parseJsonSafe<Record<string, unknown>>(
          activePolicy.diagnostic_profile_json,
          {},
        );
        const usesDefaultFallback = asBool(diagProfile.uses_default_fallback_endpoint);
        if (!usesDefaultFallback) {
          const policyDiagEndpoints = Array.isArray(diagProfile.diagnostic_endpoints)
            ? diagProfile.diagnostic_endpoints.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            : [];
          const policyAllowedEndpoints = parseJsonSafe<string[]>(
            activePolicy.allowed_endpoints_json,
            [],
          ).filter((x): x is string => typeof x === 'string' && x.trim().length > 0);

          candidateEndpoints = [...policyDiagEndpoints, ...policyAllowedEndpoints];
        }

        if (candidateEndpoints.length === 0 && activePolicy.application_id) {
          const appRow = await app.db.queryOne<{ technical_profile_json: string }>(
            'SELECT technical_profile_json FROM applications WHERE id = ?',
            [activePolicy.application_id],
          );
          if (appRow) {
            candidateEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
              appRow.technical_profile_json,
            );
          }
        }
      }

      if (candidateEndpoints.length === 0) {
        const assignedApp = await app.db.queryOne<{ technical_profile_json: string }>(
          `SELECT a.technical_profile_json
           FROM application_assignments aa
           JOIN applications a ON a.id = aa.application_id
           WHERE aa.tenant_id = ? AND aa.device_id = ? AND aa.role = 'PRIMARY_TV'
             AND aa.status IN ('ASSIGNED', 'INSTALLED')
           ORDER BY aa.updated_at DESC LIMIT 1`,
          [dev.tenantId, dev.deviceId],
        );
        if (assignedApp) {
          candidateEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
            assignedApp.technical_profile_json,
          );
        }
      }

      if (candidateEndpoints.length === 0) {
        const deviceApp = await app.db.queryOne<{ technical_profile_json: string }>(
          `SELECT a.technical_profile_json
           FROM devices d
           JOIN applications a ON LOWER(a.package_name) = LOWER(d.tv_app_package)
             AND (a.tenant_id = d.tenant_id OR a.tenant_id IS NULL)
           WHERE d.id = ? AND d.tenant_id = ? AND d.tv_app_package IS NOT NULL
           ORDER BY CASE WHEN a.tenant_id = d.tenant_id THEN 0 ELSE 1 END, a.updated_at DESC
           LIMIT 1`,
          [dev.deviceId, dev.tenantId],
        );
        if (deviceApp) {
          candidateEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
            deviceApp.technical_profile_json,
          );
        }
      }
    }

    const result = await probeUpstreamEndpoints(candidateEndpoints);
    sendJson(ctx.res, 200, result);
  });

  // POST /api/v1/device/vpn/session/start
  router.post('/api/v1/device/vpn/session/start', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const triggerReason = optionalString(ctx.body, 'trigger_reason') ?? 'ROUTE_FAILURE_SUSPECTED';
    const requestedPackage = optionalString(ctx.body, 'package_name');
    const preferredServerId = optionalString(ctx.body, 'preferred_server_id');
    const now = nowIso();

    // 0. [v3.1] Nega início de nova sessão VPN se o Teste Grátis 2h do revendedor expirou (YouTube/Netflix continuam diretos!)
    await assertTenantPlanActive(app.db, dev.tenantId);

    // 1. Valida licença ativa e não expirada
    const license = await app.db.queryOne<{
      id: string;
      status: string;
      expires_at: string | null;
    }>(
      `SELECT id, status, expires_at FROM licenses
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [dev.tenantId, dev.deviceId],
    );
    if (
      !license ||
      license.status !== 'ACTIVE' ||
      (license.expires_at && new Date(license.expires_at).getTime() <= Date.now())
    ) {
      throw new ForbiddenError(
        'Licença inativa, suspensa ou expirada. Sessão VPN não autorizada.',
        'LICENSE_INVALID_FOR_VPN',
      );
    }

    // 1b. Defesa em profundidade P0: bloqueia imediatamente (422) qualquer tentativa explícita de
    // rotear app protegido (127 pacotes + 8 prefixos incl. YouTube, Netflix, Prime, com.amazon.* e com.newlauncher.*)
    if (requestedPackage) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: requestedPackage,
        tenantId: dev.tenantId,
        actorUserId: null,
        deviceId: dev.deviceId,
        ipAddress: ctx.ip,
        contextAction: 'VPN_SESSION_START',
      });
    }

    // 2. Valida política VPN ativa e assinatura íntegra (payload canônico 100% compatível com PolicySignatureVerifier.kt)
    const policy = await app.db.queryOne<VpnPolicyDbRow>(
      `SELECT * FROM vpn_app_policies
       WHERE tenant_id = ? AND device_id = ? AND enabled = ?
       ORDER BY policy_version DESC LIMIT 1`,
      [dev.tenantId, dev.deviceId, true],
    );

    if (!policy) {
      throw new ForbiddenError(
        'Nenhuma política VPN ativa autorizada para este dispositivo.',
        'VPN_POLICY_MISSING',
      );
    }
    if (new Date(policy.valid_until).getTime() <= Date.now()) {
      throw new ForbiddenError('Política VPN do dispositivo expirada.', 'VPN_POLICY_EXPIRED');
    }

    const canonicalPolicy = buildCanonicalInputFromPolicyRow(policy);
    const expectedDerivedSig = signVpnPolicy(
      canonicalPolicy,
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, dev.deviceId),
    );
    const expectedLegacySig = signVpnPolicy(canonicalPolicy, app.config.policyHmacSecret);
    const policySignatureValid =
      timingSafeEqualHex(policy.policy_signature, expectedDerivedSig) ||
      timingSafeEqualHex(policy.policy_signature, expectedLegacySig);
    if (!policySignatureValid) {
      logStructured('ERROR', 'VPN_POLICY_SIGNATURE_TAMPERED', {
        tenant_id: dev.tenantId,
        device_id: dev.deviceId,
        policy_id: policy.id,
        ip: ctx.ip,
      });
      await recordSecurityEvent(app.db, {
        tenantId: dev.tenantId,
        deviceId: dev.deviceId,
        eventType: 'VPN_POLICY_SIGNATURE_TAMPERED',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { policy_id: policy.id },
      });
      throw new ForbiddenError('Assinatura da política VPN inválida.', 'VPN_POLICY_SIGNATURE_INVALID');
    }

    // 3. Revalida pacote contra lista imutável de apps protegidos (defesa em profundidade!)
    const pkgToValidate = requestedPackage ?? policy.package_name;
    await enforceVpnPackageAllowed(app, app.db, {
      packageName: pkgToValidate,
      tenantId: dev.tenantId,
      actorUserId: null,
      deviceId: dev.deviceId,
      ipAddress: ctx.ip,
      contextAction: 'VPN_SESSION_START',
    });

    if (requestedPackage && requestedPackage.toLowerCase() !== policy.package_name.toLowerCase()) {
      throw new ForbiddenError(
        `O pacote '${requestedPackage}' não corresponde ao aplicativo autorizado pela política VPN ('${policy.package_name}').`,
        'VPN_PACKAGE_MISMATCH',
      );
    }

    // 4. Seleciona servidor VPN saudável (pula OVERLOADED/OFFLINE/lotados e faz failover automático!)
    const eligibleServers = await listEligibleVpnServers(app.db);
    if (eligibleServers.length === 0) {
      await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
        await upsertGroupedAlert(app.db, {
          tenantId: null,
          deviceId: dev.deviceId,
          severity: 'CRITICAL',
          category: 'INFRA_VPN_CAPACITY',
          fingerprint: 'no_eligible_vpn_servers',
          title: 'Nenhuma VPS VPN saudável disponível para failover',
          message: 'Todas as VPS VPN estão sobrecarregadas, lotadas ou offline.',
          webhookUrl: app.config.alertWebhookUrl,
        });
      });
      throw new UnprocessableError(
        'Nenhum servidor VPN saudável disponível no momento.',
        'NO_HEALTHY_VPN_SERVER',
      );
    }

    const chosenServer =
      (preferredServerId ? eligibleServers.find((s) => s.id === preferredServerId) : undefined) ??
      eligibleServers[0]!;

    const sessionData = await app.db.transaction(
      async (tx) => {
        // Encerra sessões VPN órfãs anteriores ainda abertas deste dispositivo e mantém active_devices_count coerente
        const openSessions = await tx.query<{ id: string; vpn_server_id: string }>(
          `SELECT id, vpn_server_id FROM vpn_sessions
           WHERE device_id = ? AND tenant_id = ? AND ended_at IS NULL`,
          [dev.deviceId, dev.tenantId],
        );
        if (openSessions.length > 0) {
          await tx.execute(
            `UPDATE vpn_sessions
             SET ended_at = ?, end_reason = COALESCE(end_reason, 'SUPERSEDED_BY_NEW_SESSION')
             WHERE device_id = ? AND tenant_id = ? AND ended_at IS NULL`,
            [now, dev.deviceId, dev.tenantId],
          );
          for (const prev of openSessions) {
            await tx.execute(
              `UPDATE vpn_servers
               SET active_devices_count = CASE WHEN active_devices_count > 0 THEN active_devices_count - 1 ELSE 0 END
               WHERE id = ?`,
              [prev.vpn_server_id],
            );
          }
        }

        const peer = await allocateOrReuseVpnPeer(tx, {
          deviceId: dev.deviceId,
          tenantId: dev.tenantId,
          server: chosenServer,
          clientPublicKey: dev.wgPublicKey,
        });

        const sessionId = randomId();
        await tx.execute(
          `INSERT INTO vpn_sessions (
            id, device_id, tenant_id, vpn_server_id, vpn_peer_id, trigger_reason,
            started_at, ended_at, end_reason, rx_bytes, tx_bytes, recovery_confirmed, unnecessary_activation_flag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 0, ?, ?)`,
          [sessionId, dev.deviceId, dev.tenantId, chosenServer.id, peer.id, triggerReason, now, false, false],
        );

        await tx.execute(
          'UPDATE vpn_servers SET active_devices_count = active_devices_count + 1 WHERE id = ?',
          [chosenServer.id],
        );
        await tx.execute(
          `UPDATE devices SET vpn_status = 'ACTIVE', updated_at = ? WHERE id = ? AND tenant_id = ?`,
          [now, dev.deviceId, dev.tenantId],
        );

        return { sessionId, peer };
      },
      { role: 'super_admin', tenantId: null },
    );

    // [v4.3.2 P0-4] Reconciliação best-effort instantânea no wg-agent local quando WG_AGENT_RECONCILE_URL estiver configurado
    const reconcileUrl = process.env.WG_AGENT_RECONCILE_URL?.trim();
    if (reconcileUrl) {
      const reconcileKey =
        process.env.WG_AGENT_RECONCILE_KEY?.trim() ||
        process.env.NL_VPN_SERVER_KEY?.trim() ||
        app.config.seedVpsSp1Key;
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), 1200);
      try {
        await fetch(reconcileUrl, {
          method: 'POST',
          headers: {
            'X-VPN-Server-Key': reconcileKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            server_id: chosenServer.id,
            peer_id: sessionData.peer.id,
          }),
          signal: controller.signal,
        });
      } catch {
        // Best-effort: o ciclo de 2s do wg-agent reconcilia mesmo se o webhook local estiver indisponível
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    const deviceShieldRow = await app.db.queryOne<{
      dns_shield_enabled: unknown;
      device_type: string | null;
      vpn_operation_mode: string | null;
    }>(
      'SELECT dns_shield_enabled, device_type, vpn_operation_mode FROM devices WHERE id = ? AND tenant_id = ?',
      [dev.deviceId, dev.tenantId],
    );
    const dnsShieldActive =
      asBool(deviceShieldRow?.dns_shield_enabled) && app.config.dnsShieldEnabled;

    sendJson(ctx.res, 201, {
      session_id: sessionData.sessionId,
      device_type: normalizeDeviceType(deviceShieldRow?.device_type),
      vpn_operation_mode: normalizeVpnOperationMode(deviceShieldRow?.vpn_operation_mode),
      authorized_package: policy.package_name,
      policy_signature: policy.policy_signature,
      server: {
        id: chosenServer.id,
        name: chosenServer.name,
        region: chosenServer.region,
        city: chosenServer.city,
        endpoint: chosenServer.endpoint_host,
        port: chosenServer.wg_port,
        public_key: chosenServer.public_key,
      },
      peer: {
        id: sessionData.peer.id,
        address_v4: sessionData.peer.assigned_ip_v4,
        address_v6: sessionData.peer.assigned_ip_v6,
        dns_v4: dnsShieldActive ? app.config.dnsShieldServerIpv4 : '1.1.1.1',
        dns_v4_secondary: dnsShieldActive ? null : '9.9.9.9',
        dns_v6: dnsShieldActive ? null : '2606:4700:4700::1111',
        dns_shield_active: dnsShieldActive,
        persistent_keepalive: 15,
        mtu: 1280,
      },
    });
  });

  // POST /api/v1/device/vpn/session/end
  router.post('/api/v1/device/vpn/session/end', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const sessionId = requireString(ctx.body, 'session_id', 'session_id');
    const endReason = optionalString(ctx.body, 'end_reason') ?? 'DIRECT_RECOVERED';
    const rxBytes = Math.max(0, Math.floor(optionalNumber(ctx.body, 'rx_bytes') ?? 0));
    const txBytes = Math.max(0, Math.floor(optionalNumber(ctx.body, 'tx_bytes') ?? 0));
    const recoveryConfirmed = optionalBoolean(ctx.body, 'recovery_confirmed') ?? false;
    const unnecessaryFlag = optionalBoolean(ctx.body, 'unnecessary_activation_flag') ?? false;

    const session = await app.db.queryOne<{
      id: string;
      vpn_server_id: string;
      ended_at: string | null;
    }>(
      'SELECT id, vpn_server_id, ended_at FROM vpn_sessions WHERE id = ? AND device_id = ? AND tenant_id = ?',
      [sessionId, dev.deviceId, dev.tenantId],
    );
    if (!session) {
      throw new NotFoundError('Sessão VPN não encontrada para este dispositivo.');
    }

    const now = nowIso();
    if (!session.ended_at) {
      await app.db.transaction(async (tx) => {
        await tx.execute(
          `UPDATE vpn_sessions
           SET ended_at = ?, end_reason = ?, rx_bytes = ?, tx_bytes = ?,
               recovery_confirmed = ?, unnecessary_activation_flag = ?
           WHERE id = ?`,
          [now, endReason, rxBytes, txBytes, recoveryConfirmed, unnecessaryFlag, session.id],
        );

        await tx.execute(
          `UPDATE vpn_servers
           SET active_devices_count = CASE WHEN active_devices_count > 0 THEN active_devices_count - 1 ELSE 0 END
           WHERE id = ?`,
          [session.vpn_server_id],
        );

        await tx.execute(
          `UPDATE devices SET vpn_status = 'OFF', direct_ok = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
          [recoveryConfirmed, now, dev.deviceId, dev.tenantId],
        );

        // Contabiliza apenas a contagem de sessões VPN em traffic_metrics;
        // os bytes medidos reais têm fonte única no wg-agent (evita dupla contagem com rx/tx do Android).
        const periodBucket = getLocalDateBucket(new Date(now));
        await tx.execute(
          `INSERT INTO traffic_metrics (
            id, tenant_id, vpn_server_id, device_id, period_bucket,
            measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count,
            vpn_sessions_count, estimated_saved_bytes, is_estimate_saved, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1, 0, ?, ?)
          ON CONFLICT (tenant_id, vpn_server_id, device_id, period_bucket)
          WHERE vpn_server_id IS NOT NULL
          DO UPDATE SET
            vpn_sessions_count = traffic_metrics.vpn_sessions_count + 1,
            updated_at = EXCLUDED.updated_at`,
          [randomId(), dev.tenantId, session.vpn_server_id, dev.deviceId, periodBucket, true, now],
        );
      });
    }

    sendJson(ctx.res, 200, {
      session_id: session.id,
      ended_at: session.ended_at ?? now,
      end_reason: endReason,
      measured_rx_bytes: rxBytes,
      measured_tx_bytes: txBytes,
      recovery_confirmed: recoveryConfirmed,
    });
  });

  // POST /api/v1/device/connectivity-events
  router.post('/api/v1/device/connectivity-events', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const previousState = requireString(ctx.body, 'previous_state', 'previous_state');
    const newState = requireString(ctx.body, 'new_state', 'new_state');
    const reasonCode = requireString(ctx.body, 'reason_code', 'reason_code');
    const directOk = optionalBoolean(ctx.body, 'direct_ok') ?? true;
    const vpnActive = optionalBoolean(ctx.body, 'vpn_active') ?? false;
    const now = nowIso();

    const eventId = randomId();
    await app.db.execute(
      `INSERT INTO connectivity_events (
        id, device_id, tenant_id, previous_state, new_state, reason_code,
        direct_ok, vpn_active, details_json, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventId,
        dev.deviceId,
        dev.tenantId,
        previousState,
        newState,
        reasonCode,
        directOk,
        vpnActive,
        JSON.stringify(ctx.body.details ?? {}),
        now,
      ],
    );

    if (ctx.body.diagnostic && typeof ctx.body.diagnostic === 'object') {
      const diag = ctx.body.diagnostic as Record<string, unknown>;
      await app.db.execute(
        `INSERT INTO network_diagnostics (
          id, device_id, tenant_id, network_type, dns_ok, internet_ok, tv_endpoint_ok,
          direct_latency_ms, vpn_latency_ms, diagnosis_code, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomId(),
          dev.deviceId,
          dev.tenantId,
          optionalString(diag, 'network_type') ?? 'WIFI',
          optionalBoolean(diag, 'dns_ok') ?? false,
          optionalBoolean(diag, 'internet_ok') ?? false,
          optionalBoolean(diag, 'tv_endpoint_ok') ?? false,
          optionalInt(diag, 'direct_latency_ms'),
          optionalInt(diag, 'vpn_latency_ms'),
          optionalString(diag, 'diagnosis_code') ?? reasonCode,
          now,
        ],
      );
    }

    // [v4.4.0] Alerta proativo: 3+ falhas de rede/VPN/operadora em 2 horas
    const failureStates = new Set([
      'VPN_FAILED',
      'ROUTE_FAILURE_SUSPECTED',
      'DNS_FAILURE',
      'DIRECT_DEGRADED',
      'NETWORK_OFFLINE',
    ]);
    if (
      failureStates.has(newState.toUpperCase()) ||
      reasonCode.toUpperCase() === 'NO_AUTHORIZED_ENDPOINTS'
    ) {
      try {
        const twoHoursAgoIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        const cntRow = await app.db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM connectivity_events
           WHERE tenant_id = ? AND device_id = ? AND occurred_at >= ?
             AND (
               new_state IN ('VPN_FAILED', 'ROUTE_FAILURE_SUSPECTED', 'DNS_FAILURE', 'DIRECT_DEGRADED', 'NETWORK_OFFLINE')
               OR reason_code = 'NO_AUTHORIZED_ENDPOINTS'
             )`,
          [dev.tenantId, dev.deviceId, twoHoursAgoIso],
        );
        const failCount = asNumber(cntRow?.cnt, 0);
        if (failCount >= 3) {
          await upsertGroupedAlert(app.db, {
            tenantId: dev.tenantId,
            deviceId: dev.deviceId,
            severity: failCount >= 6 || newState.toUpperCase() === 'VPN_FAILED' ? 'CRITICAL' : 'WARNING',
            category: 'DEVICE_CONNECTIVITY_INSTABILITY',
            fingerprint: `conn_instability:${dev.deviceId}`,
            title: `Instabilidade de rede na TV Box (${failCount} falhas em 2h)`,
            message: `Último evento: ${previousState} -> ${newState} (${reasonCode}). Abra o Raio-X ou ative o Modo Turbo.`,
            webhookUrl: app.config.alertWebhookUrl,
          });
        }
      } catch {
        // Melhor esforço: não quebra o registro do evento
      }
    } else if (newState.toUpperCase() === 'DIRECT_OK' || newState.toUpperCase() === 'VPN_ACTIVE') {
      try {
        const twoHoursAgoIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        const cntRow = await app.db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM connectivity_events
           WHERE tenant_id = ? AND device_id = ? AND occurred_at >= ?
             AND (
               new_state IN ('VPN_FAILED', 'ROUTE_FAILURE_SUSPECTED', 'DNS_FAILURE', 'DIRECT_DEGRADED', 'NETWORK_OFFLINE')
               OR reason_code = 'NO_AUTHORIZED_ENDPOINTS'
             )`,
          [dev.tenantId, dev.deviceId, twoHoursAgoIso],
        );
        if (asNumber(cntRow?.cnt, 0) === 0) {
          await app.db.execute(
            `UPDATE alerts SET status = 'RESOLVED', last_seen_at = ?
             WHERE tenant_id = ? AND device_id = ? AND category = 'DEVICE_CONNECTIVITY_INSTABILITY' AND status != 'RESOLVED'`,
            [now, dev.tenantId, dev.deviceId],
          );
        }
      } catch {
        // Melhor esforço
      }
    }

    sendJson(ctx.res, 201, { id: eventId, previous_state: previousState, new_state: newState, occurred_at: now });
  });

  // POST /api/v1/device/commands/:id/ack (anti-replay + expiração + verificação HMAC)
  router.post('/api/v1/device/commands/:id/ack', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const commandId = ctx.params.id!;
    const providedNonce = requireString(ctx.body, 'nonce', 'nonce');
    const providedSignature = optionalString(ctx.body, 'signature');
    const ackStatus = (optionalString(ctx.body, 'status') ?? 'EXECUTED').toUpperCase();

    if (!['EXECUTED', 'REJECTED', 'FAILED'].includes(ackStatus)) {
      throw new BadRequestError('status do ack deve ser EXECUTED, REJECTED ou FAILED.');
    }

    const cmd = await app.db.queryOne<{
      id: string;
      tenant_id: string;
      device_id: string;
      command_type: string;
      payload_json: string;
      nonce: string;
      signature: string;
      status: string;
      expires_at: string | Date;
    }>(
      'SELECT * FROM remote_commands WHERE id = ? AND device_id = ? AND tenant_id = ?',
      [commandId, dev.deviceId, dev.tenantId],
    );

    if (!cmd) {
      throw new NotFoundError('Comando remoto não encontrado para este dispositivo.');
    }

    // Anti-replay: comando já finalizado não pode ser confirmado novamente!
    if (['EXECUTED', 'REJECTED', 'FAILED', 'EXPIRED'].includes(cmd.status)) {
      await recordSecurityEvent(app.db, {
        tenantId: dev.tenantId,
        deviceId: dev.deviceId,
        eventType: 'REMOTE_COMMAND_REPLAY_DETECTED',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { command_id: cmd.id, current_status: cmd.status, nonce: providedNonce },
      });
      throw new ConflictError(
        'Comando remoto já processado ou expirado (proteção anti-replay ativada).',
        'COMMAND_REPLAY_REJECTED',
      );
    }

    if (cmd.nonce !== providedNonce) {
      await recordSecurityEvent(app.db, {
        tenantId: dev.tenantId,
        deviceId: dev.deviceId,
        eventType: 'REMOTE_COMMAND_INVALID_NONCE',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { command_id: cmd.id },
      });
      throw new ForbiddenError('Nonce do comando remoto não corresponde.', 'INVALID_COMMAND_NONCE');
    }

    const cmdExpiresIso = toIsoStringSafe(cmd.expires_at);
    const cmdSignInput = {
      id: cmd.id,
      tenant_id: cmd.tenant_id,
      device_id: cmd.device_id,
      command_type: cmd.command_type,
      payload_json: cmd.payload_json,
      nonce: cmd.nonce,
      expires_at: cmdExpiresIso,
    };
    const expectedDerivedSig = signRemoteCommand(
      cmdSignInput,
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, dev.deviceId),
    );
    const expectedLegacySig = signRemoteCommand(cmdSignInput, app.config.commandHmacSecret);
    const matchedExpectedSig = timingSafeEqualHex(cmd.signature, expectedDerivedSig)
      ? expectedDerivedSig
      : timingSafeEqualHex(cmd.signature, expectedLegacySig)
        ? expectedLegacySig
        : null;
    if (
      !matchedExpectedSig ||
      (providedSignature && !timingSafeEqualHex(providedSignature, matchedExpectedSig))
    ) {
      logStructured('ERROR', 'REMOTE_COMMAND_INVALID_SIGNATURE', {
        tenant_id: dev.tenantId,
        device_id: dev.deviceId,
        command_id: cmd.id,
        ip: ctx.ip,
      });
      await recordSecurityEvent(app.db, {
        tenantId: dev.tenantId,
        deviceId: dev.deviceId,
        eventType: 'REMOTE_COMMAND_INVALID_SIGNATURE',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { command_id: cmd.id },
      });
      throw new ForbiddenError('Assinatura criptográfica do comando inválida.', 'INVALID_COMMAND_SIGNATURE');
    }

    // Valida expiração
    const now = nowIso();
    if (toEpochMsSafe(cmdExpiresIso, 0) <= Date.now()) {
      await app.db.execute(`UPDATE remote_commands SET status = 'EXPIRED' WHERE id = ?`, [cmd.id]);
      throw new UnprocessableError(
        'Comando remoto expirado. Não é permitido executar após expires_at.',
        'COMMAND_EXPIRED',
      );
    }

    await app.db.execute(
      `UPDATE remote_commands SET status = ?, result_json = ?, executed_at = ? WHERE id = ?`,
      [ackStatus, JSON.stringify(ctx.body.result ?? {}), now, cmd.id],
    );

    sendJson(ctx.res, 200, {
      id: cmd.id,
      status: ackStatus,
      executed_at: now,
    });
  });

  // ===========================================================================
  // [v5.0.0] PROVISIONAMENTO QR CODE ANDROID ENTERPRISE (Partner & Master)
  // REGRA P0: NUNCA aceitar/logar credenciais Wi-Fi no servidor (mescla 100% client-side)!
  // ===========================================================================
  const FORBIDDEN_WIFI_QUERY_KEYS = [
    'wifi_password',
    'wifi_ssid',
    'wifi_security_type',
    'provisioning_wifi_password',
    'provisioning_wifi_ssid',
    'android.app.extra.provisioning_wifi_password',
    'android.app.extra.provisioning_wifi_ssid',
  ];

  const assertNoWifiCredentialsInQuery = (query: URLSearchParams): void => {
    for (const key of query.keys()) {
      if (FORBIDDEN_WIFI_QUERY_KEYS.includes(key.trim().toLowerCase())) {
        throw new BadRequestError(
          'Credenciais de Wi-Fi nunca devem ser enviadas ao servidor. Elas devem ser inseridas localmente no navegador.',
          'WIFI_CREDENTIALS_FORBIDDEN_ON_SERVER',
        );
      }
    }
  };

  const buildProvisioningQrResponse = (opts: {
    tenantSlug: string | null;
    activationCode: string | null;
  }) => {
    const componentName = 'com.newlauncher.tv/.NewLauncherDeviceAdminReceiver';
    const apkDownloadUrl =
      app.config.launcherApkDownloadUrl ??
      'https://media.nossacidade.site/releases/newlauncher-tv-v5.1.0-release.apk';
    const certSha256Hex = app.config.launcherSigningCertSha256
      .trim()
      .replace(/[:\-\s]/g, '')
      .toLowerCase();
    const signatureChecksumB64Url = Buffer.from(certSha256Hex, 'hex').toString('base64url');
    const serverUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');

    const adminExtras: Record<string, string> = {
      server_url: serverUrl,
    };
    if (opts.tenantSlug) {
      adminExtras.tenant_slug = opts.tenantSlug;
    }
    if (opts.activationCode) {
      adminExtras.activation_code = opts.activationCode;
    }

    return {
      apk_version: '5.1.0',
      apk_download_url: apkDownloadUrl,
      component_name: componentName,
      cert_sha256_hex: certSha256Hex,
      signature_checksum_b64url: signatureChecksumB64Url,
      qr_payload: {
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': componentName,
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': apkDownloadUrl,
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': signatureChecksumB64Url,
        'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
        'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
        'android.app.extra.PROVISIONING_LOCALE': 'pt_BR',
        'android.app.extra.PROVISIONING_TIME_ZONE': 'America/Sao_Paulo',
        'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': adminExtras,
      },
    };
  };

  router.get('/api/v1/partner/provisioning-qr', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    assertNoWifiCredentialsInQuery(ctx.query);

    const tenantRow = await app.db.queryOne<{ slug: string }>(
      'SELECT slug FROM tenants WHERE id = ?',
      [partner.tenantId],
    );

    const customerId = ctx.query.get('customer_id')?.trim() || null;
    let activationCode: string | null = null;
    if (customerId) {
      const customerRow = await findTenantResourceOr404<Record<string, unknown>>(
        app.db,
        'customers',
        customerId,
        partner,
        ctx.ip,
        'Cliente não encontrado.',
      );
      activationCode = await ensureCustomerQuickInstallCode(
        app.db,
        partner.tenantId,
        customerId,
        customerRow.quick_install_code,
      );
    }

    sendJson(
      ctx.res,
      200,
      buildProvisioningQrResponse({
        tenantSlug: tenantRow?.slug ?? null,
        activationCode,
      }),
    );
  });

  router.get('/api/v1/master/provisioning-qr', async (ctx) => {
    const master = await requireMaster(app, ctx);
    assertNoWifiCredentialsInQuery(ctx.query);

    let tenantId = ctx.query.get('tenant_id')?.trim() || null;
    const customerId = ctx.query.get('customer_id')?.trim() || null;
    let activationCode: string | null = null;

    if (customerId) {
      const customerRow = await app.db.queryOne<{
        id: string;
        tenant_id: string;
        quick_install_code: string | null;
      }>('SELECT id, tenant_id, quick_install_code FROM customers WHERE id = ?', [customerId]);
      if (!customerRow || (tenantId && customerRow.tenant_id !== tenantId)) {
        throw new NotFoundError('Cliente não encontrado.');
      }
      tenantId = customerRow.tenant_id;
      activationCode = await ensureCustomerQuickInstallCode(
        app.db,
        customerRow.tenant_id,
        customerRow.id,
        customerRow.quick_install_code,
      );
    }

    let tenantSlug: string | null = null;
    if (tenantId) {
      const tenantRow = await app.db.queryOne<{ slug: string }>(
        'SELECT slug FROM tenants WHERE id = ?',
        [tenantId],
      );
      if (!tenantRow) {
        throw new NotFoundError('Revendedor não encontrado.');
      }
      tenantSlug = tenantRow.slug;
    }

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'MASTER_GENERATE_PROVISIONING_QR',
      entityType: 'provisioning_qr',
      entityId: customerId ?? tenantId ?? 'global',
      justification: String(
        ctx.headers['x-audit-justification'] ??
          'Geração de QR Code de provisionamento Android Enterprise v5.0.0',
      ),
      ipAddress: ctx.ip,
      after: { tenant_slug: tenantSlug, has_activation_code: Boolean(activationCode) },
    });

    sendJson(
      ctx.res,
      200,
      buildProvisioningQrResponse({
        tenantSlug,
        activationCode,
      }),
    );
  });
}
