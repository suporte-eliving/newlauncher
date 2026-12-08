import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { WgControlAgent } from '../src/agent.ts';
import type { AuthorizedPeer, WgCommandExecutor } from '../src/types.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

describe('wg-agent v4.3.2 — syncIntervalSeconds=2 (sem piso de 5s) e POST /reconcile-now autenticado com dedupe', () => {
  it('respeita syncIntervalSeconds=2 sem clamp artificial de 5s (tanto no cálculo quanto no agendador real)', async () => {
    const serverPriv = genKey();
    const serverPub = genKey();
    const dumpTimestamps: number[] = [];
    let heartbeatCompleted = 0;

    const backendSrv = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/api/v1/infra/wg-agent/heartbeat') {
        req.resume();
        req.on('end', () => {
          heartbeatCompleted++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                server_id: 'vps-br-sp-01',
                authorized_peers: [],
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

    await new Promise<void>((resolve) => backendSrv.listen(0, '127.0.0.1', resolve));
    const { port } = backendSrv.address() as AddressInfo;

    const executor: WgCommandExecutor = {
      async dump() {
        dumpTimestamps.push(Date.now());
        return `${serverPriv}\t${serverPub}\t51821\toff\n`;
      },
      async setPeer() {},
      async removePeer() {},
    };

    const agent = new WgControlAgent(
      {
        apiBaseUrl: `http://127.0.0.1:${port}`,
        serverId: 'vps-br-sp-01',
        serverKey: 'secret-interval-key',
        wgInterface: 'wg1',
        wgSubnetV4: '10.90.1.0/24',
        syncIntervalSeconds: 2,
        handshakeActiveWindowSeconds: 180,
        httpTimeoutMs: 5000,
        capacity: {
          nominal_capacity_devices: 150,
          measured_capacity_mbps: 500,
          monthly_traffic_limit_gb: 4000,
          operational_limit_percent: 85,
        },
        syncNftables: false,
      },
      { executor },
    );

    assert.equal(agent.getSyncIntervalMs(), 2000, 'syncIntervalSeconds=2 deve resultar em 2000ms (sem clamp de 5000ms)');

    try {
      await agent.start();
      // Aguarda até 3.5s pelo segundo ciclo completo (com piso antigo de 5s jamais dispararia nesse tempo!)
      const deadline = Date.now() + 3500;
      while ((dumpTimestamps.length < 2 || heartbeatCompleted < 2) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.ok(
        dumpTimestamps.length >= 2,
        `Esperava >= 2 ciclos em ~2s sem piso de 5s, obteve ${dumpTimestamps.length}`,
      );
      const deltaMs = dumpTimestamps[1]! - dumpTimestamps[0]!;
      assert.ok(
        deltaMs >= 1800 && deltaMs < 3500,
        `Intervalo entre ticks deve ficar em ~2000ms (e não >= 5000ms); medido: ${deltaMs}ms`,
      );
    } finally {
      await agent.stop();
      await new Promise<void>((resolve) => backendSrv.close(() => resolve()));
    }
  });

  it('POST /reconcile-now exige X-VPN-Server-Key (401 se inválido), reconcilia peer imediatamente e faz dedupe de concorrência', async () => {
    const serverPriv = genKey();
    const serverPub = genKey();
    const newPeerKey = genKey();
    const expectedKey = 'nl_v432_reconcile_secret_key';

    let heartbeatCalls = 0;
    let dumpCalls = 0;
    let concurrentDumps = 0;
    let maxConcurrentDumps = 0;
    let artificialDelayMs = 0;

    const appliedPeers = new Map<string, string[]>();
    const authorizedPeers: AuthorizedPeer[] = [
      {
        client_public_key: newPeerKey,
        assigned_ip_v4: '10.90.1.42',
        assigned_ip_v6: 'fd90:4e4c::2a',
        persistent_keepalive: 15,
        status: 'ACTIVE',
      },
    ];

    const backendSrv = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/api/v1/infra/wg-agent/heartbeat') {
        heartbeatCalls++;
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                server_id: 'vps-br-sp-01',
                authorized_peers: authorizedPeers,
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

    await new Promise<void>((resolve) => backendSrv.listen(0, '127.0.0.1', resolve));
    const backendPort = (backendSrv.address() as AddressInfo).port;

    const executor: WgCommandExecutor = {
      async dump() {
        dumpCalls++;
        concurrentDumps++;
        maxConcurrentDumps = Math.max(maxConcurrentDumps, concurrentDumps);
        try {
          if (artificialDelayMs > 0) {
            await new Promise((r) => setTimeout(r, artificialDelayMs));
          }
          const lines = [`${serverPriv}\t${serverPub}\t51821\toff`];
          for (const [k, ips] of appliedPeers.entries()) {
            lines.push(`${k}\t(none)\t(none)\t${ips.join(',')}\t0\t0\t0\t15`);
          }
          return lines.join('\n') + '\n';
        } finally {
          concurrentDumps--;
        }
      },
      async setPeer(_iface, pubKey, allowedIps) {
        appliedPeers.set(pubKey, [...allowedIps]);
      },
      async removePeer(_iface, pubKey) {
        appliedPeers.delete(pubKey);
      },
    };

    const agent = new WgControlAgent(
      {
        apiBaseUrl: `http://127.0.0.1:${backendPort}`,
        serverId: 'vps-br-sp-01',
        serverKey: expectedKey,
        wgInterface: 'wg1',
        wgSubnetV4: '10.90.1.0/24',
        syncIntervalSeconds: 2,
        handshakeActiveWindowSeconds: 180,
        httpTimeoutMs: 5000,
        capacity: {
          nominal_capacity_devices: 150,
          measured_capacity_mbps: 500,
          monthly_traffic_limit_gb: 4000,
          operational_limit_percent: 85,
        },
        syncNftables: false,
        metricsHost: '127.0.0.1',
      },
      { executor },
    );

    try {
      await agent.startMetricsServer(0);
      const metricsPort = agent.getMetricsServerPort();
      assert.ok(metricsPort && metricsPort > 0);
      const reconcileUrl = `http://127.0.0.1:${metricsPort}/reconcile-now`;

      // 1) Sem header -> 401
      const noHeader = await fetch(reconcileUrl, { method: 'POST' });
      assert.equal(noHeader.status, 401);
      const noHeaderJson = (await noHeader.json()) as { ok: boolean; error: string };
      assert.equal(noHeaderJson.ok, false);
      assert.equal(noHeaderJson.error, 'INVALID_VPN_SERVER_KEY');

      // 2) Chave errada -> 401
      const badKey = await fetch(reconcileUrl, {
        method: 'POST',
        headers: { 'X-VPN-Server-Key': 'chave-invalida' },
      });
      assert.equal(badKey.status, 401);

      // 3) Chave válida -> 200 { ok: true, reconcile } e aplica peer imediatamente
      const okResp = await fetch(reconcileUrl, {
        method: 'POST',
        headers: { 'X-VPN-Server-Key': expectedKey },
      });
      assert.equal(okResp.status, 200);
      const okJson = (await okResp.json()) as {
        ok: boolean;
        reconcile: { added: string[]; errors: unknown[] };
      };
      assert.equal(okJson.ok, true);
      assert.deepEqual(okJson.reconcile.added, [newPeerKey]);
      assert.equal(okJson.reconcile.errors.length, 0);
      assert.equal(appliedPeers.has(newPeerKey), true);

      // 4) Dedupe de concorrência: 3 POST /reconcile-now simultâneos só executam 1 ciclo runOnce() (sem sobreposição!)
      const dumpsBefore = dumpCalls;
      const hbBefore = heartbeatCalls;
      artificialDelayMs = 150;

      const [r1, r2, r3] = await Promise.all([
        fetch(reconcileUrl, { method: 'POST', headers: { 'X-VPN-Server-Key': expectedKey } }),
        fetch(reconcileUrl, { method: 'POST', headers: { 'X-VPN-Server-Key': expectedKey } }),
        fetch(reconcileUrl, { method: 'POST', headers: { 'X-VPN-Server-Key': expectedKey } }),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 200);

      const [j1, j2, j3] = (await Promise.all([r1.json(), r2.json(), r3.json()])) as [
        { ok: boolean; reconcile: unknown },
        { ok: boolean; reconcile: unknown },
        { ok: boolean; reconcile: unknown },
      ];
      assert.equal(j1.ok, true);
      assert.equal(j2.ok, true);
      assert.equal(j3.ok, true);
      assert.equal(dumpCalls - dumpsBefore, 1, '3 chamadas concorrentes devem ser deduplicadas em 1 único dump/runOnce');
      assert.equal(heartbeatCalls - hbBefore, 1, '3 chamadas concorrentes devem enviar apenas 1 heartbeat');
      assert.equal(maxConcurrentDumps, 1, 'Nunca deve haver sobreposição concorrente de runOnce()');
    } finally {
      await agent.stop();
      await new Promise<void>((resolve) => backendSrv.close(() => resolve()));
    }
  });
});
