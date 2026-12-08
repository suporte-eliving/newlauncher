import {
  isPackageAntiBrickProtected,
  PREDEFINED_REMOTE_COMMANDS,
  type PredefinedRemoteCommand,
} from '../../config/security-policy.js';
import { asBool, nowIso, parseJsonSafe } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  deriveDeviceCommandHmacSecret,
  randomId,
  signRemoteCommand,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import { BadRequestError, NotFoundError, UnprocessableError } from '../../shared/errors.js';
import {
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { findTenantResourceOr404, requireMaster, requirePartner } from '../auth/guard.js';
import { normalizeDeviceType } from '../diagnostics/analyzer.js';
import { activateSupportFastPoll } from '../diagnostics/fast-poll.js';
import { validateRemoteApkUrl } from '../vpn/isp-intelligence.js';
import {
  enforceVpnPackageAllowed,
  ensureDevicePrimaryAppVpnPolicy,
} from '../vpn/policy.js';

const ANDROID_PACKAGE_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const QUARANTINE_MODES = ['REPLACE', 'ADD', 'REMOVE', 'CLEAR'] as const;
type QuarantineMode = (typeof QUARANTINE_MODES)[number];

export async function issueSignedRemoteCommand(
  app: AppContext,
  params: {
    tenantId: string;
    deviceId: string;
    actorUserId: string;
    ipAddress: string;
    body: Record<string, unknown>;
    skipApkUrlSsrfCheck?: boolean;
    allowInternalRemoteAssist?: boolean;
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

  // [v4.4.0 / Fire VPN v1.0.0] Resolve update_launcher_self=true ou update_firevpn_self=true
  // diretamente em issueSignedRemoteCommand (suporta atualização 1-clique tanto no Painel Master
  // quanto no Partner via /commands, protegendo Fire Stick contra sobrescrita com APK de Launcher!)
  if (commandType === 'INSTALL_APK_REMOTE') {
    const isUpdateLauncherSelf =
      payloadObj.update_launcher_self === true || payloadObj.update_launcher_self === 'true';
    const isUpdateFireVpnSelf =
      payloadObj.update_firevpn_self === true || payloadObj.update_firevpn_self === 'true';
    if (isUpdateLauncherSelf || isUpdateFireVpnSelf) {
      const devTypeRow = await app.db.queryOne<{ device_type: string | null }>(
        'SELECT device_type FROM devices WHERE id = ? AND tenant_id = ?',
        [params.deviceId, params.tenantId],
      );
      const isFireStickDevice =
        isUpdateFireVpnSelf || normalizeDeviceType(devTypeRow?.device_type) === 'FIRESTICK_VPN_ONLY';
      if (isFireStickDevice) {
        payloadObj.apk_url = app.config.fireVpnApkDownloadUrl;
        payloadObj.package_name = 'com.newlauncher.firevpn';
        payloadObj.app_name = 'NewLauncher Fire VPN';
      } else {
        const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
        payloadObj.apk_url = app.config.launcherApkDownloadUrl ?? `${basePublicUrl}/tv`;
        payloadObj.package_name = 'com.newlauncher.tv';
        payloadObj.app_name = 'NewLauncher TV';
      }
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

  // [v5.0.0] #22 START_REMOTE_ASSIST: exige emissão exclusivamente pelo endpoint dedicado /remote-assist
  if (commandType === 'START_REMOTE_ASSIST' && !params.allowInternalRemoteAssist) {
    throw new BadRequestError(
      'O comando START_REMOTE_ASSIST deve ser iniciado exclusivamente pelo endpoint dedicado /remote-assist.',
      'USE_REMOTE_ASSIST_ENDPOINT',
    );
  }

  // [v5.0.0] #23 STOP_REMOTE_ASSIST: valida session_id obrigatório
  if (commandType === 'STOP_REMOTE_ASSIST') {
    const sid = typeof payloadObj.session_id === 'string' ? payloadObj.session_id.trim() : '';
    if (!sid) {
      throw new BadRequestError(
        "O campo obrigatório 'session_id' deve ser informado para STOP_REMOTE_ASSIST.",
        'VALIDATION_ERROR',
      );
    }
    payloadObj.session_id = sid;
    if (typeof payloadObj.reason !== 'string' || !payloadObj.reason.trim()) {
      payloadObj.reason = 'OPERATOR_STOPPED';
    }
  }

  // [v5.0.0] #24 CLEAR_TV_APP_CACHE (P0: SOMENTE cache — nunca dados/login; rejeita anti-brick 422)
  if (commandType === 'CLEAR_TV_APP_CACHE') {
    let targetPkg =
      typeof payloadObj.package_name === 'string' && payloadObj.package_name.trim()
        ? payloadObj.package_name.trim()
        : null;
    if (!targetPkg) {
      const devRow = await app.db.queryOne<{ tv_app_package: string | null }>(
        'SELECT tv_app_package FROM devices WHERE id = ? AND tenant_id = ?',
        [params.deviceId, params.tenantId],
      );
      targetPkg =
        devRow?.tv_app_package && devRow.tv_app_package.trim()
          ? devRow.tv_app_package.trim()
          : null;
    }
    if (!targetPkg) {
      throw new BadRequestError(
        "Informe 'package_name' ou vincule um App de TV ao dispositivo antes de limpar o cache.",
        'VALIDATION_ERROR',
      );
    }

    const antiBrick = isPackageAntiBrickProtected(targetPkg, app.policy);
    if (antiBrick.protected) {
      throw new UnprocessableError(antiBrick.reason, 'ANTI_BRICK_PACKAGE_FORBIDDEN', {
        package_name: targetPkg,
      });
    }
    if (!ANDROID_PACKAGE_NAME_REGEX.test(targetPkg)) {
      throw new BadRequestError(
        `Nome de pacote Android inválido: '${targetPkg}'.`,
        'VALIDATION_ERROR',
      );
    }

    payloadObj.package_name = targetPkg;
    payloadObj.relaunch_after =
      payloadObj.relaunch_after !== undefined
        ? asBool(payloadObj.relaunch_after)
        : payloadObj.relaunch !== undefined
          ? asBool(payloadObj.relaunch)
          : true;
    if (typeof payloadObj.reason !== 'string' || !payloadObj.reason.trim()) {
      payloadObj.reason = 'Limpeza remota somente de cache do aplicativo de TV';
    }
  }

  // [v5.0.0] #25 QUARANTINE_APPS: validação anti-brick + App de TV (422), cap 100, modos REPLACE|ADD|REMOVE|CLEAR
  let quarantineStateToPersist: { enabled: boolean; packages: string[] } | null = null;
  if (commandType === 'QUARANTINE_APPS') {
    const rawModeInput =
      typeof payloadObj.mode === 'string' && payloadObj.mode.trim()
        ? payloadObj.mode.trim().toUpperCase()
        : typeof payloadObj.action === 'string' && payloadObj.action.trim()
          ? payloadObj.action.trim().toUpperCase()
          : 'REPLACE';
    const normalizedMode = rawModeInput === 'SET' ? 'REPLACE' : rawModeInput;
    if (!QUARANTINE_MODES.includes(normalizedMode as QuarantineMode)) {
      throw new BadRequestError(
        `Modo de quarentena inválido ('${rawModeInput}'). Use: ${QUARANTINE_MODES.join(', ')}.`,
        'VALIDATION_ERROR',
      );
    }
    const mode = normalizedMode as QuarantineMode;
    const enabled =
      payloadObj.enabled !== undefined
        ? asBool(payloadObj.enabled)
        : mode === 'CLEAR'
          ? false
          : true;
    const autoBlockKnownRisk =
      payloadObj.auto_block_known_risk !== undefined
        ? asBool(payloadObj.auto_block_known_risk)
        : true;

    let cleanPackages: string[] = [];
    if (mode !== 'CLEAR' && payloadObj.packages !== undefined && payloadObj.packages !== null) {
      if (!Array.isArray(payloadObj.packages)) {
        throw new BadRequestError(
          "O campo 'packages' de QUARANTINE_APPS deve ser uma lista de pacotes.",
          'VALIDATION_ERROR',
        );
      }
      const unique = new Set<string>();
      for (const item of payloadObj.packages) {
        if (typeof item !== 'string') {
          throw new BadRequestError(
            "Todos os itens de 'packages' devem ser strings.",
            'VALIDATION_ERROR',
          );
        }
        const trimmed = item.trim();
        if (trimmed) unique.add(trimmed);
      }
      cleanPackages = Array.from(unique);
      if (cleanPackages.length > 100) {
        throw new BadRequestError(
          'Limite máximo de 100 pacotes em quarentena por dispositivo excedido.',
          'VALIDATION_ERROR',
        );
      }
    }

    const devRow = await app.db.queryOne<{
      tv_app_package: string | null;
      quarantined_packages_json: string | null;
    }>(
      'SELECT tv_app_package, quarantined_packages_json FROM devices WHERE id = ? AND tenant_id = ?',
      [params.deviceId, params.tenantId],
    );
    const extraProtected = devRow?.tv_app_package ? [devRow.tv_app_package] : [];

    if (mode === 'REPLACE' || mode === 'ADD') {
      for (const pkg of cleanPackages) {
        const check = isPackageAntiBrickProtected(pkg, app.policy, extraProtected);
        if (check.protected) {
          throw new UnprocessableError(check.reason, 'ANTI_BRICK_PACKAGE_FORBIDDEN', {
            package_name: pkg,
          });
        }
      }
    }

    const currentPackages = parseJsonSafe<string[]>(devRow?.quarantined_packages_json, []);
    let effectivePackages: string[];
    if (mode === 'CLEAR') {
      effectivePackages = [];
    } else if (mode === 'REPLACE') {
      effectivePackages = cleanPackages;
    } else if (mode === 'ADD') {
      const merged = new Map<string, string>();
      for (const p of [...currentPackages, ...cleanPackages]) {
        const key = p.trim().toLowerCase();
        if (key && !merged.has(key)) merged.set(key, p.trim());
      }
      effectivePackages = Array.from(merged.values()).slice(0, 100);
    } else {
      const removeSet = new Set(cleanPackages.map((p) => p.toLowerCase()));
      effectivePackages = currentPackages.filter((p) => !removeSet.has(p.trim().toLowerCase()));
    }

    payloadObj.enabled = enabled;
    payloadObj.mode = mode;
    payloadObj.packages = cleanPackages;
    payloadObj.auto_block_known_risk = autoBlockKnownRisk;
    delete payloadObj.action;

    quarantineStateToPersist = { enabled, packages: effectivePackages };
  }

  // [v5.0.0] #26 SET_DNS_SHIELD: exige enabled booleano obrigatório e persiste imediatamente em devices
  let dnsShieldToPersist: boolean | null = null;
  if (commandType === 'SET_DNS_SHIELD') {
    if (typeof payloadObj.enabled !== 'boolean') {
      throw new BadRequestError(
        "O campo booleano obrigatório 'enabled' deve ser informado para SET_DNS_SHIELD.",
        'VALIDATION_ERROR',
      );
    }
    dnsShieldToPersist = payloadObj.enabled;
    payloadObj.dns_v4 =
      typeof payloadObj.dns_v4 === 'string' && payloadObj.dns_v4.trim()
        ? payloadObj.dns_v4.trim()
        : app.config.dnsShieldServerIpv4;
    payloadObj.dns_v4_fallback =
      typeof payloadObj.dns_v4_fallback === 'string' && payloadObj.dns_v4_fallback.trim()
        ? payloadObj.dns_v4_fallback.trim()
        : '1.1.1.1';
    payloadObj.apply_immediately =
      payloadObj.apply_immediately !== undefined ? asBool(payloadObj.apply_immediately) : true;
  }

  // [v5.0.0] #27 OPEN_ACCESSIBILITY_GUIDE: preenche defaults canônicos
  if (commandType === 'OPEN_ACCESSIBILITY_GUIDE') {
    if (typeof payloadObj.reason !== 'string' || !payloadObj.reason.trim()) {
      payloadObj.reason = 'OPERATOR_GUIDED_SETUP';
    }
    if (!Array.isArray(payloadObj.highlight_features)) {
      payloadObj.highlight_features = ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'];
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
  } else if (commandType === 'START_REMOTE_ASSIST') {
    // [v5.0.0] Acelera o heartbeat do aparelho para 5s por 5 minutos para entrega imediata do convite
    activateSupportFastPoll(params.deviceId, 300_000);
  } else if (commandType === 'OPEN_ACCESSIBILITY_GUIDE') {
    // [v5.0.0] Fast-Poll 2 min para confirmar ativação de Acessibilidade no próximo heartbeat
    activateSupportFastPoll(params.deviceId, 120_000);
  } else if (commandType === 'QUARANTINE_APPS' && quarantineStateToPersist) {
    await app.db.execute(
      `UPDATE devices
       SET quarantine_enabled = ?, quarantined_packages_json = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        quarantineStateToPersist.enabled,
        JSON.stringify(quarantineStateToPersist.packages),
        now,
        params.deviceId,
        params.tenantId,
      ],
    );
  } else if (commandType === 'SET_DNS_SHIELD' && dnsShieldToPersist !== null) {
    await app.db.execute(
      `UPDATE devices
       SET dns_shield_enabled = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [dnsShieldToPersist, now, params.deviceId, params.tenantId],
    );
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

/**
 * Helper seguro (best-effort) para propagar `SYNC_CONFIG` em tempo real às TVs.
 * - Nunca lança erro nem derruba a rota principal quando não há TVs ou em falha isolada.
 * - Deduplica `SYNC_CONFIG` ainda `PENDING` (não expirado) por dispositivo.
 */
export async function enqueueSyncConfigForDevices(
  app: AppContext,
  params: {
    tenantId: string;
    actorUserId: string | null;
    ipAddress: string;
    reason: string;
    deviceIds?: string[];
    customerId?: string;
    onlyUnlocked?: boolean;
    extraPayload?: Record<string, unknown>;
    ttlSeconds?: number;
  },
): Promise<number> {
  try {
    let effectiveActorUserId = params.actorUserId;
    if (!effectiveActorUserId) {
      const ownerRow = await app.db.queryOne<{ id: string }>(
        `SELECT id FROM users
         WHERE tenant_id = ? AND status = 'ACTIVE'
         ORDER BY CASE WHEN role = 'reseller_owner' THEN 0 ELSE 1 END, created_at ASC
         LIMIT 1`,
        [params.tenantId],
      );
      effectiveActorUserId = ownerRow?.id ?? null;
    }
    if (!effectiveActorUserId) {
      const adminRow = await app.db.queryOne<{ id: string }>(
        `SELECT id FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1`,
      );
      effectiveActorUserId = adminRow?.id ?? null;
    }
    if (!effectiveActorUserId) {
      return 0;
    }

    let targetDeviceIds: string[] = [];
    if (Array.isArray(params.deviceIds)) {
      targetDeviceIds = Array.from(
        new Set(params.deviceIds.map((id) => id.trim()).filter(Boolean)),
      );
    } else if (params.customerId) {
      const rows = params.onlyUnlocked
        ? await app.db.query<{ id: string }>(
            `SELECT id FROM devices
             WHERE tenant_id = ? AND customer_id = ? AND launcher_locked = ?`,
            [params.tenantId, params.customerId, false],
          )
        : await app.db.query<{ id: string }>(
            `SELECT id FROM devices
             WHERE tenant_id = ? AND customer_id = ?`,
            [params.tenantId, params.customerId],
          );
      targetDeviceIds = rows.map((r) => r.id);
    } else {
      const rows = await app.db.query<{ id: string }>(
        `SELECT id FROM devices
         WHERE tenant_id = ? AND online_status != 'BLOCKED'`,
        [params.tenantId],
      );
      targetDeviceIds = rows.map((r) => r.id);
    }

    if (targetDeviceIds.length === 0) {
      return 0;
    }

    const now = nowIso();
    const pendingRows = await app.db.query<{ device_id: string }>(
      `SELECT DISTINCT device_id FROM remote_commands
       WHERE tenant_id = ?
         AND command_type = 'SYNC_CONFIG'
         AND status = 'PENDING'
         AND expires_at > ?`,
      [params.tenantId, now],
    );
    const alreadyPendingIds = new Set(pendingRows.map((r) => r.device_id));

    let issuedCount = 0;
    for (const deviceId of targetDeviceIds) {
      if (alreadyPendingIds.has(deviceId)) continue;
      try {
        await issueSignedRemoteCommand(app, {
          tenantId: params.tenantId,
          deviceId,
          actorUserId: effectiveActorUserId,
          ipAddress: params.ipAddress,
          body: {
            command_type: 'SYNC_CONFIG',
            payload: {
              reason: params.reason,
              ...(params.extraPayload ?? {}),
            },
            ttl_seconds: params.ttlSeconds ?? 900,
          },
        });
        alreadyPendingIds.add(deviceId);
        issuedCount++;
      } catch {
        // Best-effort por TV: nunca interrompe os demais dispositivos nem a rota principal
      }
    }

    return issuedCount;
  } catch {
    return 0;
  }
}

export function registerCommandRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/partner/commands/catalog (lista os 27 comandos predefinidos permitidos)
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
