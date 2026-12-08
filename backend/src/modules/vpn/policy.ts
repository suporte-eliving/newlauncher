import { isPackageBlockedByPolicy } from '../../config/security-policy.js';
import { asBool, asNumber, nowIso, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import { recordSecurityEvent, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  deriveDevicePolicyHmacSecret,
  normalizeAndroidCertSha256,
  normalizeAndroidPackageName,
  randomId,
  signVpnPolicy,
  toEpochMsSafe,
  toIsoStringSafe,
  type CanonicalAllowedApp,
  type CanonicalVpnPolicyInput,
} from '../../shared/crypto.js';
import { UnprocessableError } from '../../shared/errors.js';
import { extractDiagnosticEndpointsFromTechnicalProfile } from './isp-intelligence.js';

export interface VpnServerRow {
  id: string;
  name: string;
  provider: string;
  region: string;
  city: string;
  endpoint_host: string;
  wg_port: number;
  public_key: string;
  subnet_cidr: string;
  nominal_capacity_devices: number;
  measured_capacity_mbps: number;
  monthly_traffic_limit_gb: number;
  operational_limit_percent: number;
  active_devices_count: number;
  current_bandwidth_mbps: number;
  monthly_traffic_used_gb: number;
  monthly_traffic_month?: string | null;
  latency_ms: number;
  health_status: 'HEALTHY' | 'DEGRADED' | 'OVERLOADED' | 'OFFLINE';
  access_policy_json: string;
  agent_key_hash: string | null;
  priority: number;
  enabled: unknown;
  last_check_at: string | null;
  created_at: string;
}

export interface VpnPolicyDbRow {
  id: string;
  tenant_id: string;
  device_id: string;
  application_id: string;
  package_name: string;
  cert_sha256: string;
  mode: string;
  allowed_endpoints_json: string;
  diagnostic_profile_json: string;
  policy_version: number;
  policy_signature: string;
  enabled: unknown;
  valid_until: string | Date;
  updated_at: string | Date;
}

/**
 * REGRA ABSOLUTA SMART VPN:
 * Jamais permite incluir pacote de protected_applications ou prefixos com.android./com.google.android./android.
 * em política VPN ou entitlement com vpn_authorized=true.
 * Ao detectar violação: grava security_events + gera/agrupa alert + lança HTTP 422!
 */
export async function enforceVpnPackageAllowed(
  app: AppContext,
  db: DbExecutor,
  params: {
    packageName: string;
    tenantId: string | null;
    actorUserId: string | null;
    deviceId?: string | null;
    ipAddress?: string | null;
    contextAction: string;
  },
): Promise<void> {
  const rows = await db.query<{ package_name: string }>(
    'SELECT package_name FROM protected_applications',
  );
  const dbProtected = new Set(rows.map((r) => r.package_name.toLowerCase()));
  const check = isPackageBlockedByPolicy(params.packageName, app.policy, dbProtected);

  if (check.blocked) {
    await recordSecurityEvent(db, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      deviceId: params.deviceId ?? null,
      eventType: 'PROTECTED_APP_VPN_VIOLATION',
      severity: 'CRITICAL',
      ipAddress: params.ipAddress ?? null,
      details: {
        package_name: params.packageName,
        action: params.contextAction,
        reason: check.reason,
      },
    });

    await upsertGroupedAlert(db, {
      tenantId: params.tenantId,
      deviceId: params.deviceId ?? null,
      severity: 'CRITICAL',
      category: 'VPN_POLICY_VIOLATION',
      fingerprint: `protected_app_vpn:${params.tenantId ?? 'global'}:${params.packageName.toLowerCase()}`,
      title: 'Tentativa bloqueada de incluir app protegido na VPN',
      message: `${check.reason} (Ação: ${params.contextAction})`,
      webhookUrl: app.config.alertWebhookUrl,
    });

    throw new UnprocessableError(check.reason, 'PROTECTED_APP_FORBIDDEN_IN_VPN', {
      package_name: params.packageName,
    });
  }
}

export const DEFAULT_SAFE_VPN_DIAGNOSTIC_ENDPOINT = 'https://nossacidade.site/api/v1/health';

export function resolveEffectiveVpnDiagnosticEndpoints(
  app: AppContext,
  rawEndpoints: string[] | undefined,
): { endpoints: string[]; usesDefaultFallback: boolean } {
  const cleaned = (rawEndpoints ?? [])
    .map((e) => (typeof e === 'string' ? e.trim() : ''))
    .filter((e) => e.length > 0);
  if (cleaned.length > 0) {
    return { endpoints: cleaned, usesDefaultFallback: false };
  }
  const base = app.config.publicApiBaseUrl.replace(/\/+$/, '');
  const isPublicHttps =
    base.startsWith('https://') &&
    !base.includes('localhost') &&
    !base.includes('127.0.0.1');
  return {
    endpoints: [isPublicHttps ? `${base}/api/v1/health` : DEFAULT_SAFE_VPN_DIAGNOSTIC_ENDPOINT],
    usesDefaultFallback: true,
  };
}

export function buildCanonicalInputFromPolicyRow(row: VpnPolicyDbRow): CanonicalVpnPolicyInput {
  const allowedEndpoints = parseJsonSafe<string[]>(row.allowed_endpoints_json, []);
  const diag = parseJsonSafe<Record<string, unknown>>(row.diagnostic_profile_json, {});
  const issuedAtEpochMs =
    typeof diag.issued_at_epoch_ms === 'number'
      ? diag.issued_at_epoch_ms
      : toEpochMsSafe(row.updated_at);
  const validUntilEpochMs =
    typeof diag.valid_until_epoch_ms === 'number'
      ? diag.valid_until_epoch_ms
      : toEpochMsSafe(row.valid_until);
  const isPrimaryTv = typeof diag.is_primary_tv === 'boolean' ? diag.is_primary_tv : true;
  const diagnosticEndpoints = Array.isArray(diag.diagnostic_endpoints)
    ? diag.diagnostic_endpoints.filter((x): x is string => typeof x === 'string')
    : [];

  const allowedApps: CanonicalAllowedApp[] = [
    {
      package_name: normalizeAndroidPackageName(row.package_name),
      expected_cert_sha256: normalizeAndroidCertSha256(row.cert_sha256),
      vpn_authorized: true,
      is_primary_tv: isPrimaryTv,
      diagnostic_endpoints: diagnosticEndpoints,
    },
  ];

  return {
    policy_id: row.id,
    policy_version: asNumber(row.policy_version, 1),
    device_id: row.device_id,
    tenant_id: row.tenant_id,
    mode: row.mode,
    allowed_apps: allowedApps,
    allowed_endpoints: allowedEndpoints,
    issued_at_epoch_ms: issuedAtEpochMs,
    valid_until_epoch_ms: validUntilEpochMs,
    revoked: !asBool(row.enabled),
  };
}

