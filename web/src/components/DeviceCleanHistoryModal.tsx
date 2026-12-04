import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type {
  CleanExecutionMode,
  CleanTriggerSource,
  DeviceCleanHistoryResponse,
  DeviceItem,
} from '../types/api';
import { formatDateTime } from '../utils/format';
import {
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  Modal,
  StatusBadge,
  getCleanHealthBadge,
} from './ui';

interface DeviceCleanHistoryModalProps {
  device: DeviceItem | null;
  scope: 'partner' | 'master';
  onClose: () => void;
  onTriggerClean?: (device: DeviceItem) => Promise<void>;
  cleaningNow?: boolean;
}

function formatModeLabel(mode: CleanExecutionMode): string {
  switch (mode) {
    case 'DEVICE_OWNER_SILENT':
      return 'Modo Automático Total (Sem Clique na TV)';
    case 'GUIDED_USER_UNINSTALL':
      return 'Remoção Guiada na TV';
    case 'CACHE_AND_PROCESS_ONLY':
    default:
      return 'Limpeza Rápida de Memória';
  }
}

function formatTriggerLabel(source: CleanTriggerSource): string {
  return source === 'REMOTE_COMMAND' ? 'Comando Remoto' : 'Botão Limpar TV';
}

export const DeviceCleanHistoryModal: React.FC<DeviceCleanHistoryModalProps> = ({
  device,
  scope,
  onClose,
  onTriggerClean,
  cleaningNow = false,
}) => {
  const [data, setData] = useState<DeviceCleanHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!device) return;
    setLoading(true);
    setError(null);
    try {
      const res =
        scope === 'master'
          ? await apiClient.getMasterDeviceCleanHistory(device.id)
          : await apiClient.getPartnerDeviceCleanHistory(device.id);
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao carregar histórico de limpeza e proteção do aparelho.',
      );
    } finally {
      setLoading(false);
    }
  }, [device, scope]);

  useEffect(() => {
    if (device) {
      void load();
    } else {
      setData(null);
      setError(null);
    }
  }, [device, load]);

  const latest = data?.latest_report ?? null;
  const remainingRiskCount = latest
    ? latest.remaining_risk_packages.length + latest.system_dropper_packages.length
    : device?.remaining_risk_count ?? 0;
  const healthBadge = getCleanHealthBadge(
    data?.health_status ?? device?.clean_health_status,
    remainingRiskCount,
  );

  return (
    <Modal
      open={Boolean(device)}
      size="lg"
      title={`Histórico de Limpeza & Proteção — ${device?.alias || device?.model || ''}`}
      subtitle="Proteção ativa: preserva sempre seu App de TV, YouTube, Netflix e o sistema da TV Box."
      onClose={onClose}
    >
      {device ? (
        <div aria-busy={loading} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="nl-between">
            <div className="nl-row" style={{ gap: 8 }}>
              <StatusBadge tone={healthBadge.tone}>
                <ShieldCheck size={12} aria-hidden="true" /> {healthBadge.label}
              </StatusBadge>
              <span className="nl-helper nl-tabular">
                Última limpeza: {formatDateTime(data?.last_clean_at ?? device.last_clean_at)}
              </span>
            </div>

            <div className="nl-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                onClick={() => void load()}
                disabled={loading}
                aria-busy={loading}
              >
                <RefreshCw size={14} aria-hidden="true" /> Atualizar
              </button>
              {onTriggerClean ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-clean"
                  disabled={cleaningNow}
                  aria-busy={cleaningNow}
                  onClick={() => void onTriggerClean(device)}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  {cleaningNow ? 'Enviando Limpeza...' : 'Limpar TV Agora'}
                </button>
              ) : null}
            </div>
          </div>

          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
          {loading && !data ? <LoadingBlock label="Consultando histórico de limpeza..." /> : null}

          {data ? (
            <>
              <div className="nl-kpi-grid">
                <KpiCard
                  label="Última Varredura"
                  value={data.last_clean_at ? formatDateTime(data.last_clean_at) : 'Sem varredura'}
                  tone={healthBadge.tone === 'danger' ? 'danger' : healthBadge.tone === 'warning' ? 'warning' : 'success'}
                />
                <KpiCard label="Limpezas Executadas" value={data.total_cleans} tone="primary" />
                <KpiCard
                  label="Ameaças Removidas"
                  value={data.total_threats_removed}
                  tone={data.total_threats_removed > 0 ? 'success' : 'default'}
                />
                <KpiCard
                  label="Cache / Memória Liberada"
                  value={`${data.total_freed_mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`}
                  tone="primary"
                />
              </div>

              {latest ? (
                <section
                  className="nl-subcard"
                  style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}
                  aria-label="Detalhes da última limpeza"
                >
                  <div className="nl-between">
                    <h3 style={{ margin: 0, fontSize: 15 }}>Último Relatório Detalhado</h3>
                    <div className="nl-row" style={{ gap: 6 }}>
                      <StatusBadge tone="primary">{formatModeLabel(latest.mode)}</StatusBadge>
                      <StatusBadge tone="neutral">{formatTriggerLabel(latest.triggered_by)}</StatusBadge>
                    </div>
                  </div>

                  <div className="nl-row nl-tabular" style={{ gap: 14, fontSize: 12.5, color: 'var(--nl-text-muted)' }}>
                    <span>
                      <Cpu size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      RAM: <strong>{latest.ram_before_mb} MB</strong> → <strong>{latest.ram_after_mb} MB</strong>
                    </span>
                    <span>Processos encerrados: <strong>{latest.background_processes_killed}</strong></span>
                    <span>Apps escaneados: <strong>{latest.total_apps_scanned}</strong></span>
                    <span>Duração: <strong>{(latest.duration_ms / 1000).toFixed(1)}s</strong></span>
                  </div>

                  {/* Sinais de Firmware Comprometido (v4.4.0) */}
                  {latest.firmware_compromise_signals && latest.firmware_compromise_signals.length > 0 ? (
                    <div className="nl-banner nl-banner-danger" role="alert">
                      <ShieldAlert size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>
                          Sinais de Firmware Comprometido ({latest.firmware_compromise_signals.length}):
                        </strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {latest.firmware_compromise_signals.join(', ')}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* Droppers de Firmware (alerta vermelho honesto) */}
                  {latest.system_dropper_packages.length > 0 ? (
                    <div className="nl-banner nl-banner-danger" role="alert">
                      <ShieldAlert size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>Aplicativos de Fábrica com Risco Detectados ({latest.system_dropper_packages.length}):</strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {latest.system_dropper_packages.join(', ')}
                        </div>
                        <div className="nl-helper" style={{ color: '#fecaca', marginTop: 4 }}>
                          Por segurança da TV Box, aplicativos gravados de fábrica no sistema exigem atualização pelo computador ou assistência técnica.
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* Apps de Risco Pendentes */}
                  {latest.remaining_risk_packages.length > 0 ? (
                    <div className="nl-banner nl-banner-warning" role="alert">
                      <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>Apps de Risco Pendentes ({latest.remaining_risk_packages.length}):</strong>
                        <div className="nl-mono" style={{ marginTop: 4 }}>
                          {latest.remaining_risk_packages.join(', ')}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="nl-grid-2">
                    <div>
                      <div className="nl-label" style={{ marginBottom: 6 }}>
                        Apps Seguros Preservados ({latest.safe_apps_preserved})
                      </div>
                      <div className="nl-row" style={{ gap: 6 }}>
                        {latest.preserved_safe_packages.length > 0 ? (
                          latest.preserved_safe_packages.map((pkg) => (
                            <StatusBadge key={pkg} tone="success">
                              <CheckCircle2 size={11} aria-hidden="true" /> {pkg}
                            </StatusBadge>
                          ))
                        ) : (
                          <span className="nl-helper">App de TV, YouTube, Netflix e sistema protegidos automaticamente.</span>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="nl-label" style={{ marginBottom: 6 }}>
                        Ameaças Removidas ({latest.threats_removed})
                      </div>
                      <div className="nl-row" style={{ gap: 6 }}>
                        {latest.removed_packages.length > 0 ? (
                          latest.removed_packages.map((pkg) => (
                            <StatusBadge key={pkg} tone="warning">
                              {pkg}
                            </StatusBadge>
                          ))
                        ) : (
                          <span className="nl-helper">Nenhuma ameaça precisou ser removida nesta varredura.</span>
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              ) : null}

              {data.history.length === 0 ? (
                <EmptyState
                  title="Nenhuma limpeza registrada neste aparelho"
                  description="Clique em 'Limpar TV Agora' para enviar uma limpeza à distância ou aguarde o cliente usar o botão 'Limpar TV' na tela inicial."
                />
              ) : (
                <section aria-label="Linha do tempo de limpezas">
                  <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>
                    Histórico de Execuções ({data.history.length})
                  </h3>
                  <div className="nl-table-wrap">
                    <table className="nl-table">
                      <thead>
                        <tr>
                          <th>Data/Hora</th>
                          <th>Status</th>
                          <th>Modo / Origem</th>
                          <th>Ameaças</th>
                          <th>Preservados</th>
                          <th>Liberado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.history.map((item) => {
                          const riskRem =
                            item.remaining_risk_packages.length + item.system_dropper_packages.length;
                          const badge = getCleanHealthBadge(item.health_status, riskRem);
                          return (
                            <tr key={item.report_id}>
                              <td>{formatDateTime(item.recorded_at)}</td>
                              <td><StatusBadge tone={badge.tone}>{badge.label}</StatusBadge></td>
                              <td>
                                <div>{formatModeLabel(item.mode)}</div>
                                <div className="nl-helper">{formatTriggerLabel(item.triggered_by)}</div>
                              </td>
                              <td>
                                {item.threats_removed}/{item.threats_detected} removidas
                              </td>
                              <td>{item.safe_apps_preserved} seguros</td>
                              <td>{item.freed_cache_mb} MB</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
};
