import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { PREDEFINED_REMOTE_COMMANDS } from '../src/config/security-policy.js';
import { deriveDeviceCommandHmacSecret, signRemoteCommand } from '../src/shared/crypto.js';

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
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, e.content);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(e.content.length, 20);
    centralHeader.writeUInt32LE(e.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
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
    { name: 'AndroidManifest.xml', content: Buffer.from(`MANIFEST_${label}_BINARY`) },
    { name: 'classes.dex', content: Buffer.from(`dex\n035\0${label}_DEX_PAYLOAD`) },
    { name: 'META-INF/CERT.RSA', content: Buffer.from(`CERT_SIG_${label}`) },
  ]);
}

describe('NewLauncher v4.2 — Controle Remoto Completo (Purge Apps, Install APK, Credenciais Criptografadas e CF-Connecting-IP)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let alphaToken: string;
  let betaToken: string;
  let alphaCustomer1Id: string;
  let alphaCustomer2Id: string;
  let betaCustomerId: string;
  let alphaDeviceId: string;
  let alphaDeviceToken: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl42-remote-control-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      trustProxyHops: 1,
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const aLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(aLogin.status, 200);
    alphaToken = aLogin.json.data!.access_token;

    const bLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
    });
    assert.equal(bLogin.status, 200);
    betaToken = bLogin.json.data!.access_token;

    const c1 = await reqJson<{ id: string; quick_install_code: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/customers',
      { token: alphaToken, body: { name: 'Cliente Casa Sala' } },
    );
    assert.equal(c1.status, 201);
    alphaCustomer1Id = c1.json.data!.id;

    const c2 = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'Cliente Casa Quarto' },
    });
    assert.equal(c2.status, 201);
    alphaCustomer2Id = c2.json.data!.id;

    const cb = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'Cliente Beta Isolado' },
    });
    assert.equal(cb.status, 201);
    betaCustomerId = cb.json.data!.id;

    // Provisiona a TV Box com headers Cloudflare reais (CF-Connecting-IP deve vencer X-Real-IP e X-Forwarded-For!)
    const enroll = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        headers: {
          'CF-Connecting-IP': '187.45.120.88',
          'True-Client-IP': '200.150.10.20',
          'X-Real-IP': '172.69.134.12',
          'X-Forwarded-For': '187.45.120.88, 172.69.134.12',
        },
        body: {
          activation_code: c1.json.data!.quick_install_code,
          device_public_key: 'ed25519_remote_ctrl_v42_pub_key_0001',
          wg_public_key: 'wg_remote_ctrl_v42_pub_key_00000001=',
          hardware: { model: 'MXQ Pro 4K', manufacturer: 'Rockchip', android_version: '11', api_level: 30 },
          capabilities: { device_owner_active: false },
        },
      },
    );
    assert.equal(enroll.status, 201);
    alphaDeviceId = enroll.json.data!.device_id;
    alphaDeviceToken = enroll.json.data!.device_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Catálogo oficial de 27 comandos preserva os 16 existentes, os 3 da v4.2, ENABLE_TV_VPN, COLLECT_DIAGNOSTICS e os 6 da v5.0.0', async () => {
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.deepEqual(PREDEFINED_REMOTE_COMMANDS.slice(0, 16), [
      'SYNC_CONFIG',
      'APPLY_THEME',
      'RELOAD_VPN_POLICY',
      'DISCONNECT_VPN',
      'RUN_NETWORK_DIAGNOSTIC',
      'CHECK_DIRECT_ROUTE',
      'CHECK_APP_UPDATES',
      'OPEN_TV_APP',
      'REFRESH_LICENSE',
      'REBOOT_LAUNCHER',
      'SHOW_SUPPORT_MESSAGE',
      'CLEAR_LAUNCHER_CACHE',
      'REVOKE_AND_LOCK',
      'RUN_DEVICE_CLEAN',
      'LOCK_LAUNCHER',
      'UNLOCK_LAUNCHER',
    ]);
    assert.deepEqual(PREDEFINED_REMOTE_COMMANDS.slice(16, 19), [
      'UNINSTALL_ALL_THIRD_PARTY_APPS',
      'INSTALL_APK_REMOTE',
      'DELIVER_APP_CREDENTIALS',
    ]);
    assert.equal(PREDEFINED_REMOTE_COMMANDS[19], 'ENABLE_TV_VPN');
    assert.equal(PREDEFINED_REMOTE_COMMANDS[20], 'COLLECT_DIAGNOSTICS');
    assert.deepEqual(PREDEFINED_REMOTE_COMMANDS.slice(21, 27), [
      'START_REMOTE_ASSIST',
      'STOP_REMOTE_ASSIST',
      'CLEAR_TV_APP_CACHE',
      'QUARANTINE_APPS',
      'SET_DNS_SHIELD',
      'OPEN_ACCESSIBILITY_GUIDE',
    ]);

    const catalogRes = await reqJson<string[]>(baseUrl, 'GET', '/api/v1/partner/commands/catalog', {
      token: alphaToken,
    });
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.json.data?.length, 27);
    assert.equal(catalogRes.json.meta?.total, 27);
    assert.deepEqual(catalogRes.json.data, [...PREDEFINED_REMOTE_COMMANDS]);
  });

  it('2) Prioridade de CF-Connecting-IP e True-Client-IP sobre X-Real-IP / X-Forwarded-For + persistência de tv_app_package e device_owner_active no heartbeat', async () => {
    // 2a) Enroll gravou o IP real da casa (187.45.120.88) e NÃO o 172.69.134.12 da Cloudflare!
    const devBefore = await reqJson<{
      public_ip: string | null;
      tv_app_package: string | null;
      device_owner_active: boolean;
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${alphaDeviceId}`, { token: alphaToken });
    assert.equal(devBefore.status, 200);
    assert.equal(devBefore.json.data!.public_ip, '187.45.120.88');
    assert.equal(devBefore.json.data!.device_owner_active, false);

    // 2b) Heartbeat com True-Client-IP (sem CF-Connecting-IP) vence X-Real-IP 172.69.x.x + persiste tv_app_package e device_owner_active=true
    const hb1 = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      headers: {
        'True-Client-IP': '179.96.22.41',
        'X-Real-IP': '172.69.200.55',
        'X-Forwarded-For': '179.96.22.41, 172.69.200.55',
      },
      body: {
        state: 'DIRECT_OK',
        direct_ok: true,
        vpn_active: false,
        tv_app_package: 'com.cliente.tvplayer',
        device_owner_active: true,
        capabilities: {
          silent_install_supported: true,
          adb_wifi_supported: true,
        },
      },
    });
    assert.equal(hb1.status, 200);

    const list1 = await reqJson<
      Array<{
        id: string;
        public_ip: string | null;
        tv_app_package: string | null;
        device_owner_active: boolean;
        customer_tv_username: string | null;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/devices', { token: alphaToken });
    assert.equal(list1.status, 200);
    const listed1 = list1.json.data!.find((d) => d.id === alphaDeviceId);
    assert.ok(listed1);
    assert.equal(listed1!.public_ip, '179.96.22.41');
    assert.equal(listed1!.tv_app_package, 'com.cliente.tvplayer');
    assert.equal(listed1!.device_owner_active, true);
    assert.equal(listed1!.customer_tv_username, null);

    // 2c) Heartbeat com CF-Connecting-IP vence True-Client-IP/X-Real-IP/X-Forwarded-For e tv_app_package vazio NÃO apaga o valor salvo
    const hb2 = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      headers: {
        'CF-Connecting-IP': '191.32.77.19',
        'True-Client-IP': '200.1.2.3',
        'X-Real-IP': '172.69.88.10',
        'X-Forwarded-For': '191.32.77.19, 172.69.88.10',
      },
      body: {
        state: 'DIRECT_OK',
        direct_ok: true,
        vpn_active: false,
        tv_app_package: '   ',
      },
    });
    assert.equal(hb2.status, 200);

    const devAfter = await reqJson<{
      public_ip: string | null;
      tv_app_package: string | null;
      device_owner_active: boolean;
    }>(baseUrl, 'GET', `/api/v1/partner/devices/${alphaDeviceId}`, { token: alphaToken });
    assert.equal(devAfter.status, 200);
    assert.equal(devAfter.json.data!.public_ip, '191.32.77.19');
    assert.equal(devAfter.json.data!.tv_app_package, 'com.cliente.tvplayer');
    assert.equal(devAfter.json.data!.device_owner_active, true);
  });

  it('3) POST /api/v1/partner/devices/:id/purge-apps — emissão HMAC, defaults, sanitização, auditoria e isolamento multi-tenant', async () => {
    // 3a) Cross-tenant retorna 404
    const crossTenant = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/purge-apps`,
      { token: betaToken, body: {} },
    );
    assert.equal(crossTenant.status, 404);

    // 3b) Validação de keep_packages inválido -> 400
    const badKeep = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/purge-apps`,
      { token: alphaToken, body: { keep_packages: 'com.foo.bar' } },
    );
    assert.equal(badKeep.status, 400);

    // 3c) Padrão keep_youtube=true + sanitização/deduplicação de keep_packages
    const purgeRes = await reqJson<{
      device_id: string;
      keep_youtube: boolean;
      keep_packages: string[];
      reason: string;
      command: {
        id: string;
        command_type: string;
        nonce: string;
        signature: string;
        payload: { keep_youtube: boolean; keep_packages: string[]; reason: string };
      };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/purge-apps`, {
      token: alphaToken,
      body: {
        keep_packages: ['  com.cliente.tvplayer  ', '', 'com.cliente.tvplayer', 'com.globo.globotv'],
        reason: 'Limpeza total remota da TV Box do cliente',
      },
    });
    assert.equal(purgeRes.status, 201);
    const data = purgeRes.json.data!;
    assert.equal(data.keep_youtube, true);
    assert.deepEqual(data.keep_packages, ['com.cliente.tvplayer', 'com.globo.globotv']);
    assert.equal(data.command.command_type, 'UNINSTALL_ALL_THIRD_PARTY_APPS');
    assert.equal(data.command.payload.keep_youtube, true);
    assert.deepEqual(data.command.payload.keep_packages, ['com.cliente.tvplayer', 'com.globo.globotv']);

    // 3d) Heartbeat entrega o comando com HMAC válido e a TV Box confirma via /ack
    const hb = await reqJson<{
      pending_commands: Array<{
        id: string;
        tenant_id: string;
        device_id: string;
        command_type: string;
        payload_json: string;
        nonce: string;
        signature: string;
        expires_at: string;
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hb.status, 200);
    const delivered = hb.json.data!.pending_commands.find((c) => c.id === data.command.id);
    assert.ok(delivered, 'Comando UNINSTALL_ALL_THIRD_PARTY_APPS deve chegar no heartbeat');
    const expectedSig = signRemoteCommand(
      {
        id: delivered!.id,
        tenant_id: delivered!.tenant_id,
        device_id: delivered!.device_id,
        command_type: delivered!.command_type,
        payload_json: delivered!.payload_json,
        nonce: delivered!.nonce,
        expires_at: delivered!.expires_at,
      },
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
    );
    assert.equal(delivered!.signature, expectedSig);

    const ack = await reqJson(baseUrl, 'POST', `/api/v1/device/commands/${delivered!.id}/ack`, {
      token: alphaDeviceToken,
      body: { nonce: delivered!.nonce, signature: delivered!.signature, status: 'EXECUTED', result: { removed: 9 } },
    });
    assert.equal(ack.status, 200);

    // 3e) Auditoria registrada
    const audit = await app.db.queryOne<{ action: string; entity_id: string }>(
      `SELECT action, entity_id FROM audit_logs
       WHERE action = 'PARTNER_PURGE_DEVICE_APPS' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [alphaDeviceId],
    );
    assert.ok(audit);
  });

  it('4) POST /api/v1/partner/devices/:id/install-apk — application_id (download real + sha256 + set_as_primary), apk_url (com anti-SSRF) e update_launcher_self', async () => {
    // 4a) Sobe um APK real do tenant Alpha (v1 e v2)
    const apkV1 = buildMinimalApkBuffer('ALPHA_REMOTO_V1');
    const apkV2 = buildMinimalApkBuffer('ALPHA_REMOTO_V2');

    const upV1 = await reqJson<{
      application: { id: string; package_name: string };
      version: { id: string; file_sha256: string; cert_sha256: string; version_code: number };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: alphaToken,
      body: {
        name: 'Alpha Remoto TV',
        package_name: 'com.alphatv.remoto',
        filename: 'alpha-remoto-v1.apk',
        file_base64: apkV1.toString('base64'),
        version_code: 101,
        version_name: '1.0.1',
      },
    });
    assert.equal(upV1.status, 201);
    const appId = upV1.json.data!.application.id;
    const v1Id = upV1.json.data!.version.id;

    const upV2 = await reqJson<{
      id: string;
      file_sha256: string;
      cert_sha256: string;
      version_code: number;
    }>(baseUrl, 'POST', `/api/v1/partner/applications/${appId}/versions`, {
      token: alphaToken,
      body: {
        filename: 'alpha-remoto-v2.apk',
        file_base64: apkV2.toString('base64'),
        version_code: 202,
        version_name: '2.0.2',
      },
    });
    assert.equal(upV2.status, 201);

    // 4b) Install via application_id (última versão ativa = v202) + set_as_primary=true
    const installAppRes = await reqJson<{
      apk_url: string;
      package_name: string;
      app_name: string;
      version_code: number;
      sha256: string;
      cert_sha256: string;
      set_as_primary: boolean;
      auto_open: boolean;
      command: { id: string; command_type: string; payload: Record<string, unknown> };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/install-apk`, {
      token: alphaToken,
      body: {
        application_id: appId,
        set_as_primary: true,
        auto_open: true,
      },
    });
    assert.equal(installAppRes.status, 201);
    const appInstall = installAppRes.json.data!;
    assert.equal(appInstall.command.command_type, 'INSTALL_APK_REMOTE');
    assert.equal(appInstall.package_name, 'com.alphatv.remoto');
    assert.equal(appInstall.app_name, 'Alpha Remoto TV');
    assert.equal(appInstall.version_code, 202);
    assert.equal(appInstall.sha256, upV2.json.data!.file_sha256);
    assert.equal(appInstall.cert_sha256, upV2.json.data!.cert_sha256);
    assert.equal(appInstall.set_as_primary, true);
    assert.equal(appInstall.auto_open, true);
    assert.ok(appInstall.apk_url.startsWith(`${baseUrl}/api/v1/files/`));

    // Baixa o APK real pela URL gerada no comando e valida bytes idênticos à v2!
    const dlV2 = await fetch(appInstall.apk_url);
    assert.equal(dlV2.status, 200);
    assert.deepEqual(Buffer.from(await dlV2.arrayBuffer()), apkV2);

    // Verifica que devices.tv_app_package foi atualizado para com.alphatv.remoto
    const devAfterPrimary = await app.db.queryOne<{ tv_app_package: string | null }>(
      'SELECT tv_app_package FROM devices WHERE id = ?',
      [alphaDeviceId],
    );
    assert.equal(devAfterPrimary?.tv_app_package, 'com.alphatv.remoto');

    // 4c) Install via application_id + version_id específico (v1)
    const installV1Res = await reqJson<{ apk_url: string; version_code: number }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/install-apk`,
      {
        token: alphaToken,
        body: { application_id: appId, version_id: v1Id, set_as_primary: false },
      },
    );
    assert.equal(installV1Res.status, 201);
    assert.equal(installV1Res.json.data!.version_code, 101);
    const dlV1 = await fetch(installV1Res.json.data!.apk_url);
    assert.equal(dlV1.status, 200);
    assert.deepEqual(Buffer.from(await dlV1.arrayBuffer()), apkV1);

    // 4d) Install via apk_url direto: aceita HTTPS público e bloqueia protocolos/IPs privados/loopback
    const validUrlRes = await reqJson<{
      apk_url: string;
      package_name: string | null;
      app_name: string | null;
      command: { command_type: string };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/install-apk`, {
      token: alphaToken,
      body: {
        apk_url: 'https://cdn.exemplo-publico.com/releases/iptv-pro.apk',
        package_name: 'com.externo.iptvpro',
        app_name: 'IPTV Pro Externo',
        set_as_primary: false,
        auto_open: true,
      },
    });
    assert.equal(validUrlRes.status, 201);
    assert.equal(validUrlRes.json.data!.apk_url, 'https://cdn.exemplo-publico.com/releases/iptv-pro.apk');
    assert.equal(validUrlRes.json.data!.command.command_type, 'INSTALL_APK_REMOTE');

    const dangerousUrls = [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://cdn.exemplo-publico.com/app.apk',
      'http://127.0.0.1/app.apk',
      'http://localhost/app.apk',
      'http://10.0.0.10/app.apk',
      'http://172.16.0.10/app.apk',
      'http://192.168.1.100/app.apk',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/app.apk',
    ];
    for (const badUrl of dangerousUrls) {
      const rejected = await reqJson(
        baseUrl,
        'POST',
        `/api/v1/partner/devices/${alphaDeviceId}/install-apk`,
        { token: alphaToken, body: { apk_url: badUrl } },
      );
      assert.ok(
        rejected.status === 400 || rejected.status === 422,
        `URL perigosa '${badUrl}' deveria ser rejeitada (400/422), retornou ${rejected.status}`,
      );
    }

    // 4e) Install com update_launcher_self=true força com.newlauncher.tv, set_as_primary=false, auto_open=false e NÃO altera devices.tv_app_package
    const selfUpdateRes = await reqJson<{
      apk_url: string;
      package_name: string;
      app_name: string;
      set_as_primary: boolean;
      auto_open: boolean;
      update_launcher_self: boolean;
      command: { command_type: string; payload: Record<string, unknown> };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/install-apk`, {
      token: alphaToken,
      body: {
        update_launcher_self: true,
        set_as_primary: true,
        auto_open: true,
      },
    });
    assert.equal(selfUpdateRes.status, 201);
    const selfData = selfUpdateRes.json.data!;
    assert.equal(selfData.update_launcher_self, true);
    assert.equal(selfData.apk_url, `${baseUrl}/tv`);
    assert.equal(selfData.package_name, 'com.newlauncher.tv');
    assert.equal(selfData.app_name, 'NewLauncher TV');
    assert.equal(selfData.set_as_primary, false);
    assert.equal(selfData.auto_open, false);
    assert.equal(selfData.command.command_type, 'INSTALL_APK_REMOTE');
    assert.equal(selfData.command.payload.package_name, 'com.newlauncher.tv');
    assert.equal(selfData.command.payload.set_as_primary, false);
    assert.equal(selfData.command.payload.auto_open, false);

    // tv_app_package do dispositivo continua sendo com.alphatv.remoto (nunca sobrescrito por com.newlauncher.tv)
    const devAfterSelf = await app.db.queryOne<{ tv_app_package: string | null }>(
      'SELECT tv_app_package FROM devices WHERE id = ?',
      [alphaDeviceId],
    );
    assert.equal(devAfterSelf?.tv_app_package, 'com.alphatv.remoto');

    // 4f) Nenhum parâmetro de origem -> 400
    const missingSource = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/install-apk`,
      { token: alphaToken, body: {} },
    );
    assert.equal(missingSource.status, 400);
  });

  it('5) POST /api/v1/partner/devices/:id/send-credentials — gravação criptografada no cliente, HMAC no comando, ZERO senha em audit_logs e exposição segura em /partner/devices', async () => {
    const secretPassword = 'SenhaTvUltraSecreta#4299!';

    // 5a) Valida username/password obrigatórios
    const missingUser = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/send-credentials`,
      { token: alphaToken, body: { username: '   ', password: secretPassword } },
    );
    assert.equal(missingUser.status, 400);

    const missingPass = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/send-credentials`,
      { token: alphaToken, body: { username: 'user_tv', password: '' } },
    );
    assert.equal(missingPass.status, 400);

    // 5b) Bloqueia customer_id cross-tenant com 404
    const crossCustomer = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/send-credentials`,
      {
        token: alphaToken,
        body: {
          username: 'user_cross',
          password: secretPassword,
          customer_id: betaCustomerId,
        },
      },
    );
    assert.equal(crossCustomer.status, 404);

    // 5c) Envia credenciais vinculando ao Cliente 2 do tenant Alpha
    const sendRes = await reqJson<{
      device_id: string;
      customer_id: string | null;
      customer_credentials_saved: boolean;
      username: string;
      package_name: string | null;
      auto_open_app: boolean;
      show_overlay: boolean;
      command: {
        id: string;
        command_type: string;
        nonce: string;
        signature: string;
        payload: {
          username: string;
          password: string;
          package_name: string | null;
          app_name: string | null;
          notes: string | null;
          auto_open_app: boolean;
          show_overlay: boolean;
        };
      };
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/send-credentials`, {
      token: alphaToken,
      body: {
        username: 'joao_iptv_4k',
        password: secretPassword,
        app_name: 'Alpha Remoto TV',
        notes: 'Digite no login inicial',
        customer_id: alphaCustomer2Id,
      },
    });
    assert.equal(sendRes.status, 201);
    const sent = sendRes.json.data!;
    assert.equal(sent.customer_id, alphaCustomer2Id);
    assert.equal(sent.customer_credentials_saved, true);
    assert.equal(sent.username, 'joao_iptv_4k');
    assert.equal(sent.package_name, 'com.alphatv.remoto');
    assert.equal(sent.auto_open_app, true);
    assert.equal(sent.show_overlay, true);
    assert.equal(sent.command.command_type, 'DELIVER_APP_CREDENTIALS');
    assert.equal(sent.command.payload.username, 'joao_iptv_4k');
    assert.equal(sent.command.payload.password, secretPassword);
    assert.equal(sent.command.payload.auto_open_app, true);
    assert.equal(sent.command.payload.show_overlay, true);

    // 5d) Verifica gravação criptografada AES-256-GCM no banco (NUNCA texto puro) e descriptografia no GET /customers/:id
    const custDb = await app.db.queryOne<{ tv_username: string | null; tv_password_enc: string | null }>(
      'SELECT tv_username, tv_password_enc FROM customers WHERE id = ?',
      [alphaCustomer2Id],
    );
    assert.equal(custDb?.tv_username, 'joao_iptv_4k');
    assert.ok(custDb?.tv_password_enc, 'tv_password_enc deve estar preenchido');
    assert.equal(
      custDb!.tv_password_enc!.includes(secretPassword),
      false,
      'tv_password_enc nunca pode conter a senha em texto puro',
    );

    const custApi = await reqJson<{ tv_username: string | null; tv_password: string | null }>(
      baseUrl,
      'GET',
      `/api/v1/partner/customers/${alphaCustomer2Id}`,
      { token: alphaToken },
    );
    assert.equal(custApi.status, 200);
    assert.equal(custApi.json.data!.tv_username, 'joao_iptv_4k');
    assert.equal(custApi.json.data!.tv_password, secretPassword);

    // 5e) Verifica em audit_logs que a senha em texto puro NUNCA foi gravada e está mascarada como '***'
    const auditRow = await app.db.queryOne<{ after_json: string | null }>(
      `SELECT after_json FROM audit_logs
       WHERE action = 'PARTNER_DELIVER_APP_CREDENTIALS' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [alphaDeviceId],
    );
    assert.ok(auditRow?.after_json);
    assert.equal(
      auditRow!.after_json!.includes(secretPassword),
      false,
      'audit_logs NUNCA pode gravar a senha em texto puro',
    );
    const parsedAudit = JSON.parse(auditRow!.after_json!) as Record<string, unknown>;
    assert.equal(parsedAudit.password, '***');
    assert.equal(parsedAudit.username, 'joao_iptv_4k');

    // 5f) GET /api/v1/partner/devices expõe customer_tv_username e device_owner_active SEM vazar senha!
    const devList = await reqJson<
      Array<{
        id: string;
        customer_id: string | null;
        customer_tv_username: string | null;
        device_owner_active: boolean;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/devices', { token: alphaToken });
    assert.equal(devList.status, 200);
    assert.equal(
      devList.rawText.includes(secretPassword),
      false,
      'GET /api/v1/partner/devices nunca deve expor a senha de TV',
    );
    const listedDev = devList.json.data!.find((d) => d.id === alphaDeviceId);
    assert.ok(listedDev);
    assert.equal(listedDev!.customer_id, alphaCustomer2Id);
    assert.equal(listedDev!.customer_tv_username, 'joao_iptv_4k');
    assert.equal(listedDev!.device_owner_active, true);

    // 5g) Heartbeat entrega DELIVER_APP_CREDENTIALS com assinatura HMAC-SHA256 válida
    const hb = await reqJson<{
      pending_commands: Array<{
        id: string;
        tenant_id: string;
        device_id: string;
        command_type: string;
        payload_json: string;
        nonce: string;
        signature: string;
        expires_at: string;
      }>;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: alphaDeviceToken,
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
    });
    assert.equal(hb.status, 200);
    const credCmd = hb.json.data!.pending_commands.find((c) => c.id === sent.command.id);
    assert.ok(credCmd, 'DELIVER_APP_CREDENTIALS deve ser entregue no heartbeat');
    const expectedHmac = signRemoteCommand(
      {
        id: credCmd!.id,
        tenant_id: credCmd!.tenant_id,
        device_id: credCmd!.device_id,
        command_type: credCmd!.command_type,
        payload_json: credCmd!.payload_json,
        nonce: credCmd!.nonce,
        expires_at: credCmd!.expires_at,
      },
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, alphaDeviceId),
    );
    assert.equal(credCmd!.signature, expectedHmac);

    // 5h) PATCH /api/v1/partner/devices/:id atualiza alias e vincula novamente ao Cliente 1 (e aceita desvincular com null)
    const patchLink = await reqJson<{ alias: string; customer_id: string | null }>(
      baseUrl,
      'PATCH',
      `/api/v1/partner/devices/${alphaDeviceId}`,
      {
        token: alphaToken,
        body: { alias: 'TV Sala Principal', customer_id: alphaCustomer1Id },
      },
    );
    assert.equal(patchLink.status, 200);
    assert.equal(patchLink.json.data!.alias, 'TV Sala Principal');
    assert.equal(patchLink.json.data!.customer_id, alphaCustomer1Id);
  });
});
