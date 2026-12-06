import crypto from 'node:crypto';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { runWithRlsContext } from '../../db/adapter.js';
import { asBool } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, sha256Hex, timingSafeEqualHex } from '../../shared/crypto.js';
import { AppError } from '../../shared/errors.js';
import { extractClientIp } from '../../shared/http.js';
import { logStructured } from '../../shared/logger.js';
import { authenticateDeviceToken } from '../auth/guard.js';
import {
  isValidJpegMagicBytes,
  REMOTE_ASSIST_MAX_FRAME_BYTES,
  REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED,
  validateRemoteAssistInputPayload,
  type RemoteAssistWsPeer,
} from './hub.js';
import {
  evaluateSessionLifecycle,
  isOpenStatus,
  terminateSessionRow,
  type RemoteAssistSessionRow,
} from './routes.js';

const WS_RFC6455_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_MAX_BINARY_FRAME_BYTES = 600_000; // Margem acima do teto JPEG 512 KB
const WS_MAX_TEXT_FRAME_BYTES = 16_384; // 16 KB
const WS_MAX_CONTROL_FRAME_BYTES = 125;
const WS_BACKPRESSURE_HIGH_WATER_BYTES = 1_048_576; // 1 MB
const WS_PING_INTERVAL_MS = 25_000;
const WS_ZOMBIE_TIMEOUT_MS = 60_000;

const OPERATOR_WS_REGEX = /^\/api\/v1\/ws\/remote-assist\/operator\/([^/]+)\/?$/;
const DEVICE_WS_REGEX = /^\/api\/v1\/ws\/remote-assist\/device\/([^/]+)\/?$/;

export function computeWebSocketAcceptKey(secWebSocketKey: string): string {
  return crypto
    .createHash('sha1')
    .update(`${secWebSocketKey.trim()}${WS_RFC6455_GUID}`, 'utf8')
    .digest('base64');
}

export function encodeServerWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len <= 65_535) {
    headerLen = 4;
  } else if (len > 65_535) {
    headerLen = 10;
  }

  const out = Buffer.allocUnsafe(headerLen + len);
  out[0] = 0x80 | (opcode & 0x0f); // FIN=1, RSV=0

  if (len < 126) {
    out[1] = len;
  } else if (len <= 65_535) {
    out[1] = 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }

  payload.copy(out, headerLen);
  return out;
}

function buildCloseFramePayload(code: number, reason?: string): Buffer {
  const safeCode = Number.isInteger(code) && code >= 1000 && code <= 4999 ? code : 1000;
  const reasonBuf = reason ? Buffer.from(reason, 'utf8').subarray(0, 123) : Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(2 + reasonBuf.length);
  buf.writeUInt16BE(safeCode, 0);
  if (reasonBuf.length > 0) {
    reasonBuf.copy(buf, 2);
  }
  return buf;
}

function rejectUpgrade(
  socket: Duplex,
  statusCode: number,
  statusText: string,
  code: string,
  message: string,
): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({
    success: false,
    error: { code, message },
  });
  const response =
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
    `Content-Type: application/json; charset=utf-8\r\n` +
    `Content-Length: ${Buffer.byteLength(body)}\r\n` +
    `Connection: close\r\n\r\n` +
    body;
  try {
    socket.end(response);
  } catch {
    socket.destroy();
  }
}

function isAllowedOperatorOrigin(
  req: http.IncomingMessage,
  corsOrigins: string[],
  publicApiBaseUrl: string,
): boolean {
  const rawOrigin = req.headers.origin;
  const origin = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin)?.trim();
  if (!origin) return true; // Clientes sem Origin (não-browser / testes diretos)

  if (corsOrigins.includes('*') || corsOrigins.includes(origin)) {
    return true;
  }

  try {
    const parsedOrigin = new URL(origin);
    const reqHost = (req.headers.host ?? '').trim().toLowerCase();
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
      return true;
    }
    const pubUrl = new URL(publicApiBaseUrl);
    if (parsedOrigin.origin.toLowerCase() === pubUrl.origin.toLowerCase()) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

