import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { QrCodeSvg } from '../../components/QrCodeSvg';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import {
  SECURITY_POLICY_VERSION,
  VPN_ALLOWLIST_RULE,
  VPN_MANDATORY_PRECONDITIONS,
} from '../../security/protectedApps';
import type { AlertItem, AuditLogItem, MfaSetupResponse, SecurityEventItem } from '../../types/api';
import { copyTextToClipboard, formatDateTime } from '../../utils/format';

export const MasterAlertsPage: React.FC = () => {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterAlerts(statusFilter || undefined);
      setAlerts(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar alertas.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateStatus = async (id: string, status: AlertItem['status']) => {
    setBusyAlertId(id);
    setError(null);
    try {
      await apiClient.updateMasterAlert(id, status);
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
        title="Central de Alertas (Agrupados por Fingerprint)"
        subtitle="Incidentes de infraestrutura VPN, segurança multi-tenant, falhas de instalação e tentativas de violação de política."
        actions={
          <>
            <select
              aria-label="Filtrar status de alertas"
              className="nl-select nl-card-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Todos os status</option>
              <option value="OPEN">Abertos</option>
              <option value="ACKNOWLEDGED">Cientes</option>
              <option value="RESOLVED">Resolvidos</option>
            </select>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && alerts.length === 0 ? <LoadingBlock /> : null}

      {!loading && alerts.length === 0 ? (
        <EmptyState title="Nenhum alerta encontrado" description="A plataforma está operando sem alertas ativos para este filtro." />
      ) : null}

      {alerts.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {alerts.map((a) => (
            <article key={a.id} className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="nl-between">
                <div className="nl-row" style={{ gap: 8 }}>
                  <StatusBadge tone={getHealthTone(a.severity)}>
                    {getStatusLabelPt(a.severity)}
                  </StatusBadge>
                  <StatusBadge tone={getHealthTone(a.status)}>
                    {getStatusLabelPt(a.status)}
                  </StatusBadge>
                  <span className="nl-helper">
                    {a.category} • {a.occurrence_count}x ocorrências
                  </span>
                </div>
                <span className="nl-helper">Última vez: {formatDateTime(a.last_seen_at || a.first_seen_at)}</span>
              </div>
              <h2 style={{ margin: 0, fontSize: 15 }}>{a.title}</h2>
              <p style={{ margin: 0, color: 'var(--nl-text-muted)' }}>{a.message}</p>
              <div className="nl-between">
                <span className="nl-helper">
                  Fingerprint:{' '}
                  <span className="nl-truncate-mono" title={a.fingerprint || a.id}>
                    {a.fingerprint || a.id}
                  </span>
                </span>
                <div className="nl-row" style={{ gap: 8 }}>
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
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
};

export const MasterSecurityPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [events, setEvents] = useState<SecurityEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mfaSetup, setMfaSetup] = useState<MfaSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [mfaFeedback, setMfaFeedback] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [startingMfa, setStartingMfa] = useState(false);
  const [verifyingMfa, setVerifyingMfa] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterSecurityEvents();
      setEvents(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar eventos de segurança.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startMfaSetup = async () => {
    setStartingMfa(true);
    setError(null);
    setMfaFeedback(null);
    setCopiedSecret(false);
    try {
      const res = await apiClient.setupMfa();
      setMfaSetup(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao iniciar configuração MFA.');
    } finally {
      setStartingMfa(false);
    }
  };

  const handleCopyMfaSecret = async (secret: string) => {
    const ok = await copyTextToClipboard(secret);
    if (ok) {
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 2000);
    }
  };

  const confirmMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const cleanCode = totpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Digite os 6 dígitos numéricos do seu aplicativo autenticador.');
      return;
    }
    setVerifyingMfa(true);
    try {
      await apiClient.verifyMfa(cleanCode);
      setMfaFeedback('MFA TOTP ativado e validado com sucesso na conta Master!');
      setMfaSetup(null);
      setTotpCode('');
      await refreshUser();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Código TOTP inválido.');
    } finally {
      setVerifyingMfa(false);
    }
  };

  const otpauthUri = mfaSetup?.otpauth_uri || mfaSetup?.otpauth_url || '';

  return (
    <>
      <PageHeader
        title="Segurança & Zero-Trust"
        subtitle="Eventos de tentativa cross-tenant, bloqueios de apps protegidos na VPN, lockout e gestão MFA TOTP."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {mfaFeedback ? <div className="nl-banner nl-banner-success" role="status">{mfaFeedback}</div> : null}

      <div className="nl-grid-2">
        <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="nl-between">
            <h2 className="nl-section-title">Política Zero-Trust Smart VPN</h2>
            <StatusBadge tone="success">v{SECURITY_POLICY_VERSION}</StatusBadge>
          </div>
          <p className="nl-helper" style={{ margin: 0 }}>
            Regra ativa: <code className="nl-mono">{VPN_ALLOWLIST_RULE}</code> — lista positiva estrita com{' '}
            {VPN_MANDATORY_PRECONDITIONS.length} pré-condições obrigatórias.
          </p>
          <details className="nl-subcard" style={{ padding: '6px 12px' }}>
            <summary className="nl-details-summary">
              <ChevronDown size={15} className="nl-details-chevron" aria-hidden="true" />
              <span>Ver os {VPN_MANDATORY_PRECONDITIONS.length} guardiões obrigatórios da Smart VPN</span>
            </summary>
            <ol
              style={{
                margin: '8px 0 4px',
                paddingLeft: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {VPN_MANDATORY_PRECONDITIONS.map((item) => (
                <li key={item} className="nl-mono" style={{ fontSize: 12 }}>
                  {item}
                </li>
              ))}
            </ol>
          </details>
        </section>

        <section className="nl-card">
          <div className="nl-between" style={{ marginBottom: 10 }}>
            <h2 className="nl-section-title">Autenticação MFA TOTP (Master)</h2>
            <StatusBadge tone={user?.mfa_enabled ? 'success' : 'warning'}>
              {user?.mfa_enabled ? 'MFA Ativo' : 'MFA Pendente'}
            </StatusBadge>
          </div>
          <p className="nl-helper" style={{ margin: 0 }}>
            Configure o autenticador TOTP (RFC 6238) para blindar o acesso administrativo global.
          </p>
          {!mfaSetup ? (
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              style={{ marginTop: 12 }}
              disabled={startingMfa}
              onClick={() => void startMfaSetup()}
            >
              <KeyRound size={15} aria-hidden="true" />{' '}
              {startingMfa
                ? 'Gerando segredo...'
                : user?.mfa_enabled
                  ? 'Rotacionar Segredo TOTP'
                  : 'Configurar MFA TOTP'}
            </button>
          ) : (
            <form onSubmit={confirmMfa} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              <div className="nl-subcard" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
                <QrCodeSvg
                  value={otpauthUri}
                  size={156}
                  label="QR Code para configurar autenticador MFA TOTP Master"
                  testId="master-mfa-qr-svg"
                />
                <div style={{ flex: '1 1 200px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                    Escaneie no Google Authenticator, Authy ou 1Password
                  </div>
                  <div className="nl-helper">
                    Se preferir cadastro manual, copie a chave Base32 abaixo:
                  </div>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <code className="nl-mono" style={{ fontWeight: 600 }}>{mfaSetup.secret}</code>
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      onClick={() => void handleCopyMfaSecret(mfaSetup.secret)}
                    >
                      {copiedSecret ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                      {copiedSecret ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                  {otpauthUri ? (
                    <details>
                      <summary className="nl-details-summary" style={{ minHeight: 28, fontSize: 12 }}>
                        <ChevronDown size={13} className="nl-details-chevron" aria-hidden="true" />
                        <span>Ver URI otpauth técnica</span>
                      </summary>
                      <div className="nl-mono nl-helper" style={{ fontSize: 11, marginTop: 4 }}>
                        {otpauthUri}
                      </div>
                    </details>
                  ) : null}
                </div>
              </div>
              <div className="nl-field">
                <label htmlFor="mfa-verify-code" className="nl-label">Código de 6 dígitos do autenticador</label>
                <input
                  id="mfa-verify-code"
                  className="nl-input nl-mono"
                  inputMode="numeric"
                  maxLength={6}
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
                  <ShieldCheck size={15} aria-hidden="true" />{' '}
                  {verifyingMfa ? 'Validando...' : 'Confirmar e Ativar MFA'}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {loading && events.length === 0 ? <LoadingBlock /> : null}
      {!loading && events.length === 0 ? (
        <EmptyState title="Nenhum evento de segurança registrado" description="Tentativas cross-tenant, violações de apps protegidos e falhas repetidas de login aparecem aqui." />
      ) : null}

      {events.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Data/Hora</th>
                  <th>Severidade</th>
                  <th>Tipo de Evento</th>
                  <th>Tenant / IP</th>
                  <th>Detalhes</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => {
                  const rawDetails = ev.details_json ?? ev.details;
                  const formattedDetails =
                    typeof rawDetails === 'string'
                      ? rawDetails
                      : JSON.stringify(rawDetails || {});
                  return (
                    <tr key={ev.id}>
                      <td>{formatDateTime(ev.created_at)}</td>
                      <td>
                        <StatusBadge tone={getHealthTone(ev.severity)}>
                          {getStatusLabelPt(ev.severity)}
                        </StatusBadge>
                      </td>
                      <td className="nl-mono">{ev.event_type}</td>
                      <td>
                        <div>
                          <span className="nl-truncate-mono" title={ev.tenant_id || 'global'}>
                            {ev.tenant_id || 'global'}
                          </span>
                        </div>
                        <div className="nl-helper">{ev.ip_address || '—'}</div>
                      </td>
                      <td>
                        <span
                          className="nl-truncate-mono"
                          style={{ maxWidth: 260 }}
                          title={formattedDetails}
                        >
                          {formattedDetails}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const MasterAuditPage: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterAuditLogs();
      setLogs(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar trilha de auditoria.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((log) => {
      const hay = `${log.action} ${log.actor_user_id} ${log.actor_role} ${log.entity_type} ${log.entity_id || ''} ${log.target_tenant_id || ''} ${log.justification || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [logs, search]);

  return (
    <>
      <PageHeader
        title="Trilha de Auditoria Imutável"
        subtitle="Todas as ações administrativas Master ficam registradas com ator, alvo, justificativa e estado antes/depois."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      <section className="nl-card" aria-label="Busca rápida na auditoria" style={{ padding: '12px 16px' }}>
        <div className="nl-row" style={{ gap: 10 }}>
          <Search size={15} color="var(--nl-text-muted)" aria-hidden="true" />
          <label htmlFor="m-audit-search" className="sr-only">
            Buscar por ação, ator, entidade ou justificativa
          </label>
          <input
            id="m-audit-search"
            className="nl-input nl-input-compact"
            style={{ flex: '1 1 260px' }}
            placeholder="Filtrar por ação, ator, tenant, entidade ou justificativa..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.trim() ? (
            <span className="nl-helper" style={{ whiteSpace: 'nowrap' }}>
              {filteredLogs.length} de {logs.length} registro(s)
            </span>
          ) : null}
        </div>
      </section>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && logs.length === 0 ? <LoadingBlock /> : null}
      {!loading && filteredLogs.length === 0 ? (
        <EmptyState
          title="Nenhum registro de auditoria"
          description={
            logs.length === 0
              ? 'Ações administrativas de Super Admin aparecerão aqui automaticamente.'
              : 'Nenhum registro corresponde ao filtro informado.'
          }
        />
      ) : null}
      {filteredLogs.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Data/Hora</th>
                  <th>Ator</th>
                  <th>Ação</th>
                  <th>Entidade / Tenant Alvo</th>
                  <th>Justificativa</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td>{formatDateTime(log.created_at)}</td>
                    <td>
                      <div>
                        <span className="nl-truncate-mono" title={log.actor_user_id}>
                          {log.actor_user_id}
                        </span>
                      </div>
                      <div className="nl-helper">{log.actor_role} • {log.ip_address || '—'}</div>
                    </td>
                    <td><StatusBadge tone="primary">{log.action}</StatusBadge></td>
                    <td>
                      <div className="nl-row" style={{ gap: 4 }}>
                        <span>{log.entity_type}</span>
                        {log.entity_id ? (
                          <span className="nl-truncate-mono nl-helper" title={log.entity_id}>
                            ({log.entity_id})
                          </span>
                        ) : null}
                      </div>
                      <div>
                        <span className="nl-truncate-mono nl-helper" title={log.target_tenant_id || 'global'}>
                          {log.target_tenant_id || 'global'}
                        </span>
                      </div>
                    </td>
                    <td>{log.justification || '—'}</td>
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

export const MasterSettingsPage: React.FC = () => {
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const res = await apiClient.health();
      const elapsed = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
      );
      setHealth(res);
      setLatencyMs(elapsed);
    } catch (err) {
      setHealth(null);
      setLatencyMs(null);
      setError(err instanceof ApiClientError ? err.message : 'Backend indisponível.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rawStatus = typeof health?.status === 'string' ? health.status : '';
  const isHealthy = Boolean(
    health && (!rawStatus || /^(ok|healthy|online|up)$/i.test(rawStatus.trim())),
  );
  const healthVersion =
    typeof health?.version === 'string'
      ? health.version
      : typeof health?.app_version === 'string'
        ? health.app_version
        : '—';
  const reportedLatency =
    typeof health?.latency_ms === 'number' ? health.latency_ms : latencyMs;

  return (
    <>
      <PageHeader
        title="Configurações da Plataforma"
        subtitle="Diagnóstico de integração com a API, política de segurança ativa e parâmetros de ambiente."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Verificar Saúde
          </button>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !health ? <LoadingBlock /> : null}

      <div className="nl-grid-2">
        <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-between">
            <h2 className="nl-section-title">Saúde da Plataforma</h2>
            <StatusBadge tone={error ? 'danger' : isHealthy ? 'success' : 'warning'}>
              {error ? 'Indisponível' : isHealthy ? 'Online' : getStatusLabelPt(rawStatus || 'PENDING')}
            </StatusBadge>
          </div>

          <div className="nl-grid-3">
            <div className="nl-subcard">
              <div className="nl-helper">Status</div>
              <div style={{ fontWeight: 700, marginTop: 4 }}>
                {error ? 'Offline' : isHealthy ? 'Operacional' : getStatusLabelPt(rawStatus)}
              </div>
            </div>
            <div className="nl-subcard">
              <div className="nl-helper">Latência</div>
              <div className="nl-tabular" style={{ fontWeight: 700, marginTop: 4 }}>
                {reportedLatency !== null ? `${reportedLatency} ms` : '—'}
              </div>
            </div>
            <div className="nl-subcard">
              <div className="nl-helper">Versão</div>
              <div className="nl-mono" style={{ fontWeight: 700, marginTop: 4 }}>
                {healthVersion}
              </div>
            </div>
          </div>

          <details className="nl-subcard" style={{ padding: '6px 12px' }}>
            <summary className="nl-details-summary">
              <ChevronDown size={15} className="nl-details-chevron" aria-hidden="true" />
              <span>Ver detalhes técnicos JSON</span>
            </summary>
            <pre
              className="nl-mono"
              style={{
                margin: '8px 0 4px',
                padding: 12,
                background: '#0b0b0f',
                borderRadius: 8,
                border: '1px solid var(--nl-border)',
                overflowX: 'auto',
              }}
            >
              {JSON.stringify(health ?? { status: 'aguardando' }, null, 2)}
            </pre>
          </details>
        </section>

        <section className="nl-card">
          <h2 className="nl-section-title" style={{ marginBottom: 12 }}>Parâmetros do Painel Web</h2>
          <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <dt className="nl-helper">Endpoint Base da API</dt>
              <dd className="nl-mono" style={{ margin: 0 }}>
                {apiClient.getBaseUrl() || 'Proxy local (/api -> http://localhost:3333)'}
              </dd>
            </div>
            <div>
              <dt className="nl-helper">Política Smart VPN</dt>
              <dd className="nl-mono" style={{ margin: 0 }}>
                {VPN_ALLOWLIST_RULE} (v{SECURITY_POLICY_VERSION})
              </dd>
            </div>
            <div>
              <dt className="nl-helper">Política de Dados</dt>
              <dd style={{ margin: 0 }}>
                Zero dados falsos hardcoded — 100% alimentado pelos endpoints oficiais da API v1.
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  );
};
