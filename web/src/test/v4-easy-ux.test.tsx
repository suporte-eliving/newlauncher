import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { CustomerQuickLinkModal } from '../components/CustomerQuickLinkModal';
import {
  PARTNER_TOUR_STORAGE_KEY,
  PartnerOnboardingTourModal,
} from '../components/PartnerOnboardingTourModal';
import { PartnerAppsPage, PartnerSupportPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import type { AuthUser } from '../types/api';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function ensureLocalStorage(): Storage {
  if (typeof window.localStorage?.getItem === 'function') {
    return window.localStorage;
  }
  const mem = createMemoryStorage();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    writable: true,
    value: mem,
  });
  return mem;
}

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

describe('NewLauncher v4.1 — Easy UX (nossacidade.site/CODIGO, Tutorial Interativo, Popups e Painel Simples)', () => {
  beforeEach(() => {
    ensureLocalStorage().clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    ensureLocalStorage().clear();
    if (typeof window.sessionStorage?.clear === 'function') {
      window.sessionStorage.clear();
    }
  });

  it('renderiza CustomerInstallPage em /482915 com botão gigante de download, código copiável, imagem guia e zero emojis', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchSpy = mockFetchRoutes({
      '/api/v1/public/install/482915': {
        code: '482915',
        public_url: 'https://nossacidade.site/482915',
        customer_first_name: 'João',
        reseller_slug: 'alfa-tv',
        display_brand: 'Alfa TV HD',
        logo_url: null,
        support_whatsapp: '(11) 98888-7777',
        whatsapp_url: 'https://wa.me/5511988887777',
        download_apk_url: 'https://media.nossacidade.site/releases/newlauncher-tv-v4.1.0-release.apk',
        apk_version_name: '4.1.0',
        tv_app_name: 'UniTV VIP',
        has_tv_app_apk: true,
        theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
      },
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/482915']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    const page = await screen.findByTestId('customer-install-page', undefined, { timeout: 10_000 });
    expect(page).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Olá, João! Instale sua TV em 3 passos/i })).toBeInTheDocument();

    const downloadBtn = screen.getByTestId('customer-download-apk-btn');
    expect(downloadBtn).toHaveAttribute(
      'href',
      'https://media.nossacidade.site/releases/newlauncher-tv-v4.1.0-release.apk',
    );
    expect(downloadBtn).toHaveTextContent(/BAIXAR APP DA TV AGORA/i);

    expect(screen.getByTestId('customer-install-code')).toHaveTextContent('482915');
    expect(screen.getByText(/UniTV VIP/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Passo a passo para instalar e usar na TV Box/i })).toHaveAttribute(
      'src',
      '/guides/guide-step3-tvbox-install.jpg',
    );
    expect(screen.getByRole('link', { name: /Precisa de ajuda\? Falar no WhatsApp/i })).toHaveAttribute(
      'href',
      'https://wa.me/5511988887777',
    );

    // Copiar código de 6 dígitos
    await user.click(screen.getByRole('button', { name: /Copiar Código/i }));
    expect(await screen.findByRole('button', { name: /Código Copiado!/i })).toBeInTheDocument();

    // Rota direta /482915 chama /api/v1/public/install/482915 sem chamar /public/resellers
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/v1/public/install/482915')),
    ).toBe(true);
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/v1/public/resellers/')),
    ).toBe(false);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 20_000);

  it('abre PartnerOnboardingTourModal pelo botão Tutorial Interativo no PartnerLayout, navega nos 4 passos, salva preferência e exibe Quick-Start sem jargão', async () => {
    const user = userEvent.setup({ delay: null });
    mockFetchRoutes({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 12,
        remaining_slots: 88,
      },
      '/api/v1/partner/quotas': null,
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-easy-1',
        tenant_slug: 'estrela-tv',
        brand_name: 'Estrela TV',
        credit_balance: 5,
        customers_total: 12,
        devices: { total: 8, online: 6, playing: 2, offline: 2, pending: 0, blocked: 0, vpn_active: 1 },
        licenses: { total: 8, active: 8, suspended: 0 },
        bandwidth: {
          measured_vpn_rx_bytes: 1024 * 1024,
          measured_vpn_tx_bytes: 512 * 1024,
          estimated_saved_bytes: 1024 * 1024 * 50,
          is_estimate_saved: true,
          direct_sessions_count: 7,
          vpn_sessions_count: 1,
        },
        open_alerts: 0,
        plan_summary: {
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 100,
          active_clients_count: 12,
          remaining_slots: 88,
        },
      },
      '/api/v1/partner/applications': [],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
    });

    const resellerUser: AuthUser = {
      id: 'u-easy-1',
      email: 'dono@estrelatv.com.br',
      role: 'reseller_owner',
      tenant_id: 'tenant-easy-1',
      brand_name: 'Estrela TV',
    };

    const { container } = render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider initialUser={resellerUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    // Painel simplificado sem jargões técnicos crus (reseller_owner / Tenant Isolado)
    const quickstart = await screen.findByTestId('partner-quickstart-card');
    expect(quickstart).toHaveTextContent(/Comece em 3 Passos Simples/i);
    expect(quickstart).toHaveTextContent(/Passo 1: Envie seu App de TV/i);
    expect(quickstart).toHaveTextContent(/Passo 2: Coloque seu WhatsApp e Chave PIX reais/i);
    expect(quickstart).toHaveTextContent(/Passo 3: Cadastre seu 1º cliente/i);
    expect(screen.getByText('Dono da Revenda')).toBeInTheDocument();
    expect(screen.queryByText(/Tenant Isolado:/i)).not.toBeInTheDocument();
    expect(screen.queryByText('reseller_owner')).not.toBeInTheDocument();
    expect(screen.getByText(/Conexão Inteligente Ativa/i)).toBeInTheDocument();

    // Link de Ajuda no cabeçalho do Início leva à Central de Ajuda (/partner/support) com guias ilustrados
    const overviewHelpLink = screen.getByRole('link', { name: /^Ajuda$/i });
    expect(overviewHelpLink).toHaveAttribute('href', '/partner/support');
    await user.click(overviewHelpLink);
    expect(await screen.findByRole('heading', { name: /Ajuda & Suporte/i })).toBeInTheDocument();
    expect(screen.getByText(/1\. Enviar seu App de TV \(APK\)/i)).toBeInTheDocument();

    // Abre Tutorial Interativo pelo botão da topbar e percorre os 4 passos
    await user.click(screen.getByTestId('open-partner-tour-btn'));
    const tourModal = await screen.findByTestId('partner-onboarding-tour-modal');
    expect(tourModal).toHaveTextContent(/1\. Envie o APK do seu App de TV/i);
    expect(within(tourModal).getByRole('img')).toHaveAttribute('src', '/guides/guide-step1-app.jpg');

    await user.click(screen.getByRole('button', { name: /Próximo/i }));
    expect(tourModal).toHaveTextContent(/2\. Cadastre o cliente e pegue o link pronto/i);
    expect(within(tourModal).getByRole('img')).toHaveAttribute('src', '/guides/guide-step2-customer-link.jpg');

    await user.click(screen.getByRole('button', { name: /Próximo/i }));
    expect(tourModal).toHaveTextContent(/3\. Como funciona na TV Box do cliente/i);
    expect(within(tourModal).getByRole('img')).toHaveAttribute('src', '/guides/guide-step3-tvbox-install.jpg');

    await user.click(screen.getByRole('button', { name: /Próximo/i }));
    expect(tourModal).toHaveTextContent(/4\. Receba PIX e libere a TV sozinho/i);
    expect(within(tourModal).getByRole('img')).toHaveAttribute('src', '/guides/guide-pix-auto.jpg');

    // Marca "Não abrir automaticamente" e verifica persistência em localStorage
    await user.click(screen.getByLabelText(/Não abrir automaticamente no próximo acesso/i));
    expect(window.localStorage.getItem(PARTNER_TOUR_STORAGE_KEY)).toBe('1');

    // Volta para passo 1 e clica em "Ir fazer agora" -> navega para /partner/apps
    await user.click(screen.getByRole('tab', { name: /Ir para passo 1/i }));
    await user.click(screen.getByTestId('tour-go-now-btn'));
    expect(await screen.findByRole('heading', { name: /Meu App de TV \(APK\)/i })).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('renderiza CustomerQuickLinkModal standalone com link curto, código, WhatsApp pré-preenchido e ação para token técnico', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();
    const onOpenAdvancedToken = vi.fn();

    const { container } = render(
      <CustomerQuickLinkModal
        open
        onClose={onClose}
        customerName="Maria Oliveira"
        customerPhone="(11) 98888-7777"
        quickInstallCode="482915"
        quickInstallUrl="https://nossacidade.site/482915"
        isNewlyCreated
        onOpenAdvancedToken={onOpenAdvancedToken}
      />,
    );

    expect(screen.getByRole('heading', { name: /Cliente cadastrado! Mande este link para ele/i })).toBeInTheDocument();
    expect(screen.getByTestId('customer-quick-link-url')).toHaveTextContent('https://nossacidade.site/482915');
    expect(screen.getByTestId('customer-quick-link-code')).toHaveTextContent('482915');

    const waBtn = screen.getByTestId('customer-quick-link-whatsapp-btn');
    const waHref = waBtn.getAttribute('href') || '';
    expect(waHref).toContain('https://wa.me/5511988887777?text=');
    expect(decodeURIComponent(waHref)).toContain('https://nossacidade.site/482915');
    expect(decodeURIComponent(waHref)).toContain('482915');

    await user.click(screen.getByRole('button', { name: /Copiar Link/i }));
    expect(await screen.findByRole('button', { name: /Link Copiado!/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Copiar Código/i }));
    expect(await screen.findByRole('button', { name: /Código Copiado!/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Precisa do código técnico para PC\?/i }));
    expect(onOpenAdvancedToken).toHaveBeenCalledTimes(1);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('abre CustomerQuickLinkModal automaticamente ao cadastrar novo cliente em PartnerCustomersPage e exibe pílula/link rápido + guia visual', async () => {
    const user = userEvent.setup({ delay: null });
    const createdCustomer = {
      id: 'cust-new-41',
      tenant_id: 'tenant-1',
      name: 'Carlos Mendes',
      phone: '(11) 97777-3333',
      status: 'ACTIVE',
      billing_due_day: 10,
      monthly_price_brl: 35,
      show_due_date_on_tv: true,
      due_status: 'OK',
      quick_install_code: '482915',
      quick_install_url: 'https://nossacidade.site/482915',
      devices: [],
    };
    const customersList = [
      {
        id: 'cust-existing-1',
        tenant_id: 'tenant-1',
        name: 'Ana Paula',
        phone: '(11) 96666-2222',
        status: 'ACTIVE',
        billing_due_day: 15,
        monthly_price_brl: 35,
        show_due_date_on_tv: true,
        due_status: 'OK',
        quick_install_code: '654321',
        quick_install_url: 'https://nossacidade.site/654321',
        devices: [],
      },
    ];

    mockFetchRoutes({
      '/api/v1/enrollment/tokens': {
        enrollment_token: 'nl_enr_tok_41',
        short_code: 'B8N2-4K9Q',
        quick_install_code: '654321',
        quick_install_url: 'https://nossacidade.site/654321',
        download_apk_url: 'https://media.nossacidade.site/releases/newlauncher-tv-v4.1.0-release.apk',
        expires_at: '2026-11-29T12:00:00.000Z',
        customer_id: 'cust-existing-1',
      },
      '/api/v1/partner/customers': (_url, init) => {
        if (init?.method === 'POST') {
          customersList.push(createdCustomer);
          return new Response(JSON.stringify({ success: true, data: createdCustomer }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ success: true, data: customersList }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      '/api/v1/partner/plan': null,
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerCustomersPage />);

    // Cliente existente mostra pílula nossacidade.site/654321 e botão Link do Cliente
    expect(await screen.findByText('Ana Paula')).toBeInTheDocument();
    expect(screen.getByTestId('customer-quick-link-pill-cust-existing-1')).toHaveTextContent(
      'nossacidade.site/654321',
    );

    // Clicar no botão Link do Cliente (dentro do menu Mais da linha) abre o popup com o código 654321
    await user.click(screen.getByTestId('customer-more-actions-cust-existing-1'));
    await user.click(screen.getByTestId('customer-quick-link-btn-cust-existing-1'));
    expect(await screen.findByTestId('customer-quick-link-modal')).toBeInTheDocument();
    expect(screen.getByTestId('customer-quick-link-code')).toHaveTextContent('654321');

    // Clicar em "Precisa do código técnico para PC?" abre o EnrollmentActivationModal com caixa verde do link curto
    await user.click(screen.getByRole('button', { name: /Precisa do código técnico para PC\?/i }));
    expect(await screen.findByTestId('enrollment-quick-link-box')).toBeInTheDocument();
    expect(screen.getByTestId('enrollment-quick-link-url')).toHaveTextContent('https://nossacidade.site/654321');
    await user.click(screen.getByRole('button', { name: /^Fechar$/i }));

    // Cadastra novo cliente e verifica auto-popup imediato de CustomerQuickLinkModal (isNewlyCreated)
    await user.click(screen.getByRole('button', { name: /Novo Cliente/i }));
    await user.type(screen.getByLabelText(/Nome do cliente/i), 'Carlos Mendes');
    await user.type(screen.getByLabelText(/Telefone \/ WhatsApp/i), '(11) 97777-3333');
    await user.click(screen.getByRole('button', { name: /Salvar Cliente/i }));

    const quickModal = await screen.findByTestId('customer-quick-link-modal');
    expect(quickModal).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Cliente cadastrado! Mande este link para ele/i })).toBeInTheDocument();
    expect(screen.getByTestId('customer-quick-link-url')).toHaveTextContent('https://nossacidade.site/482915');
    expect(screen.getByTestId('customer-quick-link-code')).toHaveTextContent('482915');
    await user.click(screen.getByRole('button', { name: /^Fechar$/i }));

    // Botão de ajuda visual na tela de Clientes (dentro do menu Mais do cabeçalho)
    await user.click(screen.getByTestId('customers-header-more-menu'));
    await user.click(screen.getByTestId('customers-help-guide-btn'));
    expect(await screen.findByTestId('customers-help-guide-btn-modal')).toHaveTextContent(
      /Cadastre o cliente aqui/i,
    );
    await user.click(screen.getByRole('button', { name: /Entendi, fechar/i }));

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('exibe tutorial ilustrado com imagens e linguagem simples em PartnerPixPage e PartnerAppsPage', async () => {
    const user = userEvent.setup({ delay: null });
    mockFetchRoutes({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: '+5511999990000',
        pix_key_type: 'PHONE',
        merchant_name: 'ESTRELA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        use_unique_cents: true,
        support_whatsapp: '(11) 99999-0000',
        webhook_url: 'https://nossacidade.site/api/v1/webhooks/pix/estrela',
        webhook_token: 'tok-estrela',
        webhook_url_with_token: 'https://nossacidade.site/api/v1/webhooks/pix/estrela?token=tok-estrela',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments': { summary: { paid_count: 0, paid_total_brl: 0, pending_count: 0 }, payments: [] },
      '/api/v1/partner/customers': [],
      '/api/v1/partner/quotas': null,
      '/api/v1/partner/applications': [],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
    });

    const { container, unmount } = render(<PartnerPixPage />);

    // Link direto para Central de Ajuda no cabeçalho do PIX
    const pixHelpLink = await screen.findByRole('link', { name: /Ver tutorial em Ajuda/i });
    expect(pixHelpLink).toHaveAttribute('href', '/partner/support');

    // Aba Baixa Automática (App PIX) com MacroDroid/iPhone e Simulador em linguagem simples
    await user.click(screen.getByTestId('pix-tab-auto'));
    await user.click(
      screen.getByText(/Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos/i),
    );
    expect(await screen.findByTestId('pix-free-auto-card')).toHaveTextContent(
      /Link Secreto de Conexão \(só clicar em Copiar\)/i,
    );
    expect(screen.getByText(/Texto Pronto para Colar no Aplicativo/i)).toBeInTheDocument();
    expect(screen.getByText(/Testar Agora \(Simulação Segura\)/i)).toBeInTheDocument();

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    unmount();

    // PartnerAppsPage simplificado + links para Central de Ajuda (/partner/support)
    const appsRender = render(<PartnerAppsPage />);
    expect(await screen.findByRole('heading', { name: /Meu App de TV \(APK\)/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Ajuda$/i })).toHaveAttribute('href', '/partner/support');
    expect(screen.getByRole('link', { name: /Ver regras em Ajuda/i })).toHaveAttribute(
      'href',
      '/partner/support',
    );
    expect(EMOJI_REGEX.test(appsRender.container.textContent || '')).toBe(false);
    appsRender.unmount();

    // Central de Ajuda (PartnerSupportPage) centraliza os guias ilustrados com imagens e linguagem simples
    const supportUser: AuthUser = {
      id: 'u-support-1',
      email: 'dono@estrelatv.com.br',
      role: 'reseller_owner',
      tenant_id: 'tenant-easy-1',
      brand_name: 'Estrela TV',
    };
    const supportRender = render(
      <MemoryRouter initialEntries={['/partner/support']}>
        <AuthProvider initialUser={supportUser}>
          <PartnerSupportPage />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: /Ajuda & Suporte/i })).toBeInTheDocument();
    const guideImgs = screen.getAllByRole('img');
    const guideSrcs = guideImgs.map((img) => img.getAttribute('src'));
    expect(guideSrcs).toContain('/guides/guide-step1-app.jpg');
    expect(guideSrcs).toContain('/guides/guide-step2-customer-link.jpg');
    expect(guideSrcs).toContain('/guides/guide-step3-tvbox-install.jpg');
    expect(guideSrcs).toContain('/guides/guide-pix-auto.jpg');
    expect(screen.getByText(/salve sua Chave PIX e seu WhatsApp/i)).toBeInTheDocument();
    expect(screen.getByText(/baixarem automaticamente/i)).toBeInTheDocument();
    expect(EMOJI_REGEX.test(supportRender.container.textContent || '')).toBe(false);
  }, 25_000);

  it('garante que PartnerOnboardingTourModal funciona isoladamente sem router e que todas as 4 imagens guias existem em web/public/guides', async () => {
    const onClose = vi.fn();
    render(<PartnerOnboardingTourModal open onClose={onClose} brandName="Revenda Teste" />);
    await waitFor(() => {
      expect(screen.getByTestId('partner-onboarding-tour-modal')).toBeInTheDocument();
    });

    const guidesDir = path.resolve(__dirname, '../../public/guides');
    const expectedImages = [
      'guide-step1-app.jpg',
      'guide-step2-customer-link.jpg',
      'guide-step3-tvbox-install.jpg',
      'guide-pix-auto.jpg',
    ];
    for (const fileName of expectedImages) {
      const fullPath = path.join(guidesDir, fileName);
      expect(fs.existsSync(fullPath), `Imagem ausente: ${fileName}`).toBe(true);
      expect(fs.statSync(fullPath).size, `Imagem vazia: ${fileName}`).toBeGreaterThan(0);
    }
  });
});
