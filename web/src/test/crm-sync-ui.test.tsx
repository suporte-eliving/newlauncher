import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { PartnerCrmSyncPage } from '../pages/partner/PartnerCrmSyncPage';

type RouteMockFn = (url: string, init?: RequestInit) => Response | Promise<Response>;
type RouteMockHandler = RouteMockFn | object | null;

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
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

describe('Integração Bidirecional CRM — Isolamento no Menu Partner e Tela PartnerCrmSyncPage', () => {
  it('oculta completamente o item Integração CRM na sidebar para revendedor comum (crm_sync_allowed !== true)', async () => {
    mockFetchRoutes({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 10,
        remaining_slots: 90,
        crm_sync_allowed: false,
      },
      '/api/v1/partner/quotas': {},
      '/api/v1/partner/overview': {
        customers_total: 10,
        devices_total: 5,
        devices_online: 4,
        licenses_active: 5,
      },
    });

    render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider
          initialUser={{
            id: 'user-beta',
            email: 'beta@revenda.com',
            role: 'reseller_owner',
            tenant_id: 'tenant-beta',
            brand_name: 'Beta TV',
            crm_sync_allowed: false,
          }}
        >
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect((await screen.findAllByRole('link', { name: 'Meus Clientes' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Integração CRM/i })).toBeNull();
  });

  it('exibe o item Integração CRM na sidebar exclusivamente quando crm_sync_allowed === true', async () => {
    mockFetchRoutes({
      '/api/v1/partner/plan': {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 10,
        remaining_slots: 90,
        crm_sync_allowed: true,
      },
      '/api/v1/partner/quotas': {},
      '/api/v1/partner/overview': {
        customers_total: 10,
        devices_total: 5,
        devices_online: 4,
        licenses_active: 5,
      },
    });

    render(
      <MemoryRouter initialEntries={['/partner']}>
        <AuthProvider
          initialUser={{
            id: 'user-owner',
            email: 'dono@minhaoperacao.com',
            role: 'reseller_owner',
            tenant_id: 'tenant-owner',
            brand_name: 'Minha Operação',
            crm_sync_allowed: true,
          }}
        >
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect((await screen.findAllByRole('link', { name: /Integração CRM/i })).length).toBeGreaterThan(0);
  });

  it('mostra estado de recurso indisponível quando revendedor não liberado acessa /partner/crm-sync diretamente (404)', async () => {
    mockFetchRoutes({
      '/api/v1/partner/crm-sync/config': () =>
        errorResponse(404, 'NOT_FOUND', 'Rota não encontrada.'),
    });

    render(<PartnerCrmSyncPage />);

    expect(await screen.findByText(/Recurso indisponível/i)).toBeInTheDocument();
    expect(screen.queryByTestId('crm-sync-form')).toBeNull();
  });

  it('renderiza PartnerCrmSyncPage, gera segredo, salva configurações, testa conexão e dispara sincronização manual', async () => {
    const user = userEvent.setup({ delay: null });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    let currentConfig = {
      allowed_by_master: true,
      enabled: false,
      crm_webhook_url: 'https://crm.minhaempresa.com.br/api/v1/webhooks/newlauncher',
      has_shared_secret: true,
      shared_secret_masked: '****a1b2',
      incoming_webhook_url: 'https://nossacidade.site/api/v1/integrations/crm/sync/alpha-tv',
      sync_outbound: true,
      sync_inbound: true,
      auto_unlock_on_crm_paid: true,
      auto_lock_on_crm_cancel: false,
      last_sync_at: '2026-12-07T14:00:00.000Z',
      last_sync_status: 'ok' as const,
      last_sync_error: null,
      last_sync_direction: 'outbound' as const,
      synced_count: 14,
    };

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/crm-sync/config': (_url, init) => {
        if (init?.method === 'PUT') {
          const sent = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          currentConfig = {
            ...currentConfig,
            enabled: Boolean(sent.enabled),
            crm_webhook_url: String(sent.crm_webhook_url ?? currentConfig.crm_webhook_url),
            sync_outbound: Boolean(sent.sync_outbound),
            sync_inbound: Boolean(sent.sync_inbound),
            auto_unlock_on_crm_paid: Boolean(sent.auto_unlock_on_crm_paid),
            auto_lock_on_crm_cancel: Boolean(sent.auto_lock_on_crm_cancel),
            has_shared_secret: true,
            shared_secret_masked: sent.shared_secret ? '****novo' : currentConfig.shared_secret_masked,
          };
          return jsonResponse(currentConfig);
        }
        return jsonResponse(currentConfig);
      },
      '/api/v1/partner/crm-sync/test': () =>
        jsonResponse({
          ok: true,
          reachable: true,
          http_status: 200,
          latency_ms: 42,
          message: 'Conexão com o CRM validada com sucesso em 42ms.',
        }),
      '/api/v1/partner/crm-sync/sync-now': () =>
        jsonResponse({
          total: 12,
          synced: 12,
          failed: 0,
          errors: [],
        }),
    });

    const { container } = render(<PartnerCrmSyncPage />);

    const incomingInput = (await screen.findByTestId('crm-incoming-webhook-url')) as HTMLInputElement;
    expect(incomingInput.value).toBe('https://nossacidade.site/api/v1/integrations/crm/sync/alpha-tv');
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Copiar URL do Receptor
    await user.click(screen.getByTestId('copy-incoming-webhook-btn'));
    expect(writeText).toHaveBeenCalledWith(
      'https://nossacidade.site/api/v1/integrations/crm/sync/alpha-tv',
    );

    // Auto-lock nasce desmarcado por padrão (Regra Launcher Auxiliar)
    const autoLockToggle = screen.getByTestId('crm-auto-lock-toggle') as HTMLInputElement;
    expect(autoLockToggle.checked).toBe(false);

    // Ativar integração + gerar segredo + salvar
    await user.click(screen.getByTestId('crm-sync-enabled-toggle'));
    await user.click(screen.getByTestId('generate-secret-btn'));
    const secretInput = screen.getByTestId('crm-shared-secret-input') as HTMLInputElement;
    expect(secretInput.value.length).toBe(64);

    await user.click(screen.getByTestId('crm-sync-save-btn'));
    const putCall = fetchSpy.mock.calls.find(
      ([u, init]) => String(u).includes('/api/v1/partner/crm-sync/config') && init?.method === 'PUT',
    );
    expect(putCall).toBeTruthy();

    // Testar Conexão
    await user.click(screen.getByTestId('crm-sync-test-btn'));
    expect(await screen.findByTestId('crm-sync-test-result')).toHaveTextContent(
      /Conexão com o CRM validada com sucesso em 42ms/i,
    );

    // Sincronizar Todos os Clientes Agora
    await user.click(screen.getByTestId('crm-sync-now-btn'));
    expect(await screen.findByTestId('crm-sync-now-result')).toHaveTextContent(/12\/12 sincronizados/i);
  });
});
