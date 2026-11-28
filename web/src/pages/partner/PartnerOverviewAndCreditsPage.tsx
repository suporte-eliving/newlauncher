import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins, Palette, Plus, QrCode, RefreshCw, Tv, Users } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { PartnerSlugCard } from '../../components/PartnerSlugCard';
import {
  BandwidthSavingsPanel,
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  ProtectedAppsRuleBanner,
  StatusBadge,
} from '../../components/ui';
import type { CreditTransaction, PartnerOverview } from '../../types/api';
import { formatDateTime, generateIdempotencyKey } from '../../utils/format';

export const PartnerOverviewPage: React.FC = () => {
  const [overview, setOverview] = useState<PartnerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getPartnerOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar visão geral do revendedor.');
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
        title={`Visão Geral${overview?.brand_name ? ` — ${overview.brand_name}` : ''}`}
        subtitle="Indicadores 100% isolados no seu tenant, ocupação do seu plano e saúde dos aparelhos."
        actions={
          <>
            <Link to="/partner/customers" className="nl-btn nl-btn-secondary">
              <Users size={15} aria-hidden="true" /> Clientes
            </Link>
            <Link to="/partner/pix" className="nl-btn nl-btn-secondary">
              <QrCode size={15} aria-hidden="true" /> PIX & Pagamentos
            </Link>
            <Link to="/partner/whitelabel" className="nl-btn nl-btn-secondary">
              <Palette size={15} aria-hidden="true" /> Editor White Label 16:9
            </Link>
            <Link to="/partner/devices" className="nl-btn nl-btn-primary">
              <Tv size={15} aria-hidden="true" /> Galeria de Aparelhos
            </Link>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      <ProtectedAppsRuleBanner />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !overview ? <LoadingBlock /> : null}

      {overview ? (
        <>
          <PartnerSlugCard initialSlug={overview.tenant_slug} brandName={overview.brand_name} />

          {overview.plan_summary &&
          (overview.plan_summary.billing_mode === 'FIXED_PLAN' ||
            overview.plan_summary.billing_mode === 'TRIAL' ||
            overview.plan_summary.is_trial) ? (
            (() => {
              const plan = overview.plan_summary;
              const isTrial = Boolean(plan.is_trial || plan.billing_mode === 'TRIAL');
              const isExpired = Boolean(plan.trial_expired || plan.plan_expired);
              const pct = Math.min(
                100,
                Math.round((plan.active_clients_count / Math.max(1, plan.max_clients)) * 100),
              );
              return (
                <section
                  className="nl-card"
                  aria-label={isTrial ? 'Resumo do Teste Grátis 2h' : 'Resumo do Plano Fixo'}
                >
                  <div className="nl-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 16 }}>
                        {isTrial ? (
                          <>
                            Teste Grátis 2h • {plan.active_clients_count} / {plan.max_clients} clientes
                          </>
                        ) : (
                          <>
                            Seu Plano: {plan.active_clients_count} / {plan.max_clients} clientes ativos · R${' '}
                            {plan.plan_price_brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês
                          </>
                        )}
                      </h2>
                      <p className="nl-page-subtitle">
                        {isTrial
                          ? isExpired
                            ? 'Seu teste grátis de 2 horas terminou. Fale com o administrador para ativar o Plano Fixo (R$ 100/mês · até 100 clientes).'
                            : `${plan.plan_name} — ${plan.remaining_slots} vagas disponíveis agora. Quando quiser expandir para 100 clientes (R$ 100/mês), fale com o administrador.`
                          : `${plan.plan_name} — ${plan.remaining_slots} vagas disponíveis sem precisar comprar créditos avulsos.`}
                      </p>
                    </div>
                    {isTrial ? (
                      <StatusBadge tone={isExpired ? 'danger' : 'warning'}>
                        {isExpired ? 'Teste Expirado' : 'Teste Grátis 2h'}
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="success">Plano Fixo Ativo</StatusBadge>
                    )}
                  </div>
                  <div
                    className="nl-progress-track"
                    aria-label={isTrial ? 'Ocupação do teste grátis 2h' : 'Ocupação do plano fixo'}
                  >
                    <div
                      className="nl-progress-fill"
                      style={{
                        width: `${pct}%`,
                        background:
                          isExpired || plan.active_clients_count >= plan.max_clients
                            ? 'var(--nl-danger)'
                            : isTrial || plan.active_clients_count >= plan.max_clients * 0.85
                              ? 'var(--nl-warning)'
                              : 'var(--nl-success)',
                      }}
                    />
                  </div>
                </section>
              );
            })()
          ) : null}

          <div className="nl-kpi-grid">
            {overview.plan_summary?.billing_mode === 'TRIAL' || overview.plan_summary?.is_trial ? (
              <KpiCard
                label="Teste Grátis 2h"
                value={`${overview.plan_summary.active_clients_count}/${overview.plan_summary.max_clients}`}
                hint={
                  overview.plan_summary.trial_expired
                    ? 'Expirado • Ative Plano Fixo R$ 100/mês'
                    : `R$ 0 • ${overview.plan_summary.remaining_slots} vagas livres`
                }
                tone={overview.plan_summary.trial_expired ? 'danger' : 'warning'}
              />
            ) : overview.plan_summary?.billing_mode === 'FIXED_PLAN' ? (
              <KpiCard
                label="Vagas do Plano Fixo"
                value={`${overview.plan_summary.active_clients_count}/${overview.plan_summary.max_clients}`}
                hint={`R$ ${overview.plan_summary.plan_price_brl.toFixed(0)}/mês • ${overview.plan_summary.remaining_slots} livres`}
                tone="success"
              />
            ) : (
              <KpiCard
                label="Saldo de Créditos"
                value={overview.credit_balance}
                hint="Disponível para licenças e apps extras"
                tone={overview.credit_balance <= 2 ? 'warning' : 'success'}
              />
            )}
            <KpiCard label="Clientes" value={overview.customers_total} />
            <KpiCard label="Total de Aparelhos" value={overview.devices_total} tone="primary" />
            <KpiCard label="Online" value={overview.devices_online} tone="success" />
            <KpiCard label="Reproduzindo Vídeo" value={overview.devices_playing} tone="primary" />
            <KpiCard label="Offline" value={overview.devices_offline} />
            <KpiCard label="Pendentes" value={overview.devices_pending} tone="warning" />
            <KpiCard label="Bloqueados" value={overview.devices_blocked} tone="danger" />
            <KpiCard
              label="Internet Direta"
              value={overview.direct_connections_count}
              hint="Prioridade máxima"
              tone="success"
            />
            <KpiCard
              label="VPN Seletiva Ativa"
              value={overview.vpn_active_count}
              hint="Sob demanda para app de TV"
              tone="primary"
            />
            <KpiCard
              label="Licenças Ativas"
              value={overview.licenses_active}
              hint={`${overview.licenses_suspended} suspensas`}
              tone="success"
            />
            <KpiCard
              label="Alertas Abertos"
              value={overview.alerts_open}
              tone={overview.alerts_open > 0 ? 'warning' : 'default'}
            />
          </div>

          <BandwidthSavingsPanel
            measuredBytes={overview.measured_vpn_bytes}
            estimatedSavedBytes={overview.estimated_saved_bytes}
            directCount={overview.direct_connections_count}
            vpnCount={overview.vpn_active_count}
          />
        </>
      ) : null}
    </>
  );
};

