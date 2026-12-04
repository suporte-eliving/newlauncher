import React from 'react';
import { AppWindow, Coins, Image, Sparkles, Zap } from 'lucide-react';
import type { PartnerQuotaSummary, UpgradeItemCode } from '../types/api';
import { StatusBadge } from './ui';

export const QUOTAS_UPDATED_EVENT = 'nl:partner-quotas-updated';

export function emitQuotasUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUOTAS_UPDATED_EVENT));
  }
}

interface PartnerQuotaBarProps {
  quotas: PartnerQuotaSummary | null;
  onOpenUpgrade: (defaultItemCode?: UpgradeItemCode, reason?: string) => void;
}

export const PartnerQuotaBar: React.FC<PartnerQuotaBarProps> = ({ quotas, onOpenUpgrade }) => {
  if (!quotas) return null;

  const ai = quotas.ai;
  const aiBlocked = !ai.allowed;
  const aiCompactText = quotas.is_trial
    ? `Degustação IA: ${ai.demo_used}/${ai.demo_limit}`
    : aiBlocked
      ? 'IA GPT-6 Luna: bloqueada'
      : `IA GPT-6 Luna: ${ai.days_remaining} ${ai.days_remaining === 1 ? 'dia' : 'dias'}`;

  const defaultUpgradeItem: UpgradeItemCode = quotas.is_trial
    ? 'ACTIVATE_PLAN_100'
    : aiBlocked
      ? 'AI_30_DAYS'
      : 'CHANGE_CREDITS_3';

  return (
    <section
      className="nl-quota-bar"
      aria-label="Resumo de cotas e créditos do revendedor"
      data-testid="partner-quota-bar"
    >
      <div className="nl-quota-items">
        <span className="nl-quota-chip">
          <Image size={13} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
          <span>
            Imagem grátis:{' '}
            <strong className="nl-tabular">
              {quotas.free_image_remaining}/{quotas.free_image_quota_total}
            </strong>
          </span>
        </span>

        <span className="nl-quota-chip">
          <AppWindow size={13} aria-hidden="true" style={{ color: '#a78bfa', flexShrink: 0 }} />
          <span>
            App grátis:{' '}
            <strong className="nl-tabular">
              {quotas.free_app_remaining}/{quotas.free_app_quota_total}
            </strong>
          </span>
        </span>

        <span className="nl-quota-chip">
          <Coins size={13} aria-hidden="true" style={{ color: '#fbbf24', flexShrink: 0 }} />
          <span>
            Créditos: <strong className="nl-tabular">{quotas.change_credits}</strong>
          </span>
        </span>

        <StatusBadge tone={aiBlocked ? 'danger' : quotas.is_trial ? 'warning' : 'success'}>
          <Sparkles size={12} aria-hidden="true" />
          {aiCompactText}
        </StatusBadge>
      </div>

      <button
        type="button"
        className="nl-btn nl-btn-sm nl-btn-primary"
        onClick={() => onOpenUpgrade(defaultUpgradeItem)}
      >
        <Zap size={14} aria-hidden="true" /> Recarregar / Liberar
      </button>
    </section>
  );
};
