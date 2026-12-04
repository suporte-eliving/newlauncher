import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Images,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type {
  BrandingAssetItem,
  CarouselSlide,
  DeviceItem,
  DeviceScope,
  DeviceVisualOverridePayload,
  DeviceVisualOverrideResponse,
  LauncherProfile,
  LauncherThemeConfig,
  PinnedCardMessageValue,
} from '../types/api';
import { formatBytes, parseJsonSafe } from '../utils/format';
import { resizeImageForTvBox } from '../utils/imageResize';
import { TvLauncherPreview16x9 } from './TvLauncherPreview16x9';
import { ErrorBanner, LoadingBlock, Modal, StatusBadge } from './ui';

const ACCENT_SWATCHES: ReadonlyArray<{ hex: string; name: string }> = [
  { hex: '#0C5CAB', name: 'Azul Safira' },
  { hex: '#10b981', name: 'Verde Esmeralda' },
  { hex: '#7c3aed', name: 'Roxo Cinema' },
  { hex: '#e11d48', name: 'Vermelho Rubi' },
  { hex: '#d97706', name: 'Âmbar Dourado' },
  { hex: '#0284c7', name: 'Azul Celeste' },
  { hex: '#14b8a6', name: 'Turquesa' },
  { hex: '#f43f5e', name: 'Coral Vivo' },
];

type AssetSlot = 'banner' | 'background' | 'logo';

function extractPinnedText(value?: PinnedCardMessageValue | null): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const parts = [value.title, value.subtitle].filter((p) => typeof p === 'string' && p.trim());
  return parts.join(' — ');
}

export interface DeviceVisualOverrideModalProps {
  device: DeviceItem | null;
  scope: DeviceScope;
  onClose: () => void;
  onSaved?: (response: DeviceVisualOverrideResponse) => void | Promise<void>;
}

