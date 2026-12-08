// =============================================================================
// NewLauncher v2.0 — Contratos de Tipos do Agente WireGuard (wg-agent)
// Alinhados a contracts/api-contract.md e contracts/database-entities.md
// =============================================================================

export type HealthStatus = 'HEALTHY' | 'DEGRADED' | 'OVERLOADED' | 'OFFLINE';

export interface WgInterfaceDump {
  interface_name: string;
  public_key: string;
  listen_port: number;
  fwmark: string | null;
}

export interface WgPeerDump {
  client_public_key: string;
  has_preshared_key: boolean;
  endpoint: string | null;
  allowed_ips: string[];
  latest_handshake_epoch: number;
  latest_handshake_at: string | null;
  rx_bytes: number;
  tx_bytes: number;
  persistent_keepalive: number | null;
  active: boolean;
}

export interface WgDumpResult {
  iface: WgInterfaceDump;
  peers: WgPeerDump[];
  active_peers_count: number;
  configured_peers_count: number;
  collected_at_epoch: number;
}

export interface AuthorizedPeer {
  client_public_key: string;
  assigned_ip_v4?: string | null;
  assigned_ip_v6?: string | null;
  allowed_ips?: string[];
  persistent_keepalive?: number | null;
  status?: 'ACTIVE' | 'REVOKED';
}

export interface PeerUpdateChange {
  peer: AuthorizedPeer;
  desired_allowed_ips: string[];
  previous_allowed_ips: string[];
  desired_keepalive: number | null;
}

export interface PeerDiffPlan {
  toAdd: Array<{ peer: AuthorizedPeer; desired_allowed_ips: string[]; desired_keepalive: number | null }>;
  toUpdate: PeerUpdateChange[];
  toRemove: string[];
  unchanged: string[];
  rejected: Array<{ client_public_key: string; reason: string }>;
}

export interface ShapingResult {
  applied: boolean;
  qdisc: 'cake' | 'fq_codel' | 'none';
  bandwidth_mbps: number;
  warning?: string;
}

export interface ReconcileResult {
  added: string[];
  updated: string[];
  removed: string[];
  rejected: Array<{ client_public_key: string; reason: string }>;
  errors: Array<{ client_public_key: string; action: 'add' | 'update' | 'remove' | 'nft'; message: string }>;
  nftables_synced: boolean;
  shaping_applied?: boolean;
  shaping_qdisc?: 'cake' | 'fq_codel' | 'none';
  shaping_bandwidth_mbps?: number;
}

export interface ServerCapacityConfig {
  nominal_capacity_devices: number;
  measured_capacity_mbps: number;
  monthly_traffic_limit_gb: number;
  operational_limit_percent: number;
}

export interface PeerTrafficSnapshot {
  client_public_key: string;
  rx_bytes: number;
  tx_bytes: number;
  rx_delta_bytes: number;
  tx_delta_bytes: number;
}

export interface TrafficMeasurement {
  elapsed_seconds: number;
  total_delta_rx_bytes: number;
  total_delta_tx_bytes: number;
  current_bandwidth_mbps: number;
  monthly_traffic_used_bytes: number;
  monthly_traffic_used_gb: number;
  month_key: string;
  peer_deltas: Map<string, { rx_delta_bytes: number; tx_delta_bytes: number }>;
}

export interface HealthEvaluationInput {
  active_devices_count: number;
  current_bandwidth_mbps: number;
  monthly_traffic_used_gb: number;
  capacity: ServerCapacityConfig;
  latency_ms?: number | null;
  cpu_load_1m?: number;
  cpu_cores?: number;
  memory_used_percent?: number;
  reconcile_errors_count?: number;
  interface_up?: boolean;
}

export interface HealthEvaluationResult {
  health_status: HealthStatus;
  measured_capacity_mbps: number;
  device_utilization_percent: number;
  bandwidth_utilization_percent: number;
  monthly_traffic_utilization_percent: number;
  reasons: string[];
}

export interface HeartbeatPeerReport {
  client_public_key: string;
  public_key: string;
  endpoint: string | null;
  allowed_ips: string[];
  latest_handshake_epoch: number;
  latest_handshake_at: string | null;
  rx_bytes: number;
  tx_bytes: number;
  rx_delta_bytes: number;
  tx_delta_bytes: number;
  persistent_keepalive: number | null;
  active: boolean;
}

export interface HeartbeatPayload {
  server_id: string;
  interface: string;
  public_key: string;
  listen_port: number;
  active_devices_count: number;
  configured_peers_count: number;
  nominal_capacity_devices: number;
  measured_capacity_mbps: number;
  current_bandwidth_mbps: number;
  monthly_traffic_used_gb: number;
  monthly_traffic_limit_gb: number;
  month_key: string;
  operational_limit_percent: number;
  latency_ms: number | null;
  health_status: HealthStatus;
  health_reasons: string[];
  utilization: {
    devices_percent: number;
    bandwidth_percent: number;
    monthly_traffic_percent: number;
  };
  system: {
    cpu_load_1m: number;
    cpu_cores: number;
    memory_used_percent: number;
    uptime_seconds: number;
  };
  peers: HeartbeatPeerReport[];
  reported_at: string;
  agent_version: string;
}

export interface HeartbeatServerLimits extends Partial<ServerCapacityConfig> {
  monthly_traffic_used_gb?: number;
  monthly_traffic_month?: string | null;
}

export interface HeartbeatResponseData {
  server_id?: string;
  sync_interval_seconds?: number;
  server_limits?: HeartbeatServerLimits;
  authorized_peers: AuthorizedPeer[];
  revoked_peers: string[];
}

export interface WgCommandExecutor {
  dump(iface: string): Promise<string>;
  setPeer(
    iface: string,
    publicKey: string,
    allowedIps: string[],
    persistentKeepalive: number | null
  ): Promise<void>;
  removePeer(iface: string, publicKey: string): Promise<void>;
  syncNftAuthorizedPeers?(ipv4List: string[], ipv6List: string[]): Promise<void>;
  applyBandwidthShaping?(
    iface: string,
    totalBandwidthMbps: number,
    peerMaxMbps: number
  ): Promise<ShapingResult>;
}

export interface AgentConfig {
  apiBaseUrl: string;
  serverId: string;
  serverKey: string;
  wgInterface: string;
  wgSubnetV4?: string;
  wgSubnetV6?: string;
  syncIntervalSeconds: number;
  handshakeActiveWindowSeconds: number;
  httpTimeoutMs: number;
  capacity: ServerCapacityConfig;
  stateFilePath?: string;
  timeZone?: string;
  syncNftables: boolean;
  peerMaxMbps?: number;
  metricsHost?: string;
  metricsPort?: number;
}
