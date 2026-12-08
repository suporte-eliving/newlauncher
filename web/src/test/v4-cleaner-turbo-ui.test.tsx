import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { normalizeProfile, normalizeThemeConfig } from '../api/client';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';
import type { PartnerQuotaSummary } from '../types/api';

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

const SAMPLE_QUOTAS: PartnerQuotaSummary = {
  tenant_id: 'tenant-cleaner-1',
  billing_mode: 'FIXED_PLAN',
  is_trial: false,
  plan_name: 'Plano Fixo 100 Clientes',
  plan_price_brl: 100,
  max_clients: 100,
  active_clients_count: 10,
  remaining_slots: 90,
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
    cycle_used: 0,
    cycle_cap: 150,
    total_registrations: 0,
    badge_text: 'IA Grátis: faltam 6 dias',
    monthly_price_brl: 50,
  },
};

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('v4.1 — Limpar TV Turbo (Zero-Root & Anti-Vírus) no Editor White Label', () => {
  it('alterna para Modo Fábrica Enxuto (Somente Apps Escolhidos) e toggles de Auto-Boost, salva no PATCH sem consumir crédito e mantém zero emojis', async () => {
    const user = userEvent.setup({ delay: null });

    let savedProfile: Record<string, unknown> = {
      id: 'prof-cleaner-1',
      tenant_id: 'tenant-cleaner-1',
      scope: 'TENANT_DEFAULT',
      name: 'Perfil Padrão Smart TV',
      version: 1,
      display_brand: 'Minha TV Turbo',
      primary_button_label: 'Assistir TV',
      tv_app_package: null,
      show_common_apps_section: true,
      is_active: true,
    };

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/white-label/preview-cost': () =>
        new Response(
          JSON.stringify({
            success: true,
            data: {
              image_changed: false,
              app_changed: false,
              free_image_will_be_used: false,
              free_app_will_be_used: false,
              credits_required: 0,
              current_credits: 2,
              has_enough_quota: true,
              missing_credits: 0,
              confirmation_message: '',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      '/api/v1/partner/profiles/prof-cleaner-1': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          savedProfile = {
            ...savedProfile,
            version: 2,
            cleaner_keep_standard_streaming: body.cleaner_keep_standard_streaming,
            cleaner_auto_boost_on_tv_launch: body.cleaner_auto_boost_on_tv_launch,
            cleaner_auto_boost_on_boot: body.cleaner_auto_boost_on_boot,
            theme: body.theme,
            theme_json: body.theme,
          };
          return new Response(JSON.stringify({ success: true, data: savedProfile }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ success: true, data: savedProfile }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      '/api/v1/partner/profiles': () =>
        new Response(JSON.stringify({ success: true, data: [savedProfile] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      '/api/v1/partner/quotas': SAMPLE_QUOTAS,
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    const { container } = render(<PartnerWhiteLabelPage />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Nome exibido na TV/i)).toHaveValue('Minha TV Turbo');
    });
    await user.click(screen.getByTestId('wl-tab-comportamento'));
    expect(
      screen.getByRole('heading', {
        name: /Limpar TV Turbo & Velocidade da TV Box \(Sem Root \/ Sem ADB\)/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Ajustes do Limpar TV são 100% gratuitos \(não consomem cota de imagem nem crédito de alteração\)\./i,
      ),
    ).toBeInTheDocument();

    // Padrões retrocompatíveis: Modo Padrão Seguro + ambos os Auto-Boosts ligados
    const safeModeRadio = screen.getByLabelText(/Modo Padrão Seguro/i);
    const leanModeRadio = screen.getByLabelText(
      /Modo Fábrica Enxuto \(Somente Apps Escolhidos\)/i,
    );
    const boostTvCheckbox = screen.getByLabelText(
      /Acelerar RAM automaticamente antes de abrir a TV/i,
    );
    const boostBootCheckbox = screen.getByLabelText(
      /Otimizar TV Box automaticamente ao ligar/i,
    );

    expect(safeModeRadio).toBeChecked();
    expect(leanModeRadio).not.toBeChecked();
    expect(boostTvCheckbox).toBeChecked();
    expect(boostBootCheckbox).toBeChecked();

    // Verifica associação acessível WCAG label[for] -> input[id]
    for (const input of [safeModeRadio, leanModeRadio, boostTvCheckbox, boostBootCheckbox]) {
      const id = input.getAttribute('id');
      expect(id).toBeTruthy();
      expect(container.querySelector(`label[for="${id}"]`)).not.toBeNull();
    }

    // Alterna para Modo Fábrica Enxuto e desliga Auto-Boost ao ligar (mantendo Auto-Boost na TV ativo)
    await user.click(leanModeRadio);
    await user.click(boostBootCheckbox);

    expect(leanModeRadio).toBeChecked();
    expect(safeModeRadio).not.toBeChecked();
    expect(boostTvCheckbox).toBeChecked();
    expect(boostBootCheckbox).not.toBeChecked();

    // Valida higiene visual (zero emojis em toda a página)
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Publica e valida Blindagem #2 (preview-cost sem cobrança -> PATCH direto sem modal de crédito)
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-cleaner-1') &&
          init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}')) as {
        cleaner_keep_standard_streaming?: boolean;
        cleaner_auto_boost_on_tv_launch?: boolean;
        cleaner_auto_boost_on_boot?: boolean;
        theme?: Record<string, unknown>;
        theme_json?: Record<string, unknown>;
      };
      expect(body.cleaner_keep_standard_streaming).toBe(false);
      expect(body.cleaner_auto_boost_on_tv_launch).toBe(true);
      expect(body.cleaner_auto_boost_on_boot).toBe(false);
      expect(body.theme?.cleaner_keep_standard_streaming).toBe(false);
      expect(body.theme?.cleaner_auto_boost_on_tv_launch).toBe(true);
      expect(body.theme?.cleaner_auto_boost_on_boot).toBe(false);
      expect(body.theme_json?.cleaner_keep_standard_streaming).toBe(false);
    });

    // Blindagem #2 consultada sem abrir modal de débito de crédito nem upgrade PIX
    const previewCall = fetchSpy.mock.calls.find(
      ([url, init]) =>
        String(url).includes('/api/v1/partner/white-label/preview-cost') &&
        init?.method === 'POST',
    );
    expect(previewCall).toBeDefined();
    expect(
      JSON.parse(String(previewCall?.[1]?.body || '{}')).cleaner_keep_standard_streaming,
    ).toBe(false);
    expect(screen.queryByTestId('whitelabel-confirm-cost-modal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('upgrade-pix-modal')).not.toBeInTheDocument();

    // Após recarregar perfil salvo, mantém seleção hidratada corretamente
    await waitFor(() => {
      expect(
        screen.getByLabelText(/Modo Fábrica Enxuto \(Somente Apps Escolhidos\)/i),
      ).toBeChecked();
      expect(
        screen.getByLabelText(/Acelerar RAM automaticamente antes de abrir a TV/i),
      ).toBeChecked();
      expect(
        screen.getByLabelText(/Otimizar TV Box automaticamente ao ligar/i),
      ).not.toBeChecked();
    });
  }, 25_000);

  it('hidrata preferências salvas em theme_json e normaliza campos v4.1 em normalizeThemeConfig e normalizeProfile', async () => {
    const legacyTheme = normalizeThemeConfig({ primary: '#0C5CAB' });
    expect(legacyTheme.cleaner_keep_standard_streaming).toBeUndefined();
    expect(legacyTheme.cleaner_auto_boost_on_tv_launch).toBeUndefined();
    expect(legacyTheme.cleaner_auto_boost_on_boot).toBeUndefined();

    const parsedProfile = normalizeProfile({
      id: 'prof-norm-1',
      tenant_id: 'tenant-1',
      scope: 'TENANT_DEFAULT',
      name: 'Tema Enxuto',
      version: 3,
      display_brand: 'TV Limpa',
      primary_button_label: 'Assistir TV',
      theme_json: JSON.stringify({
        primaryColor: '#0C5CAB',
        cleaner_keep_standard_streaming: false,
        cleaner_auto_boost_on_tv_launch: false,
        cleaner_auto_boost_on_boot: true,
      }),
    });
    expect(parsedProfile.cleaner_keep_standard_streaming).toBe(false);
    expect(parsedProfile.cleaner_auto_boost_on_tv_launch).toBe(false);
    expect(parsedProfile.cleaner_auto_boost_on_boot).toBe(true);
    expect(parsedProfile.theme?.cleaner_keep_standard_streaming).toBe(false);

    mockFetchRoutes({
      '/api/v1/partner/profiles': [
        {
          id: 'prof-norm-1',
          tenant_id: 'tenant-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema Enxuto',
          version: 3,
          display_brand: 'TV Limpa',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          is_active: true,
          theme_json: JSON.stringify({
            primaryColor: '#0C5CAB',
            cleaner_keep_standard_streaming: false,
            cleaner_auto_boost_on_tv_launch: false,
            cleaner_auto_boost_on_boot: true,
          }),
        },
      ],
      '/api/v1/partner/quotas': SAMPLE_QUOTAS,
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    const user = userEvent.setup({ delay: null });
    const { container } = render(<PartnerWhiteLabelPage />);

    expect(await screen.findByLabelText(/Nome exibido na TV/i)).toHaveValue('TV Limpa');
    await user.click(screen.getByTestId('wl-tab-comportamento'));
    expect(
      screen.getByLabelText(/Modo Fábrica Enxuto \(Somente Apps Escolhidos\)/i),
    ).toBeChecked();
    expect(
      screen.getByLabelText(/Acelerar RAM automaticamente antes de abrir a TV/i),
    ).not.toBeChecked();
    expect(screen.getByLabelText(/Otimizar TV Box automaticamente ao ligar/i)).toBeChecked();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('preserva Blindagem #2 quando publicação com ajuste do Limpar TV também consome cota de imagem', async () => {
    const user = userEvent.setup({ delay: null });

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/white-label/preview-cost': () =>
        new Response(
          JSON.stringify({
            success: true,
            data: {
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
      '/api/v1/partner/profiles/prof-b2': { id: 'prof-b2', version: 2, is_active: true },
      '/api/v1/partner/profiles': [
        {
          id: 'prof-b2',
          tenant_id: 'tenant-cleaner-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema B2',
          version: 1,
          display_brand: 'TV Segura',
          primary_button_label: 'Assistir TV',
          show_common_apps_section: true,
          is_active: true,
        },
      ],
      '/api/v1/partner/quotas': SAMPLE_QUOTAS,
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    render(<PartnerWhiteLabelPage />);
    expect(await screen.findByLabelText(/Nome exibido na TV/i)).toHaveValue('TV Segura');

    await user.click(screen.getByTestId('wl-tab-comportamento'));
    await user.click(
      screen.getByLabelText(/Modo Fábrica Enxuto \(Somente Apps Escolhidos\)/i),
    );
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));

    // Modal da Blindagem #2 aparece antes de enviar PATCH
    expect(await screen.findByTestId('whitelabel-confirm-cost-modal')).toHaveTextContent(
      /Usar sua 1 imagem grátis inclusa/i,
    );
    expect(
      fetchSpy.mock.calls.some(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-b2') && init?.method === 'PATCH',
      ),
    ).toBe(false);

    // Após confirmar, envia PATCH carregando cleaner_keep_standard_streaming: false
    await user.click(screen.getByRole('button', { name: /Confirmar e Publicar nas TVs/i }));
    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-b2') && init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}')) as {
        cleaner_keep_standard_streaming?: boolean;
      };
      expect(body.cleaner_keep_standard_streaming).toBe(false);
    });
  }, 25_000);
});
