// =============================================================================
// NewLauncher v2.0 — Medição Real de Banda, Consumo Mensal e Saúde (OVERLOADED)
// Calcula deltas RX/TX a partir de `wg show dump`, persiste franquia mensal em
// disco (atômico) e classifica a VPS em HEALTHY / DEGRADED / OVERLOADED / OFFLINE.
// =============================================================================

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  HealthEvaluationInput,
  HealthEvaluationResult,
  HealthStatus,
  ServerCapacityConfig,
  TrafficMeasurement,
  WgPeerDump,
} from './types.ts';

const BYTES_PER_GB = 1_000_000_000; // Base decimal padrão de franquia de VPS (1 GB = 10^9 bytes)
export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

const monthFormatterCache = new Map<string, Intl.DateTimeFormat>();

interface PersistedTrafficState {
  month_key: string;
  monthly_traffic_used_bytes: number;
  last_sample_epoch: number;
  peer_counters: Record<string, { rx_bytes: number; tx_bytes: number }>;
  last_server_limits?: ServerCapacityConfig;
}

export interface TrafficTrackerOptions {
  stateFilePath?: string;
  initialEpochSeconds?: number;
  timeZone?: string;
}

function getMonthKeyUtc(dt: Date): string {
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Resolve a chave mensal (`YYYY-MM`) no fuso horário configurado (padrão `America/Sao_Paulo`).
 * Caso o `timeZone` informado seja inválido, faz fallback seguro para UTC sem interromper o agente.
 */
export function getMonthKey(
  epochSeconds: number,
  timeZone: string = DEFAULT_TIME_ZONE
): string {
  const dt = new Date(epochSeconds * 1000);
  const normalizedTz = typeof timeZone === 'string' ? timeZone.trim() : '';

  if (normalizedTz.length > 0) {
    try {
      let formatter = monthFormatterCache.get(normalizedTz);
      if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-CA', {
          timeZone: normalizedTz,
          year: 'numeric',
          month: '2-digit',
        });
        if (monthFormatterCache.size < 64) {
          monthFormatterCache.set(normalizedTz, formatter);
        }
      }
      const formatted = formatter.format(dt);
      if (/^\d{4}-\d{2}$/.test(formatted)) {
        return formatted;
      }
      const parts = formatter.formatToParts(dt);
      const year = parts.find((p) => p.type === 'year')?.value;
      const month = parts.find((p) => p.type === 'month')?.value;
      if (year && month) {
        return `${year}-${month.padStart(2, '0')}`;
      }
    } catch {
      // Fallback seguro para UTC quando o fuso informado for inválido
    }
  }

  return getMonthKeyUtc(dt);
}

function parseServerLimits(raw: unknown): ServerCapacityConfig | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const nominal = obj.nominal_capacity_devices;
  const measured = obj.measured_capacity_mbps;
  const monthly = obj.monthly_traffic_limit_gb;
  const opLimit = obj.operational_limit_percent;

  if (
    typeof nominal === 'number' &&
    Number.isFinite(nominal) &&
    nominal > 0 &&
    typeof measured === 'number' &&
    Number.isFinite(measured) &&
    measured > 0 &&
    typeof monthly === 'number' &&
    Number.isFinite(monthly) &&
    monthly > 0 &&
    typeof opLimit === 'number' &&
    Number.isFinite(opLimit) &&
    opLimit > 0
  ) {
    return {
      nominal_capacity_devices: nominal,
      measured_capacity_mbps: measured,
      monthly_traffic_limit_gb: monthly,
      operational_limit_percent: opLimit,
    };
  }
  return undefined;
}

function areServerLimitsEqual(
  a: ServerCapacityConfig | undefined,
  b: ServerCapacityConfig
): boolean {
  if (!a) return false;
  return (
    a.nominal_capacity_devices === b.nominal_capacity_devices &&
    a.measured_capacity_mbps === b.measured_capacity_mbps &&
    a.monthly_traffic_limit_gb === b.monthly_traffic_limit_gb &&
    a.operational_limit_percent === b.operational_limit_percent
  );
}

function parsePeerCounters(
  raw: unknown
): Record<string, { rx_bytes: number; tx_bytes: number }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, { rx_bytes: number; tx_bytes: number }> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    if (
      typeof entry.rx_bytes === 'number' &&
      Number.isFinite(entry.rx_bytes) &&
      entry.rx_bytes >= 0 &&
      typeof entry.tx_bytes === 'number' &&
      Number.isFinite(entry.tx_bytes) &&
      entry.tx_bytes >= 0
    ) {
      result[key] = { rx_bytes: entry.rx_bytes, tx_bytes: entry.tx_bytes };
    }
  }
  return result;
}

