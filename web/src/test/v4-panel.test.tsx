import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  ApiClientError,
  isUpgradeRequiredError,
  normalizeMasterAiMetrics,
  normalizePartnerQuotaSummary,
  suggestUpgradeItemFromError,
} from '../api/client';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { PartnerQuotaBar } from '../components/PartnerQuotaBar';
import { TvLauncherPreview16x9 } from '../components/TvLauncherPreview16x9';
import { UpgradePixModal } from '../components/UpgradePixModal';
import { MasterMonetizationAiPage } from '../pages/master/MasterMonetizationAiPage';
import { MasterResellersPage } from '../pages/master/MasterResellersPage';
import { PartnerAppsPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';
import type { AuthUser, PartnerQuotaSummary } from '../types/api';

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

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
      return new Response(JSON.stringify({ success: true, data: handler }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ success: true, data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

const SAMPLE_QUOTAS_ACTIVE: PartnerQuotaSummary = {
  tenant_id: 'tenant-v4-1',
  billing_mode: 'FIXED_PLAN',
  is_trial: false,
  plan_name: 'Plano Fixo 100 Clientes',
  plan_price_brl: 100,
  max_clients: 100,
  active_clients_count: 14,
  remaining_slots: 86,
  change_credits: 2,
  free_image_quota_total: 1,
  free_image_quota_used: 0,
  free_image_remaining: 1,
  free_app_quota_total: 1,
  free_app_quota_used: 0,
  free_app_remaining: 1,
  free_pix_quota_total: 1,
  free_pix_quota_used: 0,
  free_pix_remaining: 1,
  ai: {
    status: 'FREE_TRIAL_7D',
    allowed: true,
    days_remaining: 6,
    demo_used: 0,
    demo_limit: 3,
    cycle_used: 4,
    cycle_cap: 150,
    total_registrations: 4,
    badge_text: 'IA Grátis: faltam 6 dias — você já cadastrou 4 clientes com IA',
    monthly_price_brl: 50,
  },
  prices: {
    base_plan_price_brl: 100,
    single_change_price_brl: 20,
    pack_3_changes_price_brl: 50,
    pack_6_changes_price_brl: 90,
    ai_monthly_price_brl: 50,
    extra_100_clients_price_brl: 50,
    ai_free_days: 7,
  },
};

describe('v4.0 — 1. Painel Master: Aba Monetização & IA + Pedidos PIX + Botões 1-Clique em Revendedores', () => {
  it('renderiza rota /master/monetization com chave mascarada, auto-sugestão OpenRouter, Testar Conexão, métricas, preços e confirmação 1-clique de pedido PIX', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchRoutes({
      '/api/v1/master/monetization/settings': (_url, init) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body || '{}'));
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                ...body,
                ai_api_key_configured: true,
                ai_api_key_mask: 'sk-...9876',
                master_pix_webhook_url: 'https://api.newlauncher.test/api/v1/webhooks/pix-master',
                master_pix_webhook_token: 'tok-master-v4',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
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
              master_pix_key: '+5511999990000',
              master_pix_key_type: 'PHONE',
              master_pix_merchant_name: 'NEWLAUNCHER MASTER',
              master_pix_merchant_city: 'SAO PAULO',
              master_pix_webhook_url: 'https://api.newlauncher.test/api/v1/webhooks/pix-master',
              master_pix_webhook_token: 'tok-master-v4',
              ai_provider: 'openai',
              ai_model: 'gpt-6-luna',
              ai_api_key_configured: true,
              ai_api_key_mask: 'sk-...1234',
              ai_estimated_brl_per_1k_tokens: 0.02,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      '/api/v1/master/ai/metrics': {
        total_calls: 28,
        success_calls: 27,
        failed_calls: 1,
        total_registrations: 64,
        total_tokens: 45200,
        estimated_cost_brl: 0.91,
      },
      '/api/v1/master/ai/test-connection': {
        ok: true,
        provider: 'openrouter',
        model: 'openai/gpt-6-luna',
        latency_ms: 312,
        message: 'Conexão validada com GPT-6 Luna via OpenRouter!',
      },
      '/api/v1/master/upgrade-orders/ord-1/confirm': {
        order: { id: 'ord-1', status: 'PAID' },
      },
      '/api/v1/master/upgrade-orders': [
        {
          id: 'ord-1',
          tenant_id: 'tenant-alfa',
          reseller_name: 'Revenda Alfa TV',
          reseller_slug: 'alfa-tv',
          item_code: 'CHANGE_CREDITS_3',
          item_label: 'Pacote 3 Alterações',
          base_amount_brl: 50,
          unique_cents: 17,
          amount_brl: 50.17,
          txid: 'NLUPG001',
          pix_key: '+5511999990000',
          status: 'PENDING',
          created_at: '2026-11-28T10:00:00.000Z',
        },
      ],
    });

    const masterUser: AuthUser = {
      id: 'u-master-v4',
      email: 'master@newlauncher.com.br',
      role: 'super_admin',
      tenant_id: null,
    };

    render(
      <MemoryRouter initialEntries={['/master/monetization']}>
        <AuthProvider initialUser={masterUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: /Monetização, PIX Master & IA GPT-6 Luna/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('master-ai-metrics-grid')).toHaveTextContent('64');
      expect(screen.getByTestId('master-ai-metrics-grid')).toHaveTextContent('45.200');
    });

    // Aba IA & Chave PIX Master: chave mascarada, auto-sugestão OpenRouter, Testar Conexão e Salvar
    await user.click(screen.getByTestId('master-monetization-tab-ia-pix'));
    expect(await screen.findByText(/Configurada \(sk-\.\.\.1234\)/i)).toBeInTheDocument();

    // Troca provedor OpenAI -> OpenRouter e valida auto-sugestão de modelo openai/gpt-6-luna
    await user.selectOptions(screen.getByLabelText(/Provedor de IA/i), 'openrouter');
    expect(screen.getByLabelText(/Modelo IA/i)).toHaveValue('openai/gpt-6-luna');

    // Testar Conexão IA
    await user.click(screen.getByRole('button', { name: /Testar Conexão/i }));
    expect(await screen.findByTestId('master-ai-test-result')).toHaveTextContent(/312 ms/i);

    // Salvar configurações
    await user.click(
      screen.getByRole('button', { name: /Salvar Configurações de Monetização & IA/i }),
    );
    await waitFor(() => {
      const putCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/master/monetization/settings') && init?.method === 'PUT',
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.[1]?.body || '{}')).ai_provider).toBe('openrouter');
    });

    // Aba Preços & Regras: valida valores dinâmicos carregados
    await user.click(screen.getByTestId('master-monetization-tab-precos'));
    expect(screen.getByLabelText(/Entrada Fixa \(R\$\)/i)).toHaveValue('100');

    // Volta para aba Pedidos PIX e confirma PIX em 1 clique no pedido pendente
    await user.click(screen.getByTestId('master-monetization-tab-pedidos'));
    expect(await screen.findByText('Revenda Alfa TV')).toBeInTheDocument();
    expect(screen.getByText(/50,17/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Confirmar PIX e Liberar/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/master/upgrade-orders/ord-1/confirm'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  }, 25_000);

  it('exibe resumo visual de cotas em MasterResellersPage e executa botões rápidos de 1 clique via quota-action', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchRoutes({
      '/api/v1/master/resellers/res-v4/quota-action': {
        message: 'Ação executada com sucesso!',
      },
      '/api/v1/master/resellers': [
        {
          id: 'res-v4',
          tenant_id: 'res-v4',
          slug: 'revenda-v4',
          name: 'Revenda Top TV',
          brand_name: 'Top TV',
          status: 'ACTIVE',
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 100,
          customers_count: 22,
          credit_balance: 0,
          unit_price_cents: 0,
          quota_summary: SAMPLE_QUOTAS_ACTIVE,
        },
      ],
    });

    render(<MasterResellersPage />);
    expect(await screen.findByText('Revenda Top TV')).toBeInTheDocument();
    expect(screen.getByText(/Imagem grátis:/i)).toBeInTheDocument();
    expect(screen.getByText(/Créditos de alteração:/i)).toBeInTheDocument();
    expect(
      screen.getByText(/IA Grátis: faltam 6 dias — você já cadastrou 4 clientes com IA/i),
    ).toBeInTheDocument();

    const quickClicks: Array<{ label: RegExp; expectedBody: string }> = [
      { label: /Dar \+1 Crédito Cortesia/i, expectedBody: '"credits_amount":1' },
      { label: /^\+3 Créditos$/i, expectedBody: '"credits_amount":3' },
      { label: /^\+6 Créditos$/i, expectedBody: '"credits_amount":6' },
      { label: /Liberar IA \+30 dias/i, expectedBody: '"GRANT_AI_30_DAYS"' },
      { label: /^\+100 Clientes$/i, expectedBody: '"ADD_100_CLIENTS"' },
    ];

    for (const item of quickClicks) {
      await user.click(screen.getByTestId('reseller-actions-res-v4'));
      await user.click(screen.getByRole('menuitem', { name: item.label }));
      await waitFor(() => {
        const call = fetchSpy.mock.calls.find(
          ([url, init]) =>
            String(url).includes('/api/v1/master/resellers/res-v4/quota-action') &&
            init?.method === 'POST' &&
            String(init.body).includes(item.expectedBody),
        );
        expect(call).toBeDefined();
      });
    }
  }, 15_000);
});

