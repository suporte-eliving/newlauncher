import React, { useCallback, useEffect, useState } from 'react';
import {
  AppWindow,
  BellRing,
  BookOpen,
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
import {
  PARTNER_TOUR_STORAGE_KEY,
  PartnerOnboardingTourModal,
} from '../../components/PartnerOnboardingTourModal';
import { PartnerQuotaBar, QUOTAS_UPDATED_EVENT } from '../../components/PartnerQuotaBar';
import { TrialCountdownBanner } from '../../components/TrialCountdownBanner';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import type { PartnerQuotaSummary, PlanSummary, UpgradeItemCode } from '../../types/api';

export const PARTNER_NAV_ITEMS: NavItemConfig[] = [
  { to: '/partner', label: 'Início (Passo a Passo)', icon: <LayoutDashboard size={17} />, group: 'Dia a Dia', end: true },
  { to: '/partner/customers', label: 'Meus Clientes', icon: <Users size={17} />, group: 'Dia a Dia' },
  { to: '/partner/pix', label: 'PIX & Pagamentos', icon: <QrCode size={17} />, group: 'Dia a Dia' },
  { to: '/partner/devices', label: 'TVs Conectadas', icon: <Tv size={17} />, group: 'Dia a Dia' },
  { to: '/partner/whitelabel', label: 'Visual da Minha TV', icon: <Palette size={17} />, group: 'Minha Marca' },
  { to: '/partner/apps', label: 'Meu App de TV (APK)', icon: <AppWindow size={17} />, group: 'Minha Marca' },
  { to: '/partner/licenses', label: 'Licenças Ativas', icon: <KeyRound size={17} />, group: 'Ferramentas' },
  { to: '/partner/installations', label: 'Instalar na TV Box', icon: <DownloadCloud size={17} />, group: 'Ferramentas' },
  { to: '/partner/credits', label: 'Meus Créditos', icon: <Coins size={17} />, group: 'Ferramentas' },
  { to: '/partner/alerts', label: 'Avisos', icon: <BellRing size={17} />, group: 'Ferramentas' },
  { to: '/partner/support', label: 'Ajuda & Suporte', icon: <LifeBuoy size={17} />, group: 'Ferramentas' },
];

function shouldAutoOpenOnboardingTour(): boolean {
  if (typeof window === 'undefined' || import.meta.env.VITEST) {
    return false;
  }
  try {
    return window.localStorage.getItem(PARTNER_TOUR_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

export const PartnerLayout: React.FC = () => {
  const { user } = useAuth();
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeDefaultItem, setUpgradeDefaultItem] = useState<UpgradeItemCode>('CHANGE_CREDITS_3');
  const [upgradeReason, setUpgradeReason] = useState<string | undefined>(undefined);
  const [tourOpen, setTourOpen] = useState<boolean>(() => shouldAutoOpenOnboardingTour());

  const loadPlanAndQuotas = useCallback(async () => {
    const [planRes, quotasRes] = await Promise.all([
      apiClient.getPartnerPlan().catch(() => null),
      apiClient.getPartnerQuotas().catch(() => null),
    ]);
    if (planRes) setPlan(planRes);
    if (quotasRes) setQuotas(quotasRes);
  }, []);

  useEffect(() => {
    void loadPlanAndQuotas();
    const onUpdated = () => {
      void loadPlanAndQuotas();
    };
    window.addEventListener(QUOTAS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(QUOTAS_UPDATED_EVENT, onUpdated);
    };
  }, [loadPlanAndQuotas]);

  const isTrial = Boolean(plan && (plan.is_trial || plan.billing_mode === 'TRIAL'));
  const badgeText = isTrial && plan
    ? `Teste Grátis 2h: ${plan.active_clients_count}/${plan.max_clients} clientes`
    : plan && plan.billing_mode === 'FIXED_PLAN'
      ? `${user?.brand_name || 'Sua Revenda'} • ${plan.active_clients_count}/${plan.max_clients} clientes`
      : user?.brand_name || 'Sua Revenda';

  return (
    <>
      <AppShell
        panelTitle="NewLauncher Partner"
        panelSubtitle={user?.brand_name || 'Painel do Revendedor'}
        badgeText={badgeText}
        navItems={PARTNER_NAV_ITEMS}
        topbarRightText="Conexão Inteligente Ativa"
        headerActions={
          <button
            type="button"
            className="nl-btn nl-btn-sm nl-btn-primary"
            data-testid="open-partner-tour-btn"
            onClick={() => setTourOpen(true)}
          >
            <BookOpen size={14} aria-hidden="true" /> Tutorial Interativo
          </button>
        }
        topBanner={
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <TrialCountdownBanner plan={plan} />
            <PartnerQuotaBar
              quotas={quotas}
              onOpenUpgrade={(itemCode, reason) => {
                setUpgradeDefaultItem(itemCode || 'CHANGE_CREDITS_3');
                setUpgradeReason(reason);
                setUpgradeOpen(true);
              }}
            />
          </div>
        }
      />

      <PartnerOnboardingTourModal
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        brandName={user?.brand_name}
      />

      <UpgradePixModal
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        quotas={quotas}
        defaultItemCode={upgradeDefaultItem}
        blockedReason={upgradeReason}
        onOrderPaid={(nextQuotas) => {
          if (nextQuotas) setQuotas(nextQuotas);
          void loadPlanAndQuotas();
        }}
      />
    </>
  );
};
