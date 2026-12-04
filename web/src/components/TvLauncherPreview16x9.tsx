import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Film,
  Grid2X2,
  Lock,
  MessageSquare,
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
  CustomerDueStatus,
  FrontShortcutItem,
  LauncherLayoutConfig,
  LauncherProfile,
  LauncherThemeConfig,
} from '../types/api';
import { parseJsonSafe } from '../utils/format';
import { QrCodeSvg } from './QrCodeSvg';
import { getContrastTextColor } from './ui';

export const DEFAULT_TV_BACKGROUND_URL = '/tv-defaults/bg_tv_cinema_default.webp?v=43';
export const DEFAULT_TV_HERO_BANNER_URL = '/tv-defaults/banner_tv_hero_default.webp?v=43';
export const DEFAULT_TV_PROMO_BANNER_URL = '/tv-defaults/banner_promo_default.webp';

const FAKE_PLACEHOLDER_PHONE_DIGITS = new Set(['11999990000', '5511999990000']);

export function isRealWhatsapp(raw?: string | null): boolean {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 10) return false;
  if (FAKE_PLACEHOLDER_PHONE_DIGITS.has(digits)) return false;
  return true;
}

export function isRealPix(raw?: string | null): boolean {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  const upper = clean.toUpperCase();
  if (upper === 'NEWLAUNCHER' || upper.includes('NEWLAUNCHER')) return false;
  if (clean.includes('5511999990000') || clean.includes('11999990000')) return false;
  const digits = clean.replace(/\D/g, '');
  if (digits && FAKE_PLACEHOLDER_PHONE_DIGITS.has(digits)) return false;
  return true;
}

