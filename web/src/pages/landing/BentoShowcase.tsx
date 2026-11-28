import React, { memo, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Broom,
  ChatCircleText,
  CheckCircle,
  Desktop,
  DeviceMobile,
  Key,
  Lightning,
  LockKey,
  ShieldCheck,
  SlidersHorizontal,
  UploadSimple,
} from './icons';

const PROTECTED_PILLS = ['Netflix', 'YouTube', 'Disney+', 'Prime Video', 'Globoplay', 'Play Store'];

const LIVE_PIX_EVENTS = [
  { bank: 'Nubank', amount: 'R$ 35,02', customer: 'Cláudia Mendes' },
  { bank: 'Banco Inter', amount: 'R$ 40,07', customer: 'Roberto Alves' },
  { bank: 'PicPay', amount: 'R$ 35,14', customer: 'Marcos Teixeira' },
  { bank: 'Caixa', amount: 'R$ 35,05', customer: 'Fernanda Souza' },
] as const;

const LivePixNotificationTicker: React.FC = memo(() => {
  const prefersReducedMotion = useReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % LIVE_PIX_EVENTS.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [prefersReducedMotion]);

  const current = LIVE_PIX_EVENTS[index];

  return (
    <div data-testid="bento-live-pix-ticker">
      <div
        style={{
          padding: '10px 12px',
          borderRadius: 10,
          background: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          fontSize: '0.78rem',
          marginBottom: 8,
        }}
      >
        <strong>{current.bank}</strong> • Você recebeu{' '}
        <strong className="nl-site-mono">{current.amount}</strong>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: '0.76rem', color: '#a7f3d0' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <CheckCircle size={14} weight="bold" aria-hidden="true" />
          Identificado por centavos ({current.amount} · {current.customer})
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Lightning size={14} weight="bold" aria-hidden="true" />
          PAGO +1 mês • TV Destravada • Taxa R$ 0,00
        </span>
      </div>
    </div>
  );
});

LivePixNotificationTicker.displayName = 'LivePixNotificationTicker';

function handleSpotlightPointerMove(event: React.PointerEvent<HTMLElement>): void {
  if (event.pointerType !== 'mouse') return;
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
}

