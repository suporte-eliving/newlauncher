import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle,
  DownloadSimple,
  Prohibit,
  Question,
  SignIn,
  X,
} from './icons';

const APK_V301_URL =
  'https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk';

const BEFORE_ITEMS = [
  'Tela inicial confusa com anúncios, ícones chineses e cliente perdido no controle remoto.',
  'VPN global travando YouTube, Netflix e Globoplay — gerando reclamação todo dia no WhatsApp.',
  'Cobrança manual de mensalidade conferindo comprovante foto por foto no celular.',
  'Custo variável por crédito ou aparelho que come a margem conforme sua base cresce.',
  'TV Box MXQ ficando lenta por acúmulo de apps suspeitos e lixo de firmware.',
];

const AFTER_ITEMS = [
  'Tela inicial limpa 16:9 com a sua marca, botão grande Assistir TV e pílula de vencimento.',
  'Smart VPN seletiva em lista positiva: 37 apps protegidos ficam 100% na internet direta da casa.',
  'PIX automático sem taxa de gateway: centavos identificadores dão baixa +1 mês e destravam a TV.',
  'Custo fixo de R$ 100/mês para até 100 clientes ativos — seu lucro cresce sem sustos.',
  'Limpeza segura on-device em 1 clique, preservando YouTube, Netflix e seu app de TV.',
];

const STEPS = [
  {
    num: '01',
    title: 'Crie sua conta grátis em 30 segundos',
    desc: 'Informe nome da marca, e-mail e senha no formulário abaixo. Você entra direto no painel com 2 horas grátis e até 5 clientes liberados.',
  },
  {
    num: '02',
    title: 'Personalize sua TV e chave PIX',
    desc: 'Suba seu APK em 1 clique, ajuste cores, carrossel WhatsApp/PIX e gere um código curto de 8 dígitos (ex.: A7K4-9M2P).',
  },
  {
    num: '03',
    title: 'Ative na TV Box sem PC ou via Installer',
    desc: 'Instale o APK v3.0.1, digite o código no botão Vincular TV e pronto: visual, segurança HMAC e PIX já ficam ativos.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Funciona em TV Box MXQ antiga (Android 5 ao 14)?',
    a: 'Sim. O NewLauncher TV v3.0.1 foi construído leve (6,9 MB, multi-ABI arm64/armeabi-v7a) pensado exatamente para MXQ, TX3, HTV e caixinhas Android 5 a 14, inclusive com proteção contra RAM falsa de firmware.',
  },
  {
    q: 'A Smart VPN vai travar ou bloquear YouTube, Netflix e Prime Video?',
    a: 'Nunca. O núcleo WireGuard opera em lista positiva estrita: somente o pacote do seu aplicativo de TV autorizado pode entrar na VPN quando a rota direta falha. 37 apps oficiais (YouTube, Netflix, Prime, Globoplay, Disney+, Play Store e sistema) nunca entram no túnel.',
  },
  {
    q: 'Preciso pagar taxa de gateway para ter baixa automática de PIX?',
    a: 'Não. O dinheiro cai direto na sua chave PIX no seu banco (Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago ou outro) com R$ 0,00 de taxa. O painel atribui centavos identificadores (ex.: R$ 35,01) e lê o aviso automático via MacroDroid ou Atalhos do iPhone.',
  },
  {
    q: 'Preciso de computador para instalar na casa do cliente?',
    a: 'Não é obrigatório. Você pode baixar o APK v3.0.1 direto na TV Box, abrir Vincular TV e digitar o código curto de 8 dígitos gerado no painel. Se preferir configurar várias caixas em bancada, também disponibilizamos o NewLauncher Installer Windows via Wi-Fi.',
  },
  {
    q: 'Meus clientes idosos conseguem usar sem suporte toda hora?',
    a: 'Sim. A tela inicial foca automaticamente no botão grande Assistir TV (basta apertar OK no controle), tem fontes grandes de alto contraste e os atalhos essenciais (YouTube, Limpar TV e Mais Apps) logo abaixo.',
  },
  {
    q: 'Se no futuro eu quiser trocar de domínio ou servidor VPS, perco meus clientes?',
    a: 'Não. Toda a arquitetura é portátil com backups criptografados do PostgreSQL 16 e o campo de servidor na tela de ativação e no Instalador Windows é totalmente editável para migrações sem dor de cabeça.',
  },
];

