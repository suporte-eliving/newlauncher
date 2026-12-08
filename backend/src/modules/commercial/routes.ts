import { runWithRlsContext, setCurrentRlsContext } from '../../db/adapter.js';
import { asNumber, nowIso } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, randomToken, timingSafeEqualHex, toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { generatePixBrCode, isRealPixKey, normalizeRealWhatsapp } from '../../shared/pix-brcode.js';
import {
  parseBrazilianBankPixNotification,
  SUPPORTED_PIX_BANKS_COUNT,
} from '../../shared/pix-notification-parser.js';
import {
  authenticateUser,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  requirePartnerOwner,
  resolveTenantActorUserId,
} from '../auth/guard.js';
import { enqueueSyncConfigForDevices, issueSignedRemoteCommand } from '../commands/routes.js';
import { isTenantCrmSyncAllowed } from '../crm-sync/service.js';
import {
  consumeQuotaCategoriesInTx,
  createResellerUpgradeOrder,
  expireStaleUpgradeOrders,
  formatUpgradeOrderRow,
  getPartnerQuotaSummary,
  getPlatformMonetizationSettings,
  processIncomingMasterPixNotification,
  VALID_UPGRADE_ITEM_CODES,
  type UpgradeItemCode,
} from './monetization.js';
import {
  computeCustomerEffectivePixAmount,
  ensureCustomerPixCentCode,
  getTenantPlanSummary,
  markCustomerPaidAndAutoUnlock,
  parseTenantPixConfig,
  processIncomingBankPixNotification,
  setDeviceLauncherLock,
} from './service.js';

