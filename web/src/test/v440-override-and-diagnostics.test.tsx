import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeviceDiagnosticsModal } from '../components/DeviceDiagnosticsModal';
import { DeviceVisualOverrideModal } from '../components/DeviceVisualOverrideModal';
import { MasterDevicesPage } from '../pages/master/MasterDevicesPage';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import { REMOTE_COMMANDS_21, type DeviceItem } from '../types/api';
import { resizeImageForTvBox } from '../utils/imageResize';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

function jsonOk(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetchRoutes(handlers: Array<[string, RouteMockHandler]>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    for (const [pattern, handler] of handlers) {
      if (url.includes(pattern)) {
        if (typeof handler === 'function') {
          return handler(url, init);
        }
        return jsonOk(handler);
      }
    }
    return jsonOk([]);
  });
}

const FATIMA_DEVICE: DeviceItem = {
  id: 'dev-fatima-58b2',
  tenant_id: 'tenant-topflix',
  tenant_name: 'TopFlix',
  customer_id: 'cust-fatima',
  customer_name: 'Fatima',
  alias: 'TV Sala Fatima',
  model: 'rockchip XBOX',
  android_version: '13',
  api_level: 25,
  launcher_version: '4.3.5',
  tv_app_package: 'com.global.unitviptv',
  tv_app_version: '4.22.0',
  tv_app_cert_sha256: 'bbbb22223333444455556666777788889999aaaabbbbccccddddeeeeffff0001',
  online_status: 'PLAYING',
  vpn_status: 'OFF',
  direct_ok: false,
  device_owner_active: true,
  license_status: 'ACTIVE',
  storage_total_mb: 1233093,
  storage_free_mb: 933337,
  ram_mb: 4096,
  local_ip: '192.168.0.4',
  public_ip: '179.153.178.253',
  has_visual_override: true,
  visual_override_banner_url: 'https://cdn.nossacidade.site/assets/banner-fatima.jpg',
  attention_level: 'CRITICAL',
  attention_reason: 'Disco falsificado perdendo 12,2% em 7 dias',
  last_seen_at: '2026-12-04T15:50:11.000Z',
};

const HEALTHY_DEVICE: DeviceItem = {
  id: 'dev-ok-01',
  tenant_id: 'tenant-topflix',
  tenant_name: 'TopFlix',
  customer_id: 'cust-carlos',
  customer_name: 'Carlos',
  alias: 'Mi Box Sala Carlos',
  model: 'Xiaomi Mi Box S',
  android_version: '11',
  api_level: 30,
  launcher_version: '4.4.0',
  tv_app_package: 'com.global.unitviptv',
  tv_app_version: '4.22.0',
  online_status: 'ONLINE',
  vpn_status: 'OFF',
  direct_ok: true,
  device_owner_active: true,
  license_status: 'ACTIVE',
  has_visual_override: false,
  attention_level: 'OK',
  attention_reason: null,
  last_seen_at: '2026-12-04T15:50:00.000Z',
};

