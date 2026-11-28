// =============================================================================
// NewLauncher v2.0 — Parser Real da Saída `wg show <iface> dump`
// Formato oficial do wireguard-tools (TSV):
//   Linha 1 (interface): private-key \t public-key \t listen-port \t fwmark
//   Linhas 2+ (peers):   public-key \t preshared-key \t endpoint \t allowed-ips
//                        \t latest-handshake \t transfer-rx \t transfer-tx
//                        \t persistent-keepalive
// =============================================================================

import { isIP } from 'node:net';
import type { WgDumpResult, WgInterfaceDump, WgPeerDump } from './types.ts';

// Chave WireGuard Curve25519 = 32 bytes em base64 padrão (44 caracteres, terminando em '=')
const WG_KEY_REGEX = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

export function isValidWireGuardKey(key: string): boolean {
  if (typeof key !== 'string' || key.length !== 44) {
    return false;
  }
  return WG_KEY_REGEX.test(key);
}

/**
 * Valida se um CIDR de cliente é estritamente um IP individual (/32 IPv4 ou /128 IPv6).
 * Bloqueia rotas amplas (ex.: 0.0.0.0/0, ::/0, /24) e qualquer tentativa de injeção.
 */
export function isAllowedClientCidr(cidr: string): boolean {
  if (typeof cidr !== 'string' || cidr.length === 0 || /\s/.test(cidr)) {
    return false;
  }
  const parts = cidr.split('/');
  if (parts.length !== 2) {
    return false;
  }
  const ip = parts[0] ?? '';
  const prefix = parts[1] ?? '';
  const family = isIP(ip);
  if (family === 4) {
    return prefix === '32';
  }
  if (family === 6) {
    return prefix === '128';
  }
  return false;
}

/**
 * Normaliza IP ou CIDR de cliente para formato canônico `/32` (IPv4) ou `/128` (IPv6).
 */
export function normalizeClientIpToCidr(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.includes('/')) {
    return isAllowedClientCidr(trimmed) ? trimmed : null;
  }
  const family = isIP(trimmed);
  if (family === 4) {
    return `${trimmed}/32`;
  }
  if (family === 6) {
    return `${trimmed}/128`;
  }
  return null;
}

function parseNonNegativeInt(raw: string, fieldName: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Valor numérico inválido para '${fieldName}' no dump WireGuard: "${raw}"`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Valor fora de intervalo seguro para '${fieldName}': "${raw}"`);
  }
  return value;
}

export interface ParseWgDumpOptions {
  interfaceName?: string;
  nowEpochSeconds?: number;
  handshakeActiveWindowSeconds?: number;
}

/**
 * Faz parse completo da saída TSV de `wg show <iface> dump`.
 * Por segurança, a chave privada e as preshared-keys NUNCA são retornadas.
 */
export function parseWgDump(rawOutput: string, options: ParseWgDumpOptions = {}): WgDumpResult {
  const interfaceName = options.interfaceName ?? 'wg0';
  const nowEpochSeconds = options.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const handshakeWindow = options.handshakeActiveWindowSeconds ?? 180;

  const lines = rawOutput
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new Error(`Saída vazia de 'wg show ${interfaceName} dump'.`);
  }

  // Linha 1: dados da interface (private_key é descartada imediatamente)
  const ifaceLine = lines[0] ?? '';
  const ifaceCols = ifaceLine.split('\t');
  if (ifaceCols.length !== 4) {
    throw new Error(
      `Cabeçalho inválido no dump WireGuard: esperadas 4 colunas, recebidas ${ifaceCols.length}.`
    );
  }

  const ifacePublicKey = ifaceCols[1] ?? '';
  const ifacePortRaw = ifaceCols[2] ?? '';
  const ifaceFwmarkRaw = ifaceCols[3] ?? '';

  if (ifacePublicKey !== '(none)' && !isValidWireGuardKey(ifacePublicKey)) {
    throw new Error(`Chave pública da interface inválida no dump WireGuard: "${ifacePublicKey}"`);
  }

  const listenPort = parseNonNegativeInt(ifacePortRaw, 'listen_port');
  const iface: WgInterfaceDump = {
    interface_name: interfaceName,
    public_key: ifacePublicKey === '(none)' ? '' : ifacePublicKey,
    listen_port: listenPort,
    fwmark: ifaceFwmarkRaw === 'off' || ifaceFwmarkRaw === '' ? null : ifaceFwmarkRaw,
  };

  const peers: WgPeerDump[] = [];
  let activeCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const row = lines[i] ?? '';
    const cols = row.split('\t');
    if (cols.length !== 8) {
      throw new Error(
        `Linha ${i + 1} inválida no dump WireGuard: esperadas 8 colunas para peer, recebidas ${cols.length}.`
      );
    }

    const peerPubKey = cols[0] ?? '';
    const pskRaw = cols[1] ?? '';
    const endpointRaw = cols[2] ?? '';
    const allowedIpsRaw = cols[3] ?? '';
    const handshakeRaw = cols[4] ?? '';
    const rxRaw = cols[5] ?? '';
    const txRaw = cols[6] ?? '';
    const keepaliveRaw = cols[7] ?? '';

    if (!isValidWireGuardKey(peerPubKey)) {
      throw new Error(`Chave pública de peer inválida na linha ${i + 1}: "${peerPubKey}"`);
    }

    const allowedIps =
      allowedIpsRaw === '(none)' || allowedIpsRaw.trim() === ''
        ? []
        : allowedIpsRaw
            .split(',')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
            .sort();

    const latestHandshakeEpoch = parseNonNegativeInt(handshakeRaw, 'latest_handshake');
    const rxBytes = parseNonNegativeInt(rxRaw, 'transfer_rx');
    const txBytes = parseNonNegativeInt(txRaw, 'transfer_tx');
    const persistentKeepalive =
      keepaliveRaw === 'off' || keepaliveRaw === '0' || keepaliveRaw === ''
        ? null
        : parseNonNegativeInt(keepaliveRaw, 'persistent_keepalive');

    const handshakeAge =
      latestHandshakeEpoch > 0 ? nowEpochSeconds - latestHandshakeEpoch : Number.POSITIVE_INFINITY;
    // Considera ativo quando o handshake ocorreu dentro da janela (com pequena tolerância de clock skew de 30s)
    const active = latestHandshakeEpoch > 0 && handshakeAge >= -30 && handshakeAge <= handshakeWindow;
    if (active) {
      activeCount++;
    }

    peers.push({
      client_public_key: peerPubKey,
      has_preshared_key: pskRaw !== '(none)' && pskRaw.length > 0,
      endpoint: endpointRaw === '(none)' || endpointRaw === '' ? null : endpointRaw,
      allowed_ips: allowedIps,
      latest_handshake_epoch: latestHandshakeEpoch,
      latest_handshake_at:
        latestHandshakeEpoch > 0 ? new Date(latestHandshakeEpoch * 1000).toISOString() : null,
      rx_bytes: rxBytes,
      tx_bytes: txBytes,
      persistent_keepalive: persistentKeepalive,
      active,
    });
  }

  return {
    iface,
    peers,
    active_peers_count: activeCount,
    configured_peers_count: peers.length,
    collected_at_epoch: nowEpochSeconds,
  };
}