export function registerCommercialRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // PLANO FIXO DO REVENDEDOR
  // ===========================================================================
  router.get('/api/v1/partner/plan', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const planSummary = await getTenantPlanSummary(app.db, partner.tenantId);
    const tenantRow = await app.db.queryOne<{ crm_sync_config_json: string | null }>(
      'SELECT crm_sync_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const crmSyncAllowed = isTenantCrmSyncAllowed(tenantRow?.crm_sync_config_json);
    sendJson(ctx.res, 200, {
      ...planSummary,
      crm_sync_allowed: crmSyncAllowed,
      plan_summary: {
        ...planSummary,
        crm_sync_allowed: crmSyncAllowed,
      },
    });
  });

  // ===========================================================================
  // TRAVA / DESTRAVA DA TV BOX (Partner & Master)
  // ===========================================================================
  router.post('/api/v1/partner/devices/:id/lock', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');

    const res = await setDeviceLauncherLock(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      locked: true,
      message: optionalString(ctx.body, 'message') ?? optionalString(ctx.body, 'lock_message'),
    });

    sendJson(ctx.res, 200, res);
  });

  router.post('/api/v1/partner/devices/:id/unlock', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');

    const res = await setDeviceLauncherLock(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      locked: false,
    });

    sendJson(ctx.res, 200, res);
  });

  router.post('/api/v1/master/devices/:id/lock', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const dev = await app.db.queryOne<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!dev) throw new NotFoundError('Dispositivo não encontrado.');

    const res = await setDeviceLauncherLock(app, {
      tenantId: dev.tenant_id,
      deviceId: dev.id,
      actorUserId: master.id,
      ipAddress: ctx.ip,
      locked: true,
      message: optionalString(ctx.body, 'message') ?? optionalString(ctx.body, 'lock_message'),
    });

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: dev.tenant_id,
      action: 'MASTER_LOCK_DEVICE',
      entityType: 'device',
      entityId: dev.id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Bloqueio remoto da TV pelo Painel Master'),
      ipAddress: ctx.ip,
      after: { launcher_locked: true, lock_message: res.lock_message },
    });

    sendJson(ctx.res, 200, res);
  });

  router.post('/api/v1/master/devices/:id/unlock', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const dev = await app.db.queryOne<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!dev) throw new NotFoundError('Dispositivo não encontrado.');

    const res = await setDeviceLauncherLock(app, {
      tenantId: dev.tenant_id,
      deviceId: dev.id,
      actorUserId: master.id,
      ipAddress: ctx.ip,
      locked: false,
    });

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: dev.tenant_id,
      action: 'MASTER_UNLOCK_DEVICE',
      entityType: 'device',
      entityId: dev.id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Desbloqueio remoto da TV pelo Painel Master'),
      ipAddress: ctx.ip,
      after: { launcher_locked: false },
    });

    sendJson(ctx.res, 200, res);
  });

  // ===========================================================================
  // MENSAGEM DIRETA NA LAUNCHER DA TV (1 TV ou Broadcast para todas as TVs)
  // ===========================================================================
  router.post('/api/v1/partner/devices/:id/message', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');

    const title = optionalString(ctx.body, 'title') ?? 'Aviso do Atendimento';
    const body = requireString(ctx.body, 'body', 'mensagem');
    const showQr = optionalBoolean(ctx.body, 'show_qr') ?? true;
    const qrModeRaw = (optionalString(ctx.body, 'qr_mode') ?? 'WHATSAPP').toUpperCase();
    const qrMode = ['WHATSAPP', 'PIX', 'NONE'].includes(qrModeRaw) ? qrModeRaw : 'WHATSAPP';
    const now = nowIso();
    const messagePayload = {
      id: randomId(),
      title,
      body,
      show_qr: showQr && qrMode !== 'NONE',
      qr_mode: qrMode,
      sent_at: now,
    };

    await app.db.execute(
      `UPDATE devices SET direct_message_json = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
      [JSON.stringify(messagePayload), now, deviceId, partner.tenantId],
    );

    const command = await issueSignedRemoteCommand(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      body: {
        command_type: 'SHOW_SUPPORT_MESSAGE',
        payload: messagePayload,
      },
    });

    sendJson(ctx.res, 201, {
      device_id: deviceId,
      direct_message: messagePayload,
      command,
    });
  });

  router.post('/api/v1/partner/messages/broadcast', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const title = optionalString(ctx.body, 'title') ?? 'Aviso Importante';
    const body = requireString(ctx.body, 'body', 'mensagem');
    const showQr = optionalBoolean(ctx.body, 'show_qr') ?? true;
    const qrModeRaw = (optionalString(ctx.body, 'qr_mode') ?? 'WHATSAPP').toUpperCase();
    const qrMode = ['WHATSAPP', 'PIX', 'NONE'].includes(qrModeRaw) ? qrModeRaw : 'WHATSAPP';
    const now = nowIso();
    const broadcastId = randomId();

    const devices = await app.db.query<{ id: string }>(
      'SELECT id FROM devices WHERE tenant_id = ?',
      [partner.tenantId],
    );

    const messagePayload = {
      id: broadcastId,
      title,
      body,
      show_qr: showQr && qrMode !== 'NONE',
      qr_mode: qrMode,
      sent_at: now,
    };

    for (const d of devices) {
      await app.db.execute(
        `UPDATE devices SET direct_message_json = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
        [JSON.stringify(messagePayload), now, d.id, partner.tenantId],
      );
      await issueSignedRemoteCommand(app, {
        tenantId: partner.tenantId,
        deviceId: d.id,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        body: {
          command_type: 'SHOW_SUPPORT_MESSAGE',
          payload: messagePayload,
        },
      });
    }

    sendJson(ctx.res, 201, {
      broadcast_id: broadcastId,
      sent_devices_count: devices.length,
      direct_message: messagePayload,
    });
  });

  // ===========================================================================
  // PIX, QR CODE & PAGAMENTOS RECEBIDOS (Opcional)
  // ===========================================================================
  router.get('/api/v1/partner/pix-config', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const tenant = await app.db.queryOne<{ slug: string; name: string; pix_config_json: string }>(
      'SELECT slug, name, pix_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const profile = await app.db.queryOne<{ brand_name: string; support_whatsapp: string | null }>(
      'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );

    let cfg = parseTenantPixConfig(tenant?.pix_config_json, {
      brandName: profile?.brand_name ?? tenant?.name,
      whatsapp: profile?.support_whatsapp,
    });

    if (!cfg.webhook_token) {
      cfg = { ...cfg, webhook_token: `pixwh_${randomToken(20)}` };
      await app.db.execute('UPDATE tenants SET pix_config_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(cfg),
        nowIso(),
        partner.tenantId,
      ]);
    }

    let sampleBrcode: string | null = null;
    if (isRealPixKey(cfg.pix_key)) {
      try {
        sampleBrcode = generatePixBrCode({
          pixKey: cfg.pix_key,
          merchantName: cfg.merchant_name,
          merchantCity: cfg.merchant_city,
          amountBrl: cfg.default_amount_brl,
          txid: 'TESTEPIX001',
        });
      } catch {
        sampleBrcode = null;
      }
    }

    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    const webhookUrl = `${basePublicUrl}/api/v1/webhooks/pix/${tenant?.slug ?? partner.tenantId}`;
    const webhookUrlWithToken = `${webhookUrl}?token=${encodeURIComponent(cfg.webhook_token)}`;

    sendJson(ctx.res, 200, {
      ...cfg,
      webhook_url: webhookUrl,
      webhook_url_with_token: webhookUrlWithToken,
      sample_brcode: sampleBrcode,
    });
  });

  router.put('/api/v1/partner/pix-config', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const tenant = await app.db.queryOne<{ slug: string; name: string; pix_config_json: string }>(
      'SELECT slug, name, pix_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const profile = await app.db.queryOne<{ brand_name: string; support_whatsapp: string | null }>(
      'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );

    const existing = parseTenantPixConfig(tenant?.pix_config_json, {
      brandName: profile?.brand_name ?? tenant?.name,
      whatsapp: profile?.support_whatsapp,
      defaultWebhookToken: `pixwh_${randomToken(20)}`,
    });

    const keyTypeRaw = (optionalString(ctx.body, 'pix_key_type') ?? existing.pix_key_type).toUpperCase();
    const pixKeyType = (['PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM'].includes(keyTypeRaw)
      ? keyTypeRaw
      : 'PHONE') as typeof existing.pix_key_type;

    const pixKey =
      ctx.body.pix_key !== undefined
        ? String(ctx.body.pix_key ?? '').trim()
        : existing.pix_key;

    if (pixKey && !isRealPixKey(pixKey)) {
      throw new BadRequestError(
        'Informe uma Chave PIX real (CPF, CNPJ, e-mail, telefone válido ou chave aleatória). Valores de exemplo não são permitidos.',
        'INVALID_PIX_KEY',
      );
    }

    const sanitizedWhatsapp =
      ctx.body.support_whatsapp !== undefined
        ? (normalizeRealWhatsapp(String(ctx.body.support_whatsapp ?? '').trim()) ?? '')
        : existing.support_whatsapp;

    const nextCfg = {
      enabled:
        Boolean(pixKey) &&
        (optionalBoolean(ctx.body, 'enabled') ?? (Boolean(pixKey) ? true : existing.enabled)),
      pix_key: pixKey,
      pix_key_type: pixKeyType,
      merchant_name: optionalString(ctx.body, 'merchant_name') ?? existing.merchant_name,
      merchant_city: optionalString(ctx.body, 'merchant_city') ?? existing.merchant_city,
      default_amount_brl:
        optionalNumber(ctx.body, 'default_amount_brl') ?? existing.default_amount_brl,
      show_pix_on_tv: optionalBoolean(ctx.body, 'show_pix_on_tv') ?? existing.show_pix_on_tv,
      support_whatsapp: sanitizedWhatsapp,
      webhook_token: optionalString(ctx.body, 'webhook_token') ?? existing.webhook_token,
      auto_unlock_on_payment:
        optionalBoolean(ctx.body, 'auto_unlock_on_payment') ?? existing.auto_unlock_on_payment,
      use_unique_cents:
        optionalBoolean(ctx.body, 'use_unique_cents') ?? existing.use_unique_cents,
    };

    const now = nowIso();
    const prevPixKey = existing.pix_key.trim();
    const nextPixKey = nextCfg.pix_key.trim();
    const isFirstPixSetup = !prevPixKey && Boolean(nextPixKey);
    const isPixKeyChange = Boolean(prevPixKey) && Boolean(nextPixKey) && prevPixKey !== nextPixKey;

    const quotaConsumption = await app.db.transaction(async (tx) => {
      const consumption = await consumeQuotaCategoriesInTx(tx, {
        tenantId: partner.tenantId,
        actorUserId: partner.id,
        pixFirstActivation: isFirstPixSetup,
        pixKeyChange: isPixKeyChange,
        notes: isFirstPixSetup
          ? '1ª configuração de Chave PIX do revendedor'
          : isPixKeyChange
            ? 'Alteração de Chave PIX do revendedor'
            : 'Atualização de preferências PIX sem alteração de chave',
        metadata: {
          pix_key_type: nextCfg.pix_key_type,
          is_first_setup: isFirstPixSetup,
          is_key_change: isPixKeyChange,
        },
      });

      await tx.execute('UPDATE tenants SET pix_config_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(nextCfg),
        now,
        partner.tenantId,
      ]);

      if (nextCfg.support_whatsapp) {
        await tx.execute(
          'UPDATE reseller_profiles SET support_whatsapp = ?, updated_at = ? WHERE tenant_id = ?',
          [nextCfg.support_whatsapp, now, partner.tenantId],
        );
      }

      return consumption;
    });

    let sampleBrcode: string | null = null;
    if (isRealPixKey(nextCfg.pix_key)) {
      sampleBrcode = generatePixBrCode({
        pixKey: nextCfg.pix_key,
        merchantName: nextCfg.merchant_name,
        merchantCity: nextCfg.merchant_city,
        amountBrl: nextCfg.default_amount_brl,
        txid: 'TESTEPIX001',
      });
    }

    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    const webhookUrl = `${basePublicUrl}/api/v1/webhooks/pix/${tenant?.slug ?? partner.tenantId}`;
    const webhookUrlWithToken = `${webhookUrl}?token=${encodeURIComponent(nextCfg.webhook_token)}`;
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);

    await enqueueSyncConfigForDevices(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      reason: 'PIX_CONFIG_UPDATED',
    });

    sendJson(ctx.res, 200, {
      ...nextCfg,
      webhook_url: webhookUrl,
      webhook_url_with_token: webhookUrlWithToken,
      sample_brcode: sampleBrcode,
      quota_consumption: quotaConsumption,
      quotas,
    });
  });

  // GET /api/v1/partner/payments
  router.get('/api/v1/partner/payments', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const payments = await app.db.query<Record<string, unknown>>(
      `SELECT pp.*, c.name AS customer_name
       FROM pix_payments pp
       LEFT JOIN customers c ON c.id = pp.customer_id AND c.tenant_id = pp.tenant_id
       WHERE pp.tenant_id = ?
       ORDER BY pp.created_at DESC
       LIMIT 200`,
      [partner.tenantId],
    );

    let paidCount = 0;
    let paidTotalBrl = 0;
    let pendingCount = 0;

    for (const p of payments) {
      if (p.status === 'PAID') {
        paidCount++;
        paidTotalBrl += asNumber(p.amount_brl, 0);
      } else if (p.status === 'PENDING') {
        pendingCount++;
      }
    }

    sendJson(
      ctx.res,
      200,
      {
        summary: {
          paid_count: paidCount,
          paid_total_brl: Math.round(paidTotalBrl * 100) / 100,
          pending_count: pendingCount,
        },
        payments: payments.map((p) => ({
          ...p,
          paid_at: p.paid_at ? toIsoStringSafe(p.paid_at) : null,
          created_at: toIsoStringSafe(p.created_at),
        })),
      },
      { total: payments.length },
    );
  });

  // POST /api/v1/partner/customers/:id/pix-charge
  router.post('/api/v1/partner/customers/:id/pix-charge', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const customerId = ctx.params.id!;
    const customer = await findTenantResourceOr404<{
      id: string;
      name: string;
      monthly_price_brl: number | null;
      pix_cent_code: number | null;
    }>(app.db, 'customers', customerId, partner, ctx.ip, 'Cliente não encontrado.');

    const tenant = await app.db.queryOne<{ name: string; pix_config_json: string }>(
      'SELECT name, pix_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const profile = await app.db.queryOne<{ brand_name: string; support_whatsapp: string | null }>(
      'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );
    const pixCfg = parseTenantPixConfig(tenant?.pix_config_json, {
      brandName: profile?.brand_name ?? tenant?.name,
      whatsapp: profile?.support_whatsapp,
    });

    const pixKey = optionalString(ctx.body, 'pix_key') ?? pixCfg.pix_key;
    if (!isRealPixKey(pixKey)) {
      throw new BadRequestError(
        'Configure uma Chave PIX real em PIX & Pagamentos antes de gerar cobranças.',
        'PIX_KEY_NOT_CONFIGURED',
      );
    }

    const deviceId = optionalString(ctx.body, 'device_id');
    if (deviceId) {
      await findTenantResourceOr404(app.db, 'devices', deviceId, partner, ctx.ip, 'Dispositivo não encontrado.');
    }

    const forcedAmount = optionalNumber(ctx.body, 'amount_brl');
    const centCode = await ensureCustomerPixCentCode(
      app.db,
      partner.tenantId,
      customer.id,
      customer.pix_cent_code,
    );
    const baseAmount = asNumber(customer.monthly_price_brl, pixCfg.default_amount_brl);
    const amountBrl =
      forcedAmount !== null && forcedAmount > 0
        ? Math.round(forcedAmount * 100) / 100
        : computeCustomerEffectivePixAmount(baseAmount, centCode, pixCfg.use_unique_cents);

    const id = randomId();
    const txid =
      optionalString(ctx.body, 'txid') ??
      `NL${id.replace(/-/g, '').slice(0, 20).toUpperCase()}`;
    const brcode = generatePixBrCode({
      pixKey,
      merchantName: pixCfg.merchant_name,
      merchantCity: pixCfg.merchant_city,
      amountBrl,
      txid,
    });
    const now = nowIso();

    await app.db.execute(
      `INSERT INTO pix_payments (
        id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key,
        brcode_payload, status, source, payer_name, paid_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'DIRECT_KEY', ?, NULL, ?)`,
      [id, partner.tenantId, customer.id, deviceId, txid, amountBrl, pixKey, brcode, customer.name, now],
    );

    sendJson(ctx.res, 201, {
      id,
      tenant_id: partner.tenantId,
      customer_id: customer.id,
      device_id: deviceId,
      txid,
      amount_brl: amountBrl,
      pix_cent_code: centCode,
      pix_key: pixKey,
      brcode_payload: brcode,
      status: 'PENDING',
      source: 'DIRECT_KEY',
      created_at: now,
    });
  });

  // POST /api/v1/partner/customers/:id/mark-paid
  router.post('/api/v1/partner/customers/:id/mark-paid', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const customerId = ctx.params.id!;
    await findTenantResourceOr404(app.db, 'customers', customerId, partner, ctx.ip, 'Cliente não encontrado.');

    const res = await markCustomerPaidAndAutoUnlock(app, {
      tenantId: partner.tenantId,
      customerId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      amountBrl: optionalNumber(ctx.body, 'amount_brl'),
      payerName: optionalString(ctx.body, 'payer_name'),
      source: 'MANUAL_CONFIRM',
      explicitNextDueDate: optionalString(ctx.body, 'next_due_date'),
    });

    const justification =
      optionalString(ctx.body, 'justification') ??
      optionalString(ctx.body, 'notes') ??
      (ctx.headers['x-audit-justification']
        ? String(ctx.headers['x-audit-justification']).trim() || null
        : null) ??
      'Baixa manual de pagamento PIX pelo revendedor';

    await recordAuditLog(app.db, {
      actorUserId: partner.id,
      actorRole: partner.role,
      targetTenantId: partner.tenantId,
      action: 'PARTNER_MARK_CUSTOMER_PAID',
      entityType: 'customer',
      entityId: customerId,
      justification,
      ipAddress: ctx.ip,
      after: {
        payment_id: res.payment?.id ?? null,
        amount_brl: res.payment?.amount_brl ?? null,
        next_due_date: res.next_due_date,
        unlocked_devices_count: res.unlocked_devices_count,
      },
    });

    sendJson(ctx.res, 200, res);
  });

  // POST /api/v1/partner/payments/:id/confirm (suporta vincular customer_id opcional para PIX pendentes de revisão!)
  router.post('/api/v1/partner/payments/:id/confirm', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const paymentId = ctx.params.id!;
    // [A-03] Usa findTenantResourceOr404 para gravar CROSS_TENANT_ACCESS_ATTEMPT em acesso cross-tenant
    const pay = await findTenantResourceOr404<{
      id: string;
      tenant_id: string;
      customer_id: string | null;
      amount_brl: number;
      status: string;
    }>(app.db, 'pix_payments', paymentId, partner, ctx.ip, 'Pagamento PIX não encontrado.');

    let effectiveCustomerId = pay.customer_id;
    const requestedCustomerId = optionalString(ctx.body, 'customer_id');
    if (!effectiveCustomerId && requestedCustomerId) {
      const cust = await findTenantResourceOr404<{ id: string }>(
        app.db,
        'customers',
        requestedCustomerId,
        partner,
        ctx.ip,
        'Cliente não encontrado.',
      );
      effectiveCustomerId = cust.id;
      await app.db.execute(
        'UPDATE pix_payments SET customer_id = ? WHERE id = ? AND tenant_id = ?',
        [effectiveCustomerId, pay.id, partner.tenantId],
      );
    }

    if (effectiveCustomerId) {
      const res = await markCustomerPaidAndAutoUnlock(app, {
        tenantId: partner.tenantId,
        customerId: effectiveCustomerId,
        actorUserId: partner.id,
        ipAddress: ctx.ip,
        amountBrl: pay.amount_brl,
        payerName: optionalString(ctx.body, 'payer_name'),
        source: 'MANUAL_CONFIRM',
        existingPaymentId: pay.id,
      });
      sendJson(ctx.res, 200, res);
      return;
    }

    const now = nowIso();
    await app.db.execute(
      `UPDATE pix_payments SET status = 'PAID', source = 'MANUAL_CONFIRM', paid_at = ? WHERE id = ? AND tenant_id = ?`,
      [now, pay.id, partner.tenantId],
    );
    const updated = await app.db.queryOne('SELECT * FROM pix_payments WHERE id = ?', [pay.id]);
    sendJson(ctx.res, 200, { payment: updated, next_due_date: null, unlocked_devices_count: 0 });
  });

  // ===========================================================================
  // [v3.2.0] SIMULADOR DE NOTIFICAÇÃO BANCÁRIA PIX (dry_run ou baixa real)
  // ===========================================================================
  router.post('/api/v1/partner/pix/test-notification', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const notificationText =
      optionalString(ctx.body, 'notification_text') ??
      optionalString(ctx.body, 'text') ??
      optionalString(ctx.body, 'body');
    const title = optionalString(ctx.body, 'title');
    if (!notificationText && !title) {
      throw new BadRequestError('Informe notification_text para testar a notificação PIX.');
    }

    const tenant = await app.db.queryOne<{ name: string; pix_config_json: string }>(
      'SELECT name, pix_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const profile = await app.db.queryOne<{ brand_name: string; support_whatsapp: string | null }>(
      'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );
    const pixCfg = parseTenantPixConfig(tenant?.pix_config_json, {
      brandName: profile?.brand_name ?? tenant?.name,
      whatsapp: profile?.support_whatsapp,
    });

    const parsed = parseBrazilianBankPixNotification({
      notificationText,
      title,
      text: optionalString(ctx.body, 'text'),
      body: optionalString(ctx.body, 'body'),
      appPackage: optionalString(ctx.body, 'app_package') ?? optionalString(ctx.body, 'package'),
      bankName: optionalString(ctx.body, 'bank_name'),
    });

    const dryRun = optionalBoolean(ctx.body, 'dry_run') ?? true;
    const outcome = await processIncomingBankPixNotification(app, {
      tenantId: partner.tenantId,
      pixCfg,
      parsed,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      dryRun,
    });

    sendJson(ctx.res, 200, outcome);
  });

  // ===========================================================================
  // WEBHOOK PIX PÚBLICO POR TENANT (autenticado por X-Pix-Webhook-Token ou ?token=)
  // Suporta:
  //   1) Payload clássico { txid, customer_id, amount_brl, payer_name }
  //   2) Notificações bancárias brasileiras (MacroDroid / iOS Atalhos) via JSON ou form-urlencoded!
  // ===========================================================================
  router.post('/api/v1/webhooks/pix/:tenantSlug', async (ctx) => {
    app.rateLimiter.check(`pix-webhook:${ctx.ip}`, 120, 60_000);
    const slug = ctx.params.tenantSlug ?? '';
    const providedToken =
      String(ctx.headers['x-pix-webhook-token'] ?? '').trim() ||
      String(ctx.query.get('token') ?? '').trim();

    if (!providedToken) {
      throw new UnauthorizedError('Token do webhook PIX ausente (use X-Pix-Webhook-Token ou ?token=).');
    }

    const result = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const tenant = await app.db.queryOne<{
        id: string;
        slug: string;
        name: string;
        pix_config_json: string;
      }>('SELECT id, slug, name, pix_config_json FROM tenants WHERE slug = ? OR id = ? LIMIT 1', [
        slug,
        slug,
      ]);
      if (!tenant) {
        throw new NotFoundError('Revendedor não encontrado para este webhook PIX.');
      }

      const pixCfg = parseTenantPixConfig(tenant.pix_config_json);
      if (!pixCfg.webhook_token || !timingSafeEqualHex(providedToken, pixCfg.webhook_token)) {
        await recordSecurityEvent(app.db, {
          tenantId: tenant.id,
          eventType: 'PIX_WEBHOOK_INVALID_TOKEN',
          severity: 'CRITICAL',
          ipAddress: ctx.ip,
          details: { tenant_slug: slug },
        });
        throw new UnauthorizedError('Token do webhook PIX inválido.', 'INVALID_WEBHOOK_TOKEN');
      }

      if (optionalBoolean(ctx.body, 'ping') === true) {
        return {
          pong: true,
          scope: 'PARTNER',
          label: tenant.name || tenant.slug,
          tenant_slug: tenant.slug,
          server_time: nowIso(),
          banks_count: SUPPORTED_PIX_BANKS_COUNT,
        };
      }

      // [A-04] Lookup dinâmico do usuário emissor (owner ativo do tenant, super_admin dono via home_tenant_id ou fallback)
      const actorUserId = await resolveTenantActorUserId(app.db, tenant.id);

      // [v3.2.0] Fluxo de Notificação Bancária Grátis (MacroDroid / iOS Atalhos)
      const notifText =
        optionalString(ctx.body, 'notification_text') ??
        optionalString(ctx.body, 'raw_text');
      const notifTitle = optionalString(ctx.body, 'title');
      const notifBodyText = optionalString(ctx.body, 'text') ?? optionalString(ctx.body, 'body');
      const hasBankNotification = Boolean(notifText || notifTitle || notifBodyText);

      const txid = optionalString(ctx.body, 'txid');
      let customerId = optionalString(ctx.body, 'customer_id');

      if (hasBankNotification && !txid && !customerId) {
        const parsed = parseBrazilianBankPixNotification({
          notificationText: notifText,
          title: notifTitle,
          text: optionalString(ctx.body, 'text'),
          body: optionalString(ctx.body, 'body'),
          appPackage:
            optionalString(ctx.body, 'app_package') ??
            optionalString(ctx.body, 'package') ??
            optionalString(ctx.body, 'app'),
          bankName: optionalString(ctx.body, 'bank_name') ?? optionalString(ctx.body, 'bank'),
        });

        return processIncomingBankPixNotification(app, {
          tenantId: tenant.id,
          pixCfg,
          parsed,
          actorUserId,
          ipAddress: ctx.ip,
          dryRun: false,
        });
      }

      // Fluxo clássico { txid, customer_id, amount_brl, payer_name }
      const amountBrl = optionalNumber(ctx.body, 'amount_brl');
      const payerName = optionalString(ctx.body, 'payer_name');
      let existingPaymentId: string | null = null;

      if (txid) {
        const existingPay = await app.db.queryOne<{
          id: string;
          customer_id: string | null;
        }>(
          'SELECT id, customer_id FROM pix_payments WHERE tenant_id = ? AND txid = ? ORDER BY created_at DESC LIMIT 1',
          [tenant.id, txid],
        );
        if (existingPay) {
          existingPaymentId = existingPay.id;
          if (!customerId && existingPay.customer_id) {
            customerId = existingPay.customer_id;
          }
        }
      }

      if (customerId) {
        // [B-04] Validação estrita de pertencimento do customer_id ao tenant do webhook (impede cross-tenant sob RLS super_admin)
        const tenantCustomer = await app.db.queryOne<{ id: string }>(
          'SELECT id FROM customers WHERE id = ? AND tenant_id = ?',
          [customerId, tenant.id],
        );
        if (!tenantCustomer) {
          await recordSecurityEvent(app.db, {
            tenantId: tenant.id,
            eventType: 'CROSS_TENANT_ACCESS_ATTEMPT',
            severity: 'CRITICAL',
            ipAddress: ctx.ip,
            details: {
              source: 'pix_webhook',
              tenant_slug: slug,
              attempted_customer_id: customerId,
            },
          });
          throw new NotFoundError('Cliente não encontrado para este revendedor.');
        }

        return markCustomerPaidAndAutoUnlock(app, {
          tenantId: tenant.id,
          customerId: tenantCustomer.id,
          actorUserId,
          ipAddress: ctx.ip,
          amountBrl,
          payerName,
          source: 'WEBHOOK',
          existingPaymentId,
        });
      }

      // Se chegou apenas txid sem customer_id vinculado, registra/atualiza como PAID
      const now = nowIso();
      if (existingPaymentId) {
        await app.db.execute(
          `UPDATE pix_payments SET status = 'PAID', source = 'WEBHOOK', payer_name = COALESCE(?, payer_name), paid_at = ? WHERE id = ?`,
          [payerName, now, existingPaymentId],
        );
        const updated = await app.db.queryOne<Record<string, unknown>>(
          'SELECT * FROM pix_payments WHERE id = ?',
          [existingPaymentId],
        );
        return {
          payment: updated ?? { id: existingPaymentId, status: 'PAID' },
          next_due_date: null,
          unlocked_devices_count: 0,
        };
      }

      const newId = randomId();
      await app.db.execute(
        `INSERT INTO pix_payments (
          id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key,
          brcode_payload, status, source, payer_name, paid_at, created_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, 'WEBHOOK_PIX', 'PAID', 'WEBHOOK', ?, ?, ?)`,
        [
          newId,
          tenant.id,
          txid ?? `WH${newId.slice(0, 12).toUpperCase()}`,
          amountBrl ?? pixCfg.default_amount_brl,
          pixCfg.pix_key || 'WEBHOOK',
          payerName,
          now,
          now,
        ],
      );
      const saved = await app.db.queryOne<Record<string, unknown>>(
        'SELECT * FROM pix_payments WHERE id = ?',
        [newId],
      );
      return {
        payment: saved ?? { id: newId, status: 'PAID' },
        next_due_date: null,
        unlocked_devices_count: 0,
      };
    });

    sendJson(ctx.res, 200, {
      webhook_accepted: true,
      ...result,
    });
  });

  // ===========================================================================
  // [v4.0] COTAS DO REVENDEDOR & PEDIDOS PIX MASTER (Blindagem #3)
  // ===========================================================================
  router.get('/api/v1/partner/quotas', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const summary = await getPartnerQuotaSummary(app.db, partner.tenantId, {
      includeHistory: true,
    });
    sendJson(ctx.res, 200, summary);
  });

  router.post('/api/v1/partner/upgrade-orders', async (ctx) => {
    const partner = await requirePartnerOwner(app, ctx);
    const rawCode = requireString(ctx.body, 'item_code', 'item_code').toUpperCase();
    if (!VALID_UPGRADE_ITEM_CODES.includes(rawCode as UpgradeItemCode)) {
      throw new BadRequestError(
        `item_code inválido. Use: ${VALID_UPGRADE_ITEM_CODES.join(', ')}.`,
      );
    }

    const result = await createResellerUpgradeOrder(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      itemCode: rawCode as UpgradeItemCode,
    });

    sendJson(ctx.res, 201, {
      ...result.order,
      order: result.order,
      quotas: result.quotas,
    });
  });

  router.get('/api/v1/partner/upgrade-orders', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await expireStaleUpgradeOrders(app.db, partner.tenantId);

    const statusFilter = ctx.query.get('status')?.toUpperCase() ?? null;
    const rows =
      statusFilter && ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED'].includes(statusFilter)
        ? await app.db.query<Record<string, unknown>>(
            `SELECT * FROM reseller_upgrade_orders
             WHERE tenant_id = ? AND status = ?
             ORDER BY created_at DESC LIMIT 100`,
            [partner.tenantId, statusFilter],
          )
        : await app.db.query<Record<string, unknown>>(
            `SELECT * FROM reseller_upgrade_orders
             WHERE tenant_id = ?
             ORDER BY created_at DESC LIMIT 100`,
            [partner.tenantId],
          );

    const formatted = rows.map(formatUpgradeOrderRow);
    const pendingCount = formatted.filter((r) => r.status === 'PENDING').length;

    sendJson(ctx.res, 200, formatted, {
      total: formatted.length,
      pending_count: pendingCount,
    });
  });

  router.get('/api/v1/partner/upgrade-orders/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await expireStaleUpgradeOrders(app.db, partner.tenantId);
    const orderRow = await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'reseller_upgrade_orders',
      ctx.params.id!,
      partner,
      ctx.ip,
      'Pedido PIX de upgrade não encontrado.',
    );

    const formatted = formatUpgradeOrderRow(orderRow);
    const quotas = await getPartnerQuotaSummary(app.db, partner.tenantId);

    sendJson(ctx.res, 200, {
      ...formatted,
      order: formatted,
      quotas,
    });
  });

  // ===========================================================================
  // [v4.0] WEBHOOK PIX MASTER (baixa automática de pacotes de revendedores!)
  // ===========================================================================
  router.post('/api/v1/webhooks/pix-master', async (ctx) => {
    app.rateLimiter.check(`pix-master-webhook:${ctx.ip}`, 120, 60_000);
    const providedToken =
      String(ctx.headers['x-pix-webhook-token'] ?? '').trim() ||
      String(ctx.query.get('token') ?? '').trim();

    if (!providedToken) {
      throw new UnauthorizedError(
        'Token do webhook PIX Master ausente (use X-Pix-Webhook-Token ou ?token=).',
      );
    }

    const result = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const settings = await getPlatformMonetizationSettings(app.db);
      if (
        !settings.master_pix_webhook_token ||
        !timingSafeEqualHex(providedToken, settings.master_pix_webhook_token)
      ) {
        await recordSecurityEvent(app.db, {
          eventType: 'PIX_MASTER_WEBHOOK_INVALID_TOKEN',
          severity: 'CRITICAL',
          ipAddress: ctx.ip,
          details: { path: ctx.path },
        });
        throw new UnauthorizedError(
          'Token do webhook PIX Master inválido.',
          'INVALID_WEBHOOK_TOKEN',
        );
      }

      if (optionalBoolean(ctx.body, 'ping') === true) {
        return {
          webhook_accepted: true,
          pong: true,
          scope: 'MASTER',
          label: settings.master_pix_merchant_name || 'NewLauncher Master',
          server_time: nowIso(),
          banks_count: SUPPORTED_PIX_BANKS_COUNT,
        };
      }

      const notifText =
        optionalString(ctx.body, 'notification_text') ??
        optionalString(ctx.body, 'raw_text');
      const notifTitle = optionalString(ctx.body, 'title');
      const notifBodyText = optionalString(ctx.body, 'text') ?? optionalString(ctx.body, 'body');
      const hasBankNotification = Boolean(notifText || notifTitle || notifBodyText);

      const txid = optionalString(ctx.body, 'txid');
      const amountBrl = optionalNumber(ctx.body, 'amount_brl');
      const payerName = optionalString(ctx.body, 'payer_name');

      if (hasBankNotification && !txid) {
        const parsed = parseBrazilianBankPixNotification({
          notificationText: notifText,
          title: notifTitle,
          text: optionalString(ctx.body, 'text'),
          body: optionalString(ctx.body, 'body'),
          appPackage:
            optionalString(ctx.body, 'app_package') ??
            optionalString(ctx.body, 'package') ??
            optionalString(ctx.body, 'app'),
          bankName: optionalString(ctx.body, 'bank_name') ?? optionalString(ctx.body, 'bank'),
        });

        return processIncomingMasterPixNotification(app, {
          parsed,
          ipAddress: ctx.ip,
        });
      }

      return processIncomingMasterPixNotification(app, {
        txid,
        amountBrl,
        payerName,
        ipAddress: ctx.ip,
      });
    });

    sendJson(ctx.res, 200, result);
  });

  // ===========================================================================
  // [v4.4] BOOTSTRAP DO APP PRÓPRIO "NewLauncher PIX" (Master ou Revendedor)
  // ===========================================================================
  router.get('/api/v1/pix-app/bootstrap', async (ctx) => {
    const user = await authenticateUser(app, ctx);
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    const requestedScope = (ctx.query.get('scope') ?? '').trim().toLowerCase();

    if (user.role === 'super_admin' && requestedScope !== 'partner') {
      const settings = await getPlatformMonetizationSettings(app.db);
      sendJson(ctx.res, 200, {
        role: 'MASTER',
        label: settings.master_pix_merchant_name || 'NewLauncher Master',
        webhook_url: `${basePublicUrl}/api/v1/webhooks/pix-master`,
        webhook_token: settings.master_pix_webhook_token,
        pix_key: settings.master_pix_key || '',
        banks_count: SUPPORTED_PIX_BANKS_COUNT,
      });
      return;
    }

    let effectiveTenantId: string | null = null;
    if (user.role === 'super_admin') {
      if (!user.homeTenantId) {
        throw new ForbiddenError(
          'Conta Master sem revenda própria vinculada para o escopo partner.',
          'HOME_TENANT_REQUIRED',
        );
      }
      effectiveTenantId = user.homeTenantId;
    } else if (user.role === 'reseller_owner') {
      effectiveTenantId = user.tenantId;
    } else {
      throw new ForbiddenError(
        'Apenas o administrador Master ou o dono da revenda pode vincular o app de baixa automática PIX.',
      );
    }

    if (!effectiveTenantId) {
      throw new ForbiddenError('Conta autenticada sem revendedor associado.');
    }

    const tenant = await app.db.queryOne<{
      id: string;
      slug: string;
      name: string;
      status: string;
      pix_config_json: string;
    }>('SELECT id, slug, name, status, pix_config_json FROM tenants WHERE id = ?', [
      effectiveTenantId,
    ]);
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }
    if (tenant.status !== 'ACTIVE') {
      throw new ForbiddenError('Conta de revendedor suspensa ou inativa.', 'TENANT_INACTIVE');
    }

    if (user.role === 'super_admin') {
      setCurrentRlsContext({
        role: 'reseller_owner',
        tenantId: effectiveTenantId,
      });
    }

    const profile = await app.db.queryOne<{
      brand_name: string | null;
      support_whatsapp: string | null;
    }>('SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?', [
      effectiveTenantId,
    ]);

    let pixCfg = parseTenantPixConfig(tenant.pix_config_json, {
      brandName: profile?.brand_name ?? tenant.name,
      whatsapp: profile?.support_whatsapp,
    });

    if (!pixCfg.webhook_token) {
      pixCfg = { ...pixCfg, webhook_token: `pixwh_${randomToken(20)}` };
      await app.db.execute('UPDATE tenants SET pix_config_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(pixCfg),
        nowIso(),
        effectiveTenantId,
      ]);
    }

    sendJson(ctx.res, 200, {
      role: 'PARTNER',
      label: profile?.brand_name?.trim() || tenant.name || tenant.slug,
      tenant_slug: tenant.slug,
      webhook_url: `${basePublicUrl}/api/v1/webhooks/pix/${tenant.slug}`,
      webhook_token: pixCfg.webhook_token,
      pix_key: pixCfg.pix_key || '',
      banks_count: SUPPORTED_PIX_BANKS_COUNT,
    });
  });
}
