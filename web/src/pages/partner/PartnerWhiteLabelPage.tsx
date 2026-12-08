import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  History,
  Image as ImageIcon,
  Images,
  Lock,
  Megaphone,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Tv,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  apiClient,
  ApiClientError,
  isUpgradeRequiredError,
  suggestUpgradeItemFromError,
} from '../../api/client';
import { emitQuotasUpdated } from '../../components/PartnerQuotaBar';
import {
  DEFAULT_FRONT_SHORTCUTS,
  TvLauncherPreview16x9,
  buildDefaultCarouselSlides,
  buildWhatsappQrUrl,
  canonicalizeFrontShortcut,
  isRealPix,
  isRealWhatsapp,
} from '../../components/TvLauncherPreview16x9';
import { UpgradePixModal } from '../../components/UpgradePixModal';
import {
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Modal,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../../components/ui';
import type {
  ApplicationItem,
  BrandingAssetItem,
  CarouselSlide,
  CarouselSlideType,
  CustomerDueStatus,
  DeviceItem,
  FrontShortcutItem,
  HeroBannerItem,
  LauncherLayoutConfig,
  LauncherProfile,
  LauncherThemeConfig,
  PartnerQuotaSummary,
  UpgradeItemCode,
  WhiteLabelPreviewCostResponse,
} from '../../types/api';
import { formatDateTime, parseJsonSafe } from '../../utils/format';

type WhiteLabelTab = 'identidade' | 'banners' | 'comportamento' | 'avancado';

const FRONT_APP_CATALOG: readonly FrontShortcutItem[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    subtitle: 'Internet direta',
    package_name: 'com.google.android.youtube.tv',
    icon_type: 'youtube',
    enabled: true,
  },
  {
    id: 'netflix',
    label: 'Netflix',
    subtitle: 'Internet direta',
    package_name: 'com.netflix.ninja',
    icon_type: 'netflix',
    enabled: false,
  },
  {
    id: 'prime',
    label: 'Prime Video',
    subtitle: 'Internet direta',
    package_name: 'com.amazon.amazonvideo.livingroom',
    icon_type: 'prime',
    enabled: false,
  },
  {
    id: 'globoplay',
    label: 'Globoplay',
    subtitle: 'Internet direta',
    package_name: 'com.globo.globotv',
    icon_type: 'globoplay',
    enabled: false,
  },
  {
    id: 'disney',
    label: 'Disney+',
    subtitle: 'Internet direta',
    package_name: 'com.disney.disneyplus',
    icon_type: 'disney',
    enabled: false,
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

const PRIMARY_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#0C5CAB', name: 'Azul Safira' },
  { hex: '#1d4ed8', name: 'Azul Royal' },
  { hex: '#7c3aed', name: 'Roxo Cinema' },
  { hex: '#e11d48', name: 'Vermelho Rubi' },
  { hex: '#059669', name: 'Verde Esmeralda' },
  { hex: '#d97706', name: 'Âmbar Dourado' },
  { hex: '#0284c7', name: 'Azul Celeste' },
  { hex: '#0f766e', name: 'Verde Petróleo' },
];

const ACCENT_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#10b981', name: 'Verde Esmeralda' },
  { hex: '#0C5CAB', name: 'Azul Safira' },
  { hex: '#7c3aed', name: 'Roxo Cinema' },
  { hex: '#f43f5e', name: 'Coral Vivo' },
  { hex: '#f59e0b', name: 'Dourado' },
  { hex: '#14b8a6', name: 'Turquesa' },
];

const BACKGROUND_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#09090b', name: 'Preto Cinema' },
  { hex: '#0b1120', name: 'Azul Noite' },
  { hex: '#111827', name: 'Grafite Escuro' },
  { hex: '#18181b', name: 'Chumbo' },
  { hex: '#1c1917', name: 'Escuro Quente' },
];

const BROADCAST_TEMPLATES: ReadonlyArray<{
  label: string;
  title: string;
  body: string;
  qrMode: 'WHATSAPP' | 'PIX' | 'NONE';
}> = [
  {
    label: 'Lembrete de vencimento',
    title: 'Lembrete da sua mensalidade',
    body: 'Olá! Sua mensalidade da TV está próxima do vencimento. Escaneie o QR Code na tela para renovar rapidinho pelo PIX e continuar assistindo sem interrupção.',
    qrMode: 'PIX',
  },
  {
    label: 'Aviso rápido',
    title: 'Aviso importante do suporte',
    body: 'Estamos atualizando nossos canais para deixar sua TV ainda mais rápida e estável. Qualquer dúvida, fale com a gente no WhatsApp.',
    qrMode: 'WHATSAPP',
  },
  {
    label: 'Promoção',
    title: 'Promoção Indique e Ganhe!',
    body: 'Indique um amigo para instalar a TV e ganhe desconto especial na sua próxima mensalidade. Fale no nosso WhatsApp!',
    qrMode: 'WHATSAPP',
  },
];

function formatProfileScopeLabel(scopeValue?: string): string {
  if (scopeValue === 'GROUP') return 'Grupo específico';
  if (scopeValue === 'DEVICE') return '1 TV Box';
  return 'Todas as suas TVs';
}

function formatSlideTypeLabel(slideType: CarouselSlideType): string {
  if (slideType === 'PIX') return 'PIX';
  if (slideType === 'WHATSAPP') return 'WhatsApp';
  return 'Banner';
}

const MAX_CAROUSEL_SLIDES = 6;

