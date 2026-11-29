import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { parseJsonSafe } from '../../db/types.js';
import { BadRequestError, UnprocessableError } from '../../shared/errors.js';

// =============================================================================
// Smart VPN Econômica — Proteção Anti-SSRF, Probe Upstream & Inteligência Coletiva
// =============================================================================

export interface UpstreamProbeResult {
  reachable: boolean;
  latency_ms: number;
  http_status_code: number | null;
  dns_failed: boolean;
  timeout_or_reset: boolean;
  server_global_outage_suspected: boolean;
  error_code: string | null;
  probed_endpoint: string | null;
}

export interface EndpointTestResult {
  endpoint: string;
  normalized_url: string;
  reachable: boolean;
  http_status_code: number | null;
  latency_ms: number;
  error_code: string | null;
  message: string;
}

export interface DnsLookupEntry {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupEntry[]>;

export interface UpstreamProbeTestHooks {
  fetchImpl?: typeof fetch;
  lookupImpl?: DnsLookupFn;
}

const PROBE_TIMEOUT_MS = 2500;
const MAX_DIAGNOSTIC_ENDPOINTS = 5;
const MAX_PROBE_ATTEMPTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  '0',
]);

let testHooks: UpstreamProbeTestHooks | null = null;

/**
 * Permite injetar implementações de DNS/fetch apenas em testes automatizados,
 * mantendo a validação anti-SSRF 100% ativa em produção e nos testes.
 */
export function configureUpstreamProbeTestHooks(hooks: UpstreamProbeTestHooks | null): void {
  testHooks = hooks;
}

async function performDnsLookup(hostname: string): Promise<DnsLookupEntry[]> {
  if (testHooks?.lookupImpl) {
    return testHooks.lookupImpl(hostname);
  }
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
}

function getFetchImpl(): typeof fetch {
  return testHooks?.fetchImpl ?? globalThis.fetch;
}

function unbracketHost(hostname: string): string {
  const trimmed = hostname.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function stripZoneId(ip: string): string {
  const pctIdx = ip.indexOf('%');
  return pctIdx >= 0 ? ip.slice(0, pctIdx) : ip;
}

function parseIpv4ToUint32(ip: string): number | null {
  if (isIP(ip) !== 4) return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

export function isBlockedIpv4(ip: string): boolean {
  const n = parseIpv4ToUint32(ip);
  if (n === null) return true;
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 (unspecified / rede atual)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT RFC 6598)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reservado/broadcast
  return false;
}

export function expandIpv6Groups(rawIp: string): number[] | null {
  const clean = stripZoneId(unbracketHost(rawIp)).toLowerCase();
  if (isIP(clean) !== 6) return null;

  let working = clean;
  // Converte eventual sufixo IPv4 embutido (ex: ::ffff:127.0.0.1) em 2 grupos hexadecimais
  const lastColon = working.lastIndexOf(':');
  const tail = lastColon >= 0 ? working.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const v4 = parseIpv4ToUint32(tail);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;

  const fullParts = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (fullParts.length !== 8) return null;

  const groups: number[] = [];
  for (const part of fullParts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function ipv4FromTwoGroups(hi: number, lo: number): string {
  return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedIpv6(rawIp: string): boolean {
  const groups = expandIpv6Groups(rawIp);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  const allZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (allZeroPrefix && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: e ::1
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 (site-local legado)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)

  // IPv4-mapped ::ffff:0:0/96
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isBlockedIpv4(ipv4FromTwoGroups(g6, g7));
  }
  // IPv4-translated ::ffff:0:0:0/96
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isBlockedIpv4(ipv4FromTwoGroups(g6, g7));
  }
  // NAT64 64:ff9b::/96
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedIpv4(ipv4FromTwoGroups(g6, g7));
  }
  // IPv4-compatible ::/96
  if (allZeroPrefix && (g6 !== 0 || g7 > 1)) {
    return isBlockedIpv4(ipv4FromTwoGroups(g6, g7));
  }
  // 6to4 2002::/16
  if (g0 === 0x2002) {
    return isBlockedIpv4(ipv4FromTwoGroups(g1, g2));
  }

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = stripZoneId(unbracketHost(ip.trim()));
  const family = isIP(clean);
  if (family === 4) return isBlockedIpv4(clean);
  if (family === 6) return isBlockedIpv6(clean);
  return true;
}

export function normalizeEndpointUrl(rawEndpoint: string): URL {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) {
    throw new BadRequestError('Endpoint de diagnóstico vazio ou inválido.', 'INVALID_ENDPOINT');
  }
  if (/[\s\\]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new BadRequestError(
      'Endpoint contém espaços ou caracteres de controle não permitidos.',
      'INVALID_ENDPOINT',
    );
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.includes('://')) {
      throw new BadRequestError(
        'Protocolo inválido no endpoint. Utilize apenas http:// ou https://.',
        'INVALID_ENDPOINT_PROTOCOL',
      );
    }
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new BadRequestError(
      `Endereço de endpoint inválido: '${trimmed}'.`,
      'INVALID_ENDPOINT',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError(
      'Protocolo inválido no endpoint. Utilize apenas http:// ou https://.',
      'INVALID_ENDPOINT_PROTOCOL',
    );
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestError(
      'Credenciais embutidas na URL do endpoint não são permitidas.',
      'INVALID_ENDPOINT',
    );
  }

  if (!parsed.hostname) {
    throw new BadRequestError('Host ausente no endpoint informado.', 'INVALID_ENDPOINT');
  }

  return parsed;
}

