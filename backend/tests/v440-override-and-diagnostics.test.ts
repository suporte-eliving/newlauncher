import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { PREDEFINED_REMOTE_COMMANDS } from '../src/config/security-policy.js';
import { parseJsonSafe } from '../src/db/types.js';
import {
  analyzeDeviceDiagnostics,
  LATEST_LAUNCHER_VERSION,
  LATEST_LAUNCHER_VERSION_CODE,
} from '../src/modules/diagnostics/analyzer.js';
import {
  clearSupportFastPoll,
  resetWeakWifiTracker,
} from '../src/modules/diagnostics/fast-poll.js';
import { generateTotpCode } from '../src/shared/crypto.js';

interface JsonEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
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
): Promise<{ status: number; json: JsonEnvelope<T>; rawText: string }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const rawText = await res.text();
  let json: JsonEnvelope<T>;
  try {
    json = JSON.parse(rawText) as JsonEnvelope<T>;
  } catch {
    json = { success: false, error: { code: 'NON_JSON', message: rawText } };
  }
  return { status: res.status, json, rawText };
}

// PNG 1x1 real (magic bytes válidos 89 50 4E 47 0D 0A 1A 0A)
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
// JPEG mínimo válido (magic bytes FF D8 FF E0)
const TINY_JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
// WebP mínimo válido (RIFF....WEBP)
const TINY_WEBP_B64 = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]).toString('base64');

