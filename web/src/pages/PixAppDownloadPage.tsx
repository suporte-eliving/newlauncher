import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  Download,
  Lock,
  LogIn,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';

const DOWNLOAD_APK_HREF = '/api/v1/public/pix-app/download';
const SHORT_PAGE_URL = 'https://nossacidade.site/pix';

const COMPATIBLE_BANKS: readonly string[] = [
  'Inter',
  'Neon',
  'Nubank',
  'PagBank / PagSeguro',
  'Mercado Pago',
  'PicPay',
  'Itaú',
  'Bradesco',
  'Santander',
  'Caixa',
  'Banco do Brasil (BB)',
  'C6 Bank',
  'Cora',
  'InfinitePay',
  'Stone',
  'BTG Pactual',
  'Banco Pan',
  'Sicredi',
  'Sicoob',
  'Will Bank',
  'Efí / Gerencianet',
  'Asaas',
  'Banco Original',
  'Agibank',
  'Banrisul',
  'XP',
  'Rico',
  'RecargaPay',
  '99Pay',
  'Ame Digital',
  'SumUp Bank',
  'Banco BMG',
  'Banco Safra',
  'Banco BV',
  'Digio',
  'BRB',
  'Banestes',
  'Modo Universal (+20 bancos)',
];

const INSTALL_STEPS = [
  {
    number: '1',
    title: 'Baixe e instale o app no celular Android',
    description:
      'Toque no botão acima para baixar o arquivo NewLauncher PIX v1.0.1 (.APK). Se o Android pedir permissão para instalar do navegador, toque em Permitir e depois em Instalar.',
    icon: Download,
  },
  {
    number: '2',
    title: 'Entre com sua conta ou escaneie o QR Code',
    description:
      'Use seu mesmo e-mail e senha do painel (Master ou Revendedor) ou aponte a câmera para o QR Code de pareamento exibido na tela de PIX do painel.',
    icon: QrCode,
  },
  {
    number: '3',
    title: 'Toque em "Ativar Baixa Automática"',
    description:
      'Ative a leitura de notificações em 1 toque. Pronto: cada PIX recebido no seu banco renova a assinatura e destrava a TV do cliente automaticamente.',
    icon: Zap,
  },
] as const;

const TRUST_HIGHLIGHTS = [
  {
    title: 'Taxa R$ 0,00 para sempre',
    description:
      'O PIX cai direto na sua conta bancária sem intermediários, sem porcentagem por venda e sem gateway pago.',
    icon: CheckCircle2,
  },
  {
    title: 'Funciona em segundo plano',
    description:
      'Serviço leve com fila de retentativa automática caso a internet do celular oscile no momento do pagamento.',
    icon: RefreshCw,
  },
  {
    title: 'Zero falso positivo',
    description:
      'Lê apenas notificações de PIX recebido com valor confirmado. Ignora PIX enviado, compras, faturas e promoções.',
    icon: ShieldCheck,
  },
  {
    title: 'Conexão direta e privada',
    description:
      'Os avisos vão direto do seu celular para o seu painel via token criptografado, sem expor dados bancários.',
    icon: Lock,
  },
] as const;

