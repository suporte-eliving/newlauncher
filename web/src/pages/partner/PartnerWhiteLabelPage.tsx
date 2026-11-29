import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  History,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Tv,
  Upload,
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
  CarouselSlide,
  CarouselSlideType,
  CustomerDueStatus,
  DeviceItem,
  FrontShortcutItem,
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
    subtitle: 'Fora da VPN',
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

export const PartnerWhiteLabelPage: React.FC = () => {
  const inRouter = useInRouterContext();
  const waInputRef = useRef<HTMLInputElement | null>(null);
  const [profiles, setProfiles] = useState<LauncherProfile[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [samplePixBrcode, setSamplePixBrcode] = useState<string | null>(null);
  const [savedPixKey, setSavedPixKey] = useState<string>('');
  const [savedPixWhatsapp, setSavedPixWhatsapp] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<string | null>(null);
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

  // Estado semi-preenchido do Editor White Label v3.0
  const [editingId, setEditingId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('Perfil Padrão Smart TV');
  const [scope, setScope] = useState<'TENANT_DEFAULT' | 'GROUP' | 'DEVICE'>('TENANT_DEFAULT');
  const [targetId, setTargetId] = useState('');
  const [displayBrand, setDisplayBrand] = useState('Minha TV Premium');
  const [primaryButtonLabel, setPrimaryButtonLabel] = useState('Assistir TV');
  const [tvAppPackage, setTvAppPackage] = useState('');
  const [customTvPackageMode, setCustomTvPackageMode] = useState(false);
  const [bannerTitle, setBannerTitle] = useState('Indique um Amigo');
  const [bannerSubtitle, setBannerSubtitle] = useState('Qualidade e estabilidade na sua Smart TV');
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
      setBannerTitle(p.banner_title || 'Indique um Amigo');
      setBannerSubtitle(p.banner_subtitle || 'Qualidade e estabilidade na sua Smart TV');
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
      setCarouselSlides(savedSlides);
    } else {
      setCarouselSlides(
        buildDefaultCarouselSlides({
          whatsapp: wa,
          pixSampleBrcode: brcode,
          bannerTitle: p.banner_title,
          bannerSubtitle: p.banner_subtitle,
          bannerImageUrl: p.banner_image_url,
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
      const [profs, devs, appList, pixCfg, quotaRes] = await Promise.all([
        apiClient.getPartnerProfiles(true),
        apiClient.getPartnerDevices().catch(() => []),
        apiClient.getPartnerApplications().catch(() => []),
        apiClient.getPartnerPixConfig().catch(() => null),
        apiClient.getPartnerQuotas().catch(() => null),
      ]);
      setProfiles(profs);
      setDevices(devs);
      setApps(appList);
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

  // Gerenciamento de slides do Carrossel (1 a 5 slides)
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
      if (prev.length >= 5) return prev;
      const num = prev.length + 1;
      return [
        ...prev,
        {
          id: `slide-${Date.now()}-${num}`,
          type: 'BANNER',
          badge: `DESTAQUE ${num}`,
          title: 'Novidade para você',
          subtitle: 'Fale com nosso atendimento no WhatsApp',
          duration_sec: 8,
          enabled: true,
        },
      ];
    });
  };

  const removeCarouselSlide = (id: string) => {
    setCarouselSlides((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((s) => s.id !== id);
    });
  };

  const handleAssetUpload = async (
    kind: 'LOGO' | 'BANNER' | 'BACKGROUND',
    file: File | null,
  ) => {
    if (!file) return;
    setUploadingKind(kind);
    setError(null);
    const localPreviewUrl = URL.createObjectURL(file);
    try {
      const res = await apiClient.uploadPartnerAsset(kind, file);
      const resolvedUrl = res.signed_url || res.url || localPreviewUrl;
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

  const resolvedSlides = useMemo(
    () =>
      carouselSlides.map((slide) => {
        if (slide.type === 'WHATSAPP') {
          return { ...slide, qr_content: buildWhatsappQrUrl(supportWhatsapp) };
        }
        if (slide.type === 'PIX') {
          const validPixQr = isRealPix(samplePixBrcode)
            ? samplePixBrcode
            : isRealPix(slide.qr_content)
              ? slide.qr_content
              : null;
          return { ...slide, qr_content: validPixQr };
        }
        return slide;
      }),
    [carouselSlides, supportWhatsapp, samplePixBrcode],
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
    setSaving(true);
    setError(null);
    setFeedback(null);
    const payload: Record<string, unknown> = {
      ...liveProfileDraft,
      theme: themePayload,
      theme_json: themePayload,
      layout: layoutPayload,
      layout_json: layoutPayload,
      common_apps: parsedCommonApps,
      common_apps_json: parsedCommonApps,
      carousel_slides: resolvedSlides,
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
    setError(null);
    setFeedback(null);
    try {
      await apiClient.restorePartnerProfile(profileId);
      setFeedback('Versão anterior restaurada e ativada com sucesso!');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao restaurar versão.');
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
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
              dueDateLabel="Vencimento: Dia 10"
              dueStatus={previewDueStatus}
              locked={previewLocked}
              samplePixBrcode={samplePixBrcode}
              resolvedLogoUrl={logoUrl}
              resolvedBannerUrl={bannerUrl}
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
                        onClick={() => void handleRestore(p.id)}
                      >
                        <RotateCcw size={13} aria-hidden="true" /> Restaurar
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
              Clique para ligar ou desligar os cartões exibidos na barra inferior da TV. Apps comuns funcionam direto fora da VPN.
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
                    Mantém sua TV + apps escolhidos na frente + YouTube, Netflix e streamings oficiais, removendo vírus e apps suspeitos.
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

          {/* 4. Carrossel do Banner Lateral (1 a 5 slides) */}
          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 14 }}>
            <div className="nl-between" style={{ marginBottom: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  4. Carrossel Lateral da TV ({carouselSlides.length}/5 slides)
                </h3>
                <p className="nl-helper" style={{ margin: '2px 0 0' }}>
                  Alterna automaticamente na TV entre atendimento WhatsApp, pagamento PIX e seus avisos.
                </p>
              </div>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                disabled={carouselSlides.length >= 5}
                onClick={addCarouselSlide}
              >
                <Plus size={14} aria-hidden="true" /> Adicionar Slide
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {carouselSlides.map((slide, idx) => (
                <div
                  key={slide.id}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid var(--nl-border)',
                    background: 'rgba(255,255,255,0.025)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div className="nl-between">
                    <div className="nl-row" style={{ gap: 8 }}>
                      <StatusBadge tone={slide.type === 'PIX' ? 'success' : slide.type === 'WHATSAPP' ? 'primary' : 'warning'}>
                        Slide {idx + 1} • {formatSlideTypeLabel(slide.type)}
                      </StatusBadge>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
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
                        style={{ minHeight: 30, padding: '0 8px' }}
                        aria-label={`Mover slide ${idx + 1} para cima`}
                        disabled={idx === 0}
                        onClick={() => moveSlide(idx, -1)}
                      >
                        <ArrowUp size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        style={{ minHeight: 30, padding: '0 8px' }}
                        aria-label={`Mover slide ${idx + 1} para baixo`}
                        disabled={idx === carouselSlides.length - 1}
                        onClick={() => moveSlide(idx, 1)}
                      >
                        <ArrowDown size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-danger"
                        style={{ minHeight: 30, padding: '0 8px' }}
                        aria-label={`Remover slide ${idx + 1}`}
                        disabled={carouselSlides.length <= 1}
                        onClick={() => removeCarouselSlide(slide.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="nl-grid-3">
                    <select
                      aria-label={`Tipo do slide ${idx + 1}`}
                      className="nl-select"
                      value={slide.type}
                      onChange={(e) =>
                        updateSlide(slide.id, { type: e.target.value as CarouselSlideType })
                      }
                    >
                      <option value="WHATSAPP">WhatsApp (QR Code)</option>
                      <option value="PIX">Pagamento PIX (QR Code)</option>
                      <option value="BANNER">Banner / Promoção</option>
                    </select>
                    <input
                      aria-label={`Selo do slide ${idx + 1}`}
                      className="nl-input"
                      placeholder="Selo (ex.: ATENDIMENTO)"
                      value={slide.badge}
                      onChange={(e) => updateSlide(slide.id, { badge: e.target.value })}
                    />
                    <input
                      aria-label={`Duração em segundos do slide ${idx + 1}`}
                      type="number"
                      min={3}
                      max={30}
                      className="nl-input"
                      value={slide.duration_sec}
                      onChange={(e) =>
                        updateSlide(slide.id, { duration_sec: Number(e.target.value) || 8 })
                      }
                    />
                  </div>
                  <div className="nl-grid-2">
                    <input
                      aria-label={`Título do slide ${idx + 1}`}
                      className="nl-input"
                      placeholder="Título do slide"
                      value={slide.title}
                      onChange={(e) => updateSlide(slide.id, { title: e.target.value })}
                    />
                    <input
                      aria-label={`Subtítulo do slide ${idx + 1}`}
                      className="nl-input"
                      placeholder="Subtítulo ou telefone"
                      value={slide.subtitle}
                      onChange={(e) => updateSlide(slide.id, { subtitle: e.target.value })}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 5. Uploads, Cores e Layout */}
          <section style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>5. Imagens, Cores e Layout (Opcional)</h3>

            <div className="nl-grid-3">
              <div className="nl-field">
                <label htmlFor="wl-up-logo" className="nl-label">Logo (PNG/WEBP)</label>
                <input
                  id="wl-up-logo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="nl-input"
                  disabled={uploadingKind === 'LOGO'}
                  onChange={(e) => void handleAssetUpload('LOGO', e.target.files?.[0] ?? null)}
                />
                {uploadingKind === 'LOGO' ? <span className="nl-helper"><Upload size={11} /> Enviando...</span> : null}
              </div>
              <div className="nl-field">
                <label htmlFor="wl-up-banner" className="nl-label">Imagem do Banner</label>
                <input
                  id="wl-up-banner"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="nl-input"
                  disabled={uploadingKind === 'BANNER'}
                  onChange={(e) => void handleAssetUpload('BANNER', e.target.files?.[0] ?? null)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor="wl-up-bg" className="nl-label">Imagem de Fundo</label>
                <input
                  id="wl-up-bg"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="nl-input"
                  disabled={uploadingKind === 'BACKGROUND'}
                  onChange={(e) => void handleAssetUpload('BACKGROUND', e.target.files?.[0] ?? null)}
                />
              </div>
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
