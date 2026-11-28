import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  configureUpstreamProbeTestHooks,
  extractAnonymousSubnetPrefix,
  resetIspIntelligenceForTests,
} from '../src/modules/vpn/isp-intelligence.js';
import { buildCanonicalInputFromPolicyRow, type VpnPolicyDbRow } from '../src/modules/vpn/policy.js';
import {
  deriveDevicePolicyHmacSecret,
  generateTotpCode,
  signVpnPolicy,
} from '../src/shared/crypto.js';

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

function buildMinimalApkBase64(packageName: string, versionCode = 100, versionName = '1.0.0'): string {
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
    { name: 'classes.dex', content: Buffer.from('dex\n035\0SMART_VPN_ECONOMICA_TEST') },
    { name: 'META-INF/CERT.RSA', content: Buffer.from('SMART_VPN_ECONOMICA_CERT_V1') },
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
  return Buffer.concat([...localParts, cd, eocd]).toString('base64');
}

describe('Smart VPN Econômica — Endpoints de Diagnóstico, Anti-SSRF, Probe Upstream e Inteligência Coletiva', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;

  let masterToken: string;
  let partnerToken: string;
  let customerId: string;
  let tvAppId: string;
  let emptyAppId: string;

  let device1Id: string;
  let device1Token: string;
  let device2Id: string;
  let device2Token: string;
  let device3Id: string;
  let device3Token: string;
  let device4Id: string;
  let device4Token: string;
  let deviceEmptyPolicyToken: string;

  let upstreamServer: http.Server;
  let upstreamBaseUrl: string;

  async function enrollDevice(opts: {
    alias: string;
    appId?: string;
  }): Promise<{ deviceId: string; deviceToken: string; vpnPolicy: Record<string, unknown> | null }> {
    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: partnerToken,
        body: {
          customer_id: customerId,
          ...(opts.appId ? { tv_app_id: opts.appId } : {}),
          plan_type: 'MONTHLY',
        },
      },
    );
    assert.equal(tokRes.status, 201, `Falha ao gerar token: ${JSON.stringify(tokRes.json)}`);

    const enrollRes = await reqJson<{
      device_id: string;
      device_token: string;
      vpn_policy: Record<string, unknown> | null;
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        device_public_key: `ed25519_${crypto.randomBytes(24).toString('hex')}`,
        wg_public_key: crypto.randomBytes(32).toString('base64'),
        alias: opts.alias,
        hardware: { manufacturer: 'SmartBox', model: 'TV4K', android_version: '12', api_level: 31 },
        capabilities: { has_vpn_service: true, supports_per_app_vpn: true },
      },
    });
    assert.equal(enrollRes.status, 201, `Falha no enroll: ${JSON.stringify(enrollRes.json)}`);
    return {
      deviceId: enrollRes.json.data!.device_id,
      deviceToken: enrollRes.json.data!.device_token,
      vpnPolicy: enrollRes.json.data!.vpn_policy,
    };
  }

  before(async () => {
    resetIspIntelligenceForTests();
    configureUpstreamProbeTestHooks(null);

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-smart-vpn-econ-'));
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

    // Servidor HTTP real local para simular respostas reais de upstream (200, 302, 403, 503, lento)
    upstreamServer = http.createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end();
        return;
      }
      if (req.url === '/redirect-evil') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url === '/forbidden') {
        res.writeHead(403);
        res.end();
        return;
      }
      if (req.url === '/outage') {
        res.writeHead(503);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
    const addr = upstreamServer.address() as AddressInfo;
    upstreamBaseUrl = `http://127.0.0.1:${addr.port}`;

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

    // Login Partner Alpha
    const partnerLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(partnerLogin.status, 200);
    partnerToken = partnerLogin.json.data!.access_token;

    // Cria cliente para os dispositivos de teste
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente Smart VPN Econômica', phone: '11999990001' },
    });
    assert.equal(custRes.status, 201);
    customerId = custRes.json.data!.id;

    // Cria app comercial de TV elegível à VPN já com diagnostic_endpoints iniciais
    const appRes = await reqJson<{ id: string; diagnostic_endpoints: string[] }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: partnerToken,
        body: {
          name: 'Alpha Play Economico',
          package_name: 'com.alpha.playeconomico',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
          diagnostic_endpoints: 'tv-inicial.provedor-teste.example/ok, https://backup.provedor-teste.example/ok',
        },
      },
    );
    assert.equal(appRes.status, 201);
    tvAppId = appRes.json.data!.id;
    assert.deepEqual(appRes.json.data!.diagnostic_endpoints, [
      'https://tv-inicial.provedor-teste.example/ok',
      'https://backup.provedor-teste.example/ok',
    ]);

    // Cria app sem diagnostic_endpoints para testar NO_ENDPOINTS_CONFIGURED_ASSUMED_OK
    const emptyAppRes = await reqJson<{ id: string; diagnostic_endpoints: string[] }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: partnerToken,
        body: {
          name: 'Alpha Sem Endpoint',
          package_name: 'com.alpha.semendpoint',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
        },
      },
    );
    assert.equal(emptyAppRes.status, 201);
    emptyAppId = emptyAppRes.json.data!.id;
    assert.deepEqual(emptyAppRes.json.data!.diagnostic_endpoints, []);

    // Provisiona 4 dispositivos para o app principal + 1 dispositivo sem endpoints
    const d1 = await enrollDevice({ alias: 'Sala 01', appId: tvAppId });
    device1Id = d1.deviceId;
    device1Token = d1.deviceToken;
    assert.deepEqual(d1.vpnPolicy?.allowed_endpoints, [
      'https://tv-inicial.provedor-teste.example/ok',
      'https://backup.provedor-teste.example/ok',
    ]);

    const d2 = await enrollDevice({ alias: 'Quarto 02', appId: tvAppId });
    device2Id = d2.deviceId;
    device2Token = d2.deviceToken;

    const d3 = await enrollDevice({ alias: 'Varanda 03', appId: tvAppId });
    device3Id = d3.deviceId;
    device3Token = d3.deviceToken;

    const d4 = await enrollDevice({ alias: 'Outro Bairro 04', appId: tvAppId });
    device4Id = d4.deviceId;
    device4Token = d4.deviceToken;

    const dEmpty = await enrollDevice({ alias: 'Sem URL 05', appId: emptyAppId });
    deviceEmptyPolicyToken = dEmpty.deviceToken;
  });

  after(async () => {
    configureUpstreamProbeTestHooks(null);
    resetIspIntelligenceForTests();
    if (upstreamServer) {
      await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
    }
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('a) PATCH /api/v1/partner/applications/:id salva diagnostic_endpoints e re-assina todas as vpn_app_policies com HMAC válido', async () => {
    // Atualiza diagnostic_endpoints (string com quebras de linha, duplicados e >5 itens -> limpa e limita a 5)
    const patchRes = await reqJson<{
      id: string;
      diagnostic_endpoints: string[];
      synced_policies_count: number;
    }>(baseUrl, 'PATCH', `/api/v1/partner/applications/${tvAppId}`, {
      token: partnerToken,
      body: {
        diagnostic_endpoints: [
          'tv1.provedor-teste.example/ok',
          'https://tv2.provedor-teste.example/ok',
          'tv1.provedor-teste.example/ok', // duplicado
          'https://tv3.provedor-teste.example/ok',
          'https://tv4.provedor-teste.example/ok',
          'https://tv5.provedor-teste.example/ok',
          'https://tv6-excedente.provedor-teste.example/ok',
        ],
      },
    });
    assert.equal(patchRes.status, 200, JSON.stringify(patchRes.json));
    assert.equal(patchRes.json.data!.synced_policies_count, 4);
    assert.deepEqual(patchRes.json.data!.diagnostic_endpoints, [
      'https://tv1.provedor-teste.example/ok',
      'https://tv2.provedor-teste.example/ok',
      'https://tv3.provedor-teste.example/ok',
      'https://tv4.provedor-teste.example/ok',
      'https://tv5.provedor-teste.example/ok',
    ]);

    // Verifica que todas as 4 políticas ativas foram re-assinadas com versão incrementada e HMAC íntegro
    for (const devId of [device1Id, device2Id, device3Id, device4Id]) {
      const row = await app.db.queryOne<VpnPolicyDbRow>(
        `SELECT * FROM vpn_app_policies WHERE device_id = ? AND enabled = ? ORDER BY policy_version DESC LIMIT 1`,
        [devId, true],
      );
      assert.ok(row, `Política ativa esperada para device ${devId}`);
      assert.equal(row.policy_version, 2);

      const canonical = buildCanonicalInputFromPolicyRow(row);
      assert.deepEqual(canonical.allowed_endpoints, patchRes.json.data!.diagnostic_endpoints);
      assert.deepEqual(
        canonical.allowed_apps[0]?.diagnostic_endpoints,
        patchRes.json.data!.diagnostic_endpoints,
      );

      const expectedSig = signVpnPolicy(
        canonical,
        deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, devId),
      );
      assert.equal(row.policy_signature, expectedSig, 'Assinatura HMAC da política re-assinada deve ser válida');
    }

    // Garante que o device consegue iniciar sessão VPN usando a política recém re-assinada (valida HMAC no servidor!)
    const startVpn = await reqJson<{ session_id: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/vpn/session/start',
      {
        token: device1Token,
        body: { trigger_reason: 'ROUTE_FAILURE_SUSPECTED' },
      },
    );
    assert.equal(startVpn.status, 201, JSON.stringify(startVpn.json));
    assert.ok(startVpn.json.data?.session_id);

    // Encerra a sessão VPN para não interferir nos testes seguintes
    const endVpn = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
      token: device1Token,
      body: { session_id: startVpn.json.data!.session_id, end_reason: 'DIRECT_RECOVERED', recovery_confirmed: true },
    });
    assert.equal(endVpn.status, 200);

    // GET partner e master applications devem retornar diagnostic_endpoints
    const partnerList = await reqJson<Array<{ id: string; diagnostic_endpoints: string[] }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/applications',
      { token: partnerToken },
    );
    assert.equal(partnerList.status, 200);
    const foundPartner = partnerList.json.data!.find((a) => a.id === tvAppId);
    assert.ok(foundPartner);
    assert.deepEqual(foundPartner.diagnostic_endpoints, patchRes.json.data!.diagnostic_endpoints);

    const masterList = await reqJson<Array<{ id: string; diagnostic_endpoints: string[] }>>(
      baseUrl,
      'GET',
      '/api/v1/master/applications',
      { token: masterToken },
    );
    assert.equal(masterList.status, 200);
    const foundMaster = masterList.json.data!.find((a) => a.id === tvAppId);
    assert.ok(foundMaster);
    assert.deepEqual(foundMaster.diagnostic_endpoints, patchRes.json.data!.diagnostic_endpoints);

    // Quick-upload também aceita diagnostic_endpoints (separado por vírgula/linha) e retorna no application
    const quickUpload = await reqJson<{
      application: { id: string; diagnostic_endpoints: string[] };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'Quick TV App',
        package_name: 'com.alpha.quicktv',
        vpn_eligible: true,
        diagnostic_endpoints: 'stream1.provedor-teste.example/ok\nhttps://stream2.provedor-teste.example/ok',
        filename: 'quick-tv.apk',
        file_base64: buildMinimalApkBase64('com.alpha.quicktv', 10, '1.0.0'),
      },
    });
    assert.equal(quickUpload.status, 201, JSON.stringify(quickUpload.json));
    assert.deepEqual(quickUpload.json.data!.application.diagnostic_endpoints, [
      'https://stream1.provedor-teste.example/ok',
      'https://stream2.provedor-teste.example/ok',
    ]);

    // replace-tv-app deve repassar os diagnostic_endpoints do novo app para a nova vpn_app_policies assinada
    const replaceRes = await reqJson<{
      new_vpn_policy: { allowed_endpoints: string[]; diagnostic_endpoints: string[] } | null;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${device4Id}/replace-tv-app`, {
      token: partnerToken,
      body: {
        application_id: quickUpload.json.data!.application.id,
        vpn_authorized: true,
      },
    });
    assert.equal(replaceRes.status, 200, JSON.stringify(replaceRes.json));
    assert.deepEqual(replaceRes.json.data!.new_vpn_policy?.allowed_endpoints, [
      'https://stream1.provedor-teste.example/ok',
      'https://stream2.provedor-teste.example/ok',
    ]);
    assert.deepEqual(replaceRes.json.data!.new_vpn_policy?.diagnostic_endpoints, [
      'https://stream1.provedor-teste.example/ok',
      'https://stream2.provedor-teste.example/ok',
    ]);
  });

  it('b) POST /api/v1/partner/applications/test-endpoint bloqueia SSRF (estático e pós-DNS) e testa endpoint HTTP real', async () => {
    // 1. Bloqueio estrito anti-SSRF para alvos locais/privados/metadata
    const ssrfTargets = [
      'http://127.0.0.1/admin',
      '127.0.0.1:3333',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/status',
      'http://172.16.0.10/',
      'http://192.168.1.1/',
      'http://localhost:8080/health',
      'http://sub.localhost/',
      'http://[::1]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
    ];

    for (const target of ssrfTargets) {
      const blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: partnerToken,
        body: { endpoint: target },
      });
      assert.ok(
        blocked.status === 400 || blocked.status === 422,
        `SSRF esperado 400/422 para '${target}', recebido ${blocked.status}: ${JSON.stringify(blocked.json)}`,
      );
      assert.equal(blocked.json.error?.code, 'SSRF_BLOCKED', `Código esperado SSRF_BLOCKED para '${target}'`);
    }

    // 2. Bloqueio anti-SSRF pós-DNS lookup (DNS rebinding apontando para 169.254.169.254 ou 127.0.0.1)
    configureUpstreamProbeTestHooks({
      lookupImpl: async (hostname) => {
        if (hostname === 'rebind-meta.evil.example') {
          return [{ address: '169.254.169.254', family: 4 }];
        }
        if (hostname === 'rebind-v6.evil.example') {
          return [{ address: '::1', family: 6 }];
        }
        return [{ address: '93.184.216.34', family: 4 }];
      },
      fetchImpl: (input, init) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(urlStr);
        // Encaminha requisições de domínios públicos de teste para o servidor HTTP local real
        return globalThis.fetch(`${upstreamBaseUrl}${parsed.pathname}`, init);
      },
    });

    try {
      const rebindV4 = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: partnerToken,
        body: { endpoint: 'rebind-meta.evil.example/latest' },
      });
      assert.equal(rebindV4.status, 422);
      assert.equal(rebindV4.json.error?.code, 'SSRF_BLOCKED');

      const rebindV6 = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: partnerToken,
        body: { endpoint: 'https://rebind-v6.evil.example/' },
      });
      assert.equal(rebindV6.status, 422);
      assert.equal(rebindV6.json.error?.code, 'SSRF_BLOCKED');

      // 3. Teste bem-sucedido contra servidor HTTP local real (normaliza https:// automaticamente)
      const okTest = await reqJson<{
        endpoint: string;
        normalized_url: string;
        reachable: boolean;
        http_status_code: number;
        latency_ms: number;
        error_code: string | null;
        message: string;
      }>(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: partnerToken,
        body: { endpoint: 'tv1.provedor-teste.example/ok' },
      });
      assert.equal(okTest.status, 200, JSON.stringify(okTest.json));
      assert.equal(okTest.json.data!.normalized_url, 'https://tv1.provedor-teste.example/ok');
      assert.equal(okTest.json.data!.reachable, true);
      assert.equal(okTest.json.data!.http_status_code, 200);
      assert.equal(okTest.json.data!.error_code, null);
      assert.match(okTest.json.data!.message, /acessível com sucesso/i);

      // 4. Resposta 403 e 503 com mensagens claras em PT-BR
      const forbiddenTest = await reqJson<{
        reachable: boolean;
        http_status_code: number;
        error_code: string;
        message: string;
      }>(baseUrl, 'POST', '/api/v1/partner/applications/test-endpoint', {
        token: partnerToken,
        body: { endpoint: 'https://tv1.provedor-teste.example/forbidden' },
      });
      assert.equal(forbiddenTest.status, 200);
      assert.equal(forbiddenTest.json.data!.reachable, false);
      assert.equal(forbiddenTest.json.data!.http_status_code, 403);
      assert.equal(forbiddenTest.json.data!.error_code, 'HTTP_403');
      assert.match(forbiddenTest.json.data!.message, /403/);
    } finally {
      configureUpstreamProbeTestHooks(null);
    }
  });

  it('c) POST /api/v1/device/vpn/probe-upstream bloqueia SSRF, lê fallback da política e classifica todos os status', async () => {
    // Sem auth -> 401
    const unauth = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', { body: {} });
    assert.equal(unauth.status, 401);

    // Bloqueio anti-SSRF direto
    const ssrfRes = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
      token: device1Token,
      body: { endpoints: ['http://127.0.0.1:3333/api/v1/health'] },
    });
    assert.equal(ssrfRes.status, 422);
    assert.equal(ssrfRes.json.error?.code, 'SSRF_BLOCKED');

    // Lista vazia sem endpoints cadastrados na política -> NO_ENDPOINTS_CONFIGURED_ASSUMED_OK
    const emptyRes = await reqJson<{
      reachable: boolean;
      error_code: string;
      probed_endpoint: string | null;
    }>(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
      token: deviceEmptyPolicyToken,
      body: {},
    });
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.json.data!.reachable, true);
    assert.equal(emptyRes.json.data!.error_code, 'NO_ENDPOINTS_CONFIGURED_ASSUMED_OK');
    assert.equal(emptyRes.json.data!.probed_endpoint, null);

    // Configura hooks para testar 200, 302 (manual sem seguir), 403, 503, DNS ENOTFOUND, TimeoutError e fallback até 3 endpoints
    configureUpstreamProbeTestHooks({
      lookupImpl: async (hostname) => {
        if (hostname === 'rebind-device.evil.example') {
          return [{ address: '10.0.0.5', family: 4 }];
        }
        if (hostname === 'nao-existe.provedor-teste.example') {
          const err = new Error('getaddrinfo ENOTFOUND') as Error & { code?: string };
          err.code = 'ENOTFOUND';
          throw err;
        }
        return [{ address: '93.184.216.34', family: 4 }];
      },
      fetchImpl: async (input, init) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(urlStr);
        if (parsed.pathname === '/timeout') {
          const err = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
          throw err;
        }
        if (parsed.pathname === '/reset') {
          const cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
          throw Object.assign(new TypeError('fetch failed'), { cause });
        }
        return globalThis.fetch(`${upstreamBaseUrl}${parsed.pathname}`, init);
      },
    });

    try {
      // Pós-DNS SSRF bloqueado
      const dnsSsrf = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
        token: device1Token,
        body: { endpoints: ['rebind-device.evil.example/ok'] },
      });
      assert.equal(dnsSsrf.status, 422);
      assert.equal(dnsSsrf.json.error?.code, 'SSRF_BLOCKED');

      // Lê automaticamente os diagnostic_endpoints da vpn_app_policies ativa do device1 (body vazio)
      const fromPolicy = await reqJson<{
        reachable: boolean;
        http_status_code: number;
        probed_endpoint: string;
        dns_failed: boolean;
        timeout_or_reset: boolean;
        server_global_outage_suspected: boolean;
      }>(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
        token: device1Token,
        body: {},
      });
      assert.equal(fromPolicy.status, 200);
      assert.equal(fromPolicy.json.data!.reachable, true);
      assert.equal(fromPolicy.json.data!.http_status_code, 200);
      assert.equal(fromPolicy.json.data!.probed_endpoint, 'https://tv1.provedor-teste.example/ok');
      assert.equal(fromPolicy.json.data!.dns_failed, false);
      assert.equal(fromPolicy.json.data!.timeout_or_reset, false);
      assert.equal(fromPolicy.json.data!.server_global_outage_suspected, false);

      // 302 redirect manual (não segue para 169.254.169.254 e conta como reachable 200..399)
      const redir = await reqJson<{ reachable: boolean; http_status_code: number }>(
        baseUrl,
        'POST',
        '/api/v1/device/vpn/probe-upstream',
        {
          token: device1Token,
          body: { endpoints: ['tv1.provedor-teste.example/redirect-evil'] },
        },
      );
      assert.equal(redir.status, 200);
      assert.equal(redir.json.data!.reachable, true);
      assert.equal(redir.json.data!.http_status_code, 302);

      // 403 -> reachable: false, error_code: HTTP_403, server_global_outage_suspected: false
      const res403 = await reqJson<{
        reachable: boolean;
        http_status_code: number;
        error_code: string;
        server_global_outage_suspected: boolean;
      }>(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
        token: device1Token,
        body: { endpoints: ['https://tv1.provedor-teste.example/forbidden'] },
      });
      assert.equal(res403.status, 200);
      assert.equal(res403.json.data!.reachable, false);
      assert.equal(res403.json.data!.http_status_code, 403);
      assert.equal(res403.json.data!.error_code, 'HTTP_403');
      assert.equal(res403.json.data!.server_global_outage_suspected, false);

      // 503 -> reachable: false, server_global_outage_suspected: true, error_code: HTTP_503
      const res503 = await reqJson<{
        reachable: boolean;
        http_status_code: number;
        error_code: string;
        server_global_outage_suspected: boolean;
      }>(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
        token: device1Token,
        body: { endpoints: ['https://tv1.provedor-teste.example/outage'] },
      });
      assert.equal(res503.status, 200);
      assert.equal(res503.json.data!.reachable, false);
      assert.equal(res503.json.data!.http_status_code, 503);
      assert.equal(res503.json.data!.server_global_outage_suspected, true);
      assert.equal(res503.json.data!.error_code, 'HTTP_503');

      // DNS falho (ENOTFOUND) -> dns_failed: true
      const resDns = await reqJson<{ reachable: boolean; dns_failed: boolean; timeout_or_reset: boolean }>(
        baseUrl,
        'POST',
        '/api/v1/device/vpn/probe-upstream',
        {
          token: device1Token,
          body: { endpoints: ['https://nao-existe.provedor-teste.example/ok'] },
        },
      );
      assert.equal(resDns.status, 200);
      assert.equal(resDns.json.data!.reachable, false);
      assert.equal(resDns.json.data!.dns_failed, true);
      assert.equal(resDns.json.data!.timeout_or_reset, false);

      // TimeoutError & ECONNRESET -> timeout_or_reset: true
      const resTimeout = await reqJson<{ reachable: boolean; timeout_or_reset: boolean }>(
        baseUrl,
        'POST',
        '/api/v1/device/vpn/probe-upstream',
        {
          token: device1Token,
          body: { endpoints: ['https://tv1.provedor-teste.example/timeout'] },
        },
      );
      assert.equal(resTimeout.status, 200);
      assert.equal(resTimeout.json.data!.reachable, false);
      assert.equal(resTimeout.json.data!.timeout_or_reset, true);

      const resReset = await reqJson<{ reachable: boolean; timeout_or_reset: boolean }>(
        baseUrl,
        'POST',
        '/api/v1/device/vpn/probe-upstream',
        {
          token: device1Token,
          body: { endpoints: ['https://tv1.provedor-teste.example/reset'] },
        },
      );
      assert.equal(resReset.status, 200);
      assert.equal(resReset.json.data!.reachable, false);
      assert.equal(resReset.json.data!.timeout_or_reset, true);

      // Fallback entre até 3 endpoints: 1º falha 503, 2º alcança 200 -> retorna 2º alcançável!
      const fallback = await reqJson<{
        reachable: boolean;
        http_status_code: number;
        probed_endpoint: string;
      }>(baseUrl, 'POST', '/api/v1/device/vpn/probe-upstream', {
        token: device1Token,
        body: {
          endpoints: [
            'https://tv1.provedor-teste.example/outage',
            'https://tv2.provedor-teste.example/ok',
            'https://tv3.provedor-teste.example/forbidden',
          ],
        },
      });
      assert.equal(fallback.status, 200);
      assert.equal(fallback.json.data!.reachable, true);
      assert.equal(fallback.json.data!.http_status_code, 200);
      assert.equal(fallback.json.data!.probed_endpoint, 'https://tv2.provedor-teste.example/ok');
    } finally {
      configureUpstreamProbeTestHooks(null);
    }
  });

  it('d) Inteligência coletiva no /api/v1/device/heartbeat sinaliza direct_recovery_hint=true e intervalo 30s após 2 peers diretos na mesma sub-rede', async () => {
    resetIspIntelligenceForTests();

    // Validação unitária da extração de prefixo anônimo IPv4 /24, IPv4-mapped e IPv6 /48
    assert.equal(extractAnonymousSubnetPrefix('177.25.10.42'), '177.25.10.0/24');
    assert.equal(extractAnonymousSubnetPrefix('::ffff:177.25.10.99'), '177.25.10.0/24');
    assert.equal(extractAnonymousSubnetPrefix('2804:014d:5c60:1234::1'), '2804:14d:5c60::/48');
    assert.equal(extractAnonymousSubnetPrefix('not-an-ip'), null);

    // 1. Device 1 na sub-rede 177.25.10.0/24 reporta direct_ok=true e vpn_active=false
    const hb1 = await reqJson<{
      ack: boolean;
      direct_recovery_hint: boolean;
      recommended_direct_check_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: device1Token,
      headers: { 'X-Real-IP': '177.25.10.11' },
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false, is_playing: true },
    });
    assert.equal(hb1.status, 200);
    assert.equal(hb1.json.data!.direct_recovery_hint, false);
    assert.equal(hb1.json.data!.recommended_direct_check_interval_seconds, 180);

    // 2. Device 3 na MESMA sub-rede com vpn_active=true (ainda só 1 outro peer saudável -> false / 180s)
    const hb3Before = await reqJson<{
      direct_recovery_hint: boolean;
      recommended_direct_check_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: device3Token,
      headers: { 'X-Real-IP': '177.25.10.33' },
      body: { state: 'VPN_ACTIVE', direct_ok: false, vpn_active: true, is_playing: true },
    });
    assert.equal(hb3Before.status, 200);
    assert.equal(hb3Before.json.data!.direct_recovery_hint, false);
    assert.equal(hb3Before.json.data!.recommended_direct_check_interval_seconds, 180);

    // 3. Device 2 (outro aparelho distinto na MESMA sub-rede 177.25.10.0/24) reporta direct_ok=true e vpn_active=false
    const hb2 = await reqJson<{
      direct_recovery_hint: boolean;
      recommended_direct_check_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: device2Token,
      headers: { 'X-Real-IP': '177.25.10.22' },
      body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false, is_playing: true },
    });
    assert.equal(hb2.status, 200);
    assert.equal(hb2.json.data!.direct_recovery_hint, false);
    assert.equal(hb2.json.data!.recommended_direct_check_interval_seconds, 180);

    // 4. Agora Device 3 (vpn_active=true na mesma sub-rede 177.25.10.0/24) recebe direct_recovery_hint=true e intervalo 30s!
    const hb3After = await reqJson<{
      direct_recovery_hint: boolean;
      recommended_direct_check_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: device3Token,
      headers: { 'X-Real-IP': '177.25.10.33' },
      body: { state: 'VPN_ACTIVE', direct_ok: false, vpn_active: true, is_playing: true },
    });
    assert.equal(hb3After.status, 200);
    assert.equal(hb3After.json.data!.direct_recovery_hint, true);
    assert.equal(hb3After.json.data!.recommended_direct_check_interval_seconds, 30);

    // 5. Device 4 em OUTRA sub-rede (189.40.99.0/24) com vpn_active=true NÃO deve receber hint!
    const hb4OtherSubnet = await reqJson<{
      direct_recovery_hint: boolean;
      recommended_direct_check_interval_seconds: number;
    }>(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: device4Token,
      headers: { 'X-Real-IP': '189.40.99.10' },
      body: { state: 'VPN_ACTIVE', direct_ok: false, vpn_active: true, is_playing: true },
    });
    assert.equal(hb4OtherSubnet.status, 200);
    assert.equal(hb4OtherSubnet.json.data!.direct_recovery_hint, false);
    assert.equal(hb4OtherSubnet.json.data!.recommended_direct_check_interval_seconds, 180);
  });
});
