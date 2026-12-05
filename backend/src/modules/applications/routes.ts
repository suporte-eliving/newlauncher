import { asBool, nowIso, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import { analyzeApkBuffer, parseApkBinary } from '../../shared/apk-analyzer.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError, UnprocessableError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalInt,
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
  consumeQuotaCategoriesInTx,
  getPartnerQuotaSummary,
  type QuotaConsumptionResult,
} from '../commercial/monetization.js';
import {
  extractDiagnosticEndpointsFromTechnicalProfile,
  parseDiagnosticEndpointsInput,
  testSingleDiagnosticEndpoint,
} from '../vpn/isp-intelligence.js';
import {
  checkVpnPackageBlocked,
  enforceVpnPackageAllowed,
  revokeDeviceVpnAccess,
  syncApplicationVpnPolicies,
  upsertSignedVpnPolicy,
} from '../vpn/policy.js';

function extractUploadedApkBuffer(
  ctxFiles: Array<{ fieldName: string; filename: string; mimeType: string; buffer: Buffer }>,
  body: Record<string, unknown>,
): { buffer: Buffer; filename: string } {
  if (ctxFiles.length > 0 && ctxFiles[0]!.buffer.length > 0) {
    return { buffer: ctxFiles[0]!.buffer, filename: ctxFiles[0]!.filename };
  }
  const b64 = optionalString(body, 'file_base64') ?? optionalString(body, 'apk_base64');
  if (b64) {
    const clean = b64.includes(',') ? b64.split(',')[1]! : b64;
    const buffer = Buffer.from(clean, 'base64');
    if (buffer.length > 0) {
      return {
        buffer,
        filename: optionalString(body, 'filename') ?? 'upload.apk',
      };
    }
  }
  throw new BadRequestError(
    'Arquivo APK não enviado. Envie via multipart/form-data (campo file) ou JSON (file_base64).',
    'APK_FILE_REQUIRED',
  );
}

function formatVersionForApi(
  app: AppContext,
  packageName: string,
  v: Record<string, unknown>,
): Record<string, unknown> {
  const signed = app.storage.createSignedToken(
    String(v.storage_path),
    `${packageName}-${String(v.version_name)}.apk`,
    'application/vnd.android.package-archive',
    app.config.fileTokenTtlSeconds,
  );
  const riskReport = parseJsonSafe<Record<string, unknown>>(v.risk_report_json, {});
  const riskLevel = String(riskReport.risk_level ?? 'LOW');
  const riskFlags = Array.isArray(riskReport.risk_flags) ? riskReport.risk_flags : [];
  return {
    ...v,
    supported_abis: parseJsonSafe<string[]>(v.supported_abis_json, []),
    permissions: parseJsonSafe<string[]>(v.permissions_json, []),
    risk_report: riskReport,
    risk_level: riskLevel,
    risk: { level: riskLevel, flags: riskFlags },
    signed_download_url: signed.url,
    download_url: signed.url,
    signed_download_expires_at: signed.expiresAt,
  };
}

async function autoLinkDefaultTvAppIfUnset(
  tx: DbExecutor,
  tenantId: string,
  packageName: string,
  now: string,
): Promise<boolean> {
  const res = await tx.execute(
    `UPDATE launcher_profiles
     SET tv_app_package = ?, updated_at = ?
     WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
       AND (tv_app_package IS NULL OR TRIM(tv_app_package) = '' OR LOWER(TRIM(tv_app_package)) = 'com.global.unitviptv')`,
    [packageName, now, tenantId, true],
  );
  return res.changes > 0;
}

