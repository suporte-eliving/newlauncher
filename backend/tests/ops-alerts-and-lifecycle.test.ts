import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { deleteDeviceSafely } from '../src/modules/commercial/service.js';
import { generateTotpCode, randomId, sha256Hex } from '../src/shared/crypto.js';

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

describe('Ops Lifecycle — Auto-resolução de Alertas VPN/Conectividade/Órfãos, Update Jobs e Plano Revenda Própria', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let alphaOwnerToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-ops-lifecycle-'));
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

    const aLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: 'dono@alphatv.local',
        password: 'Alpha@User2026!',
      },
    });
    assert.equal(aLogin.status, 200);
    alphaOwnerToken = aLogin.json.data!.access_token;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) VPS desabilitada (enabled=false) não gera alerta INFRA_VPN e recuperação para HEALTHY auto-resolve alerta aberto', async () => {
    // Primeiro dispara alerta OVERLOADED em vps-br-sp-01 (habilitada)
    const hbOverload = await reqJson<{ health_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/infra/wg-agent/heartbeat',
      {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
        body: {
          active_devices_count: 150,
          current_bandwidth_mbps: 50,
          monthly_traffic_used_gb: 1,
          latency_ms: 14,
          health_status: 'OVERLOADED',
        },
      },
    );
    assert.equal(hbOverload.status, 200);
    assert.equal(hbOverload.json.data!.health_status, 'OVERLOADED');

    const openBefore = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE vpn_server_id = 'vps-br-sp-01' AND category = 'INFRA_VPN' AND status = 'OPEN'`,
    );
    assert.equal(openBefore.length, 1, 'VPS habilitada OVERLOADED deve abrir 1 alerta INFRA_VPN');

    // Quando vps-br-sp-01 volta a ficar HEALTHY no heartbeat, o alerta deve ser auto-resolvido
    const hbRecovered = await reqJson<{ health_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/infra/wg-agent/heartbeat',
      {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
        body: {
          active_devices_count: 1,
          current_bandwidth_mbps: 2,
          monthly_traffic_used_gb: 1,
          latency_ms: 12,
          health_status: 'HEALTHY',
        },
      },
    );
    assert.equal(hbRecovered.status, 200);
    assert.equal(hbRecovered.json.data!.health_status, 'HEALTHY');

    const openAfterRecover = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE vpn_server_id = 'vps-br-sp-01' AND category = 'INFRA_VPN' AND status = 'OPEN'`,
    );
    assert.equal(openAfterRecover.length, 0, 'Heartbeat HEALTHY deve auto-resolver alerta INFRA_VPN');

    // Agora abre alerta em vps-br-sp-02 e em seguida desabilita (enabled=false, health_status=OFFLINE)
    const patchOffEnabled = await reqJson(baseUrl, 'PATCH', '/api/v1/master/vpn-servers/vps-br-sp-02', {
      token: masterToken,
      body: { health_status: 'OFFLINE', enabled: true },
    });
    assert.equal(patchOffEnabled.status, 200);

    const sp2Open = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE vpn_server_id = 'vps-br-sp-02' AND category = 'INFRA_VPN' AND status = 'OPEN'`,
    );
    assert.equal(sp2Open.length, 1);

    const patchDisable = await reqJson(baseUrl, 'PATCH', '/api/v1/master/vpn-servers/vps-br-sp-02', {
      token: masterToken,
      body: { enabled: false, health_status: 'OFFLINE' },
    });
    assert.equal(patchDisable.status, 200);

    const sp2AfterDisable = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE vpn_server_id = 'vps-br-sp-02' AND category = 'INFRA_VPN' AND status = 'OPEN'`,
    );
    assert.equal(
      sp2AfterDisable.length,
      0,
      'Desabilitar VPS (enabled=false) deve resolver alertas INFRA_VPN abertos e não gerar novo alerta',
    );

    // Heartbeat OFFLINE de VPS já desabilitada NÃO deve reabrir alerta INFRA_VPN
    const hbDisabled = await reqJson(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp2Key },
      body: {
        active_devices_count: 0,
        current_bandwidth_mbps: 0,
        monthly_traffic_used_gb: 0,
        latency_ms: 0,
        health_status: 'OFFLINE',
      },
    });
    assert.equal(hbDisabled.status, 200);

    const sp2AfterHb = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE vpn_server_id = 'vps-br-sp-02' AND category = 'INFRA_VPN' AND status = 'OPEN'`,
    );
    assert.equal(sp2AfterHb.length, 0, 'VPS desabilitada não deve abrir alerta INFRA_VPN via heartbeat');
  });

  it('2) deleteDeviceSafely resolve alertas OPEN/ACKNOWLEDGED do aparelho deletado sem deixar alertas órfãos', async () => {
    const devId = randomId();
    const alertId = randomId();
    const now = new Date().toISOString();

    await app.db.execute(
      `INSERT INTO devices (
        id, tenant_id, alias, model, online_status, vpn_status, direct_ok, created_at, updated_at
      ) VALUES (?, 'tenant-alpha-001', 'TV Teste Remoção', 'MXQ', 'OFFLINE', 'OFF', 1, ?, ?)`,
      [devId, now, now],
    );
    await app.db.execute(
      `INSERT INTO alerts (
        id, tenant_id, device_id, severity, category, fingerprint, title, message,
        occurrence_count, status, webhook_dispatched, first_seen_at, last_seen_at
      ) VALUES (?, 'tenant-alpha-001', ?, 'INFO', 'DEVICE_ENROLLED', ?, 'Novo aparelho', 'Vinculado', 1, 'OPEN', 0, ?, ?)`,
      [alertId, devId, `device_enrolled:${devId}`, now, now],
    );

    await deleteDeviceSafely(app.db, {
      deviceId: devId,
      tenantId: 'tenant-alpha-001',
      actorUserId: 'user-master-001',
      actorRole: 'super_admin',
      ipAddress: '127.0.0.1',
      justification: 'Teste regressão limpeza de alertas órfãos',
    });

    const alertAfter = await app.db.queryOne<{ device_id: string | null; status: string }>(
      'SELECT device_id, status FROM alerts WHERE id = ?',
      [alertId],
    );
    assert.ok(alertAfter);
    assert.equal(alertAfter.device_id, null);
    assert.equal(alertAfter.status, 'RESOLVED');
  });

  it('3) Heartbeat auto-conclui update_jobs PENDING quando a versão alvo já está instalada e auto-resolve conectividade estável', async () => {
    // Cria cliente e ativa TV Box via código curto
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaOwnerToken,
      body: { name: 'Cliente OTA Teste' },
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.json.data!.id;

    const tokRes = await reqJson<{ short_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaOwnerToken,
        body: { customer_id: customerId },
      },
    );
    assert.equal(tokRes.status, 201);

    const enrollRes = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/activate-code',
      {
        body: {
          short_code: tokRes.json.data!.short_code,
          alias: 'TV Box OTA',
          wg_public_key: 'wg_pub_ops_ota_test_00000000000000000001=',
          device_public_key: 'ed25519_ops_ota_test_000000000000000001',
          hardware: { model: 'Smx68', android_version: '11', api_level: 30 },
        },
      },
    );
    assert.equal(enrollRes.status, 201);
    const { device_id: deviceId, device_token: deviceToken } = enrollRes.json.data!;

    // Cria app + versão 4.16.1 + update_job PENDING + alerta antigo de DEVICE_CONNECTIVITY_INSTABILITY
    const appId = randomId();
    const verId = randomId();
    const jobId = randomId();
    const connAlertId = randomId();
    const now = new Date().toISOString();
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();

    await app.db.execute(
      `INSERT INTO applications (
        id, tenant_id, name, package_name, category, default_vpn_eligible, status, created_at, updated_at
      ) VALUES (?, 'tenant-alpha-001', 'UNITV Teste', 'com.global.unitviptv', 'COMMERCIAL_TV', 1, 'ACTIVE', ?, ?)`,
      [appId, now, now],
    );
    await app.db.execute(
      `INSERT INTO application_versions (
        id, application_id, version_code, version_name, file_sha256, cert_sha256,
        size_bytes, storage_path, status, created_at
      ) VALUES (?, ?, 41601, '4.16.1', ?, 'abc123', 1024, 'apps/unitv.apk', 'ACTIVE', ?)`,
      [verId, appId, sha256Hex('dummy-apk'), now],
    );
    await app.db.execute(
      `INSERT INTO update_jobs (
        id, tenant_id, device_id, application_id, target_version_id, channel, status, created_at, updated_at
      ) VALUES (?, 'tenant-alpha-001', ?, ?, ?, 'TEST', 'PENDING', ?, ?)`,
      [jobId, deviceId, appId, verId, threeHoursAgo, threeHoursAgo],
    );
    await app.db.execute(
      `INSERT INTO alerts (
        id, tenant_id, device_id, severity, category, fingerprint, title, message,
        occurrence_count, status, webhook_dispatched, first_seen_at, last_seen_at
      ) VALUES (?, 'tenant-alpha-001', ?, 'CRITICAL', 'DEVICE_CONNECTIVITY_INSTABILITY', ?, 'Instabilidade antiga', 'HTTP_404 antigo', 5, 'OPEN', 0, ?, ?)`,
      [connAlertId, deviceId, `conn_instability:${deviceId}`, threeHoursAgo, threeHoursAgo],
    );

    // Heartbeat reportando com.global.unitviptv v4.16.1 + direct_ok=true (0 falhas nas últimas 2h)
    const hbRes = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: deviceToken,
      body: {
        state: 'DIRECT_OK',
        direct_ok: true,
        vpn_active: false,
        network_type: 'WIFI',
        tv_app_package: 'com.global.unitviptv',
        tv_app_version: '4.16.1',
        tv_app_installed: true,
        launcher_version: '5.1.0',
      },
    });
    assert.equal(hbRes.status, 200);

    const jobAfter = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM update_jobs WHERE id = ?',
      [jobId],
    );
    assert.equal(jobAfter?.status, 'INSTALLED', 'Update job com versão já instalada deve auto-concluir como INSTALLED');

    const connAlertAfter = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM alerts WHERE id = ?',
      [connAlertId],
    );
    assert.equal(
      connAlertAfter?.status,
      'RESOLVED',
      'Alerta antigo de instabilidade de conectividade deve auto-resolver quando 0 falhas nas últimas 2h',
    );
  });

  it('4) Revenda própria do super_admin (home_tenant_id) nunca expira em FIXED_PLAN e PATCH /master/resellers/:id aceita plan_expires_at=null', async () => {
    const pastIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await app.db.execute(
      `UPDATE users SET home_tenant_id = 'tenant-alpha-001' WHERE id = 'user-master-001'`,
    );
    await app.db.execute(
      `UPDATE tenants SET billing_mode = 'FIXED_PLAN', plan_expires_at = ? WHERE id = 'tenant-alpha-001'`,
      [pastIso],
    );

    // Login unificado do super_admin com home_tenant_id
    const unifiedLogin = await reqJson<{ access_token: string }>(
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
    assert.equal(unifiedLogin.status, 200);
    const unifiedToken = unifiedLogin.json.data!.access_token;

    const partnerPlan = await reqJson<{
      plan_expired: boolean;
      plan_expires_at: string | null;
      trial_expired: boolean;
    }>(baseUrl, 'GET', '/api/v1/partner/plan', { token: unifiedToken });
    assert.equal(partnerPlan.status, 200);
    assert.equal(partnerPlan.json.data!.plan_expired, false);
    assert.equal(partnerPlan.json.data!.plan_expires_at, null);

    const partnerQuotas = await reqJson<{
      plan_expired: boolean;
      plan_expires_at: string | null;
    }>(baseUrl, 'GET', '/api/v1/partner/quotas', { token: unifiedToken });
    assert.equal(partnerQuotas.status, 200);
    assert.equal(partnerQuotas.json.data!.plan_expired, false);
    assert.equal(partnerQuotas.json.data!.plan_expires_at, null);

    // PATCH /api/v1/master/resellers/:id aceita plan_expires_at: null para limpar no banco
    const patchClear = await reqJson<{ plan_expires_at: string | null }>(
      baseUrl,
      'PATCH',
      '/api/v1/master/resellers/tenant-alpha-001',
      {
        token: unifiedToken,
        body: { plan_expires_at: null, justification: 'Remover expiração da revenda própria' },
      },
    );
    assert.equal(patchClear.status, 200);
    assert.equal(patchClear.json.data!.plan_expires_at, null);

    const rowAfter = await app.db.queryOne<{ plan_expires_at: string | null }>(
      `SELECT plan_expires_at FROM tenants WHERE id = 'tenant-alpha-001'`,
    );
    assert.equal(rowAfter?.plan_expires_at, null);

    // Garante integridade das 39 tabelas
    const tables = await app.db.listTables();
    assert.equal(tables.length, 39);
  });
});
