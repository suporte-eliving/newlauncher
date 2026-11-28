import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Film,
  Grid2X2,
  Play,
  QrCode,
  ShieldCheck,
  Sparkles,
  Tv,
  Wifi,
  Youtube,
} from 'lucide-react';
import type {
  CarouselSlide,
  CleanHealthStatus,
  FrontShortcutItem,
  LauncherLayoutConfig,
  LauncherProfile,
  LauncherThemeConfig,
} from '../types/api';
import { parseJsonSafe } from '../utils/format';
import { QrCodeSvg } from './QrCodeSvg';
import { getContrastTextColor } from './ui';

export const DEFAULT_TV_BACKGROUND_URL = '/tv-defaults/bg_tv_cinema_default.webp';
export const DEFAULT_TV_HERO_BANNER_URL = '/tv-defaults/banner_tv_hero_default.webp';
export const DEFAULT_TV_PROMO_BANNER_URL = '/tv-defaults/banner_promo_default.webp';

export const DEFAULT_FRONT_SHORTCUTS: readonly FrontShortcutItem[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    subtitle: 'Internet direta',
    package_name: 'com.google.android.youtube.tv',
    icon_type: 'youtube',
    enabled: true,
  },
  {
    id: 'cleaner',
    label: 'Limpar TV',
    subtitle: 'Protegida',
    package_name: 'internal://clean',
    icon_type: 'CLEANER',
    enabled: true,
  },
  {
    id: 'more_apps',
    label: 'Mais Apps',
    subtitle: 'Fora da VPN',
    package_name: 'internal://more_apps',
    icon_type: 'MORE_APPS',
    enabled: true,
  },
];

export function canonicalizeFrontShortcut(item: FrontShortcutItem): FrontShortcutItem {
  const idLow = String(item.id || '').trim().toLowerCase();
  const iconLow = String(item.icon_type || '').trim().toLowerCase();
  const pkgLow = String(item.package_name || '').trim().toLowerCase();

  if (
    idLow === 'clean' ||
    idLow === 'cleaner' ||
    idLow === 'limpar_tv' ||
    iconLow === 'clean' ||
    iconLow === 'cleaner' ||
    pkgLow === 'internal:clean' ||
    pkgLow === 'internal://clean'
  ) {
    return {
      ...item,
      id: 'cleaner',
      icon_type: 'CLEANER',
      package_name: 'internal://clean',
    };
  }

  if (
    idLow === 'apps' ||
    idLow === 'more_apps' ||
    idLow === 'mais_apps' ||
    iconLow === 'apps' ||
    iconLow === 'more_apps' ||
    pkgLow === 'internal:apps' ||
    pkgLow === 'internal://apps' ||
    pkgLow === 'internal://more_apps'
  ) {
    return {
      ...item,
      id: 'more_apps',
      icon_type: 'MORE_APPS',
      package_name: 'internal://more_apps',
    };
  }

  return item;
}

export function buildWhatsappQrUrl(rawPhone?: string | null): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return 'https://wa.me/5511999990000';
  const normalized = digits.startsWith('55') ? digits : `55${digits}`;
  return `https://wa.me/${normalized}`;
}

export function buildDefaultCarouselSlides(options: {
  whatsapp?: string | null;
  pixSampleBrcode?: string | null;
  bannerTitle?: string | null;
  bannerSubtitle?: string | null;
  bannerImageUrl?: string | null;
  showPix?: boolean;
}): CarouselSlide[] {
  const waDigits = (options.whatsapp || '').trim() || '(11) 99999-0000';
  const slides: CarouselSlide[] = [
    {
      id: 'slide-whatsapp',
      type: 'WHATSAPP',
      badge: 'ATENDIMENTO',
      title: 'Suporte pelo WhatsApp',
      subtitle: waDigits,
      qr_content: buildWhatsappQrUrl(options.whatsapp),
      duration_sec: 8,
      enabled: true,
    },
    {
      id: 'slide-pix',
      type: 'PIX',
      badge: 'PAGAMENTO PIX',
      title: 'Renove sua TV pelo PIX',
      subtitle: 'Aponte a câmera do app do banco',
      qr_content:
        options.pixSampleBrcode ||
        '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304B13F',
      duration_sec: 8,
      enabled: options.showPix !== false,
    },
    {
      id: 'slide-banner',
      type: 'BANNER',
      badge: 'NOVIDADES',
      title: options.bannerTitle?.trim() || 'Indique um Amigo',
      subtitle: options.bannerSubtitle?.trim() || 'Qualidade e estabilidade na sua Smart TV',
      image_url: options.bannerImageUrl || null,
      duration_sec: 8,
      enabled: true,
    },
  ];
  return slides;
}

