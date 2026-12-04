import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, Inbox, Info, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { formatBytes } from '../utils/format';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

let openModalCount = 0;
let previousBodyOverflow = '';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <header className="nl-page-header">
    <div>
      <h1 className="nl-page-title">{title}</h1>
      {subtitle ? <p className="nl-page-subtitle">{subtitle}</p> : null}
    </div>
    {actions ? <div className="nl-row">{actions}</div> : null}
  </header>
);

export const KpiCard: React.FC<{
  label: string;
  value: string | number;
  hint?: string;
  badge?: React.ReactNode;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
}> = ({ label, value, hint, badge, tone = 'default' }) => {
  const accentMap: Record<string, string> = {
    default: 'var(--nl-border)',
    primary: 'rgba(12, 92, 171, 0.55)',
    success: 'rgba(16, 185, 129, 0.55)',
    warning: 'rgba(245, 158, 11, 0.55)',
    danger: 'rgba(239, 68, 68, 0.55)',
  };

  return (
    <article className="nl-kpi-card" style={{ borderTop: `2px solid ${accentMap[tone]}` }}>
      <div className="nl-kpi-label">
        <span>{label}</span>
        {badge}
      </div>
      <div className="nl-kpi-value">{value}</div>
      {hint ? <div className="nl-kpi-hint">{hint}</div> : null}
    </article>
  );
};

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

export const StatusBadge: React.FC<{
  children: React.ReactNode;
  tone?: BadgeTone;
  title?: string;
}> = ({ children, tone = 'neutral', title }) => (
  <span className={`nl-badge nl-badge-${tone}`} title={title}>
    {children}
  </span>
);

export function getOnlineStatusBadge(status: string): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'PLAYING':
      return { label: 'Reproduzindo vídeo', tone: 'primary' };
    case 'ONLINE':
      return { label: 'Online', tone: 'success' };
    case 'PENDING':
      return { label: 'Pendente', tone: 'warning' };
    case 'BLOCKED':
      return { label: 'Bloqueado', tone: 'danger' };
    default:
      return { label: 'Offline', tone: 'neutral' };
  }
}

export function getVpnStatusBadge(status: string, directOk?: boolean): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'ACTIVE':
      return { label: 'VPN Ativa (Seletiva)', tone: 'primary' };
    case 'CONNECTING':
      return { label: 'VPN Conectando', tone: 'warning' };
    case 'FAILED':
      return { label: 'VPN Falhou', tone: 'danger' };
    case 'RESTRICTED':
      return { label: 'Política Restrita', tone: 'warning' };
    case 'UNSUPPORTED':
      return { label: 'Sem Suporte VPN', tone: 'danger' };
    case 'OFF':
    default:
      return directOk
        ? { label: 'Internet Direta (OK)', tone: 'success' }
        : { label: 'VPN Desligada', tone: 'neutral' };
  }
}

export function getCleanHealthBadge(
  status?: string,
  remainingRiskCount = 0,
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'CLEAN':
      return { label: 'TV Limpa', tone: 'success' };
    case 'ATTENTION':
      return {
        label:
          remainingRiskCount > 0
            ? `${remainingRiskCount} app(s) de risco`
            : 'Apps de risco pendentes',
        tone: 'warning',
      };
    case 'FIRMWARE_RISK':
      return { label: 'Risco de Firmware', tone: 'danger' };
    case 'UNKNOWN':
    default:
      return { label: 'Sem varredura', tone: 'neutral' };
  }
}

/**
 * Calcula contraste automático WCAG 2.2 (luminância relativa sRGB) para garantir
 * legibilidade AA/AAA do texto do botão principal sobre qualquer cor escolhida no White Label.
 */
export function getContrastTextColor(hexColor: string): '#ffffff' | '#09090b' {
  const clean = hexColor.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => `${c}${c}`)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#ffffff';

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.36 ? '#09090b' : '#ffffff';
}