function havePeerCountersChanged(
  prev: Record<string, { rx_bytes: number; tx_bytes: number }>,
  next: Record<string, { rx_bytes: number; tx_bytes: number }>
): boolean {
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) {
    return true;
  }
  for (const key of nextKeys) {
    const p = prev[key];
    const n = next[key];
    if (!p || !n || p.rx_bytes !== n.rx_bytes || p.tx_bytes !== n.tx_bytes) {
      return true;
    }
  }
  return false;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export class TrafficTracker {
  private readonly stateFilePath: string | null;
  private readonly timeZone: string;
  private state: PersistedTrafficState;

  constructor(options: TrafficTrackerOptions = {}) {
    this.stateFilePath = options.stateFilePath ?? null;
    this.timeZone = options.timeZone?.trim() || DEFAULT_TIME_ZONE;
    const nowEpoch = options.initialEpochSeconds ?? Math.floor(Date.now() / 1000);

    this.state = {
      month_key: getMonthKey(nowEpoch, this.timeZone),
      monthly_traffic_used_bytes: 0,
      last_sample_epoch: 0,
      peer_counters: {},
    };

    this.loadState();
  }

  private loadState(): void {
    if (!this.stateFilePath || !existsSync(this.stateFilePath)) {
      return;
    }
    try {
      const raw = readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedTrafficState>;
      if (
        typeof parsed.month_key === 'string' &&
        typeof parsed.monthly_traffic_used_bytes === 'number' &&
        Number.isFinite(parsed.monthly_traffic_used_bytes) &&
        parsed.monthly_traffic_used_bytes >= 0
      ) {
        const persistedLimits = parseServerLimits(parsed.last_server_limits);
        this.state = {
          month_key: parsed.month_key,
          monthly_traffic_used_bytes: parsed.monthly_traffic_used_bytes,
          last_sample_epoch:
            typeof parsed.last_sample_epoch === 'number' &&
            Number.isFinite(parsed.last_sample_epoch)
              ? parsed.last_sample_epoch
              : 0,
          peer_counters: parsePeerCounters(parsed.peer_counters),
          ...(persistedLimits ? { last_server_limits: persistedLimits } : {}),
        };
      } else {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'wg_traffic_state_invalid_schema',
            state_file: this.stateFilePath,
            message: 'Arquivo traffic-state.json possui estrutura inválida; continuando com estado limpo.',
          })
        );
      }
    } catch (err) {
      // Se arquivo de estado estiver corrompido ou ilegível, registra erro estruturado e continua com estado limpo
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'wg_traffic_state_load_failed',
          state_file: this.stateFilePath,
          message: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  private saveState(): void {
    if (!this.stateFilePath) {
      return;
    }
    try {
      mkdirSync(dirname(this.stateFilePath), { recursive: true });
      const tmpPath = `${this.stateFilePath}.tmp.${process.pid}`;
      writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), { mode: 0o640 });
      renameSync(tmpPath, this.stateFilePath);
    } catch (err) {
      // Falha de persistência não interrompe controle WireGuard, mas precisa ficar visível nos logs
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'wg_traffic_state_save_failed',
          state_file: this.stateFilePath,
          message: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  /**
   * Processa uma amostra real de peers do `wg show dump`, computando:
   *  - deltas RX/TX por peer (tratando corretamente reset de contadores após reboot)
   *  - banda atual medida em Mbps
   *  - consumo mensal acumulado em GB com virada automática de mês no fuso configurado
   *  - persistência econômica em disco (somente quando há alteração real de estado)
   */
  recordSample(peers: WgPeerDump[], sampleEpochSeconds: number): TrafficMeasurement {
    const currentMonth = getMonthKey(sampleEpochSeconds, this.timeZone);
    const monthChanged = this.state.month_key !== currentMonth;
    if (monthChanged) {
      this.state.month_key = currentMonth;
      this.state.monthly_traffic_used_bytes = 0;
    }

    const isFirstSample = this.state.last_sample_epoch === 0;
    const elapsedSeconds = isFirstSample
      ? 0
      : Math.max(1, sampleEpochSeconds - this.state.last_sample_epoch);

    let totalDeltaRx = 0;
    let totalDeltaTx = 0;
    const peerDeltas = new Map<string, { rx_delta_bytes: number; tx_delta_bytes: number }>();
    const previousCounters = this.state.peer_counters;
    const nextCounters: Record<string, { rx_bytes: number; tx_bytes: number }> = {};

    for (const peer of peers) {
      const prev = previousCounters[peer.client_public_key];
      let deltaRx = 0;
      let deltaTx = 0;

      if (prev) {
        // Se contador resetou (ex.: interface recriada), soma o valor atual como novo tráfego
        deltaRx = peer.rx_bytes >= prev.rx_bytes ? peer.rx_bytes - prev.rx_bytes : peer.rx_bytes;
        deltaTx = peer.tx_bytes >= prev.tx_bytes ? peer.tx_bytes - prev.tx_bytes : peer.tx_bytes;
      } else if (!isFirstSample) {
        // Novo peer conectado após o agente já estar rodando
        deltaRx = peer.rx_bytes;
        deltaTx = peer.tx_bytes;
      }

      totalDeltaRx += deltaRx;
      totalDeltaTx += deltaTx;
      peerDeltas.set(peer.client_public_key, {
        rx_delta_bytes: deltaRx,
        tx_delta_bytes: deltaTx,
      });
      nextCounters[peer.client_public_key] = {
        rx_bytes: peer.rx_bytes,
        tx_bytes: peer.tx_bytes,
      };
    }

    const totalDeltaBytes = totalDeltaRx + totalDeltaTx;
    const countersChanged = havePeerCountersChanged(previousCounters, nextCounters);
    const shouldPersist = monthChanged || isFirstSample || totalDeltaBytes > 0 || countersChanged;

    this.state.monthly_traffic_used_bytes += totalDeltaBytes;
    this.state.last_sample_epoch = sampleEpochSeconds;
    this.state.peer_counters = nextCounters;

    if (shouldPersist) {
      this.saveState();
    }

    const currentBandwidthMbps =
      elapsedSeconds > 0 ? round((totalDeltaBytes * 8) / (elapsedSeconds * 1_000_000), 3) : 0;
    const monthlyTrafficUsedGb = round(this.state.monthly_traffic_used_bytes / BYTES_PER_GB, 4);

    return {
      elapsed_seconds: elapsedSeconds,
      total_delta_rx_bytes: totalDeltaRx,
      total_delta_tx_bytes: totalDeltaTx,
      current_bandwidth_mbps: currentBandwidthMbps,
      monthly_traffic_used_bytes: this.state.monthly_traffic_used_bytes,
      monthly_traffic_used_gb: monthlyTrafficUsedGb,
      month_key: currentMonth,
      peer_deltas: peerDeltas,
    };
  }

  /**
   * Auto-hidrata o acumulado mensal em bytes a partir do valor persistido no backend
   * quando o `month_key` coincide e o servidor possui um consumo maior (ex.: após perda
   * ou exclusão de `traffic-state.json`). Persiste em disco somente quando hidrata.
   */
  hydrateMonthlyUsedGb(monthKey: string, serverUsedGb: number): boolean {
    if (
      typeof monthKey !== 'string' ||
      monthKey.trim().length === 0 ||
      typeof serverUsedGb !== 'number' ||
      !Number.isFinite(serverUsedGb) ||
      serverUsedGb <= 0
    ) {
      return false;
    }

    if (this.state.month_key !== monthKey.trim()) {
      return false;
    }

    const serverUsedBytes = Math.round(serverUsedGb * BYTES_PER_GB);
    if (
      serverUsedBytes > this.state.monthly_traffic_used_bytes &&
      serverUsedGb > this.getMonthlyTrafficUsedGb()
    ) {
      this.state.monthly_traffic_used_bytes = serverUsedBytes;
      this.saveState();
      return true;
    }

    return false;
  }

  getLastServerLimits(): ServerCapacityConfig | undefined {
    return this.state.last_server_limits ? { ...this.state.last_server_limits } : undefined;
  }

  setLastServerLimits(limits: ServerCapacityConfig): boolean {
    const parsed = parseServerLimits(limits);
    if (!parsed) {
      return false;
    }
    if (areServerLimitsEqual(this.state.last_server_limits, parsed)) {
      return false;
    }
    this.state.last_server_limits = parsed;
    this.saveState();
    return true;
  }

  getMonthKey(): string {
    return this.state.month_key;
  }

  getTimeZone(): string {
    return this.timeZone;
  }

  getMonthlyTrafficUsedGb(): number {
    return round(this.state.monthly_traffic_used_bytes / BYTES_PER_GB, 4);
  }
}

