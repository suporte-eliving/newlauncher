import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { buildAiChatPayload, usesReasoningOrNextGenOpenAiParams } from '../src/modules/ai/service.js';
import { generateTotpCode } from '../src/shared/crypto.js';
import { verifyPixBrCodeCrc } from '../src/shared/pix-brcode.js';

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
): Promise<{ status: number; json: ApiEnvelope<T> }> {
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
  const json = (await resp.json()) as ApiEnvelope<T>;
  return { status: resp.status, json };
}

function buildMinimalApkBuffer(packageName: string, versionCode = 100, versionName = '1.0.0'): Buffer {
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
  const encoded: Buffer[] = [];
  const offsets: number[] = [];
  let cursor = 0;
  for (const s of strings) {
    offsets.push(cursor);
    const utf8 = Buffer.from(s, 'utf8');
    const entry = Buffer.concat([Buffer.from([s.length, utf8.length]), utf8, Buffer.from([0])]);
    encoded.push(entry);
    cursor += entry.length;
  }
  const rawPool = Buffer.concat(encoded);
  const padLen = (4 - (rawPool.length % 4)) % 4;
  const paddedPool = padLen > 0 ? Buffer.concat([rawPool, Buffer.alloc(padLen)]) : rawPool;

  const offsetsBuf = Buffer.alloc(strings.length * 4);
  offsets.forEach((off, i) => offsetsBuf.writeUInt32LE(off, i * 4));
  const spHeader = Buffer.alloc(28);
  spHeader.writeUInt16LE(0x0001, 0);
  spHeader.writeUInt16LE(28, 2);
  spHeader.writeUInt32LE(28 + offsetsBuf.length + paddedPool.length, 4);
  spHeader.writeUInt32LE(strings.length, 8);
  spHeader.writeUInt32LE(1 << 8, 16);
  spHeader.writeUInt32LE(28 + offsetsBuf.length, 20);
  const spChunk = Buffer.concat([spHeader, offsetsBuf, paddedPool]);

  const startElem = (
    nameIdx: number,
    attrs: Array<{ nameIdx: number; rawValIdx: number; dataType: number; data: number }>,
  ): Buffer => {
    const ext = Buffer.alloc(20);
    ext.writeInt32LE(-1, 0);
    ext.writeInt32LE(nameIdx, 4);
    ext.writeUInt16LE(20, 8);
    ext.writeUInt16LE(20, 10);
    ext.writeUInt16LE(attrs.length, 12);
    const attrBufs = attrs.map((a) => {
      const b = Buffer.alloc(20);
      b.writeInt32LE(-1, 0);
      b.writeInt32LE(a.nameIdx, 4);
      b.writeInt32LE(a.rawValIdx, 8);
      b.writeUInt16LE(8, 12);
      b[15] = a.dataType;
      b.writeInt32LE(a.data, 16);
      return b;
    });
    const body = Buffer.concat([ext, ...attrBufs]);
    const hdr = Buffer.alloc(16);
    hdr.writeUInt16LE(0x0102, 0);
    hdr.writeUInt16LE(16, 2);
    hdr.writeUInt32LE(16 + body.length, 4);
    hdr.writeUInt32LE(1, 8);
    hdr.writeInt32LE(-1, 12);
    return Buffer.concat([hdr, body]);
  };

  const manifestElem = startElem(0, [
    { nameIdx: 1, rawValIdx: 2, dataType: 0x03, data: 2 },
    { nameIdx: 3, rawValIdx: -1, dataType: 0x10, data: versionCode },
    { nameIdx: 4, rawValIdx: 5, dataType: 0x03, data: 5 },
  ]);
  const sdkElem = startElem(6, [{ nameIdx: 7, rawValIdx: -1, dataType: 0x10, data: 21 }]);
  const chunks = Buffer.concat([spChunk, manifestElem, sdkElem]);
  const root = Buffer.alloc(8);
  root.writeUInt16LE(0x0003, 0);
  root.writeUInt16LE(8, 2);
  root.writeUInt32LE(8 + chunks.length, 4);
  const manifest = Buffer.concat([root, chunks]);

  const entries = [
    { name: 'AndroidManifest.xml', content: manifest },
    { name: 'classes.dex', content: Buffer.from('dex\n035\0V4_MONETIZATION_TEST') },
    { name: 'META-INF/CERT.RSA', content: Buffer.from('V4_TEST_CERT') },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(e.content.length, 18);
    lh.writeUInt32LE(e.content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, e.content);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(e.content.length, 20);
    ch.writeUInt32LE(e.content.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + e.content.length;
  }
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cd, eocd]);
}

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('NewLauncher v4.0 — Monetização Sob Demanda, 4 Blindagens, PIX Master e IA GPT-6 Luna', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;

  let masterToken: string;
  let masterWebhookToken: string;

  let trialToken: string;
  let trialTenantId: string;
  let betaToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl4-monetization-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const masterLogin = await reqJson<{ access_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      {
        body: {
          email: app.config.seedMasterEmail,
          password: app.config.seedMasterPassword,
          totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
        },
      },
    );
    assert.equal(masterLogin.status, 200);
    masterToken = masterLogin.json.data!.access_token;

    const betaLogin = await reqJson<{ access_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      {
        body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
      },
    );
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Configurações Master Monetização, PIX Master & Chave API GPT-6 Luna criptografada AES-256-GCM sem vazar texto puro', async () => {
    // Partner não acessa configurações Master
    const partnerDenied = await reqJson(baseUrl, 'GET', '/api/v1/master/monetization/settings', {
      token: betaToken,
    });
    assert.equal(partnerDenied.status, 403);

    const initial = await reqJson<{
      base_plan_price_brl: number;
      single_change_price_brl: number;
      pack_3_changes_price_brl: number;
      pack_6_changes_price_brl: number;
      ai_monthly_price_brl: number;
      extra_100_clients_price_brl: number;
      ai_free_days: number;
      trial_ai_demo_limit: number;
      ai_api_key_configured: boolean;
      master_pix_webhook_token: string;
      master_pix_webhook_url: string;
    }>(baseUrl, 'GET', '/api/v1/master/monetization/settings', { token: masterToken });

    assert.equal(initial.status, 200);
    assert.equal(initial.json.data?.base_plan_price_brl, 100);
    assert.equal(initial.json.data?.single_change_price_brl, 20);
    assert.equal(initial.json.data?.pack_3_changes_price_brl, 50);
    assert.equal(initial.json.data?.pack_6_changes_price_brl, 90);
    assert.equal(initial.json.data?.ai_monthly_price_brl, 50);
    assert.equal(initial.json.data?.extra_100_clients_price_brl, 50);
    assert.equal(initial.json.data?.ai_free_days, 7);
    assert.equal(initial.json.data?.trial_ai_demo_limit, 3);
    assert.equal(initial.json.data?.ai_api_key_configured, false);
    assert.ok(initial.json.data?.master_pix_webhook_token.startsWith('pixmwh_'));
    assert.ok(initial.json.data?.master_pix_webhook_url.endsWith('/api/v1/webhooks/pix-master'));
    masterWebhookToken = initial.json.data!.master_pix_webhook_token;

    const secretApiKey = 'sk-luna-super-secret-production-key-9876';
    const updated = await reqJson<{
      master_pix_key: string;
      ai_provider: string;
      ai_model: string;
      ai_api_key_configured: boolean;
      ai_api_key_mask: string;
      master_pix_sample_brcode: string;
    }>(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: {
        master_pix_key: '11999998888',
        master_pix_key_type: 'PHONE',
        master_pix_merchant_name: 'NEWLAUNCHER OFICIAL',
        master_pix_merchant_city: 'SAO PAULO',
        ai_provider: 'openai',
        ai_model: 'gpt-6-luna',
        ai_api_key: secretApiKey,
      },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data?.ai_api_key_configured, true);
    assert.equal(updated.json.data?.ai_api_key_mask, 'sk-...9876');
    assert.equal(verifyPixBrCodeCrc(updated.json.data!.master_pix_sample_brcode), true);

    // Chave em texto puro NUNCA aparece na resposta HTTP nem no banco
    const rawHttpStr = JSON.stringify(updated.json);
    assert.ok(!rawHttpStr.includes(secretApiKey), 'Chave API nunca pode aparecer em texto puro na API');
    assert.equal('ai_api_key_enc' in (updated.json.data ?? {}), false);

    const rawDbRow = await app.db.queryOne<{ ai_api_key_enc: string; ai_api_key_mask: string }>(
      `SELECT ai_api_key_enc, ai_api_key_mask FROM platform_monetization_settings WHERE id = 'default'`,
    );
    assert.ok(rawDbRow?.ai_api_key_enc.startsWith('aes256gcm$'));
    assert.ok(!rawDbRow?.ai_api_key_enc.includes('super-secret'));
    assert.equal(rawDbRow?.ai_api_key_mask, 'sk-...9876');

    // Testa conexão GPT-6 Luna mockada de forma determinística
    let capturedAuthHeader = '';
    let capturedModel = '';
    app.setAiFetch(async (_input, init) => {
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeader = hdrs.Authorization ?? '';
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      capturedModel = parsedBody.model ?? '';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OK' } }],
          usage: { prompt_tokens: 15, completion_tokens: 2, total_tokens: 17 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const testConn = await reqJson<{ ok: boolean; model: string; reply_preview: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/ai/test-connection',
      { token: masterToken },
    );
    assert.equal(testConn.status, 200);
    assert.equal(testConn.json.data?.ok, true);
    assert.equal(testConn.json.data?.model, 'gpt-6-luna');
    assert.equal(capturedAuthHeader, `Bearer ${secretApiKey}`);
    assert.equal(capturedModel, 'gpt-6-luna');
  });

  it('2) Blindagem #1 — Trial 2h bloqueia 7 dias IA grátis e cotas de produção, permite prévia livre e até 3 degustações IA (4ª bloqueada)', async () => {
    const reg = await reqJson<{
      access_token: string;
      tenant: { id: string; billing_mode: string };
      quotas: {
        free_quotas: {
          image: { total: number; remaining: number };
          app: { total: number; remaining: number };
          pix: { total: number; remaining: number };
        };
        ai: { status: string; mode: string; demo_limit: number; free_until: string | null };
      };
    }>(baseUrl, 'POST', '/api/v1/auth/register', {
      body: {
        name: 'Revenda Blindagem Trial',
        brand_name: 'Blindagem TV',
        email: 'blindagem.trial@v4.local',
        password: 'TrialV4@2026!',
        whatsapp: '11912345678',
      },
    });
    assert.equal(reg.status, 201);
    trialToken = reg.json.data!.access_token;
    trialTenantId = reg.json.data!.tenant.id;
    assert.equal(reg.json.data?.quotas.free_quotas.image.total, 0);
    assert.equal(reg.json.data?.quotas.free_quotas.app.total, 0);
    assert.equal(reg.json.data?.quotas.free_quotas.pix.total, 0);
    assert.equal(reg.json.data?.quotas.ai.free_until, null);
    assert.equal(reg.json.data?.quotas.ai.status, 'TRIAL_DEMO');
    assert.equal(reg.json.data?.quotas.ai.demo_limit, 3);

    // Upload de imagem para prévia 16:9 é 100% gratuito mesmo no Trial!
    const trialAsset = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: trialToken,
      body: {
        kind: 'LOGO',
        filename: 'trial-logo.png',
        mime_type: 'image/png',
        file_base64: TINY_PNG_B64,
      },
    });
    assert.equal(trialAsset.status, 201);

    // Preview-cost informa necessidade de upgrade sem debitar
    const previewTrial = await reqJson<{
      image_changed: boolean;
      credits_required: number;
      has_enough_quota: boolean;
      requires_trial_upgrade: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/white-label/preview-cost', {
      token: trialToken,
      body: { logo_asset_id: trialAsset.json.data!.id },
    });
    assert.equal(previewTrial.status, 200);
    assert.equal(previewTrial.json.data?.image_changed, true);
    assert.equal(previewTrial.json.data?.credits_required, 1);
    assert.equal(previewTrial.json.data?.has_enough_quota, false);
    assert.equal(previewTrial.json.data?.requires_trial_upgrade, true);

    // Publicar apenas texto/cor no Trial funciona sem cobrar
    const textOnly = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: trialToken,
      body: { display_brand: 'Blindagem TV Demo', theme: { primaryColor: '#16a34a' } },
    });
    assert.equal(textOnly.status, 200);

    // Publicar imagem, app ou chave PIX no Trial -> 402 TRIAL_UPGRADE_REQUIRED
    const pubImgBlocked = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: trialToken,
      body: { logo_asset_id: trialAsset.json.data!.id },
    });
    assert.equal(pubImgBlocked.status, 402);
    assert.equal(pubImgBlocked.json.error?.code, 'TRIAL_UPGRADE_REQUIRED');
    assert.ok(Array.isArray(pubImgBlocked.json.error?.details?.packages));

    const pixBlocked = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: trialToken,
      body: { enabled: true, pix_key: '11912345678', pix_key_type: 'PHONE' },
    });
    assert.equal(pixBlocked.status, 402);
    assert.equal(pixBlocked.json.error?.code, 'TRIAL_UPGRADE_REQUIRED');

    // IA no Trial: permite até 3 degustações e bloqueia a 4ª com 402 AI_DEMO_LIMIT_REACHED
    let aiCallSeq = 0;
    app.setAiFetch(async () => {
      aiCallSeq++;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  customers: [
                    {
                      full_name: `Cliente Demo IA ${aiCallSeq}`,
                      phone: `551199990000${aiCallSeq}`,
                      due_day: 10,
                      monthly_fee_cents: 3500,
                      app_username: `demo_user_${aiCallSeq}`,
                      app_password: `DemoPass#${aiCallSeq}`,
                      notes: 'Extraído por voz',
                      confidence: 0.96,
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    for (let i = 1; i <= 3; i++) {
      const parsed = await reqJson<{ customers: Array<{ full_name: string; monthly_fee_cents: number }> }>(
        baseUrl,
        'POST',
        '/api/v1/partner/ai/parse-customers',
        {
          token: trialToken,
          body: { mode: 'VOICE_TEXT', transcript_text: `Cadastrar Cliente Demo IA ${i} dia 10 valor 35 reais` },
        },
      );
      assert.equal(parsed.status, 200, `Degustação IA #${i} no Trial deve ser permitida`);
      assert.equal(parsed.json.data?.customers.length, 1);
      assert.equal(parsed.json.data?.customers[0]?.monthly_fee_cents, 3500);

      const saved = await reqJson<{ imported_count: number }>(
        baseUrl,
        'POST',
        '/api/v1/partner/customers/bulk',
        {
          token: trialToken,
          body: { source: 'AI_VOICE', customers: parsed.json.data!.customers },
        },
      );
      assert.equal(saved.status, 201);
      assert.equal(saved.json.data?.imported_count, 1);
    }

    // 4ª degustação IA no Trial -> BLOQUEADA (402 AI_DEMO_LIMIT_REACHED)!
    const fourthDemo = await reqJson(baseUrl, 'POST', '/api/v1/partner/ai/parse-customers', {
      token: trialToken,
      body: { mode: 'VOICE_TEXT', transcript_text: 'Cadastrar quarto cliente no trial' },
    });
    assert.equal(fourthDemo.status, 402);
    assert.equal(fourthDemo.json.error?.code, 'AI_DEMO_LIMIT_REACHED');
    assert.equal(fourthDemo.json.error?.details?.recommended_item_code, 'ACTIVATE_PLAN_100');
  });

  it('3) Ativação Plano R$ 100 via PIX Master (centavos únicos + Webhook com pix-notification-parser) libera 1ª Montagem Completa Grátis + 7 dias IA', async () => {
    const orderRes = await reqJson<{
      id: string;
      item_code: string;
      amount_brl: number;
      unique_cents: number;
      brcode_payload: string;
      status: string;
    }>(baseUrl, 'POST', '/api/v1/partner/upgrade-orders', {
      token: trialToken,
      body: { item_code: 'ACTIVATE_PLAN_100' },
    });
    assert.equal(orderRes.status, 201);
    const order = orderRes.json.data!;
    assert.equal(order.status, 'PENDING');
    assert.ok(order.unique_cents >= 1 && order.unique_cents <= 99);
    assert.equal(order.amount_brl, Math.round((100 + order.unique_cents / 100) * 100) / 100);
    assert.equal(verifyPixBrCodeCrc(order.brcode_payload), true);

    // Isolamento cross-tenant no GET /partner/upgrade-orders/:id -> 404!
    const crossOrder = await reqJson(baseUrl, 'GET', `/api/v1/partner/upgrade-orders/${order.id}`, {
      token: betaToken,
    });
    assert.equal(crossOrder.status, 404);

    // Webhook Master rejeita token inválido (401)
    const badWh = await reqJson(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      headers: { 'X-Pix-Webhook-Token': 'token-errado' },
      body: { notification_text: `Você recebeu R$ ${order.amount_brl.toFixed(2).replace('.', ',')}` },
    });
    assert.equal(badWh.status, 401);

    // Webhook Master ignora PIX enviado (anti falso positivo)
    const outgoingWh = await reqJson<{ ignored: boolean; matched: boolean }>(
      baseUrl,
      'POST',
      `/api/v1/webhooks/pix-master?token=${encodeURIComponent(masterWebhookToken)}`,
      {
        body: {
          notification_text: `Você enviou um Pix de R$ ${order.amount_brl.toFixed(2).replace('.', ',')} para Fornecedor`,
          app_package: 'com.nu.production',
        },
      },
    );
    assert.equal(outgoingWh.status, 200);
    assert.equal(outgoingWh.json.data?.ignored, true);
    assert.equal(outgoingWh.json.data?.matched, false);

    // Webhook Master recebe notificação Nubank com valor exato (centavos únicos) -> baixa automática!
    const formattedBrl = order.amount_brl.toFixed(2).replace('.', ',');
    const paidWh = await reqJson<{
      webhook_accepted: boolean;
      matched: boolean;
      match_strategy: string;
      order: { id: string; status: string; payment_source: string };
      quotas: {
        billing_mode: string;
        clients: { max: number };
        free_quotas: {
          image: { total: number; remaining: number };
          app: { total: number; remaining: number };
          pix: { total: number; remaining: number };
        };
        ai: { status: string; days_remaining: number; badge_text: string };
      };
    }>(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
      body: {
        notification_text: `Transferência recebida: Você recebeu R$ ${formattedBrl} de Carlos Revendedor`,
        app_package: 'com.nu.production',
      },
    });
    assert.equal(paidWh.status, 200);
    assert.equal(paidWh.json.data?.matched, true);
    assert.equal(paidWh.json.data?.match_strategy, 'UNIQUE_CENTS_AMOUNT');
    assert.equal(paidWh.json.data?.order.status, 'PAID');
    assert.equal(paidWh.json.data?.order.payment_source, 'WEBHOOK');
    assert.equal(paidWh.json.data?.quotas.billing_mode, 'FIXED_PLAN');
    assert.equal(paidWh.json.data?.quotas.clients.max, 100);
    assert.equal(paidWh.json.data?.quotas.free_quotas.image.remaining, 1);
    assert.equal(paidWh.json.data?.quotas.free_quotas.app.remaining, 1);
    assert.equal(paidWh.json.data?.quotas.free_quotas.pix.remaining, 1);
    assert.equal(paidWh.json.data?.quotas.ai.status, 'FREE_TRIAL_7D');
    assert.equal(paidWh.json.data?.quotas.ai.days_remaining, 7);
    assert.ok(
      paidWh.json.data?.quotas.ai.badge_text.includes('IA Grátis: faltam 7 dias') &&
        paidWh.json.data?.quotas.ai.badge_text.includes('3 clientes com IA'),
      `Badge inesperado: ${paidWh.json.data?.quotas.ai.badge_text}`,
    );

    // Polling do partner em GET /partner/upgrade-orders/:id confirma PAID + quotas atualizadas
    const poll = await reqJson<{ status: string; order: { status: string }; quotas: { billing_mode: string } }>(
      baseUrl,
      'GET',
      `/api/v1/partner/upgrade-orders/${order.id}`,
      { token: trialToken },
    );
    assert.equal(poll.status, 200);
    assert.equal(poll.json.data?.status, 'PAID');
    assert.equal(poll.json.data?.order.status, 'PAID');
    assert.equal(poll.json.data?.quotas.billing_mode, 'FIXED_PLAN');
  });

  it('4) Blindagem #2 — Assets ilimitados sem débito, preview-cost, 1ª imagem/app grátis, 2ª exigindo crédito e debitando corretamente', async () => {
    // Sobe 3 imagens na prévia sem consumir nada
    const assetIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const a = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
        token: trialToken,
        body: { kind: 'LOGO', filename: `logo-${i}.png`, mime_type: 'image/png', file_base64: TINY_PNG_B64 },
      });
      assert.equal(a.status, 201);
      assetIds.push(a.json.data!.id);
    }

    const qBefore = await reqJson<{ free_quotas: { image: { remaining: number } }; change_credits: number }>(
      baseUrl,
      'GET',
      '/api/v1/partner/quotas',
      { token: trialToken },
    );
    assert.equal(qBefore.json.data?.free_quotas.image.remaining, 1);
    assert.equal(qBefore.json.data?.change_credits, 0);

    // preview-cost para 1ª imagem mostra uso da cota grátis (credits_required = 0)
    const prev1 = await reqJson<{
      image_changed: boolean;
      free_image_will_be_used: boolean;
      credits_required: number;
      has_enough_quota: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/white-label/preview-cost', {
      token: trialToken,
      body: { logo_asset_id: assetIds[0]! },
    });
    assert.equal(prev1.status, 200);
    assert.equal(prev1.json.data?.image_changed, true);
    assert.equal(prev1.json.data?.free_image_will_be_used, true);
    assert.equal(prev1.json.data?.credits_required, 0);
    assert.equal(prev1.json.data?.has_enough_quota, true);

    // 1ª publicação de imagem consome cota grátis (1 -> 0)
    const pub1 = await reqJson<{ quota_consumption: { free_image_consumed: number; credits_consumed: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      {
        token: trialToken,
        body: { display_brand: 'Revenda V4 Pro', logo_asset_id: assetIds[0]! },
      },
    );
    assert.equal(pub1.status, 200);
    assert.equal(pub1.json.data?.quota_consumption.free_image_consumed, 1);
    assert.equal(pub1.json.data?.quota_consumption.credits_consumed, 0);

    // Re-salvar a MESMA imagem mudando apenas texto/cor -> 0 débito!
    const sameImg = await reqJson<{ quota_consumption: { free_image_consumed: number; credits_consumed: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      {
        token: trialToken,
        body: {
          display_brand: 'Revenda V4 Pro Atualizada',
          logo_asset_id: assetIds[0]!,
          banner_title: 'Novo título sem trocar imagem',
        },
      },
    );
    assert.equal(sameImg.status, 200);
    assert.equal(sameImg.json.data?.quota_consumption.free_image_consumed, 0);
    assert.equal(sameImg.json.data?.quota_consumption.credits_consumed, 0);

    // 2ª imagem diferente SEM créditos -> 402 INSUFFICIENT_CHANGE_CREDITS
    const pub2Blocked = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: trialToken,
      body: { logo_asset_id: assetIds[1]! },
    });
    assert.equal(pub2Blocked.status, 402);
    assert.equal(pub2Blocked.json.error?.code, 'INSUFFICIENT_CHANGE_CREDITS');
    assert.equal(pub2Blocked.json.error?.details?.missing_credits, 1);

    // 1º App quick-upload usa cota grátis de app (1 -> 0); 2º exige crédito (402)!
    const apk1 = buildMinimalApkBuffer('com.v4revenda.tvapp1', 101, '1.0.1');
    const up1 = await reqJson<{ quota_consumption: { free_app_consumed: number; credits_consumed: number } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: trialToken,
        body: {
          name: 'App TV V4 #1',
          package_name: 'com.v4revenda.tvapp1',
          filename: 'app1.apk',
          file_base64: apk1.toString('base64'),
        },
      },
    );
    assert.equal(up1.status, 201);
    assert.equal(up1.json.data?.quota_consumption.free_app_consumed, 1);
    assert.equal(up1.json.data?.quota_consumption.credits_consumed, 0);

    const apk2 = buildMinimalApkBuffer('com.v4revenda.tvapp2', 102, '1.0.2');
    const up2Blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: trialToken,
      body: {
        name: 'App TV V4 #2',
        package_name: 'com.v4revenda.tvapp2',
        filename: 'app2.apk',
        file_base64: apk2.toString('base64'),
      },
    });
    assert.equal(up2Blocked.status, 402);
    assert.equal(up2Blocked.json.error?.code, 'INSUFFICIENT_CHANGE_CREDITS');

    // Compra pacote CHANGE_CREDITS_1 (R$ 20) + baixa automática via webhook -> debita na 2ª imagem!
    const cred1Order = await reqJson<{ id: string; amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      { token: trialToken, body: { item_code: 'CHANGE_CREDITS_1' } },
    );
    assert.equal(cred1Order.status, 201);
    assert.ok(cred1Order.json.data!.amount_brl > 20 && cred1Order.json.data!.amount_brl < 21);

    const cred1Wh = await reqJson<{ matched: boolean; quotas: { change_credits: number } }>(
      baseUrl,
      'POST',
      '/api/v1/webhooks/pix-master',
      {
        headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
        body: {
          notification_text: `Pix recebido R$ ${cred1Order.json.data!.amount_brl.toFixed(2).replace('.', ',')} de Revendedor V4`,
        },
      },
    );
    assert.equal(cred1Wh.status, 200);
    assert.equal(cred1Wh.json.data?.matched, true);
    assert.equal(cred1Wh.json.data?.quotas.change_credits, 1);

    // Agora publica a 2ª imagem e verifica débito exato (1 -> 0)
    const pub2Ok = await reqJson<{ quota_consumption: { credits_consumed: number; credits_after: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      { token: trialToken, body: { logo_asset_id: assetIds[1]! } },
    );
    assert.equal(pub2Ok.status, 200);
    assert.equal(pub2Ok.json.data?.quota_consumption.credits_consumed, 1);
    assert.equal(pub2Ok.json.data?.quota_consumption.credits_after, 0);
  });

  it('5) PIX Config: 1ª ativação grátis, ajustes de flag gratuitos, troca de chave PIX cobrada e flag Master charge_first_pix_activation', async () => {
    // 1ª configuração da chave PIX -> usa free_pix_quota (grátis!)
    const firstPix = await reqJson<{ quota_consumption: { free_pix_consumed: number; credits_consumed: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/pix-config',
      {
        token: trialToken,
        body: { enabled: true, pix_key: '11900001111', pix_key_type: 'PHONE', default_amount_brl: 35 },
      },
    );
    assert.equal(firstPix.status, 200);
    assert.equal(firstPix.json.data?.quota_consumption.free_pix_consumed, 1);
    assert.equal(firstPix.json.data?.quota_consumption.credits_consumed, 0);

    // Alterar apenas flags/valor sem trocar pix_key -> GRATUITO!
    const flagsOnly = await reqJson<{ quota_consumption: { free_pix_consumed: number; credits_consumed: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/pix-config',
      {
        token: trialToken,
        body: { show_pix_on_tv: false, default_amount_brl: 42 },
      },
    );
    assert.equal(flagsOnly.status, 200);
    assert.equal(flagsOnly.json.data?.quota_consumption.credits_consumed, 0);

    // Trocar a chave PIX após 1ª ativação com 0 créditos -> 402 INSUFFICIENT_CHANGE_CREDITS!
    const changeKeyBlocked = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: trialToken,
      body: { pix_key: '11900002222' },
    });
    assert.equal(changeKeyBlocked.status, 402);
    assert.equal(changeKeyBlocked.json.error?.code, 'INSUFFICIENT_CHANGE_CREDITS');

    // Flag Master charge_first_pix_activation = true -> exige 1 crédito já na 1ª ativação!
    const setFlag = await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: { charge_first_pix_activation: true },
    });
    assert.equal(setFlag.status, 200);

    const newFixed = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Revenda Pix Cobrado',
        owner_email: 'pixcobrado@v4.local',
        owner_password: 'PixCobrado@2026!',
        billing_mode: 'FIXED_PLAN',
      },
    });
    assert.equal(newFixed.status, 201);
    const newFixedLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'pixcobrado@v4.local', password: 'PixCobrado@2026!' },
    });
    const pixCobradoToken = newFixedLogin.json.data!.access_token;

    const firstPixBlocked = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: pixCobradoToken,
      body: { enabled: true, pix_key: '11977776666', pix_key_type: 'PHONE' },
    });
    assert.equal(firstPixBlocked.status, 402);
    assert.equal(firstPixBlocked.json.error?.code, 'INSUFFICIENT_CHANGE_CREDITS');

    // Restaura flag padrão charge_first_pix_activation = false
    await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: { charge_first_pix_activation: false },
    });
  });

  it('6) Blindagem #3 — Pacotes R$ 50 (3 alt), R$ 90 (6 alt), +100 Clientes (R$ 50), Baixa Manual Master 1-Clique, Cancelamento e Ações Rápidas Master', async () => {
    // Pacote 3 alterações (R$ 50) confirmado manualmente pelo Master em 1 clique
    const ord3 = await reqJson<{ id: string; amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      { token: trialToken, body: { item_code: 'CHANGE_CREDITS_3' } },
    );
    assert.equal(ord3.status, 201);
    assert.ok(ord3.json.data!.amount_brl > 50 && ord3.json.data!.amount_brl < 51);

    // Master lista pedidos pendentes
    const pendingMaster = await reqJson<Array<{ id: string; status: string }>>(
      baseUrl,
      'GET',
      '/api/v1/master/upgrade-orders?status=PENDING',
      { token: masterToken },
    );
    assert.equal(pendingMaster.status, 200);
    assert.ok((pendingMaster.json.data ?? []).some((o) => o.id === ord3.json.data!.id));

    const confirm3 = await reqJson<{
      order: { status: string; payment_source: string };
      quotas: { change_credits: number };
    }>(baseUrl, 'POST', `/api/v1/master/upgrade-orders/${ord3.json.data!.id}/confirm`, {
      token: masterToken,
      body: { justification: 'PIX conferido no extrato' },
    });
    assert.equal(confirm3.status, 200);
    assert.equal(confirm3.json.data?.order.status, 'PAID');
    assert.equal(confirm3.json.data?.order.payment_source, 'MANUAL_MASTER');
    assert.equal(confirm3.json.data?.quotas.change_credits, 3);

    // Pacote 6 alterações (R$ 90) + baixa automática via webhook
    const ord6 = await reqJson<{ id: string; amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      { token: trialToken, body: { item_code: 'CHANGE_CREDITS_6' } },
    );
    assert.equal(ord6.status, 201);
    assert.ok(ord6.json.data!.amount_brl > 90 && ord6.json.data!.amount_brl < 91);

    const wh6 = await reqJson<{ matched: boolean; quotas: { change_credits: number } }>(
      baseUrl,
      'POST',
      '/api/v1/webhooks/pix-master',
      {
        headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
        body: {
          notification_text: `Você recebeu R$ ${ord6.json.data!.amount_brl.toFixed(2).replace('.', ',')} via Pix`,
        },
      },
    );
    assert.equal(wh6.status, 200);
    assert.equal(wh6.json.data?.matched, true);
    assert.equal(wh6.json.data?.quotas.change_credits, 9);

    // Expansão +100 clientes (R$ 50) + baixa automática via webhook (100 -> 200)
    const ordExtra = await reqJson<{ id: string; amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      { token: trialToken, body: { item_code: 'EXTRA_100_CLIENTS' } },
    );
    assert.equal(ordExtra.status, 201);

    const whExtra = await reqJson<{ matched: boolean; quotas: { clients: { max: number } } }>(
      baseUrl,
      'POST',
      '/api/v1/webhooks/pix-master',
      {
        headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
        body: {
          notification_text: `Crédito Pix recebido R$ ${ordExtra.json.data!.amount_brl.toFixed(2).replace('.', ',')}`,
        },
      },
    );
    assert.equal(whExtra.status, 200);
    assert.equal(whExtra.json.data?.matched, true);
    assert.equal(whExtra.json.data?.quotas.clients.max, 200);

    // Cancelamento de pedido pendente pelo Master
    const ordCancel = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/upgrade-orders', {
      token: trialToken,
      body: { item_code: 'CHANGE_CREDITS_1' },
    });
    const cancelled = await reqJson<{ status: string }>(
      baseUrl,
      'POST',
      `/api/v1/master/upgrade-orders/${ordCancel.json.data!.id}/cancel`,
      { token: masterToken },
    );
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.data?.status, 'CANCELLED');

    // Ações rápidas 1-clique Master em /master/resellers/:id/quota-action + listagem enriquecida com quota_summary
    const grantAction = await reqJson<{ quota_summary: { change_credits: number } }>(
      baseUrl,
      'POST',
      `/api/v1/master/resellers/${trialTenantId}/quota-action`,
      { token: masterToken, body: { action: 'GRANT_CREDITS', credits_amount: 2, justification: 'Cortesia' } },
    );
    assert.equal(grantAction.status, 200);
    assert.equal(grantAction.json.data?.quota_summary.change_credits, 11);

    const resetAction = await reqJson<{
      quota_summary: { free_quotas: { image: { remaining: number }; app: { remaining: number } } };
    }>(baseUrl, 'POST', `/api/v1/master/resellers/${trialTenantId}/quota-action`, {
      token: masterToken,
      body: { action: 'RESET_FREE_QUOTAS' },
    });
    assert.equal(resetAction.status, 200);
    assert.equal(resetAction.json.data?.quota_summary.free_quotas.image.remaining, 1);
    assert.equal(resetAction.json.data?.quota_summary.free_quotas.app.remaining, 1);

    const resellersList = await reqJson<Array<{ id: string; quota_summary?: { change_credits: number } }>>(
      baseUrl,
      'GET',
      '/api/v1/master/resellers',
      { token: masterToken },
    );
    assert.equal(resellersList.status, 200);
    const found = (resellersList.json.data ?? []).find((r) => r.id === trialTenantId);
    assert.equal(found?.quota_summary?.change_credits, 11);
  });

  it('7) Blindagem #4 — IA GPT-6 Luna em lote (Foto), customers/bulk com teto de clientes, trava automática no 8º dia, desbloqueio +30d, transcrição e métricas Master', async () => {
    // Parser IA modo PHOTO extraindo lote de 3 clientes de uma foto de caderno
    app.setAiFetch(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  customers: [
                    {
                      full_name: 'Ana Beatriz Foto',
                      phone: '11988881111',
                      due_day: 5,
                      monthly_fee_cents: 3500,
                      app_username: 'ana_tv',
                      app_password: 'SenhaAna#1',
                      notes: 'Caderno pág 1',
                      confidence: 0.97,
                    },
                    {
                      full_name: 'Bruno Henrique Foto',
                      phone: '11988882222',
                      due_day: 15,
                      monthly_fee_cents: 4500,
                      app_username: 'bruno_tv',
                      app_password: 'SenhaBruno#2',
                      notes: 'Caderno pág 1',
                      confidence: 0.92,
                    },
                    {
                      full_name: 'Carla Mendes Foto',
                      phone: '11988883333',
                      due_day: 20,
                      monthly_fee_cents: 4000,
                      app_username: 'carla_tv',
                      app_password: 'SenhaCarla#3',
                      notes: 'WhatsApp print',
                      confidence: 0.89,
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 450, completion_tokens: 210, total_tokens: 660 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const batchParse = await reqJson<{
      customers: Array<{
        full_name: string;
        due_day: number;
        monthly_fee_cents: number;
        app_password: string;
      }>;
      extracted_count: number;
      usage: { total_tokens: number; estimated_cost_brl: number };
    }>(baseUrl, 'POST', '/api/v1/partner/ai/parse-customers', {
      token: trialToken,
      body: {
        mode: 'PHOTO',
        image_base64: TINY_PNG_B64,
        image_mime: 'image/png',
        prompt_hint: 'Foto do caderno mensal',
      },
    });
    assert.equal(batchParse.status, 200);
    assert.equal(batchParse.json.data?.extracted_count, 3);
    assert.equal(batchParse.json.data?.usage.total_tokens, 660);
    assert.ok((batchParse.json.data?.usage.estimated_cost_brl ?? 0) > 0);

    // Importa lote atomicamente em /partner/customers/bulk
    const bulkSave = await reqJson<{
      imported_count: number;
      customers: Array<{ id: string; pix_cent_code: number; tv_password: string }>;
      quotas: { ai: { total_registrations: number } };
    }>(baseUrl, 'POST', '/api/v1/partner/customers/bulk', {
      token: trialToken,
      body: {
        source: 'AI_PHOTO',
        customers: batchParse.json.data!.customers,
      },
    });
    assert.equal(bulkSave.status, 201);
    assert.equal(bulkSave.json.data?.imported_count, 3);
    assert.equal(bulkSave.json.data?.quotas.ai.total_registrations, 6); // 3 do trial + 3 do lote

    // Confirma criptografia AES-256-GCM da senha do cliente importado em lote no banco
    const firstBatchId = bulkSave.json.data!.customers[0]!.id;
    const rawCust = await app.db.queryOne<{ tv_password_enc: string }>(
      'SELECT tv_password_enc FROM customers WHERE id = ?',
      [firstBatchId],
    );
    assert.ok(rawCust?.tv_password_enc.startsWith('aes256gcm$'));
    assert.ok(!rawCust?.tv_password_enc.includes('SenhaAna'));

    // Verifica que /partner/customers/bulk respeita max_clients atomicamente (409 PLAN_CLIENT_LIMIT_REACHED)
    await app.db.execute('UPDATE tenants SET max_clients = 7 WHERE id = ?', [trialTenantId]);
    const bulkOverLimit = await reqJson(baseUrl, 'POST', '/api/v1/partner/customers/bulk', {
      token: trialToken,
      body: {
        source: 'AI_PHOTO',
        customers: [{ full_name: 'Estouro 1' }, { full_name: 'Estouro 2' }],
      },
    });
    assert.equal(bulkOverLimit.status, 409);
    assert.equal(bulkOverLimit.json.error?.code, 'PLAN_CLIENT_LIMIT_REACHED');
    await app.db.execute('UPDATE tenants SET max_clients = 200 WHERE id = ?', [trialTenantId]);

    // Trava automática no 8º dia (ai_free_until expirado e sem ai_paid_until)
    await app.db.execute(
      'UPDATE tenants SET ai_free_until = ?, ai_paid_until = NULL WHERE id = ?',
      [new Date(Date.now() - 3600_000).toISOString(), trialTenantId],
    );

    const quotasDay8 = await reqJson<{ ai: { status: string; allowed: boolean; days_remaining: number } }>(
      baseUrl,
      'GET',
      '/api/v1/partner/quotas',
      { token: trialToken },
    );
    assert.equal(quotasDay8.status, 200);
    assert.equal(quotasDay8.json.data?.ai.status, 'EXPIRED_LOCKED');
    assert.equal(quotasDay8.json.data?.ai.allowed, false);
    assert.equal(quotasDay8.json.data?.ai.days_remaining, 0);

    const lockedAi = await reqJson(baseUrl, 'POST', '/api/v1/partner/ai/parse-customers', {
      token: trialToken,
      body: { mode: 'VOICE_TEXT', transcript_text: 'Tentativa no 8o dia bloqueado' },
    });
    assert.equal(lockedAi.status, 402);
    assert.equal(lockedAi.json.error?.code, 'AI_SUBSCRIPTION_REQUIRED');
    assert.equal(lockedAi.json.error?.details?.recommended_item_code, 'AI_30_DAYS');

    // Desbloqueio via compra PIX AI_30_DAYS (R$ 50) + webhook automático!
    const aiOrder = await reqJson<{ id: string; amount_brl: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      { token: trialToken, body: { item_code: 'AI_30_DAYS' } },
    );
    assert.equal(aiOrder.status, 201);

    const aiPaidWh = await reqJson<{
      matched: boolean;
      quotas: { ai: { status: string; allowed: boolean; days_remaining: number } };
    }>(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
      body: {
        notification_text: `Pix recebido R$ ${aiOrder.json.data!.amount_brl.toFixed(2).replace('.', ',')} de Revendedor`,
      },
    });
    assert.equal(aiPaidWh.status, 200);
    assert.equal(aiPaidWh.json.data?.matched, true);
    assert.equal(aiPaidWh.json.data?.quotas.ai.status, 'PAID_ACTIVE');
    assert.equal(aiPaidWh.json.data?.quotas.ai.allowed, true);
    assert.equal(aiPaidWh.json.data?.quotas.ai.days_remaining, 30);

    // Transcrição OpenAI com fallback automático de gpt-4o-mini-transcribe -> whisper-1
    let transcribeAttempts = 0;
    app.setAiFetch(async (_url, init) => {
      transcribeAttempts++;
      if (transcribeAttempts === 1) {
        return new Response('model not found', { status: 404 });
      }
      assert.ok(init?.body instanceof FormData);
      return new Response(JSON.stringify({ text: 'Cadastrar Marcos Silva dia 12 valor 40 reais' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const trOk = await reqJson<{ text: string; model: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/ai/transcribe',
      {
        token: trialToken,
        body: {
          audio_base64: Buffer.from('FAKE_OGG_AUDIO_BYTES').toString('base64'),
          filename: 'whatsapp.ogg',
          mime_type: 'audio/ogg',
        },
      },
    );
    assert.equal(trOk.status, 200);
    assert.equal(trOk.json.data?.model, 'whisper-1');
    assert.ok(trOk.json.data?.text.includes('Marcos Silva'));

    // Provedor OpenRouter em /ai/transcribe retorna HTTP 422 amigável em PT-BR
    await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: { ai_provider: 'openrouter' },
    });
    const trOpenRouter = await reqJson(baseUrl, 'POST', '/api/v1/partner/ai/transcribe', {
      token: trialToken,
      body: {
        audio_base64: Buffer.from('FAKE_AUDIO').toString('base64'),
        filename: 'audio.ogg',
        mime_type: 'audio/ogg',
      },
    });
    assert.equal(trOpenRouter.status, 422);
    assert.equal(trOpenRouter.json.error?.code, 'OPENROUTER_AUDIO_UNSUPPORTED');
    assert.ok(trOpenRouter.json.error?.message.includes('microfone ao vivo'));

    // Métricas globais da IA no Painel Master (sem vazar chave!)
    const aiMetrics = await reqJson<{
      total_calls: number;
      successful_calls: number;
      total_ai_registrations: number;
      total_tokens: number;
      ai_api_key_configured: boolean;
      ai_api_key_mask: string;
    }>(baseUrl, 'GET', '/api/v1/master/ai/metrics', { token: masterToken });
    assert.equal(aiMetrics.status, 200);
    assert.ok((aiMetrics.json.data?.total_calls ?? 0) >= 6);
    assert.equal(aiMetrics.json.data?.total_ai_registrations, 6);
    assert.ok((aiMetrics.json.data?.total_tokens ?? 0) > 0);
    assert.equal(aiMetrics.json.data?.ai_api_key_configured, true);
    assert.equal(aiMetrics.json.data?.ai_api_key_mask, 'sk-...9876');
    assert.ok(!JSON.stringify(aiMetrics.json).includes('super-secret'));
  });

  it('8) [Regressão QA #191] Defaults de White Label (UniTV + YouTube padrão) NÃO disparam falso-positivo app_changed após upload de APK ou edição só de cor/nome', async () => {
    // Cria revendedor FIXED_PLAN limpo (free_image=1, free_app=1, change_credits=0)
    const freshRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Revenda Regressao QA191',
        owner_email: 'qa191@v4.local',
        owner_password: 'Qa191@User2026!',
        billing_mode: 'FIXED_PLAN',
      },
    });
    assert.equal(freshRes.status, 201);
    const freshLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'qa191@v4.local', password: 'Qa191@User2026!' },
    });
    const freshToken = freshLogin.json.data!.access_token;

    // 1) Consome 1º app grátis subindo APK via /partner/apps (sem mudar tv_app_package)
    const apkBuf = buildMinimalApkBuffer('com.qa191.tvplayer', 201, '2.0.1');
    const apkUp = await reqJson<{ quota_consumption: { free_app_consumed: number } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: freshToken,
        body: {
          name: 'QA191 TV Player',
          package_name: 'com.qa191.tvplayer',
          filename: 'qa191.apk',
          file_base64: apkBuf.toString('base64'),
          set_as_default_tv: false,
        },
      },
    );
    assert.equal(apkUp.status, 201);
    assert.equal(apkUp.json.data?.quota_consumption.free_app_consumed, 1);

    // 2) Sobe 1ª logo e publica em /partner/white-label com os defaults do formulário (UniTV + YouTube padrão)
    const logoAsset = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: freshToken,
      body: { kind: 'LOGO', filename: 'qa191-logo.png', mime_type: 'image/png', file_base64: TINY_PNG_B64 },
    });
    assert.equal(logoAsset.status, 201);

    const defaultShortcuts = [
      { id: 'youtube', label: 'YouTube', subtitle: 'Vídeos', package_name: 'com.google.android.youtube.tv', icon_type: 'YOUTUBE', enabled: true },
      { id: 'cleaner', label: 'Limpar TV', subtitle: 'Otimizar', package_name: 'internal://clean', icon_type: 'CLEANER', enabled: true },
      { id: 'more_apps', label: 'Mais Apps', subtitle: 'Todos', package_name: 'internal://more_apps', icon_type: 'MORE_APPS', enabled: true },
    ];

    const previewLogo = await reqJson<{
      image_changed: boolean;
      app_changed: boolean;
      free_image_will_be_used: boolean;
      credits_required: number;
      has_enough_quota: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/white-label/preview-cost', {
      token: freshToken,
      body: {
        display_brand: 'QA191 Cinema',
        logo_asset_id: logoAsset.json.data!.id,
        tv_app_package: 'com.global.unitviptv',
        front_shortcuts: defaultShortcuts,
      },
    });
    assert.equal(previewLogo.status, 200);
    assert.equal(previewLogo.json.data?.image_changed, true);
    assert.equal(previewLogo.json.data?.app_changed, false, 'Defaults UniTV/YouTube não podem disparar app_changed');
    assert.equal(previewLogo.json.data?.free_image_will_be_used, true);
    assert.equal(previewLogo.json.data?.credits_required, 0);
    assert.equal(previewLogo.json.data?.has_enough_quota, true);

    const publishLogo = await reqJson<{
      quota_consumption: { free_image_consumed: number; free_app_consumed: number; credits_consumed: number };
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: freshToken,
      body: {
        display_brand: 'QA191 Cinema',
        logo_asset_id: logoAsset.json.data!.id,
        tv_app_package: 'com.global.unitviptv',
        front_shortcuts: defaultShortcuts,
      },
    });
    assert.equal(publishLogo.status, 200);
    assert.equal(publishLogo.json.data?.quota_consumption.free_image_consumed, 1);
    assert.equal(publishLogo.json.data?.quota_consumption.free_app_consumed, 0);
    assert.equal(publishLogo.json.data?.quota_consumption.credits_consumed, 0);

    // 3) Editar apenas cor/nome/WhatsApp (mesmo com free_image=0, free_app=0, change_credits=0) continua 100% GRÁTIS
    const colorOnly = await reqJson<{ quota_consumption: { credits_consumed: number } }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      {
        token: freshToken,
        body: {
          display_brand: 'QA191 Cinema Cor Nova',
          support_whatsapp: '11933334444',
          theme: { primaryColor: '#ef4444' },
          tv_app_package: 'com.global.unitviptv',
          front_shortcuts: defaultShortcuts,
        },
      },
    );
    assert.equal(colorOnly.status, 200);
    assert.equal(colorOnly.json.data?.quota_consumption.credits_consumed, 0);

    // 4) Trocar de fato o app (ex.: incluir Netflix ou outro tv_app_package) CONTINUA cobrando 1 crédito (402)!
    const realAppChange = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: freshToken,
      body: {
        tv_app_package: 'com.qa191.tvplayer',
      },
    });
    assert.equal(realAppChange.status, 402);
    assert.equal(realAppChange.json.error?.code, 'INSUFFICIENT_CHANGE_CREDITS');
  });

  it('9) Compatibilidade nativa GPT-6 Luna / GPT-5 / o-series: usa max_completion_tokens e omite temperature', () => {
    assert.equal(usesReasoningOrNextGenOpenAiParams('gpt-6-luna'), true);
    assert.equal(usesReasoningOrNextGenOpenAiParams('openai/gpt-6-luna'), true);
    assert.equal(usesReasoningOrNextGenOpenAiParams('gpt-5.6-luna'), true);
    assert.equal(usesReasoningOrNextGenOpenAiParams('gpt-5-mini'), true);
    assert.equal(usesReasoningOrNextGenOpenAiParams('o3-mini'), true);
    assert.equal(usesReasoningOrNextGenOpenAiParams('gpt-4o-mini'), false);
    assert.equal(usesReasoningOrNextGenOpenAiParams('gpt-4.1-mini'), false);

    const lunaTestPayload = buildAiChatPayload({
      model: 'gpt-6-luna',
      maxTokens: 16,
      temperature: 0,
      messages: [{ role: 'user', content: 'OK' }],
    });
    assert.equal(lunaTestPayload.max_completion_tokens, 32);
    assert.equal('max_tokens' in lunaTestPayload, false);
    assert.equal('temperature' in lunaTestPayload, false);

    const lunaParsePayload = buildAiChatPayload({
      model: 'gpt-6-luna',
      temperature: 0.1,
      responseFormatJson: true,
      messages: [{ role: 'user', content: 'Maria' }],
    });
    assert.deepEqual(lunaParsePayload.response_format, { type: 'json_object' });
    assert.equal('temperature' in lunaParsePayload, false);

    const legacyPayload = buildAiChatPayload({
      model: 'gpt-4o-mini',
      maxTokens: 16,
      temperature: 0,
      messages: [{ role: 'user', content: 'OK' }],
    });
    assert.equal(legacyPayload.max_tokens, 16);
    assert.equal(legacyPayload.temperature, 0);
    assert.equal('max_completion_tokens' in legacyPayload, false);
  });
});
