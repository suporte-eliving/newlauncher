import React, { useCallback, useEffect, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  HelpCircle,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Rocket,
  Shield,
  ShieldCheck,
  Upload,
  Zap,
} from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  isUpgradeRequiredError,
  suggestUpgradeItemFromError,
} from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { EnrollmentTokenDetails } from '../../components/EnrollmentActivationModal';
import { PartnerOnboardingTourModal } from '../../components/PartnerOnboardingTourModal';
import { emitQuotasUpdated } from '../../components/PartnerQuotaBar';
import { QrCodeSvg } from '../../components/QrCodeSvg';
import { QuickApkUploadModal } from '../../components/QuickApkUploadModal';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  ProtectedAppsRuleBanner,
  SectionTabs,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import { validatePackageForVpn } from '../../security/protectedApps';
import type {
  AlertItem,
  ApplicationItem,
  CustomerItem,
  DeviceItem,
  EndpointProbeTestResponse,
  EnrollmentTokenResponse,
  InstallationJobItem,
  MfaSetupResponse,
  PartnerQuotaSummary,
  UpdateJobItem,
  UpgradeItemCode,
} from '../../types/api';
import { copyTextToClipboard, formatBytes, formatDateTime, parseJsonSafe } from '../../utils/format';

export { PartnerCustomersPage } from './PartnerCustomersPage';

const MAX_DIAGNOSTIC_ENDPOINTS = 5;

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

function formatUpdateChannelPt(channel?: string | null): string {
  if (!channel) return 'Sem dados';
  switch (channel.toUpperCase()) {
    case 'PRODUCTION':
      return 'Produção';
    case 'TEST':
      return 'Teste';
    default:
      return getStatusLabelPt(channel);
  }
}

function formatUpdateStatusPt(status?: string | null): string {
  if (!status) return 'Sem dados';
  switch (status.toUpperCase()) {
    case 'DOWNLOADING':
      return 'Baixando';
    case 'VERIFIED':
      return 'Verificado';
    case 'DEFERRED':
      return 'Adiado';
    default:
      return getStatusLabelPt(status);
  }
}

function formatCleanModePt(mode?: string | null): string {
  if (!mode) return 'Sem dados';
  switch (mode.toUpperCase()) {
    case 'NONE':
      return 'Sem limpeza';
    case 'FAST':
      return 'Rápida';
    case 'DEEP':
      return 'Profunda';
    case 'FACTORY_RESET':
      return 'Padrão de fábrica';
    default:
      return getStatusLabelPt(mode);
  }
}

function formatInstallJobStatusPt(status?: string | null): string {
  if (!status) return 'Sem dados';
  switch (status.toUpperCase()) {
    case 'QUEUED':
      return 'Na fila';
    case 'RESUMED':
      return 'Retomado';
    default:
      return getStatusLabelPt(status);
  }
}

function parseSmartVpnEndpoints(raw: string): { endpoints: string[]; overflow: number } {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(clean);
  }
  return {
    endpoints: all.slice(0, MAX_DIAGNOSTIC_ENDPOINTS),
    overflow: Math.max(0, all.length - MAX_DIAGNOSTIC_ENDPOINTS),
  };
}

