import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import type { AuthUser } from '../types/api';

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

const SAMPLE_MASTER_OVERVIEW = {
  devices: {
    total: 42,
    online: 35,
    playing: 18,
    offline: 5,
    pending: 2,
    blocked: 0,
    direct_active: 30,
    vpn_active: 5,
  },
  bandwidth: {
    measured_vpn_rx_bytes: 120_000_000,
    measured_vpn_tx_bytes: 30_000_000,
    measured_vpn_total_bytes: 150_000_000,
    estimated_saved_bytes: 2_500_000_000,
    is_estimate_saved: true,
    direct_sessions_count: 30,
    vpn_sessions_count: 5,
  },
  vpn_capacity: {
    total_servers: 2,
    healthy_servers: 2,
    nominal_capacity_devices: 200,
    active_vpn_devices: 5,
    available_capacity_devices: 195,
  },
  business: {
    total_resellers: 4,
    active_resellers: 4,
    total_licenses: 40,
    active_licenses: 38,
    purchased_credits: 100,
    estimated_revenue_cents: 120000,
  },
  operations: {
    pending_updates: 0,
    failed_installations: 0,
    open_alerts: 0,
    critical_alerts: 0,
  },
};

const SAMPLE_PARTNER_OVERVIEW = {
  tenant_id: '3e0e31cc-9999-4a12-8b77-111122223333',
  tenant_slug: 'topflix',
  brand_name: 'TopFlix',
  credit_balance: 50,
  customers_total: 14,
  devices: { total: 14, online: 11, playing: 6, offline: 2, pending: 1, blocked: 0, vpn_active: 2 },
  licenses: { total: 14, active: 14, suspended: 0 },
  bandwidth: {
    measured_vpn_rx_bytes: 5_000_000,
    measured_vpn_tx_bytes: 1_000_000,
    estimated_saved_bytes: 100_000_000,
    is_estimate_saved: true,
    direct_sessions_count: 9,
    vpn_sessions_count: 2,
  },
  open_alerts: 0,
  plan_summary: {
    billing_mode: 'TRIAL',
    plan_name: 'Teste Grátis 2h',
    plan_price_brl: 0,
    max_clients: 5,
    active_clients_count: 14,
    remaining_slots: 0,
    is_trial: true,
    trial_expired: true,
    remaining_seconds: 0,
    crm_sync_allowed: true,
  },
};

const SAMPLE_QUOTAS = {
  is_trial: false,
  change_credits: 3,
  free_image_quota_total: 2,
  free_image_quota_used: 0,
  free_image_remaining: 2,
  free_app_quota_total: 1,
  free_app_quota_used: 0,
  free_app_remaining: 1,
  free_pix_quota_total: 1,
  free_pix_quota_used: 0,
  free_pix_remaining: 1,
  ai: {
    allowed: true,
    days_remaining: 30,
    demo_used: 0,
    demo_limit: 3,
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  try {
    window.localStorage?.clear?.();
  } catch {
    // ambiente sem localStorage habilitado
  }
  sessionStorage.clear();
});

