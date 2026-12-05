import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  buildDeviceCleanerPolicyPayload,
  buildProtectedAppSeedList,
  COMMERCIAL_DEFAULTS,
  FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES,
  FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES,
  isPackageBlockedByPolicy,
  loadSecurityPolicy,
  ON_DEVICE_CLEANER_POLICY,
} from '../src/config/security-policy.js';
import {
  allocateIpPair,
  allocateOrReuseVpnPeer,
  type VpnServerRow,
} from '../src/modules/vpn/policy.js';
import {
  extractCertSha256FromApkSigningBlock,
  parseApkBinary,
} from '../src/shared/apk-analyzer.js';
import {
  deriveDeviceCommandHmacSecret,
  deriveDevicePolicyHmacSecret,
  generateTotpCode,
  randomId,
  sha256Hex,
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

function derTlv(tag: number, content: Buffer): Buffer {
  const len = content.length;
  let lenBuf: Buffer;
  if (len < 0x80) {
    lenBuf = Buffer.from([len]);
  } else if (len <= 0xff) {
    lenBuf = Buffer.from([0x81, len]);
  } else {
    lenBuf = Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
  }
  return Buffer.concat([Buffer.from([tag]), lenBuf, content]);
}

function buildSelfSignedEd25519X509Der(commonName: string, serialByte: number): Buffer {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;

  const version = derTlv(0xa0, derTlv(0x02, Buffer.from([0x02]))); // v3
  const serial = derTlv(0x02, Buffer.from([serialByte]));
  const algEd25519 = derTlv(0x30, Buffer.from([0x06, 0x03, 0x2b, 0x65, 0x70]));
  const cnAttr = derTlv(
    0x30,
    Buffer.concat([
      Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]),
      derTlv(0x0c, Buffer.from(commonName, 'utf8')),
    ]),
  );
  const name = derTlv(0x30, derTlv(0x31, cnAttr));
  const validity = derTlv(
    0x30,
    Buffer.concat([
      derTlv(0x17, Buffer.from('250101000000Z', 'ascii')),
      derTlv(0x17, Buffer.from('350101000000Z', 'ascii')),
    ]),
  );

  const tbs = derTlv(
    0x30,
    Buffer.concat([version, serial, algEd25519, name, validity, name, spkiDer]),
  );
  const sigBytes = crypto.sign(null, tbs, privateKey);
  const sigBitString = derTlv(0x03, Buffer.concat([Buffer.from([0x00]), sigBytes]));
  const certDer = derTlv(0x30, Buffer.concat([tbs, algEd25519, sigBitString]));

  // Garante que o certificado DER é 100% válido no OpenSSL/Node crypto
  const parsed = new crypto.X509Certificate(certDer);
  assert.ok(parsed.subject.includes(commonName));
  return certDer;
}

function lenPrefixed32(buf: Buffer): Buffer {
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32LE(buf.length, 0);
  return Buffer.concat([hdr, buf]);
}

function buildSchemeV2OrV3Value(certDer: Buffer): Buffer {
  const digests = lenPrefixed32(Buffer.alloc(0));
  const certs = lenPrefixed32(lenPrefixed32(certDer));
  const signedData = lenPrefixed32(Buffer.concat([digests, certs]));
  const signer = lenPrefixed32(signedData);
  return lenPrefixed32(signer);
}

function buildApkWithV2AndV3SigningBlock(v2CertDer: Buffer, v3CertDer: Buffer): Buffer {
  const entries = [
    { name: 'AndroidManifest.xml', content: Buffer.from('MANIFEST_V432_ROTATION') },
    { name: 'classes.dex', content: Buffer.from('dex\n035\0V432_ROTATION') },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, e.content);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(e.content.length, 20);
    centralHeader.writeUInt32LE(e.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + e.content.length;
  }

  const makePair = (id: number, val: Buffer): Buffer => {
    const pairLen = BigInt(4 + val.length);
    const hdr = Buffer.alloc(12);
    hdr.writeBigUInt64LE(pairLen, 0);
    hdr.writeUInt32LE(id, 8);
    return Buffer.concat([hdr, val]);
  };

  // Coloca v2 (0x7109871a) ANTES de v3 (0xf05368c0) no bloco para provar que o parser prioriza v3!
  const v2Pair = makePair(0x7109871a, buildSchemeV2OrV3Value(v2CertDer));
  const v3Pair = makePair(0xf05368c0, buildSchemeV2OrV3Value(v3CertDer));
  const pairs = Buffer.concat([v2Pair, v3Pair]);
  const magic = Buffer.from('APK Sig Block 42', 'ascii');
  const blockSize = BigInt(pairs.length + 8 + 16);
  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeBigUInt64LE(blockSize, 0);
  const sigBlock = Buffer.concat([sizeBuf, pairs, sizeBuf, magic]);

  const cdOffset = offset + sigBlock.length;
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([...localParts, sigBlock, centralDir, eocd]);
}

