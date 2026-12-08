import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Download,
  KeyRound,
  LayoutGrid,
  List,
  MessageSquare,
  Monitor,
  Palette,
  QrCode,
  RefreshCw,
  Repeat,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  isUpgradeRequiredError,
  suggestUpgradeItemFromError,
} from '../../api/client';
import { DeviceCleanHistoryModal } from '../../components/DeviceCleanHistoryModal';
import { DeviceDiagnosticsModal } from '../../components/DeviceDiagnosticsModal';
import { DeviceGalleryCard } from '../../components/DeviceGalleryCard';
import {
  DeviceRemoteControlPanel,
  type RemoteControlAction,
} from '../../components/DeviceRemoteControlPanel';
import { DeviceVisualOverrideModal } from '../../components/DeviceVisualOverrideModal';
import { EnrollmentActivationModal } from '../../components/EnrollmentActivationModal';
import { HelpRequestsBanner } from '../../components/HelpRequestsBanner';
import { OneClickFixModal } from '../../components/OneClickFixModal';
import { emitQuotasUpdated } from '../../components/PartnerQuotaBar';
import { QrProvisioningModal } from '../../components/QrProvisioningModal';
import { RemoteAssistModal } from '../../components/RemoteAssistModal';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  ActionMenu,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionTabs,
  StatusBadge,
  type ActionMenuItem,
  type BadgeTone,
  type SectionTabItem,
  getCleanHealthBadge,
  getOnlineStatusBadge,
  getStatusLabelPt,
  getVpnStatusBadge,
} from '../../components/ui';
import { validatePackageForVpn } from '../../security/protectedApps';
import {
  REMOTE_COMMANDS_27,
  type ApplicationItem,
  type CustomerItem,
  type DeviceItem,
  type EnrollmentTokenResponse,
  type HelpRequestItem,
  type LauncherProfile,
  type OneClickFixResponse,
  type PartnerQuotaSummary,
  type RemoteActionResponse,
  type RemoteCommandRecord,
  type UpgradeItemCode,
} from '../../types/api';
import { formatRelativeSeen } from '../../utils/format';

type ManageModalTab = 'quick' | 'commands' | 'replace';

function getCommandFriendlyName(commandType: string): string {
  const found = REMOTE_COMMANDS_27.find((c) => c.type === commandType);
  return found ? found.label : commandType;
}

function getCommandStatusBadge(status: string): { label: string; tone: BadgeTone } {
  switch ((status || '').toUpperCase()) {
    case 'EXECUTED':
    case 'COMPLETED':
    case 'ACKED':
    case 'SUCCESS':
      return { label: 'Executado', tone: 'success' };
    case 'DELIVERED':
    case 'SENT':
      return { label: 'Recebido pela TV', tone: 'primary' };
    case 'FAILED':
    case 'ERROR':
      return { label: 'Falhou', tone: 'danger' };
    case 'EXPIRED':
      return { label: 'Expirado', tone: 'neutral' };
    case 'PENDING':
    default:
      return { label: 'Aguardando TV', tone: 'warning' };
  }
}