describe('v4.0 — 2. PartnerQuotaBar e UpgradePixModal (QR Code PIX real + polling até PAID)', () => {
  it('renderiza PartnerQuotaBar compacto, abre UpgradePixModal, gera QR Code com centavos únicos e conclui polling quando PAID', async () => {
    const user = userEvent.setup();
    const onOpenUpgrade = vi.fn();
    const onOrderPaid = vi.fn();

    render(<PartnerQuotaBar quotas={SAMPLE_QUOTAS_ACTIVE} onOpenUpgrade={onOpenUpgrade} />);
    const bar = screen.getByTestId('partner-quota-bar');
    expect(bar).toHaveTextContent(/Imagem grátis: 1\/1/i);
    expect(bar).toHaveTextContent(/App grátis: 1\/1/i);
    expect(bar).toHaveTextContent(/Créditos: 2/i);
    expect(bar).toHaveTextContent(/IA GPT-6 Luna: 6 dias/i);
    await user.click(screen.getByRole('button', { name: /Recarregar \/ Liberar/i }));
    expect(onOpenUpgrade).toHaveBeenCalledTimes(1);

    // Testa UpgradePixModal gerando pedido CHANGE_CREDITS_6 (R$ 90 — economize R$ 30) e confirmando PAID
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/upgrade-orders/ord-pix-90': {
        order: {
          id: 'ord-pix-90',
          tenant_id: 'tenant-v4-1',
          item_code: 'CHANGE_CREDITS_6',
          item_label: 'Pacote 6 Alterações',
          base_amount_brl: 90,
          unique_cents: 42,
          amount_brl: 90.42,
          txid: 'NLUPG090',
          pix_key: '+5511999990000',
          brcode_payload:
            '00020126360014BR.GOV.BCB.PIX0114+5511999990000520400005303986540590.425802BR5911NEWLAUNCHER6009SAO PAULO62110507NLUPG906304ABCD',
          status: 'PAID',
          created_at: '2026-11-28T10:00:00.000Z',
        },
        quotas: { ...SAMPLE_QUOTAS_ACTIVE, change_credits: 8 },
      },
      '/api/v1/partner/upgrade-orders': {
        id: 'ord-pix-90',
        tenant_id: 'tenant-v4-1',
        item_code: 'CHANGE_CREDITS_6',
        item_label: 'Pacote 6 Alterações',
        base_amount_brl: 90,
        unique_cents: 42,
        amount_brl: 90.42,
        txid: 'NLUPG090',
        pix_key: '+5511999990000',
        brcode_payload:
          '00020126360014BR.GOV.BCB.PIX0114+5511999990000520400005303986540590.425802BR5911NEWLAUNCHER6009SAO PAULO62110507NLUPG906304ABCD',
        status: 'PENDING',
        created_at: '2026-11-28T10:00:00.000Z',
      },
    });

    render(
      <UpgradePixModal
        open
        onClose={() => {}}
        quotas={SAMPLE_QUOTAS_ACTIVE}
        blockedFeature="Alteração White Label"
        blockedReason="Você precisa de créditos de alteração para publicar uma nova imagem."
        defaultItemCode="CHANGE_CREDITS_3"
        onOrderPaid={onOrderPaid}
      />,
    );

    expect(screen.getByTestId('upgrade-pkg-CHANGE_CREDITS_3')).toHaveTextContent(/Economize R\$ 10/i);
    expect(screen.getByTestId('upgrade-pkg-CHANGE_CREDITS_6')).toHaveTextContent(/Economize R\$ 30/i);

    await user.click(screen.getByTestId('upgrade-pkg-CHANGE_CREDITS_6'));
    await user.click(screen.getByRole('button', { name: /Gerar QR Code PIX/i }));

    expect(await screen.findByTestId('upgrade-pix-qrcode-panel')).toBeInTheDocument();
    expect(screen.getByTestId('upgrade-pix-exact-amount')).toHaveTextContent(/90,42/);
    expect(screen.getByTestId('nl-qrcode-svg')).toHaveAttribute(
      'data-qr-value',
      expect.stringContaining('BR.GOV.BCB.PIX'),
    );

    await user.click(screen.getByRole('button', { name: /Copiar código PIX/i }));
    expect(screen.getByRole('button', { name: /Código PIX copiado!/i })).toBeInTheDocument();

    // Verifica confirmação PAID e callback de atualização imediata de cotas
    await user.click(screen.getByRole('button', { name: /Verificar agora/i }));
    expect(await screen.findByTestId('upgrade-pix-paid-banner')).toHaveTextContent(
      /Pagamento PIX confirmado com sucesso/i,
    );
    expect(onOrderPaid).toHaveBeenCalledWith(expect.objectContaining({ change_credits: 8 }));
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/partner/upgrade-orders/ord-pix-90'),
      expect.anything(),
    );
  }, 15_000);
});

