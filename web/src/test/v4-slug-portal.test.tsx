import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { PartnerSlugCard } from '../components/PartnerSlugCard';

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errJson(message: string, code: string, status: number): Response {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Portal Público nossacidade.site/:slug e Gestão de Slug do Revendedor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('renderiza a página pública White-Label em /:slug com marca, prévia 16:9 Cinema 4K, download APK, WhatsApp e PIX', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/public/resellers/alpha-tv')) {
        return okJson({
          slug: 'alpha-tv',
          public_url: 'https://nossacidade.site/alpha-tv',
          brand_name: 'Alpha TV Smart',
          display_brand: 'Alpha TV Smart',
          primary_button_label: 'Assistir TV',
          banner_title: 'Alpha TV Cinema 4K',
          banner_subtitle: 'Atendimento rápido e Smart VPN seletiva.',
          support_whatsapp: '+5511999990001',
          whatsapp_url: 'https://wa.me/5511999990001',
          download_apk_url: 'https://nossacidade.site/downloads/newlauncher-tv-v3.0.1-release.apk',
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
            merchant_name: 'ALPHA TV SMART',
            default_amount_brl: 39.9,
            brcode_payload:
              '00020126360014BR.GOV.BCB.PIX0114+5511999990001520400005303986540539.905802BR5914ALPHA TV SMART6009SAO PAULO62120508PORTAL016304ABCD',
          },
        });
      }
      return errJson('Não encontrado', 'NOT_FOUND', 404);
    });

    render(
      <MemoryRouter initialEntries={['/alpha-tv']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    const portal = await screen.findByTestId('reseller-public-portal', undefined, {
      timeout: 10_000,
    });
    expect(portal).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Alpha TV Cinema 4K/i })).toBeInTheDocument();
    expect(screen.getAllByText(/nossacidade\.site\/alpha-tv/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /Baixar App da TV/i })).toHaveAttribute(
      'href',
      'https://nossacidade.site/downloads/newlauncher-tv-v3.0.1-release.apk',
    );
    expect(screen.getByTestId('reseller-public-pix-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar código PIX/i })).toBeInTheDocument();
  }, 20_000);

  it('exibe NotFoundPage (404) quando o slug não existe na API', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      errJson('Página do revendedor não encontrada.', 'RESELLER_SLUG_NOT_FOUND', 404),
    );

    render(
      <MemoryRouter initialEntries={['/revenda-que-nao-existe']}>
        <AuthProvider initialUser={null}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByTestId('landing-not-found-page', undefined, { timeout: 10_000 }),
    ).toBeInTheDocument();
  });

  it('permite ao revendedor personalizar seu slug no PartnerSlugCard via PATCH /api/v1/partner/slug', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/partner/slug') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as { slug?: string };
        return okJson({
          slug: body.slug ?? 'joao-cinema',
          previous_slug: 'alpha-tv',
          changed: true,
          public_url: `https://nossacidade.site/${body.slug ?? 'joao-cinema'}`,
        });
      }
      return okJson({ slug: 'alpha-tv', public_url: 'https://nossacidade.site/alpha-tv' });
    });

    render(
      <MemoryRouter>
        <PartnerSlugCard initialSlug="alpha-tv" brandName="Alpha TV Smart" />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('partner-slug-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('partner-slug-more-menu'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Personalizar slug/i }));

    const input = screen.getByLabelText(/Novo slug da página/i);
    fireEvent.change(input, { target: { value: 'joao-cinema' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar slug/i }));

    await waitFor(() => {
      expect(screen.getByText(/joao-cinema/i)).toBeInTheDocument();
    });

    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) =>
          String(u).includes('/api/v1/partner/slug') && init?.method === 'PATCH',
      ),
    ).toBe(true);
  });
});
