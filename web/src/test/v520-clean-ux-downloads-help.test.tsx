import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { ActionMenu, getStatusLabelPt } from '../components/ui';
import { PartnerSupportPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerDownloadsPage } from '../pages/partner/PartnerDownloadsPage';
import { PartnerLayout } from '../pages/partner/PartnerLayout';
import type { AuthUser } from '../types/api';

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

const PARTNER_USER_NO_CRM: AuthUser = {
  id: 'u-partner-520',
  email: 'dono@alfatv.com.br',
  role: 'reseller_owner',
  tenant_id: 'tenant-alfa',
  brand_name: 'Alfa TV',
  mfa_enabled: false,
  crm_sync_allowed: false,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('NewLauncher v5.2.0 — Clean UX, Central de Downloads & Central de Ajuda', () => {
  it('menu lateral do PartnerLayout exibe Downloads e Ajuda & Suporte e preserva isolamento de Integração CRM', async () => {
    mockFetchRoutes([
      [
        '/api/v1/partner/plan',
        {
          billing_mode: 'FIXED_PLAN',
          plan_name: 'Plano Fixo 100 Clientes',
          plan_price_brl: 100,
          max_clients: 100,
          active_clients_count: 14,
          remaining_slots: 86,
          is_trial: false,
          trial_expired: false,
          crm_sync_allowed: false,
        },
      ],
      ['/api/v1/partner/quotas', null],
    ]);

    render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider initialUser={PARTNER_USER_NO_CRM}>
          <Routes>
            <Route path="/partner" element={<PartnerLayout />}>
              <Route index element={<div>Conteúdo Inicial</div>} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    const nav = await screen.findByRole('navigation', { name: /Menu principal/i });
    const downloadsLink = within(nav).getByRole('link', { name: /^Downloads$/i });
    expect(downloadsLink).toHaveAttribute('href', '/partner/downloads');

    const supportLink = within(nav).getByRole('link', { name: /Ajuda & Suporte/i });
    expect(supportLink).toHaveAttribute('href', '/partner/support');

    expect(within(nav).queryByRole('link', { name: /Integração CRM/i })).not.toBeInTheDocument();
  });

  it('PartnerDownloadsPage exibe botões de download APK, abre QrProvisioningModal e renderiza PartnerSlugCard', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes([
      [
        '/api/v1/partner/install-kit',
        {
          apk_version: '5.2.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template: 'Template TV Box',
          firevpn_version: '1.0.0',
          firevpn_page_url: 'https://nossacidade.site/firevpn',
          firevpn_apk_url: 'https://nossacidade.site/firevpn-apk',
          firevpn_downloader_code: '592814',
          firevpn_downloader_code_source: 'DATABASE',
          firevpn_whatsapp_template: 'Template Fire VPN',
        },
      ],
      [
        '/api/v1/partner/customers',
        [
          {
            id: 'cust-1',
            tenant_id: 'tenant-alfa',
            name: 'Maria Oliveira',
            phone: '11988887777',
            status: 'ACTIVE',
            quick_install_code: '654321',
          },
        ],
      ],
      [
        '/api/v1/partner/slug',
        {
          slug: 'alfa-tv',
          brand_name: 'Alfa TV',
          public_url: 'https://nossacidade.site/alfa-tv',
        },
      ],
      [
        '/api/v1/partner/provisioning-qr',
        {
          apk_version: '5.2.0',
          apk_download_url: 'https://nossacidade.site/downloads/newlauncher-tv.apk',
          signature_checksum_b64url: 'abc123checksum',
          qr_payload: {
            'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
              'com.newlauncher.tv/.admin.NewLauncherAdminReceiver',
            'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
              'https://nossacidade.site/downloads/newlauncher-tv.apk',
            'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': 'abc123checksum',
            'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
              activation_code: '654321',
            },
          },
        },
      ],
    ]);

    render(
      <MemoryRouter initialEntries={['/partner/downloads']}>
        <AuthProvider initialUser={PARTNER_USER_NO_CRM}>
          <PartnerDownloadsPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('partner-downloads-page')).toBeInTheDocument();

    const tvBoxBtn = screen.getByTestId('downloads-tvbox-apk-btn');
    expect(tvBoxBtn).toHaveAttribute('download');
    expect(tvBoxBtn).toHaveAttribute('href', expect.stringContaining('nossacidade.site/tv'));

    const fireVpnBtn = screen.getByTestId('downloads-firevpn-apk-btn');
    expect(fireVpnBtn).toHaveAttribute('download');
    expect(fireVpnBtn).toHaveAttribute('href', 'https://nossacidade.site/firevpn-apk');

    const pixAppBtn = screen.getByTestId('downloads-pix-app-btn');
    expect(pixAppBtn).toHaveAttribute('download');
    expect(pixAppBtn).toHaveAttribute('href', '/api/v1/public/pix-app/download');

    // Slug Card exibido com o slug da revenda
    const slugCard = await screen.findByTestId('partner-slug-card');
    expect(slugCard).toBeInTheDocument();
    expect(slugCard).toHaveTextContent('alfa-tv');

    // Abre o modal de QR Code de Bancada
    await user.click(screen.getByTestId('downloads-open-qr-provisioning-btn'));
    const qrModal = await screen.findByTestId('qr-provisioning-modal');
    expect(qrModal).toBeInTheDocument();
    expect(await within(qrModal).findByTestId('qr-provisioning-svg')).toBeInTheDocument();
  });

  it('PartnerSupportPage navega pelas 3 abas, exibe os 4 guias, abre Tour Interativo, exibe banner de apps protegidos e gera QR Code 2FA', async () => {
    const user = userEvent.setup({ delay: null });

    const fetchSpy = mockFetchRoutes([
      [
        '/api/v1/auth/mfa/setup',
        (_url, init) => {
          if (init?.method === 'POST') {
            return jsonOk({
              secret: 'JBSWY3DPEHPK3PXP',
              otpauth_uri:
                'otpauth://totp/NewLauncher:dono%40alfatv.com.br?secret=JBSWY3DPEHPK3PXP&issuer=NewLauncher',
            });
          }
          return jsonOk({});
        },
      ],
    ]);

    render(
      <MemoryRouter initialEntries={['/partner/support']}>
        <AuthProvider initialUser={PARTNER_USER_NO_CRM}>
          <PartnerSupportPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    // 3 abas disponíveis
    const tabGuias = screen.getByTestId('support-tab-guias');
    const tabRegras = screen.getByTestId('support-tab-regras');
    const tabSeguranca = screen.getByTestId('support-tab-seguranca');
    expect(tabGuias).toHaveAttribute('aria-selected', 'true');
    expect(tabRegras).toHaveAttribute('aria-selected', 'false');
    expect(tabSeguranca).toHaveAttribute('aria-selected', 'false');

    // Aba 1: 4 guias ilustrados + Tour Interativo
    expect(
      screen.getByRole('heading', { level: 3, name: /1\. Enviar seu App de TV \(APK\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: /2\. Cadastrar Cliente e Instalar na TV Box \/ Pendrive \/ Downloader/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: /3\. Baixa Automática de PIX \(App NL PIX, MacroDroid e iPhone\)/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: /4\. Fire TV Stick \(FireVPN\) e QR de Bancada/i,
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId('support-open-tour-btn'));
    expect(await screen.findByTestId('partner-onboarding-tour-modal')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Fechar janela/i }));
    expect(screen.queryByTestId('partner-onboarding-tour-modal')).not.toBeInTheDocument();

    // Aba 2: Banner de regras de apps protegidos
    await user.click(tabRegras);
    expect(tabRegras).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('note')).toHaveTextContent(
      /Regra Imutável de Licenciamento e Smart VPN/i,
    );
    expect(screen.getByRole('note')).toHaveTextContent(
      /aplicativos protegidos NUNCA entram na VPN/i,
    );

    // Aba 3: Ativação 2FA renderiza QrCodeSvg
    await user.click(tabSeguranca);
    expect(tabSeguranca).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: /Ativar Verificação em 2 Etapas/i }));

    const mfaQr = await screen.findByTestId('partner-mfa-qr');
    expect(mfaQr.tagName.toLowerCase()).toBe('svg');
    expect(mfaQr).toHaveAttribute('role', 'img');
    expect(mfaQr).toHaveAttribute('data-qr-value', expect.stringContaining('otpauth://totp/'));
    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) => String(u).includes('/api/v1/auth/mfa/setup') && init?.method === 'POST',
      ),
    ).toBe(true);
  });

  it('ActionMenu abre, fecha com Escape, suporta link sem quebra e executa menuitem; getStatusLabelPt traduz status corretamente', async () => {
    const user = userEvent.setup({ delay: null });
    const onRunAction = vi.fn();

    render(
      <ActionMenu
        label="Mais"
        ariaLabel="Menu de ações do teste"
        testId="test-action-menu-trigger"
        items={[
          {
            key: 'downloads-link',
            label: 'Central de Downloads',
            href: '/partner/downloads',
            testId: 'test-action-menu-link',
          },
          {
            key: 'executar-acao',
            label: 'Executar Ação',
            onClick: onRunAction,
            testId: 'test-action-menu-btn',
          },
        ]}
      />,
    );

    const trigger = screen.getByTestId('test-action-menu-trigger');
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    // Abre ao clicar
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('menu', { name: /Menu de ações do teste/i });
    expect(menu).toBeInTheDocument();

    // Link dentro do ActionMenu renderiza sem quebra mesmo fora de Router
    const linkItem = within(menu).getByTestId('test-action-menu-link');
    expect(linkItem).toHaveAttribute('role', 'menuitem');
    expect(linkItem).toHaveAttribute('href', '/partner/downloads');

    // Fecha ao pressionar Escape e devolve foco ao gatilho
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    // Reabre e executa ação ao clicar no menuitem
    await user.click(trigger);
    await user.click(screen.getByTestId('test-action-menu-btn'));
    expect(onRunAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    // Traduções canônicas de getStatusLabelPt
    expect(getStatusLabelPt('ACTIVE')).toBe('Ativo');
    expect(getStatusLabelPt('SUSPENDED')).toBe('Suspenso');
    expect(getStatusLabelPt('CRITICAL')).toBe('Crítico');
  });
});
