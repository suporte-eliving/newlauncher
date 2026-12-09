import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Link2,
  Lock,
  Megaphone,
  MessageSquare,
  Monitor,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  isUpgradeRequiredError,
  suggestUpgradeItemFromError,
} from '../../api/client';
import { AiCustomerImportModal } from '../../components/AiCustomerImportModal';
import { CustomerQuickLinkModal } from '../../components/CustomerQuickLinkModal';
import { DeviceDiagnosticsModal } from '../../components/DeviceDiagnosticsModal';
import { DeviceRemoteControlPanel } from '../../components/DeviceRemoteControlPanel';
import { DeviceVisualOverrideModal } from '../../components/DeviceVisualOverrideModal';
import { EnrollmentActivationModal } from '../../components/EnrollmentActivationModal';
import { emitQuotasUpdated, QUOTAS_UPDATED_EVENT } from '../../components/PartnerQuotaBar';
import { QrProvisioningModal } from '../../components/QrProvisioningModal';
import { RemoteAssistModal } from '../../components/RemoteAssistModal';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  ActionMenu,
  EmptyState,
  ErrorBanner,
  getStatusLabelPt,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  type ActionMenuItem,
  type BadgeTone,
} from '../../components/ui';
import type {
  ApplicationItem,
  CustomerDeviceSummary,
  CustomerItem,
  DeviceItem,
  EnrollmentTokenResponse,
  PartnerQuotaSummary,
  RemoteCommandRecord,
  UpgradeItemCode,
} from '../../types/api';
import { copyTextToClipboard } from '../../utils/format';

const MESSAGE_TEMPLATES = [
  {
    label: 'Lembrete de vencimento',
    title: 'Lembrete da sua mensalidade',
    body: 'Olá! Sua mensalidade da TV está próxima do vencimento. Escaneie o QR Code na tela para renovar rapidinho pelo PIX e continuar assistindo sem interrupção.',
    qrMode: 'PIX' as const,
  },
  {
    label: 'Aviso rápido',
    title: 'Aviso importante do suporte',
    body: 'Estamos atualizando nossos canais para deixar sua TV ainda mais rápida e estável. Qualquer dúvida, fale com a gente no WhatsApp.',
    qrMode: 'WHATSAPP' as const,
  },
  {
    label: 'Promoção',
    title: 'Promoção Indique e Ganhe!',
    body: 'Indique um amigo para instalar a TV e ganhe desconto especial na sua próxima mensalidade. Fale no nosso WhatsApp!',
    qrMode: 'WHATSAPP' as const,
  },
];

function getDefaultDueDay(): number {
  return Math.min(28, Math.max(1, new Date().getDate()));
}

function formatDueDateParts(raw?: string | null): { iso: string; full: string; short: string } | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return {
      iso: `${yyyy}-${mm}-${dd}`,
      full: `${dd}/${mm}/${yyyy}`,
      short: `${dd}/${mm}`,
    };
  }
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return null;
  const yyyy = String(parsed.getFullYear());
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const dd = String(parsed.getDate()).padStart(2, '0');
  return {
    iso: `${yyyy}-${mm}-${dd}`,
    full: `${dd}/${mm}/${yyyy}`,
    short: `${dd}/${mm}`,
  };
}

function getDueBadge(c: CustomerItem): { label: string; tone: BadgeTone } {
  const dateParts = formatDueDateParts(c.next_due_date);
  if (dateParts) {
    if (c.due_status === 'OVERDUE') {
      if (typeof c.days_until_due === 'number' && c.days_until_due < 0) {
        return {
          label: `Vencido há ${Math.abs(c.days_until_due)}d • ${dateParts.short}`,
          tone: 'danger',
        };
      }
      return { label: `Vencido • ${dateParts.full}`, tone: 'danger' };
    }
    if (c.due_status === 'DUE_SOON') {
      if (c.days_until_due === 0) {
        return { label: `Vence hoje • ${dateParts.short}`, tone: 'warning' };
      }
      if (typeof c.days_until_due === 'number' && c.days_until_due > 0) {
        return { label: `Vence em ${c.days_until_due}d • ${dateParts.short}`, tone: 'warning' };
      }
      return { label: `Vence em breve • ${dateParts.short}`, tone: 'warning' };
    }
    return { label: `Pago • Próx. ${dateParts.full}`, tone: 'success' };
  }

  const dayLabel = c.billing_due_day ? `Dia ${c.billing_due_day}` : 'Sem dia fixo';
  if (c.due_status === 'OVERDUE') {
    return { label: `Vencido • ${dayLabel}`, tone: 'danger' };
  }
  if (c.due_status === 'DUE_SOON') {
    const days =
      c.days_until_due === 0
        ? 'Vence hoje'
        : typeof c.days_until_due === 'number'
          ? `Vence em ${c.days_until_due}d`
          : 'Vence em breve';
    return { label: `${days} • ${dayLabel}`, tone: 'warning' };
  }
  return { label: `Em dia • ${dayLabel}`, tone: 'success' };
}

function getEditingPaymentStatusSummary(c: CustomerItem): { label: string; tone: BadgeTone } {
  const dateParts = formatDueDateParts(c.next_due_date);
  if (c.due_status === 'OVERDUE') {
    return {
      label: dateParts ? `Pendente / Vencido desde ${dateParts.full}` : 'Pendente / Vencido',
      tone: 'danger',
    };
  }
  if (c.due_status === 'DUE_SOON') {
    if (c.days_until_due === 0) {
      return {
        label: dateParts ? `Pendente / Vence hoje (${dateParts.full})` : 'Pendente / Vence hoje',
        tone: 'warning',
      };
    }
    return {
      label: dateParts ? `Vence em breve (${dateParts.full})` : 'Vence em breve',
      tone: 'warning',
    };
  }
  if (dateParts) {
    return { label: `Pago até ${dateParts.full}`, tone: 'success' };
  }
  return {
    label: c.billing_due_day ? `Em dia (Dia ${c.billing_due_day})` : 'Em dia',
    tone: 'success',
  };
}

type DueFilter = 'ALL' | 'OVERDUE' | 'DUE_SOON' | 'OK';

const INSTALL_GUIDE_STEPS = [
  {
    title: 'Cadastre o cliente aqui',
    description:
      'Clique em Novo Cliente e informe o nome (e o WhatsApp se quiser). Na mesma hora abre o link curto nossacidade.site/CODIGO.',
  },
  {
    title: 'Envie no WhatsApp do cliente',
    description:
      'Clique no botão verde Enviar no WhatsApp. A mensagem já vai escrita em palavras simples para qualquer pessoa entender.',
  },
  {
    title: 'O cliente abre na TV Box e pronto',
    description:
      'Ele digita o link na TV Box, baixa o NewLauncher, coloca os 6 números do código e clica em TV para baixar seus canais sozinho.',
  },
];

function getCustomerQuickLink(c: CustomerItem): { code: string; url: string } | null {
  const code = (c.quick_install_code || '').trim();
  if (!code) return null;
  const url = (c.quick_install_url || '').trim() || `https://nossacidade.site/${code}`;
  return { code, url };
}

