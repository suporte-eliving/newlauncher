import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useInRouterContext } from 'react-router-dom';
import { AlertTriangle, Inbox, Info, MoreHorizontal, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { formatNetworkBytes, formatPeriodMonthPtBr } from '../utils/format';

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
    primary: 'rgba(37, 99, 235, 0.55)',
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

const STATUS_LABEL_PT_MAP: Record<string, string> = {
  ACTIVE: 'Ativo',
  SUSPENDED: 'Suspenso',
  EXPIRED: 'Expirado',
  PENDING: 'Pendente',
  COMPLETED: 'Concluído',
  INSTALLED: 'Instalado',
  RUNNING: 'Em andamento',
  FAILED: 'Falhou',
  CANCELLED: 'Cancelado',
  CANCELED: 'Cancelado',
  PAID: 'Pago',
  OPEN: 'Aberto',
  ACKNOWLEDGED: 'Ciente',
  RESOLVED: 'Resolvido',
  CRITICAL: 'Crítico',
  WARNING: 'Atenção',
  INFO: 'Informativo',
  HEALTHY: 'Saudável',
  DEGRADED: 'Degradado',
  OVERLOADED: 'Sobrecarregado',
  OFFLINE: 'Offline',
  ONLINE: 'Online',
  PLAYING: 'Reproduzindo',
  BLOCKED: 'Bloqueado',
  REVOKED: 'Revogado',
  MONTHLY: 'Mensal',
  ANNUAL: 'Anual',
  LIFETIME: 'Vitalício',
  TRIAL: 'Teste',
  FIXED_PLAN: 'Plano Fixo',
  CREDITS: 'Créditos',
  CLEAN: 'Limpa',
  ATTENTION: 'Atenção',
  FIRMWARE_RISK: 'Risco de firmware',
  UNKNOWN: 'Sem dados',
};

export function getStatusLabelPt(status?: string | null): string {
  if (!status) return 'Sem dados';
  const trimmed = status.trim();
  if (!trimmed) return 'Sem dados';
  return STATUS_LABEL_PT_MAP[trimmed.toUpperCase()] ?? trimmed;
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
  periodMonth?: string;
  periodScope?: 'month' | 'all';
}> = ({
  measuredBytes,
  estimatedSavedBytes,
  directCount,
  vpnCount,
  disclaimer,
  periodMonth,
  periodScope,
}) => {
  const formattedMonth = formatPeriodMonthPtBr(periodMonth);
  const isAllHistory = periodScope === 'all';
  const periodLabel = isAllHistory
    ? 'Histórico Total'
    : formattedMonth
      ? `Mês ${formattedMonth}`
      : 'Mês Atual';

  return (
    <section className="nl-card" aria-label="Consumo de banda medido versus economia estimada">
      <div className="nl-card-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>
            Tráfego Medido vs. Economia Estimada ({periodLabel})
          </h2>
          <p className="nl-page-subtitle">
            {isAllHistory
              ? 'Acumulado histórico — separação auditável entre tráfego real no túnel WireGuard e economia por conexão direta.'
              : `Consolidado do mês atual${formattedMonth ? ` (${formattedMonth})` : ''} — separação auditável entre tráfego real no túnel WireGuard e economia por conexão direta.`}
          </p>
        </div>
        <div className="nl-row" style={{ gap: 6 }}>
          <StatusBadge tone="neutral">{periodLabel}</StatusBadge>
          <StatusBadge tone="warning">Economia = Estimativa</StatusBadge>
        </div>
      </div>

      <div className="nl-grid-2">
        <div className="nl-kpi-card" style={{ borderTop: '2px solid var(--nl-primary)' }}>
          <div className="nl-kpi-label">
            <span>Consumo Medido na VPN</span>
            <StatusBadge tone="primary">Medido (Real)</StatusBadge>
          </div>
          <div className="nl-kpi-value nl-tabular">{formatNetworkBytes(measuredBytes)}</div>
          <div className="nl-kpi-hint">
            Tráfego real contabilizado pelos agentes WireGuard nas VPS ({isAllHistory ? 'acumulado' : 'mês atual'}).
            {vpnCount !== undefined ? ` Sessões/ativos na VPN: ${vpnCount}.` : ''}
          </div>
        </div>

        <div className="nl-kpi-card" style={{ borderTop: '2px solid var(--nl-warning)' }}>
          <div className="nl-kpi-label">
            <span>Economia de Banda (Estimativa)</span>
            <StatusBadge tone="warning">Estimativa</StatusBadge>
          </div>
          <div className="nl-kpi-value nl-tabular">{formatNetworkBytes(estimatedSavedBytes)}</div>
          <div className="nl-kpi-hint">
            {disclaimer ||
              'Estimativa baseada em sessões mantidas em Internet Direta e apps protegidos fora do túnel.'}
            {directCount !== undefined ? ` Conexões diretas: ${directCount}.` : ''}
          </div>
        </div>
      </div>
    </section>
  );
};

export const ProtectedAppsRuleBanner: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  if (compact) {
    return (
      <div className="nl-inline-note" role="note">
        <ShieldAlert size={15} aria-hidden="true" />
        <span>
          <strong>Regra Smart VPN:</strong> Apps comuns não consomem licença e apps protegidos nunca
          entram na VPN.
        </span>
      </div>
    );
  }

  return (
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
};

export const Modal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg';
  footer?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ open, title, subtitle, size = 'md', footer, onClose, children }) => {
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
        {footer ? <div className="nl-modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
};

export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick?: () => void;
  href?: string;
  download?: boolean;
  external?: boolean;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  disabled?: boolean;
  dividerBefore?: boolean;
  group?: string;
  testId?: string;
}