export function assertEndpointHostNotStaticallyBlocked(url: URL): void {
  const rawHost = stripZoneId(unbracketHost(url.hostname)).toLowerCase().replace(/\.+$/, '');
  if (!rawHost) {
    throw new BadRequestError('Host ausente no endpoint informado.', 'INVALID_ENDPOINT');
  }

  if (
    BLOCKED_HOSTNAMES.has(rawHost) ||
    rawHost.endsWith('.localhost') ||
    rawHost.endsWith('.localdomain')
  ) {
    throw new UnprocessableError(
      `Destino '${rawHost}' bloqueado pela proteção anti-SSRF (endereços locais ou internos não são permitidos).`,
      'SSRF_BLOCKED',
      { host: rawHost },
    );
  }

  if (isIP(rawHost) !== 0) {
    if (isBlockedIpAddress(rawHost)) {
      throw new UnprocessableError(
        `Endereço IP '${rawHost}' bloqueado pela proteção anti-SSRF (rede privada, loopback ou link-local não permitida).`,
        'SSRF_BLOCKED',
        { host: rawHost },
      );
    }
  }
}

/**
 * Valida URL de APK remoto (instalação remota / comando INSTALL_APK_REMOTE):
 * exige http:// ou https://, bloqueia credenciais embutidas, caracteres de controle e
 * aplica proteção anti-SSRF contra localhost, loopback, redes privadas, link-local e IPv6 interno.
 */
export function validateRemoteApkUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new BadRequestError('A URL do APK não pode ser vazia.', 'INVALID_APK_URL');
  }
  if (/[\s\\]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new BadRequestError(
      'A URL do APK contém espaços ou caracteres de controle não permitidos.',
      'INVALID_APK_URL',
    );
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new BadRequestError(
      'Protocolo inválido na URL do APK. Utilize apenas http:// ou https://.',
      'INVALID_APK_URL_PROTOCOL',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestError('URL do APK malformada ou inválida.', 'INVALID_APK_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError(
      'Protocolo inválido na URL do APK. Utilize apenas http:// ou https://.',
      'INVALID_APK_URL_PROTOCOL',
    );
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestError(
      'Credenciais embutidas na URL do APK não são permitidas.',
      'INVALID_APK_URL',
    );
  }
  assertEndpointHostNotStaticallyBlocked(parsed);
  return parsed.toString();
}

/**
 * Normaliza e valida uma entrada de `diagnostic_endpoints` (array de strings ou texto
 * separado por vírgula/ponto-e-vírgula/quebra de linha), limitando ao máximo de 5 URLs/hosts limpos
 * e bloqueando endereços internos/SSRF literais já no cadastro.
 */
