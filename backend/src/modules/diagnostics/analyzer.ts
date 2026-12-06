import { asBool, asNumber, parseJsonSafe } from '../../db/types.js';
import { normalizeAndroidCertSha256, toEpochMsSafe } from '../../shared/crypto.js';
import type { CleanReportRecord } from '../cleaner/service.js';

export const LATEST_LAUNCHER_VERSION = '5.1.0';
export const LATEST_LAUNCHER_VERSION_CODE = 50100;
export const LATEST_FIREVPN_VERSION = '1.0.0';
export const LATEST_FIREVPN_VERSION_CODE = 10000;

export type DeviceType = 'TV_BOX_LAUNCHER' | 'FIRESTICK_VPN_ONLY';
export type VpnOperationMode = 'AUTO_ON_BLOCK' | 'FIXED_24H';

export const VALID_DEVICE_TYPES: readonly DeviceType[] = [
  'TV_BOX_LAUNCHER',
  'FIRESTICK_VPN_ONLY',
] as const;

export const VALID_VPN_OPERATION_MODES: readonly VpnOperationMode[] = [
  'AUTO_ON_BLOCK',
  'FIXED_24H',
] as const;

export function normalizeDeviceType(raw: unknown): DeviceType {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return upper === 'FIRESTICK_VPN_ONLY' ? 'FIRESTICK_VPN_ONLY' : 'TV_BOX_LAUNCHER';
}

export function normalizeVpnOperationMode(raw: unknown): VpnOperationMode {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return upper === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK';
}

export type DiagnosticSeverity = 'CRITICAL' | 'WARNING' | 'INFO' | 'OK';
export type DiagnosticOverallStatus = 'OK' | 'WARNING' | 'CRITICAL';
export type DiagnosticActionType =
  | 'RUN_DEVICE_CLEAN'
  | 'ENABLE_TV_VPN'
  | 'UPDATE_LAUNCHER'
  | 'INSTALL_TV_APP'
  | 'UNLOCK_LAUNCHER'
  | 'SYNC_CONFIG'
  | 'COLLECT_DIAGNOSTICS'
  | 'OPEN_ACCESSIBILITY_GUIDE'
  | 'CLEAR_TV_APP_CACHE'
  | 'START_REMOTE_ASSIST'
  | 'ENABLE_DNS_SHIELD'
  | 'QUARANTINE_PARASITES'
  | 'COPY_WHATSAPP'
  | 'NONE';

export interface DeviceStorageTopApp {
  package_name: string;
  label: string;
  total_mb: number;
  app_mb: number | null;
  data_mb: number | null;
  cache_mb: number | null;
  is_system?: boolean;
  is_tv_app?: boolean;
  is_risk?: boolean;
  estimated?: boolean;
  last_used_at?: string | null;
}

export interface IspBlockProbeResult {
  checked_at: string | null;
  system_dns_ok: boolean | null;
  doh_dns_ok: boolean | null;
  dns_hijack_suspected: boolean;
  direct_tv_ok: boolean | null;
  control_plane_ok: boolean | null;
  blocked_endpoints: string[];
  evidence_code: string | null;
  dns_system_ips: string[];
  dns_doh_ips: string[];
  details: string | null;
}

export interface DiagnosticIssue {
  code: string;
  severity: DiagnosticSeverity;
  title: string;
  description: string;
  recommendation: string;
  action_type: DiagnosticActionType;
  action_label: string;
}

export interface DiagnosticThirdPartyApp {
  package_name: string;
  label: string;
  version_name: string;
}

export interface DiagnosticRecentEvent {
  ts: string;
  level: string;
  category: string;
  code: string;
  message: string;
}

export interface NormalizedDiagnosticsSnapshotPayload {
  triggered_by: string;
  collected_at: string;
  command_id: string | null;
  network_type: string;
  wifi_rssi: number | null;
  wifi_link_speed_mbps: number | null;
  wifi_frequency_mhz: number | null;
  local_ip: string | null;
  has_ipv4: boolean | null;
  has_ipv6: boolean | null;
  dns_servers: string[];
  dns_ok: boolean | null;
  internet_ok: boolean | null;
  tv_endpoint_ok: boolean | null;
  server_latency_ms: number | null;
  download_mbps: number | null;
  jitter_ms: number | null;
  third_party_vpn_active: boolean;
  vpn_state: string | null;
  vpn_reason_code: string | null;
  ram_total_mb: number | null;
  ram_free_mb: number | null;
  ram_spoofed: boolean;
  storage_total_mb: number | null;
  storage_free_mb: number | null;
  storage_spoofed: boolean;
  uptime_sec: number | null;
  clock_skew_sec: number | null;
  timezone_id: string | null;
  thermal_celsius: number | null;
  load_avg_1m: number | null;
  is_device_owner: boolean | null;
  is_default_home: boolean | null;
  current_home_package: string | null;
  install_non_market_apps: number | null;
  is_screen_on: boolean | null;
  vpn_permission_granted: boolean | null;
  android_version: string | null;
  api_level: number | null;
  launcher_version: string | null;
  launcher_version_code: number | null;
  tv_app_package: string | null;
  tv_app_installed: boolean | null;
  tv_app_version: string | null;
  tv_app_version_code: number | null;
  tv_app_cert_sha256: string | null;
  third_party_apps: DiagnosticThirdPartyApp[];
  active_parasites: string[];
  system_droppers: string[];
  firmware_compromise_signals: string[];
  recent_events: DiagnosticRecentEvent[];
  accessibility_enabled?: boolean | null;
  usage_stats_enabled?: boolean | null;
  quarantine_enabled?: boolean | null;
  quarantined_packages?: string[];
  quarantine_blocks_count?: number | null;
  dns_shield_enabled?: boolean | null;
  tv_app_self_heal_events?: number | null;
  storage_top_apps?: DeviceStorageTopApp[];
  isp_block_probe?: IspBlockProbeResult | null;
}

export interface DeviceDiagnosticsAnalysis {
  health_score: number;
  overall_status: DiagnosticOverallStatus;
  storage_spoofed: boolean;
  ram_spoofed: boolean;
  storage_drop_percent_7d: number | null;
  whatsapp_summary_text: string;
  issues: DiagnosticIssue[];
}

export interface DiagnosticsAnalyzerInput {
  device: {
    id: string;
    device_type?: string | null;
    vpn_operation_mode?: string | null;
    alias?: string | null;
    customer_name?: string | null;
    model?: string | null;
    android_version?: string | null;
    api_level?: number | null;
    abi?: string | null;
    ram_mb?: number | null;
    storage_total_mb?: number | null;
    storage_free_mb?: number | null;
    launcher_version?: string | null;
    tv_app_package?: string | null;
    tv_app_version?: string | null;
    tv_app_cert_sha256?: string | null;
    is_default_home?: boolean | null;
    install_non_market_apps?: number | null;
    online_status?: string | null;
    vpn_status?: string | null;
    direct_ok?: boolean | null;
    launcher_locked?: boolean | null;
    last_seen_at?: string | Date | null;
    last_config_sync_at?: string | Date | null;
    accessibility_enabled?: boolean | null;
    usage_stats_enabled?: boolean | null;
    quarantine_enabled?: boolean | null;
    quarantined_packages?: string[] | null;
    quarantine_blocks_count?: number | null;
    dns_shield_enabled?: boolean | null;
    storage_top_apps?: DeviceStorageTopApp[] | null;
  };
  capabilities?: {
    is_device_owner?: boolean | null;
    has_vpn_service?: boolean | null;
    supports_per_app_vpn?: boolean | null;
  } | null;
  license?: {
    status?: string | null;
    expires_at?: string | Date | null;
  } | null;
  vpnPolicy?: {
    package_name?: string | null;
    cert_sha256?: string | null;
    diagnostic_endpoints?: string[];
    trusted_cert_sha256s?: string[];
    uses_default_fallback_endpoint?: boolean;
  } | null;
  catalogTvApp?: {
    package_name: string;
    name: string;
    latest_version_name: string | null;
    latest_version_code: number | null;
    cert_sha256: string | null;
  } | null;
  latestSnapshot?: NormalizedDiagnosticsSnapshotPayload | null;
  recentHeartbeats?: Array<{
    state?: string | null;
    network_type?: string | null;
    wifi_rssi?: number | null;
    vpn_active?: unknown;
    ram_free_mb?: number | null;
    storage_free_mb?: number | null;
    reported_at?: string | Date | null;
  }>;
  recentCommands?: Array<{
    command_type: string;
    status: string;
    result?: Record<string, unknown> | null;
    created_at?: string | Date | null;
  }>;
  recentConnectivityEvents?: Array<{
    previous_state?: string | null;
    new_state?: string | null;
    reason_code?: string | null;
    direct_ok?: unknown;
    vpn_active?: unknown;
    occurred_at?: string | Date | null;
  }>;
  latestCleanReport?: CleanReportRecord | null;
  nowMs?: number;
}

