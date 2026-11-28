import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  BandwidthSavingsPanel,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  ProtectedAppsRuleBanner,
  StatusBadge,
} from '../../components/ui';
import type { BandwidthMetricsResponse, MasterOverview } from '../../types/api';
import { formatCurrencyBRL } from '../../utils/format';

export const MasterOverviewPage: React.FC = () => {
  const [overview, setOverview] = useState<MasterOverview | null>(null);
  const [bandwidth, setBandwidth] = useState<BandwidthMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, bw] = await Promise.all([
        apiClient.getMasterOverview(),
        apiClient.getMasterBandwidthMetrics().catch(() => null),
      ]);
      setOverview(ov);
      setBandwidth(bw);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar visão geral Master.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Visão Geral — NewLauncher Master"
        subtitle="Telemetria global em tempo real, capacidade das VPS Brasil e saúde operacional."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      <ProtectedAppsRuleBanner />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !overview ? <LoadingBlock /> : null}

      {overview ? (
        <>
          <section aria-label="Indicadores de aparelhos">
            <h2 style={{ margin: '0 0 12px', fontSize: 15, color: 'var(--nl-text-muted)' }}>
              Estado da Frota de Aparelhos
            </h2>
            <div className="nl-kpi-grid">
              <KpiCard label="Total de Aparelhos" value={overview.devices_total} tone="primary" />
              <KpiCard label="Online" value={overview.devices_online} tone="success" />
              <KpiCard
                label="Reproduzindo Vídeo"
                value={overview.devices_playing}
                tone="primary"
                badge={<StatusBadge tone="primary">Ativo</StatusBadge>}
              />
              <KpiCard label="Offline" value={overview.devices_offline} />
              <KpiCard label="Pendentes" value={overview.devices_pending} tone="warning" />
              <KpiCard label="Bloqueados" value={overview.devices_blocked} tone="danger" />
            </div>
          </section>

          <section aria-label="Conectividade direta versus VPN e capacidade">
            <h2 style={{ margin: '0 0 12px', fontSize: 15, color: 'var(--nl-text-muted)' }}>
              Smart Connection Engine & Capacidade VPN
            </h2>
            <div className="nl-kpi-grid">
              <KpiCard
                label="Internet Direta"
                value={overview.direct_connections_count}
                hint="Operando sem custo de banda VPS"
                tone="success"
              />
              <KpiCard
                label="VPN Seletiva Ativa"
                value={overview.vpn_active_count}
                hint="Somente apps comerciais autorizados"
                tone="primary"
              />
              <KpiCard
                label="Capacidade Disponível"
                value={overview.vpn_capacity_available_devices}
                hint={`${overview.vpn_capacity_used_devices} / ${overview.vpn_capacity_total_devices} slots VPS ocupados`}
                tone={overview.vpn_capacity_available_devices <= 10 ? 'warning' : 'success'}
              />
              <KpiCard
                label="Revendedores"
                value={overview.resellers_total}
                hint={`${overview.resellers_active} ativos`}
              />
              <KpiCard label="Licenças Ativas" value={overview.licenses_active} tone="success" />
              <KpiCard
                label="Receita Registrada"
                value={formatCurrencyBRL(overview.revenue_cents)}
                tone="primary"
              />
              <KpiCard
                label="Atualizações Pendentes"
                value={overview.updates_pending}
                tone={overview.updates_pending > 0 ? 'warning' : 'default'}
              />
              <KpiCard
                label="Falhas de Instalação"
                value={overview.installation_failures}
                tone={overview.installation_failures > 0 ? 'danger' : 'default'}
              />
              <KpiCard
                label="Alertas Abertos"
                value={overview.alerts_open}
                hint={`${overview.alerts_critical} críticos`}
                tone={overview.alerts_critical > 0 ? 'danger' : overview.alerts_open > 0 ? 'warning' : 'success'}
              />
            </div>
          </section>

          <BandwidthSavingsPanel
            measuredBytes={bandwidth?.measured_vpn_total_bytes ?? overview.measured_vpn_total_bytes}
            estimatedSavedBytes={bandwidth?.estimated_saved_bytes ?? overview.estimated_saved_bytes}
            directCount={bandwidth?.direct_sessions_count ?? overview.direct_connections_count}
            vpnCount={bandwidth?.vpn_sessions_count ?? overview.vpn_active_count}
            disclaimer={bandwidth?.estimation_disclaimer}
          />
        </>
      ) : null}
    </>
  );
};