export interface TvPreviewProps {
  profile?: Partial<LauncherProfile> | null;
  deviceStatus?: string;
  vpnStatus?: string;
  directOk?: boolean;
  cleanHealthStatus?: CleanHealthStatus;
  remainingRiskCount?: number;
  compact?: boolean;
  interactiveCarousel?: boolean;
  dueDateLabel?: string;
  samplePixBrcode?: string | null;
  resolvedLogoUrl?: string | null;
  resolvedBannerUrl?: string | null;
  resolvedBackgroundUrl?: string | null;
}

function renderShortcutIcon(iconType: FrontShortcutItem['icon_type'], compact: boolean) {
  const size = compact ? 11 : 15;
  const normalized = String(iconType || '').trim().toLowerCase();
  switch (normalized) {
    case 'youtube':
      return {
        bg: 'rgba(239, 68, 68, 0.22)',
        color: '#f87171',
        node: <Youtube size={size} aria-hidden="true" />,
      };
    case 'netflix':
      return {
        bg: 'rgba(220, 38, 38, 0.26)',
        color: '#fca5a5',
        node: <Film size={size} aria-hidden="true" />,
      };
    case 'prime':
      return {
        bg: 'rgba(14, 165, 233, 0.24)',
        color: '#7dd3fc',
        node: <Play size={size} aria-hidden="true" />,
      };
    case 'globoplay':
      return {
        bg: 'rgba(249, 115, 22, 0.24)',
        color: '#fdba74',
        node: <Sparkles size={size} aria-hidden="true" />,
      };
    case 'disney':
      return {
        bg: 'rgba(37, 99, 235, 0.26)',
        color: '#93c5fd',
        node: <Sparkles size={size} aria-hidden="true" />,
      };
    case 'clean':
    case 'cleaner':
    case 'limpar_tv':
      return {
        bg: 'linear-gradient(135deg, #06b6d4, #10b981)',
        color: '#042f2e',
        node: <ShieldCheck size={size} aria-hidden="true" />,
      };
    case 'tv':
      return {
        bg: 'rgba(12, 92, 171, 0.34)',
        color: '#93c5fd',
        node: <Tv size={size} aria-hidden="true" />,
      };
    case 'apps':
    case 'more_apps':
    case 'mais_apps':
    default:
      return {
        bg: 'rgba(56, 189, 248, 0.18)',
        color: '#7dd3fc',
        node: <Grid2X2 size={size} aria-hidden="true" />,
      };
  }
}

/**
 * Prévia 16:9 Cinematográfica fiel ao NewLauncher TV v3.0:
 * - Pílula de vencimento no topo (`Vencimento: Dia 10`) quando habilitada
 * - Hero cinematográfico `AO VIVO · HD` + botão principal com contraste automático WCAG
 * - Carrossel lateral ao vivo com QR Code real ISO/IEC 18004 (WhatsApp `wa.me` ou PIX EMV) + controles `< >`
 * - Apps da Frente dinâmicos escolhidos pelo revendedor (até 4 cartões limpos)
 */
