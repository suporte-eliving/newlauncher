// =============================================================================
// NewLauncher v2.0 — Reconciliador de Peers WireGuard + Sets nftables
// Calcula diff (adição, atualização e remoção/revogação) e aplica comandos
// sem invocar shell (execFile direto = zero risco de command injection).
// =============================================================================

import { execFile, spawn } from 'node:child_process';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import type {
  AuthorizedPeer,
  PeerDiffPlan,
  ReconcileResult,
  ShapingResult,
  WgCommandExecutor,
  WgPeerDump,
} from './types.ts';
import { isValidWireGuardKey, normalizeClientIpToCidr } from './wg-dump-parser.ts';

const execFileAsync = promisify(execFile);

function ipv4ToInt(ip: string): number {
  const octets = ip.split('.').map((o) => Number(o));
  return (
    (((octets[0] ?? 0) << 24) >>> 0) +
    (((octets[1] ?? 0) << 16) >>> 0) +
    (((octets[2] ?? 0) << 8) >>> 0) +
    ((octets[3] ?? 0) >>> 0)
  );
}

/**
 * Verifica se um endereço IPv4 (sem máscara) pertence a um CIDR IPv4 (ex: 10.90.1.0/24).
 */
export function isIpv4InCidr(ip: string, cidr: string): boolean {
  const [netIp, prefixRaw] = cidr.split('/');
  if (!netIp || !prefixRaw || isIP(ip) !== 4 || isIP(netIp) !== 4) {
    return false;
  }
  const prefix = Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(netIp) & mask);
}

export function extractDesiredAllowedIps(peer: AuthorizedPeer): string[] {
  const rawList: string[] = [];
  if (Array.isArray(peer.allowed_ips)) {
    rawList.push(...peer.allowed_ips);
  }
  if (peer.assigned_ip_v4) {
    rawList.push(peer.assigned_ip_v4);
  }
  if (peer.assigned_ip_v6) {
    rawList.push(peer.assigned_ip_v6);
  }

  const normalized = new Set<string>();
  for (const item of rawList) {
    const cidr = normalizeClientIpToCidr(item);
    if (!cidr) {
      throw new Error(`CIDR/IP inválido ou não permitido para peer cliente: "${item}"`);
    }
    normalized.add(cidr);
  }

  return Array.from(normalized).sort();
}

export interface ComputePeerDiffOptions {
  allowedV4Subnet?: string;
}

/**
 * Calcula plano determinístico de reconciliação entre peers atuais no kernel (wg0)
 * e peers autorizados retornados pelo backend NewLauncher.
 */
