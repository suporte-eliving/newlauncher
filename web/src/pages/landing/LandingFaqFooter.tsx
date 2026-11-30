import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import {
  CheckCircle,
  DownloadSimple,
  Prohibit,
  Question,
  SignIn,
  X,
} from './icons';

const APK_RELEASE_URL = 'https://nossacidade.site/tv';

const BEFORE_ITEMS = [
  'Tela inicial bagunçada com anúncios e cliente idoso perdido no controle remoto.',
  'Horas digitando clientes um por um do caderno, WhatsApp ou planilha.',
  'VPN comum travando YouTube, Netflix e Globoplay e gerando reclamação todo dia.',
  'Cobrança manual conferindo foto de comprovante PIX um por um no celular.',
  'Precisar ir na casa do cliente para limpar a TV Box, trocar app ou digitar senha.',
];

const AFTER_ITEMS = [
  'Tela limpa com a sua marca que entra direto nos canais em 3 segundos ao ligar a TV.',
  'Cadastros por IA: fotografe o caderno ou fale no celular e revise 5 a 20 clientes prontos.',
  'Smart VPN Econômica: fica desligada com internet normal e deixa YouTube e Netflix sempre livres.',
  'PIX automático taxa R$ 0,00 direto no seu banco, renovando +1 mês e destravando a TV na hora.',
  'Controle Total à distância: limpe a TV, troque o app, envie login na tela e mande avisos em 1 clique.',
];

const STEPS = [
  {
    num: '01',
    title: 'Crie sua conta e suba seu App de TV',
    desc: 'Comece no Teste Grátis de 2 horas sem cartão, envie o arquivo do seu app de TV em 1 clique e veja a prévia 16:9 da sua marca ao vivo.',
  },
  {
    num: '02',
    title: 'Cadastre seus clientes em segundos com IA',
    desc: 'Coloque seu WhatsApp e sua chave PIX taxa zero, e traga seus clientes por foto do caderno, print do WhatsApp, voz ou cadastro manual.',
  },
  {
    num: '03',
    title: 'Mande o link curto e automatize tudo',
    desc: 'Envie nossacidade.site/CODIGO no WhatsApp do cliente. Ele instala sem PC (ou pelo Pendrive), a TV abre em 3 segundos e o PIX renova sozinho.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'O que está incluído no Plano Revendedor de R$ 100?',
    a: 'Até 100 clientes ativos sem taxa por aparelho, configuração inicial completa (sua marca na TV, seu app de TV e PIX automático taxa zero), primeira semana de Cadastros por IA liberada para trazer sua carteira, além de Controle Total à distância, Mensagens na TV, Trava Remota e Limpar TV inclusos.',
  },
  {
    q: 'Como funcionam os Cadastros por IA por foto e voz?',
    a: 'Basta tirar foto de um caderno, print do WhatsApp ou planilha (de 5 a 20 clientes de uma vez) ou ditar pelo microfone do celular. O sistema preenche tudo automaticamente para você revisar antes de salvar. Você já experimenta no teste grátis de 2 horas, ganha a primeira semana liberada ao ativar o plano e, se quiser continuar usando todos os meses depois, pode ativar o pacote opcional de R$ 50/mês sem fidelidade.',
  },
  {
    q: 'Em quais marcas de TV Box e Smart TV funciona? A Smart VPN trava YouTube ou Netflix?',
    a: 'Sim! É Multi-Marca Universal para Android 5 a 14: roda leve em Xiaomi Mi Box/Stick, Amazon Fire TV Stick, Chromecast com Google TV, Intelbras Izy Play, Aquário STV, Elsys Smarty, Onn 4K, Mecool, HTV, BTV, TX3/TX6/TX9, X96, H96, Tanix, T95, MXQ e Smart TVs Android (TCL, Philips, Philco, Sony e Hisense), com limpeza segura que protege o aparelho. A Smart VPN Econômica fica desligada quando a internet está normal e nunca passa por YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, Paramount+, Apple TV, Claro tv+, Vivo Play, SKY+, bancos ou Play Store. (Aparelhos sem Android, como Apple TV tvOS, Roku e TVs Samsung/LG sem TV Box, precisam de um Stick ou TV Box Android.)',
  },
  {
    q: 'O PIX cai direto na minha conta sem taxa?',
    a: 'Sim, taxa R$ 0,00. O cliente paga direto na sua chave PIX (Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago ou qualquer banco). O sistema identifica o pagamento pelos centavos e renova e destrava a TV automaticamente.',
  },
  {
    q: 'Cliente idoso ou leigo consegue instalar e usar sozinho?',
    a: 'Sim! Cada cliente recebe um link curto (nossacidade.site/CODIGO) com botão gigante para baixar e um código de 6 números — ou você instala via Pendrive. Com o Modo Fácil ativado, o cliente liga a TV e em 3 segundos já entra direto nos canais.',
  },
  {
    q: 'E se eu crescer acima de 100 clientes ou quiser mudar minha arte/app depois?',
    a: 'Tudo cresce com você sem trocar de plataforma: adicione +100 clientes sempre que precisar por +R$ 50. Na prévia 16:9 você testa mudanças de visual de graça quantas vezes quiser e, quando decidir publicar novas artes ou um novo app no futuro, há pacotes sob demanda super acessíveis (R$ 20 avulsa, 3 por R$ 50 ou 6 por R$ 90).',
  },
];

