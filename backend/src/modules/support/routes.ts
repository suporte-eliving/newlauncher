import {
  isPackageAntiBrickProtected,
  isPackageBlockedByPolicy,
} from '../../config/security-policy.js';
import { asBool, asNumber, nowIso, parseJsonSafe, type SqlParam } from '../../db/types.js';
import { recordAuditLog, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalString,
  sendJson,
  type HttpRequestContext,
  type MiniRouter,
} from '../../shared/http.js';
import {
  authenticateDevice,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  type AuthenticatedPartner,
  type AuthenticatedUser,
} from '../auth/guard.js';
import { getDeviceCleanHistory } from '../cleaner/service.js';
import { issueSignedRemoteCommand } from '../commands/routes.js';
import { getPlatformMonetizationSettings } from '../commercial/monetization.js';
import {
  compareSemver,
  detectHardwareSpoofing,
  LATEST_FIREVPN_VERSION,
  LATEST_LAUNCHER_VERSION,
  normalizeDeviceType,
  type DeviceStorageTopApp,
  type NormalizedDiagnosticsSnapshotPayload,
} from '../diagnostics/analyzer.js';
import { activateSupportFastPoll } from '../diagnostics/fast-poll.js';
import {
  MAX_DIAGNOSTICS_REPORT_BYTES,
  persistDeviceDiagnosticsReport,
} from '../diagnostics/routes.js';
import { ensureCustomerQuickInstallCode } from '../partner/routes.js';
import { enforceVpnPackageAllowed } from '../vpn/policy.js';
import { dispatchCrmSyncEvent } from '../crm-sync/service.js';

const VALID_HELP_STATUS_FILTERS = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'ALL'] as const;
const DOWNLOADER_CODE_REGEX = /^\d{4,10}$/;

interface AutoRepairStepItem {
  step?: string;
  label?: string;
  ok?: boolean;
  detail?: string;
}

interface HelpRequestJoinedRow {
  id: string;
  tenant_id: string;
  tenant_name: string | null;
  device_id: string;
  customer_id: string | null;
  effective_customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  device_alias: string | null;
  device_model: string | null;
  online_status: string | null;
  accessibility_enabled: unknown;
  vpn_status: string | null;
  launcher_version: string | null;
  status: string;
  reason: string | null;
  auto_repair_attempted: unknown;
  auto_repair_resolved: unknown;
  auto_repair_steps_json: unknown;
  diagnostics_snapshot_id: string | null;
  resolved_by_user_id: string | null;
  resolved_note: string | null;
  created_at: string | Date;
  updated_at: string | Date;
  resolved_at: string | Date | null;
}

function sanitizeAutoRepairSteps(raw: unknown): AutoRepairStepItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AutoRepairStepItem[] = [];
  for (const item of raw.slice(0, 20)) {
    if (typeof item === 'string') {
      const clean = item.trim().slice(0, 200);
      if (clean) {
        out.push({ label: clean, ok: true });
      }
      continue;
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const step =
        typeof obj.step === 'string' && obj.step.trim()
          ? obj.step.trim().slice(0, 80)
          : undefined;
      const label =
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim().slice(0, 160)
          : undefined;
      const detail =
        typeof obj.detail === 'string' && obj.detail.trim()
          ? obj.detail.trim().slice(0, 300)
          : undefined;
      const ok = obj.ok !== undefined ? asBool(obj.ok) : undefined;
      if (step || label || detail) {
        out.push({
          ...(step !== undefined ? { step } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(ok !== undefined ? { ok } : {}),
          ...(detail !== undefined ? { detail } : {}),
        });
      }
    }
  }
  return out;
}

function formatHelpRequestRow(row: HelpRequestJoinedRow): Record<string, unknown> {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    tenant_name: row.tenant_name ?? null,
    device_id: row.device_id,
    customer_id: row.effective_customer_id ?? row.customer_id ?? null,
    customer_name: row.customer_name ?? null,
    customer_phone: row.customer_phone ?? null,
    device_alias: row.device_alias ?? null,
    device_model: row.device_model ?? null,
    online_status: row.online_status ?? 'OFFLINE',
    accessibility_enabled: asBool(row.accessibility_enabled),
    vpn_status: row.vpn_status ?? 'OFF',
    launcher_version: row.launcher_version ?? null,
    status: row.status,
    reason: row.reason ?? null,
    auto_repair_attempted: asBool(row.auto_repair_attempted),
    auto_repair_resolved: asBool(row.auto_repair_resolved),
    auto_repair_steps: parseJsonSafe<AutoRepairStepItem[]>(row.auto_repair_steps_json, []),
    diagnostics_snapshot_id: row.diagnostics_snapshot_id ?? null,
    resolved_by_user_id: row.resolved_by_user_id ?? null,
    resolved_note: row.resolved_note ?? null,
    created_at: toIsoStringSafe(row.created_at),
    updated_at: toIsoStringSafe(row.updated_at),
    resolved_at: row.resolved_at ? toIsoStringSafe(row.resolved_at) : null,
  };
}

function extractFirstName(fullName: string | null | undefined): string {
  const cleaned = String(fullName ?? '').trim();
  if (!cleaned) return 'cliente';
  const first = cleaned.split(/\s+/)[0] ?? '';
  return first || 'cliente';
}