export function parseDiagnosticEndpointsInput(
  input: unknown,
  maxItems = MAX_DIAGNOSTIC_ENDPOINTS,
): string[] {
  if (input === undefined || input === null) {
    return [];
  }

  let rawItems: string[];
  if (Array.isArray(input)) {
    rawItems = input.map((item) => {
      if (typeof item !== 'string') {
        throw new BadRequestError(
          'Cada item de diagnostic_endpoints deve ser uma string de URL ou domínio.',
          'INVALID_DIAGNOSTIC_ENDPOINTS',
        );
      }
      return item;
    });
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          return parseDiagnosticEndpointsInput(parsed, maxItems);
        }
      } catch {
        // Segue para split textual caso não seja JSON válido
      }
    }
    rawItems = trimmed.split(/[\r\n,;]+/);
  } else {
    throw new BadRequestError(
      'diagnostic_endpoints deve ser uma lista de URLs/domínios ou texto separado por vírgula ou quebra de linha.',
      'INVALID_DIAGNOSTIC_ENDPOINTS',
    );
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    const clean = item.trim();
    if (!clean) continue;
    const url = normalizeEndpointUrl(clean);
    assertEndpointHostNotStaticallyBlocked(url);
    const normalized = url.toString();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      deduped.push(normalized);
    }
    if (deduped.length >= maxItems) {
      break;
    }
  }
  return deduped;
}

export function extractDiagnosticEndpointsFromTechnicalProfile(
  technicalProfileJson: unknown,
): string[] {
  const profile = parseJsonSafe<Record<string, unknown>>(technicalProfileJson, {});
  const raw = profile.diagnostic_endpoints;
  if (!Array.isArray(raw)) return [];

  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_DIAGNOSTIC_ENDPOINTS) break;
  }
  return result;
}

function extractNetworkErrorMeta(err: unknown): { name: string; code: string | null } {
  if (!(err instanceof Error)) {
    return { name: 'Error', code: null };
  }
  const errWithCode = err as Error & { code?: unknown; cause?: unknown };
  let code: string | null =
    typeof errWithCode.code === 'string' && errWithCode.code ? errWithCode.code : null;

  if (!code && errWithCode.cause && typeof errWithCode.cause === 'object') {
    const causeObj = errWithCode.cause as { code?: unknown; name?: unknown };
    if (typeof causeObj.code === 'string' && causeObj.code) {
      code = causeObj.code;
    }
  }

  return { name: err.name || 'Error', code };
}

const DNS_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'ENODATA', 'EAI_NODATA']);
const TIMEOUT_OR_RESET_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

