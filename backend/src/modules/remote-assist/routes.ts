import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, asNumber, nowIso } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  randomId,
  randomToken,
  sha256Hex,
  timingSafeEqualHex,
  toEpochMsSafe,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalInt,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type HttpRequestContext,
  type MiniRouter,
} from '../../shared/http.js';
import { logStructured } from '../../shared/logger.js';
import {
  authenticateDevice,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
  type AuthenticatedDevice,
  type AuthenticatedPartner,
  type AuthenticatedUser,
} from '../auth/guard.js';
import { issueSignedRemoteCommand } from '../commands/routes.js';
import {
  isValidJpegMagicBytes,
  REMOTE_ASSIST_CONSENT_TIMEOUT_MS,
  REMOTE_ASSIST_INACTIVITY_TIMEOUT_MS,
  REMOTE_ASSIST_MAX_FRAME_BYTES,
  REMOTE_ASSIST_MAX_GLOBAL_SESSIONS,
  REMOTE_ASSIST_MAX_TENANT_SESSIONS,
  REMOTE_ASSIST_MAX_TTL_SECONDS,
  REMOTE_ASSIST_MAX_WAIT_MS,
  REMOTE_ASSIST_MIN_TTL_SECONDS,
  validateRemoteAssistInputPayload,
  type RemoteAssistMode,
  type RemoteAssistSessionStatus,
} from './hub.js';

export interface RemoteAssistSessionRow {
  id: string;
  tenant_id: string;
  device_id: string;
  created_by_user_id: string;
  session_token_hash: string;
  status: RemoteAssistSessionStatus;
  mode: RemoteAssistMode;
  control_capable: unknown;
  expires_at: string | Date;
  last_device_ping_at: string | Date | null;
  last_operator_ping_at: string | Date | null;
  started_at: string | Date | null;
  ended_at: string | Date | null;
  end_reason: string | null;
  created_at: string | Date;
}

export function isOpenStatus(status: string): boolean {
  return status === 'PENDING_CONSENT' || status === 'ACTIVE';
}

function parseHeaderInt(val: string | string[] | undefined): number | null {
  const raw = Array.isArray(val) ? val[0] : val;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

async function emitStopRemoteAssistSafe(
  app: AppContext,
  session: RemoteAssistSessionRow,
  reason: 'OPERATOR_STOPPED' | 'EXPIRED' | 'IDLE_TIMEOUT' | 'SUPERSEDED',
  actorUserId: string,
  ipAddress: string,
): Promise<void> {
  try {
    await issueSignedRemoteCommand(app, {
      tenantId: session.tenant_id,
      deviceId: session.device_id,
      actorUserId,
      ipAddress,
      allowInternalRemoteAssist: true,
      body: {
        command_type: 'STOP_REMOTE_ASSIST',
        payload: {
          session_id: session.id,
          reason,
        },
        ttl_seconds: 300,
      },
    });
  } catch {
    // Best-effort: o encerramento da sessão no servidor + HTTP 410 já bloqueia frames imediatamente
  }
}

export async function terminateSessionRow(
  app: AppContext,
  session: RemoteAssistSessionRow,
  nextStatus: 'ENDED' | 'EXPIRED' | 'DENIED',
  endReason: string,
  opts: {
    nowMs?: number;
    notifyDeviceReason?: 'OPERATOR_STOPPED' | 'EXPIRED' | 'IDLE_TIMEOUT' | 'SUPERSEDED' | null;
    actorUserId?: string;
    ipAddress?: string;
  } = {},
): Promise<RemoteAssistSessionRow> {
  const now = new Date(opts.nowMs ?? Date.now()).toISOString();

  await app.db.execute(
    `UPDATE remote_assist_sessions
     SET status = ?, ended_at = COALESCE(ended_at, ?), end_reason = COALESCE(end_reason, ?)
     WHERE id = ? AND tenant_id = ? AND status IN ('PENDING_CONSENT', 'ACTIVE')`,
    [nextStatus, now, endReason, session.id, session.tenant_id],
  );

  app.remoteAssistHub.closeSession(session.id, endReason);

  if (opts.notifyDeviceReason) {
    await emitStopRemoteAssistSafe(
      app,
      session,
      opts.notifyDeviceReason,
      opts.actorUserId ?? session.created_by_user_id,
      opts.ipAddress ?? '127.0.0.1',
    );
  }

  return {
    ...session,
    status: nextStatus,
    ended_at: session.ended_at ?? now,
    end_reason: session.end_reason ?? endReason,
  };
}

/**
 * Avalia TTL (15 min), timeout de consentimento (90 s) e inatividade (2 min) de uma sessão.
 * Se vencida, encerra no banco, limpa Buffer JPEG da RAM e retorna o registro atualizado.
 */
export async function evaluateSessionLifecycle(
  app: AppContext,
  session: RemoteAssistSessionRow,
  nowMs = Date.now(),
  ipAddress = '127.0.0.1',
): Promise<RemoteAssistSessionRow> {
  if (!isOpenStatus(session.status)) {
    app.remoteAssistHub.closeSession(session.id, session.end_reason ?? session.status);
    return session;
  }

  const expiresMs = toEpochMsSafe(session.expires_at, 0);
  if (expiresMs > 0 && expiresMs <= nowMs) {
    return terminateSessionRow(app, session, 'EXPIRED', 'EXPIRED', {
      nowMs,
      notifyDeviceReason: 'EXPIRED',
      ipAddress,
    });
  }

  const createdMs = toEpochMsSafe(session.created_at, nowMs);
  if (session.status === 'PENDING_CONSENT' && nowMs - createdMs > REMOTE_ASSIST_CONSENT_TIMEOUT_MS) {
    return terminateSessionRow(app, session, 'EXPIRED', 'CONSENT_TIMEOUT', {
      nowMs,
      notifyDeviceReason: 'EXPIRED',
      ipAddress,
    });
  }

  if (session.status === 'ACTIVE') {
    const runtime = app.remoteAssistHub.getRuntimeMeta(session.id);
    const startedMs = toEpochMsSafe(session.started_at, createdMs);
    const dbOpMs = session.last_operator_ping_at
      ? toEpochMsSafe(session.last_operator_ping_at, 0)
      : 0;
    const dbDevMs = session.last_device_ping_at
      ? toEpochMsSafe(session.last_device_ping_at, 0)
      : 0;
    const lastOperatorMs = Math.max(dbOpMs, runtime?.last_operator_ping_ms ?? 0, startedMs);
    const lastDeviceMs = Math.max(dbDevMs, runtime?.last_device_ping_ms ?? 0, startedMs);

    if (
      nowMs - lastOperatorMs > REMOTE_ASSIST_INACTIVITY_TIMEOUT_MS ||
      nowMs - lastDeviceMs > REMOTE_ASSIST_INACTIVITY_TIMEOUT_MS
    ) {
      return terminateSessionRow(app, session, 'ENDED', 'IDLE_TIMEOUT', {
        nowMs,
        notifyDeviceReason: 'IDLE_TIMEOUT',
        ipAddress,
      });
    }
  }

  return session;
}

/**
 * Varredura periódica (15s `.unref()` em `app.ts`) para expirar sessões ociosas/vencidas
 * e liberar qualquer Buffer JPEG da RAM.
 */
export async function sweepExpiredRemoteAssistSessions(
  app: AppContext,
  nowMs = Date.now(),
): Promise<number> {
  return runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
    const openRows = await app.db.query<RemoteAssistSessionRow>(
      `SELECT * FROM remote_assist_sessions
       WHERE status IN ('PENDING_CONSENT', 'ACTIVE')`,
    );

    let closedCount = 0;
    for (const row of openRows) {
      const updated = await evaluateSessionLifecycle(app, row, nowMs, '127.0.0.1');
      if (!isOpenStatus(updated.status)) {
        closedCount += 1;
      }
    }
    return closedCount;
  });
}

