import { asBool, asNumber, nowIso, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import { optionalBoolean, optionalString, sendJson, type MiniRouter } from '../../shared/http.js';
import { pickRealWhatsapp } from '../../shared/pix-brcode.js';
import { findTenantResourceOr404, requireMaster, requirePartner } from '../auth/guard.js';
import { issueSignedRemoteCommand } from '../commands/routes.js';
import {
  assertTenantPlanActive,
  canonicalizeFrontShortcutsList,
  MAX_CAROUSEL_SLIDES,
  sanitizeStoredCarouselSlides,
  sanitizeStoredHeroBanners,
  signCarouselSlidesAssets,
  signHeroBannersAssets,
  type CarouselSlide,
  type HeroBannerItem,
} from '../commercial/service.js';

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export interface PinnedCardMessageObject {
  badge?: string;
  title: string;
  subtitle?: string;
}

export type PinnedCardMessageValue = string | PinnedCardMessageObject;

export interface DeviceVisualOverride {
  banner_asset_id?: string | null;
  background_asset_id?: string | null;
  logo_asset_id?: string | null;
  display_brand?: string | null;
  primary_button_label?: string | null;
  banner_title?: string | null;
  banner_subtitle?: string | null;
  show_hero_text?: boolean | null;
  primary_color?: string | null;
  accent_color?: string | null;
  pinned_card_message?: PinnedCardMessageValue | null;
  carousel_slides?: CarouselSlide[] | null;
  auto_open_tv_on_start?: boolean | null;
  auto_open_tv_seconds?: number | null;
}

export interface BrandingAssetCacheEntry {
  id: string;
  tenant_id: string;
  storage_path: string;
  filename: string;
  mime_type: string;
}

function clampAutoOpenSeconds(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new BadRequestError(
      'auto_open_tv_seconds deve ser um número válido entre 0 e 10.',
      'VALIDATION_ERROR',
    );
  }
  return Math.min(10, Math.max(0, Math.round(n)));
}

function normalizeHexColor(raw: unknown, fieldName: string): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new BadRequestError(`O campo '${fieldName}' deve ser uma cor hexadecimal #RRGGBB.`, 'VALIDATION_ERROR');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    throw new BadRequestError(
      `Cor inválida em '${fieldName}' ('${trimmed}'). Use formato hexadecimal #RRGGBB.`,
      'VALIDATION_ERROR',
    );
  }
  return trimmed;
}

function normalizePinnedCardMessage(raw: unknown): PinnedCardMessageValue | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? trimmed.slice(0, 240) : null;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 140) : '';
    const subtitle = typeof obj.subtitle === 'string' ? obj.subtitle.trim().slice(0, 200) : '';
    const badge = typeof obj.badge === 'string' ? obj.badge.trim().slice(0, 32) : '';
    if (!title && !subtitle) return null;
    return {
      ...(badge ? { badge } : {}),
      title: title || subtitle,
      ...(subtitle && title ? { subtitle } : {}),
    };
  }
  throw new BadRequestError(
    'pinned_card_message deve ser um texto simples ou objeto { badge?, title, subtitle? }.',
    'VALIDATION_ERROR',
  );
}

/**
 * Lê de forma segura `devices.visual_override`, suportando tanto JSONB (`object` em PG16)
 * quanto TEXT (`string` em SQLite) e normalizando aliases legados.
 */
export function parseStoredDeviceVisualOverride(raw: unknown): DeviceVisualOverride {
  const parsed = parseJsonSafe<Record<string, unknown>>(raw, {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const out: DeviceVisualOverride = {};

  const bannerId =
    typeof parsed.banner_asset_id === 'string' && parsed.banner_asset_id.trim()
      ? parsed.banner_asset_id.trim()
      : typeof parsed.banner_image_asset_id === 'string' && parsed.banner_image_asset_id.trim()
        ? parsed.banner_image_asset_id.trim()
        : undefined;
  if (bannerId) out.banner_asset_id = bannerId;

  if (typeof parsed.background_asset_id === 'string' && parsed.background_asset_id.trim()) {
    out.background_asset_id = parsed.background_asset_id.trim();
  }
  if (typeof parsed.logo_asset_id === 'string' && parsed.logo_asset_id.trim()) {
    out.logo_asset_id = parsed.logo_asset_id.trim();
  }
  if (typeof parsed.display_brand === 'string' && parsed.display_brand.trim()) {
    out.display_brand = parsed.display_brand.trim();
  }
  if (typeof parsed.primary_button_label === 'string' && parsed.primary_button_label.trim()) {
    out.primary_button_label = parsed.primary_button_label.trim();
  }
  if (typeof parsed.banner_title === 'string') {
    out.banner_title = parsed.banner_title.trim();
  }
  if (typeof parsed.banner_subtitle === 'string') {
    out.banner_subtitle = parsed.banner_subtitle.trim();
  }
  if (typeof parsed.show_hero_text === 'boolean') {
    out.show_hero_text = parsed.show_hero_text;
  }
  if (typeof parsed.primary_color === 'string' && HEX_COLOR_REGEX.test(parsed.primary_color.trim())) {
    out.primary_color = parsed.primary_color.trim();
  }
  if (typeof parsed.accent_color === 'string' && HEX_COLOR_REGEX.test(parsed.accent_color.trim())) {
    out.accent_color = parsed.accent_color.trim();
  }
  if (parsed.pinned_card_message !== undefined && parsed.pinned_card_message !== null) {
    try {
      const norm = normalizePinnedCardMessage(parsed.pinned_card_message);
      if (norm !== null) out.pinned_card_message = norm;
    } catch {
      // Ignora campo legado corrompido sem derrubar o perfil
    }
  }
  if (Array.isArray(parsed.carousel_slides)) {
    out.carousel_slides = sanitizeStoredCarouselSlides(parsed.carousel_slides);
  }
  if (typeof parsed.auto_open_tv_on_start === 'boolean') {
    out.auto_open_tv_on_start = parsed.auto_open_tv_on_start;
  }
  const rawSeconds =
    parsed.auto_open_tv_seconds !== undefined
      ? parsed.auto_open_tv_seconds
      : parsed.auto_open_tv_delay_sec;
  if (rawSeconds !== undefined && rawSeconds !== null && rawSeconds !== '') {
    const n = Number(rawSeconds);
    if (Number.isFinite(n)) {
      out.auto_open_tv_seconds = Math.min(10, Math.max(0, Math.round(n)));
    }
  }

  return out;
}

export function hasAnyVisualOverride(override: DeviceVisualOverride): boolean {
  return Object.values(override).some((v) => v !== undefined && v !== null);
}

export function collectVisualOverrideAssetIds(override: DeviceVisualOverride): string[] {
  const ids = new Set<string>();
  if (override.banner_asset_id) ids.add(override.banner_asset_id);
  if (override.background_asset_id) ids.add(override.background_asset_id);
  if (override.logo_asset_id) ids.add(override.logo_asset_id);
  if (Array.isArray(override.carousel_slides)) {
    for (const s of override.carousel_slides) {
      if (s.image_asset_id) ids.add(s.image_asset_id);
    }
  }
  return Array.from(ids);
}

export function collectProfileRowAssetIds(row: Record<string, unknown> | null | undefined): string[] {
  if (!row) return [];
  const ids = new Set<string>();
  for (const key of ['banner_image_asset_id', 'logo_asset_id', 'background_asset_id'] as const) {
    const val = row[key];
    if (typeof val === 'string' && val.trim()) ids.add(val.trim());
  }
  const theme = parseJsonSafe<Record<string, unknown>>(row.theme_json, {});
  const collectList = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const aid = (item as Record<string, unknown>).image_asset_id;
      if (typeof aid === 'string' && aid.trim()) ids.add(aid.trim());
    }
  };
  collectList(theme.carousel_slides);
  collectList(theme.hero_banners);
  return Array.from(ids);
}

