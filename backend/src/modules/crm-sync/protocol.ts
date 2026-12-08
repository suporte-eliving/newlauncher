import { isIP } from 'node:net';
import {
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualHex,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import { BadRequestError, UnprocessableError } from '../../shared/errors.js';
import { assertEndpointHostNotStaticallyBlocked, isBlockedIpAddress } from '../vpn/isp-intelligence.js';

export const SYNC_MAX_CLOCK_SKEW_SECONDS = 300;
export const SYNC_PROTOCOL_VERSION = 'v1';

export interface SyncHashInput {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: string | null;
  tv_username?: string | null;
  tv_password?: string | null;
  monthly_price_brl?: number | string | null;
  next_due_date?: string | Date | null;
  next_due_date_ymd?: string | null;
  notes?: string | null;
}

export type VerifySyncSignatureResult =
  | {
      ok: true;
      deliveryId: string;
      timestamp: number;
      origin: string | null;
    }
  | {
      ok: false;
      reason:
        | 'SECRET_NOT_CONFIGURED'
        | 'MISSING_HEADERS'
        | 'INVALID_SIGNATURE_FORMAT'
        | 'TIMESTAMP_MISMATCH'
        | 'TIMESTAMP_OUT_OF_RANGE'
        | 'INVALID_SIGNATURE';
    };

/**
 * Extrai apenas dígitos do telefone para normalização canônica compartilhada com o CRM.
 */
export function normalizePhone(phone: string | null | undefined): string {
  if (phone === null || phone === undefined) return '';
  return String(phone).replace(/\D/g, '');
}

/**
 * Normaliza data de vencimento para o formato YYYY-MM-DD (ou string vazia se ausente/inválida).
 */
export function normalizeDueDateYmd(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : '';
  }
  const str = String(raw).trim();
  if (!str) return '';
  const direct = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  if (direct?.[1]) {
    return direct[1];
  }
  const iso = toIsoStringSafe(str);
  if (iso && /^\d{4}-\d{2}-\d{2}/.test(iso)) {
    return iso.slice(0, 10);
  }
  return '';
}

function normalizePriceForHash(raw: number | string | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(num)) return '';
  return num.toFixed(2);
}

/**
 * Hash canônico anti-loop (Contrato Bidirecional v1 — idêntico byte-a-byte ao CRM):
 * SHA-256 hex de:
 * [name, normalizePhone(phone), email, status, tv_username, tv_password,
 *  monthly_price_brl_rounded_2, next_due_date_ymd, notes].join("|")
 */
export function computeSyncHash(input: SyncHashInput): string {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const phone = normalizePhone(input.phone);
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const status =
    typeof input.status === 'string' && input.status.trim()
      ? input.status.trim().toUpperCase()
      : '';
  const tvUsername = typeof input.tv_username === 'string' ? input.tv_username.trim() : '';
  const tvPassword = typeof input.tv_password === 'string' ? input.tv_password : '';
  const priceStr = normalizePriceForHash(input.monthly_price_brl);
  const nextDueYmd = normalizeDueDateYmd(input.next_due_date_ymd ?? input.next_due_date);
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';

  const canonical = [
    name,
    phone,
    email,
    status,
    tvUsername,
    tvPassword,
    priceStr,
    nextDueYmd,
    notes,
  ].join('|');

  return sha256Hex(canonical);
}

/**
 * Gera o valor do cabeçalho `X-Sync-Signature`:
 * `t=<ts>,v1=<hex>` onde `<hex> = HMAC_SHA256(secret, "<ts>.<deliveryId>.<rawBody>")`.
 */
export function signSyncPayload(
  secret: string,
  timestamp: number | string,
  deliveryId: string,
  rawBody: string | Buffer,
): string {
  const ts = String(timestamp).trim();
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const sigHex = hmacSha256Hex(secret, `${ts}.${deliveryId}.${bodyStr}`).toLowerCase();
  return `t=${ts},v1=${sigHex}`;
}

function readHeaderCaseInsensitive(
  headers: Record<string, string | string[] | undefined>,
  targetName: string,
): string | null {
  const lowTarget = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lowTarget) continue;
    const raw = Array.isArray(v) ? v[0] : v;
    if (typeof raw === 'string' && raw.trim() !== '') {
      return raw.trim();
    }
  }
  return null;
}

/**
 * Verifica assinatura HMAC-SHA256 (`X-Sync-Signature`, `X-Sync-Delivery`, `X-Sync-Timestamp`)
 * com comparação em tempo constante (`timingSafeEqualHex`) e rejeição de desvio > 300s.
 */