export const LandingComparisonSection: React.FC = () => (
  <section id="comparativo" className="nl-site-section" aria-labelledby="comparativo-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <span className="nl-site-kicker">Operação na prática</span>
        <h2 id="comparativo-titulo" className="nl-site-h2">
          A diferença entre apagar incêndio no WhatsApp e operar com padrão profissional
        </h2>
      </div>

      <div className="nl-site-compare-grid">
        <article className="nl-site-surface">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Prohibit size={20} weight="duotone" aria-hidden="true" style={{ color: '#f87171' }} />
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.15rem', margin: 0 }}>
              Sem o NewLauncher
            </h3>
          </div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.92rem', color: 'var(--nls-text-muted)' }}>
            {BEFORE_ITEMS.map((item) => (
              <li key={item} style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <Prohibit size={16} weight="bold" aria-hidden="true" style={{ color: '#f87171', flexShrink: 0, marginTop: 3 }} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </article>

        <article className="nl-site-surface nl-site-surface-accent">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <CheckCircle size={20} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.15rem', margin: 0 }}>
              Com o NewLauncher
            </h3>
          </div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.92rem', color: '#e5e7eb' }}>
            {AFTER_ITEMS.map((item) => (
              <li key={item} style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <CheckCircle size={16} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 3 }} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </div>
  </section>
);

export const LandingStepsSection: React.FC = () => (
  <section id="como-funciona" className="nl-site-section" aria-labelledby="passos-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <span className="nl-site-kicker">Do cadastro à primeira TV ativa</span>
        <h2 id="passos-titulo" className="nl-site-h2">
          Como colocar sua marca no ar em 3 passos simples
        </h2>
      </div>

      <div className="nl-site-steps-grid">
        {STEPS.map((step) => (
          <article key={step.num} className="nl-site-surface">
            <div className="nl-site-step-num">{step.num}</div>
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.12rem', margin: '0 0 8px' }}>
              {step.title}
            </h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', margin: 0, lineHeight: 1.55 }}>
              {step.desc}
            </p>
          </article>
        ))}
      </div>
    </div>
  </section>
);

export const LandingFaqSection: React.FC = () => (
  <section id="duvidas" className="nl-site-section" aria-labelledby="faq-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <span className="nl-site-kicker">
          <Question size={14} weight="bold" aria-hidden="true" />
          Dúvidas frequentes
        </span>
        <h2 id="faq-titulo" className="nl-site-h2">
          Respostas diretas antes de começar seu teste grátis
        </h2>
      </div>

      <div className="nl-site-faq-grid">
        {FAQ_ITEMS.map((item) => (
          <article key={item.q} className="nl-site-faq-item">
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.05rem', margin: '0 0 8px', color: 'var(--nls-text)' }}>
              {item.q}
            </h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', margin: 0, lineHeight: 1.6 }}>
              {item.a}
            </p>
          </article>
        ))}
      </div>
    </div>
  </section>
);

export const LandingFooter: React.FC = () => {
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  useEffect(() => {
    if (!legalModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLegalModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [legalModal]);

  return (
    <>
      <footer className="nl-site-footer">
        <div className="nl-site-container nl-site-footer-inner">
          <div>
            <div style={{ fontFamily: 'var(--nls-font-display)', fontWeight: 700, fontSize: '1rem', color: 'var(--nls-text)' }}>
              NewLauncher
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--nls-text-subtle)', marginTop: 3 }}>
              Plataforma multi-tenant para TV Box, Smart VPN seletiva e gestão comercial.
            </div>
          </div>

          <div className="nl-site-footer-links">
            <a
              href={APK_V301_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-site-footer-link"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <DownloadSimple size={15} weight="bold" aria-hidden="true" />
              Baixar APK v3.0.1
            </a>
            <Link
              to="/login"
              className="nl-site-footer-link"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <SignIn size={15} weight="bold" aria-hidden="true" />
              Acessar Painel
            </Link>
            <button
              type="button"
              className="nl-site-footer-link"
              onClick={() => setLegalModal('terms')}
            >
              Termos de Uso
            </button>
            <button
              type="button"
              className="nl-site-footer-link"
              onClick={() => setLegalModal('privacy')}
            >
              Política de Privacidade
            </button>
          </div>
        </div>
      </footer>

      {legalModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nl-legal-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            background: 'rgba(9, 9, 11, 0.82)',
            backdropFilter: 'blur(8px)',
            display: 'grid',
            placeItems: 'center',
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLegalModal(null);
          }}
        >
          <div
            className="nl-site-surface"
            style={{ width: '100%', maxWidth: 560, maxHeight: '82dvh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 id="nl-legal-title" style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.25rem', margin: 0 }}>
                {legalModal === 'terms' ? 'Termos de Uso — NewLauncher' : 'Política de Privacidade (LGPD) — NewLauncher'}
              </h2>
              <button
                type="button"
                aria-label="Fechar janela"
                className="nl-site-btn nl-site-btn-secondary"
                style={{ minHeight: 36, padding: '0 10px' }}
                onClick={() => setLegalModal(null)}
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            {legalModal === 'terms' ? (
              <div style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: 0 }}>
                  O NewLauncher fornece infraestrutura de interface White Label para dispositivos Android TV, gerenciamento multi-tenant de revendedores, limpeza segura on-device e roteamento Smart VPN seletivo sob demanda.
                </p>
                <p style={{ margin: 0 }}>
                  Cada revendedor é integralmente responsável pelos aplicativos comerciais cadastrados em seu tenant, pelas cobranças PIX emitidas em sua própria conta bancária e pelo relacionamento com seus clientes finais.
                </p>
                <p style={{ margin: 0 }}>
                  Contas em Teste Grátis possuem duração de 2 horas e limite de até 5 clientes ativos, podendo ser convertidas para o Plano Fixo mensal (R$ 100/mês · até 100 clientes) mediante solicitação ao administrador.
                </p>
              </div>
            ) : (
              <div style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: 0 }}>
                  Em conformidade com a LGPD, cada revendedor opera em isolamento estrito de tenant (Row Level Security no PostgreSQL 16). Dados sensíveis opcionais de acesso dos clientes são protegidos em repouso com criptografia AES-256-GCM.
                </p>
                <p style={{ margin: 0 }}>
                  O aplicativo NewLauncher TV não intercepta tráfego de aplicativos protegidos (YouTube, Netflix, Prime Video, bancos, navegadores e sistema Android) e não armazena histórico de navegação pessoal dos usuários finais.
                </p>
                <p style={{ margin: 0 }}>
                  Os comandos remotos e políticas de rede utilizam assinatura HMAC-SHA256 isolada por dispositivo com proteção contra replay.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
};

export const LandingFaqFooter: React.FC = () => (
  <>
    <LandingComparisonSection />
    <LandingStepsSection />
    <LandingFaqSection />
    <LandingFooter />
  </>
);
