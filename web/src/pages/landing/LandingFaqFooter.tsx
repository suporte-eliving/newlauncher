import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import '../../styles/landing-conversion.css';
import {
  CaretDown,
  CheckCircle,
  DownloadSimple,
  Prohibit,
  ShieldCheck,
  SignIn,
  X,
} from './icons';

const APK_RELEASE_URL = 'https://nossacidade.site/tv';

const COMPARISON_PAIRS = [
  {
    before: 'Tela inicial bagunçada com anúncios e cliente perdido no controle remoto.',
    after: 'Tela limpa com a sua marca que entra direto nos canais em 3 segundos ao ligar a TV.',
  },
  {
    before: 'Horas digitando clientes um por um do caderno, WhatsApp ou planilha.',
    after: 'Cadastros por IA: fotografe o caderno ou fale no celular e revise 5 a 20 clientes prontos.',
  },
  {
    before: 'Bloqueios de operadora travando os canais no horário de pico e gerando reclamação todo dia.',
    after: 'VPN Própria integrada: deixa seu app livre de bloqueio de qualquer operadora.',
  },
  {
    before: 'Cobrança manual conferindo foto de comprovante PIX um por um no celular.',
    after: 'PIX automático taxa R$ 0,00 direto no seu banco, renovando +1 mês e destravando a TV na hora.',
  },
  {
    before: 'Deslocamento até a casa do cliente para limpar a TV Box, trocar app ou digitar senha.',
    after: 'Controle Total à distância: limpe a TV, troque o app, envie login na tela e mande avisos em 1 clique.',
  },
] as const;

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
] as const;

const FAQ_ITEMS = [
  {
    q: 'O que está incluído no Plano Revendedor de R$ 100 (pagamento único)?',
    a: 'Você paga R$ 100 uma única vez (pagamento único, sem mensalidade e sem taxa por aparelho) para gerenciar até 100 clientes ativos. Inclui configuração inicial completa (sua marca na TV, seu app de TV, VPN Própria e PIX automático taxa zero), primeira semana de Cadastros por IA liberada para trazer sua carteira, além de Controle Total à distância, Mensagens na TV, Trava Remota e Limpar TV inclusos.',
  },
  {
    q: 'Como funcionam os Cadastros por IA por foto e voz?',
    a: 'Basta tirar foto de um caderno, print do WhatsApp ou planilha (de 5 a 20 clientes de uma vez) ou ditar pelo microfone do celular. O sistema preenche tudo automaticamente para você revisar antes de salvar. Você já experimenta no teste grátis de 2 horas, ganha a primeira semana liberada ao ativar o plano e, se quiser continuar usando todos os meses depois, pode ativar o pacote opcional de R$ 50/mês sem fidelidade.',
  },
  {
    q: 'Em quais marcas de TV Box e Smart TV funciona? A VPN Própria libera qualquer operadora?',
    a: 'Sim. É Multi-Marca Universal para Android 5 a 14: roda leve em Xiaomi Mi Box/Stick, Amazon Fire TV Stick, Chromecast com Google TV, Intelbras Izy Play, Aquário STV, Elsys Smarty, Onn 4K, Mecool, HTV, BTV, TX3/TX6/TX9, X96, H96, Tanix, T95, MXQ e Smart TVs Android (TCL, Philips, Philco, Sony e Hisense), com limpeza segura que protege o aparelho. Nossa VPN Própria integrada deixa seu app livre de bloqueio de qualquer operadora no Brasil, mantendo seus canais estáveis mesmo nos horários de pico. (Aparelhos sem Android, como Apple TV tvOS, Roku e TVs Samsung/LG sem TV Box, precisam de um Stick ou TV Box Android.)',
  },
  {
    q: 'O PIX cai direto na minha conta sem taxa?',
    a: 'Sim, taxa R$ 0,00. O cliente paga direto na sua chave PIX (Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago ou qualquer banco). O sistema identifica o pagamento pelos centavos e renova e destrava a TV automaticamente.',
  },
  {
    q: 'Cliente idoso ou leigo consegue instalar e usar sozinho?',
    a: 'Sim. Cada cliente recebe um link curto (nossacidade.site/CODIGO) com botão gigante para baixar e um código de 6 números, ou você instala via Pendrive. Com o Modo Fácil ativado, o cliente liga a TV e em 3 segundos já entra direto nos canais.',
  },
  {
    q: 'E se eu crescer acima de 100 clientes ou quiser mudar minha arte/app depois?',
    a: 'Tudo cresce com você sem trocar de plataforma: adicione +100 clientes sempre que precisar por +R$ 50 em pagamento único (sem mensalidade). Na prévia 16:9 você testa mudanças de visual de graça quantas vezes quiser e, quando decidir publicar novas artes ou um novo app no futuro, há pacotes sob demanda acessíveis (R$ 20 avulsa, 3 por R$ 50 ou 6 por R$ 90).',
  },
] as const;

