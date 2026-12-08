import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WgControlAgent } from '../src/agent.ts';
import type {
  AuthorizedPeer,
  HeartbeatPayload,
  WgCommandExecutor,
} from '../src/types.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

interface SimulatedPeerState {
  allowedIps: string[];
  keepalive: number | null;
  rx: number;
  tx: number;
  handshakeEpoch: number;
}

/**
 * Executor WireGuard em memória que reproduz o comportamento real do kernel `wg0`:
 * responde `wg show wg0 dump`, aplica `setPeer` e `removePeer`, e registra sync do nftables.
 */
class InMemoryWgKernel implements WgCommandExecutor {
  readonly serverPrivKey = genKey();
  readonly serverPubKey = genKey();
  readonly peers = new Map<string, SimulatedPeerState>();
  readonly commandLog: string[] = [];
  nftV4: string[] = [];
  nftV6: string[] = [];

  async dump(): Promise<string> {
    const lines = [`${this.serverPrivKey}\t${this.serverPubKey}\t51820\toff`];
    for (const [pubKey, st] of this.peers.entries()) {
      lines.push(
        `${pubKey}\t(none)\t177.80.1.10:51820\t${st.allowedIps.join(',')}\t${st.handshakeEpoch}\t${st.rx}\t${st.tx}\t${st.keepalive ?? 'off'}`
      );
    }
    return lines.join('\n') + '\n';
  }

  async setPeer(
    iface: string,
    publicKey: string,
    allowedIps: string[],
    persistentKeepalive: number | null
  ): Promise<void> {
    this.commandLog.push(`wg set ${iface} peer ${publicKey} allowed-ips ${allowedIps.join(',')}`);
    const existing = this.peers.get(publicKey);
    this.peers.set(publicKey, {
      allowedIps: [...allowedIps],
      keepalive: persistentKeepalive,
      rx: existing?.rx ?? 0,
      tx: existing?.tx ?? 0,
      handshakeEpoch: existing?.handshakeEpoch ?? 0,
    });
  }

  async removePeer(iface: string, publicKey: string): Promise<void> {
    this.commandLog.push(`wg set ${iface} peer ${publicKey} remove`);
    this.peers.delete(publicKey);
  }

  async syncNftAuthorizedPeers(ipv4List: string[], ipv6List: string[]): Promise<void> {
    this.nftV4 = ipv4List;
    this.nftV6 = ipv6List;
  }
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

describe('sync-e2e — Sincronização ponta a ponta com endpoint HTTP real local', () => {
  it('autentica via X-VPN-Server-Key, aplica/revoga peers e reporta OVERLOADED em carga real', async () => {
    const expectedServerKey = 'nl_vps_sp01_secret_test_key_9f8a7b6c';
    const peerExistingActive = genKey();
    const peerToRevoke = genKey();
    const peerNewAuthorized = genKey();

    let currentEpoch = 1_795_830_000;
    const receivedPayloads: HeartbeatPayload[] = [];
    let backendAuthorizedPeers: AuthorizedPeer[] = [
      {
        client_public_key: peerExistingActive,
        assigned_ip_v4: '10.90.1.10',
        assigned_ip_v6: 'fd90:4e4c::10',
        persistent_keepalive: 25,
        status: 'ACTIVE',
      },
      {
        client_public_key: peerNewAuthorized,
        assigned_ip_v4: '10.90.1.11',
        assigned_ip_v6: 'fd90:4e4c::11',
        persistent_keepalive: 25,
        status: 'ACTIVE',
      },
    ];
    let backendRevokedPeers: string[] = [peerToRevoke];

    // Sobe servidor HTTP REAL local na porta efêmera 127.0.0.1:0
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/api/v1/infra/wg-agent/heartbeat') {
        const keyHeader = req.headers['x-vpn-server-key'];
        if (keyHeader !== expectedServerKey) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              error: { code: 'INVALID_VPN_SERVER_KEY', message: 'Chave da VPS inválida' },
            })
          );
          return;
        }

        const payload = (await readJsonBody(req)) as HeartbeatPayload;
        receivedPayloads.push(payload);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: {
              server_id: 'vps-sp-01',
              sync_interval_seconds: 30,
              authorized_peers: backendAuthorizedPeers,
              revoked_peers: backendRevokedPeers,
            },
            meta: {},
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const apiBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const kernel = new InMemoryWgKernel();
      kernel.peers.set(peerExistingActive, {
        allowedIps: ['10.90.1.10/32', 'fd90:4e4c::10/128'],
        keepalive: 25,
        rx: 5_000_000,
        tx: 10_000_000,
        handshakeEpoch: currentEpoch - 20,
      });
      kernel.peers.set(peerToRevoke, {
        allowedIps: ['10.90.1.99/32'],
        keepalive: 25,
        rx: 1_000_000,
        tx: 2_000_000,
        handshakeEpoch: currentEpoch - 30,
      });

