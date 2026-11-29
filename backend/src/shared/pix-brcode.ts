// =============================================================================
// NewLauncher v3.0 — Gerador Oficial de PIX EMVCo / Banco Central do Brasil
// Padrão BR Code Estático/Dinâmico com CRC16-CCITT (polinômio 0x1021, init 0xFFFF)
// =============================================================================

export interface PixBrCodeInput {
  pixKey: string;
  merchantName: string;
  merchantCity?: string;
  amountBrl?: number | null;
  txid?: string | null;
  description?: string | null;
}

const FAKE_WHATSAPP_DIGITS = new Set([
  '5511999990000',
  '11999990000',
  '999990000',
  '00000000',
  '000000000',
  '0000000000',
  '00000000000',
  '5500000000000',
]);

const FAKE_PIX_KEY_LITERALS = new Set([
  'NEWLAUNCHER',
  'NEWLAUNCHER MASTER',
  'NEWLAUNCHER OFICIAL',
  'MANUAL',
  'WEBHOOK',
  'WEBHOOK_BANK',
  'EXEMPLO',
  'TESTE',
  'SUA_CHAVE_PIX',
  'CHAVE_PIX',
  'PLACEHOLDER',
  'NONE',
  'NULL',
  'UNDEFINED',
]);

/**
 * Valida se um número de WhatsApp é real e foi efetivamente preenchido pelo revendedor.
 * Rejeita vazio, e-mails, textos e placeholders de exemplo como +5511999990000 / (11) 99999-0000.
 */
export function isRealWhatsapp(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // E-mails ou strings com letras não são números de WhatsApp válidos
  if (/[a-zA-Z@]/.test(trimmed)) return false;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return false;
  if (FAKE_WHATSAPP_DIGITS.has(digits)) return false;
  if (/^(\d)\1{7,}$/.test(digits)) return false;

  // Normaliza removendo DDI 55 quando presente para capturar variações de placeholder
  const localDigits = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
  if (FAKE_WHATSAPP_DIGITS.has(localDigits)) return false;
  if (/^(\d)\1{7,}$/.test(localDigits)) return false;

  return true;
}

export function normalizeRealWhatsapp(raw: unknown): string | null {
  if (!isRealWhatsapp(raw)) return null;
  return String(raw).trim();
}

export function pickRealWhatsapp(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    const normalized = normalizeRealWhatsapp(candidate);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * Valida se uma Chave PIX é real e configurada (rejeita vazio, placeholders literais como
 * 'NEWLAUNCHER' e telefones falsos como '+5511999990000' / '(11) 99999-0000').
 */
export function isRealPixKey(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 5) return false;

  const upper = trimmed.toUpperCase();
  if (FAKE_PIX_KEY_LITERALS.has(upper)) return false;

  // Se não contém letras nem '@', trata como telefone/CPF/CNPJ numérico e bloqueia placeholders
  if (!/[a-zA-Z@]/.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 8) return false;
    if (FAKE_WHATSAPP_DIGITS.has(digits)) return false;
    if (/^(\d)\1{7,}$/.test(digits)) return false;
    const localDigits = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
    if (FAKE_WHATSAPP_DIGITS.has(localDigits)) return false;
    if (/^(\d)\1{7,}$/.test(localDigits)) return false;
  }

  return true;
}

export function normalizeRealPixKey(raw: unknown): string | null {
  if (!isRealPixKey(raw)) return null;
  return String(raw).trim();
}

/**
 * Detecta conteúdos de QR Code falsos/placeholder (ex.: wa.me/5511999990000 ou BR Code com chave NEWLAUNCHER/+5511999990000).
 */
export function isFakeQrContent(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();

  if (
    lower.includes('wa.me/5511999990000') ||
    lower.includes('wa.me/11999990000') ||
    lower.includes('phone=5511999990000') ||
    lower.includes('phone=11999990000')
  ) {
    return true;
  }

  const upper = trimmed.toUpperCase();
  if (
    upper.includes('BR.GOV.BCB.PIX') &&
    (upper.includes('0111NEWLAUNCHER') ||
      upper.includes('0114+5511999990000') ||
      upper.includes('01135511999990000') ||
      upper.includes('011111999990000'))
  ) {
    return true;
  }

  return false;
}

function stripAccentsAndClean(input: string, maxLen: number, fallback: string): string {
  const clean = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .\-_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return clean || fallback;
}

function sanitizeTxid(txid: string | null | undefined): string {
  if (!txid) return '***';
  const clean = txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25);
  return clean || '***';
}

function emvField(id: string, value: string): string {
  const byteLen = Buffer.byteLength(value, 'utf8');
  if (byteLen > 99) {
    throw new Error(`Campo EMV ${id} excede 99 bytes (${byteLen}).`);
  }
  return `${id}${String(byteLen).padStart(2, '0')}${value}`;
}

/**
 * Calcula CRC16-CCITT-FALSE (polinômio 0x1021, valor inicial 0xFFFF)
 * exigido pelo Manual de Padrões para Iniciação do PIX (BCB / EMVCo).
 */
export function computeCrc16Ccitt(payload: string): string {
  const bytes = Buffer.from(payload, 'utf8');
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function verifyPixBrCodeCrc(brcode: string): boolean {
  if (brcode.length < 12) return false;
  const idx = brcode.lastIndexOf('6304');
  if (idx === -1 || idx + 8 !== brcode.length) return false;
  const body = brcode.slice(0, idx + 4);
  const providedCrc = brcode.slice(idx + 4).toUpperCase();
  return computeCrc16Ccitt(body) === providedCrc;
}

export function generatePixBrCode(input: PixBrCodeInput): string {
  const key = input.pixKey.trim();
  if (!isRealPixKey(key)) {
    throw new Error('Chave PIX real obrigatória para gerar BR Code.');
  }

  const merchantName = stripAccentsAndClean(input.merchantName || 'NEWLAUNCHER', 25, 'NEWLAUNCHER');
  const merchantCity = stripAccentsAndClean(input.merchantCity || 'SAO PAULO', 15, 'SAO PAULO');
  const txid = sanitizeTxid(input.txid);

  // 26 - Merchant Account Information (GUI BCB + Chave PIX + descrição opcional)
  let mai = emvField('00', 'BR.GOV.BCB.PIX') + emvField('01', key);
  if (input.description && input.description.trim()) {
    const maxDesc = Math.max(0, 99 - Buffer.byteLength(mai, 'utf8') - 4);
    if (maxDesc >= 4) {
      const desc = stripAccentsAndClean(input.description, maxDesc, '');
      if (desc) mai += emvField('02', desc);
    }
  }

  let payload = '';
  payload += emvField('00', '01'); // Payload Format Indicator
  payload += emvField('26', mai); // Merchant Account Information (PIX)
  payload += emvField('52', '0000'); // Merchant Category Code
  payload += emvField('53', '986'); // Transaction Currency (BRL = 986)

  if (typeof input.amountBrl === 'number' && Number.isFinite(input.amountBrl) && input.amountBrl > 0) {
    payload += emvField('54', input.amountBrl.toFixed(2)); // Transaction Amount
  }

  payload += emvField('58', 'BR'); // Country Code
  payload += emvField('59', merchantName); // Merchant Name
  payload += emvField('60', merchantCity); // Merchant City
  payload += emvField('62', emvField('05', txid)); // Additional Data Field (Reference Label / txid)
  payload += '6304'; // CRC16 header

  const crc = computeCrc16Ccitt(payload);
  return `${payload}${crc}`;
}
