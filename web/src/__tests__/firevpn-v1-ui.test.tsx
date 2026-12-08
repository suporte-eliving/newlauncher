import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { CustomerQuickLinkModal } from '../components/CustomerQuickLinkModal';
import { DeviceDiagnosticsModal } from '../components/DeviceDiagnosticsModal';
import { DeviceGalleryCard } from '../components/DeviceGalleryCard';
import { DeviceRemoteControlPanel } from '../components/DeviceRemoteControlPanel';
import { EnrollmentActivationModal } from '../components/EnrollmentActivationModal';
import { LandingPage } from '../pages/landing/LandingPage';
import { MasterMonetizationAiPage } from '../pages/master/MasterMonetizationAiPage';
import type { CustomerItem, DeviceItem } from '../types/api';

const EMOJI_REGEX =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
const FORBIDDEN_PARTNER_JARGON_REGEX =
  /Device Owner|EMV CRC16|BR Code|Tenant Isolado|AES-256|Pacote Android/i;

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const FIRESTICK_DEVICE: DeviceItem = {
  id: 'dev-firestick-01',
  tenant_id: 'tenant-alfa',
  tenant_name: 'Alfa TV',
  customer_id: 'cust-maria',
  customer_name: 'Maria Oliveira',
  alias: 'Fire Stick Quarto',
  model: 'Amazon Fire TV Stick 4K Max',
  android_version: '11',
  launcher_version: '1.0.0',
  tv_app_package: 'com.global.unitviptv',
  tv_app_version: '4.25.0',
  online_status: 'ONLINE',
  vpn_status: 'OFF',
  direct_ok: true,
  device_owner_active: false,
  license_status: 'ACTIVE',
  clean_health_status: 'CLEAN',
  storage_total_mb: 8192,
  storage_free_mb: 4200,
  device_type: 'FIRESTICK_VPN_ONLY',
  vpn_operation_mode: 'AUTO_ON_BLOCK',
};

const TVBOX_DEVICE: DeviceItem = {
  ...FIRESTICK_DEVICE,
  id: 'dev-tvbox-01',
  alias: 'TV Box Sala',
  model: 'MXQ Pro 4K',
  launcher_version: '5.1.0',
  device_type: 'TV_BOX_LAUNCHER',
  vpn_operation_mode: 'AUTO_ON_BLOCK',
};

