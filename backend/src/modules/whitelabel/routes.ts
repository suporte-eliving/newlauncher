import { asBool, asNumber, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import {
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  requirePartnerOwner,
} from '../auth/guard.js';
import {
  consumeQuotaCategoriesInTx,
  detectWhiteLabelChanges,
  getPartnerQuotaSummary,
  previewWhiteLabelPublishCost,
} from '../commercial/monetization.js';
import {
  canonicalizeFrontShortcutsList,
  sanitizeStoredCarouselSlides,
  sanitizeStoredHeroBanners,
  signCarouselSlidesAssets,
  signHeroBannersAssets,
} from '../commercial/service.js';
import { normalizeRealWhatsapp, pickRealWhatsapp } from '../../shared/pix-brcode.js';
import { enqueueSyncConfigForDevices } from '../commands/routes.js';

function parseNullableEmptyPreservingString(
  body: Record<string, unknown>,
  key: string,
  fallback: string | null = null,
): string | null {
  if (!(key in body) || body[key] === undefined) {
    return fallback;
  }
  if (body[key] === null) {
    return null;
  }
  if (typeof body[key] === 'string') {
    return body[key].trim();
  }
  return fallback;
}

function collectMediaCollectionAssetIds(
  body: Record<string, unknown>,
  incomingTheme?: Record<string, unknown>,
): string[] {
  const ids = new Set<string>();
  const collectFromList = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const candidate = (item as Record<string, unknown>).image_asset_id;
      if (typeof candidate === 'string' && candidate.trim()) {
        ids.add(candidate.trim());
      }
    }
  };
  collectFromList(body.carousel_slides);
  collectFromList(body.hero_banners);
  if (incomingTheme) {
    collectFromList(incomingTheme.carousel_slides);
    collectFromList(incomingTheme.hero_banners);
  }
  return Array.from(ids);
}

const VALID_SCOPES = ['TENANT_DEFAULT', 'GROUP', 'DEVICE'] as const;
const VALID_ASSET_KINDS = ['LOGO', 'BANNER', 'BACKGROUND', 'ICON'] as const;
// [A-03] SVG removido por segurança contra Stored XSS
const ALLOWED_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
// [v4.4.0] Limite rígido 4 MB compatível com DirectImageLoader do Android TV (SupportUtilities.kt)
export const MAX_BRANDING_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_AUTO_OPEN_TV_ON_START = true;
const DEFAULT_AUTO_OPEN_TV_DELAY_SEC = 3;

export function detectImageMimeByMagicBytes(buffer: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateBrandingImageUpload(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): 'image/png' | 'image/jpeg' | 'image/webp' {
  const normalizedMime = mimeType.toLowerCase().split(';')[0]!.trim();
  if (!ALLOWED_IMAGE_MIMES.includes(normalizedMime) || filename.toLowerCase().endsWith('.svg')) {
    throw new BadRequestError(
      `Tipo de arquivo '${mimeType}' não permitido por segurança (SVG bloqueado). Permitidos: ${ALLOWED_IMAGE_MIMES.join(', ')}.`,
      'UNSUPPORTED_IMAGE_MIME',
    );
  }
  if (buffer.length === 0) {
    throw new BadRequestError('Arquivo de imagem vazio.', 'EMPTY_IMAGE');
  }
  if (buffer.length > MAX_BRANDING_IMAGE_BYTES) {
    throw new BadRequestError(
      `A imagem enviada tem ${(buffer.length / (1024 * 1024)).toFixed(2)} MB e ultrapassa o limite de 4 MB aceito pelas TV Boxes Android TV.`,
      'IMAGE_TOO_LARGE',
    );
  }
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').toLowerCase();
  if (headText.includes('<svg') || headText.includes('<script')) {
    throw new BadRequestError(
      'Conteúdo SVG/HTML não permitido em upload de imagem por segurança.',
      'UNSUPPORTED_IMAGE_MIME',
    );
  }
  const detectedMime = detectImageMimeByMagicBytes(buffer);
  if (!detectedMime) {
    throw new BadRequestError(
      'Arquivo inválido: os bytes reais da imagem não correspondem a PNG, JPEG ou WebP autêntico.',
      'INVALID_IMAGE_MAGIC_BYTES',
    );
  }
  return detectedMime;
}

function normalizeAutoOpenTvDelaySec(raw: unknown, fallback = DEFAULT_AUTO_OPEN_TV_DELAY_SEC): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(10, Math.max(0, Math.round(parsed)));
}

function normalizeThemeObject(raw: unknown): Record<string, unknown> {
  const obj =
    typeof raw === 'string'
      ? parseJsonSafe<Record<string, unknown>>(raw, {})
      : raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};

  const primary = obj.primaryColor ?? obj.primary;
  const background = obj.backgroundColor ?? obj.background;
  const accent = obj.accentColor ?? obj.accent;

  const rawOnStart =
    obj.auto_open_tv_on_start !== undefined
      ? obj.auto_open_tv_on_start
      : obj.auto_open_tv_on_boot;

  return {
    ...obj,
    ...(primary !== undefined ? { primary, primaryColor: primary } : {}),
    ...(background !== undefined ? { background, backgroundColor: background } : {}),
    ...(accent !== undefined ? { accent, accentColor: accent } : {}),
    ...(obj.cleaner_keep_standard_streaming !== undefined
      ? { cleaner_keep_standard_streaming: asBool(obj.cleaner_keep_standard_streaming) }
      : {}),
    ...(obj.cleaner_auto_boost_on_tv_launch !== undefined
      ? { cleaner_auto_boost_on_tv_launch: asBool(obj.cleaner_auto_boost_on_tv_launch) }
      : {}),
    ...(obj.cleaner_auto_boost_on_boot !== undefined
      ? { cleaner_auto_boost_on_boot: asBool(obj.cleaner_auto_boost_on_boot) }
      : {}),
    ...(rawOnStart !== undefined
      ? {
          auto_open_tv_on_start: asBool(rawOnStart),
          auto_open_tv_on_boot: asBool(rawOnStart),
        }
      : {}),
    ...(obj.auto_open_tv_delay_sec !== undefined
      ? { auto_open_tv_delay_sec: normalizeAutoOpenTvDelaySec(obj.auto_open_tv_delay_sec) }
      : {}),
    ...(obj.show_hero_text !== undefined ? { show_hero_text: asBool(obj.show_hero_text) } : {}),
    ...(Array.isArray(obj.hero_banners)
      ? { hero_banners: sanitizeStoredHeroBanners(obj.hero_banners) }
      : {}),
    ...(Array.isArray(obj.carousel_slides)
      ? { carousel_slides: sanitizeStoredCarouselSlides(obj.carousel_slides) }
      : {}),
  };
}

function normalizeLayoutObject(raw: unknown): Record<string, unknown> {
  const obj =
    typeof raw === 'string'
      ? parseJsonSafe<Record<string, unknown>>(raw, {})
      : raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};

  const rawOnStart =
    obj.auto_open_tv_on_start !== undefined
      ? obj.auto_open_tv_on_start
      : obj.auto_open_tv_on_boot;

  return {
    ...obj,
    ...(rawOnStart !== undefined
      ? {
          auto_open_tv_on_start: asBool(rawOnStart),
          auto_open_tv_on_boot: asBool(rawOnStart),
        }
      : {}),
    ...(obj.auto_open_tv_delay_sec !== undefined
      ? { auto_open_tv_delay_sec: normalizeAutoOpenTvDelaySec(obj.auto_open_tv_delay_sec) }
      : {}),
  };
}

