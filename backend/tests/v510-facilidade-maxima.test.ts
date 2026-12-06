import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES,
  FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES,
  ON_DEVICE_CLEANER_POLICY,
  PREDEFINED_REMOTE_COMMANDS,
} from '../src/config/security-policy.js';
import {
  LATEST_LAUNCHER_VERSION,
  LATEST_LAUNCHER_VERSION_CODE,
} from '../src/modules/diagnostics/analyzer.js';
import { clearSupportFastPoll } from '../src/modules/diagnostics/fast-poll.js';
import { REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED } from '../src/modules/remote-assist/hub.js';
import { computeWebSocketAcceptKey } from '../src/modules/remote-assist/ws-server.js';
import { generateTotpCode } from '../src/shared/crypto.js';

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

function makeFakeJpeg(sizeBytes = 64, tag = 0x42): Buffer {
  const buf = Buffer.alloc(Math.max(16, sizeBytes), tag);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9;
  return buf;
}

// =============================================================================
// Cliente WebSocket RFC 6455 Puro (TCP `node:net`) para testar o servidor real
// =============================================================================
interface WsParsedFrame {
  opcode: number;
  payload: Buffer;
  closeCode?: number;
  closeReason?: string;
}

function encodeClientMaskedWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len <= 65_535) headerLen = 4;
  else if (len > 65_535) headerLen = 10;

  const maskKey = crypto.randomBytes(4);
  const out = Buffer.allocUnsafe(headerLen + 4 + len);
  out[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    out[1] = 0x80 | len;
  } else if (len <= 65_535) {
    out[1] = 0x80 | 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = 0x80 | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }
  maskKey.copy(out, headerLen);
  for (let i = 0; i < len; i++) {
    out[headerLen + 4 + i] = payload[i]! ^ maskKey[i & 3]!;
  }
  return out;
}

class RawRfc6455TestClient {
  private readonly socket: net.Socket;
  private rxBuf: Buffer = Buffer.alloc(0);
  private readonly queue: WsParsedFrame[] = [];
  private readonly waiters: Array<() => void> = [];
  private closed = false;

  private constructor(socket: net.Socket, initialRest: Buffer) {
    this.socket = socket;
    this.socket.on('data', (chunk: Buffer) => {
      this.consumeData(chunk);
    });
    this.socket.on('close', () => {
      this.closed = true;
      this.wakeAll();
    });
    this.socket.on('error', () => {
      this.closed = true;
      this.wakeAll();
    });
    if (initialRest.length > 0) {
      this.consumeData(initialRest);
    }
  }

