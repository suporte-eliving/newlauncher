import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  Power,
  RefreshCw,
  Server,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  ActionMenu,
  type ActionMenuItem,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  getHealthTone,
  getStatusLabelPt,
} from '../../components/ui';
import type { VpnServerItem } from '../../types/api';
import {
  copyTextToClipboard,
  formatDateTime,
  formatGbPtBr,
  formatTrafficQuotaPercent,
} from '../../utils/format';

function suggestNextVpnSubnet(servers: VpnServerItem[]): string {
  const usedOctets = new Set<number>([1]);
  for (const srv of servers) {
    const match = (srv.subnet_cidr || '').trim().match(/^10\.90\.(\d{1,3})\.\d+\/\d+$/);
    if (match) {
      const octet = Number(match[1]);
      if (Number.isInteger(octet) && octet >= 0 && octet <= 254) {
        usedOctets.add(octet);
      }
    }
  }
  let nextOctet = 2;
  while (usedOctets.has(nextOctet) && nextOctet < 254) {
    nextOctet += 1;
  }
  return `10.90.${nextOctet}.0/24`;
}

export const MasterVpnServersPage: React.FC = () => {
  const [servers, setServers] = useState<VpnServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmFailoverId, setConfirmFailoverId] = useState<string | null>(null);
  const [confirmRotateKeyId, setConfirmRotateKeyId] = useState<string | null>(null);
  const [busyServerId, setBusyServerId] = useState<string | null>(null);
  const [revealedAgentKey, setRevealedAgentKey] = useState<{
    serverName: string;
    agentKey: string;
    origin: 'create' | 'rotate';
  } | null>(null);
  const [copiedAgentKey, setCopiedAgentKey] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('Contabo / Vultr BR');
  const [region, setRegion] = useState('BR-SP');
  const [city, setCity] = useState('São Paulo');
  const [endpointHost, setEndpointHost] = useState('');
  const [wgPort, setWgPort] = useState('51820');
  const [publicKey, setPublicKey] = useState('');
  const [subnetCidr, setSubnetCidr] = useState('10.90.2.0/24');
  const [capacityDevices, setCapacityDevices] = useState('150');
  const [capacityMbps, setCapacityMbps] = useState('500');
  const [monthlyLimitGb, setMonthlyLimitGb] = useState('4000');
  const [opLimitPercent, setOpLimitPercent] = useState('85');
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

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const openCreateModal = () => {
    setSubnetCidr(suggestNextVpnSubnet(servers));
    setModalOpen(true);
  };

  const handleCopyAgentKey = async (agentKey: string) => {
    const ok = await copyTextToClipboard(agentKey);
    if (!ok) return;
    setCopiedAgentKey(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedAgentKey(false);
    }, 2500);
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const serverName = name.trim();
      const created = await apiClient.createMasterVpnServer({
        name: serverName,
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
        operational_limit_percent: Number(opLimitPercent) || 85,
        priority: Number(priority) || 10,
        enabled: true,
      });
      setModalOpen(false);
      setName('');
      setEndpointHost('');
      setPublicKey('');
      setFeedback('Servidor VPS WireGuard cadastrado com balanceamento e failover automático.');
      if (created.agent_key) {
        setCopiedAgentKey(false);
        setRevealedAgentKey({
          serverName: created.name || serverName,
          agentKey: created.agent_key,
          origin: 'create',
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar servidor VPS.');
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (srv: VpnServerItem) => {
    setBusyServerId(srv.id);
    setError(null);
    try {
      await apiClient.updateMasterVpnServer(srv.id, { enabled: !srv.enabled });
      setFeedback(`Servidor "${srv.name}" ${!srv.enabled ? 'ativado' : 'colocado em drenagem/desativado'}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao atualizar servidor VPN.');
    } finally {
      setBusyServerId(null);
    }
  };

  const setHealth = async (srv: VpnServerItem, health_status: VpnServerItem['health_status']) => {
    setBusyServerId(srv.id);
    setError(null);
    try {
      await apiClient.updateMasterVpnServer(srv.id, { health_status });
      setConfirmFailoverId(null);
      setFeedback(`Saúde de "${srv.name}" atualizada para ${getStatusLabelPt(health_status)}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao alterar saúde do servidor.');
    } finally {
      setBusyServerId(null);
    }
  };

  const handleRotateKey = async (srv: VpnServerItem) => {
    setBusyServerId(srv.id);
    setError(null);
    try {
      const rotated = await apiClient.rotateMasterVpnServerKey(srv.id);
      setConfirmRotateKeyId(null);
      setFeedback(
        `Chave do agente de "${rotated.name || srv.name}" rotacionada com sucesso. Atualize o wg-agent na VPS.`,
      );
      if (rotated.agent_key) {
        setCopiedAgentKey(false);
        setRevealedAgentKey({
          serverName: rotated.name || srv.name,
          agentKey: rotated.agent_key,
          origin: 'rotate',
        });
      }
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Falha ao rotacionar a chave do agente WireGuard.',
      );
    } finally {
      setBusyServerId(null);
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
            <button type="button" className="nl-btn nl-btn-primary" onClick={openCreateModal}>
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
            <button type="button" className="nl-btn nl-btn-primary" onClick={openCreateModal}>
              <Plus size={16} aria-hidden="true" /> Cadastrar Primeira VPS
            </button>
          }
        />
      ) : null}

      {servers.length > 0 ? (
        <div className="nl-grid-2">
          {servers.map((srv) => {
            const opLimit =
              srv.operational_limit_percent > 0 ? srv.operational_limit_percent : 85;
            const loadPct =
              srv.nominal_capacity_devices > 0
                ? Math.min(100, Math.round((srv.active_devices_count / srv.nominal_capacity_devices) * 100))
                : 0;
            const trafficQuota = formatTrafficQuotaPercent(
              srv.monthly_traffic_used_gb,
              srv.monthly_traffic_limit_gb,
            );
            const trafficBarColor =
              trafficQuota.rawPct >= 95
                ? 'var(--nl-danger)'
                : trafficQuota.rawPct >= opLimit
                  ? 'var(--nl-warning)'
                  : 'var(--nl-primary)';
            const trafficUsedLabel = formatGbPtBr(srv.monthly_traffic_used_gb);
            const trafficLimitLabel = formatGbPtBr(srv.monthly_traffic_limit_gb);

            const isBusy = busyServerId === srv.id;
            const menuItems: ActionMenuItem[] = [
              srv.health_status !== 'OVERLOADED'
                ? {
                    key: 'simulate-failover',
                    label: 'Simular Failover (Sobrecarregado)',
                    icon: <AlertTriangle size={14} />,
                    tone: 'warning',
                    disabled: isBusy,
                    onClick: () => {
                      setConfirmRotateKeyId(null);
                      setConfirmFailoverId(srv.id);
                    },
                  }
                : {
                    key: 'restore-healthy',
                    label: 'Restaurar para Saudável',
                    icon: <CheckCircle2 size={14} />,
                    tone: 'success',
                    disabled: isBusy,
                    onClick: () => void setHealth(srv, 'HEALTHY'),
                  },
              {
                key: 'rotate-agent-key',
                label: 'Rotacionar chave do agente',
                icon: <KeyRound size={14} />,
                tone: 'warning',
                disabled: isBusy,
                dividerBefore: true,
                testId: `vpn-rotate-key-action-${srv.id}`,
                onClick: () => {
                  setConfirmFailoverId(null);
                  setConfirmRotateKeyId(srv.id);
                },
              },
            ];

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
                    <StatusBadge tone={getHealthTone(srv.health_status)}>
                      {getStatusLabelPt(srv.health_status)}
                    </StatusBadge>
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
                    <strong className="nl-tabular">
                      {srv.active_devices_count} / {srv.nominal_capacity_devices} ({loadPct}%)
                    </strong>
                  </div>
                  <div
                    className="nl-progress-track"
                    role="progressbar"
                    aria-label={`Aparelhos ativos em ${srv.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={loadPct}
                    aria-valuetext={`${srv.active_devices_count} de ${srv.nominal_capacity_devices} aparelhos (${loadPct}%)`}
                  >
                    <div
                      className="nl-progress-fill"
                      style={{
                        width: `${loadPct}%`,
                        background:
                          loadPct >= opLimit
                            ? 'var(--nl-danger)'
                            : loadPct >= 65
                              ? 'var(--nl-warning)'
                              : 'var(--nl-success)',
                      }}
                    />
                  </div>
                </div>

                <div className="nl-subcard" style={{ padding: '8px 12px' }}>
                  <div className="nl-between" style={{ fontSize: 12.5 }}>
                    <span className="nl-helper">Banda atual</span>
                    <strong className="nl-tabular">
                      {srv.current_bandwidth_mbps} / {srv.measured_capacity_mbps} Mbps
                    </strong>
                  </div>
                </div>

                <div>
                  <div className="nl-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                    <span>Tráfego mensal</span>
                    <strong
                      className="nl-tabular"
                      style={{
                        color:
                          trafficQuota.rawPct >= 95
                            ? '#fca5a5'
                            : trafficQuota.rawPct >= opLimit
                              ? '#fcd34d'
                              : undefined,
                      }}
                    >
                      {trafficUsedLabel} / {trafficLimitLabel} ({trafficQuota.label})
                    </strong>
                  </div>
                  <div
                    className="nl-progress-track"
                    role="progressbar"
                    aria-label={`Tráfego mensal em ${srv.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(trafficQuota.barPct)}
                    aria-valuetext={`${trafficUsedLabel} de ${trafficLimitLabel} (${trafficQuota.label})`}
                  >
                    <div
                      className="nl-progress-fill"
                      style={{
                        width: `${trafficQuota.barPct}%`,
                        background: trafficBarColor,
                      }}
                    />
                  </div>
                </div>

                {confirmFailoverId === srv.id ? (
                  <div className="nl-banner nl-banner-warning" role="alert" style={{ flexDirection: 'column', gap: 10 }}>
                    <div className="nl-row" style={{ gap: 8, alignItems: 'flex-start' }}>
                      <AlertTriangle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        Confirmar simulação de sobrecarga (Failover) em <strong>{srv.name}</strong>? Novas conexões serão desviadas para outro nó saudável.
                      </div>
                    </div>
                    <div className="nl-row" style={{ justifyContent: 'flex-end', width: '100%', gap: 8 }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        disabled={isBusy}
                        onClick={() => setConfirmFailoverId(null)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-warning"
                        disabled={isBusy}
                        onClick={() => void setHealth(srv, 'OVERLOADED')}
                      >
                        {isBusy ? 'Aplicando...' : 'Confirmar Failover'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {confirmRotateKeyId === srv.id ? (
                  <div
                    className="nl-banner nl-banner-warning"
                    role="alert"
                    data-testid={`vpn-rotate-key-confirm-${srv.id}`}
                    style={{ flexDirection: 'column', gap: 10 }}
                  >
                    <div className="nl-row" style={{ gap: 8, alignItems: 'flex-start' }}>
                      <KeyRound size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        Rotacionar a chave do agente WireGuard de <strong>{srv.name}</strong>? A
                        chave anterior deixará de autenticar o <code>wg-agent</code> imediatamente e
                        a nova chave será exibida uma única vez.
                      </div>
                    </div>
                    <div className="nl-row" style={{ justifyContent: 'flex-end', width: '100%', gap: 8 }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        disabled={isBusy}
                        onClick={() => setConfirmRotateKeyId(null)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-warning"
                        disabled={isBusy}
                        data-testid={`vpn-rotate-key-confirm-btn-${srv.id}`}
                        onClick={() => void handleRotateKey(srv)}
                      >
                        {isBusy ? 'Rotacionando...' : 'Confirmar Rotação de Chave'}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="nl-between" style={{ marginTop: 4 }}>
                  <span className="nl-helper">Último heartbeat: {formatDateTime(srv.last_check_at)}</span>
                  <div className="nl-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-secondary"
                      disabled={isBusy}
                      onClick={() => void toggleEnabled(srv)}
                    >
                      <Power size={14} aria-hidden="true" /> {srv.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                    <ActionMenu
                      label="Mais"
                      align="right"
                      ariaLabel={`Mais ações para ${srv.name}`}
                      items={menuItems}
                    />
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
              <span className="nl-helper">Sugestão automática sem colisão com 10.90.1.0/24.</span>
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

      <Modal
        open={Boolean(revealedAgentKey)}
        title={
          revealedAgentKey?.origin === 'rotate'
            ? `Nova Chave do Agente — ${revealedAgentKey.serverName}`
            : `Chave do Agente Gerada — ${revealedAgentKey?.serverName || ''}`
        }
        subtitle="Copie e salve esta credencial no serviço wg-agent da VPS antes de fechar esta janela."
        onClose={() => {
          setRevealedAgentKey(null);
          setCopiedAgentKey(false);
        }}
        footer={
          <button
            type="button"
            className="nl-btn nl-btn-primary"
            data-testid="vpn-agent-key-close-btn"
            onClick={() => {
              setRevealedAgentKey(null);
              setCopiedAgentKey(false);
            }}
          >
            Já salvei a chave (Fechar)
          </button>
        }
      >
        {revealedAgentKey ? (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            data-testid="vpn-agent-key-modal-content"
          >
            <div className="nl-banner nl-banner-warning" role="alert">
              <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Atenção — exibição única:</strong> por segurança, esta{' '}
                <code>agent_key</code> só é exibida esta única vez e não poderá ser visualizada
                novamente depois que você fechar esta janela. Se perdê-la, use{' '}
                <strong>Rotacionar chave do agente</strong> para gerar outra.
              </div>
            </div>

            <div className="nl-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="nl-label">Chave única do agente (X-VPN-Server-Key)</span>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(9, 9, 11, 0.72)',
                  border: '1px solid var(--nl-border)',
                }}
              >
                <code
                  className="nl-mono"
                  data-testid="vpn-agent-key-value"
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: '#6ee7b7',
                    wordBreak: 'break-all',
                    userSelect: 'all',
                    flex: '1 1 220px',
                  }}
                >
                  {revealedAgentKey.agentKey}
                </code>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-primary"
                  data-testid="vpn-copy-agent-key-btn"
                  onClick={() => void handleCopyAgentKey(revealedAgentKey.agentKey)}
                >
                  {copiedAgentKey ? (
                    <>
                      <Check size={14} aria-hidden="true" /> Chave copiada
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" /> Copiar chave
                    </>
                  )}
                </button>
              </div>
              <span className="nl-helper">
                Configure este valor na variável do <code>wg-agent</code> da VPS{' '}
                <strong>{revealedAgentKey.serverName}</strong> para enviar heartbeats e sincronizar
                peers WireGuard.
              </span>
            </div>

            <span className="sr-only" role="status" aria-live="polite">
              {copiedAgentKey ? 'Chave do agente copiada para a área de transferência.' : ''}
            </span>
          </div>
        ) : null}
      </Modal>
    </>
  );
};
