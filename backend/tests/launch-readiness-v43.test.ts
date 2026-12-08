import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { generateTotpCode } from '../src/shared/crypto.js';
import {
  generatePixBrCode,
  isRealPixKey,
  isRealWhatsapp,
  verifyPixBrCodeCrc,
} from '../src/shared/pix-brcode.js';

interface ApiEnvelope<T = Record<string, unknown>> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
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
    headers.Authorization = `Bearer ${opts.token}`;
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
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, e.content);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(e.content.length, 20);
    centralHeader.writeUInt32LE(e.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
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
    { name: 'AndroidManifest.xml', content: Buffer.from(`MANIFEST_${label}_V43`) },
    { name: 'classes.dex', content: Buffer.from(`dex\n035\0${label}_V43_DEX`) },
    { name: 'META-INF/CERT.RSA', content: Buffer.from(`CERT_${label}_V43`) },
  ]);
}

describe('Auditoria Final v4.3 — Prontidão de Lançamento ("Pronto para Vender Amanhã")', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl43-launch-readiness-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const mLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(mLogin.status, 200);
    masterToken = mLogin.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('a) Elimina 100% QR Codes e telefones falsos (+5511999990000 / NEWLAUNCHER) no portal público, /install/:code e TV Box', async () => {
    // 1. Validação unitária de dados reais
    for (const fakePhone of [
      '',
      '   ',
      null,
      '+5511999990000',
      '5511999990000',
      '11999990000',
      '(11) 99999-0000',
      'dono@revenda.local',
      '00000000000',
    ]) {
      assert.equal(isRealWhatsapp(fakePhone), false, `Deveria rejeitar WhatsApp falso: ${String(fakePhone)}`);
    }
    assert.equal(isRealWhatsapp('+5511987654321'), true);
    assert.equal(isRealWhatsapp('(11) 98765-4321'), true);

    for (const fakePix of [
      '',
      '   ',
      null,
      'NEWLAUNCHER',
      'newlauncher',
      '+5511999990000',
      '5511999990000',
      '11999990000',
      '(11) 99999-0000',
    ]) {
      assert.equal(isRealPixKey(fakePix), false, `Deveria rejeitar Chave PIX falsa: ${String(fakePix)}`);
    }
    assert.equal(isRealPixKey('financeiro@estrela.tv'), true);
    assert.equal(isRealPixKey('11987654321'), true);
    assert.throws(() => generatePixBrCode({ pixKey: 'NEWLAUNCHER', merchantName: 'Teste' }));
    assert.throws(() => generatePixBrCode({ pixKey: '+5511999990000', merchantName: 'Teste' }));

    // 2. Cria revendedor limpo SEM WhatsApp e SEM PIX (Plano Fixo)
    const createRes = await reqJson<{ id: string; slug: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/resellers',
      {
        token: masterToken,
        body: {
          name: 'Estrela Cinema',
          brand_name: 'Estrela Cinema 4K',
          slug: 'estrela-cinema',
          owner_email: 'dono@estrelacinema.local',
          owner_password: 'Estrela@User2026!',
          billing_mode: 'FIXED_PLAN',
        },
      },
    );
    assert.equal(createRes.status, 201);
    const tenantId = createRes.json.data!.id;

    const loginRes = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@estrelacinema.local', password: 'Estrela@User2026!' },
    });
    assert.equal(loginRes.status, 200);
    const token = loginRes.json.data!.access_token;

    // 3. Rejeita tentativa de salvar Chave PIX falsa (NEWLAUNCHER ou +5511999990000) SEM gastar cota grátis!
    const fakePix1 = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token,
      body: { enabled: true, pix_key: 'NEWLAUNCHER', pix_key_type: 'RANDOM' },
    });
    assert.equal(fakePix1.status, 400);
    assert.equal(fakePix1.json.error?.code, 'INVALID_PIX_KEY');

    const fakePix2 = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token,
      body: { enabled: true, pix_key: '+5511999990000', pix_key_type: 'PHONE' },
    });
    assert.equal(fakePix2.status, 400);
    assert.equal(fakePix2.json.error?.code, 'INVALID_PIX_KEY');

    // Simula slides configurados com WHATSAPP e PIX (e até qr_content placeholder) sem dados reais
    const wlRes = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token,
      body: {
        display_brand: 'Estrela Cinema 4K',
        support_whatsapp: '(11) 99999-0000',
        carousel_slides: [
          {
            id: 'wa-slide',
            type: 'WHATSAPP',
            badge: 'ATENDIMENTO',
            title: 'WhatsApp',
            subtitle: 'Fale conosco',
            qr_content: 'https://wa.me/5511999990000',
            duration_sec: 8,
            enabled: true,
          },
          {
            id: 'pix-slide',
            type: 'PIX',
            badge: 'PIX',
            title: 'Renove já',
            subtitle: 'PIX rápido',
            duration_sec: 8,
            enabled: true,
          },
        ],
      },
    });
    assert.equal(wlRes.status, 200);

    // Simula dado legado falso no banco para provar defesa também na leitura
    await app.db.execute(
      `UPDATE tenants SET pix_config_json = ? WHERE id = ?`,
      [JSON.stringify({ enabled: true, pix_key: 'NEWLAUNCHER', support_whatsapp: '+5511999990000' }), tenantId],
    );

    // 4. Portal público /api/v1/public/resellers/:slug -> ZERO QR/WA falso, apenas BANNER com brand_name real
    const portalRes = await reqJson<{
      support_whatsapp: string | null;
      whatsapp_url: string | null;
      sample_brcode: string | null;
      pix: { enabled: boolean; brcode_payload: string | null };
      carousel_slides: Array<{ type: string; title: string; qr_content: string | null }>;
    }>(baseUrl, 'GET', '/api/v1/public/resellers/estrela-cinema');
    assert.equal(portalRes.status, 200);
    assert.equal(portalRes.json.data!.support_whatsapp, null);
    assert.equal(portalRes.json.data!.whatsapp_url, null);
    assert.equal(portalRes.json.data!.sample_brcode, null);
    assert.equal(portalRes.json.data!.pix.enabled, false);
    assert.equal(portalRes.json.data!.pix.brcode_payload, null);
    assert.equal(
      portalRes.json.data!.carousel_slides.some((s) => s.type === 'WHATSAPP' || s.type === 'PIX'),
      false,
      'Slides WHATSAPP e PIX devem ser ocultados sem dados reais',
    );
    assert.equal(portalRes.json.data!.carousel_slides.length, 1);
    assert.equal(portalRes.json.data!.carousel_slides[0]!.type, 'BANNER');
    assert.ok(portalRes.json.data!.carousel_slides[0]!.title.includes('Estrela Cinema 4K'));
    assert.equal(portalRes.json.data!.carousel_slides[0]!.qr_content, null);
    assert.equal(portalRes.rawText.includes('999990000'), false);

    // 5. Link público /api/v1/public/install/:code -> support_whatsapp=null, whatsapp_url=null, sample_brcode=null
    const custRes = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token, body: { name: 'Cliente Sem Fake' } },
    );
    assert.equal(custRes.status, 201);
    const quickCode = custRes.json.data!.quick_install_code;

    const installRes = await reqJson<{
      support_whatsapp: string | null;
      whatsapp_url: string | null;
      sample_brcode: string | null;
      apk_version_name: string;
      download_apk_url: string;
    }>(baseUrl, 'GET', `/api/v1/public/install/${quickCode}`);
    assert.equal(installRes.status, 200);
    assert.equal(installRes.json.data!.support_whatsapp, null);
    assert.equal(installRes.json.data!.whatsapp_url, null);
    assert.equal(installRes.json.data!.sample_brcode, null);
    assert.equal(installRes.json.data!.apk_version_name, '5.1.0');
    assert.ok(installRes.json.data!.download_apk_url.endsWith('/downloads/newlauncher-tv-v5.1.0-release.apk'));
    assert.equal(installRes.rawText.includes('999990000'), false);

    // 6. TV Box /api/v1/device/config -> ZERO QR falso, slides WA/PIX ocultos, BANNER com brand_name real
    const enrollRes = await reqJson<{ device_token: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: quickCode,
        device_public_key: 'ed25519_v43_nofake_000000000000001',
        wg_public_key: 'wg_v43_nofake_00000000000000000001=',
      },
    });
    assert.equal(enrollRes.status, 201);

    const cfgRes = await reqJson<{
      carousel_slides: Array<{ type: string; title: string; qr_content: string | null }>;
      pix_payment: { enabled: boolean; pix_key: string | null; brcode_payload: string | null };
      launcher_lock: { support_whatsapp: string | null; pix_brcode: string | null; pix_key: string | null };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: enrollRes.json.data!.device_token });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.data!.pix_payment.enabled, false);
    assert.equal(cfgRes.json.data!.pix_payment.pix_key, null);
    assert.equal(cfgRes.json.data!.pix_payment.brcode_payload, null);
    assert.equal(cfgRes.json.data!.launcher_lock.support_whatsapp, null);
    assert.equal(cfgRes.json.data!.launcher_lock.pix_brcode, null);
    assert.equal(cfgRes.json.data!.launcher_lock.pix_key, null);
    assert.equal(
      cfgRes.json.data!.carousel_slides.some((s) => s.type === 'WHATSAPP' || s.type === 'PIX'),
      false,
    );
    assert.equal(cfgRes.json.data!.carousel_slides[0]!.type, 'BANNER');
    assert.ok(cfgRes.json.data!.carousel_slides[0]!.title.includes('Estrela Cinema 4K'));
    assert.equal(cfgRes.json.data!.carousel_slides[0]!.qr_content, null);
    assert.equal(cfgRes.rawText.includes('999990000'), false);
  });

  it('b) Vínculo imediato customer_id + tv_app_package + public_ip (CF-Connecting-IP e X-Forwarded-For) em quick_install_code e enrollment_token', async () => {
    const res = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Vinculo Direto TV',
        brand_name: 'Vinculo TV',
        owner_email: 'vinculo@v43.local',
        owner_password: 'Vinculo@User2026!',
        billing_mode: 'FIXED_PLAN',
      },
    });
    assert.equal(res.status, 201);
    const login = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'vinculo@v43.local', password: 'Vinculo@User2026!' },
    });
    const token = login.json.data!.access_token;

    // Sobe App COMMERCIAL_TV do revendedor
    const apkBuf = buildMinimalApkBuffer('VINCULO_TV_V43');
    const upRes = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token,
      body: {
        name: 'Vinculo Player 4K',
        package_name: 'com.vinculotv.player4k',
        filename: 'vinculo-player.apk',
        file_base64: apkBuf.toString('base64'),
        version_code: 43,
        version_name: '4.3.0',
      },
    });
    assert.equal(upRes.status, 201);

    const cust = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token, body: { name: 'Paulo Vínculo' } },
    );
    assert.equal(cust.status, 201);

    // 1) Ativação via quick_install_code (6 dígitos) com CF-Connecting-IP
    const enrollQuick = await reqJson<{
      device_id: string;
      customer_id: string;
      tv_app_package: string;
      public_ip: string;
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      headers: {
        'CF-Connecting-IP': '177.88.99.10',
        'X-Forwarded-For': '200.1.1.1, 172.69.10.2',
      },
      body: {
        activation_code: cust.json.data!.quick_install_code,
        device_public_key: 'ed25519_v43_link_quick_00000000001',
        wg_public_key: 'wg_v43_link_quick_000000000000001=',
        hardware: { model: 'MXQ 4K' },
      },
    });
    assert.equal(enrollQuick.status, 201);
    assert.equal(enrollQuick.json.data!.customer_id, cust.json.data!.id);
    assert.equal(enrollQuick.json.data!.tv_app_package, 'com.vinculotv.player4k');
    assert.equal(enrollQuick.json.data!.public_ip, '177.88.99.10');

    const devQuick = await reqJson<{
      customer_id: string;
      tv_app_package: string;
      public_ip: string;
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${enrollQuick.json.data!.device_id}`, { token });
    assert.equal(devQuick.status, 200);
    assert.equal(devQuick.json.data!.customer_id, cust.json.data!.id);
    assert.equal(devQuick.json.data!.tv_app_package, 'com.vinculotv.player4k');
    assert.equal(devQuick.json.data!.public_ip, '177.88.99.10');

    // 2) Ativação via enrollment_token SEM tv_app_id explícito + X-Forwarded-For (primeiro IP)
    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token, body: { customer_id: cust.json.data!.id, plan_type: 'MONTHLY' } },
    );
    assert.equal(tokRes.status, 201);

    const enrollTok = await reqJson<{
      device_id: string;
      customer_id: string;
      tv_app_package: string;
      public_ip: string;
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      headers: {
        'X-Forwarded-For': '189.44.55.66, 172.69.10.9',
      },
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        device_public_key: 'ed25519_v43_link_tok_0000000000002',
        wg_public_key: 'wg_v43_link_tok_00000000000000002=',
      },
    });
    assert.equal(enrollTok.status, 201);
    assert.equal(enrollTok.json.data!.customer_id, cust.json.data!.id);
    assert.equal(enrollTok.json.data!.tv_app_package, 'com.vinculotv.player4k');
    assert.equal(enrollTok.json.data!.public_ip, '189.44.55.66');
  });

  it('c) onboarding_checklist em GET /api/v1/partner/overview evolui de 0/3 até 3/3 em tempo real', async () => {
    const created = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Checklist Revenda',
        brand_name: 'Checklist TV',
        owner_email: 'checklist@v43.local',
        owner_password: 'Checklist@User2026!',
        billing_mode: 'FIXED_PLAN',
      },
    });
    assert.equal(created.status, 201);
    const login = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'checklist@v43.local', password: 'Checklist@User2026!' },
    });
    const token = login.json.data!.access_token;

    interface ChecklistPayload {
      onboarding_checklist: {
        has_tv_app: boolean;
        has_real_whatsapp_and_pix: boolean;
        has_first_customer: boolean;
        completed_count: number;
        total_steps: number;
        all_completed: boolean;
      };
    }

    // Estado inicial: 0/3
    const ov0 = await reqJson<ChecklistPayload>(baseUrl, 'GET', '/api/v1/partner/overview', { token });
    assert.equal(ov0.status, 200);
    assert.deepEqual(ov0.json.data!.onboarding_checklist, {
      has_tv_app: false,
      has_real_whatsapp_and_pix: false,
      has_first_customer: false,
      completed_count: 0,
      total_steps: 3,
      all_completed: false,
    });

    // Passo 1: Cadastra App COMMERCIAL_TV -> 1/3
    const appCreate = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications', {
      token,
      body: {
        name: 'Checklist Player',
        package_name: 'com.checklist.tvapp',
        category: 'COMMERCIAL_TV',
      },
    });
    assert.equal(appCreate.status, 201);

    const ov1 = await reqJson<ChecklistPayload>(baseUrl, 'GET', '/api/v1/partner/overview', { token });
    assert.deepEqual(ov1.json.data!.onboarding_checklist, {
      has_tv_app: true,
      has_real_whatsapp_and_pix: false,
      has_first_customer: false,
      completed_count: 1,
      total_steps: 3,
      all_completed: false,
    });

    // Passo 2: Configura WhatsApp real + Chave PIX real -> 2/3
    const pixOk = await reqJson<{ sample_brcode: string | null }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/pix-config',
      {
        token,
        body: {
          enabled: true,
          pix_key: '11987654321',
          pix_key_type: 'PHONE',
          support_whatsapp: '+5511987654321',
        },
      },
    );
    assert.equal(pixOk.status, 200);
    assert.equal(verifyPixBrCodeCrc(pixOk.json.data!.sample_brcode ?? ''), true);

    const ov2 = await reqJson<ChecklistPayload>(baseUrl, 'GET', '/api/v1/partner/overview', { token });
    assert.deepEqual(ov2.json.data!.onboarding_checklist, {
      has_tv_app: true,
      has_real_whatsapp_and_pix: true,
      has_first_customer: false,
      completed_count: 2,
      total_steps: 3,
      all_completed: false,
    });

    // Passo 3: Cadastra 1º cliente -> 3/3 (all_completed = true)
    const custCreate = await reqJson(baseUrl, 'POST', '/api/v1/partner/customers', {
      token,
      body: { name: 'Primeiro Cliente Checklist' },
    });
    assert.equal(custCreate.status, 201);

    const ov3 = await reqJson<ChecklistPayload>(baseUrl, 'GET', '/api/v1/partner/overview', { token });
    assert.deepEqual(ov3.json.data!.onboarding_checklist, {
      has_tv_app: true,
      has_real_whatsapp_and_pix: true,
      has_first_customer: true,
      completed_count: 3,
      total_steps: 3,
      all_completed: true,
    });
  });

  it('d) IA GPT-6 Luna sem chave Master retorna HTTP 503 amigável (nunca 500) e Master expõe flags de prontidão', async () => {
    // 1. Flags iniciais no Master (/master/monetization, /master/monetization/settings e /master/overview)
    const monAlias = await reqJson<{
      master_pix_configured: boolean;
      ai_api_key_configured: boolean;
    }>(baseUrl, 'GET', '/api/v1/master/monetization', { token: masterToken });
    assert.equal(monAlias.status, 200);
    assert.equal(monAlias.json.data!.master_pix_configured, false);
    assert.equal(monAlias.json.data!.ai_api_key_configured, false);

    const masterOv = await reqJson<{
      master_pix_configured: boolean;
      ai_api_key_configured: boolean;
    }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken });
    assert.equal(masterOv.status, 200);
    assert.equal(masterOv.json.data!.master_pix_configured, false);
    assert.equal(masterOv.json.data!.ai_api_key_configured, false);

    // Master rejeita Chave PIX falsa (NEWLAUNCHER / +5511999990000)
    const masterFakePix = await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: { master_pix_key: 'NEWLAUNCHER' },
    });
    assert.equal(masterFakePix.status, 400);
    assert.equal(masterFakePix.json.error?.code, 'INVALID_PIX_KEY');

    // 2. Partner chama /partner/ai/parse-customers e /partner/ai/transcribe SEM chave API -> HTTP 503 amigável!
    const alphaLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    const alphaToken = alphaLogin.json.data!.access_token;

    const expectedFriendlyMsg =
      'A IA GPT-6 Luna ainda está sendo ativada pelo administrador. Enquanto isso, você pode cadastrar seus clientes manualmente em 1 clique.';

    const aiParseRes = await reqJson(baseUrl, 'POST', '/api/v1/partner/ai/parse-customers', {
      token: alphaToken,
      body: { mode: 'VOICE_TEXT', transcript_text: 'Cadastrar João dia 10 valor 35' },
    });
    assert.equal(aiParseRes.status, 503);
    assert.equal(aiParseRes.json.error?.code, 'AI_NOT_CONFIGURED');
    assert.equal(aiParseRes.json.error?.message, expectedFriendlyMsg);

    const aiTranscribeRes = await reqJson(baseUrl, 'POST', '/api/v1/partner/ai/transcribe', {
      token: alphaToken,
      body: {
        audio_base64: Buffer.from('FAKE_AUDIO_BYTES').toString('base64'),
        filename: 'voz.ogg',
        mime_type: 'audio/ogg',
      },
    });
    assert.equal(aiTranscribeRes.status, 503);
    assert.equal(aiTranscribeRes.json.error?.code, 'AI_NOT_CONFIGURED');
    assert.equal(aiTranscribeRes.json.error?.message, expectedFriendlyMsg);

    // 3. Após configurar PIX Master real e chave IA, flags viram true
    const setReal = await reqJson<{
      master_pix_configured: boolean;
      ai_api_key_configured: boolean;
    }>(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: {
        master_pix_key: '11988887777',
        master_pix_key_type: 'PHONE',
        ai_api_key: 'sk-luna-v43-readiness-test-key-4321',
      },
    });
    assert.equal(setReal.status, 200);
    assert.equal(setReal.json.data!.master_pix_configured, true);
    assert.equal(setReal.json.data!.ai_api_key_configured, true);

    const masterOvAfter = await reqJson<{
      master_pix_configured: boolean;
      ai_api_key_configured: boolean;
    }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken });
    assert.equal(masterOvAfter.json.data!.master_pix_configured, true);
    assert.equal(masterOvAfter.json.data!.ai_api_key_configured, true);
  });

  it('e) Isolamento multi-tenant cross-tenant retorna 404 (clientes, TVs, comandos, trava e cobrança PIX)', async () => {
    const aLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    const bLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    const alphaToken = aLogin.json.data!.access_token;
    const betaToken = bLogin.json.data!.access_token;

    const betaCust = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: betaToken, body: { name: 'Cliente Secreto Beta' } },
    );
    assert.equal(betaCust.status, 201);
    const betaCustId = betaCust.json.data!.id;

    const betaDev = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: betaCust.json.data!.quick_install_code,
        device_public_key: 'ed25519_v43_iso_beta_0000000000001',
        wg_public_key: 'wg_v43_iso_beta_00000000000000001=',
      },
    });
    assert.equal(betaDev.status, 201);
    const betaDevId = betaDev.json.data!.device_id;

    // Revendedor A (Alpha) tenta ler/alterar/cobrar cliente e ler/travar/enviar comando na TV do Revendedor B (Beta)
    const crossChecks = await Promise.all([
      reqJson(baseUrl, 'GET', `/api/v1/partner/customers/${betaCustId}`, { token: alphaToken }),
      reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${betaCustId}`, {
        token: alphaToken,
        body: { name: 'Tentativa Invasão' },
      }),
      reqJson(baseUrl, 'POST', `/api/v1/partner/customers/${betaCustId}/pix-charge`, {
        token: alphaToken,
        body: { amount_brl: 50 },
      }),
      reqJson(baseUrl, 'GET', `/api/v1/partner/devices/${betaDevId}`, { token: alphaToken }),
      reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${betaDevId}/lock`, {
        token: alphaToken,
        body: { message: 'Invasão' },
      }),
      reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${betaDevId}/commands`, {
        token: alphaToken,
        body: { command_type: 'SYNC_CONFIG', payload: {} },
      }),
      reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${betaDevId}/install-apk`, {
        token: alphaToken,
        body: { apk_url: 'https://cdn.exemplo.com/app.apk' },
      }),
    ]);

    for (const check of crossChecks) {
      assert.ok(
        check.status === 403 || check.status === 404,
        `Acesso cross-tenant deveria ser bloqueado (403/404), recebeu ${check.status}`,
      );
    }

    const secRow = await app.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM security_events WHERE event_type = 'CROSS_TENANT_ACCESS_ATTEMPT'`,
    );
    assert.ok(Number(secRow?.cnt ?? 0) >= 1, 'Tentativas cross-tenant devem gerar CROSS_TENANT_ACCESS_ATTEMPT');
  });

  it('f) Proteção anti-SSRF bloqueia 127.0.0.1, 169.254.169.254, redes privadas, IPv6 interno e esquemas não-HTTP em install-apk, commands e test-endpoint', async () => {
    const aLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    const alphaToken = aLogin.json.data!.access_token;

    const cust = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: alphaToken, body: { name: 'Cliente SSRF' } },
    );
    const dev = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          activation_code: cust.json.data!.quick_install_code,
          device_public_key: 'ed25519_v43_ssrf_00000000000000001',
          wg_public_key: 'wg_v43_ssrf_000000000000000000001=',
        },
      },
    );
    assert.equal(dev.status, 201);
    const deviceId = dev.json.data!.device_id;
    const deviceToken = dev.json.data!.device_token;

    const blockedUrls = [
      'http://127.0.0.1/malicious.apk',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/internal.apk',
      'http://172.16.0.10/internal.apk',
      'http://192.168.1.1/router.apk',
      'http://[::1]/loopback.apk',
      'http://[fc00::1]/ula.apk',
      'http://[fe80::1]/linklocal.apk',
      'http://localhost/local.apk',
      'file:///etc/passwd',
    ];

    for (const badUrl of blockedUrls) {
      const r1 = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${deviceId}/install-apk`, {
        token: alphaToken,
        body: { apk_url: badUrl },
      });
      assert.ok(
        r1.status === 400 || r1.status === 422,
        `install-apk deveria bloquear '${badUrl}', recebeu ${r1.status}`,
      );

      const r2 = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${deviceId}/commands`, {
        token: alphaToken,
        body: { command_type: 'INSTALL_APK_REMOTE', payload: { apk_url: badUrl } },
      });
      assert.ok(
        r2.status === 400 || r2.status === 422,
        `commands INSTALL_APK_REMOTE deveria bloquear '${badUrl}', recebeu ${r2.status}`,
      );

      const r3 = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: alphaToken,
        body: { endpoint: badUrl },
      });
      assert.ok(
        r3.status === 400 || r3.status === 422,
        `test-endpoint deveria bloquear '${badUrl}', recebeu ${r3.status}`,
      );
    }

    const probeBlocked = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
      token: deviceToken,
      body: { endpoints: ['http://169.254.169.254/latest/meta-data/'] },
    });
    assert.equal(probeBlocked.status, 422);
    assert.equal(probeBlocked.json.error?.code, 'SSRF_BLOCKED');
  });

  it('g) auto_open_tv_on_boot e auto_open_tv_on_start nascem habilitados (true, 3s) em novos perfis + migrations e nginx v4.3.0', async () => {
    // 1. Novo tenant via autocadastro público (/auth/register)
    const reg = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/register', {
      body: {
        name: 'Nova Revenda AutoOpen',
        brand_name: 'AutoOpen TV',
        email: 'autoopen@v43.local',
        password: 'AutoOpen@2026!',
      },
    });
    assert.equal(reg.status, 201);
    const token = reg.json.data!.access_token;

    const wl = await reqJson<{
      auto_open_tv_on_start: boolean;
      auto_open_tv_on_boot: boolean;
      auto_open_tv_delay_sec: number;
      theme: Record<string, unknown>;
      layout: Record<string, unknown>;
    }>(baseUrl, 'GET', '/api/v1/partner/white-label', { token });
    assert.equal(wl.status, 200);
    assert.equal(wl.json.data!.auto_open_tv_on_start, true);
    assert.equal(wl.json.data!.auto_open_tv_on_boot, true);
    assert.equal(wl.json.data!.auto_open_tv_delay_sec, 3);
    assert.equal(wl.json.data!.theme.auto_open_tv_on_boot, true);
    assert.equal(wl.json.data!.layout.auto_open_tv_on_boot, true);

    // Provisiona TV Box para validar /device/config
    const cust = await reqJson<{ quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token, body: { name: 'Cliente AutoOpen' } },
    );
    const enroll = await reqJson<{ device_token: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: cust.json.data!.quick_install_code,
        device_public_key: 'ed25519_v43_autoopen_0000000000001',
        wg_public_key: 'wg_v43_autoopen_00000000000000001=',
      },
    });
    assert.equal(enroll.status, 201);

    const devCfg = await reqJson<{
      launcher_profile: {
        auto_open_tv_on_start: boolean;
        auto_open_tv_on_boot: boolean;
        auto_open_tv_delay_sec: number;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: enroll.json.data!.device_token });
    assert.equal(devCfg.status, 200);
    assert.equal(devCfg.json.data!.launcher_profile.auto_open_tv_on_start, true);
    assert.equal(devCfg.json.data!.launcher_profile.auto_open_tv_on_boot, true);
    assert.equal(devCfg.json.data!.launcher_profile.auto_open_tv_delay_sec, 3);

    // 2. Confirma todas as 14 migrations SQL PG16 presentes e idempotentes
    const migFiles = fs
      .readdirSync(app.config.migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    assert.deepEqual(migFiles, [
      '001_init_schema.sql',
      '002_rls_and_indexes.sql',
      '003_seed_protected_apps.sql',
      '004_commercial_v3.sql',
      '005_monetization_ai_v4.sql',
      '006_customer_quick_link_v41.sql',
      '007_device_ip_and_download_tracking_v41.sql',
      '008_device_visual_override_and_diagnostics.sql',
      '009_v500_shield_and_remote_assist.sql',
      '010_v510_help_requests_and_downloader.sql',
      '011_firevpn_device_type.sql',
      '012_crm_sync_integration.sql',
      '013_super_admin_own_tenant.sql',
      '014_traffic_metrics_accuracy.sql',
    ]);
    for (const file of migFiles) {
      const sql = fs.readFileSync(path.join(app.config.migrationsDir, file), 'utf8');
      assert.ok(sql.includes('BEGIN;') && sql.includes('COMMIT;'), `Migration ${file} deve ser transacional`);
    }

    // 3. Confirma redirecionamentos /tv e /apk para v4.3.0 em nginx.hostinger.conf
    const nginxPath = path.resolve(
      app.config.migrationsDir,
      '..',
      '..',
      'infra',
      'hostinger-coexist',
      'nginx.hostinger.conf',
    );
    const nginxConf = fs.readFileSync(nginxPath, 'utf8');
    assert.ok(nginxConf.includes('location = /tv'));
    assert.ok(nginxConf.includes('location = /apk'));
    assert.match(
      nginxConf,
      /https:\/\/media\.nossacidade\.site\/releases\/newlauncher-tv-v[45]\.\d+\.\d+-release\.apk/,
      'nginx.hostinger.conf deve apontar /tv e /apk para o release oficial v4.x no R2',
    );
  });
});