/**
 * Aplica um PATCH parcial sobre o override atual:
 * - Campo omitido (`undefined`) mantém o valor atual.
 * - Campo `null` remove o override daquele campo (volta a herdar da marca).
 * - `banner_title` / `banner_subtitle` preservam string vazia `""` para ocultar texto.
 */
export function applyVisualOverridePatch(
  current: DeviceVisualOverride,
  body: Record<string, unknown>,
): { next: DeviceVisualOverride; referencedAssetIds: string[] } {
  const next: DeviceVisualOverride = { ...current };
  const referencedAssetIds = new Set<string>();

  const hasKey = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  // banner_asset_id (aceita alias banner_image_asset_id)
  if (hasKey('banner_asset_id') || hasKey('banner_image_asset_id')) {
    const raw = hasKey('banner_asset_id') ? body.banner_asset_id : body.banner_image_asset_id;
    if (raw === null || raw === '') {
      delete next.banner_asset_id;
    } else if (typeof raw === 'string' && raw.trim()) {
      next.banner_asset_id = raw.trim();
      referencedAssetIds.add(next.banner_asset_id);
    } else if (raw !== undefined) {
      throw new BadRequestError('banner_asset_id deve ser um ID de asset válido ou null.', 'VALIDATION_ERROR');
    }
  }

  // background_asset_id
  if (hasKey('background_asset_id')) {
    const raw = body.background_asset_id;
    if (raw === null || raw === '') {
      delete next.background_asset_id;
    } else if (typeof raw === 'string' && raw.trim()) {
      next.background_asset_id = raw.trim();
      referencedAssetIds.add(next.background_asset_id);
    } else if (raw !== undefined) {
      throw new BadRequestError('background_asset_id deve ser um ID de asset válido ou null.', 'VALIDATION_ERROR');
    }
  }

  // logo_asset_id
  if (hasKey('logo_asset_id')) {
    const raw = body.logo_asset_id;
    if (raw === null || raw === '') {
      delete next.logo_asset_id;
    } else if (typeof raw === 'string' && raw.trim()) {
      next.logo_asset_id = raw.trim();
      referencedAssetIds.add(next.logo_asset_id);
    } else if (raw !== undefined) {
      throw new BadRequestError('logo_asset_id deve ser um ID de asset válido ou null.', 'VALIDATION_ERROR');
    }
  }

  // display_brand
  if (hasKey('display_brand')) {
    const raw = body.display_brand;
    if (raw === null || raw === '') {
      delete next.display_brand;
    } else if (typeof raw === 'string' && raw.trim()) {
      next.display_brand = raw.trim().slice(0, 80);
    } else if (raw !== undefined) {
      throw new BadRequestError('display_brand deve ser texto ou null.', 'VALIDATION_ERROR');
    }
  }

  // primary_button_label
  if (hasKey('primary_button_label')) {
    const raw = body.primary_button_label;
    if (raw === null || raw === '') {
      delete next.primary_button_label;
    } else if (typeof raw === 'string' && raw.trim()) {
      next.primary_button_label = raw.trim().slice(0, 60);
    } else if (raw !== undefined) {
      throw new BadRequestError('primary_button_label deve ser texto ou null.', 'VALIDATION_ERROR');
    }
  }

  // banner_title (aceita "" explícito para limpar na TV; null volta a herdar)
  if (hasKey('banner_title')) {
    const raw = body.banner_title;
    if (raw === null) {
      delete next.banner_title;
    } else if (typeof raw === 'string') {
      next.banner_title = raw.trim().slice(0, 140);
    } else if (raw !== undefined) {
      throw new BadRequestError('banner_title deve ser texto ou null.', 'VALIDATION_ERROR');
    }
  }

  // banner_subtitle (aceita "" explícito; null volta a herdar)
  if (hasKey('banner_subtitle')) {
    const raw = body.banner_subtitle;
    if (raw === null) {
      delete next.banner_subtitle;
    } else if (typeof raw === 'string') {
      next.banner_subtitle = raw.trim().slice(0, 220);
    } else if (raw !== undefined) {
      throw new BadRequestError('banner_subtitle deve ser texto ou null.', 'VALIDATION_ERROR');
    }
  }

  // show_hero_text
  if (hasKey('show_hero_text')) {
    const raw = body.show_hero_text;
    if (raw === null) {
      delete next.show_hero_text;
    } else if (raw !== undefined) {
      const parsed = optionalBoolean(body, 'show_hero_text');
      if (parsed === null) {
        throw new BadRequestError('show_hero_text deve ser booleano ou null.', 'VALIDATION_ERROR');
      }
      next.show_hero_text = parsed;
    }
  }

  // primary_color
  if (hasKey('primary_color')) {
    const col = normalizeHexColor(body.primary_color, 'primary_color');
    if (col === null) delete next.primary_color;
    else next.primary_color = col;
  }

  // accent_color
  if (hasKey('accent_color')) {
    const col = normalizeHexColor(body.accent_color, 'accent_color');
    if (col === null) delete next.accent_color;
    else next.accent_color = col;
  }

  // pinned_card_message
  if (hasKey('pinned_card_message')) {
    const pinned = normalizePinnedCardMessage(body.pinned_card_message);
    if (pinned === null) delete next.pinned_card_message;
    else next.pinned_card_message = pinned;
  }

  // carousel_slides
  if (hasKey('carousel_slides')) {
    const raw = body.carousel_slides;
    if (raw === null) {
      delete next.carousel_slides;
    } else if (Array.isArray(raw)) {
      const sanitized = sanitizeStoredCarouselSlides(raw);
      next.carousel_slides = sanitized;
      for (const s of sanitized) {
        if (s.image_asset_id) referencedAssetIds.add(s.image_asset_id);
      }
    } else if (raw !== undefined) {
      throw new BadRequestError('carousel_slides deve ser um array de slides ou null.', 'VALIDATION_ERROR');
    }
  }

  // auto_open_tv_on_start
  if (hasKey('auto_open_tv_on_start')) {
    const raw = body.auto_open_tv_on_start;
    if (raw === null) {
      delete next.auto_open_tv_on_start;
    } else if (raw !== undefined) {
      const parsed = optionalBoolean(body, 'auto_open_tv_on_start');
      if (parsed === null) {
        throw new BadRequestError('auto_open_tv_on_start deve ser booleano ou null.', 'VALIDATION_ERROR');
      }
      next.auto_open_tv_on_start = parsed;
    }
  }

  // auto_open_tv_seconds (aceita alias auto_open_tv_delay_sec)
  if (hasKey('auto_open_tv_seconds') || hasKey('auto_open_tv_delay_sec')) {
    const raw = hasKey('auto_open_tv_seconds')
      ? body.auto_open_tv_seconds
      : body.auto_open_tv_delay_sec;
    const clamped = clampAutoOpenSeconds(raw);
    if (clamped === null) {
      delete next.auto_open_tv_seconds;
    } else {
      next.auto_open_tv_seconds = clamped;
    }
  }

  return {
    next,
    referencedAssetIds: Array.from(referencedAssetIds),
  };
}

