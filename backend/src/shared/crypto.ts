import crypto from 'node:crypto';

// =============================================================================
// Hash de Senha com crypto.scrypt + salt individual (32 bytes) + pepper do servidor
// =============================================================================
export function hashPassword(password: string, pepper: string): string {
  const salt = crypto.randomBytes(24).toString('hex');
  const derived = crypto.scryptSync(`${password}:${pepper}`, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string, pepper: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(N)) return false;

  const derived = crypto.scryptSync(`${password}:${pepper}`, salt, 64, { N, r, p });
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

// =============================================================================
// SHA-256 & HMAC-SHA256
// =============================================================================
export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function randomId(): string {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

// =============================================================================
// Derivação de Chaves HMAC Isoladas por Dispositivo (v3.0.1) + Código Curto XXXX-XXXX
// =============================================================================
export function deriveDevicePolicyHmacSecret(masterSecret: string, deviceId: string): string {
  return hmacSha256Hex(masterSecret, `nl:device-policy-key:${deviceId.trim()}`);
}

export function deriveDeviceCommandHmacSecret(masterSecret: string, deviceId: string): string {
  return hmacSha256Hex(masterSecret, `nl:device-command-key:${deviceId.trim()}`);
}

/**
 * Gera código curto de ativação 100% numérico de 6 dígitos (`100000`–`999999`, zero letras, zero hífen).
 * Projetado para digitação instantânea nas teclas 0–9 do controle remoto da TV Box, com rotação
 * exclusiva por cliente/token (900.000 combinações simultâneas sem repetição).
 */
export function generateEnrollmentShortCode(): string {
  const num = crypto.randomInt(100_000, 1_000_000);
  return String(num);
}

export function normalizeEnrollmentShortCode(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]+/g, '');
}

/**
 * Normaliza valores de data (`Date` do driver `pg` em TIMESTAMPTZ, ISO string ou epoch ms)
 * sempre para ISO-8601 UTC canônico (`YYYY-MM-DDTHH:mm:ss.sssZ`), eliminando falhas
 * de verificação HMAC entre PostgreSQL 16 e SQLite.
 */
export function toIsoStringSafe(value: unknown): string {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : '';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : trimmed;
  }
  return '';
}