export const DeviceVisualOverrideModal: React.FC<DeviceVisualOverrideModalProps> = ({
  device,
  scope,
  onClose,
  onSaved,
}) => {
  const idBase = useId().replace(/:/g, '');
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<AssetSlot | null>(null);
  const [galleryPickerSlot, setGalleryPickerSlot] = useState<AssetSlot | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [resizeNote, setResizeNote] = useState<string | null>(null);

  const [serverHasOverride, setServerHasOverride] = useState(false);
  const [inheritedProfile, setInheritedProfile] = useState<LauncherProfile | null>(null);
  const [assets, setAssets] = useState<BrandingAssetItem[]>([]);

  // Campos de override (null/vazio = herda da marca)
  const [bannerAssetId, setBannerAssetId] = useState<string | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [backgroundAssetId, setBackgroundAssetId] = useState<string | null>(null);
  const [backgroundPreviewUrl, setBackgroundPreviewUrl] = useState<string | null>(null);
  const [logoAssetId, setLogoAssetId] = useState<string | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);

  const [showHeroText, setShowHeroText] = useState<boolean>(true);
  const [showHeroTextTouched, setShowHeroTextTouched] = useState(false);
  const [bannerTitle, setBannerTitle] = useState<string>('');
  const [bannerTitleTouched, setBannerTitleTouched] = useState(false);
  const [bannerSubtitle, setBannerSubtitle] = useState<string>('');
  const [bannerSubtitleTouched, setBannerSubtitleTouched] = useState(false);

  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [pinnedCardMessage, setPinnedCardMessage] = useState<string>('');
  const [useCustomCarousel, setUseCustomCarousel] = useState(false);
  const [customCarouselSlides, setCustomCarouselSlides] = useState<CarouselSlide[]>([]);
  const [autoOpenMode, setAutoOpenMode] = useState<'inherit' | 'off' | 'custom'>('inherit');
  const [autoOpenSeconds, setAutoOpenSeconds] = useState<number>(3);
  const [masterJustification, setMasterJustification] = useState('');

  const hydrateFromResponse = useCallback((res: DeviceVisualOverrideResponse) => {
    const ov = res.override || {};
    const inherited = res.inherited_profile;
    const inheritedTheme = parseJsonSafe<LauncherThemeConfig>(
      inherited?.theme ?? inherited?.theme_json,
      {},
    );
    const inheritedShowText =
      typeof inherited?.show_hero_text === 'boolean'
        ? inherited.show_hero_text
        : typeof inheritedTheme.show_hero_text === 'boolean'
          ? inheritedTheme.show_hero_text
          : true;

    setServerHasOverride(Boolean(res.has_override));
    setInheritedProfile(inherited ?? null);

    setBannerAssetId(ov.banner_asset_id ?? null);
    setBannerPreviewUrl(ov.banner_image_url ?? null);
    setBackgroundAssetId(ov.background_asset_id ?? null);
    setBackgroundPreviewUrl(ov.background_url ?? null);
    setLogoAssetId(ov.logo_asset_id ?? null);
    setLogoPreviewUrl(ov.logo_url ?? null);

    if (typeof ov.show_hero_text === 'boolean') {
      setShowHeroText(ov.show_hero_text);
      setShowHeroTextTouched(true);
    } else {
      setShowHeroText(inheritedShowText);
      setShowHeroTextTouched(false);
    }

    if (typeof ov.banner_title === 'string') {
      setBannerTitle(ov.banner_title);
      setBannerTitleTouched(true);
    } else {
      setBannerTitle('');
      setBannerTitleTouched(false);
    }

    if (typeof ov.banner_subtitle === 'string') {
      setBannerSubtitle(ov.banner_subtitle);
      setBannerSubtitleTouched(true);
    } else {
      setBannerSubtitle('');
      setBannerSubtitleTouched(false);
    }

    setAccentColor(ov.accent_color ?? null);
    setPinnedCardMessage(extractPinnedText(ov.pinned_card_message));

    if (Array.isArray(ov.carousel_slides) && ov.carousel_slides.length > 0) {
      setUseCustomCarousel(true);
      setCustomCarouselSlides(ov.carousel_slides);
    } else {
      setUseCustomCarousel(false);
      setCustomCarouselSlides([]);
    }

    if (ov.auto_open_tv_on_start === false) {
      setAutoOpenMode('off');
      setAutoOpenSeconds(3);
    } else if (typeof ov.auto_open_tv_seconds === 'number') {
      setAutoOpenMode('custom');
      setAutoOpenSeconds(Math.min(10, Math.max(0, Math.round(ov.auto_open_tv_seconds))));
    } else {
      setAutoOpenMode('inherit');
      const inheritedDelay =
        inherited?.auto_open_tv_delay_sec ?? inheritedTheme.auto_open_tv_delay_sec ?? 3;
      setAutoOpenSeconds(Math.min(10, Math.max(0, Math.round(Number(inheritedDelay) || 3))));
    }
  }, []);

  const load = useCallback(async () => {
    if (!device) return;
    setLoading(true);
    setError(null);
    setFeedback(null);
    setResizeNote(null);
    setConfirmResetOpen(false);
    setGalleryPickerSlot(null);
    try {
      const [overrideRes, assetList] = await Promise.all([
        apiClient.getDeviceVisualOverride(scope, device.id),
        (scope === 'master'
          ? apiClient.getMasterAssets(device.tenant_id)
          : apiClient.getPartnerAssets()
        ).catch(() => []),
      ]);
      hydrateFromResponse(overrideRes);
      setAssets(assetList);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível carregar as configurações visuais desta TV Box.',
      );
    } finally {
      setLoading(false);
    }
  }, [device, scope, hydrateFromResponse]);

  useEffect(() => {
    if (device) {
      void load();
    } else {
      setError(null);
      setFeedback(null);
      setResizeNote(null);
      setConfirmResetOpen(false);
      setGalleryPickerSlot(null);
    }
  }, [device, load]);

  const hasLocalCustomizations = useMemo(() => {
    return Boolean(
      bannerAssetId ||
        backgroundAssetId ||
        logoAssetId ||
        showHeroTextTouched ||
        (bannerTitleTouched && bannerTitle.trim() !== '') ||
        (bannerSubtitleTouched && bannerSubtitle.trim() !== '') ||
        accentColor ||
        pinnedCardMessage.trim() ||
        (useCustomCarousel && customCarouselSlides.length > 0) ||
        autoOpenMode !== 'inherit',
    );
  }, [
    bannerAssetId,
    backgroundAssetId,
    logoAssetId,
    showHeroTextTouched,
    bannerTitleTouched,
    bannerTitle,
    bannerSubtitleTouched,
    bannerSubtitle,
    accentColor,
    pinnedCardMessage,
    useCustomCarousel,
    customCarouselSlides.length,
    autoOpenMode,
  ]);

  const isCustomizedBadge = serverHasOverride || hasLocalCustomizations;

  const livePreviewProfile = useMemo<Partial<LauncherProfile>>(() => {
    const base = inheritedProfile ?? device?.launcher_profile ?? {
      display_brand: device?.alias || device?.model || 'Minha TV',
      primary_button_label: 'Assistir TV',
    };
    const baseTheme = parseJsonSafe<LauncherThemeConfig>(base.theme ?? base.theme_json, {});
    const resolvedAccent = accentColor || baseTheme.accentColor || baseTheme.accent || '#10b981';

    const baseSlides = useCustomCarousel && customCarouselSlides.length > 0
      ? customCarouselSlides
      : base.carousel_slides ?? baseTheme.carousel_slides;

    const pinnedTrim = pinnedCardMessage.trim();
    const effectiveSlides: CarouselSlide[] | undefined = pinnedTrim
      ? [
          {
            id: 'device-pinned-message',
            type: 'BANNER',
            badge: 'AVISO DA TV',
            title: pinnedTrim,
            subtitle: device?.customer_name ? `Para ${device.customer_name}` : 'Aviso exclusivo desta TV',
            show_text: true,
            duration_sec: 10,
            enabled: true,
          },
          ...(Array.isArray(baseSlides)
            ? baseSlides.filter((s) => s.id !== 'device-pinned-message')
            : []),
        ]
      : baseSlides;

    const effectiveAutoOpenOnStart =
      autoOpenMode === 'off'
        ? false
        : autoOpenMode === 'custom'
          ? true
          : base.auto_open_tv_on_start;
    const effectiveAutoOpenDelay =
      autoOpenMode === 'custom' ? autoOpenSeconds : base.auto_open_tv_delay_sec;

    const effectiveBannerTitle =
      bannerTitleTouched && bannerTitle.trim() !== ''
        ? bannerTitle.trim()
        : base.banner_title ?? undefined;
    const effectiveBannerSubtitle =
      bannerSubtitleTouched && bannerSubtitle.trim() !== ''
        ? bannerSubtitle.trim()
        : base.banner_subtitle ?? undefined;

    return {
      ...base,
      tv_app_package: device?.tv_app_package ?? base.tv_app_package,
      banner_image_url: bannerPreviewUrl ?? base.banner_image_url,
      background_url: backgroundPreviewUrl ?? base.background_url,
      logo_url: logoPreviewUrl ?? base.logo_url,
      banner_title: effectiveBannerTitle,
      banner_subtitle: effectiveBannerSubtitle,
      show_hero_text: showHeroText,
      auto_open_tv_on_start: effectiveAutoOpenOnStart,
      auto_open_tv_delay_sec: effectiveAutoOpenDelay,
      carousel_slides: effectiveSlides,
      hero_banners: bannerPreviewUrl
        ? [
            {
              id: 'device-override-hero',
              image_asset_id: bannerAssetId,
              image_url: bannerPreviewUrl,
              title: effectiveBannerTitle ?? undefined,
              subtitle: effectiveBannerSubtitle ?? undefined,
              show_text: showHeroText,
              enabled: true,
            },
          ]
        : base.hero_banners,
      theme: {
        ...baseTheme,
        accentColor: resolvedAccent,
        accent: resolvedAccent,
        show_hero_text: showHeroText,
        carousel_slides: effectiveSlides,
        auto_open_tv_on_start: effectiveAutoOpenOnStart,
        auto_open_tv_delay_sec: effectiveAutoOpenDelay,
      },
    };
  }, [
    inheritedProfile,
    device,
    accentColor,
    useCustomCarousel,
    customCarouselSlides,
    pinnedCardMessage,
    autoOpenMode,
    autoOpenSeconds,
    bannerTitleTouched,
    bannerTitle,
    bannerSubtitleTouched,
    bannerSubtitle,
    bannerPreviewUrl,
    bannerAssetId,
    backgroundPreviewUrl,
    logoPreviewUrl,
    showHeroText,
  ]);

  const handleFileUpload = async (slot: AssetSlot, file: File | null | undefined) => {
    if (!device || !file) return;
    setUploadingSlot(slot);
    setError(null);
    setResizeNote(null);
    try {
      const resizeOpts =
        slot === 'logo'
          ? { maxWidth: 640, maxHeight: 320, maxBytes: 1_200_000, preserveAlpha: true }
          : { maxWidth: 1280, maxHeight: 720, maxBytes: 1_500_000, preserveAlpha: false };
      const processed = await resizeImageForTvBox(file, resizeOpts);

      if (processed.resized) {
        setResizeNote(
          `Imagem otimizada automaticamente para a TV Box (${formatBytes(processed.originalBytes)} → ${formatBytes(processed.finalBytes)}).`,
        );
      }

      const kind = slot === 'logo' ? 'LOGO' : slot === 'background' ? 'BACKGROUND' : 'BANNER';
      const uploaded =
        scope === 'master'
          ? await apiClient.uploadMasterAsset(device.tenant_id, kind, processed.file)
          : await apiClient.uploadPartnerAsset(kind, processed.file);

      const url = uploaded.signed_url ?? uploaded.url ?? null;
      setAssets((prev) => [uploaded, ...prev.filter((item) => item.id !== uploaded.id)]);

      if (slot === 'banner') {
        setBannerAssetId(uploaded.id);
        setBannerPreviewUrl(url);
      } else if (slot === 'background') {
        setBackgroundAssetId(uploaded.id);
        setBackgroundPreviewUrl(url);
      } else {
        setLogoAssetId(uploaded.id);
        setLogoPreviewUrl(url);
      }
      setGalleryPickerSlot(null);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível enviar a imagem. Use PNG, JPG ou WebP de até 4 MB.',
      );
    } finally {
      setUploadingSlot(null);
    }
  };

  const handlePickFromGallery = (slot: AssetSlot, asset: BrandingAssetItem) => {
    const url = asset.signed_url ?? asset.url ?? null;
    if (slot === 'banner') {
      setBannerAssetId(asset.id);
      setBannerPreviewUrl(url);
    } else if (slot === 'background') {
      setBackgroundAssetId(asset.id);
      setBackgroundPreviewUrl(url);
    } else {
      setLogoAssetId(asset.id);
      setLogoPreviewUrl(url);
    }
    setGalleryPickerSlot(null);
  };

  const handleClearSlot = (slot: AssetSlot) => {
    if (slot === 'banner') {
      setBannerAssetId(null);
      setBannerPreviewUrl(null);
    } else if (slot === 'background') {
      setBackgroundAssetId(null);
      setBackgroundPreviewUrl(null);
    } else {
      setLogoAssetId(null);
      setLogoPreviewUrl(null);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!device) return;
    setSaving(true);
    setError(null);
    setFeedback(null);

    try {
      const payload: DeviceVisualOverridePayload = {
        banner_asset_id: bannerAssetId,
        background_asset_id: backgroundAssetId,
        logo_asset_id: logoAssetId,
        show_hero_text: showHeroTextTouched ? showHeroText : null,
        banner_title: bannerTitleTouched && bannerTitle.trim() !== '' ? bannerTitle.trim() : null,
        banner_subtitle:
          bannerSubtitleTouched && bannerSubtitle.trim() !== '' ? bannerSubtitle.trim() : null,
        accent_color: accentColor,
        pinned_card_message: pinnedCardMessage.trim() ? pinnedCardMessage.trim() : null,
        carousel_slides:
          useCustomCarousel && customCarouselSlides.length > 0 ? customCarouselSlides : null,
        auto_open_tv_on_start:
          autoOpenMode === 'inherit' ? null : autoOpenMode === 'custom',
        auto_open_tv_seconds: autoOpenMode === 'custom' ? autoOpenSeconds : null,
        sync_now: true,
        ...(scope === 'master' && masterJustification.trim()
          ? { justification: masterJustification.trim() }
          : {}),
      };

      const res = await apiClient.updateDeviceVisualOverride(scope, device.id, payload);
      hydrateFromResponse(res);
      setFeedback(
        'Personalização salva! A TV Box vai atualizar a tela automaticamente em até 60 segundos.',
      );
      await onSaved?.(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível salvar a personalização desta TV Box.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetToBrandDefault = async () => {
    if (!device) return;
    setResetting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.resetDeviceVisualOverride(
        scope,
        device.id,
        scope === 'master' ? masterJustification.trim() || undefined : undefined,
      );
      hydrateFromResponse(res);
      setConfirmResetOpen(false);
      setFeedback(
        'Tela restaurada ao padrão da sua marca! A TV Box vai atualizar automaticamente em até 60 segundos.',
      );
      await onSaved?.(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível voltar esta TV Box ao padrão da marca.',
      );
    } finally {
      setResetting(false);
    }
  };

  const filteredGalleryAssets = useMemo(() => {
    if (!galleryPickerSlot) return assets;
    const preferredKind =
      galleryPickerSlot === 'logo'
        ? 'LOGO'
        : galleryPickerSlot === 'background'
          ? 'BACKGROUND'
          : 'BANNER';
    const exact = assets.filter((a) => a.kind === preferredKind);
    return exact.length > 0 ? exact : assets;
  }, [assets, galleryPickerSlot]);

  const addCustomSlide = () => {
    setUseCustomCarousel(true);
    setCustomCarouselSlides((prev) => [
      ...prev,
      {
        id: `custom-slide-${Date.now()}`,
        type: 'BANNER',
        badge: 'NOVIDADE',
        title: 'Aviso Exclusivo',
        subtitle: 'Mensagem especial nesta TV',
        show_text: true,
        duration_sec: 8,
        enabled: true,
      },
    ]);
  };

  const deviceTitle = device?.customer_name
    ? `${device.customer_name} (${device.alias || device.model})`
    : device?.alias || device?.model || '';

  return (
    <Modal
      open={Boolean(device)}
      size="lg"
      title={`Personalizar Tela desta TV — ${deviceTitle}`}
      subtitle="Troque a imagem principal ou ajuste detalhes exclusivos só para esta TV Box, mantendo sua marca intacta nas demais."
      onClose={onClose}
    >
      {device ? (
        <form
          onSubmit={handleSave}
          aria-busy={loading || saving || resetting}
          data-testid="device-visual-override-modal"
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

          {feedback ? (
            <div
              className="nl-banner nl-banner-success"
              role="status"
              aria-live="polite"
              data-testid="override-save-feedback"
            >
              <CheckCircle2 size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{feedback}</span>
            </div>
          ) : null}

          {resizeNote ? (
            <div className="nl-banner nl-banner-info" role="status" aria-live="polite">
              <Sparkles size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{resizeNote}</span>
            </div>
          ) : null}

          {loading ? (
            <LoadingBlock label="Carregando visual atual desta TV Box..." />
          ) : (
            <div className="nl-v44-override-grid">
              {/* Coluna Esquerda: Prévia 16:9 ao vivo */}
              <div className="nl-v44-preview-col nl-wl-sticky-preview">
                <div className="nl-between">
                  <span className="nl-label">Prévia ao vivo na TV (16:9)</span>
                  <StatusBadge
                    tone={isCustomizedBadge ? 'primary' : 'neutral'}
                    title={
                      isCustomizedBadge
                        ? 'Esta TV Box possui ajustes exclusivos sobre o padrão da marca'
                        : 'Esta TV Box segue 100% o visual padrão da sua marca'
                    }
                  >
                    <Palette size={11} aria-hidden="true" />
                    {isCustomizedBadge ? 'Personalizado nesta TV' : 'Herdando da marca'}
                  </StatusBadge>
                </div>

                <TvLauncherPreview16x9
                  profile={livePreviewProfile}
                  deviceStatus={device.online_status}
                  vpnStatus={device.vpn_status}
                  directOk={device.direct_ok}
                  cleanHealthStatus={device.clean_health_status}
                  remainingRiskCount={device.remaining_risk_count}
                  locked={Boolean(device.launcher_locked)}
                  lockMessage={device.lock_message}
                  resolvedHeroBannerUrl={bannerPreviewUrl}
                  resolvedBackgroundUrl={backgroundPreviewUrl}
                  resolvedLogoUrl={logoPreviewUrl}
                  showHeroText={showHeroText}
                  interactiveCarousel
                />

                <p className="nl-helper" style={{ margin: 0 }}>
                  Tudo o que você não alterar aqui continua herdando automaticamente da sua marca
                  (WhatsApp, PIX, apps da frente e logo padrão).
                </p>
              </div>

              {/* Coluna Direita: Modo Simples + Sanfona Opcional */}
              <div className="nl-v44-controls-col">
                {/* MODO SIMPLES (aberto por padrão — 2 cliques para trocar o banner) */}
                <section className="nl-v44-section-card" aria-label="Banner principal e texto">
                  <div className="nl-between">
                    <h3 style={{ margin: 0, fontSize: 15 }}>Banner Principal da TV (16:9)</h3>
                    {bannerAssetId ? (
                      <StatusBadge tone="primary">Imagem exclusiva</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Padrão da marca</StatusBadge>
                    )}
                  </div>

                  <input
                    ref={bannerInputRef}
                    id={`${idBase}-banner-file`}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    aria-label="Escolher imagem do banner principal"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleFileUpload('banner', f);
                    }}
                  />

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <button
                      type="button"
                      className="nl-btn nl-btn-primary"
                      disabled={uploadingSlot !== null}
                      aria-busy={uploadingSlot === 'banner'}
                      data-testid="override-upload-banner-btn"
                      onClick={() => bannerInputRef.current?.click()}
                    >
                      <Upload size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                      {uploadingSlot === 'banner'
                        ? 'Otimizando e enviando imagem...'
                        : 'Escolher Imagem do Computador/Celular'}
                    </button>

                    <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="nl-btn nl-btn-sm nl-btn-secondary"
                        style={{ flex: '1 1 170px' }}
                        data-testid="override-pick-banner-gallery-btn"
                        onClick={() =>
                          setGalleryPickerSlot((prev) => (prev === 'banner' ? null : 'banner'))
                        }
                      >
                        <Images size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                        <span>Escolher da minha galeria ({assets.length})</span>
                      </button>

                      {bannerAssetId ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          style={{ flex: '1 1 160px' }}
                          onClick={() => handleClearSlot('banner')}
                        >
                          <RotateCcw size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                          <span>Usar padrão da marca</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {galleryPickerSlot === 'banner' ? (
                    <div
                      className="nl-v44-gallery-picker"
                      data-testid="override-gallery-picker"
                      role="region"
                      aria-label="Galeria de imagens enviadas"
                    >
                      {filteredGalleryAssets.length === 0 ? (
                        <span className="nl-helper" style={{ gridColumn: '1 / -1' }}>
                          Nenhuma imagem salva na galeria ainda. Use o botão acima para enviar do seu
                          computador ou celular.
                        </span>
                      ) : (
                        filteredGalleryAssets.map((asset) => {
                          const src = asset.signed_url ?? asset.url;
                          const selected = bannerAssetId === asset.id;
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              className={`nl-v44-gallery-item ${selected ? 'active' : ''}`}
                              onClick={() => handlePickFromGallery('banner', asset)}
                            >
                              {src ? (
                                <img
                                  src={src}
                                  alt={asset.filename}
                                  className="nl-v44-gallery-thumb"
                                />
                              ) : (
                                <div className="nl-v44-gallery-thumb" />
                              )}
                              <span
                                className="nl-helper"
                                style={{
                                  fontSize: 11,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {asset.filename}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}

                  {/* Switch Mostrar texto sobre a imagem */}
                  <div className="nl-v44-switch-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                        Mostrar texto sobre a imagem
                      </div>
                      <div className="nl-helper" style={{ fontSize: 12 }}>
                        Desligue para exibir somente a foto limpa, sem título por cima.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showHeroText}
                      aria-label="Mostrar texto sobre a imagem"
                      data-testid="override-show-hero-text-switch"
                      className="nl-v44-switch-btn"
                      onClick={() => {
                        setShowHeroText((v) => !v);
                        setShowHeroTextTouched(true);
                      }}
                    >
                      <span className="nl-v44-switch-thumb" aria-hidden="true" />
                    </button>
                  </div>

                  {showHeroText ? (
                    <div className="nl-grid-2">
                      <div className="nl-field">
                        <label htmlFor={`${idBase}-banner-title`} className="nl-label">
                          Título (opcional)
                        </label>
                        <input
                          id={`${idBase}-banner-title`}
                          className="nl-input"
                          value={bannerTitle}
                          placeholder={
                            inheritedProfile?.banner_title
                              ? `Herdado: ${inheritedProfile.banner_title}`
                              : `Herdado: ${inheritedProfile?.display_brand || 'Marca padrão'}`
                          }
                          onChange={(e) => {
                            setBannerTitle(e.target.value);
                            setBannerTitleTouched(true);
                          }}
                        />
                      </div>

                      <div className="nl-field">
                        <label htmlFor={`${idBase}-banner-subtitle`} className="nl-label">
                          Mensagem na tela (opcional)
                        </label>
                        <input
                          id={`${idBase}-banner-subtitle`}
                          className="nl-input"
                          value={bannerSubtitle}
                          placeholder={
                            inheritedProfile?.banner_subtitle
                              ? `Herdado: ${inheritedProfile.banner_subtitle}`
                              : 'Herdado: Canais ao vivo, filmes e séries'
                          }
                          onChange={(e) => {
                            setBannerSubtitle(e.target.value);
                            setBannerSubtitleTouched(true);
                          }}
                        />
                      </div>
                    </div>
                  ) : null}
                </section>

                {/* SANFONA RECOLHÍVEL: Mais ajustes desta TV (opcional) */}
                <details className="nl-v44-section-card" data-testid="override-advanced-accordion">
                  <summary className="nl-details-summary" style={{ color: 'var(--nl-text)' }}>
                    <ChevronDown size={16} className="nl-details-chevron" aria-hidden="true" />
                    Mais ajustes desta TV (opcional)
                  </summary>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}>
                    {/* Fundo (wallpaper) e Logo exclusiva */}
                    <div className="nl-grid-2">
                      <div className="nl-field">
                        <span className="nl-label">Fundo (papel de parede)</span>
                        <input
                          ref={bgInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          aria-label="Escolher papel de parede desta TV"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleFileUpload('background', f);
                          }}
                        />
                        <div className="nl-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            style={{ flex: '1 1 130px' }}
                            disabled={uploadingSlot !== null}
                            onClick={() => bgInputRef.current?.click()}
                          >
                            <ImageIcon size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                            <span>{uploadingSlot === 'background' ? 'Enviando...' : 'Trocar Fundo'}</span>
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            style={{ minWidth: 44 }}
                            aria-label="Escolher fundo da galeria"
                            onClick={() =>
                              setGalleryPickerSlot((prev) =>
                                prev === 'background' ? null : 'background',
                              )
                            }
                          >
                            <Images size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                          </button>
                          {backgroundAssetId ? (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-secondary"
                              style={{ minWidth: 44 }}
                              aria-label="Voltar fundo ao padrão da marca"
                              onClick={() => handleClearSlot('background')}
                            >
                              <X size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="nl-field">
                        <span className="nl-label">Logo exclusiva</span>
                        <input
                          ref={logoInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          aria-label="Escolher logo exclusiva desta TV"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleFileUpload('logo', f);
                          }}
                        />
                        <div className="nl-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            style={{ flex: '1 1 130px' }}
                            disabled={uploadingSlot !== null}
                            onClick={() => logoInputRef.current?.click()}
                          >
                            <Upload size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                            <span>{uploadingSlot === 'logo' ? 'Enviando...' : 'Trocar Logo'}</span>
                          </button>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-secondary"
                            style={{ minWidth: 44 }}
                            aria-label="Escolher logo da galeria"
                            onClick={() =>
                              setGalleryPickerSlot((prev) => (prev === 'logo' ? null : 'logo'))
                            }
                          >
                            <Images size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                          </button>
                          {logoAssetId ? (
                            <button
                              type="button"
                              className="nl-btn nl-btn-sm nl-btn-secondary"
                              style={{ minWidth: 44 }}
                              aria-label="Voltar logo ao padrão da marca"
                              onClick={() => handleClearSlot('logo')}
                            >
                              <X size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {galleryPickerSlot === 'background' || galleryPickerSlot === 'logo' ? (
                      <div className="nl-v44-gallery-picker">
                        {filteredGalleryAssets.length === 0 ? (
                          <span className="nl-helper" style={{ gridColumn: '1 / -1' }}>
                            Nenhuma imagem na galeria.
                          </span>
                        ) : (
                          filteredGalleryAssets.map((asset) => {
                            const src = asset.signed_url ?? asset.url;
                            return (
                              <button
                                key={asset.id}
                                type="button"
                                className="nl-v44-gallery-item"
                                onClick={() => handlePickFromGallery(galleryPickerSlot, asset)}
                              >
                                {src ? (
                                  <img
                                    src={src}
                                    alt={asset.filename}
                                    className="nl-v44-gallery-thumb"
                                  />
                                ) : (
                                  <div className="nl-v44-gallery-thumb" />
                                )}
                                <span
                                  className="nl-helper"
                                  style={{
                                    fontSize: 11,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {asset.filename}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    ) : null}

                    {/* Cor de destaque (swatches) */}
                    <div className="nl-field">
                      <div className="nl-between">
                        <span className="nl-label">Cor de destaque desta TV</span>
                        {accentColor ? (
                          <button
                            type="button"
                            className="nl-btn-link"
                            onClick={() => setAccentColor(null)}
                          >
                            Usar cor da marca
                          </button>
                        ) : null}
                      </div>
                      <div className="nl-v44-swatches">
                        {ACCENT_SWATCHES.map((swatch) => {
                          const active =
                            accentColor?.toLowerCase() === swatch.hex.toLowerCase();
                          return (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`nl-v44-swatch-btn ${active ? 'active' : ''}`}
                              style={{ backgroundColor: swatch.hex }}
                              aria-label={`Cor ${swatch.name} (${swatch.hex})`}
                              aria-pressed={active}
                              onClick={() => setAccentColor(swatch.hex)}
                            >
                              {active ? <Check size={16} color="#ffffff" aria-hidden="true" /> : null}
                            </button>
                          );
                        })}
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                            color: 'var(--nl-text-muted)',
                            cursor: 'pointer',
                          }}
                        >
                          <span>Outra:</span>
                          <input
                            type="color"
                            aria-label="Escolher cor de destaque personalizada"
                            value={accentColor || '#10b981'}
                            onChange={(e) => setAccentColor(e.target.value)}
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: 8,
                              border: '1px solid var(--nl-border-strong)',
                              background: 'transparent',
                              cursor: 'pointer',
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    {/* Mensagem fixa no card lateral */}
                    <div className="nl-field">
                      <label htmlFor={`${idBase}-pinned-msg`} className="nl-label">
                        Mensagem fixa no card lateral (opcional)
                      </label>
                      <input
                        id={`${idBase}-pinned-msg`}
                        className="nl-input"
                        maxLength={140}
                        placeholder="Ex.: Promoção da semana na recepção ou aviso exclusivo para este cliente"
                        value={pinnedCardMessage}
                        onChange={(e) => setPinnedCardMessage(e.target.value)}
                      />
                      <span className="nl-helper">
                        Aparece fixada como o 1º card no carrossel lateral sem apagar seu WhatsApp nem
                        seu PIX.
                      </span>
                    </div>

                    {/* Abertura automática da TV (0-10s) */}
                    <div className="nl-field">
                      <label htmlFor={`${idBase}-auto-open-mode`} className="nl-label">
                        Abertura automática do App de TV ao ligar
                      </label>
                      <div className="nl-grid-2">
                        <select
                          id={`${idBase}-auto-open-mode`}
                          className="nl-select"
                          value={autoOpenMode}
                          onChange={(e) =>
                            setAutoOpenMode(e.target.value as 'inherit' | 'off' | 'custom')
                          }
                        >
                          <option value="inherit">Herdar padrão da marca</option>
                          <option value="custom">Definir tempo só para esta TV (0–10s)</option>
                          <option value="off">Não abrir automaticamente (ficar na tela inicial)</option>
                        </select>

                        {autoOpenMode === 'custom' ? (
                          <div className="nl-field">
                            <label htmlFor={`${idBase}-auto-open-sec`} className="sr-only">
                              Segundos para abertura automática
                            </label>
                            <input
                              id={`${idBase}-auto-open-sec`}
                              type="number"
                              min={0}
                              max={10}
                              className="nl-input nl-tabular"
                              value={autoOpenSeconds}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  setAutoOpenSeconds(Math.min(10, Math.max(0, Math.round(val))));
                                }
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* Carrossel exclusivo */}
                    <div className="nl-field">
                      <div className="nl-between">
                        <span className="nl-label">Carrossel exclusivo desta TV</span>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          onClick={addCustomSlide}
                        >
                          <Plus size={14} aria-hidden="true" /> Adicionar Slide Exclusivo
                        </button>
                      </div>
                      {useCustomCarousel && customCarouselSlides.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {customCarouselSlides.map((slide, idx) => (
                            <div
                              key={slide.id}
                              style={{
                                padding: 10,
                                borderRadius: 10,
                                border: '1px solid var(--nl-border)',
                                background: 'rgba(9, 9, 11, 0.5)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 8,
                              }}
                            >
                              <div className="nl-between">
                                <strong style={{ fontSize: 12.5 }}>Slide #{idx + 1}</strong>
                                <button
                                  type="button"
                                  className="nl-btn nl-btn-sm nl-btn-danger"
                                  aria-label={`Remover slide ${idx + 1}`}
                                  onClick={() => {
                                    setCustomCarouselSlides((prev) => {
                                      const next = prev.filter((s) => s.id !== slide.id);
                                      if (next.length === 0) setUseCustomCarousel(false);
                                      return next;
                                    });
                                  }}
                                >
                                  <Trash2 size={13} aria-hidden="true" /> Remover
                                </button>
                              </div>
                              <div className="nl-grid-2">
                                <input
                                  aria-label={`Título do slide ${idx + 1}`}
                                  className="nl-input nl-input-compact"
                                  placeholder="Título do slide"
                                  value={slide.title}
                                  onChange={(e) =>
                                    setCustomCarouselSlides((prev) =>
                                      prev.map((s) =>
                                        s.id === slide.id ? { ...s, title: e.target.value } : s,
                                      ),
                                    )
                                  }
                                />
                                <input
                                  aria-label={`Subtítulo do slide ${idx + 1}`}
                                  className="nl-input nl-input-compact"
                                  placeholder="Subtítulo"
                                  value={slide.subtitle}
                                  onChange={(e) =>
                                    setCustomCarouselSlides((prev) =>
                                      prev.map((s) =>
                                        s.id === slide.id ? { ...s, subtitle: e.target.value } : s,
                                      ),
                                    )
                                  }
                                />
                              </div>
                            </div>
                          ))}
                          <button
                            type="button"
                            className="nl-btn-link"
                            onClick={() => {
                              setUseCustomCarousel(false);
                              setCustomCarouselSlides([]);
                            }}
                          >
                            Voltar a herdar o carrossel padrão da marca
                          </button>
                        </div>
                      ) : (
                        <span className="nl-helper">
                          Herdando automaticamente os slides de WhatsApp, PIX e novidades da sua
                          marca.
                        </span>
                      )}
                    </div>

                    {scope === 'master' ? (
                      <div className="nl-field">
                        <label htmlFor={`${idBase}-master-just`} className="nl-label">
                          Justificativa de suporte Master (opcional)
                        </label>
                        <input
                          id={`${idBase}-master-just`}
                          className="nl-input"
                          placeholder="Ex.: Ajuste de banner solicitado pelo revendedor no suporte"
                          value={masterJustification}
                          onChange={(e) => setMasterJustification(e.target.value)}
                        />
                      </div>
                    ) : null}
                  </div>
                </details>
              </div>
            </div>
          )}

          {/* Confirmação inline segura para Voltar ao Padrão da Marca (0 window.confirm!) */}
          {confirmResetOpen ? (
            <div
              className="nl-banner nl-banner-warning"
              role="alert"
              data-testid="override-reset-confirm-box"
              style={{ flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <div className="nl-row" style={{ gap: 8, flex: '1 1 260px' }}>
                <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  Confirmar volta ao padrão da marca? Esta TV Box vai voltar a exibir exatamente o
                  visual global configurado no seu painel.
                </span>
              </div>
              <div className="nl-row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  disabled={resetting}
                  onClick={() => setConfirmResetOpen(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-danger"
                  disabled={resetting}
                  aria-busy={resetting}
                  data-testid="override-reset-confirm-btn"
                  onClick={() => void handleResetToBrandDefault()}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  {resetting ? 'Restaurando...' : 'Sim, voltar ao padrão'}
                </button>
              </div>
            </div>
          ) : null}

          {/* Rodapé de Ações */}
          <div
            className="nl-between"
            style={{
              borderTop: '1px solid var(--nl-border)',
              paddingTop: 14,
              gap: 10,
            }}
          >
            <div>
              {serverHasOverride && !confirmResetOpen ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-secondary"
                  disabled={saving || resetting || loading}
                  data-testid="override-reset-trigger-btn"
                  onClick={() => setConfirmResetOpen(true)}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  Voltar ao Padrão da Marca
                </button>
              ) : null}
            </div>

            <div className="nl-modal-actions">
              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                disabled={saving || resetting}
                onClick={onClose}
              >
                Fechar
              </button>
              <button
                type="submit"
                className="nl-btn nl-btn-primary"
                disabled={loading || saving || resetting || uploadingSlot !== null}
                aria-busy={saving}
                data-testid="override-save-btn"
              >
                <Save size={16} aria-hidden="true" />
                {saving ? 'Salvando e aplicando...' : 'Salvar e Aplicar nesta TV Agora'}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </Modal>
  );
};