/**
 * Avalia capacidade medida e estado de saúde (HEALTHY / DEGRADED / OVERLOADED / OFFLINE)
 * para decisão do balanceador e failover automático no backend NewLauncher.
 */
export function evaluateServerHealth(input: HealthEvaluationInput): HealthEvaluationResult {
  const {
    active_devices_count,
    current_bandwidth_mbps,
    monthly_traffic_used_gb,
    capacity,
    latency_ms = null,
    cpu_load_1m = 0,
    cpu_cores = 1,
    memory_used_percent = 0,
    reconcile_errors_count = 0,
    interface_up = true,
  } = input;

  if (!interface_up) {
    return {
      health_status: 'OFFLINE',
      measured_capacity_mbps: 0,
      device_utilization_percent: 0,
      bandwidth_utilization_percent: 0,
      monthly_traffic_utilization_percent: 0,
      reasons: ['Interface WireGuard inativa'],
    };
  }

  const nominalDevices = Math.max(1, capacity.nominal_capacity_devices);
  const baseCapacityMbps = Math.max(1, capacity.measured_capacity_mbps);
  const monthlyLimitGb = Math.max(1, capacity.monthly_traffic_limit_gb);
  const operationalLimitPct = Math.min(100, Math.max(10, capacity.operational_limit_percent));
  const degradedThresholdPct = Math.max(50, operationalLimitPct - 15);

  // Ajusta capacidade efetiva medida caso CPU ou latência estejam sob contenção
  const cpuLoadPerCore = cpu_cores > 0 ? cpu_load_1m / cpu_cores : 0;
  let effectiveCapacityMbps = baseCapacityMbps;
  if (cpuLoadPerCore > 0.85) {
    effectiveCapacityMbps = round(baseCapacityMbps * 0.75, 2);
  } else if (latency_ms !== null && latency_ms > 150) {
    effectiveCapacityMbps = round(baseCapacityMbps * 0.85, 2);
  }

  const deviceUtilPct = round((active_devices_count / nominalDevices) * 100, 2);
  const bandwidthUtilPct = round((current_bandwidth_mbps / effectiveCapacityMbps) * 100, 2);
  const monthlyUtilPct = round((monthly_traffic_used_gb / monthlyLimitGb) * 100, 2);

  const overloadReasons: string[] = [];
  const degradedReasons: string[] = [];

  // Regras determinísticas de OVERLOADED (bloqueia novos peers e aciona failover)
  if (active_devices_count >= nominalDevices || deviceUtilPct >= operationalLimitPct) {
    overloadReasons.push(
      `Dispositivos ativos (${active_devices_count}/${nominalDevices} = ${deviceUtilPct}%) atingiram o limite operacional (${operationalLimitPct}%)`
    );
  }
  if (bandwidthUtilPct >= operationalLimitPct) {
    overloadReasons.push(
      `Banda medida (${current_bandwidth_mbps} Mbps / ${effectiveCapacityMbps} Mbps = ${bandwidthUtilPct}%) atingiu o limite operacional (${operationalLimitPct}%)`
    );
  }
  if (monthlyUtilPct >= 95) {
    overloadReasons.push(
      `Franquia mensal (${monthly_traffic_used_gb}/${monthlyLimitGb} GB = ${monthlyUtilPct}%) atingiu nível crítico (>= 95%)`
    );
  }
  if (cpuLoadPerCore >= 0.95) {
    overloadReasons.push(`CPU saturada (load/core = ${round(cpuLoadPerCore, 2)})`);
  }
  if (memory_used_percent >= 95) {
    overloadReasons.push(`Memória RAM crítica (${round(memory_used_percent, 1)}%)`);
  }

  if (overloadReasons.length > 0) {
    return {
      health_status: 'OVERLOADED',
      measured_capacity_mbps: effectiveCapacityMbps,
      device_utilization_percent: deviceUtilPct,
      bandwidth_utilization_percent: bandwidthUtilPct,
      monthly_traffic_utilization_percent: monthlyUtilPct,
      reasons: overloadReasons,
    };
  }

  // Regras determinísticas de DEGRADED (alerta antecipado, reduz peso no balanceador)
  if (deviceUtilPct >= degradedThresholdPct) {
    degradedReasons.push(`Uso de dispositivos em faixa de atenção (${deviceUtilPct}%)`);
  }
  if (bandwidthUtilPct >= degradedThresholdPct) {
    degradedReasons.push(`Uso de banda em faixa de atenção (${bandwidthUtilPct}%)`);
  }
  if (monthlyUtilPct >= operationalLimitPct) {
    degradedReasons.push(
      `Franquia mensal (${monthly_traffic_used_gb}/${monthlyLimitGb} GB = ${monthlyUtilPct}%) atingiu o limite operacional (>= ${operationalLimitPct}%)`
    );
  }
  if (latency_ms !== null && latency_ms > 120) {
    degradedReasons.push(`Latência elevada para o control plane (${round(latency_ms, 1)} ms)`);
  }
  if (memory_used_percent >= 85) {
    degradedReasons.push(`Memória RAM elevada (${round(memory_used_percent, 1)}%)`);
  }
  if (reconcile_errors_count > 0) {
    degradedReasons.push(`${reconcile_errors_count} erro(s) na última reconciliação de peers`);
  }

  const status: HealthStatus = degradedReasons.length > 0 ? 'DEGRADED' : 'HEALTHY';

  return {
    health_status: status,
    measured_capacity_mbps: effectiveCapacityMbps,
    device_utilization_percent: deviceUtilPct,
    bandwidth_utilization_percent: bandwidthUtilPct,
    monthly_traffic_utilization_percent: monthlyUtilPct,
    reasons: degradedReasons,
  };
}