export function formatSignedVpnPolicyForApi(row: VpnPolicyDbRow): Record<string, unknown> {
  const canonical = buildCanonicalInputFromPolicyRow(row);
  const diag = parseJsonSafe<Record<string, unknown>>(row.diagnostic_profile_json, {});
  const diagnosticEndpoints = canonical.allowed_apps[0]?.diagnostic_endpoints ?? [];
  const trustedCertsRaw = Array.isArray(diag.trusted_cert_sha256s)
    ? diag.trusted_cert_sha256s.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const trustedCerts = Array.from(
    new Set([
      ...(row.cert_sha256 && row.cert_sha256 !== 'PENDING_APK_CERT'
        ? [normalizeAndroidCertSha256(row.cert_sha256)]
        : []),
      ...trustedCertsRaw.map((c) => normalizeAndroidCertSha256(c)),
    ]),
  );
  return {
    id: row.id,
    policy_id: row.id,
    tenant_id: row.tenant_id,
    device_id: row.device_id,
    application_id: row.application_id,
    package_name: row.package_name,
    cert_sha256: row.cert_sha256,
    trusted_cert_sha256s: trustedCerts,
    uses_default_fallback_endpoint: asBool(diag.uses_default_fallback_endpoint),
    mode: row.mode,
    allowed_apps: canonical.allowed_apps,
    allowed_endpoints: canonical.allowed_endpoints,
    diagnostic_endpoints: diagnosticEndpoints,
    diagnostic_profile: diag,
    policy_version: canonical.policy_version,
    issued_at_epoch_ms: canonical.issued_at_epoch_ms,
    valid_until_epoch_ms: canonical.valid_until_epoch_ms,
    valid_until: toIsoStringSafe(row.valid_until),
    revoked: canonical.revoked,
    enabled: asBool(row.enabled),
    policy_signature: row.policy_signature,
    updated_at: toIsoStringSafe(row.updated_at),
  };
}

