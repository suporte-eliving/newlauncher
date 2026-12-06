import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { PREDEFINED_REMOTE_COMMANDS } from '../src/config/security-policy.js';
import {
  analyzeDeviceDiagnostics,
  LATEST_FIREVPN_VERSION,
  LATEST_FIREVPN_VERSION_CODE,
  LATEST_LAUNCHER_VERSION,
  LATEST_LAUNCHER_VERSION_CODE,
} from '../src/modules/diagnostics/analyzer.js';
import { generateTotpCode } from '../src/shared/crypto.js';
import { isReservedTenantSlug, RESERVED_TENANT_SLUGS } from '../src/shared/slug.js';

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
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T>; rawText: string; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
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

describe('NewLauncher Fire VPN v1.0.0 — Backend, Contratos, Ativação, Isolamento VPN P0 e Retrocompatibilidade', () => {
  let app: NewLauncherAppInstance;
  let baseUrl = '';
  let tmpDir = '';

  let masterToken = '';
  let alphaToken = '';
  let betaToken = '';
  let alphaCustomerId = '';
  let alphaQuickCode = '';
  let betaCustomerId = '';
  let betaQuickCode = '';

  let fireStickDeviceId = '';
  let fireStickDeviceToken = '';
  let fireStickLicenseId = '';
  let tvBoxDeviceId = '';

  const ENV_LAUNCHER_CODE = '112233';
  const ENV_FIREVPN_CODE = '445566';
  const CUSTOM_FIREVPN_R2_URL =
    'https://media.nossacidade.site/releases/newlauncher-firevpn-v1.0.0-release.apk';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-firevpn-v1-'));
    app = await createNewLauncherApp({
      databaseUrl: `sqlite:${path.join(tmpDir, 'firevpn-v1.sqlite')}`,
      storageDir: path.join(tmpDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
      dnsShieldEnabled: true,
      downloaderShortCode: ENV_LAUNCHER_CODE,
      fireVpnDownloaderCode: ENV_FIREVPN_CODE,
      fireVpnApkDownloadUrl: CUSTOM_FIREVPN_R2_URL,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    // 1. Login Master (com MFA TOTP)
    const masterLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(masterLogin.status, 200);
    masterToken = masterLogin.json.data!.access_token;

    // 2. Login Partner Alpha & Beta
    const alphaLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(alphaLogin.status, 200);
    alphaToken = alphaLogin.json.data!.access_token;

    const betaLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;

    // 3. Garante um aplicativo COMMERCIAL_TV elegível à VPN cadastrado para Alpha (cenário real de revenda)
    const tvAppRes = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: alphaToken,
        body: {
          name: 'UniTV Fire Oficial',
          package_name: 'com.global.unitviptv',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
        },
      },
    );
    assert.ok(
      tvAppRes.status === 201 || tvAppRes.status === 409,
      `Cadastro do app COMMERCIAL_TV deve retornar 201 ou 409 (recebeu ${tvAppRes.status})`,
    );

    // 4. Cria cliente Alpha e cliente Beta (com quick_install_code 6 dígitos)
    const custAlpha = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: alphaToken,
        body: { name: 'Carlos Fire Stick Alpha', phone: '11988887777', monthly_price_brl: 35 },
      },
    );
    assert.equal(custAlpha.status, 201);
    alphaCustomerId = custAlpha.json.data!.id;
    alphaQuickCode = custAlpha.json.data!.quick_install_code;
    assert.match(alphaQuickCode, /^\d{6}$/);

    const custBeta = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: betaToken,
        body: { name: 'Fernanda Fire Stick Beta', phone: '11977776666', monthly_price_brl: 40 },
      },
    );
    assert.equal(custBeta.status, 201);
    betaCustomerId = custBeta.json.data!.id;
    betaQuickCode = custBeta.json.data!.quick_install_code;

    // 4. Provisiona 1 TV Box tradicional (para testes de contraste / retrocompatibilidade)
    const tokTvBox = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: alphaCustomerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokTvBox.status, 201);

    const enrollTvBox = await reqJson<{ device_id: string; device_type: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokTvBox.json.data!.enrollment_token,
          device_public_key: 'ed25519_tvbox_legacy_0000000000000001',
          wg_public_key: 'wg_pub_tvbox_legacy_0000000000000000001',
          alias: 'TV Box Sala Tradicional',
          hardware: { model: 'MXQ Pro', manufacturer: 'Generic', launcher_version: '4.3.0' },
        },
      },
    );
    assert.equal(enrollTvBox.status, 201);
    assert.equal(enrollTvBox.json.data!.device_type, 'TV_BOX_LAUNCHER');
    tvBoxDeviceId = enrollTvBox.json.data!.device_id;
  });

  after(async () => {
    await app.close();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1) Saúde, Migration 011, 39 tabelas exatas, 127 apps protegidos, 27 comandos e slugs reservados', async () => {
    // 1a) Health mantém exatamente 39 tabelas e 127 apps protegidos
    const health = await reqJson<{
      status: string;
      version: string;
      tables_count: number;
      protected_apps_count: number;
    }>(baseUrl, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data!.tables_count, 39, 'ZERO novas tabelas: manter exatamente 39');
    assert.equal(health.json.data!.protected_apps_count, 127);

    // 1b) Catálogo de comandos e versões constantes intactos
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.equal(LATEST_LAUNCHER_VERSION, '5.1.0');
    assert.equal(LATEST_LAUNCHER_VERSION_CODE, 50100);
    assert.equal(LATEST_FIREVPN_VERSION, '1.0.0');
    assert.equal(LATEST_FIREVPN_VERSION_CODE, 10000);

    // 1c) Migration 011 PG16 idempotente e sem CREATE TABLE
    const mig011Path = path.resolve(app.config.migrationsDir, '011_firevpn_device_type.sql');
    assert.equal(fs.existsSync(mig011Path), true, 'Migration 011 deve existir');
    const mig011Sql = fs.readFileSync(mig011Path, 'utf8');
    assert.equal(/CREATE\s+TABLE/i.test(mig011Sql), false, 'Migration 011 NÃO pode criar tabela nova');
    assert.ok(mig011Sql.includes('device_type'));
    assert.ok(mig011Sql.includes('vpn_operation_mode'));
    assert.ok(mig011Sql.includes('chk_devices_device_type'));
    assert.ok(mig011Sql.includes('chk_devices_vpn_operation_mode'));
    assert.ok(mig011Sql.includes('idx_devices_tenant_device_type'));
    assert.ok(mig011Sql.includes('firevpn_downloader_code'));

    // 1d) Slugs reservados protegendo /firevpn, /firevpn-apk e /pix-apk
    for (const slug of ['firevpn', 'firevpn-apk', 'pix-apk']) {
      assert.equal(RESERVED_TENANT_SLUGS.has(slug), true, `Slug '${slug}' deve estar reservado`);
      assert.equal(isReservedTenantSlug(slug), true);
    }

    const availFireVpn = await reqJson<{ available: boolean; reason: string }>(
      baseUrl,
      'GET',
      '/api/v1/public/slug-availability/firevpn',
    );
    assert.equal(availFireVpn.status, 200);
    assert.equal(availFireVpn.json.data!.available, false);
    assert.equal(availFireVpn.json.data!.reason, 'RESERVED_SLUG');

    const availFireVpnApk = await reqJson<{ available: boolean; reason: string }>(
      baseUrl,
      'GET',
      '/api/v1/public/slug-availability/firevpn-apk',
    );
    assert.equal(availFireVpnApk.status, 200);
    assert.equal(availFireVpnApk.json.data!.available, false);
    assert.equal(availFireVpnApk.json.data!.reason, 'RESERVED_SLUG');
  });

  it('2) Ativação Fire VPN nos 3 endpoints (/enrollment/activate-code, /enrollment/enroll e /device/enroll) exige código válido (401/409)', async () => {
    // 2a) Sem código -> 401 INVALID_ENROLLMENT_TOKEN nos 3 endpoints
    for (const endpoint of [
      '/api/v1/enrollment/activate-code',
      '/api/v1/enrollment/enroll',
      '/api/v1/device/enroll',
    ]) {
      const noCodeRes = await reqJson(baseUrl, 'POST', endpoint, {
        body: {
          device_type: 'FIRESTICK_VPN_ONLY',
          wg_public_key: 'wg_pub_no_code_attempt_000000000000001',
          device_public_key: 'ed25519_no_code_attempt_00000000000001',
        },
      });
      assert.equal(noCodeRes.status, 401, `${endpoint} sem código deve retornar 401`);
      assert.equal(noCodeRes.json.error?.code, 'INVALID_ENROLLMENT_TOKEN');

      const badCodeRes = await reqJson(baseUrl, 'POST', endpoint, {
        body: {
          activation_code: '000000',
          device_type: 'FIRESTICK_VPN_ONLY',
          wg_public_key: 'wg_pub_bad_code_attempt_00000000000001',
          device_public_key: 'ed25519_bad_code_attempt_0000000000001',
        },
      });
      assert.equal(badCodeRes.status, 401, `${endpoint} com código inválido deve retornar 401`);
      assert.equal(badCodeRes.json.error?.code, 'INVALID_ENROLLMENT_TOKEN');
    }

    // 2b) Validação 400 para device_type ou vpn_operation_mode inválidos
    const badTypeRes = await reqJson(baseUrl, 'POST', '/api/v1/enrollment/activate-code', {
      body: {
        activation_code: alphaQuickCode,
        device_type: 'INVALID_TYPE',
        wg_public_key: 'wg_pub_invalid_type_000000000000000001',
      },
    });
    assert.equal(badTypeRes.status, 400);
    assert.equal(badTypeRes.json.error?.code, 'VALIDATION_ERROR');

    const badModeRes = await reqJson(baseUrl, 'POST', '/api/v1/enrollment/activate-code', {
      body: {
        activation_code: alphaQuickCode,
        device_type: 'FIRESTICK_VPN_ONLY',
        vpn_operation_mode: 'GLOBAL_VPN_24H',
        wg_public_key: 'wg_pub_invalid_mode_000000000000000001',
      },
    });
    assert.equal(badModeRes.status, 400);
    assert.equal(badModeRes.json.error?.code, 'VALIDATION_ERROR');

    // 2c) Ativação via /api/v1/enrollment/activate-code com código 6 dígitos SEM device_public_key (fallback determinístico)
    const activateRes = await reqJson<{
      device_id: string;
      device_token: string;
      device_type: string;
      vpn_operation_mode: string;
      fire_vpn_config: {
        device_type: string;
        vpn_operation_mode: string;
        auto_start_on_boot: boolean;
        protected_apps_excluded: boolean;
        firevpn_latest_version: string;
        firevpn_latest_version_code: number;
        firevpn_apk_url: string;
        firevpn_direct_apk_url: string;
      };
      license: { id: string; status: string };
    }>(baseUrl, 'POST', '/api/v1/enrollment/activate-code', {
      body: {
        activation_code: alphaQuickCode,
        device_type: 'FIRESTICK_VPN_ONLY',
        vpn_operation_mode: 'AUTO_ON_BLOCK',
        wg_public_key: 'wg_pub_firestick_alpha_0000000000000001',
        alias: 'Fire TV Stick 4K Sala',
        hardware: {
          manufacturer: 'Amazon',
          model: 'AFTMM (Fire TV Stick 4K)',
          android_version: '9',
          api_level: 28,
        },
      },
    });
    assert.equal(activateRes.status, 201);
    const actData = activateRes.json.data!;
    assert.equal(actData.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(actData.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(actData.license.status, 'ACTIVE');
    assert.equal(actData.fire_vpn_config.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(actData.fire_vpn_config.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(actData.fire_vpn_config.auto_start_on_boot, true);
    assert.equal(actData.fire_vpn_config.protected_apps_excluded, true);
    assert.equal(actData.fire_vpn_config.firevpn_latest_version, '1.0.0');
    assert.equal(actData.fire_vpn_config.firevpn_latest_version_code, 10000);
    assert.equal(actData.fire_vpn_config.firevpn_direct_apk_url, CUSTOM_FIREVPN_R2_URL);
    assert.ok(actData.fire_vpn_config.firevpn_apk_url.endsWith('/firevpn-apk'));

    fireStickDeviceId = actData.device_id;
    fireStickDeviceToken = actData.device_token;
    fireStickLicenseId = actData.license.id;

    // Confirma fallback de current_launcher e launcher_version no banco
    const persistedFireRow = await app.db.queryOne<{
      device_type: string;
      vpn_operation_mode: string;
      current_launcher: string;
      launcher_version: string;
    }>(
      'SELECT device_type, vpn_operation_mode, current_launcher, launcher_version FROM devices WHERE id = ?',
      [fireStickDeviceId],
    );
    assert.equal(persistedFireRow?.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(persistedFireRow?.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(persistedFireRow?.current_launcher, 'com.newlauncher.firevpn');
    assert.equal(persistedFireRow?.launcher_version, '1.0.0');

    // 2d) Ativação via alias /api/v1/enrollment/enroll com enrollment_token + bloqueio de reuso (409)
    const tokSingle = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: { customer_id: alphaCustomerId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokSingle.status, 201);

    const aliasEnrollRes = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      fire_vpn_config: { vpn_operation_mode: string };
    }>(baseUrl, 'POST', '/api/v1/enrollment/enroll', {
      body: {
        enrollment_token: tokSingle.json.data!.enrollment_token,
        device_type: 'FIRESTICK_VPN_ONLY',
        vpn_operation_mode: 'FIXED_24H',
        device_public_key: 'ed25519_firestick_alias_00000000000001',
        wg_public_key: 'wg_pub_firestick_alias_000000000000001',
        hardware: { app_version: '1.0.0' },
      },
    });
    assert.equal(aliasEnrollRes.status, 201);
    assert.equal(aliasEnrollRes.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(aliasEnrollRes.json.data!.vpn_operation_mode, 'FIXED_24H');
    assert.equal(aliasEnrollRes.json.data!.fire_vpn_config.vpn_operation_mode, 'FIXED_24H');

    // Reuso do mesmo token -> 409 ENROLLMENT_TOKEN_USED
    const reuseRes = await reqJson(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokSingle.json.data!.enrollment_token,
        device_type: 'FIRESTICK_VPN_ONLY',
        device_public_key: 'ed25519_firestick_reuse_00000000000001',
        wg_public_key: 'wg_pub_firestick_reuse_000000000000001',
      },
    });
    assert.equal(reuseRes.status, 409);
    assert.equal(reuseRes.json.error?.code, 'ENROLLMENT_TOKEN_USED');

    // 2e) Ativação via rota canônica /api/v1/device/enroll com device_type = FIRESTICK_VPN_ONLY
    const canonicalFireRes = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      fire_vpn_config: { device_type: string };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: betaQuickCode,
        device_type: 'FIRESTICK_VPN_ONLY',
        vpn_operation_mode: 'AUTO_ON_BLOCK',
        device_public_key: 'ed25519_firestick_beta_000000000000001',
        wg_public_key: 'wg_pub_firestick_beta_0000000000000001',
      },
    });
    assert.equal(canonicalFireRes.status, 201);
    assert.equal(canonicalFireRes.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(canonicalFireRes.json.data!.fire_vpn_config.device_type, 'FIRESTICK_VPN_ONLY');
  });

  it('3) GET /device/config retorna fire_vpn_config completo e POST /device/heartbeat atualiza vpn_operation_mode sem sobrescrever device_type', async () => {
    const cfgRes = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      fire_vpn_config: {
        device_type: string;
        vpn_operation_mode: string;
        auto_start_on_boot: boolean;
        protected_apps_excluded: boolean;
        firevpn_latest_version: string;
        firevpn_latest_version_code: number;
        firevpn_apk_url: string;
        firevpn_direct_apk_url: string;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: fireStickDeviceToken });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(cfgRes.json.data!.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.deepEqual(cfgRes.json.data!.fire_vpn_config, {
      device_type: 'FIRESTICK_VPN_ONLY',
      vpn_operation_mode: 'AUTO_ON_BLOCK',
      auto_start_on_boot: true,
      protected_apps_excluded: true,
      firevpn_latest_version: '1.0.0',
      firevpn_latest_version_code: 10000,
      firevpn_apk_url: `${baseUrl}/firevpn-apk`,
      firevpn_direct_apk_url: CUSTOM_FIREVPN_R2_URL,
    });

    // Heartbeat com modo inválido -> 400 VALIDATION_ERROR
    const badHb = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: fireStickDeviceToken,
      body: { state: 'DIRECT_OK', vpn_operation_mode: 'INVALID_MODE' },
    });
    assert.equal(badHb.status, 400);
    assert.equal(badHb.json.error?.code, 'VALIDATION_ERROR');

    // Heartbeat mudando para FIXED_24H e tentando enviar device_type TV_BOX_LAUNCHER -> device_type NUNCA muda!
    const hbUpdate = await reqJson<{
      ack: boolean;
      device_type: string;
      vpn_operation_mode: string;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: fireStickDeviceToken,
      body: {
        state: 'VPN_ACTIVE',
        vpn_active: true,
        vpn_operation_mode: 'FIXED_24H',
        device_type: 'TV_BOX_LAUNCHER',
        is_default_home: false,
        accessibility_enabled: false,
      },
    });
    assert.equal(hbUpdate.status, 200);
    assert.equal(hbUpdate.json.data!.ack, true);
    assert.equal(hbUpdate.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(hbUpdate.json.data!.vpn_operation_mode, 'FIXED_24H');

    // Heartbeat sem vpn_operation_mode preserva FIXED_24H
    const hbPreserve = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: fireStickDeviceToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hbPreserve.status, 200);
    assert.equal(hbPreserve.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(hbPreserve.json.data!.vpn_operation_mode, 'FIXED_24H');
  });

  it('4) POST /device/vpn/session/start retorna vpn_operation_mode, bloqueia 422 YouTube/Netflix/Prime/FireVPN e nega 403 licença suspensa', async () => {
    // 4a) Bloqueio P0 absoluto (422 PROTECTED_APP_FORBIDDEN_IN_VPN)
    for (const forbiddenPkg of [
      'com.google.android.youtube.tv',
      'com.netflix.ninja',
      'com.amazon.avod',
      'com.amazon.amazonvideo.livingroom',
      'com.newlauncher.firevpn',
    ]) {
      const blocked = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
        token: fireStickDeviceToken,
        body: {
          package_name: forbiddenPkg,
          trigger_reason: 'TEST_PROTECTED_BLOCK',
        },
      });
      assert.equal(
        blocked.status,
        422,
        `Pacote protegido '${forbiddenPkg}' JAMAIS pode entrar na VPN (esperado 422)`,
      );
      assert.equal(blocked.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');
    }

    // 4b) Sessão VPN válida para o app de TV autorizado retorna 201 com device_type + vpn_operation_mode
    const startOk = await reqJson<{
      session_id: string;
      device_type: string;
      vpn_operation_mode: string;
      authorized_package: string;
    }>(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
      token: fireStickDeviceToken,
      body: { trigger_reason: 'ISP_BLOCK_CONFIRMED' },
    });
    assert.equal(startOk.status, 201);
    assert.equal(startOk.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(startOk.json.data!.vpn_operation_mode, 'FIXED_24H');
    assert.ok(startOk.json.data!.authorized_package);

    // Encerra sessão limpa
    await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
      token: fireStickDeviceToken,
      body: { session_id: startOk.json.data!.session_id, end_reason: 'DIRECT_RECOVERED' },
    });

    // 4c) Suspende licença -> sessão VPN deve ser negada com 403 LICENSE_INVALID_FOR_VPN
    const suspendRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${fireStickLicenseId}/suspend`,
      { token: alphaToken, body: { reason: 'Teste bloqueio de licença suspensa no Fire VPN' } },
    );
    assert.equal(suspendRes.status, 200);

    const deniedSuspended = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
      token: fireStickDeviceToken,
      body: { trigger_reason: 'FIXED_24H_GUARDIAN' },
    });
    assert.equal(deniedSuspended.status, 403);
    assert.equal(deniedSuspended.json.error?.code, 'LICENSE_INVALID_FOR_VPN');

    // Reativa licença para os próximos testes
    const reactivateRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/licenses/${fireStickLicenseId}/reactivate`,
      { token: alphaToken },
    );
    assert.equal(reactivateRes.status, 200);
  });

  it('5) PATCH /{partner|master}/devices/:id/shield alterna vpn_operation_mode, valida 400, enfileira SYNC_CONFIG (+ ENABLE_TV_VPN em FIXED_24H) e isola cross-tenant 404', async () => {
    // 5a) Modo inválido -> 400 VALIDATION_ERROR
    const invalidShield = await reqJson(
      baseUrl,
      'PATCH',
      `/api/v1/partner/devices/${fireStickDeviceId}/shield`,
      {
        token: alphaToken,
        body: { vpn_operation_mode: 'ALWAYS_GLOBAL' },
      },
    );
    assert.equal(invalidShield.status, 400);
    assert.equal(invalidShield.json.error?.code, 'VALIDATION_ERROR');

    // 5b) Partner muda para AUTO_ON_BLOCK -> enfileira SYNC_CONFIG (sem ENABLE_TV_VPN)
    const toAuto = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      issued_commands: Array<{ command_type: string; payload: Record<string, unknown> }>;
    }>(baseUrl, 'PATCH', `/api/v1/partner/devices/${fireStickDeviceId}/shield`, {
      token: alphaToken,
      body: { vpn_operation_mode: 'AUTO_ON_BLOCK', sync_now: true },
    });
    assert.equal(toAuto.status, 200);
    assert.equal(toAuto.json.data!.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(toAuto.json.data!.vpn_operation_mode, 'AUTO_ON_BLOCK');
    const autoCmdTypes = toAuto.json.data!.issued_commands.map((c) => c.command_type);
    assert.deepEqual(autoCmdTypes, ['SYNC_CONFIG']);

    // 5c) Partner muda para FIXED_24H -> enfileira SYNC_CONFIG + ENABLE_TV_VPN
    const toFixed = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      issued_commands: Array<{ command_type: string; payload: Record<string, unknown> }>;
    }>(baseUrl, 'PATCH', `/api/v1/partner/devices/${fireStickDeviceId}/shield`, {
      token: alphaToken,
      body: { vpn_operation_mode: 'FIXED_24H', sync_now: true },
    });
    assert.equal(toFixed.status, 200);
    assert.equal(toFixed.json.data!.vpn_operation_mode, 'FIXED_24H');
    const fixedCmdTypes = toFixed.json.data!.issued_commands.map((c) => c.command_type);
    assert.ok(fixedCmdTypes.includes('SYNC_CONFIG'));
    assert.ok(fixedCmdTypes.includes('ENABLE_TV_VPN'));
    const enableCmd = toFixed.json.data!.issued_commands.find(
      (c) => c.command_type === 'ENABLE_TV_VPN',
    );
    assert.equal(enableCmd?.payload.reason, 'FIREVPN_FIXED_24H_MODE');
    assert.equal(enableCmd?.payload.vpn_operation_mode, 'FIXED_24H');

    // 5d) Cross-tenant Partner Beta -> 404
    const crossShield = await reqJson(
      baseUrl,
      'PATCH',
      `/api/v1/partner/devices/${fireStickDeviceId}/shield`,
      {
        token: betaToken,
        body: { vpn_operation_mode: 'AUTO_ON_BLOCK' },
      },
    );
    assert.equal(crossShield.status, 404);

    // 5e) Master muda de volta para AUTO_ON_BLOCK com auditoria
    const masterShield = await reqJson<{
      device_type: string;
      vpn_operation_mode: string;
      issued_commands: Array<{ command_type: string }>;
    }>(baseUrl, 'PATCH', `/api/v1/master/devices/${fireStickDeviceId}/shield`, {
      token: masterToken,
      body: { vpn_operation_mode: 'AUTO_ON_BLOCK', sync_now: true },
    });
    assert.equal(masterShield.status, 200);
    assert.equal(masterShield.json.data!.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(masterShield.json.data!.issued_commands[0]?.command_type, 'SYNC_CONFIG');
  });

  it('6) Rotas públicas /public/firevpn-info e GET/HEAD /public/firevpn/download (302 no-store)', async () => {
    const infoRes = await reqJson<{
      app_name: string;
      version: string;
      version_code: number;
      package_name: string;
      apk_download_url: string;
      direct_r2_url: string;
      page_url: string;
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      requires_activation_code: boolean;
      protected_apps_count: number;
      never_route_prefixes_count: number;
      default_operation_mode: string;
      compatible_models: string[];
    }>(baseUrl, 'GET', '/api/v1/public/firevpn-info');
    assert.equal(infoRes.status, 200);
    const info = infoRes.json.data!;
    assert.equal(info.app_name, 'NewLauncher Fire VPN');
    assert.equal(info.version, '1.0.0');
    assert.equal(info.version_code, 10000);
    assert.equal(info.package_name, 'com.newlauncher.firevpn');
    assert.equal(info.apk_download_url, `${baseUrl}/firevpn-apk`);
    assert.equal(info.direct_r2_url, CUSTOM_FIREVPN_R2_URL);
    assert.equal(info.page_url, `${baseUrl}/firevpn`);
    assert.equal(info.downloader_short_code, ENV_FIREVPN_CODE);
    assert.equal(info.downloader_short_code_source, 'ENV');
    assert.equal(info.requires_activation_code, true);
    assert.equal(info.protected_apps_count, 127);
    assert.equal(info.never_route_prefixes_count, 8);
    assert.equal(info.default_operation_mode, 'AUTO_ON_BLOCK');
    assert.ok(Array.isArray(info.compatible_models) && info.compatible_models.length >= 4);

    // GET e HEAD /api/v1/public/firevpn/download -> 302 com Cache-Control: no-store
    for (const method of ['GET', 'HEAD'] as const) {
      const dlRes = await fetch(`${baseUrl}/api/v1/public/firevpn/download`, {
        method,
        redirect: 'manual',
      });
      assert.equal(dlRes.status, 302, `${method} /public/firevpn/download deve retornar 302`);
      assert.equal(dlRes.headers.get('location'), CUSTOM_FIREVPN_R2_URL);
      assert.equal(dlRes.headers.get('cache-control'), 'no-store');
    }
  });

  it('7) Install-Kit parcial independente: downloader_short_code e firevpn_downloader_code, validação, ENV fallback e template WhatsApp personalizado', async () => {
    // 7a) Inicialmente ambos caem nos respectivos ENV
    const initKit = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      firevpn_version: string;
      firevpn_page_url: string;
      firevpn_apk_url: string;
      firevpn_downloader_code: string | null;
      firevpn_downloader_code_source: string;
      firevpn_whatsapp_template: string;
    }>(baseUrl, 'GET', '/api/v1/master/install-kit', { token: masterToken });
    assert.equal(initKit.status, 200);
    assert.equal(initKit.json.data!.downloader_short_code, ENV_LAUNCHER_CODE);
    assert.equal(initKit.json.data!.downloader_short_code_source, 'ENV');
    assert.equal(initKit.json.data!.firevpn_version, '1.0.0');
    assert.equal(initKit.json.data!.firevpn_page_url, `${baseUrl}/firevpn`);
    assert.equal(initKit.json.data!.firevpn_apk_url, `${baseUrl}/firevpn-apk`);
    assert.equal(initKit.json.data!.firevpn_downloader_code, ENV_FIREVPN_CODE);
    assert.equal(initKit.json.data!.firevpn_downloader_code_source, 'ENV');
    assert.ok(initKit.json.data!.firevpn_whatsapp_template.includes(ENV_FIREVPN_CODE));

    // 7b) Atualiza SOMENTE downloader_short_code -> preserva firevpn_downloader_code intacto (retrocompatibilidade v5.1.0)
    const patchTvOnly = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      firevpn_downloader_code: string | null;
      firevpn_downloader_code_source: string;
    }>(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
      token: masterToken,
      body: { downloader_short_code: '849201' },
    });
    assert.equal(patchTvOnly.status, 200);
    assert.equal(patchTvOnly.json.data!.downloader_short_code, '849201');
    assert.equal(patchTvOnly.json.data!.downloader_short_code_source, 'DATABASE');
    assert.equal(patchTvOnly.json.data!.firevpn_downloader_code, ENV_FIREVPN_CODE);
    assert.equal(patchTvOnly.json.data!.firevpn_downloader_code_source, 'ENV');

    // 7c) Validação 4-10 dígitos em firevpn_downloader_code
    for (const invalid of ['12', '12345678901', 'abc123', '99-88']) {
      const bad = await reqJson(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
        token: masterToken,
        body: { firevpn_downloader_code: invalid },
      });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error?.code, 'VALIDATION_ERROR');
    }

    // 7d) Atualiza SOMENTE firevpn_downloader_code -> NÃO sobrescreve downloader_short_code ('849201')!
    const patchFireOnly = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      firevpn_downloader_code: string | null;
      firevpn_downloader_code_source: string;
      firevpn_whatsapp_template: string;
    }>(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
      token: masterToken,
      body: { firevpn_downloader_code: '551920' },
    });
    assert.equal(patchFireOnly.status, 200);
    assert.equal(patchFireOnly.json.data!.downloader_short_code, '849201');
    assert.equal(patchFireOnly.json.data!.downloader_short_code_source, 'DATABASE');
    assert.equal(patchFireOnly.json.data!.firevpn_downloader_code, '551920');
    assert.equal(patchFireOnly.json.data!.firevpn_downloader_code_source, 'DATABASE');
    assert.ok(patchFireOnly.json.data!.firevpn_whatsapp_template.includes('551920'));

    // Reflete imediatamente em /public/firevpn-info e /master/monetization/settings
    const publicAfterPatch = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
    }>(baseUrl, 'GET', '/api/v1/public/firevpn-info');
    assert.equal(publicAfterPatch.json.data!.downloader_short_code, '551920');
    assert.equal(publicAfterPatch.json.data!.downloader_short_code_source, 'DATABASE');

    const monetizationRes = await reqJson<{
      downloader_short_code: string | null;
      firevpn_downloader_code: string | null;
    }>(baseUrl, 'GET', '/api/v1/master/monetization/settings', { token: masterToken });
    assert.equal(monetizationRes.status, 200);
    assert.equal(monetizationRes.json.data!.downloader_short_code, '849201');
    assert.equal(monetizationRes.json.data!.firevpn_downloader_code, '551920');

    // 7e) Partner install-kit com ?customer_id personaliza firevpn_whatsapp_template com o código de 6 dígitos
    const partnerKit = await reqJson<{
      firevpn_downloader_code: string | null;
      firevpn_whatsapp_template: string;
    }>(baseUrl, 'GET', `/api/v1/partner/install-kit?customer_id=${alphaCustomerId}`, {
      token: alphaToken,
    });
    assert.equal(partnerKit.status, 200);
    assert.equal(partnerKit.json.data!.firevpn_downloader_code, '551920');
    assert.equal(
      partnerKit.json.data!.firevpn_whatsapp_template.includes('[CODIGO_DO_CLIENTE]'),
      false,
    );
    assert.ok(partnerKit.json.data!.firevpn_whatsapp_template.includes(alphaQuickCode));

    // Limpa SOMENTE firevpn_downloader_code -> volta ao ENV mantendo downloader_short_code ('849201')
    const clearFire = await reqJson<{
      downloader_short_code: string | null;
      firevpn_downloader_code: string | null;
      firevpn_downloader_code_source: string;
    }>(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
      token: masterToken,
      body: { firevpn_downloader_code: '' },
    });
    assert.equal(clearFire.status, 200);
    assert.equal(clearFire.json.data!.downloader_short_code, '849201');
    assert.equal(clearFire.json.data!.firevpn_downloader_code, ENV_FIREVPN_CODE);
    assert.equal(clearFire.json.data!.firevpn_downloader_code_source, 'ENV');
  });

  it('8) Listagens Partner/Master e Raio-X expõem device_type/vpn_operation_mode sem falsos positivos em Fire Stick v1.0.0', async () => {
    // 8a) GET /partner/devices e GET /master/devices expõem device_type, vpn_operation_mode e zero falso positivo em attention_reason
    const partnerDevices = await reqJson<
      Array<{
        id: string;
        device_type: string;
        vpn_operation_mode: string;
        attention_level: string;
        attention_reason: string | null;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/devices', { token: alphaToken });
    assert.equal(partnerDevices.status, 200);
    const fireItem = partnerDevices.json.data!.find((d) => d.id === fireStickDeviceId);
    assert.ok(fireItem);
    assert.equal(fireItem.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(fireItem.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(
      fireItem.attention_reason?.includes('atualizar p/ v5.1.0') ?? false,
      false,
      'Fire Stick v1.0.0 NÃO pode gerar atenção falsa de Launcher desatualizado',
    );

    const masterDevices = await reqJson<
      Array<{ id: string; device_type: string; vpn_operation_mode: string }>
    >(baseUrl, 'GET', '/api/v1/master/devices?device_type=FIRESTICK_VPN_ONLY', {
      token: masterToken,
    });
    assert.equal(masterDevices.status, 200);
    assert.ok(masterDevices.json.data!.some((d) => d.id === fireStickDeviceId));
    assert.equal(
      masterDevices.json.data!.every((d) => d.device_type === 'FIRESTICK_VPN_ONLY'),
      true,
    );

    // 8b) GET /partner/customers inclui device_type e vpn_operation_mode na sublista devices
    const partnerCustomers = await reqJson<
      Array<{
        id: string;
        devices: Array<{ id: string; device_type: string; vpn_operation_mode: string }>;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/customers', { token: alphaToken });
    assert.equal(partnerCustomers.status, 200);
    const cust = partnerCustomers.json.data!.find((c) => c.id === alphaCustomerId);
    const linkedFire = cust?.devices.find((d) => d.id === fireStickDeviceId);
    assert.ok(linkedFire);
    assert.equal(linkedFire.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(linkedFire.vpn_operation_mode, 'AUTO_ON_BLOCK');

    // 8c) Raio-X em Fire Stick v1.0.0 (is_default_home=false, accessibility_enabled=false) -> ZERO falsos positivos
    const fireDiagRes = await reqJson<{
      device: { device_type: string; vpn_operation_mode: string };
      latest_firevpn_version: string;
      latest_firevpn_version_code: number;
      analysis: { issues: Array<{ code: string }> };
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${fireStickDeviceId}/diagnostics`, {
      token: alphaToken,
    });
    assert.equal(fireDiagRes.status, 200);
    assert.equal(fireDiagRes.json.data!.device.device_type, 'FIRESTICK_VPN_ONLY');
    assert.equal(fireDiagRes.json.data!.device.vpn_operation_mode, 'AUTO_ON_BLOCK');
    assert.equal(fireDiagRes.json.data!.latest_firevpn_version, '1.0.0');
    assert.equal(fireDiagRes.json.data!.latest_firevpn_version_code, 10000);
    const fireIssueCodes = fireDiagRes.json.data!.analysis.issues.map((i) => i.code);
    assert.equal(fireIssueCodes.includes('NOT_DEFAULT_HOME'), false);
    assert.equal(fireIssueCodes.includes('ACCESSIBILITY_NOT_ENABLED'), false);
    assert.equal(fireIssueCodes.includes('OUTDATED_LAUNCHER'), false);

    // 8d) Contraste direto no analyzer: TV Box v4.3.0 continua gerando NOT_DEFAULT_HOME, ACCESSIBILITY_NOT_ENABLED e OUTDATED_LAUNCHER
    const tvBoxAnalysis = analyzeDeviceDiagnostics({
      device: {
        id: tvBoxDeviceId,
        device_type: 'TV_BOX_LAUNCHER',
        launcher_version: '4.3.0',
        is_default_home: false,
        accessibility_enabled: false,
        tv_app_package: 'com.global.unitviptv',
        last_seen_at: new Date().toISOString(),
      },
      capabilities: { is_device_owner: false },
    });
    const tvIssueCodes = tvBoxAnalysis.issues.map((i) => i.code);
    assert.ok(tvIssueCodes.includes('NOT_DEFAULT_HOME'));
    assert.ok(tvIssueCodes.includes('ACCESSIBILITY_NOT_ENABLED'));
    assert.ok(tvIssueCodes.includes('OUTDATED_LAUNCHER'));
  });

  it('9) INSTALL_APK_REMOTE com update_launcher_self / update_firevpn_self em Fire Stick resolve com.newlauncher.firevpn (NUNCA com.newlauncher.tv)', async () => {
    // 9a) Via /commands com update_launcher_self: true em Fire Stick -> com.newlauncher.firevpn
    const cmdFireRes = await reqJson<{
      command_type: string;
      payload: { package_name: string; apk_url: string; app_name: string };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${fireStickDeviceId}/commands`, {
      token: alphaToken,
      body: {
        command_type: 'INSTALL_APK_REMOTE',
        payload: { update_launcher_self: true },
      },
    });
    assert.equal(cmdFireRes.status, 201);
    assert.equal(cmdFireRes.json.data!.payload.package_name, 'com.newlauncher.firevpn');
    assert.equal(cmdFireRes.json.data!.payload.apk_url, CUSTOM_FIREVPN_R2_URL);
    assert.equal(cmdFireRes.json.data!.payload.app_name, 'NewLauncher Fire VPN');

    // 9b) Via /install-apk com update_launcher_self: true em Fire Stick -> com.newlauncher.firevpn
    const installFireRes = await reqJson<{
      package_name: string;
      apk_url: string;
      app_name: string;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${fireStickDeviceId}/install-apk`, {
      token: alphaToken,
      body: { update_launcher_self: true },
    });
    assert.equal(installFireRes.status, 201);
    assert.equal(installFireRes.json.data!.package_name, 'com.newlauncher.firevpn');
    assert.equal(installFireRes.json.data!.apk_url, CUSTOM_FIREVPN_R2_URL);

    // 9c) Via /install-apk com update_firevpn_self: true -> com.newlauncher.firevpn
    const installFireExplicit = await reqJson<{
      package_name: string;
      apk_url: string;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${fireStickDeviceId}/install-apk`, {
      token: alphaToken,
      body: { update_firevpn_self: true },
    });
    assert.equal(installFireExplicit.status, 201);
    assert.equal(installFireExplicit.json.data!.package_name, 'com.newlauncher.firevpn');
    assert.equal(installFireExplicit.json.data!.apk_url, CUSTOM_FIREVPN_R2_URL);

    // 9d) Contraste: em TV Box tradicional, update_launcher_self: true continua resolvendo com.newlauncher.tv
    const cmdTvBoxRes = await reqJson<{
      payload: { package_name: string; app_name: string };
    }>(baseUrl, 'POST', `/api/v1/master/devices/${tvBoxDeviceId}/commands`, {
      token: masterToken,
      body: {
        command_type: 'INSTALL_APK_REMOTE',
        payload: { update_launcher_self: true },
      },
    });
    assert.equal(cmdTvBoxRes.status, 201);
    assert.equal(cmdTvBoxRes.json.data!.payload.package_name, 'com.newlauncher.tv');
    assert.equal(cmdTvBoxRes.json.data!.payload.app_name, 'NewLauncher TV');
  });
});