describe('v4.0 — 3. Blindagem #2 no White Label + Integração 402 em PIX e Apps', () => {
  it('exibe modal de confirmação antes de debitar cota grátis/crédito no PartnerWhiteLabelPage e abre UpgradePixModal quando saldo insuficiente', async () => {
    const user = userEvent.setup();
    let previewShouldBlock = false;
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/white-label/preview-cost': () =>
        new Response(
          JSON.stringify({
            success: true,
            data: previewShouldBlock
              ? {
                  image_changed: true,
                  app_changed: false,
                  free_image_will_be_used: false,
                  free_app_will_be_used: false,
                  credits_required: 1,
                  current_credits: 0,
                  has_enough_quota: false,
                  missing_credits: 1,
                  confirmation_message: 'Saldo de créditos insuficiente para trocar imagem.',
                  suggested_item_code: 'CHANGE_CREDITS_1',
                }
              : {
                  image_changed: true,
                  app_changed: false,
                  free_image_will_be_used: true,
                  free_app_will_be_used: false,
                  credits_required: 0,
                  current_credits: 2,
                  has_enough_quota: true,
                  missing_credits: 0,
                  confirmation_message: 'Esta publicação usará sua 1 imagem grátis inclusa.',
                },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      '/api/v1/partner/profiles/prof-1': { id: 'prof-1', version: 2, is_active: true },
      '/api/v1/partner/profiles': [
        {
          id: 'prof-1',
          tenant_id: 'tenant-v4-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema Padrão',
          version: 1,
          display_brand: 'Minha TV',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          is_active: true,
        },
      ],
      '/api/v1/partner/quotas': SAMPLE_QUOTAS_ACTIVE,
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    render(<PartnerWhiteLabelPage />);
    expect(await screen.findByLabelText(/Nome exibido na TV/i)).toHaveValue('Minha TV');
    // Preserva '' ("UniTV — Padrão da TV") quando perfil não tem tv_app_package definido (evita falso-positivo app_changed=true)
    expect(screen.getByLabelText(/App Principal da TV/i)).toHaveValue('');

    // Cenário A: exige confirmação antes de debitar cota grátis (NÃO chama PATCH antes de confirmar!)
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));
    expect(await screen.findByTestId('whitelabel-confirm-cost-modal')).toHaveTextContent(
      /Usar sua 1 imagem grátis inclusa/i,
    );
    const previewCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).includes('/api/v1/partner/white-label/preview-cost'),
    );
    expect(previewCall).toBeDefined();
    expect(JSON.parse(String(previewCall?.[1]?.body || '{}')).tv_app_package).toBeNull();
    expect(
      fetchSpy.mock.calls.some(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-1') && init?.method === 'PATCH',
      ),
    ).toBe(false);

    // Confirma publicação e aguarda término do reload para reabilitar o botão
    await user.click(screen.getByRole('button', { name: /Confirmar e Publicar nas TVs/i }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(
          ([url, init]) =>
            String(url).includes('/api/v1/partner/profiles/prof-1') && init?.method === 'PATCH',
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Publicar nas TVs/i })).not.toBeDisabled();
    });

    // Cenário B: sem cota/crédito abre UpgradePixModal automaticamente
    previewShouldBlock = true;
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));
    expect(await screen.findByTestId('upgrade-pix-modal')).toHaveTextContent(
      /Saldo de créditos insuficiente para trocar imagem/i,
    );
  }, 25_000);

  it('abre UpgradePixModal automaticamente em PartnerPixPage e PartnerAppsPage quando backend retorna HTTP 402', async () => {
    const user = userEvent.setup();
    mockFetchRoutes({
      '/api/v1/partner/quotas': { ...SAMPLE_QUOTAS_ACTIVE, change_credits: 0, free_pix_remaining: 0, free_app_remaining: 0 },
      '/api/v1/partner/pix-config': (_url, init) => {
        if (init?.method === 'PUT') {
          return new Response(
            JSON.stringify({
              success: false,
              error: {
                code: 'INSUFFICIENT_CHANGE_CREDITS',
                message: 'Trocar chave PIX exige 1 crédito de alteração.',
              },
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              enabled: true,
              pix_key: '+5511999990000',
              pix_key_type: 'PHONE',
              merchant_name: 'TV',
              merchant_city: 'SAO PAULO',
              default_amount_brl: 35,
              show_pix_on_tv: true,
              support_whatsapp: '11999990000',
              auto_unlock_on_payment: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      '/api/v1/partner/payments': { summary: { paid_count: 0, paid_total_brl: 0, pending_count: 0 }, payments: [] },
      '/api/v1/partner/customers': [],
      '/api/v1/partner/applications/quick-upload': () =>
        new Response(
          JSON.stringify({
            success: false,
            error: {
              code: 'INSUFFICIENT_CHANGE_CREDITS',
              message: 'Envio de novo APK exige 1 crédito de alteração.',
            },
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        ),
      '/api/v1/partner/applications': [],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
    });

    const { unmount } = render(<PartnerPixPage />);
    await user.click(await screen.findByTestId('pix-tab-config'));
    expect(await screen.findByLabelText(/Sua Chave PIX/i)).toHaveValue('+5511999990000');
    await user.click(screen.getByRole('button', { name: /Salvar Configuração PIX/i }));
    expect(await screen.findByTestId('upgrade-pix-modal')).toHaveTextContent(
      /Trocar chave PIX exige 1 crédito de alteração/i,
    );
    unmount();

    render(<PartnerAppsPage />);
    const addBtns = await screen.findAllByRole('button', {
      name: /Adicionar Aplicativo \(APK Direto\)/i,
    });
    await user.click(addBtns[0]);
    const fileInput = screen.getByLabelText(/Selecionar arquivo APK direto/i);
    fireEvent.change(fileInput, {
      target: {
        files: [new File(['PK\x03\x04'], 'app-novo.apk', { type: 'application/vnd.android.package-archive' })],
      },
    });
    await user.click(screen.getByRole('button', { name: /Enviar APK em 1 Clique/i }));
    expect(await screen.findByTestId('upgrade-pix-modal')).toHaveTextContent(
      /Envio de novo APK exige 1 crédito de alteração/i,
    );
  }, 15_000);
});

describe('v4.0 — 4. Cadastro Inteligente por IA GPT-6 Luna (Foto em lote + Voz/Áudio + Revisão Editável)', () => {
  it('executa fluxo de Foto em lote com tabela editável e fluxo de Áudio/Voz com cartão editável antes de gravar', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/quotas': SAMPLE_QUOTAS_ACTIVE,
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 14,
        remaining_slots: 86,
      },
      '/api/v1/partner/customers/bulk': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              created_count: Array.isArray(body.customers) ? body.customers.length : 1,
              customers: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      '/api/v1/partner/customers': [],
      '/api/v1/partner/ai/transcribe': {
        transcript_text: 'Cadastrar cliente Pedro Lima telefone 11 97777-8888 vence dia 15 valor 40 reais',
      },
      '/api/v1/partner/ai/parse-customers': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.mode === 'PHOTO') {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                customers: [
                  {
                    full_name: 'Ana Costa',
                    phone: '(11) 98888-1111',
                    due_day: 10,
                    monthly_fee_cents: 3500,
                    app_username: 'ana10',
                    app_password: '123',
                    confidence: 0.95,
                  },
                  {
                    full_name: 'Bruno Dias',
                    phone: '(11) 98888-2222',
                    due_day: 20,
                    monthly_fee_cents: 4000,
                    app_username: 'bruno20',
                    app_password: '456',
                    confidence: 0.7,
                  },
                ],
                usage: { total_tokens: 480 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              customers: [
                {
                  full_name: 'Pedro Lima',
                  phone: '(11) 97777-8888',
                  due_day: 15,
                  monthly_fee_cents: 4000,
                  confidence: 0.92,
                },
              ],
              usage: { total_tokens: 220 },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    render(<PartnerCustomersPage />);

    // Badge IA com dias restantes e contador
    expect(await screen.findByTestId('customers-ai-status-banner')).toHaveTextContent(
      /IA Grátis: faltam 6 dias — você já cadastrou 4 clientes com IA/i,
    );

    // 1. Fluxo Foto em lote (2 clientes -> tabela editável)
    await user.click(screen.getByTestId('open-ai-import-btn'));
    const photoInput = screen.getByLabelText(/Escolher imagem ou print para cadastro por IA/i);
    fireEvent.change(photoInput, {
      target: { files: [new File(['fake-jpeg'], 'caderno.jpg', { type: 'image/jpeg' })] },
    });

    const analyzeBtn = await screen.findByRole('button', { name: /Analisar Foto com GPT-6 Luna/i });
    await waitFor(() => expect(analyzeBtn).not.toBeDisabled());
    await user.click(analyzeBtn);

    expect(await screen.findByTestId('ai-batch-review-table')).toBeInTheDocument();
    expect(screen.getByLabelText(/Nome do cliente 1/i)).toHaveValue('Ana Costa');
    expect(screen.getByLabelText(/Nome do cliente 2/i)).toHaveValue('Bruno Dias');

    await user.click(screen.getByRole('button', { name: /Importar 2 Clientes Selecionados/i }));
    await waitFor(() => {
      const bulkCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/customers/bulk') &&
          init?.method === 'POST' &&
          String(init.body).includes('"AI_PHOTO"'),
      );
      expect(bulkCall).toBeDefined();
      expect(JSON.parse(String(bulkCall?.[1]?.body || '{}')).customers).toHaveLength(2);
    });

    // 2. Fluxo Voz / Áudio (transcribe -> 1 cliente -> cartão editável -> bulk AI_VOICE)
    await user.click(screen.getByTestId('open-ai-import-btn'));
    await user.click(screen.getByRole('tab', { name: /Fala \/ Microfone/i }));
    const audioInput = screen.getByLabelText(/Enviar arquivo de áudio para transcrição por IA/i);
    fireEvent.change(audioInput, {
      target: { files: [new File(['ogg-audio'], 'whatsapp.ogg', { type: 'audio/ogg' })] },
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/Transcrição ao vivo ou texto colado/i)).toHaveValue(
        'Cadastrar cliente Pedro Lima telefone 11 97777-8888 vence dia 15 valor 40 reais',
      );
    });

    await user.click(screen.getByRole('button', { name: /Extrair Clientes com GPT-6 Luna/i }));
    expect(await screen.findByTestId('ai-single-review-card')).toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo/i)).toHaveValue('Pedro Lima');

    await user.click(screen.getByRole('button', { name: /Confirmar e Cadastrar 1 Cliente/i }));
    await waitFor(() => {
      const bulkVoice = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/customers/bulk') &&
          init?.method === 'POST' &&
          String(init.body).includes('"AI_VOICE"'),
      );
      expect(bulkVoice).toBeDefined();
    });
  }, 20_000);
});

