import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RefreshCw, Store } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { useOptionalAuth } from '../../auth/AuthContext';
import {
  BandwidthSavingsPanel,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  ProtectedAppsRuleBanner,
} from '../../components/ui';
import type { BandwidthMetricsResponse, MasterOverview } from '../../types/api';
import { formatCurrencyBRL } from '../../utils/format';

const kpiLinkStyle: React.CSSProperties = {
  textDecoration: 'none',
  color: 'inherit',
  display: 'block',
  borderRadius: 'var(--nl-radius-lg)',
};

export const MasterOverviewPage: React.FC = () => {
  const auth = useOptionalAuth();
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

  const attentionCount = overview
    ? overview.devices_offline + overview.devices_pending + overview.devices_blocked
    : 0;
  const opsBacklogCount = overview
    ? overview.updates_pending + overview.installation_failures
    : 0;

  return (
    <>
      <PageHeader
        title="Visão Geral — NewLauncher Master"
        subtitle="Telemetria global em tempo real, capacidade das VPS Brasil e saúde operacional."
        actions={
          <>
            {auth?.canAccessOwnPartner ? (
              <Link
                to="/partner"
                className="nl-btn nl-btn-primary"
                data-testid="master-open-own-partner-btn"
              >
                <Store size={15} aria-hidden="true" /> Abrir {auth.ownBrandName}
                <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            ) : null}
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      <ProtectedAppsRuleBanner compact />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !overview ? <LoadingBlock /> : null}

      {overview ? (
        <>
          <section aria-label="Operação e Frota" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="nl-between">
              <h2 className="nl-section-title">Operação & Frota</h2>
              <div className="nl-row" style={{ gap: 12 }}>
                <Link to="/master/resellers" className="nl-btn-link">
                  Revendedores <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
                <Link to="/master/customers" className="nl-btn-link">
                  Clientes <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
                <Link to="/master/devices" className="nl-btn-link">
                  Aparelhos <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
            <div className="nl-kpi-grid">
              <Link to="/master/resellers" style={kpiLinkStyle} aria-label="Abrir Revendedores">
                <KpiCard
                  label="Revendedores"
                  value={overview.resellers_total}
                  hint={`${overview.resellers_active} ativos`}
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/customers" style={kpiLinkStyle} aria-label="Abrir Clientes e Licenças">
                <KpiCard
                  label="Clientes & Licenças Ativas"
                  value={overview.licenses_active}
                  hint="Ver base consolidada de clientes"
                  tone="success"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/devices" style={kpiLinkStyle} aria-label="Abrir Total de Aparelhos">
                <KpiCard
                  label="Total de Aparelhos"
                  value={overview.devices_total}
                  hint="Frota global provisionada"
                  tone="primary"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/devices" style={kpiLinkStyle} aria-label="Abrir TVs Online e Reproduzindo">
                <KpiCard
                  label="TVs Online / Reproduzindo"
                  value={overview.devices_online}
                  hint={`${overview.devices_playing} reproduzindo vídeo agora`}
                  tone="success"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/devices" style={kpiLinkStyle} aria-label="Abrir Aparelhos em Atenção ou Offline">
                <KpiCard
                  label="Atenção / Offline"
                  value={attentionCount}
                  hint={`${overview.devices_offline} offline • ${overview.devices_pending} pendentes • ${overview.devices_blocked} bloqueados`}
                  tone={
                    overview.devices_blocked > 0
                      ? 'danger'
                      : attentionCount > 0
                        ? 'warning'
                        : 'default'
                  }
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
            </div>
          </section>

          <section aria-label="Rede, VPN e Financeiro" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 className="nl-section-title">Rede, VPN & Financeiro</h2>
            <div className="nl-kpi-grid">
              <Link to="/master/bandwidth" style={kpiLinkStyle} aria-label="Abrir Banda e Conexões Diretas">
                <KpiCard
                  label="Internet Direta"
                  value={overview.direct_connections_count}
                  hint="Operando sem custo de banda VPS"
                  tone="success"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/vpn-servers" style={kpiLinkStyle} aria-label="Abrir Servidores VPN">
                <KpiCard
                  label="VPN Seletiva Ativa"
                  value={overview.vpn_active_count}
                  hint="Somente apps comerciais autorizados"
                  tone="primary"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/vpn-servers" style={kpiLinkStyle} aria-label="Abrir Capacidade VPN Disponível">
                <KpiCard
                  label="Capacidade VPN Disponível"
                  value={overview.vpn_capacity_available_devices}
                  hint={`${overview.vpn_capacity_used_devices} / ${overview.vpn_capacity_total_devices} slots VPS ocupados`}
                  tone={overview.vpn_capacity_available_devices <= 10 ? 'warning' : 'success'}
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/finance" style={kpiLinkStyle} aria-label="Abrir Financeiro">
                <KpiCard
                  label="Receita Registrada"
                  value={formatCurrencyBRL(overview.revenue_cents)}
                  hint="Consolidado dos revendedores"
                  tone="primary"
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/alerts" style={kpiLinkStyle} aria-label="Abrir Alertas">
                <KpiCard
                  label="Alertas Abertos"
                  value={overview.alerts_open}
                  hint={`${overview.alerts_critical} críticos`}
                  tone={overview.alerts_critical > 0 ? 'danger' : overview.alerts_open > 0 ? 'warning' : 'success'}
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
              <Link to="/master/updates" style={kpiLinkStyle} aria-label="Abrir Atualizações e Instalações">
                <KpiCard
                  label="Atualizações & Falhas"
                  value={opsBacklogCount}
                  hint={`${overview.updates_pending} atualizações pend. • ${overview.installation_failures} falhas de inst.`}
                  tone={
                    overview.installation_failures > 0
                      ? 'danger'
                      : overview.updates_pending > 0
                        ? 'warning'
                        : 'default'
                  }
                  badge={<ArrowUpRight size={14} color="var(--nl-text-muted)" aria-hidden="true" />}
                />
              </Link>
            </div>

            <BandwidthSavingsPanel
              measuredBytes={
                bandwidth &&
                (bandwidth.measured_vpn_total_bytes > 0 || overview.measured_vpn_total_bytes === 0)
                  ? bandwidth.measured_vpn_total_bytes
                  : overview.measured_vpn_total_bytes
              }
              estimatedSavedBytes={
                bandwidth &&
                (bandwidth.estimated_saved_bytes > 0 || overview.estimated_saved_bytes === 0)
                  ? bandwidth.estimated_saved_bytes
                  : overview.estimated_saved_bytes
              }
              directCount={bandwidth?.direct_sessions_count ?? overview.direct_connections_count}
              vpnCount={bandwidth?.vpn_sessions_count ?? overview.vpn_active_count}
              disclaimer={bandwidth?.estimation_disclaimer ?? overview.estimated_saved_label}
              periodMonth={bandwidth?.period_month ?? overview.period_month}
              periodScope={bandwidth?.period_scope ?? overview.period_scope}
            />
          </section>
        </>
      ) : null}
    </>
  );
};
