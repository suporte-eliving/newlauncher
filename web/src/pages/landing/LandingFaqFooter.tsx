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

const APK_RELEASE_URL =
  'https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk';

const BEFORE_ITEMS = [
  'Tela inicial bagunçada com anúncios chineses e cliente perdido no controle remoto.',
  'Horas digitando clientes um por um do caderno, WhatsApp ou planilha no computador.',
  'VPN global travando YouTube, Netflix e Globoplay — gerando reclamação todo dia.',
  'Cobrança manual conferindo foto de comprovante PIX um por um no celular.',
  'Custo variável por crédito ou aparelho que consome sua margem conforme você cresce.',
];

const AFTER_ITEMS = [
  'Launcher Cinema 4K & Obsidian Glass com sua marca, botão Assistir TV em pílula e QR legível a 3m.',
  'Cadastro por IA GPT-6 Luna: foto em lote (5–20 clientes) ou voz com revisão editável (7 dias grátis na ativação).',
  'Smart VPN seletiva em lista positiva: 37 apps protegidos ficam 100% na internet direta da casa.',
  'PIX automático taxa R$ 0,00 com 1ª configuração grátis e baixa +1 mês destravando a TV na hora.',
  'Entrada fixa de R$ 100 (até 100 clientes) com 1ª montagem grátis e expansão de +R$ 50 a cada +100 clientes.',
];

const STEPS = [
  {
    num: '01',
    title: 'Teste Grátis 2h sem cartão',
    desc: 'Entre agora no modo demonstração com até 5 clientes, prévia 16:9 Cinema 4K ao vivo e até 3 cadastros degustação na IA GPT-6 Luna (foto ou voz).',
  },
  {
    num: '02',
    title: 'Ative R$ 100 com 1ª Montagem Grátis',
    desc: 'Libere até 100 clientes com 1 imagem grátis, 1 upload/configuração de App/APK grátis, 1ª config de PIX na tela grátis e 7 dias grátis de IA GPT-6 Luna.',
  },
  {
    num: '03',
    title: 'Escale sob demanda sem surpresas',
    desc: 'Mensagens na TV, Trava Remota e Limpador On-Device sempre inclusos. Pague trocas futuras só ao publicar (R$ 20, 3 por R$ 50 ou 6 por R$ 90) e +R$ 50 por +100 clientes.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'O que está incluído na Entrada Fixa de R$ 100 para até 100 clientes?',
    a: 'Você recebe até 100 clientes ativos e a 1ª Montagem Completa Grátis: 1 imagem gratuita na TV (logo, banner, fundo ou carrossel), 1 configuração/upload gratuito de App/APK (app principal, APK direto ou atalhos da frente), 1ª configuração gratuita de PIX na tela com baixa automática e 7 dias grátis de Cadastro por IA GPT-6 Luna (foto em lote e voz). Mensagens na TV, Trava Remota e Limpador On-Device ficam incluídos na base sem custo extra.',
  },
  {
    q: 'Como funcionam as trocas futuras sob demanda de imagem, app ou PIX?',
    a: 'Você pode testar infinitas combinações gratuitamente na prévia 16:9 Cinema 4K ao vivo. Só consome crédito quando decidir publicar uma troca futura em produção: 1 alteração avulsa custa R$ 20, o pacote de 3 alterações custa R$ 50 (economize R$ 10) e o pacote de 6 alterações custa R$ 90 (economize R$ 30).',
  },
  {
    q: 'Como funciona o Cadastro por IA GPT-6 Luna (foto em lote e voz)?',
    a: 'Basta enviar a foto de um caderno, print de WhatsApp ou planilha (inclusive com 5 a 20 clientes em lote) ou ditar pelo microfone. A IA extrai os campos e abre uma revisão editável antes de salvar. No Teste Grátis 2h você tem 3 cadastros degustação; ao ativar a Entrada Fixa de R$ 100 ganha 7 dias grátis 100% liberados; depois, se quiser continuar usando, custa R$ 50/mês opcional via PIX.',
  },
  {
    q: 'Como funciona a expansão quando eu passar de 100 clientes?',
    a: 'Sem burocracia: adicione +R$ 50 a cada pacote extra de +100 clientes (200, 300, 400 ou mais) direto no painel via PIX, mantendo Mensagens na TV, Trava Remota, Limpador On-Device e baixa automática de PIX taxa zero.',
  },
  {
    q: 'Funciona em TV Box MXQ antiga (Android 5 ao 14)?',
    a: 'Sim. O NewLauncher TV Cinema 4K foi construído leve (multi-ABI arm64/armeabi-v7a) pensado para MXQ, TX3, HTV e caixinhas Android 5 a 14, com proteção anti-brick e contra RAM falsa de firmware.',
  },
  {
    q: 'A Smart VPN vai travar ou bloquear YouTube, Netflix e Prime Video?',
    a: 'Nunca. O núcleo WireGuard opera em lista positiva estrita: somente o pacote do seu aplicativo de TV autorizado entra na VPN quando a rota direta falha. 37 apps oficiais (YouTube, Netflix, Prime, Globoplay, Disney+, Play Store e sistema) nunca entram no túnel.',
  },
  {
    q: 'Preciso pagar taxa de gateway para ter baixa automática de PIX?',
    a: 'Não. O dinheiro cai direto na sua chave PIX no seu banco (Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago ou outro) com R$ 0,00 de taxa. O painel usa centavos identificadores (ex.: R$ 35,02) e lê o aviso automático via MacroDroid ou Atalhos do iPhone.',
  },
  {
    q: 'Preciso de computador para instalar na casa do cliente?',
    a: 'Não é obrigatório. Instale o APK direto na TV Box, abra Vincular TV e digite o código curto de 8 dígitos gerado no painel. Para bancada em lote, também disponibilizamos o NewLauncher Installer Windows via Wi-Fi.',
  },
];

