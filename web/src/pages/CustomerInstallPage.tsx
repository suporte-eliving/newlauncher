import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  HardDriveDownload,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Tv,
} from 'lucide-react';
import type { PublicCustomerInstallInfo } from '../types/api';
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../security/protectedApps';

const PLACEHOLDER_PHONE_DIGITS = new Set([
  '5511999990000',
  '11999990000',
  '999990000',
]);

function isPlaceholderPhoneDigits(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10) return true;
  if (PLACEHOLDER_PHONE_DIGITS.has(digits)) return true;
  if (/^(\d)\1+$/.test(digits)) return true;
  return false;
}

function resolveRealWhatsappUrl(
  whatsappUrl?: string | null,
  supportWhatsapp?: string | null,
): string | null {
  const rawUrl = (whatsappUrl || '').trim();
  if (!rawUrl) return null;
  if (supportWhatsapp && isPlaceholderPhoneDigits(supportWhatsapp)) return null;

  const baseUrl = rawUrl.split('?')[0] || rawUrl;
  const phoneParamMatch = rawUrl.match(/[?&]phone=([^&]+)/i);
  const candidate = phoneParamMatch ? decodeURIComponent(phoneParamMatch[1]) : baseUrl;
  if (isPlaceholderPhoneDigits(candidate)) return null;

  return rawUrl;
}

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
  const trimmedCode = info.code.trim();
  const isSixDigits = /^\d{6}$/.test(trimmedCode);
  const shortUrl = `nossacidade.site/${trimmedCode}`;
  const fallbackShortHref = trimmedCode ? `/b/${encodeURIComponent(trimmedCode)}` : '/tv';
  const directDownloadHref =
    (info.download_apk_url || '').trim() ||
    (info.direct_apk_url || '').trim() ||
    fallbackShortHref;
  const shortDirectLabel = `nossacidade.site/b/${trimmedCode}`;
  const realWhatsappUrl = resolveRealWhatsappUrl(info.whatsapp_url, info.support_whatsapp);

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
        overflowX: 'clip',
        paddingBottom: 56,
      }}
    >
      <style>{`
        .nl-ci-focusable:focus,
        .nl-ci-focusable:focus-visible {
          outline: 3px solid #6ee7b7 !important;
          outline-offset: 4px !important;
        }
        .nl-ci-download-btn {
          transition:
            transform 180ms cubic-bezier(0.23, 1, 0.32, 1),
            box-shadow 180ms cubic-bezier(0.23, 1, 0.32, 1),
            background-color 180ms cubic-bezier(0.23, 1, 0.32, 1),
            border-color 180ms cubic-bezier(0.23, 1, 0.32, 1);
        }
        .nl-ci-download-btn:active {
          transform: scale(0.97);
        }
        @media (hover: hover) and (pointer: fine) {
          .nl-ci-download-btn:hover {
            box-shadow: 0 18px 36px rgba(16, 185, 129, 0.45);
            transform: translateY(-1px);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .nl-ci-download-btn,
          .nl-ci-focusable {
            transition-duration: 0.01ms !important;
          }
        }
      `}</style>

      {/* Cabeçalho simples com marca do revendedor */}
      <header
        style={{
          borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
          background: 'rgba(9, 9, 11, 0.88)',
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
                  width: 44,
                  height: 44,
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
                  width: 44,
                  height: 44,
                  borderRadius: 11,
                  background: `linear-gradient(135deg, ${primary}, ${accent})`,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#ffffff',
                  flexShrink: 0,
                }}
              >
                <Tv size={22} aria-hidden="true" />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 18, lineHeight: 1.2, color: '#ffffff' }}>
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
          padding: '24px 18px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 22,
        }}
      >
        {/* Saudação gigante com marca + Botão Gigante de Download */}
        <section
          style={{
            borderRadius: 20,
            padding: '26px 20px',
            background: 'rgba(20, 20, 24, 0.94)',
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
              fontSize: 'clamp(1.6rem, 4.6vw, 2.35rem)',
              lineHeight: 1.18,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#ffffff',
            }}
          >
            <span
              style={{
                display: 'block',
                fontSize: 'clamp(1.1rem, 3.2vw, 1.38rem)',
                fontWeight: 800,
                color: '#6ee7b7',
                marginBottom: 6,
                letterSpacing: '0.01em',
              }}
            >
              {info.display_brand}
            </span>
            Olá, {info.customer_first_name}! Instale sua TV em 3 passos
          </h1>

          <p
            style={{
              margin: 0,
              fontSize: 16,
              lineHeight: 1.5,
              color: '#e4e4e7',
              maxWidth: 560,
            }}
          >
            Tudo pronto para funcionar na sua TV Box, Fire TV, Mi Box, Google TV ou Smart TV Android.
            Aperte no botão verde grande abaixo para baixar o aplicativo e depois digite seu código na tela.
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
              maxWidth: 540,
              minHeight: 66,
              padding: '16px 24px',
              borderRadius: 16,
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              border: '2px solid #6ee7b7',
              color: '#ffffff',
              fontSize: 'clamp(1.08rem, 3.2vw, 1.3rem)',
              fontWeight: 800,
              letterSpacing: '0.02em',
              textDecoration: 'none',
              boxShadow: '0 14px 32px rgba(16, 185, 129, 0.36)',
            }}
          >
            <Download size={26} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>BAIXAR APP DA TV AGORA</span>
          </a>

          <div style={{ fontSize: 13.5, color: '#a1a1aa', lineHeight: 1.5 }}>
            Versão oficial {info.apk_version_name} • Arquivo seguro (.APK) • No Downloader digite:{' '}
            <strong className="nl-mono" style={{ color: '#e4e4e7' }}>{shortDirectLabel}</strong>
          </div>

          <div
            data-testid="customer-protected-apps-note"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '7px 12px',
              borderRadius: 10,
              background: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.28)',
              color: '#a7f3d0',
              fontSize: 13,
              lineHeight: 1.4,
            }}
          >
            <ShieldCheck size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>
              {NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} apps oficiais (YouTube, Netflix, Prime Video, Globoplay e bancos) protegidos fora da VPN.
            </span>
          </div>
        </section>

        {/* Caixa Gigante do Código de Ativação */}
        <section
          style={{
            borderRadius: 20,
            padding: '24px 20px',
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
              fontSize: 14,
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
              fontSize: 'clamp(2.4rem, 9.5vw, 3.85rem)',
              fontWeight: 800,
              lineHeight: 1.1,
              letterSpacing: '0.22em',
              fontVariantNumeric: 'tabular-nums',
              color: '#ffffff',
              background: 'rgba(9, 9, 11, 0.86)',
              border: '2px solid rgba(255, 255, 255, 0.24)',
              borderRadius: 16,
              padding: '18px 22px 18px calc(22px + 0.22em)',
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
              minHeight: 52,
              padding: '0 26px',
              fontSize: 16,
              background: copiedCode ? 'rgba(16, 185, 129, 0.24)' : 'rgba(255, 255, 255, 0.1)',
              borderColor: copiedCode ? 'rgba(110, 231, 183, 0.65)' : 'rgba(255, 255, 255, 0.26)',
              color: '#ffffff',
            }}
          >
            {copiedCode ? (
              <>
                <Check size={19} aria-hidden="true" /> Código Copiado!
              </>
            ) : (
              <>
                <Copy size={19} aria-hidden="true" /> Copiar Código
              </>
            )}
          </button>

          <p
            style={{
              margin: 0,
              fontSize: 15.5,
              fontWeight: 500,
              color: '#e4e4e7',
              lineHeight: 1.45,
            }}
          >
            Quando abrir o aplicativo na sua TV, digite este código grande acima.
          </p>
        </section>

        {/* Guia visual ilustrado principal */}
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
            alt="Passo a passo para instalar e usar na TV Box ou Android TV"
            style={{
              width: '100%',
              maxHeight: 360,
              objectFit: 'cover',
              borderRadius: 14,
              display: 'block',
            }}
          />
        </section>

        {/* 3 Passos Visuais Curtíssimos */}
        <section
          aria-label="Como instalar em 3 passos"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
            gap: 14,
          }}
        >
          <article
            style={{
              borderRadius: 16,
              padding: 16,
              background: 'rgba(24, 24, 27, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <img
              src="/guides/guide-step1-app.jpg"
              alt="Passo 1: Baixar e instalar o app da TV"
              style={{
                width: '100%',
                height: 112,
                objectFit: 'cover',
                borderRadius: 10,
                display: 'block',
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Download size={18} color="#34d399" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: '#ffffff' }}>
                1. Baixe e instale
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: '#e4e4e7' }}>
              Aperte no botão verde acima e clique em Instalar na sua TV ou TV Box.
            </p>
          </article>

          <article
            style={{
              borderRadius: 16,
              padding: 16,
              background: 'rgba(24, 24, 27, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <img
              src="/guides/guide-step2-customer-link.jpg"
              alt="Passo 2: Digitar o código de ativação na tela"
              style={{
                width: '100%',
                height: 112,
                objectFit: 'cover',
                borderRadius: 10,
                display: 'block',
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Tv size={18} color="#60a5fa" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: '#ffffff' }}>
                2. Digite seu código {info.code}
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: '#e4e4e7' }}>
              {isSixDigits
                ? 'Abra o app instalado na TV e digite os 6 números acima.'
                : 'Abra o app instalado na TV e digite o código acima.'}
            </p>
          </article>

          <article
            style={{
              borderRadius: 16,
              padding: 16,
              background: 'rgba(24, 24, 27, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <img
              src="/guides/guide-step3-tvbox-install.jpg"
              alt="Passo 3: Assistir TV ou Limpar TV na tela inicial"
              style={{
                width: '100%',
                height: 112,
                objectFit: 'cover',
                borderRadius: 10,
                display: 'block',
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="#34d399" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: '#ffffff' }}>
                3. Clique em TV ou Limpar
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: '#e4e4e7' }}>
              O botão <strong>TV</strong> baixa e abre seus canais sozinho
              {info.tv_app_name ? ` (${info.tv_app_name})` : ''}. O botão{' '}
              <strong>Limpar TV</strong> tira vírus e deixa sua TV ou TV Box rápida.
            </p>
          </article>
        </section>

        {/* Opção 1-Clique: Instalar pelo Pendrive USB */}
        <section
          data-testid="customer-pendrive-section"
          style={{
            borderRadius: 18,
            padding: '20px 20px',
            background: 'rgba(24, 24, 27, 0.92)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <HardDriveDownload size={20} color="#60a5fa" aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#ffffff' }}>
                Prefere instalar usando pendrive?
              </h2>
            </div>

            <a
              href={directDownloadHref}
              download
              data-testid="customer-pendrive-download-btn"
              className="nl-btn nl-btn-secondary nl-ci-focusable"
              style={{
                minHeight: 48,
                padding: '0 20px',
                fontSize: 15,
                textDecoration: 'none',
                borderRadius: 12,
              }}
            >
              <HardDriveDownload size={18} aria-hidden="true" />
              Instalar pelo Pendrive
            </a>
          </div>

          <div style={{ fontSize: 14.5, lineHeight: 1.55, color: '#d4d4d8' }}>
            <div>1. Baixe o arquivo acima, copie para o pendrive e conecte na entrada USB da sua TV ou TV Box.</div>
            <div>
              2. Abra <strong>Meus Arquivos</strong> na TV, toque no arquivo baixado para instalar e
              digite seu código <strong className="nl-mono">{info.code}</strong>.
            </div>
          </div>
        </section>

        {/* Botão de Ajuda WhatsApp (apenas se o revendedor configurou WhatsApp real) */}
        {realWhatsappUrl ? (
          <section style={{ textAlign: 'center', marginTop: 4 }}>
            <a
              href={realWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="customer-whatsapp-help-btn"
              className="nl-btn nl-btn-success nl-ci-focusable"
              style={{
                minHeight: 54,
                padding: '0 26px',
                fontSize: 16,
                textDecoration: 'none',
                borderRadius: 14,
                width: '100%',
                maxWidth: 480,
              }}
            >
              <MessageCircle size={20} aria-hidden="true" />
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