function buildMinimalApkBuffer(label: string): Buffer {
  const entries = [
    { name: 'AndroidManifest.xml', content: Buffer.from(`MANIFEST_${label}`) },
    { name: 'classes.dex', content: Buffer.from(`dex\n035\0${label}`) },
    { name: 'META-INF/CERT.RSA', content: Buffer.from(`CERT_${label}`) },
  ];
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, e.content);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(e.content.length, 20);
    centralHeader.writeUInt32LE(e.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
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

describe('Hardening Multi-Marca v4.3.2/v4.3.3 — Política 127/90/97+31, Pool IP VPN, Relógio Resiliente, signing_keys, DNS Duplo e APK v3', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let partnerToken: string;
  let tenantId: string;
  let repoRoot: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl432-multibrand-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;
    repoRoot = path.resolve(app.config.contractsDir, '..');

    const mLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(mLogin.status, 200);
    masterToken = mLogin.json.data!.access_token;

    const resellerRes = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/resellers',
      {
        token: masterToken,
        body: {
          name: 'MultiMarca TV v432',
          brand_name: 'MultiMarca TV',
          slug: 'multimarca-v432',
          owner_email: 'dono@multimarca432.local',
          owner_password: 'Multi@User2026!',
          billing_mode: 'FIXED_PLAN',
        },
      },
    );
    assert.equal(resellerRes.status, 201);
    tenantId = resellerRes.json.data!.id;

    await app.db.execute('UPDATE tenants SET change_credits = 100 WHERE id = ?', [tenantId]);
    await app.db.execute('UPDATE reseller_profiles SET credit_balance = 100 WHERE tenant_id = ?', [
      tenantId,
    ]);

    const pLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@multimarca432.local', password: 'Multi@User2026!' },
    });
    assert.equal(pLogin.status, 200);
    partnerToken = pLogin.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Contrato v2.3.0: 127 apps protegidos, 8 prefixos, mixed-case, bancos BR, streamings BR/Global e SQL 003 100% sincronizado', async () => {
    const policy = loadSecurityPolicy(app.config.contractsDir);
    assert.equal(policy.schema_version, '2.3.0');
    assert.equal(COMMERCIAL_DEFAULTS.max_carousel_slides, 6);

    const rawContract = JSON.parse(
      fs.readFileSync(path.join(app.config.contractsDir, 'security-policy.json'), 'utf8'),
    ) as {
      schema_version: string;
      commercial_defaults: { max_carousel_slides: number };
    };
    assert.equal(rawContract.schema_version, '2.3.0');
    assert.equal(rawContract.commercial_defaults.max_carousel_slides, 6);

    // Exatamente 127 pacotes protegidos sem duplicatas e 8 prefixos exatos
    assert.equal(policy.never_route_through_vpn_packages.length, 127);
    assert.equal(new Set(policy.never_route_through_vpn_packages).size, 127);
    assert.deepEqual(policy.never_route_prefixes, [
      'com.android.',
      'com.google.android.',
      'android.',
      'com.newlauncher.',
      'com.tvguard.',
      'com.amazon.',
      'com.apple.atve.',
      'com.xiaomi.mitv.',
    ]);

    // Seed em memória (buildProtectedAppSeedList) e SQL 003 100% sincronizados
    const seedList = buildProtectedAppSeedList(policy);
    assert.equal(seedList.length, 127);
    assert.equal(
      seedList.every((s) => s.display_name !== s.package_name),
      true,
      'Todos os 127 pacotes devem possuir metadados completos em PROTECTED_METADATA',
    );

    const sql003 = fs.readFileSync(
      path.join(app.config.migrationsDir, '003_seed_protected_apps.sql'),
      'utf8',
    );
    const sqlPackages = [...sql003.matchAll(/\('prot-[^']+',\s*'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(sqlPackages, policy.never_route_through_vpn_packages);

    // Health reporta todos os 127 apps protegidos no banco
    const health = await reqJson<{ protected_apps_count: number }>(baseUrl, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data!.protected_apps_count, 127);

    // Bloqueio exato incluindo mixed-case, bancos BR, streamings BR/Global e Fire TV
    const mustBlockExact = [
      'com.lonelycatgames.Xplore',
      'com.lonelycatgames.xplore',
      'com.cloudmosa.puffinTV',
      'com.cloudmosa.puffintv',
      'br.com.gabba.Caixa',
      'br.com.gabba.caixa',
      'com.nu.production',
      'com.itau',
      'com.bradesco',
      'br.com.bb.android',
      'br.gov.caixa.tem',
      'com.santander.app',
      'br.com.intermedium',
      'com.mercadopago.wallet',
      'com.picpay',
      'com.c6bank.app',
      'br.gov.meugovbr',
      'com.globo.globotv',
      'br.com.claro.now.smarttvclient',
      'com.tid.enjoy',
      'br.com.skymais',
      'com.apple.atve.androidtv.appletv',
      'com.cbs.ca',
      'com.amazon.tv.launcher',
      'com.amazon.firetv.youtube',
      'org.smarttube.stable',
    ];
    for (const pkg of mustBlockExact) {
      const res = isPackageBlockedByPolicy(pkg, policy);
      assert.equal(res.blocked, true, `Pacote protegido deveria ser bloqueado: ${pkg}`);
    }

    // Bloqueio pelos novos prefixos multi-marca
    for (const prefixed of [
      'com.newlauncher.custom.test',
      'com.tvguard.helper',
      'com.amazon.fireos.newapp',
      'com.apple.atve.futuretv.appletv',
      'com.xiaomi.mitv.patchwall.v3',
    ]) {
      const res = isPackageBlockedByPolicy(prefixed, policy);
      assert.equal(res.blocked, true, `Prefixo protegido deveria bloquear: ${prefixed}`);
    }

    // Rejeição HTTP 422 real na API ao tentar marcar banco BR / streaming BR / mixed-case como vpn_eligible=true
    for (const forbiddenPkg of [
      'com.lonelycatgames.Xplore',
      'br.com.gabba.Caixa',
      'br.com.claro.now.smarttvclient',
      'com.nu.production',
      'com.apple.atve.androidtv.appletv',
    ]) {
      const blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
        token: partnerToken,
        body: {
          name: `Bloqueado ${forbiddenPkg}`,
          package_name: forbiddenPkg,
          vpn_eligible: true,
          filename: 'blocked.apk',
          file_base64: buildMinimalApkBuffer(`BLK_${forbiddenPkg}`).toString('base64'),
        },
      });
      assert.equal(blocked.status, 422, `${forbiddenPkg} deve retornar 422 na API VPN`);
      assert.equal(blocked.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');
    }
  });

  it('2) 90 malwares (incluindo 5 parasitas Rockchip v4.3.3), 46 prefixos de risco, 97 anti-brick + 31 prefixos anti-brick, 72 whitelist e 13 permissões em /device/config sem quebrar Modo Fábrica Enxuto', async () => {
    const policy = loadSecurityPolicy(app.config.contractsDir);
    const cleaner = policy.on_device_cleaner_policy!;

    assert.equal(cleaner.policy_version, '4.1.0');
    assert.equal(cleaner.known_malware_and_risk_packages.length, 90);
    assert.equal(new Set(cleaner.known_malware_and_risk_packages).size, 90);
    assert.equal(cleaner.known_risk_prefixes.length, 46);
    assert.equal(new Set(cleaner.known_risk_prefixes).size, 46);
    assert.equal(policy.firmware_protected_anti_brick_packages.length, 97);
    assert.equal(new Set(policy.firmware_protected_anti_brick_packages).size, 97);
    assert.deepEqual(policy.firmware_protected_anti_brick_packages, [
      ...FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES,
    ]);
    assert.equal(policy.firmware_protected_anti_brick_prefixes.length, 31);
    assert.equal(new Set(policy.firmware_protected_anti_brick_prefixes).size, 31);
    assert.deepEqual(policy.firmware_protected_anti_brick_prefixes, [
      ...FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES,
    ]);
    assert.equal(cleaner.safe_client_whitelist_packages.length, 72);
    assert.equal(new Set(cleaner.safe_client_whitelist_packages).size, 72);
    assert.equal(cleaner.high_risk_permissions.length, 13);
    assert.equal(new Set(cleaner.high_risk_permissions).size, 13);

    // Sincronismo total com fallback ON_DEVICE_CLEANER_POLICY
    assert.deepEqual(
      ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages,
      cleaner.known_malware_and_risk_packages,
    );
    assert.deepEqual(ON_DEVICE_CLEANER_POLICY.known_risk_prefixes, cleaner.known_risk_prefixes);
    assert.deepEqual(
      ON_DEVICE_CLEANER_POLICY.safe_client_whitelist_packages,
      cleaner.safe_client_whitelist_packages,
    );
    assert.deepEqual(ON_DEVICE_CLEANER_POLICY.high_risk_permissions, cleaner.high_risk_permissions);

    // ZERO colisão entre os 31 prefixos anti-brick e known_malware_and_risk_packages / known_risk_prefixes
    for (const antiPrefix of policy.firmware_protected_anti_brick_prefixes) {
      const lowPrefix = antiPrefix.toLowerCase();
      for (const riskPkg of cleaner.known_malware_and_risk_packages) {
        assert.equal(
          riskPkg.toLowerCase().startsWith(lowPrefix),
          false,
          `Prefixo anti-brick '${antiPrefix}' não pode colidir com malware '${riskPkg}'`,
        );
      }
      for (const riskPref of cleaner.known_risk_prefixes) {
        assert.equal(
          riskPref.toLowerCase().startsWith(lowPrefix) || lowPrefix.startsWith(riskPref.toLowerCase()),
          false,
          `Prefixo anti-brick '${antiPrefix}' não pode colidir com prefixo de risco '${riskPref}'`,
        );
      }
    }

    // Blindagem v4.3.3: 5 novos parasitas reais de fábrica Rockchip presentes e com ZERO colisão anti-brick
    const rockchipParasitesV433 = [
      'com.charon.rocketfly',
      'com.simple.appstore.flymarket',
      'com.waxrain.airplaydmr',
      'com.rockchips.mediacenter',
      'com.rockchips.dlna',
    ] as const;
    const antiBrickExactLower = new Set(
      policy.firmware_protected_anti_brick_packages.map((p) => p.toLowerCase()),
    );
    for (const parasitePkg of rockchipParasitesV433) {
      assert.ok(
        cleaner.known_malware_and_risk_packages.includes(parasitePkg),
        `Parasita Rockchip v4.3.3 ausente em contracts/security-policy.json: ${parasitePkg}`,
      );
      assert.ok(
        ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages.includes(parasitePkg),
        `Parasita Rockchip v4.3.3 ausente em ON_DEVICE_CLEANER_POLICY: ${parasitePkg}`,
      );
      assert.equal(
        antiBrickExactLower.has(parasitePkg.toLowerCase()),
        false,
        `Parasita Rockchip v4.3.3 '${parasitePkg}' não pode colidir com firmware_protected_anti_brick_packages`,
      );
      for (const antiPrefix of policy.firmware_protected_anti_brick_prefixes) {
        assert.equal(
          parasitePkg.toLowerCase().startsWith(antiPrefix.toLowerCase()),
          false,
          `Parasita Rockchip v4.3.3 '${parasitePkg}' não pode colidir com prefixo anti-brick '${antiPrefix}'`,
        );
      }
    }

    // Modo Fábrica Enxuto (keep_standard_streaming_apps = false) preservado sem quebrar
    const lean = buildDeviceCleanerPolicyPayload(policy, ['com.multimarca.tvapp'], {
      keep_standard_streaming_apps: false,
    });
    assert.equal(lean.policy_version, '4.1.0');
    assert.equal(lean.firmware_protected_anti_brick_prefixes.length, 31);
    assert.ok(lean.firmware_protected_anti_brick_prefixes.includes('com.xiaomi.mitv.'));
    assert.ok(lean.firmware_protected_anti_brick_prefixes.includes('com.amazon.tv.'));
    assert.ok(lean.firmware_protected_anti_brick_prefixes.includes('com.tcl.'));
    assert.ok(lean.safe_whitelist_packages.includes('com.multimarca.tvapp'));
    assert.ok(lean.safe_whitelist_packages.includes('com.amazon.tv.launcher'));
    assert.ok(lean.safe_whitelist_packages.includes('com.xiaomi.mitv.settings'));
    assert.equal(lean.safe_whitelist_packages.includes('com.google.android.youtube.tv'), false);
    assert.equal(lean.safe_whitelist_packages.includes('com.netflix.ninja'), false);
    assert.equal(lean.safe_whitelist_packages.includes('com.amazon.amazonvideo.livingroom'), false);
    assert.equal(lean.safe_whitelist_packages.includes('br.com.claro.now.smarttvclient'), false);

    // Provisiona app + dispositivo e verifica entrega real em GET /api/v1/device/config
    const upRes = await reqJson<{ application: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: partnerToken,
        body: {
          name: 'MultiMarca Player TV',
          package_name: 'com.multimarca.tvplayer',
          filename: 'multimarca-tv.apk',
          file_base64: buildMinimalApkBuffer('MULTIMARCA_TV').toString('base64'),
          version_code: 432,
          version_name: '4.3.2',
        },
      },
    );
    assert.equal(upRes.status, 201);
    const tvAppId = upRes.json.data!.application.id;

    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente MultiMarca v432' },
    });
    assert.equal(custRes.status, 201);

    const tokRes = await reqJson<{ enrollment_token: string; download_apk_url: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: partnerToken,
        body: { customer_id: custRes.json.data!.id, tv_app_id: tvAppId, plan_type: 'MONTHLY' },
      },
    );
    assert.equal(tokRes.status, 201);
    assert.ok(
      tokRes.json.data!.download_apk_url.endsWith('/downloads/newlauncher-tv-v5.0.0-release.apk'),
    );

    const beforeEnrollMs = Date.now();
    const enrRes = await reqJson<{
      device_id: string;
      device_token: string;
      server_time: string;
      server_time_epoch_ms: number;
      signing_keys: { policy_hmac_secret: string; command_hmac_secret: string };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tokRes.json.data!.enrollment_token,
        device_public_key: 'ed25519_v432_config_test_000000001',
        wg_public_key: 'wg_v432_config_test_00000000000000001=',
      },
    });
    assert.equal(enrRes.status, 201);
    assert.ok(typeof enrRes.json.data!.server_time === 'string');
    assert.ok(enrRes.json.data!.server_time_epoch_ms >= beforeEnrollMs - 5000);

    const deviceId = enrRes.json.data!.device_id;
    const deviceToken = enrRes.json.data!.device_token;

    // Simula dispositivo com devices.tv_app_package = NULL e sem vpn_app_policies -> fallback deve auto-curar via primaryTvAppDownload!
    await app.db.execute('UPDATE devices SET tv_app_package = NULL WHERE id = ?', [deviceId]);
    await app.db.execute('DELETE FROM vpn_app_policies WHERE device_id = ?', [deviceId]);

    const cfgRes = await reqJson<{
      server_time: string;
      server_time_epoch_ms: number;
      signing_keys: { policy_hmac_secret: string; command_hmac_secret: string };
      protected_packages: string[];
      never_route_prefixes: string[];
      vpn_policy: { package_name: string } | null;
      cleaner_policy: {
        policy_version: string;
        safe_whitelist_packages: string[];
        known_risk_packages: string[];
        known_risk_prefixes: string[];
        high_risk_permissions: string[];
        firmware_protected_anti_brick_prefixes: string[];
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgRes.status, 200);

    const cfg = cfgRes.json.data!;
    assert.ok(typeof cfg.server_time === 'string');
    assert.ok(typeof cfg.server_time_epoch_ms === 'number' && cfg.server_time_epoch_ms > 1_700_000_000_000);
    assert.equal(
      cfg.signing_keys.policy_hmac_secret,
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, deviceId),
    );
    assert.equal(
      cfg.signing_keys.command_hmac_secret,
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, deviceId),
    );
    assert.equal(cfg.protected_packages.length, 127);
    assert.equal(cfg.never_route_prefixes.length, 8);
    assert.equal(
      cfg.vpn_policy?.package_name,
      'com.multimarca.tvplayer',
      'Fallback de pacote TV (primaryTvAppDownload) deve auto-curar vpn_policy mesmo com devices.tv_app_package = NULL',
    );
    assert.equal(cfg.cleaner_policy.policy_version, '4.1.0');
    assert.equal(cfg.cleaner_policy.known_risk_packages.length, 90);
    assert.equal(cfg.cleaner_policy.known_risk_prefixes.length, 46);
    assert.equal(cfg.cleaner_policy.high_risk_permissions.length, 13);
    assert.equal(cfg.cleaner_policy.firmware_protected_anti_brick_prefixes.length, 31);
    assert.ok(cfg.cleaner_policy.known_risk_packages.includes('x.cpe'));
    assert.ok(cfg.cleaner_policy.known_risk_packages.includes('com.brd.earnrewards'));
    assert.ok(cfg.cleaner_policy.known_risk_packages.includes('com.android.vo1d'));
    for (const parasitePkg of rockchipParasitesV433) {
      assert.ok(
        cfg.cleaner_policy.known_risk_packages.includes(parasitePkg),
        `Parasita Rockchip v4.3.3 ausente em /device/config cleaner_policy.known_risk_packages: ${parasitePkg}`,
      );
    }
    assert.ok(cfg.cleaner_policy.safe_whitelist_packages.includes('br.com.claro.now.smarttvclient'));
    assert.ok(cfg.cleaner_policy.safe_whitelist_packages.includes('com.lonelycatgames.Xplore'));

    // Heartbeat também devolve server_time + server_time_epoch_ms
    const hbRes = await reqJson<{ server_time: string; server_time_epoch_ms: number }>(
      baseUrl,
      'POST',
      '/api/v1/device/heartbeat',
      {
        token: deviceToken,
        body: { state: 'DIRECT_OK', direct_ok: true, vpn_active: false },
      },
    );
    assert.equal(hbRes.status, 200);
    assert.ok(typeof hbRes.json.data!.server_time === 'string');
    assert.ok(
      typeof hbRes.json.data!.server_time_epoch_ms === 'number' &&
        hbRes.json.data!.server_time_epoch_ms > 1_700_000_000_000,
    );
  });

  it('3) Reciclagem automática da pool vpn_peers: 252 IPs históricos inativos NÃO esgotam o 253º peer + preserva sessões ativas', async () => {
    // Cria uma VPS de teste isolada para lotar exatamente os 252 IPs (10.90.9.2..253)
    const testServerId = 'vps-recycle-test-01';
    const now = new Date().toISOString();
    const old48hIso = new Date(Date.now() - 48 * 3600_000).toISOString();
    const recent1hIso = new Date(Date.now() - 1 * 3600_000).toISOString();

    await app.db.execute(
      `INSERT INTO vpn_servers (
        id, name, provider, region, city, endpoint_host, wg_port, public_key, subnet_cidr,
        nominal_capacity_devices, measured_capacity_mbps, monthly_traffic_limit_gb,
        operational_limit_percent, active_devices_count, current_bandwidth_mbps,
        monthly_traffic_used_gb, latency_ms, health_status, access_policy_json,
        agent_key_hash, priority, enabled, last_check_at, created_at
      ) VALUES (?, 'VPS Recycle Test', 'Test', 'BR-SP', 'São Paulo', 'recycle.vpn.local', 51821,
        'NL2RecyclePubKey000000000000000000000000001=', '10.90.9.0/24',
        500, 1000, 10000, 95, 0, 0, 0, 10, 'HEALTHY', '{}', ?, 1, ?, ?, ?)`,
      [testServerId, sha256Hex('recycle_agent_key'), true, now, now],
    );

    const serverRow = (await app.db.queryOne<VpnServerRow>('SELECT * FROM vpn_servers WHERE id = ?', [
      testServerId,
    ]))!;

    // Cria 1 aparelho real para satisfazer FK de devices + 252 peers históricos ACTIVE sem sessão aberta
    const seedDevId = randomId();
    await app.db.execute(
      `INSERT INTO devices (
        id, tenant_id, customer_id, alias, online_status, vpn_status, direct_ok, created_at, updated_at
      ) VALUES (?, ?, NULL, 'Pool Historical Seed', 'ONLINE', 'OFF', ?, ?, ?)`,
      [seedDevId, tenantId, true, now, now],
    );

    // Insere 252 peers históricos (hosts .2 .. .253):
    // - host .2 tem uma sessão ATIVA (ended_at IS NULL) -> NUNCA pode ser revogado!
    // - hosts .3 .. .253 não têm sessão aberta (alguns > 48h, alguns < 24h)
    let activeSessionPeerId = '';
    for (let host = 2; host <= 253; host++) {
      const peerId = `hist-peer-${String(host).padStart(3, '0')}`;
      const createdAt = host <= 100 ? old48hIso : recent1hIso;
      await app.db.execute(
        `INSERT INTO vpn_peers (
          id, device_id, tenant_id, vpn_server_id, client_public_key,
          assigned_ip_v4, assigned_ip_v6, status, created_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, NULL)`,
        [
          peerId,
          seedDevId,
          tenantId,
          testServerId,
          `wg_hist_key_${String(host).padStart(3, '0')}_00000000000000000000000000=`,
          `10.90.9.${host}/32`,
          `fd90:4e4c:9::${host.toString(16)}/128`,
          createdAt,
        ],
      );
      if (host === 2) {
        activeSessionPeerId = peerId;
        await app.db.execute(
          `INSERT INTO vpn_sessions (
            id, device_id, tenant_id, vpn_server_id, vpn_peer_id, trigger_reason,
            started_at, ended_at, end_reason, rx_bytes, tx_bytes, recovery_confirmed, unnecessary_activation_flag
          ) VALUES (?, ?, ?, ?, ?, 'ACTIVE_VIEWER', ?, NULL, NULL, 0, 0, ?, ?)`,
          [randomId(), seedDevId, tenantId, testServerId, peerId, old48hIso, false, false],
        );
      }
    }

    // Confirma que allocateIpPair puro ainda lança VPN_SUBNET_EXHAUSTED quando todos os 252 IPs estão ocupados
    const all252 = new Set<string>(
      Array.from({ length: 252 }, (_, idx) => `10.90.9.${idx + 2}/32`),
    );
    assert.throws(() => allocateIpPair('10.90.9.0/24', all252), /VPN_SUBNET_EXHAUSTED|limite de IPs/i);

    // 253º dispositivo solicita alocação -> recicla automaticamente peers inativos > 24h e aloca SEM VPN_SUBNET_EXHAUSTED!
    const dev253Id = randomId();
    await app.db.execute(
      `INSERT INTO devices (
        id, tenant_id, customer_id, alias, online_status, vpn_status, direct_ok, created_at, updated_at
      ) VALUES (?, ?, NULL, 'TV Box 253', 'ONLINE', 'OFF', ?, ?, ?)`,
      [dev253Id, tenantId, true, now, now],
    );

    const peer253 = await allocateOrReuseVpnPeer(app.db, {
      deviceId: dev253Id,
      tenantId,
      server: serverRow,
      clientPublicKey: 'wg_device_253_key_0000000000000000000000000=',
    });
    assert.match(peer253.assigned_ip_v4, /^10\.90\.9\.\d+\/32$/);
    assert.notEqual(
      peer253.assigned_ip_v4,
      '10.90.9.2/32',
      'IP do peer com sessão ATIVA nunca pode ser roubado pela reciclagem',
    );

    // Confirma que o peer com sessão aberta permaneceu ACTIVE
    const activePeerCheck = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM vpn_peers WHERE id = ?',
      [activeSessionPeerId],
    );
    assert.equal(activePeerCheck?.status, 'ACTIVE');

    // Confirma que os peers inativos antigos (>24h, hosts 3..100 = 98 peers) foram revogados
    const revokedCountRow = await app.db.queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM vpn_peers WHERE vpn_server_id = ? AND status = 'REVOKED'`,
      [testServerId],
    );
    assert.equal(Number(revokedCountRow?.c), 98);

    // Cenário extremo: 252 peers RECENTES (< 24h), sendo 251 sem sessão ativa e 1 com sessão ativa ->
    // 254º dispositivo ainda consegue alocar revogando o peer inativo mais antigo!
    await app.db.execute(
      `UPDATE vpn_peers SET status = 'ACTIVE', revoked_at = NULL, created_at = ? WHERE vpn_server_id = ?`,
      [recent1hIso, testServerId],
    );
    // Remove o peer253 para ter exatamente 252 peers ACTIVE recentes (hosts 2..253)
    await app.db.execute('DELETE FROM vpn_peers WHERE id = ?', [peer253.id]);

    const peer254 = await allocateOrReuseVpnPeer(app.db, {
      deviceId: dev253Id,
      tenantId,
      server: serverRow,
      clientPublicKey: 'wg_device_254_key_0000000000000000000000000=',
    });
    assert.match(peer254.assigned_ip_v4, /^10\.90\.9\.\d+\/32$/);
    assert.notEqual(peer254.assigned_ip_v4, '10.90.9.2/32');

    // Limpa VPS de teste para não interferir na prioridade das VPS padrão
    await app.db.execute('UPDATE vpn_servers SET enabled = ? WHERE id = ?', [false, testServerId]);
  });

  it('4) /vpn/session/start entrega DNS duplo (1.1.1.1 + 9.9.9.9), keepalive 15s, MTU 1280, dispara WG_AGENT_RECONCILE_URL best-effort e APK v3 prioriza 0xf05368c0', async () => {
    // 4a) APK Signature Scheme v3 (0xf05368c0) tem prioridade sobre v2 (0x7109871a)
    const v2CertDer = buildSelfSignedEd25519X509Der('OldV2Key', 0x01);
    const v3CertDer = buildSelfSignedEd25519X509Der('RotatedV3Key', 0x02);
    const expectedV2Sha = sha256Hex(v2CertDer);
    const expectedV3Sha = sha256Hex(v3CertDer);
    assert.notEqual(expectedV2Sha, expectedV3Sha);

    const dualSignedApk = buildApkWithV2AndV3SigningBlock(v2CertDer, v3CertDer);
    const parsedDual = parseApkBinary(dualSignedApk);
    assert.equal(parsedDual.validZip, true);
    assert.equal(parsedDual.hasV1Signature, true);
    assert.equal(
      parsedDual.certSha256,
      expectedV3Sha,
      'Parser deve priorizar APK Signature Scheme v3 (0xf05368c0) antes de v2 (0x7109871a)',
    );

    // Também valida helper direto
    const eocdOffset = dualSignedApk.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const cdOffset = dualSignedApk.readUInt32LE(eocdOffset + 16);
    const extracted = extractCertSha256FromApkSigningBlock(dualSignedApk, cdOffset);
    assert.equal(extracted.hasSigningBlock, true);
    assert.equal(extracted.certSha256, expectedV3Sha);

    // 4b) Sobe mock local de /reconcile-now e verifica DNS duplo + keepalive 15 + POST best-effort
    const reconcileHits: Array<{ key: string | undefined; url: string | undefined }> = [];
    const mockReconcileSrv = createServer((req: IncomingMessage, res: ServerResponse) => {
      reconcileHits.push({
        key: typeof req.headers['x-vpn-server-key'] === 'string' ? req.headers['x-vpn-server-key'] : undefined,
        url: req.url,
      });
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, reconcile: { added: [], updated: [], removed: [] } }));
      });
    });
    await new Promise<void>((resolve) => mockReconcileSrv.listen(0, '127.0.0.1', resolve));
    const reconcilePort = (mockReconcileSrv.address() as AddressInfo).port;

    const prevReconcileUrl = process.env.WG_AGENT_RECONCILE_URL;
    process.env.WG_AGENT_RECONCILE_URL = `http://127.0.0.1:${reconcilePort}/reconcile-now`;

    try {
      const upApp = await reqJson<{ application: { id: string } }>(
        baseUrl,
        'POST',
        '/api/v1/partner/applications/quick-upload',
        {
          token: partnerToken,
          body: {
            name: 'Turbo V432 App',
            package_name: 'com.turbov432.tv',
            filename: 'turbov432.apk',
            file_base64: dualSignedApk.toString('base64'),
            version_code: 432,
            version_name: '4.3.2',
          },
        },
      );
      assert.equal(upApp.status, 201);

      const cust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
        token: partnerToken,
        body: { name: 'Cliente Session Start v432' },
      });
      const tok = await reqJson<{ enrollment_token: string }>(
        baseUrl,
        'POST',
        '/api/v1/enrollment/tokens',
        {
          token: partnerToken,
          body: {
            customer_id: cust.json.data!.id,
            tv_app_id: upApp.json.data!.application.id,
            plan_type: 'MONTHLY',
          },
        },
      );
      const enr = await reqJson<{ device_token: string }>(baseUrl, 'POST', '/api/v1/device/enroll', {
        body: {
          enrollment_token: tok.json.data!.enrollment_token,
          device_public_key: 'ed25519_v432_session_start_000001',
          wg_public_key: 'wg_v432_session_start_000000000000001=',
        },
      });
      assert.equal(enr.status, 201);

      const startRes = await reqJson<{
        session_id: string;
        peer: {
          address_v4: string;
          dns_v4: string;
          dns_v4_secondary: string;
          persistent_keepalive: number;
          mtu: number;
        };
      }>(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
        token: enr.json.data!.device_token,
        body: { package_name: 'com.turbov432.tv', trigger_reason: 'MANUAL_TURBO' },
      });
      assert.equal(startRes.status, 201, JSON.stringify(startRes.json));
      assert.equal(startRes.json.data!.peer.dns_v4, '1.1.1.1');
      assert.equal(startRes.json.data!.peer.dns_v4_secondary, '9.9.9.9');
      assert.equal(startRes.json.data!.peer.persistent_keepalive, 15);
      assert.equal(startRes.json.data!.peer.mtu, 1280);

      assert.equal(reconcileHits.length, 1);
      assert.equal(reconcileHits[0]!.url, '/reconcile-now');
      assert.equal(reconcileHits[0]!.key, app.config.seedVpsSp1Key);

      // 4c) Confirma infra Hostinger v4.3.2
      const composeYml = fs.readFileSync(
        path.join(repoRoot, 'infra', 'hostinger-coexist', 'docker-compose.hostinger.yml'),
        'utf8',
      );
      const nginxConf = fs.readFileSync(
        path.join(repoRoot, 'infra', 'hostinger-coexist', 'nginx.hostinger.conf'),
        'utf8',
      );
      assert.ok(composeYml.includes('NL_SYNC_INTERVAL_SECONDS: "2"'));
      assert.ok(composeYml.includes('NL_WG_PEER_MAX_MBPS: "25"'));
      assert.match(
        nginxConf,
        /https:\/\/media\.nossacidade\.site\/releases\/newlauncher-tv-v[45]\.\d+\.\d+-release\.apk/,
      );
    } finally {
      if (prevReconcileUrl === undefined) delete process.env.WG_AGENT_RECONCILE_URL;
      else process.env.WG_AGENT_RECONCILE_URL = prevReconcileUrl;
      await new Promise<void>((resolve) => mockReconcileSrv.close(() => resolve()));
    }
  });
});