export function computePeerDiff(
  currentPeers: WgPeerDump[],
  desiredPeers: AuthorizedPeer[],
  explicitRevokedKeys: string[] = [],
  options: ComputePeerDiffOptions = {}
): PeerDiffPlan {
  const currentByKey = new Map<string, WgPeerDump>();
  for (const peer of currentPeers) {
    currentByKey.set(peer.client_public_key, peer);
  }

  const revokedSet = new Set<string>(explicitRevokedKeys);
  const desiredByKey = new Map<
    string,
    { peer: AuthorizedPeer; desired_allowed_ips: string[]; desired_keepalive: number | null }
  >();
  const rejected: Array<{ client_public_key: string; reason: string }> = [];

  for (const peer of desiredPeers) {
    if (!isValidWireGuardKey(peer.client_public_key)) {
      rejected.push({
        client_public_key: String(peer.client_public_key ?? ''),
        reason: 'Chave pública WireGuard inválida',
      });
      continue;
    }

    if (peer.status === 'REVOKED' || revokedSet.has(peer.client_public_key)) {
      revokedSet.add(peer.client_public_key);
      continue;
    }

    let allowedIps: string[];
    try {
      allowedIps = extractDesiredAllowedIps(peer);
    } catch (err) {
      rejected.push({
        client_public_key: peer.client_public_key,
        reason: err instanceof Error ? err.message : 'CIDR inválido',
      });
      continue;
    }

    if (allowedIps.length === 0) {
      rejected.push({
        client_public_key: peer.client_public_key,
        reason: 'Nenhum IP /32 ou /128 válido atribuído ao peer',
      });
      continue;
    }

    // Defesa em profundidade: valida se IPv4 do peer está contido na sub-rede da VPS
    if (options.allowedV4Subnet) {
      const invalidV4 = allowedIps.find((cidr) => {
        const ip = cidr.split('/')[0] ?? '';
        return isIP(ip) === 4 && !isIpv4InCidr(ip, options.allowedV4Subnet!);
      });
      if (invalidV4) {
        rejected.push({
          client_public_key: peer.client_public_key,
          reason: `IPv4 ${invalidV4} fora da sub-rede autorizada ${options.allowedV4Subnet}`,
        });
        continue;
      }
    }

    const desiredKeepalive =
      typeof peer.persistent_keepalive === 'number' &&
      Number.isInteger(peer.persistent_keepalive) &&
      peer.persistent_keepalive > 0 &&
      peer.persistent_keepalive <= 300
        ? peer.persistent_keepalive
        : null;

    desiredByKey.set(peer.client_public_key, {
      peer,
      desired_allowed_ips: allowedIps,
      desired_keepalive: desiredKeepalive,
    });
  }

  const toAdd: PeerDiffPlan['toAdd'] = [];
  const toUpdate: PeerDiffPlan['toUpdate'] = [];
  const toRemove: string[] = [];
  const unchanged: string[] = [];

  for (const [pubKey, desired] of desiredByKey.entries()) {
    const existing = currentByKey.get(pubKey);
    if (!existing) {
      toAdd.push(desired);
      continue;
    }

    const existingSorted = [...existing.allowed_ips].sort();
    const ipsEqual =
      existingSorted.length === desired.desired_allowed_ips.length &&
      existingSorted.every((ip, idx) => ip === desired.desired_allowed_ips[idx]);
    const keepaliveEqual = existing.persistent_keepalive === desired.desired_keepalive;

    if (ipsEqual && keepaliveEqual) {
      unchanged.push(pubKey);
    } else {
      toUpdate.push({
        peer: desired.peer,
        desired_allowed_ips: desired.desired_allowed_ips,
        previous_allowed_ips: existingSorted,
        desired_keepalive: desired.desired_keepalive,
      });
    }
  }

  // Qualquer peer atualmente na interface wg0 que não esteja em desiredByKey
  // (ou conste em explicitRevokedKeys) é removido automaticamente!
  for (const [pubKey] of currentByKey.entries()) {
    if (!desiredByKey.has(pubKey) || revokedSet.has(pubKey)) {
      toRemove.push(pubKey);
    }
  }

  toRemove.sort();
  unchanged.sort();

  return { toAdd, toUpdate, toRemove, unchanged, rejected };
}

export interface ReconcileOptions {
  syncNftables?: boolean;
  allDesiredAllowedIps?: string[];
}

/**
 * Executa o plano de diff na interface WireGuard (primeiro revoga, depois aplica/atualiza)
 * e opcionalmente sincroniza os sets @authorized_peers_v4 / @authorized_peers_v6 no nftables.
 */
