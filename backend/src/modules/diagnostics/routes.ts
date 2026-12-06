import crypto from 'node:crypto';
import { asBool, asNumber, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import { sendJson, type MiniRouter } from '../../shared/http.js';
import {
  authenticateDevice,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  type AuthenticatedDevice,
} from '../auth/guard.js';
import { CLEAN_REPORT_EVENT_TYPE, getDeviceCleanHistory } from '../cleaner/service.js';
import { reconcileStaleDevicesOffline } from '../commercial/service.js';
import { formatSignedVpnPolicyForApi, reconcileObservedTvAppCertInVpnPolicy, type VpnPolicyDbRow } from '../vpn/policy.js';
import {
  analyzeDeviceDiagnostics,
  LATEST_FIREVPN_VERSION,
  LATEST_FIREVPN_VERSION_CODE,
  LATEST_LAUNCHER_VERSION,
  LATEST_LAUNCHER_VERSION_CODE,
  normalizeDeviceType,
  normalizeDiagnosticsReportPayload,
  normalizeVpnOperationMode,
  parseVpnPolicyMetaForDiagnostics,
  type DeviceDiagnosticsAnalysis,
  type DeviceStorageTopApp,
  type NormalizedDiagnosticsSnapshotPayload,
} from './analyzer.js';
import { activateSupportFastPoll, isSupportFastPollActive } from './fast-poll.js';

export const MAX_DIAGNOSTICS_REPORT_BYTES = 256 * 1024;
const SPEEDTEST_MAX_BYTES = 1_048_576; // 1 MB
const SPEEDTEST_MIN_BYTES = 16_384; // 16 KB
const MAX_SNAPSHOTS_PER_DEVICE = 20;

// Buffer pseudo-aleatório incompressível de 1 MB pré-alocado 1x (zero overhead por requisição!)
const SPEEDTEST_CHUNK_BUFFER = crypto.randomBytes(SPEEDTEST_MAX_BYTES);

async function buildDeviceDiagnosticsResponse(
  app: AppContext,
  device: Record<string, unknown>,
  tenantId: string,
): Promise<Record<string, unknown>> {
  const deviceId = String(device.id);
  const now = Date.now();
  const sevenDaysAgoIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [
    capabilities,
    linkedCustomer,
    license,
    vpnPolicyRow,
    latestSnapshotRow,
    recentHeartbeats,
    oldest7dHeartbeat,
    recentCommands,
    recentConnectivityEvents,
    recentVpnSessions,
    openAlerts,
    cleanHistory,
  ] = await Promise.all([
    app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM device_capabilities WHERE device_id = ? AND tenant_id = ?',
      [deviceId, tenantId],
    ),
    typeof device.customer_id === 'string' && device.customer_id
      ? app.db.queryOne<{ name: string; tv_username: string | null }>(
          'SELECT name, tv_username FROM customers WHERE id = ? AND tenant_id = ?',
          [device.customer_id, tenantId],
        )
      : Promise.resolve(null),
    app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM licenses WHERE device_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT 1',
      [deviceId, tenantId],
    ),
    app.db.queryOne<VpnPolicyDbRow>(
      'SELECT * FROM vpn_app_policies WHERE device_id = ? AND tenant_id = ? AND enabled = ? ORDER BY policy_version DESC LIMIT 1',
      [deviceId, tenantId, true],
    ),
    app.db.queryOne<{
      id: string;
      device_id: string;
      tenant_id: string;
      triggered_by: string;
      payload_json: unknown;
      summary_json: unknown;
      created_at: string | Date;
    }>(
      `SELECT id, device_id, tenant_id, triggered_by, payload_json, summary_json, created_at
       FROM device_diagnostic_snapshots
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [tenantId, deviceId],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT id, state, is_playing, network_type, wifi_rssi, vpn_active, ram_free_mb, storage_free_mb, rx_bytes, tx_bytes, reported_at
       FROM device_heartbeats
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY reported_at DESC LIMIT 20`,
      [tenantId, deviceId],
    ),
    app.db.queryOne<Record<string, unknown>>(
      `SELECT id, state, is_playing, network_type, wifi_rssi, vpn_active, ram_free_mb, storage_free_mb, rx_bytes, tx_bytes, reported_at
       FROM device_heartbeats
       WHERE tenant_id = ? AND device_id = ? AND reported_at >= ? AND storage_free_mb IS NOT NULL AND storage_free_mb > 0
       ORDER BY reported_at ASC LIMIT 1`,
      [tenantId, deviceId, sevenDaysAgoIso],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT id, command_type, status, payload_json, result_json, created_at, executed_at, expires_at
       FROM remote_commands
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY created_at DESC LIMIT 20`,
      [tenantId, deviceId],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT id, previous_state, new_state, reason_code, direct_ok, vpn_active, details_json, occurred_at
       FROM connectivity_events
       WHERE tenant_id = ? AND device_id = ? AND reason_code != ?
       ORDER BY occurred_at DESC LIMIT 20`,
      [tenantId, deviceId, CLEAN_REPORT_EVENT_TYPE],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT vs.id, vs.vpn_server_id, s.name AS vpn_server_name, vs.trigger_reason,
              vs.started_at, vs.ended_at, vs.end_reason, vs.rx_bytes, vs.tx_bytes, vs.recovery_confirmed
       FROM vpn_sessions vs
       LEFT JOIN vpn_servers s ON s.id = vs.vpn_server_id
       WHERE vs.tenant_id = ? AND vs.device_id = ?
       ORDER BY vs.started_at DESC LIMIT 10`,
      [tenantId, deviceId],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT id, severity, category, title, message, occurrence_count, status, first_seen_at, last_seen_at
       FROM alerts
       WHERE tenant_id = ? AND device_id = ? AND status != 'RESOLVED'
       ORDER BY last_seen_at DESC LIMIT 20`,
      [tenantId, deviceId],
    ),
    getDeviceCleanHistory(app.db, deviceId, tenantId),
  ]);

  // Busca versão atual no catálogo do App de TV vinculado
  let catalogTvApp: {
    package_name: string;
    name: string;
    latest_version_name: string | null;
    latest_version_code: number | null;
    cert_sha256: string | null;
  } | null = null;
  const tvPkg = typeof device.tv_app_package === 'string' && device.tv_app_package.trim()
    ? device.tv_app_package.trim()
    : null;
  if (tvPkg) {
    const appRow = await app.db.queryOne<{
      id: string;
      name: string;
      package_name: string;
      version_name: string | null;
      version_code: number | null;
      cert_sha256: string | null;
    }>(
      `SELECT a.id, a.name, a.package_name, av.version_name, av.version_code, av.cert_sha256
       FROM applications a
       LEFT JOIN application_versions av ON av.application_id = a.id AND av.status = 'ACTIVE'
       WHERE a.tenant_id = ? AND LOWER(a.package_name) = LOWER(?) AND a.status = 'ACTIVE'
       ORDER BY av.version_code DESC, av.created_at DESC
       LIMIT 1`,
      [tenantId, tvPkg],
    );
    if (appRow) {
      catalogTvApp = {
        package_name: appRow.package_name,
        name: appRow.name,
        latest_version_name: appRow.version_name ?? null,
        latest_version_code: appRow.version_code !== null && appRow.version_code !== undefined
          ? asNumber(appRow.version_code, 0) || null
          : null,
        cert_sha256: appRow.cert_sha256 ?? null,
      };
    }
  }

  const formattedHeartbeats = recentHeartbeats.map((hb) => ({
    id: String(hb.id),
    state: String(hb.state ?? 'UNKNOWN'),
    is_playing: asBool(hb.is_playing),
    network_type: String(hb.network_type ?? 'UNKNOWN'),
    wifi_rssi: hb.wifi_rssi !== null && hb.wifi_rssi !== undefined ? asNumber(hb.wifi_rssi, 0) : null,
    vpn_active: asBool(hb.vpn_active),
    ram_free_mb: hb.ram_free_mb !== null && hb.ram_free_mb !== undefined ? asNumber(hb.ram_free_mb, 0) : null,
    storage_free_mb:
      hb.storage_free_mb !== null && hb.storage_free_mb !== undefined
        ? asNumber(hb.storage_free_mb, 0)
        : null,
    rx_bytes: asNumber(hb.rx_bytes, 0),
    tx_bytes: asNumber(hb.tx_bytes, 0),
    reported_at: toIsoStringSafe(hb.reported_at),
  }));

  const heartbeatsForAnalysis = [...formattedHeartbeats];
  if (oldest7dHeartbeat && !heartbeatsForAnalysis.some((h) => h.id === String(oldest7dHeartbeat.id))) {
    heartbeatsForAnalysis.push({
      id: String(oldest7dHeartbeat.id),
      state: String(oldest7dHeartbeat.state ?? 'UNKNOWN'),
      is_playing: asBool(oldest7dHeartbeat.is_playing),
      network_type: String(oldest7dHeartbeat.network_type ?? 'UNKNOWN'),
      wifi_rssi:
        oldest7dHeartbeat.wifi_rssi !== null && oldest7dHeartbeat.wifi_rssi !== undefined
          ? asNumber(oldest7dHeartbeat.wifi_rssi, 0)
          : null,
      vpn_active: asBool(oldest7dHeartbeat.vpn_active),
      ram_free_mb:
        oldest7dHeartbeat.ram_free_mb !== null && oldest7dHeartbeat.ram_free_mb !== undefined
          ? asNumber(oldest7dHeartbeat.ram_free_mb, 0)
          : null,
      storage_free_mb:
        oldest7dHeartbeat.storage_free_mb !== null && oldest7dHeartbeat.storage_free_mb !== undefined
          ? asNumber(oldest7dHeartbeat.storage_free_mb, 0)
          : null,
      rx_bytes: asNumber(oldest7dHeartbeat.rx_bytes, 0),
      tx_bytes: asNumber(oldest7dHeartbeat.tx_bytes, 0),
      reported_at: toIsoStringSafe(oldest7dHeartbeat.reported_at),
    });
  }

  const formattedCommands = recentCommands.map((cmd) => ({
    id: String(cmd.id),
    command_type: String(cmd.command_type),
    status: String(cmd.status),
    payload: parseJsonSafe<Record<string, unknown>>(cmd.payload_json, {}),
    result: parseJsonSafe<Record<string, unknown> | null>(cmd.result_json, null),
    created_at: toIsoStringSafe(cmd.created_at),
    executed_at: cmd.executed_at ? toIsoStringSafe(cmd.executed_at) : null,
    expires_at: toIsoStringSafe(cmd.expires_at),
  }));

  const formattedConnectivityEvents = recentConnectivityEvents.map((ev) => ({
    id: String(ev.id),
    previous_state: String(ev.previous_state ?? ''),
    new_state: String(ev.new_state ?? ''),
    reason_code: String(ev.reason_code ?? ''),
    direct_ok: asBool(ev.direct_ok),
    vpn_active: asBool(ev.vpn_active),
    details: parseJsonSafe<Record<string, unknown>>(ev.details_json, {}),
    occurred_at: toIsoStringSafe(ev.occurred_at),
  }));

  const parsedLatestSnapshotPayload = latestSnapshotRow
    ? parseJsonSafe<NormalizedDiagnosticsSnapshotPayload | null>(latestSnapshotRow.payload_json, null)
    : null;

  const parsedQuarantinedPackages = parseJsonSafe<string[]>(device.quarantined_packages_json, []);
  const parsedStorageTopApps = parseJsonSafe<DeviceStorageTopApp[]>(device.storage_top_apps_json, []);

  const deviceType = normalizeDeviceType(device.device_type);
  const vpnOperationMode = normalizeVpnOperationMode(device.vpn_operation_mode);

  const analysis = analyzeDeviceDiagnostics({
    device: {
      id: deviceId,
      device_type: deviceType,
      vpn_operation_mode: vpnOperationMode,
      alias: (device.alias as string | null) ?? null,
      customer_name: linkedCustomer?.name ?? null,
      model: (device.model as string | null) ?? null,
      android_version: (device.android_version as string | null) ?? null,
      api_level: device.api_level !== null && device.api_level !== undefined ? asNumber(device.api_level, 0) : null,
      abi: (device.abi as string | null) ?? null,
      ram_mb: device.ram_mb !== null && device.ram_mb !== undefined ? asNumber(device.ram_mb, 0) : null,
      storage_total_mb:
        device.storage_total_mb !== null && device.storage_total_mb !== undefined
          ? asNumber(device.storage_total_mb, 0)
          : null,
      storage_free_mb:
        device.storage_free_mb !== null && device.storage_free_mb !== undefined
          ? asNumber(device.storage_free_mb, 0)
          : null,
      launcher_version: (device.launcher_version as string | null) ?? null,
      tv_app_package: tvPkg,
      tv_app_version: (device.tv_app_version as string | null) ?? null,
      tv_app_cert_sha256: (device.tv_app_cert_sha256 as string | null) ?? null,
      is_default_home:
        device.is_default_home !== null && device.is_default_home !== undefined
          ? asBool(device.is_default_home)
          : null,
      install_non_market_apps:
        device.install_non_market_apps !== null && device.install_non_market_apps !== undefined
          ? asNumber(device.install_non_market_apps, -1)
          : null,
      online_status: (device.online_status as string | null) ?? null,
      vpn_status: (device.vpn_status as string | null) ?? null,
      direct_ok: asBool(device.direct_ok),
      launcher_locked: asBool(device.launcher_locked),
      last_seen_at: (device.last_seen_at as string | Date | null) ?? null,
      last_config_sync_at: (device.last_config_sync_at as string | Date | null) ?? null,
      accessibility_enabled:
        device.accessibility_enabled !== null && device.accessibility_enabled !== undefined
          ? asBool(device.accessibility_enabled)
          : null,
      usage_stats_enabled:
        device.usage_stats_enabled !== null && device.usage_stats_enabled !== undefined
          ? asBool(device.usage_stats_enabled)
          : null,
      quarantine_enabled: asBool(device.quarantine_enabled),
      quarantined_packages: parsedQuarantinedPackages,
      quarantine_blocks_count: asNumber(device.quarantine_blocks_count, 0),
      dns_shield_enabled: asBool(device.dns_shield_enabled),
      storage_top_apps: parsedStorageTopApps,
    },
    capabilities: capabilities
      ? {
          is_device_owner: asBool(capabilities.is_device_owner),
          has_vpn_service: asBool(capabilities.has_vpn_service),
          supports_per_app_vpn: asBool(capabilities.supports_per_app_vpn),
        }
      : null,
    license: license
      ? {
          status: String(license.status ?? ''),
          expires_at: (license.expires_at as string | Date | null) ?? null,
        }
      : null,
    vpnPolicy: parseVpnPolicyMetaForDiagnostics(
      vpnPolicyRow ? (vpnPolicyRow as unknown as Record<string, unknown>) : null,
    ),
    catalogTvApp,
    latestSnapshot: parsedLatestSnapshotPayload,
    recentHeartbeats: heartbeatsForAnalysis,
    recentCommands: formattedCommands,
    recentConnectivityEvents: formattedConnectivityEvents,
    latestCleanReport: cleanHistory.latest_report,
    nowMs: now,
  });

  const latestSnapshot = latestSnapshotRow
    ? {
        id: latestSnapshotRow.id,
        device_id: latestSnapshotRow.device_id,
        triggered_by: latestSnapshotRow.triggered_by,
        payload: parsedLatestSnapshotPayload,
        payload_json:
          typeof latestSnapshotRow.payload_json === 'string'
            ? latestSnapshotRow.payload_json
            : JSON.stringify(parsedLatestSnapshotPayload ?? {}),
        summary: parseJsonSafe<Record<string, unknown>>(latestSnapshotRow.summary_json, analysis as unknown as Record<string, unknown>),
        created_at: toIsoStringSafe(latestSnapshotRow.created_at),
      }
    : null;

  return {
    device: {
      ...device,
      device_type: deviceType,
      vpn_operation_mode: vpnOperationMode,
      direct_ok: asBool(device.direct_ok),
      launcher_locked: asBool(device.launcher_locked),
      device_owner_active: asBool(capabilities?.is_device_owner),
      is_default_home:
        device.is_default_home !== null && device.is_default_home !== undefined
          ? asBool(device.is_default_home)
          : null,
      install_non_market_apps:
        device.install_non_market_apps !== null && device.install_non_market_apps !== undefined
          ? asNumber(device.install_non_market_apps, -1)
          : null,
      last_seen_at: device.last_seen_at ? toIsoStringSafe(device.last_seen_at) : null,
      last_config_sync_at: device.last_config_sync_at
        ? toIsoStringSafe(device.last_config_sync_at)
        : null,
      locked_at: device.locked_at ? toIsoStringSafe(device.locked_at) : null,
      accessibility_enabled: asBool(device.accessibility_enabled),
      usage_stats_enabled: asBool(device.usage_stats_enabled),
      quarantine_enabled: asBool(device.quarantine_enabled),
      quarantined_packages: parsedQuarantinedPackages,
      quarantine_blocks_count: asNumber(device.quarantine_blocks_count, 0),
      dns_shield_enabled: asBool(device.dns_shield_enabled),
      storage_top_apps: parsedStorageTopApps,
      customer_name: linkedCustomer?.name ?? null,
      customer_tv_username: linkedCustomer?.tv_username ?? null,
      capabilities: capabilities
        ? {
            ...capabilities,
            has_vpn_service: asBool(capabilities.has_vpn_service),
            supports_per_app_vpn: asBool(capabilities.supports_per_app_vpn),
            shared_uid_risk: asBool(capabilities.shared_uid_risk),
            has_gms: asBool(capabilities.has_gms),
            is_device_owner: asBool(capabilities.is_device_owner),
            adb_wifi_supported: asBool(capabilities.adb_wifi_supported),
            ethernet_available: asBool(capabilities.ethernet_available),
          }
        : null,
      license,
      vpn_policy: vpnPolicyRow ? formatSignedVpnPolicyForApi(vpnPolicyRow) : null,
      catalog_tv_app: catalogTvApp,
    },
    support_fast_poll_active: isSupportFastPollActive(deviceId),
    latest_launcher_version: LATEST_LAUNCHER_VERSION,
    latest_launcher_version_code: LATEST_LAUNCHER_VERSION_CODE,
    latest_firevpn_version: LATEST_FIREVPN_VERSION,
    latest_firevpn_version_code: LATEST_FIREVPN_VERSION_CODE,
    latest_snapshot: latestSnapshot,
    recent_heartbeats: formattedHeartbeats,
    recent_commands: formattedCommands,
    recent_connectivity_events: formattedConnectivityEvents,
    recent_vpn_sessions: recentVpnSessions.map((s) => ({
      ...s,
      recovery_confirmed: asBool(s.recovery_confirmed),
      started_at: toIsoStringSafe(s.started_at),
      ended_at: s.ended_at ? toIsoStringSafe(s.ended_at) : null,
    })),
    open_alerts: openAlerts.map((a) => ({
      ...a,
      occurrence_count: asNumber(a.occurrence_count, 1),
      first_seen_at: toIsoStringSafe(a.first_seen_at),
      last_seen_at: toIsoStringSafe(a.last_seen_at),
    })),
    latest_clean_report: cleanHistory.latest_report,
    analysis,
  };
}