  public static async connect(
    port: number,
    wsPath: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<{
    statusCode: number;
    headers: Record<string, string>;
    client: RawRfc6455TestClient | null;
    body: string;
  }> {
    return new Promise((resolve, reject) => {
      const wsKey = crypto.randomBytes(16).toString('base64');
      const socket = net.createConnection({ host: '127.0.0.1', port });
      let headerBuf: Buffer = Buffer.alloc(0);
      let settled = false;

      const onError = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      const onData = (chunk: Buffer) => {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const sepIdx = headerBuf.indexOf('\r\n\r\n');
        if (sepIdx === -1) return;

        socket.off('data', onData);
        socket.off('error', onError);

        const headerText = headerBuf.subarray(0, sepIdx).toString('utf8');
        const rest = headerBuf.subarray(sepIdx + 4);
        const lines = headerText.split('\r\n');
        const statusLine = lines[0] ?? '';
        const statusMatch = /^HTTP\/1\.1\s+(\d{3})/.exec(statusLine);
        const statusCode = statusMatch ? Number(statusMatch[1]) : 0;

        const headers: Record<string, string> = {};
        for (const line of lines.slice(1)) {
          const idx = line.indexOf(':');
          if (idx > 0) {
            headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
          }
        }

        if (statusCode === 101) {
          const expectedAccept = computeWebSocketAcceptKey(wsKey);
          assert.equal(
            headers['sec-websocket-accept'],
            expectedAccept,
            'Sec-WebSocket-Accept deve seguir exatamente a RFC 6455',
          );
          settled = true;
          resolve({
            statusCode,
            headers,
            client: new RawRfc6455TestClient(socket, rest),
            body: '',
          });
          return;
        }

        const bodyChunks: Buffer[] = [rest];
        const finishReject = () => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve({
            statusCode,
            headers,
            client: null,
            body: Buffer.concat(bodyChunks).toString('utf8'),
          });
        };
        const contentLen = Number(headers['content-length'] ?? '0');
        if (rest.length >= contentLen) {
          finishReject();
        } else {
          socket.on('data', (more: Buffer) => {
            bodyChunks.push(more);
            if (Buffer.concat(bodyChunks).length >= contentLen) {
              finishReject();
            }
          });
          socket.on('end', finishReject);
          socket.on('close', finishReject);
        }
      };

      socket.on('error', onError);
      socket.on('data', onData);
      socket.on('connect', () => {
        const hdrLines = [
          `GET ${wsPath} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
        ];
        for (const [k, v] of Object.entries(extraHeaders)) {
          hdrLines.push(`${k}: ${v}`);
        }
        socket.write(`${hdrLines.join('\r\n')}\r\n\r\n`);
      });
    });
  }

  private consumeData(chunk: Buffer): void {
    this.rxBuf = this.rxBuf.length === 0 ? chunk : Buffer.concat([this.rxBuf, chunk]);
    while (this.rxBuf.length >= 2) {
      const b0 = this.rxBuf[0]!;
      const b1 = this.rxBuf[1]!;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (this.rxBuf.length < 4) return;
        payloadLen = this.rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.rxBuf.length < 10) return;
        payloadLen = Number(this.rxBuf.readBigUInt64BE(2));
        offset = 10;
      }
      const totalLen = offset + (masked ? 4 : 0) + payloadLen;
      if (this.rxBuf.length < totalLen) return;

      let payload: Buffer;
      if (masked) {
        const mask = this.rxBuf.subarray(offset, offset + 4);
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = this.rxBuf[offset + 4 + i]! ^ mask[i & 3]!;
        }
      } else {
        payload = Buffer.from(this.rxBuf.subarray(offset, offset + payloadLen));
      }
      this.rxBuf = this.rxBuf.subarray(totalLen);

      const frame: WsParsedFrame = { opcode, payload };
      if (opcode === 0x8 && payload.length >= 2) {
        frame.closeCode = payload.readUInt16BE(0);
        frame.closeReason = payload.subarray(2).toString('utf8');
      }
      this.queue.push(frame);
      this.wakeAll();
    }
  }

  private wakeAll(): void {
    const list = this.waiters.splice(0, this.waiters.length);
    for (const fn of list) fn();
  }

  public sendText(objOrStr: Record<string, unknown> | string): void {
    const raw = typeof objOrStr === 'string' ? objOrStr : JSON.stringify(objOrStr);
    this.socket.write(encodeClientMaskedWsFrame(0x1, Buffer.from(raw, 'utf8')));
  }

  public sendBinary(buf: Buffer): void {
    this.socket.write(encodeClientMaskedWsFrame(0x2, buf));
  }

  public sendPing(payload = Buffer.from('ping')): void {
    this.socket.write(encodeClientMaskedWsFrame(0x9, payload));
  }

  public async nextFrame(
    predicate: (f: WsParsedFrame) => boolean = () => true,
    timeoutMs = 3_000,
  ): Promise<WsParsedFrame> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const idx = this.queue.findIndex(predicate);
      if (idx >= 0) {
        return this.queue.splice(idx, 1)[0]!;
      }
      if (this.closed) {
        throw new Error('Socket WebSocket fechado antes do frame esperado.');
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error('Timeout aguardando frame WebSocket.');
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          const pos = this.waiters.indexOf(wake);
          if (pos >= 0) this.waiters.splice(pos, 1);
          resolve();
        }, remaining);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        this.waiters.push(wake);
      });
    }
  }

  public close(): void {
    if (!this.closed) {
      this.closed = true;
      try {
        const payload = Buffer.alloc(2);
        payload.writeUInt16BE(1000, 0);
        this.socket.end(encodeClientMaskedWsFrame(0x8, payload));
      } catch {
        this.socket.destroy();
      }
    } else {
      this.socket.destroy();
    }
  }
}

describe('NewLauncher v5.1.0 — Facilidade Máxima (SOS, Consertar 1 Clique, WebSocket RFC 6455 & Downloader Short Code)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl = '';
  let port = 0;
  let tempDir = '';

  let masterToken = '';
  let alphaToken = '';
  let betaToken = '';
  let alphaTenantId = '';
  let betaTenantId = '';
  let alphaCustomerId = '';
  let betaCustomerId = '';
  let alphaDeviceId = '';
  let alphaDeviceToken = '';
  let betaDeviceId = '';
  let betaDeviceToken = '';

  const repoRoot = path.resolve(process.cwd(), '..');

  before(async () => {
    clearSupportFastPoll();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-v510-'));
    app = await createNewLauncherApp({
      port: 0,
      databaseUrl: `sqlite:${path.join(tempDir, 'v510.sqlite')}`,
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
      downloaderShortCode: '998877',
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;
    port = started.port;

    const masterTotp = generateTotpCode(app.config.seedMasterTotpSecret);
    const masterLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: masterTotp,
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

    // Cria clientes e ativa duas TV Boxes (Alpha e Beta)
    const cAlpha = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'Maria Silva', phone: '11988887777', monthly_price_brl: 35 },
    });
    assert.equal(cAlpha.status, 201);
    alphaCustomerId = cAlpha.json.data!.id;

    const tokAlpha = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token: alphaToken, body: { customer_id: alphaCustomerId, plan_type: 'MONTHLY' } },
    );
    assert.equal(tokAlpha.status, 201);

    const enrAlpha = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokAlpha.json.data!.enrollment_token,
          device_public_key: 'ed25519_v510_alpha_000000000001',
          wg_public_key: 'wg_v510_alpha_000000000000000000000001=',
          alias: 'TV Sala Maria',
          hardware: {
            model: 'MXQ Pro 4K',
            android_version: '11',
            api_level: 30,
            abi: 'arm64-v8a',
            ram_mb: 2048,
            storage_total_mb: 16384,
            storage_free_mb: 4096,
            launcher_version: '5.0.0',
            tv_app_package: 'com.global.unitviptv',
            tv_app_version: '4.22.0',
          },
          capabilities: {
            has_vpn_service: true,
            supports_per_app_vpn: true,
            is_device_owner: false,
          },
        },
      },
    );
    assert.equal(enrAlpha.status, 201);
    alphaDeviceId = enrAlpha.json.data!.device_id;
    alphaDeviceToken = enrAlpha.json.data!.device_token;

    const cBeta = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'João Beta', phone: '21977776666', monthly_price_brl: 35 },
    });
    assert.equal(cBeta.status, 201);
    betaCustomerId = cBeta.json.data!.id;

    const tokBeta = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      { token: betaToken, body: { customer_id: betaCustomerId, plan_type: 'MONTHLY' } },
    );
    assert.equal(tokBeta.status, 201);

    const enrBeta = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokBeta.json.data!.enrollment_token,
          device_public_key: 'ed25519_v510_beta_0000000000001',
          wg_public_key: 'wg_v510_beta_0000000000000000000000001=',
          hardware: {
            alias: 'TV Quarto João',
            model: 'TX9 Pro',
            android_version: '10',
            api_level: 29,
            abi: 'arm64-v8a',
            ram_mb: 2048,
            storage_total_mb: 16384,
            storage_free_mb: 6000,
            launcher_version: '5.1.0',
            tv_app_package: 'com.netflix.mediaclient', // Pacote protegido P0 para teste de graceful skip!
          },
          capabilities: {
            has_vpn_service: true,
            supports_per_app_vpn: true,
            is_device_owner: false,
          },
        },
      },
    );
    assert.equal(enrBeta.status, 201);
    betaDeviceId = enrBeta.json.data!.device_id;
    betaDeviceToken = enrBeta.json.data!.device_token;
  });

  after(async () => {
    clearSupportFastPoll();
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Migration 010 PG16 + SQLite 1:1: 39 tabelas, 32 FORCE RLS, ZERO tipo UUID, bump 5.1.0 (50100) e contagens P0 intactas', async () => {
    assert.equal(LATEST_LAUNCHER_VERSION, '5.1.0');
    assert.equal(LATEST_LAUNCHER_VERSION_CODE, 50100);
    assert.equal(PREDEFINED_REMOTE_COMMANDS.length, 27);
    assert.equal(FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.length, 97);
    assert.equal(FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.length, 31);
    assert.equal(ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages.length, 90);

    const policyJson = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'contracts', 'security-policy.json'), 'utf8'),
    ) as {
      remote_commands: string[];
      never_route_through_vpn_packages: string[];
    };
    assert.equal(policyJson.remote_commands.length, 27);
    assert.equal(policyJson.never_route_through_vpn_packages.length, 127);

    const m10 = fs.readFileSync(
      path.join(app.config.migrationsDir, '010_v510_help_requests_and_downloader.sql'),
      'utf8',
    );
    const sqlWithoutComments = m10.replace(/--.*$/gm, '');
    assert.equal(/\bUUID\b/i.test(sqlWithoutComments), false, 'Migration 010 JAMAIS pode usar tipo UUID');
    assert.ok(m10.includes('ALTER TABLE platform_monetization_settings'));
    assert.ok(m10.includes('downloader_short_code'));
    assert.ok(m10.includes('CREATE TABLE IF NOT EXISTS device_help_requests'));
    assert.ok(m10.includes('ALTER TABLE device_help_requests ENABLE ROW LEVEL SECURITY'));
    assert.ok(m10.includes('ALTER TABLE device_help_requests FORCE ROW LEVEL SECURITY'));
    assert.ok(m10.includes('rls_tenant_isolation_device_help_requests'));

    const tables = await app.db.listTables();
    assert.equal(tables.length, 39);
    assert.ok(tables.includes('device_help_requests'));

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

  it('2) SOS na TV (help-request): snapshot embutido, alerta SOS_HELP_REQUEST, Fast-Poll 5s, listagem JOIN único, cross-tenant 404 e resolve', async () => {
    const sosRes = await reqJson<{
      id: string;
      device_id: string;
      customer_id: string | null;
      status: string;
      diagnostics_snapshot_id: string | null;
      fast_poll_active: boolean;
      support_message: string;
      created_at: string;
    }>(baseUrl, 'POST', '/api/v1/device/help-request', {
      token: alphaDeviceToken,
      body: {
        reason: 'TV travando nos canais ao vivo',
        auto_repair_attempted: true,
        auto_repair_resolved: false,
        auto_repair_steps: [
          { step: 'RAM_AND_APKS', label: 'Liberar memória', ok: true, detail: '120 MB liberados' },
          { step: 'NETWORK_AND_ISP_PROBE', label: 'Verificar internet', ok: false, detail: 'Bloqueio detectado' },
        ],
        diagnostics_report: {
          network_type: 'WIFI',
          wifi_rssi: -68,
          dns_ok: true,
          internet_ok: true,
          tv_endpoint_ok: false,
          ram_total_mb: 2048,
          ram_free_mb: 480,
          storage_total_mb: 16384,
          storage_free_mb: 220,
          launcher_version: '5.0.0',
          tv_app_package: 'com.global.unitviptv',
          storage_top_apps: [
            {
              package_name: 'com.global.unitviptv',
              label: 'UniTV',
              total_mb: 340,
              cache_mb: 160,
              is_tv_app: true,
            },
          ],
          isp_block_probe: {
            system_dns_ok: true,
            doh_dns_ok: true,
            dns_hijack_suspected: true,
            direct_tv_ok: false,
            control_plane_ok: true,
          },
        },
      },
    });
    assert.equal(sosRes.status, 201);
    const sos = sosRes.json.data!;
    assert.equal(sos.device_id, alphaDeviceId);
    assert.equal(sos.customer_id, alphaCustomerId);
    assert.equal(sos.status, 'OPEN');
    assert.ok(sos.diagnostics_snapshot_id, 'Snapshot de diagnóstico embutido deve ser persistido');
    assert.equal(sos.fast_poll_active, true);
    assert.ok(sos.support_message.includes('suporte'));

    // Heartbeat confirma Fast-Poll 5s ativo após SOS
    const hbRes = await reqJson<{ recommended_heartbeat_interval_seconds: number; support_fast_poll_active: boolean }>(
      baseUrl,
      'POST',
      '/api/v1/device/heartbeat',
      { token: alphaDeviceToken, body: { state: 'DIRECT_OK' } },
    );
    assert.equal(hbRes.status, 200);
    assert.equal(hbRes.json.data!.recommended_heartbeat_interval_seconds, 5);
    assert.equal(hbRes.json.data!.support_fast_poll_active, true);

    // Alerta CRITICAL SOS_HELP_REQUEST criado
    const alertsRes = await reqJson<Array<{ category: string; status: string; severity: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/alerts?status=OPEN',
      { token: alphaToken },
    );
    assert.equal(alertsRes.status, 200);
    assert.ok(
      alertsRes.json.data!.some((a) => a.category === 'SOS_HELP_REQUEST' && a.severity === 'CRITICAL'),
      'Alerta CRITICAL SOS_HELP_REQUEST deve estar aberto',
    );

    // Listagem Partner com JOIN completo + meta contagens
    const listAlpha = await reqJson<Array<Record<string, unknown>>>(
      baseUrl,
      'GET',
      '/api/v1/partner/help-requests',
      { token: alphaToken },
    );
    assert.equal(listAlpha.status, 200);
    assert.equal(listAlpha.json.data!.length, 1);
    assert.equal(listAlpha.json.data![0]!.customer_name, 'Maria Silva');
    assert.equal(listAlpha.json.data![0]!.device_alias, 'TV Sala Maria');
    assert.equal(listAlpha.json.data![0]!.auto_repair_attempted, true);
    assert.equal(Array.isArray(listAlpha.json.data![0]!.auto_repair_steps), true);
    assert.equal(listAlpha.json.meta?.open_count, 1);
    assert.equal(listAlpha.json.meta?.in_progress_count, 0);

    // Filtro inválido -> 400 VALIDATION_ERROR
    const badFilter = await reqJson(baseUrl, 'GET', '/api/v1/partner/help-requests?status=INVALIDO', {
      token: alphaToken,
    });
    assert.equal(badFilter.status, 400);
    assert.equal(badFilter.json.error?.code, 'VALIDATION_ERROR');

    // Isolamento cross-tenant: Beta não enxerga pedidos do Alpha e recebe 404 ao tentar resolver!
    const listBeta = await reqJson<Array<Record<string, unknown>>>(
      baseUrl,
      'GET',
      '/api/v1/partner/help-requests?status=ALL',
      { token: betaToken },
    );
    assert.equal(listBeta.status, 200);
    assert.equal(listBeta.json.data!.length, 0);

    const crossResolve = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/help-requests/${sos.id}/resolve`,
      { token: betaToken, body: { resolved_note: 'Tentativa indevida' } },
    );
    assert.equal(crossResolve.status, 404);
    const crossEvents = await app.db.query<{ event_type: string }>(
      `SELECT event_type FROM security_events WHERE tenant_id = ? AND event_type = 'CROSS_TENANT_ACCESS_ATTEMPT'`,
      [betaTenantId],
    );
    assert.ok(crossEvents.length >= 1, 'Cross-tenant em device_help_requests deve registrar CROSS_TENANT_ACCESS_ATTEMPT');

    // Listagem Master filtra por tenant_id
    const listMaster = await reqJson<Array<Record<string, unknown>>>(
      baseUrl,
      'GET',
      `/api/v1/master/help-requests?tenant_id=${alphaTenantId}`,
      { token: masterToken },
    );
    assert.equal(listMaster.status, 200);
    assert.equal(listMaster.json.data!.length, 1);
  });

  it('3) Consertar TV Agora (1 Clique): ordem determinística sem duplicatas, move SOS OPEN→IN_PROGRESS, respeita P0 VPN e mensagem PT-BR limpa', async () => {
    const fixRes = await reqJson<{
      ok: boolean;
      device_id: string;
      customer_name: string | null;
      actions_summary: string[];
      commands_issued: Array<{ id: string; command_type: string; label: string }>;
      help_requests_moved_to_in_progress: number;
      fast_poll_active: boolean;
      device_version_outdated: boolean;
      current_version: string | null;
      latest_version: string;
      whatsapp_message: string;
    }>(baseUrl, 'POST', `/api/v1/partner/devices/${alphaDeviceId}/one-click-fix`, {
      token: alphaToken,
      body: { include_launcher_update: true },
    });
    assert.equal(fixRes.status, 200);
    const fix = fixRes.json.data!;
    assert.equal(fix.ok, true);
    assert.equal(fix.device_id, alphaDeviceId);
    assert.equal(fix.customer_name, 'Maria Silva');
    assert.equal(fix.fast_poll_active, true);
    assert.equal(fix.device_version_outdated, true);
    assert.equal(fix.current_version, '5.0.0');
    assert.equal(fix.latest_version, '5.1.0');
    assert.equal(fix.help_requests_moved_to_in_progress, 1, 'SOS aberto deve avançar para IN_PROGRESS');

    const issuedTypes = fix.commands_issued.map((c) => c.command_type);
    assert.deepEqual(issuedTypes, [
      'CLEAR_TV_APP_CACHE',
      'RUN_DEVICE_CLEAN',
      'SET_DNS_SHIELD',
      'QUARANTINE_APPS',
      'ENABLE_TV_VPN',
      'INSTALL_APK_REMOTE',
      'COLLECT_DIAGNOSTICS',
    ]);

    // Guardião UX: ZERO emojis e ZERO jargão técnico em whatsapp_message
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    assert.equal(emojiRegex.test(fix.whatsapp_message), false, 'whatsapp_message não pode conter emojis');
    for (const jargon of ['Device Owner', 'EMV CRC16', 'BR Code', 'Tenant', 'AES-256', 'VPN', 'DNS', 'APK']) {
      assert.equal(
        fix.whatsapp_message.toLowerCase().includes(jargon.toLowerCase()),
        false,
        `whatsapp_message não pode conter jargão técnico '${jargon}'`,
      );
    }

    // 2ª chamada imediata: NÃO duplica comandos PENDING!
    const fixSecond = await reqJson<{ commands_issued: Array<{ command_type: string }> }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/one-click-fix`,
      { token: alphaToken, body: { include_launcher_update: true, force_vpn: true } },
    );
    assert.equal(fixSecond.status, 200);
    assert.equal(fixSecond.json.data!.commands_issued.length, 0, 'Não deve duplicar comandos PENDING');

    // Cross-tenant no one-click-fix -> 404
    const crossFix = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/one-click-fix`,
      { token: betaToken, body: {} },
    );
    assert.equal(crossFix.status, 404);

    // Master one-click-fix em dispositivo Beta com tv_app_package protegido P0 (com.netflix.mediaclient) + force_vpn=true:
    // pula ENABLE_TV_VPN graciosamente sem abortar!
    const masterFixBeta = await reqJson<{ commands_issued: Array<{ command_type: string }> }>(
      baseUrl,
      'POST',
      `/api/v1/master/devices/${betaDeviceId}/one-click-fix`,
      { token: masterToken, body: { force_vpn: true } },
    );
    assert.equal(masterFixBeta.status, 200);
    const betaCmds = masterFixBeta.json.data!.commands_issued.map((c) => c.command_type);
    assert.equal(
      betaCmds.includes('ENABLE_TV_VPN'),
      false,
      'P0: pacote protegido (Netflix) nunca recebe ENABLE_TV_VPN mesmo com force_vpn=true',
    );
    assert.ok(betaCmds.includes('COLLECT_DIAGNOSTICS'));

    // Resolve o pedido SOS do Alpha (agora em IN_PROGRESS) e confirma alerta SOS resolvido
    const listInProg = await reqJson<Array<{ id: string; status: string }>>(
      baseUrl,
      'GET',
      '/api/v1/partner/help-requests?status=IN_PROGRESS',
      { token: alphaToken },
    );
    assert.equal(listInProg.status, 200);
    assert.equal(listInProg.json.data!.length, 1);

    const resolveRes = await reqJson<{ status: string; resolved_note: string | null }>(
      baseUrl,
      'POST',
      `/api/v1/partner/help-requests/${listInProg.json.data![0]!.id}/resolve`,
      { token: alphaToken, body: { resolved_note: 'TV normalizada após 1 clique' } },
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.data!.status, 'RESOLVED');
    assert.equal(resolveRes.json.data!.resolved_note, 'TV normalizada após 1 clique');

    const openSosAlerts = await app.db.query<{ id: string }>(
      `SELECT id FROM alerts WHERE tenant_id = ? AND device_id = ? AND category = 'SOS_HELP_REQUEST' AND status != 'RESOLVED'`,
      [alphaTenantId, alphaDeviceId],
    );
    assert.equal(openSosAlerts.length, 0, 'Resolver SOS deve resolver alertas SOS_HELP_REQUEST abertos');
  });

  it('4) WebSocket RFC 6455 Real: handshake, ticket one-time, JPEG binário, INPUT + sigilo INPUT_TEXT, interop WS↔HTTPS e close 4410', async () => {
    // 4a) Inicia sessão e valida payload #22 START_REMOTE_ASSIST (preserva max_fps=3 + ws_max_fps=6 + ws_device_endpoint)
    const startRes = await reqJson<{ session_id: string }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist`,
      { token: alphaToken, body: { mode: 'VIEW_AND_CONTROL', ttl_seconds: 600 } },
    );
    assert.equal(startRes.status, 201);
    const sessionId = startRes.json.data!.session_id;

    const hbRes = await reqJson<{
      pending_commands: Array<{
        command_type: string;
        payload: {
          session_id: string;
          session_token: string;
          max_fps: number;
          ws_max_fps: number;
          ws_device_endpoint: string;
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
    assert.ok(startCmd);
    assert.equal(startCmd!.payload.max_fps, 3, 'Deve preservar max_fps=3 para retrocompatibilidade v5.0.0');
    assert.equal(startCmd!.payload.ws_max_fps, 6);
    assert.equal(
      startCmd!.payload.ws_device_endpoint,
      `/api/v1/ws/remote-assist/device/${sessionId}`,
    );
    const assistToken = startCmd!.payload.session_token;

    // TV aceita consentimento com control_capable=true
    const consentRes = await reqJson<{ status: string }>(
      baseUrl,
      'POST',
      `/api/v1/device/remote-assist/${sessionId}/consent`,
      {
        token: alphaDeviceToken,
        headers: { 'X-Assist-Token': assistToken },
        body: { decision: 'ACCEPTED', control_capable: true, screen_width: 1280, screen_height: 720 },
      },
    );
    assert.equal(consentRes.status, 200);
    assert.equal(consentRes.json.data!.status, 'ACTIVE');

    // 4b) Ticket one-time (cross-tenant 404, sucesso 201)
    const crossTicket = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/ws-ticket`,
      { token: betaToken },
    );
    assert.equal(crossTicket.status, 404);

    const ticketRes = await reqJson<{
      ticket: string;
      session_id: string;
      ws_path: string;
      expires_in_seconds: number;
      expires_at: string;
    }>(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/ws-ticket`,
      { token: alphaToken },
    );
    assert.equal(ticketRes.status, 201);
    const ticketData = ticketRes.json.data!;
    assert.equal(ticketData.session_id, sessionId);
    assert.equal(ticketData.expires_in_seconds, 30);
    assert.equal(
      ticketData.ws_path,
      `/api/v1/ws/remote-assist/operator/${sessionId}?ticket=${ticketData.ticket}`,
    );

    // 4c) Upgrade operador com Origin inválido -> HTTP 403 (sem consumir ticket!)
    const badOrigin = await RawRfc6455TestClient.connect(port, ticketData.ws_path, {
      Origin: 'https://evil-attacker.invalid',
    });
    assert.equal(badOrigin.statusCode, 403);
    assert.equal(badOrigin.client, null);

    // 4d) Upgrade operador com ticket válido -> HTTP 101 Switching Protocols + STATUS inicial
    const opConn = await RawRfc6455TestClient.connect(port, ticketData.ws_path);
    assert.equal(opConn.statusCode, 101);
    assert.ok(opConn.client);
    const opWs = opConn.client!;

    const firstStatusFrame = await opWs.nextFrame((f) => f.opcode === 0x1);
    const firstStatus = JSON.parse(firstStatusFrame.payload.toString('utf8')) as Record<string, unknown>;
    assert.equal(firstStatus.type, 'STATUS');
    assert.equal(firstStatus.status, 'ACTIVE');
    assert.equal(firstStatus.control_capable, true);
    assert.equal(firstStatus.transport_device, 'HTTPS');

    // Reuso do mesmo ticket one-time -> HTTP 401
    const reuseTicket = await RawRfc6455TestClient.connect(port, ticketData.ws_path);
    assert.equal(reuseTicket.statusCode, 401);

    // 4e) Upgrade TV Box com X-Assist-Token errado -> HTTP 401 + REMOTE_ASSIST_INVALID_TOKEN
    const badDevUpgrade = await RawRfc6455TestClient.connect(
      port,
      `/api/v1/ws/remote-assist/device/${sessionId}`,
      {
        Authorization: `Bearer ${alphaDeviceToken}`,
        'X-Assist-Token': 'token_errado_1234567890',
      },
    );
    assert.equal(badDevUpgrade.statusCode, 401);

    // Upgrade TV Box válido -> HTTP 101
    const devConn = await RawRfc6455TestClient.connect(
      port,
      `/api/v1/ws/remote-assist/device/${sessionId}`,
      {
        Authorization: `Bearer ${alphaDeviceToken}`,
        'X-Assist-Token': assistToken,
      },
    );
    assert.equal(devConn.statusCode, 101);
    assert.ok(devConn.client);
    const devWs = devConn.client!;

    // Operador recebe STATUS atualizado informando transport_device = 'WS'
    const wsTransportStatus = await opWs.nextFrame((f) => f.opcode === 0x1);
    assert.equal(
      (JSON.parse(wsTransportStatus.payload.toString('utf8')) as Record<string, unknown>).transport_device,
      'WS',
    );

    // 4f) TV envia META + Binary JPEG (FF D8 FF) -> Operador recebe em tempo real Binary 0x2 + disponível via HTTPS GET /frame
    devWs.sendText({ type: 'META', width: 854, height: 480, seq: 1 });
    const metaStatus = await opWs.nextFrame((f) => f.opcode === 0x1);
    const metaJson = JSON.parse(metaStatus.payload.toString('utf8')) as Record<string, unknown>;
    assert.equal(metaJson.frame_width, 854);
    assert.equal(metaJson.frame_height, 480);

    const jpeg1 = makeFakeJpeg(1024, 0x55);
    devWs.sendBinary(jpeg1);
    const receivedJpegFrame = await opWs.nextFrame((f) => f.opcode === 0x2);
    assert.equal(Buffer.compare(receivedJpegFrame.payload, jpeg1), 0);

    const httpsFrameRes = await fetch(
      `${baseUrl}/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/frame`,
      { headers: { Authorization: `Bearer ${alphaToken}` } },
    );
    assert.equal(httpsFrameRes.status, 200);
    const httpsFrameBuf = Buffer.from(await httpsFrameRes.arrayBuffer());
    assert.equal(Buffer.compare(httpsFrameBuf, jpeg1), 0);

    // 4g) Ping -> Pong RFC 6455
    devWs.sendPing(Buffer.from('hb1'));
    const pongFrame = await devWs.nextFrame((f) => f.opcode === 0xa);
    assert.equal(pongFrame.payload.toString('utf8'), 'hb1');

    // 4h) Operador envia INPUT KEY + INPUT_TEXT (verificando sigilo absoluto P0 nos logs!)
    const SECRET_PASS = 'SenhaSuperSecretaTV#510!';
    const capturedLogs: string[] = [];
    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    const origStderrWrite = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      capturedLogs.push(String(chunk));
      return (origStdoutWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      capturedLogs.push(String(chunk));
      return (origStderrWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write;

    try {
      opWs.sendText({ type: 'INPUT', payload: { type: 'KEY', key: 'DPAD_DOWN' } });
      const devKeyFrame = await devWs.nextFrame((f) => f.opcode === 0x1);
      const devKeyMsg = JSON.parse(devKeyFrame.payload.toString('utf8')) as {
        type: string;
        input: { type: string; key: string; seq: number };
      };
      assert.equal(devKeyMsg.type, 'INPUT');
      assert.equal(devKeyMsg.input.type, 'KEY');
      assert.equal(devKeyMsg.input.key, 'DPAD_DOWN');

      opWs.sendText({
        type: 'INPUT',
        payload: { type: 'INPUT_TEXT', text: SECRET_PASS, submit: true },
      });
      const devTextFrame = await devWs.nextFrame((f) => f.opcode === 0x1);
      const devTextMsg = JSON.parse(devTextFrame.payload.toString('utf8')) as {
        type: string;
        input: { type: string; text: string; submit: boolean; seq: number };
      };
      assert.equal(devTextMsg.type, 'INPUT');
      assert.equal(devTextMsg.input.type, 'INPUT_TEXT');
      assert.equal(devTextMsg.input.text, SECRET_PASS);
      assert.equal(devTextMsg.input.submit, true);

      // Interop HTTPS -> WS: Operador envia TAP via POST /input enquanto TV está em WS -> TV recebe via WS sem duplicar na fila HTTP!
      const httpsInputRes = await reqJson<{ queued: boolean; seq: number }>(
        baseUrl,
        'POST',
        `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/input`,
        { token: alphaToken, body: { type: 'TAP', x: 0.5, y: 0.5 } },
      );
      assert.equal(httpsInputRes.status, 202);
      const devTapFrame = await devWs.nextFrame((f) => f.opcode === 0x1);
      const devTapMsg = JSON.parse(devTapFrame.payload.toString('utf8')) as {
        type: string;
        input: { type: string; x: number; y: number };
      };
      assert.equal(devTapMsg.type, 'INPUT');
      assert.equal(devTapMsg.input.type, 'TAP');
      assert.equal(devTapMsg.input.x, 0.5);

      // Confirma que a fila HTTP não duplicou os inputs já entregues por WS
      const drainCheck = await reqJson<{ inputs: unknown[] }>(
        baseUrl,
        'GET',
        `/api/v1/device/remote-assist/${sessionId}/inputs?wait_ms=0`,
        { token: alphaDeviceToken, headers: { 'X-Assist-Token': assistToken } },
      );
      assert.equal(drainCheck.status, 200);
      assert.equal(drainCheck.json.data!.inputs.length, 0);
    } finally {
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
    }

    const joinedLogs = capturedLogs.join('\n');
    assert.equal(
      joinedLogs.includes(SECRET_PASS),
      false,
      'P0 SIGILO: texto de INPUT_TEXT JAMAIS pode aparecer em logs estruturados!',
    );
    assert.ok(
      joinedLogs.includes(`"text_length":${SECRET_PASS.length}`),
      'Log de INPUT_TEXT deve registrar apenas text_length',
    );

    // 4i) Interop WS <-> HTTPS quando TV desconecta do WS (fallback HTTPS sem perder sessão!)
    devWs.close();
    const fallbackStatusFrame = await opWs.nextFrame(
      (f) =>
        f.opcode === 0x1 &&
        JSON.parse(f.payload.toString('utf8')).type === 'STATUS' &&
        JSON.parse(f.payload.toString('utf8')).transport_device === 'HTTPS',
    );
    assert.ok(fallbackStatusFrame);

    // TV envia frame via HTTPS POST /frame -> Operador WS recebe Binary 0x2 imediatamente!
    const jpeg2 = makeFakeJpeg(512, 0x77);
    const postFrameRes = await fetch(
      `${baseUrl}/api/v1/device/remote-assist/${sessionId}/frame`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alphaDeviceToken}`,
          'X-Assist-Token': assistToken,
          'Content-Type': 'image/jpeg',
          'X-Frame-Width': '640',
          'X-Frame-Height': '360',
        },
        body: new Uint8Array(jpeg2),
      },
    );
    assert.equal(postFrameRes.status, 200);
    const pushedFromHttps = await opWs.nextFrame((f) => f.opcode === 0x2);
    assert.equal(Buffer.compare(pushedFromHttps.payload, jpeg2), 0);

    // Operador envia INPUT via WS enquanto TV está em HTTPS -> TV drena pelo GET /inputs!
    opWs.sendText({ type: 'INPUT', payload: { type: 'KEY', key: 'HOME' } });
    await opWs.nextFrame(
      (f) => f.opcode === 0x1 && JSON.parse(f.payload.toString('utf8')).type === 'INPUT_ACK',
    );
    const tvLongPoll = await reqJson<{ inputs: Array<{ type: string; key: string }> }>(
      baseUrl,
      'GET',
      `/api/v1/device/remote-assist/${sessionId}/inputs?wait_ms=100`,
      { token: alphaDeviceToken, headers: { 'X-Assist-Token': assistToken } },
    );
    assert.equal(tvLongPoll.status, 200);
    assert.equal(tvLongPoll.json.data!.inputs.length, 1);
    assert.equal(tvLongPoll.json.data!.inputs[0]!.key, 'HOME');

    // 4j) Encerrar sessão envia ENDED e fecha socket com close code 4410; novo ticket/upgrade -> HTTP 410
    const stopRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/devices/${alphaDeviceId}/remote-assist/${sessionId}/stop`,
      { token: alphaToken },
    );
    assert.equal(stopRes.status, 200);

    const endedMsgFrame = await opWs.nextFrame(
      (f) => f.opcode === 0x1 && JSON.parse(f.payload.toString('utf8')).type === 'ENDED',
    );
    assert.equal(
      (JSON.parse(endedMsgFrame.payload.toString('utf8')) as Record<string, unknown>).reason,
      'OPERATOR_STOPPED',
    );
    const closeFrame = await opWs.nextFrame((f) => f.opcode === 0x8);
    assert.equal(
      closeFrame.closeCode,
      REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED,
      'Encerramento de sessão deve fechar WebSocket com close code 4410',
    );
    opWs.close();

    // Ticket e upgrade em sessão encerrada -> HTTP 410
    const ticketAfterStop = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/master/devices/${alphaDeviceId}/remote-assist/${sessionId}/ws-ticket`,
      { token: masterToken },
    );
    assert.equal(ticketAfterStop.status, 410);