export const PartnerDevicesPage: React.FC = () => {
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [profiles, setProfiles] = useState<LauncherProfile[]>([]);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'gallery' | 'table'>('gallery');

  // Filtros principais + filtros avançados recolhíveis
  const [search, setSearch] = useState('');
  const [customerFilter, setCustomerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [versionFilter, setVersionFilter] = useState('');
  const [licenseFilter, setLicenseFilter] = useState('');
  const [vpnFilter, setVpnFilter] = useState('');
  const [cleanFilter, setCleanFilter] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Modais de suporte, visualização, QR bancada e reparo 1-clique
  const [overrideDevice, setOverrideDevice] = useState<DeviceItem | null>(null);
  const [diagnosticsDevice, setDiagnosticsDevice] = useState<DeviceItem | null>(null);
  const [remoteAssistDevice, setRemoteAssistDevice] = useState<DeviceItem | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [helpRequests, setHelpRequests] = useState<HelpRequestItem[]>([]);
  const [resolvingHelpId, setResolvingHelpId] = useState<string | null>(null);
  const [fixingDeviceId, setFixingDeviceId] = useState<string | null>(null);
  const [oneClickFixDevice, setOneClickFixDevice] = useState<DeviceItem | null>(null);
  const [oneClickFixResult, setOneClickFixResult] = useState<OneClickFixResponse | null>(null);
  const [oneClickFixLoading, setOneClickFixLoading] = useState(false);
  const [oneClickFixError, setOneClickFixError] = useState<string | null>(null);

  // Modal de mensagem em massa para todas as TVs
  const [broadcastModalOpen, setBroadcastModalOpen] = useState(false);
  const [broadcastTitle, setBroadcastTitle] = useState('Aviso importante do suporte');
  const [broadcastBody, setBroadcastBody] = useState(
    'Qualquer dúvida ou lentidão, fale com nosso atendimento pelo WhatsApp.',
  );
  const [broadcastQrMode, setBroadcastQrMode] = useState<'WHATSAPP' | 'PIX' | 'NONE'>('WHATSAPP');
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);

  // Ação rápida Limpar TV + Modal Histórico de Limpeza + Modal Vincular TV + Vínculo 1-clique
  const [quickCleanDeviceId, setQuickCleanDeviceId] = useState<string | null>(null);
  const [linkingDeviceId, setLinkingDeviceId] = useState<string | null>(null);
  const [quickCleanNotice, setQuickCleanNotice] = useState<string | null>(null);
  const [cleanHistoryDevice, setCleanHistoryDevice] = useState<DeviceItem | null>(null);
  const [enrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrollCustomerId, setEnrollCustomerId] = useState('');
  const [enrollTokenInfo, setEnrollTokenInfo] = useState<EnrollmentTokenResponse | null>(null);
  const [enrollGenerating, setEnrollGenerating] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<DeviceItem | null>(null);
  const [removingDevice, setRemovingDevice] = useState(false);

  // Modal do dispositivo organizado por abas (Controle Rápido | 27 Comandos | Trocar App de TV)
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem | null>(null);
  const [manageTab, setManageTab] = useState<ManageModalTab>('quick');
  const [selectedRemoteAction, setSelectedRemoteAction] = useState<RemoteControlAction | null>(null);
  const [recentCommands, setRecentCommands] = useState<RemoteCommandRecord[]>([]);
  const [loadingCommands, setLoadingCommands] = useState(false);
  const [cmdBusy, setCmdBusy] = useState<string | null>(null);
  const [cmdFeedback, setCmdFeedback] = useState<string | null>(null);
  const [cmdError, setCmdError] = useState<string | null>(null);

  const [replaceAppId, setReplaceAppId] = useState('');
  const [replaceVersionId, setReplaceVersionId] = useState('');
  const [replaceVpnAuthorized, setReplaceVpnAuthorized] = useState(false);
  const [confirmVpnInvalidation, setConfirmVpnInvalidation] = useState(false);
  const [supportCmdMessage, setSupportCmdMessage] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'CHANGE_CREDITS_1' });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [devs, custs, profs, appList, helpList] = await Promise.all([
        apiClient.getPartnerDevices(),
        apiClient.getPartnerCustomers().catch(() => []),
        apiClient.getPartnerProfiles().catch(() => []),
        apiClient.getPartnerApplications().catch(() => []),
        apiClient.getHelpRequests('partner').catch(() => []),
      ]);
      setDevices(devs);
      setCustomers(custs);
      setProfiles(profs);
      setApps(appList);
      setHelpRequests(helpList);
      setSelectedDevice((prev) => {
        if (!prev) return null;
        return devs.find((d) => d.id === prev.id) ?? prev;
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar aparelhos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Polling leve (20s) de chamados "Preciso de Ajuda" abertos/em atendimento
  useEffect(() => {
    let active = true;
    const timer = window.setInterval(() => {
      void apiClient
        .getHelpRequests('partner')
        .then((list) => {
          if (active) setHelpRequests(list);
        })
        .catch(() => {});
    }, 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const refreshRecentCommands = useCallback(
    async (deviceId: string, optimisticCommand?: RemoteCommandRecord) => {
      setLoadingCommands(true);
      try {
        const list = await apiClient.getPartnerDeviceCommands(deviceId);
        if (list.length > 0) {
          setRecentCommands(list);
        } else if (optimisticCommand) {
          setRecentCommands((prev) => [
            optimisticCommand,
            ...prev.filter((c) => c.id !== optimisticCommand.id),
          ]);
        } else {
          setRecentCommands([]);
        }
      } catch {
        if (optimisticCommand) {
          setRecentCommands((prev) => [
            optimisticCommand,
            ...prev.filter((c) => c.id !== optimisticCommand.id),
          ]);
        }
      } finally {
        setLoadingCommands(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!selectedDevice?.id) {
      setRecentCommands([]);
      return;
    }
    void refreshRecentCommands(selectedDevice.id);
  }, [selectedDevice?.id, refreshRecentCommands]);

  const openDeviceModal = (device: DeviceItem, action: RemoteControlAction | null = null) => {
    setSelectedDevice(device);
    setSelectedRemoteAction(action);
    setManageTab(action ? 'quick' : 'commands');
    setCmdFeedback(null);
    setCmdError(null);
    setReplaceAppId('');
    setReplaceVersionId('');
    setReplaceVpnAuthorized(false);
    setConfirmVpnInvalidation(false);
    setSupportCmdMessage('');
  };

  const defaultTenantProfile = useMemo(
    () => profiles.find((p) => p.scope === 'TENANT_DEFAULT' && p.is_active) ?? profiles[0] ?? null,
    [profiles],
  );

  const models = useMemo(
    () => Array.from(new Set(devices.map((d) => d.model).filter(Boolean))).sort(),
    [devices],
  );
  const versions = useMemo(
    () =>
      Array.from(
        new Set(devices.map((d) => d.launcher_version).filter(Boolean) as string[]),
      ).sort(),
    [devices],
  );

  const attentionDevices = useMemo(
    () => devices.filter((d) => d.attention_level && d.attention_level !== 'OK'),
    [devices],
  );
  const hasCriticalAttention = useMemo(
    () => attentionDevices.some((d) => d.attention_level === 'CRITICAL'),
    [attentionDevices],
  );

  const activeAdvancedFiltersCount = useMemo(
    () =>
      [modelFilter, versionFilter, licenseFilter, vpnFilter, cleanFilter].filter(Boolean).length,
    [modelFilter, versionFilter, licenseFilter, vpnFilter, cleanFilter],
  );

  const clearAdvancedFilters = () => {
    setModelFilter('');
    setVersionFilter('');
    setLicenseFilter('');
    setVpnFilter('');
    setCleanFilter('');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (onlyAttention && (!d.attention_level || d.attention_level === 'OK')) return false;
      if (customerFilter && d.customer_id !== customerFilter) return false;
      if (statusFilter && d.online_status !== statusFilter) return false;
      if (modelFilter && d.model !== modelFilter) return false;
      if (versionFilter && d.launcher_version !== versionFilter) return false;
      if (licenseFilter && (d.license_status || 'NONE') !== licenseFilter) return false;
      if (vpnFilter && d.vpn_status !== vpnFilter) return false;
      if (cleanFilter && (d.clean_health_status || 'UNKNOWN') !== cleanFilter) return false;
      if (q) {
        const hay =
          `${d.alias || ''} ${d.model} ${d.customer_name || ''} ${d.tv_app_package || ''} ${d.local_ip || ''} ${d.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    devices,
    onlyAttention,
    search,
    customerFilter,
    statusFilter,
    modelFilter,
    versionFilter,
    licenseFilter,
    vpnFilter,
    cleanFilter,
  ]);

  const commercialApps = useMemo(
    () => apps.filter((a) => a.category === 'COMMERCIAL_TV' || a.is_commercial),
    [apps],
  );

  const selectedReplaceApp = useMemo(
    () => apps.find((a) => a.id === replaceAppId) ?? null,
    [apps, replaceAppId],
  );

  const replacePkgValidation = selectedReplaceApp
    ? validatePackageForVpn(selectedReplaceApp.package_name)
    : null;

  const handleCardLinkCustomer = async (device: DeviceItem, customerId: string | null) => {
    setLinkingDeviceId(device.id);
    setQuickCleanNotice(null);
    setError(null);
    try {
      await apiClient.updatePartnerDevice(device.id, { customer_id: customerId });
      const customerName = customerId
        ? customers.find((c) => c.id === customerId)?.name
        : null;
      setQuickCleanNotice(
        customerName
          ? `TV Box "${device.alias || device.model}" vinculada ao cliente "${customerName}" com sucesso!`
          : `Vínculo de cliente removido da TV Box "${device.alias || device.model}".`,
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível vincular o cliente à TV Box.',
      );
    } finally {
      setLinkingDeviceId(null);
    }
  };

  const handleQuickClean = async (device: DeviceItem) => {
    setQuickCleanDeviceId(device.id);
    setQuickCleanNotice(null);
    setError(null);
    try {
      await apiClient.sendPartnerDeviceCommand(device.id, {
        command_type: 'RUN_DEVICE_CLEAN',
        payload: { triggered_from: 'partner_quick_action' },
      });
      setQuickCleanNotice(
        `Limpeza remota enviada para "${device.alias || device.model}"! App de TV, YouTube e Netflix permanecem protegidos.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Falha ao disparar limpeza remota da TV.',
      );
    } finally {
      setQuickCleanDeviceId(null);
    }
  };

  const resolveDeviceFromHelpRequest = (req: HelpRequestItem): DeviceItem => {
    const existing = devices.find((d) => d.id === req.device_id);
    if (existing) return existing;
    return {
      id: req.device_id,
      tenant_id: req.tenant_id,
      tenant_name: req.tenant_name ?? undefined,
      customer_id: req.customer_id ?? null,
      customer_name: req.customer_name ?? null,
      alias: req.device_alias ?? null,
      model: req.device_model || 'TV Box',
      launcher_version: req.launcher_version ?? undefined,
      online_status: (req.online_status as DeviceItem['online_status']) || 'ONLINE',
      vpn_status: (req.vpn_status as DeviceItem['vpn_status']) || 'OFF',
      accessibility_enabled: req.accessibility_enabled,
    };
  };

  const handleOneClickFix = async (
    device: DeviceItem,
    options?: { include_launcher_update?: boolean; force_vpn?: boolean },
  ) => {
    setOneClickFixDevice(device);
    setOneClickFixLoading(true);
    setOneClickFixError(null);
    if (!options?.include_launcher_update) {
      setOneClickFixResult(null);
    }
    setFixingDeviceId(device.id);
    try {
      const res = await apiClient.oneClickFixDevice('partner', device.id, options ?? {});
      setOneClickFixResult(res);
      void apiClient
        .getHelpRequests('partner')
        .then((list) => setHelpRequests(list))
        .catch(() => {});
    } catch (err) {
      setOneClickFixError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível enviar o reparo automático para a TV Box.',
      );
    } finally {
      setOneClickFixLoading(false);
      setFixingDeviceId(null);
    }
  };

  const handleResolveHelpRequest = async (req: HelpRequestItem) => {
    setResolvingHelpId(req.id);
    setError(null);
    setQuickCleanNotice(null);
    try {
      await apiClient.resolveHelpRequest('partner', req.id);
      setHelpRequests((prev) => prev.filter((item) => item.id !== req.id));
      setQuickCleanNotice(
        `Pedido de ajuda de "${req.customer_name || req.device_alias || 'cliente'}" marcado como resolvido.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível marcar o pedido de ajuda como resolvido.',
      );
    } finally {
      setResolvingHelpId(null);
    }
  };

  const handleSendBroadcast = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!broadcastTitle.trim() || !broadcastBody.trim()) return;
    setBroadcastSending(true);
    setBroadcastError(null);
    setQuickCleanNotice(null);
    try {
      const res = await apiClient.broadcastPartnerMessage({
        title: broadcastTitle.trim(),
        body: broadcastBody.trim(),
        show_qr: broadcastQrMode !== 'NONE',
        qr_mode: broadcastQrMode,
      });
      const total = res.sent_devices_count ?? res.sent_count ?? res.devices_count;
      setQuickCleanNotice(
        typeof total === 'number'
          ? `Mensagem enviada para ${total} TV${total === 1 ? '' : 's'} com sucesso!`
          : 'Mensagem enviada para todas as TVs com sucesso!',
      );
      setBroadcastModalOpen(false);
    } catch (err) {
      setBroadcastError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível enviar a mensagem para as TVs.',
      );
    } finally {
      setBroadcastSending(false);
    }
  };

  const handleRemotePanelCommandSent = async (info: {
    commandType: string;
    feedback: string;
    response?: RemoteActionResponse;
  }) => {
    setCmdFeedback(info.feedback);
    setCmdError(null);
    if (!selectedDevice) return;

    const rawCmd = info.response?.command;
    const optimistic: RemoteCommandRecord = rawCmd ?? {
      id: String(info.response?.command_id || info.response?.id || `local-${Date.now()}`),
      device_id: selectedDevice.id,
      command_type: info.response?.command_type || info.commandType,
      nonce: info.response?.nonce,
      status: info.response?.status || 'PENDING',
      created_at: new Date().toISOString(),
    };
    await refreshRecentCommands(selectedDevice.id, optimistic);
  };

  const handleSendCommand = async (commandType: string) => {
    if (!selectedDevice) return;
    if (commandType === 'START_REMOTE_ASSIST') {
      const target = selectedDevice;
      setSelectedDevice(null);
      setRemoteAssistDevice(target);
      return;
    }
    const def = REMOTE_COMMANDS_27.find((c) => c.type === commandType);
    if (def?.interactiveAction) {
      setSelectedRemoteAction(def.interactiveAction);
      setManageTab('quick');
      setCmdFeedback(null);
      setCmdError(null);
      return;
    }

    setCmdBusy(commandType);
    setCmdError(null);
    setCmdFeedback(null);
    try {
      const payload: Record<string, unknown> =
        commandType === 'SHOW_SUPPORT_MESSAGE'
          ? {
              message:
                supportCmdMessage.trim() ||
                'Nosso suporte técnico está disponível para ajudar você.',
            }
          : commandType === 'ENABLE_TV_VPN'
            ? {
                package_name: selectedDevice.tv_app_package || undefined,
                trigger_source: 'PARTNER_PANEL_GRID',
              }
            : commandType === 'STOP_REMOTE_ASSIST'
              ? {
                  session_id: `force-stop-${selectedDevice.id}`,
                  reason: 'OPERATOR_STOPPED',
                }
              : commandType === 'CLEAR_TV_APP_CACHE'
                ? {
                    package_name: selectedDevice.tv_app_package || undefined,
                    reason: 'PARTNER_PANEL_GRID',
                    relaunch_after: true,
                  }
                : commandType === 'QUARANTINE_APPS'
                  ? {
                      enabled: !selectedDevice.quarantine_enabled,
                      packages: selectedDevice.quarantined_packages ?? [],
                      mode: 'REPLACE',
                      auto_block_known_risk: true,
                    }
                  : commandType === 'SET_DNS_SHIELD'
                    ? {
                        enabled: !selectedDevice.dns_shield_enabled,
                        dns_v4: '10.90.1.1',
                        dns_v4_fallback: '1.1.1.1',
                        apply_immediately: true,
                      }
                    : commandType === 'OPEN_ACCESSIBILITY_GUIDE'
                      ? {
                          reason: 'OPERATOR_GUIDED_SETUP',
                          highlight_features: ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'],
                        }
                      : {};
      const res = await apiClient.sendPartnerDeviceCommand(selectedDevice.id, {
        command_type: commandType,
        payload,
      });
      if (commandType === 'SET_DNS_SHIELD' && typeof payload.enabled === 'boolean') {
        const nextDns = payload.enabled;
        setSelectedDevice((prev) => (prev ? { ...prev, dns_shield_enabled: nextDns } : prev));
        setDevices((prev) =>
          prev.map((d) => (d.id === selectedDevice.id ? { ...d, dns_shield_enabled: nextDns } : d)),
        );
      } else if (commandType === 'QUARANTINE_APPS' && typeof payload.enabled === 'boolean') {
        const nextQuarantine = payload.enabled;
        setSelectedDevice((prev) =>
          prev ? { ...prev, quarantine_enabled: nextQuarantine } : prev,
        );
        setDevices((prev) =>
          prev.map((d) =>
            d.id === selectedDevice.id ? { ...d, quarantine_enabled: nextQuarantine } : d,
          ),
        );
      }
      setCmdFeedback(
        `Ação "${getCommandFriendlyName(commandType)}" enviada para a TV Box com sucesso!`,
      );
      await refreshRecentCommands(selectedDevice.id, {
        id: res.id || `cmd-${Date.now()}`,
        device_id: selectedDevice.id,
        command_type: commandType,
        nonce: res.nonce,
        status: res.status || 'PENDING',
        created_at: new Date().toISOString(),
      });
    } catch (err) {
      setCmdError(err instanceof ApiClientError ? err.message : 'Falha ao enviar comando remoto.');
    } finally {
      setCmdBusy(null);
    }
  };

  const handleReplaceTvApp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedDevice || !replaceAppId || !confirmVpnInvalidation) return;
    if (replaceVpnAuthorized && replacePkgValidation && !replacePkgValidation.allowed) {
      setCmdError(replacePkgValidation.reason || 'Pacote bloqueado pela política de segurança.');
      return;
    }

    setReplacing(true);
    setCmdError(null);
    setCmdFeedback(null);
    try {
      await apiClient.replacePartnerDeviceTvApp(selectedDevice.id, {
        application_id: replaceAppId,
        application_version_id: replaceVersionId || undefined,
        package_name: selectedReplaceApp?.package_name,
        vpn_authorized: replaceVpnAuthorized,
        confirm_vpn_invalidation: true,
      });
      setCmdFeedback(
        'App de TV substituído com segurança! Política e sessão VPN anteriores foram invalidadas e encerradas.',
      );
      setConfirmVpnInvalidation(false);
      setReplaceVpnAuthorized(false);
      emitQuotasUpdated();
      await load();
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        const q = await apiClient.getPartnerQuotas().catch(() => null);
        if (q) setQuotas(q);
        setUpgradeModal({
          open: true,
          reason: err.message,
          defaultItemCode: suggestUpgradeItemFromError(err),
        });
      }
      setCmdError(err instanceof ApiClientError ? err.message : 'Erro ao substituir App de TV.');
    } finally {
      setReplacing(false);
    }
  };

  const openEnrollModal = () => {
    setEnrollError(null);
    setEnrollTokenInfo(null);
    if (!enrollCustomerId && customers.length > 0) {
      setEnrollCustomerId(customers[0].id);
    }
    setEnrollModalOpen(true);
  };

  const handleGenerateEnrollCode = async () => {
    if (!enrollCustomerId) return;
    setEnrollGenerating(true);
    setEnrollError(null);
    try {
      const res = await apiClient.createEnrollmentToken({
        customer_id: enrollCustomerId,
        plan_type: 'MONTHLY',
      });
      setEnrollTokenInfo(res);
    } catch (err) {
      setEnrollError(
        err instanceof ApiClientError ? err.message : 'Erro ao gerar código de ativação da TV.',
      );
    } finally {
      setEnrollGenerating(false);
    }
  };

  const handleConfirmRemoveDevice = async () => {
    if (!removeTarget) return;
    setRemovingDevice(true);
    setError(null);
    setQuickCleanNotice(null);
    try {
      await apiClient.deletePartnerDevice(removeTarget.id);
      setQuickCleanNotice(
        `TV Box "${removeTarget.alias || removeTarget.model}" removida e revogada! Você já pode vincular uma nova TV Box para o cliente.`,
      );
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao remover TV Box.');
    } finally {
      setRemovingDevice(false);
    }
  };

  const headerMenuItems: ActionMenuItem[] = [
    {
      key: 'refresh',
      label: 'Atualizar',
      icon: <RefreshCw size={14} />,
      onClick: () => void load(),
    },
    {
      key: 'qr-provisioning',
      label: 'QR Bancada',
      icon: <QrCode size={14} />,
      testId: 'partner-open-qr-provisioning-btn',
      onClick: () => setQrModalOpen(true),
    },
    {
      key: 'broadcast-message',
      label: 'Enviar Mensagem para Todas as TVs',
      icon: <MessageSquare size={14} />,
      onClick: () => {
        setBroadcastError(null);
        setBroadcastModalOpen(true);
      },
    },
    {
      key: 'downloads',
      label: 'Central de Downloads',
      icon: <Download size={14} />,
      href: '/partner/downloads',
      dividerBefore: true,
    },
  ];

  const manageModalTabs: SectionTabItem<ManageModalTab>[] = [
    {
      id: 'quick',
      label: 'Controle Rápido',
      icon: <Zap size={14} />,
      testId: 'manage-modal-tab-quick',
    },
    {
      id: 'commands',
      label: '27 Comandos',
      icon: <Terminal size={14} />,
      badge: REMOTE_COMMANDS_27.length,
      testId: 'manage-modal-tab-commands',
    },
    {
      id: 'replace',
      label: 'Trocar App de TV',
      icon: <Repeat size={14} />,
      testId: 'manage-modal-tab-replace',
    },
  ];

  const renderRecentCommandsSection = (device: DeviceItem) => (
    <section
      style={{
        borderTop: '1px solid var(--nl-border)',
        paddingTop: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
      data-testid="device-recent-commands-section"
    >
      <div className="nl-between">
        <h3 style={{ margin: 0, fontSize: 15 }}>Comandos Recentes Enviados para esta TV Box</h3>
        <button
          type="button"
          className="nl-btn nl-btn-sm nl-btn-secondary"
          disabled={loadingCommands}
          onClick={() => void refreshRecentCommands(device.id)}
        >
          <RefreshCw size={13} aria-hidden="true" />
          {loadingCommands ? 'Atualizando...' : 'Atualizar Lista'}
        </button>
      </div>

      {recentCommands.length === 0 ? (
        <div className="nl-helper">Nenhum comando recente registrado ainda para esta TV Box.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {recentCommands.slice(0, 8).map((cmd) => {
            const st = getCommandStatusBadge(cmd.status);
            const resultMessage =
              typeof cmd.result?.message === 'string' && cmd.result.message.trim()
                ? cmd.result.message.trim()
                : typeof cmd.result?.reason_code === 'string' && cmd.result.reason_code.trim()
                  ? cmd.result.reason_code.trim()
                  : null;
            return (
              <div
                key={cmd.id}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--nl-border)',
                  background: 'var(--nl-surface-nested)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div className="nl-between" style={{ gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      {getCommandFriendlyName(cmd.command_type)}
                    </div>
                    <div className="nl-helper nl-mono" style={{ fontSize: 11.5 }}>
                      {cmd.command_type}
                      {cmd.nonce ? ` • Protocolo ${cmd.nonce.slice(0, 12)}` : ''}
                    </div>
                  </div>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                    {cmd.created_at ? (
                      <span
                        className="nl-helper"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <Clock size={11} aria-hidden="true" />
                        {formatRelativeSeen(cmd.created_at)}
                      </span>
                    ) : null}
                  </div>
                </div>
                {resultMessage ? (
                  <div
                    data-testid={`recent-cmd-result-${cmd.id}`}
                    style={{
                      fontSize: 12.5,
                      color: st.tone === 'danger' ? '#fca5a5' : 'var(--nl-text-muted)',
                    }}
                  >
                    Motivo / retorno: <strong>{resultMessage}</strong>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <>
      <PageHeader
        title="TVs Conectadas"
        subtitle="Acompanhe todas as TVs em tempo real, faça suporte à distância e gerencie cada aparelho."
        actions={
          <>
            <div className="nl-segmented" role="group" aria-label="Modo de visualização">
              <button
                type="button"
                className={`nl-segmented-btn ${viewMode === 'gallery' ? 'active' : ''}`}
                aria-pressed={viewMode === 'gallery'}
                onClick={() => setViewMode('gallery')}
              >
                <LayoutGrid size={14} aria-hidden="true" /> Galeria
              </button>
              <button
                type="button"
                className={`nl-segmented-btn ${viewMode === 'table' ? 'active' : ''}`}
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
              >
                <List size={14} aria-hidden="true" /> Tabela
              </button>
            </div>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-primary"
              onClick={openEnrollModal}
            >
              <KeyRound size={15} aria-hidden="true" /> Vincular Nova TV
            </button>
            <ActionMenu
              label="Mais"
              align="right"
              testId="devices-header-more-menu"
              items={headerMenuItems}
            />
          </>
        }
      />

      <HelpRequestsBanner
        requests={helpRequests}
        scope="partner"
        fixingDeviceId={fixingDeviceId}
        resolvingId={resolvingHelpId}
        onFixDevice={(req) => void handleOneClickFix(resolveDeviceFromHelpRequest(req))}
        onViewScreen={(req) => setRemoteAssistDevice(resolveDeviceFromHelpRequest(req))}
        onResolve={(req) => void handleResolveHelpRequest(req)}
      />

      <section className="nl-card" aria-label="Filtros das TVs conectadas" style={{ padding: 14 }}>
        <div className="nl-filter-bar" style={{ alignItems: 'flex-end' }}>
          <div className="nl-field" style={{ flex: '1 1 220px' }}>
            <label htmlFor="p-dev-search" className="nl-label">
              Buscar
            </label>
            <input
              id="p-dev-search"
              className="nl-input"
              placeholder="Nome da TV, cliente, modelo ou IP..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="nl-field" style={{ minWidth: 145 }}>
            <label htmlFor="p-dev-status" className="nl-label">
              Status
            </label>
            <select
              id="p-dev-status"
              className="nl-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Todos</option>
              <option value="ONLINE">Online</option>
              <option value="PLAYING">Reproduzindo vídeo</option>
              <option value="OFFLINE">Offline</option>
              <option value="PENDING">Pendente</option>
              <option value="BLOCKED">Bloqueado</option>
            </select>
          </div>

          <div className="nl-field" style={{ minWidth: 155 }}>
            <label htmlFor="p-dev-customer" className="nl-label">
              Cliente
            </label>
            <select
              id="p-dev-customer"
              className="nl-select"
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
            >
              <option value="">Todos</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {attentionDevices.length > 0 ? (
            <button
              type="button"
              className={`nl-v44-attention-chip ${hasCriticalAttention ? 'critical' : ''} ${onlyAttention ? 'active' : ''}`}
              aria-pressed={onlyAttention}
              data-testid="partner-attention-filter-chip"
              onClick={() => setOnlyAttention((prev) => !prev)}
            >
              <AlertTriangle size={14} aria-hidden="true" />
              <span>{attentionDevices.length} TV(s) precisando de atenção</span>
              {onlyAttention ? <span>(Filtro ativo)</span> : null}
            </button>
          ) : null}

          <button
            type="button"
            className="nl-btn nl-btn-sm nl-btn-secondary"
            aria-expanded={showAdvancedFilters}
            aria-controls="partner-devices-advanced-filters"
            data-testid="devices-advanced-filters-toggle"
            onClick={() => setShowAdvancedFilters((prev) => !prev)}
            style={{ minHeight: 40 }}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Filtros avançados</span>
            {activeAdvancedFiltersCount > 0 ? (
              <span className="nl-tab-badge">{activeAdvancedFiltersCount}</span>
            ) : null}
          </button>
        </div>

        {showAdvancedFilters ? (
          <div
            id="partner-devices-advanced-filters"
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--nl-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div className="nl-filter-bar">
              <div className="nl-field" style={{ minWidth: 135 }}>
                <label htmlFor="p-dev-model" className="nl-label">
                  Modelo
                </label>
                <select
                  id="p-dev-model"
                  className="nl-select"
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                >
                  <option value="">Todos</option>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="nl-field" style={{ minWidth: 120 }}>
                <label htmlFor="p-dev-ver" className="nl-label">
                  Versão
                </label>
                <select
                  id="p-dev-ver"
                  className="nl-select"
                  value={versionFilter}
                  onChange={(e) => setVersionFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  {versions.map((v) => (
                    <option key={v} value={v}>
                      v{v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="nl-field" style={{ minWidth: 135 }}>
                <label htmlFor="p-dev-lic" className="nl-label">
                  Licença
                </label>
                <select
                  id="p-dev-lic"
                  className="nl-select"
                  value={licenseFilter}
                  onChange={(e) => setLicenseFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  <option value="ACTIVE">Ativa</option>
                  <option value="SUSPENDED">Suspensa</option>
                  <option value="EXPIRED">Expirada</option>
                  <option value="NONE">Sem licença</option>
                </select>
              </div>
              <div className="nl-field" style={{ minWidth: 135 }}>
                <label htmlFor="p-dev-vpn" className="nl-label">
                  VPN
                </label>
                <select
                  id="p-dev-vpn"
                  className="nl-select"
                  value={vpnFilter}
                  onChange={(e) => setVpnFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  <option value="OFF">Direta / Off</option>
                  <option value="ACTIVE">VPN Ativa</option>
                  <option value="CONNECTING">Conectando</option>
                  <option value="FAILED">Falhou</option>
                  <option value="RESTRICTED">Restrita</option>
                  <option value="UNSUPPORTED">Sem suporte</option>
                </select>
              </div>
              <div className="nl-field" style={{ minWidth: 150 }}>
                <label htmlFor="p-dev-clean" className="nl-label">
                  Saúde Limpeza
                </label>
                <select
                  id="p-dev-clean"
                  className="nl-select"
                  value={cleanFilter}
                  onChange={(e) => setCleanFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  <option value="CLEAN">TV Limpa</option>
                  <option value="ATTENTION">Apps de risco</option>
                  <option value="FIRMWARE_RISK">Risco de Firmware</option>
                  <option value="UNKNOWN">Sem varredura</option>
                </select>
              </div>
            </div>

            {activeAdvancedFiltersCount > 0 ? (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-ghost nl-btn-sm"
                  onClick={clearAdvancedFilters}
                >
                  <X size={13} aria-hidden="true" /> Limpar filtros avançados
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {quickCleanNotice ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          <Sparkles size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{quickCleanNotice}</span>
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && devices.length === 0 ? <LoadingBlock /> : null}

      {!loading && filtered.length === 0 ? (
        <EmptyState
          title="Nenhum aparelho encontrado"
          description={
            devices.length === 0
              ? 'Clique em "Vincular Nova TV" para gerar um código curto de 8 dígitos (sem PC, direto na TV Box) ou use o NewLauncher Installer Windows.'
              : 'Nenhum aparelho corresponde aos filtros selecionados.'
          }
          action={
            devices.length === 0 ? (
              <button type="button" className="nl-btn nl-btn-primary" onClick={openEnrollModal}>
                <KeyRound size={15} aria-hidden="true" /> Vincular Nova TV
              </button>
            ) : undefined
          }
        />
      ) : null}

      <EnrollmentActivationModal
        open={enrollModalOpen}
        onClose={() => setEnrollModalOpen(false)}
        tokenInfo={enrollTokenInfo}
        customerName={customers.find((c) => c.id === enrollCustomerId)?.name ?? null}
        customers={customers}
        selectedCustomerId={enrollCustomerId}
        onSelectCustomerId={setEnrollCustomerId}
        onGenerate={() => void handleGenerateEnrollCode()}
        generating={enrollGenerating}
        error={enrollError}
      />

      {filtered.length > 0 && viewMode === 'gallery' ? (
        <div className="nl-gallery-grid">
          {filtered.map((device) => (
            <DeviceGalleryCard
              key={device.id}
              device={device}
              fallbackProfile={defaultTenantProfile}
              cleaning={quickCleanDeviceId === device.id}
              fixing={fixingDeviceId === device.id}
              customers={customers}
              linkingCustomer={linkingDeviceId === device.id}
              onLinkCustomer={handleCardLinkCustomer}
              onQuickRemoteAction={(d, action) => openDeviceModal(d, action)}
              onOneClickFix={(d) => void handleOneClickFix(d)}
              onQuickClean={(d) => void handleQuickClean(d)}
              onOpenCleanHistory={(d) => setCleanHistoryDevice(d)}
              onCustomizeScreen={(d) => setOverrideDevice(d)}
              onOpenDiagnostics={(d) => setDiagnosticsDevice(d)}
              onOpenRemoteAssist={(d) => setRemoteAssistDevice(d)}
              onManage={(d) => openDeviceModal(d, null)}
              onRemove={(d) => setRemoveTarget(d)}
            />
          ))}
        </div>
      ) : null}

      {filtered.length > 0 && viewMode === 'table' ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Aparelho</th>
                  <th>Cliente</th>
                  <th>Status</th>
                  <th>VPN</th>
                  <th>Saúde e Licença</th>
                  <th>Última Comunicação</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const st = getOnlineStatusBadge(d.online_status);
                  const vp = getVpnStatusBadge(d.vpn_status, d.direct_ok);
                  const cl = getCleanHealthBadge(d.clean_health_status, d.remaining_risk_count ?? 0);
                  const hasAttention = Boolean(d.attention_level && d.attention_level !== 'OK');
                  const rowMenuItems: ActionMenuItem[] = [
                    {
                      key: 'customize',
                      label: 'Personalizar Tela',
                      icon: <Palette size={14} />,
                      onClick: () => setOverrideDevice(d),
                    },
                    {
                      key: 'diagnostics',
                      label: 'Raio-X',
                      icon: <Activity size={14} />,
                      onClick: () => setDiagnosticsDevice(d),
                    },
                    {
                      key: 'clean',
                      label: quickCleanDeviceId === d.id ? 'Limpando...' : 'Limpar TV',
                      icon: <Sparkles size={14} />,
                      disabled: quickCleanDeviceId === d.id,
                      onClick: () => void handleQuickClean(d),
                    },
                    {
                      key: 'history',
                      label: 'Histórico',
                      icon: <ShieldCheck size={14} />,
                      onClick: () => setCleanHistoryDevice(d),
                    },
                    {
                      key: 'manage',
                      label: 'Gerenciar / Comandos',
                      icon: <Terminal size={14} />,
                      onClick: () => openDeviceModal(d, null),
                    },
                    {
                      key: 'remove',
                      label: 'Remover TV',
                      icon: <Trash2 size={14} />,
                      dividerBefore: true,
                      tone: 'danger',
                      onClick: () => setRemoveTarget(d),
                    },
                  ];

                  return (
                    <tr key={d.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{d.alias || d.model}</div>
                        <div className="nl-helper">
                          {d.model} • v{d.launcher_version || '—'}
                          {d.has_visual_override ? ' • Tela Personalizada' : ''}
                        </div>
                      </td>
                      <td>{d.customer_name || '—'}</td>
                      <td>
                        <div className="nl-row" style={{ gap: 6 }}>
                          <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                          {hasAttention ? (
                            <StatusBadge
                              tone={d.attention_level === 'CRITICAL' ? 'danger' : 'warning'}
                              title={d.attention_reason || undefined}
                            >
                              <AlertTriangle size={10} aria-hidden="true" /> Atenção
                            </StatusBadge>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <StatusBadge tone={vp.tone}>{vp.label}</StatusBadge>
                      </td>
                      <td>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{cl.label}</div>
                        <div className="nl-helper">
                          Licença:{' '}
                          {d.license_status ? getStatusLabelPt(d.license_status) : 'Não vinculada'}
                        </div>
                      </td>
                      <td>{formatRelativeSeen(d.last_seen_at)}</td>
                      <td>
                        <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-primary"
                            disabled={fixingDeviceId === d.id}
                            onClick={() => void handleOneClickFix(d)}
                          >
                            <Wrench size={13} aria-hidden="true" /> Consertar TV
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => setRemoteAssistDevice(d)}
                          >
                            <Monitor size={13} aria-hidden="true" /> Ver Tela
                          </button>
                          <ActionMenu
                            label="Mais"
                            align="right"
                            testId={`device-table-more-menu-${d.id}`}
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
      ) : null}

      <Modal
        open={Boolean(selectedDevice)}
        size="lg"
        title={`Gerenciar Aparelho — ${selectedDevice?.alias || selectedDevice?.model || ''}`}
        subtitle={`ID: ${selectedDevice?.id || ''} • App TV atual: ${selectedDevice?.tv_app_package || 'Não atribuído'}`}
        onClose={() => {
          setSelectedDevice(null);
          setSelectedRemoteAction(null);
        }}
      >
        {selectedDevice ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="nl-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <SectionTabs
                tabs={manageModalTabs}
                activeTab={manageTab}
                onChange={setManageTab}
                ariaLabel="Seções de gerenciamento da TV"
              />
              <div className="nl-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  data-testid="manage-modal-remote-assist-btn"
                  onClick={() => {
                    const target = selectedDevice;
                    setSelectedDevice(null);
                    setRemoteAssistDevice(target);
                  }}
                >
                  <Monitor size={14} aria-hidden="true" /> Ver Tela / Controle Remoto
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  data-testid="manage-modal-customize-btn"
                  onClick={() => setOverrideDevice(selectedDevice)}
                >
                  <Palette size={14} aria-hidden="true" /> Personalizar Tela
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  data-testid="manage-modal-diagnostics-btn"
                  onClick={() => setDiagnosticsDevice(selectedDevice)}
                >
                  <Activity size={14} aria-hidden="true" /> Raio-X
                </button>
              </div>
            </div>

            {cmdFeedback ? (
              <div className="nl-banner nl-banner-success" role="status">
                {cmdFeedback}
              </div>
            ) : null}
            {cmdError ? (
              <div className="nl-banner nl-banner-danger" role="alert">
                {cmdError}
              </div>
            ) : null}

            {/* Aba 1: Controle Rápido + Comandos Recentes */}
            {manageTab === 'quick' ? (
              <>
                <DeviceRemoteControlPanel
                  device={selectedDevice}
                  customers={customers}
                  apps={apps}
                  scope="partner"
                  activeAction={selectedRemoteAction}
                  onActiveActionChange={setSelectedRemoteAction}
                  showLinkCustomer
                  onOpenRemoteAssist={(dev) => {
                    setSelectedDevice(null);
                    setRemoteAssistDevice(dev);
                  }}
                  onDeviceUpdated={async (updated) => {
                    if (updated && updated.id) {
                      setSelectedDevice((prev) => (prev ? { ...prev, ...updated } : updated));
                    }
                    await load();
                  }}
                  onCommandSent={handleRemotePanelCommandSent}
                />

                {renderRecentCommandsSection(selectedDevice)}
              </>
            ) : null}

            {/* Aba 2: 27 Comandos Remotos + Comandos Recentes */}
            {manageTab === 'commands' ? (
              <>
                <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="nl-between">
                    <h3 style={{ margin: 0, fontSize: 15 }}>
                      Ações Remotas Completas para esta TV Box
                    </h3>
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      onClick={() => setCleanHistoryDevice(selectedDevice)}
                    >
                      <ShieldCheck size={14} aria-hidden="true" /> Ver Histórico de Limpeza
                    </button>
                  </div>
                  <div className="nl-grid-2">
                    {REMOTE_COMMANDS_27.map((cmd) => (
                      <div
                        key={cmd.type}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          border:
                            cmd.highlight === 'vpn'
                              ? '1px solid rgba(52, 211, 153, 0.45)'
                              : cmd.highlight === 'clean'
                                ? '1px solid rgba(16, 185, 129, 0.35)'
                                : cmd.highlight === 'install'
                                  ? '1px solid rgba(56, 189, 248, 0.35)'
                                  : cmd.highlight === 'credentials'
                                    ? '1px solid rgba(251, 191, 36, 0.35)'
                                    : '1px solid var(--nl-border)',
                          background: 'var(--nl-surface-nested)',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{cmd.label}</div>
                          <div className="nl-helper">{cmd.description}</div>
                          {cmd.requiresMessage ? (
                            <input
                              aria-label="Texto da mensagem de suporte para a TV"
                              className="nl-input"
                              style={{ marginTop: 8, minHeight: 36 }}
                              placeholder="Mensagem opcional exibida na TV..."
                              value={supportCmdMessage}
                              onChange={(e) => setSupportCmdMessage(e.target.value)}
                            />
                          ) : null}
                        </div>
                        <button
                          type="button"
                          className={`nl-btn nl-btn-sm ${
                            cmd.danger
                              ? 'nl-btn-danger'
                              : cmd.highlight === 'vpn'
                                ? 'nl-btn-vpn'
                                : cmd.highlight === 'clean'
                                  ? 'nl-btn-clean'
                                  : cmd.highlight === 'install'
                                    ? 'nl-btn-ai'
                                    : cmd.highlight === 'credentials'
                                      ? 'nl-btn-warning'
                                      : 'nl-btn-secondary'
                          }`}
                          disabled={cmdBusy === cmd.type}
                          onClick={() => void handleSendCommand(cmd.type)}
                        >
                          {cmd.highlight === 'vpn' ? (
                            <Zap size={13} aria-hidden="true" />
                          ) : cmd.highlight === 'clean' ? (
                            <Sparkles size={13} aria-hidden="true" />
                          ) : (
                            <Send size={13} aria-hidden="true" />
                          )}
                          {cmdBusy === cmd.type
                            ? 'Enviando...'
                            : cmd.interactiveAction
                              ? `Configurar ${cmd.label}`
                              : `Executar: ${cmd.label}`}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>

                {renderRecentCommandsSection(selectedDevice)}
              </>
            ) : null}

            {/* Aba 3: Trocar App de TV */}
            {manageTab === 'replace' ? (
              <section
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <h3 style={{ margin: 0, fontSize: 15 }}>Substituir App de TV Comercial</h3>
                <div className="nl-banner nl-banner-warning" role="alert">
                  <AlertTriangle
                    size={18}
                    aria-hidden="true"
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                  <div>
                    <strong>ATENÇÃO — Invalidação Obrigatória da VPN Anterior:</strong> Ao
                    substituir o aplicativo de TV, o sistema{' '}
                    <strong>invalida imediatamente a política VPN anterior</strong>, encerra
                    qualquer sessão WireGuard ativa no aparelho e exige validação de certificado
                    SHA-256 do novo APK antes de permitir qualquer túnel futuro.
                  </div>
                </div>

                <form
                  onSubmit={handleReplaceTvApp}
                  style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                >
                  <div className="nl-grid-2">
                    <div className="nl-field">
                      <label htmlFor="rep-app" className="nl-label">
                        Novo App de TV Comercial
                      </label>
                      <select
                        id="rep-app"
                        required
                        className="nl-select"
                        value={replaceAppId}
                        onChange={(e) => {
                          setReplaceAppId(e.target.value);
                          setReplaceVersionId('');
                        }}
                      >
                        <option value="">Selecione um aplicativo comercial...</option>
                        {commercialApps.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.name} ({app.package_name})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="nl-field">
                      <label htmlFor="rep-ver" className="nl-label">
                        Versão APK (opcional)
                      </label>
                      <select
                        id="rep-ver"
                        className="nl-select"
                        value={replaceVersionId}
                        onChange={(e) => setReplaceVersionId(e.target.value)}
                        disabled={!selectedReplaceApp?.versions?.length}
                      >
                        <option value="">Mais recente publicada</option>
                        {selectedReplaceApp?.versions?.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.version_name} (code {v.version_code} • {v.channel})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={replaceVpnAuthorized}
                      onChange={(e) => setReplaceVpnAuthorized(e.target.checked)}
                      style={{ marginTop: 4 }}
                    />
                    <span>
                      Autorizar nova política de Smart VPN seletiva para o novo app (desligado por
                      padrão — bloqueado para apps protegidos).
                    </span>
                  </label>

                  {replaceVpnAuthorized && replacePkgValidation && !replacePkgValidation.allowed ? (
                    <div className="nl-banner nl-banner-danger" role="alert">
                      {replacePkgValidation.reason}
                    </div>
                  ) : null}

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={confirmVpnInvalidation}
                      onChange={(e) => setConfirmVpnInvalidation(e.target.checked)}
                      style={{ marginTop: 4 }}
                    />
                    <span>
                      Estou ciente de que a substituição <strong>invalida a VPN anterior</strong> e
                      revoga a política do app substituído.
                    </span>
                  </label>

                  <button
                    type="submit"
                    className="nl-btn nl-btn-warning"
                    disabled={
                      replacing ||
                      !replaceAppId ||
                      !confirmVpnInvalidation ||
                      Boolean(
                        replaceVpnAuthorized &&
                          replacePkgValidation &&
                          !replacePkgValidation.allowed,
                      )
                    }
                  >
                    <Repeat size={15} aria-hidden="true" />
                    {replacing
                      ? 'Substituindo App...'
                      : 'Confirmar Substituição Segura do App de TV'}
                  </button>
                </form>
              </section>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Modal de Mensagem em Massa para Todas as TVs */}
      <Modal
        open={broadcastModalOpen}
        title="Enviar Mensagem para Todas as TVs"
        subtitle="Exibe um aviso na tela de todas as TVs conectadas da sua revenda."
        onClose={() => setBroadcastModalOpen(false)}
      >
        <form
          onSubmit={handleSendBroadcast}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          {broadcastError ? (
            <div className="nl-banner nl-banner-danger" role="alert">
              {broadcastError}
            </div>
          ) : null}

          <div className="nl-field">
            <label htmlFor="devices-broadcast-title" className="nl-label">
              Título do aviso
            </label>
            <input
              id="devices-broadcast-title"
              required
              className="nl-input"
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
            />
          </div>

          <div className="nl-field">
            <label htmlFor="devices-broadcast-body" className="nl-label">
              Mensagem exibida na tela da TV
            </label>
            <textarea
              id="devices-broadcast-body"
              required
              rows={3}
              className="nl-textarea"
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
            />
          </div>

          <div className="nl-field">
            <label htmlFor="devices-broadcast-qr" className="nl-label">
              QR Code na tela (opcional)
            </label>
            <select
              id="devices-broadcast-qr"
              className="nl-select"
              value={broadcastQrMode}
              onChange={(e) => setBroadcastQrMode(e.target.value as 'WHATSAPP' | 'PIX' | 'NONE')}
            >
              <option value="WHATSAPP">QR Code do meu WhatsApp</option>
              <option value="PIX">QR Code do meu PIX</option>
              <option value="NONE">Sem QR Code (somente texto)</option>
            </select>
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setBroadcastModalOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="nl-btn nl-btn-primary"
              disabled={broadcastSending || !broadcastTitle.trim() || !broadcastBody.trim()}
            >
              <Send size={14} aria-hidden="true" />
              {broadcastSending ? 'Enviando...' : 'Enviar para Todas as TVs'}
            </button>
          </div>
        </form>
      </Modal>

      <DeviceCleanHistoryModal
        device={cleanHistoryDevice}
        scope="partner"
        onClose={() => setCleanHistoryDevice(null)}
        onTriggerClean={handleQuickClean}
        cleaningNow={Boolean(cleanHistoryDevice && quickCleanDeviceId === cleanHistoryDevice.id)}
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
        onOpenInstallApp={(dev) => openDeviceModal(dev, 'install')}
        onOpenRemoteAssist={(dev) => setRemoteAssistDevice(dev)}
      />

      <RemoteAssistModal
        device={remoteAssistDevice}
        scope="partner"
        customer={customers.find((c) => c.id === remoteAssistDevice?.customer_id) ?? null}
        onClose={() => setRemoteAssistDevice(null)}
        onActionCompleted={() => void load()}
      />

      <OneClickFixModal
        open={Boolean(oneClickFixDevice)}
        device={oneClickFixDevice}
        result={oneClickFixResult}
        loading={oneClickFixLoading}
        error={oneClickFixError}
        onClose={() => {
          setOneClickFixDevice(null);
          setOneClickFixResult(null);
          setOneClickFixError(null);
        }}
        onRetry={() => {
          if (oneClickFixDevice) {
            void handleOneClickFix(oneClickFixDevice);
          }
        }}
        onRetryWithUpdate={() => {
          if (oneClickFixDevice) {
            void handleOneClickFix(oneClickFixDevice, { include_launcher_update: true });
          }
        }}
      />

      <QrProvisioningModal
        open={qrModalOpen}
        scope="partner"
        customers={customers}
        onClose={() => setQrModalOpen(false)}
      />

      <Modal
        open={Boolean(removeTarget)}
        title={`Remover TV Box — ${removeTarget?.alias || removeTarget?.model || ''}`}
        subtitle="Revoga o aparelho antigo do painel para liberar a troca por uma nova TV Box."
        onClose={() => setRemoveTarget(null)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-banner nl-banner-warning">
            Confirme a remoção de <strong>{removeTarget?.alias || removeTarget?.model}</strong>. O
            aparelho antigo perderá o vínculo com seu painel e você poderá ativar uma nova TV Box
            para o cliente normalmente.
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setRemoveTarget(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="nl-btn nl-btn-danger"
              disabled={removingDevice}
              onClick={() => void handleConfirmRemoveDevice()}
            >
              <Trash2 size={15} aria-hidden="true" />
              {removingDevice ? 'Removendo...' : 'Confirmar Remoção da TV'}
            </button>
          </div>
        </div>
      </Modal>

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature="Substituição de Aplicativo de TV"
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