function formatSessionStatusForOperator(
  app: AppContext,
  session: RemoteAssistSessionRow,
): Record<string, unknown> {
  const runtime = app.remoteAssistHub.getRuntimeMeta(session.id);
  const lastDeviceMs = Math.max(
    session.last_device_ping_at ? toEpochMsSafe(session.last_device_ping_at, 0) : 0,
    runtime?.last_device_ping_ms ?? 0,
  );
  const lastOperatorMs = Math.max(
    session.last_operator_ping_at ? toEpochMsSafe(session.last_operator_ping_at, 0) : 0,
    runtime?.last_operator_ping_ms ?? 0,
  );

  return {
    id: session.id,
    session_id: session.id,
    device_id: session.device_id,
    status: session.status,
    mode: session.mode,
    control_capable: asBool(session.control_capable),
    has_frame: runtime?.has_frame ?? false,
    frame_seq: runtime?.frame_seq ?? 0,
    frame_width: runtime?.frame_width ?? null,
    frame_height: runtime?.frame_height ?? null,
    frame_updated_at: runtime?.frame_updated_at ?? null,
    started_at: session.started_at ? toIsoStringSafe(session.started_at) : null,
    ended_at: session.ended_at ? toIsoStringSafe(session.ended_at) : null,
    end_reason: session.end_reason ?? null,
    expires_at: toIsoStringSafe(session.expires_at),
    last_device_ping_at: lastDeviceMs > 0 ? new Date(lastDeviceMs).toISOString() : null,
    last_operator_ping_at: lastOperatorMs > 0 ? new Date(lastOperatorMs).toISOString() : null,
    created_at: toIsoStringSafe(session.created_at),
  };
}

