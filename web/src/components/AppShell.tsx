import React, { useState } from 'react';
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
  topbarRightText = 'Smart VPN: Lista Positiva Estrita',
}) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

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

      <aside
        className={`nl-sidebar ${sidebarOpen ? 'open' : ''}`}
        aria-label={`Navegação ${panelTitle}`}
      >
        <div className="nl-sidebar-brand">
          <div className="nl-brand-mark" aria-hidden="true">
            NL
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.2 }}>{panelTitle}</div>
            <div style={{ fontSize: 11.5, color: 'var(--nl-text-muted)' }}>{panelSubtitle}</div>
          </div>
          <button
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

        <div
          style={{
            marginTop: 16,
            paddingTop: 12,
            borderTop: '1px solid var(--nl-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--nl-text-muted)' }}>
            <div style={{ color: 'var(--nl-text)', fontWeight: 600, wordBreak: 'break-all' }}>
              {user?.email}
            </div>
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
          <div className="nl-row">
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary nl-mobile-menu-btn"
              aria-label="Abrir menu de navegação"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen((prev) => !prev)}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <StatusBadge tone="primary">
              <ShieldCheck size={12} aria-hidden="true" /> {badgeText}
            </StatusBadge>
          </div>

          <div className="nl-row" style={{ fontSize: 12.5, color: 'var(--nl-text-muted)' }}>
            {headerActions}
            <span>{topbarRightText}</span>
            {user?.mfa_enabled ? <StatusBadge tone="success">MFA TOTP Ativo</StatusBadge> : null}
          </div>
        </header>

        <main id="main-content" className="nl-content" tabIndex={-1}>
          {topBanner}
          <Outlet />
        </main>
      </div>
    </div>
  );
};
