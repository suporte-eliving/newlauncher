import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion, useScroll, useSpring } from 'motion/react';
import {
  ArrowRight,
  Bank,
  Cpu,
  DownloadSimple,
  List,
  ShieldCheck,
  SignIn,
  Sparkle,
  SquaresFour,
  UserPlus,
  X,
} from './icons';
import { getHomePathForRole, useAuth } from '../../auth/AuthContext';
import '../../styles/landing.css';
import '../../styles/landing-showcase.css';
import '../../styles/landing-conversion.css';
import { BentoShowcase } from './BentoShowcase';
import { InteractivePanelTour } from './InteractivePanelTour';
import { InteractiveTvSimulator } from './InteractiveTvSimulator';
import {
  LandingComparisonSection,
  LandingFaqSection,
  LandingFooter,
  LandingStepsSection,
} from './LandingFaqFooter';
import { ProfitCalculatorPricing } from './ProfitCalculatorPricing';
import { QuickTrialRegisterSection } from './QuickTrialRegisterSection';

const NAV_LINKS = [
  { id: 'comparativo', href: '#comparativo', label: 'Comparativo' },
  { id: 'recursos', href: '#recursos', label: 'Recursos' },
  { id: 'painel', href: '#painel', label: 'Painel' },
  { id: 'preco', href: '#preco', label: 'Planos' },
  { id: 'duvidas', href: '#duvidas', label: 'Dúvidas' },
] as const;

const TRUST_ITEMS = [
  {
    icon: Cpu,
    strong: 'Multi-Marca Android 5–14',
    rest: '(Mi Box, Fire TV, Google TV, TV Box e Smart TVs)',
  },
  { icon: ShieldCheck, strong: 'VPN Própria', rest: '(Livre de bloqueio em qualquer operadora)' },
  { icon: Bank, strong: 'PIX no Banco', rest: '(Taxa R$ 0,00)' },
  { icon: Sparkle, strong: 'Cadastros por IA', rest: '(Foto e Voz)' },
  { icon: DownloadSimple, strong: 'Sem PC', rest: '(Link ou Pendrive)' },
] as const;