const API_LEVEL_ANDROID_NAMES: Record<number, string> = {
  21: 'Android 5.0',
  22: 'Android 5.1',
  23: 'Android 6.0',
  24: 'Android 7.0',
  25: 'Android 7.1',
  26: 'Android 8.0',
  27: 'Android 8.1',
  28: 'Android 9',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
};

export function resolveRealAndroidLabel(apiLevel: number | null | undefined): string | null {
  if (typeof apiLevel !== 'number' || !Number.isFinite(apiLevel) || apiLevel <= 0) return null;
  return API_LEVEL_ANDROID_NAMES[Math.floor(apiLevel)] ?? `Android API ${Math.floor(apiLevel)}`;
}

export function compareSemver(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (v: string | null | undefined): [number, number, number] | null => {
    if (!v || typeof v !== 'string') return null;
    const match = v.trim().match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! < pb[i]! ? -1 : 1;
  }
  return 0;
}

export function detectHardwareSpoofing(params: {
  abi?: string | null;
  apiLevel?: number | null;
  ramTotalMb?: number | null;
  latestRamFreeMb?: number | null;
  storageTotalMb?: number | null;
  snapshotRamSpoofed?: boolean | null;
  snapshotStorageSpoofed?: boolean | null;
  recentHeartbeats?: Array<{ ram_free_mb?: number | null }>;
}): { storage_spoofed: boolean; ram_spoofed: boolean } {
  const abiLow = (params.abi ?? '').toLowerCase();
  const is32Bit = abiLow.includes('armeabi') || abiLow === 'x86';
  const storageTotal = params.storageTotalMb ?? 0;
  const ramTotal = params.ramTotalMb ?? 0;

  const storageSpoofed =
    params.snapshotStorageSpoofed === true ||
    (storageTotal > 256_000 && (is32Bit || (params.apiLevel !== null && params.apiLevel !== undefined && params.apiLevel <= 28))) ||
    storageTotal > 512_000;

  let stuckFullRamCount = 0;
  if (ramTotal >= 4096 && Array.isArray(params.recentHeartbeats)) {
    for (const hb of params.recentHeartbeats.slice(0, 10)) {
      if (typeof hb.ram_free_mb === 'number' && hb.ram_free_mb >= ramTotal) {
        stuckFullRamCount++;
      }
    }
  }

  const ramSpoofed =
    params.snapshotRamSpoofed === true ||
    stuckFullRamCount >= 3 ||
    (ramTotal >= 4096 &&
      params.latestRamFreeMb !== null &&
      params.latestRamFreeMb !== undefined &&
      params.latestRamFreeMb >= ramTotal &&
      (is32Bit || (params.apiLevel !== null && params.apiLevel !== undefined && params.apiLevel <= 25)));

  return { storage_spoofed: storageSpoofed, ram_spoofed: ramSpoofed };
}

export function computeStorageDropPercent7d(
  heartbeats: Array<{ storage_free_mb?: number | null; reported_at?: string | Date | null }>,
  storageTotalMb: number | null | undefined,
  latestStorageFreeMb: number | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!storageTotalMb || storageTotalMb <= 0) return null;
  const cutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const samples = heartbeats
    .map((hb) => ({
      free: typeof hb.storage_free_mb === 'number' ? hb.storage_free_mb : null,
      ts: toEpochMsSafe(hb.reported_at, 0),
    }))
    .filter((s): s is { free: number; ts: number } => s.free !== null && s.free > 0 && s.ts >= cutoffMs)
    .sort((a, b) => a.ts - b.ts);

  if (samples.length === 0) return null;
  const oldestFree = samples[0]!.free;
  const newestFree =
    latestStorageFreeMb !== null && latestStorageFreeMb !== undefined && latestStorageFreeMb > 0
      ? latestStorageFreeMb
      : samples[samples.length - 1]!.free;

  if (samples.length < 2 && oldestFree === newestFree) return 0;
  if (oldestFree <= newestFree) return 0;

  const dropPct = ((oldestFree - newestFree) / storageTotalMb) * 100;
  return Math.round(dropPct * 10) / 10;
}

const ESSENTIAL_STORAGE_PACKAGES = new Set<string>([
  'com.newlauncher.tv',
  'com.newlauncher.tv.debug',
  'com.newlauncher.firevpn',
  'com.newlauncher.firevpn.debug',
  'com.tvguard.launcher',
  'com.tvguard.vpn',
  'com.global.unitviptv',
  'com.google.android.youtube.tv',
  'com.google.android.youtube',
  'com.google.android.youtube.tvkids',
  'com.google.android.apps.youtube.kids',
  'com.liskovsoft.smarttubetv',
  'com.liskovsoft.smarttubetv.beta',
  'org.smarttube.stable',
  'org.smarttube.beta',
  'com.netflix.ninja',
  'com.netflix.mediaclient',
  'com.amazon.amazonvideo.livingroom',
  'com.disney.disneyplus',
  'com.globo.globotv',
  'com.wbd.stream',
]);

/**
 * Sanitiza e ordena lista `storage_top_apps` (cap 15 por `total_mb DESC`),
 * preservando `estimated` e `last_used_at` (v5.0.0).
 */
export function normalizeStorageTopApps(raw: unknown): DeviceStorageTopApp[] {
  if (!Array.isArray(raw)) return [];
  const toNonNegMb = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
  };
  const byPkg = new Map<string, DeviceStorageTopApp>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const pkg = typeof obj.package_name === 'string' ? obj.package_name.trim() : '';
    if (!pkg) continue;
    const appMb = toNonNegMb(obj.app_mb);
    const dataMb = toNonNegMb(obj.data_mb);
    const cacheMb = toNonNegMb(obj.cache_mb);
    const rawTotal = toNonNegMb(obj.total_mb);
    const totalMb =
      rawTotal !== null
        ? rawTotal
        : Math.round(((appMb ?? 0) + (dataMb ?? 0) + (cacheMb ?? 0)) * 100) / 100;
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 120)
        : pkg.slice(0, 120);
    const lastUsedAt =
      typeof obj.last_used_at === 'string' && obj.last_used_at.trim()
        ? obj.last_used_at.trim().slice(0, 64)
        : null;

    byPkg.set(pkg.toLowerCase(), {
      package_name: pkg.slice(0, 160),
      label,
      total_mb: totalMb,
      app_mb: appMb,
      data_mb: dataMb,
      cache_mb: cacheMb,
      is_system: obj.is_system !== undefined ? asBool(obj.is_system) : undefined,
      is_tv_app: obj.is_tv_app !== undefined ? asBool(obj.is_tv_app) : undefined,
      is_risk: obj.is_risk !== undefined ? asBool(obj.is_risk) : undefined,
      estimated: obj.estimated !== undefined ? asBool(obj.estimated) : undefined,
      last_used_at: lastUsedAt,
    });
  }

  return Array.from(byPkg.values())
    .sort((a, b) => b.total_mb - a.total_mb)
    .slice(0, 15);
}

/**
 * Normaliza o payload de `POST /api/v1/device/diagnostics-report` aceitando tanto o formato
 * plano canônico (contrato v4.4.0/v5.0.0 Android) quanto eventual agrupamento aninhado.
 */