export async function upsertSignedVpnPolicy(
  app: AppContext,
  db: DbExecutor,
  params: {
    tenantId: string;
    deviceId: string;
    applicationId: string;
    packageName: string;
    certSha256: string;
    trustedCertSha256s?: string[];
    isPrimaryTv?: boolean;
    allowedEndpoints?: string[];
    diagnosticEndpoints?: string[];
    diagnosticProfile?: Record<string, unknown>;
    actorUserId: string | null;
    ipAddress?: string | null;
    validHours?: number;
  },
): Promise<Record<string, unknown>> {
  await enforceVpnPackageAllowed(app, db, {
    packageName: params.packageName,
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    deviceId: params.deviceId,
    ipAddress: params.ipAddress,
    contextAction: 'CREATE_OR_UPDATE_VPN_APP_POLICY',
  });

  const prev = await db.queryOne<{ max_ver: number | null }>(
    'SELECT MAX(policy_version) AS max_ver FROM vpn_app_policies WHERE tenant_id = ? AND device_id = ?',
    [params.tenantId, params.deviceId],
  );
  const nextVersion = asNumber(prev?.max_ver, 0) + 1;

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const validUntilMs = nowMs + (params.validHours ?? 24 * 30) * 3600_000;
  const validUntil = new Date(validUntilMs).toISOString();

  await db.execute(
    'UPDATE vpn_app_policies SET enabled = ?, updated_at = ? WHERE tenant_id = ? AND device_id = ? AND enabled = ?',
    [false, now, params.tenantId, params.deviceId, true],
  );

  const policyId = randomId();
  const mode = 'STRICT_ALLOWLIST_ON_DEMAND';
  const normalizedPkg = normalizeAndroidPackageName(params.packageName);
  const normalizedCert = normalizeAndroidCertSha256(params.certSha256);

  // [v4.4.0 Caso Fátima] Garante endpoint seguro padrão quando o app de TV não possui diagnostic_endpoints cadastrados,
  // evitando NO_AUTHORIZED_ENDPOINTS nas TV Boxes já em campo (v4.3.5 e v4.4.0).
  const resolvedDiag = resolveEffectiveVpnDiagnosticEndpoints(
    app,
    params.diagnosticEndpoints ?? params.allowedEndpoints,
  );
  const diagnosticEndpoints = resolvedDiag.endpoints;
  const rawAllowed = (params.allowedEndpoints ?? []).map((e) => e.trim()).filter(Boolean);
  const allowedEndpoints = rawAllowed.length > 0 ? rawAllowed : diagnosticEndpoints;
  const isPrimaryTv = params.isPrimaryTv ?? true;

  const trustedCerts = Array.from(
    new Set(
      [
        ...(normalizedCert && normalizedCert !== 'PENDING_APK_CERT' ? [normalizedCert] : []),
        ...(params.trustedCertSha256s ?? []).map((c) => normalizeAndroidCertSha256(c)),
      ].filter((c) => c.length > 0 && c !== 'PENDING_APK_CERT'),
    ),
  );

  const canonicalInput: CanonicalVpnPolicyInput = {
    policy_id: policyId,
    policy_version: nextVersion,
    device_id: params.deviceId,
    tenant_id: params.tenantId,
    mode,
    allowed_apps: [
      {
        package_name: normalizedPkg,
        expected_cert_sha256: normalizedCert,
        vpn_authorized: true,
        is_primary_tv: isPrimaryTv,
        diagnostic_endpoints: diagnosticEndpoints,
      },
    ],
    allowed_endpoints: allowedEndpoints,
    issued_at_epoch_ms: nowMs,
    valid_until_epoch_ms: validUntilMs,
    revoked: false,
  };

  const devicePolicySecret = deriveDevicePolicyHmacSecret(
    app.config.policyHmacSecret,
    params.deviceId,
  );
  const signature = signVpnPolicy(canonicalInput, devicePolicySecret);

  const diagPayload = {
    probe_timeout_ms: 3500,
    direct_first: true,
    ...(params.diagnosticProfile ?? {}),
    is_primary_tv: isPrimaryTv,
    diagnostic_endpoints: diagnosticEndpoints,
    uses_default_fallback_endpoint: resolvedDiag.usesDefaultFallback,
    trusted_cert_sha256s: trustedCerts,
    issued_at_epoch_ms: nowMs,
    valid_until_epoch_ms: validUntilMs,
  };

  await db.execute(
    `INSERT INTO vpn_app_policies (
      id, tenant_id, device_id, application_id, package_name, cert_sha256, mode,
      allowed_endpoints_json, diagnostic_profile_json, policy_version, policy_signature,
      enabled, valid_until, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      policyId,
      params.tenantId,
      params.deviceId,
      params.applicationId,
      normalizedPkg,
      normalizedCert,
      mode,
      JSON.stringify(allowedEndpoints),
      JSON.stringify(diagPayload),
      nextVersion,
      signature,
      true,
      validUntil,
      now,
    ],
  );

  return formatSignedVpnPolicyForApi({
    id: policyId,
    tenant_id: params.tenantId,
    device_id: params.deviceId,
    application_id: params.applicationId,
    package_name: normalizedPkg,
    cert_sha256: normalizedCert,
    mode,
    allowed_endpoints_json: JSON.stringify(allowedEndpoints),
    diagnostic_profile_json: JSON.stringify(diagPayload),
    policy_version: nextVersion,
    policy_signature: signature,
    enabled: true,
    valid_until: validUntil,
    updated_at: now,
  });
}

/**
 * Garante que o entitlement da licença para o aplicativo informado esteja com
 * `vpn_authorized = true` e `status = 'ACTIVE'` (UPDATE preservando demais campos ou INSERT se ausente).
 */
export async function ensureLicenseEntitlementVpnAuthorized(
  db: DbExecutor,
  params: {
    licenseId: string;
    tenantId: string;
    applicationId: string;
    isPrimaryTv?: boolean;
  },
): Promise<void> {
  const existing = await db.queryOne<{ id: string; vpn_authorized: unknown; status: string }>(
    `SELECT id, vpn_authorized, status
     FROM license_entitlements
     WHERE license_id = ? AND tenant_id = ? AND application_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.licenseId, params.tenantId, params.applicationId],
  );

  if (existing) {
    if (!asBool(existing.vpn_authorized) || existing.status !== 'ACTIVE') {
      await db.execute(
        `UPDATE license_entitlements
         SET vpn_authorized = ?, status = 'ACTIVE'
         WHERE id = ? AND tenant_id = ?`,
        [true, existing.id, params.tenantId],
      );
    }
    return;
  }

  await db.execute(
    `INSERT INTO license_entitlements (
      id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
    [
      randomId(),
      params.licenseId,
      params.tenantId,
      params.applicationId,
      params.isPrimaryTv ?? true,
      true,
      nowIso(),
    ],
  );
}

/**
 * Verifica contra a tabela `protected_applications` + `security-policy.json` sem lançar exceção.
 */
export async function checkVpnPackageBlocked(
  app: AppContext,
  db: DbExecutor,
  packageName: string,
): Promise<{ blocked: boolean; reason: string }> {
  const rows = await db.query<{ package_name: string }>(
    'SELECT package_name FROM protected_applications',
  );
  const dbProtected = new Set(rows.map((r) => r.package_name.toLowerCase()));
  return isPackageBlockedByPolicy(packageName, app.policy, dbProtected);
}

/**
 * Re-assina e atualiza todas as políticas VPN ativas (`enabled = true`) de um aplicativo
 * no tenant, propagando novos `diagnostic_endpoints` / `allowed_endpoints` e `cert_sha256` real.
 *
 * Quando `defaultVpnEligible === true` e `provisionMissingDevices !== false`, também provisiona
 * automaticamente `license_entitlements.vpn_authorized = true` e `vpn_app_policies` para todos os
 * dispositivos ativos do tenant com `LOWER(tv_app_package) = LOWER(packageName)` e licença `ACTIVE`.
 */
export async function syncApplicationVpnPolicies(
  app: AppContext,
  db: DbExecutor,
  params: {
    tenantId: string;
    applicationId: string;
    packageName: string;
    diagnosticEndpoints: string[];
    actorUserId: string | null;
    ipAddress?: string | null;
    latestCertSha256?: string | null;
    defaultVpnEligible?: boolean;
    provisionMissingDevices?: boolean;
  },
): Promise<{ syncedCount: number; provisionedCount: number; policies: Record<string, unknown>[] }> {
  let resolvedLatestCert =
    typeof params.latestCertSha256 === 'string' && params.latestCertSha256.trim()
      ? params.latestCertSha256.trim()
      : null;

  if (!resolvedLatestCert) {
    const latestVer = await db.queryOne<{ cert_sha256: string | null }>(
      `SELECT cert_sha256
       FROM application_versions
       WHERE application_id = ? AND status = 'ACTIVE'
       ORDER BY version_code DESC, created_at DESC
       LIMIT 1`,
      [params.applicationId],
    );
    if (latestVer?.cert_sha256 && latestVer.cert_sha256.trim()) {
      resolvedLatestCert = latestVer.cert_sha256.trim();
    }
  }

  let effectiveDefaultVpnEligible: boolean;
  if (typeof params.defaultVpnEligible === 'boolean') {
    effectiveDefaultVpnEligible = params.defaultVpnEligible;
  } else {
    const appRow = await db.queryOne<{ default_vpn_eligible: unknown }>(
      'SELECT default_vpn_eligible FROM applications WHERE id = ?',
      [params.applicationId],
    );
    effectiveDefaultVpnEligible = asBool(appRow?.default_vpn_eligible);
  }

  const activeRows = await db.query<VpnPolicyDbRow>(
    `SELECT * FROM vpn_app_policies
     WHERE tenant_id = ? AND application_id = ? AND enabled = ?
     ORDER BY policy_version DESC`,
    [params.tenantId, params.applicationId, true],
  );

  const seenDevices = new Set<string>();
  const policies: Record<string, unknown>[] = [];
  let provisionedCount = 0;

  for (const row of activeRows) {
    if (seenDevices.has(row.device_id)) continue;
    seenDevices.add(row.device_id);

    const existingDiag = parseJsonSafe<Record<string, unknown>>(row.diagnostic_profile_json, {});
    const preservedDiag: Record<string, unknown> = {};
    if (typeof existingDiag.probe_timeout_ms === 'number') {
      preservedDiag.probe_timeout_ms = existingDiag.probe_timeout_ms;
    }
    if (typeof existingDiag.direct_first === 'boolean') {
      preservedDiag.direct_first = existingDiag.direct_first;
    }

    const preservedTrusted = Array.isArray(existingDiag.trusted_cert_sha256s)
      ? existingDiag.trusted_cert_sha256s.filter((x): x is string => typeof x === 'string')
      : [];
    const mergedTrusted = [
      ...preservedTrusted,
      ...(row.cert_sha256 ? [row.cert_sha256] : []),
      ...(resolvedLatestCert ? [resolvedLatestCert] : []),
    ];

    const updated = await upsertSignedVpnPolicy(app, db, {
      tenantId: params.tenantId,
      deviceId: row.device_id,
      applicationId: params.applicationId,
      packageName: row.package_name || params.packageName,
      certSha256: resolvedLatestCert ?? row.cert_sha256,
      trustedCertSha256s: mergedTrusted,
      isPrimaryTv: typeof existingDiag.is_primary_tv === 'boolean' ? existingDiag.is_primary_tv : true,
      allowedEndpoints: params.diagnosticEndpoints,
      diagnosticEndpoints: params.diagnosticEndpoints,
      diagnosticProfile: preservedDiag,
      actorUserId: params.actorUserId,
      ipAddress: params.ipAddress,
    });
    policies.push(updated);

    if (effectiveDefaultVpnEligible) {
      const activeLic = await db.queryOne<{ id: string; status: string; expires_at: string | Date | null }>(
        `SELECT id, status, expires_at
         FROM licenses
         WHERE tenant_id = ? AND device_id = ?
         ORDER BY created_at DESC
         LIMIT 1`,
        [params.tenantId, row.device_id],
      );
      if (
        activeLic &&
        activeLic.status === 'ACTIVE' &&
        (!activeLic.expires_at || toEpochMsSafe(activeLic.expires_at, 0) > Date.now())
      ) {
        await ensureLicenseEntitlementVpnAuthorized(db, {
          licenseId: activeLic.id,
          tenantId: params.tenantId,
          applicationId: params.applicationId,
          isPrimaryTv: true,
        });
      }
    }
  }

  const shouldProvisionMissing =
    effectiveDefaultVpnEligible && params.provisionMissingDevices !== false;

  if (shouldProvisionMissing) {
    const pkgCheck = await checkVpnPackageBlocked(app, db, params.packageName);
    if (!pkgCheck.blocked) {
      const candidateDevices = await db.query<{ id: string }>(
        `SELECT id
         FROM devices
         WHERE tenant_id = ?
           AND LOWER(COALESCE(tv_app_package, '')) = LOWER(?)
           AND online_status != 'BLOCKED'`,
        [params.tenantId, params.packageName],
      );

      for (const dev of candidateDevices) {
        if (seenDevices.has(dev.id)) continue;

        const latestLic = await db.queryOne<{
          id: string;
          status: string;
          expires_at: string | Date | null;
        }>(
          `SELECT id, status, expires_at
           FROM licenses
           WHERE tenant_id = ? AND device_id = ?
           ORDER BY created_at DESC
           LIMIT 1`,
          [params.tenantId, dev.id],
        );

        if (
          !latestLic ||
          latestLic.status !== 'ACTIVE' ||
          (latestLic.expires_at && toEpochMsSafe(latestLic.expires_at, 0) <= Date.now())
        ) {
          continue;
        }

        await ensureLicenseEntitlementVpnAuthorized(db, {
          licenseId: latestLic.id,
          tenantId: params.tenantId,
          applicationId: params.applicationId,
          isPrimaryTv: true,
        });

        const created = await upsertSignedVpnPolicy(app, db, {
          tenantId: params.tenantId,
          deviceId: dev.id,
          applicationId: params.applicationId,
          packageName: params.packageName,
          certSha256: resolvedLatestCert ?? 'PENDING_APK_CERT',
          isPrimaryTv: true,
          allowedEndpoints: params.diagnosticEndpoints,
          diagnosticEndpoints: params.diagnosticEndpoints,
          actorUserId: params.actorUserId,
          ipAddress: params.ipAddress,
        });
        seenDevices.add(dev.id);
        policies.push(created);
        provisionedCount++;
      }
    }
  }

  return { syncedCount: policies.length, provisionedCount, policies };
}

/**
 * Auto-cura segura da política VPN do aplicativo comercial principal do dispositivo.
 * Usada em `GET /api/v1/device/config` e no comando remoto `ENABLE_TV_VPN`:
 * - Exige licença `ACTIVE` e não expirada.
 * - Exige app `COMMERCIAL_TV` ativo do tenant com `default_vpn_eligible = true` e NÃO protegido.
 * - Quando `requireCertVersion = true`, exige versão publicada com `cert_sha256` não vazio.
 * - Se a política ativa já existir, não estiver expirada e estiver com o mesmo `cert_sha256`,
 *   preserva a assinatura existente sem incrementar `policy_version`.
 * - Caso contrário, garante `license_entitlements.vpn_authorized = true` e emite nova `vpn_app_policies` assinada.
 */
export async function ensureDevicePrimaryAppVpnPolicy(
  app: AppContext,
  db: DbExecutor,
  params: {
    tenantId: string;
    deviceId: string;
    targetPackageName?: string | null;
    actorUserId?: string | null;
    ipAddress?: string | null;
    requireCertVersion?: boolean;
  },
): Promise<{
  healed: boolean;
  policyRow: VpnPolicyDbRow | null;
  formattedPolicy: Record<string, unknown> | null;
}> {
  const existingPolicy = await db.queryOne<VpnPolicyDbRow>(
    `SELECT * FROM vpn_app_policies
     WHERE tenant_id = ? AND device_id = ? AND enabled = ?
     ORDER BY policy_version DESC
     LIMIT 1`,
    [params.tenantId, params.deviceId, true],
  );

  const license = await db.queryOne<{
    id: string;
    status: string;
    expires_at: string | Date | null;
  }>(
    `SELECT id, status, expires_at
     FROM licenses
     WHERE tenant_id = ? AND device_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.tenantId, params.deviceId],
  );

  if (
    !license ||
    license.status !== 'ACTIVE' ||
    (license.expires_at && toEpochMsSafe(license.expires_at, 0) <= Date.now())
  ) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: existingPolicy ? formatSignedVpnPolicyForApi(existingPolicy) : null,
    };
  }

  let candidatePkg =
    typeof params.targetPackageName === 'string' && params.targetPackageName.trim()
      ? params.targetPackageName.trim()
      : null;

  if (!candidatePkg) {
    const devRow = await db.queryOne<{ tv_app_package: string | null }>(
      'SELECT tv_app_package FROM devices WHERE id = ? AND tenant_id = ?',
      [params.deviceId, params.tenantId],
    );
    if (devRow?.tv_app_package && devRow.tv_app_package.trim()) {
      candidatePkg = devRow.tv_app_package.trim();
    }
  }

  if (!candidatePkg) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: existingPolicy ? formatSignedVpnPolicyForApi(existingPolicy) : null,
    };
  }

  const appRow = await db.queryOne<{
    id: string;
    package_name: string;
    category: string;
    default_vpn_eligible: unknown;
    technical_profile_json: string;
  }>(
    `SELECT id, package_name, category, default_vpn_eligible, technical_profile_json
     FROM applications
     WHERE tenant_id = ?
       AND LOWER(package_name) = LOWER(?)
       AND category = 'COMMERCIAL_TV'
       AND status = 'ACTIVE'
     ORDER BY updated_at DESC
     LIMIT 1`,
    [params.tenantId, candidatePkg],
  );

  if (!appRow || !asBool(appRow.default_vpn_eligible)) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: existingPolicy ? formatSignedVpnPolicyForApi(existingPolicy) : null,
    };
  }

  // Lei inviolável Smart VPN: nunca emitir política VPN para pacote protegido
  const pkgCheck = await checkVpnPackageBlocked(app, db, appRow.package_name);
  if (pkgCheck.blocked) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: existingPolicy ? formatSignedVpnPolicyForApi(existingPolicy) : null,
    };
  }

  const latestVer = await db.queryOne<{ cert_sha256: string | null }>(
    `SELECT cert_sha256
     FROM application_versions
     WHERE application_id = ? AND status = 'ACTIVE'
     ORDER BY version_code DESC, created_at DESC
     LIMIT 1`,
    [appRow.id],
  );
  const latestCert =
    latestVer?.cert_sha256 && latestVer.cert_sha256.trim() ? latestVer.cert_sha256.trim() : null;

  if (params.requireCertVersion && !latestCert) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: existingPolicy ? formatSignedVpnPolicyForApi(existingPolicy) : null,
    };
  }

  const certToUse = latestCert ?? existingPolicy?.cert_sha256 ?? 'PENDING_APK_CERT';
  const existingDiagParsed = existingPolicy
    ? parseJsonSafe<Record<string, unknown>>(existingPolicy.diagnostic_profile_json, {})
    : {};
  const existingHasDiagEndpoints =
    Array.isArray(existingDiagParsed.diagnostic_endpoints) &&
    existingDiagParsed.diagnostic_endpoints.length > 0;
  const existingTrustedCerts = Array.isArray(existingDiagParsed.trusted_cert_sha256s)
    ? existingDiagParsed.trusted_cert_sha256s
        .filter((x): x is string => typeof x === 'string')
        .map((c) => normalizeAndroidCertSha256(c))
    : [];
  const devCertRow = await db.queryOne<{ tv_app_cert_sha256: string | null }>(
    'SELECT tv_app_cert_sha256 FROM devices WHERE id = ? AND tenant_id = ?',
    [params.deviceId, params.tenantId],
  );
  const deviceObservedCert =
    devCertRow?.tv_app_cert_sha256 && /^[0-9a-fA-F]{64}$/.test(devCertRow.tv_app_cert_sha256.trim())
      ? normalizeAndroidCertSha256(devCertRow.tv_app_cert_sha256)
      : null;

  const effectivePrimaryCert = deviceObservedCert ?? certToUse;
  const policyUnexpired = Boolean(
    existingPolicy && toEpochMsSafe(existingPolicy.valid_until, 0) > Date.now(),
  );
  const alreadyUpToDate =
    policyUnexpired &&
    existingHasDiagEndpoints &&
    existingPolicy!.application_id === appRow.id &&
    normalizeAndroidPackageName(existingPolicy!.package_name) ===
      normalizeAndroidPackageName(appRow.package_name) &&
    normalizeAndroidCertSha256(existingPolicy!.cert_sha256) ===
      normalizeAndroidCertSha256(effectivePrimaryCert);

  await ensureLicenseEntitlementVpnAuthorized(db, {
    licenseId: license.id,
    tenantId: params.tenantId,
    applicationId: appRow.id,
    isPrimaryTv: true,
  });

  if (alreadyUpToDate) {
    return {
      healed: false,
      policyRow: existingPolicy,
      formattedPolicy: formatSignedVpnPolicyForApi(existingPolicy!),
    };
  }

  const preservedDiag: Record<string, unknown> = {};
  if (typeof existingDiagParsed.probe_timeout_ms === 'number') {
    preservedDiag.probe_timeout_ms = existingDiagParsed.probe_timeout_ms;
  }
  if (typeof existingDiagParsed.direct_first === 'boolean') {
    preservedDiag.direct_first = existingDiagParsed.direct_first;
  }

  const diagnosticEndpoints = extractDiagnosticEndpointsFromTechnicalProfile(
    appRow.technical_profile_json,
  );

  const formattedPolicy = await upsertSignedVpnPolicy(app, db, {
    tenantId: params.tenantId,
    deviceId: params.deviceId,
    applicationId: appRow.id,
    packageName: appRow.package_name,
    certSha256: effectivePrimaryCert,
    trustedCertSha256s: [
      ...existingTrustedCerts,
      ...(latestCert ? [latestCert] : []),
      ...(deviceObservedCert ? [deviceObservedCert] : []),
    ],
    isPrimaryTv: true,
    allowedEndpoints: diagnosticEndpoints,
    diagnosticEndpoints,
    diagnosticProfile: preservedDiag,
    actorUserId: params.actorUserId ?? null,
    ipAddress: params.ipAddress ?? null,
  });

  const freshRow = await db.queryOne<VpnPolicyDbRow>(
    `SELECT * FROM vpn_app_policies
     WHERE tenant_id = ? AND device_id = ? AND enabled = ?
     ORDER BY policy_version DESC
     LIMIT 1`,
    [params.tenantId, params.deviceId, true],
  );

  return {
    healed: true,
    policyRow: freshRow,
    formattedPolicy,
  };
}

