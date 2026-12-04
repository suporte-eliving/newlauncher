import React, { useEffect, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Rocket } from 'lucide-react';
import { Modal } from './ui';

export const PARTNER_TOUR_STORAGE_KEY = 'nl_partner_onboarding_v41_seen';

export interface PartnerOnboardingTourModalProps {
  open: boolean;
  onClose: () => void;
  brandName?: string;
}

interface TourStepDefinition {
  title: string;
  description: string;
  imageSrc: string;
  imageAlt: string;
  ctaLabel: string;
  route: string;
}

const TOUR_STEPS: readonly TourStepDefinition[] = [
  {
    title: '1. Envie o APK do seu App de TV',
    description:
      'Suba o aplicativo de canais que você usa. Depois disso, quando seu cliente clicar em TV na TV Box, o app baixa sozinho!',
    imageSrc: '/guides/guide-step1-app.jpg',
    imageAlt: 'Passo 1: Envie o APK do seu aplicativo de TV e sua logo no painel',
    ctaLabel: 'Enviar meu App',
    route: '/partner/apps',
  },
  {
    title: '2. Cadastre o cliente e pegue o link pronto',
    description:
      'Ao adicionar um cliente, o painel gera na hora um link curto (ex.: nossacidade.site/482915) para você mandar no WhatsApp.',
    imageSrc: '/guides/guide-step2-customer-link.jpg',
    imageAlt: 'Passo 2: Cadastre o cliente e compartilhe o link curto no WhatsApp',
    ctaLabel: 'Ir para Meus Clientes',
    route: '/partner/customers',
  },
  {
    title: '3. Como funciona na TV Box do cliente',
    description:
      'O cliente digita nossacidade.site/CODIGO no Google da TV Box, baixa o NewLauncher, coloca o código e pronto: clicou em TV baixa os canais, clicou em Limpar acelera a TV Box!',
    imageSrc: '/guides/guide-step3-tvbox-install.jpg',
    imageAlt: 'Passo 3: Cliente acessa o link na TV Box, instala o NewLauncher e usa TV ou Limpar',
    ctaLabel: 'Ver Visual da TV',
    route: '/partner/whitelabel',
  },
  {
    title: '4. Receba PIX e libere a TV sozinho (Opcional)',
    description:
      'Sem mensalidade de banco: seu celular avisa o painel quando cair um PIX, renova +1 mês e destrava a TV do cliente automaticamente.',
    imageSrc: '/guides/guide-pix-auto.jpg',
    imageAlt: 'Passo 4: Receba PIX automático e libere a TV do cliente sem taxas',
    ctaLabel: 'Configurar PIX',
    route: '/partner/pix',
  },
];

