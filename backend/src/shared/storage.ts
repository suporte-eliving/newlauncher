import fs from 'node:fs';
import path from 'node:path';
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from './crypto.js';

export interface SignedFilePayload {
  relPath: string;
  filename: string;
  mimeType: string;
  exp: number;
}

export class PrivateFileStorage {
  private readonly baseDir: string;
  private readonly fileSecret: string;
  private publicBaseUrl: string;

  constructor(baseDir: string, fileSecret: string, publicBaseUrl: string) {
    this.baseDir = path.resolve(baseDir);
    this.fileSecret = fileSecret;
    this.publicBaseUrl = publicBaseUrl.replace(/\/+$/, '');
    fs.mkdirSync(path.join(this.baseDir, 'apks'), { recursive: true });
    fs.mkdirSync(path.join(this.baseDir, 'assets'), { recursive: true });
  }

  public setPublicBaseUrl(url: string): void {
    this.publicBaseUrl = url.replace(/\/+$/, '');
  }

  public saveFile(
    bucket: 'apks' | 'assets',
    tenantSegment: string,
    originalFilename: string,
    content: Buffer,
  ): { storagePath: string; sha256: string; sizeBytes: number; safeFilename: string } {
    const safeTenant = tenantSegment.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeFilename = path
      .basename(originalFilename)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120);
    const hash = sha256Hex(content);
    const relPath = path.posix.join(bucket, safeTenant, `${hash.slice(0, 16)}_${safeFilename}`);
    const absPath = this.resolveSafePath(relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content);
    return {
      storagePath: relPath,
      sha256: hash,
      sizeBytes: content.length,
      safeFilename,
    };
  }

  public resolveSafePath(relPath: string): string {
    const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const full = path.resolve(this.baseDir, normalized);
    if (!full.startsWith(this.baseDir)) {
      throw new Error('Caminho de arquivo fora do diretório privado permitido.');
    }
    return full;
  }

  public readFile(relPath: string): Buffer | null {
    const absPath = this.resolveSafePath(relPath);
    if (!fs.existsSync(absPath)) return null;
    return fs.readFileSync(absPath);
  }

  public createSignedToken(
    relPath: string,
    filename: string,
    mimeType: string,
    ttlSeconds = 900,
  ): { token: string; url: string; expiresAt: string } {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload: SignedFilePayload = { relPath, filename, mimeType, exp };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = hmacSha256Hex(this.fileSecret, encoded);
    const token = `${encoded}.${sig}`;
    return {
      token,
      url: `${this.publicBaseUrl}/api/v1/files/${token}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  public verifySignedToken(token: string): SignedFilePayload | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;
    const expectedSig = hmacSha256Hex(this.fileSecret, encoded);
    if (!timingSafeEqualHex(sig, expectedSig)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedFilePayload;
      if (typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
}
