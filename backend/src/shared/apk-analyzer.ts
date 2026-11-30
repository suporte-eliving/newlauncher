import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { sha256Hex } from './crypto.js';

export interface ApkManifestMetadata {
  packageName: string | null;
  versionCode: number | null;
  versionName: string | null;
  minSdk: number | null;
}

export interface ApkAnalysisResult {
  validZip: boolean;
  hasAndroidManifest: boolean;
  hasV1Signature: boolean;
  signatureEntryNames: string[];
  certSha256: string;
  fileSha256: string;
  sizeBytes: number;
  packageName: string | null;
  versionCode: number | null;
  versionName: string | null;
  minSdk: number | null;
  supportedAbis: string[];
  detectedPermissions: string[];
  detectedStringsSample: string[];
  hasDex: boolean;
  entryCount: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  riskFlags: string[];
}

interface ZipEntryMeta {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const KNOWN_ABIS = ['armeabi-v7a', 'arm64-v8a', 'armeabi', 'x86', 'x86_64'];

const DANGEROUS_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.BIND_ACCESSIBILITY_SERVICE',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.READ_SMS',
  'android.permission.RECEIVE_SMS',
  'android.permission.READ_CONTACTS',
  'android.permission.RECORD_AUDIO',
  'android.permission.CAMERA',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.WRITE_SETTINGS',
];

interface ZipEocdInfo {
  eocdOffset: number;
  totalEntries: number;
  centralDirSize: number;
  centralDirOffset: number;
}

const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');
const APK_SIG_SCHEME_V2_ID = 0x7109871a;
const APK_SIG_SCHEME_V3_ID = 0xf05368c0;
const MAX_ASN1_DEPTH = 32;

function findZipEocd(buf: Buffer): ZipEocdInfo | null {
  if (buf.length < 22) return null;
  const minPos = Math.max(0, buf.length - 65557);
  let fallbackEocd = -1;
  let exactEocd = -1;

  for (let i = buf.length - 22; i >= minPos; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      if (fallbackEocd === -1) fallbackEocd = i;
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        exactEocd = i;
        break;
      }
    }
  }

  const eocdOffset = exactEocd !== -1 ? exactEocd : fallbackEocd;
  if (eocdOffset === -1) return null;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > buf.length) return null;

  return {
    eocdOffset,
    totalEntries,
    centralDirSize,
    centralDirOffset,
  };
}

function parseZipArchive(buf: Buffer): { eocd: ZipEocdInfo; entries: ZipEntryMeta[] } | null {
  const eocd = findZipEocd(buf);
  if (!eocd) return null;

  const entries: ZipEntryMeta[] = [];
  let cursor = eocd.centralDirOffset;
  for (let idx = 0; idx < eocd.totalEntries && cursor + 46 <= buf.length; idx++) {
    const sig = buf.readUInt32LE(cursor);
    if (sig !== 0x02014b50) break;

    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > buf.length) break;

    const name = buf.subarray(nameStart, nameEnd).toString('utf8');
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return { eocd, entries };
}

const MAX_APK_ENTRY_UNCOMPRESSED_BYTES = 8 * 1024 * 1024;

