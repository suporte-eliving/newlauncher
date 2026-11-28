import React from 'react';
import {
  AlertTriangle,
  Clock,
  HardDrive,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Tv,
} from 'lucide-react';
import type { DeviceItem, LauncherProfile } from '../types/api';
import { formatRelativeSeen } from '../utils/format';
import { TvLauncherPreview16x9 } from './TvLauncherPreview16x9';
import {
  StatusBadge,
  getCleanHealthBadge,
  getOnlineStatusBadge,
  getVpnStatusBadge,
} from './ui';

interface DeviceGalleryCardProps {
  device: DeviceItem;
  fallbackProfile?: Partial<LauncherProfile> | null;
  showTenant?: boolean;
  cleaning?: boolean;
  onManage?: (device: DeviceItem) => void;
  onQuickClean?: (device: DeviceItem) => void;
  onOpenCleanHistory?: (device: DeviceItem) => void;
  onRemove?: (device: DeviceItem) => void;
}

export const DeviceGalleryCard: React.FC<DeviceGalleryCardProps> = ({
  device,
  fallbackProfile,
  showTenant = false,
  cleaning = false,
  onManage,
  onQuickClean,
  onOpenCleanHistory,
  onRemove,
}) => {
  const onlineBadge = getOnlineStatusBadge(device.online_status);
  const vpnBadge = getVpnStatusBadge(device.vpn_status, device.direct_ok);
  const cleanBadge = getCleanHealthBadge(
    device.clean_health_status,
    device.remaining_risk_count ?? 0,
  );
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

  return (
    <article
      className="nl-card nl-card-interactive"
      style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <TvLauncherPreview16x9
        profile={{
          ...profile,
          tv_app_package: device.tv_app_package ?? profile?.tv_app_package,
        }}
        deviceStatus={device.online_status}
        vpnStatus={device.vpn_status}
        directOk={device.direct_ok}
        cleanHealthStatus={device.clean_health_status}
        remainingRiskCount={device.remaining_risk_count}
        locked={Boolean(device.launcher_locked)}
        lockMessage={device.lock_message}
        compact
      />

      <div className="nl-between">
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
        <div className="nl-row" style={{ gap: 6 }}>
          <StatusBadge tone={onlineBadge.tone}>{onlineBadge.label}</StatusBadge>
          {device.alerts_count && device.alerts_count > 0 ? (
            <StatusBadge tone="danger">
              <AlertTriangle size={11} aria-hidden="true" /> {device.alerts_count}
            </StatusBadge>
          ) : null}
        </div>
      </div>

      <div className="nl-row" style={{ gap: 6 }}>
        {device.launcher_locked ? (
          <StatusBadge tone="danger">TV Travada</StatusBadge>
        ) : null}
        <StatusBadge tone={cleanBadge.tone} title={device.last_clean_at ? `Última limpeza: ${device.last_clean_at}` : 'Ainda sem varredura'}>
          <ShieldCheck size={11} aria-hidden="true" /> {cleanBadge.label}
        </StatusBadge>
        <StatusBadge tone={vpnBadge.tone}>
          <Shield size={11} aria-hidden="true" /> {vpnBadge.label}
        </StatusBadge>
        <StatusBadge tone={device.license_status === 'ACTIVE' ? 'success' : 'warning'}>
          Licença: {device.license_status || 'Não vinculada'}
        </StatusBadge>
      </div>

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
          <dt style={{ color: 'var(--nl-text-muted)' }}>Launcher / App TV</dt>
          <dd style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Tv size={12} aria-hidden="true" />
            v{device.launcher_version || '—'} / {device.tv_app_version || '—'}
          </dd>
        </div>
        <div>
          <dt style={{ color: 'var(--nl-text-muted)' }}>Espaço livre</dt>
          <dd style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
            <HardDrive size={12} aria-hidden="true" />
            {storageTotal > 0 ? `${storageFree} MB / ${storageTotal} MB` : 'Não reportado'}
          </dd>
        </div>
      </dl>

      {storageTotal > 0 ? (
        <div aria-label={`Uso de armazenamento: ${usedPercent}%`}>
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

      <div className="nl-row" style={{ gap: 8 }}>
        {onQuickClean ? (
          <button
            type="button"
            className="nl-btn nl-btn-clean nl-btn-sm"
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
            <Terminal size={14} aria-hidden="true" /> 16 Comandos & Detalhes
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
    </article>
  );
};
