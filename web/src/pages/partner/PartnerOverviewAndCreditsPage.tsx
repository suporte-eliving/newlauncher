import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AppWindow,
  ArrowRight,
  CheckCircle2,
  Coins,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  Tv,
  Upload,
  Users,
} from 'lucide-react';
import { apiClient, ApiClientError, suggestUpgradeItemFromError } from '../../api/client';
import { HelpGuideButton } from '../../components/HelpGuideModal';
import { PartnerSlugCard } from '../../components/PartnerSlugCard';
import { QuickApkUploadModal } from '../../components/QuickApkUploadModal';
import { isRealPix, isRealWhatsapp } from '../../components/TvLauncherPreview16x9';
import { UpgradePixModal } from '../../components/UpgradePixModal';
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
import type {
  ApplicationItem,
  CreditTransaction,
  PartnerOnboardingChecklist,
  PartnerOverview,
  PartnerQuotaSummary,
  PixConfig,
  UpgradeItemCode,
} from '../../types/api';
import { formatDateTime, generateIdempotencyKey } from '../../utils/format';

function formatCreditTxType(type: CreditTransaction['type']): string {
  switch (type) {
    case 'PURCHASE':
      return 'Compra';
    case 'GRANT':
      return 'Bônus';
    case 'CONSUME_LICENSE':
      return 'Licença';
    case 'CONSUME_EXTRA_APP':
      return 'App Extra';
    case 'REFUND':
      return 'Estorno';
    case 'ADJUST':
      return 'Ajuste';
    default:
      return type;
  }
}

