import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '../api/client';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import {
  DEFAULT_TV_BACKGROUND_URL,
  DEFAULT_TV_HERO_BANNER_URL,
  DEFAULT_TV_PROMO_BANNER_URL,
  TvLauncherPreview16x9,
} from '../components/TvLauncherPreview16x9';
import { BandwidthSavingsPanel, getCleanHealthBadge, getContrastTextColor } from '../components/ui';
import { MasterDevicesPage } from '../pages/master/MasterDevicesPage';
import { MASTER_NAV_ITEMS } from '../pages/master/MasterLayout';
import { MasterResellersPage } from '../pages/master/MasterResellersPage';
import { PartnerAppsPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import { PartnerLicensesPage } from '../pages/partner/PartnerLicensesPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';
import { isProtectedVpnPackage, validatePackageForVpn } from '../security/protectedApps';
import { REMOTE_COMMANDS_16, type AuthUser } from '../types/api';

function mockFetchEnvelope(handlers: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const matchedKey = Object.keys(handlers).find((k) => url.includes(k));
    const data = matchedKey ? handlers[matchedKey] : [];
    return new Response(JSON.stringify({ success: true, data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('1. Isolamento de Rotas Master vs Partner, Plano Fixo e 18 Módulos Master', () => {
  it('redireciona usuário não autenticado para /login ao tentar acessar /master', async () => {
    render(
      <MemoryRouter initialEntries={['/master']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Acesso unificado Master & Revendedores/i)).toBeInTheDocument();
  });

  it('bloqueia revendedor (reseller_owner) de acessar /master, redireciona para /partner e exibe card do Plano Fixo 100 clientes', async () => {
    mockFetchEnvelope({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 18,
        remaining_slots: 82,
      },
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-revenda-1',
        brand_name: 'Revenda Alfa TV',
        credit_balance: 42,
        customers_total: 18,
        devices: { total: 10, online: 7, playing: 3, offline: 0, pending: 0, blocked: 0, vpn_active: 2 },
        licenses: { total: 10, active: 10, suspended: 0 },
        bandwidth: {
          measured_vpn_rx_bytes: 1024 * 1024 * 30,
          measured_vpn_tx_bytes: 1024 * 1024 * 20,
          estimated_saved_bytes: 1024 * 1024 * 900,
          is_estimate_saved: true,
          direct_sessions_count: 8,
          vpn_sessions_count: 2,
        },
        open_alerts: 1,
        plan_summary: {
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 100,
          active_clients_count: 18,
          remaining_slots: 82,
        },
      },
    });

    const resellerUser: AuthUser = {
      id: 'u-res-1',
      email: 'dono@revendaalfa.com.br',
      role: 'reseller_owner',
      tenant_id: 'tenant-revenda-1',
      brand_name: 'Revenda Alfa TV',
    };

    render(
      <MemoryRouter initialEntries={['/master/vpn-servers']}>
        <AuthProvider initialUser={resellerUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/NewLauncher Partner/i)).toBeInTheDocument();
    expect(screen.queryByText(/NewLauncher Master/i)).not.toBeInTheDocument();
    expect(await screen.findByText(/Seu Plano: 18 \/ 100 clientes ativos/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'PIX & Pagamentos' }).length).toBeGreaterThanOrEqual(1);
  });

  it('bloqueia Master (super_admin) de acessar /partner, redireciona para /master e exibe os 18 módulos com KPIs aninhados reais', async () => {
    mockFetchEnvelope({
      '/api/v1/master/overview': {
        devices: {
          total: 120,
          online: 80,
          playing: 35,
          offline: 20,
          pending: 15,
          blocked: 5,
          direct_active: 105,
          vpn_active: 15,
        },
        bandwidth: {
          measured_vpn_rx_bytes: 500_000_000,
          measured_vpn_tx_bytes: 120_000_000,
          measured_vpn_total_bytes: 620_000_000,
          estimated_saved_bytes: 9_800_000_000,
          is_estimate_saved: true,
          direct_sessions_count: 105,
          vpn_sessions_count: 15,
        },
        vpn_capacity: {
          total_servers: 2,
          healthy_servers: 2,
          nominal_capacity_devices: 300,
          active_vpn_devices: 15,
          available_capacity_devices: 285,
        },
        business: {
          total_resellers: 6,
          active_resellers: 5,
          total_licenses: 115,
          active_licenses: 110,
          purchased_credits: 300,
          estimated_revenue_cents: 450000,
        },
        operations: {
          pending_updates: 3,
          failed_installations: 1,
          open_alerts: 2,
          critical_alerts: 0,
        },
      },
      '/api/v1/master/metrics/bandwidth': {
        is_estimate_saved: true,
        note: 'measured_vpn_rx_bytes e measured_vpn_tx_bytes são medidos; estimated_saved_bytes é estimativa.',
        by_server: [],
        by_reseller: [],
      },
    });

    const masterUser: AuthUser = {
      id: 'u-master-1',
      email: 'master@newlauncher.com.br',
      role: 'super_admin',
      tenant_id: null,
      mfa_enabled: true,
    };

    render(
      <MemoryRouter initialEntries={['/partner/devices']}>
        <AuthProvider initialUser={masterUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();
    expect(MASTER_NAV_ITEMS).toHaveLength(19);
    expect(await screen.findByText('120')).toBeInTheDocument();
    expect(screen.getByText('285')).toBeInTheDocument();
  });

  it('pré-preenche Teste Grátis 2h (5 clientes · R$ 0) e alterna em 1 clique para Plano Fixo R$ 100 pagamento único ao abrir Novo Revendedor no Master', async () => {
    const user = userEvent.setup();
    mockFetchEnvelope({ '/api/v1/master/resellers': [] });

    render(<MasterResellersPage />);
    await user.click(await screen.findByRole('button', { name: /Novo Revendedor/i }));

    expect(screen.getByLabelText(/Modelo de cobrança/i)).toHaveValue('TRIAL');
    expect(screen.getByLabelText(/Nome do plano/i)).toHaveValue('Teste Grátis 2h (até 5 clientes)');
    expect(screen.getByLabelText(/Valor único do plano/i)).toHaveValue('0.00');
    expect(screen.getByLabelText(/Limite de clientes ativos/i)).toHaveValue(5);

    await user.click(
      screen.getByRole('button', { name: /Plano Fixo \(100 clientes · R\$ 100 único\)/i }),
    );
    expect(screen.getByLabelText(/Modelo de cobrança/i)).toHaveValue('FIXED_PLAN');
    expect(screen.getByLabelText(/Nome do plano/i)).toHaveValue('Plano Fixo 100 Clientes');
    expect(screen.getByLabelText(/Valor único do plano/i)).toHaveValue('100.00');
    expect(screen.getByLabelText(/Limite de clientes ativos/i)).toHaveValue(100);
  });
});

describe('2. Rotulagem obrigatória de Estimativa na economia de banda', () => {
  it('separa explicitamente Consumo Medido na VPN de Economia de Banda (Estimativa)', () => {
    render(
      <BandwidthSavingsPanel
        measuredBytes={1024 * 1024 * 250}
        estimatedSavedBytes={1024 * 1024 * 1024 * 12}
        directCount={90}
        vpnCount={10}
      />,
    );

    expect(screen.getByText('Consumo Medido na VPN')).toBeInTheDocument();
    expect(screen.getByText('Medido (Real)')).toBeInTheDocument();
    expect(screen.getByText('Economia de Banda (Estimativa)')).toBeInTheDocument();
    expect(screen.getByText('Estimativa')).toBeInTheDocument();
    expect(screen.getByText('Economia = Estimativa')).toBeInTheDocument();
  });
});

describe('3. Validação Frontend de Apps Protegidos e Regras de Licenciamento [B-06]', () => {
  it('bloqueia Netflix, YouTube, Prime Video, Globoplay, navegadores e prefixos de sistema Android', () => {
    const blocked = [
      'com.netflix.mediaclient',
      'com.netflix.ninja',
      'com.google.android.youtube',
      'com.google.android.youtube.tv',
      'com.amazon.avod.thirdpartyclient',
      'com.amazon.amazonvideo.livingroom',
      'com.disney.disneyplus',
      'com.globo.globotv',
      'com.android.chrome',
      'com.android.vending',
      'com.google.android.gms',
      'com.android.qualquercoisa',
      'com.newlauncher.tv',
    ];

    for (const pkg of blocked) {
      expect(isProtectedVpnPackage(pkg)).toBe(true);
      const result = validatePackageForVpn(pkg);
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/BLOQUEADO PELA POLÍTICA DE SEGURANÇA/i);
    }

    expect(validatePackageForVpn('com.minhaoperadora.tvplayer').allowed).toBe(true);
  });

  it('exige device_id ao criar licença, exige application_id no entitlement e bloqueia VPN para Netflix', async () => {
    const user = userEvent.setup();
    mockFetchEnvelope({
      '/api/v1/partner/licenses': [
        {
          id: 'lic-1',
          tenant_id: 'tenant-1',
          device_id: 'dev-1',
          plan_type: 'MONTHLY',
          status: 'ACTIVE',
          offline_grace_hours: 72,
        },
      ],
      '/api/v1/partner/devices': [
        {
          id: 'dev-1',
          tenant_id: 'tenant-1',
          alias: 'Sala Principal',
          model: 'MXQ Pro',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
        },
      ],
      '/api/v1/partner/customers': [],
      '/api/v1/partner/applications': [
        {
          id: 'app-netflix',
          name: 'Netflix Teste',
          package_name: 'com.netflix.mediaclient',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: false,
          status: 'ACTIVE',
        },
      ],
    });

    render(<PartnerLicensesPage />);

    expect(await screen.findByText(/não consomem licença/i)).toBeInTheDocument();
    expect(await screen.findByText('Sala Principal')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Nova Licença/i }));
    expect(screen.getByRole('button', { name: /Emitir Licença/i })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Cancelar/i }));

    await user.click(await screen.findByRole('button', { name: /Entitlements/i }));
    expect(screen.getByRole('button', { name: /Salvar Entitlement/i })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText(/Aplicativo cadastrado/i), 'app-netflix');
    await user.click(screen.getByLabelText(/Autorizar Smart VPN seletiva sob demanda/i));

    expect(await screen.findByRole('alert')).toHaveTextContent(/BLOQUEADO PELA POLÍTICA DE SEGURANÇA/i);
    expect(screen.getByRole('button', { name: /Salvar Entitlement/i })).toBeDisabled();
  });
});

