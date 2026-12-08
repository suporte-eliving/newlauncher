import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { WgControlAgent } from '../src/agent.ts';
import { loadConfigFromEnv } from '../src/index.ts';
import {
  computeShapingBandwidthMbps,
  SystemWgCommandExecutor,
} from '../src/peer-reconciler.ts';
import type { ShapingResult, WgCommandExecutor } from '../src/types.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

describe('shaping econômico (NL_WG_PEER_MAX_MBPS) — CAKE / fq_codel idempotente e resiliente', () => {
  it('calcula banda agregada corretamente respeitando peerMaxMbps e teto da VPS', () => {
    assert.equal(
      computeShapingBandwidthMbps({
        peerMaxMbps: 0,
        activePeersCount: 10,
        configuredPeersCount: 10,
        maxServerMbps: 500,
      }),
      0,
    );
    assert.equal(
      computeShapingBandwidthMbps({
        peerMaxMbps: 12,
        activePeersCount: 0,
        configuredPeersCount: 1,
        maxServerMbps: 500,
      }),
      12,
    );
    assert.equal(
      computeShapingBandwidthMbps({
        peerMaxMbps: 12,
        activePeersCount: 10,
        configuredPeersCount: 15,
        maxServerMbps: 500,
      }),
      120,
    );
    assert.equal(
      computeShapingBandwidthMbps({
        peerMaxMbps: 12,
        activePeersCount: 60,
        configuredPeersCount: 60,
        maxServerMbps: 500,
      }),
      500,
    );
  });

  it('SystemWgCommandExecutor nunca falha quando binário tc não existe (retorna applied: false + aviso)', async () => {
    const exec = new SystemWgCommandExecutor({ tcBinary: 'tc-inexistente-newlauncher-test' });
    const res = await exec.applyBandwidthShaping('wg1', 120, 12);
    assert.equal(res.applied, false);
    assert.equal(res.qdisc, 'none');
    assert.equal(res.bandwidth_mbps, 120);
    assert.ok(res.warning && res.warning.length > 0);
  });

  it('loadConfigFromEnv lê NL_WG_PEER_MAX_MBPS, NL_HANDSHAKE_ACTIVE_SECONDS e NL_TIMEZONE corretamente', () => {
    const saved = {
      NL_API_BASE_URL: process.env.NL_API_BASE_URL,
      NL_VPN_SERVER_KEY: process.env.NL_VPN_SERVER_KEY,
      NL_WG_PEER_MAX_MBPS: process.env.NL_WG_PEER_MAX_MBPS,
      NL_HANDSHAKE_ACTIVE_SECONDS: process.env.NL_HANDSHAKE_ACTIVE_SECONDS,
      NL_TIMEZONE: process.env.NL_TIMEZONE,
    };
    try {
      process.env.NL_API_BASE_URL = 'http://127.0.0.1:3333';
      process.env.NL_VPN_SERVER_KEY = 'secret-key-test';
      process.env.NL_WG_PEER_MAX_MBPS = '12';
      process.env.NL_HANDSHAKE_ACTIVE_SECONDS = '180';
      delete process.env.NL_TIMEZONE;

      const cfgDefault = loadConfigFromEnv();
      assert.equal(cfgDefault.peerMaxMbps, 12);
      assert.equal(cfgDefault.handshakeActiveWindowSeconds, 180);
      assert.equal(cfgDefault.timeZone, 'America/Sao_Paulo');

      process.env.NL_TIMEZONE = 'America/Manaus';
      const cfgCustom = loadConfigFromEnv();
      assert.equal(cfgCustom.timeZone, 'America/Manaus');
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('WgControlAgent aplica shaping idempotente na reconciliação e continua íntegro mesmo se shaping falhar', async () => {
    const serverPriv = genKey();
    const serverPub = genKey();
    const peerA = genKey();
    const nowEpoch = 1_795_840_000;

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/api/v1/infra/wg-agent/heartbeat') {
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                server_id: 'vps-br-sp-01',
                authorized_peers: [
                  {
                    client_public_key: peerA,
                    assigned_ip_v4: '10.90.1.10',
                    assigned_ip_v6: 'fd90:4e4c::10',
                    persistent_keepalive: 25,
                    status: 'ACTIVE',
                  },
                ],
                revoked_peers: [],
              },
              meta: {},
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const apiBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const shapingCalls: Array<{ iface: string; total: number; maxPerPeer: number }> = [];
      let failNextShaping = false;

      const mockExecutor: WgCommandExecutor = {
        async dump() {
          return `${serverPriv}\t${serverPub}\t51821\toff\n${peerA}\t(none)\t177.1.2.3:51820\t10.90.1.10/32,fd90:4e4c::10/128\t${nowEpoch - 10}\t1000\t2000\t25\n`;
        },
        async setPeer() {},
        async removePeer() {},
        async applyBandwidthShaping(iface, total, maxPerPeer): Promise<ShapingResult> {
          shapingCalls.push({ iface, total, maxPerPeer });
          if (failNextShaping) {
            throw new Error('tc indisponivel no container');
          }
          return { applied: true, qdisc: 'cake', bandwidth_mbps: total };
        },
      };

      const agent = new WgControlAgent(
        {
          apiBaseUrl,
          serverId: 'vps-br-sp-01',
          serverKey: 'test-key',
          wgInterface: 'wg1',
          wgSubnetV4: '10.90.1.0/24',
          syncIntervalSeconds: 30,
          handshakeActiveWindowSeconds: 180,
          httpTimeoutMs: 5000,
          capacity: {
            nominal_capacity_devices: 150,
            measured_capacity_mbps: 500,
            monthly_traffic_limit_gb: 4000,
            operational_limit_percent: 85,
          },
          syncNftables: false,
          peerMaxMbps: 12,
        },
        { executor: mockExecutor, nowProvider: () => nowEpoch },
      );

      // Ciclo 1: aplica 12Mbit (1 peer ativo * 12 Mbps)
      const c1 = await agent.runOnce();
      assert.equal(c1.reconcile.errors.length, 0);
      assert.equal(c1.reconcile.shaping_applied, true);
      assert.equal(c1.reconcile.shaping_qdisc, 'cake');
      assert.equal(c1.reconcile.shaping_bandwidth_mbps, 12);
      assert.equal(shapingCalls.length, 1);
      assert.deepEqual(shapingCalls[0], { iface: 'wg1', total: 12, maxPerPeer: 12 });

      // Ciclo 2 com mesma quantidade de peers: idempotente (não dispara novo comando tc)
      const c2 = await agent.runOnce();
      assert.equal(c2.reconcile.shaping_applied, true);
      assert.equal(shapingCalls.length, 1);

      // Agente novo quando tc lança erro: nunca falha o ciclo nem adiciona erro fatal de reconciliação
      failNextShaping = true;
      const resilientAgent = new WgControlAgent(
        {
          apiBaseUrl,
          serverId: 'vps-br-sp-01',
          serverKey: 'test-key',
          wgInterface: 'wg1',
          wgSubnetV4: '10.90.1.0/24',
          syncIntervalSeconds: 30,
          handshakeActiveWindowSeconds: 180,
          httpTimeoutMs: 5000,
          capacity: {
            nominal_capacity_devices: 150,
            measured_capacity_mbps: 500,
            monthly_traffic_limit_gb: 4000,
            operational_limit_percent: 85,
          },
          syncNftables: false,
          peerMaxMbps: 12,
        },
        { executor: mockExecutor, nowProvider: () => nowEpoch },
      );

      const c3 = await resilientAgent.runOnce();
      assert.equal(c3.reconcile.errors.length, 0);
      assert.equal(c3.reconcile.shaping_applied, false);
      assert.equal(c3.reconcile.shaping_qdisc, 'none');

      // Quando peerMaxMbps = 0, não chama applyBandwidthShaping
      const callsBeforeZero = shapingCalls.length;
      const disabledAgent = new WgControlAgent(
        {
          apiBaseUrl,
          serverId: 'vps-br-sp-01',
          serverKey: 'test-key',
          wgInterface: 'wg1',
          wgSubnetV4: '10.90.1.0/24',
          syncIntervalSeconds: 30,
          handshakeActiveWindowSeconds: 180,
          httpTimeoutMs: 5000,
          capacity: {
            nominal_capacity_devices: 150,
            measured_capacity_mbps: 500,
            monthly_traffic_limit_gb: 4000,
            operational_limit_percent: 85,
          },
          syncNftables: false,
          peerMaxMbps: 0,
        },
        { executor: mockExecutor, nowProvider: () => nowEpoch },
      );
      await disabledAgent.runOnce();
      assert.equal(shapingCalls.length, callsBeforeZero);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