export interface PrometheusMetricsSnapshot {
  server_id: string;
  interface_name: string;
  health_status: HealthStatus;
  active_devices_count: number;
  configured_peers_count: number;
  current_bandwidth_mbps: number;
  measured_capacity_mbps: number;
  monthly_traffic_used_gb: number;
  monthly_traffic_limit_gb: number;
  reconciled_added_total: number;
  reconciled_removed_total: number;
  reconciled_errors_total: number;
}

const HEALTH_STATE_CODE: Record<HealthStatus, number> = {
  HEALTHY: 0,
  DEGRADED: 1,
  OVERLOADED: 2,
  OFFLINE: 3,
};

export function formatPrometheusMetrics(snapshot: PrometheusMetricsSnapshot): string {
  const labels = `server_id="${snapshot.server_id}",interface="${snapshot.interface_name}"`;
  return [
    '# HELP newlauncher_wg_health_state Estado de saude da VPS WireGuard (0=HEALTHY, 1=DEGRADED, 2=OVERLOADED, 3=OFFLINE)',
    '# TYPE newlauncher_wg_health_state gauge',
    `newlauncher_wg_health_state{${labels}} ${HEALTH_STATE_CODE[snapshot.health_status]}`,
    '# HELP newlauncher_wg_active_devices Dispositivos com handshake WireGuard ativo',
    '# TYPE newlauncher_wg_active_devices gauge',
    `newlauncher_wg_active_devices{${labels}} ${snapshot.active_devices_count}`,
    '# HELP newlauncher_wg_configured_peers Total de peers configurados na interface WireGuard',
    '# TYPE newlauncher_wg_configured_peers gauge',
    `newlauncher_wg_configured_peers{${labels}} ${snapshot.configured_peers_count}`,
    '# HELP newlauncher_wg_current_bandwidth_mbps Banda medida atual em Mbps',
    '# TYPE newlauncher_wg_current_bandwidth_mbps gauge',
    `newlauncher_wg_current_bandwidth_mbps{${labels}} ${snapshot.current_bandwidth_mbps}`,
    '# HELP newlauncher_wg_measured_capacity_mbps Capacidade efetiva medida em Mbps',
    '# TYPE newlauncher_wg_measured_capacity_mbps gauge',
    `newlauncher_wg_measured_capacity_mbps{${labels}} ${snapshot.measured_capacity_mbps}`,
    '# HELP newlauncher_wg_monthly_traffic_used_gb Trafego mensal consumido em GB',
    '# TYPE newlauncher_wg_monthly_traffic_used_gb gauge',
    `newlauncher_wg_monthly_traffic_used_gb{${labels}} ${snapshot.monthly_traffic_used_gb}`,
    '# HELP newlauncher_wg_monthly_traffic_limit_gb Limite mensal de trafego em GB',
    '# TYPE newlauncher_wg_monthly_traffic_limit_gb gauge',
    `newlauncher_wg_monthly_traffic_limit_gb{${labels}} ${snapshot.monthly_traffic_limit_gb}`,
    '# HELP newlauncher_wg_peers_reconciled_total Total acumulado de operacoes de reconciliacao de peers',
    '# TYPE newlauncher_wg_peers_reconciled_total counter',
    `newlauncher_wg_peers_reconciled_total{${labels},action="added"} ${snapshot.reconciled_added_total}`,
    `newlauncher_wg_peers_reconciled_total{${labels},action="removed"} ${snapshot.reconciled_removed_total}`,
    `newlauncher_wg_peers_reconciled_total{${labels},action="error"} ${snapshot.reconciled_errors_total}`,
    '',
  ].join('\n');
}