describe('4. Preview 16:9 v3.0 (Vencimento, Carrossel QR Real, Apps da Frente) e 16 Comandos Oficiais', () => {
  it('usa os 3 assets cinematográficos padrão, mostra pílula de vencimento, QR Code real e alterna slides do carrossel', async () => {
    const user = userEvent.setup();
    render(
      <TvLauncherPreview16x9
        profile={{
          display_brand: 'VisionTV Brasil',
          primary_button_label: 'Assistir TV',
          tv_app_package: 'com.visiontv.player',
          support_whatsapp: '(11) 98888-7777',
          show_due_date_on_tv: true,
          show_pix_on_tv: true,
          show_common_apps_section: true,
          logo_url: 'https://files.example.com/api/v1/files/logo-tok',
          theme: { primary: '#0C5CAB', background: '#09090b', accent: '#10b981' },
        }}
        deviceStatus="PLAYING"
        vpnStatus="OFF"
        directOk
        cleanHealthStatus="CLEAN"
        interactiveCarousel
        dueDateLabel="Vencimento: Dia 10"
        samplePixBrcode="00020126360014BR.GOV.BCB.PIX0114+55119888877775204000053039865802BR5915VISIONTV BRASIL6009SAO PAULO62070503***6304ABCD"
      />,
    );

    const preview = screen.getByTestId('tv-launcher-preview-16x9');
    expect(preview).toHaveAttribute('data-bg-src', DEFAULT_TV_BACKGROUND_URL);
    expect(preview).toHaveAttribute('data-hero-src', DEFAULT_TV_HERO_BANNER_URL);
    expect(preview).toHaveAttribute('data-promo-src', DEFAULT_TV_PROMO_BANNER_URL);
    expect(screen.getByTestId('tv-due-date-pill')).toHaveTextContent('Vencimento: Dia 10');
    expect(preview).toHaveTextContent('AO VIVO · HD');
    expect(preview).toHaveTextContent('Suporte pelo WhatsApp');
    expect(screen.getByTestId('nl-qrcode-svg')).toHaveAttribute(
      'data-qr-value',
      'https://wa.me/5511988887777',
    );

    // Avança para slide 2 (PIX)
    await user.click(screen.getByRole('button', { name: /Próximo slide do carrossel/i }));
    expect(screen.getByTestId('tv-carousel-card')).toHaveTextContent('PAGAMENTO PIX');
    expect(screen.getByTestId('nl-qrcode-svg').getAttribute('data-qr-value')).toContain('BR.GOV.BCB.PIX');

    expect(getContrastTextColor('#0C5CAB')).toBe('#ffffff');
    expect(getContrastTextColor('#facc15')).toBe('#09090b');
  });

  it('atualiza apps da frente clicando nos botões, adiciona slide no carrossel e envia carousel_slides + front_shortcuts no PATCH', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: '+5511999990000',
        pix_key_type: 'PHONE',
        merchant_name: 'ULTRA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        support_whatsapp: '11999990000',
        auto_unlock_on_payment: true,
        sample_brcode: '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5908ULTRA TV6009SAO PAULO62070503***6304ABCD',
      },
      '/api/v1/partner/profiles/prof-v1/restore': {
        restored_from_profile_id: 'prof-v1',
        profile: { id: 'prof-v2', version: 2, is_active: true },
      },
      '/api/v1/partner/profiles/prof-v1': { id: 'prof-v2', version: 2, is_active: true },
      '/api/v1/partner/profiles': [
        {
          id: 'prof-v1',
          tenant_id: 'tenant-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema Original',
          version: 1,
          display_brand: 'Marca Antiga',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          theme: { primary: '#0C5CAB', background: '#09090b', accent: '#10b981' },
          is_active: true,
        },
      ],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
    });

    render(<PartnerWhiteLabelPage />);

    const brandInput = await screen.findByLabelText(/Nome exibido na TV/i);
    await user.clear(brandInput);
    await user.type(brandInput, 'UltraTV v3');

    // Liga Netflix nos Apps da Frente clicando no botão visual (aba Modo Fácil & Limpar TV)
    await user.click(screen.getByTestId('wl-tab-comportamento'));
    await user.click(screen.getByRole('button', { name: 'Netflix' }));
    expect(screen.getByTestId('tv-front-shortcuts')).toHaveTextContent('Netflix');

    // Adiciona um 4º slide no carrossel (aba Banners & Avisos)
    await user.click(screen.getByTestId('wl-tab-banners'));
    await user.click(screen.getByRole('button', { name: /Adicionar Slide/i }));
    expect(screen.getByText(/Carrossel Lateral da TV \(4\/5 slides\)/i)).toBeInTheDocument();

    // Publica e valida payload v3.0
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));
    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-v1') && init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}'));
      expect(body.carousel_slides).toHaveLength(4);
      expect(body.front_shortcuts.some((s: { label: string }) => s.label === 'Netflix')).toBe(true);
      // Regressão B-02: IDs/tipos/pacotes canônicos alinhados 100% ao Android v3.0 e Backend
      expect(body.front_shortcuts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'cleaner',
            icon_type: 'CLEANER',
            package_name: 'internal://clean',
          }),
          expect.objectContaining({
            id: 'more_apps',
            icon_type: 'MORE_APPS',
            package_name: 'internal://more_apps',
          }),
        ]),
      );
      expect(body.show_due_date_on_tv).toBe(true);
    });
  });

  it('alinha REMOTE_COMMANDS_16 100% com os 16 comandos oficiais (incluindo RUN_DEVICE_CLEAN, LOCK_LAUNCHER e UNLOCK_LAUNCHER)', () => {
    const expected = [
      'SYNC_CONFIG',
      'APPLY_THEME',
      'RELOAD_VPN_POLICY',
      'DISCONNECT_VPN',
      'RUN_NETWORK_DIAGNOSTIC',
      'CHECK_DIRECT_ROUTE',
      'CHECK_APP_UPDATES',
      'OPEN_TV_APP',
      'REFRESH_LICENSE',
      'REBOOT_LAUNCHER',
      'SHOW_SUPPORT_MESSAGE',
      'CLEAR_LAUNCHER_CACHE',
      'REVOKE_AND_LOCK',
      'RUN_DEVICE_CLEAN',
      'LOCK_LAUNCHER',
      'UNLOCK_LAUNCHER',
    ];
    expect(REMOTE_COMMANDS_16).toHaveLength(16);
    expect(REMOTE_COMMANDS_16.map((c) => c.type)).toEqual(expected);
  });
});

