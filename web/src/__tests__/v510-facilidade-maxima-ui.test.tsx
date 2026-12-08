import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CustomerQuickLinkModal } from '../components/CustomerQuickLinkModal';
import { DeviceGalleryCard } from '../components/DeviceGalleryCard';
import { EnrollmentActivationModal } from '../components/EnrollmentActivationModal';
import { HelpRequestsBanner } from '../components/HelpRequestsBanner';
import { OneClickFixModal } from '../components/OneClickFixModal';
import { RemoteAssistModal } from '../components/RemoteAssistModal';
import { MasterDevicesPage } from '../pages/master/MasterDevicesPage';
import { MasterMonetizationAiPage } from '../pages/master/MasterMonetizationAiPage';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import type {
  CustomerItem,
  DeviceItem,
  HelpRequestItem,
  OneClickFixResponse,
} from '../types/api';

const EMOJI_REGEX =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
const FORBIDDEN_PARTNER_JARGON_REGEX =
  /Device Owner|EMV CRC16|BR Code|Tenant Isolado|AES-256|Pacote Android/i;

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_DEVICE: DeviceItem = {
  id: 'dev-v51-joao',
  tenant_id: 'tenant-alfa',
  tenant_name: 'Alfa TV',
  customer_id: 'cust-joao',
  customer_name: 'João Silva',
  alias: 'TV Sala João',
  model: 'MXQ Pro 4K',
  android_version: '11',
  launcher_version: '5.0.0',
  tv_app_package: 'com.global.unitviptv',
  tv_app_version: '4.25.0',
  online_status: 'ONLINE',
  vpn_status: 'OFF',
  direct_ok: true,
  device_owner_active: true,
  license_status: 'ACTIVE',
  clean_health_status: 'ATTENTION',
  remaining_risk_count: 2,
  storage_total_mb: 8192,
  storage_free_mb: 2400,
};

const SAMPLE_CUSTOMER: CustomerItem = {
  id: 'cust-joao',
  tenant_id: 'tenant-alfa',
  name: 'João Silva',
  phone: '(11) 98888-7766',
  status: 'ACTIVE',
  quick_install_code: '654321',
  quick_install_url: 'https://nossacidade.site/654321',
};

const SAMPLE_HELP_REQUEST: HelpRequestItem = {
  id: 'hr-001',
  tenant_id: 'tenant-alfa',
  tenant_name: 'Alfa TV',
  device_id: SAMPLE_DEVICE.id,
  customer_id: SAMPLE_CUSTOMER.id,
  customer_name: 'João Silva',
  customer_phone: '11988887766',
  device_alias: 'TV Sala João',
  device_model: 'MXQ Pro 4K',
  online_status: 'ONLINE',
  accessibility_enabled: true,
  vpn_status: 'OFF',
  launcher_version: '5.0.0',
  status: 'OPEN',
  reason: 'Os canais ficaram carregando sem abrir.',
  auto_repair_attempted: true,
  auto_repair_resolved: false,
  auto_repair_steps: [
    { step: 'cache', label: 'Cache do app limpo', ok: true },
    { step: 'network', label: 'Rede verificada', ok: true },
  ],
  diagnostics_snapshot_id: 'snap-901',
  created_at: new Date(Date.now() - 120_000).toISOString(),
};

const SAMPLE_FIX_RESPONSE: OneClickFixResponse = {
  ok: true,
  device_id: SAMPLE_DEVICE.id,
  device_alias: 'TV Sala João',
  customer_name: 'João Silva',
  customer_phone: '(11) 98888-7766',
  actions_summary: [
    'Limpeza de cache do App de TV enviada sem apagar login.',
    'Escudo de proteção de rede ativado automaticamente.',
    'Raio-X completo disparado para confirmar estabilidade.',
  ],
  commands_issued: [
    { id: 'cmd-1', command_type: 'CLEAR_TV_APP_CACHE', label: 'Limpar só Cache do App de TV' },
    { id: 'cmd-2', command_type: 'SET_DNS_SHIELD', label: 'Escudo DNS Anti-Vírus' },
    { id: 'cmd-3', command_type: 'COLLECT_DIAGNOSTICS', label: 'Raio-X Remoto da TV' },
  ],
  help_requests_moved_to_in_progress: 1,
  fast_poll_active: true,
  device_version_outdated: true,
  current_version: '5.0.0',
  latest_version: '5.1.0',
  whatsapp_message:
    'Ola Joao! Acabei de enviar um reparo automatico para sua TV Box. Aguarde 1 minuto e abra seus canais normalmente.',
};

class MockWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;
  public static instances: MockWebSocket[] = [];

  public readonly url: string;
  public readyState = MockWebSocket.CONNECTING;
  public binaryType: BinaryType = 'blob';
  public sentMessages: string[] = [];
  public onopen: ((ev: Event) => void) | null = null;
  public onmessage: ((ev: MessageEvent) => void) | null = null;
  public onerror: ((ev: Event) => void) | null = null;
  public onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  public send(data: string): void {
    this.sentMessages.push(data);
  }

  public close(): void {
    this.readyState = MockWebSocket.CLOSED;
  }

  public emitOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  public emitMessage(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  public emitDrop(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close', { code: 1006 }));
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  MockWebSocket.instances = [];
});

describe('NewLauncher v5.1.0 — Facilidade Máxima (Nível iPhone)', () => {
  it('DeviceGalleryCard: mantém badge Modo Automático Total + 3 botões primários limpos e expande Mais opções preservando todos os data-testids', async () => {
    const user = userEvent.setup({ delay: null });
    const onOneClickFix = vi.fn();
    const onOpenRemoteAssist = vi.fn();
    const onOpenDiagnostics = vi.fn();

    const { container } = render(
      <DeviceGalleryCard
        device={SAMPLE_DEVICE}
        customers={[SAMPLE_CUSTOMER]}
        onLinkCustomer={vi.fn()}
        onQuickRemoteAction={vi.fn()}
        onOneClickFix={onOneClickFix}
        onOpenRemoteAssist={onOpenRemoteAssist}
        onOpenDiagnostics={onOpenDiagnostics}
        onCustomizeScreen={vi.fn()}
        onQuickClean={vi.fn()}
        onOpenCleanHistory={vi.fn()}
        onManage={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    // Badge preservado no topo
    expect(screen.getByText(/Modo Automático Total \(Sem Clique na TV\)/i)).toBeInTheDocument();

    // 3 botões primários imediatamente visíveis
    const fixBtn = screen.getByTestId(`device-card-one-click-fix-btn-${SAMPLE_DEVICE.id}`);
    const screenBtn = screen.getByTestId(`device-card-remote-assist-btn-${SAMPLE_DEVICE.id}`);
    const diagBtn = screen.getByTestId(`device-card-diagnostics-btn-${SAMPLE_DEVICE.id}`);
    expect(fixBtn).toHaveTextContent(/Consertar TV/i);
    expect(screenBtn).toHaveTextContent(/Ver Tela/i);
    expect(diagBtn).toHaveTextContent(/Raio-X/i);

    await user.click(fixBtn);
    await user.click(screenBtn);
    await user.click(diagBtn);
    expect(onOneClickFix).toHaveBeenCalledWith(SAMPLE_DEVICE);
    expect(onOpenRemoteAssist).toHaveBeenCalledWith(SAMPLE_DEVICE);
    expect(onOpenDiagnostics).toHaveBeenCalledWith(SAMPLE_DEVICE);

    // "Mais opções" fechado por padrão
    const moreBtn = screen.getByTestId(`device-card-more-options-btn-${SAMPLE_DEVICE.id}`);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByTestId(`device-card-remote-control-${SAMPLE_DEVICE.id}`),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`device-card-customize-btn-${SAMPLE_DEVICE.id}`),
    ).not.toBeInTheDocument();

    // Expande "Mais opções" e valida 100% dos controles avançados e data-testids
    await user.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId(`device-card-remote-control-${SAMPLE_DEVICE.id}`)).toBeInTheDocument();
    expect(
      screen.getByTestId(`device-card-link-customer-btn-${SAMPLE_DEVICE.id}`),
    ).toBeInTheDocument();
    expect(screen.getByTestId(`device-card-purge-btn-${SAMPLE_DEVICE.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`device-card-install-btn-${SAMPLE_DEVICE.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`device-card-creds-btn-${SAMPLE_DEVICE.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`device-card-customize-btn-${SAMPLE_DEVICE.id}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Limpar TV$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Histórico/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /27 Comandos & Detalhes/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Remover TV/i })).toBeInTheDocument();

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('OneClickFixModal: exibe checklist com ações, alerta de versão antiga com botão 1-clique, copiar mensagem e link WhatsApp', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetryWithUpdate = vi.fn();
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    const { container } = render(
      <OneClickFixModal
        open
        device={SAMPLE_DEVICE}
        result={SAMPLE_FIX_RESPONSE}
        onClose={vi.fn()}
        onRetryWithUpdate={onRetryWithUpdate}
      />,
    );

    const modal = screen.getByTestId('one-click-fix-modal');
    expect(modal).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');

    // Checklist das correções
    const list = screen.getByTestId('one-click-fix-actions-list');
    expect(list).toHaveTextContent(/Limpeza de cache do App de TV/i);
    expect(list).toHaveTextContent(/Escudo de proteção de rede/i);

    // Alerta amigável de versão antiga + re-rodar com atualização
    expect(screen.getByTestId('one-click-fix-outdated-alert')).toHaveTextContent(/v5\.0\.0.*v5\.1\.0/i);
    await user.click(screen.getByTestId('one-click-fix-update-launcher-btn'));
    expect(onRetryWithUpdate).toHaveBeenCalledTimes(1);

    // Copiar mensagem e CTA WhatsApp
    await user.click(screen.getByTestId('one-click-fix-copy-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith(SAMPLE_FIX_RESPONSE.whatsapp_message);

    const waBtn = screen.getByTestId('one-click-fix-whatsapp-btn');
    expect(waBtn).toHaveAttribute('href', expect.stringContaining('https://wa.me/5511988887766?text='));

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('HelpRequestsBanner: fica oculto quando vazio e integra os 3 botões 1-clique em PartnerDevicesPage e MasterDevicesPage', async () => {
    const user = userEvent.setup({ delay: null });

    // Vazio -> retorna null
    const emptyRender = render(
      <HelpRequestsBanner
        requests={[]}
        scope="partner"
        onFixDevice={vi.fn()}
        onViewScreen={vi.fn()}
        onResolve={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('help-requests-banner')).not.toBeInTheDocument();
    emptyRender.unmount();

    // Integrado em PartnerDevicesPage com 1 chamado aberto
    const fixBodies: Array<Record<string, unknown>> = [];
    let resolvedCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.includes('/api/v1/partner/help-requests/hr-001/resolve') && method === 'POST') {
        resolvedCount += 1;
        return okJson({ ...SAMPLE_HELP_REQUEST, status: 'RESOLVED' });
      }
      if (url.includes('/api/v1/partner/help-requests') && method === 'GET') {
        return okJson(resolvedCount > 0 ? [] : [SAMPLE_HELP_REQUEST]);
      }
      if (url.includes('/api/v1/master/help-requests') && method === 'GET') {
        return okJson([SAMPLE_HELP_REQUEST]);
      }
      if (url.includes(`/api/v1/partner/devices/${SAMPLE_DEVICE.id}/one-click-fix`) && method === 'POST') {
        fixBodies.push(JSON.parse(bodyStr || '{}') as Record<string, unknown>);
        return okJson(SAMPLE_FIX_RESPONSE);
      }
      if (url.includes('/api/v1/partner/devices') && method === 'GET') {
        return okJson([SAMPLE_DEVICE]);
      }
      if (url.includes('/api/v1/master/devices') && method === 'GET') {
        return okJson([SAMPLE_DEVICE]);
      }
      if (url.includes('/api/v1/partner/customers') && method === 'GET') {
        return okJson([SAMPLE_CUSTOMER]);
      }
      return okJson([]);
    });

    const partnerRender = render(<PartnerDevicesPage />);
    const banner = await screen.findByTestId('help-requests-banner');
    expect(banner).toHaveTextContent('João Silva');
    expect(banner).toHaveTextContent(/Os canais ficaram carregando sem abrir/i);
    expect(banner).toHaveTextContent(/Cache do app limpo/i);

    // 1. Consertar TV 1-clique a partir do banner abre OneClickFixModal + permite re-rodar com atualização
    await user.click(screen.getByTestId('help-req-fix-btn-hr-001'));
    expect(await screen.findByTestId('one-click-fix-modal')).toBeInTheDocument();
    expect(fixBodies).toHaveLength(1);

    await user.click(screen.getByTestId('one-click-fix-update-launcher-btn'));
    await waitFor(() => {
      expect(fixBodies).toContainEqual({ include_launcher_update: true });
    });
    await user.click(screen.getByTestId('one-click-fix-close-btn'));

    // 2. Marcar Resolvido remove o chamado do banner
    await user.click(screen.getByTestId('help-req-resolve-btn-hr-001'));
    await waitFor(() => {
      expect(resolvedCount).toBe(1);
      expect(screen.queryByTestId('help-requests-banner')).not.toBeInTheDocument();
    });

    expect(EMOJI_REGEX.test(partnerRender.container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(partnerRender.container.textContent || '')).toBe(
      false,
    );
    partnerRender.unmount();

    // 3. Integrado também no MasterDevicesPage exibindo revendedor
    const masterRender = render(<MasterDevicesPage />);
    const masterBanner = await screen.findByTestId('help-requests-banner');
    expect(masterBanner).toHaveTextContent('Alfa TV');
    expect(screen.getByTestId('help-req-screen-btn-hr-001')).toBeInTheDocument();
    masterRender.unmount();
  }, 25_000);

  it('RemoteAssistModal: conecta via WebSocket (badge Tempo Real (WS), frames Blob, INPUT por WS) e faz fallback automático para HTTPS se o WS cair', async () => {
    const user = userEvent.setup({ delay: null });

    let objectUrlSeq = 0;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origWebSocket = globalThis.WebSocket;

    const createObjectURLSpy = vi.fn(() => `blob:ws-frame-${++objectUrlSeq}`);
    const revokeObjectURLSpy = vi.fn();

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLSpy,
    });
    Object.defineProperty(globalThis, 'WebSocket', {
      configurable: true,
      writable: true,
      value: MockWebSocket,
    });

    let httpFrameFetches = 0;
    const httpInputs: Array<Record<string, unknown>> = [];

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = (init?.method || 'GET').toUpperCase();
        const bodyStr = typeof init?.body === 'string' ? init.body : '';

        if (url.endsWith('/remote-assist') && method === 'POST') {
          return okJson(
            {
              id: 'sess-ws-51',
              session_id: 'sess-ws-51',
              device_id: SAMPLE_DEVICE.id,
              status: 'ACTIVE',
              mode: 'VIEW_AND_CONTROL',
              control_capable: true,
              expires_at: new Date(Date.now() + 900_000).toISOString(),
            },
            201,
          );
        }

        if (url.endsWith('/remote-assist/sess-ws-51/ws-ticket') && method === 'POST') {
          return okJson(
            {
              ticket: 'tkt-ephemeral-51',
              session_id: 'sess-ws-51',
              ws_path: '/api/v1/ws/remote-assist/operator/sess-ws-51?ticket=tkt-ephemeral-51',
              expires_in_seconds: 30,
            },
            201,
          );
        }

        if (url.includes('/remote-assist/sess-ws-51/frame') && method === 'GET') {
          httpFrameFetches += 1;
          const fallbackJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x99])], {
            type: 'image/jpeg',
          });
          return new Response(fallbackJpeg, {
            status: 200,
            headers: {
              'Content-Type': 'image/jpeg',
              ETag: `"https-${httpFrameFetches}"`,
              'X-Frame-Seq': String(10 + httpFrameFetches),
              'X-Frame-Width': '854',
              'X-Frame-Height': '480',
              'X-Session-Status': 'ACTIVE',
            },
          });
        }

        if (url.endsWith('/remote-assist/sess-ws-51/input') && method === 'POST') {
          httpInputs.push(JSON.parse(bodyStr) as Record<string, unknown>);
          return okJson({ queued: true, seq: httpInputs.length }, 202);
        }

        if (url.endsWith('/remote-assist/sess-ws-51/stop') && method === 'POST') {
          return okJson({ stopped: true });
        }

        return okJson({});
      });

      const { unmount } = render(
        <RemoteAssistModal
          device={SAMPLE_DEVICE}
          scope="partner"
          onClose={vi.fn()}
          framePollIntervalMs={40}
        />,
      );

      // 1. Aguarda conexão WebSocket aberta com ticket efêmero
      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(1);
      });
      const ws = MockWebSocket.instances[0];
      expect(ws.url).toContain(
        '/api/v1/ws/remote-assist/operator/sess-ws-51?ticket=tkt-ephemeral-51',
      );
      expect(ws.binaryType).toBe('blob');

      act(() => {
        ws.emitOpen();
      });

      // Badge exibe Tempo Real (WS) e polling HTTP está pausado (0 chamadas /frame)
      expect(await screen.findByTestId('remote-assist-transport-badge')).toHaveTextContent(
        'Tempo Real (WS)',
      );
      expect(httpFrameFetches).toBe(0);

      // 2. Recebe 2 frames JPEG binários via WS e revoga o anterior
      act(() => {
        ws.emitMessage(
          JSON.stringify({
            type: 'STATUS',
            status: 'ACTIVE',
            control_capable: true,
            mode: 'VIEW_AND_CONTROL',
            frame_width: 854,
            frame_height: 480,
          }),
        );
        ws.emitMessage(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' }));
      });
      expect(await screen.findByTestId('remote-assist-live-frame')).toHaveAttribute(
        'src',
        'blob:ws-frame-1',
      );
      expect(screen.getByTestId('remote-assist-res')).toHaveTextContent('854x480');

      act(() => {
        ws.emitMessage(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 2])], { type: 'image/jpeg' }));
      });
      expect(screen.getByTestId('remote-assist-live-frame')).toHaveAttribute(
        'src',
        'blob:ws-frame-2',
      );
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:ws-frame-1');

      // 3. Envia INPUT pelo WebSocket (sem chamar HTTP /input)
      await user.click(screen.getByTestId('ra-key-DPAD_CENTER'));
      expect(ws.sentMessages).toContain(
        JSON.stringify({ type: 'INPUT', payload: { type: 'KEY', key: 'DPAD_CENTER' } }),
      );
      expect(httpInputs).toHaveLength(0);

      // 4. Simula queda abrupta do WebSocket -> fallback automático e transparente para HTTPS
      act(() => {
        ws.emitDrop();
      });

      expect(await screen.findByTestId('remote-assist-transport-badge')).toHaveTextContent('HTTPS');
      await waitFor(() => {
        expect(httpFrameFetches).toBeGreaterThanOrEqual(1);
      });

      // Comandos subsequentes voltam a usar POST .../input normalmente
      await user.click(screen.getByTestId('ra-key-BACK'));
      await waitFor(() => {
        expect(httpInputs).toContainEqual({ type: 'KEY', key: 'BACK' });
      });

      unmount();
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      });
      Object.defineProperty(globalThis, 'WebSocket', {
        configurable: true,
        writable: true,
        value: origWebSocket,
      });
    }
  });

  it('Downloader Short Code: exibe código gigante + copiar WhatsApp nos modais Partner e permite editar/salvar no MasterMonetizationAiPage', async () => {
    const user = userEvent.setup({ delay: null });
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    const masterInstallPatches: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.includes('/api/v1/partner/install-kit') && method === 'GET') {
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template:
            'Ola! Para instalar sua TV em 2 minutos:\n1. Abra o app Downloader na TV Box\n2. Digite o codigo 738492 (ou o endereco nossacidade.site/tv) e aperte Go\n3. Instale e abra o NewLauncher TV\n4. Digite seu codigo de ativacao: [CODIGO_DO_CLIENTE]',
        });
      }

      if (url.includes('/api/v1/master/install-kit') && method === 'GET') {
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template: 'template',
        });
      }

      if (url.includes('/api/v1/master/install-kit') && method === 'PATCH') {
        const parsed = JSON.parse(bodyStr || '{}') as { downloader_short_code: string | null };
        masterInstallPatches.push(parsed);
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: parsed.downloader_short_code,
          downloader_short_code_source: parsed.downloader_short_code ? 'DATABASE' : 'NONE',
          whatsapp_template: 'template atualizado',
        });
      }

      if (url.includes('/api/v1/master/monetization/settings')) {
        return okJson({
          master_pix_key: 'financeiro@empresa.com',
          master_pix_key_type: 'EMAIL',
          master_pix_merchant_name: 'EMPRESA TV',
          master_pix_merchant_city: 'SAO PAULO',
          ai_provider: 'openai',
          ai_model: 'gpt-6-luna',
          ai_api_key_configured: true,
          downloader_short_code: '738492',
        });
      }

      return okJson([]);
    });

    // 1. EnrollmentActivationModal exibe código gigante 738492 + botão Copiar instruções pro WhatsApp
    const enrollRender = render(
      <EnrollmentActivationModal
        open
        onClose={vi.fn()}
        customerName="João Silva"
        tokenInfo={{
          enrollment_token: 'nl_enr_tok_510',
          short_code: '654321',
          download_apk_url: 'https://nossacidade.site/tv',
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }}
      />,
    );
    expect(await screen.findByTestId('enrollment-downloader-code')).toHaveTextContent('738492');
    await user.click(screen.getByTestId('enrollment-copy-whatsapp-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('738492'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('654321'));
    expect(EMOJI_REGEX.test(enrollRender.container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(enrollRender.container.textContent || '')).toBe(
      false,
    );
    enrollRender.unmount();

    // 2. CustomerQuickLinkModal também exibe código 738492 + botão Copiar instruções pro WhatsApp
    const quickRender = render(
      <CustomerQuickLinkModal
        open
        onClose={vi.fn()}
        customerId="cust-joao"
        customerName="João Silva"
        customerPhone="11988887766"
        quickInstallCode="654321"
        quickInstallUrl="https://nossacidade.site/654321"
      />,
    );
    expect(await screen.findByTestId('enrollment-downloader-code')).toHaveTextContent('738492');
    expect(screen.getByTestId('enrollment-copy-whatsapp-btn')).toBeInTheDocument();
    expect(screen.getByTestId('customer-quick-link-whatsapp-btn')).toHaveAttribute(
      'href',
      expect.stringContaining('738492'),
    );
    quickRender.unmount();

    // 3. MasterMonetizationAiPage: card Downloader com validação 4-10 dígitos, preview ao vivo e PATCH
    const masterRender = render(<MasterMonetizationAiPage />);
    await user.click(await screen.findByRole('tab', { name: /App PIX & Downloader/i }));
    const card = await screen.findByTestId('master-downloader-code-card');
    expect(card).toHaveTextContent(/Código Numérico do Downloader \(Instalação Rápida v5\.1\.0\)/i);

    const input = await within(card).findByTestId('master-downloader-code-input');
    await waitFor(() => {
      expect(input).toHaveValue('738492');
    });

    // Valida formato inválido sem enviar PATCH
    await user.clear(input);
    await user.type(input, '12');
    await user.click(within(card).getByTestId('master-downloader-code-save-btn'));
    expect(within(card).getByRole('alert')).toHaveTextContent(/4 e 10 números/i);
    expect(masterInstallPatches).toHaveLength(0);

    // Atualiza código válido e confere preview ao vivo + PATCH
    await user.clear(input);
    await user.type(input, '849201');
    expect(within(card).getByTestId('master-downloader-whatsapp-preview')).toHaveTextContent(
      '849201',
    );
    await user.click(within(card).getByTestId('master-downloader-code-save-btn'));

    await waitFor(() => {
      expect(masterInstallPatches).toContainEqual({ downloader_short_code: '849201' });
    });
    expect(EMOJI_REGEX.test(masterRender.container.textContent || '')).toBe(false);
    masterRender.unmount();
  }, 25_000);

  it('guardião v5.1.0: zero emojis, zero jargão proibido nos novos componentes Partner, CSS limpo e bump v5.1.0 completo', () => {
    const cssPath = path.resolve(__dirname, '../styles/global.css');
    const filesToCheck = [
      path.resolve(__dirname, '../components/OneClickFixModal.tsx'),
      path.resolve(__dirname, '../components/HelpRequestsBanner.tsx'),
      path.resolve(__dirname, '../components/DeviceGalleryCard.tsx'),
      path.resolve(__dirname, '../components/RemoteAssistModal.tsx'),
      path.resolve(__dirname, '../components/EnrollmentActivationModal.tsx'),
      path.resolve(__dirname, '../components/CustomerQuickLinkModal.tsx'),
    ];

    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).not.toMatch(/transition\s*:\s*all/i);
    expect(css).not.toMatch(/\b100vh\b|\b90vh\b/i);
    expect(css).not.toMatch(/scale\(0\)/i);

    for (const filePath of filesToCheck) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(src, `${path.basename(filePath)} não pode usar alert/confirm/prompt`).not.toMatch(
        /window\.(alert|confirm|prompt)\s*\(/,
      );
      expect(EMOJI_REGEX.test(src), `Emoji encontrado em ${path.basename(filePath)}`).toBe(false);
    }

    // Novos componentes Partner sem jargão técnico proibido
    for (const partnerComp of [
      path.resolve(__dirname, '../components/OneClickFixModal.tsx'),
      path.resolve(__dirname, '../components/HelpRequestsBanner.tsx'),
    ]) {
      const src = fs.readFileSync(partnerComp, 'utf8');
      expect(
        FORBIDDEN_PARTNER_JARGON_REGEX.test(src),
        `Jargão técnico encontrado em ${path.basename(partnerComp)}`,
      ).toBe(false);
    }

    // Bump v5.1.0 completo em index.html e Landing
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
    expect(indexHtml).toContain('NewLauncher v5.1.0');
    expect(indexHtml).toContain('"softwareVersion": "5.1.0"');
    expect(indexHtml).not.toContain('5.0.0');
  });
});