const NewLauncherLogoMark: React.FC = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="2.5" y="4.5" width="19" height="13" rx="3" stroke="#f8fafc" strokeWidth="1.8" />
    <path d="M9.75 8.5L15 11L9.75 13.5V8.5Z" fill="#f8fafc" />
    <circle cx="18.25" cy="7.75" r="1.35" fill="#10b981" />
    <path d="M8.5 20.5H15.5" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const LandingPage: React.FC = () => {
  const { user } = useAuth();
  const prefersReducedMotion = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>('');

  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    restDelta: 0.001,
  });

  const panelPath = user ? getHomePathForRole(user.role) : '/login';

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const elements = NAV_LINKS.map((item) => document.getElementById(item.id)).filter(
      (el): el is HTMLElement => Boolean(el),
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target.id) {
          setActiveSection(visible[0].target.id);
        }
      },
      {
        rootMargin: '-22% 0px -58% 0px',
        threshold: [0.1, 0.35, 0.6],
      },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="nl-site-root" data-testid="landing-page-root">
      <div className="nl-site-grain" aria-hidden="true" />
      <a href="#conteudo-principal" className="nl-site-skip">
        Pular para o conteúdo principal
      </a>

      {/* Navbar Apple-Style Vidro Fosco + Scroll-Spy + Progresso */}
      <header className="nl-site-nav">
        <div className="nl-site-container nl-site-nav-inner">
          <a href="#topo" className="nl-site-brand">
            <span className="nl-site-brand-badge">
              <NewLauncherLogoMark />
            </span>
            <span>NewLauncher</span>
            <span className="nl-site-brand-version nl-site-mono">v4.3</span>
          </a>

          <nav aria-label="Navegação principal do site">
            <ul className="nl-site-nav-links">
              {NAV_LINKS.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      className={`nl-site-nav-link${isActive ? ' nl-site-nav-link-active' : ''}`}
                      aria-current={isActive ? 'location' : undefined}
                    >
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="nl-site-nav-actions">
            {user ? (
              <Link to={panelPath} className="nl-site-btn nl-site-btn-primary">
                <SquaresFour size={16} weight="bold" aria-hidden="true" />
                Ir para meu Painel
              </Link>
            ) : (
              <>
                <Link to="/login" className="nl-site-btn nl-site-btn-secondary">
                  <SignIn size={16} weight="bold" aria-hidden="true" />
                  Entrar
                </Link>
                <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary">
                  <UserPlus size={16} weight="bold" aria-hidden="true" />
                  Testar Grátis 2h
                </a>
              </>
            )}
          </div>

          <button
            type="button"
            className="nl-site-mobile-toggle"
            aria-label={mobileMenuOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
            aria-expanded={mobileMenuOpen}
            aria-controls="nl-site-mobile-drawer"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? (
              <X size={20} weight="bold" aria-hidden="true" />
            ) : (
              <List size={20} weight="bold" aria-hidden="true" />
            )}
          </button>
        </div>

        <motion.div
          className="nl-site-scroll-progress"
          style={{ scaleX: prefersReducedMotion ? scrollYProgress : smoothProgress }}
          aria-hidden="true"
        />
      </header>

      {/* Menu Mobile Drawer */}
      {mobileMenuOpen ? (
        <div id="nl-site-mobile-drawer" className="nl-site-mobile-drawer" role="dialog" aria-label="Menu do site">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="nl-site-btn nl-site-btn-secondary"
              style={{ justifyContent: 'flex-start' }}
              onClick={() => setMobileMenuOpen(false)}
            >
              {item.label}
            </a>
          ))}
          <div
            style={{
              borderTop: '1px solid var(--nls-border)',
              paddingTop: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {user ? (
              <Link
                to={panelPath}
                className="nl-site-btn nl-site-btn-primary"
                onClick={() => setMobileMenuOpen(false)}
              >
                <SquaresFour size={16} weight="bold" aria-hidden="true" />
                Ir para meu Painel
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="nl-site-btn nl-site-btn-secondary"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <SignIn size={16} weight="bold" aria-hidden="true" />
                  Entrar no Painel
                </Link>
                <a
                  href="#testar-gratis"
                  className="nl-site-btn nl-site-btn-primary"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <UserPlus size={16} weight="bold" aria-hidden="true" />
                  Testar Grátis 2h
                </a>
              </>
            )}
          </div>
        </div>
      ) : null}

      <main id="conteudo-principal" tabIndex={-1}>
        {/* 1. Hero Assimétrico (0.92fr / 1.08fr) + Palco Smart TV OLED 4K */}
        <section id="topo" className="nl-site-hero" aria-labelledby="hero-headline">
          <div className="nl-site-hero-backdrop" aria-hidden="true" />
          <div className="nl-site-container nl-site-hero-grid">
            <div className="nl-site-hero-copy">
              <h1 id="hero-headline" className="nl-site-h1">
                Sua marca na TV Box e Android TV.{' '}
                <span className="nl-site-h1-secondary">PIX taxa zero e gestão pelo celular.</span>
              </h1>

              <p className="nl-site-lead">
                Multi-Marca Android 5–14 para Mi Box, Fire TV Stick, Google TV, TV Box e Smart TVs. O cliente liga a TV e entra nos canais em 3 segundos, você importa carteiras com Cadastros por IA por foto ou voz, conta com VPN Própria livre de bloqueio de qualquer operadora e recebe PIX direto no seu banco.
              </p>

              <div className="nl-site-cta-row">
                <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary nl-site-btn-lg">
                  Testar Grátis 2h (sem cartão)
                  <ArrowRight size={17} weight="bold" aria-hidden="true" />
                </a>
                <Link to={panelPath} className="nl-site-btn nl-site-btn-secondary nl-site-btn-lg">
                  {user ? 'Ir para meu Painel' : 'Já tenho conta — Entrar'}
                </Link>
              </div>

              <div className="nl-site-metrics-strip" aria-label="Principais diferenciais da plataforma">
                <div className="nl-site-metric-cell">
                  <div className="nl-site-metric-val">R$ 100 único</div>
                  <div className="nl-site-metric-lbl">Pagamento único · até 100 clientes</div>
                </div>
                <div className="nl-site-metric-cell">
                  <div className="nl-site-metric-val">3 segundos</div>
                  <div className="nl-site-metric-lbl">Entra direto na TV ao ligar</div>
                </div>
                <div className="nl-site-metric-cell">
                  <div className="nl-site-metric-val">Foto ou Voz</div>
                  <div className="nl-site-metric-lbl">Cadastros por IA em lote</div>
                </div>
                <div className="nl-site-metric-cell">
                  <div className="nl-site-metric-val">Taxa R$ 0,00</div>
                  <div className="nl-site-metric-lbl">PIX direto no seu banco</div>
                </div>
              </div>
            </div>

            <InteractiveTvSimulator />
          </div>
        </section>

        {/* 2. Faixa de Compatibilidade e Segurança Técnica (Grid estrito 5 colunas) */}
        <section className="nl-site-trust-bar" aria-label="Compatibilidade e segurança técnica">
          <div className="nl-site-container">
            <ul className="nl-site-trust-list">
              {TRUST_ITEMS.map(({ icon: Icon, strong, rest }) => (
                <li key={strong} className="nl-site-trust-item">
                  <span className="nl-site-trust-icon" aria-hidden="true">
                    <Icon size={15} weight="duotone" />
                  </span>
                  <span className="nl-site-trust-copy">
                    <strong className="nl-site-trust-title">{strong}</strong>{' '}
                    <span className="nl-site-trust-sub">{rest}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 3. Comparativo Antes vs Com NewLauncher (#comparativo) */}
        <LandingComparisonSection />

        {/* 4. Bento Grid 2.0 + Cadastros por IA (#recursos / #smart-vpn) */}
        <BentoShowcase />

        {/* 5. Tour Interativo do Painel do Revendedor (#painel) */}
        <InteractivePanelTour />

        {/* 6. Como começar em 3 Passos (#como-funciona) */}
        <LandingStepsSection />

        {/* 7. Calculadora Interativa de Lucro + Planos v4.3 (#preco) */}
        <ProfitCalculatorPricing />

        {/* 8. FAQ Editorial Side-by-Side (#duvidas) */}
        <LandingFaqSection />

        {/* 9. Cadastro Grátis 2h Integrado (#testar-gratis) */}
        <QuickTrialRegisterSection />
      </main>

      {/* 10. Rodapé Profissional + Modais Legais */}
      <LandingFooter />

      {/* Barra Mobile Fixa na Thumb-Zone */}
      <div className="nl-site-mobile-sticky-cta" aria-label="Atalhos rápidos">
        {user ? (
          <Link to={panelPath} className="nl-site-btn nl-site-btn-primary" style={{ flex: 1 }}>
            <SquaresFour size={16} weight="bold" aria-hidden="true" />
            Ir para meu Painel
          </Link>
        ) : (
          <>
            <Link to="/login" className="nl-site-btn nl-site-btn-secondary" style={{ flex: '0 0 auto' }}>
              Entrar
            </Link>
            <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary" style={{ flex: 1 }}>
              Testar Grátis 2h
            </a>
          </>
        )}
      </div>
    </div>
  );
};

export default LandingPage;