      // 1. Verifica rejeição com X-VPN-Server-Key inválida (HTTP 401)
      const unauthorizedAgent = new WgControlAgent(
        {
          apiBaseUrl,
          serverId: 'vps-sp-01',
          serverKey: 'chave-errada',
          wgInterface: 'wg0',
          wgSubnetV4: '10.90.1.0/24',
          syncIntervalSeconds: 30,
          handshakeActiveWindowSeconds: 180,
          httpTimeoutMs: 5000,
          capacity: {
            nominal_capacity_devices: 10,
            measured_capacity_mbps: 100,
            monthly_traffic_limit_gb: 500,
            operational_limit_percent: 80,
          },
          syncNftables: true,
        },
        { executor: kernel, nowProvider: () => currentEpoch }
      );
      await assert.rejects(() => unauthorizedAgent.runOnce(), /HTTP 401.*INVALID_VPN_SERVER_KEY/);

      // 2. Ciclo real autenticado (adiciona peerNewAuthorized, revoga peerToRevoke e atualiza nftables)
      const agent = new WgControlAgent(
        {
          apiBaseUrl,
          serverId: 'vps-sp-01',
          serverKey: expectedServerKey,
          wgInterface: 'wg0',
          wgSubnetV4: '10.90.1.0/24',
          syncIntervalSeconds: 30,
          handshakeActiveWindowSeconds: 180,
          httpTimeoutMs: 5000,
          capacity: {
            nominal_capacity_devices: 10,
            measured_capacity_mbps: 100,
            monthly_traffic_limit_gb: 500,
            operational_limit_percent: 80,
          },
          syncNftables: true,
        },
        {
          executor: kernel,
          nowProvider: () => currentEpoch,
          systemStatsProvider: () => ({
            cpu_load_1m: 0.25,
            cpu_cores: 2,
            memory_used_percent: 38.0,
            uptime_seconds: 7200,
          }),
        }
      );

      const cycle1 = await agent.runOnce();
      assert.equal(cycle1.health.health_status, 'HEALTHY');
      assert.deepEqual(cycle1.reconcile.added, [peerNewAuthorized]);
      assert.deepEqual(cycle1.reconcile.removed, [peerToRevoke]);
      assert.equal(cycle1.reconcile.nftables_synced, true);
      assert.equal(kernel.peers.has(peerToRevoke), false);
      assert.equal(kernel.peers.has(peerNewAuthorized), true);
      assert.deepEqual(kernel.nftV4, ['10.90.1.10', '10.90.1.11']);
      assert.deepEqual(kernel.nftV6, ['fd90:4e4c::10', 'fd90:4e4c::11']);
      assert.equal(receivedPayloads.length, 1);
      assert.equal(receivedPayloads[0]!.server_id, 'vps-sp-01');
      assert.equal(receivedPayloads[0]!.public_key, kernel.serverPubKey);
      assert.equal(receivedPayloads[0]!.peers[0]!.public_key, receivedPayloads[0]!.peers[0]!.client_public_key);

      // 3. Ciclo 2: simula pico real de tráfego (+110 MB em 10s = 88 Mbps > 80% de 100 Mbps -> OVERLOADED!)
      currentEpoch += 10;
      const activeState = kernel.peers.get(peerExistingActive)!;
      activeState.rx += 30_000_000;
      activeState.tx += 80_000_000;
      activeState.handshakeEpoch = currentEpoch - 5;

      const cycle2 = await agent.runOnce();
      assert.equal(cycle2.traffic.current_bandwidth_mbps, 88);
      assert.equal(cycle2.health.health_status, 'OVERLOADED');
      assert.equal(receivedPayloads.length, 2);
      assert.equal(receivedPayloads[1]!.health_status, 'OVERLOADED');
      assert.equal(receivedPayloads[1]!.current_bandwidth_mbps, 88);
      assert.equal(cycle2.reconcile.added.length, 0);
      assert.equal(cycle2.reconcile.removed.length, 0);