export const PartnerWhiteLabelPage: React.FC = () => {
  const inRouter = useInRouterContext();
  const waInputRef = useRef<HTMLInputElement | null>(null);
  const mainFileInputRefs = useRef<Record<'LOGO' | 'BANNER' | 'BACKGROUND', HTMLInputElement | null>>({
    LOGO: null,
    BANNER: null,
    BACKGROUND: null,
  });
  const slideFileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [activeTab, setActiveTab] = useState<WhiteLabelTab>('identidade');
  const [selectedSlideId, setSelectedSlideId] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<LauncherProfile[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [partnerAssets, setPartnerAssets] = useState<BrandingAssetItem[]>([]);
  const [samplePixBrcode, setSamplePixBrcode] = useState<string | null>(null);
  const [savedPixKey, setSavedPixKey] = useState<string>('');
  const [savedPixWhatsapp, setSavedPixWhatsapp] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<string | null>(null);
  const [uploadingSlideId, setUploadingSlideId] = useState<string | null>(null);
  const [galleryPickerTarget, setGalleryPickerTarget] = useState<string | null>(null);
  const [activePreviewSlideIdx, setActivePreviewSlideIdx] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [quotas, setQuotas] = useState<PartnerQuotaSummary | null>(null);

  // Modal de envio de mensagem em massa para todas as TVs
  const [broadcastModalOpen, setBroadcastModalOpen] = useState(false);
  const [broadcastTitle, setBroadcastTitle] = useState(BROADCAST_TEMPLATES[0].title);
  const [broadcastBody, setBroadcastBody] = useState(BROADCAST_TEMPLATES[0].body);
  const [broadcastQrMode, setBroadcastQrMode] = useState<'WHATSAPP' | 'PIX' | 'NONE'>(
    BROADCAST_TEMPLATES[0].qrMode,
  );
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // Controles de visualização da Prévia 16:9 (Normal vs Trava PIX + Semântica de Vencimento)
  const [previewLocked, setPreviewLocked] = useState(false);
  const [previewDueStatus, setPreviewDueStatus] = useState<CustomerDueStatus>('OK');

  // Blindagem #2: Modal de confirmação antes de debitar cota grátis ou crédito + Modal PIX Upgrade
  const [confirmPublish, setConfirmPublish] = useState<{
    cost: WhiteLabelPreviewCostResponse;
    asNewVersion: boolean;
    payload: Record<string, unknown>;
  } | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{
    open: boolean;
    reason?: string;
    defaultItemCode: UpgradeItemCode;
  }>({ open: false, defaultItemCode: 'CHANGE_CREDITS_1' });

  // Estado semi-preenchido do Editor White Label v4.3
  const [editingId, setEditingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('Perfil Padrão Smart TV');
  const [scope, setScope] = useState<'TENANT_DEFAULT' | 'GROUP' | 'DEVICE'>('TENANT_DEFAULT');
  const [targetId, setTargetId] = useState('');
  const [displayBrand, setDisplayBrand] = useState('Minha TV Premium');
  const [primaryButtonLabel, setPrimaryButtonLabel] = useState('Assistir TV');
  const [tvAppPackage, setTvAppPackage] = useState('');
  const [customTvPackageMode, setCustomTvPackageMode] = useState(false);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [showHeroText, setShowHeroText] = useState(true);
  const [supportWhatsapp, setSupportWhatsapp] = useState('');
  const [showDueDateOnTv, setShowDueDateOnTv] = useState(true);
  const [showPixOnTv, setShowPixOnTv] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [showCommonApps, setShowCommonApps] = useState(true);

  // Limpar TV Turbo v4.1 (Zero-Root & Anti-Vírus)
  const [cleanerKeepStandardStreaming, setCleanerKeepStandardStreaming] = useState(true);
  const [cleanerAutoBoostOnTvLaunch, setCleanerAutoBoostOnTvLaunch] = useState(true);
  const [cleanerAutoBoostOnBoot, setCleanerAutoBoostOnBoot] = useState(true);

  // Abertura Direta na TV v4.3 (Modo Fácil no Controle Remoto)
  const [autoOpenTvOnStart, setAutoOpenTvOnStart] = useState(true);
  const [autoOpenTvDelaySec, setAutoOpenTvDelaySec] = useState<number>(3);

  // Apps da Frente clicáveis + Carrossel de 1 a 6 slides
  const [frontShortcuts, setFrontShortcuts] = useState<FrontShortcutItem[]>(() => [
    ...DEFAULT_FRONT_SHORTCUTS,
  ]);
  const [carouselSlides, setCarouselSlides] = useState<CarouselSlide[]>(() =>
    buildDefaultCarouselSlides({ whatsapp: '', showPix: true }),
  );

  // Tema visual
  const [primaryColor, setPrimaryColor] = useState('#0C5CAB');
  const [accentColor, setAccentColor] = useState('#10b981');
  const [backgroundColor, setBackgroundColor] = useState('#09090b');
  const [surfaceColor, setSurfaceColor] = useState('#18181b');
  const [textColor, setTextColor] = useState('#fafafa');
  const [iconStyle, setIconStyle] = useState<'rounded' | 'sharp' | 'glass'>('rounded');
  const [layoutMode, setLayoutMode] = useState<'hero-cards' | 'grid' | 'compact'>('hero-cards');
  const [showClock, setShowClock] = useState(true);
  const [showNetworkBadge, setShowNetworkBadge] = useState(true);

  // Assets privados com URL assinada
  const [logoAssetId, setLogoAssetId] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [bannerAssetId, setBannerAssetId] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [bgAssetId, setBgAssetId] = useState<string | null>(null);
  const [bgUrl, setBgUrl] = useState<string | null>(null);

  const hydrateFromProfile = useCallback(
    (p: LauncherProfile, brcode?: string | null, pixWhatsapp?: string | null) => {
      const theme = parseJsonSafe<LauncherThemeConfig>(p.theme ?? p.theme_json, {});
      const layout = parseJsonSafe<LauncherLayoutConfig>(p.layout ?? p.layout_json, {});

      setEditingId(p.id);
      setProfileName(p.name || 'Tema Padrão da TV');
      setScope(p.scope || 'TENANT_DEFAULT');
      setTargetId(p.target_id || '');
      setDisplayBrand(p.display_brand || '');
      setPrimaryButtonLabel(p.primary_button_label || 'Assistir TV');
      setTvAppPackage(p.tv_app_package || '');
      // Preserva "" (vazio explícito) sem nunca recolocar texto automático indesejado
      setBannerTitle(
        typeof p.banner_title === 'string'
          ? p.banner_title
          : p.display_brand || 'Minha TV Premium',
      );
      setBannerSubtitle(
        typeof p.banner_subtitle === 'string'
          ? p.banner_subtitle
          : 'Canais ao vivo, filmes e séries',
      );
      setShowHeroText(
        typeof p.show_hero_text === 'boolean'
          ? p.show_hero_text
          : typeof theme.show_hero_text === 'boolean'
            ? theme.show_hero_text
            : true,
      );
      const rawWa = p.support_whatsapp || theme.support_whatsapp || p.support_contact || pixWhatsapp || '';
      const wa = isRealWhatsapp(rawWa) ? rawWa.trim() : '';
      setSupportWhatsapp(wa);
      setShowDueDateOnTv(
        p.show_due_date_on_tv !== undefined
          ? p.show_due_date_on_tv
          : theme.show_due_date_on_tv !== false,
      );
      const pixOn =
        p.show_pix_on_tv !== undefined ? p.show_pix_on_tv : theme.show_pix_on_tv !== false;
      setShowPixOnTv(pixOn);
      setShowCommonApps(p.show_common_apps_section !== false);
      setCleanerKeepStandardStreaming(
        p.cleaner_keep_standard_streaming !== undefined
          ? p.cleaner_keep_standard_streaming
          : theme.cleaner_keep_standard_streaming !== false,
      );
      setCleanerAutoBoostOnTvLaunch(
        p.cleaner_auto_boost_on_tv_launch !== undefined
          ? p.cleaner_auto_boost_on_tv_launch
          : theme.cleaner_auto_boost_on_tv_launch !== false,
      );
      setCleanerAutoBoostOnBoot(
        p.cleaner_auto_boost_on_boot !== undefined
          ? p.cleaner_auto_boost_on_boot
          : theme.cleaner_auto_boost_on_boot !== false,
      );
      setAutoOpenTvOnStart(
        p.auto_open_tv_on_start !== undefined
          ? p.auto_open_tv_on_start
          : theme.auto_open_tv_on_start !== undefined
            ? theme.auto_open_tv_on_start
            : layout.auto_open_tv_on_start !== false,
      );
      const hydratedAutoOpenDelay =
        p.auto_open_tv_delay_sec ?? theme.auto_open_tv_delay_sec ?? layout.auto_open_tv_delay_sec;
      setAutoOpenTvDelaySec(
        hydratedAutoOpenDelay !== undefined &&
          hydratedAutoOpenDelay !== null &&
          Number.isFinite(Number(hydratedAutoOpenDelay))
          ? Math.min(10, Math.max(0, Math.round(Number(hydratedAutoOpenDelay))))
          : 3,
      );
      setPrimaryColor(theme.primaryColor || theme.primary || '#0C5CAB');
      setAccentColor(theme.accentColor || theme.accent || '#10b981');
      setBackgroundColor(theme.backgroundColor || theme.background || '#09090b');
      setSurfaceColor(theme.surfaceColor || theme.surface || '#18181b');
      setTextColor(theme.textColor || theme.text || '#fafafa');
      setIconStyle(theme.iconStyle || 'rounded');
      setLayoutMode(layout.mode || 'hero-cards');
      setShowClock(layout.showClock !== false);
      setShowNetworkBadge(layout.showNetworkBadge !== false);
      setAnnouncement(layout.announcement || '');
      setLogoAssetId(p.logo_asset_id ?? null);
      setLogoUrl(p.logo_url ?? null);
      setBannerAssetId(p.banner_image_asset_id ?? null);
      setBannerUrl(p.banner_image_url ?? null);
      setBgAssetId(p.background_asset_id ?? null);
      setBgUrl(p.background_url ?? null);

      const savedSlides = p.carousel_slides ?? theme.carousel_slides;
      if (Array.isArray(savedSlides) && savedSlides.length > 0) {
        const nextSlides = savedSlides.map((s) => ({
          ...s,
          badge: typeof s.badge === 'string' ? s.badge : '',
          title: typeof s.title === 'string' ? s.title : '',
          subtitle: typeof s.subtitle === 'string' ? s.subtitle : '',
          show_text: typeof s.show_text === 'boolean' ? s.show_text : true,
        }));
        setCarouselSlides(nextSlides);
        setSelectedSlideId(nextSlides[0]?.id ?? null);
      } else {
        const defaultSlides = buildDefaultCarouselSlides({
          whatsapp: wa,
          pixSampleBrcode: brcode,
          bannerTitle: p.banner_title,
          bannerSubtitle: p.banner_subtitle,
          bannerImageUrl: p.banner_image_url,
          brandName: p.display_brand,
          showPix: pixOn,
        });
        setCarouselSlides(defaultSlides);
        setSelectedSlideId(defaultSlides[0]?.id ?? null);
      }

      const savedShortcuts = p.front_shortcuts ?? theme.front_shortcuts;
      if (Array.isArray(savedShortcuts) && savedShortcuts.length > 0) {
        setFrontShortcuts(savedShortcuts.map(canonicalizeFrontShortcut));
      } else {
        setFrontShortcuts([...DEFAULT_FRONT_SHORTCUTS]);
      }
    },
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profs, devs, appList, pixCfg, quotaRes, assetList] = await Promise.all([
        apiClient.getPartnerProfiles(true),
        apiClient.getPartnerDevices().catch(() => []),
        apiClient.getPartnerApplications().catch(() => []),
        apiClient.getPartnerPixConfig().catch(() => null),
        apiClient.getPartnerQuotas().catch(() => null),
        apiClient.getPartnerAssets().catch(() => []),
      ]);
      setProfiles(profs);
      setDevices(devs);
      setApps(appList);
      setPartnerAssets(assetList);
      setSamplePixBrcode(isRealPix(pixCfg?.sample_brcode) ? pixCfg?.sample_brcode ?? null : null);
      setSavedPixKey(pixCfg?.pix_key ?? '');
      setSavedPixWhatsapp(pixCfg?.support_whatsapp ?? '');
      if (quotaRes) setQuotas(quotaRes);
      const active = profs.find((p) => p.is_active) ?? profs[0];
      if (active) {
        hydrateFromProfile(active, pixCfg?.sample_brcode ?? null, pixCfg?.support_whatsapp ?? null);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar perfis da TV.');
    } finally {
      setLoading(false);
    }
  }, [hydrateFromProfile]);

  useEffect(() => {
    void load();
  }, [load]);

  // Catálogo visual clicável de Apps da Frente (apps conhecidos + APKs cadastrados pelo revendedor)
  const availableFrontApps = useMemo<FrontShortcutItem[]>(() => {
    const map = new Map<string, FrontShortcutItem>();
    for (const item of FRONT_APP_CATALOG) {
      map.set(item.package_name, item);
    }
    for (const app of apps) {
      if (!map.has(app.package_name)) {
        map.set(app.package_name, {
          id: `app-${app.id}`,
          label: app.name,
          subtitle: 'Seu aplicativo',
          package_name: app.package_name,
          icon_type: 'tv',
          enabled: false,
        });
      }
    }
    return Array.from(map.values());
  }, [apps]);

  const toggleFrontShortcut = (candidate: FrontShortcutItem) => {
    setFrontShortcuts((prev) => {
      const exists = prev.find((s) => s.package_name === candidate.package_name);
      if (exists) {
        const remaining = prev.filter((s) => s.package_name !== candidate.package_name);
        return remaining.length > 0 ? remaining : prev;
      }
      if (prev.length >= 4) {
        return [...prev.slice(0, 3), { ...candidate, enabled: true }];
      }
      return [...prev, { ...candidate, enabled: true }];
    });
  };

  // Índice seguro do banner atualmente selecionado na barra seletora
  const activeSlideIdx = useMemo(() => {
    if (carouselSlides.length === 0) return -1;
    if (!selectedSlideId) return 0;
    const found = carouselSlides.findIndex((s) => s.id === selectedSlideId);
    return found >= 0 ? found : 0;
  }, [carouselSlides, selectedSlideId]);

  const activeSlide = activeSlideIdx >= 0 ? carouselSlides[activeSlideIdx] : null;

  // Gerenciamento livre dos Banners da TV (até 6 banners — Banner 1, 2, 3, 4...)
  const updateSlide = (id: string, patch: Partial<CarouselSlide>) => {
    setCarouselSlides((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const moveSlide = (index: number, direction: -1 | 1) => {
    setCarouselSlides((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const resolvedSlides = useMemo(
    () =>
      carouselSlides.map((slide) => {
        const showText = slide.show_text !== false;
        if (slide.type === 'WHATSAPP') {
          return { ...slide, show_text: showText, qr_content: buildWhatsappQrUrl(supportWhatsapp) };
        }
        if (slide.type === 'PIX') {
          const validPixQr = isRealPix(samplePixBrcode)
            ? samplePixBrcode
            : isRealPix(slide.qr_content)
              ? slide.qr_content
              : null;
          return { ...slide, show_text: showText, qr_content: validPixQr };
        }
        return { ...slide, show_text: showText };
      }),
    [carouselSlides, supportWhatsapp, samplePixBrcode],
  );

  const computeVisibleSlideIds = useCallback(
    (slides: CarouselSlide[]) => {
      const enabled = slides.filter((s) => s.enabled !== false);
      const visible: string[] = [];
      for (const slide of enabled) {
        if (slide.type === 'WHATSAPP') {
          const hasWa =
            Boolean(buildWhatsappQrUrl(supportWhatsapp)) ||
            Boolean(
              slide.qr_content &&
                !/5511999990000|11999990000/.test(slide.qr_content) &&
                slide.qr_content.trim(),
            );
          if (!hasWa) continue;
        }
        if (slide.type === 'PIX') {
          const hasPix = isRealPix(samplePixBrcode) || isRealPix(slide.qr_content);
          if (!hasPix) continue;
        }
        visible.push(slide.id);
      }
      return visible;
    },
    [supportWhatsapp, samplePixBrcode],
  );

  const focusSlideInPreview = useCallback(
    (slideId: string, overrideSlides?: CarouselSlide[]) => {
      setPreviewLocked(false);
      const ids = computeVisibleSlideIds(overrideSlides ?? resolvedSlides);
      const previewPos = ids.indexOf(slideId);
      if (previewPos >= 0) {
        setActivePreviewSlideIdx(previewPos);
      }
    },
    [computeVisibleSlideIds, resolvedSlides],
  );

  const addCarouselSlide = () => {
    if (carouselSlides.length >= MAX_CAROUSEL_SLIDES) return;
    const num = carouselSlides.length + 1;
    const newSlide: CarouselSlide = {
      id: `slide-${Date.now()}-${num}`,
      type: 'BANNER',
      badge: '',
      title: '',
      subtitle: '',
      image_asset_id: null,
      image_url: null,
      show_text: true,
      duration_sec: 8,
      enabled: true,
    };
    const nextSlides = [...carouselSlides, newSlide];
    setCarouselSlides(nextSlides);
    setSelectedSlideId(newSlide.id);
    focusSlideInPreview(newSlide.id, [...resolvedSlides, newSlide]);
  };

  const removeCarouselSlide = (id: string) => {
    setCarouselSlides((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      const next = prev.filter((s) => s.id !== id);
      if (selectedSlideId === id) {
        const fallback = next[Math.min(Math.max(idx, 0), next.length - 1)] ?? null;
        setSelectedSlideId(fallback ? fallback.id : null);
      }
      return next;
    });
    if (galleryPickerTarget === `slide:${id}`) {
      setGalleryPickerTarget(null);
    }
  };

  const setupFourBanners = () => {
    const hasRealWa = Boolean(buildWhatsappQrUrl(supportWhatsapp));
    const hasRealPixNow = isRealPix(samplePixBrcode);
    const next: CarouselSlide[] = carouselSlides.map((s) => {
      if (s.type === 'WHATSAPP' && !hasRealWa && !s.image_url) {
        return { ...s, type: 'BANNER', badge: '', title: '', subtitle: '', show_text: false };
      }
      if (s.type === 'PIX' && !hasRealPixNow && !s.image_url) {
        return { ...s, type: 'BANNER', badge: '', title: '', subtitle: '', show_text: false };
      }
      return s;
    });
    const now = Date.now();
    while (next.length < 4) {
      const num = next.length + 1;
      next.push({
        id: `slide-banner-${now}-${num}`,
        type: 'BANNER',
        badge: '',
        title: '',
        subtitle: '',
        image_asset_id: null,
        image_url: null,
        show_text: false,
        duration_sec: 8,
        enabled: true,
      });
    }
    setCarouselSlides(next);
    setSelectedSlideId(next[0]?.id ?? null);
    setActivePreviewSlideIdx(0);
    setFeedback('4 Banners prontos! Escolha o Banner 1, 2, 3 ou 4 acima para enviar a imagem de cada um.');
  };

  const upsertPartnerAsset = (asset: BrandingAssetItem) => {
    setPartnerAssets((prev) => [asset, ...prev.filter((item) => item.id !== asset.id)]);
  };

  const handleAssetUpload = async (
    kind: 'LOGO' | 'BANNER' | 'BACKGROUND',
    file: File | null,
  ) => {
    if (!file) return;
    setUploadingKind(kind);
    setError(null);
    try {
      const res = await apiClient.uploadPartnerAsset(kind, file);
      const resolvedUrl =
        res.signed_url ||
        res.url ||
        (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null);
      upsertPartnerAsset({ ...res, signed_url: resolvedUrl ?? undefined, url: resolvedUrl ?? undefined });
      if (kind === 'LOGO') {
        setLogoAssetId(res.id);
        setLogoUrl(resolvedUrl);
      } else if (kind === 'BANNER') {
        setBannerAssetId(res.id);
        setBannerUrl(resolvedUrl);
      } else {
        setBgAssetId(res.id);
        setBgUrl(resolvedUrl);
      }
      setFeedback('Imagem enviada com sucesso! Clique em Publicar nas TVs quando quiser aplicar.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao enviar imagem. Tente novamente.');
    } finally {
      setUploadingKind(null);
    }
  };

  const applyImageToSlide = (
    slideId: string,
    imageAssetId: string,
    resolvedUrl: string | null,
  ) => {
    const hasRealWa = Boolean(buildWhatsappQrUrl(supportWhatsapp));
    const hasRealPixNow = isRealPix(samplePixBrcode);
    const nextSlides = resolvedSlides.map((s) => {
      if (s.id !== slideId) return s;
      const shouldConvertToBanner =
        (s.type === 'WHATSAPP' && !hasRealWa) || (s.type === 'PIX' && !hasRealPixNow);
      return {
        ...s,
        ...(shouldConvertToBanner ? { type: 'BANNER' as const } : {}),
        image_asset_id: imageAssetId,
        image_url: resolvedUrl,
        enabled: true,
      };
    });
    setCarouselSlides((prev) =>
      prev.map((s) => {
        if (s.id !== slideId) return s;
        const shouldConvertToBanner =
          (s.type === 'WHATSAPP' && !hasRealWa) || (s.type === 'PIX' && !hasRealPixNow);
        return {
          ...s,
          ...(shouldConvertToBanner ? { type: 'BANNER' as const } : {}),
          image_asset_id: imageAssetId,
          image_url: resolvedUrl,
          enabled: true,
        };
      }),
    );
    focusSlideInPreview(slideId, nextSlides);
  };

  const handleSlideImageUpload = async (
    slideId: string,
    slideNumber: number,
    file: File | null,
  ) => {
    if (!file) return;
    setUploadingSlideId(slideId);
    setError(null);
    try {
      const res = await apiClient.uploadPartnerAsset('BANNER', file);
      const resolvedUrl =
        res.signed_url ||
        res.url ||
        (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null);
      upsertPartnerAsset({ ...res, signed_url: resolvedUrl ?? undefined, url: resolvedUrl ?? undefined });
      applyImageToSlide(slideId, res.id, resolvedUrl);
      setFeedback(
        `Imagem aplicada no Banner ${slideNumber}! Veja na prévia 16:9 ao lado e clique em Publicar nas TVs quando terminar.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : `Falha ao enviar imagem do Banner ${slideNumber}. Tente novamente.`,
      );
    } finally {
      setUploadingSlideId(null);
    }
  };

  const handleSelectAssetForSlide = (
    slideId: string,
    slideNumber: number,
    asset: BrandingAssetItem,
  ) => {
    const resolvedUrl = asset.signed_url || asset.url || null;
    applyImageToSlide(slideId, asset.id, resolvedUrl);
    setGalleryPickerTarget(null);
    setFeedback(`Imagem escolhida para o Banner ${slideNumber}!`);
  };

  const handleClearSlideImage = (slideId: string, slideNumber: number) => {
    updateSlide(slideId, {
      image_asset_id: null,
      image_url: null,
    });
    setFeedback(`Imagem removida do Banner ${slideNumber}.`);
  };

  const handleSelectAssetForMain = (
    kind: 'LOGO' | 'BANNER' | 'BACKGROUND',
    asset: BrandingAssetItem,
  ) => {
    const resolvedUrl = asset.signed_url || asset.url || null;
    if (kind === 'LOGO') {
      setLogoAssetId(asset.id);
      setLogoUrl(resolvedUrl);
      setFeedback('Logo escolhida a partir das suas imagens!');
    } else if (kind === 'BANNER') {
      setBannerAssetId(asset.id);
      setBannerUrl(resolvedUrl);
      setFeedback('Banner Principal escolhido a partir das suas imagens!');
    } else {
      setBgAssetId(asset.id);
      setBgUrl(resolvedUrl);
      setFeedback('Imagem de fundo escolhida a partir das suas imagens!');
    }
    setGalleryPickerTarget(null);
  };

  const handleClearMainAsset = (kind: 'LOGO' | 'BANNER' | 'BACKGROUND') => {
    if (kind === 'LOGO') {
      setLogoAssetId(null);
      setLogoUrl(null);
      setFeedback('Logo removida.');
    } else if (kind === 'BANNER') {
      setBannerAssetId(null);
      setBannerUrl(null);
      setFeedback('Imagem do Banner Principal removida.');
    } else {
      setBgAssetId(null);
      setBgUrl(null);
      setFeedback('Imagem de fundo removida.');
    }
  };

  const handleSendBroadcast = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!broadcastTitle.trim() || !broadcastBody.trim()) return;
    setSendingBroadcast(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.broadcastPartnerMessage({
        title: broadcastTitle.trim(),
        body: broadcastBody.trim(),
        show_qr: broadcastQrMode !== 'NONE',
        qr_mode: broadcastQrMode,
      });
      const total = res.sent_devices_count ?? res.sent_count ?? res.devices_count;
      setFeedback(
        typeof total === 'number'
          ? `Mensagem enviada para ${total} TV${total === 1 ? '' : 's'} com sucesso!`
          : 'Mensagem enviada para todas as TVs com sucesso!',
      );
      setBroadcastModalOpen(false);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Erro ao enviar mensagem para as TVs.',
      );
    } finally {
      setSendingBroadcast(false);
    }
  };

  const resolvedHeroBanners = useMemo<HeroBannerItem[]>(
    () =>
      bannerAssetId || bannerUrl
        ? [
            {
              id: 'hero-main',
              image_asset_id: bannerAssetId,
              image_url: bannerUrl,
              title: bannerTitle,
              subtitle: bannerSubtitle,
              show_text: showHeroText,
              duration_sec: 8,
              enabled: true,
            },
          ]
        : [],
    [bannerAssetId, bannerUrl, bannerTitle, bannerSubtitle, showHeroText],
  );

  const canonicalFrontShortcuts = useMemo(
    () => frontShortcuts.map(canonicalizeFrontShortcut),
    [frontShortcuts],
  );

  const parsedCommonApps = canonicalFrontShortcuts.map((s) => s.label);

  const themePayload: LauncherThemeConfig = {
    primary: primaryColor,
    accent: accentColor,
    background: backgroundColor,
    surface: surfaceColor,
    text: textColor,
    primaryColor,
    accentColor,
    backgroundColor,
    surfaceColor,
    textColor,
    iconStyle,
    carousel_slides: resolvedSlides,
    hero_banners: resolvedHeroBanners,
    show_hero_text: showHeroText,
    front_shortcuts: canonicalFrontShortcuts,
    support_whatsapp: supportWhatsapp,
    show_pix_on_tv: showPixOnTv,
    show_due_date_on_tv: showDueDateOnTv,
    cleaner_keep_standard_streaming: cleanerKeepStandardStreaming,
    cleaner_auto_boost_on_tv_launch: cleanerAutoBoostOnTvLaunch,
    cleaner_auto_boost_on_boot: cleanerAutoBoostOnBoot,
    auto_open_tv_on_start: autoOpenTvOnStart,
    auto_open_tv_delay_sec: autoOpenTvDelaySec,
  };

  const layoutPayload: LauncherLayoutConfig = {
    heroRatio: '16:9',
    mode: layoutMode,
    showClock,
    showNetworkBadge,
    announcement,
    auto_open_tv_on_start: autoOpenTvOnStart,
    auto_open_tv_delay_sec: autoOpenTvDelaySec,
  };

  const liveProfileDraft: Partial<LauncherProfile> = {
    name: profileName,
    scope,
    target_id: scope === 'TENANT_DEFAULT' ? null : targetId || null,
    display_brand: displayBrand,
    primary_button_label: primaryButtonLabel,
    tv_app_package: tvAppPackage || null,
    show_common_apps_section: showCommonApps,
    common_apps: parsedCommonApps,
    common_apps_json: parsedCommonApps,
    carousel_slides: resolvedSlides,
    hero_banners: resolvedHeroBanners,
    show_hero_text: showHeroText,
    front_shortcuts: canonicalFrontShortcuts,
    support_whatsapp: supportWhatsapp,
    show_pix_on_tv: showPixOnTv,
    show_due_date_on_tv: showDueDateOnTv,
    cleaner_keep_standard_streaming: cleanerKeepStandardStreaming,
    cleaner_auto_boost_on_tv_launch: cleanerAutoBoostOnTvLaunch,
    cleaner_auto_boost_on_boot: cleanerAutoBoostOnBoot,
    auto_open_tv_on_start: autoOpenTvOnStart,
    auto_open_tv_delay_sec: autoOpenTvDelaySec,
    banner_title: bannerTitle,
    banner_subtitle: bannerSubtitle,
    support_contact: supportWhatsapp,
    logo_asset_id: logoAssetId,
    logo_url: logoUrl,
    banner_image_asset_id: bannerAssetId,
    banner_image_url: bannerUrl,
    background_asset_id: bgAssetId,
    background_url: bgUrl,
    theme: themePayload,
    theme_json: themePayload,
    layout: layoutPayload,
    layout_json: layoutPayload,
  };

  const executePublish = async (payload: Record<string, unknown>, asNewVersion: boolean) => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      if (editingId && !asNewVersion) {
        await apiClient.updatePartnerProfile(editingId, payload);
        setFeedback('Visual da TV publicado! Banners, Apps da Frente e ajustes salvos no histórico.');
      } else {
        await apiClient.createPartnerProfile(payload);
        setFeedback('Nova versão do visual da TV publicada para seus clientes!');
      }
      setConfirmPublish(null);
      emitQuotasUpdated();
      await load();
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        setConfirmPublish(null);
        setUpgradeModal({
          open: true,
          reason: err.message,
          defaultItemCode: suggestUpgradeItemFromError(err),
        });
        return;
      }
      setError(err instanceof ApiClientError ? err.message : 'Erro ao salvar visual da TV.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (event: React.FormEvent, asNewVersion = false) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);
    if (!displayBrand.trim() || !primaryButtonLabel.trim() || !profileName.trim()) {
      setActiveTab('identidade');
      setError('Preencha o nome exibido na TV, o texto do botão principal e o nome do tema.');
      return;
    }
    if (scope !== 'TENANT_DEFAULT' && !targetId.trim()) {
      setActiveTab('avancado');
      setError('Selecione o grupo ou aparelho de destino antes de publicar este tema.');
      return;
    }
    setSaving(true);
    const payload: Record<string, unknown> = {
      ...liveProfileDraft,
      theme: themePayload,
      theme_json: themePayload,
      layout: layoutPayload,
      layout_json: layoutPayload,
      common_apps: parsedCommonApps,
      common_apps_json: parsedCommonApps,
      carousel_slides: resolvedSlides,
      hero_banners: resolvedHeroBanners,
      show_hero_text: showHeroText,
      banner_title: bannerTitle,
      banner_subtitle: bannerSubtitle,
      front_shortcuts: canonicalFrontShortcuts,
      support_whatsapp: supportWhatsapp,
      show_pix_on_tv: showPixOnTv,
      show_due_date_on_tv: showDueDateOnTv,
      cleaner_keep_standard_streaming: cleanerKeepStandardStreaming,
      cleaner_auto_boost_on_tv_launch: cleanerAutoBoostOnTvLaunch,
      cleaner_auto_boost_on_boot: cleanerAutoBoostOnBoot,
      auto_open_tv_on_start: autoOpenTvOnStart,
      auto_open_tv_delay_sec: autoOpenTvDelaySec,
    };

    try {
      // Blindagem #2: consulta preview-cost antes de debitar cota grátis ou crédito
      const cost = await apiClient
        .previewWhiteLabelCost({
          ...payload,
          ...(editingId ? { profile_id: editingId } : {}),
        })
        .catch(() => null);
      if (cost) {
        if (!cost.has_enough_quota) {
          setSaving(false);
          setUpgradeModal({
            open: true,
            reason:
              cost.confirmation_message ||
              'Você não possui cota grátis ou créditos de alteração suficientes para publicar esta mudança.',
            defaultItemCode:
              cost.suggested_item_code ||
              (quotas?.is_trial
                ? 'ACTIVATE_PLAN_100'
                : cost.missing_credits >= 3
                  ? 'CHANGE_CREDITS_3'
                  : 'CHANGE_CREDITS_1'),
          });
          return;
        }

        if (cost.free_image_will_be_used || cost.free_app_will_be_used || cost.credits_required > 0) {
          setSaving(false);
          setConfirmPublish({ cost, asNewVersion, payload });
          return;
        }
      }
    } catch {
      // se preview-cost não estiver disponível, prossegue e trata eventual HTTP 402 na publicação
    }

    await executePublish(payload, asNewVersion);
  };

  const handleRestore = async (profileId: string) => {
    setRestoringId(profileId);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.restorePartnerProfile(profileId);
      setFeedback('Versão anterior restaurada e ativada com sucesso!');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao restaurar versão.');
    } finally {
      setRestoringId(null);
    }
  };

  const tvAppOptions = useMemo(() => {
    const base = [
      { label: 'UniTV — Padrão da TV', pkg: '' },
      { label: 'UniTV (com.global.unitviptv)', pkg: 'com.global.unitviptv' },
    ];
    for (const app of apps) {
      if (!base.some((b) => b.pkg === app.package_name)) {
        base.push({ label: `${app.name} (${app.package_name})`, pkg: app.package_name });
      }
    }
    return base;
  }, [apps]);

  const hasRealWhatsappConfigured = isRealWhatsapp(supportWhatsapp || savedPixWhatsapp);
  const hasRealPixConfigured = isRealPix(savedPixKey) || isRealPix(samplePixBrcode);
  const showPixWhatsappWarning = !loading && (!hasRealWhatsappConfigured || !hasRealPixConfigured);

  return (
    <>
      <PageHeader
        title="Visual da Minha TV"
        subtitle="Personalize a tela da TV Box, banners, modo fácil e mensagens com prévia ao vivo."
        actions={
          <button
            type="button"
            className="nl-btn nl-btn-secondary"
            data-testid="whitelabel-broadcast-btn"
            onClick={() => setBroadcastModalOpen(true)}
          >
            <Megaphone size={15} aria-hidden="true" /> Enviar Mensagem nas TVs
          </button>
        }
      />

      {showPixWhatsappWarning ? (
        <div
          className="nl-banner nl-banner-warning"
          role="status"
          aria-live="polite"
          data-testid="whitelabel-pix-wa-warning"
          style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
        >
          <div className="nl-row" style={{ gap: 10, flex: '1 1 260px' }}>
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>
              <strong>
                Coloque seu WhatsApp e sua Chave PIX reais para ativar o QR Code na TV dos seus clientes
              </strong>
            </span>
          </div>
          {inRouter ? (
            <Link
              to="/partner/pix"
              className="nl-btn nl-btn-primary"
              style={{ minHeight: 44, textDecoration: 'none' }}
              data-testid="whitelabel-configure-pix-wa-btn"
            >
              Configurar WhatsApp e PIX Agora
            </Link>
          ) : (
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              style={{ minHeight: 44 }}
              data-testid="whitelabel-configure-pix-wa-btn"
              onClick={() => {
                setActiveTab('identidade');
                requestAnimationFrame(() => {
                  waInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                  waInputRef.current?.focus();
                });
              }}
            >
              Configurar WhatsApp e PIX Agora
            </button>
          )}
        </div>
      ) : null}

      {feedback ? <div className="nl-banner nl-banner-success" role="status">{feedback}</div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && profiles.length === 0 ? <LoadingBlock /> : null}

      <div className="nl-grid-2" style={{ alignItems: 'start' }}>
        {/* Coluna Esquerda: Apenas Prévia 16:9 Sticky */}
        <div className="nl-wl-sticky-preview">
          <section className="nl-card">
            <div className="nl-between" style={{ marginBottom: 10, gap: 8 }}>
              <h2 className="nl-section-title">Prévia 16:9 ao Vivo</h2>
              <div className="nl-row" style={{ gap: 6 }}>
                <div className="nl-segmented" role="group" aria-label="Modo da prévia da TV">
                  <button
                    type="button"
                    className={`nl-segmented-btn ${!previewLocked ? 'active' : ''}`}
                    aria-pressed={!previewLocked}
                    style={{ minHeight: 30, padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setPreviewLocked(false)}
                  >
                    <Tv size={13} aria-hidden="true" /> Tela Inicial
                  </button>
                  <button
                    type="button"
                    className={`nl-segmented-btn ${previewLocked ? 'active' : ''}`}
                    aria-pressed={previewLocked}
                    style={{ minHeight: 30, padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setPreviewLocked(true)}
                  >
                    <Lock size={13} aria-hidden="true" /> Trava PIX
                  </button>
                </div>
                <StatusBadge tone="primary">{formatProfileScopeLabel(scope)}</StatusBadge>
              </div>
            </div>

            <TvLauncherPreview16x9
              profile={liveProfileDraft}
              deviceStatus="ONLINE"
              vpnStatus="OFF"
              directOk
              cleanHealthStatus="CLEAN"
              interactiveCarousel
              activeSlideIndex={activePreviewSlideIdx}
              onActiveSlideChange={setActivePreviewSlideIdx}
              dueDateLabel="Vencimento: Dia 10"
              dueStatus={previewDueStatus}
              locked={previewLocked}
              samplePixBrcode={samplePixBrcode}
              showHeroText={showHeroText}
              resolvedLogoUrl={logoUrl}
              resolvedBannerUrl={bannerUrl}
              resolvedHeroBannerUrl={bannerUrl}
              resolvedBackgroundUrl={bgUrl}
            />

            <div className="nl-between" style={{ marginTop: 10, gap: 8 }}>
              <div className="nl-row" style={{ gap: 6 }}>
                <span className="nl-helper">Simular:</span>
                <div className="nl-segmented" role="group" aria-label="Simular situação de vencimento">
                  {(['OK', 'DUE_SOON', 'OVERDUE'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`nl-segmented-btn ${previewDueStatus === st ? 'active' : ''}`}
                      aria-pressed={previewDueStatus === st}
                      style={{ minHeight: 28, padding: '2px 9px', fontSize: 11.5 }}
                      onClick={() => setPreviewDueStatus(st)}
                    >
                      {st === 'OK' ? 'Em dia' : st === 'DUE_SOON' ? 'Vence logo' : 'Vencido'}
                    </button>
                  ))}
                </div>
              </div>
              {bannerUrl || bgUrl || logoUrl ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => {
                    setLogoAssetId(null);
                    setLogoUrl(null);
                    setBannerAssetId(null);
                    setBannerUrl(null);
                    setBgAssetId(null);
                    setBgUrl(null);
                    setFeedback('Artes padrão restauradas na prévia.');
                  }}
                >
                  <RotateCcw size={13} aria-hidden="true" /> Restaurar Padrão
                </button>
              ) : null}
            </div>

            <div className="nl-inline-note" style={{ marginTop: 10 }}>
              <ShieldCheck size={14} aria-hidden="true" />
              <span>
                Teste livremente na prévia — créditos ou cotas só são usados ao confirmar em{' '}
                <strong>Publicar nas TVs</strong>.
              </span>
            </div>
          </section>
        </div>

        {/* Coluna Direita: Editor Organizado em 4 Abas Limpas + Barra Fixa no Rodapé */}
        <form
          className="nl-card"
          onSubmit={(e) => void handleSave(e, false)}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <SectionTabs<WhiteLabelTab>
            activeTab={activeTab}
            onChange={(tab) => {
              setActiveTab(tab);
              setGalleryPickerTarget(null);
            }}
            ariaLabel="Seções de personalização da TV"
            tabs={[
              {
                id: 'identidade',
                label: 'Marca',
                icon: <Palette size={15} />,
                testId: 'wl-tab-identidade',
              },
              {
                id: 'banners',
                label: 'Banners',
                icon: <Images size={15} />,
                badge: carouselSlides.length,
                testId: 'wl-tab-banners',
              },
              {
                id: 'comportamento',
                label: 'Modo Fácil',
                icon: <Zap size={15} />,
                testId: 'wl-tab-comportamento',
              },
              {
                id: 'avancado',
                label: 'Avançado',
                icon: <SlidersHorizontal size={15} />,
                badge: profiles.length > 0 ? profiles.length : undefined,
                testId: 'wl-tab-avancado',
              },
            ]}
          />

          {/* ABA 1: MARCA & TELA */}
          {activeTab === 'identidade' ? (
            <div
              role="tabpanel"
              aria-label="Marca e Tela"
              data-testid="wl-panel-identidade"
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="nl-grid-2">
                  <div className="nl-field">
                    <label htmlFor="wl-brand" className="nl-label">
                      Nome exibido na TV
                    </label>
                    <input
                      id="wl-brand"
                      required
                      className="nl-input"
                      value={displayBrand}
                      onChange={(e) => setDisplayBrand(e.target.value)}
                    />
                  </div>
                  <div className="nl-field">
                    <label htmlFor="wl-btn" className="nl-label">
                      Texto do botão principal
                    </label>
                    <input
                      id="wl-btn"
                      required
                      className="nl-input"
                      value={primaryButtonLabel}
                      onChange={(e) => setPrimaryButtonLabel(e.target.value)}
                    />
                  </div>
                </div>

                <div className="nl-grid-2">
                  <div className="nl-field">
                    <label htmlFor="wl-tvapp-select" className="nl-label">
                      App Principal da TV
                    </label>
                    {!customTvPackageMode ? (
                      <select
                        id="wl-tvapp-select"
                        className="nl-select"
                        value={
                          tvAppOptions.some((o) => o.pkg === tvAppPackage) ? tvAppPackage : '__custom__'
                        }
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomTvPackageMode(true);
                          } else {
                            setTvAppPackage(e.target.value);
                          }
                        }}
                      >
                        {tvAppOptions.map((opt) => (
                          <option key={opt.pkg} value={opt.pkg}>
                            {opt.label}
                          </option>
                        ))}
                        <option value="__custom__">Outro App de TV manualmente...</option>
                      </select>
                    ) : (
                      <div className="nl-row" style={{ flexWrap: 'nowrap' }}>
                        <input
                          id="wl-tvapp-select"
                          className="nl-input nl-mono"
                          value={tvAppPackage}
                          onChange={(e) => setTvAppPackage(e.target.value)}
                        />
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          onClick={() => setCustomTvPackageMode(false)}
                        >
                          Lista
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="nl-field">
                    <label htmlFor="wl-wa" className="nl-label">
                      WhatsApp de Atendimento
                    </label>
                    <input
                      ref={waInputRef}
                      id="wl-wa"
                      className="nl-input"
                      placeholder="Ex.: (11) 98765-4321"
                      value={supportWhatsapp}
                      onChange={(e) => setSupportWhatsapp(e.target.value)}
                    />
                  </div>
                </div>

                <div className="nl-field">
                  <label htmlFor="wl-name" className="nl-label">
                    Nome interno deste tema
                  </label>
                  <input
                    id="wl-name"
                    required
                    className="nl-input"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                  />
                </div>

                <div className="nl-row" style={{ gap: 18 }}>
                  <label
                    htmlFor="wl-show-due-date"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}
                  >
                    <input
                      id="wl-show-due-date"
                      type="checkbox"
                      checked={showDueDateOnTv}
                      onChange={(e) => setShowDueDateOnTv(e.target.checked)}
                    />
                    Exibir dia de vencimento no topo da TV
                  </label>
                  <label
                    htmlFor="wl-show-pix"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}
                  >
                    <input
                      id="wl-show-pix"
                      type="checkbox"
                      checked={showPixOnTv}
                      onChange={(e) => setShowPixOnTv(e.target.checked)}
                    />
                    Mostrar QR Code PIX na TV
                  </label>
                </div>
              </section>

              {/* Imagens Principais (Logo, Banner Principal, Fundo) */}
              <section
                style={{
                  borderTop: '1px solid var(--nl-border-subtle)',
                  paddingTop: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <h3 className="nl-section-title" style={{ fontSize: 14.5 }}>
                  Imagens Principais
                </h3>

                <div className="nl-grid-3">
                  {(
                    [
                      {
                        kind: 'LOGO' as const,
                        inputId: 'wl-up-logo',
                        label: 'Logo da Marca',
                        url: logoUrl,
                        assetId: logoAssetId,
                      },
                      {
                        kind: 'BANNER' as const,
                        inputId: 'wl-up-banner',
                        label: 'Banner Principal',
                        url: bannerUrl,
                        assetId: bannerAssetId,
                      },
                      {
                        kind: 'BACKGROUND' as const,
                        inputId: 'wl-up-bg',
                        label: 'Fundo da Tela',
                        url: bgUrl,
                        assetId: bgAssetId,
                      },
                    ] as const
                  ).map((slot) => {
                    const isGalleryOpen = galleryPickerTarget === slot.kind;
                    return (
                      <div
                        key={slot.kind}
                        className="nl-subcard"
                        data-testid={`main-asset-card-${slot.kind.toLowerCase()}`}
                        style={{
                          padding: 10,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <label htmlFor={slot.inputId} className="nl-label">
                          {slot.label}
                        </label>
                        <div
                          style={{
                            width: '100%',
                            height: 68,
                            borderRadius: 8,
                            overflow: 'hidden',
                            background: 'rgba(9, 9, 11, 0.55)',
                            display: 'grid',
                            placeItems: 'center',
                          }}
                        >
                          {slot.url ? (
                            <img
                              src={slot.url}
                              alt={`Miniatura ${slot.label}`}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: slot.kind === 'LOGO' ? 'contain' : 'cover',
                                display: 'block',
                              }}
                            />
                          ) : (
                            <span className="nl-helper" style={{ fontSize: 11 }}>
                              Arte padrão
                            </span>
                          )}
                        </div>
                        <input
                          ref={(el) => {
                            mainFileInputRefs.current[slot.kind] = el;
                          }}
                          id={slot.inputId}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          disabled={uploadingKind === slot.kind}
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            e.currentTarget.value = '';
                            void handleAssetUpload(slot.kind, file);
                          }}
                        />
                        <div className="nl-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            style={{ flex: '1 1 auto' }}
                            disabled={uploadingKind === slot.kind}
                            onClick={() => mainFileInputRefs.current[slot.kind]?.click()}
                          >
                            <Upload size={13} aria-hidden="true" />
                            {uploadingKind === slot.kind ? 'Enviando...' : 'Enviar'}
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            aria-label={`Escolher ${slot.label} das suas imagens`}
                            title="Minhas Imagens"
                            data-testid={`main-asset-gallery-btn-${slot.kind.toLowerCase()}`}
                            onClick={() =>
                              setGalleryPickerTarget((prev) => (prev === slot.kind ? null : slot.kind))
                            }
                          >
                            <Images size={13} aria-hidden="true" />
                          </button>
                          {slot.url || slot.assetId ? (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-danger"
                              aria-label={`Remover ${slot.label}`}
                              title="Remover imagem"
                              data-testid={`main-asset-clear-btn-${slot.kind.toLowerCase()}`}
                              onClick={() => handleClearMainAsset(slot.kind)}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>

                        {isGalleryOpen ? (
                          <div
                            data-testid={`main-asset-gallery-${slot.kind.toLowerCase()}`}
                            className="nl-v44-gallery-picker"
                          >
                            {partnerAssets.length === 0 ? (
                              <span className="nl-helper" style={{ gridColumn: '1 / -1' }}>
                                Nenhuma imagem enviada ainda.
                              </span>
                            ) : (
                              partnerAssets.map((asset) => {
                                const thumb = asset.signed_url || asset.url;
                                return (
                                  <button
                                    key={`${slot.kind}-${asset.id}`}
                                    type="button"
                                    className="nl-v44-gallery-item"
                                    style={
                                      slot.assetId === asset.id
                                        ? { borderColor: '#10b981' }
                                        : undefined
                                    }
                                    onClick={() => handleSelectAssetForMain(slot.kind, asset)}
                                  >
                                    {thumb ? (
                                      <img
                                        src={thumb}
                                        alt={asset.filename}
                                        style={{
                                          width: '100%',
                                          height: 44,
                                          objectFit: 'cover',
                                          borderRadius: 4,
                                          display: 'block',
                                        }}
                                      />
                                    ) : (
                                      <span className="nl-helper">{asset.filename}</span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Texto do Banner Principal (Destaque da TV) */}
                <div
                  data-testid="hero-text-settings-box"
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <label
                    htmlFor="wl-show-hero-text"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}
                  >
                    <input
                      id="wl-show-hero-text"
                      data-testid="wl-show-hero-text"
                      type="checkbox"
                      checked={showHeroText}
                      onChange={(e) => setShowHeroText(e.target.checked)}
                    />
                    <strong>Mostrar texto sobre o Banner Principal (Destaque da TV)</strong>
                  </label>

                  {!showHeroText ? (
                    <div className="nl-inline-note" data-testid="hero-image-only-notice">
                      <ImageIcon size={14} aria-hidden="true" />
                      <span>
                        Modo Somente Imagem ativo no Banner Principal: a TV exibe apenas a imagem limpa e o botão{' '}
                        {primaryButtonLabel || 'Assistir TV'}.
                      </span>
                    </div>
                  ) : (
                    <div className="nl-grid-2">
                      <div className="nl-field">
                        <label htmlFor="wl-banner-title" className="nl-label">
                          Título do Destaque Principal (opcional)
                        </label>
                        <input
                          id="wl-banner-title"
                          data-testid="wl-banner-title"
                          className="nl-input"
                          placeholder="Deixe vazio para mostrar apenas a imagem"
                          value={bannerTitle}
                          onChange={(e) => setBannerTitle(e.target.value)}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="wl-banner-subtitle" className="nl-label">
                          Subtítulo do Destaque Principal (opcional)
                        </label>
                        <input
                          id="wl-banner-subtitle"
                          data-testid="wl-banner-subtitle"
                          className="nl-input"
                          placeholder="Deixe vazio para mostrar apenas a imagem"
                          value={bannerSubtitle}
                          onChange={(e) => setBannerSubtitle(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Cores com Swatches Rápidos + Seletor Customizado */}
              <section
                style={{
                  borderTop: '1px solid var(--nl-border-subtle)',
                  paddingTop: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <h3 className="nl-section-title" style={{ fontSize: 14.5 }}>
                  Cores da TV
                </h3>

                <div className="nl-field">
                  <label htmlFor="wl-c-prim" className="nl-label">
                    Cor Principal
                  </label>
                  <div className="nl-v44-swatches">
                    {PRIMARY_SWATCHES.map((swatch) => {
                      const active = primaryColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`nl-v44-swatch-btn ${active ? 'active' : ''}`}
                          style={{ backgroundColor: swatch.hex }}
                          aria-label={`Cor principal ${swatch.name}`}
                          aria-pressed={active}
                          onClick={() => setPrimaryColor(swatch.hex)}
                        >
                          {active ? <Check size={15} color="#ffffff" aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                    <input
                      id="wl-c-prim"
                      type="color"
                      aria-label="Cor Principal personalizada"
                      value={primaryColor}
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 8,
                        border: '1px solid var(--nl-border-strong)',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: 2,
                      }}
                    />
                  </div>
                </div>

                <div className="nl-grid-2">
                  <div className="nl-field">
                    <label htmlFor="wl-c-acc" className="nl-label">
                      Cor de Destaque
                    </label>
                    <div className="nl-v44-swatches">
                      {ACCENT_SWATCHES.map((swatch) => {
                        const active = accentColor.toLowerCase() === swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.hex}
                            type="button"
                            className={`nl-v44-swatch-btn ${active ? 'active' : ''}`}
                            style={{ backgroundColor: swatch.hex }}
                            aria-label={`Cor de destaque ${swatch.name}`}
                            aria-pressed={active}
                            onClick={() => setAccentColor(swatch.hex)}
                          >
                            {active ? <Check size={15} color="#ffffff" aria-hidden="true" /> : null}
                          </button>
                        );
                      })}
                      <input
                        id="wl-c-acc"
                        type="color"
                        aria-label="Cor de Destaque personalizada"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          border: '1px solid var(--nl-border-strong)',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 2,
                        }}
                      />
                    </div>
                  </div>

                  <div className="nl-field">
                    <label htmlFor="wl-c-bg" className="nl-label">
                      Cor de Fundo
                    </label>
                    <div className="nl-v44-swatches">
                      {BACKGROUND_SWATCHES.map((swatch) => {
                        const active = backgroundColor.toLowerCase() === swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.hex}
                            type="button"
                            className={`nl-v44-swatch-btn ${active ? 'active' : ''}`}
                            style={{ backgroundColor: swatch.hex }}
                            aria-label={`Cor de fundo ${swatch.name}`}
                            aria-pressed={active}
                            onClick={() => setBackgroundColor(swatch.hex)}
                          >
                            {active ? <Check size={15} color="#ffffff" aria-hidden="true" /> : null}
                          </button>
                        );
                      })}
                      <input
                        id="wl-c-bg"
                        type="color"
                        aria-label="Cor de Fundo personalizada"
                        value={backgroundColor}
                        onChange={(e) => setBackgroundColor(e.target.value)}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          border: '1px solid var(--nl-border-strong)',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 2,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </section>
            </div>
          ) : null}

          {/* ABA 2: BANNERS & AVISOS */}
          {activeTab === 'banners' ? (
            <div
              role="tabpanel"
              aria-label="Banners e Avisos"
              data-testid="wl-panel-banners"
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              <section
                data-testid="banners-editor-section"
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <div className="nl-between" style={{ gap: 8 }}>
                  <div>
                    <h3 className="nl-section-title" style={{ fontSize: 15 }}>
                      Banners da TV ({carouselSlides.length}/{MAX_CAROUSEL_SLIDES})
                    </h3>
                    <span className="sr-only">
                      Carrossel Lateral da TV ({carouselSlides.length}/{Math.max(5, carouselSlides.length)} slides)
                    </span>
                    <p className="nl-helper" style={{ margin: '2px 0 0' }}>
                      Selecione um banner abaixo para editar a imagem, texto ou QR Code.
                    </p>
                  </div>
                  <div className="nl-row" style={{ gap: 6 }}>
                    {carouselSlides.length < 4 ? (
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        data-testid="setup-four-banners-btn"
                        onClick={setupFourBanners}
                      >
                        <Images size={14} aria-hidden="true" /> Montar 4 Banners
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-primary"
                      data-testid="add-banner-slide-btn"
                      disabled={carouselSlides.length >= MAX_CAROUSEL_SLIDES}
                      onClick={addCarouselSlide}
                    >
                      <Plus size={14} aria-hidden="true" /> Adicionar Banner
                      <span className="sr-only"> (Adicionar Slide)</span>
                    </button>
                  </div>
                </div>

                {/* Barra seletora de Banner (1 card aberto por vez) */}
                {carouselSlides.length > 0 ? (
                  <div
                    className="nl-segmented"
                    role="group"
                    aria-label="Selecionar banner para editar"
                    style={{ flexWrap: 'wrap', width: '100%' }}
                  >
                    {carouselSlides.map((s, idx) => {
                      const isSelected = idx === activeSlideIdx;
                      return (
                        <button
                          key={`selector-${s.id}`}
                          type="button"
                          className={`nl-segmented-btn ${isSelected ? 'active' : ''}`}
                          aria-pressed={isSelected}
                          data-testid={`banner-selector-btn-${idx + 1}`}
                          onClick={() => {
                            setSelectedSlideId(s.id);
                            setGalleryPickerTarget(null);
                            focusSlideInPreview(s.id);
                          }}
                        >
                          <span>Banner {idx + 1}</span>
                          {s.image_url ? (
                            <span
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background: '#10b981',
                                display: 'inline-block',
                              }}
                              aria-label="Com imagem"
                            />
                          ) : s.type !== 'BANNER' ? (
                            <span className="nl-tab-badge">{formatSlideTypeLabel(s.type)}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {carouselSlides.length === 0 || !activeSlide ? (
                  <div
                    className="nl-subcard"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'center',
                      padding: 20,
                    }}
                  >
                    <span className="nl-helper">
                      Nenhum banner adicionado ainda. Crie um banner individual ou monte 4 de uma vez.
                    </span>
                    <div className="nl-row" style={{ gap: 8 }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-primary"
                        onClick={addCarouselSlide}
                      >
                        <Plus size={14} aria-hidden="true" /> Adicionar Banner 1
                      </button>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        onClick={setupFourBanners}
                      >
                        <Images size={14} aria-hidden="true" /> Montar 4 Banners
                      </button>
                    </div>
                  </div>
                ) : (
                  (() => {
                    const slide = activeSlide;
                    const idx = activeSlideIdx;
                    const bannerNum = idx + 1;
                    const isShowText = slide.show_text !== false;
                    const galleryOpen = galleryPickerTarget === `slide:${slide.id}`;
                    return (
                      <div
                        key={slide.id}
                        className="nl-subcard"
                        data-testid={`banner-slide-card-${bannerNum}`}
                        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                      >
                        <div className="nl-between" style={{ gap: 8 }}>
                          <div className="nl-row" style={{ gap: 10 }}>
                            <StatusBadge
                              tone={
                                slide.type === 'PIX'
                                  ? 'success'
                                  : slide.type === 'WHATSAPP'
                                    ? 'primary'
                                    : 'warning'
                              }
                            >
                              Banner {bannerNum} • {formatSlideTypeLabel(slide.type)}
                            </StatusBadge>
                            <label
                              htmlFor={`wl-slide-enabled-${bannerNum}`}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}
                            >
                              <input
                                id={`wl-slide-enabled-${bannerNum}`}
                                type="checkbox"
                                checked={slide.enabled}
                                onChange={(e) => updateSlide(slide.id, { enabled: e.target.checked })}
                              />
                              Ativo
                            </label>
                          </div>
                          <div className="nl-row" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-secondary"
                              style={{ padding: '0 8px' }}
                              aria-label={`Mover Banner ${bannerNum} para cima`}
                              disabled={idx === 0}
                              onClick={() => moveSlide(idx, -1)}
                            >
                              <ArrowUp size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-secondary"
                              style={{ padding: '0 8px' }}
                              aria-label={`Mover Banner ${bannerNum} para baixo`}
                              disabled={idx === carouselSlides.length - 1}
                              onClick={() => moveSlide(idx, 1)}
                            >
                              <ArrowDown size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-danger"
                              style={{ padding: '0 10px' }}
                              aria-label={`Remover Banner ${bannerNum}`}
                              data-testid={`banner-slide-remove-btn-${bannerNum}`}
                              onClick={() => removeCarouselSlide(slide.id)}
                            >
                              <Trash2 size={13} aria-hidden="true" /> Remover
                            </button>
                          </div>
                        </div>

                        {/* Imagem individual do Banner selecionado */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                          <div
                            style={{
                              width: 100,
                              height: 58,
                              borderRadius: 8,
                              overflow: 'hidden',
                              border: '1px solid var(--nl-border)',
                              background: 'rgba(9, 9, 11, 0.55)',
                              display: 'grid',
                              placeItems: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {slide.image_url ? (
                              <img
                                src={slide.image_url}
                                alt={`Miniatura do Banner ${bannerNum}`}
                                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                              />
                            ) : (
                              <div
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: 2,
                                  color: 'var(--nl-text-muted)',
                                  fontSize: 10,
                                  textAlign: 'center',
                                }}
                              >
                                <ImageIcon size={14} aria-hidden="true" />
                                <span>Sem imagem</span>
                              </div>
                            )}
                          </div>

                          <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <span className="nl-helper" style={{ margin: 0 }}>
                              {slide.image_url
                                ? `Imagem própria aplicada no Banner ${bannerNum}`
                                : 'Sem imagem personalizada — envie ou escolha das suas imagens'}
                            </span>
                            <div className="nl-row" style={{ gap: 6 }}>
                              <input
                                ref={(el) => {
                                  slideFileInputRefs.current[slide.id] = el;
                                }}
                                id={`wl-slide-file-${bannerNum}`}
                                data-testid={`banner-slide-file-input-${bannerNum}`}
                                aria-label={`Enviar imagem do Banner ${bannerNum}`}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                style={{ display: 'none' }}
                                onChange={(e) => {
                                  const file = e.target.files?.[0] ?? null;
                                  e.currentTarget.value = '';
                                  void handleSlideImageUpload(slide.id, bannerNum, file);
                                }}
                              />
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-primary"
                                data-testid={`banner-slide-upload-btn-${bannerNum}`}
                                disabled={uploadingSlideId === slide.id}
                                onClick={() => slideFileInputRefs.current[slide.id]?.click()}
                              >
                                <Upload size={13} aria-hidden="true" />
                                {uploadingSlideId === slide.id
                                  ? 'Enviando...'
                                  : 'Escolher / Enviar Imagem'}
                              </button>
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-secondary"
                                data-testid={`banner-slide-gallery-btn-${bannerNum}`}
                                aria-expanded={galleryOpen}
                                onClick={() =>
                                  setGalleryPickerTarget((prev) =>
                                    prev === `slide:${slide.id}` ? null : `slide:${slide.id}`,
                                  )
                                }
                              >
                                <Images size={13} aria-hidden="true" /> Minhas Imagens
                              </button>
                              {slide.image_url || slide.image_asset_id ? (
                                <button
                                  type="button"
                                  className="nl-btn nl-btn-sm nl-btn-secondary"
                                  data-testid={`banner-slide-clear-image-btn-${bannerNum}`}
                                  onClick={() => handleClearSlideImage(slide.id, bannerNum)}
                                >
                                  <X size={13} aria-hidden="true" /> Tirar Imagem
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {/* Galeria inline "Minhas Imagens" */}
                        {galleryOpen ? (
                          <div
                            data-testid={`banner-slide-gallery-${bannerNum}`}
                            className="nl-v44-gallery-picker"
                            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                          >
                            <div className="nl-between">
                              <strong style={{ fontSize: 12.5 }}>
                                Escolha uma imagem para o Banner {bannerNum}:
                              </strong>
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-secondary"
                                style={{ padding: '0 8px' }}
                                onClick={() => setGalleryPickerTarget(null)}
                              >
                                <X size={13} aria-hidden="true" /> Fechar
                              </button>
                            </div>
                            {partnerAssets.length === 0 ? (
                              <span className="nl-helper">
                                Você ainda não enviou imagens. Clique em Escolher / Enviar Imagem acima.
                              </span>
                            ) : (
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
                                  gap: 8,
                                }}
                              >
                                {partnerAssets.map((asset) => {
                                  const thumb = asset.signed_url || asset.url;
                                  const isChosen = slide.image_asset_id === asset.id;
                                  return (
                                    <button
                                      key={asset.id}
                                      type="button"
                                      className="nl-v44-gallery-item"
                                      data-testid={`gallery-pick-${bannerNum}-${asset.id}`}
                                      style={isChosen ? { borderColor: '#10b981' } : undefined}
                                      onClick={() =>
                                        handleSelectAssetForSlide(slide.id, bannerNum, asset)
                                      }
                                    >
                                      {thumb ? (
                                        <img
                                          src={thumb}
                                          alt={asset.filename}
                                          style={{
                                            width: '100%',
                                            height: 52,
                                            objectFit: 'cover',
                                            borderRadius: 5,
                                            display: 'block',
                                          }}
                                        />
                                      ) : null}
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          overflow: 'hidden',
                                          textOverflow: 'ellipsis',
                                          whiteSpace: 'nowrap',
                                          width: '100%',
                                        }}
                                      >
                                        {asset.filename}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ) : null}

                        {/* Toggle Somente Imagem vs Mostrar Texto */}
                        <label
                          htmlFor={`wl-slide-show-text-${bannerNum}`}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}
                        >
                          <input
                            id={`wl-slide-show-text-${bannerNum}`}
                            data-testid={`banner-slide-show-text-${bannerNum}`}
                            type="checkbox"
                            checked={isShowText}
                            onChange={(e) => {
                              updateSlide(slide.id, { show_text: e.target.checked });
                              focusSlideInPreview(slide.id);
                            }}
                          />
                          <strong>Mostrar texto sobre este banner</strong>
                        </label>

                        {!isShowText ? (
                          <div
                            className="nl-inline-note"
                            data-testid={`banner-slide-image-only-notice-${bannerNum}`}
                            style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <ImageIcon size={14} aria-hidden="true" />
                              {slide.type === 'BANNER'
                                ? 'Modo Somente Imagem ativo: a TV exibe apenas a sua arte limpa, sem texto por cima.'
                                : 'Texto oculto. Este tipo ainda exibe QR Code — clique ao lado para deixar somente a imagem.'}
                            </span>
                            {slide.type !== 'BANNER' ? (
                              <button
                                type="button"
                                className="nl-btn nl-btn-sm nl-btn-secondary"
                                onClick={() => {
                                  updateSlide(slide.id, { type: 'BANNER', qr_content: null });
                                  focusSlideInPreview(slide.id);
                                }}
                              >
                                Deixar só a imagem (sem QR)
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <div className="nl-grid-3">
                            <div className="nl-field">
                              <label htmlFor={`wl-slide-badge-${bannerNum}`} className="nl-label">
                                Etiqueta (opcional)
                              </label>
                              <input
                                id={`wl-slide-badge-${bannerNum}`}
                                aria-label={`Selo do slide ${bannerNum}`}
                                className="nl-input"
                                placeholder="Opcional"
                                value={slide.badge}
                                onChange={(e) => updateSlide(slide.id, { badge: e.target.value })}
                              />
                            </div>
                            <div className="nl-field">
                              <label htmlFor={`wl-slide-title-${bannerNum}`} className="nl-label">
                                Título (opcional)
                              </label>
                              <input
                                id={`wl-slide-title-${bannerNum}`}
                                aria-label={`Título do slide ${bannerNum}`}
                                className="nl-input"
                                placeholder="Opcional"
                                value={slide.title}
                                onChange={(e) => updateSlide(slide.id, { title: e.target.value })}
                              />
                            </div>
                            <div className="nl-field">
                              <label htmlFor={`wl-slide-sub-${bannerNum}`} className="nl-label">
                                Subtítulo (opcional)
                              </label>
                              <input
                                id={`wl-slide-sub-${bannerNum}`}
                                aria-label={`Subtítulo do slide ${bannerNum}`}
                                className="nl-input"
                                placeholder="Opcional"
                                value={slide.subtitle}
                                onChange={(e) => updateSlide(slide.id, { subtitle: e.target.value })}
                              />
                            </div>
                          </div>
                        )}

                        <div className="nl-grid-2">
                          <div className="nl-field">
                            <label htmlFor={`wl-slide-type-${bannerNum}`} className="nl-label">
                              Tipo do Banner {bannerNum}
                            </label>
                            <select
                              id={`wl-slide-type-${bannerNum}`}
                              aria-label={`Tipo do slide ${bannerNum}`}
                              className="nl-select"
                              value={slide.type}
                              onChange={(e) =>
                                updateSlide(slide.id, { type: e.target.value as CarouselSlideType })
                              }
                            >
                              <option value="BANNER">Banner / Promoção</option>
                              <option value="WHATSAPP">WhatsApp (QR Code)</option>
                              <option value="PIX">Pagamento PIX (QR Code)</option>
                            </select>
                          </div>
                          <div className="nl-field">
                            <label htmlFor={`wl-slide-dur-${bannerNum}`} className="nl-label">
                              Tempo na tela (segundos)
                            </label>
                            <input
                              id={`wl-slide-dur-${bannerNum}`}
                              aria-label={`Duração em segundos do slide ${bannerNum}`}
                              type="number"
                              min={3}
                              max={60}
                              className="nl-input nl-tabular"
                              value={slide.duration_sec}
                              onChange={(e) =>
                                updateSlide(slide.id, {
                                  duration_sec: Math.min(60, Math.max(3, Number(e.target.value) || 8)),
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })()
                )}
              </section>

              {/* Aviso Fixo na TV + Envio de Mensagem para Todas as TVs */}
              <section
                style={{
                  borderTop: '1px solid var(--nl-border-subtle)',
                  paddingTop: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div className="nl-field">
                  <label htmlFor="wl-announcement" className="nl-label">
                    Aviso fixo na TV (opcional)
                  </label>
                  <input
                    id="wl-announcement"
                    data-testid="wl-announcement-input"
                    className="nl-input"
                    maxLength={140}
                    placeholder="Ex.: Atendimento no WhatsApp todos os dias das 8h às 22h"
                    value={announcement}
                    onChange={(e) => setAnnouncement(e.target.value)}
                  />
                  <span className="nl-helper">
                    Exibido discretamente no rodapé do cartão lateral dos banners com texto.
                  </span>
                </div>

                <div className="nl-subcard nl-between" style={{ gap: 10 }}>
                  <div>
                    <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                      Mensagem instantânea na tela
                    </strong>
                    <div className="nl-helper">
                      Envie um aviso com QR Code PIX ou WhatsApp para todas as TVs agora.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    data-testid="whitelabel-banners-broadcast-btn"
                    onClick={() => setBroadcastModalOpen(true)}
                  >
                    <Megaphone size={14} aria-hidden="true" /> Enviar Mensagem para Todas as TVs
                  </button>
                </div>
              </section>
            </div>
          ) : null}

          {/* ABA 3: MODO FÁCIL & LIMPAR TV */}
          {activeTab === 'comportamento' ? (
            <div
              role="tabpanel"
              aria-label="Modo Fácil e Limpar TV"
              data-testid="wl-panel-comportamento"
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              {/* Apps da Frente da TV */}
              <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="nl-between">
                  <h3 className="nl-section-title" style={{ fontSize: 15 }}>
                    Apps da Frente da TV (escolha até 4)
                  </h3>
                  <StatusBadge tone="primary">{frontShortcuts.length} / 4 selecionados</StatusBadge>
                </div>
                <div className="nl-between" style={{ gap: 8 }}>
                  <p className="nl-helper" style={{ margin: 0 }}>
                    Clique para ligar ou desligar os atalhos na barra inferior da TV.
                  </p>
                  <label
                    htmlFor="wl-show-common-apps"
                    style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}
                  >
                    <input
                      id="wl-show-common-apps"
                      type="checkbox"
                      checked={showCommonApps}
                      onChange={(e) => setShowCommonApps(e.target.checked)}
                    />
                    Exibir apps da frente
                  </label>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))',
                    gap: 8,
                  }}
                >
                  {availableFrontApps.map((item) => {
                    const selected = frontShortcuts.some((s) => s.package_name === item.package_name);
                    return (
                      <button
                        key={item.package_name}
                        type="button"
                        aria-pressed={selected}
                        className={`nl-btn nl-btn-sm ${selected ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                        style={{ justifyContent: 'space-between', width: '100%' }}
                        onClick={() => toggleFrontShortcut(item)}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.label}
                        </span>
                        {selected ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Plus size={14} aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Abertura Direta na TV (Modo Fácil no Controle Remoto) */}
              <section
                data-testid="auto-open-tv-section"
                className="nl-subcard"
                style={{
                  borderColor: autoOpenTvOnStart ? 'var(--nl-primary-ring)' : undefined,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div className="nl-between">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Tv size={16} aria-hidden="true" style={{ color: 'var(--nl-success)', flexShrink: 0 }} />
                    <h3 style={{ margin: 0, fontSize: 14.5 }}>
                      Abertura Direta na TV (Modo Fácil no Controle Remoto)
                    </h3>
                  </div>
                  <StatusBadge tone={autoOpenTvOnStart ? 'success' : 'neutral'}>
                    {autoOpenTvOnStart
                      ? autoOpenTvDelaySec === 0
                        ? 'Ativo · Imediato'
                        : `Ativo · ${autoOpenTvDelaySec}s`
                      : 'Desligado'}
                  </StatusBadge>
                </div>

                <label
                  htmlFor="wl-auto-open-tv"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    id="wl-auto-open-tv"
                    type="checkbox"
                    checked={autoOpenTvOnStart}
                    onChange={(e) => setAutoOpenTvOnStart(e.target.checked)}
                    style={{ marginTop: 3, flexShrink: 0 }}
                  />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                      Entrar direto no App de TV ao ligar a TV Box
                    </strong>
                    <span className="nl-helper">
                      Ao ligar a TV Box, sua marca aparece e entra sozinha nos canais (basta apertar Voltar para ficar no menu).
                    </span>
                  </span>
                </label>

                <fieldset
                  disabled={!autoOpenTvOnStart}
                  style={{
                    border: 'none',
                    margin: 0,
                    padding: 0,
                    opacity: autoOpenTvOnStart ? 1 : 0.55,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <legend className="nl-label" style={{ marginBottom: 4 }}>
                    Tempo de espera antes de abrir a TV
                  </legend>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                      gap: 8,
                    }}
                  >
                    {[
                      { value: 0, label: 'Imediato (0s)' },
                      { value: 3, label: 'Rápido (3s — Recomendado)' },
                      { value: 5, label: 'Calmo (5s)' },
                    ].map((opt) => {
                      const isSelected = autoOpenTvDelaySec === opt.value;
                      const inputId = `wl-auto-open-delay-${opt.value}`;
                      return (
                        <label
                          key={opt.value}
                          htmlFor={inputId}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: '8px 10px',
                            borderRadius: 10,
                            cursor: autoOpenTvOnStart ? 'pointer' : 'not-allowed',
                            border: isSelected
                              ? '1px solid var(--nl-primary-ring)'
                              : '1px solid var(--nl-border)',
                            background: isSelected
                              ? 'var(--nl-primary-soft)'
                              : 'rgba(255, 255, 255, 0.02)',
                            fontSize: 12.5,
                            fontWeight: isSelected ? 600 : 500,
                            color: 'var(--nl-text)',
                          }}
                        >
                          <input
                            id={inputId}
                            name="auto_open_tv_delay_sec"
                            type="radio"
                            value={opt.value}
                            checked={isSelected}
                            onChange={() => setAutoOpenTvDelaySec(opt.value)}
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </section>

              {/* Limpar TV Turbo & Velocidade da TV Box */}
              <section
                data-testid="cleaner-turbo-section"
                style={{
                  borderTop: '1px solid var(--nl-border-subtle)',
                  paddingTop: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div className="nl-between">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Zap size={16} aria-hidden="true" style={{ color: 'var(--nl-success)', flexShrink: 0 }} />
                    <h3 style={{ margin: 0, fontSize: 15 }}>
                      Limpar TV Turbo &amp; Velocidade da TV Box (Sem Root / Sem ADB)
                    </h3>
                  </div>
                  <StatusBadge tone="success">100% Gratuito</StatusBadge>
                </div>

                <fieldset
                  style={{
                    border: 'none',
                    margin: 0,
                    padding: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <legend className="nl-label" style={{ marginBottom: 4 }}>
                    Modo de limpeza de aplicativos
                  </legend>

                  <label
                    htmlFor="wl-cleaner-mode-safe"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      border: cleanerKeepStandardStreaming
                        ? '1px solid var(--nl-primary-ring)'
                        : '1px solid var(--nl-border)',
                      background: cleanerKeepStandardStreaming
                        ? 'var(--nl-primary-soft)'
                        : 'rgba(255, 255, 255, 0.02)',
                    }}
                  >
                    <input
                      id="wl-cleaner-mode-safe"
                      name="cleaner_mode"
                      type="radio"
                      checked={cleanerKeepStandardStreaming}
                      onChange={() => setCleanerKeepStandardStreaming(true)}
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                        Modo Padrão Seguro
                      </strong>
                      <span className="nl-helper">
                        Mantém seu App de TV, apps escolhidos e sistema protegidos, removendo vírus e apps suspeitos.
                      </span>
                    </span>
                  </label>

                  <label
                    htmlFor="wl-cleaner-mode-lean"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      border: !cleanerKeepStandardStreaming
                        ? '1px solid var(--nl-primary-ring)'
                        : '1px solid var(--nl-border)',
                      background: !cleanerKeepStandardStreaming
                        ? 'var(--nl-primary-soft)'
                        : 'rgba(255, 255, 255, 0.02)',
                    }}
                  >
                    <input
                      id="wl-cleaner-mode-lean"
                      name="cleaner_mode"
                      type="radio"
                      checked={!cleanerKeepStandardStreaming}
                      onChange={() => setCleanerKeepStandardStreaming(false)}
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                        Modo Fábrica Enxuto (Somente Apps Escolhidos)
                      </strong>
                      <span className="nl-helper">
                        Remove tudo o que não for sistema Android, seu app de TV principal ou os atalhos que você marcou acima.
                      </span>
                    </span>
                  </label>
                </fieldset>

                <div
                  className="nl-subcard"
                  style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px' }}
                >
                  <label
                    htmlFor="wl-cleaner-boost-tv"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      id="wl-cleaner-boost-tv"
                      type="checkbox"
                      checked={cleanerAutoBoostOnTvLaunch}
                      onChange={(e) => setCleanerAutoBoostOnTvLaunch(e.target.checked)}
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                        Acelerar RAM automaticamente antes de abrir a TV
                      </strong>
                      <span className="nl-helper">
                        Encerra processos ociosos em segundo plano em &lt; 150ms sem exigir nenhum clique do cliente.
                      </span>
                    </span>
                  </label>

                  <label
                    htmlFor="wl-cleaner-boost-boot"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      cursor: 'pointer',
                      borderTop: '1px solid var(--nl-border-subtle)',
                      paddingTop: 8,
                    }}
                  >
                    <input
                      id="wl-cleaner-boost-boot"
                      type="checkbox"
                      checked={cleanerAutoBoostOnBoot}
                      onChange={(e) => setCleanerAutoBoostOnBoot(e.target.checked)}
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--nl-text)' }}>
                        Otimizar TV Box automaticamente ao ligar
                      </strong>
                      <span className="nl-helper">
                        Libera memória e encerra tarefas secundárias silenciosamente assim que a TV Box inicia.
                      </span>
                    </span>
                  </label>
                </div>

                <div className="nl-inline-note">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>
                    Ajustes do Limpar TV são 100% gratuitos (não consomem cota de imagem nem crédito de alteração).
                  </span>
                </div>
              </section>
            </div>
          ) : null}

          {/* ABA 4: AVANÇADO & VERSÕES */}
          {activeTab === 'avancado' ? (
            <div
              role="tabpanel"
              aria-label="Avançado e Versões"
              data-testid="wl-panel-avancado"
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              {/* Escopo, Layout, Estilo e Barra Superior */}
              <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h3 className="nl-section-title" style={{ fontSize: 15 }}>
                  Escopo e Layout da Tela
                </h3>

                <div className="nl-field">
                  <label htmlFor="wl-scope" className="nl-label">
                    Aplicar para
                  </label>
                  <select
                    id="wl-scope"
                    className="nl-select"
                    value={scope}
                    onChange={(e) =>
                      setScope(e.target.value as 'TENANT_DEFAULT' | 'GROUP' | 'DEVICE')
                    }
                  >
                    <option value="TENANT_DEFAULT">Todas as minhas TVs</option>
                    <option value="GROUP">Grupo específico</option>
                    <option value="DEVICE">1 TV Box específica</option>
                  </select>
                </div>

                {scope === 'GROUP' ? (
                  <div className="nl-field">
                    <label htmlFor="wl-group" className="nl-label">
                      Nome do Grupo
                    </label>
                    <input
                      id="wl-group"
                      required
                      className="nl-input"
                      placeholder="ex.: sala-vip"
                      value={targetId}
                      onChange={(e) => setTargetId(e.target.value)}
                    />
                  </div>
                ) : null}

                {scope === 'DEVICE' ? (
                  <div className="nl-field">
                    <label htmlFor="wl-device" className="nl-label">
                      TV Box Alvo
                    </label>
                    <select
                      id="wl-device"
                      required
                      className="nl-select"
                      value={targetId}
                      onChange={(e) => setTargetId(e.target.value)}
                    >
                      <option value="">Selecione a TV Box...</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.alias || d.model} ({d.id})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className="nl-grid-2">
                  <div className="nl-field">
                    <label htmlFor="wl-layout" className="nl-label">
                      Organização da tela
                    </label>
                    <select
                      id="wl-layout"
                      className="nl-select"
                      value={layoutMode}
                      onChange={(e) =>
                        setLayoutMode(e.target.value as 'hero-cards' | 'grid' | 'compact')
                      }
                    >
                      <option value="hero-cards">Destaque TV + Carrossel lateral (Padrão)</option>
                      <option value="grid">Grade simétrica 50/50</option>
                      <option value="compact">Modo TV focado (sem carrossel lateral)</option>
                    </select>
                  </div>
                  <div className="nl-field">
                    <label htmlFor="wl-icons" className="nl-label">
                      Estilo dos cartões
                    </label>
                    <select
                      id="wl-icons"
                      className="nl-select"
                      value={iconStyle}
                      onChange={(e) =>
                        setIconStyle(e.target.value as 'rounded' | 'sharp' | 'glass')
                      }
                    >
                      <option value="rounded">Arredondado moderno</option>
                      <option value="glass">Vidro amplo</option>
                      <option value="sharp">Reto moderno</option>
                    </select>
                  </div>
                </div>

                <div className="nl-row" style={{ gap: 18 }}>
                  <label
                    htmlFor="wl-show-clock"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}
                  >
                    <input
                      id="wl-show-clock"
                      type="checkbox"
                      checked={showClock}
                      onChange={(e) => setShowClock(e.target.checked)}
                    />
                    Relógio no topo
                  </label>
                  <label
                    htmlFor="wl-show-network"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5 }}
                  >
                    <input
                      id="wl-show-network"
                      type="checkbox"
                      checked={showNetworkBadge}
                      onChange={(e) => setShowNetworkBadge(e.target.checked)}
                    />
                    Indicador de rede
                  </label>
                </div>
              </section>

              {/* Histórico de Versões (movido da coluna sticky para cá) */}
              <section
                data-testid="whitelabel-versions-section"
                style={{
                  borderTop: '1px solid var(--nl-border-subtle)',
                  paddingTop: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div className="nl-between">
                  <h3
                    className="nl-section-title"
                    style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <History size={16} aria-hidden="true" /> Histórico de Versões ({profiles.length})
                  </h3>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => void load()}
                  >
                    <RefreshCw size={13} aria-hidden="true" /> Recarregar
                  </button>
                </div>

                {profiles.length === 0 ? (
                  <EmptyState
                    title="Nenhuma versão publicada ainda"
                    description="Ajuste o visual e clique em Publicar nas TVs para salvar a primeira versão."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {profiles.map((p) => (
                      <div
                        key={p.id}
                        className="nl-subcard"
                        style={{
                          padding: 12,
                          borderColor: p.is_active ? 'var(--nl-primary-ring)' : undefined,
                          background: p.is_active ? 'rgba(12, 92, 171, 0.12)' : undefined,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            {p.name} — {p.display_brand}{' '}
                            <StatusBadge tone={p.is_active ? 'success' : 'neutral'}>
                              v{p.version} {p.is_active ? '• Ativo' : ''}
                            </StatusBadge>
                          </div>
                          <div className="nl-helper">
                            {formatProfileScopeLabel(p.scope)} {p.target_id ? `(${p.target_id})` : ''} •{' '}
                            {formatDateTime(p.updated_at || p.created_at)}
                          </div>
                        </div>
                        <div className="nl-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            onClick={() => {
                              hydrateFromProfile(p, samplePixBrcode, savedPixWhatsapp);
                              setFeedback(`Versão v${p.version} carregada na prévia.`);
                            }}
                          >
                            Carregar
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-primary"
                            disabled={restoringId === p.id}
                            onClick={() => void handleRestore(p.id)}
                          >
                            <RotateCcw size={13} aria-hidden="true" />{' '}
                            {restoringId === p.id ? 'Restaurando...' : 'Restaurar'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {/* Barra de Ações Fixa no Rodapé (sempre visível em qualquer aba) */}
          <div
            data-testid="whitelabel-sticky-actions"
            style={{
              position: 'sticky',
              bottom: 0,
              zIndex: 5,
              background: 'var(--nl-surface)',
              borderTop: '1px solid var(--nl-border)',
              paddingTop: 14,
              paddingBottom: 2,
              marginTop: 'auto',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              disabled={saving}
              onClick={(e) => void handleSave(e, true)}
            >
              Salvar como Nova Versão
            </button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving}>
              <Save size={15} aria-hidden="true" /> {saving ? 'Publicando...' : 'Publicar nas TVs'}
            </button>
          </div>
        </form>
      </div>

      {/* Modal: Enviar Mensagem em Massa para Todas as TVs */}
      <Modal
        open={broadcastModalOpen}
        title="Enviar Mensagem para Todas as TVs"
        subtitle="Escolha um modelo pronto ou escreva o aviso que aparecerá na tela de todos os seus clientes."
        onClose={() => setBroadcastModalOpen(false)}
      >
        <form
          data-testid="whitelabel-broadcast-modal"
          onSubmit={(e) => void handleSendBroadcast(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div className="nl-row" style={{ gap: 6 }}>
            {BROADCAST_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                onClick={() => {
                  setBroadcastTitle(tpl.title);
                  setBroadcastBody(tpl.body);
                  setBroadcastQrMode(tpl.qrMode);
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <div className="nl-field">
            <label htmlFor="wl-broadcast-title" className="nl-label">
              Título da mensagem
            </label>
            <input
              id="wl-broadcast-title"
              required
              className="nl-input"
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
            />
          </div>

          <div className="nl-field">
            <label htmlFor="wl-broadcast-body" className="nl-label">
              Texto exibido na TV
            </label>
            <textarea
              id="wl-broadcast-body"
              required
              className="nl-textarea"
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
            />
          </div>

          <div className="nl-field">
            <label htmlFor="wl-broadcast-qr" className="nl-label">
              Incluir QR Code na mensagem
            </label>
            <select
              id="wl-broadcast-qr"
              className="nl-select"
              value={broadcastQrMode}
              onChange={(e) =>
                setBroadcastQrMode(e.target.value as 'WHATSAPP' | 'PIX' | 'NONE')
              }
            >
              <option value="PIX">QR Code PIX (Pagamento rápido)</option>
              <option value="WHATSAPP">QR Code WhatsApp (Atendimento)</option>
              <option value="NONE">Sem QR Code (somente texto)</option>
            </select>
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              disabled={sendingBroadcast}
              onClick={() => setBroadcastModalOpen(false)}
            >
              Cancelar
            </button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={sendingBroadcast}>
              <Send size={14} aria-hidden="true" />
              {sendingBroadcast ? 'Enviando...' : 'Enviar para Todas as TVs'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Blindagem #2: Modal de Confirmação Antes de Debitar Cota Grátis ou Crédito */}
      <Modal
        open={Boolean(confirmPublish)}
        title="Confirmar Publicação nas TVs"
        subtitle="Revise exatamente qual cota grátis ou crédito de alteração será utilizado antes de confirmar."
        onClose={() => setConfirmPublish(null)}
      >
        {confirmPublish ? (
          <div
            data-testid="whitelabel-confirm-cost-modal"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div className="nl-banner nl-banner-warning" role="status">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {confirmPublish.cost.free_image_will_be_used ? (
                  <div>
                    <strong>Imagem:</strong> Usar sua 1 imagem grátis inclusa no plano.
                  </div>
                ) : null}
                {confirmPublish.cost.free_app_will_be_used ? (
                  <div>
                    <strong>Aplicativo:</strong> Usar sua 1 configuração grátis de app inclusa no plano.
                  </div>
                ) : null}
                {confirmPublish.cost.credits_required > 0 ? (
                  <div>
                    <strong>Créditos de alteração:</strong> Consumir{' '}
                    <strong>{confirmPublish.cost.credits_required} crédito(s) de alteração</strong> —
                    saldo restante:{' '}
                    <strong>
                      {Math.max(
                        0,
                        confirmPublish.cost.current_credits - confirmPublish.cost.credits_required,
                      )}
                    </strong>
                    .
                  </div>
                ) : null}
                {confirmPublish.cost.confirmation_message ? (
                  <div className="nl-helper" style={{ color: '#fef3c7' }}>
                    {confirmPublish.cost.confirmation_message}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                onClick={() => setConfirmPublish(null)}
              >
                Voltar e continuar testando
              </button>
              <button
                type="button"
                className="nl-btn nl-btn-primary"
                disabled={saving}
                onClick={() =>
                  void executePublish(confirmPublish.payload, confirmPublish.asNewVersion)
                }
              >
                <Save size={15} aria-hidden="true" />
                {saving ? 'Publicando...' : 'Confirmar e Publicar nas TVs'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <UpgradePixModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, open: false }))}
        quotas={quotas}
        blockedFeature="Publicação do Visual nas TVs"
        blockedReason={upgradeModal.reason}
        defaultItemCode={upgradeModal.defaultItemCode}
        onOrderPaid={(nextQuotas) => {
          if (nextQuotas) setQuotas(nextQuotas);
          void load();
        }}
      />
    </>
  );
};
