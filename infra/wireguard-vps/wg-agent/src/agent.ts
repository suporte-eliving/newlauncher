// =============================================================================
// NewLauncher v2.0 — Orquestrador Principal do Agente WireGuard (WgControlAgent)
// =============================================================================

import { timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cpus, freemem, loadavg, totalmem, uptime } from 'node:os';
import { HeartbeatClient } from './heartbeat-client.ts';
import {
  evaluateServerHealth,
  formatPrometheusMetrics,
  TrafficTracker,
} from './metrics-calculator.ts';
import {
  computePeerDiff,
  computeShapingBandwidthMbps,
  reconcilePeers,
  SystemWgCommandExecutor,
} from './peer-reconciler.ts';
import type {
  AgentConfig,
  HealthEvaluationResult,
  HeartbeatPayload,
  PeerDiffPlan,
  ReconcileResult,
  ServerCapacityConfig,
  TrafficMeasurement,
  WgCommandExecutor,
  WgDumpResult,
} from './types.ts';
import { parseWgDump } from './wg-dump-parser.ts';

export interface SyncCycleSummary {
  dump: WgDumpResult;
  traffic: TrafficMeasurement;
  health: HealthEvaluationResult;
  payload: HeartbeatPayload;
  diff: PeerDiffPlan;
  reconcile: ReconcileResult;
  backend_latency_ms: number;
}

export interface WgControlAgentDeps {
  executor?: WgCommandExecutor;
  heartbeatClient?: HeartbeatClient;
  trafficTracker?: TrafficTracker;
  nowProvider?: () => number;
  systemStatsProvider?: () => {
    cpu_load_1m: number;
    cpu_cores: number;
    memory_used_percent: number;
    uptime_seconds: number;
  };
}

export class WgControlAgent {
  private readonly config: AgentConfig;
  private capacity: ServerCapacityConfig;
  private readonly executor: WgCommandExecutor;
  private readonly heartbeatClient: HeartbeatClient;
  private readonly trafficTracker: TrafficTracker;
  private readonly nowProvider: () => number;
  private readonly systemStatsProvider: NonNullable<WgControlAgentDeps['systemStatsProvider']>;

  private timer: NodeJS.Timeout | null = null;
  private metricsServer: Server | null = null;
  private lastLatencyMs: number | null = null;
  private lastReconcileErrors = 0;
  private lastSummary: SyncCycleSummary | null = null;
  private reconciledAddedTotal = 0;
  private reconciledRemovedTotal = 0;
  private reconciledErrorsTotal = 0;
  private lastShapingBandwidthMbps: number | null = null;
  private lastShapingQdisc: 'cake' | 'fq_codel' | 'none' = 'none';
  private running = false;
  private inFlightRunOnce: Promise<SyncCycleSummary> | null = null;

  constructor(config: AgentConfig, deps: WgControlAgentDeps = {}) {
    this.config = { ...config };
    this.executor = deps.executor ?? new SystemWgCommandExecutor();
    this.heartbeatClient =
      deps.heartbeatClient ??
      new HeartbeatClient({
        apiBaseUrl: config.apiBaseUrl,
        serverId: config.serverId,
        serverKey: config.serverKey,
        timeoutMs: config.httpTimeoutMs,
      });
    this.nowProvider = deps.nowProvider ?? (() => Math.floor(Date.now() / 1000));
    this.trafficTracker =
      deps.trafficTracker ??
      new TrafficTracker({
        stateFilePath: config.stateFilePath,
        initialEpochSeconds: this.nowProvider(),
        timeZone: config.timeZone,
      });
    const persistedLimits = this.trafficTracker.getLastServerLimits();
    this.capacity = persistedLimits ? { ...persistedLimits } : { ...config.capacity };
    this.systemStatsProvider =
      deps.systemStatsProvider ??
      (() => {
        const totalMem = totalmem();
        const freeMem = freemem();
        const memPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : 0;
        const load1m = Math.round((loadavg()[0] ?? 0) * 100) / 100;
        return {
          cpu_load_1m: load1m,
          cpu_cores: Math.max(1, cpus().length),
          memory_used_percent: memPct,
          uptime_seconds: Math.floor(uptime()),
        };
      });
  }

  /**
   * Retorna o intervalo efetivo de sincronização em ms (piso real de 1s, sem clamp artificial de 5s).
   */
  getSyncIntervalMs(): number {
    return Math.max(1, this.config.syncIntervalSeconds) * 1000;
  }

  getMetricsServerPort(): number | null {
    const addr = this.metricsServer?.address();
    if (addr && typeof addr === 'object') {
      return (addr as AddressInfo).port;
    }
    return null;
  }

