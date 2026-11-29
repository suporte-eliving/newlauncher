import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  PlugZap,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  StatusBadge,
  getHealthTone,
} from '../../components/ui';
import type {
  AiProvider,
  MasterAiMetrics,
  MasterAiTestConnectionResponse,
  MonetizationSettings,
  PixKeyType,
  ResellerUpgradeOrder,
} from '../../types/api';
import { formatDateTime } from '../../utils/format';
import { isMasterPixKeyPending } from './MasterLayout';

function formatBRL(val: number): string {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function getSuggestedModel(provider: AiProvider): string {
  return provider === 'openrouter' ? 'openai/gpt-6-luna' : 'gpt-6-luna';
}

function buildMasterWebhookLink(settings: MonetizationSettings | null): string {
  if (!settings) return '';
  if (settings.master_pix_webhook_url_with_token?.trim()) {
    return settings.master_pix_webhook_url_with_token.trim();
  }
  const baseUrl = settings.master_pix_webhook_url?.trim() || '/api/v1/webhooks/pix-master';
  if (settings.master_pix_webhook_token) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}token=${encodeURIComponent(settings.master_pix_webhook_token)}`;
  }
  return baseUrl;
}

export const MasterMonetizationAiPage: React.FC = () => {
  const [settings, setSettings] = useState<MonetizationSettings | null>(null);
  const [metrics, setMetrics] = useState<MasterAiMetrics | null>(null);
  const [orders, setOrders] = useState<ResellerUpgradeOrder[]>([]);
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('PENDING');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<MasterAiTestConnectionResponse | null>(null);

  // IA GPT-6 Luna
  const [aiProvider, setAiProvider] = useState<AiProvider>('openai');
  const [aiModel, setAiModel] = useState('gpt-6-luna');
  const [newAiApiKey, setNewAiApiKey] = useState('');
  const [showNewKey, setShowNewKey] = useState(false);
  const [aiFreePeriodCap, setAiFreePeriodCap] = useState('150');
  const [aiMonthlyCap, setAiMonthlyCap] = useState('300');
  const [trialAiDemoLimit, setTrialAiDemoLimit] = useState('3');
  const [aiCostPer1k, setAiCostPer1k] = useState('0.02');

  // PIX Master
  const [masterPixKeyType, setMasterPixKeyType] = useState<PixKeyType>('PHONE');
  const [masterPixKey, setMasterPixKey] = useState('');
  const [masterPixMerchantName, setMasterPixMerchantName] = useState('');
  const [masterPixMerchantCity, setMasterPixMerchantCity] = useState('');

  // Preços Dinâmicos & Flags
  const [trialDurationHours, setTrialDurationHours] = useState('2');
  const [trialMaxClients, setTrialMaxClients] = useState('5');
  const [basePlanPriceBrl, setBasePlanPriceBrl] = useState('100');
  const [basePlanMaxClients, setBasePlanMaxClients] = useState('100');
  const [singleChangePriceBrl, setSingleChangePriceBrl] = useState('20');
  const [pack3PriceBrl, setPack3PriceBrl] = useState('50');
  const [pack6PriceBrl, setPack6PriceBrl] = useState('90');
  const [aiFreeDays, setAiFreeDays] = useState('7');
  const [aiMonthlyPriceBrl, setAiMonthlyPriceBrl] = useState('50');
  const [extra100PriceBrl, setExtra100PriceBrl] = useState('50');

  const [chargeFirstPix, setChargeFirstPix] = useState(false);
  const [freeTvMessages, setFreeTvMessages] = useState(true);
  const [freeRemoteLock, setFreeRemoteLock] = useState(true);
  const [freeCleaner, setFreeCleaner] = useState(true);

  const hydrateForm = useCallback((s: MonetizationSettings) => {
    setAiProvider(s.ai_provider);
    setAiModel(s.ai_model || getSuggestedModel(s.ai_provider));
    setAiFreePeriodCap(String(s.ai_free_period_cap));
    setAiMonthlyCap(String(s.ai_monthly_cap));
    setTrialAiDemoLimit(String(s.trial_ai_demo_limit));
    setAiCostPer1k(String(s.ai_estimated_brl_per_1k_tokens));

    setMasterPixKeyType(s.master_pix_key_type || 'PHONE');
    setMasterPixKey(s.master_pix_key || '');
    const rawMerchant = (s.master_pix_merchant_name || '').trim();
    setMasterPixMerchantName(rawMerchant.toUpperCase() === 'NEWLAUNCHER' ? '' : rawMerchant);
    setMasterPixMerchantCity(s.master_pix_merchant_city || '');

    setTrialDurationHours(String(s.trial_duration_hours));
    setTrialMaxClients(String(s.trial_max_clients));
    setBasePlanPriceBrl(String(s.base_plan_price_brl));
    setBasePlanMaxClients(String(s.base_plan_max_clients));
    setSingleChangePriceBrl(String(s.single_change_price_brl));
    setPack3PriceBrl(String(s.pack_3_changes_price_brl));
    setPack6PriceBrl(String(s.pack_6_changes_price_brl));
    setAiFreeDays(String(s.ai_free_days));
    setAiMonthlyPriceBrl(String(s.ai_monthly_price_brl));
    setExtra100PriceBrl(String(s.extra_100_clients_price_brl));

    setChargeFirstPix(Boolean(s.charge_first_pix_activation));
    setFreeTvMessages(s.free_tv_messages_enabled !== false);
    setFreeRemoteLock(s.free_remote_lock_enabled !== false);
    setFreeCleaner(s.free_cleaner_enabled !== false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, aiMetrics, orderList] = await Promise.all([
        apiClient.getMasterMonetizationSettings(),
        apiClient.getMasterAiMetrics().catch(() => null),
        apiClient
          .getMasterUpgradeOrders(orderStatusFilter === 'ALL' ? undefined : orderStatusFilter)
          .catch(() => []),
      ]);
      setSettings(cfg);
      hydrateForm(cfg);
      setMetrics(aiMetrics ?? cfg.metrics ?? null);
      setOrders(orderList);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao carregar configurações de Monetização & IA.',
      );
    } finally {
      setLoading(false);
    }
  }, [hydrateForm, orderStatusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleProviderChange = (nextProvider: AiProvider) => {
    const prevSuggested = getSuggestedModel(aiProvider);
    setAiProvider(nextProvider);
    if (!aiModel.trim() || aiModel.trim() === prevSuggested) {
      setAiModel(getSuggestedModel(nextProvider));
    }
  };

  const handleSaveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updateMasterMonetizationSettings({
        ai_provider: aiProvider,
        ai_model: aiModel.trim() || getSuggestedModel(aiProvider),
        ai_api_key: newAiApiKey.trim() || undefined,
        ai_free_period_cap: Math.max(1, Number(aiFreePeriodCap) || 150),
        ai_monthly_cap: Math.max(1, Number(aiMonthlyCap) || 300),
        trial_ai_demo_limit: Math.max(0, Number(trialAiDemoLimit) || 3),
        ai_estimated_brl_per_1k_tokens: Math.max(
          0,
          Number(aiCostPer1k.replace(',', '.')) || 0.02,
        ),
        master_pix_key_type: masterPixKeyType,
        master_pix_key: masterPixKey.trim(),
        master_pix_merchant_name: masterPixMerchantName.trim(),
        master_pix_merchant_city: masterPixMerchantCity.trim() || 'SAO PAULO',
        trial_duration_hours: Math.max(1, Number(trialDurationHours) || 2),
        trial_max_clients: Math.max(1, Number(trialMaxClients) || 5),
        base_plan_price_brl: Math.max(0, Number(basePlanPriceBrl.replace(',', '.')) || 100),
        base_plan_max_clients: Math.max(1, Number(basePlanMaxClients) || 100),
        single_change_price_brl: Math.max(0, Number(singleChangePriceBrl.replace(',', '.')) || 20),
        pack_3_changes_price_brl: Math.max(0, Number(pack3PriceBrl.replace(',', '.')) || 50),
        pack_6_changes_price_brl: Math.max(0, Number(pack6PriceBrl.replace(',', '.')) || 90),
        ai_free_days: Math.max(0, Number(aiFreeDays) || 7),
        ai_monthly_price_brl: Math.max(0, Number(aiMonthlyPriceBrl.replace(',', '.')) || 50),
        extra_100_clients_price_brl: Math.max(0, Number(extra100PriceBrl.replace(',', '.')) || 50),
        charge_first_pix_activation: chargeFirstPix,
        free_tv_messages_enabled: freeTvMessages,
        free_remote_lock_enabled: freeRemoteLock,
        free_cleaner_enabled: freeCleaner,
      });
      setSettings(updated);
      hydrateForm(updated);
      setNewAiApiKey('');
      window.dispatchEvent(new CustomEvent('nl:master-monetization-updated', { detail: updated }));
      setFeedback('Configurações de Monetização, PIX Master e IA GPT-6 Luna salvas com criptografia AES-256!');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar configurações de Monetização & IA.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestAiConnection = async () => {
    setTestingAi(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await apiClient.testMasterAiConnection({
        ai_provider: aiProvider,
        ai_model: aiModel.trim() || getSuggestedModel(aiProvider),
        ai_api_key: newAiApiKey.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Falha ao testar conexão com o provedor de IA.',
      );
    } finally {
      setTestingAi(false);
    }
  };

  const handleConfirmOrder = async (order: ResellerUpgradeOrder) => {
    setBusyOrderId(`confirm-${order.id}`);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.confirmMasterUpgradeOrder(order.id, {
        notes: 'Confirmação manual 1-clique no painel Master',
      });
      setFeedback(
        `PIX ${formatBRL(order.amount_brl)} confirmado e benefício "${order.item_label}" liberado para ${order.reseller_name || order.tenant_id}!`,
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Erro ao confirmar pedido PIX.',
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCancelOrder = async (order: ResellerUpgradeOrder) => {
    setBusyOrderId(`cancel-${order.id}`);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.cancelMasterUpgradeOrder(order.id, {
        reason: 'Cancelado pelo Super Admin no painel Master',
      });
      setFeedback(`Pedido PIX ${order.txid} cancelado com sucesso.`);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Erro ao cancelar pedido PIX.',
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const copyText = (value: string, label: string) => {
    if (!value) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    setFeedback(`${label} copiado para a área de transferência.`);
  };

  const webhookLink = buildMasterWebhookLink(settings);

  return (
    <>
      <PageHeader
        title="Monetização, PIX Master & IA GPT-6 Luna"
        subtitle="Configure chave API criptografada GPT-6 Luna, preços dinâmicos dos pacotes, PIX Master automático e libere pedidos de revendedores em 1 clique."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          {feedback}
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !settings ? <LoadingBlock /> : null}

      {settings && (isMasterPixKeyPending(settings.master_pix_key) || !settings.ai_api_key_configured) ? (
        <section
          className="nl-card"
          data-testid="master-quick-setup-checklist"
          style={{
            borderColor: 'rgba(245, 158, 11, 0.42)',
            background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.08), rgba(16, 185, 129, 0.06))',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div className="nl-between">
            <strong style={{ fontSize: 15 }}>Checklist de Setup em 1 Minuto (Pronto para Vender)</strong>
            <StatusBadge tone="warning">Ação recomendada</StatusBadge>
          </div>
          <div className="nl-grid-3" style={{ fontSize: 13 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <StatusBadge tone={!isMasterPixKeyPending(settings.master_pix_key) ? 'success' : 'warning'}>
                {!isMasterPixKeyPending(settings.master_pix_key) ? 'OK' : '1'}
              </StatusBadge>
              <span>Informe sua Chave PIX Master, Nome e Cidade do recebedor</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <StatusBadge tone={settings.ai_api_key_configured ? 'success' : 'warning'}>
                {settings.ai_api_key_configured ? 'OK' : '2'}
              </StatusBadge>
              <span>Cole sua Chave API GPT-6 Luna e clique em Testar Conexão</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <StatusBadge tone="primary">3</StatusBadge>
              <span>Salve os preços dinâmicos e confirme pedidos PIX em 1 clique</span>
            </div>
          </div>
        </section>
      ) : null}

      {/* Painel de Métricas da IA */}
      <section aria-label="Métricas de uso da IA GPT-6 Luna" data-testid="master-ai-metrics-grid">
        <div className="nl-kpi-grid">
          <KpiCard
            label="Cadastros via IA"
            value={metrics?.total_registrations ?? 0}
            hint="Clientes extraídos por foto e voz"
            tone="success"
          />
          <KpiCard
            label="Tokens Consumidos"
            value={(metrics?.total_tokens ?? 0).toLocaleString('pt-BR')}
            hint={`${metrics?.total_calls ?? 0} chamadas (${metrics?.failed_calls ?? 0} falhas)`}
            tone="primary"
          />
          <KpiCard
            label="Custo Estimado IA"
            value={formatBRL(metrics?.estimated_cost_brl ?? 0)}
            hint={`Base: ${formatBRL(settings?.ai_estimated_brl_per_1k_tokens ?? 0.02)} / 1k tokens`}
            tone="warning"
          />
          <KpiCard
            label="Pedidos PIX Pendentes"
            value={orders.filter((o) => o.status === 'PENDING').length}
            hint="Aguardando baixa automática ou 1-clique"
            tone={orders.some((o) => o.status === 'PENDING') ? 'warning' : 'default'}
          />
        </div>
      </section>

      <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div className="nl-grid-2" style={{ alignItems: 'start' }}>
          {/* Bloco 1: IA GPT-6 Luna */}
          <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-between">
              <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Cpu size={17} aria-hidden="true" style={{ color: '#38bdf8' }} />
                IA GPT-6 Luna & Limites Anti-Abuso
              </h2>
              <StatusBadge tone={settings?.ai_api_key_configured ? 'success' : 'warning'}>
                <KeyRound size={11} aria-hidden="true" />
                {settings?.ai_api_key_configured
                  ? `Configurada (${settings.ai_api_key_mask || 'sk-...****'})`
                  : 'Chave não configurada'}
              </StatusBadge>
            </div>

            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="m-ai-provider" className="nl-label">Provedor de IA</label>
                <select
                  id="m-ai-provider"
                  className="nl-select"
                  value={aiProvider}
                  onChange={(e) => handleProviderChange(e.target.value as AiProvider)}
                >
                  <option value="openai">OpenAI (gpt-6-luna + Whisper)</option>
                  <option value="openrouter">OpenRouter (openai/gpt-6-luna)</option>
                </select>
              </div>

              <div className="nl-field">
                <label htmlFor="m-ai-model" className="nl-label">Modelo IA</label>
                <input
                  id="m-ai-model"
                  className="nl-input nl-mono"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder={getSuggestedModel(aiProvider)}
                />
              </div>
            </div>

            <div className="nl-field">
              <label htmlFor="m-ai-key" className="nl-label">
                Nova Chave API GPT-6 Luna (armazenada em AES-256)
              </label>
              <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="m-ai-key"
                  type={showNewKey ? 'text' : 'password'}
                  className="nl-input nl-mono"
                  placeholder={
                    settings?.ai_api_key_configured
                      ? `Atual: ${settings.ai_api_key_mask || 'sk-...****'} — deixe vazio para manter`
                      : 'Cole sua chave sk-...'
                  }
                  value={newAiApiKey}
                  onChange={(e) => setNewAiApiKey(e.target.value)}
                />
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  aria-label={showNewKey ? 'Ocultar chave API' : 'Mostrar chave API'}
                  onClick={() => setShowNewKey((v) => !v)}
                >
                  {showNewKey ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
              </div>
              <span className="nl-helper">
                A chave nunca é retornada em texto puro pela API — apenas status configurada e máscara.
              </span>
            </div>

            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="m-ai-free-cap" className="nl-label">Teto 7 dias grátis (anti-abuso)</label>
                <input
                  id="m-ai-free-cap"
                  type="number"
                  min={1}
                  className="nl-input"
                  value={aiFreePeriodCap}
                  onChange={(e) => setAiFreePeriodCap(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-ai-monthly-cap" className="nl-label">Teto mensal 30 dias (anti-abuso)</label>
                <input
                  id="m-ai-monthly-cap"
                  type="number"
                  min={1}
                  className="nl-input"
                  value={aiMonthlyCap}
                  onChange={(e) => setAiMonthlyCap(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-ai-demo-cap" className="nl-label">Degustação IA no Teste 2h</label>
                <input
                  id="m-ai-demo-cap"
                  type="number"
                  min={0}
                  className="nl-input"
                  value={trialAiDemoLimit}
                  onChange={(e) => setTrialAiDemoLimit(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-ai-cost" className="nl-label">Custo estimado / 1k tokens (R$)</label>
                <input
                  id="m-ai-cost"
                  className="nl-input"
                  value={aiCostPer1k}
                  onChange={(e) => setAiCostPer1k(e.target.value)}
                />
              </div>
            </div>

            <div className="nl-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-ai"
                disabled={testingAi}
                onClick={() => void handleTestAiConnection()}
              >
                <PlugZap size={15} aria-hidden="true" />
                {testingAi ? 'Testando conexão...' : 'Testar Conexão'}
              </button>
              <span className="nl-helper">Sugestão atual: <code className="nl-mono">{getSuggestedModel(aiProvider)}</code></span>
            </div>

            {testResult ? (
              <div
                data-testid="master-ai-test-result"
                className={`nl-banner ${testResult.ok ? 'nl-banner-success' : 'nl-banner-danger'}`}
                role="status"
              >
                <Sparkles size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{testResult.ok ? 'Conexão IA aprovada' : 'Falha na conexão IA'}</strong>{' '}
                  ({testResult.provider} / <code className="nl-mono">{testResult.model}</code>
                  {typeof testResult.latency_ms === 'number' ? ` · ${testResult.latency_ms} ms` : ''})
                  <div>{testResult.message}</div>
                </div>
              </div>
            ) : null}
          </section>

          {/* Bloco 2: Chave PIX Master & Webhook Automático */}
          <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-between">
              <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                <QrCode size={17} aria-hidden="true" style={{ color: '#34d399' }} />
                Chave PIX Master & Webhook Automático
              </h2>
              <StatusBadge tone={!isMasterPixKeyPending(masterPixKey) ? 'success' : 'warning'}>
                {!isMasterPixKeyPending(masterPixKey) ? 'PIX Master Ativo' : 'Configure sua chave'}
              </StatusBadge>
            </div>

            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="m-pix-type" className="nl-label">Tipo da Chave PIX Master</label>
                <select
                  id="m-pix-type"
                  className="nl-select"
                  value={masterPixKeyType}
                  onChange={(e) => setMasterPixKeyType(e.target.value as PixKeyType)}
                >
                  <option value="PHONE">Celular</option>
                  <option value="CPF">CPF</option>
                  <option value="CNPJ">CNPJ</option>
                  <option value="EMAIL">E-mail</option>
                  <option value="RANDOM">Chave Aleatória</option>
                </select>
              </div>
              <div className="nl-field">
                <label htmlFor="m-pix-key" className="nl-label">Chave PIX Master</label>
                <input
                  id="m-pix-key"
                  className="nl-input"
                  placeholder="Ex.: financeiro@suaempresa.com.br ou CNPJ/Celular"
                  value={masterPixKey}
                  onChange={(e) => setMasterPixKey(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-pix-merchant" className="nl-label">Nome do Recebedor</label>
                <input
                  id="m-pix-merchant"
                  className="nl-input"
                  placeholder="Ex.: NOME DA SUA EMPRESA"
                  value={masterPixMerchantName}
                  onChange={(e) => setMasterPixMerchantName(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-pix-city" className="nl-label">Cidade</label>
                <input
                  id="m-pix-city"
                  className="nl-input"
                  placeholder="Ex.: SAO PAULO"
                  value={masterPixMerchantCity}
                  onChange={(e) => setMasterPixMerchantCity(e.target.value)}
                />
              </div>
            </div>

            <div className="nl-field">
              <label htmlFor="m-pix-webhook-url" className="nl-label">
                URL do Webhook Automático PIX Master (MacroDroid / iPhone Atalhos / Gateway)
              </label>
              <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="m-pix-webhook-url"
                  readOnly
                  className="nl-input nl-mono"
                  value={webhookLink || '/api/v1/webhooks/pix-master'}
                />
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  aria-label="Copiar URL do Webhook PIX Master"
                  onClick={() => copyText(webhookLink, 'URL do Webhook PIX Master')}
                >
                  <Copy size={14} aria-hidden="true" /> Copiar
                </button>
              </div>
            </div>

            {settings?.master_pix_webhook_token ? (
              <div className="nl-field">
                <label htmlFor="m-pix-webhook-token" className="nl-label">
                  Token do Webhook (`X-Pix-Webhook-Token`)
                </label>
                <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                  <input
                    id="m-pix-webhook-token"
                    readOnly
                    className="nl-input nl-mono"
                    value={settings.master_pix_webhook_token}
                  />
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    aria-label="Copiar Token do Webhook PIX Master"
                    onClick={() =>
                      copyText(settings.master_pix_webhook_token || '', 'Token do Webhook PIX Master')
                    }
                  >
                    <Copy size={14} aria-hidden="true" /> Copiar
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* Bloco 3: Preços Dinâmicos & Flags */}
        <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-between">
            <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Coins size={17} aria-hidden="true" style={{ color: '#fbbf24' }} />
              Preços Dinâmicos & Flags Comerciais v4.3
            </h2>
            <StatusBadge tone="primary">Editável em tempo real</StatusBadge>
          </div>

          <div className="nl-grid-3">
            <div className="nl-field">
              <label htmlFor="m-price-base" className="nl-label">Entrada Fixa (R$)</label>
              <input id="m-price-base" className="nl-input" value={basePlanPriceBrl} onChange={(e) => setBasePlanPriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-base-clients" className="nl-label">Clientes na Entrada Fixa</label>
              <input id="m-base-clients" type="number" min={1} className="nl-input" value={basePlanMaxClients} onChange={(e) => setBasePlanMaxClients(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-price-extra100" className="nl-label">+100 Clientes Extras (R$)</label>
              <input id="m-price-extra100" className="nl-input" value={extra100PriceBrl} onChange={(e) => setExtra100PriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-price-single" className="nl-label">1 Alteração Avulsa (R$)</label>
              <input id="m-price-single" className="nl-input" value={singleChangePriceBrl} onChange={(e) => setSingleChangePriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-price-pack3" className="nl-label">Pacote 3 Alterações (R$)</label>
              <input id="m-price-pack3" className="nl-input" value={pack3PriceBrl} onChange={(e) => setPack3PriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-price-pack6" className="nl-label">Pacote 6 Alterações (R$)</label>
              <input id="m-price-pack6" className="nl-input" value={pack6PriceBrl} onChange={(e) => setPack6PriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-price-ai30" className="nl-label">IA GPT-6 Luna 30 dias (R$)</label>
              <input id="m-price-ai30" className="nl-input" value={aiMonthlyPriceBrl} onChange={(e) => setAiMonthlyPriceBrl(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-ai-freedays" className="nl-label">Dias Grátis IA (após entrada R$ 100)</label>
              <input id="m-ai-freedays" type="number" min={0} className="nl-input" value={aiFreeDays} onChange={(e) => setAiFreeDays(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-trial-hours" className="nl-label">Teste Grátis (horas / clientes)</label>
              <div className="nl-row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                <input id="m-trial-hours" aria-label="Duração do Teste Grátis em horas" type="number" min={1} className="nl-input" value={trialDurationHours} onChange={(e) => setTrialDurationHours(e.target.value)} />
                <input aria-label="Limite de clientes no Teste Grátis" type="number" min={1} className="nl-input" value={trialMaxClients} onChange={(e) => setTrialMaxClients(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="nl-grid-2" style={{ paddingTop: 6 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={chargeFirstPix}
                onChange={(e) => setChargeFirstPix(e.target.checked)}
              />
              Cobrar 1 crédito já na 1ª ativação do PIX do revendedor (`charge_first_pix_activation`)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={freeTvMessages}
                onChange={(e) => setFreeTvMessages(e.target.checked)}
              />
              Mensagens na TV incluídas sem custo extra (`free_tv_messages_enabled`)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={freeRemoteLock}
                onChange={(e) => setFreeRemoteLock(e.target.checked)}
              />
              Trava remota na TV incluída sem custo extra (`free_remote_lock_enabled`)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={freeCleaner}
                onChange={(e) => setFreeCleaner(e.target.checked)}
              />
              Limpador on-device incluído sem custo extra (`free_cleaner_enabled`)
            </label>
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              <Save size={15} aria-hidden="true" />
              {saving ? 'Salvando configurações...' : 'Salvar Configurações de Monetização & IA'}
            </button>
          </div>
        </section>
      </form>

      {/* Bloco 4: Pedidos PIX de Revendedores */}
      <section className="nl-card" style={{ padding: 0 }} data-testid="master-upgrade-orders-section">
        <div
          className="nl-between"
          style={{ padding: '16px 20px', borderBottom: '1px solid var(--nl-border)', flexWrap: 'wrap', gap: 10 }}
        >
          <div className="nl-row" style={{ gap: 8 }}>
            <ShieldCheck size={18} aria-hidden="true" style={{ color: '#34d399' }} />
            <h2 style={{ margin: 0, fontSize: 16 }}>
              Pedidos PIX de Revendedores ({orders.length})
            </h2>
          </div>

          <div className="nl-row" style={{ gap: 6 }}>
            {[
              { code: 'PENDING', label: 'Pendentes' },
              { code: 'PAID', label: 'Confirmados' },
              { code: 'CANCELLED', label: 'Cancelados' },
              { code: 'ALL', label: 'Todos' },
            ].map((tab) => (
              <button
                key={tab.code}
                type="button"
                className={`nl-btn nl-btn-sm ${orderStatusFilter === tab.code ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                onClick={() => setOrderStatusFilter(tab.code)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {orders.length === 0 ? (
          <div style={{ padding: 20 }}>
            <EmptyState
              title="Nenhum pedido PIX encontrado neste filtro"
              description="Quando um revendedor solicitar entrada R$ 100, créditos de alteração, IA 30 dias ou +100 clientes, o pedido aparecerá aqui."
            />
          </div>
        ) : (
          <div className="nl-table-wrap" style={{ border: 'none', borderRadius: 0 }}>
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Revendedor</th>
                  <th>Pacote</th>
                  <th>Valor Exato</th>
                  <th>TXID</th>
                  <th>Status</th>
                  <th>Criado em</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{order.reseller_name || order.tenant_id}</div>
                      {order.reseller_slug ? (
                        <div className="nl-helper nl-mono">{order.reseller_slug}</div>
                      ) : null}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{order.item_label}</div>
                      <div className="nl-helper nl-mono">{order.item_code}</div>
                    </td>
                    <td>
                      <strong>{formatBRL(order.amount_brl)}</strong>
                      <div className="nl-helper">Base: {formatBRL(order.base_amount_brl)}</div>
                    </td>
                    <td className="nl-mono">{order.txid}</td>
                    <td>
                      <StatusBadge tone={getHealthTone(order.status === 'PAID' ? 'ACTIVE' : order.status)}>
                        {order.status}
                      </StatusBadge>
                    </td>
                    <td>{formatDateTime(order.paid_at || order.created_at)}</td>
                    <td>
                      {order.status === 'PENDING' ? (
                        <div className="nl-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-success"
                            disabled={busyOrderId === `confirm-${order.id}`}
                            onClick={() => void handleConfirmOrder(order)}
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {busyOrderId === `confirm-${order.id}`
                              ? 'Liberando...'
                              : 'Confirmar PIX e Liberar'}
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-danger"
                            disabled={busyOrderId === `cancel-${order.id}`}
                            onClick={() => void handleCancelOrder(order)}
                          >
                            <XCircle size={14} aria-hidden="true" /> Cancelar
                          </button>
                        </div>
                      ) : (
                        <span className="nl-helper">
                          {order.payment_source === 'WEBHOOK'
                            ? 'Baixa automática'
                            : order.payment_source === 'MANUAL_MASTER'
                              ? 'Liberado manualmente'
                              : 'Finalizado'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
};
