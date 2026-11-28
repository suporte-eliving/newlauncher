import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  evaluateServerHealth,
  formatPrometheusMetrics,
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

      // Virada de mês (Dezembro 2026): zera acumulador mensal automaticamente
      const dec1 = Date.UTC(2026, 11, 1, 0, 0, 10) / 1000;
      const m3 = reloaded.recordSample([peerSample(peerA, 15_000_000, 15_000_000)], dec1);
      assert.equal(m3.month_key, '2026-12');
      assert.equal(m3.monthly_traffic_used_gb, 0.02);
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