export const ActionMenu: React.FC<{
  label?: string;
  ariaLabel?: string;
  items: ActionMenuItem[];
  align?: 'left' | 'right';
  size?: 'sm' | 'md';
  testId?: string;
}> = ({ label, ariaLabel, items, align = 'right', size = 'sm', testId }) => {
  const inRouter = useInRouterContext();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; openUp: boolean } | null>(null);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popWidth = popoverRef.current?.offsetWidth || 236;
    const popHeight = popoverRef.current?.offsetHeight || Math.min(items.length * 40 + 24, 340);
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;

    let left = align === 'right' ? rect.right - popWidth : rect.left;
    left = Math.max(12, Math.min(left, vw - popWidth - 12));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < popHeight && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(12, rect.top - Math.min(popHeight, spaceAbove) - 6)
      : Math.min(vh - 60, rect.bottom + 6);

    setCoords({ top, left, openUp });
  };

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, align, items.length]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inTrigger = containerRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      if (!inTrigger && !inPopover) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (event.key === 'Tab') {
        setOpen(false);
        return;
      }

      if (
        (event.key === 'ArrowDown' ||
          event.key === 'ArrowUp' ||
          event.key === 'Home' ||
          event.key === 'End') &&
        popoverRef.current
      ) {
        const focusables = Array.from(
          popoverRef.current.querySelectorAll<HTMLElement>(
            '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])',
          ),
        );
        if (focusables.length === 0) return;

        event.preventDefault();
        const currentIndex = focusables.indexOf(document.activeElement as HTMLElement);

        if (event.key === 'Home') {
          focusables[0].focus();
        } else if (event.key === 'End') {
          focusables[focusables.length - 1].focus();
        } else if (event.key === 'ArrowDown') {
          const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % focusables.length;
          focusables[nextIndex].focus();
        } else if (event.key === 'ArrowUp') {
          const prevIndex =
            currentIndex <= 0 ? focusables.length - 1 : (currentIndex - 1) % focusables.length;
          focusables[prevIndex].focus();
        }
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  let lastGroup: string | undefined;

  const popoverNode = open ? (
    <div
      ref={popoverRef}
      id={menuId}
      role="menu"
      aria-label={ariaLabel || label || 'Menu de ações'}
      className={`nl-action-menu-popover nl-action-menu-popover-${align}${
        coords?.openUp ? ' nl-action-menu-popover-up' : ''
      }`}
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : { top: '-9999px', left: '-9999px' }
      }
    >
      {items.map((item, idx) => {
        const showGroup = Boolean(item.group && item.group !== lastGroup);
        const showDivider = item.dividerBefore || (showGroup && idx > 0);
        if (item.group) {
          lastGroup = item.group;
        }

        const toneClass =
          item.tone && item.tone !== 'default' ? ` nl-action-menu-item-${item.tone}` : '';
        const itemClass = `nl-action-menu-item${toneClass}`;
        const useSpaLink = Boolean(
          item.href &&
            !item.disabled &&
            item.href.startsWith('/') &&
            !item.href.startsWith('//') &&
            !item.download &&
            !item.external &&
            inRouter,
        );

        return (
          <React.Fragment key={item.key}>
            {showDivider ? <div className="nl-action-menu-divider" role="separator" /> : null}
            {showGroup ? (
              <div className="nl-action-menu-group" role="presentation">
                {item.group}
              </div>
            ) : null}
            {useSpaLink && item.href ? (
              <Link
                role="menuitem"
                to={item.href}
                className={itemClass}
                data-testid={item.testId}
                onClick={() => {
                  item.onClick?.();
                  setOpen(false);
                }}
              >
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span>{item.label}</span>
              </Link>
            ) : item.href && !item.disabled ? (
              <a
                role="menuitem"
                href={item.href}
                download={item.download}
                target={item.external ? '_blank' : undefined}
                rel={item.external ? 'noreferrer' : undefined}
                className={itemClass}
                data-testid={item.testId}
                onClick={() => {
                  item.onClick?.();
                  setOpen(false);
                }}
              >
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span>{item.label}</span>
              </a>
            ) : item.href && item.disabled ? (
              <span
                role="menuitem"
                aria-disabled="true"
                className={itemClass}
                data-testid={item.testId}
              >
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span>{item.label}</span>
              </span>
            ) : (
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                className={itemClass}
                data-testid={item.testId}
                onClick={() => {
                  if (item.disabled) return;
                  setOpen(false);
                  item.onClick?.();
                }}
              >
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span>{item.label}</span>
              </button>
            )}
          </React.Fragment>
        );
      })}
    </div>
  ) : null;

  return (
    <div ref={containerRef} className="nl-action-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`nl-btn nl-btn-secondary ${size === 'sm' ? 'nl-btn-sm' : ''} ${
          label ? '' : 'nl-action-menu-icon-only'
        }`.trim()}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel || (!label ? 'Mais ações' : undefined)}
        data-testid={testId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
        {label ? <span>{label}</span> : null}
      </button>

      {popoverNode && typeof document !== 'undefined'
        ? createPortal(popoverNode, document.body)
        : popoverNode}
    </div>
  );
};

export interface SectionTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
  testId?: string;
}

export function SectionTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  ariaLabel = 'Seções',
  className,
}: {
  tabs: SectionTabItem<T>[];
  activeTab: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}): React.ReactElement {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (tabs.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = tabs[nextIndex];
      onChange(targetTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div
      className={className ? `nl-tabs ${className}` : 'nl-tabs'}
      role="tablist"
      aria-label={ariaLabel}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            className={`nl-tab${isActive ? ' active' : ''}`}
            data-testid={tab.testId}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {tab.icon ? (
              <span className="nl-tab-icon" aria-hidden="true">
                {tab.icon}
              </span>
            ) : null}
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null ? (
              <span className="nl-tab-badge">{tab.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export const InfoNote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="nl-banner nl-banner-info">
    <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
    <div>{children}</div>
  </div>
);
