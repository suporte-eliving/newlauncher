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

function parseZipEntries(buf: Buffer): ZipEntryMeta[] | null {
  const minPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > buf.length) return null;

  const entries: ZipEntryMeta[] = [];
  let cursor = centralDirOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= buf.length; idx++) {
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

  return entries;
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

function hasApkSigningBlockV2(buf: Buffer): boolean {
  return buf.includes(Buffer.from('APK Sig Block 42', 'ascii'));
}

export function analyzeApkBuffer(buf: Buffer): ApkAnalysisResult {
  const fileSha256 = sha256Hex(buf);
  const sizeBytes = buf.length;
  const entries = parseZipEntries(buf);

  if (!entries || entries.length === 0) {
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
  const hasV2Signature = hasApkSigningBlockV2(buf);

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

  let certSha256 = '';
  if (sigEntries[0]) {
    const sigContent = readZipEntryContent(buf, sigEntries[0]);
    if (sigContent && sigContent.length > 0) {
      certSha256 = sha256Hex(sigContent);
    }
  }
  if (!certSha256 && hasV2Signature) {
    const magicIdx = buf.indexOf(Buffer.from('APK Sig Block 42', 'ascii'));
    const start = Math.max(0, magicIdx - 4096);
    certSha256 = sha256Hex(buf.subarray(start, magicIdx + 16));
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
