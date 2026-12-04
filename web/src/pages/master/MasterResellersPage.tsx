import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Coins, Lock, Plus, RefreshCw, Sparkles, Unlock, UserPlus, Zap } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { formatCountdownHms } from '../../components/TrialCountdownBanner';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  getHealthTone,
} from '../../components/ui';
import type { BillingMode, MasterQuotaActionPayload, ResellerItem } from '../../types/api';
import { formatCurrencyBRL, generateIdempotencyKey } from '../../utils/format';

function computeDaysLeft(iso?: string | null): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(ms) || ms <= 0) return 0;
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

function getResellerQuotaSummaryView(r: ResellerItem) {
  if (r.quota_summary) {
    const q = r.quota_summary;
    return {
      changeCredits: q.change_credits,
      freeImgRemaining: q.free_image_remaining,
      freeImgTotal: q.free_image_quota_total,
      freeAppRemaining: q.free_app_remaining,
      freeAppTotal: q.free_app_quota_total,
      aiAllowed: q.ai.allowed,
      aiLabel: q.ai.badge_text,
      aiDays: q.ai.days_remaining,
      aiStatus: q.ai.status,
    };
  }

  const isTrial = r.billing_mode === 'TRIAL' || Boolean(r.is_trial);
  const imgTotal = r.free_image_quota_total ?? (isTrial ? 0 : 1);
  const imgUsed = r.free_image_quota_used ?? 0;
  const appTotal = r.free_app_quota_total ?? (isTrial ? 0 : 1);
  const appUsed = r.free_app_quota_used ?? 0;
  const paidDays = computeDaysLeft(r.ai_paid_until);
  const freeDays = computeDaysLeft(r.ai_free_until);
  const days = Math.max(paidDays, freeDays);

  const aiLabel = isTrial
    ? `Degustação IA: ${r.ai_demo_used ?? 0}/3`
    : paidDays > 0
      ? `IA Paga: ${paidDays}d`
      : freeDays > 0
        ? `IA Grátis: ${freeDays}d`
        : 'IA bloqueada';

  return {
    changeCredits: r.change_credits ?? 0,
    freeImgRemaining: Math.max(0, imgTotal - imgUsed),
    freeImgTotal: imgTotal,
    freeAppRemaining: Math.max(0, appTotal - appUsed),
    freeAppTotal: appTotal,
    aiAllowed: isTrial ? (r.ai_demo_used ?? 0) < 3 : days > 0,
    aiLabel,
    aiDays: days,
    aiStatus: isTrial ? 'TRIAL_DEMO' : paidDays > 0 ? 'PAID_ACTIVE' : freeDays > 0 ? 'FREE_TRIAL_7D' : 'EXPIRED_LOCKED',
  };
}

