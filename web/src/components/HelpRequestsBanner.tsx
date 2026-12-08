import React, { useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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

const INITIAL_VISIBLE_COUNT = 2;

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
  const [expanded, setExpanded] = useState(false);

  if (!requests || requests.length === 0) {
    return null;
  }

  const hiddenCount = Math.max(0, requests.length - INITIAL_VISIBLE_COUNT);
  const visibleRequests = expanded ? requests : requests.slice(0, INITIAL_VISIBLE_COUNT);

  return (
    <section
      className="nl-card"
      role="region"
      aria-label="Pedidos de ajuda enviados pela TV"
      data-testid="help-requests-banner"
      style={{
        padding: '14px 16px',
        borderColor: 'rgba(239, 68, 68, 0.3)',
        borderLeft: '3px solid var(--nl-danger)',
        background: 'linear-gradient(180deg, rgba(239, 68, 68, 0.07), var(--nl-surface) 60%)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div className="nl-between" style={{ gap: 10, alignItems: 'center' }}>
        <div className="nl-row" style={{ gap: 10, alignItems: 'center', minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 32,
              height: 32,
              borderRadius: 'var(--nl-radius-sm)',
              background: 'var(--nl-danger-soft)',
              color: '#fca5a5',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <BellRing size={16} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                margin: 0,
                fontSize: 14.5,
                fontWeight: 700,
                color: 'var(--nl-text)',
                lineHeight: 1.3,
              }}
            >
              Clientes pedindo ajuda pela TV ({requests.length})
            </h2>
            <p className="nl-helper" style={{ margin: '2px 0 0' }}>
              Quem clicou em &quot;Preciso de Ajuda&quot; na TV aparece aqui com diagnóstico pronto.
            </p>
          </div>
        </div>
        <StatusBadge tone="danger">Atendimento rápido</StatusBadge>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {visibleRequests.map((req, index) => {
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
              data-testid={`help-request-item-${req.id}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: index === 0 ? '10px 0 8px' : '10px 0 8px',
                borderTop: '1px solid var(--nl-border)',
                minWidth: 0,
              }}
            >
              <div
                style={{
                  flex: '1 1 260px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div className="nl-row" style={{ gap: 8, alignItems: 'center' }}>
                  <strong style={{ fontSize: 14, color: 'var(--nl-text)' }}>{displayName}</strong>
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
                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: 'var(--nl-text)',
                      lineHeight: 1.4,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    <span style={{ color: 'var(--nl-text-muted)' }}>Relato:</span> {req.reason}
                  </p>
                ) : null}

                {req.auto_repair_attempted ? (
                  <div className="nl-helper" style={{ fontSize: 12, lineHeight: 1.4 }}>
                    Auto-reparo na TV:{' '}
                    <strong style={{ color: 'var(--nl-text)' }}>
                      {req.auto_repair_resolved
                        ? 'concluído na TV'
                        : 'tentou corrigir sozinho e pediu apoio'}
                    </strong>
                    {stepLabels.length > 0 ? ` (${stepLabels.join(' • ')})` : ''}
                  </div>
                ) : null}
              </div>

              <div className="nl-v51-help-actions">
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-primary"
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
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  disabled={isResolving}
                  data-testid={`help-req-screen-btn-${req.id}`}
                  onClick={() => onViewScreen(req)}
                >
                  <Monitor size={14} aria-hidden="true" />
                  Ver Tela Agora
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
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

      {hiddenCount > 0 ? (
        <div
          style={{
            borderTop: '1px solid var(--nl-border)',
            paddingTop: 8,
            display: 'flex',
            justifyContent: 'flex-start',
          }}
        >
          <button
            type="button"
            className="nl-btn nl-btn-ghost nl-btn-sm"
            aria-expanded={expanded}
            data-testid="help-requests-toggle-more-btn"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <>
                <ChevronUp size={14} aria-hidden="true" /> Mostrar menos chamados
              </>
            ) : (
              <>
                <ChevronDown size={14} aria-hidden="true" /> Ver mais {hiddenCount}{' '}
                {hiddenCount === 1 ? 'chamado' : 'chamados'}
              </>
            )}
          </button>
        </div>
      ) : null}
    </section>
  );
};

export default HelpRequestsBanner;
