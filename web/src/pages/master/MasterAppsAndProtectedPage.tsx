import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Lock,
  Plus,
  RefreshCw,
  ShieldBan,
  ShieldCheck,
  Upload,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { QuickApkUploadModal } from '../../components/QuickApkUploadModal';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  ProtectedAppsRuleBanner,
  StatusBadge,
  getStatusLabelPt,
} from '../../components/ui';
import {
  NEVER_ROUTE_PREFIXES,
  validatePackageForVpn,
} from '../../security/protectedApps';
import type {
  ApplicationItem,
  EndpointProbeTestResponse,
  ProtectedApplicationItem,
} from '../../types/api';
import { copyTextToClipboard, formatBytes, parseJsonSafe } from '../../utils/format';

const MAX_MASTER_DIAGNOSTIC_ENDPOINTS = 5;

const APP_CATEGORY_PT_MAP: Record<string, string> = {
  COMMERCIAL_TV: 'TV Comercial',
  STREAMING: 'Streaming Público',
  BROWSER: 'Navegador',
  SYSTEM: 'Sistema Android',
  STORE: 'Loja / Play Store',
  LAUNCHER: 'Launcher',
  UTILITY: 'Utilitário',
  TEST: 'Homologação',
  PRODUCTION: 'Produção',
  LOW: 'Baixo',
  MEDIUM: 'Médio',
  HIGH: 'Alto',
  VERIFIED: 'Verificado',
  SAFE: 'Seguro',
};

function formatAppTermPt(raw?: string | null): string {
  if (!raw) return 'Sem dados';
  const key = raw.trim().toUpperCase();
  if (APP_CATEGORY_PT_MAP[key]) return APP_CATEGORY_PT_MAP[key];
  return getStatusLabelPt(raw);
}

function parseMasterSmartVpnEndpoints(raw: string): { endpoints: string[]; overflow: number } {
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
    endpoints: all.slice(0, MAX_MASTER_DIAGNOSTIC_ENDPOINTS),
    overflow: Math.max(0, all.length - MAX_MASTER_DIAGNOSTIC_ENDPOINTS),
  };
}

