import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Eye,
  KeyRound,
  Plus,
  RefreshCw,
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
import { HelpGuideButton } from '../../components/HelpGuideModal';
import { emitQuotasUpdated } from '../../components/PartnerQuotaBar';
import { QuickApkUploadModal } from '../../components/QuickApkUploadModal';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  ProtectedAppsRuleBanner,
  StatusBadge,
  getHealthTone,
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
import { formatBytes, formatDateTime, parseJsonSafe } from '../../utils/format';

export { PartnerCustomersPage } from './PartnerCustomersPage';

const MAX_DIAGNOSTIC_ENDPOINTS = 5;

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
            <HelpGuideButton
              buttonLabel="Como funciona? (Ver Guia)"
              title="Como funciona o envio do seu App de TV"
              subtitle="Configure uma única vez para que todas as TV Boxes e Android TVs dos seus clientes baixem seu app automaticamente."
              imageSrc="/guides/guide-step1-app.jpg"
              imageAlt="Guia ilustrado de envio do aplicativo de TV APK"
              testId="apps-help-guide-btn"
              steps={[
                {
                  title: 'Envie o APK do seu aplicativo de TV aqui',
                  description:
                    'Clique em Adicionar Aplicativo (APK Direto) e escolha o arquivo .apk dos seus canais. O painel identifica o nome e a versão automaticamente.',
                },
                {
                  title: 'Download automático na TV Box do cliente',
                  description:
                    'Pronto: na TV Box do cliente, assim que ele clicar no botão TV, o NewLauncher baixa e instala seu app automaticamente!',
                },
                {
                  title: 'Atualizações simples quando precisar',
                  description:
                    'Sempre que sair uma versão nova do seu app, basta enviar o novo arquivo aqui para disponibilizar para suas TVs.',
                },
              ]}
              tip="O download do seu aplicativo acontece pela internet direta da casa do cliente, com máxima velocidade."
            />
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setQuickUploadOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar Aplicativo (APK Direto)
            </button>
          </>
        }
      />

      <ProtectedAppsRuleBanner />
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
                  {updates.map((u) => (
                    <tr key={u.id}>
                      <td className="nl-mono">{u.device_id}</td>
                      <td>{u.channel}</td>
                      <td><StatusBadge tone={getHealthTone(u.status)}>{u.status}</StatusBadge></td>
                    </tr>
                  ))}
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
          <div className="nl-banner nl-banner-info" role="note">
            <ShieldCheck size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Sincronização automática nas suas TVs (sem URL obrigatória):</strong> ao
              salvar como <strong>Liberado</strong>, o sistema sincroniza automaticamente todas as
              TVs ativas da revenda com este aplicativo, sem precisar preencher nenhuma URL
              obrigatória. Deixa seu aplicativo de TV livre de bloqueio de qualquer operadora com
              infraestrutura dedicada e ativação em 1 clique no painel.
            </div>
          </div>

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
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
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
                    <td className="nl-mono">{j.target_ip || j.id}</td>
                    <td><StatusBadge tone="neutral">{j.clean_mode}</StatusBadge></td>
                    <td>{j.current_step || '—'}</td>
                    <td style={{ minWidth: 130 }}>
                      <div className="nl-progress-track">
                        <div className="nl-progress-fill" style={{ width: `${j.progress_percent}%` }} />
                      </div>
                      <span className="nl-helper">{j.progress_percent}%</span>
                    </td>
                    <td><StatusBadge tone={getHealthTone(j.status)}>{j.status}</StatusBadge></td>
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

  return (
    <>
      <PageHeader
        title="Alertas do Revendedor"
        subtitle="Alertas operacionais e de segurança isolados exclusivamente nos seus aparelhos."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && alerts.length === 0 ? <LoadingBlock /> : null}
      {!loading && alerts.length === 0 ? (
        <EmptyState title="Nenhum alerta ativo" description="Todos os seus aparelhos estão operando sem incidentes reportados." />
      ) : null}
      {alerts.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {alerts.map((a) => (
            <article key={a.id} className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="nl-between">
                <div className="nl-row" style={{ gap: 6 }}>
                  <StatusBadge tone={getHealthTone(a.severity)}>{a.severity}</StatusBadge>
                  <StatusBadge tone={getHealthTone(a.status)}>{a.status}</StatusBadge>
                  <StatusBadge tone="primary">{a.occurrence_count}x</StatusBadge>
                </div>
                <span className="nl-helper">{formatDateTime(a.last_seen_at || a.first_seen_at)}</span>
              </div>
              <h2 style={{ margin: 0, fontSize: 15 }}>{a.title}</h2>
              <p style={{ margin: 0, color: 'var(--nl-text-muted)' }}>{a.message}</p>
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
                {a.status !== 'RESOLVED' ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-success"
                    disabled={busyAlertId === a.id}
                    onClick={() => void updateStatus(a.id, 'RESOLVED')}
                  >
                    <CheckCircle2 size={14} aria-hidden="true" /> Resolver
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
};

export const PartnerSupportPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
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

  return (
    <>
      <PageHeader
        title="Suporte Técnico & Segurança da Conta"
        subtitle="Orientações operacionais da VPN Própria, proteção anti-brick e autenticação em 2 fatores."
      />

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} /> : null}

      <div className="nl-grid-2">
        <section className="nl-card">
          <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Boas Práticas Operacionais</h2>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--nl-text-muted)' }}>
            <li>
              <strong style={{ color: 'var(--nl-text)' }}>VPN Própria sob demanda:</strong> deixa seu aplicativo de TV livre de bloqueio de qualquer operadora com infraestrutura dedicada.
            </li>
            <li>
              <strong style={{ color: 'var(--nl-text)' }}>Segurança integrada:</strong> roteamento dedicado focado no aplicativo de TV configurado, mantendo o restante da TV Box estável e protegido.
            </li>
            <li>
              <strong style={{ color: 'var(--nl-text)' }}>Substituição de App de TV:</strong> sempre utilize o botão <em>Substituir App de TV</em> para invalidar com segurança a política VPN anterior.
            </li>
            <li>
              <strong style={{ color: 'var(--nl-text)' }}>Proteção LGPD:</strong> diagnósticos coletam apenas telemetria técnica sanitizada (nunca conteúdo assistido ou credenciais do cliente).
            </li>
          </ul>
        </section>

        <section className="nl-card">
          <div className="nl-between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Verificação em 2 Etapas (Segurança Extra)</h2>
            <StatusBadge tone={user?.mfa_enabled ? 'success' : 'neutral'}>
              {user?.mfa_enabled ? 'Ativo' : 'Opcional / Desativado'}
            </StatusBadge>
          </div>
          <p className="nl-helper">Conta conectada: <strong>{user?.email}</strong></p>
          {!mfaSetup ? (
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              style={{ marginTop: 12 }}
              disabled={startingMfa}
              onClick={() => void startMfa()}
            >
              <ShieldCheck size={15} aria-hidden="true" />{' '}
              {startingMfa ? 'Gerando chave...' : 'Ativar Verificação em 2 Etapas'}
            </button>
          ) : (
            <form onSubmit={verifyMfa} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              <div className="nl-banner nl-banner-info">
                <div>
                  <div className="nl-mono">Chave secreta: {mfaSetup.secret}</div>
                  <div className="nl-mono" style={{ fontSize: 11, marginTop: 4 }}>
                    {mfaSetup.otpauth_uri || mfaSetup.otpauth_url}
                  </div>
                </div>
              </div>
              <input
                aria-label="Código de 6 dígitos do aplicativo autenticador"
                className="nl-input nl-mono"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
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
      </div>
    </>
  );
};
