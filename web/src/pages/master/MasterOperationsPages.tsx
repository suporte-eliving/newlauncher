import React, { useCallback, useEffect, useState } from 'react';
import { Coins, RefreshCw } from 'lucide-react';
import { apiClient, ApiClientError, normalizeLicense, normalizeProfile } from '../../api/client';
import { TvLauncherPreview16x9 } from '../../components/TvLauncherPreview16x9';
import {
  BandwidthSavingsPanel,
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  ProtectedAppsRuleBanner,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import type {
  BandwidthMetricsResponse,
  CustomerItem,
  InstallationJobItem,
  LauncherProfile,
  LicenseItem,
  MasterOverview,
  ResellerItem,
  UpdateJobItem,
} from '../../types/api';
import {
  formatCurrencyBRL,
  formatDateTime,
  formatGbPtBr,
  formatNetworkBytes,
  formatPeriodMonthPtBr,
  formatTrafficQuotaPercent,
  generateIdempotencyKey,
} from '../../utils/format';

function formatChannelPt(channel?: string | null): string {
  const key = (channel || '').trim().toUpperCase();
  if (key === 'PRODUCTION') return 'Produção';
  if (key === 'TEST') return 'Homologação';
  return getStatusLabelPt(channel);
}

function formatProfileScopePt(scope?: string | null): string {
  switch ((scope || '').toUpperCase()) {
    case 'TENANT_DEFAULT':
      return 'Padrão da Revenda';
    case 'GROUP':
      return 'Grupo';
    case 'DEVICE':
      return 'Dispositivo';
    default:
      return scope || 'Padrão';
  }
}

export const MasterCustomersPage: React.FC = () => {
  const [items, setItems] = useState<CustomerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMasterOptionalList<CustomerItem>('/api/v1/master/customers', ['customers', 'items']);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao consultar clientes.');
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
        title="Clientes (Visão Consolidada)"
        subtitle="Base global de clientes finais segmentados por tenant revendedor."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && items.length === 0 ? <LoadingBlock /> : null}
      {!loading && items.length === 0 ? (
        <EmptyState
          title="Nenhum cliente retornado"
          description="Os clientes são gerenciados de forma isolada dentro de cada revendedor e consolidados aqui quando registrados na API."
        />
      ) : null}
      {items.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Tenant</th>
                  <th>Contato</th>
                  <th>Status</th>
                  <th>Criado em</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 600 }}>{c.name}</td>
                    <td>
                      {c.reseller_name ? (
                        <div>
                          <div>{c.reseller_name}</div>
                          <span className="nl-truncate-mono nl-helper" title={c.tenant_id}>
                            {c.tenant_id}
                          </span>
                        </div>
                      ) : (
                        <span className="nl-truncate-mono" title={c.tenant_id}>
                          {c.tenant_id}
                        </span>
                      )}
                    </td>
                    <td>{c.phone || c.email || '—'}</td>
                    <td>
                      <StatusBadge tone={getHealthTone(c.status)}>
                        {getStatusLabelPt(c.status)}
                      </StatusBadge>
                    </td>
                    <td>{formatDateTime(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const MasterLicensesPage: React.FC = () => {
  const [items, setItems] = useState<LicenseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMasterOptionalList<unknown>('/api/v1/master/licenses', ['licenses', 'items']);
      setItems(res.items.map(normalizeLicense));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar licenças.');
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
        title="Licenças Globais"
        subtitle="1 licença base por aparelho + 1 app comercial principal. Apps extras exigem entitlement específico."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      <ProtectedAppsRuleBanner compact />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && items.length === 0 ? <LoadingBlock /> : null}
      {!loading && items.length === 0 ? (
        <EmptyState
          title="Nenhuma licença registrada"
          description="Quando revendedores emitirem licenças para aparelhos, o acompanhamento global ficará disponível nesta tela."
        />
      ) : null}
      {items.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>ID / Tenant</th>
                  <th>Plano</th>
                  <th>Status</th>
                  <th>Offline Grace</th>
                  <th>Expira em</th>
                </tr>
              </thead>
              <tbody>
                {items.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div>
                        <span className="nl-truncate-mono" title={l.id}>
                          {l.id}
                        </span>
                      </div>
                      <div>
                        <span className="nl-truncate-mono nl-helper" title={l.tenant_id}>
                          {l.tenant_id}
                        </span>
                      </div>
                    </td>
                    <td>
                      <StatusBadge tone="primary">{getStatusLabelPt(l.plan_type)}</StatusBadge>
                    </td>
                    <td>
                      <StatusBadge tone={getHealthTone(l.status)}>
                        {getStatusLabelPt(l.status)}
                      </StatusBadge>
                    </td>
                    <td>{l.offline_grace_hours}h</td>
                    <td>{l.expires_at ? formatDateTime(l.expires_at) : 'Vitalícia'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const MasterCreditsPage: React.FC = () => {
  const [resellers, setResellers] = useState<ResellerItem[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [amount, setAmount] = useState('25');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('master-grant'));
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.getMasterResellers();
      setResellers(list);
      if (list.length > 0) {
        const firstId = list[0].tenant_id || list[0].id;
        setTenantId((prev) => prev || firstId);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar saldos de revendedores.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGrant = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tenantId) return;
    const parsedAmount = Math.trunc(Number(amount));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      setError('Informe uma quantidade inteira de créditos maior ou igual a 1.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const tx = await apiClient.grantMasterCredits({
        tenant_id: tenantId,
        amount: parsedAmount,
        idempotency_key: idempotencyKey.trim(),
        notes: notes.trim() || 'Concessão Master',
        justification: notes.trim() || 'Emissão auditada de créditos via Master',
      });
      setFeedback(
        `Transação ${tx.id || idempotencyKey} concluída! Saldo anterior: ${tx.balance_before ?? '—'} → Novo saldo: ${tx.balance_after ?? '—'}.`,
      );
      setIdempotencyKey(generateIdempotencyKey('master-grant'));
      setNotes('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha na concessão atômica de créditos.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Créditos — Emissão Atômica com Idempotência"
        subtitle="Distribuição segura de créditos para revendedores com bloqueio de duplicidade via idempotency_key."
      />
      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && resellers.length === 0 ? <LoadingBlock /> : null}

      <div className="nl-grid-2">
        <section className="nl-card">
          <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Conceder Créditos</h2>
          <form onSubmit={handleGrant} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-field">
              <label htmlFor="cr-tenant" className="nl-label">Revendedor (Tenant)</label>
              <select
                id="cr-tenant"
                required
                className="nl-select"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
              >
                <option value="">Selecione um revendedor...</option>
                {resellers.map((r) => (
                  <option key={r.id} value={r.tenant_id || r.id}>
                    {r.name} (Saldo atual: {r.credit_balance})
                  </option>
                ))}
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="cr-amount" className="nl-label">Quantidade</label>
              <input id="cr-amount" type="number" min={1} required className="nl-input" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="cr-idem" className="nl-label">Chave de Idempotência</label>
              <input id="cr-idem" required className="nl-input nl-mono" value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="cr-notes" className="nl-label">Justificativa de Auditoria</label>
              <input id="cr-notes" required className="nl-input" placeholder="Ex.: Comprovante PIX #12345" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <button type="submit" className="nl-btn nl-btn-success" disabled={submitting || !tenantId}>
              <Coins size={16} aria-hidden="true" /> {submitting ? 'Processando...' : 'Confirmar Emissão Atômica'}
            </button>
          </form>
        </section>

        <section className="nl-card">
          <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Saldos Atuais por Revendedor</h2>
          {resellers.length === 0 ? (
            <EmptyState title="Sem revendedores" description="Cadastre revendedores para visualizar e distribuir créditos." />
          ) : (
            <div className="nl-table-wrap">
              <table className="nl-table">
                <thead>
                  <tr>
                    <th>Revendedor</th>
                    <th>Preço Unitário</th>
                    <th>Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {resellers.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{formatCurrencyBRL(r.unit_price_cents)}</td>
                      <td><strong>{r.credit_balance}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
};

export const MasterThemesPage: React.FC = () => {
  const [profiles, setProfiles] = useState<LauncherProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMasterOptionalList<unknown>('/api/v1/master/profiles', ['profiles', 'items']);
      setProfiles(res.items.map(normalizeProfile));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar temas e banners.');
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
        title="Temas & Banners (White Label)"
        subtitle="Inspeção visual 16:9 dos perfis ativos configurados pelos revendedores. Banners são entregues direto fora da VPN."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && profiles.length === 0 ? <LoadingBlock /> : null}
      {!loading && profiles.length === 0 ? (
        <EmptyState
          title="Nenhum perfil White Label publicado"
          description="Revendedores personalizam marca, banners e layouts 16:9 diretamente no Editor Visual do NewLauncher Partner."
        />
      ) : null}
      {profiles.length > 0 ? (
        <div className="nl-gallery-grid">
          {profiles.map((p) => (
            <article key={p.id} className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <TvLauncherPreview16x9 profile={p} compact />
              <div className="nl-between">
                <div>
                  <strong>{p.name}</strong>
                  <div className="nl-helper">{p.display_brand} • v{p.version} • {formatProfileScopePt(p.scope)}</div>
                </div>
                <StatusBadge tone={p.is_active ? 'success' : 'neutral'}>
                  {p.is_active ? 'Ativo' : 'Histórico'}
                </StatusBadge>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
};

export const MasterBandwidthPage: React.FC = () => {
  const [metrics, setMetrics] = useState<BandwidthMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterBandwidthMetrics();
      setMetrics(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar métricas de banda.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const formattedMonth = formatPeriodMonthPtBr(metrics?.period_month);
  const bandwidthSubtitle =
    metrics?.period_scope === 'all'
      ? 'Histórico acumulado por servidor VPN e por revendedor — distinguindo sempre dados medidos de estimativas.'
      : `Telemetria do mês atual${formattedMonth ? ` (Mês ${formattedMonth})` : ''} por servidor VPN e por revendedor — distinguindo sempre dados medidos de estimativas.`;

  return (
    <>
      <PageHeader
        title="Banda Medida & Economia Estimada"
        subtitle={bandwidthSubtitle}
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !metrics ? <LoadingBlock /> : null}

      {metrics ? (
        <>
          <BandwidthSavingsPanel
            measuredBytes={metrics.measured_vpn_total_bytes}
            estimatedSavedBytes={metrics.estimated_saved_bytes}
            directCount={metrics.direct_sessions_count}
            vpnCount={metrics.vpn_sessions_count}
            disclaimer={metrics.estimation_disclaimer}
            periodMonth={metrics.period_month}
            periodScope={metrics.period_scope}
          />

          <div className="nl-grid-2">
            <section className="nl-card">
              <h2 className="nl-section-title" style={{ marginBottom: 12 }}>Consumo por Servidor VPS</h2>
              {metrics.by_server.length === 0 ? (
                <EmptyState title="Sem medições por servidor" description="Aguardando heartbeats dos agentes WireGuard nas VPS." />
              ) : (
                <div className="nl-table-wrap">
                  <table className="nl-table">
                    <thead>
                      <tr>
                        <th scope="col">Servidor</th>
                        <th scope="col">RX/TX Medido</th>
                        <th scope="col">Franquia Mensal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.by_server.map((s) => {
                        const hasQuota =
                          typeof s.monthly_traffic_used_gb === 'number' &&
                          typeof s.monthly_traffic_limit_gb === 'number' &&
                          s.monthly_traffic_limit_gb > 0;
                        const quota = hasQuota
                          ? formatTrafficQuotaPercent(
                              s.monthly_traffic_used_gb,
                              s.monthly_traffic_limit_gb,
                            )
                          : null;
                        const opLimit =
                          typeof s.operational_limit_percent === 'number' &&
                          s.operational_limit_percent > 0
                            ? s.operational_limit_percent
                            : 85;
                        const quotaColor =
                          quota && quota.rawPct >= 95
                            ? '#fca5a5'
                            : quota && quota.rawPct >= opLimit
                              ? '#fcd34d'
                              : undefined;
                        return (
                          <tr key={s.vpn_server_id}>
                            <td>
                              {s.server_name ? (
                                s.server_name
                              ) : (
                                <span className="nl-truncate-mono" title={s.vpn_server_id}>
                                  {s.vpn_server_id}
                                </span>
                              )}
                            </td>
                            <td className="nl-tabular">
                              {formatNetworkBytes(s.measured_vpn_rx_bytes + s.measured_vpn_tx_bytes)}
                            </td>
                            <td className="nl-tabular">
                              {hasQuota && quota ? (
                                <span
                                  style={{
                                    color: quotaColor,
                                    fontWeight: quota.rawPct >= opLimit ? 600 : undefined,
                                  }}
                                >
                                  {formatGbPtBr(s.monthly_traffic_used_gb)} /{' '}
                                  {formatGbPtBr(s.monthly_traffic_limit_gb)} ({quota.label})
                                </span>
                              ) : (
                                <span className="nl-helper" aria-label="Franquia mensal não informada">
                                  -
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="nl-card">
              <h2 className="nl-section-title" style={{ marginBottom: 12 }}>Consumo por Revendedor</h2>
              {metrics.by_reseller.length === 0 ? (
                <EmptyState title="Sem medições por revendedor" description="Os dados aparecerão conforme as sessões dos aparelhos forem contabilizadas." />
              ) : (
                <div className="nl-table-wrap">
                  <table className="nl-table">
                    <thead>
                      <tr>
                        <th scope="col">Revendedor</th>
                        <th scope="col">VPN Medido</th>
                        <th scope="col">Economia (Estimativa)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.by_reseller.map((r) => (
                        <tr key={r.tenant_id}>
                          <td>
                            {r.reseller_name ? (
                              r.reseller_name
                            ) : (
                              <span className="nl-truncate-mono" title={r.tenant_id}>
                                {r.tenant_id}
                              </span>
                            )}
                          </td>
                          <td className="nl-tabular">
                            {formatNetworkBytes(r.measured_vpn_rx_bytes + r.measured_vpn_tx_bytes)}
                          </td>
                          <td className="nl-tabular">
                            {formatNetworkBytes(r.estimated_saved_bytes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}
    </>
  );
};

export const MasterInstallationsPage: React.FC = () => {
  const [jobs, setJobs] = useState<InstallationJobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMasterOptionalList<InstallationJobItem>('/api/v1/master/installation-jobs', ['jobs', 'installation_jobs', 'items']);
      setJobs(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar instalações.');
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
        title="Instalações (NewLauncher Installer Windows)"
        subtitle="Rastreamento das 15 etapas de provisionamento, modo NewLauncher Clean e falhas de bancada."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && jobs.length === 0 ? <LoadingBlock /> : null}
      {!loading && jobs.length === 0 ? (
        <EmptyState title="Nenhuma instalação registrada" description="Jobs enviados pelo NewLauncher Installer Windows aparecerão aqui com progresso em tempo real." />
      ) : null}
      {jobs.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Job / IP Alvo</th>
                  <th>Modo Clean</th>
                  <th>Etapa Atual</th>
                  <th>Progresso</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => {
                  const pct = Math.max(0, Math.min(100, Math.round(j.progress_percent ?? 0)));
                  const fillColor =
                    j.status === 'FAILED'
                      ? 'var(--nl-danger)'
                      : j.status === 'COMPLETED' || pct >= 100
                        ? 'var(--nl-success)'
                        : 'var(--nl-primary)';
                  return (
                    <tr key={j.id}>
                      <td>
                        {j.target_ip ? (
                          <div>
                            <div className="nl-mono">{j.target_ip}</div>
                            <span className="nl-truncate-mono nl-helper" title={j.id}>
                              {j.id}
                            </span>
                          </div>
                        ) : (
                          <span className="nl-truncate-mono" title={j.id}>
                            {j.id}
                          </span>
                        )}
                      </td>
                      <td>
                        <StatusBadge tone="neutral">{getStatusLabelPt(j.clean_mode)}</StatusBadge>
                      </td>
                      <td>{j.current_step || '—'}</td>
                      <td style={{ minWidth: 140 }}>
                        <div className="nl-row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                          <div className="nl-progress-track" style={{ flex: 1 }}>
                            <div
                              className="nl-progress-fill"
                              style={{ width: `${pct}%`, background: fillColor }}
                            />
                          </div>
                          <span className="nl-tabular" style={{ fontSize: 12, fontWeight: 600 }}>
                            {pct}%
                          </span>
                        </div>
                      </td>
                      <td>
                        <StatusBadge tone={getHealthTone(j.status)}>
                          {getStatusLabelPt(j.status)}
                        </StatusBadge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const MasterUpdatesPage: React.FC = () => {
  const [jobs, setJobs] = useState<UpdateJobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMasterOptionalList<UpdateJobItem>('/api/v1/master/update-jobs', ['jobs', 'update_jobs', 'items']);
      setJobs(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao consultar atualizações.');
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
        title="Atualizações de Software"
        subtitle="Distribuição direta de APKs com URL temporária assinada e checagem SHA-256 fora da VPS VPN."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && jobs.length === 0 ? <LoadingBlock /> : null}
      {!loading && jobs.length === 0 ? (
        <EmptyState title="Nenhuma atualização pendente ou em andamento" description="Rollouts agendados nos canais Homologação e Produção aparecerão aqui." />
      ) : null}
      {jobs.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Dispositivo</th>
                  <th>Canal</th>
                  <th>Status</th>
                  <th>Erro</th>
                  <th>Atualizado em</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <span className="nl-truncate-mono" title={u.device_id}>
                        {u.device_id}
                      </span>
                    </td>
                    <td>
                      <StatusBadge tone="primary">{formatChannelPt(u.channel)}</StatusBadge>
                    </td>
                    <td>
                      <StatusBadge tone={getHealthTone(u.status)}>
                        {getStatusLabelPt(u.status)}
                      </StatusBadge>
                    </td>
                    <td>
                      {u.error_message ? (
                        <span className="nl-error-text">{u.error_message}</span>
                      ) : (
                        <span className="nl-helper">—</span>
                      )}
                    </td>
                    <td>{formatDateTime(u.updated_at || u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const MasterFinancePage: React.FC = () => {
  const [overview, setOverview] = useState<MasterOverview | null>(null);
  const [resellers, setResellers] = useState<ResellerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, res] = await Promise.all([
        apiClient.getMasterOverview(),
        apiClient.getMasterResellers(),
      ]);
      setOverview(ov);
      setResellers(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar dados financeiros.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totalCreditsOutstanding = resellers.reduce((acc, r) => acc + (r.credit_balance ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Financeiro"
        subtitle="Receita consolidada, precificação unitária por revendedor e carteira de créditos."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !overview ? <LoadingBlock /> : null}

      {overview ? (
        <div className="nl-kpi-grid">
          <KpiCard label="Receita Total" value={formatCurrencyBRL(overview.revenue_cents)} tone="success" />
          <KpiCard label="Licenças Ativas" value={overview.licenses_active} tone="primary" />
          <KpiCard label="Créditos em Carteira" value={totalCreditsOutstanding} hint="Soma dos saldos dos revendedores" />
          <KpiCard label="Revendedores Ativos" value={overview.resellers_active} hint={`de ${overview.resellers_total} totais`} />
        </div>
      ) : null}

      {!loading && resellers.length === 0 ? (
        <EmptyState
          title="Nenhum revendedor cadastrado"
          description="Os valores financeiros e saldos por revendedor aparecerão aqui assim que houver contas cadastradas."
        />
      ) : null}

      {resellers.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Revendedor</th>
                  <th>Status</th>
                  <th>Preço / Crédito</th>
                  <th>Saldo Disponível</th>
                  <th>Valor em Carteira</th>
                </tr>
              </thead>
              <tbody>
                {resellers.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.name}</td>
                    <td>
                      <StatusBadge tone={getHealthTone(r.status)}>
                        {getStatusLabelPt(r.status)}
                      </StatusBadge>
                    </td>
                    <td>{formatCurrencyBRL(r.unit_price_cents)}</td>
                    <td>{r.credit_balance}</td>
                    <td>{formatCurrencyBRL((r.unit_price_cents ?? 0) * (r.credit_balance ?? 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};