      // 4. Valida texto de métricas Prometheus gerado pelo agente após sobrecarga
      const prom = agent.getPrometheusMetrics();
      assert.match(prom, /newlauncher_wg_health_state\{server_id="vps-sp-01",interface="wg0"\} 2/);
      assert.match(prom, /newlauncher_wg_current_bandwidth_mbps\{server_id="vps-sp-01",interface="wg0"\} 88/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('envia month_key em America/Sao_Paulo, auto-hidrata consumo mensal do backend e reutiliza last_server_limits após restart', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-e2e-hydrate-'));
    const stateFile = join(tmpDir, 'traffic-state.json');
    const expectedServerKey = 'nl_vps_hydrate_secret_key';
    const peerA = genKey();

    // 2026-12-01T00:30:00Z = 2026-11-30 21:30:00 em Brasília -> month_key = '2026-11'
    let currentEpoch = Date.UTC(2026, 11, 1, 0, 30, 0) / 1000;
    const receivedPayloads: HeartbeatPayload[] = [];

    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/api/v1/infra/wg-agent/heartbeat') {
        const payload = (await readJsonBody(req)) as HeartbeatPayload;
        receivedPayloads.push(payload);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: {
              server_id: 'vps-br-sp-01',
              server_limits: {
                nominal_capacity_devices: 150,
                measured_capacity_mbps: 500,
                monthly_traffic_limit_gb: 2000,
                operational_limit_percent: 85,
                monthly_traffic_used_gb: 1640, // 82% de 2000 GB -> HEALTHY com limite 85% (seria DEGRADED em 80%!)
                monthly_traffic_month: '2026-11',
              },
              authorized_peers: [
                {
                  client_public_key: peerA,
                  assigned_ip_v4: '10.90.1.10',
                  persistent_keepalive: 25,
                  status: 'ACTIVE',
                },
              ],
              revoked_peers: [],
            },
            meta: {},
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const apiBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const kernel = new InMemoryWgKernel();
      kernel.peers.set(peerA, {
        allowedIps: ['10.90.1.10/32'],
        keepalive: 25,
        rx: 50_000_000,
        tx: 50_000_000,
        handshakeEpoch: currentEpoch - 10,
      });

      const baseEnvConfig = {
        apiBaseUrl,
        serverId: 'vps-br-sp-01',
        serverKey: expectedServerKey,
        wgInterface: 'wg0',
        wgSubnetV4: '10.90.1.0/24',
        syncIntervalSeconds: 2,
        handshakeActiveWindowSeconds: 180,
        httpTimeoutMs: 5000,
        // Valores desatualizados no .env local (o banco tem 2000 GB e 85%)
        capacity: {
          nominal_capacity_devices: 120,
          measured_capacity_mbps: 250,
          monthly_traffic_limit_gb: 1000,
          operational_limit_percent: 80,
        },
        stateFilePath: stateFile,
        timeZone: 'America/Sao_Paulo',
        syncNftables: false,
      };

      const agent1 = new WgControlAgent(baseEnvConfig, {
        executor: kernel,
        nowProvider: () => currentEpoch,
        systemStatsProvider: () => ({
          cpu_load_1m: 0.2,
          cpu_cores: 2,
          memory_used_percent: 30,
          uptime_seconds: 3600,
        }),
      });

      // Ciclo 1 (traffic-state.json começava ausente/zerado): envia month_key='2026-11' e auto-hidrata 1640 GB
      await agent1.runOnce();
      assert.equal(receivedPayloads[0]!.month_key, '2026-11');
      assert.equal(receivedPayloads[0]!.monthly_traffic_used_gb, 0);

      // Prometheus já reflete os 1640 GB hidratados do PostgreSQL
      assert.match(agent1.getPrometheusMetrics(), /newlauncher_wg_monthly_traffic_used_gb\{[^}]+\} 1640/);

      // Disco já contém consumo hidratado e last_server_limits do banco
      const persisted = JSON.parse(readFileSync(stateFile, 'utf8')) as {
        monthly_traffic_used_bytes: number;
        last_server_limits?: { monthly_traffic_limit_gb: number; operational_limit_percent: number };
      };
      assert.equal(persisted.monthly_traffic_used_bytes, 1_640_000_000_000);
      assert.equal(persisted.last_server_limits?.monthly_traffic_limit_gb, 2000);
      assert.equal(persisted.last_server_limits?.operational_limit_percent, 85);

      // Ciclo 2: +100 MB no kernel -> 1640.1 GB (sem recontar os 100 MB históricos pré-restart)
      currentEpoch += 10;
      const peerState = kernel.peers.get(peerA)!;
      peerState.rx += 50_000_000;
      peerState.tx += 50_000_000;
      peerState.handshakeEpoch = currentEpoch - 2;

      const c2 = await agent1.runOnce();
      assert.equal(receivedPayloads[1]!.monthly_traffic_used_gb, 1640.1);
      assert.equal(receivedPayloads[1]!.monthly_traffic_limit_gb, 2000);
      assert.equal(receivedPayloads[1]!.operational_limit_percent, 85);
      // 1640.1 / 2000 = 82.01% < 85% -> HEALTHY!
      assert.equal(c2.health.health_status, 'HEALTHY');

      // Simula restart do processo: novo WgControlAgent recebe o mesmo .env antigo (1000 GB / 80%),
      // mas já no 1º tick usa os last_server_limits persistidos do banco (2000 GB / 85%)!
      currentEpoch += 10;
      const agent2 = new WgControlAgent(baseEnvConfig, {
        executor: kernel,
        nowProvider: () => currentEpoch,
        systemStatsProvider: () => ({
          cpu_load_1m: 0.2,
          cpu_cores: 2,
          memory_used_percent: 30,
          uptime_seconds: 10,
        }),
      });

      const c3 = await agent2.runOnce();
      assert.equal(receivedPayloads[2]!.monthly_traffic_limit_gb, 2000);
      assert.equal(receivedPayloads[2]!.operational_limit_percent, 85);
      assert.equal(receivedPayloads[2]!.monthly_traffic_used_gb, 1640.1);
      assert.equal(c3.health.health_status, 'HEALTHY');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