describe('Unificação Painel Master + Revenda Própria (home_tenant_id)', () => {
  it('permite super_admin com home_tenant_id alternar em 1 clique entre Plataforma e TopFlix com rótulos humanos e sem banners comerciais de revendedor', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes({
      '/api/v1/master/overview': SAMPLE_MASTER_OVERVIEW,
      '/api/v1/master/metrics/bandwidth': { is_estimate_saved: true, by_server: [], by_reseller: [] },
      '/api/v1/master/monetization/settings': {
        master_pix_key: 'dono@topflix.com.br',
        ai_api_key_configured: true,
      },
      '/api/v1/partner/plan': SAMPLE_PARTNER_OVERVIEW.plan_summary,
      '/api/v1/partner/quotas': SAMPLE_QUOTAS,
      '/api/v1/partner/overview': SAMPLE_PARTNER_OVERVIEW,
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
      '/api/v1/partner/customers': [],
    });

    const masterWithOwnTenant: AuthUser = {
      id: 'u-owner-topflix',
      email: 'dono@topflix.com.br',
      role: 'super_admin',
      tenant_id: '3e0e31cc-9999-4a12-8b77-111122223333',
      home_tenant_id: '3e0e31cc-9999-4a12-8b77-111122223333',
      brand_name: 'TopFlix',
      crm_sync_allowed: true,
    };

    const { container } = render(
      <MemoryRouter initialEntries={['/master']}>
        <AuthProvider initialUser={masterWithOwnTenant}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();

    // Rodapé humano sem jargão técnico nem UUID
    expect(screen.getByText('Dono da Plataforma')).toBeInTheDocument();
    expect(screen.getByText(/Revenda:/i)).toHaveTextContent('Revenda: TopFlix');
    expect(screen.queryByText('super_admin')).not.toBeInTheDocument();
    expect(screen.queryByText(/Tenant:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/3e0e31cc-9999/i)).not.toBeInTheDocument();

    // Seletor de contexto acessível na sidebar
    const switcher = screen.getByRole('navigation', { name: 'Alternar ambiente' });
    const masterTab = within(switcher).getByRole('link', { name: 'Plataforma' });
    const partnerTab = within(switcher).getByRole('link', { name: 'TopFlix' });
    expect(masterTab).toHaveAttribute('aria-current', 'page');
    expect(partnerTab).not.toHaveAttribute('aria-current');

    // Botão rápido no PageHeader do Master e pill na topbar
    const headerQuickBtn = screen.getByTestId('master-open-own-partner-btn');
    expect(headerQuickBtn).toHaveTextContent(/Abrir TopFlix/i);
    expect(headerQuickBtn).toHaveAttribute('href', '/partner');

    const topbarSwitch = screen.getByTestId('topbar-context-switch');
    expect(topbarSwitch).toHaveAttribute('href', '/partner');
    expect(topbarSwitch).toHaveTextContent('TopFlix');

    // Alterna em 1 clique para TopFlix pelo seletor da sidebar
    await user.click(partnerTab);

    expect(await screen.findByRole('heading', { name: /Início — TopFlix/i })).toBeInTheDocument();

    // Agora TopFlix está ativo no seletor e a topbar oferece retorno rápido à Plataforma
    const partnerSwitcher = screen.getByRole('navigation', { name: 'Alternar ambiente' });
    expect(within(partnerSwitcher).getByRole('link', { name: 'TopFlix' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(partnerSwitcher).getByRole('link', { name: 'Plataforma' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByTestId('topbar-context-switch')).toHaveAttribute('href', '/master');
    expect(screen.getByTestId('topbar-context-switch')).toHaveTextContent('Plataforma');

    // Barra discreta do dono sem banners comerciais de trial/quotas e sem modal tour auto-aberto
    expect(screen.getByTestId('owner-partner-context-bar')).toHaveTextContent(
      /Você está gerenciando sua revenda própria: TopFlix/i,
    );
    expect(screen.queryByTestId('trial-countdown-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trial-expired-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('partner-quota-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('partner-onboarding-tour-modal')).not.toBeInTheDocument();
    expect(screen.queryByText(/Seu teste grátis de 2 horas terminou/i)).not.toBeInTheDocument();

    // Menus completos da revenda preservados (inclusive CRM Sync)
    expect(screen.getByRole('link', { name: 'Meus Clientes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TVs Conectadas' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PIX & Pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Integração CRM' })).toBeInTheDocument();

    // Volta para o Master em 1 clique pelo pill da topbar
    await user.click(screen.getByTestId('topbar-context-switch'));
    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();

    // Abre revenda pelo botão do PageHeader e volta pelo botão discreto do PartnerLayout
    await user.click(screen.getByTestId('master-open-own-partner-btn'));
    expect(await screen.findByRole('heading', { name: /Início — TopFlix/i })).toBeInTheDocument();

    await user.click(screen.getByTestId('owner-back-to-master-btn'));
    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('mantém super_admin sem home_tenant_id/tenant_id redirecionado de /partner para /master, sem seletor de revenda e exibindo Painel Global', async () => {
    mockFetchRoutes({
      '/api/v1/master/overview': SAMPLE_MASTER_OVERVIEW,
      '/api/v1/master/metrics/bandwidth': { is_estimate_saved: true, by_server: [], by_reseller: [] },
      '/api/v1/master/monetization/settings': {
        master_pix_key: 'master@plataforma.com.br',
        ai_api_key_configured: true,
      },
    });

    const masterWithoutTenant: AuthUser = {
      id: 'u-master-global',
      email: 'master@plataforma.com.br',
      role: 'super_admin',
      tenant_id: null,
      home_tenant_id: null,
    };

    render(
      <MemoryRouter initialEntries={['/partner/devices']}>
        <AuthProvider initialUser={masterWithoutTenant}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();

    expect(screen.queryByTestId('sidebar-context-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('topbar-context-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('master-open-own-partner-btn')).not.toBeInTheDocument();

    expect(screen.getByText('Dono da Plataforma')).toBeInTheDocument();
    expect(screen.getByText('Painel Global')).toBeInTheDocument();
    expect(screen.queryByText('super_admin')).not.toBeInTheDocument();
    expect(screen.queryByText(/Tenant:/i)).not.toBeInTheDocument();
  });

  it('mantém reseller_owner e reseller_tech sem seletor Plataforma, bloqueados em /master e com rótulos humanos no rodapé', async () => {
    mockFetchRoutes({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 5,
        remaining_slots: 95,
      },
      '/api/v1/partner/quotas': SAMPLE_QUOTAS,
      '/api/v1/partner/overview': {
        ...SAMPLE_PARTNER_OVERVIEW,
        brand_name: 'Alfa TV',
        plan_summary: {
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 100,
          active_clients_count: 5,
          remaining_slots: 95,
        },
      },
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    const resellerOwner: AuthUser = {
      id: 'u-res-owner',
      email: 'dono@alfatv.com.br',
      role: 'reseller_owner',
      tenant_id: 'tenant-alfa',
      brand_name: 'Alfa TV',
    };

    const first = render(
      <MemoryRouter initialEntries={['/master']}>
        <AuthProvider initialUser={resellerOwner}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: /Início — Alfa TV/i })).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-context-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('topbar-context-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('owner-partner-context-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('partner-quota-bar')).toBeInTheDocument();
    expect(screen.getByText('Dono da Revenda')).toBeInTheDocument();
    expect(screen.queryByText('reseller_owner')).not.toBeInTheDocument();
    first.unmount();

    const resellerTech: AuthUser = {
      id: 'u-res-tech',
      email: 'suporte@alfatv.com.br',
      role: 'reseller_tech',
      tenant_id: 'tenant-alfa',
      brand_name: 'Alfa TV',
    };

    render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider initialUser={resellerTech}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: /Início — Alfa TV/i })).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-context-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('topbar-context-switch')).not.toBeInTheDocument();
    expect(screen.getByText('Técnico')).toBeInTheDocument();
    expect(screen.queryByText('reseller_tech')).not.toBeInTheDocument();
  });

  it('respeita deep link /partner/* no LoginPage para super_admin com home_tenant_id e vai para /master no login sem from', async () => {
    mockFetchRoutes({
      '/api/v1/master/overview': SAMPLE_MASTER_OVERVIEW,
      '/api/v1/master/metrics/bandwidth': { is_estimate_saved: true, by_server: [], by_reseller: [] },
      '/api/v1/master/monetization/settings': {
        master_pix_key: 'dono@topflix.com.br',
        ai_api_key_configured: true,
      },
      '/api/v1/partner/plan': SAMPLE_PARTNER_OVERVIEW.plan_summary,
      '/api/v1/partner/customers': [],
    });

    const masterWithHome: AuthUser = {
      id: 'u-master-home',
      email: 'dono@topflix.com.br',
      role: 'super_admin',
      tenant_id: null,
      home_tenant_id: 'tenant-topflix-1',
      brand_name: 'TopFlix',
    };

    const deepLinkRender = render(
      <MemoryRouter
        initialEntries={[{ pathname: '/login', state: { from: '/partner/customers' } }]}
      >
        <AuthProvider initialUser={masterWithHome}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: /Meus Clientes/i })).toBeInTheDocument();
    deepLinkRender.unmount();

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider initialUser={masterWithHome}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: /Visão Geral — NewLauncher Master/i }),
    ).toBeInTheDocument();
  });

  it('mostra dica de escopo Partner na aba de pareamento do App NL PIX quando super_admin acessa PartnerPixPage', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: 'pix@topflix.com.br',
        pix_key_type: 'EMAIL',
        merchant_name: 'TOPFLIX',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        use_unique_cents: true,
        support_whatsapp: '(11) 98765-4321',
        webhook_url: 'https://nossacidade.site/api/v1/webhooks/pix/topflix',
        webhook_token: 'tok-topflix-1',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments': {
        summary: { paid_count: 1, paid_total_brl: 35, pending_count: 0 },
        payments: [],
      },
      '/api/v1/partner/customers': [],
      '/api/v1/partner/quotas': null,
    });

    const masterWithHome: AuthUser = {
      id: 'u-master-pix',
      email: 'dono@topflix.com.br',
      role: 'super_admin',
      tenant_id: 'tenant-topflix-1',
      home_tenant_id: 'tenant-topflix-1',
      brand_name: 'TopFlix',
    };

    render(
      <MemoryRouter initialEntries={['/partner/pix']}>
        <AuthProvider initialUser={masterWithHome}>
          <PartnerPixPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.click(await screen.findByTestId('pix-tab-auto'));
    expect(await screen.findByTestId('partner-pix-master-scope-hint')).toHaveTextContent(
      /exclusivamente com sua revenda \(TopFlix\)/i,
    );
    expect(screen.getByTestId('pix-app-pairing-qr')).toHaveAttribute(
      'data-qr-value',
      expect.stringContaining('role=PARTNER'),
    );
  });
});
