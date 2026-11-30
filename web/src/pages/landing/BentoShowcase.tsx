import React, { memo, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Broom,
  Camera,
  ChatCircleText,
  CheckCircle,
  DeviceMobile,
  DownloadSimple,
  Key,
  Lightning,
  LockKey,
  MagicWand,
  Microphone,
  NotePencil,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
} from './icons';
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../../security/protectedApps';

const PROTECTED_PILLS = [
  'Netflix',
  'YouTube',
  'Disney+',
  'Prime Video',
  'Globoplay',
  'Max',
  'Paramount+',
  'Play Store',
];

const LIVE_PIX_EVENTS = [
  { bank: 'Nubank', amount: 'R$ 35,02', customer: 'Cláudia Mendes' },
  { bank: 'Banco Inter', amount: 'R$ 40,07', customer: 'Roberto Alves' },
  { bank: 'PicPay', amount: 'R$ 35,14', customer: 'Marcos Teixeira' },
  { bank: 'Caixa', amount: 'R$ 35,05', customer: 'Fernanda Souza' },
] as const;

const AI_BATCH_SAMPLE = [
  { name: 'Ana Paula Ferreira', phone: '(11) 98421-3301', due: 'Dia 10', price: 'R$ 35,00' },
  { name: 'Carlos Eduardo Lima', phone: '(21) 99104-8820', due: 'Dia 15', price: 'R$ 40,00' },
  { name: 'Juliana Rocha Santos', phone: '(31) 98765-4412', due: 'Dia 20', price: 'R$ 35,00' },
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
  const [aiPreviewMode, setAiPreviewMode] = useState<'photo' | 'voice'>('photo');

  const reveal = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 1, y: 0 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: 'some' as const },
        transition: { duration: 0.25, ease: [0.23, 1, 0.32, 1] as const },
      };

  return (
    <section id="recursos" className="nl-site-section" aria-labelledby="recursos-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <span className="nl-site-kicker">
            <SlidersHorizontal size={14} weight="bold" aria-hidden="true" />
            Recursos v4.3 feitos para revendedores
          </span>
          <h2 id="recursos-titulo" className="nl-site-h2">
            Tudo o que você precisa para profissionalizar sua revenda
          </h2>
          <p className="nl-site-sub">
            Cadastros por IA (foto ou voz), entrada direta na TV em 3 segundos, controle remoto total e PIX automático sem taxa.
          </p>
        </div>

        {/* Destaque v4.3: Cadastros por IA (Foto em lote e Cadastro por Voz) */}
        <motion.article
          className="nl-site-bento-card nl-site-bento-ai-hero"
          data-testid="bento-ai-cadastros"
          onPointerMove={handleSpotlightPointerMove}
          {...reveal}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <span className="nl-site-kicker" style={{ marginBottom: 0 }}>
              <Sparkle size={14} weight="bold" aria-hidden="true" />
              Cadastros por IA
            </span>
            <h3 className="nl-site-bento-title" style={{ fontSize: 'clamp(1.25rem, 2.2vw, 1.65rem)', margin: 0 }}>
              Cadastros por IA: Foto em lote e Cadastro por Voz
            </h3>
            <p className="nl-site-bento-desc" style={{ fontSize: '0.93rem' }}>
              Fotografe seu caderno, print do WhatsApp ou planilha com <strong>5 a 20 clientes de uma vez</strong> — ou dite falando no celular. O sistema organiza nome, telefone, vencimento e mensalidade em uma tabela editável para você revisar antes de salvar.
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span
                style={{
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: 999,
                  background: 'rgba(16, 185, 129, 0.16)',
                  border: '1px solid rgba(16, 185, 129, 0.42)',
                  color: '#a7f3d0',
                }}
              >
                Foto de caderno, WhatsApp ou planilha
              </span>
              <span
                style={{
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  padding: '5px 10px',
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  color: '#e5e7eb',
                }}
              >
                Ditado por voz no celular
              </span>
              <span
                style={{
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  padding: '5px 10px',
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  color: '#d1d5db',
                }}
              >
                Revisão editável antes de salvar
              </span>
            </div>
          </div>

          <div className="nl-site-bento-visual">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Modo de demonstração de Cadastros por IA">
                <button
                  type="button"
                  className="nl-site-sim-state-btn"
                  aria-pressed={aiPreviewMode === 'photo'}
                  onClick={() => setAiPreviewMode('photo')}
                >
                  <Camera size={13} weight="bold" aria-hidden="true" />
                  Foto em lote (5–20)
                </button>
                <button
                  type="button"
                  className="nl-site-sim-state-btn"
                  aria-pressed={aiPreviewMode === 'voice'}
                  onClick={() => setAiPreviewMode('voice')}
                >
                  <Microphone size={13} weight="bold" aria-hidden="true" />
                  Cadastro por voz
                </button>
              </div>
              <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: '#6ee7b7', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <NotePencil size={13} weight="bold" aria-hidden="true" />
                Revisão editável antes de salvar
              </span>
            </div>

            {aiPreviewMode === 'photo' ? (
              <div data-testid="bento-ai-photo-preview" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    fontSize: '0.76rem',
                    color: '#d1d5db',
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: 'rgba(255, 255, 255, 0.03)',
                    border: '1px dashed rgba(16, 185, 129, 0.45)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <MagicWand size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                    Foto enviada: caderno-clientes.jpg (12 linhas lidas)
                  </span>
                  <span className="nl-site-mono" style={{ color: '#6ee7b7', fontSize: '0.7rem' }}>
                    Leitura por IA • 1,8s
                  </span>
                </div>

                {AI_BATCH_SAMPLE.map((row) => (
                  <div
                    key={row.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 9,
                      background: 'rgba(16, 185, 129, 0.08)',
                      border: '1px solid rgba(16, 185, 129, 0.25)',
                      fontSize: '0.76rem',
                    }}
                  >
                    <div>
                      <strong style={{ color: '#f4f5f7' }}>{row.name}</strong>
                      <div className="nl-site-mono" style={{ fontSize: '0.68rem', color: '#9ca3af' }}>
                        {row.phone}
                      </div>
                    </div>
                    <div className="nl-site-mono" style={{ display: 'flex', gap: 8, color: '#a7f3d0', fontWeight: 600 }}>
                      <span>{row.due}</span>
                      <span>{row.price}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div data-testid="bento-ai-voice-preview" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.4)',
                    fontSize: '0.8rem',
                    color: '#ecfdf5',
                    lineHeight: 1.5,
                  }}
                >
                  &ldquo;Cadastrar Roberto Alves, WhatsApp 11 98765-4321, vence todo dia 10, mensalidade 35 reais.&rdquo;
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 8,
                    fontSize: '0.75rem',
                  }}
                >
                  <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <div style={{ fontSize: '0.67rem', color: '#9ca3af' }}>Nome detectado</div>
                    <strong>Roberto Alves</strong>
                  </div>
                  <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <div style={{ fontSize: '0.67rem', color: '#9ca3af' }}>WhatsApp</div>
                    <strong className="nl-site-mono">(11) 98765-4321</strong>
                  </div>
                  <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <div style={{ fontSize: '0.67rem', color: '#9ca3af' }}>Vencimento</div>
                    <strong className="nl-site-mono">Dia 10</strong>
                  </div>
                  <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <div style={{ fontSize: '0.67rem', color: '#9ca3af' }}>Mensalidade</div>
                    <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>R$ 35,00</strong>
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.article>

        {/* Linha 1 Assimétrica (1.55fr 1fr): Smart VPN Econômica + Controle Total à Distância e Limpar TV */}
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
                  Smart VPN Econômica
                </span>
                <span className="nl-site-mono" style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                  Desligada no uso normal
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
                    LIGA SÓ QUANDO PRECISA
                  </div>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>App de TV Autorizado</div>
                  <div style={{ fontSize: '0.74rem', color: '#d1fae5', marginTop: 2 }}>
                    Fica desligada com internet boa. Só liga se a operadora bloquear e desliga na hora ao apertar Voltar ou Home.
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
                    {NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} APPS SEMPRE FORA DA VPN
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
              <h3 className="nl-site-bento-title">Smart VPN Econômica (YouTube e Netflix sempre livres)</h3>
              <p className="nl-site-bento-desc">
                Fica desligada quando a internet direta está boa, gerando economia real. Só liga no seu app de TV se a operadora bloquear e desliga na hora ao sair (Voltar ou Home), mantendo {NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} apps oficiais (YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, Paramount+, Claro tv+, Vivo Play, SKY+, bancos e Play Store) sempre fora da VPN.
              </p>
            </div>
          </motion.article>

          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 700 }}>
                  <Broom size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Controle Total à Distância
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
                  Em 1 clique
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.78rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#d1d5db' }}>
                  <strong style={{ color: '#f4f5f7' }}>Limpar TV Turbo</strong>
                  <span style={{ color: '#a7f3d0' }}>Remove vírus e travamentos</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#d1d5db' }}>
                  <strong style={{ color: '#f4f5f7' }}>Troca de App remota</strong>
                  <span style={{ color: '#a7f3d0' }}>Exclui antigos e instala novo APK</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#d1d5db' }}>
                  <strong style={{ color: '#f4f5f7' }}>Login direto na TV</strong>
                  <span style={{ color: '#a7f3d0' }}>Envia Usuário e Senha na tela</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#d1d5db' }}>
                  <strong style={{ color: '#f4f5f7' }}>Trava e Avisos</strong>
                  <span style={{ color: '#a7f3d0' }}>Destrava na hora ao pagar</span>
                </div>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Controle à distância e Limpar TV em 1 clique</h3>
              <p className="nl-site-bento-desc">
                Resolva tudo pelo celular sem ir na casa do cliente: otimize qualquer TV Box ou Android TV (de Mi Box e Fire TV a TX3, X96 e MXQ), remova apps indesejados, instale novo app de TV e envie usuário e senha direto para a tela.
              </p>
            </div>
          </motion.article>
        </div>

        {/* Linha 2 Assimétrica (1fr 1.15fr 1.35fr): PIX Taxa Zero + Link Curto + Sua Marca em 3s */}
        <div className="nl-site-bento-row-2">
          <motion.article
            className="nl-site-bento-card"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-site-bento-visual">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.76rem', color: '#6ee7b7', fontWeight: 700, marginBottom: 10 }}>
                <DeviceMobile size={15} weight="duotone" aria-hidden="true" />
                Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago
              </div>
              <LivePixNotificationTicker />
            </div>

            <div>
              <h3 className="nl-site-bento-title">PIX Automático Taxa Zero</h3>
              <p className="nl-site-bento-desc">
                Receba direto na sua conta (Nubank, Inter, Itaú, Caixa, PicPay ou Mercado Pago) com taxa R$ 0,00. O sistema identifica quem pagou pelos centavos e destrava a TV sozinho.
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
                Link pronto para mandar no WhatsApp
              </div>
              <div
                style={{
                  textAlign: 'center',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.38)',
                  marginBottom: 10,
                }}
              >
                <div
                  className="nl-site-mono"
                  style={{
                    fontSize: 'clamp(0.95rem, 1.3vw, 1.12rem)',
                    fontWeight: 700,
                    color: '#f4f5f7',
                    overflowWrap: 'anywhere',
                  }}
                >
                  nossacidade.site/482915
                </div>
                <div
                  className="nl-site-mono"
                  style={{
                    fontSize: '0.74rem',
                    fontWeight: 600,
                    color: '#a7f3d0',
                    marginTop: 4,
                  }}
                >
                  Código na TV: 482 915
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: '0.74rem', color: '#9ca3af' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Key size={13} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Instala sem PC
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <DownloadSimple size={13} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Ou pelo Pendrive
                </span>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Link curto do cliente — instala sem PC ou no Pendrive</h3>
              <p className="nl-site-bento-desc">
                Ao cadastrar o cliente, o link sai pronto na hora. Ele abre no celular, na TV Box ou Android TV, clica em baixar e digita 6 números — ou você instala pelo Pendrive em segundos.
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
                  <Play size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Entra na TV em 3s</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Modo Fácil para idosos e leigos</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <ChatCircleText size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Mensagem na TV</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Avisos claros direto na tela</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <LockKey size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Trava Remota</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Com QR PIX legível a 3m</div>
                </div>
                <div style={{ padding: '9px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', fontSize: '0.76rem' }}>
                  <SlidersHorizontal size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399', marginBottom: 4 }} />
                  <div style={{ fontWeight: 700 }}>Prévia 16:9 ao Vivo</div>
                  <div style={{ color: '#9ca3af', fontSize: '0.7rem' }}>Teste cores e logo na hora</div>
                </div>
              </div>
            </div>

            <div>
              <h3 className="nl-site-bento-title">Sua marca na TV + Entrada direta em 3 segundos</h3>
              <p className="nl-site-bento-desc">
                Simule cores, logo, banners e atalhos na prévia 16:9 ao vivo quantas vezes quiser. Ative o Modo Fácil e a TV Box ou Smart TV Android já abre direto nos canais 3 segundos após ligar.
              </p>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
});

BentoShowcase.displayName = 'BentoShowcase';
