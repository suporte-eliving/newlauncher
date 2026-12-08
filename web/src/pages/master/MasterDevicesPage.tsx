import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  LayoutGrid,
  List,
  Monitor,
  Palette,
  QrCode,
  RefreshCw,
  Search,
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
import { apiClient, ApiClientError } from '../../api/client';
import { DeviceCleanHistoryModal } from '../../components/DeviceCleanHistoryModal';
import { DeviceDiagnosticsModal } from '../../components/DeviceDiagnosticsModal';
import { DeviceGalleryCard } from '../../components/DeviceGalleryCard';
import { DeviceVisualOverrideModal } from '../../components/DeviceVisualOverrideModal';
import { HelpRequestsBanner } from '../../components/HelpRequestsBanner';
import { OneClickFixModal } from '../../components/OneClickFixModal';
import { QrProvisioningModal } from '../../components/QrProvisioningModal';
import { RemoteAssistModal } from '../../components/RemoteAssistModal';
import {
  ActionMenu,
  type ActionMenuItem,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  getCleanHealthBadge,
  getOnlineStatusBadge,
  getVpnStatusBadge,
} from '../../components/ui';
import {
  REMOTE_COMMANDS_27,
  type DeviceItem,
  type HelpRequestItem,
  type OneClickFixResponse,
} from '../../types/api';
import { formatRelativeSeen } from '../../utils/format';

