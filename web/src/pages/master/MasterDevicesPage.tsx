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
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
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
  const [statusFilter, setStatusFilter] = useState('');
  const [vpnFilter, setVpnFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [cleanFilter, setCleanFilter] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (onlyAttention && (!d.attention_level || d.attention_level === 'OK')) return false;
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
  }, [devices, onlyAttention, search, statusFilter, vpnFilter, modelFilter, cleanFilter]);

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
        title="Aparelhos Globais — Galeria Visual 16:9"
        subtitle="Visualização cinematográfica unificada, reparo 1-clique, acesso remoto visual, blindagem v5.1.0 e 27 comandos remotos em todos os revendedores."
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
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${viewMode === 'gallery' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
              onClick={() => setViewMode('gallery')}
            >
              <LayoutGrid size={15} aria-hidden="true" /> Galeria 16:9
            </button>
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${viewMode === 'table' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
              onClick={() => setViewMode('table')}
            >
              <List size={15} aria-hidden="true" /> Tabela
            </button>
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

      <section className="nl-card" aria-label="Filtros de aparelhos">
        <div className="nl-row" style={{ marginBottom: 12, gap: 8 }}>
          <button
            type="button"
            className={`nl-v44-attention-chip ${hasCriticalAttention ? 'critical' : ''} ${onlyAttention ? 'active' : ''}`}
            aria-pressed={onlyAttention}
            data-testid="master-attention-filter-chip"
            onClick={() => setOnlyAttention((prev) => !prev)}
          >
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              Precisam de atenção ({attentionDevices.length})
            </span>
          </button>
        </div>
        <div className="nl-filter-bar">
          <div className="nl-field" style={{ flex: '1 1 220px' }}>
            <label htmlFor="m-dev-search" className="nl-label">Buscar</label>
            <input
              id="m-dev-search"
              className="nl-input"
              placeholder="Alias, cliente, revendedor, modelo ou pacote..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="nl-field" style={{ minWidth: 150 }}>
            <label htmlFor="m-dev-status" className="nl-label">Status</label>
            <select id="m-dev-status" className="nl-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">Todos</option>
              <option value="ONLINE">Online</option>
              <option value="PLAYING">Reproduzindo vídeo</option>
              <option value="OFFLINE">Offline</option>
              <option value="PENDING">Pendente</option>
              <option value="BLOCKED">Bloqueado</option>
            </select>
          </div>
          <div className="nl-field" style={{ minWidth: 150 }}>
            <label htmlFor="m-dev-clean" className="nl-label">Saúde Limpeza</label>
            <select id="m-dev-clean" className="nl-select" value={cleanFilter} onChange={(e) => setCleanFilter(e.target.value)}>
              <option value="">Todas</option>
              <option value="CLEAN">TV Limpa</option>
              <option value="ATTENTION">Apps de risco</option>
              <option value="FIRMWARE_RISK">Risco de Firmware</option>
              <option value="UNKNOWN">Sem varredura</option>
            </select>
          </div>
          <div className="nl-field" style={{ minWidth: 150 }}>
            <label htmlFor="m-dev-vpn" className="nl-label">Status VPN</label>
            <select id="m-dev-vpn" className="nl-select" value={vpnFilter} onChange={(e) => setVpnFilter(e.target.value)}>
              <option value="">Todos</option>
              <option value="OFF">Direta / VPN Off</option>
              <option value="ACTIVE">VPN Ativa</option>
              <option value="CONNECTING">Conectando</option>
              <option value="FAILED">Falhou</option>
              <option value="RESTRICTED">Restrito</option>
              <option value="UNSUPPORTED">Sem suporte</option>
            </select>
          </div>
          <div className="nl-field" style={{ minWidth: 150 }}>
            <label htmlFor="m-dev-model" className="nl-label">Modelo</label>
            <select id="m-dev-model" className="nl-select" value={modelFilter} onChange={(e) => setModelFilter(e.target.value)}>
              <option value="">Todos</option>
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>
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
              onManage={(d) => {
                setSelectedDevice(d);
                setCmdFeedback(null);
                setCmdError(null);
              }}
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
                        <div>{d.tenant_name || d.tenant_id}</div>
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
                        <div className="nl-row" style={{ gap: 6 }}>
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
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-custom-screen"
                            onClick={() => setOverrideDevice(d)}
                          >
                            <Palette size={13} aria-hidden="true" /> Personalizar Tela
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-diag"
                            onClick={() => setDiagnosticsDevice(d)}
                          >
                            <Activity size={13} aria-hidden="true" /> Raio-X
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-clean"
                            disabled={cleaningId === d.id}
                            onClick={() => void handleQuickClean(d)}
                          >
                            <Sparkles size={13} aria-hidden="true" /> Limpar TV
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => setCleanHistoryDevice(d)}
                          >
                            <ShieldCheck size={13} aria-hidden="true" /> Histórico
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => {
                              setSelectedDevice(d);
                              setSupportMessage('');
                              setCmdFeedback(null);
                              setCmdError(null);
                            }}
                          >
                            <Terminal size={13} aria-hidden="true" /> Comandos
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-danger"
                            onClick={() => setRemoveTarget(d)}
                          >
                            <Trash2 size={13} aria-hidden="true" /> Remover TV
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
        open={Boolean(selectedDevice)}
        size="lg"
        title={`27 Comandos Remotos (Master) — ${selectedDevice?.alias || selectedDevice?.model || ''}`}
        subtitle={`Tenant: ${selectedDevice?.tenant_name || selectedDevice?.tenant_id || ''} • Dispositivo: ${selectedDevice?.id || ''}`}
        onClose={() => {
          setSelectedDevice(null);
          setSupportMessage('');
        }}
      >
        {selectedDevice ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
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
                className="nl-btn nl-btn-sm nl-btn-custom-screen"
                onClick={() => setOverrideDevice(selectedDevice)}
              >
                <Palette size={14} aria-hidden="true" /> Personalizar Tela
              </button>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-diag"
                onClick={() => setDiagnosticsDevice(selectedDevice)}
              >
                <Activity size={14} aria-hidden="true" /> Raio-X
              </button>
            </div>
            {cmdFeedback ? <div className="nl-banner nl-banner-success" role="status">{cmdFeedback}</div> : null}
            {cmdError ? <div className="nl-banner nl-banner-danger" role="alert">{cmdError}</div> : null}
            <div className="nl-grid-2">
              {REMOTE_COMMANDS_27.map((cmd) => (
                <div
                  key={cmd.type}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border:
                      cmd.highlight === 'vpn'
                        ? '1px solid rgba(52, 211, 153, 0.55)'
                        : cmd.highlight === 'clean'
                          ? '1px solid rgba(16, 185, 129, 0.45)'
                          : cmd.highlight === 'install'
                            ? '1px solid rgba(56, 189, 248, 0.42)'
                            : cmd.highlight === 'credentials'
                              ? '1px solid rgba(251, 191, 36, 0.42)'
                              : '1px solid var(--nl-border)',
                    background:
                      cmd.highlight === 'vpn'
                        ? 'linear-gradient(135deg, rgba(4, 120, 87, 0.2), rgba(15, 118, 110, 0.14))'
                        : cmd.highlight === 'clean'
                          ? 'linear-gradient(135deg, rgba(6, 182, 212, 0.1), rgba(16, 185, 129, 0.1))'
                          : 'rgba(255,255,255,0.025)',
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
                        aria-label="Mensagem de suporte para a TV"
                        className="nl-input"
                        style={{ marginTop: 8, minHeight: 36 }}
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
                    {cmdBusy === cmd.type ? 'Enviando...' : `Executar ${cmd.type}`}
                  </button>
                </div>
              ))}
            </div>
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
