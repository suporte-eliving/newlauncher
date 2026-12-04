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
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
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
  const slideFileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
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

  // Controles de visualização da Prévia 16:9 Cinema 4K (Normal vs Trava PIX + Semântica de Vencimento)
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

  // Apps da Frente clicáveis + Carrossel de 1 a 5 slides (sem telefone/PIX falsos)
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
      setCarouselSlides(
        savedSlides.map((s) => ({
          ...s,
          badge: typeof s.badge === 'string' ? s.badge : '',
          title: typeof s.title === 'string' ? s.title : '',
          subtitle: typeof s.subtitle === 'string' ? s.subtitle : '',
          show_text: typeof s.show_text === 'boolean' ? s.show_text : true,
        })),
      );
    } else {
      setCarouselSlides(
        buildDefaultCarouselSlides({
          whatsapp: wa,
          pixSampleBrcode: brcode,
          bannerTitle: p.banner_title,
          bannerSubtitle: p.banner_subtitle,
          bannerImageUrl: p.banner_image_url,
          brandName: p.display_brand,
          showPix: pixOn,
        }),
      );
    }

    const savedShortcuts = p.front_shortcuts ?? theme.front_shortcuts;
    if (Array.isArray(savedShortcuts) && savedShortcuts.length > 0) {
      setFrontShortcuts(savedShortcuts.map(canonicalizeFrontShortcut));
    } else {
      setFrontShortcuts([...DEFAULT_FRONT_SHORTCUTS]);
    }
  }, []);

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
      setError(err instanceof ApiClientError ? err.message : 'Erro ao carregar perfis White Label.');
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

  const addCarouselSlide = () => {
    setCarouselSlides((prev) => {
      if (prev.length >= MAX_CAROUSEL_SLIDES) return prev;
      const num = prev.length + 1;
      return [
        ...prev,
        {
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
        },
      ];
    });
  };

  const removeCarouselSlide = (id: string) => {
    setCarouselSlides((prev) => prev.filter((s) => s.id !== id));
    if (galleryPickerTarget === `slide:${id}`) {
      setGalleryPickerTarget(null);
    }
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

  const setupFourBanners = () => {
    const hasRealWa = Boolean(buildWhatsappQrUrl(supportWhatsapp));
    const hasRealPixNow = isRealPix(samplePixBrcode);
    setCarouselSlides((prev) => {
      const next: CarouselSlide[] = prev.map((s) => {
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
      return next;
    });
    setActivePreviewSlideIdx(0);
    setFeedback('4 Banners prontos! Agora escolha a imagem de cada Banner 1, 2, 3 e 4.');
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
        setFeedback('Perfil White Label publicado nas TVs! Carrossel, Apps da Frente e visual salvos no histórico.');
      } else {
        await apiClient.createPartnerProfile(payload);
        setFeedback('Nova versão do perfil White Label publicada para suas TVs!');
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
      setError(err instanceof ApiClientError ? err.message : 'Erro ao salvar perfil White Label.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (event: React.FormEvent, asNewVersion = false) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);
    if (!displayBrand.trim() || !primaryButtonLabel.trim() || !profileName.trim()) {
      setError('Preencha o nome exibido na TV, o texto do botão principal e o nome do tema.');
      return;
    }
    if (scope !== 'TENANT_DEFAULT' && !targetId.trim()) {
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
        title="Visual da Minha TV (Prévia 16:9 ao Vivo)"
        subtitle="Tudo semi-preenchido e visual: escolha os apps da frente, personalize o carrossel lateral com QR Code WhatsApp/PIX e visualize a TV em tempo real."
        actions={
          <button type="button" className="nl-btn nl-btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Recarregar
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
                waInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                waInputRef.current?.focus();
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
        {/* Coluna Esquerda: Prévia 16:9 Interativa + Histórico */}
        <div className="nl-wl-sticky-preview" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="nl-card">
            <div className="nl-between" style={{ marginBottom: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Prévia 16:9 Cinema 4K ao Vivo (Smart TV)</h2>
              <div className="nl-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className={`nl-btn nl-btn-sm ${!previewLocked ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                  onClick={() => setPreviewLocked(false)}
                >
                  <Tv size={13} aria-hidden="true" /> Tela Inicial
                </button>
                <button
                  type="button"
                  className={`nl-btn nl-btn-sm ${previewLocked ? 'nl-btn-danger' : 'nl-btn-secondary'}`}
                  onClick={() => setPreviewLocked(true)}
                >
                  <Lock size={13} aria-hidden="true" /> Trava PIX
                </button>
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
            <div className="nl-between" style={{ marginTop: 10 }}>
              <div className="nl-row" style={{ gap: 6 }}>
                <span className="nl-helper">Simular vencimento:</span>
                {(['OK', 'DUE_SOON', 'OVERDUE'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`nl-btn nl-btn-sm ${previewDueStatus === st ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                    style={{ minHeight: 28, padding: '0 8px', fontSize: 11.5 }}
                    onClick={() => setPreviewDueStatus(st)}
                  >
                    {st === 'OK' ? 'Em dia' : st === 'DUE_SOON' ? 'Vence logo' : 'Vencido'}
                  </button>
                ))}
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
                  }}
                >
                  Restaurar Artes Padrão
                </button>
              ) : null}
            </div>
            <div className="nl-banner nl-banner-info" style={{ marginTop: 10, padding: '10px 12px', fontSize: 12.5 }}>
              <ShieldCheck size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                <strong>Teste sem gastar nada:</strong> envie quantas imagens, cores, banners e slides quiser na prévia acima. Sua cota grátis ou crédito de alteração só é debitado ao confirmar em <strong>Publicar nas TVs</strong>.
              </span>
            </div>
          </section>

          <section className="nl-card">
            <div className="nl-between" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 6 }}>
                <History size={16} aria-hidden="true" /> Histórico de Versões ({profiles.length})
              </h2>
            </div>

            {profiles.length === 0 ? (
              <EmptyState
                title="Nenhuma versão publicada ainda"
                description="Ajuste o visual ao lado e clique em Publicar Perfil para salvar a versão v1."
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: '1px solid var(--nl-border)',
                      background: p.is_active ? 'rgba(12, 92, 171, 0.14)' : 'rgba(255,255,255,0.02)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        {p.name} — {p.display_brand}{' '}
                        <StatusBadge tone={p.is_active ? 'success' : 'neutral'}>
                          v{p.version} {p.is_active ? '• Ativo' : ''}
                        </StatusBadge>
                      </div>
                      <div className="nl-helper">
                        {formatProfileScopeLabel(p.scope)} {p.target_id ? `(${p.target_id})` : ''} • {formatDateTime(p.updated_at || p.created_at)}
                      </div>
                    </div>
                    <div className="nl-row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        onClick={() => hydrateFromProfile(p, samplePixBrcode, savedPixWhatsapp)}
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

        {/* Coluna Direita: Editor Semi-Preenchido sem Jargão Técnico */}
        <form
          className="nl-card"
          onSubmit={(e) => void handleSave(e, false)}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <h2 style={{ margin: 0, fontSize: 16 }}>1. Identidade & App Principal da TV</h2>

          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="wl-brand" className="nl-label">Nome exibido na TV</label>
              <input id="wl-brand" required className="nl-input" value={displayBrand} onChange={(e) => setDisplayBrand(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="wl-btn" className="nl-label">Texto do botão principal</label>
              <input id="wl-btn" required className="nl-input" value={primaryButtonLabel} onChange={(e) => setPrimaryButtonLabel(e.target.value)} />
            </div>
          </div>

          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="wl-tvapp-select" className="nl-label">App Principal da TV</label>
              {!customTvPackageMode ? (
                <select
                  id="wl-tvapp-select"
                  className="nl-select"
                  value={tvAppOptions.some((o) => o.pkg === tvAppPackage) ? tvAppPackage : '__custom__'}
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
              <label htmlFor="wl-wa" className="nl-label">WhatsApp de Atendimento</label>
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

          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor="wl-name" className="nl-label">Nome interno deste tema</label>
              <input id="wl-name" required className="nl-input" value={profileName} onChange={(e) => setProfileName(e.target.value)} />
            </div>
            <div className="nl-field">
              <label htmlFor="wl-scope" className="nl-label">Aplicar para</label>
              <select
                id="wl-scope"
                className="nl-select"
                value={scope}
                onChange={(e) => setScope(e.target.value as 'TENANT_DEFAULT' | 'GROUP' | 'DEVICE')}
              >
                <option value="TENANT_DEFAULT">Todas as minhas TVs</option>
                <option value="GROUP">Grupo específico</option>
                <option value="DEVICE">1 TV Box específica</option>
              </select>
            </div>
          </div>

          {scope === 'GROUP' ? (
            <div className="nl-field">
              <label htmlFor="wl-group" className="nl-label">Nome do Grupo</label>
              <input id="wl-group" required className="nl-input" placeholder="ex.: sala-vip" value={targetId} onChange={(e) => setTargetId(e.target.value)} />
            </div>
          ) : null}

          {scope === 'DEVICE' ? (
            <div className="nl-field">
              <label htmlFor="wl-device" className="nl-label">TV Box Alvo</label>
              <select id="wl-device" required className="nl-select" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">Selecione a TV Box...</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.alias || d.model} ({d.id})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="nl-row" style={{ gap: 18 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showDueDateOnTv}
                onChange={(e) => setShowDueDateOnTv(e.target.checked)}
              />
              Exibir dia de vencimento no topo da TV
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showPixOnTv}
                onChange={(e) => setShowPixOnTv(e.target.checked)}
              />
              Mostrar QR Code PIX na TV
            </label>
          </div>

          {/* Abertura Direta na TV (Modo Fácil no Controle Remoto — v4.3) */}
          <section
            data-testid="auto-open-tv-section"
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              border: autoOpenTvOnStart
                ? '1px solid var(--nl-primary-ring)'
                : '1px solid var(--nl-border)',
              background: autoOpenTvOnStart
                ? 'linear-gradient(135deg, rgba(12, 92, 171, 0.12), rgba(16, 185, 129, 0.08))'
                : 'rgba(255, 255, 255, 0.025)',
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
                  Perfeito para clientes que não sabem mexer no controle: ao ligar a TV Box, a tela da sua marca aparece e entra sozinha nos canais (basta apertar Voltar ou as setas para ficar no menu).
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

          {/* 2. Apps da Frente da TV (Botões Clicáveis Visuais!) */}
          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 14 }}>
            <div className="nl-between" style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>2. Apps da Frente da TV (escolha até 4)</h3>
              <StatusBadge tone="primary">{frontShortcuts.length} / 4 selecionados</StatusBadge>
            </div>
            <p className="nl-helper" style={{ marginTop: 0, marginBottom: 10 }}>
              Clique para ligar ou desligar os cartões exibidos na barra inferior da TV.
            </p>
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
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
                    {selected ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Limpar TV Turbo & Velocidade da TV Box (Sem Root / Sem ADB) */}
          <section
            data-testid="cleaner-turbo-section"
            style={{
              borderTop: '1px solid var(--nl-border)',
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
                  3. Limpar TV Turbo &amp; Velocidade da TV Box (Sem Root / Sem ADB)
                </h3>
              </div>
              <StatusBadge tone="success">100% Gratuito</StatusBadge>
            </div>
            <p className="nl-helper" style={{ margin: 0 }}>
              Define o que o botão Limpar TV preserva na TV Box do cliente (sempre respeitando o seu app de TV principal e os atalhos marcados acima) e ativa aceleração automática de RAM.
            </p>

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
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--nl-border)',
                background: 'rgba(255, 255, 255, 0.02)',
              }}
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
                  borderTop: '1px solid var(--nl-border)',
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

            <div
              className="nl-banner nl-banner-info"
              style={{ margin: 0, padding: '9px 12px', fontSize: 12.5 }}
            >
              <ShieldCheck size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Ajustes do Limpar TV são 100% gratuitos (não consomem cota de imagem nem crédito de alteração).
              </span>
            </div>
          </section>

          {/* 4. Banners da TV — Banner 1, 2, 3, 4... (Livre até 6 banners) */}
          <section
            data-testid="banners-editor-section"
            style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div className="nl-between" style={{ gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  4. Banners da TV — Banner 1, 2, 3, 4 ({carouselSlides.length}/{MAX_CAROUSEL_SLIDES})
                </h3>
                <span className="sr-only">
                  Carrossel Lateral da TV ({carouselSlides.length}/{Math.max(5, carouselSlides.length)} slides)
                </span>
                <p className="nl-helper" style={{ margin: '2px 0 0' }}>
                  Escolha livremente uma imagem para cada Banner 1, 2, 3, 4 ou tire o texto para deixar só a sua arte limpa.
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
                    <Images size={14} aria-hidden="true" /> Montar 4 Banners (1, 2, 3, 4)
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

            {carouselSlides.length > 0 ? (
              <div className="nl-row" style={{ gap: 6 }} aria-label="Atalhos rápidos de banners">
                {carouselSlides.map((s, idx) => (
                  <button
                    key={`quick-tab-${s.id}`}
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    style={{ padding: '0 10px', fontSize: 12 }}
                    onClick={() => focusSlideInPreview(s.id)}
                  >
                    Banner {idx + 1}
                    {s.image_url ? ' • Com foto' : ''}
                  </button>
                ))}
              </div>
            ) : null}

            {carouselSlides.length === 0 ? (
              <div
                style={{
                  padding: 16,
                  borderRadius: 10,
                  border: '1px dashed var(--nl-border-strong)',
                  background: 'rgba(255,255,255,0.02)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  textAlign: 'center',
                }}
              >
                <span className="nl-helper">
                  Nenhum banner adicionado ainda. Clique abaixo para criar seus banners livres.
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
                    <Images size={14} aria-hidden="true" /> Montar 4 Banners (1, 2, 3, 4)
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {carouselSlides.map((slide, idx) => {
                  const bannerNum = idx + 1;
                  const isShowText = slide.show_text !== false;
                  const galleryOpen = galleryPickerTarget === `slide:${slide.id}`;
                  return (
                    <div
                      key={slide.id}
                      data-testid={`banner-slide-card-${bannerNum}`}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        border: '1px solid var(--nl-border)',
                        background: 'rgba(255,255,255,0.025)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div className="nl-between" style={{ gap: 8 }}>
                        <div className="nl-row" style={{ gap: 8 }}>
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
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
                            <input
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

                      {/* Imagem individual deste Banner */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          flexWrap: 'wrap',
                          padding: 10,
                          borderRadius: 10,
                          background: 'rgba(9, 9, 11, 0.5)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                        }}
                      >
                        <div
                          style={{
                            width: 92,
                            height: 54,
                            borderRadius: 8,
                            overflow: 'hidden',
                            border: '1px solid var(--nl-border)',
                            background: 'rgba(255, 255, 255, 0.04)',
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
                                padding: 4,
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

                      {/* Seletor inline "Minhas Imagens" para este Banner */}
                      {galleryOpen ? (
                        <div
                          data-testid={`banner-slide-gallery-${bannerNum}`}
                          style={{
                            padding: 10,
                            borderRadius: 10,
                            background: 'rgba(12, 92, 171, 0.10)',
                            border: '1px solid rgba(59, 130, 246, 0.32)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          <div className="nl-between">
                            <strong style={{ fontSize: 12.5 }}>
                              Escolha uma imagem já enviada para o Banner {bannerNum}:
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
                                    data-testid={`gallery-pick-${bannerNum}-${asset.id}`}
                                    onClick={() =>
                                      handleSelectAssetForSlide(slide.id, bannerNum, asset)
                                    }
                                    style={{
                                      padding: 4,
                                      borderRadius: 8,
                                      border: isChosen
                                        ? '2px solid #10b981'
                                        : '1px solid var(--nl-border-strong)',
                                      background: 'rgba(9, 9, 11, 0.72)',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 4,
                                      color: 'var(--nl-text)',
                                      minHeight: 44,
                                    }}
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
                                        textAlign: 'left',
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
                          className="nl-banner nl-banner-info"
                          data-testid={`banner-slide-image-only-notice-${bannerNum}`}
                          style={{
                            margin: 0,
                            padding: '8px 10px',
                            fontSize: 12,
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <ImageIcon size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                            {slide.type === 'BANNER'
                              ? 'Modo Somente Imagem ativo: a TV exibe apenas a sua arte limpa, sem texto por cima.'
                              : 'Texto oculto. Como o tipo ainda exibe QR Code, clique ao lado se quiser deixar SOMENTE a imagem limpa.'}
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
                        <>
                          <div className="nl-grid-3">
                            <div className="nl-field">
                              <label htmlFor={`wl-slide-badge-${bannerNum}`} className="nl-label">
                                Etiqueta (opcional)
                              </label>
                              <input
                                id={`wl-slide-badge-${bannerNum}`}
                                aria-label={`Selo do slide ${bannerNum}`}
                                className="nl-input"
                                placeholder="Deixe vazio se não quiser etiqueta"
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
                                placeholder="Deixe vazio se não quiser título"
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
                                placeholder="Deixe vazio se não quiser subtítulo"
                                value={slide.subtitle}
                                onChange={(e) => updateSlide(slide.id, { subtitle: e.target.value })}
                              />
                            </div>
                          </div>
                        </>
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
                            className="nl-input"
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
                })}
              </div>
            )}
          </section>

          {/* 5. Imagens Principais (Logo, Destaque Principal, Fundo), Cores e Layout */}
          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>5. Imagens Principais, Destaque da TV, Cores e Layout</h3>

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
                    label: 'Banner Principal (Destaque da TV)',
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
                    data-testid={`main-asset-card-${slot.kind.toLowerCase()}`}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      border: '1px solid var(--nl-border)',
                      background: 'rgba(255,255,255,0.025)',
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
                        border: '1px solid var(--nl-border)',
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
                          Usando arte padrão
                        </span>
                      )}
                    </div>
                    <input
                      id={slot.inputId}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="nl-input"
                      disabled={uploadingKind === slot.kind}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.currentTarget.value = '';
                        void handleAssetUpload(slot.kind, file);
                      }}
                    />
                    {uploadingKind === slot.kind ? (
                      <span className="nl-helper">
                        <Upload size={11} aria-hidden="true" /> Enviando...
                      </span>
                    ) : null}
                    <div className="nl-row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        data-testid={`main-asset-gallery-btn-${slot.kind.toLowerCase()}`}
                        onClick={() =>
                          setGalleryPickerTarget((prev) => (prev === slot.kind ? null : slot.kind))
                        }
                      >
                        <Images size={13} aria-hidden="true" /> Minhas Imagens
                      </button>
                      {slot.url || slot.assetId ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-danger"
                          data-testid={`main-asset-clear-btn-${slot.kind.toLowerCase()}`}
                          onClick={() => handleClearMainAsset(slot.kind)}
                        >
                          <Trash2 size={13} aria-hidden="true" /> Remover
                        </button>
                      ) : null}
                    </div>

                    {isGalleryOpen ? (
                      <div
                        data-testid={`main-asset-gallery-${slot.kind.toLowerCase()}`}
                        style={{
                          padding: 8,
                          borderRadius: 8,
                          background: 'rgba(12, 92, 171, 0.12)',
                          border: '1px solid rgba(59, 130, 246, 0.32)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        {partnerAssets.length === 0 ? (
                          <span className="nl-helper">Nenhuma imagem enviada ainda.</span>
                        ) : (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                            {partnerAssets.map((asset) => {
                              const thumb = asset.signed_url || asset.url;
                              return (
                                <button
                                  key={`${slot.kind}-${asset.id}`}
                                  type="button"
                                  onClick={() => handleSelectAssetForMain(slot.kind, asset)}
                                  style={{
                                    padding: 3,
                                    borderRadius: 6,
                                    border:
                                      slot.assetId === asset.id
                                        ? '2px solid #10b981'
                                        : '1px solid var(--nl-border)',
                                    background: 'rgba(9, 9, 11, 0.72)',
                                    cursor: 'pointer',
                                    minHeight: 44,
                                  }}
                                >
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={asset.filename}
                                      style={{ width: '100%', height: 42, objectFit: 'cover', borderRadius: 4, display: 'block' }}
                                    />
                                  ) : (
                                    <span className="nl-helper">{asset.filename}</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Texto do Banner Principal (Destaque da TV — Cartão Assistir TV) */}
            <div
              data-testid="hero-text-settings-box"
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--nl-border)',
                background: 'rgba(255,255,255,0.025)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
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
                <div
                  className="nl-banner nl-banner-info"
                  data-testid="hero-image-only-notice"
                  style={{ margin: 0, padding: '8px 10px', fontSize: 12 }}
                >
                  <ImageIcon size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    Modo Somente Imagem ativo no Banner Principal: a TV exibe apenas a imagem limpa e o botão {primaryButtonLabel || 'Assistir TV'}.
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

            <div className="nl-grid-3">
              <div className="nl-field">
                <label htmlFor="wl-c-prim" className="nl-label">Cor Principal</label>
                <input id="wl-c-prim" type="color" className="nl-input" style={{ padding: 4 }} value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
              </div>
              <div className="nl-field">
                <label htmlFor="wl-c-acc" className="nl-label">Cor de Destaque</label>
                <input id="wl-c-acc" type="color" className="nl-input" style={{ padding: 4 }} value={accentColor} onChange={(e) => setAccentColor(e.target.value)} />
              </div>
              <div className="nl-field">
                <label htmlFor="wl-c-bg" className="nl-label">Cor de Fundo</label>
                <input id="wl-c-bg" type="color" className="nl-input" style={{ padding: 4 }} value={backgroundColor} onChange={(e) => setBackgroundColor(e.target.value)} />
              </div>
            </div>

            <div className="nl-grid-2">
              <div className="nl-field">
                <label htmlFor="wl-layout" className="nl-label">Organização da tela</label>
                <select id="wl-layout" className="nl-select" value={layoutMode} onChange={(e) => setLayoutMode(e.target.value as 'hero-cards' | 'grid' | 'compact')}>
                  <option value="hero-cards">Destaque TV + Carrossel lateral (Padrão)</option>
                  <option value="grid">Grade simétrica 50/50</option>
                  <option value="compact">Modo TV focado (sem carrossel lateral)</option>
                </select>
              </div>
              <div className="nl-field">
                <label htmlFor="wl-icons" className="nl-label">Estilo dos cartões</label>
                <select id="wl-icons" className="nl-select" value={iconStyle} onChange={(e) => setIconStyle(e.target.value as 'rounded' | 'sharp' | 'glass')}>
                  <option value="rounded">Arredondado moderno</option>
                  <option value="glass">Glass amplo</option>
                  <option value="sharp">Reto moderno</option>
                </select>
              </div>
            </div>

            <div className="nl-row" style={{ gap: 18 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={showCommonApps} onChange={(e) => setShowCommonApps(e.target.checked)} />
                Exibir apps da frente
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={showClock} onChange={(e) => setShowClock(e.target.checked)} />
                Relógio no topo
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={showNetworkBadge} onChange={(e) => setShowNetworkBadge(e.target.checked)} />
                Indicador de rede
              </label>
            </div>
          </section>

          <div className="nl-row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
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
        blockedFeature="Publicação White Label nas TVs"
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