/**
 * [v4.4.0 Caso Fátima] Reconcilia automaticamente o `cert_sha256` observado no dispositivo
 * quando o app de TV comercial oficial (ex.: UniTV 4.16.1 -> 4.22.0) atualiza externamente,
 * adicionando-o a `trusted_cert_sha256s` e re-assinando a política daquele dispositivo
 * SEM JAMAIS liberar nenhum dos 127 apps protegidos nem os 8 prefixos bloqueados.
 */
export async function reconcileObservedTvAppCertInVpnPolicy(
  app: AppContext,
  db: DbExecutor,
  params: {
    tenantId: string;
    deviceId: string;
    packageName: string | null;
    observedCertSha256: string | null;
    ipAddress?: string | null;
  },
): Promise<{ updated: boolean }> {
  if (!params.packageName || !params.observedCertSha256) {
    return { updated: false };
  }
  const normalizedObserved = normalizeAndroidCertSha256(params.observedCertSha256);
  if (!/^[0-9A-F]{64}$/.test(normalizedObserved)) {
    return { updated: false };
  }

  // Lei inviolável Smart VPN: nunca reconcilia pacote protegido
  const pkgCheck = await checkVpnPackageBlocked(app, db, params.packageName);
  if (pkgCheck.blocked) {
    return { updated: false };
  }

  const activePolicy = await db.queryOne<VpnPolicyDbRow>(
    `SELECT * FROM vpn_app_policies
     WHERE tenant_id = ? AND device_id = ? AND enabled = ?
     ORDER BY policy_version DESC
     LIMIT 1`,
    [params.tenantId, params.deviceId, true],
  );
  if (
    !activePolicy ||
    normalizeAndroidPackageName(activePolicy.package_name) !==
      normalizeAndroidPackageName(params.packageName)
  ) {
    return { updated: false };
  }

  const license = await db.queryOne<{ status: string; expires_at: string | Date | null }>(
    `SELECT status, expires_at FROM licenses
     WHERE tenant_id = ? AND device_id = ?
     ORDER BY created_at DESC LIMIT 1`,
    [params.tenantId, params.deviceId],
  );
  if (
    !license ||
    license.status !== 'ACTIVE' ||
    (license.expires_at && toEpochMsSafe(license.expires_at, 0) <= Date.now())
  ) {
    return { updated: false };
  }

  const currentNormCert = normalizeAndroidCertSha256(activePolicy.cert_sha256);
  const existingDiag = parseJsonSafe<Record<string, unknown>>(activePolicy.diagnostic_profile_json, {});
  const existingTrusted = Array.isArray(existingDiag.trusted_cert_sha256s)
    ? existingDiag.trusted_cert_sha256s
        .filter((x): x is string => typeof x === 'string')
        .map((c) => normalizeAndroidCertSha256(c))
    : [];

  if (currentNormCert === normalizedObserved && existingTrusted.includes(normalizedObserved)) {
    return { updated: false };
  }

  const existingEps = Array.isArray(existingDiag.diagnostic_endpoints)
    ? existingDiag.diagnostic_endpoints.filter((x): x is string => typeof x === 'string')
    : [];
  const usesFallback = asBool(existingDiag.uses_default_fallback_endpoint);

  await upsertSignedVpnPolicy(app, db, {
    tenantId: params.tenantId,
    deviceId: params.deviceId,
    applicationId: activePolicy.application_id,
    packageName: activePolicy.package_name,
    certSha256: normalizedObserved,
    trustedCertSha256s: [
      ...existingTrusted,
      ...(currentNormCert !== 'PENDING_APK_CERT' ? [currentNormCert] : []),
      normalizedObserved,
    ],
    isPrimaryTv: typeof existingDiag.is_primary_tv === 'boolean' ? existingDiag.is_primary_tv : true,
    allowedEndpoints: usesFallback ? [] : existingEps,
    diagnosticEndpoints: usesFallback ? [] : existingEps,
    actorUserId: null,
    ipAddress: params.ipAddress ?? null,
  });

  return { updated: true };
}