function resolveAutoOpenSettings(
  themeObj: Record<string, unknown>,
  layoutObj: Record<string, unknown>,
  body?: Record<string, unknown>,
  previousTheme?: Record<string, unknown>,
  previousLayout?: Record<string, unknown>,
): { auto_open_tv_on_start: boolean; auto_open_tv_on_boot: boolean; auto_open_tv_delay_sec: number } {
  const bodyOnStart =
    body && body.auto_open_tv_on_start !== undefined
      ? optionalBoolean(body, 'auto_open_tv_on_start')
      : body && body.auto_open_tv_on_boot !== undefined
        ? optionalBoolean(body, 'auto_open_tv_on_boot')
        : null;
  const autoOpenTvOnStart =
    bodyOnStart !== null
      ? bodyOnStart
      : themeObj.auto_open_tv_on_start !== undefined
        ? asBool(themeObj.auto_open_tv_on_start)
        : themeObj.auto_open_tv_on_boot !== undefined
          ? asBool(themeObj.auto_open_tv_on_boot)
          : layoutObj.auto_open_tv_on_start !== undefined
            ? asBool(layoutObj.auto_open_tv_on_start)
            : layoutObj.auto_open_tv_on_boot !== undefined
              ? asBool(layoutObj.auto_open_tv_on_boot)
              : previousTheme?.auto_open_tv_on_start !== undefined
                ? asBool(previousTheme.auto_open_tv_on_start)
                : previousTheme?.auto_open_tv_on_boot !== undefined
                  ? asBool(previousTheme.auto_open_tv_on_boot)
                  : previousLayout?.auto_open_tv_on_start !== undefined
                    ? asBool(previousLayout.auto_open_tv_on_start)
                    : previousLayout?.auto_open_tv_on_boot !== undefined
                      ? asBool(previousLayout.auto_open_tv_on_boot)
                      : DEFAULT_AUTO_OPEN_TV_ON_START;

  const rawDelay =
    body && body.auto_open_tv_delay_sec !== undefined
      ? body.auto_open_tv_delay_sec
      : themeObj.auto_open_tv_delay_sec !== undefined
        ? themeObj.auto_open_tv_delay_sec
        : layoutObj.auto_open_tv_delay_sec !== undefined
          ? layoutObj.auto_open_tv_delay_sec
          : previousTheme?.auto_open_tv_delay_sec !== undefined
            ? previousTheme.auto_open_tv_delay_sec
            : previousLayout?.auto_open_tv_delay_sec;

  const autoOpenTvDelaySec = normalizeAutoOpenTvDelaySec(rawDelay, DEFAULT_AUTO_OPEN_TV_DELAY_SEC);

  return {
    auto_open_tv_on_start: autoOpenTvOnStart,
    auto_open_tv_on_boot: autoOpenTvOnStart,
    auto_open_tv_delay_sec: autoOpenTvDelaySec,
  };
}

function parseJsonOrValue<T>(primaryVal: unknown, aliasVal: unknown, fallback: T): T {
  const chosen = primaryVal !== undefined ? primaryVal : aliasVal;
  if (chosen === undefined || chosen === null) return fallback;
  if (typeof chosen === 'string') {
    return parseJsonSafe<T>(chosen, fallback);
  }
  return chosen as T;
}

function mergeCommercialFieldsIntoTheme(
  themeObj: Record<string, unknown>,
  body: Record<string, unknown>,
  incomingThemeObj?: Record<string, unknown>,
  incomingLayoutObj?: Record<string, unknown>,
  previousTheme?: Record<string, unknown>,
  previousLayout?: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...themeObj };

  if (body.carousel_slides !== undefined) {
    const sanitized = sanitizeStoredCarouselSlides(body.carousel_slides);
    merged.carousel_slides = sanitized;
    merged.carousel_slides_explicit_empty =
      Array.isArray(body.carousel_slides) && sanitized.length === 0;
  } else if (incomingThemeObj && incomingThemeObj.carousel_slides !== undefined) {
    const sanitized = sanitizeStoredCarouselSlides(incomingThemeObj.carousel_slides);
    merged.carousel_slides = sanitized;
    merged.carousel_slides_explicit_empty =
      Array.isArray(incomingThemeObj.carousel_slides) && sanitized.length === 0;
  } else if (Array.isArray(merged.carousel_slides)) {
    merged.carousel_slides = sanitizeStoredCarouselSlides(merged.carousel_slides);
  } else if (Array.isArray(previousTheme?.carousel_slides)) {
    merged.carousel_slides = sanitizeStoredCarouselSlides(previousTheme.carousel_slides);
    if (previousTheme?.carousel_slides_explicit_empty !== undefined) {
      merged.carousel_slides_explicit_empty = asBool(previousTheme.carousel_slides_explicit_empty);
    }
  }

  if (body.hero_banners !== undefined) {
    merged.hero_banners = sanitizeStoredHeroBanners(body.hero_banners);
  } else if (incomingThemeObj && incomingThemeObj.hero_banners !== undefined) {
    merged.hero_banners = sanitizeStoredHeroBanners(incomingThemeObj.hero_banners);
  } else if (Array.isArray(merged.hero_banners)) {
    merged.hero_banners = sanitizeStoredHeroBanners(merged.hero_banners);
  } else if (Array.isArray(previousTheme?.hero_banners)) {
    merged.hero_banners = sanitizeStoredHeroBanners(previousTheme.hero_banners);
  }

  if (body.show_hero_text !== undefined) {
    merged.show_hero_text = optionalBoolean(body, 'show_hero_text') ?? true;
  } else if (incomingThemeObj && incomingThemeObj.show_hero_text !== undefined) {
    merged.show_hero_text = asBool(incomingThemeObj.show_hero_text);
  } else if (previousTheme && previousTheme.show_hero_text !== undefined) {
    merged.show_hero_text = asBool(previousTheme.show_hero_text);
  } else if (merged.show_hero_text === undefined) {
    merged.show_hero_text = true;
  }

  if (merged.support_whatsapp !== undefined) {
    merged.support_whatsapp = normalizeRealWhatsapp(merged.support_whatsapp) ?? '';
  }
  if (body.front_shortcuts !== undefined) {
    merged.front_shortcuts = canonicalizeFrontShortcutsList(body.front_shortcuts);
  }
  if (body.support_whatsapp !== undefined) {
    merged.support_whatsapp = normalizeRealWhatsapp(optionalString(body, 'support_whatsapp')) ?? '';
  }
  if (body.show_pix_on_tv !== undefined) {
    merged.show_pix_on_tv = optionalBoolean(body, 'show_pix_on_tv') ?? true;
  }
  if (body.show_due_date_on_tv !== undefined) {
    merged.show_due_date_on_tv = optionalBoolean(body, 'show_due_date_on_tv') ?? true;
  }
  if (body.cleaner_keep_standard_streaming !== undefined) {
    merged.cleaner_keep_standard_streaming =
      optionalBoolean(body, 'cleaner_keep_standard_streaming') ?? true;
  }
  if (body.cleaner_auto_boost_on_tv_launch !== undefined) {
    merged.cleaner_auto_boost_on_tv_launch =
      optionalBoolean(body, 'cleaner_auto_boost_on_tv_launch') ?? true;
  }
  if (body.cleaner_auto_boost_on_boot !== undefined) {
    merged.cleaner_auto_boost_on_boot =
      optionalBoolean(body, 'cleaner_auto_boost_on_boot') ?? true;
  }
  const autoOpen = resolveAutoOpenSettings(
    incomingThemeObj ?? {},
    incomingLayoutObj ?? {},
    body,
    previousTheme ?? merged,
    previousLayout,
  );
  merged.auto_open_tv_on_start = autoOpen.auto_open_tv_on_start;
  merged.auto_open_tv_on_boot = autoOpen.auto_open_tv_on_boot;
  merged.auto_open_tv_delay_sec = autoOpen.auto_open_tv_delay_sec;
  return merged;
}

