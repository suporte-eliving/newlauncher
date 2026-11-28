import React, { memo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowsLeftRight,
  Broom,
  CalendarBlank,
  CheckCircle,
  Lightning,
  LockKey,
  LockKeyOpen,
  Play,
  QrCode,
  ShieldCheck,
  SquaresFour,
  Television,
  WhatsappLogo,
  WifiHigh,
  YoutubeLogo,
} from './icons';
import { QrCodeSvg } from '../../components/QrCodeSvg';

type SimTab = 'home' | 'vpn' | 'clean' | 'lock';

const DEMO_PIX_EMV =
  '00020126360014BR.GOV.BCB.PIX0114+5511999990001520400005303986540535.025802BR5911NEWLAUNCHER6009SAO PAULO62110507DEMO30163049F2A';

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
  const [carouselMode, setCarouselMode] = useState<'pix' | 'whatsapp'>('pix');

  // Estado interativo da aba Limpar TV
  const [cleanState, setCleanState] = useState<'idle' | 'scanning' | 'done'>('idle');
  // Aviso ao destravar a TV via simulação de PIX recebido
  const [unlockedToast, setUnlockedToast] = useState<string | null>(null);

  const displayBrand = brandName.trim() || 'SUA TV PRO';

  const handleRunClean = () => {
    if (cleanState === 'scanning') return;
    setCleanState('scanning');
    window.setTimeout(() => {
      setCleanState('done');
    }, prefersReducedMotion ? 120 : 650);
  };

  const handleSimulatePixUnlock = () => {
    setUnlockedToast('PIX R$ 35,02 confirmado • +1 mês renovado • TV destravada na hora');
    setActiveTab('home');
  };

  const panelTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { duration: 0.22, ease: [0.23, 1, 0.32, 1] as const };

  return (
    <div className="nl-site-sim-shell" data-testid="landing-tv-simulator">
      {/* Barra superior: input de marca ao vivo + 4 abas interativas */}
      <div className="nl-site-sim-toolbar">
        <div className="nl-site-sim-brand-input-wrap">
          <Television size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
          <label htmlFor="nl-sim-brand" className="nl-site-label" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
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
            onClick={() => setActiveTab('home')}
          >
            <Television size={14} weight="bold" aria-hidden="true" />
            Tela Inicial
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'vpn'}
            className="nl-site-sim-tab"
            onClick={() => setActiveTab('vpn')}
          >
            <ShieldCheck size={14} weight="bold" aria-hidden="true" />
            Smart VPN
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'clean'}
            className="nl-site-sim-tab"
            onClick={() => setActiveTab('clean')}
          >
            <Broom size={14} weight="bold" aria-hidden="true" />
            Limpar TV
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'lock'}
            className="nl-site-sim-tab"
            onClick={() => setActiveTab('lock')}
          >
            <LockKey size={14} weight="bold" aria-hidden="true" />
            Trava PIX
          </button>
        </div>
      </div>

      {/* Moldura real 16:9 da TV Box */}
      <div className="nl-site-tv-bezel" role="tabpanel" aria-label={`Simulação: ${activeTab}`}>
        {activeTab === 'home' ? (
          <motion.div
            key="home"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={panelTransition}
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, height: '100%' }}
          >
              {/* Barra superior da TV */}
              <div className="nl-site-tv-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 7,
                      background: 'rgba(16, 185, 129, 0.2)',
                      border: '1px solid rgba(16, 185, 129, 0.45)',
                      display: 'grid',
                      placeItems: 'center',
                      color: '#34d399',
                      flexShrink: 0,
                    }}
                  >
                    <Television size={14} weight="bold" aria-hidden="true" />
                  </span>
                  <strong
                    data-testid="sim-tv-brand-display"
                    style={{
                      fontFamily: 'var(--nls-font-display)',
                      fontSize: '0.9rem',
                      letterSpacing: '-0.01em',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {displayBrand}
                  </strong>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <span className="nl-site-tv-pill">
                    <CalendarBlank size={12} weight="bold" aria-hidden="true" style={{ color: '#34d399' }} />
                    Vencimento: Dia 15
                  </span>
                  <span className="nl-site-tv-pill">
                    <WifiHigh size={12} weight="bold" aria-hidden="true" style={{ color: '#34d399' }} />
                    Conectado
                  </span>
                </div>
              </div>

              {unlockedToast ? (
                <div
                  data-testid="sim-tv-unlocked-toast"
                  role="status"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 10px',
                    borderRadius: 9,
                    background: 'rgba(16, 185, 129, 0.22)',
                    border: '1px solid rgba(16, 185, 129, 0.55)',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    color: '#d1fae5',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle size={14} weight="bold" aria-hidden="true" />
                    {unlockedToast}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUnlockedToast(null)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#a7f3d0',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    OK
                  </button>
                </div>
              ) : null}

              {/* Grade principal da TV: Hero Assistir TV + Carrossel lateral PIX/WhatsApp */}
              <div className="nl-site-tv-main-grid">
                <div className="nl-site-tv-hero-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 8px',
                        borderRadius: 6,
                        background: 'rgba(16, 185, 129, 0.22)',
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                        color: '#6ee7b7',
                        fontSize: '0.65rem',
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                      }}
                    >
                      TV AO VIVO • HD
                    </span>
                    <span className="nl-site-mono" style={{ fontSize: '0.66rem', color: '#9ca3af' }}>
                      Direct-First
                    </span>
                  </div>

                  <div>
                    <div
                      style={{
                        fontFamily: 'var(--nls-font-display)',
                        fontSize: 'clamp(1rem, 1.8vw, 1.32rem)',
                        fontWeight: 700,
                        lineHeight: 1.15,
                        marginBottom: 4,
                      }}
                    >
                      Pronto para assistir
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#d1d5db', marginBottom: 10 }}>
                      Apenas 1 clique no controle remoto — feito até para clientes idosos.
                    </div>
                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ minHeight: 34, padding: '0 14px', fontSize: '0.78rem', borderRadius: 9 }}
                      onClick={() => setActiveTab('vpn')}
                    >
                      <Play size={13} weight="bold" aria-hidden="true" />
                      Assistir TV
                    </button>
                  </div>
                </div>

                {/* Carrossel lateral clicável: PIX QR real <-> WhatsApp */}
                <div className="nl-site-tv-side-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span
                      style={{
                        fontSize: '0.64rem',
                        fontWeight: 700,
                        letterSpacing: '0.05em',
                        color: '#6ee7b7',
                        textTransform: 'uppercase',
                      }}
                    >
                      {carouselMode === 'pix' ? 'Pagamento PIX' : 'Atendimento'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCarouselMode((prev) => (prev === 'pix' ? 'whatsapp' : 'pix'))}
                      aria-label="Alternar slide lateral da TV entre PIX e WhatsApp"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(255, 255, 255, 0.08)',
                        border: '1px solid rgba(255, 255, 255, 0.14)',
                        color: '#f4f5f7',
                        fontSize: '0.64rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <ArrowsLeftRight size={11} weight="bold" aria-hidden="true" />
                      {carouselMode === 'pix' ? 'Ver WhatsApp' : 'Ver PIX'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ flexShrink: 0 }}>
                      <QrCodeSvg
                        value={carouselMode === 'pix' ? DEMO_PIX_EMV : DEMO_WHATSAPP_URL}
                        size={66}
                        label={
                          carouselMode === 'pix'
                            ? 'QR Code PIX EMV demonstrativo na TV'
                            : 'QR Code de atendimento WhatsApp na TV'
                        }
                      />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.78rem', lineHeight: 1.2 }}>
                        {carouselMode === 'pix' ? 'Renove por R$ 35,02' : 'Suporte WhatsApp'}
                      </div>
                      <div style={{ fontSize: '0.67rem', color: '#9ca3af', marginTop: 3, lineHeight: 1.3 }}>
                        {carouselMode === 'pix'
                          ? 'Centavos identificam o cliente e dão baixa sozinho.'
                          : 'Aponte a câmera para falar com sua revenda.'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span
                      style={{
                        width: carouselMode === 'pix' ? 14 : 6,
                        height: 5,
                        borderRadius: 999,
                        background: carouselMode === 'pix' ? '#10b981' : 'rgba(255,255,255,0.28)',
                      }}
                    />
                    <span
                      style={{
                        width: carouselMode === 'whatsapp' ? 14 : 6,
                        height: 5,
                        borderRadius: 999,
                        background: carouselMode === 'whatsapp' ? '#10b981' : 'rgba(255,255,255,0.28)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Atalhos inferiores clicáveis */}
              <div className="nl-site-tv-bottom">
                <button
                  type="button"
                  className="nl-site-tv-shortcut"
                  onClick={() => setActiveTab('vpn')}
                >
                  <YoutubeLogo size={16} weight="duotone" aria-hidden="true" style={{ color: '#f87171', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div>YouTube</div>
                    <div style={{ fontSize: '0.64rem', color: '#9ca3af', fontWeight: 500 }}>Internet direta</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut nl-site-tv-shortcut-clean"
                  onClick={() => setActiveTab('clean')}
                >
                  <Broom size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div>Limpar TV</div>
                    <div style={{ fontSize: '0.64rem', color: '#6ee7b7', fontWeight: 600 }}>Protegida</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="nl-site-tv-shortcut"
                  onClick={() => setActiveTab('lock')}
                >
                  <SquaresFour size={16} weight="duotone" aria-hidden="true" style={{ color: '#9ca3af', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div>Mais Apps</div>
                    <div style={{ fontSize: '0.64rem', color: '#9ca3af', fontWeight: 500 }}>Fora da VPN</div>
                  </div>
                </button>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'vpn' ? (
            <motion.div
              key="vpn"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, height: '100%' }}
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill" style={{ borderColor: 'rgba(16,185,129,0.45)', color: '#6ee7b7' }}>
                  <ShieldCheck size={13} weight="bold" aria-hidden="true" />
                  Smart VPN Seletiva • Lista Positiva Estrita
                </span>
                <span className="nl-site-tv-pill nl-site-mono">VPS BR • 9 ms</span>
              </div>

              <div className="nl-site-tv-vpn-grid">
                <div
                  style={{
                    borderRadius: 12,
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
                  <div className="nl-site-mono" style={{ fontSize: '0.68rem', color: '#6ee7b7' }}>
                    addAllowedApplication(appTV)
                  </div>
                </div>

                <div
                  style={{
                    borderRadius: 12,
                    background: 'rgba(14, 17, 22, 0.88)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    padding: 11,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#f4f5f7' }}>
                    37 apps protegidos — 100% Internet Direta da casa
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
                          borderRadius: 7,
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
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, height: '100%' }}
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill" style={{ borderColor: 'rgba(16,185,129,0.45)', color: '#6ee7b7' }}>
                  <Broom size={13} weight="bold" aria-hidden="true" />
                  Limpeza Segura On-Device • MXQ Android 5–14
                </span>
                <span className="nl-site-tv-pill">Modo Anti-Brick</span>
              </div>

              <div
                style={{
                  flex: 1,
                  borderRadius: 12,
                  background: 'rgba(14, 17, 22, 0.88)',
                  border:
                    cleanState === 'done'
                      ? '1px solid rgba(16, 185, 129, 0.55)'
                      : '1px solid rgba(255, 255, 255, 0.12)',
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontFamily: 'var(--nls-font-display)', fontWeight: 700, fontSize: '0.98rem', marginBottom: 4 }}>
                    {cleanState === 'done'
                      ? 'TV Box Protegida • YouTube, Netflix e App de TV intactos'
                      : cleanState === 'scanning'
                        ? 'Verificando pacotes suspeitos e cache pesado...'
                        : 'Remova travamentos, adware e droppers de TV Box antiga'}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#9ca3af', lineHeight: 1.45 }}>
                    {cleanState === 'done'
                      ? '2 pacotes de risco neutralizados (adware/fota) • 184 MB liberados • firmware e apps oficiais preservados.'
                      : 'Lista de proteção rigorosa impede desinstalar YouTube, Netflix, Google Play, configurações ou o aplicativo de TV do cliente.'}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="nl-site-btn nl-site-btn-primary"
                    style={{ minHeight: 38, padding: '0 16px', fontSize: '0.8rem' }}
                    disabled={cleanState === 'scanning'}
                    onClick={handleRunClean}
                  >
                    <Broom size={15} weight="bold" aria-hidden="true" />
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
                        gap: 6,
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        color: '#6ee7b7',
                      }}
                    >
                      <CheckCircle size={15} weight="bold" aria-hidden="true" />
                      Status: TV Limpa
                    </span>
                  ) : null}
                </div>
              </div>
            </motion.div>
          ) : null}

          {activeTab === 'lock' ? (
            <motion.div
              key="lock"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={panelTransition}
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
                height: '100%',
                background: 'rgba(9, 9, 11, 0.88)',
                borderRadius: 10,
                padding: 12,
                border: '1px solid rgba(239, 68, 68, 0.45)',
              }}
            >
              <div className="nl-site-tv-top">
                <span className="nl-site-tv-pill" style={{ borderColor: 'rgba(239, 68, 68, 0.5)', color: '#fca5a5' }}>
                  <LockKey size={13} weight="bold" aria-hidden="true" />
                  Acesso temporariamente suspenso
                </span>
                <span className="nl-site-tv-pill">{displayBrand}</span>
              </div>

              <div className="nl-site-tv-lock-body">
                <div style={{ flexShrink: 0 }}>
                  <QrCodeSvg
                    value={DEMO_PIX_EMV}
                    size={88}
                    label="QR Code PIX na tela de bloqueio da TV Box"
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--nls-font-display)', fontWeight: 700, fontSize: '0.94rem' }}>
                    Sua mensalidade venceu. Pague pelo PIX para liberar na hora.
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#9ca3af', lineHeight: 1.4 }}>
                    Valor identificador: <strong className="nl-site-mono" style={{ color: '#f4f5f7' }}>R$ 35,02</strong>. Assim que o PIX cair no seu banco, o painel renova +1 mês e destrava esta TV sozinho.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ minHeight: 36, padding: '0 14px', fontSize: '0.76rem' }}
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

      <div className="nl-site-sim-caption">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <QrCode size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
          Digite acima o nome da sua revenda e teste as 4 telas da TV Box.
        </span>
        <span className="nl-site-mono" style={{ color: '#6ee7b7' }}>
          APK v3.0.1 • Android 5–14
        </span>
      </div>
    </div>
  );
});

InteractiveTvSimulator.displayName = 'InteractiveTvSimulator';