/**
 * Seleciona servidores VPN elegíveis ordenados por:
 * - Exclui disabled, OFFLINE, OVERLOADED, lotados (active_devices_count >= nominal_capacity_devices)
 *   ou acima do operational_limit_percent ou tráfego mensal esgotado.
 * - Score composto: prioridade BR São Paulo + saúde (HEALTHY melhor que DEGRADED) + taxa de ocupação + latência!
 */
export async function listEligibleVpnServers(db: DbExecutor): Promise<VpnServerRow[]> {
  const all = await db.query<VpnServerRow>('SELECT * FROM vpn_servers');
  const eligible = all.filter((s) => {
    if (!asBool(s.enabled)) return false;
    if (s.health_status === 'OFFLINE' || s.health_status === 'OVERLOADED') return false;
    const nominal = Math.max(1, asNumber(s.nominal_capacity_devices, 100));
    const active = asNumber(s.active_devices_count, 0);
    if (active >= nominal) return false;

    const limitPct = Math.max(10, Math.min(100, asNumber(s.operational_limit_percent, 85)));
    const loadPct = (active / nominal) * 100;
    if (loadPct >= limitPct) return false;

    const bwMax = asNumber(s.measured_capacity_mbps, 250);
    const bwCur = asNumber(s.current_bandwidth_mbps, 0);
    if (bwMax > 0 && (bwCur / bwMax) * 100 >= limitPct) return false;

    const trafficLimit = asNumber(s.monthly_traffic_limit_gb, 2000);
    const trafficUsed = asNumber(s.monthly_traffic_used_gb, 0);
    if (trafficLimit > 0 && trafficUsed >= trafficLimit) return false;

    return true;
  });

  const scoreOf = (s: VpnServerRow): number => {
    const isBrSp = s.region.toUpperCase().startsWith('BR') || s.city.toLowerCase().includes('paulo');
    const regionBonus = isBrSp ? 0 : 80;
    const healthPenalty = s.health_status === 'HEALTHY' ? 0 : 120;
    const nominal = Math.max(1, asNumber(s.nominal_capacity_devices, 100));
    const loadRatio = asNumber(s.active_devices_count, 0) / nominal;
    const latency = asNumber(s.latency_ms, 50);
    const priority = asNumber(s.priority, 100);
    return priority + regionBonus + healthPenalty + loadRatio * 100 + latency * 0.5;
  };

  return eligible.sort((a, b) => scoreOf(a) - scoreOf(b));
}

