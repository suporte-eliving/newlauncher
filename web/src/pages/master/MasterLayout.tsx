import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  AppWindow,
  ArrowRight,
  BellRing,
  Coins,
  DownloadCloud,
  FileSearch,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Palette,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  ShieldBan,
  Sparkles,
  Tv,
  Users,
  Wallet,
} from 'lucide-react';
import { apiClient } from '../../api/client';
import { AppShell, type NavItemConfig } from '../../components/AppShell';
import type { MonetizationSettings } from '../../types/api';

const PLACEHOLDER_PIX_DIGITS = new Set(['5511999990000', '11999990000', '999990000']);

export function isMasterPixKeyPending(rawKey?: string | null): boolean {
  const trimmed = (rawKey || '').trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, '');
  if (digits && PLACEHOLDER_PIX_DIGITS.has(digits)) return true;
  if (trimmed.toUpperCase() === 'NEWLAUNCHER') return true;
  return false;
}

export const MASTER_NAV_ITEMS: NavItemConfig[] = [
  { to: '/master', label: 'Visão Geral', icon: <LayoutDashboard size={17} />, group: 'Operação', end: true },
  { to: '/master/resellers', label: 'Revendedores', icon: <Users size={17} />, group: 'Operação' },
  { to: '/master/monetization', label: 'Monetização & IA', icon: <Sparkles size={17} />, group: 'Operação' },
  { to: '/master/customers', label: 'Clientes', icon: <Users size={17} />, group: 'Operação' },
  { to: '/master/devices', label: 'Aparelhos', icon: <Tv size={17} />, group: 'Operação' },
  { to: '/master/licenses', label: 'Licenças', icon: <KeyRound size={17} />, group: 'Operação' },
  { to: '/master/credits', label: 'Créditos', icon: <Coins size={17} />, group: 'Operação' },

  { to: '/master/applications', label: 'Aplicativos & Versões', icon: <AppWindow size={17} />, group: 'Plataforma & VPN' },
  { to: '/master/protected-apps', label: 'Apps Protegidos', icon: <ShieldBan size={17} />, group: 'Plataforma & VPN' },
  { to: '/master/themes', label: 'Temas & Banners', icon: <Palette size={17} />, group: 'Plataforma & VPN' },
  { to: '/master/vpn-servers', label: 'Servidores VPN', icon: <Server size={17} />, group: 'Plataforma & VPN' },
  { to: '/master/bandwidth', label: 'Banda & Economia', icon: <Gauge size={17} />, group: 'Plataforma & VPN' },

  { to: '/master/installations', label: 'Instalações', icon: <DownloadCloud size={17} />, group: 'Governança' },
  { to: '/master/updates', label: 'Atualizações', icon: <RefreshCw size={17} />, group: 'Governança' },
  { to: '/master/alerts', label: 'Alertas', icon: <BellRing size={17} />, group: 'Governança' },
  { to: '/master/finance', label: 'Financeiro', icon: <Wallet size={17} />, group: 'Governança' },
  { to: '/master/security', label: 'Segurança', icon: <ShieldAlert size={17} />, group: 'Governança' },
  { to: '/master/audit', label: 'Auditoria', icon: <FileSearch size={17} />, group: 'Governança' },
  { to: '/master/settings', label: 'Configurações', icon: <Settings size={17} />, group: 'Governança' },
];

export const MasterLayout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [monetization, setMonetization] = useState<MonetizationSettings | null>(null);

  useEffect(() => {
    let cancelled = false;

    const loadMonetization = async () => {
      try {
        const cfg = await apiClient.getMasterMonetizationSettings();
        if (!cancelled) {
          setMonetization(cfg);
        }
      } catch {
        // Silencioso em erro para não bloquear a navegação do Master
      }
    };

    void loadMonetization();

    const handleUpdated = (event: Event) => {
      const detail = (event as CustomEvent<MonetizationSettings | undefined>).detail;
      if (detail && !cancelled) {
        setMonetization(detail);
      } else {
        void loadMonetization();
      }
    };

    window.addEventListener('nl:master-monetization-updated', handleUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('nl:master-monetization-updated', handleUpdated);
    };
  }, []);

  const pixPending = monetization ? isMasterPixKeyPending(monetization.master_pix_key) : false;
  const aiPending = monetization ? !monetization.ai_api_key_configured : false;
  const isMonetizationRoute = location.pathname.startsWith('/master/monetization');
  const hasPendingSetup = (pixPending || aiPending) && !isMonetizationRoute;

  const pendingDescription =
    pixPending && aiPending
      ? 'configure sua Chave PIX Master e sua Chave IA GPT-6 Luna'
      : pixPending
        ? 'configure sua Chave PIX Master para receber dos revendedores'
        : 'configure sua Chave IA GPT-6 Luna (OpenAI ou OpenRouter)';

  const topBanner = hasPendingSetup ? (
    <div
      className="nl-banner nl-banner-warning"
      role="status"
      data-testid="master-setup-pending-banner"
      style={{
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 280px' }}>
        <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, color: '#fbbf24' }} />
        <span>
          <strong>Configuração pendente para vender:</strong> {pendingDescription}
        </span>
      </div>

      <button
        type="button"
        className="nl-btn nl-btn-warning"
        style={{ minHeight: 44 }}
        onClick={() => navigate('/master/monetization')}
      >
        Configurar Agora
        <ArrowRight size={15} aria-hidden="true" />
      </button>
    </div>
  ) : null;

  return (
    <AppShell
      panelTitle="NewLauncher Master"
      panelSubtitle="Operação Global • Super Admin"
      badgeText="Painel Master"
      navItems={MASTER_NAV_ITEMS}
      topBanner={topBanner}
    />
  );
};

export { Activity };