export const TvLauncherPreview16x9: React.FC<TvPreviewProps> = ({
  profile,
  deviceStatus = 'ONLINE',
  vpnStatus = 'OFF',
  directOk = true,
  cleanHealthStatus = 'CLEAN',
  remainingRiskCount = 0,
  compact = false,
  interactiveCarousel = false,
  dueDateLabel = 'Vencimento: Dia 10',
  samplePixBrcode,
  resolvedLogoUrl,
  resolvedBannerUrl,
  resolvedBackgroundUrl,
}) => {
  const theme = parseJsonSafe<LauncherThemeConfig>(profile?.theme ?? profile?.theme_json, {});
  const layout = parseJsonSafe<LauncherLayoutConfig>(profile?.layout ?? profile?.layout_json, {});

  const primaryColor = theme.primaryColor || theme.primary || '#0C5CAB';
  const accentColor = theme.accentColor || theme.accent || '#10b981';
  const bgColor = theme.backgroundColor || theme.background || '#09090b';
  const textColor = theme.textColor || theme.text || '#fafafa';
  const primaryBtnTextColor = getContrastTextColor(primaryColor);
  const iconRadius =
    theme.iconStyle === 'sharp' ? '5px' : theme.iconStyle === 'glass' ? '14px' : '10px';

  const brandName = profile?.display_brand?.trim() || 'NewLauncher TV';
  const buttonLabel = profile?.primary_button_label?.trim() || 'Assistir TV';
  const tvPackage = profile?.tv_app_package?.trim() || 'App comercial principal';
  const supportWhatsapp =
    profile?.support_whatsapp?.trim() ||
    theme.support_whatsapp?.trim() ||
    profile?.support_contact?.trim() ||
    '';
  const showDueDate =
    profile?.show_due_date_on_tv !== undefined
      ? profile.show_due_date_on_tv
      : theme.show_due_date_on_tv !== false;
  const showPix =
    profile?.show_pix_on_tv !== undefined
      ? profile.show_pix_on_tv
      : theme.show_pix_on_tv !== false;
  const showBottomCards = profile?.show_common_apps_section !== false;
  const layoutMode = layout.mode || 'hero-cards';
  const showClock = layout.showClock !== false;
  const showNetworkBadge = layout.showNetworkBadge !== false;
  const announcement = layout.announcement?.trim();

  // Imagens padrão cinematográficas (sobrescritas automaticamente quando o revendedor sobe upload próprio)
  const logoSrc = resolvedLogoUrl || profile?.logo_url || null;
  const effectiveBgSrc =
    resolvedBackgroundUrl || profile?.background_url || DEFAULT_TV_BACKGROUND_URL;
  const effectiveHeroSrc = DEFAULT_TV_HERO_BANNER_URL;
  const effectivePromoSrc =
    resolvedBannerUrl || profile?.banner_image_url || DEFAULT_TV_PROMO_BANNER_URL;

  const rawSlides = profile?.carousel_slides ?? theme.carousel_slides;
  const activeSlides = useMemo(() => {
    const base =
      Array.isArray(rawSlides) && rawSlides.length > 0
        ? rawSlides
        : buildDefaultCarouselSlides({
            whatsapp: supportWhatsapp,
            pixSampleBrcode: samplePixBrcode,
            bannerTitle: profile?.banner_title,
            bannerSubtitle: profile?.banner_subtitle,
            bannerImageUrl: resolvedBannerUrl || profile?.banner_image_url,
            showPix,
          });
    const enabled = base.filter((s) => s.enabled !== false);
    return enabled.length > 0 ? enabled : base.slice(0, 1);
  }, [
    rawSlides,
    supportWhatsapp,
    samplePixBrcode,
    profile?.banner_title,
    profile?.banner_subtitle,
    profile?.banner_image_url,
    resolvedBannerUrl,
    showPix,
  ]);

  const [slideIdx, setSlideIdx] = useState(0);
  const safeSlideIdx = slideIdx % Math.max(1, activeSlides.length);
  const currentSlide = activeSlides[safeSlideIdx] ?? activeSlides[0];

  useEffect(() => {
    if (compact || activeSlides.length <= 1) return;
    const ms = Math.max(3, currentSlide?.duration_sec || 8) * 1000;
    const timer = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % activeSlides.length);
    }, ms);
    return () => window.clearInterval(timer);
  }, [compact, activeSlides.length, currentSlide?.duration_sec]);

  const rawShortcuts = profile?.front_shortcuts ?? theme.front_shortcuts;
  const activeShortcuts = useMemo(() => {
    const list =
      Array.isArray(rawShortcuts) && rawShortcuts.length > 0
        ? rawShortcuts.filter((s) => s.enabled !== false)
        : [...DEFAULT_FRONT_SHORTCUTS];
    return (list.length > 0 ? list : [...DEFAULT_FRONT_SHORTCUTS]).slice(0, 4);
  }, [rawShortcuts]);

  const networkText =
    vpnStatus === 'ACTIVE'
      ? 'Smart VPN Ativa'
      : deviceStatus === 'OFFLINE'
        ? 'Offline'
        : directOk
          ? 'Conexão Direta'
          : 'Verificando Rede';

  const networkDotColor =
    vpnStatus === 'ACTIVE'
      ? '#38bdf8'
      : deviceStatus === 'OFFLINE'
        ? '#71717a'
        : '#10b981';

  const cleanCardStatus =
    cleanHealthStatus === 'FIRMWARE_RISK'
      ? { label: 'Risco Firmware', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.55)' }
      : cleanHealthStatus === 'ATTENTION'
        ? {
            label: remainingRiskCount > 0 ? `${remainingRiskCount} em risco` : 'Atenção',
            color: '#fcd34d',
            border: 'rgba(245, 158, 11, 0.55)',
          }
        : { label: 'Protegida', color: '#6ee7b7', border: 'rgba(16, 185, 129, 0.52)' };

  const slideBgUrl =
    currentSlide?.type === 'BANNER'
      ? currentSlide.image_url || effectivePromoSrc
      : effectivePromoSrc;

  const slideQrValue =
    currentSlide?.type === 'PIX'
      ? currentSlide.qr_content ||
        samplePixBrcode ||
        '00020126360014BR.GOV.BCB.PIX0114+55119999900005204000053039865802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304B13F'
      : currentSlide?.type === 'WHATSAPP'
        ? currentSlide.qr_content || buildWhatsappQrUrl(supportWhatsapp)
        : currentSlide?.qr_content || null;

  return (
    <div
      className="nl-tv-frame"
      data-testid="tv-launcher-preview-16x9"
      data-bg-src={effectiveBgSrc}
      data-hero-src={effectiveHeroSrc}
      data-promo-src={slideBgUrl}
      aria-label={`Prévia 16:9 do launcher ${brandName}`}
      style={{
        backgroundColor: bgColor,
        backgroundImage: `url(${effectiveBgSrc})`,
        color: textColor,
      }}
    >
      <div className="nl-tv-frame-overlay" />

      <div className="nl-tv-content">
        {/* Topo da Smart TV */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: compact ? 10 : 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            {logoSrc ? (
              <img
                src={logoSrc}
                alt={`Logo ${brandName}`}
                style={{
                  height: compact ? 18 : 26,
                  maxWidth: compact ? 64 : 104,
                  objectFit: 'contain',
                  borderRadius: 4,
                }}
              />
            ) : (
              <span
                style={{
                  width: compact ? 18 : 24,
                  height: compact ? 18 : 24,
                  borderRadius: iconRadius,
                  background: primaryColor,
                  color: primaryBtnTextColor,
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                }}
              >
                <Tv size={compact ? 11 : 14} aria-hidden="true" />
              </span>
            )}
            <strong
              style={{
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontSize: compact ? 11 : 14,
                textShadow: '0 1px 6px rgba(0,0,0,0.75)',
              }}
            >
              {brandName}
            </strong>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {showDueDate ? (
              <span
                data-testid="tv-due-date-pill"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: compact ? '2px 6px' : '3px 8px',
                  borderRadius: 999,
                  background: 'rgba(12, 92, 171, 0.35)',
                  border: '1px solid rgba(147, 197, 253, 0.4)',
                  color: '#dbeafe',
                  fontSize: compact ? 8 : 10,
                  fontWeight: 600,
                }}
              >
                <Calendar size={compact ? 8 : 10} aria-hidden="true" />
                {dueDateLabel}
              </span>
            ) : null}

            {showNetworkBadge ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: compact ? '2px 6px' : '3px 8px',
                  borderRadius: 999,
                  background: 'rgba(9, 9, 11, 0.64)',
                  border: '1px solid rgba(255,255,255,0.16)',
                  fontSize: compact ? 8.5 : 10.5,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: networkDotColor,
                  }}
                />
                <Wifi size={compact ? 9 : 11} aria-hidden="true" />
                {networkText}
              </span>
            ) : null}

            {showClock ? (
              <span
                style={{
                  opacity: 0.92,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  textShadow: '0 1px 4px rgba(0,0,0,0.75)',
                }}
              >
                20:00
              </span>
            ) : null}
          </div>
        </div>

        {/* Faixa Central: Hero Cinematográfico + Carrossel Lateral ao Vivo */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              layoutMode === 'compact' ? '1fr' : layoutMode === 'grid' ? '1fr 1fr' : '1.35fr 0.95fr',
            gap: compact ? 7 : 12,
            flex: 1,
            alignItems: 'stretch',
            minHeight: 0,
          }}
        >
          {/* Card Hero Assistir TV */}
          <div
            className="nl-tv-tile"
            style={{
              position: 'relative',
              overflow: 'hidden',
              borderRadius: iconRadius,
              padding: compact ? '8px 10px' : '14px 16px',
              backgroundImage: `linear-gradient(125deg, rgba(9,9,11,0.9) 12%, rgba(9,9,11,0.52) 60%, rgba(9,9,11,0.82) 100%), url(${effectiveHeroSrc})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              border: `2px solid ${accentColor}`,
              boxShadow: `0 8px 24px rgba(0, 0, 0, 0.55), 0 0 18px ${accentColor}38`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: compact ? '2px 6px' : '3px 8px',
                  borderRadius: 999,
                  background: 'rgba(16, 185, 129, 0.2)',
                  border: '1px solid rgba(16, 185, 129, 0.55)',
                  color: '#a7f3d0',
                  fontSize: compact ? 7.5 : 10,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                }}
              >
                <span
                  style={{
                    width: compact ? 5 : 6,
                    height: compact ? 5 : 6,
                    borderRadius: '50%',
                    background: '#10b981',
                  }}
                />
                AO VIVO · HD
              </span>

              <div
                style={{
                  marginTop: compact ? 4 : 8,
                  fontSize: compact ? 11.5 : 16,
                  fontWeight: 700,
                  lineHeight: 1.2,
                  color: '#ffffff',
                  textShadow: '0 2px 8px rgba(0,0,0,0.8)',
                }}
              >
                {deviceStatus === 'PLAYING' ? 'Reproduzindo Agora' : brandName}
              </div>

              <div
                style={{
                  marginTop: 2,
                  fontSize: compact ? 8 : 10.5,
                  color: 'rgba(250, 250, 250, 0.78)',
                  fontFamily: 'var(--nl-font-mono)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {tvPackage}
              </div>
            </div>

            <div
              style={{
                marginTop: compact ? 6 : 10,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                alignSelf: 'flex-start',
                background: primaryColor,
                color: primaryBtnTextColor,
                padding: compact ? '4px 9px' : '7px 14px',
                borderRadius: 8,
                fontSize: compact ? 9.5 : 12.5,
                fontWeight: 700,
                boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
              }}
            >
              <Play size={compact ? 9 : 12} fill={primaryBtnTextColor} aria-hidden="true" />
              {buttonLabel}
            </div>
          </div>

          {/* Carrossel Lateral Direito com QR Code Real (WhatsApp / PIX / Banner) */}
          {layoutMode !== 'compact' && currentSlide ? (
            <div
              className="nl-tv-tile"
              data-testid="tv-carousel-card"
              style={{
                borderRadius: iconRadius,
                padding: compact ? '8px 10px' : '12px 14px',
                backgroundImage: `linear-gradient(145deg, rgba(9,9,11,0.86) 15%, rgba(9,9,11,0.56) 58%, rgba(9,9,11,0.9) 100%), url(${slideBgUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                border:
                  currentSlide.type === 'PIX'
                    ? '1px solid rgba(16, 185, 129, 0.45)'
                    : '1px solid rgba(251, 191, 36, 0.34)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: compact ? 7.5 : 9.5,
                      fontWeight: 700,
                      letterSpacing: '0.05em',
                      color: currentSlide.type === 'PIX' ? '#6ee7b7' : '#fcd34d',
                    }}
                  >
                    {currentSlide.type === 'PIX' ? <QrCode size={compact ? 8 : 10} aria-hidden="true" /> : null}
                    {currentSlide.badge || currentSlide.type}
                  </span>
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: compact ? 9.5 : 13,
                      fontWeight: 700,
                      lineHeight: 1.2,
                      color: '#fef3c7',
                      textShadow: '0 1px 6px rgba(0,0,0,0.8)',
                    }}
                  >
                    {currentSlide.title}
                  </div>
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: compact ? 8 : 10.5,
                      color: 'rgba(250, 250, 250, 0.88)',
                      lineHeight: 1.25,
                    }}
                  >
                    {currentSlide.subtitle}
                  </div>
                </div>

                {slideQrValue ? (
                  <QrCodeSvg
                    value={slideQrValue}
                    size={compact ? 30 : 54}
                    label={`QR Code ${currentSlide.badge || currentSlide.type}`}
                  />
                ) : null}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                {/* Bolinhas indicadoras + controles < > no modo interativo */}
                {activeSlides.length > 1 ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {interactiveCarousel ? (
                      <button
                        type="button"
                        aria-label="Slide anterior do carrossel"
                        onClick={() =>
                          setSlideIdx(
                            (prev) => (prev - 1 + activeSlides.length) % activeSlides.length,
                          )
                        }
                        style={{
                          background: 'rgba(0,0,0,0.55)',
                          color: '#fafafa',
                          border: '1px solid rgba(255,255,255,0.2)',
                          borderRadius: 4,
                          width: 22,
                          height: 22,
                          display: 'grid',
                          placeItems: 'center',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        <ChevronLeft size={12} aria-hidden="true" />
                      </button>
                    ) : null}

                    {activeSlides.map((s, idx) => (
                      <span
                        key={s.id}
                        style={{
                          width: idx === safeSlideIdx ? 14 : 6,
                          height: 6,
                          borderRadius: 999,
                          background:
                            idx === safeSlideIdx ? '#10b981' : 'rgba(255, 255, 255, 0.3)',
                        }}
                      />
                    ))}

                    {interactiveCarousel ? (
                      <button
                        type="button"
                        aria-label="Próximo slide do carrossel"
                        onClick={() => setSlideIdx((prev) => (prev + 1) % activeSlides.length)}
                        style={{
                          background: 'rgba(0,0,0,0.55)',
                          color: '#fafafa',
                          border: '1px solid rgba(255,255,255,0.2)',
                          borderRadius: 4,
                          width: 22,
                          height: 22,
                          display: 'grid',
                          placeItems: 'center',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        <ChevronRight size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <span />
                )}

                {announcement || supportWhatsapp ? (
                  <span
                    style={{
                      fontSize: compact ? 7.5 : 9.5,
                      color: '#e4e4e7',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {announcement || supportWhatsapp}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* Linha Inferior Dinâmica v3.0: Apps da Frente escolhidos pelo Revendedor */}
        {showBottomCards ? (
          <div
            data-testid="tv-front-shortcuts"
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${activeShortcuts.length}, minmax(0, 1fr))`,
              gap: compact ? 6 : 10,
            }}
          >
            {activeShortcuts.map((rawShortcut) => {
              const shortcut = canonicalizeFrontShortcut(rawShortcut);
              const iconLow = String(shortcut.icon_type || '').trim().toLowerCase();
              const isClean =
                iconLow === 'clean' ||
                iconLow === 'cleaner' ||
                shortcut.id.toLowerCase() === 'cleaner' ||
                shortcut.package_name === 'internal://clean';
              const iconMeta = renderShortcutIcon(shortcut.icon_type, compact);
              return (
                <div
                  key={shortcut.id}
                  className="nl-tv-tile"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: compact ? 5 : 8,
                    padding: compact ? '5px 7px' : '8px 10px',
                    borderRadius: iconRadius,
                    background: isClean
                      ? 'linear-gradient(135deg, rgba(6, 182, 212, 0.18), rgba(16, 185, 129, 0.18))'
                      : 'rgba(24, 24, 27, 0.78)',
                    border: isClean
                      ? `1px solid ${cleanCardStatus.border}`
                      : '1px solid rgba(255, 255, 255, 0.14)',
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      width: compact ? 18 : 26,
                      height: compact ? 18 : 26,
                      borderRadius: 7,
                      background: iconMeta.bg,
                      color: iconMeta.color,
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {iconMeta.node}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: compact ? 9 : 11.5,
                        fontWeight: 700,
                        lineHeight: 1.15,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {shortcut.label}
                    </div>
                    <div
                      style={{
                        fontSize: compact ? 7.5 : 9.5,
                        color: isClean ? cleanCardStatus.color : '#a1a1aa',
                        fontWeight: isClean ? 600 : 400,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {isClean ? cleanCardStatus.label : shortcut.subtitle}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ fontSize: compact ? 8.5 : 10.5, opacity: 0.78 }}>
            Modo TV focado {supportWhatsapp ? `• Suporte: ${supportWhatsapp}` : ''}
          </div>
        )}
      </div>
    </div>
  );
};
