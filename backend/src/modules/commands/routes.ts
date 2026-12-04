import {
  PREDEFINED_REMOTE_COMMANDS,
  type PredefinedRemoteCommand,
} from '../../config/security-policy.js';
import { nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  deriveDeviceCommandHmacSecret,
  randomId,
  signRemoteCommand,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import {
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { findTenantResourceOr404, requireMaster, requirePartner } from '../auth/guard.js';
import { activateSupportFastPoll } from '../diagnostics/fast-poll.js';
import { validateRemoteApkUrl } from '../vpn/isp-intelligence.js';
import {
  enforceVpnPackageAllowed,
  ensureDevicePrimaryAppVpnPolicy,
} from '../vpn/policy.js';

export async function issueSignedRemoteCommand(
  app: AppContext,
  params: {
    tenantId: string;
    deviceId: string;
    actorUserId: string;
    ipAddress: string;
    body: Record<string, unknown>;
    skipApkUrlSsrfCheck?: boolean;
  },
): Promise<Record<string, unknown>> {
  const commandType = requireString(params.body, 'command_type', 'command_type').toUpperCase();
  if (!PREDEFINED_REMOTE_COMMANDS.includes(commandType as PredefinedRemoteCommand)) {
    await recordSecurityEvent(app.db, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      deviceId: params.deviceId,
      eventType: 'REMOTE_COMMAND_UNKNOWN_TYPE_BLOCKED',
      severity: 'WARNING',
      ipAddress: params.ipAddress,
      details: { attempted_command_type: commandType },
    });
    throw new BadRequestError(
      `Comando '${commandType}' não permitido. Apenas os ${PREDEFINED_REMOTE_COMMANDS.length} comandos predefinidos são aceitos.`,
      'INVALID_REMOTE_COMMAND',
    );
  }

  const payloadObj =
    params.body.payload && typeof params.body.payload === 'object'
      ? { ...(params.body.payload as Record<string, unknown>) }
      : {};

  // [v4.4.0] Resolve update_launcher_self=true diretamente em issueSignedRemoteCommand
  // (suporta atualização 1-clique tanto no Painel Master quanto no Partner via /commands!)
  if (commandType === 'INSTALL_APK_REMOTE') {
    const isUpdateLauncherSelf =
      payloadObj.update_launcher_self === true || payloadObj.update_launcher_self === 'true';
    if (isUpdateLauncherSelf) {
      const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
      payloadObj.apk_url = app.config.launcherApkDownloadUrl ?? `${basePublicUrl}/tv`;
      payloadObj.package_name = 'com.newlauncher.tv';
      payloadObj.app_name = 'NewLauncher TV';
      payloadObj.set_as_primary = false;
      payloadObj.auto_open = false;
      payloadObj.sha256 = null;
      payloadObj.cert_sha256 = null;
    } else if (!params.skipApkUrlSsrfCheck) {
      // Proteção anti-SSRF também quando INSTALL_APK_REMOTE é enviado diretamente via /commands
      const rawApkUrl = typeof payloadObj.apk_url === 'string' ? payloadObj.apk_url : '';
      if (rawApkUrl.trim()) {
        payloadObj.apk_url = validateRemoteApkUrl(rawApkUrl);
      }
    }
  }

  // [v4.3.1] ENABLE_TV_VPN: bloqueia 422 para pacotes protegidos e garante política VPN assinada pronta antes de subir o túnel
  if (commandType === 'ENABLE_TV_VPN') {
    const payloadPkg =
      typeof payloadObj.package_name === 'string' && payloadObj.package_name.trim()
        ? payloadObj.package_name.trim()
        : null;
    const deviceRow = await app.db.queryOne<{ tv_app_package: string | null }>(
      'SELECT tv_app_package FROM devices WHERE id = ? AND tenant_id = ?',
      [params.deviceId, params.tenantId],
    );
    const targetPackage =
      payloadPkg ??
      (deviceRow?.tv_app_package && deviceRow.tv_app_package.trim()
        ? deviceRow.tv_app_package.trim()
        : null);

    if (targetPackage) {
      await enforceVpnPackageAllowed(app, app.db, {
        packageName: targetPackage,
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        deviceId: params.deviceId,
        ipAddress: params.ipAddress,
        contextAction: 'REMOTE_COMMAND_ENABLE_TV_VPN',
      });

      await ensureDevicePrimaryAppVpnPolicy(app, app.db, {
        tenantId: params.tenantId,
        deviceId: params.deviceId,
        targetPackageName: targetPackage,
        actorUserId: params.actorUserId,
        ipAddress: params.ipAddress,
        requireCertVersion: false,
      });
    }
  }

  const payloadJson = JSON.stringify(payloadObj);
  const ttlSeconds = Math.min(
    24 * 3600,
    Math.max(10, optionalNumber(params.body, 'ttl_seconds') ?? 900),
  );
  const id = randomId();
  const nonce = randomId();
  const now = nowIso();
  const expiresAt =
    typeof params.body.expires_at === 'string' && params.body.expires_at.trim()
      ? toIsoStringSafe(params.body.expires_at.trim())
      : new Date(Date.now() + ttlSeconds * 1000).toISOString();

  const deviceCommandSecret = deriveDeviceCommandHmacSecret(
    app.config.commandHmacSecret,
    params.deviceId,
  );
  const signature = signRemoteCommand(
    {
      id,
      tenant_id: params.tenantId,
      device_id: params.deviceId,
      command_type: commandType,
      payload_json: payloadJson,
      nonce,
      expires_at: expiresAt,
    },
    deviceCommandSecret,
  );

  await app.db.execute(
    `INSERT INTO remote_commands (
      id, tenant_id, device_id, issued_by_user_id, command_type, payload_json,
      nonce, signature, status, result_json, expires_at, created_at, executed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?, NULL)`,
    [
      id,
      params.tenantId,
      params.deviceId,
      params.actorUserId,
      commandType,
      payloadJson,
      nonce,
      signature,
      expiresAt,
      now,
    ],
  );

  // [B-01] Sincroniza imediatamente devices.launcher_locked ao emitir LOCK_LAUNCHER / UNLOCK_LAUNCHER
  // via qualquer rota (/commands ou /lock|/unlock) para que GET /api/v1/device/config nunca reverta a trava!
  if (commandType === 'LOCK_LAUNCHER') {
    const payloadRec = payloadObj as Record<string, unknown>;
    const rawMsg =
      typeof payloadRec.message === 'string' && payloadRec.message.trim()
        ? payloadRec.message.trim()
        : typeof payloadRec.lock_message === 'string' && payloadRec.lock_message.trim()
          ? payloadRec.lock_message.trim()
          : 'Acesso temporariamente suspenso. Realize o pagamento pelo PIX ou fale com seu atendimento.';
    await app.db.execute(
      `UPDATE devices
       SET launcher_locked = ?, lock_message = ?, locked_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [true, rawMsg, now, now, params.deviceId, params.tenantId],
    );
  } else if (commandType === 'UNLOCK_LAUNCHER') {
    await app.db.execute(
      `UPDATE devices
       SET launcher_locked = ?, lock_message = ?, locked_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [false, null, null, now, params.deviceId, params.tenantId],
    );
  } else if (commandType === 'COLLECT_DIAGNOSTICS') {
    // [v4.4.0] Acelera o heartbeat do aparelho para 5s por 2 minutos (Modo Suporte Rápido)
    activateSupportFastPoll(params.deviceId);
  }

  return {
    id,
    tenant_id: params.tenantId,
    device_id: params.deviceId,
    command_type: commandType,
    payload_json: payloadJson,
    payload: payloadObj,
    nonce,
    signature,
    status: 'PENDING',
    expires_at: expiresAt,
    created_at: now,
  };
}

export function registerCommandRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/partner/commands/catalog (lista os 21 comandos predefinidos permitidos)
  router.get('/api/v1/partner/commands/catalog', async (ctx) => {
    await requirePartner(app, ctx);
    sendJson(ctx.res, 200, PREDEFINED_REMOTE_COMMANDS, {
      total: PREDEFINED_REMOTE_COMMANDS.length,
    });
  });

  // GET /api/v1/partner/devices/:id/commands
  router.get('/api/v1/partner/devices/:id/commands', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT * FROM remote_commands
       WHERE tenant_id = ? AND device_id = ?
       ORDER BY created_at DESC LIMIT 100`,
      [partner.tenantId, deviceId],
    );

    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({
        ...r,
        payload: parseJsonSafe<Record<string, unknown>>(r.payload_json, {}),
        result: parseJsonSafe<Record<string, unknown> | null>(r.result_json, null),
      })),
      { total: rows.length },
    );
  });

  // POST /api/v1/partner/devices/:id/commands
  router.post('/api/v1/partner/devices/:id/commands', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const created = await issueSignedRemoteCommand(app, {
      tenantId: partner.tenantId,
      deviceId,
      actorUserId: partner.id,
      ipAddress: ctx.ip,
      body: ctx.body,
    });

    sendJson(ctx.res, 201, created);
  });

  // GET /api/v1/master/devices/:id/commands (super_admin)
  router.get('/api/v1/master/devices/:id/commands', async (ctx) => {
    await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const dev = await app.db.queryOne<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!dev) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT * FROM remote_commands
       WHERE device_id = ?
       ORDER BY created_at DESC LIMIT 100`,
      [deviceId],
    );

    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({
        ...r,
        payload: parseJsonSafe<Record<string, unknown>>(r.payload_json, {}),
        result: parseJsonSafe<Record<string, unknown> | null>(r.result_json, null),
      })),
      { total: rows.length },
    );
  });

  // POST /api/v1/master/devices/:id/commands (super_admin + auditoria obrigatória MASTER_SEND_REMOTE_COMMAND)
  router.post('/api/v1/master/devices/:id/commands', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const dev = await app.db.queryOne<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!dev) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const created = await issueSignedRemoteCommand(app, {
      tenantId: dev.tenant_id,
      deviceId: dev.id,
      actorUserId: master.id,
      ipAddress: ctx.ip,
      body: ctx.body,
    });

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: dev.tenant_id,
      action: 'MASTER_SEND_REMOTE_COMMAND',
      entityType: 'remote_command',
      entityId: String(created.id),
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            `Comando remoto ${String(created.command_type)} enviado pelo Painel Master`,
        ),
      ipAddress: ctx.ip,
      after: {
        command_id: created.id,
        device_id: dev.id,
        command_type: created.command_type,
        expires_at: created.expires_at,
      },
    });

    sendJson(ctx.res, 201, created);
  });
}
