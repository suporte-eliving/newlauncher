import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES,
  FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES,
  ON_DEVICE_CLEANER_POLICY,
  PREDEFINED_REMOTE_COMMANDS,
} from '../src/config/security-policy.js';
import { analyzeDeviceDiagnostics, LATEST_LAUNCHER_VERSION, LATEST_LAUNCHER_VERSION_CODE } from '../src/modules/diagnostics/analyzer.js';
import {
  REMOTE_ASSIST_MAX_FRAME_BYTES,
} from '../src/modules/remote-assist/hub.js';
import { sweepExpiredRemoteAssistSessions } from '../src/modules/remote-assist/routes.js';
import { generateTotpCode } from '../src/shared/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

interface ApiEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
}

async function reqJson<T = unknown>(
  baseUrl: string,
  method: string,
  routePath: string,
  opts: {
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T>; rawText: string; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const resp = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers,
    body: payload,
  });
  const rawText = await resp.text();
  let json: ApiEnvelope<T> = { success: false };
  try {
    json = JSON.parse(rawText) as ApiEnvelope<T>;
  } catch {
    // non-json response
  }
  return { status: resp.status, json, rawText, headers: resp.headers };
}

function makeFakeJpeg(extraSizeBytes = 256): Buffer {
  // Cabeçalho JPEG válido (FF D8 FF E0) + conteúdo + EOI (FF D9)
  const buf = Buffer.alloc(Math.max(16, extraSizeBytes), 0x42);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9;
  return buf;
}