export const PixAppDownloadPage: React.FC = () => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'NewLauncher PIX — Baixa Automática de PIX em 1 Botão';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div
      data-testid="pix-app-download-page"
      style={{
        minHeight: '100dvh',
        backgroundColor: '#06070B',
        backgroundImage:
          'radial-gradient(circle at 18% 0%, rgba(16, 185, 129, 0.14) 0%, transparent 42%), radial-gradient(circle at 86% 6%, rgba(12, 92, 171, 0.22) 0%, transparent 40%)',
        color: '#F4F4F6',
        overflowX: 'clip',
        fontFamily: 'var(--nl-font-sans)',
      }}
    >
      {/* Header fixo minimalista */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          backgroundColor: 'rgba(6, 7, 11, 0.88)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        }}
      >
        <div className="nl-pix-header-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              aria-hidden="true"
              className="nl-pix-brand-icon"
              style={{
                width: 40,
                height: 40,
                borderRadius: 11,
                background: 'linear-gradient(135deg, #10B981, #0C5CAB)',
                display: 'grid',
                placeItems: 'center',
                color: '#FFFFFF',
                flexShrink: 0,
                boxShadow: '0 6px 18px rgba(16, 185, 129, 0.28)',
              }}
            >
              <Smartphone size={20} aria-hidden="true" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 15.5,
                    letterSpacing: '-0.015em',
                    color: '#FFFFFF',
                    lineHeight: 1.2,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nl-pix-brand-prefix">NewLauncher </span>PIX
                </div>
                <span
                  className="nl-pix-version-pill"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '3px 9px',
                    borderRadius: 999,
                    fontSize: '0.8125rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                    backgroundColor: 'rgba(16, 185, 129, 0.14)',
                    border: '1px solid rgba(16, 185, 129, 0.36)',
                    color: '#6EE7B7',
                    whiteSpace: 'nowrap',
                  }}
                >
                  v1.0.1<span className="nl-pix-version-suffix"> · ANDROID</span>
                </span>
              </div>
              <div className="nl-pix-brand-sub" style={{ fontSize: '0.8125rem', color: '#9CA3AF' }}>
                nossacidade.site/pix
              </div>
            </div>
          </div>

          <nav
            aria-label="Atalhos da página NewLauncher PIX"
            style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}
          >
            <Link
              to="/"
              className="nl-btn nl-btn-secondary nl-pix-nav-btn"
              style={{ minHeight: 44, textDecoration: 'none' }}
            >
              Site<span className="nl-pix-nav-extra"> Oficial</span>
            </Link>
            <Link
              to="/login"
              className="nl-btn nl-btn-secondary nl-pix-nav-btn"
              style={{ minHeight: 44, textDecoration: 'none' }}
            >
              <LogIn size={15} aria-hidden="true" />
              <span>
                <span className="nl-pix-nav-extra">Acessar </span>Painel
              </span>
            </Link>
          </nav>
        </div>
      </header>

      <main
        style={{
          maxWidth: 1040,
          marginInline: 'auto',
          padding: '28px 18px 64px',
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
        }}
      >
        {/* Hero principal mobile-first */}
        <section
          aria-labelledby="pix-app-hero-title"
          style={{
            backgroundColor: '#0D1017',
            border: '1px solid rgba(16, 185, 129, 0.34)',
            borderRadius: 18,
            padding: 'clamp(22px, 4vw, 38px)',
            boxShadow: '0 20px 52px rgba(0, 0, 0, 0.55)',
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: 999,
                backgroundColor: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
                color: '#6EE7B7',
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '0.04em',
              }}
            >
              <BellRing size={13} aria-hidden="true" />
              APP OFICIAL · TAXA R$ 0,00 · 44+ BANCOS
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '6px 12px',
                borderRadius: 999,
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                color: '#D1D5DB',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              Master & Revendedores
            </span>
          </div>

          <div style={{ maxWidth: 720 }}>
            <h1
              id="pix-app-hero-title"
              style={{
                margin: 0,
                fontSize: 'clamp(1.85rem, 5vw, 2.85rem)',
                lineHeight: 1.1,
                letterSpacing: '-0.025em',
                color: '#FFFFFF',
                fontWeight: 800,
              }}
            >
              NewLauncher PIX
            </h1>
            <p
              style={{
                margin: '12px 0 0',
                fontSize: 'clamp(1.05rem, 2.6vw, 1.3rem)',
                lineHeight: 1.45,
                color: '#E5E7EB',
                fontWeight: 500,
              }}
            >
              Baixa automática de PIX em 1 botão. Taxa R$ 0,00.
            </p>
            <p
              style={{
                margin: '10px 0 0',
                fontSize: 14.5,
                lineHeight: 1.6,
                color: '#9CA3AF',
              }}
            >
              Instale no celular onde você recebe as notificações do seu banco. Quando cair um PIX,
              o app confirma o pagamento no painel em segundos e libera a TV do cliente sozinho —
              sem MacroDroid, sem scripts e sem pagar taxa por transação.
            </p>
          </div>

          {/* CTA gigante mobile-first */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              alignItems: 'flex-start',
            }}
          >
            <a
              href={DOWNLOAD_APK_HREF}
              data-testid="pix-app-download-cta"
              className="nl-btn"
              style={{
                minHeight: 56,
                width: '100%',
                maxWidth: 460,
                padding: '14px 22px',
                borderRadius: 12,
                background: 'linear-gradient(135deg, #10B981, #059669)',
                borderColor: 'rgba(110, 231, 183, 0.5)',
                color: '#04120C',
                fontSize: 16,
                fontWeight: 800,
                letterSpacing: '-0.01em',
                boxShadow: '0 10px 28px rgba(16, 185, 129, 0.3)',
                whiteSpace: 'normal',
                textAlign: 'center',
                textDecoration: 'none',
              }}
            >
              <Download size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>Baixar NewLauncher PIX v1.0.1 (.APK)</span>
            </a>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '8px 18px',
                fontSize: 12.5,
                color: '#9CA3AF',
              }}
            >
              <span>Android 6.0 ou superior</span>
              <span>Link direto: {SHORT_PAGE_URL}</span>
              <span>Pacote oficial: com.newlauncher.pix</span>
            </div>
          </div>
        </section>

        {/* 3 Passos de Instalação no Android */}
        <section
          aria-labelledby="pix-app-steps-heading"
          style={{
            backgroundColor: '#0D1017',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            borderRadius: 18,
            padding: 'clamp(20px, 3.5vw, 28px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          <div>
            <h2
              id="pix-app-steps-heading"
              style={{
                margin: 0,
                fontSize: 'clamp(1.15rem, 2.5vw, 1.4rem)',
                fontWeight: 700,
                color: '#FFFFFF',
                letterSpacing: '-0.015em',
              }}
            >
              Como instalar e ativar no Android em 3 passos
            </h2>
            <p style={{ margin: '6px 0 0', fontSize: 14, color: '#9CA3AF' }}>
              Leva menos de 1 minuto — feito para funcionar direto sem configurações complicadas.
            </p>
          </div>

          <ol
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
              gap: 14,
            }}
          >
            {INSTALL_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <li
                  key={step.number}
                  style={{
                    backgroundColor: '#06070B',
                    border: '1px solid rgba(255, 255, 255, 0.09)',
                    borderRadius: 14,
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-grid',
                        placeItems: 'center',
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        backgroundColor: 'rgba(16, 185, 129, 0.16)',
                        border: '1px solid rgba(16, 185, 129, 0.36)',
                        color: '#6EE7B7',
                        fontWeight: 800,
                        fontSize: 13.5,
                      }}
                    >
                      {step.number}
                    </span>
                    <Icon size={18} aria-hidden="true" style={{ color: '#9CA3AF' }} />
                  </div>
                  <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: '#F9FAFB' }}>
                    {step.title}
                  </h3>
                  <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: '#A1A1AA' }}>
                    {step.description}
                  </p>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Bancos Compatíveis */}
        <section
          aria-labelledby="pix-app-banks-heading"
          data-testid="pix-app-banks-list"
          style={{
            backgroundColor: '#0D1017',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            borderRadius: 18,
            padding: 'clamp(20px, 3.5vw, 28px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2
                id="pix-app-banks-heading"
                style={{
                  margin: 0,
                  fontSize: 'clamp(1.15rem, 2.5vw, 1.4rem)',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  letterSpacing: '-0.015em',
                }}
              >
                Bancos e carteiras compatíveis (44+ bancos + Modo Universal)
              </h2>
              <p style={{ margin: '6px 0 0', fontSize: 14, color: '#9CA3AF' }}>
                Funciona com contas PF, PJ, carteiras digitais e alertas PIX por e-mail. Se o seu
                banco não aparecer na lista, o Modo Universal reconhece automaticamente.
              </p>
            </div>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '5px 11px',
                borderRadius: 999,
                backgroundColor: 'rgba(12, 92, 171, 0.22)',
                border: '1px solid rgba(59, 130, 246, 0.36)',
                color: '#93C5FD',
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              Detecção Automática
            </span>
          </div>

          <ul
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            {COMPATIBLE_BANKS.map((bank) => {
              const isUniversal = bank.includes('Modo Universal');
              return (
                <li
                  key={bank}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 999,
                    fontSize: 13,
                    fontWeight: isUniversal ? 700 : 500,
                    backgroundColor: isUniversal
                      ? 'rgba(16, 185, 129, 0.14)'
                      : 'rgba(255, 255, 255, 0.04)',
                    border: isUniversal
                      ? '1px solid rgba(16, 185, 129, 0.38)'
                      : '1px solid rgba(255, 255, 255, 0.11)',
                    color: isUniversal ? '#6EE7B7' : '#E4E4E7',
                  }}
                >
                  {bank}
                </li>
              );
            })}
          </ul>
        </section>

        {/* Garantias técnicas */}
        <section
          aria-label="Diferenciais técnicos do NewLauncher PIX"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
            gap: 14,
          }}
        >
          {TRUST_HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                style={{
                  backgroundColor: '#0D1017',
                  border: '1px solid rgba(255, 255, 255, 0.09)',
                  borderRadius: 14,
                  padding: 18,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <Icon size={18} aria-hidden="true" style={{ color: '#34D399' }} />
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#F9FAFB' }}>
                  {item.title}
                </h3>
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: '#A1A1AA' }}>
                  {item.description}
                </p>
              </article>
            );
          })}
        </section>

        {/* CTA final */}
        <section
          style={{
            backgroundColor: '#0D1017',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: 16,
            padding: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong style={{ fontSize: 15.5, color: '#FFFFFF', display: 'block' }}>
              Pronto para ativar a baixa automática de PIX?
            </strong>
            <span style={{ fontSize: 13.5, color: '#9CA3AF' }}>
              Baixe agora o APK oficial e pareie com o QR Code no painel.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <a
              href={DOWNLOAD_APK_HREF}
              className="nl-btn nl-btn-primary"
              style={{
                minHeight: 44,
                backgroundColor: '#10B981',
                borderColor: 'rgba(110, 231, 183, 0.45)',
                color: '#04120C',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              <Download size={16} aria-hidden="true" /> Baixar APK v1.0.1
            </a>
            <Link
              to="/login"
              className="nl-btn nl-btn-secondary"
              style={{ minHeight: 44, textDecoration: 'none' }}
            >
              Abrir Painel <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      <footer
        style={{
          borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          padding: '20px 18px 28px',
          textAlign: 'center',
          fontSize: '0.875rem',
          color: '#9CA3AF',
        }}
      >
        <div
          style={{
            maxWidth: 1040,
            marginInline: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px 16px',
            flexWrap: 'wrap',
          }}
        >
          <span>
            NewLauncher PIX v1.0.1 · Download oficial em{' '}
            <code className="nl-mono" style={{ color: '#D1D5DB' }}>
              nossacidade.site/pix
            </code>
          </span>
          <Link
            to="/"
            style={{
              color: '#D1D5DB',
              minHeight: 44,
              display: 'inline-flex',
              alignItems: 'center',
              textDecoration: 'none',
            }}
          >
            Página Inicial
          </Link>
          <Link
            to="/firevpn"
            style={{
              color: '#D1D5DB',
              minHeight: 44,
              display: 'inline-flex',
              alignItems: 'center',
              textDecoration: 'none',
            }}
          >
            Fire VPN (Amazon Fire Stick)
          </Link>
        </div>
      </footer>
    </div>
  );
};

export default PixAppDownloadPage;