describe('v4.0 — 5. Prévia 16:9 Cinema 4K & Obsidian Glass (HUD, 62/38, Dock, Trava PIX)', () => {
  it('renderiza HUD semântico, ponto pulsante apenas quando conectado, zona branca QR, micro-etiquetas no dock e modo Trava PIX em tela cheia', () => {
    const { rerender } = render(
      <TvLauncherPreview16x9
        profile={{
          display_brand: 'Obsidian TV 4K',
          primary_button_label: 'Assistir TV',
          tv_app_package: 'com.global.unitviptv',
          support_whatsapp: '(11) 99999-8888',
          show_due_date_on_tv: true,
          show_pix_on_tv: true,
        }}
        deviceStatus="ONLINE"
        vpnStatus="ACTIVE"
        dueDateLabel="Vencimento: Dia 15"
        dueStatus="DUE_SOON"
        interactiveCarousel
      />,
    );

    const frame = screen.getByTestId('tv-launcher-preview-16x9');
    expect(frame).toHaveAttribute('data-cinema-mode', 'home');
    expect(screen.getByTestId('tv-due-date-pill')).toHaveAttribute('data-due-status', 'DUE_SOON');
    expect(screen.getByTestId('tv-network-pill')).toHaveTextContent('VPN Própria Ativa');
    expect(screen.getByTestId('tv-network-pill').querySelector('.nl-tv-pulse-dot')).not.toBeNull();
    expect(screen.getByTestId('tv-carousel-qr-frame')).toBeInTheDocument();
    expect(screen.getByTestId('tv-front-shortcuts')).toHaveTextContent('Internet direta');
    expect(screen.getByTestId('tv-front-shortcuts')).toHaveTextContent('Protegida');
    expect(screen.getByTestId('tv-front-shortcuts')).toHaveTextContent('Acesso rápido');

    // Estado Offline não exibe ponto pulsante
    rerender(
      <TvLauncherPreview16x9
        profile={{ display_brand: 'Obsidian TV 4K' }}
        deviceStatus="OFFLINE"
        vpnStatus="OFF"
      />,
    );
    expect(screen.getByTestId('tv-network-pill').querySelector('.nl-tv-pulse-dot')).toBeNull();

    // Estado Trava PIX Premium em tela cheia
    rerender(
      <TvLauncherPreview16x9
        profile={{ display_brand: 'Obsidian TV 4K', support_whatsapp: '(11) 99999-8888' }}
        locked
        dueStatus="OVERDUE"
        lockAmountLabel="R$ 35,02"
      />,
    );
    expect(screen.getByTestId('tv-launcher-preview-16x9')).toHaveAttribute('data-cinema-mode', 'locked');
    expect(screen.getByTestId('tv-lock-screen')).toHaveTextContent(/ACESSO SUSPENSO/i);
    expect(screen.getByTestId('tv-lock-screen')).toHaveTextContent(/R\$ 35,02/);
    expect(screen.getByTestId('tv-lock-qr-frame')).toBeInTheDocument();
  });
});