function readTourHiddenPreference(): boolean {
  try {
    return window.localStorage.getItem(PARTNER_TOUR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeTourHiddenPreference(hide: boolean): void {
  try {
    if (hide) {
      window.localStorage.setItem(PARTNER_TOUR_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(PARTNER_TOUR_STORAGE_KEY);
    }
  } catch {
    // ignora restrição de storage em navegadores privados
  }
}

const TourModalContent: React.FC<
  PartnerOnboardingTourModalProps & { onNavigate: (route: string) => void }
> = ({ open, onClose, brandName, onNavigate }) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => readTourHiddenPreference());

  useEffect(() => {
    if (open) {
      setStepIndex(0);
      setDontShowAgain(readTourHiddenPreference());
    }
  }, [open]);

  const currentStep = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const handleToggleDontShow = (checked: boolean) => {
    setDontShowAgain(checked);
    writeTourHiddenPreference(checked);
  };

  const handleClose = () => {
    writeTourHiddenPreference(dontShowAgain);
    onClose();
  };

  const handleGoNow = () => {
    writeTourHiddenPreference(dontShowAgain);
    onClose();
    onNavigate(currentStep.route);
  };

  return (
    <Modal
      open={open}
      title={brandName ? `Guia Rápido — ${brandName}` : 'Guia Rápido do Painel'}
      subtitle={`Passo ${stepIndex + 1} de ${TOUR_STEPS.length} — Tudo explicado sem complicação.`}
      size="md"
      onClose={handleClose}
    >
      <div
        data-testid="partner-onboarding-tour-modal"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {/* Indicadores de passos com navegação de teclado WAI-ARIA */}
        <div
          role="tablist"
          aria-label="Passos do tutorial"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          {TOUR_STEPS.map((step, idx) => {
            const active = idx === stepIndex;
            return (
              <button
                key={step.route}
                id={`tour-step-tab-${idx}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="tour-step-panel"
                aria-label={`Ir para passo ${idx + 1}`}
                className={`nl-tour-step-tab nl-tabular ${active ? 'active' : ''}`}
                onClick={() => setStepIndex(idx)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setStepIndex((idx + 1) % TOUR_STEPS.length);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setStepIndex((idx - 1 + TOUR_STEPS.length) % TOUR_STEPS.length);
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    setStepIndex(0);
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    setStepIndex(TOUR_STEPS.length - 1);
                  }
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: active ? '#34d399' : 'rgba(255, 255, 255, 0.3)',
                    flexShrink: 0,
                  }}
                />
                Passo {idx + 1}
              </button>
            );
          })}
        </div>

        <div
          id="tour-step-panel"
          role="tabpanel"
          aria-labelledby={`tour-step-tab-${stepIndex}`}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          {/* Ilustração visual grande do passo */}
          <div
            style={{
              borderRadius: 14,
              overflow: 'hidden',
              border: '1px solid var(--nl-border)',
              background: '#09090b',
            }}
          >
            <img
              src={currentStep.imageSrc}
              alt={currentStep.imageAlt}
              style={{
                width: '100%',
                maxHeight: 280,
                objectFit: 'cover',
                display: 'block',
              }}
            />
          </div>

          {/* Título e explicação em português simples */}
          <div
            className="nl-subcard"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--nl-text)' }}>
              {currentStep.title}
            </h3>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: '#d4d4d8' }}>
              {currentStep.description}
            </p>
          </div>
        </div>

        {/* Botão principal de ação direta */}
        <button
          type="button"
          className="nl-btn nl-btn-success"
          data-testid="tour-go-now-btn"
          onClick={handleGoNow}
          style={{
            width: '100%',
            minHeight: 48,
            fontSize: 14.5,
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.28), rgba(5, 150, 105, 0.34))',
            borderColor: 'rgba(52, 211, 153, 0.6)',
            color: '#ecfdf5',
          }}
        >
          <Rocket size={16} aria-hidden="true" />
          <span>Ir fazer agora: {currentStep.ctaLabel}</span>
        </button>

        {/* Preferência + navegação Voltar / Próximo */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            paddingTop: 8,
            borderTop: '1px solid var(--nl-border)',
          }}
        >
          <label
            className="nl-checkbox-row"
            style={{
              fontSize: 13,
              color: 'var(--nl-text-muted)',
            }}
          >
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => handleToggleDontShow(e.target.checked)}
              style={{ accentColor: '#10b981' }}
            />
            <span>Não abrir automaticamente no próximo acesso</span>
          </label>

          <div className="nl-row" style={{ gap: 8 }}>
            <button
              type="button"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              disabled={isFirst}
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Voltar
            </button>

            {isLast ? (
              <button
                type="button"
                className="nl-btn nl-btn-primary nl-btn-sm"
                onClick={handleClose}
              >
                <Check size={15} aria-hidden="true" />
                Concluir
              </button>
            ) : (
              <button
                type="button"
                className="nl-btn nl-btn-primary nl-btn-sm"
                onClick={() => setStepIndex((prev) => Math.min(TOUR_STEPS.length - 1, prev + 1))}
              >
                Próximo
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};

const RoutedPartnerOnboardingTourModal: React.FC<PartnerOnboardingTourModalProps> = (props) => {
  const navigate = useNavigate();
  return <TourModalContent {...props} onNavigate={(route) => navigate(route)} />;
};

export const PartnerOnboardingTourModal: React.FC<PartnerOnboardingTourModalProps> = (props) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RoutedPartnerOnboardingTourModal {...props} />;
  }
  return (
    <TourModalContent
      {...props}
      onNavigate={(route) => {
        if (typeof window !== 'undefined') {
          window.location.assign(route);
        }
      }}
    />
  );
};

export default PartnerOnboardingTourModal;
