import React, { useCallback, useEffect, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { PauseCircle, PlayCircle, Plus, RefreshCw, ShieldCheck, ShieldPlus } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import { validatePackageForVpn } from '../../security/protectedApps';
import type { ApplicationItem, CustomerItem, DeviceItem, LicenseItem } from '../../types/api';
import { formatDateTime, generateIdempotencyKey, parseFiniteNumber } from '../../utils/format';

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

export const PartnerLicensesPage: React.FC = () => {
  const [licenses, setLicenses] = useState<LicenseItem[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Criar licença
  const [createOpen, setCreateOpen] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [planType, setPlanType] = useState<'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'TRIAL'>('MONTHLY');
  const [graceHours, setGraceHours] = useState('72');
  const [saving, setSaving] = useState(false);
  const [busyLicenseId, setBusyLicenseId] = useState<string | null>(null);

  // Entitlements
  const [entitlementLicense, setEntitlementLicense] = useState<LicenseItem | null>(null);
  const [entAppId, setEntAppId] = useState('');
  const [entPackageName, setEntPackageName] = useState('');
  const [entIsPrimary, setEntIsPrimary] = useState(false);
  const [entVpnAuthorized, setEntVpnAuthorized] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lics, devs, custs, appList] = await Promise.all([
        apiClient.getPartnerLicenses(),
        apiClient.getPartnerDevices().catch(() => []),
        apiClient.getPartnerCustomers().catch(() => []),
        apiClient.getPartnerApplications().catch(() => []),
      ]);
      setLicenses(lics);
      setDevices(devs);
      setCustomers(custs);
      setApps(appList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar licenças.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const vpnCheck = entVpnAuthorized && entPackageName.trim()
    ? validatePackageForVpn(entPackageName)
    : null;

  const handleCreateLicense = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!deviceId) {
      setError('Selecione um aparelho obrigatório para vincular à nova licença.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiClient.createPartnerLicense({
        device_id: deviceId,
        customer_id: customerId || undefined,
        plan_type: planType,
        offline_grace_hours: parseFiniteNumber(graceHours, 72, { min: 1, integer: true }),
        idempotency_key: generateIdempotencyKey('license'),
      });
      setCreateOpen(false);
      setDeviceId('');
      setCustomerId('');
      setFeedback('Licença emitida com sucesso.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao criar licença.');
    } finally {
      setSaving(false);
    }
  };

  const handleSuspend = async (license: LicenseItem) => {
    setBusyLicenseId(license.id);
    setError(null);
    try {
      await apiClient.suspendPartnerLicense(license.id, 'Suspensão solicitada pelo revendedor');
      setFeedback('Licença suspensa (nenhum dado pessoal do Android é apagado).');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao suspender licença.');
    } finally {
      setBusyLicenseId(null);
    }
  };

  const handleReactivate = async (license: LicenseItem) => {
    setBusyLicenseId(license.id);
    setError(null);
    try {
      await apiClient.reactivatePartnerLicense(license.id);
      setFeedback('Licença reativada com sucesso.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao reativar licença.');
    } finally {
      setBusyLicenseId(null);
    }
  };

  const handleAddEntitlement = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!entitlementLicense) return;

    if (!entAppId) {
      setError('Selecione um App de TV da lista antes de salvar.');
      return;
    }

    if (entVpnAuthorized) {
      const check = validatePackageForVpn(entPackageName);
      if (!check.allowed) {
        setError(check.reason || 'App protegido não pode receber autorização de VPN.');
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      await apiClient.addPartnerLicenseEntitlement(entitlementLicense.id, {
        application_id: entAppId,
        package_name: entPackageName.trim() || undefined,
        is_primary_tv: entIsPrimary,
        vpn_authorized: entVpnAuthorized,
        idempotency_key: generateIdempotencyKey('entitlement'),
      });
      setEntitlementLicense(null);
      setEntAppId('');
      setEntPackageName('');
      setEntVpnAuthorized(false);
      setFeedback('App de TV liberado nesta licença com sucesso.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao liberar App de TV.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Licenças Ativas & Apps Liberados"
        subtitle="1 licença base por aparelho + 1 App de TV principal. Você também pode liberar apps extras quando precisar."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Nova Licença
            </button>
          </>
        }
      />

      <div className="nl-inline-note" role="note">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          <strong>Regra de licenças:</strong> Apps comuns (YouTube, Netflix e navegadores) não consomem licença e nunca entram na VPN.{' '}
          <SafeLink to="/partner/support" style={{ color: '#93c5fd', fontWeight: 600 }}>
            Ver regras em Ajuda
          </SafeLink>
        </span>
      </div>

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && licenses.length === 0 ? <LoadingBlock /> : null}

      {!loading && licenses.length === 0 ? (
        <EmptyState
          title="Nenhuma licença cadastrada"
          description="Crie uma licença vinculada a um cliente ou aparelho. Lembre-se: YouTube, Netflix e apps comuns não consomem licença!"
          action={
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Emitir Primeira Licença
            </button>
          }
        />
      ) : null}

      {licenses.length > 0 ? (
        <div className="nl-card" style={{ padding: 0 }}>
          <div className="nl-table-wrap">
            <table className="nl-table">
              <thead>
                <tr>
                  <th>Licença / Aparelho</th>
                  <th>Plano</th>
                  <th>Status</th>
                  <th>Tolerância Offline</th>
                  <th>Validade</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {licenses.map((lic) => {
                  const matchedDev = devices.find((d) => d.id === lic.device_id);
                  const matchedCust = customers.find((c) => c.id === lic.customer_id);
                  const deviceDisplay = lic.device_alias || matchedDev?.alias || matchedDev?.model;
                  const customerLabel =
                    lic.customer_name || matchedCust?.name || 'Sem cliente vinculado';
                  return (
                    <tr key={lic.id}>
                      <td>
                        {deviceDisplay ? (
                          <div style={{ fontWeight: 600 }}>{deviceDisplay}</div>
                        ) : lic.device_id ? (
                          <span className="nl-truncate-mono" title={lic.device_id}>
                            {lic.device_id}
                          </span>
                        ) : (
                          <div style={{ fontWeight: 600 }}>Não vinculada</div>
                        )}
                        <div className="nl-helper">{customerLabel}</div>
                      </td>
                      <td>
                        <StatusBadge tone="primary">{getStatusLabelPt(lic.plan_type)}</StatusBadge>
                      </td>
                      <td>
                        <StatusBadge tone={getHealthTone(lic.status)}>
                          {getStatusLabelPt(lic.status)}
                        </StatusBadge>
                      </td>
                      <td>{lic.offline_grace_hours}h</td>
                      <td>{lic.expires_at ? formatDateTime(lic.expires_at) : 'Vitalícia'}</td>
                      <td>
                        <div className="nl-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => {
                              setEntitlementLicense(lic);
                              setEntAppId('');
                              setEntPackageName('');
                              setEntIsPrimary(false);
                              setEntVpnAuthorized(false);
                              setError(null);
                            }}
                          >
                            <ShieldPlus size={14} aria-hidden="true" /> Apps do Aparelho
                            <span className="sr-only"> (Entitlements)</span>
                          </button>
                          {lic.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-warning"
                              disabled={busyLicenseId === lic.id}
                              onClick={() => void handleSuspend(lic)}
                            >
                              <PauseCircle size={14} aria-hidden="true" /> Suspender
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-success"
                              disabled={busyLicenseId === lic.id}
                              onClick={() => void handleReactivate(lic)}
                            >
                              <PlayCircle size={14} aria-hidden="true" /> Reativar
                            </button>
                          )}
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
        open={createOpen}
        title="Emitir Nova Licença"
        subtitle="Ativa a licença no aparelho escolhido. Suspensões futuras nunca apagam dados pessoais da TV Box."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateLicense} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="lic-dev" className="nl-label">Aparelho (obrigatório)</label>
              <select
                id="lic-dev"
                required
                className="nl-select"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                aria-invalid={!deviceId}
              >
                <option value="">Selecione um aparelho conectado...</option>
                {devices.map((d) => {
                  const readableLabel = d.alias
                    ? d.model && d.model !== d.alias
                      ? `${d.alias} — ${d.model}`
                      : d.alias
                    : d.model || 'Aparelho sem nome';
                  return (
                    <option key={d.id} value={d.id}>
                      {readableLabel}
                    </option>
                  );
                })}
              </select>
              {devices.length === 0 ? (
                <span className="nl-error-text">
                  Nenhum aparelho encontrado. Conecte uma TV Box antes de emitir a licença.
                </span>
              ) : null}
            </div>
            <div className="nl-field">
              <label htmlFor="lic-cust" className="nl-label">Cliente (opcional)</label>
              <select id="lic-cust" className="nl-select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Usar cliente do aparelho...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="lic-plan" className="nl-label">Plano</label>
              <select id="lic-plan" className="nl-select" value={planType} onChange={(e) => setPlanType(e.target.value as LicenseItem['plan_type'])}>
                <option value="MONTHLY">Mensal</option>
                <option value="ANNUAL">Anual</option>
                <option value="LIFETIME">Vitalícia</option>
                <option value="TRIAL">Avaliação</option>
              </select>
            </div>
            <div className="nl-field">
              <label htmlFor="lic-grace" className="nl-label">Período Offline (horas)</label>
              <input id="lic-grace" type="number" min={1} max={720} required className="nl-input" value={graceHours} onChange={(e) => setGraceHours(e.target.value)} />
            </div>
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setCreateOpen(false)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving || !deviceId}>
              {saving ? 'Emitindo...' : 'Emitir Licença'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(entitlementLicense)}
        title="Liberar App de TV nesta Licença"
        subtitle="A VPN seletiva só pode ser autorizada para Apps de TV cadastrados fora da lista protegida."
        onClose={() => setEntitlementLicense(null)}
      >
        <form onSubmit={handleAddEntitlement} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-field">
            <label htmlFor="ent-app" className="nl-label">Aplicativo cadastrado (obrigatório)</label>
            <select
              id="ent-app"
              required
              className="nl-select"
              value={entAppId}
              onChange={(e) => {
                setEntAppId(e.target.value);
                const found = apps.find((a) => a.id === e.target.value);
                if (found) setEntPackageName(found.package_name);
              }}
              aria-invalid={!entAppId}
            >
              <option value="">Selecione um App de TV da lista...</option>
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            {apps.length === 0 ? (
              <span className="nl-helper">
                Envie primeiro seu App de TV no menu Meu App de TV (APK).
              </span>
            ) : null}
          </div>

          <details
            style={{
              padding: '8px 10px',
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
              Avançado (identificador técnico do App de TV)
            </summary>
            <div className="nl-field" style={{ marginTop: 10 }}>
              <label htmlFor="ent-pkg" className="nl-label">Identificador técnico do App de TV</label>
              <input
                id="ent-pkg"
                required
                className="nl-input nl-mono"
                placeholder="Ex.: com.minhatv.player"
                value={entPackageName}
                onChange={(e) => setEntPackageName(e.target.value)}
                aria-invalid={Boolean(vpnCheck && !vpnCheck.allowed)}
              />
            </div>
          </details>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={entIsPrimary} onChange={(e) => setEntIsPrimary(e.target.checked)} />
            App de TV principal da licença
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={entVpnAuthorized} onChange={(e) => setEntVpnAuthorized(e.target.checked)} />
            Autorizar Smart VPN seletiva sob demanda (desligado por padrão)
          </label>

          {vpnCheck && !vpnCheck.allowed ? (
            <div className="nl-banner nl-banner-danger" role="alert">
              {vpnCheck.reason}
            </div>
          ) : null}

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setEntitlementLicense(null)}>Cancelar</button>
            <button
              type="submit"
              className="nl-btn nl-btn-primary"
              disabled={saving || !entAppId || Boolean(vpnCheck && !vpnCheck.allowed)}
            >
              {saving ? 'Salvando...' : (
                <>
                  Salvar Liberação<span className="sr-only"> (Salvar Entitlement)</span>
                </>
              )}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
};
