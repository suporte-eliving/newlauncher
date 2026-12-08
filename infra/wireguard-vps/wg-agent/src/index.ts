// =============================================================================
// NewLauncher v2.0 — Entrypoint do Serviço newlauncher-wg-agent (Node 26)
// =============================================================================

import { WgControlAgent } from './agent.ts';
import type { AgentConfig } from './types.ts';

function envString(name: string, fallback?: string): string {
  const value = process.env[name]?.trim();
  if (value && value.length > 0) {
    return value;
  }
  if (fallback !== undefined) {
    return fallback;
  }
  throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Variável numérica inválida ${name}="${raw}"`);
  }
  return parsed;
}

export function loadConfigFromEnv(): AgentConfig {
  return {
    apiBaseUrl: envString('NL_API_BASE_URL'),
    serverId: envString('NL_VPN_SERVER_ID', 'vps-sp-01'),
    serverKey: envString('NL_VPN_SERVER_KEY'),
    wgInterface: envString('NL_WG_INTERFACE', 'wg0'),
    wgSubnetV4: process.env.NL_WG_SUBNET_V4?.trim() || undefined,
    wgSubnetV6: process.env.NL_WG_SUBNET_V6?.trim() || undefined,
    syncIntervalSeconds: envNumber('NL_SYNC_INTERVAL_SECONDS', 2),
    handshakeActiveWindowSeconds: envNumber('NL_HANDSHAKE_ACTIVE_SECONDS', 180),
    httpTimeoutMs: envNumber('NL_HTTP_TIMEOUT_MS', 10_000),
    capacity: {
      nominal_capacity_devices: envNumber('NL_NOMINAL_CAPACITY_DEVICES', 120),
      measured_capacity_mbps: envNumber('NL_MEASURED_CAPACITY_MBPS', 250),
      monthly_traffic_limit_gb: envNumber('NL_MONTHLY_TRAFFIC_LIMIT_GB', 1000),
      operational_limit_percent: envNumber('NL_OPERATIONAL_LIMIT_PERCENT', 80),
    },
    stateFilePath:
      process.env.NL_STATE_FILE?.trim() || '/var/lib/newlauncher-wg-agent/traffic-state.json',
    timeZone: envString('NL_TIMEZONE', 'America/Sao_Paulo'),
    syncNftables: (process.env.NL_SYNC_NFTABLES ?? 'true').toLowerCase() === 'true',
    peerMaxMbps: Math.max(0, envNumber('NL_WG_PEER_MAX_MBPS', 0)),
    metricsHost: process.env.NL_METRICS_HOST?.trim() || '127.0.0.1',
    metricsPort: envNumber('NL_METRICS_PORT', 9108),
  };
}

async function main(): Promise<void> {
  const onceMode = process.argv.includes('--once');
  const config = loadConfigFromEnv();
  const agent = new WgControlAgent(config);

  if (onceMode) {
    const result = await agent.runOnce();
    console.log(
      JSON.stringify(
        {
          event: 'wg_sync_once_complete',
          server_id: config.serverId,
          health_status: result.health.health_status,
          active_devices: result.dump.active_peers_count,
          bandwidth_mbps: result.traffic.current_bandwidth_mbps,
          monthly_gb: result.traffic.monthly_traffic_used_gb,
          reconcile: result.reconcile,
        },
        null,
        2
      )
    );
    return;
  }

  const shutdown = async (signal: string): Promise<void> => {
    console.log(JSON.stringify({ level: 'info', event: 'wg_agent_shutdown', signal }));
    await agent.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await agent.start();
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      JSON.stringify({
        level: 'fatal',
        event: 'wg_agent_crash',
        message: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  });
}