export const MasterDevicesPage: React.FC = () => {
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'gallery' | 'table'>('gallery');

  const [search, setSearch] = useState('');
  const [resellerFilter, setResellerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [vpnFilter, setVpnFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [cleanFilter, setCleanFilter] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const [cleaningId, setCleaningId] = useState<string | null>(null);
  const [cleanHistoryDevice, setCleanHistoryDevice] = useState<DeviceItem | null>(null);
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
  const [removeTarget, setRemoveTarget] = useState<DeviceItem | null>(null);
  const [removingDevice, setRemovingDevice] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem | null>(null);
  const [commandSearch, setCommandSearch] = useState('');
  const [cmdBusy, setCmdBusy] = useState<string | null>(null);
  const [cmdFeedback, setCmdFeedback] = useState<string | null>(null);
  const [cmdError, setCmdError] = useState<string | null>(null);
  const [supportMessage, setSupportMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, helpList] = await Promise.all([
        apiClient.getMasterDevices(),
        apiClient.getHelpRequests('master').catch(() => []),
      ]);
      setDevices(data);
      setHelpRequests(helpList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar aparelhos globais.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Polling leve (20s) de chamados SOS globais
  useEffect(() => {
    let active = true;
    const timer = window.setInterval(() => {
      void apiClient
        .getHelpRequests('master')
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

  const resellers = useMemo(
    () =>
      Array.from(
        new Set(devices.map((d) => d.tenant_name || d.tenant_id).filter(Boolean)),
      ).sort(),
    [devices],
  );

  const models = useMemo(
    () => Array.from(new Set(devices.map((d) => d.model).filter(Boolean))).sort(),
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

  const activeAdvancedFilterCount =
    (cleanFilter ? 1 : 0) + (vpnFilter ? 1 : 0) + (modelFilter ? 1 : 0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (onlyAttention && (!d.attention_level || d.attention_level === 'OK')) return false;
      if (resellerFilter && (d.tenant_name || d.tenant_id) !== resellerFilter) return false;
      if (statusFilter && d.online_status !== statusFilter) return false;
      if (vpnFilter && d.vpn_status !== vpnFilter) return false;
      if (modelFilter && d.model !== modelFilter) return false;
      if (cleanFilter && (d.clean_health_status || 'UNKNOWN') !== cleanFilter) return false;
      if (q) {
        const hay = `${d.alias || ''} ${d.model} ${d.customer_name || ''} ${d.tenant_name || ''} ${d.tv_app_package || ''} ${d.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, onlyAttention, resellerFilter, search, statusFilter, vpnFilter, modelFilter, cleanFilter]);

  const filteredCommands = useMemo(() => {
    const q = commandSearch.trim().toLowerCase();
    if (!q) return REMOTE_COMMANDS_27;
    return REMOTE_COMMANDS_27.filter((cmd) => {
      const hay = `${cmd.label} ${cmd.description} ${cmd.type}`.toLowerCase();
      return hay.includes(q);
    });
  }, [commandSearch]);

  const openCommandsModal = (device: DeviceItem) => {
    setSelectedDevice(device);
    setSupportMessage('');
    setCommandSearch('');
    setCmdFeedback(null);
    setCmdError(null);
  };

  const clearAllFilters = () => {
    setSearch('');
    setResellerFilter('');
    setStatusFilter('');
    setCleanFilter('');
    setVpnFilter('');
    setModelFilter('');
    setOnlyAttention(false);
  };

  const hasAnyFilter = Boolean(
    search.trim() ||
      resellerFilter ||
      statusFilter ||
      cleanFilter ||
      vpnFilter ||
      modelFilter ||
      onlyAttention,
  );

  const handleQuickClean = async (device: DeviceItem) => {
    setCleaningId(device.id);
    setNotice(null);
    setError(null);
    try {
      const res = await apiClient.sendMasterDeviceCommand(device.id, {
        command_type: 'RUN_DEVICE_CLEAN',
        payload: { triggered_from: 'master_quick_action' },
      });
      setNotice(
        `Limpeza remota (RUN_DEVICE_CLEAN) enfileirada para "${device.alias || device.model}" (Nonce: ${res.nonce || res.id}).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao disparar limpeza remota pelo Master.',
      );
    } finally {
      setCleaningId(null);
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
      const res = await apiClient.oneClickFixDevice('master', device.id, options ?? {});
      setOneClickFixResult(res);
      void apiClient
        .getHelpRequests('master')
        .then((list) => setHelpRequests(list))
        .catch(() => {});
    } catch (err) {
      setOneClickFixError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar reparo 1-clique pelo Master.',
      );
    } finally {
      setOneClickFixLoading(false);
      setFixingDeviceId(null);
    }
  };

  const handleResolveHelpRequest = async (req: HelpRequestItem) => {
    setResolvingHelpId(req.id);
    setError(null);
    setNotice(null);
    try {
      await apiClient.resolveHelpRequest('master', req.id);
      setHelpRequests((prev) => prev.filter((item) => item.id !== req.id));
      setNotice(
        `Pedido de ajuda de "${req.customer_name || req.device_alias || req.device_id}" marcado como resolvido.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao resolver pedido de ajuda pelo Master.',
      );
    } finally {
      setResolvingHelpId(null);
    }
  };

  const handleSendCommand = async (commandType: string) => {
    if (!selectedDevice) return;
    if (commandType === 'START_REMOTE_ASSIST') {
      const target = selectedDevice;
      setSelectedDevice(null);
      setRemoteAssistDevice(target);
      return;
    }
    setCmdBusy(commandType);
    setCmdError(null);
    setCmdFeedback(null);
    try {
      const payload: Record<string, unknown> =
        commandType === 'SHOW_SUPPORT_MESSAGE'
          ? { message: supportMessage.trim() || 'Suporte técnico NewLauncher disponível.' }
          : commandType === 'ENABLE_TV_VPN'
            ? {
                ...(selectedDevice.tv_app_package ? { package_name: selectedDevice.tv_app_package } : {}),
                trigger_source: 'MASTER_PANEL_GRID',
              }
            : commandType === 'STOP_REMOTE_ASSIST'
              ? {
                  session_id: `force-stop-${selectedDevice.id}`,
                  reason: 'OPERATOR_STOPPED',
                }
              : commandType === 'CLEAR_TV_APP_CACHE'
              ? {
                  ...(selectedDevice.tv_app_package ? { package_name: selectedDevice.tv_app_package } : {}),
                  reason: 'MASTER_PANEL_GRID',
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
      const res = await apiClient.sendMasterDeviceCommand(selectedDevice.id, {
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
        `Comando "${commandType}" assinado e enfileirado (Nonce: ${res.nonce || res.id}).`,
      );
    } catch (err) {
      setCmdError(err instanceof ApiClientError ? err.message : 'Erro ao enviar comando remoto.');
    } finally {
      setCmdBusy(null);
    }
  };

  const handleConfirmRemoveDevice = async () => {
    if (!removeTarget) return;
    setRemovingDevice(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.deleteMasterDevice(removeTarget.id);
      setNotice(
        `TV Box "${removeTarget.alias || removeTarget.model}" removida e revogada com auditoria Master.`,
      );
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao remover TV Box.');
    } finally {
      setRemovingDevice(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Aparelhos Globais"
        subtitle="Visualização unificada, reparo 1-clique, acesso remoto visual e 27 comandos remotos em todos os revendedores."
        actions={
          <>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-remote-assist"
              data-testid="master-open-qr-provisioning-btn"
              onClick={() => setQrModalOpen(true)}
            >
              <QrCode size={15} aria-hidden="true" /> QR Bancada
            </button>
            <div className="nl-segmented" role="group" aria-label="Modo de visualização">
              <button
                type="button"
                className={`nl-segmented-btn${viewMode === 'gallery' ? ' active' : ''}`}
                aria-pressed={viewMode === 'gallery'}
                onClick={() => setViewMode('gallery')}
              >
                <LayoutGrid size={15} aria-hidden="true" /> Galeria
              </button>
              <button
                type="button"
                className={`nl-segmented-btn${viewMode === 'table' ? ' active' : ''}`}
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
              >
                <List size={15} aria-hidden="true" /> Tabela
              </button>
            </div>
            <button type="button" className="nl-btn nl-btn-sm nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      <HelpRequestsBanner
        requests={helpRequests}
        scope="master"
        fixingDeviceId={fixingDeviceId}
        resolvingId={resolvingHelpId}
        onFixDevice={(req) => void handleOneClickFix(resolveDeviceFromHelpRequest(req))}
        onViewScreen={(req) => setRemoteAssistDevice(resolveDeviceFromHelpRequest(req))}
        onResolve={(req) => void handleResolveHelpRequest(req)}
      />

      <section className="nl-card" aria-label="Filtros de aparelhos" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))',
            gap: 12,
            alignItems: 'end',
          }}
        >
          <div className="nl-field">
            <label htmlFor="m-dev-search" className="nl-label">Buscar</label>
            <input
              id="m-dev-search"
              className="nl-input"
              placeholder="Alias, cliente, revendedor, modelo..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="nl-field">
            <label htmlFor="m-dev-reseller" className="nl-label">Revendedor</label>
            <select
              id="m-dev-reseller"
              className="nl-select"
              value={resellerFilter}
              onChange={(e) => setResellerFilter(e.target.value)}
            >
              <option value="">Todos os revendedores</option>
              {resellers.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div className="nl-field">
            <label htmlFor="m-dev-status" className="nl-label">Status</label>
            <select
              id="m-dev-status"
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
        </div>

        <div className="nl-between" style={{ gap: 8 }}>
          <div className="nl-row" style={{ gap: 8 }}>
            <button
              type="button"
              className={`nl-v44-attention-chip ${hasCriticalAttention ? 'critical' : ''} ${onlyAttention ? 'active' : ''}`}
              aria-pressed={onlyAttention}
              data-testid="master-attention-filter-chip"
              onClick={() => setOnlyAttention((prev) => !prev)}
            >
              <AlertTriangle size={15} aria-hidden="true" />
              <span>Precisam de atenção ({attentionDevices.length})</span>
            </button>

            <button
              type="button"
              className={`nl-btn nl-btn-sm ${showAdvancedFilters || activeAdvancedFilterCount > 0 ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
              aria-expanded={showAdvancedFilters}
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              Filtros avançados{activeAdvancedFilterCount > 0 ? ` (${activeAdvancedFilterCount})` : ''}
            </button>

            {hasAnyFilter ? (
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-ghost"
                onClick={clearAllFilters}
              >
                <X size={14} aria-hidden="true" /> Limpar filtros
              </button>
            ) : null}
          </div>

          <span className="nl-helper nl-tabular">
            {filtered.length} de {devices.length} aparelho(s)
          </span>
        </div>

        {showAdvancedFilters ? (
          <div
            className="nl-subcard"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
              gap: 12,
              alignItems: 'end',
            }}
          >
            <div className="nl-field">
              <label htmlFor="m-dev-clean" className="nl-label">Saúde Limpeza</label>
              <select
                id="m-dev-clean"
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
            <div className="nl-field">
              <label htmlFor="m-dev-vpn" className="nl-label">Status VPN</label>
              <select
                id="m-dev-vpn"
                className="nl-select"
                value={vpnFilter}
                onChange={(e) => setVpnFilter(e.target.value)}
              >
                <option value="">Todos</option>
                <option value="OFF">Direta / VPN Off</option>
                <option value="ACTIVE">VPN Ativa</option>
                <option value="CONNECTING">Conectando</option>
                <option value="FAILED">Falhou</option>
                <option value="RESTRICTED">Restrito</option>
                <option value="UNSUPPORTED">Sem suporte</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="m-dev-model" className="nl-label">Modelo</label>
              <select
                id="m-dev-model"
                className="nl-select"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
              >
                <option value="">Todos</option>
                {models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          </div>
        ) : null}
      </section>

      {notice ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
          <Sparkles size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{notice}</span>
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && devices.length === 0 ? <LoadingBlock /> : null}

      {!loading && filtered.length === 0 ? (
        <EmptyState
          title="Nenhum aparelho encontrado"
          description={
            devices.length === 0
              ? 'Ainda não há TV Boxes cadastradas no servidor. Assim que um técnico provisionar pelo NewLauncher Installer, o aparelho aparecerá aqui automaticamente.'
              : 'Nenhum aparelho corresponde aos filtros aplicados.'
          }
        />
      ) : null}

      {filtered.length > 0 && viewMode === 'gallery' ? (
        <div className="nl-gallery-grid">
          {filtered.map((device) => (
            <DeviceGalleryCard
              key={device.id}
              device={device}
              showTenant
              cleaning={cleaningId === device.id}
              fixing={fixingDeviceId === device.id}
              onOneClickFix={(d) => void handleOneClickFix(d)}
              onQuickClean={(d) => void handleQuickClean(d)}
              onOpenCleanHistory={(d) => setCleanHistoryDevice(d)}
              onCustomizeScreen={(d) => setOverrideDevice(d)}
              onOpenDiagnostics={(d) => setDiagnosticsDevice(d)}
              onOpenRemoteAssist={(d) => setRemoteAssistDevice(d)}
              onManage={(d) => openCommandsModal(d)}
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
                  <th>Aparelho / Modelo</th>
                  <th>Revendedor / Cliente</th>
                  <th>Status</th>
                  <th>Saúde Limpeza</th>
                  <th>Conectividade</th>
                  <th>Última Comunicação</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const st = getOnlineStatusBadge(d.online_status);
                  const vp = getVpnStatusBadge(d.vpn_status, d.direct_ok);
                  const cl = getCleanHealthBadge(d.clean_health_status, d.remaining_risk_count ?? 0);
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
                      label: 'Limpar TV',
                      icon: <Sparkles size={14} />,
                      disabled: cleaningId === d.id,
                      onClick: () => void handleQuickClean(d),
                    },
                    {
                      key: 'history',
                      label: 'Histórico',
                      icon: <ShieldCheck size={14} />,
                      onClick: () => setCleanHistoryDevice(d),
                    },
                    {
                      key: 'commands',
                      label: 'Comandos & Detalhes',
                      icon: <Terminal size={14} />,
                      onClick: () => openCommandsModal(d),
                    },
                    {
                      key: 'remove',
                      label: 'Remover TV',
                      icon: <Trash2 size={14} />,
                      tone: 'danger',
                      dividerBefore: true,
                      onClick: () => setRemoveTarget(d),
                    },
                  ];
                  return (
                    <tr key={d.id}>
                      <td>
                        <div className="nl-row" style={{ gap: 6 }}>
                          <span style={{ fontWeight: 600 }}>{d.alias || d.model}</span>
                          {d.has_visual_override ? (
                            <StatusBadge tone="primary">
                              <Palette size={10} aria-hidden="true" /> Tela Personalizada
                            </StatusBadge>
                          ) : null}
                          {d.attention_level && d.attention_level !== 'OK' ? (
                            <StatusBadge
                              tone={d.attention_level === 'CRITICAL' ? 'danger' : 'warning'}
                              title={d.attention_reason || undefined}
                            >
                              <AlertTriangle size={10} aria-hidden="true" /> Atenção
                            </StatusBadge>
                          ) : null}
                        </div>
                        <div className="nl-helper">{d.model} • Android {d.android_version || '—'}</div>
                      </td>
                      <td>
                        <div>
                          {d.tenant_name ? (
                            d.tenant_name
                          ) : (
                            <span className="nl-truncate-mono" title={d.tenant_id}>
                              {d.tenant_id}
                            </span>
                          )}
                        </div>
                        <div className="nl-helper">{d.customer_name || '—'}</div>
                      </td>
                      <td><StatusBadge tone={st.tone}>{st.label}</StatusBadge></td>
                      <td>
                        <StatusBadge tone={cl.tone}>
                          <ShieldCheck size={11} aria-hidden="true" /> {cl.label}
                        </StatusBadge>
                      </td>
                      <td><StatusBadge tone={vp.tone}>{vp.label}</StatusBadge></td>
                      <td>{formatRelativeSeen(d.last_seen_at)}</td>
                      <td>
                        <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-one-click-fix"
                            disabled={fixingDeviceId === d.id}
                            onClick={() => void handleOneClickFix(d)}
                          >
                            <Wrench size={13} aria-hidden="true" /> Consertar TV
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-remote-assist"
                            onClick={() => setRemoteAssistDevice(d)}
                          >
                            <Monitor size={13} aria-hidden="true" /> Ver Tela
                          </button>
                          <ActionMenu
                            label="Mais"
                            align="right"
                            ariaLabel={`Mais ações para ${d.alias || d.model}`}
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
        title={`27 Comandos Remotos (Master) — ${selectedDevice?.alias || selectedDevice?.model || ''}`}
        subtitle={`Tenant: ${selectedDevice?.tenant_name || selectedDevice?.tenant_id || ''} • Dispositivo: ${selectedDevice?.id || ''}`}
        onClose={() => {
          setSelectedDevice(null);
          setSupportMessage('');
          setCommandSearch('');
        }}
      >
        {selectedDevice ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-between" style={{ gap: 10 }}>
              <div className="nl-row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-remote-assist"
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
                  onClick={() => setOverrideDevice(selectedDevice)}
                >
                  <Palette size={14} aria-hidden="true" /> Personalizar Tela
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => setDiagnosticsDevice(selectedDevice)}
                >
                  <Activity size={14} aria-hidden="true" /> Raio-X
                </button>
              </div>
              <span className="nl-helper nl-tabular">
                {filteredCommands.length} de {REMOTE_COMMANDS_27.length} comandos
              </span>
            </div>

            <div className="nl-row" style={{ gap: 8 }}>
              <Search size={15} color="var(--nl-text-muted)" aria-hidden="true" />
              <label htmlFor="master-cmd-search" className="sr-only">
                Buscar comando remoto
              </label>
              <input
                id="master-cmd-search"
                className="nl-input nl-input-compact"
                style={{ flex: '1 1 240px' }}
                placeholder="Filtrar os 27 comandos por nome, descrição ou código..."
                value={commandSearch}
                onChange={(e) => setCommandSearch(e.target.value)}
              />
              {commandSearch.trim() ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-ghost"
                  onClick={() => setCommandSearch('')}
                >
                  <X size={14} aria-hidden="true" /> Limpar
                </button>
              ) : null}
            </div>

            {cmdFeedback ? <div className="nl-banner nl-banner-success" role="status">{cmdFeedback}</div> : null}
            {cmdError ? <div className="nl-banner nl-banner-danger" role="alert">{cmdError}</div> : null}

            {filteredCommands.length === 0 ? (
              <EmptyState
                title="Nenhum comando encontrado"
                description="Tente outro termo como VPN, limpar, cache, reiniciar ou credenciais."
              />
            ) : (
              <div className="nl-grid-2">
                {filteredCommands.map((cmd) => (
                  <div
                    key={cmd.type}
                    className="nl-subcard"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 10,
                      borderColor: cmd.danger ? 'rgba(239, 68, 68, 0.28)' : undefined,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{cmd.label}</div>
                      <div className="nl-helper" style={{ marginTop: 2 }}>{cmd.description}</div>
                      {cmd.requiresMessage ? (
                        <input
                          aria-label="Mensagem de suporte para a TV"
                          className="nl-input nl-input-compact"
                          style={{ marginTop: 8 }}
                          placeholder="Mensagem opcional exibida na TV..."
                          value={supportMessage}
                          onChange={(e) => setSupportMessage(e.target.value)}
                        />
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={`nl-btn nl-btn-sm ${
                        cmd.danger
                          ? 'nl-btn-danger'
                          : cmd.highlight === 'vpn'
                            ? 'nl-btn-primary'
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
                      {cmdBusy === cmd.type ? 'Enviando...' : `Executar ${cmd.type}`}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <DeviceCleanHistoryModal
        device={cleanHistoryDevice}
        scope="master"
        onClose={() => setCleanHistoryDevice(null)}
        onTriggerClean={handleQuickClean}
        cleaningNow={Boolean(cleanHistoryDevice && cleaningId === cleanHistoryDevice.id)}
      />

      <DeviceVisualOverrideModal
        device={overrideDevice}
        scope="master"
        onClose={() => setOverrideDevice(null)}
        onSaved={() => void load()}
      />

      <DeviceDiagnosticsModal
        device={diagnosticsDevice}
        scope="master"
        onClose={() => setDiagnosticsDevice(null)}
        onActionCompleted={() => void load()}
        onOpenRemoteAssist={(dev) => setRemoteAssistDevice(dev)}
      />

      <RemoteAssistModal
        device={remoteAssistDevice}
        scope="master"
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
        scope="master"
        onClose={() => setQrModalOpen(false)}
      />

      <Modal
        open={Boolean(removeTarget)}
        title={`Remover TV Box (Master) — ${removeTarget?.alias || removeTarget?.model || ''}`}
        subtitle="Revoga o aparelho antigo para liberar troca por uma nova TV Box no revendedor."
        onClose={() => setRemoveTarget(null)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-banner nl-banner-warning">
            Confirme a remoção de <strong>{removeTarget?.alias || removeTarget?.model}</strong>. A exclusão limpa vínculos com segurança e fica registrada nos logs de auditoria.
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
    </>
  );
};