export const PartnerAppsPage: React.FC = () => {
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [updates, setUpdates] = useState<UpdateJobItem[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'CHANGE_CREDITS_1' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [quickUploadOpen, setQuickUploadOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [uploadTarget, setUploadTarget] = useState<ApplicationItem | null>(null);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [versionCode, setVersionCode] = useState('1');
  const [versionName, setVersionName] = useState('1.0.0');
  const [channel, setChannel] = useState<'TEST' | 'PRODUCTION'>('TEST');
  const [rolloutPercent, setRolloutPercent] = useState('100');

  const [updateDeviceId, setUpdateDeviceId] = useState('');
  const [updateAppId, setUpdateAppId] = useState('');
  const [updateVerId, setUpdateVerId] = useState('');

  const [smartVpnTarget, setSmartVpnTarget] = useState<ApplicationItem | null>(null);
  const [smartVpnEligible, setSmartVpnEligible] = useState(false);
  const [smartVpnEndpointsText, setSmartVpnEndpointsText] = useState('');
  const [smartVpnSaving, setSmartVpnSaving] = useState(false);
  const [smartVpnTesting, setSmartVpnTesting] = useState(false);
  const [smartVpnError, setSmartVpnError] = useState<string | null>(null);
  const [smartVpnProbeResult, setSmartVpnProbeResult] =
    useState<EndpointProbeTestResponse | null>(null);
  const [inlineProbeState, setInlineProbeState] = useState<{
    endpoint: string;
    loading: boolean;
    result: EndpointProbeTestResponse | null;
    error: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [a, u, d, q] = await Promise.all([
        apiClient.getPartnerApplications(),
        apiClient.getPartnerUpdateJobs().catch(() => []),
        apiClient.getPartnerDevices().catch(() => []),
        apiClient.getPartnerQuotas().catch(() => null),
      ]);
      setApps(a);
      setUpdates(u);
      setDevices(d);
      if (q) setQuotas(q);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar aplicativos e atualizações.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openSmartVpnModal = (app: ApplicationItem) => {
    const validation = validatePackageForVpn(app.package_name);
    setSmartVpnTarget(app);
    setSmartVpnEligible(validation.allowed ? Boolean(app.default_vpn_eligible) : false);
    setSmartVpnEndpointsText((app.diagnostic_endpoints ?? []).join('\n'));
    setSmartVpnError(null);
    setSmartVpnProbeResult(null);
  };

  const closeSmartVpnModal = () => {
    setSmartVpnTarget(null);
    setSmartVpnError(null);
    setSmartVpnProbeResult(null);
  };

  const smartVpnValidation = smartVpnTarget
    ? validatePackageForVpn(smartVpnTarget.package_name)
    : null;
  const smartVpnPackageBlocked = Boolean(smartVpnValidation && !smartVpnValidation.allowed);
  const { endpoints: parsedSmartVpnEndpoints, overflow: smartVpnEndpointsOverflow } =
    parseSmartVpnEndpoints(smartVpnEndpointsText);

  const handleQuickInlineTestEndpoint = async (endpoint: string) => {
    setInlineProbeState({ endpoint, loading: true, result: null, error: null });
    try {
      const result = await apiClient.testPartnerApplicationEndpoint(endpoint);
      setInlineProbeState({ endpoint, loading: false, result, error: null });
    } catch (err) {
      setInlineProbeState({
        endpoint,
        loading: false,
        result: null,
        error:
          err instanceof ApiClientError
            ? err.message
            : 'Erro ao testar a URL do servidor de TV.',
      });
    }
  };

  const handleTestSmartVpnEndpoint = async () => {
    const targetEndpoint = parsedSmartVpnEndpoints[0];
    if (!targetEndpoint) {
      setSmartVpnError('Informe ao menos uma URL ou domínio do servidor de TV para testar.');
      setSmartVpnProbeResult(null);
      return;
    }
    setSmartVpnTesting(true);
    setSmartVpnError(null);
    setSmartVpnProbeResult(null);
    try {
      const result = await apiClient.testPartnerApplicationEndpoint(targetEndpoint);
      setSmartVpnProbeResult(result);
    } catch (err) {
      setSmartVpnError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao testar conexão com o servidor de TV pela VPS.',
      );
    } finally {
      setSmartVpnTesting(false);
    }
  };

  const handleSaveSmartVpn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!smartVpnTarget) return;
    if (smartVpnEligible && smartVpnPackageBlocked) {
      setSmartVpnError(
        smartVpnValidation?.reason || 'Aplicativo protegido não pode utilizar a VPN Própria.',
      );
      return;
    }
    if (smartVpnEndpointsOverflow > 0) {
      setSmartVpnError(
        `Informe no máximo ${MAX_DIAGNOSTIC_ENDPOINTS} URLs ou domínios de monitoramento.`,
      );
      return;
    }
    setSmartVpnSaving(true);
    setSmartVpnError(null);
    try {
      const updated = await apiClient.updatePartnerApplication(smartVpnTarget.id, {
        default_vpn_eligible: smartVpnEligible,
        diagnostic_endpoints: parsedSmartVpnEndpoints,
      });
      const syncedCount = updated.synced_policies_count;
      const appName = smartVpnTarget.name;
      setApps((prev) =>
        prev.map((item) =>
          item.id === smartVpnTarget.id
            ? {
                ...item,
                ...updated,
                diagnostic_endpoints: updated.diagnostic_endpoints ?? parsedSmartVpnEndpoints,
              }
            : item,
        ),
      );
      closeSmartVpnModal();
      setFeedback(
        syncedCount !== undefined
          ? `VPN Própria salva para "${appName}". ${syncedCount} ${syncedCount === 1 ? 'política de TV sincronizada' : 'políticas de TV sincronizadas'}.`
          : `VPN Própria salva e sincronizada para "${appName}".`,
      );
      await load();
    } catch (err) {
      setSmartVpnError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar configuração da VPN Própria.',
      );
    } finally {
      setSmartVpnSaving(false);
    }
  };

  const handleUploadApk = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!uploadTarget || !apkFile) return;
    setSaving(true);
    setError(null);
    try {
      const ver = await apiClient.uploadPartnerApplicationVersion(uploadTarget.id, {
        file: apkFile,
        version_code: Number(versionCode),
        version_name: versionName.trim(),
        channel,
        rollout_percent: Number(rolloutPercent),
      });
      setUploadTarget(null);
      setApkFile(null);
      emitQuotasUpdated();
      setFeedback(`APK verificado! SHA-256: ${ver.file_sha256 || 'gerado no servidor'}.`);
      await load();
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        setUploadTarget(null);
        setUpgradeModal({
          open: true,
          reason: err.message,
          defaultItemCode: suggestUpgradeItemFromError(err),
        });
        return;
      }
      setError(err instanceof ApiClientError ? err.message : 'Erro no upload real de APK.');
    } finally {
      setSaving(false);
    }
  };

  const handleScheduleUpdate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!updateDeviceId || !updateAppId || !updateVerId) return;
    const targetApp = apps.find((a) => a.id === updateAppId);
    const targetVersion = targetApp?.versions?.find((v) => v.id === updateVerId);
    const resolvedChannel =
      targetVersion?.channel === 'TEST' || targetVersion?.channel === 'PRODUCTION'
        ? targetVersion.channel
        : 'PRODUCTION';
    setSaving(true);
    setError(null);
    try {
      await apiClient.createPartnerUpdateJob({
        device_id: updateDeviceId,
        application_id: updateAppId,
        target_version_id: updateVerId,
        channel: resolvedChannel,
      });
      setFeedback('Atualização agendada (download direto via URL assinada).');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao agendar atualização.');
    } finally {
      setSaving(false);
    }
  };

  const selectedUpdateApp = apps.find((a) => a.id === updateAppId);

  return (
    <>
      <PageHeader
        title="Meu App de TV (APK)"
        subtitle="Envie seu aplicativo de canais uma única vez. Os clientes baixam direto pelo botão TV."
        actions={
          <>
            <SafeLink to="/partner/support" className="nl-btn nl-btn-secondary">
              <HelpCircle size={15} aria-hidden="true" /> Ajuda
            </SafeLink>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setQuickUploadOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar Aplicativo (APK Direto)
            </button>
          </>
        }
      />

      <div className="nl-inline-note" role="note">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          <strong>Regra Smart VPN:</strong> Apps comuns não consomem licença e apps protegidos nunca entram na VPN.{' '}
          <SafeLink to="/partner/support" style={{ color: '#93c5fd', fontWeight: 600 }}>
            Ver regras em Ajuda
          </SafeLink>
        </span>
      </div>
      {inlineProbeState && !inlineProbeState.loading && (inlineProbeState.result || inlineProbeState.error) ? (
        <div
          className={`nl-banner ${inlineProbeState.result?.reachable ? 'nl-banner-success' : 'nl-banner-danger'}`}
          role={inlineProbeState.result?.reachable ? 'status' : 'alert'}
          aria-live="polite"
          data-testid="partner-inline-endpoint-probe"
        >
          {inlineProbeState.result?.reachable ? (
            <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          ) : (
            <AlertTriangle size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          )}
          <div>
            <strong>
              Teste 1-clique ({inlineProbeState.endpoint}):{' '}
              {inlineProbeState.result
                ? inlineProbeState.result.reachable
                  ? `Acessível (${inlineProbeState.result.latency_ms ?? '—'} ms)`
                  : 'Inacessível pela VPS'
                : 'Erro no teste'}
            </strong>
            <div className="nl-helper" style={{ color: 'inherit', opacity: 0.9 }}>
              {inlineProbeState.result?.message || inlineProbeState.error}
            </div>
          </div>
        </div>
      ) : null}
      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && apps.length === 0 ? <LoadingBlock /> : null}

      {!loading && apps.length === 0 ? (
        <EmptyState
          title="Nenhum App de TV enviado ainda"
          description="Clique no botão abaixo e escolha o arquivo .apk do seu App de TV — tudo é identificado automaticamente para suas TVs!"
          action={
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setQuickUploadOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar Aplicativo (APK Direto)
            </button>
          }
        />
      ) : null}

      {apps.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>App de TV</th>
                  <th>VPN Própria / Servidor do App</th>
                  <th>Versão Atual</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => {
                  const latest = app.versions?.[0];
                  const abis = latest?.supported_abis ?? parseJsonSafe<string[]>(latest?.supported_abis_json, []);
                  const risk = latest?.risk_report ?? parseJsonSafe<Record<string, unknown>>(latest?.risk_report_json, {});
                  const endpoints = app.diagnostic_endpoints ?? [];
                  const isCommercialApp = app.is_commercial || app.category === 'COMMERCIAL_TV';
                  return (
                    <tr key={app.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{app.name}</div>
                        <details style={{ marginTop: 4 }}>
                          <summary
                            className="nl-helper"
                            style={{ cursor: 'pointer', fontSize: 11.5 }}
                          >
                            Avançado
                          </summary>
                          <div className="nl-mono nl-helper" style={{ marginTop: 2 }}>
                            {app.package_name}
                          </div>
                        </details>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                          <StatusBadge tone={app.default_vpn_eligible ? 'success' : 'neutral'}>
                            {app.default_vpn_eligible ? (
                              <>
                                <Zap size={11} aria-hidden="true" /> VPN Própria (Modo Turbo): Liberada
                              </>
                            ) : (
                              'VPN Desativada'
                            )}
                          </StatusBadge>
                          {endpoints.length > 0 ? (
                            <div
                              style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 320 }}
                              title={endpoints.join(', ')}
                            >
                              {endpoints.slice(0, 2).map((endpoint) => (
                                <div key={endpoint} className="nl-row" style={{ gap: 6 }}>
                                  <span
                                    className="nl-mono nl-helper"
                                    style={{ color: 'var(--nl-text)' }}
                                  >
                                    {endpoint}
                                  </span>
                                  <button
                                    type="button"
                                    className="nl-btn nl-btn-sm nl-btn-secondary"
                                    style={{ minHeight: 28, padding: '0 8px', fontSize: 11.5 }}
                                    disabled={
                                      inlineProbeState?.loading &&
                                      inlineProbeState.endpoint === endpoint
                                    }
                                    onClick={() => void handleQuickInlineTestEndpoint(endpoint)}
                                  >
                                    <Activity size={11} aria-hidden="true" />
                                    {inlineProbeState?.loading &&
                                    inlineProbeState.endpoint === endpoint
                                      ? 'Testando...'
                                      : 'Testar'}
                                  </button>
                                </div>
                              ))}
                              {endpoints.length > 2 ? (
                                <span className="nl-helper">+{endpoints.length - 2} endereço(s)</span>
                              ) : null}
                            </div>
                          ) : app.default_vpn_eligible ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <span
                                className="nl-helper"
                                style={{ color: 'var(--nl-text-muted)', fontWeight: 500 }}
                              >
                                Sem URL de monitoramento
                              </span>
                              <span className="nl-helper" style={{ fontSize: 11.5 }}>
                                Opcional — o botão &quot;Ativar VPN&quot; em 1 clique já funciona na TV Box.
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {latest ? (
                          <div style={{ fontSize: 12 }}>
                            <div>
                              <strong>v{latest.version_name}</strong> • {formatBytes(latest.size_bytes)}
                            </div>
                            <details style={{ marginTop: 4 }}>
                              <summary
                                className="nl-helper"
                                style={{ cursor: 'pointer', fontSize: 11.5 }}
                              >
                                Detalhes técnicos
                              </summary>
                              <div className="nl-mono nl-helper" style={{ marginTop: 2 }}>
                                Verificação: {latest.file_sha256 || '—'}
                              </div>
                              <div className="nl-helper">
                                Arquiteturas: {abis.length ? abis.join(', ') : '—'} • Segurança: {String(risk.risk_level || risk.level || 'Verificado')}
                              </div>
                            </details>
                          </div>
                        ) : (
                          <span className="nl-helper">Nenhum arquivo enviado</span>
                        )}
                      </td>
                      <td>
                        <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          {isCommercialApp ? (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-secondary"
                              title={`Configurar VPN Própria para ${app.name}`}
                              onClick={() => openSmartVpnModal(app)}
                            >
                              <Activity size={14} aria-hidden="true" /> VPN Própria
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => setUploadTarget(app)}
                          >
                            <Upload size={14} aria-hidden="true" /> Enviar APK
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

      {/* Agendar atualização + lista de update_jobs */}
      <div className="nl-grid-2">
        <section className="nl-card">
          <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Agendar Atualização em Aparelho</h2>
          <form onSubmit={handleScheduleUpdate} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="nl-field">
              <label htmlFor="up-dev" className="nl-label">Aparelho</label>
              <select id="up-dev" required className="nl-select" value={updateDeviceId} onChange={(e) => setUpdateDeviceId(e.target.value)}>
                <option value="">Selecione...</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.alias || d.model}</option>
                ))}
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="up-app" className="nl-label">Aplicativo</label>
              <select
                id="up-app"
                required
                className="nl-select"
                value={updateAppId}
                onChange={(e) => {
                  setUpdateAppId(e.target.value);
                  setUpdateVerId('');
                }}
              >
                <option value="">Selecione...</option>
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="up-ver" className="nl-label">Versão Alvo</label>
              <select id="up-ver" required className="nl-select" value={updateVerId} onChange={(e) => setUpdateVerId(e.target.value)}>
                <option value="">Selecione...</option>
                {selectedUpdateApp?.versions?.map((v) => (
                  <option key={v.id} value={v.id}>v{v.version_name} ({v.channel})</option>
                ))}
              </select>
            </div>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>Enviar Atualização</button>
          </form>
        </section>

        <section className="nl-card">
          <h2 style={{ margin: '0 0 12px', fontSize: 16 }}>Histórico de Atualizações ({updates.length})</h2>
          {updates.length === 0 ? (
            <EmptyState title="Nenhuma atualização agendada" description="Envios de novas versões para aparelhos aparecerão aqui." />
          ) : (
            <div className="nl-table-wrap">
              <table className="nl-table">
                <thead>
                  <tr>
                    <th>Dispositivo</th>
                    <th>Canal</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {updates.map((u) => {
                    const matchedDev = devices.find((d) => d.id === u.device_id);
                    const deviceLabel = u.device_alias || matchedDev?.alias || matchedDev?.model;
                    return (
                      <tr key={u.id}>
                        <td>
                          {deviceLabel ? (
                            <div style={{ fontWeight: 600 }}>{deviceLabel}</div>
                          ) : null}
                          <span className="nl-truncate-mono nl-helper" title={u.device_id}>
                            {u.device_id}
                          </span>
                        </td>
                        <td>{formatUpdateChannelPt(u.channel)}</td>
                        <td>
                          <StatusBadge tone={getHealthTone(u.status)}>
                            {formatUpdateStatusPt(u.status)}
                          </StatusBadge>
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

      <QuickApkUploadModal
        open={quickUploadOpen}
        scope="partner"
        onClose={() => setQuickUploadOpen(false)}
        onSuccess={(msg) => {
          setFeedback(msg);
          void load();
        }}
        onUpgradeRequired={(err) => {
          setUpgradeModal({
            open: true,
            reason: err.message,
            defaultItemCode: suggestUpgradeItemFromError(err),
          });
        }}
      />

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature="Upload / Configuração de Aplicativo APK"
        blockedReason={upgradeModal.reason}
        defaultItemCode={upgradeModal.defaultItemCode}
        onOrderPaid={(nextQuotas) => {
          if (nextQuotas) setQuotas(nextQuotas);
          void load();
        }}
      />

      <Modal open={Boolean(uploadTarget)} title={`Enviar Nova Versão APK — ${uploadTarget?.name ?? ''}`} onClose={() => setUploadTarget(null)}>
        <form onSubmit={handleUploadApk} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="p-apk-file" className="nl-label">Arquivo .apk</label>
            <input id="p-apk-file" type="file" accept=".apk" required className="nl-input" onChange={(e) => setApkFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="p-apk-vc" className="nl-label">Número da Versão</label>
              <input id="p-apk-vc" type="number" min={1} required className="nl-input" value={versionCode} onChange={(e) => setVersionCode(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="p-apk-vn" className="nl-label">Nome da Versão</label>
              <input id="p-apk-vn" required className="nl-input" value={versionName} onChange={(e) => setVersionName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="p-apk-ch" className="nl-label">Destino</label>
              <select id="p-apk-ch" className="nl-select" value={channel} onChange={(e) => setChannel(e.target.value as 'TEST' | 'PRODUCTION')}>
                <option value="TEST">Teste</option>
                <option value="PRODUCTION">Produção (Todas as TVs)</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="p-apk-roll" className="nl-label">Liberar para (% das TVs)</label>
              <input id="p-apk-roll" type="number" min={1} max={100} required className="nl-input" value={rolloutPercent} onChange={(e) => setRolloutPercent(e.target.value)} />
            </div>
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setUploadTarget(null)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving || !apkFile}>
              {saving ? 'Analisando APK...' : 'Enviar APK'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(smartVpnTarget)}
        title="Configurar VPN Própria"
        subtitle={
          smartVpnTarget
            ? `${smartVpnTarget.name} (${smartVpnTarget.package_name})`
            : undefined
        }
        onClose={closeSmartVpnModal}
      >
        <form onSubmit={handleSaveSmartVpn} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {smartVpnError ? (
            <div className="nl-banner nl-banner-danger" role="alert">
              <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{smartVpnError}</div>
            </div>
          ) : null}

          <div className="nl-field">
            <label
              htmlFor="smart-vpn-eligible-toggle"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                cursor: smartVpnPackageBlocked ? 'not-allowed' : 'pointer',
                opacity: smartVpnPackageBlocked ? 0.7 : 1,
              }}
            >
              <input
                id="smart-vpn-eligible-toggle"
                type="checkbox"
                checked={smartVpnEligible}
                disabled={smartVpnPackageBlocked}
                onChange={(e) => {
                  setSmartVpnEligible(e.target.checked);
                  setSmartVpnError(null);
                }}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Liberado — Permitir VPN Própria sob demanda (Modo Turbo)</strong>
                <span className="nl-helper" style={{ display: 'block', marginTop: 2 }}>
                  Ao salvar como &quot;Liberado&quot;, todas as TVs ativas da revenda com este app
                  ficam prontas automaticamente. Deixa seu aplicativo de TV livre de bloqueio de
                  qualquer operadora com infraestrutura dedicada.
                </span>
              </span>
            </label>
            {smartVpnPackageBlocked && smartVpnValidation?.reason ? (
              <div className="nl-banner nl-banner-danger" role="alert">
                {smartVpnValidation.reason}
              </div>
            ) : null}
          </div>

          <div className="nl-v5-diag-panel" data-testid="smart-vpn-urls-card">
            <div className="nl-between" style={{ gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>
                URLs de Verificação da Smart VPN Automática
              </strong>
              <span
                className="nl-helper"
                style={{
                  color: smartVpnEndpointsOverflow > 0 ? 'var(--nl-danger)' : undefined,
                  fontWeight: smartVpnEndpointsOverflow > 0 ? 600 : undefined,
                }}
              >
                {parsedSmartVpnEndpoints.length + smartVpnEndpointsOverflow}/{MAX_DIAGNOSTIC_ENDPOINTS} endereços
              </span>
            </div>
            <label htmlFor="smart-vpn-endpoints-input" className="nl-label">
              URLs ou domínios do servidor de TV para monitoramento (opcional — até {MAX_DIAGNOSTIC_ENDPOINTS})
            </label>
            <textarea
              id="smart-vpn-endpoints-input"
              className="nl-textarea nl-mono"
              rows={4}
              placeholder={'https://painel.seuservidor.com\ncdn.seuservidor.com'}
              value={smartVpnEndpointsText}
              onChange={(e) => {
                setSmartVpnEndpointsText(e.target.value);
                setSmartVpnProbeResult(null);
                setSmartVpnError(null);
              }}
              aria-invalid={smartVpnEndpointsOverflow > 0}
            />
            <div className="nl-helper">
              A TV Box testa esses endereços para detectar bloqueio da operadora e ativar a Smart VPN
              sozinha. Se preferir, o Modo Turbo em 1 clique também funciona sem preencher nenhuma URL.
            </div>
            {smartVpnEndpointsOverflow > 0 ? (
              <div className="nl-error-text" role="alert">
                Limite máximo de {MAX_DIAGNOSTIC_ENDPOINTS} endereços. Remova{' '}
                {smartVpnEndpointsOverflow} endereço(s) extra(s) para salvar.
              </div>
            ) : null}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              className="nl-row"
              style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
            >
              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                disabled={smartVpnTesting || parsedSmartVpnEndpoints.length === 0}
                onClick={() => void handleTestSmartVpnEndpoint()}
              >
                <Activity size={15} aria-hidden="true" />
                {smartVpnTesting ? 'Testando conexão pela VPS...' : 'Testar conexão agora'}
              </button>
              {parsedSmartVpnEndpoints.length > 1 ? (
                <span className="nl-helper">
                  Testa o primeiro endereço:{' '}
                  <span className="nl-mono">{parsedSmartVpnEndpoints[0]}</span>
                </span>
              ) : null}
            </div>

            {smartVpnProbeResult ? (
              <div
                data-testid="smart-vpn-probe-result"
                className={`nl-banner ${smartVpnProbeResult.reachable ? 'nl-banner-success' : 'nl-banner-danger'}`}
                role={smartVpnProbeResult.reachable ? 'status' : 'alert'}
                aria-live="polite"
              >
                {smartVpnProbeResult.reachable ? (
                  <CheckCircle2
                    size={18}
                    aria-hidden="true"
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                ) : (
                  <AlertTriangle
                    size={18}
                    aria-hidden="true"
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                  <strong>
                    {smartVpnProbeResult.reachable
                      ? 'Acessível pela VPS'
                      : 'Inacessível pela VPS'}
                  </strong>
                  <div>{smartVpnProbeResult.message}</div>
                  <div className="nl-helper" style={{ color: 'inherit', opacity: 0.9 }}>
                    URL: <span className="nl-mono">{smartVpnProbeResult.normalized_url}</span>
                    {' • '}
                    HTTP: <strong>{smartVpnProbeResult.http_status_code ?? '—'}</strong>
                    {' • '}
                    Latência:{' '}
                    <strong>
                      {smartVpnProbeResult.latency_ms !== null
                        ? `${smartVpnProbeResult.latency_ms} ms`
                        : '—'}
                    </strong>
                    {smartVpnProbeResult.error_code
                      ? ` • Código: ${smartVpnProbeResult.error_code}`
                      : ''}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={closeSmartVpnModal}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="nl-btn nl-btn-primary"
              disabled={
                smartVpnSaving ||
                smartVpnEndpointsOverflow > 0 ||
                (smartVpnEligible && smartVpnPackageBlocked)
              }
            >
              <ShieldCheck size={16} aria-hidden="true" />
              {smartVpnSaving ? 'Salvando e sincronizando...' : 'Salvar e sincronizar TVs'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
};

export const PartnerInstallationsPage: React.FC = () => {
  const [jobs, setJobs] = useState<InstallationJobItem[]>([]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [generating, setGenerating] = useState(false);
  const [tokenInfo, setTokenInfo] = useState<EnrollmentTokenResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [j, c] = await Promise.all([
        apiClient.getPartnerInstallationJobs(),
        apiClient.getPartnerCustomers().catch(() => []),
      ]);
      setJobs(j);
      setCustomers(c);
      if (c.length > 0) {
        setSelectedCustomer((prev) => prev || c[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Não foi possível listar as instalações.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const generateToken = async () => {
    if (!selectedCustomer || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const res = await apiClient.createEnrollmentToken({
        customer_id: selectedCustomer,
        plan_type: 'MONTHLY',
      });
      setTokenInfo(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Não foi possível gerar o código de ativação.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Instalar na TV Box e Android TV"
        subtitle="Gere o código rápido para ativar na própria TV Box ou Android TV, ou acompanhe instalações feitas pelo computador."
        actions={
          <>
            <SafeLink to="/partner/downloads" className="nl-btn nl-btn-secondary">
              <Download size={15} aria-hidden="true" /> Abrir Central de Downloads
            </SafeLink>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      <section className="nl-card">
        <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>
          Gerar Código de Ativação da TV (Sem PC ou com Installer Windows)
        </h2>
        <div className="nl-filter-bar">
          <div className="nl-field" style={{ flex: '1 1 260px' }}>
            <label htmlFor="inst-cust" className="nl-label">Cliente</label>
            <select id="inst-cust" className="nl-select" value={selectedCustomer} onChange={(e) => setSelectedCustomer(e.target.value)}>
              <option value="">Selecione um cliente...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="nl-btn nl-btn-primary"
            disabled={!selectedCustomer || generating}
            onClick={() => void generateToken()}
          >
            <KeyRound size={15} aria-hidden="true" />{' '}
            {generating ? 'Gerando...' : 'Gerar Código de Ativação'}
          </button>
        </div>
        {tokenInfo ? (
          <div style={{ marginTop: 14 }} role="status">
            <EnrollmentTokenDetails
              tokenInfo={tokenInfo}
              customerName={customers.find((c) => c.id === selectedCustomer)?.name ?? null}
            />
          </div>
        ) : null}
      </section>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && jobs.length === 0 ? <LoadingBlock /> : null}

      {!loading && jobs.length === 0 ? (
        <EmptyState
          title="Nenhuma instalação pelo computador ainda"
          description="Quando você usar o instalador no Windows, o progresso de cada etapa aparecerá aqui em tempo real."
        />
      ) : null}

      {jobs.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Endereço / ID</th>
                  <th>Modo de Limpeza</th>
                  <th>Etapa Atual</th>
                  <th>Progresso</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <span className="nl-truncate-mono" title={j.target_ip || j.id}>
                        {j.target_ip || j.id}
                      </span>
                    </td>
                    <td>
                      <StatusBadge tone="neutral">{formatCleanModePt(j.clean_mode)}</StatusBadge>
                    </td>
                    <td>{j.current_step || '—'}</td>
                    <td style={{ minWidth: 130 }}>
                      <div className="nl-progress-track">
                        <div className="nl-progress-fill" style={{ width: `${j.progress_percent}%` }} />
                      </div>
                      <span className="nl-helper">{j.progress_percent}%</span>
                    </td>
                    <td>
                      <StatusBadge tone={getHealthTone(j.status)}>
                        {formatInstallJobStatusPt(j.status)}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const PartnerAlertsPage: React.FC = () => {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL');
  const [loading, setLoading] = useState(true);
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAlerts(await apiClient.getPartnerAlerts());
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar alertas.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateStatus = async (id: string, status: AlertItem['status']) => {
    setBusyAlertId(id);
    setError(null);
    try {
      await apiClient.updatePartnerAlert(id, status);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao atualizar alerta.');
    } finally {
      setBusyAlertId(null);
    }
  };

  const openCount = alerts.filter((a) => a.status !== 'RESOLVED').length;
  const resolvedCount = alerts.filter((a) => a.status === 'RESOLVED').length;
  const visibleAlerts = alerts.filter((a) => {
    if (statusFilter === 'OPEN') return a.status !== 'RESOLVED';
    if (statusFilter === 'RESOLVED') return a.status === 'RESOLVED';
    return true;
  });

  return (
    <>
      <PageHeader
        title="Alertas do Revendedor"
        subtitle="Acompanhe ocorrências operacionais e de segurança nos seus aparelhos."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      {alerts.length > 0 ? (
        <div className="nl-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="nl-segmented" role="group" aria-label="Filtrar alertas por status">
            <button
              type="button"
              className={`nl-segmented-btn${statusFilter === 'ALL' ? ' active' : ''}`}
              aria-pressed={statusFilter === 'ALL'}
              onClick={() => setStatusFilter('ALL')}
            >
              Todos ({alerts.length})
            </button>
            <button
              type="button"
              className={`nl-segmented-btn${statusFilter === 'OPEN' ? ' active' : ''}`}
              aria-pressed={statusFilter === 'OPEN'}
              onClick={() => setStatusFilter('OPEN')}
            >
              Abertos ({openCount})
            </button>
            <button
              type="button"
              className={`nl-segmented-btn${statusFilter === 'RESOLVED' ? ' active' : ''}`}
              aria-pressed={statusFilter === 'RESOLVED'}
              onClick={() => setStatusFilter('RESOLVED')}
            >
              Resolvidos ({resolvedCount})
            </button>
          </div>
        </div>
      ) : null}

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && alerts.length === 0 ? <LoadingBlock /> : null}
      {!loading && alerts.length === 0 ? (
        <EmptyState title="Nenhum alerta ativo" description="Todos os seus aparelhos estão operando sem incidentes reportados." />
      ) : null}
      {!loading && alerts.length > 0 && visibleAlerts.length === 0 ? (
        <EmptyState
          title="Nenhum alerta neste filtro"
          description="Altere o filtro acima para visualizar todos os alertas registrados."
          action={
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setStatusFilter('ALL')}
            >
              Mostrar todos
            </button>
          }
        />
      ) : null}
      {visibleAlerts.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {visibleAlerts.map((a) => (
            <article key={a.id} className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="nl-row" style={{ gap: 8, alignItems: 'center' }}>
                  <StatusBadge tone={getHealthTone(a.severity)}>
                    {getStatusLabelPt(a.severity)}
                  </StatusBadge>
                  <span className="nl-helper" style={{ fontWeight: 600, color: 'var(--nl-text)' }}>
                    {getStatusLabelPt(a.status)}
                  </span>
                  {a.occurrence_count > 1 ? (
                    <span className="nl-helper">· {a.occurrence_count} ocorrências</span>
                  ) : null}
                </div>
                <span className="nl-helper">{formatDateTime(a.last_seen_at || a.first_seen_at)}</span>
              </div>
              <h2 style={{ margin: 0, fontSize: 15 }}>{a.title}</h2>
              <p style={{ margin: 0, color: 'var(--nl-text-muted)' }}>{a.message}</p>
              {a.status !== 'RESOLVED' ? (
                <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  {a.status === 'OPEN' ? (
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      disabled={busyAlertId === a.id}
                      onClick={() => void updateStatus(a.id, 'ACKNOWLEDGED')}
                    >
                      <Eye size={14} aria-hidden="true" /> Reconhecer
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-success"
                    disabled={busyAlertId === a.id}
                    onClick={() => void updateStatus(a.id, 'RESOLVED')}
                  >
                    <CheckCircle2 size={14} aria-hidden="true" /> Resolver
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
};

type SupportTabId = 'guias' | 'regras' | 'seguranca';

export const PartnerSupportPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [activeTab, setActiveTab] = useState<SupportTabId>('guias');
  const [tourOpen, setTourOpen] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<MfaSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [startingMfa, setStartingMfa] = useState(false);
  const [verifyingMfa, setVerifyingMfa] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startMfa = async () => {
    setStartingMfa(true);
    setError(null);
    setFeedback(null);
    try {
      setMfaSetup(await apiClient.setupMfa());
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao iniciar verificação em 2 etapas.');
    } finally {
      setStartingMfa(false);
    }
  };

  const verifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanCode = totpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Digite os 6 dígitos numéricos do seu aplicativo autenticador.');
      return;
    }
    setVerifyingMfa(true);
    try {
      await apiClient.verifyMfa(cleanCode);
      setFeedback('Verificação em 2 etapas ativada com sucesso na sua conta de revendedor!');
      setMfaSetup(null);
      setTotpCode('');
      await refreshUser();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Código inválido. Verifique no autenticador.');
    } finally {
      setVerifyingMfa(false);
    }
  };

  const handleCopyMfaSecret = async () => {
    if (!mfaSetup?.secret) return;
    const copied = await copyTextToClipboard(mfaSetup.secret);
    if (copied) {
      setFeedback('Chave secreta copiada! Cole no seu aplicativo autenticador.');
    } else {
      setError('Não foi possível copiar a chave automaticamente.');
    }
  };

  const mfaQrUri = mfaSetup?.otpauth_uri || mfaSetup?.otpauth_url || '';

  return (
    <>
      <PageHeader
        title="Ajuda & Suporte"
        subtitle="Guias ilustrados passo a passo, regras do painel e segurança da sua conta em um único lugar."
        actions={
          <>
            <SafeLink to="/partner/downloads" className="nl-btn nl-btn-secondary">
              <Download size={15} aria-hidden="true" /> Central de Downloads
            </SafeLink>
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              data-testid="support-open-tour-btn"
              onClick={() => setTourOpen(true)}
            >
              <Rocket size={15} aria-hidden="true" /> Abrir Tour Interativo
            </button>
          </>
        }
      />

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} /> : null}

      <SectionTabs<SupportTabId>
        ariaLabel="Seções da Central de Ajuda"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: 'guias',
            label: 'Guias Passo a Passo',
            icon: <BookOpen size={15} />,
            testId: 'support-tab-guias',
          },
          {
            id: 'regras',
            label: 'Regras & Boas Práticas',
            icon: <Shield size={15} />,
            testId: 'support-tab-regras',
          },
          {
            id: 'seguranca',
            label: 'Segurança da Conta (2FA)',
            icon: <Lock size={15} />,
            badge: user?.mfa_enabled ? 'Ativo' : undefined,
            testId: 'support-tab-seguranca',
          },
        ]}
      />

      {activeTab === 'guias' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="nl-grid-2">
            {/* Guia 1: App de TV */}
            <article className="nl-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--nl-border)', background: '#09090b' }}>
                  <img
                    src="/guides/guide-step1-app.jpg"
                    alt="Guia ilustrado: Enviar seu App de TV (APK)"
                    loading="lazy"
                    style={{ width: '100%', height: 184, objectFit: 'cover', display: 'block' }}
                  />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>1. Enviar seu App de TV (APK)</h3>
                  <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                    Envie o arquivo dos seus canais uma única vez para todas as TVs dos seus clientes baixarem automaticamente.
                  </p>
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, color: 'var(--nl-text-muted)', lineHeight: 1.5 }}>
                  <li>Abra <strong>Meu App de TV (APK)</strong> e clique em <strong>Adicionar Aplicativo (APK Direto)</strong>.</li>
                  <li>Escolha o arquivo <code className="nl-mono">.apk</code> — o painel identifica o nome e a versão sozinho.</li>
                  <li>Pronto: na TV Box do cliente, basta clicar em <strong>TV</strong> que o app baixa pela internet direta.</li>
                </ol>
              </div>
              <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
                <SafeLink to="/partner/apps" className="nl-btn nl-btn-sm nl-btn-secondary">
                  Ir para Meu App de TV <ArrowRight size={14} aria-hidden="true" />
                </SafeLink>
              </div>
            </article>

            {/* Guia 2: Cadastrar Cliente e Instalar na TV Box / Pendrive / Downloader */}
            <article className="nl-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="nl-grid-2" style={{ gap: 8 }}>
                  <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--nl-border)', background: '#09090b' }}>
                    <img
                      src="/guides/guide-step2-customer-link.jpg"
                      alt="Passo a passo: Cadastrar cliente e enviar link curto no WhatsApp"
                      loading="lazy"
                      style={{ width: '100%', height: 184, objectFit: 'cover', display: 'block' }}
                    />
                  </div>
                  <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--nl-border)', background: '#09090b' }}>
                    <img
                      src="/guides/guide-step3-tvbox-install.jpg"
                      alt="Passo a passo: Instalar na TV Box pelo navegador, Pendrive ou Downloader"
                      loading="lazy"
                      style={{ width: '100%', height: 184, objectFit: 'cover', display: 'block' }}
                    />
                  </div>
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    2. Cadastrar Cliente e Instalar na TV Box / Pendrive / Downloader
                  </h3>
                  <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                    Sem precisar de computador: cadastre o cliente e ative na TV Box em menos de 2 minutos.
                  </p>
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, color: 'var(--nl-text-muted)', lineHeight: 1.5 }}>
                  <li>Em <strong>Meus Clientes</strong>, cadastre manualmente ou importe por Foto/Voz para gerar o link <code className="nl-mono">nossacidade.site/CODIGO</code>.</li>
                  <li>Envie o link no WhatsApp ou use o código numérico no app <strong>Downloader</strong>, no navegador da TV ou via <strong>Pendrive</strong>.</li>
                  <li>Ao abrir na TV, digite o código do cliente para aplicar sua marca, seus canais e o botão Limpar TV.</li>
                </ol>
              </div>
              <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <SafeLink to="/partner/customers" className="nl-btn nl-btn-sm nl-btn-secondary">
                  Meus Clientes <ArrowRight size={14} aria-hidden="true" />
                </SafeLink>
                <SafeLink to="/partner/installations" className="nl-btn nl-btn-sm nl-btn-secondary">
                  Instalar na TV <ArrowRight size={14} aria-hidden="true" />
                </SafeLink>
              </div>
            </article>

            {/* Guia 3: Baixa Automática de PIX */}
            <article className="nl-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--nl-border)', background: '#09090b' }}>
                  <img
                    src="/guides/guide-pix-auto.jpg"
                    alt="Guia ilustrado: Baixa automática de PIX sem taxa"
                    loading="lazy"
                    style={{ width: '100%', height: 184, objectFit: 'cover', display: 'block' }}
                  />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    3. Baixa Automática de PIX (App NL PIX, MacroDroid e iPhone)
                  </h3>
                  <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                    Receba direto na sua conta bancária sem taxa: o sistema reconhece quem pagou e destrava a TV sozinho.
                  </p>
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, color: 'var(--nl-text-muted)', lineHeight: 1.5 }}>
                  <li>Em <strong>PIX &amp; Pagamentos</strong>, salve sua Chave PIX e seu WhatsApp na aba <em>Chave PIX &amp; TV</em>.</li>
                  <li>Instale o <strong>App NL PIX</strong> no Android (ou use <em>MacroDroid</em> / <em>iPhone Atalhos</em>) e escaneie o QR de pareamento.</li>
                  <li>Teste com o <strong>Simulador Seguro</strong> para conferir a renovação automática de +1 mês.</li>
                </ol>
              </div>
              <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
                <SafeLink to="/partner/pix" className="nl-btn nl-btn-sm nl-btn-secondary">
                  Ir para PIX &amp; Pagamentos <ArrowRight size={14} aria-hidden="true" />
                </SafeLink>
              </div>
            </article>

            {/* Guia 4: Fire TV Stick (FireVPN) e QR de Bancada */}
            <article className="nl-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    borderRadius: 10,
                    border: '1px solid rgba(56, 189, 248, 0.28)',
                    background:
                      'linear-gradient(135deg, rgba(12, 92, 171, 0.22), rgba(16, 185, 129, 0.14))',
                    padding: 20,
                    minHeight: 184,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <StatusBadge tone="primary">Fire TV Stick · QR de Bancada · Instaladores</StatusBadge>
                  <strong style={{ fontSize: 17, color: 'var(--nl-text)' }}>
                    Todos os instaladores oficiais em um único lugar
                  </strong>
                  <p className="nl-helper" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                    Baixe o Launcher para TV Box, o FireVPN para Amazon Fire TV Stick, o App NL PIX para celular e o Instalador de Bancada Windows.
                  </p>
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    4. Fire TV Stick (FireVPN) e QR de Bancada
                  </h3>
                  <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                    Ative aparelhos Amazon Fire TV Stick com VPN seletiva e prepare TV Boxes em lote na bancada.
                  </p>
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, color: 'var(--nl-text-muted)', lineHeight: 1.5 }}>
                  <li>Abra a <strong>Central de Downloads</strong> para baixar o APK do <strong>FireVPN</strong> ou o código do Downloader para Fire TV Stick.</li>
                  <li>Para configurar várias TV Boxes rapidamente na bancada, use o <strong>QR de Bancada</strong> ou o Instalador Windows.</li>
                  <li>Depois de ativado, controle a VPN Própria e o vencimento do cliente direto em <strong>TVs Conectadas</strong>.</li>
                </ol>
              </div>
              <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <SafeLink to="/partner/downloads" className="nl-btn nl-btn-sm nl-btn-primary">
                  <Download size={14} aria-hidden="true" /> Abrir Central de Downloads
                </SafeLink>
              </div>
            </article>
          </div>
        </div>
      ) : null}

      {activeTab === 'regras' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <ProtectedAppsRuleBanner />

          <div className="nl-grid-2">
            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>VPN Própria (Modo Turbo)</h2>
              <p className="nl-helper" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                A VPN Própria protege exclusivamente o seu aplicativo de TV contra bloqueios de operadora. Todos os outros aplicativos da casa (YouTube, Netflix, Prime Video e navegadores) continuam na internet direta normal, sem gastar sua banda e sem consumir licenças extras.
              </p>
            </section>

            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Substituição Segura de App de TV</h2>
              <p className="nl-helper" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                Sempre que precisar trocar o aplicativo de canais de um cliente, utilize a opção <em>Substituir App de TV</em> no cadastro do aparelho. Isso desativa a regra do app antigo com segurança e aplica o novo aplicativo sem conflitos.
              </p>
            </section>

            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Limpeza Segura da TV Box</h2>
              <p className="nl-helper" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                A função <strong>Limpar TV</strong> fecha aplicativos pesados em segundo plano e remove arquivos desnecessários para deixar a TV Box rápida novamente — sem apagar contas pessoais, fotos ou aplicativos protegidos do cliente.
              </p>
            </section>

            <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Privacidade e LGPD</h2>
              <p className="nl-helper" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                O diagnóstico das TVs coleta apenas informações técnicas básicas (como sinal de Wi-Fi, memória livre e status da conexão) para facilitar seu suporte. O sistema nunca registra o conteúdo assistido pelo cliente nem coleta senhas de aplicativos de terceiros.
              </p>
            </section>
          </div>
        </div>
      ) : null}

      {activeTab === 'seguranca' ? (
        <section className="nl-card" style={{ maxWidth: 680 }}>
          <div className="nl-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16 }}>Verificação em 2 Etapas (2FA)</h2>
              <p className="nl-page-subtitle" style={{ marginTop: 4 }}>
                Adicione uma camada extra de proteção ao seu login usando Google Authenticator, Authy ou Microsoft Authenticator.
              </p>
            </div>
            <StatusBadge tone={user?.mfa_enabled ? 'success' : 'neutral'}>
              {user?.mfa_enabled ? 'Ativo' : 'Desativado'}
            </StatusBadge>
          </div>

          <p className="nl-helper" style={{ marginBottom: 14 }}>
            Conta conectada: <strong style={{ color: 'var(--nl-text)' }}>{user?.email}</strong>
          </p>

          {!mfaSetup ? (
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              disabled={startingMfa}
              onClick={() => void startMfa()}
            >
              <ShieldCheck size={15} aria-hidden="true" />{' '}
              {startingMfa
                ? 'Gerando QR Code...'
                : user?.mfa_enabled
                  ? 'Reconfigurar Verificação em 2 Etapas'
                  : 'Ativar Verificação em 2 Etapas'}
            </button>
          ) : (
            <form onSubmit={verifyMfa} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 18,
                  padding: 16,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.025)',
                  border: '1px solid var(--nl-border)',
                }}
              >
                <div style={{ background: '#ffffff', padding: 10, borderRadius: 12, display: 'inline-flex' }}>
                  <QrCodeSvg
                    value={mfaQrUri}
                    size={164}
                    testId="partner-mfa-qr"
                    label="QR Code para configurar verificação em 2 etapas no autenticador"
                  />
                </div>
                <ol
                  style={{
                    flex: '1 1 220px',
                    margin: 0,
                    paddingLeft: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 13.5,
                    lineHeight: 1.5,
                    color: 'var(--nl-text-muted)',
                  }}
                >
                  <li>Abra o aplicativo autenticador no seu celular (Google Authenticator ou Authy).</li>
                  <li>Toque em <strong>Adicionar conta</strong> e aponte a câmera para o QR Code ao lado.</li>
                  <li>Digite abaixo o código de 6 dígitos exibido no celular para concluir.</li>
                </ol>
              </div>

              <details
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: '1px solid var(--nl-border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--nl-text-muted)',
                  }}
                >
                  Não consegue ler o QR Code? Inserir chave manualmente
                </summary>
                <div className="nl-row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
                  <code className="nl-mono" style={{ padding: '6px 10px', borderRadius: 6, background: 'rgba(0,0,0,0.35)' }}>
                    {mfaSetup.secret}
                  </code>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => void handleCopyMfaSecret()}
                  >
                    <Copy size={13} aria-hidden="true" /> Copiar chave
                  </button>
                </div>
              </details>

              <div className="nl-field">
                <label htmlFor="partner-mfa-code" className="nl-label">
                  Código de 6 dígitos do autenticador
                </label>
                <input
                  id="partner-mfa-code"
                  aria-label="Código de 6 dígitos do aplicativo autenticador"
                  className="nl-input nl-mono"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>

              <div className="nl-row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-secondary"
                  disabled={verifyingMfa}
                  onClick={() => {
                    setMfaSetup(null);
                    setTotpCode('');
                  }}
                >
                  Cancelar
                </button>
                <button type="submit" className="nl-btn nl-btn-success" disabled={verifyingMfa}>
                  {verifyingMfa ? 'Validando...' : 'Validar Código'}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      <PartnerOnboardingTourModal
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        brandName={user?.brand_name}
      />
    </>
  );
};
