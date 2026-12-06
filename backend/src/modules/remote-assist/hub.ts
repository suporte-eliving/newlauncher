import { randomToken } from '../../shared/crypto.js';
import { BadRequestError } from '../../shared/errors.js';

export const REMOTE_ASSIST_MAX_GLOBAL_SESSIONS = 20;
export const REMOTE_ASSIST_MAX_TENANT_SESSIONS = 3;
export const REMOTE_ASSIST_MAX_DEVICE_SESSIONS = 1;
export const REMOTE_ASSIST_MIN_TTL_SECONDS = 60;
export const REMOTE_ASSIST_MAX_TTL_SECONDS = 900; // 15 minutos
export const REMOTE_ASSIST_CONSENT_TIMEOUT_MS = 90_000; // 90 segundos
export const REMOTE_ASSIST_INACTIVITY_TIMEOUT_MS = 120_000; // 2 minutos
export const REMOTE_ASSIST_MAX_FRAME_BYTES = 524_288; // 512 KB
export const REMOTE_ASSIST_MAX_INPUT_QUEUE = 60;
export const REMOTE_ASSIST_MAX_WAIT_MS = 1_500;
export const REMOTE_ASSIST_SWEEP_INTERVAL_MS = 15_000;
export const REMOTE_ASSIST_DB_PING_THROTTLE_MS = 10_000;

// [v5.1.0] Constantes WebSocket RFC 6455 (ticket efêmero one-time + códigos de fechamento)
export const REMOTE_ASSIST_WS_TICKET_TTL_SECONDS = 30;
export const REMOTE_ASSIST_WS_TICKET_TTL_MS = REMOTE_ASSIST_WS_TICKET_TTL_SECONDS * 1000;
export const REMOTE_ASSIST_WS_MAX_TICKETS = 500;
export const REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED = 4410;
export const REMOTE_ASSIST_WS_CLOSE_UNAUTHORIZED = 4401;
export const REMOTE_ASSIST_WS_CLOSE_FORBIDDEN = 4403;

export const REMOTE_ASSIST_ALLOWED_KEYS = [
  'DPAD_UP',
  'DPAD_DOWN',
  'DPAD_LEFT',
  'DPAD_RIGHT',
  'DPAD_CENTER',
  'BACK',
  'HOME',
  'MENU',
  'RECENTS',
  'ENTER',
  'DEL',
  'VOLUME_UP',
  'VOLUME_DOWN',
  'VOLUME_MUTE',
] as const;

export type RemoteAssistKeyName = (typeof REMOTE_ASSIST_ALLOWED_KEYS)[number];
export type RemoteAssistMode = 'VIEW_AND_CONTROL' | 'VIEW_ONLY';
export type RemoteAssistSessionStatus =
  | 'PENDING_CONSENT'
  | 'ACTIVE'
  | 'ENDED'
  | 'EXPIRED'
  | 'DENIED';

export type RemoteAssistInputAction =
  | { type: 'KEY'; key: RemoteAssistKeyName }
  | { type: 'TAP'; x: number; y: number; duration_ms?: number }
  | {
      type: 'SWIPE';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      duration_ms?: number;
    }
  | { type: 'INPUT_TEXT'; text: string; submit: boolean };

export type RemoteAssistQueuedInput = RemoteAssistInputAction & {
  seq: number;
  queued_at: string;
};

export interface RemoteAssistFrameSnapshot {
  buffer: Buffer;
  seq: number;
  width: number | null;
  height: number | null;
  updatedAt: string;
}

export interface RemoteAssistRamSessionMeta {
  sessionId: string;
  tenantId: string;
  deviceId: string;
  mode: RemoteAssistMode;
  status?: RemoteAssistSessionStatus;
  controlCapable?: boolean;
}

export interface RemoteAssistWsPeer {
  readonly id: string;
  sendBinaryFrame(jpegBuffer: Buffer): boolean;
  sendJson(payload: Record<string, unknown>): boolean;
  close(code?: number, reason?: string): void;
}

export interface RemoteAssistWsTicketRecord {
  ticket: string;
  sessionId: string;
  deviceId: string;
  tenantId: string;
  actorUserId: string;
  role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
  expiresAtMs: number;
}