export function getHealthTone(status: string): BadgeTone {
  switch (status) {
    case 'HEALTHY':
    case 'ACTIVE':
    case 'COMPLETED':
    case 'INSTALLED':
    case 'RESOLVED':
      return 'success';
    case 'DEGRADED':
    case 'PENDING':
    case 'WARNING':
    case 'RUNNING':
    case 'ACKNOWLEDGED':
    case 'SUSPENDED':
      return 'warning';
    case 'OVERLOADED':
    case 'OFFLINE':
    case 'CRITICAL':
    case 'FAILED':
    case 'REVOKED':
    case 'EXPIRED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export const ErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div
    className="nl-banner nl-banner-danger"
    role="alert"
    aria-live="assertive"
    style={{ flexWrap: 'wrap', alignItems: 'center' }}
  >
    <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
      <strong>Não foi possível concluir agora</strong>
      <div style={{ marginTop: 2 }}>{message}</div>
    </div>
    {onRetry ? (
      <button type="button" className="nl-btn nl-btn-sm nl-btn-secondary" onClick={onRetry}>
        <RefreshCw size={14} aria-hidden="true" /> Tentar novamente
      </button>
    ) : null}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="nl-empty">
    <Inbox size={30} color="var(--nl-text-muted)" aria-hidden="true" />
    <h3 style={{ margin: 0, fontSize: 16 }}>{title}</h3>
    <p style={{ margin: 0, color: 'var(--nl-text-muted)', maxWidth: '52ch' }}>{description}</p>
    {action ? <div style={{ marginTop: 8 }}>{action}</div> : null}
  </div>
);

export const LoadingBlock: React.FC<{ label?: string }> = ({
  label = 'Carregando informações...',
}) => (
  <div className="nl-card nl-loading-card" role="status" aria-live="polite" aria-busy="true">
    <p style={{ margin: 0, color: 'var(--nl-text-muted)', fontWeight: 500 }}>{label}</p>
    <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="nl-skeleton-line" style={{ width: '58%' }} />
      <div className="nl-skeleton-line" style={{ width: '82%' }} />
      <div className="nl-skeleton-line" style={{ width: '40%' }} />
    </div>
  </div>
);

/**
 * Componente dedicado que SEMPRE separa Consumo Medido (WireGuard) de Economia Estimada,
 * com rotulagem obrigatória "Estimativa" conforme contrato v2.0.
 */
export const BandwidthSavingsPanel: React.FC<{
  measuredBytes: number;
  estimatedSavedBytes: number;
  directCount?: number;
  vpnCount?: number;
  disclaimer?: string;
}> = ({ measuredBytes, estimatedSavedBytes, directCount, vpnCount, disclaimer }) => (
  <section className="nl-card" aria-label="Consumo de banda medido versus economia estimada">
    <div className="nl-card-header">
      <div>
        <h2 style={{ margin: 0, fontSize: 16 }}>Tráfego Medido vs. Economia Estimada</h2>
        <p className="nl-page-subtitle">
          Separação auditável entre tráfego real no túnel WireGuard e economia por conexão direta.
        </p>
      </div>
      <StatusBadge tone="warning">Economia = Estimativa</StatusBadge>
    </div>

    <div className="nl-grid-2">
      <div className="nl-kpi-card" style={{ borderTop: '2px solid var(--nl-primary)' }}>
        <div className="nl-kpi-label">
          <span>Consumo Medido na VPN</span>
          <StatusBadge tone="primary">Medido (Real)</StatusBadge>
        </div>
        <div className="nl-kpi-value">{formatBytes(measuredBytes)}</div>
        <div className="nl-kpi-hint">
          Bytes efetivamente contabilizados pelos agentes WireGuard nas VPS.
          {vpnCount !== undefined ? ` Sessões/ativos na VPN: ${vpnCount}.` : ''}
        </div>
      </div>

      <div className="nl-kpi-card" style={{ borderTop: '2px solid var(--nl-warning)' }}>
        <div className="nl-kpi-label">
          <span>Economia de Banda (Estimativa)</span>
          <StatusBadge tone="warning">Estimativa</StatusBadge>
        </div>
        <div className="nl-kpi-value">{formatBytes(estimatedSavedBytes)}</div>
        <div className="nl-kpi-hint">
          {disclaimer ||
            'Estimativa baseada em sessões mantidas em Internet Direta e apps protegidos fora do túnel.'}
          {directCount !== undefined ? ` Conexões diretas: ${directCount}.` : ''}
        </div>
      </div>
    </div>
  </section>
);

export const ProtectedAppsRuleBanner: React.FC = () => (
  <div className="nl-banner nl-banner-info" role="note">
    <ShieldAlert size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
    <div>
      <strong>Regra Imutável de Licenciamento e Smart VPN:</strong> Aplicativos comuns (YouTube,
      Netflix, Prime Video, navegadores, etc.) <strong>não consomem licença</strong> e{' '}
      <strong>aplicativos protegidos NUNCA entram na VPN</strong>. O túnel seletivo opera apenas em
      lista positiva estrita sob demanda.
    </div>
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg';
  onClose: () => void;
  children: React.ReactNode;
}> = ({ open, title, subtitle, size = 'md', onClose, children }) => {
  const titleId = useId();
  const subtitleId = useId();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    if (openModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModalCount += 1;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.tabIndex !== -1 && !el.hasAttribute('disabled'));

        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !modalRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !modalRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="nl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={modalRef} className={`nl-modal ${size === 'lg' ? 'nl-modal-lg' : ''}`}>
        <div className="nl-modal-header">
          <div className="nl-modal-title-group">
            <h2 id={titleId} className="nl-modal-title">
              {title}
            </h2>
            {subtitle ? (
              <p id={subtitleId} className="nl-page-subtitle">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="nl-btn nl-btn-sm nl-btn-secondary nl-modal-close"
            aria-label="Fechar janela"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const InfoNote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="nl-banner nl-banner-info">
    <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
    <div>{children}</div>
  </div>
);
