import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { MasterBandwidthPage } from '../pages/master/MasterOperationsPages';
import { MasterOverviewPage } from '../pages/master/MasterOverviewPage';
import { MasterVpnServersPage } from '../pages/master/MasterVpnServersPage';
import { PartnerOverviewPage } from '../pages/partner/PartnerOverviewAndCreditsPage';
import {
  formatBytes,
  formatGbPtBr,
  formatNetworkBytes,
  formatPeriodMonthPtBr,
  formatTrafficQuotaPercent,
} from '../utils/format';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function mockFetchEnvelope(handlers: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const matchedKey = Object.keys(handlers).find((k) => url.includes(k));
    const data = matchedKey ? handlers[matchedKey] : [];
    return new Response(JSON.stringify({ success: true, data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('Helpers de Tráfego Mensal e Banda (Base Decimal SI 1000)', () => {
  it('formata tráfego de rede em base decimal SI (1000) mantendo formatBytes binário intacto', () => {
    expect(formatNetworkBytes(0)).toBe('0 B');
    expect(formatNetworkBytes(null)).toBe('0 B');
    expect(formatNetworkBytes(undefined)).toBe('0 B');
    expect(formatNetworkBytes(-10)).toBe('0 B');
    expect(formatNetworkBytes(512)).toBe('512 B');
    expect(formatNetworkBytes(1_500)).toBe('1,5 KB');
    expect(formatNetworkBytes(78_442_032)).toBe('78,44 MB');
    expect(formatNetworkBytes(1_000_000_000)).toBe('1,00 GB');
    expect(formatNetworkBytes(2_500_000_000_000)).toBe('2,50 TB');
    expect(formatNetworkBytes(999_999)).toBe('1,00 MB');

    // Garante que formatBytes (APKs/armazenamento em base 1024) não foi alterado
    expect(formatBytes(1024 * 1024)).toBe('1 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1 GB');
  });

  it('formata franquia em GB no padrão PT-BR natural com formatGbPtBr', () => {
    expect(formatGbPtBr(0)).toBe('0 GB');
    expect(formatGbPtBr(null)).toBe('0 GB');
    expect(formatGbPtBr(undefined)).toBe('0 GB');
    expect(formatGbPtBr(0.004)).toBe('< 0,01 GB');
    expect(formatGbPtBr(0.08)).toBe('0,08 GB');
    expect(formatGbPtBr(0.078442032)).toBe('0,08 GB');
    expect(formatGbPtBr(1.5)).toBe('1,5 GB');
    expect(formatGbPtBr(12.4)).toBe('12,4 GB');
    expect(formatGbPtBr(4000)).toBe('4.000 GB');
  });

  it('calcula percentual de franquia sem mascarar estouro > 100% e trata < 0,1% e period_month', () => {
    expect(formatTrafficQuotaPercent(0, 4000)).toEqual({ rawPct: 0, barPct: 0, label: '0%' });

    const tiny = formatTrafficQuotaPercent(0.08, 4000);
    expect(tiny.label).toBe('< 0,1%');
    expect(tiny.rawPct).toBeCloseTo(0.002, 5);
    expect(tiny.barPct).toBeCloseTo(0.002, 5);

    const overflow = formatTrafficQuotaPercent(4600, 4000);
    expect(overflow.rawPct).toBe(115);
    expect(overflow.barPct).toBe(100);
    expect(overflow.label).toBe('115%');

    expect(formatPeriodMonthPtBr('2026-12')).toBe('12/2026');
    expect(formatPeriodMonthPtBr('04/2026')).toBe('04/2026');
    expect(formatPeriodMonthPtBr(undefined)).toBeNull();
  });
});

describe('MasterVpnServersPage — Franquia Mensal, Cores, ARIA e Default 85%', () => {
  it('exibe < 0,1%, alerta >= operational_limit_percent, estouro > 100% com barra travada em 100% e default 85%', async () => {
    const user = userEvent.setup({ delay: null });

    mockFetchEnvelope({
      '/api/v1/master/vpn-servers': [
        {
          id: 'srv-low',
          name: 'VPS-BR-SP-01',
          provider: 'Contabo',
          region: 'BR-SP',
          city: 'São Paulo',
          endpoint_host: '203.0.113.10',
          wg_port: 51820,
          public_key: 'pub-key-1',
          subnet_cidr: '10.90.1.0/24',
          nominal_capacity_devices: 150,
          measured_capacity_mbps: 500,
          monthly_traffic_limit_gb: 4000,
          operational_limit_percent: 85,
          active_devices_count: 12,
          current_bandwidth_mbps: 45,
          monthly_traffic_used_gb: 0.08,
          latency_ms: 14,
          health_status: 'HEALTHY',
          priority: 1,
          enabled: true,
        },
        {
          id: 'srv-warn',
          name: 'VPS-BR-SP-02',
          provider: 'Vultr',
          region: 'BR-SP',
          city: 'São Paulo',
          endpoint_host: '203.0.113.11',
          wg_port: 51820,
          public_key: 'pub-key-2',
          subnet_cidr: '10.90.2.0/24',
          nominal_capacity_devices: 150,
          measured_capacity_mbps: 500,
          monthly_traffic_limit_gb: 4000,
          operational_limit_percent: 85,
          active_devices_count: 90,
          current_bandwidth_mbps: 310,
          monthly_traffic_used_gb: 3520,
          latency_ms: 18,
          health_status: 'HEALTHY',
          priority: 2,
          enabled: true,
        },
        {
          id: 'srv-over',
          name: 'VPS-BR-SP-03',
          provider: 'Vultr',
          region: 'BR-SP',
          city: 'São Paulo',
          endpoint_host: '203.0.113.12',
          wg_port: 51820,
          public_key: 'pub-key-3',
          subnet_cidr: '10.90.3.0/24',
          nominal_capacity_devices: 150,
          measured_capacity_mbps: 500,
          monthly_traffic_limit_gb: 4000,
          operational_limit_percent: 85,
          active_devices_count: 120,
          current_bandwidth_mbps: 420,
          monthly_traffic_used_gb: 4600,
          latency_ms: 25,
          health_status: 'OVERLOADED',
          priority: 3,
          enabled: true,
        },
      ],
    });

    const { container } = render(<MasterVpnServersPage />);

    // 1. Consumo pequeno exibe "0,08 GB / 4.000 GB (< 0,1%)" e barra azul
    expect(await screen.findByText('0,08 GB / 4.000 GB (< 0,1%)')).toBeInTheDocument();
    const lowBar = screen.getByRole('progressbar', { name: 'Tráfego mensal em VPS-BR-SP-01' });
    const lowFill = lowBar.firstElementChild as HTMLElement;
    expect(lowFill.style.background).toBe('var(--nl-primary)');

    // 2. Faixa de alerta >= operational_limit_percent (88% >= 85%) exibe barra amarela
    expect(screen.getByText('3.520 GB / 4.000 GB (88%)')).toBeInTheDocument();
    const warnBar = screen.getByRole('progressbar', { name: 'Tráfego mensal em VPS-BR-SP-02' });
    const warnFill = warnBar.firstElementChild as HTMLElement;
    expect(warnFill.style.background).toBe('var(--nl-warning)');

    // 3. Estouro acima de 100% preserva "115%" no texto, limita barra visual a 100% e usa cor vermelha
    expect(screen.getByText('4.600 GB / 4.000 GB (115%)')).toBeInTheDocument();
    const overBar = screen.getByRole('progressbar', { name: 'Tráfego mensal em VPS-BR-SP-03' });
    expect(overBar).toHaveAttribute('aria-valuenow', '100');
    const overFill = overBar.firstElementChild as HTMLElement;
    expect(overFill.style.width).toBe('100%');
    expect(overFill.style.background).toBe('var(--nl-danger)');

    // 4. Default do formulário de novo servidor é 85%
    await user.click(screen.getByRole('button', { name: /Adicionar VPS BR/i }));
    expect(screen.getByLabelText(/Limite operacional \(%\)/i)).toHaveValue(85);

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });
});

describe('MasterBandwidthPage, MasterOverviewPage e PartnerOverviewPage — Alinhamento Mensal SI', () => {
  it('exibe Mês 12/2026, base decimal SI e coluna Franquia Mensal na tabela por servidor em MasterBandwidthPage', async () => {
    mockFetchEnvelope({
      '/api/v1/master/metrics/bandwidth': {
        period_month: '2026-12',
        period_scope: 'month',
        measured_vpn_rx_bytes: 50_000_000,
        measured_vpn_tx_bytes: 28_442_032,
        measured_vpn_total_bytes: 78_442_032,
        estimated_saved_bytes: 1_000_000_000,
        is_estimate_saved: true,
        direct_sessions_count: 14,
        vpn_sessions_count: 3,
        by_server: [
          {
            vpn_server_id: 'srv-1',
            server_name: 'VPS-BR-SP-01',
            city: 'São Paulo',
            health_status: 'HEALTHY',
            enabled: true,
            monthly_traffic_used_gb: 0.08,
            monthly_traffic_limit_gb: 4000,
            operational_limit_percent: 85,
            measured_vpn_rx_bytes: 50_000_000,
            measured_vpn_tx_bytes: 28_442_032,
            vpn_sessions_count: 3,
            estimated_saved_bytes: 0,
            is_estimate_saved: true,
          },
          {
            vpn_server_id: 'srv-legacy',
            server_name: 'VPS-BR-SP-Legada',
            measured_vpn_rx_bytes: 1_000_000_000,
            measured_vpn_tx_bytes: 0,
            estimated_saved_bytes: 0,
            is_estimate_saved: true,
          },
        ],
        by_reseller: [
          {
            tenant_id: 't-1',
            reseller_name: 'Revenda Alfa',
            measured_vpn_rx_bytes: 50_000_000,
            measured_vpn_tx_bytes: 28_442_032,
            estimated_saved_bytes: 1_000_000_000,
            is_estimate_saved: true,
          },
        ],
      },
    });

    const { container } = render(<MasterBandwidthPage />);

    expect(
      await screen.findByRole('heading', { name: /Tráfego Medido vs\. Economia Estimada \(Mês 12\/2026\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Telemetria do mês atual \(Mês 12\/2026\)/i)).toBeInTheDocument();

    // Valores SI no painel superior
    const panel = screen.getByRole('region', {
      name: /Consumo de banda medido versus economia estimada/i,
    });
    expect(within(panel).getByText('78,44 MB')).toBeInTheDocument();
    expect(within(panel).getByText('1,00 GB')).toBeInTheDocument();

    // Tabela "Consumo por Servidor VPS": substituiu "Economia (Estimativa)" por "Franquia Mensal"
    const serverHeading = screen.getByRole('heading', { name: 'Consumo por Servidor VPS' });
    const serverSection = serverHeading.closest('section') as HTMLElement;
    expect(within(serverSection).getByRole('columnheader', { name: 'Franquia Mensal' })).toBeInTheDocument();
    expect(
      within(serverSection).queryByRole('columnheader', { name: 'Economia (Estimativa)' }),
    ).not.toBeInTheDocument();

    expect(within(serverSection).getByText('78,44 MB')).toBeInTheDocument();
    expect(within(serverSection).getByText('0,08 GB / 4.000 GB (< 0,1%)')).toBeInTheDocument();
    expect(within(serverSection).getByText('VPS-BR-SP-Legada')).toBeInTheDocument();
    expect(within(serverSection).getByText('-')).toBeInTheDocument();

    // Tabela "Consumo por Revendedor" preserva "Economia (Estimativa)" em base SI
    const resellerHeading = screen.getByRole('heading', { name: 'Consumo por Revendedor' });
    const resellerSection = resellerHeading.closest('section') as HTMLElement;
    expect(
      within(resellerSection).getByRole('columnheader', { name: 'Economia (Estimativa)' }),
    ).toBeInTheDocument();
    expect(within(resellerSection).getByText('78,44 MB')).toBeInTheDocument();
    expect(within(resellerSection).getByText('1,00 GB')).toBeInTheDocument();

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('mantém consistência de period_month e unidade decimal em MasterOverviewPage e PartnerOverviewPage', async () => {
    mockFetchEnvelope({
      '/api/v1/master/overview': {
        devices: { total: 10, online: 8, playing: 4, offline: 2, pending: 0, blocked: 0, direct_active: 6, vpn_active: 2 },
        bandwidth: {
          period_month: '2026-12',
          period_scope: 'month',
          measured_vpn_rx_bytes: 50_000_000,
          measured_vpn_tx_bytes: 28_442_032,
          measured_vpn_total_bytes: 78_442_032,
          estimated_saved_bytes: 1_000_000_000,
          is_estimate_saved: true,
        },
        vpn_capacity: { nominal_capacity_devices: 150, active_vpn_devices: 2, available_capacity_devices: 148 },
        business: { total_resellers: 2, active_resellers: 2, active_licenses: 10, estimated_revenue_cents: 10000 },
        operations: { pending_updates: 0, failed_installations: 0, open_alerts: 0, critical_alerts: 0 },
      },
      '/api/v1/master/metrics/bandwidth': {
        period_month: '2026-12',
        period_scope: 'month',
        measured_vpn_rx_bytes: 50_000_000,
        measured_vpn_tx_bytes: 28_442_032,
        measured_vpn_total_bytes: 78_442_032,
        estimated_saved_bytes: 1_000_000_000,
        is_estimate_saved: true,
        direct_sessions_count: 6,
        vpn_sessions_count: 2,
        by_server: [],
        by_reseller: [],
      },
      '/api/v1/partner/overview': {
        tenant_id: 'tenant-1',
        brand_name: 'Alfa TV',
        credit_balance: 5,
        customers_total: 4,
        devices: { total: 4, online: 4, playing: 2, offline: 0, pending: 0, blocked: 0, vpn_active: 1 },
        licenses: { total: 4, active: 4, suspended: 0 },
        bandwidth: {
          period_month: '2026-12',
          period_scope: 'month',
          measured_vpn_rx_bytes: 50_000_000,
          measured_vpn_tx_bytes: 28_442_032,
          measured_vpn_total_bytes: 78_442_032,
          estimated_saved_bytes: 1_000_000_000,
          is_estimate_saved: true,
        },
        open_alerts: 0,
      },
      '/api/v1/partner/applications': [],
      '/api/v1/partner/pix-config': null,
      '/api/v1/partner/quotas': null,
    });

    const masterRender = render(
      <MemoryRouter>
        <MasterOverviewPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: /Tráfego Medido vs\. Economia Estimada \(Mês 12\/2026\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('78,44 MB')).toBeInTheDocument();
    expect(screen.getByText('1,00 GB')).toBeInTheDocument();
    masterRender.unmount();

    render(
      <MemoryRouter>
        <PartnerOverviewPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: /Tráfego Medido vs\. Economia Estimada \(Mês 12\/2026\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('78,44 MB')).toBeInTheDocument();
    expect(screen.getByText('1,00 GB')).toBeInTheDocument();
  });
});