const FooterLogoMark: React.FC = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="2.5" y="4.5" width="19" height="13" rx="3" stroke="#10b981" strokeWidth="2" />
    <path d="M9.5 8.5L15 11L9.5 13.5V8.5Z" fill="#f3f6fb" />
    <path d="M8 20.5H16" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const LandingComparisonSection: React.FC = () => (
  <section id="comparativo" className="nl-site-section nl-site-section-alt" aria-labelledby="comparativo-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <h2 id="comparativo-titulo" className="nl-site-h2">
          A diferença entre apagar incêndio no WhatsApp e operar uma revenda profissional
        </h2>
        <p className="nl-site-sub">
          Compare a rotina manual que consome seu dia com a operação padronizada no painel do NewLauncher v5.1.0.
        </p>
      </div>

      <div className="nl-conv-matrix">
        <div className="nl-conv-matrix-head">
          <div className="nl-conv-matrix-colhead">
            <Prohibit size={19} weight="duotone" aria-hidden="true" className="nl-conv-matrix-icon-before" />
            <h3 className="nl-conv-matrix-coltitle nl-conv-matrix-coltitle-muted">Revenda comum</h3>
          </div>
          <div className="nl-conv-matrix-colhead nl-conv-matrix-colhead-after">
            <CheckCircle size={19} weight="duotone" aria-hidden="true" className="nl-conv-matrix-icon-after" />
            <h3 className="nl-conv-matrix-coltitle">Com o NewLauncher v5.1.0</h3>
          </div>
        </div>

        <ul className="nl-conv-matrix-rows">
          {COMPARISON_PAIRS.map((pair) => (
            <li key={pair.after} className="nl-conv-matrix-row">
              <div className="nl-conv-matrix-cell nl-conv-matrix-cell-before">
                <span className="nl-conv-matrix-mobile-label nl-conv-matrix-mobile-label-before">
                  Revenda comum
                </span>
                <div className="nl-conv-matrix-cell-body">
                  <Prohibit size={16} weight="bold" aria-hidden="true" className="nl-conv-matrix-icon-before" />
                  <span>{pair.before}</span>
                </div>
              </div>

              <div className="nl-conv-matrix-cell nl-conv-matrix-cell-after">
                <span className="nl-conv-matrix-mobile-label nl-conv-matrix-mobile-label-after">
                  Com o NewLauncher v5.1.0
                </span>
                <div className="nl-conv-matrix-cell-body">
                  <CheckCircle size={16} weight="bold" aria-hidden="true" className="nl-conv-matrix-icon-after" />
                  <span>{pair.after}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  </section>
);

export const LandingStepsSection: React.FC = () => (
  <section id="como-funciona" className="nl-site-section nl-site-section-alt" aria-labelledby="passos-titulo">
    <div className="nl-site-container">
      <div className="nl-site-section-head">
        <h2 id="passos-titulo" className="nl-site-h2">
          Como colocar sua marca no ar em 3 passos simples
        </h2>
        <p className="nl-site-sub">
          Do teste grátis sem cartão até os primeiros clientes assistindo na TV em poucos minutos.
        </p>
      </div>

      <ol className="nl-conv-steps">
        {STEPS.map((step) => (
          <li key={step.num} className="nl-conv-step">
            <div className="nl-conv-step-rail" aria-hidden="true">
              <span className="nl-conv-step-num">{step.num}</span>
              <span className="nl-conv-step-line" />
            </div>
            <h3 className="nl-conv-step-title">{step.title}</h3>
            <p className="nl-conv-step-desc">{step.desc}</p>
          </li>
        ))}
      </ol>
    </div>
  </section>
);

export const LandingFaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="duvidas" className="nl-site-section nl-site-section-alt" aria-labelledby="faq-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <h2 id="faq-titulo" className="nl-site-h2">
            Respostas diretas antes de começar seu teste grátis
          </h2>
          <p className="nl-site-sub">
            Transparência técnica sobre aparelhos compatíveis, VPN Própria, PIX taxa zero e pagamento único.
          </p>
        </div>

        <div className="nl-conv-faq" data-testid="landing-faq-accordion">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = openIndex === index;
            const triggerId = `nl-faq-trigger-${index}`;
            const panelId = `nl-faq-panel-${index}`;

            return (
              <article
                key={item.q}
                className={`nl-conv-faq-row${isOpen ? ' is-open' : ''}`}
              >
                <h3 className="nl-conv-faq-heading">
                  <button
                    id={triggerId}
                    type="button"
                    className="nl-conv-faq-trigger"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex((prev) => (prev === index ? null : index))}
                  >
                    <span>{item.q}</span>
                    <CaretDown
                      size={18}
                      weight="bold"
                      aria-hidden="true"
                      className="nl-conv-faq-chevron"
                    />
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  className="nl-conv-faq-panel"
                  hidden={!isOpen}
                >
                  <p>{item.a}</p>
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
      <footer className="nl-conv-footer">
        <div className="nl-site-container nl-conv-footer-inner">
          <div className="nl-conv-footer-brand">
            <span className="nl-conv-footer-mark">
              <FooterLogoMark />
            </span>
            <div>
              <div className="nl-conv-footer-name">NewLauncher v5.1.0</div>
              <p className="nl-conv-footer-tagline">
                Sua marca em TV Boxes, Sticks e Smart TVs Android, PIX automático sem taxa, Controle à Distância e Cadastros por IA.
              </p>
            </div>
          </div>

          <div className="nl-conv-footer-links">
            <Link to="/firevpn" className="nl-conv-footer-link" data-testid="landing-footer-firevpn">
              <ShieldCheck size={15} weight="bold" aria-hidden="true" />
              Fire VPN (Amazon Fire Stick)
            </Link>
            <Link to="/pix" className="nl-conv-footer-link" data-testid="landing-footer-pix">
              <DownloadSimple size={15} weight="bold" aria-hidden="true" />
              App NewLauncher PIX
            </Link>
            <a
              href={APK_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-conv-footer-link"
            >
              <DownloadSimple size={15} weight="bold" aria-hidden="true" />
              Baixar APK Android TV / TV Box
            </a>
            <Link to="/login" className="nl-conv-footer-link">
              <SignIn size={15} weight="bold" aria-hidden="true" />
              Acessar Painel
            </Link>
            <button
              type="button"
              className="nl-conv-footer-link"
              onClick={() => setLegalModal('terms')}
            >
              Termos de Uso
            </button>
            <button
              type="button"
              className="nl-conv-footer-link"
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
          className="nl-conv-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLegalModal(null);
          }}
        >
          <div className="nl-conv-modal-dialog">
            <div className="nl-conv-modal-head">
              <h2 id="nl-legal-title" className="nl-conv-modal-title">
                {legalModal === 'terms'
                  ? 'Termos de Uso: NewLauncher v5.1.0'
                  : 'Política de Privacidade (LGPD): NewLauncher'}
              </h2>
              <button
                type="button"
                aria-label="Fechar janela"
                autoFocus
                className="nl-conv-modal-close"
                onClick={() => setLegalModal(null)}
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            {legalModal === 'terms' ? (
              <div className="nl-conv-modal-body">
                <p>
                  O NewLauncher fornece infraestrutura de interface personalizada com a marca do revendedor para dispositivos Android TV, painel isolado de gestão de contas, otimização segura do aparelho, Cadastros por IA e VPN Própria para manter seu aplicativo livre de bloqueios de operadoras.
                </p>
                <p>
                  Cada revendedor é integralmente responsável pelos aplicativos comerciais cadastrados em sua conta, pelas cobranças PIX emitidas em sua própria conta bancária e pelo relacionamento com seus clientes finais.
                </p>
                <p>
                  Condições comerciais v5.1.0: Teste Grátis de 2 horas (até 5 clientes, prévia 16:9 ao vivo e degustação de Cadastros por IA); Plano Revendedor de R$ 100 em pagamento único (uma única vez, sem mensalidade, até 100 clientes ativos) com configuração inicial completa (visual da marca, App de TV, VPN Própria e PIX automático taxa zero) e primeira semana liberada de Cadastros por IA; expansão de +100 clientes por +R$ 50 em pagamento único (sem mensalidade); pacote opcional contínuo de Cadastros por IA por R$ 50/mês via PIX sem fidelidade; atualizações futuras de marca ou APK sob demanda (R$ 20 avulsa, 3 por R$ 50 ou 6 por R$ 90). Mensagens na TV, Trava Remota, Limpar TV Turbo, Controle à Distância e PIX taxa zero estão sempre inclusos.
                </p>
              </div>
            ) : (
              <div className="nl-conv-modal-body">
                <p>
                  Em conformidade com a LGPD, cada revendedor opera em ambiente de dados estritamente isolado por conta. Dados opcionais de acesso dos clientes são protegidos em repouso com criptografia forte e tráfego criptografado de ponta a ponta.
                </p>
                <p>
                  O aplicativo NewLauncher TV opera com proteção de privacidade e não armazena histórico de navegação pessoal dos usuários finais.
                </p>
                <p>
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
