import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import {
  runSqliteTrafficMetricsAccuracyMigration,
  type SqliteRawDb,
} from '../src/db/migrate.js';
import { listEligibleVpnServers } from '../src/modules/vpn/policy.js';
import { generateTotpCode, randomId } from '../src/shared/crypto.js';
import {
  getLocalDateBucket,
  getLocalMonthKey,
  getMonthRange,
  isValidMonthKey,
} from '../src/shared/date.js';

const require = createRequire(import.meta.url);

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

function getPreviousMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (month === 1) return `${year - 1}-12`;
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

function getNextMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (month === 12) return `${year + 1}-01`;
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

describe('Precisão de Tráfego Mensal e Capacidade VPN (Migration 014 + P0/P1)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let alphaToken: string;
  let deviceId: string;
  let deviceToken: string;
  let wgPublicKey: string;
  let sessionId: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-monthly-traffic-'));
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
      body: { email: 'dono@alphatv.local', password: 'Alpha@User2026!' },
    });
    assert.equal(aLogin.status, 200);
    alphaToken = aLogin.json.data!.access_token;

    // Cria app comercial elegível à VPN + cliente + device para os testes reais de tráfego
    const tvAppRes = await reqJson<{ id: string }>(
      baseUrl,
      'POST',
      '/api/v1/partner/applications',
      {
        token: alphaToken,
        body: {
          name: 'TV Precisão 4K',
          package_name: 'com.alpha.precisaotv',
          category: 'COMMERCIAL_TV',
          default_vpn_eligible: true,
        },
      },
    );
    assert.equal(tvAppRes.status, 201);

    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: alphaToken,
      body: { name: 'Cliente Medição Real' },
    });
    assert.equal(custRes.status, 201);

    const tokRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: alphaToken,
        body: {
          customer_id: custRes.json.data!.id,
          tv_app_id: tvAppRes.json.data!.id,
          plan_type: 'MONTHLY',
        },
      },
    );
    assert.equal(tokRes.status, 201);

    wgPublicKey = 'wg_pub_accuracy_peer_00000000000000000001=';
    const enrollRes = await reqJson<{ device_id: string; device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokRes.json.data!.enrollment_token,
          device_public_key: 'ed25519_accuracy_peer_0000000000000001',
          wg_public_key: wgPublicKey,
        },
      },
    );
    assert.equal(enrollRes.status, 201);
    deviceId = enrollRes.json.data!.device_id;
    deviceToken = enrollRes.json.data!.device_token;

    const sessRes = await reqJson<{ session_id: string; server: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/device/vpn/session/start',
      {
        token: deviceToken,
        body: { trigger_reason: 'ROUTE_FAILURE_SUSPECTED', preferred_server_id: 'vps-br-sp-01' },
      },
    );
    assert.equal(sessRes.status, 201);
    assert.equal(sessRes.json.data!.server.id, 'vps-br-sp-01');
    sessionId = sessRes.json.data!.session_id;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Contagem exata de 39 tabelas, helper America/Sao_Paulo e Migration 014 PG16 + SQLite idempotente (com deduplicação real)', async () => {
    // Helper de fuso horário America/Sao_Paulo (virada de dia/mês UTC vs BRT)
    const utcBoundary = new Date('2026-04-01T01:30:00.000Z'); // 22:30 do dia 31/03 em São Paulo
    assert.equal(getLocalDateBucket(utcBoundary), '2026-03-31');
    assert.equal(getLocalMonthKey(utcBoundary), '2026-03');
    assert.deepEqual(getMonthRange('2026-03'), {
      startDate: '2026-03-01',
      endDateExclusive: '2026-04-01',
    });
    assert.deepEqual(getMonthRange('2026-12'), {
      startDate: '2026-12-01',
      endDateExclusive: '2027-01-01',
    });
    assert.equal(isValidMonthKey('2026-04'), true);
    assert.equal(isValidMonthKey('2026-13'), false);
    assert.equal(isValidMonthKey('2026-4'), false);

    // Exatamente 39 tabelas canônicas (0 novas tabelas)
    const tables = await app.db.listTables();
    assert.equal(tables.length, 39, `Esperava exatamente 39 tabelas, encontrou ${tables.length}`);

    const health = await reqJson<{ tables_count: number }>(baseUrl, 'GET', '/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data?.tables_count, 39);

    // Valida SQL PG16 da Migration 014
    const m14Path = path.join(app.config.migrationsDir, '014_traffic_metrics_accuracy.sql');
    assert.ok(fs.existsSync(m14Path), 'Migration 014 deve existir em backend/migrations/');
    const m14Sql = fs.readFileSync(m14Path, 'utf8');
    assert.ok(m14Sql.includes('BEGIN;') && m14Sql.includes('COMMIT;'));
    assert.ok(m14Sql.includes('ADD COLUMN IF NOT EXISTS monthly_traffic_month TEXT'));
    assert.ok(m14Sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_vpn_bucket'));
    assert.ok(m14Sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_direct_bucket'));
    assert.equal(/CREATE TABLE/i.test(m14Sql), false, 'Migration 014 NÃO pode criar novas tabelas');
    assert.equal(/\bUUID\b/i.test(m14Sql), false, 'Migration 014 NÃO pode usar tipo UUID');

    // Valida migração SQLite idempotente em banco pré-existente com linhas duplicadas em traffic_metrics
    const sqliteMod = require('node:sqlite') as {
      DatabaseSync: new (file: string) => SqliteRawDb & { close(): void };
    };
    const legacyDb = new sqliteMod.DatabaseSync(':memory:');
    try {
      legacyDb.exec(`
        CREATE TABLE vpn_servers (
          id TEXT PRIMARY KEY,
          monthly_traffic_used_gb REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE traffic_metrics (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          vpn_server_id TEXT,
          device_id TEXT,
          period_bucket TEXT NOT NULL,
          measured_vpn_rx_bytes INTEGER NOT NULL DEFAULT 0,
          measured_vpn_tx_bytes INTEGER NOT NULL DEFAULT 0,
          direct_sessions_count INTEGER NOT NULL DEFAULT 0,
          vpn_sessions_count INTEGER NOT NULL DEFAULT 0,
          estimated_saved_bytes INTEGER NOT NULL DEFAULT 0,
          is_estimate_saved INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        );
        INSERT INTO traffic_metrics VALUES
          ('tm-vpn-1', 't1', 'vps1', 'd1', '2026-04-05', 100, 200, 0, 1, 0, 1, '2026-04-05T10:00:00Z'),
          ('tm-vpn-2', 't1', 'vps1', 'd1', '2026-04-05', 300, 400, 0, 2, 0, 1, '2026-04-05T12:00:00Z'),
          ('tm-dir-1', 't1', NULL,   'd1', '2026-04-05', 0,   0,   3, 0, 1000, 1, '2026-04-05T11:00:00Z'),
          ('tm-dir-2', 't1', NULL,   'd1', '2026-04-05', 0,   0,   4, 0, 2500, 1, '2026-04-05T13:00:00Z');
      `);

      runSqliteTrafficMetricsAccuracyMigration(legacyDb);
      runSqliteTrafficMetricsAccuracyMigration(legacyDb); // 2ª execução 100% idempotente

      const cols = legacyDb.prepare('PRAGMA table_info(vpn_servers)').all();
      assert.ok(cols.some((c) => String(c.name) === 'monthly_traffic_month'));

      const vpnRows = legacyDb
        .prepare('SELECT * FROM traffic_metrics WHERE vpn_server_id IS NOT NULL')
        .all();
      assert.equal(vpnRows.length, 1);
      assert.equal(vpnRows[0]!.measured_vpn_rx_bytes, 400);
      assert.equal(vpnRows[0]!.measured_vpn_tx_bytes, 600);
      assert.equal(vpnRows[0]!.vpn_sessions_count, 3);

      const directRows = legacyDb
        .prepare('SELECT * FROM traffic_metrics WHERE vpn_server_id IS NULL')
        .all();
      assert.equal(directRows.length, 1);
      assert.equal(directRows[0]!.direct_sessions_count, 7);
      assert.equal(directRows[0]!.estimated_saved_bytes, 3500);

      // Confirma que índices únicos parciais bloqueiam duplicata posterior
      assert.throws(() => {
        legacyDb.exec(
          `INSERT INTO traffic_metrics VALUES ('tm-vpn-dup', 't1', 'vps1', 'd1', '2026-04-05', 1, 1, 0, 0, 0, 1, '2026-04-05T14:00:00Z')`,
        );
      });
      assert.throws(() => {
        legacyDb.exec(
          `INSERT INTO traffic_metrics VALUES ('tm-dir-dup', 't1', NULL, 'd1', '2026-04-05', 0, 0, 1, 0, 1, 1, '2026-04-05T14:00:00Z')`,
        );
      });
    } finally {
      legacyDb.close();
    }
  });

  it('2) Peer enviando rx_delta_bytes/tx_delta_bytes em múltiplos dias (incluindo dias ociosos com delta 0) NÃO infla traffic_metrics', async () => {
    const todayBucket = getLocalDateBucket();
    const currentMonth = getLocalMonthKey();
    const day01Bucket = `${currentMonth}-01`;

    // Dia 1: peer trafega 50 MB RX + 450 MB TX (= 500 MB = 0.5 GB decimal)
    const hb1 = await reqJson<{
      server_limits: { monthly_traffic_used_gb: number; monthly_traffic_month: string };
    }>(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
      body: {
        active_devices_count: 1,
        current_bandwidth_mbps: 12.5,
        monthly_traffic_used_gb: 0.5,
        month_key: currentMonth,
        latency_ms: 14,
        health_status: 'HEALTHY',
        peers: [
          {
            client_public_key: wgPublicKey,
            rx_bytes: 50_000_000,
            tx_bytes: 450_000_000,
            rx_delta_bytes: 50_000_000,
            tx_delta_bytes: 450_000_000,
          },
        ],
      },
    });
    assert.equal(hb1.status, 200);
    assert.equal(hb1.json.data!.server_limits.monthly_traffic_used_gb, 0.5);
    assert.equal(hb1.json.data!.server_limits.monthly_traffic_month, currentMonth);

    // Move o bucket do 1º registro para outro dia dentro do mesmo mês (se hoje != dia 01) para simular virada de dia
    const simulatedPrevDayInSameMonth = todayBucket === day01Bucket ? `${currentMonth}-02` : day01Bucket;
    await app.db.execute(
      `UPDATE traffic_metrics SET period_bucket = ? WHERE device_id = ? AND vpn_server_id = 'vps-br-sp-01'`,
      [simulatedPrevDayInSameMonth, deviceId],
    );

    // Múltiplos heartbeats ociosos no dia seguinte: rx_bytes/tx_bytes cumulativos permanecem altos,
    // mas rx_delta_bytes=0 e tx_delta_bytes=0 -> DEVE ignorar e NÃO criar linha nova nem somar!
    for (let i = 0; i < 5; i++) {
      const idleHb = await reqJson(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
        body: {
          active_devices_count: 1,
          current_bandwidth_mbps: 0,
          monthly_traffic_used_gb: 0.5,
          month_key: currentMonth,
          latency_ms: 14,
          health_status: 'HEALTHY',
          peers: [
            {
              client_public_key: wgPublicKey,
              rx_bytes: 50_000_000,
              tx_bytes: 450_000_000,
              rx_delta_bytes: 0,
              tx_delta_bytes: 0,
            },
          ],
        },
      });
      assert.equal(idleHb.status, 200);
    }

    const rowsAfterIdle = await app.db.query<{
      period_bucket: string;
      measured_vpn_rx_bytes: number;
      measured_vpn_tx_bytes: number;
    }>(
      `SELECT period_bucket, measured_vpn_rx_bytes, measured_vpn_tx_bytes
       FROM traffic_metrics WHERE device_id = ? AND vpn_server_id = 'vps-br-sp-01'`,
      [deviceId],
    );
    assert.equal(rowsAfterIdle.length, 1, 'Dias ociosos (delta=0) não podem criar linhas em traffic_metrics');
    assert.equal(Number(rowsAfterIdle[0]!.measured_vpn_rx_bytes), 50_000_000);
    assert.equal(Number(rowsAfterIdle[0]!.measured_vpn_tx_bytes), 450_000_000);

    // Dia 2 (hoje): peer trafega mais 100 MB RX + 400 MB TX (= +500 MB -> total mês = 1.0 GB)
    const hb2 = await reqJson(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
      body: {
        active_devices_count: 1,
        current_bandwidth_mbps: 15,
        monthly_traffic_used_gb: 1.0,
        month_key: currentMonth,
        latency_ms: 13,
        health_status: 'HEALTHY',
        peers: [
          {
            client_public_key: wgPublicKey,
            rx_bytes: 150_000_000,
            tx_bytes: 850_000_000,
            rx_delta_bytes: 100_000_000,
            tx_delta_bytes: 400_000_000,
          },
        ],
      },
    });
    assert.equal(hb2.status, 200);

    const bw = await reqJson<{
      measured_vpn_rx_bytes: number;
      measured_vpn_tx_bytes: number;
      measured_vpn_total_bytes: number;
      by_server: Array<{
        vpn_server_id: string;
        monthly_traffic_used_gb: number;
        monthly_traffic_limit_gb: number;
        operational_limit_percent: number;
        enabled: boolean;
        health_status: string;
        measured_vpn_rx_bytes: number;
        measured_vpn_tx_bytes: number;
      }>;
    }>(baseUrl, 'GET', '/api/v1/master/metrics/bandwidth', { token: masterToken });
    assert.equal(bw.status, 200);
    assert.equal(bw.json.data!.measured_vpn_rx_bytes, 150_000_000);
    assert.equal(bw.json.data!.measured_vpn_tx_bytes, 850_000_000);
    assert.equal(bw.json.data!.measured_vpn_total_bytes, 1_000_000_000);

    const sp1 = bw.json.data!.by_server.find((s) => s.vpn_server_id === 'vps-br-sp-01');
    assert.ok(sp1);
    assert.equal(sp1.monthly_traffic_used_gb, 1.0);
    assert.equal(sp1.monthly_traffic_limit_gb, 4000);
    assert.equal(sp1.operational_limit_percent, 85);
    assert.equal(sp1.enabled, true);
    assert.equal(sp1.health_status, 'HEALTHY');
    // Conciliação 1:1 entre soma dos deltas no mês (1e9 bytes = 1.0 GB) e monthly_traffic_used_gb
    assert.equal(
      (sp1.measured_vpn_rx_bytes + sp1.measured_vpn_tx_bytes) / 1_000_000_000,
      sp1.monthly_traffic_used_gb,
    );
  });

  it('3) /device/vpn/session/end grava em vpn_sessions e incrementa vpn_sessions_count sem duplicar measured_vpn_*_bytes + Fast-Poll proporcional no heartbeat', async () => {
    // Encerra sessão enviando rx/tx grandes reportados pelo Android
    const endRes = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/end', {
      token: deviceToken,
      body: {
        session_id: sessionId,
        end_reason: 'DIRECT_RECOVERED',
        rx_bytes: 999_000_000,
        tx_bytes: 888_000_000,
        recovery_confirmed: true,
      },
    });
    assert.equal(endRes.status, 200);

    // Telemetria Android preservada em vpn_sessions
    const sessRow = await app.db.queryOne<{ rx_bytes: number; tx_bytes: number; end_reason: string }>(
      'SELECT rx_bytes, tx_bytes, end_reason FROM vpn_sessions WHERE id = ?',
      [sessionId],
    );
    assert.ok(sessRow);
    assert.equal(Number(sessRow.rx_bytes), 999_000_000);
    assert.equal(Number(sessRow.tx_bytes), 888_000_000);
    assert.equal(sessRow.end_reason, 'DIRECT_RECOVERED');

    // Em traffic_metrics: vpn_sessions_count = 1, mas measured_vpn_rx_bytes/tx_bytes NÃO mudaram!
    const bwAfterEnd = await reqJson<{
      measured_vpn_rx_bytes: number;
      measured_vpn_tx_bytes: number;
      vpn_sessions_count: number;
    }>(baseUrl, 'GET', '/api/v1/master/metrics/bandwidth', { token: masterToken });
    assert.equal(bwAfterEnd.status, 200);
    assert.equal(bwAfterEnd.json.data!.measured_vpn_rx_bytes, 150_000_000);
    assert.equal(bwAfterEnd.json.data!.measured_vpn_tx_bytes, 850_000_000);
    assert.equal(bwAfterEnd.json.data!.vpn_sessions_count, 1);

    // Fast-Poll (5s desde last_seen_at) em /device/heartbeat -> estima ~5 * 256_000 bytes (NÃO 15 MB fixos!)
    const fiveSecondsAgoIso = new Date(Date.now() - 5_000).toISOString();
    await app.db.execute('UPDATE devices SET last_seen_at = ? WHERE id = ?', [
      fiveSecondsAgoIso,
      deviceId,
    ]);

    const hbDirect = await reqJson(baseUrl, 'POST', '/api/v1/device/heartbeat', {
      token: deviceToken,
      body: {
        state: 'DIRECT_OK',
        is_playing: true,
        direct_ok: true,
        vpn_active: false,
      },
    });
    assert.equal(hbDirect.status, 200);

    const directRow = await app.db.queryOne<{
      estimated_saved_bytes: number;
      direct_sessions_count: number;
      period_bucket: string;
    }>(
      `SELECT estimated_saved_bytes, direct_sessions_count, period_bucket
       FROM traffic_metrics WHERE device_id = ? AND vpn_server_id IS NULL`,
      [deviceId],
    );
    assert.ok(directRow);
    assert.equal(directRow.period_bucket, getLocalDateBucket());
    assert.equal(Number(directRow.direct_sessions_count), 1);
    const saved = Number(directRow.estimated_saved_bytes);
    assert.ok(
      saved >= 4 * 256_000 && saved <= 7 * 256_000,
      `Fast-Poll de ~5s deve estimar proporcionalmente (~1.28 MB), recebeu ${saved}`,
    );
  });

  it('4) Filtro mensal em /master/overview, /master/metrics/bandwidth e /partner/overview separa mês anterior de mês atual (?month=... e ?period=all)', async () => {
    const currentMonth = getLocalMonthKey();
    const prevMonth = getPreviousMonthKey(currentMonth);
    const prevBucket = `${prevMonth}-15`;

    // Insere tráfego histórico no mês anterior
    await app.db.execute(
      `INSERT INTO traffic_metrics (
        id, tenant_id, vpn_server_id, device_id, period_bucket,
        measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count,
        vpn_sessions_count, estimated_saved_bytes, is_estimate_saved, updated_at
      ) VALUES (?, 'tenant-alpha-001', 'vps-br-sp-01', ?, ?, 200000000, 300000000, 0, 2, 0, ?, ?)`,
      [randomId(), deviceId, prevBucket, true, new Date().toISOString()],
    );

    // Padrão = mês corrente (exclui 500 MB do mês anterior)
    const [mOvCur, bwCur, pOvCur] = await Promise.all([
      reqJson<{
        period_month: string | null;
        period_scope: string;
        measured_vpn_total_bytes: number;
      }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken }),
      reqJson<{
        period_month: string | null;
        period_scope: string;
        measured_vpn_total_bytes: number;
      }>(baseUrl, 'GET', '/api/v1/master/metrics/bandwidth', { token: masterToken }),
      reqJson<{
        period_month: string | null;
        period_scope: string;
        measured_vpn_bytes: number;
      }>(baseUrl, 'GET', '/api/v1/partner/overview', { token: alphaToken }),
    ]);

    assert.equal(mOvCur.status, 200);
    assert.equal(mOvCur.json.data!.period_month, currentMonth);
    assert.equal(mOvCur.json.data!.period_scope, 'month');
    assert.equal(mOvCur.json.data!.measured_vpn_total_bytes, 1_000_000_000);

    assert.equal(bwCur.status, 200);
    assert.equal(bwCur.json.data!.period_month, currentMonth);
    assert.equal(bwCur.json.data!.period_scope, 'month');
    assert.equal(bwCur.json.data!.measured_vpn_total_bytes, 1_000_000_000);

    assert.equal(pOvCur.status, 200);
    assert.equal(pOvCur.json.data!.period_month, currentMonth);
    assert.equal(pOvCur.json.data!.period_scope, 'month');
    assert.equal(pOvCur.json.data!.measured_vpn_bytes, 1_000_000_000);

    // ?month=<prevMonth> = apenas mês anterior (500 MB)
    const [mOvPrev, bwPrev, pOvPrev] = await Promise.all([
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_total_bytes: number }>(
        baseUrl,
        'GET',
        `/api/v1/master/overview?month=${prevMonth}`,
        { token: masterToken },
      ),
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_total_bytes: number }>(
        baseUrl,
        'GET',
        `/api/v1/master/metrics/bandwidth?month=${prevMonth}`,
        { token: masterToken },
      ),
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_bytes: number }>(
        baseUrl,
        'GET',
        `/api/v1/partner/overview?month=${prevMonth}`,
        { token: alphaToken },
      ),
    ]);

    assert.equal(mOvPrev.json.data!.period_month, prevMonth);
    assert.equal(mOvPrev.json.data!.measured_vpn_total_bytes, 500_000_000);
    assert.equal(bwPrev.json.data!.period_month, prevMonth);
    assert.equal(bwPrev.json.data!.measured_vpn_total_bytes, 500_000_000);
    assert.equal(pOvPrev.json.data!.period_month, prevMonth);
    assert.equal(pOvPrev.json.data!.measured_vpn_bytes, 500_000_000);

    // ?period=all = soma de todo histórico (1.5 GB)
    const [mOvAll, bwAll, pOvAll] = await Promise.all([
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_total_bytes: number }>(
        baseUrl,
        'GET',
        '/api/v1/master/overview?period=all',
        { token: masterToken },
      ),
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_total_bytes: number }>(
        baseUrl,
        'GET',
        '/api/v1/master/metrics/bandwidth?period=all',
        { token: masterToken },
      ),
      reqJson<{ period_month: string | null; period_scope: string; measured_vpn_bytes: number }>(
        baseUrl,
        'GET',
        '/api/v1/partner/overview?period=all',
        { token: alphaToken },
      ),
    ]);

    assert.equal(mOvAll.json.data!.period_scope, 'all');
    assert.equal(mOvAll.json.data!.period_month, null);
    assert.equal(mOvAll.json.data!.measured_vpn_total_bytes, 1_500_000_000);

    assert.equal(bwAll.json.data!.period_scope, 'all');
    assert.equal(bwAll.json.data!.measured_vpn_total_bytes, 1_500_000_000);

    assert.equal(pOvAll.json.data!.period_scope, 'all');
    assert.equal(pOvAll.json.data!.measured_vpn_bytes, 1_500_000_000);

    // Mês inválido rejeitado com 400
    const badMonth = await reqJson(baseUrl, 'GET', '/api/v1/master/metrics/bandwidth?month=2026-99', {
      token: masterToken,
    });
    assert.equal(badMonth.status, 400);
    assert.equal(badMonth.json.error?.code, 'VALIDATION_ERROR');
  });

  it('5) Proteção contra regressão de monthly_traffic_used_gb no mesmo mês + limiares 85% WARNING/DEGRADED e 95% CRITICAL/OVERLOADED', async () => {
    const currentMonth = getLocalMonthKey();
    const nextMonth = getNextMonthKey(currentMonth);

    // 5a) Grava 1200 GB no mês atual em SP1
    const hbHigh = await reqJson<{
      health_status: string;
      server_limits: { monthly_traffic_used_gb: number; monthly_traffic_month: string };
    }>(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
      body: {
        active_devices_count: 10,
        current_bandwidth_mbps: 20,
        monthly_traffic_used_gb: 1200,
        month_key: currentMonth,
        latency_ms: 12,
        health_status: 'HEALTHY',
      },
    });
    assert.equal(hbHigh.status, 200);
    assert.equal(hbHigh.json.data!.server_limits.monthly_traffic_used_gb, 1200);

    // 5b) Simula perda/corrupção de traffic-state.json enviando 0 GB no mesmo mês -> NÃO zera o banco!
    const hbResetAttempt = await reqJson<{
      server_limits: { monthly_traffic_used_gb: number; monthly_traffic_month: string };
    }>(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
      body: {
        active_devices_count: 10,
        current_bandwidth_mbps: 20,
        monthly_traffic_used_gb: 0,
        month_key: currentMonth,
        latency_ms: 12,
        health_status: 'HEALTHY',
      },
    });
    assert.equal(hbResetAttempt.status, 200);
    assert.equal(
      hbResetAttempt.json.data!.server_limits.monthly_traffic_used_gb,
      1200,
      'Perda de traffic-state.json (0 GB) no mesmo mês não pode zerar o consumo salvo',
    );
    assert.equal(hbResetAttempt.json.data!.server_limits.monthly_traffic_month, currentMonth);

    const sp1Row = await app.db.queryOne<{
      monthly_traffic_used_gb: number;
      monthly_traffic_month: string;
    }>("SELECT monthly_traffic_used_gb, monthly_traffic_month FROM vpn_servers WHERE id = 'vps-br-sp-01'");
    assert.equal(Number(sp1Row?.monthly_traffic_used_gb), 1200);
    assert.equal(sp1Row?.monthly_traffic_month, currentMonth);

    // 5c) Na virada de mês (nextMonth), aceita valor menor (ex.: 4.5 GB) e atualiza monthly_traffic_month
    const hbNextMonth = await reqJson<{
      server_limits: { monthly_traffic_used_gb: number; monthly_traffic_month: string };
    }>(baseUrl, 'POST', '/api/v1/infra/wg-agent/heartbeat', {
      headers: { 'X-VPN-Server-Key': app.config.seedVpsSp1Key },
      body: {
        active_devices_count: 5,
        current_bandwidth_mbps: 10,
        monthly_traffic_used_gb: 4.5,
        month_key: nextMonth,
        latency_ms: 12,
        health_status: 'HEALTHY',
      },
    });
    assert.equal(hbNextMonth.status, 200);
    assert.equal(hbNextMonth.json.data!.server_limits.monthly_traffic_used_gb, 4.5);
    assert.equal(hbNextMonth.json.data!.server_limits.monthly_traffic_month, nextMonth);

    // 5d) Limiar WARNING (87% de 4000 GB = 3480 GB em SP2) -> DEGRADED + alerta WARNING agrupado
    const hbWarn = await reqJson<{ health_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/infra/wg-agent/heartbeat',
      {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp2Key },
        body: {
          active_devices_count: 5,
          current_bandwidth_mbps: 10,
          monthly_traffic_used_gb: 3480,
          month_key: currentMonth,
          latency_ms: 18,
          health_status: 'HEALTHY',
        },
      },
    );
    assert.equal(hbWarn.status, 200);
    assert.equal(hbWarn.json.data!.health_status, 'DEGRADED');

    const warnAlert = await app.db.queryOne<{ severity: string; category: string }>(
      'SELECT severity, category FROM alerts WHERE fingerprint = ?',
      [`vpn_traffic_warn:vps-br-sp-02:${currentMonth}`],
    );
    assert.ok(warnAlert, 'Alerta WARNING de franquia >= 85% deve ser emitido');
    assert.equal(warnAlert.severity, 'WARNING');
    assert.equal(warnAlert.category, 'INFRA_VPN');

    // 5e) Limiar CRITICAL (95.5% de 4000 GB = 3820 GB em SP2) -> OVERLOADED + alerta CRITICAL + fora das elegíveis
    const hbCrit = await reqJson<{ health_status: string }>(
      baseUrl,
      'POST',
      '/api/v1/infra/wg-agent/heartbeat',
      {
        headers: { 'X-VPN-Server-Key': app.config.seedVpsSp2Key },
        body: {
          active_devices_count: 5,
          current_bandwidth_mbps: 10,
          monthly_traffic_used_gb: 3820,
          month_key: currentMonth,
          latency_ms: 18,
          health_status: 'HEALTHY',
        },
      },
    );
    assert.equal(hbCrit.status, 200);
    assert.equal(hbCrit.json.data!.health_status, 'OVERLOADED');

    const critAlert = await app.db.queryOne<{ severity: string }>(
      "SELECT severity FROM alerts WHERE fingerprint = 'wg_agent_health:vps-br-sp-02:OVERLOADED'",
    );
    assert.ok(critAlert);
    assert.equal(critAlert.severity, 'CRITICAL');

    const eligible = await listEligibleVpnServers(app.db);
    assert.equal(
      eligible.some((s) => s.id === 'vps-br-sp-02'),
      false,
      'VPS com >= 95% da franquia mensal deve ser marcada OVERLOADED e excluída de novas sessões',
    );
  });

  it('6) vpn_capacity_total_devices e franquia mensal em /master/overview consideram APENAS servidores enabled = true', async () => {
    // Primeiro confirma com ambos habilitados (150 + 150 = 300 devices; 4000 + 4000 = 8000 GB)
    const ovBoth = await reqJson<{
      vpn_capacity_total_devices: number;
      vpn_capacity_used_devices: number;
      vpn_capacity_available_devices: number;
      monthly_traffic_used_gb: number;
      monthly_traffic_limit_gb: number;
      vpn_capacity: {
        total_servers: number;
        enabled_servers: number;
        nominal_capacity_devices: number;
        monthly_traffic_used_gb: number;
        monthly_traffic_limit_gb: number;
      };
    }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken });
    assert.equal(ovBoth.status, 200);
    assert.equal(ovBoth.json.data!.vpn_capacity_total_devices, 300);
    assert.equal(ovBoth.json.data!.monthly_traffic_limit_gb, 8000);
    assert.equal(ovBoth.json.data!.vpn_capacity.enabled_servers, 2);

    // Desabilita failover SP2 (enabled = false)
    const disableSp2 = await reqJson(baseUrl, 'PATCH', '/api/v1/master/vpn-servers/vps-br-sp-02', {
      token: masterToken,
      body: { enabled: false, justification: 'Failover em standby desabilitado' },
    });
    assert.equal(disableSp2.status, 200);

    // Agora capacidade e franquia devem contabilizar SOMENTE SP1 (150 devices, 5 ativos, 145 disponíveis, 4.5 GB / 4000 GB)
    const ovEnabledOnly = await reqJson<{
      vpn_capacity_total_devices: number;
      vpn_capacity_used_devices: number;
      vpn_capacity_available_devices: number;
      monthly_traffic_used_gb: number;
      monthly_traffic_limit_gb: number;
      vpn_capacity: {
        total_servers: number;
        enabled_servers: number;
        nominal_capacity_devices: number;
        active_vpn_devices: number;
        available_capacity_devices: number;
        monthly_traffic_used_gb: number;
        monthly_traffic_limit_gb: number;
      };
    }>(baseUrl, 'GET', '/api/v1/master/overview', { token: masterToken });
    assert.equal(ovEnabledOnly.status, 200);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity.total_servers, 2);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity.enabled_servers, 1);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity_total_devices, 150);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity_used_devices, 5);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity_available_devices, 145);
    assert.equal(ovEnabledOnly.json.data!.monthly_traffic_used_gb, 4.5);
    assert.equal(ovEnabledOnly.json.data!.monthly_traffic_limit_gb, 4000);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity.monthly_traffic_used_gb, 4.5);
    assert.equal(ovEnabledOnly.json.data!.vpn_capacity.monthly_traffic_limit_gb, 4000);
  });
});
