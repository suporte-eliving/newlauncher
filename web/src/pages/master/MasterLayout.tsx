import React from 'react';
import {
  Activity,
  AppWindow,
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
import { AppShell, type NavItemConfig } from '../../components/AppShell';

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

export const MasterLayout: React.FC = () => (
  <AppShell
    panelTitle="NewLauncher Master"
    panelSubtitle="Operação Global • Super Admin"
    badgeText="Ambiente Master (Auditoria Obrigatória)"
    navItems={MASTER_NAV_ITEMS}
  />
);

export { Activity };