class Rfc6455ServerConnection implements RemoteAssistWsPeer {
  public readonly id = randomId();
  private readonly socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private fragOpcode: number | null = null;
  private fragChunks: Buffer[] = [];
  private fragBytes = 0;
  private closed = false;
  private lastActivityMs = Date.now();
  private readonly pingTimer: ReturnType<typeof setInterval>;

  constructor(
    socket: Duplex,
    private readonly handlers: {
      onText: (text: string) => void;
      onBinary: (payload: Buffer) => void;
      onClose: () => void;
    },
  ) {
    this.socket = socket;

    this.socket.on('data', (chunk: Buffer) => {
      this.onData(chunk);
    });
    this.socket.on('close', () => {
      this.markClosed();
    });
    this.socket.on('end', () => {
      this.markClosed();
    });
    this.socket.on('error', () => {
      this.markClosed();
    });

    this.pingTimer = setInterval(() => {
      if (this.closed || this.socket.destroyed) {
        this.markClosed();
        return;
      }
      if (Date.now() - this.lastActivityMs > WS_ZOMBIE_TIMEOUT_MS) {
        this.destroy();
        return;
      }
      this.sendControlFrame(0x9, Buffer.alloc(0));
    }, WS_PING_INTERVAL_MS);
    this.pingTimer.unref();
  }

  public feedInitialBuffer(head: Buffer): void {
    if (head.length > 0 && !this.closed) {
      this.onData(head);
    }
  }

  public sendBinaryFrame(jpegBuffer: Buffer): boolean {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return false;
    // Backpressure: descarta frame intermediário se o cliente estiver lento (> 1 MB na fila)
    if (this.socket.writableLength > WS_BACKPRESSURE_HIGH_WATER_BYTES) {
      return false;
    }
    try {
      this.socket.write(encodeServerWsFrame(0x2, jpegBuffer));
      return true;
    } catch {
      this.markClosed();
      return false;
    }
  }

  public sendJson(payload: Record<string, unknown>): boolean {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return false;
    try {
      const buf = Buffer.from(JSON.stringify(payload), 'utf8');
      this.socket.write(encodeServerWsFrame(0x1, buf));
      return true;
    } catch {
      this.markClosed();
      return false;
    }
  }

  public close(code = 1000, reason?: string): void {
    if (this.closed) return;
    const payload = buildCloseFramePayload(code, reason);
    try {
      if (!this.socket.destroyed && this.socket.writable) {
        this.socket.end(encodeServerWsFrame(0x8, payload));
      } else {
        this.socket.destroy();
      }
    } catch {
      this.socket.destroy();
    }
    this.markClosed();
  }

  public destroy(): void {
    try {
      this.socket.destroy();
    } catch {
      // Ignora erro no destroy
    }
    this.markClosed();
  }