export function normalizeDiagnosticsReportPayload(
  rawBody: Record<string, unknown>,
  nowIsoStr: string,
): NormalizedDiagnosticsSnapshotPayload {
  const net =
    rawBody.network && typeof rawBody.network === 'object' && !Array.isArray(rawBody.network)
      ? (rawBody.network as Record<string, unknown>)
      : {};
  const hw =
    rawBody.hardware && typeof rawBody.hardware === 'object' && !Array.isArray(rawBody.hardware)
      ? (rawBody.hardware as Record<string, unknown>)
      : {};
  const sys =
    rawBody.system && typeof rawBody.system === 'object' && !Array.isArray(rawBody.system)
      ? (rawBody.system as Record<string, unknown>)
      : {};
  const tv =
    rawBody.tv_app && typeof rawBody.tv_app === 'object' && !Array.isArray(rawBody.tv_app)
      ? (rawBody.tv_app as Record<string, unknown>)
      : {};
  const sec =
    rawBody.security && typeof rawBody.security === 'object' && !Array.isArray(rawBody.security)
      ? (rawBody.security as Record<string, unknown>)
      : {};

  const pick = (...vals: unknown[]): unknown => vals.find((v) => v !== undefined);
  const strOrNull = (val: unknown): string | null =>
    typeof val === 'string' && val.trim() ? val.trim() : null;
  const numOrNull = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };
  const intOrNull = (val: unknown): number | null => {
    const n = numOrNull(val);
    return n !== null ? Math.round(n) : null;
  };
  const boolOrNull = (val: unknown): boolean | null => {
    if (typeof val === 'boolean') return val;
    if (val === 1 || val === '1' || val === 'true') return true;
    if (val === 0 || val === '0' || val === 'false') return false;
    return null;
  };
  const strArray = (val: unknown, maxItems = 60): string[] => {
    if (!Array.isArray(val)) return [];
    const seen = new Set<string>();
    for (const item of val) {
      if (typeof item === 'string' && item.trim()) {
        seen.add(item.trim().slice(0, 160));
        if (seen.size >= maxItems) break;
      }
    }
    return Array.from(seen);
  };

  const rawApps = pick(rawBody.third_party_apps, sec.third_party_apps);
  const thirdPartyApps: DiagnosticThirdPartyApp[] = [];
  if (Array.isArray(rawApps)) {
    for (const item of rawApps.slice(0, 40)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const pkg = strOrNull(obj.package_name);
      if (!pkg) continue;
      thirdPartyApps.push({
        package_name: pkg.slice(0, 160),
        label: (strOrNull(obj.label) ?? pkg).slice(0, 120),
        version_name: (strOrNull(obj.version_name) ?? '').slice(0, 60),
      });
    }
  }

  const rawEvents = pick(rawBody.recent_events, sys.recent_events);
  const recentEvents: DiagnosticRecentEvent[] = [];
  if (Array.isArray(rawEvents)) {
    for (const item of rawEvents.slice(0, 30)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const message = strOrNull(obj.message) ?? strOrNull(obj.code);
      if (!message) continue;
      recentEvents.push({
        ts: strOrNull(obj.ts) ?? nowIsoStr,
        level: (strOrNull(obj.level) ?? 'INFO').toUpperCase().slice(0, 16),
        category: (strOrNull(obj.category) ?? 'LAUNCHER').toUpperCase().slice(0, 32),
        code: (strOrNull(obj.code) ?? 'EVENT').slice(0, 64),
        message: message.slice(0, 300),
      });
    }
  }

  const rawCert = strOrNull(pick(rawBody.tv_app_cert_sha256, tv.cert_sha256));
  const normalizedCert = rawCert
    ? rawCert.replace(/[:\-\s]/g, '').toLowerCase()
    : null;

  const shield =
    rawBody.shield && typeof rawBody.shield === 'object' && !Array.isArray(rawBody.shield)
      ? (rawBody.shield as Record<string, unknown>)
      : {};

  const rawSelfHeal = pick(rawBody.tv_app_self_heal_events, tv.self_heal_events, shield.tv_app_self_heal_events);
  const tvAppSelfHealEvents = Array.isArray(rawSelfHeal)
    ? rawSelfHeal.length
    : (() => {
        const n = intOrNull(rawSelfHeal);
        return n !== null && n >= 0 ? n : null;
      })();

  const storageTopApps = normalizeStorageTopApps(
    pick(rawBody.storage_top_apps, hw.storage_top_apps, sys.storage_top_apps),
  );

  const rawProbe = pick(rawBody.isp_block_probe, net.isp_block_probe);
  let ispBlockProbe: IspBlockProbeResult | null = null;
  if (rawProbe && typeof rawProbe === 'object' && !Array.isArray(rawProbe)) {
    const p = rawProbe as Record<string, unknown>;
    ispBlockProbe = {
      checked_at: strOrNull(p.checked_at) ?? nowIsoStr,
      system_dns_ok: boolOrNull(p.system_dns_ok),
      doh_dns_ok: boolOrNull(p.doh_dns_ok),
      dns_hijack_suspected: boolOrNull(p.dns_hijack_suspected) ?? false,
      direct_tv_ok: boolOrNull(p.direct_tv_ok),
      control_plane_ok: boolOrNull(p.control_plane_ok),
      blocked_endpoints: strArray(p.blocked_endpoints, 20),
      evidence_code: strOrNull(p.evidence_code)?.slice(0, 80) ?? null,
      dns_system_ips: strArray(p.dns_system_ips, 16),
      dns_doh_ips: strArray(p.dns_doh_ips, 16),
      details: strOrNull(p.details)?.slice(0, 400) ?? null,
    };
  } else if (
    rawBody.isp_block_suspected !== undefined ||
    rawBody.isp_block_evidence_code !== undefined ||
    rawBody.dns_system_ips !== undefined ||
    rawBody.dns_doh_ips !== undefined
  ) {
    ispBlockProbe = {
      checked_at: nowIsoStr,
      system_dns_ok: boolOrNull(pick(rawBody.dns_ok, net.dns_ok)),
      doh_dns_ok: Array.isArray(rawBody.dns_doh_ips) && rawBody.dns_doh_ips.length > 0 ? true : null,
      dns_hijack_suspected: boolOrNull(rawBody.isp_block_suspected) ?? false,
      direct_tv_ok: boolOrNull(pick(rawBody.tv_endpoint_ok, net.tv_endpoint_ok)),
      control_plane_ok: boolOrNull(pick(rawBody.internet_ok, net.internet_ok)),
      blocked_endpoints: [],
      evidence_code: strOrNull(rawBody.isp_block_evidence_code)?.slice(0, 80) ?? null,
      dns_system_ips: strArray(rawBody.dns_system_ips, 16),
      dns_doh_ips: strArray(rawBody.dns_doh_ips, 16),
      details: null,
    };
  }

  return {
    triggered_by: (strOrNull(rawBody.triggered_by) ?? 'REMOTE_COMMAND').toUpperCase().slice(0, 40),
    collected_at: strOrNull(rawBody.collected_at) ?? nowIsoStr,
    command_id: strOrNull(rawBody.command_id),
    network_type: (strOrNull(pick(rawBody.network_type, net.network_type)) ?? 'UNKNOWN').toUpperCase(),
    wifi_rssi: intOrNull(pick(rawBody.wifi_rssi, net.wifi_rssi)),
    wifi_link_speed_mbps: intOrNull(pick(rawBody.wifi_link_speed_mbps, net.wifi_link_speed_mbps)),
    wifi_frequency_mhz: intOrNull(pick(rawBody.wifi_frequency_mhz, net.wifi_frequency_mhz)),
    local_ip: strOrNull(pick(rawBody.local_ip, net.local_ip)),
    has_ipv4: boolOrNull(pick(rawBody.has_ipv4, net.has_ipv4)),
    has_ipv6: boolOrNull(pick(rawBody.has_ipv6, net.has_ipv6)),
    dns_servers: strArray(pick(rawBody.dns_servers, net.dns_servers), 8),
    dns_ok: boolOrNull(pick(rawBody.dns_ok, net.dns_ok)),
    internet_ok: boolOrNull(pick(rawBody.internet_ok, net.internet_ok)),
    tv_endpoint_ok: boolOrNull(pick(rawBody.tv_endpoint_ok, net.tv_endpoint_ok)),
    server_latency_ms: intOrNull(pick(rawBody.server_latency_ms, net.server_latency_ms)),
    download_mbps: (() => {
      const n = numOrNull(pick(rawBody.download_mbps, net.download_mbps));
      return n !== null && n >= 0 ? Math.round(n * 100) / 100 : null;
    })(),
    jitter_ms: intOrNull(pick(rawBody.jitter_ms, net.jitter_ms)),
    third_party_vpn_active: boolOrNull(pick(rawBody.third_party_vpn_active, net.third_party_vpn_active)) ?? false,
    vpn_state: strOrNull(pick(rawBody.vpn_state, net.vpn_state)),
    vpn_reason_code: strOrNull(pick(rawBody.vpn_reason_code, net.vpn_reason_code)),
    ram_total_mb: intOrNull(pick(rawBody.ram_total_mb, hw.ram_total_mb)),
    ram_free_mb: intOrNull(pick(rawBody.ram_free_mb, hw.ram_free_mb)),
    ram_spoofed: boolOrNull(pick(rawBody.ram_spoofed, hw.ram_spoofed)) ?? false,
    storage_total_mb: intOrNull(pick(rawBody.storage_total_mb, hw.storage_total_mb)),
    storage_free_mb: intOrNull(pick(rawBody.storage_free_mb, hw.storage_free_mb)),
    storage_spoofed: boolOrNull(pick(rawBody.storage_spoofed, hw.storage_spoofed)) ?? false,
    uptime_sec: intOrNull(pick(rawBody.uptime_sec, hw.uptime_sec)),
    clock_skew_sec: intOrNull(pick(rawBody.clock_skew_sec, hw.clock_skew_sec)),
    timezone_id: strOrNull(pick(rawBody.timezone_id, hw.timezone_id)),
    thermal_celsius: numOrNull(pick(rawBody.thermal_celsius, hw.thermal_celsius)),
    load_avg_1m: numOrNull(pick(rawBody.load_avg_1m, hw.load_avg_1m)),
    is_device_owner: boolOrNull(pick(rawBody.is_device_owner, sys.is_device_owner)),
    is_default_home: boolOrNull(pick(rawBody.is_default_home, sys.is_default_home)),
    current_home_package: strOrNull(pick(rawBody.current_home_package, sys.current_home_package)),
    install_non_market_apps: intOrNull(pick(rawBody.install_non_market_apps, sys.install_non_market_apps)),
    is_screen_on: boolOrNull(pick(rawBody.is_screen_on, sys.is_screen_on)),
    vpn_permission_granted: boolOrNull(pick(rawBody.vpn_permission_granted, sys.vpn_permission_granted)),
    android_version: strOrNull(pick(rawBody.android_version, hw.android_version)),
    api_level: intOrNull(pick(rawBody.api_level, hw.api_level)),
    launcher_version: strOrNull(pick(rawBody.launcher_version, sys.launcher_version)),
    launcher_version_code: intOrNull(pick(rawBody.launcher_version_code, sys.launcher_version_code)),
    tv_app_package: strOrNull(pick(rawBody.tv_app_package, tv.package_name)),
    tv_app_installed: boolOrNull(pick(rawBody.tv_app_installed, tv.installed)),
    tv_app_version: strOrNull(pick(rawBody.tv_app_version, tv.version_name)),
    tv_app_version_code: intOrNull(pick(rawBody.tv_app_version_code, tv.version_code)),
    tv_app_cert_sha256: normalizedCert,
    third_party_apps: thirdPartyApps,
    active_parasites: strArray(pick(rawBody.active_parasites, sec.active_parasites), 50),
    system_droppers: strArray(pick(rawBody.system_droppers, sec.system_droppers), 30),
    firmware_compromise_signals: strArray(
      pick(rawBody.firmware_compromise_signals, sec.firmware_compromise_signals),
      30,
    ),
    recent_events: recentEvents,
    accessibility_enabled: boolOrNull(
      pick(rawBody.accessibility_enabled, sys.accessibility_enabled, shield.accessibility_enabled),
    ),
    usage_stats_enabled: boolOrNull(
      pick(rawBody.usage_stats_enabled, sys.usage_stats_enabled, shield.usage_stats_enabled),
    ),
    quarantine_enabled: boolOrNull(
      pick(rawBody.quarantine_enabled, sec.quarantine_enabled, shield.quarantine_enabled),
    ),
    quarantined_packages: strArray(
      pick(rawBody.quarantined_packages, sec.quarantined_packages, shield.quarantined_packages),
      100,
    ),
    quarantine_blocks_count: (() => {
      const n = intOrNull(
        pick(rawBody.quarantine_blocks_count, sec.quarantine_blocks_count, shield.quarantine_blocks_count),
      );
      return n !== null && n >= 0 ? n : null;
    })(),
    dns_shield_enabled: boolOrNull(
      pick(
        rawBody.dns_shield_enabled,
        rawBody.dns_shield_active,
        net.dns_shield_enabled,
        shield.dns_shield_enabled,
      ),
    ),
    tv_app_self_heal_events: tvAppSelfHealEvents,
    storage_top_apps: storageTopApps,
    isp_block_probe: ispBlockProbe,
  };
}