/**
 * Aloca par IPv4/IPv6 ULA RFC 4193 100% válido (prefixo hex `fd90:4e4c` = "NL" em ASCII hex):
 * - Nó 1 (terceiro octeto = 1): `fd90:4e4c::<hostHex>/128`
 * - Nós 2+ (terceiro octeto = N): `fd90:4e4c:<octHex>::<hostHex>/128`
 */
export function allocateIpPair(subnetCidr: string, existingIps: Set<string>): { v4: string; v6: string } {
  const baseIp = subnetCidr.split('/')[0] ?? '10.90.1.0';
  const octets = baseIp.split('.').map((n) => Number(n));
  const o1 = octets[0] ?? 10;
  const o2 = octets[1] ?? 90;
  const o3 = octets[2] ?? 1;

  for (let host = 2; host <= 253; host++) {
    const candidateV4 = `${o1}.${o2}.${o3}.${host}/32`;
    if (!existingIps.has(candidateV4)) {
      const hexOct = o3.toString(16);
      const hexHost = host.toString(16);
      const v6 = o3 === 1 ? `fd90:4e4c::${hexHost}/128` : `fd90:4e4c:${hexOct}::${hexHost}/128`;
      return {
        v4: candidateV4,
        v6,
      };
    }
  }
  throw new UnprocessableError(
    'Sub-rede WireGuard do servidor atingiu limite de IPs disponíveis.',
    'VPN_SUBNET_EXHAUSTED',
  );
}

