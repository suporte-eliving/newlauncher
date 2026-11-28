import crypto from 'node:crypto';

export interface R2S3ClientConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  publicBaseUrl?: string | null;
  fetchImpl?: typeof fetch;
}

export interface R2PresignOptions {
  contentDisposition?: string;
  contentType?: string;
}

function sha256HexBuf(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256Buf(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeObjectKeyPath(bucket: string, key: string): string {
  const cleanBucket = bucket.replace(/^\/+|\/+$/g, '');
  const segments = key
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeRfc3986(seg));
  return `/${encodeRfc3986(cleanBucket)}/${segments.join('/')}`;
}

function formatAmzDates(date = new Date()): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

/**
 * Cliente nativo S3-compatível (AWS Signature Version 4) para Cloudflare R2,
 * sem dependências externas pesadas (usa apenas `node:crypto` + `fetch`).
 */
export class CloudflareR2Client {
  public readonly endpoint: string;
  public readonly bucket: string;
  public readonly region: string;
  public readonly publicBaseUrl: string | null;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: R2S3ClientConfig) {
    this.endpoint = cfg.endpoint.replace(/\/+$/, '');
    this.bucket = cfg.bucket.trim();
    this.accessKeyId = cfg.accessKeyId.trim();
    this.secretAccessKey = cfg.secretAccessKey.trim();
    this.region = (cfg.region ?? 'auto').trim() || 'auto';
    this.publicBaseUrl = cfg.publicBaseUrl ? cfg.publicBaseUrl.replace(/\/+$/, '') : null;
    this.fetchImpl = cfg.fetchImpl ?? globalThis.fetch.bind(globalThis);

    const parsed = new URL(this.endpoint);
    this.host = parsed.host;
  }

  private deriveSigningKey(dateStamp: string): Buffer {
    const kDate = hmacSha256Buf(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256Buf(kDate, this.region);
    const kService = hmacSha256Buf(kRegion, 's3');
    return hmacSha256Buf(kService, 'aws4_request');
  }

  private buildAuthHeaders(params: {
    method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
    canonicalUri: string;
    payloadHash: string;
    extraHeaders?: Record<string, string>;
    now?: Date;
  }): Record<string, string> {
    const { amzDate, dateStamp } = formatAmzDates(params.now);
    const baseHeaders: Record<string, string> = {
      host: this.host,
      'x-amz-content-sha256': params.payloadHash,
      'x-amz-date': amzDate,
    };
    if (params.extraHeaders) {
      for (const [k, v] of Object.entries(params.extraHeaders)) {
        if (v !== undefined && v !== null && v !== '') {
          baseHeaders[k.toLowerCase()] = String(v).trim();
        }
      }
    }

    const sortedKeys = Object.keys(baseHeaders).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${baseHeaders[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      params.method,
      params.canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      params.payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256HexBuf(canonicalRequest),
    ].join('\n');

    const signature = crypto
      .createHmac('sha256', this.deriveSigningKey(dateStamp))
      .update(stringToSign, 'utf8')
      .digest('hex');

    const authHeader = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(baseHeaders)) {
      if (k !== 'host') out[k] = v;
    }
    out.Authorization = authHeader;
    return out;
  }

  public getPublicObjectUrl(key: string): string | null {
    if (!this.publicBaseUrl) return null;
    const segments = key
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => encodeRfc3986(s));
    return `${this.publicBaseUrl}/${segments.join('/')}`;
  }

  public async putObject(
    key: string,
    content: Buffer,
    contentType = 'application/octet-stream',
    cacheControl?: string,
  ): Promise<void> {
    const canonicalUri = encodeObjectKeyPath(this.bucket, key);
    const payloadHash = sha256HexBuf(content);
    const extraHeaders: Record<string, string> = {
      'content-type': contentType,
      'content-length': String(content.length),
    };
    if (cacheControl) {
      extraHeaders['cache-control'] = cacheControl;
    }

    const headers = this.buildAuthHeaders({
      method: 'PUT',
      canonicalUri,
      payloadHash,
      extraHeaders,
    });

    const res = await this.fetchImpl(`${this.endpoint}${canonicalUri}`, {
      method: 'PUT',
      headers,
      body: new Uint8Array(content),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Falha ao enviar objeto '${key}' para Cloudflare R2 (HTTP ${res.status}): ${detail.slice(0, 300)}`,
      );
    }
  }

  public async getObject(key: string): Promise<Buffer | null> {
    const canonicalUri = encodeObjectKeyPath(this.bucket, key);
    const headers = this.buildAuthHeaders({
      method: 'GET',
      canonicalUri,
      payloadHash: 'UNSIGNED-PAYLOAD',
    });

    const res = await this.fetchImpl(`${this.endpoint}${canonicalUri}`, {
      method: 'GET',
      headers,
    });

    if (res.status === 404) return null;
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Falha ao ler objeto '${key}' do Cloudflare R2 (HTTP ${res.status}): ${detail.slice(0, 300)}`,
      );
    }

    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  }

  public async headObject(key: string): Promise<boolean> {
    const canonicalUri = encodeObjectKeyPath(this.bucket, key);
    const headers = this.buildAuthHeaders({
      method: 'HEAD',
      canonicalUri,
      payloadHash: 'UNSIGNED-PAYLOAD',
    });

    const res = await this.fetchImpl(`${this.endpoint}${canonicalUri}`, {
      method: 'HEAD',
      headers,
    });
    return res.ok;
  }

  public async deleteObject(key: string): Promise<void> {
    const canonicalUri = encodeObjectKeyPath(this.bucket, key);
    const headers = this.buildAuthHeaders({
      method: 'DELETE',
      canonicalUri,
      payloadHash: 'UNSIGNED-PAYLOAD',
    });

    const res = await this.fetchImpl(`${this.endpoint}${canonicalUri}`, {
      method: 'DELETE',
      headers,
    });

    if (!res.ok && res.status !== 404) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Falha ao remover objeto '${key}' do Cloudflare R2 (HTTP ${res.status}): ${detail.slice(0, 300)}`,
      );
    }
  }

  /**
   * Gera URL temporária pré-assinada (AWS SigV4 Query Auth) para download direto
   * do Cloudflare R2 pela TV Box ou navegador com 0 bytes de egress na VPS.
   */
  public createPresignedGetUrl(
    key: string,
    ttlSeconds = 900,
    options: R2PresignOptions = {},
    now = new Date(),
  ): string {
    const safeTtl = Math.max(60, Math.min(604_800, Math.floor(ttlSeconds)));
    const { amzDate, dateStamp } = formatAmzDates(now);
    const canonicalUri = encodeObjectKeyPath(this.bucket, key);
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;

    const queryParams: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.accessKeyId}/${credentialScope}`,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(safeTtl),
      'X-Amz-SignedHeaders': 'host',
    };
    if (options.contentDisposition) {
      queryParams['response-content-disposition'] = options.contentDisposition;
    }
    if (options.contentType) {
      queryParams['response-content-type'] = options.contentType;
    }

    const sortedQueryKeys = Object.keys(queryParams).sort();
    const canonicalQuery = sortedQueryKeys
      .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k]!)}`)
      .join('&');

    const canonicalRequest = [
      'GET',
      canonicalUri,
      canonicalQuery,
      `host:${this.host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256HexBuf(canonicalRequest),
    ].join('\n');

    const signature = crypto
      .createHmac('sha256', this.deriveSigningKey(dateStamp))
      .update(stringToSign, 'utf8')
      .digest('hex');

    return `${this.endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }
}
