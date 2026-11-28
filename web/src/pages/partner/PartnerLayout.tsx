import React, { useEffect, useState } from 'react';
import {
  AppWindow,
  BellRing,
  Coins,
  DownloadCloud,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Palette,
  QrCode,
  Tv,
  Users,
} from 'lucide-react';
import { apiClient } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { AppShell, type NavItemConfig } from '../../components/AppShell';
import { TrialCountdownBanner } from '../../components/TrialCountdownBanner';
import type { PlanSummary } from '../../types/api';

export const PARTNER_NAV_ITEMS: NavItemConfig[] = [
  { to: '/partner', label: 'Visão Geral', icon: <LayoutDashboard size={17} />, group: 'Operação', end: true },
  { to: '/partner/customers', label: 'Clientes & Mensalidades', icon: <Users size={17} />, group: 'Operação' },
  { to: '/partner/pix', label: 'PIX & Pagamentos', icon: <QrCode size={17} />, group: 'Operação' },
  { to: '/partner/devices', label: 'Aparelhos (Galeria 16:9)', icon: <Tv size={17} />, group: 'Operação' },
  { to: '/partner/whitelabel', label: 'Editor White Label 16:9', icon: <Palette size={17} />, group: 'Personalização' },
  { to: '/partner/apps', label: 'Aplicativos (APK Direto)', icon: <AppWindow size={17} />, group: 'Personalização' },
  { to: '/partner/licenses', label: 'Licenças & Entitlements', icon: <KeyRound size={17} />, group: 'Operação Técnica' },
  { to: '/partner/installations', label: 'Instalações (Installer)', icon: <DownloadCloud size={17} />, group: 'Operação Técnica' },
  { to: '/partner/credits', label: 'Créditos & Extrato', icon: <Coins size={17} />, group: 'Financeiro Extra' },
  { to: '/partner/alerts', label: 'Alertas', icon: <BellRing size={17} />, group: 'Suporte' },
  { to: '/partner/support', label: 'Suporte & Segurança', icon: <LifeBuoy size={17} />, group: 'Suporte' },
];

export const PartnerLayout: React.FC = () => {
  const { user } = useAuth();
  const [plan, setPlan] = useState<PlanSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getPartnerPlan()
      .then((res) => {
        if (!cancelled) setPlan(res);
      })
      .catch(() => {
        // fallback silencioso se rota ainda não existir em servidor antigo
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isTrial = Boolean(plan && (plan.is_trial || plan.billing_mode === 'TRIAL'));
  const badgeText = isTrial && plan
    ? `Teste Grátis 2h: ${plan.active_clients_count}/${plan.max_clients} clientes`
    : plan && plan.billing_mode === 'FIXED_PLAN'
      ? `Tenant Isolado: ${user?.tenant_id || 'JWT'} • Plano Fixo: ${plan.active_clients_count}/${plan.max_clients} clientes`
      : `Tenant Isolado: ${user?.tenant_id || 'JWT'}`;

  return (
    <AppShell
      panelTitle="NewLauncher Partner"
      panelSubtitle={user?.brand_name || 'Painel do Revendedor'}
      badgeText={badgeText}
      navItems={PARTNER_NAV_ITEMS}
      topBanner={<TrialCountdownBanner plan={plan} />}
    />
  );
};
