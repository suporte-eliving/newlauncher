import React, { memo, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Broom,
  Camera,
  ChatCircleText,
  CheckCircle,
  DeviceMobile,
  DownloadSimple,
  Image,
  Key,
  Lightning,
  LockKey,
  MagicWand,
  Microphone,
  NotePencil,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  WifiHigh,
} from './icons';
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../../security/protectedApps';
import '../../styles/landing-showcase.css';

type IspKey = 'claro' | 'vivo' | 'oi';

interface IspProfile {
  id: IspKey;
  label: string;
  shortLabel: string;
  tunnelActive: boolean;
  nodeTitle: string;
  metrics: string;
  statusTag: string;
  summary: string;
}

const ISP_PROFILES: readonly IspProfile[] = [
  {
    id: 'claro',
    label: 'Claro / NET',
    shortLabel: 'Claro / NET',
    tunnelActive: true,
    nodeTitle: 'WireGuard BR Ativo',
    metrics: '9 ms · MTU 1280 · Sync 2s',
    statusTag: 'Bypass ativo só no app de TV',
    summary:
      'Direct-First detectou bloqueio da operadora Claro / NET e ligou o túnel WireGuard BR (9 ms · MTU 1280 · Sync 2s) só no app de TV — desligando na hora ao apertar Voltar/Home.',
  },
  {
    id: 'vivo',
    label: 'Vivo Fibra',
    shortLabel: 'Vivo Fibra',
    tunnelActive: false,
    nodeTitle: 'Direct-First (Standby)',
    metrics: '9 ms · MTU 1280 · Sync 2s',
    statusTag: 'VPN desligada · 0 MB VPS',
    summary:
      'Rota direta da Vivo Fibra estável: o app de TV roda 100% na fibra residencial com a VPN desligada. Se houver bloqueio, o WireGuard BR (9 ms · MTU 1280 · Sync 2s) entra em 2s e desliga em Voltar/Home.',
  },
  {
    id: 'oi',
    label: 'Oi Fibra',
    shortLabel: 'Oi Fibra',
    tunnelActive: true,
    nodeTitle: 'WireGuard BR Ativo',
    metrics: '9 ms · MTU 1280 · Sync 2s',
    statusTag: 'Proteção anti-shaping ativa',
    summary:
      'Oscilação de rota detectada na Oi Fibra: o Direct-First aciona o WireGuard BR (9 ms · MTU 1280 · Sync 2s) apenas para o app de TV autorizado e encerra o túnel ao sair (Voltar/Home).',
  },
] as const;

const PROTECTED_PILLS = [
  'Netflix',
  'YouTube',
  'Disney+',
  'Prime Video',
  'Globoplay',
  'Max',
  'Paramount+',
  'Play Store',
] as const;