export const PartnerCreditsPage: React.FC = () => {
  const [overview, setOverview] = useState<PartnerOverview | null>(null);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [amount, setAmount] = useState('10');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('purchase'));
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, txs] = await Promise.all([
        apiClient.getPartnerOverview(),
        apiClient.getPartnerCreditTransactions(),
      ]);
      setOverview(ov);
      setTransactions(txs);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar créditos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePurchase = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const tx = await apiClient.purchasePartnerCredits({
        amount: Number(amount),
        idempotency_key: idempotencyKey.trim(),
        notes: notes.trim() || 'Recarga solicitada pelo painel Partner',
      });
      setFeedback(`Recarga concluída! Novo saldo: ${tx.balance_after} créditos.`);
      setIdempotencyKey(generateIdempotencyKey('purchase'));
      setNotes('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro na compra de créditos.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Créditos & Extrato Financeiro"
        subtitle="Operações atômicas com idempotency_key garantindo que nenhuma cobrança ou recarga seja duplicada."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !overview ? <LoadingBlock /> : null}

      <div className="nl-grid-2">
        <section className="nl-card">
          <KpiCard
            label="Saldo Disponível Atual"
            value={`${overview?.credit_balance ?? 0} créditos`}
            hint="1 licença base = aparelho + 1 app de TV principal. Apps comuns não consomem licença."
            tone="success"
          />
          <form onSubmit={handlePurchase} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Comprar / Adicionar Créditos</h2>
            <div className="nl-field">
              <label htmlFor="p-cr-amount" className="nl-label">Quantidade de créditos</label>
              <input id="p-cr-amount" type="number" min={1} required className="nl-input" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="p-cr-idem" className="nl-label">Chave de Idempotência</label>
              <input id="p-cr-idem" required className="nl-input nl-mono" value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="p-cr-notes" className="nl-label">Referência / Observação</label>
              <input id="p-cr-notes" className="nl-input" placeholder="Ex.: Pacote 10 créditos" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={submitting}>
              <Plus size={15} aria-hidden="true" /> {submitting ? 'Processando...' : 'Registrar Compra de Créditos'}
            </button>
          </form>
        </section>

        <section className="nl-card">
          <div className="nl-between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Extrato de Movimentações</h2>
            <StatusBadge tone="neutral">
              <Coins size={12} aria-hidden="true" /> {transactions.length} registros
            </StatusBadge>
          </div>
          {transactions.length === 0 ? (
            <EmptyState
              title="Sem movimentações de crédito"
              description="Compras, concessões do Master e consumos de licenças aparecerão neste extrato auditável."
            />
          ) : (
            <div className="nl-table-wrap">
              <table className="nl-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Tipo</th>
                    <th>Valor</th>
                    <th>Saldo Final</th>
                    <th>Obs</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td>{formatDateTime(tx.created_at)}</td>
                      <td><StatusBadge tone="primary">{tx.type}</StatusBadge></td>
                      <td style={{ color: tx.amount >= 0 ? 'var(--nl-success)' : 'var(--nl-warning)', fontWeight: 700 }}>
                        {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                      </td>
                      <td>{tx.balance_after}</td>
                      <td className="nl-helper">{tx.notes || '—'}</td>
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
