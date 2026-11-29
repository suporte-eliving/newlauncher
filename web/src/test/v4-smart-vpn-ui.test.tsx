import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuickApkUploadModal } from '../components/QuickApkUploadModal';
import { PartnerAppsPage } from '../pages/partner/PartnerAppsAndOpsPages';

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

describe('v4 — Smart VPN Econômica no Painel Partner', () => {
  it('abre o modal Smart VPN em PartnerAppsPage, testa endpoint pela VPS (latência/status) e salva sincronizando políticas nas TVs', async () => {
    const user = userEvent.setup({ delay: null });
    let savedEndpoints: string[] = [];
    let savedEligible = true;

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/applications/test-endpoint': (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as { endpoint?: string };
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              endpoint: body.endpoint ?? 'painel.meuservidor.tv',
              normalized_url: 'https://painel.meuservidor.tv',
              reachable: true,
              http_status_code: 200,
              latency_ms: 84,
              error_code: null,
              message: 'Servidor respondeu normalmente pela VPS.',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      '/api/v1/partner/applications/app-tv-1': (_url, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body || '{}')) as {
            default_vpn_eligible?: boolean;
            diagnostic_endpoints?: string[];
          };
          savedEligible = Boolean(body.default_vpn_eligible);
          savedEndpoints = Array.isArray(body.diagnostic_endpoints)
            ? body.diagnostic_endpoints
            : [];
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                id: 'app-tv-1',
                name: 'UniTV Pro',
                package_name: 'com.global.unitviptv',
                category: 'COMMERCIAL_TV',
                is_commercial: true,
                requires_extra_license: false,
                default_vpn_eligible: savedEligible,
                diagnostic_endpoints: savedEndpoints,
                status: 'ACTIVE',
                synced_policies_count: 3,
                versions: [],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ success: true, data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      '/api/v1/partner/applications': () =>
        new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: 'app-tv-1',
                name: 'UniTV Pro',
                package_name: 'com.global.unitviptv',
                category: 'COMMERCIAL_TV',
                is_commercial: true,
                requires_extra_license: false,
                default_vpn_eligible: savedEligible,
                diagnostic_endpoints: savedEndpoints,
                status: 'ACTIVE',
                versions: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/quotas': null,
    });

    const { container } = render(<PartnerAppsPage />);

    expect(await screen.findByText('com.global.unitviptv')).toBeInTheDocument();
    expect(screen.getAllByText('UniTV Pro').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Sem URL de monitoramento')).toBeInTheDocument();

    // Abre o modal Smart VPN
    await user.click(screen.getByRole('button', { name: /Smart VPN/i }));
    expect(
      await screen.findByRole('heading', { name: /Configurar Smart VPN Econômica/i }),
    ).toBeInTheDocument();

    // Digita domínio do servidor de TV
    const endpointsField = screen.getByLabelText(
      /URLs ou domínios do servidor de TV para monitoramento/i,
    );
    fireEvent.change(endpointsField, { target: { value: 'painel.meuservidor.tv' } });

    // Clica em "Testar conexão agora" e valida chamada POST + latência/status
    await user.click(screen.getByRole('button', { name: /Testar conexão agora/i }));

    const probeResult = await screen.findByTestId('smart-vpn-probe-result');
    expect(probeResult).toHaveAttribute('role', 'status');
    expect(probeResult).toHaveTextContent(/Acessível pela VPS/i);
    expect(probeResult).toHaveTextContent(/84 ms/i);
    expect(probeResult).toHaveTextContent(/200/);
    expect(probeResult).toHaveTextContent(/https:\/\/painel\.meuservidor\.tv/i);

    const testCall = fetchSpy.mock.calls.find(
      ([url, init]) =>
        String(url).includes('/api/v1/partner/applications/test-endpoint') &&
        init?.method === 'POST',
    );
    expect(testCall).toBeDefined();
    expect(JSON.parse(String(testCall?.[1]?.body || '{}'))).toEqual({
      endpoint: 'painel.meuservidor.tv',
    });

    // Garante higiene visual (zero emojis no modal)
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(container.textContent || '')).toBe(false);

    // Salva e sincroniza TVs
    await user.click(screen.getByRole('button', { name: /Salvar e sincronizar TVs/i }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/applications/app-tv-1') &&
          init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse(String(patchCall?.[1]?.body || '{}'))).toEqual({
        default_vpn_eligible: true,
        diagnostic_endpoints: ['painel.meuservidor.tv'],
      });
    });

    expect(await screen.findByText(/3 políticas de TV sincronizadas/i)).toBeInTheDocument();
    expect(await screen.findByText('painel.meuservidor.tv')).toBeInTheDocument();
    expect(screen.queryByText('Sem URL de monitoramento')).not.toBeInTheDocument();
  }, 25_000);

  it('bloqueia ativação de Smart VPN para aplicativo protegido no modal de configuração', async () => {
    const user = userEvent.setup({ delay: null });
    mockFetchRoutes({
      '/api/v1/partner/applications': [
        {
          id: 'app-netflix',
          name: 'Netflix TV',
          package_name: 'com.netflix.mediaclient',
          category: 'COMMERCIAL_TV',
          is_commercial: true,
          requires_extra_license: false,
          default_vpn_eligible: false,
          diagnostic_endpoints: [],
          status: 'ACTIVE',
          versions: [],
        },
      ],
      '/api/v1/partner/update-jobs': [],
      '/api/v1/partner/devices': [],
      '/api/v1/partner/quotas': null,
    });

    render(<PartnerAppsPage />);
    expect(await screen.findByText('com.netflix.mediaclient')).toBeInTheDocument();
    expect(screen.getAllByText('Netflix TV').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: /Smart VPN/i }));
    const toggle = await screen.findByLabelText(/Permitir Smart VPN seletiva sob demanda/i);
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent(/BLOQUEADO PELA POLÍTICA DE SEGURANÇA/i);
  }, 25_000);

  it('inicia com Modo Turbo (VPN Seletiva) marcado no QuickApkUploadModal, oculta URL opcional ao desmarcar e envia diagnostic_endpoints no upload', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    const fetchSpy = mockFetchRoutes({
      '/api/v1/partner/applications/quick-upload': {
        application: {
          id: 'app-quick-1',
          name: 'Minha TV',
          package_name: 'com.minhatv.app',
          default_vpn_eligible: true,
          diagnostic_endpoints: ['https://painel.seuservidor.com', 'cdn.seuservidor.com'],
        },
        version: {
          id: 'ver-1',
          version_code: 10,
          version_name: '2.0.0',
          file_sha256: 'abc123',
        },
      },
    });

    const { container } = render(
      <QuickApkUploadModal open scope="partner" onClose={onClose} onSuccess={onSuccess} />,
    );

    // v4.3.1: checkbox "Liberar Modo Turbo (VPN Seletiva) para este App de TV" já inicia marcado
    const vpnCheckbox = screen.getByLabelText(
      /Liberar Modo Turbo \(VPN Seletiva\) para este App de TV/i,
    );
    expect(vpnCheckbox).toBeChecked();

    // Desmarcar oculta o campo opcional de URL; marcar novamente reexibe
    await user.click(vpnCheckbox);
    expect(vpnCheckbox).not.toBeChecked();
    expect(
      screen.queryByLabelText(/URL ou domínio do servidor de TV para detectar bloqueio/i),
    ).not.toBeInTheDocument();

    await user.click(vpnCheckbox);
    expect(vpnCheckbox).toBeChecked();

    // Campo opcional aparece com label, placeholder e explicação clara em PT-BR
    const endpointInput = screen.getByLabelText(
      /URL ou domínio do servidor de TV para detectar bloqueio/i,
    );
    expect(endpointInput).toBeInTheDocument();
    expect(endpointInput).toHaveAttribute(
      'placeholder',
      'Ex.: https://painel.seuservidor.com (opcional)',
    );
    expect(
      screen.getByText(/Ativar VPN na TV.*já funciona em 1 clique sem precisar preencher URL/i),
    ).toBeInTheDocument();

    // Garante higiene visual (zero emojis)
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(container.textContent || '')).toBe(false);

    // Preenche endpoints e seleciona APK para enviar
    fireEvent.change(endpointInput, {
      target: { value: 'https://painel.seuservidor.com, cdn.seuservidor.com' },
    });
    const fileInput = screen.getByLabelText(/Selecionar arquivo APK direto/i);
    const apk = new File(['PK\x03\x04'], 'minha_tv_v2.0.apk', {
      type: 'application/vnd.android.package-archive',
    });
    fireEvent.change(fileInput, { target: { files: [apk] } });

    await user.click(screen.getByRole('button', { name: /Enviar APK em 1 Clique/i }));

    await waitFor(() => {
      const uploadCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/v1/partner/applications/quick-upload') &&
          init?.method === 'POST',
      );
      expect(uploadCall).toBeDefined();
      const formData = uploadCall?.[1]?.body;
      expect(formData).toBeInstanceOf(FormData);
      if (formData instanceof FormData) {
        expect(formData.get('vpn_eligible')).toBe('true');
        expect(formData.get('diagnostic_endpoints')).toBe(
          JSON.stringify(['https://painel.seuservidor.com', 'cdn.seuservidor.com']),
        );
      }
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  }, 25_000);
});