const REMOTE_TELEMETRY_ROWS = [
  {
    key: '85 ameaças mapeadas',
    sub: 'BADBOX, Vo1d, Kimwolf, adware e proxyware bloqueados',
    val: '85 assinaturas',
  },
  {
    key: 'Proteção Anti-Brick Multi-Marca',
    sub: 'Preserva sistema Android, lojas e apps oficiais da fábrica',
    val: 'Zero risco',
  },
  {
    key: 'Limpar TV Turbo',
    sub: 'Limpeza profunda em 1 clique pelo celular, sem visita técnica',
    val: '1 clique',
  },
  {
    key: 'Troca remota de APK + Login na tela',
    sub: 'Exclui antigos, instala novo app e envia usuário e senha na TV',
    val: 'À distância',
  },
] as const;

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
    }, 3400);
    return () => window.clearInterval(timer);
  }, [prefersReducedMotion]);

  const current = LIVE_PIX_EVENTS[index];

  return (
    <div className="nl-sc-pix-terminal" data-testid="bento-live-pix-ticker">
      <div className="nl-sc-pix-bar">
        <span className="nl-sc-pix-bank">
          <span className="nl-sc-dot nl-sc-dot-emerald" aria-hidden="true" />
          <DeviceMobile size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
          {current.bank}
        </span>

        <div className="nl-sc-pix-dots" role="group" aria-label="Alternar evento PIX demonstrativo">
          {LIVE_PIX_EVENTS.map((ev, idx) => (
            <button
              key={ev.bank}
              type="button"
              className="nl-sc-pix-step-btn"
              aria-label={`Ver exemplo PIX ${ev.bank}`}
              aria-pressed={idx === index}
              onClick={() => setIndex(idx)}
            />
          ))}
        </div>
      </div>

      <div className="nl-sc-pix-amount-band">
        <span className="nl-sc-pix-received-label">Você recebeu via PIX</span>
        <strong className="nl-sc-pix-amount">{current.amount}</strong>
      </div>

      <div className="nl-sc-pix-log">
        <span className="nl-sc-pix-log-line">
          <CheckCircle size={15} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
          <span className="nl-site-mono">
            Identificado por centavos ({current.amount} · {current.customer})
          </span>
        </span>
        <span className="nl-sc-pix-log-line nl-sc-pix-log-line-ok">
          <Lightning size={15} weight="bold" aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>PAGO +1 mês • TV Destravada • Taxa R$ 0,00</span>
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
  const [selectedIsp, setSelectedIsp] = useState<IspKey>('claro');
  const [aiPreviewMode, setAiPreviewMode] = useState<'photo' | 'voice'>('photo');

  const activeIsp = ISP_PROFILES.find((item) => item.id === selectedIsp) ?? ISP_PROFILES[0];
  const protectedCount = NEVER_ROUTE_THROUGH_VPN_PACKAGES.length;

  const reveal = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 1, y: 0 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: 'some' as const },
        transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const },
      };

  return (
    <section id="recursos" className="nl-site-section" aria-labelledby="recursos-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <h2 id="recursos-titulo" className="nl-site-h2">
            Arquitetura tecnológica feita para profissionalizar sua revenda
          </h2>
          <p className="nl-site-sub">
            Smart VPN seletiva por aplicativo, controle remoto multi-marca, PIX automático sem taxa e cadastros em lote por foto ou voz.
          </p>
        </div>

        <div className="nl-sc-grid">
          {/* LINHA 1A (7 cols): Smart VPN Econômica — Roteamento Seletivo Split-Tunnel */}
          <motion.article
            id="smart-vpn"
            className="nl-sc-card nl-sc-card-vpn nl-sc-col-7"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div>
              <div className="nl-sc-card-head">
                <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                  <h3 className="nl-sc-title nl-sc-title-lg">
                    Smart VPN Econômica — Roteamento Seletivo Split-Tunnel
                  </h3>
                </div>

                <div
                  className="nl-sc-segmented"
                  role="group"
                  aria-label="Simular comportamento por operadora de internet"
                >
                  {ISP_PROFILES.map((isp) => (
                    <button
                      key={isp.id}
                      type="button"
                      className="nl-sc-seg-btn nl-sc-seg-btn-cyan"
                      aria-pressed={selectedIsp === isp.id}
                      onClick={() => setSelectedIsp(isp.id)}
                    >
                      {isp.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Diagrama SVG Geométrico de Roteamento Split-Tunnel em Tempo Real */}
              <div className="nl-sc-vpn-canvas">
                <svg
                  className="nl-sc-vpn-svg"
                  viewBox="0 0 676 132"
                  fill="none"
                  role="img"
                  aria-label={`Diagrama Split-Tunnel para ${activeIsp.label}: App de TV autorizado via Direct-First e WireGuard BR, enquanto ${protectedCount} apps oficiais seguem direto pela fibra residencial`}
                >
                  {/* Tronco de saída da TV Box / Android TV */}
                  <line
                    x1="148"
                    y1="66"
                    x2="180"
                    y2="66"
                    stroke="rgba(243, 246, 251, 0.34)"
                    strokeWidth="1.5"
                  />

                  {/* Trilho Superior (Cyan): App de TV Autorizado -> WireGuard BR */}
                  <path
                    d="M 180 66 C 198 66, 198 32, 218 32"
                    stroke={activeIsp.tunnelActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)'}
                    strokeWidth="1.5"
                  />
                  {activeIsp.tunnelActive ? (
                    <path
                      d="M 180 66 C 198 66, 198 32, 218 32"
                      stroke="#bae6fd"
                      strokeWidth="1.5"
                      className="nl-sc-svg-flow-cyan"
                    />
                  ) : null}
                  <line
                    x1="396"
                    y1="32"
                    x2="444"
                    y2="32"
                    stroke={activeIsp.tunnelActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)'}
                    strokeWidth="1.5"
                    className={activeIsp.tunnelActive ? 'nl-sc-svg-flow-cyan' : undefined}
                  />
                  <path
                    d="M 440 28 L 446 32 L 440 36"
                    stroke={activeIsp.tunnelActive ? '#38bdf8' : 'rgba(148, 163, 184, 0.5)'}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Trilho Inferior (Emerald): 127 Apps Fora da VPN -> Fibra Residencial */}
                  <path
                    d="M 180 66 C 198 66, 198 100, 218 100"
                    stroke="rgba(16, 185, 129, 0.55)"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M 180 66 C 198 66, 198 100, 218 100"
                    stroke="#6ee7b7"
                    strokeWidth="1.5"
                    className="nl-sc-svg-flow-emerald"
                  />
                  <line
                    x1="396"
                    y1="100"
                    x2="444"
                    y2="100"
                    stroke="#10b981"
                    strokeWidth="1.5"
                    className="nl-sc-svg-flow-emerald"
                  />
                  <path
                    d="M 440 96 L 446 100 L 440 104"
                    stroke="#10b981"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Nó de Origem */}
                  <rect
                    x="8"
                    y="40"
                    width="140"
                    height="52"
                    rx="8"
                    fill="#0c111b"
                    stroke="rgba(255, 255, 255, 0.18)"
                    strokeWidth="1"
                  />
                  <circle cx="22" cy="59" r="3" fill="#10b981" />
                  <text
                    x="31"
                    y="62"
                    fill="#f3f6fb"
                    fontSize="11"
                    fontWeight="600"
                    fontFamily="var(--nls-font-body, system-ui, sans-serif)"
                  >
                    TV Box / Android TV
                  </text>
                  <text
                    x="22"
                    y="79"
                    fill="#94a3b8"
                    fontSize="9.5"
                    fontFamily="var(--nls-font-mono, monospace)"
                  >
                    {activeIsp.shortLabel}
                  </text>

                  {/* Divisor Split-Tunnel */}
                  <circle
                    cx="180"
                    cy="66"
                    r="4.5"
                    fill="#080c13"
                    stroke="#f3f6fb"
                    strokeWidth="1.5"
                  />

                  {/* Nó Intermediário Superior: App de TV Autorizado */}
                  <rect
                    x="218"
                    y="14"
                    width="178"
                    height="36"
                    rx="7"
                    fill="#0c111b"
                    stroke={activeIsp.tunnelActive ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 255, 255, 0.16)'}
                    strokeWidth="1"
                  />
                  <text
                    x="230"
                    y="29"
                    fill="#f3f6fb"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="var(--nls-font-body, system-ui, sans-serif)"
                  >
                    App de TV Autorizado
                  </text>
                  <text
                    x="230"
                    y="42"
                    fill={activeIsp.tunnelActive ? '#7dd3fc' : '#94a3b8'}
                    fontSize="9"
                    fontFamily="var(--nls-font-mono, monospace)"
                  >
                    Direct-First · Sob demanda
                  </text>

                  {/* Nó Final Superior: WireGuard BR */}
                  <rect
                    x="450"
                    y="10"
                    width="218"
                    height="44"
                    rx="7"
                    fill={activeIsp.tunnelActive ? 'rgba(56, 189, 248, 0.1)' : 'rgba(12, 17, 27, 0.9)'}
                    stroke={activeIsp.tunnelActive ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255, 255, 255, 0.16)'}
                    strokeWidth="1"
                  />
                  <circle
                    cx="464"
                    cy="26"
                    r="3.2"
                    fill={activeIsp.tunnelActive ? '#38bdf8' : '#10b981'}
                  />
                  <text
                    x="474"
                    y="29"
                    fill={activeIsp.tunnelActive ? '#e0f2fe' : '#d1fae5'}
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="var(--nls-font-body, system-ui, sans-serif)"
                  >
                    {activeIsp.nodeTitle}
                  </text>
                  <text
                    x="462"
                    y="44"
                    fill={activeIsp.tunnelActive ? '#7dd3fc' : '#94a3b8'}
                    fontSize="9.2"
                    fontFamily="var(--nls-font-mono, monospace)"
                  >
                    {activeIsp.metrics}
                  </text>

                  {/* Nó Intermediário Inferior: 127 Apps Oficiais */}
                  <rect
                    x="218"
                    y="82"
                    width="178"
                    height="36"
                    rx="7"
                    fill="rgba(16, 185, 129, 0.06)"
                    stroke="rgba(16, 185, 129, 0.42)"
                    strokeWidth="1"
                  />
                  <text
                    x="230"
                    y="97"
                    fill="#f3f6fb"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="var(--nls-font-body, system-ui, sans-serif)"
                  >
                    {protectedCount} Apps Protegidos
                  </text>
                  <text
                    x="230"
                    y="110"
                    fill="#6ee7b7"
                    fontSize="9"
                    fontFamily="var(--nls-font-mono, monospace)"
                  >
                    Streaming · Bancos · Lojas
                  </text>

                  {/* Nó Final Inferior: Fibra Residencial */}
                  <rect
                    x="450"
                    y="78"
                    width="218"
                    height="44"
                    rx="7"
                    fill="rgba(16, 185, 129, 0.09)"
                    stroke="rgba(16, 185, 129, 0.55)"
                    strokeWidth="1"
                  />
                  <circle cx="464" cy="94" r="3.2" fill="#10b981" />
                  <text
                    x="474"
                    y="97"
                    fill="#d1fae5"
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="var(--nls-font-body, system-ui, sans-serif)"
                  >
                    Fibra Residencial Direta
                  </text>
                  <text
                    x="462"
                    y="112"
                    fill="#6ee7b7"
                    fontSize="9.2"
                    fontFamily="var(--nls-font-mono, monospace)"
                  >
                    0 MB na VPS · Sempre livre
                  </text>
                </svg>
              </div>

              {/* Dois Trilhos Técnicos Separados por Hairline (Zero Nested Cards) */}
              <div className="nl-sc-vpn-rails">
                <div className="nl-sc-vpn-rail">
                  <div className="nl-sc-rail-head">
                    <span className="nl-sc-rail-label nl-sc-rail-label-cyan">
                      <ShieldCheck size={14} weight="duotone" aria-hidden="true" />
                      TRILHO A · APP DE TV AUTORIZADO
                    </span>
                    <span className="nl-sc-rail-meta">{activeIsp.statusTag}</span>
                  </div>
                  <div className="nl-sc-rail-title">
                    Direct-First · WireGuard BR (9 ms · MTU 1280 · Sync 2s)
                  </div>
                  <p className="nl-sc-rail-copy">{activeIsp.summary}</p>
                </div>

                <div className="nl-sc-vpn-rail">
                  <div className="nl-sc-rail-head">
                    <span className="nl-sc-rail-label nl-sc-rail-label-emerald">
                      <WifiHigh size={14} weight="duotone" aria-hidden="true" />
                      {protectedCount} APPS SEMPRE FORA DA VPN
                    </span>
                    <span className="nl-sc-rail-meta">0 MB na VPS</span>
                  </div>
                  <div className="nl-sc-app-pills">
                    {PROTECTED_PILLS.map((app) => (
                      <span key={app} className="nl-sc-app-pill">
                        {app}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="nl-sc-card-foot">
              <p className="nl-sc-desc">
                Fica desligada na internet normal e só entra se a operadora bloquear — desligando ao apertar Voltar/Home. Mantém{' '}
                <strong>{protectedCount} apps oficiais</strong> (YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, Paramount+, Claro tv+, Vivo Play, SKY+, bancos e Play Store) sempre livres na fibra da casa.
              </p>
            </div>
          </motion.article>

          {/* LINHA 1B (5 cols): Controle Total à Distância & Blindagem Multi-Marca */}
          <motion.article
            className="nl-sc-card nl-sc-col-5"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div className="nl-sc-card-head nl-sc-card-head-tight">
                <h3 className="nl-sc-title">
                  Controle Total à Distância &amp; Blindagem Multi-Marca
                </h3>
                <span className="nl-sc-tag nl-sc-tag-emerald">
                  <Broom size={13} weight="duotone" aria-hidden="true" />
                  1 clique
                </span>
              </div>

              <div className="nl-sc-telemetry-list">
                {REMOTE_TELEMETRY_ROWS.map((item) => (
                  <div key={item.key} className="nl-sc-telemetry-row">
                    <div className="nl-sc-telemetry-main">
                      <span className="nl-sc-telemetry-key">{item.key}</span>
                      <span className="nl-sc-telemetry-sub">{item.sub}</span>
                    </div>
                    <span className="nl-sc-telemetry-val">{item.val}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="nl-sc-card-foot">
              <p className="nl-sc-desc">
                Resolva travamentos, troque o APK e envie login direto para a tela pelo celular em Mi Box, Fire TV, Google TV, TX3, X96, MXQ e Smart TVs Android.
              </p>
            </div>
          </motion.article>

          {/* LINHA 2A (5 cols): PIX Automático Taxa Zero */}
          <motion.article
            className="nl-sc-card nl-sc-col-5"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div className="nl-sc-card-head nl-sc-card-head-tight">
                <h3 className="nl-sc-title">PIX Automático Taxa Zero</h3>
                <span className="nl-sc-tag nl-sc-tag-emerald">Taxa R$ 0,00</span>
              </div>

              <LivePixNotificationTicker />
            </div>

            <div className="nl-sc-card-foot">
              <p className="nl-sc-desc">
                Receba direto na sua conta Nubank, Inter, Itaú, Caixa, PicPay ou Mercado Pago com taxa <strong>R$ 0,00</strong>. O painel reconhece quem pagou pelos centavos e destrava a TV sozinho.
              </p>
            </div>
          </motion.article>

          {/* LINHA 2B (7 cols): Cadastros por IA: Foto em lote e Cadastro por Voz */}
          <motion.article
            className="nl-sc-card nl-sc-col-7"
            data-testid="bento-ai-cadastros"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div className="nl-sc-card-head nl-sc-card-head-tight">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                  <h3 className="nl-sc-title nl-sc-title-lg">
                    Cadastros por IA: Foto em lote e Cadastro por Voz
                  </h3>
                  <p className="nl-sc-desc">
                    Fotografe caderno, print do WhatsApp ou planilha com <strong>5 a 20 clientes</strong> de uma vez — ou dite falando no celular. O painel organiza tudo em uma tabela editável antes de salvar.
                  </p>
                </div>
              </div>

              <div className="nl-sc-ai-toolbar">
                <div
                  className="nl-sc-segmented"
                  role="group"
                  aria-label="Modo de demonstração de Cadastros por IA"
                >
                  <button
                    type="button"
                    className="nl-sc-seg-btn nl-sc-seg-btn-emerald"
                    aria-pressed={aiPreviewMode === 'photo'}
                    onClick={() => setAiPreviewMode('photo')}
                  >
                    <Camera size={14} weight="bold" aria-hidden="true" />
                    Foto em lote (5–20)
                  </button>
                  <button
                    type="button"
                    className="nl-sc-seg-btn nl-sc-seg-btn-emerald"
                    aria-pressed={aiPreviewMode === 'voice'}
                    onClick={() => setAiPreviewMode('voice')}
                  >
                    <Microphone size={14} weight="bold" aria-hidden="true" />
                    Cadastro por voz
                  </button>
                </div>

                <span className="nl-sc-ai-note">
                  <NotePencil size={14} weight="bold" aria-hidden="true" />
                  Revisão editável antes de salvar
                </span>
              </div>

              {aiPreviewMode === 'photo' ? (
                <div className="nl-sc-ai-stage" data-testid="bento-ai-photo-preview">
                  <div className="nl-sc-ai-source-bar">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <MagicWand size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                      Foto enviada: caderno-clientes.jpg (12 linhas lidas)
                    </span>
                    <span className="nl-site-mono" style={{ color: '#6ee7b7', fontSize: '0.72rem' }}>
                      Leitura por IA · 1,8s
                    </span>
                  </div>

                  <div className="nl-sc-ai-table-head" aria-hidden="true">
                    <span>Cliente</span>
                    <span>WhatsApp</span>
                    <span>Vencimento</span>
                    <span style={{ textAlign: 'right' }}>Valor</span>
                  </div>

                  {AI_BATCH_SAMPLE.map((row) => (
                    <div key={row.name} className="nl-sc-ai-table-row">
                      <strong>{row.name}</strong>
                      <span className="nl-site-mono nl-sc-ai-cell-muted">{row.phone}</span>
                      <span className="nl-site-mono nl-sc-ai-cell-muted">{row.due}</span>
                      <span className="nl-site-mono nl-sc-ai-cell-right">{row.price}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="nl-sc-ai-stage" data-testid="bento-ai-voice-preview">
                  <div className="nl-sc-voice-quote">
                    <Microphone
                      size={17}
                      weight="duotone"
                      aria-hidden="true"
                      style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }}
                    />
                    <span>
                      &ldquo;Cadastrar Roberto Alves, WhatsApp 11 98765-4321, vence todo dia 10, mensalidade 35 reais.&rdquo;
                    </span>
                  </div>

                  <div className="nl-sc-voice-fields">
                    <div className="nl-sc-voice-field">
                      <span className="nl-sc-voice-k">Nome detectado</span>
                      <strong className="nl-sc-voice-v">Roberto Alves</strong>
                    </div>
                    <div className="nl-sc-voice-field">
                      <span className="nl-sc-voice-k">WhatsApp</span>
                      <strong className="nl-sc-voice-v nl-site-mono">(11) 98765-4321</strong>
                    </div>
                    <div className="nl-sc-voice-field">
                      <span className="nl-sc-voice-k">Vencimento</span>
                      <strong className="nl-sc-voice-v nl-site-mono">Dia 10</strong>
                    </div>
                    <div className="nl-sc-voice-field">
                      <span className="nl-sc-voice-k">Mensalidade</span>
                      <strong className="nl-sc-voice-v nl-site-mono" style={{ color: '#6ee7b7' }}>
                        R$ 35,00
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </motion.article>

          {/* LINHA 3A (4 cols): Link curto pronto no WhatsApp */}
          <motion.article
            className="nl-sc-card nl-sc-col-4"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div>
              <div className="nl-sc-link-display">
                <div className="nl-sc-link-url">nossacidade.site/482915</div>
                <div className="nl-sc-link-code-row">
                  <span style={{ color: 'var(--nls-text-muted, #94a3b8)' }}>Código de ativação na TV</span>
                  <span className="nl-sc-link-code">482 915</span>
                </div>
              </div>

              <div className="nl-sc-inline-meta">
                <span className="nl-sc-inline-meta-item">
                  <Key size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Instala sem PC
                </span>
                <span className="nl-sc-inline-meta-item">
                  <DownloadSimple size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Ou pelo Pendrive
                </span>
              </div>
            </div>

            <div className="nl-sc-card-foot-plain">
              <h3 className="nl-sc-title">Link curto pronto no WhatsApp</h3>
              <p className="nl-sc-desc">
                Cadastrou o cliente, o link sai pronto na hora. Ele baixa na TV ou celular e digita 6 números — ou você instala pelo Pendrive em segundos.
              </p>
            </div>
          </motion.article>

          {/* LINHA 3B (4 cols): Entrada direta na TV em 3 segundos */}
          <motion.article
            className="nl-sc-card nl-sc-col-4"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div>
              <div className="nl-sc-boot-timeline">
                <div className="nl-sc-boot-step">
                  <span className="nl-sc-boot-time">0,0s</span>
                  <span>Cliente liga a TV Box ou Smart TV</span>
                </div>
                <div className="nl-sc-boot-step">
                  <span className="nl-sc-boot-time">1,5s</span>
                  <span>Launcher abre com a sua marca</span>
                </div>
                <div className="nl-sc-boot-step nl-sc-boot-step-final">
                  <span className="nl-sc-boot-time">3,0s</span>
                  <span>Entrada direta nos canais ao vivo</span>
                </div>
              </div>

              <div className="nl-sc-inline-meta">
                <span className="nl-sc-inline-meta-item">
                  <Play size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Modo Fácil para idosos e leigos
                </span>
              </div>
            </div>

            <div className="nl-sc-card-foot-plain">
              <h3 className="nl-sc-title">Entrada direta na TV em 3 segundos</h3>
              <p className="nl-sc-desc">
                Modo Fácil pensado para idosos e leigos: ligou a TV Box ou Smart TV Android, a tela abre direto nos canais sem menus complicados.
              </p>
            </div>
          </motion.article>

          {/* LINHA 3C (4 cols): Sua marca livre na tela 16:9 */}
          <motion.article
            className="nl-sc-card nl-sc-col-4 nl-sc-col-4-last"
            onPointerMove={handleSpotlightPointerMove}
            {...reveal}
          >
            <div className="nl-sc-brand-specs">
              <div className="nl-sc-brand-spec-row">
                <span className="nl-sc-brand-spec-k">
                  <SlidersHorizontal size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Prévia 16:9 ao vivo
                </span>
                <span className="nl-sc-brand-spec-v">Logo e cores</span>
              </div>
              <div className="nl-sc-brand-spec-row">
                <span className="nl-sc-brand-spec-k">
                  <Image size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Até 6 banners
                </span>
                <span className="nl-sc-brand-spec-v">Rotativos na home</span>
              </div>
              <div className="nl-sc-brand-spec-row">
                <span className="nl-sc-brand-spec-k">
                  <ChatCircleText size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Avisos na tela
                </span>
                <span className="nl-sc-brand-spec-v">Recado instantâneo</span>
              </div>
              <div className="nl-sc-brand-spec-row">
                <span className="nl-sc-brand-spec-k">
                  <LockKey size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                  Trava remota PIX
                </span>
                <span className="nl-sc-brand-spec-v">QR legível a 3m</span>
              </div>
            </div>

            <div className="nl-sc-card-foot-plain">
              <h3 className="nl-sc-title">Sua marca livre na tela 16:9</h3>
              <p className="nl-sc-desc">
                Simule cores, logotipo e até 6 banners na prévia 16:9 ao vivo, envie avisos na tela e ative a trava remota com QR PIX legível a 3 metros.
              </p>
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
});

BentoShowcase.displayName = 'BentoShowcase';
