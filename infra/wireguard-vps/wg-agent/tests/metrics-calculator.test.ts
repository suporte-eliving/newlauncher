import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_TIME_ZONE,
  evaluateServerHealth,
  formatPrometheusMetrics,
  getMonthKey,
  TrafficTracker,
} from '../src/metrics-calculator.ts';
import type { ServerCapacityConfig, WgPeerDump } from '../src/types.ts';

function genKey(): string {
  return randomBytes(32).toString('base64');
}

function peerSample(key: string, rx: number, tx: number): WgPeerDump {
  return {
    client_public_key: key,
    has_preshared_key: false,
    endpoint: '177.1.2.3:51820',
    allowed_ips: ['10.90.1.10/32'],
    latest_handshake_epoch: 1_795_820_000,
    latest_handshake_at: new Date(1_795_820_000 * 1000).toISOString(),
    rx_bytes: rx,
    tx_bytes: tx,
    persistent_keepalive: 25,
    active: true,
  };
}

describe('metrics-calculator — Tráfego real, franquia mensal e sobrecarga (OVERLOADED)', () => {
  it('mede banda real em Mbps, trata reset de contadores e persiste consumo mensal em disco', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-metrics-'));
    const stateFile = join(tmpDir, 'traffic-state.json');

    try {
      const peerA = genKey();
      const t0 = Date.UTC(2026, 10, 27, 20, 0, 0) / 1000; // 2026-11-27
      const tracker = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 });

      // Amostra inicial (baseline): não contabiliza bytes históricos anteriores ao arranque
      const m0 = tracker.recordSample([peerSample(peerA, 10_000_000, 20_000_000)], t0);
      assert.equal(m0.current_bandwidth_mbps, 0);
      assert.equal(m0.monthly_traffic_used_bytes, 0);

      // +10s depois: +25 MB RX e +75 MB TX = 100_000_000 bytes em 10s = 80 Mbps exatos!
      const m1 = tracker.recordSample([peerSample(peerA, 35_000_000, 95_000_000)], t0 + 10);
      assert.equal(m1.total_delta_rx_bytes, 25_000_000);
      assert.equal(m1.total_delta_tx_bytes, 75_000_000);
      assert.equal(m1.current_bandwidth_mbps, 80);
      assert.equal(m1.monthly_traffic_used_gb, 0.1);

      // Simula reinício do agente carregando o arquivo persistido + reset de contador no kernel
      const reloaded = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 + 20 });
      const m2 = reloaded.recordSample([peerSample(peerA, 5_000_000, 5_000_000)], t0 + 20);
      assert.equal(m2.total_delta_rx_bytes, 5_000_000);
      assert.equal(m2.total_delta_tx_bytes, 5_000_000);
      assert.equal(m2.current_bandwidth_mbps, 8);
      assert.equal(m2.monthly_traffic_used_gb, 0.11);

      // Virada de mês no fuso padrão America/Sao_Paulo (00:00:10 BRT = 03:00:10 UTC de 01/12/2026)
      const dec1Brt = Date.UTC(2026, 11, 1, 3, 0, 10) / 1000;
      const m3 = reloaded.recordSample([peerSample(peerA, 15_000_000, 15_000_000)], dec1Brt);
      assert.equal(m3.month_key, '2026-12');
      assert.equal(m3.monthly_traffic_used_gb, 0.02);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('vira o contador mensal à meia-noite de America/Sao_Paulo (não às 21h UTC) e faz fallback seguro para UTC se fuso for inválido', () => {
    assert.equal(DEFAULT_TIME_ZONE, 'America/Sao_Paulo');

    // 2026-12-01T00:00:10Z = 2026-11-30 21:00:10 em Brasília -> ainda é 2026-11
    const nov30At21Brt = Date.UTC(2026, 11, 1, 0, 0, 10) / 1000;
    assert.equal(getMonthKey(nov30At21Brt, 'America/Sao_Paulo'), '2026-11');
    assert.equal(getMonthKey(nov30At21Brt, 'UTC'), '2026-12');

    // 2026-12-01T02:59:59Z = 2026-11-30 23:59:59 em Brasília -> ainda é 2026-11
    const nov30LastSecondBrt = Date.UTC(2026, 11, 1, 2, 59, 59) / 1000;
    assert.equal(getMonthKey(nov30LastSecondBrt, 'America/Sao_Paulo'), '2026-11');

    // 2026-12-01T03:00:00Z = 2026-12-01 00:00:00 em Brasília -> vira para 2026-12!
    const dec01MidnightBrt = Date.UTC(2026, 11, 1, 3, 0, 0) / 1000;
    assert.equal(getMonthKey(dec01MidnightBrt, 'America/Sao_Paulo'), '2026-12');

    // Fallback seguro para UTC quando timeZone for inválido (não lança RangeError)
    assert.equal(getMonthKey(nov30At21Brt, 'Fuso/Inexistente_XYZ'), '2026-12');

    // Testa virada real dentro do TrafficTracker em America/Sao_Paulo
    const peerA = genKey();
    const tracker = new TrafficTracker({
      initialEpochSeconds: nov30At21Brt - 60,
      timeZone: 'America/Sao_Paulo',
    });
    tracker.recordSample([peerSample(peerA, 10_000_000, 10_000_000)], nov30At21Brt - 60);

    // Às 21:00:10 BRT (00:00:10 UTC), NÃO deve zerar o acumulado de novembro
    const stillNov = tracker.recordSample([peerSample(peerA, 60_000_000, 60_000_000)], nov30At21Brt);
    assert.equal(stillNov.month_key, '2026-11');
    assert.equal(stillNov.monthly_traffic_used_gb, 0.1);

    // Às 23:59:59 BRT (02:59:59 UTC), continua acumulando em novembro
    const endOfNov = tracker.recordSample(
      [peerSample(peerA, 85_000_000, 85_000_000)],
      nov30LastSecondBrt
    );
    assert.equal(endOfNov.month_key, '2026-11');
    assert.equal(endOfNov.monthly_traffic_used_gb, 0.15);

    // Às 00:00:00 BRT (03:00:00 UTC), vira para dezembro e contabiliza apenas o novo delta
    const startOfDec = tracker.recordSample(
      [peerSample(peerA, 95_000_000, 95_000_000)],
      dec01MidnightBrt
    );
    assert.equal(startOfDec.month_key, '2026-12');
    assert.equal(startOfDec.monthly_traffic_used_gb, 0.02);
  });

  it('economiza escritas em disco quando delta=0 e peers/mês não mudaram, e persiste quando há mudança real', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-disk-save-'));
    const stateFile = join(tmpDir, 'traffic-state.json');

    try {
      const peerA = genKey();
      const peerB = genKey();
      const t0 = Date.UTC(2026, 10, 15, 15, 0, 0) / 1000;
      const tracker = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 });

      // Amostra inicial persiste baseline
      tracker.recordSample([peerSample(peerA, 1_000_000, 2_000_000)], t0);
      // Amostra com tráfego real persiste
      tracker.recordSample([peerSample(peerA, 6_000_000, 7_000_000)], t0 + 2);

      // Marca mtime no passado para comprovar ausência total de escritas quando ocioso
      const frozenTime = new Date(Date.now() - 120_000);
      utimesSync(stateFile, frozenTime, frozenTime);
      const frozenMtimeMs = statSync(stateFile).mtimeMs;
      const rawBeforeIdle = readFileSync(stateFile, 'utf8');

      // 5 ticks ociosos (delta=0, mesmo peer, mesmo mês) -> ZERO escritas em disco!
      for (let i = 1; i <= 5; i++) {
        const idle = tracker.recordSample([peerSample(peerA, 6_000_000, 7_000_000)], t0 + 2 + i * 2);
        assert.equal(idle.total_delta_rx_bytes, 0);
        assert.equal(idle.total_delta_tx_bytes, 0);
        assert.equal(idle.current_bandwidth_mbps, 0);
      }

      assert.equal(
        statSync(stateFile).mtimeMs,
        frozenMtimeMs,
        'Não deve gravar traffic-state.json em disco quando VPS está ociosa (delta=0)'
      );
      assert.equal(readFileSync(stateFile, 'utf8'), rawBeforeIdle);

      // Novo tráfego real após período ocioso: calcula banda usando elapsed real (2s) e grava em disco
      const active = tracker.recordSample([peerSample(peerA, 11_000_000, 12_000_000)], t0 + 14);
      assert.equal(active.elapsed_seconds, 2);
      assert.equal(active.current_bandwidth_mbps, 40); // 10 MB em 2s = 40 Mbps
      assert.ok(
        statSync(stateFile).mtimeMs > frozenMtimeMs,
        'Deve gravar em disco quando ocorre tráfego real (delta > 0)'
      );

      // Conjunto de peers muda (novo peer mesmo com rx=0/tx=0) -> deve gravar em disco
      utimesSync(stateFile, frozenTime, frozenTime);
      tracker.recordSample(
        [peerSample(peerA, 11_000_000, 12_000_000), peerSample(peerB, 0, 0)],
        t0 + 16
      );
      assert.ok(
        statSync(stateFile).mtimeMs > frozenMtimeMs,
        'Deve gravar em disco quando o conjunto de peers em peer_counters muda'
      );

      // Reset de contador do kernel para 0,0 (delta=0, mas peer_counters mudou!) -> deve gravar
      utimesSync(stateFile, frozenTime, frozenTime);
      tracker.recordSample(
        [peerSample(peerA, 0, 0), peerSample(peerB, 0, 0)],
        t0 + 18
      );
      assert.ok(
        statSync(stateFile).mtimeMs > frozenMtimeMs,
        'Deve gravar em disco quando contador do kernel reseta para 0'
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('auto-hidrata consumo mensal via hydrateMonthlyUsedGb quando traffic-state.json começa zerado e evita dupla contagem após reset do kernel', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-hydrate-'));
    const stateFile = join(tmpDir, 'traffic-state.json');

    try {
      const peerA = genKey();
      const t0 = Date.UTC(2026, 10, 20, 15, 0, 0) / 1000; // 2026-11 em America/Sao_Paulo

      // Arquivo traffic-state.json não existe (perdido/deletado), mas o kernel já tem 200 MB acumulados no peer
      const tracker = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 });
      const m0 = tracker.recordSample([peerSample(peerA, 100_000_000, 100_000_000)], t0);
      assert.equal(m0.month_key, '2026-11');
      assert.equal(m0.monthly_traffic_used_gb, 0);

      // 1) Mês diferente é recusado
      assert.equal(tracker.hydrateMonthlyUsedGb('2026-10', 450.5), false);
      assert.equal(tracker.getMonthlyTrafficUsedGb(), 0);

      // 2) Mesmo mês com valor maior vindo do backend -> hidrata e persiste em disco!
      assert.equal(tracker.hydrateMonthlyUsedGb('2026-11', 250.5), true);
      assert.equal(tracker.getMonthlyTrafficUsedGb(), 250.5);

      const savedOnDisk = JSON.parse(readFileSync(stateFile, 'utf8')) as {
        month_key: string;
        monthly_traffic_used_bytes: number;
      };
      assert.equal(savedOnDisk.month_key, '2026-11');
      assert.equal(savedOnDisk.monthly_traffic_used_bytes, 250_500_000_000);

      // 3) Novo tráfego no kernel (+20 MB) soma apenas o delta (NÃO reconta os 200 MB históricos do kernel)
      const m1 = tracker.recordSample([peerSample(peerA, 110_000_000, 110_000_000)], t0 + 10);
      assert.equal(m1.total_delta_rx_bytes, 10_000_000);
      assert.equal(m1.total_delta_tx_bytes, 10_000_000);
      assert.equal(m1.monthly_traffic_used_gb, 250.52);

      // 4) Eco do próprio valor arredondado ou valor menor do backend NÃO sobreescreve nem grava em disco
      const frozenTime = new Date(Date.now() - 120_000);
      utimesSync(stateFile, frozenTime, frozenTime);
      const frozenMtimeMs = statSync(stateFile).mtimeMs;
      assert.equal(tracker.hydrateMonthlyUsedGb('2026-11', 250.52), false);
      assert.equal(tracker.hydrateMonthlyUsedGb('2026-11', 100), false);
      assert.equal(statSync(stateFile).mtimeMs, frozenMtimeMs);

      // 5) Reset abrupto do contador do kernel (ex.: reboot/recriação wg0 -> volta para 0 e depois 30 MB) sem dupla contagem
      const mResetZero = tracker.recordSample([peerSample(peerA, 0, 0)], t0 + 20);
      assert.equal(mResetZero.total_delta_rx_bytes, 0);
      assert.equal(mResetZero.total_delta_tx_bytes, 0);
      assert.equal(mResetZero.monthly_traffic_used_gb, 250.52);

      const mAfterReset = tracker.recordSample([peerSample(peerA, 15_000_000, 15_000_000)], t0 + 30);
      assert.equal(mAfterReset.total_delta_rx_bytes, 15_000_000);
      assert.equal(mAfterReset.total_delta_tx_bytes, 15_000_000);
      assert.equal(mAfterReset.monthly_traffic_used_gb, 250.55);

      // Reset direto para valor menor não-zero (15M -> 5M) soma apenas 5M (não reconta os 15M anteriores)
      const mDirectDrop = tracker.recordSample([peerSample(peerA, 5_000_000, 5_000_000)], t0 + 40);
      assert.equal(mDirectDrop.total_delta_rx_bytes, 5_000_000);
      assert.equal(mDirectDrop.total_delta_tx_bytes, 5_000_000);
      assert.equal(mDirectDrop.monthly_traffic_used_gb, 250.56);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('loga erros estruturados em console.error ao falhar loadState ou saveState sem derrubar o agente', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-errlog-'));
    const corruptedFile = join(tmpDir, 'corrupted.json');
    writeFileSync(corruptedFile, '{ json invalido !!!', 'utf8');

    const errorLogs: string[] = [];
    const origConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      errorLogs.push(args.map(String).join(' '));
    };

    try {
      const t0 = Date.UTC(2026, 10, 20, 15, 0, 0) / 1000;
      const trackerLoad = new TrafficTracker({ stateFilePath: corruptedFile, initialEpochSeconds: t0 });
      assert.equal(trackerLoad.getMonthlyTrafficUsedGb(), 0);
      const loadLog = errorLogs.find((line) => line.includes('wg_traffic_state_load_failed'));
      assert.ok(loadLog, 'Falha em loadState deve emitir log estruturado via console.error');
      const parsedLoadLog = JSON.parse(loadLog) as { level: string; event: string; state_file: string };
      assert.equal(parsedLoadLog.level, 'error');
      assert.equal(parsedLoadLog.state_file, corruptedFile);

      // Força falha no saveState apontando o arquivo de estado para um diretório existente
      const blockerDir = mkdtempSync(join(tmpDir, 'blocker-'));
      const trackerSave = new TrafficTracker({ stateFilePath: blockerDir, initialEpochSeconds: t0 });
      trackerSave.recordSample([peerSample(genKey(), 1000, 1000)], t0);
      const saveLog = errorLogs.find((line) => line.includes('wg_traffic_state_save_failed'));
      assert.ok(saveLog, 'Falha em saveState deve emitir log estruturado via console.error');
      const parsedSaveLog = JSON.parse(saveLog) as { level: string; event: string; state_file: string };
      assert.equal(parsedSaveLog.level, 'error');
      assert.equal(parsedSaveLog.state_file, blockerDir);
    } finally {
      console.error = origConsoleError;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persiste last_server_limits em traffic-state.json sem regravar quando limites são idênticos', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'nl-wg-limits-'));
    const stateFile = join(tmpDir, 'traffic-state.json');

    try {
      const t0 = Date.UTC(2026, 10, 20, 15, 0, 0) / 1000;
      const tracker = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 });
      assert.equal(tracker.getLastServerLimits(), undefined);

      const limits: ServerCapacityConfig = {
        nominal_capacity_devices: 150,
        measured_capacity_mbps: 500,
        monthly_traffic_limit_gb: 4000,
        operational_limit_percent: 85,
      };

      assert.equal(tracker.setLastServerLimits(limits), true);

      const frozenTime = new Date(Date.now() - 120_000);
      utimesSync(stateFile, frozenTime, frozenTime);
      const frozenMtimeMs = statSync(stateFile).mtimeMs;

      // Mesmo limite -> retorna false e não reescreve disco
      assert.equal(tracker.setLastServerLimits({ ...limits }), false);
      assert.equal(statSync(stateFile).mtimeMs, frozenMtimeMs);

      // Recarrega do disco e confirma restauração exata
      const reloaded = new TrafficTracker({ stateFilePath: stateFile, initialEpochSeconds: t0 + 5 });
      assert.deepEqual(reloaded.getLastServerLimits(), limits);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('classifica corretamente HEALTHY, DEGRADED, OVERLOADED (dispositivos/banda/franquia) e OFFLINE', () => {
    const capacity: ServerCapacityConfig = {
      nominal_capacity_devices: 100,
      measured_capacity_mbps: 200,
      monthly_traffic_limit_gb: 1000,
      operational_limit_percent: 80,
    };

    // 1. Saudável
    const healthy = evaluateServerHealth({
      active_devices_count: 35,
      current_bandwidth_mbps: 60,
      monthly_traffic_used_gb: 250,
      capacity,
      latency_ms: 14,
      cpu_load_1m: 0.4,
      cpu_cores: 2,
      memory_used_percent: 42,
    });
    assert.equal(healthy.health_status, 'HEALTHY');
    assert.equal(healthy.reasons.length, 0);

    // 2. Degradado (banda em 70%, faixa de atenção >= 65% e < 80%)
    const degraded = evaluateServerHealth({
      active_devices_count: 50,
      current_bandwidth_mbps: 140,
      monthly_traffic_used_gb: 500,
      capacity,
      latency_ms: 25,
    });
    assert.equal(degraded.health_status, 'DEGRADED');
    assert.ok(degraded.reasons.some((r) => r.includes('banda')));

    // 3. OVERLOADED por dispositivos atingindo limite operacional (80/100 = 80%)
    const overloadDevices = evaluateServerHealth({
      active_devices_count: 80,
      current_bandwidth_mbps: 50,
      monthly_traffic_used_gb: 200,
      capacity,
    });
    assert.equal(overloadDevices.health_status, 'OVERLOADED');
    assert.equal(overloadDevices.device_utilization_percent, 80);

    // 4. OVERLOADED por banda atingindo >= 80% da capacidade medida (165 / 200 Mbps)
    const overloadBw = evaluateServerHealth({
      active_devices_count: 40,
      current_bandwidth_mbps: 165,
      monthly_traffic_used_gb: 300,
      capacity,
    });
    assert.equal(overloadBw.health_status, 'OVERLOADED');
    assert.equal(overloadBw.bandwidth_utilization_percent, 82.5);

    // 5. OVERLOADED por franquia mensal crítica (>= 95%)
    const overloadQuota = evaluateServerHealth({
      active_devices_count: 10,
      current_bandwidth_mbps: 10,
      monthly_traffic_used_gb: 960,
      capacity,
    });
    assert.equal(overloadQuota.health_status, 'OVERLOADED');
    assert.equal(overloadQuota.monthly_traffic_utilization_percent, 96);

    // 6. OFFLINE quando interface wg0 cai
    const offline = evaluateServerHealth({
      active_devices_count: 0,
      current_bandwidth_mbps: 0,
      monthly_traffic_used_gb: 100,
      capacity,
      interface_up: false,
    });
    assert.equal(offline.health_status, 'OFFLINE');
  });

  it('unifica limiar DEGRADED da franquia mensal com operational_limit_percent (em vez de 80% hardcoded) e mantém OVERLOADED em 95%', () => {
    const capacity85: ServerCapacityConfig = {
      nominal_capacity_devices: 150,
      measured_capacity_mbps: 500,
      monthly_traffic_limit_gb: 1000,
      operational_limit_percent: 85,
    };

    // Com operational_limit_percent = 85%, 82% de franquia ainda é HEALTHY (não 80% hardcoded!)
    const at82 = evaluateServerHealth({
      active_devices_count: 20,
      current_bandwidth_mbps: 50,
      monthly_traffic_used_gb: 820,
      capacity: capacity85,
    });
    assert.equal(at82.health_status, 'HEALTHY');
    assert.equal(at82.monthly_traffic_utilization_percent, 82);

    // Ao atingir 85% (= operational_limit_percent), entra em DEGRADED
    const at85 = evaluateServerHealth({
      active_devices_count: 20,
      current_bandwidth_mbps: 50,
      monthly_traffic_used_gb: 850,
      capacity: capacity85,
    });
    assert.equal(at85.health_status, 'DEGRADED');
    assert.ok(at85.reasons.some((r) => r.includes('Franquia mensal') && r.includes('85%')));

    // Em 94.9%, continua DEGRADED
    const at94 = evaluateServerHealth({
      active_devices_count: 20,
      current_bandwidth_mbps: 50,
      monthly_traffic_used_gb: 949,
      capacity: capacity85,
    });
    assert.equal(at94.health_status, 'DEGRADED');

    // Em 95%, entra em OVERLOADED
    const at95 = evaluateServerHealth({
      active_devices_count: 20,
      current_bandwidth_mbps: 50,
      monthly_traffic_used_gb: 950,
      capacity: capacity85,
    });
    assert.equal(at95.health_status, 'OVERLOADED');

    // Também respeita valores diferentes, ex.: operational_limit_percent = 90%
    const capacity90: ServerCapacityConfig = {
      ...capacity85,
      operational_limit_percent: 90,
    };
    assert.equal(
      evaluateServerHealth({
        active_devices_count: 10,
        current_bandwidth_mbps: 10,
        monthly_traffic_used_gb: 880,
        capacity: capacity90,
      }).health_status,
      'HEALTHY'
    );
    assert.equal(
      evaluateServerHealth({
        active_devices_count: 10,
        current_bandwidth_mbps: 10,
        monthly_traffic_used_gb: 900,
        capacity: capacity90,
      }).health_status,
      'DEGRADED'
    );
  });

  it('exporta métricas Prometheus compatíveis com alert-rules.yml', () => {
    const text = formatPrometheusMetrics({
      server_id: 'vps-sp-01',
      interface_name: 'wg0',
      health_status: 'OVERLOADED',
      active_devices_count: 96,
      configured_peers_count: 110,
      current_bandwidth_mbps: 195.5,
      measured_capacity_mbps: 200,
      monthly_traffic_used_gb: 820.4,
      monthly_traffic_limit_gb: 1000,
      reconciled_added_total: 12,
      reconciled_removed_total: 4,
      reconciled_errors_total: 0,
    });

    assert.match(text, /newlauncher_wg_health_state\{server_id="vps-sp-01",interface="wg0"\} 2/);
    assert.match(text, /newlauncher_wg_current_bandwidth_mbps\{server_id="vps-sp-01",interface="wg0"\} 195\.5/);
    assert.match(text, /newlauncher_wg_monthly_traffic_used_gb\{server_id="vps-sp-01",interface="wg0"\} 820\.4/);
  });
});
