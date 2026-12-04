import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  StatusBadge,
  getHealthTone,
} from '../../components/ui';
import {
  SECURITY_POLICY_VERSION,
  VPN_ALLOWLIST_RULE,
  VPN_MANDATORY_PRECONDITIONS,
} from '../../security/protectedApps';
import type { AlertItem, AuditLogItem, MfaSetupResponse, SecurityEventItem } from '../../types/api';
import { formatDateTime } from '../../utils/format';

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
              className="nl-select"
              style={{ width: 170 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Todos os status</option>
              <option value="OPEN">Abertos</option>
              <option value="ACKNOWLEDGED">Reconhecidos</option>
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
                  <StatusBadge tone={getHealthTone(a.severity)}>{a.severity}</StatusBadge>
                  <StatusBadge tone={getHealthTone(a.status)}>{a.status}</StatusBadge>
                  <StatusBadge tone="neutral">{a.category}</StatusBadge>
                  <StatusBadge tone="primary">{a.occurrence_count}x ocorrências</StatusBadge>
                </div>
                <span className="nl-helper">Última vez: {formatDateTime(a.last_seen_at || a.first_seen_at)}</span>
              </div>
              <h2 style={{ margin: 0, fontSize: 15 }}>{a.title}</h2>
              <p style={{ margin: 0, color: 'var(--nl-text-muted)' }}>{a.message}</p>
              <div className="nl-between">
                <span className="nl-mono nl-helper">Fingerprint: {a.fingerprint || a.id}</span>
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
    try {
      const res = await apiClient.setupMfa();
      setMfaSetup(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao iniciar configuração MFA.');
    } finally {
      setStartingMfa(false);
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
        <section className="nl-card">
          <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Os 8 Guardiões Obrigatórios da Smart VPN</h2>
          <p className="nl-helper" style={{ marginBottom: 12 }}>
            Política v{SECURITY_POLICY_VERSION} • Regra: <code>{VPN_ALLOWLIST_RULE}</code>
          </p>
          <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {VPN_MANDATORY_PRECONDITIONS.map((item) => (
              <li key={item} className="nl-mono" style={{ fontSize: 12 }}>
                {item}
              </li>
            ))}
          </ol>
        </section>

        <section className="nl-card">
          <div className="nl-between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Autenticação MFA TOTP (Master)</h2>
            <StatusBadge tone={user?.mfa_enabled ? 'success' : 'warning'}>
              {user?.mfa_enabled ? 'MFA Ativo' : 'MFA Pendente'}
            </StatusBadge>
          </div>
          <p className="nl-helper">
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
            <form onSubmit={confirmMfa} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              <div className="nl-banner nl-banner-info">
                <div>
                  <div><strong>Segredo Base32:</strong> <code className="nl-mono">{mfaSetup.secret}</code></div>
                  <div className="nl-mono" style={{ fontSize: 11, marginTop: 4 }}>
                    {mfaSetup.otpauth_uri || mfaSetup.otpauth_url}
                  </div>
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
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td>{formatDateTime(ev.created_at)}</td>
                    <td><StatusBadge tone={getHealthTone(ev.severity)}>{ev.severity}</StatusBadge></td>
                    <td className="nl-mono">{ev.event_type}</td>
                    <td>
                      <div className="nl-mono">{ev.tenant_id || 'global'}</div>
                      <div className="nl-helper">{ev.ip_address || '—'}</div>
                    </td>
                    <td className="nl-mono" style={{ fontSize: 11.5 }}>
                      {(() => {
                        const rawDetails = ev.details_json ?? ev.details;
                        return typeof rawDetails === 'string'
                          ? rawDetails
                          : JSON.stringify(rawDetails || {});
                      })()}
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

export const MasterAuditPage: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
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
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && logs.length === 0 ? <LoadingBlock /> : null}
      {!loading && logs.length === 0 ? (
        <EmptyState title="Nenhum registro de auditoria" description="Ações administrativas de Super Admin aparecerão aqui automaticamente." />
      ) : null}
      {logs.length > 0 ? (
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
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td>{formatDateTime(log.created_at)}</td>
                    <td>
                      <div className="nl-mono">{log.actor_user_id}</div>
                      <div className="nl-helper">{log.actor_role} • {log.ip_address || '—'}</div>
                    </td>
                    <td><StatusBadge tone="primary">{log.action}</StatusBadge></td>
                    <td>
                      <div>{log.entity_type} ({log.entity_id || '—'})</div>
                      <div className="nl-helper nl-mono">{log.target_tenant_id || 'global'}</div>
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.health();
      setHealth(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Backend indisponível.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
        <section className="nl-card">
          <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Saúde do Backend (`/api/v1/health`)</h2>
          <pre
            className="nl-mono"
            style={{
              margin: 0,
              padding: 14,
              background: '#0b0b0f',
              borderRadius: 8,
              border: '1px solid var(--nl-border)',
              overflowX: 'auto',
            }}
          >
            {JSON.stringify(health ?? { status: 'aguardando' }, null, 2)}
          </pre>
        </section>

        <section className="nl-card">
          <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>Parâmetros do Painel Web</h2>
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
                Zero dados falsos hardcoded — 100% alimentado pelos endpoints oficiais `/api/v1/*`.
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  );
};
