import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { normalizeProfile, normalizeThemeConfig } from '../api/client';
import { TvLauncherPreview16x9 } from '../components/TvLauncherPreview16x9';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';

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

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

describe('v4.3.0 — Abertura Direta na TV (Modo Fácil) & Prévia 16:9 Renovada', () => {
  it('renderiza bloco Abertura Direta na TV no PartnerWhiteLabelPage, atualiza prévia 16:9 ao vivo e salva auto_open_tv_on_start + auto_open_tv_delay_sec em theme e layout', async () => {
    const user = userEvent.setup({ delay: null });

    let savedProfile: Record<string, unknown> = {
      id: 'prof-auto-open-1',
      tenant_id: 'tenant-v43',
      scope: 'TENANT_DEFAULT',
      name: 'Perfil Padrão Smart TV',
      version: 1,
      display_brand: 'Estrela Cinema TV',
      primary_button_label: 'Assistir TV',
      tv_app_package: null,
      show_common_apps_section: true,
      is_active: true,
    };

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/white-label/preview-cost': {
        image_changed: false,
        app_changed: false,
        free_image_will_be_used: false,
        free_app_will_be_used: false,
        credits_required: 0,
        current_credits: 1,
        has_enough_quota: true,
        missing_credits: 0,
        confirmation_message: '',
      },
      '/api/v1/partner/profiles/prof-auto-open-1': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          savedProfile = {
            ...savedProfile,
            version: 2,
            auto_open_tv_on_start: body.auto_open_tv_on_start,
            auto_open_tv_delay_sec: body.auto_open_tv_delay_sec,
            theme: body.theme,
            theme_json: body.theme,
            layout: body.layout,
            layout_json: body.layout,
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
      '/api/v1/partner/quotas': null,
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
    });

    const { container } = render(<PartnerWhiteLabelPage />);

    expect(await screen.findByLabelText(/Nome exibido na TV/i)).toHaveValue('Estrela Cinema TV');
    await user.click(screen.getByTestId('wl-tab-comportamento'));
    expect(
      screen.getByRole('heading', {
        name: /Abertura Direta na TV \(Modo Fácil no Controle Remoto\)/i,
      }),
    ).toBeInTheDocument();

    // Defaults seguros: marcado e 3s selecionado, pílula visível na Prévia 16:9
    const autoOpenCheckbox = screen.getByLabelText(/Entrar direto no App de TV ao ligar a TV Box/i);
    const delay0Radio = screen.getByLabelText(/Imediato \(0s\)/i);
    const delay3Radio = screen.getByLabelText(/Rápido \(3s — Recomendado\)/i);
    const delay5Radio = screen.getByLabelText(/Calmo \(5s\)/i);

    expect(autoOpenCheckbox).toBeChecked();
    expect(delay3Radio).toBeChecked();
    expect(screen.getByTestId('tv-auto-open-pill')).toHaveTextContent('Entra direto na TV em 3s');

    // Troca para 5s e valida atualização em tempo real na Prévia 16:9
    await user.click(delay5Radio);
    expect(delay5Radio).toBeChecked();
    expect(screen.getByTestId('tv-auto-open-pill')).toHaveTextContent('Entra direto na TV em 5s');

    // Troca para 0s (Imediato)
    await user.click(delay0Radio);
    expect(screen.getByTestId('tv-auto-open-pill')).toHaveTextContent(
      'Entra direto na TV (imediato)',
    );

    // Volta para 5s e publica
    await user.click(delay5Radio);
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-auto-open-1') &&
          init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}')) as {
        auto_open_tv_on_start?: boolean;
        auto_open_tv_delay_sec?: number;
        theme?: Record<string, unknown>;
        layout?: Record<string, unknown>;
      };
      expect(body.auto_open_tv_on_start).toBe(true);
      expect(body.auto_open_tv_delay_sec).toBe(5);
      expect(body.theme?.auto_open_tv_on_start).toBe(true);
      expect(body.theme?.auto_open_tv_delay_sec).toBe(5);
      expect(body.layout?.auto_open_tv_on_start).toBe(true);
      expect(body.layout?.auto_open_tv_delay_sec).toBe(5);
    });

    // Desmarca o toggle e verifica ocultação da pílula na Prévia 16:9
    await user.click(autoOpenCheckbox);
    expect(autoOpenCheckbox).not.toBeChecked();
    expect(screen.queryByTestId('tv-auto-open-pill')).not.toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('normaliza auto_open_tv_on_start e auto_open_tv_delay_sec em normalizeThemeConfig/normalizeProfile e evita duplicação no TvLauncherPreview16x9', () => {
    const themeNorm = normalizeThemeConfig({
      primary: '#0C5CAB',
      auto_open_tv_on_start: false,
      auto_open_tv_delay_sec: 15,
    });
    expect(themeNorm.auto_open_tv_on_start).toBe(false);
    expect(themeNorm.auto_open_tv_delay_sec).toBe(10);

    const profileNorm = normalizeProfile({
      id: 'prof-norm-v43',
      tenant_id: 'tenant-1',
      scope: 'TENANT_DEFAULT',
      name: 'Tema v4.3',
      version: 1,
      display_brand: 'Alpha Cinema',
      primary_button_label: 'Assistir TV',
      layout_json: JSON.stringify({
        auto_open_tv_on_start: true,
        auto_open_tv_delay_sec: 5,
      }),
    });
    expect(profileNorm.auto_open_tv_on_start).toBe(true);
    expect(profileNorm.auto_open_tv_delay_sec).toBe(5);

    const { container } = render(
      <TvLauncherPreview16x9
        profile={{
          display_brand: 'Alpha Cinema',
          primary_button_label: 'Assistir TV',
          support_whatsapp: '(11) 98888-7777',
          auto_open_tv_on_start: true,
          auto_open_tv_delay_sec: 3,
          carousel_slides: [
            {
              id: 's1',
              type: 'WHATSAPP',
              badge: 'ATENDIMENTO',
              title: 'Alpha Cinema',
              subtitle: '(11) 98888-7777',
              qr_content: 'https://wa.me/5511988887777',
              duration_sec: 8,
              enabled: true,
            },
          ],
        }}
        interactiveCarousel
      />,
    );

    const preview = screen.getByTestId('tv-launcher-preview-16x9');
    expect(preview).toHaveTextContent('Canais ao vivo, filmes e séries · 1 clique no controle');
    expect(screen.getByTestId('tv-auto-open-pill')).toHaveTextContent('Entra direto na TV em 3s');

    // Telefone não deve aparecer duplicado dentro do Card Lateral Direito
    const carouselCard = screen.getByTestId('tv-carousel-card');
    const phoneOccurrences = (carouselCard.textContent || '').match(/\(11\) 98888-7777/g) ?? [];
    expect(phoneOccurrences).toHaveLength(1);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });
});
