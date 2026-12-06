import React from 'react';
import {
  BellRing,
  CheckCircle2,
  Clock,
  Monitor,
  Wrench,
} from 'lucide-react';
import type { DeviceScope, HelpRequestAutoRepairStep, HelpRequestItem } from '../types/api';
import { formatRelativeSeen } from '../utils/format';
import { StatusBadge } from './ui';

export interface HelpRequestsBannerProps {
  requests: HelpRequestItem[];
  scope: DeviceScope;
  fixingDeviceId?: string | null;
  resolvingId?: string | null;
  onFixDevice: (request: HelpRequestItem) => void | Promise<void>;
  onViewScreen: (request: HelpRequestItem) => void;
  onResolve: (request: HelpRequestItem) => void | Promise<void>;
}

function formatAutoRepairStep(step: HelpRequestAutoRepairStep): string {
  if (typeof step === 'string') return step;
  if (step.label && step.detail) return `${step.label}: ${step.detail}`;
  return step.label || step.detail || step.step || '';
}

export const HelpRequestsBanner: React.FC<HelpRequestsBannerProps> = ({
  requests,
  scope,
  fixingDeviceId = null,
  resolvingId = null,
  onFixDevice,
  onViewScreen,
  onResolve,
}) => {
  if (!requests || requests.length === 0) {
    return null;
  }

  return (
    <section
      className="nl-v51-help-banner"
      role="region"
      aria-label="Pedidos de ajuda enviados pela TV"
      data-testid="help-requests-banner"
    >
      <div className="nl-v51-help-header">
        <div className="nl-row" style={{ gap: 10, alignItems: 'center' }}>
          <span className="nl-v51-help-icon" aria-hidden="true">
            <BellRing size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h2 className="nl-v51-help-title">
              Clientes pedindo ajuda pela TV ({requests.length})
            </h2>
            <p className="nl-v51-help-subtitle">
              Quem clicou em &quot;Preciso de Ajuda&quot; na TV Box aparece aqui na hora com
              diagnóstico pronto.
            </p>
          </div>
        </div>
        <StatusBadge tone="danger">Atendimento rápido</StatusBadge>
      </div>

      <div className="nl-v51-help-list">
        {requests.map((req) => {
          const isFixing = fixingDeviceId === req.device_id;
          const isResolving = resolvingId === req.id;
          const displayName =
            req.customer_name || req.device_alias || req.device_model || 'TV Box';
          const stepLabels = (req.auto_repair_steps || [])
            .map(formatAutoRepairStep)
            .filter(Boolean);

          return (
            <article
              key={req.id}
              className="nl-v51-help-item"
              data-testid={`help-request-item-${req.id}`}
            >
              <div className="nl-v51-help-item-info">
                <div className="nl-row" style={{ gap: 8, alignItems: 'center' }}>
                  <strong style={{ fontSize: 14.5 }}>{displayName}</strong>
                  {req.device_alias && req.device_alias !== displayName ? (
                    <span className="nl-helper">{req.device_alias}</span>
                  ) : null}
                  {scope === 'master' && req.tenant_name ? (
                    <StatusBadge tone="neutral">{req.tenant_name}</StatusBadge>
                  ) : null}
                  <StatusBadge tone={req.status === 'IN_PROGRESS' ? 'warning' : 'danger'}>
                    {req.status === 'IN_PROGRESS' ? 'Em atendimento' : 'Aguardando ajuda'}
                  </StatusBadge>
                  <span
                    className="nl-helper"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  >
                    <Clock size={12} aria-hidden="true" />
                    {formatRelativeSeen(req.created_at)}
                  </span>
                </div>

                {req.reason ? (
                  <p className="nl-v51-help-reason">
                    <strong>Relato:</strong> {req.reason}
                  </p>
                ) : null}

                {req.auto_repair_attempted ? (
                  <div className="nl-v51-help-autorepair">
                    <span>
                      Auto-reparo na TV:{' '}
                      <strong>
                        {req.auto_repair_resolved
                          ? 'concluído na TV'
                          : 'tentou corrigir sozinho e pediu apoio'}
                      </strong>
                      {stepLabels.length > 0 ? ` (${stepLabels.join(' • ')})` : ''}
                    </span>
                  </div>
                ) : null}
              </div>

              <div className="nl-v51-help-actions">
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-one-click-fix"
                  disabled={isFixing || isResolving}
                  aria-busy={isFixing}
                  data-testid={`help-req-fix-btn-${req.id}`}
                  onClick={() => void onFixDevice(req)}
                >
                  <Wrench size={14} aria-hidden="true" />
                  {isFixing ? 'Consertando...' : 'Consertar TV'}
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-remote-assist"
                  disabled={isResolving}
                  data-testid={`help-req-screen-btn-${req.id}`}
                  onClick={() => onViewScreen(req)}
                >
                  <Monitor size={14} aria-hidden="true" />
                  Ver Tela Agora
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-success"
                  disabled={isResolving}
                  aria-busy={isResolving}
                  data-testid={`help-req-resolve-btn-${req.id}`}
                  onClick={() => void onResolve(req)}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {isResolving ? 'Salvando...' : 'Marcar Resolvido'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};

export default HelpRequestsBanner;
