import type http from 'node:http';
import { isIP } from 'node:net';
import { AppError, BadRequestError, TooManyRequestsError } from './errors.js';

export interface UploadedFile {
  fieldName: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

export interface HttpRequestContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  ip: string;
  body: Record<string, unknown>;
  rawBody: Buffer;
  files: UploadedFile[];
}

export type RouteHandler = (ctx: HttpRequestContext) => Promise<void> | void;

interface CompiledRoute {
  method: string;
  pattern: string;
  regex: RegExp;
  paramNames: string[];
  handler: RouteHandler;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  public check(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    const bucket = this.hits.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      if (this.hits.size > 10_000) {
        for (const [k, v] of this.hits.entries()) {
          if (v.resetAt <= now) this.hits.delete(k);
        }
      }
      return;
    }
    bucket.count++;
    if (bucket.count > maxRequests) {
      throw new TooManyRequestsError(
        `Limite de ${maxRequests} requisições excedido. Aguarde alguns segundos.`,
      );
    }
  }
}

export class MiniRouter {
  private readonly routes: CompiledRoute[] = [];

  public add(method: string, pattern: string, handler: RouteHandler): void {
    const paramNames: string[] = [];
    const regexStr =
      '^' +
      pattern
        .replace(/\/+$/, '')
        .replace(/:([a-zA-Z0-9_]+)/g, (_, name: string) => {
          paramNames.push(name);
          return '([^/]+)';
        }) +
      '/?$';
    this.routes.push({
      method: method.toUpperCase(),
      pattern,
      regex: new RegExp(regexStr),
      paramNames,
      handler,
    });
  }

  public get(pattern: string, handler: RouteHandler): void {
    this.add('GET', pattern, handler);
  }
  public post(pattern: string, handler: RouteHandler): void {
    this.add('POST', pattern, handler);
  }
  public patch(pattern: string, handler: RouteHandler): void {
    this.add('PATCH', pattern, handler);
  }
  public put(pattern: string, handler: RouteHandler): void {
    this.add('PUT', pattern, handler);
  }
  public delete(pattern: string, handler: RouteHandler): void {
    this.add('DELETE', pattern, handler);
  }

  public match(
    method: string,
    pathname: string,
  ): { handler: RouteHandler; params: Record<string, string> } | null {
    const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const upperMethod = method.toUpperCase();
    const findFor = (targetMethod: string) => {
      for (const r of this.routes) {
        if (r.method !== targetMethod) continue;
        const m = r.regex.exec(cleanPath);
        if (!m) continue;
        const params: Record<string, string> = {};
        r.paramNames.forEach((name, idx) => {
          params[name] = decodeURIComponent(m[idx + 1] ?? '');
        });
        return { handler: r.handler, params };
      }
      return null;
    };
    const exact = findFor(upperMethod);
    if (exact) return exact;
    // Padrão HTTP (RFC 9110): toda rota GET responde a HEAD automaticamente quando não houver handler HEAD dedicado
    if (upperMethod === 'HEAD') {
      return findFor('GET');
    }
    return null;
  }

  public listRoutes(): Array<{ method: string; pattern: string }> {
    return this.routes.map((r) => ({ method: r.method, pattern: r.pattern }));
  }
}

export function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: unknown,
  meta: Record<string, unknown> = {},
): void {
  if (res.writableEnded) return;
  const payload = JSON.stringify({ success: true, data, meta });
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  res.end(payload);
}

export function sendError(
  res: http.ServerResponse,
  err: unknown,
): void {
  if (res.writableEnded) return;
  let statusCode = 500;
  let code = 'INTERNAL_SERVER_ERROR';
  let message = 'Erro interno inesperado no servidor.';

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
  } else if (err instanceof Error) {
    const msg = err.message;
    if (msg.includes('UNIQUE constraint failed') || msg.includes('duplicate key value')) {
      statusCode = 409;
      code = 'UNIQUE_CONFLICT';
      message = 'Já existe um registro com este identificador único.';
    } else if (msg.includes('FOREIGN KEY constraint failed') || msg.includes('violates foreign key')) {
      statusCode = 400;
      code = 'FOREIGN_KEY_ERROR';
      message = 'Referência inválida para registro relacionado.';
    } else if (msg.includes('CHECK constraint failed') || msg.includes('violates check constraint')) {
      statusCode = 400;
      code = 'CHECK_CONSTRAINT_ERROR';
      message = 'Dados fora dos limites ou estados permitidos pelo contrato.';
    }
  }

  const errorObj: Record<string, unknown> = { code, message };
  if (err instanceof AppError && err.details) {
    errorObj.details = err.details;
  }

  const payload = JSON.stringify({
    success: false,
    error: errorObj,
  });
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  res.end(payload);
}

