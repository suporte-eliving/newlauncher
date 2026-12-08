import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { normalizeProfile } from '../api/client';
import {
  DEFAULT_TV_HERO_BANNER_URL,
  TvLauncherPreview16x9,
} from '../components/TvLauncherPreview16x9';
import { PartnerCustomersPage } from '../pages/partner/PartnerCustomersPage';
import { PartnerPixPage } from '../pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from '../pages/partner/PartnerWhiteLabelPage';
import { ResellerPublicPage } from '../pages/ResellerPublicPage';
import type { BrandingAssetItem, CustomerItem, PixPaymentItem } from '../types/api';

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

describe('v4.3 — Frente 1: Pagamento de Clientes (Tabela, Modal Novo/Editar e PIX Manual)', () => {
  it('exibe data exata no badge de vencimento, confirma pagamento 1-clique na tabela e suporta mark_as_paid + botão direto no modal Editar/Novo Cliente', async () => {
    const user = userEvent.setup({ delay: null });

    let customersState: CustomerItem[] = [
      {
        id: 'cust-fabio',
        tenant_id: 'tenant-1',
        name: 'Fabio',
        phone: '(11) 98888-1111',
        status: 'ACTIVE',
        billing_due_day: 28,
        next_due_date: '2026-11-28T12:00:00.000Z',
        monthly_price_brl: 35,
        show_due_date_on_tv: true,
        due_status: 'DUE_SOON',
        days_until_due: 0,
        devices: [],
      },
      {
        id: 'cust-atrasado',
        tenant_id: 'tenant-1',
        name: 'Roberto Lima',
        phone: '(11) 97777-2222',
        status: 'ACTIVE',
        billing_due_day: 26,
        next_due_date: '2026-11-26T12:00:00.000Z',
        monthly_price_brl: 40,
        show_due_date_on_tv: true,
        due_status: 'OVERDUE',
        days_until_due: -2,
        devices: [],
      },
    ];

    let markPaidCallCount = 0;
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/customers/cust-fabio/mark-paid': () => {
        markPaidCallCount += 1;
        const nextDue =
          markPaidCallCount === 1
            ? '2026-12-28T12:00:00.000Z'
            : '2027-01-28T12:00:00.000Z';
        customersState = customersState.map((c) =>
          c.id === 'cust-fabio'
            ? { ...c, next_due_date: nextDue, due_status: 'OK', days_until_due: 30 }
            : c,
        );
        return jsonResponse({
          next_due_date: nextDue,
          due_status: 'OK',
          days_until_due: 30,
          unlocked_devices_count: 1,
        });
      },
      '/api/v1/partner/customers/cust-fabio': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          const updatedNextDue =
            typeof body.next_due_date === 'string'
              ? `${body.next_due_date}T12:00:00.000Z`
              : '2027-02-28T12:00:00.000Z';
          customersState = customersState.map((c) =>
            c.id === 'cust-fabio'
              ? {
                  ...c,
                  name: String(body.name ?? c.name),
                  next_due_date: updatedNextDue,
                  due_status: 'OK',
                }
              : c,
          );
          return jsonResponse(customersState.find((c) => c.id === 'cust-fabio'));
        }
        return jsonResponse(customersState.find((c) => c.id === 'cust-fabio'));
      },
      '/api/v1/partner/customers': (_url, init) => {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          const created: CustomerItem = {
            id: 'cust-novo-pago',
            tenant_id: 'tenant-1',
            name: String(body.name || 'Cliente Novo'),
            phone: typeof body.phone === 'string' ? body.phone : undefined,
            status: 'ACTIVE',
            billing_due_day: Number(body.billing_due_day ?? 28),
            next_due_date:
              typeof body.next_due_date === 'string'
                ? `${body.next_due_date}T12:00:00.000Z`
                : '2026-12-28T12:00:00.000Z',
            monthly_price_brl: Number(body.monthly_price_brl ?? 35),
            show_due_date_on_tv: true,
            due_status: body.mark_as_paid ? 'OK' : 'DUE_SOON',
            days_until_due: 30,
            devices: [],
          };
          customersState = [...customersState, created];
          return jsonResponse(created, 201);
        }
        return jsonResponse(customersState);
      },
      '/api/v1/partner/plan': null,
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerCustomersPage />);

    // 1. Badges iniciais mostram datas exatas (DD/MM) sem esconder o mês
    expect(await screen.findByText('Fabio')).toBeInTheDocument();
    expect(screen.getByText(/Vence hoje • 28\/11/i)).toBeInTheDocument();
    expect(screen.getByText(/Vencido há 2d • 26\/11/i)).toBeInTheDocument();

    // 2. Botão 1-clique na tabela ("Confirmar PIX (+1 mês)") mostra nova data DD/MM/AAAA e atualiza badge para Pago • Próx. 28/12/2026
    const fabioRow = screen.getByText('Fabio').closest('tr')!;
    await user.click(within(fabioRow).getByRole('button', { name: /Confirmar PIX \(\+1 mês\)/i }));

    expect(
      await screen.findByText(/Pagamento confirmado para "Fabio"! Novo vencimento: 28\/12\/2026\./i),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Pago • Próx\. 28\/12\/2026/i)).toBeInTheDocument();

    // 3. Modal Editar exibe Situação do Pagamento, input date pré-preenchido e botão direto "Marcar como Pago (+1 mês)"
    await user.click(within(screen.getByText('Fabio').closest('tr')!).getByRole('button', { name: /Editar/i }));
    const editDialog = await screen.findByRole('dialog');
    expect(editDialog).toHaveTextContent(/Pago até 28\/12\/2026/i);
    expect(screen.getByTestId('customer-next-due-date-input')).toHaveValue('2026-12-28');

    await user.click(screen.getByTestId('modal-mark-paid-btn'));
    expect(await screen.findByTestId('modal-mark-paid-feedback')).toHaveTextContent(
      /Novo vencimento: 28\/01\/2027/i,
    );
    expect(screen.getByTestId('customer-next-due-date-input')).toHaveValue('2027-01-28');

    // Salva edição preservando next_due_date e enviando mark_as_paid quando marcado
    fireEvent.change(screen.getByTestId('customer-next-due-date-input'), {
      target: { value: '2027-02-28' },
    });
    await user.click(screen.getByTestId('customer-mark-as-paid-checkbox'));
    await user.click(screen.getByRole('button', { name: /Salvar Alterações/i }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/customers/cust-fabio') && init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}')) as Record<string, unknown>;
      expect(body.next_due_date).toBe('2027-02-28');
      expect(body.mark_as_paid).toBe(true);
    });

    // 4. Modal Novo Cliente com checkbox mark_as_paid + data manual
    await user.click(screen.getByRole('button', { name: /Novo Cliente/i }));
    await user.type(screen.getByLabelText(/Nome do cliente/i), 'Carla Dias');
    await user.click(screen.getByTestId('customer-mark-as-paid-checkbox'));
    fireEvent.change(screen.getByTestId('customer-next-due-date-input'), {
      target: { value: '2026-12-28' },
    });
    await user.click(screen.getByRole('button', { name: /Salvar Cliente/i }));

    await waitFor(() => {
      const postCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith('/api/v1/partner/customers') && init?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body || '{}')) as Record<string, unknown>;
      expect(body.name).toBe('Carla Dias');
      expect(body.mark_as_paid).toBe(true);
      expect(body.next_due_date).toBe('2026-12-28');
    });

    expect(await screen.findByText('Carla Dias')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('permite registrar pagamento manual direto em PartnerPixPage e vincular cliente em pagamento PENDING sem customer_id na tabela', async () => {
    const user = userEvent.setup({ delay: null });

    let paymentsList: PixPaymentItem[] = [
      {
        id: 'pay-unlinked-1',
        tenant_id: 'tenant-1',
        customer_id: null,
        customer_name: null,
        txid: 'NLMANUAL001',
        amount_brl: 45,
        pix_key: 'financeiro@minhatv.com.br',
        status: 'PENDING',
        source: 'DIRECT_KEY',
        payer_name: 'Transferência Avulsa',
        created_at: '2026-11-28T10:00:00.000Z',
      },
    ];
    let paidCount = 0;
    let paidTotal = 0;

    const customers: CustomerItem[] = [
      {
        id: 'cust-1',
        tenant_id: 'tenant-1',
        name: 'Fabio Costa',
        status: 'ACTIVE',
        billing_due_day: 28,
        next_due_date: '2026-11-28T12:00:00.000Z',
        monthly_price_brl: 35,
      },
      {
        id: 'cust-2',
        tenant_id: 'tenant-1',
        name: 'Mariana Alves',
        status: 'ACTIVE',
        billing_due_day: 15,
        next_due_date: '2026-11-15T12:00:00.000Z',
        monthly_price_brl: 45,
      },
    ];

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/pix-config': {
        enabled: true,
        pix_key: 'financeiro@minhatv.com.br',
        pix_key_type: 'EMAIL',
        merchant_name: 'MINHA TV',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 35,
        show_pix_on_tv: true,
        support_whatsapp: '(11) 98765-4321',
        auto_unlock_on_payment: true,
      },
      '/api/v1/partner/customers/cust-2/mark-paid': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as { amount_brl?: number };
        const amt = Number(body.amount_brl ?? 45);
        paidCount += 1;
        paidTotal += amt;
        paymentsList = [
          {
            id: 'pay-manual-new',
            tenant_id: 'tenant-1',
            customer_id: 'cust-2',
            customer_name: 'Mariana Alves',
            txid: 'MANUAL002',
            amount_brl: amt,
            pix_key: 'financeiro@minhatv.com.br',
            status: 'PAID',
            source: 'MANUAL_CONFIRM',
            paid_at: '2026-11-29T12:00:00.000Z',
            created_at: '2026-11-29T12:00:00.000Z',
          },
          ...paymentsList,
        ];
        return jsonResponse({
          next_due_date: '2026-12-15T12:00:00.000Z',
          due_status: 'OK',
          unlocked_devices_count: 1,
        });
      },
      '/api/v1/partner/payments/pay-unlinked-1/confirm': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as { customer_id?: string };
        paymentsList = paymentsList.map((p) =>
          p.id === 'pay-unlinked-1'
            ? { ...p, status: 'PAID', customer_id: body.customer_id ?? null, customer_name: 'Fabio Costa' }
            : p,
        );
        paidCount += 1;
        paidTotal += 45;
        return jsonResponse({ ok: true });
      },
      '/api/v1/partner/payments': () =>
        jsonResponse({
          summary: {
            paid_count: paidCount,
            paid_total_brl: paidTotal,
            pending_count: paymentsList.filter((p) => p.status === 'PENDING').length,
          },
          payments: paymentsList,
        }),
      '/api/v1/partner/customers': customers,
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerPixPage />);

    // 1. Cartão "Registrar Pagamento Manual" pré-preenche valor ao trocar de cliente e chama mark-paid
    const manualCard = await screen.findByTestId('pix-manual-payment-card');
    expect(manualCard).toHaveTextContent(/Registrar Pagamento Manual/i);

    await user.selectOptions(screen.getByTestId('pix-manual-customer-select'), 'cust-2');
    expect(screen.getByTestId('pix-manual-amount-input')).toHaveValue('45.00');

    await user.click(screen.getByTestId('pix-manual-mark-paid-btn'));

    await waitFor(() => {
      const markCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/customers/cust-2/mark-paid') &&
          init?.method === 'POST',
      );
      expect(markCall).toBeDefined();
      expect(JSON.parse(String(markCall?.[1]?.body || '{}'))).toEqual(
        expect.objectContaining({ amount_brl: 45, payer_name: 'Mariana Alves' }),
      );
    });
    expect(
      await screen.findByText(/Pagamento confirmado para "Mariana Alves"! Novo vencimento: 15\/12\/2026\./i),
    ).toBeInTheDocument();

    // 2. Pagamento PENDING sem customer_id na tabela permite escolher cliente e confirmar
    const rowSelect = await screen.findByTestId('table-payment-customer-select-pay-unlinked-1');
    await user.selectOptions(rowSelect, 'cust-1');
    await user.click(screen.getByTestId('table-confirm-payment-btn-pay-unlinked-1'));

    await waitFor(() => {
      const confirmCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/payments/pay-unlinked-1/confirm') &&
          init?.method === 'POST',
      );
      expect(confirmCall).toBeDefined();
      expect(JSON.parse(String(confirmCall?.[1]?.body || '{}'))).toEqual({
        customer_id: 'cust-1',
      });
    });

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);
});