describe('5. v3.0 Quick-Upload APK 1-Clique, Clientes Completos e PIX & Pagamentos', () => {
  it('faz Quick-Upload de APK em 1 clique sem exigir digitar pacote Android manual', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/applications/quick-upload': {
        application: { id: 'app-new', name: 'Minha TV', package_name: 'com.minhatv.app' },
        version: { id: 'v-1', version_code: 10, version_name: '4.2.0', file_sha256: 'deadbeef' },
        download_url: '/api/v1/files/tok-1',
      },
      '/api/v1/partner/applications': [],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
    });

    render(<PartnerAppsPage />);

    const addButtons = await screen.findAllByRole('button', {
      name: /Adicionar Aplicativo \(APK Direto\)/i,
    });
    await user.click(addButtons[0]);

    const fileInput = screen.getByLabelText(/Selecionar arquivo APK direto/i);
    const apk = new File(['PK\x03\x04'], 'minha_tv_v4.2.apk', {
      type: 'application/vnd.android.package-archive',
    });
    fireEvent.change(fileInput, { target: { files: [apk] } });

    expect(screen.getByLabelText(/Nome simples do aplicativo/i)).toHaveValue('Minha TV');

    await user.click(screen.getByRole('button', { name: /Enviar APK em 1 Clique/i }));
    await waitFor(() => {
      const uploadCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/applications/quick-upload') && init?.method === 'POST',
      );
      expect(uploadCall).toBeDefined();
      expect(uploadCall?.[1]?.body).toBeInstanceOf(FormData);
    });
  });

  it('permite criar cliente semi-preenchido, confirmar PIX (+1 mês), enviar mensagem na TV, travar e excluir com trava opcional', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/customers/cust-1/mark-paid': { ok: true },
      '/api/v1/partner/devices/dev-9/message': { ok: true },
      '/api/v1/partner/messages/broadcast': { broadcast_id: 'bc-1', sent_devices_count: 3 },
      '/api/v1/partner/devices/dev-9/lock': { ok: true },
      '/api/v1/partner/customers/cust-1': { deleted: true },
      '/api/v1/partner/customers': [
        {
          id: 'cust-1',
          tenant_id: 'tenant-1',
          name: 'Maria Souza',
          phone: '(11) 97777-1111',
          status: 'ACTIVE',
          billing_due_day: 10,
          monthly_price_brl: 35,
          show_due_date_on_tv: true,
          due_status: 'DUE_SOON',
          days_until_due: 2,
          tv_username: 'maria10',
          tv_password: 'segredo123',
          has_protected_data: true,
          devices: [
            {
              id: 'dev-9',
              model: 'MXQ Pro',
              online_status: 'ONLINE',
              launcher_locked: false,
            },
          ],
        },
      ],
    });

    render(<PartnerCustomersPage />);

    expect(await screen.findByText('Maria Souza')).toBeInTheDocument();
    expect(screen.getByText(/Vence em 2d • Dia 10/i)).toBeInTheDocument();

    // Formulário semi-preenchido
    await user.click(screen.getByRole('button', { name: /Novo Cliente/i }));
    expect(screen.getByLabelText(/Valor mensal \(R\$\)/i)).toHaveValue('35.00');
    expect(screen.getByLabelText(/Mostrar dia de vencimento no topo da TV do cliente/i)).toBeChecked();
    await user.click(screen.getByRole('button', { name: /Cancelar/i }));

    // Confirmar PIX (+1 mês)
    await user.click(screen.getByRole('button', { name: /Confirmar PIX \(\+1 mês\)/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/customers/cust-1/mark-paid'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    // Mensagem na TV (dentro do menu Mais da linha)
    await user.click(screen.getByTestId('customer-more-actions-cust-1'));
    await user.click(screen.getByRole('menuitem', { name: /Mensagem na TV/i }));
    await user.click(screen.getByRole('button', { name: /Enviar Mensagem na TV/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/devices/dev-9/message'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    // Travar TV (dentro do menu Mais da linha)
    await user.click(screen.getByTestId('customer-more-actions-cust-1'));
    await user.click(screen.getByRole('menuitem', { name: /Travar TV/i }));
    await user.click(screen.getByRole('button', { name: /Confirmar Trava da TV/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/devices/dev-9/lock'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    // Broadcast para todas as TVs — Regressão A-01: lê sent_devices_count real do backend (menu Mais do cabeçalho)
    await user.click(screen.getByTestId('customers-header-more-menu'));
    await user.click(screen.getByRole('menuitem', { name: /Enviar Mensagem para Todas as TVs/i }));
    await user.click(screen.getByRole('button', { name: /Enviar Mensagem na TV/i }));
    expect(await screen.findByText(/Mensagem enviada para 3 TVs com sucesso!/i)).toBeInTheDocument();

    // Excluir cliente com trava opcional (dentro do menu Mais da linha)
    await user.click(screen.getByTestId('customer-more-actions-cust-1'));
    await user.click(screen.getByRole('menuitem', { name: /Excluir/i }));
    await user.click(screen.getByLabelText(/Travar também a TV Box deste cliente/i));
    await user.click(screen.getByRole('button', { name: /Confirmar Exclusão/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/customers/cust-1?lock_devices=true'),
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
  });

  it('exibe QR Code PIX real, KPIs de pagamentos recebidos, salva config PIX e confirma pagamento pendente', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: '+5511999990000',
        pix_key_type: 'PHONE',
        merchant_name: 'ALFA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        support_whatsapp: '(11) 99999-0000',
        webhook_url: 'https://api.example.com/api/v1/webhooks/pix/alfa',
        webhook_token: 'tok-pix-123',
        sample_brcode:
          '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5907ALFA TV6009SAO PAULO62070503***6304C1A2',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments/pay-2/confirm': { ok: true },
      '/api/v1/partner/payments': {
        summary: { paid_count: 3, paid_total_brl: 105, pending_count: 1 },
        payments: [
          {
            id: 'pay-2',
            tenant_id: 'tenant-1',
            customer_name: 'Carlos Pereira',
            txid: 'NLTX002',
            amount_brl: 35,
            pix_key: '+5511999990000',
            status: 'PENDING',
            source: 'DIRECT_KEY',
            created_at: '2026-11-27T21:00:00.000Z',
          },
        ],
      },
      '/api/v1/partner/customers': [],
    });

    render(<PartnerPixPage />);

    expect(await screen.findByText('Carlos Pereira')).toBeInTheDocument();

    // Aba Chave PIX & TV: QR Code real e salvar configuração
    await user.click(screen.getByTestId('pix-tab-config'));
    expect(screen.getByTestId('nl-qrcode-svg')).toHaveAttribute(
      'data-qr-value',
      expect.stringContaining('BR.GOV.BCB.PIX'),
    );

    await user.click(screen.getByRole('button', { name: /Salvar Configuração PIX/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/pix-config'),
        expect.objectContaining({ method: 'PUT' }),
      );
    });

    // Volta para aba Pagamentos & Baixa Manual e confirma pagamento pendente
    await user.click(screen.getByTestId('pix-tab-pagamentos'));
    await user.click(screen.getByRole('button', { name: /Confirmar \(\+1 mês\)/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/payments/pay-2/confirm'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });
});

describe('6. v2.1 Limpeza On-Device: RUN_DEVICE_CLEAN, Badges de Segurança e Histórico (clean-history)', () => {
  it('mapeia corretamente todos os 4 badges de saúde de limpeza', () => {
    expect(getCleanHealthBadge('CLEAN', 0)).toEqual({ label: 'TV Limpa', tone: 'success' });
    expect(getCleanHealthBadge('ATTENTION', 2)).toEqual({ label: '2 app(s) de risco', tone: 'warning' });
    expect(getCleanHealthBadge('FIRMWARE_RISK', 1)).toEqual({ label: 'Risco de Firmware', tone: 'danger' });
    expect(getCleanHealthBadge('UNKNOWN', 0)).toEqual({ label: 'Sem varredura', tone: 'neutral' });
  });

  it('exibe badges de limpeza na Galeria Partner, dispara RUN_DEVICE_CLEAN e abre histórico completo', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/devices/dev-mxq/clean-history': {
        device_id: 'dev-mxq',
        health_status: 'FIRMWARE_RISK',
        last_clean_at: '2026-11-27T20:15:00.000Z',
        total_cleans: 1,
        total_threats_removed: 1,
        total_freed_mb: 84.5,
        latest_report: {
          report_id: 'rep-2',
          event_type: 'DEVICE_CLEAN_REPORT',
          device_id: 'dev-mxq',
          tenant_id: 'tenant-1',
          mode: 'DEVICE_OWNER_SILENT',
          triggered_by: 'REMOTE_COMMAND',
          health_status: 'FIRMWARE_RISK',
          total_apps_scanned: 42,
          safe_apps_preserved: 3,
          threats_detected: 2,
          threats_removed: 1,
          system_droppers_detected: 1,
          background_processes_killed: 9,
          freed_cache_mb: 84.5,
          ram_before_mb: 210,
          ram_after_mb: 480,
          duration_ms: 3400,
          removed_packages: ['com.cleanmaster.mguard'],
          remaining_risk_packages: [],
          system_dropper_packages: ['com.adups.fota'],
          preserved_safe_packages: ['com.global.unitviptv', 'com.google.android.youtube.tv', 'com.netflix.ninja'],
          recorded_at: '2026-11-27T20:15:00.000Z',
        },
        history: [],
      },
      '/api/v1/partner/devices/dev-mxq/commands': {
        id: 'cmd-clean-1',
        nonce: 'nonce-clean-99',
        status: 'PENDING',
      },
      '/api/v1/partner/devices': [
        {
          id: 'dev-mxq',
          tenant_id: 'tenant-1',
          alias: 'TV Box Sala MXQ',
          model: 'MXQ Pro 4K',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          direct_ok: true,
          clean_health_status: 'FIRMWARE_RISK',
          last_clean_at: '2026-11-27T20:15:00.000Z',
          remaining_risk_count: 1,
        },
      ],
      '/api/v1/partner/customers': [],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [],
    });

    render(<PartnerDevicesPage />);

    expect(await screen.findByRole('heading', { name: 'TV Box Sala MXQ' })).toBeInTheDocument();
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-mxq'));
    await user.click(screen.getByRole('button', { name: /^Limpar TV$/i }));
    await waitFor(() => {
      const cmdCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-mxq/commands') && init?.method === 'POST',
      );
      expect(cmdCall).toBeDefined();
      expect(JSON.parse(String(cmdCall?.[1]?.body || '{}')).command_type).toBe('RUN_DEVICE_CLEAN');
    });

    await user.click(screen.getByRole('button', { name: /Histórico/i }));
    expect(await screen.findByText(/com\.adups\.fota/i)).toBeInTheDocument();
  });

  it('exibe saúde de limpeza no Master e consulta GET /api/v1/master/devices/:id/clean-history', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/master/devices/dev-clean-1/clean-history': {
        device_id: 'dev-clean-1',
        health_status: 'CLEAN',
        last_clean_at: '2026-11-27T20:20:00.000Z',
        total_cleans: 1,
        total_threats_removed: 0,
        total_freed_mb: 32.0,
        latest_report: null,
        history: [],
      },
      '/api/v1/master/devices': [
        {
          id: 'dev-clean-1',
          tenant_id: 'tenant-alpha',
          reseller_name: 'Revenda Alpha',
          alias: 'TV Quarto',
          model: 'TX3 Mini',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          direct_ok: true,
          clean_health_status: 'CLEAN',
          last_clean_at: '2026-11-27T20:20:00.000Z',
          remaining_risk_count: 0,
        },
      ],
    });

    render(<MasterDevicesPage />);
    expect(await screen.findByRole('heading', { name: 'TV Quarto' })).toBeInTheDocument();

    await user.click(screen.getByTestId('device-card-more-options-btn-dev-clean-1'));
    await user.click(screen.getByRole('button', { name: /Histórico/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/master/devices/dev-clean-1/clean-history'),
        expect.anything(),
      );
    });
  });
});

describe('7. Compatibilidade de Contratos HTTP e Login MFA TOTP', () => {
  it('desembrulha wrappers de créditos/MFA e solicita TOTP quando mfa_required=true', async () => {
    const user = userEvent.setup();
    mockFetchEnvelope({
      '/api/v1/auth/mfa/setup': {
        secret: 'BASE32SECRET',
        otpauth_uri: 'otpauth://totp/NewLauncher:master?secret=BASE32SECRET',
      },
      '/api/v1/master/credits/grant': {
        transaction: { id: 'tx-1', balance_before: 10, balance_after: 35, amount: 25 },
        credit_balance: 35,
      },
    });

    const mfa = await apiClient.setupMfa();
    expect(mfa.otpauth_uri).toContain('otpauth://totp/');
    const tx = await apiClient.grantMasterCredits({
      tenant_id: 'tenant-1',
      amount: 25,
      idempotency_key: 'idem-1',
    });
    expect(tx.balance_after).toBe(35);

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: { mfa_required: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/E-mail corporativo/i), 'master@newlauncher.com.br');
    await user.type(screen.getByLabelText(/^Senha$/i), 'SenhaForte123!');
    await user.click(screen.getByRole('button', { name: /Entrar na Plataforma/i }));
    expect(await screen.findByText(/Validar Código MFA e Entrar/i)).toBeInTheDocument();
  }, 15_000);
});