export const PartnerOverviewPage: React.FC = () => {
  const [overview, setOverview] = useState<PartnerOverview | null>(null);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [pixConfig, setPixConfig] = useState<PixConfig | null>(null);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [quickUploadOpen, setQuickUploadOpen] = useState(false);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'CHANGE_CREDITS_1' });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, appList, pixCfg, quotaInfo] = await Promise.all([
        apiClient.getPartnerOverview(),
        apiClient.getPartnerApplications().catch(() => []),
        apiClient.getPartnerPixConfig().catch(() => null),
        apiClient.getPartnerQuotas().catch(() => null),
      ]);
      setOverview(data);
      setApps(appList);
      setPixConfig(pixCfg);
      if (quotaInfo) setQuotas(quotaInfo);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar resumo da revenda.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const checklist = useMemo<PartnerOnboardingChecklist>(() => {
    if (overview?.onboarding_checklist) {
      const oc = overview.onboarding_checklist;
      const totalSteps = oc.total_steps || 3;
      const completedCount =
        typeof oc.completed_count === 'number'
          ? oc.completed_count
          : (oc.has_tv_app ? 1 : 0) +
            (oc.has_real_whatsapp_and_pix ? 1 : 0) +
            (oc.has_first_customer ? 1 : 0);
      const allCompleted =
        Boolean(oc.all_completed) ||
        (Boolean(oc.has_tv_app) &&
          Boolean(oc.has_real_whatsapp_and_pix) &&
          Boolean(oc.has_first_customer));
      return {
        has_tv_app: Boolean(oc.has_tv_app),
        has_real_whatsapp_and_pix: Boolean(oc.has_real_whatsapp_and_pix),
        has_first_customer: Boolean(oc.has_first_customer),
        completed_count: completedCount,
        total_steps: totalSteps,
        all_completed: allCompleted,
      };
    }

    const hasTvApp = apps.length > 0;
    const hasRealWaAndPix = Boolean(
      pixConfig &&
        typeof pixConfig === 'object' &&
        !Array.isArray(pixConfig) &&
        isRealPix(pixConfig.pix_key) &&
        isRealWhatsapp(pixConfig.support_whatsapp),
    );
    const hasFirstCustomer = (overview?.customers_total ?? 0) > 0;
    const completedCount =
      (hasTvApp ? 1 : 0) + (hasRealWaAndPix ? 1 : 0) + (hasFirstCustomer ? 1 : 0);

    return {
      has_tv_app: hasTvApp,
      has_real_whatsapp_and_pix: hasRealWaAndPix,
      has_first_customer: hasFirstCustomer,
      completed_count: completedCount,
      total_steps: 3,
      all_completed: hasTvApp && hasRealWaAndPix && hasFirstCustomer,
    };
  }, [overview, apps, pixConfig]);

  const checklistPercent = Math.min(
    100,
    Math.round((checklist.completed_count / Math.max(1, checklist.total_steps)) * 100),
  );
  const showChecklist = Boolean(overview) && !checklist.all_completed;

  const onboardingSteps = [
    {
      key: 'tv-app',
      done: checklist.has_tv_app,
      title: 'Passo 1: Envie seu App de TV (1 clique)',
      description:
        '1. Coloque seu App de TV: suba o arquivo dos seus canais uma única vez. Quando o cliente clicar em TV, baixa sozinho.',
      accent: 'rgba(12, 92, 171, 0.48)',
      badgeBg: 'rgba(12, 92, 171, 0.25)',
      icon: <AppWindow size={18} aria-hidden="true" />,
      actionType: 'modal' as const,
      cta: 'Enviar App de TV Agora',
      doneCta: 'Enviar outro App',
      testId: 'onboarding-step-1-btn',
    },
    {
      key: 'pix-wa',
      done: checklist.has_real_whatsapp_and_pix,
      title: 'Passo 2: Coloque seu WhatsApp e Chave PIX reais',
      description:
        '2. Deixe a TV com a sua cara: salve seu WhatsApp e sua Chave PIX para ativar o QR Code real na TV dos seus clientes.',
      accent: 'rgba(168, 85, 247, 0.45)',
      badgeBg: 'rgba(168, 85, 247, 0.22)',
      icon: <QrCode size={18} aria-hidden="true" />,
      actionType: 'link' as const,
      to: '/partner/pix',
      cta: 'Configurar WhatsApp e PIX',
      doneCta: 'Ver PIX e WhatsApp',
      testId: 'onboarding-step-2-btn',
    },
    {
      key: 'first-customer',
      done: checklist.has_first_customer,
      title:
        'Passo 3: Cadastre seu 1º cliente (por Foto, Voz ou Manual) e envie o link no WhatsApp',
      description:
        '3. Cadastre o cliente e mande o link: gera nossacidade.site/CODIGO na hora para mandar no WhatsApp.',
      accent: 'rgba(16, 185, 129, 0.45)',
      badgeBg: 'rgba(16, 185, 129, 0.22)',
      icon: <Users size={18} aria-hidden="true" />,
      actionType: 'link' as const,
      to: '/partner/customers',
      cta: 'Cadastrar 1º Cliente',
      doneCta: 'Abrir Meus Clientes',
      testId: 'onboarding-step-3-btn',
    },
  ];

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

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          {feedback}
        </div>
      ) : null}

      {showChecklist ? (
        <section
          className="nl-card"
          data-testid="partner-quickstart-card"
          aria-label="Comece em 3 Passos"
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
                Conclua os 3 passos abaixo para deixar sua TV pronta para vender. Este guia desaparece automaticamente quando terminar.
              </p>
            </div>
            <StatusBadge tone="primary">
              <span data-testid="onboarding-checklist-progress">
                {checklist.completed_count} de {checklist.total_steps} concluídos
              </span>
            </StatusBadge>
          </div>

          <div
            className="nl-progress-track"
            role="progressbar"
            aria-label="Progresso de configuração inicial"
            aria-valuemin={0}
            aria-valuemax={checklist.total_steps}
            aria-valuenow={checklist.completed_count}
          >
            <div
              className="nl-progress-fill"
              style={{
                width: `${checklistPercent}%`,
                background: 'linear-gradient(90deg, #0C5CAB, #10b981)',
              }}
            />
          </div>

          <div className="nl-grid-3">
            {onboardingSteps.map((step) => (
              <article
                key={step.key}
                data-testid={`onboarding-step-${step.key}`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: 16,
                  borderRadius: 12,
                  background: step.done ? 'rgba(16, 185, 129, 0.10)' : 'rgba(9, 9, 11, 0.62)',
                  border: step.done
                    ? '1px solid rgba(52, 211, 153, 0.50)'
                    : `1px solid ${step.accent}`,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="nl-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                    <div className="nl-row" style={{ gap: 10, alignItems: 'flex-start' }}>
                      <span
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 8,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: step.done ? 'rgba(16, 185, 129, 0.28)' : step.badgeBg,
                          color: '#f8fafc',
                          flexShrink: 0,
                        }}
                      >
                        {step.done ? <CheckCircle2 size={18} aria-hidden="true" /> : step.icon}
                      </span>
                      <h3 style={{ margin: 0, fontSize: 14.5, lineHeight: 1.35 }}>{step.title}</h3>
                    </div>
                  </div>
                  {step.done ? (
                    <div>
                      <StatusBadge tone="success">
                        <CheckCircle2 size={12} aria-hidden="true" /> Concluído
                      </StatusBadge>
                    </div>
                  ) : null}
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--nl-text-muted)', lineHeight: 1.45 }}>
                    {step.description}
                  </p>
                </div>

                <div>
                  {step.actionType === 'modal' ? (
                    <button
                      type="button"
                      data-testid={step.testId}
                      className={`nl-btn ${step.done ? 'nl-btn-secondary' : 'nl-btn-primary'}`}
                      style={{ width: '100%', minHeight: 44 }}
                      onClick={() => setQuickUploadOpen(true)}
                    >
                      <Upload size={15} aria-hidden="true" />
                      {step.done ? step.doneCta : step.cta}
                    </button>
                  ) : (
                    <Link
                      to={step.to}
                      data-testid={step.testId}
                      className={`nl-btn ${step.done ? 'nl-btn-secondary' : 'nl-btn-primary'}`}
                      style={{ width: '100%', minHeight: 44, textDecoration: 'none' }}
                    >
                      {step.done ? step.doneCta : step.cta}
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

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
                            {plan.plan_price_brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} (pagamento único)
                          </>
                        )}
                      </h2>
                      <p className="nl-page-subtitle">
                        {isTrial
                          ? isExpired
                            ? 'Seu teste grátis de 2 horas terminou. Ative o Plano Revendedor (R$ 100 pagamento único · até 100 clientes).'
                            : `${plan.plan_name} — ${plan.remaining_slots} vagas disponíveis agora. Quando quiser expandir para 100 clientes (R$ 100 pagamento único), clique para liberar.`
                          : `${plan.plan_name} — ${plan.remaining_slots} vagas disponíveis sem mensalidade e sem precisar comprar créditos avulsos.`}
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
                    ? 'Expirado • Ative R$ 100 pagamento único'
                    : `R$ 0 • ${overview.plan_summary.remaining_slots} vagas livres`
                }
                tone={overview.plan_summary.trial_expired ? 'danger' : 'warning'}
              />
            ) : overview.plan_summary?.billing_mode === 'FIXED_PLAN' ? (
              <KpiCard
                label="Vagas do Plano Fixo"
                value={`${overview.plan_summary.active_clients_count}/${overview.plan_summary.max_clients}`}
                hint={`R$ ${overview.plan_summary.plan_price_brl.toFixed(0)} único • ${overview.plan_summary.remaining_slots} livres`}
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
              label="VPN Própria Ativa"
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

      <QuickApkUploadModal
        open={quickUploadOpen}
        scope="partner"
        onClose={() => setQuickUploadOpen(false)}
        onSuccess={(msg) => {
          setFeedback(msg);
          void load();
        }}
        onUpgradeRequired={(err) => {
          setUpgradeModal({
            open: true,
            reason: err.message,
            defaultItemCode: suggestUpgradeItemFromError(err),
          });
        }}
      />

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature="Envio de App de TV"
        blockedReason={upgradeModal.reason}
        defaultItemCode={upgradeModal.defaultItemCode}
        onOrderPaid={(nextQuotas) => {
          if (nextQuotas) setQuotas(nextQuotas);
          void load();
        }}
      />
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
        notes: notes.trim() || 'Recarga solicitada pelo painel da revenda',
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
              description="Compras, bônus recebidos e usos em licenças aparecerão neste extrato."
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
                      <td><StatusBadge tone="primary">{formatCreditTxType(tx.type)}</StatusBadge></td>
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
