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
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../security/protectedApps';
import type {
  CarouselSlide,
  PublicCustomerInstallInfo,
  PublicResellerPortal,
} from '../types/api';
import { CustomerInstallPage } from './CustomerInstallPage';
import { NotFoundPage } from './landing/NotFoundPage';

const PLACEHOLDER_PHONE_DIGITS = new Set([
  '5511999990000',
  '11999990000',
  '999990000',
]);

function isPlaceholderWhatsapp(raw?: string | null): boolean {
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
  if (supportWhatsapp && isPlaceholderWhatsapp(supportWhatsapp)) return null;
  const baseUrl = rawUrl.split('?')[0] || rawUrl;
  const phoneParamMatch = rawUrl.match(/[?&]phone=([^&]+)/i);
  const candidate = phoneParamMatch ? decodeURIComponent(phoneParamMatch[1]) : baseUrl;
  if (isPlaceholderWhatsapp(candidate)) return null;
  return rawUrl;
}

function isRealPortalPix(pix?: PublicResellerPortal['pix']): boolean {
  if (!pix || !pix.enabled) return false;
  const payload = (pix.brcode_payload || '').trim();
  if (!payload) return false;
  const merchantUpper = (pix.merchant_name || '').trim().toUpperCase();
  if (merchantUpper === 'NEWLAUNCHER' || merchantUpper === 'NEWLAUNCHER MASTER') {
    return false;
  }
  const payloadUpper = payload.toUpperCase();
  if (
    payload.includes('5511999990000') ||
    payloadUpper.includes('5911NEWLAUNCHER') ||
    payloadUpper.includes('NEWLAUNCHER MASTER')
  ) {
    return false;
  }
  return true;
}

