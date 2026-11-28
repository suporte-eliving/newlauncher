import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import { requireString, sendJson, type MiniRouter } from '../../shared/http.js';
import {
  isReservedTenantSlug,
  slugifyTenantInput,
  validateCustomTenantSlug,
} from '../../shared/slug.js';
import { requirePartner, requirePartnerOwner } from '../auth/guard.js';
import {
  buildWhatsAppUrl,
  parseTenantPixConfig,
  resolveCarouselSlidesForDevice,
  resolveFrontShortcutsForDevice,
} from '../commercial/service.js';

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

    if (!rawSlug || rawSlug.length < 2 || rawSlug.length > 64 || isReservedTenantSlug(rawSlug)) {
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

      const supportWhatsapp =
        (typeof themeRaw.support_whatsapp === 'string' && themeRaw.support_whatsapp.trim()) ||
        (typeof launcherProfile?.support_contact === 'string' &&
          launcherProfile.support_contact.trim()) ||
        resellerProfile?.support_whatsapp ||
        null;

      const pixCfg = parseTenantPixConfig(tenant.pix_config_json, {
        brandName: displayBrand,
        whatsapp: supportWhatsapp,
      });

      const { slides, pixBrCode } = resolveCarouselSlidesForDevice({
        configuredSlides: themeRaw.carousel_slides,
        brandName: displayBrand,
        bannerTitle: (launcherProfile?.banner_title as string | null) ?? null,
        bannerSubtitle: (launcherProfile?.banner_subtitle as string | null) ?? null,
        bannerImageUrl,
        supportWhatsapp,
        pixConfig: pixCfg,
        customerAmountBrl: pixCfg.default_amount_brl,
        txid: `PORTAL${tenant.slug.replace(/[^a-z0-9]/gi, '').slice(0, 12).toUpperCase()}`,
      });

      const frontShortcuts = resolveFrontShortcutsForDevice(themeRaw.front_shortcuts);
      const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
      const downloadApkUrl =
        app.config.launcherApkDownloadUrl ??
        `${basePublicUrl}/downloads/newlauncher-tv-v3.0.1-release.apk`;

      return {
        slug: tenant.slug,
        public_url: buildPublicPortalUrl(basePublicUrl, tenant.slug),
        brand_name: resellerProfile?.brand_name || displayBrand,
        display_brand: displayBrand,
        primary_button_label:
          (typeof launcherProfile?.primary_button_label === 'string' &&
            launcherProfile.primary_button_label.trim()) ||
          'Assistir TV',
        banner_title:
          (typeof launcherProfile?.banner_title === 'string' && launcherProfile.banner_title.trim()) ||
          `Bem-vindo à ${displayBrand}`,
        banner_subtitle:
          (typeof launcherProfile?.banner_subtitle === 'string' &&
            launcherProfile.banner_subtitle.trim()) ||
          'TV Box Cinema 4K com Smart VPN seletiva e atendimento rápido.',
        support_whatsapp: supportWhatsapp,
        whatsapp_url: buildWhatsAppUrl(supportWhatsapp),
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
        },
        carousel_slides: slides,
        front_shortcuts: frontShortcuts,
        // Apenas dados públicos seguros de pagamento PIX (NUNCA expõe webhook_token!)
        pix: {
          enabled: Boolean(pixCfg.enabled && pixBrCode),
          merchant_name: pixCfg.merchant_name,
          default_amount_brl: pixCfg.default_amount_brl,
          brcode_payload: pixCfg.enabled ? pixBrCode : null,
        },
      };
    });

    if (!portal) {
      throw new NotFoundError('Página do revendedor não encontrada.', 'RESELLER_SLUG_NOT_FOUND');
    }

    sendJson(ctx.res, 200, portal);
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
