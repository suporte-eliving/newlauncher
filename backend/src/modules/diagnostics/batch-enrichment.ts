import { asBool, asNumber, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import type { AppContext } from '../../shared/context.js';
import { toIsoStringSafe } from '../../shared/crypto.js';
import { getCleanSummaryMapForDevices } from '../cleaner/service.js';
import {
  batchLoadBrandingAssets,
  collectProfileRowAssetIds,
  collectVisualOverrideAssetIds,
  hasAnyVisualOverride,
  parseStoredDeviceVisualOverride,
  resolveEffectiveDeviceProfile,
} from '../whitelabel/override.js';
import {
  computeDeviceQuickAttention,
  normalizeDeviceType,
  normalizeVpnOperationMode,
  type DeviceStorageTopApp,
} from './analyzer.js';

export interface DeviceLastHeartbeatSummary {
  network_type: string;
  wifi_rssi: number | null;
  ram_free_mb: number | null;
  storage_free_mb: number | null;
  storage_total_mb: number | null;
  state: string;
  reported_at: string;
}

/**
 * Enriquece listagens de dispositivos (`GET /api/v1/partner/devices` e `GET /api/v1/master/devices`)
 * em lote (ZERO N+1 queries!):
 * - 1 query para último heartbeat de todos os dispositivos;
 * - 1 query agregada de comandos pendentes/falhos;
 * - 1 query para perfis TENANT_DEFAULT dos tenants envolvidos;
 * - 1 query em lote de `branding_assets` para assinar URLs de banner/logo/fundo;
 * - 1 query em lote de histórico de limpeza (`getCleanSummaryMapForDevices`).
 */
export async function enrichDeviceRowsBatch(
  app: AppContext,
  rows: Array<Record<string, unknown>>,
  tenantIdFilter?: string | null,
): Promise<Array<Record<string, unknown>>> {
  if (rows.length === 0) return [];

  const deviceIds = rows.map((r) => String(r.id));
  const tenantIds = Array.from(new Set(rows.map((r) => String(r.tenant_id))));
  const devPlaceholders = deviceIds.map(() => '?').join(', ');
  const tenantPlaceholders = tenantIds.map(() => '?').join(', ');
  const cutoff24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  // 1. Executa todas as buscas em lote em paralelo (zero N+1!)
  const [cleanMap, hbRows, cmdRows, defaultProfileRows] = await Promise.all([
    getCleanSummaryMapForDevices(app.db, deviceIds, tenantIdFilter ?? undefined),
    app.db.query<{
      device_id: string;
      network_type: string;
      wifi_rssi: number | null;
      ram_free_mb: number | null;
      storage_free_mb: number | null;
      state: string;
      reported_at: string | Date;
    }>(
      tenantIdFilter
        ? `SELECT dh.device_id, dh.network_type, dh.wifi_rssi, dh.ram_free_mb, dh.storage_free_mb, dh.state, dh.reported_at
           FROM device_heartbeats dh
           INNER JOIN (
             SELECT device_id, MAX(reported_at) AS max_rep
             FROM device_heartbeats
             WHERE tenant_id = ? AND device_id IN (${devPlaceholders})
             GROUP BY device_id
           ) latest ON latest.device_id = dh.device_id AND latest.max_rep = dh.reported_at
           WHERE dh.tenant_id = ?`
        : `SELECT dh.device_id, dh.network_type, dh.wifi_rssi, dh.ram_free_mb, dh.storage_free_mb, dh.state, dh.reported_at
           FROM device_heartbeats dh
           INNER JOIN (
             SELECT device_id, MAX(reported_at) AS max_rep
             FROM device_heartbeats
             WHERE device_id IN (${devPlaceholders})
             GROUP BY device_id
           ) latest ON latest.device_id = dh.device_id AND latest.max_rep = dh.reported_at`,
      tenantIdFilter ? [tenantIdFilter, ...deviceIds, tenantIdFilter] : deviceIds,
    ),
    app.db.query<{
      device_id: string;
      pending_cnt: number;
      failed_cnt: number;
    }>(
      tenantIdFilter
        ? `SELECT device_id,
                  SUM(CASE WHEN status IN ('PENDING', 'DELIVERED') THEN 1 ELSE 0 END) AS pending_cnt,
                  SUM(CASE WHEN status IN ('FAILED', 'REJECTED') AND created_at >= ? THEN 1 ELSE 0 END) AS failed_cnt
           FROM remote_commands
           WHERE tenant_id = ? AND device_id IN (${devPlaceholders})
           GROUP BY device_id`
        : `SELECT device_id,
                  SUM(CASE WHEN status IN ('PENDING', 'DELIVERED') THEN 1 ELSE 0 END) AS pending_cnt,
                  SUM(CASE WHEN status IN ('FAILED', 'REJECTED') AND created_at >= ? THEN 1 ELSE 0 END) AS failed_cnt
           FROM remote_commands
           WHERE device_id IN (${devPlaceholders})
           GROUP BY device_id`,
      tenantIdFilter ? [cutoff24hIso, tenantIdFilter, ...deviceIds] : [cutoff24hIso, ...deviceIds],
    ),
    app.db.query<Record<string, unknown>>(
      `SELECT * FROM launcher_profiles
       WHERE tenant_id IN (${tenantPlaceholders}) AND scope = 'TENANT_DEFAULT' AND is_active = ?
       ORDER BY version DESC`,
      [...tenantIds, true],
    ),
  ]);

  const lastHbByDevice = new Map<string, Omit<DeviceLastHeartbeatSummary, 'storage_total_mb'>>();
  for (const hb of hbRows) {
    if (lastHbByDevice.has(hb.device_id)) continue;
    lastHbByDevice.set(hb.device_id, {
      network_type: String(hb.network_type ?? 'UNKNOWN'),
      wifi_rssi: hb.wifi_rssi !== null && hb.wifi_rssi !== undefined ? asNumber(hb.wifi_rssi, 0) : null,
      ram_free_mb: hb.ram_free_mb !== null && hb.ram_free_mb !== undefined ? asNumber(hb.ram_free_mb, 0) : null,
      storage_free_mb:
        hb.storage_free_mb !== null && hb.storage_free_mb !== undefined
          ? asNumber(hb.storage_free_mb, 0)
          : null,
      state: String(hb.state ?? 'UNKNOWN'),
      reported_at: toIsoStringSafe(hb.reported_at),
    });
  }

  const cmdStatsByDevice = new Map<string, { pending: number; failed: number }>();
  for (const c of cmdRows) {
    cmdStatsByDevice.set(c.device_id, {
      pending: asNumber(c.pending_cnt, 0),
      failed: asNumber(c.failed_cnt, 0),
    });
  }

  const defaultProfileByTenant = new Map<string, Record<string, unknown>>();
  for (const p of defaultProfileRows) {
    const tid = String(p.tenant_id);
    if (!defaultProfileByTenant.has(tid)) {
      defaultProfileByTenant.set(tid, p);
    }
  }

  // 2. Coleta TODOS os asset IDs (perfis globais + overrides individuais) e carrega em 1 única query!
  const allAssetIds: string[] = [];
  for (const p of defaultProfileByTenant.values()) {
    allAssetIds.push(...collectProfileRowAssetIds(p));
  }
  const parsedOverrideByDevice = new Map<string, ReturnType<typeof parseStoredDeviceVisualOverride>>();
  for (const r of rows) {
    const devId = String(r.id);
    const parsedOv = parseStoredDeviceVisualOverride(r.visual_override);
    parsedOverrideByDevice.set(devId, parsedOv);
    allAssetIds.push(...collectVisualOverrideAssetIds(parsedOv));
  }

  const assetCache = await batchLoadBrandingAssets(
    app.db as DbExecutor,
    allAssetIds,
    tenantIdFilter ?? null,
  );

  // 3. Monta a saída enriquecida em memória (0 queries adicionais!)
  return Promise.all(
    rows.map(async (r) => {
      const devId = String(r.id);
      const tid = String(r.tenant_id);
      const clean = cleanMap.get(devId);
      const parsedOv = parsedOverrideByDevice.get(devId) ?? {};
      const baseProfile = defaultProfileByTenant.get(tid) ?? null;

      const resolvedVisual = await resolveEffectiveDeviceProfile(app, {
        tenantId: tid,
        baseProfileRow: baseProfile,
        deviceOverrideRaw: parsedOv,
        assetCache,
      });

      const hbBase = lastHbByDevice.get(devId) ?? null;
      const storageTotalMb =
        r.storage_total_mb !== null && r.storage_total_mb !== undefined
          ? asNumber(r.storage_total_mb, 0) || null
          : null;
      const lastHeartbeat: DeviceLastHeartbeatSummary | null = hbBase
        ? {
            ...hbBase,
            storage_total_mb: storageTotalMb,
          }
        : null;

      const cmdStats = cmdStatsByDevice.get(devId) ?? { pending: 0, failed: 0 };
      const cleanHealthStatus = clean?.clean_health_status ?? 'UNKNOWN';
      const remainingRiskCount = clean?.remaining_risk_count ?? 0;
      const openAlertsCount = asNumber(r.open_alerts_count, 0);
      const directOk = asBool(r.direct_ok);
      const launcherLocked = asBool(r.launcher_locked);
      const deviceType = normalizeDeviceType(r.device_type);
      const vpnOperationMode = normalizeVpnOperationMode(r.vpn_operation_mode);

      const attention = computeDeviceQuickAttention({
        onlineStatus: String(r.online_status ?? 'PENDING'),
        directOk,
        vpnStatus: String(r.vpn_status ?? 'OFF'),
        launcherLocked,
        launcherVersion: typeof r.launcher_version === 'string' ? r.launcher_version : null,
        licenseStatus: typeof r.license_status === 'string' ? r.license_status : null,
        cleanHealthStatus,
        remainingRiskCount,
        openAlertsCount,
        failedCommandsCount: cmdStats.failed,
        pendingCommandsCount: cmdStats.pending,
        lastHeartbeat,
        abi: typeof r.abi === 'string' ? r.abi : null,
        apiLevel: r.api_level !== null && r.api_level !== undefined ? asNumber(r.api_level, 0) : null,
        deviceType,
      });

      const effectiveProfile = resolvedVisual.effective_profile;
      const fallbackTheme = {
        primary: '#0C5CAB',
        primaryColor: '#0C5CAB',
        background: '#09090b',
        backgroundColor: '#09090b',
      };
      const preview = effectiveProfile
        ? {
            display_brand: effectiveProfile.display_brand ?? 'NewLauncher',
            primary_button_label: effectiveProfile.primary_button_label ?? 'Assistir TV',
            banner_title: effectiveProfile.banner_title ?? '',
            banner_subtitle: effectiveProfile.banner_subtitle ?? '',
            show_hero_text: effectiveProfile.show_hero_text ?? true,
            banner_image_url: effectiveProfile.banner_image_url ?? null,
            background_url: effectiveProfile.background_url ?? null,
            logo_url: effectiveProfile.logo_url ?? null,
            hero_banners: effectiveProfile.hero_banners ?? [],
            theme: effectiveProfile.theme ?? fallbackTheme,
            theme_json: effectiveProfile.theme ?? fallbackTheme,
            layout: effectiveProfile.layout ?? {},
            layout_json: effectiveProfile.layout ?? {},
          }
        : {
            display_brand: 'NewLauncher',
            primary_button_label: 'Assistir TV',
            banner_title: '',
            banner_subtitle: '',
            show_hero_text: true,
            banner_image_url: null,
            background_url: null,
            logo_url: null,
            hero_banners: [],
            theme: fallbackTheme,
            theme_json: fallbackTheme,
            layout: {},
            layout_json: {},
          };

      return {
        ...r,
        device_type: deviceType,
        vpn_operation_mode: vpnOperationMode,
        direct_ok: directOk,
        launcher_locked: launcherLocked,
        device_owner_active:
          r.device_owner_active !== undefined ? asBool(r.device_owner_active) : undefined,
        open_alerts_count: openAlertsCount,
        alerts_count: asNumber(r.alerts_count, openAlertsCount),
        customer_tv_username: (r.customer_tv_username as string | null) ?? null,
        locked_at: r.locked_at ? toIsoStringSafe(r.locked_at) : null,
        last_seen_at: r.last_seen_at ? toIsoStringSafe(r.last_seen_at) : null,
        last_config_sync_at: r.last_config_sync_at ? toIsoStringSafe(r.last_config_sync_at) : null,
        tv_app_cert_sha256: (r.tv_app_cert_sha256 as string | null) ?? null,
        is_default_home:
          r.is_default_home !== null && r.is_default_home !== undefined
            ? asBool(r.is_default_home)
            : null,
        install_non_market_apps:
          r.install_non_market_apps !== null && r.install_non_market_apps !== undefined
            ? asNumber(r.install_non_market_apps, -1)
            : null,
        accessibility_enabled: asBool(r.accessibility_enabled),
        usage_stats_enabled: asBool(r.usage_stats_enabled),
        quarantine_enabled: asBool(r.quarantine_enabled),
        quarantined_packages: parseJsonSafe<string[]>(r.quarantined_packages_json, []),
        quarantine_blocks_count: asNumber(r.quarantine_blocks_count, 0),
        dns_shield_enabled: asBool(r.dns_shield_enabled),
        storage_top_apps: parseJsonSafe<DeviceStorageTopApp[]>(r.storage_top_apps_json, []),
        has_visual_override: hasAnyVisualOverride(parsedOv),
        visual_override_updated_at: r.visual_override_updated_at
          ? toIsoStringSafe(r.visual_override_updated_at)
          : null,
        visual_override_banner_url: resolvedVisual.visual_override_banner_url,
        last_heartbeat: lastHeartbeat,
        pending_commands_count: cmdStats.pending,
        failed_commands_count: cmdStats.failed,
        attention_level: attention.attention_level,
        attention_reason: attention.attention_reason,
        clean_health_status: cleanHealthStatus,
        last_clean_at: clean?.last_clean_at ?? null,
        remaining_risk_count: remainingRiskCount,
        visual_preview: preview,
        launcher_profile: preview,
      };
    }),
  );
}