async function resolveOperatorDeviceAndSession(
  app: AppContext,
  ctx: HttpRequestContext,
  scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  requireSession: boolean,
): Promise<{
  device: Record<string, unknown>;
  tenantId: string;
  actor: AuthenticatedUser;
  session: RemoteAssistSessionRow | null;
}> {
  const deviceId = ctx.params.id!;
  let device: Record<string, unknown>;
  let tenantId: string;
  let actor: AuthenticatedUser;

  if (scope.isMaster) {
    actor = scope.master!;
    const found = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!found) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }
    device = found;
    tenantId = String(found.tenant_id);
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

  if (!requireSession) {
    return { device, tenantId, actor, session: null };
  }

  const sessionId = ctx.params.sessionId!;
  let session: RemoteAssistSessionRow;

  if (scope.isMaster) {
    const row = await app.db.queryOne<RemoteAssistSessionRow>(
      'SELECT * FROM remote_assist_sessions WHERE id = ? AND device_id = ?',
      [sessionId, deviceId],
    );
    if (!row) {
      throw new NotFoundError('Sessão de acesso remoto não encontrada.');
    }
    session = row;
  } else {
    const partner = scope.partner!;
    const row = (await findTenantResourceOr404<Record<string, unknown>>(
      app.db,
      'remote_assist_sessions',
      sessionId,
      partner,
      ctx.ip,
      'Sessão de acesso remoto não encontrada.',
    )) as unknown as RemoteAssistSessionRow;
    if (row.device_id !== deviceId) {
      throw new NotFoundError('Sessão de acesso remoto não encontrada para este dispositivo.');
    }
    session = row;
  }

  return { device, tenantId, actor, session };
}

async function authenticateDeviceAssistSession(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<{ dev: AuthenticatedDevice; session: RemoteAssistSessionRow }> {
  const dev = await authenticateDevice(app, ctx);
  const sessionId = ctx.params.sessionId!;

  const rawHeader = ctx.headers['x-assist-token'];
  const assistToken = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim() ?? '';
  if (!assistToken) {
    await recordSecurityEvent(app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      eventType: 'REMOTE_ASSIST_INVALID_TOKEN',
      severity: 'WARNING',
      ipAddress: ctx.ip,
      details: { session_id: sessionId, reason: 'missing_assist_token' },
    });
    throw new UnauthorizedError(
      'Cabeçalho X-Assist-Token obrigatório para a sessão de acesso remoto.',
      'REMOTE_ASSIST_INVALID_TOKEN',
    );
  }

  const session = await app.db.queryOne<RemoteAssistSessionRow>(
    `SELECT * FROM remote_assist_sessions
     WHERE id = ? AND device_id = ? AND tenant_id = ?`,
    [sessionId, dev.deviceId, dev.tenantId],
  );

  const tokenHash = sha256Hex(assistToken);
  if (!session || !timingSafeEqualHex(tokenHash, session.session_token_hash)) {
    await recordSecurityEvent(app.db, {
      tenantId: dev.tenantId,
      deviceId: dev.deviceId,
      eventType: 'REMOTE_ASSIST_INVALID_TOKEN',
      severity: 'CRITICAL',
      ipAddress: ctx.ip,
      details: {
        session_id: sessionId,
        reason: session ? 'token_mismatch' : 'session_not_found_for_device',
      },
    });
    throw new UnauthorizedError(
      'Token de sessão de acesso remoto inválido ou não autorizado.',
      'REMOTE_ASSIST_INVALID_TOKEN',
    );
  }

  return { dev, session };
}

