import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { PREDEFINED_REMOTE_COMMANDS } from '../src/config/security-policy.js';
import { asBool } from '../src/db/types.js';
import {
  allocateIpPair,
  buildCanonicalInputFromPolicyRow,
  type VpnPolicyDbRow,
} from '../src/modules/vpn/policy.js';
import {
  extractCertSha256FromPkcs7,
  parseApkBinary,
} from '../src/shared/apk-analyzer.js';
import {
  deriveDeviceCommandHmacSecret,
  deriveDevicePolicyHmacSecret,
  generateTotpCode,
  normalizeAndroidCertSha256,
  sha256Hex,
  signRemoteCommand,
  signVpnPolicy,
} from '../src/shared/crypto.js';

const EXPECTED_RELEASE_APK_CERT_SHA256 =
  'f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87';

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

function buildMinimalApkBuffer(label: string, sigContent?: Buffer): Buffer {
  return buildMinimalZipArchive([
    { name: 'AndroidManifest.xml', content: Buffer.from(`MANIFEST_${label}_V431`) },
    { name: 'classes.dex', content: Buffer.from(`dex\n035\0${label}_V431_DEX`) },
    { name: 'META-INF/CERT.RSA', content: sigContent ?? Buffer.from(`CERT_${label}_V431`) },
  ]);
}

function derEncodeTlv(tag: number, content: Buffer): Buffer {
  const len = content.length;
  let lenBuf: Buffer;
  if (len < 0x80) {
    lenBuf = Buffer.from([len]);
  } else if (len <= 0xff) {
    lenBuf = Buffer.from([0x81, len]);
  } else if (len <= 0xffff) {
    lenBuf = Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
  } else {
    lenBuf = Buffer.from([0x83, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }
  return Buffer.concat([Buffer.from([tag]), lenBuf, content]);
}

function berEncodeIndefiniteTlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag, 0x80]), content, Buffer.from([0x00, 0x00])]);
}

/**
 * Monta um PKCS#7 SignedData ASN.1 DER (ou BER indefinite-length) legítimo contendo um X.509 DER real.
 */
function buildPkcs7SignedData(certDer: Buffer, indefiniteOuter = false): Buffer {
  // OID 1.2.840.113549.1.7.2 (signedData)
  const oidSignedData = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02]);
  // OID 1.2.840.113549.1.7.1 (data)
  const oidData = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]);

  const version = derEncodeTlv(0x02, Buffer.from([0x01]));
  const digestAlgos = derEncodeTlv(0x31, Buffer.alloc(0));
  const encapContentInfo = derEncodeTlv(0x30, oidData);
  const certificates = derEncodeTlv(0xa0, certDer);
  const signerInfos = derEncodeTlv(0x31, Buffer.alloc(0));

  const signedDataBody = Buffer.concat([
    version,
    digestAlgos,
    encapContentInfo,
    certificates,
    signerInfos,
  ]);
  const signedData = indefiniteOuter
    ? berEncodeIndefiniteTlv(0x30, signedDataBody)
    : derEncodeTlv(0x30, signedDataBody);
  const contentWrapper = indefiniteOuter
    ? berEncodeIndefiniteTlv(0xa0, signedData)
    : derEncodeTlv(0xa0, signedData);
  const contentInfoBody = Buffer.concat([oidSignedData, contentWrapper]);
  return indefiniteOuter
    ? berEncodeIndefiniteTlv(0x30, contentInfoBody)
    : derEncodeTlv(0x30, contentInfoBody);
}

/**
 * Extrai o DER X.509 cru diretamente do bloco v2 do APK de release para construir um teste V1 PKCS#7 real.
 */
