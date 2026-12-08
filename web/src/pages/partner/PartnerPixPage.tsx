import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FlaskConical,
  HelpCircle,
  Link2,
  QrCode,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  isUpgradeRequiredError,
  suggestUpgradeItemFromError,
} from '../../api/client';
import { useOptionalAuth } from '../../auth/AuthContext';
import { emitQuotasUpdated } from '../../components/PartnerQuotaBar';
import { QrCodeSvg } from '../../components/QrCodeSvg';
import { isRealPix, isRealWhatsapp } from '../../components/TvLauncherPreview16x9';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  SectionTabs,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import type {
  CustomerItem,
  PartnerQuotaSummary,
  PixConfig,
  PixKeyType,
  PixNotificationTestResponse,
  PixPaymentItem,
  PixPaymentsResponse,
  UpgradeItemCode,
} from '../../types/api';
import { copyTextToClipboard, formatDateTime, parseFiniteNumber } from '../../utils/format';

type PixPageTab = 'pagamentos' | 'config' | 'auto';

const SafeLink: React.FC<{
  to: string;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ to, className, style, children }) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className} style={style}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className} style={style}>
      {children}
    </a>
  );
};

const MACRODROID_JSON_BODY = '{"notification_text": "{not_title} {not_text}"}';
const PIX_APP_DOWNLOAD_URL = '/api/v1/public/pix-app/download';
const PIX_APP_SHORT_URL = 'https://nossacidade.site/pix';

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

