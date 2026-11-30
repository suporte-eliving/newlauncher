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
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../../security/protectedApps';

type SimTab = 'home' | 'vpn' | 'clean' | 'lock';
type CinemaHomeState = 'normal' | 'vpn' | 'due';
type TvPlayerMode = 'menu' | 'live_direct' | 'live_detecting' | 'live_vpn';

const DEMO_PIX_EMV =
  '00020126360014BR.GOV.BCB.PIX0114+5511999990001520400005303986540535.025802BR5911NEWLAUNCHER6009SAO PAULO62110507DEMO4006304A1B2';

const DEMO_WHATSAPP_URL = 'https://wa.me/5511999990001';

const DIRECT_PROTECTED_APPS = [
  { name: 'YouTube TV', note: 'Internet direta da casa' },
  { name: 'Netflix', note: 'Nunca passa na VPN' },
  { name: 'Prime Video', note: 'Rota direta sem bloqueio' },
  { name: 'Globoplay', note: 'IP residencial preservado' },
  { name: 'Play Store', note: 'Atualização direta' },
];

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
        title: 'Smart VPN desligada na hora ao sair do app de TV',
        detail: 'Banda economizada: túnel só volta a ligar se a operadora bloquear novamente.',
      });
    }
  };

  const handleOpenDockYoutube = () => {
    setEasyModeOpen(false);
    setDockInfoToast({
      kind: 'youtube',
      title: 'YouTube abre direto na internet da casa — nunca passa pela VPN',
      detail: 'IP residencial preservado · 0 MB consumidos no seu servidor VPS.',
    });
  };

  const handleOpenDockMoreApps = () => {
    setEasyModeOpen(false);
    setDockInfoToast({
      kind: 'apps',
      title: 'Netflix, Prime Video, Globoplay e Play Store ficam 100% fora da VPN',
      detail: `${NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} aplicativos oficiais protegidos na lista de rota direta.`,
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
  const vpnPillLabel = isVpnVisualActive ? 'Smart VPN BR · 9 ms' : 'Internet Direta';
  const vpnDotColor = isVpnVisualActive ? '#38bdf8' : '#10b981';

  const ledColor =
    activeTab === 'lock'
      ? '#f87171'
      : isVpnVisualActive
        ? '#38bdf8'
        : '#10b981';

  return (
    <div className="nl-site-sim-shell" data-testid="landing-tv-simulator">
      {/* Barra superior: input de marca ao vivo + 4 abas interativas */}
      <div className="nl-site-sim-toolbar">
        <div className="nl-site-sim-brand-input-wrap">
          <Television size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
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
            Smart VPN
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

      {/* Chassi realista de Smart TV OLED 4K com borda ultrafina */}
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
                      style={{ background: '#ef4444' }}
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
                    Smart VPN Ativa · 9 ms
                  </span>
                ) : tvPlayerMode === 'live_detecting' ? (
                  <span className="nl-site-tv-pill nl-site-tv-pill-warn" data-testid="sim-live-status-pill">
                    <WarningCircle size={12} weight="bold" aria-hidden="true" />
                    Bloqueio detectado...
                  </span>
                ) : (
                  <span className="nl-site-tv-pill nl-site-tv-pill-ok" data-testid="sim-live-status-pill">
                    <CheckCircle size={12} weight="bold" aria-hidden="true" />
                    Tudo certo — VPN economizada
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
                        Internet Direta da Casa · Smart VPN DESLIGADA (R$ 0 de banda)
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Conexão limpa na operadora do cliente. O túnel só é acionado se houver bloqueio — economizando 100% da banda da sua VPS.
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
                        Bloqueio da operadora detectado — ativando Smart VPN seletiva...
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Fechando túnel WireGuard BR exclusivo para o aplicativo de TV em menos de 1 segundo, mantendo YouTube e Netflix fora da VPN.
                      </p>
                    </>
                  ) : null}

                  {tvPlayerMode === 'live_vpn' ? (
                    <>
                      <div className="nl-site-tv-live-heading">
                        Bloqueio contornado · Túnel ativo SÓ no app de TV (9 ms)
                      </div>
                      <p className="nl-site-tv-live-desc">
                        Canal estabilizado pela Smart VPN BR (9 ms). YouTube, Netflix e Prime Video continuam 100% fora da VPN na internet da casa.
                      </p>
                      <div className="nl-site-tv-live-actions">
                        <button
                          type="button"
                          className="nl-site-tv-cta-pill"
                          data-testid="sim-btn-back-menu-vpn"
                          onClick={() => handleBackToMenu(true)}
                        >
                          <ArrowLeft size={13} weight="bold" aria-hidden="true" />
                          Voltar ao Menu (Desliga VPN na hora)
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="nl-site-tv-live-footer">
                <span className="nl-site-mono" style={{ fontSize: '0.64rem', color: '#e5e7eb' }}>
                  {tvPlayerMode === 'live_vpn'
                    ? 'ROTA: WIREGUARD BR 9 ms (SOMENTE APP TV)'
                    : 'ROTA: DIRETA RESIDENCIAL · 0 MB NA VPS'}
                </span>
                <span className="nl-site-mono" style={{ fontSize: '0.64rem', color: '#9ca3af' }}>
                  1080p60 · H.265
                </span>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'home' && tvPlayerMode === 'menu' ? (
            <motion.div
              key="home"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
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
                  <strong
                    data-testid="sim-tv-brand-display"
                    className="nl-site-tv-brand-text"
                  >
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
                    <Clock size={11} weight="bold" aria-hidden="true" style={{ display: 'inline', marginRight: 3, verticalAlign: '-1px', color: '#9ca3af' }} />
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
                    <div style={{ fontWeight: 700, color: '#ffffff', fontSize: '0.73rem' }}>
                      {dockInfoToast.title}
                    </div>
                    <div style={{ fontSize: '0.65rem', color: '#a7f3d0', marginTop: 1 }}>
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
                    <div style={{ fontWeight: 700, color: '#ffffff', fontSize: '0.73rem' }}>
                      Modo Fácil: feito para clientes idosos e leigos no controle
                    </div>
                    <div style={{ fontSize: '0.65rem', color: '#d1fae5', marginTop: 1 }}>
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
                <div className="nl-site-tv-hero-card">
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
                      <Sparkle size={11} weight="bold" aria-hidden="true" />
                      Modo Fácil: entra na TV em 3s
                    </button>
                  </div>

                  <div className="nl-site-tv-hero-foot">
                    <div className="nl-site-tv-hero-title">
                      {homeState === 'due'
                        ? 'Renove sem sair do sofá'
                        : homeState === 'vpn'
                          ? 'Rota protegida em 9 ms'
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
                        {homeState === 'vpn' ? 'Túnel Seletivo · 9 ms' : 'Direct-First · R$ 0 banda'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cartão Lateral 38%: Carrossel Clicável com QR Code Centralizado (zero buraco vazio) */}
                <div
                  className="nl-site-tv-side-card"
                  data-testid="sim-tv-side-carousel"
                >
                  <div className="nl-site-tv-side-head">
                    <span
                      className="nl-site-tv-side-badge"
                      style={{
                        color: carouselMode === 'pix' ? '#6ee7b7' : '#fde68a',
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
                        size={74}
                        label={
                          carouselMode === 'pix'
                            ? 'QR Code PIX EMV demonstrativo na TV legível a 3 metros'
                            : 'QR Code de atendimento WhatsApp na TV legível a 3 metros'
                        }
                      />
                    </div>
                    <div className="nl-site-tv-side-title">
                      {carouselMode === 'pix' ? 'R$ 35,02 · Baixa na hora' : 'WhatsApp do Revendedor'}
                    </div>
                    <div className="nl-site-tv-side-sub">
                      {carouselMode === 'pix'
                        ? 'QR demonstrativo · Aponte o celular'
                        : 'Exemplo demonstração · Suporte direto'}
                    </div>
                  </button>

                  <div className="nl-site-tv-side-footer">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span
                        className="nl-site-tv-side-dot"
                        style={{
                          width: carouselMode === 'pix' ? 16 : 6,
                          background: carouselMode === 'pix' ? '#10b981' : 'rgba(255,255,255,0.28)',
                        }}
                      />
                      <span
                        className="nl-site-tv-side-dot"
                        style={{
                          width: carouselMode === 'whatsapp' ? 16 : 6,
                          background: carouselMode === 'whatsapp' ? '#10b981' : 'rgba(255,255,255,0.28)',
                        }}
                      />
                    </div>
                    <span className="nl-site-mono" style={{ fontSize: '0.6rem', color: '#9ca3af' }}>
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
                    style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.35)' }}
                  >
                    <YoutubeLogo size={15} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>YouTube</div>
                    <div style={{ fontSize: '0.63rem', color: '#9ca3af', fontWeight: 500 }}>Internet direta</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut nl-site-tv-shortcut-clean"
                  onClick={handleOpenDockClean}
                >
                  <span
                    className="nl-site-tv-dock-capsule"
                    style={{ background: 'rgba(16, 185, 129, 0.22)', color: '#6ee7b7', borderColor: 'rgba(16, 185, 129, 0.42)' }}
                  >
                    <Broom size={15} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>Limpar TV</div>
                    <div style={{ fontSize: '0.63rem', color: '#6ee7b7', fontWeight: 600 }}>Protegida</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut"
                  onClick={handleOpenDockMoreApps}
                >
                  <span
                    className="nl-site-tv-dock-capsule"
                    style={{ background: 'rgba(56, 189, 248, 0.18)', color: '#7dd3fc', borderColor: 'rgba(56, 189, 248, 0.35)' }}
                  >
                    <SquaresFour size={15} weight="duotone" aria-hidden="true" />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div>Mais Apps</div>
                    <div style={{ fontSize: '0.63rem', color: '#9ca3af', fontWeight: 500 }}>Fora da VPN</div>
                  </div>
                </button>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'vpn' ? (
            <motion.div
              key="vpn"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              className="nl-site-tv-panel-stack"
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-ok">
                  <ShieldCheck size={13} weight="bold" aria-hidden="true" />
                  Smart VPN Seletiva • Lista Positiva Estrita
                </span>
                <span className="nl-site-tv-pill nl-site-tv-pill-vpn nl-site-mono">VPS BR • 9 ms</span>
              </div>

              <div className="nl-site-tv-vpn-grid">
                <div
                  style={{
                    borderRadius: 16,
                    background: 'rgba(16, 185, 129, 0.14)',
                    border: '1px solid rgba(16, 185, 129, 0.45)',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Lightning size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                    <strong style={{ fontSize: '0.82rem' }}>App de TV Autorizado</strong>
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#d1fae5', lineHeight: 1.45 }}>
                    <strong>{displayBrand}</strong> tenta primeiro a internet direta. Só entra no túnel WireGuard BR (9 ms) se a rota da operadora falhar.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span className="nl-site-mono" style={{ fontSize: '0.66rem', color: '#6ee7b7' }}>
                      addAllowedApplication(appTV)
                    </span>
                    <button
                      type="button"
                      className="nl-site-tv-cta-pill"
                      style={{ minHeight: 30, padding: '0 12px', fontSize: '0.7rem' }}
                      onClick={handleOpenLiveTv}
                    >
                      <Play size={11} weight="bold" aria-hidden="true" />
                      Testar no Canal Ao Vivo
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    borderRadius: 16,
                    background: 'rgba(11, 14, 20, 0.88)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    padding: 11,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#f4f5f7' }}>
                    {NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} apps protegidos — 100% Internet Direta da casa
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {DIRECT_PROTECTED_APPS.map((app) => (
                      <div
                        key={app.name}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: '0.7rem',
                          padding: '3px 7px',
                          borderRadius: 8,
                          background: 'rgba(16, 185, 129, 0.08)',
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>{app.name}</span>
                        <span style={{ color: '#6ee7b7', fontSize: '0.66rem' }}>{app.note}</span>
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
              initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              className="nl-site-tv-panel-stack"
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-ok">
                  <Broom size={13} weight="bold" aria-hidden="true" />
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
                          <CheckCircle size={22} weight="bold" />
                        ) : (
                          <ShieldCheck size={22} weight="duotone" />
                        )}
                      </span>
                    </div>
                    <span className="nl-site-mono" style={{ fontSize: '0.64rem', color: cleanState === 'done' ? '#6ee7b7' : '#9ca3af' }}>
                      {cleanState === 'done'
                        ? '+180 MB RAM'
                        : cleanState === 'scanning'
                          ? 'Varrendo...'
                          : 'Pronto'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, minWidth: 0 }}>
                    <div>
                      <div style={{ fontFamily: 'var(--nls-font-display)', fontWeight: 700, fontSize: '0.96rem', marginBottom: 4, color: '#ffffff' }}>
                        {cleanState === 'done'
                          ? 'TV Protegida · +180 MB livres'
                          : cleanState === 'scanning'
                            ? 'Verificando pacotes suspeitos e liberando RAM...'
                            : 'Radar de Limpeza Turbo para TV Box e Android TV'}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#d1d5db', lineHeight: 1.45 }}>
                        {cleanState === 'done'
                          ? '2 pacotes de risco neutralizados (adware/fota) • +180 MB livres • YouTube, Netflix e App de TV intactos.'
                          : 'Lista de proteção rigorosa impede desinstalar YouTube, Netflix, Google Play, configurações ou o aplicativo de TV do cliente.'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="nl-site-btn nl-site-btn-primary"
                        style={{ minHeight: 36, padding: '0 15px', fontSize: '0.78rem' }}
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
                            fontSize: '0.72rem',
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
              initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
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
                  'radial-gradient(circle at top right, rgba(239, 68, 68, 0.16), transparent 55%), rgba(9, 11, 16, 0.94)',
                borderRadius: 14,
                padding: 13,
                border: '1px solid rgba(239, 68, 68, 0.45)',
              }}
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill nl-site-tv-pill-danger">
                  <LockKey size={13} weight="bold" aria-hidden="true" />
                  Mensalidade vencida · Trava PIX Premium
                </span>
                <span className="nl-site-tv-pill">{displayBrand}</span>
              </div>

              <div className="nl-site-tv-lock-body">
                <div className="nl-site-tv-qr-frame nl-site-tv-qr-frame-lg" data-testid="sim-lock-qr-frame">
                  <QrCodeSvg
                    value={DEMO_PIX_EMV}
                    size={84}
                    label="QR Code PIX na tela de bloqueio da TV Box com moldura branca"
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--nls-font-display)', fontWeight: 700, fontSize: '0.94rem', color: '#ffffff' }}>
                    Sua mensalidade venceu. Pague pelo PIX para liberar na hora.
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#d1d5db', lineHeight: 1.4 }}>
                    Valor identificador: <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>R$ 35,02</strong>. Assim que o PIX cair na conta do revendedor, a TV destrava sozinha.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ minHeight: 36, padding: '0 14px', fontSize: '0.76rem', borderRadius: 999 }}
                      onClick={handleSimulatePixUnlock}
                    >
                      <LockKeyOpen size={14} weight="bold" aria-hidden="true" />
                      Simular PIX Recebido (R$ 35,02)
                    </button>
                    <span style={{ fontSize: '0.68rem', color: '#9ca3af', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <WhatsappLogo size={13} weight="duotone" aria-hidden="true" />
                      Wi-Fi / Suporte preservado
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          ) : null}
        </div>

        {/* Queixo ultrafino da Smart TV OLED com LED indicador de status */}
        <div className="nl-site-tv-chin" aria-hidden="true">
          <span
            className="nl-site-tv-led"
            style={{ backgroundColor: ledColor, boxShadow: `0 0 8px ${ledColor}` }}
          />
        </div>
      </div>

      {/* Alternador rápido de estado Cinema 4K (Normal / VPN / Vencimento / Trava PIX) */}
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
            Smart VPN Ativa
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

        <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: '#6ee7b7' }}>
          OLED 4K v4.3 · Android 5–14
        </span>
      </div>

      <div className="nl-site-sim-caption">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <QrCode size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
          Simulador interativo (dados demonstrativos): clique em Assistir TV, YouTube, Limpar TV ou no QR Code para testar ao vivo.
        </span>
      </div>
    </div>
  );
});

InteractiveTvSimulator.displayName = 'InteractiveTvSimulator';
