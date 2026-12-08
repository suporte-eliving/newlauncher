import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  ChevronDown,
  Clock,
  Download,
  Globe,
  HardDrive,
  KeyRound,
  Monitor,
  Palette,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Tv,
  UserCheck,
  Wrench,
} from 'lucide-react';
import type { CustomerItem, DeviceItem, LauncherProfile } from '../types/api';
import { formatRelativeSeen } from '../utils/format';
import type { RemoteControlAction } from './DeviceRemoteControlPanel';
import { TvLauncherPreview16x9 } from './TvLauncherPreview16x9';
import {
  StatusBadge,
  getCleanHealthBadge,
  getOnlineStatusBadge,
  getStatusLabelPt,
  getVpnStatusBadge,
} from './ui';

interface DeviceGalleryCardProps {
  device: DeviceItem;
  fallbackProfile?: Partial<LauncherProfile> | null;
  showTenant?: boolean;
  cleaning?: boolean;
  fixing?: boolean;
  customers?: CustomerItem[];
  linkingCustomer?: boolean;
  onLinkCustomer?: (device: DeviceItem, customerId: string | null) => void | Promise<void>;
  onQuickRemoteAction?: (device: DeviceItem, action: RemoteControlAction) => void;
  onManage?: (device: DeviceItem) => void;
  onQuickClean?: (device: DeviceItem) => void;
  onOpenCleanHistory?: (device: DeviceItem) => void;
  onCustomizeScreen?: (device: DeviceItem) => void;
  onOpenDiagnostics?: (device: DeviceItem) => void;
  onOpenRemoteAssist?: (device: DeviceItem) => void;
  onOneClickFix?: (device: DeviceItem) => void;
  onRemove?: (device: DeviceItem) => void;
}

