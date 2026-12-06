import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { ON_DEVICE_CLEANER_POLICY, PREDEFINED_REMOTE_COMMANDS } from '../src/config/security-policy.js';
import { allocateIpPair } from '../src/modules/vpn/policy.js';
import {
  buildCanonicalVpnPolicyPayload,
  decryptSensitive,
  deriveDeviceCommandHmacSecret,
  deriveDevicePolicyHmacSecret,
  encryptSensitive,
  generateTotpCode,
  hashPassword,
  sha256Hex,
  signRemoteCommand,
  signVpnPolicy,
  toIsoStringSafe,
} from '../src/shared/crypto.js';
import { generatePixBrCode, verifyPixBrCodeCrc } from '../src/shared/pix-brcode.js';
import { parseBrazilianBankPixNotification } from '../src/shared/pix-notification-parser.js';
import { parseApkBinary } from '../src/shared/apk-analyzer.js';
import { buildCanonicalInputFromPolicyRow } from '../src/modules/vpn/policy.js';

interface ApiEnvelope<T = Record<string, unknown>> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  pathname: string,
  opts: {
    token?: string;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T> }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) {
    headers['Authorization'] = `Bearer ${opts.token}`;
  }
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(opts.body);
  }
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: bodyStr,
  });
  const json = (await resp.json()) as ApiEnvelope<T>;
  return { status: resp.status, json };
}

function buildSyntheticBinaryManifest(
  packageName: string,
  versionCode: number,
  versionName: string,
  minSdk = 21,
): Buffer {
  // Constrói um Android Binary XML (AXML) real compatível com parseBinaryAndroidManifest()
  const strings = [
    'manifest',
    'package',
    packageName,
    'versionCode',
    'versionName',
    versionName,
    'uses-sdk',
    'minSdkVersion',
  ];

  // UTF-8 string pool
  const encodedStrings: Buffer[] = [];
  const offsets: number[] = [];
  let cursor = 0;
  for (const s of strings) {
    offsets.push(cursor);
    const utf8 = Buffer.from(s, 'utf8');
    const entry = Buffer.concat([Buffer.from([s.length, utf8.length]), utf8, Buffer.from([0])]);
    encodedStrings.push(entry);
    cursor += entry.length;
  }
  const stringData = Buffer.concat(encodedStrings);
  const padLen = (4 - (stringData.length % 4)) % 4;
  const paddedStringData = padLen > 0 ? Buffer.concat([stringData, Buffer.alloc(padLen)]) : stringData;

  const spHeaderSize = 28;
  const offsetsBuf = Buffer.alloc(strings.length * 4);
  offsets.forEach((off, i) => offsetsBuf.writeUInt32LE(off, i * 4));
  const stringsStart = spHeaderSize + offsetsBuf.length;
  const spChunkSize = stringsStart + paddedStringData.length;

  const spHeader = Buffer.alloc(spHeaderSize);
  spHeader.writeUInt16LE(0x0001, 0); // RES_STRING_POOL_TYPE
  spHeader.writeUInt16LE(spHeaderSize, 2);
  spHeader.writeUInt32LE(spChunkSize, 4);
  spHeader.writeUInt32LE(strings.length, 8);
  spHeader.writeUInt32LE(0, 12); // styleCount
  spHeader.writeUInt32LE(1 << 8, 16); // UTF8_FLAG
  spHeader.writeUInt32LE(stringsStart, 20);
  spHeader.writeUInt32LE(0, 24);
  const stringPoolChunk = Buffer.concat([spHeader, offsetsBuf, paddedStringData]);

  const buildStartElement = (
    nameIdx: number,
    attrs: Array<{ nameIdx: number; rawValIdx: number; dataType: number; data: number }>,
  ): Buffer => {
    const headerSize = 16;
    const extHeader = Buffer.alloc(20);
    extHeader.writeInt32LE(-1, 0); // ns
    extHeader.writeInt32LE(nameIdx, 4);
    extHeader.writeUInt16LE(20, 8); // attrStart
    extHeader.writeUInt16LE(20, 10); // attrSize
    extHeader.writeUInt16LE(attrs.length, 12);

    const attrBufs = attrs.map((a) => {
      const b = Buffer.alloc(20);
      b.writeInt32LE(-1, 0); // ns
      b.writeInt32LE(a.nameIdx, 4);
      b.writeInt32LE(a.rawValIdx, 8);
      b.writeUInt16LE(8, 12); // typedValue size
      b[14] = 0;
      b[15] = a.dataType;
      b.writeInt32LE(a.data, 16);
      return b;
    });
    const body = Buffer.concat([extHeader, ...attrBufs]);
    const chunkSize = headerSize + body.length;
    const hdr = Buffer.alloc(headerSize);
    hdr.writeUInt16LE(0x0102, 0); // RES_XML_START_ELEMENT_TYPE
    hdr.writeUInt16LE(headerSize, 2);
    hdr.writeUInt32LE(chunkSize, 4);
    hdr.writeUInt32LE(1, 8);
    hdr.writeInt32LE(-1, 12);
    return Buffer.concat([hdr, body]);
  };

  const manifestElem = buildStartElement(0, [
    { nameIdx: 1, rawValIdx: 2, dataType: 0x03, data: 2 },
    { nameIdx: 3, rawValIdx: -1, dataType: 0x10, data: versionCode },
    { nameIdx: 4, rawValIdx: 5, dataType: 0x03, data: 5 },
  ]);
  const usesSdkElem = buildStartElement(6, [
    { nameIdx: 7, rawValIdx: -1, dataType: 0x10, data: minSdk },
  ]);

  const chunks = Buffer.concat([stringPoolChunk, manifestElem, usesSdkElem]);
  const rootHeader = Buffer.alloc(8);
  rootHeader.writeUInt16LE(0x0003, 0); // RES_XML_TYPE
  rootHeader.writeUInt16LE(8, 2);
  rootHeader.writeUInt32LE(8 + chunks.length, 4);
  return Buffer.concat([rootHeader, chunks]);
}