function extractRawCertDerFromReleaseApk(apkBuf: Buffer): Buffer {
  const minPos = Math.max(0, apkBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = apkBuf.length - 22; i >= minPos; i--) {
    if (
      apkBuf[i] === 0x50 &&
      apkBuf[i + 1] === 0x4b &&
      apkBuf[i + 2] === 0x05 &&
      apkBuf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset > 0);
  const cdOffset = apkBuf.readUInt32LE(eocdOffset + 16);
  const blockSize = Number(apkBuf.readBigUInt64LE(cdOffset - 24));
  let cursor = cdOffset - blockSize;
  const pairsEnd = cdOffset - 24;
  while (cursor + 12 <= pairsEnd) {
    const pairLen = Number(apkBuf.readBigUInt64LE(cursor));
    const pairId = apkBuf.readUInt32LE(cursor + 8);
    const val = apkBuf.subarray(cursor + 12, cursor + 8 + pairLen);
    cursor += 8 + pairLen;
    if (pairId === 0x7109871a || pairId === 0xf05368c0) {
      const signersLen = val.readUInt32LE(0);
      const signers = val.subarray(4, 4 + signersLen);
      const signerLen = signers.readUInt32LE(0);
      const signer = signers.subarray(4, 4 + signerLen);
      const signedDataLen = signer.readUInt32LE(0);
      const signedData = signer.subarray(4, 4 + signedDataLen);
      const digestsLen = signedData.readUInt32LE(0);
      const certsOff = 4 + digestsLen;
      const certsLen = signedData.readUInt32LE(certsOff);
      const certs = signedData.subarray(certsOff + 4, certsOff + 4 + certsLen);
      const cert0Len = certs.readUInt32LE(0);
      const cert0 = certs.subarray(4, 4 + cert0Len);
      // Confirma X.509 válido via Node crypto
      const x509 = new crypto.X509Certificate(cert0);
      assert.ok(x509.subject.length > 0);
      return Buffer.from(cert0);
    }
  }
  throw new Error('Certificado X.509 não encontrado no APK de release');
}

describe('Smart VPN v4.3.1 — Certificado X.509 real, Auto-Provisionamento, Auto-Cura /device/config e Comando ENABLE_TV_VPN', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let partnerToken: string;
  let tenantId: string;
  let repoRoot: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl431-smart-vpn-'));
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

    // Cria revendedor limpo para isolar todos os cenários da v4.3.1
    const resellerRes = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/resellers',
      {
        token: masterToken,
        body: {
          name: 'Claro Smart TV v431',
          brand_name: 'Claro Smart TV',
          slug: 'claro-smart-v431',
          owner_email: 'dono@clarov431.local',
          owner_password: 'Claro@User2026!',
          billing_mode: 'FIXED_PLAN',
        },
      },
    );
    assert.equal(resellerRes.status, 201);
    tenantId = resellerRes.json.data!.id;

    // Garante cota de apps/alterações generosa para os vários uploads deste teste
    await app.db.execute(
      `UPDATE tenants SET change_credits = 100 WHERE id = ?`,
      [tenantId],
    );
    await app.db.execute(
      `UPDATE reseller_profiles SET credit_balance = 100 WHERE tenant_id = ?`,
      [tenantId],
    );

    const pLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'dono@clarov431.local', password: 'Claro@User2026!' },
    });
    assert.equal(pLogin.status, 200);
    partnerToken = pLogin.json.data!.access_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Extrai SHA-256 REAL do X.509 DER (APK Sig Scheme v2/v3 + V1 PKCS#7 ASN.1 DER/BER + fallback sintético)', () => {
    const releaseApkPath = path.join(repoRoot, 'releases', 'newlauncher-tv-v4.3.0-release.apk');
    assert.equal(fs.existsSync(releaseApkPath), true, `APK de release esperado em ${releaseApkPath}`);

    const releaseApkBuf = fs.readFileSync(releaseApkPath);
    const parsed = parseApkBinary(releaseApkBuf);

    assert.equal(parsed.validZip, true);
    assert.equal(parsed.hasAndroidManifest, true);
    assert.equal(parsed.hasV1Signature, true);
    assert.equal(
      parsed.certSha256,
      EXPECTED_RELEASE_APK_CERT_SHA256,
      'parseApkBinary deve retornar o SHA-256 exato do certificado X.509 DER (igual ao PackageManager Android)',
    );

    // Testa extração V1 JAR PKCS#7 ASN.1 DER (sem APK Sig Block v2/v3!)
    const realCertDer = extractRawCertDerFromReleaseApk(releaseApkBuf);
    const pkcs7Der = buildPkcs7SignedData(realCertDer, false);
    const pkcs7BerIndefinite = buildPkcs7SignedData(realCertDer, true);

    assert.equal(extractCertSha256FromPkcs7(pkcs7Der), EXPECTED_RELEASE_APK_CERT_SHA256);
    assert.equal(extractCertSha256FromPkcs7(pkcs7BerIndefinite), EXPECTED_RELEASE_APK_CERT_SHA256);

    const v1OnlyApk = buildMinimalApkBuffer('V1_PKCS7_REAL', pkcs7Der);
    const parsedV1 = parseApkBinary(v1OnlyApk);
    assert.equal(parsedV1.validZip, true);
    assert.equal(parsedV1.hasV1Signature, true);
    assert.equal(
      parsedV1.certSha256,
      EXPECTED_RELEASE_APK_CERT_SHA256,
      'APK assinado apenas com V1 PKCS#7 deve extrair o mesmo X.509 DER SHA-256',
    );

    // Fallback seguro para mocks sintéticos de testes unitários antigos sem X.509 real
    const syntheticSig = Buffer.from('LEGACY_TEXT_CERT_MOCK');
    const syntheticApk = buildMinimalApkBuffer('SYNTHETIC_LEGACY', syntheticSig);
    const parsedSynthetic = parseApkBinary(syntheticApk);
    assert.equal(parsedSynthetic.certSha256, sha256Hex(syntheticSig));
  });

  it('2) quick-upload habilita default_vpn_eligible=true por padrão para apps comerciais não-protegidos e bloqueia 422 para protegidos', async () => {
    const apkUnitv = buildMinimalApkBuffer('UNITV_COMERCIAL');

    // 2a) Partner quick-upload SEM campo vpn_eligible -> default_vpn_eligible = true
    const upDefault = await reqJson<{
      application: { id: string; package_name: string; default_vpn_eligible: boolean };
      version: { cert_sha256: string };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'UniTV Comercial Claro',
        package_name: 'com.global.unitviptv',
        filename: 'unitv-claro.apk',
        file_base64: apkUnitv.toString('base64'),
        version_code: 431,
        version_name: '4.3.1',
      },
    });
    assert.equal(upDefault.status, 201, JSON.stringify(upDefault.json));
    assert.equal(upDefault.json.data!.application.default_vpn_eligible, true);

    // 2b) Partner quick-upload com vpn_eligible = '' (vazio) -> default_vpn_eligible = true
    const upEmpty = await reqJson<{
      application: { id: string; default_vpn_eligible: boolean };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'UniTV Empty Flag',
        package_name: 'com.global.unitvempty',
        vpn_eligible: '',
        filename: 'unitv-empty.apk',
        file_base64: buildMinimalApkBuffer('UNITV_EMPTY').toString('base64'),
        version_code: 10,
        version_name: '1.0.0',
      },
    });
    assert.equal(upEmpty.status, 201, JSON.stringify(upEmpty.json));
    assert.equal(upEmpty.json.data!.application.default_vpn_eligible, true);

    // 2c) Partner quick-upload com vpn_eligible = false explícito -> respeita false
    const upExplicitFalse = await reqJson<{
      application: { id: string; default_vpn_eligible: boolean };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'TV Sem VPN Explicita',
        package_name: 'com.partner.novpn',
        vpn_eligible: false,
        filename: 'novpn.apk',
        file_base64: buildMinimalApkBuffer('NO_VPN').toString('base64'),
        version_code: 11,
        version_name: '1.1.0',
      },
    });
    assert.equal(upExplicitFalse.status, 201);
    assert.equal(upExplicitFalse.json.data!.application.default_vpn_eligible, false);

    // 2d) App protegido (Netflix) SEM vpn_eligible -> NUNCA recebe default_vpn_eligible=true
    const upProtectedOmitted = await reqJson<{
      application: { id: string; default_vpn_eligible: boolean };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'Netflix Omitido',
        package_name: 'com.netflix.mediaclient',
        filename: 'netflix.apk',
        file_base64: buildMinimalApkBuffer('NETFLIX_OMIT').toString('base64'),
      },
    });
    assert.equal(upProtectedOmitted.status, 201);
    assert.equal(upProtectedOmitted.json.data!.application.default_vpn_eligible, false);

    // 2e) App protegido (YouTube / Netflix / NewLauncher / com.android.*) COM vpn_eligible=true -> HTTP 422!
    for (const protectedPkg of [
      'com.netflix.mediaclient',
      'com.google.android.youtube.tv',
      'com.newlauncher.tv',
      'com.android.chrome',
    ]) {
      const blocked = await reqJson(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
        token: partnerToken,
        body: {
          name: `Bloqueado ${protectedPkg}`,
          package_name: protectedPkg,
          vpn_eligible: true,
          filename: 'blocked.apk',
          file_base64: buildMinimalApkBuffer(`BLK_${protectedPkg}`).toString('base64'),
        },
      });
      assert.equal(blocked.status, 422, `${protectedPkg} deve retornar 422 quando vpn_eligible=true`);
      assert.equal(blocked.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');
    }

    // 2f) Master quick-upload SEM vpn_eligible -> true para COMMERCIAL_TV comercial, false para protegido
    const masterCommercial = await reqJson<{
      application: { default_vpn_eligible: boolean };
    }>(baseUrl, 'POST', '/api/v1/master/applications/quick-upload', {
      token: masterToken,
      body: {
        name: 'Master Comercial TV',
        package_name: 'com.master.commercialtv431',
        filename: 'master-tv.apk',
        file_base64: buildMinimalApkBuffer('MASTER_TV').toString('base64'),
      },
    });
    assert.equal(masterCommercial.status, 201);
    assert.equal(masterCommercial.json.data!.application.default_vpn_eligible, true);
  });

  it('3) PATCH /applications/:id (default_vpn_eligible=true) provisiona vpn_app_policies ausentes e ativa license_entitlements.vpn_authorized=true', async () => {
    // Cria app COMMERCIAL_TV inicialmente com default_vpn_eligible = false + sobe APK com cert X.509 real
    const releaseApkBuf = fs.readFileSync(
      path.join(repoRoot, 'releases', 'newlauncher-tv-v4.3.0-release.apk'),
    );
    const realCertDer = extractRawCertDerFromReleaseApk(releaseApkBuf);
    const realV1Apk = buildMinimalApkBuffer('PATCH_PROVISION_V1', buildPkcs7SignedData(realCertDer));

    const createApp = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: partnerToken,
        body: {
          name: 'Claro UniTV Patch Test',
          package_name: 'com.clarotest.unitvpatch',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: false,
          diagnostic_endpoints: ['https://api.unitv-claro.example/health'],
        },
      },
    );
    assert.equal(createApp.status, 201);
    const appId = createApp.json.data!.id;

    const uploadVer = await reqJson<{ id: string; cert_sha256: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/applications/${appId}/versions`,
      {
        token: partnerToken,
        body: {
          filename: 'unitv-patch-v1.apk',
          file_base64: realV1Apk.toString('base64'),
          version_code: 100,
          version_name: '1.0.0',
        },
      },
    );
    assert.equal(uploadVer.status, 201);
    assert.equal(uploadVer.json.data!.cert_sha256, EXPECTED_RELEASE_APK_CERT_SHA256);

    // Provisiona 2 dispositivos com este app (sem política VPN inicial porque default_vpn_eligible era false)
    const cust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente Patch VPN' },
    });
    assert.equal(cust.status, 201);

    const enrollWithApp = async (suffix: string) => {
      const tok = await reqJson<{ enrollment_token: string }>(
        baseUrl,
        'POST',
        '/api/v1/enrollment/tokens',
        {
          token: partnerToken,
          body: { customer_id: cust.json.data!.id, tv_app_id: appId, plan_type: 'MONTHLY' },
        },
      );
      assert.equal(tok.status, 201);
      const enr = await reqJson<{
        device_id: string;
        device_token: string;
        vpn_policy: unknown;
        license: { id: string };
      }>(baseUrl, 'POST', '/api/v1/device/enroll', {
        body: {
          enrollment_token: tok.json.data!.enrollment_token,
          device_public_key: `ed25519_v431_patch_${suffix}_00000000001`,
          wg_public_key: `wg_v431_patch_${suffix}_00000000000000001=`,
        },
      });
      assert.equal(enr.status, 201);
      assert.equal(enr.json.data!.vpn_policy, null);
      return enr.json.data!;
    };

    const dev1 = await enrollWithApp('d1');
    const dev2 = await enrollWithApp('d2');

    // Remove o license_entitlements de dev2 para testar também o caminho INSERT (além do UPDATE em dev1)
    await app.db.execute('DELETE FROM license_entitlements WHERE license_id = ?', [dev2.license.id]);

    // PATCH habilita default_vpn_eligible = true -> deve provisionar ambos os dispositivos!
    const patchRes = await reqJson<{
      default_vpn_eligible: boolean;
      synced_policies_count: number;
    }>(baseUrl, 'PATCH', `/api/v1/partner/applications/${appId}`, {
      token: partnerToken,
      body: { default_vpn_eligible: true },
    });
    assert.equal(patchRes.status, 200, JSON.stringify(patchRes.json));
    assert.equal(patchRes.json.data!.default_vpn_eligible, true);
    assert.equal(patchRes.json.data!.synced_policies_count, 2);

    for (const dev of [dev1, dev2]) {
      const ent = await app.db.queryOne<{
        is_primary_tv: unknown;
        vpn_authorized: unknown;
        status: string;
      }>(
        `SELECT is_primary_tv, vpn_authorized, status
         FROM license_entitlements
         WHERE license_id = ? AND application_id = ?`,
        [dev.license.id, appId],
      );
      assert.ok(ent, `Entitlement deveria existir para device ${dev.device_id}`);
      assert.equal(asBool(ent.vpn_authorized), true);
      assert.equal(asBool(ent.is_primary_tv), true);
      assert.equal(ent.status, 'ACTIVE');

      const polRow = await app.db.queryOne<VpnPolicyDbRow>(
        `SELECT * FROM vpn_app_policies
         WHERE tenant_id = ? AND device_id = ? AND enabled = ?
         ORDER BY policy_version DESC LIMIT 1`,
        [tenantId, dev.device_id, true],
      );
      assert.ok(polRow, `vpn_app_policies deveria ter sido criada para device ${dev.device_id}`);
      assert.equal(
        polRow.cert_sha256,
        normalizeAndroidCertSha256(EXPECTED_RELEASE_APK_CERT_SHA256),
      );

      const expectedSig = signVpnPolicy(
        buildCanonicalInputFromPolicyRow(polRow),
        deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, dev.device_id),
      );
      assert.equal(polRow.policy_signature, expectedSig);
    }

    // Subir nova versão com outro cert via POST /versions atualiza cert_sha256 das políticas ativas!
    const newMockSig = Buffer.from('NEW_VERSION_CERT_V2');
    const ver2Apk = buildMinimalApkBuffer('PATCH_PROVISION_V2', newMockSig);
    const uploadVer2 = await reqJson<{ cert_sha256: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/applications/${appId}/versions`,
      {
        token: partnerToken,
        body: {
          filename: 'unitv-patch-v2.apk',
          file_base64: ver2Apk.toString('base64'),
          version_code: 200,
          version_name: '2.0.0',
        },
      },
    );
    assert.equal(uploadVer2.status, 201);
    const updatedPol = await app.db.queryOne<VpnPolicyDbRow>(
      `SELECT * FROM vpn_app_policies
       WHERE tenant_id = ? AND device_id = ? AND enabled = ?
       ORDER BY policy_version DESC LIMIT 1`,
      [tenantId, dev1.device_id, true],
    );
    assert.ok(updatedPol);
    assert.equal(updatedPol.policy_version, 2);
    assert.equal(updatedPol.cert_sha256, normalizeAndroidCertSha256(sha256Hex(newMockSig)));
  });

  it('4) GET /api/v1/device/config faz auto-cura de vpn_app_policies ausente ou com cert_sha256 desatualizado', async () => {
    const releaseApkBuf = fs.readFileSync(
      path.join(repoRoot, 'releases', 'newlauncher-tv-v4.3.0-release.apk'),
    );
    const realCertDer = extractRawCertDerFromReleaseApk(releaseApkBuf);
    const realV1Apk = buildMinimalApkBuffer('AUTOHEAL_APP', buildPkcs7SignedData(realCertDer));

    // Quick-upload cria COMMERCIAL_TV com default_vpn_eligible = true e cert X.509 real
    const up = await reqJson<{
      application: { id: string; package_name: string };
      version: { cert_sha256: string };
    }>(baseUrl, 'POST', '/api/v1/partner/applications/quick-upload', {
      token: partnerToken,
      body: {
        name: 'AutoHeal UniTV',
        package_name: 'com.autoheal.unitv',
        filename: 'autoheal-unitv.apk',
        file_base64: realV1Apk.toString('base64'),
        version_code: 500,
        version_name: '5.0.0',
      },
    });
    assert.equal(up.status, 201);
    assert.equal(up.json.data!.version.cert_sha256, EXPECTED_RELEASE_APK_CERT_SHA256);
    const appId = up.json.data!.application.id;

    const cust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente AutoHeal' },
    });
    const tok = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: partnerToken,
        body: { customer_id: cust.json.data!.id, tv_app_id: appId, plan_type: 'MONTHLY' },
      },
    );
    const enr = await reqJson<{
      device_id: string;
      device_token: string;
      license: { id: string };
    }>(baseUrl, 'POST', '/api/v1/device/enroll', {
      body: {
        enrollment_token: tok.json.data!.enrollment_token,
        device_public_key: 'ed25519_v431_autoheal_000000000001',
        wg_public_key: 'wg_v431_autoheal_00000000000000001=',
      },
    });
    assert.equal(enr.status, 201);
    const deviceId = enr.json.data!.device_id;
    const deviceToken = enr.json.data!.device_token;
    const licenseId = enr.json.data!.license.id;

    // 4a) Simula aparelho legado SEM vpn_app_policies ativa e com vpn_authorized=false
    await app.db.execute('DELETE FROM vpn_app_policies WHERE device_id = ?', [deviceId]);
    await app.db.execute(
      'UPDATE license_entitlements SET vpn_authorized = ? WHERE license_id = ?',
      [false, licenseId],
    );

    const cfgHealedMissing = await reqJson<{
      vpn_policy: {
        package_name: string;
        cert_sha256: string;
        policy_version: number;
        policy_signature: string;
      } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgHealedMissing.status, 200);
    assert.ok(cfgHealedMissing.json.data!.vpn_policy, 'Auto-cura deve recriar vpn_policy ausente');
    assert.equal(cfgHealedMissing.json.data!.vpn_policy!.package_name, 'com.autoheal.unitv');
    assert.equal(
      cfgHealedMissing.json.data!.vpn_policy!.cert_sha256,
      normalizeAndroidCertSha256(EXPECTED_RELEASE_APK_CERT_SHA256),
    );

    const entAfterHeal = await app.db.queryOne<{ vpn_authorized: unknown }>(
      'SELECT vpn_authorized FROM license_entitlements WHERE license_id = ? AND application_id = ?',
      [licenseId, appId],
    );
    assert.equal(asBool(entAfterHeal?.vpn_authorized), true);

    // 4b) Chamada repetida em /device/config NÃO gera nova versão nem muda assinatura (idempotência)
    const cfgSecond = await reqJson<{
      vpn_policy: { policy_version: number; policy_signature: string } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgSecond.status, 200);
    assert.equal(
      cfgSecond.json.data!.vpn_policy!.policy_signature,
      cfgHealedMissing.json.data!.vpn_policy!.policy_signature,
    );
    assert.equal(
      cfgSecond.json.data!.vpn_policy!.policy_version,
      cfgHealedMissing.json.data!.vpn_policy!.policy_version,
    );

    // 4c) Simula cert_sha256 desatualizado (ex.: hash antigo bugado da v4.3.0) -> auto-cura atualiza cert + HMAC!
    const staleCert = 'A'.repeat(64);
    await app.db.execute(
      'UPDATE vpn_app_policies SET cert_sha256 = ? WHERE device_id = ? AND enabled = ?',
      [staleCert, deviceId, true],
    );

    const cfgHealedStale = await reqJson<{
      vpn_policy: { cert_sha256: string; policy_version: number; policy_signature: string } | null;
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgHealedStale.status, 200);
    assert.ok(cfgHealedStale.json.data!.vpn_policy);
    assert.equal(
      cfgHealedStale.json.data!.vpn_policy!.cert_sha256,
      normalizeAndroidCertSha256(EXPECTED_RELEASE_APK_CERT_SHA256),
    );
    assert.ok(
      cfgHealedStale.json.data!.vpn_policy!.policy_version >
        cfgHealedMissing.json.data!.vpn_policy!.policy_version,
    );

    // Valida que a assinatura HMAC da política auto-curada é 100% íntegra
    const healedDbRow = await app.db.queryOne<VpnPolicyDbRow>(
      `SELECT * FROM vpn_app_policies
       WHERE tenant_id = ? AND device_id = ? AND enabled = ?
       ORDER BY policy_version DESC LIMIT 1`,
      [tenantId, deviceId, true],
    );
    assert.ok(healedDbRow);
    const expectedHmac = signVpnPolicy(
      buildCanonicalInputFromPolicyRow(healedDbRow),
      deriveDevicePolicyHmacSecret(app.config.policyHmacSecret, deviceId),
    );
    assert.equal(cfgHealedStale.json.data!.vpn_policy!.policy_signature, expectedHmac);
  });

  it('5) Comando remoto assinado ENABLE_TV_VPN (20º comando) + COLLECT_DIAGNOSTICS (21º) + v5.0.0 (27 comandos), entrega no heartbeat, bloqueio 422 para protegidos e infra', async () => {
    // 5a) Catálogo de 27 comandos sincronizado entre TS e contracts/security-policy.json
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.equal(PREDEFINED_REMOTE_COMMANDS[19], 'ENABLE_TV_VPN');
    assert.equal(PREDEFINED_REMOTE_COMMANDS[20], 'COLLECT_DIAGNOSTICS');
    assert.equal(PREDEFINED_REMOTE_COMMANDS[26], 'OPEN_ACCESSIBILITY_GUIDE');

    const policyJson = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'contracts', 'security-policy.json'), 'utf8'),
    ) as { remote_commands: string[] };
    assert.deepEqual(policyJson.remote_commands, [...PREDEFINED_REMOTE_COMMANDS]);

    // 5b) Compatibilidade intacta de allocateIpPair('10.90.1.0/24', ...) -> fd90:4e4c::2/128
    assert.deepEqual(allocateIpPair('10.90.1.0/24', new Set()), {
      v4: '10.90.1.2/32',
      v6: 'fd90:4e4c::2/128',
    });

    // Provisiona app + dispositivo para testar ENABLE_TV_VPN
    const up = await reqJson<{ application: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications/quick-upload',
      {
        token: partnerToken,
        body: {
          name: 'Remote VPN TV App',
          package_name: 'com.remotevpn.unitv',
          filename: 'remotevpn-unitv.apk',
          file_base64: buildMinimalApkBuffer('REMOTE_VPN_TV').toString('base64'),
          version_code: 431,
          version_name: '4.3.1',
        },
      },
    );
    assert.equal(up.status, 201);
    const appId = up.json.data!.application.id;

    const cust = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente Comando ENABLE_TV_VPN' },
    });
    const tok = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: partnerToken,
        body: { customer_id: cust.json.data!.id, tv_app_id: appId, plan_type: 'MONTHLY' },
      },
    );
    const enr = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tok.json.data!.enrollment_token,
          device_public_key: 'ed25519_v431_cmd_vpn_0000000000001',
          wg_public_key: 'wg_v431_cmd_vpn_000000000000000001=',
        },
      },
    );
    assert.equal(enr.status, 201);
    const deviceId = enr.json.data!.device_id;
    const deviceToken = enr.json.data!.device_token;

    // 5c) Rejeita 422 se tentar enviar ENABLE_TV_VPN para qualquer pacote protegido no payload
    for (const protectedPkg of [
      'com.netflix.mediaclient',
      'com.google.android.youtube.tv',
      'com.newlauncher.tv',
      'com.android.settings',
    ]) {
      const rejected = await reqJson(baseUrl, 'POST', `/api/v1/partner/devices/${deviceId}/commands`, {
        token: partnerToken,
        body: {
          command_type: 'ENABLE_TV_VPN',
          payload: { package_name: protectedPkg },
        },
      });
      assert.equal(
        rejected.status,
        422,
        `ENABLE_TV_VPN deve rejeitar pacote protegido '${protectedPkg}' com 422`,
      );
      assert.equal(rejected.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');
    }

    // 5c.2) Rejeita 422 também quando payload não informa package_name mas devices.tv_app_package é protegido
    await app.db.execute('UPDATE devices SET tv_app_package = ? WHERE id = ?', [
      'com.google.android.youtube.tv',
      deviceId,
    ]);
    const rejectedByDevicePkg = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${deviceId}/commands`,
      {
        token: partnerToken,
        body: { command_type: 'ENABLE_TV_VPN', payload: {} },
      },
    );
    assert.equal(rejectedByDevicePkg.status, 422);
    assert.equal(rejectedByDevicePkg.json.error?.code, 'PROTECTED_APP_FORBIDDEN_IN_VPN');
    await app.db.execute('UPDATE devices SET tv_app_package = ? WHERE id = ?', [
      'com.remotevpn.unitv',
      deviceId,
    ]);

    // 5d) Remove política VPN do dispositivo para provar que ENABLE_TV_VPN aciona ensureDevicePrimaryAppVpnPolicy antes de entregar o comando!
    await app.db.execute('DELETE FROM vpn_app_policies WHERE device_id = ?', [deviceId]);

    const cmdRes = await reqJson<{
      id: string;
      tenant_id: string;
      device_id: string;
      command_type: string;
      payload_json: string;
      nonce: string;
      signature: string;
      expires_at: string;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${deviceId}/commands`, {
      token: partnerToken,
      body: {
        command_type: 'ENABLE_TV_VPN',
        payload: { reason: 'CLARO_NET_THROTTLING_SUPPORT' },
      },
    });
    assert.equal(cmdRes.status, 201, JSON.stringify(cmdRes.json));
    assert.equal(cmdRes.json.data!.command_type, 'ENABLE_TV_VPN');

    // Política assinada deve estar pronta no banco imediatamente após o comando!
    const provisionedPolicy = await app.db.queryOne<VpnPolicyDbRow>(
      `SELECT * FROM vpn_app_policies
       WHERE tenant_id = ? AND device_id = ? AND enabled = ?
       ORDER BY policy_version DESC LIMIT 1`,
      [tenantId, deviceId, true],
    );
    assert.ok(provisionedPolicy, 'ENABLE_TV_VPN deve garantir vpn_app_policies assinada antes de subir VPN');
    assert.equal(provisionedPolicy.package_name, 'com.remotevpn.unitv');

    // 5e) Heartbeat entrega ENABLE_TV_VPN com HMAC-SHA256 válido derivado do device_id e aceita ACK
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
      token: deviceToken,
      body: { state: 'DIRECT_DEGRADED', direct_ok: false, vpn_active: false },
    });
    assert.equal(hb.status, 200);
    const delivered = hb.json.data!.pending_commands.find((c) => c.id === cmdRes.json.data!.id);
    assert.ok(delivered, 'ENABLE_TV_VPN deve chegar em pending_commands no heartbeat');
    assert.equal(delivered!.command_type, 'ENABLE_TV_VPN');

    const expectedCmdSig = signRemoteCommand(
      {
        id: delivered!.id,
        tenant_id: delivered!.tenant_id,
        device_id: delivered!.device_id,
        command_type: delivered!.command_type,
        payload_json: delivered!.payload_json,
        nonce: delivered!.nonce,
        expires_at: delivered!.expires_at,
      },
      deriveDeviceCommandHmacSecret(app.config.commandHmacSecret, deviceId),
    );
    assert.equal(delivered!.signature, expectedCmdSig);

    const ack = await reqJson(baseUrl, 'POST', `/api/v1/device/commands/${delivered!.id}/ack`, {
      token: deviceToken,
      body: {
        nonce: delivered!.nonce,
        signature: delivered!.signature,
        status: 'EXECUTED',
        result: { vpn_active: true },
      },
    });
    assert.equal(ack.status, 200);

    // 5f) Confirma atualizações de infra Hostinger v4.3.1
    const hostingerDir = path.join(repoRoot, 'infra', 'hostinger-coexist');
    const composeYml = fs.readFileSync(path.join(hostingerDir, 'docker-compose.hostinger.yml'), 'utf8');
    const nftConf = fs.readFileSync(path.join(hostingerDir, 'newlauncher-wg.nft'), 'utf8');
    const setupSh = fs.readFileSync(path.join(hostingerDir, 'setup-hostinger-coexist.sh'), 'utf8');
    const nginxConf = fs.readFileSync(path.join(hostingerDir, 'nginx.hostinger.conf'), 'utf8');

    assert.ok(composeYml.includes('NL_SYNC_INTERVAL_SECONDS: "2"'));
    assert.ok(composeYml.includes('NL_WG_PEER_MAX_MBPS: "25"'));
    assert.ok(
      nftConf.includes(
        'iifname "wg1" ip6 saddr { fd90:4e4c::/64, fd90:4e4c:1::/64 } oifname "eth0" counter masquerade comment "newlauncher: IPv6 NAT66 masquerade wg1"',
      ),
    );
    assert.ok(setupSh.includes('Address = 10.90.1.1/24, fd90:4e4c::1/64, fd90:4e4c:1::1/64'));
    assert.match(
      nginxConf,
      /https:\/\/media\.nossacidade\.site\/releases\/newlauncher-tv-v[45]\.\d+\.\d+-release\.apk/,
    );
  });
});