async function formatProfileRowWithSignedAssets(
  app: AppContext,
  tenantId: string,
  row: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const signAsset = async (assetId: unknown): Promise<string | null> => {
    if (typeof assetId !== 'string' || !assetId) return null;
    const asset = await app.db.queryOne<{ storage_path: string; filename: string; mime_type: string }>(
      'SELECT storage_path, filename, mime_type FROM branding_assets WHERE id = ? AND tenant_id = ?',
      [assetId, tenantId],
    );
    if (!asset) return null;
    return app.storage.createSignedToken(
      asset.storage_path,
      asset.filename,
      asset.mime_type,
      app.config.fileTokenTtlSeconds,
    ).url;
  };

  const rawTheme = normalizeThemeObject(row.theme_json);
  const rawLayout = normalizeLayoutObject(row.layout_json);
  const autoOpen = resolveAutoOpenSettings(rawTheme, rawLayout);
  const showHeroText = rawTheme.show_hero_text !== undefined ? asBool(rawTheme.show_hero_text) : true;
  const signedSlides = Array.isArray(rawTheme.carousel_slides)
    ? await signCarouselSlidesAssets(sanitizeStoredCarouselSlides(rawTheme.carousel_slides), signAsset)
    : undefined;
  const signedHeroBanners = Array.isArray(rawTheme.hero_banners)
    ? await signHeroBannersAssets(sanitizeStoredHeroBanners(rawTheme.hero_banners), signAsset)
    : [];
  const sanitizedSupportWhatsapp = pickRealWhatsapp(rawTheme.support_whatsapp, row.support_contact);
  const theme: Record<string, unknown> = {
    ...rawTheme,
    show_hero_text: showHeroText,
    hero_banners: signedHeroBanners,
    ...(signedSlides !== undefined ? { carousel_slides: signedSlides } : {}),
    ...(rawTheme.support_whatsapp !== undefined
      ? { support_whatsapp: sanitizedSupportWhatsapp ?? '' }
      : {}),
    auto_open_tv_on_start: autoOpen.auto_open_tv_on_start,
    auto_open_tv_on_boot: autoOpen.auto_open_tv_on_boot,
    auto_open_tv_delay_sec: autoOpen.auto_open_tv_delay_sec,
  };
  const layout: Record<string, unknown> = {
    ...rawLayout,
    auto_open_tv_on_start: autoOpen.auto_open_tv_on_start,
    auto_open_tv_on_boot: autoOpen.auto_open_tv_on_boot,
    auto_open_tv_delay_sec: autoOpen.auto_open_tv_delay_sec,
  };
  const commonApps = parseJsonSafe<string[]>(row.common_apps_json, []);

  return {
    ...row,
    support_contact: sanitizedSupportWhatsapp,
    show_common_apps_section: asBool(row.show_common_apps_section),
    is_active: asBool(row.is_active),
    common_apps: commonApps,
    common_apps_json: JSON.stringify(commonApps),
    theme,
    theme_json: JSON.stringify(theme),
    layout,
    layout_json: JSON.stringify(layout),
    show_hero_text: showHeroText,
    hero_banners: signedHeroBanners,
    carousel_slides: signedSlides ?? [],
    front_shortcuts: Array.isArray(theme.front_shortcuts)
      ? canonicalizeFrontShortcutsList(theme.front_shortcuts)
      : [],
    support_whatsapp: sanitizedSupportWhatsapp,
    show_pix_on_tv: theme.show_pix_on_tv !== undefined ? asBool(theme.show_pix_on_tv) : true,
    show_due_date_on_tv:
      theme.show_due_date_on_tv !== undefined ? asBool(theme.show_due_date_on_tv) : true,
    cleaner_keep_standard_streaming:
      theme.cleaner_keep_standard_streaming !== undefined
        ? asBool(theme.cleaner_keep_standard_streaming)
        : true,
    cleaner_auto_boost_on_tv_launch:
      theme.cleaner_auto_boost_on_tv_launch !== undefined
        ? asBool(theme.cleaner_auto_boost_on_tv_launch)
        : true,
    cleaner_auto_boost_on_boot:
      theme.cleaner_auto_boost_on_boot !== undefined
        ? asBool(theme.cleaner_auto_boost_on_boot)
        : true,
    auto_open_tv_on_start: autoOpen.auto_open_tv_on_start,
    auto_open_tv_on_boot: autoOpen.auto_open_tv_on_boot,
    auto_open_tv_delay_sec: autoOpen.auto_open_tv_delay_sec,
    logo_url: await signAsset(row.logo_asset_id),
    banner_image_url: await signAsset(row.banner_image_asset_id),
    background_url: await signAsset(row.background_asset_id),
  };
}