export const LandingComparisonSection: React.FC = () => (
  <section id="comparativo" className="nl-site-section" aria-labelledby="comparativo-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <span className="nl-site-kicker">Operação na prática</span>
        <h2 id="comparativo-titulo" className="nl-site-h2">
          A diferença entre apagar incêndio no WhatsApp e operar com padrão Cinema 4K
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
              Com o NewLauncher v4.0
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
        <span className="nl-site-kicker">Do teste grátis à operação em escala</span>
        <h2 id="passos-titulo" className="nl-site-h2">
          Como colocar sua marca Cinema 4K no ar em 3 passos simples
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
              NewLauncher v4.0
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--nls-text-subtle)', marginTop: 3 }}>
              Launcher Cinema 4K para TV Box, Smart VPN seletiva, PIX automático grátis e IA GPT-6 Luna.
            </div>
          </div>

          <div className="nl-site-footer-links">
            <a
              href={APK_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-site-footer-link"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <DownloadSimple size={15} weight="bold" aria-hidden="true" />
              Baixar APK TV Box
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
                {legalModal === 'terms' ? 'Termos de Uso — NewLauncher v4.0' : 'Política de Privacidade (LGPD) — NewLauncher'}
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
                  O NewLauncher fornece infraestrutura de interface Cinema 4K White Label para dispositivos Android TV, gerenciamento multi-tenant de revendedores, limpeza segura on-device, Cadastro Inteligente por IA GPT-6 Luna e roteamento Smart VPN seletivo sob demanda.
                </p>
                <p style={{ margin: 0 }}>
                  Cada revendedor é integralmente responsável pelos aplicativos comerciais cadastrados em seu tenant, pelas cobranças PIX emitidas em sua própria conta bancária e pelo relacionamento com seus clientes finais.
                </p>
                <p style={{ margin: 0 }}>
                  Condições comerciais v4.0: Teste Grátis de 2 horas (até 5 clientes, prévia 16:9 ao vivo e até 3 cadastros degustação na IA); Entrada Fixa de R$ 100 (até 100 clientes) com 1ª Montagem Completa Grátis (1 imagem, 1 configuração/upload de App/APK, 1ª configuração PIX e 7 dias grátis de IA GPT-6 Luna); trocas futuras sob demanda (R$ 20 avulsa, R$ 50 pacote 3, R$ 90 pacote 6); IA mensal opcional R$ 50/mês via PIX após os 7 dias grátis; expansão +R$ 50 por +100 clientes. Mensagens na TV, Trava Remota e Limpador On-Device inclusos na base sem custo extra.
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
                  Os comandos remotos e políticas de rede utilizam assinatura HMAC-SHA256 isolada por dispositivo com proteção contra replay. Fotos e áudios enviados para a IA GPT-6 Luna são usados exclusivamente para extração dos campos revisados pelo próprio revendedor.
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
