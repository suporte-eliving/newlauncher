import { runWithRlsContext } from '../../db/adapter.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { encryptSensitive } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { requireMaster, requirePartnerOwner } from '../auth/guard.js';
import { assertSafeCrmWebhookUrl, verifySyncSignature } from './protocol.js';
import {
  applyIncomingCrmSyncEvent,
  buildIncomingCrmWebhookUrl,
  parseTenantCrmSyncConfig,
  pushAllCustomersToCrm,
  saveTenantCrmSyncConfig,
  stripSecretForStorage,
  testCrmSyncConnection,
  toPublicCrmSyncConfig,
  type StoredTenantCrmSyncConfig,
} from './service.js';

const MIN_SHARED_SECRET_LENGTH = 16;

async function loadTenantForCrmSync(app: AppContext, tenantId: string) {
  return app.db.queryOne<{
    id: string;
    slug: string;
    name: string;
    crm_sync_config_json: string | null;
  }>('SELECT id, slug, name, crm_sync_config_json FROM tenants WHERE id = ?', [tenantId]);
}

function buildUpdatedCrmSyncConfig(params: {
  app: AppContext;
  current: ReturnType<typeof parseTenantCrmSyncConfig>;
  body: Record<string, unknown>;
  isMaster: boolean;
}): { nextStored: StoredTenantCrmSyncConfig; secretChanged: boolean } {
  const { app, current, body, isMaster } = params;

  let allowedByMaster = current.allowed_by_master;
  if (isMaster) {
    const incomingAllowed =
      optionalBoolean(body, 'allowed_by_master') ??
      optionalBoolean(body, 'crm_sync_allowed_by_master');
    if (incomingAllowed !== null) {
      allowedByMaster = incomingAllowed;
    }
  }

  const nextEnabled =
    optionalBoolean(body, 'enabled') !== null ? optionalBoolean(body, 'enabled')! : current.enabled;
  const nextSyncOutbound =
    optionalBoolean(body, 'sync_outbound') !== null
      ? optionalBoolean(body, 'sync_outbound')!
      : current.sync_outbound;
  const nextSyncInbound =
    optionalBoolean(body, 'sync_inbound') !== null
      ? optionalBoolean(body, 'sync_inbound')!
      : current.sync_inbound;
  const nextAutoUnlock =
    optionalBoolean(body, 'auto_unlock_on_crm_paid') !== null
      ? optionalBoolean(body, 'auto_unlock_on_crm_paid')!
      : current.auto_unlock_on_crm_paid;
  const nextAutoLock =
    optionalBoolean(body, 'auto_lock_on_crm_cancel') !== null
      ? optionalBoolean(body, 'auto_lock_on_crm_cancel')!
      : current.auto_lock_on_crm_cancel;

  let nextWebhookUrl = current.crm_webhook_url;
  if (body.crm_webhook_url !== undefined) {
    const rawUrl = typeof body.crm_webhook_url === 'string' ? body.crm_webhook_url.trim() : '';
    nextWebhookUrl = rawUrl ? assertSafeCrmWebhookUrl(rawUrl, app.config.nodeEnv) : '';
  }

  let nextSecretEnc = current.shared_secret_enc;
  let secretChanged = false;
  if (body.shared_secret === null || optionalBoolean(body, 'clear_shared_secret') === true) {
    nextSecretEnc = null;
    secretChanged = true;
  } else if (typeof body.shared_secret === 'string' && body.shared_secret.trim() !== '') {
    const plainSecret = body.shared_secret.trim();
    if (plainSecret.length < MIN_SHARED_SECRET_LENGTH) {
      throw new BadRequestError(
        `O segredo compartilhado deve ter pelo menos ${MIN_SHARED_SECRET_LENGTH} caracteres.`,
        'INVALID_SHARED_SECRET',
      );
    }
    nextSecretEnc = encryptSensitive(plainSecret, app.config.passwordPepper);
    secretChanged = true;
  }

  if (nextEnabled) {
    if (!nextSecretEnc) {
      throw new BadRequestError(
        'Informe ou gere um segredo compartilhado antes de ativar a integração CRM.',
        'CRM_SYNC_SECRET_REQUIRED',
      );
    }
    if (nextSyncOutbound && !nextWebhookUrl) {
      throw new BadRequestError(
        'Informe a URL do webhook do CRM para ativar o envio automático.',
        'CRM_SYNC_URL_REQUIRED',
      );
    }
  }

  const nextStored: StoredTenantCrmSyncConfig = {
    ...stripSecretForStorage(current),
    allowed_by_master: allowedByMaster,
    crm_sync_allowed_by_master: allowedByMaster,
    enabled: allowedByMaster ? nextEnabled : false,
    crm_webhook_url: nextWebhookUrl,
    shared_secret_enc: nextSecretEnc,
    sync_outbound: nextSyncOutbound,
    sync_inbound: nextSyncInbound,
    auto_unlock_on_crm_paid: nextAutoUnlock,
    auto_lock_on_crm_cancel: nextAutoLock,
  };

  return { nextStored, secretChanged };
}

