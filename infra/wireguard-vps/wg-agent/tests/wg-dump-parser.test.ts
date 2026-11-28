import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  isAllowedClientCidr,
  isValidWireGuardKey,
  normalizeClientIpToCidr,
  parseWgDump,
} from '../src/wg-dump-parser.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

describe('wg-dump-parser — Parser real de `wg show wg0 dump`', () => {
  it('faz parse completo de interface e múltiplos peers com métricas RX/TX e estado ativo', () => {
    const serverPriv = genKey();
    const serverPub = genKey();
    const peerActive = genKey();
    const peerStale = genKey();
    const peerNever = genKey();
    const psk = genKey();

    const now = 1_795_820_000;
    const rawDump = [
      `${serverPriv}\t${serverPub}\t51820\toff`,
      `${peerActive}\t${psk}\t177.22.10.5:48120\t10.90.1.10/32,fd90:4e4c::10/128\t${now - 45}\t10485760\t52428800\t25`,
      `${peerStale}\t(none)\t189.10.4.2:51000\t10.90.1.11/32\t${now - 400}\t500000\t900000\toff`,
      `${peerNever}\t(none)\t(none)\t10.90.1.12/32\t0\t0\t0\t25`,
    ].join('\n');

    const parsed = parseWgDump(rawDump, {
      interfaceName: 'wg0',
      nowEpochSeconds: now,
      handshakeActiveWindowSeconds: 180,
    });

    assert.equal(parsed.iface.interface_name, 'wg0');
    assert.equal(parsed.iface.public_key, serverPub);
    assert.equal(parsed.iface.listen_port, 51820);
    assert.equal(parsed.iface.fwmark, null);

    // Segurança: chave privada e preshared-key NÃO podem vazar na saída serializada
    const serialized = JSON.stringify(parsed);
    assert.equal(serialized.includes(serverPriv), false);
    assert.equal(serialized.includes(psk), false);

    assert.equal(parsed.configured_peers_count, 3);
    assert.equal(parsed.active_peers_count, 1);

    const p0 = parsed.peers[0]!;
    assert.equal(p0.client_public_key, peerActive);
    assert.equal(p0.has_preshared_key, true);
    assert.equal(p0.endpoint, '177.22.10.5:48120');
    assert.deepEqual(p0.allowed_ips, ['10.90.1.10/32', 'fd90:4e4c::10/128']);
    assert.equal(p0.rx_bytes, 10_485_760);
    assert.equal(p0.tx_bytes, 52_428_800);
    assert.equal(p0.persistent_keepalive, 25);
    assert.equal(p0.active, true);
    assert.ok(p0.latest_handshake_at);

    const p1 = parsed.peers[1]!;
    assert.equal(p1.active, false);
    assert.equal(p1.persistent_keepalive, null);

    const p2 = parsed.peers[2]!;
    assert.equal(p2.endpoint, null);
    assert.equal(p2.latest_handshake_at, null);
    assert.equal(p2.active, false);
  });

  it('valida chaves WireGuard e bloqueia CIDRs amplos ou tentativas de injeção', () => {
    assert.equal(isValidWireGuardKey(genKey()), true);
    assert.equal(isValidWireGuardKey('chave-invalida'), false);
    assert.equal(isValidWireGuardKey('A'.repeat(43) + ';'), false);

    assert.equal(isAllowedClientCidr('10.90.1.25/32'), true);
    assert.equal(isAllowedClientCidr('fd90:4e4c::25/128'), true);
    // Bloqueia rotas amplas (anti-spoofing / anti-proxy)
    assert.equal(isAllowedClientCidr('0.0.0.0/0'), false);
    assert.equal(isAllowedClientCidr('::/0'), false);
    assert.equal(isAllowedClientCidr('10.90.1.0/24'), false);
    assert.equal(isAllowedClientCidr('10.90.1.25/32; id'), false);

    assert.equal(normalizeClientIpToCidr('10.90.1.25'), '10.90.1.25/32');
    assert.equal(normalizeClientIpToCidr('fd90:4e4c::25'), 'fd90:4e4c::25/128');
    assert.equal(normalizeClientIpToCidr('0.0.0.0/0'), null);
  });

  it('lança erro claro para dumps vazios ou linhas corrompidas', () => {
    assert.throws(() => parseWgDump(''), /Saída vazia/);
    assert.throws(() => parseWgDump('col1\tcol2'), /Cabeçalho inválido/);
    const serverPriv = genKey();
    const serverPub = genKey();
    assert.throws(
      () => parseWgDump(`${serverPriv}\t${serverPub}\t51820\toff\npeer-invalido\t(none)`),
      /Linha 2 inválida/
    );
  });
});