export function buildPinnedCardCarouselSlide(
  pinned: PinnedCardMessageValue | null | undefined,
): CarouselSlide | null {
  if (!pinned) return null;
  if (typeof pinned === 'string') {
    const text = pinned.trim();
    if (!text) return null;
    return {
      id: 'device-pinned-message',
      type: 'BANNER',
      badge: 'AVISO',
      title: text,
      subtitle: '',
      show_text: true,
      image_asset_id: null,
      image_url: null,
      qr_content: null,
      duration_sec: 10,
      enabled: true,
    };
  }
  const title = (pinned.title ?? '').trim();
  const subtitle = (pinned.subtitle ?? '').trim();
  if (!title && !subtitle) return null;
  return {
    id: 'device-pinned-message',
    type: 'BANNER',
    badge: (pinned.badge ?? '').trim() || 'AVISO',
    title: title || subtitle,
    subtitle: title ? subtitle : '',
    show_text: true,
    image_asset_id: null,
    image_url: null,
    qr_content: null,
    duration_sec: 10,
    enabled: true,
  };
}

/**
 * Injeta a mensagem fixa individual (`pinned_card_message`) como 1º slide do carrossel lateral
 * sem apagar os slides de PIX e WhatsApp herdados da marca global!
 */
export function injectPinnedCardMessageIntoSlides(
  slides: CarouselSlide[],
  pinned: PinnedCardMessageValue | null | undefined,
): CarouselSlide[] {
  const filtered = slides.filter((s) => s.id !== 'device-pinned-message');
  const pinnedSlide = buildPinnedCardCarouselSlide(pinned);
  if (!pinnedSlide) return filtered;
  return [pinnedSlide, ...filtered].slice(0, MAX_CAROUSEL_SLIDES);
}

/**
 * Carrega em lote todos os assets referenciados (1 única query SQL — ZERO N+1!)
 * para assinar URLs na Galeria de Dispositivos e no `/device/config`.
 */
