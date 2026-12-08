import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { StatusBadge } from './ui';

export interface NavItemConfig {
  to: string;
  label: string;
  icon: React.ReactNode;
  group?: string;
  end?: boolean;
}

interface AppShellProps {
  panelTitle: string;
  panelSubtitle: string;
  badgeText: string;
  navItems: NavItemConfig[];
  topBanner?: React.ReactNode;
  headerActions?: React.ReactNode;
  topbarRightText?: string;
}

function getFriendlyRoleLabel(role?: string): string {
  if (role === 'reseller_owner') return 'Dono da Revenda';
  if (role === 'reseller_tech') return 'Técnico';
  return role || 'Revendedor';
}

export const AppShell: React.FC<AppShellProps> = ({
  panelTitle,
  panelSubtitle,
  badgeText,
  navItems,
  topBanner,
  headerActions,
  topbarRightText,
}) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!sidebarOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        menuBtnRef.current?.focus();
      }
      return;
    }

    wasOpenRef.current = true;
    closeBtnRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const prevOverflow = document.body.style.overflow;
    if (window.innerWidth <= 1024) {
      document.body.style.overflow = 'hidden';
    }

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [sidebarOpen]);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  let lastGroup: string | undefined;

  return (
    <div className="nl-shell">
      <a href="#main-content" className="skip-link">
        Pular para o conteúdo principal
      </a>

      <button
        type="button"
        className={`nl-sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        aria-label="Fechar menu lateral"
        aria-hidden={!sidebarOpen}
        tabIndex={sidebarOpen ? 0 : -1}
        onClick={() => setSidebarOpen(false)}
      />

      <aside
        id="nl-sidebar-nav"
        className={`nl-sidebar ${sidebarOpen ? 'open' : ''}`}
        aria-label={`Navegação ${panelTitle}`}
      >
        <div className="nl-sidebar-brand">
          <div className="nl-brand-mark" aria-hidden="true">
            NL
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="nl-sidebar-title">{panelTitle}</div>
            <div className="nl-sidebar-subtitle">{panelSubtitle}</div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="nl-btn nl-btn-sm nl-btn-secondary nl-mobile-menu-btn"
            aria-label="Fechar menu lateral"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Menu principal" style={{ flex: 1 }}>
          <ul className="nl-nav-list">
            {navItems.map((item) => {
              const showGroup = item.group && item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <React.Fragment key={item.to}>
                  {showGroup ? <li className="nl-nav-group-label">{item.group}</li> : null}
                  <li>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => `nl-nav-link ${isActive ? 'active' : ''}`}
                      onClick={() => setSidebarOpen(false)}
                    >
                      <span aria-hidden="true" style={{ display: 'inline-flex', flexShrink: 0 }}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </NavLink>
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
        </nav>

        <div className="nl-sidebar-footer">
          <div className="nl-sidebar-user">
            <div className="nl-sidebar-user-email">{user?.email}</div>
            <div>
              Perfil:{' '}
              <strong>
                {user?.role === 'super_admin' ? user.role : getFriendlyRoleLabel(user?.role)}
              </strong>
            </div>
            {user?.role === 'super_admin' && user?.tenant_id ? (
              <div className="nl-mono" style={{ fontSize: 11, marginTop: 2 }}>
                Tenant: {user.tenant_id}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="nl-btn nl-btn-sm nl-btn-secondary"
            style={{ width: '100%' }}
            onClick={handleLogout}
          >
            <LogOut size={15} aria-hidden="true" /> Sair com segurança
          </button>
        </div>
      </aside>

      <div className="nl-main-area">
        <header className="nl-topbar">
          <div className="nl-row" style={{ gap: 10, minWidth: 0, flexWrap: 'nowrap' }}>
            <button
              ref={menuBtnRef}
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary nl-mobile-menu-btn"
              aria-label="Abrir menu de navegação"
              aria-expanded={sidebarOpen}
              aria-controls="nl-sidebar-nav"
              onClick={() => setSidebarOpen((prev) => !prev)}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <StatusBadge tone="primary" title={badgeText}>
              <ShieldCheck size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{badgeText}</span>
            </StatusBadge>
          </div>

          {headerActions || topbarRightText?.trim() || user?.mfa_enabled ? (
            <div className="nl-row nl-topbar-meta">
              {headerActions}
              {topbarRightText?.trim() ? (
                <span className="nl-topbar-hint">{topbarRightText.trim()}</span>
              ) : null}
              {user?.mfa_enabled ? <StatusBadge tone="success">MFA TOTP Ativo</StatusBadge> : null}
            </div>
          ) : null}
        </header>

        <main id="main-content" className="nl-content" tabIndex={-1}>
          {topBanner}
          <Outlet />
        </main>
      </div>
    </div>
  );
};