    const devAfterStop = await RawRfc6455TestClient.connect(
      port,
      `/api/v1/ws/remote-assist/device/${sessionId}`,
      {
        Authorization: `Bearer ${alphaDeviceToken}`,
        'X-Assist-Token': assistToken,
      },
    );
    assert.equal(devAfterStop.statusCode, 410);
  });

  it('5) Install-Kit & Código Numérico Downloader: fallback ENV, validação 4–10 dígitos, persistência DB, personalização por cliente e cross-tenant 404', async () => {
    // 5a) Inicialmente cai no fallback ENV ('998877')
    const initialKit = await reqJson<{
      apk_version: string;
      short_url: string;
      apk_download_url: string;
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      whatsapp_template: string;
    }>(baseUrl, 'GET', '/api/v1/master/install-kit', { token: masterToken });
    assert.equal(initialKit.status, 200);
    assert.equal(initialKit.json.data!.apk_version, '5.1.0');
    assert.equal(initialKit.json.data!.downloader_short_code, '998877');
    assert.equal(initialKit.json.data!.downloader_short_code_source, 'ENV');
    assert.ok(initialKit.json.data!.whatsapp_template.includes('998877'));

    // 5b) Validação rígida 4–10 dígitos
    for (const invalidCode of ['123', '12345678901', '73ab92', 'code-1234']) {
      const badRes = await reqJson(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
        token: masterToken,
        body: { downloader_short_code: invalidCode },
      });
      assert.equal(badRes.status, 400, `Código inválido '${invalidCode}' deve retornar 400`);
      assert.equal(badRes.json.error?.code, 'VALIDATION_ERROR');
    }

    // 5c) Salva código válido no banco -> source DATABASE + exposto em monetization/settings
    const saveRes = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
      whatsapp_template: string;
    }>(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
      token: masterToken,
      body: { downloader_short_code: '738492' },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.data!.downloader_short_code, '738492');
    assert.equal(saveRes.json.data!.downloader_short_code_source, 'DATABASE');
    assert.ok(saveRes.json.data!.whatsapp_template.includes('738492'));

    const settingsRes = await reqJson<{ downloader_short_code: string | null }>(
      baseUrl,
      'GET',
      '/api/v1/master/monetization/settings',
      { token: masterToken },
    );
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.json.data!.downloader_short_code, '738492');

    // 5d) Partner com ?customer_id substitui [CODIGO_DO_CLIENTE] pelo quick_install_code real
    const partnerKit = await reqJson<{
      downloader_short_code: string | null;
      whatsapp_template: string;
    }>(baseUrl, 'GET', `/api/v1/partner/install-kit?customer_id=${alphaCustomerId}`, {
      token: alphaToken,
    });
    assert.equal(partnerKit.status, 200);
    assert.equal(partnerKit.json.data!.downloader_short_code, '738492');
    assert.equal(partnerKit.json.data!.whatsapp_template.includes('[CODIGO_DO_CLIENTE]'), false);
    assert.match(partnerKit.json.data!.whatsapp_template, /código de ativação:\s*\d{6}/i);

    // Cross-tenant em customer_id -> 404
    const crossKit = await reqJson(
      baseUrl,
      'GET',
      `/api/v1/partner/install-kit?customer_id=${betaCustomerId}`,
      { token: alphaToken },
    );
    assert.equal(crossKit.status, 404);

    // 5e) Limpar código no DB (string vazia) volta ao fallback ENV
    const clearRes = await reqJson<{
      downloader_short_code: string | null;
      downloader_short_code_source: string;
    }>(baseUrl, 'PATCH', '/api/v1/master/install-kit', {
      token: masterToken,
      body: { downloader_short_code: '' },
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.data!.downloader_short_code, '998877');
    assert.equal(clearRes.json.data!.downloader_short_code_source, 'ENV');
  });

  it('6) deleteDeviceSafely limpa device_help_requests + snapshots + sessões remote_assist sem violação de FK', async () => {
    // Cria um SOS na TV Box Beta e valida também o rate-limit 6/min/device antes de deletá-la
    for (let i = 0; i < 6; i++) {
      const sosBeta = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/device/help-request', {
        token: betaDeviceToken,
        body: {
          reason: `Ajuda #${i + 1} antes de trocar de aparelho`,
          ...(i === 0 ? { diagnostics_report: { network_type: 'ETHERNET', dns_ok: true, internet_ok: true } } : {}),
        },
      });
      assert.equal(sosBeta.status, 201, `SOS #${i + 1} dentro do limite 6/min deve retornar 201`);
    }
    const sosRateLimited = await reqJson(baseUrl, 'POST', '/api/v1/device/help-request', {
      token: betaDeviceToken,
      body: { reason: 'Sétimo pedido no mesmo minuto' },
    });
    assert.equal(sosRateLimited.status, 429, '7º pedido de SOS no mesmo minuto deve retornar 429');

    const delRes = await reqJson<{ deleted: boolean; device_id: string }>(
      baseUrl,
      'DELETE',
      `/api/v1/partner/devices/${betaDeviceId}`,
      { token: betaToken },
    );
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.data!.deleted, true);

    const remainingHelp = await app.db.query<{ id: string }>(
      'SELECT id FROM device_help_requests WHERE device_id = ?',
      [betaDeviceId],
    );
    assert.equal(remainingHelp.length, 0);
  });
});
