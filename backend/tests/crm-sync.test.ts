import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  assertSafeCrmWebhookUrl,
  computeSyncHash,
  signSyncPayload,
  verifySyncSignature,
} from '../src/modules/crm-sync/protocol.js';
import {
  decryptSensitive,
  generateTotpCode,
  hashPassword,
  randomId,
} from '../src/shared/crypto.js';

interface ApiEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
}

async function reqJson<T = unknown>(
  baseUrl: string,
  method: string,
  urlPath: string,
  opts: {
    token?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T>; rawText: string; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.rawBody !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json; charset=utf-8';
    payload = opts.rawBody;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    payload = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const rawText = await res.text();
  let json: ApiEnvelope<T>;
  try {
    json = JSON.parse(rawText) as ApiEnvelope<T>;
  } catch {
    json = { success: false, error: { code: 'NON_JSON', message: rawText } };
  }
  return { status: res.status, json, rawText, headers: res.headers };
}

function buildSignedInboundHeaders(
  secret: string,
  rawBody: string,
  overrideTs?: number,
): Record<string, string> {
  const ts = overrideTs ?? Math.floor(Date.now() / 1000);
  const delivery = randomId();
  const sig = signSyncPayload(secret, ts, delivery, rawBody);
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Sync-Origin': 'crm',
    'X-Sync-Delivery': delivery,
    'X-Sync-Timestamp': String(ts),
    'X-Sync-Signature': sig,
  };
}