export function verifySyncSignature(
  secret: string,
  headers: Record<string, string | string[] | undefined>,
  rawBody: string | Buffer,
  nowSec = Math.floor(Date.now() / 1000),
): VerifySyncSignatureResult {
  if (!secret || !secret.trim()) {
    return { ok: false, reason: 'SECRET_NOT_CONFIGURED' };
  }

  const sigHeader = readHeaderCaseInsensitive(headers, 'x-sync-signature');
  const deliveryId = readHeaderCaseInsensitive(headers, 'x-sync-delivery');
  const timestampHeader = readHeaderCaseInsensitive(headers, 'x-sync-timestamp');
  const origin = readHeaderCaseInsensitive(headers, 'x-sync-origin');

  if (!sigHeader || !deliveryId) {
    return { ok: false, reason: 'MISSING_HEADERS' };
  }

  let parsedTsStr: string | null = null;
  let parsedV1: string | null = null;
  for (const part of sigHeader.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const v = trimmed.slice(eqIdx + 1).trim();
    if (k === 't') parsedTsStr = v;
    if (k === 'v1') parsedV1 = v;
  }

  if (!parsedTsStr || !parsedV1 || !/^\d+$/.test(parsedTsStr) || !/^[0-9a-fA-F]{64}$/.test(parsedV1)) {
    return { ok: false, reason: 'INVALID_SIGNATURE_FORMAT' };
  }

  const timestamp = Number.parseInt(parsedTsStr, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return { ok: false, reason: 'INVALID_SIGNATURE_FORMAT' };
  }

  if (timestampHeader !== null) {
    if (!/^\d+$/.test(timestampHeader) || Number.parseInt(timestampHeader, 10) !== timestamp) {
      return { ok: false, reason: 'TIMESTAMP_MISMATCH' };
    }
  }

  if (Math.abs(nowSec - timestamp) > SYNC_MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'TIMESTAMP_OUT_OF_RANGE' };
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expectedHex = hmacSha256Hex(secret, `${timestamp}.${deliveryId}.${bodyStr}`).toLowerCase();
  const providedHex = parsedV1.toLowerCase();

  if (!timingSafeEqualHex(providedHex, expectedHex)) {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }

  return {
    ok: true,
    deliveryId,
    timestamp,
    origin,
  };
}

function isLocalDevLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

/**
 * Valida a URL do webhook do CRM com proteção anti-SSRF:
 * - Em produção (`NODE_ENV=production`): exige `https:` e bloqueia hosts locais/privados.
 * - Fora de produção (`development`/`test`): permite `http://localhost`, `http://127.0.0.1` e `http://[::1]`
 *   para ambiente local e testes integrados, mantendo bloqueio contra credenciais embutidas e metadata/redes privadas.
 */
export function assertSafeCrmWebhookUrl(
  rawUrl: string,
  nodeEnv = process.env.NODE_ENV ?? 'development',
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new BadRequestError('A URL do webhook do CRM não pode ser vazia.', 'INVALID_CRM_WEBHOOK_URL');
  }
  if (/[\s\\]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new BadRequestError(
      'A URL do webhook do CRM contém espaços ou caracteres de controle inválidos.',
      'INVALID_CRM_WEBHOOK_URL',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestError('URL do webhook do CRM inválida.', 'INVALID_CRM_WEBHOOK_URL');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestError(
      'Credenciais embutidas na URL do webhook do CRM não são permitidas.',
      'INVALID_CRM_WEBHOOK_URL',
    );
  }

  const isProd = nodeEnv === 'production';
  if (isProd) {
    if (parsed.protocol !== 'https:') {
      throw new BadRequestError(
        'Em produção, a URL do webhook do CRM deve usar obrigatoriamente HTTPS.',
        'CRM_WEBHOOK_HTTPS_REQUIRED',
      );
    }
    assertEndpointHostNotStaticallyBlocked(parsed);
    return parsed.toString();
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError(
      'Protocolo inválido na URL do webhook do CRM. Utilize http:// ou https://.',
      'INVALID_CRM_WEBHOOK_URL',
    );
  }

  if (!isLocalDevLoopbackHost(parsed.hostname)) {
    const cleanHost = parsed.hostname.trim().replace(/^\[|\]$/g, '').toLowerCase();
    if (isIP(cleanHost) !== 0 && isBlockedIpAddress(cleanHost)) {
      throw new UnprocessableError(
        `Endereço IP '${cleanHost}' bloqueado pela proteção anti-SSRF.`,
        'SSRF_BLOCKED',
        { host: cleanHost },
      );
    }
  }

  return parsed.toString();
}