function buildMinimalZipArchive(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // STORE
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, e.content);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10); // STORE
    centralHeader.writeUInt32LE(e.content.length, 20);
    centralHeader.writeUInt32LE(e.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + e.content.length;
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

function loadOrBuildTestApkBytes(): Buffer<ArrayBuffer> {
  const manifest = buildSyntheticBinaryManifest('com.tvguard.launcher', 20001, '2.0.1', 21);
  const raw = buildMinimalZipArchive([
    { name: 'AndroidManifest.xml', content: manifest },
    { name: 'classes.dex', content: Buffer.from('dex\n035\0FAKE_DEX_TEST_BYTES_NEWLAUNCHER') },
    { name: 'META-INF/CERT.RSA', content: Buffer.from('NEWLAUNCHER_TEST_CERT_SIGNATURE_V1') },
    { name: 'lib/armeabi-v7a/libtvguard.so', content: Buffer.from('ELF_TEST') },
  ]);
  const copy = Buffer.alloc(raw.length);
  raw.copy(copy);
  return copy;
}

describe('NewLauncher v2.0 Backend — Suíte Completa de Testes Integrados Reais & Regressões (Zero Mocks)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let testStorageDir: string;

  let masterToken: string;
  let alphaToken: string;
  let betaToken: string;

  let alphaCustomerId: string;
  let alphaAssetId: string;
  let alphaTvAppId: string;
  let alphaTvApp2Id: string;
  let alphaDeviceId: string;
  let alphaDeviceToken: string;
  let alphaLicenseId: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl2-test-'));
    testStorageDir = path.join(tempDir, 'storage');
    fs.rmSync(testStorageDir, { recursive: true, force: true });

    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: testStorageDir,
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;
  });

  after(async () => {
    if (app) {
      await app.close();
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1) Cria exatamente as 39 tabelas canônicas (32 + 4 tabelas v4.0 + 1 tabela v4.4.0 + 1 tabela v5.0.0 + 1 tabela v5.1.0), valida migrations PG16 (com FORCE RLS) e popula protected_applications', async () => {
    const tables = await app.db.listTables();
    assert.equal(tables.length, 39, `Esperava 39 tabelas, encontrou ${tables.length}: ${tables.join(', ')}`);

    const expectedTables = [
      'ai_usage_logs',
      'alerts',
      'application_assignments',
      'application_versions',
      'applications',
      'audit_logs',
      'branding_assets',
      'connectivity_events',
      'credit_transactions',
      'customers',
      'device_capabilities',
      'device_credentials',
      'device_diagnostic_snapshots',
      'device_heartbeats',
      'device_help_requests',
      'devices',
      'enrollment_tokens',
      'installation_jobs',
      'launcher_profiles',
      'license_entitlements',
      'licenses',
      'network_diagnostics',
      'pix_payments',
      'platform_monetization_settings',
      'protected_applications',
      'remote_assist_sessions',
      'remote_commands',
      'reseller_profiles',
      'reseller_quota_ledger',
      'reseller_upgrade_orders',
      'security_events',
      'tenants',
      'traffic_metrics',
      'update_jobs',
      'users',
      'vpn_app_policies',
      'vpn_peers',
      'vpn_servers',
      'vpn_sessions',
    ];
    assert.deepEqual(tables, expectedTables);

    const m1 = fs.readFileSync(path.join(app.config.migrationsDir, '001_init_schema.sql'), 'utf8');
    const m2 = fs.readFileSync(path.join(app.config.migrationsDir, '002_rls_and_indexes.sql'), 'utf8');
    const m3 = fs.readFileSync(path.join(app.config.migrationsDir, '003_seed_protected_apps.sql'), 'utf8');
    const m4 = fs.readFileSync(path.join(app.config.migrationsDir, '004_commercial_v3.sql'), 'utf8');
    const m5 = fs.readFileSync(path.join(app.config.migrationsDir, '005_monetization_ai_v4.sql'), 'utf8');
    const m9 = fs.readFileSync(path.join(app.config.migrationsDir, '009_v500_shield_and_remote_assist.sql'), 'utf8');
    const m10 = fs.readFileSync(path.join(app.config.migrationsDir, '010_v510_help_requests_and_downloader.sql'), 'utf8');
    assert.equal((m1.match(/CREATE TABLE IF NOT EXISTS /g) ?? []).length, 31);
    assert.ok(m2.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(m2.includes('FORCE ROW LEVEL SECURITY'), '[B-09] Migration 002 deve ativar FORCE ROW LEVEL SECURITY');
    assert.ok(m3.includes('com.netflix.mediaclient') && m3.includes('com.google.android.youtube.tv'));
    assert.ok(m4.includes('CREATE TABLE IF NOT EXISTS pix_payments'));
    assert.ok(m4.includes('ALTER TABLE pix_payments FORCE ROW LEVEL SECURITY'));
    assert.ok(m5.includes('CREATE TABLE IF NOT EXISTS platform_monetization_settings'));
    assert.ok(m5.includes('ALTER TABLE reseller_upgrade_orders FORCE ROW LEVEL SECURITY'));
    assert.ok(m5.includes('ALTER TABLE reseller_quota_ledger FORCE ROW LEVEL SECURITY'));
    assert.ok(m5.includes('ALTER TABLE ai_usage_logs FORCE ROW LEVEL SECURITY'));
    assert.ok(m9.includes('CREATE TABLE IF NOT EXISTS remote_assist_sessions'));
    assert.ok(m9.includes('ALTER TABLE remote_assist_sessions FORCE ROW LEVEL SECURITY'));
    assert.ok(m10.includes('CREATE TABLE IF NOT EXISTS device_help_requests'));
    assert.ok(m10.includes('ALTER TABLE device_help_requests ENABLE ROW LEVEL SECURITY'));
    assert.ok(m10.includes('ALTER TABLE device_help_requests FORCE ROW LEVEL SECURITY'));

    const dockerfile = fs.readFileSync(path.resolve(app.config.migrationsDir, '..', 'Dockerfile'), 'utf8');
    assert.ok(dockerfile.includes('FROM node:26-alpine'), '[B-13] Dockerfile multi-stage Node 26 deve existir');

    const health = await reqJson<{ tables_count: number; protected_apps_count: number; version: string }>(
      baseUrl,
      'GET',
      '/api/v1/health',
    );
    assert.equal(health.status, 200);
    assert.equal(health.json.data?.version, '5.1.0');
    assert.equal(health.json.data?.tables_count, 39);
    assert.ok((health.json.data?.protected_apps_count ?? 0) >= 37);
  });

  it('2) Auth completo: MFA TOTP RFC 6238 real no super_admin, lockout após 5 falhas e refresh rotation com detecção de reuso', async () => {
    const mfaChallenge = await reqJson<{ mfa_required: boolean; access_token: string | null }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      {
        body: {
          email: app.config.seedMasterEmail,
          password: app.config.seedMasterPassword,
        },
      },
    );
    assert.equal(mfaChallenge.status, 200);
    assert.equal(mfaChallenge.json.data?.mfa_required, true);
    assert.equal(mfaChallenge.json.data?.access_token, null);

    const validTotp = generateTotpCode(app.config.seedMasterTotpSecret);
    const masterLogin = await reqJson<{ access_token: string; refresh_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      {
        body: {
          email: app.config.seedMasterEmail,
          password: app.config.seedMasterPassword,
          totp_code: validTotp,
        },
      },
    );
    assert.equal(masterLogin.status, 200);
    assert.ok(masterLogin.json.data?.access_token);
    masterToken = masterLogin.json.data!.access_token;

    const firstRefresh = masterLogin.json.data!.refresh_token;
    const rotated = await reqJson<{ access_token: string; refresh_token: string; revoked_jti: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/refresh',
      { body: { refresh_token: firstRefresh } },
    );
    assert.equal(rotated.status, 200);
    assert.ok(rotated.json.data?.revoked_jti);
    assert.notEqual(rotated.json.data?.refresh_token, firstRefresh);
    masterToken = rotated.json.data!.access_token;

    const reuseAttempt = await reqJson(baseUrl, 'POST', '/api/v1/auth/refresh', {
      body: { refresh_token: firstRefresh },
    });
    assert.equal(reuseAttempt.status, 401);
    assert.equal(reuseAttempt.json.error?.code, 'REFRESH_TOKEN_REUSED');

    const relogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(relogin.status, 200);
    masterToken = relogin.json.data!.access_token;

    const lockReseller = await reqJson(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Revendedor Lockout Teste',
        owner_email: 'lockout@teste.local',
        owner_password: 'SenhaCorreta@2026',
        justification: 'Teste automatizado de lockout após 5 falhas',
      },
    });
    assert.equal(lockReseller.status, 201);

    for (let i = 1; i <= 4; i++) {
      const fail = await reqJson(baseUrl, 'POST', '/api/v1/auth/login', {
        body: { email: 'lockout@teste.local', password: `errada-${i}` },
      });
      assert.equal(fail.status, 401);
    }
    const fifthFail = await reqJson(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'lockout@teste.local', password: 'errada-5' },
    });
    assert.equal(fifthFail.status, 423);
    assert.equal(fifthFail.json.error?.code, 'ACCOUNT_LOCKED');

    const blockedEvenCorrect = await reqJson(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'lockout@teste.local', password: 'SenhaCorreta@2026' },
    });
    assert.equal(blockedEvenCorrect.status, 423);

    const loginAlpha = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(loginAlpha.status, 200);
    alphaToken = loginAlpha.json.data!.access_token;

    const loginBeta = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    assert.equal(loginBeta.status, 200);
    betaToken = loginBeta.json.data!.access_token;
  });

  it('3) Isolamento Multi-Tenant Zero-Trust: cross-tenant retorna HTTP 404 + security_event (incluindo customer_id e asset_id [B-10])', async () => {
    const cust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'João Silva Alpha', phone: '+5511988887777', email: 'joao@cliente.local' },
    });
    assert.equal(cust.status, 201);
    alphaCustomerId = cust.json.data!.id;

    // Upload de asset PNG no Alpha para testar bloqueio cross-tenant pelo Beta [B-10]
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const assetAlpha = await reqJson<{ id: string; signed_url: string; url: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/assets',
      {
        token: alphaToken,
        body: {
          kind: 'LOGO',
          filename: 'alpha-logo.png',
          mime_type: 'image/png',
          file_base64: tinyPngBase64,
        },
      },
    );
    assert.equal(assetAlpha.status, 201);
    assert.equal(assetAlpha.json.data?.url, assetAlpha.json.data?.signed_url);
    alphaAssetId = assetAlpha.json.data!.id;

    // Beta tenta acessar cliente e usar asset_id do Alpha -> 404 + CROSS_TENANT_ACCESS_ATTEMPT
    const crossGet = await reqJson(baseUrl, 'GET', `/api/v1/partner/customers/${alphaCustomerId}`, {
      token: betaToken,
    });
    assert.equal(crossGet.status, 404);

    const crossPatch = await reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${alphaCustomerId}`, {
      token: betaToken,
      body: { name: 'Tentativa Invasao' },
    });
    assert.equal(crossPatch.status, 404);

    const crossProfileAsset = await reqJson(baseUrl, 'POST', '/api/v1/partner/profiles', {
      token: betaToken,
      body: {
        name: 'Perfil Roubando Logo',
        display_brand: 'Beta',
        logo_asset_id: alphaAssetId,
      },
    });
    assert.equal(crossProfileAsset.status, 404);

    const crossAppIcon = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: betaToken,
      body: {
        name: 'App Roubando Icone',
        package_name: 'com.beta.iconsteal',
        icon_asset_id: alphaAssetId,
      },
    });
    assert.equal(crossAppIcon.status, 404);

    const masterEsc = await reqJson(baseUrl, 'GET', '/api/v1/master/resellers', {
      token: betaToken,
    });
    assert.equal(masterEsc.status, 403);

    const secEvents = await reqJson<Array<{ event_type: string }>>(
      baseUrl,
      'GET',
      '/api/v1/master/security-events',
      { token: masterToken },
    );
    assert.equal(secEvents.status, 200);
    assert.ok((secEvents.json.data ?? []).some((e) => e.event_type === 'CROSS_TENANT_ACCESS_ATTEMPT'));
  });

  it('4) [B-07] Alinhamento byte-a-byte da assinatura HMAC-SHA256 com PolicySignatureVerifier.kt (Android) + [B-01] IPv6 ULA RFC 4193 válido', async () => {
    // Verifica diretamente contra a fórmula exata de PolicySignatureVerifier.kt:103-135
    const secret = 'chave-hmac-teste-android-backend-123456';
    const samplePolicy = {
      policy_id: 'pol-001',
      policy_version: 3,
      device_id: 'dev-mxq-01',
      tenant_id: 'tenant-alpha-001',
      mode: 'STRICT_ALLOWLIST_ON_DEMAND',
      allowed_apps: [
        {
          package_name: 'Com.AlphaTV.Player',
          expected_cert_sha256: 'aa:bb:cc-dd 01',
          vpn_authorized: true,
          is_primary_tv: true,
          diagnostic_endpoints: ['https://b.tv/health', 'https://a.tv/health'],
        },
      ],
      allowed_endpoints: ['203.0.113.20:443', '203.0.113.10:443'],
      issued_at_epoch_ms: 1795800000000,
      valid_until_epoch_ms: 1798392000000,
      revoked: false,
    };

    const expectedKotlinCanonical =
      'pol-001|3|dev-mxq-01|tenant-alpha-001|STRICT_ALLOWLIST_ON_DEMAND|' +
      'com.alphatv.player:AABBCCDD01:true:true:https://a.tv/health;https://b.tv/health|' +
      '203.0.113.10:443,203.0.113.20:443|1795800000000|1798392000000|false';

    assert.equal(buildCanonicalVpnPolicyPayload(samplePolicy), expectedKotlinCanonical);

    const expectedKotlinHmac = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(Buffer.from(expectedKotlinCanonical, 'utf8'))
      .digest('hex')
      .toLowerCase();
    assert.equal(signVpnPolicy(samplePolicy, secret), expectedKotlinHmac);

    // [B-01] Verifica IPv6 ULA hex válido para nó 1 e nó 2+ (sem 'nl' inválido!)
    const node1Pair = allocateIpPair('10.90.1.0/24', new Set());
    assert.equal(node1Pair.v4, '10.90.1.2/32');
    assert.equal(node1Pair.v6, 'fd90:4e4c::2/128');

    const node2Pair = allocateIpPair('10.90.2.0/24', new Set());
    assert.equal(node2Pair.v4, '10.90.2.2/32');
    assert.equal(node2Pair.v6, 'fd90:4e4c:2::2/128');
    assert.match(node1Pair.v6, /^fd90:4e4c::[0-9a-f]+\/128$/);
    assert.match(node2Pair.v6, /^fd90:4e4c:[0-9a-f]+::[0-9a-f]+\/128$/);
  });

  it('5) Upload e análise REAL de APK (partner + master [B-06]) + URL temporária assinada + Enrollment atômico com política assinada Android', async () => {
    const tvApp1 = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: alphaToken,
      body: {
        name: 'Alpha IPTV Pro',
        package_name: 'com.alphatv.commercialplayer',
        category: 'COMMERCIAL_TV',
        is_commercial: true,
        default_vpn_eligible: true,
      },
    });
    assert.equal(tvApp1.status, 201);
    alphaTvAppId = tvApp1.json.data!.id;

    const tvApp2 = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: alphaToken,
      body: {
        name: 'Alpha IPTV Ultra v2',
        package_name: 'com.alphatv.ultraplayer',
        category: 'COMMERCIAL_TV',
        is_commercial: true,
        default_vpn_eligible: true,
      },
    });
    assert.equal(tvApp2.status, 201);
    alphaTvApp2Id = tvApp2.json.data!.id;

    const apkBytes = loadOrBuildTestApkBytes();
    const expectedSha = sha256Hex(apkBytes);

    // Upload pelo Partner
    const uploadRes = await reqJson<{
      id: string;
      file_sha256: string;
      size_bytes: number;
      risk_level: string;
      risk_report: { has_android_manifest: boolean; has_signature: boolean; has_dex: boolean };
      signed_download_url: string;
      download_url: string;
    }>(baseUrl, 'POST', `/api/v1/partner/applications/${alphaTvAppId}/versions`, {
      token: alphaToken,
      body: {
        version_code: 20001,
        version_name: '2.0.1',
        filename: 'tvguard-launcher-v2.0.1-release.apk',
        file_base64: apkBytes.toString('base64'),
      },
    });
    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.json.data?.file_sha256, expectedSha);
    assert.equal(uploadRes.json.data?.download_url, uploadRes.json.data?.signed_download_url);
    assert.ok(uploadRes.json.data?.risk_level);

    // [B-06] Upload de APK pelo Master em POST /api/v1/master/applications/:id/versions + GET inclui versions
    const globalLauncher = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/applications', {
      token: masterToken,
      body: {
        name: 'NewLauncher TV Official',
        package_name: 'com.newlauncher.tv',
        category: 'LAUNCHER',
        is_commercial: false,
        default_vpn_eligible: false,
      },
    });
    assert.equal(globalLauncher.status, 201);
    const masterVer = await reqJson<{ id: string; file_sha256: string; download_url: string }>(
      baseUrl,
      'POST',
      `/api/v1/master/applications/${globalLauncher.json.data!.id}/versions`,
      {
        token: masterToken,
        body: {
          version_code: 20100,
          version_name: '2.1.0',
          filename: 'newlauncher-v2.1.0.apk',
          file_base64: apkBytes.toString('base64'),
        },
      },
    );
    assert.equal(masterVer.status, 201);
    assert.equal(masterVer.json.data?.file_sha256, expectedSha);

    const masterApps = await reqJson<Array<{ id: string; versions: unknown[] }>>(
      baseUrl,
      'GET',
      '/api/v1/master/applications',
      { token: masterToken },
    );
    assert.equal(masterApps.status, 200);
    const foundGlobal = (masterApps.json.data ?? []).find((a) => a.id === globalLauncher.json.data!.id);
    assert.equal(foundGlobal?.versions.length, 1);

    // Download direto via URL assinada com Content-Security-Policy: sandbox
    const dlResp = await fetch(uploadRes.json.data!.signed_download_url);
    assert.equal(dlResp.status, 200);
    assert.equal(dlResp.headers.get('content-security-policy'), 'sandbox');
    assert.equal(sha256Hex(Buffer.from(await dlResp.arrayBuffer())), expectedSha);

    // Enrollment automático sem código na TV
    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: {
          customer_id: alphaCustomerId,
          tv_app_id: alphaTvAppId,
          plan_type: 'MONTHLY',
        },
      },
    );
    assert.equal(tokRes.status, 201);
    const enrollToken = tokRes.json.data!.enrollment_token;

    const enrollRes = await reqJson<{
      device_id: string;
      tenant_id: string;
      device_token: string;
      vpn_policy: {
        policy_id: string;
        policy_version: number;
        device_id: string;
        tenant_id: string;
        mode: string;
        allowed_apps: Array<{
          package_name: string;
          expected_cert_sha256: string;
          vpn_authorized: boolean;
          is_primary_tv: boolean;
          diagnostic_endpoints: string[];
        }>;
        allowed_endpoints: string[];
        issued_at_epoch_ms: number;
        valid_until_epoch_ms: number;
        revoked: boolean;
        policy_signature: string;
      };
      license: { id: string; status: string };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: enrollToken,
        device_public_key: 'ed25519_pub_mxq_box_0000000000000001',
        wg_public_key: 'wg_pub_mxq_box_00000000000000000001=',
        hardware: {
          model: 'MXQ Pro 4K',
          manufacturer: 'Rockchip',
          android_version: '7.1.2',
          api_level: 25,
          abi: 'armeabi-v7a',
          ram_mb: 1024,
          storage_total_mb: 8192,
          storage_free_mb: 3400,
          resolution: '1280x720',
          local_ip: '192.168.15.7',
        },
        capabilities: {
          has_vpn_service: true,
          supports_per_app_vpn: true,
          shared_uid_risk: false,
          has_gms: true,
          is_device_owner: false,
        },
      },
    });
    assert.equal(enrollRes.status, 201);
    assert.equal(enrollRes.json.data?.tenant_id, 'tenant-alpha-001', '[APP-02] /device/enroll deve expor tenant_id na raiz');
    alphaDeviceId = enrollRes.json.data!.device_id;
    alphaDeviceToken = enrollRes.json.data!.device_token;
    alphaLicenseId = enrollRes.json.data!.license.id;

    // [B-07 + v3.0.1] Verifica assinatura real do /device/enroll com a chave HMAC derivada do device_id (signing_keys)
    const pol = enrollRes.json.data!.vpn_policy;
    const expectedAlphaPolicyKey = deriveDevicePolicyHmacSecret(
      app.config.policyHmacSecret,
      alphaDeviceId,
    );
    assert.equal(
      pol.policy_signature,
      signVpnPolicy(
        {
          policy_id: pol.policy_id,
          policy_version: pol.policy_version,
          device_id: pol.device_id,
          tenant_id: pol.tenant_id,
          mode: pol.mode,
          allowed_apps: pol.allowed_apps,
          allowed_endpoints: pol.allowed_endpoints,
          issued_at_epoch_ms: pol.issued_at_epoch_ms,
          valid_until_epoch_ms: pol.valid_until_epoch_ms,
          revoked: pol.revoked,
        },
        expectedAlphaPolicyKey,
      ),
    );

    // Reutilizar enrollment_token -> 409
    const reuseEnroll = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: enrollToken,
        device_public_key: 'ed25519_pub_mxq_box_0000000000000002',
        wg_public_key: 'wg_pub_mxq_box_00000000000000000002=',
      },
    });
    assert.equal(reuseEnroll.status, 409);

    // [A-04] Teste de concorrência: 2 enrolls paralelos com o mesmo token single-use -> exatamente 1x 201 e 1x 409!
    const raceTokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: alphaCustomerId, plan_type: 'TRIAL' },
      },
    );
    assert.equal(raceTokRes.status, 201);
    const raceToken = raceTokRes.json.data!.enrollment_token;
    const [r1, r2] = await Promise.all([
      reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
        body: {
          enrollment_token: raceToken,
          device_public_key: 'ed25519_pub_race_0000000000000001',
          wg_public_key: 'wg_pub_race_000000000000000000001=',
        },
      }),
      reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
        body: {
          enrollment_token: raceToken,
          device_public_key: 'ed25519_pub_race_0000000000000002',
          wg_public_key: 'wg_pub_race_000000000000000000002=',
        },
      }),
    ]);
    const raceStatuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [201, 409], '[A-04] Apenas 1 de 2 enrolls concorrentes pode consumir o token');

    // GET /device/config e POST /device/heartbeat
    const devCfg = await reqJson<{
      tenant_id: string;
      vpn_policy: { policy_signature: string; allowed_apps: unknown[] };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(devCfg.status, 200);
    assert.equal(devCfg.json.data?.tenant_id, 'tenant-alpha-001', '[APP-02] /device/config deve expor tenant_id na raiz');
    assert.equal(devCfg.json.data?.vpn_policy.policy_signature, pol.policy_signature);
    assert.equal(devCfg.json.data?.vpn_policy.allowed_apps.length, 1);

    const hb = await reqJson<{ online_status: string }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK', is_playing: true, direct_ok: true, vpn_active: false },
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.json.data?.online_status, 'PLAYING');
  });

  it('6) Regra Absoluta Smart VPN (HTTP 422 + security_event + alertas agrupados + revogação ao proteger novo pacote [A-04])', async () => {
    const netflixApp = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: alphaToken,
      body: {
        name: 'Netflix Burlando VPN',
        package_name: 'com.netflix.mediaclient',
        category: 'COMMERCIAL_TV',
        default_vpn_eligible: true,
      },
    });
    assert.equal(netflixApp.status, 422);
    assert.equal(netflixApp.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');

    const prime1 = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${alphaLicenseId}/entitlements`,
      {
        token: alphaToken,
        body: { package_name: 'com.amazon.amazonvideo.livingroom', vpn_authorized: true },
      },
    );
    const prime2 = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${alphaLicenseId}/entitlements`,
      {
        token: alphaToken,
        body: { package_name: 'com.amazon.amazonvideo.livingroom', vpn_authorized: true },
      },
    );
    assert.equal(prime1.status, 422);
    assert.equal(prime2.status, 422);

    const sysPrefix = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${alphaLicenseId}/entitlements`,
      {
        token: alphaToken,
        body: { package_name: 'com.android.customservice', vpn_authorized: true },
      },
    );
    assert.equal(sysPrefix.status, 422);

    const alerts = await reqJson<Array<{ fingerprint: string; occurrence_count: number }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/alerts',
      { token: alphaToken },
    );
    const primeAlert = (alerts.json.data ?? []).find((a) =>
      a.fingerprint.includes('com.amazon.amazonvideo.livingroom'),
    );
    assert.equal(primeAlert?.occurrence_count, 2);
  });

  it('7) [B-08] Anti-fraude de créditos (sem credits_override!) + idempotency_key atômica + [A-04] dedup entitlements', async () => {
    // Alterna Alpha temporariamente para modo CREDITS para exercitar integralmente as regras de créditos avulsos
    const setCreditsMode = await reqJson(baseUrl, 'PATCH', '/api/v1/master/tenants/tenant-alpha-001', {
      token: masterToken,
      body: { billing_mode: 'CREDITS', justification: 'Teste de modo CREDITS' },
    });
    assert.equal(setCreditsMode.status, 200);

    const beforeTx = await reqJson<unknown[]>(baseUrl, 'GET', '/api/v1/partner/credits/transactions', {
      token: alphaToken,
    });
    const balanceBefore = Number(beforeTx.json.meta?.credit_balance ?? 0);

    // 2 compras com mesma idempotency_key -> credita 1x
    const p1 = await reqJson<{ id: string; credit_balance: number; idempotent_replay: boolean }>(
      baseUrl,
      'POST',
      '/api/v1/partner/credits/purchase',
      {
        token: alphaToken,
        body: { amount: 5, idempotency_key: 'idem-purchase-alpha-001' },
      },
    );
    assert.equal(p1.status, 201);
    assert.ok(p1.json.data?.id, '[B-06] campos da transação devem existir também na raiz');
    assert.equal(p1.json.data?.credit_balance, balanceBefore + 5);

    const p2 = await reqJson<{ credit_balance: number; idempotent_replay: boolean }>(
      baseUrl,
      'POST',
      '/api/v1/partner/credits/purchase',
      {
        token: alphaToken,
        body: { amount: 5, idempotency_key: 'idem-purchase-alpha-001' },
      },
    );
    assert.equal(p2.status, 200);
    assert.equal(p2.json.data?.idempotent_replay, true);
    assert.equal(p2.json.data?.credit_balance, balanceBefore + 5);

    // [B-08] Revendedor tenta fraudar custo passando credits_override: 0 em licença ANNUAL (custa 10 créditos)!
    const fraudAttempt = await reqJson<{
      id: string;
      credits_charged: number;
      credit_balance: number;
    }>(baseUrl, 'POST', '/api/v1/partner/licenses', {
      token: alphaToken,
      body: {
        device_id: alphaDeviceId,
        plan_type: 'ANNUAL',
        credits_override: 0,
        idempotency_key: 'idem-antifraud-annual-001',
      },
    });
    assert.equal(fraudAttempt.status, 201);
    assert.equal(fraudAttempt.json.data?.credits_charged, 10, '[B-08] credits_override: 0 DEVE ser ignorado');
    assert.equal(fraudAttempt.json.data?.credit_balance, balanceBefore + 5 - 10);

    // Tentar LIFETIME (25 créditos) com saldo restante insuficiente -> 422 sem alterar saldo!
    const afterAnnualBalance = fraudAttempt.json.data!.credit_balance;
    assert.ok(afterAnnualBalance < 25);
    const noFunds = await reqJson(baseUrl, 'POST', '/api/v1/partner/licenses', {
      token: alphaToken,
      body: {
        device_id: alphaDeviceId,
        plan_type: 'LIFETIME',
        credits_override: 0,
        idempotency_key: 'idem-nofunds-lifetime-001',
      },
    });
    assert.equal(noFunds.status, 422);
    assert.equal(noFunds.json.error?.code, 'INSUFFICIENT_CREDITS');

    // [A-04] Replay de idempotency_key em entitlements NÃO duplica linha no banco
    const ent1 = await reqJson<{ idempotent_replay: boolean; entitlement: { id: string } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${alphaLicenseId}/entitlements`,
      {
        token: alphaToken,
        body: {
          application_id: alphaTvApp2Id,
          vpn_authorized: false,
          idempotency_key: 'idem-ent-alpha-001',
        },
      },
    );
    assert.equal(ent1.status, 201);
    const ent2 = await reqJson<{ idempotent_replay: boolean; entitlement: { id: string } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${alphaLicenseId}/entitlements`,
      {
        token: alphaToken,
        body: {
          application_id: alphaTvApp2Id,
          vpn_authorized: false,
          idempotency_key: 'idem-ent-alpha-001',
        },
      },
    );
    assert.equal(ent2.status, 200);
    assert.equal(ent2.json.data?.idempotent_replay, true);
    assert.equal(ent2.json.data?.entitlement.id, ent1.json.data?.entitlement.id);
  });

  it('8) [B-01/B-02/B-11] Failover Multi-VPS, wg-agent com client_public_key, replace-tv-app default vpn_authorized=false e Prometheus /infra/metrics', async () => {
    // SP1 marcada OVERLOADED
    const wgHbSp1 = await reqJson<{ health_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/infra/wg-agent/heartbeat',
      {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
        body: {
          active_devices_count: 150,
          current_bandwidth_mbps: 490,
          monthly_traffic_used_gb: 500,
          latency_ms: 45,
          health_status: 'OVERLOADED',
        },
      },
    );
    assert.equal(wgHbSp1.status, 200);
    assert.equal(wgHbSp1.json.data?.health_status, 'OVERLOADED');

    // Dispositivo inicia sessão -> failover automático para SP2 com IPv6 ULA válido `fd90:4e4c:2::...`
    const sessStart = await reqJson<{
      session_id: string;
      server: { id: string; city: string };
      peer: { address_v4: string; address_v6: string };
    }>(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
      token: alphaDeviceToken,
      body: { trigger_reason: 'ROUTE_RECOVERY_ELIGIBLE' },
    });
    assert.equal(sessStart.status, 201);
    assert.equal(sessStart.json.data?.server.id, 'vps-br-sp-02');
    assert.ok(sessStart.json.data?.peer.address_v6.startsWith('fd90:4e4c:2::'), '[B-01] IPv6 deve usar prefixo ULA hex válido');

    // [B-02] wg-agent da SP2 reporta telemetria usando `client_public_key` (formato real do wg-agent!)
    const wgHbSp2 = await reqJson<{
      authorized_peers: Array<{ device_id: string; client_public_key: string }>;
      server_limits: { nominal_capacity_devices: number };
    }>(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp2Key },
      body: {
        active_devices_count: 1,
        current_bandwidth_mbps: 6.5,
        monthly_traffic_used_gb: 12.4,
        latency_ms: 14,
        health_status: 'HEALTHY',
        peers: [
          {
            client_public_key: 'wg_pub_mxq_box_00000000000000000001=',
            rx_bytes: 22_222_222,
            tx_bytes: 3_333_333,
          },
        ],
      },
    });
    assert.equal(wgHbSp2.status, 200);
    assert.ok(wgHbSp2.json.data?.server_limits.nominal_capacity_devices);

    // [A-04] session/end com recovery_confirmed = false deve gravar direct_ok = false!
    const sessEnd = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
      token: alphaDeviceToken,
      body: {
        session_id: sessStart.json.data!.session_id,
        end_reason: 'USER_STOPPED',
        rx_bytes: 1000,
        tx_bytes: 500,
        recovery_confirmed: false,
      },
    });
    assert.equal(sessEnd.status, 200);
    const devAfterEnd = await reqJson<{ direct_ok: boolean }>(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      { token: alphaToken },
    );
    assert.equal(devAfterEnd.json.data?.direct_ok, false, '[A-04] direct_ok deve refletir recovery_confirmed=false');

    // [B-11] replace-tv-app SEM enviar vpn_authorized DEVE manter vpn_authorized = false e new_vpn_policy = null!
    const replaceDefault = await reqJson<{
      vpn_authorized: boolean;
      new_vpn_policy: unknown;
      previous_vpn_invalidated: { revokedPeers: number; disabledPolicies: number };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/replace-tv-app`, {
      token: alphaToken,
      body: { application_id: alphaTvApp2Id },
    });
    assert.equal(replaceDefault.status, 200);
    assert.equal(replaceDefault.json.data?.vpn_authorized, false, '[B-11] Default de replace-tv-app deve ser vpn_authorized=false');
    assert.equal(replaceDefault.json.data?.new_vpn_policy, null);
    assert.equal(replaceDefault.json.data?.previous_vpn_invalidated.revokedPeers, 1);

    // [B-04] Verifica campos planos na raiz de /master/overview, /partner/overview e /master/metrics/bandwidth
    const bw = await reqJson<{
      measured_vpn_rx_bytes: number;
      measured_vpn_total_bytes: number;
      estimated_saved_bytes: number;
      is_estimate_saved: boolean;
    }>(baseUrl, 'GET', '/api/v1/master/metrics/bandwidth', { token: masterToken });
    assert.equal(bw.status, 200);
    assert.ok((bw.json.data?.measured_vpn_rx_bytes ?? 0) >= 22_222_222, '[B-02] Bytes reportados por client_public_key devem estar contabilizados');
    assert.ok((bw.json.data?.estimated_saved_bytes ?? 0) > 0);
    assert.equal(bw.json.data?.is_estimate_saved, true);

    const masterOv = await reqJson<{
      devices_total: number;
      resellers_total: number;
      measured_vpn_total_bytes: number;
      is_estimate_saved: boolean;
    }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken });
    assert.equal(masterOv.status, 200);
    assert.ok((masterOv.json.data?.devices_total ?? 0) >= 1);
    assert.ok((masterOv.json.data?.resellers_total ?? 0) >= 2);
    assert.equal(masterOv.json.data?.is_estimate_saved, true);

    const partnerOv = await reqJson<{
      devices_total: number;
      licenses_active: number;
      measured_vpn_bytes: number;
      alerts_open: number;
    }>(baseUrl, 'GET', '/api/v1/partner/overview', { token: alphaToken });
    assert.equal(partnerOv.status, 200);
    assert.equal(partnerOv.json.data?.devices_total, 2);
    assert.ok((partnerOv.json.data?.licenses_active ?? 0) >= 2);

    // [A-05] Prometheus /api/v1/infra/metrics
    const promResp = await fetch(`${baseUrl}/api/v1/infra/metrics`);
    assert.equal(promResp.status, 200);
    const promText = await promResp.text();
    assert.ok(promText.includes('http_requests_total{'));
    assert.ok(promText.includes('newlauncher_security_events_total{event_type="PROTECTED_APP_VPN_VIOLATION"}'));
    assert.ok(promText.includes('newlauncher_security_events_total{event_type="PROTECTED_APP_VPN_BLOCKED"}'));
  });

  it('9) Comandos remotos seguros (27 comandos, HMAC, anti-replay, expiração) + White Label (*_json, URLs assinadas, bloqueio SVG [A-03])', async () => {
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('RUN_DEVICE_CLEAN'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('LOCK_LAUNCHER'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('UNLOCK_LAUNCHER'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('UNINSTALL_ALL_THIRD_PARTY_APPS'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('INSTALL_APK_REMOTE'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('DELIVER_APP_CREDENTIALS'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('ENABLE_TV_VPN'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('COLLECT_DIAGNOSTICS'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('START_REMOTE_ASSIST'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('STOP_REMOTE_ASSIST'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('CLEAR_TV_APP_CACHE'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('QUARANTINE_APPS'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('SET_DNS_SHIELD'));
    assert.ok(PREDEFINED_REMOTE_COMMANDS.includes('OPEN_ACCESSIBILITY_GUIDE'));

    const cmdRes = await reqJson<{ id: string; nonce: string; signature: string; expires_at: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'RUN_NETWORK_DIAGNOSTIC', payload: { target: 'direct_probe' } },
      },
    );
    assert.equal(cmdRes.status, 201);
    const cmd = cmdRes.json.data!;

    // [APP-02] Heartbeat deve entregar tenant_id e payload_json exato em pending_commands para validação HMAC Android
    const hbCmd = await reqJson<{
      tenant_id: string;
      pending_commands: Array<{
        id: string;
        tenant_id: string;
        device_id: string;
        command_type: string;
        payload_json: string;
        payload: Record<string, unknown>;
        nonce: string;
        signature: string;
        expires_at: string;
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hbCmd.status, 200);
    const delivered = (hbCmd.json.data?.pending_commands ?? []).find((c) => c.id === cmd.id);
    assert.ok(delivered, '[APP-02] Comando pendente deve ser entregue no heartbeat');
    assert.equal(delivered!.tenant_id, 'tenant-alpha-001');
    assert.equal(typeof delivered!.payload_json, 'string');
    assert.equal(delivered!.payload.target, 'direct_probe');
    assert.equal(
      delivered!.signature,
      signRemoteCommand(
        {
          id: delivered!.id,
          tenant_id: delivered!.tenant_id,
          device_id: delivered!.device_id,
          command_type: delivered!.command_type,
          payload_json: delivered!.payload_json,
          nonce: delivered!.nonce,
          expires_at: delivered!.expires_at,
        },
        deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
      ),
      '[APP-02] Assinatura HMAC usando tenant_id, payload_json e chave derivada do device_id deve bater byte-a-byte',
    );

    const ack1 = await reqJson(baseUrl, 'POST', `/api/v1/device/commands/${cmd.id}/ack`, {
      token: alphaDeviceToken,
      body: { nonce: cmd.nonce, signature: cmd.signature, status: 'EXECUTED', result: { dns_ok: true } },
    });
    assert.equal(ack1.status, 200);

    const ackReplay = await reqJson(baseUrl, 'POST', `/api/v1/device/commands/${cmd.id}/ack`, {
      token: alphaDeviceToken,
      body: { nonce: cmd.nonce, signature: cmd.signature, status: 'EXECUTED' },
    });
    assert.equal(ackReplay.status, 409);

    // [A-03] Bloqueia upload de image/svg+xml
    const svgBlocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: alphaToken,
      body: {
        kind: 'LOGO',
        filename: 'evil.svg',
        mime_type: 'image/svg+xml',
        file_base64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
      },
    });
    assert.equal(svgBlocked.status, 400);
    assert.equal(svgBlocked.json.error?.code, 'UNSUPPORTED_IMAGE_MIME');

    // [B-05] White Label aceita theme_json/layout_json/common_apps_json + devolve logo_url assinada + restauração
    const v1 = await reqJson<{
      id: string;
      version: number;
      logo_url: string | null;
      theme: { primaryColor: string; primary: string };
    }>(baseUrl, 'POST', '/api/v1/partner/profiles', {
      token: alphaToken,
      body: {
        scope: 'DEVICE',
        target_id: alphaDeviceId,
        name: 'Perfil VIP Sala',
        display_brand: 'Alpha Cinema v1',
        primary_button_label: 'Abrir TV v1',
        logo_asset_id: alphaAssetId,
        theme_json: JSON.stringify({ primaryColor: '#123456', backgroundColor: '#09090b' }),
        layout_json: JSON.stringify({ mode: 'hero-cards', showClock: true }),
        common_apps_json: JSON.stringify(['com.google.android.youtube.tv']),
      },
    });
    assert.equal(v1.status, 201);
    assert.ok(v1.json.data?.logo_url?.includes('/api/v1/files/'), '[B-05] Perfil deve expor logo_url assinada');
    assert.equal(v1.json.data?.theme.primaryColor, '#123456');
    assert.equal(v1.json.data?.theme.primary, '#123456');

    const v2 = await reqJson<{ id: string; version: number; theme: { primaryColor: string } }>(
      baseUrl,
      'PATCH',
      `/api/v1/partner/profiles/${v1.json.data!.id}`,
      {
        token: alphaToken,
        body: {
          display_brand: 'Alpha Cinema v2',
          theme_json: { primaryColor: '#ff00aa' },
        },
      },
    );
    assert.equal(v2.status, 200);
    assert.equal(v2.json.data?.version, 2);
    assert.equal(v2.json.data?.theme.primaryColor, '#ff00aa');

    const restored = await reqJson<{
      version: number;
      display_brand: string;
      restored_from_version: number;
      profile: { version: number; display_brand: string };
    }>(baseUrl, 'POST', `/api/v1/partner/profiles/${v1.json.data!.id}/restore`, {
      token: alphaToken,
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.json.data?.version, 3);
    assert.equal(restored.json.data?.display_brand, 'Alpha Cinema v1');
    assert.equal(restored.json.data?.profile.version, 3);

    // [A-06] PATCH /partner/devices/:id aceita online_status
    const patchDev = await reqJson<{ online_status: string }>(
      baseUrl,
      'PATCH',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      {
        token: alphaToken,
        body: { online_status: 'OFFLINE' },
      },
    );
    assert.equal(patchDev.status, 200);
    assert.equal(patchDev.json.data?.online_status, 'OFFLINE');
  });

  it('10) [A-02] RBAC reseller_tech bloqueado em rotas financeiras/licenças/white-label/APKs + [B-06] MFA otpauth_url + [B-13] fail-fast em NODE_ENV=production', async () => {
    // Insere um técnico (reseller_tech) no tenant-alpha-001
    await app.db.execute(
      `INSERT INTO users (id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled, failed_attempts, locked_until, status, token_state_json, created_at)
       VALUES ('user-alpha-tech-001', 'tenant-alpha-001', 'tecnico@alphatv.local', ?, 'reseller_tech', NULL, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
      [hashPassword('Tech@User2026!', app.config.passwordPepper), false, new Date().toISOString()],
    );

    const techLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'tecnico@alphatv.local', password: 'Tech@User2026!' },
    });
    assert.equal(techLogin.status, 200);
    const techToken = techLogin.json.data!.access_token;

    // Técnico PODE listar dispositivos e clientes
    const techDevices = await reqJson(baseUrl, 'GET', '/api/v1/partner/devices', { token: techToken });
    assert.equal(techDevices.status, 200);

    // Técnico NÃO PODE comprar créditos, emitir licença, editar White Label ou cadastrar APK -> 403!
    const techBuy = await reqJson(baseUrl, 'POST', '/api/v1/partner/credits/purchase', {
      token: techToken,
      body: { amount: 5, idempotency_key: 'tech-forbidden-1' },
    });
    assert.equal(techBuy.status, 403);
    assert.equal(techBuy.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    const techLic = await reqJson(baseUrl, 'POST', '/api/v1/partner/licenses', {
      token: techToken,
      body: { device_id: alphaDeviceId, plan_type: 'MONTHLY' },
    });
    assert.equal(techLic.status, 403);

    const techProfile = await reqJson(baseUrl, 'POST', '/api/v1/partner/profiles', {
      token: techToken,
      body: { name: 'Tentativa Tech', display_brand: 'Tech' },
    });
    assert.equal(techProfile.status, 403);

    // [B-06] MFA setup retorna tanto otpauth_uri quanto otpauth_url
    const mfaSetup = await reqJson<{ secret: string; otpauth_uri: string; otpauth_url: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/mfa/setup',
      { token: betaToken },
    );
    assert.equal(mfaSetup.status, 200);
    assert.ok(mfaSetup.json.data?.otpauth_uri.startsWith('otpauth://totp/'));
    assert.equal(mfaSetup.json.data?.otpauth_url, mfaSetup.json.data?.otpauth_uri);

    // [B-13] Fail-fast em NODE_ENV=production quando segredos default estiverem ativos
    assert.throws(
      () => loadConfig({ nodeEnv: 'production' }),
      /FAIL-FAST DE SEGURANÇA/,
      '[B-13] NODE_ENV=production com segredos default deve lançar erro fatal',
    );

    const validProdCfg = loadConfig({
      nodeEnv: 'production',
      jwtSecret: 'prod_jwt_secret_64_chars_super_aleatorio_seguro_0000000000000001',
      jwtRefreshSecret: 'prod_jwt_refresh_secret_64_chars_aleatorio_seguro_00000000000002',
      passwordPepper: 'prod_password_pepper_64_chars_aleatorio_seguro_00000000000000003',
      policyHmacSecret: 'prod_policy_hmac_secret_64_chars_aleatorio_seguro_00000000000004',
      commandHmacSecret: 'prod_command_hmac_secret_64_chars_aleatorio_seguro_0000000000005',
      fileUrlSecret: 'prod_file_url_secret_64_chars_aleatorio_seguro_00000000000000006',
    });
    assert.equal(validProdCfg.seedEnabled, false, '[B-13] SEED_ENABLED deve ser false por padrão em production');
  });

  it('11) [v2.1 Clean On-Device] cleaner_policy em /device/config, RUN_DEVICE_CLEAN HMAC, clean-report com alertas/resolução e clean-history multi-tenant 404', async () => {
    assert.equal(ON_DEVICE_CLEANER_POLICY.policy_version, '4.1.0');
    assert.ok(ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages.includes('com.shzhtxcz.txbox'));

    // 11a) GET /api/v1/device/config entrega cleaner_policy sem alterar política Smart VPN
    const cfgRes = await reqJson<{
      protected_packages: string[];
      cleaner_policy: {
        policy_version: string;
        strict_safe_only_default: boolean;
        always_preserve_authorized_tv_app: boolean;
        safe_whitelist_packages: string[];
        known_risk_packages: string[];
        known_risk_prefixes: string[];
        high_risk_permissions: string[];
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(cfgRes.status, 200);
    const cp = cfgRes.json.data!.cleaner_policy;
    assert.equal(cp.policy_version, '4.1.0');
    assert.equal(cp.strict_safe_only_default, true);
    assert.equal(cp.always_preserve_authorized_tv_app, true);
    assert.ok(cp.safe_whitelist_packages.includes('com.alphatv.ultraplayer'), 'App TV autorizado do dispositivo deve estar na safe_whitelist_packages');
    assert.ok(cp.safe_whitelist_packages.includes('com.google.android.youtube.tv'));
    assert.ok(cp.safe_whitelist_packages.includes('com.android.vpndialogs'));
    assert.ok(cp.known_risk_packages.includes('com.shzhtxcz.txbox'));
    assert.ok(cp.known_risk_prefixes.includes('com.shzhtxcz.'));
    assert.ok(cp.high_risk_permissions.includes('android.permission.BIND_ACCESSIBILITY_SERVICE'));
    // Regra Smart VPN intacta (Netflix/YouTube continuam 100% fora da VPN!)
    assert.ok(cfgRes.json.data!.protected_packages.includes('com.netflix.mediaclient'));
    assert.ok(cfgRes.json.data!.protected_packages.includes('com.google.android.youtube.tv'));

    // 11b) Envio, entrega HMAC e ACK do 14º comando remoto RUN_DEVICE_CLEAN
    const cleanCmdRes = await reqJson<{ id: string; command_type: string; nonce: string; signature: string; expires_at: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'RUN_DEVICE_CLEAN', payload: { strict_safe_only: true } },
      },
    );
    assert.equal(cleanCmdRes.status, 201);
    assert.equal(cleanCmdRes.json.data?.command_type, 'RUN_DEVICE_CLEAN');

    const hbRes = await reqJson<{
      pending_commands: Array<{
        id: string;
        tenant_id: string;
        device_id: string;
        command_type: string;
        payload_json: string;
        nonce: string;
        signature: string;
        expires_at: string;
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hbRes.status, 200);
    const deliveredCleanCmd = (hbRes.json.data?.pending_commands ?? []).find(
      (c) => c.id === cleanCmdRes.json.data!.id,
    );
    assert.ok(deliveredCleanCmd, 'Comando RUN_DEVICE_CLEAN deve ser entregue no heartbeat');
    assert.equal(
      deliveredCleanCmd!.signature,
      signRemoteCommand(
        {
          id: deliveredCleanCmd!.id,
          tenant_id: deliveredCleanCmd!.tenant_id,
          device_id: deliveredCleanCmd!.device_id,
          command_type: deliveredCleanCmd!.command_type,
          payload_json: deliveredCleanCmd!.payload_json,
          nonce: deliveredCleanCmd!.nonce,
          expires_at: deliveredCleanCmd!.expires_at,
        },
        deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
      ),
    );
    const cleanAck = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/device/commands/${deliveredCleanCmd!.id}/ack`,
      {
        token: alphaDeviceToken,
        body: {
          nonce: deliveredCleanCmd!.nonce,
          signature: deliveredCleanCmd!.signature,
          status: 'EXECUTED',
          result: { started_clean: true },
        },
      },
    );
    assert.equal(cleanAck.status, 200);

    // 11c) POST /api/v1/device/clean-report COM ameaça pendente + dropper -> FIRMWARE_RISK + cria alerta DEVICE_RISK_APPS_REMAINING
    const dirtyReport = await reqJson<{
      report_id: string;
      health_status: string;
      alert_action: string;
      recorded_at: string;
    }>(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'GUIDED_USER_UNINSTALL',
        triggered_by: 'REMOTE_COMMAND',
        total_apps_scanned: 48,
        safe_apps_preserved: 21,
        threats_detected: 3,
        threats_removed: 1,
        system_droppers_detected: 1,
        background_processes_killed: 9,
        freed_cache_mb: 142.5,
        ram_before_mb: 210,
        ram_after_mb: 480,
        duration_ms: 4250,
        removed_packages: ['com.cleanmaster.mguard'],
        remaining_risk_packages: ['com.mxq.adservice'],
        system_dropper_packages: ['com.shzhtxcz.txbox'],
        preserved_safe_packages: ['com.alphatv.ultraplayer', 'com.google.android.youtube.tv'],
      },
    });
    assert.equal(dirtyReport.status, 201);
    assert.equal(dirtyReport.json.data?.health_status, 'FIRMWARE_RISK');
    assert.equal(dirtyReport.json.data?.alert_action, 'CREATED_OR_UPDATED');

    // Confere alerta aberto DEVICE_RISK_APPS_REMAINING + enriquecimento nas listagens partner e master
    const alertsAfterDirty = await reqJson<Array<{ category: string; severity: string; status: string; device_id: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/alerts',
      { token: alphaToken },
    );
    const riskAlert = (alertsAfterDirty.json.data ?? []).find(
      (a) => a.category === 'DEVICE_RISK_APPS_REMAINING' && a.device_id === alphaDeviceId,
    );
    assert.ok(riskAlert, 'Alerta DEVICE_RISK_APPS_REMAINING deve ser criado automaticamente');
    assert.equal(riskAlert!.status, 'OPEN');
    assert.equal(riskAlert!.severity, 'CRITICAL');

    const partnerDevicesDirty = await reqJson<
      Array<{ id: string; clean_health_status: string; last_clean_at: string | null; remaining_risk_count: number }>
    >(baseUrl, 'GET', '/api/v1/partner/devices', { token: alphaToken });
    const alphaDevDirty = (partnerDevicesDirty.json.data ?? []).find((d) => d.id === alphaDeviceId);
    assert.equal(alphaDevDirty?.clean_health_status, 'FIRMWARE_RISK');
    assert.equal(alphaDevDirty?.remaining_risk_count, 2);
    assert.ok(alphaDevDirty?.last_clean_at);

    const masterDevicesDirty = await reqJson<
      Array<{ id: string; clean_health_status: string; remaining_risk_count: number }>
    >(baseUrl, 'GET', '/api/v1/master/devices', { token: masterToken });
    const masterDevDirty = (masterDevicesDirty.json.data ?? []).find((d) => d.id === alphaDeviceId);
    assert.equal(masterDevDirty?.clean_health_status, 'FIRMWARE_RISK');
    assert.equal(masterDevDirty?.remaining_risk_count, 2);

    // 11d) POST /api/v1/device/clean-report LIMPO -> CLEAN + RESOLVE automaticamente o alerta aberto!
    const cleanReport = await reqJson<{
      report_id: string;
      health_status: string;
      alert_action: string;
      recorded_at: string;
    }>(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'DEVICE_OWNER_SILENT',
        triggered_by: 'USER_CLICK',
        total_apps_scanned: 45,
        safe_apps_preserved: 21,
        threats_detected: 1,
        threats_removed: 1,
        system_droppers_detected: 0,
        background_processes_killed: 5,
        freed_cache_mb: 88.25,
        ram_before_mb: 310,
        ram_after_mb: 590,
        duration_ms: 2100,
        removed_packages: ['com.mxq.adservice'],
        remaining_risk_packages: [],
        system_dropper_packages: [],
        preserved_safe_packages: ['com.alphatv.ultraplayer', 'com.google.android.youtube.tv'],
      },
    });
    assert.equal(cleanReport.status, 201);
    assert.equal(cleanReport.json.data?.health_status, 'CLEAN');
    assert.equal(cleanReport.json.data?.alert_action, 'RESOLVED');

    const alertsAfterClean = await reqJson<Array<{ category: string; status: string; device_id: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/alerts',
      { token: alphaToken },
    );
    const resolvedAlert = (alertsAfterClean.json.data ?? []).find(
      (a) => a.category === 'DEVICE_RISK_APPS_REMAINING' && a.device_id === alphaDeviceId,
    );
    assert.equal(resolvedAlert?.status, 'RESOLVED', 'Alerta DEVICE_RISK_APPS_REMAINING deve ser resolvido automaticamente quando aparelho ficar limpo');

    // 11e) Histórico de limpeza Partner & Master + isolamento Multi-Tenant 404 para Beta!
    const partnerHist = await reqJson<{
      device_id: string;
      health_status: string;
      last_clean_at: string;
      total_cleans: number;
      total_threats_removed: number;
      total_freed_mb: number;
      latest_report: { report_id: string; mode: string } | null;
      history: Array<{ report_id: string }>;
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${alphaDeviceId}/clean-history`, {
      token: alphaToken,
    });
    assert.equal(partnerHist.status, 200);
    assert.equal(partnerHist.json.data?.health_status, 'CLEAN');
    assert.equal(partnerHist.json.data?.total_cleans, 2);
    assert.equal(partnerHist.json.data?.total_threats_removed, 2);
    assert.equal(partnerHist.json.data?.total_freed_mb, 230.75);
    assert.equal(partnerHist.json.data?.latest_report?.report_id, cleanReport.json.data!.report_id);
    assert.equal(partnerHist.json.data?.history.length, 2);

    const masterHist = await reqJson<{ device_id: string; total_cleans: number }>(
      baseUrl,
      'GET',
      `/api/v1/master/devices/${alphaDeviceId}/clean-history`,
      { token: masterToken },
    );
    assert.equal(masterHist.status, 200);
    assert.equal(masterHist.json.data?.total_cleans, 2);

    // Cross-tenant: Beta tenta ler histórico do aparelho do Alpha -> HTTP 404!
    const crossHist = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}/clean-history`,
      { token: betaToken },
    );
    assert.equal(crossHist.status, 404, 'Acesso cross-tenant a clean-history DEVE retornar 404');

    // 11f) [#149 BLOQUEADOR] POST & GET /api/v1/master/devices/:id/commands (201 + audit_logs + 404 inexistente)
    const masterCmd = await reqJson<{ id: string; command_type: string; signature: string; nonce: string }>(
      baseUrl,
      'POST',
      `/api/v1/master/devices/${alphaDeviceId}/commands`,
      {
        token: masterToken,
        body: {
          command_type: 'RUN_DEVICE_CLEAN',
          payload: { strict_safe_only: true },
          justification: 'Limpeza disparada pelo Painel Master',
        },
      },
    );
    assert.equal(masterCmd.status, 201);
    assert.equal(masterCmd.json.data?.command_type, 'RUN_DEVICE_CLEAN');
    assert.ok(masterCmd.json.data?.signature);

    const masterCmdList = await reqJson<Array<{ id: string }>>(
      baseUrl,
      'GET',
      `/api/v1/master/devices/${alphaDeviceId}/commands`,
      { token: masterToken },
    );
    assert.equal(masterCmdList.status, 200);
    assert.ok((masterCmdList.json.data ?? []).some((c) => c.id === masterCmd.json.data!.id));

    const masterCmdMissing = await reqJson(
      baseUrl,
      'POST',
      '/api/v1/master/devices/device-inexistente-999/commands',
      {
        token: masterToken,
        body: { command_type: 'RUN_DEVICE_CLEAN' },
      },
    );
    assert.equal(masterCmdMissing.status, 404);

    const auditAfterMasterCmd = await reqJson<Array<{ action: string; entity_id: string }>>(
      baseUrl,
      'GET',
      '/api/v1/master/audit-logs',
      { token: masterToken },
    );
    assert.ok(
      (auditAfterMasterCmd.json.data ?? []).some(
        (a) => a.action === 'MASTER_SEND_REMOTE_COMMAND' && a.entity_id === masterCmd.json.data!.id,
      ),
      'POST /master/devices/:id/commands deve gravar MASTER_SEND_REMOTE_COMMAND em audit_logs',
    );

    // 11g) [#149 ATENÇÃO 1 & 2] Métricas negativas rejeitadas (400) + system_droppers_detected > 0 sem array cria alerta CRITICAL!
    const negMetric1 = await reqJson(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'CACHE_AND_PROCESS_ONLY',
        triggered_by: 'USER_CLICK',
        threats_removed: -1,
      },
    });
    assert.equal(negMetric1.status, 400);

    const negMetric2 = await reqJson(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'CACHE_AND_PROCESS_ONLY',
        triggered_by: 'USER_CLICK',
        safe_apps_preserved: -2,
      },
    });
    assert.equal(negMetric2.status, 400);

    const negMetric3 = await reqJson(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'CACHE_AND_PROCESS_ONLY',
        triggered_by: 'USER_CLICK',
        system_droppers_detected: -1,
      },
    });
    assert.equal(negMetric3.status, 400);

    const countOnlyDropper = await reqJson<{
      health_status: string;
      alert_action: string;
      remaining_risk_count: number;
    }>(baseUrl, 'POST', '/api/v1/device/clean-report', {
      token: alphaDeviceToken,
      body: {
        mode: 'CACHE_AND_PROCESS_ONLY',
        triggered_by: 'USER_CLICK',
        system_droppers_detected: 1,
        system_dropper_packages: [],
        remaining_risk_packages: [],
      },
    });
    assert.equal(countOnlyDropper.status, 201);
    assert.equal(countOnlyDropper.json.data?.health_status, 'FIRMWARE_RISK');
    assert.equal(countOnlyDropper.json.data?.alert_action, 'CREATED_OR_UPDATED');
    assert.equal(countOnlyDropper.json.data?.remaining_risk_count, 1);
  });

  it('12) [v3.0 Comercial Completo] Fix Date HMAC, AES-256-GCM, PIX EMV CRC16, quick-upload APK, Plano Fixo 100 clientes, Clientes v3/DELETE, Lock/Unlock, Mensagens, Webhook PIX, White Label Carrossel e /device/config v3.0', async () => {
    // 12a) Fix crítico PG16: Date vs ISO string no HMAC produz assinatura IDÊNTICA
    const fixedDate = new Date('2026-12-01T15:30:45.123Z');
    const fixedIso = toIsoStringSafe(fixedDate);
    assert.equal(fixedIso, '2026-12-01T15:30:45.123Z');

    const sigFromString = signRemoteCommand(
      {
        id: 'cmd-1',
        tenant_id: 't-1',
        device_id: 'd-1',
        command_type: 'LOCK_LAUNCHER',
        payload_json: '{"locked":true}',
        nonce: 'n-1',
        expires_at: fixedIso,
      },
      'secret-pg-test',
    );
    const sigFromDate = signRemoteCommand(
      {
        id: 'cmd-1',
        tenant_id: 't-1',
        device_id: 'd-1',
        command_type: 'LOCK_LAUNCHER',
        payload_json: '{"locked":true}',
        nonce: 'n-1',
        expires_at: fixedDate,
      },
      'secret-pg-test',
    );
    assert.equal(sigFromDate, sigFromString, 'signRemoteCommand deve normalizar Date igual a ISO string');

    const policyCanonicalFromDate = buildCanonicalInputFromPolicyRow({
      id: 'p-1',
      tenant_id: 't-1',
      device_id: 'd-1',
      application_id: 'a-1',
      package_name: 'com.alphatv.player',
      cert_sha256: 'AABB',
      mode: 'STRICT_ALLOWLIST_ON_DEMAND',
      allowed_endpoints_json: '[]',
      diagnostic_profile_json: '{}',
      policy_version: 1,
      policy_signature: '',
      enabled: true,
      valid_until: fixedDate,
      updated_at: fixedDate,
    });
    assert.equal(policyCanonicalFromDate.valid_until_epoch_ms, fixedDate.getTime());

    // 12b) Criptografia AES-256-GCM com IV aleatório
    const enc1 = encryptSensitive('MinhaSenhaTV#2026', app.config.passwordPepper);
    const enc2 = encryptSensitive('MinhaSenhaTV#2026', app.config.passwordPepper);
    assert.notEqual(enc1, enc2, 'IV aleatório deve gerar ciphertexts distintos');
    assert.ok(enc1.startsWith('aes256gcm$'));
    assert.ok(!enc1.includes('MinhaSenhaTV'));
    assert.equal(decryptSensitive(enc1, app.config.passwordPepper), 'MinhaSenhaTV#2026');
    assert.equal(decryptSensitive(`${enc1}corrompido`, app.config.passwordPepper), null);

    // 12c) Gerador oficial PIX EMVCo BR Code (CRC16-CCITT 0x1021)
    const brcode = generatePixBrCode({
      pixKey: '+5511999990001',
      merchantName: 'Alpha TV São Paulo',
      merchantCity: 'São Paulo',
      amountBrl: 35.5,
      txid: 'CLI001ABC',
    });
    assert.ok(brcode.startsWith('000201'));
    assert.ok(brcode.includes('BR.GOV.BCB.PIX'));
    assert.ok(brcode.includes('5303986'));
    assert.ok(brcode.includes('540535.50'));
    assert.ok(brcode.includes('5802BR'));
    assert.equal(verifyPixBrCodeCrc(brcode), true, 'CRC16-CCITT do BR Code PIX deve ser válido');
    const badLastChar = brcode.endsWith('0') ? '1' : '0';
    assert.equal(verifyPixBrCodeCrc(`${brcode.slice(0, -1)}${badLastChar}`), false);

    // 12d) Parser binário real AXML + quick-upload APK em 1 passo (Partner + Master)
    const apkBytes = loadOrBuildTestApkBytes();
    const parsedApk = parseApkBinary(apkBytes);
    assert.equal(parsedApk.packageName, 'com.tvguard.launcher', 'Parser AXML deve extrair package_name real do APK');
    assert.ok((parsedApk.versionCode ?? 0) > 0, 'Parser AXML deve extrair versionCode real');
    assert.ok(parsedApk.versionName, 'Parser AXML deve extrair versionName real');

    // quick-upload com vpn_eligible=true em pacote protegido (com.tvguard.launcher) DEVE ser bloqueado com 422!
    const formBlocked = new FormData();
    formBlocked.append('name', 'Tentativa VPN Protegido');
    formBlocked.append('vpn_eligible', 'true');
    formBlocked.append(
      'file',
      new Blob([apkBytes], { type: 'application/vnd.android.package-archive' }),
      'tvguard-launcher-v2.0.1-release.apk',
    );
    const blockedQuick = await fetch(`${baseUrl}/api/v1/partner/applications/quick-upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaToken}` },
      body: formBlocked,
    });
    assert.equal(blockedQuick.status, 422, 'quick-upload deve manter Regra Absoluta Smart VPN (422)');

    // quick-upload comercial válido em 1 passo (Partner) + Master quick-upload
    const formOk = new FormData();
    formOk.append('name', 'Meu App TV Comercial');
    formOk.append('package_name', 'com.alphatv.quickapp');
    formOk.append('vpn_eligible', 'false');
    formOk.append('set_as_default_tv', 'true');
    formOk.append('changelog', 'Upload rápido 1 passo');
    formOk.append(
      'file',
      new Blob([apkBytes], { type: 'application/vnd.android.package-archive' }),
      'meu-app-tv-v3.apk',
    );
    const quickOkResp = await fetch(`${baseUrl}/api/v1/partner/applications/quick-upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaToken}` },
      body: formOk,
    });
    assert.equal(quickOkResp.status, 201);
    const quickOkJson = (await quickOkResp.json()) as ApiEnvelope<{
      application: { id: string; name: string; package_name: string };
      version: { version_code: number; version_name: string; sha256: string; size_bytes: number };
      download_url: string;
    }>;
    assert.equal(quickOkJson.data?.application.package_name, 'com.alphatv.quickapp');
    assert.equal(quickOkJson.data?.version.sha256, sha256Hex(apkBytes));
    assert.ok(quickOkJson.data?.download_url.includes('/api/v1/files/'));

    const formMasterQuick = new FormData();
    formMasterQuick.append('name', 'Master Quick APK');
    formMasterQuick.append(
      'file',
      new Blob([apkBytes], { type: 'application/vnd.android.package-archive' }),
      'tvguard-launcher-v2.0.1-release.apk',
    );
    const masterQuickResp = await fetch(`${baseUrl}/api/v1/master/applications/quick-upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
      body: formMasterQuick,
    });
    assert.equal(masterQuickResp.status, 201);

    // 12e) Plano Fixo do Revendedor (R$ 100/mês · limite max_clients = 2 para testar cota 409!)
    const fixedTenantRes = await reqJson<{ id: string; slug: string; billing_mode: string; max_clients: number }>(
      baseUrl,
      'POST',
      '/api/v1/master/tenants',
      {
        token: masterToken,
        body: {
          name: 'Revenda Plano Fixo Ltda',
          owner_email: 'fixo@revenda.local',
          owner_password: 'Fixo@User2026!',
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 2,
          initial_credits: 0,
        },
      },
    );
    assert.equal(fixedTenantRes.status, 201);
    assert.equal(fixedTenantRes.json.data?.billing_mode, 'FIXED_PLAN');
    assert.equal(fixedTenantRes.json.data?.max_clients, 2);

    const fixoLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'fixo@revenda.local', password: 'Fixo@User2026!' },
    });
    const fixoToken = fixoLogin.json.data!.access_token;

    const planRes = await reqJson<{ billing_mode: string; plan_price_brl: number; max_clients: number; remaining_slots: number }>(
      baseUrl,
      'GET',
      '/api/v1/partner/plan',
      { token: fixoToken },
    );
    assert.equal(planRes.status, 200);
    assert.equal(planRes.json.data?.plan_price_brl, 100);
    assert.equal(planRes.json.data?.remaining_slots, 2);

    // Cadastra cliente 1 com vencimento recorrente + dados protegidos criptografados AES-256-GCM
    const c1 = await reqJson<{
      id: string;
      billing_due_day: number;
      next_due_date: string;
      due_status: string;
      tv_username: string;
      tv_password: string;
      protected_doc: string;
      has_protected_data: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: fixoToken,
      body: {
        full_name: 'Maria Oliveira',
        phone: '+5511977776666',
        billing_due_day: 10,
        monthly_price_brl: 40,
        show_due_date_on_tv: true,
        tv_username: 'maria_tv01',
        tv_password: 'SegredoMaria#99',
        protected_doc: '123.456.789-00',
      },
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.json.data?.billing_due_day, 10);
    assert.ok(c1.json.data?.next_due_date, 'next_due_date deve ser calculado automaticamente a partir de billing_due_day');
    assert.equal(c1.json.data?.tv_password, 'SegredoMaria#99');
    assert.equal(c1.json.data?.protected_doc, '123.456.789-00');
    assert.equal(c1.json.data?.has_protected_data, true);

    // Confirma que no banco a senha NÃO está em texto puro!
    const rawCustomerRow = await app.db.queryOne<{ tv_password_enc: string; protected_doc_enc: string }>(
      'SELECT tv_password_enc, protected_doc_enc FROM customers WHERE id = ?',
      [c1.json.data!.id],
    );
    assert.ok(rawCustomerRow?.tv_password_enc.startsWith('aes256gcm$'));
    assert.ok(!rawCustomerRow?.tv_password_enc.includes('SegredoMaria'));
    assert.ok(!rawCustomerRow?.protected_doc_enc.includes('123.456.789'));

    // Cadastra cliente 2 -> OK; cliente 3 -> 409 PLAN_CLIENT_LIMIT_REACHED!
    const c2 = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: fixoToken,
      body: { name: 'Carlos Segundo' },
    });
    assert.equal(c2.status, 201);
    const c3Blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: fixoToken,
      body: { name: 'Terceiro Estourando Limite' },
    });
    assert.equal(c3Blocked.status, 409);
    assert.equal(c3Blocked.json.error?.code, 'PLAN_CLIENT_LIMIT_REACHED');

    // Mesmo com 0 créditos avulsos, revendedor FIXED_PLAN provisiona TV e emite licença MONTHLY sem bloqueio!
    const fixoEnrTok = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: fixoToken,
        body: { customer_id: c1.json.data!.id, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(fixoEnrTok.status, 201);

    const fixoDevEnroll = await reqJson<{ device_id: string; device_token: string; license: { status: string } }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: fixoEnrTok.json.data!.enrollment_token,
          device_public_key: 'ed25519_pub_fixo_0000000000000001',
          wg_public_key: 'wg_pub_fixo_00000000000000000001=',
          hardware: { model: 'MXQ Fixo 4K' },
        },
      },
    );
    assert.equal(fixoDevEnroll.status, 201);
    const fixoDevId = fixoDevEnroll.json.data!.device_id;
    const fixoDevToken = fixoDevEnroll.json.data!.device_token;

    // 12f) PIX Config + White Label Carrossel + Apps da Frente + Trava + Mensagem Direta + /device/config v3.0
    const pixPut = await reqJson<{
      enabled: boolean;
      webhook_url: string;
      webhook_token: string;
      sample_brcode: string;
    }>(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: fixoToken,
      body: {
        enabled: true,
        pix_key: '11988887777',
        pix_key_type: 'PHONE',
        merchant_name: 'Revenda Fixo TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 40,
        show_pix_on_tv: true,
        support_whatsapp: '11988887777',
        auto_unlock_on_payment: true,
      },
    });
    assert.equal(pixPut.status, 200);
    assert.equal(verifyPixBrCodeCrc(pixPut.json.data!.sample_brcode), true);
    const fixoWebhookToken = pixPut.json.data!.webhook_token;

    const wlPut = await reqJson<{ carousel_slides: unknown[]; front_shortcuts: unknown[] }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      {
        token: fixoToken,
        body: {
          display_brand: 'Revenda Fixo HD',
          support_whatsapp: '11988887777',
          show_pix_on_tv: true,
          show_due_date_on_tv: true,
          carousel_slides: [
            { id: 's1', type: 'WHATSAPP', badge: 'ATENDIMENTO', title: 'Suporte Rápido', subtitle: 'WhatsApp 24h', duration_sec: 8, enabled: true },
            { id: 's2', type: 'PIX', badge: 'PAGAMENTO PIX', title: 'Pague pelo QR Code', subtitle: 'Liberação automática', duration_sec: 10, enabled: true },
          ],
          front_shortcuts: [
            { id: 'yt', label: 'YouTube', subtitle: 'Vídeos', package_name: 'com.google.android.youtube.tv', icon_type: 'YOUTUBE', enabled: true },
            { id: 'nf', label: 'Netflix', subtitle: 'Séries', package_name: 'com.netflix.ninja', icon_type: 'NETFLIX', enabled: true },
            { id: 'cl', label: 'Limpar TV', subtitle: 'Otimizar', package_name: 'internal://clean', icon_type: 'CLEAN', enabled: true },
          ],
        },
      },
    );
    assert.equal(wlPut.status, 200);
    assert.equal(wlPut.json.data?.carousel_slides.length, 2);
    assert.equal(wlPut.json.data?.front_shortcuts.length, 3);

    // Envia mensagem direta na TV + Trava a TV
    const msgRes = await reqJson<{ direct_message: { id: string; title: string } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${fixoDevId}/message`,
      {
        token: fixoToken,
        body: { title: 'Lembrete Amigável', body: 'Sua mensalidade vence dia 10!', show_qr: true, qr_mode: 'PIX' },
      },
    );
    assert.equal(msgRes.status, 201);

    const lockRes = await reqJson<{ launcher_locked: boolean; command: { command_type: string } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${fixoDevId}/lock`,
      {
        token: fixoToken,
        body: { message: 'Mensalidade em aberto. Escaneie o PIX para liberar na hora!' },
      },
    );
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.json.data?.launcher_locked, true);
    assert.equal(lockRes.json.data?.command.command_type, 'LOCK_LAUNCHER');

    // Confere GET /api/v1/device/config v3.0 completo!
    const cfgV3 = await reqJson<{
      customer_billing: { show_due_date_on_tv: boolean; billing_due_day: number; due_label: string };
      pix_payment: { enabled: boolean; show_pix_on_tv: boolean; brcode_payload: string };
      carousel_slides: Array<{ type: string; qr_content: string | null }>;
      front_shortcuts: Array<{ package_name: string }>;
      launcher_lock: { locked: boolean; message: string; pix_brcode: string };
      direct_message: { id: string; title: string; body: string } | null;
      protected_packages: string[];
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: fixoDevToken });
    assert.equal(cfgV3.status, 200);
    assert.equal(cfgV3.json.data?.customer_billing.show_due_date_on_tv, true);
    assert.equal(cfgV3.json.data?.customer_billing.billing_due_day, 10);
    assert.equal(cfgV3.json.data?.pix_payment.enabled, true);
    assert.equal(verifyPixBrCodeCrc(cfgV3.json.data!.pix_payment.brcode_payload), true);
    assert.equal(cfgV3.json.data?.carousel_slides.length, 2);
    assert.ok(cfgV3.json.data?.carousel_slides[0]?.qr_content?.startsWith('https://wa.me/55'));
    assert.equal(verifyPixBrCodeCrc(cfgV3.json.data!.carousel_slides[1]!.qr_content!), true);
    assert.equal(cfgV3.json.data?.front_shortcuts.length, 3);
    assert.equal(cfgV3.json.data?.launcher_lock.locked, true);
    assert.equal(verifyPixBrCodeCrc(cfgV3.json.data!.launcher_lock.pix_brcode), true);
    assert.equal(cfgV3.json.data?.direct_message?.id, msgRes.json.data!.direct_message.id);
    assert.ok(cfgV3.json.data?.protected_packages.includes('com.netflix.ninja'), 'Smart VPN preservada intacta');

    // 12g) Gera cobrança PIX + Webhook PIX confirma pagamento, renova vencimento +1 mês e DESTRAVA TV automaticamente!
    const chargeRes = await reqJson<{ id: string; txid: string; brcode_payload: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/customers/${c1.json.data!.id}/pix-charge`,
      { token: fixoToken, body: { device_id: fixoDevId } },
    );
    assert.equal(chargeRes.status, 201);
    assert.equal(verifyPixBrCodeCrc(chargeRes.json.data!.brcode_payload), true);

    // Webhook com token inválido -> 401
    const badWh = await reqJson(baseUrl, 'POST', `/api/v1/webhooks/pix/${fixedTenantRes.json.data!.slug}`, {
      headers: { 'X-Pix-Webhook-Token': 'token-errado' },
      body: { txid: chargeRes.json.data!.txid },
    });
    assert.equal(badWh.status, 401);

    // Webhook válido -> marca PAID, avança next_due_date e destrava TV!
    const goodWh = await reqJson<{
      webhook_accepted: boolean;
      next_due_date: string;
      unlocked_devices_count: number;
    }>(baseUrl, 'POST', `/api/v1/webhooks/pix/${fixedTenantRes.json.data!.slug}`, {
      headers: { 'X-Pix-Webhook-Token': fixoWebhookToken },
      body: { txid: chargeRes.json.data!.txid, amount_brl: 40, payer_name: 'Maria Oliveira PIX' },
    });
    assert.equal(goodWh.status, 200);
    assert.equal(goodWh.json.data?.webhook_accepted, true);
    assert.equal(goodWh.json.data?.unlocked_devices_count, 1, 'Webhook PIX deve destravar TV travada automaticamente');
    assert.ok(Date.parse(goodWh.json.data!.next_due_date) > Date.parse(c1.json.data!.next_due_date));

    const paymentsList = await reqJson<{ summary: { paid_count: number; paid_total_brl: number }; payments: unknown[] }>(
      baseUrl,
      'GET',
      '/api/v1/partner/payments',
      { token: fixoToken },
    );
    assert.equal(paymentsList.status, 200);
    assert.equal(paymentsList.json.data?.summary.paid_count, 1);
    assert.equal(paymentsList.json.data?.summary.paid_total_brl, 40);

    // 12h) DELETE customer com ?lock_devices=true trava TVs vinculadas, remove cliente e libera vaga no plano!
    const delRes = await reqJson<{ deleted: boolean; locked_devices_count: number }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/customers/${c1.json.data!.id}?lock_devices=true`,
      { token: fixoToken },
    );
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.data?.deleted, true);
    assert.equal(delRes.json.data?.locked_devices_count, 1);

    const cfgAfterDel = await reqJson<{ launcher_lock: { locked: boolean } }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: fixoDevToken },
    );
    assert.equal(cfgAfterDel.json.data?.launcher_lock.locked, true);

    // Master destrava TV + grava audit_log
    const masterUnlock = await reqJson<{ launcher_locked: boolean }>(
      baseUrl,
      'POST',
      `/api/v1/master/devices/${fixoDevId}/unlock`,
      { token: masterToken, body: { justification: 'Teste unlock Master v3.0' } },
    );
    assert.equal(masterUnlock.status, 200);
    assert.equal(masterUnlock.json.data?.launcher_locked, false);
  });

  it('13) [Regressões Auditoria #181] B-01 (LOCK/UNLOCK via /commands), B-02 (canonicalização front_shortcuts), B-04 (webhook cross-tenant 404), A-02 (omissão *_enc em /master/customers), A-03 (confirm cross-tenant 404 + security_event) e A-05 (Math.round em vpn-servers)', async () => {
    // B-01: LOCK_LAUNCHER e UNLOCK_LAUNCHER emitidos via POST /partner/devices/:id/commands
    // DEVEM atualizar devices.launcher_locked imediatamente para /device/config não reverter a trava!
    const lockCmd = await reqJson<{ id: string; command_type: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: {
          command_type: 'LOCK_LAUNCHER',
          payload: { message: 'Trava via modal 16 comandos (B-01)' },
        },
      },
    );
    assert.equal(lockCmd.status, 201);
    assert.equal(lockCmd.json.data?.command_type, 'LOCK_LAUNCHER');

    const cfgLockedViaCmd = await reqJson<{ launcher_lock: { locked: boolean; message: string } }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: alphaDeviceToken },
    );
    assert.equal(cfgLockedViaCmd.status, 200);
    assert.equal(cfgLockedViaCmd.json.data?.launcher_lock.locked, true, 'B-01: /device/config deve refletir LOCK_LAUNCHER');
    assert.equal(cfgLockedViaCmd.json.data?.launcher_lock.message, 'Trava via modal 16 comandos (B-01)');

    const unlockCmd = await reqJson<{ id: string; command_type: string }>(
      baseUrl,
      'POST',
      `/api/v1/master/devices/${alphaDeviceId}/commands`,
      {
        token: masterToken,
        body: {
          command_type: 'UNLOCK_LAUNCHER',
          justification: 'Destrava via modal 16 comandos Master (B-01)',
        },
      },
    );
    assert.equal(unlockCmd.status, 201);
    const cfgUnlockedViaCmd = await reqJson<{ launcher_lock: { locked: boolean } }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: alphaDeviceToken },
    );
    assert.equal(cfgUnlockedViaCmd.json.data?.launcher_lock.locked, false, 'B-01: /device/config deve refletir UNLOCK_LAUNCHER');

    // B-02: Canonicalização de front_shortcuts (clean/apps -> cleaner/CLEANER/internal://clean e more_apps/MORE_APPS/internal://more_apps)
    const wlCanon = await reqJson<{
      front_shortcuts: Array<{ id: string; icon_type: string; package_name: string }>;
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: alphaToken,
      body: {
        front_shortcuts: [
          { id: 'yt', label: 'YouTube', subtitle: 'Vídeos', package_name: 'com.google.android.youtube.tv', icon_type: 'youtube', enabled: true },
          { id: 'clean', label: 'Limpar TV', subtitle: 'Otimizar', package_name: 'internal:clean', icon_type: 'clean', enabled: true },
          { id: 'apps', label: 'Mais Apps', subtitle: 'Todos', package_name: 'internal:apps', icon_type: 'apps', enabled: true },
        ],
      },
    });
    assert.equal(wlCanon.status, 200);
    const savedClean = wlCanon.json.data?.front_shortcuts.find((s) => s.id === 'cleaner');
    const savedApps = wlCanon.json.data?.front_shortcuts.find((s) => s.id === 'more_apps');
    assert.ok(savedClean, 'B-02: alias clean/internal:clean deve canonicalizar para id=cleaner');
    assert.equal(savedClean!.icon_type, 'CLEANER');
    assert.equal(savedClean!.package_name, 'internal://clean');
    assert.ok(savedApps, 'B-02: alias apps/internal:apps deve canonicalizar para id=more_apps');
    assert.equal(savedApps!.icon_type, 'MORE_APPS');
    assert.equal(savedApps!.package_name, 'internal://more_apps');

    // Remove eventual override de escopo DEVICE (criado no teste 9) para alphaDeviceId herdar o TENANT_DEFAULT salvo acima
    await app.db.execute(
      `UPDATE launcher_profiles SET is_active = ? WHERE tenant_id = ? AND scope = 'DEVICE' AND target_id = ?`,
      [false, 'tenant-alpha-001', alphaDeviceId],
    );

    const cfgCanon = await reqJson<{
      front_shortcuts: Array<{ id: string; icon_type: string; package_name: string }>;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(cfgCanon.status, 200);
    assert.deepEqual(
      cfgCanon.json.data?.front_shortcuts.map((s) => ({
        id: s.id,
        icon_type: s.icon_type,
        package_name: s.package_name,
      })),
      [
        { id: 'yt', icon_type: 'YOUTUBE', package_name: 'com.google.android.youtube.tv' },
        { id: 'cleaner', icon_type: 'CLEANER', package_name: 'internal://clean' },
        { id: 'more_apps', icon_type: 'MORE_APPS', package_name: 'internal://more_apps' },
      ],
    );

    // B-04 + A-03: Webhook PIX rejeita customer_id de outro tenant com HTTP 404 (sem criar pix_payments!)
    // + POST /partner/payments/:id/confirm cross-tenant retorna 404 e grava CROSS_TENANT_ACCESS_ATTEMPT!
    const alphaPixCfg = await reqJson<{ webhook_token: string }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/pix-config',
      {
        token: alphaToken,
        body: { enabled: true, pix_key: '11911112222', pix_key_type: 'PHONE', merchant_name: 'Alpha TV' },
      },
    );
    assert.equal(alphaPixCfg.status, 200);

    const betaCust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'Cliente Exclusivo Beta B04', tv_password: 'SenhaSecretaBeta#1', protected_doc: '999.888.777-66' },
    });
    assert.equal(betaCust.status, 201);

    const alphaSlugRow = await app.db.queryOne<{ slug: string }>('SELECT slug FROM tenants WHERE id = ?', [
      'tenant-alpha-001',
    ]);
    const crossWebhook = await reqJson(baseUrl, 'POST', `/api/v1/webhooks/pix/${alphaSlugRow!.slug}`, {
      headers: { 'X-Pix-Webhook-Token': alphaPixCfg.json.data!.webhook_token },
      body: { customer_id: betaCust.json.data!.id, amount_brl: 50, payer_name: 'Invasor Cross-Tenant' },
    });
    assert.equal(crossWebhook.status, 404, 'B-04: webhook PIX com customer_id de outro tenant DEVE retornar 404');
    const leakedPay = await app.db.queryOne<{ id: string }>(
      'SELECT id FROM pix_payments WHERE customer_id = ? AND tenant_id = ?',
      [betaCust.json.data!.id, 'tenant-alpha-001'],
    );
    assert.equal(leakedPay, null, 'B-04: nenhum pix_payment pode ser inserido para customer_id cross-tenant');

    // A-03: Beta tenta confirmar pagamento PIX pertencente ao Alpha -> 404 + CROSS_TENANT_ACCESS_ATTEMPT
    const alphaCharge = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/customers/${alphaCustomerId}/pix-charge`,
      { token: alphaToken, body: { amount_brl: 35 } },
    );
    assert.equal(alphaCharge.status, 201);
    const secCountBefore = await app.db.queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM security_events WHERE event_type = 'CROSS_TENANT_ACCESS_ATTEMPT'`,
    );
    const crossConfirm = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/payments/${alphaCharge.json.data!.id}/confirm`,
      { token: betaToken },
    );
    assert.equal(crossConfirm.status, 404, 'A-03: confirm cross-tenant DEVE retornar 404');
    const secCountAfter = await app.db.queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM security_events WHERE event_type = 'CROSS_TENANT_ACCESS_ATTEMPT'`,
    );
    assert.ok(
      Number(secCountAfter?.c ?? 0) > Number(secCountBefore?.c ?? 0),
      'A-03: confirm cross-tenant DEVE gravar CROSS_TENANT_ACCESS_ATTEMPT em security_events',
    );

    // A-02: GET /api/v1/master/customers NUNCA deve expor tv_password_enc ou protected_doc_enc
    const masterCusts = await reqJson<Array<Record<string, unknown>>>(
      baseUrl,
      'GET',
      '/api/v1/master/customers',
      { token: masterToken },
    );
    assert.equal(masterCusts.status, 200);
    const betaInMaster = (masterCusts.json.data ?? []).find((c) => c.id === betaCust.json.data!.id);
    assert.ok(betaInMaster, 'Cliente Beta deve aparecer em GET /master/customers');
    assert.equal('tv_password_enc' in betaInMaster!, false, 'A-02: tv_password_enc não deve vazar no JSON');
    assert.equal('protected_doc_enc' in betaInMaster!, false, 'A-02: protected_doc_enc não deve vazar no JSON');
    assert.equal(betaInMaster!.has_protected_data, true);

    // A-05: PATCH /master/vpn-servers/:id arredonda campos INTEGER (latency_ms, priority, etc.)
    const vpsList = await reqJson<Array<{ id: string }>>(baseUrl, 'GET', '/api/v1/master/vpn-servers', {
      token: masterToken,
    });
    const firstVpsId = vpsList.json.data![0]!.id;
    const patchVps = await reqJson<{ latency_ms: number; priority: number; nominal_capacity_devices: number }>(
      baseUrl,
      'PATCH',
      `/api/v1/master/vpn-servers/${firstVpsId}`,
      {
        token: masterToken,
        body: { latency_ms: 17.8, priority: 10.4, nominal_capacity_devices: 120.6 },
      },
    );
    assert.equal(patchVps.status, 200);
    assert.equal(patchVps.json.data?.latency_ms, 18);
    assert.equal(patchVps.json.data?.priority, 10);
    assert.equal(patchVps.json.data?.nominal_capacity_devices, 121);
  });

  it('14) [v3.0.1 Go-Live] Ativação por short_code XXXX-XXXX, download_apk_url, signing_keys isoladas por device_id, VPN policy + LOCK_LAUNCHER + ack derivados e fallback legado', async () => {
    // 14a) POST /api/v1/enrollment/tokens retorna short_code (XXXX-XXXX sem ambiguidade) + download_apk_url v3.0.1
    const tokRes = await reqJson<{
      id: string;
      enrollment_token: string;
      short_code: string;
      download_apk_url: string;
    }>(baseUrl, 'POST', '/api/v1/enrollment/tokens', {
      token: alphaToken,
      body: {
        customer_id: alphaCustomerId,
        tv_app_id: alphaTvAppId,
        plan_type: 'MONTHLY',
      },
    });
    assert.equal(tokRes.status, 201);
    const shortCode = tokRes.json.data!.short_code;
    assert.match(
      shortCode,
      /^\d{6}$/,
      'short_code deve seguir formato numérico rápido de 6 dígitos sem letras (ex.: 482915)',
    );
    assert.ok(
      tokRes.json.data!.download_apk_url.endsWith('/downloads/newlauncher-tv-v5.1.0-release.apk'),
      'download_apk_url deve apontar para o APK v5.1.0',
    );

    // 14b) POST /api/v1/device/enroll aceita short_code numérico com espaços via activation_code e retorna signing_keys isoladas!
    const messyShortCode = `  ${shortCode.slice(0, 3)} ${shortCode.slice(3)}  `;
    const enrollShortRes = await reqJson<{
      device_id: string;
      tenant_id: string;
      device_token: string;
      signing_keys: {
        policy_hmac_secret: string;
        command_hmac_secret: string;
      };
      vpn_policy: {
        policy_id: string;
        policy_version: number;
        device_id: string;
        tenant_id: string;
        mode: string;
        allowed_apps: Array<{
          package_name: string;
          expected_cert_sha256: string;
          vpn_authorized: boolean;
          is_primary_tv: boolean;
          diagnostic_endpoints: string[];
        }>;
        allowed_endpoints: string[];
        issued_at_epoch_ms: number;
        valid_until_epoch_ms: number;
        revoked: boolean;
        policy_signature: string;
      };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: messyShortCode,
        device_public_key: 'ed25519_pub_shortcode_tv_0000000001',
        wg_public_key: 'wg_pub_shortcode_tv_000000000000001=',
        hardware: { model: 'MXQ Pro ShortCode v3.0.1', android_version: '11', api_level: 30 },
      },
    });
    assert.equal(enrollShortRes.status, 201, 'Enroll via short_code normalizado deve retornar 201');
    const shortDevId = enrollShortRes.json.data!.device_id;
    const shortDevToken = enrollShortRes.json.data!.device_token;
    const keys = enrollShortRes.json.data!.signing_keys;
    assert.ok(keys, 'POST /device/enroll deve retornar signing_keys');
    assert.match(keys.policy_hmac_secret, /^[a-f0-9]{64}$/);
    assert.match(keys.command_hmac_secret, /^[a-f0-9]{64}$/);

    // Isolamento criptográfico real por device_id (chaves distintas das do alphaDeviceId e da chave mestra!)
    assert.equal(
      keys.policy_hmac_secret,
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, shortDevId),
    );
    assert.equal(
      keys.command_hmac_secret,
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, shortDevId),
    );
    assert.notEqual(
      keys.policy_hmac_secret,
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, alphaDeviceId),
    );
    assert.notEqual(
      keys.command_hmac_secret,
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
    );
    assert.notEqual(keys.policy_hmac_secret, app.config.policyHmacSecret);
    assert.notEqual(keys.command_hmac_secret, app.config.commandHmacSecret);

    // Reuso do short_code DEVE ser bloqueado com 409!
    const reuseShort = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        short_code: shortCode,
        device_public_key: 'ed25519_pub_shortcode_tv_0000000002',
        wg_public_key: 'wg_pub_shortcode_tv_000000000000002=',
      },
    });
    assert.equal(reuseShort.status, 409, 'Reuso de short_code deve retornar 409');

    // 14c) Política VPN assinada com signing_keys.policy_hmac_secret + session/start aprovado
    const pol = enrollShortRes.json.data!.vpn_policy;
    assert.equal(
      pol.policy_signature,
      signVpnPolicy(
        {
          policy_id: pol.policy_id,
          policy_version: pol.policy_version,
          device_id: pol.device_id,
          tenant_id: pol.tenant_id,
          mode: pol.mode,
          allowed_apps: pol.allowed_apps,
          allowed_endpoints: pol.allowed_endpoints,
          issued_at_epoch_ms: pol.issued_at_epoch_ms,
          valid_until_epoch_ms: pol.valid_until_epoch_ms,
          revoked: pol.revoked,
        },
        keys.policy_hmac_secret,
      ),
      'vpn_policy.policy_signature deve validar byte-a-byte com signing_keys.policy_hmac_secret',
    );
    const vpnStartRes = await reqJson<{ session_id: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/vpn/session/start',
      {
        token: shortDevToken,
        body: { trigger_reason: 'DIRECT_TIMEOUT', package_name: pol.allowed_apps[0]!.package_name },
      },
    );
    assert.equal(vpnStartRes.status, 201, 'VPN session/start deve aceitar política assinada com chave derivada');

    // 14d) Comando remoto LOCK_LAUNCHER assinado com signing_keys.command_hmac_secret + ack validado
    const lockCmdRes = await reqJson<{ id: string; nonce: string; signature: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${shortDevId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'LOCK_LAUNCHER', payload: { message: 'Teste Go-Live v3.0.1' } },
      },
    );
    assert.equal(lockCmdRes.status, 201);

    const hbShort = await reqJson<{
      pending_commands: Array<{
        id: string;
        tenant_id: string;
        device_id: string;
        command_type: string;
        payload_json: string;
        nonce: string;
        signature: string;
        expires_at: string;
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: shortDevToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hbShort.status, 200);
    const deliveredLock = (hbShort.json.data?.pending_commands ?? []).find(
      (c) => c.id === lockCmdRes.json.data!.id,
    );
    assert.ok(deliveredLock, 'Comando LOCK_LAUNCHER deve chegar no heartbeat');
    const localComputedSig = signRemoteCommand(
      {
        id: deliveredLock!.id,
        tenant_id: deliveredLock!.tenant_id,
        device_id: deliveredLock!.device_id,
        command_type: deliveredLock!.command_type,
        payload_json: deliveredLock!.payload_json,
        nonce: deliveredLock!.nonce,
        expires_at: deliveredLock!.expires_at,
      },
      keys.command_hmac_secret,
    );
    assert.equal(
      deliveredLock!.signature,
      localComputedSig,
      'Assinatura do comando LOCK_LAUNCHER deve bater exatamente com signing_keys.command_hmac_secret',
    );

    // Tentativa de ack com assinatura forjada usando chave de OUTRO device -> 403!
    const forgedSig = signRemoteCommand(
      {
        id: deliveredLock!.id,
        tenant_id: deliveredLock!.tenant_id,
        device_id: deliveredLock!.device_id,
        command_type: deliveredLock!.command_type,
        payload_json: deliveredLock!.payload_json,
        nonce: deliveredLock!.nonce,
        expires_at: deliveredLock!.expires_at,
      },
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
    );
    const badAck = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/device/commands/${deliveredLock!.id}/ack`,
      {
        token: shortDevToken,
        body: { nonce: deliveredLock!.nonce, signature: forgedSig, status: 'EXECUTED' },
      },
    );
    assert.equal(badAck.status, 403, 'Assinatura de outro device deve ser rejeitada com 403');

    // Ack legítimo usando assinatura derivada -> 200!
    const okAck = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/device/commands/${deliveredLock!.id}/ack`,
      {
        token: shortDevToken,
        body: { nonce: deliveredLock!.nonce, signature: localComputedSig, status: 'EXECUTED', result: { locked: true } },
      },
    );
    assert.equal(okAck.status, 200, 'Ack com assinatura derivada deve retornar 200');
  });

  it('15) [v3.1.0 Trial 2h/5 clientes] Autocadastro /auth/register, limite 5 clientes (409), expiração TRIAL_EXPIRED (403), upgrade 1-clique Master, presença OFFLINE real e DELETE /devices sem erro de FK', async () => {
    // 15a) Auto-cadastro público cria revendedor em modo TRIAL (2h · até 5 clientes · R$ 0)
    const regRes = await reqJson<{
      mfa_required: boolean;
      access_token: string;
      refresh_token: string;
      user: { id: string; email: string; role: string; tenant_id: string; brand_name: string };
      tenant: { id: string; slug: string; billing_mode: string; max_clients: number; plan_price_brl: number; plan_expires_at: string };
      plan_summary: {
        billing_mode: string;
        max_clients: number;
        is_trial: boolean;
        trial_expired: boolean;
        remaining_seconds: number | null;
      };
    }>(baseUrl, 'POST', '/api/v1/auth/register', {
      body: {
        name: 'Revenda Teste Rapido',
        brand_name: 'Teste Rapido TV',
        email: 'trial2h@testerapido.local',
        password: 'Trial@User2026!',
        whatsapp: '11966665555',
      },
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.json.data?.mfa_required, false);
    assert.equal(regRes.json.data?.tenant.billing_mode, 'TRIAL');
    assert.equal(regRes.json.data?.tenant.max_clients, 5);
    assert.equal(regRes.json.data?.tenant.plan_price_brl, 0);
    assert.equal(regRes.json.data?.plan_summary.is_trial, true);
    assert.equal(regRes.json.data?.plan_summary.trial_expired, false);
    assert.ok((regRes.json.data?.plan_summary.remaining_seconds ?? 0) > 7000);

    const trialToken = regRes.json.data!.access_token;
    const trialTenantId = regRes.json.data!.tenant.id;

    // E-mail duplicado no autocadastro -> 409
    const dupReg = await reqJson(baseUrl, 'POST', '/api/v1/auth/register', {
      body: {
        name: 'Outra Revenda',
        email: 'trial2h@testerapido.local',
        password: 'Trial@User2026!',
      },
    });
    assert.equal(dupReg.status, 409);

    // 15b) Cadastra 5 clientes no Trial -> OK; 6º cliente -> 409 PLAN_CLIENT_LIMIT_REACHED!
    const createdCustomerIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const c = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
        token: trialToken,
        body: { name: `Cliente Trial ${i}` },
      });
      assert.equal(c.status, 201, `Cliente ${i}/5 no trial deve retornar 201`);
      createdCustomerIds.push(c.json.data!.id);
    }

    const c6Blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: trialToken,
      body: { name: 'Cliente Trial 6 Excedente' },
    });
    assert.equal(c6Blocked.status, 409);
    assert.equal(c6Blocked.json.error?.code, 'PLAN_CLIENT_LIMIT_REACHED');

    // Provisiona TV no Trial com 0 créditos + gera 2º token para testar bloqueio após expiração
    const trialTok1 = await reqJson<{ short_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token: trialToken, body: { customer_id: createdCustomerIds[0]!, plan_type: 'MONTHLY' } },
    );
    assert.equal(trialTok1.status, 201);

    const trialTokBeforeExpiry = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token: trialToken, body: { customer_id: createdCustomerIds[1]!, plan_type: 'MONTHLY' } },
    );
    assert.equal(trialTokBeforeExpiry.status, 201);

    const trialEnroll = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          short_code: trialTok1.json.data!.short_code,
          device_public_key: 'ed25519_pub_trial_dev_000000000001',
          wg_public_key: 'wg_pub_trial_dev_00000000000000001=',
          hardware: { model: 'MXQ Trial 2h' },
        },
      },
    );
    assert.equal(trialEnroll.status, 201, 'Enroll no TRIAL com 0 créditos deve retornar 201');
    const trialDevId = trialEnroll.json.data!.device_id;
    const trialDevToken = trialEnroll.json.data!.device_token;

    const trialCfgActive = await reqJson<{
      tenant_trial: { is_trial: boolean; trial_expired: boolean; remaining_seconds: number | null };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: trialDevToken });
    assert.equal(trialCfgActive.status, 200);
    assert.equal(trialCfgActive.json.data?.tenant_trial.is_trial, true);
    assert.equal(trialCfgActive.json.data?.tenant_trial.trial_expired, false);
    assert.ok((trialCfgActive.json.data?.tenant_trial.remaining_seconds ?? 0) > 7000);

    // 15c) Expira o Teste Grátis 2h e valida HTTP 403 TRIAL_EXPIRED em cliente, token, enroll e vpn/session/start!
    await app.db.execute(
      'UPDATE tenants SET plan_expires_at = ? WHERE id = ?',
      [new Date(Date.now() - 60_000).toISOString(), trialTenantId],
    );

    const custExpired = await reqJson(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: trialToken,
      body: { name: 'Cliente Após Trial Expirado' },
    });
    assert.equal(custExpired.status, 403);
    assert.equal(custExpired.json.error?.code, 'TRIAL_EXPIRED');

    const tokExpired = await reqJson(baseUrl, 'POST', '/api/v1/enrollment/tokens', {
      token: trialToken,
      body: { customer_id: createdCustomerIds[0]! },
    });
    assert.equal(tokExpired.status, 403);
    assert.equal(tokExpired.json.error?.code, 'TRIAL_EXPIRED');

    const enrollExpired = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: trialTokBeforeExpiry.json.data!.enrollment_token,
        device_public_key: 'ed25519_pub_trial_dev_000000000002',
        wg_public_key: 'wg_pub_trial_dev_00000000000000002=',
      },
    });
    assert.equal(enrollExpired.status, 403);
    assert.equal(enrollExpired.json.error?.code, 'TRIAL_EXPIRED');

    const vpnExpired = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
      token: trialDevToken,
      body: { trigger_reason: 'DIRECT_TIMEOUT' },
    });
    assert.equal(vpnExpired.status, 403);
    assert.equal(vpnExpired.json.error?.code, 'TRIAL_EXPIRED');

    const trialCfgExpired = await reqJson<{
      tenant_trial: { is_trial: boolean; trial_expired: boolean; remaining_seconds: number };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: trialDevToken });
    assert.equal(trialCfgExpired.json.data?.tenant_trial.trial_expired, true);
    assert.equal(trialCfgExpired.json.data?.tenant_trial.remaining_seconds, 0);

    // 15d) Master estende +2h no Trial e depois faz upgrade 1-clique para Plano Fixo (R$ 100/mês · 100 clientes)!
    const extendRes = await reqJson<{ billing_mode: string; is_trial: boolean; trial_expired: boolean; remaining_seconds: number }>(
      baseUrl,
      'PATCH',
      `/api/v1/master/resellers/${trialTenantId}`,
      { token: masterToken, body: { extend_trial_hours: 2, justification: 'Prorrogação +2h teste' } },
    );
    assert.equal(extendRes.status, 200);
    assert.equal(extendRes.json.data?.billing_mode, 'TRIAL');
    assert.equal(extendRes.json.data?.trial_expired, false);
    assert.ok((extendRes.json.data?.remaining_seconds ?? 0) > 7000);

    const upgradeRes = await reqJson<{
      billing_mode: string;
      max_clients: number;
      plan_price_brl: number;
      is_trial: boolean;
      trial_expired: boolean;
    }>(baseUrl, 'PATCH', `/api/v1/master/resellers/${trialTenantId}`, {
      token: masterToken,
      body: { activate_fixed_plan: true, justification: 'Upgrade 1-clique após teste grátis' },
    });
    assert.equal(upgradeRes.status, 200);
    assert.equal(upgradeRes.json.data?.billing_mode, 'FIXED_PLAN');
    assert.equal(upgradeRes.json.data?.max_clients, 100);
    assert.equal(upgradeRes.json.data?.plan_price_brl, 100);
    assert.equal(upgradeRes.json.data?.is_trial, false);

    // Agora o 6º cliente é liberado!
    const c6Ok = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: trialToken,
      body: { name: 'Cliente 6 Pós-Upgrade Plano Fixo' },
    });
    assert.equal(c6Ok.status, 201);

    // 15e) Presença Online Real: TV sem heartbeat > 5 min vira OFFLINE e vpn_status=OFF automaticamente!
    await app.db.execute(
      `UPDATE devices SET online_status = 'ONLINE', vpn_status = 'ACTIVE', last_seen_at = ? WHERE id = ?`,
      [new Date(Date.now() - 10 * 60_000).toISOString(), trialDevId],
    );
    const listAfterStale = await reqJson<Array<{ id: string; online_status: string; vpn_status: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/devices',
      { token: trialToken },
    );
    assert.equal(listAfterStale.status, 200);
    const staleDev = (listAfterStale.json.data ?? []).find((d) => d.id === trialDevId);
    assert.equal(staleDev?.online_status, 'OFFLINE', 'TV sem heartbeat há > 5min deve virar OFFLINE');
    assert.equal(staleDev?.vpn_status, 'OFF', 'vpn_status ACTIVE deve virar OFF respeitando CHECK PG16');

    // 15f) DELETE /api/v1/partner/devices/:id e /master/devices/:id (isolamento 404 + remoção sem erro de FK com VPN session/peer!)
    const crossDelDev = await reqJson(baseUrl, 'DELETE', `/api/v1/partner/devices/${trialDevId}`, {
      token: betaToken,
    });
    assert.equal(crossDelDev.status, 404, 'DELETE device cross-tenant deve retornar 404');

    const delPartnerDev = await reqJson<{ deleted: boolean; device_id: string }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/devices/${trialDevId}`,
      { token: trialToken },
    );
    assert.equal(delPartnerDev.status, 200);
    assert.equal(delPartnerDev.json.data?.deleted, true);
    assert.equal(delPartnerDev.json.data?.device_id, trialDevId);

    const remainingTrialDev = await app.db.queryOne('SELECT id FROM devices WHERE id = ?', [trialDevId]);
    assert.equal(remainingTrialDev, null);

    // Também testa DELETE pelo Master em um device COM vpn_session + vpn_peer ativos (shortDevId do teste 14!)
    const delMasterDev = await reqJson<{ deleted: boolean; device_id: string }>(
      baseUrl,
      'DELETE',
      `/api/v1/master/devices/${alphaDeviceId}`,
      { token: masterToken, body: { justification: 'Teste DELETE Master com vpn_sessions e vpn_peers' } },
    );
    assert.equal(delMasterDev.status, 200);
    assert.equal(delMasterDev.json.data?.deleted, true);
  });

  it('16) [v3.2.0 PIX Automático Grátis] Parser multi-bancos BR, pix_cent_code (35.01 vs 35.02), Webhook JSON/form-urlencoded, Match UNIQUE_CENTS, Deduplicação 180s, NEEDS_REVIEW + Vínculo 1-Clique e Simulador', async () => {
    // 16a) Parser de notificações bancárias brasileiras: rejeita saídas e aceita entradas de vários bancos
    const out1 = parseBrazilianBankPixNotification({
      notificationText: 'Você enviou um Pix de R$ 35,01 para João Silva',
      appPackage: 'com.nu.production',
    });
    assert.equal(out1.isIncomingPix, false, 'PIX enviado NUNCA deve ser aceito como entrada');
    assert.equal(out1.bankName, 'Nubank');

    const out2 = parseBrazilianBankPixNotification({
      notificationText: 'Compra aprovada no crédito no valor de R$ 35,02',
      appPackage: 'com.itau',
    });
    assert.equal(out2.isIncomingPix, false, 'Compra no cartão deve ser ignorada');

    const out3 = parseBrazilianBankPixNotification({
      notificationText: 'Sua fatura de R$ 150,00 está disponível',
      appPackage: 'com.bradesco',
    });
    assert.equal(out3.isIncomingPix, false, 'Fatura deve ser ignorada');

    const inNubank = parseBrazilianBankPixNotification({
      notificationText: 'Transferência recebida: Você recebeu R$ 35,02 de Maria Souza',
      appPackage: 'com.nu.production',
    });
    assert.equal(inNubank.isIncomingPix, true);
    assert.equal(inNubank.amountBrl, 35.02);
    assert.equal(inNubank.payerName, 'Maria Souza');
    assert.equal(inNubank.bankName, 'Nubank');

    const inInter = parseBrazilianBankPixNotification({
      title: 'Pix recebido',
      text: 'Entrou na sua conta R$ 1.250,50 enviado por Carlos Pereira via Pix',
      appPackage: 'br.com.intermedium',
    });
    assert.equal(inInter.isIncomingPix, true);
    assert.equal(inInter.amountBrl, 1250.5);
    assert.equal(inInter.payerName, 'Carlos Pereira');
    assert.equal(inInter.bankName, 'Banco Inter');

    const inPicpay = parseBrazilianBankPixNotification({
      notificationText: 'Você recebeu um pagamento de R$ 35,01 de Ana Paula',
      appPackage: 'com.picpay',
    });
    assert.equal(inPicpay.isIncomingPix, true);
    assert.equal(inPicpay.amountBrl, 35.01);
    assert.equal(inPicpay.bankName, 'PicPay');

    const inCaixa = parseBrazilianBankPixNotification({
      notificationText: 'Crédito Pix recebido no valor de R$ 40,05. Pagador: Roberto Lima',
      appPackage: 'br.gov.caixa.tem',
    });
    assert.equal(inCaixa.isIncomingPix, true);
    assert.equal(inCaixa.amountBrl, 40.05);
    assert.equal(inCaixa.payerName, 'Roberto Lima');
    assert.equal(inCaixa.bankName, 'Caixa');

    const inMp = parseBrazilianBankPixNotification({
      notificationText: 'Você recebeu R$ 35,03 via Pix de Fernanda Costa',
      appPackage: 'com.mercadopago.wallet',
    });
    assert.equal(inMp.isIncomingPix, true);
    assert.equal(inMp.amountBrl, 35.03);
    assert.equal(inMp.bankName, 'Mercado Pago');

    // 16b) Cria tenant limpo para testar centavos identificadores (35.01 vs 35.02) + webhook + revisão 1-clique
    const pixTenantRes = await reqJson<{ id: string; slug: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/tenants',
      {
        token: masterToken,
        body: {
          name: 'Revenda Pix Auto',
          owner_email: 'pixauto@revenda.local',
          owner_password: 'PixAuto@User2026!',
          billing_mode: 'FIXED_PLAN',
          max_clients: 100,
        },
      },
    );
    assert.equal(pixTenantRes.status, 201);
    const pixSlug = pixTenantRes.json.data!.slug;

    const pixLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'pixauto@revenda.local', password: 'PixAuto@User2026!' },
    });
    const pixToken = pixLogin.json.data!.access_token;

    const pixCfgRes = await reqJson<{
      use_unique_cents: boolean;
      webhook_token: string;
      webhook_url_with_token: string;
    }>(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: pixToken,
      body: {
        enabled: true,
        pix_key: '11955554444',
        pix_key_type: 'PHONE',
        merchant_name: 'Pix Auto TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        use_unique_cents: true,
        auto_unlock_on_payment: true,
      },
    });
    assert.equal(pixCfgRes.status, 200);
    assert.equal(pixCfgRes.json.data?.use_unique_cents, true);
    assert.ok(pixCfgRes.json.data?.webhook_url_with_token.includes('?token='));
    const pixWebhookToken = pixCfgRes.json.data!.webhook_token;

    // 16c) Dois clientes com mesma mensalidade R$ 35,00 -> recebem pix_cent_code 1 (35.01) e 2 (35.02)!
    const custA = await reqJson<{ id: string; pix_cent_code: number; effective_pix_amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: pixToken, body: { name: 'José Primeiro', monthly_price_brl: 35, billing_due_day: 10 } },
    );
    const custB = await reqJson<{ id: string; pix_cent_code: number; effective_pix_amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: pixToken, body: { name: 'Maria Segunda', monthly_price_brl: 35, billing_due_day: 10 } },
    );
    assert.equal(custA.status, 201);
    assert.equal(custB.status, 201);
    assert.equal(custA.json.data?.pix_cent_code, 1);
    assert.equal(custA.json.data?.effective_pix_amount_brl, 35.01);
    assert.equal(custB.json.data?.pix_cent_code, 2);
    assert.equal(custB.json.data?.effective_pix_amount_brl, 35.02);

    // Provisiona e trava 1 TV para cada cliente
    const tokA = await reqJson<{ short_code: string }>(baseUrl, 'POST', '/api/v1/enrollment/tokens', {
      token: pixToken,
      body: { customer_id: custA.json.data!.id, plan_type: 'MONTHLY' },
    });
    const tokB = await reqJson<{ short_code: string }>(baseUrl, 'POST', '/api/v1/enrollment/tokens', {
      token: pixToken,
      body: { customer_id: custB.json.data!.id, plan_type: 'MONTHLY' },
    });
    const devA = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          short_code: tokA.json.data!.short_code,
          device_public_key: 'ed25519_pub_pixauto_dev_a_00000001',
          wg_public_key: 'wg_pub_pixauto_dev_a_0000000000001=',
        },
      },
    );
    const devB = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          short_code: tokB.json.data!.short_code,
          device_public_key: 'ed25519_pub_pixauto_dev_b_00000001',
          wg_public_key: 'wg_pub_pixauto_dev_b_0000000000001=',
        },
      },
    );
    assert.equal(devA.status, 201);
    assert.equal(devB.status, 201);

    await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${devA.json.data!.device_id}/lock`, {
      token: pixToken,
      body: { message: 'Trava teste PIX A' },
    });
    await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${devB.json.data!.device_id}/lock`, {
      token: pixToken,
      body: { message: 'Trava teste PIX B' },
    });

    // Confirma que GET /device/config da TV B entrega o QR Code com 35.02!
    const cfgDevB = await reqJson<{
      pix_payment: { amount_brl: number; brcode_payload: string };
      launcher_lock: { locked: boolean; amount_brl: number };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: devB.json.data!.device_token });
    assert.equal(cfgDevB.json.data?.pix_payment.amount_brl, 35.02);
    assert.ok(cfgDevB.json.data?.pix_payment.brcode_payload.includes('540535.02'));
    assert.equal(cfgDevB.json.data?.launcher_lock.locked, true);

    // 16d) Webhook via application/x-www-form-urlencoded (MacroDroid/iOS) com notificação Nubank R$ 35,02 -> Match UNIQUE_CENTS no Cliente B + destrava TV B!
    const formParams = new URLSearchParams({
      notification_text: 'Transferência recebida: Você recebeu R$ 35,02 de Pagador Qualquer',
      app_package: 'com.nu.production',
    });
    const whFormResp = await fetch(
      `${baseUrl}/api/v1/webhooks/pix/${pixSlug}?token=${encodeURIComponent(pixWebhookToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formParams.toString(),
      },
    );
    assert.equal(whFormResp.status, 200);
    const whFormJson = (await whFormResp.json()) as ApiEnvelope<{
      webhook_accepted: boolean;
      matched: boolean;
      match_strategy: string;
      matched_customer: { id: string; name: string } | null;
      unlocked_devices_count: number;
      payment: { status: string };
    }>;
    assert.equal(whFormJson.data?.webhook_accepted, true);
    assert.equal(whFormJson.data?.matched, true);
    assert.equal(whFormJson.data?.match_strategy, 'UNIQUE_CENTS');
    assert.equal(whFormJson.data?.matched_customer?.id, custB.json.data!.id);
    assert.equal(whFormJson.data?.payment.status, 'PAID');
    assert.equal(whFormJson.data?.unlocked_devices_count, 1, 'TV do Cliente B deve ser destravada automaticamente');

    const cfgDevBAfter = await reqJson<{ launcher_lock: { locked: boolean } }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: devB.json.data!.device_token },
    );
    assert.equal(cfgDevBAfter.json.data?.launcher_lock.locked, false);

    // 16e) Deduplicação 180s: reenvio imediato da mesma notificação é ignorado sem cobrar/renovar 2x!
    const dupWh = await reqJson<{ webhook_accepted: boolean; duplicate_ignored: boolean }>(
      baseUrl,
      'POST',
      `/api/v1/webhooks/pix/${pixSlug}?token=${encodeURIComponent(pixWebhookToken)}`,
      {
        body: {
          notification_text: 'Transferência recebida: Você recebeu R$ 35,02 de Pagador Qualquer',
          app_package: 'com.nu.production',
        },
      },
    );
    assert.equal(dupWh.status, 200);
    assert.equal(dupWh.json.data?.duplicate_ignored, true);

    // Notificação de PIX ENVIADO é ignorada com segurança
    const sentWh = await reqJson<{ webhook_accepted: boolean; ignored: boolean }>(
      baseUrl,
      'POST',
      `/api/v1/webhooks/pix/${pixSlug}?token=${encodeURIComponent(pixWebhookToken)}`,
      { body: { notification_text: 'Você enviou R$ 35,01 para Padaria Central' } },
    );
    assert.equal(sentWh.status, 200);
    assert.equal(sentWh.json.data?.ignored, true);

    // 16f) Notificação ambígua (R$ 35,00 sem centavo único, 2 clientes com base 35) -> NEEDS_REVIEW (PENDING) -> Vínculo 1-clique!
    const ambigWh = await reqJson<{
      matched: boolean;
      needs_review: boolean;
      match_strategy: string;
      payment: { id: string; status: string; customer_id: string | null };
    }>(
      baseUrl,
      'POST',
      `/api/v1/webhooks/pix/${pixSlug}?token=${encodeURIComponent(pixWebhookToken)}`,
      {
        body: {
          notification_text: 'Você recebeu um Pix de R$ 35,00 de Terceiro Desconhecido',
          bank_name: 'Itaú',
        },
      },
    );
    assert.equal(ambigWh.status, 200);
    assert.equal(ambigWh.json.data?.matched, false);
    assert.equal(ambigWh.json.data?.needs_review, true);
    assert.equal(ambigWh.json.data?.match_strategy, 'NEEDS_REVIEW');
    assert.equal(ambigWh.json.data?.payment.status, 'PENDING');
    assert.equal(ambigWh.json.data?.payment.customer_id, null);

    // Vínculo 1-clique em POST /partner/payments/:id/confirm passando customer_id do Cliente A -> PAID + destrava TV A!
    const linkConfirm = await reqJson<{
      payment: { status: string; customer_id: string };
      unlocked_devices_count: number;
    }>(
      baseUrl,
      'POST',
      `/api/v1/partner/payments/${ambigWh.json.data!.payment.id}/confirm`,
      { token: pixToken, body: { customer_id: custA.json.data!.id } },
    );
    assert.equal(linkConfirm.status, 200);
    assert.equal(linkConfirm.json.data?.payment.status, 'PAID');
    assert.equal(linkConfirm.json.data?.payment.customer_id, custA.json.data!.id);
    assert.equal(linkConfirm.json.data?.unlocked_devices_count, 1);

    // 16g) Simulador POST /api/v1/partner/pix/test-notification (dry_run = true e dry_run = false)
    const simDry = await reqJson<{
      matched: boolean;
      match_strategy: string;
      matched_customer: { id: string } | null;
      dry_run: boolean;
      applied: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/pix/test-notification', {
      token: pixToken,
      body: {
        notification_text: 'Você recebeu um Pix de R$ 35,01 de Teste Simulador',
        bank_name: 'Nubank',
        dry_run: true,
      },
    });
    assert.equal(simDry.status, 200);
    assert.equal(simDry.json.data?.matched, true);
    assert.equal(simDry.json.data?.match_strategy, 'UNIQUE_CENTS');
    assert.equal(simDry.json.data?.matched_customer?.id, custA.json.data!.id);
    assert.equal(simDry.json.data?.dry_run, true);
    assert.equal(simDry.json.data?.applied, false);

    const simReal = await reqJson<{
      matched: boolean;
      dry_run: boolean;
      applied: boolean;
      payment: { status: string };
    }>(baseUrl, 'POST', '/api/v1/partner/pix/test-notification', {
      token: pixToken,
      body: {
        notification_text: 'Você recebeu um Pix de R$ 35,01 de Teste Simulador Real',
        bank_name: 'Nubank',
        dry_run: false,
      },
    });
    assert.equal(simReal.status, 200);
    assert.equal(simReal.json.data?.matched, true);
    assert.equal(simReal.json.data?.dry_run, false);
    assert.equal(simReal.json.data?.applied, true);
    assert.equal(simReal.json.data?.payment.status, 'PAID');
  });
});
