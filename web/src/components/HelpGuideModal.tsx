import React, { useState } from 'react';
import { CheckCircle2, HelpCircle } from 'lucide-react';
import { Modal } from './ui';

export interface HelpGuideStep {
  title: string;
  description: string;
}

export interface HelpGuideButtonProps {
  buttonLabel?: string;
  title: string;
  subtitle?: string;
  imageSrc?: string;
  imageAlt?: string;
  steps: HelpGuideStep[];
  tip?: string;
  testId?: string;
}

export const HelpGuideButton: React.FC<HelpGuideButtonProps> = ({
  buttonLabel,
  title,
  subtitle,
  imageSrc,
  imageAlt,
  steps,
  tip,
  testId,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="nl-btn nl-btn-secondary nl-btn-sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={testId}
        onClick={() => setOpen(true)}
      >
        <HelpCircle size={15} aria-hidden="true" />
        <span>{buttonLabel || 'Como funciona?'}</span>
      </button>

      <Modal open={open} title={title} subtitle={subtitle} size="md" onClose={() => setOpen(false)}>
        <div
          data-testid={testId ? `${testId}-modal` : 'help-guide-modal'}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          {imageSrc ? (
            <div
              style={{
                borderRadius: 14,
                overflow: 'hidden',
                border: '1px solid var(--nl-border)',
                background: 'rgba(9, 9, 11, 0.6)',
              }}
            >
              <img
                src={imageSrc}
                alt={imageAlt || title}
                loading="lazy"
                style={{
                  width: '100%',
                  maxHeight: 260,
                  objectFit: 'cover',
                  display: 'block',
                }}
              />
            </div>
          ) : null}

          <ol
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {steps.map((step, index) => (
              <li
                key={`${index}-${step.title}`}
                className="nl-subcard"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                }}
              >
                <span
                  aria-hidden="true"
                  className="nl-tabular"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 999,
                    background: 'rgba(12, 92, 171, 0.28)',
                    border: '1px solid rgba(59, 130, 246, 0.45)',
                    color: '#93c5fd',
                    fontSize: 13,
                    fontWeight: 700,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  {index + 1}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--nl-text)' }}>
                    {step.title}
                  </div>
                  <p
                    style={{
                      margin: '3px 0 0',
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      color: 'var(--nl-text-muted)',
                    }}
                  >
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {tip ? (
            <div className="nl-banner nl-banner-success" role="note">
              <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{tip}</div>
            </div>
          ) : null}

          <div className="nl-modal-actions" style={{ marginTop: 2 }}>
            <button type="button" className="nl-btn nl-btn-primary" onClick={() => setOpen(false)}>
              Entendi, fechar
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
};

export default HelpGuideButton;