interface RemoteAssistRamSession {
  sessionId: string;
  tenantId: string;
  deviceId: string;
  mode: RemoteAssistMode;
  status: RemoteAssistSessionStatus;
  controlCapable: boolean;
  frameBuffer: Buffer | null;
  frameSeq: number;
  frameWidth: number | null;
  frameHeight: number | null;
  frameUpdatedAt: string | null;
  inputSeq: number;
  inputs: RemoteAssistQueuedInput[];
  waiters: Set<() => void>;
  deviceWs: RemoteAssistWsPeer | null;
  operatorWsClients: Set<RemoteAssistWsPeer>;
  lastOperatorPingMs: number;
  lastDevicePingMs: number;
  lastDbOperatorPingMs: number;
  lastDbDevicePingMs: number;
  closed: boolean;
}

const ALLOWED_KEYS_SET = new Set<string>(REMOTE_ASSIST_ALLOWED_KEYS);

/**
 * Valida magic bytes reais de imagem JPEG (`FF D8 FF`).
 * Impede injeção de arquivos arbitrários no relay em memória.
 */
export function isValidJpegMagicBytes(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function assertNormalizedCoord(raw: unknown, fieldName: string): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new BadRequestError(
      `Coordenada '${fieldName}' inválida. Deve ser um número entre 0 e 1.`,
      'INVALID_REMOTE_INPUT',
    );
  }
  return Math.round(n * 10_000) / 10_000;
}

function parseOptionalDurationMs(raw: unknown, min: number, max: number): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) {
    throw new BadRequestError(
      `Campo 'duration_ms' inválido. Informe valor numérico entre ${min} e ${max}.`,
      'INVALID_REMOTE_INPUT',
    );
  }
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Valida e normaliza uma ação de controle remoto (`KEY`, `TAP`, `SWIPE`, `INPUT_TEXT`).
 * REGRA P0: JAMAIS incluir o conteúdo de `text` em mensagens de erro ou logs!
 */
export function validateRemoteAssistInputPayload(
  body: Record<string, unknown>,
): RemoteAssistInputAction {
  const rawType = typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
  const normalizedType = rawType === 'TEXT' ? 'INPUT_TEXT' : rawType;

  if (normalizedType === 'KEY') {
    const rawKey = typeof body.key === 'string' ? body.key.trim().toUpperCase() : '';
    const canonicalKey = rawKey === 'OK' ? 'DPAD_CENTER' : rawKey;
    if (!ALLOWED_KEYS_SET.has(canonicalKey)) {
      throw new BadRequestError(
        `Tecla inválida '${rawKey || ''}'. Teclas permitidas: ${REMOTE_ASSIST_ALLOWED_KEYS.join(', ')}.`,
        'INVALID_REMOTE_INPUT',
      );
    }
    return { type: 'KEY', key: canonicalKey as RemoteAssistKeyName };
  }

  if (normalizedType === 'TAP') {
    const x = assertNormalizedCoord(body.x, 'x');
    const y = assertNormalizedCoord(body.y, 'y');
    const durationMs = parseOptionalDurationMs(body.duration_ms, 30, 500);
    return durationMs !== undefined
      ? { type: 'TAP', x, y, duration_ms: durationMs }
      : { type: 'TAP', x, y };
  }

  if (normalizedType === 'SWIPE') {
    const x1 = assertNormalizedCoord(body.x1, 'x1');
    const y1 = assertNormalizedCoord(body.y1, 'y1');
    const x2 = assertNormalizedCoord(body.x2, 'x2');
    const y2 = assertNormalizedCoord(body.y2, 'y2');
    const durationMs = parseOptionalDurationMs(body.duration_ms, 100, 1000);
    return durationMs !== undefined
      ? { type: 'SWIPE', x1, y1, x2, y2, duration_ms: durationMs }
      : { type: 'SWIPE', x1, y1, x2, y2 };
  }

  if (normalizedType === 'INPUT_TEXT') {
    const rawText = body.text;
    if (typeof rawText !== 'string' || rawText.length < 1 || rawText.length > 512) {
      throw new BadRequestError(
        "O campo 'text' deve ser uma string entre 1 e 512 caracteres.",
        'INVALID_REMOTE_INPUT',
      );
    }
    const submit =
      body.submit === true || body.submit === 'true' || body.submit === 1 || body.submit === '1';
    return { type: 'INPUT_TEXT', text: rawText, submit };
  }

  throw new BadRequestError(
    "Tipo de ação inválido. Use 'KEY', 'TAP', 'SWIPE' ou 'INPUT_TEXT'.",
    'INVALID_REMOTE_INPUT',
  );
}