export function setSecurityHeaders(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  corsOrigins: string[],
): void {
  const origin = req.headers.origin;
  if (origin && (corsOrigins.includes('*') || corsOrigins.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Idempotency-Key, X-VPN-Server-Key, X-Audit-Justification, X-Pix-Webhook-Token, X-Assist-Token, X-Frame-Width, X-Frame-Height, X-Frame-Seq, If-None-Match, X-Sync-Origin, X-Sync-Delivery, X-Sync-Timestamp, X-Sync-Signature',
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'ETag, X-Frame-Seq, X-Frame-Width, X-Frame-Height, X-Frame-Updated-At, X-Session-Status',
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function normalizeIpCandidate(raw: unknown): string | null {
  const firstVal = Array.isArray(raw) ? raw[0] : raw;
  if (typeof firstVal !== 'string') return null;
  let token = firstVal.split(',')[0]?.trim() ?? '';
  if (!token) return null;
  if (token.startsWith('[') && token.endsWith(']')) {
    token = token.slice(1, -1);
  }
  const zoneIdx = token.indexOf('%');
  if (zoneIdx >= 0) {
    token = token.slice(0, zoneIdx);
  }
  if (/^::ffff:/i.test(token)) {
    const tail = token.slice(7);
    if (isIP(tail) === 4) {
      token = tail;
    }
  }
  return isIP(token) !== 0 ? token : null;
}

function isLocalOrPrivateProxySocket(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    if (a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (family === 6) {
    const low = ip.toLowerCase();
    return (
      low === '::1' ||
      low.startsWith('fc') ||
      low.startsWith('fd') ||
      low.startsWith('fe80:')
    );
  }
  return false;
}

export function extractClientIp(req: http.IncomingMessage, trustProxyHops = 0): string {
  const remoteIp = normalizeIpCandidate(req.socket.remoteAddress) ?? '127.0.0.1';
  const canTrustProxyHeaders = trustProxyHops > 0 || isLocalOrPrivateProxySocket(remoteIp);

  if (canTrustProxyHeaders) {
    // Prioridade 1: IP real entregue pela Cloudflare (evita gravar edge 172.69.x.x)
    const cfConnectingIp = normalizeIpCandidate(req.headers['cf-connecting-ip']);
    if (cfConnectingIp) {
      return cfConnectingIp;
    }
    const trueClientIp = normalizeIpCandidate(req.headers['true-client-ip']);
    if (trueClientIp) {
      return trueClientIp;
    }

    // Prioridade 2: primeiro IP válido de X-Forwarded-For (IP de origem do cliente atrás do proxy)
    const fwd = req.headers['x-forwarded-for'];
    const fwdRaw = Array.isArray(fwd) ? fwd.join(',') : fwd;
    if (typeof fwdRaw === 'string' && fwdRaw.trim()) {
      const parts = fwdRaw
        .split(',')
        .map((s) => normalizeIpCandidate(s))
        .filter((ip): ip is string => Boolean(ip));
      if (parts.length > 0 && parts[0]) {
        return parts[0];
      }
    }

    // Prioridade 3: X-Real-IP quando enviado por proxy reverso confiável
    const realIp = normalizeIpCandidate(req.headers['x-real-ip']);
    if (realIp) {
      return realIp;
    }
  }

  return remoteIp;
}

const MAX_BODY_BYTES = 100 * 1024 * 1024; // 100 MB (suporte a APKs grandes)

export async function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new BadRequestError('Tamanho máximo de upload excedido (100 MB).', 'PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', (err) => reject(err));
  });
}

function parseMultipartFormData(
  raw: Buffer,
  boundary: string,
): { fields: Record<string, unknown>; files: UploadedFile[] } {
  const fields: Record<string, unknown> = {};
  const files: UploadedFile[] = [];
  const delimBuf = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');

  let pos = raw.indexOf(delimBuf);
  while (pos !== -1) {
    const partStart = pos + delimBuf.length;
    // Verifica fim "--"
    if (raw[partStart] === 0x2d && raw[partStart + 1] === 0x2d) {
      break;
    }
    const nextPos = raw.indexOf(delimBuf, partStart);
    if (nextPos === -1) break;

    let bodyStart = partStart;
    if (raw[bodyStart] === 0x0d && raw[bodyStart + 1] === 0x0a) {
      bodyStart += 2;
    }
    const headerEnd = raw.indexOf(headerSep, bodyStart);
    if (headerEnd === -1 || headerEnd >= nextPos) {
      pos = nextPos;
      continue;
    }

    const headerText = raw.subarray(bodyStart, headerEnd).toString('utf8');
    let contentEnd = nextPos;
    if (raw[contentEnd - 2] === 0x0d && raw[contentEnd - 1] === 0x0a) {
      contentEnd -= 2;
    }
    const contentBuf = raw.subarray(headerEnd + 4, contentEnd);

    const dispMatch = /name="([^"]+)"/i.exec(headerText);
    const fileMatch = /filename="([^"]*)"/i.exec(headerText);
    const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headerText);

    const fieldName = dispMatch?.[1];
    if (fieldName) {
      if (fileMatch && fileMatch[1] !== undefined) {
        files.push({
          fieldName,
          filename: fileMatch[1] || 'upload.bin',
          mimeType: typeMatch?.[1]?.trim() || 'application/octet-stream',
          buffer: contentBuf,
        });
      } else {
        fields[fieldName] = contentBuf.toString('utf8');
      }
    }

    pos = nextPos;
  }

  return { fields, files };
}

