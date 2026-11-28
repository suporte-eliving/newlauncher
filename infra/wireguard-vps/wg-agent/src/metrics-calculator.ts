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
  TrafficMeasurement,
  WgPeerDump,
} from './types.ts';

const BYTES_PER_GB = 1_000_000_000; // Base decimal padrão de franquia de VPS (1 GB = 10^9 bytes)

interface PersistedTrafficState {
  month_key: string;
  monthly_traffic_used_bytes: number;
  last_sample_epoch: number;
  peer_counters: Record<string, { rx_bytes: number; tx_bytes: number }>;
}

function getMonthKey(epochSeconds: number): string {
  const dt = new Date(epochSeconds * 1000);
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export class TrafficTracker {
  private readonly stateFilePath: string | null;
  private state: PersistedTrafficState;

  constructor(options: { stateFilePath?: string; initialEpochSeconds?: number } = {}) {
    this.stateFilePath = options.stateFilePath ?? null;
    const nowEpoch = options.initialEpochSeconds ?? Math.floor(Date.now() / 1000);

    this.state = {
      month_key: getMonthKey(nowEpoch),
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
        parsed.monthly_traffic_used_bytes >= 0
      ) {
        this.state = {
          month_key: parsed.month_key,
          monthly_traffic_used_bytes: parsed.monthly_traffic_used_bytes,
          last_sample_epoch:
            typeof parsed.last_sample_epoch === 'number' ? parsed.last_sample_epoch : 0,
          peer_counters:
            parsed.peer_counters && typeof parsed.peer_counters === 'object'
              ? parsed.peer_counters
              : {},
        };
      }
    } catch {
      // Se arquivo de estado estiver corrompido, continua com estado limpo sem derrubar o agente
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
    } catch {
      // Falha de persistência não interrompe controle WireGuard
    }
  }

  /**
   * Processa uma amostra real de peers do `wg show dump`, computando:
   *  - deltas RX/TX por peer (tratando corretamente reset de contadores após reboot)
   *  - banda atual medida em Mbps
   *  - consumo mensal acumulado em GB com virada automática de mês UTC
   */
  recordSample(peers: WgPeerDump[], sampleEpochSeconds: number): TrafficMeasurement {
    const currentMonth = getMonthKey(sampleEpochSeconds);
    if (this.state.month_key !== currentMonth) {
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
    const nextCounters: Record<string, { rx_bytes: number; tx_bytes: number }> = {};

    for (const peer of peers) {
      const prev = this.state.peer_counters[peer.client_public_key];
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
    this.state.monthly_traffic_used_bytes += totalDeltaBytes;
    this.state.last_sample_epoch = sampleEpochSeconds;
    this.state.peer_counters = nextCounters;
    this.saveState();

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
  if (monthlyUtilPct >= 80) {
    degradedReasons.push(`Franquia mensal acima de 80% (${monthlyUtilPct}%)`);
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
