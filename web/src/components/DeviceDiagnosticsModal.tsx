import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  Gauge,
  HardDrive,
  Info,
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
import {
  REMOTE_COMMANDS_21,
  type DeviceDiagnosticsResponse,
  type DeviceItem,
  type DeviceScope,
  type DiagnosticActionType,
  type DiagnosticIssueItem,
  type DiagnosticIssueSeverity,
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
}

export const DeviceDiagnosticsModal: React.FC<DeviceDiagnosticsModalProps> = ({
  device,
  scope,
  onClose,
  onActionCompleted,
  onOpenInstallApp,
}) => {
  const tabsIdPrefix = useId().replace(/:/g, '');
  const [data, setData] = useState<DeviceDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyIssueCode, setBusyIssueCode] = useState<string | null>(null);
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
        setActionFeedback('Atualização do NewLauncher TV (v4.4.0) enviada para a TV Box!');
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
      default:
        return null;
    }
  };

  const renderIssueActionBtnClass = (actionType: DiagnosticActionType): string => {
    switch (actionType) {
      case 'RUN_DEVICE_CLEAN':
        return 'nl-btn-clean';
      case 'ENABLE_TV_VPN':
        return 'nl-btn-vpn';
      case 'UPDATE_LAUNCHER':
      case 'UNLOCK_LAUNCHER':
        return 'nl-btn-success';
      case 'COLLECT_DIAGNOSTICS':
      case 'INSTALL_TV_APP':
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

  const modalTitle = effectiveDevice?.customer_name
    ? `Raio-X da TV — ${effectiveDevice.customer_name}`
    : `Raio-X da TV — ${effectiveDevice?.alias || effectiveDevice?.model || ''}`;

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
                  </div>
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
                      <span className="nl-diag-metric-label">Versão do NewLauncher</span>
                      <div className="nl-row" style={{ gap: 8 }}>
                        <span className="nl-diag-metric-value">
                          v{payload?.launcher_version || effectiveDevice?.launcher_version || '—'}
                        </span>
                        <StatusBadge
                          tone={
                            (payload?.launcher_version || effectiveDevice?.launcher_version) ===
                            (data.latest_launcher_version || '4.4.0')
                              ? 'success'
                              : 'warning'
                          }
                        >
                          Atual: v{data.latest_launcher_version || '4.4.0'}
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

                  {combinedParasites.length > 0 ? (
                    <div className="nl-banner nl-banner-warning" role="alert">
                      <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>Apps de Risco / Parasitas Detectados ({combinedParasites.length}):</strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {combinedParasites.join(', ')}
                        </div>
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
                            </tr>
                          </thead>
                          <tbody>
                            {payload.third_party_apps.map((app) => (
                              <tr key={app.package_name}>
                                <td style={{ fontWeight: 600 }}>{app.label || app.package_name}</td>
                                <td className="nl-mono">{app.package_name}</td>
                                <td>{app.version_name || '—'}</td>
                              </tr>
                            ))}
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
                                    {REMOTE_COMMANDS_21.find((c) => c.type === cmd.command_type)?.label ||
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
                        eventos internos registrados na TV Box (requer NewLauncher TV v4.4.0).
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