export function registerApplicationRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/partner/applications
  router.get('/api/v1/partner/applications', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const apps = await app.db.query<Record<string, unknown>>(
      `SELECT * FROM applications
       WHERE (tenant_id = ? OR tenant_id IS NULL) AND status != 'ARCHIVED'
       ORDER BY created_at DESC`,
      [partner.tenantId],
    );

    const enriched = [];
    for (const a of apps) {
      const versions = await app.db.query<Record<string, unknown>>(
        `SELECT * FROM application_versions WHERE application_id = ? ORDER BY version_code DESC`,
        [String(a.id)],
      );
      enriched.push({
        ...a,
        is_commercial: asBool(a.is_commercial),
        requires_extra_license: asBool(a.requires_extra_license),
        default_vpn_eligible: asBool(a.default_vpn_eligible),
        diagnostic_endpoints: extractDiagnosticEndpointsFromTechnicalProfile(a.technical_profile_json),
        versions: versions.map((v) => formatVersionForApi(app, String(a.package_name), v)),
      });
    }

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  // POST /api/v1/partner/applications/test-endpoint (teste SSRF-safe de URL de diagnóstico)
  router.post('/api/v1/partner/applications/test-endpoint', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    app.rateLimiter.check(`partner_test_endpoint:${partner.id}`, 60, 60_000);
    const endpoint = requireString(ctx.body, 'endpoint', 'endpoint');
    const result = await testSingleDiagnosticEndpoint(endpoint);
    sendJson(ctx.res, 200, result);
  });

  // POST /api/v1/partner/applications (restrito a reseller_owner)
  router.post('/api/v1/partner/applications', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const name = requireString(ctx.body, 'name', 'nome do aplicativo');
    const packageName = requireString(ctx.body, 'package_name', 'package_name');
    const category = (optionalString(ctx.body, 'category') ?? 'COMMERCIAL_TV').toUpperCase();
    const isCommercial = optionalBoolean(ctx.body, 'is_commercial') ?? true;
    const requiresExtraLicense = optionalBoolean(ctx.body, 'requires_extra_license') ?? false;
    const defaultVpnEligible = optionalBoolean(ctx.body, 'default_vpn_eligible') ?? false;
    const iconAssetId = optionalString(ctx.body, 'icon_asset_id');

    if (!['COMMERCIAL_TV', 'LAUNCHER', 'UTILITY'].includes(category)) {
      throw new BadRequestError('category deve ser COMMERCIAL_TV, LAUNCHER ou UTILITY.');
    }

    // [B-10] Valida icon_asset_id contra acesso cross-tenant
    if (iconAssetId) {
      await findTenantResourceOr404(
        app.db,
        'branding_assets',
        iconAssetId,
        partner,
        ctx.ip,
        'Asset de ícone não encontrado.',
      );
    }

    // Regra absoluta Smart VPN: se marcar default_vpn_eligible = true, valida pacote protegido!
    if (defaultVpnEligible) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName,
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        contextAction: 'CREATE_APPLICATION_VPN_ELIGIBLE',
      });
    }

    const baseTechProfile =
      ctx.body.technical_profile &&
      typeof ctx.body.technical_profile === 'object' &&
      !Array.isArray(ctx.body.technical_profile)
        ? { ...(ctx.body.technical_profile as Record<string, unknown>) }
        : {};
    const diagnosticEndpoints = parseDiagnosticEndpointsInput(
      ctx.body.diagnostic_endpoints !== undefined
        ? ctx.body.diagnostic_endpoints
        : baseTechProfile.diagnostic_endpoints,
    );
    const mergedTechProfile = {
      ...baseTechProfile,
      diagnostic_endpoints: diagnosticEndpoints,
    };

    const id = randomId();
    const now = nowIso();
    await app.db.execute(
      `INSERT INTO applications (
        id, tenant_id, name, package_name, category, is_commercial,
        requires_extra_license, default_vpn_eligible, technical_profile_json,
        icon_asset_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      [
        id,
        partner.tenantId,
        name,
        packageName,
        category,
        isCommercial,
        requiresExtraLicense,
        defaultVpnEligible,
        JSON.stringify(mergedTechProfile),
        iconAssetId,
        now,
        now,
      ],
    );

    const created = await app.db.queryOne('SELECT * FROM applications WHERE id = ?', [id]);
    sendJson(ctx.res, 201, {
      ...created,
      is_commercial: isCommercial,
      requires_extra_license: requiresExtraLicense,
      default_vpn_eligible: defaultVpnEligible,
      diagnostic_endpoints: diagnosticEndpoints,
      versions: [],
    });
  });

  // PATCH /api/v1/partner/applications/:id (atualiza metadados/diagnostic_endpoints e re-assina políticas VPN ativas)
  router.patch('/api/v1/partner/applications/:id', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const appId = ctx.params.id!;
    const existingApp = await findTenantResourceOr404<{
      id: string;
      tenant_id: string;
      name: string;
      package_name: string;
      category: string;
      is_commercial: unknown;
      requires_extra_license: unknown;
      default_vpn_eligible: unknown;
      technical_profile_json: string;
      status: string;
    }>(app.db, 'applications', appId, partner, ctx.ip, 'Aplicativo não encontrado.');

    const nextName = optionalString(ctx.body, 'name') ?? existingApp.name;
    const reqDefaultVpn = optionalBoolean(ctx.body, 'default_vpn_eligible');
    const nextDefaultVpn = reqDefaultVpn !== null ? reqDefaultVpn : asBool(existingApp.default_vpn_eligible);
    const reqIsCommercial = optionalBoolean(ctx.body, 'is_commercial');
    const nextIsCommercial = reqIsCommercial !== null ? reqIsCommercial : asBool(existingApp.is_commercial);
    const reqExtraLic = optionalBoolean(ctx.body, 'requires_extra_license');
    const nextExtraLic = reqExtraLic !== null ? reqExtraLic : asBool(existingApp.requires_extra_license);
    const reqStatus = optionalString(ctx.body, 'status');
    const nextStatus = reqStatus ? reqStatus.toUpperCase() : existingApp.status;

    if (!['ACTIVE', 'DISABLED', 'ARCHIVED'].includes(nextStatus)) {
      throw new BadRequestError('status deve ser ACTIVE, DISABLED ou ARCHIVED.');
    }

    if (nextDefaultVpn) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: existingApp.package_name,
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        contextAction: 'UPDATE_APPLICATION_VPN_ELIGIBLE',
      });
    }

    const existingTechProfile = parseJsonSafe<Record<string, unknown>>(
      existingApp.technical_profile_json,
      {},
    );
    const incomingTechProfile =
      ctx.body.technical_profile &&
      typeof ctx.body.technical_profile === 'object' &&
      !Array.isArray(ctx.body.technical_profile)
        ? (ctx.body.technical_profile as Record<string, unknown>)
        : {};

    const hasDiagnosticEndpointsInput =
      Object.prototype.hasOwnProperty.call(ctx.body, 'diagnostic_endpoints') ||
      Object.prototype.hasOwnProperty.call(incomingTechProfile, 'diagnostic_endpoints');

    const diagnosticEndpoints = hasDiagnosticEndpointsInput
      ? parseDiagnosticEndpointsInput(
          Object.prototype.hasOwnProperty.call(ctx.body, 'diagnostic_endpoints')
            ? ctx.body.diagnostic_endpoints
            : incomingTechProfile.diagnostic_endpoints,
        )
      : extractDiagnosticEndpointsFromTechnicalProfile(existingApp.technical_profile_json);

    const mergedTechProfile = {
      ...existingTechProfile,
      ...incomingTechProfile,
      diagnostic_endpoints: diagnosticEndpoints,
    };

    const now = nowIso();
    const { updatedApp, syncedPoliciesCount } = await app.db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE applications
         SET name = ?, is_commercial = ?, requires_extra_license = ?, default_vpn_eligible = ?,
             technical_profile_json = ?, status = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [
          nextName,
          nextIsCommercial,
          nextExtraLic,
          nextDefaultVpn,
          JSON.stringify(mergedTechProfile),
          nextStatus,
          now,
          existingApp.id,
          partner.tenantId,
        ],
      );

      const latestVer = await tx.queryOne<{ cert_sha256: string | null }>(
        `SELECT cert_sha256
         FROM application_versions
         WHERE application_id = ? AND status = 'ACTIVE'
         ORDER BY version_code DESC, created_at DESC
         LIMIT 1`,
        [existingApp.id],
      );

      const syncResult = await syncApplicationVpnPolicies(app, tx, {
        tenantId: partner.tenantId,
        applicationId: existingApp.id,
        packageName: existingApp.package_name,
        diagnosticEndpoints,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        latestCertSha256: latestVer?.cert_sha256 ?? null,
        defaultVpnEligible: nextDefaultVpn,
        provisionMissingDevices: nextDefaultVpn && nextStatus === 'ACTIVE',
      });

      const refreshed = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM applications WHERE id = ? AND tenant_id = ?',
        [existingApp.id, partner.tenantId],
      );

      return {
        updatedApp: refreshed,
        syncedPoliciesCount: syncResult.syncedCount,
      };
    });

    sendJson(ctx.res, 200, {
      ...(updatedApp ?? {}),
      is_commercial: asBool(updatedApp?.is_commercial ?? nextIsCommercial),
      requires_extra_license: asBool(updatedApp?.requires_extra_license ?? nextExtraLic),
      default_vpn_eligible: asBool(updatedApp?.default_vpn_eligible ?? nextDefaultVpn),
      diagnostic_endpoints: diagnosticEndpoints,
      synced_policies_count: syncedPoliciesCount,
    });
  });

  // POST /api/v1/partner/applications/:id/versions (Upload REAL de APK + análise ZIP + URL temporária assinada)
  router.post('/api/v1/partner/applications/:id/versions', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const appId = ctx.params.id!;
    const appRow = await findTenantResourceOr404<{
      id: string;
      name: string;
      package_name: string;
      category: string;
      default_vpn_eligible: unknown;
      technical_profile_json: string;
      status: string;
    }>(app.db, 'applications', appId, partner, ctx.ip, 'Aplicativo não encontrado.');

    const { buffer, filename } = extractUploadedApkBuffer(ctx.files, ctx.body);
    const analysis = analyzeApkBuffer(buffer);

    if (!analysis.validZip || !analysis.hasAndroidManifest) {
      throw new UnprocessableError(
        'Arquivo enviado não é um APK Android válido (ZIP corrompido ou AndroidManifest.xml ausente).',
        'INVALID_APK_ARCHIVE',
        { risk_flags: analysis.riskFlags },
      );
    }

    const requestVpnFlag = optionalBoolean(ctx.body, 'enable_vpn_policy') ?? false;
    if (requestVpnFlag) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: appRow.package_name,
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        contextAction: 'UPLOAD_APK_VERSION_VPN_ENABLED',
      });
    }

    const versionCode = optionalInt(ctx.body, 'version_code', { min: 0 }) ?? Math.floor(Date.now() / 1000);
    const versionName = optionalString(ctx.body, 'version_name') ?? '1.0.0';
    const minSdk = optionalInt(ctx.body, 'min_sdk', { min: 1 }) ?? 21;
    const channel = (optionalString(ctx.body, 'channel') ?? 'PRODUCTION').toUpperCase();
    const rolloutPercent = Math.min(
      100,
      Math.max(0, optionalInt(ctx.body, 'rollout_percent', { min: 0, max: 100 }) ?? 100),
    );

    if (!['TEST', 'PRODUCTION'].includes(channel)) {
      throw new BadRequestError('channel deve ser TEST ou PRODUCTION.');
    }

    const stored = await app.storage.saveFileAsync(
      'apks',
      partner.tenantId,
      filename,
      buffer,
      'application/vnd.android.package-archive',
    );

    const versionId = randomId();
    const now = nowIso();
    const riskReport = {
      risk_level: analysis.riskLevel,
      risk_flags: analysis.riskFlags,
      has_android_manifest: analysis.hasAndroidManifest,
      has_signature: analysis.hasV1Signature,
      signature_entries: analysis.signatureEntryNames,
      has_dex: analysis.hasDex,
      zip_entries_count: analysis.entryCount,
    };

    const quotaConsumption = await app.db.transaction(async (tx) => {
      const consumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        appChanged: true,
        notes: `Publicação de nova versão APK (${appRow.package_name} v${versionName})`,
        metadata: {
          application_id: appRow.id,
          package_name: appRow.package_name,
          version_id: versionId,
          version_name: versionName,
        },
      });

      await tx.execute(
        `INSERT INTO application_versions (
          id, application_id, version_code, version_name, cert_sha256, file_sha256,
          size_bytes, min_sdk, supported_abis_json, permissions_json, channel,
          rollout_percent, storage_path, risk_report_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
        [
          versionId,
          appRow.id,
          versionCode,
          versionName,
          analysis.certSha256,
          analysis.fileSha256,
          analysis.sizeBytes,
          minSdk,
          JSON.stringify(analysis.supportedAbis),
          JSON.stringify(analysis.detectedPermissions),
          channel,
          rolloutPercent,
          stored.storagePath,
          JSON.stringify(riskReport),
          now,
        ],
      );

      // [v4.1] Auto-vincula o app de TV ao launcher padrão (custo 0 de cota!) quando ainda estiver vazio ou no padrão UniTV
      if (String(appRow.category ?? '').toUpperCase() === 'COMMERCIAL_TV') {
        await autoLinkDefaultTvAppIfUnset(tx, partner.tenantId, appRow.package_name, now);
      }

      // [v4.3.1] Sincroniza/provisiona vpn_app_policies com o cert_sha256 X.509 real desta versão
      const effectiveVpnEligible = asBool(appRow.default_vpn_eligible) || requestVpnFlag;
      const appDiagnosticEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
        appRow.technical_profile_json,
      );
      await syncApplicationVpnPolicies(app, tx, {
        tenantId: partner.tenantId,
        applicationId: appRow.id,
        packageName: appRow.package_name,
        diagnosticEndpoints: appDiagnosticEndpoints,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        latestCertSha256: analysis.certSha256,
        defaultVpnEligible: effectiveVpnEligible,
        provisionMissingDevices: effectiveVpnEligible && appRow.status === 'ACTIVE',
      });

      return consumption;
    });

    const signedDownload = app.storage.createSignedToken(
      stored.storagePath,
      stored.safeFilename,
      'application/vnd.android.package-archive',
      app.config.fileTokenTtlSeconds,
    );
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);

    sendJson(ctx.res, 201, {
      id: versionId,
      application_id: appRow.id,
      package_name: appRow.package_name,
      version_code: versionCode,
      version_name: versionName,
      cert_sha256: analysis.certSha256,
      file_sha256: analysis.fileSha256,
      size_bytes: analysis.sizeBytes,
      min_sdk: minSdk,
      supported_abis: analysis.supportedAbis,
      permissions: analysis.detectedPermissions,
      channel,
      rollout_percent: rolloutPercent,
      risk_report: riskReport,
      risk_level: analysis.riskLevel,
      risk: { level: analysis.riskLevel, flags: analysis.riskFlags },
      signed_download_url: signedDownload.url,
      download_url: signedDownload.url,
      signed_download_expires_at: signedDownload.expiresAt,
      quota_consumption: quotaConsumption,
      quotas,
      created_at: now,
    });
  });

  // POST /api/v1/partner/devices/:id/replace-tv-app
  // [B-11] vpn_authorized default é FALSE (nunca ?? true) — autorização VPN exige ação explícita!
  router.post('/api/v1/partner/devices/:id/replace-tv-app', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const deviceId = ctx.params.id!;
    const newApplicationId = requireString(ctx.body, 'application_id', 'application_id');
    const newVersionId = optionalString(ctx.body, 'application_version_id');
    const authorizeVpn = optionalBoolean(ctx.body, 'vpn_authorized') ?? false;

    await findTenantResourceOr404(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const newApp = await app.db.queryOne<{
      id: string;
      name: string;
      package_name: string;
      technical_profile_json: string;
    }>(
      'SELECT id, name, package_name, technical_profile_json FROM applications WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)',
      [newApplicationId, partner.tenantId],
    );
    if (!newApp) {
      throw new NotFoundError('Novo aplicativo de TV não encontrado.');
    }

    if (authorizeVpn) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: newApp.package_name,
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        deviceId,
        ipAddress: ctx.ip,
        contextAction: 'REPLACE_TV_APP_VPN',
      });
    }

    const versionRow = newVersionId
      ? await app.db.queryOne<{ id: string; version_name: string; cert_sha256: string }>(
          'SELECT id, version_name, cert_sha256 FROM application_versions WHERE id = ? AND application_id = ?',
          [newVersionId, newApp.id],
        )
      : await app.db.queryOne<{ id: string; version_name: string; cert_sha256: string }>(
          `SELECT id, version_name, cert_sha256 FROM application_versions
           WHERE application_id = ? AND status = 'ACTIVE'
           ORDER BY version_code DESC LIMIT 1`,
          [newApp.id],
        );

    const result = await app.db.transaction(async (tx) => {
      const now = nowIso();

      const quotaConsumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        appChanged: true,
        notes: `Troca do app principal de TV no dispositivo ${deviceId} para ${newApp.package_name}`,
        metadata: {
          device_id: deviceId,
          application_id: newApp.id,
          package_name: newApp.package_name,
        },
      });

      const vpnInvalidated = await revokeDeviceVpnAccess(
        tx,
        partner.tenantId,
        deviceId,
        'TV_APP_REPLACED',
      );

      await tx.execute(
        `UPDATE application_assignments
         SET status = 'REPLACED', updated_at = ?
         WHERE tenant_id = ? AND device_id = ? AND role = 'PRIMARY_TV' AND status IN ('ASSIGNED', 'INSTALLED')`,
        [now, partner.tenantId, deviceId],
      );

      const assignmentId = randomId();
      await tx.execute(
        `INSERT INTO application_assignments (
          id, tenant_id, device_id, application_id, application_version_id, role, status, assigned_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'PRIMARY_TV', 'ASSIGNED', ?, ?)`,
        [assignmentId, partner.tenantId, deviceId, newApp.id, versionRow?.id ?? null, now, now],
      );

      await tx.execute(
        `UPDATE devices SET tv_app_package = ?, tv_app_version = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
        [newApp.package_name, versionRow?.version_name ?? null, now, deviceId, partner.tenantId],
      );

      const activeLic = await tx.queryOne<{ id: string }>(
        `SELECT id FROM licenses WHERE tenant_id = ? AND device_id = ? AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1`,
        [partner.tenantId, deviceId],
      );
      if (activeLic) {
        await tx.execute(
          `UPDATE license_entitlements SET status = 'REVOKED', vpn_authorized = ?
           WHERE license_id = ? AND tenant_id = ? AND is_primary_tv = ?`,
          [false, activeLic.id, partner.tenantId, true],
        );
        await tx.execute(
          `INSERT INTO license_entitlements (
            id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
          [randomId(), activeLic.id, partner.tenantId, newApp.id, true, authorizeVpn, now],
        );
      }

      let newPolicy: Record<string, unknown> | null = null;
      if (authorizeVpn) {
        const appDiagnosticEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
          newApp.technical_profile_json,
        );
        newPolicy = await upsertSignedVpnPolicy(app, tx, {
          tenantId: partner.tenantId,
          deviceId,
          applicationId: newApp.id,
          packageName: newApp.package_name,
          certSha256: versionRow?.cert_sha256 ?? 'PENDING_APK_CERT',
          isPrimaryTv: true,
          allowedEndpoints: appDiagnosticEndpoints,
          diagnosticEndpoints: appDiagnosticEndpoints,
          actorUserId: partner.id,
          ipAddress: ctx.ip,
        });
      }

      return { vpnInvalidated, assignmentId, newPolicy, quotaConsumption };
    });

    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      vpn_authorized: authorizeVpn,
      replaced_with: {
        application_id: newApp.id,
        package_name: newApp.package_name,
        version_id: versionRow?.id ?? null,
        version_name: versionRow?.version_name ?? null,
      },
      previous_vpn_invalidated: result.vpnInvalidated,
      new_vpn_policy: result.newPolicy,
      quota_consumption: result.quotaConsumption,
      quotas,
    });
  });

  // GET /api/v1/master/applications ([B-06] inclui versions enriquecidas + download_url + risk_level)
  router.get('/api/v1/master/applications', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<Record<string, unknown>>(
      'SELECT * FROM applications ORDER BY created_at DESC',
    );

    const enriched = [];
    for (const r of rows) {
      const versions = await app.db.query<Record<string, unknown>>(
        'SELECT * FROM application_versions WHERE application_id = ? ORDER BY version_code DESC',
        [String(r.id)],
      );
      enriched.push({
        ...r,
        is_commercial: asBool(r.is_commercial),
        requires_extra_license: asBool(r.requires_extra_license),
        default_vpn_eligible: asBool(r.default_vpn_eligible),
        diagnostic_endpoints: extractDiagnosticEndpointsFromTechnicalProfile(r.technical_profile_json),
        versions: versions.map((v) => formatVersionForApi(app, String(r.package_name), v)),
      });
    }

    sendJson(ctx.res, 200, enriched, { total: enriched.length });
  });

  // [v5.0.0] POST /api/v1/master/applications/test-endpoint (espelho Master SSRF-safe)
  router.post('/api/v1/master/applications/test-endpoint', async (ctx) => {
    const master = await requireMaster(app, ctx);
    app.rateLimiter.check(`master_test_endpoint:${master.id}`, 60, 60_000);
    const endpoint = requireString(ctx.body, 'endpoint', 'endpoint');
    const result = await testSingleDiagnosticEndpoint(endpoint);
    sendJson(ctx.res, 200, result);
  });

  // [v5.0.0] PATCH /api/v1/master/applications/:id (espelho Master com sync de diagnostic_endpoints + auditoria)
  router.patch('/api/v1/master/applications/:id', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const appId = ctx.params.id!;
    const existingApp = await app.db.queryOne<{
      id: string;
      tenant_id: string | null;
      name: string;
      package_name: string;
      category: string;
      is_commercial: unknown;
      requires_extra_license: unknown;
      default_vpn_eligible: unknown;
      technical_profile_json: string;
      status: string;
    }>('SELECT * FROM applications WHERE id = ?', [appId]);
    if (!existingApp) {
      throw new NotFoundError('Aplicativo não encontrado.');
    }

    const nextName = optionalString(ctx.body, 'name') ?? existingApp.name;
    const reqDefaultVpn = optionalBoolean(ctx.body, 'default_vpn_eligible');
    const nextDefaultVpn =
      reqDefaultVpn !== null ? reqDefaultVpn : asBool(existingApp.default_vpn_eligible);
    const reqIsCommercial = optionalBoolean(ctx.body, 'is_commercial');
    const nextIsCommercial =
      reqIsCommercial !== null ? reqIsCommercial : asBool(existingApp.is_commercial);
    const reqExtraLic = optionalBoolean(ctx.body, 'requires_extra_license');
    const nextExtraLic =
      reqExtraLic !== null ? reqExtraLic : asBool(existingApp.requires_extra_license);
    const reqStatus = optionalString(ctx.body, 'status');
    const nextStatus = reqStatus ? reqStatus.toUpperCase() : existingApp.status;

    if (!['ACTIVE', 'DISABLED', 'ARCHIVED'].includes(nextStatus)) {
      throw new BadRequestError('status deve ser ACTIVE, DISABLED ou ARCHIVED.');
    }

    if (nextDefaultVpn) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: existingApp.package_name,
        tenantId: existingApp.tenant_id,
        actorUserId: master.id,
        ipAddress: ctx.ip,
        contextAction: 'MASTER_UPDATE_APPLICATION_VPN_ELIGIBLE',
      });
    }

    const existingTechProfile = parseJsonSafe<Record<string, unknown>>(
      existingApp.technical_profile_json,
      {},
    );
    const incomingTechProfile =
      ctx.body.technical_profile &&
      typeof ctx.body.technical_profile === 'object' &&
      !Array.isArray(ctx.body.technical_profile)
        ? (ctx.body.technical_profile as Record<string, unknown>)
        : {};

    const hasDiagnosticEndpointsInput =
      Object.prototype.hasOwnProperty.call(ctx.body, 'diagnostic_endpoints') ||
      Object.prototype.hasOwnProperty.call(incomingTechProfile, 'diagnostic_endpoints');

    const diagnosticEndpoints = hasDiagnosticEndpointsInput
      ? parseDiagnosticEndpointsInput(
          Object.prototype.hasOwnProperty.call(ctx.body, 'diagnostic_endpoints')
            ? ctx.body.diagnostic_endpoints
            : incomingTechProfile.diagnostic_endpoints,
        )
      : extractDiagnosticEndpointsFromTechnicalProfile(existingApp.technical_profile_json);

    const mergedTechProfile = {
      ...existingTechProfile,
      ...incomingTechProfile,
      diagnostic_endpoints: diagnosticEndpoints,
    };

    const now = nowIso();
    const { updatedApp, syncedPoliciesCount } = await app.db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE applications
         SET name = ?, is_commercial = ?, requires_extra_license = ?, default_vpn_eligible = ?,
             technical_profile_json = ?, status = ?, updated_at = ?
         WHERE id = ?`,
        [
          nextName,
          nextIsCommercial,
          nextExtraLic,
          nextDefaultVpn,
          JSON.stringify(mergedTechProfile),
          nextStatus,
          now,
          existingApp.id,
        ],
      );

      const latestVer = await tx.queryOne<{ cert_sha256: string | null }>(
        `SELECT cert_sha256
         FROM application_versions
         WHERE application_id = ? AND status = 'ACTIVE'
         ORDER BY version_code DESC, created_at DESC
         LIMIT 1`,
        [existingApp.id],
      );

      let syncedCount = 0;
      if (existingApp.tenant_id) {
        const syncRes = await syncApplicationVpnPolicies(app, tx, {
          tenantId: existingApp.tenant_id,
          applicationId: existingApp.id,
          packageName: existingApp.package_name,
          diagnosticEndpoints,
          actorUserId: master.id,
          ipAddress: ctx.ip,
          latestCertSha256: latestVer?.cert_sha256 ?? null,
          defaultVpnEligible: nextDefaultVpn,
          provisionMissingDevices: nextDefaultVpn && nextStatus === 'ACTIVE',
        });
        syncedCount = syncRes.syncedCount;
      } else {
        const affectedTenants = await tx.query<{ tenant_id: string }>(
          `SELECT DISTINCT tenant_id FROM vpn_app_policies WHERE application_id = ?`,
          [existingApp.id],
        );
        for (const t of affectedTenants) {
          const syncRes = await syncApplicationVpnPolicies(app, tx, {
            tenantId: t.tenant_id,
            applicationId: existingApp.id,
            packageName: existingApp.package_name,
            diagnosticEndpoints,
            actorUserId: master.id,
            ipAddress: ctx.ip,
            latestCertSha256: latestVer?.cert_sha256 ?? null,
            defaultVpnEligible: nextDefaultVpn,
            provisionMissingDevices: false,
          });
          syncedCount += syncRes.syncedCount;
        }
      }

      const refreshed = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM applications WHERE id = ?',
        [existingApp.id],
      );

      return { updatedApp: refreshed, syncedPoliciesCount: syncedCount };
    });

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: existingApp.tenant_id,
      action: 'MASTER_UPDATE_APPLICATION',
      entityType: 'application',
      entityId: existingApp.id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            `Atualização de aplicativo ${existingApp.package_name} no Painel Master`,
        ),
      ipAddress: ctx.ip,
      before: {
        name: existingApp.name,
        default_vpn_eligible: asBool(existingApp.default_vpn_eligible),
        status: existingApp.status,
      },
      after: {
        name: nextName,
        default_vpn_eligible: nextDefaultVpn,
        status: nextStatus,
        diagnostic_endpoints: diagnosticEndpoints,
        synced_policies_count: syncedPoliciesCount,
      },
    });

    sendJson(ctx.res, 200, {
      ...(updatedApp ?? {}),
      is_commercial: asBool(updatedApp?.is_commercial ?? nextIsCommercial),
      requires_extra_license: asBool(updatedApp?.requires_extra_license ?? nextExtraLic),
      default_vpn_eligible: asBool(updatedApp?.default_vpn_eligible ?? nextDefaultVpn),
      diagnostic_endpoints: diagnosticEndpoints,
      synced_policies_count: syncedPoliciesCount,
    });
  });

  // POST /api/v1/master/applications (catálogo global master)
  router.post('/api/v1/master/applications', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const name = requireString(ctx.body, 'name', 'nome');
    const packageName = requireString(ctx.body, 'package_name', 'package_name');
    const category = (optionalString(ctx.body, 'category') ?? 'LAUNCHER').toUpperCase();
    const defaultVpnEligible = optionalBoolean(ctx.body, 'default_vpn_eligible') ?? false;

    if (defaultVpnEligible) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName,
        tenantId: null,
        actorUserId: master.id,
        ipAddress: ctx.ip,
        contextAction: 'MASTER_CREATE_APP_VPN_ELIGIBLE',
      });
    }

    const baseTechProfile =
      ctx.body.technical_profile &&
      typeof ctx.body.technical_profile === 'object' &&
      !Array.isArray(ctx.body.technical_profile)
        ? { ...(ctx.body.technical_profile as Record<string, unknown>) }
        : {};
    const diagnosticEndpoints = parseDiagnosticEndpointsInput(
      ctx.body.diagnostic_endpoints !== undefined
        ? ctx.body.diagnostic_endpoints
        : baseTechProfile.diagnostic_endpoints,
    );
    const mergedTechProfile = {
      ...baseTechProfile,
      diagnostic_endpoints: diagnosticEndpoints,
    };

    const id = randomId();
    const now = nowIso();
    await app.db.execute(
      `INSERT INTO applications (
        id, tenant_id, name, package_name, category, is_commercial,
        requires_extra_license, default_vpn_eligible, technical_profile_json,
        icon_asset_id, status, created_at, updated_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, 'ACTIVE', ?, ?)`,
      [
        id,
        name,
        packageName,
        category,
        optionalBoolean(ctx.body, 'is_commercial') ?? (category === 'COMMERCIAL_TV'),
        optionalBoolean(ctx.body, 'requires_extra_license') ?? false,
        defaultVpnEligible,
        JSON.stringify(mergedTechProfile),
        now,
        now,
      ],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      action: 'CREATE_GLOBAL_APPLICATION',
      entityType: 'application',
      entityId: id,
      justification: optionalString(ctx.body, 'justification') ?? 'Inclusão no catálogo global',
      ipAddress: ctx.ip,
      after: { id, name, package_name: packageName, category, diagnostic_endpoints: diagnosticEndpoints },
    });

    sendJson(ctx.res, 201, {
      id,
      tenant_id: null,
      name,
      package_name: packageName,
      category,
      is_commercial: optionalBoolean(ctx.body, 'is_commercial') ?? (category === 'COMMERCIAL_TV'),
      requires_extra_license: optionalBoolean(ctx.body, 'requires_extra_license') ?? false,
      default_vpn_eligible: defaultVpnEligible,
      diagnostic_endpoints: diagnosticEndpoints,
      status: 'ACTIVE',
      versions: [],
      created_at: now,
    });
  });

  // [B-06] POST /api/v1/master/applications/:id/versions (upload real de APK pelo super_admin + auditoria)
  router.post('/api/v1/master/applications/:id/versions', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const appId = ctx.params.id!;
    const appRow = await app.db.queryOne<{
      id: string;
      tenant_id: string | null;
      name: string;
      package_name: string;
    }>('SELECT id, tenant_id, name, package_name FROM applications WHERE id = ?', [appId]);
    if (!appRow) {
      throw new NotFoundError('Aplicativo não encontrado.');
    }

    const { buffer, filename } = extractUploadedApkBuffer(ctx.files, ctx.body);
    const analysis = analyzeApkBuffer(buffer);
    if (!analysis.validZip || !analysis.hasAndroidManifest) {
      throw new UnprocessableError(
        'Arquivo enviado não é um APK Android válido (ZIP corrompido ou AndroidManifest.xml ausente).',
        'INVALID_APK_ARCHIVE',
        { risk_flags: analysis.riskFlags },
      );
    }

    const requestVpnFlag = optionalBoolean(ctx.body, 'enable_vpn_policy') ?? false;
    if (requestVpnFlag) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: appRow.package_name,
        tenantId: appRow.tenant_id,
        actorUserId: master.id,
        ipAddress: ctx.ip,
        contextAction: 'MASTER_UPLOAD_APK_VPN_ENABLED',
      });
    }

    const versionCode = optionalInt(ctx.body, 'version_code', { min: 0 }) ?? Math.floor(Date.now() / 1000);
    const versionName = optionalString(ctx.body, 'version_name') ?? '1.0.0';
    const minSdk = optionalInt(ctx.body, 'min_sdk', { min: 1 }) ?? 21;
    const channel = (optionalString(ctx.body, 'channel') ?? 'PRODUCTION').toUpperCase();
    const rolloutPercent = Math.min(
      100,
      Math.max(0, optionalInt(ctx.body, 'rollout_percent', { min: 0, max: 100 }) ?? 100),
    );

    if (!['TEST', 'PRODUCTION'].includes(channel)) {
      throw new BadRequestError('channel deve ser TEST ou PRODUCTION.');
    }

    const bucketSegment = appRow.tenant_id ?? 'global-master';
    const stored = await app.storage.saveFileAsync(
      'apks',
      bucketSegment,
      filename,
      buffer,
      'application/vnd.android.package-archive',
    );

    const versionId = randomId();
    const now = nowIso();
    const riskReport = {
      risk_level: analysis.riskLevel,
      risk_flags: analysis.riskFlags,
      has_android_manifest: analysis.hasAndroidManifest,
      has_signature: analysis.hasV1Signature,
      signature_entries: analysis.signatureEntryNames,
      has_dex: analysis.hasDex,
      zip_entries_count: analysis.entryCount,
    };

    await app.db.execute(
      `INSERT INTO application_versions (
        id, application_id, version_code, version_name, cert_sha256, file_sha256,
        size_bytes, min_sdk, supported_abis_json, permissions_json, channel,
        rollout_percent, storage_path, risk_report_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [
        versionId,
        appRow.id,
        versionCode,
        versionName,
        analysis.certSha256,
        analysis.fileSha256,
        analysis.sizeBytes,
        minSdk,
        JSON.stringify(analysis.supportedAbis),
        JSON.stringify(analysis.detectedPermissions),
        channel,
        rolloutPercent,
        stored.storagePath,
        JSON.stringify(riskReport),
        now,
      ],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: appRow.tenant_id,
      action: 'MASTER_UPLOAD_APK_VERSION',
      entityType: 'application_version',
      entityId: versionId,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? `Publicação de APK ${appRow.package_name} v${versionName}`),
      ipAddress: ctx.ip,
      after: {
        version_id: versionId,
        package_name: appRow.package_name,
        version_code: versionCode,
        version_name: versionName,
        file_sha256: analysis.fileSha256,
        risk_level: analysis.riskLevel,
      },
    });

    const signedDownload = app.storage.createSignedToken(
      stored.storagePath,
      stored.safeFilename,
      'application/vnd.android.package-archive',
      app.config.fileTokenTtlSeconds,
    );

    sendJson(ctx.res, 201, {
      id: versionId,
      application_id: appRow.id,
      package_name: appRow.package_name,
      version_code: versionCode,
      version_name: versionName,
      cert_sha256: analysis.certSha256,
      file_sha256: analysis.fileSha256,
      size_bytes: analysis.sizeBytes,
      min_sdk: minSdk,
      supported_abis: analysis.supportedAbis,
      permissions: analysis.detectedPermissions,
      channel,
      rollout_percent: rolloutPercent,
      risk_report: riskReport,
      risk_level: analysis.riskLevel,
      risk: { level: analysis.riskLevel, flags: analysis.riskFlags },
      signed_download_url: signedDownload.url,
      download_url: signedDownload.url,
      signed_download_expires_at: signedDownload.expiresAt,
      created_at: now,
    });
  });

  // ===========================================================================
  // [v3.0] UPLOAD DIRETO DE APK EM 1 PASSO (quick-upload — Partner & Master)
  // Extrai automaticamente package_name, version_code, version_name, SHA-256 do .apk
  // ===========================================================================
  const handleQuickUpload = async (
    ctx: Parameters<Parameters<MiniRouter['post']>[1]>[0],
    scope: { isMaster: boolean; tenantId: string | null; actorUserId: string; actorRole: string },
  ) => {
    const { buffer, filename } = extractUploadedApkBuffer(ctx.files, ctx.body);
    const analysis = parseApkBinary(buffer);
    if (!analysis.validZip || !analysis.hasAndroidManifest) {
      throw new UnprocessableError(
        'Arquivo enviado não é um APK Android válido (ZIP corrompido ou AndroidManifest.xml ausente).',
        'INVALID_APK_ARCHIVE',
        { risk_flags: analysis.riskFlags },
      );
    }

    const baseCleanName = filename
      .replace(/\.apk$/i, '')
      .replace(/[_\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const fallbackSlug = filename
      .replace(/\.apk$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 24);

    const extractedPackage =
      optionalString(ctx.body, 'package_name') ??
      analysis.packageName ??
      `com.partner.${fallbackSlug || 'tvapp'}`;

    const displayName = optionalString(ctx.body, 'name') ?? (baseCleanName || extractedPackage);
    const setAsDefaultTvRaw = optionalBoolean(ctx.body, 'set_as_default_tv');
    const setAsDefaultTv = setAsDefaultTvRaw ?? false;
    const changelog = optionalString(ctx.body, 'changelog');
    const category = (optionalString(ctx.body, 'category') ?? 'COMMERCIAL_TV').toUpperCase();
    const effectiveCategory = ['COMMERCIAL_TV', 'LAUNCHER', 'UTILITY'].includes(category)
      ? category
      : 'COMMERCIAL_TV';

    // [v4.3.1] Se vpn_eligible não for enviado explicitamente (undefined ou ''),
    // habilita automaticamente para apps COMMERCIAL_TV cujo pacote NÃO seja protegido.
    const explicitVpnEligible = optionalBoolean(ctx.body, 'vpn_eligible');
    let vpnEligible: boolean;
    if (explicitVpnEligible !== null) {
      vpnEligible = explicitVpnEligible;
    } else if (effectiveCategory === 'COMMERCIAL_TV') {
      const pkgCheck = await checkVpnPackageBlocked(app, app.db, extractedPackage);
      vpnEligible = !pkgCheck.blocked;
    } else {
      vpnEligible = false;
    }

    const hasDiagnosticEndpointsInput = Object.prototype.hasOwnProperty.call(
      ctx.body,
      'diagnostic_endpoints',
    );
    const parsedDiagnosticEndpoints = hasDiagnosticEndpointsInput
      ? parseDiagnosticEndpointsInput(ctx.body.diagnostic_endpoints)
      : [];

    // Regra Absoluta Smart VPN preservada: se pediu vpn_eligible=true em app protegido (Netflix/YouTube/etc), rejeita 422!
    if (vpnEligible) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: extractedPackage,
        tenantId: scope.tenantId,
        actorUserId: scope.actorUserId,
        ipAddress: ctx.ip,
        contextAction: scope.isMaster ? 'MASTER_QUICK_UPLOAD_APK_VPN' : 'PARTNER_QUICK_UPLOAD_APK_VPN',
      });
    }

    const versionCode =
      optionalInt(ctx.body, 'version_code', { min: 0 }) ??
      analysis.versionCode ??
      Math.floor(Date.now() / 1000);
    const versionName =
      optionalString(ctx.body, 'version_name') ?? analysis.versionName ?? '1.0.0';
    const minSdk = optionalInt(ctx.body, 'min_sdk', { min: 1 }) ?? analysis.minSdk ?? 21;
    const channel = (optionalString(ctx.body, 'channel') ?? 'PRODUCTION').toUpperCase();
    const versionId = randomId();

    const bucketSegment = scope.tenantId ?? 'global-master';
    const stored = await app.storage.saveFileAsync(
      'apks',
      bucketSegment,
      filename,
      buffer,
      'application/vnd.android.package-archive',
    );
    const now = nowIso();

    const riskReport = {
      risk_level: analysis.riskLevel,
      risk_flags: analysis.riskFlags,
      has_android_manifest: analysis.hasAndroidManifest,
      has_signature: analysis.hasV1Signature,
      signature_entries: analysis.signatureEntryNames,
      has_dex: analysis.hasDex,
      zip_entries_count: analysis.entryCount,
      changelog,
    };

    const { applicationId, appRow, diagnosticEndpoints, quotaConsumption } = await app.db.transaction(async (tx) => {
      let consumption: QuotaConsumptionResult | null = null;
      if (!scope.isMaster && scope.tenantId) {
        consumption = await consumeQuotaCategoriesInTx(tx, {
          tenantId: scope.tenantId,
          actorUserId: scope.actorUserId,
          appChanged: true,
          notes: `Upload direto de APK (${extractedPackage} v${versionName})`,
          metadata: {
            package_name: extractedPackage,
            version_name: versionName,
            set_as_default_tv: setAsDefaultTv,
          },
        });
      }

      // Cria ou reutiliza aplicativo existente com mesmo (tenant_id, package_name)
      let existingApp = await tx.queryOne<Record<string, unknown>>(
        scope.tenantId
          ? 'SELECT * FROM applications WHERE tenant_id = ? AND LOWER(package_name) = LOWER(?) LIMIT 1'
          : 'SELECT * FROM applications WHERE tenant_id IS NULL AND LOWER(package_name) = LOWER(?) LIMIT 1',
        scope.tenantId ? [scope.tenantId, extractedPackage] : [extractedPackage],
      );

      let resolvedAppId: string;
      let resolvedDiagnosticEndpoints: string[];
      if (existingApp) {
        resolvedAppId = String(existingApp.id);
        const prevTech = parseJsonSafe<Record<string, unknown>>(
          existingApp.technical_profile_json,
          {},
        );
        resolvedDiagnosticEndpoints = hasDiagnosticEndpointsInput
          ? parsedDiagnosticEndpoints
          : extractDiagnosticEndpointsFromTechnicalProfile(existingApp.technical_profile_json);
        const nextTech = {
          ...prevTech,
          uploaded_via: 'quick-upload',
          ...(changelog ? { changelog } : {}),
          diagnostic_endpoints: resolvedDiagnosticEndpoints,
        };
        await tx.execute(
          `UPDATE applications
           SET name = ?, default_vpn_eligible = ?, technical_profile_json = ?, updated_at = ?
           WHERE id = ?`,
          [displayName, vpnEligible, JSON.stringify(nextTech), now, resolvedAppId],
        );
        existingApp = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM applications WHERE id = ?',
          [resolvedAppId],
        );
      } else {
        resolvedAppId = randomId();
        resolvedDiagnosticEndpoints = parsedDiagnosticEndpoints;
        await tx.execute(
          `INSERT INTO applications (
            id, tenant_id, name, package_name, category, is_commercial,
            requires_extra_license, default_vpn_eligible, technical_profile_json,
            icon_asset_id, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'ACTIVE', ?, ?)`,
          [
            resolvedAppId,
            scope.tenantId,
            displayName,
            extractedPackage,
            ['COMMERCIAL_TV', 'LAUNCHER', 'UTILITY'].includes(category) ? category : 'COMMERCIAL_TV',
            category === 'COMMERCIAL_TV',
            false,
            vpnEligible,
            JSON.stringify({
              uploaded_via: 'quick-upload',
              changelog,
              diagnostic_endpoints: resolvedDiagnosticEndpoints,
            }),
            now,
            now,
          ],
        );
        existingApp = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM applications WHERE id = ?',
          [resolvedAppId],
        );
      }

      await tx.execute(
        `INSERT INTO application_versions (
          id, application_id, version_code, version_name, cert_sha256, file_sha256,
          size_bytes, min_sdk, supported_abis_json, permissions_json, channel,
          rollout_percent, storage_path, risk_report_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100, ?, ?, 'ACTIVE', ?)`,
        [
          versionId,
          resolvedAppId,
          versionCode,
          versionName,
          analysis.certSha256,
          analysis.fileSha256,
          analysis.sizeBytes,
          minSdk,
          JSON.stringify(analysis.supportedAbis),
          JSON.stringify(analysis.detectedPermissions),
          ['TEST', 'PRODUCTION'].includes(channel) ? channel : 'PRODUCTION',
          stored.storagePath,
          JSON.stringify(riskReport),
          now,
        ],
      );

      if (setAsDefaultTv && scope.tenantId) {
        await tx.execute(
          `UPDATE launcher_profiles
           SET tv_app_package = ?, updated_at = ?
           WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?`,
          [extractedPackage, now, scope.tenantId, true],
        );
      } else if (
        !scope.isMaster &&
        scope.tenantId &&
        setAsDefaultTvRaw !== false &&
        effectiveCategory === 'COMMERCIAL_TV'
      ) {
        // [v4.1] Auto-vincula ao launcher padrão (custo 0!) quando ainda não houver app de TV configurado
        await autoLinkDefaultTvAppIfUnset(tx, scope.tenantId, extractedPackage, now);
      }

      // [v4.3.1] Sincroniza/provisiona vpn_app_policies com o cert_sha256 X.509 real recém-extraído
      if (scope.tenantId) {
        await syncApplicationVpnPolicies(app, tx, {
          tenantId: scope.tenantId,
          applicationId: resolvedAppId,
          packageName: extractedPackage,
          diagnosticEndpoints: resolvedDiagnosticEndpoints,
          actorUserId: scope.actorUserId,
          ipAddress: ctx.ip,
          latestCertSha256: analysis.certSha256,
          defaultVpnEligible: vpnEligible,
          provisionMissingDevices: vpnEligible,
        });
      }

      return {
        applicationId: resolvedAppId,
        appRow: existingApp,
        diagnosticEndpoints: resolvedDiagnosticEndpoints,
        quotaConsumption: consumption,
      };
    });

    if (scope.isMaster) {
      await recordAuditLog(app.db, {
        actorUserId: scope.actorUserId,
        actorRole: scope.actorRole,
        targetTenantId: scope.tenantId,
        action: 'MASTER_QUICK_UPLOAD_APK',
        entityType: 'application_version',
        entityId: versionId,
        justification: changelog ?? `Upload direto de APK ${extractedPackage} v${versionName}`,
        ipAddress: ctx.ip,
        after: { application_id: applicationId, package_name: extractedPackage, version_name: versionName },
      });
    }

    const signedDownload = app.storage.createSignedToken(
      stored.storagePath,
      stored.safeFilename,
      'application/vnd.android.package-archive',
      app.config.fileTokenTtlSeconds,
    );

    const versionPayload = {
      id: versionId,
      application_id: applicationId,
      package_name: extractedPackage,
      version_code: versionCode,
      version_name: versionName,
      cert_sha256: analysis.certSha256,
      file_sha256: analysis.fileSha256,
      sha256: analysis.fileSha256,
      size_bytes: analysis.sizeBytes,
      min_sdk: minSdk,
      supported_abis: analysis.supportedAbis,
      permissions: analysis.detectedPermissions,
      channel: ['TEST', 'PRODUCTION'].includes(channel) ? channel : 'PRODUCTION',
      rollout_percent: 100,
      risk_report: riskReport,
      risk_level: analysis.riskLevel,
      risk: { level: analysis.riskLevel, flags: analysis.riskFlags },
      signed_download_url: signedDownload.url,
      download_url: signedDownload.url,
      signed_download_expires_at: signedDownload.expiresAt,
      created_at: now,
    };

    const quotas =
      !scope.isMaster && scope.tenantId
        ? await getPartnerQuotaSummary(app.db, scope.tenantId)
        : undefined;

    sendJson(ctx.res, 201, {
      application: {
        ...(appRow ?? { id: applicationId, name: displayName, package_name: extractedPackage }),
        is_commercial: asBool(appRow?.is_commercial ?? true),
        requires_extra_license: asBool(appRow?.requires_extra_license ?? false),
        default_vpn_eligible: vpnEligible,
        diagnostic_endpoints: diagnosticEndpoints,
      },
      version: versionPayload,
      download_url: signedDownload.url,
      set_as_default_tv: setAsDefaultTv,
      ...(quotaConsumption ? { quota_consumption: quotaConsumption } : {}),
      ...(quotas ? { quotas } : {}),
    });
  };

  router.post('/api/v1/partner/applications/quick-upload', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    await handleQuickUpload(ctx, {
      isMaster: false,
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      actorRole: partner.role,
    });
  });

  router.post('/api/v1/master/applications/quick-upload', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleQuickUpload(ctx, {
      isMaster: true,
      tenantId: null,
      actorUserId: master.id,
      actorRole: master.role,
    });
  });
}
