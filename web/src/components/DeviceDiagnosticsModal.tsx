import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  Eraser,
  Gauge,
  Globe,
  HardDrive,
  Info,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlock,
  Wifi,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import { isProtectedFromQuarantine } from '../security/protectedApps';
import {
  REMOTE_COMMANDS_27,
  type DeviceDiagnosticsResponse,
  type DeviceItem,
  type DeviceScope,
  type DiagnosticActionType,
  type DiagnosticIssueItem,
  type DiagnosticIssueSeverity,
  type VpnOperationMode,
} from '../types/api';
import { copyTextToClipboard, formatDateTime, formatRelativeSeen } from '../utils/format';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  StatusBadge,
  type BadgeTone,
  getOnlineStatusBadge,
  getVpnStatusBadge,
} from './ui';

type DiagTabId = 'summary' | 'network' | 'system' | 'apps' | 'commands';

const DIAG_TABS: ReadonlyArray<{ id: DiagTabId; label: string }> = [
  { id: 'summary', label: 'Resumo & Problemas' },
  { id: 'network', label: 'Internet & Velocidade' },
  { id: 'system', label: 'Memória & Sistema' },
  { id: 'apps', label: 'Apps & Segurança' },
  { id: 'commands', label: 'Comandos & Erros' },
];

const API_LEVEL_ANDROID_MAP: Record<number, string> = {
  21: '5.0',
  22: '5.1',
  23: '6.0',
  24: '7.0',
  25: '7.1',
  26: '8.0',
  27: '8.1',
  28: '9',
  29: '10',
  30: '11',
  31: '12',
  32: '12L',
  33: '13',
  34: '14',
  35: '15',
};

export function resolveAndroidDisplay(
  reportedVersion?: string | null,
  apiLevel?: number | null,
): { label: string; spoofed: boolean } {
  const cleanReported = (reportedVersion || '').trim();
  if (typeof apiLevel === 'number' && apiLevel > 0 && API_LEVEL_ANDROID_MAP[apiLevel]) {
    const realVersion = API_LEVEL_ANDROID_MAP[apiLevel];
    const realMajor = realVersion.split('.')[0];
    const reportedMajor = cleanReported.split('.')[0];
    if (cleanReported && reportedMajor && reportedMajor !== realMajor) {
      return {
        label: `API ${apiLevel} = Android ${realVersion} (falsificado como Android ${cleanReported})`,
        spoofed: true,
      };
    }
    return {
      label: `Android ${realVersion} (API ${apiLevel})`,
      spoofed: false,
    };
  }
  return {
    label: cleanReported ? `Android ${cleanReported}` : 'Android não informado',
    spoofed: false,
  };
}

function resolveWifiQuality(rssi?: number | null): { label: string; tone: BadgeTone } {
  if (typeof rssi !== 'number' || !Number.isFinite(rssi) || rssi === 0) {
    return { label: 'Não medido', tone: 'neutral' };
  }
  if (rssi >= -60) return { label: 'Ótimo', tone: 'success' };
  if (rssi >= -70) return { label: 'Bom', tone: 'primary' };
  if (rssi >= -80) return { label: 'Médio', tone: 'warning' };
  return { label: 'Fraco', tone: 'danger' };
}

function resolveSpeedQuality(mbps?: number | null): { label: string; tone: BadgeTone } {
  if (typeof mbps !== 'number' || !Number.isFinite(mbps) || mbps <= 0) {
    return { label: 'Não medido', tone: 'neutral' };
  }
  if (mbps >= 15) return { label: 'Ótima (HD/4K)', tone: 'success' };
  if (mbps >= 5) return { label: 'Razoável (HD)', tone: 'warning' };
  return { label: 'Lenta (pode travar)', tone: 'danger' };
}