function formatAmountPtBr(val: number): string {
  return Number(val || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDueDateBr(raw?: string | null): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function renderSourceBadge(source: PixPaymentItem['source']) {
  if (source === 'WEBHOOK') {
    return (
      <StatusBadge tone="primary">
        <Zap size={11} aria-hidden="true" /> Automático (Banco)
      </StatusBadge>
    );
  }
  if (source === 'MANUAL_CONFIRM') {
    return <StatusBadge tone="success">Manual</StatusBadge>;
  }
  return <StatusBadge tone="neutral">Chave Direta</StatusBadge>;
}

function buildWebhookLinkWithToken(cfg: PixConfig | null): string {
  if (!cfg) return '';
  if (cfg.webhook_url_with_token && cfg.webhook_url_with_token.trim()) {
    return cfg.webhook_url_with_token.trim();
  }
  if (cfg.webhook_url && cfg.webhook_token) {
    const sep = cfg.webhook_url.includes('?') ? '&' : '?';
    return `${cfg.webhook_url}${sep}token=${encodeURIComponent(cfg.webhook_token)}`;
  }
  return cfg.webhook_url || '';
}

function resolvePartnerBaseWebhookUrl(cfg: PixConfig | null): string {
  if (!cfg) return '';
  const candidate = (cfg.webhook_url || cfg.webhook_url_with_token || '').trim();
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

function resolvePartnerWebhookToken(cfg: PixConfig | null): string {
  if (!cfg) return '';
  if (cfg.webhook_token && cfg.webhook_token.trim()) {
    return cfg.webhook_token.trim();
  }
  const rawWithToken = cfg.webhook_url_with_token || '';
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

function buildPartnerPixAppPairingUri(cfg: PixConfig | null, merchantLabel: string): string {
  const webhookUrl = resolvePartnerBaseWebhookUrl(cfg);
  const webhookToken = resolvePartnerWebhookToken(cfg);
  if (!webhookUrl || !webhookToken) return '';
  const candidateLabel = (merchantLabel || cfg?.merchant_name || '').trim();
  const safeLabel =
    candidateLabel && !/NEWLAUNCHER/i.test(candidateLabel) ? candidateLabel : 'Painel Revendedor';
  return `nlpix://pair?url=${encodeURIComponent(webhookUrl)}&token=${encodeURIComponent(webhookToken)}&label=${encodeURIComponent(safeLabel)}&role=PARTNER`;
}

export const PartnerPixPage: React.FC = () => {
  const auth = useOptionalAuth();
  const isMasterOwner = Boolean(auth?.isMaster);
  const [config, setConfig] = useState<PixConfig | null>(null);
  const [paymentsData, setPaymentsData] = useState<PixPaymentsResponse | null>(null);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'CHANGE_CREDITS_1' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [liveArrivalNotice, setLiveArrivalNotice] = useState<string | null>(null);

  // Campos semi-preenchidos e opcionais
  const [enabled, setEnabled] = useState(true);
  const [supportWhatsapp, setSupportWhatsapp] = useState('');
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>('PHONE');
  const [pixKey, setPixKey] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [merchantCity, setMerchantCity] = useState('SAO PAULO');
  const [defaultAmountBrl, setDefaultAmountBrl] = useState('35.00');
  const [showPixOnTv, setShowPixOnTv] = useState(true);
  const [useUniqueCents, setUseUniqueCents] = useState(true);
  const [autoUnlockOnPayment, setAutoUnlockOnPayment] = useState(true);

  // Guia 100% Grátis (Android MacroDroid / iPhone Atalhos) + Simulador ao Vivo
  const [activeTab, setActiveTab] = useState<PixPageTab>('pagamentos');
  const [autoTab, setAutoTab] = useState<'android' | 'iphone'>('android');
  const [simText, setSimText] = useState('Você recebeu um Pix de R$ 35,01 de João Silva');
  const simDirtyRef = useRef(false);
  const [simBusy, setSimBusy] = useState<'dry' | 'real' | null>(null);
  const [simResult, setSimResult] = useState<PixNotificationTestResponse | null>(null);

  // Revisão 1-clique de PIX recebidos sem cliente vinculado (needs_review) e tabela
  const [reviewCustomerMap, setReviewCustomerMap] = useState<Record<string, string>>({});

  // Registrar Pagamento Manual direto (Marcar Cliente como Pago)
  const [manualCustomerId, setManualCustomerId] = useState('');
  const [manualAmount, setManualAmount] = useState('35.00');
  const [manualBusy, setManualBusy] = useState(false);

  // Gerar cobrança rápida
  const [chargeCustomerId, setChargeCustomerId] = useState('');
  const [chargeAmount, setChargeAmount] = useState('35.00');
  const [busyId, setBusyId] = useState<string | null>(null);

  const prevCountsRef = useRef<{ paid: number; pending: number } | null>(null);
  const pixKeyInputRef = useRef<HTMLInputElement | null>(null);
  const waInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<'pix' | 'wa' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, pay, custs, quotaInfo] = await Promise.all([
        apiClient.getPartnerPixConfig(),
        apiClient.getPartnerPayments(),
        apiClient.getPartnerCustomers().catch(() => []),
        apiClient.getPartnerQuotas().catch(() => null),
      ]);
      setConfig(cfg);
      setPaymentsData(pay);
      setCustomers(custs);
      if (quotaInfo) setQuotas(quotaInfo);
      prevCountsRef.current = {
        paid: pay.summary.paid_count,
        pending: pay.summary.pending_count,
      };

      setEnabled(cfg.enabled);
      setSupportWhatsapp(cfg.support_whatsapp || '');
      setPixKeyType(cfg.pix_key_type || 'PHONE');
      setPixKey(cfg.pix_key || '');
      setMerchantName(cfg.merchant_name || '');
      setMerchantCity(cfg.merchant_city || 'SAO PAULO');
      setDefaultAmountBrl(Number(cfg.default_amount_brl || 35).toFixed(2));
      setShowPixOnTv(cfg.show_pix_on_tv !== false);
      setUseUniqueCents(cfg.use_unique_cents !== false);
      setAutoUnlockOnPayment(cfg.auto_unlock_on_payment !== false);

      if (custs.length > 0) {
        setChargeCustomerId((prev) => prev || custs[0].id);
        setManualCustomerId((prev) => {
          const chosenId = prev && custs.some((c) => c.id === prev) ? prev : custs[0].id;
          const chosenCustomer = custs.find((c) => c.id === chosenId) ?? custs[0];
          if (!prev && chosenCustomer) {
            setManualAmount(Number(chosenCustomer.monthly_price_brl ?? cfg.default_amount_brl ?? 35).toFixed(2));
          }
          return chosenId;
        });
        if (!simDirtyRef.current) {
          const first = custs[0];
          const amt =
            typeof first.effective_pix_amount_brl === 'number'
              ? first.effective_pix_amount_brl
              : Number(first.monthly_price_brl ?? 35.01);
          setSimText(`Você recebeu um Pix de R$ ${formatAmountPtBr(amt)} de ${first.name}`);
        }
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar configuração PIX.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-atualização silenciosa a cada 20s para avisar automaticamente quando cair um PIX novo
  useEffect(() => {
    let mounted = true;
    const timer = window.setInterval(() => {
      apiClient
        .getPartnerPayments()
        .then((nextPay) => {
          if (!mounted) return;
          const prev = prevCountsRef.current;
          if (
            prev &&
            (nextPay.summary.paid_count > prev.paid ||
              nextPay.summary.pending_count > prev.pending)
          ) {
            const newPaid = Math.max(0, nextPay.summary.paid_count - prev.paid);
            const newPending = Math.max(0, nextPay.summary.pending_count - prev.pending);
            setLiveArrivalNotice(
              newPaid > 0
                ? `Novo PIX confirmado automaticamente (+${newPaid})! A TV do cliente foi liberada e a lista foi atualizada.`
                : `Novo PIX recebido do banco (+${newPending}) aguardando vínculo rápido abaixo!`,
            );
          }
          prevCountsRef.current = {
            paid: nextPay.summary.paid_count,
            pending: nextPay.summary.pending_count,
          };
          setPaymentsData(nextPay);
        })
        .catch(() => {
          // polling silencioso nunca interrompe o operador
        });
    }, 20_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updatePartnerPixConfig({
        enabled,
        support_whatsapp: supportWhatsapp.trim(),
        pix_key_type: pixKeyType,
        pix_key: pixKey.trim(),
        merchant_name: merchantName.trim(),
        merchant_city: merchantCity.trim() || 'SAO PAULO',
        default_amount_brl: parseFiniteNumber(defaultAmountBrl, 35, { min: 0 }),
        show_pix_on_tv: showPixOnTv,
        use_unique_cents: useUniqueCents,
        auto_unlock_on_payment: autoUnlockOnPayment,
      });
      setConfig(updated);
      emitQuotasUpdated();
      setFeedback('Configuração PIX salva! Seu QR Code PIX e a confirmação automática foram atualizados.');
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        setUpgradeModal({
          open: true,
          reason: err.message,
          defaultItemCode: suggestUpgradeItemFromError(err),
        });
      }
      setError(err instanceof ApiClientError ? err.message : 'Erro ao salvar configuração PIX.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateCharge = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!chargeCustomerId) return;
    setBusyId('charge');
    setError(null);
    try {
      await apiClient.createPartnerCustomerPixCharge(chargeCustomerId, {
        amount_brl: parseFiniteNumber(chargeAmount, 35, { min: 0.01 }),
      });
      setFeedback('Cobrança PIX gerada e registrada na lista abaixo!');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao gerar cobrança PIX.');
    } finally {
      setBusyId(null);
    }
  };

  const handleManualMarkPaid = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!manualCustomerId) return;
    const customer = customers.find((c) => c.id === manualCustomerId);
    const parsedAmount = Number(manualAmount.replace(',', '.'));
    const validAmount =
      Number.isFinite(parsedAmount) && parsedAmount >= 0
        ? parsedAmount
        : Number(customer?.monthly_price_brl ?? config?.default_amount_brl ?? 35);
    setManualBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.markPartnerCustomerPaid(manualCustomerId, {
        amount_brl: validAmount,
        payer_name: customer?.name,
      });
      const nextDate = formatDueDateBr(
        typeof res?.next_due_date === 'string' ? res.next_due_date : null,
      );
      setFeedback(
        nextDate
          ? `Pagamento confirmado para "${customer?.name || 'Cliente'}"! Novo vencimento: ${nextDate}. TV destravada automaticamente.`
          : `Pagamento confirmado para "${customer?.name || 'Cliente'}"! Vencimento renovado em +1 mês e TV destravada automaticamente.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao registrar pagamento manual.');
    } finally {
      setManualBusy(false);
    }
  };

  const handleConfirmPayment = async (paymentId: string, customerId?: string) => {
    setBusyId(paymentId);
    setError(null);
    try {
      await apiClient.confirmPartnerPayment(
        paymentId,
        customerId ? { customer_id: customerId } : undefined,
      );
      setFeedback(
        customerId
          ? 'PIX vinculado ao cliente e confirmado! Vencimento avançado em +1 mês e TV destravada automaticamente.'
          : 'Pagamento confirmado! Vencimento avançado em +1 mês e TV destravada automaticamente.',
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao confirmar pagamento.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSimulateNotification = async (dryRun: boolean) => {
    if (!simText.trim()) return;
    setSimBusy(dryRun ? 'dry' : 'real');
    setError(null);
    setSimResult(null);
    try {
      const res = await apiClient.testPartnerPixNotification({
        notification_text: simText.trim(),
        dry_run: dryRun,
      });
      setSimResult(res);
      if (!dryRun && res.applied) {
        setFeedback(
          res.matched_customer
            ? `Baixa real aplicada para "${res.matched_customer.name}" (+1 mês${res.unlocked_devices_count ? ` • ${res.unlocked_devices_count} TV(s) destravada(s)` : ''})!`
            : 'Notificação registrada na lista de pagamentos abaixo!',
        );
        await load();
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao testar notificação automática de PIX.',
      );
    } finally {
      setSimBusy(null);
    }
  };

  const copyToClipboard = async (value: string, label: string) => {
    const copied = await copyTextToClipboard(value);
    if (copied) {
      setFeedback(`${label} copiado!`);
    } else {
      setError(`Não foi possível copiar ${label.toLowerCase()} automaticamente.`);
    }
  };

  const summary = paymentsData?.summary ?? { paid_count: 0, paid_total_brl: 0, pending_count: 0 };
  const payments = paymentsData?.payments ?? [];

  const needsReviewPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.status === 'PENDING' && p.source === 'WEBHOOK' && !p.customer_id,
      ),
    [payments],
  );

  const readyWebhookLink = buildWebhookLinkWithToken(config);
  const partnerPairingUri = buildPartnerPixAppPairingUri(config, merchantName);
  const hasRealSavedPix = isRealPix(config?.pix_key);
  const hasRealSavedWhatsapp = isRealWhatsapp(config?.support_whatsapp);
  const showSetupWarning = !loading && (!hasRealSavedPix || !hasRealSavedWhatsapp);
  const hasValidSampleQr = Boolean(
    config?.sample_brcode && !/NEWLAUNCHER/i.test(config.sample_brcode),
  );

  useEffect(() => {
    if (activeTab !== 'config' || !pendingFocusRef.current) return;
    const target =
      pendingFocusRef.current === 'pix' ? pixKeyInputRef.current : waInputRef.current;
    pendingFocusRef.current = null;
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    target?.focus();
  }, [activeTab]);

  const focusPixOrWhatsappInput = () => {
    const field: 'pix' | 'wa' = !hasRealSavedPix ? 'pix' : 'wa';
    if (activeTab === 'config') {
      const target = field === 'pix' ? pixKeyInputRef.current : waInputRef.current;
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      target?.focus();
      return;
    }
    pendingFocusRef.current = field;
    setActiveTab('config');
  };

  return (
    <>
      <PageHeader
        title="PIX & Pagamentos Recebidos"
        subtitle="Receba PIX direto na sua conta (sem taxa), reconheça quem pagou pelos centavos e libere a TV automaticamente."
        actions={
          <>
            <SafeLink to="/partner/support" className="nl-btn nl-btn-secondary">
              <HelpCircle size={15} aria-hidden="true" /> Ver tutorial em Ajuda
            </SafeLink>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      {showSetupWarning ? (
        <div
          className="nl-banner nl-banner-warning"
          role="status"
          aria-live="polite"
          data-testid="pix-setup-warning-banner"
          style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
        >
          <div className="nl-row" style={{ gap: 10, flex: '1 1 260px' }}>
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>
              <strong>
                Coloque seu WhatsApp e sua Chave PIX reais para ativar o QR Code na TV dos seus clientes
              </strong>
            </span>
          </div>
          <button
            type="button"
            className="nl-btn nl-btn-primary"
            style={{ minHeight: 44 }}
            data-testid="pix-setup-warning-focus-btn"
            onClick={focusPixOrWhatsappInput}
          >
            Configurar WhatsApp e PIX Agora
          </button>
        </div>
      ) : null}

      {liveArrivalNotice ? (
        <div
          className="nl-banner nl-banner-success"
          role="status"
          aria-live="polite"
          data-testid="pix-live-arrival-banner"
        >
          <BellRing size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{liveArrivalNotice}</span>
        </div>
      ) : null}

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          {feedback}
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !config ? <LoadingBlock /> : null}

      <div className="nl-kpi-grid">
        <KpiCard
          label="Total Recebido (PIX)"
          value={formatBRL(summary.paid_total_brl)}
          hint="Pagamentos confirmados"
          tone="success"
        />
        <KpiCard
          label="Pagamentos Confirmados"
          value={summary.paid_count}
          hint="Mensalidades renovadas"
          tone="primary"
        />
        <KpiCard
          label="Cobranças Pendentes"
          value={summary.pending_count}
          hint={
            needsReviewPayments.length > 0
              ? `${needsReviewPayments.length} aguardando vínculo`
              : 'Aguardando confirmação'
          }
          tone={summary.pending_count > 0 ? 'warning' : 'default'}
        />
      </div>

      <SectionTabs<PixPageTab>
        ariaLabel="Seções de PIX e Pagamentos"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: 'pagamentos',
            label: 'Pagamentos & Baixa Manual',
            icon: <CreditCard size={15} />,
            badge: summary.pending_count > 0 ? summary.pending_count : undefined,
            testId: 'pix-tab-pagamentos',
          },
          {
            id: 'config',
            label: 'Chave PIX & TV',
            icon: <SlidersHorizontal size={15} />,
            badge: showSetupWarning ? 'Pendente' : undefined,
            testId: 'pix-tab-config',
          },
          {
            id: 'auto',
            label: 'Baixa Automática (App PIX)',
            icon: <Smartphone size={15} />,
            testId: 'pix-tab-auto',
          },
        ]}
      />

      {activeTab === 'pagamentos' ? (
        <>
          {/* Alerta de PIX Recebidos do Banco aguardando vínculo 1-clique */}
          {needsReviewPayments.length > 0 ? (
            <section
              className="nl-card"
              data-testid="pix-needs-review-alert"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.55)',
                background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.10), rgba(24, 24, 27, 0.92))',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="nl-row" style={{ gap: 8 }}>
                  <AlertTriangle size={18} aria-hidden="true" style={{ color: '#fbbf24' }} />
                  <div>
                    <h2 style={{ margin: 0, fontSize: 16 }}>
                      {needsReviewPayments.length} PIX recebido(s) do banco aguardando vínculo rápido
                    </h2>
                    <p className="nl-page-subtitle" style={{ marginTop: 2 }}>
                      O valor ou nome veio ambíguo — escolha o cliente abaixo e confirme em 1 clique (+1 mês e destrava TV).
                    </p>
                  </div>
                </div>
                <StatusBadge tone="warning">Revisão 1-Clique</StatusBadge>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {needsReviewPayments.map((p) => {
                  const selectedCustomerId = reviewCustomerMap[p.id] ?? customers[0]?.id ?? '';
                  return (
                    <div
                      key={p.id}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: 'rgba(9, 9, 11, 0.65)',
                        border: '1px solid rgba(245, 158, 11, 0.30)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                          {formatBRL(p.amount_brl)} • {p.payer_name || 'Pagador não informado'}
                        </div>
                        <div className="nl-helper">
                          Recebido em {formatDateTime(p.created_at)} • Cód.{' '}
                          <span className="nl-truncate-mono" title={p.txid}>
                            {p.txid}
                          </span>
                        </div>
                      </div>
                      <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <select
                          aria-label={`Selecionar cliente para PIX ${p.txid}`}
                          className="nl-select"
                          style={{ minWidth: 210 }}
                          value={selectedCustomerId}
                          onChange={(e) =>
                            setReviewCustomerMap((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                        >
                          <option value="">Escolha o cliente...</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-success"
                          disabled={!selectedCustomerId || busyId === p.id}
                          onClick={() => void handleConfirmPayment(p.id, selectedCustomerId)}
                        >
                          <Link2 size={13} aria-hidden="true" />
                          {busyId === p.id ? 'Confirmando...' : 'Vincular e Confirmar (+1 mês)'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Registrar Pagamento Manual (Marcar Cliente como Pago em 1 Clique) */}
          <section
            className="nl-card"
            data-testid="pix-manual-payment-card"
            style={{
              borderColor: 'rgba(16, 185, 129, 0.42)',
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.09), rgba(24, 24, 27, 0.92))',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div className="nl-between" style={{ gap: 8 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle2 size={18} aria-hidden="true" style={{ color: '#34d399' }} />
                  Registrar Pagamento Manual (Marcar Cliente como Pago)
                </h2>
                <p className="nl-page-subtitle" style={{ marginTop: 2 }}>
                  O cliente pagou por fora (dinheiro, transferência ou PIX manual)? Escolha o cliente abaixo e confirme na hora.
                </p>
              </div>
              <StatusBadge tone="success">+1 mês e destrava TV</StatusBadge>
            </div>

            {customers.length === 0 ? (
              <p className="nl-helper" style={{ margin: 0 }}>
                Cadastre pelo menos um cliente em Meus Clientes para registrar pagamentos manuais por aqui.
              </p>
            ) : (
              <form
                onSubmit={(e) => void handleManualMarkPaid(e)}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
                  gap: 12,
                  alignItems: 'end',
                }}
              >
                <div className="nl-field">
                  <label htmlFor="pix-manual-customer" className="nl-label">
                    Escolha o cliente
                  </label>
                  <select
                    id="pix-manual-customer"
                    data-testid="pix-manual-customer-select"
                    className="nl-select"
                    value={manualCustomerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setManualCustomerId(nextId);
                      const found = customers.find((c) => c.id === nextId);
                      if (found) {
                        setManualAmount(Number(found.monthly_price_brl ?? 35).toFixed(2));
                      }
                    }}
                  >
                    <option value="">Selecione um cliente...</option>
                    {customers.map((c) => {
                      const dueDate = formatDueDateBr(c.next_due_date);
                      return (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {dueDate ? ` (Venc. ${dueDate})` : ''} — R${' '}
                          {formatAmountPtBr(Number(c.monthly_price_brl ?? 35))}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="nl-field">
                  <label htmlFor="pix-manual-amount" className="nl-label">
                    Valor recebido (R$)
                  </label>
                  <input
                    id="pix-manual-amount"
                    data-testid="pix-manual-amount-input"
                    className="nl-input"
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                  />
                </div>

                <button
                  type="submit"
                  className="nl-btn nl-btn-success"
                  data-testid="pix-manual-mark-paid-btn"
                  style={{ minHeight: 44 }}
                  disabled={!manualCustomerId || manualBusy}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  {manualBusy ? 'Registrando...' : 'Marcar como Pago (+1 mês)'}
                </button>
              </form>
            )}
          </section>

          {/* Tabela de Pagamentos Recebidos */}
          <section className="nl-card" style={{ padding: 0 }}>
            <div
              className="nl-between"
              style={{ padding: '16px 20px', borderBottom: '1px solid var(--nl-border)', flexWrap: 'wrap', gap: 8 }}
            >
              <h2 style={{ margin: 0, fontSize: 16 }}>Pagamentos Recebidos & Cobranças ({payments.length})</h2>
              <span className="nl-helper" style={{ fontSize: 12 }}>
                Atualização automática ativa (a cada 20s)
              </span>
            </div>

            {payments.length === 0 ? (
              <div style={{ padding: 20 }}>
                <EmptyState
                  title="Nenhum pagamento PIX registrado ainda"
                  description="Quando cair um PIX no seu banco ou você confirmar na aba Clientes, o histórico aparecerá aqui automaticamente."
                />
              </div>
            ) : (
              <div className="nl-table-wrap" style={{ border: 'none', borderRadius: 0 }}>
                <table className="nl-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Cliente / Pagador</th>
                      <th>Valor</th>
                      <th>Origem</th>
                      <th>Status</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => {
                      const needsCustomerLink = p.status === 'PENDING' && !p.customer_id && customers.length > 0;
                      const rowSelectedCustomerId = reviewCustomerMap[p.id] ?? customers[0]?.id ?? '';
                      return (
                        <tr key={p.id}>
                          <td>{formatDateTime(p.paid_at || p.created_at)}</td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{p.customer_name || p.payer_name || 'Cliente'}</div>
                            <span className="nl-truncate-mono nl-helper" title={p.txid}>
                              {p.txid}
                            </span>
                          </td>
                          <td><strong>{formatBRL(p.amount_brl)}</strong></td>
                          <td>{renderSourceBadge(p.source)}</td>
                          <td>
                            <StatusBadge tone={getHealthTone(p.status === 'PAID' ? 'ACTIVE' : p.status)}>
                              {getStatusLabelPt(p.status)}
                            </StatusBadge>
                          </td>
                          <td>
                            {p.status === 'PENDING' ? (
                              <div className="nl-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                {needsCustomerLink ? (
                                  <select
                                    aria-label={`Vincular cliente ao pagamento ${p.txid}`}
                                    data-testid={`table-payment-customer-select-${p.id}`}
                                    className="nl-select"
                                    style={{ minWidth: 170, maxWidth: 220 }}
                                    value={rowSelectedCustomerId}
                                    onChange={(e) =>
                                      setReviewCustomerMap((prev) => ({ ...prev, [p.id]: e.target.value }))
                                    }
                                  >
                                    <option value="">Sem vínculo específico</option>
                                    {customers.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : null}
                                <button
                                  type="button"
                                  className="nl-btn nl-btn-sm nl-btn-success"
                                  data-testid={`table-confirm-payment-btn-${p.id}`}
                                  disabled={busyId === p.id}
                                  onClick={() =>
                                    void handleConfirmPayment(
                                      p.id,
                                      needsCustomerLink && rowSelectedCustomerId
                                        ? rowSelectedCustomerId
                                        : undefined,
                                    )
                                  }
                                >
                                  <CheckCircle2 size={13} aria-hidden="true" /> Confirmar (+1 mês)
                                </button>
                              </div>
                            ) : (
                              <span className="nl-helper">Confirmado</span>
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
        </>
      ) : null}

      {activeTab === 'config' ? (
        <div className="nl-grid-2" style={{ alignItems: 'start' }}>
          {/* Configuração PIX Semi-Preenchida */}
          <form className="nl-card" onSubmit={handleSaveConfig} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-between">
              <h2 style={{ margin: 0, fontSize: 16 }}>Configuração PIX & Atendimento</h2>
              <StatusBadge tone={enabled ? 'success' : 'neutral'}>
                {enabled ? 'Ativo' : 'Desativado'}
              </StatusBadge>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              Ativar cobrança PIX no meu painel
            </label>

            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="pix-wa" className="nl-label">WhatsApp de Atendimento</label>
                <input
                  ref={waInputRef}
                  id="pix-wa"
                  className="nl-input"
                  placeholder="Ex.: (11) 98765-4321"
                  value={supportWhatsapp}
                  onChange={(e) => setSupportWhatsapp(e.target.value)}
                />
              </div>

              <div className="nl-field">
                <label htmlFor="pix-type" className="nl-label">Tipo de Chave PIX</label>
                <select
                  id="pix-type"
                  className="nl-select"
                  value={pixKeyType}
                  onChange={(e) => setPixKeyType(e.target.value as PixKeyType)}
                >
                  <option value="PHONE">Celular</option>
                  <option value="CPF">CPF</option>
                  <option value="CNPJ">CNPJ</option>
                  <option value="EMAIL">E-mail</option>
                  <option value="RANDOM">Chave Aleatória</option>
                </select>
              </div>
            </div>

            <div className="nl-field">
              <label htmlFor="pix-key" className="nl-label">Sua Chave PIX</label>
              <input
                ref={pixKeyInputRef}
                id="pix-key"
                className="nl-input"
                placeholder="Ex.: seu@email.com, CPF ou celular com DDD"
                value={pixKey}
                onChange={(e) => setPixKey(e.target.value)}
              />
            </div>

            <div className="nl-grid-3">
              <div className="nl-field">
                <label htmlFor="pix-merchant" className="nl-label">Nome do Titular</label>
                <input
                  id="pix-merchant"
                  className="nl-input"
                  placeholder="Sua Marca / Nome"
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="pix-city" className="nl-label">Cidade</label>
                <input
                  id="pix-city"
                  className="nl-input"
                  placeholder="SAO PAULO"
                  value={merchantCity}
                  onChange={(e) => setMerchantCity(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="pix-amount" className="nl-label">Valor Padrão (R$)</label>
                <input
                  id="pix-amount"
                  className="nl-input"
                  value={defaultAmountBrl}
                  onChange={(e) => setDefaultAmountBrl(e.target.value)}
                />
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={useUniqueCents}
                onChange={(e) => setUseUniqueCents(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                Usar centavos identificadores automáticos (ex.: R$ 35,01, R$ 35,02) para identificar 100% automático quem pagou em qualquer banco
              </span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showPixOnTv}
                onChange={(e) => setShowPixOnTv(e.target.checked)}
              />
              Mostrar QR Code PIX na tela da TV (Carrossel lateral e tela de bloqueio)
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoUnlockOnPayment}
                onChange={(e) => setAutoUnlockOnPayment(e.target.checked)}
              />
              Destravar TV automaticamente ao confirmar pagamento
            </label>

            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              <Save size={15} aria-hidden="true" /> {saving ? 'Salvando...' : 'Salvar Configuração PIX'}
            </button>
          </form>

          {/* Prévia ao vivo do QR Code PIX real + Link automático avançado / Gerar cobrança */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <section className="nl-card" aria-label="Prévia do QR Code PIX real">
              <div className="nl-between" style={{ marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <QrCode size={17} aria-hidden="true" /> Prévia Real do QR Code PIX
                </h2>
                <StatusBadge tone={hasValidSampleQr ? 'success' : 'neutral'}>
                  {hasValidSampleQr ? 'PIX Válido' : 'Salve sua chave'}
                </StatusBadge>
              </div>

              <div className="nl-row" style={{ alignItems: 'center', gap: 18 }}>
                <QrCodeSvg
                  value={hasValidSampleQr ? config?.sample_brcode || '' : ''}
                  size={156}
                  label="QR Code PIX real para teste no app do banco"
                />
                <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <p style={{ margin: 0, fontSize: 13.5 }}>
                    Aponte a câmera do aplicativo do seu banco agora mesmo para testar o QR Code que aparecerá na TV dos clientes.
                  </p>
                  {hasValidSampleQr && config?.sample_brcode ? (
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      onClick={() => copyToClipboard(config.sample_brcode || '', 'Código PIX Copia e Cola')}
                    >
                      <Copy size={14} aria-hidden="true" /> Copiar Código PIX Copia e Cola
                    </button>
                  ) : (
                    <span className="nl-helper">
                      Informe sua chave PIX ao lado e clique em Salvar para gerar o Código PIX Copia e Cola real.
                    </span>
                  )}
                </div>
              </div>
            </section>

            <section className="nl-card">
              <details>
                <summary
                  style={{
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 14.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    listStyle: 'none',
                  }}
                >
                  <ChevronDown size={16} aria-hidden="true" /> Avançado: Link Automático do Banco & Cobrança Manual (Opcional)
                </summary>

                <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p className="nl-helper" style={{ margin: 0 }}>
                    Se também usar conta comercial com baixa automática (Mercado Pago, Efí, Asaas), informe o link e a chave de segurança abaixo:
                  </p>
                  <div className="nl-field">
                    <label htmlFor="pix-webhook-url" className="nl-label">Link Automático do Banco</label>
                    <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                      <input
                        id="pix-webhook-url"
                        readOnly
                        className="nl-input nl-mono"
                        value={config?.webhook_url || 'Salve a configuração PIX para gerar o link automático'}
                      />
                      {config?.webhook_url ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          aria-label="Copiar Link Automático do Banco"
                          onClick={() => copyToClipboard(config.webhook_url || '', 'Link Automático do Banco')}
                        >
                          <Copy size={14} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {config?.webhook_token ? (
                    <div className="nl-field">
                      <label htmlFor="pix-webhook-token" className="nl-label">Chave de Segurança do Link Automático</label>
                      <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                        <input
                          id="pix-webhook-token"
                          readOnly
                          className="nl-input nl-mono"
                          value={config.webhook_token}
                        />
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          aria-label="Copiar Chave de Segurança do Link Automático"
                          onClick={() => copyToClipboard(config.webhook_token || '', 'Chave de Segurança')}
                        >
                          <Copy size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <form
                    onSubmit={handleGenerateCharge}
                    style={{
                      borderTop: '1px solid var(--nl-border)',
                      paddingTop: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <strong style={{ fontSize: 13.5 }}>Gerar Cobrança PIX para Cliente</strong>
                    <div className="nl-grid-2">
                      <select
                        aria-label="Selecionar cliente para cobrança PIX"
                        className="nl-select"
                        value={chargeCustomerId}
                        onChange={(e) => setChargeCustomerId(e.target.value)}
                      >
                        <option value="">Selecione um cliente...</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label="Valor da cobrança PIX em reais"
                        className="nl-input"
                        value={chargeAmount}
                        onChange={(e) => setChargeAmount(e.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      disabled={!chargeCustomerId || busyId === 'charge'}
                    >
                      <Sparkles size={14} aria-hidden="true" /> Gerar Cobrança PIX Pendente
                    </button>
                  </form>
                </div>
              </details>
            </section>
          </div>
        </div>
      ) : null}

      {activeTab === 'auto' ? (
        <section
          className="nl-card"
          data-testid="pix-free-auto-card"
          style={{
            backgroundColor: '#0D1017',
            backgroundImage:
              'linear-gradient(135deg, rgba(16, 185, 129, 0.11), rgba(12, 92, 171, 0.12) 55%, rgba(6, 7, 11, 0.96))',
            borderColor: 'rgba(16, 185, 129, 0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div className="nl-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ marginBottom: 8 }}>
                <StatusBadge tone="success">RECOMENDADO · TAXA R$ 0,00 · 40+ BANCOS</StatusBadge>
              </div>
              <h2
                style={{
                  margin: 0,
                  fontSize: 18,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: '#FFFFFF',
                }}
              >
                <Smartphone size={19} aria-hidden="true" style={{ color: '#34D399', flexShrink: 0 }} />
                App Próprio NL PIX (1 Botão · Taxa R$ 0,00)
              </h2>
              <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                Aviso Automático de PIX — 100% Grátis: quando cair um PIX no seu banco, seu celular avisa o painel sozinho, renova +1 mês e libera a TV do cliente na hora — sem taxa.
              </p>
            </div>
            <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <SafeLink
                to="/partner/downloads"
                className="nl-btn nl-btn-secondary"
                style={{ minHeight: 44, textDecoration: 'none' }}
              >
                <Download size={14} aria-hidden="true" />
                Central de Downloads
              </SafeLink>
              <a
                href={PIX_APP_SHORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="nl-btn nl-btn-secondary"
                style={{ minHeight: 44 }}
              >
                <ExternalLink size={14} aria-hidden="true" />
                {PIX_APP_SHORT_URL}
              </a>
            </div>
          </div>

          {/* 3 Passos + Download APK + QR Code de Pareamento */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
              gap: 16,
              alignItems: 'stretch',
            }}
          >
            <div
              style={{
                backgroundColor: '#06070B',
                border: '1px solid rgba(255, 255, 255, 0.09)',
                borderRadius: 12,
                padding: 18,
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
                  fontSize: 14,
                  lineHeight: 1.55,
                  color: '#E4E4E7',
                }}
              >
                <li>
                  Baixe e instale o app no celular Android (<strong style={{ color: '#6EE7B7' }}>nossacidade.site/pix</strong>).
                </li>
                <li>
                  Entre com seu mesmo e-mail e senha do painel <strong>ou</strong> escaneie o QR Code de pareamento ao lado.
                </li>
                <li>
                  Toque no botão <strong>&quot;Ativar Baixa Automática&quot;</strong> — pronto!
                </li>
              </ol>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <a
                  href={PIX_APP_DOWNLOAD_URL}
                  data-testid="partner-download-pix-app-btn"
                  className="nl-btn"
                  style={{
                    minHeight: 48,
                    width: '100%',
                    background: 'linear-gradient(135deg, #10B981, #059669)',
                    borderColor: 'rgba(110, 231, 183, 0.48)',
                    color: '#04120C',
                    fontWeight: 800,
                    whiteSpace: 'normal',
                    textAlign: 'center',
                  }}
                >
                  <Download size={17} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span>Baixar App NL PIX (.APK)</span>
                </a>
                <span className="nl-helper" style={{ fontSize: 12.5 }}>
                  Abra no celular Android:{' '}
                  <code className="nl-mono" style={{ color: '#93C5FD' }}>
                    {PIX_APP_SHORT_URL}
                  </code>
                </span>
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#06070B',
                border: '1px solid rgba(56, 189, 248, 0.24)',
                borderRadius: 12,
                padding: 18,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 16,
              }}
            >
              <QrCodeSvg
                value={partnerPairingUri}
                size={148}
                testId="pix-app-pairing-qr"
                label="QR Code de pareamento do App NL PIX"
              />
              <div style={{ flex: '1 1 190px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <strong style={{ fontSize: 14.5, color: '#FFFFFF' }}>
                  QR Code de Pareamento Instantâneo
                </strong>
                <p className="nl-helper" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>
                  {partnerPairingUri
                    ? 'No app do celular, toque em "Ler QR Code do Painel" ou copie o código de pareamento abaixo em 1 clique.'
                    : 'Salve sua chave PIX na aba "Chave PIX & TV" para gerar o QR Code de pareamento automático.'}
                </p>
                {isMasterOwner ? (
                  <p
                    className="nl-helper"
                    data-testid="partner-pix-master-scope-hint"
                    style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: '#93c5fd' }}
                  >
                    Este QR pareia o app NL PIX exclusivamente com sua revenda ({auth?.ownBrandName || 'Minha Revenda'}), separado do PIX Master.
                  </p>
                ) : null}
                <button
                  type="button"
                  data-testid="copy-pix-app-pairing-btn"
                  className="nl-btn nl-btn-secondary"
                  style={{ minHeight: 44 }}
                  disabled={!partnerPairingUri}
                  onClick={() => copyToClipboard(partnerPairingUri, 'Código de Pareamento')}
                >
                  <Copy size={15} aria-hidden="true" />
                  Copiar Código de Pareamento
                </button>
              </div>
            </div>
          </div>

          {/* Lista de bancos recolhida num details limpo */}
          <details
            style={{
              backgroundColor: '#06070B',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: 12,
              padding: '12px 16px',
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: 13.5,
                color: '#D4D4D8',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 32,
                listStyle: 'none',
              }}
            >
              <ChevronDown size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>Bancos suportados nativamente (40+ bancos e Modo Universal)</span>
            </summary>

            <div
              data-testid="partner-pix-supported-banks"
              style={{
                marginTop: 12,
                paddingTop: 12,
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
              }}
            >
              {SUPPORTED_PIX_BANKS.map((bank) => {
                const isUniversal = bank.includes('Modo Universal');
                return (
                  <span
                    key={bank}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: isUniversal ? 700 : 500,
                      backgroundColor: isUniversal
                        ? 'rgba(16, 185, 129, 0.14)'
                        : 'rgba(255, 255, 255, 0.04)',
                      border: isUniversal
                        ? '1px solid rgba(16, 185, 129, 0.36)'
                        : '1px solid rgba(255, 255, 255, 0.1)',
                      color: isUniversal ? '#6EE7B7' : '#D4D4D8',
                    }}
                  >
                    {bank}
                  </span>
                );
              })}
            </div>
          </details>

          {/* Alternativa avançada recolhida por padrão: MacroDroid / iPhone Atalhos */}
          <details
            data-testid="partner-pix-macrodroid-details"
            style={{
              backgroundColor: '#06070B',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: 12,
              padding: '12px 16px',
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: 13.5,
                color: '#D4D4D8',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 32,
                listStyle: 'none',
              }}
            >
              <ChevronDown size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>Alternativa avançada: configurar via MacroDroid ou iPhone Atalhos</span>
            </summary>

            <div
              style={{
                marginTop: 14,
                paddingTop: 14,
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              {/* Link secreto pronto + texto pronto para colar */}
              <div className="nl-grid-2" style={{ gap: 12 }}>
                <div className="nl-field">
                  <label htmlFor="pix-ready-webhook" className="nl-label">
                    1. Link Secreto de Conexão (só clicar em Copiar)
                    <span className="sr-only"> — Seu Link Pronto do Webhook</span>
                  </label>
                  <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      id="pix-ready-webhook"
                      readOnly
                      className="nl-input nl-mono"
                      value={readyWebhookLink || 'Salve sua chave PIX na aba "Chave PIX & TV" para gerar o link pronto'}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-primary"
                      style={{ minHeight: 44 }}
                      disabled={!readyWebhookLink}
                      onClick={() => copyToClipboard(readyWebhookLink, 'Link Secreto')}
                    >
                      <Copy size={14} aria-hidden="true" /> Copiar Link
                    </button>
                  </div>
                </div>

                <div className="nl-field">
                  <label htmlFor="pix-macro-json" className="nl-label">
                    2. Texto Pronto para Colar no Aplicativo
                  </label>
                  <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      id="pix-macro-json"
                      readOnly
                      className="nl-input nl-mono"
                      value={MACRODROID_JSON_BODY}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary"
                      style={{ minHeight: 44 }}
                      onClick={() => copyToClipboard(MACRODROID_JSON_BODY, 'Texto Pronto')}
                    >
                      <Copy size={14} aria-hidden="true" /> Copiar Texto
                    </button>
                  </div>
                  <span className="nl-helper" style={{ fontSize: 12 }}>
                    Não precisa entender esse texto — apenas clique em Copiar e cole no passo 2 do MacroDroid.
                  </span>
                </div>
              </div>

              {/* Abas Android (MacroDroid Grátis) vs iPhone (Atalhos) */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'rgba(13, 16, 23, 0.85)',
                  border: '1px solid rgba(255, 255, 255, 0.10)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div role="tablist" aria-label="Passo a passo por celular" className="nl-row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={autoTab === 'android'}
                    className={`nl-btn ${autoTab === 'android' ? 'nl-btn-success' : 'nl-btn-secondary'}`}
                    style={{ minHeight: 44 }}
                    onClick={() => setAutoTab('android')}
                  >
                    Android (MacroDroid Grátis)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={autoTab === 'iphone'}
                    className={`nl-btn ${autoTab === 'iphone' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                    style={{ minHeight: 44 }}
                    onClick={() => setAutoTab('iphone')}
                  >
                    iPhone (Atalhos)
                  </button>
                </div>

                {autoTab === 'android' ? (
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, lineHeight: 1.5 }}>
                    <li>
                      Abra a <strong>Google Play</strong> no seu celular e baixe o aplicativo grátis <strong>MacroDroid</strong>.
                    </li>
                    <li>
                      Crie uma regra nova: em Gatilho escolha <em>Notificação Recebida</em> e marque o app do seu banco. Em Ação escolha{' '}
                      <em>Solicitação HTTP (POST)</em>, cole o <strong>Link Secreto</strong> copiado acima e cole o{' '}
                      <strong>Texto Pronto</strong> <code className="nl-mono">{MACRODROID_JSON_BODY}</code> no corpo.
                    </li>
                    <li>
                      Salve a regra no celular e clique em <strong>Simular Notificação Agora</strong> abaixo para ver funcionando na hora!
                    </li>
                  </ol>
                ) : (
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, lineHeight: 1.5 }}>
                    <li>
                      Abra o aplicativo <strong>Atalhos</strong> (já vem no iPhone), toque em <em>Automação</em> e depois em <em>Nova Automação</em>.
                    </li>
                    <li>
                      Escolha quando chegar aviso do seu banco e adicione a ação <em>Obter Conteúdo do URL</em> (método{' '}
                      <strong>POST</strong>), colando o <strong>Link Secreto</strong> copiado acima com o campo{' '}
                      <code className="nl-mono">notification_text</code>.
                    </li>
                    <li>
                      Salve a automação e clique em <strong>Simular Notificação Agora</strong> abaixo para testar!
                    </li>
                  </ol>
                )}
              </div>
            </div>
          </details>

          {/* Simulador Ao Vivo */}
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: 'rgba(9, 9, 11, 0.72)',
              border: '1px solid rgba(56, 189, 248, 0.28)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div>
              <div className="nl-row" style={{ gap: 8 }}>
                <FlaskConical size={16} aria-hidden="true" style={{ color: '#38bdf8' }} />
                <strong style={{ fontSize: 14 }}>Testar Agora (Simulação Segura)</strong>
              </div>
              <p className="nl-helper" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                Clique para ver como o sistema reconhece o PIX do seu cliente antes de ativar no celular.
              </p>
            </div>
            <div className="nl-field">
              <label htmlFor="pix-sim-text" className="nl-label">
                Texto da notificação do banco (ex.: Nubank, Inter, Caixa, Itaú, PicPay, Mercado Pago)
              </label>
              <input
                id="pix-sim-text"
                className="nl-input"
                value={simText}
                onChange={(e) => {
                  simDirtyRef.current = true;
                  setSimText(e.target.value);
                }}
              />
            </div>
            <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-primary"
                disabled={Boolean(simBusy) || !simText.trim()}
                onClick={() => void handleSimulateNotification(true)}
              >
                <FlaskConical size={14} aria-hidden="true" />
                {simBusy === 'dry' ? 'Simulando...' : 'Simular Notificação Agora'}
              </button>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-success"
                disabled={Boolean(simBusy) || !simText.trim()}
                onClick={() => void handleSimulateNotification(false)}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                {simBusy === 'real' ? 'Aplicando baixa...' : 'Simular e Dar Baixa Real'}
              </button>
            </div>

            {simResult ? (
              <div
                data-testid="pix-simulator-result"
                className={`nl-banner ${
                  !simResult.parsed.isIncomingPix
                    ? 'nl-banner-warning'
                    : simResult.matched
                      ? 'nl-banner-success'
                      : 'nl-banner-info'
                }`}
                role="status"
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {!simResult.parsed.isIncomingPix ? (
                    <div>
                      <strong>Notificação ignorada com segurança:</strong>{' '}
                      {simResult.parsed.ignoredReason || 'Não é um PIX recebido (ex.: PIX enviado ou propaganda).'}
                    </div>
                  ) : (
                    <>
                      <div>
                        <strong>PIX Recebido lido:</strong>{' '}
                        {typeof simResult.parsed.amountBrl === 'number'
                          ? formatBRL(simResult.parsed.amountBrl)
                          : 'Valor não lido'}{' '}
                        • <strong>Banco:</strong> {simResult.parsed.bankName || 'Detectado'} •{' '}
                        <strong>Pagador:</strong> {simResult.parsed.payerName || 'Não informado'}
                      </div>
                      <div>
                        {simResult.matched && simResult.matched_customer ? (
                          <>
                            <strong>Cliente identificado:</strong> {simResult.matched_customer.name}{' '}
                            <span className="nl-mono">({simResult.match_strategy})</span>
                            {simResult.applied ? ' — Baixa real aplicada (+1 mês e TV destravada)!' : ' — Simulação (sem alterar dados).'}
                          </>
                        ) : (
                          <>
                            <strong>Sem vínculo automático exato ({simResult.match_strategy}):</strong>{' '}
                            ficaria pendente no alerta de Revisão 1-Clique para você confirmar sem risco de baixar cliente errado.
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature="Alteração da Chave PIX na TV"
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
