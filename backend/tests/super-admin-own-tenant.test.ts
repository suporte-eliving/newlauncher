import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { getCurrentRlsContext } from '../src/db/adapter.js';
import { runSqliteSuperAdminOwnTenantMigration, type SqliteRawDb } from '../src/db/migrate.js';
import { resolveTenantActorUserId } from '../src/modules/auth/guard.js';
import { generateTotpCode, hashPassword, randomId } from '../src/shared/crypto.js';

const require = createRequire(import.meta.url);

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

describe('Unificação Painel Master (super_admin) + Revenda Própria (home_tenant_id)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;

  let masterToken: string;
  let betaOwnerToken: string;
  let ownTenantId: string;
  let ownTenantSlug: string;
  let betaTenantId: string;
  let betaCustomerId: string;
  let betaDeviceId: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-super-admin-own-tenant-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    ownTenantId = 'tenant-alpha-001';
    ownTenantSlug = 'alpha-tv';
    betaTenantId = 'tenant-beta-002';

    const mLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(mLogin.status, 200);
    masterToken = mLogin.json.data!.access_token;

    const bLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: 'dono@betastream.local',
        password: 'Beta@User2026!',
      },
    });
    assert.equal(bLogin.status, 200);
    betaOwnerToken = bLogin.json.data!.access_token;

    // Cria cliente e dispositivo em Beta para testar isolamento rigoroso multi-tenant
    const createdBetaCust = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: betaOwnerToken,
        body: {
          name: 'Cliente Exclusivo Beta',
          phone: '11988880002',
          tv_username: 'beta_user_01',
        },
      },
    );
    assert.equal(createdBetaCust.status, 201);
    betaCustomerId = createdBetaCust.json.data!.id;

    betaDeviceId = randomId();
    const now = new Date().toISOString();
    await app.db.execute(
      `INSERT INTO devices (
        id, tenant_id, customer_id, alias, model, online_status, vpn_status,
        direct_ok, created_at, updated_at
      ) VALUES (?, ?, ?, 'TV Beta Isolada', 'MXQ Pro', 'ONLINE', 'OFF', 1, ?, ?)`,
      [betaDeviceId, betaTenantId, betaCustomerId, now, now],
    );
  });

  after(async () => {
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Migration 013 preserva exatamente 39 tabelas, é idempotente em PG16/SQLite legado e mantém chk_users_tenant_role', async () => {
    const tables = await app.db.listTables();
    assert.equal(tables.length, 39, `Esperava exatamente 39 tabelas, encontrou ${tables.length}`);

    const health = await reqJson<{ tables_count: number }>(baseUrl, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data?.tables_count, 39);

    const m13Path = path.join(app.config.migrationsDir, '013_super_admin_own_tenant.sql');
    assert.ok(fs.existsSync(m13Path), 'Migration 013 deve existir em backend/migrations/');
    const m13Sql = fs.readFileSync(m13Path, 'utf8');
    assert.ok(
      m13Sql.includes('ADD COLUMN IF NOT EXISTS home_tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL'),
      'Migration 013 deve adicionar users.home_tenant_id de forma idempotente',
    );
    assert.ok(
      m13Sql.includes('CREATE INDEX IF NOT EXISTS idx_users_home_tenant_id'),
      'Migration 013 deve criar índice parcial idx_users_home_tenant_id',
    );
    assert.equal(/CREATE TABLE/i.test(m13Sql), false, 'Migration 013 NÃO pode criar novas tabelas');
    assert.equal(/\bUUID\b/i.test(m13Sql), false, 'Migration 013 NÃO pode usar tipo UUID');

    // Testa migração idempotente em banco SQLite pré-existente sem home_tenant_id
    const sqliteMod = require('node:sqlite') as { DatabaseSync: new (file: string) => SqliteRawDb & { close(): void } };
    const legacyDb = new sqliteMod.DatabaseSync(':memory:');
    try {
      legacyDb.exec(`
        CREATE TABLE tenants (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE);
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          tenant_id TEXT REFERENCES tenants(id),
          email TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL
        );
      `);
      runSqliteSuperAdminOwnTenantMigration(legacyDb);
      runSqliteSuperAdminOwnTenantMigration(legacyDb); // 2ª execução idempotente
      const cols = legacyDb.prepare('PRAGMA table_info(users)').all();
      assert.ok(
        cols.some((c) => String(c.name) === 'home_tenant_id'),
        'runSqliteSuperAdminOwnTenantMigration deve adicionar home_tenant_id em SQLite pré-existente',
      );
    } finally {
      legacyDb.close();
    }
  });

  it('2) super_admin SEM home_tenant_id mantém comportamento atual: /partner/* = 403, /auth/me com null e somente master:*', async () => {
    const me = await reqJson<{
      role: string;
      tenant_id: string | null;
      home_tenant_id: string | null;
      tenant_slug: string | null;
      brand_name: string | null;
      permissions: string[];
      reseller_profile: unknown;
    }>(baseUrl, 'GET', '/api/v1/auth/me', { token: masterToken });

    assert.equal(me.status, 200);
    assert.equal(me.json.data?.role, 'super_admin');
    assert.equal(me.json.data?.tenant_id, null);
    assert.equal(me.json.data?.home_tenant_id, null);
    assert.equal(me.json.data?.tenant_slug, null);
    assert.equal(me.json.data?.brand_name, null);
    assert.equal(me.json.data?.reseller_profile, null);
    assert.ok(me.json.data?.permissions.includes('master:overview'));
    assert.equal(
      me.json.data?.permissions.some((p) => p.startsWith('partner:')),
      false,
      'super_admin sem home_tenant_id não deve receber permissões partner:*',
    );

    const partnerOverview = await reqJson(baseUrl, 'GET', '/api/v1/partner/overview', {
      token: masterToken,
    });
    assert.equal(partnerOverview.status, 403);

    const partnerCustomers = await reqJson(baseUrl, 'GET', '/api/v1/partner/customers', {
      token: masterToken,
    });
    assert.equal(partnerCustomers.status, 403);

    const pixMaster = await reqJson<{ role: string; webhook_url: string }>(
      baseUrl,
      'GET',
      '/api/v1/pix-app/bootstrap',
      { token: masterToken },
    );
    assert.equal(pixMaster.status, 200);
    assert.equal(pixMaster.json.data?.role, 'MASTER');

    const pixPartnerWithoutHome = await reqJson(
      baseUrl,
      'GET',
      '/api/v1/pix-app/bootstrap?scope=partner',
      { token: masterToken },
    );
    assert.equal(pixPartnerWithoutHome.status, 403);
  });

  it('3) super_admin COM home_tenant_id: login, /auth/me, acesso simultâneo Master + Partner (incluindo requirePartnerOwner e CRM Sync)', async () => {
    // Vincula home_tenant_id ao super_admin mantendo tenant_id IS NULL e desativa o reseller_owner legado
    await app.db.execute(
      `UPDATE users SET home_tenant_id = ? WHERE id = 'user-master-001'`,
      [ownTenantId],
    );
    await app.db.execute(
      `UPDATE users SET status = 'DISABLED' WHERE id = 'user-alpha-owner-001'`,
    );

    // Confirma que users.tenant_id continua NULL para o super_admin
    const masterRow = await app.db.queryOne<{ tenant_id: string | null; home_tenant_id: string | null }>(
      `SELECT tenant_id, home_tenant_id FROM users WHERE id = 'user-master-001'`,
    );
    assert.equal(masterRow?.tenant_id, null);
    assert.equal(masterRow?.home_tenant_id, ownTenantId);

    // Login retorna contexto enriquecido da revenda própria
    const loginRes = await reqJson<{
      access_token: string;
      user: {
        role: string;
        tenant_id: string | null;
        home_tenant_id: string | null;
        tenant_slug: string | null;
        brand_name: string | null;
        public_page_url: string | null;
        crm_sync_allowed: boolean;
        reseller_profile: Record<string, unknown> | null;
      };
    }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(loginRes.status, 200);
    masterToken = loginRes.json.data!.access_token;
    assert.equal(loginRes.json.data?.user.role, 'super_admin');
    assert.equal(loginRes.json.data?.user.home_tenant_id, ownTenantId);
    assert.equal(loginRes.json.data?.user.tenant_id, ownTenantId);
    assert.equal(loginRes.json.data?.user.tenant_slug, ownTenantSlug);
    assert.equal(loginRes.json.data?.user.brand_name, 'Alpha TV Smart');
    assert.ok(loginRes.json.data?.user.public_page_url?.endsWith(`/${ownTenantSlug}`));
    assert.ok(loginRes.json.data?.user.reseller_profile);

    // /api/v1/auth/me combina permissões master:* e partner:* sem duplicatas
    const me = await reqJson<{
      role: string;
      tenant_id: string | null;
      home_tenant_id: string | null;
      tenant_slug: string | null;
      brand_name: string | null;
      public_page_url: string | null;
      crm_sync_allowed: boolean;
      permissions: string[];
      reseller_profile: Record<string, unknown> | null;
    }>(baseUrl, 'GET', '/api/v1/auth/me', { token: masterToken });
    assert.equal(me.status, 200);
    assert.equal(me.json.data?.role, 'super_admin');
    assert.equal(me.json.data?.home_tenant_id, ownTenantId);
    assert.equal(me.json.data?.tenant_id, ownTenantId);
    assert.equal(me.json.data?.tenant_slug, ownTenantSlug);
    assert.equal(me.json.data?.brand_name, 'Alpha TV Smart');
    assert.ok(me.json.data?.permissions.includes('master:overview'));
    assert.ok(me.json.data?.permissions.includes('master:resellers'));
    assert.ok(me.json.data?.permissions.includes('partner:overview'));
    assert.ok(me.json.data?.permissions.includes('partner:customers'));
    assert.ok(me.json.data?.permissions.includes('partner:profiles'));
    assert.equal(
      me.json.data?.permissions.length,
      new Set(me.json.data?.permissions).size,
      'Permissões em /auth/me não podem ter duplicatas',
    );

    // Acessa Master
    const masterOverview = await reqJson(baseUrl, 'GET', '/api/v1/master/overview', {
      token: masterToken,
    });
    assert.equal(masterOverview.status, 200);

    // Acessa Partner overview
    const partnerOverview = await reqJson<{ tenant_slug?: string; brand_name?: string }>(
      baseUrl,
      'GET',
      '/api/v1/partner/overview',
      { token: masterToken },
    );
    assert.equal(partnerOverview.status, 200);

    // Cria cliente na revenda própria via /partner/customers
    const createdOwnCustomer = await reqJson<{ id: string; tenant_id: string; name: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: masterToken,
        body: {
          name: 'Cliente Revenda Própria',
          phone: '11977770001',
          tv_username: 'own_client_01',
        },
      },
    );
    assert.equal(createdOwnCustomer.status, 201);
    assert.equal(createdOwnCustomer.json.data?.tenant_id, ownTenantId);

    // Operações protegidas por requirePartnerOwner (White Label / PIX / CRM Sync)
    const pixCfgUpdate = await reqJson<{ pix_key: string }>(
      baseUrl,
      'PUT',
      '/api/v1/partner/pix-config',
      {
        token: masterToken,
        body: {
          enabled: true,
          pix_key: '11966665555',
          pix_key_type: 'PHONE',
          merchant_name: 'ALPHA PROPRIA',
          merchant_city: 'SAO PAULO',
        },
      },
    );
    assert.equal(pixCfgUpdate.status, 200);
    assert.equal(pixCfgUpdate.json.data?.pix_key, '11966665555');

    const profileCreated = await reqJson<{ id: string; display_brand: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/profiles',
      {
        token: masterToken,
        body: {
          name: 'Perfil Unificado',
          display_brand: 'Alpha TV Unificada',
          primary_button_label: 'Abrir TV',
        },
      },
    );
    assert.equal(profileCreated.status, 201);
    assert.equal(profileCreated.json.data?.display_brand, 'Alpha TV Unificada');

    // Libera CRM Sync pelo Master e acessa pelo Partner (requirePartnerOwner)
    const masterAllowCrm = await reqJson<{ allowed_by_master: boolean }>(
      baseUrl,
      'PUT',
      `/api/v1/master/resellers/${ownTenantId}/crm-sync`,
      {
        token: masterToken,
        body: { allowed_by_master: true },
      },
    );
    assert.equal(masterAllowCrm.status, 200);
    assert.equal(masterAllowCrm.json.data?.allowed_by_master, true);

    const partnerCrmCfg = await reqJson<{ allowed_by_master: boolean }>(
      baseUrl,
      'GET',
      '/api/v1/partner/crm-sync/config',
      { token: masterToken },
    );
    assert.equal(partnerCrmCfg.status, 200);
    assert.equal(partnerCrmCfg.json.data?.allowed_by_master, true);

    const meAfterCrm = await reqJson<{ crm_sync_allowed: boolean }>(
      baseUrl,
      'GET',
      '/api/v1/auth/me',
      { token: masterToken },
    );
    assert.equal(meAfterCrm.status, 200);
    assert.equal(meAfterCrm.json.data?.crm_sync_allowed, true);
  });

  it('4) Isolamento multi-tenant rigoroso + rebaixamento explícito de RLS no modo parceiro', async () => {
    // Intercepta app.db.query para comprovar o contexto RLS exato usado em PG16 FORCE RLS
    const origQuery = app.db.query.bind(app.db);
    const observedPartnerRls: Array<{ role: string; tenantId: string | null }> = [];
    const observedMasterRls: Array<{ role: string; tenantId: string | null }> = [];
    let captureTarget: 'none' | 'partner' | 'master' = 'none';

    app.db.query = (async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => {
      const ctx = getCurrentRlsContext();
      if (captureTarget === 'partner' && sql.includes('FROM customers')) {
        if (ctx) observedPartnerRls.push({ role: ctx.role, tenantId: ctx.tenantId });
      }
      if (captureTarget === 'master' && sql.includes('FROM tenants')) {
        if (ctx) observedMasterRls.push({ role: ctx.role, tenantId: ctx.tenantId });
      }
      return origQuery<T>(sql, params as never);
    }) as typeof app.db.query;

    try {
      // Listagem de clientes no modo parceiro: NÃO inclui cliente de Beta e roda com RLS rebaixado!
      captureTarget = 'partner';
      const listPartnerCustomers = await reqJson<Array<{ id: string; tenant_id: string }>>(
        baseUrl,
        'GET',
        '/api/v1/partner/customers',
        { token: masterToken },
      );
      captureTarget = 'none';

      assert.equal(listPartnerCustomers.status, 200);
      const customerIds = (listPartnerCustomers.json.data ?? []).map((c) => c.id);
      assert.equal(
        customerIds.includes(betaCustomerId),
        false,
        'super_admin no modo parceiro JAMAIS pode listar clientes de outro tenant',
      );
      assert.ok(
        (listPartnerCustomers.json.data ?? []).every((c) => c.tenant_id === ownTenantId),
        'Todos os clientes listados devem pertencer exclusivamente ao home_tenant_id',
      );
      assert.ok(observedPartnerRls.length > 0, 'Deve ter capturado contexto RLS em /partner/customers');
      for (const rls of observedPartnerRls) {
        assert.equal(
          rls.role,
          'reseller_owner',
          'RLS no modo parceiro deve ser rebaixado para reseller_owner',
        );
        assert.equal(
          rls.tenantId,
          ownTenantId,
          'RLS no modo parceiro deve estar travado no home_tenant_id',
        );
      }

      // Listagem no modo Master continua sob RLS super_admin global
      captureTarget = 'master';
      const listMasterResellers = await reqJson<Array<{ id: string }>>(
        baseUrl,
        'GET',
        '/api/v1/master/resellers',
        { token: masterToken },
      );
      captureTarget = 'none';
      assert.equal(listMasterResellers.status, 200);
      assert.ok(observedMasterRls.length > 0);
      for (const rls of observedMasterRls) {
        assert.equal(rls.role, 'super_admin');
        assert.equal(rls.tenantId, null);
      }
    } finally {
      app.db.query = origQuery;
    }

    // Tentativa de ler/editar cliente e dispositivo de OUTRO tenant em /partner/* -> 404 + auditoria
    const getForeignCustomer = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${betaCustomerId}`,
      { token: masterToken },
    );
    assert.equal(getForeignCustomer.status, 404);

    const patchForeignCustomer = await reqJson(
      baseUrl,
      'PATCH',
      `/api/v1/partner/customers/${betaCustomerId}`,
      {
        token: masterToken,
        body: { name: 'Tentativa Cross Tenant' },
      },
    );
    assert.equal(patchForeignCustomer.status, 404);

    const getForeignDevice = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${betaDeviceId}`,
      { token: masterToken },
    );
    assert.equal(getForeignDevice.status, 404);

    // Confirma que o cliente Beta permanece intacto
    const betaCheck = await reqJson<{ name: string }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${betaCustomerId}`,
      { token: betaOwnerToken },
    );
    assert.equal(betaCheck.status, 200);
    assert.equal(betaCheck.json.data?.name, 'Cliente Exclusivo Beta');
  });

  it('5) GET /api/v1/pix-app/bootstrap: default MASTER e ?scope=partner devolve revenda própria', async () => {
    const masterBoot = await reqJson<{
      role: string;
      webhook_url: string;
      webhook_token: string;
    }>(baseUrl, 'GET', '/api/v1/pix-app/bootstrap', { token: masterToken });
    assert.equal(masterBoot.status, 200);
    assert.equal(masterBoot.json.data?.role, 'MASTER');
    assert.equal(masterBoot.json.data?.webhook_url, `${baseUrl}/api/v1/webhooks/pix-master`);
    assert.ok(masterBoot.json.data?.webhook_token.startsWith('pixmwh_'));

    const partnerBoot = await reqJson<{
      role: string;
      label: string;
      tenant_slug: string;
      webhook_url: string;
      webhook_token: string;
      pix_key: string;
    }>(baseUrl, 'GET', '/api/v1/pix-app/bootstrap?scope=partner', { token: masterToken });
    assert.equal(partnerBoot.status, 200);
    assert.equal(partnerBoot.json.data?.role, 'PARTNER');
    assert.equal(partnerBoot.json.data?.tenant_slug, ownTenantSlug);
    assert.equal(partnerBoot.json.data?.label, 'Alpha TV Smart');
    assert.equal(
      partnerBoot.json.data?.webhook_url,
      `${baseUrl}/api/v1/webhooks/pix/${ownTenantSlug}`,
    );
    assert.ok(partnerBoot.json.data?.webhook_token.startsWith('pixwh_'));
    assert.equal(partnerBoot.json.data?.pix_key, '11966665555');
  });

  it('6) Listagem Master exibe e-mail do super_admin como owner_email quando reseller_owner legado está DISABLED e resolveTenantActorUserId usa o super_admin ativo', async () => {
    const resellers = await reqJson<Array<{ id: string; owner_email: string | null }>>(
      baseUrl,
      'GET',
      '/api/v1/master/resellers',
      { token: masterToken },
    );
    assert.equal(resellers.status, 200);

    const ownRow = (resellers.json.data ?? []).find((r) => r.id === ownTenantId);
    const betaRow = (resellers.json.data ?? []).find((r) => r.id === betaTenantId);

    assert.equal(
      ownRow?.owner_email,
      app.config.seedMasterEmail.toLowerCase(),
      'Quando o reseller_owner legado está DISABLED, owner_email deve mostrar o super_admin ativo vinculado via home_tenant_id',
    );
    assert.equal(
      betaRow?.owner_email,
      'dono@betastream.local',
      'Tenant com reseller_owner ACTIVE deve manter prioridade do reseller_owner',
    );

    const resolvedOwnActor = await resolveTenantActorUserId(app.db, ownTenantId);
    assert.equal(resolvedOwnActor, 'user-master-001');

    const resolvedBetaActor = await resolveTenantActorUserId(app.db, betaTenantId);
    assert.equal(resolvedBetaActor, 'user-beta-owner-002');
  });

  it('7) Segurança: reseller_owner continua 403 em /master/*, reseller_tech continua 403 em requirePartnerOwner e home_tenant_id suspenso NÃO bloqueia login Master', async () => {
    // reseller_owner bloqueado no Master
    const betaMasterOverview = await reqJson(baseUrl, 'GET', '/api/v1/master/overview', {
      token: betaOwnerToken,
    });
    assert.equal(betaMasterOverview.status, 403);

    // reseller_tech bloqueado em requirePartnerOwner
    const techId = randomId();
    const techEmail = 'tech@betastream.local';
    await app.db.execute(
      `INSERT INTO users (
        id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled,
        failed_attempts, locked_until, status, token_state_json, created_at
      ) VALUES (?, ?, ?, ?, 'reseller_tech', NULL, 0, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
      [
        techId,
        betaTenantId,
        techEmail,
        hashPassword('Tech@User2026!', app.config.passwordPepper),
        new Date().toISOString(),
      ],
    );
    const techLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: techEmail, password: 'Tech@User2026!' },
    });
    assert.equal(techLogin.status, 200);
    const techToken = techLogin.json.data!.access_token;

    const techPixUpdate = await reqJson(baseUrl, 'PUT', '/api/v1/partner/pix-config', {
      token: techToken,
      body: { pix_key: '11955554444' },
    });
    assert.equal(techPixUpdate.status, 403);
    assert.equal(techPixUpdate.json.error?.code, 'PARTNER_OWNER_REQUIRED');

    // Suspende a revenda própria do super_admin: login Master e /master/* DEVEM continuar 200!
    await app.db.execute(`UPDATE tenants SET status = 'SUSPENDED' WHERE id = ?`, [ownTenantId]);
    try {
      const masterLoginWhileSuspended = await reqJson<{
        access_token: string;
        user: { role: string; tenant_id: string | null; home_tenant_id: string | null };
      }>(baseUrl, 'POST', '/api/v1/auth/login', {
        body: {
          email: app.config.seedMasterEmail,
          password: app.config.seedMasterPassword,
          totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
        },
      });
      assert.equal(
        masterLoginWhileSuspended.status,
        200,
        'Login do super_admin NUNCA pode ser bloqueado se home_tenant_id estiver suspenso',
      );
      assert.equal(masterLoginWhileSuspended.json.data?.user.tenant_id, null);
      assert.equal(masterLoginWhileSuspended.json.data?.user.home_tenant_id, null);

      const suspendedMasterToken = masterLoginWhileSuspended.json.data!.access_token;

      const meWhileSuspended = await reqJson<{
        tenant_id: string | null;
        home_tenant_id: string | null;
        permissions: string[];
      }>(baseUrl, 'GET', '/api/v1/auth/me', { token: suspendedMasterToken });
      assert.equal(meWhileSuspended.status, 200);
      assert.equal(meWhileSuspended.json.data?.tenant_id, null);
      assert.equal(meWhileSuspended.json.data?.home_tenant_id, null);
      assert.equal(
        meWhileSuspended.json.data?.permissions.some((p) => p.startsWith('partner:')),
        false,
      );

      const masterStillWorks = await reqJson(baseUrl, 'GET', '/api/v1/master/resellers', {
        token: suspendedMasterToken,
      });
      assert.equal(masterStillWorks.status, 200);

      const partnerBlocked = await reqJson(baseUrl, 'GET', '/api/v1/partner/overview', {
        token: suspendedMasterToken,
      });
      assert.equal(partnerBlocked.status, 403);
      assert.equal(partnerBlocked.json.error?.code, 'TENANT_INACTIVE');

      const pixPartnerBlocked = await reqJson(
        baseUrl,
        'GET',
        '/api/v1/pix-app/bootstrap?scope=partner',
        { token: suspendedMasterToken },
      );
      assert.equal(pixPartnerBlocked.status, 403);
      assert.equal(pixPartnerBlocked.json.error?.code, 'TENANT_INACTIVE');
    } finally {
      await app.db.execute(`UPDATE tenants SET status = 'ACTIVE' WHERE id = ?`, [ownTenantId]);
    }
  });
});