describe('8. v3.0.1 Go-Live: Código Curto de 8 Dígitos (short_code) e Link de Download do APK', () => {
  it('exibe short_code gigante, instruções Sem PC / Vincular TV, link do APK v3.0.1 e Com PC Windows no modal de Token em Clientes', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/enrollment/tokens': {
        enrollment_token: 'nl_enr_long_secret_token_999',
        short_code: 'A7K4-9M2P',
        download_apk_url:
          'https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk',
        expires_at: '2026-11-28T06:00:00.000Z',
        customer_id: 'cust-1',
      },
      '/api/v1/partner/customers': [
        {
          id: 'cust-1',
          tenant_id: 'tenant-1',
          name: 'João da Silva',
          phone: '(11) 98888-1111',
          status: 'ACTIVE',
          billing_due_day: 10,
          monthly_price_brl: 35,
          show_due_date_on_tv: true,
          due_status: 'OK',
          devices: [],
        },
      ],
    });

    render(<PartnerCustomersPage />);
    expect(await screen.findByText('João da Silva')).toBeInTheDocument();

    await user.click(screen.getByTestId('customer-more-actions-cust-1'));
    await user.click(screen.getByRole('menuitem', { name: /Token/i }));

    expect(await screen.findByTestId('enrollment-short-code')).toHaveTextContent('A7K4-9M2P');
    expect(screen.getByText(/Sem PC \(na própria TV Box\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Vincular Nova TV Box/i)).toBeInTheDocument();
    expect(screen.getByText(/Com PC Windows \(NewLauncher Installer\)/i)).toBeInTheDocument();
    expect(screen.getByTestId('enrollment-apk-link')).toHaveAttribute(
      'href',
      'https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk',
    );
    expect(screen.getByRole('button', { name: /Copiar Link do APK/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar Código de Ativação/i })).toBeInTheDocument();
    expect(screen.getByText('nl_enr_long_secret_token_999')).toBeInTheDocument();

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/enrollment/tokens'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('permite gerar short_code e copiar link do APK v3.0.1 direto pela tela de Aparelhos (Vincular Nova TV) com fallback se short_code ausente', async () => {
    const user = userEvent.setup();
    mockFetchEnvelope({
      '/api/v1/enrollment/tokens': {
        enrollment_token: 'tok-fallback-sem-short',
        expires_at: '2026-11-28T06:00:00.000Z',
      },
      '/api/v1/partner/devices': [],
      '/api/v1/partner/customers': [
        {
          id: 'cust-2',
          tenant_id: 'tenant-1',
          name: 'Ana Paula',
          status: 'ACTIVE',
        },
      ],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [],
    });

    render(<PartnerDevicesPage />);
    const openBtns = await screen.findAllByRole('button', { name: /Vincular Nova TV/i });
    await user.click(openBtns[0]);

    await user.click(screen.getByRole('button', { name: /Gerar Código de Ativação/i }));

    expect(await screen.findByTestId('enrollment-short-code')).toHaveTextContent(
      'tok-fallback-sem-short',
    );
    expect(screen.getByTestId('enrollment-apk-link')).toHaveAttribute(
      'href',
      'https://nossacidade.site/tv',
    );
  });
});