  private sendControlFrame(opcode: number, payload: Buffer): void {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return;
    try {
      this.socket.write(encodeServerWsFrame(opcode, payload.subarray(0, WS_MAX_CONTROL_FRAME_BYTES)));
    } catch {
      this.markClosed();
    }
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pingTimer);
    this.buffer = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    this.fragOpcode = null;
    try {
      this.handlers.onClose();
    } catch {
      // Ignora erro de cleanup
    }
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.lastActivityMs = Date.now();
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (!this.closed && this.buffer.length >= 2) {
      const b0 = this.buffer[0]!;
      const b1 = this.buffer[1]!;

      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      const len7 = b1 & 0x7f;

      if (rsv !== 0) {
        this.close(1002, 'RSV_BITS_UNSUPPORTED');
        return;
      }
      // RFC 6455 §5.1: frames cliente -> servidor DEVEM estar mascarados
      if (!masked) {
        this.close(1002, 'CLIENT_FRAME_MUST_BE_MASKED');
        return;
      }

      const isControl = opcode === 0x8 || opcode === 0x9 || opcode === 0xa;
      const isData = opcode === 0x0 || opcode === 0x1 || opcode === 0x2;
      if (!isControl && !isData) {
        this.close(1002, 'UNSUPPORTED_OPCODE');
        return;
      }
      if (isControl && (!fin || len7 > WS_MAX_CONTROL_FRAME_BYTES)) {
        this.close(1002, 'INVALID_CONTROL_FRAME');
        return;
      }

      let offset = 2;
      let payloadLen = len7;
      if (len7 === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len7 === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(WS_MAX_BINARY_FRAME_BYTES)) {
          this.close(1009, 'FRAME_TOO_LARGE');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const effectiveOpcode = opcode === 0x0 ? this.fragOpcode : opcode;
      if (opcode === 0x0 && this.fragOpcode === null) {
        this.close(1002, 'UNEXPECTED_CONTINUATION');
        return;
      }
      if ((opcode === 0x1 || opcode === 0x2) && this.fragOpcode !== null) {
        this.close(1002, 'FRAGMENT_IN_PROGRESS');
        return;
      }

      const maxForType =
        effectiveOpcode === 0x2
          ? WS_MAX_BINARY_FRAME_BYTES
          : effectiveOpcode === 0x1
            ? WS_MAX_TEXT_FRAME_BYTES
            : WS_MAX_CONTROL_FRAME_BYTES;

      if (payloadLen > maxForType || (!isControl && this.fragBytes + payloadLen > maxForType)) {
        this.close(1009, 'MESSAGE_TOO_BIG');
        return;
      }

      const totalFrameLen = offset + 4 + payloadLen;
      if (this.buffer.length < totalFrameLen) {
        return; // Aguarda próximo chunk TCP
      }

      const mask0 = this.buffer[offset]!;
      const mask1 = this.buffer[offset + 1]!;
      const mask2 = this.buffer[offset + 2]!;
      const mask3 = this.buffer[offset + 3]!;
      const payloadStart = offset + 4;
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        const m = (i & 3) === 0 ? mask0 : (i & 3) === 1 ? mask1 : (i & 3) === 2 ? mask2 : mask3;
        unmasked[i] = this.buffer[payloadStart + i]! ^ m;
      }

      this.buffer = this.buffer.subarray(totalFrameLen);

      if (opcode === 0x9) {
        // PING -> responde PONG imediato
        this.sendControlFrame(0xa, unmasked);
        continue;
      }
      if (opcode === 0xa) {
        // PONG -> atividade já atualizada acima
        continue;
      }
      if (opcode === 0x8) {
        const clientCloseCode = unmasked.length >= 2 ? unmasked.readUInt16BE(0) : 1000;
        this.close(clientCloseCode >= 1000 && clientCloseCode <= 4999 ? clientCloseCode : 1000);
        return;
      }

      // Frames de dados (0x1 Text, 0x2 Binary, 0x0 Continuation)
      if (!fin) {
        if (opcode !== 0x0) {
          this.fragOpcode = opcode;
        }
        this.fragChunks.push(unmasked);
        this.fragBytes += unmasked.length;
        continue;
      }

      let finalOpcode = opcode;
      let finalPayload = unmasked;
      if (opcode === 0x0) {
        finalOpcode = this.fragOpcode!;
        this.fragChunks.push(unmasked);
        finalPayload = Buffer.concat(this.fragChunks, this.fragBytes + unmasked.length);
        this.fragOpcode = null;
        this.fragChunks = [];
        this.fragBytes = 0;
      }

      if (finalOpcode === 0x1) {
        this.handlers.onText(finalPayload.toString('utf8'));
      } else if (finalOpcode === 0x2) {
        this.handlers.onBinary(finalPayload);
      }
    }
  }
}

