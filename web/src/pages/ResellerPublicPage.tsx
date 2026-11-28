import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  LogIn,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Sparkles,
  Tv,
} from 'lucide-react';
import { ApiClientError, apiClient } from '../api/client';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { TvLauncherPreview16x9 } from '../components/TvLauncherPreview16x9';
import type { PublicCustomerInstallInfo, PublicResellerPortal } from '../types/api';
import { CustomerInstallPage } from './CustomerInstallPage';
import { NotFoundPage } from './landing/NotFoundPage';

const RESERVED_CLIENT_SLUGS = new Set([
  'login',
  'logout',
  'register',
  'master',
  'partner',
  'site',
  'api',
  'downloads',
  'assets',
  'webhooks',
  'health',
  'metrics',
]);

export const ResellerPublicPage: React.FC = () => {
  const { slug = '' } = useParams<{ slug: string }>();
  const rawSlug = slug.trim();
  const normalizedSlug = rawSlug.toLowerCase();

  const [portal, setPortal] = useState<PublicResellerPortal | null>(null);
  const [customerInstall, setCustomerInstall] = useState<PublicCustomerInstallInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);

  useEffect(() => {
    let cancelled = false;

    if (!normalizedSlug || RESERVED_CLIENT_SLUGS.has(normalizedSlug)) {
      setPortal(null);
      setCustomerInstall(null);
      setNotFound(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);
    setPortal(null);
    setCustomerInstall(null);

    const isDirectInstallCode =
      /^\d{6}$/.test(normalizedSlug) || /^[a-z0-9]{4}-[a-z0-9]{4}$/i.test(rawSlug);
    const isFallbackInstallCandidate = /^[a-z0-9]{6,9}$/i.test(normalizedSlug);

    const resolveRoute = async () => {
      if (isDirectInstallCode) {
        try {
          const installInfo = await apiClient.getPublicCustomerInstall(rawSlug);
          if (cancelled) return;
          setCustomerInstall(installInfo);
          setLoading(false);
          return;
        } catch {
          if (cancelled) return;
          setNotFound(true);
          setLoading(false);
          return;
        }
      }

      try {
        const data = await apiClient.getPublicResellerPortal(normalizedSlug);
        if (cancelled) return;
        setPortal(data);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        const is404 = !(err instanceof ApiClientError) || err.status === 404;
        if (is404 && isFallbackInstallCandidate) {
          try {
            const installInfo = await apiClient.getPublicCustomerInstall(rawSlug);
            if (cancelled) return;
            setCustomerInstall(installInfo);
            setLoading(false);
            return;
          } catch {
            if (cancelled) return;
          }
        }
        setPortal(null);
        setCustomerInstall(null);
        setNotFound(true);
        setLoading(false);
      }
    };

    void resolveRoute();

    return () => {
      cancelled = true;
    };
  }, [normalizedSlug, rawSlug]);

  useEffect(() => {
    if (!portal) return;
    const prevTitle = document.title;
    document.title = `${portal.display_brand} — Portal Oficial TV Box Cinema 4K`;
    return () => {
      document.title = prevTitle;
    };
  }, [portal]);

  const handleCopyPix = async () => {
    const payload = portal?.pix?.brcode_payload;
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedPix(true);
      window.setTimeout(() => setCopiedPix(false), 2600);
    } catch {
      // ignora em navegadores sem clipboard
    }
  };

  if (loading) {
    return (
      <div
        className="nl-reseller-portal-shell"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#09090b',
          color: '#e4e4e7',
          padding: 24,
        }}
      >
        <div style={{ textAlign: 'center', maxWidth: 360 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,0.14)',
              background: 'rgba(255,255,255,0.04)',
              display: 'grid',
              placeItems: 'center',
              marginInline: 'auto',
              marginBottom: 12,
            }}
          >
            <Tv size={20} aria-hidden="true" />
          </div>
          <p style={{ margin: 0, fontSize: 14, color: '#a1a1aa' }}>Carregando portal oficial...</p>
        </div>
      </div>
    );
  }

  if (customerInstall) {
    return <CustomerInstallPage info={customerInstall} />;
  }

  if (notFound || !portal) {
    return <NotFoundPage />;
  }

  const primary = portal.theme?.primaryColor || '#0C5CAB';
  const accent = portal.theme?.accentColor || '#10b981';

  return (
    <div
      data-testid="reseller-public-portal"
      style={{
        minHeight: '100vh',
        background: `radial-gradient(circle at 18% 0%, ${primary}2b 0%, rgba(9,9,11,0.96) 46%, #050507 100%)`,
        color: '#f4f4f5',
        overflowX: 'hidden',
      }}
    >
      {/* Top Header White-Label */}
      <header
        style={{
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          background: 'rgba(9,9,11,0.78)',
          backdropFilter: 'blur(12px)',
          position: 'sticky',
          top: 0,
          zIndex: 20,
        }}
      >
        <div
          style={{
            maxWidth: 1160,
            marginInline: 'auto',
            padding: '12px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            {portal.logo_url ? (
              <img
                src={portal.logo_url}
                alt={`Logo ${portal.display_brand}`}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  objectFit: 'contain',
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  padding: 3,
                }}
              />
            ) : (
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: `linear-gradient(135deg, ${primary}, ${accent})`,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#fff',
                  flexShrink: 0,
                }}
              >
                <Tv size={18} aria-hidden="true" />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 16, lineHeight: 1.2 }}>
                {portal.display_brand}
              </div>
              <div style={{ fontSize: 12, color: '#a1a1aa' }}>
                nossacidade.site/{portal.slug}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {portal.whatsapp_url ? (
              <a
                href={portal.whatsapp_url}
                target="_blank"
                rel="noopener noreferrer"
                className="nl-btn nl-btn-success nl-btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <MessageCircle size={15} aria-hidden="true" /> Atendimento WhatsApp
              </a>
            ) : null}
            <Link
              to={`/login?slug=${encodeURIComponent(portal.slug)}`}
              className="nl-btn nl-btn-secondary nl-btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <LogIn size={15} aria-hidden="true" /> Área do Revendedor
            </Link>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: 1160, marginInline: 'auto', padding: '32px 20px 56px' }}>
        {/* Hero + Prévia 16:9 Cinema 4K */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 28,
            alignItems: 'center',
            marginBottom: 36,
          }}
        >
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 12px',
                borderRadius: 999,
                background: 'rgba(16,185,129,0.12)',
                border: '1px solid rgba(16,185,129,0.34)',
                color: '#6ee7b7',
                fontSize: 12,
                fontWeight: 600,
                marginBottom: 14,
              }}
            >
              <Sparkles size={13} aria-hidden="true" /> Portal Oficial Cinema 4K
            </div>

            <h1
              style={{
                margin: '0 0 12px',
                fontSize: 'clamp(1.75rem, 3.4vw, 2.6rem)',
                lineHeight: 1.12,
                letterSpacing: '-0.02em',
              }}
            >
              {portal.banner_title || `Bem-vindo à ${portal.display_brand}`}
            </h1>

            <p style={{ margin: '0 0 22px', color: '#a1a1aa', fontSize: 15, lineHeight: 1.6 }}>
              {portal.banner_subtitle ||
                'Baixe o aplicativo oficial para sua TV Box Android, ative com seu código de 8 dígitos e aproveite Smart VPN seletiva sem travamentos.'}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <a
                href={portal.download_apk_url}
                className="nl-btn nl-btn-primary"
                style={{
                  background: primary,
                  borderColor: primary,
                  textDecoration: 'none',
                }}
              >
                <Download size={16} aria-hidden="true" /> Baixar App da TV (.APK)
              </a>

              {portal.whatsapp_url ? (
                <a
                  href={portal.whatsapp_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nl-btn nl-btn-secondary"
                  style={{ textDecoration: 'none' }}
                >
                  <MessageCircle size={16} aria-hidden="true" /> Falar no WhatsApp{' '}
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </div>

          <div
            style={{
              borderRadius: 20,
              padding: 12,
              background: 'rgba(24,24,27,0.72)',
              border: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <TvLauncherPreview16x9
              profile={{
                display_brand: portal.display_brand,
                primary_button_label: portal.primary_button_label,
                banner_title: portal.banner_title,
                banner_subtitle: portal.banner_subtitle,
                logo_url: portal.logo_url,
                banner_image_url: portal.banner_image_url,
                background_url: portal.background_url,
                support_whatsapp: portal.support_whatsapp,
                carousel_slides: portal.carousel_slides,
                front_shortcuts: portal.front_shortcuts,
                show_due_date_on_tv: portal.show_due_date_on_tv,
                show_pix_on_tv: portal.show_pix_on_tv,
                theme: {
                  primaryColor: primary,
                  accentColor: accent,
                  backgroundColor: portal.theme?.backgroundColor || '#09090b',
                  carousel_slides: portal.carousel_slides,
                  front_shortcuts: portal.front_shortcuts,
                  support_whatsapp: portal.support_whatsapp ?? undefined,
                  show_due_date_on_tv: portal.show_due_date_on_tv,
                  show_pix_on_tv: portal.show_pix_on_tv,
                },
              }}
              resolvedLogoUrl={portal.logo_url}
              resolvedBannerUrl={portal.banner_image_url}
              resolvedBackgroundUrl={portal.background_url}
              samplePixBrcode={portal.pix?.brcode_payload}
              deviceStatus="ONLINE"
              vpnStatus="OFF"
              directOk
              interactiveCarousel
            />
          </div>
        </section>

        {/* Guia de Ativação 3 Passos + PIX Rápido (se habilitado pelo revendedor) */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
            gap: 20,
          }}
        >
          <div
            style={{
              borderRadius: 18,
              padding: 22,
              background: 'rgba(24,24,27,0.78)',
              border: '1px solid rgba(255,255,255,0.11)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <KeyRound size={18} color={accent} aria-hidden="true" />
              <h2 style={{ margin: 0, fontSize: 17 }}>Como ativar sua TV Box em 3 passos</h2>
            </div>

            <ol
              style={{
                margin: 0,
                paddingLeft: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                color: '#d4d4d8',
                fontSize: 14,
                lineHeight: 1.55,
              }}
            >
              <li>
                <strong>Baixe e instale o aplicativo oficial (.APK)</strong> na sua TV Box Android
                usando o botão acima ou pelo app Downloader.
              </li>
              <li>
                <strong>Digite o código de ativação</strong> que você recebeu no WhatsApp de{' '}
                {portal.display_brand}.
              </li>
              <li>
                <strong>Pronto:</strong> clique em <strong>TV</strong> para baixar e abrir seus
                canais sozinho, ou em <strong>Limpar TV</strong> para tirar vírus e deixar a TV Box
                rápida.
              </li>
            </ol>

            <div
              style={{
                marginTop: 18,
                padding: '10px 12px',
                borderRadius: 12,
                background: 'rgba(16,185,129,0.08)',
                border: '1px solid rgba(16,185,129,0.24)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                color: '#a7f3d0',
              }}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Conexão segura com 37 aplicativos de bancos e streaming protegidos fora da VPN.</span>
            </div>
          </div>

          {portal.pix?.enabled && portal.pix.brcode_payload ? (
            <div
              data-testid="reseller-public-pix-card"
              style={{
                borderRadius: 18,
                padding: 22,
                background: 'rgba(24,24,27,0.78)',
                border: '1px solid rgba(255,255,255,0.11)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <QrCode size={18} color={accent} aria-hidden="true" />
                  <h2 style={{ margin: 0, fontSize: 17 }}>Renovação Rápida via PIX</h2>
                </div>
                <p style={{ margin: 0, color: '#a1a1aa', fontSize: 13.5, lineHeight: 1.5 }}>
                  Escaneie o QR Code no aplicativo do seu banco ou copie o código abaixo.
                  {portal.pix.default_amount_brl > 0
                    ? ` Valor de referência: R$ ${portal.pix.default_amount_brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`
                    : ''}
                </p>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 16,
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{
                    background: '#ffffff',
                    padding: 12,
                    borderRadius: 14,
                    display: 'inline-flex',
                  }}
                >
                  <QrCodeSvg value={portal.pix.brcode_payload} size={136} />
                </div>

                <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontSize: 12.5, color: '#a1a1aa' }}>
                    Recebedor: <strong style={{ color: '#f4f4f5' }}>{portal.pix.merchant_name}</strong>
                  </div>
                  <button
                    type="button"
                    className="nl-btn nl-btn-success"
                    onClick={() => void handleCopyPix()}
                  >
                    {copiedPix ? (
                      <>
                        <Check size={15} aria-hidden="true" /> Código PIX copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={15} aria-hidden="true" /> Copiar código PIX
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      </main>

      <footer
        style={{
          borderTop: '1px solid rgba(255,255,255,0.08)',
          padding: '18px 20px',
          textAlign: 'center',
          fontSize: 12.5,
          color: '#71717a',
        }}
      >
        <span>
          {portal.display_brand} • Portal oficial em <code>nossacidade.site/{portal.slug}</code> •{' '}
          <Link to={`/login?slug=${encodeURIComponent(portal.slug)}`} style={{ color: '#a1a1aa' }}>
            Acesso do Revendedor
          </Link>
        </span>
      </footer>
    </div>
  );
};

export default ResellerPublicPage;