/**
 * Motor determinístico de Diagnóstico Automático em Português Simples (custo zero de IA).
 * Funciona tanto no Nível 1 (telemetria existente de TVs v4.1–v4.3.5) quanto no Nível 2 (Raio-X v4.4.0).
 */
export function analyzeDeviceDiagnostics(input: DiagnosticsAnalyzerInput): DeviceDiagnosticsAnalysis {
  const nowMs = input.nowMs ?? Date.now();
  const dev = input.device;
  const isFireStickVpnOnly = normalizeDeviceType(dev.device_type) === 'FIRESTICK_VPN_ONLY';
  const snap = input.latestSnapshot ?? null;
  const heartbeats = input.recentHeartbeats ?? [];
  const latestHb = heartbeats[0] ?? null;
  const commands = input.recentCommands ?? [];
  const connEvents = input.recentConnectivityEvents ?? [];
  const cleanReport = input.latestCleanReport ?? null;

  const issues: DiagnosticIssue[] = [];
  let score = 100;

  const addIssue = (issue: DiagnosticIssue, penalty: number) => {
    issues.push(issue);
    score -= penalty;
  };

  const ramTotalMb = snap?.ram_total_mb ?? (dev.ram_mb !== null && dev.ram_mb !== undefined ? asNumber(dev.ram_mb, 0) || null : null);
  const ramFreeMb =
    snap?.ram_free_mb ??
    (latestHb?.ram_free_mb !== null && latestHb?.ram_free_mb !== undefined
      ? asNumber(latestHb.ram_free_mb, 0)
      : null);
  const storageTotalMb =
    snap?.storage_total_mb ??
    (dev.storage_total_mb !== null && dev.storage_total_mb !== undefined
      ? asNumber(dev.storage_total_mb, 0) || null
      : null);
  const storageFreeMb =
    snap?.storage_free_mb ??
    (latestHb?.storage_free_mb !== null && latestHb?.storage_free_mb !== undefined
      ? asNumber(latestHb.storage_free_mb, 0)
      : dev.storage_free_mb !== null && dev.storage_free_mb !== undefined
        ? asNumber(dev.storage_free_mb, 0)
        : null);
  const apiLevel = snap?.api_level ?? (dev.api_level !== null && dev.api_level !== undefined ? asNumber(dev.api_level, 0) || null : null);
  const androidVersion = snap?.android_version ?? dev.android_version ?? null;
  const launcherVersion = snap?.launcher_version ?? dev.launcher_version ?? null;
  const isDeviceOwner =
    snap?.is_device_owner ??
    (input.capabilities?.is_device_owner !== undefined && input.capabilities?.is_device_owner !== null
      ? asBool(input.capabilities.is_device_owner)
      : false);
  const isDefaultHome =
    snap?.is_default_home ??
    (dev.is_default_home !== undefined && dev.is_default_home !== null
      ? asBool(dev.is_default_home)
      : null);
  const installNonMarketApps =
    snap?.install_non_market_apps ??
    (dev.install_non_market_apps !== undefined && dev.install_non_market_apps !== null
      ? asNumber(dev.install_non_market_apps, -1)
      : null);

  const { storage_spoofed, ram_spoofed } = detectHardwareSpoofing({
    abi: dev.abi,
    apiLevel,
    ramTotalMb,
    latestRamFreeMb: ramFreeMb,
    storageTotalMb,
    snapshotRamSpoofed: snap?.ram_spoofed,
    snapshotStorageSpoofed: snap?.storage_spoofed,
    recentHeartbeats: heartbeats,
  });

  const storageDropPercent7d = computeStorageDropPercent7d(
    heartbeats,
    storageTotalMb,
    storageFreeMb,
    nowMs,
  );

  // 1. Trava da TV ou Licença Inativa/Expirada
  const licenseStatus = (input.license?.status ?? '').toUpperCase();
  const licenseExpired =
    licenseStatus === 'EXPIRED' ||
    licenseStatus === 'SUSPENDED' ||
    licenseStatus === 'REVOKED' ||
    (input.license?.expires_at && toEpochMsSafe(input.license.expires_at, 0) <= nowMs);
  const isLocked = asBool(dev.launcher_locked);
  if (isLocked || licenseExpired) {
    addIssue(
      {
        code: isLocked ? 'LAUNCHER_LOCKED' : 'LICENSE_INACTIVE',
        severity: 'CRITICAL',
        title: isLocked ? 'TV Box está travada no painel' : 'Licença desta TV Box está inativa ou vencida',
        description: isLocked
          ? 'O bloqueio de tela do NewLauncher está ativo nesta TV Box, impedindo a cliente de assistir.'
          : `A licença da TV Box está em estado '${licenseStatus || 'EXPIRADA'}', bloqueando recursos e o Modo Turbo.`,
        recommendation: isLocked
          ? 'Se o pagamento já foi confirmado, clique abaixo para destravar a TV imediatamente.'
          : 'Renove ou revalide a licença da cliente para normalizar o acesso.',
        action_type: isLocked ? 'UNLOCK_LAUNCHER' : 'SYNC_CONFIG',
        action_label: isLocked ? 'Destravar TV agora' : 'Sincronizar licença',
      },
      30,
    );
  }

  // 2. Armazenamento vazando (> 5% em 7 dias) ou falsificado (Cenário Fátima!)
  if (storageDropPercent7d !== null && storageDropPercent7d > 5) {
    addIssue(
      {
        code: 'STORAGE_LEAK_DETECTED',
        severity: 'CRITICAL',
        title: `Armazenamento enchendo rápido (-${storageDropPercent7d}% nos últimos dias)`,
        description: storage_spoofed
          ? `Esta TV Box falsifica o tamanho do disco (informa ${Math.round((storageTotalMb ?? 0) / 1024)} GB irreais), mas perdeu ${storageDropPercent7d}% do espaço livre recentemente. Se continuar nesse ritmo, o disco real vai lotar e travar todos os apps.`
          : `O espaço interno da TV Box caiu ${storageDropPercent7d}% recentemente, indicando acúmulo de cache ou app parasita gravando arquivos.`,
        recommendation: 'Execute uma limpeza remota na TV Box agora e monitore se o espaço volta a cair.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      25,
    );
  } else if (storage_spoofed) {
    addIssue(
      {
        code: 'STORAGE_SPOOFED',
        severity: 'WARNING',
        title: 'TV Box com memória de armazenamento falsificada de fábrica',
        description: `O firmware reporta ${Math.round((storageTotalMb ?? 0) / 1024)} GB de disco (valor adulterado pelo fabricante chinês). O espaço real costuma ser de 8 GB ou 16 GB.`,
        recommendation: 'Mantenha apenas os apps essenciais instalados e faça limpezas periódicas.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      10,
    );
  }

  // 3. Armazenamento real quase cheio (< 300 MB)
  if (!storage_spoofed && storageFreeMb !== null && storageFreeMb > 0 && storageFreeMb < 300) {
    const isCritical = storageFreeMb < 150;
    addIssue(
      {
        code: isCritical ? 'LOW_STORAGE_CRITICAL' : 'LOW_STORAGE_WARNING',
        severity: isCritical ? 'CRITICAL' : 'WARNING',
        title: `Armazenamento quase cheio (${storageFreeMb} MB livres)`,
        description: 'Com menos de 300 MB livres, o Android fecha o App de TV sozinho e trava na abertura.',
        recommendation: 'Rode a Limpeza Remota para liberar cache e remover apps desnecessários.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      isCritical ? 30 : 18,
    );
  }

  // 4. RAM falsificada ou RAM livre baixa (< 180 MB)
  if (ram_spoofed) {
    addIssue(
      {
        code: 'RAM_SPOOFED',
        severity: 'WARNING',
        title: 'Memória RAM falsificada pelo firmware da TV Box',
        description: `O aparelho informa ${ramTotalMb ?? 4096} MB de RAM fixos, mas o hardware real tem bem menos memória (comum em TV Boxes 32-bit). Fechamentos inesperados podem ocorrer com muitos apps abertos.`,
        recommendation: 'Use a limpeza de memória para fechar processos em segundo plano antes de abrir a TV.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Otimizar memória',
      },
      10,
    );
  } else if (ramFreeMb !== null && ramFreeMb > 0 && ramFreeMb < 180) {
    const isCritical = ramFreeMb < 100;
    addIssue(
      {
        code: 'LOW_RAM',
        severity: isCritical ? 'CRITICAL' : 'WARNING',
        title: `Memória RAM no limite (${ramFreeMb} MB livres)`,
        description: 'A memória RAM está quase esgotada, causando travamentos e fechamento súbito do aplicativo de TV.',
        recommendation: 'Execute a limpeza remota para encerrar processos pesados em segundo plano.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Liberar memória agora',
      },
      isCritical ? 20 : 12,
    );
  }

  // 5. Parasitas, droppers /system ou sinais de firmware comprometido (Vo1d, BADBOX, Kimwolf)
  const parasites = new Set<string>([
    ...(snap?.active_parasites ?? []),
    ...(cleanReport?.remaining_risk_packages ?? []),
  ]);
  const droppers = new Set<string>([
    ...(snap?.system_droppers ?? []),
    ...(cleanReport?.system_dropper_packages ?? []),
  ]);
  const firmwareSignals = new Set<string>([
    ...(snap?.firmware_compromise_signals ?? []),
    ...(cleanReport?.firmware_compromise_signals ?? []),
  ]);
  if (parasites.size > 0 || droppers.size > 0 || firmwareSignals.size > 0) {
    const parts: string[] = [];
    if (parasites.size > 0) parts.push(`${parasites.size} app(s) parasita(s) ativo(s)`);
    if (droppers.size > 0) parts.push(`${droppers.size} dropper(s) em /system (${Array.from(droppers).slice(0, 3).join(', ')})`);
    if (firmwareSignals.size > 0) parts.push(`sinais de firmware comprometido (${Array.from(firmwareSignals).slice(0, 3).join(', ')})`);
    addIssue(
      {
        code: 'PARASITES_OR_FIRMWARE_RISK',
        severity: 'CRITICAL',
        title: 'Parasitas ou risco de firmware detectados na TV Box',
        description: `Foram encontrados: ${parts.join('; ')}. Eles consomem internet, memória e fazem a TV travar.`,
        recommendation: 'Dispare a Limpeza Remota agora. Se persistirem droppers de fábrica (/system), recomende troca futura do aparelho.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      25,
    );
  }

  // 6. Smart VPN / NO_AUTHORIZED_ENDPOINTS / Bloqueio de operadora (v5.0.0 DNS vs DoH + v4.4.0)
  const ispProbe = snap?.isp_block_probe ?? null;
  const ispDnsBlockConfirmed = Boolean(
    ispProbe &&
      (ispProbe.dns_hijack_suspected === true ||
        (ispProbe.control_plane_ok === true && ispProbe.direct_tv_ok === false)),
  );
  const noAuthEndpointsCount = connEvents.filter(
    (e) => (e.reason_code ?? '').toUpperCase() === 'NO_AUTHORIZED_ENDPOINTS',
  ).length;
  const routeFailureCount = connEvents.filter((e) => {
    const st = (e.new_state ?? '').toUpperCase();
    const rc = (e.reason_code ?? '').toUpperCase();
    return (
      st === 'ROUTE_FAILURE_SUSPECTED' ||
      st === 'DNS_FAILURE' ||
      st === 'VPN_FAILED' ||
      (st === 'DIRECT_DEGRADED' && rc !== 'NO_AUTHORIZED_ENDPOINTS')
    );
  }).length;
  const directDegradedNow =
    dev.direct_ok === false ||
    (latestHb?.state ?? '').toUpperCase() === 'DIRECT_DEGRADED' ||
    (latestHb?.state ?? '').toUpperCase() === 'ROUTE_FAILURE_SUSPECTED';

  if (ispDnsBlockConfirmed) {
    const probeDetail = ispProbe?.evidence_code
      ? ` Evidência: ${ispProbe.evidence_code}.`
      : ispProbe?.details
        ? ` ${ispProbe.details}`
        : '';
    addIssue(
      {
        code: 'ISP_DNS_BLOCK_DETECTED',
        severity: 'CRITICAL',
        title: 'Bloqueio de operadora / DNS adulterado detectado na rede da TV',
        description: `A sonda DNS vs DoH confirmou bloqueio ou redirecionamento da operadora contra o servidor do App de TV.${probeDetail}`,
        recommendation: 'Ative o Modo Turbo (Smart VPN dedicada) agora para contornar o bloqueio da operadora.',
        action_type: 'ENABLE_TV_VPN',
        action_label: 'Ativar Modo Turbo (VPN)',
      },
      25,
    );
  } else if (noAuthEndpointsCount > 0) {
    addIssue(
      {
        code: 'NO_AUTHORIZED_ENDPOINTS',
        severity: 'CRITICAL',
        title: 'Smart VPN sem endereço de teste (NO_AUTHORIZED_ENDPOINTS)',
        description: `Foram registradas ${noAuthEndpointsCount} falha(s) recentes porque a política do App de TV estava sem endpoint de diagnóstico, impedindo o failover automático do Modo Turbo.`,
        recommendation: 'Clique em Sincronizar Config para enviar a nova política corrigida v5.0.0 ou ative o Modo Turbo manualmente.',
        action_type: 'SYNC_CONFIG',
        action_label: 'Sincronizar política agora',
      },
      20,
    );
  } else if (
    (directDegradedNow || routeFailureCount >= 2 || snap?.tv_endpoint_ok === false) &&
    (dev.vpn_status ?? 'OFF').toUpperCase() !== 'ACTIVE'
  ) {
    addIssue(
      {
        code: 'ISP_BLOCK_OR_ROUTE_FAILURE',
        severity: 'CRITICAL',
        title: 'Operadora degradando ou bloqueando o sinal do App de TV',
        description: 'A TV Box está com internet ativa, mas apresentou falhas na rota direta para o servidor do aplicativo de TV.',
        recommendation: 'Ative o Modo Turbo (VPN dedicada) com 1 clique para contornar o bloqueio da operadora.',
        action_type: 'ENABLE_TV_VPN',
        action_label: 'Ativar Modo Turbo (VPN)',
      },
      20,
    );
  }

  // 7. Wi-Fi fraco (< -80 dBm)
  const networkType = (snap?.network_type ?? latestHb?.network_type ?? 'UNKNOWN').toUpperCase();
  const wifiRssi = snap?.wifi_rssi ?? (latestHb?.wifi_rssi !== null && latestHb?.wifi_rssi !== undefined ? asNumber(latestHb.wifi_rssi, 0) : null);
  if (networkType === 'WIFI' && wifiRssi !== null && wifiRssi < -80 && wifiRssi > -127) {
    const veryWeak = wifiRssi < -85;
    addIssue(
      {
        code: 'WEAK_WIFI_SIGNAL',
        severity: veryWeak ? 'CRITICAL' : 'WARNING',
        title: `Sinal Wi-Fi muito fraco (${wifiRssi} dBm)`,
        description: 'Sinal abaixo de -80 dBm causa congelamentos, tela preta e quedas constantes na transmissão.',
        recommendation: 'Oriente a cliente a aproximar o roteador, mudar para cabo de rede ou tirar a TV Box de trás da TV.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar dica p/ WhatsApp',
      },
      veryWeak ? 22 : 15,
    );
  }

  // 8. Velocidade de internet lenta (< 5 Mbps no speedtest)
  if (snap?.download_mbps !== null && snap?.download_mbps !== undefined && snap.download_mbps < 5) {
    addIssue(
      {
        code: 'SLOW_INTERNET',
        severity: 'WARNING',
        title: `Internet lenta na TV Box (${snap.download_mbps.toFixed(1)} Mbps)`,
        description: 'Velocidade abaixo de 5 Mbps não sustenta canais HD/Full HD sem travar.',
        recommendation: 'Peça para a cliente reiniciar o modem/roteador ou testar conexão via cabo.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar dica p/ WhatsApp',
      },
      12,
    );
  }

  // 9. App de TV ausente ou versão/certificado divergente (Cenário Fátima!)
  const tvAppInstalled = snap?.tv_app_installed ?? Boolean(dev.tv_app_package);
  const tvAppVersion = snap?.tv_app_version ?? dev.tv_app_version ?? null;
  const tvAppCert = snap?.tv_app_cert_sha256 ?? dev.tv_app_cert_sha256 ?? null;

  if (snap?.tv_app_installed === false || !dev.tv_app_package) {
    addIssue(
      {
        code: 'TV_APP_MISSING',
        severity: 'CRITICAL',
        title: 'App de TV não está instalado nesta TV Box',
        description: 'O aplicativo principal de TV configurado para esta revenda não foi encontrado na TV Box.',
        recommendation: 'Envie a instalação remota do App de TV diretamente pelo painel.',
        action_type: 'INSTALL_TV_APP',
        action_label: 'Instalar App de TV',
      },
      30,
    );
  } else {
    const policyCert = input.vpnPolicy?.cert_sha256 ? normalizeAndroidCertSha256(input.vpnPolicy.cert_sha256) : null;
    const trustedCerts = new Set(
      (input.vpnPolicy?.trusted_cert_sha256s ?? []).map((c) => normalizeAndroidCertSha256(c)),
    );
    if (policyCert && policyCert !== 'PENDING_APK_CERT') trustedCerts.add(policyCert);

    const normalizedDeviceCert = tvAppCert ? normalizeAndroidCertSha256(tvAppCert) : null;
    if (
      normalizedDeviceCert &&
      normalizedDeviceCert.length === 64 &&
      trustedCerts.size > 0 &&
      !trustedCerts.has(normalizedDeviceCert)
    ) {
      addIssue(
        {
          code: 'TV_APP_CERT_MISMATCH',
          severity: 'CRITICAL',
          title: 'Assinatura do App de TV diverge da política de VPN',
          description: 'O App de TV foi atualizado externamente com outra assinatura digital, podendo impedir o Modo Turbo.',
          recommendation: 'Sincronize a configuração para atualizar os certificados confiáveis da TV Box.',
          action_type: 'SYNC_CONFIG',
          action_label: 'Sincronizar política agora',
        },
        20,
      );
    } else if (
      tvAppVersion &&
      input.catalogTvApp?.latest_version_name &&
      tvAppVersion.trim() !== input.catalogTvApp.latest_version_name.trim()
    ) {
      addIssue(
        {
          code: 'TV_APP_VERSION_DIVERGENT',
          severity: 'WARNING',
          title: `App de TV em versão diferente do catálogo (${tvAppVersion} vs ${input.catalogTvApp.latest_version_name})`,
          description: `A TV Box está rodando a versão ${tvAppVersion}, enquanto o catálogo da revenda aponta ${input.catalogTvApp.latest_version_name}.`,
          recommendation: 'Atualize o APK no catálogo da revenda ou sincronize a configuração para manter a VPN alinhada.',
          action_type: 'SYNC_CONFIG',
          action_label: 'Sincronizar Config',
        },
        8,
      );
    }
  }

  // 10. NewLauncher / Fire VPN desatualizado
  if (isFireStickVpnOnly) {
    if (launcherVersion && compareSemver(launcherVersion, LATEST_FIREVPN_VERSION) < 0) {
      addIssue(
        {
          code: 'OUTDATED_LAUNCHER',
          severity: 'WARNING',
          title: `NewLauncher Fire VPN desatualizado (v${launcherVersion} → v${LATEST_FIREVPN_VERSION})`,
          description: 'Uma versão mais recente do NewLauncher Fire VPN está disponível para este Amazon Fire TV Stick.',
          recommendation: `Clique abaixo para atualizar o NewLauncher Fire VPN remotamente para a versão ${LATEST_FIREVPN_VERSION}.`,
          action_type: 'UPDATE_LAUNCHER',
          action_label: `Atualizar Fire VPN p/ v${LATEST_FIREVPN_VERSION}`,
        },
        10,
      );
    }
  } else if (launcherVersion && compareSemver(launcherVersion, LATEST_LAUNCHER_VERSION) < 0) {
    addIssue(
      {
        code: 'OUTDATED_LAUNCHER',
        severity: 'WARNING',
        title: `NewLauncher desatualizado (v${launcherVersion} → v${LATEST_LAUNCHER_VERSION})`,
        description: 'Versões antigas não possuem Acesso Remoto Visual, Escudo DNS, Quarentena Ativa e Auto-Cura de Cache do App de TV.',
        recommendation: `Clique abaixo para atualizar o NewLauncher TV remotamente para a versão ${LATEST_LAUNCHER_VERSION}.`,
        action_type: 'UPDATE_LAUNCHER',
        action_label: `Atualizar p/ v${LATEST_LAUNCHER_VERSION}`,
      },
      10,
    );
  }

  // 11. Fontes desconhecidas bloqueadas sem Device Owner
  if (installNonMarketApps === 0 && !isDeviceOwner) {
    addIssue(
      {
        code: 'UNKNOWN_SOURCES_BLOCKED',
        severity: 'WARNING',
        title: 'TV Box bloqueando instalação de aplicativos (Fontes Desconhecidas)',
        description: 'A instalação de aplicativos fora da Play Store está desativada e o aparelho não está em Modo Automático (Device Owner).',
        recommendation: 'Oriente a cliente a ativar "Fontes Desconhecidas" nas Configurações da TV Box.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar orientação',
      },
      10,
    );
  }

  // 12. Sem comunicação (heartbeat > 15 min)
  const lastSeenMs = dev.last_seen_at ? toEpochMsSafe(dev.last_seen_at, 0) : 0;
  const offlineMinutes = lastSeenMs > 0 ? Math.floor((nowMs - lastSeenMs) / 60_000) : null;
  if (offlineMinutes === null || offlineMinutes > 15) {
    const isLongOffline = offlineMinutes === null || offlineMinutes >= 24 * 60;
    const tempoTexto =
      offlineMinutes === null
        ? 'nunca enviou sinal'
        : offlineMinutes >= 60
          ? `há ${Math.floor(offlineMinutes / 60)}h ${offlineMinutes % 60}min`
          : `há ${offlineMinutes} min`;
    addIssue(
      {
        code: 'DEVICE_OFFLINE_STALE',
        severity: isLongOffline ? 'CRITICAL' : 'WARNING',
        title: `TV Box sem comunicação ${tempoTexto}`,
        description: 'O aparelho pode estar desligado da tomada, sem internet ou em uma versão antiga que pausa o sinal enquanto assiste TV.',
        recommendation: 'Peça para a cliente ligar a TV Box e abrir a tela inicial do NewLauncher.',
        action_type: 'COLLECT_DIAGNOSTICS',
        action_label: 'Agendar Raio-X',
      },
      isLongOffline ? 25 : 15,
    );
  }

  // 13. Comandos recentes falhos
  const recentFailedCmds = commands.filter((c) => {
    const st = c.status.toUpperCase();
    if (st !== 'FAILED' && st !== 'REJECTED') return false;
    const ts = toEpochMsSafe(c.created_at, 0);
    return ts === 0 || nowMs - ts <= 24 * 60 * 60 * 1000;
  });
  if (recentFailedCmds.length > 0) {
    const lastFail = recentFailedCmds[0]!;
    const failMsg =
      typeof lastFail.result?.message === 'string' && lastFail.result.message.trim()
        ? lastFail.result.message.trim()
        : typeof lastFail.result?.reason_code === 'string'
          ? lastFail.result.reason_code
          : 'Erro reportado pela TV Box';
    addIssue(
      {
        code: 'RECENT_COMMANDS_FAILED',
        severity: 'WARNING',
        title: `${recentFailedCmds.length} comando(s) remoto(s) falharam nas últimas 24h`,
        description: `Última falha (${lastFail.command_type}): ${failMsg}.`,
        recommendation: 'Verifique a aba Comandos & Erros e execute um novo Raio-X se necessário.',
        action_type: 'COLLECT_DIAGNOSTICS',
        action_label: 'Fazer Raio-X Agora',
      },
      10,
    );
  }

  // 14. Outra VPN ativa / Relógio desregulado / Não é Home padrão / Android falsificado
  if (snap?.third_party_vpn_active) {
    addIssue(
      {
        code: 'THIRD_PARTY_VPN_CONFLICT',
        severity: 'WARNING',
        title: 'Outra VPN ativa na TV Box conflitando com o Modo Turbo',
        description: 'O Android só permite uma VPN ativa por vez; outra VPN ligada derruba a proteção do NewLauncher.',
        recommendation: 'Peça à cliente para desativar/desinstalar a outra VPN.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar dica p/ WhatsApp',
      },
      15,
    );
  }

  if (snap?.clock_skew_sec !== null && snap?.clock_skew_sec !== undefined && Math.abs(snap.clock_skew_sec) > 300) {
    addIssue(
      {
        code: 'CLOCK_SKEW_ERROR',
        severity: 'WARNING',
        title: 'Data/hora da TV Box desregulada',
        description: `O relógio do aparelho está com diferença de ${Math.round(Math.abs(snap.clock_skew_sec) / 60)} minuto(s), o que quebra conexões seguras (HTTPS) e certificados.`,
        recommendation: 'Peça para ativar "Data e hora automáticas" nas Configurações da TV Box.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar dica p/ WhatsApp',
      },
      15,
    );
  }

  if (!isFireStickVpnOnly && isDefaultHome === false) {
    addIssue(
      {
        code: 'NOT_DEFAULT_HOME',
        severity: 'INFO',
        title: 'NewLauncher não está como tela inicial padrão',
        description: 'Ao apertar o botão Home (casinha) do controle remoto, a TV Box pode abrir outro menu.',
        recommendation: 'Oriente a cliente a escolher NewLauncher → "Sempre" ao apertar Home.',
        action_type: 'COPY_WHATSAPP',
        action_label: 'Copiar dica p/ WhatsApp',
      },
      5,
    );
  }

  // Android falsificado (ex.: reporta Android 13 mas api_level = 25 = Android 7.1)
  if (androidVersion && apiLevel && apiLevel <= 27) {
    const claimedMajor = Number.parseInt(androidVersion, 10);
    const realMajor = apiLevel <= 22 ? 5 : apiLevel === 23 ? 6 : apiLevel <= 25 ? 7 : 8;
    if (Number.isFinite(claimedMajor) && claimedMajor - realMajor >= 2) {
      addIssue(
        {
          code: 'ANDROID_VERSION_SPOOFED',
          severity: 'INFO',
          title: `Sistema Android adulterado de fábrica (diz Android ${androidVersion}, real é ${resolveRealAndroidLabel(apiLevel)})`,
          description: `A TV Box anuncia Android ${androidVersion}, mas o núcleo real é API ${apiLevel} (${resolveRealAndroidLabel(apiLevel)}). Isso explica limitações de memória e compatibilidade.`,
          recommendation: 'Mantenha o NewLauncher atualizado e evite instalar apps pesados extras neste aparelho.',
          action_type: 'NONE',
          action_label: 'Ciente',
        },
        5,
      );
    }
  }

  // 15. [v5.0.0] Cache alto ou auto-cura repetida do App de TV (>= 200 MB cache OU >= 2 eventos self-heal)
  const storageTopApps =
    snap?.storage_top_apps && snap.storage_top_apps.length > 0
      ? snap.storage_top_apps
      : dev.storage_top_apps ?? [];
  const normalizedTvPkg = (snap?.tv_app_package ?? dev.tv_app_package ?? '').trim().toLowerCase();
  const tvAppStorageEntry = storageTopApps.find(
    (appItem) =>
      appItem.is_tv_app === true ||
      (normalizedTvPkg !== '' && appItem.package_name.trim().toLowerCase() === normalizedTvPkg),
  );
  const tvAppCacheMb = tvAppStorageEntry?.cache_mb ?? null;
  const tvAppSelfHealEvents = snap?.tv_app_self_heal_events ?? null;
  if (
    (tvAppCacheMb !== null && tvAppCacheMb >= 200) ||
    (tvAppSelfHealEvents !== null && tvAppSelfHealEvents >= 2)
  ) {
    const reasons: string[] = [];
    if (tvAppCacheMb !== null && tvAppCacheMb >= 200) {
      reasons.push(`cache de ${Math.round(tvAppCacheMb)} MB`);
    }
    if (tvAppSelfHealEvents !== null && tvAppSelfHealEvents >= 2) {
      reasons.push(`${tvAppSelfHealEvents} reinício(s) automático(s) por travamento`);
    }
    addIssue(
      {
        code: 'TV_APP_HIGH_CACHE_OR_CRASH',
        severity: 'WARNING',
        title: `App de TV com excesso de cache ou travamentos (${reasons.join(' · ')})`,
        description:
          'O acúmulo de cache ou fechamentos repetidos deixam o App de TV lento. A limpeza limpa apenas o cache, preservando 100% do login e senha do cliente.',
        recommendation: 'Execute a limpeza segura somente de cache do App de TV agora.',
        action_type: 'CLEAR_TV_APP_CACHE',
        action_label: 'Limpar só Cache da TV',
      },
      12,
    );
  }

  // 16. [v5.0.0] App terceiro não essencial consumindo >= 300 MB em storage_top_apps
  const topStorageHog = storageTopApps.find((appItem) => {
    if (appItem.is_system === true || appItem.is_tv_app === true) return false;
    const pkgLow = appItem.package_name.trim().toLowerCase();
    if (pkgLow === normalizedTvPkg || ESSENTIAL_STORAGE_PACKAGES.has(pkgLow)) return false;
    return appItem.total_mb >= 300;
  });
  if (topStorageHog) {
    addIssue(
      {
        code: 'TOP_STORAGE_HOG_DETECTED',
        severity: 'WARNING',
        title: `Aplicativo pesado ocupando ${Math.round(topStorageHog.total_mb)} MB (${topStorageHog.label})`,
        description: `O pacote '${topStorageHog.package_name}' não é essencial para a TV e está consumindo ${Math.round(topStorageHog.total_mb)} MB do espaço interno.`,
        recommendation: 'Execute a Limpeza Remota para liberar espaço e evitar travamentos.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      10,
    );
  }

  // 17. [v5.0.0] Acessibilidade não ativada em aparelho sem Device Owner
  const accessibilityEnabled =
    snap?.accessibility_enabled !== undefined && snap?.accessibility_enabled !== null
      ? snap.accessibility_enabled
      : dev.accessibility_enabled !== undefined && dev.accessibility_enabled !== null
        ? asBool(dev.accessibility_enabled)
        : null;
  if (!isFireStickVpnOnly && !isDeviceOwner && accessibilityEnabled === false) {
    addIssue(
      {
        code: 'ACCESSIBILITY_NOT_ENABLED',
        severity: 'INFO',
        title: 'Serviço de Acessibilidade não ativado nesta TV Box',
        description:
          'Sem Device Owner e sem Acessibilidade, o controle remoto interativo e a limpeza/quarentena automática ficam limitados ao modo assistido.',
        recommendation: 'Envie o guia visual na tela da TV para ativar a Acessibilidade em 2 cliques.',
        action_type: 'OPEN_ACCESSIBILITY_GUIDE',
        action_label: 'Guiar Acessibilidade na TV',
      },
      5,
    );
  }

  // 18. [v5.0.0] Escudo DNS desligado com parasitas ou droppers ativos
  const dnsShieldEnabled =
    snap?.dns_shield_enabled !== undefined && snap?.dns_shield_enabled !== null
      ? snap.dns_shield_enabled
      : dev.dns_shield_enabled !== undefined && dev.dns_shield_enabled !== null
        ? asBool(dev.dns_shield_enabled)
        : false;
  if (!dnsShieldEnabled && (parasites.size > 0 || droppers.size > 0)) {
    addIssue(
      {
        code: 'DNS_SHIELD_OFF_WITH_RISKS',
        severity: 'WARNING',
        title: 'Escudo DNS desativado em TV Box com parasitas/droppers',
        description:
          'Ativar o Escudo DNS bloqueia domínios de droppers FOTA, adware e proxywares (BadBox/Vo1d) diretamente no túnel protegido.',
        recommendation: 'Ative o Escudo DNS com 1 clique para blindar a rede desta TV Box.',
        action_type: 'ENABLE_DNS_SHIELD',
        action_label: 'Ativar Escudo DNS',
      },
      10,
    );
  }

  // 19. [v5.0.0] Quarentena bloqueando ameaças ativamente
  const quarantineBlocksCount =
    snap?.quarantine_blocks_count !== undefined && snap?.quarantine_blocks_count !== null
      ? snap.quarantine_blocks_count
      : dev.quarantine_blocks_count !== undefined && dev.quarantine_blocks_count !== null
        ? asNumber(dev.quarantine_blocks_count, 0)
        : 0;
  if (quarantineBlocksCount > 0) {
    addIssue(
      {
        code: 'QUARANTINE_BLOCKED_THREATS',
        severity: 'INFO',
        title: `Quarentena Ativa bloqueou ${quarantineBlocksCount} tentativa(s) de app indesejado`,
        description:
          'O escudo em tempo real impediu a abertura de aplicativos em quarentena ou malwares conhecidos nesta TV Box.',
        recommendation: 'Você pode rodar a Limpeza Remota para desinstalar definitivamente esses apps.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      0,
    );
  }

  // Ordena por severidade (CRITICAL -> WARNING -> INFO -> OK)
  const severityOrder: Record<DiagnosticSeverity, number> = {
    CRITICAL: 0,
    WARNING: 1,
    INFO: 2,
    OK: 3,
  };
  issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  const healthScore = Math.max(0, Math.min(100, Math.round(score)));
  const hasCritical = issues.some((i) => i.severity === 'CRITICAL');
  const hasWarning = issues.some((i) => i.severity === 'WARNING');
  const overallStatus: DiagnosticOverallStatus = hasCritical
    ? 'CRITICAL'
    : hasWarning
      ? 'WARNING'
      : 'OK';

  // Monta resumo amigável pronto para WhatsApp
  const customerFirstName = (dev.customer_name || dev.alias || 'cliente').trim().split(/\s+/)[0];
  const whatsappLines: string[] = [];
  if (issues.length === 0) {
    whatsappLines.push(
      `Olá ${customerFirstName}! Fizemos uma verificação remota na sua TV Box agora e está tudo funcionando perfeitamente (saúde ${healthScore}/100).`,
    );
    if (networkType === 'WIFI' && wifiRssi !== null) {
      whatsappLines.push(`• Sinal Wi-Fi: ${wifiRssi} dBm (bom).`);
    } else if (networkType === 'ETHERNET') {
      whatsappLines.push('• Internet via cabo de rede conectada.');
    }
    whatsappLines.push('Qualquer dúvida, pode me chamar por aqui!');
  } else {
    whatsappLines.push(
      `Olá ${customerFirstName}! Fizemos um Raio-X remoto na sua TV Box e identificamos o seguinte:`,
    );
    for (const issue of issues.slice(0, 3)) {
      whatsappLines.push(`• ${issue.title}: ${issue.recommendation}`);
    }
    whatsappLines.push('Já estou acompanhando daqui — me avise assim que testar!');
  }

  return {
    health_score: healthScore,
    overall_status: overallStatus,
    storage_spoofed,
    ram_spoofed,
    storage_drop_percent_7d: storageDropPercent7d,
    whatsapp_summary_text: whatsappLines.join('\n'),
    issues,
  };
}

/**
 * Avaliação leve (sem N+1) para badges de atenção na Galeria/Tabela de Dispositivos.
 */
export function computeDeviceQuickAttention(params: {
  onlineStatus: string;
  directOk: boolean;
  vpnStatus: string;
  launcherLocked: boolean;
  launcherVersion: string | null;
  licenseStatus: string | null;
  cleanHealthStatus: string;
  remainingRiskCount: number;
  openAlertsCount: number;
  failedCommandsCount: number;
  pendingCommandsCount: number;
  lastHeartbeat: {
    network_type: string;
    wifi_rssi: number | null;
    ram_free_mb: number | null;
    storage_free_mb: number | null;
    storage_total_mb: number | null;
    state: string;
    reported_at: string;
  } | null;
  abi?: string | null;
  apiLevel?: number | null;
  deviceType?: string | null;
}): { attention_level: DiagnosticOverallStatus; attention_reason: string | null } {
  const licStatus = (params.licenseStatus ?? '').toUpperCase();
  if (params.launcherLocked) {
    return { attention_level: 'CRITICAL', attention_reason: 'TV travada no painel' };
  }
  if (licStatus === 'EXPIRED' || licStatus === 'SUSPENDED' || licStatus === 'REVOKED') {
    return { attention_level: 'CRITICAL', attention_reason: `Licença ${licStatus.toLowerCase()}` };
  }
  if (params.cleanHealthStatus === 'FIRMWARE_RISK' || params.remainingRiskCount > 0) {
    return { attention_level: 'CRITICAL', attention_reason: 'Parasitas ou risco de firmware' };
  }

  const hb = params.lastHeartbeat;
  if (hb) {
    const { storage_spoofed } = detectHardwareSpoofing({
      abi: params.abi,
      apiLevel: params.apiLevel,
      storageTotalMb: hb.storage_total_mb,
    });
    if (!storage_spoofed && hb.storage_free_mb !== null && hb.storage_free_mb > 0 && hb.storage_free_mb < 150) {
      return { attention_level: 'CRITICAL', attention_reason: `Disco cheio (${hb.storage_free_mb} MB livres)` };
    }
    if (hb.network_type.toUpperCase() === 'WIFI' && hb.wifi_rssi !== null && hb.wifi_rssi < -85 && hb.wifi_rssi > -127) {
      return { attention_level: 'CRITICAL', attention_reason: `Wi-Fi muito fraco (${hb.wifi_rssi} dBm)` };
    }
  }

  if (!params.directOk && params.vpnStatus !== 'ACTIVE') {
    return { attention_level: 'WARNING', attention_reason: 'Rota direta degradada' };
  }
  if (params.failedCommandsCount > 0) {
    return {
      attention_level: 'WARNING',
      attention_reason: `${params.failedCommandsCount} comando(s) falharam`,
    };
  }
  if (hb) {
    const { storage_spoofed } = detectHardwareSpoofing({
      abi: params.abi,
      apiLevel: params.apiLevel,
      storageTotalMb: hb.storage_total_mb,
    });
    if (!storage_spoofed && hb.storage_free_mb !== null && hb.storage_free_mb > 0 && hb.storage_free_mb < 300) {
      return { attention_level: 'WARNING', attention_reason: `Pouco espaço (${hb.storage_free_mb} MB)` };
    }
    if (hb.network_type.toUpperCase() === 'WIFI' && hb.wifi_rssi !== null && hb.wifi_rssi < -80 && hb.wifi_rssi > -127) {
      return { attention_level: 'WARNING', attention_reason: `Wi-Fi fraco (${hb.wifi_rssi} dBm)` };
    }
  }
  if (params.openAlertsCount > 0) {
    return { attention_level: 'WARNING', attention_reason: `${params.openAlertsCount} alerta(s) aberto(s)` };
  }
  const isFireStick = normalizeDeviceType(params.deviceType) === 'FIRESTICK_VPN_ONLY';
  if (isFireStick) {
    if (params.launcherVersion && compareSemver(params.launcherVersion, LATEST_FIREVPN_VERSION) < 0) {
      return {
        attention_level: 'WARNING',
        attention_reason: `Fire VPN v${params.launcherVersion} (atualizar p/ v${LATEST_FIREVPN_VERSION})`,
      };
    }
  } else if (params.launcherVersion && compareSemver(params.launcherVersion, LATEST_LAUNCHER_VERSION) < 0) {
    return {
      attention_level: 'WARNING',
      attention_reason: `Launcher v${params.launcherVersion} (atualizar p/ v${LATEST_LAUNCHER_VERSION})`,
    };
  }
  if (params.onlineStatus === 'OFFLINE') {
    return { attention_level: 'WARNING', attention_reason: 'TV Box offline' };
  }

  return { attention_level: 'OK', attention_reason: null };
}

/**
 * Helper seguro para extrair `trusted_cert_sha256s` e `uses_default_fallback_endpoint`
 * de uma linha de `vpn_app_policies`.
 */
export function parseVpnPolicyMetaForDiagnostics(row: Record<string, unknown> | null): {
  package_name: string | null;
  cert_sha256: string | null;
  diagnostic_endpoints: string[];
  trusted_cert_sha256s: string[];
  uses_default_fallback_endpoint: boolean;
} | null {
  if (!row) return null;
  const diag = parseJsonSafe<Record<string, unknown>>(row.diagnostic_profile_json, {});
  const eps = Array.isArray(diag.diagnostic_endpoints)
    ? diag.diagnostic_endpoints.filter((x): x is string => typeof x === 'string')
    : [];
  const trusted = Array.isArray(diag.trusted_cert_sha256s)
    ? diag.trusted_cert_sha256s.filter((x): x is string => typeof x === 'string')
    : [];
  return {
    package_name: typeof row.package_name === 'string' ? row.package_name : null,
    cert_sha256: typeof row.cert_sha256 === 'string' ? row.cert_sha256 : null,
    diagnostic_endpoints: eps,
    trusted_cert_sha256s: trusted,
    uses_default_fallback_endpoint: asBool(diag.uses_default_fallback_endpoint),
  };
}