export const MasterResellersPage: React.FC = () => {
  const [resellers, setResellers] = useState<ResellerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);

  // Novo Revendedor já pré-selecionado em Teste Grátis 2h (5 clientes · R$ 0), com troca em 1 clique para Plano Fixo R$ 100 único!
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [brandName, setBrandName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [billingMode, setBillingMode] = useState<BillingMode>('TRIAL');
  const [planName, setPlanName] = useState('Teste Grátis 2h (até 5 clientes)');
  const [planPriceBrl, setPlanPriceBrl] = useState('0.00');
  const [maxClients, setMaxClients] = useState('5');
  const [unitPriceBRL, setUnitPriceBRL] = useState('15.00');
  const [initialCredits, setInitialCredits] = useState('0');
  const [submitting, setSubmitting] = useState(false);

  const selectCreatePreset = (nextMode: BillingMode) => {
    setBillingMode(nextMode);
    if (nextMode === 'TRIAL') {
      setPlanName('Teste Grátis 2h (até 5 clientes)');
      setPlanPriceBrl('0.00');
      setMaxClients('5');
    } else if (nextMode === 'FIXED_PLAN') {
      setPlanName('Plano Fixo 100 Clientes');
      setPlanPriceBrl('100.00');
      setMaxClients('100');
    } else {
      setPlanName('Créditos Avulsos');
    }
  };

  const [grantTarget, setGrantTarget] = useState<ResellerItem | null>(null);
  const [grantAmount, setGrantAmount] = useState('10');
  const [grantNotes, setGrantNotes] = useState('');
  const [grantKey, setGrantKey] = useState(() => generateIdempotencyKey('grant'));

  const [priceTarget, setPriceTarget] = useState<ResellerItem | null>(null);
  const [editBillingMode, setEditBillingMode] = useState<BillingMode>('FIXED_PLAN');
  const [editPlanName, setEditPlanName] = useState('Plano Fixo 100 Clientes');
  const [editPlanPriceBrl, setEditPlanPriceBrl] = useState('100.00');
  const [editMaxClients, setEditMaxClients] = useState('100');
  const [editPriceBRL, setEditPriceBRL] = useState('15.00');
  const [editJustification, setEditJustification] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterResellers();
      setResellers(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar revendedores.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const parsedPrice = Number(planPriceBrl.replace(',', '.'));
      const parsedMax = Number(maxClients);
      await apiClient.createMasterReseller({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        brand_name: brandName.trim() || name.trim(),
        owner_email: ownerEmail.trim(),
        owner_password: ownerPassword,
        billing_mode: billingMode,
        plan_name:
          planName.trim() ||
          (billingMode === 'TRIAL' ? 'Teste Grátis 2h (até 5 clientes)' : 'Plano Fixo 100 Clientes'),
        plan_price_brl: Number.isFinite(parsedPrice) ? parsedPrice : billingMode === 'TRIAL' ? 0 : 100,
        max_clients: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : billingMode === 'TRIAL' ? 5 : 100,
        unit_price_cents: Math.round(Number(unitPriceBRL.replace(',', '.')) * 100) || 0,
        initial_credits: Number(initialCredits) || 0,
        justification: 'Cadastro inicial via painel NewLauncher Master',
      });
      setCreateOpen(false);
      setName('');
      setSlug('');
      setBrandName('');
      setOwnerEmail('');
      setOwnerPassword('');
      selectCreatePreset('TRIAL');
      setFeedback(
        billingMode === 'TRIAL'
          ? 'Revendedor criado em modo Teste Grátis 2h (até 5 clientes · R$ 0) com isolamento multi-tenant.'
          : 'Revendedor criado com Plano Fixo configurado e isolamento multi-tenant dedicado.',
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao criar revendedor.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuotaAction = async (
    reseller: ResellerItem,
    actionKey: string,
    payload: MasterQuotaActionPayload,
    successMsg: string,
  ) => {
    setQuickBusyId(`${actionKey}-${reseller.id}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.executeMasterResellerQuotaAction(reseller.id, payload);
      setFeedback(res.message || successMsg);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao executar ação rápida de cota do revendedor.',
      );
    } finally {
      setQuickBusyId(null);
    }
  };

  const handleExtendTrial = async (reseller: ResellerItem) => {
    setQuickBusyId(`extend-${reseller.id}`);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.updateMasterReseller(reseller.id, {
        extend_trial_hours: 2,
        justification: 'Prorrogação +2h de Teste Grátis via Master',
      });
      setFeedback(`Teste grátis de "${reseller.name}" prorrogado por +2 horas!`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao prorrogar teste grátis.');
    } finally {
      setQuickBusyId(null);
    }
  };

  const handleToggleStatus = async (reseller: ResellerItem) => {
    const nextStatus = reseller.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setQuickBusyId(`status-${reseller.id}`);
    setError(null);
    try {
      await apiClient.updateMasterReseller(reseller.id, {
        status: nextStatus,
        justification:
          nextStatus === 'SUSPENDED'
            ? 'Bloqueio administrativo via Master'
            : 'Reativação administrativa via Master',
      });
      setFeedback(
        `Revendedor "${reseller.name}" atualizado para ${nextStatus === 'ACTIVE' ? 'ATIVO' : 'BLOQUEADO'}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao atualizar status.');
    } finally {
      setQuickBusyId(null);
    }
  };

  const handleGrantCredits = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!grantTarget) return;
    const parsedAmount = Math.trunc(Number(grantAmount));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      setError('Informe uma quantidade inteira de créditos maior ou igual a 1.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.grantMasterCredits({
        tenant_id: grantTarget.tenant_id || grantTarget.id,
        amount: parsedAmount,
        idempotency_key: grantKey,
        notes: grantNotes.trim() || 'Distribuição de créditos Master',
        justification: grantNotes.trim() || 'Concessão auditada pelo Super Admin',
      });
      setGrantTarget(null);
      setGrantNotes('');
      setGrantKey(generateIdempotencyKey('grant'));
      setFeedback(`Créditos distribuídos com idempotência (${grantKey}).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao conceder créditos.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdatePrice = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!priceTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      const parsedPlanPrice = Number(editPlanPriceBrl.replace(',', '.'));
      const parsedMaxClients = Number(editMaxClients);
      await apiClient.updateMasterReseller(priceTarget.id, {
        billing_mode: editBillingMode,
        plan_name:
          editPlanName.trim() ||
          (editBillingMode === 'TRIAL' ? 'Teste Grátis 2h (até 5 clientes)' : 'Plano Fixo 100 Clientes'),
        plan_price_brl: Number.isFinite(parsedPlanPrice)
          ? Math.max(0, parsedPlanPrice)
          : editBillingMode === 'TRIAL'
            ? 0
            : 100,
        max_clients:
          Number.isFinite(parsedMaxClients) && parsedMaxClients >= 1
            ? Math.floor(parsedMaxClients)
            : editBillingMode === 'TRIAL'
              ? 5
              : 100,
        unit_price_cents: Math.round(Number(editPriceBRL.replace(',', '.')) * 100) || 0,
        justification: editJustification.trim() || 'Atualização comercial de plano e preço',
      });
      setPriceTarget(null);
      setEditJustification('');
      setFeedback('Plano comercial atualizado e registrado na auditoria.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao atualizar plano.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Revendedores (Tenants)"
        subtitle="Gestão de contas parceiras, preços unitários, bloqueio e distribuição atômica de créditos."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Novo Revendedor
            </button>
          </>
        }
      />

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          {feedback}
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && resellers.length === 0 ? <LoadingBlock /> : null}

      {!loading && resellers.length === 0 ? (
        <EmptyState
          title="Nenhum revendedor cadastrado"
          description="Crie o primeiro tenant revendedor para liberar licenciamento, painel white-label e créditos isolados."
          action={
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Cadastrar Revendedor
            </button>
          }
        />
      ) : null}

      {resellers.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Revendedor / Marca</th>
                  <th>Slug / Tenant ID</th>
                  <th>Status</th>
                  <th>Plano / Modelo</th>
                  <th>Cotas & IA GPT-6 Luna</th>
                  <th>Ações Rápidas (1-Clique)</th>
                </tr>
              </thead>
              <tbody>
                {resellers.map((r) => {
                  const qv = getResellerQuotaSummaryView(r);
                  const isTrialRow = r.billing_mode === 'TRIAL' || Boolean(r.is_trial);
                  return (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.name}</div>
                      <div className="nl-helper">{r.brand_name || r.owner_email || '—'}</div>
                    </td>
                    <td>
                      <div className="nl-mono">{r.slug}</div>
                      <div className="nl-helper nl-mono">{r.tenant_id || r.id}</div>
                    </td>
                    <td>
                      <StatusBadge tone={getHealthTone(r.status)}>{r.status}</StatusBadge>
                    </td>
                    <td>
                      {isTrialRow ? (
                        <div>
                          {r.trial_expired || (typeof r.remaining_seconds === 'number' && r.remaining_seconds <= 0) ? (
                            <StatusBadge tone="danger">Teste Expirado</StatusBadge>
                          ) : (
                            <StatusBadge tone="warning">
                              <Clock size={11} aria-hidden="true" /> Teste Grátis 2h
                              {typeof r.remaining_seconds === 'number'
                                ? ` • ${formatCountdownHms(r.remaining_seconds)}`
                                : ''}
                            </StatusBadge>
                          )}
                          <div className="nl-helper" style={{ marginTop: 4 }}>
                            {r.plan_name || 'Teste Grátis 2h (até 5 clientes)'} • R$ 0
                          </div>
                        </div>
                      ) : r.billing_mode !== 'CREDITS' ? (
                        <div>
                          <StatusBadge tone="primary">
                            Plano Fixo • R$ {Number(r.plan_price_brl ?? 100).toFixed(2).replace('.', ',')} (único)
                          </StatusBadge>
                          <div className="nl-helper" style={{ marginTop: 4 }}>
                            {r.plan_name || 'Plano Fixo 100 Clientes'} • Até {r.max_clients ?? 100} clientes
                          </div>
                        </div>
                      ) : (
                        <div>
                          <StatusBadge tone="neutral">Créditos avulsos</StatusBadge>
                          <div className="nl-helper" style={{ marginTop: 4 }}>
                            {formatCurrencyBRL(r.unit_price_cents)}/crédito
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div>
                          <strong>{r.customers_count ?? 0}</strong> / {r.max_clients ?? (isTrialRow ? 5 : 100)} clientes
                        </div>
                        <div className="nl-helper">
                          Imagem grátis: <strong>{qv.freeImgRemaining}/{qv.freeImgTotal}</strong> · App grátis:{' '}
                          <strong>{qv.freeAppRemaining}/{qv.freeAppTotal}</strong>
                        </div>
                        <div className="nl-helper">
                          Créditos de alteração: <strong>{qv.changeCredits}</strong> · Saldo legado: {r.credit_balance}
                        </div>
                        <div>
                          <StatusBadge
                            tone={
                              !qv.aiAllowed
                                ? 'danger'
                                : isTrialRow
                                  ? 'warning'
                                  : 'success'
                            }
                          >
                            <Sparkles size={11} aria-hidden="true" /> {qv.aiLabel}
                          </StatusBadge>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="nl-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-success"
                          disabled={quickBusyId === `act100-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'act100',
                              {
                                action: 'ACTIVATE_PLAN_100',
                                justification: 'Ativação 1-clique Plano R$ 100 (+7d IA) via Master',
                              },
                              `Plano R$ 100 (+7d IA e 1ª Montagem Grátis) ativado para "${r.name}"!`,
                            )
                          }
                        >
                          <Zap size={13} aria-hidden="true" />
                          {quickBusyId === `act100-${r.id}`
                            ? 'Ativando...'
                            : 'Ativar Plano R$ 100 (+7d IA)'}
                        </button>

                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          disabled={quickBusyId === `cr1-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'cr1',
                              {
                                action: 'GRANT_CREDITS',
                                credits_amount: 1,
                                justification: 'Cortesia +1 crédito de alteração via Master',
                              },
                              `+1 crédito de alteração concedido para "${r.name}"!`,
                            )
                          }
                        >
                          <Coins size={13} aria-hidden="true" /> Dar +1 Crédito Cortesia
                        </button>

                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          disabled={quickBusyId === `cr3-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'cr3',
                              {
                                action: 'GRANT_CREDITS',
                                credits_amount: 3,
                                justification: 'Pacote +3 créditos de alteração via Master',
                              },
                              `+3 créditos de alteração concedidos para "${r.name}"!`,
                            )
                          }
                        >
                          +3 Créditos
                        </button>

                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          disabled={quickBusyId === `cr6-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'cr6',
                              {
                                action: 'GRANT_CREDITS',
                                credits_amount: 6,
                                justification: 'Pacote +6 créditos de alteração via Master',
                              },
                              `+6 créditos de alteração concedidos para "${r.name}"!`,
                            )
                          }
                        >
                          +6 Créditos
                        </button>

                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-ai"
                          disabled={quickBusyId === `ai30-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'ai30',
                              {
                                action: 'GRANT_AI_30_DAYS',
                                ai_days: 30,
                                justification: 'Liberação IA GPT-6 Luna +30 dias via Master',
                              },
                              `IA GPT-6 Luna liberada por +30 dias para "${r.name}"!`,
                            )
                          }
                        >
                          <Sparkles size={13} aria-hidden="true" /> Liberar IA +30 dias
                        </button>

                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-primary"
                          disabled={quickBusyId === `cli100-${r.id}`}
                          onClick={() =>
                            void handleQuotaAction(
                              r,
                              'cli100',
                              {
                                action: 'ADD_100_CLIENTS',
                                extra_clients: 100,
                                justification: 'Expansão +100 clientes na carteira via Master',
                              },
                              `+100 vagas de clientes liberadas para "${r.name}"!`,
                            )
                          }
                        >
                          <UserPlus size={13} aria-hidden="true" /> +100 Clientes
                        </button>

                        {isTrialRow ? (
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-warning"
                            disabled={quickBusyId === `extend-${r.id}`}
                            onClick={() => void handleExtendTrial(r)}
                          >
                            <Clock size={13} aria-hidden="true" />
                            {quickBusyId === `extend-${r.id}` ? 'Prorrogando...' : '+2h Teste'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          onClick={() => {
                            setGrantTarget(r);
                            setGrantKey(generateIdempotencyKey('grant'));
                          }}
                        >
                          <Coins size={14} aria-hidden="true" /> Saldo Legado
                        </button>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          onClick={() => {
                            setPriceTarget(r);
                            setEditBillingMode(
                              r.billing_mode === 'TRIAL'
                                ? 'TRIAL'
                                : r.billing_mode === 'CREDITS'
                                  ? 'CREDITS'
                                  : 'FIXED_PLAN',
                            );
                            setEditPlanName(
                              r.plan_name ||
                                (r.billing_mode === 'TRIAL'
                                  ? 'Teste Grátis 2h (até 5 clientes)'
                                  : 'Plano Fixo 100 Clientes'),
                            );
                            setEditPlanPriceBrl(
                              Number(r.plan_price_brl ?? (r.billing_mode === 'TRIAL' ? 0 : 100)).toFixed(2),
                            );
                            setEditMaxClients(
                              String(r.max_clients ?? (r.billing_mode === 'TRIAL' ? 5 : 100)),
                            );
                            setEditPriceBRL(((r.unit_price_cents ?? 0) / 100).toFixed(2));
                          }}
                        >
                          Plano / Preço
                        </button>
                        <button
                          type="button"
                          className={`nl-btn nl-btn-sm ${r.status === 'SUSPENDED' ? 'nl-btn-primary' : 'nl-btn-danger'}`}
                          disabled={quickBusyId === `status-${r.id}`}
                          onClick={() => void handleToggleStatus(r)}
                        >
                          {r.status === 'SUSPENDED' ? (
                            <>
                              <Unlock size={14} aria-hidden="true" /> Desbloquear
                            </>
                          ) : (
                            <>
                              <Lock size={14} aria-hidden="true" /> Bloquear
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <Modal
        open={createOpen}
        title="Cadastrar Novo Revendedor"
        subtitle="Comece em Teste Grátis (2h · até 5 clientes · R$ 0) ou alterne em 1 clique para o Plano Fixo (pagamento único)."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-grid-2" style={{ gap: 8 }}>
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${billingMode === 'TRIAL' ? 'nl-btn-warning' : 'nl-btn-secondary'}`}
              onClick={() => selectCreatePreset('TRIAL')}
            >
              <Sparkles size={14} aria-hidden="true" /> Teste Grátis 2h (5 clientes)
            </button>
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${billingMode === 'FIXED_PLAN' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
              onClick={() => selectCreatePreset('FIXED_PLAN')}
            >
              <Zap size={14} aria-hidden="true" /> Plano Fixo (100 clientes · R$ 100 único)
            </button>
          </div>
          <div className="nl-banner nl-banner-info">
            {billingMode === 'TRIAL' ? (
              <>
                Modo selecionado: <strong>Teste Grátis (2 horas · até 5 clientes · R$ 0)</strong>. Depois basta clicar em <strong>Ativar R$ 100 único</strong> na lista!
              </>
            ) : billingMode === 'FIXED_PLAN' ? (
              <>
                Modo selecionado: <strong>Plano Fixo · R$ 100,00 pagamento único · Até 100 clientes</strong> (editável abaixo).
              </>
            ) : (
              <>
                Modo selecionado: <strong>Créditos Avulsos</strong> (cobrança por unidade).
              </>
            )}
          </div>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="res-name" className="nl-label">Nome comercial</label>
              <input id="res-name" required className="nl-input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-slug" className="nl-label">Slug único</label>
              <input id="res-slug" required className="nl-input nl-mono" placeholder="minha-revenda" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-brand" className="nl-label">Marca exibida na TV</label>
              <input id="res-brand" className="nl-input" value={brandName} onChange={(e) => setBrandName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-email" className="nl-label">E-mail do proprietário</label>
              <input id="res-email" type="email" required className="nl-input" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-pass" className="nl-label">Senha inicial</label>
              <input id="res-pass" type="password" required minLength={8} className="nl-input" value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-billing-mode" className="nl-label">Modelo de cobrança</label>
              <select
                id="res-billing-mode"
                className="nl-select"
                value={billingMode}
                onChange={(e) => selectCreatePreset(e.target.value as BillingMode)}
              >
                <option value="TRIAL">Teste Grátis (2 horas · até 5 clientes · R$ 0)</option>
                <option value="FIXED_PLAN">Plano Fixo (100 clientes · R$ 100 único)</option>
                <option value="CREDITS">Créditos Avulsos</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="res-plan-name" className="nl-label">Nome do plano</label>
              <input id="res-plan-name" className="nl-input" value={planName} onChange={(e) => setPlanName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-plan-price" className="nl-label">Valor único do plano (R$)</label>
              <input id="res-plan-price" className="nl-input" value={planPriceBrl} onChange={(e) => setPlanPriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="res-max-clients" className="nl-label">Limite de clientes ativos</label>
              <input id="res-max-clients" type="number" min={1} className="nl-input" value={maxClients} onChange={(e) => setMaxClients(e.target.value)} />
            </div>
            {billingMode === 'CREDITS' ? (
              <>
                <div className="nl-field">
                  <label htmlFor="res-price" className="nl-label">Preço por crédito (R$)</label>
                  <input id="res-price" className="nl-input" value={unitPriceBRL} onChange={(e) => setUnitPriceBRL(e.target.value)} />
                </div>
                <div className="nl-field">
                  <label htmlFor="res-credits" className="nl-label">Créditos iniciais</label>
                  <input id="res-credits" type="number" min={0} className="nl-input" value={initialCredits} onChange={(e) => setInitialCredits(e.target.value)} />
                </div>
              </>
            ) : null}
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setCreateOpen(false)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={submitting}>
              {submitting ? 'Criando...' : 'Criar Revendedor'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(grantTarget)}
        title={`Distribuir Créditos — ${grantTarget?.name ?? ''}`}
        subtitle="Transação atômica protegida por chave de idempotência obrigatória."
        onClose={() => setGrantTarget(null)}
      >
        <form onSubmit={handleGrantCredits} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="grant-amount" className="nl-label">Quantidade de créditos</label>
            <input id="grant-amount" type="number" min={1} required className="nl-input" value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} />
          </div>
          <div className="nl-field">
            <label htmlFor="grant-key" className="nl-label">Chave de Idempotência (`idempotency_key`)</label>
            <input id="grant-key" required className="nl-input nl-mono" value={grantKey} onChange={(e) => setGrantKey(e.target.value)} />
            <span className="nl-helper">Reenvios com a mesma chave nunca duplicam saldo.</span>
          </div>
          <div className="nl-field">
            <label htmlFor="grant-notes" className="nl-label">Justificativa / Observação de Auditoria</label>
            <input id="grant-notes" className="nl-input" placeholder="Ex.: Pacote de créditos pago via PIX" value={grantNotes} onChange={(e) => setGrantNotes(e.target.value)} />
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setGrantTarget(null)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-success" disabled={submitting}>
              {submitting ? 'Processando...' : 'Confirmar Concessão'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(priceTarget)}
        title={`Editar Plano & Preço — ${priceTarget?.name ?? ''}`}
        onClose={() => setPriceTarget(null)}
      >
        <form onSubmit={handleUpdatePrice} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="edit-billing" className="nl-label">Modelo de cobrança</label>
              <select
                id="edit-billing"
                className="nl-select"
                value={editBillingMode}
                onChange={(e) => setEditBillingMode(e.target.value as BillingMode)}
              >
                <option value="TRIAL">Teste Grátis 2h (5 clientes · R$ 0)</option>
                <option value="FIXED_PLAN">Plano Fixo (Pagamento Único)</option>
                <option value="CREDITS">Créditos Avulsos</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="edit-plan-name" className="nl-label">Nome do plano</label>
              <input id="edit-plan-name" className="nl-input" value={editPlanName} onChange={(e) => setEditPlanName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="edit-plan-price" className="nl-label">Valor único do plano (R$)</label>
              <input id="edit-plan-price" className="nl-input" value={editPlanPriceBrl} onChange={(e) => setEditPlanPriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="edit-max-clients" className="nl-label">Limite de clientes</label>
              <input id="edit-max-clients" type="number" min={1} className="nl-input" value={editMaxClients} onChange={(e) => setEditMaxClients(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="edit-price" className="nl-label">Preço por crédito (R$)</label>
              <input id="edit-price" className="nl-input" value={editPriceBRL} onChange={(e) => setEditPriceBRL(e.target.value)} />
            </div>
          </div>
          <div className="nl-field">
            <label htmlFor="edit-just" className="nl-label">Justificativa de Auditoria</label>
            <input id="edit-just" required className="nl-input" value={editJustification} onChange={(e) => setEditJustification(e.target.value)} />
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setPriceTarget(null)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={submitting}>Salvar Plano</button>
          </div>
        </form>
      </Modal>
    </>
  );
};
