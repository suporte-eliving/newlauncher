import React, { useEffect, useState } from 'react';
import { AlertTriangle, Clock, Sparkles } from 'lucide-react';
import type { PlanSummary } from '../types/api';
import { StatusBadge } from './ui';

export function formatCountdownHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, '0')).join(':');
}

export function resolveInitialRemainingSeconds(plan: {
  remaining_seconds?: number | null;
  plan_expires_at?: string | null;
  trial_expired?: boolean;
}): number {
  if (plan.trial_expired) return 0;
  if (typeof plan.remaining_seconds === 'number' && Number.isFinite(plan.remaining_seconds)) {
    return Math.max(0, Math.floor(plan.remaining_seconds));
  }
  if (plan.plan_expires_at) {
    const expMs = new Date(plan.plan_expires_at).getTime();
    if (!Number.isNaN(expMs)) {
      return Math.max(0, Math.floor((expMs - Date.now()) / 1000));
    }
  }
  return 0;
}

interface TrialCountdownBannerProps {
  plan: PlanSummary | null;
}

export const TrialCountdownBanner: React.FC<TrialCountdownBannerProps> = ({ plan }) => {
  const isTrial = Boolean(plan && (plan.is_trial || plan.billing_mode === 'TRIAL'));
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    plan ? resolveInitialRemainingSeconds(plan) : 0,
  );

  useEffect(() => {
    if (!plan || !isTrial) return;
    setSecondsLeft(resolveInitialRemainingSeconds(plan));
  }, [plan, isTrial]);

  const hasTimeRemaining = secondsLeft > 0;

  useEffect(() => {
    if (!plan || !isTrial || plan.trial_expired || !hasTimeRemaining) return;

    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [plan, isTrial, hasTimeRemaining]);

  if (!plan || !isTrial) return null;

  const isExpired = Boolean(plan.trial_expired || secondsLeft <= 0);
  const used = plan.active_clients_count ?? 0;
  const max = plan.max_clients || 5;

  if (isExpired) {
    return (
      <div
        className="nl-banner nl-banner-danger"
        role="alert"
        aria-live="assertive"
        data-testid="trial-expired-banner"
        style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
      >
        <div className="nl-row" style={{ gap: 10 }}>
          <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>
            <strong>Seu teste grátis de 2 horas terminou.</strong> Fale com o administrador para ativar o{' '}
            <strong>Plano Revendedor (R$ 100 pagamento único · até 100 clientes)</strong>.
          </span>
        </div>
        <StatusBadge tone="danger">
          {used}/{max} clientes usados • Expirado
        </StatusBadge>
      </div>
    );
  }

  return (
    <div
      className="nl-banner nl-banner-warning"
      role="status"
      data-testid="trial-countdown-banner"
      style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
    >
      <div className="nl-row" style={{ gap: 10 }}>
        <Sparkles size={17} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>
          <strong>Teste Grátis 2h ativo</strong> — você pode cadastrar até <strong className="nl-tabular">{max} clientes</strong> sem cartão e testar tudo ao vivo!
        </span>
      </div>
      <div className="nl-row" style={{ gap: 8 }}>
        <StatusBadge tone="warning">
          {used}/{max} clientes usados
        </StatusBadge>
        <span
          className="nl-badge nl-badge-primary nl-mono nl-tabular"
          data-testid="trial-countdown-clock"
          aria-live="off"
          aria-label={`Tempo restante do teste: ${formatCountdownHms(secondsLeft)}`}
          style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}
        >
          <Clock size={12} aria-hidden="true" /> {formatCountdownHms(secondsLeft)}
        </span>
      </div>
    </div>
  );
};