const IPV4_SUBNET_POOL_SIZE = 252; // hosts .2 .. .253 em /24
const PROACTIVE_RECYCLE_FREE_THRESHOLD = 30;
const STALE_INACTIVE_PEER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Recicla automaticamente peers `ACTIVE` antigos que NÃO possuem nenhuma sessão ativa
 * (`vpn_sessions.ended_at IS NULL`), evitando esgotamento permanente da pool /24 após 252 TVs históricas.
 *
 * 1) Revoga todos os peers inativos cuja última atividade (última sessão ou `created_at`) seja > 24h.
 * 2) Se a pool continuar cheia (`usedIps.size >= poolCapacity`), revoga o(s) peer(s) inativo(s)
 *    sem sessão aberta mais antigo(s) para liberar IP imediatamente sem derrubar clientes ativos.
 */
export async function recycleInactiveVpnPeers(
  db: DbExecutor,
  serverId: string,
  usedIps: Set<string>,
  options: {
    staleMaxAgeMs?: number;
    poolCapacity?: number;
    nowMs?: number;
  } = {},
): Promise<{ revokedCount: number; revokedPeerIds: string[] }> {
  const nowMs = options.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const staleCutoffMs = nowMs - (options.staleMaxAgeMs ?? STALE_INACTIVE_PEER_MAX_AGE_MS);
  const poolCapacity = options.poolCapacity ?? IPV4_SUBNET_POOL_SIZE;

  const inactiveCandidates = await db.query<{
    id: string;
    assigned_ip_v4: string;
    created_at: string | Date;
    last_session_at: string | Date | null;
  }>(
    `SELECT vp.id, vp.assigned_ip_v4, vp.created_at,
            (SELECT MAX(COALESCE(vs.ended_at, vs.started_at))
             FROM vpn_sessions vs
             WHERE vs.vpn_peer_id = vp.id) AS last_session_at
     FROM vpn_peers vp
     WHERE vp.vpn_server_id = ?
       AND vp.status = 'ACTIVE'
       AND NOT EXISTS (
         SELECT 1 FROM vpn_sessions vs
         WHERE vs.vpn_peer_id = vp.id AND vs.ended_at IS NULL
       )`,
    [serverId],
  );

  if (inactiveCandidates.length === 0) {
    return { revokedCount: 0, revokedPeerIds: [] };
  }

  const sortedCandidates = inactiveCandidates
    .map((row) => ({
      id: row.id,
      assigned_ip_v4: row.assigned_ip_v4,
      lastActivityMs: toEpochMsSafe(row.last_session_at ?? row.created_at, 0),
    }))
    .sort((a, b) => a.lastActivityMs - b.lastActivityMs || a.id.localeCompare(b.id));

  const toRevoke: Array<{ id: string; assigned_ip_v4: string }> = [];
  const remainingRecent: Array<{ id: string; assigned_ip_v4: string }> = [];

  for (const cand of sortedCandidates) {
    if (cand.lastActivityMs <= staleCutoffMs) {
      toRevoke.push(cand);
    } else {
      remainingRecent.push(cand);
    }
  }

  // Se mesmo após revogar peers inativos > 24h a pool continuar cheia, revoga o(s) peer(s) inativo(s) mais antigo(s)
  const projectedUsedAfterStale = Math.max(0, usedIps.size - toRevoke.length);
  if (projectedUsedAfterStale >= poolCapacity && remainingRecent.length > 0) {
    const needed = projectedUsedAfterStale - poolCapacity + 1;
    toRevoke.push(...remainingRecent.slice(0, needed));
  }

  const revokedPeerIds: string[] = [];
  for (const peer of toRevoke) {
    const res = await db.execute(
      `UPDATE vpn_peers SET status = 'REVOKED', revoked_at = ? WHERE id = ? AND status = 'ACTIVE'`,
      [now, peer.id],
    );
    if (res.changes > 0) {
      revokedPeerIds.push(peer.id);
      usedIps.delete(peer.assigned_ip_v4);
    }
  }

  return { revokedCount: revokedPeerIds.length, revokedPeerIds };
}