/**
 * Persiste um snapshot de diagnóstico do Raio-X Remoto para um dispositivo autenticado,
 * atualiza colunas de saúde/blindagem em `devices`, alimenta `network_diagnostics`, reconcilia
 * certificado do App de TV, mantém retenção de 20 snapshots e emite alerta proativo se necessário.
 * Reutilizado por `POST /api/v1/device/diagnostics-report` e `POST /api/v1/device/help-request`.
 */
export async function persistDeviceDiagnosticsReport(
  app: AppContext,
  dev: AuthenticatedDevice,
  rawBodyObj: Record<string, unknown>,
  ip: string,
  opts: { defaultTriggeredBy?: string } = {},
): Promise<{
  snapshot_id: string;
  summary: DeviceDiagnosticsAnalysis;
  payload: NormalizedDiagnosticsSnapshotPayload;
}> {
  const now = nowIso();
  const normalizedInput =
    opts.defaultTriggeredBy &&
    (rawBodyObj.triggered_by === undefined ||
      rawBodyObj.triggered_by === null ||
      String(rawBodyObj.triggered_by).trim() === '')
      ? { ...rawBodyObj, triggered_by: opts.defaultTriggeredBy }
      : rawBodyObj;
  const payload = normalizeDiagnosticsReportPayload(normalizedInput, now);

  const hasExplicitQuarantinedPackages =
    Object.prototype.hasOwnProperty.call(rawBodyObj, 'quarantined_packages') ||
    (rawBodyObj.shield &&
      typeof rawBodyObj.shield === 'object' &&
      !Array.isArray(rawBodyObj.shield) &&
      Object.prototype.hasOwnProperty.call(rawBodyObj.shield, 'quarantined_packages'));
  const hasExplicitStorageTopApps =
    Object.prototype.hasOwnProperty.call(rawBodyObj, 'storage_top_apps') ||
    (rawBodyObj.hardware &&
      typeof rawBodyObj.hardware === 'object' &&
      !Array.isArray(rawBodyObj.hardware) &&
      Object.prototype.hasOwnProperty.call(rawBodyObj.hardware, 'storage_top_apps')) ||
    (rawBodyObj.system &&
      typeof rawBodyObj.system === 'object' &&
      !Array.isArray(rawBodyObj.system) &&
      Object.prototype.hasOwnProperty.call(rawBodyObj.system, 'storage_top_apps'));

  // 1. Atualiza campos de saúde e blindagem v5.0.0+ em `devices`
  await app.db.execute(
    `UPDATE devices
     SET tv_app_cert_sha256 = COALESCE(?, tv_app_cert_sha256),
         is_default_home = COALESCE(?, is_default_home),
         install_non_market_apps = COALESCE(?, install_non_market_apps),
         local_ip = COALESCE(?, local_ip),
         ram_mb = COALESCE(?, ram_mb),
         storage_total_mb = COALESCE(?, storage_total_mb),
         storage_free_mb = COALESCE(?, storage_free_mb),
         tv_app_package = COALESCE(?, tv_app_package),
         tv_app_version = COALESCE(?, tv_app_version),
         launcher_version = COALESCE(?, launcher_version),
         android_version = COALESCE(?, android_version),
         api_level = COALESCE(?, api_level),
         public_ip = COALESCE(?, public_ip),
         accessibility_enabled = COALESCE(?, accessibility_enabled),
         usage_stats_enabled = COALESCE(?, usage_stats_enabled),
         quarantine_enabled = COALESCE(?, quarantine_enabled),
         quarantined_packages_json = COALESCE(?, quarantined_packages_json),
         quarantine_blocks_count = COALESCE(?, quarantine_blocks_count),
         dns_shield_enabled = COALESCE(?, dns_shield_enabled),
         storage_top_apps_json = COALESCE(?, storage_top_apps_json),
         last_seen_at = ?,
         updated_at = ?
     WHERE id = ? AND tenant_id = ?`,
    [
      payload.tv_app_cert_sha256,
      payload.is_default_home,
      payload.install_non_market_apps,
      payload.local_ip,
      payload.ram_total_mb && payload.ram_total_mb > 0 ? payload.ram_total_mb : null,
      payload.storage_total_mb && payload.storage_total_mb > 0 ? payload.storage_total_mb : null,
      payload.storage_free_mb !== null && payload.storage_free_mb >= 0 ? payload.storage_free_mb : null,
      payload.tv_app_package,
      payload.tv_app_version,
      payload.launcher_version,
      payload.android_version,
      payload.api_level,
      ip || null,
      payload.accessibility_enabled ?? null,
      payload.usage_stats_enabled ?? null,
      payload.quarantine_enabled ?? null,
      hasExplicitQuarantinedPackages ? JSON.stringify(payload.quarantined_packages ?? []) : null,
      payload.quarantine_blocks_count ?? null,
      payload.dns_shield_enabled ?? null,
      hasExplicitStorageTopApps ? JSON.stringify(payload.storage_top_apps ?? []) : null,
      now,
      now,
      dev.deviceId,
      dev.tenantId,
    ],
  );

  if (payload.is_device_owner !== null) {
    await app.db.execute(
      `UPDATE device_capabilities SET is_device_owner = ?, updated_at = ?
       WHERE device_id = ? AND tenant_id = ?`,
      [payload.is_device_owner, now, dev.deviceId, dev.tenantId],
    );
  }

  // 2. Alimenta `network_diagnostics` com dados reais de rede/latência/DNS
  await app.db.execute(
    `INSERT INTO network_diagnostics (
      id, device_id, tenant_id, network_type, dns_ok, internet_ok, tv_endpoint_ok,
      direct_latency_ms, vpn_latency_ms, diagnosis_code, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      randomId(),
      dev.deviceId,
      dev.tenantId,
      payload.network_type,
      payload.dns_ok ?? false,
      payload.internet_ok ?? (payload.dns_ok ?? false),
      payload.tv_endpoint_ok ?? (payload.vpn_state === 'DIRECT_OK'),
      payload.server_latency_ms,
      payload.vpn_reason_code ?? payload.vpn_state ?? 'DIAGNOSTICS_SNAPSHOT',
      now,
    ],
  );

  // 3. Reconciliação segura de certificado do App de TV autorizado
  if (payload.tv_app_cert_sha256 && payload.tv_app_package) {
    await reconcileObservedTvAppCertInVpnPolicy(app, app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      packageName: payload.tv_app_package,
      observedCertSha256: payload.tv_app_cert_sha256,
      ipAddress: ip,
    });
  }

  // 4. Roda analyzer.ts com o snapshot recém-recebido + histórico do aparelho
  const deviceRow = await app.db.queryOne<Record<string, unknown>>(
    'SELECT * FROM devices WHERE id = ? AND tenant_id = ?',
    [dev.deviceId, dev.tenantId],
  );
  const fullDiag = deviceRow
    ? await buildDeviceDiagnosticsResponse(app, deviceRow, dev.tenantId)
    : null;

  const freshAnalysis = deviceRow
    ? analyzeDeviceDiagnostics({
        device: {
          id: dev.deviceId,
          device_type: normalizeDeviceType(deviceRow.device_type),
          vpn_operation_mode: normalizeVpnOperationMode(deviceRow.vpn_operation_mode),
          alias: (deviceRow.alias as string | null) ?? null,
          model: (deviceRow.model as string | null) ?? null,
          android_version: payload.android_version ?? ((deviceRow.android_version as string | null) ?? null),
          api_level:
            payload.api_level ??
            (deviceRow.api_level !== null && deviceRow.api_level !== undefined
              ? asNumber(deviceRow.api_level, 0)
              : null),
          abi: (deviceRow.abi as string | null) ?? null,
          ram_mb:
            payload.ram_total_mb ??
            (deviceRow.ram_mb !== null && deviceRow.ram_mb !== undefined
              ? asNumber(deviceRow.ram_mb, 0)
              : null),
          storage_total_mb:
            payload.storage_total_mb ??
            (deviceRow.storage_total_mb !== null && deviceRow.storage_total_mb !== undefined
              ? asNumber(deviceRow.storage_total_mb, 0)
              : null),
          storage_free_mb:
            payload.storage_free_mb ??
            (deviceRow.storage_free_mb !== null && deviceRow.storage_free_mb !== undefined
              ? asNumber(deviceRow.storage_free_mb, 0)
              : null),
          launcher_version:
            payload.launcher_version ?? ((deviceRow.launcher_version as string | null) ?? null),
          tv_app_package:
            payload.tv_app_package ?? ((deviceRow.tv_app_package as string | null) ?? null),
          tv_app_version:
            payload.tv_app_version ?? ((deviceRow.tv_app_version as string | null) ?? null),
          tv_app_cert_sha256:
            payload.tv_app_cert_sha256 ?? ((deviceRow.tv_app_cert_sha256 as string | null) ?? null),
          is_default_home: payload.is_default_home,
          install_non_market_apps: payload.install_non_market_apps,
          online_status: (deviceRow.online_status as string | null) ?? 'ONLINE',
          vpn_status: (deviceRow.vpn_status as string | null) ?? 'OFF',
          direct_ok: asBool(deviceRow.direct_ok),
          launcher_locked: asBool(deviceRow.launcher_locked),
          last_seen_at: now,
          accessibility_enabled:
            payload.accessibility_enabled ?? asBool(deviceRow.accessibility_enabled),
          usage_stats_enabled: payload.usage_stats_enabled ?? asBool(deviceRow.usage_stats_enabled),
          quarantine_enabled: payload.quarantine_enabled ?? asBool(deviceRow.quarantine_enabled),
          quarantined_packages: hasExplicitQuarantinedPackages
            ? payload.quarantined_packages ?? []
            : parseJsonSafe<string[]>(deviceRow.quarantined_packages_json, []),
          quarantine_blocks_count:
            payload.quarantine_blocks_count ?? asNumber(deviceRow.quarantine_blocks_count, 0),
          dns_shield_enabled: payload.dns_shield_enabled ?? asBool(deviceRow.dns_shield_enabled),
          storage_top_apps: hasExplicitStorageTopApps
            ? payload.storage_top_apps ?? []
            : parseJsonSafe<DeviceStorageTopApp[]>(deviceRow.storage_top_apps_json, []),
        },
        latestSnapshot: payload,
        recentHeartbeats: (fullDiag?.recent_heartbeats as Array<Record<string, unknown>> | undefined) ?? [],
        recentCommands:
          (fullDiag?.recent_commands as
            | Array<{
                command_type: string;
                status: string;
                result?: Record<string, unknown> | null;
                created_at?: string;
              }>
            | undefined) ?? [],
        recentConnectivityEvents:
          (fullDiag?.recent_connectivity_events as Array<Record<string, unknown>> | undefined) ?? [],
        latestCleanReport: (fullDiag?.latest_clean_report as never) ?? null,
      })
    : analyzeDeviceDiagnostics({
        device: { id: dev.deviceId, last_seen_at: now },
        latestSnapshot: payload,
      });

  const snapshotId = randomId();
  await app.db.execute(
    `INSERT INTO device_diagnostic_snapshots (
      id, tenant_id, device_id, triggered_by, payload_json, summary_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      snapshotId,
      dev.tenantId,
      dev.deviceId,
      payload.triggered_by,
      JSON.stringify(payload),
      JSON.stringify(freshAnalysis),
      now,
    ],
  );

  // Retenção automática: mantém os últimos 20 snapshots por aparelho
  const oldSnapshots = await app.db.query<{ id: string }>(
    `SELECT id FROM device_diagnostic_snapshots
     WHERE tenant_id = ? AND device_id = ?
     ORDER BY created_at DESC LIMIT 100 OFFSET ?`,
    [dev.tenantId, dev.deviceId, MAX_SNAPSHOTS_PER_DEVICE],
  );
  for (const old of oldSnapshots) {
    await app.db.execute(
      'DELETE FROM device_diagnostic_snapshots WHERE id = ? AND tenant_id = ?',
      [old.id, dev.tenantId],
    );
  }

  // Alerta proativo se o Raio-X encontrou firmware comprometido ou parasitas
  if (payload.firmware_compromise_signals.length > 0 || payload.active_parasites.length > 0) {
    await upsertGroupedAlert(app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      severity: 'CRITICAL',
      category: 'DEVICE_DIAGNOSTICS_SECURITY',
      fingerprint: `diag_security:${dev.deviceId}`,
      title: 'Raio-X detectou parasitas ou sinais de firmware comprometido',
      message: [
        payload.active_parasites.length > 0
          ? `Parasitas ativos: ${payload.active_parasites.join(', ')}`
          : null,
        payload.firmware_compromise_signals.length > 0
          ? `Firmware comprometido: ${payload.firmware_compromise_signals.join(', ')}`
          : null,
      ]
        .filter(Boolean)
        .join(' | '),
      webhookUrl: app.config.alertWebhookUrl,
    });
  }

  return {
    snapshot_id: snapshotId,
    summary: freshAnalysis,
    payload,
  };
}