function buildSanitizedPortalSlides(
  portal: PublicResellerPortal,
  realSupportWhatsapp: string | null,
  realWhatsappUrl: string | null,
  hasRealPix: boolean,
  realPixBrcode: string | null,
): CarouselSlide[] {
  const rawSlides = Array.isArray(portal.carousel_slides) ? portal.carousel_slides : [];
  const filtered = rawSlides.filter((slide) => {
    if (slide.enabled === false) return false;
    const content = `${slide.qr_content || ''} ${slide.subtitle || ''} ${slide.title || ''}`;
    if (content.includes('5511999990000') || content.includes('99999-0000') || content.includes('999990000')) {
      return false;
    }
    if (slide.type === 'WHATSAPP' && !realWhatsappUrl && !realSupportWhatsapp) {
      return false;
    }
    if (slide.type === 'PIX') {
      if (!hasRealPix) return false;
      const upper = content.toUpperCase();
      if (upper.includes('5911NEWLAUNCHER') || upper.includes('NEWLAUNCHER MASTER')) {
        return false;
      }
    }
    return true;
  });

  if (filtered.length > 0) {
    return filtered;
  }

  const cleanSlides: CarouselSlide[] = [];
  if (realWhatsappUrl && realSupportWhatsapp) {
    cleanSlides.push({
      id: 'portal-slide-whatsapp',
      type: 'WHATSAPP',
      badge: 'ATENDIMENTO',
      title: 'Suporte pelo WhatsApp',
      subtitle: realSupportWhatsapp,
      qr_content: realWhatsappUrl,
      duration_sec: 8,
      enabled: true,
    });
  }
  if (hasRealPix && realPixBrcode && portal.show_pix_on_tv !== false) {
    cleanSlides.push({
      id: 'portal-slide-pix',
      type: 'PIX',
      badge: 'PAGAMENTO PIX',
      title: 'Renove sua TV pelo PIX',
      subtitle: 'Aponte a câmera do app do banco',
      qr_content: realPixBrcode,
      duration_sec: 8,
      enabled: true,
    });
  }
  const resolvedTitle =
    portal.banner_title === ''
      ? ''
      : portal.banner_title?.trim() || portal.display_brand;
  const resolvedSubtitle =
    portal.banner_subtitle === ''
      ? ''
      : portal.banner_subtitle?.trim() || 'Qualidade e estabilidade na sua Smart TV';
  const showBannerText =
    portal.show_hero_text !== false && Boolean(resolvedTitle || resolvedSubtitle);
  cleanSlides.push({
    id: 'portal-slide-banner',
    type: 'BANNER',
    badge: showBannerText ? 'PORTAL OFICIAL' : '',
    title: showBannerText ? resolvedTitle : '',
    subtitle: showBannerText ? resolvedSubtitle : '',
    show_text: showBannerText,
    image_url: portal.banner_image_url || null,
    duration_sec: 8,
    enabled: true,
  });
  return cleanSlides;
}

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
    document.title = `${portal.display_brand} — Portal Oficial Android TV & TV Box`;
    return () => {
      document.title = prevTitle;
    };
  }, [portal]);

  const handleCopyPix = async () => {
    if (!isRealPortalPix(portal?.pix)) return;
    const payload = portal?.pix?.brcode_payload?.trim();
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
  const realSupportWhatsapp = isPlaceholderWhatsapp(portal.support_whatsapp)
    ? null
    : portal.support_whatsapp?.trim() || null;
  const realWhatsappUrl = resolveRealWhatsappUrl(portal.whatsapp_url, portal.support_whatsapp);
  const hasRealPix = isRealPortalPix(portal.pix);
  const realPixBrcode = hasRealPix ? portal.pix?.brcode_payload?.trim() || null : null;
  const sanitizedSlides = buildSanitizedPortalSlides(
    portal,
    realSupportWhatsapp,
    realWhatsappUrl,
    hasRealPix,
    realPixBrcode,
  );

  return (
    <div
      data-testid="reseller-public-portal"
      style={{
        minHeight: '100vh',
        background: `radial-gradient(circle at 18% 0%, ${primary}2b 0%, rgba(9,9,11,0.96) 46%, #050507 100%)`,
        color: '#f4f4f5',
        overflowX: 'clip',
      }}
    >
      {/* Top Header White-Label */}
      <header
        style={{
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          background: 'rgba(9,9,11,0.82)',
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
                  width: 38,
                  height: 38,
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
                  width: 38,
                  height: 38,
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
            {realWhatsappUrl ? (
              <a
                href={realWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="reseller-header-whatsapp-btn"
                className="nl-btn nl-btn-success"
                style={{ textDecoration: 'none', minHeight: 44 }}
              >
                <MessageCircle size={15} aria-hidden="true" /> Atendimento WhatsApp
              </a>
            ) : null}
            <Link
              to={`/login?slug=${encodeURIComponent(portal.slug)}`}
              className="nl-btn nl-btn-secondary"
              style={{ textDecoration: 'none', minHeight: 44 }}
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
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(290px, 100%), 1fr))',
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
              {portal.banner_title === ''
                ? portal.display_brand
                : portal.banner_title || `Bem-vindo à ${portal.display_brand}`}
            </h1>

            {portal.banner_subtitle === '' ? null : (
              <p style={{ margin: '0 0 22px', color: '#a1a1aa', fontSize: 15, lineHeight: 1.6 }}>
                {portal.banner_subtitle ||
                  'Baixe o aplicativo oficial para sua TV Box, Fire TV, Mi Box, Google TV ou Smart TV Android, ative com seu código e aproveite Smart VPN seletiva sem travamentos.'}
              </p>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <a
                href={portal.download_apk_url}
                className="nl-btn nl-btn-primary"
                style={{
                  background: primary,
                  borderColor: primary,
                  textDecoration: 'none',
                  minHeight: 46,
                }}
              >
                <Download size={16} aria-hidden="true" /> Baixar App da TV (.APK)
              </a>

              {realWhatsappUrl ? (
                <a
                  href={realWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="reseller-hero-whatsapp-btn"
                  className="nl-btn nl-btn-secondary"
                  style={{ textDecoration: 'none', minHeight: 46 }}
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
              minWidth: 0,
            }}
          >
            <TvLauncherPreview16x9
              profile={{
                display_brand: portal.display_brand,
                primary_button_label: portal.primary_button_label,
                banner_title: portal.banner_title,
                banner_subtitle: portal.banner_subtitle,
                show_hero_text: portal.show_hero_text,
                hero_banners: portal.hero_banners,
                logo_url: portal.logo_url,
                banner_image_url: portal.banner_image_url,
                background_url: portal.background_url,
                support_whatsapp: realSupportWhatsapp ?? undefined,
                carousel_slides: sanitizedSlides,
                front_shortcuts: portal.front_shortcuts,
                show_due_date_on_tv: portal.show_due_date_on_tv,
                show_pix_on_tv: hasRealPix && portal.show_pix_on_tv !== false,
                theme: {
                  primaryColor: primary,
                  accentColor: accent,
                  backgroundColor: portal.theme?.backgroundColor || '#09090b',
                  show_hero_text: portal.show_hero_text,
                  hero_banners: portal.hero_banners,
                  carousel_slides: sanitizedSlides,
                  front_shortcuts: portal.front_shortcuts,
                  support_whatsapp: realSupportWhatsapp ?? undefined,
                  show_due_date_on_tv: portal.show_due_date_on_tv,
                  show_pix_on_tv: hasRealPix && portal.show_pix_on_tv !== false,
                },
              }}
              showHeroText={portal.show_hero_text}
              resolvedLogoUrl={portal.logo_url}
              resolvedBannerUrl={portal.banner_image_url}
              resolvedBackgroundUrl={portal.background_url}
              samplePixBrcode={realPixBrcode}
              deviceStatus="ONLINE"
              vpnStatus="OFF"
              directOk
              interactiveCarousel
            />
          </div>
        </section>

        {/* Guia de Ativação 3 Passos + PIX Rápido (somente se PIX real estiver habilitado) */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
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
              <h2 style={{ margin: 0, fontSize: 17 }}>Como ativar sua TV Box ou Android TV em 3 passos</h2>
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
                <strong>Baixe e instale o aplicativo oficial (.APK)</strong> na sua TV Box, Fire TV, Mi Box, Google TV ou Smart TV Android
                usando o botão acima ou pelo app Downloader.
              </li>
              <li>
                <strong>Digite o código de ativação</strong> que você recebeu da equipe{' '}
                {portal.display_brand}.
              </li>
              <li>
                <strong>Pronto:</strong> clique em <strong>TV</strong> para baixar e abrir seus
                canais sozinho, ou em <strong>Limpar TV</strong> para tirar vírus e deixar sua TV ou TV Box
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
              <span>Conexão segura com {NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} aplicativos oficiais de streaming, bancos e sistema protegidos fora da VPN.</span>
            </div>
          </div>

          {hasRealPix && realPixBrcode && portal.pix ? (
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
                  <QrCodeSvg value={realPixBrcode} size={136} />
                </div>

                <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontSize: 12.5, color: '#a1a1aa' }}>
                    Recebedor: <strong style={{ color: '#f4f4f5' }}>{portal.pix.merchant_name}</strong>
                  </div>
                  <button
                    type="button"
                    className="nl-btn nl-btn-success"
                    style={{ minHeight: 46 }}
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