async function probeSingleNormalizedEndpoint(url: URL): Promise<UpstreamProbeResult> {
  const normalizedUrl = url.toString();
  const host = stripZoneId(unbracketHost(url.hostname)).toLowerCase().replace(/\.+$/, '');
  const startedAt = performance.now();

  // 1. Validação SSRF pós-DNS lookup (obrigatória para domínios)
  if (isIP(host) === 0) {
    let resolved: DnsLookupEntry[];
    try {
      resolved = await performDnsLookup(host);
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const meta = extractNetworkErrorMeta(err);
      const isDns = meta.code !== null && DNS_ERROR_CODES.has(meta.code);
      return {
        reachable: false,
        latency_ms: latencyMs,
        http_status_code: null,
        dns_failed: isDns || true,
        timeout_or_reset: false,
        server_global_outage_suspected: false,
        error_code: meta.code ?? 'DNS_LOOKUP_FAILED',
        probed_endpoint: normalizedUrl,
      };
    }

    if (resolved.length === 0) {
      return {
        reachable: false,
        latency_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        http_status_code: null,
        dns_failed: true,
        timeout_or_reset: false,
        server_global_outage_suspected: false,
        error_code: 'ENOTFOUND',
        probed_endpoint: normalizedUrl,
      };
    }

    for (const entry of resolved) {
      if (isBlockedIpAddress(entry.address)) {
        throw new UnprocessableError(
          `Domínio '${host}' resolveu para endereço privado/interno bloqueado pela proteção anti-SSRF.`,
          'SSRF_BLOCKED',
          { host, resolved_address: entry.address },
        );
      }
    }
  }

  // 2. Requisição HEAD sem seguir redirects (proteção anti-SSRF em 302) com timeout de 2500ms
  try {
    const fetchImpl = getFetchImpl();
    const response = await fetchImpl(normalizedUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const status = response.status;

    if (status >= 200 && status <= 399) {
      return {
        reachable: true,
        latency_ms: latencyMs,
        http_status_code: status,
        dns_failed: false,
        timeout_or_reset: false,
        server_global_outage_suspected: false,
        error_code: null,
        probed_endpoint: normalizedUrl,
      };
    }

    if (status >= 500 && status <= 599) {
      return {
        reachable: false,
        latency_ms: latencyMs,
        http_status_code: status,
        dns_failed: false,
        timeout_or_reset: false,
        server_global_outage_suspected: true,
        error_code: `HTTP_${status}`,
        probed_endpoint: normalizedUrl,
      };
    }

    // 401/403 e outros 4xx
    return {
      reachable: false,
      latency_ms: latencyMs,
      http_status_code: status,
      dns_failed: false,
      timeout_or_reset: false,
      server_global_outage_suspected: false,
      error_code: `HTTP_${status}`,
      probed_endpoint: normalizedUrl,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const meta = extractNetworkErrorMeta(err);

    if (meta.code && DNS_ERROR_CODES.has(meta.code)) {
      return {
        reachable: false,
        latency_ms: latencyMs,
        http_status_code: null,
        dns_failed: true,
        timeout_or_reset: false,
        server_global_outage_suspected: false,
        error_code: meta.code,
        probed_endpoint: normalizedUrl,
      };
    }

    if (
      meta.name === 'AbortError' ||
      meta.name === 'TimeoutError' ||
      (meta.code !== null && TIMEOUT_OR_RESET_CODES.has(meta.code))
    ) {
      return {
        reachable: false,
        latency_ms: latencyMs,
        http_status_code: null,
        dns_failed: false,
        timeout_or_reset: true,
        server_global_outage_suspected: false,
        error_code: meta.code ?? meta.name.toUpperCase(),
        probed_endpoint: normalizedUrl,
      };
    }

    return {
      reachable: false,
      latency_ms: latencyMs,
      http_status_code: null,
      dns_failed: false,
      timeout_or_reset: true,
      server_global_outage_suspected: false,
      error_code: meta.code ?? 'NETWORK_ERROR',
      probed_endpoint: normalizedUrl,
    };
  }
}

/**
 * Testa até 3 endpoints de upstream em ordem, retornando o primeiro alcançável.
 * Se a lista estiver vazia, assume alcançável com `NO_ENDPOINTS_CONFIGURED_ASSUMED_OK`.
 * Bloqueia estritamente SSRF (antes e após `dns.lookup`).
 */
export async function probeUpstreamEndpoints(
  rawEndpoints: string[],
): Promise<UpstreamProbeResult> {
  const cleanList = rawEndpoints
    .map((e) => e.trim())
    .filter((e) => e.length > 0);

  if (cleanList.length === 0) {
    return {
      reachable: true,
      latency_ms: 0,
      http_status_code: null,
      dns_failed: false,
      timeout_or_reset: false,
      server_global_outage_suspected: false,
      error_code: 'NO_ENDPOINTS_CONFIGURED_ASSUMED_OK',
      probed_endpoint: null,
    };
  }

  // Normaliza e aplica proteção anti-SSRF estática em TODOS os candidatos antes de qualquer I/O
  const parsedUrls: URL[] = [];
  const seen = new Set<string>();
  for (const raw of cleanList) {
    const url = normalizeEndpointUrl(raw);
    assertEndpointHostNotStaticallyBlocked(url);
    const key = url.toString();
    if (!seen.has(key)) {
      seen.add(key);
      parsedUrls.push(url);
    }
  }

  const candidates = parsedUrls.slice(0, MAX_PROBE_ATTEMPTS);
  let lastResult: UpstreamProbeResult | null = null;
  let firstHttpFailure: UpstreamProbeResult | null = null;

  for (const url of candidates) {
    const result = await probeSingleNormalizedEndpoint(url);
    if (result.reachable) {
      return result;
    }
    if (result.http_status_code !== null && !firstHttpFailure) {
      firstHttpFailure = result;
    }
    lastResult = result;
  }

  return (
    firstHttpFailure ??
    lastResult ?? {
      reachable: true,
      latency_ms: 0,
      http_status_code: null,
      dns_failed: false,
      timeout_or_reset: false,
      server_global_outage_suspected: false,
      error_code: 'NO_ENDPOINTS_CONFIGURED_ASSUMED_OK',
      probed_endpoint: null,
    }
  );
}

/**
 * Testa um único endpoint cadastrado pelo revendedor com proteção anti-SSRF estrita
 * e retorna mensagem clara em Português do Brasil.
 */
export async function testSingleDiagnosticEndpoint(
  rawEndpoint: string,
): Promise<EndpointTestResult> {
  const url = normalizeEndpointUrl(rawEndpoint);
  assertEndpointHostNotStaticallyBlocked(url);
  const normalizedUrl = url.toString();

  const probe = await probeSingleNormalizedEndpoint(url);

  let message: string;
  if (probe.reachable) {
    message = `Endpoint acessível com sucesso (HTTP ${probe.http_status_code ?? 200}) em ${probe.latency_ms} ms.`;
  } else if (probe.dns_failed) {
    message = 'Não foi possível resolver o domínio via DNS. Verifique se o endereço foi digitado corretamente.';
  } else if (probe.server_global_outage_suspected && probe.http_status_code !== null) {
    message = `O servidor respondeu com erro interno HTTP ${probe.http_status_code}. Pode haver instabilidade no servidor de destino.`;
  } else if (probe.http_status_code === 401 || probe.http_status_code === 403) {
    message = `O servidor respondeu com HTTP ${probe.http_status_code} (acesso negado ou autenticação necessária).`;
  } else if (probe.http_status_code !== null) {
    message = `O servidor respondeu com HTTP ${probe.http_status_code}.`;
  } else if (probe.timeout_or_reset) {
    message = 'Tempo limite esgotado ou conexão recusada ao testar o endpoint.';
  } else {
    message = 'Não foi possível alcançar o endpoint informado.';
  }

  return {
    endpoint: rawEndpoint.trim(),
    normalized_url: normalizedUrl,
    reachable: probe.reachable,
    http_status_code: probe.http_status_code,
    latency_ms: probe.latency_ms,
    error_code: probe.error_code,
    message,
  };
}

// =============================================================================
// Inteligência Coletiva Anônima por Operadora / Sub-rede (Janela Deslizante 15 min)
// Sem persistência de IP pessoal em banco de dados.
// =============================================================================

const ISP_RETENTION_WINDOW_MS = 15 * 60_000;
const ISP_RECOVERY_HINT_WINDOW_MS = 10 * 60_000;
const ISP_MIN_DISTINCT_HEALTHY_PEERS = 2;
const ISP_MAX_TRACKED_BUCKETS = 10_000;

/**
 * Converte um IP de cliente em prefixo anônimo de sub-rede:
 * - IPv4 -> `/24` (ex: `177.25.10.42` -> `177.25.10.0/24`)
 * - IPv6 -> `/48` (ex: `2804:14d:5c60:1234::1` -> `2804:14d:5c60::/48`)
 * - IPv4-mapped IPv6 (`::ffff:177.25.10.42`) -> tratado como IPv4 `/24`
 */
export function extractAnonymousSubnetPrefix(rawIp: string | null | undefined): string | null {
  if (!rawIp || typeof rawIp !== 'string') return null;
  let clean = stripZoneId(unbracketHost(rawIp.trim()));
  if (!clean) return null;

  // Normaliza IPv4-mapped IPv6 vindo do socket Node (::ffff:177.25.10.42)
  if (/^::ffff:/i.test(clean)) {
    const tail = clean.slice(7);
    if (isIP(tail) === 4) {
      clean = tail;
    }
  }

  const family = isIP(clean);
  if (family === 4) {
    const parts = clean.split('.');
    if (parts.length !== 4) return null;
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }

  if (family === 6) {
    const groups = expandIpv6Groups(clean);
    if (!groups) return null;
    // Se for IPv4-mapped no formato hex (::ffff:b119:0a2a), normaliza para IPv4 /24
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0xffff
    ) {
      const v4 = ipv4FromTwoGroups(groups[6]!, groups[7]!);
      const parts = v4.split('.');
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
    return `${groups[0]!.toString(16)}:${groups[1]!.toString(16)}:${groups[2]!.toString(16)}::/48`;
  }

  return null;
}

export interface CollectiveRecoveryEvaluation {
  subnet_prefix: string | null;
  direct_recovery_hint: boolean;
  recommended_direct_check_interval_seconds: number;
  healthy_direct_peers_count: number;
}

class IspCollectiveIntelligenceStore {
  // Chave: `${tenantId}|${subnetPrefix}` -> Map<deviceId, lastDirectOkEpochMs>
  private readonly buckets = new Map<string, Map<string, number>>();

  public recordAndEvaluate(params: {
    tenantId: string;
    deviceId: string;
    clientIp: string;
    directOk: boolean;
    vpnActive: boolean;
    nowMs?: number;
  }): CollectiveRecoveryEvaluation {
    const subnetPrefix = extractAnonymousSubnetPrefix(params.clientIp);
    if (!subnetPrefix) {
      return {
        subnet_prefix: null,
        direct_recovery_hint: false,
        recommended_direct_check_interval_seconds: 180,
        healthy_direct_peers_count: 0,
      };
    }

    const now = params.nowMs ?? Date.now();
    const key = `${params.tenantId}|${subnetPrefix}`;
    let bucket = this.buckets.get(key);

    if (bucket) {
      this.pruneBucket(bucket, now);
    }

    if (params.directOk && !params.vpnActive) {
      if (!bucket) {
        bucket = new Map<string, number>();
        this.buckets.set(key, bucket);
      }
      bucket.set(params.deviceId, now);
    } else if (bucket) {
      bucket.delete(params.deviceId);
    }

    let healthyOtherPeers = 0;
    if (bucket) {
      const cutoffHint = now - ISP_RECOVERY_HINT_WINDOW_MS;
      for (const [otherDeviceId, reportedAtMs] of bucket.entries()) {
        if (otherDeviceId !== params.deviceId && reportedAtMs >= cutoffHint) {
          healthyOtherPeers += 1;
        }
      }
      if (bucket.size === 0) {
        this.buckets.delete(key);
      }
    }

    if (this.buckets.size > ISP_MAX_TRACKED_BUCKETS) {
      this.pruneAll(now);
    }

    const directRecoveryHint =
      params.vpnActive && healthyOtherPeers >= ISP_MIN_DISTINCT_HEALTHY_PEERS;

    return {
      subnet_prefix: subnetPrefix,
      direct_recovery_hint: directRecoveryHint,
      recommended_direct_check_interval_seconds: directRecoveryHint ? 30 : 180,
      healthy_direct_peers_count: healthyOtherPeers,
    };
  }

  public clear(): void {
    this.buckets.clear();
  }

  private pruneBucket(bucket: Map<string, number>, nowMs: number): void {
    const cutoff = nowMs - ISP_RETENTION_WINDOW_MS;
    for (const [deviceId, ts] of bucket.entries()) {
      if (ts < cutoff) {
        bucket.delete(deviceId);
      }
    }
  }

  private pruneAll(nowMs: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      this.pruneBucket(bucket, nowMs);
      if (bucket.size === 0) {
        this.buckets.delete(key);
      }
    }
  }
}

const ispIntelligenceStore = new IspCollectiveIntelligenceStore();

export function recordDeviceHeartbeatIntelligence(params: {
  tenantId: string;
  deviceId: string;
  clientIp: string;
  directOk: boolean;
  vpnActive: boolean;
  nowMs?: number;
}): CollectiveRecoveryEvaluation {
  return ispIntelligenceStore.recordAndEvaluate(params);
}

export function resetIspIntelligenceForTests(): void {
  ispIntelligenceStore.clear();
}