export function registerRemoteAssistRoutes(router: MiniRouter, app: AppContext): void {
  // ===========================================================================
  // HANDLERS COMPARTILHADOS DO OPERADOR (PARTNER & MASTER)
  // ===========================================================================

  const handleStartSession = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const { device, tenantId, actor } = await resolveOperatorDeviceAndSession(
      app,
      ctx,
      scope,
      false,
    );
    const deviceId = String(device.id);

    const rawMode = (optionalString(ctx.body, 'mode') ?? 'VIEW_AND_CONTROL').toUpperCase();
    if (rawMode !== 'VIEW_AND_CONTROL' && rawMode !== 'VIEW_ONLY') {
      throw new BadRequestError("Campo 'mode' inválido. Use 'VIEW_AND_CONTROL' ou 'VIEW_ONLY'.");
    }
    const mode = rawMode as RemoteAssistMode;

    const rawTtl = optionalNumber(ctx.body, 'ttl_seconds');
    const ttlSeconds = Math.min(
      REMOTE_ASSIST_MAX_TTL_SECONDS,
      Math.max(REMOTE_ASSIST_MIN_TTL_SECONDS, Math.floor(rawTtl ?? REMOTE_ASSIST_MAX_TTL_SECONDS)),
    );

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();

    // Limpa sessões vencidas/ociosas antes de verificar cotas de concorrência
    await sweepExpiredRemoteAssistSessions(app, nowMs);

    // 1. Encerra sessão prévia aberta do mesmo dispositivo (SUPERSEDED)
    const previousOpen = await app.db.query<RemoteAssistSessionRow>(
      `SELECT * FROM remote_assist_sessions
       WHERE tenant_id = ? AND device_id = ? AND status IN ('PENDING_CONSENT', 'ACTIVE')`,
      [tenantId, deviceId],
    );
    for (const prev of previousOpen) {
      await terminateSessionRow(app, prev, 'ENDED', 'SUPERSEDED', {
        nowMs,
        notifyDeviceReason: 'SUPERSEDED',
        actorUserId: actor.id,
        ipAddress: ctx.ip,
      });
    }

    // 2. Valida teto global (20 sessões -> máx ~10 MB RAM) e teto por tenant (3 sessões)
    const counts = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const globalRow = await app.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM remote_assist_sessions
         WHERE status IN ('PENDING_CONSENT', 'ACTIVE')`,
      );
      const tenantRow = await app.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM remote_assist_sessions
         WHERE tenant_id = ? AND status IN ('PENDING_CONSENT', 'ACTIVE')`,
        [tenantId],
      );
      return {
        globalOpen: asNumber(globalRow?.cnt, 0),
        tenantOpen: asNumber(tenantRow?.cnt, 0),
      };
    });

    if (counts.globalOpen >= REMOTE_ASSIST_MAX_GLOBAL_SESSIONS) {
      throw new AppError(
        429,
        'REMOTE_ASSIST_CAPACITY_REACHED',
        `Limite global de ${REMOTE_ASSIST_MAX_GLOBAL_SESSIONS} sessões simultâneas de acesso remoto atingido. Tente novamente em instantes.`,
      );
    }
    if (counts.tenantOpen >= REMOTE_ASSIST_MAX_TENANT_SESSIONS) {
      throw new AppError(
        429,
        'REMOTE_ASSIST_TENANT_LIMIT_REACHED',
        `Limite de ${REMOTE_ASSIST_MAX_TENANT_SESSIONS} sessões simultâneas de acesso remoto por revenda atingido. Encerre uma sessão aberta antes de iniciar outra.`,
      );
    }

    const sessionId = randomId();
    const rawSessionToken = randomToken(32); // 32 bytes base64url (NUNCA retornado ao browser!)
    const sessionTokenHash = sha256Hex(rawSessionToken);
    const expiresAt = new Date(nowMs + ttlSeconds * 1000).toISOString();

    const operatorName =
      optionalString(ctx.body, 'operator_name') ??
      (scope.isMaster ? 'Suporte Master NewLauncher' : actor.email.split('@')[0] || 'Suporte Técnico');

    await app.db.execute(
      `INSERT INTO remote_assist_sessions (
        id, tenant_id, device_id, created_by_user_id, session_token_hash,
        status, mode, control_capable, expires_at,
        last_device_ping_at, last_operator_ping_at, started_at, ended_at, end_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, 'PENDING_CONSENT', ?, ?, ?, NULL, ?, NULL, NULL, NULL, ?)`,
      [
        sessionId,
        tenantId,
        deviceId,
        actor.id,
        sessionTokenHash,
        mode,
        false,
        expiresAt,
        now,
        now,
      ],
    );

    app.remoteAssistHub.initSession(
      {
        sessionId,
        tenantId,
        deviceId,
        mode,
      },
      nowMs,
    );

    // Emite comando assinado #22 START_REMOTE_ASSIST com todos os campos canônicos
    // (preserva max_fps=3 para retrocompatibilidade v5.0.0 e adiciona ws_max_fps=6 + ws_device_endpoint v5.1.0)
    const wsDeviceEndpoint = `/api/v1/ws/remote-assist/device/${sessionId}`;
    const command = await issueSignedRemoteCommand(app, {
      tenantId,
      deviceId,
      actorUserId: actor.id,
      ipAddress: ctx.ip,
      allowInternalRemoteAssist: true,
      body: {
        command_type: 'START_REMOTE_ASSIST',
        payload: {
          session_id: sessionId,
          session_token: rawSessionToken,
          mode,
          operator_name: operatorName,
          expires_at: expiresAt,
          max_fps: 3,
          ws_max_fps: 6,
          max_width: 854,
          max_height: 480,
          jpeg_quality: 58,
          consent_endpoint: `/api/v1/device/remote-assist/${sessionId}/consent`,
          frame_endpoint: `/api/v1/device/remote-assist/${sessionId}/frame`,
          inputs_endpoint: `/api/v1/device/remote-assist/${sessionId}/inputs`,
          ended_endpoint: `/api/v1/device/remote-assist/${sessionId}/ended`,
          ws_device_endpoint: wsDeviceEndpoint,
          ws_endpoint: wsDeviceEndpoint,
        },
        ttl_seconds: Math.min(300, ttlSeconds),
      },
    });

    await recordAuditLog(app.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      targetTenantId: tenantId,
      action: scope.isMaster ? 'MASTER_START_REMOTE_ASSIST' : 'PARTNER_START_REMOTE_ASSIST',
      entityType: 'remote_assist_session',
      entityId: sessionId,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            `Abertura de sessão de Acesso Remoto Visual (${mode})`,
        ),
      ipAddress: ctx.ip,
      after: {
        session_id: sessionId,
        device_id: deviceId,
        mode,
        expires_at: expiresAt,
        command_id: command.id,
      },
    });

    // NUNCA expõe `session_token` ao browser!
    sendJson(ctx.res, 201, {
      id: sessionId,
      session_id: sessionId,
      device_id: deviceId,
      status: 'PENDING_CONSENT',
      mode,
      control_capable: false,
      expires_at: expiresAt,
      created_at: now,
      command_id: command.id,
    });
  };

  const handleGetSessionStatus = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const { session } = await resolveOperatorDeviceAndSession(app, ctx, scope, true);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session!, nowMs, ctx.ip);

    if (isOpenStatus(current.status)) {
      app.remoteAssistHub.ensureSession(
        {
          sessionId: current.id,
          tenantId: current.tenant_id,
          deviceId: current.device_id,
          mode: current.mode,
        },
        nowMs,
      );
      app.remoteAssistHub.touchOperator(current.id, nowMs);
      const pingIso = new Date(nowMs).toISOString();
      await app.db.execute(
        'UPDATE remote_assist_sessions SET last_operator_ping_at = ? WHERE id = ? AND tenant_id = ?',
        [pingIso, current.id, current.tenant_id],
      );
      current.last_operator_ping_at = pingIso;
    }

    sendJson(ctx.res, 200, formatSessionStatusForOperator(app, current));
  };

  const handleGetSessionFrame = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const sessionIdParam = ctx.params.sessionId ?? '';
    app.rateLimiter.check(`ra-frame-get:${sessionIdParam}`, 360, 60_000);

    const { session } = await resolveOperatorDeviceAndSession(app, ctx, scope, true);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session!, nowMs, ctx.ip);

    if (isOpenStatus(current.status)) {
      app.remoteAssistHub.ensureSession(
        {
          sessionId: current.id,
          tenantId: current.tenant_id,
          deviceId: current.device_id,
          mode: current.mode,
        },
        nowMs,
      );
      const shouldUpdateDb = app.remoteAssistHub.touchOperator(current.id, nowMs);
      if (shouldUpdateDb) {
        await app.db.execute(
          'UPDATE remote_assist_sessions SET last_operator_ping_at = ? WHERE id = ? AND tenant_id = ?',
          [new Date(nowMs).toISOString(), current.id, current.tenant_id],
        );
      }
    }

    const frame = app.remoteAssistHub.getFrame(current.id);
    ctx.res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    ctx.res.setHeader('Pragma', 'no-cache');
    ctx.res.setHeader('X-Session-Status', current.status);

    if (!frame) {
      ctx.res.statusCode = 204;
      ctx.res.end();
      return;
    }

    const etag = `"f-${frame.seq}"`;
    const ifNoneMatch = typeof ctx.headers['if-none-match'] === 'string'
      ? ctx.headers['if-none-match'].trim()
      : '';
    const afterSeqRaw = ctx.query.get('after_seq');
    const afterSeq =
      afterSeqRaw !== null && afterSeqRaw.trim() !== '' && Number.isFinite(Number(afterSeqRaw))
        ? Math.floor(Number(afterSeqRaw))
        : null;

    if (
      (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `f-${frame.seq}` || ifNoneMatch === `W/${etag}`)) ||
      (afterSeq !== null && afterSeq >= frame.seq)
    ) {
      ctx.res.statusCode = 304;
      ctx.res.setHeader('ETag', etag);
      ctx.res.setHeader('X-Frame-Seq', String(frame.seq));
      ctx.res.end();
      return;
    }

    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', 'image/jpeg');
    ctx.res.setHeader('Content-Length', frame.buffer.length);
    ctx.res.setHeader('ETag', etag);
    ctx.res.setHeader('X-Frame-Seq', String(frame.seq));
    if (frame.width !== null) ctx.res.setHeader('X-Frame-Width', String(frame.width));
    if (frame.height !== null) ctx.res.setHeader('X-Frame-Height', String(frame.height));
    ctx.res.setHeader('X-Frame-Updated-At', frame.updatedAt);
    ctx.res.end(frame.buffer);
  };

  const handleSendInput = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const sessionIdParam = ctx.params.sessionId ?? '';
    app.rateLimiter.check(`ra-input:${sessionIdParam}`, 240, 60_000);

    const { session } = await resolveOperatorDeviceAndSession(app, ctx, scope, true);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session!, nowMs, ctx.ip);

    if (
      current.status !== 'ACTIVE' ||
      current.mode !== 'VIEW_AND_CONTROL' ||
      !asBool(current.control_capable)
    ) {
      throw new ConflictError(
        current.status !== 'ACTIVE'
          ? 'A sessão de acesso remoto não está ativa no momento.'
          : current.mode !== 'VIEW_AND_CONTROL'
            ? 'Esta sessão está em modo somente visualização (VIEW_ONLY).'
            : 'O controle remoto está indisponível nesta TV Box (Serviço de Acessibilidade não ativado).',
        'REMOTE_ASSIST_CONTROL_UNAVAILABLE',
      );
    }

    const action = validateRemoteAssistInputPayload(ctx.body);

    app.remoteAssistHub.ensureSession(
      {
        sessionId: current.id,
        tenantId: current.tenant_id,
        deviceId: current.device_id,
        mode: current.mode,
        status: current.status,
        controlCapable: asBool(current.control_capable),
      },
      nowMs,
    );

    const queued = app.remoteAssistHub.dispatchOrEnqueueInput(current.id, action, nowMs);
    if (!queued) {
      throw new ConflictError(
        'A sessão de acesso remoto foi encerrada.',
        'REMOTE_ASSIST_CONTROL_UNAVAILABLE',
      );
    }

    const shouldPersist = app.remoteAssistHub.touchOperator(current.id, nowMs);
    if (shouldPersist) {
      await app.db.execute(
        'UPDATE remote_assist_sessions SET last_operator_ping_at = ? WHERE id = ? AND tenant_id = ?',
        [new Date(nowMs).toISOString(), current.id, current.tenant_id],
      );
    }

    // REGRA P0: JAMAIS logar `action.text`! Logamos apenas metadados seguros (tipo + comprimento).
    if (action.type === 'INPUT_TEXT') {
      logStructured('INFO', 'REMOTE_ASSIST_INPUT_TEXT_QUEUED', {
        session_id: current.id,
        device_id: current.device_id,
        seq: queued.seq,
        text_length: action.text.length,
        submit: action.submit,
      });
    }

    sendJson(ctx.res, 202, {
      queued: true,
      seq: queued.seq,
      queue_depth: queued.queueDepth,
    });
  };

  const handleStopSession = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const { tenantId, actor, session } = await resolveOperatorDeviceAndSession(
      app,
      ctx,
      scope,
      true,
    );
    const nowMs = Date.now();
    const current = session!;

    let updated = current;
    if (isOpenStatus(current.status)) {
      updated = await terminateSessionRow(app, current, 'ENDED', 'OPERATOR_STOPPED', {
        nowMs,
        notifyDeviceReason: 'OPERATOR_STOPPED',
        actorUserId: actor.id,
        ipAddress: ctx.ip,
      });
    } else {
      app.remoteAssistHub.closeSession(current.id);
    }

    await recordAuditLog(app.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      targetTenantId: tenantId,
      action: scope.isMaster ? 'MASTER_STOP_REMOTE_ASSIST' : 'PARTNER_STOP_REMOTE_ASSIST',
      entityType: 'remote_assist_session',
      entityId: current.id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Encerramento manual de sessão de Acesso Remoto Visual',
        ),
      ipAddress: ctx.ip,
      after: {
        session_id: current.id,
        device_id: current.device_id,
        status: updated.status,
        end_reason: updated.end_reason,
      },
    });

    sendJson(ctx.res, 200, {
      id: updated.id,
      session_id: updated.id,
      device_id: updated.device_id,
      status: updated.status,
      end_reason: updated.end_reason ?? 'OPERATOR_STOPPED',
      ended_at: updated.ended_at ? toIsoStringSafe(updated.ended_at) : nowIso(),
    });
  };

  // [v5.1.0] Ticket efêmero one-time (TTL 30s) para upgrade WebSocket do operador sem JWT na URL
  const handleCreateWsTicket = async (
    ctx: HttpRequestContext,
    scope: { isMaster: boolean; partner?: AuthenticatedPartner; master?: AuthenticatedUser },
  ) => {
    const { actor, session } = await resolveOperatorDeviceAndSession(app, ctx, scope, true);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session!, nowMs, ctx.ip);

    if (!isOpenStatus(current.status)) {
      throw new AppError(
        410,
        'SESSION_ENDED',
        'A sessão de acesso remoto já foi encerrada ou expirou.',
      );
    }

    app.remoteAssistHub.ensureSession(
      {
        sessionId: current.id,
        tenantId: current.tenant_id,
        deviceId: current.device_id,
        mode: current.mode,
        status: current.status,
        controlCapable: asBool(current.control_capable),
      },
      nowMs,
    );

    const ticketInfo = app.remoteAssistHub.createWsTicket(
      {
        sessionId: current.id,
        deviceId: current.device_id,
        tenantId: current.tenant_id,
        actorUserId: actor.id,
        role: !scope.isMaster && actor.role === 'super_admin' ? 'reseller_owner' : actor.role,
      },
      nowMs,
    );

    sendJson(ctx.res, 201, {
      ticket: ticketInfo.ticket,
      session_id: current.id,
      ws_path: `/api/v1/ws/remote-assist/operator/${current.id}?ticket=${encodeURIComponent(ticketInfo.ticket)}`,
      expires_in_seconds: ticketInfo.expiresInSeconds,
      expires_at: ticketInfo.expiresAt,
    });
  };

  // --- Rotas Partner ---
  router.post('/api/v1/partner/devices/:id/remote-assist', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleStartSession(ctx, { isMaster: false, partner });
  });
  router.get('/api/v1/partner/devices/:id/remote-assist/:sessionId', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleGetSessionStatus(ctx, { isMaster: false, partner });
  });
  router.get('/api/v1/partner/devices/:id/remote-assist/:sessionId/frame', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleGetSessionFrame(ctx, { isMaster: false, partner });
  });
  router.post('/api/v1/partner/devices/:id/remote-assist/:sessionId/input', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleSendInput(ctx, { isMaster: false, partner });
  });
  router.post('/api/v1/partner/devices/:id/remote-assist/:sessionId/stop', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleStopSession(ctx, { isMaster: false, partner });
  });
  router.post('/api/v1/partner/devices/:id/remote-assist/:sessionId/ws-ticket', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await handleCreateWsTicket(ctx, { isMaster: false, partner });
  });

  // --- Rotas Master ---
  router.post('/api/v1/master/devices/:id/remote-assist', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleStartSession(ctx, { isMaster: true, master });
  });
  router.get('/api/v1/master/devices/:id/remote-assist/:sessionId', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleGetSessionStatus(ctx, { isMaster: true, master });
  });
  router.get('/api/v1/master/devices/:id/remote-assist/:sessionId/frame', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleGetSessionFrame(ctx, { isMaster: true, master });
  });
  router.post('/api/v1/master/devices/:id/remote-assist/:sessionId/input', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleSendInput(ctx, { isMaster: true, master });
  });
  router.post('/api/v1/master/devices/:id/remote-assist/:sessionId/stop', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleStopSession(ctx, { isMaster: true, master });
  });
  router.post('/api/v1/master/devices/:id/remote-assist/:sessionId/ws-ticket', async (ctx) => {
    const master = await requireMaster(app, ctx);
    await handleCreateWsTicket(ctx, { isMaster: true, master });
  });

  // ===========================================================================
  // ROTAS DA TV BOX (DUPLA AUTH: Bearer <device_token> + X-Assist-Token)
  // ===========================================================================

  // POST /api/v1/device/remote-assist/:sessionId/consent
  router.post('/api/v1/device/remote-assist/:sessionId/consent', async (ctx) => {
    const { session } = await authenticateDeviceAssistSession(app, ctx);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session, nowMs, ctx.ip);

    if (!isOpenStatus(current.status)) {
      throw new AppError(
        410,
        'SESSION_ENDED',
        'A sessão de acesso remoto já foi encerrada ou expirou.',
      );
    }

    const decision = requireString(ctx.body, 'decision', 'decision').toUpperCase();
    if (decision !== 'ACCEPTED' && decision !== 'DENIED') {
      throw new BadRequestError("Campo 'decision' inválido. Use 'ACCEPTED' ou 'DENIED'.");
    }

    const now = new Date(nowMs).toISOString();
    if (decision === 'DENIED') {
      const reason = optionalString(ctx.body, 'reason') ?? 'USER_DENIED_ON_TV';
      await terminateSessionRow(app, current, 'DENIED', reason, {
        nowMs,
        notifyDeviceReason: null,
        ipAddress: ctx.ip,
      });

      sendJson(ctx.res, 200, {
        session_id: current.id,
        status: 'DENIED',
        mode: current.mode,
        control_capable: false,
        expires_at: toIsoStringSafe(current.expires_at),
        recommended_fps: 0,
        max_frame_bytes: REMOTE_ASSIST_MAX_FRAME_BYTES,
      });
      return;
    }

    const controlCapable = optionalBoolean(ctx.body, 'control_capable') ?? false;
    await app.db.execute(
      `UPDATE remote_assist_sessions
       SET status = 'ACTIVE',
           control_capable = ?,
           started_at = COALESCE(started_at, ?),
           last_device_ping_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [controlCapable, now, now, current.id, current.tenant_id],
    );

    app.remoteAssistHub.ensureSession(
      {
        sessionId: current.id,
        tenantId: current.tenant_id,
        deviceId: current.device_id,
        mode: current.mode,
        status: 'ACTIVE',
        controlCapable,
      },
      nowMs,
    );
    app.remoteAssistHub.updateSessionState(
      current.id,
      { status: 'ACTIVE', controlCapable },
      true,
    );
    app.remoteAssistHub.touchDevice(current.id, nowMs);

    // Atualiza opcionalmente dimensões da tela se enviadas
    const screenWidth = optionalInt(ctx.body, 'screen_width', { min: 1 });
    const screenHeight = optionalInt(ctx.body, 'screen_height', { min: 1 });
    if (screenWidth && screenHeight) {
      await app.db.execute(
        'UPDATE devices SET resolution = COALESCE(?, resolution), updated_at = ? WHERE id = ? AND tenant_id = ?',
        [`${screenWidth}x${screenHeight}`, now, current.device_id, current.tenant_id],
      );
    }

    sendJson(ctx.res, 200, {
      session_id: current.id,
      status: 'ACTIVE',
      mode: current.mode,
      control_capable: controlCapable,
      expires_at: toIsoStringSafe(current.expires_at),
      recommended_fps: 2,
      max_frame_bytes: REMOTE_ASSIST_MAX_FRAME_BYTES,
    });
  });

  // POST /api/v1/device/remote-assist/:sessionId/frame (JPEG <= 512 KB, magic bytes FF D8 FF, 100% RAM)
  router.post('/api/v1/device/remote-assist/:sessionId/frame', async (ctx) => {
    const sessionIdParam = ctx.params.sessionId ?? '';
    app.rateLimiter.check(`ra-frame-post:${sessionIdParam}`, 360, 60_000);

    const { session } = await authenticateDeviceAssistSession(app, ctx);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session, nowMs, ctx.ip);

    if (current.status !== 'ACTIVE') {
      throw new AppError(
        410,
        'SESSION_ENDED',
        'A sessão de acesso remoto não está mais ativa.',
      );
    }

    const rawBuf = ctx.rawBody;
    if (rawBuf.length > REMOTE_ASSIST_MAX_FRAME_BYTES) {
      throw new AppError(
        413,
        'FRAME_TOO_LARGE',
        `Frame JPEG excede o limite máximo de ${REMOTE_ASSIST_MAX_FRAME_BYTES} bytes (512 KB).`,
      );
    }
    if (!isValidJpegMagicBytes(rawBuf)) {
      throw new BadRequestError(
        'Frame inválido: assinatura binária JPEG (FF D8 FF) não reconhecida.',
        'INVALID_JPEG_FRAME',
      );
    }

    app.remoteAssistHub.ensureSession(
      {
        sessionId: current.id,
        tenantId: current.tenant_id,
        deviceId: current.device_id,
        mode: current.mode,
      },
      nowMs,
    );

    const frameWidth = parseHeaderInt(ctx.headers['x-frame-width']);
    const frameHeight = parseHeaderInt(ctx.headers['x-frame-height']);

    const stored = app.remoteAssistHub.putFrame(
      current.id,
      rawBuf,
      frameWidth,
      frameHeight,
      nowMs,
    );
    if (!stored) {
      throw new AppError(410, 'SESSION_ENDED', 'A sessão de acesso remoto foi encerrada.');
    }

    const shouldPersist = app.remoteAssistHub.touchDevice(current.id, nowMs);
    if (shouldPersist || stored.seq === 1) {
      await app.db.execute(
        'UPDATE remote_assist_sessions SET last_device_ping_at = ? WHERE id = ? AND tenant_id = ?',
        [new Date(nowMs).toISOString(), current.id, current.tenant_id],
      );
    }

    sendJson(ctx.res, 200, {
      ok: true,
      seq: stored.seq,
      status: 'ACTIVE',
      operator_active: stored.operatorActive,
      pending_inputs: stored.pendingInputs,
    });
  });

  // GET /api/v1/device/remote-assist/:sessionId/inputs?wait_ms=1500&after_seq=N
  router.get('/api/v1/device/remote-assist/:sessionId/inputs', async (ctx) => {
    const { session } = await authenticateDeviceAssistSession(app, ctx);
    const nowMs = Date.now();
    const current = await evaluateSessionLifecycle(app, session, nowMs, ctx.ip);

    if (current.status !== 'ACTIVE') {
      throw new AppError(
        410,
        'SESSION_ENDED',
        'A sessão de acesso remoto não está mais ativa.',
      );
    }

    const rawWait = ctx.query.get('wait_ms');
    const waitMs =
      rawWait !== null && rawWait.trim() !== '' && Number.isFinite(Number(rawWait))
        ? Math.min(REMOTE_ASSIST_MAX_WAIT_MS, Math.max(0, Math.floor(Number(rawWait))))
        : REMOTE_ASSIST_MAX_WAIT_MS;

    const rawAfterSeq = ctx.query.get('after_seq');
    const afterSeq =
      rawAfterSeq !== null && rawAfterSeq.trim() !== '' && Number.isFinite(Number(rawAfterSeq))
        ? Math.max(0, Math.floor(Number(rawAfterSeq)))
        : null;

    app.remoteAssistHub.ensureSession(
      {
        sessionId: current.id,
        tenantId: current.tenant_id,
        deviceId: current.device_id,
        mode: current.mode,
      },
      nowMs,
    );

    const shouldPersist = app.remoteAssistHub.touchDevice(current.id, nowMs);
    if (shouldPersist) {
      await app.db.execute(
        'UPDATE remote_assist_sessions SET last_device_ping_at = ? WHERE id = ? AND tenant_id = ?',
        [new Date(nowMs).toISOString(), current.id, current.tenant_id],
      );
    }

    const result = await app.remoteAssistHub.waitForInputsOrEnd(current.id, waitMs, afterSeq);
    if (result.ended) {
      throw new AppError(410, 'SESSION_ENDED', 'A sessão de acesso remoto foi encerrada.');
    }

    sendJson(ctx.res, 200, {
      status: 'ACTIVE',
      inputs: result.inputs,
    });
  });

  // POST /api/v1/device/remote-assist/:sessionId/ended
  router.post('/api/v1/device/remote-assist/:sessionId/ended', async (ctx) => {
    const { session } = await authenticateDeviceAssistSession(app, ctx);
    const reason = optionalString(ctx.body, 'reason') ?? 'USER_STOPPED_ON_TV';
    const nowMs = Date.now();

    let updated = session;
    if (isOpenStatus(session.status)) {
      updated = await terminateSessionRow(app, session, 'ENDED', reason, {
        nowMs,
        notifyDeviceReason: null,
        ipAddress: ctx.ip,
      });
    } else {
      app.remoteAssistHub.closeSession(session.id);
    }

    sendJson(ctx.res, 200, {
      session_id: updated.id,
      status: updated.status,
      end_reason: updated.end_reason ?? reason,
      ended_at: updated.ended_at ? toIsoStringSafe(updated.ended_at) : nowIso(),
    });
  });
}