export const DEFAULT_FRONT_SHORTCUTS: readonly FrontShortcutItem[] = [
  {
    id: 'streaming',
    label: 'Streaming',
    subtitle: 'Internet direta',
    package_name: 'com.google.android.youtube.tv',
    icon_type: 'streaming',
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
    subtitle: 'Acesso rápido',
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

export function buildWhatsappQrUrl(rawPhone?: string | null): string | null {
  if (!isRealWhatsapp(rawPhone)) return null;
  const digits = String(rawPhone || '').replace(/\D/g, '');
  const normalized = digits.startsWith('55') ? digits : `55${digits}`;
  return `https://wa.me/${normalized}`;
}

export function buildDefaultCarouselSlides(options: {
  whatsapp?: string | null;
  pixSampleBrcode?: string | null;
  bannerTitle?: string | null;
  bannerSubtitle?: string | null;
  bannerImageUrl?: string | null;
  brandName?: string | null;
  showPix?: boolean;
}): CarouselSlide[] {
  const waReal = isRealWhatsapp(options.whatsapp);
  const waSubtitle = waReal ? String(options.whatsapp).trim() : '';
  const pixReal = isRealPix(options.pixSampleBrcode);
  const resolvedBannerTitle =
    options.bannerTitle === ''
      ? ''
      : options.bannerTitle?.trim() || options.brandName?.trim() || 'Indique um Amigo';
  const resolvedBannerSubtitle =
    options.bannerSubtitle === ''
      ? ''
      : options.bannerSubtitle?.trim() || 'Qualidade e estabilidade na sua Smart TV';
  const slides: CarouselSlide[] = [
    {
      id: 'slide-whatsapp',
      type: 'WHATSAPP',
      badge: 'ATENDIMENTO',
      title: 'Suporte pelo WhatsApp',
      subtitle: waSubtitle,
      show_text: true,
      qr_content: waReal ? buildWhatsappQrUrl(options.whatsapp) : null,
      duration_sec: 8,
      enabled: true,
    },
    {
      id: 'slide-pix',
      type: 'PIX',
      badge: 'PAGAMENTO PIX',
      title: 'Renove sua TV pelo PIX',
      subtitle: 'Aponte a câmera do app do banco',
      show_text: true,
      qr_content: pixReal ? String(options.pixSampleBrcode).trim() : null,
      duration_sec: 8,
      enabled: options.showPix !== false,
    },
    {
      id: 'slide-banner',
      type: 'BANNER',
      badge: 'NOVIDADES',
      title: resolvedBannerTitle,
      subtitle: resolvedBannerSubtitle,
      show_text: true,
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
  dueStatus?: CustomerDueStatus;
  locked?: boolean;
  lockMessage?: string | null;
  lockAmountLabel?: string;
  samplePixBrcode?: string | null;
  resolvedLogoUrl?: string | null;
  resolvedBannerUrl?: string | null;
  resolvedHeroBannerUrl?: string | null;
  resolvedBackgroundUrl?: string | null;
  showHeroText?: boolean;
  activeSlideIndex?: number;
  onActiveSlideChange?: (index: number) => void;
}

function renderShortcutIcon(iconType: FrontShortcutItem['icon_type'], compact: boolean) {
  const size = compact ? 11 : 15;
  const normalized = String(iconType || '').trim().toLowerCase();
  switch (normalized) {
    case 'streaming':
      return {
        bg: 'rgba(239, 68, 68, 0.22)',
        border: 'rgba(248, 113, 113, 0.34)',
        color: '#f87171',
        node: <Play size={size} aria-hidden="true" />,
      };
    case 'youtube':
      return {
        bg: 'rgba(239, 68, 68, 0.22)',
        border: 'rgba(248, 113, 113, 0.34)',
        color: '#f87171',
        node: <Youtube size={size} aria-hidden="true" />,
      };
    case 'netflix':
      return {
        bg: 'rgba(220, 38, 38, 0.26)',
        border: 'rgba(252, 165, 165, 0.34)',
        color: '#fca5a5',
        node: <Film size={size} aria-hidden="true" />,
      };
    case 'prime':
      return {
        bg: 'rgba(14, 165, 233, 0.24)',
        border: 'rgba(125, 211, 252, 0.34)',
        color: '#7dd3fc',
        node: <Play size={size} aria-hidden="true" />,
      };
    case 'globoplay':
      return {
        bg: 'rgba(249, 115, 22, 0.24)',
        border: 'rgba(253, 186, 116, 0.34)',
        color: '#fdba74',
        node: <Sparkles size={size} aria-hidden="true" />,
      };
    case 'disney':
      return {
        bg: 'rgba(37, 99, 235, 0.26)',
        border: 'rgba(147, 197, 253, 0.34)',
        color: '#93c5fd',
        node: <Sparkles size={size} aria-hidden="true" />,
      };
    case 'clean':
    case 'cleaner':
    case 'limpar_tv':
      return {
        bg: 'linear-gradient(135deg, rgba(6, 182, 212, 0.34), rgba(16, 185, 129, 0.38))',
        border: 'rgba(52, 211, 153, 0.45)',
        color: '#6ee7b7',
        node: <ShieldCheck size={size} aria-hidden="true" />,
      };
    case 'tv':
      return {
        bg: 'rgba(12, 92, 171, 0.34)',
        border: 'rgba(147, 197, 253, 0.38)',
        color: '#93c5fd',
        node: <Tv size={size} aria-hidden="true" />,
      };
    case 'apps':
    case 'more_apps':
    case 'mais_apps':
    default:
      return {
        bg: 'rgba(56, 189, 248, 0.2)',
        border: 'rgba(125, 211, 252, 0.32)',
        color: '#7dd3fc',
        node: <Grid2X2 size={size} aria-hidden="true" />,
      };
  }
}

function getDuePillStyle(dueStatus: CustomerDueStatus) {
  if (dueStatus === 'OVERDUE') {
    return {
      bg: 'rgba(239, 68, 68, 0.24)',
      border: 'rgba(248, 113, 113, 0.48)',
      color: '#fecaca',
      iconColor: '#f87171',
    };
  }
  if (dueStatus === 'DUE_SOON') {
    return {
      bg: 'rgba(245, 158, 11, 0.22)',
      border: 'rgba(251, 191, 36, 0.48)',
      color: '#fde68a',
      iconColor: '#fbbf24',
    };
  }
  return {
    bg: 'rgba(16, 185, 129, 0.2)',
    border: 'rgba(52, 211, 153, 0.44)',
    color: '#d1fae5',
    iconColor: '#34d399',
  };
}

/**
 * Prévia 16:9 Cinema 4K & Obsidian Glass (espelho 1:1 da Launcher Android TV v4.0):
 * - Vinheta radial + scrim gradiente inteligente para contraste AA/AAA em qualquer papel de parede
 * - Top HUD flutuante com logo/marca, pílula de vencimento semântica, Smart VPN pulsante e relógio tabular-nums
 * - Palco assimétrico 62% / 38%: Hero cinematográfico + Carrossel com QR Code em zona branca generosa
 * - Dock inferior flutuante (Glass App Dock) com cápsulas coloridas por categoria e micro-etiquetas
 * - Tela cheia de Trava PIX / Vencimento Premium quando `locked={true}`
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
  dueStatus = 'OK',
  locked = false,
  lockMessage,
  lockAmountLabel = 'R$ 35,00',
  samplePixBrcode,
  resolvedLogoUrl,
  resolvedBannerUrl,
  resolvedHeroBannerUrl,
  resolvedBackgroundUrl,
  showHeroText,
  activeSlideIndex,
  onActiveSlideChange,
}) => {
  const theme = parseJsonSafe<LauncherThemeConfig>(profile?.theme ?? profile?.theme_json, {});
  const layout = parseJsonSafe<LauncherLayoutConfig>(profile?.layout ?? profile?.layout_json, {});

  const primaryColor = theme.primaryColor || theme.primary || '#0C5CAB';
  const accentColor = theme.accentColor || theme.accent || '#10b981';
  const bgColor = theme.backgroundColor || theme.background || '#05070d';
  const textColor = theme.textColor || theme.text || '#fafafa';
  const primaryBtnTextColor = getContrastTextColor(primaryColor);

  const cardRadius =
    theme.iconStyle === 'sharp'
      ? compact
        ? 8
        : 12
      : compact
        ? 12
        : 20;
  const dockRadius = theme.iconStyle === 'sharp' ? (compact ? 6 : 10) : compact ? 10 : 16;

  const brandName = profile?.display_brand?.trim() || 'NewLauncher TV';
  const buttonLabel = profile?.primary_button_label?.trim() || 'Assistir TV';
  const rawSupportWhatsapp =
    profile?.support_whatsapp?.trim() ||
    theme.support_whatsapp?.trim() ||
    profile?.support_contact?.trim() ||
    '';
  const supportWhatsapp = isRealWhatsapp(rawSupportWhatsapp) ? rawSupportWhatsapp : '';
  const realPixBrcode = isRealPix(samplePixBrcode) ? String(samplePixBrcode).trim() : null;
  const showDueDate =
    profile?.show_due_date_on_tv !== undefined
      ? profile.show_due_date_on_tv
      : theme.show_due_date_on_tv !== false;
  const showPix =
    profile?.show_pix_on_tv !== undefined
      ? profile.show_pix_on_tv
      : theme.show_pix_on_tv !== false;
  const autoOpenTvOnStart =
    profile?.auto_open_tv_on_start !== undefined
      ? profile.auto_open_tv_on_start
      : theme.auto_open_tv_on_start !== undefined
        ? theme.auto_open_tv_on_start
        : layout.auto_open_tv_on_start !== false;
  const rawAutoOpenDelay =
    profile?.auto_open_tv_delay_sec ??
    theme.auto_open_tv_delay_sec ??
    layout.auto_open_tv_delay_sec;
  const autoOpenTvDelaySec =
    rawAutoOpenDelay !== undefined &&
    rawAutoOpenDelay !== null &&
    Number.isFinite(Number(rawAutoOpenDelay))
      ? Math.min(10, Math.max(0, Math.round(Number(rawAutoOpenDelay))))
      : 3;
  const autoOpenPillLabel =
    autoOpenTvDelaySec === 0
      ? 'Entra direto na TV (imediato)'
      : `Entra direto na TV em ${autoOpenTvDelaySec}s`;
  const showBottomCards = profile?.show_common_apps_section !== false;
  const layoutMode = layout.mode || 'hero-cards';
  const showClock = layout.showClock !== false;
  const showNetworkBadge = layout.showNetworkBadge !== false;
  const announcement = layout.announcement?.trim();

  const logoSrc = resolvedLogoUrl || profile?.logo_url || null;
  const effectiveBgSrc =
    resolvedBackgroundUrl || profile?.background_url || DEFAULT_TV_BACKGROUND_URL;
  const heroBannersList = (profile?.hero_banners ?? theme.hero_banners ?? []).filter(
    (item) => item && item.enabled !== false,
  );
  const activeHeroBanner = heroBannersList[0] ?? null;
  const effectiveHeroSrc =
    resolvedHeroBannerUrl ||
    activeHeroBanner?.image_url ||
    resolvedBannerUrl ||
    profile?.banner_image_url ||
    DEFAULT_TV_HERO_BANNER_URL;
  const effectivePromoSrc =
    resolvedBannerUrl || profile?.banner_image_url || DEFAULT_TV_PROMO_BANNER_URL;
  const showHeroTextResolved =
    showHeroText !== undefined
      ? showHeroText
      : activeHeroBanner?.show_text !== undefined
        ? activeHeroBanner.show_text
        : profile?.show_hero_text !== undefined
          ? profile.show_hero_text
          : theme.show_hero_text !== undefined
            ? theme.show_hero_text
            : true;

  const rawSlides = profile?.carousel_slides ?? theme.carousel_slides;
  const activeSlides = useMemo<CarouselSlide[]>(() => {
    const base =
      Array.isArray(rawSlides) && rawSlides.length > 0
        ? rawSlides
        : buildDefaultCarouselSlides({
            whatsapp: supportWhatsapp,
            pixSampleBrcode: realPixBrcode,
            bannerTitle: profile?.banner_title,
            bannerSubtitle: profile?.banner_subtitle,
            bannerImageUrl: resolvedBannerUrl || profile?.banner_image_url,
            brandName,
            showPix,
          });
    const enabled = base.filter((s) => s.enabled !== false);
    const sanitized: CarouselSlide[] = [];
    for (const slide of enabled) {
      if (slide.type === 'WHATSAPP') {
        const candidateWaQr =
          buildWhatsappQrUrl(supportWhatsapp) ||
          (slide.qr_content &&
          !/5511999990000|11999990000/.test(slide.qr_content) &&
          slide.qr_content.trim()
            ? slide.qr_content.trim()
            : null);
        if (!candidateWaQr) continue;
        const safeSub = isRealWhatsapp(slide.subtitle)
          ? slide.subtitle
          : supportWhatsapp || '';
        sanitized.push({ ...slide, subtitle: safeSub, qr_content: candidateWaQr });
        continue;
      }
      if (slide.type === 'PIX') {
        const candidatePixQr =
          realPixBrcode || (isRealPix(slide.qr_content) ? String(slide.qr_content).trim() : null);
        if (!candidatePixQr) continue;
        sanitized.push({ ...slide, qr_content: candidatePixQr });
        continue;
      }
      const safeBannerQr =
        slide.qr_content && !/5511999990000|11999990000|NEWLAUNCHER/i.test(slide.qr_content)
          ? slide.qr_content
          : null;
      sanitized.push({ ...slide, qr_content: safeBannerQr });
    }
    if (sanitized.length > 0) return sanitized;
    return [
      {
        id: 'slide-welcome-brand',
        type: 'BANNER',
        badge: 'BOAS-VINDAS',
        title: brandName,
        subtitle: 'Configure seu WhatsApp e sua Chave PIX para ativar o QR Code na TV',
        image_url: resolvedBannerUrl || profile?.banner_image_url || null,
        show_text: true,
        qr_content: null,
        duration_sec: 8,
        enabled: true,
      },
    ];
  }, [
    rawSlides,
    supportWhatsapp,
    realPixBrcode,
    profile?.banner_title,
    profile?.banner_subtitle,
    profile?.banner_image_url,
    resolvedBannerUrl,
    brandName,
    showPix,
  ]);

  const [slideIdx, setSlideIdx] = useState(
    typeof activeSlideIndex === 'number' && Number.isFinite(activeSlideIndex)
      ? activeSlideIndex
      : 0,
  );

  useEffect(() => {
    if (typeof activeSlideIndex === 'number' && Number.isFinite(activeSlideIndex)) {
      setSlideIdx(activeSlideIndex);
    }
  }, [activeSlideIndex]);

  const safeSlideIdx =
    activeSlides.length > 0
      ? ((slideIdx % activeSlides.length) + activeSlides.length) % activeSlides.length
      : 0;
  const currentSlide = activeSlides[safeSlideIdx] ?? activeSlides[0];

  const goToSlide = (nextIndex: number) => {
    const wrapped =
      activeSlides.length > 0
        ? ((nextIndex % activeSlides.length) + activeSlides.length) % activeSlides.length
        : 0;
    setSlideIdx(wrapped);
    onActiveSlideChange?.(wrapped);
  };

  useEffect(() => {
    if (compact || locked || activeSlides.length <= 1) return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const ms = Math.max(3, currentSlide?.duration_sec || 8) * 1000;
    const timer = window.setInterval(() => {
      setSlideIdx((prev) => {
        const next = (prev + 1) % activeSlides.length;
        onActiveSlideChange?.(next);
        return next;
      });
    }, ms);
    return () => window.clearInterval(timer);
  }, [compact, locked, activeSlides.length, currentSlide?.duration_sec, safeSlideIdx, onActiveSlideChange]);

  const rawShortcuts = profile?.front_shortcuts ?? theme.front_shortcuts;
  const activeShortcuts = useMemo(() => {
    const list =
      Array.isArray(rawShortcuts) && rawShortcuts.length > 0
        ? rawShortcuts.filter((s) => s.enabled !== false)
        : [...DEFAULT_FRONT_SHORTCUTS];
    return (list.length > 0 ? list : [...DEFAULT_FRONT_SHORTCUTS]).slice(0, 4);
  }, [rawShortcuts]);

  const isConnected =
    vpnStatus === 'ACTIVE' || deviceStatus === 'ONLINE' || deviceStatus === 'PLAYING';
  const networkText =
    vpnStatus === 'ACTIVE'
      ? 'VPN Própria Ativa'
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

  const dueStyle = getDuePillStyle(dueStatus);

  const cleanCardStatus =
    cleanHealthStatus === 'FIRMWARE_RISK'
      ? { label: 'Risco Firmware', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.5)' }
      : cleanHealthStatus === 'ATTENTION'
        ? {
            label: remainingRiskCount > 0 ? `${remainingRiskCount} em risco` : 'Atenção',
            color: '#fcd34d',
            border: 'rgba(245, 158, 11, 0.5)',
          }
        : { label: 'Protegida', color: '#6ee7b7', border: 'rgba(16, 185, 129, 0.44)' };

  const slideExplicitlyCleared =
    Boolean(currentSlide) &&
    Object.prototype.hasOwnProperty.call(currentSlide, 'image_asset_id') &&
    currentSlide.image_asset_id === null &&
    !currentSlide.image_url;

  const slideBgUrl = currentSlide?.image_url
    ? currentSlide.image_url
    : currentSlide?.type === 'BANNER'
      ? slideExplicitlyCleared
        ? DEFAULT_TV_PROMO_BANNER_URL
        : effectivePromoSrc
      : effectivePromoSrc;

  const slideQrValue =
    currentSlide?.type === 'PIX'
      ? (isRealPix(currentSlide.qr_content) ? String(currentSlide.qr_content).trim() : null) ||
        realPixBrcode
      : currentSlide?.type === 'WHATSAPP'
        ? (currentSlide.qr_content &&
          !/5511999990000|11999990000/.test(currentSlide.qr_content)
            ? currentSlide.qr_content
            : null) || buildWhatsappQrUrl(supportWhatsapp)
        : currentSlide?.qr_content &&
            !/5511999990000|11999990000|NEWLAUNCHER/i.test(currentSlide.qr_content)
          ? currentSlide.qr_content
          : null;

  const lockQrValue = realPixBrcode || buildWhatsappQrUrl(supportWhatsapp);

  const stageGridTemplate =
    layoutMode === 'compact'
      ? 'minmax(0, 1fr)'
      : layoutMode === 'grid'
        ? 'minmax(0, 1fr) minmax(0, 1fr)'
        : 'minmax(0, 62fr) minmax(0, 38fr)';

  const slideShowText = currentSlide?.show_text !== false;
  const slideBadgeClean = slideShowText ? (currentSlide?.badge || '').trim() : '';
  const slideTitleClean = slideShowText ? (currentSlide?.title || '').trim() : '';
  const slideSubtitleClean = slideShowText ? (currentSlide?.subtitle || '').trim() : '';
  const showSlideSubtitle =
    Boolean(slideSubtitleClean) &&
    slideSubtitleClean.toLowerCase() !== slideTitleClean.toLowerCase();
  const hasSlideText = Boolean(slideBadgeClean || slideTitleClean || showSlideSubtitle);
  const isSlideImageOnly = !hasSlideText && !slideQrValue;

  const hasExplicitBannerTitle = typeof profile?.banner_title === 'string';
  const hasExplicitBannerSubtitle = typeof profile?.banner_subtitle === 'string';
  const explicitHeroTitle = hasExplicitBannerTitle ? profile.banner_title!.trim() : '';
  const explicitHeroSubtitle = hasExplicitBannerSubtitle ? profile.banner_subtitle!.trim() : '';
  const explicitEmptyHeroTexts =
    hasExplicitBannerTitle &&
    hasExplicitBannerSubtitle &&
    explicitHeroTitle === '' &&
    explicitHeroSubtitle === '';
  const shouldShowHeroTextBlock = showHeroTextResolved && !explicitEmptyHeroTexts;
  const heroRawTitle = deviceStatus === 'PLAYING' ? 'Reproduzindo Agora' : brandName;
  const slideTitleNorm = slideTitleClean.toLowerCase();
  const fallbackHeroTitle =
    slideTitleNorm && heroRawTitle.trim().toLowerCase() === slideTitleNorm
      ? `${brandName} · TV ao Vivo`
      : heroRawTitle;
  const heroTitle = !shouldShowHeroTextBlock
    ? ''
    : hasExplicitBannerTitle
      ? explicitHeroTitle
      : fallbackHeroTitle;
  const heroSubtitle = !shouldShowHeroTextBlock
    ? ''
    : hasExplicitBannerSubtitle
      ? explicitHeroSubtitle
      : 'Canais ao vivo, filmes e séries · 1 clique no controle';
  const isHeroImageOnly = !shouldShowHeroTextBlock;

  const announcementFooter =
    !isSlideImageOnly &&
    announcement &&
    announcement.toLowerCase() !== slideSubtitleClean.toLowerCase() &&
    announcement.toLowerCase() !== slideTitleClean.toLowerCase()
      ? announcement
      : '';

  return (
    <div style={{ width: '100%', maxWidth: '100%' }}>
      <div
        role="region"
        className={`nl-tv-frame ${compact ? 'nl-tv-frame-compact' : ''}`}
        data-testid="tv-launcher-preview-16x9"
        data-bg-src={effectiveBgSrc}
        data-hero-src={effectiveHeroSrc}
        data-promo-src={slideBgUrl}
        data-cinema-mode={locked ? 'locked' : 'home'}
        aria-label={`Prévia 16:9 Cinema 4K do launcher ${brandName}`}
        style={
          {
            backgroundColor: bgColor,
            backgroundImage: `url(${effectiveBgSrc})`,
            color: textColor,
            '--nl-tv-card-radius': `${cardRadius}px`,
            '--nl-tv-dock-radius': `${dockRadius}px`,
          } as React.CSSProperties
        }
      >
      <div className="nl-tv-frame-overlay" />

      <div className="nl-tv-content">
        {/* Top HUD Flutuante Cinema 4K */}
        <div className="nl-tv-hud">
          <div className="nl-tv-pill nl-tv-brand-pill">
            {logoSrc ? (
              <img
                src={logoSrc}
                alt={`Logo ${brandName}`}
                className="nl-tv-brand-logo"
              />
            ) : (
              <span
                className="nl-tv-brand-badge"
                style={{
                  background: `linear-gradient(135deg, ${primaryColor}, ${accentColor})`,
                  color: primaryBtnTextColor,
                  boxShadow: `0 2px 10px ${primaryColor}66`,
                }}
              >
                <Tv size={compact ? 10 : 13} aria-hidden="true" />
              </span>
            )}
            <strong className="nl-tv-brand-name">{brandName}</strong>
          </div>

          <div className="nl-tv-hud-right">
            {showDueDate ? (
              <span
                data-testid="tv-due-date-pill"
                data-due-status={dueStatus}
                className="nl-tv-pill nl-tv-hud-pill"
                style={{
                  background: dueStyle.bg,
                  borderColor: dueStyle.border,
                  color: dueStyle.color,
                  fontWeight: 600,
                }}
              >
                <Calendar size={compact ? 8 : 11} aria-hidden="true" style={{ color: dueStyle.iconColor, flexShrink: 0 }} />
                <span className="nl-tv-hud-pill-text">{dueDateLabel}</span>
              </span>
            ) : null}

            {showNetworkBadge ? (
              <span
                className="nl-tv-pill nl-tv-hud-pill"
                data-testid="tv-network-pill"
                style={{ color: '#f4f4f5' }}
              >
                <span
                  aria-hidden="true"
                  className={isConnected ? 'nl-tv-pulse-dot nl-tv-status-dot' : 'nl-tv-status-dot'}
                  style={{
                    background: networkDotColor,
                    boxShadow: isConnected ? `0 0 8px ${networkDotColor}` : 'none',
                  }}
                />
                <Wifi size={compact ? 8.5 : 11} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span className="nl-tv-hud-pill-text">{networkText}</span>
              </span>
            ) : null}

            {showClock ? (
              <span className="nl-tv-pill nl-tv-clock-pill">
                20:00
              </span>
            ) : null}
          </div>
        </div>

        {/* Estado de Trava PIX / Vencimento Premium em Tela Cheia */}
        {locked ? (
          <div
            data-testid="tv-lock-screen"
            className="nl-tv-glass-card nl-tv-lock-card"
            style={{
              background:
                'linear-gradient(140deg, rgba(12, 14, 22, 0.94) 0%, rgba(28, 12, 18, 0.92) 100%)',
              borderColor: 'rgba(248, 113, 113, 0.42)',
            }}
          >
            <div className="nl-tv-lock-info">
              <span className="nl-tv-lock-badge">
                <Lock size={compact ? 8 : 11} aria-hidden="true" />
                ACESSO SUSPENSO · VENCIMENTO
              </span>
              <div className="nl-tv-lock-title">
                {brandName} — Renove pelo PIX para liberar na hora
              </div>
              <div className="nl-tv-lock-desc">
                {lockMessage?.trim() ||
                  'Aponte a câmera do aplicativo do seu banco para o QR Code ao lado. Assim que o PIX for confirmado, sua TV destrava automaticamente.'}
              </div>
              <div className="nl-tv-lock-pills">
                <span
                  className="nl-tv-pill nl-tv-lock-pill"
                  style={{
                    borderColor: 'rgba(52, 211, 153, 0.45)',
                    color: '#a7f3d0',
                    fontWeight: 700,
                  }}
                >
                  Valor PIX: {lockAmountLabel} · Liberação automática
                </span>
                {supportWhatsapp ? (
                  <span
                    className="nl-tv-pill nl-tv-lock-pill"
                    style={{ color: '#e4e4e7' }}
                  >
                    <MessageSquare size={compact ? 8 : 10} aria-hidden="true" />
                    Suporte: {supportWhatsapp}
                  </span>
                ) : null}
              </div>
            </div>

            {lockQrValue ? (
              <div
                className={`nl-tv-qr-frame nl-tv-lock-qr ${compact ? 'nl-tv-qr-frame-compact' : ''}`}
                data-testid="tv-lock-qr-frame"
              >
                <QrCodeSvg
                  value={lockQrValue}
                  size={compact ? 48 : 108}
                  label={
                    realPixBrcode
                      ? 'QR Code PIX na tela de trava da Smart TV'
                      : 'QR Code WhatsApp de atendimento na tela de trava da Smart TV'
                  }
                />
              </div>
            ) : (
              <div
                data-testid="tv-lock-qr-unconfigured"
                style={{
                  padding: compact ? 8 : 14,
                  borderRadius: 12,
                  border: '1px dashed rgba(251, 191, 36, 0.5)',
                  background: 'rgba(245, 158, 11, 0.12)',
                  color: '#fde68a',
                  fontSize: compact ? 9 : 12,
                  lineHeight: 1.4,
                  textAlign: 'center',
                  maxWidth: compact ? 110 : 180,
                }}
              >
                Configure seu WhatsApp e sua Chave PIX para ativar o QR Code na TV
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Palco Assimétrico 62% / 38% */}
            <div
              className={`nl-tv-stage-62-38 ${compact ? 'nl-tv-stage-compact' : ''}`}
              style={{ gridTemplateColumns: stageGridTemplate }}
            >
              {/* Hero Cinematográfico (62%) */}
              <div
                className="nl-tv-tile nl-tv-glass-card nl-tv-hero-card"
                data-testid="tv-hero-card"
                data-hero-image-only={isHeroImageOnly ? 'true' : 'false'}
                style={{
                  backgroundImage: isHeroImageOnly
                    ? `linear-gradient(180deg, rgba(6, 9, 16, 0.02) 0%, rgba(6, 9, 16, 0.06) 62%, rgba(6, 9, 16, 0.42) 100%), url(${effectiveHeroSrc})`
                    : `linear-gradient(112deg, rgba(6, 9, 16, 0.88) 8%, rgba(6, 9, 16, 0.36) 56%, rgba(6, 9, 16, 0.72) 100%), url(${effectiveHeroSrc})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  border: `1px solid ${accentColor}88`,
                  boxShadow: `0 14px 36px rgba(0, 0, 0, 0.62), 0 0 24px ${primaryColor}33, inset 0 1px 0 rgba(255,255,255,0.16)`,
                }}
              >
                <div className="nl-tv-hero-top-row">
                  {shouldShowHeroTextBlock ? (
                    <span className="nl-tv-live-badge">
                      <span aria-hidden="true" className="nl-tv-pulse-dot nl-tv-live-dot" />
                      AO VIVO · HD
                    </span>
                  ) : (
                    <span />
                  )}
                  {autoOpenTvOnStart ? (
                    <span
                      className="nl-tv-auto-open-pill"
                      data-testid="tv-auto-open-pill"
                    >
                      {autoOpenPillLabel}
                    </span>
                  ) : null}
                </div>

                <div className="nl-tv-hero-bottom">
                  {heroTitle ? (
                    <div className="nl-tv-hero-title">
                      {heroTitle}
                    </div>
                  ) : null}

                  {heroSubtitle ? (
                    <div className="nl-tv-hero-pkg">
                      {heroSubtitle}
                    </div>
                  ) : null}

                  <div
                    className="nl-tv-hero-cta"
                    style={{
                      background: primaryColor,
                      color: primaryBtnTextColor,
                      boxShadow: `0 6px 20px ${primaryColor}77, 0 2px 10px rgba(0, 0, 0, 0.45)`,
                    }}
                  >
                    <Play size={compact ? 9 : 12} fill={primaryBtnTextColor} aria-hidden="true" />
                    {buttonLabel}
                  </div>
                </div>
              </div>

              {/* Cartão Lateral Carrossel & QR Code Centralizado (38%) */}
              {layoutMode !== 'compact' && currentSlide ? (
                <div
                  className="nl-tv-tile nl-tv-glass-card nl-tv-carousel-card"
                  data-testid="tv-carousel-card"
                  data-slide-image-only={isSlideImageOnly ? 'true' : 'false'}
                  data-slide-bg={slideBgUrl}
                  style={{
                    backgroundImage: isSlideImageOnly
                      ? `url(${slideBgUrl})`
                      : `linear-gradient(160deg, rgba(10, 13, 22, 0.88) 12%, rgba(10, 13, 22, 0.68) 54%, rgba(10, 13, 22, 0.94) 100%), url(${slideBgUrl})`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    borderColor:
                      currentSlide.type === 'PIX'
                        ? 'rgba(52, 211, 153, 0.4)'
                        : 'rgba(255, 255, 255, 0.14)',
                  }}
                >
                  {slideBadgeClean || slideTitleClean ? (
                    <div className="nl-tv-carousel-header">
                      {slideBadgeClean ? (
                        <span
                          className="nl-tv-carousel-badge"
                          style={{
                            color: currentSlide.type === 'PIX' ? '#6ee7b7' : '#fde68a',
                          }}
                        >
                          {currentSlide.type === 'PIX' ? (
                            <QrCode size={compact ? 8 : 10} aria-hidden="true" />
                          ) : null}
                          {slideBadgeClean}
                        </span>
                      ) : null}
                      {slideTitleClean ? (
                        <div className="nl-tv-carousel-title">
                          {slideTitleClean}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {slideQrValue || showSlideSubtitle ? (
                    <div className="nl-tv-carousel-body">
                      {slideQrValue ? (
                        <div
                          className={`nl-tv-qr-frame nl-tv-carousel-qr ${compact ? 'nl-tv-qr-frame-compact' : ''}`}
                          data-testid="tv-carousel-qr-frame"
                        >
                          <QrCodeSvg
                            value={slideQrValue}
                            size={compact ? 36 : 74}
                            label={`QR Code ${slideBadgeClean || currentSlide.type}`}
                          />
                        </div>
                      ) : null}

                      {showSlideSubtitle ? (
                        <div className="nl-tv-carousel-subtitle">
                          {slideSubtitleClean}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="nl-tv-carousel-body" aria-hidden="true" />
                  )}

                  <div className="nl-tv-carousel-footer">
                    {activeSlides.length > 1 ? (
                      <div className="nl-tv-carousel-controls">
                        {interactiveCarousel ? (
                          <button
                            type="button"
                            className="nl-tv-carousel-nav-btn"
                            aria-label="Slide anterior do carrossel"
                            onClick={() => goToSlide(safeSlideIdx - 1)}
                          >
                            <ChevronLeft size={12} aria-hidden="true" />
                          </button>
                        ) : null}

                        {activeSlides.map((s, idx) => (
                          <span
                            key={s.id}
                            aria-hidden="true"
                            className="nl-tv-carousel-dot"
                            style={{
                              width: idx === safeSlideIdx ? 14 : 5,
                              background:
                                idx === safeSlideIdx ? '#34d399' : 'rgba(255, 255, 255, 0.28)',
                            }}
                          />
                        ))}

                        {interactiveCarousel ? (
                          <button
                            type="button"
                            className="nl-tv-carousel-nav-btn"
                            aria-label="Próximo slide do carrossel"
                            onClick={() => goToSlide(safeSlideIdx + 1)}
                          >
                            <ChevronRight size={12} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <span />
                    )}

                    {announcementFooter ? (
                      <span className="nl-tv-carousel-footer-text">
                        {announcementFooter}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Dock Inferior Flutuante (Glass App Dock) */}
            {showBottomCards ? (
              <div
                className="nl-tv-dock"
                data-testid="tv-front-shortcuts"
                style={{
                  gridTemplateColumns: `repeat(${activeShortcuts.length}, minmax(0, 1fr))`,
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
                      className="nl-tv-tile nl-tv-dock-item"
                      style={{
                        background: isClean
                          ? 'linear-gradient(135deg, rgba(6, 182, 212, 0.16), rgba(16, 185, 129, 0.16))'
                          : 'rgba(255, 255, 255, 0.045)',
                        border: isClean
                          ? `1px solid ${cleanCardStatus.border}`
                          : '1px solid rgba(255, 255, 255, 0.1)',
                      }}
                    >
                      <span
                        className="nl-tv-dock-icon"
                        style={{
                          background: iconMeta.bg,
                          border: `1px solid ${iconMeta.border}`,
                          color: iconMeta.color,
                        }}
                      >
                        {iconMeta.node}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="nl-tv-dock-label">
                          {shortcut.label}
                        </div>
                        <div
                          className="nl-tv-dock-sub"
                          style={{
                            color: isClean ? cleanCardStatus.color : '#a1a1aa',
                            fontWeight: isClean ? 600 : 500,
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
              <div style={{ fontSize: compact ? 8 : 10.5, opacity: 0.8 }}>
                Modo TV focado {supportWhatsapp ? `• Suporte: ${supportWhatsapp}` : ''}
              </div>
            )}
          </>
        )}
      </div>
    </div>

      {interactiveCarousel && !compact && !locked && activeSlides.length > 1 ? (
        <div
          data-testid="tv-preview-banner-pills"
          role="group"
          aria-label="Escolher banner exibido na prévia"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            marginTop: 8,
          }}
        >
          {activeSlides.map((s, idx) => {
            const isCurrent = idx === safeSlideIdx;
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`tv-preview-banner-pill-${idx + 1}`}
                aria-pressed={isCurrent}
                className={`nl-btn nl-btn-sm ${isCurrent ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                style={{ padding: '0 10px', fontSize: 12 }}
                onClick={() => goToSlide(idx)}
              >
                Banner {idx + 1}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
