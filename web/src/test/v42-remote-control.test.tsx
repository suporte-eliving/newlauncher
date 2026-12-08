import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { normalizeDevice } from '../api/client';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import { REMOTE_COMMANDS_16, REMOTE_COMMANDS_19 } from '../types/api';

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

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

describe('v4.2 — Controle Total à Distância (Purge Apps, Instalar APK, Enviar Usuário/Senha e Vincular Cliente)', () => {
  it('exporta REMOTE_COMMANDS_19 com os 3 novos comandos mantendo REMOTE_COMMANDS_16 retrocompatível e normaliza DeviceItem', () => {
    expect(REMOTE_COMMANDS_16).toHaveLength(16);
    expect(REMOTE_COMMANDS_19).toHaveLength(19);
    expect(REMOTE_COMMANDS_19.map((c) => c.type)).toEqual([
      ...REMOTE_COMMANDS_16.map((c) => c.type),
      'UNINSTALL_ALL_THIRD_PARTY_APPS',
      'INSTALL_APK_REMOTE',
      'DELIVER_APP_CREDENTIALS',
    ]);

    const normalized = normalizeDevice({
      id: 'dev-smx68',
      tenant_id: 'tenant-1',
      alias: 'Smx68',
      model: 'MXQ Pro 4K',
      online_status: 'ONLINE',
      vpn_status: 'OFF',
      device_owner_active: 1,
      customer_tv_username: 'fabio123',
    });
    expect(normalized.device_owner_active).toBe(true);
    expect(normalized.customer_tv_username).toBe('fabio123');
  });

  it('vincula TV Box Smx68 ao cliente Fabio em 1 clique e executa Excluir Todos os Apps com Manter YouTube e atualização da lista de comandos', async () => {
    const user = userEvent.setup({ delay: null });

    let smxDevice = {
      id: 'dev-smx68',
      tenant_id: 'tenant-1',
      customer_id: null as string | null,
      customer_name: null as string | null,
      alias: 'Smx68',
      model: 'MXQ Pro 4K',
      online_status: 'ONLINE',
      vpn_status: 'OFF',
      direct_ok: true,
      device_owner_active: true,
    };

    const commandsHistory: Array<Record<string, unknown>> = [];

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/devices/dev-smx68/purge-apps': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as {
          keep_youtube?: boolean;
          reason?: string;
        };
        const created = {
          id: `cmd-purge-${commandsHistory.length + 1}`,
          device_id: 'dev-smx68',
          command_type: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
          nonce: `nonce-purge-${commandsHistory.length + 1}`,
          status: 'PENDING',
          payload: body,
          created_at: new Date().toISOString(),
        };
        commandsHistory.unshift(created);
        return jsonResponse(created, 201);
      },
      '/api/v1/partner/devices/dev-smx68/commands': () => jsonResponse([...commandsHistory]),
      '/api/v1/partner/devices/dev-smx68': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as { customer_id?: string | null };
          smxDevice = {
            ...smxDevice,
            customer_id: body.customer_id ?? null,
            customer_name: body.customer_id === 'cust-fabio' ? 'Fabio' : null,
          };
          return jsonResponse(smxDevice);
        }
        return jsonResponse(smxDevice);
      },
      '/api/v1/partner/devices': () => jsonResponse([smxDevice]),
      '/api/v1/partner/customers': [
        {
          id: 'cust-fabio',
          tenant_id: 'tenant-1',
          name: 'Fabio',
          phone: '(11) 99999-1234',
          status: 'ACTIVE',
          tv_username: 'fabio_tv',
          tv_password: 'segredo_fabio',
        },
      ],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [],
    });

    const { container } = render(<PartnerDevicesPage />);

    // Card Smx68 aparece com badge de Modo Automático Total e bloco Controle Total à Distância
    expect(await screen.findByRole('heading', { name: 'Smx68' })).toBeInTheDocument();
    expect(screen.getByText(/Modo Automático Total \(Sem Clique na TV\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Sem cliente vinculado/i).length).toBeGreaterThanOrEqual(1);

    // 1. Expande "Mais opções" e vincula Fabio em 1 clique direto no card
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-smx68'));
    const cardSelect = screen.getByLabelText(/Cliente vinculado para Smx68/i);
    expect(cardSelect).toHaveValue('');
    await user.selectOptions(cardSelect, 'cust-fabio');
    await user.click(screen.getByTestId('device-card-link-customer-btn-dev-smx68'));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-smx68') && init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse(String(patchCall?.[1]?.body || '{}'))).toEqual({
        customer_id: 'cust-fabio',
      });
    });

    expect(
      await screen.findByText(/vinculada ao cliente "Fabio" com sucesso/i),
    ).toBeInTheDocument();

    // 2. Clicar em Excluir Todos os Apps direto no card -> abre modal já no painel de confirmação
    await user.click(screen.getByTestId('device-card-purge-btn-dev-smx68'));

    const purgeForm = await screen.findByTestId('remote-purge-form');
    expect(purgeForm).toHaveTextContent(/NewLauncher e Wi-Fi continuam intactos/i);

    const keepYoutubeCheckbox = within(purgeForm).getByLabelText(/Manter YouTube instalado/i);
    expect(keepYoutubeCheckbox).toBeChecked();

    await user.click(screen.getByTestId('remote-purge-confirm-btn'));

    await waitFor(() => {
      const purgeCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-smx68/purge-apps') &&
          init?.method === 'POST',
      );
      expect(purgeCall).toBeDefined();
      expect(JSON.parse(String(purgeCall?.[1]?.body || '{}'))).toEqual({
        keep_youtube: true,
      });
    });

    // Feedback claro + lista de comandos recentes atualizada
    expect(await screen.findByTestId('remote-control-success')).toHaveTextContent(
      /Excluir Todos os Apps/i,
    );
    expect(await screen.findByTestId('device-recent-commands-section')).toHaveTextContent(
      /UNINSTALL_ALL_THIRD_PARTY_APPS/i,
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 20_000);

  it('executa Instalar Novo App / APK nos 3 modos (APK do painel, URL direta e 1 clique Atualizar NewLauncher TV v4.2+)', async () => {
    const user = userEvent.setup({ delay: null });

    const commandsHistory: Array<Record<string, unknown>> = [];

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/devices/dev-tx3/install-apk': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        const created = {
          id: `cmd-inst-${commandsHistory.length + 1}`,
          device_id: 'dev-tx3',
          command_type: 'INSTALL_APK_REMOTE',
          nonce: `nonce-inst-${commandsHistory.length + 1}`,
          status: 'PENDING',
          payload: body,
          created_at: new Date().toISOString(),
        };
        commandsHistory.unshift(created);
        return jsonResponse(created, 201);
      },
      '/api/v1/partner/devices/dev-tx3/commands': () => jsonResponse([...commandsHistory]),
      '/api/v1/partner/devices': [
        {
          id: 'dev-tx3',
          tenant_id: 'tenant-1',
          alias: 'TX3 Sala',
          model: 'TX3 Mini',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          device_owner_active: false,
        },
      ],
      '/api/v1/partner/customers': [],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [
        {
          id: 'app-unitv',
          name: 'UniTV VIP',
          package_name: 'com.unitv.vip',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: true,
          status: 'ACTIVE',
          versions: [
            {
              id: 'ver-420',
              application_id: 'app-unitv',
              version_code: 420,
              version_name: '4.2.0',
              channel: 'PRODUCTION',
              rollout_percent: 100,
              status: 'ACTIVE',
            },
          ],
        },
      ],
    });

    const { container } = render(<PartnerDevicesPage />);

    expect(await screen.findByRole('heading', { name: 'TX3 Sala' })).toBeInTheDocument();
    expect(screen.getByText(/Modo Padrão \(confirmação na tela\)/i)).toBeInTheDocument();

    // Expande "Mais opções" e abre direto na aba de Instalar Novo App / APK
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-tx3'));
    await user.click(screen.getByTestId('device-card-install-btn-dev-tx3'));
    const installForm = await screen.findByTestId('remote-install-form');

    // Modo A: APK já cadastrado no painel (UniTV VIP selecionado por padrão)
    expect(within(installForm).getByLabelText(/Definir como App Principal/i)).toBeChecked();
    expect(within(installForm).getByLabelText(/Abrir automaticamente após instalar/i)).toBeChecked();

    await user.click(screen.getByTestId('remote-install-submit-btn'));

    await waitFor(() => {
      const installCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-tx3/install-apk') &&
          init?.method === 'POST',
      );
      expect(installCall).toBeDefined();
      expect(JSON.parse(String(installCall?.[1]?.body || '{}'))).toEqual(
        expect.objectContaining({
          application_id: 'app-unitv',
          package_name: 'com.unitv.vip',
          app_name: 'UniTV VIP',
          set_as_primary: true,
          auto_open: true,
        }),
      );
    });

    // Modo B: Colar link direto do APK
    await user.click(screen.getByTestId('remote-action-install-btn'));
    const installForm2 = await screen.findByTestId('remote-install-form');
    await user.click(within(installForm2).getByRole('tab', { name: /Colar link direto do APK/i }));
    await user.type(
      within(installForm2).getByLabelText(/Link direto do arquivo APK/i),
      'https://cdn.minhatv.com/player-v5.apk',
    );
    await user.type(within(installForm2).getByLabelText(/Nome do app/i), 'Player V5');
    await user.click(within(installForm2).getByLabelText(/Abrir automaticamente após instalar/i));
    await user.click(screen.getByTestId('remote-install-submit-btn'));

    await waitFor(() => {
      const urlCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-tx3/install-apk') &&
          init?.method === 'POST' &&
          String(init.body).includes('https://cdn.minhatv.com/player-v5.apk'),
      );
      expect(urlCall).toBeDefined();
      expect(JSON.parse(String(urlCall?.[1]?.body || '{}'))).toEqual(
        expect.objectContaining({
          apk_url: 'https://cdn.minhatv.com/player-v5.apk',
          app_name: 'Player V5',
          set_as_primary: true,
          auto_open: false,
        }),
      );
    });

    // Modo C: Botão 1 clique Atualizar NewLauncher TV (v4.2+)
    await user.click(screen.getByTestId('remote-action-install-btn'));
    await user.click(await screen.findByTestId('remote-update-launcher-btn'));

    await waitFor(() => {
      const selfCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-tx3/install-apk') &&
          init?.method === 'POST' &&
          String(init.body).includes('"update_launcher_self":true'),
      );
      expect(selfCall).toBeDefined();
      expect(JSON.parse(String(selfCall?.[1]?.body || '{}'))).toEqual({
        update_launcher_self: true,
        auto_open: true,
      });
    });

    expect(await screen.findByTestId('device-recent-commands-section')).toHaveTextContent(
      /INSTALL_APK_REMOTE/i,
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 20_000);

  it('pré-preenche Usuário e Senha do cliente, alterna olhinho, envia credenciais para a TV e permite abrir Controle da TV também em PartnerCustomersPage', async () => {
    const user = userEvent.setup({ delay: null });

    const commandsHistory: Array<Record<string, unknown>> = [];

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/devices/dev-fabio/send-credentials': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        const created = {
          id: 'cmd-cred-1',
          device_id: 'dev-fabio',
          command_type: 'DELIVER_APP_CREDENTIALS',
          nonce: 'nonce-cred-1',
          status: 'PENDING',
          payload: body,
          created_at: new Date().toISOString(),
        };
        commandsHistory.unshift(created);
        return jsonResponse(created, 201);
      },
      '/api/v1/partner/devices/dev-fabio/commands': () => jsonResponse([...commandsHistory]),
      '/api/v1/partner/devices/dev-fabio': {
        id: 'dev-fabio',
        tenant_id: 'tenant-1',
        customer_id: 'cust-fabio',
        customer_name: 'Fabio',
        customer_tv_username: 'fabio_tv',
        alias: 'Smx68',
        model: 'MXQ Pro 4K',
        tv_app_package: 'com.unitv.vip',
        online_status: 'ONLINE',
        vpn_status: 'OFF',
        device_owner_active: true,
      },
      '/api/v1/partner/devices': [
        {
          id: 'dev-fabio',
          tenant_id: 'tenant-1',
          customer_id: 'cust-fabio',
          customer_name: 'Fabio',
          customer_tv_username: 'fabio_tv',
          alias: 'Smx68',
          model: 'MXQ Pro 4K',
          tv_app_package: 'com.unitv.vip',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          device_owner_active: true,
        },
      ],
      '/api/v1/partner/customers': [
        {
          id: 'cust-fabio',
          tenant_id: 'tenant-1',
          name: 'Fabio',
          phone: '(11) 99999-1234',
          status: 'ACTIVE',
          billing_due_day: 10,
          monthly_price_brl: 35,
          show_due_date_on_tv: true,
          due_status: 'OK',
          tv_username: 'fabio_tv',
          tv_password: 'senha_original',
          devices: [
            {
              id: 'dev-fabio',
              alias: 'Smx68',
              model: 'MXQ Pro 4K',
              online_status: 'ONLINE',
              launcher_locked: false,
            },
          ],
        },
      ],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [
        {
          id: 'app-unitv',
          name: 'UniTV VIP',
          package_name: 'com.unitv.vip',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: true,
          status: 'ACTIVE',
        },
      ],
      '/api/v1/partner/plan': null,
      '/api/v1/partner/quotas': null,
    });

    // Parte A: fluxo completo dentro de PartnerDevicesPage
    const { container, unmount } = render(<PartnerDevicesPage />);

    expect(await screen.findByRole('heading', { name: 'Smx68' })).toBeInTheDocument();
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-fabio'));
    await user.click(screen.getByTestId('device-card-creds-btn-dev-fabio'));

    const credForm = await screen.findByTestId('remote-credentials-form');
    const userInput = within(credForm).getByLabelText(/^Usuário$/i);
    const passInput = within(credForm).getByLabelText(/^Senha$/i);
    const appNameInput = within(credForm).getByLabelText(/Nome do app/i);
    const saveCheckbox = within(credForm).getByLabelText(
      /Salvar no cadastro do cliente e enviar na tela da TV/i,
    );

    // Pré-preenchido a partir do cliente Fabio e do app da TV Box
    expect(userInput).toHaveValue('fabio_tv');
    expect(passInput).toHaveValue('senha_original');
    expect(appNameInput).toHaveValue('UniTV VIP');
    expect(saveCheckbox).toBeChecked();
    expect(passInput).toHaveAttribute('type', 'password');

    // Valida associação acessível label[for] -> input[id]
    for (const input of [userInput, passInput, appNameInput, saveCheckbox]) {
      const id = input.getAttribute('id');
      expect(id).toBeTruthy();
      expect(credForm.querySelector(`label[for="${id}"]`)).not.toBeNull();
    }

    // Olhinho alterna visibilidade da senha
    await user.click(screen.getByTestId('remote-cred-toggle-password'));
    expect(passInput).toHaveAttribute('type', 'text');

    // Revendedor atualiza a senha e envia para a TV Box
    await user.clear(passInput);
    await user.type(passInput, 'nova_senha_2026');
    await user.click(screen.getByTestId('remote-cred-submit-btn'));

    await waitFor(() => {
      const credCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-fabio/send-credentials') &&
          init?.method === 'POST',
      );
      expect(credCall).toBeDefined();
      expect(JSON.parse(String(credCall?.[1]?.body || '{}'))).toEqual(
        expect.objectContaining({
          username: 'fabio_tv',
          password: 'nova_senha_2026',
          app_name: 'UniTV VIP',
          package_name: 'com.unitv.vip',
          auto_open_app: true,
          customer_id: 'cust-fabio',
        }),
      );
    });

    expect(await screen.findByTestId('remote-control-success')).toHaveTextContent(/fabio_tv/i);
    expect(await screen.findByTestId('device-recent-commands-section')).toHaveTextContent(
      /DELIVER_APP_CREDENTIALS/i,
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    unmount();

    // Parte B: acesso imediato a partir de PartnerCustomersPage ("Controle da TV")
    const custRender = render(<PartnerCustomersPage />);
    expect(await screen.findByText('Fabio')).toBeInTheDocument();

    await user.click(screen.getByTestId('customer-more-actions-cust-fabio'));
    await user.click(screen.getByTestId('customer-remote-control-btn-cust-fabio'));
    const remotePanel = await screen.findByTestId('remote-total-control-panel');
    expect(remotePanel).toHaveTextContent(/Controle Total à Distância \(Sem Mexer na TV\)/i);
    expect(await within(remotePanel).findByText(/Modo Automático Total \(Sem Clique na TV\)/i)).toBeInTheDocument();
    expect(EMOJI_REGEX.test(custRender.container.textContent || '')).toBe(false);
  }, 20_000);
});
