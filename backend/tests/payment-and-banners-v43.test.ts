import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  detectWhiteLabelChanges,
  normalizeStableImageUrl,
} from '../src/modules/commercial/monetization.js';
import {
  advanceDueDateOneMonth,
  computeDueStatus,
  normalizeDueDateInput,
  resolveCarouselSlidesForDevice,
  type TenantPixConfig,
} from '../src/modules/commercial/service.js';
import { generateTotpCode, hashPassword } from '../src/shared/crypto.js';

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

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const EMPTY_PIX_CFG: TenantPixConfig = {
  enabled: false,
  pix_key: '',
  pix_key_type: 'PHONE',
  merchant_name: 'Revenda Teste',
  merchant_city: 'SAO PAULO',
  default_amount_brl: 35,
  show_pix_on_tv: true,
  support_whatsapp: '',
  webhook_token: '',
  auto_unlock_on_payment: true,
  use_unique_cents: true,
};

describe('Testes Unitários v4.3 — Vencimento BRT, Banners Livres e Diff Estável', () => {
  it('1) normalizeDueDateInput e advanceDueDateOneMonth evitam shift UTC-3 e sempre avançam no dia do vencimento', () => {
    // YYYY-MM-DD sempre normalizado para meio-dia UTC (sem recuar para dia anterior em UTC-3)
    assert.equal(normalizeDueDateInput('2026-12-28'), '2026-12-28T12:00:00.000Z');
    assert.equal(normalizeDueDateInput('2026-12-28T15:30:00.000Z'), '2026-12-28T15:30:00.000Z');
    assert.equal(normalizeDueDateInput('data-invalida'), null);

    // Pagar no próprio dia 28 em vários horários (inclusive 22:30 BRT = dia 29 01:30Z) SEMPRE avança para 28/12
    for (const refIso of [
      '2026-11-28T03:05:00.000Z', // 00:05 BRT de 28/11
      '2026-11-28T15:00:00.000Z', // 12:00 BRT de 28/11
      '2026-11-28T23:59:00.000Z', // 20:59 BRT de 28/11
      '2026-11-29T01:30:00.000Z', // 22:30 BRT de 28/11 (já dia 29 em UTC!)
    ]) {
      const next = advanceDueDateOneMonth('2026-11-28T12:00:00.000Z', 28, new Date(refIso));
      assert.equal(
        next,
        '2026-12-28T12:00:00.000Z',
        `Falha ao avançar vencimento dia 28 com ref=${refIso}`,
      );
    }

    // Pagar no último dia do mês às 22:30 BRT (30/11 22:30 BRT = 01/12 01:30Z) avança para 30/12 (não pula dezembro!)
    const nextEndOfMonth = advanceDueDateOneMonth(
      '2026-11-30T12:00:00.000Z',
      30,
      new Date('2026-12-01T01:30:00.000Z'),
    );
    assert.equal(nextEndOfMonth, '2026-12-30T12:00:00.000Z');

    // Status às 22:30 BRT de 28/11 (29/11 01:30Z) continua "Vence hoje" e não "Vencido há 1 dia"
    const dueTodayLateNight = computeDueStatus(
      '2026-11-28T12:00:00.000Z',
      28,
      new Date('2026-11-29T01:30:00.000Z'),
    );
    assert.equal(dueTodayLateNight.due_status, 'DUE_SOON');
    assert.equal(dueTodayLateNight.days_until_due, 0);
    assert.equal(dueTodayLateNight.due_label, 'Vence hoje');
  });

  it('2) resolveCarouselSlidesForDevice respeita textos vazios, show_text: false, até 6 slides e vazio explícito', () => {
    const sixSlides = [1, 2, 3, 4, 5, 6].map((n) => ({
      id: `banner-${n}`,
      type: 'BANNER',
      badge: '',
      title: '',
      subtitle: '',
      show_text: false,
      image_asset_id: `asset-${n}`,
      image_url: `https://cdn.local/banner-${n}.png`,
      duration_sec: 7,
      enabled: true,
    }));

    const { slides } = resolveCarouselSlidesForDevice({
      configuredSlides: sixSlides,
      brandName: 'Minha Marca TV',
      pixConfig: EMPTY_PIX_CFG,
    });

    assert.equal(slides.length, 6, 'Deve suportar até 6 banners livremente');
    for (let i = 0; i < 6; i++) {
      assert.equal(slides[i]!.badge, '', 'Não pode forçar badge DESTAQUE quando vazio/show_text=false');
      assert.equal(slides[i]!.title, '', 'Não pode forçar brandName quando vazio/show_text=false');
      assert.equal(slides[i]!.subtitle, '');
      assert.equal(slides[i]!.show_text, false);
      assert.equal(slides[i]!.image_asset_id, `asset-${i + 1}`);
      assert.equal(slides[i]!.image_url, `https://cdn.local/banner-${i + 1}.png`);
    }

    // Vazio explícito respeitado quando respectExplicitEmpty=true
    const emptyRes = resolveCarouselSlidesForDevice({
      configuredSlides: [],
      respectExplicitEmpty: true,
      brandName: 'Minha Marca TV',
      pixConfig: EMPTY_PIX_CFG,
    });
    assert.deepEqual(emptyRes.slides, []);
  });

  it('3) detectWhiteLabelChanges não gera falso positivo com URL assinada mutável, reordenação, remoção ou show_text=false', () => {
    const encodeSignedFile = (relPath: string, exp: number, sigHex: string) => {
      const payload = Buffer.from(
        JSON.stringify({ relPath, filename: 'banner.png', mimeType: 'image/png', exp }),
        'utf8',
      ).toString('base64url');
      return `https://nossacidade.site/api/v1/files/${payload}.${sigHex}`;
    };

    const urlToken1 = encodeSignedFile('assets/t1/abc_banner1.png', 1700000100, 'aaaa1111');
    const urlToken2 = encodeSignedFile('assets/t1/abc_banner1.png', 1700009999, 'bbbb2222');
    assert.equal(normalizeStableImageUrl(urlToken1), normalizeStableImageUrl(urlToken2));
    assert.equal(
      normalizeStableImageUrl('https://cdn.site.com/b1.png?token=old123'),
      normalizeStableImageUrl('https://cdn.site.com/b1.png?token=new999'),
    );

    const currentProfile = {
      logo_asset_id: 'logo-1',
      banner_image_asset_id: 'hero-1',
      background_asset_id: null,
      theme_json: JSON.stringify({
        show_hero_text: true,
        hero_banners: [
          { id: 'h1', image_asset_id: 'hero-1', image_url: urlToken1, title: 'Hero', show_text: true },
        ],
        carousel_slides: [
          { id: 'b1', type: 'BANNER', image_asset_id: 'a1', image_url: urlToken1, title: 'T1', show_text: true },
          { id: 'b2', type: 'BANNER', image_asset_id: null, image_url: 'https://cdn.site.com/b2.png?token=aaa', title: 'T2', show_text: true },
        ],
      }),
    };

    // Reabrir editor, tirar texto, desmarcar show_text, trocar tokens assinados, reordenar e limpar imagem -> ZERO cobrança!
    const noCharge = detectWhiteLabelChanges(currentProfile, {
      banner_title: '',
      banner_subtitle: '',
      show_hero_text: false,
      hero_banners: [
        { id: 'h1', image_asset_id: 'hero-1', image_url: urlToken2, title: '', show_text: false },
      ],
      carousel_slides: [
        { id: 'b2', type: 'BANNER', image_asset_id: null, image_url: 'https://cdn.site.com/b2.png?token=zzz', badge: '', title: '', subtitle: '', show_text: false },
        { id: 'b1', type: 'BANNER', image_asset_id: 'a1', image_url: urlToken2, badge: '', title: '', subtitle: '', show_text: false },
        { id: 'b3', type: 'BANNER', image_asset_id: null, image_url: null, title: 'Só texto', show_text: true },
      ],
    });
    assert.equal(noCharge.image_changed, false);
    assert.deepEqual(noCharge.changed_image_fields, []);

    // Adicionar um NOVO image_asset_id no carrossel -> marca image_changed: true
    const newSlideImg = detectWhiteLabelChanges(currentProfile, {
      carousel_slides: [
        { id: 'b1', type: 'BANNER', image_asset_id: 'a1', image_url: urlToken2 },
        { id: 'b4', type: 'BANNER', image_asset_id: 'a-novo', image_url: 'https://cdn.site.com/novo.png' },
      ],
    });
    assert.equal(newSlideImg.image_changed, true);
    assert.ok(newSlideImg.changed_image_fields.includes('carousel_slides.image_url'));

    // Adicionar um NOVO image_asset_id em hero_banners -> marca image_changed: true
    const newHeroImg = detectWhiteLabelChanges(currentProfile, {
      hero_banners: [
        { id: 'h1', image_asset_id: 'hero-1', image_url: urlToken2 },
        { id: 'h2', image_asset_id: 'hero-novo', image_url: 'https://cdn.site.com/hero2.png' },
      ],
    });
    assert.equal(newHeroImg.image_changed, true);
    assert.ok(newHeroImg.changed_image_fields.includes('hero_banners.image_url'));
  });
});