export function registerCrmSyncRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // ROTAS MASTER (super_admin + audit_logs) — Controle exclusivo por tenant!
  // Outros revendedores NÃO têm acesso à integração CRM sem liberação aqui.
  // ===========================================================================
  router.get('/api/v1/master/resellers/:id/crm-sync', async (ctx) => {
    await requireMaster(app, ctx);
    const tenantId = ctx.params.id!;
    const tenant = await loadTenantForCrmSync(app, tenantId);
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const parsed = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
    const incomingUrl = buildIncomingCrmWebhookUrl(app.config.publicApiBaseUrl, tenant.slug);
    sendJson(ctx.res, 200, {
      tenant_id: tenant.id,
      tenant_slug: tenant.slug,
      tenant_name: tenant.name,
      ...toPublicCrmSyncConfig(parsed, incomingUrl),
    });
  });

  router.put('/api/v1/master/resellers/:id/crm-sync', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const tenantId = ctx.params.id!;
    const tenant = await loadTenantForCrmSync(app, tenantId);
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const current = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
    const { nextStored, secretChanged } = buildUpdatedCrmSyncConfig({
      app,
      current,
      body: ctx.body,
      isMaster: true,
    });

    await saveTenantCrmSyncConfig(app.db, tenant.id, nextStored);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenant.id,
      action: 'MASTER_UPDATE_CRM_SYNC_CONFIG',
      entityType: 'tenant_crm_sync',
      entityId: tenant.id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Atualização de permissão/configuração da integração CRM pelo Painel Master',
        ),
      ipAddress: ctx.ip,
      before: {
        allowed_by_master: current.allowed_by_master,
        enabled: current.enabled,
        crm_webhook_url: current.crm_webhook_url,
        sync_outbound: current.sync_outbound,
        sync_inbound: current.sync_inbound,
        auto_unlock_on_crm_paid: current.auto_unlock_on_crm_paid,
        auto_lock_on_crm_cancel: current.auto_lock_on_crm_cancel,
        has_shared_secret: current.has_shared_secret,
      },
      after: {
        allowed_by_master: nextStored.allowed_by_master,
        enabled: nextStored.enabled,
        crm_webhook_url: nextStored.crm_webhook_url,
        sync_outbound: nextStored.sync_outbound,
        sync_inbound: nextStored.sync_inbound,
        auto_unlock_on_crm_paid: nextStored.auto_unlock_on_crm_paid,
        auto_lock_on_crm_cancel: nextStored.auto_lock_on_crm_cancel,
        secret_rotated: secretChanged,
        has_shared_secret: Boolean(nextStored.shared_secret_enc),
      },
    });

    const refreshed = parseTenantCrmSyncConfig(nextStored, app.config.passwordPepper);
    const incomingUrl = buildIncomingCrmWebhookUrl(app.config.publicApiBaseUrl, tenant.slug);
    sendJson(ctx.res, 200, {
      tenant_id: tenant.id,
      tenant_slug: tenant.slug,
      tenant_name: tenant.name,
      ...toPublicCrmSyncConfig(refreshed, incomingUrl),
    });
  });

  router.post('/api/v1/master/resellers/:id/crm-sync/test', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const tenantId = ctx.params.id!;
    const tenant = await loadTenantForCrmSync(app, tenantId);
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const result = await testCrmSyncConnection(app, tenant.id);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenant.id,
      action: 'MASTER_TEST_CRM_SYNC',
      entityType: 'tenant_crm_sync',
      entityId: tenant.id,
      justification: 'Teste de conectividade HMAC com o CRM pelo Painel Master',
      ipAddress: ctx.ip,
      after: {
        reachable: result.reachable,
        http_status: result.http_status,
        latency_ms: result.latency_ms,
      },
    });

    sendJson(ctx.res, 200, result);
  });

  router.post('/api/v1/master/resellers/:id/crm-sync/sync-now', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const tenantId = ctx.params.id!;
    const tenant = await loadTenantForCrmSync(app, tenantId);
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const result = await pushAllCustomersToCrm(app, tenant.id);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: tenant.id,
      action: 'MASTER_TRIGGER_CRM_SYNC_NOW',
      entityType: 'tenant_crm_sync',
      entityId: tenant.id,
      justification: 'Sincronização manual em lote de clientes com o CRM pelo Painel Master',
      ipAddress: ctx.ip,
      after: result,
    });

    sendJson(ctx.res, 200, result);
  });

  // ===========================================================================
  // ROTAS PARTNER (/api/v1/partner/crm-sync/*)
  // REGRA INVIOLÁVEL: retorna 404 Not Found se `allowed_by_master !== true`!
  // ===========================================================================
  const loadAllowedPartnerTenant = async (tenantId: string) => {
    const tenant = await loadTenantForCrmSync(app, tenantId);
    if (!tenant) {
      throw new NotFoundError('Rota não encontrada.');
    }
    const parsed = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
    if (!parsed.allowed_by_master) {
      throw new NotFoundError('Rota não encontrada.');
    }
    return { tenant, parsed };
  };

  router.get('/api/v1/partner/crm-sync/config', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const { tenant, parsed } = await loadAllowedPartnerTenant(partner.tenantId);
    const incomingUrl = buildIncomingCrmWebhookUrl(app.config.publicApiBaseUrl, tenant.slug);
    sendJson(ctx.res, 200, toPublicCrmSyncConfig(parsed, incomingUrl));
  });

  router.put('/api/v1/partner/crm-sync/config', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const { tenant, parsed: current } = await loadAllowedPartnerTenant(partner.tenantId);

    const { nextStored, secretChanged } = buildUpdatedCrmSyncConfig({
      app,
      current,
      body: ctx.body,
      isMaster: false, // Partner NUNCA pode alterar allowed_by_master
    });

    await saveTenantCrmSyncConfig(app.db, tenant.id, nextStored);

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: tenant.id,
      action: 'PARTNER_UPDATE_CRM_SYNC_CONFIG',
      entityType: 'tenant_crm_sync',
      entityId: tenant.id,
      justification: 'Atualização de configuração da integração CRM pelo revendedor autorizado',
      ipAddress: ctx.ip,
      before: {
        enabled: current.enabled,
        crm_webhook_url: current.crm_webhook_url,
        sync_outbound: current.sync_outbound,
        sync_inbound: current.sync_inbound,
        auto_unlock_on_crm_paid: current.auto_unlock_on_crm_paid,
        auto_lock_on_crm_cancel: current.auto_lock_on_crm_cancel,
        has_shared_secret: current.has_shared_secret,
      },
      after: {
        enabled: nextStored.enabled,
        crm_webhook_url: nextStored.crm_webhook_url,
        sync_outbound: nextStored.sync_outbound,
        sync_inbound: nextStored.sync_inbound,
        auto_unlock_on_crm_paid: nextStored.auto_unlock_on_crm_paid,
        auto_lock_on_crm_cancel: nextStored.auto_lock_on_crm_cancel,
        secret_rotated: secretChanged,
        has_shared_secret: Boolean(nextStored.shared_secret_enc),
      },
    });

    const refreshed = parseTenantCrmSyncConfig(nextStored, app.config.passwordPepper);
    const incomingUrl = buildIncomingCrmWebhookUrl(app.config.publicApiBaseUrl, tenant.slug);
    sendJson(ctx.res, 200, toPublicCrmSyncConfig(refreshed, incomingUrl));
  });

  router.post('/api/v1/partner/crm-sync/test', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const { tenant } = await loadAllowedPartnerTenant(partner.tenantId);
    const result = await testCrmSyncConnection(app, tenant.id);
    sendJson(ctx.res, 200, result);
  });

  router.post('/api/v1/partner/crm-sync/sync-now', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const { tenant } = await loadAllowedPartnerTenant(partner.tenantId);
    const result = await pushAllCustomersToCrm(app, tenant.id);
    sendJson(ctx.res, 200, result);
  });

  // ===========================================================================
  // ROTA INBOUND HMAC-SHA256: POST /api/v1/integrations/crm/sync/:tenantSlug
  // Rejeita com 404 se tenant não existe OU se `allowed_by_master !== true`!
  // Rejeita com 401 se assinatura HMAC inválida ou timestamp fora de +-300s!
  // ===========================================================================
  router.post('/api/v1/integrations/crm/sync/:tenantSlug', async (ctx) => {
    app.rateLimiter.check(`crm-sync-in:${ctx.ip}`, 240, 60_000);
    const tenantSlug = (ctx.params.tenantSlug ?? '').trim().toLowerCase();
    if (!tenantSlug) {
      throw new NotFoundError('Revendedor não encontrado para integração CRM.');
    }

    const result = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const tenant = await app.db.queryOne<{
        id: string;
        slug: string;
        crm_sync_config_json: string | null;
      }>('SELECT id, slug, crm_sync_config_json FROM tenants WHERE LOWER(slug) = ? LIMIT 1', [
        tenantSlug,
      ]);

      if (!tenant) {
        throw new NotFoundError('Revendedor não encontrado para integração CRM.', 'TENANT_NOT_FOUND');
      }

      const cfg = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);

      // ISOLAMENTO TOTAL: se não liberado pelo Master, comporta-se como inexistente (404)!
      if (!cfg.allowed_by_master) {
        throw new NotFoundError('Integração CRM não encontrada para este revendedor.', 'NOT_FOUND');
      }

      if (!cfg.shared_secret) {
        await recordSecurityEvent(app.db, {
          tenantId: tenant.id,
          eventType: 'CRM_SYNC_SECRET_MISSING',
          severity: 'WARNING',
          ipAddress: ctx.ip,
          details: { tenant_slug: tenant.slug },
        });
        throw new UnauthorizedError(
          'Segredo compartilhado da integração CRM não configurado.',
          'CRM_SYNC_NOT_CONFIGURED',
        );
      }

      const verification = verifySyncSignature(cfg.shared_secret, ctx.headers, ctx.rawBody);
      if (!verification.ok) {
        await recordSecurityEvent(app.db, {
          tenantId: tenant.id,
          eventType: 'CRM_SYNC_INVALID_SIGNATURE',
          severity: 'CRITICAL',
          ipAddress: ctx.ip,
          details: {
            tenant_slug: tenant.slug,
            reason: verification.reason,
          },
        });
        const message =
          verification.reason === 'TIMESTAMP_OUT_OF_RANGE'
            ? 'Timestamp da sincronização CRM expirado ou fora da janela permitida (±300s).'
            : 'Assinatura HMAC-SHA256 da sincronização CRM inválida ou ausente.';
        const code =
          verification.reason === 'TIMESTAMP_OUT_OF_RANGE'
            ? 'SYNC_TIMESTAMP_EXPIRED'
            : 'INVALID_SYNC_SIGNATURE';
        throw new UnauthorizedError(message, code);
      }

      return applyIncomingCrmSyncEvent(app, tenant.id, ctx.body, ctx.ip);
    });

    sendJson(ctx.res, 200, result);
  });
}
