import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '../api/client';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { MasterMonetizationAiPage } from '../pages/master/MasterMonetizationAiPage';
import { MasterCreditsPage } from '../pages/master/MasterOperationsPages';
import { PartnerInstallationsPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';
import { copyTextToClipboard, isValidEmail, parseFiniteNumber } from '../utils/format';

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

function jsonOk(data: unknown, status = 200): Response {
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
      return jsonOk(handler);
    }
    return jsonOk([]);
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('v4.3.5 — Auditoria Funcional Ponta a Ponta (Regressões Corrigidas)', () => {
  it('AuthContext.registerPartner repassa slug personalizado do LoginPage para POST /api/v1/auth/register', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/auth/register': {
        mfa_required: false,
        access_token: 'acc-slug-1',
        refresh_token: 'ref-slug-1',
        expires_in: 900,
        user: {
          id: 'u-slug-1',
          email: 'dono@supertv.com.br',
          role: 'reseller_owner',
          tenant_id: 't-slug-1',
          brand_name: 'Super TV',
        },
      },
      '/api/v1/partner/overview': {
        tenant_id: 't-slug-1',
        brand_name: 'Super TV',
        devices: { total: 0, online: 0, playing: 0, offline: 0, pending: 0, blocked: 0 },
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
    });

    render(
      <MemoryRouter initialEntries={['/login?tab=register']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/Nome da sua marca \/ revenda/i), 'Super TV');
    const slugInput = screen.getByLabelText(/Seu endereço exclusivo/i);
    await user.clear(slugInput);
    await user.type(slugInput, 'super-tv-vip');
    await user.type(screen.getByLabelText(/Seu e-mail/i), 'dono@supertv.com.br');
    await user.type(screen.getByLabelText(/Crie sua senha/i), 'SenhaSegura123');
    await user.click(screen.getByRole('button', { name: /Começar Teste Grátis de 2 Horas/i }));

    await waitFor(() => {
      const regCall = fetchSpy.mock.calls.find(
        ([url, init]) => String(url).includes('/api/v1/auth/register') && init?.method === 'POST',
      );
      expect(regCall).toBeDefined();
      const body = JSON.parse(String(regCall?.[1]?.body || '{}')) as Record<string, unknown>;
      expect(body.slug).toBe('super-tv-vip');
    });
  }, 15_000);

  it('apiClient preserva direct_apk_url/short_apk_url em getPublicCustomerInstall e normaliza valores numéricos em Upgrade Orders Partner', async () => {
    mockFetchRoutes({
      '/api/v1/public/install/482915': {
        code: '482915',
        public_url: 'https://nossacidade.site/482915',
        customer_first_name: 'Carlos',
        reseller_slug: 'alfa-tv',
        display_brand: 'Alfa TV',
        download_apk_url: 'https://nossacidade.site/downloads/newlauncher-tv-v4.3.5-release.apk',
        direct_apk_url: 'https://nossacidade.site/b/482915',
        short_apk_url: 'https://nossacidade.site/tv',
        apk_version_name: '4.3.5',
        has_tv_app_apk: true,
        theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
      },
      '/api/v1/partner/upgrade-orders/ord-str-1': {
        order: {
          id: 'ord-str-1',
          tenant_id: 't-1',
          item_code: 'CHANGE_CREDITS_3',
          item_label: 'Pacote 3 Alterações',
          base_amount_brl: '50.00',
          unique_cents: '17',
          amount_brl: '50.17',
          txid: 'NLUPG5017',
          pix_key: 'pix@teste.com',
          status: 'PENDING',
          created_at: '2026-12-04T12:00:00.000Z',
        },
      },
      '/api/v1/partner/upgrade-orders': [
        {
          id: 'ord-str-1',
          tenant_id: 't-1',
          item_code: 'CHANGE_CREDITS_3',
          item_label: 'Pacote 3 Alterações',
          base_amount_brl: '50.00',
          unique_cents: '17',
          amount_brl: '50.17',
          txid: 'NLUPG5017',
          pix_key: 'pix@teste.com',
          status: 'PENDING',
          created_at: '2026-12-04T12:00:00.000Z',
        },
      ],
    });

    const installInfo = await apiClient.getPublicCustomerInstall('482915');
    expect(installInfo.direct_apk_url).toBe('https://nossacidade.site/b/482915');
    expect(installInfo.short_apk_url).toBe('https://nossacidade.site/tv');
    expect(installInfo.apk_version_name).toBe('4.3.5');

    const orders = await apiClient.getPartnerUpgradeOrders();
    expect(orders).toHaveLength(1);
    expect(orders[0].amount_brl).toBe(50.17);
    expect(orders[0].base_amount_brl).toBe(50);
    expect(orders[0].unique_cents).toBe(17);

    const single = await apiClient.getPartnerUpgradeOrder('ord-str-1');
    expect(single.order.amount_brl).toBe(50.17);
  });

  it('MasterMonetizationAiPage preserva valores 0 ao salvar e mantém contagem real de pedidos PIX pendentes ao trocar filtro', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/master/monetization/settings': (_url, init) => {
        if (init?.method === 'PUT') {
          return jsonOk(JSON.parse(String(init.body || '{}')));
        }
        return jsonOk({
          trial_duration_hours: 2,
          trial_max_clients: 5,
          trial_ai_demo_limit: 3,
          base_plan_price_brl: 100,
          base_plan_max_clients: 100,
          extra_100_clients_price_brl: 50,
          single_change_price_brl: 20,
          pack_3_changes_price_brl: 50,
          pack_6_changes_price_brl: 90,
          ai_free_days: 7,
          ai_monthly_price_brl: 50,
          ai_free_period_cap: 150,
          ai_monthly_cap: 300,
          charge_first_pix_activation: false,
          free_tv_messages_enabled: true,
          free_remote_lock_enabled: true,
          free_cleaner_enabled: true,
          master_pix_key: 'master@pix.com.br',
          master_pix_key_type: 'EMAIL',
          master_pix_merchant_name: 'EMPRESA MASTER',
          master_pix_merchant_city: 'SAO PAULO',
          ai_provider: 'openai',
          ai_model: 'gpt-6-luna',
          ai_api_key_configured: true,
          ai_estimated_brl_per_1k_tokens: 0.02,
        });
      },
      '/api/v1/master/ai/metrics': {
        total_calls: 1,
        success_calls: 1,
        failed_calls: 0,
        total_registrations: 2,
        total_tokens: 500,
        estimated_cost_brl: 0.01,
      },
      '/api/v1/master/upgrade-orders': (url) => {
        if (url.includes('status=PAID')) {
          return jsonOk([
            {
              id: 'ord-paid',
              tenant_id: 't-paid',
              reseller_name: 'Revenda Paga',
              item_code: 'ACTIVATE_PLAN_100',
              item_label: 'Plano 100',
              base_amount_brl: 100,
              unique_cents: 1,
              amount_brl: 100.01,
              txid: 'PAID01',
              pix_key: 'master@pix.com.br',
              status: 'PAID',
              created_at: '2026-12-04T10:00:00.000Z',
            },
          ]);
        }
        return jsonOk([
          {
            id: 'ord-pend-1',
            tenant_id: 't-p1',
            reseller_name: 'Revenda Pendente 1',
            item_code: 'CHANGE_CREDITS_1',
            item_label: '1 Alteração',
            base_amount_brl: 20,
            unique_cents: 5,
            amount_brl: 20.05,
            txid: 'PEND01',
            pix_key: 'master@pix.com.br',
            status: 'PENDING',
            created_at: '2026-12-04T10:00:00.000Z',
          },
          {
            id: 'ord-pend-2',
            tenant_id: 't-p2',
            reseller_name: 'Revenda Pendente 2',
            item_code: 'CHANGE_CREDITS_3',
            item_label: '3 Alterações',
            base_amount_brl: 50,
            unique_cents: 9,
            amount_brl: 50.09,
            txid: 'PEND02',
            pix_key: 'master@pix.com.br',
            status: 'PENDING',
            created_at: '2026-12-04T11:00:00.000Z',
          },
        ]);
      },
    });

    render(<MasterMonetizationAiPage />);
    expect(await screen.findByText('Revenda Pendente 1')).toBeInTheDocument();

    // Navega para a aba Preços & Regras, zera degustação IA no Trial e dias grátis de IA e salva — não deve voltar para 3 e 7!
    await user.click(screen.getByTestId('master-monetization-tab-precos'));
    const demoInput = screen.getByLabelText(/Degustação IA no Teste 2h/i);
    const aiFreeDaysInput = screen.getByLabelText(/Dias Grátis IA \(após entrada R\$ 100\)/i);
    fireEvent.change(demoInput, { target: { value: '0' } });
    fireEvent.change(aiFreeDaysInput, { target: { value: '0' } });
    await user.click(
      screen.getByRole('button', { name: /Salvar Configurações de Monetização & IA/i }),
    );

    await waitFor(() => {
      const putCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/master/monetization/settings') && init?.method === 'PUT',
      );
      expect(putCall).toBeDefined();
      const body = JSON.parse(String(putCall?.[1]?.body || '{}')) as Record<string, unknown>;
      expect(body.trial_ai_demo_limit).toBe(0);
      expect(body.ai_free_days).toBe(0);
    });
    expect(demoInput).toHaveValue(0);
    expect(aiFreeDaysInput).toHaveValue(0);

    // Volta para a aba Pedidos PIX e muda filtro para Confirmados (PAID) -> KPI "Pedidos PIX Pendentes" deve permanecer 2 (não zerar!)
    await user.click(screen.getByTestId('master-monetization-tab-pedidos'));
    await user.click(screen.getByRole('button', { name: /^Confirmados$/i }));
    expect(await screen.findByText('Revenda Paga')).toBeInTheDocument();
    const metricsGrid = screen.getByTestId('master-ai-metrics-grid');
    expect(metricsGrid).toHaveTextContent('Pedidos PIX Pendentes');
    expect(metricsGrid).toHaveTextContent('2');
  }, 15_000);

  it('PartnerPixPage não dispara refetch nem sobrescreve chave PIX digitada ao editar texto do simulador', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: 'chave-antiga@banco.com',
        pix_key_type: 'EMAIL',
        merchant_name: 'LOJA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        use_unique_cents: true,
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments': {
        summary: { paid_count: 0, paid_total_brl: 0, pending_count: 0 },
        payments: [],
      },
      '/api/v1/partner/customers': [
        { id: 'c1', tenant_id: 't1', name: 'João Silva', status: 'ACTIVE', monthly_price_brl: 35, effective_pix_amount_brl: 35.01 },
      ],
      '/api/v1/partner/quotas': null,
    });

    render(<PartnerPixPage />);
    await user.click(await screen.findByTestId('pix-tab-config'));
    const pixKeyInput = await screen.findByLabelText(/Sua Chave PIX/i);
    await waitFor(() => {
      expect(pixKeyInput).toHaveValue('chave-antiga@banco.com');
    });

    // Usuário começa a alterar a chave PIX antes de testar o simulador
    await user.clear(pixKeyInput);
    await user.type(pixKeyInput, 'nova-chave@banco.com');
    const callsBeforeSim = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/api/v1/partner/pix-config'),
    ).length;

    // Vai para a aba de Baixa Automática e edita o texto do simulador
    await user.click(screen.getByTestId('pix-tab-auto'));
    const simInput = screen.getByLabelText(/Texto da notificação do banco/i);
    await user.type(simInput, ' teste');

    // Não deve disparar novo GET pix-config nem apagar a chave editada ao voltar para a aba de configuração!
    expect(
      fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/v1/partner/pix-config')).length,
    ).toBe(callsBeforeSim);
    await user.click(screen.getByTestId('pix-tab-config'));
    expect(screen.getByLabelText(/Sua Chave PIX/i)).toHaveValue('nova-chave@banco.com');
  }, 15_000);

  it('PartnerInstallationsPage e MasterCreditsPage não refazem fetch ao trocar item selecionado no select', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/installation-jobs': [],
      '/api/v1/partner/customers': [
        { id: 'c1', tenant_id: 't1', name: 'Cliente Um', status: 'ACTIVE' },
        { id: 'c2', tenant_id: 't1', name: 'Cliente Dois', status: 'ACTIVE' },
      ],
      '/api/v1/master/resellers': [
        { id: 'r1', tenant_id: 'r1', slug: 'rev1', name: 'Revenda 1', status: 'ACTIVE', credit_balance: 10, unit_price_cents: 1000 },
        { id: 'r2', tenant_id: 'r2', slug: 'rev2', name: 'Revenda 2', status: 'ACTIVE', credit_balance: 20, unit_price_cents: 1000 },
      ],
    });

    const { unmount } = render(<PartnerInstallationsPage />);
    const custSelect = await screen.findByLabelText(/^Cliente$/i);
    await waitFor(() => expect(custSelect).toHaveValue('c1'));
    const partnerCallsBefore = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/api/v1/partner/installation-jobs'),
    ).length;

    await user.selectOptions(custSelect, 'c2');
    expect(custSelect).toHaveValue('c2');
    expect(
      fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/v1/partner/installation-jobs'))
        .length,
    ).toBe(partnerCallsBefore);
    unmount();

    render(<MasterCreditsPage />);
    const resSelect = await screen.findByLabelText(/Revendedor \(Tenant\)/i);
    await waitFor(() => expect(resSelect).toHaveValue('r1'));
    const masterCallsBefore = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/api/v1/master/resellers'),
    ).length;

    await user.selectOptions(resSelect, 'r2');
    expect(resSelect).toHaveValue('r2');
    expect(
      fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/v1/master/resellers')).length,
    ).toBe(masterCallsBefore);
  }, 15_000);

  it('PartnerWhiteLabelPage valida campos obrigatórios no botão Salvar como Nova Versão', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/profiles': [
        {
          id: 'p1',
          tenant_id: 't1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema 1',
          version: 1,
          display_brand: 'Marca 1',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          is_active: true,
        },
      ],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
      '/api/v1/partner/quotas': null,
    });

    render(<PartnerWhiteLabelPage />);
    const brandInput = await screen.findByLabelText(/Nome exibido na TV/i);
    await user.clear(brandInput);
    await user.click(screen.getByRole('button', { name: /Salvar como Nova Versão/i }));

    expect(
      await screen.findByText(/Preencha o nome exibido na TV, o texto do botão principal e o nome do tema/i),
    ).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) => String(u).includes('/api/v1/partner/profiles') && init?.method === 'POST',
      ),
    ).toBe(false);
  }, 15_000);

  it('helpers compartilhados parseFiniteNumber, isValidEmail e copyTextToClipboard operam com segurança', async () => {
    expect(parseFiniteNumber('0', 7, { min: 0, integer: true })).toBe(0);
    expect(parseFiniteNumber('0,00', 35, { min: 0 })).toBe(0);
    expect(parseFiniteNumber('12,50', 35, { min: 0 })).toBe(12.5);
    expect(parseFiniteNumber('', 7, { min: 0 })).toBe(7);
    expect(parseFiniteNumber('abc', 7, { min: 0 })).toBe(7);
    expect(parseFiniteNumber('-5', 7, { min: 0 })).toBe(0);

    expect(isValidEmail('usuario@dominio.com.br')).toBe(true);
    expect(isValidEmail('a@.')).toBe(false);
    expect(isValidEmail('sem-arroba.com')).toBe(false);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    expect(await copyTextToClipboard('texto-teste')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('texto-teste');
  });
});