export function attachRemoteAssistWebSocketServer(
  server: http.Server,
  app: AppContext,
): { close: () => void } {
  const activeConnections = new Set<Rfc6455ServerConnection>();

  const completeUpgradeHandshake = (req: http.IncomingMessage, socket: Duplex): boolean => {
    const upgradeHeader = String(req.headers.upgrade ?? '').trim().toLowerCase();
    const connectionHeader = String(req.headers.connection ?? '').toLowerCase();
    const wsKey = String(req.headers['sec-websocket-key'] ?? '').trim();
    const wsVersion = String(req.headers['sec-websocket-version'] ?? '').trim();

    if (
      upgradeHeader !== 'websocket' ||
      !connectionHeader.includes('upgrade') ||
      !wsKey ||
      (wsVersion && wsVersion !== '13')
    ) {
      rejectUpgrade(
        socket,
        400,
        'Bad Request',
        'INVALID_WEBSOCKET_UPGRADE',
        'Cabeçalhos WebSocket RFC 6455 inválidos ou ausentes.',
      );
      return false;
    }

    const acceptKey = computeWebSocketAcceptKey(wsKey);
    const handshake =
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`;
    if ('setNoDelay' in socket && typeof (socket as { setNoDelay?: (noDelay?: boolean) => void }).setNoDelay === 'function') {
      (socket as { setNoDelay: (noDelay?: boolean) => void }).setNoDelay(true);
    }
    socket.write(handshake);
    return true;
  };

  const handleOperatorUpgrade = async (
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
    sessionId: string,
    url: URL,
    clientIp: string,
  ): Promise<void> => {
    if (!isAllowedOperatorOrigin(req, app.config.corsOrigins, app.config.publicApiBaseUrl)) {
      rejectUpgrade(
        socket,
        403,
        'Forbidden',
        'WEBSOCKET_ORIGIN_FORBIDDEN',
        'Origem não autorizada para conexão WebSocket de acesso remoto.',
      );
      return;
    }

    const ticket = url.searchParams.get('ticket')?.trim() ?? '';
    if (!ticket) {
      rejectUpgrade(
        socket,
        401,
        'Unauthorized',
        'MISSING_WS_TICKET',
        'Parâmetro ticket obrigatório para conexão WebSocket do operador.',
      );
      return;
    }

    const ticketData = app.remoteAssistHub.consumeWsTicket(ticket, sessionId);
    if (!ticketData) {
      rejectUpgrade(
        socket,
        401,
        'Unauthorized',
        'INVALID_OR_EXPIRED_WS_TICKET',
        'Ticket WebSocket inválido, expirado ou já utilizado.',
      );
      return;
    }

    await runWithRlsContext({ role: ticketData.role, tenantId: ticketData.tenantId }, async () => {
      const session = await app.db.queryOne<RemoteAssistSessionRow>(
        'SELECT * FROM remote_assist_sessions WHERE id = ? AND tenant_id = ? AND device_id = ?',
        [sessionId, ticketData.tenantId, ticketData.deviceId],
      );
      if (!session) {
        rejectUpgrade(
          socket,
          410,
          'Gone',
          'SESSION_ENDED',
          'Sessão de acesso remoto não encontrada ou encerrada.',
        );
        return;
      }

      const nowMs = Date.now();
      const current = await evaluateSessionLifecycle(app, session, nowMs, clientIp);
      if (!isOpenStatus(current.status)) {
        rejectUpgrade(
          socket,
          410,
          'Gone',
          'SESSION_ENDED',
          'A sessão de acesso remoto já foi encerrada ou expirou.',
        );
        return;
      }

      if (!completeUpgradeHandshake(req, socket)) {
        return;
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

      let conn!: Rfc6455ServerConnection;
      conn = new Rfc6455ServerConnection(socket, {
        onText: (rawText) => {
          void runWithRlsContext(
            { role: ticketData.role, tenantId: ticketData.tenantId },
            async () => {
              let msg: Record<string, unknown>;
              try {
                const parsed = JSON.parse(rawText) as unknown;
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
                msg = parsed as Record<string, unknown>;
              } catch {
                conn.sendJson({
                  type: 'ERROR',
                  code: 'INVALID_JSON',
                  message: 'Mensagem WebSocket JSON malformada.',
                });
                return;
              }

              const msgType = typeof msg.type === 'string' ? msg.type.trim().toUpperCase() : '';
              const msgNowMs = Date.now();

              if (msgType === 'PING') {
                const shouldPersist = app.remoteAssistHub.touchOperator(sessionId, msgNowMs);
                if (shouldPersist) {
                  await app.db.execute(
                    'UPDATE remote_assist_sessions SET last_operator_ping_at = ? WHERE id = ? AND tenant_id = ?',
                    [new Date(msgNowMs).toISOString(), sessionId, ticketData.tenantId],
                  );
                }
                conn.sendJson({ type: 'PONG', ts: msgNowMs });
                return;
              }

              if (msgType === 'STOP') {
                const latestRow = await app.db.queryOne<RemoteAssistSessionRow>(
                  'SELECT * FROM remote_assist_sessions WHERE id = ? AND tenant_id = ?',
                  [sessionId, ticketData.tenantId],
                );
                if (latestRow && isOpenStatus(latestRow.status)) {
                  const updated = await terminateSessionRow(
                    app,
                    latestRow,
                    'ENDED',
                    'OPERATOR_STOPPED',
                    {
                      nowMs: msgNowMs,
                      notifyDeviceReason: 'OPERATOR_STOPPED',
                      actorUserId: ticketData.actorUserId,
                      ipAddress: clientIp,
                    },
                  );
                  await recordAuditLog(app.db, {
                    actorUserId: ticketData.actorUserId,
                    actorRole: ticketData.role,
                    targetTenantId: ticketData.tenantId,
                    action:
                      ticketData.role === 'super_admin'
                        ? 'MASTER_STOP_REMOTE_ASSIST'
                        : 'PARTNER_STOP_REMOTE_ASSIST',
                    entityType: 'remote_assist_session',
                    entityId: sessionId,
                    justification: 'Encerramento da sessão de Acesso Remoto Visual via WebSocket',
                    ipAddress: clientIp,
                    after: {
                      session_id: sessionId,
                      device_id: ticketData.deviceId,
                      status: updated.status,
                      end_reason: updated.end_reason,
                    },
                  });
                } else {
                  app.remoteAssistHub.closeSession(sessionId, 'OPERATOR_STOPPED');
                }
                return;
              }

              if (msgType === 'INPUT') {
                try {
                  app.rateLimiter.check(`ra-input:${sessionId}`, 360, 60_000);
                } catch {
                  conn.sendJson({
                    type: 'ERROR',
                    code: 'TOO_MANY_REQUESTS',
                    message: 'Limite de comandos de controle por minuto excedido.',
                  });
                  return;
                }

                const latestRow = await app.db.queryOne<RemoteAssistSessionRow>(
                  'SELECT * FROM remote_assist_sessions WHERE id = ? AND tenant_id = ?',
                  [sessionId, ticketData.tenantId],
                );
                if (!latestRow) {
                  conn.sendJson({ type: 'ENDED', session_id: sessionId, reason: 'SESSION_ENDED' });
                  conn.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, 'SESSION_ENDED');
                  return;
                }
                const live = await evaluateSessionLifecycle(app, latestRow, msgNowMs, clientIp);
                if (!isOpenStatus(live.status)) {
                  conn.sendJson({
                    type: 'ENDED',
                    session_id: sessionId,
                    reason: live.end_reason ?? live.status,
                  });
                  conn.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, live.end_reason ?? live.status);
                  return;
                }

                if (
                  live.status !== 'ACTIVE' ||
                  live.mode !== 'VIEW_AND_CONTROL' ||
                  !asBool(live.control_capable)
                ) {
                  conn.sendJson({
                    type: 'ERROR',
                    code: 'REMOTE_ASSIST_CONTROL_UNAVAILABLE',
                    message:
                      live.status !== 'ACTIVE'
                        ? 'A sessão de acesso remoto ainda não está ativa.'
                        : live.mode !== 'VIEW_AND_CONTROL'
                          ? 'Esta sessão está em modo somente visualização (VIEW_ONLY).'
                          : 'O controle remoto está indisponível nesta TV Box (Acessibilidade não ativada).',
                  });
                  return;
                }

                const rawPayload =
                  msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload)
                    ? (msg.payload as Record<string, unknown>)
                    : msg.input && typeof msg.input === 'object' && !Array.isArray(msg.input)
                      ? (msg.input as Record<string, unknown>)
                      : msg;

                let action;
                try {
                  action = validateRemoteAssistInputPayload(rawPayload);
                } catch (err) {
                  conn.sendJson({
                    type: 'ERROR',
                    code: err instanceof AppError ? err.code : 'INVALID_REMOTE_INPUT',
                    message: err instanceof Error ? err.message : 'Comando de entrada inválido.',
                  });
                  return;
                }

                const dispatched = app.remoteAssistHub.dispatchOrEnqueueInput(
                  sessionId,
                  action,
                  msgNowMs,
                );
                if (!dispatched) {
                  conn.sendJson({ type: 'ENDED', session_id: sessionId, reason: 'SESSION_ENDED' });
                  conn.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, 'SESSION_ENDED');
                  return;
                }

                const shouldPersist = app.remoteAssistHub.touchOperator(sessionId, msgNowMs);
                if (shouldPersist) {
                  await app.db.execute(
                    'UPDATE remote_assist_sessions SET last_operator_ping_at = ? WHERE id = ? AND tenant_id = ?',
                    [new Date(msgNowMs).toISOString(), sessionId, ticketData.tenantId],
                  );
                }

                // REGRA P0: JAMAIS logar `action.text`! Logar exclusivamente metadados seguros (`text_length`).
                if (action.type === 'INPUT_TEXT') {
                  logStructured('INFO', 'REMOTE_ASSIST_INPUT_TEXT_WS', {
                    session_id: sessionId,
                    device_id: ticketData.deviceId,
                    seq: dispatched.seq,
                    text_length: action.text.length,
                    submit: action.submit,
                    delivered_via_ws: dispatched.deliveredViaWs,
                  });
                }

                conn.sendJson({
                  type: 'INPUT_ACK',
                  seq: dispatched.seq,
                  delivered_via_ws: dispatched.deliveredViaWs,
                });
              }
            },
          ).catch(() => {
            // Falha isolada de mensagem não derruba o servidor
          });
        },
        onBinary: () => {
          // Operador não envia frames binários ao servidor
        },
        onClose: () => {
          activeConnections.delete(conn);
          app.remoteAssistHub.unregisterOperatorWs(sessionId, conn);
        },
      });

      activeConnections.add(conn);
      app.remoteAssistHub.registerOperatorWs(sessionId, conn, nowMs);

      // Envia estado inicial e último frame já em RAM (se existir) imediatamente ao conectar
      const initialStatus = app.remoteAssistHub.buildStatusMessage(sessionId, {
        status: current.status,
        controlCapable: asBool(current.control_capable),
        mode: current.mode,
      });
      if (initialStatus) {
        conn.sendJson(initialStatus);
      }
      const existingFrame = app.remoteAssistHub.getFrame(sessionId);
      if (existingFrame) {
        conn.sendBinaryFrame(existingFrame.buffer);
      }

      conn.feedInitialBuffer(head);
    });
  };

  const handleDeviceUpgrade = async (
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
    sessionId: string,
    clientIp: string,
  ): Promise<void> => {
    const rawAuth = req.headers.authorization;
    const authHeader = (Array.isArray(rawAuth) ? rawAuth[0] : rawAuth) ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      rejectUpgrade(
        socket,
        401,
        'Unauthorized',
        'INVALID_DEVICE_TOKEN',
        'Cabeçalho Authorization Bearer ausente no upgrade WebSocket da TV Box.',
      );
      return;
    }
    const bearerToken = authHeader.slice('Bearer '.length).trim();

    const rawAssist = req.headers['x-assist-token'];
    const assistToken = (Array.isArray(rawAssist) ? rawAssist[0] : rawAssist)?.trim() ?? '';

    await runWithRlsContext({ role: 'system', tenantId: null }, async () => {
      let dev;
      try {
        dev = await authenticateDeviceToken(app, bearerToken);
      } catch {
        rejectUpgrade(
          socket,
          401,
          'Unauthorized',
          'INVALID_DEVICE_TOKEN',
          'Token de dispositivo inválido ou revogado.',
        );
        return;
      }

      if (!assistToken) {
        await recordSecurityEvent(app.db, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          eventType: 'REMOTE_ASSIST_INVALID_TOKEN',
          severity: 'WARNING',
          ipAddress: clientIp,
          details: { session_id: sessionId, transport: 'WS', reason: 'missing_assist_token' },
        });
        rejectUpgrade(
          socket,
          401,
          'Unauthorized',
          'REMOTE_ASSIST_INVALID_TOKEN',
          'Cabeçalho X-Assist-Token obrigatório para WebSocket de acesso remoto.',
        );
        return;
      }

      const session = await app.db.queryOne<RemoteAssistSessionRow>(
        'SELECT * FROM remote_assist_sessions WHERE id = ? AND device_id = ? AND tenant_id = ?',
        [sessionId, dev.deviceId, dev.tenantId],
      );

      const tokenHash = sha256Hex(assistToken);
      if (!session || !timingSafeEqualHex(tokenHash, session.session_token_hash)) {
        await recordSecurityEvent(app.db, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          eventType: 'REMOTE_ASSIST_INVALID_TOKEN',
          severity: 'CRITICAL',
          ipAddress: clientIp,
          details: {
            session_id: sessionId,
            transport: 'WS',
            reason: session ? 'token_mismatch' : 'session_not_found_for_device',
          },
        });
        rejectUpgrade(
          socket,
          401,
          'Unauthorized',
          'REMOTE_ASSIST_INVALID_TOKEN',
          'Token de sessão de acesso remoto inválido ou não autorizado.',
        );
        return;
      }

      const nowMs = Date.now();
      const current = await evaluateSessionLifecycle(app, session, nowMs, clientIp);
      if (!isOpenStatus(current.status)) {
        rejectUpgrade(
          socket,
          410,
          'Gone',
          'SESSION_ENDED',
          'A sessão de acesso remoto já foi encerrada ou expirou.',
        );
        return;
      }

      if (!completeUpgradeHandshake(req, socket)) {
        return;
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

      let conn!: Rfc6455ServerConnection;
      conn = new Rfc6455ServerConnection(socket, {
        onBinary: (jpegPayload) => {
          if (jpegPayload.length > REMOTE_ASSIST_MAX_FRAME_BYTES) {
            conn.close(1009, 'FRAME_TOO_LARGE');
            return;
          }
          if (!isValidJpegMagicBytes(jpegPayload)) {
            conn.sendJson({
              type: 'ERROR',
              code: 'INVALID_JPEG_FRAME',
              message: 'Frame inválido: assinatura binária JPEG (FF D8 FF) não reconhecida.',
            });
            return;
          }

          const frameNowMs = Date.now();
          const stored = app.remoteAssistHub.putFrame(
            sessionId,
            jpegPayload,
            null,
            null,
            frameNowMs,
          );
          if (!stored) {
            conn.sendJson({ type: 'ENDED', session_id: sessionId, reason: 'SESSION_ENDED' });
            conn.close(REMOTE_ASSIST_WS_CLOSE_SESSION_ENDED, 'SESSION_ENDED');
            return;
          }

          const shouldPersist = app.remoteAssistHub.touchDevice(sessionId, frameNowMs);
          if (shouldPersist || stored.seq === 1) {
            void runWithRlsContext({ role: 'device', tenantId: dev.tenantId }, async () => {
              await app.db.execute(
                'UPDATE remote_assist_sessions SET last_device_ping_at = ? WHERE id = ? AND tenant_id = ?',
                [new Date(frameNowMs).toISOString(), sessionId, dev.tenantId],
              );
            }).catch(() => {
              // Melhor esforço no throttle de ping do DB
            });
          }
        },
        onText: (rawText) => {
          void runWithRlsContext({ role: 'device', tenantId: dev.tenantId }, async () => {
            let msg: Record<string, unknown>;
            try {
              const parsed = JSON.parse(rawText) as unknown;
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
              msg = parsed as Record<string, unknown>;
            } catch {
              return;
            }

            const msgType = typeof msg.type === 'string' ? msg.type.trim().toUpperCase() : '';
            const msgNowMs = Date.now();

            if (msgType === 'META') {
              const width =
                typeof msg.width === 'number' && Number.isFinite(msg.width) && msg.width > 0
                  ? Math.round(msg.width)
                  : null;
              const height =
                typeof msg.height === 'number' && Number.isFinite(msg.height) && msg.height > 0
                  ? Math.round(msg.height)
                  : null;
              app.remoteAssistHub.updateFrameDimensions(sessionId, width, height, true);
              app.remoteAssistHub.touchDevice(sessionId, msgNowMs);
              return;
            }

            if (msgType === 'PING') {
              const shouldPersist = app.remoteAssistHub.touchDevice(sessionId, msgNowMs);
              if (shouldPersist) {
                await app.db.execute(
                  'UPDATE remote_assist_sessions SET last_device_ping_at = ? WHERE id = ? AND tenant_id = ?',
                  [new Date(msgNowMs).toISOString(), sessionId, dev.tenantId],
                );
              }
              conn.sendJson({ type: 'PONG', ts: msgNowMs });
              return;
            }

            if (msgType === 'ENDED') {
              const reason =
                typeof msg.reason === 'string' && msg.reason.trim()
                  ? msg.reason.trim().slice(0, 120)
                  : 'USER_STOPPED_ON_TV';
              const latestRow = await app.db.queryOne<RemoteAssistSessionRow>(
                'SELECT * FROM remote_assist_sessions WHERE id = ? AND device_id = ? AND tenant_id = ?',
                [sessionId, dev.deviceId, dev.tenantId],
              );
              if (latestRow && isOpenStatus(latestRow.status)) {
                await terminateSessionRow(app, latestRow, 'ENDED', reason, {
                  nowMs: msgNowMs,
                  notifyDeviceReason: null,
                  ipAddress: clientIp,
                });
              } else {
                app.remoteAssistHub.closeSession(sessionId, reason);
              }
            }
          }).catch(() => {
            // Ignora erro isolado de frame de texto
          });
        },
        onClose: () => {
          activeConnections.delete(conn);
          app.remoteAssistHub.unregisterDeviceWs(sessionId, conn);
        },
      });

      activeConnections.add(conn);
      const pendingInputs = app.remoteAssistHub.registerDeviceWs(sessionId, conn, nowMs);

      // Entrega imediatamente inputs enfileirados antes da TV abrir o WebSocket (zero perda!)
      for (const item of pendingInputs) {
        conn.sendJson({ type: 'INPUT', input: item });
      }

      conn.feedInitialBuffer(head);
    });
  };

  const onUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    void (async () => {
      const clientIp = extractClientIp(req, app.config.trustProxyHops);
      try {
        app.rateLimiter.check(`ip-ra-ws:${clientIp}`, 180, 60_000);
      } catch {
        rejectUpgrade(
          socket,
          429,
          'Too Many Requests',
          'TOO_MANY_REQUESTS',
          'Limite de conexões WebSocket excedido. Aguarde alguns segundos.',
        );
        return;
      }

      let url: URL;
      try {
        url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      } catch {
        rejectUpgrade(socket, 400, 'Bad Request', 'INVALID_URL', 'URL WebSocket inválida.');
        return;
      }

      const opMatch = OPERATOR_WS_REGEX.exec(url.pathname);
      if (opMatch && opMatch[1]) {
        const sessionId = decodeURIComponent(opMatch[1]);
        await handleOperatorUpgrade(req, socket, head, sessionId, url, clientIp);
        return;
      }

      const devMatch = DEVICE_WS_REGEX.exec(url.pathname);
      if (devMatch && devMatch[1]) {
        const sessionId = decodeURIComponent(devMatch[1]);
        await handleDeviceUpgrade(req, socket, head, sessionId, clientIp);
        return;
      }

      rejectUpgrade(
        socket,
        404,
        'Not Found',
        'WS_ROUTE_NOT_FOUND',
        `Rota WebSocket ${url.pathname} não encontrada.`,
      );
    })().catch((err) => {
      logStructured('ERROR', 'REMOTE_ASSIST_WS_UPGRADE_ERROR', {
        path: req.url ?? '',
        message: err instanceof Error ? err.message : 'Erro interno no upgrade WebSocket',
      });
      rejectUpgrade(
        socket,
        500,
        'Internal Server Error',
        'INTERNAL_SERVER_ERROR',
        'Erro interno ao estabelecer conexão WebSocket.',
      );
    });
  };

  server.on('upgrade', onUpgrade);

  return {
    close: () => {
      server.off('upgrade', onUpgrade);
      for (const conn of Array.from(activeConnections)) {
        conn.destroy();
      }
      activeConnections.clear();
    },
  };
}