const SAMPLE_CUSTOMER: CustomerItem = {
  id: 'cust-maria',
  tenant_id: 'tenant-alfa',
  name: 'Maria Oliveira',
  phone: '(11) 97777-8899',
  status: 'ACTIVE',
  quick_install_code: '654321',
  quick_install_url: 'https://nossacidade.site/654321',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NewLauncher Fire VPN v1.0.0 — UI, Site Oficial, /firevpn e Painéis', () => {
  it('rota /firevpn renderiza FireVpnDownloadPage com CTA /firevpn-apk, aviso 6 dígitos, 3 pilares, código Downloader dinâmico e compatibilidade transparente', async () => {
    const user = userEvent.setup({ delay: null });
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/public/firevpn-info')) {
        return okJson({
          app_name: 'NewLauncher Fire VPN',
          version: '1.0.0',
          version_code: 10000,
          package_name: 'com.newlauncher.firevpn',
          apk_download_url: '/firevpn-apk',
          page_url: 'https://nossacidade.site/firevpn',
          downloader_short_code: '592814',
          downloader_short_code_source: 'DATABASE',
          requires_activation_code: true,
          protected_apps_count: 127,
          never_route_prefixes_count: 8,
          default_operation_mode: 'AUTO_ON_BLOCK',
          compatible_models: [
            { name: 'Amazon Fire TV Stick Lite', fire_os: 'Fire OS 7', compatible: true },
            { name: 'Amazon Fire TV Stick 4K Max', fire_os: 'Fire OS 8', compatible: true },
            { name: 'Fire TV Stick 1ª / 2ª Geração (2016)', fire_os: 'Fire OS 5', compatible: false },
            { name: 'Novos modelos com Amazon Vega OS', fire_os: 'Vega OS', compatible: false },
          ],
        });
      }
      return okJson({});
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/firevpn']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    const page = await screen.findByTestId('firevpn-download-page');
    expect(page).toBeInTheDocument();

    // Header compacto com links válidos
    const header = screen.getByTestId('firevpn-header');
    expect(within(header).getByRole('link', { name: /Site Oficial/i })).toHaveAttribute('href', '/');
    expect(within(header).getByRole('link', { name: /Acessar Painel/i })).toHaveAttribute(
      'href',
      '/login',
    );

    // Hero, CTA e aviso de ativação
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /NewLauncher Fire VPN.*Amazon Fire TV Stick \(Sem Launcher\)/i,
      }),
    ).toBeInTheDocument();

    const cta = screen.getByTestId('firevpn-download-cta');
    expect(cta).toHaveAttribute('href', '/firevpn-apk');
    expect(cta).toHaveTextContent(/Baixar APK Fire VPN v1\.0\.0/i);

    expect(screen.getByTestId('firevpn-activation-notice')).toHaveTextContent(
      /Requer código de ativação de 6 dígitos fornecido pelo seu revendedor\/suporte/i,
    );

    // 3 Pilares
    const pillars = screen.getByTestId('firevpn-pillars');
    expect(pillars).toHaveTextContent(/Sem mexer na tela da Amazon/i);
    expect(pillars).toHaveTextContent(/Ativa sempre de guarda/i);
    expect(pillars).toHaveTextContent(/127 apps ficam 100% fora da VPN/i);

    // Guia Downloader hidratado com código dinâmico da API + botões copiar
    const guide = screen.getByTestId('firevpn-downloader-guide');
    expect(await within(guide).findByTestId('firevpn-downloader-code')).toHaveTextContent('592814');
    await user.click(within(guide).getByTestId('firevpn-copy-code-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith('592814');
    await user.click(within(guide).getByTestId('firevpn-copy-url-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith('https://nossacidade.site/firevpn-apk');

    // Compatibilidade transparente
    const compat = screen.getByTestId('firevpn-compatibility');
    expect(compat).toHaveTextContent(/Fire OS 6, 7 e 8/i);
    expect(compat).toHaveTextContent(/Fire OS 5/i);
    expect(compat).toHaveTextContent(/Vega OS/i);

    // Zero emojis e zero jargão proibido
    const text = container.textContent || '';
    expect(EMOJI_REGEX.test(text)).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(text)).toBe(false);
  });

  it('LandingPage renderiza link navbar Fire VPN, banner dedicado #fire-vpn e link no rodapé mantendo 100% das catracas', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <LandingPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    // Navbar link
    const navLink = screen.getByTestId('landing-nav-firevpn');
    expect(navLink).toHaveAttribute('href', '/firevpn');
    expect(navLink).toHaveTextContent(/^Fire VPN$/);

    // Banner dedicado com CTA para /firevpn
    const banner = screen.getByTestId('landing-firevpn-banner');
    expect(banner).toHaveTextContent(/NewLauncher Fire VPN para Amazon Fire TV Stick/i);
    expect(within(banner).getByTestId('landing-firevpn-cta')).toHaveAttribute('href', '/firevpn');

    // Rodapé
    const footerLink = screen.getByTestId('landing-footer-firevpn');
    expect(footerLink).toHaveAttribute('href', '/firevpn');
    expect(footerLink).toHaveTextContent(/Fire VPN \(Amazon Fire Stick\)/i);

    // Drawer mobile também exibe Fire VPN
    fireEvent.click(screen.getByLabelText(/Abrir menu de navegação/i));
    expect(screen.getByTestId('landing-mobile-nav-firevpn')).toHaveAttribute('href', '/firevpn');

    // Catracas P0 da Landing
    const faqButtons = within(screen.getByTestId('landing-faq-accordion')).getAllByRole('button');
    expect(faqButtons).toHaveLength(6);

    const fullText = container.textContent || '';
    expect(fullText).not.toMatch(/GPT-6|\bLuna\b/i);
    expect(fullText).not.toMatch(/R\$\s*100\s*\/\s*m[eê]s/i);
    expect(fullText).not.toMatch(/Smart VPN/i);
    expect(fullText).not.toMatch(/fora da VPN/i);
    expect(EMOJI_REGEX.test(fullText)).toBe(false);
  });

  it('DeviceGalleryCard exibe badges Fire Stick (Só VPN) + Auto no Bloqueio / Fixa 24h e rótulo Fire VPN / App TV sem regressão em TV_BOX_LAUNCHER', () => {
    const fireRender = render(<DeviceGalleryCard device={FIRESTICK_DEVICE} />);
    expect(screen.getByTestId(`device-card-firestick-badge-${FIRESTICK_DEVICE.id}`)).toHaveTextContent(
      'Fire Stick (Só VPN)',
    );
    expect(screen.getByTestId(`device-card-vpn-mode-badge-${FIRESTICK_DEVICE.id}`)).toHaveTextContent(
      'Auto no Bloqueio',
    );
    expect(fireRender.container).toHaveTextContent(/Fire VPN \/ App TV/i);
    expect(EMOJI_REGEX.test(fireRender.container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(fireRender.container.textContent || '')).toBe(false);
    fireRender.unmount();

    const fixedRender = render(
      <DeviceGalleryCard device={{ ...FIRESTICK_DEVICE, vpn_operation_mode: 'FIXED_24H' }} />,
    );
    expect(screen.getByTestId(`device-card-vpn-mode-badge-${FIRESTICK_DEVICE.id}`)).toHaveTextContent(
      'Fixa 24h',
    );
    fixedRender.unmount();

    const tvBoxRender = render(<DeviceGalleryCard device={TVBOX_DEVICE} />);
    expect(
      screen.queryByTestId(`device-card-firestick-badge-${TVBOX_DEVICE.id}`),
    ).not.toBeInTheDocument();
    expect(tvBoxRender.container).toHaveTextContent(/Launcher \/ App TV/i);
    tvBoxRender.unmount();
  });

  it('DeviceRemoteControlPanel e DeviceDiagnosticsModal trocam modo VPN via PATCH .../shield', async () => {
    const user = userEvent.setup({ delay: null });
    const shieldPatches: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.includes(`/api/v1/partner/devices/${FIRESTICK_DEVICE.id}/shield`) && method === 'PATCH') {
        const parsed = JSON.parse(bodyStr || '{}') as Record<string, unknown>;
        shieldPatches.push({ url, body: parsed });
        return okJson({
          device: {
            ...FIRESTICK_DEVICE,
            vpn_operation_mode: parsed.vpn_operation_mode,
          },
          vpn_operation_mode: parsed.vpn_operation_mode,
          device_type: 'FIRESTICK_VPN_ONLY',
        });
      }

      if (url.includes(`/api/v1/partner/devices/${FIRESTICK_DEVICE.id}/diagnostics`) && method === 'GET') {
        return okJson({
          device: FIRESTICK_DEVICE,
          support_fast_poll_active: false,
          latest_launcher_version: '5.1.0',
          latest_launcher_version_code: 50100,
          latest_snapshot: null,
          recent_heartbeats: [],
          recent_commands: [],
          recent_connectivity_events: [],
          recent_vpn_sessions: [],
          open_alerts: [],
          latest_clean_report: null,
          analysis: {
            health_score: 98,
            overall_status: 'OK',
            storage_spoofed: false,
            ram_spoofed: false,
            storage_drop_percent_7d: null,
            whatsapp_summary_text: 'Fire Stick operando perfeitamente.',
            issues: [],
          },
        });
      }

      return okJson({});
    });

    // 1. DeviceRemoteControlPanel
    const remoteRender = render(
      <DeviceRemoteControlPanel
        device={FIRESTICK_DEVICE}
        customers={[SAMPLE_CUSTOMER]}
        apps={[]}
        scope="partner"
      />,
    );

    const remoteSelector = screen.getByTestId('firevpn-mode-selector');
    expect(within(remoteSelector).getByTestId('vpn-mode-auto-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(remoteSelector).getByTestId('vpn-mode-fixed-btn'));

    await waitFor(() => {
      expect(shieldPatches).toContainEqual({
        url: expect.stringContaining(`/api/v1/partner/devices/${FIRESTICK_DEVICE.id}/shield`),
        body: { vpn_operation_mode: 'FIXED_24H', sync_now: true },
      });
    });
    expect(within(remoteSelector).getByTestId('vpn-mode-fixed-btn')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    remoteRender.unmount();

    // 2. DeviceDiagnosticsModal
    const diagRender = render(
      <DeviceDiagnosticsModal
        device={{ ...FIRESTICK_DEVICE, vpn_operation_mode: 'FIXED_24H' }}
        scope="partner"
        onClose={vi.fn()}
      />,
    );

    const diagSelector = await screen.findByTestId('firevpn-mode-selector');
    await user.click(within(diagSelector).getByTestId('vpn-mode-auto-btn'));

    await waitFor(() => {
      expect(shieldPatches).toContainEqual({
        url: expect.stringContaining(`/api/v1/partner/devices/${FIRESTICK_DEVICE.id}/shield`),
        body: { vpn_operation_mode: 'AUTO_ON_BLOCK', sync_now: true },
      });
    });
    diagRender.unmount();
  });

  it('EnrollmentActivationModal e CustomerQuickLinkModal alternam abas TV Box <-> Fire TV Stick e copiam instruções Fire Stick com código 6 dígitos', async () => {
    const user = userEvent.setup({ delay: null });
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/partner/install-kit')) {
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template: 'TV Box codigo [CODIGO_DO_CLIENTE]',
          firevpn_version: '1.0.0',
          firevpn_page_url: 'https://nossacidade.site/firevpn',
          firevpn_apk_url: 'https://nossacidade.site/firevpn-apk',
          firevpn_downloader_code: '592814',
          firevpn_downloader_code_source: 'DATABASE',
          firevpn_whatsapp_template:
            'Ola! Fire VPN no Fire Stick: digite 592814 (ou nossacidade.site/firevpn-apk) e use o codigo [CODIGO_DO_CLIENTE]',
        });
      }
      return okJson({});
    });

    // 1. EnrollmentActivationModal
    const enrollRender = render(
      <EnrollmentActivationModal
        open
        onClose={vi.fn()}
        customerName="Maria Oliveira"
        tokenInfo={{
          enrollment_token: 'nl_enr_fire_01',
          short_code: '654321',
          download_apk_url: 'https://nossacidade.site/tv',
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }}
      />,
    );

    expect(screen.getByTestId('install-tab-tvbox')).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByTestId('install-tab-firestick'));

    expect(screen.getByTestId('install-tab-firestick')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('firestick-downloader-code')).toHaveTextContent('592814');
    expect(screen.getByTestId('firestick-apk-url')).toHaveTextContent('nossacidade.site/firevpn-apk');
    expect(screen.getByTestId('firestick-page-url')).toHaveTextContent('nossacidade.site/firevpn');
    expect(screen.getByTestId('firestick-activation-code')).toHaveTextContent('654321');

    await user.click(screen.getByTestId('firestick-copy-whatsapp-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('592814'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('654321'));
    expect(EMOJI_REGEX.test(enrollRender.container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(enrollRender.container.textContent || '')).toBe(false);
    enrollRender.unmount();

    // 2. CustomerQuickLinkModal
    writeTextSpy.mockClear();
    const quickRender = render(
      <CustomerQuickLinkModal
        open
        onClose={vi.fn()}
        customerId="cust-maria"
        customerName="Maria Oliveira"
        customerPhone="11977778899"
        quickInstallCode="654321"
        quickInstallUrl="https://nossacidade.site/654321"
      />,
    );

    expect(screen.getByTestId('install-tab-tvbox')).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByTestId('install-tab-firestick'));

    expect(await screen.findByTestId('firestick-downloader-code')).toHaveTextContent('592814');
    expect(screen.getByTestId('firestick-activation-code')).toHaveTextContent('654321');
    await user.click(screen.getByTestId('firestick-copy-whatsapp-btn'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('592814'));
    expect(writeTextSpy).toHaveBeenCalledWith(expect.stringContaining('654321'));
    expect(EMOJI_REGEX.test(quickRender.container.textContent || '')).toBe(false);
    expect(FORBIDDEN_PARTNER_JARGON_REGEX.test(quickRender.container.textContent || '')).toBe(false);
    quickRender.unmount();
  });

  it('MasterMonetizationAiPage valida e salva firevpn_downloader_code isoladamente sem alterar downloader_short_code', async () => {
    const user = userEvent.setup({ delay: null });
    const installPatches: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.includes('/api/v1/master/install-kit') && method === 'GET') {
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template: 'template',
          firevpn_version: '1.0.0',
          firevpn_page_url: 'https://nossacidade.site/firevpn',
          firevpn_apk_url: 'https://nossacidade.site/firevpn-apk',
          firevpn_downloader_code: '410293',
          firevpn_downloader_code_source: 'DATABASE',
          firevpn_whatsapp_template: 'template firevpn',
        });
      }

      if (url.includes('/api/v1/master/install-kit') && method === 'PATCH') {
        const parsed = JSON.parse(bodyStr || '{}') as Record<string, unknown>;
        installPatches.push(parsed);
        return okJson({
          apk_version: '5.1.0',
          short_url: 'https://nossacidade.site/tv',
          apk_download_url: 'https://nossacidade.site/tv',
          downloader_short_code: '738492',
          downloader_short_code_source: 'DATABASE',
          whatsapp_template: 'template',
          firevpn_version: '1.0.0',
          firevpn_page_url: 'https://nossacidade.site/firevpn',
          firevpn_apk_url: 'https://nossacidade.site/firevpn-apk',
          firevpn_downloader_code: parsed.firevpn_downloader_code ?? null,
          firevpn_downloader_code_source: parsed.firevpn_downloader_code ? 'DATABASE' : 'NONE',
          firevpn_whatsapp_template: 'template firevpn',
        });
      }

      if (url.includes('/api/v1/master/monetization/settings')) {
        return okJson({
          master_pix_key: 'financeiro@empresa.com',
          master_pix_key_type: 'EMAIL',
          master_pix_merchant_name: 'EMPRESA TV',
          master_pix_merchant_city: 'SAO PAULO',
          ai_provider: 'openai',
          ai_model: 'gpt-6-luna',
          ai_api_key_configured: true,
          downloader_short_code: '738492',
          firevpn_downloader_code: '410293',
        });
      }

      return okJson([]);
    });

    const masterRender = render(<MasterMonetizationAiPage />);
    await user.click(await screen.findByRole('tab', { name: /App PIX & Downloader/i }));
    const section = await screen.findByTestId('master-firevpn-downloader-section');
    const fireInput = within(section).getByTestId('master-firevpn-downloader-code-input');

    await waitFor(() => {
      expect(fireInput).toHaveValue('410293');
    });

    // Código inválido bloqueia PATCH e exibe alerta acessível
    await user.clear(fireInput);
    await user.type(fireInput, '12');
    await user.click(within(section).getByTestId('master-firevpn-downloader-code-save-btn'));
    expect(within(section).getByRole('alert')).toHaveTextContent(/4 e 10 números/i);
    expect(installPatches).toHaveLength(0);

    // Código válido atualiza preview ao vivo e envia PATCH apenas com firevpn_downloader_code
    await user.clear(fireInput);
    await user.type(fireInput, '592814');
    expect(within(section).getByTestId('master-firevpn-whatsapp-preview')).toHaveTextContent(
      '592814',
    );
    await user.click(within(section).getByTestId('master-firevpn-downloader-code-save-btn'));

    await waitFor(() => {
      expect(installPatches).toContainEqual({ firevpn_downloader_code: '592814' });
    });
    expect(EMOJI_REGEX.test(masterRender.container.textContent || '')).toBe(false);
    masterRender.unmount();
  });

  it('guardião Fire VPN v1.0.0: zero emojis, zero CSS proibido (transition: all, 100vh/90vh, scale(0)) e zero alert/confirm/prompt', () => {
    const cssFiles = [
      path.resolve(__dirname, '../styles/firevpn.css'),
      path.resolve(__dirname, '../styles/global.css'),
      path.resolve(__dirname, '../styles/landing.css'),
    ];
    for (const cssPath of cssFiles) {
      const css = fs.readFileSync(cssPath, 'utf8');
      expect(css, `transition: all encontrado em ${path.basename(cssPath)}`).not.toMatch(
        /transition\s*:\s*all/i,
      );
      expect(css, `100vh/90vh encontrado em ${path.basename(cssPath)}`).not.toMatch(
        /\b100vh\b|\b90vh\b/i,
      );
      expect(css, `scale(0) encontrado em ${path.basename(cssPath)}`).not.toMatch(/scale\(0\)/i);
    }

    const fireVpnCss = fs.readFileSync(path.resolve(__dirname, '../styles/firevpn.css'), 'utf8');
    expect(fireVpnCss).toContain('@media (max-width: 640px)');
    expect(fireVpnCss).toContain('.nl-fv-brand-sub');
    expect(fireVpnCss).toContain('flex-wrap: nowrap');
    expect(fireVpnCss).toContain('min-height: 44px');

    const tsxFiles = [
      path.resolve(__dirname, '../pages/public/FireVpnDownloadPage.tsx'),
      path.resolve(__dirname, '../components/DeviceGalleryCard.tsx'),
      path.resolve(__dirname, '../components/DeviceRemoteControlPanel.tsx'),
      path.resolve(__dirname, '../components/DeviceDiagnosticsModal.tsx'),
      path.resolve(__dirname, '../components/EnrollmentActivationModal.tsx'),
      path.resolve(__dirname, '../components/CustomerQuickLinkModal.tsx'),
    ];
    for (const filePath of tsxFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(EMOJI_REGEX.test(src), `Emoji encontrado em ${path.basename(filePath)}`).toBe(false);
      expect(src, `window.alert/confirm/prompt em ${path.basename(filePath)}`).not.toMatch(
        /window\.(alert|confirm|prompt)\s*\(/,
      );
    }
  });
});
