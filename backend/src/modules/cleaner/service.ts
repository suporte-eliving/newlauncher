import { asNumber, parseJsonSafe, type DbExecutor } from '../../db/types.js';

export type CleanExecutionMode =
  | 'DEVICE_OWNER_SILENT'
  | 'GUIDED_USER_UNINSTALL'
  | 'CACHE_AND_PROCESS_ONLY';

export type CleanTriggerSource = 'USER_CLICK' | 'REMOTE_COMMAND';

export type CleanHealthStatus = 'UNKNOWN' | 'CLEAN' | 'ATTENTION' | 'FIRMWARE_RISK';

export const CLEAN_REPORT_EVENT_TYPE = 'DEVICE_CLEAN_REPORT';
export const CLEAN_ALERT_CODE = 'DEVICE_RISK_APPS_REMAINING';

export interface CleanReportRecord {
  report_id: string;
  event_type: typeof CLEAN_REPORT_EVENT_TYPE;
  device_id: string;
  tenant_id: string;
  mode: CleanExecutionMode;
  triggered_by: CleanTriggerSource;
  health_status: Exclude<CleanHealthStatus, 'UNKNOWN'>;
  total_apps_scanned: number;
  safe_apps_preserved: number;
  threats_detected: number;
  threats_removed: number;
  system_droppers_detected: number;
  background_processes_killed: number;
  freed_cache_mb: number;
  ram_before_mb: number;
  ram_after_mb: number;
  duration_ms: number;
  removed_packages: string[];
  remaining_risk_packages: string[];
  system_dropper_packages: string[];
  preserved_safe_packages: string[];
  firmware_compromise_signals: string[];
  recorded_at: string;
}

export interface DeviceCleanQuickSummary {
  clean_health_status: CleanHealthStatus;
  last_clean_at: string | null;
  remaining_risk_count: number;
}

export interface DeviceCleanHistoryResponse {
  device_id: string;
  health_status: CleanHealthStatus;
  last_clean_at: string | null;
  total_cleans: number;
  total_threats_removed: number;
  total_freed_mb: number;
  latest_report: CleanReportRecord | null;
  history: CleanReportRecord[];
}

export function computeCleanHealthStatus(input: {
  remainingRiskPackages: string[];
  systemDropperPackages: string[];
  systemDroppersDetected: number;
  firmwareCompromiseSignals?: string[];
}): Exclude<CleanHealthStatus, 'UNKNOWN'> {
  if (
    input.systemDropperPackages.length > 0 ||
    input.systemDroppersDetected > 0 ||
    (input.firmwareCompromiseSignals && input.firmwareCompromiseSignals.length > 0)
  ) {
    return 'FIRMWARE_RISK';
  }
  if (input.remainingRiskPackages.length > 0) {
    return 'ATTENTION';
  }
  return 'CLEAN';
}

function parseCleanEventRow(row: {
  id: string;
  device_id: string;
  tenant_id: string;
  new_state: string;
  details_json: string;
  occurred_at: string;
}): CleanReportRecord {
  const details = parseJsonSafe<Record<string, unknown>>(row.details_json, {});
  const asPkgArray = (val: unknown): string[] =>
    Array.isArray(val) ? val.filter((x): x is string => typeof x === 'string') : [];

  const remainingRisk = asPkgArray(details.remaining_risk_packages);
  const systemDroppers = asPkgArray(details.system_dropper_packages);
  const firmwareSignals = asPkgArray(details.firmware_compromise_signals);
  const systemDroppersDetected = asNumber(details.system_droppers_detected, systemDroppers.length);
  const rawHealth = String(details.health_status ?? row.new_state);
  const healthStatus: Exclude<CleanHealthStatus, 'UNKNOWN'> =
    rawHealth === 'CLEAN' || rawHealth === 'ATTENTION' || rawHealth === 'FIRMWARE_RISK'
      ? rawHealth
      : computeCleanHealthStatus({
          remainingRiskPackages: remainingRisk,
          systemDropperPackages: systemDroppers,
          systemDroppersDetected,
          firmwareCompromiseSignals: firmwareSignals,
        });

  return {
    report_id: String(details.report_id ?? row.id),
    event_type: CLEAN_REPORT_EVENT_TYPE,
    device_id: row.device_id,
    tenant_id: row.tenant_id,
    mode: (details.mode as CleanExecutionMode) ?? 'CACHE_AND_PROCESS_ONLY',
    triggered_by: (details.triggered_by as CleanTriggerSource) ?? 'USER_CLICK',
    health_status: healthStatus,
    total_apps_scanned: asNumber(details.total_apps_scanned, 0),
    safe_apps_preserved: asNumber(details.safe_apps_preserved, 0),
    threats_detected: asNumber(details.threats_detected, 0),
    threats_removed: asNumber(details.threats_removed, 0),
    system_droppers_detected: systemDroppersDetected,
    background_processes_killed: asNumber(details.background_processes_killed, 0),
    freed_cache_mb: asNumber(details.freed_cache_mb, 0),
    ram_before_mb: asNumber(details.ram_before_mb, 0),
    ram_after_mb: asNumber(details.ram_after_mb, 0),
    duration_ms: asNumber(details.duration_ms, 0),
    removed_packages: asPkgArray(details.removed_packages),
    remaining_risk_packages: remainingRisk,
    system_dropper_packages: systemDroppers,
    preserved_safe_packages: asPkgArray(details.preserved_safe_packages),
    firmware_compromise_signals: firmwareSignals,
    recorded_at: String(details.recorded_at ?? row.occurred_at),
  };
}

