import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Coins,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Hash,
  Info,
  KeyRound,
  PlugZap,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { QrCodeSvg } from '../../components/QrCodeSvg';
import {
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  SectionTabs,
  type SectionTabItem,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import type {
  AiProvider,
  InstallKitResponse,
  MasterAiMetrics,
  MasterAiTestConnectionResponse,
  MonetizationSettings,
  PixKeyType,
  ResellerUpgradeOrder,
} from '../../types/api';
import { copyTextToClipboard, formatDateTime, parseFiniteNumber } from '../../utils/format';
import { isMasterPixKeyPending } from './MasterLayout';

type MasterMonetizationTab = 'pedidos' | 'ia_pix' | 'precos' | 'apps_downloader';

const PIX_APP_DOWNLOAD_URL = '/api/v1/public/pix-app/download';
const PIX_APP_SHORT_URL = 'https://nossacidade.site/pix';
const MACRODROID_JSON_BODY = '{"notification_text": "{not_title} {not_text}"}';

const SUPPORTED_PIX_BANKS: readonly string[] = [
  'Nubank',
  'Inter',
  'Neon',
  'PagBank / PagSeguro',
  'Mercado Pago',
  'PicPay',
  'Itaú',
  'Bradesco',
  'Caixa',
  'Santander',
  'Banco do Brasil',
  'C6 Bank',
  'Sicredi',
  'Sicoob',
  'BTG',
  'Cora',
  'InfinitePay',
  'Stone',
  'Will Bank',
  '+20 bancos (Modo Universal)',
];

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

function resolveMasterBaseWebhookUrl(settings: MonetizationSettings | null): string {
  if (!settings) return '';
  const candidate = (
    settings.master_pix_webhook_url ||
    settings.master_pix_webhook_url_with_token ||
    ''
  ).trim();
  if (!candidate) return '';
  const clean = candidate.split('?')[0]?.trim() || '';
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  const origin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : 'https://nossacidade.site';
  return `${origin.replace(/\/+$/, '')}${clean.startsWith('/') ? '' : '/'}${clean}`;
}

function resolveMasterWebhookToken(settings: MonetizationSettings | null): string {
  if (!settings) return '';
  if (settings.master_pix_webhook_token?.trim()) {
    return settings.master_pix_webhook_token.trim();
  }
  const rawWithToken = settings.master_pix_webhook_url_with_token || '';
  const match = rawWithToken.match(/[?&]token=([^&#]+)/i);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]).trim();
    } catch {
      return match[1].trim();
    }
  }
  return '';
}

function buildMasterPixAppPairingUri(
  settings: MonetizationSettings | null,
  merchantLabel: string,
): string {
  const webhookUrl = resolveMasterBaseWebhookUrl(settings);
  const webhookToken = resolveMasterWebhookToken(settings);
  if (!webhookUrl || !webhookToken) return '';
  const label = (merchantLabel || settings?.master_pix_merchant_name || 'NewLauncher Master').trim();
  return `nlpix://pair?url=${encodeURIComponent(webhookUrl)}&token=${encodeURIComponent(webhookToken)}&label=${encodeURIComponent(label)}&role=MASTER`;
}

export const MasterMonetizationAiPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<MasterMonetizationTab>('pedidos');

  const [settings, setSettings] = useState<MonetizationSettings | null>(null);
  const [metrics, setMetrics] = useState<MasterAiMetrics | null>(null);
  const [orders, setOrders] = useState<ResellerUpgradeOrder[]>([]);
  const [pendingOrdersCount, setPendingOrdersCount] = useState<number>(0);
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

  // Preços Dinâmicos & Regras Comerciais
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

  // Código Numérico do Downloader (Instalação Rápida v5.1.0 + Fire VPN v1.0.0)
  const [installKit, setInstallKit] = useState<InstallKitResponse | null>(null);
  const [downloaderCodeInput, setDownloaderCodeInput] = useState('');
  const [savingDownloaderCode, setSavingDownloaderCode] = useState(false);
  const [downloaderCodeError, setDownloaderCodeError] = useState<string | null>(null);
  const [fireVpnDownloaderCodeInput, setFireVpnDownloaderCodeInput] = useState('');
  const [savingFireVpnCode, setSavingFireVpnCode] = useState(false);
  const [fireVpnCodeError, setFireVpnCodeError] = useState<string | null>(null);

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
      const [cfg, aiMetrics, orderList, pendingList, kit] = await Promise.all([
        apiClient.getMasterMonetizationSettings(),
        apiClient.getMasterAiMetrics().catch(() => null),
        apiClient
          .getMasterUpgradeOrders(orderStatusFilter === 'ALL' ? undefined : orderStatusFilter)
          .catch(() => []),
        orderStatusFilter !== 'PENDING' && orderStatusFilter !== 'ALL'
          ? apiClient.getMasterUpgradeOrders('PENDING').catch(() => null)
          : Promise.resolve(null),
        apiClient.getInstallKit('master').catch(() => null),
      ]);
      setSettings(cfg);
      hydrateForm(cfg);
      setInstallKit(kit);
      setDownloaderCodeInput(kit?.downloader_short_code ?? cfg.downloader_short_code ?? '');
      setDownloaderCodeError(null);
      setFireVpnDownloaderCodeInput(
        kit?.firevpn_downloader_code ?? cfg.firevpn_downloader_code ?? '',
      );
      setFireVpnCodeError(null);
      setMetrics(aiMetrics ?? cfg.metrics ?? null);
      setOrders(orderList);
      if (orderStatusFilter === 'PENDING' || orderStatusFilter === 'ALL') {
        setPendingOrdersCount(orderList.filter((o) => o.status === 'PENDING').length);
      } else if (pendingList) {
        setPendingOrdersCount(pendingList.filter((o) => o.status === 'PENDING').length);
      }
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
        ai_free_period_cap: parseFiniteNumber(aiFreePeriodCap, 150, { min: 1, integer: true }),
        ai_monthly_cap: parseFiniteNumber(aiMonthlyCap, 300, { min: 1, integer: true }),
        trial_ai_demo_limit: parseFiniteNumber(trialAiDemoLimit, 3, { min: 0, integer: true }),
        ai_estimated_brl_per_1k_tokens: parseFiniteNumber(aiCostPer1k, 0.02, { min: 0 }),
        master_pix_key_type: masterPixKeyType,
        master_pix_key: masterPixKey.trim(),
        master_pix_merchant_name: masterPixMerchantName.trim(),
        master_pix_merchant_city: masterPixMerchantCity.trim() || 'SAO PAULO',
        trial_duration_hours: parseFiniteNumber(trialDurationHours, 2, { min: 1, integer: true }),
        trial_max_clients: parseFiniteNumber(trialMaxClients, 5, { min: 1, integer: true }),
        base_plan_price_brl: parseFiniteNumber(basePlanPriceBrl, 100, { min: 0 }),
        base_plan_max_clients: parseFiniteNumber(basePlanMaxClients, 100, { min: 1, integer: true }),
        single_change_price_brl: parseFiniteNumber(singleChangePriceBrl, 20, { min: 0 }),
        pack_3_changes_price_brl: parseFiniteNumber(pack3PriceBrl, 50, { min: 0 }),
        pack_6_changes_price_brl: parseFiniteNumber(pack6PriceBrl, 90, { min: 0 }),
        ai_free_days: parseFiniteNumber(aiFreeDays, 7, { min: 0, integer: true }),
        ai_monthly_price_brl: parseFiniteNumber(aiMonthlyPriceBrl, 50, { min: 0 }),
        extra_100_clients_price_brl: parseFiniteNumber(extra100PriceBrl, 50, { min: 0 }),
        charge_first_pix_activation: chargeFirstPix,
        free_tv_messages_enabled: freeTvMessages,
        free_remote_lock_enabled: freeRemoteLock,
        free_cleaner_enabled: freeCleaner,
      });
      setSettings(updated);
      hydrateForm(updated);
      setNewAiApiKey('');
      window.dispatchEvent(new CustomEvent('nl:master-monetization-updated', { detail: updated }));
      setFeedback(
        'Configurações de Monetização, PIX Master e IA GPT-6 Luna salvas com criptografia AES-256!',
      );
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
      setError(err instanceof ApiClientError ? err.message : 'Erro ao confirmar pedido PIX.');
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
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cancelar pedido PIX.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const copyText = async (value: string, label: string) => {
    if (!value) return;
    const copied = await copyTextToClipboard(value);
    if (copied) {
      setFeedback(`${label} copiado para a área de transferência.`);
    } else {
      setError(
        `Não foi possível copiar ${label.toLowerCase()} automaticamente. Selecione e copie manualmente.`,
      );
    }
  };

  const handleSaveDownloaderCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = downloaderCodeInput.trim();
    if (cleaned && !/^\d{4,10}$/.test(cleaned)) {
      setFireVpnCodeError(null);
      setDownloaderCodeError(
        'Digite entre 4 e 10 números (ex.: 738492) ou deixe em branco para usar apenas o link curto.',
      );
      return;
    }
    setSavingDownloaderCode(true);
    setDownloaderCodeError(null);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updateMasterInstallKit(cleaned || null);
      setInstallKit(updated);
      setDownloaderCodeInput(updated.downloader_short_code ?? '');
      setFeedback(
        updated.downloader_short_code
          ? `Código numérico do Downloader (${updated.downloader_short_code}) salvo com sucesso!`
          : 'Código numérico do Downloader limpo com sucesso.',
      );
    } catch (err) {
      setDownloaderCodeError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar código numérico do Downloader.',
      );
    } finally {
      setSavingDownloaderCode(false);
    }
  };

  const handleSaveFireVpnDownloaderCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = fireVpnDownloaderCodeInput.trim();
    if (cleaned && !/^\d{4,10}$/.test(cleaned)) {
      setDownloaderCodeError(null);
      setFireVpnCodeError(
        'Digite entre 4 e 10 números para o Fire VPN (ex.: 592814) ou deixe em branco para usar apenas o link direto.',
      );
      return;
    }
    setSavingFireVpnCode(true);
    setFireVpnCodeError(null);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updateMasterInstallKit({
        firevpn_downloader_code: cleaned || null,
      });
      setInstallKit(updated);
      setFireVpnDownloaderCodeInput(updated.firevpn_downloader_code ?? '');
      setFeedback(
        updated.firevpn_downloader_code
          ? `Código Downloader do Fire VPN (${updated.firevpn_downloader_code}) salvo com sucesso!`
          : 'Código Downloader do Fire VPN limpo com sucesso.',
      );
    } catch (err) {
      setFireVpnCodeError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar código Downloader do Fire VPN.',
      );
    } finally {
      setSavingFireVpnCode(false);
    }
  };

  const webhookLink = buildMasterWebhookLink(settings);
  const masterPairingUri = buildMasterPixAppPairingUri(settings, masterPixMerchantName);
  const previewDownloaderCode = downloaderCodeInput.trim();
  const downloaderShortUrlClean = (installKit?.short_url || 'https://nossacidade.site/tv').replace(
    /^https?:\/\//i,
    '',
  );
  const liveDownloaderWhatsappPreview = previewDownloaderCode
    ? [
        'Ola! Para instalar sua TV em 2 minutos:',
        '1. Abra o app Downloader na TV Box',
        `2. Digite o codigo ${previewDownloaderCode} (ou o endereco ${downloaderShortUrlClean}) e aperte Go`,
        '3. Instale e abra o NewLauncher TV',
        '4. Digite seu codigo de ativacao: [CODIGO_DO_CLIENTE]',
      ].join('\n')
    : [
        'Ola! Para instalar sua TV em 2 minutos:',
        '1. Abra o app Downloader na TV Box',
        `2. Digite o endereco ${downloaderShortUrlClean} e aperte Go`,
        '3. Instale e abra o NewLauncher TV',
        '4. Digite seu codigo de ativacao: [CODIGO_DO_CLIENTE]',
      ].join('\n');

  const previewFireVpnCode = fireVpnDownloaderCodeInput.trim();
  const fireVpnApkUrlClean = (
    installKit?.firevpn_apk_url || 'https://nossacidade.site/firevpn-apk'
  ).replace(/^https?:\/\//i, '');
  const liveFireVpnWhatsappPreview = previewFireVpnCode
    ? [
        'Ola! Para instalar o NewLauncher Fire VPN no Amazon Fire TV Stick:',
        '1. Abra o app Downloader no Fire TV Stick',
        `2. Digite o codigo ${previewFireVpnCode} (ou o endereco ${fireVpnApkUrlClean}) e aperte Go`,
        '3. Instale e abra o NewLauncher Fire VPN',
        '4. Digite seu codigo de ativacao: [CODIGO_DO_CLIENTE]',
      ].join('\n')
    : [
        'Ola! Para instalar o NewLauncher Fire VPN no Amazon Fire TV Stick:',
        '1. Abra o app Downloader no Fire TV Stick',
        `2. Digite o endereco ${fireVpnApkUrlClean} e aperte Go`,
        '3. Instale e abra o NewLauncher Fire VPN',
        '4. Digite seu codigo de ativacao: [CODIGO_DO_CLIENTE]',
      ].join('\n');

  const tabs: SectionTabItem<MasterMonetizationTab>[] = [
    {
      id: 'pedidos',
      label: 'Pedidos PIX',
      icon: <ShieldCheck size={15} />,
      badge: pendingOrdersCount > 0 ? pendingOrdersCount : undefined,
      testId: 'master-monetization-tab-pedidos',
    },
    {
      id: 'ia_pix',
      label: 'IA & Chave PIX Master',
      icon: <Cpu size={15} />,
      testId: 'master-monetization-tab-ia-pix',
    },
    {
      id: 'precos',
      label: 'Preços & Regras',
      icon: <Coins size={15} />,
      testId: 'master-monetization-tab-precos',
    },
    {
      id: 'apps_downloader',
      label: 'App PIX & Downloader',
      icon: <Smartphone size={15} />,
      testId: 'master-monetization-tab-apps-downloader',
    },
  ];

  const pixPendingSetup = settings ? isMasterPixKeyPending(settings.master_pix_key) : false;
  const aiPendingSetup = settings ? !settings.ai_api_key_configured : false;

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

      <SectionTabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Seções de Monetização, PIX Master e IA"
      />

      {/* ABA 1: PEDIDOS PIX */}
      {activeTab === 'pedidos' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {settings && (pixPendingSetup || aiPendingSetup) ? (
            <section
              className="nl-card"
              data-testid="master-quick-setup-checklist"
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div className="nl-between">
                <h2 className="nl-section-title">
                  Checklist de Setup em 1 Minuto (Pronto para Vender)
                </h2>
                <StatusBadge tone="warning">Ação recomendada</StatusBadge>
              </div>
              <div className="nl-grid-3">
                <div className="nl-inline-note">
                  <StatusBadge tone={!pixPendingSetup ? 'success' : 'warning'}>
                    {!pixPendingSetup ? 'OK' : '1'}
                  </StatusBadge>
                  <span>Informe sua Chave PIX Master, Nome e Cidade do recebedor</span>
                </div>
                <div className="nl-inline-note">
                  <StatusBadge tone={!aiPendingSetup ? 'success' : 'warning'}>
                    {!aiPendingSetup ? 'OK' : '2'}
                  </StatusBadge>
                  <span>Cole sua Chave API GPT-6 Luna e clique em Testar Conexão</span>
                </div>
                <div className="nl-inline-note">
                  <StatusBadge tone="primary">3</StatusBadge>
                  <span>Salve os preços dinâmicos e confirme pedidos PIX em 1 clique</span>
                </div>
              </div>
              <div className="nl-row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => setActiveTab('ia_pix')}
                >
                  Configurar IA &amp; Chave PIX
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-ghost"
                  onClick={() => setActiveTab('precos')}
                >
                  Revisar Preços &amp; Regras
                </button>
              </div>
            </section>
          ) : null}

          <section
            aria-label="Métricas de uso da IA GPT-6 Luna"
            data-testid="master-ai-metrics-grid"
          >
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
                value={pendingOrdersCount}
                hint="Aguardando baixa automática ou 1-clique"
                tone={pendingOrdersCount > 0 ? 'warning' : 'default'}
              />
            </div>
          </section>

          <section
            className="nl-card"
            style={{ padding: 0 }}
            data-testid="master-upgrade-orders-section"
          >
            <div
              className="nl-between"
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--nl-border)',
              }}
            >
              <div className="nl-row" style={{ gap: 8 }}>
                <ShieldCheck
                  size={18}
                  aria-hidden="true"
                  style={{ color: 'var(--nl-success)', flexShrink: 0 }}
                />
                <h2 className="nl-section-title">
                  Pedidos PIX de Revendedores ({orders.length})
                </h2>
              </div>

              <div
                className="nl-segmented"
                role="group"
                aria-label="Filtrar pedidos PIX por status"
                style={{ flexWrap: 'wrap' }}
              >
                {[
                  { code: 'PENDING', label: 'Pendentes' },
                  { code: 'PAID', label: 'Confirmados' },
                  { code: 'CANCELLED', label: 'Cancelados' },
                  { code: 'ALL', label: 'Todos' },
                ].map((tab) => (
                  <button
                    key={tab.code}
                    type="button"
                    aria-pressed={orderStatusFilter === tab.code}
                    className={`nl-segmented-btn${orderStatusFilter === tab.code ? ' active' : ''}`}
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
              <div className="nl-table-wrap">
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
                          <strong>{order.reseller_name || order.tenant_id}</strong>
                          {order.reseller_slug ? (
                            <div className="nl-helper nl-mono">{order.reseller_slug}</div>
                          ) : null}
                        </td>
                        <td>
                          <strong>{order.item_label}</strong>
                          <div className="nl-helper nl-mono">{order.item_code}</div>
                        </td>
                        <td className="nl-tabular">
                          <strong>{formatBRL(order.amount_brl)}</strong>
                          <div className="nl-helper">Base: {formatBRL(order.base_amount_brl)}</div>
                        </td>
                        <td>
                          <span className="nl-truncate-mono" title={order.txid}>
                            {order.txid}
                          </span>
                        </td>
                        <td>
                          <StatusBadge
                            tone={getHealthTone(
                              order.status === 'PAID' ? 'ACTIVE' : order.status,
                            )}
                          >
                            {getStatusLabelPt(order.status)}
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
        </div>
      ) : null}

      {/* ABA 2: IA & CHAVE PIX MASTER */}
      {activeTab === 'ia_pix' ? (
        <form
          onSubmit={handleSaveSettings}
          style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
        >
          <div className="nl-grid-2" style={{ alignItems: 'start' }}>
            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="nl-between">
                <h2
                  className="nl-section-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <Cpu size={17} aria-hidden="true" style={{ color: 'var(--nl-info)' }} />
                  IA GPT-6 Luna &amp; Limites Anti-Abuso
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
                  <label htmlFor="m-ai-provider" className="nl-label">
                    Provedor de IA
                  </label>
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
                  <label htmlFor="m-ai-model" className="nl-label">
                    Modelo IA
                  </label>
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
                <div className="nl-password-wrap">
                  <input
                    id="m-ai-key"
                    type={showNewKey ? 'text' : 'password'}
                    className="nl-input nl-mono nl-input-with-toggle"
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
                    className="nl-password-toggle"
                    aria-label={showNewKey ? 'Ocultar chave API' : 'Mostrar chave API'}
                    onClick={() => setShowNewKey((v) => !v)}
                  >
                    {showNewKey ? (
                      <EyeOff size={16} aria-hidden="true" />
                    ) : (
                      <Eye size={16} aria-hidden="true" />
                    )}
                  </button>
                </div>
                <span className="nl-helper">
                  A chave nunca é retornada em texto puro pela API — apenas status configurada e
                  máscara.
                </span>
              </div>

              <div className="nl-grid-3">
                <div className="nl-field">
                  <label htmlFor="m-ai-free-cap" className="nl-label">
                    Teto 7 dias grátis (anti-abuso)
                  </label>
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
                  <label htmlFor="m-ai-monthly-cap" className="nl-label">
                    Teto mensal 30 dias (anti-abuso)
                  </label>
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
                  <label htmlFor="m-ai-cost" className="nl-label">
                    Custo estimado / 1k tokens (R$)
                  </label>
                  <input
                    id="m-ai-cost"
                    className="nl-input"
                    value={aiCostPer1k}
                    onChange={(e) => setAiCostPer1k(e.target.value)}
                  />
                </div>
              </div>

              <div className="nl-between">
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-ai"
                  disabled={testingAi}
                  onClick={() => void handleTestAiConnection()}
                >
                  <PlugZap size={15} aria-hidden="true" />
                  {testingAi ? 'Testando conexão...' : 'Testar Conexão'}
                </button>
                <span className="nl-helper">
                  Sugestão atual: <code className="nl-mono">{getSuggestedModel(aiProvider)}</code>
                </span>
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
                    {typeof testResult.latency_ms === 'number'
                      ? ` · ${testResult.latency_ms} ms`
                      : ''}
                    )
                    <div>{testResult.message}</div>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="nl-between">
                <h2
                  className="nl-section-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <QrCode size={17} aria-hidden="true" style={{ color: 'var(--nl-success)' }} />
                  Chave PIX Master &amp; Webhook Automático
                </h2>
                <StatusBadge tone={!isMasterPixKeyPending(masterPixKey) ? 'success' : 'warning'}>
                  {!isMasterPixKeyPending(masterPixKey)
                    ? 'PIX Master Ativo'
                    : 'Configure sua chave'}
                </StatusBadge>
              </div>

              <div className="nl-grid-2">
                <div className="nl-field">
                  <label htmlFor="m-pix-type" className="nl-label">
                    Tipo da Chave PIX Master
                  </label>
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
                  <label htmlFor="m-pix-key" className="nl-label">
                    Chave PIX Master
                  </label>
                  <input
                    id="m-pix-key"
                    className="nl-input"
                    placeholder="Ex.: financeiro@suaempresa.com.br ou CNPJ/Celular"
                    value={masterPixKey}
                    onChange={(e) => setMasterPixKey(e.target.value)}
                  />
                </div>
                <div className="nl-field">
                  <label htmlFor="m-pix-merchant" className="nl-label">
                    Nome do Recebedor
                  </label>
                  <input
                    id="m-pix-merchant"
                    className="nl-input"
                    placeholder="Ex.: NOME DA SUA EMPRESA"
                    value={masterPixMerchantName}
                    onChange={(e) => setMasterPixMerchantName(e.target.value)}
                  />
                </div>
                <div className="nl-field">
                  <label htmlFor="m-pix-city" className="nl-label">
                    Cidade
                  </label>
                  <input
                    id="m-pix-city"
                    className="nl-input"
                    placeholder="Ex.: SAO PAULO"
                    value={masterPixMerchantCity}
                    onChange={(e) => setMasterPixMerchantCity(e.target.value)}
                  />
                </div>
              </div>

              <div className="nl-inline-note">
                <Info size={16} aria-hidden="true" />
                <span>
                  A baixa automática dos PIX recebidos nesta chave é feita em 1 botão pelo{' '}
                  <strong>App Próprio NewLauncher PIX</strong> na aba{' '}
                  <button
                    type="button"
                    className="nl-btn-link"
                    style={{ padding: '0 4px', minHeight: 'auto' }}
                    onClick={() => setActiveTab('apps_downloader')}
                  >
                    App PIX &amp; Downloader
                  </button>
                  .
                </span>
              </div>
            </section>
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              <Save size={15} aria-hidden="true" />
              {saving ? 'Salvando configurações...' : 'Salvar Configurações de Monetização & IA'}
            </button>
          </div>
        </form>
      ) : null}

      {/* ABA 3: PREÇOS & REGRAS */}
      {activeTab === 'precos' ? (
        <form
          onSubmit={handleSaveSettings}
          style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
        >
          <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="nl-between">
              <h2
                className="nl-section-title"
                style={{ display: 'flex', alignItems: 'center', gap: 8 }}
              >
                <Coins size={17} aria-hidden="true" style={{ color: 'var(--nl-warning)' }} />
                Preços Dinâmicos &amp; Regras Comerciais
              </h2>
              <StatusBadge tone="primary">Editável em tempo real</StatusBadge>
            </div>

            <div className="nl-grid-3">
              <div className="nl-field">
                <label htmlFor="m-price-base" className="nl-label">
                  Entrada Fixa (R$)
                </label>
                <input
                  id="m-price-base"
                  className="nl-input"
                  value={basePlanPriceBrl}
                  onChange={(e) => setBasePlanPriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-base-clients" className="nl-label">
                  Clientes na Entrada Fixa
                </label>
                <input
                  id="m-base-clients"
                  type="number"
                  min={1}
                  className="nl-input"
                  value={basePlanMaxClients}
                  onChange={(e) => setBasePlanMaxClients(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-price-extra100" className="nl-label">
                  +100 Clientes Extras (R$)
                </label>
                <input
                  id="m-price-extra100"
                  className="nl-input"
                  value={extra100PriceBrl}
                  onChange={(e) => setExtra100PriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-price-single" className="nl-label">
                  1 Alteração Avulsa (R$)
                </label>
                <input
                  id="m-price-single"
                  className="nl-input"
                  value={singleChangePriceBrl}
                  onChange={(e) => setSingleChangePriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-price-pack3" className="nl-label">
                  Pacote 3 Alterações (R$)
                </label>
                <input
                  id="m-price-pack3"
                  className="nl-input"
                  value={pack3PriceBrl}
                  onChange={(e) => setPack3PriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-price-pack6" className="nl-label">
                  Pacote 6 Alterações (R$)
                </label>
                <input
                  id="m-price-pack6"
                  className="nl-input"
                  value={pack6PriceBrl}
                  onChange={(e) => setPack6PriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-price-ai30" className="nl-label">
                  IA GPT-6 Luna 30 dias (R$)
                </label>
                <input
                  id="m-price-ai30"
                  className="nl-input"
                  value={aiMonthlyPriceBrl}
                  onChange={(e) => setAiMonthlyPriceBrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-ai-freedays" className="nl-label">
                  Dias Grátis IA (após entrada R$ 100)
                </label>
                <input
                  id="m-ai-freedays"
                  type="number"
                  min={0}
                  className="nl-input"
                  value={aiFreeDays}
                  onChange={(e) => setAiFreeDays(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="m-ai-demo-cap" className="nl-label">
                  Degustação IA no Teste 2h
                </label>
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
                <label htmlFor="m-trial-hours" className="nl-label">
                  Teste Grátis (horas / clientes)
                </label>
                <div className="nl-row" style={{ gap: 8 }}>
                  <input
                    id="m-trial-hours"
                    aria-label="Duração do Teste Grátis em horas"
                    type="number"
                    min={1}
                    className="nl-input"
                    style={{ flex: '1 1 88px', minWidth: 0 }}
                    value={trialDurationHours}
                    onChange={(e) => setTrialDurationHours(e.target.value)}
                  />
                  <input
                    aria-label="Limite de clientes no Teste Grátis"
                    type="number"
                    min={1}
                    className="nl-input"
                    style={{ flex: '1 1 88px', minWidth: 0 }}
                    value={trialMaxClients}
                    onChange={(e) => setTrialMaxClients(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="nl-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="nl-label">Benefícios e regras incluídas</span>
              <div className="nl-grid-2">
                <label className="nl-checkbox-row">
                  <input
                    type="checkbox"
                    checked={chargeFirstPix}
                    onChange={(e) => setChargeFirstPix(e.target.checked)}
                  />
                  <span>Cobrar 1 crédito já na 1ª ativação do PIX do revendedor</span>
                </label>
                <label className="nl-checkbox-row">
                  <input
                    type="checkbox"
                    checked={freeTvMessages}
                    onChange={(e) => setFreeTvMessages(e.target.checked)}
                  />
                  <span>Mensagens na TV incluídas sem custo extra</span>
                </label>
                <label className="nl-checkbox-row">
                  <input
                    type="checkbox"
                    checked={freeRemoteLock}
                    onChange={(e) => setFreeRemoteLock(e.target.checked)}
                  />
                  <span>Trava remota na TV incluída sem custo extra</span>
                </label>
                <label className="nl-checkbox-row">
                  <input
                    type="checkbox"
                    checked={freeCleaner}
                    onChange={(e) => setFreeCleaner(e.target.checked)}
                  />
                  <span>Limpador on-device incluído sem custo extra</span>
                </label>
              </div>
            </div>

            <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
              <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
                <Save size={15} aria-hidden="true" />
                {saving
                  ? 'Salvando configurações...'
                  : 'Salvar Configurações de Monetização & IA'}
              </button>
            </div>
          </section>
        </form>
      ) : null}

      {/* ABA 4: APP PIX & DOWNLOADER */}
      {activeTab === 'apps_downloader' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section
            className="nl-card"
            data-testid="master-pix-app-card"
            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            <div className="nl-between">
              <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                <div style={{ marginBottom: 8 }}>
                  <StatusBadge tone="success">RECOMENDADO · TAXA R$ 0,00 · 40+ BANCOS</StatusBadge>
                </div>
                <h2
                  className="nl-section-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <Smartphone
                    size={18}
                    aria-hidden="true"
                    style={{ color: 'var(--nl-success)', flexShrink: 0 }}
                  />
                  App Próprio NewLauncher PIX (1 Botão · Taxa R$ 0,00)
                </h2>
                <p className="nl-page-subtitle">
                  Baixa automática instantânea dos pedidos PIX dos revendedores direto no seu banco
                  — sem MacroDroid e sem taxa por transação.
                </p>
              </div>
              <a
                href={PIX_APP_SHORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="nl-btn nl-btn-secondary"
              >
                <ExternalLink size={14} aria-hidden="true" />
                Abrir página /pix
              </a>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
                gap: 16,
                alignItems: 'stretch',
              }}
            >
              <div
                className="nl-subcard"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 16,
                }}
              >
                <ol
                  style={{
                    margin: 0,
                    paddingLeft: 20,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    lineHeight: 1.55,
                  }}
                >
                  <li>
                    Baixe e instale o app no celular Android (<strong>nossacidade.site/pix</strong>).
                  </li>
                  <li>
                    Entre com seu mesmo e-mail e senha do painel <strong>ou</strong> escaneie o QR
                    Code de pareamento ao lado.
                  </li>
                  <li>
                    Toque no botão <strong>&quot;Ativar Baixa Automática&quot;</strong> — pronto!
                  </li>
                </ol>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <a
                    href={PIX_APP_DOWNLOAD_URL}
                    data-testid="master-download-pix-app-btn"
                    className="nl-btn nl-btn-whatsapp"
                  >
                    <Download size={17} aria-hidden="true" />
                    <span>Baixar App NewLauncher PIX (.APK)</span>
                  </a>
                  <span className="nl-helper">
                    Link curto para abrir direto no celular Android:{' '}
                    <code className="nl-mono">{PIX_APP_SHORT_URL}</code>
                  </span>
                </div>
              </div>

              <div
                className="nl-subcard"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 16,
                }}
              >
                <QrCodeSvg
                  value={masterPairingUri}
                  size={148}
                  testId="pix-app-pairing-qr"
                  label="QR Code de pareamento do App NewLauncher PIX Master"
                />
                <div
                  style={{
                    flex: '1 1 190px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <strong>QR Code de Pareamento Instantâneo (Master)</strong>
                  <p className="nl-helper" style={{ margin: 0 }}>
                    {masterPairingUri
                      ? 'Abra o app NewLauncher PIX no celular e toque em "Ler QR Code do Painel" ou copie o código de pareamento abaixo.'
                      : 'Salve a configuração de PIX Master na aba IA & Chave PIX Master para gerar o QR Code de pareamento.'}
                  </p>
                  <button
                    type="button"
                    data-testid="copy-pix-app-pairing-btn"
                    className="nl-btn nl-btn-secondary"
                    disabled={!masterPairingUri}
                    onClick={() => copyText(masterPairingUri, 'Código de Pareamento PIX Master')}
                  >
                    <Copy size={15} aria-hidden="true" />
                    Copiar Código de Pareamento
                  </button>
                </div>
              </div>
            </div>

            <details className="nl-subcard">
              <summary className="nl-details-summary">
                <ChevronDown size={16} aria-hidden="true" className="nl-details-chevron" />
                <span>Bancos suportados nativamente ({SUPPORTED_PIX_BANKS.length} entradas · Modo Universal)</span>
              </summary>
              <div
                data-testid="master-pix-supported-banks"
                className="nl-row"
                style={{ gap: 6, marginTop: 12 }}
              >
                {SUPPORTED_PIX_BANKS.map((bank) => {
                  const isUniversal = bank.includes('Modo Universal');
                  return (
                    <StatusBadge key={bank} tone={isUniversal ? 'success' : 'neutral'}>
                      {bank}
                    </StatusBadge>
                  );
                })}
              </div>
            </details>

            <details data-testid="master-pix-macrodroid-details" className="nl-subcard">
              <summary className="nl-details-summary">
                <ChevronDown size={16} aria-hidden="true" className="nl-details-chevron" />
                <span>Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos</span>
              </summary>

              <div
                style={{
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: '1px solid var(--nl-border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <p className="nl-helper" style={{ margin: 0 }}>
                  Se preferir usar iPhone (Atalhos), MacroDroid ou um gateway comercial próprio,
                  utilize a URL do Webhook e o Token abaixo (método POST com JSON{' '}
                  <code className="nl-mono">{MACRODROID_JSON_BODY}</code>):
                </p>

                <div className="nl-field">
                  <label htmlFor="m-pix-webhook-url" className="nl-label">
                    URL do Webhook Automático PIX Master (MacroDroid / iPhone Atalhos / Gateway)
                  </label>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <input
                      id="m-pix-webhook-url"
                      readOnly
                      className="nl-input nl-mono"
                      style={{ flex: '1 1 220px', minWidth: 0 }}
                      value={webhookLink || '/api/v1/webhooks/pix-master'}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary"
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
                      Token do Webhook (X-Pix-Webhook-Token)
                    </label>
                    <div className="nl-row" style={{ gap: 8 }}>
                      <input
                        id="m-pix-webhook-token"
                        readOnly
                        className="nl-input nl-mono"
                        style={{ flex: '1 1 220px', minWidth: 0 }}
                        value={settings.master_pix_webhook_token}
                      />
                      <button
                        type="button"
                        className="nl-btn nl-btn-secondary"
                        aria-label="Copiar Token do Webhook PIX Master"
                        onClick={() =>
                          copyText(
                            settings.master_pix_webhook_token || '',
                            'Token do Webhook PIX Master',
                          )
                        }
                      >
                        <Copy size={14} aria-hidden="true" /> Copiar
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="nl-field">
                  <label htmlFor="m-pix-macro-json" className="nl-label">
                    Corpo JSON para MacroDroid / iPhone Atalhos
                  </label>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <input
                      id="m-pix-macro-json"
                      readOnly
                      className="nl-input nl-mono"
                      style={{ flex: '1 1 220px', minWidth: 0 }}
                      value={MACRODROID_JSON_BODY}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary"
                      aria-label="Copiar Corpo JSON do Webhook PIX Master"
                      onClick={() =>
                        copyText(MACRODROID_JSON_BODY, 'Corpo JSON do Webhook PIX Master')
                      }
                    >
                      <Copy size={14} aria-hidden="true" /> Copiar
                    </button>
                  </div>
                </div>
              </div>
            </details>
          </section>

          <section
            className="nl-card"
            data-testid="master-downloader-code-card"
            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            <div className="nl-between">
              <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                <h2
                  className="nl-section-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <Hash size={17} aria-hidden="true" style={{ color: 'var(--nl-info)' }} />
                  Código Numérico do Downloader (Instalação Rápida v5.1.0)
                </h2>
                <p className="nl-page-subtitle">
                  Código curto oficial (AFTVnews Downloader) exibido automaticamente para todos os
                  revendedores nos modais de ativação e mensagens de WhatsApp.
                </p>
              </div>
              <StatusBadge tone={installKit?.downloader_short_code ? 'success' : 'neutral'}>
                {installKit?.downloader_short_code
                  ? `Ativo (${installKit.downloader_short_code_source || 'DATABASE'})`
                  : 'Não configurado'}
              </StatusBadge>
            </div>

            <form
              onSubmit={handleSaveDownloaderCode}
              className="nl-grid-2"
              style={{ alignItems: 'start' }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="nl-field">
                  <label htmlFor="m-downloader-code" className="nl-label">
                    Código Numérico do Downloader (4 a 10 dígitos ou vazio)
                  </label>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <input
                      id="m-downloader-code"
                      type="text"
                      inputMode="numeric"
                      className="nl-input nl-mono nl-tabular"
                      style={{ flex: '1 1 180px', minWidth: 0 }}
                      data-testid="master-downloader-code-input"
                      aria-invalid={Boolean(downloaderCodeError)}
                      aria-describedby={
                        downloaderCodeError ? 'm-downloader-code-err' : 'm-downloader-code-help'
                      }
                      placeholder="Ex.: 738492 (deixe vazio para desativar)"
                      value={downloaderCodeInput}
                      onChange={(e) => {
                        setDownloaderCodeInput(e.target.value);
                        if (downloaderCodeError) setDownloaderCodeError(null);
                      }}
                    />
                    <button
                      type="submit"
                      className="nl-btn nl-btn-primary"
                      disabled={savingDownloaderCode}
                      aria-busy={savingDownloaderCode}
                      data-testid="master-downloader-code-save-btn"
                    >
                      <Save size={15} aria-hidden="true" />
                      {savingDownloaderCode ? 'Salvando...' : 'Salvar Código'}
                    </button>
                  </div>
                  {downloaderCodeError ? (
                    <span id="m-downloader-code-err" className="nl-error-text" role="alert">
                      {downloaderCodeError}
                    </span>
                  ) : (
                    <span id="m-downloader-code-help" className="nl-helper">
                      Aponte o encurtador do Downloader para{' '}
                      <code className="nl-mono">
                        {installKit?.short_url || 'https://nossacidade.site/tv'}
                      </code>{' '}
                      (APK v{installKit?.apk_version || '5.1.0'}).
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="nl-label">Prévia ao vivo da mensagem WhatsApp</span>
                <pre
                  className="nl-v51-whatsapp-preview"
                  data-testid="master-downloader-whatsapp-preview"
                  style={{ margin: 0, fontFamily: 'inherit' }}
                >
                  {liveDownloaderWhatsappPreview}
                </pre>
              </div>
            </form>

            <div
              data-testid="master-firevpn-downloader-section"
              className="nl-subcard"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="nl-between">
                <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                  <h3
                    className="nl-section-title"
                    style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                  >
                    <ShieldCheck
                      size={16}
                      aria-hidden="true"
                      style={{ color: 'var(--nl-success)' }}
                    />
                    Código Downloader do Fire VPN (Amazon Fire TV Stick v
                    {installKit?.firevpn_version || '1.0.0'})
                  </h3>
                  <p className="nl-page-subtitle">
                    Código numérico exclusivo para o APK Fire VPN (Sem Launcher), exibido na página{' '}
                    <code className="nl-mono">nossacidade.site/firevpn</code> e na aba Fire TV Stick
                    dos modais.
                  </p>
                </div>
                <StatusBadge tone={installKit?.firevpn_downloader_code ? 'success' : 'neutral'}>
                  {installKit?.firevpn_downloader_code
                    ? `Ativo (${installKit.firevpn_downloader_code_source || 'DATABASE'})`
                    : 'Não configurado'}
                </StatusBadge>
              </div>

              <form
                onSubmit={handleSaveFireVpnDownloaderCode}
                className="nl-grid-2"
                style={{ alignItems: 'start' }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="nl-field">
                    <label htmlFor="m-firevpn-downloader-code" className="nl-label">
                      Código Downloader do Fire VPN (4 a 10 dígitos ou vazio)
                    </label>
                    <div className="nl-row" style={{ gap: 8 }}>
                      <input
                        id="m-firevpn-downloader-code"
                        type="text"
                        inputMode="numeric"
                        className="nl-input nl-mono nl-tabular"
                        style={{ flex: '1 1 180px', minWidth: 0 }}
                        data-testid="master-firevpn-downloader-code-input"
                        aria-invalid={Boolean(fireVpnCodeError)}
                        aria-describedby={
                          fireVpnCodeError
                            ? 'm-firevpn-downloader-code-err'
                            : 'm-firevpn-downloader-code-help'
                        }
                        placeholder="Ex.: 592814 (deixe vazio para usar apenas o link)"
                        value={fireVpnDownloaderCodeInput}
                        onChange={(e) => {
                          setFireVpnDownloaderCodeInput(e.target.value);
                          if (fireVpnCodeError) setFireVpnCodeError(null);
                        }}
                      />
                      <button
                        type="submit"
                        className="nl-btn nl-btn-primary"
                        disabled={savingFireVpnCode}
                        aria-busy={savingFireVpnCode}
                        data-testid="master-firevpn-downloader-code-save-btn"
                      >
                        <Save size={15} aria-hidden="true" />
                        {savingFireVpnCode ? 'Salvando...' : 'Salvar Código Fire VPN'}
                      </button>
                    </div>
                    {fireVpnCodeError ? (
                      <span id="m-firevpn-downloader-code-err" className="nl-error-text" role="alert">
                        {fireVpnCodeError}
                      </span>
                    ) : (
                      <span id="m-firevpn-downloader-code-help" className="nl-helper">
                        Aponte o encurtador do Downloader para{' '}
                        <code className="nl-mono">
                          {installKit?.firevpn_apk_url || 'https://nossacidade.site/firevpn-apk'}
                        </code>{' '}
                        (Fire VPN v{installKit?.firevpn_version || '1.0.0'}).
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span className="nl-label">
                    Prévia ao vivo da mensagem WhatsApp (Fire Stick)
                  </span>
                  <pre
                    className="nl-v51-whatsapp-preview"
                    data-testid="master-firevpn-whatsapp-preview"
                    style={{ margin: 0, fontFamily: 'inherit' }}
                  >
                    {liveFireVpnWhatsappPreview}
                  </pre>
                </div>
              </form>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
};
