import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AppWindow,
  ArrowLeft,
  ArrowLeftRight,
  BellRing,
  BookOpen,
  Coins,
  Download,
  DownloadCloud,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Palette,
  QrCode,
  ShieldCheck,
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
  { to: '/partner', label: 'Início', icon: <LayoutDashboard size={17} />, group: 'Dia a Dia', end: true },
  { to: '/partner/customers', label: 'Meus Clientes', icon: <Users size={17} />, group: 'Dia a Dia' },
  { to: '/partner/devices', label: 'TVs Conectadas', icon: <Tv size={17} />, group: 'Dia a Dia' },
  { to: '/partner/pix', label: 'PIX & Pagamentos', icon: <QrCode size={17} />, group: 'Dia a Dia' },

  { to: '/partner/whitelabel', label: 'Visual da Minha TV', icon: <Palette size={17} />, group: 'Minha TV' },
  { to: '/partner/apps', label: 'Meu App de TV (APK)', icon: <AppWindow size={17} />, group: 'Minha TV' },

  { to: '/partner/downloads', label: 'Downloads', icon: <Download size={17} />, group: 'Downloads & Ajuda' },
  { to: '/partner/installations', label: 'Instalar na TV Box', icon: <DownloadCloud size={17} />, group: 'Downloads & Ajuda' },
  { to: '/partner/support', label: 'Ajuda & Suporte', icon: <LifeBuoy size={17} />, group: 'Downloads & Ajuda' },

  { to: '/partner/licenses', label: 'Licenças Ativas', icon: <KeyRound size={17} />, group: 'Conta' },
  { to: '/partner/credits', label: 'Meus Créditos', icon: <Coins size={17} />, group: 'Conta' },
  { to: '/partner/alerts', label: 'Avisos', icon: <BellRing size={17} />, group: 'Conta' },
];

export const PARTNER_CRM_SYNC_NAV_ITEM: NavItemConfig = {
  to: '/partner/crm-sync',
  label: 'Integração CRM',
  icon: <ArrowLeftRight size={17} />,
  group: 'Conta',
};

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
  const { user, isMaster, ownBrandName } = useAuth();
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeDefaultItem, setUpgradeDefaultItem] = useState<UpgradeItemCode>('CHANGE_CREDITS_3');
  const [upgradeReason, setUpgradeReason] = useState<string | undefined>(undefined);
  const [tourOpen, setTourOpen] = useState<boolean>(() => !isMaster && shouldAutoOpenOnboardingTour());

  const loadPlanAndQuotas = useCallback(async () => {
    const [planRes, quotasRes] = await Promise.all([
      apiClient.getPartnerPlan().catch(() => null),
      isMaster ? Promise.resolve(null) : apiClient.getPartnerQuotas().catch(() => null),
    ]);
    if (planRes) setPlan(planRes);
    if (quotasRes) setQuotas(quotasRes);
  }, [isMaster]);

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

  const isTrial = !isMaster && Boolean(plan && (plan.is_trial || plan.billing_mode === 'TRIAL'));
  const crmSyncAllowed = user?.crm_sync_allowed === true || plan?.crm_sync_allowed === true;
  const visibleNavItems = useMemo(
    () => (crmSyncAllowed ? [...PARTNER_NAV_ITEMS, PARTNER_CRM_SYNC_NAV_ITEM] : PARTNER_NAV_ITEMS),
    [crmSyncAllowed],
  );
  const badgeText = isMaster
    ? `${ownBrandName} • Sua Revenda`
    : isTrial && plan
      ? `Teste Grátis 2h: ${plan.active_clients_count}/${plan.max_clients} clientes`
      : plan && plan.billing_mode === 'FIXED_PLAN'
        ? `${user?.brand_name || 'Sua Revenda'} • ${plan.active_clients_count}/${plan.max_clients} clientes`
        : user?.brand_name || 'Sua Revenda';

  const topBanner = isMaster ? (
    <div className="nl-owner-partner-bar" role="status" data-testid="owner-partner-context-bar">
      <div className="nl-row" style={{ gap: 8, minWidth: 0, flex: '1 1 240px' }}>
        <ShieldCheck size={16} aria-hidden="true" style={{ flexShrink: 0, color: '#93c5fd' }} />
        <span>
          Você está gerenciando sua revenda própria: <strong>{ownBrandName}</strong>
        </span>
      </div>
      <Link
        to="/master"
        className="nl-btn nl-btn-sm nl-btn-secondary"
        data-testid="owner-back-to-master-btn"
      >
        <ArrowLeft size={14} aria-hidden="true" /> Voltar ao Painel Master
      </Link>
    </div>
  ) : (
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
  );

  return (
    <>
      <AppShell
        panelTitle="NewLauncher Partner"
        panelSubtitle={isMaster ? ownBrandName : user?.brand_name || 'Painel do Revendedor'}
        badgeText={badgeText}
        navItems={visibleNavItems}
        topbarRightText="Conexão Inteligente Ativa"
        headerActions={
          <button
            type="button"
            className="nl-btn nl-btn-sm nl-btn-ghost"
            data-testid="open-partner-tour-btn"
            onClick={() => setTourOpen(true)}
          >
            <BookOpen size={14} aria-hidden="true" /> Ajuda / Tutorial
          </button>
        }
        topBanner={topBanner}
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
