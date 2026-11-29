import fs from 'node:fs';
import path from 'node:path';
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from './crypto.js';
import { CloudflareR2Client, type R2S3ClientConfig } from './r2-s3-client.js';

export interface SignedFilePayload {
  relPath: string;
  filename: string;
  mimeType: string;
  exp: number;
}

export interface PrivateFileStorageOptions {
  driver?: 'local' | 'r2';
  r2?: R2S3ClientConfig | null;
  r2RedirectDownloads?: boolean;
  localFallbackOnError?: boolean;
}

export interface SavedFileResult {
  storagePath: string;
  sha256: string;
  sizeBytes: number;
  safeFilename: string;
  backend: 'local' | 'r2';
}

export class PrivateFileStorage {
  public readonly driver: 'local' | 'r2';
  public readonly r2Bucket: string | null;
  public readonly r2PublicBaseUrl: string | null;
  private readonly baseDir: string;
  private readonly fileSecret: string;
  private publicBaseUrl: string;
  private readonly r2Client: CloudflareR2Client | null;
  private readonly r2RedirectDownloads: boolean;
  private readonly localFallbackOnError: boolean;

  constructor(
    baseDir: string,
    fileSecret: string,
    publicBaseUrl: string,
    options: PrivateFileStorageOptions = {},
  ) {
    this.baseDir = path.resolve(baseDir);
    this.fileSecret = fileSecret;
    this.publicBaseUrl = publicBaseUrl.replace(/\/+$/, '');
    this.r2RedirectDownloads = options.r2RedirectDownloads ?? true;
    this.localFallbackOnError = options.localFallbackOnError ?? false;

    if (options.driver === 'r2' && options.r2) {
      this.driver = 'r2';
      this.r2Client = new CloudflareR2Client(options.r2);
      this.r2Bucket = this.r2Client.bucket;
      this.r2PublicBaseUrl = this.r2Client.publicBaseUrl;
    } else {
      this.driver = 'local';
      this.r2Client = null;
      this.r2Bucket = null;
      this.r2PublicBaseUrl = null;
    }

    fs.mkdirSync(path.join(this.baseDir, 'apks'), { recursive: true });
    fs.mkdirSync(path.join(this.baseDir, 'assets'), { recursive: true });
  }

  public isR2Enabled(): boolean {
    return this.driver === 'r2' && this.r2Client !== null;
  }

  public setPublicBaseUrl(url: string): void {
    this.publicBaseUrl = url.replace(/\/+$/, '');
  }

  private buildObjectMetadata(
    bucket: 'apks' | 'assets',
    tenantSegment: string,
    originalFilename: string,
    content: Buffer,
  ): { relPath: string; sha256: string; sizeBytes: number; safeFilename: string } {
    const safeTenant = tenantSegment.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeFilename = path
      .basename(originalFilename)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120);
    const hash = sha256Hex(content);
    const relPath = path.posix.join(bucket, safeTenant, `${hash.slice(0, 16)}_${safeFilename}`);
    return {
      relPath,
      sha256: hash,
      sizeBytes: content.length,
      safeFilename,
    };
  }

  public saveFile(
    bucket: 'apks' | 'assets',
    tenantSegment: string,
    originalFilename: string,
    content: Buffer,
  ): SavedFileResult {
    const meta = this.buildObjectMetadata(bucket, tenantSegment, originalFilename, content);
    const absPath = this.resolveSafePath(meta.relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content);
    return {
      storagePath: meta.relPath,
      sha256: meta.sha256,
      sizeBytes: meta.sizeBytes,
      safeFilename: meta.safeFilename,
      backend: 'local',
    };
  }

  public async saveFileAsync(
    bucket: 'apks' | 'assets',
    tenantSegment: string,
    originalFilename: string,
    content: Buffer,
    mimeType = 'application/octet-stream',
  ): Promise<SavedFileResult> {
    if (!this.r2Client) {
      return this.saveFile(bucket, tenantSegment, originalFilename, content);
    }

    const meta = this.buildObjectMetadata(bucket, tenantSegment, originalFilename, content);
    const cacheControl =
      bucket === 'assets' ? 'public, max-age=31536000, immutable' : 'private, max-age=300';

    try {
      await this.r2Client.putObject(meta.relPath, content, mimeType, cacheControl);
      return {
        storagePath: meta.relPath,
        sha256: meta.sha256,
        sizeBytes: meta.sizeBytes,
        safeFilename: meta.safeFilename,
        backend: 'r2',
      };
    } catch (err) {
      if (!this.localFallbackOnError) {
        throw err;
      }
      return this.saveFile(bucket, tenantSegment, originalFilename, content);
    }
  }

  public resolveSafePath(relPath: string): string {
    const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const full = path.resolve(this.baseDir, normalized);
    if (!full.startsWith(this.baseDir)) {
      throw new Error('Caminho de arquivo fora do diretório privado permitido.');
    }
    return full;
  }

  public hasLocalFile(relPath: string): boolean {
    try {
      const absPath = this.resolveSafePath(relPath);
      return fs.existsSync(absPath);
    } catch {
      return false;
    }
  }

  public deleteLocalFile(relPath: string): boolean {
    try {
      const absPath = this.resolveSafePath(relPath);
      if (!fs.existsSync(absPath)) return false;
      fs.unlinkSync(absPath);
      return true;
    } catch {
      return false;
    }
  }

  public readFile(relPath: string): Buffer | null {
    const absPath = this.resolveSafePath(relPath);
    if (!fs.existsSync(absPath)) return null;
    return fs.readFileSync(absPath);
  }

  public async readFileAsync(relPath: string): Promise<Buffer | null> {
    if (this.r2Client) {
      const remoteBuf = await this.r2Client.getObject(relPath);
      if (remoteBuf) return remoteBuf;
    }
    return this.readFile(relPath);
  }

  /**
   * Resolve URL direta no Cloudflare R2 para descarregar 100% da banda fora da VPS:
   * - `assets/` (imagens White Label): usa `R2_PUBLIC_BASE_URL` (CDN pública) se configurada,
   *   ou URL pré-assinada SigV4 do R2.
   * - `apks/` (APKs privados): gera sempre URL pré-assinada SigV4 com TTL curto.
   * - Retorna `null` para arquivos legados presentes apenas no disco local (fallback transparente).
   */
  public resolveR2DownloadUrl(payload: SignedFilePayload): string | null {
    if (!this.r2Client || !this.r2RedirectDownloads) return null;
    if (this.hasLocalFile(payload.relPath)) return null;

    const remainingTtl = Math.max(60, payload.exp - Math.floor(Date.now() / 1000));
    const isSafeInlineImage =
      payload.relPath.startsWith('assets/') &&
      ['image/png', 'image/jpeg', 'image/webp'].includes(payload.mimeType.toLowerCase());

    if (isSafeInlineImage) {
      const publicUrl = this.r2Client.getPublicObjectUrl(payload.relPath);
      if (publicUrl) return publicUrl;
    }

    const disposition = `${isSafeInlineImage ? 'inline' : 'attachment'}; filename="${payload.filename}"`;
    return this.r2Client.createPresignedGetUrl(payload.relPath, remainingTtl, {
      contentDisposition: disposition,
      contentType: payload.mimeType,
    });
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
