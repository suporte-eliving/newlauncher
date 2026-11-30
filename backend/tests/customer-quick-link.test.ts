import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { deriveDevicePolicyHmacSecret, generateTotpCode } from '../src/shared/crypto.js';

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
): Promise<{ status: number; json: ApiEnvelope<T>; rawText: string }> {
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
  const rawText = await resp.text();
  const json = JSON.parse(rawText) as ApiEnvelope<T>;
  return { status: resp.status, json, rawText };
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
    localHeader.writeUInt16LE(0, 8);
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
    centralHeader.writeUInt16LE(0, 10);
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

function buildMinimalApkBuffer(label: string): Buffer {
  return buildMinimalZipArchive([
    { name: 'AndroidManifest.xml', content: Buffer.from(`MANIFEST_${label}_BINARY`) },
    { name: 'classes.dex', content: Buffer.from(`dex\n035\0${label}_DEX_PAYLOAD`) },
    { name: 'META-INF/CERT.RSA', content: Buffer.from(`CERT_SIG_${label}`) },
  ]);
}

describe('NewLauncher v4.1 — Link Rápido do Cliente (nossacidade.site/CODIGO) & Download 1-Clique do App de TV', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let alphaToken: string;
  let betaToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl41-quicklink-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const totp = generateTotpCode(app.config.seedMasterTotpSecret);
    const mLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: totp,
      },
    });
    assert.equal(mLogin.status, 200);
    masterToken = mLogin.json.data!.access_token;

    const aLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(aLogin.status, 200);
    alphaToken = aLogin.json.data!.access_token;

    const bLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    assert.equal(bLogin.status, 200);
    betaToken = bLogin.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Migration 006 idempotente (PG16 + SQLite) cria customers.quick_install_code e índice único parcial', async () => {
    const m6Path = path.join(app.config.migrationsDir, '006_customer_quick_link_v41.sql');
    assert.ok(fs.existsSync(m6Path), 'Migration 006_customer_quick_link_v41.sql deve existir');
    const m6Sql = fs.readFileSync(m6Path, 'utf8');
    assert.ok(m6Sql.includes('ALTER TABLE customers ADD COLUMN IF NOT EXISTS quick_install_code TEXT'));
    assert.ok(
      m6Sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_quick_install_code'),
    );
    assert.ok(m6Sql.includes('WHERE quick_install_code IS NOT NULL'));

    const cols = await app.db.query<{ name: string }>('PRAGMA table_info(customers)');
    assert.ok(
      cols.some((c) => c.name === 'quick_install_code'),
      'SQLite customers deve possuir coluna quick_install_code',
    );
    const idx = await app.db.queryOne<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_customers_quick_install_code'",
    );
    assert.ok(idx, 'SQLite deve possuir índice único parcial idx_customers_quick_install_code');
    assert.ok(idx.sql.toUpperCase().includes('UNIQUE'));
  });

  it('2) Gera quick_install_code 6 dígitos único no cadastro individual, bulk e faz backfill automático em clientes legados', async () => {
    // 2a) Cadastro individual
    const createRes = await reqJson<{
      id: string;
      quick_install_code: string;
      quick_install_url: string;
      download_apk_url: string;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: {
        name: 'João Silva Santos',
        phone: '+5511988887777',
        email: 'joao.sigilo@exemplo.com',
        tv_username: 'user_secreto_joao',
        tv_password: 'SenhaTvSuperSecreta99!',
        protected_doc: 'CPF-123.456.789-00',
        billing_due_day: 10,
      },
    });
    assert.equal(createRes.status, 201);
    const c1 = createRes.json.data!;
    assert.match(c1.quick_install_code, /^\d{6}$/, 'quick_install_code deve ter exatamente 6 dígitos');
    assert.equal(c1.quick_install_url, `${baseUrl}/${c1.quick_install_code}`);
    assert.ok(
      c1.download_apk_url.endsWith('/downloads/newlauncher-tv-v4.3.2-release.apk'),
      'download_apk_url do cliente deve apontar para v4.3.2',
    );

    // 2b) Cadastro em lote (bulk)
    const bulkRes = await reqJson<{
      imported_count: number;
      customers: Array<{ id: string; quick_install_code: string; quick_install_url: string }>;
    }>(baseUrl, 'POST', '/api/v1/partner/customers/bulk', {
      token: alphaToken,
      body: {
        source: 'CSV_BATCH',
        customers: [
          { full_name: 'Maria Souza', phone: '11911112222' },
          { full_name: 'Carlos Pereira', phone: '11933334444' },
          { full_name: 'Ana Costa', phone: '11955556666' },
        ],
      },
    });
    assert.equal(bulkRes.status, 201);
    assert.equal(bulkRes.json.data!.imported_count, 3);
    const codes = new Set<string>([c1.quick_install_code]);
    for (const item of bulkRes.json.data!.customers) {
      assert.match(item.quick_install_code, /^\d{6}$/);
      assert.equal(item.quick_install_url, `${baseUrl}/${item.quick_install_code}`);
      assert.equal(codes.has(item.quick_install_code), false, 'Códigos devem ser únicos');
      codes.add(item.quick_install_code);
    }

    // 2c) Backfill automático em cliente legado com quick_install_code = NULL no GET list e GET :id
    const legacyId1 = bulkRes.json.data!.customers[0]!.id;
    const legacyId2 = bulkRes.json.data!.customers[1]!.id;
    await app.db.execute('UPDATE customers SET quick_install_code = NULL WHERE id IN (?, ?)', [
      legacyId1,
      legacyId2,
    ]);

    const getOne = await reqJson<{ id: string; quick_install_code: string; quick_install_url: string }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${legacyId1}`,
      { token: alphaToken },
    );
    assert.equal(getOne.status, 200);
    assert.match(getOne.json.data!.quick_install_code, /^\d{6}$/);
    assert.equal(getOne.json.data!.quick_install_url, `${baseUrl}/${getOne.json.data!.quick_install_code}`);

    // Persiste e permanece idêntico em chamadas subsequentes
    const getOneAgain = await reqJson<{ quick_install_code: string }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${legacyId1}`,
      { token: alphaToken },
    );
    assert.equal(getOneAgain.json.data!.quick_install_code, getOne.json.data!.quick_install_code);

    const listAll = await reqJson<Array<{ id: string; quick_install_code: string; quick_install_url: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/customers',
      { token: alphaToken },
    );
    assert.equal(listAll.status, 200);
    const backfilled2 = listAll.json.data!.find((c) => c.id === legacyId2);
    assert.ok(backfilled2);
    assert.match(backfilled2!.quick_install_code, /^\d{6}$/);
    assert.equal(backfilled2!.quick_install_url, `${baseUrl}/${backfilled2!.quick_install_code}`);

    // 2d) POST /api/v1/enrollment/tokens retorna quick_install_code e quick_install_url junto com short_code
    const tokRes = await reqJson<{
      short_code: string;
      quick_install_code: string;
      quick_install_url: string;
      download_apk_url: string;
    }>(baseUrl, 'POST', '/api/v1/enrollment/tokens', {
      token: alphaToken,
      body: { customer_id: c1.id, plan_type: 'MONTHLY' },
    });
    assert.equal(tokRes.status, 201);
    assert.equal(tokRes.json.data!.quick_install_code, c1.quick_install_code);
    assert.equal(tokRes.json.data!.quick_install_url, `${baseUrl}/${c1.quick_install_code}`);
    assert.match(tokRes.json.data!.short_code, /^\d{6}$/);
    assert.notEqual(tokRes.json.data!.short_code, c1.quick_install_code);
  });

  it('3) GET /api/v1/public/install/:code — ZERO vazamento de PII, fallback short_code XXXX-XXXX e bloqueio de slug numérico', async () => {
    const custRes = await reqJson<{
      id: string;
      quick_install_code: string;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: {
        name: 'Fernanda Oliveira Sigilo',
        phone: '+5511977776666',
        email: 'fernanda.privado@teste.local',
        tv_username: 'fernanda_iptv_login',
        tv_password: 'PasswordUltraPrivada#2026',
        protected_doc: '999.888.777-66',
      },
    });
    assert.equal(custRes.status, 201);
    const code = custRes.json.data!.quick_install_code;

    // Aceita código com espaços/hífens (ex.: "482-915")
    const spacedCode = `${code.slice(0, 3)}-${code.slice(3)}`;
    const pubRes = await reqJson<{
      code: string;
      public_url: string;
      customer_first_name: string;
      reseller_slug: string;
      display_brand: string;
      logo_url: string | null;
      support_whatsapp: string | null;
      whatsapp_url: string | null;
      download_apk_url: string;
      apk_version_name: string;
      tv_app_name: string | null;
      has_tv_app_apk: boolean;
      theme: { primaryColor: string; accentColor: string; backgroundColor: string };
    }>(baseUrl, 'GET', `/api/v1/public/install/${encodeURIComponent(spacedCode)}`);

    assert.equal(pubRes.status, 200);
    const info = pubRes.json.data!;
    assert.equal(info.code, code);
    assert.equal(info.public_url, `${baseUrl}/${code}`);
    assert.equal(info.customer_first_name, 'Fernanda');
    assert.equal(info.reseller_slug, 'alpha-tv');
    assert.equal(info.display_brand, 'Alpha TV Smart');
    assert.equal(info.apk_version_name, '4.3.2');
    assert.ok(info.download_apk_url.endsWith('/downloads/newlauncher-tv-v4.3.2-release.apk'));
    assert.equal(info.has_tv_app_apk, false);
    assert.equal(info.theme.primaryColor, '#0C5CAB');
    assert.equal(info.theme.accentColor, '#10b981');
    assert.equal(info.theme.backgroundColor, '#09090b');

    // Auditoria estrita de ZERO PII no JSON público!
    const raw = pubRes.rawText;
    assert.equal(raw.includes('Oliveira'), false, 'Sobrenome do cliente nunca pode vazar');
    assert.equal(raw.includes('Sigilo'), false, 'Sobrenome do cliente nunca pode vazar');
    assert.equal(raw.includes('977776666'), false, 'Telefone do cliente nunca pode vazar');
    assert.equal(raw.includes('fernanda.privado'), false, 'Email do cliente nunca pode vazar');
    assert.equal(raw.includes('fernanda_iptv_login'), false, 'tv_username nunca pode vazar');
    assert.equal(raw.includes('PasswordUltraPrivada'), false, 'tv_password nunca pode vazar');
    assert.equal(raw.includes('999.888.777-66'), false, 'protected_doc nunca pode vazar');
    assert.equal(raw.includes('dono@alphatv.local'), false, 'Email interno do revendedor nunca pode vazar');

    // Fallback por short_code XXXX-XXXX de enrollment_tokens PENDING ativo
    const tokRes = await reqJson<{ id: string; short_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token: alphaToken, body: { customer_id: custRes.json.data!.id, plan_type: 'MONTHLY' } },
    );
    assert.equal(tokRes.status, 201);
    const shortRaw = tokRes.json.data!.short_code.toLowerCase().replace('-', '');
    const pubShort = await reqJson<{ code: string; customer_first_name: string }>(
      baseUrl,
      'GET',
      `/api/v1/public/install/${shortRaw}`,
    );
    assert.equal(pubShort.status, 200);
    assert.equal(pubShort.json.data!.code, tokRes.json.data!.short_code);
    assert.equal(pubShort.json.data!.customer_first_name, 'Fernanda');

    // Token expirado -> 404 INSTALL_CODE_NOT_FOUND
    await app.db.execute(
      `UPDATE enrollment_tokens SET expires_at = ? WHERE id = ?`,
      [new Date(Date.now() - 60_000).toISOString(), tokRes.json.data!.id],
    );
    const pubExpired = await reqJson(baseUrl, 'GET', `/api/v1/public/install/${shortRaw}`);
    assert.equal(pubExpired.status, 404);
    assert.equal(pubExpired.json.error?.code, 'INSTALL_CODE_NOT_FOUND');

    // Código inexistente -> 404 INSTALL_CODE_NOT_FOUND
    const pubUnknown = await reqJson(baseUrl, 'GET', '/api/v1/public/install/000001');
    assert.equal(pubUnknown.status, 404);
    assert.equal(pubUnknown.json.error?.code, 'INSTALL_CODE_NOT_FOUND');

    // Proteção de slugs puramente numéricos (nenhum revendedor pode roubar código de cliente!)
    const availNum = await reqJson<{ available: boolean; reason: string }>(
      baseUrl,
      'GET',
      `/api/v1/public/slug-availability/${code}`,
    );
    assert.equal(availNum.status, 200);
    assert.equal(availNum.json.data!.available, false);
    assert.equal(availNum.json.data!.reason, 'NUMERIC_SLUG_RESERVED');

    const patchNumSlug = await reqJson(baseUrl, 'PATCH', '/api/v1/partner/slug', {
      token: alphaToken,
      body: { slug: code },
    });
    assert.equal(patchNumSlug.status, 400);
    assert.equal(patchNumSlug.json.error?.code, 'NUMERIC_SLUG_RESERVED');

    const resellerNumPortal = await reqJson(baseUrl, 'GET', `/api/v1/public/resellers/${code}`);
    assert.equal(resellerNumPortal.status, 404);

    // Autocadastro com nome só numérico gera slug seguro não-numérico
    const regNum = await reqJson<{ tenant: { slug: string } }>(
      baseUrl,
      'POST',
      '/api/v1/auth/register',
      {
        body: {
          name: '482915',
          email: 'revenda-numerica@teste.local',
          password: 'SenhaSegura@2026',
        },
      },
    );
    assert.equal(regNum.status, 201);
    assert.equal(/^\d+$/.test(regNum.json.data!.tenant.slug), false);
  });

  it('4) Auto-link de App COMMERCIAL_TV no upload (0 cota extra), Enroll direto por código 6 dígitos e Download 1-Clique em /device/config', async () => {
    // 4a) Partner Alpha cria app COMMERCIAL_TV e sobe APK via POST /partner/applications/:id/versions
    const quotasBefore = await reqJson<{ free_app_quota_used: number; change_credits: number }>(
      baseUrl,
      'GET',
      '/api/v1/partner/quotas',
      { token: alphaToken },
    );
    assert.equal(quotasBefore.status, 200);

    const createApp = await reqJson<{ id: string; package_name: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: alphaToken,
        body: {
          name: 'Alpha Play 4K',
          package_name: 'com.alphatv.player4k',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
        },
      },
    );
    assert.equal(createApp.status, 201);
    const alphaAppId = createApp.json.data!.id;

    const apkBytesV1 = buildMinimalApkBuffer('ALPHA_PLAYER_V1');
    const upV1 = await reqJson<{ id: string; file_sha256: string; size_bytes: number }>(
      baseUrl,
      'POST',
      `/api/v1/partner/applications/${alphaAppId}/versions`,
      {
        token: alphaToken,
        body: {
          filename: 'alpha-play-1.0.0.apk',
          file_base64: apkBytesV1.toString('base64'),
          version_code: 100,
          version_name: '1.0.0',
        },
      },
    );
    assert.equal(upV1.status, 201);

    // Verifica auto-link automático no launcher_profiles (tv_app_package era NULL -> agora 'com.alphatv.player4k') com 0 custo extra!
    const defaultProfileAfter = await app.db.queryOne<{ tv_app_package: string | null }>(
      `SELECT tv_app_package FROM launcher_profiles
       WHERE tenant_id = 'tenant-alpha-001' AND scope = 'TENANT_DEFAULT' AND is_active = 1
       ORDER BY version DESC LIMIT 1`,
    );
    assert.equal(defaultProfileAfter?.tv_app_package, 'com.alphatv.player4k');

    const quotasAfter = await reqJson<{ free_app_quota_used: number; change_credits: number }>(
      baseUrl,
      'GET',
      '/api/v1/partner/quotas',
      { token: alphaToken },
    );
    assert.equal(
      quotasAfter.json.data!.change_credits,
      quotasBefore.json.data!.change_credits,
      'Auto-link no upload do APK não deve cobrar crédito extra',
    );

    // 4b) Cria cliente Alpha e valida /public/install/:code agora mostra tv_app_name + has_tv_app_apk = true!
    const cust = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: alphaToken,
        body: { name: 'Roberto Almeida' },
      },
    );
    assert.equal(cust.status, 201);
    const quickCode = cust.json.data!.quick_install_code;

    const pubInstall = await reqJson<{ tv_app_name: string | null; has_tv_app_apk: boolean }>(
      baseUrl,
      'GET',
      `/api/v1/public/install/${quickCode}`,
    );
    assert.equal(pubInstall.status, 200);
    assert.equal(pubInstall.json.data!.tv_app_name, 'Alpha Play 4K');
    assert.equal(pubInstall.json.data!.has_tv_app_apk, true);

    // 4c) POST /api/v1/device/enroll aceita código de 6 dígitos diretamente (com espaços/hífen)!
    const enrollRes = await reqJson<{
      device_id: string;
      tenant_id: string;
      device_token: string;
      signing_keys: { policy_hmac_secret: string; command_hmac_secret: string };
      launcher_profile: { tv_app_package: string };
      vpn_policy: { package_name: string; mode: string } | null;
      assigned_apps: Array<{ package_name: string; role: string }>;
      license: { plan_type: string; status: string };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: ` ${quickCode.slice(0, 3)} ${quickCode.slice(3)} `,
        device_public_key: 'ed25519_pub_quicklink_box_000000001',
        wg_public_key: 'wg_pub_quicklink_box_00000000000001=',
        hardware: { manufacturer: 'MXQ', model: 'Pro 4K v4.1', android_version: '11', api_level: 30 },
      },
    });
    assert.equal(enrollRes.status, 201, 'Enroll via código 6 dígitos deve retornar 201');
    const dev = enrollRes.json.data!;
    assert.equal(dev.tenant_id, 'tenant-alpha-001');
    assert.equal(dev.license.plan_type, 'MONTHLY');
    assert.equal(dev.license.status, 'ACTIVE');
    assert.equal(
      dev.signing_keys.policy_hmac_secret,
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, dev.device_id),
    );
    assert.equal(dev.launcher_profile.tv_app_package, 'com.alphatv.player4k');
    assert.equal(dev.assigned_apps[0]?.package_name, 'com.alphatv.player4k');
    assert.ok(dev.vpn_policy, 'App VPN-elegível deve gerar política VPN assinada no enroll 6 dígitos');
    assert.equal(dev.vpn_policy?.package_name, 'com.alphatv.player4k');

    // 4d) GET /api/v1/device/config retorna primary_tv_app_download assinado + download real de bytes!
    const cfgRes = await reqJson<{
      launcher_profile: { tv_app_package: string };
      primary_tv_app_download: {
        application_id: string;
        name: string;
        package_name: string;
        version_code: number;
        version_name: string;
        file_sha256: string;
        cert_sha256: string;
        size_bytes: number;
        direct_download_url: string;
        download_via_vpn: boolean;
      } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: dev.device_token });

    assert.equal(cfgRes.status, 200);
    const dl = cfgRes.json.data!.primary_tv_app_download;
    assert.ok(dl, 'primary_tv_app_download deve vir preenchido');
    assert.equal(dl!.application_id, alphaAppId);
    assert.equal(dl!.name, 'Alpha Play 4K');
    assert.equal(dl!.package_name, 'com.alphatv.player4k');
    assert.equal(dl!.version_code, 100);
    assert.equal(dl!.version_name, '1.0.0');
    assert.equal(dl!.file_sha256, upV1.json.data!.file_sha256);
    assert.equal(dl!.size_bytes, apkBytesV1.length);
    assert.equal(dl!.download_via_vpn, false);
    assert.ok(dl!.direct_download_url.startsWith(`${baseUrl}/api/v1/files/`));

    // Baixa o APK real pela URL assinada e valida integridade byte-a-byte
    const apkFetch = await fetch(dl!.direct_download_url);
    assert.equal(apkFetch.status, 200);
    const downloadedBuf = Buffer.from(await apkFetch.arrayBuffer());
    assert.deepEqual(downloadedBuf, apkBytesV1);

    // 4e) Mesma 6-digit quick_install_code permite ativar 2ª TV Box do cliente (reutilizável)
    const enroll2 = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        short_code: quickCode,
        device_public_key: 'ed25519_pub_quicklink_box_000000002',
        wg_public_key: 'wg_pub_quicklink_box_00000000000002=',
      },
    });
    assert.equal(enroll2.status, 201);
    assert.notEqual(enroll2.json.data!.device_id, dev.device_id);

    // 4f) Cliente suspenso NÃO pode mais ativar via quick_install_code (401)
    await reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${cust.json.data!.id}`, {
      token: alphaToken,
      body: { status: 'SUSPENDED' },
    });
    const enrollSuspended = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: quickCode,
        device_public_key: 'ed25519_pub_quicklink_box_000000003',
        wg_public_key: 'wg_pub_quicklink_box_00000000000003=',
      },
    });
    assert.equal(enrollSuspended.status, 401);
  });

  it('5) Prioridades (a) -> (b) -> (c) de primary_tv_app_download, override de com.global.unitviptv, isolamento multi-tenant e bloqueio de trial expirado', async () => {
    // 5a) Beta ainda não subiu nenhum APK -> primary_tv_app_download é NULL (isolamento total do Alpha!)
    const betaCust = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: betaToken, body: { name: 'Lucas Beta' } },
    );
    assert.equal(betaCust.status, 201);

    const betaEnroll = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          activation_code: betaCust.json.data!.quick_install_code,
          device_public_key: 'ed25519_pub_beta_quick_00000000001',
          wg_public_key: 'wg_pub_beta_quick_0000000000000001=',
        },
      },
    );
    assert.equal(betaEnroll.status, 201);

    const betaCfgEmpty = await reqJson<{ primary_tv_app_download: unknown }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: betaEnroll.json.data!.device_token },
    );
    assert.equal(betaCfgEmpty.status, 200);
    assert.equal(
      betaCfgEmpty.json.data!.primary_tv_app_download,
      null,
      'Tenant Beta sem APK próprio nunca deve receber APK do Tenant Alpha',
    );

    // 5b) Beta mantém tv_app_package = 'com.global.unitviptv' e sobe APK via quick-upload com set_as_default_tv=false
    await app.db.execute(
      `UPDATE launcher_profiles SET tv_app_package = 'com.global.unitviptv'
       WHERE tenant_id = 'tenant-beta-002' AND scope = 'TENANT_DEFAULT'`,
    );
    const betaApk = buildMinimalApkBuffer('BETA_STREAM_V1');
    const betaUp = await reqJson<{ application: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: betaToken,
        body: {
          name: 'Beta Stream HD',
          package_name: 'com.betastream.hd',
          filename: 'betastream.apk',
          file_base64: betaApk.toString('base64'),
          version_code: 10,
          version_name: '1.2.0',
          set_as_default_tv: false,
        },
      },
    );
    assert.equal(betaUp.status, 201);

    // Prioridade (c): mesmo sem assignment e com tv_app_package='com.global.unitviptv',
    // /device/config resolve o app COMMERCIAL_TV ativo do tenant E ajusta launcher_profile.tv_app_package!
    const betaCfgC = await reqJson<{
      launcher_profile: { tv_app_package: string };
      primary_tv_app_download: { package_name: string; version_name: string } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: betaEnroll.json.data!.device_token });
    assert.equal(betaCfgC.status, 200);
    assert.equal(betaCfgC.json.data!.primary_tv_app_download?.package_name, 'com.betastream.hd');
    assert.equal(betaCfgC.json.data!.primary_tv_app_download?.version_name, '1.2.0');
    assert.equal(
      betaCfgC.json.data!.launcher_profile.tv_app_package,
      'com.betastream.hd',
      'Default com.global.unitviptv deve ser substituído pelo app publicado do revendedor na resposta',
    );

    // 5c) Quick-upload SEM set_as_default_tv explícito auto-vincula no banco quando ainda está no default com.global.unitviptv!
    const betaApk2 = buildMinimalApkBuffer('BETA_ULTRA_V2');
    const betaUp2 = await reqJson<{ application: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: betaToken,
        body: {
          name: 'Beta Ultra TV',
          package_name: 'com.betastream.ultra',
          filename: 'betaultra.apk',
          file_base64: betaApk2.toString('base64'),
          version_code: 20,
          version_name: '2.0.0',
        },
      },
    );
    assert.equal(betaUp2.status, 201);
    const betaProfileDb = await app.db.queryOne<{ tv_app_package: string | null }>(
      `SELECT tv_app_package FROM launcher_profiles
       WHERE tenant_id = 'tenant-beta-002' AND scope = 'TENANT_DEFAULT' AND is_active = 1
       ORDER BY version DESC LIMIT 1`,
    );
    assert.equal(betaProfileDb?.tv_app_package, 'com.betastream.ultra');

    // 5d) Prioridade (a) — atribuição explícita PRIMARY_TV no dispositivo vence (b) e (c)!
    const replaceRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${betaEnroll.json.data!.device_id}/replace-tv-app`,
      {
        token: betaToken,
        body: { application_id: betaUp.json.data!.application.id },
      },
    );
    assert.equal(replaceRes.status, 200);

    const betaCfgA = await reqJson<{
      primary_tv_app_download: { package_name: string } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: betaEnroll.json.data!.device_token });
    assert.equal(betaCfgA.status, 200);
    assert.equal(
      betaCfgA.json.data!.primary_tv_app_download?.package_name,
      'com.betastream.hd',
      'Prioridade (a) PRIMARY_TV assignment deve prevalecer sobre launcher_profile',
    );

    // 5e) Trial expirado bloqueia enroll via quick_install_code com 403 TRIAL_EXPIRED!
    const trialTenant = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Revenda Trial QuickLink',
        owner_email: 'trial-quick@teste.local',
        owner_password: 'Trial@User2026!',
        billing_mode: 'TRIAL',
      },
    });
    assert.equal(trialTenant.status, 201);
    const trialLogin = await reqJson<{ access_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'trial-quick@teste.local', password: 'Trial@User2026!' } },
    );
    const trialCust = await reqJson<{ quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: trialLogin.json.data!.access_token, body: { name: 'Cliente Trial' } },
    );
    assert.equal(trialCust.status, 201);

    await app.db.execute(
      `UPDATE tenants SET plan_expires_at = ? WHERE id = ?`,
      [new Date(Date.now() - 120_000).toISOString(), trialTenant.json.data!.id],
    );

    const enrollExpiredTrial = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: trialCust.json.data!.quick_install_code,
        device_public_key: 'ed25519_pub_trial_expired_000000001',
        wg_public_key: 'wg_pub_trial_expired_0000000000001=',
      },
    });
    assert.equal(enrollExpiredTrial.status, 403);
    assert.equal(enrollExpiredTrial.json.error?.code, 'TRIAL_EXPIRED');
  });

  it('6) Links ultra-curtos /api/v1/public/dl e /dl/:code redirecionam (302), registram IP do download e dispositivos salvam ID único + public_ip', async () => {
    const custRes = await reqJson<{
      id: string;
      quick_install_code: string;
      direct_apk_url: string;
      short_apk_url: string;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'Marcos Pendrive' },
    });
    assert.equal(custRes.status, 201);
    const code = custRes.json.data!.quick_install_code;
    assert.match(custRes.json.data!.direct_apk_url, new RegExp(`/b/${code}$`));
    assert.match(custRes.json.data!.short_apk_url, /\/tv$/);

    // Redirect universal (/tv -> /api/v1/public/dl)
    const dlUniversal = await fetch(`${baseUrl}/api/v1/public/dl`, { redirect: 'manual' });
    assert.equal(dlUniversal.status, 302);
    assert.ok(dlUniversal.headers.get('location')?.includes('.apk'));

    // Redirect rastreado por cliente (/b/:code -> /api/v1/public/dl/:code)
    const dlTracked = await fetch(`${baseUrl}/api/v1/public/dl/${code}`, { redirect: 'manual' });
    assert.equal(dlTracked.status, 302);
    assert.ok(dlTracked.headers.get('location')?.includes('.apk'));

    // Verifica que o IP do download ficou registrado no cliente
    const afterDl = await reqJson<{ last_download_ip: string | null; last_download_at: string | null }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${custRes.json.data!.id}`,
      { token: alphaToken },
    );
    assert.equal(afterDl.status, 200);
    assert.ok(afterDl.json.data!.last_download_ip);
    assert.ok(afterDl.json.data!.last_download_at);

    // Duas TV Boxes diferentes ativadas com o mesmo APK + mesmo código ganham IDs únicos + public_ip
    const dev1 = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: code,
        device_public_key: 'ed25519_pendrive_box1_0000000000001',
        wg_public_key: 'wg_pub_pendrive_box1_0000000000001=',
        hardware: { model: 'MXQ Pro 4K', local_ip: '192.168.1.50' },
      },
    });
    const dev2 = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: code,
        device_public_key: 'ed25519_pendrive_box2_0000000000002',
        wg_public_key: 'wg_pub_pendrive_box2_0000000000002=',
        hardware: { model: 'TX3 Mini', local_ip: '192.168.1.51' },
      },
    });
    assert.equal(dev1.status, 201);
    assert.equal(dev2.status, 201);
    assert.notEqual(dev1.json.data!.device_id, dev2.json.data!.device_id);

    const custWithDevices = await reqJson<{
      devices: Array<{ id: string; public_ip: string | null; local_ip: string | null }>;
    }>(baseUrl, 'GET', `/api/v1/partner/customers/${custRes.json.data!.id}`, {
      token: alphaToken,
    });
    assert.equal(custWithDevices.status, 200);
    assert.equal(custWithDevices.json.data!.devices.length, 2);
    assert.ok(custWithDevices.json.data!.devices.every((d) => Boolean(d.id && d.public_ip)));
  });
});