function buildOneClickFixWhatsappMessage(params: {
  customerName: string | null;
  usedTurboConnection: boolean;
  includedUpdate: boolean;
}): string {
  const firstName = extractFirstName(params.customerName);
  const improvements: string[] = ['uma limpeza e otimização automática'];
  if (params.usedTurboConnection) {
    improvements.push('o ajuste de conexão estável');
  }
  if (params.includedUpdate) {
    improvements.push('a atualização do sistema da sua TV');
  }
  const summaryPhrase =
    improvements.length === 1
      ? improvements[0]!
      : `${improvements.slice(0, -1).join(', ')} e ${improvements[improvements.length - 1]!}`;

  return (
    `Olá ${firstName}! Acabamos de enviar ${summaryPhrase} para a sua TV. ` +
    'Deixe o aparelho ligado por cerca de 1 minuto para que tudo termine sozinho. ' +
    'Depois, abra sua TV normalmente e me avise se ficou tudo funcionando certinho.'
  );
}

function parseOptionalDownloaderCode(rawVal: unknown, fieldName: string): string | null {
  if (rawVal === null || rawVal === undefined) {
    return null;
  }
  if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (trimmed === '') {
      return null;
    }
    if (!DOWNLOADER_CODE_REGEX.test(trimmed)) {
      throw new BadRequestError(
        `O campo '${fieldName}' deve conter apenas entre 4 e 10 dígitos numéricos (ou vazio para remover).`,
        'VALIDATION_ERROR',
      );
    }
    return trimmed;
  }
  throw new BadRequestError(
    `O campo '${fieldName}' deve ser uma string numérica de 4 a 10 dígitos ou null.`,
    'VALIDATION_ERROR',
  );
}

