#!/usr/bin/env node
/**
 * Helper zero-dependências (Node 22/26 + node:crypto + fetch) para enviar backups
 * do PostgreSQL 16 (ou APKs de release) diretamente ao Cloudflare R2 via AWS SigV4.
 *
 * Uso:
 *   node infra/backup/r2-upload.mjs <arquivo-local> <chave-destino-no-bucket>
 *
 * Variáveis de ambiente obrigatórias:
 *   R2_ENDPOINT (ou R2_ACCOUNT_ID)
 *   R2_ACCESS_KEY_ID
 *   R2_SECRET_ACCESS_KEY
 *   R2_BACKUP_BUCKET_NAME (ou R2_BUCKET_NAME)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const [, , localFile, objectKey] = process.argv;
if (!localFile || !objectKey) {
  console.error('Uso: node r2-upload.mjs <arquivo-local> <chave-no-bucket>');
  process.exit(2);
}

const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
const endpoint = (
  process.env.R2_ENDPOINT ||
  (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
).replace(/\/+$/, '');
const bucket = (process.env.R2_BACKUP_BUCKET_NAME || process.env.R2_BUCKET_NAME || '').trim();
const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
const region = (process.env.R2_REGION || 'auto').trim() || 'auto';

if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
  console.error(
    'Variáveis R2 ausentes: defina R2_ACCOUNT_ID/R2_ENDPOINT, R2_BACKUP_BUCKET_NAME, R2_ACCESS_KEY_ID e R2_SECRET_ACCESS_KEY.',
  );
  process.exit(2);
}

const content = fs.readFileSync(localFile);
const payloadHash = crypto.createHash('sha256').update(content).digest('hex');

function encodeRfc3986(v) {
  return encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

const nowIso = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
const dateStamp = nowIso.slice(0, 8);
const parsed = new URL(endpoint);
const canonicalUri = `/${encodeRfc3986(bucket)}/${objectKey
  .replace(/^\/+/, '')
  .split('/')
  .filter(Boolean)
  .map(encodeRfc3986)
  .join('/')}`;

const contentType = localFile.endsWith('.sha256')
  ? 'text/plain; charset=utf-8'
  : localFile.endsWith('.apk')
    ? 'application/vnd.android.package-archive'
    : 'application/octet-stream';

const headersMap = {
  'content-length': String(content.length),
  'content-type': contentType,
  host: parsed.host,
  'x-amz-content-sha256': payloadHash,
  'x-amz-date': nowIso,
};

const sortedKeys = Object.keys(headersMap).sort();
const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join('');
const signedHeaders = sortedKeys.join(';');
const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
const scope = `${dateStamp}/${region}/s3/aws4_request`;
const stringToSign = [
  'AWS4-HMAC-SHA256',
  nowIso,
  scope,
  crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
].join('\n');

const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
const kRegion = hmac(kDate, region);
const kService = hmac(kRegion, 's3');
const kSigning = hmac(kService, 'aws4_request');
const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

const reqHeaders = {
  'content-length': headersMap['content-length'],
  'content-type': headersMap['content-type'],
  'x-amz-content-sha256': payloadHash,
  'x-amz-date': nowIso,
  Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
};

const res = await fetch(`${endpoint}${canonicalUri}`, {
  method: 'PUT',
  headers: reqHeaders,
  body: new Uint8Array(content),
});

if (!res.ok) {
  const errText = await res.text().catch(() => '');
  console.error(`Falha no upload R2 (${bucket}/${objectKey}) HTTP ${res.status}: ${errText.slice(0, 300)}`);
  process.exit(1);
}

console.log(`OK R2 s3://${bucket}/${objectKey} (${content.length} bytes)`);
