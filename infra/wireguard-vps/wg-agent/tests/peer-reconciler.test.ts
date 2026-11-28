import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  buildAtomicNftSetScript,
  computePeerDiff,
  reconcilePeers,
} from '../src/peer-reconciler.ts';
import type { AuthorizedPeer, WgCommandExecutor, WgPeerDump } from '../src/types.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

function makeCurrentPeer(key: string, allowedIps: string[], keepalive: number | null = 25): WgPeerDump {
  return {
    client_public_key: key,
    has_preshared_key: false,
    endpoint: '200.10.20.30:51820',
    allowed_ips: allowedIps,
    latest_handshake_epoch: 1_795_820_000,
    latest_handshake_at: new Date(1_795_820_000 * 1000).toISOString(),
    rx_bytes: 1000,
    tx_bytes: 2000,
    persistent_keepalive: keepalive,
    active: true,
  };
}

describe('peer-reconciler — Diff e aplicação de adição/atualização/revogação de peers', () => {
  it('calcula diff exato (adicionar, atualizar, remover revogados/expirados e rejeitar inválidos)', () => {
    const keyUnchanged = genKey();
    const keyToUpdate = genKey();
    const keyExpired = genKey();
    const keyExplicitRevoked = genKey();
    const keyNew = genKey();
    const keyOutOfSubnet = genKey();
    const keyWildcardRoute = genKey();

    const currentPeers: WgPeerDump[] = [
      makeCurrentPeer(keyUnchanged, ['10.90.1.10/32', 'fd90:4e4c::10/128'], 25),
      makeCurrentPeer(keyToUpdate, ['10.90.1.11/32'], 25),
      makeCurrentPeer(keyExpired, ['10.90.1.12/32'], 25),
      makeCurrentPeer(keyExplicitRevoked, ['10.90.1.13/32'], 25),
    ];

    const desiredPeers: AuthorizedPeer[] = [
      {
        client_public_key: keyUnchanged,
        assigned_ip_v4: '10.90.1.10',
        assigned_ip_v6: 'fd90:4e4c::10',
        persistent_keepalive: 25,
        status: 'ACTIVE',
      },
      {
        client_public_key: keyToUpdate,
        assigned_ip_v4: '10.90.1.21',
        assigned_ip_v6: 'fd90:4e4c::21',
        persistent_keepalive: 25,
        status: 'ACTIVE',
      },
      {
        client_public_key: keyNew,
        assigned_ip_v4: '10.90.1.30/32',
        assigned_ip_v6: 'fd90:4e4c::30/128',
        persistent_keepalive: 25,
        status: 'ACTIVE',
      },
      {
        // Tentativa de injetar IP fora da sub-rede da VPS
        client_public_key: keyOutOfSubnet,
        assigned_ip_v4: '192.168.1.50/32',
        status: 'ACTIVE',
      },
      {
        // Tentativa de injetar rota 0.0.0.0/0
        client_public_key: keyWildcardRoute,
        allowed_ips: ['0.0.0.0/0'],
        status: 'ACTIVE',
      },
      {
        // Chave inválida
        client_public_key: 'bad-key;rm -rf /',
        assigned_ip_v4: '10.90.1.99/32',
        status: 'ACTIVE',
      },
    ];

    const diff = computePeerDiff(currentPeers, desiredPeers, [keyExplicitRevoked], {
      allowedV4Subnet: '10.90.1.0/24',
    });

    assert.deepEqual(diff.unchanged, [keyUnchanged]);
    assert.equal(diff.toAdd.length, 1);
    assert.equal(diff.toAdd[0]!.peer.client_public_key, keyNew);
    assert.deepEqual(diff.toAdd[0]!.desired_allowed_ips, ['10.90.1.30/32', 'fd90:4e4c::30/128']);

    assert.equal(diff.toUpdate.length, 1);
    assert.equal(diff.toUpdate[0]!.peer.client_public_key, keyToUpdate);
    assert.deepEqual(diff.toUpdate[0]!.desired_allowed_ips, ['10.90.1.21/32', 'fd90:4e4c::21/128']);

    assert.deepEqual(diff.toRemove, [keyExpired, keyExplicitRevoked].sort());
    assert.equal(diff.rejected.length, 3);
  });

  it('aplica remoções antes de adições e sincroniza sets do firewall nftables', async () => {
    const keyRemove = genKey();
    const keyAdd = genKey();
    const keyKeep = genKey();

    const ops: string[] = [];
    let syncedV4: string[] = [];
    let syncedV6: string[] = [];

    const mockExecutor: WgCommandExecutor = {
      async dump() {
        return '';
      },
      async setPeer(iface, pub, ips, keepalive) {
        ops.push(`set:${iface}:${pub}:${ips.join(',')}:${keepalive ?? 'off'}`);
      },
      async removePeer(iface, pub) {
        ops.push(`remove:${iface}:${pub}`);
      },
      async syncNftAuthorizedPeers(v4, v6) {
        ops.push('nft_sync');
        syncedV4 = v4;
        syncedV6 = v6;
      },
    };

    const diff = computePeerDiff(
      [
        makeCurrentPeer(keyKeep, ['10.90.1.10/32', 'fd90:4e4c::10/128']),
        makeCurrentPeer(keyRemove, ['10.90.1.15/32']),
      ],
      [
        { client_public_key: keyKeep, assigned_ip_v4: '10.90.1.10', assigned_ip_v6: 'fd90:4e4c::10', persistent_keepalive: 25 },
        { client_public_key: keyAdd, assigned_ip_v4: '10.90.1.20', assigned_ip_v6: 'fd90:4e4c::20', persistent_keepalive: 25 },
      ]
    );

    const result = await reconcilePeers('wg0', diff, mockExecutor, {
      syncNftables: true,
      allDesiredAllowedIps: ['10.90.1.10/32', 'fd90:4e4c::10/128', '10.90.1.20/32', 'fd90:4e4c::20/128'],
    });

    assert.deepEqual(result.removed, [keyRemove]);
    assert.deepEqual(result.added, [keyAdd]);
    assert.equal(result.errors.length, 0);
    assert.equal(result.nftables_synced, true);

    // Garante ordem estrita: remove primeiro -> set depois -> nft_sync por último
    assert.equal(ops[0], `remove:wg0:${keyRemove}`);
    assert.equal(ops[1], `set:wg0:${keyAdd}:10.90.1.20/32,fd90:4e4c::20/128:25`);
    assert.equal(ops[2], 'nft_sync');

    assert.deepEqual(syncedV4, ['10.90.1.10', '10.90.1.20']);
    assert.deepEqual(syncedV6, ['fd90:4e4c::10', 'fd90:4e4c::20']);
  });

  it('gera script atômico único para `nft -f -` filtrando IPs inválidos e deduplicando', () => {
    const batch = buildAtomicNftSetScript(
      ['10.90.1.20', '10.90.1.10', '10.90.1.10', 'invalid; drop table', 'fd90:4e4c::10'],
      ['fd90:4e4c::20', 'fd90:4e4c::10', 'not-ipv6', '10.90.1.10']
    );

    assert.equal(
      batch,
      [
        'flush set inet newlauncher_wg authorized_peers_v4',
        'add element inet newlauncher_wg authorized_peers_v4 { 10.90.1.10, 10.90.1.20 }',
        'flush set inet newlauncher_wg authorized_peers_v6',
        'add element inet newlauncher_wg authorized_peers_v6 { fd90:4e4c::10, fd90:4e4c::20 }',
        '',
      ].join('\n')
    );

    const emptyBatch = buildAtomicNftSetScript([], []);
    assert.equal(
      emptyBatch,
      [
        'flush set inet newlauncher_wg authorized_peers_v4',
        'flush set inet newlauncher_wg authorized_peers_v6',
        '',
      ].join('\n')
    );
  });
});
