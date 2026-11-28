// =============================================================================
// NewLauncher v2.0 — Cliente HTTP do Heartbeat de Infraestrutura WireGuard
// Comunica com POST /api/v1/infra/wg-agent/heartbeat via X-VPN-Server-Key.
// =============================================================================

import type {
  AuthorizedPeer,
  HeartbeatPayload,
  HeartbeatResponseData,
  ServerCapacityConfig,
} from './types.ts';

export interface HeartbeatClientOptions {
  apiBaseUrl: string;
  serverId: string;
  serverKey: string;
  timeoutMs?: number;
}

export interface HeartbeatCallResult {
  data: HeartbeatResponseData;
  latency_ms: number;
}

function normalizePeerFromApi(raw: unknown): AuthorizedPeer | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const pubKey =
    (typeof obj.client_public_key === 'string' && obj.client_public_key) ||
    (typeof obj.public_key === 'string' && obj.public_key) ||
    (typeof obj.publicKey === 'string' && obj.publicKey) ||
    '';

  if (!pubKey) {
    return null;
  }

  const assignedV4 =
    typeof obj.assigned_ip_v4 === 'string'
      ? obj.assigned_ip_v4
      : typeof obj.assignedIpV4 === 'string'
        ? obj.assignedIpV4
        : null;
  const assignedV6 =
    typeof obj.assigned_ip_v6 === 'string'
      ? obj.assigned_ip_v6
      : typeof obj.assignedIpV6 === 'string'
        ? obj.assignedIpV6
        : null;
  const allowedIps = Array.isArray(obj.allowed_ips)
    ? obj.allowed_ips.filter((x): x is string => typeof x === 'string')
    : undefined;
  const keepalive =
    typeof obj.persistent_keepalive === 'number'
      ? obj.persistent_keepalive
      : typeof obj.persistentKeepalive === 'number'
        ? obj.persistentKeepalive
        : null;
  const status = obj.status === 'REVOKED' ? 'REVOKED' : 'ACTIVE';

  return {
    client_public_key: pubKey,
    assigned_ip_v4: assignedV4,
    assigned_ip_v6: assignedV6,
    allowed_ips: allowedIps,
    persistent_keepalive: keepalive,
    status,
  };
}

export class HeartbeatClient {
  private readonly endpointUrl: string;
  private readonly serverId: string;
  private readonly serverKey: string;
  private readonly timeoutMs: number;

  constructor(options: HeartbeatClientOptions) {
    const cleanBase = options.apiBaseUrl.replace(/\/+$/, '');
    this.endpointUrl = `${cleanBase}/api/v1/infra/wg-agent/heartbeat`;
    this.serverId = options.serverId;
    this.serverKey = options.serverKey;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async sendHeartbeat(payload: HeartbeatPayload): Promise<HeartbeatCallResult> {
    const startedAt = performance.now();
    const response = await fetch(this.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-VPN-Server-Key': this.serverKey,
        'X-VPN-Server-Id': this.serverId,
        'User-Agent': 'NewLauncher-WG-Agent/2.0.0',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `Resposta não-JSON do backend em ${this.endpointUrl} (HTTP ${response.status})`
      );
    }

    if (!response.ok) {
      const errObj =
        body && typeof body === 'object' && 'error' in body
          ? (body as { error?: { code?: string; message?: string } }).error
          : undefined;
      throw new Error(
        `Heartbeat rejeitado (HTTP ${response.status}): ${errObj?.code ?? 'HTTP_ERROR'} - ${errObj?.message ?? response.statusText}`
      );
    }

    const envelope = body as { success?: boolean; data?: Record<string, unknown> };
    if (envelope.success === false || !envelope.data || typeof envelope.data !== 'object') {
      throw new Error('Envelope inválido na resposta do heartbeat (esperado { success: true, data })');
    }

    const dataObj = envelope.data;
    const rawAuthorized = Array.isArray(dataObj.authorized_peers)
      ? dataObj.authorized_peers
      : Array.isArray(dataObj.peers)
        ? dataObj.peers
        : [];

    const authorizedPeers: AuthorizedPeer[] = [];
    const revokedPeers = new Set<string>();

    for (const item of rawAuthorized) {
      const peer = normalizePeerFromApi(item);
      if (!peer) continue;
      if (peer.status === 'REVOKED') {
        revokedPeers.add(peer.client_public_key);
      } else {
        authorizedPeers.push(peer);
      }
    }

    if (Array.isArray(dataObj.revoked_peers)) {
      for (const item of dataObj.revoked_peers) {
        if (typeof item === 'string' && item.length > 0) {
          revokedPeers.add(item);
        } else if (item && typeof item === 'object' && 'client_public_key' in item) {
          const k = (item as { client_public_key?: unknown }).client_public_key;
          if (typeof k === 'string' && k.length > 0) {
            revokedPeers.add(k);
          }
        }
      }
    }

    const rawLimits =
      dataObj.server_limits && typeof dataObj.server_limits === 'object'
        ? (dataObj.server_limits as Partial<ServerCapacityConfig>)
        : undefined;

    return {
      latency_ms: latencyMs,
      data: {
        server_id: typeof dataObj.server_id === 'string' ? dataObj.server_id : undefined,
        sync_interval_seconds:
          typeof dataObj.sync_interval_seconds === 'number'
            ? dataObj.sync_interval_seconds
            : undefined,
        server_limits: rawLimits,
        authorized_peers: authorizedPeers,
        revoked_peers: Array.from(revokedPeers),
      },
    };
  }
}