const FATIMA_DIAGNOSTICS_RESPONSE = {
  device: {
    ...FATIMA_DEVICE,
    is_default_home: true,
    install_non_market_apps: 1,
    last_config_sync_at: '2026-12-01T18:38:00.000Z',
    catalog_tv_app: {
      package_name: 'com.global.unitviptv',
      name: 'UniTV 2026',
      latest_version_name: '4.16.1',
      latest_version_code: 41601,
      cert_sha256: 'aaaa111122223333444455556666777788889999aaaabbbbccccddddeeeeffff',
    },
  },
  support_fast_poll_active: true,
  latest_launcher_version: '4.4.0',
  latest_launcher_version_code: 40400,
  latest_snapshot: {
    id: 'snap-fatima-1',
    device_id: FATIMA_DEVICE.id,
    triggered_by: 'REMOTE_COMMAND',
    created_at: '2026-12-04T16:10:00.000Z',
    payload: {
      network_type: 'WIFI',
      wifi_rssi: -35,
      local_ip: '192.168.0.4',
      has_ipv4: true,
      has_ipv6: true,
      dns_ok: true,
      server_latency_ms: 28,
      download_mbps: 42.5,
      third_party_vpn_active: false,
      ram_total_mb: 4096,
      ram_free_mb: 4096,
      ram_spoofed: true,
      storage_total_mb: 1233093,
      storage_free_mb: 933337,
      storage_spoofed: true,
      uptime_sec: 172800,
      clock_skew_sec: 4,
      timezone_id: 'America/Sao_Paulo',
      is_device_owner: true,
      is_default_home: true,
      install_non_market_apps: 1,
      android_version: '13',
      api_level: 25,
      launcher_version: '4.3.5',
      launcher_version_code: 40305,
      tv_app_package: 'com.global.unitviptv',
      tv_app_installed: true,
      tv_app_version: '4.22.0',
      tv_app_cert_sha256: 'bbbb22223333444455556666777788889999aaaabbbbccccddddeeeeffff0001',
      third_party_apps: [
        { package_name: 'com.global.unitviptv', label: 'UniTV', version_name: '4.22.0', is_tv_app: true },
        { package_name: 'com.google.android.youtube.tv', label: 'YouTube', version_name: '4.40.303' },
      ],
      active_parasites: ['com.android.osext'],
      firmware_compromise_signals: ['VO1D_DETECTED', 'ADB_TCP_KIMWOLF'],
      recent_events: [
        {
          ts: '2026-12-04T16:05:00.000Z',
          level: 'ERROR',
          category: 'VPN',
          code: 'NO_AUTHORIZED_ENDPOINTS',
          message: 'Sonda direta falhou por falta de endpoint autorizado',
        },
      ],
    },
  },
  recent_heartbeats: [
    {
      id: 'hb-1',
      state: 'DIRECT_DEGRADED',
      is_playing: true,
      network_type: 'WIFI',
      wifi_rssi: -35,
      vpn_active: false,
      ram_free_mb: 4096,
      storage_free_mb: 933337,
      rx_bytes: 0,
      tx_bytes: 0,
      reported_at: '2026-12-04T16:08:00.000Z',
    },
  ],
  recent_commands: [
    {
      id: 'cmd-fail-1',
      command_type: 'ENABLE_TV_VPN',
      status: 'FAILED',
      payload: {},
      result: {
        reason_code: 'SIGNING_CERTIFICATE_MISMATCH',
        message: 'Falha de assinatura SHA-256 ao ativar VPN no app UniTV 4.22.0',
      },
      created_at: '2026-12-04T15:00:00.000Z',
      executed_at: '2026-12-04T15:00:25.000Z',
      expires_at: '2026-12-04T16:00:00.000Z',
    },
    {
      id: 'cmd-diag-1',
      command_type: 'COLLECT_DIAGNOSTICS',
      status: 'EXECUTED',
      payload: { include_speedtest: true },
      result: {
        message: 'Raio-X concluído com teste de velocidade (42.5 Mbps).',
      },
      created_at: '2026-12-04T16:09:00.000Z',
      executed_at: '2026-12-04T16:10:00.000Z',
      expires_at: '2026-12-04T17:09:00.000Z',
    },
  ],
  recent_connectivity_events: [
    {
      id: 'cev-1',
      previous_state: 'DIRECT_CHECKING',
      new_state: 'DIRECT_DEGRADED',
      reason_code: 'NO_AUTHORIZED_ENDPOINTS',
      direct_ok: false,
      vpn_active: false,
      details: {},
      occurred_at: '2026-12-04T15:40:00.000Z',
    },
  ],
  latest_clean_report: {
    report_id: 'cr-1',
    event_type: 'DEVICE_CLEAN_REPORT',
    device_id: FATIMA_DEVICE.id,
    tenant_id: FATIMA_DEVICE.tenant_id,
    mode: 'DEVICE_OWNER_SILENT',
    triggered_by: 'REMOTE_COMMAND',
    health_status: 'FIRMWARE_RISK',
    total_apps_scanned: 34,
    safe_apps_preserved: 4,
    threats_detected: 2,
    threats_removed: 1,
    system_droppers_detected: 1,
    background_processes_killed: 8,
    freed_cache_mb: 120,
    ram_before_mb: 0,
    ram_after_mb: 0,
    duration_ms: 4200,
    removed_packages: ['com.flymarket'],
    remaining_risk_packages: ['com.android.osext'],
    system_dropper_packages: ['com.uv.droid.uota'],
    preserved_safe_packages: ['com.global.unitviptv'],
    firmware_compromise_signals: ['VO1D_DETECTED'],
    recorded_at: '2026-12-01T17:45:00.000Z',
  },
  analysis: {
    health_score: 38,
    overall_status: 'CRITICAL',
    storage_spoofed: true,
    ram_spoofed: true,
    storage_drop_percent_7d: 12.2,
    whatsapp_summary_text: 'Oi Fatima! Fizemos um Raio-X na sua TV Box e vamos rodar uma limpeza remota agora.',
    issues: [
      {
        code: 'STORAGE_SPOOFED_DRAINING',
        severity: 'CRITICAL',
        title: 'Armazenamento falsificado perdendo espaço rápido (-12,2% em 7 dias)',
        description: 'A TV Box informa 1,2 TB falsificados, mas o disco real está enchendo continuamente.',
        recommendation: 'Execute a limpeza remota agora para remover caches e parasitas.',
        action_type: 'RUN_DEVICE_CLEAN',
        action_label: 'Limpar TV agora',
      },
      {
        code: 'DIRECT_ROUTE_DEGRADED',
        severity: 'WARNING',
        title: 'Conexão direta instável com o App de TV',
        description: 'A rota direta apresentou falhas recentes na operadora.',
        recommendation: 'Ative o Modo Turbo (VPN Própria) para estabilizar os canais.',
        action_type: 'ENABLE_TV_VPN',
        action_label: 'Ativar Modo Turbo',
      },
      {
        code: 'LAUNCHER_OUTDATED',
        severity: 'INFO',
        title: 'NewLauncher desatualizado (v4.3.5 → v4.4.0)',
        description: 'A versão 4.4.0 corrige o falso offline e ativa o Raio-X em tempo real.',
        recommendation: 'Atualize o NewLauncher remotamente com 1 clique.',
        action_type: 'UPDATE_LAUNCHER',
        action_label: 'Atualizar NewLauncher',
      },
    ],
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NewLauncher v4.4.0 — Personalização Individual & Raio-X Remoto Inteligente', () => {
  it('exporta REMOTE_COMMANDS_21 contendo COLLECT_DIAGNOSTICS e resizeImageForTvBox faz fallback seguro em jsdom', async () => {
    expect(REMOTE_COMMANDS_21).toHaveLength(21);
    expect(REMOTE_COMMANDS_21.find((c) => c.type === 'COLLECT_DIAGNOSTICS')).toBeDefined();

    const file = new File(['fake-image-bytes'], 'banner-celular.jpg', { type: 'image/jpeg' });
    const res = await resizeImageForTvBox(file);
    expect(res.file).toBeInstanceOf(File);
    expect(res.originalBytes).toBe(file.size);
  });

  it('DeviceVisualOverrideModal permite escolher da galeria, editar textos/sanfona, salvar (PATCH) e voltar ao padrão da marca (DELETE) sem window.confirm', async () => {
    const user = userEvent.setup({ delay: null });
    const confirmSpy = vi.spyOn(window, 'confirm');
    const onSaved = vi.fn();

    const baseProfile = {
      id: 'prof-1',
      tenant_id: 'tenant-topflix',
      scope: 'TENANT_DEFAULT',
      name: 'Marca TopFlix',
      version: 1,
      display_brand: 'TopFlix 4K',
      primary_button_label: 'Assistir TV',
      banner_title: 'TopFlix Oficial',
      banner_subtitle: 'Canais ao vivo 4K',
      show_hero_text: true,
      is_active: true,
      show_common_apps_section: true,
      theme: { primaryColor: '#0C5CAB', accentColor: '#10b981' },
    };

    const fetchSpy = mockFetchRoutes([
      [
        '/api/v1/partner/devices/dev-fatima-58b2/visual-override',
        (_url, init) => {
          if (init?.method === 'PATCH') {
            const body = JSON.parse(String(init.body || '{}'));
            return jsonOk({
              device_id: FATIMA_DEVICE.id,
              has_override: true,
              updated_at: '2026-12-04T17:00:00.000Z',
              override: {
                ...body,
                banner_image_url: 'https://cdn.nossacidade.site/assets/galeria-1.jpg',
              },
              inherited_profile: baseProfile,
              effective_profile: {
                ...baseProfile,
                banner_image_url: 'https://cdn.nossacidade.site/assets/galeria-1.jpg',
                banner_title: body.banner_title ?? baseProfile.banner_title,
              },
            });
          }
          if (init?.method === 'DELETE') {
            return jsonOk({
              device_id: FATIMA_DEVICE.id,
              has_override: false,
              updated_at: null,
              override: {},
              inherited_profile: baseProfile,
              effective_profile: baseProfile,
            });
          }
          return jsonOk({
            device_id: FATIMA_DEVICE.id,
            has_override: false,
            updated_at: null,
            override: {},
            inherited_profile: baseProfile,
            effective_profile: baseProfile,
          });
        },
      ],
      [
        '/api/v1/partner/assets',
        [
          {
            id: 'asset-gal-1',
            kind: 'BANNER',
            filename: 'promo-bar-futebol.jpg',
            mime_type: 'image/jpeg',
            size_bytes: 180000,
            sha256: 'abc123',
            signed_url: 'https://cdn.nossacidade.site/assets/galeria-1.jpg',
          },
        ],
      ],
    ]);

    const { container } = render(
      <DeviceVisualOverrideModal
        device={FATIMA_DEVICE}
        scope="partner"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Herdando da marca')).toBeInTheDocument();

    // Escolhe banner da galeria
    await user.click(screen.getByTestId('override-pick-banner-gallery-btn'));
    const picker = await screen.findByTestId('override-gallery-picker');
    await user.click(within(picker).getByRole('button', { name: /promo-bar-futebol\.jpg/i }));

    expect(within(dialog).getByText('Personalizado nesta TV')).toBeInTheDocument();

    // Preenche título exclusivo e abre sanfona para mensagem fixa
    const titleInput = screen.getByLabelText(/Título \(opcional\)/i);
    await user.type(titleInput, 'TV da Recepção VIP');

    const advancedSummary = screen.getByText(/Mais ajustes desta TV \(opcional\)/i);
    await user.click(advancedSummary);
    const pinnedInput = screen.getByLabelText(/Mensagem fixa no card lateral/i);
    await user.type(pinnedInput, 'Wi-Fi da Loja: VIP2026');

    // Salvar e Aplicar nesta TV Agora (PATCH)
    await user.click(screen.getByTestId('override-save-btn'));

    expect(await screen.findByTestId('override-save-feedback')).toHaveTextContent(
      /Personalização salva! A TV Box vai atualizar a tela automaticamente em até 60 segundos\./i,
    );

    const patchCall = fetchSpy.mock.calls.find(
      ([u, i]) => String(u).includes('/visual-override') && i?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    const patchBody = JSON.parse(String(patchCall?.[1]?.body || '{}'));
    expect(patchBody.banner_asset_id).toBe('asset-gal-1');
    expect(patchBody.banner_title).toBe('TV da Recepção VIP');
    expect(patchBody.pinned_card_message).toBe('Wi-Fi da Loja: VIP2026');
    expect(patchBody.sync_now).toBe(true);

    // Reset ao Padrão da Marca com confirmação inline (zero window.confirm)
    await user.click(screen.getByTestId('override-reset-trigger-btn'));
    expect(screen.getByTestId('override-reset-confirm-box')).toBeInTheDocument();
    await user.click(screen.getByTestId('override-reset-confirm-btn'));

    await waitFor(() => {
      const delCall = fetchSpy.mock.calls.find(
        ([u, i]) => String(u).includes('/visual-override') && i?.method === 'DELETE',
      );
      expect(delCall).toBeDefined();
    });
    expect(within(dialog).getByText('Herdando da marca')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(2);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('DeviceDiagnosticsModal exibe Android falsificado, vazamento de disco, sinais de firmware, cmd.result.message e executa ações 1-clique + COLLECT_DIAGNOSTICS', async () => {
    const user = userEvent.setup({ delay: null });

    const fetchSpy = mockFetchRoutes([
      ['/api/v1/partner/devices/dev-fatima-58b2/diagnostics', FATIMA_DIAGNOSTICS_RESPONSE],
      [
        '/api/v1/partner/devices/dev-fatima-58b2/commands',
        (_url, init) => {
          const body = JSON.parse(String(init?.body || '{}'));
          return jsonOk({
            id: `cmd-${body.command_type}`,
            nonce: `nonce-${body.command_type}`,
            status: 'PENDING',
            command_type: body.command_type,
          });
        },
      ],
    ]);

    const { container } = render(
      <DeviceDiagnosticsModal device={FATIMA_DEVICE} scope="partner" onClose={vi.fn()} />,
    );

    // Cabeçalho com Android falsificado e score 38
    expect(await screen.findByTestId('diag-health-score')).toHaveTextContent('38');
    expect(screen.getByTestId('diag-android-info')).toHaveTextContent(
      /API 25 = Android 7\.1 \(falsificado como Android 13\)/i,
    );

    // Ação de 1 clique: Limpar TV agora
    await user.click(screen.getByTestId('diag-issue-action-STORAGE_SPOOFED_DRAINING'));
    await waitFor(() => {
      const cleanCall = fetchSpy.mock.calls.find(
        ([u, i]) =>
          String(u).includes('/commands') &&
          i?.method === 'POST' &&
          String(i.body).includes('RUN_DEVICE_CLEAN'),
      );
      expect(cleanCall).toBeDefined();
    });
    expect(await screen.findByTestId('diag-action-feedback')).toHaveTextContent(/Limpeza remota enviada/i);

    // Ação de 1 clique: Ativar Modo Turbo
    await user.click(screen.getByTestId('diag-issue-action-DIRECT_ROUTE_DEGRADED'));
    await waitFor(() => {
      const vpnCall = fetchSpy.mock.calls.find(
        ([u, i]) =>
          String(u).includes('/commands') &&
          i?.method === 'POST' &&
          String(i.body).includes('ENABLE_TV_VPN'),
      );
      expect(vpnCall).toBeDefined();
    });

    // Botão Fazer Raio-X Agora dispara COLLECT_DIAGNOSTICS com include_speedtest: true
    await user.click(screen.getByTestId('diag-collect-now-btn'));
    await waitFor(() => {
      const diagCall = fetchSpy.mock.calls.find(
        ([u, i]) =>
          String(u).includes('/commands') &&
          i?.method === 'POST' &&
          String(i.body).includes('COLLECT_DIAGNOSTICS'),
      );
      expect(diagCall).toBeDefined();
      const body = JSON.parse(String(diagCall?.[1]?.body || '{}'));
      expect(body.payload).toEqual({ include_speedtest: true });
    });

    // Aba Internet & Velocidade (usando teclado ArrowRight para validar acessibilidade!)
    const summaryTab = screen.getByRole('tab', { name: /Resumo & Problemas/i });
    summaryTab.focus();
    fireEvent.keyDown(summaryTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Internet & Velocidade/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('-35 dBm')).toBeInTheDocument();
    expect(screen.getByText('42.5 Mbps')).toBeInTheDocument();
    expect(screen.getByText('NO_AUTHORIZED_ENDPOINTS')).toBeInTheDocument();

    // Aba Memória & Sistema (alerta de hardware falsificado + queda percentual -12.2%)
    await user.click(screen.getByRole('tab', { name: /Memória & Sistema/i }));
    const spoofAlert = screen.getByTestId('diag-spoofed-hardware-alert');
    expect(spoofAlert).toHaveTextContent(/falsifica a memória de fábrica/i);
    expect(spoofAlert).toHaveTextContent(/-12\.2%/i);
    expect(screen.getByText('RAM Falsificada')).toBeInTheDocument();
    expect(screen.getByText('Disco Falsificado')).toBeInTheDocument();

    // Aba Apps & Segurança (firmware_compromise_signals + cert_sha256 divergente)
    await user.click(screen.getByRole('tab', { name: /Apps & Segurança/i }));
    expect(screen.getByTestId('diag-firmware-signals-alert')).toHaveTextContent(/VO1D_DETECTED/i);
    expect(screen.getByText(/Assinatura diferente do catálogo/i)).toBeInTheDocument();
    expect(screen.getByText(/com\.android\.osext/i)).toBeInTheDocument();

    // Aba Comandos & Erros (exibe cmd.result.message + recent_events)
    await user.click(screen.getByRole('tab', { name: /Comandos & Erros/i }));
    expect(screen.getByTestId('diag-cmd-cmd-fail-1')).toHaveTextContent(
      /Falha de assinatura SHA-256 ao ativar VPN no app UniTV 4\.22\.0/i,
    );
    expect(
      screen.getByText(/Sonda direta falhou por falta de endpoint autorizado/i),
    ).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('integra Personalizar Tela, Raio-X, filtro de atenção e cmd.result.message em PartnerDevicesPage, PartnerCustomersPage e MasterDevicesPage', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes([
      ['/api/v1/partner/devices/dev-fatima-58b2/commands', FATIMA_DIAGNOSTICS_RESPONSE.recent_commands],
      ['/api/v1/partner/devices/dev-fatima-58b2/diagnostics', FATIMA_DIAGNOSTICS_RESPONSE],
      ['/api/v1/master/devices/dev-fatima-58b2/diagnostics', FATIMA_DIAGNOSTICS_RESPONSE],
      [
        '/api/v1/partner/devices/dev-fatima-58b2/visual-override',
        {
          device_id: FATIMA_DEVICE.id,
          has_override: true,
          updated_at: '2026-12-04T16:00:00.000Z',
          override: { banner_title: 'Banner Fatima' },
          inherited_profile: null,
          effective_profile: null,
        },
      ],
      [
        '/api/v1/master/devices/dev-fatima-58b2/visual-override',
        {
          device_id: FATIMA_DEVICE.id,
          has_override: true,
          updated_at: '2026-12-04T16:00:00.000Z',
          override: { banner_title: 'Banner Fatima' },
          inherited_profile: null,
          effective_profile: null,
        },
      ],
      ['/api/v1/partner/devices', [FATIMA_DEVICE, HEALTHY_DEVICE]],
      ['/api/v1/master/devices', [FATIMA_DEVICE, HEALTHY_DEVICE]],
      [
        '/api/v1/partner/customers',
        [
          {
            id: 'cust-fatima',
            tenant_id: 'tenant-topflix',
            name: 'Fatima',
            phone: '11988887777',
            status: 'ACTIVE',
            devices: [
              {
                id: FATIMA_DEVICE.id,
                alias: FATIMA_DEVICE.alias,
                model: FATIMA_DEVICE.model,
                online_status: 'PLAYING',
              },
            ],
          },
        ],
      ],
      ['/api/v1/partner/profiles', []],
      ['/api/v1/partner/applications', []],
      ['/api/v1/partner/assets', []],
      ['/api/v1/master/assets', []],
      ['/api/v1/partner/plan', null],
      ['/api/v1/partner/quotas', null],
    ]);

    // 1. PartnerDevicesPage: chip de atenção + selo Tela Personalizada + preview com override + cmd.result.message
    const partnerDevRender = render(<PartnerDevicesPage />);
    const attentionChip = await screen.findByTestId('partner-attention-filter-chip');
    expect(attentionChip).toHaveTextContent(/1 TV\(s\) precisando de atenção/i);
    expect(screen.getByText('Tela Personalizada')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Mi Box Sala Carlos' })).toBeInTheDocument();

    // Filtra apenas TVs precisando de atenção
    await user.click(attentionChip);
    expect(screen.queryByRole('heading', { level: 3, name: 'Mi Box Sala Carlos' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'TV Sala Fatima' })).toBeInTheDocument();

    // Verifica prévia 16:9 usando visual_override_banner_url
    const previewEl = screen.getByTestId('tv-launcher-preview-16x9');
    expect(previewEl).toHaveAttribute('data-hero-src', FATIMA_DEVICE.visual_override_banner_url);

    // Expande "Mais opções", abre Modal Gerenciar e valida exibição de cmd.result.message + rótulo amigável de COLLECT_DIAGNOSTICS
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-fatima-58b2'));
    await user.click(screen.getByRole('button', { name: /27 Comandos & Detalhes/i }));
    expect(await screen.findByTestId('recent-cmd-result-cmd-fail-1')).toHaveTextContent(
      /Falha de assinatura SHA-256 ao ativar VPN no app UniTV 4\.22\.0/i,
    );
    expect(screen.getByTestId('device-recent-commands-section')).toHaveTextContent(
      /Fazer Raio-X Remoto da TV/i,
    );
    expect(EMOJI_REGEX.test(partnerDevRender.container.textContent || '')).toBe(false);
    partnerDevRender.unmount();

    // 2. PartnerCustomersPage: atalhos Tela da TV e Raio-X via menu contextual Mais
    const partnerCustRender = render(<PartnerCustomersPage />);
    await user.click(await screen.findByTestId('customer-more-actions-cust-fatima'));
    const screenBtn = await screen.findByTestId('customer-screen-override-btn-cust-fatima');
    expect(screenBtn).toHaveTextContent(/Tela da TV/i);
    await user.click(screenBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Fechar janela/i }));

    await user.click(screen.getByTestId('customer-more-actions-cust-fatima'));
    const diagBtn = await screen.findByTestId('customer-diagnostics-btn-cust-fatima');
    expect(diagBtn).toHaveTextContent(/Raio-X/i);
    await user.click(diagBtn);
    expect(await screen.findByTestId('device-diagnostics-modal')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(partnerCustRender.container.textContent || '')).toBe(false);
    partnerCustRender.unmount();

    // 3. MasterDevicesPage: filtro Precisam de atenção + Tela Personalizada + botões Personalizar Tela e Raio-X
    const masterDevRender = render(<MasterDevicesPage />);
    const masterChip = await screen.findByTestId('master-attention-filter-chip');
    expect(masterChip).toHaveTextContent(/Precisam de atenção \(1\)/i);
    await user.click(masterChip);
    expect(screen.queryByText('Mi Box Sala Carlos')).not.toBeInTheDocument();
    expect(screen.getByTestId('device-card-diagnostics-btn-dev-fatima-58b2')).toBeInTheDocument();
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-fatima-58b2'));
    expect(screen.getByTestId('device-card-customize-btn-dev-fatima-58b2')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(masterDevRender.container.textContent || '')).toBe(false);
    masterDevRender.unmount();
  }, 30_000);

  it('mantém padrões obrigatórios de Design Engineering e acessibilidade nos novos arquivos v4.4.0', () => {
    const cssPath = path.resolve(__dirname, '../styles/global.css');
    const overridePath = path.resolve(__dirname, '../components/DeviceVisualOverrideModal.tsx');
    const diagPath = path.resolve(__dirname, '../components/DeviceDiagnosticsModal.tsx');

    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).not.toMatch(/transition\s*:\s*all/i);
    expect(css).not.toMatch(/\b100vh\b|\b90vh\b/i);
    expect(css).not.toMatch(/scale\(0\)/i);

    for (const filePath of [overridePath, diagPath]) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/window\.(alert|confirm|prompt)\s*\(/);
      expect(EMOJI_REGEX.test(src)).toBe(false);
    }
  });
});