describe('NewLauncher v4.4.0 — Personalização Individual por TV Box, Raio-X Remoto, Fast-Poll e Correções Caso Fátima', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;

  let masterToken: string;
  let alphaToken: string;
  let betaToken: string;
  let alphaTenantId: string;
  let alphaCustomerId: string;
  let alphaDeviceId: string;
  let alphaDeviceToken: string;
  let betaDeviceId: string;
  let alphaAssetBannerId: string;
  let alphaAssetBgId: string;
  let betaAssetBannerId: string;

  before(async () => {
    process.env.NL_SILENT_LOGS = '1';
    clearSupportFastPoll();
    resetWeakWifiTracker();

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-v440-test-'));
    app = await createNewLauncherApp({
      databaseUrl: `sqlite:${path.join(tempDir, 'v440.sqlite')}`,
      storageDir: path.join(tempDir, 'storage'),
      port: 0,
      publicApiBaseUrl: 'http://127.0.0.1:0',
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    // Login Master com MFA TOTP real
    const masterLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(masterLogin.status, 200);
    masterToken = masterLogin.json.data!.access_token;

    // Login Alpha (tenant-alpha-001) e Beta (tenant-beta-002)
    const alphaLogin = await reqJson<{ access_token: string; user: { tenant_id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' } },
    );
    assert.equal(alphaLogin.status, 200);
    alphaToken = alphaLogin.json.data!.access_token;
    alphaTenantId = alphaLogin.json.data!.user.tenant_id;

    const betaLogin = await reqJson<{ access_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'dono@betastream.local', password: 'Beta@User2026!' } },
    );
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;

    // Cria cliente Fátima no Alpha e faz enroll da TV Box
    const custAlpha = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      {
        token: alphaToken,
        body: { name: 'Fatima Silva', phone: '11988887777', billing_due_day: 10 },
      },
    );
    assert.equal(custAlpha.status, 201);
    alphaCustomerId = custAlpha.json.data!.id;

    // Cria app comercial UniTV sem diagnostic_endpoints (reproduz exatamente o caso Fátima!)
    const unitvApp = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: alphaToken,
        body: {
          name: 'UNTIV2026',
          package_name: 'com.global.unitviptv',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
        },
      },
    );
    assert.equal(unitvApp.status, 201);

    // Garante perfil TENANT_DEFAULT com textos globais conhecidos
    await reqJson(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: alphaToken,
      body: {
        display_brand: 'TopFlix Global',
        primary_button_label: 'Assistir TV',
        banner_title: 'Titulo Global da Marca',
        banner_subtitle: 'Subtitulo Global da Marca',
        tv_app_package: 'com.global.unitviptv',
        show_hero_text: true,
      },
    });

    const enrollAlpha = await reqJson<{
      device_id: string;
      device_token: string;
      vpn_policy: {
        diagnostic_endpoints: string[];
        uses_default_fallback_endpoint: boolean;
        policy_signature: string;
      } | null;
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: custAlpha.json.data!.quick_install_code,
        alias: 'TV Box Fatima',
        device_public_key: 'ed25519_v440_fatima_pub_0000000000001',
        wg_public_key: 'wg_v440_fatima_pub_0000000000000000001=',
        hardware: {
          model: 'XBOX',
          manufacturer: 'rockchip',
          android_version: '13',
          api_level: 25,
          abi: 'armeabi-v7a',
          ram_mb: 4096,
          storage_total_mb: 1233093,
          storage_free_mb: 1083488,
          launcher_version: '4.3.5',
        },
        capabilities: {
          has_vpn_service: true,
          supports_per_app_vpn: true,
          is_device_owner: true,
        },
      },
    });
    assert.equal(enrollAlpha.status, 201);
    alphaDeviceId = enrollAlpha.json.data!.device_id;
    alphaDeviceToken = enrollAlpha.json.data!.device_token;

    // Caso Fátima corrigido: mesmo sem diagnostic_endpoints no cadastro do UniTV, a política VPN já nasce com fallback seguro!
    assert.ok(enrollAlpha.json.data!.vpn_policy, 'Política VPN deve ser criada para o app UniTV elegível');
    assert.equal(enrollAlpha.json.data!.vpn_policy!.uses_default_fallback_endpoint, true);
    assert.ok(
      enrollAlpha.json.data!.vpn_policy!.diagnostic_endpoints.length >= 1,
      'diagnostic_endpoints da política VPN nunca deve ficar vazio (elimina NO_AUTHORIZED_ENDPOINTS)',
    );

    // Cria cliente e device no Beta para testes de isolamento cross-tenant
    const custBeta = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: betaToken, body: { name: 'Cliente Beta', phone: '21977776666' } },
    );
    assert.equal(custBeta.status, 201);
    const enrollBeta = await reqJson<{ device_id: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        activation_code: custBeta.json.data!.quick_install_code,
        alias: 'TV Box Beta',
        device_public_key: 'ed25519_v440_beta_pub_000000000000001',
        wg_public_key: 'wg_v440_beta_pub_00000000000000000001=',
      },
    });
    assert.equal(enrollBeta.status, 201);
    betaDeviceId = enrollBeta.json.data!.device_id;
  });

  after(async () => {
    clearSupportFastPoll();
    resetWeakWifiTracker();
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Migration 008 PG16 (FORCE RLS + colunas) + parseJsonSafe aceita object (PG16 JSONB) e string (SQLite)', async () => {
    const m8 = fs.readFileSync(
      path.join(app.config.migrationsDir, '008_device_visual_override_and_diagnostics.sql'),
      'utf8',
    );
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS visual_override JSONB'));
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS visual_override_updated_at TIMESTAMPTZ'));
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS last_config_sync_at TIMESTAMPTZ'));
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS tv_app_cert_sha256 TEXT'));
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS is_default_home BOOLEAN'));
    assert.ok(m8.includes('ADD COLUMN IF NOT EXISTS install_non_market_apps INTEGER'));
    assert.ok(m8.includes('CREATE TABLE IF NOT EXISTS device_diagnostic_snapshots'));
    assert.ok(m8.includes('ALTER TABLE device_diagnostic_snapshots ENABLE ROW LEVEL SECURITY'));
    assert.ok(m8.includes('ALTER TABLE device_diagnostic_snapshots FORCE ROW LEVEL SECURITY'));
    assert.ok(m8.includes('rls_tenant_isolation_device_diagnostic_snapshots'));

    // parseJsonSafe DEVE aceitar tanto object (PG16 JSONB) quanto string (SQLite)
    const objInput = { banner_title: 'TV Quarto', show_hero_text: false };
    assert.deepEqual(parseJsonSafe<Record<string, unknown>>(objInput, {}), objInput);
    assert.deepEqual(parseJsonSafe<Record<string, unknown>>(JSON.stringify(objInput), {}), objInput);
    assert.deepEqual(parseJsonSafe<Record<string, unknown>>(null, { ok: true }), { ok: true });
    assert.deepEqual(parseJsonSafe<Record<string, unknown>>('invalid-json', { ok: true }), { ok: true });
  });

  it('2) Hardening 4 MB + magic bytes PNG/JPEG/WebP em POST /api/v1/partner/assets e /master/assets', async () => {
    // PNG válido -> 201
    const okPng = await reqJson<{ id: string; mime_type: string; signed_url: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/assets',
      {
        token: alphaToken,
        body: {
          kind: 'BANNER',
          filename: 'fatima-banner.png',
          mime_type: 'image/png',
          file_base64: TINY_PNG_B64,
        },
      },
    );
    assert.equal(okPng.status, 201);
    assert.equal(okPng.json.data!.mime_type, 'image/png');
    alphaAssetBannerId = okPng.json.data!.id;

    // JPEG válido -> 201
    const okJpeg = await reqJson<{ id: string; mime_type: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/assets',
      {
        token: alphaToken,
        body: {
          kind: 'BACKGROUND',
          filename: 'fatima-bg.jpg',
          mime_type: 'image/jpeg',
          file_base64: TINY_JPEG_B64,
        },
      },
    );
    assert.equal(okJpeg.status, 201);
    assert.equal(okJpeg.json.data!.mime_type, 'image/jpeg');
    alphaAssetBgId = okJpeg.json.data!.id;

    // WebP válido -> 201 (no Beta para testar cross-tenant depois)
    const okWebp = await reqJson<{ id: string; mime_type: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/assets',
      {
        token: betaToken,
        body: {
          kind: 'BANNER',
          filename: 'beta-banner.webp',
          mime_type: 'image/webp',
          file_base64: TINY_WEBP_B64,
        },
      },
    );
    assert.equal(okWebp.status, 201);
    assert.equal(okWebp.json.data!.mime_type, 'image/webp');
    betaAssetBannerId = okWebp.json.data!.id;

    // Magic bytes falsos (texto disfarçado de PNG) -> 400 INVALID_IMAGE_MAGIC_BYTES
    const badMagic = await reqJson(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: alphaToken,
      body: {
        kind: 'BANNER',
        filename: 'falso.png',
        mime_type: 'image/png',
        file_base64: Buffer.from('isto-nao-e-um-png-real-123456').toString('base64'),
      },
    });
    assert.equal(badMagic.status, 400);
    assert.equal(badMagic.json.error?.code, 'INVALID_IMAGE_MAGIC_BYTES');

    // Imagem > 4 MB -> 400 IMAGE_TOO_LARGE
    const oversizedBuf = Buffer.alloc(4 * 1024 * 1024 + 128, 0x01);
    // Coloca cabeçalho PNG no início para garantir que falha especificamente pelo tamanho de 4 MB
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversizedBuf, 0);
    const tooLarge = await reqJson(baseUrl, 'POST', '/api/v1/partner/assets', {
      token: alphaToken,
      body: {
        kind: 'BANNER',
        filename: 'gigante.png',
        mime_type: 'image/png',
        file_base64: oversizedBuf.toString('base64'),
      },
    });
    assert.equal(tooLarge.status, 400);
    assert.equal(tooLarge.json.error?.code, 'IMAGE_TOO_LARGE');

    // Master GET/POST /api/v1/master/assets para personalizar TV de um revendedor
    const masterList = await reqJson<Array<{ id: string; url: string }>>(
      baseUrl,
      'GET',
      `/api/v1/master/assets?tenant_id=${alphaTenantId}&kind=BANNER`,
      { token: masterToken },
    );
    assert.equal(masterList.status, 200);
    assert.ok(masterList.json.data!.some((a) => a.id === alphaAssetBannerId));
  });

  it('3) Override individual: PATCH parcial + cross-tenant 404 + merge/reset banner_title sem null + hero_banners[0] + pinned_card_message + SYNC_CONFIG + Galeria sem N+1', async () => {
    // 3a) Tentativa cross-tenant: Alpha tentando usar banner_asset_id do Beta -> 404!
    const crossAsset = await reqJson(
      baseUrl,
      'PATCH',
      `/api/v1/partner/devices/${alphaDeviceId}/visual-override`,
      {
        token: alphaToken,
        body: { banner_asset_id: betaAssetBannerId },
      },
    );
    assert.equal(crossAsset.status, 404);

    // 3b) Tentativa cross-tenant: Beta tentando ler/editar TV do Alpha -> 404!
    const crossDeviceGet = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}/visual-override`,
      { token: betaToken },
    );
    assert.equal(crossDeviceGet.status, 404);

    // 3c) PATCH válido aplicando banner exclusivo, background, cor, texto, pinned_card_message e auto_open_tv_seconds
    const patchRes = await reqJson<{
      has_override: boolean;
      updated_at: string | null;
      override: {
        banner_asset_id: string | null;
        banner_image_url: string | null;
        accent_color: string | null;
        auto_open_tv_seconds: number | null;
      };
      effective_profile: {
        banner_title: string;
        banner_subtitle: string;
        banner_image_url: string | null;
        hero_banners: Array<{ image_url: string | null }>;
        carousel_slides: Array<{ id: string; title: string }>;
        show_hero_text: boolean;
        auto_open_tv_delay_sec: number;
      };
      sync_command: { id: string; command_type: string; status: string } | null;
    }>(baseUrl, 'PATCH', `/api/v1/partner/devices/${alphaDeviceId}/visual-override`, {
      token: alphaToken,
      body: {
        banner_asset_id: alphaAssetBannerId,
        background_asset_id: alphaAssetBgId,
        banner_title: 'Bem-vinda Fatima!',
        banner_subtitle: '',
        show_hero_text: false,
        accent_color: '#22c55e',
        pinned_card_message: { badge: 'AVISO', title: 'Sua mensalidade vence dia 10' },
        auto_open_tv_seconds: 5,
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.data!.has_override, true);
    assert.ok(patchRes.json.data!.updated_at);
    assert.equal(patchRes.json.data!.override.banner_asset_id, alphaAssetBannerId);
    assert.ok(patchRes.json.data!.override.banner_image_url?.includes('/api/v1/files/'));
    assert.equal(patchRes.json.data!.effective_profile.banner_title, 'Bem-vinda Fatima!');
    assert.equal(patchRes.json.data!.effective_profile.banner_subtitle, '');
    assert.equal(patchRes.json.data!.effective_profile.show_hero_text, false);
    assert.equal(patchRes.json.data!.effective_profile.auto_open_tv_delay_sec, 5);
    assert.equal(
      patchRes.json.data!.effective_profile.hero_banners[0]?.image_url,
      patchRes.json.data!.effective_profile.banner_image_url,
      'hero_banners[0] deve estar sincronizado com a URL assinada do banner individual',
    );
    assert.equal(patchRes.json.data!.sync_command?.command_type, 'SYNC_CONFIG');

    // 3d) GET /api/v1/device/config entrega merge completo + 1º slide fixo + atualiza last_config_sync_at
    const devCfg = await reqJson<{
      launcher_profile: {
        banner_title: string;
        banner_subtitle: string;
        banner_image_url: string;
        hero_banners: Array<{ image_url: string }>;
        show_hero_text: boolean;
      };
      carousel_slides: Array<{ id: string; title: string }>;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(devCfg.status, 200);
    assert.equal(devCfg.json.data!.launcher_profile.banner_title, 'Bem-vinda Fatima!');
    assert.equal(devCfg.json.data!.launcher_profile.banner_subtitle, '');
    assert.ok(devCfg.json.data!.launcher_profile.banner_image_url.includes('/api/v1/files/'));
    assert.equal(
      devCfg.json.data!.launcher_profile.hero_banners[0]?.image_url,
      devCfg.json.data!.launcher_profile.banner_image_url,
    );
    assert.equal(devCfg.json.data!.carousel_slides[0]?.id, 'device-pinned-message');
    assert.equal(devCfg.json.data!.carousel_slides[0]?.title, 'Sua mensalidade vence dia 10');

    // 3e) Listagens /partner/devices e /master/devices mostram has_visual_override + visual_override_banner_url + last_config_sync_at
    const partnerList = await reqJson<
      Array<{
        id: string;
        has_visual_override: boolean;
        visual_override_banner_url: string | null;
        last_config_sync_at: string | null;
        pending_commands_count: number;
        attention_level: string;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/devices', { token: alphaToken });
    assert.equal(partnerList.status, 200);
    const fatimaInList = partnerList.json.data!.find((d) => d.id === alphaDeviceId)!;
    assert.equal(fatimaInList.has_visual_override, true);
    assert.ok(fatimaInList.visual_override_banner_url?.includes('/api/v1/files/'));
    assert.ok(fatimaInList.last_config_sync_at);
    assert.ok(fatimaInList.pending_commands_count >= 1);

    // 3f) Reset parcial: banner_title: null volta a herdar do global (NUNCA devolve null para o Android!)
    const partialReset = await reqJson<{
      effective_profile: { banner_title: string; banner_subtitle: string };
    }>(baseUrl, 'PATCH', `/api/v1/partner/devices/${alphaDeviceId}/visual-override`, {
      token: alphaToken,
      body: { banner_title: null, banner_subtitle: null, sync_now: false },
    });
    assert.equal(partialReset.status, 200);
    assert.equal(partialReset.json.data!.effective_profile.banner_title, 'Titulo Global da Marca');
    assert.equal(partialReset.json.data!.effective_profile.banner_subtitle, 'Subtitulo Global da Marca');

    // 3g) DELETE visual-override restaura 100% da marca e dispara SYNC_CONFIG
    const delRes = await reqJson<{
      has_override: boolean;
      effective_profile: { banner_title: string };
      sync_command: { command_type: string } | null;
    }>(baseUrl, 'DELETE', `/api/v1/partner/devices/${alphaDeviceId}/visual-override`, {
      token: alphaToken,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.data!.has_override, false);
    assert.equal(delRes.json.data!.effective_profile.banner_title, 'Titulo Global da Marca');
    assert.equal(delRes.json.data!.sync_command?.command_type, 'SYNC_CONFIG');

    // Confirma que /device/config após DELETE devolve string (nunca null) em banner_title/banner_subtitle
    const cfgAfterReset = await reqJson<{
      launcher_profile: { banner_title: unknown; banner_subtitle: unknown };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: alphaDeviceToken });
    assert.equal(cfgAfterReset.status, 200);
    assert.equal(typeof cfgAfterReset.json.data!.launcher_profile.banner_title, 'string');
    assert.equal(typeof cfgAfterReset.json.data!.launcher_profile.banner_subtitle, 'string');
    assert.equal(cfgAfterReset.json.data!.launcher_profile.banner_title, 'Titulo Global da Marca');
  });

  it('4) Comando #21 COLLECT_DIAGNOSTICS + Fast-Poll 5s/2min + speedtest-chunk 1MB/rate-limit + firmware_compromise_signals no cleaner', async () => {
    // 4a) Antes de abrir Raio-X ou disparar COLLECT_DIAGNOSTICS, heartbeat recomenda intervalo normal 60s
    const hbNormal = await reqJson<{
      recommended_heartbeat_interval_seconds: number;
      support_fast_poll_active: boolean;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: {
        state: 'DIRECT_DEGRADED',
        is_playing: true,
        direct_ok: false,
        vpn_active: false,
        network_type: 'WIFI',
        wifi_rssi: -35,
        ram_mb: 4096,
        ram_free_mb: 4096,
        storage_total_mb: 1233093,
        storage_free_mb: 1083488,
        local_ip: '192.168.0.4',
        launcher_version: '4.3.5',
        tv_app_package: 'com.global.unitviptv',
        tv_app_version: '4.22.0',
      },
    });
    assert.equal(hbNormal.status, 200);
    assert.equal(hbNormal.json.data!.recommended_heartbeat_interval_seconds, 60);
    assert.equal(hbNormal.json.data!.support_fast_poll_active, false);

    // 4b) Emitir comando #21 COLLECT_DIAGNOSTICS ativa Fast-Poll (5s)!
    assert.equal(PREDEFINED_REMOTE_COMMANDS[20], 'COLLECT_DIAGNOSTICS');
    const cmdDiag = await reqJson<{ id: string; command_type: string; signature: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: { command_type: 'COLLECT_DIAGNOSTICS', payload: { include_speedtest: true } },
      },
    );
    assert.equal(cmdDiag.status, 201);
    assert.equal(cmdDiag.json.data!.command_type, 'COLLECT_DIAGNOSTICS');

    const hbFast = await reqJson<{
      recommended_heartbeat_interval_seconds: number;
      support_fast_poll_active: boolean;
      pending_commands: Array<{ command_type: string; payload: { include_speedtest?: boolean } }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: {
        state: 'DIRECT_DEGRADED',
        is_playing: true,
        direct_ok: false,
        vpn_active: false,
        network_type: 'WIFI',
        wifi_rssi: -35,
        ram_mb: 4096,
        ram_free_mb: 4096,
        storage_total_mb: 1233093,
        storage_free_mb: 933337,
        launcher_version: '4.3.5',
      },
    });
    assert.equal(hbFast.status, 200);
    assert.equal(hbFast.json.data!.recommended_heartbeat_interval_seconds, 5);
    assert.equal(hbFast.json.data!.support_fast_poll_active, true);
    assert.ok(
      hbFast.json.data!.pending_commands.some(
        (c) => c.command_type === 'COLLECT_DIAGNOSTICS' && c.payload.include_speedtest === true,
      ),
    );

    // 4c) GET /api/v1/device/speedtest-chunk (cap 1 MB, Cache-Control: no-store, rate-limit 1x/60s)
    const speed1 = await fetch(`${baseUrl}/api/v1/device/speedtest-chunk?bytes=2000000`, {
      headers: { Authorization: `Bearer ${alphaDeviceToken}` },
    });
    assert.equal(speed1.status, 200);
    assert.ok((speed1.headers.get('cache-control') ?? '').includes('no-store'));
    const speedBuf = Buffer.from(await speed1.arrayBuffer());
    assert.equal(speedBuf.length, 1_048_576, 'speedtest-chunk deve aplicar cap rígido de 1048576 bytes');

    const speed2 = await fetch(`${baseUrl}/api/v1/device/speedtest-chunk?bytes=65536`, {
      headers: { Authorization: `Bearer ${alphaDeviceToken}` },
    });
    assert.equal(speed2.status, 429, '2ª requisição em < 60s deve retornar 429 Too Many Requests');

    // 4d) POST /api/v1/device/clean-report persiste firmware_compromise_signals e eleva para FIRMWARE_RISK
    const cleanRes = await reqJson<{ health_status: string; alert_action: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/clean-report',
      {
        token: alphaDeviceToken,
        body: {
          mode: 'DEVICE_OWNER_SILENT',
          triggered_by: 'REMOTE_COMMAND',
          total_apps_scanned: 34,
          threats_detected: 2,
          threats_removed: 0,
          system_dropper_packages: ['com.uv.droid.uota'],
          firmware_compromise_signals: ['BADBOX_SIGNATURES', 'ADB_TCP_OPEN_5555'],
        },
      },
    );
    assert.equal(cleanRes.status, 201);
    assert.equal(cleanRes.json.data!.health_status, 'FIRMWARE_RISK');

    const cleanHist = await reqJson<{
      latest_report: { firmware_compromise_signals: string[] } | null;
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${alphaDeviceId}/clean-history`, {
      token: alphaToken,
    });
    assert.equal(cleanHist.status, 200);
    assert.deepEqual(cleanHist.json.data!.latest_report!.firmware_compromise_signals, [
      'BADBOX_SIGNATURES',
      'ADB_TCP_OPEN_5555',
    ]);
  });

  it('5) Cenário exato da Fátima: POST /device/diagnostics-report + GET /partner|master/devices/:id/diagnostics + reconciliação cert UniTV + proteção 127 apps + alertas proativos', async () => {
    // Registra 3 eventos de falha de conectividade (incluindo NO_AUTHORIZED_ENDPOINTS) para acionar alerta proativo + analyzer
    for (let i = 0; i < 3; i++) {
      const ev = await reqJson(baseUrl, 'POST', '/api/v1/device/connectivity-events', {
        token: alphaDeviceToken,
        body: {
          previous_state: 'DIRECT_CHECKING',
          new_state: 'DIRECT_DEGRADED',
          reason_code: 'NO_AUTHORIZED_ENDPOINTS',
          direct_ok: false,
          vpn_active: false,
        },
      });
      assert.equal(ev.status, 201);
    }

    // Simula TV enviando o Raio-X completo v4.4.0 (com novo cert_sha256 do UniTV 4.22.0!)
    const newUnitvCert = 'a'.repeat(64);
    const diagPost = await reqJson<{
      ok: boolean;
      snapshot_id: string;
      summary: {
        health_score: number;
        overall_status: string;
        storage_spoofed: boolean;
        ram_spoofed: boolean;
        storage_drop_percent_7d: number | null;
        whatsapp_summary_text: string;
        issues: Array<{ code: string; severity: string; action_type: string }>;
      };
    }>(baseUrl, 'POST', '/api/v1/device/diagnostics-report', {
      token: alphaDeviceToken,
      body: {
        triggered_by: 'REMOTE_COMMAND',
        collected_at: new Date().toISOString(),
        network_type: 'WIFI',
        wifi_rssi: -35,
        local_ip: '192.168.0.4',
        has_ipv4: true,
        has_ipv6: true,
        dns_ok: true,
        server_latency_ms: 18,
        download_mbps: 42.5,
        third_party_vpn_active: false,
        ram_total_mb: 4096,
        ram_free_mb: 4096,
        ram_spoofed: true,
        storage_total_mb: 1233093,
        storage_free_mb: 933337,
        storage_spoofed: true,
        uptime_sec: 123456,
        clock_skew_sec: 3,
        timezone_id: 'America/Sao_Paulo',
        is_device_owner: true,
        is_default_home: true,
        install_non_market_apps: 1,
        is_screen_on: true,
        android_version: '13',
        api_level: 25,
        launcher_version: '4.3.5',
        launcher_version_code: 40305,
        tv_app_package: 'com.global.unitviptv',
        tv_app_installed: true,
        tv_app_version: '4.22.0',
        tv_app_version_code: 42200,
        tv_app_cert_sha256: newUnitvCert,
        third_party_apps: [
          { package_name: 'com.global.unitviptv', label: 'UniTV', version_name: '4.22.0' },
        ],
        active_parasites: ['com.abupdate.fota_demo_iot'],
        firmware_compromise_signals: ['TEST_KEYS_BUILD', 'DROPPERS_IN_SYSTEM'],
        recent_events: [
          {
            ts: new Date().toISOString(),
            level: 'WARN',
            category: 'VPN',
            code: 'NO_AUTHORIZED_ENDPOINTS',
            message: 'Sem endpoint de diagnóstico na política antiga',
          },
        ],
      },
    });
    assert.equal(diagPost.status, 201);
    assert.equal(diagPost.json.data!.ok, true);
    assert.ok(diagPost.json.data!.snapshot_id);
    assert.equal(diagPost.json.data!.summary.storage_spoofed, true);
    assert.equal(diagPost.json.data!.summary.ram_spoofed, true);
    assert.equal(diagPost.json.data!.summary.overall_status, 'CRITICAL');
    assert.ok(
      (diagPost.json.data!.summary.storage_drop_percent_7d ?? 0) > 10,
      `Deve detectar vazamento de ~12.2% no disco da Fátima (obteve ${diagPost.json.data!.summary.storage_drop_percent_7d})`,
    );

    // Consulta GET /api/v1/partner/devices/:id/diagnostics (cross-tenant pelo Beta -> 404!)
    const crossDiag = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/devices/${alphaDeviceId}/diagnostics`,
      { token: betaToken },
    );
    assert.equal(crossDiag.status, 404);

    const partnerDiag = await reqJson<{
      latest_launcher_version: string;
      latest_launcher_version_code: number;
      support_fast_poll_active: boolean;
      device: {
        tv_app_cert_sha256: string | null;
        is_default_home: boolean | null;
        install_non_market_apps: number | null;
        vpn_policy: {
          cert_sha256: string;
          trusted_cert_sha256s: string[];
          diagnostic_endpoints: string[];
        } | null;
      };
      latest_snapshot: { id: string; payload: { download_mbps: number } } | null;
      latest_clean_report: { firmware_compromise_signals: string[] } | null;
      analysis: {
        health_score: number;
        overall_status: string;
        storage_spoofed: boolean;
        ram_spoofed: boolean;
        storage_drop_percent_7d: number | null;
        whatsapp_summary_text: string;
        issues: Array<{ code: string }>;
      };
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${alphaDeviceId}/diagnostics`, {
      token: alphaToken,
    });
    assert.equal(partnerDiag.status, 200);
    assert.equal(partnerDiag.json.data!.latest_launcher_version, LATEST_LAUNCHER_VERSION);
    assert.equal(partnerDiag.json.data!.latest_launcher_version_code, LATEST_LAUNCHER_VERSION_CODE);
    assert.equal(partnerDiag.json.data!.support_fast_poll_active, true);
    assert.equal(partnerDiag.json.data!.device.tv_app_cert_sha256, newUnitvCert);
    assert.equal(partnerDiag.json.data!.device.is_default_home, true);
    assert.equal(partnerDiag.json.data!.device.install_non_market_apps, 1);
    assert.equal(partnerDiag.json.data!.latest_snapshot?.payload.download_mbps, 42.5);

    // Reconciliação automática do certificado do UniTV 4.22.0 na política VPN (sem enfraquecer apps protegidos!)
    assert.equal(
      partnerDiag.json.data!.device.vpn_policy?.cert_sha256,
      newUnitvCert.toUpperCase(),
    );
    assert.ok(
      partnerDiag.json.data!.device.vpn_policy?.trusted_cert_sha256s.includes(
        newUnitvCert.toUpperCase(),
      ),
    );

    const issueCodes = new Set(partnerDiag.json.data!.analysis.issues.map((i) => i.code));
    assert.ok(issueCodes.has('STORAGE_LEAK_DETECTED'), 'Deve acusar vazamento de disco da Fátima');
    assert.ok(issueCodes.has('RAM_SPOOFED'), 'Deve acusar RAM falsificada');
    assert.ok(issueCodes.has('NO_AUTHORIZED_ENDPOINTS'), 'Deve acusar NO_AUTHORIZED_ENDPOINTS');
    assert.ok(issueCodes.has('OUTDATED_LAUNCHER'), 'Deve acusar launcher 4.3.5 < 4.4.0');
    assert.ok(issueCodes.has('PARASITES_OR_FIRMWARE_RISK'), 'Deve acusar parasitas/firmware');
    assert.ok(issueCodes.has('ANDROID_VERSION_SPOOFED'), 'Deve acusar Android 13 falso em API 25');
    assert.ok(partnerDiag.json.data!.analysis.whatsapp_summary_text.includes('Fatima'));

    // Master GET /api/v1/master/devices/:id/diagnostics também funciona e grava audit_log
    const masterDiag = await reqJson<{ analysis: { overall_status: string } }>(
      baseUrl,
      'GET',
      `/api/v1/master/devices/${alphaDeviceId}/diagnostics`,
      { token: masterToken },
    );
    assert.equal(masterDiag.status, 200);
    assert.equal(masterDiag.json.data!.analysis.overall_status, 'CRITICAL');

    // Alerta proativo: 3 heartbeats seguidos com Wi-Fi < -80 dBm gera alerta DEVICE_WEAK_WIFI
    for (let i = 0; i < 3; i++) {
      const hbWeak = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
        token: alphaDeviceToken,
        body: {
          state: 'DIRECT_OK',
          network_type: 'WIFI',
          wifi_rssi: -86,
          ram_free_mb: 512,
          storage_free_mb: 933337,
        },
      });
      assert.equal(hbWeak.status, 200);
    }
    const alerts = await app.db.query<{ category: string; status: string }>(
      `SELECT category, status FROM alerts WHERE tenant_id = ? AND device_id = ? AND status != 'RESOLVED'`,
      [alphaTenantId, alphaDeviceId],
    );
    assert.ok(
      alerts.some((a) => a.category === 'DEVICE_WEAK_WIFI'),
      '3 heartbeats com Wi-Fi < -80 dBm devem gerar alerta proativo DEVICE_WEAK_WIFI',
    );
    assert.ok(
      alerts.some((a) => a.category === 'DEVICE_CONNECTIVITY_INSTABILITY'),
      '3+ falhas de rede em 2h devem gerar alerta proativo DEVICE_CONNECTIVITY_INSTABILITY',
    );

    // Garante que proteção dos 127 apps protegidos permanece 100% inviolável (Netflix -> 422)
    const netflixBlocked = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/commands`,
      {
        token: alphaToken,
        body: {
          command_type: 'ENABLE_TV_VPN',
          payload: { package_name: 'com.netflix.ninja' },
        },
      },
    );
    assert.equal(netflixBlocked.status, 422);
    assert.equal(netflixBlocked.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');

    // Testa remoção segura da TV Box Beta (com snapshot) via deleteDeviceSafely()
    const delBeta = await reqJson<{ deleted: boolean }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/devices/${betaDeviceId}`,
      { token: betaToken },
    );
    assert.equal(delBeta.status, 200);
    assert.equal(delBeta.json.data!.deleted, true);

    // Teste unitário extra do analyzer.ts: TV Box 100% saudável retorna score 100 e overall_status OK
    const healthyAnalysis = analyzeDeviceDiagnostics({
      device: {
        id: 'dev-healthy',
        customer_name: 'Carlos',
        android_version: '11',
        api_level: 30,
        abi: 'arm64-v8a',
        ram_mb: 2048,
        storage_total_mb: 16384,
        storage_free_mb: 9200,
        launcher_version: '5.0.0',
        tv_app_package: 'com.partner.tv',
        tv_app_version: '2.0.0',
        online_status: 'ONLINE',
        vpn_status: 'OFF',
        direct_ok: true,
        launcher_locked: false,
        is_default_home: true,
        install_non_market_apps: 1,
        last_seen_at: new Date().toISOString(),
      },
      capabilities: { is_device_owner: true, has_vpn_service: true, supports_per_app_vpn: true },
      license: { status: 'ACTIVE' },
      recentHeartbeats: [
        {
          state: 'DIRECT_OK',
          network_type: 'ETHERNET',
          wifi_rssi: null,
          ram_free_mb: 980,
          storage_free_mb: 9200,
          reported_at: new Date().toISOString(),
        },
      ],
    });
    assert.equal(healthyAnalysis.overall_status, 'OK');
    assert.equal(healthyAnalysis.health_score, 100);
    assert.equal(healthyAnalysis.issues.length, 0);

    // [Regressão #281 item 1] Master disparando INSTALL_APK_REMOTE com update_launcher_self: true resolve apk_url oficial sem falhar SSRF
    const masterSelfUpdate = await reqJson<{
      id: string;
      command_type: string;
      signature: string;
      payload: {
        apk_url: string;
        package_name: string;
        app_name: string;
        set_as_primary: boolean;
        auto_open: boolean;
        sha256: string | null;
        cert_sha256: string | null;
      };
    }>(baseUrl, 'POST', `/api/v1/master/devices/${alphaDeviceId}/commands`, {
      token: masterToken,
      body: {
        command_type: 'INSTALL_APK_REMOTE',
        payload: { update_launcher_self: true, auto_open: true },
      },
    });
    assert.equal(masterSelfUpdate.status, 201);
    assert.equal(masterSelfUpdate.json.data!.command_type, 'INSTALL_APK_REMOTE');
    assert.ok(masterSelfUpdate.json.data!.signature.length >= 64);
    assert.equal(masterSelfUpdate.json.data!.payload.apk_url, `${baseUrl}/tv`);
    assert.equal(masterSelfUpdate.json.data!.payload.package_name, 'com.newlauncher.tv');
    assert.equal(masterSelfUpdate.json.data!.payload.app_name, 'NewLauncher TV');
    assert.equal(masterSelfUpdate.json.data!.payload.set_as_primary, false);
    assert.equal(masterSelfUpdate.json.data!.payload.auto_open, false);
    assert.equal(masterSelfUpdate.json.data!.payload.sha256, null);
    assert.equal(masterSelfUpdate.json.data!.payload.cert_sha256, null);

    // [Regressão #281 item 2] LICENSE_INACTIVE sem trava retorna action_type = SYNC_CONFIG (e LAUNCHER_LOCKED retorna UNLOCK_LAUNCHER)
    const expiredLicenseAnalysis = analyzeDeviceDiagnostics({
      device: {
        id: 'dev-expired-lic',
        launcher_version: '5.0.0',
        tv_app_package: 'com.partner.tv',
        online_status: 'ONLINE',
        direct_ok: true,
        launcher_locked: false,
        last_seen_at: new Date().toISOString(),
      },
      license: { status: 'EXPIRED' },
    });
    const licIssue = expiredLicenseAnalysis.issues.find((i) => i.code === 'LICENSE_INACTIVE');
    assert.ok(licIssue, 'Deve gerar issue LICENSE_INACTIVE');
    assert.equal(licIssue!.action_type, 'SYNC_CONFIG');
    assert.equal(licIssue!.action_label, 'Sincronizar licença');

    const lockedAnalysis = analyzeDeviceDiagnostics({
      device: {
        id: 'dev-locked',
        launcher_version: '5.0.0',
        tv_app_package: 'com.partner.tv',
        online_status: 'ONLINE',
        direct_ok: true,
        launcher_locked: true,
        last_seen_at: new Date().toISOString(),
      },
      license: { status: 'ACTIVE' },
    });
    const lockIssue = lockedAnalysis.issues.find((i) => i.code === 'LAUNCHER_LOCKED');
    assert.ok(lockIssue, 'Deve gerar issue LAUNCHER_LOCKED');
    assert.equal(lockIssue!.action_type, 'UNLOCK_LAUNCHER');

    // [Regressão P0] HEAD /api/v1/health e qualquer rota GET devem responder 200 OK a HEAD (RFC 9110)
    const headHealth = await fetch(`${baseUrl}/api/v1/health`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    const headPixMeta = await fetch(`${baseUrl}/api/v1/public/pix-app/meta`, { method: 'HEAD' });
    assert.equal(headPixMeta.status, 200);
  });
});
