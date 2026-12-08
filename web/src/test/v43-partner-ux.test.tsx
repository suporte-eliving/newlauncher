import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AiCustomerImportModal } from '../components/AiCustomerImportModal';
import { DEFAULT_APK_DOWNLOAD_URL } from '../components/EnrollmentActivationModal';
import {
  TvLauncherPreview16x9,
  buildWhatsappQrUrl,
  isRealPix,
  isRealWhatsapp,
} from '../components/TvLauncherPreview16x9';
import { PartnerAppsPage } from '../pages/partner/PartnerAppsAndOpsPages';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerDevicesPage } from '../pages/partner/PartnerDevicesPage';
import { PartnerLicensesPage } from '../pages/partner/PartnerLicensesPage';
import { PartnerOverviewPage } from '../pages/partner/PartnerOverviewAndCreditsPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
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

describe('v4.3 — Auditoria Final Partner UX ("Pronto para Vender Amanhã")', () => {
  it('exibe checklist dinâmico "Comece em 3 Passos" com barra de progresso quando pendente, abre QuickApkUploadModal no Passo 1 e some automaticamente quando all_completed=true', async () => {
    const user = userEvent.setup({ delay: null });

    let allDone = false;
    mockFetchRoutes({
      '/api/v1/partner/overview': () =>
        jsonResponse({
          tenant_id: 'tenant-v43-1',
          tenant_slug: 'estrela-tv',
          brand_name: 'Estrela TV',
          credit_balance: 0,
          customers_total: allDone ? 2 : 1,
          devices: { total: 1, online: 1, playing: 0, offline: 0, pending: 0, blocked: 0, vpn_active: 0 },
          licenses: { total: 1, active: 1, suspended: 0 },
          bandwidth: { measured_vpn_rx_bytes: 0, measured_vpn_tx_bytes: 0, estimated_saved_bytes: 0 },
          open_alerts: 0,
          onboarding_checklist: allDone
            ? {
                has_tv_app: true,
                has_real_whatsapp_and_pix: true,
                has_first_customer: true,
                completed_count: 3,
                total_steps: 3,
                all_completed: true,
              }
            : {
                has_tv_app: false,
                has_real_whatsapp_and_pix: false,
                has_first_customer: true,
                completed_count: 1,
                total_steps: 3,
                all_completed: false,
              },
        }),
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
      '/api/v1/partner/quotas': null,
    });

    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/partner']}>
        <PartnerOverviewPage />
      </MemoryRouter>,
    );

    const card = await screen.findByTestId('partner-quickstart-card');
    expect(card).toHaveTextContent(/Comece em 3 Passos/i);
    expect(screen.getByTestId('onboarding-checklist-progress')).toHaveTextContent('1 de 3');
    expect(card).toHaveTextContent(/Passo 1: Envie seu App de TV \(1 clique\)/i);
    expect(card).toHaveTextContent(/Passo 2: Coloque seu WhatsApp e Chave PIX reais/i);
    expect(card).toHaveTextContent(
      /Passo 3: Cadastre seu 1º cliente \(por Foto, Voz ou Manual\) e envie o link no WhatsApp/i,
    );
    expect(within(screen.getByTestId('onboarding-step-first-customer')).getByText('Concluído')).toBeInTheDocument();

    // Links corretos nos passos 2 e 3
    expect(screen.getByTestId('onboarding-step-2-btn')).toHaveAttribute('href', '/partner/pix');
    expect(screen.getByTestId('onboarding-step-3-btn')).toHaveAttribute('href', '/partner/customers');

    // Passo 1 abre o QuickApkUploadModal diretamente em 1 clique
    await user.click(screen.getByTestId('onboarding-step-1-btn'));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/Adicionar Aplicativo \(APK Direto\)/i);
    await user.click(screen.getByRole('button', { name: /Fechar janela/i }));

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    unmount();

    // Quando all_completed=true, o checklist some automaticamente
    allDone = true;
    render(
      <MemoryRouter initialEntries={['/partner']}>
        <PartnerOverviewPage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: /Início — Estrela TV/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId('partner-quickstart-card')).not.toBeInTheDocument();
    });
  }, 20_000);

  it('elimina 100% QR Codes e telefones falsos (+5511999990000 / NEWLAUNCHER) no preview e exibe aviso amarelo em White Label e PIX quando não configurados', async () => {
    const user = userEvent.setup({ delay: null });

    // Helpers de validação
    expect(isRealWhatsapp('')).toBe(false);
    expect(isRealWhatsapp('(11) 99999-0000')).toBe(false);
    expect(isRealWhatsapp('+5511999990000')).toBe(false);
    expect(isRealWhatsapp('(11) 98765-4321')).toBe(true);
    expect(buildWhatsappQrUrl('(11) 99999-0000')).toBeNull();
    expect(buildWhatsappQrUrl('')).toBeNull();
    expect(isRealPix('')).toBe(false);
    expect(isRealPix('NEWLAUNCHER')).toBe(false);
    expect(isRealPix('+5511999990000')).toBe(false);
    expect(isRealPix('contato@estrelatv.com.br')).toBe(true);

    // 1. TvLauncherPreview16x9 sem WhatsApp/PIX reais (ou com placeholders falsos) nunca gera QR falso
    const previewRender = render(
      <TvLauncherPreview16x9
        profile={{
          display_brand: 'Estrela TV Real',
          support_whatsapp: '(11) 99999-0000',
          show_pix_on_tv: true,
        }}
        samplePixBrcode="00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304B13F"
        interactiveCarousel
      />,
    );
    expect(screen.queryByTestId('nl-qrcode-svg')).not.toBeInTheDocument();
    expect(previewRender.container.textContent).not.toMatch(/99999-0000|5511999990000|NEWLAUNCHER/i);
    expect(previewRender.container.textContent).toContain('Estrela TV Real');

    // Modo travado sem dados reais também não gera QR falso
    previewRender.rerender(
      <TvLauncherPreview16x9
        profile={{ display_brand: 'Estrela TV Real', support_whatsapp: '' }}
        locked
      />,
    );
    expect(screen.queryByTestId('nl-qrcode-svg')).not.toBeInTheDocument();
    expect(screen.getByTestId('tv-lock-qr-unconfigured')).toBeInTheDocument();
    expect(previewRender.container.textContent).not.toMatch(/99999-0000|5511999990000|NEWLAUNCHER/i);
    previewRender.unmount();

    // 2. PartnerWhiteLabelPage sem WhatsApp/PIX reais exibe aviso amarelo e inicializa WhatsApp vazio
    mockFetchRoutes({
      '/api/v1/partner/profiles': [
        {
          id: 'prof-empty-1',
          tenant_id: 'tenant-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema Principal',
          version: 1,
          display_brand: 'Estrela TV',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          is_active: true,
        },
      ],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: '',
        pix_key_type: 'PHONE',
        merchant_name: '',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        support_whatsapp: '',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/quotas': null,
      '/api/v1/partner/payments': { summary: { paid_count: 0, paid_total_brl: 0, pending_count: 0 }, payments: [] },
      '/api/v1/partner/customers': [],
    });

    const wlRender = render(
      <MemoryRouter initialEntries={['/partner/whitelabel']}>
        <PartnerWhiteLabelPage />
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText(/WhatsApp de Atendimento/i)).toHaveValue('');
    const wlWarning = await screen.findByTestId('whitelabel-pix-wa-warning');
    expect(wlWarning).toHaveTextContent(
      /Coloque seu WhatsApp e sua Chave PIX reais para ativar o QR Code na TV dos seus clientes/i,
    );
    expect(screen.getByTestId('whitelabel-configure-pix-wa-btn')).toHaveAttribute(
      'href',
      '/partner/pix',
    );
    expect(wlRender.container.textContent).not.toMatch(/99999-0000|5511999990000|TENANT_DEFAULT/i);
    expect(EMOJI_REGEX.test(wlRender.container.textContent || '')).toBe(false);
    wlRender.unmount();

    // 3. PartnerPixPage sem chave PIX real exibe aviso amarelo e botão foca o campo da chave PIX
    const pixRender = render(<PartnerPixPage />);
    const pixWarning = await screen.findByTestId('pix-setup-warning-banner');
    expect(pixWarning).toHaveTextContent(
      /Coloque seu WhatsApp e sua Chave PIX reais para ativar o QR Code na TV dos seus clientes/i,
    );
    await user.click(screen.getByTestId('pix-setup-warning-focus-btn'));
    expect(screen.getByLabelText(/Sua Chave PIX/i)).toHaveFocus();
    expect(pixRender.container.textContent).not.toMatch(/EMV CRC16|BR Code|5511999990000|NEWLAUNCHER/i);
    expect(EMOJI_REGEX.test(pixRender.container.textContent || '')).toBe(false);
  }, 20_000);

  it('garante zero jargão técnico (Device Owner, EMV CRC16, BR Code, Tenant Isolado) e zero emojis nas telas Partner, além de DEFAULT_APK_DOWNLOAD_URL atualizado e Limpar TV 1-clique em Clientes', async () => {
    const user = userEvent.setup({ delay: null });

    expect(DEFAULT_APK_DOWNLOAD_URL).toBe('https://nossacidade.site/tv');

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/devices/dev-1/commands': { id: 'cmd-clean-1', status: 'PENDING' },
      '/api/v1/partner/devices': [
        {
          id: 'dev-1',
          tenant_id: 'tenant-1',
          customer_id: 'cust-1',
          customer_name: 'Carlos Silva',
          alias: 'TV Sala',
          model: 'MXQ Pro 4K',
          online_status: 'ONLINE',
          vpn_status: 'OFF',
          direct_ok: true,
          device_owner_active: true,
        },
      ],
      '/api/v1/partner/customers': [
        {
          id: 'cust-1',
          tenant_id: 'tenant-1',
          name: 'Carlos Silva',
          phone: '(11) 98888-1111',
          status: 'ACTIVE',
          billing_due_day: 10,
          monthly_price_brl: 35,
          show_due_date_on_tv: true,
          due_status: 'OK',
          quick_install_code: '482915',
          quick_install_url: 'https://nossacidade.site/482915',
          devices: [
            {
              id: 'dev-1',
              alias: 'TV Sala',
              model: 'MXQ Pro 4K',
              online_status: 'ONLINE',
              launcher_locked: false,
            },
          ],
        },
      ],
      '/api/v1/partner/profiles': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/licenses': [],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/plan': null,
      '/api/v1/partner/quotas': null,
    });

    // DevicesPage
    const devRender = render(<PartnerDevicesPage />);
    expect(await screen.findByRole('heading', { name: 'TV Sala' })).toBeInTheDocument();
    expect(screen.getByText(/Modo Automático Total \(Sem Clique na TV\)/i)).toBeInTheDocument();
    expect(devRender.container.textContent).not.toMatch(/Device Owner|EMV CRC16|BR Code|Tenant Isolado/i);
    expect(EMOJI_REGEX.test(devRender.container.textContent || '')).toBe(false);
    devRender.unmount();

    // CustomersPage + botão 1-clique Limpar TV
    const custRender = render(<PartnerCustomersPage />);
    expect(await screen.findByText('Carlos Silva')).toBeInTheDocument();
    await user.click(screen.getByTestId('customer-more-actions-cust-1'));
    await user.click(screen.getByTestId('customer-clean-tv-btn-cust-1'));
    await waitFor(() => {
      const cleanCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/devices/dev-1/commands') &&
          init?.method === 'POST' &&
          String(init.body).includes('RUN_DEVICE_CLEAN'),
      );
      expect(cleanCall).toBeDefined();
    });
    expect(custRender.container.textContent).not.toMatch(/Device Owner|EMV CRC16|BR Code|Tenant Isolado|AES-256/i);
    expect(EMOJI_REGEX.test(custRender.container.textContent || '')).toBe(false);
    custRender.unmount();

    // AppsPage & LicensesPage
    const appsRender = render(<PartnerAppsPage />);
    expect(await screen.findByRole('heading', { name: /Meu App de TV/i })).toBeInTheDocument();
    expect(appsRender.container.textContent).not.toMatch(/Device Owner|EMV CRC16|BR Code|Tenant Isolado|Pacote Android/i);
    expect(EMOJI_REGEX.test(appsRender.container.textContent || '')).toBe(false);
    appsRender.unmount();

    const licRender = render(<PartnerLicensesPage />);
    expect(await screen.findByRole('heading', { name: /Licenças Ativas/i })).toBeInTheDocument();
    expect(licRender.container.textContent).not.toMatch(/Device Owner|EMV CRC16|BR Code|Tenant Isolado|Nome do Pacote Android/i);
    expect(EMOJI_REGEX.test(licRender.container.textContent || '')).toBe(false);
  }, 20_000);

  it('exibe cartão amarelo amigável no AiCustomerImportModal quando API retorna AI_NOT_CONFIGURED / 503 e permite fechar para cadastrar manualmente em 1 clique', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();
    const onFallbackManual = vi.fn();

    mockFetchRoutes({
      '/api/v1/partner/ai/parse-customers': () =>
        errorResponse(
          'AI_NOT_CONFIGURED',
          'Chave API da OpenAI/OpenRouter ainda não configurada pelo Master.',
          503,
        ),
    });

    const { container } = render(
      <AiCustomerImportModal
        open
        onClose={onClose}
        quotas={null}
        onImported={vi.fn()}
        onRequestUpgrade={vi.fn()}
        onFallbackManual={onFallbackManual}
      />,
    );

    // Aba de voz/texto e tenta extrair
    await user.click(screen.getByRole('tab', { name: /Fala \/ Microfone/i }));
    fireEvent.change(screen.getByLabelText(/Transcrição ao vivo ou texto colado/i), {
      target: { value: 'João Silva 11 98888-7777 vence dia 10' },
    });
    await user.click(screen.getByRole('button', { name: /Extrair Clientes com GPT-6 Luna/i }));

    // Cartão amarelo amigável (sem erro técnico 500/503)
    const card = await screen.findByTestId('ai-not-configured-card');
    expect(card).toHaveTextContent(/ainda está sendo ativada pelo administrador/i);
    expect(container.textContent).not.toMatch(/HTTP 500|HTTP 503|Erro na API/i);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Botão 1-clique fecha e aciona cadastro manual
    await user.click(screen.getByTestId('ai-fallback-manual-btn'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onFallbackManual).toHaveBeenCalledTimes(1);
  }, 15_000);
});