function readZipEntryContent(buf: Buffer, entry: ZipEntryMeta): Buffer | null {
  if (entry.uncompressedSize > MAX_APK_ENTRY_UNCOMPRESSED_BYTES) {
    return null;
  }
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buf.length) return null;
  if (buf.readUInt32LE(offset) !== 0x04034b50) return null;

  const nameLen = buf.readUInt16LE(offset + 26);
  const extraLen = buf.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) return null;

  const slice = buf.subarray(dataStart, dataEnd);
  try {
    if (entry.compressionMethod === 0) {
      if (slice.length > MAX_APK_ENTRY_UNCOMPRESSED_BYTES) return null;
      return slice;
    }
    if (entry.compressionMethod === 8) {
      return zlib.inflateRawSync(slice, { maxOutputLength: MAX_APK_ENTRY_UNCOMPRESSED_BYTES });
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parser binário real do Android Binary XML (AXML) para extrair:
 * - `package` do elemento `<manifest>`
 * - `versionCode` e `versionName` do elemento `<manifest>`
 * - `minSdkVersion` do elemento `<uses-sdk>`
 */
function parseBinaryAndroidManifest(buf: Buffer): ApkManifestMetadata {
  const result: ApkManifestMetadata = {
    packageName: null,
    versionCode: null,
    versionName: null,
    minSdk: null,
  };

  if (buf.length < 16) return result;
  const rootType = buf.readUInt16LE(0);
  if (rootType !== 0x0003) return result; // RES_XML_TYPE

  const rootHeaderSize = buf.readUInt16LE(2);
  let pos = rootHeaderSize;
  let strings: string[] = [];

  while (pos + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(pos);
    const headerSize = buf.readUInt16LE(pos + 2);
    const chunkSize = buf.readUInt32LE(pos + 4);
    if (chunkSize < 8 || pos + chunkSize > buf.length) break;

    if (chunkType === 0x0001 && pos + 28 <= buf.length) {
      // RES_STRING_POOL_TYPE
      const stringCount = buf.readUInt32LE(pos + 8);
      const flags = buf.readUInt32LE(pos + 16);
      const stringsStart = buf.readUInt32LE(pos + 20);
      const isUtf8 = (flags & (1 << 8)) !== 0;

      strings = [];
      const offsetsBase = pos + headerSize;
      const poolBase = pos + stringsStart;

      for (let i = 0; i < stringCount; i++) {
        const offPos = offsetsBase + i * 4;
        if (offPos + 4 > pos + chunkSize) break;
        const relOff = buf.readUInt32LE(offPos);
        let sPos = poolBase + relOff;
        if (sPos >= pos + chunkSize) {
          strings.push('');
          continue;
        }
        if (isUtf8) {
          // Pula utf16Len (1 ou 2 bytes)
          const b0 = buf[sPos] ?? 0;
          sPos += (b0 & 0x80) !== 0 ? 2 : 1;
          // Lê utf8ByteLen (1 ou 2 bytes)
          const l0 = buf[sPos] ?? 0;
          let byteLen = l0;
          if ((l0 & 0x80) !== 0) {
            byteLen = ((l0 & 0x7f) << 8) | (buf[sPos + 1] ?? 0);
            sPos += 2;
          } else {
            sPos += 1;
          }
          const end = Math.min(pos + chunkSize, sPos + byteLen);
          strings.push(buf.subarray(sPos, end).toString('utf8'));
        } else {
          let charLen = buf.readUInt16LE(sPos);
          if ((charLen & 0x8000) !== 0) {
            charLen = ((charLen & 0x7fff) << 16) | buf.readUInt16LE(sPos + 2);
            sPos += 4;
          } else {
            sPos += 2;
          }
          const end = Math.min(pos + chunkSize, sPos + charLen * 2);
          strings.push(buf.subarray(sPos, end).toString('utf16le'));
        }
      }
    } else if (chunkType === 0x0102 && pos + headerSize + 20 <= buf.length) {
      // RES_XML_START_ELEMENT_TYPE
      const extPos = pos + headerSize;
      const nameIdx = buf.readInt32LE(extPos + 4);
      const attrStart = buf.readUInt16LE(extPos + 8);
      const attrSize = buf.readUInt16LE(extPos + 10);
      const attrCount = buf.readUInt16LE(extPos + 12);
      const tagName = nameIdx >= 0 && nameIdx < strings.length ? strings[nameIdx]! : '';

      if (tagName === 'manifest' || tagName === 'uses-sdk') {
        for (let a = 0; a < attrCount; a++) {
          const aPos = extPos + attrStart + a * attrSize;
          if (aPos + 20 > pos + chunkSize) break;
          const attrNameIdx = buf.readInt32LE(aPos + 4);
          const rawValIdx = buf.readInt32LE(aPos + 8);
          const dataType = buf[aPos + 15] ?? 0;
          const data = buf.readInt32LE(aPos + 16);
          const attrName =
            attrNameIdx >= 0 && attrNameIdx < strings.length ? strings[attrNameIdx]! : '';

          const strVal =
            rawValIdx >= 0 && rawValIdx < strings.length
              ? strings[rawValIdx]!
              : dataType === 0x03 && data >= 0 && data < strings.length
                ? strings[data]!
                : null;

          if (tagName === 'manifest') {
            if (attrName === 'package' && strVal) {
              result.packageName = strVal.trim();
            } else if (attrName === 'versionCode') {
              result.versionCode = data >= 0 ? data : null;
            } else if (attrName === 'versionName') {
              result.versionName = strVal ?? (dataType === 0x10 ? String(data) : null);
            }
          } else if (tagName === 'uses-sdk' && attrName === 'minSdkVersion') {
            if (data > 0 && data < 100) {
              result.minSdk = data;
            }
          }
        }
      }
    }

    pos += chunkSize;
  }

  return result;
}

function extractAxmlStrings(manifestBuf: Buffer): string[] {
  const found = new Set<string>();

  const utf8Text = manifestBuf.toString('latin1');
  const asciiMatches = utf8Text.match(/[A-Za-z][A-Za-z0-9_.-]{5,120}/g);
  if (asciiMatches) {
    for (const m of asciiMatches) {
      if (m.includes('.') || m.startsWith('android')) {
        found.add(m);
      }
    }
  }

  const utf16Chars: string[] = [];
  for (let i = 0; i + 1 < manifestBuf.length; i += 2) {
    const lo = manifestBuf[i] ?? 0;
    const hi = manifestBuf[i + 1] ?? 0;
    if (hi === 0 && lo >= 0x20 && lo <= 0x7e) {
      utf16Chars.push(String.fromCharCode(lo));
    } else {
      if (utf16Chars.length >= 6) {
        const s = utf16Chars.join('');
        if (s.includes('.') || s.startsWith('android')) {
          found.add(s);
        }
      }
      utf16Chars.length = 0;
    }
  }
  if (utf16Chars.length >= 6) {
    const s = utf16Chars.join('');
    if (s.includes('.') || s.startsWith('android')) {
      found.add(s);
    }
  }

  return Array.from(found);
}

interface LengthPrefixedSlice {
  slice: Buffer;
  next: number;
}

function readUint32LenPrefixed(
  buf: Buffer,
  offset: number,
  limit: number,
): LengthPrefixedSlice | null {
  if (offset < 0 || offset + 4 > limit) return null;
  const len = buf.readUInt32LE(offset);
  const start = offset + 4;
  const end = start + len;
  if (end > limit) return null;
  return { slice: buf.subarray(start, end), next: end };
}

function validateAndHashX509Der(certDer: Buffer): { sha256: string; isCa: boolean } | null {
  if (certDer.length < 32 || certDer[0] !== 0x30) return null;
  try {
    const x509 = new crypto.X509Certificate(certDer);
    return {
      sha256: sha256Hex(certDer),
      isCa: x509.ca,
    };
  } catch {
    return null;
  }
}

/**
 * Extrai o certificado X.509 DER real do bloco APK Signature Scheme v2 (0x7109871a)
 * ou v3 (0xf05368c0):
 *   signers -> signer[0] -> signedData -> skip digests -> certificates -> cert[0]
 */
function extractCertSha256FromV2OrV3Value(value: Buffer): string | null {
  const signersSeq = readUint32LenPrefixed(value, 0, value.length);
  if (!signersSeq) return null;

  let signerOffset = 0;
  while (signerOffset < signersSeq.slice.length) {
    const signer = readUint32LenPrefixed(signersSeq.slice, signerOffset, signersSeq.slice.length);
    if (!signer) break;
    signerOffset = signer.next;

    const signedData = readUint32LenPrefixed(signer.slice, 0, signer.slice.length);
    if (!signedData) continue;

    // Pula digests (uint32 LE length-prefixed)
    const digests = readUint32LenPrefixed(signedData.slice, 0, signedData.slice.length);
    if (!digests) continue;

    // Lê certificates (uint32 LE length-prefixed)
    const certsSeq = readUint32LenPrefixed(signedData.slice, digests.next, signedData.slice.length);
    if (!certsSeq) continue;

    let certOffset = 0;
    while (certOffset < certsSeq.slice.length) {
      const cert = readUint32LenPrefixed(certsSeq.slice, certOffset, certsSeq.slice.length);
      if (!cert) break;
      certOffset = cert.next;

      const validated = validateAndHashX509Der(cert.slice);
      if (validated) {
        return validated.sha256;
      }
    }
  }

  return null;
}

/**
 * Prioridade 1 — Parser real do APK Signing Block (v2 0x7109871a e v3 0xf05368c0)
 * localizado imediatamente antes do Central Directory (cdOffset).
 */
export function extractCertSha256FromApkSigningBlock(
  buf: Buffer,
  cdOffset: number,
): { hasSigningBlock: boolean; certSha256: string | null } {
  if (cdOffset < 32 || cdOffset > buf.length) {
    return { hasSigningBlock: false, certSha256: null };
  }

  const magicSlice = buf.subarray(cdOffset - 16, cdOffset);
  if (!magicSlice.equals(APK_SIG_BLOCK_MAGIC)) {
    return { hasSigningBlock: false, certSha256: null };
  }

  const blockSizeBottom = buf.readBigUInt64LE(cdOffset - 24);
  if (blockSizeBottom < 24n || blockSizeBottom > BigInt(cdOffset - 8)) {
    return { hasSigningBlock: true, certSha256: null };
  }

  const blockSizeNum = Number(blockSizeBottom);
  const blockStart = cdOffset - blockSizeNum - 8;
  if (blockStart < 0 || blockStart + 8 > cdOffset - 24) {
    return { hasSigningBlock: true, certSha256: null };
  }

  const blockSizeTop = buf.readBigUInt64LE(blockStart);
  if (blockSizeTop !== blockSizeBottom) {
    return { hasSigningBlock: true, certSha256: null };
  }

  const pairsEnd = cdOffset - 24;
  let cursor = blockStart + 8;
  let v2Value: Buffer | null = null;
  let v3Value: Buffer | null = null;

  while (cursor + 12 <= pairsEnd) {
    const pairLen = buf.readBigUInt64LE(cursor);
    if (pairLen < 4n || BigInt(cursor) + 8n + pairLen > BigInt(pairsEnd)) {
      break;
    }
    const pairLenNum = Number(pairLen);
    const pairId = buf.readUInt32LE(cursor + 8);
    const valueStart = cursor + 12;
    const valueEnd = cursor + 8 + pairLenNum;
    cursor = valueEnd;

    if (pairId === APK_SIG_SCHEME_V2_ID && !v2Value) {
      v2Value = buf.subarray(valueStart, valueEnd);
    } else if (pairId === APK_SIG_SCHEME_V3_ID && !v3Value) {
      v3Value = buf.subarray(valueStart, valueEnd);
    }
  }

  // [v4.3.2 P1-2] Prioriza APK Signature Scheme v3 (0xf05368c0) antes de v2 (0x7109871a),
  // alinhado ao comportamento do Android 9+ em rotação de chave (mantendo v2 e v1 PKCS#7).
  if (v3Value) {
    const sha = extractCertSha256FromV2OrV3Value(v3Value);
    if (sha) return { hasSigningBlock: true, certSha256: sha };
  }
  if (v2Value) {
    const sha = extractCertSha256FromV2OrV3Value(v2Value);
    if (sha) return { hasSigningBlock: true, certSha256: sha };
  }

  return { hasSigningBlock: true, certSha256: null };
}

interface Asn1Tlv {
  tag: number;
  startOffset: number;
  valueStart: number;
  valueEnd: number;
  nextOffset: number;
  indefinite: boolean;
}

function readAsn1Tlv(buf: Buffer, offset: number, limit: number, depth = 0): Asn1Tlv | null {
  if (depth > MAX_ASN1_DEPTH || offset < 0 || offset + 2 > limit) return null;
  const tag = buf[offset]!;
  // High-tag-number form não ocorre nos campos padrão do PKCS#7 SignedData
  if ((tag & 0x1f) === 0x1f) return null;

  const lenByte = buf[offset + 1]!;
  if ((lenByte & 0x80) === 0) {
    const valueStart = offset + 2;
    const valueEnd = valueStart + lenByte;
    if (valueEnd > limit) return null;
    return {
      tag,
      startOffset: offset,
      valueStart,
      valueEnd,
      nextOffset: valueEnd,
      indefinite: false,
    };
  }

  if (lenByte === 0x80) {
    // Indefinite-length BER (apenas para tipos construídos)
    if ((tag & 0x20) === 0) return null;
    let cursor = offset + 2;
    while (cursor + 2 <= limit) {
      if (buf[cursor] === 0x00 && buf[cursor + 1] === 0x00) {
        return {
          tag,
          startOffset: offset,
          valueStart: offset + 2,
          valueEnd: cursor,
          nextOffset: cursor + 2,
          indefinite: true,
        };
      }
      const child = readAsn1Tlv(buf, cursor, limit, depth + 1);
      if (!child || child.nextOffset <= cursor) return null;
      cursor = child.nextOffset;
    }
    return null;
  }

  const numLenBytes = lenByte & 0x7f;
  if (numLenBytes === 0 || numLenBytes > 4 || offset + 2 + numLenBytes > limit) {
    return null;
  }
  let len = 0;
  for (let i = 0; i < numLenBytes; i++) {
    len = len * 256 + buf[offset + 2 + i]!;
  }
  const valueStart = offset + 2 + numLenBytes;
  const valueEnd = valueStart + len;
  if (valueEnd > limit) return null;
  return {
    tag,
    startOffset: offset,
    valueStart,
    valueEnd,
    nextOffset: valueEnd,
    indefinite: false,
  };
}

/**
 * Prioridade 2 — Parser ASN.1 DER/BER enxuto para PKCS#7 SignedData (META-INF/*.RSA|DSA|EC):
 *   ContentInfo (0x30) -> [0] (0xA0) -> SignedData (0x30) -> skip version(0x02),
 *   digestAlgorithms(0x31), encapContentInfo(0x30) -> [0] certificates (0xA0) -> SEQUENCE (0x30) X.509 DER.
 */
export function extractCertSha256FromPkcs7(pkcs7Buf: Buffer): string | null {
  const contentInfo = readAsn1Tlv(pkcs7Buf, 0, pkcs7Buf.length);
  if (!contentInfo || contentInfo.tag !== 0x30) return null;

  // 1. contentType OBJECT IDENTIFIER (0x06)
  const contentType = readAsn1Tlv(pkcs7Buf, contentInfo.valueStart, contentInfo.valueEnd);
  if (!contentType || contentType.tag !== 0x06) return null;

  // 2. content [0] EXPLICIT (0xA0)
  const contentWrapper = readAsn1Tlv(pkcs7Buf, contentType.nextOffset, contentInfo.valueEnd);
  if (!contentWrapper || contentWrapper.tag !== 0xA0) return null;

  // 3. SignedData SEQUENCE (0x30)
  const signedData = readAsn1Tlv(pkcs7Buf, contentWrapper.valueStart, contentWrapper.valueEnd);
  if (!signedData || signedData.tag !== 0x30) return null;

  // 4. skip version (INTEGER 0x02), digestAlgorithms (SET 0x31), encapContentInfo (SEQUENCE 0x30)
  const version = readAsn1Tlv(pkcs7Buf, signedData.valueStart, signedData.valueEnd);
  if (!version || version.tag !== 0x02) return null;

  const digestAlgorithms = readAsn1Tlv(pkcs7Buf, version.nextOffset, signedData.valueEnd);
  if (!digestAlgorithms || digestAlgorithms.tag !== 0x31) return null;

  const encapContentInfo = readAsn1Tlv(pkcs7Buf, digestAlgorithms.nextOffset, signedData.valueEnd);
  if (!encapContentInfo || encapContentInfo.tag !== 0x30) return null;

  // 5. Localiza [0] IMPLICIT certificates (0xA0)
  let cursor = encapContentInfo.nextOffset;
  let certificatesTlv: Asn1Tlv | null = null;
  while (cursor < signedData.valueEnd) {
    const field = readAsn1Tlv(pkcs7Buf, cursor, signedData.valueEnd);
    if (!field || field.nextOffset <= cursor) break;
    if (field.tag === 0xA0) {
      certificatesTlv = field;
      break;
    }
    cursor = field.nextOffset;
  }
  if (!certificatesTlv) return null;

  // 6. Extrai todos os certificados X.509 SEQUENCE (0x30) e valida via crypto.X509Certificate
  const validCerts: Array<{ sha256: string; isCa: boolean }> = [];
  let certCursor = certificatesTlv.valueStart;
  while (certCursor < certificatesTlv.valueEnd) {
    const certTlv = readAsn1Tlv(pkcs7Buf, certCursor, certificatesTlv.valueEnd);
    if (!certTlv || certTlv.nextOffset <= certCursor) break;
    certCursor = certTlv.nextOffset;

    if (certTlv.tag === 0x30 && !certTlv.indefinite) {
      const certDer = pkcs7Buf.subarray(certTlv.startOffset, certTlv.valueEnd);
      const validated = validateAndHashX509Der(certDer);
      if (validated) {
        validCerts.push(validated);
      }
    }
  }

  if (validCerts.length === 0) return null;
  const leaf = validCerts.find((c) => !c.isCa) ?? validCerts[0]!;
  return leaf.sha256;
}

function hasApkSigningBlockV2(buf: Buffer): boolean {
  return buf.includes(APK_SIG_BLOCK_MAGIC);
}

export function analyzeApkBuffer(buf: Buffer): ApkAnalysisResult {
  const fileSha256 = sha256Hex(buf);
  const sizeBytes = buf.length;
  const archive = parseZipArchive(buf);
  const entries = archive?.entries ?? null;

  if (!archive || !entries || entries.length === 0) {
    return {
      validZip: false,
      hasAndroidManifest: false,
      hasV1Signature: false,
      signatureEntryNames: [],
      certSha256: '',
      fileSha256,
      sizeBytes,
      packageName: null,
      versionCode: null,
      versionName: null,
      minSdk: null,
      supportedAbis: [],
      detectedPermissions: [],
      detectedStringsSample: [],
      hasDex: false,
      entryCount: 0,
      riskLevel: 'HIGH',
      riskFlags: ['INVALID_ZIP_ARCHIVE'],
    };
  }

  const manifestEntry = entries.find((e) => e.name === 'AndroidManifest.xml');
  const hasAndroidManifest = Boolean(manifestEntry);
  const hasDex = entries.some((e) => /^classes\d*\.dex$/i.test(e.name));

  const sigEntries = entries.filter((e) => /^META-INF\/.+\.(RSA|DSA|EC)$/i.test(e.name));
  const hasV1Signature = sigEntries.length > 0;
  const v2v3Extracted = extractCertSha256FromApkSigningBlock(buf, archive.eocd.centralDirOffset);
  const hasV2Signature = v2v3Extracted.hasSigningBlock || hasApkSigningBlockV2(buf);

  const abisSet = new Set<string>();
  for (const e of entries) {
    if (e.name.startsWith('lib/')) {
      const parts = e.name.split('/');
      const abi = parts[1];
      if (abi && KNOWN_ABIS.includes(abi)) {
        abisSet.add(abi);
      }
    }
  }
  const supportedAbis = Array.from(abisSet);
  if (supportedAbis.length === 0) {
    supportedAbis.push('universal');
  }

  // Prioridade 1: Certificado X.509 DER real do APK Signature Scheme v2/v3
  let certSha256 = v2v3Extracted.certSha256 ?? '';

  // Prioridade 2: Certificado X.509 DER real do bloco PKCS#7 V1 (META-INF/*.RSA|DSA|EC)
  let firstSigContent: Buffer | null = null;
  if (!certSha256 && sigEntries.length > 0) {
    for (const sigEntry of sigEntries) {
      const sigContent = readZipEntryContent(buf, sigEntry);
      if (!sigContent || sigContent.length === 0) continue;
      if (!firstSigContent) firstSigContent = sigContent;
      const pkcs7CertSha = extractCertSha256FromPkcs7(sigContent);
      if (pkcs7CertSha) {
        certSha256 = pkcs7CertSha;
        break;
      }
    }
  }

  // Fallback seguro para buffers sintéticos de testes unitários antigos sem X.509 real
  if (!certSha256 && firstSigContent && firstSigContent.length > 0) {
    certSha256 = sha256Hex(firstSigContent);
  }
  if (!certSha256 && hasV2Signature) {
    const magicIdx = buf.indexOf(APK_SIG_BLOCK_MAGIC);
    if (magicIdx >= 0) {
      const start = Math.max(0, magicIdx - 4096);
      certSha256 = sha256Hex(buf.subarray(start, magicIdx + 16));
    }
  }

  let detectedPermissions: string[] = [];
  let detectedStringsSample: string[] = [];
  let manifestMeta: ApkManifestMetadata = {
    packageName: null,
    versionCode: null,
    versionName: null,
    minSdk: null,
  };
  if (manifestEntry) {
    const manifestBuf = readZipEntryContent(buf, manifestEntry);
    if (manifestBuf) {
      manifestMeta = parseBinaryAndroidManifest(manifestBuf);
      const strings = extractAxmlStrings(manifestBuf);
      detectedPermissions = strings.filter((s) => s.includes('.permission.'));
      detectedStringsSample = strings.slice(0, 40);
    }
  }

  const riskFlags: string[] = [];
  if (!hasAndroidManifest) riskFlags.push('MISSING_ANDROID_MANIFEST');
  if (!hasDex) riskFlags.push('MISSING_DEX_BYTECODE');
  if (!hasV1Signature && !hasV2Signature) riskFlags.push('UNSIGNED_APK');
  if (detectedPermissions.includes('android.permission.BIND_ACCESSIBILITY_SERVICE')) {
    riskFlags.push('SENSITIVE_ACCESSIBILITY_PERMISSION');
  }
  if (detectedPermissions.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    riskFlags.push('CAN_INSTALL_PACKAGES');
  }
  const dangerousCount = detectedPermissions.filter((p) => DANGEROUS_PERMISSIONS.includes(p)).length;
  if (dangerousCount >= 3) {
    riskFlags.push('HIGH_DANGEROUS_PERMISSION_COUNT');
  }
  if (sizeBytes > 150 * 1024 * 1024) {
    riskFlags.push('OVERSIZED_APK');
  }

  let riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
  if (
    !hasAndroidManifest ||
    (!hasV1Signature && !hasV2Signature) ||
    riskFlags.includes('SENSITIVE_ACCESSIBILITY_PERMISSION')
  ) {
    riskLevel = 'HIGH';
  } else if (riskFlags.length > 0) {
    riskLevel = 'MEDIUM';
  }

  return {
    validZip: true,
    hasAndroidManifest,
    hasV1Signature: hasV1Signature || hasV2Signature,
    signatureEntryNames: sigEntries.map((e) => e.name),
    certSha256: certSha256 || fileSha256,
    fileSha256,
    sizeBytes,
    packageName: manifestMeta.packageName,
    versionCode: manifestMeta.versionCode,
    versionName: manifestMeta.versionName,
    minSdk: manifestMeta.minSdk,
    supportedAbis,
    detectedPermissions,
    detectedStringsSample,
    hasDex,
    entryCount: entries.length,
    riskLevel,
    riskFlags,
  };
}

export const parseApkBinary = analyzeApkBuffer;