async function waitForCondition(check: () => boolean, timeoutMs = 2500): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('Integração Bidirecional CRM Sync v1 — Isolamento Master, HMAC-SHA256, Anti-Loop e Launcher Auxiliar', () => {
  let app: NewLauncherAppInstance;
  let baseUrl = '';
  let tmpDir = '';

  let masterToken = '';
  let alphaToken = '';
  let betaToken = '';
  let alphaTenantId = '';
  let alphaSlug = '';
  let betaSlug = '';

  const SHARED_SECRET = 'segredo_super_confidencial_crm_newlauncher_2026_v1';
  const CRM_WEBHOOK_URL = 'http://127.0.0.1:49999/api/v1/webhooks/newlauncher/alpha';

  interface CapturedOutboundCall {
    url: string;
    headers: Record<string, string>;
    rawBody: string;
    body: Record<string, unknown>;
  }
  const outboundCalls: CapturedOutboundCall[] = [];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-crm-sync-'));
    app = await createNewLauncherApp({
      databaseUrl: `sqlite:${path.join(tmpDir, 'crm-sync.sqlite')}`,
      storageDir: path.join(tmpDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    // Login Master
    const masterLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(masterLogin.status, 200);
    masterToken = masterLogin.json.data!.access_token;

    // Login Partner Alpha & Beta
    const alphaLogin = await reqJson<{
      access_token: string;
      user: { tenant_id: string; crm_sync_allowed: boolean };
    }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(alphaLogin.status, 200);
    alphaToken = alphaLogin.json.data!.access_token;
    alphaTenantId = alphaLogin.json.data!.user.tenant_id;
    assert.equal(alphaLogin.json.data!.user.crm_sync_allowed, false);

    const betaLogin = await reqJson<{
      access_token: string;
      user: { tenant_id: string; crm_sync_allowed: boolean };
    }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;
    assert.equal(betaLogin.json.data!.user.crm_sync_allowed, false);

    const alphaMe = await reqJson<{ tenant_slug: string; crm_sync_allowed: boolean }>(
      baseUrl,
      'GET',
      '/api/v1/auth/me',
      { token: alphaToken },
    );
    assert.equal(alphaMe.status, 200);
    alphaSlug = alphaMe.json.data!.tenant_slug;

    const betaMe = await reqJson<{ tenant_slug: string; crm_sync_allowed: boolean }>(
      baseUrl,
      'GET',
      '/api/v1/auth/me',
      { token: betaToken },
    );
    assert.equal(betaMe.status, 200);
    betaSlug = betaMe.json.data!.tenant_slug;
  });

  after(async () => {
    await app.close();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1) Migration 012 PG16 + SQLite 1:1 mantém exatamente 39 tabelas e valida protocolo HMAC/Hash/SSRF', async () => {
    // 1a) ZERO novas tabelas: exatamente 39 tabelas preservadas
    const tables = await app.db.listTables();
    assert.equal(tables.length, 39, `Esperava 39 tabelas, encontrou ${tables.length}`);

    const health = await reqJson<{ tables_count: number }>(baseUrl, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data!.tables_count, 39);

    // 1b) Migration 012 existe e não cria tabelas
    const mig012Path = path.resolve(app.config.migrationsDir, '012_crm_sync_integration.sql');
    assert.equal(fs.existsSync(mig012Path), true);
    const mig012Sql = fs.readFileSync(mig012Path, 'utf8');
    assert.equal(/CREATE\s+TABLE/i.test(mig012Sql), false, 'Migration 012 NÃO pode criar tabelas');
    assert.ok(mig012Sql.includes('crm_sync_config_json'));
    assert.ok(mig012Sql.includes('crm_lead_id'));
    assert.ok(mig012Sql.includes('crm_contact_id'));
    assert.ok(mig012Sql.includes('crm_last_synced_at'));
    assert.ok(mig012Sql.includes('crm_last_sync_hash'));
    assert.ok(mig012Sql.includes('idx_customers_tenant_crm_lead'));
    assert.ok(mig012Sql.includes('idx_customers_tenant_tv_username'));

    // 1c) Hash canônico anti-loop determinístico
    const h1 = computeSyncHash({
      name: '  João Silva ',
      phone: '(11) 98888-7777',
      email: ' JOAO@Email.COM ',
      status: 'active',
      tv_username: ' joao_tv ',
      tv_password: 'senha123',
      monthly_price_brl: 35,
      next_due_date: '2026-12-20T12:00:00.000Z',
      notes: ' VIP ',
    });
    const h2 = computeSyncHash({
      name: 'João Silva',
      phone: '11988887777',
      email: 'joao@email.com',
      status: 'ACTIVE',
      tv_username: 'joao_tv',
      tv_password: 'senha123',
      monthly_price_brl: '35.00',
      next_due_date: '2026-12-20',
      notes: 'VIP',
    });
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);

    // 1d) Validação SSRF / HTTPS em produção vs localhost em dev/test
    assert.equal(
      assertSafeCrmWebhookUrl('http://127.0.0.1:3000/api/v1/webhooks/nl', 'test'),
      'http://127.0.0.1:3000/api/v1/webhooks/nl',
    );
    assert.throws(
      () => assertSafeCrmWebhookUrl('http://crm.exemplo.com/hook', 'production'),
      /HTTPS/i,
    );
    assert.throws(
      () => assertSafeCrmWebhookUrl('https://127.0.0.1/hook', 'production'),
      /SSRF|bloqueado/i,
    );
    assert.equal(
      assertSafeCrmWebhookUrl('https://crm.exemplo.com/hook', 'production'),
      'https://crm.exemplo.com/hook',
    );
  });

  it('2) Isolamento total Master: revendedor não liberado recebe 404 em partner/* e inbound; segredo fica cifrado em repouso e nunca vaza no GET', async () => {
    // 2a) Antes da liberação pelo Master, tanto Alpha quanto Beta recebem 404 em todas as rotas partner/crm-sync/*
    for (const tok of [alphaToken, betaToken]) {
      const getCfg = await reqJson(baseUrl, 'GET', '/api/v1/partner/crm-sync/config', { token: tok });
      assert.equal(getCfg.status, 404, 'Revendedor sem liberação Master deve receber 404 no GET');

      const putCfg = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
        token: tok,
        body: { enabled: true, crm_webhook_url: CRM_WEBHOOK_URL, shared_secret: SHARED_SECRET },
      });
      assert.equal(putCfg.status, 404, 'Revendedor sem liberação Master deve receber 404 no PUT');

      const testCfg = await reqJson(baseUrl, 'POST', '/api/v1/partner/crm-sync/test', { token: tok });
      assert.equal(testCfg.status, 404);

      const syncNow = await reqJson(baseUrl, 'POST', '/api/v1/partner/crm-sync/sync-now', { token: tok });
      assert.equal(syncNow.status, 404);
    }

    // 2b) Endpoint inbound também retorna 404 para tenant sem liberação Master!
    const rawPing = JSON.stringify({ event: 'sync.ping' });
    const unauthInbound = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${betaSlug}`,
      {
        rawBody: rawPing,
        headers: buildSignedInboundHeaders(SHARED_SECRET, rawPing),
      },
    );
    assert.equal(unauthInbound.status, 404, 'Inbound deve retornar 404 se allowed_by_master !== true');

    // 2c) Master libera APENAS o tenant Alpha via PUT /api/v1/master/resellers/:id/crm-sync
    const masterPut = await reqJson<{
      allowed_by_master: boolean;
      enabled: boolean;
      has_shared_secret: boolean;
      shared_secret_masked: string | null;
      auto_lock_on_crm_cancel: boolean;
      incoming_webhook_url: string;
    }>(baseUrl, 'PUT', `/api/v1/master/resellers/${alphaTenantId}/crm-sync`, {
      token: masterToken,
      body: {
        allowed_by_master: true,
        enabled: true,
        crm_webhook_url: CRM_WEBHOOK_URL,
        shared_secret: SHARED_SECRET,
        sync_outbound: true,
        sync_inbound: true,
        auto_unlock_on_crm_paid: true,
      },
    });
    assert.equal(masterPut.status, 200);
    assert.equal(masterPut.json.data!.allowed_by_master, true);
    assert.equal(masterPut.json.data!.enabled, true);
    assert.equal(masterPut.json.data!.has_shared_secret, true);
    assert.equal(masterPut.json.data!.auto_lock_on_crm_cancel, false, 'auto_lock_on_crm_cancel nasce false!');
    assert.ok(!masterPut.rawText.includes(SHARED_SECRET), 'PUT nunca deve devolver segredo em claro');

    // 2d) Verifica /auth/me e /partner/plan: Alpha = true, Beta = false
    const alphaMe = await reqJson<{ crm_sync_allowed: boolean }>(baseUrl, 'GET', '/api/v1/auth/me', {
      token: alphaToken,
    });
    assert.equal(alphaMe.json.data!.crm_sync_allowed, true);

    const alphaPlan = await reqJson<{ crm_sync_allowed: boolean }>(baseUrl, 'GET', '/api/v1/partner/plan', {
      token: alphaToken,
    });
    assert.equal(alphaPlan.json.data!.crm_sync_allowed, true);

    const betaMe = await reqJson<{ crm_sync_allowed: boolean }>(baseUrl, 'GET', '/api/v1/auth/me', {
      token: betaToken,
    });
    assert.equal(betaMe.json.data!.crm_sync_allowed, false);

    // 2e) Beta CONTINUA recebendo 404! Alpha acessa normalmente e segredo NUNCA vaza no GET!
    const betaStill404 = await reqJson(baseUrl, 'GET', '/api/v1/partner/crm-sync/config', {
      token: betaToken,
    });
    assert.equal(betaStill404.status, 404);

    const alphaGet = await reqJson<{
      enabled: boolean;
      crm_webhook_url: string;
      has_shared_secret: boolean;
      shared_secret_masked: string | null;
      incoming_webhook_url: string;
      auto_lock_on_crm_cancel: boolean;
    }>(baseUrl, 'GET', '/api/v1/partner/crm-sync/config', { token: alphaToken });
    assert.equal(alphaGet.status, 200);
    assert.equal(alphaGet.json.data!.enabled, true);
    assert.equal(alphaGet.json.data!.has_shared_secret, true);
    assert.equal(alphaGet.json.data!.shared_secret_masked, '****6_v1');
    assert.equal(alphaGet.json.data!.auto_lock_on_crm_cancel, false);
    assert.ok(alphaGet.json.data!.incoming_webhook_url.endsWith(`/api/v1/integrations/crm/sync/${alphaSlug}`));
    assert.ok(!alphaGet.rawText.includes(SHARED_SECRET), 'GET NUNCA pode vazar segredo em claro');
    assert.equal((alphaGet.json.data as Record<string, unknown>).shared_secret, undefined);
    assert.equal((alphaGet.json.data as Record<string, unknown>).shared_secret_enc, undefined);

    // 2f) Confirma no SQLite que segredo está cifrado em AES-256-GCM em repouso
    const dbTenant = await app.db.queryOne<{ crm_sync_config_json: string }>(
      'SELECT crm_sync_config_json FROM tenants WHERE id = ?',
      [alphaTenantId],
    );
    assert.ok(dbTenant?.crm_sync_config_json.includes('aes256gcm$'));
    assert.ok(!dbTenant?.crm_sync_config_json.includes(SHARED_SECRET));
  });

  it('3) Validação HMAC inbound: 404 para tenant inexistente, 401 para assinatura inválida e timestamp expirado (>300s), 200 para válido', async () => {
    const rawPing = JSON.stringify({ event: 'sync.ping' });

    // Tenant inexistente -> 404
    const notFound = await reqJson(
      baseUrl,
      'POST',
      '/api/v1/integrations/crm/sync/tenant-que-nao-existe',
      {
        rawBody: rawPing,
        headers: buildSignedInboundHeaders(SHARED_SECRET, rawPing),
      },
    );
    assert.equal(notFound.status, 404);

    // Assinatura inválida -> 401
    const badSig = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: rawPing,
        headers: buildSignedInboundHeaders('segredo_errado_totalmente', rawPing),
      },
    );
    assert.equal(badSig.status, 401);
    assert.equal(badSig.json.error?.code, 'INVALID_SYNC_SIGNATURE');

    // Timestamp expirado (>300s) -> 401
    const expiredTs = Math.floor(Date.now() / 1000) - 400;
    const expiredRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: rawPing,
        headers: buildSignedInboundHeaders(SHARED_SECRET, rawPing, expiredTs),
      },
    );
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.json.error?.code, 'SYNC_TIMESTAMP_EXPIRED');

    // Assinatura válida -> 200 pong
    const okPing = await reqJson<{ pong: boolean; tenant_slug: string }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: rawPing,
        headers: buildSignedInboundHeaders(SHARED_SECRET, rawPing),
      },
    );
    assert.equal(okPing.status, 200);
    assert.equal(okPing.json.data!.pong, true);
    assert.equal(okPing.json.data!.tenant_slug, alphaSlug);
  });

  it('4) Entrada CRM -> NewLauncher: lead.created, lead.updated (+SYNC_CONFIG), lead.paid (destrava TV), lead.cancelled (opt-in estrito) e sync.batch sem duplicar', async () => {
    // 4a) lead.created
    const createBody = JSON.stringify({
      event: 'lead.created',
      lead: {
        crm_lead_id: 'lead-crm-1001',
        crm_contact_id: 'contact-crm-9001',
        name: 'Maria Clara CRM',
        phone: '(11) 99123-4567',
        email: 'maria.crm@exemplo.com',
        tv_username: 'mariaclara_tv',
        tv_password: 'TvPass#2026',
        monthly_price_brl: 45,
        next_due_date: '2026-12-25',
        notes: 'Cliente importado do CRM',
      },
    });
    const createdRes = await reqJson<{ action: string; customer_id: string }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: createBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, createBody),
      },
    );
    assert.equal(createdRes.status, 200);
    assert.equal(createdRes.json.data!.action, 'created');
    const customerId = createdRes.json.data!.customer_id;

    // Verifica persistência + senha cifrada + quick_install_code + pix_cent_code
    const dbCust = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE id = ? AND tenant_id = ?',
      [customerId, alphaTenantId],
    );
    assert.ok(dbCust);
    assert.equal(dbCust.crm_lead_id, 'lead-crm-1001');
    assert.equal(dbCust.crm_contact_id, 'contact-crm-9001');
    assert.match(String(dbCust.quick_install_code), /^\d{6}$/);
    assert.ok(Number(dbCust.pix_cent_code) >= 1 && Number(dbCust.pix_cent_code) <= 99);
    assert.ok(String(dbCust.tv_password_enc).startsWith('aes256gcm$'));
    assert.equal(
      decryptSensitive(String(dbCust.tv_password_enc), app.config.passwordPepper),
      'TvPass#2026',
    );

    // 4b) Reenvio com os mesmos dados -> unchanged (trava anti-loop)
    const repeatBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-1001',
        name: 'Maria Clara CRM',
        phone: '11991234567',
        email: 'MARIA.CRM@EXEMPLO.COM',
        tv_username: 'mariaclara_tv',
        tv_password: 'TvPass#2026',
        monthly_price_brl: 45,
        next_due_date: '2026-12-25',
        notes: 'Cliente importado do CRM',
      },
    });
    const repeatRes = await reqJson<{ action: string }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: repeatBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, repeatBody),
      },
    );
    assert.equal(repeatRes.status, 200);
    assert.equal(repeatRes.json.data!.action, 'unchanged');

    // Vincula 1 TV Box ao cliente Maria Clara para testar SYNC_CONFIG, unlock e lock!
    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: customerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokRes.status, 201);
    const enrollRes = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        alias: 'TV Sala Maria',
        model: 'MXQ Pro 4K',
        wg_public_key: 'wg_pub_maria_crm_sync_test_00000001',
        device_public_key: 'ed25519_pub_maria_crm_sync_test_001',
      },
    });
    assert.equal(enrollRes.status, 201);
    const deviceId = enrollRes.json.data!.device_id;

    // 4c) lead.updated alterando next_due_date e tv_password -> atualiza + enfileira SYNC_CONFIG na TV
    const updateBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-1001',
        tv_password: 'NovaSenha#999',
        next_due_date: '2027-01-25',
      },
    });
    const updateRes = await reqJson<{ action: string; sync_config_commands_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: updateBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, updateBody),
      },
    );
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.data!.action, 'updated');
    assert.equal(updateRes.json.data!.sync_config_commands_count, 1);

    const updatedDb = await app.db.queryOne<{ tv_password_enc: string }>(
      'SELECT tv_password_enc FROM customers WHERE id = ?',
      [customerId],
    );
    assert.equal(
      decryptSensitive(updatedDb?.tv_password_enc, app.config.passwordPepper),
      'NovaSenha#999',
    );
    const syncCmd = await app.db.queryOne<{ command_type: string }>(
      `SELECT command_type FROM remote_commands WHERE device_id = ? AND command_type = 'SYNC_CONFIG' ORDER BY created_at DESC LIMIT 1`,
      [deviceId],
    );
    assert.equal(syncCmd?.command_type, 'SYNC_CONFIG');

    // 4d) Trava TV manualmente e envia lead.paid -> renova + destrava TV automaticamente!
    const lockManual = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${deviceId}/lock`, {
      token: alphaToken,
      body: { message: 'Aguardando pagamento' },
    });
    assert.equal(lockManual.status, 200);

    const paidBody = JSON.stringify({
      event: 'lead.paid',
      lead: {
        crm_lead_id: 'lead-crm-1001',
        amount_brl: 45,
      },
    });
    const paidRes = await reqJson<{ paid_applied: boolean; unlocked_devices_count: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: paidBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, paidBody),
      },
    );
    assert.equal(paidRes.status, 200);
    assert.equal(paidRes.json.data!.paid_applied, true);
    assert.equal(paidRes.json.data!.unlocked_devices_count, 1);

    const devAfterPaid = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(Boolean(devAfterPaid?.launcher_locked), false, 'TV deve destravar no lead.paid');

    // 4e) REGRA 2: lead.cancelled com auto_lock_on_crm_cancel=false (padrão) NUNCA trava TV, mesmo com lock_devices=true!
    const cancelBody1 = JSON.stringify({
      event: 'lead.cancelled',
      lead: {
        crm_lead_id: 'lead-crm-1001',
        lock_devices: true,
      },
    });
    const cancelRes1 = await reqJson<{ locked_devices_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: cancelBody1,
        headers: buildSignedInboundHeaders(SHARED_SECRET, cancelBody1),
      },
    );
    assert.equal(cancelRes1.status, 200);
    assert.equal(cancelRes1.json.data!.locked_devices_count ?? 0, 0);
    const devAfterCancel1 = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(
      Boolean(devAfterCancel1?.launcher_locked),
      false,
      'Com auto_lock_on_crm_cancel=false, lead.cancelled NÃO pode travar a TV!',
    );

    // Habilita opt-in auto_lock_on_crm_cancel=true, mas envia lead.cancelled SEM lock_devices=true -> NÃO trava!
    const enableAutoLock = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: alphaToken,
      body: { auto_lock_on_crm_cancel: true },
    });
    assert.equal(enableAutoLock.status, 200);

    const cancelBody2 = JSON.stringify({
      event: 'lead.cancelled',
      lead: { crm_lead_id: 'lead-crm-1001' },
    });
    const cancelRes2 = await reqJson<{ locked_devices_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: cancelBody2,
        headers: buildSignedInboundHeaders(SHARED_SECRET, cancelBody2),
      },
    );
    assert.equal(cancelRes2.status, 200);
    assert.equal(cancelRes2.json.data!.locked_devices_count ?? 0, 0);

    // Agora com auto_lock_on_crm_cancel=true E lock_devices=true -> trava a TV!
    const cancelBody3 = JSON.stringify({
      event: 'lead.cancelled',
      lead: { crm_lead_id: 'lead-crm-1001', lock_devices: true },
    });
    const cancelRes3 = await reqJson<{ locked_devices_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: cancelBody3,
        headers: buildSignedInboundHeaders(SHARED_SECRET, cancelBody3),
      },
    );
    assert.equal(cancelRes3.status, 200);
    assert.equal(cancelRes3.json.data!.locked_devices_count, 1);
    const devAfterCancel3 = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(Boolean(devAfterCancel3?.launcher_locked), true);

    // 4f) sync.batch sem duplicar existente + criando novo
    const batchBody = JSON.stringify({
      event: 'sync.batch',
      leads: [
        {
          crm_lead_id: 'lead-crm-1001',
          name: 'Maria Clara CRM Atualizada',
          status: 'ACTIVE',
        },
        {
          crm_lead_id: 'lead-crm-1002',
          name: 'Pedro Batch CRM',
          phone: '11977770002',
          tv_username: 'pedro_tv_batch',
          monthly_price_brl: 35,
        },
      ],
    });
    const batchRes = await reqJson<{ total: number; created: number; updated: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: batchBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, batchBody),
      },
    );
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.json.data!.total, 2);
    assert.equal(batchRes.json.data!.created, 1);
    assert.equal(batchRes.json.data!.updated, 1);

    // Garante que NÃO duplicou Maria Clara
    const countMaria = await app.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM customers WHERE tenant_id = ? AND crm_lead_id = 'lead-crm-1001'`,
      [alphaTenantId],
    );
    assert.equal(Number(countMaria?.cnt), 1);

    // Confirma registro em audit_logs (CRM_SYNC_INBOUND)
    const auditRow = await app.db.queryOne<{ action: string }>(
      `SELECT action FROM audit_logs WHERE target_tenant_id = ? AND action = 'CRM_SYNC_INBOUND' ORDER BY created_at DESC LIMIT 1`,
      [alphaTenantId],
    );
    assert.equal(auditRow?.action, 'CRM_SYNC_INBOUND');
  });

  it('5) Saída NewLauncher -> CRM: POST/PATCH/mark-paid/DELETE(unlinked)/test/sync-now enviam HMAC válido e inbound NÃO dispara loop de volta', async () => {
    outboundCalls.length = 0;

    app.setCrmSyncFetch(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const hdrs: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object') {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          hdrs[k.toLowerCase()] = String(v);
        }
      }
      const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      outboundCalls.push({ url, headers: hdrs, rawBody, body: parsed });

      // Valida assinatura HMAC em TODA chamada de saída do NewLauncher!
      const verified = verifySyncSignature(SHARED_SECRET, hdrs, rawBody);
      assert.equal(verified.ok, true, `Assinatura outbound inválida para evento ${String(parsed.event)}`);
      assert.equal(hdrs['x-sync-origin'], 'newlauncher');

      if (parsed.event === 'sync.ping') {
        return new Response(JSON.stringify({ ok: true, data: { pong: true } }), { status: 200 });
      }
      if (parsed.event === 'sync.batch') {
        const list = Array.isArray(parsed.customers) ? (parsed.customers as Array<Record<string, unknown>>) : [];
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              results: list.map((c, idx) => ({
                newlauncher_customer_id: c.newlauncher_customer_id,
                crm_lead_id: c.crm_lead_id ?? `crm-batch-lead-${idx + 1}`,
                crm_contact_id: c.crm_contact_id ?? `crm-batch-contact-${idx + 1}`,
              })),
            },
          }),
          { status: 200 },
        );
      }

      const custPayload = parsed.customer as Record<string, unknown> | undefined;
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            crm_lead_id: custPayload?.crm_lead_id ?? 'crm-lead-from-nl-777',
            crm_contact_id: custPayload?.crm_contact_id ?? 'crm-contact-from-nl-888',
          },
        }),
        { status: 200 },
      );
    });

    // 5a) POST /api/v1/partner/customers -> dispara customer.created e salva vínculo retornado pelo CRM
    const createCust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: {
        name: 'Roberto Outbound',
        phone: '11966665555',
        email: 'roberto@exemplo.com',
        tv_username: 'roberto_tv',
        tv_password: 'PassOut#123',
        monthly_price_brl: 40,
        next_due_date: '2026-12-30',
      },
    });
    assert.equal(createCust.status, 201);
    const outCustId = createCust.json.data!.id;

    await waitForCondition(() => outboundCalls.some((c) => c.body.event === 'customer.created'));
    const createdCall = outboundCalls.find((c) => c.body.event === 'customer.created')!;
    assert.ok(createdCall);
    assert.equal(createdCall.url, CRM_WEBHOOK_URL);
    assert.equal((createdCall.body.customer as Record<string, unknown>).tv_password, 'PassOut#123');

    // Aguarda gravação dos IDs devolvidos pelo CRM
    await waitForCondition(() => true);
    await new Promise((r) => setTimeout(r, 80));
    const linkedCust = await app.db.queryOne<{ crm_lead_id: string | null; crm_contact_id: string | null }>(
      'SELECT crm_lead_id, crm_contact_id FROM customers WHERE id = ?',
      [outCustId],
    );
    assert.equal(linkedCust?.crm_lead_id, 'crm-lead-from-nl-777');
    assert.equal(linkedCust?.crm_contact_id, 'crm-contact-from-nl-888');

    // 5b) PATCH /api/v1/partner/customers/:id -> dispara customer.updated
    const patchCust = await reqJson(baseUrl, 'PATCH', `/api/v1/partner/customers/${outCustId}`, {
      token: alphaToken,
      body: { name: 'Roberto Outbound Editado' },
    });
    assert.equal(patchCust.status, 200);
    await waitForCondition(() => outboundCalls.some((c) => c.body.event === 'customer.updated'));

    // 5c) POST /api/v1/partner/customers/:id/mark-paid -> dispara customer.paid
    const paidCust = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/customers/${outCustId}/mark-paid`,
      { token: alphaToken, body: { amount_brl: 40 } },
    );
    assert.equal(paidCust.status, 200);
    await waitForCondition(() => outboundCalls.some((c) => c.body.event === 'customer.paid'));
    const paidCall = outboundCalls.find((c) => c.body.event === 'customer.paid')!;
    assert.equal((paidCall.body.payment as Record<string, unknown>).amount_brl, 40);

    // 5d) POST /api/v1/partner/crm-sync/test e sync-now
    const testRes = await reqJson<{ ok: boolean; reachable: boolean }>(
      baseUrl,
      'POST',
      '/api/v1/partner/crm-sync/test',
      { token: alphaToken },
    );
    assert.equal(testRes.status, 200);
    assert.equal(testRes.json.data!.ok, true);
    assert.equal(testRes.json.data!.reachable, true);

    const syncNowRes = await reqJson<{ total: number; synced: number; failed: number }>(
      baseUrl,
      'POST',
      '/api/v1/partner/crm-sync/sync-now',
      { token: alphaToken },
    );
    assert.equal(syncNowRes.status, 200);
    assert.ok(syncNowRes.json.data!.total >= 3);
    assert.equal(syncNowRes.json.data!.synced, syncNowRes.json.data!.total);
    assert.equal(syncNowRes.json.data!.failed, 0);

    // 5e) TRAVA ANTI-LOOP: atualização + pagamento vindos do CRM NÃO podem disparar NENHUM POST de volta!
    outboundCalls.length = 0;
    const inboundNoLoopUpdate = JSON.stringify({
      event: 'lead.updated',
      lead: {
        newlauncher_customer_id: outCustId,
        name: 'Roberto Atualizado Pelo CRM',
        notes: 'Alterado no CRM sem eco',
      },
    });
    const inUpdRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: inboundNoLoopUpdate,
        headers: buildSignedInboundHeaders(SHARED_SECRET, inboundNoLoopUpdate),
      },
    );
    assert.equal(inUpdRes.status, 200);

    const inboundNoLoopPaid = JSON.stringify({
      event: 'lead.paid',
      lead: {
        newlauncher_customer_id: outCustId,
        amount_brl: 40,
      },
    });
    const inPaidRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: inboundNoLoopPaid,
        headers: buildSignedInboundHeaders(SHARED_SECRET, inboundNoLoopPaid),
      },
    );
    assert.equal(inPaidRes.status, 200);

    // Aguarda eventual disparo assíncrono e comprova ZERO chamadas outbound!
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(
      outboundCalls.length,
      0,
      `Atualização/pagamento recebidos do CRM NÃO podem gerar loop outbound (encontrou ${outboundCalls.length})`,
    );

    // 5f) REGRA 2: DELETE /api/v1/partner/customers/:id envia customer.unlinked com launcher_only: true
    const delRes = await reqJson(baseUrl, 'DELETE', `/api/v1/partner/customers/${outCustId}`, {
      token: alphaToken,
    });
    assert.equal(delRes.status, 200);
    await waitForCondition(() => outboundCalls.some((c) => c.body.event === 'customer.unlinked'));
    const unlinkCall = outboundCalls.find((c) => c.body.event === 'customer.unlinked')!;
    assert.equal(unlinkCall.body.launcher_only, true);
    assert.equal((unlinkCall.body.customer as Record<string, unknown>).newlauncher_customer_id, outCustId);
  });

  it('6) lead.paid devolve next_due_date avançado + sync_hash final e envia SYNC_CONFIG mesmo para TV já destravada', async () => {
    const futureYear = new Date().getUTCFullYear() + 1;
    const initialDue = `${futureYear}-03-15`;
    const expectedAdvancedDue = `${futureYear}-04-15`;

    // Cria cliente via CRM com vencimento futuro e vincula uma TV Box já destravada
    const createBody = JSON.stringify({
      event: 'lead.created',
      lead: {
        crm_lead_id: 'lead-crm-paid-unlocked-1',
        crm_contact_id: 'contact-crm-paid-unlocked-1',
        name: 'Carlos Pagamento Destravado',
        phone: '11988881234',
        email: 'carlos.paid@exemplo.com',
        tv_username: 'carlos_tv_paid',
        tv_password: 'CarlosPass#2026',
        monthly_price_brl: 50,
        next_due_date: initialDue,
        notes: 'Cliente ativo em dia',
      },
    });
    const createdRes = await reqJson<{
      action: string;
      customer_id: string;
      next_due_date: string | null;
      sync_hash: string;
    }>(baseUrl, 'POST', `/api/v1/integrations/crm/sync/${alphaSlug}`, {
      rawBody: createBody,
      headers: buildSignedInboundHeaders(SHARED_SECRET, createBody),
    });
    assert.equal(createdRes.status, 200);
    assert.equal(createdRes.json.data!.action, 'created');
    assert.equal(createdRes.json.data!.next_due_date, initialDue);
    const customerId = createdRes.json.data!.customer_id;

    // Vincula TV Box destravada (launcher_locked = false)
    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: customerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokRes.status, 201);
    const enrollRes = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        alias: 'TV Sala Carlos',
        model: 'Fire TV Box 4K',
        wg_public_key: 'wg_pub_carlos_paid_sync_test_000001',
        device_public_key: 'ed25519_pub_carlos_paid_sync_000001',
      },
    });
    assert.equal(enrollRes.status, 201);
    const deviceId = enrollRes.json.data!.device_id;

    // Confirma que a TV está destravada antes do lead.paid
    const devBefore = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(Boolean(devBefore?.launcher_locked), false);

    // Envia lead.paid sem next_due_date explícito -> avança +1 mês e envia SYNC_CONFIG mesmo destravada!
    const paidBody = JSON.stringify({
      event: 'lead.paid',
      lead: {
        crm_lead_id: 'lead-crm-paid-unlocked-1',
        amount_brl: 50,
      },
    });
    const paidRes = await reqJson<{
      action: string;
      next_due_date: string | null;
      sync_hash: string;
      paid_applied: boolean;
      unlocked_devices_count: number;
      sync_config_commands_count?: number;
    }>(baseUrl, 'POST', `/api/v1/integrations/crm/sync/${alphaSlug}`, {
      rawBody: paidBody,
      headers: buildSignedInboundHeaders(SHARED_SECRET, paidBody),
    });

    assert.equal(paidRes.status, 200);
    assert.equal(paidRes.json.data!.paid_applied, true);
    assert.equal(paidRes.json.data!.unlocked_devices_count, 0, 'TV já estava destravada');
    assert.equal(paidRes.json.data!.next_due_date, expectedAdvancedDue);
    assert.equal(paidRes.json.data!.sync_config_commands_count, 1);

    const expectedFinalHash = computeSyncHash({
      name: 'Carlos Pagamento Destravado',
      phone: '11988881234',
      email: 'carlos.paid@exemplo.com',
      status: 'ACTIVE',
      tv_username: 'carlos_tv_paid',
      tv_password: 'CarlosPass#2026',
      monthly_price_brl: 50,
      next_due_date: expectedAdvancedDue,
      notes: 'Cliente ativo em dia',
    });
    assert.equal(paidRes.json.data!.sync_hash, expectedFinalHash);

    const custDb = await app.db.queryOne<{ crm_last_sync_hash: string | null }>(
      'SELECT crm_last_sync_hash FROM customers WHERE id = ?',
      [customerId],
    );
    assert.equal(custDb?.crm_last_sync_hash, expectedFinalHash);

    const syncCmd = await app.db.queryOne<{ command_type: string; payload_json: string }>(
      `SELECT command_type, payload_json FROM remote_commands
       WHERE device_id = ? AND command_type = 'SYNC_CONFIG'
       ORDER BY created_at DESC LIMIT 1`,
      [deviceId],
    );
    assert.equal(syncCmd?.command_type, 'SYNC_CONFIG');
    assert.ok(syncCmd?.payload_json.includes(expectedAdvancedDue));

    // Mesmo se lead.paid vier com explicit next_due_date igual ao já salvo (dueDateChanged=false),
    // paidApplied garante envio de SYNC_CONFIG para a TV destravada!
    const beforeRepeatPaidCount = await app.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM remote_commands WHERE device_id = ? AND command_type = 'SYNC_CONFIG'`,
      [deviceId],
    );
    const paidSameDueBody = JSON.stringify({
      event: 'lead.paid',
      lead: {
        crm_lead_id: 'lead-crm-paid-unlocked-1',
        amount_brl: 50,
        next_due_date: expectedAdvancedDue,
      },
    });
    const paidSameDueRes = await reqJson<{
      next_due_date: string | null;
      paid_applied: boolean;
      sync_config_commands_count?: number;
    }>(baseUrl, 'POST', `/api/v1/integrations/crm/sync/${alphaSlug}`, {
      rawBody: paidSameDueBody,
      headers: buildSignedInboundHeaders(SHARED_SECRET, paidSameDueBody),
    });
    assert.equal(paidSameDueRes.status, 200);
    assert.equal(paidSameDueRes.json.data!.paid_applied, true);
    assert.equal(paidSameDueRes.json.data!.next_due_date, expectedAdvancedDue);
    assert.equal(paidSameDueRes.json.data!.sync_config_commands_count, 1);

    const afterRepeatPaidCount = await app.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM remote_commands WHERE device_id = ? AND command_type = 'SYNC_CONFIG'`,
      [deviceId],
    );
    assert.equal(Number(afterRepeatPaidCount?.cnt), Number(beforeRepeatPaidCount?.cnt) + 1);
  });

  it('7) lead.updated e sync.batch em lead SUSPENDED com auto_lock_on_crm_cancel=true e lock_tv_on_cancel=true NÃO re-travam TV (só lead.cancelled trava)', async () => {
    // Garante auto_lock_on_crm_cancel=true no tenant Alpha
    const cfgRes = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: alphaToken,
      body: { auto_lock_on_crm_cancel: true },
    });
    assert.equal(cfgRes.status, 200);

    // Cria lead SUSPENDED + vincula TV Box destravada
    const createSuspendedBody = JSON.stringify({
      event: 'lead.created',
      lead: {
        crm_lead_id: 'lead-crm-no-relock-1',
        name: 'Fernanda Suspensa',
        phone: '11977771122',
        status: 'SUSPENDED',
        tv_username: 'fernanda_tv',
        tv_password: 'Fernanda#2026',
        monthly_price_brl: 39.9,
      },
    });
    const created = await reqJson<{ customer_id: string }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: createSuspendedBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, createSuspendedBody),
      },
    );
    assert.equal(created.status, 200);
    const customerId = created.json.data!.customer_id;

    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: customerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokRes.status, 201);
    const enrollRes = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        alias: 'TV Quarto Fernanda',
        model: 'MXQ 4K',
        wg_public_key: 'wg_pub_fernanda_norelock_00000001',
        device_public_key: 'ed25519_pub_fernanda_norelock_001',
      },
    });
    assert.equal(enrollRes.status, 201);
    const deviceId = enrollRes.json.data!.device_id;

    // 7a) lead.updated em lead SUSPENDED com lock_tv_on_cancel=true e lock_devices=true -> NÃO pode travar!
    const updSuspendedBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-no-relock-1',
        status: 'SUSPENDED',
        notes: 'Edição cadastral em cliente já suspenso',
        lock_devices: true,
        lock_tv_on_cancel: true,
        options: { lock_tv_on_cancel: true },
      },
      options: { lock_tv_on_cancel: true },
    });
    const updRes = await reqJson<{ action: string; locked_devices_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: updSuspendedBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, updSuspendedBody),
      },
    );
    assert.equal(updRes.status, 200);
    assert.equal(updRes.json.data!.action, 'updated');
    assert.equal(updRes.json.data!.locked_devices_count ?? 0, 0);

    const devAfterUpd = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(
      Boolean(devAfterUpd?.launcher_locked),
      false,
      'lead.updated em lead SUSPENDED NUNCA pode re-travar a TV!',
    );

    // 7b) sync.batch em lead SUSPENDED com lock_tv_on_cancel=true -> também NÃO pode travar!
    const batchSuspendedBody = JSON.stringify({
      event: 'sync.batch',
      leads: [
        {
          crm_lead_id: 'lead-crm-no-relock-1',
          status: 'SUSPENDED',
          notes: 'Lote com cliente suspenso',
          lock_devices: true,
          lock_tv_on_cancel: true,
          options: { lock_tv_on_cancel: true },
        },
      ],
    });
    const batchRes = await reqJson<{ updated: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: batchSuspendedBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, batchSuspendedBody),
      },
    );
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.json.data!.updated, 1);

    const devAfterBatch = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(
      Boolean(devAfterBatch?.launcher_locked),
      false,
      'sync.batch em lead SUSPENDED NUNCA pode travar a TV!',
    );

    // 7c) Agora sim: lead.cancelled com auto_lock_on_crm_cancel=true e options.lock_tv_on_cancel=true -> TRAVA!
    const cancelBody = JSON.stringify({
      event: 'lead.cancelled',
      lead: {
        crm_lead_id: 'lead-crm-no-relock-1',
        options: { lock_tv_on_cancel: true },
      },
    });
    const cancelRes = await reqJson<{ locked_devices_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: cancelBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, cancelBody),
      },
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data!.locked_devices_count, 1);

    const devAfterCancel = await app.db.queryOne<{ launcher_locked: unknown }>(
      'SELECT launcher_locked FROM devices WHERE id = ?',
      [deviceId],
    );
    assert.equal(Boolean(devAfterCancel?.launcher_locked), true);
  });

  it('8) Alterar monthly_price_brl / tv_password / status via CRM dispara SYNC_CONFIG (sem popup) e sync.batch expõe falhas parciais em results[]', async () => {
    // Cria cliente + vincula TV Box
    const createBody = JSON.stringify({
      event: 'lead.created',
      lead: {
        crm_lead_id: 'lead-crm-price-sync-1',
        name: 'Lucas Preço CRM',
        phone: '11955554433',
        status: 'ACTIVE',
        tv_username: 'lucas_tv',
        tv_password: 'LucasPass#001',
        monthly_price_brl: 35,
      },
    });
    const created = await reqJson<{ customer_id: string }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: createBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, createBody),
      },
    );
    assert.equal(created.status, 200);
    const customerId = created.json.data!.customer_id;

    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: customerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokRes.status, 201);
    const enrollRes = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        alias: 'TV Sala Lucas',
        model: 'Xiaomi Mi Box S',
        wg_public_key: 'wg_pub_lucas_price_sync_00000001',
        device_public_key: 'ed25519_pub_lucas_price_sync_001',
      },
    });
    assert.equal(enrollRes.status, 201);
    const deviceId = enrollRes.json.data!.device_id;

    const countSyncCommands = async (): Promise<number> => {
      const row = await app.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM remote_commands WHERE device_id = ? AND command_type = 'SYNC_CONFIG'`,
        [deviceId],
      );
      return Number(row?.cnt ?? 0);
    };

    const beforePrice = await countSyncCommands();

    // 8a) Alterar APENAS monthly_price_brl dispara SYNC_CONFIG para a TV!
    const priceBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-price-sync-1',
        monthly_price_brl: 49.9,
      },
    });
    const priceRes = await reqJson<{ action: string; sync_config_commands_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: priceBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, priceBody),
      },
    );
    assert.equal(priceRes.status, 200);
    assert.equal(priceRes.json.data!.action, 'updated');
    assert.equal(priceRes.json.data!.sync_config_commands_count, 1);
    assert.equal(await countSyncCommands(), beforePrice + 1);

    // 8b) Alterar APENAS tv_password dispara SYNC_CONFIG silencioso (ZERO SHOW_SUPPORT_MESSAGE)
    const passBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-price-sync-1',
        tv_password: 'LucasPass#002',
      },
    });
    const passRes = await reqJson<{ action: string; sync_config_commands_count?: number }>(
      baseUrl,
      'POST',
      `/api/v1/integrations/crm/sync/${alphaSlug}`,
      {
        rawBody: passBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, passBody),
      },
    );
    assert.equal(passRes.status, 200);
    assert.equal(passRes.json.data!.sync_config_commands_count, 1);
    assert.equal(await countSyncCommands(), beforePrice + 2);

    const popupCount = await app.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM remote_commands WHERE device_id = ? AND command_type = 'SHOW_SUPPORT_MESSAGE'`,
      [deviceId],
    );
    assert.equal(Number(popupCount?.cnt ?? 0), 0, 'Troca de senha via CRM não deve enviar popup intrusivo');

    // 8b.2) Alterar APENAS status (ACTIVE -> SUSPENDED) via lead.updated dispara SYNC_CONFIG sem travar TV
    const statusBody = JSON.stringify({
      event: 'lead.updated',
      lead: {
        crm_lead_id: 'lead-crm-price-sync-1',
        status: 'SUSPENDED',
      },
    });
    const statusRes = await reqJson<{
      action: string;
      sync_config_commands_count?: number;
      locked_devices_count?: number;
    }>(baseUrl, 'POST', `/api/v1/integrations/crm/sync/${alphaSlug}`, {
      rawBody: statusBody,
      headers: buildSignedInboundHeaders(SHARED_SECRET, statusBody),
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.data!.action, 'updated');
    assert.equal(statusRes.json.data!.sync_config_commands_count, 1);
    assert.equal(statusRes.json.data!.locked_devices_count ?? 0, 0);
    assert.equal(await countSyncCommands(), beforePrice + 3);

    // 8c) sync.batch com falha parcial inclui erro estruturado em results[]
    const origExecute = app.db.execute.bind(app.db);
    app.db.execute = async (sql, params) => {
      if (Array.isArray(params) && params.includes('__FORCE_BATCH_ERR__')) {
        throw new Error('Falha simulada de persistência no item do lote');
      }
      return origExecute(sql, params);
    };

    try {
      const partialBatchBody = JSON.stringify({
        event: 'sync.batch',
        leads: [
          'item-invalido-nao-objeto',
          {
            crm_lead_id: 'lead-crm-batch-fail-1',
            name: 'Cliente Que Falha',
            notes: '__FORCE_BATCH_ERR__',
          },
          {
            crm_lead_id: 'lead-crm-batch-ok-1',
            name: 'Cliente Que Passa',
            phone: '11944443322',
            monthly_price_brl: 40,
          },
        ],
      });
      const partialRes = await reqJson<{
        total: number;
        created: number;
        failed: number;
        errors: string[];
        results: Array<Record<string, unknown>>;
      }>(baseUrl, 'POST', `/api/v1/integrations/crm/sync/${alphaSlug}`, {
        rawBody: partialBatchBody,
        headers: buildSignedInboundHeaders(SHARED_SECRET, partialBatchBody),
      });
      assert.equal(partialRes.status, 200);
      assert.equal(partialRes.json.data!.total, 3);
      assert.equal(partialRes.json.data!.created, 1);
      assert.equal(partialRes.json.data!.failed, 2);
      assert.equal(partialRes.json.data!.results.length, 3);

      const errInvalid = partialRes.json.data!.results[0]!;
      assert.equal(errInvalid.ok, false);
      assert.equal(errInvalid.action, 'error');
      assert.equal(errInvalid.crm_lead_id, null);
      assert.ok(typeof errInvalid.error === 'string' && errInvalid.error.length > 0);

      const errCaught = partialRes.json.data!.results[1]!;
      assert.equal(errCaught.ok, false);
      assert.equal(errCaught.action, 'error');
      assert.equal(errCaught.crm_lead_id, 'lead-crm-batch-fail-1');
      assert.match(String(errCaught.error), /Falha simulada/);

      const okItem = partialRes.json.data!.results[2]!;
      assert.equal(okItem.action, 'created');
      assert.equal(okItem.crm_lead_id, 'lead-crm-batch-ok-1');
    } finally {
      app.db.execute = origExecute;
    }
  });

  it('9) RBAC requirePartnerOwner em /api/v1/partner/crm-sync/* (reseller_tech=403, owner liberado=200, não liberado=404) e MIN_SHARED_SECRET_LENGTH=16', async () => {
    // Cria técnico (reseller_tech) no tenant Alpha (que já está liberado pelo Master)
    await app.db.execute(
      `INSERT INTO users (
        id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled,
        failed_attempts, locked_until, status, token_state_json, created_at
      ) VALUES (?, ?, ?, ?, 'reseller_tech', NULL, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
      [
        'user-alpha-tech-crm-001',
        alphaTenantId,
        'tecnico.crm@alphatv.local',
        hashPassword('TechCrm@2026!', app.config.passwordPepper),
        false,
        new Date().toISOString(),
      ],
    );

    const techLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'tecnico.crm@alphatv.local', password: 'TechCrm@2026!' },
    });
    assert.equal(techLogin.status, 200);
    const techToken = techLogin.json.data!.access_token;

    // 9a) reseller_tech DEVE receber 403 em todas as 4 rotas /api/v1/partner/crm-sync/*
    const techGet = await reqJson(baseUrl, 'GET', '/api/v1/partner/crm-sync/config', {
      token: techToken,
    });
    assert.equal(techGet.status, 403, 'reseller_tech deve receber 403 no GET config');
    assert.equal(techGet.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    const techPut = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: techToken,
      body: { enabled: true },
    });
    assert.equal(techPut.status, 403, 'reseller_tech deve receber 403 no PUT config');
    assert.equal(techPut.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    const techTest = await reqJson(baseUrl, 'POST', '/api/v1/partner/crm-sync/test', {
      token: techToken,
    });
    assert.equal(techTest.status, 403, 'reseller_tech deve receber 403 no POST test');
    assert.equal(techTest.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    const techSync = await reqJson(baseUrl, 'POST', '/api/v1/partner/crm-sync/sync-now', {
      token: techToken,
    });
    assert.equal(techSync.status, 403, 'reseller_tech deve receber 403 no POST sync-now');
    assert.equal(techSync.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    // 9b) reseller_owner liberado (Alpha) acessa normalmente (200)
    const ownerGet = await reqJson<{ allowed_by_master: boolean }>(
      baseUrl,
      'GET',
      '/api/v1/partner/crm-sync/config',
      { token: alphaToken },
    );
    assert.equal(ownerGet.status, 200);
    assert.equal(ownerGet.json.data!.allowed_by_master, true);

    // 9c) Revendedor não liberado (Beta owner) continua recebendo 404 em todas as rotas
    for (const [method, endpoint] of [
      ['GET', '/api/v1/partner/crm-sync/config'],
      ['PUT', '/api/v1/partner/crm-sync/config'],
      ['POST', '/api/v1/partner/crm-sync/test'],
      ['POST', '/api/v1/partner/crm-sync/sync-now'],
    ] as const) {
      const betaRes = await reqJson(baseUrl, method, endpoint, {
        token: betaToken,
        ...(method === 'PUT' ? { body: { enabled: true } } : {}),
      });
      assert.equal(
        betaRes.status,
        404,
        `Revendedor não liberado deve continuar recebendo 404 em ${method} ${endpoint}`,
      );
    }

    // 9d) Segredo compartilhado com menos de 16 caracteres deve ser rejeitado (400 INVALID_SHARED_SECRET)
    const shortSecretRes = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: alphaToken,
      body: { shared_secret: 'curto_123456789' }, // 15 chars
    });
    assert.equal(shortSecretRes.status, 400);
    assert.equal(shortSecretRes.json.error?.code, 'INVALID_SHARED_SECRET');

    // Segredo com exatamente 16 caracteres é aceito e depois restauramos SHARED_SECRET
    const ok16SecretRes = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: alphaToken,
      body: { shared_secret: 'segredo_valido16' }, // 16 chars
    });
    assert.equal(ok16SecretRes.status, 200);

    const restoreSecretRes = await reqJson(baseUrl, 'PUT', '/api/v1/partner/crm-sync/config', {
      token: alphaToken,
      body: { shared_secret: SHARED_SECRET },
    });
    assert.equal(restoreSecretRes.status, 200);
  });
});
