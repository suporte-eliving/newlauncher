import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Tv,
} from 'lucide-react';
import type { PublicCustomerInstallInfo } from '../types/api';

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const CustomerInstallPage: React.FC<{ info: PublicCustomerInstallInfo }> = ({ info }) => {
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `Instalar TV — ${info.display_brand}`;
    return () => {
      document.title = prevTitle;
    };
  }, [info.display_brand]);

  const primary = info.theme?.primaryColor || '#0C5CAB';
  const accent = info.theme?.accentColor || '#10b981';
  const isSixDigits = /^\d{6}$/.test(info.code.trim());
  const shortUrl = `nossacidade.site/${info.code}`;
  const directDownloadHref = (info.direct_apk_url || '').trim() || info.download_apk_url;
  const shortDirectLabel = `nossacidade.site/b/${info.code}`;

  const handleCopyCode = async () => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(info.code);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      copied = copyTextFallback(info.code);
    }
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 2600);
  };

  return (
    <div
      data-testid="customer-install-page"
      style={{
        minHeight: '100vh',
        background: `radial-gradient(circle at 20% 0%, ${primary}38 0%, #09090b 48%, #050507 100%)`,
        color: '#fafafa',
        overflowX: 'hidden',
        paddingBottom: 48,
      }}
    >
      <style>{`
        .nl-ci-focusable:focus,
        .nl-ci-focusable:focus-visible {
          outline: 3px solid #6ee7b7 !important;
          outline-offset: 4px !important;
          transform: scale(1.015);
        }
        .nl-ci-download-btn {
          transition: transform 160ms ease, box-shadow 160ms ease, filter 160ms ease;
        }
        .nl-ci-download-btn:hover {
          filter: brightness(1.07);
          transform: translateY(-1px);
        }
        .nl-ci-download-btn:active {
          transform: scale(0.985);
        }
      `}</style>

      {/* Cabeçalho simples com marca do revendedor */}
      <header
        style={{
          borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
          background: 'rgba(9, 9, 11, 0.86)',
          backdropFilter: 'blur(12px)',
          position: 'sticky',
          top: 0,
          zIndex: 20,
        }}
      >
        <div
          style={{
            maxWidth: 780,
            marginInline: 'auto',
            padding: '14px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            {info.logo_url ? (
              <img
                src={info.logo_url}
                alt={`Logo ${info.display_brand}`}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 11,
                  objectFit: 'contain',
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.18)',
                  padding: 4,
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 11,
                  background: `linear-gradient(135deg, ${primary}, ${accent})`,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#ffffff',
                  flexShrink: 0,
                }}
              >
                <Tv size={20} aria-hidden="true" />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 17, lineHeight: 1.2, color: '#ffffff' }}>
                {info.display_brand}
              </div>
              <div
                className="nl-mono"
                style={{ fontSize: 13, color: '#a1a1aa', marginTop: 2 }}
              >
                {shortUrl}
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 999,
              background: 'rgba(16, 185, 129, 0.16)',
              border: '1px solid rgba(16, 185, 129, 0.42)',
              color: '#a7f3d0',
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            Instalação Oficial
          </div>
        </div>
      </header>

      <main
        style={{
          maxWidth: 780,
          marginInline: 'auto',
          padding: '28px 20px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 22,
        }}
      >
        {/* Saudação + Botão Gigante de Download */}
        <section
          style={{
            borderRadius: 20,
            padding: '26px 22px',
            background: 'rgba(20, 20, 24, 0.92)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.48)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <h1
            style={{
              margin: 0,
              fontSize: 'clamp(1.55rem, 4.4vw, 2.25rem)',
              lineHeight: 1.18,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#ffffff',
            }}
          >
            Olá, {info.customer_first_name}! Instale sua TV em 3 passos
          </h1>

          <p
            style={{
              margin: 0,
              fontSize: 15.5,
              lineHeight: 1.5,
              color: '#d4d4d8',
              maxWidth: 560,
            }}
          >
            Tudo pronto para funcionar na sua TV Box. Aperte no botão verde abaixo para baixar o
            NewLauncher e depois digite seu código.
          </p>

          <a
            href={directDownloadHref}
            download
            autoFocus
            data-testid="customer-download-apk-btn"
            className="nl-ci-focusable nl-ci-download-btn"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              width: '100%',
              maxWidth: 520,
              minHeight: 62,
              padding: '14px 24px',
              borderRadius: 14,
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              border: '2px solid #6ee7b7',
              color: '#ffffff',
              fontSize: 'clamp(1.05rem, 3vw, 1.25rem)',
              fontWeight: 800,
              letterSpacing: '0.02em',
              textDecoration: 'none',
              boxShadow: '0 14px 32px rgba(16, 185, 129, 0.36)',
            }}
          >
            <Download size={24} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>BAIXAR NEWLAUNCHER AGORA</span>
          </a>

          <div style={{ fontSize: 13, color: '#a1a1aa' }}>
            Versão oficial {info.apk_version_name} • Arquivo seguro (.APK) • No Downloader digite:{' '}
            <strong className="nl-mono" style={{ color: '#e4e4e7' }}>{shortDirectLabel}</strong>
          </div>
        </section>

        {/* Caixa Gigante do Código de Ativação */}
        <section
          style={{
            borderRadius: 20,
            padding: '24px 22px',
            background:
              'linear-gradient(135deg, rgba(12, 92, 171, 0.24) 0%, rgba(16, 185, 129, 0.16) 100%)',
            border: '1.5px solid rgba(110, 231, 183, 0.42)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: '#a7f3d0',
            }}
          >
            Seu Código de Ativação
          </div>

          <div
            data-testid="customer-install-code"
            className="nl-mono"
            style={{
              fontSize: 'clamp(2.25rem, 9vw, 3.6rem)',
              fontWeight: 800,
              lineHeight: 1.1,
              letterSpacing: '0.18em',
              color: '#ffffff',
              background: 'rgba(9, 9, 11, 0.84)',
              border: '2px solid rgba(255, 255, 255, 0.22)',
              borderRadius: 14,
              padding: '16px 28px',
              maxWidth: '100%',
              userSelect: 'all',
            }}
          >
            {info.code}
          </div>

          <button
            type="button"
            className="nl-btn nl-btn-secondary nl-ci-focusable"
            onClick={() => void handleCopyCode()}
            style={{
              minHeight: 48,
              padding: '0 22px',
              fontSize: 15,
              background: copiedCode ? 'rgba(16, 185, 129, 0.24)' : 'rgba(255, 255, 255, 0.1)',
              borderColor: copiedCode ? 'rgba(110, 231, 183, 0.65)' : 'rgba(255, 255, 255, 0.24)',
              color: '#ffffff',
            }}
          >
            {copiedCode ? (
              <>
                <Check size={18} aria-hidden="true" /> Código Copiado!
              </>
            ) : (
              <>
                <Copy size={18} aria-hidden="true" /> Copiar Código
              </>
            )}
          </button>

          <p
            style={{
              margin: 0,
              fontSize: 15,
              fontWeight: 500,
              color: '#e4e4e7',
              lineHeight: 1.45,
            }}
          >
            Quando abrir o NewLauncher na TV, digite este código.
          </p>
        </section>

        {/* Guia visual ilustrado */}
        <section
          style={{
            borderRadius: 20,
            padding: 14,
            background: 'rgba(20, 20, 24, 0.88)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
          }}
        >
          <img
            src="/guides/guide-step3-tvbox-install.jpg"
            alt="Passo a passo para instalar e usar na TV Box"
            style={{
              width: '100%',
              maxHeight: 360,
              objectFit: 'cover',
              borderRadius: 14,
              display: 'block',
            }}
          />
        </section>

        {/* 3 Passos Diretos */}
        <section
          aria-label="Como instalar em 3 passos"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 14,
          }}
        >
          <article
            style={{
              borderRadius: 16,
              padding: '18px 18px',
              background: 'rgba(24, 24, 27, 0.9)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Download size={18} color="#34d399" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#ffffff' }}>
                1. Baixe e instale
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5, color: '#d4d4d8' }}>
              Clique no botão verde acima e aperte Instalar na TV Box.
            </p>
          </article>

          <article
            style={{
              borderRadius: 16,
              padding: '18px 18px',
              background: 'rgba(24, 24, 27, 0.9)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Tv size={18} color="#60a5fa" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#ffffff' }}>
                2. Digite seu código {info.code}
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5, color: '#d4d4d8' }}>
              {isSixDigits
                ? 'Abra o NewLauncher e coloque os 6 números acima.'
                : 'Abra o NewLauncher e coloque o código acima.'}
            </p>
          </article>

          <article
            style={{
              borderRadius: 16,
              padding: '18px 18px',
              background: 'rgba(24, 24, 27, 0.9)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="#34d399" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#ffffff' }}>
                3. Clique em TV ou Limpar
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5, color: '#d4d4d8' }}>
              O botão <strong>TV</strong> baixa e abre seus canais sozinho
              {info.tv_app_name ? ` (${info.tv_app_name})` : ''}. O botão{' '}
              <strong>Limpar TV</strong> tira vírus e deixa a TV Box rápida.
            </p>
          </article>
        </section>

        {/* Botão de Ajuda WhatsApp */}
        {info.whatsapp_url ? (
          <section style={{ textAlign: 'center', marginTop: 4 }}>
            <a
              href={info.whatsapp_url}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-success nl-ci-focusable"
              style={{
                minHeight: 52,
                padding: '0 24px',
                fontSize: 15.5,
                textDecoration: 'none',
                borderRadius: 12,
                width: '100%',
                maxWidth: 460,
              }}
            >
              <MessageCircle size={19} aria-hidden="true" />
              Precisa de ajuda? Falar no WhatsApp
            </a>
          </section>
        ) : null}
      </main>

      <footer
        style={{
          maxWidth: 780,
          marginInline: 'auto',
          padding: '16px 20px 0',
          textAlign: 'center',
          fontSize: 13,
          color: '#71717a',
        }}
      >
        {info.display_brand} • <span className="nl-mono">{shortUrl}</span>
      </footer>
    </div>
  );
};

export default CustomerInstallPage;