export const MasterProtectedAppsPage: React.FC = () => {
  const [apps, setApps] = useState<ProtectedApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [checkPkg, setCheckPkg] = useState('');

  const [openAdd, setOpenAdd] = useState(false);
  const [pkg, setPkg] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [category, setCategory] = useState('STREAMING');
  const [reason, setReason] = useState('Proteção contra tráfego indevido de streaming/sistema na VPN');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterProtectedApps();
      setApps(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar apps protegidos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const protectedCheckResult = checkPkg.trim()
    ? validatePackageForVpn(checkPkg, apps.map((p) => p.package_name))
    : null;

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanPkg = pkg.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(cleanPkg)) {
      setError('Informe um nome de pacote Android válido (ex.: com.exemplo.app).');
      return;
    }
    if (!displayName.trim() || !reason.trim()) {
      setError('Informe o nome exibido e o motivo técnico para proteger o pacote.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiClient.addMasterProtectedApp({
        package_name: cleanPkg,
        display_name: displayName.trim(),
        category,
        reason: reason.trim(),
      });
      setOpenAdd(false);
      setPkg('');
      setDisplayName('');
      setFeedback('Aplicativo adicionado à lista imutável de exclusão permanente da VPN.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao incluir aplicativo protegido.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Apps Protegidos (Fora da VPN — Imutável)"
        subtitle="Lista de exclusão permanente que impede streaming público e pacotes do sistema de trafegarem pela VPN."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setOpenAdd(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar Pacote Protegido
            </button>
          </>
        }
      />

      <ProtectedAppsRuleBanner compact />

      <section className="nl-card" aria-label="Validador rápido de pacote protegido" style={{ padding: '12px 16px' }}>
        <div className="nl-row" style={{ gap: 10 }}>
          <label htmlFor="prot-pkg-validator" className="nl-label" style={{ whiteSpace: 'nowrap', margin: 0 }}>
            Testar pacote:
          </label>
          <input
            id="prot-pkg-validator"
            className="nl-input nl-input-compact nl-mono"
            style={{ flex: '1 1 240px' }}
            placeholder="Ex.: com.netflix.mediaclient ou com.minhatv.player"
            value={checkPkg}
            onChange={(e) => setCheckPkg(e.target.value)}
          />
          {protectedCheckResult ? (
            <StatusBadge tone={protectedCheckResult.allowed ? 'success' : 'danger'}>
              {protectedCheckResult.allowed ? 'Elegível (fora da lista)' : 'Bloqueado na VPN'}
            </StatusBadge>
          ) : (
            <span className="nl-helper" style={{ whiteSpace: 'nowrap' }}>
              {NEVER_ROUTE_PREFIXES.length} prefixos bloqueados
            </span>
          )}
        </div>
        {protectedCheckResult && !protectedCheckResult.allowed ? (
          <div className="nl-error-text" style={{ marginTop: 8 }} role="status">
            {protectedCheckResult.reason}
          </div>
        ) : null}
      </section>

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && apps.length === 0 ? <LoadingBlock /> : null}

      {!loading && apps.length === 0 ? (
        <EmptyState
          title="Nenhum aplicativo retornado pela API"
          description="Verifique se a migration 003_seed_protected_apps.sql foi executada no banco."
        />
      ) : null}

      {apps.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Aplicativo</th>
                  <th>Pacote Android</th>
                  <th>Categoria</th>
                  <th>Motivo</th>
                  <th>Proteção</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => (
                  <tr key={app.id || app.package_name}>
                    <td style={{ fontWeight: 600 }}>{app.display_name}</td>
                    <td className="nl-mono">{app.package_name}</td>
                    <td><StatusBadge tone="neutral">{formatAppTermPt(app.category)}</StatusBadge></td>
                    <td style={{ color: 'var(--nl-text-muted)' }}>{app.reason}</td>
                    <td>
                      <StatusBadge tone="danger">
                        <Lock size={11} aria-hidden="true" /> {app.immutable ? 'Imutável / Nunca VPN' : 'Bloqueado VPN'}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <Modal
        open={openAdd}
        title="Adicionar Aplicativo à Lista Protegida"
        subtitle="Qualquer tentativa de habilitar VPN para este pacote será rejeitada com HTTP 422 e alerta de segurança."
        onClose={() => setOpenAdd(false)}
      >
        <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="prot-pkg" className="nl-label">Nome do pacote Android</label>
            <input id="prot-pkg" required className="nl-input nl-mono" placeholder="com.exemplo.streaming" value={pkg} onChange={(e) => setPkg(e.target.value)} />
          </div>
          <div className="nl-field">
            <label htmlFor="prot-name" className="nl-label">Nome exibido</label>
            <input id="prot-name" required className="nl-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </div>
          <div className="nl-field">
            <label htmlFor="prot-cat" className="nl-label">Categoria</label>
            <select id="prot-cat" className="nl-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="STREAMING">Streaming Público</option>
              <option value="BROWSER">Navegador</option>
              <option value="SYSTEM">Sistema Android</option>
              <option value="STORE">Loja / Google Play</option>
              <option value="LAUNCHER">Launcher / Controle</option>
            </select>
          </div>
          <div className="nl-field">
            <label htmlFor="prot-reason" className="nl-label">Motivo técnico</label>
            <textarea id="prot-reason" required className="nl-textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setOpenAdd(false)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-danger" disabled={saving}>
              <ShieldBan size={15} aria-hidden="true" /> Proteger Pacote
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
};

export const MasterApplicationsPage: React.FC = () => {
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [protectedApps, setProtectedApps] = useState<ProtectedApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedHashId, setCopiedHashId] = useState<string | null>(null);

  const [quickUploadOpen, setQuickUploadOpen] = useState(false);
  const [uploadTarget, setUploadTarget] = useState<ApplicationItem | null>(null);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [versionCode, setVersionCode] = useState('1');
  const [versionName, setVersionName] = useState('1.0.0');
  const [channel, setChannel] = useState<'TEST' | 'PRODUCTION'>('TEST');
  const [rolloutPercent, setRolloutPercent] = useState('100');
  const [uploading, setUploading] = useState(false);

  const [checkPkg, setCheckPkg] = useState('');

  // Gestão Master v5.0.0: URLs de Verificação da Smart VPN Automática
  const [smartVpnTarget, setSmartVpnTarget] = useState<ApplicationItem | null>(null);
  const [smartVpnEligible, setSmartVpnEligible] = useState(false);
  const [smartVpnEndpointsText, setSmartVpnEndpointsText] = useState('');
  const [smartVpnSaving, setSmartVpnSaving] = useState(false);
  const [smartVpnTesting, setSmartVpnTesting] = useState(false);
  const [smartVpnError, setSmartVpnError] = useState<string | null>(null);
  const [smartVpnProbeResult, setSmartVpnProbeResult] =
    useState<EndpointProbeTestResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [appsRes, prot] = await Promise.all([
        apiClient.getMasterApplications(),
        apiClient.getMasterProtectedApps(),
      ]);
      setApps(appsRes);
      setProtectedApps(prot);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar aplicativos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const checkResult = checkPkg.trim()
    ? validatePackageForVpn(checkPkg, protectedApps.map((p) => p.package_name))
    : null;

  const handleCopySha = async (appId: string, hash: string) => {
    const ok = await copyTextToClipboard(hash);
    if (ok) {
      setCopiedHashId(appId);
      window.setTimeout(() => {
        setCopiedHashId((curr) => (curr === appId ? null : curr));
      }, 2000);
    }
  };

  const openMasterSmartVpnModal = (app: ApplicationItem) => {
    const validation = validatePackageForVpn(
      app.package_name,
      protectedApps.map((p) => p.package_name),
    );
    setSmartVpnTarget(app);
    setSmartVpnEligible(validation.allowed ? Boolean(app.default_vpn_eligible) : false);
    setSmartVpnEndpointsText((app.diagnostic_endpoints ?? []).join('\n'));
    setSmartVpnError(null);
    setSmartVpnProbeResult(null);
  };

  const closeMasterSmartVpnModal = () => {
    setSmartVpnTarget(null);
    setSmartVpnError(null);
    setSmartVpnProbeResult(null);
  };

  const smartVpnValidation = smartVpnTarget
    ? validatePackageForVpn(
        smartVpnTarget.package_name,
        protectedApps.map((p) => p.package_name),
      )
    : null;
  const smartVpnPackageBlocked = Boolean(smartVpnValidation && !smartVpnValidation.allowed);
  const { endpoints: parsedSmartVpnEndpoints, overflow: smartVpnEndpointsOverflow } =
    parseMasterSmartVpnEndpoints(smartVpnEndpointsText);

  const handleTestMasterSmartVpnEndpoint = async () => {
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
      const result = await apiClient.testMasterApplicationEndpoint(targetEndpoint);
      setSmartVpnProbeResult(result);
    } catch (err) {
      setSmartVpnError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao testar a URL do servidor de TV pela VPS.',
      );
    } finally {
      setSmartVpnTesting(false);
    }
  };

  const handleSaveMasterSmartVpn = async (event: React.FormEvent) => {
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
        `Informe no máximo ${MAX_MASTER_DIAGNOSTIC_ENDPOINTS} URLs ou domínios de verificação.`,
      );
      return;
    }
    setSmartVpnSaving(true);
    setSmartVpnError(null);
    try {
      const updated = await apiClient.updateMasterApplication(smartVpnTarget.id, {
        default_vpn_eligible: smartVpnEligible,
        diagnostic_endpoints: parsedSmartVpnEndpoints,
      });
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
      const appName = smartVpnTarget.name;
      closeMasterSmartVpnModal();
      setFeedback(
        updated.synced_policies_count !== undefined
          ? `URLs da Smart VPN salvas para "${appName}". ${updated.synced_policies_count} política(s) sincronizada(s).`
          : `Configuração da Smart VPN salva para "${appName}".`,
      );
      await load();
    } catch (err) {
      setSmartVpnError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar configuração da Smart VPN no Master.',
      );
    } finally {
      setSmartVpnSaving(false);
    }
  };

  const handleUploadApk = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!uploadTarget || !apkFile) return;
    const parsedVersionCode = Math.trunc(Number(versionCode));
    const parsedRollout = Math.trunc(Number(rolloutPercent));
    if (!Number.isFinite(parsedVersionCode) || parsedVersionCode < 1) {
      setError('Informe um Version Code inteiro maior ou igual a 1.');
      return;
    }
    if (!versionName.trim()) {
      setError('Informe o Version Name do APK (ex.: 1.0.0).');
      return;
    }
    if (!Number.isFinite(parsedRollout) || parsedRollout < 1 || parsedRollout > 100) {
      setError('O percentual de rollout deve estar entre 1% e 100%.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const version = await apiClient.uploadMasterApplicationVersion(uploadTarget.id, {
        file: apkFile,
        version_code: parsedVersionCode,
        version_name: versionName.trim(),
        channel,
        rollout_percent: parsedRollout,
      });
      setFeedback(
        `APK enviado e analisado com sucesso! SHA-256: ${version.file_sha256 || 'calculado pelo servidor'}.`,
      );
      setUploadTarget(null);
      setApkFile(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha no upload e inspeção do APK.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Aplicativos & Versões (Inspeção Real de APK)"
        subtitle="Envio direto de APK em 1 clique, validação de SHA-256/ABIs/relatório de risco e barreira imutável de apps protegidos."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setQuickUploadOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar Aplicativo (APK Direto)
            </button>
          </>
        }
      />

      <section className="nl-card" aria-label="Validador rápido de pacote para política VPN" style={{ padding: '12px 16px' }}>
        <div className="nl-row" style={{ gap: 10 }}>
          <label htmlFor="pkg-validator" className="nl-label" style={{ whiteSpace: 'nowrap', margin: 0 }}>
            Validar elegibilidade VPN:
          </label>
          <input
            id="pkg-validator"
            className="nl-input nl-input-compact nl-mono"
            style={{ flex: '1 1 260px' }}
            placeholder="Ex.: com.netflix.mediaclient ou com.minhatv.player"
            value={checkPkg}
            onChange={(e) => setCheckPkg(e.target.value)}
          />
          {checkResult ? (
            <StatusBadge tone={checkResult.allowed ? 'success' : 'danger'}>
              {checkResult.allowed ? 'Elegível (fora da lista protegida)' : 'Bloqueado pela política'}
            </StatusBadge>
          ) : null}
        </div>
        {checkResult ? (
          <div
            className={`nl-banner ${checkResult.allowed ? 'nl-banner-success' : 'nl-banner-danger'}`}
            style={{ marginTop: 10 }}
            role="status"
          >
            {checkResult.allowed
              ? `Pacote "${checkResult.normalizedPackage}" não está na lista protegida — elegível apenas mediante assinatura válida, licença ativa e autorização explícita.`
              : checkResult.reason}
          </div>
        ) : null}
      </section>

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && apps.length === 0 ? <LoadingBlock /> : null}

      {!loading && apps.length === 0 ? (
        <EmptyState
          title="Nenhum aplicativo global registrado"
          description="Aplicativos comerciais cadastrados pelos revendedores ou publicados no catálogo global com versões APK verificadas aparecerão aqui."
        />
      ) : null}

      {apps.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Aplicativo</th>
                  <th>Pacote</th>
                  <th>Categoria / Smart VPN</th>
                  <th>Versões / SHA-256 / ABIs</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => {
                  const latest = app.versions?.[0];
                  const abis = latest?.supported_abis ?? parseJsonSafe<string[]>(latest?.supported_abis_json, []);
                  const risk = latest?.risk_report ?? parseJsonSafe<Record<string, unknown>>(latest?.risk_report_json, {});
                  const rawRisk = String(risk.risk_level || risk.level || risk.status || 'VERIFIED');
                  return (
                    <tr key={app.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{app.name}</div>
                        {app.status ? (
                          <div className="nl-helper">{getStatusLabelPt(app.status)}</div>
                        ) : null}
                      </td>
                      <td className="nl-mono">{app.package_name}</td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 5 }}>
                          <StatusBadge tone="primary">{formatAppTermPt(app.category)}</StatusBadge>
                          <StatusBadge tone={app.default_vpn_eligible ? 'success' : 'neutral'}>
                            {app.default_vpn_eligible ? (
                              <>
                                <Zap size={10} aria-hidden="true" /> Smart VPN Liberada
                              </>
                            ) : (
                              'VPN Off'
                            )}
                          </StatusBadge>
                          {(app.diagnostic_endpoints?.length ?? 0) > 0 ? (
                            <span className="nl-helper nl-mono" style={{ fontSize: 11 }}>
                              {app.diagnostic_endpoints!.length} URL(s) Smart VPN
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {latest ? (
                          <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div>
                              <strong>v{latest.version_name}</strong> ({latest.version_code}) • {formatAppTermPt(latest.channel)} • {formatBytes(latest.size_bytes)}
                            </div>
                            <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                              <span className="nl-helper">SHA-256:</span>
                              {latest.file_sha256 ? (
                                <>
                                  <span
                                    className="nl-truncate-mono"
                                    style={{ maxWidth: 150 }}
                                    title={latest.file_sha256}
                                  >
                                    {latest.file_sha256}
                                  </span>
                                  <button
                                    type="button"
                                    className="nl-btn nl-btn-ghost"
                                    style={{ minHeight: 26, padding: '0 6px', fontSize: 11.5 }}
                                    aria-label={`Copiar SHA-256 de ${app.name}`}
                                    onClick={() => void handleCopySha(app.id, latest.file_sha256!)}
                                  >
                                    {copiedHashId === app.id ? (
                                      <Check size={12} aria-hidden="true" />
                                    ) : (
                                      <Copy size={12} aria-hidden="true" />
                                    )}
                                    <span>{copiedHashId === app.id ? 'Copiado' : 'Copiar'}</span>
                                  </button>
                                </>
                              ) : (
                                <span className="nl-helper">—</span>
                              )}
                            </div>
                            <div className="nl-helper">
                              ABIs: {abis.length ? abis.join(', ') : '—'} • Risco: {formatAppTermPt(rawRisk)}
                            </div>
                          </div>
                        ) : (
                          <span className="nl-helper">Sem APK enviado</span>
                        )}
                      </td>
                      <td>
                        <div className="nl-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            data-testid={`master-app-smart-vpn-btn-${app.id}`}
                            onClick={() => openMasterSmartVpnModal(app)}
                          >
                            <Activity size={14} aria-hidden="true" /> Smart VPN
                          </button>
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

      <section className="nl-card" style={{ padding: '10px 16px' }}>
        <details>
          <summary className="nl-details-summary">
            <ChevronDown size={15} className="nl-details-chevron" aria-hidden="true" />
            <Lock size={14} aria-hidden="true" />
            <span>
              Ver {protectedApps.length} apps protegidos bloqueados permanentemente na VPN
            </span>
          </summary>
          {protectedApps.length === 0 ? (
            <p className="nl-helper" style={{ margin: '8px 0 4px' }}>
              Nenhum pacote protegido retornado pela API.
            </p>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))',
                gap: 6,
                marginTop: 10,
              }}
            >
              {protectedApps.map((p) => (
                <div
                  key={p.id || p.package_name}
                  className="nl-subcard"
                  style={{
                    padding: '6px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>{p.display_name}</span>
                  <span className="nl-truncate-mono nl-helper" title={p.package_name}>
                    {p.package_name}
                  </span>
                </div>
              ))}
            </div>
          )}
        </details>
      </section>

      <QuickApkUploadModal
        open={quickUploadOpen}
        scope="master"
        onClose={() => setQuickUploadOpen(false)}
        onSuccess={(msg) => {
          setFeedback(msg);
          void load();
        }}
      />

      <Modal
        open={Boolean(uploadTarget)}
        title={`Enviar APK — ${uploadTarget?.name ?? ''}`}
        subtitle="O servidor extrai SHA-256, certificado, ABIs e executa análise de risco real."
        onClose={() => {
          setUploadTarget(null);
          setApkFile(null);
        }}
      >
        <form onSubmit={handleUploadApk} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="m-apk-file" className="nl-label">Arquivo .apk</label>
            <input
              id="m-apk-file"
              type="file"
              accept=".apk,application/vnd.android.package-archive"
              required
              className="nl-input"
              onChange={(e) => setApkFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="m-apk-vc" className="nl-label">Version Code</label>
              <input id="m-apk-vc" type="number" min={1} required className="nl-input" value={versionCode} onChange={(e) => setVersionCode(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-apk-vn" className="nl-label">Version Name</label>
              <input id="m-apk-vn" required className="nl-input" value={versionName} onChange={(e) => setVersionName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="m-apk-ch" className="nl-label">Canal</label>
              <select id="m-apk-ch" className="nl-select" value={channel} onChange={(e) => setChannel(e.target.value as 'TEST' | 'PRODUCTION')}>
                <option value="TEST">TEST (Homologação)</option>
                <option value="PRODUCTION">PRODUCTION</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="m-apk-roll" className="nl-label">Rollout (%)</label>
              <input id="m-apk-roll" type="number" min={1} max={100} required className="nl-input" value={rolloutPercent} onChange={(e) => setRolloutPercent(e.target.value)} />
            </div>
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setUploadTarget(null)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={uploading || !apkFile}>
              {uploading ? 'Inspecionando APK...' : 'Enviar e Inspecionar'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(smartVpnTarget)}
        title="URLs de Verificação da Smart VPN Automática (Master)"
        subtitle={
          smartVpnTarget
            ? `${smartVpnTarget.name} (${smartVpnTarget.package_name})`
            : undefined
        }
        onClose={closeMasterSmartVpnModal}
      >
        <form onSubmit={handleSaveMasterSmartVpn} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {smartVpnError ? (
            <div className="nl-banner nl-banner-danger" role="alert">
              <AlertTriangle size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{smartVpnError}</span>
            </div>
          ) : null}

          <label htmlFor="master-smart-vpn-eligible" className="nl-checkbox-row">
            <input
              id="master-smart-vpn-eligible"
              type="checkbox"
              checked={smartVpnEligible}
              disabled={smartVpnPackageBlocked}
              onChange={(e) => {
                setSmartVpnEligible(e.target.checked);
                setSmartVpnError(null);
              }}
            />
            <span>
              <strong>Liberar Smart VPN Própria (Modo Turbo)</strong> para este aplicativo
            </span>
          </label>

          {smartVpnPackageBlocked && smartVpnValidation?.reason ? (
            <div className="nl-banner nl-banner-danger" role="alert">
              {smartVpnValidation.reason}
            </div>
          ) : null}

          <div className="nl-v5-diag-panel" data-testid="master-smart-vpn-urls-card">
            <div className="nl-between">
              <label htmlFor="master-smart-vpn-endpoints" className="nl-label" style={{ margin: 0 }}>
                URLs de Verificação da Smart VPN Automática (até {MAX_MASTER_DIAGNOSTIC_ENDPOINTS})
              </label>
              <span className="nl-helper">
                {parsedSmartVpnEndpoints.length + smartVpnEndpointsOverflow}/
                {MAX_MASTER_DIAGNOSTIC_ENDPOINTS}
              </span>
            </div>
            <textarea
              id="master-smart-vpn-endpoints"
              className="nl-textarea nl-mono"
              rows={4}
              placeholder={'https://painel.seuservidor.com\ncdn.seuservidor.com'}
              value={smartVpnEndpointsText}
              onChange={(e) => {
                setSmartVpnEndpointsText(e.target.value);
                setSmartVpnProbeResult(null);
                setSmartVpnError(null);
              }}
            />
            <div className="nl-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                disabled={smartVpnTesting || parsedSmartVpnEndpoints.length === 0}
                data-testid="master-smart-vpn-test-btn"
                onClick={() => void handleTestMasterSmartVpnEndpoint()}
              >
                <Activity size={14} aria-hidden="true" />
                {smartVpnTesting ? 'Testando pela VPS...' : 'Testar 1-clique agora'}
              </button>
            </div>
            {smartVpnProbeResult ? (
              <div
                className={`nl-banner ${smartVpnProbeResult.reachable ? 'nl-banner-success' : 'nl-banner-danger'}`}
                role={smartVpnProbeResult.reachable ? 'status' : 'alert'}
                data-testid="master-smart-vpn-probe-result"
              >
                {smartVpnProbeResult.reachable ? (
                  <CheckCircle2 size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <AlertTriangle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <div>
                  <strong>
                    {smartVpnProbeResult.reachable ? 'Acessível pela VPS' : 'Inacessível pela VPS'}
                  </strong>{' '}
                  — {smartVpnProbeResult.message} (HTTP {smartVpnProbeResult.http_status_code ?? '—'}{' '}
                  • {smartVpnProbeResult.latency_ms ?? '—'} ms)
                </div>
              </div>
            ) : null}
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={closeMasterSmartVpnModal}>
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
              <ShieldCheck size={15} aria-hidden="true" />
              {smartVpnSaving ? 'Salvando...' : 'Salvar e Sincronizar'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
};