export async function reconcilePeers(
  iface: string,
  diff: PeerDiffPlan,
  executor: WgCommandExecutor,
  options: ReconcileOptions = {}
): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    added: [],
    updated: [],
    removed: [],
    rejected: [...diff.rejected],
    errors: [],
    nftables_synced: false,
  };

  // 1. Segurança primeiro: remove peers revogados/expirados ANTES de adicionar novos
  for (const pubKey of diff.toRemove) {
    try {
      await executor.removePeer(iface, pubKey);
      result.removed.push(pubKey);
    } catch (err) {
      result.errors.push({
        client_public_key: pubKey,
        action: 'remove',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Adiciona novos peers autorizados
  for (const item of diff.toAdd) {
    try {
      await executor.setPeer(
        iface,
        item.peer.client_public_key,
        item.desired_allowed_ips,
        item.desired_keepalive
      );
      result.added.push(item.peer.client_public_key);
    } catch (err) {
      result.errors.push({
        client_public_key: item.peer.client_public_key,
        action: 'add',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Atualiza peers cujos IPs ou keepalive mudaram
  for (const item of diff.toUpdate) {
    try {
      await executor.setPeer(
        iface,
        item.peer.client_public_key,
        item.desired_allowed_ips,
        item.desired_keepalive
      );
      result.updated.push(item.peer.client_public_key);
    } catch (err) {
      result.errors.push({
        client_public_key: item.peer.client_public_key,
        action: 'update',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 4. Sincroniza os sets dinâmicos do firewall nftables anti-proxy-público
  if (options.syncNftables && executor.syncNftAuthorizedPeers) {
    const ipv4Set = new Set<string>();
    const ipv6Set = new Set<string>();
    const sourceIps = options.allDesiredAllowedIps ?? [
      ...diff.toAdd.flatMap((x) => x.desired_allowed_ips),
      ...diff.toUpdate.flatMap((x) => x.desired_allowed_ips),
    ];

    for (const cidr of sourceIps) {
      const ip = cidr.split('/')[0] ?? '';
      const family = isIP(ip);
      if (family === 4) {
        ipv4Set.add(ip);
      } else if (family === 6) {
        ipv6Set.add(ip);
      }
    }

    try {
      await executor.syncNftAuthorizedPeers(
        Array.from(ipv4Set).sort(),
        Array.from(ipv6Set).sort()
      );
      result.nftables_synced = true;
    } catch (err) {
      result.errors.push({
        client_public_key: '*',
        action: 'nft',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}

/**
 * Monta script único para execução em transação atômica `nft -f -`, evitando
 * qualquer janela sem peers autorizados entre `flush set` e `add element`.
 */
export function buildAtomicNftSetScript(ipv4List: string[], ipv6List: string[]): string {
  const validV4 = Array.from(new Set(ipv4List.filter((ip) => isIP(ip) === 4))).sort();
  const validV6 = Array.from(new Set(ipv6List.filter((ip) => isIP(ip) === 6))).sort();

  const lines: string[] = ['flush set inet newlauncher_wg authorized_peers_v4'];
  if (validV4.length > 0) {
    lines.push(`add element inet newlauncher_wg authorized_peers_v4 { ${validV4.join(', ')} }`);
  }

  lines.push('flush set inet newlauncher_wg authorized_peers_v6');
  if (validV6.length > 0) {
    lines.push(`add element inet newlauncher_wg authorized_peers_v6 { ${validV6.join(', ')} }`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Calcula a largura de banda total (em Mbps) para o qdisc CAKE (`dual-dsthost nat`)
 * com base em `NL_WG_PEER_MAX_MBPS`, quantidade de peers ativos/configurados e
 * capacidade medida da VPS. Retorna `0` quando o shaping está desativado.
 */
export function computeShapingBandwidthMbps(params: {
  peerMaxMbps: number;
  activePeersCount: number;
  configuredPeersCount: number;
  maxServerMbps: number;
}): number {
  const peerMax = Number(params.peerMaxMbps);
  if (!Number.isFinite(peerMax) || peerMax <= 0) {
    return 0;
  }
  const effectivePeers = Math.max(
    1,
    Math.floor(params.activePeersCount > 0 ? params.activePeersCount : params.configuredPeersCount),
  );
  const desiredTotal = Math.round(effectivePeers * peerMax);
  const serverCap =
    Number.isFinite(params.maxServerMbps) && params.maxServerMbps > 0
      ? Math.round(params.maxServerMbps)
      : desiredTotal;
  return Math.max(1, Math.min(desiredTotal, serverCap));
}

/**
 * Executor real de produção utilizando `wg`, `nft` e `tc` via execFile/spawn (sem shell).
 */
export class SystemWgCommandExecutor implements WgCommandExecutor {
  private readonly wgBinary: string;
  private readonly nftBinary: string;
  private readonly tcBinary: string;
  private readonly timeoutMs: number;

  constructor(
    options: { wgBinary?: string; nftBinary?: string; tcBinary?: string; timeoutMs?: number } = {},
  ) {
    this.wgBinary = options.wgBinary ?? 'wg';
    this.nftBinary = options.nftBinary ?? 'nft';
    this.tcBinary = options.tcBinary ?? 'tc';
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  async dump(iface: string): Promise<string> {
    this.assertSafeIface(iface);
    const { stdout } = await execFileAsync(this.wgBinary, ['show', iface, 'dump'], {
      timeout: this.timeoutMs,
      encoding: 'utf8',
    });
    return stdout;
  }

  async setPeer(
    iface: string,
    publicKey: string,
    allowedIps: string[],
    persistentKeepalive: number | null
  ): Promise<void> {
    this.assertSafeIface(iface);
    if (!isValidWireGuardKey(publicKey)) {
      throw new Error(`Chave pública inválida bloqueada antes de wg set: "${publicKey}"`);
    }
    const args = ['set', iface, 'peer', publicKey, 'allowed-ips', allowedIps.join(',')];
    if (persistentKeepalive !== null) {
      args.push('persistent-keepalive', String(persistentKeepalive));
    }
    await execFileAsync(this.wgBinary, args, { timeout: this.timeoutMs });
  }

  async removePeer(iface: string, publicKey: string): Promise<void> {
    this.assertSafeIface(iface);
    if (!isValidWireGuardKey(publicKey)) {
      throw new Error(`Chave pública inválida bloqueada antes de wg remove: "${publicKey}"`);
    }
    await execFileAsync(this.wgBinary, ['set', iface, 'peer', publicKey, 'remove'], {
      timeout: this.timeoutMs,
    });
  }

  async syncNftAuthorizedPeers(ipv4List: string[], ipv6List: string[]): Promise<void> {
    // Aplica flush + add em uma única transação netlink atômica no kernel via `nft -f -`
    const batchScript = buildAtomicNftSetScript(ipv4List, ipv6List);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.nftBinary, ['-f', '-'], {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGKILL');
          reject(new Error(`Timeout (${this.timeoutMs}ms) ao aplicar transação atômica nft -f -`));
        }
      }, this.timeoutMs);

      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      child.once('close', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (code === 0) {
            resolve();
          } else {
            reject(
              new Error(`Falha na transação atômica nft -f - (exit ${code}): ${stderr.trim()}`)
            );
          }
        }
      });

      child.stdin.end(batchScript, 'utf8');
    });
  }

  async applyBandwidthShaping(
    iface: string,
    totalBandwidthMbps: number,
    _peerMaxMbps: number,
  ): Promise<ShapingResult> {
    this.assertSafeIface(iface);
    const safeMbps = Math.max(1, Math.min(100_000, Math.round(totalBandwidthMbps)));

    // 1. Tenta aplicar CAKE com fairness por destino (dual-dsthost nat) — idempotente via `replace`
    try {
      await execFileAsync(
        this.tcBinary,
        [
          'qdisc',
          'replace',
          'dev',
          iface,
          'root',
          'cake',
          'bandwidth',
          `${safeMbps}Mbit`,
          'dual-dsthost',
          'nat',
        ],
        { timeout: this.timeoutMs },
      );
      return { applied: true, qdisc: 'cake', bandwidth_mbps: safeMbps };
    } catch (cakeErr) {
      const cakeMsg = cakeErr instanceof Error ? cakeErr.message : String(cakeErr);
      // 2. Fallback seguro para fq_codel caso o kernel não tenha o módulo sch_cake
      try {
        await execFileAsync(
          this.tcBinary,
          ['qdisc', 'replace', 'dev', iface, 'root', 'fq_codel'],
          { timeout: this.timeoutMs },
        );
        return {
          applied: true,
          qdisc: 'fq_codel',
          bandwidth_mbps: safeMbps,
          warning: `CAKE indisponível (${cakeMsg}); aplicado fallback fq_codel em ${iface}.`,
        };
      } catch (fqErr) {
        const fqMsg = fqErr instanceof Error ? fqErr.message : String(fqErr);
        // 3. Nunca falha o agente se `tc` não estiver disponível no container/kernel
        return {
          applied: false,
          qdisc: 'none',
          bandwidth_mbps: safeMbps,
          warning: `Shaping tc indisponível em ${iface} (cake: ${cakeMsg} | fq_codel: ${fqMsg}).`,
        };
      }
    }
  }

  private assertSafeIface(iface: string): void {
    if (!/^[a-zA-Z0-9_-]{1,15}$/.test(iface)) {
      throw new Error(`Nome de interface inválido: "${iface}"`);
    }
  }
}