export const DeviceGalleryCard: React.FC<DeviceGalleryCardProps> = ({
  device,
  fallbackProfile,
  showTenant = false,
  cleaning = false,
  fixing = false,
  customers,
  linkingCustomer = false,
  onLinkCustomer,
  onQuickRemoteAction,
  onManage,
  onQuickClean,
  onOpenCleanHistory,
  onCustomizeScreen,
  onOpenDiagnostics,
  onOpenRemoteAssist,
  onOneClickFix,
  onRemove,
}) => {
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(device.customer_id || '');
  const [showMoreOptions, setShowMoreOptions] = useState(false);

  useEffect(() => {
    setSelectedCustomerId(device.customer_id || '');
  }, [device.id, device.customer_id]);

  const onlineBadge = getOnlineStatusBadge(device.online_status);
  const vpnBadge = getVpnStatusBadge(device.vpn_status, device.direct_ok);
  const cleanBadge = getCleanHealthBadge(
    device.clean_health_status,
    device.remaining_risk_count ?? 0,
  );
  const licenseLabel = device.license_status
    ? getStatusLabelPt(device.license_status)
    : 'Não vinculada';
  const profile = device.launcher_profile ?? fallbackProfile ?? {
    display_brand: device.alias || device.model,
    tv_app_package: device.tv_app_package || undefined,
  };

  const storageTotal = device.storage_total_mb ?? 0;
  const storageFree = device.storage_free_mb ?? 0;
  const usedPercent =
    storageTotal > 0
      ? Math.min(100, Math.max(0, Math.round(((storageTotal - storageFree) / storageTotal) * 100)))
      : 0;
  const isFireStick = device.device_type === 'FIRESTICK_VPN_ONLY';
  const vpnOperationMode = device.vpn_operation_mode === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK';

  const showRemoteBlock = Boolean(onQuickRemoteAction);
  const safeDomId = device.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const cardSelectId = `card-customer-${safeDomId}`;
  const moreOptionsPanelId = `card-more-options-${safeDomId}`;

  const primaryActionsCount =
    (onOneClickFix ? 1 : 0) + (onOpenRemoteAssist ? 1 : 0) + (onOpenDiagnostics ? 1 : 0);

  const hasSecondaryOptions = Boolean(
    showRemoteBlock ||
      onCustomizeScreen ||
      onQuickClean ||
      onOpenCleanHistory ||
      onManage ||
      onRemove,
  );

  const hasAttention = Boolean(device.attention_level && device.attention_level !== 'OK');
  const hasTopEssentialBadges = Boolean(
    isFireStick || device.has_visual_override || hasAttention || device.launcher_locked,
  );

  return (
    <article
      className="nl-card nl-card-interactive"
      style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 11 }}
    >
      <TvLauncherPreview16x9
        profile={{
          ...profile,
          tv_app_package: device.tv_app_package ?? profile?.tv_app_package,
        }}
        resolvedHeroBannerUrl={device.visual_override_banner_url || undefined}
        deviceStatus={device.online_status}
        vpnStatus={device.vpn_status}
        directOk={device.direct_ok}
        cleanHealthStatus={device.clean_health_status}
        remainingRiskCount={device.remaining_risk_count}
        locked={Boolean(device.launcher_locked)}
        lockMessage={device.lock_message}
        compact
      />

      <div className="nl-between" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <h3
            style={{
              margin: 0,
              fontSize: 15,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {device.alias || device.model}
          </h3>
          <div className="nl-helper">
            {device.customer_name || 'Sem cliente vinculado'}
            {showTenant && device.tenant_name ? ` • ${device.tenant_name}` : ''}
          </div>
        </div>
        <StatusBadge tone={onlineBadge.tone}>{onlineBadge.label}</StatusBadge>
      </div>

      {/* Apenas os badges essenciais no topo (máximo 3–4 visíveis) */}
      {hasTopEssentialBadges ? (
        <div className="nl-row" style={{ gap: 6 }}>
          {isFireStick ? (
            <>
              <StatusBadge
                tone="primary"
                title="Amazon Fire TV Stick usando apenas o app NewLauncher Fire VPN (sem launcher)"
              >
                <span data-testid={`device-card-firestick-badge-${device.id}`}>
                  Fire Stick (Só VPN)
                </span>
              </StatusBadge>
              <StatusBadge
                tone={vpnOperationMode === 'FIXED_24H' ? 'warning' : 'success'}
                title={
                  vpnOperationMode === 'FIXED_24H'
                    ? 'VPN Própria mantida fixa 24h apenas para o App de TV'
                    : 'VPN Própria de guarda, ativando automaticamente quando a operadora bloqueia'
                }
              >
                <span data-testid={`device-card-vpn-mode-badge-${device.id}`}>
                  {vpnOperationMode === 'FIXED_24H' ? 'Fixa 24h' : 'Auto no Bloqueio'}
                </span>
              </StatusBadge>
            </>
          ) : null}
          {device.has_visual_override ? (
            <StatusBadge
              tone="primary"
              title="Esta TV Box usa imagem ou visual exclusivo personalizado"
            >
              <Palette size={11} aria-hidden="true" /> Tela Personalizada
            </StatusBadge>
          ) : null}
          {hasAttention ? (
            <StatusBadge
              tone={device.attention_level === 'CRITICAL' ? 'danger' : 'warning'}
              title={device.attention_reason || 'Esta TV Box precisa de atenção'}
            >
              <AlertTriangle size={11} aria-hidden="true" />{' '}
              {device.attention_reason || 'Precisa de atenção'}
            </StatusBadge>
          ) : null}
          {device.launcher_locked ? (
            <StatusBadge tone="danger">TV Travada</StatusBadge>
          ) : null}
        </div>
      ) : null}

      {/* Linha discreta de modo remoto (sem poluição de badge) */}
      {showRemoteBlock ? (
        <div
          className="nl-helper"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
            lineHeight: 1.35,
          }}
          title={
            device.device_owner_active
              ? 'Modo Automático Total (executa comandos sem precisar clicar na TV)'
              : 'Modo Padrão (a TV Box exibirá confirmação simples na tela)'
          }
        >
          <ShieldCheck
            size={13}
            aria-hidden="true"
            style={{
              flexShrink: 0,
              color: device.device_owner_active ? 'var(--nl-success)' : 'var(--nl-text-muted)',
            }}
          />
          <span
            style={{
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {device.device_owner_active
              ? 'Modo Automático Total (Sem Clique na TV)'
              : 'Modo Padrão (confirmação na tela)'}
          </span>
        </div>
      ) : null}

      <dl
        style={{
          margin: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '6px 12px',
          fontSize: 12,
        }}
      >
        <div>
          <dt style={{ color: 'var(--nl-text-muted)' }}>Modelo / Android</dt>
          <dd style={{ margin: 0, fontWeight: 500 }}>
            {device.model} {device.android_version ? `• Android ${device.android_version}` : ''}
          </dd>
        </div>
        <div>
          <dt style={{ color: 'var(--nl-text-muted)' }}>Última comunicação</dt>
          <dd style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Clock size={12} aria-hidden="true" />
            {formatRelativeSeen(device.last_seen_at)}
          </dd>
        </div>
        <div>
          <dt style={{ color: 'var(--nl-text-muted)' }}>
            {isFireStick ? 'Fire VPN / App TV' : 'Launcher / App TV'}
          </dt>
          <dd
            className="nl-tabular"
            style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}
          >
            <Tv size={12} aria-hidden="true" />
            v{device.launcher_version || '—'} / {device.tv_app_version || '—'}
          </dd>
        </div>
        <div>
          <dt style={{ color: 'var(--nl-text-muted)' }}>Espaço livre</dt>
          <dd
            className="nl-tabular"
            style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}
          >
            <HardDrive size={12} aria-hidden="true" />
            {storageTotal > 0 ? `${storageFree} MB / ${storageTotal} MB` : 'Não reportado'}
          </dd>
        </div>
      </dl>

      {storageTotal > 0 ? (
        <div
          role="progressbar"
          aria-valuenow={usedPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Uso de armazenamento: ${usedPercent}%`}
        >
          <div className="nl-progress-track">
            <div
              className="nl-progress-fill"
              style={{
                width: `${usedPercent}%`,
                background:
                  usedPercent > 85
                    ? 'var(--nl-danger)'
                    : usedPercent > 70
                      ? 'var(--nl-warning)'
                      : 'var(--nl-success)',
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Linha Principal Limpa: 1 destaque primário + 2 ações secundárias harmônicas */}
      {primaryActionsCount > 0 ? (
        <div
          className={
            primaryActionsCount === 3
              ? 'nl-v5-card-quick-row-3'
              : primaryActionsCount === 2
                ? 'nl-v44-card-quick-row'
                : 'nl-v51-card-quick-row-1'
          }
          data-testid={`device-card-primary-actions-${device.id}`}
        >
          {onOneClickFix ? (
            <button
              type="button"
              className="nl-btn nl-btn-primary nl-btn-sm"
              disabled={fixing}
              aria-busy={fixing}
              data-testid={`device-card-one-click-fix-btn-${device.id}`}
              onClick={() => onOneClickFix(device)}
            >
              <Wrench size={14} aria-hidden="true" />
              {fixing ? 'Consertando...' : 'Consertar TV'}
            </button>
          ) : null}
          {onOpenRemoteAssist ? (
            <button
              type="button"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              data-testid={`device-card-remote-assist-btn-${device.id}`}
              onClick={() => onOpenRemoteAssist(device)}
            >
              <Monitor size={14} aria-hidden="true" /> Ver Tela
            </button>
          ) : null}
          {onOpenDiagnostics ? (
            <button
              type="button"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              data-testid={`device-card-diagnostics-btn-${device.id}`}
              onClick={() => onOpenDiagnostics(device)}
            >
              <Activity size={14} aria-hidden="true" /> Raio-X
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Botão Expansível "Mais opções" (fechado por padrão — preserva 100% dos controles e metadados) */}
      {hasSecondaryOptions ? (
        <div className="nl-v51-more-options-wrap">
          <button
            type="button"
            className="nl-btn nl-btn-ghost nl-btn-sm nl-v51-more-options-btn"
            aria-expanded={showMoreOptions}
            aria-controls={moreOptionsPanelId}
            data-testid={`device-card-more-options-btn-${device.id}`}
            onClick={() => setShowMoreOptions((prev) => !prev)}
          >
            <span>{showMoreOptions ? 'Menos opções' : 'Mais opções'}</span>
            <ChevronDown
              size={15}
              aria-hidden="true"
              className={`nl-v51-more-chevron ${showMoreOptions ? 'open' : ''}`}
            />
          </button>

          {showMoreOptions ? (
            <div
              id={moreOptionsPanelId}
              className="nl-v51-more-options-panel"
              data-testid={`device-card-more-options-panel-${device.id}`}
            >
              {/* Status técnicos secundários agrupados de forma organizada */}
              <div className="nl-row" style={{ gap: 6 }}>
                <StatusBadge
                  tone={cleanBadge.tone}
                  title={
                    device.last_clean_at
                      ? `Última limpeza: ${device.last_clean_at}`
                      : 'Ainda sem varredura'
                  }
                >
                  <ShieldCheck size={11} aria-hidden="true" /> {cleanBadge.label}
                </StatusBadge>
                <StatusBadge tone={vpnBadge.tone}>
                  <Shield size={11} aria-hidden="true" /> {vpnBadge.label}
                </StatusBadge>
                <StatusBadge tone={device.license_status === 'ACTIVE' ? 'success' : 'warning'}>
                  Licença: {licenseLabel}
                </StatusBadge>
                {device.dns_shield_enabled ? (
                  <StatusBadge
                    tone="success"
                    title="Escudo DNS Anti-Vírus (10.90.1.1) ativo na VPN"
                  >
                    <Globe size={11} aria-hidden="true" /> Escudo DNS
                  </StatusBadge>
                ) : null}
                {device.accessibility_enabled ? (
                  <StatusBadge
                    tone="primary"
                    title="Assistente de Acessibilidade ativo para controle remoto e auto-limpeza"
                  >
                    <ShieldCheck size={11} aria-hidden="true" /> Acessibilidade OK
                  </StatusBadge>
                ) : null}
                {device.quarantine_enabled ? (
                  <StatusBadge
                    tone="warning"
                    title={
                      device.quarantine_blocks_count
                        ? `Quarentena Ativa (${device.quarantine_blocks_count} bloqueio(s) em tempo real)`
                        : 'Quarentena Ativa de apps parasitas ligada'
                    }
                  >
                    <Ban size={11} aria-hidden="true" /> Quarentena
                    {device.quarantine_blocks_count && device.quarantine_blocks_count > 0
                      ? ` (${device.quarantine_blocks_count})`
                      : ''}
                  </StatusBadge>
                ) : null}
                {device.alerts_count && device.alerts_count > 0 ? (
                  <StatusBadge tone="danger">
                    <AlertTriangle size={11} aria-hidden="true" /> {device.alerts_count} alerta(s)
                  </StatusBadge>
                ) : null}
              </div>

              {/* Bloco Controle Total à Distância (100% dos data-testids preservados) */}
              {showRemoteBlock && onQuickRemoteAction ? (
                <div
                  className="nl-remote-card-box"
                  data-testid={`device-card-remote-control-${device.id}`}
                >
                  <div className="nl-between" style={{ gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: '#e0f2fe' }}>
                      Controle Total à Distância (Sem Mexer na TV)
                    </span>
                  </div>

                  {onLinkCustomer && customers ? (
                    <div className="nl-row" style={{ gap: 6, alignItems: 'center' }}>
                      <label htmlFor={cardSelectId} className="sr-only">
                        Cliente vinculado para {device.alias || device.model}
                      </label>
                      <select
                        id={cardSelectId}
                        className="nl-select nl-card-select"
                        value={selectedCustomerId}
                        onChange={(e) => setSelectedCustomerId(e.target.value)}
                      >
                        <option value="">Sem cliente vinculado</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="nl-btn nl-btn-primary nl-btn-sm"
                        disabled={linkingCustomer}
                        data-testid={`device-card-link-customer-btn-${device.id}`}
                        onClick={() => void onLinkCustomer(device, selectedCustomerId || null)}
                      >
                        <UserCheck size={13} aria-hidden="true" />
                        {linkingCustomer ? 'Vinculando...' : 'Vincular Cliente'}
                      </button>
                    </div>
                  ) : null}

                  <div className="nl-remote-card-actions">
                    <button
                      type="button"
                      className="nl-btn nl-btn-danger nl-btn-sm"
                      data-testid={`device-card-purge-btn-${device.id}`}
                      onClick={() => onQuickRemoteAction(device, 'purge')}
                    >
                      <Trash2 size={13} aria-hidden="true" /> Excluir Todos os Apps
                    </button>
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary nl-btn-sm"
                      data-testid={`device-card-install-btn-${device.id}`}
                      onClick={() => onQuickRemoteAction(device, 'install')}
                    >
                      <Download size={13} aria-hidden="true" /> Instalar Novo App / APK
                    </button>
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary nl-btn-sm"
                      data-testid={`device-card-creds-btn-${device.id}`}
                      onClick={() => onQuickRemoteAction(device, 'credentials')}
                    >
                      <KeyRound size={13} aria-hidden="true" /> Enviar Usuário e Senha
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="nl-row" style={{ gap: 8 }}>
                {onCustomizeScreen ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-secondary nl-btn-sm"
                    style={{ flex: '1 1 150px' }}
                    data-testid={`device-card-customize-btn-${device.id}`}
                    onClick={() => onCustomizeScreen(device)}
                  >
                    <Palette size={14} aria-hidden="true" /> Personalizar Tela
                  </button>
                ) : null}

                {onQuickClean ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-secondary nl-btn-sm"
                    style={{ flex: 1 }}
                    disabled={cleaning}
                    onClick={() => onQuickClean(device)}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    {cleaning ? 'Limpando...' : 'Limpar TV'}
                  </button>
                ) : null}

                {onOpenCleanHistory ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-secondary nl-btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => onOpenCleanHistory(device)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" /> Histórico
                  </button>
                ) : null}

                {onManage ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-secondary nl-btn-sm"
                    style={{ flex: '1 1 160px' }}
                    onClick={() => onManage(device)}
                  >
                    <Terminal size={14} aria-hidden="true" /> 27 Comandos &amp; Detalhes
                  </button>
                ) : null}

                {onRemove ? (
                  <button
                    type="button"
                    className="nl-btn nl-btn-danger nl-btn-sm"
                    onClick={() => onRemove(device)}
                  >
                    <Trash2 size={14} aria-hidden="true" /> Remover TV
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
};