function buildInstallKitPayload(params: {
  basePublicUrl: string;
  dbCode: string | null;
  envCode: string | null;
  fireVpnDbCode?: string | null;
  fireVpnEnvCode?: string | null;
  customerActivationCode?: string | null;
}): Record<string, unknown> {
  const normalizedBase = params.basePublicUrl.replace(/\/+$/, '');
  const shortUrl = `${normalizedBase}/tv`;
  const displayShortAddress = shortUrl.replace(/^https?:\/\//i, '');

  const fireVpnPageUrl = `${normalizedBase}/firevpn`;
  const fireVpnApkUrl = `${normalizedBase}/firevpn-apk`;
  const displayFireVpnApkAddress = fireVpnApkUrl.replace(/^https?:\/\//i, '');

  let effectiveCode: string | null = null;
  let source: 'DATABASE' | 'ENV' | 'NONE' = 'NONE';
  if (params.dbCode && params.dbCode.trim()) {
    effectiveCode = params.dbCode.trim();
    source = 'DATABASE';
  } else if (params.envCode && params.envCode.trim()) {
    effectiveCode = params.envCode.trim();
    source = 'ENV';
  }

  let effectiveFireVpnCode: string | null = null;
  let fireVpnSource: 'DATABASE' | 'ENV' | 'NONE' = 'NONE';
  if (params.fireVpnDbCode && params.fireVpnDbCode.trim()) {
    effectiveFireVpnCode = params.fireVpnDbCode.trim();
    fireVpnSource = 'DATABASE';
  } else if (params.fireVpnEnvCode && params.fireVpnEnvCode.trim()) {
    effectiveFireVpnCode = params.fireVpnEnvCode.trim();
    fireVpnSource = 'ENV';
  }

  const activationCodeSlot =
    params.customerActivationCode && params.customerActivationCode.trim()
      ? params.customerActivationCode.trim()
      : '[CODIGO_DO_CLIENTE]';

  const step2 = effectiveCode
    ? `2. Digite o código ${effectiveCode} (ou o endereço ${displayShortAddress}) e aperte Go`
    : `2. Digite o endereço ${displayShortAddress} e aperte Go`;

  const whatsappTemplate = [
    'Olá! Para instalar sua TV em 2 minutos:',
    '1. Abra o app Downloader na TV Box',
    step2,
    '3. Instale e abra o NewLauncher TV',
    `4. Digite seu código de ativação: ${activationCodeSlot}`,
  ].join('\n');

  const fireVpnStep2 = effectiveFireVpnCode
    ? `2. Digite o código ${effectiveFireVpnCode} (ou o endereço ${displayFireVpnApkAddress}) e aperte Go`
    : `2. Digite o endereço ${displayFireVpnApkAddress} e aperte Go`;

  const fireVpnWhatsappTemplate = [
    'Olá! Para instalar o NewLauncher Fire VPN no seu Amazon Fire TV Stick em 2 minutos:',
    '1. Abra o app Downloader no Fire TV Stick',
    fireVpnStep2,
    '3. Instale e abra o NewLauncher Fire VPN',
    `4. Digite seu código de ativação: ${activationCodeSlot}`,
    '5. Aceite a permissão de proteção na primeira abertura — YouTube, Netflix e Prime Video continuam na conexão normal.',
  ].join('\n');

  return {
    apk_version: LATEST_LAUNCHER_VERSION,
    short_url: shortUrl,
    apk_download_url: shortUrl,
    downloader_short_code: effectiveCode,
    downloader_short_code_source: source,
    whatsapp_template: whatsappTemplate,
    firevpn_version: LATEST_FIREVPN_VERSION,
    firevpn_page_url: fireVpnPageUrl,
    firevpn_apk_url: fireVpnApkUrl,
    firevpn_downloader_code: effectiveFireVpnCode,
    firevpn_downloader_code_source: fireVpnSource,
    firevpn_whatsapp_template: fireVpnWhatsappTemplate,
  };
}

export function registerSupportRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // 1. POST /api/v1/device/help-request — Botão "Preciso de Ajuda" (SOS na TV)
  // ===========================================================================
  router.post('/api/v1/device/help-request', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    app.rateLimiter.check(`help-req:${dev.deviceId}`, 6, 60_000);

    const rawReason = optionalString(ctx.body, 'reason');
    const reason = rawReason ? rawReason.slice(0, 500) : null;
    const autoRepairAttempted = optionalBoolean(ctx.body, 'auto_repair_attempted') ?? false;
    const autoRepairResolved = optionalBoolean(ctx.body, 'auto_repair_resolved') ?? false;
    const autoRepairSteps = sanitizeAutoRepairSteps(ctx.body.auto_repair_steps);

    let diagnosticsSnapshotId: string | null = null;
    const rawDiagReport = ctx.body.diagnostics_report;
    if (rawDiagReport && typeof rawDiagReport === 'object' && !Array.isArray(rawDiagReport)) {
      try {
        const serializedBytes = Buffer.byteLength(JSON.stringify(rawDiagReport), 'utf8');
        if (serializedBytes <= MAX_DIAGNOSTICS_REPORT_BYTES) {
          const persisted = await persistDeviceDiagnosticsReport(
            app,
            dev,
            rawDiagReport as Record<string, unknown>,
            ctx.ip,
            { defaultTriggeredBy: 'SOS_HELP_REQUEST' },
          );
          diagnosticsSnapshotId = persisted.snapshot_id;
        }
      } catch {
        // Best-effort: snapshot inválido nunca bloqueia o pedido de ajuda do cliente
        diagnosticsSnapshotId = null;
      }
    }

    const deviceRow = await app.db.queryOne<{
      id: string;
      alias: string | null;
      customer_id: string | null;
      model: string | null;
    }>(
      'SELECT id, alias, customer_id, model FROM devices WHERE id = ? AND tenant_id = ?',
      [dev.deviceId, dev.tenantId],
    );

    const now = nowIso();
    const requestId = randomId();
    const customerId = deviceRow?.customer_id ?? null;
    const alias =
      (deviceRow?.alias && deviceRow.alias.trim()) ||
      (deviceRow?.model && deviceRow.model.trim()) ||
      dev.deviceId;

    await app.db.execute(
      `INSERT INTO device_help_requests (
        id, tenant_id, device_id, customer_id, status, reason,
        auto_repair_attempted, auto_repair_resolved, auto_repair_steps_json,
        diagnostics_snapshot_id, resolved_by_user_id, resolved_note,
        created_at, updated_at, resolved_at
      ) VALUES (?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)`,
      [
        requestId,
        dev.tenantId,
        dev.deviceId,
        customerId,
        reason,
        autoRepairAttempted,
        autoRepairResolved,
        JSON.stringify(autoRepairSteps),
        diagnosticsSnapshotId,
        now,
        now,
      ],
    );

    const alertMessage = [
      reason ? `Relato da TV: ${reason}` : 'Cliente apertou o botão Preciso de Ajuda na TV.',
      autoRepairAttempted
        ? autoRepairResolved
          ? 'Auto-reparo executado na TV (indicou recuperação).'
          : 'Auto-reparo executado na TV, mas cliente solicitou suporte.'
        : null,
    ]
      .filter(Boolean)
      .join(' ');

    await upsertGroupedAlert(app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      severity: 'CRITICAL',
      category: 'SOS_HELP_REQUEST',
      fingerprint: `sos_help:${dev.deviceId}`,
      title: `Pedido de ajuda na TV (${alias})`,
      message: alertMessage,
      webhookUrl: app.config.alertWebhookUrl,
    });

    // Ativa Fast-Poll (5s por 5 minutos) para atendimento instantâneo pelo suporte
    activateSupportFastPoll(dev.deviceId, 300_000);

    if (customerId) {
      void dispatchCrmSyncEvent(app, {
        tenantId: dev.tenantId,
        event: 'device.status_changed',
        customerId,
        deviceEvent: {
          device_id: dev.deviceId,
          sos: true,
          reason,
        },
      });
    }

    sendJson(ctx.res, 201, {
      id: requestId,
      device_id: dev.deviceId,
      customer_id: customerId,
      status: 'OPEN',
      diagnostics_snapshot_id: diagnosticsSnapshotId,
      fast_poll_active: true,
      support_message:
        'Seu pedido de ajuda chegou ao suporte! Nossa equipe já recebeu o alerta da sua TV.',
      created_at: now,
    });
  });

  // ===========================================================================
  // 2. GET /api/v1/{partner|master}/help-requests
  // ===========================================================================
  const handleListHelpRequests = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner },
  ) => {
    const rawStatus = ctx.query.get('status')?.trim().toUpperCase() || '';
    if (
      rawStatus &&
      !VALID_HELP_STATUS_FILTERS.includes(rawStatus as (typeof VALID_HELP_STATUS_FILTERS)[number])
    ) {
      throw new BadRequestError(
        `Filtro 'status' inválido. Use: ${VALID_HELP_STATUS_FILTERS.join(', ')}.`,
        'VALIDATION_ERROR',
      );
    }

    const clauses: string[] = [];
    const params: SqlParam[] = [];

    let countTenantId: string | null = null;
    if (scope.isMaster) {
      const tenantFilter = ctx.query.get('tenant_id')?.trim();
      if (tenantFilter) {
        clauses.push('hr.tenant_id = ?');
        params.push(tenantFilter);
        countTenantId = tenantFilter;
      }
    } else {
      clauses.push('hr.tenant_id = ?');
      params.push(scope.partner!.tenantId);
      countTenantId = scope.partner!.tenantId;
    }

    if (!rawStatus) {
      clauses.push("hr.status IN ('OPEN', 'IN_PROGRESS')");
    } else if (rawStatus !== 'ALL') {
      clauses.push('hr.status = ?');
      params.push(rawStatus);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await app.db.query<HelpRequestJoinedRow>(
      `SELECT hr.id, hr.tenant_id, hr.device_id, hr.customer_id, hr.status, hr.reason,
              hr.auto_repair_attempted, hr.auto_repair_resolved, hr.auto_repair_steps_json,
              hr.diagnostics_snapshot_id, hr.resolved_by_user_id, hr.resolved_note,
              hr.created_at, hr.updated_at, hr.resolved_at,
              t.name AS tenant_name,
              d.alias AS device_alias,
              d.model AS device_model,
              d.online_status,
              d.accessibility_enabled,
              d.vpn_status,
              d.launcher_version,
              COALESCE(hr.customer_id, d.customer_id) AS effective_customer_id,
              c.name AS customer_name,
              c.phone AS customer_phone
       FROM device_help_requests hr
       JOIN devices d ON d.id = hr.device_id
       JOIN tenants t ON t.id = hr.tenant_id
       LEFT JOIN customers c ON c.id = COALESCE(hr.customer_id, d.customer_id)
       ${whereSql}
       ORDER BY hr.created_at DESC
       LIMIT 200`,
      params,
    );

    const countRows = await app.db.query<{ status: string; cnt: number }>(
      countTenantId
        ? `SELECT status, COUNT(*) AS cnt
           FROM device_help_requests
           WHERE tenant_id = ? AND status IN ('OPEN', 'IN_PROGRESS')
           GROUP BY status`
        : `SELECT status, COUNT(*) AS cnt
           FROM device_help_requests
           WHERE status IN ('OPEN', 'IN_PROGRESS')
           GROUP BY status`,
      countTenantId ? [countTenantId] : [],
    );

    let openCount = 0;
    let inProgressCount = 0;
    for (const r of countRows) {
      if (r.status === 'OPEN') openCount = asNumber(r.cnt, 0);
      if (r.status === 'IN_PROGRESS') inProgressCount = asNumber(r.cnt, 0);
    }

    sendJson(
      ctx.res,
      200,
      rows.map(formatHelpRequestRow),
      {
        total: rows.length,
        open_count: openCount,
        in_progress_count: inProgressCount,
      },
    );
  };

  router.get('/api/v1/partner/help-requests', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleListHelpRequests(ctx, { isMaster: false, partner });
  });

  router.get('/api/v1/master/help-requests', async (ctx) => {
    await requireMaster(app, ctx);
    await handleListHelpRequests(ctx, { isMaster: true });
  });

  // ===========================================================================
  // 3. POST /api/v1/{partner|master}/help-requests/:id/resolve
  // ===========================================================================
  const handleResolveHelpRequest = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const id = ctx.params.id!;
    let existing: Record<string, unknown>;
    let tenantId: string;
    let actor: AuthenticatedUser;

    if (scope.isMaster) {
      actor = scope.master!;
      const row = await app.db.queryOne<Record<string, unknown>>(
        'SELECT * FROM device_help_requests WHERE id = ?',
        [id],
      );
      if (!row) {
        throw new NotFoundError('Pedido de ajuda não encontrado.');
      }
      existing = row;
      tenantId = String(row.tenant_id);
    } else {
      const partner = scope.partner!;
      actor = partner;
      existing = await findTenantResourceOr404<Record<string, unknown>>(
        app.db,
        'device_help_requests',
        id,
        partner,
        ctx.ip,
        'Pedido de ajuda não encontrado.',
      );
      tenantId = partner.tenantId;
    }

    const rawNote = optionalString(ctx.body, 'resolved_note');
    const resolvedNote = rawNote ? rawNote.slice(0, 500) : null;
    const now = nowIso();
    const deviceId = String(existing.device_id);

    await app.db.execute(
      `UPDATE device_help_requests
       SET status = 'RESOLVED',
           resolved_by_user_id = ?,
           resolved_note = ?,
           resolved_at = ?,
           updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [actor.id, resolvedNote, now, now, id, tenantId],
    );

    // Resolve alertas SOS abertos para este dispositivo
    await app.db.execute(
      `UPDATE alerts
       SET status = 'RESOLVED'
       WHERE tenant_id = ? AND device_id = ? AND category = 'SOS_HELP_REQUEST' AND status != 'RESOLVED'`,
      [tenantId, deviceId],
    );

    await recordAuditLog(app.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      targetTenantId: tenantId,
      action: scope.isMaster ? 'MASTER_RESOLVE_HELP_REQUEST' : 'PARTNER_RESOLVE_HELP_REQUEST',
      entityType: 'device_help_request',
      entityId: id,
      justification:
        resolvedNote ??
        String(ctx.headers['x-audit-justification'] ?? 'Resolução de pedido de ajuda da TV Box'),
      ipAddress: ctx.ip,
      before: { status: existing.status },
      after: { status: 'RESOLVED', resolved_note: resolvedNote },
    });

    const updated = await app.db.queryOne<HelpRequestJoinedRow>(
      `SELECT hr.id, hr.tenant_id, hr.device_id, hr.customer_id, hr.status, hr.reason,
              hr.auto_repair_attempted, hr.auto_repair_resolved, hr.auto_repair_steps_json,
              hr.diagnostics_snapshot_id, hr.resolved_by_user_id, hr.resolved_note,
              hr.created_at, hr.updated_at, hr.resolved_at,
              t.name AS tenant_name,
              d.alias AS device_alias,
              d.model AS device_model,
              d.online_status,
              d.accessibility_enabled,
              d.vpn_status,
              d.launcher_version,
              COALESCE(hr.customer_id, d.customer_id) AS effective_customer_id,
              c.name AS customer_name,
              c.phone AS customer_phone
       FROM device_help_requests hr
       JOIN devices d ON d.id = hr.device_id
       JOIN tenants t ON t.id = hr.tenant_id
       LEFT JOIN customers c ON c.id = COALESCE(hr.customer_id, d.customer_id)
       WHERE hr.id = ? AND hr.tenant_id = ?`,
      [id, tenantId],
    );

    const resolvedCustomerId =
      updated?.effective_customer_id ??
      updated?.customer_id ??
      (typeof existing.customer_id === 'string' && existing.customer_id.trim()
        ? existing.customer_id.trim()
        : null);
    if (resolvedCustomerId) {
      void dispatchCrmSyncEvent(app, {
        tenantId,
        event: 'device.status_changed',
        customerId: resolvedCustomerId,
        deviceEvent: {
          device_id: deviceId,
          sos: false,
          reason: 'SOS resolvido no NewLauncher',
        },
      });
    }

    sendJson(ctx.res, 200, updated ? formatHelpRequestRow(updated) : null);
  };

  router.post('/api/v1/partner/help-requests/:id/resolve', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleResolveHelpRequest(ctx, { isMaster: false, partner });
  });

  router.post('/api/v1/master/help-requests/:id/resolve', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleResolveHelpRequest(ctx, { isMaster: true, master });
  });

  // ===========================================================================
  // 4. POST /api/v1/{partner|master}/devices/:id/one-click-fix
  // ===========================================================================
  const handleOneClickFix = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const deviceId = ctx.params.id!;
    let device: Record<string, unknown>;
    let tenantId: string;
    let actor: AuthenticatedUser;

    if (scope.isMaster) {
      actor = scope.master!;
      const row = await app.db.queryOne<Record<string, unknown>>(
        'SELECT * FROM devices WHERE id = ?',
        [deviceId],
      );
      if (!row) {
        throw new NotFoundError('Dispositivo não encontrado.');
      }
      device = row;
      tenantId = String(row.tenant_id);
    } else {
      const partner = scope.partner!;
      actor = partner;
      device = await findTenantResourceOr404<Record<string, unknown>>(
        app.db,
        'devices',
        deviceId,
        partner,
        ctx.ip,
        'Dispositivo não encontrado.',
      );
      tenantId = partner.tenantId;
    }

    const includeLauncherUpdate = optionalBoolean(ctx.body, 'include_launcher_update') ?? false;
    const forceVpn = optionalBoolean(ctx.body, 'force_vpn') ?? false;
    const now = nowIso();

    const [cleanHistory, latestSnapshotRow, customerRow, pendingCommandRows] = await Promise.all([
      getDeviceCleanHistory(app.db, deviceId, tenantId),
      app.db.queryOne<{ payload_json: unknown }>(
        `SELECT payload_json
         FROM device_diagnostic_snapshots
         WHERE tenant_id = ? AND device_id = ?
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, deviceId],
      ),
      typeof device.customer_id === 'string' && device.customer_id
        ? app.db.queryOne<{ name: string | null; phone: string | null }>(
            'SELECT name, phone FROM customers WHERE id = ? AND tenant_id = ?',
            [device.customer_id, tenantId],
          )
        : Promise.resolve(null),
      app.db.query<{ command_type: string }>(
        `SELECT command_type
         FROM remote_commands
         WHERE tenant_id = ? AND device_id = ? AND status = 'PENDING' AND expires_at > ?`,
        [tenantId, deviceId, now],
      ),
    ]);

    const alreadyPending = new Set(
      pendingCommandRows.map((r) => String(r.command_type ?? '').toUpperCase()),
    );

    const latestSnap = latestSnapshotRow
      ? parseJsonSafe<NormalizedDiagnosticsSnapshotPayload | null>(latestSnapshotRow.payload_json, null)
      : null;

    const rawTvPkg =
      (typeof device.tv_app_package === 'string' && device.tv_app_package.trim()) ||
      (latestSnap?.tv_app_package && latestSnap.tv_app_package.trim()) ||
      null;
    const tvPkg = rawTvPkg ? rawTvPkg.trim() : null;

    const snapTopApps = Array.isArray(latestSnap?.storage_top_apps) ? latestSnap.storage_top_apps : [];
    const devTopApps = parseJsonSafe<DeviceStorageTopApp[]>(device.storage_top_apps_json, []);
    const storageTopApps = snapTopApps.length > 0 ? snapTopApps : devTopApps;

    let tvCacheMb = 0;
    for (const item of storageTopApps) {
      const matchesPkg =
        tvPkg && item.package_name.toLowerCase() === tvPkg.toLowerCase();
      if (matchesPkg || item.is_tv_app === true) {
        if (typeof item.cache_mb === 'number' && Number.isFinite(item.cache_mb)) {
          tvCacheMb = Math.max(tvCacheMb, item.cache_mb);
        }
      }
    }

    const selfHealEvents = asNumber(latestSnap?.tv_app_self_heal_events, 0);
    const cleanStatus = cleanHistory.health_status;
    const remainingRiskCount = cleanHistory.latest_report?.remaining_risk_packages?.length ?? 0;

    const storageTotalMb =
      latestSnap?.storage_total_mb ??
      (device.storage_total_mb !== null && device.storage_total_mb !== undefined
        ? asNumber(device.storage_total_mb, 0) || null
        : null);
    const storageFreeMb =
      latestSnap?.storage_free_mb ??
      (device.storage_free_mb !== null && device.storage_free_mb !== undefined
        ? asNumber(device.storage_free_mb, 0)
        : null);
    const { storage_spoofed: storageSpoofed } = detectHardwareSpoofing({
      abi: (device.abi as string | null) ?? null,
      apiLevel:
        latestSnap?.api_level ??
        (device.api_level !== null && device.api_level !== undefined
          ? asNumber(device.api_level, 0) || null
          : null),
      ramTotalMb:
        latestSnap?.ram_total_mb ??
        (device.ram_mb !== null && device.ram_mb !== undefined
          ? asNumber(device.ram_mb, 0) || null
          : null),
      storageTotalMb,
      snapshotRamSpoofed: latestSnap?.ram_spoofed,
      snapshotStorageSpoofed: latestSnap?.storage_spoofed,
    });
    const lowStorage = !storageSpoofed && storageFreeMb !== null && storageFreeMb < 300;

    const dnsShieldEnabled = asBool(device.dns_shield_enabled);
    const quarantineEnabled = asBool(device.quarantine_enabled);
    const vpnStatus = String(device.vpn_status ?? 'OFF').toUpperCase();
    const ispBlocked = Boolean(
      latestSnap?.isp_block_probe?.dns_hijack_suspected ||
        latestSnap?.isp_block_probe?.direct_tv_ok === false ||
        latestSnap?.tv_endpoint_ok === false ||
        asBool(device.direct_ok) === false,
    );

    const isFireStickDevice = normalizeDeviceType(device.device_type) === 'FIRESTICK_VPN_ONLY';
    const targetLatestVersion = isFireStickDevice
      ? LATEST_FIREVPN_VERSION
      : LATEST_LAUNCHER_VERSION;
    const currentVersion =
      latestSnap?.launcher_version ??
      (typeof device.launcher_version === 'string' && device.launcher_version.trim()
        ? device.launcher_version.trim()
        : null);
    const deviceVersionOutdated = Boolean(
      currentVersion && compareSemver(currentVersion, targetLatestVersion) < 0,
    );

    const actionsSummary: string[] = [];
    const commandsIssued: Array<{ id: string; command_type: string; label: string }> = [];

    const enqueueIfNotPending = async (
      commandType: string,
      label: string,
      summaryText: string,
      payload: Record<string, unknown>,
    ): Promise<boolean> => {
      if (alreadyPending.has(commandType)) {
        return false;
      }
      const cmd = await issueSignedRemoteCommand(app, {
        tenantId,
        deviceId,
        actorUserId: actor.id,
        ipAddress: ctx.ip,
        body: {
          command_type: commandType,
          payload,
          ttl_seconds: 900,
        },
      });
      alreadyPending.add(commandType);
      commandsIssued.push({
        id: String(cmd.id),
        command_type: commandType,
        label,
      });
      actionsSummary.push(summaryText);
      return true;
    };

    // 1. CLEAR_TV_APP_CACHE (P0: somente cache, nunca dados/login; nunca em anti-brick)
    if (
      tvPkg &&
      !isPackageAntiBrickProtected(tvPkg, app.policy).protected &&
      (tvCacheMb >= 100 || selfHealEvents >= 1 || cleanStatus === 'UNKNOWN')
    ) {
      await enqueueIfNotPending(
        'CLEAR_TV_APP_CACHE',
        'Limpar memória temporária do app de TV',
        'Limpeza rápida do aplicativo de TV sem apagar o login do cliente',
        {
          package_name: tvPkg,
          relaunch_after: true,
          reason: 'Otimização 1-clique: limpeza segura somente de cache do app de TV',
        },
      );
    }

    // 2. RUN_DEVICE_CLEAN
    if (
      remainingRiskCount > 0 ||
      cleanStatus === 'ATTENTION' ||
      cleanStatus === 'FIRMWARE_RISK' ||
      cleanStatus === 'UNKNOWN' ||
      lowStorage ||
      tvCacheMb >= 200
    ) {
      await enqueueIfNotPending(
        'RUN_DEVICE_CLEAN',
        'Limpeza geral e remoção de travamentos',
        'Limpeza automática de arquivos antigos e aplicativos indesejados',
        {
          mode: 'FAST',
          reason: 'Otimização 1-clique iniciada pelo suporte',
        },
      );
    }

    // 3. SET_DNS_SHIELD
    if (!dnsShieldEnabled) {
      await enqueueIfNotPending(
        'SET_DNS_SHIELD',
        'Ativar proteção contra anúncios e vírus',
        'Proteção automática de rede contra aplicativos maliciosos ativada',
        {
          enabled: true,
        },
      );
    }

    // 4. QUARANTINE_APPS (filtrando anti-brick e tvPkg para nunca disparar 422)
    if (!quarantineEnabled) {
      const existingQuarantined = parseJsonSafe<string[]>(device.quarantined_packages_json, []);
      const safePackages = existingQuarantined.filter(
        (pkg) =>
          typeof pkg === 'string' &&
          pkg.trim() !== '' &&
          !isPackageAntiBrickProtected(pkg, app.policy, tvPkg ? [tvPkg] : []).protected,
      );
      await enqueueIfNotPending(
        'QUARANTINE_APPS',
        'Ativar bloqueio automático de aplicativos ruins',
        'Bloqueio automático de aplicativos indesejados ativado',
        {
          enabled: true,
          mode: 'REPLACE',
          auto_block_known_risk: true,
          packages: safePackages,
        },
      );
    }

    // 5. ENABLE_TV_VPN (se force_vpn ou bloqueio ISP/direct_ok=false, pulando graciosamente se pacote protegido P0)
    let usedTurboConnection = false;
    if ((forceVpn || ispBlocked) && vpnStatus !== 'ACTIVE' && tvPkg && !alreadyPending.has('ENABLE_TV_VPN')) {
      const policyBlock = isPackageBlockedByPolicy(tvPkg, app.policy);
      if (!policyBlock.blocked) {
        try {
          await enforceVpnPackageAllowed(app, app.db, {
            packageName: tvPkg,
            tenantId,
            actorUserId: actor.id,
            deviceId,
            ipAddress: ctx.ip,
            contextAction: 'ONE_CLICK_FIX_ENABLE_TV_VPN',
          });
          const issued = await enqueueIfNotPending(
            'ENABLE_TV_VPN',
            'Ligar Modo Turbo de conexão',
            'Modo Turbo de conexão acionado para contornar instabilidade da operadora',
            {
              package_name: tvPkg,
              reason: forceVpn ? 'ONE_CLICK_FIX_FORCE_TURBO' : 'ONE_CLICK_FIX_ISP_RECOVERY',
            },
          );
          if (issued) {
            usedTurboConnection = true;
          }
        } catch {
          // Pula graciosamente se pacote foi adicionado à lista protegida no banco (P0)
        }
      }
    }

    // 6. INSTALL_APK_REMOTE (atualização do launcher ou Fire VPN, somente se solicitada e desatualizada)
    let includedUpdate = false;
    if (includeLauncherUpdate && deviceVersionOutdated) {
      const issued = await enqueueIfNotPending(
        'INSTALL_APK_REMOTE',
        `Atualizar sistema da TV para v${targetLatestVersion}`,
        `Atualização do aplicativo principal para a versão ${targetLatestVersion} enviada`,
        {
          update_launcher_self: true,
          ...(isFireStickDevice ? { update_firevpn_self: true } : {}),
          auto_open: true,
        },
      );
      if (issued) {
        includedUpdate = true;
      }
    }

    // 7. COLLECT_DIAGNOSTICS — SEMPRE (se não PENDING)
    await enqueueIfNotPending(
      'COLLECT_DIAGNOSTICS',
      'Atualizar Raio-X completo da TV',
      'Verificação completa enviada para confirmar que tudo voltou ao normal',
      {
        include_speedtest: true,
        triggered_by: 'ONE_CLICK_FIX',
      },
    );

    // 8. SEMPRE ativa Fast-Poll (5s por 3 min)
    activateSupportFastPoll(deviceId, 180_000);

    // Move pedidos SOS abertos deste aparelho para IN_PROGRESS
    const movedRes = await app.db.execute(
      `UPDATE device_help_requests
       SET status = 'IN_PROGRESS', updated_at = ?
       WHERE tenant_id = ? AND device_id = ? AND status = 'OPEN'`,
      [now, tenantId, deviceId],
    );

    if (actionsSummary.length === 0) {
      actionsSummary.push('Todos os ajustes necessários já estavam em andamento nesta TV');
    }

    const whatsappMessage = buildOneClickFixWhatsappMessage({
      customerName: customerRow?.name ?? null,
      usedTurboConnection,
      includedUpdate,
    });

    await recordAuditLog(app.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      targetTenantId: tenantId,
      action: scope.isMaster ? 'MASTER_ONE_CLICK_FIX' : 'PARTNER_ONE_CLICK_FIX',
      entityType: 'device',
      entityId: deviceId,
      justification: String(
        ctx.headers['x-audit-justification'] ??
          'Execução do botão Consertar TV Agora (1 Clique)',
      ),
      ipAddress: ctx.ip,
      after: {
        commands_issued: commandsIssued.map((c) => c.command_type),
        help_requests_moved_to_in_progress: movedRes.changes,
        include_launcher_update: includeLauncherUpdate,
        force_vpn: forceVpn,
      },
    });

    sendJson(ctx.res, 200, {
      ok: true,
      device_id: deviceId,
      device_alias: (device.alias as string | null) ?? null,
      customer_name: customerRow?.name ?? null,
      customer_phone: customerRow?.phone ?? null,
      actions_summary: actionsSummary,
      commands_issued: commandsIssued,
      help_requests_moved_to_in_progress: movedRes.changes,
      fast_poll_active: true,
      device_version_outdated: deviceVersionOutdated,
      current_version: currentVersion,
      latest_version: targetLatestVersion,
      whatsapp_message: whatsappMessage,
    });
  };

  router.post('/api/v1/partner/devices/:id/one-click-fix', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleOneClickFix(ctx, { isMaster: false, partner });
  });

  router.post('/api/v1/master/devices/:id/one-click-fix', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleOneClickFix(ctx, { isMaster: true, master });
  });

  // ===========================================================================
  // 5. GET /api/v1/{partner|master}/install-kit & PATCH /api/v1/master/install-kit
  // ===========================================================================
  router.get('/api/v1/partner/install-kit', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const settings = await getPlatformMonetizationSettings(app.db);

    let customerActivationCode: string | null = null;
    const customerId = ctx.query.get('customer_id')?.trim();
    if (customerId) {
      const customerRow = await findTenantResourceOr404<Record<string, unknown>>(
        app.db,
        'customers',
        customerId,
        partner,
        ctx.ip,
        'Cliente não encontrado.',
      );
      customerActivationCode = await ensureCustomerQuickInstallCode(
        app.db,
        partner.tenantId,
        customerId,
        customerRow.quick_install_code,
      );
    }

    sendJson(
      ctx.res,
      200,
      buildInstallKitPayload({
        basePublicUrl: app.config.publicApiBaseUrl,
        dbCode: settings.downloader_short_code,
        envCode: app.config.downloaderShortCode,
        fireVpnDbCode: settings.firevpn_downloader_code,
        fireVpnEnvCode: app.config.fireVpnDownloaderCode,
        customerActivationCode,
      }),
    );
  });

  router.get('/api/v1/master/install-kit', async (ctx) => {
    await requireMaster(app, ctx);
    const settings = await getPlatformMonetizationSettings(app.db);

    sendJson(
      ctx.res,
      200,
      buildInstallKitPayload({
        basePublicUrl: app.config.publicApiBaseUrl,
        dbCode: settings.downloader_short_code,
        envCode: app.config.downloaderShortCode,
        fireVpnDbCode: settings.firevpn_downloader_code,
        fireVpnEnvCode: app.config.fireVpnDownloaderCode,
      }),
    );
  });

  router.patch('/api/v1/master/install-kit', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const current = await getPlatformMonetizationSettings(app.db);

    const hasLauncherCode = Object.prototype.hasOwnProperty.call(
      ctx.body,
      'downloader_short_code',
    );
    const hasFireVpnCode = Object.prototype.hasOwnProperty.call(
      ctx.body,
      'firevpn_downloader_code',
    );

    if (!hasLauncherCode && !hasFireVpnCode) {
      throw new BadRequestError(
        "Informe 'downloader_short_code' e/ou 'firevpn_downloader_code' para atualizar o Kit de Instalação.",
        'VALIDATION_ERROR',
      );
    }

    const nextCode = hasLauncherCode
      ? parseOptionalDownloaderCode(ctx.body.downloader_short_code, 'downloader_short_code')
      : current.downloader_short_code;
    const nextFireVpnCode = hasFireVpnCode
      ? parseOptionalDownloaderCode(ctx.body.firevpn_downloader_code, 'firevpn_downloader_code')
      : current.firevpn_downloader_code;

    const now = nowIso();
    await app.db.execute(
      `UPDATE platform_monetization_settings
       SET downloader_short_code = ?,
           firevpn_downloader_code = ?,
           updated_at = ?
       WHERE id = 'default'`,
      [nextCode, nextFireVpnCode, now],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: null,
      action: 'MASTER_UPDATE_INSTALL_KIT',
      entityType: 'platform_monetization_settings',
      entityId: 'default',
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Atualização do código numérico curto do Downloader (TV Box / Fire VPN)',
        ),
      ipAddress: ctx.ip,
      before: {
        downloader_short_code: current.downloader_short_code,
        firevpn_downloader_code: current.firevpn_downloader_code,
      },
      after: {
        downloader_short_code: nextCode,
        firevpn_downloader_code: nextFireVpnCode,
      },
    });

    sendJson(
      ctx.res,
      200,
      buildInstallKitPayload({
        basePublicUrl: app.config.publicApiBaseUrl,
        dbCode: nextCode,
        envCode: app.config.downloaderShortCode,
        fireVpnDbCode: nextFireVpnCode,
        fireVpnEnvCode: app.config.fireVpnDownloaderCode,
      }),
    );
  });
}