describe('Testes de Integração v4.3 — Pagamento de Clientes & Banners Livres 1-6', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let resellerAToken: string;
  let resellerATenantId: string;
  let resellerASlug: string;
  let resellerBToken: string;
  let resellerATechToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl43-pay-banners-'));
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

    // Revendedor A (Plano Fixo, SEM Chave PIX cadastrada inicialmente)
    const createA = await reqJson<{ id: string; slug: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/resellers',
      {
        token: masterToken,
        body: {
          name: 'Revenda Banners Livre',
          brand_name: 'Livre TV 4K',
          slug: 'livre-tv-4k',
          owner_email: 'owner@livretv.local',
          owner_password: 'Livre@User2026!',
          billing_mode: 'FIXED_PLAN',
        },
      },
    );
    assert.equal(createA.status, 201);
    resellerATenantId = createA.json.data!.id;
    resellerASlug = createA.json.data!.slug;

    const loginA = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'owner@livretv.local', password: 'Livre@User2026!' },
    });
    assert.equal(loginA.status, 200);
    resellerAToken = loginA.json.data!.access_token;

    // Técnico do Revendedor A (para validar RBAC em DELETE /partner/assets/:id)
    await app.db.execute(
      `INSERT INTO users (id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled, failed_attempts, locked_until, status, token_state_json, created_at)
       VALUES ('user-livretv-tech-001', ?, 'tech@livretv.local', ?, 'reseller_tech', NULL, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
      [
        resellerATenantId,
        hashPassword('Tech@User2026!', app.config.passwordPepper),
        false,
        new Date().toISOString(),
      ],
    );
    const loginTech = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'tech@livretv.local', password: 'Tech@User2026!' },
    });
    assert.equal(loginTech.status, 200);
    resellerATechToken = loginTech.json.data!.access_token;

    // Revendedor B (para validação cross-tenant)
    const createB = await reqJson(baseUrl, 'POST', '/api/v1/master/resellers', {
      token: masterToken,
      body: {
        name: 'Outra Revenda B',
        brand_name: 'Outra TV B',
        slug: 'outra-tv-b',
        owner_email: 'owner@outratvb.local',
        owner_password: 'Outra@User2026!',
        billing_mode: 'FIXED_PLAN',
      },
    });
    assert.equal(createB.status, 201);
    const loginB = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'owner@outratvb.local', password: 'Outra@User2026!' },
    });
    assert.equal(loginB.status, 200);
    resellerBToken = loginB.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('4) Frente 1: POST/PATCH customers com mark_as_paid, preservação de next_due_date ao editar, mark-paid e confirm com customer_id', async () => {
    // Injeta chave PIX malformada legada no tenant para provar que markCustomerPaidAndAutoUnlock NUNCA dá 500
    await app.db.execute(`UPDATE tenants SET pix_config_json = ? WHERE id = ?`, [
      JSON.stringify({ enabled: true, pix_key: 'NEWLAUNCHER', default_amount_brl: 35 }),
      resellerATenantId,
    ]);

    const todayBrt = new Date(Date.now() - 3 * 3600_000);
    const todayDay = todayBrt.getUTCDate();

    // 4a) POST /customers com mark_as_paid: true (sem PIX configurado!) -> retorna due_status='OK', next_due_date mês seguinte, pagamento PAID criado!
    const createdPaid = await reqJson<{
      id: string;
      status: string;
      billing_due_day: number;
      next_due_date: string;
      due_status: string;
      due_tone: string;
      days_until_due: number;
      quick_install_code: string;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: resellerAToken,
      body: {
        name: 'Fabio Pago No Cadastro',
        phone: '11988881111',
        billing_due_day: todayDay,
        monthly_price_brl: 40,
        mark_as_paid: true,
        payment_amount_brl: 45,
      },
    });
    assert.equal(createdPaid.status, 201);
    assert.equal(createdPaid.json.data!.due_status, 'OK');
    assert.equal(createdPaid.json.data!.due_tone, 'OK');
    assert.ok(createdPaid.json.data!.days_until_due >= 25, 'Deve estar pago para o mês seguinte');
    const paidNextDueIso = createdPaid.json.data!.next_due_date;

    const paymentsAfterPost = await reqJson<{
      payments: Array<{ customer_id: string; status: string; amount_brl: number; brcode_payload: string }>;
    }>(baseUrl, 'GET', '/api/v1/partner/payments', { token: resellerAToken });
    assert.equal(paymentsAfterPost.status, 200);
    const createdPayment = paymentsAfterPost.json.data!.payments.find(
      (p) => p.customer_id === createdPaid.json.data!.id,
    );
    assert.ok(createdPayment, 'Pagamento PAID deve ser registrado no banco');
    assert.equal(createdPayment!.status, 'PAID');
    assert.equal(createdPayment!.amount_brl, 45);
    assert.equal(createdPayment!.brcode_payload, 'CONFIRMADO_MANUALMENTE');

    // 4b) BUG CRÍTICO CORRIGIDO: PATCH /customers/:id editando telefone/obs com o MESMO billing_due_day SEM enviar next_due_date NÃO pode apagar o pagamento!
    const editedKeepDue = await reqJson<{
      phone: string;
      notes: string;
      next_due_date: string;
      due_status: string;
    }>(baseUrl, 'PATCH', `/api/v1/partner/customers/${createdPaid.json.data!.id}`, {
      token: resellerAToken,
      body: {
        phone: '11977772222',
        notes: 'Atualizei observação',
        billing_due_day: todayDay,
      },
    });
    assert.equal(editedKeepDue.status, 200);
    assert.equal(editedKeepDue.json.data!.phone, '11977772222');
    assert.equal(editedKeepDue.json.data!.next_due_date, paidNextDueIso, 'next_due_date pago deve ser preservado!');
    assert.equal(editedKeepDue.json.data!.due_status, 'OK');

    // 4c) PATCH com next_due_date explícita em YYYY-MM-DD -> salva como YYYY-MM-DDT12:00:00.000Z (sem shift UTC-3!)
    const editedYmd = await reqJson<{ next_due_date: string }>(
      baseUrl,
      'PATCH',
      `/api/v1/partner/customers/${createdPaid.json.data!.id}`,
      {
        token: resellerAToken,
        body: { next_due_date: '2027-03-20' },
      },
    );
    assert.equal(editedYmd.status, 200);
    assert.equal(editedYmd.json.data!.next_due_date, '2027-03-20T12:00:00.000Z');

    // 4d) POST com next_due_date futura explícita + mark_as_paid: true -> respeita a data futura explícita!
    const createdExplicitFuture = await reqJson<{ id: string; next_due_date: string; due_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: resellerAToken,
        body: {
          name: 'Maria Data Explicita',
          billing_due_day: 15,
          next_due_date: '2027-04-15',
          mark_as_paid: true,
        },
      },
    );
    assert.equal(createdExplicitFuture.status, 201);
    assert.equal(createdExplicitFuture.json.data!.next_due_date, '2027-04-15T12:00:00.000Z');
    assert.equal(createdExplicitFuture.json.data!.due_status, 'OK');

    // 4e) PATCH com mark_as_paid: true em cliente SUSPENSO com TV travada + data pré-preenchida igual à existente -> avança +1 mês, reativa ACTIVE e destrava TV!
    const custPending = await reqJson<{
      id: string;
      next_due_date: string;
      quick_install_code: string;
    }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: resellerAToken,
      body: {
        name: 'Carlos Pendente',
        billing_due_day: todayDay,
        monthly_price_brl: 35,
      },
    });
    assert.equal(custPending.status, 201);

    // Vincula e trava uma TV Box deste cliente + suspende cliente
    const enroll = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: custPending.json.data!.quick_install_code,
        device_public_key: 'ed25519_pay_test_device_000000001',
        wg_public_key: 'wg_pay_test_device_00000000000001=',
      },
    });
    assert.equal(enroll.status, 201);

    const lockRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${enroll.json.data!.device_id}/lock`,
      { token: resellerAToken, body: { message: 'Vencido' } },
    );
    assert.equal(lockRes.status, 200);

    await reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${custPending.json.data!.id}`, {
      token: resellerAToken,
      body: { status: 'SUSPENDED' },
    });

    const prefilledYmd = custPending.json.data!.next_due_date.slice(0, 10);
    const patchMarkPaid = await reqJson<{
      status: string;
      next_due_date: string;
      due_status: string;
      devices: Array<{ id: string; launcher_locked: boolean }>;
    }>(baseUrl, 'PATCH', `/api/v1/partner/customers/${custPending.json.data!.id}`, {
      token: resellerAToken,
      body: {
        billing_due_day: todayDay,
        next_due_date: prefilledYmd, // simula formulário enviando a data já existente sem alterar
        mark_as_paid: true,
        payment_amount_brl: 35,
      },
    });
    assert.equal(patchMarkPaid.status, 200);
    assert.equal(patchMarkPaid.json.data!.status, 'ACTIVE');
    assert.equal(patchMarkPaid.json.data!.due_status, 'OK');
    assert.ok(
      Date.parse(patchMarkPaid.json.data!.next_due_date) >
        Date.parse(custPending.json.data!.next_due_date),
      'Deve avançar +1 mês quando formulário reenvia a data existente com mark_as_paid=true',
    );
    assert.equal(patchMarkPaid.json.data!.devices[0]!.launcher_locked, false);

    // 4f) POST /api/v1/partner/customers/:id/mark-paid retorna due_status, days_until_due, due_label, due_tone e reativa ACTIVE
    await reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${custPending.json.data!.id}`, {
      token: resellerAToken,
      body: { status: 'SUSPENDED' },
    });
    const markPaidEndpoint = await reqJson<{
      payment: { status: string };
      next_due_date: string;
      unlocked_devices_count: number;
      due_status: string;
      days_until_due: number;
      due_label: string;
      due_tone: string;
    }>(
      baseUrl,
      'POST',
      `/api/v1/partner/customers/${custPending.json.data!.id}/mark-paid`,
      { token: resellerAToken, body: { amount_brl: 35 } },
    );
    assert.equal(markPaidEndpoint.status, 200);
    assert.equal(markPaidEndpoint.json.data!.payment.status, 'PAID');
    assert.equal(markPaidEndpoint.json.data!.due_status, 'OK');
    assert.equal(markPaidEndpoint.json.data!.due_tone, 'OK');
    assert.ok(typeof markPaidEndpoint.json.data!.days_until_due === 'number');
    assert.ok(Boolean(markPaidEndpoint.json.data!.due_label));

    const refreshedCust = await reqJson<{ status: string }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${custPending.json.data!.id}`,
      { token: resellerAToken },
    );
    assert.equal(refreshedCust.json.data!.status, 'ACTIVE');

    // 4g) POST /api/v1/partner/payments/:id/confirm com customer_id opcional + bloqueio cross-tenant
    const orphanPayId = 'pay-orphan-v43-test';
    await app.db.execute(
      `INSERT INTO pix_payments (
        id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key,
        brcode_payload, status, source, payer_name, paid_at, created_at
      ) VALUES (?, ?, NULL, NULL, 'TXORPHAN1', 35, 'MANUAL', 'MANUAL', 'PENDING', 'WEBHOOK', 'Pagador', NULL, ?)`,
      [orphanPayId, resellerATenantId, new Date().toISOString()],
    );

    const foreignCust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: resellerBToken,
      body: { name: 'Cliente Outro Tenant' },
    });
    assert.equal(foreignCust.status, 201);

    const crossTenantConfirm = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/payments/${orphanPayId}/confirm`,
      { token: resellerAToken, body: { customer_id: foreignCust.json.data!.id } },
    );
    assert.equal(crossTenantConfirm.status, 404, 'Deve bloquear vinculação de customer_id de outro tenant');

    const validConfirm = await reqJson<{
      payment: { customer_id: string; status: string };
      due_status: string;
      due_tone: string;
      next_due_date: string;
    }>(baseUrl, 'POST', `/api/v1/partner/payments/${orphanPayId}/confirm`, {
      token: resellerAToken,
      body: { customer_id: custPending.json.data!.id },
    });
    assert.equal(validConfirm.status, 200);
    assert.equal(validConfirm.json.data!.payment.customer_id, custPending.json.data!.id);
    assert.equal(validConfirm.json.data!.payment.status, 'PAID');
    assert.equal(validConfirm.json.data!.due_status, 'OK');
    assert.equal(validConfirm.json.data!.due_tone, 'OK');
  });

  it('5) Frente 2: Galeria GET/DELETE assets, Banners 1-4 assinados dinamicamente, texto vazio + show_text=false, zero 402 falso positivo', async () => {
    // 5a) Upload de 4 imagens BANNER + 1 LOGO + 1 BACKGROUND + 1 BANNER em Revendedor B
    const bannerAssets: Array<{ id: string; url: string }> = [];
    for (let i = 1; i <= 4; i++) {
      const up = await reqJson<{ id: string; url: string; signed_url: string }>(
        baseUrl,
        'POST',
        '/api/v1/partner/assets',
        {
          token: resellerAToken,
          body: {
            kind: 'BANNER',
            filename: `banner-${i}.png`,
            mime_type: 'image/png',
            file_base64: TINY_PNG_B64,
          },
        },
      );
      assert.equal(up.status, 201);
      assert.ok(up.json.data!.url);
      assert.equal(up.json.data!.url, up.json.data!.signed_url);
      bannerAssets.push({ id: up.json.data!.id, url: up.json.data!.url });
    }

    const logoUp = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: resellerAToken,
      body: { kind: 'LOGO', filename: 'logo-livre.png', mime_type: 'image/png', file_base64: TINY_PNG_B64 },
    });
    assert.equal(logoUp.status, 201);

    const tempAssetUp = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: resellerAToken,
      body: { kind: 'BACKGROUND', filename: 'temp-bg.png', mime_type: 'image/png', file_base64: TINY_PNG_B64 },
    });
    assert.equal(tempAssetUp.status, 201);

    const foreignAssetUp = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: resellerBToken,
      body: { kind: 'BANNER', filename: 'foreign.png', mime_type: 'image/png', file_base64: TINY_PNG_B64 },
    });
    assert.equal(foreignAssetUp.status, 201);

    // GET /api/v1/partner/assets com filtro ?kind=BANNER e ?kind=LOGO
    const onlyBanners = await reqJson<Array<{ id: string; kind: string; url: string; signed_url: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/assets?kind=BANNER',
      { token: resellerAToken },
    );
    assert.equal(onlyBanners.status, 200);
    assert.equal(onlyBanners.json.data!.length, 4);
    assert.ok(onlyBanners.json.data!.every((a) => a.kind === 'BANNER' && Boolean(a.url) && Boolean(a.signed_url)));

    const onlyLogos = await reqJson<Array<{ id: string; kind: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/assets?kind=LOGO',
      { token: resellerAToken },
    );
    assert.equal(onlyLogos.status, 200);
    assert.equal(onlyLogos.json.data!.length, 1);

    // DELETE /api/v1/partner/assets/:id (bloqueia tech 403, bloqueia cross-tenant 404, permite owner 200)
    const techDel = await reqJson(
      baseUrl,
      'DELETE',
      `/api/v1/partner/assets/${tempAssetUp.json.data!.id}`,
      { token: resellerATechToken },
    );
    assert.equal(techDel.status, 403);

    const crossDel = await reqJson(
      baseUrl,
      'DELETE',
      `/api/v1/partner/assets/${foreignAssetUp.json.data!.id}`,
      { token: resellerAToken },
    );
    assert.equal(crossDel.status, 404);

    const okDel = await reqJson<{ deleted: boolean; id: string }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/assets/${tempAssetUp.json.data!.id}`,
      { token: resellerAToken },
    );
    assert.equal(okDel.status, 200);
    assert.equal(okDel.json.data!.deleted, true);

    // 5b) Validação cross-tenant de image_asset_id dentro de carousel_slides e hero_banners
    const crossSlideSave = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: resellerAToken,
      body: {
        display_brand: 'Livre TV 4K',
        carousel_slides: [
          { id: 'x1', type: 'BANNER', image_asset_id: foreignAssetUp.json.data!.id, show_text: false },
        ],
      },
    });
    assert.equal(crossSlideSave.status, 404, 'Deve rejeitar image_asset_id de outro tenant em carousel_slides');

    const crossHeroSave = await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: resellerAToken,
      body: {
        display_brand: 'Livre TV 4K',
        hero_banners: [
          { id: 'hx1', image_asset_id: foreignAssetUp.json.data!.id, show_text: false },
        ],
      },
    });
    assert.equal(crossHeroSave.status, 404, 'Deve rejeitar image_asset_id de outro tenant em hero_banners');

    // 5c) Salva perfil com Banners 1..4 individuais (image_asset_id + show_text=false + textos vazios "") + show_hero_text=false + hero_banners
    // Usa 1ª cota grátis de imagem (restam 0 créditos!)
    const slidesPayload = bannerAssets.map((asset, idx) => ({
      id: `banner-${idx + 1}`,
      type: 'BANNER',
      badge: '',
      title: '',
      subtitle: '',
      show_text: false,
      image_asset_id: asset.id,
      image_url: asset.url,
      duration_sec: 8,
      enabled: true,
    }));

    const saveWl = await reqJson<{
      banner_title: string;
      banner_subtitle: string;
      show_hero_text: boolean;
      hero_banners: Array<{ id: string; image_asset_id: string; image_url: string; show_text: boolean }>;
      carousel_slides: Array<{
        id: string;
        badge: string;
        title: string;
        subtitle: string;
        show_text: boolean;
        image_asset_id: string;
        image_url: string;
      }>;
      quota_consumption: { free_image_consumed: number; credits_consumed: number };
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: resellerAToken,
      body: {
        display_brand: 'Livre TV 4K',
        banner_title: '',
        banner_subtitle: '',
        show_hero_text: false,
        banner_image_asset_id: bannerAssets[0]!.id,
        hero_banners: [
          {
            id: 'hero-1',
            image_asset_id: bannerAssets[0]!.id,
            title: '',
            subtitle: '',
            show_text: false,
            duration_sec: 8,
            enabled: true,
          },
        ],
        carousel_slides: slidesPayload,
      },
    });
    assert.equal(saveWl.status, 200);
    assert.equal(saveWl.json.data!.banner_title, '', 'banner_title vazio "" deve ser preservado (não virar null!)');
    assert.equal(saveWl.json.data!.banner_subtitle, '', 'banner_subtitle vazio "" deve ser preservado!');
    assert.equal(saveWl.json.data!.show_hero_text, false);
    assert.equal(saveWl.json.data!.hero_banners.length, 1);
    assert.ok(saveWl.json.data!.hero_banners[0]!.image_url.includes('/api/v1/files/'));
    assert.equal(saveWl.json.data!.carousel_slides.length, 4);
    for (let i = 0; i < 4; i++) {
      const s = saveWl.json.data!.carousel_slides[i]!;
      assert.equal(s.image_asset_id, bannerAssets[i]!.id);
      assert.ok(s.image_url.includes('/api/v1/files/'), `Banner ${i + 1} deve ter URL assinada`);
      assert.equal(s.show_text, false);
      assert.equal(s.badge, '');
      assert.equal(s.title, '');
      assert.equal(s.subtitle, '');
      // Confirma que a imagem assinada realmente baixa HTTP 200!
      const imgResp = await fetch(s.image_url);
      assert.equal(imgResp.status, 200);
    }
    assert.equal(saveWl.json.data!.quota_consumption.free_image_consumed, 1);
    assert.equal(saveWl.json.data!.quota_consumption.credits_consumed, 0);

    // 5d) Reabrir editor e salvar novamente (mesmos assets, URLs assinadas diferentes, textos removidos, reordenado) com 0 créditos -> ZERO HTTP 402!
    const previewAgain = await reqJson<{ image_changed: boolean; credits_required: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/white-label/preview-cost',
      {
        token: resellerAToken,
        body: {
          banner_title: '',
          banner_subtitle: '',
          show_hero_text: false,
          banner_image_asset_id: bannerAssets[0]!.id,
          hero_banners: [
            {
              id: 'hero-1',
              image_asset_id: bannerAssets[0]!.id,
              image_url: 'https://nossacidade.site/api/v1/files/token-mutavel-novo?token=xyz',
              show_text: false,
            },
          ],
          carousel_slides: [...slidesPayload].reverse().map((s) => ({
            ...s,
            image_url: `${s.image_url}?token=mutavel-${Math.random()}`,
          })),
        },
      },
    );
    assert.equal(previewAgain.status, 200);
    assert.equal(previewAgain.json.data!.image_changed, false);
    assert.equal(previewAgain.json.data!.credits_required, 0);

    const resaveNo402 = await reqJson<{
      quota_consumption: { free_image_consumed: number; credits_consumed: number };
      carousel_slides: Array<{ id: string }>;
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: resellerAToken,
      body: {
        display_brand: 'Livre TV 4K',
        banner_title: '',
        banner_subtitle: '',
        show_hero_text: false,
        banner_image_asset_id: bannerAssets[0]!.id,
        carousel_slides: [...slidesPayload].reverse().map((s) => ({
          ...s,
          image_url: 'https://nossacidade.site/expired-old-url.png?token=stale',
        })),
      },
    });
    assert.equal(resaveNo402.status, 200, 'Re-salvar os mesmos banners sem texto NUNCA pode dar 402!');
    assert.equal(resaveNo402.json.data!.quota_consumption.credits_consumed, 0);
    assert.equal(resaveNo402.json.data!.carousel_slides[0]!.id, 'banner-4');

    // 5e) Valida entrega completa na TV Box (GET /api/v1/device/config) e no Portal Público (GET /api/v1/public/resellers/:slug)
    const custForTv = await reqJson<{ quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: resellerAToken, body: { name: 'Cliente TV Banners' } },
    );
    assert.equal(custForTv.status, 201);

    const tvEnroll = await reqJson<{ device_token: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: custForTv.json.data!.quick_install_code,
        device_public_key: 'ed25519_banners_tv_0000000000001',
        wg_public_key: 'wg_banners_tv_000000000000000001=',
      },
    });
    assert.equal(tvEnroll.status, 201);

    const tvCfg = await reqJson<{
      show_hero_text: boolean;
      hero_banners: Array<{ id: string; image_asset_id: string; image_url: string; show_text: boolean }>;
      launcher_profile: {
        banner_title: string;
        banner_subtitle: string;
        show_hero_text: boolean;
        hero_banners: Array<{ image_url: string }>;
      };
      carousel_slides: Array<{
        id: string;
        badge: string;
        title: string;
        subtitle: string;
        show_text: boolean;
        image_asset_id: string;
        image_url: string;
      }>;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: tvEnroll.json.data!.device_token });
    assert.equal(tvCfg.status, 200);
    assert.equal(tvCfg.json.data!.show_hero_text, false);
    assert.equal(tvCfg.json.data!.launcher_profile.show_hero_text, false);
    assert.equal(tvCfg.json.data!.launcher_profile.banner_title, '');
    assert.equal(tvCfg.json.data!.launcher_profile.banner_subtitle, '');
    assert.equal(tvCfg.json.data!.hero_banners.length, 1);
    assert.ok(tvCfg.json.data!.hero_banners[0]!.image_url.includes('/api/v1/files/'));
    assert.equal(tvCfg.json.data!.carousel_slides.length, 4);
    for (const slide of tvCfg.json.data!.carousel_slides) {
      assert.equal(slide.show_text, false);
      assert.equal(slide.badge, '');
      assert.equal(slide.title, '');
      assert.equal(slide.subtitle, '');
      // Deve ter URL assinada fresca gerada a partir de image_asset_id (NÃO a URL stale enviada no PUT!)
      assert.ok(slide.image_url.includes('/api/v1/files/'));
      assert.equal(slide.image_url.includes('expired-old-url'), false);
    }

    const publicPortal = await reqJson<{
      banner_title: string;
      banner_subtitle: string;
      show_hero_text: boolean;
      hero_banners: Array<{ id: string; image_url: string }>;
      carousel_slides: Array<{ badge: string; title: string; show_text: boolean; image_url: string }>;
    }>(baseUrl, 'GET', `/api/v1/public/resellers/${resellerASlug}`);
    assert.equal(publicPortal.status, 200);
    assert.equal(publicPortal.json.data!.banner_title, '');
    assert.equal(publicPortal.json.data!.banner_subtitle, '');
    assert.equal(publicPortal.json.data!.show_hero_text, false);
    assert.equal(publicPortal.json.data!.hero_banners.length, 1);
    assert.ok(publicPortal.json.data!.hero_banners[0]!.image_url.includes('/api/v1/files/'));
    assert.equal(publicPortal.json.data!.carousel_slides.length, 4);
    assert.ok(publicPortal.json.data!.carousel_slides.every((s) => s.show_text === false && s.badge === '' && s.title === '' && s.image_url.includes('/api/v1/files/')));

    // 5f) Remover todos os slides (carousel_slides: []) é respeitado sem inventar banner automático
    const clearSlides = await reqJson<{ carousel_slides: unknown[] }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/white-label',
      {
        token: resellerAToken,
        body: { carousel_slides: [] },
      },
    );
    assert.equal(clearSlides.status, 200);
    assert.deepEqual(clearSlides.json.data!.carousel_slides, []);

    const tvCfgEmpty = await reqJson<{ carousel_slides: unknown[] }>(
      baseUrl,
      'GET',
      '/api/v1/device/config',
      { token: tvEnroll.json.data!.device_token },
    );
    assert.equal(tvCfgEmpty.status, 200);
    assert.deepEqual(tvCfgEmpty.json.data!.carousel_slides, []);

    const portalEmpty = await reqJson<{ carousel_slides: unknown[] }>(
      baseUrl,
      'GET',
      `/api/v1/public/resellers/${resellerASlug}`,
    );
    assert.equal(portalEmpty.status, 200);
    assert.deepEqual(portalEmpty.json.data!.carousel_slides, []);

    // 5g) POST /partner/profiles e PATCH /partner/profiles/:id preservam banner_title="" e validam cross-tenant em carousel_slides
    const postCrossProfile = await reqJson(baseUrl, 'POST', '/api/v1/partner/profiles', {
      token: resellerAToken,
      body: {
        name: 'Perfil Cross',
        display_brand: 'Livre TV 4K',
        scope: 'GROUP',
        carousel_slides: [{ id: 'c1', type: 'BANNER', image_asset_id: foreignAssetUp.json.data!.id }],
      },
    });
    assert.equal(postCrossProfile.status, 404);

    const postEmptyTextProfile = await reqJson<{
      id: string;
      banner_title: string;
      banner_subtitle: string;
      show_hero_text: boolean;
    }>(baseUrl, 'POST', '/api/v1/partner/profiles', {
      token: resellerAToken,
      body: {
        name: 'Perfil Sem Texto',
        display_brand: 'Livre TV 4K',
        scope: 'GROUP',
        banner_title: 'Título Inicial',
        banner_subtitle: 'Subtítulo Inicial',
        show_hero_text: true,
      },
    });
    assert.equal(postEmptyTextProfile.status, 201);
    assert.equal(postEmptyTextProfile.json.data!.banner_title, 'Título Inicial');

    const patchClearTextProfile = await reqJson<{
      banner_title: string;
      banner_subtitle: string;
      show_hero_text: boolean;
    }>(baseUrl, 'PATCH', `/api/v1/partner/profiles/${postEmptyTextProfile.json.data!.id}`, {
      token: resellerAToken,
      body: {
        banner_title: '',
        banner_subtitle: '',
        show_hero_text: false,
      },
    });
    assert.equal(patchClearTextProfile.status, 200);
    assert.equal(patchClearTextProfile.json.data!.banner_title, '');
    assert.equal(patchClearTextProfile.json.data!.banner_subtitle, '');
    assert.equal(patchClearTextProfile.json.data!.show_hero_text, false);
  });
});
