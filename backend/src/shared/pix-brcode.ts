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
  if (!key) {
    throw new Error('Chave PIX obrigatória para gerar BR Code.');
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
