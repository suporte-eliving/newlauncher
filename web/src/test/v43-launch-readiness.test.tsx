import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { CustomerInstallPage } from '../pages/CustomerInstallPage';
import { LandingPage } from '../pages/landing/LandingPage';
import { MasterLayout } from '../pages/master/MasterLayout';
import { ResellerPublicPage } from '../pages/ResellerPublicPage';
import type { AuthUser, PublicCustomerInstallInfo } from '../types/api';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const GLOBAL_CSS_PATH = path.resolve(__dirname, '../styles/global.css');
const LANDING_CSS_PATH = path.resolve(__dirname, '../styles/landing.css');
const INDEX_HTML_PATH = path.resolve(__dirname, '../../index.html');

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NewLauncher v4.3 — Auditoria "Pronto para Vender Amanhã"', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('(a) exibe versão v5.1.0 na LandingPage e index.html, com zero referências a v4.0/v4.3/v5.0.0 ou easypanel e link /tv oficial', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <LandingPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    const renderedText = container.textContent || '';
    expect(renderedText).toContain('v5.1.0');
    expect(renderedText).not.toMatch(/\bv5\.0\.0\b/i);
    expect(renderedText).not.toMatch(/\bv4\.3\b/i);
    expect(renderedText).not.toMatch(/\bv4\.0\b/i);
    expect(renderedText).not.toMatch(/easypanel/i);
    expect(renderedText).toContain('Sua Conta Isolada');
    expect(renderedText).not.toContain('Tenant Isolado');
    expect(EMOJI_REGEX.test(renderedText)).toBe(false);

    const footerApkLink = screen.getByRole('link', { name: /Baixar APK Android TV \/ TV Box/i });
    expect(footerApkLink).toHaveAttribute('href', 'https://nossacidade.site/tv');

    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    expect(indexHtml).toContain('NewLauncher v5.1.0');
    expect(indexHtml).toContain('"softwareVersion": "5.1.0"');
    expect(indexHtml).not.toMatch(/\bv5\.0\.0\b/i);
    expect(indexHtml).not.toMatch(/\bv4\.3\b/i);
    expect(indexHtml).not.toMatch(/\bv4\.0\b/i);
    expect(indexHtml).not.toMatch(/easypanel/i);
  });

  it('(b) exibe banner "Configuração pendente para vender" no MasterLayout quando PIX Master ou IA estão pendentes e oculta quando ambos configurados', async () => {
    const user = userEvent.setup({ delay: null });
    const masterUser: AuthUser = {
      id: 'u-master-43',
      email: 'master@nossacidade.site',
      role: 'super_admin',
      tenant_id: null,
    };

    // Caso 1: PIX placeholder + IA não configurada -> banner visível + botão "Configurar Agora" navega para /master/monetization
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/master/monetization/settings')) {
        return okJson({
          master_pix_key: '+5511999990000',
          master_pix_key_type: 'PHONE',
          master_pix_merchant_name: 'NEWLAUNCHER',
          master_pix_merchant_city: 'SAO PAULO',
          ai_provider: 'openai',
          ai_model: 'gpt-6-luna',
          ai_api_key_configured: false,
        });
      }
      return okJson([]);
    });

    const firstRender = render(
      <MemoryRouter initialEntries={['/master']}>
        <AuthProvider initialUser={masterUser}>
          <Routes>
            <Route path="/master" element={<MasterLayout />}>
              <Route index element={<div data-testid="master-home-stub">Visão Geral Stub</div>} />
              <Route
                path="monetization"
                element={<div data-testid="master-monetization-stub">Monetização Stub</div>}
              />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    const banner = await screen.findByTestId('master-setup-pending-banner');
    expect(banner).toHaveTextContent(/Configuração pendente para vender:/i);
    expect(banner).toHaveTextContent(/Chave PIX Master/i);
    expect(banner).toHaveTextContent(/Chave IA GPT-6 Luna/i);

    await user.click(screen.getByRole('button', { name: /Configurar Agora/i }));
    expect(await screen.findByTestId('master-monetization-stub')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(firstRender.container.textContent || '')).toBe(false);
    firstRender.unmount();

    // Caso 2: Chave PIX Master real + ai_api_key_configured=true -> banner oculto
    fetchSpy.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/master/monetization/settings')) {
        return okJson({
          master_pix_key: 'financeiro@minhaempresa.com.br',
          master_pix_key_type: 'EMAIL',
          master_pix_merchant_name: 'MINHA EMPRESA TV',
          master_pix_merchant_city: 'SAO PAULO',
          ai_provider: 'openai',
          ai_model: 'gpt-6-luna',
          ai_api_key_configured: true,
          ai_api_key_mask: 'sk-...9876',
        });
      }
      return okJson([]);
    });

    render(
      <MemoryRouter initialEntries={['/master']}>
        <AuthProvider initialUser={masterUser}>
          <Routes>
            <Route path="/master" element={<MasterLayout />}>
              <Route index element={<div data-testid="master-home-stub">Visão Geral Stub</div>} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('master-home-stub')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) =>
          String(url).includes('/api/v1/master/monetization/settings'),
        ),
      ).toBe(true);
    });
    expect(screen.queryByTestId('master-setup-pending-banner')).not.toBeInTheDocument();
  });

  it('(c) CustomerInstallPage oculta WhatsApp quando ausente ou placeholder e exibe "BAIXAR APP DA TV AGORA" + "Instalar pelo Pendrive"', () => {
    const baseInfo: PublicCustomerInstallInfo = {
      code: '739104',
      public_url: 'https://nossacidade.site/739104',
      customer_first_name: 'Dona Maria',
      reseller_slug: 'familia-tv',
      display_brand: 'Família TV HD',
      logo_url: null,
      support_whatsapp: '+5511999990000',
      whatsapp_url: 'https://wa.me/5511999990000',
      download_apk_url: '',
      apk_version_name: '4.3.2',
      tv_app_name: 'Play TV',
      has_tv_app_apk: true,
      theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
    };

    const { container, rerender } = render(<CustomerInstallPage info={baseInfo} />);

    // Botão principal gigante com fallback /b/739104 quando download_apk_url vazio
    const downloadBtn = screen.getByTestId('customer-download-apk-btn');
    expect(downloadBtn).toHaveTextContent(/BAIXAR APP DA TV AGORA/i);
    expect(downloadBtn).toHaveAttribute('href', '/b/739104');

    // Opção 1-clique "Instalar pelo Pendrive"
    const pendriveBtn = screen.getByTestId('customer-pendrive-download-btn');
    expect(pendriveBtn).toHaveTextContent(/Instalar pelo Pendrive/i);
    expect(pendriveBtn).toHaveAttribute('href', '/b/739104');

    // Código de ativação preservado intacto sem espaços inseridos no texto
    expect(screen.getByTestId('customer-install-code')).toHaveTextContent('739104');

    // WhatsApp placeholder (+5511999990000) completamente oculto
    expect(screen.queryByTestId('customer-whatsapp-help-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /WhatsApp/i })).not.toBeInTheDocument();
    expect(container.textContent || '').not.toContain('999990000');
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // WhatsApp null/vazio também oculta o botão
    rerender(
      <CustomerInstallPage
        info={{
          ...baseInfo,
          support_whatsapp: null,
          whatsapp_url: null,
          download_apk_url: 'https://media.nossacidade.site/releases/newlauncher-tv-v4.3.2-release.apk',
        }}
      />,
    );
    expect(screen.queryByTestId('customer-whatsapp-help-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('customer-download-apk-btn')).toHaveAttribute(
      'href',
      'https://media.nossacidade.site/releases/newlauncher-tv-v4.3.2-release.apk',
    );
  });

  it('(d) ResellerPublicPage não renderiza telefone +5511999990000 nem QR Code PIX falso (NEWLAUNCHER) quando não configurados', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/public/resellers/revenda-limpa')) {
        return okJson({
          slug: 'revenda-limpa',
          public_url: 'https://nossacidade.site/revenda-limpa',
          brand_name: 'Revenda Limpa TV',
          display_brand: 'Revenda Limpa TV',
          primary_button_label: 'Assistir TV',
          banner_title: 'Revenda Limpa Cinema 4K',
          banner_subtitle: 'Estabilidade e suporte dedicado.',
          support_whatsapp: '+5511999990000',
          whatsapp_url: 'https://wa.me/5511999990000',
          download_apk_url: 'https://nossacidade.site/tv',
          logo_url: null,
          banner_image_url: null,
          background_url: null,
          show_pix_on_tv: true,
          show_due_date_on_tv: true,
          theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
          carousel_slides: [],
          front_shortcuts: [],
          pix: {
            enabled: true,
            merchant_name: 'NEWLAUNCHER',
            default_amount_brl: 35,
            brcode_payload:
              '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304B13F',
          },
        });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/revenda-limpa']}>
        <Routes>
          <Route path="/:slug" element={<ResellerPublicPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const portal = await screen.findByTestId('reseller-public-portal');
    expect(portal).toBeInTheDocument();

    // Nenhum botão de WhatsApp nem card de PIX falso renderizado
    expect(screen.queryByTestId('reseller-header-whatsapp-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reseller-hero-whatsapp-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reseller-public-pix-card')).not.toBeInTheDocument();
    expect(container.querySelector('[data-testid="nl-qrcode-svg"]')).toBeNull();

    // Nenhum resquício de telefone placeholder ou merchant PIX falso no HTML inteiro
    const fullHtml = container.innerHTML;
    expect(fullHtml).not.toContain('999990000');
    expect(fullHtml).not.toContain('99999-0000');
    expect(fullHtml).not.toContain('NEWLAUNCHER');
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('(e) global.css e landing.css proíbem transition: all e implementam prefers-reduced-motion, easing suave, hover gating e mobile 44px', () => {
    const globalCss = fs.readFileSync(GLOBAL_CSS_PATH, 'utf8');
    const landingCss = fs.readFileSync(LANDING_CSS_PATH, 'utf8');

    for (const [name, css] of [
      ['global.css', globalCss],
      ['landing.css', landingCss],
    ] as const) {
      expect(css, `${name} não pode conter transition: all`).not.toMatch(/transition\s*:\s*all\b/i);
      expect(css, `${name} deve conter prefers-reduced-motion`).toContain(
        'prefers-reduced-motion: reduce',
      );
      expect(css, `${name} deve conter easing cubic-bezier(0.23, 1, 0.32, 1)`).toContain(
        'cubic-bezier(0.23, 1, 0.32, 1)',
      );
      expect(css, `${name} deve proteger hover em dispositivos touch`).toContain(
        '@media (hover: hover) and (pointer: fine)',
      );
      expect(css, `${name} deve aplicar scale(0.97) tátil em :active`).toContain('scale(0.97)');
      expect(css, `${name} deve aplicar overflow-x: clip para zero overflow horizontal`).toContain(
        'overflow-x: clip',
      );
      expect(css, `${name} deve garantir min-height: 44px em mobile`).toContain('min-height: 44px');
    }
  });
});