export const PartnerCustomersPage: React.FC = () => {
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [dueFilter, setDueFilter] = useState<DueFilter>('ALL');
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [tokenInfo, setTokenInfo] = useState<EnrollmentTokenResponse | null>(null);
  const [tokenCustomerName, setTokenCustomerName] = useState<string | null>(null);
  const [quickLinkTarget, setQuickLinkTarget] = useState<{
    customerId: string;
    customerName: string;
    customerPhone?: string | null;
    quickInstallCode: string;
    quickInstallUrl: string;
    directApkUrl?: string | null;
    shortApkUrl?: string | null;
    isNewlyCreated?: boolean;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Cadastro Inteligente por IA GPT-6 Luna + Modal PIX Upgrade
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    feature?: string;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'AI_30_DAYS' });

  // Modal Criar / Editar Cliente (tudo semi-preenchido!)
  const [formOpen, setFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [billingDueDay, setBillingDueDay] = useState(String(getDefaultDueDay()));
  const [nextDueDateInput, setNextDueDateInput] = useState('');
  const [markAsPaid, setMarkAsPaid] = useState(false);
  const [modalMarkingPaid, setModalMarkingPaid] = useState(false);
  const [modalPaidFeedback, setModalPaidFeedback] = useState<string | null>(null);
  const [monthlyPriceBrl, setMonthlyPriceBrl] = useState('35.00');
  const [showDueDateOnTv, setShowDueDateOnTv] = useState(true);
  const [autoLockOnOverdue, setAutoLockOnOverdue] = useState(false);
  const [tvUsername, setTvUsername] = useState('');
  const [tvPassword, setTvPassword] = useState('');
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [protectedDoc, setProtectedDoc] = useState('');
  const [saving, setSaving] = useState(false);

  // Controle de exibição de senha salva na tabela
  const [revealedPasswordIds, setRevealedPasswordIds] = useState<Record<string, boolean>>({});

  // Modal Mensagem na TV (individual ou broadcast)
  const [messageModal, setMessageModal] = useState<{
    mode: 'device' | 'broadcast';
    deviceId?: string;
    targetLabel: string;
  } | null>(null);
  const [msgTitle, setMsgTitle] = useState(MESSAGE_TEMPLATES[0].title);
  const [msgBody, setMsgBody] = useState(MESSAGE_TEMPLATES[0].body);
  const [msgQrMode, setMsgQrMode] = useState<'WHATSAPP' | 'PIX' | 'NONE'>('PIX');

  // Modal Travar TV
  const [lockTarget, setLockTarget] = useState<{
    deviceId: string;
    customerName: string;
  } | null>(null);
  const [lockMessage, setLockMessage] = useState(
    'Sua mensalidade está pendente. Escaneie o QR Code PIX na tela ou fale no WhatsApp para liberar na hora.',
  );

  // Modal Excluir Cliente
  const [deleteTarget, setDeleteTarget] = useState<CustomerItem | null>(null);
  const [deleteLockDevices, setDeleteLockDevices] = useState(false);

  // Modal Controle Total à Distância da TV Box do Cliente (v4.2) + Modais v4.4.0
  const [remoteTarget, setRemoteTarget] = useState<{
    customer: CustomerItem;
    device: DeviceItem;
  } | null>(null);
  const [remoteApps, setRemoteApps] = useState<ApplicationItem[]>([]);
  const [remoteCommands, setRemoteCommands] = useState<RemoteCommandRecord[]>([]);
  const [overrideDevice, setOverrideDevice] = useState<DeviceItem | null>(null);
  const [diagnosticsDevice, setDiagnosticsDevice] = useState<DeviceItem | null>(null);
  const [remoteAssistTarget, setRemoteAssistTarget] = useState<{
    customer: CustomerItem | null;
    device: DeviceItem;
  } | null>(null);
  const [qrModalState, setQrModalState] = useState<{
    open: boolean;
    customerId: string;
  }>({ open: false, customerId: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [custs, quotaInfo] = await Promise.all([
        apiClient.getPartnerCustomers(),
        apiClient.getPartnerQuotas().catch(() => null),
      ]);
      setCustomers(custs);
      if (quotaInfo) setQuotas(quotaInfo);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar clientes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const onQuotasUpdated = () => {
      void apiClient.getPartnerQuotas().then((q) => {
        if (q) setQuotas(q);
      }).catch(() => {});
    };
    window.addEventListener(QUOTAS_UPDATED_EVENT, onQuotasUpdated);
    return () => window.removeEventListener(QUOTAS_UPDATED_EVENT, onQuotasUpdated);
  }, []);

  const formatPlanError = (err: unknown, fallback: string): string => {
    if (err instanceof ApiClientError) {
      if (err.code === 'TRIAL_EXPIRED') {
        return 'Seu teste grátis de 2 horas terminou. Fale com o administrador para ativar o Plano Revendedor (R$ 100 pagamento único · até 100 clientes).';
      }
      if (err.code === 'PLAN_CLIENT_LIMIT_REACHED') {
        return err.message || 'Limite de clientes do seu plano atingido. Ative o Plano Revendedor (R$ 100 pagamento único · até 100 clientes) com o administrador.';
      }
      return err.message;
    }
    return fallback;
  };

  useEffect(() => {
    void load();
  }, [load]);

  const openNewCustomer = () => {
    setEditingCustomer(null);
    setName('');
    setPhone('');
    setNotes('');
    setBillingDueDay(String(getDefaultDueDay()));
    setNextDueDateInput('');
    setMarkAsPaid(false);
    setModalPaidFeedback(null);
    setMonthlyPriceBrl('35.00');
    setShowDueDateOnTv(true);
    setAutoLockOnOverdue(false);
    setTvUsername('');
    setTvPassword('');
    setProtectedDoc('');
    setShowFormPassword(false);
    setFormOpen(true);
  };

  const openEditCustomer = (c: CustomerItem) => {
    setEditingCustomer(c);
    setName(c.name || '');
    setPhone(c.phone || '');
    setNotes(c.notes || '');
    setBillingDueDay(String(c.billing_due_day ?? getDefaultDueDay()));
    setNextDueDateInput(formatDueDateParts(c.next_due_date)?.iso ?? '');
    setMarkAsPaid(false);
    setModalPaidFeedback(null);
    setMonthlyPriceBrl(Number(c.monthly_price_brl ?? 35).toFixed(2));
    setShowDueDateOnTv(c.show_due_date_on_tv !== false);
    setAutoLockOnOverdue(Boolean(c.auto_lock_on_overdue));
    setTvUsername(c.tv_username || '');
    setTvPassword(c.tv_password || '');
    setProtectedDoc(c.protected_doc || '');
    setShowFormPassword(false);
    setFormOpen(true);
  };

  const handleSaveCustomer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Informe o nome do cliente para salvar.');
      return;
    }
    setSaving(true);
    setError(null);
    setFeedback(null);
    const dueDayNum = Number(billingDueDay);
    const priceNum = Number(monthlyPriceBrl.replace(',', '.'));
    const validPrice = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 35;
    const cleanNextDueDate = nextDueDateInput.trim();
    const payload = {
      name: name.trim(),
      phone: phone.trim() || undefined,
      notes: notes.trim() || undefined,
      billing_due_day:
        Number.isFinite(dueDayNum) && dueDayNum >= 1 && dueDayNum <= 31 ? dueDayNum : undefined,
      ...(cleanNextDueDate ? { next_due_date: cleanNextDueDate } : {}),
      monthly_price_brl: validPrice,
      show_due_date_on_tv: showDueDateOnTv,
      auto_lock_on_overdue: autoLockOnOverdue,
      tv_username: tvUsername.trim() || undefined,
      tv_password: tvPassword.trim() || undefined,
      protected_doc: protectedDoc.trim() || undefined,
      ...(markAsPaid ? { mark_as_paid: true, payment_amount_brl: validPrice } : {}),
    };

    try {
      if (editingCustomer) {
        const updated = await apiClient.updatePartnerCustomer(editingCustomer.id, payload);
        const updatedDate = formatDueDateParts(updated?.next_due_date)?.full;
        setFeedback(
          markAsPaid
            ? updatedDate
              ? `Cliente "${payload.name}" atualizado e marcado como Pago! Novo vencimento: ${updatedDate}.`
              : `Cliente "${payload.name}" atualizado e marcado como Pago (+1 mês)!`
            : `Cliente "${payload.name}" atualizado com sucesso.`,
        );
      } else {
        const created = await apiClient.createPartnerCustomer(payload);
        const createdDate = formatDueDateParts(created?.next_due_date)?.full;
        setFeedback(
          markAsPaid
            ? createdDate
              ? `Cliente "${payload.name}" cadastrado e marcado como Pago! Próximo vencimento: ${createdDate}.`
              : `Cliente "${payload.name}" cadastrado e marcado como Pago (+1 mês)!`
            : `Cliente "${payload.name}" cadastrado com sucesso!`,
        );
        const quickCode = (created?.quick_install_code || '').trim();
        if (quickCode) {
          const quickUrl =
            (created.quick_install_url || '').trim() || `https://nossacidade.site/${quickCode}`;
          setQuickLinkTarget({
            customerId: created.id,
            customerName: created.name || payload.name,
            customerPhone: created.phone ?? payload.phone ?? null,
            quickInstallCode: quickCode,
            quickInstallUrl: quickUrl,
            directApkUrl: created.direct_apk_url ?? `https://nossacidade.site/b/${quickCode}`,
            shortApkUrl: created.short_apk_url ?? 'https://nossacidade.site/tv',
            isNewlyCreated: true,
          });
        }
      }
      setFormOpen(false);
      emitQuotasUpdated();
      await load();
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        setUpgradeModal({
          open: true,
          feature: 'Expansão de Carteira de Clientes',
          reason: err.message,
          defaultItemCode: suggestUpgradeItemFromError(err),
        });
      }
      setError(formatPlanError(err, 'Erro ao salvar cliente.'));
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPaid = async (customer: CustomerItem) => {
    setBusyAction(`paid-${customer.id}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.markPartnerCustomerPaid(customer.id, {
        amount_brl: customer.monthly_price_brl ?? 35,
        payer_name: customer.name,
      });
      const nextDueFormatted = formatDueDateParts(
        typeof res?.next_due_date === 'string' ? res.next_due_date : null,
      )?.full;
      setFeedback(
        nextDueFormatted
          ? `Pagamento confirmado para "${customer.name}"! Novo vencimento: ${nextDueFormatted}. TV destravada automaticamente.`
          : `Pagamento confirmado para "${customer.name}"! Vencimento renovado em +1 mês e TV destravada automaticamente.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao confirmar pagamento PIX.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleModalMarkPaid = async () => {
    if (!editingCustomer) return;
    setModalMarkingPaid(true);
    setError(null);
    setModalPaidFeedback(null);
    const priceNum = Number(monthlyPriceBrl.replace(',', '.'));
    const validPrice = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : (editingCustomer.monthly_price_brl ?? 35);
    const displayName = name.trim() || editingCustomer.name;
    try {
      const res = await apiClient.markPartnerCustomerPaid(editingCustomer.id, {
        amount_brl: validPrice,
        payer_name: displayName,
      });
      const nextDueRaw = typeof res?.next_due_date === 'string' ? res.next_due_date : null;
      const parts = formatDueDateParts(nextDueRaw);
      if (parts) {
        setNextDueDateInput(parts.iso);
      }
      setMarkAsPaid(false);
      setEditingCustomer((prev) =>
        prev
          ? {
              ...prev,
              status: 'ACTIVE',
              next_due_date: nextDueRaw ?? prev.next_due_date,
              due_status: res?.due_status ?? 'OK',
              days_until_due:
                typeof res?.days_until_due === 'number' ? res.days_until_due : prev.days_until_due,
            }
          : null,
      );
      const msg = parts
        ? `Pagamento confirmado para "${displayName}"! Novo vencimento: ${parts.full}.`
        : `Pagamento confirmado para "${displayName}"! Vencimento renovado em +1 mês.`;
      setModalPaidFeedback(msg);
      setFeedback(msg);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao confirmar pagamento.');
    } finally {
      setModalMarkingPaid(false);
    }
  };

  const handleConfirmLock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!lockTarget) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.lockPartnerDevice(lockTarget.deviceId, lockMessage.trim());
      setFeedback(
        `TV Box de "${lockTarget.customerName}" travada com tela de cobrança PIX e WhatsApp.`,
      );
      setLockTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao travar TV Box.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlock = async (deviceId: string, customerName: string) => {
    setBusyAction(`unlock-${deviceId}`);
    setError(null);
    try {
      await apiClient.unlockPartnerDevice(deviceId);
      setFeedback(`TV Box de "${customerName}" destravada imediatamente!`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao destravar TV Box.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickCleanCustomerDevice = async (deviceId: string, customerName: string) => {
    setBusyAction(`clean-${deviceId}`);
    setError(null);
    try {
      await apiClient.sendPartnerDeviceCommand(deviceId, {
        command_type: 'RUN_DEVICE_CLEAN',
        payload: { triggered_from: 'partner_customer_quick_action' },
      });
      setFeedback(
        `Limpeza remota enviada para a TV Box de "${customerName}"! Seu App de TV e os aplicativos essenciais permanecem protegidos.`,
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar limpeza para a TV Box.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!messageModal) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: msgTitle.trim(),
        body: msgBody.trim(),
        show_qr: msgQrMode !== 'NONE',
        qr_mode: msgQrMode,
      };
      if (messageModal.mode === 'broadcast') {
        const res = await apiClient.broadcastPartnerMessage(payload);
        const total = res.sent_devices_count ?? res.sent_count ?? res.devices_count;
        setFeedback(
          typeof total === 'number'
            ? `Mensagem enviada para ${total} TV${total === 1 ? '' : 's'} com sucesso!`
            : 'Mensagem enviada para todas as TVs com sucesso!',
        );
      } else if (messageModal.deviceId) {
        await apiClient.sendPartnerDeviceMessage(messageModal.deviceId, payload);
        setFeedback(`Mensagem exibida na TV de "${messageModal.targetLabel}"!`);
      }
      setMessageModal(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao enviar mensagem para a TV.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.deletePartnerCustomer(deleteTarget.id, deleteLockDevices);
      setFeedback(
        `Cliente "${deleteTarget.name}" excluído${deleteLockDevices ? ' e TV Box travada com segurança' : ''}.`,
      );
      setDeleteTarget(null);
      setDeleteLockDevices(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao excluir cliente.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateToken = async (customerId: string) => {
    setBusyAction(`token-${customerId}`);
    setError(null);
    const targetCustomer = customers.find((c) => c.id === customerId);
    try {
      const res = await apiClient.createEnrollmentToken({
        customer_id: customerId,
        plan_type: 'MONTHLY',
      });
      setTokenCustomerName(targetCustomer?.name ?? null);
      setTokenInfo(res);
    } catch (err) {
      setError(formatPlanError(err, 'Erro ao gerar código de ativação.'));
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = async (text: string, label: string) => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setFeedback(`${label} copiado para a área de transferência.`);
    } else {
      setError(`Não foi possível copiar ${label.toLowerCase()} automaticamente.`);
    }
  };

  const buildDeviceFromCustomerSummary = (
    customer: CustomerItem,
    summaryDevice: CustomerDeviceSummary,
  ): DeviceItem => ({
    id: summaryDevice.id,
    tenant_id: customer.tenant_id,
    customer_id: customer.id,
    customer_name: customer.name,
    customer_tv_username: customer.tv_username ?? null,
    alias: summaryDevice.alias ?? null,
    model: summaryDevice.model,
    local_ip: summaryDevice.local_ip ?? undefined,
    public_ip: summaryDevice.public_ip ?? null,
    online_status: summaryDevice.online_status,
    vpn_status: 'OFF',
    launcher_locked: summaryDevice.launcher_locked,
    lock_message: summaryDevice.lock_message ?? null,
  });

  const openCustomerRemoteControl = async (
    customer: CustomerItem,
    summaryDevice: CustomerDeviceSummary,
  ) => {
    const baseDevice = buildDeviceFromCustomerSummary(customer, summaryDevice);
    setRemoteTarget({ customer, device: baseDevice });
    setRemoteCommands([]);

    const [fullDevice, appList, cmds] = await Promise.all([
      apiClient.getPartnerDevice(summaryDevice.id).catch(() => null),
      apiClient.getPartnerApplications().catch(() => []),
      apiClient.getPartnerDeviceCommands(summaryDevice.id).catch(() => []),
    ]);
    setRemoteApps(appList);
    setRemoteCommands(cmds);
    if (fullDevice && fullDevice.id) {
      setRemoteTarget((prev) =>
        prev && prev.device.id === summaryDevice.id
          ? {
              ...prev,
              device: {
                ...prev.device,
                ...fullDevice,
                customer_id: fullDevice.customer_id ?? customer.id,
                customer_name: fullDevice.customer_name ?? customer.name,
                customer_tv_username: fullDevice.customer_tv_username ?? customer.tv_username ?? null,
              },
            }
          : prev,
      );
    }
  };

  const dueCounts = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let ok = 0;
    for (const c of customers) {
      if (c.due_status === 'OVERDUE') overdue += 1;
      else if (c.due_status === 'DUE_SOON') dueSoon += 1;
      else ok += 1;
    }
    return { all: customers.length, overdue, dueSoon, ok };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const digitsQuery = query.replace(/\D+/g, '');

    return customers.filter((c) => {
      if (dueFilter === 'OVERDUE' && c.due_status !== 'OVERDUE') return false;
      if (dueFilter === 'DUE_SOON' && c.due_status !== 'DUE_SOON') return false;
      if (dueFilter === 'OK' && (c.due_status === 'OVERDUE' || c.due_status === 'DUE_SOON')) {
        return false;
      }

      if (!query) return true;

      const haystack = [
        c.name,
        c.phone,
        c.email,
        c.tv_username,
        c.quick_install_code,
        c.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (haystack.includes(query)) return true;

      if (digitsQuery.length >= 3 && c.phone) {
        return c.phone.replace(/\D+/g, '').includes(digitsQuery);
      }

      return false;
    });
  }, [customers, dueFilter, searchQuery]);

  const hasActiveFilters = dueFilter !== 'ALL' || searchQuery.trim().length > 0;

  const headerMoreItems: ActionMenuItem[] = [
    {
      key: 'refresh',
      label: 'Atualizar lista',
      icon: <RefreshCw size={15} aria-hidden="true" />,
      onClick: () => void load(),
    },
    {
      key: 'broadcast',
      label: 'Enviar Mensagem para Todas as TVs',
      icon: <Megaphone size={15} aria-hidden="true" />,
      onClick: () => {
        setMsgTitle(MESSAGE_TEMPLATES[1].title);
        setMsgBody(MESSAGE_TEMPLATES[1].body);
        setMsgQrMode('WHATSAPP');
        setMessageModal({ mode: 'broadcast', targetLabel: 'Todas as TVs' });
      },
    },
    {
      key: 'qr-bancada',
      label: 'QR Bancada',
      icon: <QrCode size={15} aria-hidden="true" />,
      testId: 'customers-open-qr-provisioning-btn',
      onClick: () => setQrModalState({ open: true, customerId: '' }),
    },
    {
      key: 'downloads',
      label: 'Central de Downloads (APK / Pendrive)',
      icon: <Download size={15} aria-hidden="true" />,
      href: '/partner/downloads',
      dividerBefore: true,
    },
    {
      key: 'help-install',
      label: 'Como instalar no cliente? (Ajuda)',
      icon: <HelpCircle size={15} aria-hidden="true" />,
      testId: 'customers-help-guide-btn',
      onClick: () => setInstallGuideOpen(true),
    },
  ];

  return (
    <>
      <PageHeader
        title="Meus Clientes"
        subtitle="Cadastre clientes, acompanhe vencimentos e envie o link curto de instalação."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-primary" onClick={openNewCustomer}>
              <Plus size={16} aria-hidden="true" /> Novo Cliente
            </button>
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              data-testid="open-ai-import-btn"
              onClick={() => setAiModalOpen(true)}
            >
              <Sparkles size={16} aria-hidden="true" /> Cadastrar com IA (Foto ou Voz)
            </button>
            <ActionMenu
              label="Mais"
              ariaLabel="Mais ações de clientes"
              size="md"
              align="right"
              testId="customers-header-more-menu"
              items={headerMoreItems}
            />
          </>
        }
      />

      {quotas?.ai ? (
        <div
          data-testid="customers-ai-status-banner"
          className="nl-inline-note"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <Sparkles size={14} aria-hidden="true" />
            <span>{quotas.ai.badge_text}</span>
          </span>
          {!quotas.ai.allowed ? (
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-ghost"
              style={{ minHeight: 28, padding: '0 8px', color: 'var(--nl-primary-ring)' }}
              onClick={() =>
                setUpgradeModal({
                  open: true,
                  feature: 'IA GPT-6 Luna',
                  reason: quotas.ai.blocked_reason || quotas.ai.badge_text,
                  defaultItemCode: quotas.is_trial ? 'ACTIVATE_PLAN_100' : 'AI_30_DAYS',
                })
              }
            >
              Liberar
            </button>
          ) : null}
        </div>
      ) : null}

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          {feedback}
        </div>
      ) : null}

      <CustomerQuickLinkModal
        open={Boolean(quickLinkTarget)}
        onClose={() => setQuickLinkTarget(null)}
        customerId={quickLinkTarget?.customerId ?? null}
        customerName={quickLinkTarget?.customerName ?? ''}
        customerPhone={quickLinkTarget?.customerPhone ?? null}
        quickInstallCode={quickLinkTarget?.quickInstallCode ?? ''}
        quickInstallUrl={quickLinkTarget?.quickInstallUrl ?? ''}
        directApkUrl={quickLinkTarget?.directApkUrl ?? null}
        shortApkUrl={quickLinkTarget?.shortApkUrl ?? null}
        isNewlyCreated={quickLinkTarget?.isNewlyCreated}
        onOpenAdvancedToken={
          quickLinkTarget
            ? () => {
                const targetId = quickLinkTarget.customerId;
                setQuickLinkTarget(null);
                void handleGenerateToken(targetId);
              }
            : undefined
        }
      />

      <EnrollmentActivationModal
        open={Boolean(tokenInfo)}
        tokenInfo={tokenInfo}
        customerName={tokenCustomerName}
        onClose={() => {
          setTokenInfo(null);
          setTokenCustomerName(null);
        }}
      />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && customers.length === 0 ? <LoadingBlock /> : null}

      {!loading && customers.length === 0 ? (
        <EmptyState
          title="Nenhum cliente cadastrado"
          description="Clique em Novo Cliente — o formulário já vem semi-preenchido com dia de vencimento e mensalidade R$ 35,00 para facilitar!"
          action={
            <button type="button" className="nl-btn nl-btn-primary" onClick={openNewCustomer}>
              <Plus size={16} aria-hidden="true" /> Cadastrar Primeiro Cliente
            </button>
          }
        />
      ) : null}

      {customers.length > 0 ? (
        <>
          <div
            className="nl-filter-bar"
            style={{ alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
          >
            <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 380, minWidth: 0 }}>
              <label htmlFor="customers-search-input" className="sr-only">
                Buscar cliente por nome, telefone ou login
              </label>
              <Search
                size={15}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--nl-text-subtle)',
                  pointerEvents: 'none',
                }}
              />
              <input
                id="customers-search-input"
                type="search"
                className="nl-input nl-input-compact"
                data-testid="customers-search-input"
                placeholder="Buscar por nome, telefone ou login..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: 34, paddingRight: searchQuery ? 34 : 10 }}
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearchQuery('')}
                  style={{
                    position: 'absolute',
                    right: 6,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 26,
                    height: 26,
                    border: 0,
                    borderRadius: 6,
                    background: 'transparent',
                    color: 'var(--nl-text-muted)',
                    display: 'grid',
                    placeItems: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div
              className="nl-segmented"
              role="group"
              aria-label="Filtrar clientes por situação de vencimento"
              data-testid="customers-due-filter"
            >
              {(
                [
                  { id: 'ALL', label: `Todos (${dueCounts.all})` },
                  {
                    id: 'OVERDUE',
                    label: dueCounts.overdue > 0 ? `Vencidos (${dueCounts.overdue})` : 'Vencidos',
                  },
                  {
                    id: 'DUE_SOON',
                    label:
                      dueCounts.dueSoon > 0
                        ? `Vence em breve (${dueCounts.dueSoon})`
                        : 'Vence em breve',
                  },
                  { id: 'OK', label: 'Em dia' },
                ] as Array<{ id: DueFilter; label: string }>
              ).map((opt) => {
                const active = dueFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`nl-segmented-btn${active ? ' active' : ''}`}
                    aria-pressed={active}
                    data-testid={`customers-filter-${opt.id.toLowerCase()}`}
                    onClick={() => setDueFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredCustomers.length === 0 ? (
            <EmptyState
              title="Nenhum cliente encontrado com esse filtro"
              description="Tente limpar a busca ou voltar para Todos os clientes."
              action={
                hasActiveFilters ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setDueFilter('ALL');
                    }}
                  >
                    Limpar filtros
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="nl-card" style={{ padding: 0 }}>
              <div className="nl-table-wrap">
                <table className="nl-table">
                  <thead>
                    <tr>
                      <th>Cliente</th>
                      <th>Vencimento</th>
                      <th>TV Box</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCustomers.map((c) => {
                      const dueBadge = getDueBadge(c);
                      const primaryDevice = c.devices?.[0] ?? null;
                      const isLocked = Boolean(primaryDevice?.launcher_locked);
                      const revealed = Boolean(revealedPasswordIds[c.id]);
                      const quickLink = getCustomerQuickLink(c);

                      const rowMenuItems: ActionMenuItem[] = [
                        ...(quickLink
                          ? [
                              {
                                key: 'quick-link',
                                group: 'Instalação',
                                label: 'Link do Cliente',
                                icon: <Link2 size={15} aria-hidden="true" />,
                                tone: 'primary' as const,
                                testId: `customer-quick-link-btn-${c.id}`,
                                onClick: () =>
                                  setQuickLinkTarget({
                                    customerId: c.id,
                                    customerName: c.name,
                                    customerPhone: c.phone ?? null,
                                    quickInstallCode: quickLink.code,
                                    quickInstallUrl: quickLink.url,
                                    directApkUrl:
                                      c.direct_apk_url ?? `https://nossacidade.site/b/${quickLink.code}`,
                                    shortApkUrl: c.short_apk_url ?? 'https://nossacidade.site/tv',
                                    isNewlyCreated: false,
                                  }),
                              },
                            ]
                          : []),
                        {
                          key: 'qr-bancada',
                          group: 'Instalação',
                          label: 'QR Bancada',
                          icon: <QrCode size={15} aria-hidden="true" />,
                          testId: `customer-qr-provisioning-btn-${c.id}`,
                          onClick: () => setQrModalState({ open: true, customerId: c.id }),
                        },
                        {
                          key: 'token',
                          group: 'Instalação',
                          label: busyAction === `token-${c.id}` ? 'Gerando...' : 'Código / Token',
                          icon: <KeyRound size={15} aria-hidden="true" />,
                          disabled: busyAction === `token-${c.id}`,
                          onClick: () => void handleGenerateToken(c.id),
                        },
                        ...(primaryDevice
                          ? [
                              {
                                key: 'remote-assist',
                                group: 'TV Box',
                                dividerBefore: true,
                                label: 'Ver Tela',
                                icon: <Monitor size={15} aria-hidden="true" />,
                                testId: `customer-remote-assist-btn-${c.id}`,
                                onClick: () =>
                                  setRemoteAssistTarget({
                                    customer: c,
                                    device: buildDeviceFromCustomerSummary(c, primaryDevice),
                                  }),
                              },
                              {
                                key: 'screen-override',
                                group: 'TV Box',
                                label: 'Tela da TV',
                                icon: <Palette size={15} aria-hidden="true" />,
                                testId: `customer-screen-override-btn-${c.id}`,
                                onClick: () =>
                                  setOverrideDevice(buildDeviceFromCustomerSummary(c, primaryDevice)),
                              },
                              {
                                key: 'diagnostics',
                                group: 'TV Box',
                                label: 'Raio-X',
                                icon: <Activity size={15} aria-hidden="true" />,
                                testId: `customer-diagnostics-btn-${c.id}`,
                                onClick: () =>
                                  setDiagnosticsDevice(
                                    buildDeviceFromCustomerSummary(c, primaryDevice),
                                  ),
                              },
                              {
                                key: 'remote-control',
                                group: 'TV Box',
                                label: 'Controle da TV',
                                icon: <SlidersHorizontal size={15} aria-hidden="true" />,
                                testId: `customer-remote-control-btn-${c.id}`,
                                onClick: () => void openCustomerRemoteControl(c, primaryDevice),
                              },
                              {
                                key: 'clean-tv',
                                group: 'TV Box',
                                label:
                                  busyAction === `clean-${primaryDevice.id}`
                                    ? 'Limpando...'
                                    : 'Limpar TV',
                                icon: <Sparkles size={15} aria-hidden="true" />,
                                disabled: busyAction === `clean-${primaryDevice.id}`,
                                testId: `customer-clean-tv-btn-${c.id}`,
                                onClick: () =>
                                  void handleQuickCleanCustomerDevice(primaryDevice.id, c.name),
                              },
                              {
                                key: 'message-tv',
                                group: 'TV Box',
                                label: 'Mensagem na TV',
                                icon: <MessageSquare size={15} aria-hidden="true" />,
                                onClick: () => {
                                  setMsgTitle(MESSAGE_TEMPLATES[0].title);
                                  setMsgBody(MESSAGE_TEMPLATES[0].body);
                                  setMsgQrMode('PIX');
                                  setMessageModal({
                                    mode: 'device',
                                    deviceId: primaryDevice.id,
                                    targetLabel: c.name,
                                  });
                                },
                              },
                              isLocked
                                ? {
                                    key: 'unlock-tv',
                                    group: 'TV Box',
                                    label: 'Destravar TV',
                                    icon: <Unlock size={15} aria-hidden="true" />,
                                    tone: 'success' as const,
                                    disabled: busyAction === `unlock-${primaryDevice.id}`,
                                    onClick: () => void handleUnlock(primaryDevice.id, c.name),
                                  }
                                : {
                                    key: 'lock-tv',
                                    group: 'TV Box',
                                    label: 'Travar TV',
                                    icon: <Lock size={15} aria-hidden="true" />,
                                    tone: 'warning' as const,
                                    onClick: () =>
                                      setLockTarget({
                                        deviceId: primaryDevice.id,
                                        customerName: c.name,
                                      }),
                                  },
                            ]
                          : []),
                        {
                          key: 'delete',
                          label: 'Excluir',
                          icon: <Trash2 size={15} aria-hidden="true" />,
                          dividerBefore: true,
                          tone: 'danger',
                          onClick: () => {
                            setDeleteTarget(c);
                            setDeleteLockDevices(false);
                          },
                        },
                      ];

                      return (
                        <tr key={c.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{c.name}</div>
                            <div className="nl-helper">{c.phone || c.email || 'Sem telefone'}</div>
                            {quickLink ? (
                              <button
                                type="button"
                                className="nl-link-pill"
                                data-testid={`customer-quick-link-pill-${c.id}`}
                                title={`Abrir link curto ${quickLink.url}`}
                                style={{ marginTop: 6 }}
                                onClick={() =>
                                  setQuickLinkTarget({
                                    customerId: c.id,
                                    customerName: c.name,
                                    customerPhone: c.phone ?? null,
                                    quickInstallCode: quickLink.code,
                                    quickInstallUrl: quickLink.url,
                                    directApkUrl:
                                      c.direct_apk_url ?? `https://nossacidade.site/b/${quickLink.code}`,
                                    shortApkUrl: c.short_apk_url ?? 'https://nossacidade.site/tv',
                                    isNewlyCreated: false,
                                  })
                                }
                              >
                                <Link2 size={12} aria-hidden="true" />
                                <span
                                  style={{
                                    fontFamily: 'var(--nl-font-mono)',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  nossacidade.site/{quickLink.code}
                                </span>
                              </button>
                            ) : null}
                            {c.notes ? (
                              <div className="nl-helper" style={{ marginTop: 4 }}>
                                {c.notes}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <div className="nl-row" style={{ gap: 6 }}>
                              <StatusBadge tone={dueBadge.tone}>
                                <Calendar size={11} aria-hidden="true" /> {dueBadge.label}
                              </StatusBadge>
                            </div>
                            <div className="nl-helper" style={{ marginTop: 4 }}>
                              R${' '}
                              {Number(c.monthly_price_brl ?? 35).toLocaleString('pt-BR', {
                                minimumFractionDigits: 2,
                              })}
                              /mês
                              {c.show_due_date_on_tv !== false
                                ? ' • Visível na TV'
                                : ' • Oculto na TV'}
                            </div>
                            {typeof c.effective_pix_amount_brl === 'number' &&
                            Math.abs(
                              c.effective_pix_amount_brl - Number(c.monthly_price_brl ?? 35),
                            ) >= 0.005 ? (
                              <div
                                className="nl-helper"
                                style={{ marginTop: 2, color: '#34d399', fontWeight: 600 }}
                              >
                                PIX TV: R${' '}
                                {c.effective_pix_amount_brl.toLocaleString('pt-BR', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <div className="nl-row" style={{ gap: 6 }}>
                              {primaryDevice ? (
                                <StatusBadge tone={isLocked ? 'danger' : 'success'}>
                                  {isLocked ? 'TV Travada' : 'TV Ativa'}
                                </StatusBadge>
                              ) : c.last_download_ip ? (
                                <StatusBadge tone="primary">
                                  APK baixado • IP {c.last_download_ip}
                                </StatusBadge>
                              ) : (
                                <StatusBadge tone="neutral">Sem TV vinculada</StatusBadge>
                              )}
                              {c.tv_username || c.has_protected_data ? (
                                <StatusBadge tone="primary">
                                  <Shield size={11} aria-hidden="true" /> Protegido
                                </StatusBadge>
                              ) : null}
                            </div>
                            {primaryDevice ? (
                              <div
                                className="nl-helper nl-mono"
                                style={{ marginTop: 4, fontSize: 11.5 }}
                              >
                                ID #{primaryDevice.id.slice(0, 8)}
                                {primaryDevice.public_ip || primaryDevice.local_ip
                                  ? ` • IP ${primaryDevice.public_ip || primaryDevice.local_ip}`
                                  : ''}
                              </div>
                            ) : null}
                            {c.tv_username || c.tv_password ? (
                              <div
                                className="nl-row"
                                style={{ gap: 6, marginTop: 6, fontSize: 12 }}
                              >
                                <span className="nl-mono">
                                  {c.tv_username || '—'} / {revealed ? c.tv_password || '—' : '••••••'}
                                </span>
                                {c.tv_password ? (
                                  <>
                                    <button
                                      type="button"
                                      className="nl-btn nl-btn-sm nl-btn-secondary"
                                      style={{ minHeight: 28, padding: '0 8px' }}
                                      aria-label={
                                        revealed
                                          ? 'Ocultar senha do cliente'
                                          : 'Mostrar senha do cliente'
                                      }
                                      onClick={() =>
                                        setRevealedPasswordIds((prev) => ({
                                          ...prev,
                                          [c.id]: !prev[c.id],
                                        }))
                                      }
                                    >
                                      {revealed ? (
                                        <EyeOff size={12} aria-hidden="true" />
                                      ) : (
                                        <Eye size={12} aria-hidden="true" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      className="nl-btn nl-btn-sm nl-btn-secondary"
                                      style={{ minHeight: 28, padding: '0 8px' }}
                                      aria-label="Copiar senha do cliente"
                                      onClick={() => copyText(c.tv_password || '', 'Senha do cliente')}
                                    >
                                      <Copy size={12} aria-hidden="true" />
                                    </button>
                                  </>
                                ) : null}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-success"
                                disabled={busyAction === `paid-${c.id}`}
                                onClick={() => void handleMarkPaid(c)}
                              >
                                <CheckCircle2 size={13} aria-hidden="true" /> Confirmar PIX (+1 mês)
                              </button>
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-secondary"
                                onClick={() => openEditCustomer(c)}
                              >
                                <Edit3 size={13} aria-hidden="true" /> Editar
                              </button>
                              <ActionMenu
                                label="Mais"
                                ariaLabel={`Mais ações para ${c.name}`}
                                align="right"
                                testId={`customer-more-actions-${c.id}`}
                                items={rowMenuItems}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : null}

      <Modal
        open={installGuideOpen}
        title="Como o cliente instala a TV em 3 passos simples"
        subtitle="Sem técnico na casa do cliente e sem computador — basta enviar o link no WhatsApp."
        size="md"
        onClose={() => setInstallGuideOpen(false)}
      >
        <div
          data-testid="customers-help-guide-btn-modal"
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <div
            style={{
              borderRadius: 14,
              overflow: 'hidden',
              border: '1px solid var(--nl-border)',
              background: 'rgba(9, 9, 11, 0.6)',
            }}
          >
            <img
              src="/guides/guide-step3-tvbox-install.jpg"
              alt="Passo a passo para o cliente instalar o NewLauncher na TV Box"
              loading="lazy"
              style={{
                width: '100%',
                maxHeight: 260,
                objectFit: 'cover',
                display: 'block',
              }}
            />
          </div>

          <ol
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {INSTALL_GUIDE_STEPS.map((step, index) => (
              <li
                key={step.title}
                className="nl-subcard"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                }}
              >
                <span
                  aria-hidden="true"
                  className="nl-tabular"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 999,
                    background: 'rgba(12, 92, 171, 0.28)',
                    border: '1px solid rgba(59, 130, 246, 0.45)',
                    color: '#93c5fd',
                    fontSize: 13,
                    fontWeight: 700,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  {index + 1}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--nl-text)' }}>
                    {step.title}
                  </div>
                  <p
                    style={{
                      margin: '3px 0 0',
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      color: 'var(--nl-text-muted)',
                    }}
                  >
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className="nl-banner nl-banner-success" role="note">
            <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              Você pode abrir o link de qualquer cliente novamente clicando no link curto ou em
              Mais &gt; Link do Cliente.
            </div>
          </div>

          <div className="nl-modal-actions" style={{ marginTop: 2 }}>
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              onClick={() => setInstallGuideOpen(false)}
            >
              Entendi, fechar
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Novo / Editar Cliente (Semi-Preenchido) */}
      <Modal
        open={formOpen}
        size="lg"
        title={editingCustomer ? `Editar Cliente — ${editingCustomer.name}` : 'Novo Cliente (Semi-Preenchido)'}
        subtitle="Preencha apenas o que quiser e clique em Salvar. Campos extras são 100% opcionais."
        onClose={() => setFormOpen(false)}
      >
        <form
          onSubmit={handleSaveCustomer}
          autoComplete="off"
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14.5 }}>1. Dados Básicos</h3>
            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="c-name" className="nl-label">Nome do cliente</label>
                <input id="c-name" required className="nl-input" placeholder="Ex.: João da Silva" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="nl-field">
                <label htmlFor="c-phone" className="nl-label">Telefone / WhatsApp (opcional)</label>
                <input id="c-phone" className="nl-input" placeholder="Ex.: (11) 98765-4321" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
            </div>
            <div className="nl-field">
              <label htmlFor="c-notes" className="nl-label">Observação (opcional)</label>
              <input id="c-notes" className="nl-input" placeholder="Ex.: TV da sala — gosta de futebol" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </section>

          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14.5 }}>2. Mensalidade &amp; Situação do Pagamento</h3>
            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="c-due-day" className="nl-label">Dia de vencimento todo mês (1 a 28)</label>
                <input
                  id="c-due-day"
                  type="number"
                  min={1}
                  max={31}
                  className="nl-input"
                  value={billingDueDay}
                  onChange={(e) => setBillingDueDay(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="c-price" className="nl-label">Valor mensal (R$)</label>
                <input
                  id="c-price"
                  className="nl-input"
                  value={monthlyPriceBrl}
                  onChange={(e) => setMonthlyPriceBrl(e.target.value)}
                />
              </div>
            </div>

            <div
              data-testid="customer-payment-status-section"
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                border: '1px solid rgba(16, 185, 129, 0.35)',
                background: 'rgba(16, 185, 129, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div className="nl-between" style={{ gap: 8 }}>
                <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                  Situação do Pagamento
                </strong>
                {editingCustomer ? (
                  <StatusBadge tone={getEditingPaymentStatusSummary(editingCustomer).tone}>
                    <Calendar size={11} aria-hidden="true" />{' '}
                    {getEditingPaymentStatusSummary(editingCustomer).label}
                  </StatusBadge>
                ) : null}
              </div>

              {editingCustomer ? (
                <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span className="nl-helper" style={{ margin: 0 }}>
                    Se o cliente pagou agora, confirme em 1 clique para avançar +1 mês e destravar a TV.
                  </span>
                  <button
                    type="button"
                    className="nl-btn nl-btn-success"
                    data-testid="modal-mark-paid-btn"
                    style={{ minHeight: 44 }}
                    disabled={modalMarkingPaid || saving}
                    onClick={() => void handleModalMarkPaid()}
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    {modalMarkingPaid ? 'Confirmando...' : 'Marcar como Pago (+1 mês)'}
                  </button>
                </div>
              ) : null}

              {modalPaidFeedback ? (
                <div
                  className="nl-banner nl-banner-success"
                  role="status"
                  data-testid="modal-mark-paid-feedback"
                  style={{ padding: '8px 12px', fontSize: 12.5 }}
                >
                  {modalPaidFeedback}
                </div>
              ) : null}

              <label
                htmlFor="c-mark-as-paid"
                style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
              >
                <input
                  id="c-mark-as-paid"
                  data-testid="customer-mark-as-paid-checkbox"
                  type="checkbox"
                  checked={markAsPaid}
                  onChange={(e) => setMarkAsPaid(e.target.checked)}
                />
                <span>Cliente já pagou este mês (Marcar como Pago / +1 mês)</span>
              </label>

              <div className="nl-field">
                <label htmlFor="c-next-due-date" className="nl-label">
                  Próxima data de vencimento (opcional)
                </label>
                <input
                  id="c-next-due-date"
                  data-testid="customer-next-due-date-input"
                  type="date"
                  className="nl-input"
                  value={nextDueDateInput}
                  onChange={(e) => setNextDueDateInput(e.target.value)}
                />
                <span className="nl-helper">
                  Deixe em branco para calcular automaticamente pelo dia de vencimento, ou escolha a data exata se preferir ajustar manualmente.
                </span>
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showDueDateOnTv}
                onChange={(e) => setShowDueDateOnTv(e.target.checked)}
              />
              Mostrar dia de vencimento no topo da TV do cliente
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoLockOnOverdue}
                onChange={(e) => setAutoLockOnOverdue(e.target.checked)}
              />
              Sugerir trava automática quando a mensalidade vencer (opcional)
            </label>
          </section>

          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14.5 }}>
              3. Login do App de TV (Opcional)
            </h3>
            <div className="nl-grid-3">
              <div className="nl-field">
                <label htmlFor="c-tv-user" className="nl-label">Usuário do app de TV</label>
                <input
                  id="c-tv-user"
                  name="nl_tv_app_username"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="nl-input"
                  placeholder="Ex.: joao123"
                  value={tvUsername}
                  onChange={(e) => setTvUsername(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="c-tv-pass" className="nl-label">Senha do app de TV</label>
                <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <input
                    id="c-tv-pass"
                    name="nl_tv_app_password"
                    autoComplete="new-password"
                    type={showFormPassword ? 'text' : 'password'}
                    className="nl-input"
                    placeholder="Opcional"
                    value={tvPassword}
                    onChange={(e) => setTvPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    aria-label={showFormPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    onClick={() => setShowFormPassword((v) => !v)}
                  >
                    {showFormPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                  </button>
                  {tvPassword ? (
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      aria-label="Copiar senha"
                      onClick={() => copyText(tvPassword, 'Senha')}
                    >
                      <Copy size={15} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="nl-field">
                <label htmlFor="c-doc" className="nl-label">CPF / Documento protegido</label>
                <input
                  id="c-doc"
                  name="nl_protected_doc"
                  autoComplete="off"
                  className="nl-input"
                  placeholder="Opcional"
                  value={protectedDoc}
                  onChange={(e) => setProtectedDoc(e.target.value)}
                />
              </div>
            </div>
          </section>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setFormOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              {saving ? 'Salvando...' : editingCustomer ? 'Salvar Alterações' : 'Salvar Cliente'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Mensagem na TV (Individual ou Broadcast) */}
      <Modal
        open={Boolean(messageModal)}
        title={`Mensagem na TV — ${messageModal?.targetLabel ?? ''}`}
        subtitle="Escolha um modelo pronto ou personalize o texto que aparecerá na tela da TV."
        onClose={() => setMessageModal(null)}
      >
        <form onSubmit={handleSendMessage} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-row" style={{ gap: 6 }}>
            {MESSAGE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                onClick={() => {
                  setMsgTitle(tpl.title);
                  setMsgBody(tpl.body);
                  setMsgQrMode(tpl.qrMode);
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <div className="nl-field">
            <label htmlFor="msg-title" className="nl-label">Título da mensagem</label>
            <input id="msg-title" required className="nl-input" value={msgTitle} onChange={(e) => setMsgTitle(e.target.value)} />
          </div>

          <div className="nl-field">
            <label htmlFor="msg-body" className="nl-label">Texto exibido na TV</label>
            <textarea id="msg-body" required className="nl-textarea" value={msgBody} onChange={(e) => setMsgBody(e.target.value)} />
          </div>

          <div className="nl-field">
            <label htmlFor="msg-qr" className="nl-label">Incluir QR Code na mensagem</label>
            <select
              id="msg-qr"
              className="nl-select"
              value={msgQrMode}
              onChange={(e) => setMsgQrMode(e.target.value as 'WHATSAPP' | 'PIX' | 'NONE')}
            >
              <option value="PIX">QR Code PIX (Pagamento rápido)</option>
              <option value="WHATSAPP">QR Code WhatsApp (Atendimento)</option>
              <option value="NONE">Sem QR Code (somente texto)</option>
            </select>
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setMessageModal(null)}>
              Cancelar
            </button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              {saving ? 'Enviando...' : 'Enviar Mensagem na TV'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Travar TV */}
      <Modal
        open={Boolean(lockTarget)}
        title={`Travar TV Box — ${lockTarget?.customerName ?? ''}`}
        subtitle="Bloqueia a tela inicial exibindo aviso, QR Code PIX e WhatsApp (o Wi-Fi continua funcionando normalmente)."
        onClose={() => setLockTarget(null)}
      >
        <form onSubmit={handleConfirmLock} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="lock-msg" className="nl-label">Mensagem exibida na tela bloqueada</label>
            <textarea
              id="lock-msg"
              required
              className="nl-textarea"
              value={lockMessage}
              onChange={(e) => setLockMessage(e.target.value)}
            />
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setLockTarget(null)}>
              Cancelar
            </button>
            <button type="submit" className="nl-btn nl-btn-danger" disabled={saving}>
              <Lock size={15} aria-hidden="true" /> {saving ? 'Travando...' : 'Confirmar Trava da TV'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Excluir Cliente */}
      <Modal
        open={Boolean(deleteTarget)}
        title={`Excluir Cliente — ${deleteTarget?.name ?? ''}`}
        subtitle="Esta ação remove o cadastro deste cliente do seu painel."
        onClose={() => setDeleteTarget(null)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-banner nl-banner-warning">
            Confirme se deseja excluir <strong>{deleteTarget?.name}</strong>. Os registros de auditoria são preservados com segurança.
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={deleteLockDevices}
              onChange={(e) => setDeleteLockDevices(e.target.checked)}
            />
            Travar também a TV Box deste cliente ao excluir
          </label>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="nl-btn nl-btn-danger"
              disabled={saving}
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2 size={15} aria-hidden="true" /> {saving ? 'Excluindo...' : 'Confirmar Exclusão'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Controle Total à Distância da TV Box do Cliente (v4.2) */}
      <Modal
        open={Boolean(remoteTarget)}
        size="lg"
        title={`Controle da TV Box — ${remoteTarget?.customer.name ?? ''}`}
        subtitle={`Aparelho: ${remoteTarget?.device.alias || remoteTarget?.device.model || ''}`}
        onClose={() => setRemoteTarget(null)}
      >
        {remoteTarget ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <DeviceRemoteControlPanel
              device={remoteTarget.device}
              customers={customers}
              apps={remoteApps}
              scope="partner"
              showLinkCustomer
              onOpenRemoteAssist={(dev) => {
                const cust = remoteTarget.customer;
                setRemoteTarget(null);
                setRemoteAssistTarget({ customer: cust, device: dev });
              }}
              onDeviceUpdated={async (updated) => {
                if (updated && updated.id) {
                  setRemoteTarget((prev) =>
                    prev ? { ...prev, device: { ...prev.device, ...updated } } : null,
                  );
                }
                await load();
              }}
              onCommandSent={async ({ commandType, feedback: fb, response }) => {
                setFeedback(fb);
                const list = await apiClient
                  .getPartnerDeviceCommands(remoteTarget.device.id)
                  .catch(() => []);
                if (list.length > 0) {
                  setRemoteCommands(list);
                } else {
                  setRemoteCommands((prev) => [
                    {
                      id: String(response?.command_id || response?.id || `local-${Date.now()}`),
                      device_id: remoteTarget.device.id,
                      command_type: response?.command_type || commandType,
                      nonce: response?.nonce,
                      status: response?.status || 'PENDING',
                      created_at: new Date().toISOString(),
                    },
                    ...prev,
                  ]);
                }
              }}
            />

            {remoteCommands.length > 0 ? (
              <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12 }}>
                <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>Comandos recentes desta TV Box</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {remoteCommands.slice(0, 5).map((cmd) => {
                    const resultMessage =
                      typeof cmd.result?.message === 'string' && cmd.result.message.trim()
                        ? cmd.result.message.trim()
                        : null;
                    return (
                      <div
                        key={cmd.id}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--nl-border)',
                          fontSize: 12.5,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <div className="nl-between">
                          <span className="nl-mono">{cmd.command_type}</span>
                          <StatusBadge tone={cmd.status === 'EXECUTED' ? 'success' : cmd.status === 'FAILED' ? 'danger' : 'warning'}>
                            {cmd.status === 'EXECUTED' ? 'Executado' : getStatusLabelPt(cmd.status)}
                          </StatusBadge>
                        </div>
                        {resultMessage ? (
                          <span className="nl-helper" style={{ fontSize: 12 }}>
                            {resultMessage}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <AiCustomerImportModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        quotas={quotas}
        onFallbackManual={() => openNewCustomer()}
        onImported={(count) => {
          setFeedback(
            count === 1
              ? '1 cliente cadastrado com IA GPT-6 Luna com sucesso!'
              : `${count} clientes cadastrados em lote com IA GPT-6 Luna com sucesso!`,
          );
          void load();
        }}
        onRequestUpgrade={(itemCode, reason) => {
          setAiModalOpen(false);
          setUpgradeModal({
            open: true,
            feature: 'Cadastro Inteligente por IA GPT-6 Luna',
            reason,
            defaultItemCode: itemCode,
          });
        }}
      />

      <DeviceVisualOverrideModal
        device={overrideDevice}
        scope="partner"
        onClose={() => setOverrideDevice(null)}
        onSaved={() => void load()}
      />

      <DeviceDiagnosticsModal
        device={diagnosticsDevice}
        scope="partner"
        onClose={() => setDiagnosticsDevice(null)}
        onActionCompleted={() => void load()}
        onOpenRemoteAssist={(dev) => {
          const matchedCust = customers.find((c) => c.id === dev.customer_id) ?? null;
          setRemoteAssistTarget({ customer: matchedCust, device: dev });
        }}
      />

      <RemoteAssistModal
        device={remoteAssistTarget?.device ?? null}
        customer={remoteAssistTarget?.customer ?? null}
        scope="partner"
        onClose={() => setRemoteAssistTarget(null)}
        onActionCompleted={() => void load()}
      />

      <QrProvisioningModal
        open={qrModalState.open}
        scope="partner"
        customers={customers}
        initialCustomerId={qrModalState.customerId}
        onClose={() => setQrModalState({ open: false, customerId: '' })}
      />

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature={upgradeModal.feature}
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
