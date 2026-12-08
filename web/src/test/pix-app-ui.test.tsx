import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { MasterDevicesPage } from '../pages/master/MasterDevicesPage';
import { MasterMonetizationAiPage } from '../pages/master/MasterMonetizationAiPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PixAppDownloadPage } from '../pages/PixAppDownloadPage';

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

describe('App Próprio NewLauncher PIX — Painel Master, Painel Partner e Página Pública /pix', () => {
  it('renderiza cartão NewLauncher PIX em MasterMonetizationAiPage com QR nlpix://pair (role=MASTER), botão copiar, bancos e MacroDroid recolhido', async () => {
    const user = userEvent.setup({ delay: null });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    mockFetchRoutes({
      '/api/v1/master/monetization/settings': {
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
        master_pix_key: 'financeiro@empresa.com.br',
        master_pix_key_type: 'EMAIL',
        master_pix_merchant_name: 'EMPRESA MASTER',
        master_pix_merchant_city: 'SAO PAULO',
        master_pix_webhook_url: 'https://nossacidade.site/api/v1/webhooks/pix-master',
        master_pix_webhook_token: 'tok-master-pix-100',
        ai_provider: 'openai',
        ai_model: 'gpt-6-luna',
        ai_api_key_configured: true,
        ai_api_key_mask: 'sk-...9999',
        ai_estimated_brl_per_1k_tokens: 0.02,
      },
      '/api/v1/master/ai/metrics': {
        total_calls: 10,
        success_calls: 10,
        failed_calls: 0,
        total_registrations: 12,
        total_tokens: 8000,
        estimated_cost_brl: 0.16,
      },
      '/api/v1/master/upgrade-orders': [],
    });

    const { container } = render(<MasterMonetizationAiPage />);

    await user.click(await screen.findByTestId('master-monetization-tab-apps-downloader'));
    const card = await screen.findByTestId('master-pix-app-card');
    expect(card).toHaveTextContent(/App Próprio NewLauncher PIX \(1 Botão · Taxa R\$ 0,00\)/i);
    expect(card).toHaveTextContent(/RECOMENDADO · TAXA R\$ 0,00 · 40\+ BANCOS/i);
    expect(card).toHaveTextContent(/Ativar Baixa Automática/i);
    expect(card).toHaveTextContent('https://nossacidade.site/pix');

    const downloadBtn = screen.getByTestId('master-download-pix-app-btn');
    expect(downloadBtn).toHaveAttribute('href', '/api/v1/public/pix-app/download');
    expect(downloadBtn).toHaveTextContent(/Baixar App NewLauncher PIX \(\.APK\)/i);

    const expectedPairingUri =
      'nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix-master&token=tok-master-pix-100&label=EMPRESA%20MASTER&role=MASTER';

    const pairingQr = await screen.findByTestId('pix-app-pairing-qr');
    expect(pairingQr).toHaveAttribute('data-qr-value', expectedPairingUri);

    await user.click(screen.getByTestId('copy-pix-app-pairing-btn'));
    expect(writeText).toHaveBeenCalledWith(expectedPairingUri);

    const banksStrip = screen.getByTestId('master-pix-supported-banks');
    for (const bank of [
      'Nubank',
      'Inter',
      'Neon',
      'PagBank / PagSeguro',
      'Mercado Pago',
      'PicPay',
      'Itaú',
      'Bradesco',
      'Caixa',
      'Santander',
      'Banco do Brasil',
      'C6 Bank',
      'Sicredi',
      'Sicoob',
      'BTG',
      'Cora',
      'InfinitePay',
      'Stone',
      'Will Bank',
      '+20 bancos (Modo Universal)',
    ]) {
      expect(banksStrip).toHaveTextContent(bank);
    }

    const details = screen.getByTestId('master-pix-macrodroid-details');
    expect(details.tagName).toBe('DETAILS');
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent(
      /Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos/i,
    );
    expect(screen.getByLabelText(/^URL do Webhook Automático PIX Master/i)).toHaveValue(
      'https://nossacidade.site/api/v1/webhooks/pix-master?token=tok-master-pix-100',
    );
    expect(screen.getByLabelText(/^Token do Webhook/i)).toHaveValue('tok-master-pix-100');

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('renderiza cartão App Próprio PIX em PartnerPixPage com QR nlpix://pair (role=PARTNER), botão copiar, bancos e MacroDroid recolhido', async () => {
    const user = userEvent.setup({ delay: null });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    mockFetchRoutes({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: 'contato@estrelatv.com.br',
        pix_key_type: 'EMAIL',
        merchant_name: 'ESTRELA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        use_unique_cents: true,
        support_whatsapp: '(11) 98765-4321',
        webhook_url: 'https://nossacidade.site/api/v1/webhooks/pix/estrela',
        webhook_token: 'tok-partner-pix-77',
        webhook_url_with_token:
          'https://nossacidade.site/api/v1/webhooks/pix/estrela?token=tok-partner-pix-77',
        sample_brcode:
          '00020126420014BR.GOV.BCB.PIX0120contato@estrelatv.com.br5204000053039865802BR5910ESTRELA TV6009SAO PAULO62070503***6304ABCD',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/payments': {
        summary: { paid_count: 2, paid_total_brl: 70, pending_count: 0 },
        payments: [],
      },
      '/api/v1/partner/customers': [],
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerPixPage />);

    await user.click(await screen.findByTestId('pix-tab-auto'));
    const card = await screen.findByTestId('pix-free-auto-card');
    expect(card).toHaveTextContent(/RECOMENDADO · TAXA R\$ 0,00 · 40\+ BANCOS/i);
    expect(card).toHaveTextContent(/Ativar Baixa Automática/i);
    expect(card).toHaveTextContent('https://nossacidade.site/pix');

    const downloadBtn = screen.getByTestId('partner-download-pix-app-btn');
    expect(downloadBtn).toHaveAttribute('href', '/api/v1/public/pix-app/download');

    const expectedPairingUri =
      'nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix%2Festrela&token=tok-partner-pix-77&label=ESTRELA%20TV&role=PARTNER';

    const pairingQr = await screen.findByTestId('pix-app-pairing-qr');
    expect(pairingQr).toHaveAttribute('data-qr-value', expectedPairingUri);

    await user.click(screen.getByTestId('copy-pix-app-pairing-btn'));
    expect(writeText).toHaveBeenCalledWith(expectedPairingUri);

    const banksStrip = screen.getByTestId('partner-pix-supported-banks');
    for (const bank of [
      'Inter',
      'Neon',
      'Nubank',
      'PagBank / PagSeguro',
      'Mercado Pago',
      'PicPay',
      'Itaú',
      'Bradesco',
      'Caixa',
      'Santander',
      'Banco do Brasil',
      'C6 Bank',
      'Sicredi',
      'Sicoob',
      'BTG',
      'Cora',
      'InfinitePay',
      'Stone',
      'Will Bank',
      '+20 bancos (Modo Universal)',
    ]) {
      expect(banksStrip).toHaveTextContent(bank);
    }

    const details = screen.getByTestId('partner-pix-macrodroid-details');
    expect(details.tagName).toBe('DETAILS');
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent(
      /Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos/i,
    );

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Preserva o QR Code PIX de prévia separado na aba Chave PIX & TV sem colisão de testId
    await user.click(screen.getByTestId('pix-tab-config'));
    expect(await screen.findByTestId('nl-qrcode-svg')).toHaveAttribute(
      'data-qr-value',
      expect.stringContaining('BR.GOV.BCB.PIX'),
    );
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('renderiza PixAppDownloadPage na rota pública /pix com CTA de APK, 3 passos e catálogo de bancos', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/pix']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const page = await screen.findByTestId('pix-app-download-page');
    expect(
      screen.getByRole('heading', { level: 1, name: /NewLauncher PIX/i }),
    ).toBeInTheDocument();
    expect(page).toHaveTextContent(/Baixa automática de PIX em 1 botão\. Taxa R\$ 0,00\./i);

    const cta = screen.getByTestId('pix-app-download-cta');
    expect(cta).toHaveAttribute('href', '/api/v1/public/pix-app/download');
    expect(cta).toHaveTextContent(/Baixar NewLauncher PIX v1\.0\.1 \(\.APK\)/i);
    expect(page).toHaveTextContent(/v1\.0\.1 · ANDROID/i);
    expect(page).toHaveTextContent(/44\+ bancos/i);
    expect(page).not.toHaveTextContent(/v1\.0\.0/i);

    expect(page).toHaveTextContent(/Como instalar e ativar no Android em 3 passos/i);

    const banksSection = screen.getByTestId('pix-app-banks-list');
    for (const bank of [
      'Inter',
      'Neon',
      'Nubank',
      'PagBank / PagSeguro',
      'Mercado Pago',
      'PicPay',
      'Itaú',
      'Bradesco',
      'Santander',
      'Caixa',
      'Banco do Brasil (BB)',
      'C6 Bank',
      'Cora',
      'InfinitePay',
      'Stone',
      'BTG Pactual',
      'Banco Pan',
      'Sicredi',
      'Sicoob',
      'Will Bank',
      'Efí / Gerencianet',
      'Digio',
      'BRB',
      'Banestes',
      'Modo Universal',
    ]) {
      expect(banksSection).toHaveTextContent(bank);
    }

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('renderiza PixAppDownloadPage isoladamente sem erros', () => {
    const { container } = render(
      <MemoryRouter>
        <PixAppDownloadPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('pix-app-download-page')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('redireciona /cadastro para /login?tab=register sem disparar consulta /:slug ou 404', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const LocationProbe = () => {
      const loc = useLocation();
      return <output data-testid="current-location">{`${loc.pathname}${loc.search}`}</output>;
    };

    const { container } = render(
      <MemoryRouter initialEntries={['/cadastro']}>
        <AuthProvider initialUser={null}>
          <LocationProbe />
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('current-location')).toHaveTextContent('/login?tab=register');
    expect(screen.getByRole('tab', { name: /Testar Grátis \(2h\)/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText(/Nome da sua marca \/ revenda/i)).toBeInTheDocument();
    expect(screen.queryByTestId('landing-not-found-page')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('exibe todos os 20 comandos remotos em MasterDevicesPage (incluindo ENABLE_TV_VPN e controles v4.2)', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchRoutes({
      '/api/v1/master/devices': [
        {
          id: 'dev-master-20',
          tenant_id: 'tenant-alpha',
          tenant_name: 'Revenda Alpha',
          customer_name: 'Carlos Silva',
          alias: 'TV Sala Master',
          model: 'MXQ Pro 4K',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          direct_ok: true,
          clean_health_status: 'CLEAN',
          remaining_risk_count: 0,
        },
      ],
    });

    const { container } = render(<MasterDevicesPage />);

    expect(await screen.findByRole('heading', { name: 'TV Sala Master' })).toBeInTheDocument();
    expect(screen.getByText(/27 comandos remotos em todos os revendedores/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('device-card-more-options-btn-dev-master-20'));
    await user.click(screen.getByRole('button', { name: /Comandos & Detalhes/i }));

    expect(await screen.findByText(/27 Comandos Remotos \(Master\)/i)).toBeInTheDocument();
    for (const commandType of [
      'UNINSTALL_ALL_THIRD_PARTY_APPS',
      'INSTALL_APK_REMOTE',
      'DELIVER_APP_CREDENTIALS',
      'ENABLE_TV_VPN',
    ]) {
      expect(
        screen.getByRole('button', { name: new RegExp(`Executar ${commandType}`, 'i') }),
      ).toBeInTheDocument();
    }
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });
});