describe('9. v3.1.0 Teste Grátis 2h (5 clientes), Autocadastro no Login, Upgrade 1-Clique e Remover TV', () => {
  it('exibe título NewLauncher, aba Testar Grátis (2h), chama POST /api/v1/auth/register e entra no painel Partner', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/auth/register': {
        mfa_required: false,
        access_token: 'acc-trial-1',
        refresh_token: 'ref-trial-1',
        expires_in: 900,
        user: {
          id: 'u-trial-1',
          email: 'novo@minhatv.com.br',
          role: 'reseller_owner',
          tenant_id: 'tenant-trial-1',
          brand_name: 'Minha TV Teste',
        },
      },
      '/api/v1/partner/plan': {
        billing_mode: 'TRIAL',
        plan_name: 'Teste Grátis 2h (até 5 clientes)',
        plan_price_brl: 0,
        max_clients: 5,
        active_clients_count: 0,
        remaining_slots: 5,
        is_trial: true,
        trial_expired: false,
        remaining_seconds: 7190,
      },
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-trial-1',
        brand_name: 'Minha TV Teste',
        devices: { total: 0, online: 0, playing: 0, offline: 0, pending: 0, blocked: 0 },
        plan_summary: {
          billing_mode: 'TRIAL',
          plan_name: 'Teste Grátis 2h (até 5 clientes)',
          plan_price_brl: 0,
          max_clients: 5,
          active_clients_count: 0,
          remaining_slots: 5,
          is_trial: true,
          trial_expired: false,
          remaining_seconds: 7190,
        },
      },
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'NewLauncher' })).toBeInTheDocument();
    expect(screen.queryByText(/NewLauncher v2\.0/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Testar Grátis \(2h\)/i }));
    expect(
      screen.getByText(/Teste grátis por 2 horas · até 5 clientes · comece agora sem cartão/i),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Nome da sua marca \/ revenda/i), 'Minha TV Teste');
    await user.type(screen.getByLabelText(/Seu e-mail/i), 'novo@minhatv.com.br');
    await user.type(screen.getByLabelText(/WhatsApp \(opcional\)/i), '(11) 98888-0000');
    await user.type(screen.getByLabelText(/Crie sua senha/i), 'SenhaSegura123');
    await user.click(screen.getByRole('button', { name: /Começar Teste Grátis de 2 Horas/i }));

    await waitFor(() => {
      const regCall = fetchSpy.mock.calls.find(
        ([url, init]) => String(url).includes('/api/v1/auth/register') && init?.method === 'POST',
      );
      expect(regCall).toBeDefined();
      const body = JSON.parse(String(regCall?.[1]?.body || '{}'));
      expect(body.name).toBe('Minha TV Teste');
      expect(body.email).toBe('novo@minhatv.com.br');
    });

    expect(
      await screen.findByTestId('trial-countdown-banner', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('trial-countdown-clock')).toHaveTextContent(/\d{2}:\d{2}:\d{2}/);
    expect(screen.getByText(/Teste Grátis 2h: 0\/5 clientes/i)).toBeInTheDocument();
  });

  it('exibe banner vermelho de expiração e card de trial no Partner quando o teste de 2 horas terminou', async () => {
    mockFetchEnvelope({
      '/api/v1/partner/plan': {
        billing_mode: 'TRIAL',
        plan_name: 'Teste Grátis 2h (até 5 clientes)',
        plan_price_brl: 0,
        max_clients: 5,
        active_clients_count: 3,
        remaining_slots: 2,
        is_trial: true,
        trial_expired: true,
        remaining_seconds: 0,
      },
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-trial-exp',
        brand_name: 'Revenda Expirada',
        devices: { total: 1, online: 0, playing: 0, offline: 1, pending: 0, blocked: 0 },
        plan_summary: {
          billing_mode: 'TRIAL',
          plan_name: 'Teste Grátis 2h (até 5 clientes)',
          plan_price_brl: 0,
          max_clients: 5,
          active_clients_count: 3,
          remaining_slots: 2,
          is_trial: true,
          trial_expired: true,
          remaining_seconds: 0,
        },
      },
    });

    const trialUser: AuthUser = {
      id: 'u-exp-1',
      email: 'expirado@revenda.com',
      role: 'reseller_owner',
      tenant_id: 'tenant-trial-exp',
      brand_name: 'Revenda Expirada',
    };

    render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider initialUser={trialUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('trial-expired-banner')).toHaveTextContent(
      /Seu teste grátis de 2 horas terminou/i,
    );
    expect(await screen.findByText(/Teste Grátis 2h • 3 \/ 5 clientes/i)).toBeInTheDocument();
  });

  it('permite ao Master converter Trial em Plano Fixo (Ativar Plano R$ 100 +7d IA) e prorrogar +2h Teste em 1 clique', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/master/resellers/res-trial-1/quota-action': {
        message: 'Plano R$ 100 (+7d IA) ativado!',
        reseller: {
          id: 'res-trial-1',
          name: 'Revenda Trial',
          slug: 'revenda-trial',
          status: 'ACTIVE',
          billing_mode: 'FIXED_PLAN',
        },
      },
      '/api/v1/master/resellers/res-trial-1': {
        id: 'res-trial-1',
        name: 'Revenda Trial',
        slug: 'revenda-trial',
        status: 'ACTIVE',
        billing_mode: 'FIXED_PLAN',
      },
      '/api/v1/master/resellers': [
        {
          id: 'res-trial-1',
          tenant_id: 'res-trial-1',
          slug: 'revenda-trial',
          name: 'Revenda Trial',
          brand_name: 'Revenda Trial TV',
          status: 'ACTIVE',
          billing_mode: 'TRIAL',
          plan_name: 'Teste Grátis 2h (até 5 clientes)',
          plan_price_brl: 0,
          max_clients: 5,
          is_trial: true,
          trial_expired: false,
          remaining_seconds: 5400,
          customers_count: 2,
          credit_balance: 0,
          unit_price_cents: 0,
        },
      ],
    });

    render(<MasterResellersPage />);
    expect(await screen.findByText(/Teste Grátis 2h • 01:30:00/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('reseller-actions-res-trial-1'));
    await user.click(screen.getByRole('menuitem', { name: /\+2h Teste/i }));
    await waitFor(() => {
      const patchExtend = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/master/resellers/res-trial-1') &&
          init?.method === 'PATCH' &&
          String(init.body).includes('"extend_trial_hours":2'),
      );
      expect(patchExtend).toBeDefined();
    });

    await user.click(screen.getByTestId('reseller-actions-res-trial-1'));
    await user.click(screen.getByRole('menuitem', { name: /Ativar Plano R\$ 100 \(\+7d IA\)/i }));
    await waitFor(() => {
      const actionCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/master/resellers/res-trial-1/quota-action') &&
          init?.method === 'POST' &&
          String(init.body).includes('"ACTIVATE_PLAN_100"'),
      );
      expect(actionCall).toBeDefined();
    });
  }, 15_000);

  it('permite remover TV Box antiga com confirmação segura no Partner e no Master (DELETE /devices/:id)', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/devices/dev-old-1': { deleted: true, device_id: 'dev-old-1' },
      '/api/v1/partner/devices': [
        {
          id: 'dev-old-1',
          tenant_id: 'tenant-1',
          alias: 'MXQ Antiga Sala',
          model: 'MXQ Pro 4K',
          online_status: 'OFFLINE',
          vpn_status: 'OFF',
        },
      ],
      '/api/v1/partner/customers': [],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [],
      '/api/v1/master/devices/dev-old-2': { deleted: true, device_id: 'dev-old-2' },
      '/api/v1/master/devices': [
        {
          id: 'dev-old-2',
          tenant_id: 'tenant-1',
          alias: 'TX3 Queimada',
          model: 'TX3 Mini',
          online_status: 'OFFLINE',
          vpn_status: 'OFF',
        },
      ],
    });

    const { unmount } = render(<PartnerDevicesPage />);
    expect(await screen.findByRole('heading', { name: 'MXQ Antiga Sala' })).toBeInTheDocument();
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-old-1'));
    await user.click(screen.getByRole('button', { name: /Remover TV/i }));
    await user.click(screen.getByRole('button', { name: /Confirmar Remoção da TV/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/partner/devices/dev-old-1'),
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
    unmount();

    render(<MasterDevicesPage />);
    expect(await screen.findByRole('heading', { name: 'TX3 Queimada' })).toBeInTheDocument();
    await user.click(screen.getByTestId('device-card-more-options-btn-dev-old-2'));
    await user.click(screen.getByRole('button', { name: /Remover TV/i }));
    await user.click(screen.getByRole('button', { name: /Confirmar Remoção da TV/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/master/devices/dev-old-2'),
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
  });
});

describe('10. v3.2.0 Comprovação Automática de PIX 100% Grátis (Qualquer Banco)', () => {
  it('exibe checkbox use_unique_cents, card Aviso Automático de PIX com abas Android/iPhone, simulador test-notification e revisão 1-clique', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/partner/pix/test-notification': {
        parsed: {
          isIncomingPix: true,
          ignoredReason: null,
          amountBrl: 35.01,
          payerName: 'João Silva',
          bankName: 'Nubank',
        },
        matched: true,
        match_strategy: 'UNIQUE_CENTS',
        matched_customer: { id: 'cust-pix-1', name: 'João Silva' },
        dry_run: true,
        applied: false,
      },
      '/api/v1/partner/payments/pay-review-1/confirm': { ok: true },
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: '+5511999990000',
        pix_key_type: 'PHONE',
        merchant_name: 'ALFA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        use_unique_cents: true,
        support_whatsapp: '(11) 99999-0000',
        webhook_url: 'https://api.example.com/api/v1/webhooks/pix/alfa',
        webhook_token: 'tok-pix-320',
        webhook_url_with_token:
          'https://api.example.com/api/v1/webhooks/pix/alfa?token=tok-pix-320',
        sample_brcode:
          '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5907ALFA TV6009SAO PAULO62070503***6304C1A2',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments': {
        summary: { paid_count: 1, paid_total_brl: 35.01, pending_count: 1 },
        payments: [
          {
            id: 'pay-review-1',
            tenant_id: 'tenant-1',
            customer_id: null,
            customer_name: null,
            txid: 'WH_REV_01',
            amount_brl: 35,
            pix_key: '+5511999990000',
            status: 'PENDING',
            source: 'WEBHOOK',
            payer_name: 'Pagador Banco (Nubank)',
            created_at: '2026-11-28T01:20:00.000Z',
          },
        ],
      },
      '/api/v1/partner/customers': [
        {
          id: 'cust-pix-1',
          tenant_id: 'tenant-1',
          name: 'João Silva',
          status: 'ACTIVE',
          monthly_price_brl: 35,
          pix_cent_code: 1,
          effective_pix_amount_brl: 35.01,
        },
      ],
    });

    render(<PartnerPixPage />);

    // Aguarda carregamento na aba Pagamentos e abre aba Baixa Automática (App PIX)
    expect(await screen.findByTestId('pix-needs-review-alert')).toBeInTheDocument();
    await user.click(screen.getByTestId('pix-tab-auto'));

    // Card 100% Grátis + Link pronto + Abas Android/iPhone (dentro de details MacroDroid/iPhone)
    expect(await screen.findByTestId('pix-free-auto-card')).toHaveTextContent(
      /Aviso Automático de PIX — 100% Grátis/i,
    );
    await user.click(
      screen.getByText(/Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos/i),
    );
    expect(screen.getByLabelText(/Seu Link Pronto do Webhook/i)).toHaveValue(
      'https://api.example.com/api/v1/webhooks/pix/alfa?token=tok-pix-320',
    );
    expect(
      screen.getByRole('tab', { name: /Android \(MacroDroid Grátis\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Google Play/i)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /iPhone \(Atalhos\)/i }));
    expect(screen.getByText(/Obter Conteúdo do URL/i)).toBeInTheDocument();

    // Simulador Ao Vivo chamando POST /api/v1/partner/pix/test-notification
    expect(screen.getByLabelText(/Texto da notificação do banco/i)).toHaveValue(
      'Você recebeu um Pix de R$ 35,01 de João Silva',
    );
    await user.click(screen.getByRole('button', { name: /Simular Notificação Agora/i }));
    expect(await screen.findByTestId('pix-simulator-result')).toHaveTextContent(/UNIQUE_CENTS/i);
    expect(screen.getByTestId('pix-simulator-result')).toHaveTextContent(/Nubank/i);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/partner/pix/test-notification'),
      expect.objectContaining({ method: 'POST' }),
    );

    // Checkbox use_unique_cents marcado por padrão e persistido no PUT (aba Chave PIX & TV)
    await user.click(screen.getByTestId('pix-tab-config'));
    const uniqueCentsCheckbox = screen.getByLabelText(
      /Usar centavos identificadores automáticos/i,
    );
    expect(uniqueCentsCheckbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Salvar Configuração PIX/i }));
    await waitFor(() => {
      const putCall = fetchSpy.mock.calls.find(
        ([url, init]) => String(url).includes('/api/v1/partner/pix-config') && init?.method === 'PUT',
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.[1]?.body || '{}')).use_unique_cents).toBe(true);
    });

    // Volta para aba Pagamentos & Baixa Manual: Alerta de Revisão 1-Clique enviando customer_id para /payments/:id/confirm
    await user.click(screen.getByTestId('pix-tab-pagamentos'));
    expect(screen.getByTestId('pix-needs-review-alert')).toBeInTheDocument();
    expect(screen.getByText(/Automático \(Banco\)/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Vincular e Confirmar \(\+1 mês\)/i }));
    await waitFor(() => {
      const confirmCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/payments/pay-review-1/confirm') &&
          init?.method === 'POST',
      );
      expect(confirmCall).toBeDefined();
      expect(JSON.parse(String(confirmCall?.[1]?.body || '{}'))).toEqual({
        customer_id: 'cust-pix-1',
      });
    });
  });

  it('exibe discretamente PIX TV: R$ 35,01 na tabela de clientes quando houver centavo identificador', async () => {
    mockFetchEnvelope({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 1,
        remaining_slots: 99,
      },
      '/api/v1/partner/customers': [
        {
          id: 'cust-cent-1',
          tenant_id: 'tenant-1',
          name: 'Marcos Oliveira',
          status: 'ACTIVE',
          billing_due_day: 10,
          monthly_price_brl: 35,
          pix_cent_code: 1,
          effective_pix_amount_brl: 35.01,
          show_due_date_on_tv: true,
          due_status: 'OK',
          devices: [],
        },
      ],
    });

    render(<PartnerCustomersPage />);
    expect(await screen.findByText('Marcos Oliveira')).toBeInTheDocument();
    expect(screen.getByText(/PIX TV: R\$ 35,01/i)).toBeInTheDocument();
  });
});

