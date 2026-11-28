import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createNewLauncherApp } from '../src/app.js';
import { CloudflareR2Client } from '../src/shared/r2-s3-client.js';

function createMinimalValidZipApk(): Buffer {
  // ZIP válido mínimo contendo AndroidManifest.xml + classes.dex
  const entries = [
    { name: 'AndroidManifest.xml', data: Buffer.from('manifest-v4-r2-test', 'utf8') },
    { name: 'classes.dex', data: Buffer.from('dex\n035\0test', 'utf8') },
  ];
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(e.data.length, 18);
    localHeader.writeUInt32LE(e.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, e.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(e.data.length, 20);
    centralHeader.writeUInt32LE(e.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + e.data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

test('CloudflareR2Client: assina requisições SigV4 (PUT/GET/DELETE) e gera URL pré-assinada válida', async () => {
  const store = new Map<string, { body: Buffer; contentType: string; auth: string }>();

  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const auth = headers.Authorization ?? headers.authorization ?? '';

    assert.match(auth, /^AWS4-HMAC-SHA256 Credential=ak_test_01\/\d{8}\/auto\/s3\/aws4_request/);

    if (method === 'PUT') {
      const bodyBytes = init?.body ? Buffer.from(init.body as Uint8Array) : Buffer.alloc(0);
      store.set(url.pathname, {
        body: bodyBytes,
        contentType: headers['content-type'] ?? 'application/octet-stream',
        auth,
      });
      return new Response(null, { status: 200 });
    }
    if (method === 'GET') {
      const item = store.get(url.pathname);
      if (!item) return new Response('Not Found', { status: 404 });
      return new Response(new Uint8Array(item.body), {
        status: 200,
        headers: { 'content-type': item.contentType },
      });
    }
    if (method === 'DELETE') {
      store.delete(url.pathname);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  };

  const client = new CloudflareR2Client({
    endpoint: 'https://b56f53c3c31a48b5380991f84f9b202f.r2.cloudflarestorage.com',
    bucket: 'newlauncher-media',
    accessKeyId: 'ak_test_01',
    secretAccessKey: 'sk_test_secret_01',
    publicBaseUrl: 'https://media.nossacidade.site',
    fetchImpl: mockFetch,
  });

  const payload = Buffer.from('conteudo-png-simulado', 'utf8');
  await client.putObject('assets/tenant-1/logo.png', payload, 'image/png', 'public, max-age=31536000');

  const fetched = await client.getObject('assets/tenant-1/logo.png');
  assert.ok(fetched);
  assert.equal(fetched.toString('utf8'), 'conteudo-png-simulado');

  assert.equal(
    client.getPublicObjectUrl('assets/tenant-1/logo.png'),
    'https://media.nossacidade.site/assets/tenant-1/logo.png',
  );

  const presigned = client.createPresignedGetUrl('apks/tenant-1/app.apk', 600, {
    contentDisposition: 'attachment; filename="app.apk"',
    contentType: 'application/vnd.android.package-archive',
  });
  const parsedPresigned = new URL(presigned);
  assert.equal(parsedPresigned.pathname, '/newlauncher-media/apks/tenant-1/app.apk');
  assert.equal(parsedPresigned.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(parsedPresigned.searchParams.get('X-Amz-Expires'), '600');
  assert.match(parsedPresigned.searchParams.get('X-Amz-Signature') ?? '', /^[a-f0-9]{64}$/);

  await client.deleteObject('assets/tenant-1/logo.png');
  assert.equal(await client.getObject('assets/tenant-1/logo.png'), null);
});

test('Integração R2 no Backend: envia logos e APKs para R2, redireciona /api/v1/files/:token (CDN e Presigned) e mantém fallback local', async () => {
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-r2-test-'));
  const uploadedObjects = new Map<string, { contentType: string; size: number; cacheControl?: string }>();

  const mockR2Fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (method === 'PUT') {
      const buf = init?.body ? Buffer.from(init.body as Uint8Array) : Buffer.alloc(0);
      uploadedObjects.set(url.pathname, {
        contentType: headers['content-type'] ?? '',
        size: buf.length,
        cacheControl: headers['cache-control'],
      });
      return new Response(null, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const app = await createNewLauncherApp({
    port: 0,
    publicApiBaseUrl: 'http://127.0.0.1:0',
    databaseUrl: 'sqlite::memory:',
    storageDir: tmpStorage,
    storageDriver: 'r2',
    r2AccountId: 'b56f53c3c31a48b5380991f84f9b202f',
    r2Endpoint: 'https://b56f53c3c31a48b5380991f84f9b202f.r2.cloudflarestorage.com',
    r2BucketName: 'newlauncher-media',
    r2AccessKeyId: 'ak_r2_demo',
    r2SecretAccessKey: 'sk_r2_demo_secret',
    r2PublicBaseUrl: 'https://media.nossacidade.site',
    r2RedirectDownloads: true,
    launcherApkDownloadUrl: 'https://media.nossacidade.site/releases/newlauncher-tv-v4.0.0.apk',
    r2Fetch: mockR2Fetch,
  });

  const { baseUrl } = await app.listen(0);
  try {
    // 1. Health reporta storage_driver = r2 e bucket ativo
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    const healthJson = (await healthRes.json()) as {
      data: { storage_driver: string; r2_bucket: string };
    };
    assert.equal(healthRes.status, 200);
    assert.equal(healthJson.data.storage_driver, 'r2');
    assert.equal(healthJson.data.r2_bucket, 'newlauncher-media');

    // 2. Login como revendedor seed (Alpha TV)
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dono@alphatv.local',
        password: 'Alpha@User2026!',
      }),
    });
    const loginJson = (await loginRes.json()) as { data: { access_token: string } };
    const partnerToken = loginJson.data.access_token;

    // 3. Upload de logo White Label -> vai direto para o bucket R2 (não grava no disco local!)
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString(
      'base64',
    );
    const assetRes = await fetch(`${baseUrl}/api/v1/partner/assets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'LOGO',
        filename: 'logo-alpha.png',
        mime_type: 'image/png',
        file_base64: pngBase64,
      }),
    });
    assert.equal(assetRes.status, 201);
    const assetJson = (await assetRes.json()) as {
      data: { id: string; signed_url: string };
    };
    const r2AssetKey = [...uploadedObjects.keys()].find((k) =>
      k.startsWith('/newlauncher-media/assets/tenant-alpha-001/'),
    );
    assert.ok(r2AssetKey, 'Logo deve ter sido gravada no bucket Cloudflare R2');
    assert.equal(uploadedObjects.get(r2AssetKey)?.contentType, 'image/png');
    const relAssetPath = r2AssetKey.slice('/newlauncher-media/'.length);
    assert.equal(
      fs.existsSync(path.join(tmpStorage, relAssetPath)),
      false,
      'Com R2 ativo, não deve duplicar arquivo no disco da VPS',
    );

    // 4. Download da logo via /api/v1/files/:token -> 302 direto para CDN pública do R2!
    const assetDlRes = await fetch(assetJson.data.signed_url, { redirect: 'manual' });
    assert.equal(assetDlRes.status, 302);
    assert.equal(
      assetDlRes.headers.get('location'),
      `https://media.nossacidade.site/${relAssetPath}`,
    );

    // 5. Quick-upload de APK -> sobe direto para o bucket R2 e download via /files/:token redireciona para Presigned URL S3v4 privada!
    const apkBuf = createMinimalValidZipApk();
    const apkRes = await fetch(`${baseUrl}/api/v1/partner/applications/quick-upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Alpha Player R2',
        package_name: 'com.alpha.playerr2',
        filename: 'alpha-player-r2.apk',
        file_base64: apkBuf.toString('base64'),
      }),
    });
    assert.equal(apkRes.status, 201);
    const apkJson = (await apkRes.json()) as {
      data: { version: { signed_download_url: string } };
    };
    const r2ApkKey = [...uploadedObjects.keys()].find((k) =>
      k.startsWith('/newlauncher-media/apks/tenant-alpha-001/'),
    );
    assert.ok(r2ApkKey, 'APK deve ter sido gravado no bucket Cloudflare R2');

    const apkDlRes = await fetch(apkJson.data.version.signed_download_url, { redirect: 'manual' });
    assert.equal(apkDlRes.status, 302);
    const apkRedirect = apkDlRes.headers.get('location') ?? '';
    assert.match(
      apkRedirect,
      /^https:\/\/b56f53c3c31a48b5380991f84f9b202f\.r2\.cloudflarestorage\.com\/newlauncher-media\/apks\//,
    );
    assert.match(apkRedirect, /X-Amz-Signature=[a-f0-9]{64}/);
  } finally {
    await app.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});