/**
 * Hub 100% em memória RAM para relay de frames JPEG, fila FIFO de inputs e conexões WebSocket RFC 6455
 * do Acesso Remoto Visual, com interoperabilidade bidirecional transparente WS ↔ HTTPS.
 * REGRA P0: ZERO escrita de frames em disco, R2 ou banco de dados.
 */
export class RemoteAssistHub {
  private readonly sessions = new Map<string, RemoteAssistRamSession>();
  private readonly wsTickets = new Map<string, RemoteAssistWsTicketRecord>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  public initSession(meta: RemoteAssistRamSessionMeta, nowMs = Date.now()): void {
    const existing = this.sessions.get(meta.sessionId);
    if (existing) {
      this.closeSession(meta.sessionId, 'SUPERSEDED');
    }
    this.sessions.set(meta.sessionId, {
      sessionId: meta.sessionId,
      tenantId: meta.tenantId,
      deviceId: meta.deviceId,
      mode: meta.mode,
      status: meta.status ?? 'PENDING_CONSENT',
      controlCapable: meta.controlCapable ?? false,
      frameBuffer: null,
      frameSeq: 0,
      frameWidth: null,
      frameHeight: null,
      frameUpdatedAt: null,
      inputSeq: 0,
      inputs: [],
      waiters: new Set(),
      deviceWs: null,
      operatorWsClients: new Set(),
      lastOperatorPingMs: nowMs,
      lastDevicePingMs: 0,
      lastDbOperatorPingMs: nowMs,
      lastDbDevicePingMs: 0,
      closed: false,
    });
  }

  public ensureSession(meta: RemoteAssistRamSessionMeta, nowMs = Date.now()): void {
    const existing = this.sessions.get(meta.sessionId);
    if (!existing) {
      this.initSession(meta, nowMs);
      return;
    }
    if (meta.status !== undefined) existing.status = meta.status;
    if (meta.controlCapable !== undefined) existing.controlCapable = meta.controlCapable;
    existing.mode = meta.mode;
  }

  public updateSessionState(
    sessionId: string,
    patch: {
      status?: RemoteAssistSessionStatus;
      controlCapable?: boolean;
      mode?: RemoteAssistMode;
    },
    broadcast = true,
  ): void {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return;
    if (patch.status !== undefined) sess.status = patch.status;
    if (patch.controlCapable !== undefined) sess.controlCapable = patch.controlCapable;
    if (patch.mode !== undefined) sess.mode = patch.mode;
    if (broadcast) {
      this.broadcastStatusToOperators(sessionId);
    }
  }

  public updateFrameDimensions(
    sessionId: string,
    width: number | null,
    height: number | null,
    broadcast = true,
  ): void {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return;
    if (width !== null && Number.isFinite(width) && width > 0) {
      sess.frameWidth = Math.round(width);
    }
    if (height !== null && Number.isFinite(height) && height > 0) {
      sess.frameHeight = Math.round(height);
    }
    if (broadcast) {
      this.broadcastStatusToOperators(sessionId);
    }
  }

  public createWsTicket(
    params: {
      sessionId: string;
      deviceId: string;
      tenantId: string;
      actorUserId: string;
      role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
    },
    nowMs = Date.now(),
  ): { ticket: string; expiresAt: string; expiresInSeconds: number } {
    this.pruneExpiredTickets(nowMs);

    while (this.wsTickets.size >= REMOTE_ASSIST_WS_MAX_TICKETS) {
      const oldestKey = this.wsTickets.keys().next().value;
      if (!oldestKey) break;
      this.wsTickets.delete(oldestKey);
    }

    const ticket = randomToken(32);
    const expiresAtMs = nowMs + REMOTE_ASSIST_WS_TICKET_TTL_MS;
    this.wsTickets.set(ticket, {
      ticket,
      sessionId: params.sessionId,
      deviceId: params.deviceId,
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      role: params.role,
      expiresAtMs,
    });

    return {
      ticket,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresInSeconds: REMOTE_ASSIST_WS_TICKET_TTL_SECONDS,
    };
  }

  public consumeWsTicket(
    ticket: string,
    expectedSessionId: string,
    nowMs = Date.now(),
  ): RemoteAssistWsTicketRecord | null {
    const clean = ticket.trim();
    if (!clean) return null;
    const record = this.wsTickets.get(clean);
    if (!record) return null;
    // Uso único: remove imediatamente independente do resultado da checagem
    this.wsTickets.delete(clean);
    if (record.expiresAtMs <= nowMs) return null;
    if (record.sessionId !== expectedSessionId) return null;
    return record;
  }