export async function batchLoadBrandingAssets(
  db: DbExecutor,
  assetIds: string[],
  tenantId?: string | null,
): Promise<Map<string, BrandingAssetCacheEntry>> {
  const map = new Map<string, BrandingAssetCacheEntry>();
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => typeof id === 'string' && id.trim())));
  if (uniqueIds.length === 0) return map;

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = await db.query<BrandingAssetCacheEntry>(
    tenantId
      ? `SELECT id, tenant_id, storage_path, filename, mime_type
         FROM branding_assets
         WHERE tenant_id = ? AND id IN (${placeholders})`
      : `SELECT id, tenant_id, storage_path, filename, mime_type
         FROM branding_assets
         WHERE id IN (${placeholders})`,
    tenantId ? [tenantId, ...uniqueIds] : uniqueIds,
  );

  for (const r of rows) {
    map.set(r.id, r);
  }
  return map;
}

export interface EffectiveDeviceProfileResult {
  has_override: boolean;
  override: DeviceVisualOverride & {
    banner_image_asset_id?: string | null;
    auto_open_tv_delay_sec?: number | null;
    banner_image_url?: string | null;
    background_url?: string | null;
    logo_url?: string | null;
  };
  inherited_profile: Record<string, unknown> | null;
  effective_profile: Record<string, unknown> | null;
  visual_override_banner_url: string | null;
}

/**
 * Fonte Única da Verdade (DRY) para merge de `devices.visual_override` sobre `TENANT_DEFAULT`.
 * Consumido por:
 * 1. `GET /api/v1/device/config` e `POST /api/v1/device/enroll` (`enrollment/routes.ts`);
 * 2. `GET / PATCH / DELETE /api/v1/{partner|master}/devices/:id/visual-override`;
 * 3. `GET /api/v1/partner/devices` e `GET /api/v1/master/devices` (em lote, ZERO N+1!).
 *
 * Blindagens críticas garantidas:
 * - Nunca entrega `null` em `banner_title` / `banner_subtitle` no `effective_profile` (sempre string ou `""`,
 *   para `clearableStr()` do Android TV sempre sobrescrever cache local ao resetar!).
 * - Sincroniza `banner_image_url` E `hero_banners[0]` com a URL assinada do R2 quando há banner individual.
 * - Injeta `pinned_card_message` como 1º slide fixo no carrossel lateral (visível em todas as TVs em campo!).
 */