export async function parseBodyAndFiles(
  req: http.IncomingMessage,
): Promise<{ body: Record<string, unknown>; rawBody: Buffer; files: UploadedFile[] }> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { body: {}, rawBody: Buffer.alloc(0), files: [] };
  }

  const rawBody = await readRequestBody(req);
  if (rawBody.length === 0) {
    return { body: {}, rawBody, files: [] };
  }

  const contentType = String(req.headers['content-type'] ?? '');
  const contentTypeLow = contentType.toLowerCase();
  if (
    contentTypeLow.startsWith('image/') ||
    contentTypeLow.includes('application/octet-stream')
  ) {
    return { body: {}, rawBody, files: [] };
  }
  if (contentTypeLow.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { body: parsed as Record<string, unknown>, rawBody, files: [] };
      }
      throw new BadRequestError('O corpo JSON deve ser um objeto válido.', 'INVALID_JSON');
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new BadRequestError('JSON malformado no corpo da requisição.', 'INVALID_JSON');
    }
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    if (rawBody.length > 1024 * 1024) {
      throw new BadRequestError('Corpo x-www-form-urlencoded excede o limite de 1 MB.', 'PAYLOAD_TOO_LARGE');
    }
    const params = new URLSearchParams(rawBody.toString('utf8'));
    const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    let count = 0;
    for (const [k, v] of params.entries()) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      count += 1;
      if (count > 200) {
        throw new BadRequestError('Número máximo de campos do formulário excedido.', 'TOO_MANY_FIELDS');
      }
      fields[k] = v;
    }
    return { body: fields, rawBody, files: [] };
  }

  if (contentType.includes('multipart/form-data')) {
    const boundaryMatch = /boundary=([^;\s]+)/i.exec(contentType);
    const boundary = boundaryMatch?.[1]?.replace(/^"|"$/g, '');
    if (!boundary) {
      throw new BadRequestError('Boundary multipart/form-data ausente.', 'INVALID_MULTIPART');
    }
    const { fields, files } = parseMultipartFormData(rawBody, boundary);
    return { body: fields, rawBody, files };
  }

  // Fallback amigável para webhooks enviados por apps mobile (MacroDroid/iOS Atalhos) com text/plain ou sem Content-Type
  const rawText = rawBody.toString('utf8').trim();
  if (rawText.startsWith('{') && rawText.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { body: parsed as Record<string, unknown>, rawBody, files: [] };
      }
    } catch {
      // Ignora e cai no raw_text abaixo
    }
  }
  if (rawText.length > 0 && contentType.includes('text/plain')) {
    return { body: { raw_text: rawText }, rawBody, files: [] };
  }

  return { body: {}, rawBody, files: [] };
}

export function requireString(
  obj: Record<string, unknown>,
  key: string,
  labelPtBr?: string,
): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.trim() === '') {
    throw new BadRequestError(
      `O campo obrigatório '${labelPtBr ?? key}' não foi informado.`,
      'VALIDATION_ERROR',
    );
  }
  return val.trim();
}

export function optionalString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed === '' ? null : trimmed;
}

const PG_INT4_MIN = -2_147_483_648;
const PG_INT4_MAX = 2_147_483_647;

export function optionalNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function optionalInt(
  obj: Record<string, unknown>,
  key: string,
  opts?: { min?: number; max?: number; label?: string },
): number | null {
  const val = obj[key];
  if (val === undefined || val === null) return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const fieldLabel = opts?.label ?? key;
  if (typeof val !== 'number' && typeof val !== 'string') {
    throw new BadRequestError(
      `O campo '${fieldLabel}' deve ser um número inteiro válido.`,
      'VALIDATION_ERROR',
    );
  }
  const n = typeof val === 'number' ? val : Number(val.trim());
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new BadRequestError(
      `O campo '${fieldLabel}' deve ser um número inteiro válido.`,
      'VALIDATION_ERROR',
    );
  }
  const min = opts?.min !== undefined ? Math.max(PG_INT4_MIN, opts.min) : PG_INT4_MIN;
  const max = opts?.max !== undefined ? Math.min(PG_INT4_MAX, opts.max) : PG_INT4_MAX;
  if (n < min || n > max) {
    throw new BadRequestError(
      `O campo '${fieldLabel}' está fora do intervalo inteiro permitido (${min} a ${max}).`,
      'VALIDATION_ERROR',
    );
  }
  return n === 0 ? 0 : n;
}

export function optionalBoolean(obj: Record<string, unknown>, key: string): boolean | null {
  const val = obj[key];
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === '1' || val === 1) return true;
  if (val === 'false' || val === '0' || val === 0) return false;
  return null;
}