export const BentoShowcase: React.FC = memo(() => {
  const prefersReducedMotion = useReducedMotion();

  const reveal = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 0, y: 16 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: 0.18 },
        transition: { duration: 0.35, ease: [0.23, 1, 0.32, 1] as const },
      };

  return (
    <section id="recursos" className="nl-site-section" aria-labelledby="recursos-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <span className="nl-site-kicker">
            <SlidersHorizontal size={14} weight="bold" aria-hidden="true" />
            Arquitetura feita para revendedores
          </span>
          <h2 id="recursos-titulo" className="nl-site-h2">
            Cada recurso resolve uma dor real de quem opera TV Box todo dia
          </h2>
          <p className="nl-site-sub">
            Zero configuração complicada em terminal, zero taxa de gateway bancário e zero bloqueio de streaming na casa do cliente.
          </p>
        </div>

        {/* Linha 1 Assimétrica (1.55fr 1fr): Smart VPN Seletiva + Limpeza On-Device */}
        <div className="nl-site-bento-row-1" id="smart-vpn">
          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  marginBottom: 12,
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    color: '#6ee7b7',
                  }}
                >
                  <ShieldCheck size={16} weight="duotone" aria-hidden="true" />
                  Roteamento Positivo Exclusivo
                </span>
                <span className="nl-site-mono" style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                  VPS BR São Paulo • 9 ms
                </span>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                  gap: 10,
                  marginBottom: 12,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(16, 185, 129, 0.14)',
                    border: '1px solid rgba(16, 185, 129, 0.42)',
                  }}
                >
                  <div style={{ fontSize: '0.72rem', color: '#6ee7b7', fontWeight: 700, marginBottom: 3 }}>
                    SOMENTE QUANDO PRECISA
                  </div>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>App de TV Autorizado</div>
                  <div style={{ fontSize: '0.74rem', color: '#d1fae5', marginTop: 2 }}>
                    Tenta internet direta primeiro; entra na Smart VPN apenas se a rota cair.
                  </div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px solid rgba(255, 255, 255, 0.09)',
                  }}
                >
                  <div style={{ fontSize: '0.72rem', color: '#9ca3af', fontWeight: 700, marginBottom: 3 }}>
                    37 APPS PROTEGIDOS FORA DA VPN
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {PROTECTED_PILLS.map((app) => (
                      <span
                        key={app}
                        style={{
                          fontSize: '0.72rem',
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: 'rgba(16, 185, 129, 0.1)',
                          border: '1px solid rgba(16, 185, 129, 0.25)',
                          color: '#d1fae5',
                          fontWeight: 600,
                        }}
                      >
                        {app}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Smart VPN Seletiva (nunca trava YouTube ou Netflix)</h3>
              <p className="nl-site-bento-desc">
                Lista positiva estrita no núcleo WireGuard. Apenas o aplicativo de TV autorizado pode usar o túnel sob demanda — streaming, bancos e sistema permanecem 100% na internet direta da casa.
              </p>
            </div>
          </motion.article>

          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 700 }}>
                  <Broom size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Limpeza On-Device
                </span>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '2px 9px',
                    borderRadius: 999,
                    background: 'rgba(16, 185, 129, 0.16)',
                    border: '1px solid rgba(16, 185, 129, 0.42)',
                    color: '#6ee7b7',
                  }}
                >
                  Protegida
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.8rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d1d5db' }}>
                  <span>Compatibilidade</span>
                  <strong className="nl-site-mono">MXQ Android 5–14</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d1d5db' }}>
                  <span>Proteção anti-brick</span>
                  <strong style={{ color: '#6ee7b7' }}>Firmware intacto</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d1d5db' }}>
                  <span>Comando remoto</span>
                  <strong className="nl-site-mono">1 clique no painel</strong>
                </div>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Limpeza segura feita para TV Box antiga</h3>
              <p className="nl-site-bento-desc">
                Neutraliza adware, limpadores falsos e lixo acumulado na memória sem tocar no YouTube, Netflix, Play Store ou no seu aplicativo de TV.
              </p>
            </div>
          </motion.article>
        </div>

        {/* Linha 2 Assimétrica (1fr 1.15fr 1.35fr): PIX Automático Grátis + Ativação 30s + Painel Leigo */}
        <div className="nl-site-bento-row-2">
          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.76rem', color: '#6ee7b7', fontWeight: 700, marginBottom: 10 }}>
                <DeviceMobile size={15} weight="duotone" aria-hidden="true" />
                Nubank, Inter, Itaú, Caixa, PicPay
              </div>
              <LivePixNotificationTicker />
            </div>

            <div>
              <h3 className="nl-site-bento-title">PIX Automático 100% Grátis</h3>
              <p className="nl-site-bento-desc">
                Receba direto na sua conta bancária sem pagar taxa de gateway. Centavos identificadores e o aviso do celular dão baixa automática e destravam a TV.
              </p>
            </div>
          </motion.article>

          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ fontSize: '0.74rem', color: '#9ca3af', marginBottom: 8, fontWeight: 600 }}>
                Código curto direto na TV Box (sem PC)
              </div>
              <div
                className="nl-site-mono"
                style={{
                  fontSize: '1.45rem',
                  fontWeight: 700,
                  letterSpacing: '0.16em',
                  textAlign: 'center',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.38)',
                  color: '#f4f5f7',
                  marginBottom: 10,
                }}
              >
                A7K4-9M2P
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: '0.74rem', color: '#9ca3af' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Key size={13} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Digita no controle
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Desktop size={13} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Ou Installer Windows
                </span>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Ativação em 30s — Sem PC ou Com PC</h3>
              <p className="nl-site-bento-desc">
                Instale o APK v3.0.1 e digite o código de 8 dígitos na própria TV Box — ou use o NewLauncher Installer Windows via Wi-Fi para configurar em lote.
              </p>
            </div>
          </motion.article>

          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <UploadSimple size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>APK em 1 clique</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Lê pacote e versão sozinho</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <ChatCircleText size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Mensagem na TV</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Aviso grande com QR Code</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <LockKey size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Trava / Destrava</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>16 comandos assinados</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <SlidersHorizontal size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Carrossel &amp; Troca</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Remove TV antiga em 1 clique</div>
                </div>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Painel feito para revendedores leigos</h3>
              <p className="nl-site-bento-desc">
                Tudo semi-preenchido em Português: arraste o APK sem digitar pacote Android, edite o carrossel lateral com prévia 16:9 ao vivo e controle todas as TVs do celular ou PC.
              </p>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
});

BentoShowcase.displayName = 'BentoShowcase';