export const LandingComparisonSection: React.FC = () => (
  <section id="comparativo" className="nl-site-section" aria-labelledby="comparativo-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <span className="nl-site-kicker">Operação na prática</span>
        <h2 id="comparativo-titulo" className="nl-site-h2">
          A diferença entre apagar incêndio no WhatsApp e ter uma revenda profissional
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
              Com o NewLauncher v4.3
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
        <span className="nl-site-kicker">Do teste grátis à sua marca no ar</span>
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

export const LandingFaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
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

        <div className="nl-site-faq-accordion" data-testid="landing-faq-accordion">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = openIndex === index;
            const triggerId = `nl-faq-trigger-${index}`;
            const panelId = `nl-faq-panel-${index}`;

            return (
              <article
                key={item.q}
                className={`nl-site-faq-row${isOpen ? ' is-open' : ''}`}
              >
                <h3 className="nl-site-faq-heading">
                  <button
                    id={triggerId}
                    type="button"
                    className="nl-site-faq-trigger"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex((prev) => (prev === index ? null : index))}
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      size={20}
                      aria-hidden="true"
                      className="nl-site-faq-chevron"
                    />
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  className="nl-site-faq-panel"
                  hidden={!isOpen}
                >
                  <p style={{ margin: 0 }}>{item.a}</p>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
};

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
              NewLauncher v4.3
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--nls-text-subtle)', marginTop: 3 }}>
              Sua marca em TV Boxes, Sticks e Smart TVs Android, PIX automático sem taxa, Controle à Distância e Cadastros por IA.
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
              Baixar APK Android TV / TV Box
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
                {legalModal === 'terms' ? 'Termos de Uso — NewLauncher v4.3' : 'Política de Privacidade (LGPD) — NewLauncher'}
              </h2>
              <button
                type="button"
                aria-label="Fechar janela"
                className="nl-site-btn nl-site-btn-secondary"
                style={{ minHeight: 44, padding: '0 12px' }}
                onClick={() => setLegalModal(null)}
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            {legalModal === 'terms' ? (
              <div style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: 0 }}>
                  O NewLauncher fornece infraestrutura de interface personalizada com a marca do revendedor para dispositivos Android TV, painel isolado de gestão de contas, limpeza segura do aparelho, Cadastros por IA e roteamento Smart VPN seletivo sob demanda.
                </p>
                <p style={{ margin: 0 }}>
                  Cada revendedor é integralmente responsável pelos aplicativos comerciais cadastrados em sua conta, pelas cobranças PIX emitidas em sua própria conta bancária e pelo relacionamento com seus clientes finais.
                </p>
                <p style={{ margin: 0 }}>
                  Condições comerciais v4.3: Teste Grátis de 2 horas (até 5 clientes, prévia 16:9 ao vivo e degustação de Cadastros por IA); Plano Revendedor de R$ 100 (até 100 clientes ativos) com configuração inicial completa (visual da marca, App de TV e PIX automático taxa zero) e primeira semana liberada de Cadastros por IA; expansão de +100 clientes por +R$ 50; pacote opcional contínuo de Cadastros por IA por R$ 50/mês via PIX sem fidelidade; atualizações futuras de marca ou APK sob demanda (R$ 20 avulsa, 3 por R$ 50 ou 6 por R$ 90). Mensagens na TV, Trava Remota, Limpar TV Turbo, Controle à Distância e PIX taxa zero estão sempre inclusos.
                </p>
              </div>
            ) : (
              <div style={{ fontSize: '0.9rem', color: 'var(--nls-text-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: 0 }}>
                  Em conformidade com a LGPD, cada revendedor opera em ambiente de dados estritamente isolado por conta. Dados opcionais de acesso dos clientes são protegidos em repouso com criptografia forte e tráfego criptografado de ponta a ponta.
                </p>
                <p style={{ margin: 0 }}>
                  O aplicativo NewLauncher TV não intercepta tráfego de aplicativos protegidos (YouTube, Netflix, Prime Video, Globoplay, Disney+, bancos, navegadores e sistema Android) e não armazena histórico de navegação pessoal dos usuários finais.
                </p>
                <p style={{ margin: 0 }}>
                  Os comandos remotos e políticas de rede utilizam assinatura criptográfica isolada por dispositivo com proteção contra reenvio indevido. Fotos e áudios enviados para os Cadastros por IA são usados exclusivamente para extração dos campos cadastrais revisados pelo próprio revendedor.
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
