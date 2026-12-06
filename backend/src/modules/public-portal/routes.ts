import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { sha256Hex, toEpochMsSafe } from '../../shared/crypto.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import {
  requireString,
  sendJson,
  type HttpRequestContext,
  type MiniRouter,
} from '../../shared/http.js';
import {
  FEATURED_PIX_BANKS,
  SUPPORTED_PIX_BANKS_COUNT,
} from '../../shared/pix-notification-parser.js';
import {
  isReservedTenantSlug,
  slugifyTenantInput,
  validateCustomTenantSlug,
} from '../../shared/slug.js';
import { requirePartner, requirePartnerOwner } from '../auth/guard.js';
import {
  generatePixBrCode,
  isRealPixKey,
  pickRealWhatsapp,
} from '../../shared/pix-brcode.js';
import { getPlatformMonetizationSettings } from '../commercial/monetization.js';
import {
  buildWhatsAppUrl,
  parseTenantPixConfig,
  resolveCarouselSlidesForDevice,
  resolveFrontShortcutsForDevice,
  sanitizeStoredCarouselSlides,
  sanitizeStoredHeroBanners,
  signCarouselSlidesAssets,
  signHeroBannersAssets,
} from '../commercial/service.js';
import {
  LATEST_FIREVPN_VERSION,
  LATEST_FIREVPN_VERSION_CODE,
} from '../diagnostics/analyzer.js';