describe('v4.0 — 6. Higiene Visual (Zero Emojis nos Novos Componentes)', () => {
  it('não renderiza emojis decorativos na barra de cotas nem na tela Master Monetização & IA', async () => {
    mockFetchRoutes({
      '/api/v1/master/monetization/settings': {
        ai_provider: 'openai',
        ai_model: 'gpt-6-luna',
        ai_api_key_configured: false,
      },
      '/api/v1/master/ai/metrics': { total_calls: 0, total_registrations: 0, total_tokens: 0, estimated_cost_brl: 0 },
      '/api/v1/master/upgrade-orders': [],
    });

    const { container } = render(
      <>
        <PartnerQuotaBar quotas={SAMPLE_QUOTAS_ACTIVE} onOpenUpgrade={() => {}} />
        <MasterMonetizationAiPage />
      </>,
    );
    await screen.findByRole('heading', { name: /Monetização, PIX Master & IA GPT-6 Luna/i });
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(container.textContent || '')).toBe(false);
  });

  it('normaliza 1:1 o contrato aninhado oficial do backend para PartnerQuotaSummary e MasterAiMetrics', () => {
    const normalizedQuotas = normalizePartnerQuotaSummary({
      tenant_id: 't-backend',
      billing_mode: 'FIXED_PLAN',
      is_trial: false,
      clients: { active: 12, max: 100, remaining: 88 },
      free_quotas: {
        image: { total: 1, used: 0, remaining: 1 },
        app: { total: 1, used: 1, remaining: 0 },
        pix: { total: 1, used: 0, remaining: 1 },
      },
      change_credits: 3,
      ai: {
        status: 'EXPIRED_LOCKED',
        allowed: false,
        days_remaining: 0,
        demo_used: 0,
        demo_limit: 3,
        cycle_used: 15,
        cycle_cap: 150,
        total_registrations: 15,
        badge_text: 'IA bloqueada — Liberar +30 dias R$ 50',
        lock_reason: 'Período grátis de 7 dias encerrado.',
      },
      pricing: {
        base_plan_price_brl: 100,
        single_change_price_brl: 20,
        pack_3_changes_price_brl: 50,
        pack_6_changes_price_brl: 90,
        ai_monthly_price_brl: 50,
        extra_100_clients_price_brl: 50,
        ai_free_days: 7,
        charge_first_pix_activation: false,
      },
    });

    expect(normalizedQuotas).toBeDefined();
    expect(normalizedQuotas?.active_clients_count).toBe(12);
    expect(normalizedQuotas?.max_clients).toBe(100);
    expect(normalizedQuotas?.free_image_remaining).toBe(1);
    expect(normalizedQuotas?.free_app_remaining).toBe(0);
    expect(normalizedQuotas?.change_credits).toBe(3);
    expect(normalizedQuotas?.ai.allowed).toBe(false);
    expect(normalizedQuotas?.ai.blocked_reason).toBe('Período grátis de 7 dias encerrado.');
    expect(normalizedQuotas?.prices?.pack_6_changes_price_brl).toBe(90);

    const normalizedMetrics = normalizeMasterAiMetrics({
      total_calls: 10,
      successful_calls: 9,
      failed_calls: 1,
      total_ai_registrations: 24,
      total_tokens: 18500,
      total_estimated_cost_brl: 0.37,
    });
    expect(normalizedMetrics.success_calls).toBe(9);
    expect(normalizedMetrics.total_registrations).toBe(24);
    expect(normalizedMetrics.estimated_cost_brl).toBe(0.37);

    // Paridade exata de erro anti-abuso de ciclo da IA (AI_CYCLE_CAP_REACHED)
    const cycleCapErr = new ApiClientError('Limite do ciclo atingido', 402, 'AI_CYCLE_CAP_REACHED');
    expect(isUpgradeRequiredError(cycleCapErr)).toBe(true);
    expect(suggestUpgradeItemFromError(cycleCapErr)).toBe('AI_30_DAYS');
  });
});