describe('v4.3 — Frente 2: Banners 1, 2, 3, 4 Livres, Modo Somente Imagem e Prévia 16:9 Limpa', () => {
  it('escolhe/envia imagens individuais para Banner 1, 2, 3 e 4, desmarca texto, preserva textos vazios "" e envia show_text + show_hero_text + hero_banners no PATCH', async () => {
    const user = userEvent.setup({ delay: null });

    const existingAssets: BrandingAssetItem[] = [
      {
        id: 'asset-gallery-4',
        kind: 'BANNER',
        filename: 'banner-quatro.webp',
        mime_type: 'image/webp',
        size_bytes: 20480,
        sha256: 'sha-4',
        url: 'https://cdn.example.com/banner-4.webp',
        signed_url: 'https://cdn.example.com/banner-4.webp',
      },
    ];

    let uploadSeq = 0;
    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/assets': (_url, init) => {
        if (init?.method === 'POST') {
          uploadSeq += 1;
          const uploaded: BrandingAssetItem = {
            id: `asset-up-${uploadSeq}`,
            kind: 'BANNER',
            filename: `banner-${uploadSeq}.png`,
            mime_type: 'image/png',
            size_bytes: 12345,
            sha256: `sha-up-${uploadSeq}`,
            url: `https://cdn.example.com/uploaded-${uploadSeq}.png`,
            signed_url: `https://cdn.example.com/uploaded-${uploadSeq}.png`,
          };
          return jsonResponse(uploaded, 201);
        }
        return jsonResponse(existingAssets);
      },
      '/api/v1/partner/white-label/preview-cost': {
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
      '/api/v1/partner/profiles/prof-banners-1': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          return jsonResponse({
            id: 'prof-banners-1',
            version: 2,
            is_active: true,
            ...body,
          });
        }
        return jsonResponse({ id: 'prof-banners-1', version: 1, is_active: true });
      },
      '/api/v1/partner/profiles': [
        {
          id: 'prof-banners-1',
          tenant_id: 'tenant-1',
          scope: 'TENANT_DEFAULT',
          name: 'Tema Limpo',
          version: 1,
          display_brand: 'Cinema Livre TV',
          primary_button_label: 'Assistir TV',
          banner_title: '',
          banner_subtitle: '',
          show_hero_text: false,
          show_common_apps_section: true,
          is_active: true,
          carousel_slides: [
            {
              id: 'b-1',
              type: 'BANNER',
              badge: '',
              title: '',
              subtitle: '',
              show_text: false,
              image_asset_id: 'asset-b1-old',
              image_url: 'https://cdn.example.com/old-1.png',
              duration_sec: 8,
              enabled: true,
            },
          ],
        },
      ],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerWhiteLabelPage />);

    // 1. Hydrate preserva banner_title === "" e show_hero_text === false (NUNCA recoloca "Indique um Amigo"!)
    expect(await screen.findByLabelText(/Nome exibido na TV/i)).toHaveValue('Cinema Livre TV');
    expect(screen.getByTestId('wl-show-hero-text')).not.toBeChecked();
    expect(screen.getByTestId('hero-image-only-notice')).toBeInTheDocument();
    expect(screen.getByTestId('tv-hero-card')).toHaveAttribute('data-hero-image-only', 'true');
    expect(screen.getByTestId('tv-hero-card').textContent).not.toContain('AO VIVO · HD');
    expect(screen.getByTestId('tv-hero-card').textContent).not.toContain('Indique um Amigo');
    expect(screen.getByTestId('tv-hero-card').textContent).not.toContain('Canais ao vivo');

    // 2. Abre a aba Banners & Avisos e monta 4 Banners em 1 clique (Banner 1, 2, 3, 4)
    await user.click(screen.getByTestId('wl-tab-banners'));
    await user.click(screen.getByTestId('setup-four-banners-btn'));
    expect(screen.getByTestId('banner-selector-btn-1')).toBeInTheDocument();
    expect(screen.getByTestId('banner-selector-btn-2')).toBeInTheDocument();
    expect(screen.getByTestId('banner-selector-btn-3')).toBeInTheDocument();
    expect(screen.getByTestId('banner-selector-btn-4')).toBeInTheDocument();
    expect(screen.getByTestId('banner-slide-card-1')).toBeInTheDocument();

    // 3. Envia imagens individuais para Banner 1, Banner 2 e Banner 3 (selecionando cada banner na barra seletora)
    for (const num of [1, 2, 3] as const) {
      await user.click(screen.getByTestId(`banner-selector-btn-${num}`));
      expect(screen.getByTestId(`banner-slide-card-${num}`)).toBeInTheDocument();
      const fileInput = screen.getByTestId(`banner-slide-file-input-${num}`);
      fireEvent.change(fileInput, {
        target: {
          files: [new File([`img-${num}`], `banner-${num}.png`, { type: 'image/png' })],
        },
      });
      await waitFor(() => {
        expect(screen.getByTestId('tv-carousel-card')).toHaveAttribute(
          'data-slide-bg',
          `https://cdn.example.com/uploaded-${num}.png`,
        );
      });
    }

    // 4. No Banner 4, seleciona o slot, abre "Minhas Imagens" e escolhe a imagem existente da galeria em 1 clique
    await user.click(screen.getByTestId('banner-selector-btn-4'));
    expect(screen.getByTestId('banner-slide-card-4')).toBeInTheDocument();
    await user.click(screen.getByTestId('banner-slide-gallery-btn-4'));
    expect(await screen.findByTestId('banner-slide-gallery-4')).toBeInTheDocument();
    await user.click(screen.getByTestId('gallery-pick-4-asset-gallery-4'));

    await waitFor(() => {
      expect(screen.getByTestId('tv-carousel-card')).toHaveAttribute(
        'data-slide-bg',
        'https://cdn.example.com/banner-4.webp',
      );
    });

    // Verifica modo Somente Imagem no Banner 4: sem "BANNER", sem "Indique um Amigo", sem scrim opaco 0.88
    const carouselCard = screen.getByTestId('tv-carousel-card');
    expect(carouselCard).toHaveAttribute('data-slide-image-only', 'true');
    expect(carouselCard.textContent || '').not.toMatch(/BANNER|Indique um Amigo/i);
    expect(carouselCard.style.backgroundImage).toContain('https://cdn.example.com/banner-4.webp');
    expect(carouselCard.style.backgroundImage).not.toContain('0.88');

    // 5. Seleciona Banner 3 e liga/desliga "Mostrar texto sobre este banner"
    await user.click(screen.getByTestId('banner-selector-btn-3'));
    const showTextBanner3 = screen.getByTestId('banner-slide-show-text-3');
    expect(showTextBanner3).not.toBeChecked();
    await user.click(showTextBanner3);
    expect(showTextBanner3).toBeChecked();
    await user.click(showTextBanner3);
    expect(screen.getByTestId('banner-slide-image-only-notice-3')).toHaveTextContent(
      /Modo Somente Imagem ativo/i,
    );

    // 6. Testa adicionar um 5º banner e remover livremente
    await user.click(screen.getByTestId('add-banner-slide-btn'));
    expect(screen.getByTestId('banner-slide-card-5')).toBeInTheDocument();
    await user.click(screen.getByTestId('banner-slide-remove-btn-5'));
    expect(screen.queryByTestId('banner-slide-card-5')).not.toBeInTheDocument();
    expect(screen.queryByTestId('banner-selector-btn-5')).not.toBeInTheDocument();

    // 7. Publica nas TVs e verifica payload limpo no preview-cost e no PATCH
    await user.click(screen.getByRole('button', { name: /Publicar nas TVs/i }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/profiles/prof-banners-1') &&
          init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body || '{}')) as {
        banner_title?: string;
        banner_subtitle?: string;
        show_hero_text?: boolean;
        carousel_slides?: Array<{
          image_asset_id?: string | null;
          image_url?: string | null;
          show_text?: boolean;
        }>;
      };
      expect(body.banner_title).toBe('');
      expect(body.banner_subtitle).toBe('');
      expect(body.show_hero_text).toBe(false);
      expect(body.carousel_slides).toHaveLength(4);
      expect(body.carousel_slides?.[0].image_asset_id).toBe('asset-up-1');
      expect(body.carousel_slides?.[1].image_asset_id).toBe('asset-up-2');
      expect(body.carousel_slides?.[2].image_asset_id).toBe('asset-up-3');
      expect(body.carousel_slides?.[3].image_asset_id).toBe('asset-gallery-4');
      expect(body.carousel_slides?.[3].show_text).toBe(false);
    });

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  }, 25_000);

  it('TvLauncherPreview16x9 exibe imagem personalizada do Hero, alterna Banner 1/2/3/4 sem texto forçado nem scrim escuro, e normalizeProfile + ResellerPublicPage preservam ""', async () => {
    const user = userEvent.setup({ delay: null });

    // 1. normalizeProfile preserva "" em banner_title / banner_subtitle e show_hero_text=false
    const norm = normalizeProfile({
      id: 'p-clean',
      tenant_id: 't-1',
      scope: 'TENANT_DEFAULT',
      name: 'Limpo',
      version: 1,
      display_brand: 'Marca Limpa',
      primary_button_label: 'Assistir TV',
      banner_title: '',
      banner_subtitle: '',
      show_hero_text: false,
      carousel_slides: [
        {
          id: 's1',
          type: 'BANNER',
          badge: '',
          title: '',
          subtitle: '',
          show_text: false,
          image_asset_id: 'a1',
          image_url: 'https://cdn.example.com/s1.jpg',
          duration_sec: 8,
          enabled: true,
        },
      ],
    });
    expect(norm.banner_title).toBe('');
    expect(norm.banner_subtitle).toBe('');
    expect(norm.show_hero_text).toBe(false);
    expect(norm.carousel_slides?.[0].show_text).toBe(false);
    expect(norm.carousel_slides?.[0].image_asset_id).toBe('a1');

    // 2. TvLauncherPreview16x9 com Hero personalizado + 4 banners limpos
    const previewRender = render(
      <TvLauncherPreview16x9
        profile={{
          display_brand: 'Marca Limpa',
          primary_button_label: 'Assistir TV',
          banner_title: '',
          banner_subtitle: '',
          show_hero_text: false,
          banner_image_url: 'https://cdn.example.com/hero-custom.jpg',
          carousel_slides: [
            {
              id: 'slide-1',
              type: 'BANNER',
              badge: 'TEXTO IGNORADO',
              title: 'TITULO IGNORADO',
              subtitle: 'SUB IGNORADO',
              show_text: false,
              image_asset_id: 'img-1',
              image_url: 'https://cdn.example.com/b1.jpg',
              duration_sec: 10,
              enabled: true,
            },
            {
              id: 'slide-2',
              type: 'BANNER',
              badge: '',
              title: '',
              subtitle: '',
              show_text: true,
              image_asset_id: 'img-2',
              image_url: 'https://cdn.example.com/b2.jpg',
              duration_sec: 10,
              enabled: true,
            },
            {
              id: 'slide-3',
              type: 'BANNER',
              badge: '',
              title: '',
              subtitle: '',
              show_text: false,
              image_asset_id: 'img-3',
              image_url: 'https://cdn.example.com/b3.jpg',
              duration_sec: 10,
              enabled: true,
            },
            {
              id: 'slide-4',
              type: 'BANNER',
              badge: '',
              title: '',
              subtitle: '',
              show_text: false,
              image_asset_id: 'img-4',
              image_url: 'https://cdn.example.com/b4.jpg',
              duration_sec: 10,
              enabled: true,
            },
          ],
        }}
        interactiveCarousel
      />,
    );

    const frame = screen.getByTestId('tv-launcher-preview-16x9');
    expect(frame).toHaveAttribute('data-hero-src', 'https://cdn.example.com/hero-custom.jpg');
    expect(frame.getAttribute('data-hero-src')).not.toBe(DEFAULT_TV_HERO_BANNER_URL);

    // Hero limpo: sem AO VIVO · HD, sem subtítulo forçado, sem scrim 0.88
    const heroCard = screen.getByTestId('tv-hero-card');
    expect(heroCard).toHaveAttribute('data-hero-image-only', 'true');
    expect(heroCard.textContent).not.toContain('AO VIVO · HD');
    expect(heroCard.textContent).not.toContain('Canais ao vivo');
    expect(heroCard.style.backgroundImage).not.toContain('0.88');
    expect(heroCard.textContent).toContain('Assistir TV');

    // Slide 1 (show_text=false): texto escondido mesmo preenchido, sem "BANNER", sem scrim 0.88
    const carouselCard = screen.getByTestId('tv-carousel-card');
    expect(carouselCard).toHaveAttribute('data-slide-bg', 'https://cdn.example.com/b1.jpg');
    expect(carouselCard).toHaveAttribute('data-slide-image-only', 'true');
    expect(carouselCard.textContent).not.toContain('TEXTO IGNORADO');
    expect(carouselCard.textContent).not.toContain('TITULO IGNORADO');
    expect(carouselCard.textContent).not.toContain('BANNER');
    expect(carouselCard.style.backgroundImage).not.toContain('0.88');

    // Pílulas rápidas Banner 1 / 2 / 3 / 4 alternam diretamente para cada imagem
    await user.click(screen.getByTestId('tv-preview-banner-pill-2'));
    expect(carouselCard).toHaveAttribute('data-slide-bg', 'https://cdn.example.com/b2.jpg');
    expect(carouselCard).toHaveAttribute('data-slide-image-only', 'true');
    expect(carouselCard.textContent).not.toContain('BANNER');

    await user.click(screen.getByTestId('tv-preview-banner-pill-4'));
    expect(carouselCard).toHaveAttribute('data-slide-bg', 'https://cdn.example.com/b4.jpg');
    expect(carouselCard).toHaveAttribute('data-slide-image-only', 'true');
    previewRender.unmount();

    // 3. ResellerPublicPage repassa show_hero_text=false e banner_title="" limpos para a prévia pública
    mockFetchRoutes({
      '/api/v1/public/resellers/artes-limpas': {
        slug: 'artes-limpas',
        public_url: 'https://nossacidade.site/artes-limpas',
        brand_name: 'Artes Limpas TV',
        display_brand: 'Artes Limpas TV',
        primary_button_label: 'Assistir TV',
        banner_title: '',
        banner_subtitle: '',
        show_hero_text: false,
        banner_image_url: 'https://cdn.example.com/public-hero.jpg',
        download_apk_url: 'https://nossacidade.site/tv',
        carousel_slides: [
          {
            id: 'pub-1',
            type: 'BANNER',
            badge: '',
            title: '',
            subtitle: '',
            show_text: false,
            image_asset_id: 'pub-a1',
            image_url: 'https://cdn.example.com/public-b1.jpg',
            duration_sec: 8,
            enabled: true,
          },
        ],
      },
    });

    const pubRender = render(
      <MemoryRouter initialEntries={['/artes-limpas']}>
        <Routes>
          <Route path="/:slug" element={<ResellerPublicPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('reseller-public-portal')).toBeInTheDocument();
    expect(screen.getByTestId('tv-hero-card')).toHaveAttribute('data-hero-image-only', 'true');
    expect(screen.getByTestId('tv-carousel-card')).toHaveAttribute('data-slide-image-only', 'true');
    expect(screen.getByTestId('tv-carousel-card')).toHaveAttribute(
      'data-slide-bg',
      'https://cdn.example.com/public-b1.jpg',
    );
    expect(EMOJI_REGEX.test(pubRender.container.textContent || '')).toBe(false);
  }, 20_000);
});