export function registerDiagnosticsRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // GET /api/v1/device/speedtest-chunk (auth por device token, cap 1 MB, 1x/60s)
  // ===========================================================================
  router.get('/api/v1/device/speedtest-chunk', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    app.rateLimiter.check(`speedtest-chunk:${dev.deviceId}`, 1, 60_000);

    const rawBytesParam = ctx.query.get('bytes');
    let requestedBytes = SPEEDTEST_MAX_BYTES;
    if (rawBytesParam !== null && rawBytesParam.trim() !== '') {
      const parsed = Number(rawBytesParam);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new BadRequestError('Parâmetro bytes inválido para teste de velocidade.', 'VALIDATION_ERROR');
      }
      requestedBytes = Math.min(SPEEDTEST_MAX_BYTES, Math.max(SPEEDTEST_MIN_BYTES, Math.floor(parsed)));
    }

    const slice = SPEEDTEST_CHUNK_BUFFER.subarray(0, requestedBytes);
    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', 'application/octet-stream');
    ctx.res.setHeader('Content-Length', slice.length);
    ctx.res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    ctx.res.setHeader('Pragma', 'no-cache');
    ctx.res.setHeader('X-Content-Type-Options', 'nosniff');
    ctx.res.setHeader('X-Speedtest-Bytes', String(slice.length));
    ctx.res.end(slice);
  });

  // ===========================================================================
  // POST /api/v1/device/diagnostics-report (auth por device token)
  // ===========================================================================
  router.post('/api/v1/device/diagnostics-report', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    app.rateLimiter.check(`diag-report:${dev.deviceId}`, 12, 60_000);

    if (ctx.rawBody.length > MAX_DIAGNOSTICS_REPORT_BYTES) {
      throw new BadRequestError(
        'Relatório de diagnóstico excede o limite de 256 KB.',
        'PAYLOAD_TOO_LARGE',
      );
    }

    const persisted = await persistDeviceDiagnosticsReport(app, dev, ctx.body, ctx.ip);

    sendJson(ctx.res, 201, {
      ok: true,
      snapshot_id: persisted.snapshot_id,
      summary: persisted.summary,
    });
  });

  // ===========================================================================
  // GET /api/v1/partner/devices/:id/diagnostics (ativa Fast-Poll 5s por 2 min!)
  // ===========================================================================
  router.get('/api/v1/partner/devices/:id/diagnostics', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await reconcileStaleDevicesOffline(app.db, undefined, partner.tenantId);

    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    // Ativa Modo Suporte Fast-Poll (5s por 2 min) ao abrir o Raio-X!
    activateSupportFastPoll(deviceId);

    const payload = await buildDeviceDiagnosticsResponse(app, device, partner.tenantId);
    sendJson(ctx.res, 200, payload);
  });

  // ===========================================================================
  // GET /api/v1/master/devices/:id/diagnostics (auditoria + Fast-Poll 5s / 2 min!)
  // ===========================================================================
  router.get('/api/v1/master/devices/:id/diagnostics', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    await reconcileStaleDevicesOffline(app.db);

    const device = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!device) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const tenantId = String(device.tenant_id);
    activateSupportFastPoll(deviceId);

    const payload = await buildDeviceDiagnosticsResponse(app, device, tenantId);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'MASTER_VIEW_DEVICE_DIAGNOSTICS',
      entityType: 'device',
      entityId: deviceId,
      justification: String(
        ctx.headers['x-audit-justification'] ?? 'Abertura do Raio-X Remoto da TV Box no Painel Master',
      ),
      ipAddress: ctx.ip,
    });

    sendJson(ctx.res, 200, payload);
  });
}
