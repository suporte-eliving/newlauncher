import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { CustomerInstallPage } from '../pages/CustomerInstallPage';
import { InteractiveTvSimulator } from '../pages/landing/InteractiveTvSimulator';
import { LandingPage } from '../pages/landing/LandingPage';
import { ResellerPublicPage } from '../pages/ResellerPublicPage';
import {
  isProtectedVpnPackage,
  NEVER_ROUTE_PREFIXES,
  NEVER_ROUTE_THROUGH_VPN_PACKAGES,
  SECURITY_POLICY_VERSION,
  validatePackageForVpn,
  VPN_ALLOWLIST_RULE,
} from '../security/protectedApps';
import type { PublicCustomerInstallInfo } from '../types/api';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const INDEX_HTML_PATH = path.resolve(__dirname, '../../index.html');

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NewLauncher v4.3.2 — Segurança 127 Apps Oficiais & Posicionamento Multi-Marca Universal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('sincroniza schema_version 2.3.0 com exatamente 127 pacotes únicos e 8 prefixos bloqueados case-insensitive', () => {
    expect(SECURITY_POLICY_VERSION).toBe('2.3.0');
    expect(VPN_ALLOWLIST_RULE).toBe('STRICT_POSITIVE_ALLOWLIST_ONLY');

    // Exatamente 127 pacotes sem duplicatas (mesmo em lowercase)
    expect(NEVER_ROUTE_THROUGH_VPN_PACKAGES).toHaveLength(127);
    const uniqueLower = new Set(NEVER_ROUTE_THROUGH_VPN_PACKAGES.map((pkg) => pkg.toLowerCase()));
    expect(uniqueLower.size).toBe(127);

    // Exatamente 8 prefixos oficiais
    expect(NEVER_ROUTE_PREFIXES).toEqual([
      'com.android.',
      'com.google.android.',
      'android.',
      'com.newlauncher.',
      'com.tvguard.',
      'com.amazon.',
      'com.apple.atve.',
      'com.xiaomi.mitv.',
    ]);

    // Casos críticos obrigatórios + mixed-case / uppercase / lowercase
    const mandatoryBlockedCases = [
      'com.lonelycatgames.Xplore',
      'com.lonelycatgames.xplore',
      'COM.LONELYCATGAMES.XPLORE',
      'com.cloudmosa.puffinTV',
      'com.cloudmosa.puffintv',
      'COM.CLOUDMOSA.PUFFINTV',
      'br.com.gabba.Caixa',
      'br.com.gabba.caixa',
      'BR.COM.GABBA.CAIXA',
      'br.com.claro.now.smarttvclient',
      'BR.COM.CLARO.NOW.SMARTTVCLIENT',
      'com.tid.enjoy',
      'br.com.skymais',
      'com.apple.atve.androidtv.appletv',
      'com.nu.production',
      'org.smarttube.stable',
      'org.smarttube.beta',
      'com.amazon.firetv.youtube',
      'com.amazon.avod',
      'com.cbs.ca',
      'com.mercadolibre.android.mplay_tv',
      'br.tv.horizonte.android.premierefc',
      'deezer.android.tv',
      'com.esaba.downloader',
      'com.stremio.one',
      'cm.aptoidetv.pt',
      'cm.aptoide.pt',
      'com.itau',
      'com.bradesco',
      'br.com.bb.android',
      'br.gov.meugovbr',
      'com.droidlogic.mboxlauncher',
      'com.tvguard.vpn',
      'com.newlauncher.tv.debug',
      // Prefixo ecossistema em qualquer capitalização
      'com.amazon.fireos.settings',
      'COM.AMAZON.NEWAPP',
      'com.apple.atve.future.app',
      'COM.XIAOMI.MITV.SYSTEM',
      'com.newlauncher.extra',
      'com.tvguard.extra',
    ];

    for (const pkg of mandatoryBlockedCases) {
      expect(isProtectedVpnPackage(pkg), `Pacote deve ser bloqueado: ${pkg}`).toBe(true);
      const validation = validatePackageForVpn(`  ${pkg}  `);
      expect(validation.allowed, `validatePackageForVpn deve bloquear: ${pkg}`).toBe(false);
      expect(validation.reason).toMatch(/BLOQUEADO PELA POLÍTICA DE SEGURANÇA/i);
    }

    // Apps comerciais legítimos de TV continuam permitidos na allowlist positiva estrita
    const allowedCommercialApps = ['com.global.unitviptv', 'br.com.playtv.app', 'com.revenda.canais'];
    for (const pkg of allowedCommercialApps) {
      expect(isProtectedVpnPackage(pkg), `App comercial deveria ser permitido: ${pkg}`).toBe(false);
      const validation = validatePackageForVpn(pkg);
      expect(validation.allowed).toBe(true);
      expect(validation.normalizedPackage).toBe(pkg);
    }
  });

  it('exibe posicionamento Multi-Marca Universal e 127 apps protegidos na LandingPage, Bento, Tour, Simulador e FAQ', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <LandingPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    const fullText = container.textContent || '';
    expect(EMOJI_REGEX.test(fullText)).toBe(false);

    // Sem estigma "só MXQ"
    expect(fullText).not.toMatch(/caixinhas MXQ antigas/i);
    expect(fullText).not.toMatch(/TV Box MXQ antiga/i);

    // Trust bar e hero Multi-Marca
    const trustBar = screen.getByRole('region', { name: /Compatibilidade e segurança técnica/i });
    expect(trustBar).toHaveTextContent(/Multi-Marca Android 5–14/i);
    expect(trustBar).toHaveTextContent(/Mi Box, Fire TV, Google TV, TV Box e Smart TVs/i);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/TV Box e Android TV/i);

    // Bento Showcase com VPN Própria livre de bloqueio (sem lista defensiva de 127 apps na vitrine)
    expect(fullText).toMatch(/VPN Própria/i);
    expect(fullText).toMatch(/livre de bloqueio de qualquer operadora/i);
    expect(fullText).not.toContain('127 APPS SEMPRE FORA DA VPN');
    expect(fullText).not.toMatch(/R\$\s*100\s*\/\s*m[eê]s/i);

    // FAQ Multi-Marca Universal com marcas reais + nota transparente sobre sistemas não-Android
    const faqAccordion = screen.getByTestId('landing-faq-accordion');
    const faqMultiBrandBtn = within(faqAccordion).getByRole('button', {
      name: /Em quais marcas de TV Box e Smart TV funciona/i,
    });
    fireEvent.click(faqMultiBrandBtn);
    expect(faqMultiBrandBtn).toHaveAttribute('aria-expanded', 'true');
    const faqText = faqAccordion.textContent || '';
    expect(faqText).toContain('Xiaomi Mi Box/Stick');
    expect(faqText).toContain('Amazon Fire TV Stick');
    expect(faqText).toContain('Chromecast com Google TV');
    expect(faqText).toContain('Intelbras Izy Play');
    expect(faqText).toContain('Aquário STV');
    expect(faqText).toContain('Elsys Smarty');
    expect(faqText).toContain('Smart TVs Android (TCL, Philips, Philco, Sony e Hisense)');
    expect(faqText).toContain('Apple TV tvOS, Roku e TVs Samsung/LG');

    // Tour do Painel com diversidade de aparelhos (Mi Box, Fire TV, TV Box MXQ) + VPN Própria na aba APK
    const tourShell = screen.getByTestId('landing-panel-tour');
    const tourScope = within(tourShell);
    fireEvent.click(tourScope.getByRole('tab', { name: /Upload APK 1-Clique/i }));
    expect(tourShell).toHaveTextContent(/VPN Própria/i);

    fireEvent.click(tourScope.getByRole('tab', { name: /Galeria 16:9 de TVs/i }));
    expect(tourScope.getByTestId('tour-device-d1')).toHaveTextContent(/Mi Box Sala/i);
    expect(tourScope.getByTestId('tour-device-d2')).toHaveTextContent(/Fire TV Quarto/i);
    expect(tourScope.getByTestId('tour-device-d3')).toHaveTextContent(/TV Box MXQ Comércio/i);

    // Footer Multi-Marca
    expect(screen.getByRole('link', { name: /Baixar APK Android TV \/ TV Box/i })).toBeInTheDocument();
  }, 45_000);

  it('exibe VPN Própria e Radar Multi-Marca Android 5–14 no InteractiveTvSimulator', async () => {
    render(<InteractiveTvSimulator />);
    const sim = within(screen.getByTestId('landing-tv-simulator'));

    // Aba VPN Própria: infraestrutura dedicada BR livre de bloqueio
    fireEvent.click(sim.getByRole('tab', { name: /VPN Própria/i }));
    expect(
      (await sim.findAllByText(/Livre de bloqueio em qualquer operadora/i)).length,
    ).toBeGreaterThanOrEqual(1);

    // Aba Limpar TV: Radar Multi-Marca Android 5–14
    fireEvent.click(sim.getByRole('tab', { name: /Limpar TV/i }));
    expect(
      await sim.findByText(/Radar de Limpeza Turbo • Multi-Marca Android 5–14/i),
    ).toBeInTheDocument();
    expect(
      sim.getByText(/Radar de Limpeza Turbo para TV Box e Android TV/i),
    ).toBeInTheDocument();
  }, 20_000);

  it('exibe posicionamento Multi-Marca e VPN Própria limpa em CustomerInstallPage, ResellerPublicPage e index.html v4.3.2', async () => {
    // 1. CustomerInstallPage
    const installInfo: PublicCustomerInstallInfo = {
      code: '482915',
      public_url: 'https://nossacidade.site/482915',
      customer_first_name: 'Carlos',
      reseller_slug: 'estrela-tv',
      display_brand: 'Estrela TV 4K',
      logo_url: null,
      support_whatsapp: null,
      whatsapp_url: null,
      download_apk_url: 'https://nossacidade.site/b/482915',
      apk_version_name: '4.3.2',
      tv_app_name: 'Estrela Canais',
      has_tv_app_apk: true,
      theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
    };

    const customerRender = render(<CustomerInstallPage info={installInfo} />);
    expect(customerRender.container.textContent || '').toMatch(
      /TV Box, Fire TV, Mi Box, Google TV ou Smart TV Android/i,
    );
    expect(screen.getByTestId('customer-protected-apps-note')).toHaveTextContent(
      /VPN Própria integrada/i,
    );
    expect(EMOJI_REGEX.test(customerRender.container.textContent || '')).toBe(false);
    customerRender.unmount();

    // 2. ResellerPublicPage
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/public/resellers/multimarca-tv')) {
        return okJson({
          slug: 'multimarca-tv',
          public_url: 'https://nossacidade.site/multimarca-tv',
          brand_name: 'MultiMarca TV',
          display_brand: 'MultiMarca TV',
          primary_button_label: 'Assistir TV',
          banner_title: 'MultiMarca TV Oficial',
          banner_subtitle: null,
          support_whatsapp: null,
          whatsapp_url: null,
          download_apk_url: 'https://nossacidade.site/tv',
          logo_url: null,
          banner_image_url: null,
          background_url: null,
          show_pix_on_tv: false,
          show_due_date_on_tv: true,
          theme: { primaryColor: '#0C5CAB', accentColor: '#10b981', backgroundColor: '#09090b' },
          carousel_slides: [],
          front_shortcuts: [],
          pix: null,
        });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    });

    const portalRender = render(
      <MemoryRouter initialEntries={['/multimarca-tv']}>
        <Routes>
          <Route path="/:slug" element={<ResellerPublicPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const portal = await screen.findByTestId('reseller-public-portal');
    expect(portal).toHaveTextContent(/TV Box, Fire TV, Mi Box, Google TV ou Smart TV Android/i);
    expect(portal).toHaveTextContent(/VPN Própria integrada/i);
    await waitFor(() => {
      expect(document.title).toContain('Portal Oficial Android TV & TV Box');
    });
    expect(EMOJI_REGEX.test(portalRender.container.textContent || '')).toBe(false);

    // 3. index.html v4.4.0 Multi-Marca + VPN Própria + Pagamento Único
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    expect(html).toContain('"softwareVersion": "4.4.0"');
    expect(html).toContain('Sua Marca na TV Box e Android TV');
    expect(html).toContain('Fire TV Stick, Mi Box, Google TV');
    expect(html).toContain('Intelbras Izy Play');
    expect(html).toContain('VPN Própria');
    expect(html).toMatch(/pagamento único/i);
    expect(html).not.toMatch(/R\$\s*100\s*\/\s*m[eê]s/i);
    expect(html).not.toMatch(/TV Box MXQ antiga/i);
    expect(EMOJI_REGEX.test(html)).toBe(false);
  });
});