  private isAuthorizedServerKey(providedHeader: string | string[] | undefined): boolean {
    const raw = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
    if (typeof raw !== 'string' || !raw || !this.config.serverKey) {
      return false;
    }
    const providedBuf = Buffer.from(raw, 'utf8');
    const expectedBuf = Buffer.from(this.config.serverKey, 'utf8');
    if (providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return timingSafeEqual(providedBuf, expectedBuf);
  }

  /**
   * Executa um ciclo completo de telemetria + heartbeat + reconciliação de peers
   * com dedupe de concorrência para nunca sobrepor ciclos simultâneos.
   */
  async runOnce(): Promise<SyncCycleSummary> {
    if (this.inFlightRunOnce) {
      return this.inFlightRunOnce;
    }
    const promise = this.executeRunOnce().finally(() => {
      if (this.inFlightRunOnce === promise) {
        this.inFlightRunOnce = null;
      }
    });
    this.inFlightRunOnce = promise;
    return promise;
  }

  private async executeRunOnce(): Promise<SyncCycleSummary> {
    const nowEpoch = this.nowProvider();
    const rawDump = await this.executor.dump(this.config.wgInterface);
    const dump = parseWgDump(rawDump, {
      interfaceName: this.config.wgInterface,
      nowEpochSeconds: nowEpoch,
      handshakeActiveWindowSeconds: this.config.handshakeActiveWindowSeconds,
    });

    const traffic = this.trafficTracker.recordSample(dump.peers, nowEpoch);
    const sys = this.systemStatsProvider();

    const health = evaluateServerHealth({
      active_devices_count: dump.active_peers_count,
      current_bandwidth_mbps: traffic.current_bandwidth_mbps,
      monthly_traffic_used_gb: traffic.monthly_traffic_used_gb,
      capacity: this.capacity,
      latency_ms: this.lastLatencyMs,
      cpu_load_1m: sys.cpu_load_1m,
      cpu_cores: sys.cpu_cores,
      memory_used_percent: sys.memory_used_percent,
      reconcile_errors_count: this.lastReconcileErrors,
      interface_up: true,
    });

    const payload: HeartbeatPayload = {
      server_id: this.config.serverId,
      interface: dump.iface.interface_name,
      public_key: dump.iface.public_key,
      listen_port: dump.iface.listen_port,
      active_devices_count: dump.active_peers_count,
      configured_peers_count: dump.configured_peers_count,
      nominal_capacity_devices: this.capacity.nominal_capacity_devices,
      measured_capacity_mbps: health.measured_capacity_mbps,
      current_bandwidth_mbps: traffic.current_bandwidth_mbps,
      monthly_traffic_used_gb: traffic.monthly_traffic_used_gb,
      monthly_traffic_limit_gb: this.capacity.monthly_traffic_limit_gb,
      month_key: traffic.month_key,
      operational_limit_percent: this.capacity.operational_limit_percent,
      latency_ms: this.lastLatencyMs,
      health_status: health.health_status,
      health_reasons: health.reasons,
      utilization: {
        devices_percent: health.device_utilization_percent,
        bandwidth_percent: health.bandwidth_utilization_percent,
        monthly_traffic_percent: health.monthly_traffic_utilization_percent,
      },
      system: sys,
      peers: dump.peers.map((peer) => {
        const delta = traffic.peer_deltas.get(peer.client_public_key);
        return {
          client_public_key: peer.client_public_key,
          public_key: peer.client_public_key,
          endpoint: peer.endpoint,
          allowed_ips: peer.allowed_ips,
          latest_handshake_epoch: peer.latest_handshake_epoch,
          latest_handshake_at: peer.latest_handshake_at,
          rx_bytes: peer.rx_bytes,
          tx_bytes: peer.tx_bytes,
          rx_delta_bytes: delta?.rx_delta_bytes ?? 0,
          tx_delta_bytes: delta?.tx_delta_bytes ?? 0,
          persistent_keepalive: peer.persistent_keepalive,
          active: peer.active,
        };
      }),
      reported_at: new Date(nowEpoch * 1000).toISOString(),
      agent_version: '2.0.0',
    };

    const hbResult = await this.heartbeatClient.sendHeartbeat(payload);
    this.lastLatencyMs = hbResult.latency_ms;

    // Atualiza limites operacionais remotamente se o Painel Master ajustar a VPS
    // e auto-hidrata consumo mensal caso o estado local tenha sido perdido/zerado
    if (hbResult.data.server_limits) {
      const limits = hbResult.data.server_limits;
      const nextCapacity: ServerCapacityConfig = {
        nominal_capacity_devices:
          typeof limits.nominal_capacity_devices === 'number' &&
          Number.isFinite(limits.nominal_capacity_devices) &&
          limits.nominal_capacity_devices > 0
            ? limits.nominal_capacity_devices
            : this.capacity.nominal_capacity_devices,
        measured_capacity_mbps:
          typeof limits.measured_capacity_mbps === 'number' &&
          Number.isFinite(limits.measured_capacity_mbps) &&
          limits.measured_capacity_mbps > 0
            ? limits.measured_capacity_mbps
            : this.capacity.measured_capacity_mbps,
        monthly_traffic_limit_gb:
          typeof limits.monthly_traffic_limit_gb === 'number' &&
          Number.isFinite(limits.monthly_traffic_limit_gb) &&
          limits.monthly_traffic_limit_gb > 0
            ? limits.monthly_traffic_limit_gb
            : this.capacity.monthly_traffic_limit_gb,
        operational_limit_percent:
          typeof limits.operational_limit_percent === 'number' &&
          Number.isFinite(limits.operational_limit_percent) &&
          limits.operational_limit_percent > 0
            ? limits.operational_limit_percent
            : this.capacity.operational_limit_percent,
      };
      this.capacity = nextCapacity;
      this.trafficTracker.setLastServerLimits(nextCapacity);

      if (
        typeof limits.monthly_traffic_month === 'string' &&
        limits.monthly_traffic_month.trim().length > 0 &&
        typeof limits.monthly_traffic_used_gb === 'number' &&
        Number.isFinite(limits.monthly_traffic_used_gb) &&
        limits.monthly_traffic_used_gb > 0
      ) {
        this.trafficTracker.hydrateMonthlyUsedGb(
          limits.monthly_traffic_month.trim(),
          limits.monthly_traffic_used_gb,
        );
      }
    }

    const diff = computePeerDiff(
      dump.peers,
      hbResult.data.authorized_peers,
      hbResult.data.revoked_peers,
      { allowedV4Subnet: this.config.wgSubnetV4 }
    );

    const allDesiredAllowedIps = [
      ...diff.toAdd.flatMap((x) => x.desired_allowed_ips),
      ...diff.toUpdate.flatMap((x) => x.desired_allowed_ips),
      ...dump.peers
        .filter((p) => diff.unchanged.includes(p.client_public_key))
        .flatMap((p) => p.allowed_ips),
    ];

    const reconcile = await reconcilePeers(this.config.wgInterface, diff, this.executor, {
      syncNftables: this.config.syncNftables,
      allDesiredAllowedIps,
    });

    const configuredAfterReconcile =
      diff.unchanged.length + diff.toAdd.length + diff.toUpdate.length;
    await this.applyOptionalBandwidthShaping(
      reconcile,
      dump.active_peers_count,
      configuredAfterReconcile,
    );

    this.reconciledAddedTotal += reconcile.added.length;
    this.reconciledRemovedTotal += reconcile.removed.length;
    this.reconciledErrorsTotal += reconcile.errors.length;
    this.lastReconcileErrors = reconcile.errors.length;

    const summary: SyncCycleSummary = {
      dump,
      traffic,
      health,
      payload,
      diff,
      reconcile,
      backend_latency_ms: hbResult.latency_ms,
    };
    this.lastSummary = summary;
    return summary;
  }

  /**
   * Aplica shaping econômico opcional (`NL_WG_PEER_MAX_MBPS`) via `tc qdisc replace` (CAKE/fq_codel)
   * de forma 100% idempotente e resiliente — nunca falha o agente se `tc` estiver indisponível.
   */
  private async applyOptionalBandwidthShaping(
    reconcile: ReconcileResult,
    activePeersCount: number,
    configuredPeersCount: number,
  ): Promise<void> {
    const peerMaxMbps = this.config.peerMaxMbps ?? 0;
    if (peerMaxMbps <= 0 || !this.executor.applyBandwidthShaping) {
      return;
    }

    const totalMbps = computeShapingBandwidthMbps({
      peerMaxMbps,
      activePeersCount,
      configuredPeersCount,
      maxServerMbps: this.capacity.measured_capacity_mbps,
    });
    if (totalMbps <= 0) {
      return;
    }

    if (this.lastShapingBandwidthMbps === totalMbps && this.lastShapingQdisc !== 'none') {
      reconcile.shaping_applied = true;
      reconcile.shaping_qdisc = this.lastShapingQdisc;
      reconcile.shaping_bandwidth_mbps = totalMbps;
      return;
    }

    try {
      const shaping = await this.executor.applyBandwidthShaping(
        this.config.wgInterface,
        totalMbps,
        peerMaxMbps,
      );
      reconcile.shaping_applied = shaping.applied;
      reconcile.shaping_qdisc = shaping.qdisc;
      reconcile.shaping_bandwidth_mbps = shaping.bandwidth_mbps;

      if (shaping.applied) {
        this.lastShapingBandwidthMbps = shaping.bandwidth_mbps;
        this.lastShapingQdisc = shaping.qdisc;
        if (shaping.warning) {
          console.warn(
            JSON.stringify({
              level: 'warn',
              event: 'wg_shaping_fallback',
              server_id: this.config.serverId,
              interface: this.config.wgInterface,
              qdisc: shaping.qdisc,
              bandwidth_mbps: shaping.bandwidth_mbps,
              message: shaping.warning,
            }),
          );
        }
      } else {
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'wg_shaping_skipped',
            server_id: this.config.serverId,
            interface: this.config.wgInterface,
            bandwidth_mbps: totalMbps,
            message: shaping.warning ?? 'Shaping tc não disponível neste ambiente.',
          }),
        );
      }
    } catch (err) {
      reconcile.shaping_applied = false;
      reconcile.shaping_qdisc = 'none';
      reconcile.shaping_bandwidth_mbps = totalMbps;
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'wg_shaping_error_ignored',
          server_id: this.config.serverId,
          interface: this.config.wgInterface,
          bandwidth_mbps: totalMbps,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  getPrometheusMetrics(): string {
    const s = this.lastSummary;
    return formatPrometheusMetrics({
      server_id: this.config.serverId,
      interface_name: this.config.wgInterface,
      health_status: s?.health.health_status ?? 'HEALTHY',
      active_devices_count: s?.dump.active_peers_count ?? 0,
      configured_peers_count: s?.dump.configured_peers_count ?? 0,
      current_bandwidth_mbps: s?.traffic.current_bandwidth_mbps ?? 0,
      measured_capacity_mbps:
        s?.health.measured_capacity_mbps ?? this.capacity.measured_capacity_mbps,
      monthly_traffic_used_gb: this.trafficTracker.getMonthlyTrafficUsedGb(),
      monthly_traffic_limit_gb: this.capacity.monthly_traffic_limit_gb,
      reconciled_added_total: this.reconciledAddedTotal,
      reconciled_removed_total: this.reconciledRemovedTotal,
      reconciled_errors_total: this.reconciledErrorsTotal,
    });
  }

  startMetricsServer(portOverride?: number): Promise<void> {
    const configuredPort = portOverride ?? this.config.metricsPort;
    if (portOverride === undefined && (!configuredPort || configuredPort <= 0)) {
      return Promise.resolve();
    }
    const host = this.config.metricsHost ?? '127.0.0.1';
    const port = configuredPort ?? 0;

    return new Promise((resolve, reject) => {
      const srv = createServer((req, res) => {
        const pathname = (req.url ?? '').split('?')[0];
        if (req.method === 'GET' && pathname === '/metrics') {
          res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
          res.end(this.getPrometheusMetrics());
          return;
        }
        if (req.method === 'GET' && pathname === '/healthz') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              server_id: this.config.serverId,
              health_status: this.lastSummary?.health.health_status ?? 'INITIALIZING',
            })
          );
          return;
        }
        if (req.method === 'POST' && pathname === '/reconcile-now') {
          if (!this.isAuthorizedServerKey(req.headers['x-vpn-server-key'])) {
            req.resume();
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: false,
                error: 'INVALID_VPN_SERVER_KEY',
              })
            );
            return;
          }
          req.resume();
          void this.runOnce()
            .then((summary) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  reconcile: summary.reconcile,
                })
              );
            })
            .catch((err) => {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                })
              );
            });
          return;
        }
        res.writeHead(404);
        res.end('Not Found\n');
      });

      srv.once('error', reject);
      srv.listen(port, host, () => {
        this.metricsServer = srv;
        resolve();
      });
    });
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    await this.startMetricsServer();

    const tick = async (): Promise<void> => {
      if (!this.running) return;
      try {
        const res = await this.runOnce();
        console.log(
          JSON.stringify({
            level: 'info',
            event: 'wg_sync_ok',
            server_id: this.config.serverId,
            health_status: res.health.health_status,
            active_devices: res.dump.active_peers_count,
            bandwidth_mbps: res.traffic.current_bandwidth_mbps,
            monthly_gb: res.traffic.monthly_traffic_used_gb,
            added: res.reconcile.added.length,
            updated: res.reconcile.updated.length,
            removed: res.reconcile.removed.length,
            errors: res.reconcile.errors.length,
            latency_ms: res.backend_latency_ms,
          })
        );
      } catch (err) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'wg_sync_failed',
            server_id: this.config.serverId,
            message: err instanceof Error ? err.message : String(err),
          })
        );
      }
      if (this.running) {
        this.timer = setTimeout(() => {
          void tick();
        }, Math.max(1, this.config.syncIntervalSeconds) * 1000);
      }
    };

    await tick();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.metricsServer) {
      await new Promise<void>((resolve) => {
        this.metricsServer?.close(() => resolve());
      });
      this.metricsServer = null;
    }
  }
}