describe('11. Site Comercial de Última Geração NewLauncher (Landing Page)', () => {
  it('renderiza LandingPage em /, permite editar marca e alternar as 4 abas do Simulador da TV, calcula lucro para 100 clientes e cadastra Trial 2h integrado', async () => {
    const fetchSpy = mockFetchEnvelope({
      '/api/v1/auth/register': {
        mfa_required: false,
        access_token: 'acc-site-1',
        refresh_token: 'ref-site-1',
        expires_in: 900,
        user: {
          id: 'u-site-1',
          email: 'revenda@site.com.br',
          role: 'reseller_owner',
          tenant_id: 'tenant-site-1',
          brand_name: 'Estrela TV',
        },
      },
      '/api/v1/partner/plan': {
        billing_mode: 'TRIAL',
        plan_name: 'Teste Grátis 2h (até 5 clientes)',
        plan_price_brl: 0,
        max_clients: 5,
        active_clients_count: 0,
        remaining_slots: 5,
        is_trial: true,
        trial_expired: false,
        remaining_seconds: 7200,
      },
      '/api/v1/partner/quotas': {
        billing_mode: 'TRIAL',
        max_clients: 5,
        active_clients_count: 0,
        free_image_changes_remaining: 0,
        free_app_changes_remaining: 0,
        free_pix_activations_remaining: 0,
        change_credits_balance: 0,
        ai: {
          access_mode: 'TRIAL_DEMO',
          can_use_ai: true,
          trial_demo_used: 0,
          trial_demo_limit: 3,
          trial_demo_remaining: 3,
          free_days_remaining: 0,
          paid_days_remaining: 0,
          total_ai_registrations: 0,
          monthly_price_brl: 50,
          blocked_reason: null,
        },
        prices: {
          plan_100_brl: 100,
          change_1_brl: 20,
          change_3_brl: 50,
          change_6_brl: 90,
          ai_30_days_brl: 50,
          extra_100_clients_brl: 50,
        },
      },
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-site-1',
        brand_name: 'Estrela TV',
        devices: { total: 0, online: 0, playing: 0, offline: 0, pending: 0, blocked: 0 },
        plan_summary: {
          billing_mode: 'TRIAL',
          plan_name: 'Teste Grátis 2h (até 5 clientes)',
          plan_price_brl: 0,
          max_clients: 5,
          active_clients_count: 0,
          remaining_slots: 5,
          is_trial: true,
          trial_expired: false,
          remaining_seconds: 7200,
        },
      },
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    // 1. Renderização da LandingPage em / (aguarda lazy chunk de motion/phosphor no jsdom)
    expect(
      await screen.findByTestId('landing-page-root', undefined, { timeout: 35_000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('landing-tv-simulator')).toBeInTheDocument();
    expect(screen.getByTestId('landing-panel-tour')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: /Compatibilidade e segurança técnica/i }),
    ).toHaveTextContent(/Multi-Marca Android 5–14/i);

    // 1b. Ordem narrativa 10/10: #comparativo vem ANTES de #testar-gratis no DOM
    const comparativoEl = document.getElementById('comparativo');
    const testarGratisEl = document.getElementById('testar-gratis');
    expect(comparativoEl).not.toBeNull();
    expect(testarGratisEl).not.toBeNull();
    expect(
      (comparativoEl!.compareDocumentPosition(testarGratisEl!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);

    // 2. Simulador Interativo: editar nome da revenda + alternar abas Smart VPN, Limpar TV e Trava PIX
    const brandInput = screen.getByLabelText(/Nome da sua revenda na TV/i);
    fireEvent.change(brandInput, { target: { value: 'ESTRELA TV' } });
    expect(screen.getByTestId('sim-tv-brand-display')).toHaveTextContent('ESTRELA TV');

    fireEvent.click(screen.getByRole('tab', { name: /VPN Própria/i }));
    expect(
      (await screen.findAllByText(/Livre de bloqueio em qualquer operadora/i)).length,
    ).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('tab', { name: /Limpar TV/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Executar Limpeza Agora/i }));
    expect(await screen.findByTestId('sim-clean-result')).toHaveTextContent(/TV Limpa/i);

    fireEvent.click(screen.getByRole('tab', { name: /Trava PIX/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Simular PIX Recebido \(R\$ 35,02\)/i }));
    expect(await screen.findByTestId('sim-tv-unlocked-toast')).toHaveTextContent(/\+1 mês renovado/i);

    // 2b. Tour Interativo do Painel Partner (#painel): Clientes, PIX Grátis ao Vivo, Upload APK e Galeria 16:9
    fireEvent.click(screen.getByRole('button', { name: /Confirmar PIX de Marcos Teixeira/i }));
    expect(screen.getByTestId('tour-customer-c3')).toHaveTextContent(/PAGO \+1 mês/i);

    fireEvent.click(screen.getByRole('tab', { name: /PIX Grátis ao Vivo/i }));
    expect(screen.getByTestId('tour-pix-total')).toHaveTextContent(/1\.540,42/);
    fireEvent.click(screen.getByRole('button', { name: /Simular Novo PIX \(Inter R\$ 35,01\)/i }));
    expect(screen.getByTestId('tour-pix-total')).toHaveTextContent(/1\.575,43/);
    expect(screen.getByTestId('tour-pix-simulated-event')).toHaveTextContent(/Banco Inter • R\$ 35,01/i);

    fireEvent.click(screen.getByRole('tab', { name: /Upload APK 1-Clique/i }));
    fireEvent.click(screen.getByRole('button', { name: /Simular Extração Automática/i }));
    expect(screen.getByTestId('tour-apk-extracted')).toHaveTextContent(/Versão 4\.2/i);

    fireEvent.click(screen.getByRole('tab', { name: /Galeria 16:9 de TVs/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Destravar$/i }));
    expect(screen.getByTestId('tour-device-d3')).toHaveTextContent(/TV Box MXQ Comércio • Online/i);

    // 3. Calculadora de Lucro ajustada para 100 clientes (R$ 35 * 100 = R$ 3.500 - R$ 100 = R$ 3.400)
    const clientsSlider = screen.getByLabelText(/Clientes ativos na sua revenda/i);
    fireEvent.change(clientsSlider, { target: { value: '100' } });
    expect(screen.getByTestId('calc-clients-value')).toHaveTextContent('100 clientes');
    expect(screen.getByTestId('calc-gross-revenue')).toHaveTextContent(/3\.500,00/);
    expect(screen.getByTestId('calc-net-profit')).toHaveTextContent(/3\.400,00/);

    // 4. Formulário integrado #testar-gratis chama POST /api/v1/auth/register e entra em /partner
    fireEvent.change(screen.getByLabelText(/Nome da sua marca ou revenda/i), { target: { value: 'Estrela TV' } });
    fireEvent.change(screen.getByLabelText(/Seu e-mail de acesso/i), { target: { value: 'revenda@site.com.br' } });
    fireEvent.change(screen.getByLabelText(/Crie sua senha \(mínimo 8 caracteres\)/i), { target: { value: 'SenhaForte2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar Conta Grátis e Entrar Agora/i }));

    await waitFor(() => {
      const regCall = fetchSpy.mock.calls.find(
        ([url, init]) => String(url).includes('/api/v1/auth/register') && init?.method === 'POST',
      );
      expect(regCall).toBeDefined();
      expect(JSON.parse(String(regCall?.[1]?.body || '{}')).name).toBe('Estrela TV');
    });

    expect(
      await screen.findByTestId('trial-countdown-banner', undefined, { timeout: 10_000 }),
    ).toBeInTheDocument();
  }, 60_000);

  it('abre LoginPage direto na aba Testar Grátis (2h) quando acessado via /login?tab=register', async () => {
    render(
      <MemoryRouter initialEntries={['/login?tab=register']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('tab', { name: /Testar Grátis \(2h\)/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('link', { name: /Conhecer a plataforma/i })).toHaveAttribute('href', '/');
  });

  it('exibe página 404 elegante em Português para rota inexistente com links para / e /login', async () => {
    render(
      <MemoryRouter initialEntries={['/pagina-inexistente']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByTestId('landing-not-found-page', undefined, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Página não encontrada/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Voltar para a Página Inicial/i })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: /Ir para o Login/i })).toHaveAttribute('href', '/login');
  });
});
