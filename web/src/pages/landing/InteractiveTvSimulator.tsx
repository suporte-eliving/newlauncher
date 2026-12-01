import React, { memo, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowsLeftRight,
  Broom,
  CalendarBlank,
  CheckCircle,
  Clock,
  Lightning,
  LockKey,
  LockKeyOpen,
  Play,
  QrCode,
  ShieldCheck,
  Sparkle,
  SquaresFour,
  Television,
  WarningCircle,
  WhatsappLogo,
  WifiHigh,
  X,
  YoutubeLogo,
} from './icons';
import { QrCodeSvg } from '../../components/QrCodeSvg';

type SimTab = 'home' | 'vpn' | 'clean' | 'lock';
type CinemaHomeState = 'normal' | 'vpn' | 'due';
type TvPlayerMode = 'menu' | 'live_direct' | 'live_detecting' | 'live_vpn';

const DEMO_PIX_EMV =
  '00020126360014BR.GOV.BCB.PIX0114+5511999990001520400005303986540535.025802BR5911NEWLAUNCHER6009SAO PAULO62110507DEMO4006304A1B2';

const DEMO_WHATSAPP_URL = 'https://wa.me/5511999990001';

const COVERED_OPERATORS = [
  { name: 'Claro / NET', note: 'Rota blindada' },
  { name: 'Vivo Fibra', note: 'Conexão estável' },
  { name: 'Oi Fibra', note: 'Sem bloqueios' },
  { name: 'TIM Live', note: 'Baixa latência' },
  { name: 'Provedores Locais', note: 'Rota dedicada BR' },
];

interface SplitTunnelDiagramProps {
  reducedMotion: boolean;
}

const SplitTunnelDiagram: React.FC<SplitTunnelDiagramProps> = ({ reducedMotion }) => (
  <div className="nl-site-tv-split-diagram" data-testid="sim-vpn-split-diagram">
    <svg
      className="nl-site-tv-split-svg"
      viewBox="0 0 560 58"
      fill="none"
      role="img"
      aria-label="Diagrama VPN Própria: TV Box conectada à VPN Própria com App de TV Blindado em 9 ms e livre de bloqueio em qualquer operadora"
    >
      {/* Nó Origem: TV Box */}
      <rect x="2" y="15" width="76" height="28" rx="7" fill="#0c111b" stroke="rgba(248,250,252,0.24)" strokeWidth="1" />
      <circle cx="14" cy="29" r="3" fill="#f8fafc" />
      <text
        x="23"
        y="32.5"
        fill="#f8fafc"
        fontSize="10.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
      >
        TV Box
      </text>

      {/* Tronco até o núcleo VPN Própria */}
      <line x1="78" y1="29" x2="126" y2="29" stroke="rgba(148,163,184,0.45)" strokeWidth="1.5" />
      <rect x="126" y="17" width="88" height="24" rx="6" fill="#111826" stroke="rgba(56,189,248,0.34)" strokeWidth="1" />
      <text
        x="170"
        y="32"
        textAnchor="middle"
        fill="#e0f2fe"
        fontSize="8.6"
        fontWeight="700"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
      >
        VPN PRÓPRIA
      </text>

      {/* Ramo Superior: App de TV Blindado · 9 ms */}
      <path
        d="M 214 25 C 236 25, 240 14, 266 14"
        stroke="#38bdf8"
        strokeWidth="1.6"
        strokeLinecap="round"
        className={reducedMotion ? undefined : 'nl-site-tv-split-flow'}
      />
      <polygon points="265,10.5 272,14 265,17.5" fill="#38bdf8" />
      <rect
        x="275"
        y="2"
        width="283"
        height="24"
        rx="7"
        fill="rgba(56,189,248,0.11)"
        stroke="rgba(56,189,248,0.42)"
        strokeWidth="1"
      />
      <circle cx="288" cy="14" r="3" fill="#38bdf8" />
      <text
        x="297"
        y="17.5"
        fill="#e0f2fe"
        fontSize="9.6"
        fontWeight="600"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
      >
        App de TV Blindado · 9 ms
      </text>

      {/* Ramo Inferior: Livre de bloqueio em qualquer operadora */}
      <path
        d="M 214 33 C 236 33, 240 44, 266 44"
        stroke="#10b981"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <polygon points="265,40.5 272,44 265,47.5" fill="#10b981" />
      <rect
        x="275"
        y="32"
        width="283"
        height="24"
        rx="7"
        fill="rgba(16,185,129,0.1)"
        stroke="rgba(16,185,129,0.38)"
        strokeWidth="1"
      />
      <circle cx="288" cy="44" r="3" fill="#10b981" />
      <text
        x="297"
        y="47.5"
        fill="#d1fae5"
        fontSize="9.4"
        fontWeight="600"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
      >
        Livre de bloqueio em qualquer operadora
      </text>
    </svg>
  </div>
);

