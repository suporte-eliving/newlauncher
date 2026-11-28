import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Power, RefreshCw, Server } from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  getHealthTone,
} from '../../components/ui';
import type { VpnServerItem } from '../../types/api';
import { formatDateTime } from '../../utils/format';

export const MasterVpnServersPage: React.FC = () => {
  const [servers, setServers] = useState<VpnServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('Contabo / Vultr BR');
  const [region, setRegion] = useState('BR-SP');
  const [city, setCity] = useState('São Paulo');
  const [endpointHost, setEndpointHost] = useState('');
  const [wgPort, setWgPort] = useState('51820');
  const [publicKey, setPublicKey] = useState('');
  const [subnetCidr, setSubnetCidr] = useState('10.90.1.0/24');
  const [capacityDevices, setCapacityDevices] = useState('150');
  const [capacityMbps, setCapacityMbps] = useState('500');
  const [monthlyLimitGb, setMonthlyLimitGb] = useState('4000');
  const [opLimitPercent, setOpLimitPercent] = useState('80');
  const [priority, setPriority] = useState('10');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMasterVpnServers();
      setServers(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao listar servidores VPN.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiClient.createMasterVpnServer({
        name: name.trim(),
        provider: provider.trim(),
        region: region.trim(),
        city: city.trim(),
        endpoint_host: endpointHost.trim(),
        wg_port: Number(wgPort) || 51820,
        public_key: publicKey.trim(),
        subnet_cidr: subnetCidr.trim(),
        nominal_capacity_devices: Number(capacityDevices) || 100,
        measured_capacity_mbps: Number(capacityMbps) || 500,
        monthly_traffic_limit_gb: Number(monthlyLimitGb) || 4000,
        operational_limit_percent: Number(opLimitPercent) || 80,
        priority: Number(priority) || 10,
        enabled: true,
      });
      setModalOpen(false);
      setName('');
      setEndpointHost('');
      setPublicKey('');
      setFeedback('Servidor VPS WireGuard cadastrado com balanceamento e failover automático.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar servidor VPS.');
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (srv: VpnServerItem) => {
    setError(null);
    try {
      await apiClient.updateMasterVpnServer(srv.id, { enabled: !srv.enabled });
      setFeedback(`Servidor "${srv.name}" ${!srv.enabled ? 'ativado' : 'colocado em drenagem/desativado'}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao atualizar servidor VPN.');
    }
  };

  const setHealth = async (srv: VpnServerItem, health_status: VpnServerItem['health_status']) => {
    setError(null);
    try {
      await apiClient.updateMasterVpnServer(srv.id, { health_status });
      setFeedback(`Saúde de "${srv.name}" atualizada para ${health_status}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao alterar saúde do servidor.');
    }
  };

  return (
    <>
      <PageHeader
        title="Servidores VPN (Múltiplas VPS Brasil — São Paulo)"
        subtitle="Balanceamento por carga/latência, limite operacional anti-sobrecarga e failover automático."
        actions={
          <>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} aria-hidden="true" /> Atualizar
            </button>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setModalOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Adicionar VPS BR
            </button>
          </>
        }
      />

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && servers.length === 0 ? <LoadingBlock /> : null}

      {!loading && servers.length === 0 ? (
        <EmptyState
          title="Nenhuma VPS WireGuard cadastrada"
          description="Cadastre servidores VPS em São Paulo/Brasil para habilitar o túnel seletivo sob demanda com failover automático."
          action={
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setModalOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Cadastrar Primeira VPS
            </button>
          }
        />
      ) : null}

      {servers.length > 0 ? (
        <div className="nl-grid-2">
          {servers.map((srv) => {
            const loadPct =
              srv.nominal_capacity_devices > 0
                ? Math.min(100, Math.round((srv.active_devices_count / srv.nominal_capacity_devices) * 100))
                : 0;
            const trafficPct =
              srv.monthly_traffic_limit_gb > 0
                ? Math.min(100, Math.round((srv.monthly_traffic_used_gb / srv.monthly_traffic_limit_gb) * 100))
                : 0;

            return (
              <article key={srv.id} className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="nl-between">
                  <div className="nl-row" style={{ gap: 10 }}>
                    <Server size={20} color="var(--nl-info)" aria-hidden="true" />
                    <div>
                      <h2 style={{ margin: 0, fontSize: 16 }}>{srv.name}</h2>
                      <div className="nl-helper">
                        {srv.city} ({srv.region}) • {srv.provider} • Prioridade #{srv.priority}
                      </div>
                    </div>
                  </div>
                  <div className="nl-row" style={{ gap: 6 }}>
                    <StatusBadge tone={getHealthTone(srv.health_status)}>{srv.health_status}</StatusBadge>
                    <StatusBadge tone={srv.enabled ? 'success' : 'neutral'}>
                      {srv.enabled ? 'Habilitada' : 'Desativada'}
                    </StatusBadge>
                  </div>
                </div>

                <div className="nl-mono" style={{ color: 'var(--nl-text-muted)' }}>
                  Endpoint: {srv.endpoint_host}:{srv.wg_port} • Sub-rede: {srv.subnet_cidr || '—'} • Latência:{' '}
                  {srv.latency_ms ?? '—'} ms
                </div>

                <div>
                  <div className="nl-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                    <span>Aparelhos ativos (limite operacional {srv.operational_limit_percent}%)</span>
                    <strong>
                      {srv.active_devices_count} / {srv.nominal_capacity_devices} ({loadPct}%)
                    </strong>
                  </div>
                  <div className="nl-progress-track">
                    <div
                      className="nl-progress-fill"
                      style={{
                        width: `${loadPct}%`,
                        background:
                          loadPct >= srv.operational_limit_percent
                            ? 'var(--nl-danger)'
                            : loadPct >= 65
                              ? 'var(--nl-warning)'
                              : 'var(--nl-success)',
                      }}
                    />
                  </div>
                </div>

                <div>
                  <div className="nl-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                    <span>Banda atual: {srv.current_bandwidth_mbps} / {srv.measured_capacity_mbps} Mbps</span>
                    <span>Tráfego mensal: {srv.monthly_traffic_used_gb} / {srv.monthly_traffic_limit_gb} GB ({trafficPct}%)</span>
                  </div>
                  <div className="nl-progress-track">
                    <div className="nl-progress-fill" style={{ width: `${trafficPct}%` }} />
                  </div>
                </div>

                <div className="nl-between" style={{ marginTop: 4 }}>
                  <span className="nl-helper">Último heartbeat: {formatDateTime(srv.last_check_at)}</span>
                  <div className="nl-row" style={{ gap: 6 }}>
                    {srv.health_status !== 'OVERLOADED' ? (
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-warning"
                        onClick={() => void setHealth(srv, 'OVERLOADED')}
                      >
                        Simular Failover (Overloaded)
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-success"
                        onClick={() => void setHealth(srv, 'HEALTHY')}
                      >
                        Restaurar Healthy
                      </button>
                    )}
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      onClick={() => void toggleEnabled(srv)}
                    >
                      <Power size={14} aria-hidden="true" /> {srv.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      <Modal
        open={modalOpen}
        title="Cadastrar Nova VPS WireGuard (Brasil)"
        subtitle="APKs e banners NUNCA são servidos pela VPS VPN — somente peers autorizados do app de TV."
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="vpn-name" className="nl-label">Nome do nó</label>
              <input id="vpn-name" required className="nl-input" placeholder="VPS-BR-SP-03" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-provider" className="nl-label">Provedor</label>
              <input id="vpn-provider" required className="nl-input" value={provider} onChange={(e) => setProvider(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-region" className="nl-label">Região</label>
              <input id="vpn-region" required className="nl-input" value={region} onChange={(e) => setRegion(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-city" className="nl-label">Cidade</label>
              <input id="vpn-city" required className="nl-input" value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-host" className="nl-label">Host / IP público</label>
              <input id="vpn-host" required className="nl-input nl-mono" placeholder="203.0.113.10" value={endpointHost} onChange={(e) => setEndpointHost(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-port" className="nl-label">Porta UDP WireGuard</label>
              <input id="vpn-port" type="number" required className="nl-input" value={wgPort} onChange={(e) => setWgPort(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-pub" className="nl-label">Chave Pública WireGuard (Base64)</label>
              <input id="vpn-pub" required className="nl-input nl-mono" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-subnet" className="nl-label">Sub-rede CIDR</label>
              <input id="vpn-subnet" required className="nl-input nl-mono" value={subnetCidr} onChange={(e) => setSubnetCidr(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-cap-dev" className="nl-label">Capacidade nominal (aparelhos)</label>
              <input id="vpn-cap-dev" type="number" required className="nl-input" value={capacityDevices} onChange={(e) => setCapacityDevices(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-cap-mbps" className="nl-label">Capacidade medida (Mbps)</label>
              <input id="vpn-cap-mbps" type="number" required className="nl-input" value={capacityMbps} onChange={(e) => setCapacityMbps(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-limit-gb" className="nl-label">Franquia mensal (GB)</label>
              <input id="vpn-limit-gb" type="number" required className="nl-input" value={monthlyLimitGb} onChange={(e) => setMonthlyLimitGb(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-priority" className="nl-label">Prioridade (menor = preferida)</label>
              <input id="vpn-priority" type="number" required className="nl-input" value={priority} onChange={(e) => setPriority(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="vpn-op-pct" className="nl-label">Limite operacional (%)</label>
              <input id="vpn-op-pct" type="number" min={50} max={95} required className="nl-input" value={opLimitPercent} onChange={(e) => setOpLimitPercent(e.target.value)} />
            </div>
          </div>
          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={() => setModalOpen(false)}>Cancelar</button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              {saving ? 'Salvando...' : 'Cadastrar VPS'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
};