export async function resolveEffectiveDeviceProfile(
  app: AppContext,
  params: {
    tenantId: string;
    baseProfileRow: Record<string, unknown> | null;
    deviceOverrideRaw: unknown;
    assetCache?: Map<string, BrandingAssetCacheEntry>;
    ttlSeconds?: number;
  },
): Promise<EffectiveDeviceProfileResult> {
  const ttl = params.ttlSeconds ?? Math.max(3600, app.config.fileTokenTtlSeconds);
  const override = parseStoredDeviceVisualOverride(params.deviceOverrideRaw);
  const hasOverride = hasAnyVisualOverride(override);

  const signAsset = async (assetId: unknown): Promise<string | null> => {
    if (typeof assetId !== 'string' || !assetId.trim()) return null;
    const cleanId = assetId.trim();
    const cached = params.assetCache?.get(cleanId);
    if (cached) {
      if (cached.tenant_id !== params.tenantId) return null;
      return app.storage.createSignedToken(cached.storage_path, cached.filename, cached.mime_type, ttl).url;
    }
    const asset = await app.db.queryOne<BrandingAssetCacheEntry>(
      'SELECT id, tenant_id, storage_path, filename, mime_type FROM branding_assets WHERE id = ? AND tenant_id = ?',
      [cleanId, params.tenantId],
    );
    if (!asset) return null;
    params.assetCache?.set(asset.id, asset);
    return app.storage.createSignedToken(asset.storage_path, asset.filename, asset.mime_type, ttl).url;
  };

  const overrideBannerUrl = override.banner_asset_id ? await signAsset(override.banner_asset_id) : null;
  const overrideBgUrl = override.background_asset_id ? await signAsset(override.background_asset_id) : null;
  const overrideLogoUrl = override.logo_asset_id ? await signAsset(override.logo_asset_id) : null;

  const formattedOverride: EffectiveDeviceProfileResult['override'] = {
    ...override,
    banner_asset_id: override.banner_asset_id ?? null,
    banner_image_asset_id: override.banner_asset_id ?? null,
    background_asset_id: override.background_asset_id ?? null,
    logo_asset_id: override.logo_asset_id ?? null,
    auto_open_tv_seconds: override.auto_open_tv_seconds ?? null,
    auto_open_tv_delay_sec: override.auto_open_tv_seconds ?? null,
    banner_image_url: overrideBannerUrl,
    background_url: overrideBgUrl,
    logo_url: overrideLogoUrl,
  };

  const profile = params.baseProfileRow;
  if (!profile) {
    if (!hasOverride) {
      return {
        has_override: false,
        override: formattedOverride,
        inherited_profile: null,
        effective_profile: null,
        visual_override_banner_url: null,
      };
    }

    // Caso raro de tenant sem TENANT_DEFAULT mas com override individual
    const effBannerTitle = typeof override.banner_title === 'string' ? override.banner_title : '';
    const effBannerSubtitle = typeof override.banner_subtitle === 'string' ? override.banner_subtitle : '';
    const effShowHeroText = override.show_hero_text !== undefined && override.show_hero_text !== null ? override.show_hero_text : true;
    const effAutoOpenStart = override.auto_open_tv_on_start ?? true;
    const effAutoOpenDelay = override.auto_open_tv_seconds ?? 3;
    const effPrimary = override.primary_color ?? '#0C5CAB';
    const effAccent = override.accent_color ?? '#10b981';

    const overrideSignedSlides = Array.isArray(override.carousel_slides)
      ? await signCarouselSlidesAssets(sanitizeStoredCarouselSlides(override.carousel_slides), signAsset)
      : [];
    const finalSlides = injectPinnedCardMessageIntoSlides(overrideSignedSlides, override.pinned_card_message);
    const heroBanners: HeroBannerItem[] = overrideBannerUrl
      ? [
          {
            id: 'device-override-hero',
            image_asset_id: override.banner_asset_id ?? null,
            image_url: overrideBannerUrl,
            title: effBannerTitle,
            subtitle: effBannerSubtitle,
            show_text: effShowHeroText,
            duration_sec: 8,
            enabled: true,
          },
        ]
      : [];

    const effTheme: Record<string, unknown> = {
      primary: effPrimary,
      primaryColor: effPrimary,
      accent: effAccent,
      accentColor: effAccent,
      background: '#09090b',
      backgroundColor: '#09090b',
      show_hero_text: effShowHeroText,
      hero_banners: heroBanners,
      carousel_slides: finalSlides,
      auto_open_tv_on_start: effAutoOpenStart,
      auto_open_tv_on_boot: effAutoOpenStart,
      auto_open_tv_delay_sec: effAutoOpenDelay,
    };
    const effLayout: Record<string, unknown> = {
      auto_open_tv_on_start: effAutoOpenStart,
      auto_open_tv_on_boot: effAutoOpenStart,
      auto_open_tv_delay_sec: effAutoOpenDelay,
    };

    return {
      has_override: true,
      override: formattedOverride,
      inherited_profile: null,
      effective_profile: {
        id: 'device-override-only',
        name: 'Personalização Individual',
        scope: 'DEVICE',
        version: 1,
        display_brand: override.display_brand ?? 'NewLauncher',
        primary_button_label: override.primary_button_label ?? 'Assistir TV',
        tv_app_package: null,
        show_common_apps_section: true,
        common_apps: [],
        theme: effTheme,
        layout: effLayout,
        show_hero_text: effShowHeroText,
        hero_banners: heroBanners,
        carousel_slides: finalSlides,
        auto_open_tv_on_start: effAutoOpenStart,
        auto_open_tv_on_boot: effAutoOpenStart,
        auto_open_tv_delay_sec: effAutoOpenDelay,
        banner_title: effBannerTitle,
        banner_subtitle: effBannerSubtitle,
        support_contact: null,
        banner_image_asset_id: override.banner_asset_id ?? null,
        banner_image_url: overrideBannerUrl,
        logo_asset_id: override.logo_asset_id ?? null,
        logo_url: overrideLogoUrl,
        background_asset_id: override.background_asset_id ?? null,
        background_url: overrideBgUrl,
        has_visual_override: true,
      },
      visual_override_banner_url: overrideBannerUrl,
    };
  }

  // 1. Formata o perfil herdado (baseProfile) com URLs assinadas
  const rawTheme = parseJsonSafe<Record<string, unknown>>(profile.theme_json, {});
  const rawLayout = parseJsonSafe<Record<string, unknown>>(profile.layout_json, {});
  const baseAutoOpenOnStart =
    rawTheme.auto_open_tv_on_start !== undefined
      ? asBool(rawTheme.auto_open_tv_on_start)
      : rawTheme.auto_open_tv_on_boot !== undefined
        ? asBool(rawTheme.auto_open_tv_on_boot)
        : rawLayout.auto_open_tv_on_start !== undefined
          ? asBool(rawLayout.auto_open_tv_on_start)
          : rawLayout.auto_open_tv_on_boot !== undefined
            ? asBool(rawLayout.auto_open_tv_on_boot)
            : true;
  const rawBaseDelay =
    rawTheme.auto_open_tv_delay_sec !== undefined
      ? rawTheme.auto_open_tv_delay_sec
      : rawLayout.auto_open_tv_delay_sec;
  const parsedBaseDelay =
    rawBaseDelay !== undefined && rawBaseDelay !== null && rawBaseDelay !== ''
      ? Number(rawBaseDelay)
      : Number.NaN;
  const baseAutoOpenDelaySec = Number.isFinite(parsedBaseDelay)
    ? Math.min(10, Math.max(0, Math.round(parsedBaseDelay)))
    : 3;

  const baseShowHeroText =
    rawTheme.show_hero_text !== undefined ? asBool(rawTheme.show_hero_text) : true;
  const baseSupportContact = pickRealWhatsapp(profile.support_contact, rawTheme.support_whatsapp);
  const baseSignedSlides = Array.isArray(rawTheme.carousel_slides)
    ? await signCarouselSlidesAssets(sanitizeStoredCarouselSlides(rawTheme.carousel_slides), signAsset)
    : undefined;
  const baseSignedHeroBanners = Array.isArray(rawTheme.hero_banners)
    ? await signHeroBannersAssets(sanitizeStoredHeroBanners(rawTheme.hero_banners), signAsset)
    : [];

  const baseBannerUrl = await signAsset(profile.banner_image_asset_id);
  const baseLogoUrl = await signAsset(profile.logo_asset_id);
  const baseBgUrl = await signAsset(profile.background_asset_id);
  const baseBannerTitleStr =
    typeof profile.banner_title === 'string' ? profile.banner_title : '';
  const baseBannerSubtitleStr =
    typeof profile.banner_subtitle === 'string' ? profile.banner_subtitle : '';

  const baseTheme: Record<string, unknown> = {
    ...rawTheme,
    show_hero_text: baseShowHeroText,
    hero_banners: baseSignedHeroBanners,
    ...(baseSignedSlides !== undefined ? { carousel_slides: baseSignedSlides } : {}),
    ...(rawTheme.support_whatsapp !== undefined
      ? { support_whatsapp: baseSupportContact ?? '' }
      : {}),
    auto_open_tv_on_start: baseAutoOpenOnStart,
    auto_open_tv_on_boot: baseAutoOpenOnStart,
    auto_open_tv_delay_sec: baseAutoOpenDelaySec,
  };
  const baseLayout: Record<string, unknown> = {
    ...rawLayout,
    auto_open_tv_on_start: baseAutoOpenOnStart,
    auto_open_tv_on_boot: baseAutoOpenOnStart,
    auto_open_tv_delay_sec: baseAutoOpenDelaySec,
  };
  const commonApps = parseJsonSafe<string[]>(profile.common_apps_json, []);

  const inheritedProfile: Record<string, unknown> = {
    id: profile.id,
    name: profile.name,
    scope: profile.scope,
    version: asNumber(profile.version, 1),
    display_brand: profile.display_brand,
    primary_button_label: profile.primary_button_label,
    tv_app_package: profile.tv_app_package,
    show_common_apps_section: asBool(profile.show_common_apps_section),
    common_apps: commonApps,
    theme: baseTheme,
    layout: baseLayout,
    show_hero_text: baseShowHeroText,
    hero_banners: baseSignedHeroBanners,
    carousel_slides: baseSignedSlides ?? [],
    front_shortcuts: Array.isArray(baseTheme.front_shortcuts)
      ? canonicalizeFrontShortcutsList(baseTheme.front_shortcuts)
      : [],
    auto_open_tv_on_start: baseAutoOpenOnStart,
    auto_open_tv_on_boot: baseAutoOpenOnStart,
    auto_open_tv_delay_sec: baseAutoOpenDelaySec,
    banner_title: baseBannerTitleStr,
    banner_subtitle: baseBannerSubtitleStr,
    support_contact: baseSupportContact,
    banner_image_asset_id: (profile.banner_image_asset_id as string | null) ?? null,
    banner_image_url: baseBannerUrl,
    logo_asset_id: (profile.logo_asset_id as string | null) ?? null,
    logo_url: baseLogoUrl,
    background_asset_id: (profile.background_asset_id as string | null) ?? null,
    background_url: baseBgUrl,
  };

  // 2. Aplica merge limpo do override sobre inherited_profile
  const effDisplayBrand = override.display_brand ?? String(profile.display_brand ?? 'NewLauncher');
  const effPrimaryButtonLabel =
    override.primary_button_label ?? String(profile.primary_button_label ?? 'Assistir TV');

  // [Blindagem Pegadinha #2]: NUNCA enviar null em banner_title / banner_subtitle (sempre string efetiva ou "")
  const effBannerTitle =
    override.banner_title !== undefined && override.banner_title !== null
      ? override.banner_title
      : baseBannerTitleStr;
  const effBannerSubtitle =
    override.banner_subtitle !== undefined && override.banner_subtitle !== null
      ? override.banner_subtitle
      : baseBannerSubtitleStr;

  const effShowHeroText =
    override.show_hero_text !== undefined && override.show_hero_text !== null
      ? override.show_hero_text
      : baseShowHeroText;

  const effAutoOpenOnStart =
    override.auto_open_tv_on_start !== undefined && override.auto_open_tv_on_start !== null
      ? override.auto_open_tv_on_start
      : baseAutoOpenOnStart;
  const effAutoOpenDelaySec =
    override.auto_open_tv_seconds !== undefined && override.auto_open_tv_seconds !== null
      ? override.auto_open_tv_seconds
      : baseAutoOpenDelaySec;

  const effBannerAssetId = override.banner_asset_id ?? ((profile.banner_image_asset_id as string | null) ?? null);
  const effBannerUrl = override.banner_asset_id ? overrideBannerUrl : baseBannerUrl;
  const effLogoAssetId = override.logo_asset_id ?? ((profile.logo_asset_id as string | null) ?? null);
  const effLogoUrl = override.logo_asset_id ? overrideLogoUrl : baseLogoUrl;
  const effBgAssetId = override.background_asset_id ?? ((profile.background_asset_id as string | null) ?? null);
  const effBgUrl = override.background_asset_id ? overrideBgUrl : baseBgUrl;

  // [Blindagem Pegadinha #3]: sincroniza hero_banners[0] com o banner exclusivo da TV Box!
  let effHeroBanners: HeroBannerItem[] = baseSignedHeroBanners;
  if (override.banner_asset_id && overrideBannerUrl) {
    effHeroBanners = [
      {
        id: 'device-override-hero',
        image_asset_id: override.banner_asset_id,
        image_url: overrideBannerUrl,
        title: effBannerTitle,
        subtitle: effBannerSubtitle,
        show_text: effShowHeroText,
        duration_sec: 8,
        enabled: true,
      },
    ];
  }

  // Carrossel: se override definir carousel_slides, assina e substitui; sempre aplica pinned_card_message no índice 0
  let effConfiguredSlides: CarouselSlide[] | undefined = baseSignedSlides;
  let effExplicitEmpty = asBool(rawTheme.carousel_slides_explicit_empty);
  if (Array.isArray(override.carousel_slides)) {
    effConfiguredSlides = await signCarouselSlidesAssets(
      sanitizeStoredCarouselSlides(override.carousel_slides),
      signAsset,
    );
    effExplicitEmpty = override.carousel_slides.length === 0;
  }
  if (override.pinned_card_message && effConfiguredSlides) {
    effConfiguredSlides = injectPinnedCardMessageIntoSlides(
      effConfiguredSlides,
      override.pinned_card_message,
    );
  }

  const effTheme: Record<string, unknown> = {
    ...baseTheme,
    ...(override.primary_color
      ? { primary: override.primary_color, primaryColor: override.primary_color }
      : {}),
    ...(override.accent_color
      ? { accent: override.accent_color, accentColor: override.accent_color }
      : {}),
    show_hero_text: effShowHeroText,
    hero_banners: effHeroBanners,
    ...(effConfiguredSlides !== undefined ? { carousel_slides: effConfiguredSlides } : {}),
    carousel_slides_explicit_empty: effExplicitEmpty,
    auto_open_tv_on_start: effAutoOpenOnStart,
    auto_open_tv_on_boot: effAutoOpenOnStart,
    auto_open_tv_delay_sec: effAutoOpenDelaySec,
  };

  const effLayout: Record<string, unknown> = {
    ...baseLayout,
    auto_open_tv_on_start: effAutoOpenOnStart,
    auto_open_tv_on_boot: effAutoOpenOnStart,
    auto_open_tv_delay_sec: effAutoOpenDelaySec,
  };

  const effectiveProfile: Record<string, unknown> = {
    ...inheritedProfile,
    display_brand: effDisplayBrand,
    primary_button_label: effPrimaryButtonLabel,
    banner_title: effBannerTitle,
    banner_subtitle: effBannerSubtitle,
    show_hero_text: effShowHeroText,
    hero_banners: effHeroBanners,
    carousel_slides: effConfiguredSlides ?? [],
    theme: effTheme,
    layout: effLayout,
    auto_open_tv_on_start: effAutoOpenOnStart,
    auto_open_tv_on_boot: effAutoOpenOnStart,
    auto_open_tv_delay_sec: effAutoOpenDelaySec,
    banner_image_asset_id: effBannerAssetId,
    banner_image_url: effBannerUrl,
    logo_asset_id: effLogoAssetId,
    logo_url: effLogoUrl,
    background_asset_id: effBgAssetId,
    background_url: effBgUrl,
    has_visual_override: hasOverride,
  };

  return {
    has_override: hasOverride,
    override: formattedOverride,
    inherited_profile: inheritedProfile,
    effective_profile: effectiveProfile,
    visual_override_banner_url: override.banner_asset_id ? overrideBannerUrl : null,
  };
}