export function toEpochMsSafe(value: unknown, fallback = Date.now()): number {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.getTime() : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

// =============================================================================
// Criptografia Simétrica AES-256-GCM para Dados Sensíveis do Cliente
// (tv_password_enc, protected_doc_enc) — IV aleatório 12B + AuthTag 16B
// =============================================================================
function deriveAes256Key(pepper: string): Buffer {
  return crypto.createHash('sha256').update(`nl3-aes256gcm:${pepper}`, 'utf8').digest();
}

export function encryptSensitive(plain: string, pepper: string): string {
  const key = deriveAes256Key(pepper);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('base64url')}$${authTag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

export function decryptSensitive(enc: string | null | undefined, pepper: string): string | null {
  if (!enc || typeof enc !== 'string') return null;
  const parts = enc.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') return null;
  const [, ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || ctB64 === undefined) return null;
  try {
    const key = deriveAes256Key(pepper);
    const iv = Buffer.from(ivB64, 'base64url');
    const authTag = Buffer.from(tagB64, 'base64url');
    const ciphertext = Buffer.from(ctB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

// =============================================================================
// JWT HS256 (Access 15m, Refresh 30d, Device token)
// =============================================================================
export interface JwtPayload {
  sub: string;
  typ: 'access' | 'refresh' | 'device';
  jti: string;
  role?: 'super_admin' | 'reseller_owner' | 'reseller_tech' | 'device';
  tenant_id: string | null;
  email?: string;
  device_id?: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(data: string | Buffer): string {
  return Buffer.from(data).toString('base64url');
}

function base64UrlDecode(data: string): string {
  return Buffer.from(data, 'base64url').toString('utf8');
}

export function signJwt(
  claims: Omit<JwtPayload, 'iat' | 'exp' | 'jti'> & { jti?: string },
  secret: string,
  expiresInSeconds: number,
): { token: string; jti: string; expiresAt: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = claims.jti ?? crypto.randomUUID();
  const payload: JwtPayload = {
    ...claims,
    jti,
    iat: nowSec,
    exp: nowSec + expiresInSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return {
    token: `${header}.${body}.${sig}`,
    jti,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
  };
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');

  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }

  try {
    const parsedHeader = JSON.parse(base64UrlDecode(header)) as { alg?: string };
    if (parsedHeader.alg !== 'HS256') return null;
    const payload = JSON.parse(base64UrlDecode(body)) as JwtPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

// =============================================================================
// MFA TOTP RFC 6238 Real (Base32 + HMAC-SHA1 + janela 30s com skew ±1)
// =============================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function generateTotpCode(secretBase32: string, timestampMs = Date.now(), stepSec = 30): string {
  const counter = Math.floor(timestampMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const key = base32Decode(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  timestampMs = Date.now(),
  windowSteps = 1,
): boolean {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = generateTotpCode(secretBase32, timestampMs + delta * 30_000);
    if (timingSafeEqualHex(normalized, expected)) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(email: string, secretBase32: string, issuer = 'NewLauncher'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const encIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}

// =============================================================================
// Assinatura HMAC-SHA256 da Política VPN (100% compatível com HmacPolicySignatureVerifier.kt)
// =============================================================================
export interface CanonicalAllowedApp {
  package_name: string;
  expected_cert_sha256: string;
  vpn_authorized: boolean;
  is_primary_tv: boolean;
  diagnostic_endpoints?: string[];
}

export interface CanonicalVpnPolicyInput {
  policy_id: string;
  policy_version: number;
  device_id: string;
  tenant_id: string;
  mode: string;
  allowed_apps: CanonicalAllowedApp[];
  allowed_endpoints: string[];
  issued_at_epoch_ms: number;
  valid_until_epoch_ms: number;
  revoked: boolean;
}

export function normalizeAndroidPackageName(packageName: string): string {
  return packageName.trim().toLowerCase();
}

export function normalizeAndroidCertSha256(certSha256: string): string {
  return certSha256.trim().replace(/[:\-\s]/g, '').toUpperCase();
}

/**
 * Constrói EXATAMENTE a mesma carga canônica verificada por
 * `com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier.canonicalPayload()` no Android.
 */
export function buildCanonicalVpnPolicyPayload(input: CanonicalVpnPolicyInput): string {
  const appsPart = [...input.allowed_apps]
    .sort((a, b) =>
      normalizeAndroidPackageName(a.package_name).localeCompare(
        normalizeAndroidPackageName(b.package_name),
      ),
    )
    .map((app) => {
      const pkg = normalizeAndroidPackageName(app.package_name);
      const cert = normalizeAndroidCertSha256(app.expected_cert_sha256);
      const eps = [...(app.diagnostic_endpoints ?? [])].sort().join(';');
      return `${pkg}:${cert}:${String(app.vpn_authorized)}:${String(app.is_primary_tv)}:${eps}`;
    })
    .join(',');

  const endpointsPart = [...input.allowed_endpoints].sort().join(',');

  return [
    input.policy_id.trim(),
    String(input.policy_version),
    input.device_id.trim(),
    input.tenant_id.trim(),
    input.mode.trim(),
    appsPart,
    endpointsPart,
    String(input.issued_at_epoch_ms),
    String(input.valid_until_epoch_ms),
    String(input.revoked),
  ].join('|');
}

export function signVpnPolicy(input: CanonicalVpnPolicyInput, secret: string): string {
  return hmacSha256Hex(secret, buildCanonicalVpnPolicyPayload(input)).toLowerCase();
}

export function signRemoteCommand(
  input: {
    id: string;
    tenant_id: string;
    device_id: string;
    command_type: string;
    payload_json: string;
    nonce: string;
    expires_at: string | Date;
  },
  secret: string,
): string {
  const expiresIso = toIsoStringSafe(input.expires_at);
  const canonical = [
    input.id,
    input.tenant_id,
    input.device_id,
    input.command_type,
    input.payload_json,
    input.nonce,
    expiresIso,
  ].join('|');
  return hmacSha256Hex(secret, canonical);
}