  public pruneExpiredTickets(nowMs = Date.now()): void {
    for (const [key, rec] of this.wsTickets.entries()) {
      if (rec.expiresAtMs <= nowMs) {
        this.wsTickets.delete(key);
      }
    }
  }

  public registerDeviceWs(
    sessionId: string,
    peer: RemoteAssistWsPeer,
    nowMs = Date.now(),
  ): RemoteAssistQueuedInput[] {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return [];
    if (sess.deviceWs && sess.deviceWs.id !== peer.id) {
      try {
        sess.deviceWs.close(1000, 'REPLACED_BY_NEW_DEVICE_SOCKET');
      } catch {
        // Ignora erro ao encerrar socket substituído
      }
    }
    sess.deviceWs = peer;
    sess.lastDevicePingMs = nowMs;
    this.broadcastStatusToOperators(sessionId);
    // Drena inputs pendentes da fila HTTP para entrega imediata via WS (zero perda!)
    return this.drainInputs(sessionId);
  }

  public unregisterDeviceWs(sessionId: string, peer: RemoteAssistWsPeer): void {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.deviceWs?.id !== peer.id) return;
    sess.deviceWs = null;
    if (!sess.closed) {
      this.broadcastStatusToOperators(sessionId);
    }
  }

  public registerOperatorWs(
    sessionId: string,
    peer: RemoteAssistWsPeer,
    nowMs = Date.now(),
  ): void {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return;
    sess.operatorWsClients.add(peer);
    sess.lastOperatorPingMs = nowMs;
  }

  public unregisterOperatorWs(sessionId: string, peer: RemoteAssistWsPeer): void {
    const sess = this.sessions.get(sessionId);
    if (!sess) return;
    sess.operatorWsClients.delete(peer);
  }

  public isDeviceWsConnected(sessionId: string): boolean {
    const sess = this.sessions.get(sessionId);
    return Boolean(sess && !sess.closed && sess.deviceWs);
  }

  public getOperatorWsCount(sessionId: string): number {
    const sess = this.sessions.get(sessionId);
    return sess && !sess.closed ? sess.operatorWsClients.size : 0;
  }

  public buildStatusMessage(
    sessionId: string,
    overrides: {
      status?: RemoteAssistSessionStatus;
      controlCapable?: boolean;
      mode?: RemoteAssistMode;
    } = {},
  ): Record<string, unknown> | null {
    const sess = this.sessions.get(sessionId);
    if (!sess) return null;
    return {
      type: 'STATUS',
      session_id: sess.sessionId,
      status: overrides.status ?? sess.status,
      control_capable: overrides.controlCapable ?? sess.controlCapable,
      mode: overrides.mode ?? sess.mode,
      frame_seq: sess.frameSeq,
      frame_width: sess.frameWidth,
      frame_height: sess.frameHeight,
      transport_device: sess.deviceWs ? 'WS' : 'HTTPS',
    };
  }

  public broadcastStatusToOperators(
    sessionId: string,
    overrides: {
      status?: RemoteAssistSessionStatus;
      controlCapable?: boolean;
      mode?: RemoteAssistMode;
    } = {},
  ): void {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed || sess.operatorWsClients.size === 0) return;
    const msg = this.buildStatusMessage(sessionId, overrides);
    if (!msg) return;
    for (const op of Array.from(sess.operatorWsClients)) {
      try {
        op.sendJson(msg);
      } catch {
        // Ignora socket quebrado; cleanup ocorre no evento close/error
      }
    }
  }

  public putFrame(
    sessionId: string,
    jpegBuffer: Buffer,
    width: number | null,
    height: number | null,
    nowMs = Date.now(),
  ): { seq: number; operatorActive: boolean; pendingInputs: number } | null {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return null;

    // Sobrescreve o único Buffer de frame em RAM (sem histórico, teto <= 512 KB/sessão)
    const frameCopy = Buffer.from(jpegBuffer);
    sess.frameBuffer = frameCopy;
    sess.frameSeq += 1;
    if (width !== null && Number.isFinite(width) && width > 0) {
      sess.frameWidth = Math.round(width);
    }
    if (height !== null && Number.isFinite(height) && height > 0) {
      sess.frameHeight = Math.round(height);
    }
    sess.frameUpdatedAt = new Date(nowMs).toISOString();
    sess.lastDevicePingMs = nowMs;

    // Push imediato em tempo real (Binary 0x2) para todos os operadores WS conectados (interop HTTPS->WS e WS->WS!)
    if (sess.operatorWsClients.size > 0) {
      for (const op of Array.from(sess.operatorWsClients)) {
        try {
          op.sendBinaryFrame(frameCopy);
        } catch {
          // Ignora falha individual; backpressure é gerenciado pelo peer
        }
      }
    }

    const operatorActive =
      sess.operatorWsClients.size > 0 ||
      (sess.lastOperatorPingMs > 0 && nowMs - sess.lastOperatorPingMs <= 30_000);

    return {
      seq: sess.frameSeq,
      operatorActive,
      pendingInputs: sess.inputs.length,
    };
  }

  public getFrame(sessionId: string): RemoteAssistFrameSnapshot | null {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed || !sess.frameBuffer || !sess.frameUpdatedAt) return null;
    return {
      buffer: sess.frameBuffer,
      seq: sess.frameSeq,
      width: sess.frameWidth,
      height: sess.frameHeight,
      updatedAt: sess.frameUpdatedAt,
    };
  }

  public getRuntimeMeta(sessionId: string): {
    has_frame: boolean;
    frame_seq: number;
    frame_width: number | null;
    frame_height: number | null;
    frame_updated_at: string | null;
    last_device_ping_ms: number;
    last_operator_ping_ms: number;
    transport_device: 'WS' | 'HTTPS';
    operator_ws_count: number;
    closed: boolean;
  } | null {
    const sess = this.sessions.get(sessionId);
    if (!sess) return null;
    return {
      has_frame: Boolean(sess.frameBuffer) && !sess.closed,
      frame_seq: sess.frameSeq,
      frame_width: sess.frameWidth,
      frame_height: sess.frameHeight,
      frame_updated_at: sess.frameUpdatedAt,
      last_device_ping_ms: sess.lastDevicePingMs,
      last_operator_ping_ms: sess.lastOperatorPingMs,
      transport_device: sess.deviceWs ? 'WS' : 'HTTPS',
      operator_ws_count: sess.operatorWsClients.size,
      closed: sess.closed,
    };
  }

  public touchOperator(sessionId: string, nowMs = Date.now()): boolean {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return false;
    sess.lastOperatorPingMs = nowMs;
    if (nowMs - sess.lastDbOperatorPingMs >= REMOTE_ASSIST_DB_PING_THROTTLE_MS) {
      sess.lastDbOperatorPingMs = nowMs;
      return true;
    }
    return false;
  }

  public touchDevice(sessionId: string, nowMs = Date.now()): boolean {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return false;
    sess.lastDevicePingMs = nowMs;
    if (nowMs - sess.lastDbDevicePingMs >= REMOTE_ASSIST_DB_PING_THROTTLE_MS) {
      sess.lastDbDevicePingMs = nowMs;
      return true;
    }
    return false;
  }

  /**
   * Interoperabilidade WS ↔ HTTPS:
   * - Se a TV Box estiver conectada por WebSocket, entrega o input instantaneamente via Text `0x1`
   *   SEM duplicar na fila HTTP.
   * - Se a TV Box estiver usando polling HTTPS, enfileira na fila FIFO em RAM e acorda long-poll.
   */
  public dispatchOrEnqueueInput(
    sessionId: string,
    action: RemoteAssistInputAction,
    nowMs = Date.now(),
  ): { seq: number; queueDepth: number; deliveredViaWs: boolean; item: RemoteAssistQueuedInput } | null {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return null;

    sess.inputSeq += 1;
    const item: RemoteAssistQueuedInput = {
      ...action,
      seq: sess.inputSeq,
      queued_at: new Date(nowMs).toISOString(),
    };
    sess.lastOperatorPingMs = nowMs;

    if (sess.deviceWs) {
      try {
        const sent = sess.deviceWs.sendJson({ type: 'INPUT', input: item });
        if (sent) {
          return {
            seq: item.seq,
            queueDepth: sess.inputs.length,
            deliveredViaWs: true,
            item,
          };
        }
      } catch {
        // Fallback automático para a fila HTTP se o socket da TV falhou ao escrever
      }
    }

    while (sess.inputs.length >= REMOTE_ASSIST_MAX_INPUT_QUEUE) {
      sess.inputs.shift();
    }
    sess.inputs.push(item);
    this.wakeWaiters(sess);

    return {
      seq: item.seq,
      queueDepth: sess.inputs.length,
      deliveredViaWs: false,
      item,
    };
  }

  public enqueueInput(
    sessionId: string,
    action: RemoteAssistInputAction,
    nowMs = Date.now(),
  ): { seq: number; queueDepth: number } | null {
    const res = this.dispatchOrEnqueueInput(sessionId, action, nowMs);
    if (!res) return null;
    return { seq: res.seq, queueDepth: res.queueDepth };
  }

  public drainInputs(sessionId: string, afterSeq?: number | null): RemoteAssistQueuedInput[] {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return [];

    if (typeof afterSeq === 'number' && Number.isFinite(afterSeq) && afterSeq >= 0) {
      sess.inputs = sess.inputs.filter((item) => item.seq > afterSeq);
    }
    if (sess.inputs.length === 0) return [];
    return sess.inputs.splice(0, sess.inputs.length);
  }

  public async waitForInputsOrEnd(
    sessionId: string,
    waitMs: number,
    afterSeq?: number | null,
  ): Promise<{ ended: boolean; inputs: RemoteAssistQueuedInput[] }> {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) {
      return { ended: true, inputs: [] };
    }

    const immediate = this.drainInputs(sessionId, afterSeq);
    if (immediate.length > 0) {
      return { ended: false, inputs: immediate };
    }

    const clampedWait = Math.min(REMOTE_ASSIST_MAX_WAIT_MS, Math.max(0, Math.floor(waitMs)));
    if (clampedWait <= 0) {
      return { ended: sess.closed, inputs: [] };
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const onWake = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sess.waiters.delete(onWake);
        resolve();
      };
      const timer = setTimeout(onWake, clampedWait);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      sess.waiters.add(onWake);
    });

    const latest = this.sessions.get(sessionId);
    if (!latest || latest.closed) {
      return { ended: true, inputs: [] };
    }

    return {
      ended: false,
      inputs: this.drainInputs(sessionId, afterSeq),
    };
  }

  public closeSession(sessionId: string, endReason = 'SESSION_ENDED'): void {
    // Invalida qualquer ticket WS pendente para esta sessão
    for (const [key, rec] of this.wsTickets.entries()) {
      if (rec.sessionId === sessionId) {
        this.wsTickets.delete(key);
      }
    }

    const sess = this.sessions.get(sessionId);
    if (!sess) return;
    sess.closed = true;
    sess.frameBuffer = null;
    sess.inputs = [];

    const endedPayload = { type: 'ENDED', session_id: sessionId, reason: endReason };
    const devWs = sess.deviceWs;
    sess.deviceWs = null;
    if (devWs) {
      try {
        devWs.sendJson(endedPayload);
        devWs.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, endReason);
      } catch {
        // Ignora erro ao encerrar socket da TV
      }
    }

    const ops = Array.from(sess.operatorWsClients);
    sess.operatorWsClients.clear();
    for (const op of ops) {
      try {
        op.sendJson(endedPayload);
        op.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, endReason);
      } catch {
        // Ignora erro ao encerrar socket do operador
      }
    }

    this.wakeWaiters(sess);
    this.sessions.delete(sessionId);
  }

  public hasSession(sessionId: string): boolean {
    const sess = this.sessions.get(sessionId);
    return Boolean(sess && !sess.closed);
  }

  public getActiveCount(): number {
    return this.sessions.size;
  }

  public startSweeper(
    sweepFn: () => Promise<void> | void,
    intervalMs = REMOTE_ASSIST_SWEEP_INTERVAL_MS,
  ): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
    }
    this.sweepTimer = setInterval(() => {
      this.pruneExpiredTickets();
      void Promise.resolve(sweepFn()).catch(() => {
        // Sweeper em background nunca derruba o processo
      });
    }, intervalMs);
    this.sweepTimer.unref();
  }

  public stop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.closeSession(sessionId, 'SERVER_SHUTDOWN');
    }
    this.wsTickets.clear();
  }

  private wakeWaiters(sess: RemoteAssistRamSession): void {
    if (sess.waiters.size === 0) return;
    const list = Array.from(sess.waiters);
    sess.waiters.clear();
    for (const wake of list) {
      try {
        wake();
      } catch {
        // Ignora erro de callback
      }
    }
  }
}