export function registerWhiteLabelRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/partner/profiles (lista perfis ativos; ?include_history=true retorna todas as versões)
  router.get('/api/v1/partner/profiles', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const includeHistory = ctx.query.get('include_history') === 'true';
    const scopeFilter = ctx.query.get('scope');

    let sql = 'SELECT * FROM launcher_profiles WHERE tenant_id = ?';
    const params: (string | boolean)[] = [partner.tenantId];
    if (!includeHistory) {
      sql += ' AND is_active = ?';
      params.push(true);
    }
    if (scopeFilter && VALID_SCOPES.includes(scopeFilter as (typeof VALID_SCOPES)[number])) {
      sql += ' AND scope = ?';
      params.push(scopeFilter);
    }
    sql += ' ORDER BY scope ASC, name ASC, version DESC';

    const rows = await app.db.query<Record<string, unknown>>(sql, params);
    const formatted = await Promise.all(
      rows.map((r) => formatProfileRowWithSignedAssets(app, partner.tenantId, r)),
    );
    sendJson(ctx.res, 200, formatted, { total: formatted.length, include_history: includeHistory });
  });

  // GET /api/v1/partner/profiles/:id/history
  router.get('/api/v1/partner/profiles/:id/history', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const profile = await findTenantResourceOr404<{
      id: string;
      scope: string;
      target_id: string | null;
      name: string;
    }>(app.db, 'launcher_profiles', ctx.params.id!, partner, ctx.ip, 'Perfil White Label não encontrado.');

    const history = await app.db.query<Record<string, unknown>>(
      profile.target_id
        ? `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ?
           ORDER BY version DESC`
        : `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ?
           ORDER BY version DESC`,
      profile.target_id
        ? [partner.tenantId, profile.scope, profile.target_id, profile.name]
        : [partner.tenantId, profile.scope, profile.name],
    );

    const formatted = await Promise.all(
      history.map((r) => formatProfileRowWithSignedAssets(app, partner.tenantId, r)),
    );
    sendJson(ctx.res, 200, formatted, { total: formatted.length });
  });

  // POST /api/v1/partner/profiles (restrito a reseller_owner)
  router.post('/api/v1/partner/profiles', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const name = requireString(ctx.body, 'name', 'nome do perfil');
    const displayBrand = requireString(ctx.body, 'display_brand', 'marca exibida');
    const scope = (optionalString(ctx.body, 'scope') ?? 'TENANT_DEFAULT').toUpperCase();
    const targetId = optionalString(ctx.body, 'target_id');

    if (!VALID_SCOPES.includes(scope as (typeof VALID_SCOPES)[number])) {
      throw new BadRequestError(`scope inválido. Use: ${VALID_SCOPES.join(', ')}.`);
    }
    if (scope === 'DEVICE' && !targetId) {
      throw new BadRequestError('target_id (ID do dispositivo) é obrigatório quando scope = DEVICE.');
    }
    if (scope === 'DEVICE' && targetId) {
      await findTenantResourceOr404(app.db, 'devices', targetId, partner, ctx.ip, 'Dispositivo não encontrado.');
    }

    // [B-10] Valida todos os asset IDs (inclusive em carousel_slides e hero_banners) contra acesso cross-tenant
    const bannerAssetId = optionalString(ctx.body, 'banner_image_asset_id');
    const logoAssetId = optionalString(ctx.body, 'logo_asset_id');
    const bgAssetId = optionalString(ctx.body, 'background_asset_id');

    const id = randomId();
    const now = nowIso();
    // [B-05] Aceita tanto `theme`/`layout`/`common_apps` quanto `theme_json`/`layout_json`/`common_apps_json`
    // [v3.0/v4.3] Também persiste `carousel_slides`, `hero_banners`, `show_hero_text`, `front_shortcuts`, `support_whatsapp`, `show_pix_on_tv`, `show_due_date_on_tv`
    const commonApps = parseJsonOrValue<string[]>(ctx.body.common_apps, ctx.body.common_apps_json, []);
    const incomingTheme = normalizeThemeObject(
      parseJsonOrValue<Record<string, unknown>>(ctx.body.theme, ctx.body.theme_json, {}),
    );
    const incomingLayout = normalizeLayoutObject(
      parseJsonOrValue<Record<string, unknown>>(ctx.body.layout, ctx.body.layout_json, {}),
    );

    const mediaAssetIds = collectMediaCollectionAssetIds(ctx.body, incomingTheme);
    for (const assetId of new Set([
      ...(bannerAssetId ? [bannerAssetId] : []),
      ...(logoAssetId ? [logoAssetId] : []),
      ...(bgAssetId ? [bgAssetId] : []),
      ...mediaAssetIds,
    ])) {
      await findTenantResourceOr404(
        app.db,
        'branding_assets',
        assetId,
        partner,
        ctx.ip,
        'Asset White Label não encontrado.',
      );
    }
    const theme = mergeCommercialFieldsIntoTheme(
      incomingTheme,
      ctx.body,
      incomingTheme,
      incomingLayout,
    );
    const layout = {
      ...incomingLayout,
      auto_open_tv_on_start: theme.auto_open_tv_on_start,
      auto_open_tv_delay_sec: theme.auto_open_tv_delay_sec,
    };

    const existingSameProfile = await app.db.queryOne<Record<string, unknown>>(
      targetId
        ? `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ? AND is_active = ?
           ORDER BY version DESC LIMIT 1`
        : `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ? AND is_active = ?
           ORDER BY version DESC LIMIT 1`,
      targetId
        ? [partner.tenantId, scope, targetId, name, true]
        : [partner.tenantId, scope, name, true],
    );
    const changeDetection = detectWhiteLabelChanges(existingSameProfile, ctx.body);

    const quotaConsumption = await app.db.transaction(async (tx) => {
      const consumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        imageChanged: changeDetection.image_changed,
        appChanged: changeDetection.app_changed,
        notes: `Publicação de perfil White Label '${name}' (${scope})`,
        metadata: {
          scope,
          profile_name: name,
          changed_image_fields: changeDetection.changed_image_fields,
          changed_app_fields: changeDetection.changed_app_fields,
        },
      });

      await tx.execute(
        targetId
          ? `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ? AND is_active = ?`
          : `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ? AND is_active = ?`,
        targetId
          ? [false, now, partner.tenantId, scope, targetId, name, true]
          : [false, now, partner.tenantId, scope, name, true],
      );

      await tx.execute(
        `INSERT INTO launcher_profiles (
          id, tenant_id, scope, target_id, name, version, parent_profile_id,
          display_brand, primary_button_label, tv_app_package, show_common_apps_section,
          common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
          banner_image_asset_id, logo_asset_id, background_asset_id, support_contact,
          is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          partner.tenantId,
          scope,
          targetId,
          name,
          displayBrand,
          optionalString(ctx.body, 'primary_button_label') ?? 'Assistir TV',
          optionalString(ctx.body, 'tv_app_package'),
          optionalBoolean(ctx.body, 'show_common_apps_section') ?? true,
          JSON.stringify(commonApps),
          JSON.stringify(theme),
          JSON.stringify(layout),
          parseNullableEmptyPreservingString(ctx.body, 'banner_title', null),
          parseNullableEmptyPreservingString(ctx.body, 'banner_subtitle', null),
          bannerAssetId,
          logoAssetId,
          bgAssetId,
          optionalString(ctx.body, 'support_contact'),
          true,
          now,
          now,
        ],
      );

      return consumption;
    });

    const created = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM launcher_profiles WHERE id = ?',
      [id],
    );
    await enqueueSyncConfigForDevices(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      reason: 'LAUNCHER_PROFILE_CREATED',
      deviceIds: scope === 'DEVICE' && targetId ? [targetId] : undefined,
      extraPayload: { profile_id: id, scope },
    });
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);
    const formatted = created
      ? await formatProfileRowWithSignedAssets(app, partner.tenantId, created)
      : { id };
    sendJson(ctx.res, 201, {
      ...formatted,
      quota_consumption: quotaConsumption,
      quotas,
    });
  });

  // PATCH /api/v1/partner/profiles/:id (cria nova versão mantendo histórico imutável)
  router.patch('/api/v1/partner/profiles/:id', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const current = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'launcher_profiles',
      ctx.params.id!,
      partner,
      ctx.ip,
      'Perfil White Label não encontrado.',
    );

    const bannerAssetId =
      ctx.body.banner_image_asset_id !== undefined
        ? optionalString(ctx.body, 'banner_image_asset_id')
        : (current.banner_image_asset_id as string | null);
    const logoAssetId =
      ctx.body.logo_asset_id !== undefined
        ? optionalString(ctx.body, 'logo_asset_id')
        : (current.logo_asset_id as string | null);
    const bgAssetId =
      ctx.body.background_asset_id !== undefined
        ? optionalString(ctx.body, 'background_asset_id')
        : (current.background_asset_id as string | null);

    const previousTheme = normalizeThemeObject(current.theme_json);
    const previousLayout = normalizeLayoutObject(current.layout_json);
    const hasIncomingTheme = ctx.body.theme !== undefined || ctx.body.theme_json !== undefined;
    const hasIncomingLayout = ctx.body.layout !== undefined || ctx.body.layout_json !== undefined;
    const incomingTheme = hasIncomingTheme
      ? normalizeThemeObject(
          parseJsonOrValue<Record<string, unknown>>(ctx.body.theme, ctx.body.theme_json, {}),
        )
      : undefined;
    const incomingLayout = hasIncomingLayout
      ? normalizeLayoutObject(
          parseJsonOrValue<Record<string, unknown>>(ctx.body.layout, ctx.body.layout_json, {}),
        )
      : undefined;

    // [B-10] Valida novos asset IDs (inclusive em carousel_slides e hero_banners) contra acesso cross-tenant
    const patchMediaAssetIds = collectMediaCollectionAssetIds(ctx.body, incomingTheme);
    for (const candidate of new Set([
      ...(ctx.body.banner_image_asset_id !== undefined && bannerAssetId ? [bannerAssetId] : []),
      ...(ctx.body.logo_asset_id !== undefined && logoAssetId ? [logoAssetId] : []),
      ...(ctx.body.background_asset_id !== undefined && bgAssetId ? [bgAssetId] : []),
      ...patchMediaAssetIds,
    ])) {
      await findTenantResourceOr404(
        app.db,
        'branding_assets',
        candidate,
        partner,
        ctx.ip,
        'Asset White Label não encontrado.',
      );
    }

    const newId = randomId();
    const now = nowIso();
    const scope = String(current.scope);
    const targetId = (current.target_id as string | null) ?? null;
    const name = optionalString(ctx.body, 'name') ?? String(current.name);

    const maxRow = await app.db.queryOne<{ max_ver: number | null }>(
      targetId
        ? `SELECT MAX(version) AS max_ver FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ?`
        : `SELECT MAX(version) AS max_ver FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ?`,
      targetId
        ? [partner.tenantId, scope, targetId, String(current.name)]
        : [partner.tenantId, scope, String(current.name)],
    );
    const nextVersion = asNumber(maxRow?.max_ver, asNumber(current.version, 1)) + 1;

    // [B-05] Aceita tanto `theme`/`layout`/`common_apps` quanto `*_json`
    const nextCommonApps =
      ctx.body.common_apps !== undefined || ctx.body.common_apps_json !== undefined
        ? JSON.stringify(parseJsonOrValue<string[]>(ctx.body.common_apps, ctx.body.common_apps_json, []))
        : String(current.common_apps_json ?? '[]');

    const mergedThemeObj = mergeCommercialFieldsIntoTheme(
      incomingTheme ?? previousTheme,
      ctx.body,
      incomingTheme,
      incomingLayout,
      previousTheme,
      previousLayout,
    );
    const mergedLayoutObj = {
      ...(incomingLayout ?? previousLayout),
      auto_open_tv_on_start: mergedThemeObj.auto_open_tv_on_start,
      auto_open_tv_delay_sec: mergedThemeObj.auto_open_tv_delay_sec,
    };

    const nextTheme = JSON.stringify(mergedThemeObj);
    const nextLayout = JSON.stringify(mergedLayoutObj);

    const patchChanges = detectWhiteLabelChanges(current, ctx.body);

    const quotaConsumption = await app.db.transaction(async (tx) => {
      const consumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        imageChanged: patchChanges.image_changed,
        appChanged: patchChanges.app_changed,
        notes: `Atualização do perfil White Label '${name}' (v${nextVersion})`,
        metadata: {
          profile_id: newId,
          version: nextVersion,
          changed_image_fields: patchChanges.changed_image_fields,
          changed_app_fields: patchChanges.changed_app_fields,
        },
      });

      await tx.execute(
        targetId
          ? `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ? AND is_active = ?`
          : `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ? AND is_active = ?`,
        targetId
          ? [false, now, partner.tenantId, scope, targetId, String(current.name), true]
          : [false, now, partner.tenantId, scope, String(current.name), true],
      );

      await tx.execute(
        `INSERT INTO launcher_profiles (
          id, tenant_id, scope, target_id, name, version, parent_profile_id,
          display_brand, primary_button_label, tv_app_package, show_common_apps_section,
          common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
          banner_image_asset_id, logo_asset_id, background_asset_id, support_contact,
          is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId,
          partner.tenantId,
          scope,
          targetId,
          name,
          nextVersion,
          String(current.id),
          optionalString(ctx.body, 'display_brand') ?? String(current.display_brand),
          optionalString(ctx.body, 'primary_button_label') ?? String(current.primary_button_label),
          ctx.body.tv_app_package !== undefined
            ? optionalString(ctx.body, 'tv_app_package')
            : (current.tv_app_package as string | null),
          optionalBoolean(ctx.body, 'show_common_apps_section') ?? asBool(current.show_common_apps_section),
          nextCommonApps,
          nextTheme,
          nextLayout,
          parseNullableEmptyPreservingString(
            ctx.body,
            'banner_title',
            (current.banner_title as string | null) ?? null,
          ),
          parseNullableEmptyPreservingString(
            ctx.body,
            'banner_subtitle',
            (current.banner_subtitle as string | null) ?? null,
          ),
          bannerAssetId,
          logoAssetId,
          bgAssetId,
          ctx.body.support_contact !== undefined
            ? optionalString(ctx.body, 'support_contact')
            : (current.support_contact as string | null),
          true,
          now,
          now,
        ],
      );

      return consumption;
    });

    const created = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM launcher_profiles WHERE id = ?',
      [newId],
    );
    await enqueueSyncConfigForDevices(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      reason: 'LAUNCHER_PROFILE_UPDATED',
      deviceIds: scope === 'DEVICE' && targetId ? [targetId] : undefined,
      extraPayload: { profile_id: newId, scope, version: nextVersion },
    });
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);
    const formatted = created
      ? await formatProfileRowWithSignedAssets(app, partner.tenantId, created)
      : { id: newId, version: nextVersion };
    sendJson(ctx.res, 200, {
      ...formatted,
      quota_consumption: quotaConsumption,
      quotas,
    });
  });

  // POST /api/v1/partner/profiles/:id/restore
  router.post('/api/v1/partner/profiles/:id/restore', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const targetSnapshot = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'launcher_profiles',
      ctx.params.id!,
      partner,
      ctx.ip,
      'Versão de perfil White Label não encontrada para restauração.',
    );

    const scope = String(targetSnapshot.scope);
    const targetId = (targetSnapshot.target_id as string | null) ?? null;
    const name = String(targetSnapshot.name);

    const maxRow = await app.db.queryOne<{ max_ver: number | null }>(
      targetId
        ? `SELECT MAX(version) AS max_ver FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ?`
        : `SELECT MAX(version) AS max_ver FROM launcher_profiles
           WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ?`,
      targetId ? [partner.tenantId, scope, targetId, name] : [partner.tenantId, scope, name],
    );
    const nextVersion = asNumber(maxRow?.max_ver, 1) + 1;
    const restoredId = randomId();
    const now = nowIso();

    await app.db.transaction(async (tx) => {
      await tx.execute(
        targetId
          ? `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id = ? AND name = ? AND is_active = ?`
          : `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
             WHERE tenant_id = ? AND scope = ? AND target_id IS NULL AND name = ? AND is_active = ?`,
        targetId
          ? [false, now, partner.tenantId, scope, targetId, name, true]
          : [false, now, partner.tenantId, scope, name, true],
      );

      await tx.execute(
        `INSERT INTO launcher_profiles (
          id, tenant_id, scope, target_id, name, version, parent_profile_id,
          display_brand, primary_button_label, tv_app_package, show_common_apps_section,
          common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
          banner_image_asset_id, logo_asset_id, background_asset_id, support_contact,
          is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          restoredId,
          partner.tenantId,
          scope,
          targetId,
          name,
          nextVersion,
          String(targetSnapshot.id),
          String(targetSnapshot.display_brand),
          String(targetSnapshot.primary_button_label),
          targetSnapshot.tv_app_package as string | null,
          asBool(targetSnapshot.show_common_apps_section),
          String(targetSnapshot.common_apps_json ?? '[]'),
          String(targetSnapshot.theme_json ?? '{}'),
          String(targetSnapshot.layout_json ?? '{}'),
          targetSnapshot.banner_title as string | null,
          targetSnapshot.banner_subtitle as string | null,
          targetSnapshot.banner_image_asset_id as string | null,
          targetSnapshot.logo_asset_id as string | null,
          targetSnapshot.background_asset_id as string | null,
          targetSnapshot.support_contact as string | null,
          true,
          now,
          now,
        ],
      );
    });

    const restoredRow = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM launcher_profiles WHERE id = ?',
      [restoredId],
    );
    await enqueueSyncConfigForDevices(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      reason: 'LAUNCHER_PROFILE_RESTORED',
      deviceIds: scope === 'DEVICE' && targetId ? [targetId] : undefined,
      extraPayload: { profile_id: restoredId, scope, version: nextVersion },
    });
    const formatted = restoredRow
      ? await formatProfileRowWithSignedAssets(app, partner.tenantId, restoredRow)
      : { id: restoredId, version: nextVersion };

    sendJson(ctx.res, 200, {
      ...formatted,
      restored_from_profile_id: targetSnapshot.id,
      restored_from_version: targetSnapshot.version,
      profile: formatted,
    });
  });

  // GET /api/v1/partner/assets (?kind=BANNER|LOGO|BACKGROUND|ICON)
  router.get('/api/v1/partner/assets', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const rawKind = (ctx.query.get('kind') ?? '').trim().toUpperCase();
    const validKind = VALID_ASSET_KINDS.includes(rawKind as (typeof VALID_ASSET_KINDS)[number])
      ? rawKind
      : null;

    const rows = validKind
      ? await app.db.query<Record<string, unknown>>(
          'SELECT * FROM branding_assets WHERE tenant_id = ? AND kind = ? ORDER BY created_at DESC',
          [partner.tenantId, validKind],
        )
      : await app.db.query<Record<string, unknown>>(
          'SELECT * FROM branding_assets WHERE tenant_id = ? ORDER BY created_at DESC',
          [partner.tenantId],
        );

    sendJson(
      ctx.res,
      200,
      rows.map((r) => {
        const signed = app.storage.createSignedToken(
          String(r.storage_path),
          String(r.filename),
          String(r.mime_type),
          app.config.fileTokenTtlSeconds,
        );
        return {
          ...r,
          signed_url: signed.url,
          url: signed.url,
          signed_url_expires_at: signed.expiresAt,
        };
      }),
      { total: rows.length, ...(validKind ? { kind: validKind } : {}) },
    );
  });

  // DELETE /api/v1/partner/assets/:id (exclui asset do próprio tenant com validação cross-tenant)
  router.delete('/api/v1/partner/assets/:id', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const assetId = ctx.params.id!;
    const existing = await findTenantResourceOr404<{
      id: string;
      tenant_id: string;
      kind: string;
      filename: string;
      storage_path: string;
    }>(
      app.db,
      'branding_assets',
      assetId,
      partner,
      ctx.ip,
      'Asset White Label não encontrado.',
    );

    await app.db.execute(
      'DELETE FROM branding_assets WHERE id = ? AND tenant_id = ?',
      [existing.id, partner.tenantId],
    );

    try {
      const stillReferenced = await app.db.queryOne<{ id: string }>(
        'SELECT id FROM branding_assets WHERE tenant_id = ? AND storage_path = ? LIMIT 1',
        [partner.tenantId, existing.storage_path],
      );
      if (!stillReferenced) {
        app.storage.deleteLocalFile(existing.storage_path);
      }
    } catch {
      // Limpeza de disco local é melhor esforço e nunca deve falhar o DELETE
    }

    sendJson(ctx.res, 200, { deleted: true, id: existing.id });
  });

  // POST /api/v1/partner/assets (upload privado de logo/banner/fundo + bloqueio SVG XSS + teto 4 MB + magic bytes!)
  router.post('/api/v1/partner/assets', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    app.rateLimiter.check(`assets-upload:${partner.tenantId}`, 30, 60_000);
    const kind = (optionalString(ctx.body, 'kind') ?? 'LOGO').toUpperCase();
    if (!VALID_ASSET_KINDS.includes(kind as (typeof VALID_ASSET_KINDS)[number])) {
      throw new BadRequestError(`kind inválido. Use: ${VALID_ASSET_KINDS.join(', ')}.`);
    }

    let buffer: Buffer;
    let filename: string;
    let mimeType: string;

    if (ctx.files.length > 0 && ctx.files[0]!.buffer.length > 0) {
      buffer = ctx.files[0]!.buffer;
      filename = ctx.files[0]!.filename;
      mimeType = ctx.files[0]!.mimeType;
    } else {
      const b64 = optionalString(ctx.body, 'file_base64');
      if (!b64) {
        throw new BadRequestError('Envie o arquivo de imagem via multipart/form-data ou file_base64.');
      }
      const clean = b64.includes(',') ? b64.split(',')[1]! : b64;
      buffer = Buffer.from(clean, 'base64');
      filename = optionalString(ctx.body, 'filename') ?? `${kind.toLowerCase()}.png`;
      mimeType = optionalString(ctx.body, 'mime_type') ?? 'image/png';
    }

    const detectedMime = validateBrandingImageUpload(buffer, filename, mimeType);

    const stored = await app.storage.saveFileAsync(
      'assets',
      partner.tenantId,
      filename,
      buffer,
      detectedMime,
    );
    const id = randomId();
    const now = nowIso();

    await app.db.execute(
      `INSERT INTO branding_assets (
        id, tenant_id, kind, filename, mime_type, size_bytes, sha256, storage_path, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        partner.tenantId,
        kind,
        stored.safeFilename,
        detectedMime,
        stored.sizeBytes,
        stored.sha256,
        stored.storagePath,
        now,
      ],
    );

    const signed = app.storage.createSignedToken(
      stored.storagePath,
      stored.safeFilename,
      detectedMime,
      app.config.fileTokenTtlSeconds,
    );
    sendJson(ctx.res, 201, {
      id,
      tenant_id: partner.tenantId,
      kind,
      filename: stored.safeFilename,
      mime_type: detectedMime,
      size_bytes: stored.sizeBytes,
      sha256: stored.sha256,
      signed_url: signed.url,
      url: signed.url,
      signed_url_expires_at: signed.expiresAt,
      created_at: now,
    });
  });

  // GET /api/v1/master/assets (?tenant_id=<uuid>&kind=BANNER|LOGO|BACKGROUND|ICON)
  router.get('/api/v1/master/assets', async (ctx) => {
    await requireMaster(app, ctx);
    const tenantId = (ctx.query.get('tenant_id') ?? '').trim();
    if (!tenantId) {
      throw new BadRequestError('Informe tenant_id na query para listar assets de um revendedor.', 'VALIDATION_ERROR');
    }
    const rawKind = (ctx.query.get('kind') ?? '').trim().toUpperCase();
    const validKind = VALID_ASSET_KINDS.includes(rawKind as (typeof VALID_ASSET_KINDS)[number])
      ? rawKind
      : null;

    const rows = validKind
      ? await app.db.query<Record<string, unknown>>(
          'SELECT * FROM branding_assets WHERE tenant_id = ? AND kind = ? ORDER BY created_at DESC',
          [tenantId, validKind],
        )
      : await app.db.query<Record<string, unknown>>(
          'SELECT * FROM branding_assets WHERE tenant_id = ? ORDER BY created_at DESC',
          [tenantId],
        );

    sendJson(
      ctx.res,
      200,
      rows.map((r) => {
        const signed = app.storage.createSignedToken(
          String(r.storage_path),
          String(r.filename),
          String(r.mime_type),
          app.config.fileTokenTtlSeconds,
        );
        return {
          ...r,
          signed_url: signed.url,
          url: signed.url,
          signed_url_expires_at: signed.expiresAt,
        };
      }),
      { total: rows.length, tenant_id: tenantId, ...(validKind ? { kind: validKind } : {}) },
    );
  });

  // POST /api/v1/master/assets (upload para galeria de um revendedor via Painel Master + 4 MB + magic bytes)
  router.post('/api/v1/master/assets', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const tenantId = requireString(ctx.body, 'tenant_id', 'tenant_id');
    const tenantExists = await app.db.queryOne<{ id: string }>(
      'SELECT id FROM tenants WHERE id = ?',
      [tenantId],
    );
    if (!tenantExists) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const kind = (optionalString(ctx.body, 'kind') ?? 'BANNER').toUpperCase();
    if (!VALID_ASSET_KINDS.includes(kind as (typeof VALID_ASSET_KINDS)[number])) {
      throw new BadRequestError(`kind inválido. Use: ${VALID_ASSET_KINDS.join(', ')}.`);
    }

    let buffer: Buffer;
    let filename: string;
    let mimeType: string;

    if (ctx.files.length > 0 && ctx.files[0]!.buffer.length > 0) {
      buffer = ctx.files[0]!.buffer;
      filename = ctx.files[0]!.filename;
      mimeType = ctx.files[0]!.mimeType;
    } else {
      const b64 = optionalString(ctx.body, 'file_base64');
      if (!b64) {
        throw new BadRequestError('Envie o arquivo de imagem via multipart/form-data ou file_base64.');
      }
      const clean = b64.includes(',') ? b64.split(',')[1]! : b64;
      buffer = Buffer.from(clean, 'base64');
      filename = optionalString(ctx.body, 'filename') ?? `${kind.toLowerCase()}.png`;
      mimeType = optionalString(ctx.body, 'mime_type') ?? 'image/png';
    }

    const detectedMime = validateBrandingImageUpload(buffer, filename, mimeType);
    const stored = await app.storage.saveFileAsync('assets', tenantId, filename, buffer, detectedMime);
    const id = randomId();
    const now = nowIso();

    await app.db.execute(
      `INSERT INTO branding_assets (
        id, tenant_id, kind, filename, mime_type, size_bytes, sha256, storage_path, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        tenantId,
        kind,
        stored.safeFilename,
        detectedMime,
        stored.sizeBytes,
        stored.sha256,
        stored.storagePath,
        now,
      ],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenantId,
      action: 'MASTER_UPLOAD_TENANT_ASSET',
      entityType: 'branding_asset',
      entityId: id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Upload de imagem via Painel Master para personalização de TV'),
      ipAddress: ctx.ip,
      after: { id, kind, filename: stored.safeFilename, size_bytes: stored.sizeBytes },
    });

    const signed = app.storage.createSignedToken(
      stored.storagePath,
      stored.safeFilename,
      detectedMime,
      app.config.fileTokenTtlSeconds,
    );
    sendJson(ctx.res, 201, {
      id,
      tenant_id: tenantId,
      kind,
      filename: stored.safeFilename,
      mime_type: detectedMime,
      size_bytes: stored.sizeBytes,
      sha256: stored.sha256,
      signed_url: signed.url,
      url: signed.url,
      signed_url_expires_at: signed.expiresAt,
      created_at: now,
    });
  });

  // ===========================================================================
  // [v4.0 Blindagem #2] POST /api/v1/partner/white-label/preview-cost
  // Analisa mudanças efetivas de imagem/app sem debitar cotas ou créditos!
  // ===========================================================================
  router.post('/api/v1/partner/white-label/preview-cost', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const profileId = optionalString(ctx.body, 'profile_id');
    const current = profileId
      ? await findTenantResourceOr404<Record<string, unknown>>(
          app.db,
          'launcher_profiles',
          profileId,
          partner,
          ctx.ip,
          'Perfil White Label não encontrado.',
        )
      : await app.db.queryOne<Record<string, unknown>>(
          `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
           ORDER BY version DESC LIMIT 1`,
          [partner.tenantId, true],
        );

    const preview = await previewWhiteLabelPublishCost(app.db, partner.tenantId, current, ctx.body);
    sendJson(ctx.res, 200, preview);
  });

  // ===========================================================================
  // [v3.0/v4.0] GET / POST / PUT /api/v1/partner/white-label (perfil padrão TENANT_DEFAULT)
  // ===========================================================================
  router.get('/api/v1/partner/white-label', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const active = await app.db.queryOne<Record<string, unknown>>(
      `SELECT * FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
       ORDER BY version DESC LIMIT 1`,
      [partner.tenantId, true],
    );
    if (!active) {
      sendJson(ctx.res, 200, null);
      return;
    }
    sendJson(ctx.res, 200, await formatProfileRowWithSignedAssets(app, partner.tenantId, active));
  });

  const upsertWhiteLabelHandler = async (
    ctx: Parameters<Parameters<MiniRouter['put']>[1]>[0],
  ) => {
    const partner = await requirePartnerOwner(app, ctx);
    const current = await app.db.queryOne<Record<string, unknown>>(
      `SELECT * FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
       ORDER BY version DESC LIMIT 1`,
      [partner.tenantId, true],
    );

    const bannerAssetId =
      ctx.body.banner_image_asset_id !== undefined
        ? optionalString(ctx.body, 'banner_image_asset_id')
        : ((current?.banner_image_asset_id as string | null) ?? null);
    const logoAssetId =
      ctx.body.logo_asset_id !== undefined
        ? optionalString(ctx.body, 'logo_asset_id')
        : ((current?.logo_asset_id as string | null) ?? null);
    const bgAssetId =
      ctx.body.background_asset_id !== undefined
        ? optionalString(ctx.body, 'background_asset_id')
        : ((current?.background_asset_id as string | null) ?? null);

    const previousTheme = normalizeThemeObject(current?.theme_json);
    const previousLayout = normalizeLayoutObject(current?.layout_json);
    const hasIncomingTheme = ctx.body.theme !== undefined || ctx.body.theme_json !== undefined;
    const hasIncomingLayout = ctx.body.layout !== undefined || ctx.body.layout_json !== undefined;
    const incomingTheme = hasIncomingTheme
      ? normalizeThemeObject(
          parseJsonOrValue<Record<string, unknown>>(ctx.body.theme, ctx.body.theme_json, {}),
        )
      : undefined;
    const incomingLayout = hasIncomingLayout
      ? normalizeLayoutObject(
          parseJsonOrValue<Record<string, unknown>>(ctx.body.layout, ctx.body.layout_json, {}),
        )
      : undefined;

    const upsertMediaAssetIds = collectMediaCollectionAssetIds(ctx.body, incomingTheme);
    for (const candidate of new Set([
      ...(ctx.body.banner_image_asset_id !== undefined && bannerAssetId ? [bannerAssetId] : []),
      ...(ctx.body.logo_asset_id !== undefined && logoAssetId ? [logoAssetId] : []),
      ...(ctx.body.background_asset_id !== undefined && bgAssetId ? [bgAssetId] : []),
      ...upsertMediaAssetIds,
    ])) {
      await findTenantResourceOr404(
        app.db,
        'branding_assets',
        candidate,
        partner,
        ctx.ip,
        'Asset White Label não encontrado.',
      );
    }

    const finalTheme = mergeCommercialFieldsIntoTheme(
      incomingTheme ?? previousTheme,
      ctx.body,
      incomingTheme,
      incomingLayout,
      previousTheme,
      previousLayout,
    );

    const finalLayout = {
      ...(incomingLayout ?? previousLayout),
      auto_open_tv_on_start: finalTheme.auto_open_tv_on_start,
      auto_open_tv_delay_sec: finalTheme.auto_open_tv_delay_sec,
    };

    const finalCommonApps =
      ctx.body.common_apps !== undefined || ctx.body.common_apps_json !== undefined
        ? parseJsonOrValue<string[]>(ctx.body.common_apps, ctx.body.common_apps_json, [])
        : parseJsonSafe<string[]>(current?.common_apps_json, []);

    const now = nowIso();
    const newId = randomId();
    const profileName = optionalString(ctx.body, 'name') ?? String(current?.name ?? 'Perfil Padrão');
    const displayBrand =
      optionalString(ctx.body, 'display_brand') ?? String(current?.display_brand ?? 'NewLauncher');
    const primaryButtonLabel =
      optionalString(ctx.body, 'primary_button_label') ??
      String(current?.primary_button_label ?? 'Assistir TV');
    const realWhatsappInput = normalizeRealWhatsapp(optionalString(ctx.body, 'support_whatsapp'));
    const supportContact =
      ctx.body.support_whatsapp !== undefined
        ? realWhatsappInput
        : optionalString(ctx.body, 'support_contact') ??
          ((current?.support_contact as string | null) ?? null);

    const maxRow = await app.db.queryOne<{ max_ver: number | null }>(
      `SELECT MAX(version) AS max_ver FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT'`,
      [partner.tenantId],
    );
    const nextVersion = asNumber(maxRow?.max_ver, 0) + 1;

    const wlChanges = detectWhiteLabelChanges(current, ctx.body);

    const quotaConsumption = await app.db.transaction(async (tx) => {
      const consumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        imageChanged: wlChanges.image_changed,
        appChanged: wlChanges.app_changed,
        notes: `Publicação White Label TENANT_DEFAULT (v${nextVersion})`,
        metadata: {
          profile_id: newId,
          version: nextVersion,
          changed_image_fields: wlChanges.changed_image_fields,
          changed_app_fields: wlChanges.changed_app_fields,
        },
      });

      await tx.execute(
        `UPDATE launcher_profiles SET is_active = ?, updated_at = ?
         WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?`,
        [false, now, partner.tenantId, true],
      );

      await tx.execute(
        `INSERT INTO launcher_profiles (
          id, tenant_id, scope, target_id, name, version, parent_profile_id,
          display_brand, primary_button_label, tv_app_package, show_common_apps_section,
          common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
          banner_image_asset_id, logo_asset_id, background_asset_id, support_contact,
          is_active, created_at, updated_at
        ) VALUES (?, ?, 'TENANT_DEFAULT', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId,
          partner.tenantId,
          profileName,
          nextVersion,
          current ? String(current.id) : null,
          displayBrand,
          primaryButtonLabel,
          ctx.body.tv_app_package !== undefined
            ? optionalString(ctx.body, 'tv_app_package')
            : ((current?.tv_app_package as string | null) ?? null),
          optionalBoolean(ctx.body, 'show_common_apps_section') ??
            (current ? asBool(current.show_common_apps_section) : true),
          JSON.stringify(finalCommonApps),
          JSON.stringify(finalTheme),
          JSON.stringify(finalLayout),
          parseNullableEmptyPreservingString(
            ctx.body,
            'banner_title',
            (current?.banner_title as string | null) ?? null,
          ),
          parseNullableEmptyPreservingString(
            ctx.body,
            'banner_subtitle',
            (current?.banner_subtitle as string | null) ?? null,
          ),
          bannerAssetId,
          logoAssetId,
          bgAssetId,
          supportContact,
          true,
          now,
          now,
        ],
      );

      if (ctx.body.support_whatsapp !== undefined) {
        await tx.execute(
          'UPDATE reseller_profiles SET support_whatsapp = ?, updated_at = ? WHERE tenant_id = ?',
          [realWhatsappInput, now, partner.tenantId],
        );
      }

      return consumption;
    });

    const saved = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM launcher_profiles WHERE id = ?',
      [newId],
    );
    await enqueueSyncConfigForDevices(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      reason: 'WHITE_LABEL_UPDATED',
      extraPayload: { profile_id: newId, scope: 'TENANT_DEFAULT', version: nextVersion },
    });
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);
    const formatted = saved
      ? await formatProfileRowWithSignedAssets(app, partner.tenantId, saved)
      : { id: newId };
    sendJson(ctx.res, 200, {
      ...formatted,
      quota_consumption: quotaConsumption,
      quotas,
    });
  };

  router.post('/api/v1/partner/white-label', upsertWhiteLabelHandler);
  router.put('/api/v1/partner/white-label', upsertWhiteLabelHandler);
  router.patch('/api/v1/partner/white-label', upsertWhiteLabelHandler);
}