async function loadTenantDefaultProfileRow(
  db: DbExecutor,
  tenantId: string,
): Promise<Record<string, unknown> | null> {
  return db.queryOne<Record<string, unknown>>(
    `SELECT * FROM launcher_profiles
     WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
     ORDER BY version DESC LIMIT 1`,
    [tenantId, true],
  );
}

export function registerDeviceVisualOverrideRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // PARTNER: GET / PATCH / DELETE /api/v1/partner/devices/:id/visual-override
  // ===========================================================================
  router.get('/api/v1/partner/devices/:id/visual-override', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const baseProfile = await loadTenantDefaultProfileRow(app.db, partner.tenantId);
    const currentOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const assetIds = [
      ...collectVisualOverrideAssetIds(currentOverride),
      ...collectProfileRowAssetIds(baseProfile),
    ];
    const assetCache = await batchLoadBrandingAssets(app.db, assetIds, partner.tenantId);

    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId: partner.tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: currentOverride,
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      has_override: resolved.has_override,
      updated_at: device.visual_override_updated_at
        ? toIsoStringSafe(device.visual_override_updated_at)
        : null,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
    });
  });

  router.patch('/api/v1/partner/devices/:id/visual-override', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await assertTenantPlanActive(app.db, partner.tenantId);

    const deviceId = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const beforeOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const { next: nextOverride, referencedAssetIds } = applyVisualOverridePatch(
      beforeOverride,
      ctx.body,
    );

    // Validação cross-tenant obrigatória para TODOS os *_asset_id referenciados (retorna 404 + security_event!)
    for (const assetId of referencedAssetIds) {
      await findTenantResourceOr404(
        app.db,
        'branding_assets',
        assetId,
        partner,
        ctx.ip,
        'Asset White Label não encontrado.',
      );
    }

    const now = nowIso();
    const hasOverrideAfter = hasAnyVisualOverride(nextOverride);
    const updatedAt = hasOverrideAfter ? now : null;

    await app.db.execute(
      `UPDATE devices
       SET visual_override = ?, visual_override_updated_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [JSON.stringify(nextOverride), updatedAt, now, deviceId, partner.tenantId],
    );

    const syncNow = optionalBoolean(ctx.body, 'sync_now') !== false;
    let syncCommand: Record<string, unknown> | null = null;
    if (syncNow) {
      syncCommand = await issueSignedRemoteCommand(app, {
        tenantId: partner.tenantId,
        deviceId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: {
            reason: hasOverrideAfter
              ? 'DEVICE_VISUAL_OVERRIDE_UPDATED'
              : 'DEVICE_VISUAL_OVERRIDE_RESET',
          },
          ttl_seconds: 900,
        },
      });
    }

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_UPDATE_DEVICE_VISUAL_OVERRIDE',
      entityType: 'device',
      entityId: deviceId,
      justification: hasOverrideAfter
        ? 'Personalização visual individual da TV Box atualizada pelo revendedor'
        : 'Personalização visual individual removida (voltou a herdar da marca)',
      ipAddress: ctx.ip,
      before: beforeOverride,
      after: nextOverride,
    });

    const baseProfile = await loadTenantDefaultProfileRow(app.db, partner.tenantId);
    const assetIds = [
      ...collectVisualOverrideAssetIds(nextOverride),
      ...collectProfileRowAssetIds(baseProfile),
    ];
    const assetCache = await batchLoadBrandingAssets(app.db, assetIds, partner.tenantId);

    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId: partner.tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: nextOverride,
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      has_override: resolved.has_override,
      updated_at: updatedAt,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
      sync_command: syncCommand,
    });
  });

  router.delete('/api/v1/partner/devices/:id/visual-override', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const beforeOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const now = nowIso();

    await app.db.execute(
      `UPDATE devices
       SET visual_override = '{}', visual_override_updated_at = NULL, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [now, deviceId, partner.tenantId],
    );

    const syncNow = optionalBoolean(ctx.body, 'sync_now') !== false;
    let syncCommand: Record<string, unknown> | null = null;
    if (syncNow) {
      syncCommand = await issueSignedRemoteCommand(app, {
        tenantId: partner.tenantId,
        deviceId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: { reason: 'DEVICE_VISUAL_OVERRIDE_RESET' },
          ttl_seconds: 900,
        },
      });
    }

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_RESET_DEVICE_VISUAL_OVERRIDE',
      entityType: 'device',
      entityId: deviceId,
      justification: 'Restauração da TV Box para o visual padrão da marca',
      ipAddress: ctx.ip,
      before: beforeOverride,
      after: {},
    });

    const baseProfile = await loadTenantDefaultProfileRow(app.db, partner.tenantId);
    const assetCache = await batchLoadBrandingAssets(
      app.db,
      collectProfileRowAssetIds(baseProfile),
      partner.tenantId,
    );
    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId: partner.tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: {},
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      has_override: false,
      updated_at: null,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
      sync_command: syncCommand,
    });
  });

  // ===========================================================================
  // MASTER: GET / PATCH / DELETE /api/v1/master/devices/:id/visual-override
  // ===========================================================================
  router.get('/api/v1/master/devices/:id/visual-override', async (ctx) => {
    await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!device) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }
    const tenantId = String(device.tenant_id);
    const baseProfile = await loadTenantDefaultProfileRow(app.db, tenantId);
    const currentOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const assetIds = [
      ...collectVisualOverrideAssetIds(currentOverride),
      ...collectProfileRowAssetIds(baseProfile),
    ];
    const assetCache = await batchLoadBrandingAssets(app.db, assetIds, tenantId);
    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: currentOverride,
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      tenant_id: tenantId,
      has_override: resolved.has_override,
      updated_at: device.visual_override_updated_at
        ? toIsoStringSafe(device.visual_override_updated_at)
        : null,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
    });
  });

  router.patch('/api/v1/master/devices/:id/visual-override', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!device) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }
    const tenantId = String(device.tenant_id);
    const beforeOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const { next: nextOverride, referencedAssetIds } = applyVisualOverridePatch(
      beforeOverride,
      ctx.body,
    );

    // Garante que todos os assets pertençam ao tenant da TV Box
    for (const assetId of referencedAssetIds) {
      const asset = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM branding_assets WHERE id = ? AND tenant_id = ?',
        [assetId, tenantId],
      );
      if (!asset) {
        throw new NotFoundError('Asset White Label não encontrado para o revendedor desta TV Box.');
      }
    }

    const now = nowIso();
    const hasOverrideAfter = hasAnyVisualOverride(nextOverride);
    const updatedAt = hasOverrideAfter ? now : null;

    await app.db.execute(
      `UPDATE devices
       SET visual_override = ?, visual_override_updated_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [JSON.stringify(nextOverride), updatedAt, now, deviceId, tenantId],
    );

    const syncNow = optionalBoolean(ctx.body, 'sync_now') !== false;
    let syncCommand: Record<string, unknown> | null = null;
    if (syncNow) {
      syncCommand = await issueSignedRemoteCommand(app, {
        tenantId,
        deviceId,
        actorUserId: master.id,
        ipAddress: ctx.ip,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: {
            reason: hasOverrideAfter
              ? 'DEVICE_VISUAL_OVERRIDE_UPDATED'
              : 'DEVICE_VISUAL_OVERRIDE_RESET',
          },
          ttl_seconds: 900,
        },
      });
    }

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'MASTER_UPDATE_DEVICE_VISUAL_OVERRIDE',
      entityType: 'device',
      entityId: deviceId,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Atualização de personalização visual individual via Painel Master',
        ),
      ipAddress: ctx.ip,
      before: beforeOverride,
      after: nextOverride,
    });

    const baseProfile = await loadTenantDefaultProfileRow(app.db, tenantId);
    const assetIds = [
      ...collectVisualOverrideAssetIds(nextOverride),
      ...collectProfileRowAssetIds(baseProfile),
    ];
    const assetCache = await batchLoadBrandingAssets(app.db, assetIds, tenantId);
    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: nextOverride,
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      tenant_id: tenantId,
      has_override: resolved.has_override,
      updated_at: updatedAt,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
      sync_command: syncCommand,
    });
  });

  router.delete('/api/v1/master/devices/:id/visual-override', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const device = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!device) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }
    const tenantId = String(device.tenant_id);
    const beforeOverride = parseStoredDeviceVisualOverride(device.visual_override);
    const now = nowIso();

    await app.db.execute(
      `UPDATE devices
       SET visual_override = '{}', visual_override_updated_at = NULL, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [now, deviceId, tenantId],
    );

    const syncNow = optionalBoolean(ctx.body, 'sync_now') !== false;
    let syncCommand: Record<string, unknown> | null = null;
    if (syncNow) {
      syncCommand = await issueSignedRemoteCommand(app, {
        tenantId,
        deviceId,
        actorUserId: master.id,
        ipAddress: ctx.ip,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: { reason: 'DEVICE_VISUAL_OVERRIDE_RESET' },
          ttl_seconds: 900,
        },
      });
    }

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'MASTER_RESET_DEVICE_VISUAL_OVERRIDE',
      entityType: 'device',
      entityId: deviceId,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Restauração do visual padrão da marca via Painel Master',
        ),
      ipAddress: ctx.ip,
      before: beforeOverride,
      after: {},
    });

    const baseProfile = await loadTenantDefaultProfileRow(app.db, tenantId);
    const assetCache = await batchLoadBrandingAssets(
      app.db,
      collectProfileRowAssetIds(baseProfile),
      tenantId,
    );
    const resolved = await resolveEffectiveDeviceProfile(app, {
      tenantId,
      baseProfileRow: baseProfile,
      deviceOverrideRaw: {},
      assetCache,
    });

    sendJson(ctx.res, 200, {
      device_id: deviceId,
      tenant_id: tenantId,
      has_override: false,
      updated_at: null,
      override: resolved.override,
      inherited_profile: resolved.inherited_profile,
      effective_profile: resolved.effective_profile,
      sync_command: syncCommand,
    });
  });
}