export async function allocateOrReuseVpnPeer(
  db: DbExecutor,
  params: {
    deviceId: string;
    tenantId: string;
    server: VpnServerRow;
    clientPublicKey: string;
  },
): Promise<{ id: string; assigned_ip_v4: string; assigned_ip_v6: string }> {
  const existing = await db.queryOne<{
    id: string;
    assigned_ip_v4: string;
    assigned_ip_v6: string;
    client_public_key: string;
  }>(
    `SELECT id, assigned_ip_v4, assigned_ip_v6, client_public_key
     FROM vpn_peers
     WHERE tenant_id = ? AND device_id = ? AND vpn_server_id = ? AND status = 'ACTIVE'
     LIMIT 1`,
    [params.tenantId, params.deviceId, params.server.id],
  );

  if (existing) {
    if (existing.client_public_key !== params.clientPublicKey) {
      await db.execute('UPDATE vpn_peers SET client_public_key = ? WHERE id = ?', [
        params.clientPublicKey,
        existing.id,
      ]);
    }
    return {
      id: existing.id,
      assigned_ip_v4: existing.assigned_ip_v4,
      assigned_ip_v6: existing.assigned_ip_v6,
    };
  }

  const activeServerPeers = await db.query<{ assigned_ip_v4: string }>(
    `SELECT assigned_ip_v4 FROM vpn_peers WHERE vpn_server_id = ? AND status = 'ACTIVE'`,
    [params.server.id],
  );
  const usedIps = new Set(activeServerPeers.map((p) => p.assigned_ip_v4));

  // [v4.3.2 P0-5] Reciclagem proativa quando restarem < 30 IPs livres (e antes de falhar com VPN_SUBNET_EXHAUSTED)
  if (IPV4_SUBNET_POOL_SIZE - usedIps.size < PROACTIVE_RECYCLE_FREE_THRESHOLD) {
    await recycleInactiveVpnPeers(db, params.server.id, usedIps);
  }

  const { v4, v6 } = allocateIpPair(params.server.subnet_cidr, usedIps);

  const peerId = randomId();
  await db.execute(
    `INSERT INTO vpn_peers (
      id, device_id, tenant_id, vpn_server_id, client_public_key,
      assigned_ip_v4, assigned_ip_v6, status, created_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, NULL)`,
    [peerId, params.deviceId, params.tenantId, params.server.id, params.clientPublicKey, v4, v6, nowIso()],
  );

  return { id: peerId, assigned_ip_v4: v4, assigned_ip_v6: v6 };
}

export async function revokeDeviceVpnAccess(
  db: DbExecutor,
  tenantId: string,
  deviceId: string,
  endReason: string,
): Promise<{ closedSessions: number; revokedPeers: number; disabledPolicies: number }> {
  const now = nowIso();

  const openSessions = await db.query<{ id: string; vpn_server_id: string }>(
    `SELECT id, vpn_server_id FROM vpn_sessions WHERE tenant_id = ? AND device_id = ? AND ended_at IS NULL`,
    [tenantId, deviceId],
  );

  for (const s of openSessions) {
    await db.execute(
      `UPDATE vpn_sessions SET ended_at = ?, end_reason = ? WHERE id = ?`,
      [now, endReason, s.id],
    );
    await db.execute(
      `UPDATE vpn_servers SET active_devices_count = CASE WHEN active_devices_count > 0 THEN active_devices_count - 1 ELSE 0 END WHERE id = ?`,
      [s.vpn_server_id],
    );
  }

  const revoked = await db.execute(
    `UPDATE vpn_peers SET status = 'REVOKED', revoked_at = ? WHERE tenant_id = ? AND device_id = ? AND status = 'ACTIVE'`,
    [now, tenantId, deviceId],
  );

  const disabled = await db.execute(
    `UPDATE vpn_app_policies SET enabled = ?, updated_at = ? WHERE tenant_id = ? AND device_id = ? AND enabled = ?`,
    [false, now, tenantId, deviceId, true],
  );

  await db.execute(
    `UPDATE devices SET vpn_status = 'OFF', updated_at = ? WHERE id = ? AND tenant_id = ?`,
    [now, deviceId, tenantId],
  );

  return {
    closedSessions: openSessions.length,
    revokedPeers: revoked.changes,
    disabledPolicies: disabled.changes,
  };
}