export function buildPublicPortalUrl(publicBaseUrl: string, slug: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/${encodeURIComponent(slug)}`;
}

export function registerPublicPortalRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // GET /api/v1/public/slug-availability/:slug (verificação rápida de disponibilidade)
  // ===========================================================================
  router.get('/api/v1/public/slug-availability/:slug', async (ctx) => {
    app.rateLimiter.check(`slug-check:${ctx.ip}`, 120, 60_000);
    const raw = String(ctx.params.slug ?? '');
    const normalized = slugifyTenantInput(raw);

    if (normalized.length < 3 || normalized.length > 48) {
      sendJson(ctx.res, 200, {
        slug: raw,
        normalized,
        available: false,
        reason: 'INVALID_LENGTH',
        message: 'Use entre 3 e 48 caracteres (letras minúsculas, números e hífen).',
      });
      return;
    }

    if (/^\d+$/.test(normalized)) {
      sendJson(ctx.res, 200, {
        slug: raw,
        normalized,
        available: false,
        reason: 'NUMERIC_SLUG_RESERVED',
        message: `O endereço '/${normalized}' usa apenas números e é reservado para links rápidos dos clientes.`,
      });
      return;
    }

    if (isReservedTenantSlug(normalized)) {
      sendJson(ctx.res, 200, {
        slug: raw,
        normalized,
        available: false,
        reason: 'RESERVED_SLUG',
        message: `O endereço '/${normalized}' é reservado pela plataforma.`,
      });
      return;
    }

    const exists = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
      app.db.queryOne<{ id: string }>(
        'SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) LIMIT 1',
        [normalized],
      ),
    );

    sendJson(ctx.res, 200, {
      slug: raw,
      normalized,
      available: !exists,
      reason: exists ? 'ALREADY_IN_USE' : null,
      message: exists
        ? `O endereço '/${normalized}' já está em uso por outra revenda.`
        : `Endereço '/${normalized}' disponível.`,
    });
  });

  // ===========================================================================
  // GET /api/v1/public/resellers/:slug — Página Pública White-Label `nossacidade.site/:slug`
  // Expõe APENAS dados públicos seguros da marca do revendedor (ZERO segredos, ZERO clientes).
  // ===========================================================================
  router.get('/api/v1/public/resellers/:slug', async (ctx) => {
    app.rateLimiter.check(`public-portal:${ctx.ip}`, 180, 60_000);
    const rawSlug = String(ctx.params.slug ?? '').trim().toLowerCase();

    if (
      !rawSlug ||
      rawSlug.length < 2 ||
      rawSlug.length > 64 ||
      /^\d+$/.test(rawSlug) ||
      isReservedTenantSlug(rawSlug)
    ) {
      throw new NotFoundError('Página do revendedor não encontrada.', 'RESELLER_SLUG_NOT_FOUND');
    }

    const portal = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const tenant = await app.db.queryOne<{
        id: string;
        slug: string;
        name: string;
        status: string;
        pix_config_json: string | null;
      }>(
        `SELECT id, slug, name, status, pix_config_json
         FROM tenants
         WHERE LOWER(slug) = LOWER(?) AND status = 'ACTIVE'
         LIMIT 1`,
        [rawSlug],
      );

      if (!tenant) {
        return null;
      }

      const resellerProfile = await app.db.queryOne<{
        brand_name: string | null;
        support_whatsapp: string | null;
      }>(
        'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ? LIMIT 1',
        [tenant.id],
      );

      const launcherProfile = await app.db.queryOne<Record<string, unknown>>(
        `SELECT * FROM launcher_profiles
         WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
         ORDER BY version DESC LIMIT 1`,
        [tenant.id, true],
      );

      const signAsset = async (assetId: unknown): Promise<string | null> => {
        if (typeof assetId !== 'string' || !assetId) return null;
        const asset = await app.db.queryOne<{
          storage_path: string;
          filename: string;
          mime_type: string;
        }>(
          'SELECT storage_path, filename, mime_type FROM branding_assets WHERE id = ? AND tenant_id = ?',
          [assetId, tenant.id],
        );
        if (!asset) return null;
        return app.storage.createSignedToken(
          asset.storage_path,
          asset.filename,
          asset.mime_type,
          3600,
        ).url;
      };

      const logoUrl = await signAsset(launcherProfile?.logo_asset_id);
      const bannerImageUrl = await signAsset(launcherProfile?.banner_image_asset_id);
      const backgroundUrl = await signAsset(launcherProfile?.background_asset_id);

      const themeRaw = parseJsonSafe<Record<string, unknown>>(launcherProfile?.theme_json, {});
      const primaryColor = String(themeRaw.primaryColor ?? themeRaw.primary ?? '#0C5CAB');
      const accentColor = String(themeRaw.accentColor ?? themeRaw.accent ?? '#10b981');
      const backgroundColor = String(themeRaw.backgroundColor ?? themeRaw.background ?? '#09090b');

      const displayBrand =
        (typeof launcherProfile?.display_brand === 'string' && launcherProfile.display_brand.trim()) ||
        (resellerProfile?.brand_name?.trim()) ||
        tenant.name;

      const supportWhatsapp = pickRealWhatsapp(
        themeRaw.support_whatsapp,
        launcherProfile?.support_contact,
        resellerProfile?.support_whatsapp,
      );

      const pixCfg = parseTenantPixConfig(tenant.pix_config_json, {
        brandName: displayBrand,
        whatsapp: supportWhatsapp,
      });

      const showHeroText =
        themeRaw.show_hero_text !== undefined ? asBool(themeRaw.show_hero_text) : true;
      const signedConfiguredSlides = Array.isArray(themeRaw.carousel_slides)
        ? await signCarouselSlidesAssets(
            sanitizeStoredCarouselSlides(themeRaw.carousel_slides),
            signAsset,
          )
        : undefined;
      const signedHeroBanners = Array.isArray(themeRaw.hero_banners)
        ? await signHeroBannersAssets(sanitizeStoredHeroBanners(themeRaw.hero_banners), signAsset)
        : [];

      const { slides, pixBrCode } = resolveCarouselSlidesForDevice({
        configuredSlides: signedConfiguredSlides,
        brandName: displayBrand,
        bannerTitle:
          launcherProfile?.banner_title === null || launcherProfile?.banner_title === undefined
            ? null
            : String(launcherProfile.banner_title).trim(),
        bannerSubtitle:
          launcherProfile?.banner_subtitle === null || launcherProfile?.banner_subtitle === undefined
            ? null
            : String(launcherProfile.banner_subtitle).trim(),
        bannerImageUrl,
        showHeroText,
        respectExplicitEmpty: asBool(themeRaw.carousel_slides_explicit_empty),
        supportWhatsapp,
        pixConfig: pixCfg,
        customerAmountBrl: pixCfg.default_amount_brl,
        txid: `PORTAL${tenant.slug.replace(/[^a-z0-9]/gi, '').slice(0, 12).toUpperCase()}`,
      });

      const effectiveSupportWhatsapp = pickRealWhatsapp(supportWhatsapp, pixCfg.support_whatsapp);
      const effectiveSampleBrcode = pixCfg.enabled && pixBrCode ? pixBrCode : null;
      const frontShortcuts = resolveFrontShortcutsForDevice(themeRaw.front_shortcuts);
      const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
      const downloadApkUrl =
        app.config.launcherApkDownloadUrl ??
        `${basePublicUrl}/downloads/newlauncher-tv-v5.1.0-release.apk`;

      const resolvedBannerTitle =
        launcherProfile?.banner_title === null || launcherProfile?.banner_title === undefined
          ? `Bem-vindo à ${displayBrand}`
          : String(launcherProfile.banner_title).trim();
      const resolvedBannerSubtitle =
        launcherProfile?.banner_subtitle === null || launcherProfile?.banner_subtitle === undefined
          ? 'TV Box Cinema 4K com VPN Própria e atendimento rápido.'
          : String(launcherProfile.banner_subtitle).trim();

      return {
        slug: tenant.slug,
        public_url: buildPublicPortalUrl(basePublicUrl, tenant.slug),
        brand_name: resellerProfile?.brand_name || displayBrand,
        display_brand: displayBrand,
        primary_button_label:
          (typeof launcherProfile?.primary_button_label === 'string' &&
            launcherProfile.primary_button_label.trim()) ||
          'Assistir TV',
        banner_title: resolvedBannerTitle,
        banner_subtitle: resolvedBannerSubtitle,
        show_hero_text: showHeroText,
        hero_banners: signedHeroBanners,
        support_whatsapp: effectiveSupportWhatsapp,
        whatsapp_url: buildWhatsAppUrl(effectiveSupportWhatsapp),
        sample_brcode: effectiveSampleBrcode,
        download_apk_url: downloadApkUrl,
        logo_url: logoUrl,
        banner_image_url: bannerImageUrl,
        background_url: backgroundUrl,
        show_pix_on_tv:
          themeRaw.show_pix_on_tv !== undefined ? asBool(themeRaw.show_pix_on_tv) : true,
        show_due_date_on_tv:
          themeRaw.show_due_date_on_tv !== undefined ? asBool(themeRaw.show_due_date_on_tv) : true,
        theme: {
          primaryColor,
          accentColor,
          backgroundColor,
          primary: primaryColor,
          accent: accentColor,
          background: backgroundColor,
          show_hero_text: showHeroText,
          hero_banners: signedHeroBanners,
        },
        carousel_slides: slides,
        front_shortcuts: frontShortcuts,
        // Apenas dados públicos seguros de pagamento PIX (NUNCA expõe webhook_token!)
        pix: {
          enabled: Boolean(effectiveSampleBrcode),
          merchant_name: pixCfg.merchant_name,
          default_amount_brl: pixCfg.default_amount_brl,
          brcode_payload: effectiveSampleBrcode,
          sample_brcode: effectiveSampleBrcode,
        },
      };
    });

    if (!portal) {
      throw new NotFoundError('Página do revendedor não encontrada.', 'RESELLER_SLUG_NOT_FOUND');
    }

    sendJson(ctx.res, 200, portal);
  });

  // ===========================================================================
  // GET /api/v1/public/install/:code — Link Rápido do Cliente `nossacidade.site/CODIGO`
  // Aceita código numérico de 6 dígitos (customers.quick_install_code) OU short_code XXXX-XXXX
  // de enrollment_tokens PENDING não expirado. Expõe APENAS dados públicos seguros (ZERO PII!).
  // ===========================================================================
  router.get('/api/v1/public/install/:code', async (ctx) => {
    app.rateLimiter.check(`public-install:${ctx.ip}`, 180, 60_000);
    const rawCode = String(ctx.params.code ?? '');
    const normalized = rawCode.trim().replace(/[\s-]+/g, '').toUpperCase();

    if (!normalized || normalized.length < 6 || normalized.length > 16 || !/^[A-Z0-9]+$/.test(normalized)) {
      throw new NotFoundError('Link de instalação não encontrado.', 'INSTALL_CODE_NOT_FOUND');
    }

    const installInfo = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      let matchedCode: string | null = null;
      let customerName: string | null = null;
      let tenantId: string | null = null;
      let tenantSlug: string | null = null;
      let tenantName: string | null = null;
      let tenantPixConfigJson: string | null = null;
      let explicitProfileId: string | null = null;
      let explicitTvAppId: string | null = null;

      // 1. Busca primária por customers.quick_install_code (6 dígitos)
      const customerMatch = await app.db.queryOne<{
        customer_name: string;
        quick_install_code: string;
        tenant_id: string;
        tenant_slug: string;
        tenant_name: string;
        pix_config_json: string | null;
      }>(
        `SELECT c.name AS customer_name, c.quick_install_code,
                t.id AS tenant_id, t.slug AS tenant_slug, t.name AS tenant_name, t.pix_config_json
         FROM customers c
         JOIN tenants t ON t.id = c.tenant_id
         WHERE c.quick_install_code = ? AND c.status = 'ACTIVE' AND t.status = 'ACTIVE'
         LIMIT 1`,
        [normalized],
      );

      if (customerMatch) {
        matchedCode = customerMatch.quick_install_code;
        customerName = customerMatch.customer_name;
        tenantId = customerMatch.tenant_id;
        tenantSlug = customerMatch.tenant_slug;
        tenantName = customerMatch.tenant_name;
        tenantPixConfigJson = customerMatch.pix_config_json;
      } else {
        // 2. Fallback por short_code de enrollment_tokens PENDING e não expirado
        const shortHash = sha256Hex(normalized);
        const tokenMatch = await app.db.queryOne<{
          expires_at: string | Date;
          profile_id: string | null;
          tv_app_id: string | null;
          customer_name: string;
          tenant_id: string;
          tenant_slug: string;
          tenant_name: string;
          pix_config_json: string | null;
        }>(
          `SELECT et.expires_at, et.profile_id, et.tv_app_id,
                  c.name AS customer_name,
                  t.id AS tenant_id, t.slug AS tenant_slug, t.name AS tenant_name, t.pix_config_json
           FROM enrollment_tokens et
           JOIN customers c ON c.id = et.customer_id
           JOIN tenants t ON t.id = et.tenant_id
           WHERE et.short_code_hash = ?
             AND et.status = 'PENDING'
             AND c.status = 'ACTIVE'
             AND t.status = 'ACTIVE'
           LIMIT 1`,
          [shortHash],
        );

        if (!tokenMatch || toEpochMsSafe(tokenMatch.expires_at, 0) <= Date.now()) {
          return null;
        }

        matchedCode =
          normalized.length === 8
            ? `${normalized.slice(0, 4)}-${normalized.slice(4)}`
            : normalized;
        customerName = tokenMatch.customer_name;
        tenantId = tokenMatch.tenant_id;
        tenantSlug = tokenMatch.tenant_slug;
        tenantName = tokenMatch.tenant_name;
        tenantPixConfigJson = tokenMatch.pix_config_json;
        explicitProfileId = tokenMatch.profile_id;
        explicitTvAppId = tokenMatch.tv_app_id;
      }

      if (!tenantId || !tenantSlug || !matchedCode) {
        return null;
      }

      const resellerProfile = await app.db.queryOne<{
        brand_name: string | null;
        support_whatsapp: string | null;
      }>(
        'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ? LIMIT 1',
        [tenantId],
      );

      let launcherProfile: Record<string, unknown> | null = null;
      if (explicitProfileId) {
        launcherProfile = await app.db.queryOne<Record<string, unknown>>(
          'SELECT * FROM launcher_profiles WHERE id = ? AND tenant_id = ? LIMIT 1',
          [explicitProfileId, tenantId],
        );
      }
      if (!launcherProfile) {
        launcherProfile = await app.db.queryOne<Record<string, unknown>>(
          `SELECT * FROM launcher_profiles
           WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
           ORDER BY version DESC LIMIT 1`,
          [tenantId, true],
        );
      }

      let logoUrl: string | null = null;
      const logoAssetId = launcherProfile?.logo_asset_id;
      if (typeof logoAssetId === 'string' && logoAssetId) {
        const asset = await app.db.queryOne<{
          storage_path: string;
          filename: string;
          mime_type: string;
        }>(
          'SELECT storage_path, filename, mime_type FROM branding_assets WHERE id = ? AND tenant_id = ?',
          [logoAssetId, tenantId],
        );
        if (asset) {
          logoUrl = app.storage.createSignedToken(
            asset.storage_path,
            asset.filename,
            asset.mime_type,
            3600,
          ).url;
        }
      }

      const themeRaw = parseJsonSafe<Record<string, unknown>>(launcherProfile?.theme_json, {});
      const primaryColor = String(themeRaw.primaryColor ?? themeRaw.primary ?? '#0C5CAB');
      const accentColor = String(themeRaw.accentColor ?? themeRaw.accent ?? '#10b981');
      const backgroundColor = String(themeRaw.backgroundColor ?? themeRaw.background ?? '#09090b');

      const displayBrand =
        (typeof launcherProfile?.display_brand === 'string' &&
          launcherProfile.display_brand.trim()) ||
        resellerProfile?.brand_name?.trim() ||
        tenantName ||
        'NewLauncher';

      const pixCfg = parseTenantPixConfig(tenantPixConfigJson, {
        brandName: displayBrand,
        whatsapp: resellerProfile?.support_whatsapp,
      });

      const supportWhatsapp = pickRealWhatsapp(
        themeRaw.support_whatsapp,
        pixCfg.support_whatsapp,
        launcherProfile?.support_contact,
        resellerProfile?.support_whatsapp,
      );

      let sampleBrcode: string | null = null;
      if (pixCfg.enabled && isRealPixKey(pixCfg.pix_key)) {
        try {
          sampleBrcode = generatePixBrCode({
            pixKey: pixCfg.pix_key,
            merchantName: pixCfg.merchant_name || displayBrand,
            merchantCity: pixCfg.merchant_city || 'SAO PAULO',
            amountBrl: pixCfg.default_amount_brl,
            txid: `INST${tenantSlug.replace(/[^a-z0-9]/gi, '').slice(0, 12).toUpperCase()}`,
          });
        } catch {
          sampleBrcode = null;
        }
      }

      // Resolve nome do App de TV e se já existe APK ativo publicado pelo revendedor
      let resolvedTvApp: { id: string; name: string } | null = null;
      if (explicitTvAppId) {
        resolvedTvApp = await app.db.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM applications
           WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL) AND status = 'ACTIVE'
           LIMIT 1`,
          [explicitTvAppId, tenantId],
        );
      }
      if (!resolvedTvApp && typeof launcherProfile?.tv_app_package === 'string' && launcherProfile.tv_app_package.trim()) {
        resolvedTvApp = await app.db.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM applications
           WHERE tenant_id = ? AND LOWER(package_name) = LOWER(?) AND status = 'ACTIVE'
           ORDER BY updated_at DESC LIMIT 1`,
          [tenantId, launcherProfile.tv_app_package.trim()],
        );
      }
      if (!resolvedTvApp) {
        resolvedTvApp = await app.db.queryOne<{ id: string; name: string }>(
          `SELECT a.id, a.name
           FROM applications a
           JOIN application_versions av ON av.application_id = a.id AND av.status = 'ACTIVE'
           WHERE a.tenant_id = ? AND a.category = 'COMMERCIAL_TV' AND a.status = 'ACTIVE'
           ORDER BY a.updated_at DESC, av.version_code DESC
           LIMIT 1`,
          [tenantId],
        );
      }
      if (!resolvedTvApp) {
        resolvedTvApp = await app.db.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM applications
           WHERE tenant_id = ? AND category = 'COMMERCIAL_TV' AND status = 'ACTIVE'
           ORDER BY updated_at DESC LIMIT 1`,
          [tenantId],
        );
      }

      let hasTvAppApk = false;
      if (resolvedTvApp) {
        const activeVer = await app.db.queryOne<{ id: string }>(
          `SELECT id FROM application_versions
           WHERE application_id = ? AND status = 'ACTIVE'
           ORDER BY version_code DESC LIMIT 1`,
          [resolvedTvApp.id],
        );
        hasTvAppApk = Boolean(activeVer);
      }

      const customerFirstName =
        String(customerName ?? '')
          .trim()
          .split(/\s+/)[0] || 'Cliente';

      const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
      const downloadApkUrl =
        app.config.launcherApkDownloadUrl ??
        `${basePublicUrl}/downloads/newlauncher-tv-v5.1.0-release.apk`;
      const versionMatch = downloadApkUrl.match(/v(\d+\.\d+(?:\.\d+)?)/i);
      const apkVersionName = versionMatch?.[1] ?? '5.1.0';

      return {
        code: matchedCode,
        public_url: buildPublicPortalUrl(basePublicUrl, matchedCode),
        direct_apk_url: `${basePublicUrl}/b/${encodeURIComponent(matchedCode)}`,
        short_apk_url: `${basePublicUrl}/tv`,
        customer_first_name: customerFirstName,
        reseller_slug: tenantSlug,
        display_brand: displayBrand,
        logo_url: logoUrl,
        support_whatsapp: supportWhatsapp,
        whatsapp_url: buildWhatsAppUrl(supportWhatsapp),
        sample_brcode: sampleBrcode,
        download_apk_url: downloadApkUrl,
        apk_version_name: apkVersionName,
        tv_app_name: resolvedTvApp?.name ?? null,
        has_tv_app_apk: hasTvAppApk,
        theme: {
          primaryColor,
          accentColor,
          backgroundColor,
        },
      };
    });

    if (!installInfo) {
      throw new NotFoundError('Link de instalação não encontrado.', 'INSTALL_CODE_NOT_FOUND');
    }

    sendJson(ctx.res, 200, installInfo);
  });

  // ===========================================================================
  // GET /api/v1/public/dl & GET /api/v1/public/dl/:code
  // Link ultra-curto (`nossacidade.site/tv` e `nossacidade.site/b/CODIGO`):
  // registra o IP + horário do download para o cliente e redireciona (302) ao APK no R2.
  // ===========================================================================
  const resolveCanonicalApkTarget = (): string => {
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    return (
      app.config.launcherApkDownloadUrl ??
      `${basePublicUrl}/downloads/newlauncher-tv-v5.1.0-release.apk`
    );
  };

  router.get('/api/v1/public/dl', async (ctx) => {
    app.rateLimiter.check(`public-dl:${ctx.ip}`, 240, 60_000);
    const target = resolveCanonicalApkTarget();
    ctx.res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
    });
    ctx.res.end();
  });

  router.get('/api/v1/public/dl/:code', async (ctx) => {
    app.rateLimiter.check(`public-dl-code:${ctx.ip}`, 180, 60_000);
    const rawCode = String(ctx.params.code ?? '');
    const normalized = rawCode.trim().replace(/[\s-]+/g, '').toUpperCase();

    if (!normalized || normalized.length < 6 || normalized.length > 16 || !/^[A-Z0-9]+$/.test(normalized)) {
      throw new NotFoundError('Link de download não encontrado.', 'INSTALL_CODE_NOT_FOUND');
    }

    const foundCustomerId = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const cust = await app.db.queryOne<{ id: string }>(
        `SELECT c.id
         FROM customers c
         JOIN tenants t ON t.id = c.tenant_id
         WHERE c.quick_install_code = ? AND c.status = 'ACTIVE' AND t.status = 'ACTIVE'
         LIMIT 1`,
        [normalized],
      );
      if (cust) {
        await app.db.execute(
          'UPDATE customers SET last_download_ip = ?, last_download_at = ? WHERE id = ?',
          [ctx.ip, nowIso(), cust.id],
        );
        return cust.id;
      }

      const shortHash = sha256Hex(normalized);
      const tok = await app.db.queryOne<{ customer_id: string; expires_at: string | Date }>(
        `SELECT et.customer_id, et.expires_at
         FROM enrollment_tokens et
         JOIN customers c ON c.id = et.customer_id
         JOIN tenants t ON t.id = et.tenant_id
         WHERE et.short_code_hash = ? AND et.status = 'PENDING' AND c.status = 'ACTIVE' AND t.status = 'ACTIVE'
         LIMIT 1`,
        [shortHash],
      );
      if (tok && toEpochMsSafe(tok.expires_at, 0) > Date.now()) {
        await app.db.execute(
          'UPDATE customers SET last_download_ip = ?, last_download_at = ? WHERE id = ?',
          [ctx.ip, nowIso(), tok.customer_id],
        );
        return tok.customer_id;
      }
      return null;
    });

    if (!foundCustomerId) {
      throw new NotFoundError('Link de download não encontrado.', 'INSTALL_CODE_NOT_FOUND');
    }

    const target = resolveCanonicalApkTarget();
    ctx.res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
    });
    ctx.res.end();
  });

  // ===========================================================================
  // [v4.4] DOWNLOAD & METADADOS DO APP PRÓPRIO "NewLauncher PIX" (`nossacidade.site/pix`)
  // ===========================================================================
  const pixAppDownloadRedirectHandler = async (ctx: HttpRequestContext) => {
    app.rateLimiter.check(`public-pix-app-dl:${ctx.ip}`, 240, 60_000);
    const target = app.config.pixAppApkDownloadUrl;
    ctx.res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
    });
    ctx.res.end();
  };

  router.get('/api/v1/public/pix-app/download', pixAppDownloadRedirectHandler);
  router.add('HEAD', '/api/v1/public/pix-app/download', pixAppDownloadRedirectHandler);
  router.get('/pix', pixAppDownloadRedirectHandler);
  router.add('HEAD', '/pix', pixAppDownloadRedirectHandler);

  router.get('/api/v1/public/pix-app/meta', async (ctx) => {
    app.rateLimiter.check(`public-pix-app-meta:${ctx.ip}`, 240, 60_000);
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    sendJson(ctx.res, 200, {
      app_name: 'NewLauncher PIX',
      version: '1.0.1',
      package_name: 'com.newlauncher.pix',
      download_url: app.config.pixAppApkDownloadUrl,
      short_url: `${basePublicUrl}/pix`,
      banks_count: SUPPORTED_PIX_BANKS_COUNT,
      featured_banks: [...FEATURED_PIX_BANKS],
    });
  });

  // ===========================================================================
  // [Fire VPN v1.0.0] DOWNLOAD & METADADOS PÚBLICOS DO "NewLauncher Fire VPN"
  // ===========================================================================
  const fireVpnDownloadRedirectHandler = async (ctx: HttpRequestContext) => {
    app.rateLimiter.check(`public-firevpn-dl:${ctx.ip}`, 240, 60_000);
    const target = app.config.fireVpnApkDownloadUrl;
    ctx.res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
    });
    ctx.res.end();
  };

  router.get('/api/v1/public/firevpn/download', fireVpnDownloadRedirectHandler);
  router.add('HEAD', '/api/v1/public/firevpn/download', fireVpnDownloadRedirectHandler);

  router.get('/api/v1/public/firevpn-info', async (ctx) => {
    app.rateLimiter.check(`public-firevpn-info:${ctx.ip}`, 240, 60_000);
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');

    const settings = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
      getPlatformMonetizationSettings(app.db),
    );

    let downloaderShortCode: string | null = null;
    let downloaderShortCodeSource: 'DATABASE' | 'ENV' | 'NONE' = 'NONE';
    if (settings.firevpn_downloader_code && settings.firevpn_downloader_code.trim()) {
      downloaderShortCode = settings.firevpn_downloader_code.trim();
      downloaderShortCodeSource = 'DATABASE';
    } else if (app.config.fireVpnDownloaderCode && app.config.fireVpnDownloaderCode.trim()) {
      downloaderShortCode = app.config.fireVpnDownloaderCode.trim();
      downloaderShortCodeSource = 'ENV';
    }

    sendJson(ctx.res, 200, {
      app_name: 'NewLauncher Fire VPN',
      version: LATEST_FIREVPN_VERSION,
      version_code: LATEST_FIREVPN_VERSION_CODE,
      package_name: 'com.newlauncher.firevpn',
      apk_download_url: `${basePublicUrl}/firevpn-apk`,
      direct_r2_url: app.config.fireVpnApkDownloadUrl,
      page_url: `${basePublicUrl}/firevpn`,
      downloader_short_code: downloaderShortCode,
      downloader_short_code_source: downloaderShortCodeSource,
      requires_activation_code: true,
      protected_apps_count: app.policy.never_route_through_vpn_packages.length,
      never_route_prefixes_count: app.policy.never_route_prefixes.length,
      default_operation_mode: 'AUTO_ON_BLOCK',
      compatible_models: [
        'Fire TV Stick Lite (Fire OS 7)',
        'Fire TV Stick 3ª Geração (Fire OS 7)',
        'Fire TV Stick 4K 1ª e 2ª Geração (Fire OS 6 / 8)',
        'Fire TV Stick 4K Max 1ª e 2ª Geração (Fire OS 7 / 8)',
        'Fire TV Cube 2ª e 3ª Geração (Fire OS 7)',
      ],
      incompatible_models: [
        'Fire TV Stick 1ª e 2ª Geração / 2016 (Fire OS 5)',
        'Fire TV Stick 4K Select (Vega OS)',
      ],
    });
  });

  // ===========================================================================
  // GET /api/v1/partner/slug & PATCH /api/v1/partner/slug (gerir slug próprio)
  // ===========================================================================
  router.get('/api/v1/partner/slug', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const tenant = await app.db.queryOne<{ slug: string; name: string }>(
      'SELECT slug, name FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    sendJson(ctx.res, 200, {
      slug: tenant.slug,
      public_url: buildPublicPortalUrl(basePublicUrl, tenant.slug),
      webhook_url: `${basePublicUrl}/api/v1/webhooks/pix/${tenant.slug}`,
    });
  });

  router.patch('/api/v1/partner/slug', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const rawSlug = requireString(ctx.body, 'slug', 'slug');
    const nextSlug = validateCustomTenantSlug(rawSlug);

    const current = await app.db.queryOne<{ id: string; slug: string }>(
      'SELECT id, slug FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    if (!current) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    if (current.slug.toLowerCase() === nextSlug.toLowerCase()) {
      sendJson(ctx.res, 200, {
        slug: current.slug,
        previous_slug: current.slug,
        changed: false,
        public_url: buildPublicPortalUrl(basePublicUrl, current.slug),
        webhook_url: `${basePublicUrl}/api/v1/webhooks/pix/${current.slug}`,
      });
      return;
    }

    // Verifica unicidade global entre todos os tenants
    const conflict = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
      app.db.queryOne<{ id: string }>(
        'SELECT id FROM tenants WHERE LOWER(slug) = LOWER(?) AND id != ? LIMIT 1',
        [nextSlug, partner.tenantId],
      ),
    );
    if (conflict) {
      throw new ConflictError(
        `O endereço '/${nextSlug}' já está em uso por outra revenda. Escolha outro nome.`,
        'SLUG_ALREADY_IN_USE',
      );
    }

    const now = nowIso();
    await app.db.transaction(async (tx) => {
      await tx.execute('UPDATE tenants SET slug = ?, updated_at = ? WHERE id = ?', [
        nextSlug,
        now,
        partner.tenantId,
      ]);

      await recordAuditLog(tx, {
        actorUserId: partner.id,
        actorRole: partner.role,
        targetTenantId: partner.tenantId,
        action: 'UPDATE_RESELLER_SLUG',
        entityType: 'tenant',
        entityId: partner.tenantId,
        justification: `Alteração do slug público de '${current.slug}' para '${nextSlug}'`,
        ipAddress: ctx.ip,
        before: { slug: current.slug },
        after: { slug: nextSlug },
      });
    });

    sendJson(ctx.res, 200, {
      slug: nextSlug,
      previous_slug: current.slug,
      changed: true,
      public_url: buildPublicPortalUrl(basePublicUrl, nextSlug),
      webhook_url: `${basePublicUrl}/api/v1/webhooks/pix/${nextSlug}`,
    });
  });
}
