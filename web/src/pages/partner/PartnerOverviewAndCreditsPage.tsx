import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AppWindow,
  ArrowRight,
  Coins,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  Tv,
  Users,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { HelpGuideButton } from '../../components/HelpGuideModal';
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

const QUICKSTART_STEPS = [
  {
    number: '1',
    title: '1. Coloque seu App de TV',
    description: 'Suba o APK dos seus canais. Quando o cliente clicar em TV, baixa sozinho.',
    to: '/partner/apps',
    cta: 'Enviar meu App',
    accent: 'rgba(12, 92, 171, 0.45)',
    badgeBg: 'rgba(12, 92, 171, 0.25)',
    icon: <AppWindow size={18} aria-hidden="true" />,
  },
  {
    number: '2',
    title: '2. Deixe a TV com a sua cara',
    description: 'Coloque sua logo, cor e ative o Limpar TV automático.',
    to: '/partner/whitelabel',
    cta: 'Personalizar TV',
    accent: 'rgba(168, 85, 247, 0.45)',
    badgeBg: 'rgba(168, 85, 247, 0.22)',
    icon: <Palette size={18} aria-hidden="true" />,
  },
  {
    number: '3',
    title: '3. Cadastre o cliente e mande o link',
    description: 'Gera nossacidade.site/CODIGO na hora para mandar no WhatsApp.',
    to: '/partner/customers',
    cta: 'Adicionar Cliente',
    accent: 'rgba(16, 185, 129, 0.45)',
    badgeBg: 'rgba(16, 185, 129, 0.22)',
    icon: <Users size={18} aria-hidden="true" />,
  },
];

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
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar resumo da revenda.');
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
        title={`Início${overview?.brand_name ? ` — ${overview.brand_name}` : ''}`}
        subtitle="Acompanhe seus clientes, suas TVs e siga os 3 passos simples abaixo para começar."
        actions={
          <>
            <HelpGuideButton
              buttonLabel="Ver Tutorial com Imagens"
              title="Como colocar sua TV no ar em 3 passos"
              subtitle="Sem computador e sem complicação: configure uma vez e entregue para todos os clientes."
              imageSrc="/guides/guide-step3-tvbox-install.jpg"
              imageAlt="Passo a passo visual para instalar e ativar o NewLauncher na TV Box"
              testId="overview-help-guide-btn"
              steps={[
                {
                  title: 'Envie o APK do seu App de TV',
                  description:
                    'Abra Meu App de TV (APK) e suba o arquivo dos seus canais. Depois disso, quando o cliente clicar em TV, o app baixa e instala sozinho.',
                },
                {
                  title: 'Deixe a TV com a sua marca',
                  description:
                    'Em Visual da Minha TV, coloque sua logo, sua cor e ative o Limpar TV automático para deixar a TV Box sempre rápida.',
                },
                {
                  title: 'Cadastre o cliente e envie o link no WhatsApp',
                  description:
                    'Em Meus Clientes, adicione o cliente e receba na hora o link curto nossacidade.site/CODIGO pronto para mandar no WhatsApp.',
                },
              ]}
              tip="Você também pode clicar em Tutorial Interativo no topo do painel sempre que quiser rever cada passo."
            />
            <Link to="/partner/customers" className="nl-btn nl-btn-secondary">
              <Users size={15} aria-hidden="true" /> Meus Clientes
            </Link>
            <Link to="/partner/pix" className="nl-btn nl-btn-secondary">
              <QrCode size={15} aria-hidden="true" /> PIX & Pagamentos
            </Link>
            <Link to="/partner/whitelabel" className="nl-btn nl-btn-secondary">
              <Palette size={15} aria-hidden="true" /> Visual da Minha TV
            </Link>
            <Link to="/partner/devices" className="nl-btn nl-btn-primary">
              <Tv size={15} aria-hidden="true" /> TVs Conectadas
            </Link>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      <section
        className="nl-card"
        data-testid="partner-quickstart-card"
        aria-label="Comece em 3 Passos Simples"
        style={{
          borderColor: 'rgba(56, 189, 248, 0.35)',
          background:
            'linear-gradient(135deg, rgba(12, 92, 171, 0.14), rgba(16, 185, 129, 0.08))',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>Comece em 3 Passos Simples</h2>
            <p className="nl-page-subtitle" style={{ marginTop: 3 }}>
              Siga a ordem abaixo para configurar sua revenda e entregar sua TV em poucos minutos.
            </p>
          </div>
          <StatusBadge tone="success">Guia Rápido</StatusBadge>
        </div>

        <div className="nl-grid-3">
          {QUICKSTART_STEPS.map((step) => (
            <article
              key={step.number}
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
                padding: 16,
                borderRadius: 12,
                background: 'rgba(9, 9, 11, 0.62)',
                border: `1px solid ${step.accent}`,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="nl-row" style={{ gap: 10 }}>
                  <span
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: step.badgeBg,
                      color: '#f8fafc',
                      flexShrink: 0,
                    }}
                  >
                    {step.icon}
                  </span>
                  <h3 style={{ margin: 0, fontSize: 15, lineHeight: 1.3 }}>{step.title}</h3>
                </div>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--nl-text-muted)', lineHeight: 1.45 }}>
                  {step.description}
                </p>
              </div>
              <div>
                <Link to={step.to} className="nl-btn nl-btn-sm nl-btn-primary" style={{ width: '100%' }}>
                  {step.cta} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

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
        title="Meus Créditos & Extrato"
        subtitle="Consulte seu saldo disponível, faça recargas com proteção contra cobrança duplicada e acompanhe seu histórico."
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
              <label htmlFor="p-cr-idem" className="nl-label">Código de segurança da recarga (automático)</label>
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