function formatUptime(uptimeSec?: number | null): string {
  if (typeof uptimeSec !== 'number' || !Number.isFinite(uptimeSec) || uptimeSec < 0) {
    return 'Não informado';
  }
  const days = Math.floor(uptimeSec / 86400);
  const hours = Math.floor((uptimeSec % 86400) / 3600);
  const mins = Math.floor((uptimeSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}min`;
  if (hours > 0) return `${hours}h ${mins}min`;
  return `${mins} min`;
}

function getSeverityMeta(severity: DiagnosticIssueSeverity): {
  cardClass: string;
  badgeTone: BadgeTone;
  badgeLabel: string;
} {
  switch (severity) {
    case 'CRITICAL':
      return { cardClass: 'nl-diag-issue-critical', badgeTone: 'danger', badgeLabel: 'Crítico' };
    case 'WARNING':
      return { cardClass: 'nl-diag-issue-warning', badgeTone: 'warning', badgeLabel: 'Atenção' };
    case 'OK':
      return { cardClass: 'nl-diag-issue-ok', badgeTone: 'success', badgeLabel: 'Tudo certo' };
    case 'INFO':
    default:
      return { cardClass: 'nl-diag-issue-info', badgeTone: 'primary', badgeLabel: 'Informação' };
  }
}

function getCommandMessage(result?: Record<string, unknown> | null): string | null {
  if (!result || typeof result !== 'object') return null;
  const msg = typeof result.message === 'string' ? result.message.trim() : '';
  const reason = typeof result.reason_code === 'string' ? result.reason_code.trim() : '';
  if (msg && reason && !msg.includes(reason)) return `${msg} (${reason})`;
  if (msg) return msg;
  if (reason) return reason;
  return null;
}

function getCommandTone(status: string): { label: string; tone: BadgeTone } {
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
    case 'REJECTED':
      return { label: 'Falhou', tone: 'danger' };
    case 'EXPIRED':
      return { label: 'Expirado', tone: 'neutral' };
    default:
      return { label: 'Aguardando TV', tone: 'warning' };
  }
}

export interface DeviceDiagnosticsModalProps {
  device: DeviceItem | null;
  scope: DeviceScope;
  onClose: () => void;
  onActionCompleted?: () => void | Promise<void>;
  onOpenInstallApp?: (device: DeviceItem) => void;
  onOpenRemoteAssist?: (device: DeviceItem) => void;
}

export const DeviceDiagnosticsModal: React.FC<DeviceDiagnosticsModalProps> = ({
  device,
  scope,
  onClose,
  onActionCompleted,
  onOpenInstallApp,
  onOpenRemoteAssist,
}) => {
  const tabsIdPrefix = useId().replace(/:/g, '');
  const [data, setData] = useState<DeviceDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyIssueCode, setBusyIssueCode] = useState<string | null>(null);
  const [shieldBusy, setShieldBusy] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DiagTabId>('summary');

  // Polling 3s por até 45s ao clicar em "Fazer Raio-X Agora"
  const [collecting, setCollecting] = useState(false);
  const [pollingStatus, setPollingStatus] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  const loadDiagnostics = useCallback(
    async (silent = false): Promise<DeviceDiagnosticsResponse | null> => {
      if (!device) return null;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await apiClient.getDeviceDiagnostics(scope, device.id);
        setData(res);
        return res;
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Não foi possível carregar o Raio-X desta TV Box.',
          );
        }
        return null;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [device, scope],
  );

  useEffect(() => {
    if (device) {
      setActiveTab('summary');
      setActionFeedback(null);
      setActionError(null);
      setPollingStatus(null);
      setCollecting(false);
      stopPolling();
      void loadDiagnostics(false);
    } else {
      stopPolling();
      setData(null);
      setError(null);
      setActionFeedback(null);
      setActionError(null);
      setPollingStatus(null);
      setCollecting(false);
    }
  }, [device, loadDiagnostics, stopPolling]);

  const handleTriggerCollectDiagnostics = async () => {
    if (!device) return;
    stopPolling();
    setCollecting(true);
    setActionError(null);
    setActionFeedback(null);
    const previousSnapshotId = data?.latest_snapshot?.id ?? null;
    const previousSnapshotAt = data?.latest_snapshot?.created_at ?? null;

    try {
      await apiClient.sendRemoteCommand(scope, device.id, 'COLLECT_DIAGNOSTICS', {
        include_speedtest: true,
      });
      setPollingStatus(
        'Raio-X enviado! Aguardando resposta da TV Box com teste de velocidade (Modo Suporte 5s ativo)...',
      );
      let elapsedSec = 0;

      pollTimerRef.current = window.setInterval(async () => {
        elapsedSec += 3;
        const fresh = await loadDiagnostics(true);
        const nextId = fresh?.latest_snapshot?.id ?? null;
        const nextAt = fresh?.latest_snapshot?.created_at ?? null;

        if (
          fresh?.latest_snapshot &&
          (nextId !== previousSnapshotId || nextAt !== previousSnapshotAt)
        ) {
          stopPolling();
          setCollecting(false);
          setPollingStatus(null);
          setActionFeedback('Novo Raio-X recebido ao vivo da TV Box com sucesso!');
          await onActionCompleted?.();
          return;
        }

        if (elapsedSec >= 45) {
          stopPolling();
          setCollecting(false);
          setPollingStatus(null);
          setActionFeedback(
            'Comando de Raio-X enfileirado na TV Box. Assim que ela ficar online, o resultado aparecerá automaticamente.',
          );
        }
      }, 3000);
    } catch (err) {
      setCollecting(false);
      setPollingStatus(null);
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao disparar a coleta do Raio-X na TV Box.',
      );
    }
  };

  const handleCopyWhatsapp = async (customText?: string) => {
    const dev = data?.device ?? device;
    const fallback = `Resumo da TV Box ${dev?.customer_name || dev?.alias || dev?.model || ''}: Saúde ${data?.analysis.health_score ?? '—'}/100.`;
    const text = (customText || data?.analysis.whatsapp_summary_text || fallback).trim();
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setActionFeedback('Orientação copiada! Agora é só colar no WhatsApp do cliente.');
      setActionError(null);
    } else {
      setActionError('Não foi possível copiar automaticamente. Selecione o texto manualmente.');
    }
  };

  const handleIssueAction = async (issue: DiagnosticIssueItem) => {
    if (!device) return;
    const actionType: DiagnosticActionType = issue.action_type;
    if (actionType === 'NONE') return;

    if (actionType === 'COPY_WHATSAPP') {
      await handleCopyWhatsapp(issue.recommendation || data?.analysis.whatsapp_summary_text);
      return;
    }

    if (actionType === 'COLLECT_DIAGNOSTICS') {
      await handleTriggerCollectDiagnostics();
      return;
    }

    if (actionType === 'INSTALL_TV_APP' && onOpenInstallApp) {
      onClose();
      onOpenInstallApp(data?.device ?? device);
      return;
    }

    if (actionType === 'START_REMOTE_ASSIST' && onOpenRemoteAssist) {
      onClose();
      onOpenRemoteAssist(data?.device ?? device);
      return;
    }

    setBusyIssueCode(issue.code);
    setActionError(null);
    setActionFeedback(null);
    try {
      const targetDevice = data?.device ?? device;
      if (actionType === 'RUN_DEVICE_CLEAN') {
        await apiClient.sendRemoteCommand(scope, device.id, 'RUN_DEVICE_CLEAN', {
          triggered_from: 'diagnostics_1click',
        });
        setActionFeedback('Limpeza remota enviada para a TV Box! Apps essenciais ficam protegidos.');
      } else if (actionType === 'ENABLE_TV_VPN') {
        await apiClient.sendRemoteCommand(scope, device.id, 'ENABLE_TV_VPN', {
          package_name: targetDevice.tv_app_package || undefined,
          trigger_source: 'DIAGNOSTICS_1CLICK',
        });
        setActionFeedback(
          'Modo Turbo (VPN Própria) enviado para a TV Box! O App de TV ficará livre de bloqueios.',
        );
      } else if (actionType === 'UPDATE_LAUNCHER') {
        if (scope === 'partner') {
          await apiClient.installDeviceApkRemote(device.id, {
            update_launcher_self: true,
            auto_open: true,
          });
        } else {
          await apiClient.sendRemoteCommand('master', device.id, 'INSTALL_APK_REMOTE', {
            update_launcher_self: true,
            auto_open: true,
          });
        }
        setActionFeedback('Atualização do NewLauncher TV (v5.1.0) enviada para a TV Box!');
      } else if (actionType === 'UNLOCK_LAUNCHER') {
        if (scope === 'master') {
          await apiClient.unlockMasterDevice(device.id);
        } else {
          await apiClient.unlockPartnerDevice(device.id);
        }
        setActionFeedback('Comando para destravar a TV Box enviado com sucesso!');
      } else if (actionType === 'SYNC_CONFIG') {
        await apiClient.sendRemoteCommand(scope, device.id, 'SYNC_CONFIG', {
          reason: 'DIAGNOSTICS_1CLICK',
        });
        setActionFeedback('Sincronização de configuração enviada para a TV Box!');
      } else if (actionType === 'INSTALL_TV_APP') {
        await apiClient.sendRemoteCommand(scope, device.id, 'CHECK_APP_UPDATES', {
          triggered_from: 'diagnostics_1click',
        });
        setActionFeedback('Verificação e instalação do App de TV enviada para a TV Box!');
      } else if (actionType === 'OPEN_ACCESSIBILITY_GUIDE') {
        await apiClient.sendRemoteCommand(scope, device.id, 'OPEN_ACCESSIBILITY_GUIDE', {
          reason: 'OPERATOR_GUIDED_SETUP',
          highlight_features: ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'],
        });
        setActionFeedback(
          'Guia do Assistente de Acessibilidade aberto na TV Box! Acompanhe no próximo sinal.',
        );
      } else if (actionType === 'CLEAR_TV_APP_CACHE') {
        await apiClient.sendRemoteCommand(scope, device.id, 'CLEAR_TV_APP_CACHE', {
          package_name: targetDevice.tv_app_package || undefined,
          reason: 'DIAGNOSTICS_1CLICK_CACHE_ONLY',
          relaunch_after: true,
        });
        setActionFeedback(
          'Limpeza exclusiva de cache do App de TV enviada! Login e senha são 100% preservados.',
        );
      } else if (actionType === 'ENABLE_DNS_SHIELD') {
        await apiClient.updateDeviceShield(scope, device.id, {
          dns_shield_enabled: true,
          sync_now: true,
        });
        setActionFeedback(
          'Escudo DNS Anti-Vírus (10.90.1.1) ativado e sincronizado para esta TV Box!',
        );
      } else if (actionType === 'QUARANTINE_PARASITES') {
        const safeTargets = combinedParasites.filter(
          (pkg) => !isProtectedFromQuarantine(pkg, targetDevice.tv_app_package),
        );
        await apiClient.sendRemoteCommand(scope, device.id, 'QUARANTINE_APPS', {
          enabled: true,
          packages: safeTargets,
          mode: 'ADD',
          auto_block_known_risk: true,
        });
        setActionFeedback(
          safeTargets.length > 0
            ? `${safeTargets.length} app(s) de risco enviados para a Quarentena Ativa!`
            : 'Quarentena Ativa habilitada para bloquear parasitas conhecidos automaticamente.',
        );
      } else if (actionType === 'START_REMOTE_ASSIST') {
        setActionFeedback('Abra o botão "Ver Tela / Controle Remoto" no topo para iniciar a sessão.');
      }
      await loadDiagnostics(true);
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível executar esta ação remota agora.',
      );
    } finally {
      setBusyIssueCode(null);
    }
  };

  const handleSelectVpnMode = async (mode: VpnOperationMode) => {
    if (!device) return;
    setShieldBusy(`vpn-mode-${mode}`);
    setActionError(null);
    setActionFeedback(null);
    try {
      const res = await apiClient.updateDeviceShield(scope, device.id, {
        vpn_operation_mode: mode,
        sync_now: true,
      });
      const resolvedMode: VpnOperationMode = res.vpn_operation_mode ?? mode;
      setData((prev) =>
        prev
          ? {
              ...prev,
              device: {
                ...prev.device,
                vpn_operation_mode: resolvedMode,
              },
            }
          : prev,
      );
      setActionFeedback(
        res.message ||
          (resolvedMode === 'FIXED_24H'
            ? 'Modo Fixa 24h salvo e sincronizado com o aparelho!'
            : 'Modo Automática (Só no Bloqueio) salvo e sincronizado com o aparelho!'),
      );
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível alterar o modo de operação da VPN Própria agora.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleToggleDnsShield = async () => {
    if (!device) return;
    const nextEnabled = !dnsShieldEnabled;
    setShieldBusy('dns');
    setActionError(null);
    setActionFeedback(null);
    try {
      await apiClient.updateDeviceShield(scope, device.id, {
        dns_shield_enabled: nextEnabled,
        sync_now: true,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              device: { ...prev.device, dns_shield_enabled: nextEnabled },
              latest_snapshot: prev.latest_snapshot
                ? {
                    ...prev.latest_snapshot,
                    payload: {
                      ...prev.latest_snapshot.payload,
                      dns_shield_enabled: nextEnabled,
                    },
                  }
                : null,
            }
          : prev,
      );
      setActionFeedback(
        nextEnabled
          ? 'Escudo DNS Anti-Vírus (10.90.1.1) ativado na TV Box!'
          : 'Escudo DNS Anti-Vírus desativado (retornando ao DNS padrão).',
      );
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível alterar o Escudo DNS Anti-Vírus agora.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleToggleQuarantine = async () => {
    if (!device) return;
    const nextEnabled = !quarantineEnabled;
    setShieldBusy('quarantine-toggle');
    setActionError(null);
    setActionFeedback(null);
    try {
      await apiClient.updateDeviceShield(scope, device.id, {
        quarantine_enabled: nextEnabled,
        quarantined_packages: quarantinedPackages,
        sync_now: true,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              device: { ...prev.device, quarantine_enabled: nextEnabled },
              latest_snapshot: prev.latest_snapshot
                ? {
                    ...prev.latest_snapshot,
                    payload: {
                      ...prev.latest_snapshot.payload,
                      quarantine_enabled: nextEnabled,
                    },
                  }
                : null,
            }
          : prev,
      );
      setActionFeedback(
        nextEnabled
          ? 'Quarentena Ativa ligada! Apps parasitas serão bloqueados automaticamente na TV.'
          : 'Quarentena Ativa pausada nesta TV Box.',
      );
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível alterar o status da Quarentena Ativa.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleQuarantinePackageAction = async (
    pkg: string,
    mode: 'ADD' | 'REMOVE' | 'CLEAR',
  ) => {
    if (!device) return;
    const tvPkg = effectiveDevice?.tv_app_package;
    if (mode === 'ADD' && isProtectedFromQuarantine(pkg, tvPkg)) {
      setActionError(
        `Proteção Anti-Brick: "${pkg}" é essencial para a TV Box e nunca pode entrar na quarentena.`,
      );
      return;
    }

    setShieldBusy(`q-${mode}-${pkg}`);
    setActionError(null);
    setActionFeedback(null);
    try {
      const targetList = mode === 'CLEAR' ? [] : [pkg];
      const nextList =
        mode === 'CLEAR'
          ? []
          : mode === 'ADD'
            ? Array.from(new Set([...quarantinedPackages, pkg]))
            : quarantinedPackages.filter((item) => item.toLowerCase() !== pkg.toLowerCase());
      const nextEnabled = mode === 'ADD' ? true : quarantineEnabled;

      await apiClient.sendRemoteCommand(scope, device.id, 'QUARANTINE_APPS', {
        enabled: nextEnabled,
        packages: targetList,
        mode,
        auto_block_known_risk: true,
      });

      setData((prev) =>
        prev
          ? {
              ...prev,
              device: {
                ...prev.device,
                quarantine_enabled: nextEnabled,
                quarantined_packages: nextList,
              },
              latest_snapshot: prev.latest_snapshot
                ? {
                    ...prev.latest_snapshot,
                    payload: {
                      ...prev.latest_snapshot.payload,
                      quarantine_enabled: nextEnabled,
                      quarantined_packages: nextList,
                    },
                  }
                : null,
            }
          : prev,
      );

      setActionFeedback(
        mode === 'ADD'
          ? `"${pkg}" colocado na Quarentena Ativa com sucesso!`
          : mode === 'REMOVE'
            ? `"${pkg}" removido da Quarentena Ativa.`
            : 'Lista manual de quarentena limpa com sucesso.',
      );
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível atualizar a quarentena deste aplicativo.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleClearAppCache = async (packageName: string, label?: string) => {
    if (!device || !packageName) return;
    setShieldBusy(`cache-${packageName}`);
    setActionError(null);
    setActionFeedback(null);
    try {
      await apiClient.sendRemoteCommand(scope, device.id, 'CLEAR_TV_APP_CACHE', {
        package_name: packageName,
        reason: 'DIAGNOSTICS_TOP_STORAGE_CACHE_ONLY',
        relaunch_after: true,
      });
      setActionFeedback(
        `Limpeza exclusiva de cache enviada para "${label || packageName}"! Login e configurações permanecem intactos.`,
      );
      await loadDiagnostics(true);
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível enviar a limpeza de cache agora.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleGuideAccessibility = async () => {
    if (!device) return;
    setShieldBusy('a11y');
    setActionError(null);
    setActionFeedback(null);
    try {
      await apiClient.sendRemoteCommand(scope, device.id, 'OPEN_ACCESSIBILITY_GUIDE', {
        reason: 'OPERATOR_GUIDED_SETUP',
        highlight_features: ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'],
      });
      setActionFeedback(
        'Guia do Assistente de Acessibilidade enviado para a tela da TV Box!',
      );
      await loadDiagnostics(true);
      await onActionCompleted?.();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao abrir o guia de acessibilidade na TV Box.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % DIAG_TABS.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + DIAG_TABS.length) % DIAG_TABS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = DIAG_TABS.length - 1;
    else return;

    event.preventDefault();
    const nextTab = DIAG_TABS[nextIdx];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const effectiveDevice = data?.device ?? device;
  const isFireStick = effectiveDevice?.device_type === 'FIRESTICK_VPN_ONLY';
  const currentVpnMode: VpnOperationMode =
    effectiveDevice?.vpn_operation_mode === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK';
  const snapshot = data?.latest_snapshot ?? null;
  const payload = snapshot?.payload ?? null;
  const analysis = data?.analysis ?? null;
  const latestHb = data?.recent_heartbeats?.[0] ?? null;

  const androidInfo = resolveAndroidDisplay(
    payload?.android_version ?? effectiveDevice?.android_version,
    payload?.api_level ?? effectiveDevice?.api_level,
  );
  const onlineBadge = getOnlineStatusBadge(effectiveDevice?.online_status || 'OFFLINE');
  const vpnBadge = getVpnStatusBadge(
    effectiveDevice?.vpn_status || 'OFF',
    effectiveDevice?.direct_ok,
  );

  const wifiRssi = payload?.wifi_rssi ?? payload?.wifi_rssi_dbm ?? latestHb?.wifi_rssi ?? null;
  const wifiQuality = resolveWifiQuality(wifiRssi);
  const speedQuality = resolveSpeedQuality(payload?.download_mbps);

  const combinedFirmwareSignals = useMemo(() => {
    const set = new Set<string>();
    for (const sig of payload?.firmware_compromise_signals ?? []) {
      if (sig) set.add(sig);
    }
    for (const sig of data?.latest_clean_report?.firmware_compromise_signals ?? []) {
      if (sig) set.add(sig);
    }
    return Array.from(set);
  }, [payload?.firmware_compromise_signals, data?.latest_clean_report?.firmware_compromise_signals]);

  const combinedParasites = useMemo(() => {
    const set = new Set<string>();
    for (const p of payload?.active_parasites ?? []) if (p) set.add(p);
    for (const p of data?.latest_clean_report?.remaining_risk_packages ?? []) if (p) set.add(p);
    for (const p of data?.latest_clean_report?.system_dropper_packages ?? []) if (p) set.add(p);
    return Array.from(set);
  }, [
    payload?.active_parasites,
    data?.latest_clean_report?.remaining_risk_packages,
    data?.latest_clean_report?.system_dropper_packages,
  ]);

  const scoreToneClass =
    analysis?.overall_status === 'CRITICAL'
      ? 'nl-diag-score-critical'
      : analysis?.overall_status === 'WARNING'
        ? 'nl-diag-score-warning'
        : 'nl-diag-score-ok';

  const renderIssueActionIcon = (actionType: DiagnosticActionType) => {
    switch (actionType) {
      case 'RUN_DEVICE_CLEAN':
        return <Sparkles size={14} aria-hidden="true" />;
      case 'ENABLE_TV_VPN':
        return <Zap size={14} aria-hidden="true" />;
      case 'UPDATE_LAUNCHER':
      case 'INSTALL_TV_APP':
        return <Download size={14} aria-hidden="true" />;
      case 'UNLOCK_LAUNCHER':
        return <Unlock size={14} aria-hidden="true" />;
      case 'SYNC_CONFIG':
        return <RefreshCw size={14} aria-hidden="true" />;
      case 'COLLECT_DIAGNOSTICS':
        return <Activity size={14} aria-hidden="true" />;
      case 'COPY_WHATSAPP':
        return <Copy size={14} aria-hidden="true" />;
      case 'OPEN_ACCESSIBILITY_GUIDE':
        return <ShieldCheck size={14} aria-hidden="true" />;
      case 'CLEAR_TV_APP_CACHE':
        return <Eraser size={14} aria-hidden="true" />;
      case 'START_REMOTE_ASSIST':
        return <Monitor size={14} aria-hidden="true" />;
      case 'ENABLE_DNS_SHIELD':
        return <Globe size={14} aria-hidden="true" />;
      case 'QUARANTINE_PARASITES':
        return <Ban size={14} aria-hidden="true" />;
      default:
        return null;
    }
  };

  const renderIssueActionBtnClass = (actionType: DiagnosticActionType): string => {
    switch (actionType) {
      case 'RUN_DEVICE_CLEAN':
      case 'CLEAR_TV_APP_CACHE':
        return 'nl-btn-clean';
      case 'ENABLE_TV_VPN':
      case 'ENABLE_DNS_SHIELD':
        return 'nl-btn-vpn';
      case 'START_REMOTE_ASSIST':
        return 'nl-btn-remote-assist';
      case 'QUARANTINE_PARASITES':
        return 'nl-btn-warning';
      case 'UPDATE_LAUNCHER':
      case 'UNLOCK_LAUNCHER':
        return 'nl-btn-success';
      case 'COLLECT_DIAGNOSTICS':
      case 'INSTALL_TV_APP':
      case 'OPEN_ACCESSIBILITY_GUIDE':
        return 'nl-btn-primary';
      default:
        return 'nl-btn-secondary';
    }
  };

  const defaultActionLabel = (actionType: DiagnosticActionType): string => {
    switch (actionType) {
      case 'RUN_DEVICE_CLEAN':
        return 'Limpar TV agora';
      case 'ENABLE_TV_VPN':
        return 'Ativar Modo Turbo';
      case 'UPDATE_LAUNCHER':
        return 'Atualizar NewLauncher';
      case 'INSTALL_TV_APP':
        return 'Instalar App de TV';
      case 'UNLOCK_LAUNCHER':
        return 'Destravar TV';
      case 'SYNC_CONFIG':
        return 'Sincronizar Config';
      case 'COLLECT_DIAGNOSTICS':
        return 'Fazer Raio-X Agora';
      case 'COPY_WHATSAPP':
        return 'Copiar orientação';
      case 'OPEN_ACCESSIBILITY_GUIDE':
        return 'Guiar Acessibilidade';
      case 'CLEAR_TV_APP_CACHE':
        return 'Limpar só Cache';
      case 'START_REMOTE_ASSIST':
        return 'Ver Tela / Controlar';
      case 'ENABLE_DNS_SHIELD':
        return 'Ativar Escudo DNS';
      case 'QUARANTINE_PARASITES':
        return 'Quarentenar Parasitas';
      default:
        return '';
    }
  };

  const catalogTvApp = data?.device.catalog_tv_app ?? null;
  const installedCert = payload?.tv_app_cert_sha256 ?? effectiveDevice?.tv_app_cert_sha256 ?? null;
  const catalogCert = catalogTvApp?.cert_sha256 ?? null;
  const certMismatch = Boolean(
    installedCert &&
      catalogCert &&
      installedCert.toLowerCase() !== catalogCert.toLowerCase(),
  );

  const installNonMarket =
    payload?.install_non_market_apps ?? effectiveDevice?.install_non_market_apps ?? null;
  const isDefaultHome = payload?.is_default_home ?? effectiveDevice?.is_default_home ?? null;
  const isDeviceOwner = payload?.is_device_owner ?? effectiveDevice?.device_owner_active ?? false;
  const ramTotal = payload?.ram_total_mb ?? effectiveDevice?.ram_mb ?? null;
  const ramFree = payload?.ram_free_mb ?? latestHb?.ram_free_mb ?? null;
  const storageTotal =
    payload?.storage_total_mb ?? effectiveDevice?.storage_total_mb ?? latestHb?.storage_total_mb ?? null;
  const storageFree =
    payload?.storage_free_mb ?? effectiveDevice?.storage_free_mb ?? latestHb?.storage_free_mb ?? null;

  // Dados v5.0.0: Blindagem, Top 15 Storage, ISP Block Probe & Quarentena
  const accessibilityEnabled = Boolean(
    payload?.accessibility_enabled ?? effectiveDevice?.accessibility_enabled ?? false,
  );
  const usageStatsEnabled = Boolean(
    payload?.usage_stats_enabled ?? effectiveDevice?.usage_stats_enabled ?? false,
  );
  const quarantineEnabled = Boolean(
    payload?.quarantine_enabled ?? effectiveDevice?.quarantine_enabled ?? false,
  );
  const quarantinedPackages = useMemo(() => {
    const rawList =
      payload?.quarantined_packages && payload.quarantined_packages.length > 0
        ? payload.quarantined_packages
        : effectiveDevice?.quarantined_packages ?? [];
    return Array.from(new Set(rawList.filter(Boolean)));
  }, [payload?.quarantined_packages, effectiveDevice?.quarantined_packages]);
  const quarantinedSetLower = useMemo(
    () => new Set(quarantinedPackages.map((p) => p.toLowerCase())),
    [quarantinedPackages],
  );
  const quarantineBlocksCount = Number(
    payload?.quarantine_blocks_count ?? effectiveDevice?.quarantine_blocks_count ?? 0,
  );
  const dnsShieldEnabled = Boolean(
    payload?.dns_shield_enabled ?? effectiveDevice?.dns_shield_enabled ?? false,
  );
  const selfHealEvents = Number(
    payload?.tv_app_self_heal_events ?? effectiveDevice?.tv_app_self_heal_events ?? 0,
  );
  const ispBlockProbe = payload?.isp_block_probe ?? effectiveDevice?.isp_block_probe ?? null;
  const ispBlockDetected = Boolean(
    ispBlockProbe &&
      (ispBlockProbe.dns_hijack_suspected === true ||
        (ispBlockProbe.control_plane_ok === true && ispBlockProbe.direct_tv_ok === false)),
  );
  const storageTopApps = useMemo(() => {
    const list =
      payload?.storage_top_apps && payload.storage_top_apps.length > 0
        ? payload.storage_top_apps
        : effectiveDevice?.storage_top_apps ?? [];
    return [...list].sort((a, b) => b.total_mb - a.total_mb).slice(0, 15);
  }, [payload?.storage_top_apps, effectiveDevice?.storage_top_apps]);
  const maxStorageAppMb = useMemo(
    () => Math.max(...storageTopApps.map((a) => a.total_mb), 1),
    [storageTopApps],
  );

  const modalTitle = effectiveDevice?.customer_name
    ? `Raio-X da TV — ${effectiveDevice.customer_name}`
    : `Raio-X da TV — ${effectiveDevice?.alias || effectiveDevice?.model || ''}`;

  const renderVpnModeSelector = () => (
    <div
      className="nl-v44-switch-row"
      data-testid="firevpn-mode-selector"
      style={{ flexWrap: 'wrap', gap: 12 }}
    >
      <div style={{ minWidth: 0, flex: '1 1 240px' }}>
        <div className="nl-row" style={{ gap: 8 }}>
          <Zap size={16} aria-hidden="true" style={{ color: '#34d399' }} />
          <strong style={{ fontSize: 14 }}>Modo de Operação da VPN Própria</strong>
          <StatusBadge tone={currentVpnMode === 'FIXED_24H' ? 'warning' : 'success'}>
            {currentVpnMode === 'FIXED_24H' ? 'Fixa 24h' : 'Auto no Bloqueio'}
          </StatusBadge>
        </div>
        <div className="nl-helper" style={{ marginTop: 2 }}>
          Escolha se a VPN Própria liga somente quando a operadora bloqueia ou permanece fixa 24h
          apenas para o App de TV.
        </div>
      </div>
      <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`nl-btn nl-btn-sm ${currentVpnMode === 'AUTO_ON_BLOCK' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
          aria-pressed={currentVpnMode === 'AUTO_ON_BLOCK'}
          disabled={shieldBusy !== null}
          aria-busy={shieldBusy === 'vpn-mode-AUTO_ON_BLOCK'}
          data-testid="vpn-mode-auto-btn"
          onClick={() => void handleSelectVpnMode('AUTO_ON_BLOCK')}
        >
          {shieldBusy === 'vpn-mode-AUTO_ON_BLOCK'
            ? 'Salvando...'
            : 'Automática (Só no Bloqueio)'}
        </button>
        <button
          type="button"
          className={`nl-btn nl-btn-sm ${currentVpnMode === 'FIXED_24H' ? 'nl-btn-warning' : 'nl-btn-secondary'}`}
          aria-pressed={currentVpnMode === 'FIXED_24H'}
          disabled={shieldBusy !== null}
          aria-busy={shieldBusy === 'vpn-mode-FIXED_24H'}
          data-testid="vpn-mode-fixed-btn"
          onClick={() => void handleSelectVpnMode('FIXED_24H')}
        >
          {shieldBusy === 'vpn-mode-FIXED_24H' ? 'Salvando...' : 'Fixa 24h'}
        </button>
      </div>
    </div>
  );

  return (
    <Modal
      open={Boolean(device)}
      size="lg"
      title={modalTitle}
      subtitle="Diagnóstico inteligente em linguagem simples para descobrir e resolver travamentos à distância."
      onClose={onClose}
    >
      {device ? (
        <div
          data-testid="device-diagnostics-modal"
          aria-busy={loading || collecting}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          {/* Cabeçalho operacional do Raio-X */}
          <div className="nl-diag-header-bar">
            <div className="nl-row" style={{ gap: 12, alignItems: 'center', minWidth: 0, flex: '1 1 280px' }}>
              {analysis ? (
                <div
                  className={`nl-diag-score-ring ${scoreToneClass}`}
                  aria-label={`Pontuação de saúde: ${analysis.health_score} de 100`}
                  data-testid="diag-health-score"
                >
                  {analysis.health_score}
                </div>
              ) : null}

              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {effectiveDevice?.customer_name || effectiveDevice?.alias || effectiveDevice?.model}
                </div>
                <div className="nl-helper" data-testid="diag-android-info">
                  {effectiveDevice?.model} • {androidInfo.label}
                </div>
                <div className="nl-row" style={{ gap: 6 }}>
                  {isFireStick ? (
                    <>
                      <StatusBadge tone="primary">Fire Stick (Só VPN)</StatusBadge>
                      <StatusBadge tone={currentVpnMode === 'FIXED_24H' ? 'warning' : 'success'}>
                        {currentVpnMode === 'FIXED_24H' ? 'Fixa 24h' : 'Auto no Bloqueio'}
                      </StatusBadge>
                    </>
                  ) : null}
                  <StatusBadge tone={onlineBadge.tone}>{onlineBadge.label}</StatusBadge>
                  <StatusBadge tone={vpnBadge.tone}>
                    <Shield size={11} aria-hidden="true" /> {vpnBadge.label}
                  </StatusBadge>
                  {androidInfo.spoofed ? (
                    <StatusBadge tone="warning">Android Falsificado</StatusBadge>
                  ) : null}
                  {data?.support_fast_poll_active ? (
                    <StatusBadge tone="primary">Modo Suporte 5s</StatusBadge>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="nl-row" style={{ gap: 8 }}>
              {onOpenRemoteAssist && effectiveDevice ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-remote-assist"
                  data-testid="diag-open-remote-assist-btn"
                  onClick={() => {
                    onClose();
                    onOpenRemoteAssist(effectiveDevice);
                  }}
                >
                  <Monitor size={16} aria-hidden="true" />
                  Ver Tela / Controle Remoto
                </button>
              ) : null}

              <button
                type="button"
                className="nl-btn nl-btn-primary"
                disabled={collecting || loading}
                aria-busy={collecting}
                data-testid="diag-collect-now-btn"
                onClick={() => void handleTriggerCollectDiagnostics()}
              >
                <Activity size={16} aria-hidden="true" />
                {collecting ? 'Coletando Raio-X...' : 'Fazer Raio-X Agora'}
              </button>

              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                disabled={loading || !data}
                data-testid="diag-copy-whatsapp-btn"
                onClick={() => void handleCopyWhatsapp()}
              >
                <Copy size={15} aria-hidden="true" />
                Copiar dica p/ WhatsApp
              </button>
            </div>
          </div>

          {pollingStatus ? (
            <div
              className="nl-banner nl-banner-info"
              role="status"
              aria-live="polite"
              data-testid="diag-polling-banner"
            >
              <RefreshCw size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{pollingStatus}</span>
            </div>
          ) : null}

          {actionFeedback ? (
            <div
              className="nl-banner nl-banner-success"
              role="status"
              aria-live="polite"
              data-testid="diag-action-feedback"
            >
              <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{actionFeedback}</span>
            </div>
          ) : null}

          {actionError ? (
            <div className="nl-banner nl-banner-danger" role="alert" aria-live="assertive">
              <AlertTriangle size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{actionError}</span>
            </div>
          ) : null}

          {error ? <ErrorBanner message={error} onRetry={() => void loadDiagnostics(false)} /> : null}
          {loading && !data ? <LoadingBlock label="Analisando saúde completa da TV Box..." /> : null}

          {data && isFireStick ? renderVpnModeSelector() : null}

          {data && analysis ? (
            <>
              {/* Navegação por Abas Acessíveis (tablist + setas) */}
              <div
                className="nl-diag-tabs"
                role="tablist"
                aria-label="Seções do Raio-X da TV Box"
              >
                {DIAG_TABS.map((tab, idx) => {
                  const isSelected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[tab.id] = el;
                      }}
                      id={`${tabsIdPrefix}-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls={`${tabsIdPrefix}-panel-${tab.id}`}
                      tabIndex={isSelected ? 0 : -1}
                      className="nl-diag-tab"
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* ABA 1: RESUMO & PROBLEMAS */}
              {activeTab === 'summary' ? (
                <div
                  id={`${tabsIdPrefix}-panel-summary`}
                  role="tabpanel"
                  aria-labelledby={`${tabsIdPrefix}-tab-summary`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                >
                  <div className="nl-between">
                    <div className="nl-helper nl-tabular">
                      Última comunicação: <strong>{formatRelativeSeen(effectiveDevice?.last_seen_at)}</strong>
                      {snapshot
                        ? ` • Último Raio-X completo: ${formatDateTime(snapshot.created_at)}`
                        : ' • Ainda sem Raio-X sob demanda (exibindo análise automática dos sinais recentes)'}
                    </div>
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      disabled={loading}
                      onClick={() => void loadDiagnostics(false)}
                    >
                      <RefreshCw size={13} aria-hidden="true" /> Atualizar
                    </button>
                  </div>

                  {/* Cartões de Diagnóstico Automático */}
                  {analysis.issues.length === 0 ? (
                    <div className="nl-diag-issue-card nl-diag-issue-ok">
                      <div className="nl-row" style={{ gap: 8 }}>
                        <CheckCircle2 size={18} color="#6ee7b7" aria-hidden="true" />
                        <strong>Nenhum problema encontrado nesta TV Box</strong>
                      </div>
                      <p className="nl-helper" style={{ margin: 0, color: '#d1fae5' }}>
                        A conexão, o armazenamento e o NewLauncher estão operando dentro do esperado.
                      </p>
                    </div>
                  ) : (
                    <div
                      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                      data-testid="diag-issues-list"
                    >
                      {analysis.issues.map((issue) => {
                        const meta = getSeverityMeta(issue.severity);
                        const btnLabel =
                          issue.action_label?.trim() || defaultActionLabel(issue.action_type);
                        const showBtn = issue.action_type !== 'NONE' && Boolean(btnLabel);
                        const isBusy = busyIssueCode === issue.code;

                        return (
                          <article
                            key={issue.code}
                            className={`nl-diag-issue-card ${meta.cardClass}`}
                            data-testid={`diag-issue-${issue.code}`}
                          >
                            <div className="nl-between" style={{ alignItems: 'flex-start', gap: 10 }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 260px' }}>
                                <div className="nl-row" style={{ gap: 8 }}>
                                  <StatusBadge tone={meta.badgeTone}>{meta.badgeLabel}</StatusBadge>
                                  <strong style={{ fontSize: 14.5 }}>{issue.title}</strong>
                                </div>
                                <p style={{ margin: '2px 0 0', fontSize: 13.5, color: 'var(--nl-text)' }}>
                                  {issue.description}
                                </p>
                                {issue.recommendation ? (
                                  <p className="nl-helper" style={{ margin: '2px 0 0' }}>
                                    <strong>O que fazer:</strong> {issue.recommendation}
                                  </p>
                                ) : null}
                              </div>

                              {showBtn ? (
                                <button
                                  type="button"
                                  className={`nl-btn nl-btn-sm ${renderIssueActionBtnClass(issue.action_type)}`}
                                  disabled={isBusy || collecting}
                                  aria-busy={isBusy}
                                  data-testid={`diag-issue-action-${issue.code}`}
                                  onClick={() => void handleIssueAction(issue)}
                                >
                                  {renderIssueActionIcon(issue.action_type)}
                                  {isBusy ? 'Executando...' : btnLabel}
                                </button>
                              ) : null}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {analysis.whatsapp_summary_text ? (
                    <section className="nl-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="nl-between">
                        <strong style={{ fontSize: 13.5 }}>Mensagem pronta para enviar no WhatsApp</strong>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          onClick={() => void handleCopyWhatsapp(analysis.whatsapp_summary_text)}
                        >
                          <Copy size={13} aria-hidden="true" /> Copiar texto
                        </button>
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          whiteSpace: 'pre-wrap',
                          fontFamily: 'inherit',
                          fontSize: 12.5,
                          color: 'var(--nl-text-muted)',
                          lineHeight: 1.45,
                        }}
                      >
                        {analysis.whatsapp_summary_text}
                      </pre>
                    </section>
                  ) : null}
                </div>
              ) : null}

              {/* ABA 2: INTERNET & VELOCIDADE */}
              {activeTab === 'network' ? (
                <div
                  id={`${tabsIdPrefix}-panel-network`}
                  role="tabpanel"
                  aria-labelledby={`${tabsIdPrefix}-tab-network`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <div className="nl-diag-metric-grid">
                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Tipo de Conexão</span>
                      <span className="nl-diag-metric-value">
                        {payload?.network_type || latestHb?.network_type || 'Não reportado'}
                      </span>
                      <span className="nl-helper">
                        IP Local: {payload?.local_ip || effectiveDevice?.local_ip || '—'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Sinal Wi-Fi (dBm)</span>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <span className="nl-diag-metric-value">
                          {typeof wifiRssi === 'number' ? `${wifiRssi} dBm` : '—'}
                        </span>
                        <StatusBadge tone={wifiQuality.tone}>{wifiQuality.label}</StatusBadge>
                      </div>
                      <span className="nl-helper">
                        {payload?.wifi_frequency_mhz ? `${payload.wifi_frequency_mhz} MHz` : 'Acima de -70 dBm é ideal'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Latência até o Servidor</span>
                      <span className="nl-diag-metric-value">
                        {typeof payload?.server_latency_ms === 'number'
                          ? `${payload.server_latency_ms} ms`
                          : '—'}
                      </span>
                      <span className="nl-helper">
                        DNS: {payload?.dns_ok === true ? 'Respondendo OK' : payload?.dns_ok === false ? 'Falha de DNS' : 'Não medido'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Velocidade Medida</span>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <span className="nl-diag-metric-value">
                          {typeof payload?.download_mbps === 'number'
                            ? `${payload.download_mbps.toFixed(1)} Mbps`
                            : '—'}
                        </span>
                        <StatusBadge tone={speedQuality.tone}>{speedQuality.label}</StatusBadge>
                      </div>
                      <span className="nl-helper">
                        Teste sob demanda (1 MB via rota direta)
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Protocolos IPv4 / IPv6</span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                        IPv4: {payload?.has_ipv4 === true ? 'Sim' : payload?.has_ipv4 === false ? 'Não' : '—'} • IPv6:{' '}
                        {payload?.has_ipv6 === true ? 'Sim' : payload?.has_ipv6 === false ? 'Não' : '—'}
                      </span>
                      <span className="nl-helper">
                        IP Público: {payload?.public_ip || effectiveDevice?.public_ip || '—'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Status VPN & Conflitos</span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                        {vpnBadge.label}
                      </span>
                      <span className="nl-helper">
                        Outra VPN ativa:{' '}
                        {payload?.third_party_vpn_active === true
                          ? 'Sim (pode conflitar!)'
                          : payload?.third_party_vpn_active === false
                            ? 'Não'
                            : 'Não verificado'}
                      </span>
                    </div>
                  </div>

                  {/* Card v5.0.0: Teste de Bloqueio de Operadora (DNS vs DoH) */}
                  <section
                    className={`nl-v5-diag-panel ${ispBlockDetected ? 'nl-v5-diag-panel-danger' : ''}`}
                    aria-label="Teste de bloqueio de operadora DNS versus DoH"
                    data-testid="diag-isp-block-card"
                  >
                    <div className="nl-between" style={{ gap: 8 }}>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <Globe size={16} aria-hidden="true" style={{ color: '#38bdf8' }} />
                        <strong style={{ fontSize: 14 }}>
                          Teste de Bloqueio de Operadora (DNS vs DoH)
                        </strong>
                      </div>
                      {ispBlockProbe ? (
                        <StatusBadge tone={ispBlockDetected ? 'danger' : 'success'}>
                          {ispBlockDetected
                            ? 'Bloqueio / Desvio de DNS Detectado'
                            : 'Sem Bloqueio Detectado'}
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">Aguardando Raio-X v5.1.0</StatusBadge>
                      )}
                    </div>

                    {ispBlockProbe ? (
                      <>
                        <div className="nl-diag-metric-grid">
                          <div className="nl-diag-metric-box">
                            <span className="nl-diag-metric-label">DNS da Operadora</span>
                            <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                              {ispBlockProbe.system_dns_ok === true
                                ? 'OK'
                                : ispBlockProbe.system_dns_ok === false
                                  ? 'Falhou / Bloqueado'
                                  : 'Não testado'}
                            </span>
                          </div>
                          <div className="nl-diag-metric-box">
                            <span className="nl-diag-metric-label">DNS Criptografado (DoH)</span>
                            <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                              {ispBlockProbe.doh_dns_ok === true
                                ? 'Respondeu OK'
                                : ispBlockProbe.doh_dns_ok === false
                                  ? 'Falhou'
                                  : 'Não testado'}
                            </span>
                          </div>
                          <div className="nl-diag-metric-box">
                            <span className="nl-diag-metric-label">Rota Direta p/ App TV</span>
                            <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                              {ispBlockProbe.direct_tv_ok === true
                                ? 'Livre'
                                : ispBlockProbe.direct_tv_ok === false
                                  ? 'Bloqueada'
                                  : 'Não testado'}
                            </span>
                          </div>
                          <div className="nl-diag-metric-box">
                            <span className="nl-diag-metric-label">Suspeita de DNS Hijack</span>
                            <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                              {ispBlockProbe.dns_hijack_suspected === true
                                ? 'Sim (Operadora bloqueando)'
                                : ispBlockProbe.dns_hijack_suspected === false
                                  ? 'Não'
                                  : '—'}
                            </span>
                          </div>
                        </div>
                        {ispBlockProbe.blocked_endpoints &&
                        ispBlockProbe.blocked_endpoints.length > 0 ? (
                          <div className="nl-helper nl-mono">
                            Endereços afetados: {ispBlockProbe.blocked_endpoints.join(', ')}
                          </div>
                        ) : null}
                        {ispBlockProbe.details ? (
                          <div className="nl-helper">{ispBlockProbe.details}</div>
                        ) : null}
                        {ispBlockDetected ? (
                          <div>
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-vpn"
                              disabled={busyIssueCode !== null}
                              onClick={() =>
                                void handleIssueAction({
                                  code: 'ISP_BLOCK_MANUAL_VPN',
                                  severity: 'CRITICAL',
                                  title: 'Ativar VPN Própria',
                                  description: '',
                                  action_type: 'ENABLE_TV_VPN',
                                  action_label: 'Ativar VPN Própria',
                                })
                              }
                            >
                              <Zap size={14} aria-hidden="true" /> Ativar VPN Própria Agora
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="nl-helper">
                        Clique em <strong>Fazer Raio-X Agora</strong> para comparar o DNS da
                        operadora com DNS criptografado (DoH) e confirmar se há bloqueio de canais.
                      </div>
                    )}
                  </section>

                  {/* Toggle 1-clique v5.0.0: Escudo DNS Anti-Vírus (10.90.1.1) */}
                  <div className="nl-v44-switch-row" data-testid="diag-dns-shield-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <ShieldCheck size={16} aria-hidden="true" style={{ color: '#34d399' }} />
                        <strong style={{ fontSize: 14 }}>
                          Escudo DNS Anti-Vírus (10.90.1.1)
                        </strong>
                        <StatusBadge tone={dnsShieldEnabled ? 'success' : 'neutral'}>
                          {dnsShieldEnabled ? 'Ativo' : 'Desligado'}
                        </StatusBadge>
                      </div>
                      <div className="nl-helper" style={{ marginTop: 2 }}>
                        Bloqueia automaticamente domínios de droppers FOTA, botnets BadBox/Vo1d e
                        anúncios maliciosos quando a VPN Própria está conectada.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={dnsShieldEnabled}
                      aria-label="Ativar ou desativar Escudo DNS Anti-Vírus (10.90.1.1)"
                      className="nl-v44-switch-btn"
                      disabled={shieldBusy === 'dns'}
                      data-testid="diag-dns-shield-toggle"
                      onClick={() => void handleToggleDnsShield()}
                    >
                      <span className="nl-v44-switch-thumb" aria-hidden="true" />
                    </button>
                  </div>

                  {!isFireStick ? renderVpnModeSelector() : null}

                  <section aria-label="Últimos eventos de conectividade">
                    <h3 style={{ margin: '0 0 8px', fontSize: 14.5 }}>
                      <Wifi size={15} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 6 }} />
                      Últimos eventos de conectividade ({data.recent_connectivity_events.length})
                    </h3>
                    {data.recent_connectivity_events.length === 0 ? (
                      <div className="nl-helper">
                        Nenhum evento de queda ou troca de rota registrado recentemente.
                      </div>
                    ) : (
                      <div className="nl-table-wrap">
                        <table className="nl-table">
                          <thead>
                            <tr>
                              <th>Quando</th>
                              <th>Transição / Evento</th>
                              <th>Motivo</th>
                              <th>Rota</th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.recent_connectivity_events.slice(0, 15).map((ev, idx) => (
                              <tr key={ev.id || `conn-${idx}`}>
                                <td>{formatDateTime(ev.occurred_at || ev.created_at)}</td>
                                <td>
                                  {ev.previous_state && ev.new_state
                                    ? `${ev.previous_state} → ${ev.new_state}`
                                    : ev.event_type || 'Evento de rede'}
                                </td>
                                <td className="nl-mono">{ev.reason_code || ev.message || '—'}</td>
                                <td>
                                  <StatusBadge
                                    tone={
                                      ev.vpn_active
                                        ? 'primary'
                                        : ev.direct_ok
                                          ? 'success'
                                          : 'warning'
                                    }
                                  >
                                    {ev.vpn_active
                                      ? 'VPN Ativa'
                                      : ev.direct_ok
                                        ? 'Direta OK'
                                        : 'Degradada'}
                                  </StatusBadge>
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

              {/* ABA 3: MEMÓRIA & SISTEMA */}
              {activeTab === 'system' ? (
                <div
                  id={`${tabsIdPrefix}-panel-system`}
                  role="tabpanel"
                  aria-labelledby={`${tabsIdPrefix}-tab-system`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  {(analysis.storage_spoofed || analysis.ram_spoofed) ? (
                    <div
                      className="nl-banner nl-banner-danger"
                      role="alert"
                      data-testid="diag-spoofed-hardware-alert"
                    >
                      <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>Atenção: Esta TV Box falsifica a memória de fábrica!</strong>
                        <div style={{ marginTop: 4 }}>
                          {analysis.ram_spoofed
                            ? 'A memória RAM reportada pelo sistema é adulterada (valor fixo irreal). '
                            : ''}
                          {analysis.storage_spoofed
                            ? 'O espaço em disco informado pelo Android é inflado artificialmente pelo fabricante. '
                            : ''}
                          {typeof analysis.storage_drop_percent_7d === 'number' &&
                          analysis.storage_drop_percent_7d > 0
                            ? `Queda real detectada no disco nos últimos 7 dias: -${analysis.storage_drop_percent_7d.toFixed(1)}% (risco de travamento por vazamento de cache/app!).`
                            : 'Monitore quedas percentuais no espaço livre e rode o Limpar TV periodicamente.'}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="nl-diag-metric-grid">
                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">
                        <Cpu size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                        Memória RAM
                      </span>
                      <span className="nl-diag-metric-value">
                        {ramFree !== null || ramTotal !== null
                          ? `${ramFree ?? '—'} MB livres / ${ramTotal ?? '—'} MB`
                          : 'Não reportada'}
                      </span>
                      {analysis.ram_spoofed ? (
                        <StatusBadge tone="danger">RAM Falsificada</StatusBadge>
                      ) : (
                        <span className="nl-helper">Leitura normal de memória</span>
                      )}
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">
                        <HardDrive size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                        Armazenamento (/data)
                      </span>
                      <span className="nl-diag-metric-value">
                        {storageFree !== null || storageTotal !== null
                          ? `${storageFree ?? '—'} MB livres / ${storageTotal ?? '—'} MB`
                          : 'Não reportado'}
                      </span>
                      <div className="nl-row" style={{ gap: 6 }}>
                        {analysis.storage_spoofed ? (
                          <StatusBadge tone="danger">Disco Falsificado</StatusBadge>
                        ) : null}
                        {typeof analysis.storage_drop_percent_7d === 'number' ? (
                          <StatusBadge
                            tone={
                              analysis.storage_drop_percent_7d >= 5 ? 'danger' : 'neutral'
                            }
                          >
                            Queda 7d: -{analysis.storage_drop_percent_7d.toFixed(1)}%
                          </StatusBadge>
                        ) : null}
                      </div>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Modo Automático (Device Owner)</span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14.5 }}>
                        {isDeviceOwner ? 'Ativo (Sem Clique na TV)' : 'Modo Padrão'}
                      </span>
                      <span className="nl-helper">
                        Tela Inicial Padrão:{' '}
                        {isDefaultHome === true
                          ? 'Sim (NewLauncher)'
                          : isDefaultHome === false
                            ? 'Não (outro launcher)'
                            : 'Não informado'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Fontes Desconhecidas</span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14.5 }}>
                        {installNonMarket === 1
                          ? 'Liberado'
                          : installNonMarket === 0
                            ? 'Bloqueado (impede instalar APKs)'
                            : 'Não informado'}
                      </span>
                      <span className="nl-helper">
                        Necessário para instalar apps fora do Device Owner
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">
                        <Clock size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                        Relógio & Fuso Horário
                      </span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                        {payload?.timezone_id || 'Não informado'}
                      </span>
                      <span className="nl-helper nl-tabular">
                        Desvio de relógio:{' '}
                        {typeof payload?.clock_skew_sec === 'number'
                          ? `${payload.clock_skew_sec}s`
                          : '—'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">
                        <Gauge size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                        Tempo Ligada (Uptime)
                      </span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14.5 }}>
                        {formatUptime(payload?.uptime_sec)}
                      </span>
                      <span className="nl-helper">
                        Última config: {formatDateTime(effectiveDevice?.last_config_sync_at)}
                      </span>
                    </div>

                    {/* Badges reais v5.0.0: Acessibilidade, Armazenamento e Auto-Cura */}
                    <div className="nl-diag-metric-box" data-testid="diag-accessibility-card">
                      <span className="nl-diag-metric-label">Assistente de Acessibilidade</span>
                      <div className="nl-row" style={{ gap: 6 }}>
                        <StatusBadge tone={accessibilityEnabled ? 'success' : 'warning'}>
                          {accessibilityEnabled ? 'Ativo' : 'Desativado'}
                        </StatusBadge>
                      </div>
                      {!accessibilityEnabled ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-primary"
                          style={{ marginTop: 4 }}
                          disabled={shieldBusy === 'a11y'}
                          data-testid="diag-guide-a11y-btn"
                          onClick={() => void handleGuideAccessibility()}
                        >
                          <ShieldCheck size={13} aria-hidden="true" />
                          {shieldBusy === 'a11y' ? 'Enviando...' : 'Guiar na TV'}
                        </button>
                      ) : (
                        <span className="nl-helper">
                          Controle remoto, auto-limpeza e quarentena liberados
                        </span>
                      )}
                    </div>

                    <div className="nl-diag-metric-box" data-testid="diag-usage-stats-card">
                      <span className="nl-diag-metric-label">Leitura de Armazenamento</span>
                      <div className="nl-row" style={{ gap: 6 }}>
                        <StatusBadge tone={usageStatsEnabled ? 'success' : 'neutral'}>
                          {usageStatsEnabled ? 'Liberada (UsageStats OK)' : 'Pendente'}
                        </StatusBadge>
                      </div>
                      <span className="nl-helper">
                        Permite medir disco e cache real de cada aplicativo
                      </span>
                    </div>

                    <div className="nl-diag-metric-box" data-testid="diag-self-heal-card">
                      <span className="nl-diag-metric-label">Auto-Cura de Travamento</span>
                      <span className="nl-diag-metric-value nl-tabular">
                        {selfHealEvents} {selfHealEvents === 1 ? 'recuperação' : 'recuperações'}
                      </span>
                      <span className="nl-helper">
                        Reinícios seguros de cache sem apagar login do App TV
                      </span>
                    </div>
                  </div>

                  {/* Tabela v5.0.0: Top 15 Apps por Consumo de Disco/Cache */}
                  <section
                    className="nl-v5-diag-panel"
                    aria-label="Top 15 aplicativos por consumo de disco e cache"
                    data-testid="diag-storage-top-apps"
                  >
                    <div className="nl-between" style={{ gap: 8 }}>
                      <div>
                        <h3 style={{ margin: 0, fontSize: 14.5 }}>
                          <HardDrive
                            size={15}
                            aria-hidden="true"
                            style={{ verticalAlign: 'middle', marginRight: 6 }}
                          />
                          Top 15 Apps por Consumo de Disco / Cache ({storageTopApps.length})
                        </h3>
                        <span className="nl-helper">
                          Identifique vazamento de cache e limpe apenas o cache sem apagar o login do cliente.
                        </span>
                      </div>
                      {effectiveDevice?.tv_app_package ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-clean"
                          disabled={shieldBusy === `cache-${effectiveDevice.tv_app_package}`}
                          data-testid="diag-clear-tv-cache-btn"
                          onClick={() =>
                            void handleClearAppCache(
                              effectiveDevice.tv_app_package!,
                              catalogTvApp?.name || 'App de TV',
                            )
                          }
                        >
                          <Eraser size={14} aria-hidden="true" />
                          {shieldBusy === `cache-${effectiveDevice.tv_app_package}`
                            ? 'Limpando Cache...'
                            : 'Limpar só Cache (mantém login)'}
                        </button>
                      ) : null}
                    </div>

                    {storageTopApps.length === 0 ? (
                      <div className="nl-helper">
                        Clique em <strong>Fazer Raio-X Agora</strong> (NewLauncher TV v5.1.0) para
                        listar os 15 aplicativos que mais consomem espaço e cache nesta TV Box.
                      </div>
                    ) : (
                      <div className="nl-table-wrap">
                        <table className="nl-table">
                          <thead>
                            <tr>
                              <th>Aplicativo</th>
                              <th>Uso Proporcional</th>
                              <th>App / Dados</th>
                              <th>Cache</th>
                              <th>Ação</th>
                            </tr>
                          </thead>
                          <tbody>
                            {storageTopApps.map((app) => {
                              const isTvApp = Boolean(
                                app.is_tv_app ||
                                  (effectiveDevice?.tv_app_package &&
                                    app.package_name.toLowerCase() ===
                                      effectiveDevice.tv_app_package.toLowerCase()),
                              );
                              const widthPct = Math.max(
                                4,
                                Math.min(100, Math.round((app.total_mb / maxStorageAppMb) * 100)),
                              );
                              const pkgLower = app.package_name.trim().toLowerCase();
                              const isCacheForbidden =
                                pkgLower === 'android' ||
                                pkgLower === 'com.android.systemui' ||
                                pkgLower === 'com.android.settings' ||
                                pkgLower === 'com.android.tv.settings' ||
                                pkgLower === 'com.newlauncher.tv' ||
                                pkgLower === 'com.newlauncher.tv.debug';
                              const highTvCache = isTvApp && app.cache_mb >= 150;

                              return (
                                <tr
                                  key={app.package_name}
                                  className={isTvApp ? 'nl-v5-storage-tv-row' : undefined}
                                >
                                  <td>
                                    <div className="nl-row" style={{ gap: 6 }}>
                                      <strong style={{ fontSize: 13 }}>
                                        {app.label || app.package_name}
                                      </strong>
                                      {isTvApp ? (
                                        <StatusBadge tone="primary">App de TV</StatusBadge>
                                      ) : null}
                                      {app.is_risk ? (
                                        <StatusBadge tone="danger">Risco</StatusBadge>
                                      ) : null}
                                    </div>
                                    <div className="nl-mono nl-helper" style={{ fontSize: 11 }}>
                                      {app.package_name}
                                    </div>
                                  </td>
                                  <td style={{ minWidth: 140 }}>
                                    <div className="nl-tabular" style={{ fontWeight: 700, fontSize: 12.5 }}>
                                      {app.total_mb.toFixed(0)} MB
                                    </div>
                                    <div className="nl-progress-track" style={{ marginTop: 4 }}>
                                      <div
                                        className="nl-progress-fill"
                                        style={{
                                          width: `${widthPct}%`,
                                          background: app.is_risk
                                            ? 'var(--nl-danger)'
                                            : highTvCache
                                              ? 'var(--nl-warning)'
                                              : isTvApp
                                                ? '#38bdf8'
                                                : 'var(--nl-primary)',
                                        }}
                                      />
                                    </div>
                                  </td>
                                  <td className="nl-tabular" style={{ fontSize: 12.5 }}>
                                    {app.app_mb.toFixed(0)} / {app.data_mb.toFixed(0)} MB
                                  </td>
                                  <td className="nl-tabular">
                                    <StatusBadge
                                      tone={
                                        highTvCache
                                          ? 'warning'
                                          : app.cache_mb >= 200
                                            ? 'warning'
                                            : 'neutral'
                                      }
                                    >
                                      {app.cache_mb.toFixed(0)} MB
                                    </StatusBadge>
                                  </td>
                                  <td>
                                    {!isCacheForbidden ? (
                                      <button
                                        type="button"
                                        className={`nl-btn nl-btn-sm ${isTvApp ? 'nl-btn-clean' : 'nl-btn-secondary'}`}
                                        disabled={shieldBusy === `cache-${app.package_name}`}
                                        data-testid={
                                          isTvApp
                                            ? 'diag-storage-clear-tv-cache-row-btn'
                                            : `diag-storage-clear-cache-${app.package_name}`
                                        }
                                        onClick={() =>
                                          void handleClearAppCache(app.package_name, app.label)
                                        }
                                      >
                                        <Eraser size={13} aria-hidden="true" />
                                        {shieldBusy === `cache-${app.package_name}`
                                          ? 'Enviando...'
                                          : 'Limpar só Cache (mantém login)'}
                                      </button>
                                    ) : (
                                      <span className="nl-helper">Sistema</span>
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
                </div>
              ) : null}

              {/* ABA 4: APPS & SEGURANÇA */}
              {activeTab === 'apps' ? (
                <div
                  id={`${tabsIdPrefix}-panel-apps`}
                  role="tabpanel"
                  aria-labelledby={`${tabsIdPrefix}-tab-apps`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <div className="nl-diag-metric-grid">
                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">
                        {isFireStick ? 'Versão do Fire VPN' : 'Versão do NewLauncher'}
                      </span>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <span className="nl-diag-metric-value">
                          v{payload?.launcher_version || effectiveDevice?.launcher_version || '—'}
                        </span>
                        <StatusBadge
                          tone={
                            (payload?.launcher_version || effectiveDevice?.launcher_version) ===
                            (isFireStick ? '1.0.0' : data.latest_launcher_version || '5.1.0')
                              ? 'success'
                              : 'warning'
                          }
                        >
                          Atual: v{isFireStick ? '1.0.0' : data.latest_launcher_version || '5.1.0'}
                        </StatusBadge>
                      </div>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">App de TV Instalado vs Catálogo</span>
                      <span className="nl-diag-metric-value" style={{ fontSize: 14 }}>
                        {payload?.tv_app_installed === false
                          ? 'NÃO INSTALADO'
                          : `${payload?.tv_app_version || effectiveDevice?.tv_app_version || '—'}`}
                      </span>
                      <span className="nl-helper">
                        Catálogo:{' '}
                        {catalogTvApp
                          ? `${catalogTvApp.name} v${catalogTvApp.latest_version_name || '—'}`
                          : effectiveDevice?.tv_app_package || 'Não atribuído'}
                      </span>
                    </div>

                    <div className="nl-diag-metric-box">
                      <span className="nl-diag-metric-label">Assinatura Digital (cert_sha256)</span>
                      <span className="nl-mono" style={{ fontSize: 11.5 }}>
                        {installedCert ? `${installedCert.slice(0, 20)}...` : 'Não coletada'}
                      </span>
                      {certMismatch ? (
                        <StatusBadge tone="warning">Assinatura diferente do catálogo</StatusBadge>
                      ) : installedCert ? (
                        <StatusBadge tone="success">Assinatura conferida</StatusBadge>
                      ) : (
                        <span className="nl-helper">Rode o Raio-X para conferir</span>
                      )}
                    </div>
                  </div>

                  {combinedFirmwareSignals.length > 0 ? (
                    <div
                      className="nl-banner nl-banner-danger"
                      role="alert"
                      data-testid="diag-firmware-signals-alert"
                    >
                      <ShieldAlert size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>
                          Sinais de Firmware Comprometido ({combinedFirmwareSignals.length}):
                        </strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {combinedFirmwareSignals.join(', ')}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* Painel v5.0.0: Quarentena Ativa de Parasitas */}
                  <section
                    className="nl-v5-diag-panel"
                    aria-label="Quarentena ativa de aplicativos parasitas"
                    data-testid="diag-quarantine-panel"
                  >
                    <div className="nl-v44-switch-row" style={{ background: 'transparent', border: 'none', padding: 0 }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="nl-row" style={{ gap: 8 }}>
                          <Ban size={16} aria-hidden="true" style={{ color: '#fbbf24' }} />
                          <strong style={{ fontSize: 14 }}>Quarentena Ativa de Apps Parasitas</strong>
                          <StatusBadge tone={quarantineEnabled ? 'success' : 'neutral'}>
                            {quarantineEnabled ? 'Ativa' : 'Desligada'}
                          </StatusBadge>
                          <StatusBadge
                            tone={quarantineBlocksCount > 0 ? 'warning' : 'neutral'}
                          >
                            <span data-testid="diag-quarantine-blocks-count">
                              {quarantineBlocksCount} bloqueio(s) em tempo real
                            </span>
                          </StatusBadge>
                        </div>
                        <div className="nl-helper" style={{ marginTop: 2 }}>
                          Fecha automaticamente vírus e apps parasitas bloqueados sem jamais afetar o
                          NewLauncher, Wi-Fi/Configurações, YouTube, Netflix ou seu App de TV.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={quarantineEnabled}
                        aria-label="Ativar ou desativar Quarentena Ativa"
                        className="nl-v44-switch-btn"
                        disabled={shieldBusy === 'quarantine-toggle'}
                        data-testid="diag-quarantine-toggle"
                        onClick={() => void handleToggleQuarantine()}
                      >
                        <span className="nl-v44-switch-thumb" aria-hidden="true" />
                      </button>
                    </div>

                    {quarantinedPackages.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="nl-between">
                          <span className="nl-helper" style={{ fontWeight: 600 }}>
                            Apps atualmente na quarentena ({quarantinedPackages.length}):
                          </span>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            disabled={shieldBusy !== null}
                            onClick={() => void handleQuarantinePackageAction('*', 'CLEAR')}
                          >
                            Limpar lista
                          </button>
                        </div>
                        <div className="nl-row" style={{ gap: 6 }}>
                          {quarantinedPackages.map((pkg) => (
                            <div key={pkg} className="nl-v5-quarantine-chip">
                              <span className="nl-mono">{pkg}</span>
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-secondary"
                                style={{ minHeight: 28, padding: '0 8px', fontSize: 11.5 }}
                                disabled={shieldBusy === `q-REMOVE-${pkg}`}
                                data-testid={`diag-quarantine-remove-${pkg}`}
                                onClick={() => void handleQuarantinePackageAction(pkg, 'REMOVE')}
                              >
                                Remover
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="nl-helper">
                        Nenhum app bloqueado manualmente. Com a Quarentena Ativa ligada, parasitas
                        conhecidos são neutralizados automaticamente.
                      </div>
                    )}
                  </section>

                  {combinedParasites.length > 0 ? (
                    <div className="nl-banner nl-banner-warning" role="alert">
                      <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div style={{ flex: 1 }}>
                        <strong>Apps de Risco / Parasitas Detectados ({combinedParasites.length}):</strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {combinedParasites.join(', ')}
                        </div>
                        {combinedParasites.some(
                          (pkg) =>
                            !isProtectedFromQuarantine(pkg, effectiveDevice?.tv_app_package) &&
                            !quarantinedSetLower.has(pkg.toLowerCase()),
                        ) ? (
                          <div className="nl-row" style={{ gap: 6, marginTop: 8 }}>
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-warning"
                              disabled={busyIssueCode === 'MANUAL_QUARANTINE_PARASITES'}
                              data-testid="diag-quarantine-all-parasites-btn"
                              onClick={() =>
                                void handleIssueAction({
                                  code: 'MANUAL_QUARANTINE_PARASITES',
                                  severity: 'WARNING',
                                  title: 'Quarentenar parasitas',
                                  description: '',
                                  action_type: 'QUARANTINE_PARASITES',
                                  action_label: 'Colocar Parasitas na Quarentena',
                                })
                              }
                            >
                              <Ban size={12} aria-hidden="true" /> Colocar Parasitas na Quarentena
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="nl-banner nl-banner-success" role="status">
                      <ShieldCheck size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>Nenhum parasita ou vírus ativo detectado nesta TV Box.</span>
                    </div>
                  )}

                  {Array.isArray(payload?.third_party_apps) && payload.third_party_apps.length > 0 ? (
                    <section aria-label="Aplicativos instalados na TV Box">
                      <h3 style={{ margin: '0 0 8px', fontSize: 14.5 }}>
                        Apps Instalados na TV Box ({payload.third_party_apps.length})
                      </h3>
                      <div className="nl-table-wrap">
                        <table className="nl-table">
                          <thead>
                            <tr>
                              <th>Aplicativo</th>
                              <th>Pacote</th>
                              <th>Versão</th>
                              <th>Quarentena</th>
                            </tr>
                          </thead>
                          <tbody>
                            {payload.third_party_apps.map((app) => {
                              const protectedAntiBrick = isProtectedFromQuarantine(
                                app.package_name,
                                effectiveDevice?.tv_app_package,
                              );
                              const inQuarantine = quarantinedSetLower.has(
                                app.package_name.toLowerCase(),
                              );
                              return (
                                <tr key={app.package_name}>
                                  <td style={{ fontWeight: 600 }}>{app.label || app.package_name}</td>
                                  <td className="nl-mono">{app.package_name}</td>
                                  <td>{app.version_name || '—'}</td>
                                  <td>
                                    {protectedAntiBrick ? (
                                      <StatusBadge
                                        tone="success"
                                        title="App essencial protegido contra bloqueio acidental (Anti-Brick)"
                                      >
                                        <ShieldCheck size={11} aria-hidden="true" /> Protegido
                                      </StatusBadge>
                                    ) : inQuarantine ? (
                                      <button
                                        type="button"
                                        className="nl-btn nl-btn-sm nl-btn-secondary"
                                        disabled={shieldBusy === `q-REMOVE-${app.package_name}`}
                                        data-testid={`diag-app-unquarantine-${app.package_name}`}
                                        onClick={() =>
                                          void handleQuarantinePackageAction(
                                            app.package_name,
                                            'REMOVE',
                                          )
                                        }
                                      >
                                        Remover da Quarentena
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="nl-btn nl-btn-sm nl-btn-warning"
                                        disabled={shieldBusy === `q-ADD-${app.package_name}`}
                                        data-testid={`diag-app-quarantine-${app.package_name}`}
                                        onClick={() =>
                                          void handleQuarantinePackageAction(
                                            app.package_name,
                                            'ADD',
                                          )
                                        }
                                      >
                                        <Ban size={12} aria-hidden="true" /> Colocar na Quarentena
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ) : null}
                </div>
              ) : null}

              {/* ABA 5: COMANDOS & ERROS */}
              {activeTab === 'commands' ? (
                <div
                  id={`${tabsIdPrefix}-panel-commands`}
                  role="tabpanel"
                  aria-labelledby={`${tabsIdPrefix}-tab-commands`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
                >
                  <section aria-label="Histórico de comandos remotos">
                    <h3 style={{ margin: '0 0 8px', fontSize: 14.5 }}>
                      <Terminal size={15} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 6 }} />
                      Histórico de Comandos Remotos ({data.recent_commands.length})
                    </h3>
                    {data.recent_commands.length === 0 ? (
                      <EmptyState
                        title="Nenhum comando remoto recente"
                        description="Os comandos enviados para esta TV Box e o retorno detalhado dela aparecerão aqui."
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {data.recent_commands.map((cmd) => {
                          const st = getCommandTone(cmd.status);
                          const msg = getCommandMessage(cmd.result);
                          return (
                            <div
                              key={cmd.id}
                              style={{
                                padding: '10px 12px',
                                borderRadius: 10,
                                border: '1px solid var(--nl-border)',
                                background: 'rgba(255,255,255,0.025)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                              data-testid={`diag-cmd-${cmd.id}`}
                            >
                              <div className="nl-between">
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                                    {REMOTE_COMMANDS_27.find((c) => c.type === cmd.command_type)?.label ||
                                      cmd.command_type}
                                  </div>
                                  <span className="nl-helper nl-mono" style={{ fontSize: 11.5 }}>
                                    {cmd.command_type}
                                  </span>
                                </div>
                                <div className="nl-row" style={{ gap: 8 }}>
                                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                                  <span className="nl-helper">
                                    {formatDateTime(cmd.executed_at || cmd.created_at)}
                                  </span>
                                </div>
                              </div>
                              {msg ? (
                                <div
                                  style={{
                                    fontSize: 13,
                                    color:
                                      st.tone === 'danger' ? '#fca5a5' : 'var(--nl-text-muted)',
                                  }}
                                >
                                  Retorno da TV: <strong>{msg}</strong>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section aria-label="Últimos eventos e erros internos da TV">
                    <h3 style={{ margin: '0 0 8px', fontSize: 14.5 }}>
                      <Info size={15} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 6 }} />
                      Últimos Eventos e Erros Internos ({payload?.recent_events?.length ?? 0})
                    </h3>
                    {!payload?.recent_events || payload.recent_events.length === 0 ? (
                      <div className="nl-helper">
                        Clique em <strong>Fazer Raio-X Agora</strong> para coletar os últimos 30
                        eventos internos registrados na TV Box (requer NewLauncher TV v5.1.0).
                      </div>
                    ) : (
                      <div className="nl-table-wrap">
                        <table className="nl-table">
                          <thead>
                            <tr>
                              <th>Horário</th>
                              <th>Nível</th>
                              <th>Categoria</th>
                              <th>Mensagem</th>
                            </tr>
                          </thead>
                          <tbody>
                            {payload.recent_events.slice(0, 30).map((ev, idx) => {
                              const lvl = (ev.level || 'INFO').toUpperCase();
                              const tone: BadgeTone =
                                lvl === 'ERROR' || lvl === 'CRITICAL'
                                  ? 'danger'
                                  : lvl === 'WARN' || lvl === 'WARNING'
                                    ? 'warning'
                                    : 'neutral';
                              return (
                                <tr key={`${ev.ts || ev.timestamp || idx}-${idx}`}>
                                  <td>{formatDateTime(ev.ts || ev.timestamp || ev.at)}</td>
                                  <td>
                                    <StatusBadge tone={tone}>{lvl}</StatusBadge>
                                  </td>
                                  <td className="nl-mono">{ev.category || ev.code || '—'}</td>
                                  <td>{ev.message}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>
              ) : null}
            </>
          ) : null}

          <div className="nl-modal-actions" style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12 }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
              Fechar
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
};
