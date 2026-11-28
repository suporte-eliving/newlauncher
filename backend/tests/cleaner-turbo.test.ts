import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  buildDeviceCleanerPolicyPayload,
  FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES,
  loadSecurityPolicy,
  ON_DEVICE_CLEANER_POLICY,
} from '../src/config/security-policy.js';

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
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T> }> {
  const headers: Record<string, string> = {};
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

const EXPECTED_NEW_THREAT_PACKAGES = [
  'com.adups.fota.sysoper',
  'com.redstone.ota',
  'com.fw.upgrade',
  'com.rockchip.update',
  'com.softwinner.update',
  'com.honeygain.make.money',
  'com.earnapp.android',
  'com.peer2profit.app',
  'com.packetstream.app',
  'com.iproyal.pawns',
  'com.repocket.app',
  'com.traffmonetizer.app',
  'com.badbox.proxy',
  'com.vo1d.service',
  'com.es.file.explorer',
  'com.xunlei.downloadprovider',
  'com.appshare.market',
  'com.droid.box.booster',
  'com.super.cleaner.tv',
  'com.ram.booster.pro',
] as const;

const EXPECTED_NEW_RISK_PREFIXES = [
  'com.redstone.',
  'com.honeygain.',
  'com.earnapp.',
  'com.peer2profit.',
  'com.packetstream.',
  'com.iproyal.',
  'com.repocket.',
  'com.traffmonetizer.',
  'com.xunlei.',
  'com.appshare.',
  'com.badbox.',
  'com.vo1d.',
] as const;

describe('Limpar TV Turbo v4.1 — Política Anti-Vírus TV Box, Modo Fábrica Enxuto e Persistência White Label', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let betaToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-cleaner-turbo-v41-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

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

  it('1) Contrato security-policy.json e ON_DEVICE_CLEANER_POLICY v4.1.0 sem duplicata WebView e com base BadBox/Vo1d/proxy completa', () => {
    const contractsDir = path.resolve(process.cwd(), '..', 'contracts');
    const loadedPolicy = loadSecurityPolicy(contractsDir);

    assert.equal(ON_DEVICE_CLEANER_POLICY.policy_version, '4.1.0');
    assert.equal(loadedPolicy.on_device_cleaner_policy?.policy_version, '4.1.0');

    // Lista anti-brick sem duplicatas e com ambos os WebViews do sistema
    const antiBrick = loadedPolicy.firmware_protected_anti_brick_packages;
    assert.equal(
      new Set(antiBrick).size,
      antiBrick.length,
      'firmware_protected_anti_brick_packages não pode conter pacotes duplicados',
    );
    assert.ok(antiBrick.includes('com.android.webview'));
    assert.ok(antiBrick.includes('com.google.android.webview'));
    assert.deepEqual(antiBrick, [...FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES]);

    // Novos campos retrocompatíveis presentes com defaults seguros
    const cleaner = loadedPolicy.on_device_cleaner_policy!;
    assert.equal(cleaner.keep_standard_streaming_apps, true);
    assert.equal(cleaner.auto_boost_ram_on_tv_launch, true);
    assert.equal(cleaner.auto_boost_ram_on_boot, true);
    assert.equal(cleaner.detect_hidden_iconless_apps, true);
    assert.equal(cleaner.realtime_package_shield, true);
    assert.deepEqual(cleaner.allowed_front_shortcut_packages, []);

    // Todas as novas assinaturas BadBox / BadBox 2.0 / Triada / Vo1d / OTA / proxy SDK presentes
    for (const pkg of EXPECTED_NEW_THREAT_PACKAGES) {
      assert.ok(
        cleaner.known_malware_and_risk_packages.includes(pkg),
        `Pacote de risco ausente em contracts/security-policy.json: ${pkg}`,
      );
      assert.ok(
        ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages.includes(pkg),
        `Pacote de risco ausente em ON_DEVICE_CLEANER_POLICY: ${pkg}`,
      );
    }

    for (const prefix of EXPECTED_NEW_RISK_PREFIXES) {
      assert.ok(
        cleaner.known_risk_prefixes.includes(prefix),
        `Prefixo de risco ausente em contracts/security-policy.json: ${prefix}`,
      );
      assert.ok(
        ON_DEVICE_CLEANER_POLICY.known_risk_prefixes.includes(prefix),
        `Prefixo de risco ausente em ON_DEVICE_CLEANER_POLICY: ${prefix}`,
      );
    }
  });

  it('2) buildDeviceCleanerPolicyPayload — Modo Fábrica Enxuto (keep_standard_streaming_apps=false) vs Modo Padrão Seguro (true)', () => {
    const contractsDir = path.resolve(process.cwd(), '..', 'contracts');
    const policy = loadSecurityPolicy(contractsDir);

    // 2a) Modo Fábrica Enxuto (keep_standard_streaming_apps = false):
    // preserva APENAS anti-brick + NewLauncher + app de TV autorizado + atalhos escolhidos pelo revendedor
    const leanPayload = buildDeviceCleanerPolicyPayload(policy, ['com.revendedor.tvpro'], {
      keep_standard_streaming_apps: false,
      auto_boost_ram_on_tv_launch: true,
      auto_boost_ram_on_boot: false,
      allowed_front_shortcut_packages: [
        'com.google.android.youtube.tv',
        'internal://clean',
        'internal://more_apps',
        'com.globo.globotv',
      ],
    });

    assert.equal(leanPayload.policy_version, '4.1.0');
    assert.equal(leanPayload.keep_standard_streaming_apps, false);
    assert.equal(leanPayload.auto_boost_ram_on_tv_launch, true);
    assert.equal(leanPayload.auto_boost_ram_on_boot, false);
    assert.equal(leanPayload.detect_hidden_iconless_apps, true);
    assert.equal(leanPayload.realtime_package_shield, true);

    assert.deepEqual(leanPayload.allowed_front_shortcut_packages, [
      'com.google.android.youtube.tv',
      'com.globo.globotv',
    ]);

    // Deve preservar anti-brick, NewLauncher, app de TV autorizado e atalhos escolhidos
    assert.ok(leanPayload.safe_whitelist_packages.includes('android'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.android.settings'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.android.webview'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.google.android.webview'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.newlauncher.tv'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.revendedor.tvpro'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.google.android.youtube.tv'));
    assert.ok(leanPayload.safe_whitelist_packages.includes('com.globo.globotv'));

    // NÃO deve incluir streamings padrão não escolhidos pelo revendedor
    assert.equal(leanPayload.safe_whitelist_packages.includes('com.netflix.ninja'), false);
    assert.equal(leanPayload.safe_whitelist_packages.includes('com.netflix.mediaclient'), false);
    assert.equal(leanPayload.safe_whitelist_packages.includes('com.spotify.tv.android'), false);
    assert.equal(leanPayload.safe_whitelist_packages.includes('com.spotify.music'), false);
    assert.equal(leanPayload.safe_whitelist_packages.includes('com.disney.disneyplus'), false);
    assert.equal(
      leanPayload.safe_whitelist_packages.includes('com.amazon.amazonvideo.livingroom'),
      false,
    );

    // 2b) Modo Padrão Seguro (keep_standard_streaming_apps = true):
    // preserva streamings padrão + anti-brick + app TV + atalhos escolhidos
    const standardPayload = buildDeviceCleanerPolicyPayload(policy, ['com.revendedor.tvpro'], {
      keep_standard_streaming_apps: true,
      allowed_front_shortcut_packages: ['com.custom.resellerhelper'],
    });

    assert.equal(standardPayload.keep_standard_streaming_apps, true);
    assert.equal(standardPayload.auto_boost_ram_on_tv_launch, true);
    assert.equal(standardPayload.auto_boost_ram_on_boot, true);
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.netflix.ninja'));
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.spotify.tv.android'));
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.google.android.youtube.tv'));
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.revendedor.tvpro'));
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.custom.resellerhelper'));
    assert.ok(standardPayload.safe_whitelist_packages.includes('com.google.android.webview'));
    assert.ok(standardPayload.known_risk_packages.includes('com.badbox.proxy'));
    assert.ok(standardPayload.known_risk_packages.includes('com.vo1d.service'));
    assert.ok(standardPayload.known_risk_prefixes.includes('com.honeygain.'));
  });

  it('3) Salvar preferências do Limpar TV no White Label SEM consumir crédito/cota e entregar em GET /api/v1/device/config', async () => {
    // 3a) Lista perfil ativo inicial do revendedor BetaStream
    const profilesRes = await reqJson<
      Array<{
        id: string;
        name: string;
        display_brand: string;
        cleaner_keep_standard_streaming: boolean;
        cleaner_auto_boost_on_tv_launch: boolean;
        cleaner_auto_boost_on_boot: boolean;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/profiles', { token: betaToken });
    assert.equal(profilesRes.status, 200);
    assert.ok((profilesRes.json.data?.length ?? 0) >= 1);
    const activeProfile = profilesRes.json.data![0]!;
    assert.equal(activeProfile.cleaner_keep_standard_streaming, true);
    assert.equal(activeProfile.cleaner_auto_boost_on_tv_launch, true);
    assert.equal(activeProfile.cleaner_auto_boost_on_boot, true);

    // 3b) Prévia de custo (Blindagem #2) garante 0 crédito e 0 cota ao alterar somente preferências do Limpar TV
    const previewRes = await reqJson<{
      image_changed: boolean;
      app_changed: boolean;
      free_image_will_be_used: boolean;
      free_app_will_be_used: boolean;
      credits_required: number;
    }>(baseUrl, 'POST', '/api/v1/partner/white-label/preview-cost', {
      token: betaToken,
      body: {
        profile_id: activeProfile.id,
        cleaner_keep_standard_streaming: false,
        cleaner_auto_boost_on_tv_launch: true,
        cleaner_auto_boost_on_boot: false,
      },
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.json.data?.image_changed, false);
    assert.equal(previewRes.json.data?.app_changed, false);
    assert.equal(previewRes.json.data?.free_image_will_be_used, false);
    assert.equal(previewRes.json.data?.free_app_will_be_used, false);
    assert.equal(previewRes.json.data?.credits_required, 0);

    // 3c) Atualiza via PATCH /api/v1/partner/profiles/:id com common_apps e preferências do Limpar TV (ZERO consumo de cota/crédito!)
    const patchRes = await reqJson<{
      id: string;
      cleaner_keep_standard_streaming: boolean;
      cleaner_auto_boost_on_tv_launch: boolean;
      cleaner_auto_boost_on_boot: boolean;
      theme: Record<string, unknown>;
      quota_consumption: {
        free_image_consumed: number;
        free_app_consumed: number;
        credits_consumed: number;
      };
    }>(baseUrl, 'PATCH', `/api/v1/partner/profiles/${activeProfile.id}`, {
      token: betaToken,
      body: {
        cleaner_keep_standard_streaming: false,
        cleaner_auto_boost_on_tv_launch: true,
        cleaner_auto_boost_on_boot: false,
        common_apps: ['com.liskovsoft.smarttubetv'],
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.data?.cleaner_keep_standard_streaming, false);
    assert.equal(patchRes.json.data?.cleaner_auto_boost_on_tv_launch, true);
    assert.equal(patchRes.json.data?.cleaner_auto_boost_on_boot, false);
    assert.equal(patchRes.json.data?.theme.cleaner_keep_standard_streaming, false);
    assert.equal(patchRes.json.data?.theme.cleaner_auto_boost_on_tv_launch, true);
    assert.equal(patchRes.json.data?.theme.cleaner_auto_boost_on_boot, false);
    assert.equal(patchRes.json.data?.quota_consumption.free_image_consumed, 0);
    assert.equal(patchRes.json.data?.quota_consumption.free_app_consumed, 0);
    assert.equal(patchRes.json.data?.quota_consumption.credits_consumed, 0);

    // 3d) Provisiona um cliente + app de TV + dispositivo vinculado ao revendedor BetaStream
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'Cliente Limpar Turbo', phone: '+5511988887766' },
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.json.data!.id;

    const tvAppRes = await reqJson<{ id: string; package_name: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: betaToken,
        body: {
          name: 'BetaTV Turbo Player',
          package_name: 'com.betastream.turboplayer',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          default_vpn_eligible: true,
        },
      },
    );
    assert.equal(tvAppRes.status, 201);

    const tokenRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: betaToken,
        body: {
          customer_id: customerId,
          tv_app_id: tvAppRes.json.data!.id,
          plan_type: 'MONTHLY',
        },
      },
    );
    assert.equal(tokenRes.status, 201);

    const enrollRes = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokenRes.json.data!.enrollment_token,
          device_public_key: 'ed25519_beta_cleaner_turbo_pub_key_123456',
          wg_public_key: 'wg_beta_cleaner_turbo_pub_key_123456',
          hardware: { manufacturer: 'Rockchip', model: 'MXQ Pro 4K', android_version: '11', api_level: 30 },
        },
      },
    );
    assert.equal(enrollRes.status, 201);
    const deviceToken = enrollRes.json.data!.device_token;

    // 3e) GET /api/v1/device/config entrega flags do Limpar TV + pacotes escolhidos + novas assinaturas BadBox/Vo1d/proxy
    const cfgRes = await reqJson<{
      cleaner_policy: {
        policy_version: string;
        strict_safe_only_default: boolean;
        always_preserve_authorized_tv_app: boolean;
        keep_standard_streaming_apps: boolean;
        auto_boost_ram_on_tv_launch: boolean;
        auto_boost_ram_on_boot: boolean;
        detect_hidden_iconless_apps: boolean;
        realtime_package_shield: boolean;
        allowed_front_shortcut_packages: string[];
        safe_whitelist_packages: string[];
        known_risk_packages: string[];
        known_risk_prefixes: string[];
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgRes.status, 200);

    const cp = cfgRes.json.data!.cleaner_policy;
    assert.equal(cp.policy_version, '4.1.0');
    assert.equal(cp.keep_standard_streaming_apps, false);
    assert.equal(cp.auto_boost_ram_on_tv_launch, true);
    assert.equal(cp.auto_boost_ram_on_boot, false);
    assert.equal(cp.detect_hidden_iconless_apps, true);
    assert.equal(cp.realtime_package_shield, true);

    // Atalho padrão YouTube + common_apps escolhido preservados; atalhos internos excluídos de allowed_front_shortcut_packages
    assert.ok(cp.allowed_front_shortcut_packages.includes('com.google.android.youtube.tv'));
    assert.ok(cp.allowed_front_shortcut_packages.includes('com.liskovsoft.smarttubetv'));
    assert.equal(cp.allowed_front_shortcut_packages.includes('internal://clean'), false);
    assert.equal(cp.allowed_front_shortcut_packages.includes('internal://more_apps'), false);

    // Modo Fábrica Enxuto preserva anti-brick + app TV + atalhos escolhidos, sem Netflix/Spotify não escolhidos
    assert.ok(cp.safe_whitelist_packages.includes('com.betastream.turboplayer'));
    assert.ok(cp.safe_whitelist_packages.includes('com.google.android.youtube.tv'));
    assert.ok(cp.safe_whitelist_packages.includes('com.liskovsoft.smarttubetv'));
    assert.ok(cp.safe_whitelist_packages.includes('com.android.webview'));
    assert.ok(cp.safe_whitelist_packages.includes('com.google.android.webview'));
    assert.ok(cp.safe_whitelist_packages.includes('com.newlauncher.tv'));
    assert.equal(cp.safe_whitelist_packages.includes('com.netflix.ninja'), false);
    assert.equal(cp.safe_whitelist_packages.includes('com.spotify.tv.android'), false);

    // Novas ameaças BadBox / Vo1d / proxy SDK presentes no payload enviado à TV Box
    assert.ok(cp.known_risk_packages.includes('com.badbox.proxy'));
    assert.ok(cp.known_risk_packages.includes('com.vo1d.service'));
    assert.ok(cp.known_risk_packages.includes('com.honeygain.make.money'));
    assert.ok(cp.known_risk_packages.includes('com.adups.fota.sysoper'));
    assert.ok(cp.known_risk_packages.includes('com.redstone.ota'));
    assert.ok(cp.known_risk_prefixes.includes('com.badbox.'));
    assert.ok(cp.known_risk_prefixes.includes('com.vo1d.'));
    assert.ok(cp.known_risk_prefixes.includes('com.honeygain.'));

    // 3f) Alterna via PUT /api/v1/partner/white-label de volta para auto_boost_on_boot=true sem consumir crédito/cota
    const putRes = await reqJson<{
      cleaner_keep_standard_streaming: boolean;
      cleaner_auto_boost_on_tv_launch: boolean;
      cleaner_auto_boost_on_boot: boolean;
      quota_consumption: {
        free_image_consumed: number;
        free_app_consumed: number;
        credits_consumed: number;
      };
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: betaToken,
      body: {
        cleaner_keep_standard_streaming: false,
        cleaner_auto_boost_on_tv_launch: true,
        cleaner_auto_boost_on_boot: true,
      },
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.data?.cleaner_auto_boost_on_boot, true);
    assert.equal(putRes.json.data?.quota_consumption.free_image_consumed, 0);
    assert.equal(putRes.json.data?.quota_consumption.free_app_consumed, 0);
    assert.equal(putRes.json.data?.quota_consumption.credits_consumed, 0);

    const cfgAfterPut = await reqJson<{
      cleaner_policy: {
        keep_standard_streaming_apps: boolean;
        auto_boost_ram_on_tv_launch: boolean;
        auto_boost_ram_on_boot: boolean;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgAfterPut.status, 200);
    assert.equal(cfgAfterPut.json.data?.cleaner_policy.keep_standard_streaming_apps, false);
    assert.equal(cfgAfterPut.json.data?.cleaner_policy.auto_boost_ram_on_tv_launch, true);
    assert.equal(cfgAfterPut.json.data?.cleaner_policy.auto_boost_ram_on_boot, true);
  });
});
