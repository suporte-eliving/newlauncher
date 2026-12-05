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
}

interface RemoteAssistRamSession extends RemoteAssistRamSessionMeta {
  frameBuffer: Buffer | null;
  frameSeq: number;
  frameWidth: number | null;
  frameHeight: number | null;
  frameUpdatedAt: string | null;
  inputSeq: number;
  inputs: RemoteAssistQueuedInput[];
  waiters: Set<() => void>;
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
 * Hub 100% em memória RAM para relay de frames JPEG e fila FIFO de inputs do Acesso Remoto Visual.
 * REGRA P0: ZERO escrita de frames em disco, R2 ou banco de dados.
 */
export class RemoteAssistHub {
  private readonly sessions = new Map<string, RemoteAssistRamSession>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  public initSession(meta: RemoteAssistRamSessionMeta, nowMs = Date.now()): void {
    const existing = this.sessions.get(meta.sessionId);
    if (existing) {
      this.closeSession(meta.sessionId);
    }
    this.sessions.set(meta.sessionId, {
      ...meta,
      frameBuffer: null,
      frameSeq: 0,
      frameWidth: null,
      frameHeight: null,
      frameUpdatedAt: null,
      inputSeq: 0,
      inputs: [],
      waiters: new Set(),
      lastOperatorPingMs: nowMs,
      lastDevicePingMs: 0,
      lastDbOperatorPingMs: nowMs,
      lastDbDevicePingMs: 0,
      closed: false,
    });
  }

  public ensureSession(meta: RemoteAssistRamSessionMeta, nowMs = Date.now()): void {
    if (!this.sessions.has(meta.sessionId)) {
      this.initSession(meta, nowMs);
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
    sess.frameBuffer = Buffer.from(jpegBuffer);
    sess.frameSeq += 1;
    if (width !== null && Number.isFinite(width) && width > 0) {
      sess.frameWidth = Math.round(width);
    }
    if (height !== null && Number.isFinite(height) && height > 0) {
      sess.frameHeight = Math.round(height);
    }
    sess.frameUpdatedAt = new Date(nowMs).toISOString();
    sess.lastDevicePingMs = nowMs;

    const operatorActive =
      sess.lastOperatorPingMs > 0 && nowMs - sess.lastOperatorPingMs <= 30_000;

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

  public enqueueInput(
    sessionId: string,
    action: RemoteAssistInputAction,
    nowMs = Date.now(),
  ): { seq: number; queueDepth: number } | null {
    const sess = this.sessions.get(sessionId);
    if (!sess || sess.closed) return null;

    while (sess.inputs.length >= REMOTE_ASSIST_MAX_INPUT_QUEUE) {
      sess.inputs.shift();
    }
    sess.inputSeq += 1;
    const item: RemoteAssistQueuedInput = {
      ...action,
      seq: sess.inputSeq,
      queued_at: new Date(nowMs).toISOString(),
    };
    sess.inputs.push(item);
    sess.lastOperatorPingMs = nowMs;

    this.wakeWaiters(sess);

    return {
      seq: item.seq,
      queueDepth: sess.inputs.length,
    };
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

  public closeSession(sessionId: string): void {
    const sess = this.sessions.get(sessionId);
    if (!sess) return;
    sess.closed = true;
    sess.frameBuffer = null;
    sess.inputs = [];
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
      this.closeSession(sessionId);
    }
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