/**
 * Busca o histórico completo de limpeza On-Device de um dispositivo a partir da tabela
 * oficial de telemetria/eventos (`connectivity_events` filtrada por `reason_code = 'DEVICE_CLEAN_REPORT'`,
 * protegida por `FORCE ROW LEVEL SECURITY` no PostgreSQL 16 e indexada por `(tenant_id, device_id, occurred_at DESC)`).
 */
export async function getDeviceCleanHistory(
  db: DbExecutor,
  deviceId: string,
  tenantId?: string,
): Promise<DeviceCleanHistoryResponse> {
  const rows = await db.query<{
    id: string;
    device_id: string;
    tenant_id: string;
    new_state: string;
    details_json: string;
    occurred_at: string;
  }>(
    tenantId
      ? `SELECT id, device_id, tenant_id, new_state, details_json, occurred_at
         FROM connectivity_events
         WHERE tenant_id = ? AND device_id = ? AND reason_code = ?
         ORDER BY occurred_at DESC LIMIT 100`
      : `SELECT id, device_id, tenant_id, new_state, details_json, occurred_at
         FROM connectivity_events
         WHERE device_id = ? AND reason_code = ?
         ORDER BY occurred_at DESC LIMIT 100`,
    tenantId ? [tenantId, deviceId, CLEAN_REPORT_EVENT_TYPE] : [deviceId, CLEAN_REPORT_EVENT_TYPE],
  );

  const history = rows.map(parseCleanEventRow);
  const latest = history[0] ?? null;

  const totalThreatsRemoved = history.reduce((acc, r) => acc + r.threats_removed, 0);
  const totalFreedMb = Math.round(history.reduce((acc, r) => acc + r.freed_cache_mb, 0) * 100) / 100;

  return {
    device_id: deviceId,
    health_status: latest ? latest.health_status : 'UNKNOWN',
    last_clean_at: latest ? latest.recorded_at : null,
    total_cleans: history.length,
    total_threats_removed: totalThreatsRemoved,
    total_freed_mb: totalFreedMb,
    latest_report: latest,
    history,
  };
}

/**
 * Consulta em lote o último relatório de limpeza para enriquecer listagens `/partner/devices`
 * e `/master/devices` sem N+1 queries.
 */
export async function getCleanSummaryMapForDevices(
  db: DbExecutor,
  deviceIds: string[],
  tenantId?: string,
): Promise<Map<string, DeviceCleanQuickSummary>> {
  const summaryMap = new Map<string, DeviceCleanQuickSummary>();
  if (deviceIds.length === 0) return summaryMap;

  const placeholders = deviceIds.map(() => '?').join(', ');
  const rows = await db.query<{
    id: string;
    device_id: string;
    tenant_id: string;
    new_state: string;
    details_json: string;
    occurred_at: string;
  }>(
    tenantId
      ? `SELECT id, device_id, tenant_id, new_state, details_json, occurred_at
         FROM connectivity_events
         WHERE tenant_id = ? AND reason_code = ? AND device_id IN (${placeholders})
         ORDER BY occurred_at DESC`
      : `SELECT id, device_id, tenant_id, new_state, details_json, occurred_at
         FROM connectivity_events
         WHERE reason_code = ? AND device_id IN (${placeholders})
         ORDER BY occurred_at DESC`,
    tenantId
      ? [tenantId, CLEAN_REPORT_EVENT_TYPE, ...deviceIds]
      : [CLEAN_REPORT_EVENT_TYPE, ...deviceIds],
  );

  for (const row of rows) {
    if (summaryMap.has(row.device_id)) continue; // já temos o mais recente (ORDER BY DESC)
    const parsed = parseCleanEventRow(row);
    summaryMap.set(row.device_id, {
      clean_health_status: parsed.health_status,
      last_clean_at: parsed.recorded_at,
      remaining_risk_count:
        parsed.remaining_risk_packages.length +
        Math.max(parsed.system_dropper_packages.length, parsed.system_droppers_detected),
    });
  }

  return summaryMap;
}