describe('NewLauncher v5.0.0 — Blindagem (27 Comandos, Quarentena, Auto-Cura), Acesso Remoto Visual RAM, DNS Shield & QR Provisioning', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;

  let masterToken: string;
  let alphaToken: string;
  let alphaTenantId: string;
  let betaToken: string;
  let betaTenantId: string;

  let alphaCustomerId: string;
  let betaCustomerId: string;
  let alphaDeviceId: string;
  let alphaDeviceToken: string;
  let betaDeviceId: string;
  let betaDeviceToken: string;
  let alphaAppId: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newlauncher-v500-test-'));
    const dbPath = path.join(tempDir, 'v500.sqlite');
    const storagePath = path.join(tempDir, 'storage');

    app = await createNewLauncherApp({
      databaseUrl: `sqlite:${dbPath}`,
      storageDir: storagePath,
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
      dnsShieldEnabled: false,
      dnsShieldServerIpv4: '10.90.1.1',
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const masterLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(masterLogin.status, 200);
    masterToken = masterLogin.json.data!.access_token;

    const alphaLogin = await reqJson<{ access_token: string; user: { tenant_id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' } },
    );
    assert.equal(alphaLogin.status, 200);
    alphaToken = alphaLogin.json.data!.access_token;
    alphaTenantId = alphaLogin.json.data!.user.tenant_id;

    const betaLogin = await reqJson<{ access_token: string; user: { tenant_id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'dono@betastream.local', password: 'Beta@User2026!' } },
    );
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;
    betaTenantId = betaLogin.json.data!.user.tenant_id;

    // Cria app de TV comercial elegível à VPN no tenant Alpha
    const appRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: alphaToken,
      body: {
        name: 'UniTV Alpha v5',
        package_name: 'com.alpha.unitv5',
        category: 'COMMERCIAL_TV',
        default_vpn_eligible: true,
        diagnostic_endpoints: ['https://tv.alpha-test.example/health'],
      },
    });
    assert.equal(appRes.status, 201);
    alphaAppId = appRes.json.data!.id;

    // Cria clientes + dispositivos para Alpha e Beta
    const cAlpha = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'Cliente Alpha v5', phone: '11999990001' },
    });
    assert.equal(cAlpha.status, 201);
    alphaCustomerId = cAlpha.json.data!.id;

    const tokAlpha = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: alphaCustomerId, tv_app_id: alphaAppId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokAlpha.status, 201);

    const enrAlpha = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokAlpha.json.data!.enrollment_token,
          alias: 'TV Sala Alpha v5',
          device_public_key: 'ed25519_alpha_v500_0000000000001',
          wg_public_key: 'wg_alpha_v500_00000000000000000000000000001=',
          hardware: { model: 'BTV BX', manufacturer: 'BTV', api_level: 30, ram_mb: 2048, storage_total_mb: 16384 },
        },
      },
    );
    assert.equal(enrAlpha.status, 201);
    alphaDeviceId = enrAlpha.json.data!.device_id;
    alphaDeviceToken = enrAlpha.json.data!.device_token;

    const cBeta = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'Cliente Beta v5', phone: '11988880002' },
    });
    assert.equal(cBeta.status, 201);
    betaCustomerId = cBeta.json.data!.id;

    const tokBeta = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: betaToken,
        body: { customer_id: betaCustomerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokBeta.status, 201);

    const enrBeta = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokBeta.json.data!.enrollment_token,
          alias: 'TV Quarto Beta v5',
          device_public_key: 'ed25519_beta_v500_00000000000002',
          wg_public_key: 'wg_beta_v500_000000000000000000000000000002=',
          hardware: { model: 'MXQ Pro', manufacturer: 'Rockchip', api_level: 25, ram_mb: 1024 },
        },
      },
    );
    assert.equal(enrBeta.status, 201);
    betaDeviceId = enrBeta.json.data!.device_id;
    betaDeviceToken = enrBeta.json.data!.device_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Contratos v5.0.0/v5.1.0: 27 comandos sincronizados, contagens P0 preservadas, 39 tabelas e Migration 009 sem UUID com FORCE RLS', async () => {
    assert.equal(LATEST_LAUNCHER_VERSION, '5.1.0');
    assert.equal(LATEST_LAUNCHER_VERSION_CODE, 50100);
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.deepEqual(PREDEFINED_REMOTE_COMMANDS.slice(21, 27), [
      'START_REMOTE_ASSIST',
      'STOP_REMOTE_ASSIST',
      'CLEAR_TV_APP_CACHE',
      'QUARANTINE_APPS',
      'SET_DNS_SHIELD',
      'OPEN_ACCESSIBILITY_GUIDE',
    ]);

    const policyJson = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'contracts', 'security-policy.json'), 'utf8'),
    ) as {
      schema_version: string;
      never_route_through_vpn_packages: string[];
      never_route_prefixes: string[];
      firmware_protected_anti_brick_packages: string[];
      firmware_protected_anti_brick_prefixes: string[];
      remote_commands: string[];
      on_device_cleaner_policy: {
        policy_version: string;
        safe_client_whitelist_packages: string[];
        known_malware_and_risk_packages: string[];
      };
    };

    assert.equal(policyJson.schema_version, '2.3.0');
    assert.equal(policyJson.on_device_cleaner_policy.policy_version, '4.1.0');
    assert.equal(policyJson.never_route_through_vpn_packages.length, 127);
    assert.equal(policyJson.never_route_prefixes.length, 8);
    assert.equal(policyJson.firmware_protected_anti_brick_packages.length, 97);
    assert.equal(policyJson.firmware_protected_anti_brick_prefixes.length, 31);
    assert.equal(policyJson.on_device_cleaner_policy.safe_client_whitelist_packages.length, 72);
    assert.equal(policyJson.on_device_cleaner_policy.known_malware_and_risk_packages.length, 90);
    assert.equal(FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.length, 97);
    assert.equal(FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.length, 31);
    assert.equal(ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages.length, 90);
    assert.deepEqual(policyJson.remote_commands, [...PREDEFINED_REMOTE_COMMANDS]);

    // Auditoria estática da Migration 009 PG16: ZERO tipo UUID, todas chaves/FKs TEXT + FORCE RLS
    const m9 = fs.readFileSync(
      path.join(app.config.migrationsDir, '009_v500_shield_and_remote_assist.sql'),
      'utf8',
    );
    const sqlWithoutComments = m9.replace(/--.*$/gm, '');
    assert.equal(/\bUUID\b/i.test(sqlWithoutComments), false, 'Migration 009 JAMAIS pode usar tipo UUID');
    assert.ok(m9.includes('CREATE TABLE IF NOT EXISTS remote_assist_sessions'));
    assert.ok(m9.includes('ALTER TABLE remote_assist_sessions ENABLE ROW LEVEL SECURITY'));
    assert.ok(m9.includes('ALTER TABLE remote_assist_sessions FORCE ROW LEVEL SECURITY'));
    assert.ok(m9.includes('rls_tenant_isolation_remote_assist_sessions'));
    assert.ok(m9.includes('accessibility_enabled'));
    assert.ok(m9.includes('storage_top_apps_json'));

    const health = await reqJson<{ version: string; tables_count: number; protected_apps_count: number }>(
      baseUrl,
      'GET',
      '/api/v1/health',
    );
    assert.equal(health.status, 200);
    assert.equal(health.json.data!.version, '5.1.0');
    assert.equal(health.json.data!.tables_count, 39);
    assert.equal(health.json.data!.protected_apps_count, 127);
  });

  it('2) Comandos #22..#27: bloqueio START_REMOTE_ASSIST avulso, CLEAR_TV_APP_CACHE anti-brick, QUARANTINE_APPS (REPLACE/ADD/REMOVE/CLEAR), SET_DNS_SHIELD e OPEN_ACCESSIBILITY_GUIDE', async () => {
    // 2a) #22 START_REMOTE_ASSIST avulso via /commands -> 400 USE_REMOTE_ASSIST_ENDPOINT
    const rawStart = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: { command_type: 'START_REMOTE_ASSIST', payload: {} },
    });
    assert.equal(rawStart.status, 400);
    assert.equal(rawStart.json.error?.code, 'USE_REMOTE_ASSIST_ENDPOINT');

    // 2b) #24 CLEAR_TV_APP_CACHE bloqueia pacotes anti-brick / sistema / NewLauncher (422)
    for (const forbiddenPkg of ['android', 'com.android.systemui', 'com.newlauncher.tv', 'com.droidlogic.mboxlauncher']) {
      const blocked = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
        token: alphaToken,
        body: { command_type: 'CLEAR_TV_APP_CACHE', payload: { package_name: forbiddenPkg } },
      });
      assert.equal(blocked.status, 422, `CLEAR_TV_APP_CACHE deveria rejeitar ${forbiddenPkg}`);
      assert.equal(blocked.json.error?.code, 'ANTI_BRICK_PACKAGE_FORBIDDEN');
    }

    // 2c) #24 CLEAR_TV_APP_CACHE omitindo package_name preenche com devices.tv_app_package e relaunch_after: true
    const clearOk = await reqJson<{ payload: { package_name: string; relaunch_after: boolean } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'CLEAR_TV_APP_CACHE', payload: {} },
      },
    );
    assert.equal(clearOk.status, 201);
    assert.equal(clearOk.json.data!.payload.package_name, 'com.alpha.unitv5');
    assert.equal(clearOk.json.data!.payload.relaunch_after, true);

    // 2d) #25 QUARANTINE_APPS bloqueia anti-brick, Settings, NewLauncher e o App de TV do aparelho (422)
    for (const forbiddenPkg of [
      'com.android.settings',
      'com.android.tv.settings',
      'com.newlauncher.tv',
      'com.droidlogic.mboxlauncher',
      'com.alpha.unitv5',
    ]) {
      const blocked = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
        token: alphaToken,
        body: {
          command_type: 'QUARANTINE_APPS',
          payload: { enabled: true, mode: 'REPLACE', packages: [forbiddenPkg] },
        },
      });
      assert.equal(blocked.status, 422, `QUARANTINE_APPS deveria rejeitar ${forbiddenPkg}`);
      assert.equal(blocked.json.error?.code, 'ANTI_BRICK_PACKAGE_FORBIDDEN');
    }

    // 2e) #25 QUARANTINE_APPS: REPLACE -> ADD -> REMOVE -> CLEAR com persistência imediata em devices
    const qReplace = await reqJson<{ payload: { mode: string; packages: string[] } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: {
          command_type: 'QUARANTINE_APPS',
          payload: { enabled: true, mode: 'REPLACE', packages: ['com.bad.popup', 'com.adware.tv'] },
        },
      },
    );
    assert.equal(qReplace.status, 201);
    assert.equal(qReplace.json.data!.payload.mode, 'REPLACE');

    const qAdd = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: {
        command_type: 'QUARANTINE_APPS',
        payload: { enabled: true, mode: 'ADD', packages: ['com.miner.hidden'] },
      },
    });
    assert.equal(qAdd.status, 201);

    let devDetail = await reqJson<{ quarantine_enabled: boolean; quarantined_packages: string[] }>(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      { token: alphaToken },
    );
    assert.equal(devDetail.status, 200);
    assert.equal(devDetail.json.data!.quarantine_enabled, true);
    assert.deepEqual(devDetail.json.data!.quarantined_packages, [
      'com.bad.popup',
      'com.adware.tv',
      'com.miner.hidden',
    ]);

    const qRemove = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: {
        command_type: 'QUARANTINE_APPS',
        payload: { enabled: true, mode: 'REMOVE', packages: ['com.adware.tv'] },
      },
    });
    assert.equal(qRemove.status, 201);

    devDetail = await reqJson<{ quarantine_enabled: boolean; quarantined_packages: string[] }>(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      { token: alphaToken },
    );
    assert.deepEqual(devDetail.json.data!.quarantined_packages, ['com.bad.popup', 'com.miner.hidden']);

    const qClear = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: { command_type: 'QUARANTINE_APPS', payload: { mode: 'CLEAR' } },
    });
    assert.equal(qClear.status, 201);
    devDetail = await reqJson<{ quarantine_enabled: boolean; quarantined_packages: string[] }>(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      { token: alphaToken },
    );
    assert.equal(devDetail.json.data!.quarantine_enabled, false);
    assert.deepEqual(devDetail.json.data!.quarantined_packages, []);

    // 2f) #26 SET_DNS_SHIELD exige booleano obrigatório e persiste imediatamente
    const dnsInvalid = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: { command_type: 'SET_DNS_SHIELD', payload: {} },
    });
    assert.equal(dnsInvalid.status, 400);

    const dnsOn = await reqJson<{ payload: { enabled: boolean; dns_v4: string; dns_v4_fallback: string } }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'SET_DNS_SHIELD', payload: { enabled: true } },
      },
    );
    assert.equal(dnsOn.status, 201);
    assert.equal(dnsOn.json.data!.payload.enabled, true);
    assert.equal(dnsOn.json.data!.payload.dns_v4, '10.90.1.1');
    assert.equal(dnsOn.json.data!.payload.dns_v4_fallback, '1.1.1.1');

    // 2g) #27 OPEN_ACCESSIBILITY_GUIDE ativa Fast-Poll (5s no heartbeat)
    const guideRes = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/commands`, {
      token: alphaToken,
      body: { command_type: 'OPEN_ACCESSIBILITY_GUIDE', payload: {} },
    });
    assert.equal(guideRes.status, 201);

    const hbAfterGuide = await reqJson<{
      support_fast_poll_active: boolean;
      recommended_heartbeat_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: {
        state: 'DIRECT_OK',
        accessibility_enabled: true,
        usage_stats_enabled: true,
        quarantine_enabled: true,
        quarantine_blocks_count: 4,
        dns_shield_active: true,
        tv_app_crash_restarts_24h: 1,
        storage_top_apps: [
          {
            package_name: 'com.alpha.unitv5',
            label: 'UniTV Alpha',
            total_mb: 340,
            app_mb: 80,
            data_mb: 40,
            cache_mb: 220,
            is_tv_app: true,
            estimated: false,
            last_used_at: new Date().toISOString(),
          },
        ],
      },
    });
    assert.equal(hbAfterGuide.status, 200);
    assert.equal(hbAfterGuide.json.data!.support_fast_poll_active, true);
    assert.equal(hbAfterGuide.json.data!.recommended_heartbeat_interval_seconds, 5);

    // 2h) GET /api/v1/device/config devolve bloco shield_v5 completo
    const cfgRes = await reqJson<{
      shield_v5: {
        quarantine_enabled: boolean;
        quarantined_packages: string[];
        dns_shield_enabled: boolean;
        dns_shield_ipv4: string;
        dns_shield_server_ready: boolean;
        tv_app_self_heal_cache_only: boolean;
        remote_assist_enabled: boolean;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(cfgRes.status, 200);
    assert.deepEqual(cfgRes.json.data!.shield_v5, {
      quarantine_enabled: true,
      quarantined_packages: [],
      dns_shield_enabled: true,
      dns_shield_ipv4: '10.90.1.1',
      dns_shield_server_ready: false,
      tv_app_self_heal_cache_only: true,
      remote_assist_enabled: true,
    });
  });

  it('3) Telemetria diagnostics-report v5.0.0 + analyzer.ts com todos os 6 novos cartões determinísticos', async () => {
    const diagPost = await reqJson<{
      ok: boolean;
      snapshot_id: string;
      summary: { issues: Array<{ code: string; severity: string; action_type: string }> };
    }>(baseUrl, 'POST', '/api/v1/device/diagnostics-report', {
      token: alphaDeviceToken,
      body: {
        triggered_by: 'REMOTE_COMMAND',
        network_type: 'WIFI',
        wifi_rssi: -62,
        dns_ok: true,
        internet_ok: true,
        tv_endpoint_ok: false,
        launcher_version: '5.0.0',
        launcher_version_code: 50000,
        is_device_owner: false,
        accessibility_enabled: false,
        usage_stats_enabled: true,
        quarantine_enabled: true,
        quarantined_packages: ['com.adware.box'],
        quarantine_blocks_count: 7,
        dns_shield_enabled: false,
        tv_app_package: 'com.alpha.unitv5',
        tv_app_installed: true,
        tv_app_self_heal_events: 3,
        active_parasites: ['com.honeygain.make.money'],
        isp_block_probe: {
          checked_at: new Date().toISOString(),
          system_dns_ok: false,
          doh_dns_ok: true,
          dns_hijack_suspected: true,
          direct_tv_ok: false,
          control_plane_ok: true,
          blocked_endpoints: ['https://tv.alpha-test.example/health'],
          evidence_code: 'ISP_DNS_POISONED_SINKHOLE',
          dns_system_ips: ['127.0.0.1'],
          dns_doh_ips: ['104.21.10.20'],
          details: 'DNS local retornou loopback 127.0.0.1 enquanto DoH resolveu IP público',
        },
        storage_top_apps: [
          {
            package_name: 'com.heavy.randomgame',
            label: 'Jogo Pesado',
            total_mb: 650,
            app_mb: 400,
            data_mb: 200,
            cache_mb: 50,
            is_system: false,
            is_tv_app: false,
            estimated: false,
            last_used_at: new Date().toISOString(),
          },
          {
            package_name: 'com.alpha.unitv5',
            label: 'UniTV Alpha',
            total_mb: 390,
            app_mb: 90,
            data_mb: 40,
            cache_mb: 260,
            is_system: false,
            is_tv_app: true,
            estimated: false,
          },
        ],
      },
    });
    assert.equal(diagPost.status, 201);
    const issues = diagPost.json.data!.summary.issues;
    const byCode = new Map(issues.map((i) => [i.code, i]));

    assert.equal(byCode.get('ISP_DNS_BLOCK_DETECTED')?.severity, 'CRITICAL');
    assert.equal(byCode.get('ISP_DNS_BLOCK_DETECTED')?.action_type, 'ENABLE_TV_VPN');

    assert.equal(byCode.get('TV_APP_HIGH_CACHE_OR_CRASH')?.severity, 'WARNING');
    assert.equal(byCode.get('TV_APP_HIGH_CACHE_OR_CRASH')?.action_type, 'CLEAR_TV_APP_CACHE');

    assert.equal(byCode.get('TOP_STORAGE_HOG_DETECTED')?.severity, 'WARNING');
    assert.equal(byCode.get('TOP_STORAGE_HOG_DETECTED')?.action_type, 'RUN_DEVICE_CLEAN');

    assert.equal(byCode.get('ACCESSIBILITY_NOT_ENABLED')?.severity, 'INFO');
    assert.equal(byCode.get('ACCESSIBILITY_NOT_ENABLED')?.action_type, 'OPEN_ACCESSIBILITY_GUIDE');

    assert.equal(byCode.get('DNS_SHIELD_OFF_WITH_RISKS')?.severity, 'WARNING');
    assert.equal(byCode.get('DNS_SHIELD_OFF_WITH_RISKS')?.action_type, 'ENABLE_DNS_SHIELD');

    assert.equal(byCode.get('QUARANTINE_BLOCKED_THREATS')?.severity, 'INFO');
    assert.equal(byCode.get('QUARANTINE_BLOCKED_THREATS')?.action_type, 'RUN_DEVICE_CLEAN');

    // Confere exposição nas rotas de leitura de dispositivos (batch-enrichment + diagnostics)
    const listRes = await reqJson<Array<Record<string, unknown>>>(
      baseUrl,
      'GET',
      '/api/v1/partner/devices',
      { token: alphaToken },
    );
    assert.equal(listRes.status, 200);
    const alphaDev = listRes.json.data!.find((d) => d.id === alphaDeviceId)!;
    assert.equal(alphaDev.accessibility_enabled, false);
    assert.equal(alphaDev.usage_stats_enabled, true);
    assert.equal(alphaDev.quarantine_enabled, true);
    assert.deepEqual(alphaDev.quarantined_packages, ['com.adware.box']);
    assert.equal(alphaDev.quarantine_blocks_count, 7);
    assert.equal(alphaDev.dns_shield_enabled, false);
    assert.ok(Array.isArray(alphaDev.storage_top_apps) && (alphaDev.storage_top_apps as unknown[]).length === 2);

    // Teste unitário direto de analyzer.ts: TV Box 5.1.0 saudável com Device Owner não gera falsos positivos
    const cleanAnalysis = analyzeDeviceDiagnostics({
      device: {
        id: 'dev-clean-v5',
        launcher_version: '5.1.0',
        tv_app_package: 'com.alpha.unitv5',
        online_status: 'ONLINE',
        direct_ok: true,
        launcher_locked: false,
        last_seen_at: new Date().toISOString(),
        accessibility_enabled: false,
        dns_shield_enabled: true,
        quarantine_blocks_count: 0,
      },
      capabilities: { is_device_owner: true },
      license: { status: 'ACTIVE' },
    });
    assert.equal(cleanAnalysis.overall_status, 'OK');
    assert.equal(cleanAnalysis.issues.length, 0);
  });

  it('4) PATCH /devices/:id/shield (Partner/Master + cross-tenant 404 + anti-brick 422), Espelhos Master Applications e VPN DNS Shield (10.90.1.1 / null / null)', async () => {
    // 4a) Cross-tenant em PATCH /partner/devices/:id/shield -> 404 + CROSS_TENANT_ACCESS_ATTEMPT
    const crossShield = await reqJson(baseUrl, 'PATCH', `/api/v1/partner/devices/${alphaDeviceId}/shield`, {
      token: betaToken,
      body: { dns_shield_enabled: true },
    });
    assert.equal(crossShield.status, 404);

    // 4b) Anti-brick em PATCH /partner/devices/:id/shield -> 422
    const antiBrickShield = await reqJson(baseUrl, 'PATCH', `/api/v1/partner/devices/${alphaDeviceId}/shield`, {
      token: alphaToken,
      body: { quarantine_enabled: true, quarantined_packages: ['com.android.settings'] },
    });
    assert.equal(antiBrickShield.status, 422);
    assert.equal(antiBrickShield.json.error?.code, 'ANTI_BRICK_PACKAGE_FORBIDDEN');

    // 4c) PATCH /partner/devices/:id/shield válido persiste e enfileira SET_DNS_SHIELD + QUARANTINE_APPS
    const shieldOk = await reqJson<{
      dns_shield_enabled: boolean;
      quarantine_enabled: boolean;
      quarantined_packages: string[];
      issued_commands: Array<{ command_type: string }>;
    }>(baseUrl, 'PATCH', `/api/v1/partner/devices/${alphaDeviceId}/shield`, {
      token: alphaToken,
      body: {
        dns_shield_enabled: true,
        quarantine_enabled: true,
        quarantined_packages: ['com.bad.spam'],
        sync_now: true,
      },
    });
    assert.equal(shieldOk.status, 200);
    assert.equal(shieldOk.json.data!.dns_shield_enabled, true);
    assert.equal(shieldOk.json.data!.quarantine_enabled, true);
    assert.deepEqual(shieldOk.json.data!.quarantined_packages, ['com.bad.spam']);
    assert.deepEqual(
      shieldOk.json.data!.issued_commands.map((c) => c.command_type),
      ['SET_DNS_SHIELD', 'QUARANTINE_APPS'],
    );

    // 4d) PATCH /master/devices/:id/shield funciona com auditoria
    const masterShield = await reqJson<{ dns_shield_enabled: boolean }>(
      baseUrl,
      'PATCH',
      `/api/v1/master/devices/${alphaDeviceId}/shield`,
      {
        token: masterToken,
        body: { dns_shield_enabled: true, sync_now: false },
      },
    );
    assert.equal(masterShield.status, 200);
    assert.equal(masterShield.json.data!.dns_shield_enabled, true);

    // 4e) VPN session/start com app.config.dnsShieldEnabled === false mantém DNS padrão (1.1.1.1 / 9.9.9.9 / IPv6)
    const vpnStd = await reqJson<{
      session_id: string;
      peer: { dns_v4: string; dns_v4_secondary: string | null; dns_v6: string | null; dns_shield_active: boolean };
    }>(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
      token: alphaDeviceToken,
      body: { package_name: 'com.alpha.unitv5', trigger_reason: 'ROUTE_FAILURE_SUSPECTED' },
    });
    assert.equal(vpnStd.status, 201);
    assert.equal(vpnStd.json.data!.peer.dns_v4, '1.1.1.1');
    assert.equal(vpnStd.json.data!.peer.dns_v4_secondary, '9.9.9.9');
    assert.equal(vpnStd.json.data!.peer.dns_v6, '2606:4700:4700::1111');
    assert.equal(vpnStd.json.data!.peer.dns_shield_active, false);

    // Encerra sessão anterior e ativa flag de infraestrutura DNS Shield no servidor
    await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
      token: alphaDeviceToken,
      body: { session_id: vpnStd.json.data!.session_id },
    });

    app.config.dnsShieldEnabled = true;
    try {
      const vpnShield = await reqJson<{
        session_id: string;
        peer: { dns_v4: string; dns_v4_secondary: string | null; dns_v6: string | null; dns_shield_active: boolean };
      }>(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
        token: alphaDeviceToken,
        body: { package_name: 'com.alpha.unitv5', trigger_reason: 'ROUTE_FAILURE_SUSPECTED' },
      });
      assert.equal(vpnShield.status, 201);
      assert.equal(vpnShield.json.data!.peer.dns_v4, '10.90.1.1');
      assert.equal(vpnShield.json.data!.peer.dns_v4_secondary, null);
      assert.equal(vpnShield.json.data!.peer.dns_v6, null);
      assert.equal(vpnShield.json.data!.peer.dns_shield_active, true);

      await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
        token: alphaDeviceToken,
        body: { session_id: vpnShield.json.data!.session_id },
      });
    } finally {
      app.config.dnsShieldEnabled = false;
    }

    // 4f) Espelhos Master: PATCH /api/v1/master/applications/:id + POST /api/v1/master/applications/test-endpoint
    const masterPatchApp = await reqJson<{
      diagnostic_endpoints: string[];
      synced_policies_count: number;
    }>(baseUrl, 'PATCH', `/api/v1/master/applications/${alphaAppId}`, {
      token: masterToken,
      body: {
        name: 'UniTV Alpha v5 Master',
        diagnostic_endpoints: ['https://tv1.alpha-test.example/live', 'https://tv2.alpha-test.example/live'],
      },
    });
    assert.equal(masterPatchApp.status, 200);
    assert.equal(masterPatchApp.json.data!.diagnostic_endpoints.length, 2);

    // SSRF bloqueado no espelho Master test-endpoint (IP privado rejeitado 422/400)
    const masterTestEp = await reqJson(baseUrl, 'POST', '/api/v1/master/applications/test-endpoint', {
      token: masterToken,
      body: { endpoint: 'http://127.0.0.1:3333/api/v1/health' },
    });
    assert.ok(masterTestEp.status === 400 || masterTestEp.status === 422);
  });

  it('5) Acesso Remoto Visual completo: RAM-only JPEG magic bytes, teto 512 KB, inputs + after_seq, sigilo INPUT_TEXT, cross-tenant 404, 410 Gone, TTL sweeper e delete seguro', async () => {
    // 5a) Partner Alpha inicia sessão (browser NUNCA recebe session_token)
    const startRes = await reqJson<{
      id: string;
      session_id: string;
      status: string;
      mode: string;
      control_capable: boolean;
      command_id: string;
      session_token?: string;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/remote-assist`, {
      token: alphaToken,
      body: { mode: 'VIEW_AND_CONTROL', ttl_seconds: 600 },
    });
    assert.equal(startRes.status, 201);
    const sessionId = startRes.json.data!.session_id;
    assert.equal(startRes.json.data!.status, 'PENDING_CONSENT');
    assert.equal(startRes.json.data!.mode, 'VIEW_AND_CONTROL');
    assert.equal(startRes.json.data!.control_capable, false);
    assert.equal(startRes.json.data!.session_token, undefined, 'session_token NUNCA deve ser exposto ao browser');

    // 5b) TV Box recebe comando #22 START_REMOTE_ASSIST no heartbeat com max_width=854, max_height=480, max_fps=3, jpeg_quality=58
    const hbRes = await reqJson<{
      pending_commands: Array<{
        command_type: string;
        payload: {
          session_id: string;
          session_token: string;
          max_width: number;
          max_height: number;
          max_fps: number;
          jpeg_quality: number;
        };
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK' },
    });
    assert.equal(hbRes.status, 200);
    const startCmd = hbRes.json.data!.pending_commands.find(
      (c) => c.command_type === 'START_REMOTE_ASSIST' && c.payload.session_id === sessionId,
    );
    assert.ok(startCmd, 'Heartbeat deve entregar START_REMOTE_ASSIST');
    assert.equal(startCmd!.payload.max_width, 854);
    assert.equal(startCmd!.payload.max_height, 480);
    assert.equal(startCmd!.payload.max_fps, 3);
    assert.equal(startCmd!.payload.jpeg_quality, 58);
    const assistToken = startCmd!.payload.session_token;
    assert.ok(typeof assistToken === 'string' && assistToken.length >= 32);

    // 5c) Cross-tenant (Beta tentando acessar sessão do Alpha) -> SEMPRE 404 + CROSS_TENANT_ACCESS_ATTEMPT
    const crossStatus = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}`,
      { token: betaToken },
    );
    assert.equal(crossStatus.status, 404);
    const crossFrame = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame`,
      { headers: { Authorization: `Bearer ${betaToken}` } },
    );
    assert.equal(crossFrame.status, 404);
    const crossStop = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/stop`,
      { token: betaToken },
    );
    assert.equal(crossStop.status, 404);

    const crossEvents = await app.db.query<{ event_type: string }>(
      `SELECT event_type FROM security_events WHERE tenant_id = ? AND event_type = 'CROSS_TENANT_ACCESS_ATTEMPT'`,
      [betaTenantId],
    );
    assert.ok(crossEvents.length >= 1, 'Acesso cross-tenant deve registrar CROSS_TENANT_ACCESS_ATTEMPT');

    // 5d) TV Box com X-Assist-Token inválido -> 401 REMOTE_ASSIST_INVALID_TOKEN
    const badConsent = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/device/remote-assist/${sessionId}/consent`,
      {
        token: alphaDeviceToken,
        headers: { 'X-Assist-Token': 'token_invalido_123' },
        body: { decision: 'ACCEPTED', control_capable: true },
      },
    );
    assert.equal(badConsent.status, 401);
    assert.equal(badConsent.json.error?.code, 'REMOTE_ASSIST_INVALID_TOKEN');

    // 5e) TV Box aceita consentimento com control_capable=true
    const okConsent = await reqJson<{ status: string; recommended_fps: number; max_frame_bytes: number }>(
      baseUrl,
      'POST',
      `/api/v1/device/remote-assist/${sessionId}/consent`,
      {
        token: alphaDeviceToken,
        headers: { 'X-Assist-Token': assistToken },
        body: { decision: 'ACCEPTED', control_capable: true, screen_width: 1280, screen_height: 720 },
      },
    );
    assert.equal(okConsent.status, 200);
    assert.equal(okConsent.json.data!.status, 'ACTIVE');
    assert.equal(okConsent.json.data!.recommended_fps, 2);
    assert.equal(okConsent.json.data!.max_frame_bytes, REMOTE_ASSIST_MAX_FRAME_BYTES);

    // 5f) GET /frame antes do primeiro frame -> 204 No Content com X-Session-Status
    const noFrame = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame`,
      { headers: { Authorization: `Bearer ${alphaToken}` } },
    );
    assert.equal(noFrame.status, 204);
    assert.equal(noFrame.headers.get('x-session-status'), 'ACTIVE');
    assert.ok(
      (noFrame.headers.get('access-control-expose-headers') ?? '').includes('X-Frame-Seq'),
      'CORS deve expor headers de frame',
    );
    assert.ok(
      (noFrame.headers.get('access-control-allow-headers') ?? '').includes('X-Assist-Token'),
      'CORS deve permitir X-Assist-Token',
    );

    // 5g) Upload de frame com magic bytes inválidos -> 400 INVALID_JPEG_FRAME
    const invalidJpegResp = await fetch(
      `${baseUrl}/api/v1/device/remote-assist/${sessionId}/frame`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alphaDeviceToken}`,
          'X-Assist-Token': assistToken,
          'Content-Type': 'image/jpeg',
        },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), // PNG header
      },
    );
    assert.equal(invalidJpegResp.status, 400);
    const invalidJpegJson = (await invalidJpegResp.json()) as ApiEnvelope;
    assert.equal(invalidJpegJson.error?.code, 'INVALID_JPEG_FRAME');

    // 5h) Upload de frame > 512 KB -> 413 FRAME_TOO_LARGE
    const hugeJpeg = makeFakeJpeg(REMOTE_ASSIST_MAX_FRAME_BYTES + 1024);
    const hugeResp = await fetch(
      `${baseUrl}/api/v1/device/remote-assist/${sessionId}/frame`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alphaDeviceToken}`,
          'X-Assist-Token': assistToken,
          'Content-Type': 'image/jpeg',
        },
        body: new Uint8Array(hugeJpeg),
      },
    );
    assert.equal(hugeResp.status, 413);
    const hugeJson = (await hugeResp.json()) as ApiEnvelope;
    assert.equal(hugeJson.error?.code, 'FRAME_TOO_LARGE');

    // 5i) Upload de JPEG válido (FF D8 FF) -> 200 OK em RAM, ZERO arquivo no disco!
    const validJpeg = makeFakeJpeg(2048);
    const frameUpload = await fetch(
      `${baseUrl}/api/v1/device/remote-assist/${sessionId}/frame`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alphaDeviceToken}`,
          'X-Assist-Token': assistToken,
          'Content-Type': 'image/jpeg',
          'X-Frame-Width': '854',
          'X-Frame-Height': '480',
        },
        body: new Uint8Array(validJpeg),
      },
    );
    assert.equal(frameUpload.status, 200);
    const frameUploadJson = (await frameUpload.json()) as ApiEnvelope<{ seq: number; ok: boolean }>;
    assert.equal(frameUploadJson.data!.ok, true);
    assert.equal(frameUploadJson.data!.seq, 1);

    // Garante ZERO arquivos gravados em disco no storageDir (apenas diretórios vazios do PrivateFileStorage)
    const countFilesInDir = (dir: string): number => {
      if (!fs.existsSync(dir)) return 0;
      let count = 0;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          count += countFilesInDir(path.join(dir, entry.name));
        } else {
          count += 1;
        }
      }
      return count;
    };
    assert.equal(
      countFilesInDir(app.config.storageDir),
      0,
      'Nenhum frame JPEG pode ser salvo em disco',
    );

    // 5j) Operador busca o frame JPEG + ETag + 304 via If-None-Match e ?after_seq
    const getFrame = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame`,
      { headers: { Authorization: `Bearer ${alphaToken}` } },
    );
    assert.equal(getFrame.status, 200);
    assert.equal(getFrame.headers.get('content-type'), 'image/jpeg');
    assert.equal(getFrame.headers.get('etag'), '"f-1"');
    assert.equal(getFrame.headers.get('x-frame-seq'), '1');
    assert.equal(getFrame.headers.get('x-frame-width'), '854');
    assert.equal(getFrame.headers.get('x-frame-height'), '480');
    const receivedBytes = Buffer.from(await getFrame.arrayBuffer());
    assert.equal(Buffer.compare(receivedBytes, validJpeg), 0);

    const notModEtag = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame`,
      { headers: { Authorization: `Bearer ${alphaToken}`, 'If-None-Match': '"f-1"' } },
    );
    assert.equal(notModEtag.status, 304);

    const notModAfterSeq = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame?after_seq=1`,
      { headers: { Authorization: `Bearer ${alphaToken}` } },
    );
    assert.equal(notModAfterSeq.status, 304);

    // 5k) Inputs KEY, TAP e INPUT_TEXT (JAMAIS logar segredo) + drenagem FIFO com ?after_seq=1
    const in1 = await reqJson<{ queued: boolean; seq: number }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/input`,
      { token: alphaToken, body: { type: 'KEY', key: 'DPAD_DOWN' } },
    );
    assert.equal(in1.status, 202);
    assert.equal(in1.json.data!.seq, 1);

    const in2 = await reqJson<{ queued: boolean; seq: number }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/input`,
      { token: alphaToken, body: { type: 'TAP', x: 0.5, y: 0.4, duration_ms: 80 } },
    );
    assert.equal(in2.status, 202);
    assert.equal(in2.json.data!.seq, 2);

    const secretInputText = 'SenhaUltraSecretaDoCliente_v500_NAO_LOGAR!';
    const in3 = await reqJson<{ queued: boolean; seq: number }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/input`,
      { token: alphaToken, body: { type: 'INPUT_TEXT', text: secretInputText, submit: true } },
    );
    assert.equal(in3.status, 202);
    assert.equal(in3.json.data!.seq, 3);

    // Drena com ?after_seq=1 -> filtra seq <= 1 e entrega apenas seq 2 e 3 em ordem FIFO
    const drained = await reqJson<{
      status: string;
      inputs: Array<{ seq: number; type: string; text?: string; submit?: boolean }>;
    }>(
      baseUrl,
      'GET',
      `/api/v1/device/remote-assist/${sessionId}/inputs?wait_ms=100&after_seq=1`,
      {
        token: alphaDeviceToken,
        headers: { 'X-Assist-Token': assistToken },
      },
    );
    assert.equal(drained.status, 200);
    assert.equal(drained.json.data!.inputs.length, 2);
    assert.equal(drained.json.data!.inputs[0]!.seq, 2);
    assert.equal(drained.json.data!.inputs[0]!.type, 'TAP');
    assert.equal(drained.json.data!.inputs[1]!.seq, 3);
    assert.equal(drained.json.data!.inputs[1]!.type, 'INPUT_TEXT');
    assert.equal(drained.json.data!.inputs[1]!.text, secretInputText);
    assert.equal(drained.json.data!.inputs[1]!.submit, true);

    // Garante que o segredo de INPUT_TEXT NUNCA foi gravado em audit_logs nem security_events
    const leakedAudit = await app.db.query<Record<string, unknown>>(
      `SELECT id FROM audit_logs WHERE after_json LIKE ? OR justification LIKE ?`,
      [`%${secretInputText}%`, `%${secretInputText}%`],
    );
    const leakedSec = await app.db.query<Record<string, unknown>>(
      `SELECT id FROM security_events WHERE details_json LIKE ?`,
      [`%${secretInputText}%`],
    );
    assert.equal(leakedAudit.length, 0, 'INPUT_TEXT jamais pode aparecer em audit_logs');
    assert.equal(leakedSec.length, 0, 'INPUT_TEXT jamais pode aparecer em security_events');

    // 5l) Encerramento via POST /stop limpa RAM e faz /frame e /inputs retornarem 410 Gone
    const stopRes = await reqJson<{ status: string; end_reason: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/stop`,
      { token: alphaToken },
    );
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.json.data!.status, 'ENDED');
    assert.equal(stopRes.json.data!.end_reason, 'OPERATOR_STOPPED');

    const frameAfterStop = await fetch(
      `${baseUrl}/api/v1/device/remote-assist/${sessionId}/frame`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alphaDeviceToken}`,
          'X-Assist-Token': assistToken,
          'Content-Type': 'image/jpeg',
        },
        body: new Uint8Array(validJpeg),
      },
    );
    assert.equal(frameAfterStop.status, 410);

    const inputsAfterStop = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/device/remote-assist/${sessionId}/inputs?wait_ms=10`,
      {
        token: alphaDeviceToken,
        headers: { 'X-Assist-Token': assistToken },
      },
    );
    assert.equal(inputsAfterStop.status, 410);
    assert.equal(inputsAfterStop.json.error?.code, 'SESSION_ENDED');

    // 5m) Sessão VIEW_ONLY rejeita POST /input com 409 REMOTE_ASSIST_CONTROL_UNAVAILABLE + sweeper TTL expira corretamente
    const viewOnlyStart = await reqJson<{ session_id: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${betaDeviceId}/remote-assist`,
      { token: betaToken, body: { mode: 'VIEW_ONLY', ttl_seconds: 120 } },
    );
    assert.equal(viewOnlyStart.status, 201);
    const betaSessionId = viewOnlyStart.json.data!.session_id;

    const betaHb = await reqJson<{
      pending_commands: Array<{ command_type: string; payload: { session_id: string; session_token: string } }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: betaDeviceToken,
      body: { state: 'DIRECT_OK' },
    });
    const betaAssistToken = betaHb.json.data!.pending_commands.find(
      (c) => c.command_type === 'START_REMOTE_ASSIST' && c.payload.session_id === betaSessionId,
    )!.payload.session_token;

    await reqJson(baseUrl, 'POST', `/api/v1/device/remote-assist/${betaSessionId}/consent`, {
      token: betaDeviceToken,
      headers: { 'X-Assist-Token': betaAssistToken },
      body: { decision: 'ACCEPTED', control_capable: true },
    });

    const deniedInput = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${betaDeviceId}/remote-assist/${betaSessionId}/input`,
      { token: betaToken, body: { type: 'KEY', key: 'HOME' } },
    );
    assert.equal(deniedInput.status, 409);
    assert.equal(deniedInput.json.error?.code, 'REMOTE_ASSIST_CONTROL_UNAVAILABLE');

    // Simula passagem do tempo além do TTL (> 120s) no sweeper
    const swept = await sweepExpiredRemoteAssistSessions(
      {
        db: app.db,
        config: app.config,
        policy: {} as never,
        storage: {} as never,
        rateLimiter: {} as never,
        httpMetrics: new Map(),
        remoteAssistHub: {
          getRuntimeMeta: () => null,
          closeSession: () => undefined,
        } as never,
      },
      Date.now() + 200_000,
    );
    assert.ok(swept >= 1, 'Sweeper deve expirar sessão vencida por TTL');

    const betaStatusAfterSweep = await reqJson<{ status: string; end_reason: string }>(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${betaDeviceId}/remote-assist/${betaSessionId}`,
      { token: betaToken },
    );
    assert.equal(betaStatusAfterSweep.status, 200);
    assert.equal(betaStatusAfterSweep.json.data!.status, 'EXPIRED');

    // 5n) Remoção segura de dispositivo Beta com remote_assist_sessions vinculadas não falha por FK!
    const delBeta = await reqJson<{ deleted: boolean }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/devices/${betaDeviceId}`,
      { token: betaToken },
    );
    assert.equal(delBeta.status, 200);
    assert.equal(delBeta.json.data!.deleted, true);
  });

  it('6) Provisionamento QR Code Android Enterprise (Partner & Master): checksum oficial, activation_code, cross-tenant 404 e bloqueio de senha Wi-Fi no servidor', async () => {
    const EXPECTED_CHECKSUM = '-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc';

    const qrRes = await reqJson<{
      apk_version: string;
      apk_download_url: string;
      component_name: string;
      cert_sha256_hex: string;
      signature_checksum_b64url: string;
      qr_payload: Record<string, unknown>;
    }>(baseUrl, 'GET', `/api/v1/partner/provisioning-qr?customer_id=${alphaCustomerId}`, {
      token: alphaToken,
    });
    assert.equal(qrRes.status, 200);
    const qr = qrRes.json.data!;
    assert.equal(qr.apk_version, '5.1.0');
    assert.equal(qr.component_name, 'com.newlauncher.tv/.NewLauncherDeviceAdminReceiver');
    assert.equal(qr.signature_checksum_b64url, EXPECTED_CHECKSUM);
    assert.equal(
      qr.qr_payload['android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM'],
      EXPECTED_CHECKSUM,
    );
    assert.equal(qr.qr_payload['android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED'], true);
    assert.equal(qr.qr_payload['android.app.extra.PROVISIONING_SKIP_ENCRYPTION'], true);
    const extras = qr.qr_payload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'] as Record<
      string,
      string
    >;
    assert.equal(extras.server_url, baseUrl);
    assert.equal(extras.tenant_slug, 'alpha-tv');
    assert.match(extras.activation_code ?? '', /^\d{6}$/);

    // Master QR com tenant_id
    const masterQr = await reqJson<{
      signature_checksum_b64url: string;
      qr_payload: Record<string, unknown>;
    }>(baseUrl, 'GET', `/api/v1/master/provisioning-qr?tenant_id=${alphaTenantId}`, {
      token: masterToken,
    });
    assert.equal(masterQr.status, 200);
    assert.equal(masterQr.json.data!.signature_checksum_b64url, EXPECTED_CHECKSUM);

    // Cross-tenant em customer_id -> 404 + CROSS_TENANT_ACCESS_ATTEMPT
    const crossQr = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/provisioning-qr?customer_id=${betaCustomerId}`,
      { token: alphaToken },
    );
    assert.equal(crossQr.status, 404);

    // Bloqueio P0: NUNCA aceitar senha de Wi-Fi no servidor!
    const wifiForbidden = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/provisioning-qr?wifi_password=MinhaSenhaSecretaWifi123`,
      { token: alphaToken },
    );
    assert.equal(wifiForbidden.status, 400);
    assert.equal(wifiForbidden.json.error?.code, 'WIFI_CREDENTIALS_FORBIDDEN_ON_SERVER');
  });

  it('7) Validação estática P0 da infra DNS Shield (dnsmasq:5353 + blocklist + newlauncher-wg.nft sem flush ruleset)', async () => {
    const dnsDir = path.join(repoRoot, 'infra', 'hostinger-coexist', 'dns-shield');
    const dnsmasqConf = fs.readFileSync(path.join(dnsDir, 'dnsmasq.conf'), 'utf8');
    const blocklist = fs.readFileSync(path.join(dnsDir, 'blocklist-tvbox.conf'), 'utf8');
    const nft = fs.readFileSync(
      path.join(repoRoot, 'infra', 'hostinger-coexist', 'newlauncher-wg.nft'),
      'utf8',
    );

    const activeBlockRules = blocklist
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'))
      .join('\n');

    assert.ok(dnsmasqConf.includes('port=5353'), 'dns-shield nunca deve disputar porta 53 do host');
    assert.ok(dnsmasqConf.includes('10.90.1.1'), 'dns-shield deve escutar na interface wg1 10.90.1.1');
    assert.ok(activeBlockRules.includes('address=/adups.com/0.0.0.0'), 'blocklist deve bloquear droppers FOTA conhecidos');
    assert.ok(activeBlockRules.includes('address=/honeygain.com/0.0.0.0'), 'blocklist deve bloquear proxywares conhecidos');
    assert.equal(activeBlockRules.includes('nossacidade.site'), false, 'zero falso positivo em nossacidade.site');
    assert.equal(activeBlockRules.includes('youtube.com'), false, 'zero falso positivo em youtube.com');
    assert.equal(/flush\s+ruleset/i.test(nft), false, 'P0: JAMAIS usar flush ruleset em newlauncher-wg.nft');
    assert.ok(nft.includes('table inet newlauncher_wg'));
    assert.ok(nft.includes('redirect to :5353'));
  });
});