export const InteractiveTvSimulator: React.FC = memo(() => {
  const prefersReducedMotion = useReducedMotion();
  const [brandName, setBrandName] = useState('SUA TV PRO');
  const [activeTab, setActiveTab] = useState<SimTab>('home');
  const [homeState, setHomeState] = useState<CinemaHomeState>('normal');
  const [tvPlayerMode, setTvPlayerMode] = useState<TvPlayerMode>('menu');
  const [carouselMode, setCarouselMode] = useState<'pix' | 'whatsapp'>('pix');

  // Estados interativos reais dentro da TV OLED 4K
  const [cleanState, setCleanState] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [unlockedToast, setUnlockedToast] = useState<string | null>(null);
  const [dockInfoToast, setDockInfoToast] = useState<{
    kind: 'youtube' | 'apps' | 'vpn_off';
    title: string;
    detail: string;
  } | null>(null);
  const [easyModeOpen, setEasyModeOpen] = useState(false);

  const cleanTimerRef = useRef<number | null>(null);
  const blockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (cleanTimerRef.current !== null) window.clearTimeout(cleanTimerRef.current);
      if (blockTimerRef.current !== null) window.clearTimeout(blockTimerRef.current);
    };
  }, []);

  const clearPendingTimers = () => {
    if (cleanTimerRef.current !== null) {
      window.clearTimeout(cleanTimerRef.current);
      cleanTimerRef.current = null;
    }
    if (blockTimerRef.current !== null) {
      window.clearTimeout(blockTimerRef.current);
      blockTimerRef.current = null;
    }
  };

  const displayBrand = brandName.trim() || 'SUA TV PRO';

  const handleRunClean = () => {
    if (cleanState === 'scanning') return;
    if (cleanTimerRef.current !== null) window.clearTimeout(cleanTimerRef.current);
    setCleanState('scanning');
    cleanTimerRef.current = window.setTimeout(() => {
      setCleanState('done');
      cleanTimerRef.current = null;
    }, prefersReducedMotion ? 80 : 520);
  };

  const handleOpenLiveTv = () => {
    setDockInfoToast(null);
    setEasyModeOpen(false);
    setActiveTab('home');
    setTvPlayerMode(homeState === 'vpn' ? 'live_vpn' : 'live_direct');
  };

  const handleSimulateIspBlock = () => {
    if (tvPlayerMode === 'live_detecting' || tvPlayerMode === 'live_vpn') return;
    if (blockTimerRef.current !== null) window.clearTimeout(blockTimerRef.current);
    setTvPlayerMode('live_detecting');
    blockTimerRef.current = window.setTimeout(() => {
      setHomeState('vpn');
      setTvPlayerMode('live_vpn');
      blockTimerRef.current = null;
    }, prefersReducedMotion ? 60 : 380);
  };

  const handleBackToMenu = (disableVpn: boolean) => {
    if (blockTimerRef.current !== null) {
      window.clearTimeout(blockTimerRef.current);
      blockTimerRef.current = null;
    }
    setTvPlayerMode('menu');
    if (disableVpn) {
      setHomeState('normal');
      setDockInfoToast({
        kind: 'vpn_off',
        title: 'Menu principal aberto · VPN Própria pronta',
        detail: 'Seu aplicativo segue protegido contra bloqueios de qualquer operadora.',
      });
    }
  };

  const handleOpenDockYoutube = () => {
    setEasyModeOpen(false);
    setDockInfoToast({
      kind: 'youtube',
      title: 'YouTube aberto em 1 clique direto pela tela inicial da TV.',
      detail: 'Atalho rápido sempre acessível no controle remoto.',
    });
  };

  const handleOpenDockMoreApps = () => {
    setEasyModeOpen(false);
    setDockInfoToast({
      kind: 'apps',
      title: 'Todos os aplicativos da TV ficam organizados e prontos em 1 clique.',
      detail: 'Acesso rápido aos demais apps instalados na TV Box ou Android TV.',
    });
  };

  const handleOpenDockClean = () => {
    setDockInfoToast(null);
    setEasyModeOpen(false);
    setTvPlayerMode('menu');
    setActiveTab('clean');
    handleRunClean();
  };

  const handleSimulatePixUnlock = () => {
    clearPendingTimers();
    setUnlockedToast('PIX R$ 35,02 confirmado • +1 mês renovado • TV destravada na hora');
    setHomeState('normal');
    setTvPlayerMode('menu');
    setActiveTab('home');
  };

  const handleSelectCinemaState = (next: CinemaHomeState | 'lock') => {
    clearPendingTimers();
    setDockInfoToast(null);
    setEasyModeOpen(false);
    if (next === 'lock') {
      setTvPlayerMode('menu');
      setActiveTab('lock');
      return;
    }
    setHomeState(next);
    setTvPlayerMode('menu');
    setActiveTab('home');
  };

  const handleTabChange = (nextTab: SimTab) => {
    setActiveTab(nextTab);
    if (nextTab !== 'home') {
      setTvPlayerMode('menu');
    }
  };

  const panelTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { duration: 0.2, ease: [0.23, 1, 0.32, 1] as const };

  const duePillClass =
    homeState === 'due' ? 'nl-site-tv-pill nl-site-tv-pill-warn' : 'nl-site-tv-pill nl-site-tv-pill-ok';
  const duePillLabel = homeState === 'due' ? 'Vence em 2 dias · Dia 15' : 'Em dia · Dia 15';

  const isVpnVisualActive = homeState === 'vpn' || tvPlayerMode === 'live_vpn';
  const vpnPillClass = isVpnVisualActive
    ? 'nl-site-tv-pill nl-site-tv-pill-vpn'
    : 'nl-site-tv-pill';
  const vpnPillLabel = isVpnVisualActive ? 'VPN Própria · 9 ms' : 'Conexão Direta';
  const vpnDotColor = isVpnVisualActive ? '#38bdf8' : '#10b981';

  const ledColor =
    activeTab === 'lock'
      ? '#f87171'
      : isVpnVisualActive
        ? '#38bdf8'
        : '#10b981';

  const heroCardStateClass =
    homeState === 'vpn'
      ? ' nl-site-tv-hero-card-vpn'
      : homeState === 'due'
        ? ' nl-site-tv-hero-card-due'
        : '';

  return (
    <div className="nl-site-sim-shell" data-testid="landing-tv-simulator">
      {/* Barra superior: input de marca ao vivo + controle segmentado de 4 abas */}
      <div className="nl-site-sim-toolbar">
        <div className="nl-site-sim-brand-input-wrap">
          <Television size={15} weight="duotone" aria-hidden="true" style={{ color: '#94a3b8', flexShrink: 0 }} />
          <label
            htmlFor="nl-sim-brand"
            className="nl-site-label"
            style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}
          >
            Nome da sua revenda na TV
          </label>
          <input
            id="nl-sim-brand"
            type="text"
            maxLength={24}
            className="nl-site-sim-brand-input"
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            placeholder="Digite o nome da sua revenda"
            aria-label="Nome da sua revenda na TV"
          />
        </div>

        <div className="nl-site-sim-tabs" role="tablist" aria-label="Modos do simulador da TV Box">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'home'}
            className="nl-site-sim-tab"
            onClick={() => handleTabChange('home')}
          >
            <Television size={14} weight="bold" aria-hidden="true" />
            Tela Inicial
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'vpn'}
            className="nl-site-sim-tab"
            onClick={() => handleTabChange('vpn')}
          >
            <ShieldCheck size={14} weight="bold" aria-hidden="true" />
            VPN Própria
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'clean'}
            className="nl-site-sim-tab"
            onClick={() => handleTabChange('clean')}
          >
            <Broom size={14} weight="bold" aria-hidden="true" />
            Limpar TV
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'lock'}
            className="nl-site-sim-tab"
            onClick={() => handleTabChange('lock')}
          >
            <LockKey size={14} weight="bold" aria-hidden="true" />
            Trava PIX
          </button>
        </div>
      </div>

      {/* Chassi industrial de Smart TV OLED 4K em alumínio titânio usinado */}
      <div className="nl-site-tv-chassis">
        <div
          className="nl-site-tv-bezel"
          role="tabpanel"
          aria-label={`Simulação Cinema 4K: ${activeTab}`}
          data-cinema-state={activeTab === 'lock' ? 'lock' : tvPlayerMode !== 'menu' ? tvPlayerMode : homeState}
        >
          {activeTab === 'home' && tvPlayerMode !== 'menu' ? (
            /* Simulação REAL de Canal Ao Vivo Full HD dentro da própria TV OLED */
            <motion.div
              key="live-player"
              data-testid="sim-tv-live-player"
              initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={panelTransition}
              className="nl-site-tv-live-screen"
            >
              <div className="nl-site-tv-live-topbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span className="nl-site-tv-live-rec">
                    <span
                      className={`nl-site-tv-status-dot${prefersReducedMotion ? '' : ' nl-site-tv-status-dot-pulse'}`}
                      style={{ background: '#f87171' }}
                      aria-hidden="true"
                    />
                    AO VIVO · FULL HD
                  </span>
                  <strong className="nl-site-tv-live-channel">
                    {displayBrand} · Canal Ao Vivo Full HD
                  </strong>
                </div>

                {tvPlayerMode === 'live_vpn' ? (
                  <span className="nl-site-tv-pill nl-site-tv-pill-vpn" data-testid="sim-live-status-pill">
                    <ShieldCheck size={12} weight="bold" aria-hidden="true" />
                    VPN Própria Ativa · 9 ms
                  </span>
                ) : tvPlayerMode === 'live_detecting' ? (
                  <span className="nl-site-tv-pill nl-site-tv-pill-warn" data-testid="sim-live-status-pill">
                    <WarningCircle size={12} weight="bold" aria-hidden="true" />
                    Bloqueio detectado...
                  </span>
                ) : (
                  <span className="nl-site-tv-pill nl-site-tv-pill-ok" data-testid="sim-live-status-pill">
                    <CheckCircle size={12} weight="bold" aria-hidden="true" />
                    Conexão estável
                  </span>
                )}
              </div>

              <div className="nl-site-tv-live-center">
                <div
                  className={`nl-site-tv-live-network-card${
                    tvPlayerMode === 'live_vpn'
                      ? ' nl-site-tv-live-network-card-vpn'
                      : tvPlayerMode === 'live_detecting'
                        ? ' nl-site-tv-live-network-card-warn'
                        : ''
                  }`}
                  data-testid="sim-live-network-card"
                >
                  {tvPlayerMode === 'live_direct' ? (
                    <>
                      <div className="nl-site-tv-live-heading">
                        Conexão Direta Ativa · VPN Própria pronta
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Seu app roda liso e, se a operadora tentar bloquear, a VPN Própria assume automaticamente em menos de 1 segundo.
                      </p>
                      <div className="nl-site-tv-live-actions">
                        <button
                          type="button"
                          className="nl-site-tv-live-action-warn"
                          data-testid="sim-btn-simulate-block"
                          onClick={handleSimulateIspBlock}
                        >
                          <WarningCircle size={14} weight="bold" aria-hidden="true" />
                          Simular bloqueio da operadora
                        </button>
                        <button
                          type="button"
                          className="nl-site-tv-live-action-ghost"
                          data-testid="sim-btn-back-menu"
                          onClick={() => handleBackToMenu(false)}
                        >
                          <ArrowLeft size={13} weight="bold" aria-hidden="true" />
                          Voltar ao Menu
                        </button>
                      </div>
                    </>
                  ) : null}

                  {tvPlayerMode === 'live_detecting' ? (
                    <>
                      <div className="nl-site-tv-live-heading">
                        Bloqueio da operadora detectado — ativando VPN Própria...
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Conectando seu app à rota dedicada da VPN Própria em menos de 1 segundo.
                      </p>
                    </>
                  ) : null}

                  {tvPlayerMode === 'live_vpn' ? (
                    <>
                      <div className="nl-site-tv-live-heading">
                        Bloqueio contornado · VPN Própria ativa (9 ms)
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Canal estabilizado pela VPN Própria no Brasil, deixando seu app livre de bloqueio de qualquer operadora.
                      </p>
                      <div className="nl-site-tv-live-actions">
                        <button
                          type="button"
                          className="nl-site-tv-cta-pill"
                          data-testid="sim-btn-back-menu-vpn"
                          onClick={() => handleBackToMenu(true)}
                        >
                          <ArrowLeft size={13} weight="bold" aria-hidden="true" />
                          Voltar ao Menu
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="nl-site-tv-live-footer">
                <span className="nl-site-mono" style={{ fontSize: '0.63rem', color: '#cbd5e1' }}>
                  {tvPlayerMode === 'live_vpn'
                    ? 'ROTA: VPN PRÓPRIA BR · 9 ms'
                    : 'ROTA: CONEXÃO ESTÁVEL · VPN PRÓPRIA PRONTA'}
                </span>
                <span className="nl-site-mono" style={{ fontSize: '0.63rem', color: '#94a3b8' }}>
                  1080p60 · H.265
                </span>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'home' && tvPlayerMode === 'menu' ? (
            <motion.div
              key="home"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              className="nl-site-tv-panel-stack"
            >
              {/* Top HUD Flutuante Cinema 4K */}
              <div className="nl-site-tv-top" data-testid="sim-tv-top-hud">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span className="nl-site-tv-brand-icon">
                    <Television size={13} weight="bold" aria-hidden="true" />
                  </span>
                  <strong data-testid="sim-tv-brand-display" className="nl-site-tv-brand-text">
                    {displayBrand}
                  </strong>
                </div>

                <div className="nl-site-tv-hud-right">
                  <span className={duePillClass} data-testid="sim-tv-due-pill">
                    <CalendarBlank size={11} weight="bold" aria-hidden="true" />
                    {duePillLabel}
                  </span>
                  <span className={vpnPillClass} data-testid="sim-tv-vpn-pill">
                    <span
                      className={`nl-site-tv-status-dot${prefersReducedMotion ? '' : ' nl-site-tv-status-dot-pulse'}`}
                      style={{ background: vpnDotColor }}
                      aria-hidden="true"
                    />
                    <WifiHigh size={11} weight="bold" aria-hidden="true" />
                    {vpnPillLabel}
                  </span>
                  <span className="nl-site-tv-clock" data-testid="sim-tv-clock" aria-label="Relógio da TV">
                    <Clock
                      size={11}
                      weight="bold"
                      aria-hidden="true"
                      style={{ display: 'inline', marginRight: 3, verticalAlign: '-1px', color: '#94a3b8' }}
                    />
                    20:45
                  </span>
                </div>
              </div>

              {/* Aviso interno dentro da TV (PIX liberado, YouTube direto, VPN desligada ou Modo Fácil) */}
              {unlockedToast ? (
                <div
                  data-testid="sim-tv-unlocked-toast"
                  role="status"
                  className="nl-site-tv-inline-toast nl-site-tv-inline-toast-ok"
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <CheckCircle size={14} weight="bold" aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span>{unlockedToast}</span>
                  </span>
                  <button
                    type="button"
                    className="nl-site-tv-toast-close"
                    onClick={() => setUnlockedToast(null)}
                  >
                    OK
                  </button>
                </div>
              ) : null}

              {dockInfoToast ? (
                <div
                  data-testid={
                    dockInfoToast.kind === 'youtube'
                      ? 'sim-tv-youtube-toast'
                      : dockInfoToast.kind === 'vpn_off'
                        ? 'sim-tv-vpnoff-toast'
                        : 'sim-tv-apps-toast'
                  }
                  role="status"
                  className="nl-site-tv-inline-toast"
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.72rem' }}>
                      {dockInfoToast.title}
                    </div>
                    <div style={{ fontSize: '0.64rem', color: '#94a3b8', marginTop: 1 }}>
                      {dockInfoToast.detail}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="nl-site-tv-toast-close"
                    aria-label="Fechar aviso da TV"
                    onClick={() => setDockInfoToast(null)}
                  >
                    <X size={13} weight="bold" aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              {easyModeOpen ? (
                <div
                  data-testid="sim-tv-easy-mode-card"
                  role="status"
                  className="nl-site-tv-inline-toast nl-site-tv-inline-toast-easy"
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.72rem' }}>
                      Modo Fácil: feito para clientes idosos e leigos no controle
                    </div>
                    <div style={{ fontSize: '0.64rem', color: '#cbd5e1', marginTop: 1 }}>
                      Ao ligar a TV Box, a marca {displayBrand} aparece e abre os canais sozinha em 3s. Apertar Voltar ou as setas mantém no menu.
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="nl-site-tv-toast-action"
                      onClick={handleOpenLiveTv}
                    >
                      Abrir TV agora
                    </button>
                    <button
                      type="button"
                      className="nl-site-tv-toast-close"
                      aria-label="Fechar detalhes do Modo Fácil"
                      onClick={() => setEasyModeOpen(false)}
                    >
                      <X size={13} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Palco Assimétrico 62% Hero / 38% Carrossel & QR */}
              <div className="nl-site-tv-main-grid" data-testid="sim-tv-cinema-stage">
                <div className={`nl-site-tv-hero-card${heroCardStateClass}`}>
                  <div className="nl-site-tv-hero-head">
                    <span className="nl-site-tv-live-pill">
                      <span
                        className={`nl-site-tv-status-dot${prefersReducedMotion ? '' : ' nl-site-tv-status-dot-pulse'}`}
                        style={{ background: '#10b981' }}
                        aria-hidden="true"
                      />
                      AO VIVO · HD
                    </span>

                    <button
                      type="button"
                      className="nl-site-tv-easy-badge"
                      data-testid="sim-tv-easy-mode-badge"
                      aria-expanded={easyModeOpen}
                      onClick={() => {
                        setDockInfoToast(null);
                        setEasyModeOpen((prev) => !prev);
                      }}
                    >
                      <Sparkle size={11} weight="bold" aria-hidden="true" style={{ color: '#38bdf8' }} />
                      Modo Fácil: entra na TV em 3s
                    </button>
                  </div>

                  <div className="nl-site-tv-hero-foot">
                    <div className="nl-site-tv-hero-title">
                      {homeState === 'due'
                        ? 'Renove sem sair do sofá'
                        : homeState === 'vpn'
                          ? 'VPN Própria ativa · 9 ms'
                          : displayBrand}
                    </div>
                    <div className="nl-site-tv-hero-sub">
                      {homeState === 'due'
                        ? 'Aviso discreto de vencimento no topo e QR PIX pronto ao lado.'
                        : 'Canais ao vivo, filmes e séries · clique abaixo para testar ao vivo.'}
                    </div>
                    <div className="nl-site-tv-hero-actions">
                      <button
                        type="button"
                        className="nl-site-tv-cta-pill"
                        onClick={handleOpenLiveTv}
                      >
                        <Play size={13} weight="bold" aria-hidden="true" />
                        Assistir TV
                      </button>
                      <span className="nl-site-mono nl-site-tv-route-hint">
                        {homeState === 'vpn' ? 'VPN Própria · 9 ms' : 'VPN Própria pronta'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cartão Lateral 38%: Carrossel Clicável com QR Code Centralizado */}
                <div className="nl-site-tv-side-card" data-testid="sim-tv-side-carousel">
                  <div className="nl-site-tv-side-head">
                    <span
                      className="nl-site-tv-side-badge"
                      style={{
                        color: carouselMode === 'pix' ? '#e2e8f0' : '#bae6fd',
                      }}
                    >
                      {carouselMode === 'pix' ? 'PIX Automático' : 'WhatsApp'}
                    </span>
                    <button
                      type="button"
                      className="nl-site-tv-side-toggle"
                      onClick={() => setCarouselMode((prev) => (prev === 'pix' ? 'whatsapp' : 'pix'))}
                      aria-label="Alternar slide lateral da TV entre PIX e WhatsApp"
                    >
                      <ArrowsLeftRight size={11} weight="bold" aria-hidden="true" />
                      {carouselMode === 'pix' ? 'WhatsApp' : 'PIX'}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="nl-site-tv-side-stage-btn"
                    onClick={() => setCarouselMode((prev) => (prev === 'pix' ? 'whatsapp' : 'pix'))}
                    aria-label={
                      carouselMode === 'pix'
                        ? 'Ver cartão de WhatsApp do revendedor na TV'
                        : 'Ver cartão de PIX Automático na TV'
                    }
                  >
                    <div className="nl-site-tv-qr-frame" data-testid="sim-tv-qr-frame">
                      <QrCodeSvg
                        value={carouselMode === 'pix' ? DEMO_PIX_EMV : DEMO_WHATSAPP_URL}
                        size={72}
                        label={
                          carouselMode === 'pix'
                            ? 'QR Code PIX EMV demonstrativo na TV legível a 3 metros'
                            : 'QR Code de atendimento WhatsApp na TV legível a 3 metros'
                        }
                      />
                    </div>
                    <div className="nl-site-tv-side-copy">
                      <div className="nl-site-tv-side-title">
                        {carouselMode === 'pix' ? 'R$ 35,02 · Baixa na hora' : 'WhatsApp do Revendedor'}
                      </div>
                      <div className="nl-site-tv-side-sub">
                        {carouselMode === 'pix'
                          ? 'QR demonstrativo · Aponte o celular'
                          : 'Exemplo demonstração · Suporte direto'}
                      </div>
                    </div>
                  </button>

                  <div className="nl-site-tv-side-footer">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span
                        className="nl-site-tv-side-dot"
                        style={{
                          width: carouselMode === 'pix' ? 16 : 6,
                          background: carouselMode === 'pix' ? '#f8fafc' : 'rgba(255,255,255,0.24)',
                        }}
                      />
                      <span
                        className="nl-site-tv-side-dot"
                        style={{
                          width: carouselMode === 'whatsapp' ? 16 : 6,
                          background: carouselMode === 'whatsapp' ? '#f8fafc' : 'rgba(255,255,255,0.24)',
                        }}
                      />
                    </div>
                    <span className="nl-site-mono" style={{ fontSize: '0.59rem', color: '#94a3b8' }}>
                      Toque para girar
                    </span>
                  </div>
                </div>
              </div>

              {/* Dock Inferior Flutuante (Glass App Dock) 100% interativo */}
              <div className="nl-site-tv-bottom" data-testid="sim-tv-glass-dock">
                <button
                  type="button"
                  className="nl-site-tv-shortcut"
                  onClick={handleOpenDockYoutube}
                >
                  <span
                    className="nl-site-tv-dock-capsule"
                    style={{
                      backgroundColor: 'rgba(248, 113, 113, 0.16)',
                      color: '#fca5a5',
                      borderColor: 'rgba(248, 113, 113, 0.3)',
                    }}
                  >
                    <YoutubeLogo size={14} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>YouTube</div>
                    <div style={{ fontSize: '0.62rem', color: '#94a3b8', fontWeight: 500 }}>Acesso rápido</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut nl-site-tv-shortcut-clean"
                  onClick={handleOpenDockClean}
                >
                  <span
                    className="nl-site-tv-dock-capsule"
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.18)',
                      color: '#6ee7b7',
                      borderColor: 'rgba(16, 185, 129, 0.38)',
                    }}
                  >
                    <Broom size={14} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>Limpar TV</div>
                    <div style={{ fontSize: '0.62rem', color: '#a7f3d0', fontWeight: 600 }}>Protegida</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut"
                  onClick={handleOpenDockMoreApps}
                >
                  <span
                    className="nl-site-tv-dock-capsule"
                    style={{
                      backgroundColor: 'rgba(56, 189, 248, 0.15)',
                      color: '#7dd3fc',
                      borderColor: 'rgba(56, 189, 248, 0.3)',
                    }}
                  >
                    <SquaresFour size={14} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>Mais Apps</div>
                    <div style={{ fontSize: '0.62rem', color: '#94a3b8', fontWeight: 500 }}>Seus apps</div>
                  </div>
                </button>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'vpn' ? (
            <motion.div
              key="vpn"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              className="nl-site-tv-panel-stack"
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-vpn">
                  <ShieldCheck size={12} weight="bold" aria-hidden="true" />
                  VPN Própria • Infraestrutura Dedicada BR
                </span>
                <span className="nl-site-tv-pill nl-site-mono">Rota BR · 9 ms</span>
              </div>

              {/* Diagrama SVG da VPN Própria */}
              <SplitTunnelDiagram reducedMotion={Boolean(prefersReducedMotion)} />

              <div className="nl-site-tv-vpn-grid">
                <div className="nl-site-tv-vpn-panel nl-site-tv-vpn-panel-tunnel">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Lightning size={15} weight="duotone" aria-hidden="true" style={{ color: '#38bdf8' }} />
                    <strong style={{ fontSize: '0.78rem', color: '#f8fafc' }}>VPN Própria Exclusiva</strong>
                  </div>
                  <div style={{ fontSize: '0.68rem', color: '#cbd5e1', lineHeight: 1.4 }}>
                    Seu app <strong>{displayBrand}</strong> usa nossa infraestrutura dedicada no Brasil (9 ms), ficando livre de bloqueios em qualquer operadora.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <span className="nl-site-mono" style={{ fontSize: '0.62rem', color: '#7dd3fc' }}>
                      Rota Dedicada BR
                    </span>
                    <button
                      type="button"
                      className="nl-site-tv-cta-pill"
                      style={{ minHeight: 28, padding: '0 10px', fontSize: '0.67rem' }}
                      onClick={handleOpenLiveTv}
                    >
                      <Play size={10} weight="bold" aria-hidden="true" />
                      Testar no Canal Ao Vivo
                    </button>
                  </div>
                </div>

                <div className="nl-site-tv-vpn-panel nl-site-tv-vpn-panel-direct">
                  <div style={{ fontSize: '0.71rem', fontWeight: 700, color: '#f8fafc' }}>
                    Livre de bloqueio em qualquer operadora
                  </div>
                  <div className="nl-site-tv-vpn-app-list">
                    {COVERED_OPERATORS.map((operator) => (
                      <div key={operator.name} className="nl-site-tv-vpn-app-row">
                        <span style={{ fontWeight: 600, color: '#f3f6fb' }}>{operator.name}</span>
                        <span style={{ color: '#6ee7b7', fontSize: '0.62rem' }}>{operator.note}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'clean' ? (
            <motion.div
              key="clean"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              className="nl-site-tv-panel-stack"
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-ok">
                  <Broom size={12} weight="bold" aria-hidden="true" />
                  Radar de Limpeza Turbo • Multi-Marca Android 5–14
                </span>
                <span className="nl-site-tv-pill">Incluso na base</span>
              </div>

              <div
                className={`nl-site-tv-clean-card${cleanState === 'done' ? ' nl-site-tv-clean-card-done' : ''}`}
                data-testid="sim-clean-radar"
              >
                <div className="nl-site-tv-clean-grid">
                  <div className="nl-site-tv-radar-wrap" aria-hidden="true">
                    <div
                      className={`nl-site-tv-radar-ring${cleanState === 'scanning' ? ' is-scanning' : ''}${
                        cleanState === 'done' ? ' is-done' : ''
                      }`}
                    >
                      <span className="nl-site-tv-radar-sweep" />
                      <span className="nl-site-tv-radar-core">
                        {cleanState === 'done' ? (
                          <CheckCircle size={20} weight="bold" style={{ color: '#34d399' }} />
                        ) : (
                          <ShieldCheck size={20} weight="duotone" style={{ color: '#38bdf8' }} />
                        )}
                      </span>
                    </div>
                    <span
                      className="nl-site-mono"
                      style={{ fontSize: '0.63rem', color: cleanState === 'done' ? '#6ee7b7' : '#94a3b8' }}
                    >
                      {cleanState === 'done'
                        ? '+180 MB RAM'
                        : cleanState === 'scanning'
                          ? 'Varrendo...'
                          : 'Pronto'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, minWidth: 0 }}>
                    <div>
                      <div
                        style={{
                          fontFamily: 'var(--nls-font-display)',
                          fontWeight: 700,
                          fontSize: '0.93rem',
                          marginBottom: 4,
                          color: '#f8fafc',
                        }}
                      >
                        {cleanState === 'done'
                          ? 'TV Protegida · +180 MB livres'
                          : cleanState === 'scanning'
                            ? 'Otimizando sistema e liberando memória...'
                            : 'Radar de Limpeza Turbo para TV Box e Android TV'}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#cbd5e1', lineHeight: 1.45 }}>
                        {cleanState === 'done'
                          ? 'Limpeza concluída com segurança • +180 MB livres • Sistema e aplicativos essenciais protegidos.'
                          : 'Otimização inteligente que remove lentidão, libera memória e mantém seus aplicativos essenciais protegidos.'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="nl-site-btn nl-site-btn-primary"
                        style={{ minHeight: 36, padding: '0 14px', fontSize: '0.76rem' }}
                        disabled={cleanState === 'scanning'}
                        onClick={handleRunClean}
                      >
                        <Broom size={14} weight="bold" aria-hidden="true" />
                        {cleanState === 'scanning'
                          ? 'Limpando TV Box...'
                          : cleanState === 'done'
                            ? 'Executar Limpeza Novamente'
                            : 'Executar Limpeza Agora'}
                      </button>

                      {cleanState === 'done' ? (
                        <span
                          data-testid="sim-clean-result"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: '0.71rem',
                            fontWeight: 700,
                            color: '#6ee7b7',
                          }}
                        >
                          <CheckCircle size={14} weight="bold" aria-hidden="true" />
                          Status: TV Limpa · +180 MB livres
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'lock' ? (
            <motion.div
              key="lock"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              data-testid="sim-tv-lock-screen"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
                height: '100%',
                background:
                  'radial-gradient(circle at top right, rgba(248, 113, 113, 0.14), transparent 55%), rgba(7, 10, 16, 0.95)',
                borderRadius: 12,
                padding: 12,
                border: '1px solid rgba(248, 113, 113, 0.36)',
              }}
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-danger">
                  <LockKey size={12} weight="bold" aria-hidden="true" />
                  Mensalidade vencida · Trava PIX Premium
                </span>
                <span className="nl-site-tv-pill">{displayBrand}</span>
              </div>

              <div className="nl-site-tv-lock-body">
                <div className="nl-site-tv-qr-frame nl-site-tv-qr-frame-lg" data-testid="sim-lock-qr-frame">
                  <QrCodeSvg
                    value={DEMO_PIX_EMV}
                    size={80}
                    label="QR Code PIX na tela de bloqueio da TV Box com moldura branca"
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                  <div
                    style={{
                      fontFamily: 'var(--nls-font-display)',
                      fontWeight: 700,
                      fontSize: '0.9rem',
                      color: '#f8fafc',
                      lineHeight: 1.25,
                    }}
                  >
                    Sua mensalidade venceu. Pague pelo PIX para liberar na hora.
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#cbd5e1', lineHeight: 1.4 }}>
                    Valor identificador:{' '}
                    <strong className="nl-site-mono" style={{ color: '#f8fafc' }}>
                      R$ 35,02
                    </strong>
                    . Assim que o PIX cair na conta do revendedor, a TV destrava sozinha.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ minHeight: 36, padding: '0 14px', fontSize: '0.75rem', borderRadius: 999 }}
                      onClick={handleSimulatePixUnlock}
                    >
                      <LockKeyOpen size={14} weight="bold" aria-hidden="true" />
                      Simular PIX Recebido (R$ 35,02)
                    </button>
                    <span
                      style={{
                        fontSize: '0.67rem',
                        color: '#94a3b8',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <WhatsappLogo size={13} weight="duotone" aria-hidden="true" />
                      Wi-Fi / Suporte preservado
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          ) : null}
        </div>

        {/* Queixo ultrafino da Smart TV OLED com LED indicador sutil */}
        <div className="nl-site-tv-chin" aria-hidden="true">
          <span
            className="nl-site-tv-led"
            style={{ backgroundColor: ledColor, opacity: 0.9 }}
          />
        </div>
      </div>

      {/* Alternador segmentado de estado Cinema 4K (Normal / VPN / Vencimento / Trava PIX) */}
      <div className="nl-site-sim-state-bar" aria-label="Alternar estado ao vivo da TV Cinema 4K">
        <div className="nl-site-sim-state-pills">
          <button
            type="button"
            className="nl-site-sim-state-btn"
            aria-pressed={activeTab === 'home' && homeState === 'normal' && tvPlayerMode === 'menu'}
            onClick={() => handleSelectCinemaState('normal')}
          >
            Estado Normal
          </button>
          <button
            type="button"
            className="nl-site-sim-state-btn"
            aria-pressed={activeTab === 'home' && homeState === 'vpn'}
            onClick={() => handleSelectCinemaState('vpn')}
          >
            VPN Própria Ativa
          </button>
          <button
            type="button"
            className="nl-site-sim-state-btn"
            aria-pressed={activeTab === 'home' && homeState === 'due'}
            onClick={() => handleSelectCinemaState('due')}
          >
            Aviso Vencimento
          </button>
          <button
            type="button"
            className="nl-site-sim-state-btn"
            aria-pressed={activeTab === 'lock'}
            onClick={() => handleSelectCinemaState('lock')}
          >
            Tela Trava PIX
          </button>
        </div>

        <span className="nl-site-mono" style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
          OLED 4K v4.3 · Android 5–14
        </span>
      </div>

      <div className="nl-site-sim-caption">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <QrCode size={14} weight="duotone" aria-hidden="true" style={{ color: '#94a3b8', flexShrink: 0 }} />
          Simulador interativo (dados demonstrativos): clique em Assistir TV, YouTube, Limpar TV ou no QR Code para testar ao vivo.
        </span>
      </div>
    </div>
  );
});

InteractiveTvSimulator.displayName = 'InteractiveTvSimulator';
