import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { apiClient } from '../api/client';
import { DeviceRemoteControlPanel } from '../components/DeviceRemoteControlPanel';
import { QuickApkUploadModal } from '../components/QuickApkUploadModal';
import { PartnerAppsPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import {
  REMOTE_COMMANDS_16,
  REMOTE_COMMANDS_19,
  REMOTE_COMMANDS_20,
  type ApplicationItem,
  type CustomerItem,
  type DeviceItem,
} from '../types/api';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetchRoutes(handlers: Record<string, RouteMockHandler>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const matchedKey = Object.keys(handlers).find((k) => url.includes(k));
    if (matchedKey) {
      const handler = handlers[matchedKey];
      if (typeof handler === 'function') {
        return handler(url, init);
      }
      return jsonResponse(handler);
    }
    return jsonResponse([]);
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('v4.3.1 — Modo Turbo VPN Seletiva (1 Clique) & Catálogo REMOTE_COMMANDS_20', () => {
  it('mantém REMOTE_COMMANDS_16 (16) e REMOTE_COMMANDS_19 (19) intactos e exporta REMOTE_COMMANDS_20 (20) com ENABLE_TV_VPN', () => {
    expect(REMOTE_COMMANDS_16).toHaveLength(16);
    expect(REMOTE_COMMANDS_19).toHaveLength(19);
    expect(REMOTE_COMMANDS_20).toHaveLength(20);

    expect(REMOTE_COMMANDS_20.slice(0, 19).map((c) => c.type)).toEqual(
      REMOTE_COMMANDS_19.map((c) => c.type),
    );

    const vpnCmd = REMOTE_COMMANDS_20.find((c) => c.type === 'ENABLE_TV_VPN');
    expect(vpnCmd).toBeDefined();
    expect(vpnCmd).toEqual({
      type: 'ENABLE_TV_VPN',
      label: 'Ativar VPN na TV (Modo Turbo)',
      description:
        'Liga a VPN seletiva apenas para o App de TV (evita travamentos na Claro, Vivo e Oi; YouTube e Netflix ficam fora).',
      highlight: 'vpn',
    });
  });

  it('inicia QuickApkUploadModal com Smart VPN marcada por padrão (true), texto leigo claro e permite envio sem URL obrigatória', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/applications/quick-upload': {
        application: {
          id: 'app-tv-431',
          name: 'UniTV Turbo',
          package_name: 'com.unitv.turbo',
          default_vpn_eligible: true,
        },
        version: {
          id: 'ver-431',
          version_code: 431,
          version_name: '4.3.1',
          file_sha256: 'sha431',
        },
      },
    });

    const { container } = render(
      <QuickApkUploadModal open scope="partner" onClose={onClose} onSuccess={onSuccess} />,
    );

    const vpnCheckbox = screen.getByLabelText(
      /Liberar Modo Turbo \(VPN Seletiva\) para este App de TV/i,
    );
    expect(vpnCheckbox).toBeChecked();
    expect(container.textContent || '').toContain(
      'Recomendado: evita travamentos causados por operadoras (Claro, Vivo, Oi) somente no App de TV. YouTube, Netflix e sistema nunca entram na VPN.',
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Envia APK sem preencher URL opcional -> envia vpn_eligible=true
    const fileInput = screen.getByLabelText(/Selecionar arquivo APK direto/i);
    const apk = new File(['PK\x03\x04'], 'unitv_turbo_4.3.1.apk', {
      type: 'application/vnd.android.package-archive',
    });
    fireEvent.change(fileInput, { target: { files: [apk] } });

    await user.click(screen.getByRole('button', { name: /Enviar APK em 1 Clique/i }));

    await waitFor(() => {
      const uploadCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/applications/quick-upload') &&
          init?.method === 'POST',
      );
      expect(uploadCall).toBeDefined();
      const formData = uploadCall?.[1]?.body;
      expect(formData).toBeInstanceOf(FormData);
      if (formData instanceof FormData) {
        expect(formData.get('vpn_eligible')).toBe('true');
        expect(formData.get('diagnostic_endpoints')).toBeNull();
      }
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('renderiza bloco Modo Turbo VPN em DeviceRemoteControlPanel e aciona ENABLE_TV_VPN e DISCONNECT_VPN em 1 clique com feedback claro', async () => {
    const user = userEvent.setup({ delay: null });

    const baseDevice: DeviceItem = {
      id: 'dev-tv-431',
      tenant_id: 'tenant-1',
      alias: 'TV Sala Maria',
      model: 'MXQ Pro 4K',
      tv_app_package: 'com.global.unitviptv',
      online_status: 'ONLINE',
      vpn_status: 'OFF',
      direct_ok: true,
      device_owner_active: true,
    };

    const customers: CustomerItem[] = [
      {
        id: 'cust-1',
        tenant_id: 'tenant-1',
        name: 'Maria Silva',
        status: 'ACTIVE',
      },
    ];

    const apps: ApplicationItem[] = [];
    const onCommandSent = vi.fn();
    const onDeviceUpdated = vi.fn();

    const sendCmdSpy = vi
      .spyOn(apiClient, 'sendPartnerDeviceCommand')
      .mockImplementation(async (_deviceId: string, commandType: string) => ({
        id: `cmd-${commandType}`,
        nonce: `nonce-${commandType}`,
        status: 'PENDING',
        command_type: commandType,
      }));

    const { container, rerender } = render(
      <DeviceRemoteControlPanel
        device={baseDevice}
        customers={customers}
        apps={apps}
        onCommandSent={onCommandSent}
        onDeviceUpdated={onDeviceUpdated}
      />,
    );

    const vpnBox = screen.getByTestId('remote-smart-vpn-box');
    expect(vpnBox).toHaveTextContent(/Modo Turbo VPN \(Somente App de TV\)/i);
    expect(vpnBox).toHaveTextContent(/Conexão Direta \(VPN Desligada\)/i);
    expect(vpnBox).toHaveTextContent(
      /Roteia apenas o App de TV para destravar bloqueios da Claro, Vivo ou Oi\. YouTube e Netflix continuam 100% diretos\./i,
    );

    // 1 clique: Ativar VPN na TV (App de TV)
    await user.click(screen.getByTestId('remote-enable-vpn-btn'));

    await waitFor(() => {
      expect(sendCmdSpy).toHaveBeenCalledWith('dev-tv-431', 'ENABLE_TV_VPN', {
        package_name: 'com.global.unitviptv',
        trigger_source: 'PARTNER_PANEL_1CLICK',
      });
    });

    expect(await screen.findByTestId('remote-control-success')).toHaveTextContent(
      /Modo Turbo \(VPN Seletiva\) enviado para a TV Box/i,
    );
    expect(onCommandSent).toHaveBeenCalledWith(
      expect.objectContaining({ commandType: 'ENABLE_TV_VPN' }),
    );
    expect(onDeviceUpdated).toHaveBeenCalledTimes(1);

    // Quando device.vpn_status === 'ACTIVE', mostra badge success "VPN Ativa (Modo Turbo)"
    rerender(
      <DeviceRemoteControlPanel
        device={{ ...baseDevice, vpn_status: 'ACTIVE' }}
        customers={customers}
        apps={apps}
        onCommandSent={onCommandSent}
        onDeviceUpdated={onDeviceUpdated}
      />,
    );
    expect(screen.getByTestId('remote-smart-vpn-box')).toHaveTextContent(
      /VPN Ativa \(Modo Turbo\)/i,
    );

    // 1 clique: Desligar VPN
    await user.click(screen.getByTestId('remote-disable-vpn-btn'));

    await waitFor(() => {
      expect(sendCmdSpy).toHaveBeenCalledWith('dev-tv-431', 'DISCONNECT_VPN', {});
    });

    expect(await screen.findByTestId('remote-control-success')).toHaveTextContent(
      /Comando para desligar a VPN enviado para a TV Box/i,
    );
    expect(onCommandSent).toHaveBeenCalledWith(
      expect.objectContaining({ commandType: 'DISCONNECT_VPN' }),
    );
    expect(onDeviceUpdated).toHaveBeenCalledTimes(2);

    // Verifica rótulo atualizado do botão NewLauncher TV (v4.3.1)
    await user.click(screen.getByTestId('remote-action-install-btn'));
    expect(await screen.findByTestId('remote-update-launcher-btn')).toHaveTextContent(
      'Atualizar NewLauncher TV (v4.3.1)',
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 20_000);

  it('exibe 20 comandos remotos assinados em PartnerDevicesPage (com ENABLE_TV_VPN) e selo claro em PartnerAppsPage', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes({
      '/api/v1/partner/devices/dev-431/commands': [],
      '/api/v1/partner/devices': [
        {
          id: 'dev-431',
          tenant_id: 'tenant-1',
          alias: 'TV Box João',
          model: 'TX3 Mini',
          tv_app_package: 'com.global.unitviptv',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          direct_ok: true,
          device_owner_active: true,
        },
      ],
      '/api/v1/partner/customers': [],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [
        {
          id: 'app-1',
          name: 'UniTV Turbo',
          package_name: 'com.global.unitviptv',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: true,
          diagnostic_endpoints: [],
          status: 'ACTIVE',
          versions: [],
        },
        {
          id: 'app-2',
          name: 'App Direto',
          package_name: 'com.direto.tv',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: false,
          diagnostic_endpoints: [],
          status: 'ACTIVE',
          versions: [],
        },
      ],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/quotas': null,
    });

    const devicesRender = render(<PartnerDevicesPage />);
    expect(await screen.findByText(/20 comandos remotos assinados/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /20 Comandos & Detalhes/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Ativar VPN na TV (Modo Turbo)')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(devicesRender.container.textContent || '')).toBe(false);
    devicesRender.unmount();

    const appsRender = render(<PartnerAppsPage />);
    expect(await screen.findByText('Modo Turbo VPN: Liberado')).toBeInTheDocument();
    expect(screen.getByText('VPN Desativada')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(appsRender.container.textContent || '')).toBe(false);
  }, 20_000);
});
