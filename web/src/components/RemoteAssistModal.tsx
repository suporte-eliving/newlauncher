import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Clock,
  CornerDownLeft,
  Delete,
  Eye,
  EyeOff,
  Home,
  KeyRound,
  Layers,
  Menu,
  Monitor,
  PowerOff,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
  UserCheck,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type {
  CustomerItem,
  DeviceItem,
  DeviceScope,
  RemoteAssistInputPayload,
  RemoteAssistKey,
  RemoteAssistSession,
  RemoteAssistSessionStatus,
} from '../types/api';
import { ErrorBanner, Modal, StatusBadge } from './ui';

export interface RemoteAssistModalProps {
  device: DeviceItem | null;
  scope: DeviceScope;
  customer?: CustomerItem | null;
  onClose: () => void;
  onActionCompleted?: () => void | Promise<void>;
  /** Permite ajustar intervalo em testes sem afetar o padrão de produção. */
  framePollIntervalMs?: number;
  statusPollIntervalMs?: number;
}

interface TapRipple {
  id: number;
  xPercent: number;
  yPercent: number;
}

const CONSENT_TIMEOUT_SECONDS = 90;

function clampNormalized(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Number(Math.min(1, Math.max(0, value)).toFixed(4));
}

function isTerminalStatus(status?: RemoteAssistSessionStatus | string | null): boolean {
  return status === 'ENDED' || status === 'EXPIRED' || status === 'DENIED';
}

function formatEndReason(status: RemoteAssistSessionStatus, reason?: string | null): string {
  if (status === 'DENIED') {
    return 'O cliente recusou a permissão de suporte na tela da TV.';
  }
  if (status === 'EXPIRED' || reason === 'EXPIRED') {
    return 'O tempo máximo desta sessão expirou. Inicie uma nova sessão para continuar.';
  }
  switch ((reason || '').toUpperCase()) {
    case 'USER_STOPPED_ON_TV':
      return 'O cliente encerrou o compartilhamento diretamente na TV Box.';
    case 'PROJECTION_STOPPED':
      return 'A captura de tela foi interrompida pelo sistema Android da TV.';
    case 'IDLE_TIMEOUT':
      return 'Sessão encerrada automaticamente por inatividade (2 minutos).';
    case 'SUPERSEDED':
      return 'Sessão substituída por uma nova conexão de suporte.';
    case 'OPERATOR_STOPPED':
      return 'Sessão encerrada com segurança pelo operador.';
    default:
      return 'Sessão de acesso remoto encerrada.';
  }
}

export const RemoteAssistModal: React.FC<RemoteAssistModalProps> = ({
  device,
  scope,
  customer,
  onClose,
  onActionCompleted,
  framePollIntervalMs = 380,
  statusPollIntervalMs = 1500,
}) => {
  const idPrefix = useId().replace(/:/g, '');
  const [session, setSession] = useState<RemoteAssistSession | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendingInput, setSendingInput] = useState(false);
  const [guidingA11y, setGuidingA11y] = useState(false);

  // Tela ao vivo 16:9 + telemetria + transporte (WS Tempo Real com fallback automático HTTPS)
  const [transportMode, setTransportMode] = useState<'CONNECTING' | 'WS' | 'HTTPS'>('CONNECTING');
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [consentCountdown, setConsentCountdown] = useState<number>(CONSENT_TIMEOUT_SECONDS);
  const [ripples, setRipples] = useState<TapRipple[]>([]);

  // Caixa Enviar Texto / Login para a TV
  const [inputText, setInputText] = useState('');
  const [maskText, setMaskText] = useState(false);

  // Refs para lifecycle sem stale closures, WebSocket e limpeza segura de ObjectURL
  const activeSessionRef = useRef<{
    deviceId: string;
    sessionId: string;
    status: RemoteAssistSessionStatus;
  } | null>(null);
  const stoppedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const wsPingTimerRef = useRef<number | null>(null);
  const wsLastPingAtRef = useRef<number | null>(null);
  const frameUrlRef = useRef<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const frameSeqRef = useRef<number>(0);
  const frameTimestampsRef = useRef<number[]>([]);
  const pointerDownRef = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(
    null,
  );
  const skipNextClickRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const closeActiveWebSocket = useCallback((sendStopSignal = false) => {
    if (wsPingTimerRef.current !== null) {
      window.clearInterval(wsPingTimerRef.current);
      wsPingTimerRef.current = null;
    }
    wsLastPingAtRef.current = null;
    const currentWs = wsRef.current;
    wsRef.current = null;
    if (currentWs) {
      try {
        if (sendStopSignal && currentWs.readyState === WebSocket.OPEN) {
          currentWs.send(JSON.stringify({ type: 'STOP' }));
        }
      } catch {
        // ignora erro ao enviar STOP pelo socket durante encerramento
      }
      currentWs.onopen = null;
      currentWs.onmessage = null;
      currentWs.onerror = null;
      currentWs.onclose = null;
      try {
        if (
          currentWs.readyState === WebSocket.OPEN ||
          currentWs.readyState === WebSocket.CONNECTING
        ) {
          currentWs.close();
        }
      } catch {
        // ignora erro ao fechar WebSocket
      }
    }
  }, []);

  const applyIncomingFrameBlob = useCallback(
    (
      blob: Blob,
      meta?: { width?: number | null; height?: number | null; frameSeq?: number; etag?: string | null },
    ) => {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const nextUrl = URL.createObjectURL(blob);
        const prevUrl = frameUrlRef.current;
        frameUrlRef.current = nextUrl;
        setFrameUrl(nextUrl);
        if (prevUrl && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(prevUrl);
        }
      }
      if (meta?.etag) etagRef.current = meta.etag;
      if (typeof meta?.frameSeq === 'number' && meta.frameSeq > 0) {
        frameSeqRef.current = meta.frameSeq;
      } else {
        frameSeqRef.current += 1;
      }
      if (meta?.width && meta?.height) {
        setResolution({ width: meta.width, height: meta.height });
      }

      const stamp = Date.now();
      frameTimestampsRef.current = [
        ...frameTimestampsRef.current.filter((t) => stamp - t <= 4000),
        stamp,
      ];
      const count = frameTimestampsRef.current.length;
      if (count >= 2) {
        const spanSec = Math.max(0.5, (stamp - frameTimestampsRef.current[0]) / 1000);
        setFps(Number(((count - 1) / spanSec).toFixed(1)));
      } else {
        setFps(1);
      }
    },
    [],
  );

  const revokeCurrentFrameUrl = useCallback(() => {
    if (frameUrlRef.current) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(frameUrlRef.current);
      }
      frameUrlRef.current = null;
    }
    setFrameUrl(null);
  }, []);

  const stopActiveSessionSilently = useCallback(() => {
    const active = activeSessionRef.current;
    closeActiveWebSocket(Boolean(active && !stoppedRef.current && !isTerminalStatus(active.status)));
    if (!active || stoppedRef.current || isTerminalStatus(active.status)) {
      return;
    }
    stoppedRef.current = true;
    void apiClient.stopRemoteAssist(scope, active.deviceId, active.sessionId).catch(() => {});
  }, [scope, closeActiveWebSocket]);

  const startNewSession = useCallback(
    async (targetDevice: DeviceItem) => {
      stopActiveSessionSilently();
      revokeCurrentFrameUrl();
      etagRef.current = null;
      frameSeqRef.current = 0;
      frameTimestampsRef.current = [];
      activeSessionRef.current = null;
      stoppedRef.current = false;

      setStarting(true);
      setError(null);
      setNotice(null);
      setSession(null);
      setTransportMode('CONNECTING');
      setResolution(null);
      setLatencyMs(null);
      setFps(0);
      setConsentCountdown(CONSENT_TIMEOUT_SECONDS);

      try {
        const created = await apiClient.startRemoteAssist(scope, targetDevice.id, {
          mode: 'VIEW_AND_CONTROL',
          ttl_seconds: 900,
        });
        activeSessionRef.current = {
          deviceId: targetDevice.id,
          sessionId: created.session_id,
          status: created.status,
        };
        setSession(created);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Não foi possível iniciar o acesso remoto visual nesta TV Box.',
        );
      } finally {
        setStarting(false);
      }
    },
    [scope, revokeCurrentFrameUrl, stopActiveSessionSilently],
  );

  // Inicia automaticamente ao abrir com um device e encerra ao desmontar/trocar
  useEffect(() => {
    if (!device) {
      stopActiveSessionSilently();
      revokeCurrentFrameUrl();
      activeSessionRef.current = null;
      setSession(null);
      setError(null);
      setNotice(null);
      setInputText('');
      return;
    }

    void startNewSession(device);

    return () => {
      stopActiveSessionSilently();
      revokeCurrentFrameUrl();
      activeSessionRef.current = null;
    };
  }, [device, startNewSession, stopActiveSessionSilently, revokeCurrentFrameUrl]);

  // Countdown de 90s enquanto aguarda consentimento na TV
  useEffect(() => {
    if (!session || session.status !== 'PENDING_CONSENT') return;
    setConsentCountdown(CONSENT_TIMEOUT_SECONDS);
    const timer = window.setInterval(() => {
      setConsentCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session?.session_id, session?.status]);

  // Polling de status enquanto aguarda consentimento (PENDING_CONSENT)
  useEffect(() => {
    if (!device || !session || session.status !== 'PENDING_CONSENT') return;
    let cancelled = false;

    const pollStatus = async () => {
      if (cancelled) return;
      try {
        const updated = await apiClient.getRemoteAssistStatus(
          scope,
          device.id,
          session.session_id,
        );
        if (cancelled) return;
        if (activeSessionRef.current?.sessionId === updated.session_id) {
          activeSessionRef.current.status = updated.status;
        }
        setSession(updated);
      } catch {
        // mantém tentando até consentir ou expirar
      }
    };

    const timer = window.setInterval(() => {
      void pollStatus();
    }, statusPollIntervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [device, scope, session?.session_id, session?.status, statusPollIntervalMs]);

  // Upgrade automático para WebSocket Tempo Real (v5.1.0) com fallback transparente para HTTPS (v5.0.0)
  useEffect(() => {
    if (!device || !session || session.status !== 'ACTIVE') {
      closeActiveWebSocket(false);
      return;
    }

    if (typeof WebSocket === 'undefined') {
      setTransportMode('HTTPS');
      return;
    }

    let cancelled = false;
    setTransportMode('CONNECTING');

    const fallbackToHttps = () => {
      if (cancelled) return;
      closeActiveWebSocket(false);
      setTransportMode('HTTPS');
    };

    const connectWebSocket = async () => {
      let ticketInfo = null;
      try {
        ticketInfo = await apiClient.requestRemoteAssistWsTicket(
          scope,
          device.id,
          session.session_id,
        );
      } catch {
        fallbackToHttps();
        return;
      }

      if (cancelled) return;
      if (!ticketInfo?.ticket || !ticketInfo.ws_path) {
        fallbackToHttps();
        return;
      }

      let ws: WebSocket;
      try {
        const wsUrl = apiClient.buildWebSocketUrl(ticketInfo.ws_path);
        ws = new WebSocket(wsUrl);
        ws.binaryType = 'blob';
      } catch {
        fallbackToHttps();
        return;
      }

      wsRef.current = ws;

      const sendPing = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        wsLastPingAtRef.current =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        try {
          ws.send(JSON.stringify({ type: 'PING' }));
        } catch {
          fallbackToHttps();
        }
      };

      ws.onopen = () => {
        if (cancelled) {
          closeActiveWebSocket(false);
          return;
        }
        setTransportMode('WS');
        sendPing();
        if (wsPingTimerRef.current !== null) {
          window.clearInterval(wsPingTimerRef.current);
        }
        wsPingTimerRef.current = window.setInterval(sendPing, 20_000);
      };

      ws.onmessage = (event: MessageEvent) => {
        if (cancelled) return;
        const data = event.data;

        if (typeof Blob !== 'undefined' && data instanceof Blob) {
          applyIncomingFrameBlob(data);
          return;
        }

        if (data instanceof ArrayBuffer) {
          applyIncomingFrameBlob(new Blob([data], { type: 'image/jpeg' }));
          return;
        }

        if (typeof data === 'string') {
          try {
            const parsed = JSON.parse(data) as Record<string, unknown>;
            const msgType = String(parsed.type ?? '').toUpperCase();
            if (msgType === 'PONG') {
              if (wsLastPingAtRef.current !== null) {
                const nowMs =
                  typeof performance !== 'undefined' ? performance.now() : Date.now();
                setLatencyMs(Math.max(1, Math.round(nowMs - wsLastPingAtRef.current)));
                wsLastPingAtRef.current = null;
              }
              return;
            }
            if (msgType === 'STATUS') {
              const nextStatusRaw = String(parsed.status ?? '').toUpperCase();
              const nextStatus: RemoteAssistSessionStatus | undefined =
                nextStatusRaw === 'ACTIVE' ||
                nextStatusRaw === 'ENDED' ||
                nextStatusRaw === 'EXPIRED' ||
                nextStatusRaw === 'DENIED' ||
                nextStatusRaw === 'PENDING_CONSENT'
                  ? nextStatusRaw
                  : undefined;
              const width =
                typeof parsed.frame_width === 'number' && parsed.frame_width > 0
                  ? parsed.frame_width
                  : null;
              const height =
                typeof parsed.frame_height === 'number' && parsed.frame_height > 0
                  ? parsed.frame_height
                  : null;
              if (width && height) {
                setResolution({ width, height });
              }
              if (typeof parsed.frame_seq === 'number' && parsed.frame_seq > 0) {
                frameSeqRef.current = parsed.frame_seq;
              }
              setSession((prev) => {
                if (!prev) return prev;
                const resolvedStatus = nextStatus ?? prev.status;
                if (activeSessionRef.current?.sessionId === prev.session_id) {
                  activeSessionRef.current.status = resolvedStatus;
                }
                return {
                  ...prev,
                  status: resolvedStatus,
                  control_capable:
                    typeof parsed.control_capable === 'boolean'
                      ? parsed.control_capable
                      : prev.control_capable,
                  mode:
                    parsed.mode === 'VIEW_ONLY' || parsed.mode === 'VIEW_AND_CONTROL'
                      ? parsed.mode
                      : prev.mode,
                  frame_width: width ?? prev.frame_width,
                  frame_height: height ?? prev.frame_height,
                };
              });
              if (nextStatus && isTerminalStatus(nextStatus)) {
                closeActiveWebSocket(false);
              }
              return;
            }
            if (msgType === 'ENDED') {
              const endReason =
                typeof parsed.reason === 'string' ? parsed.reason : null;
              if (activeSessionRef.current?.sessionId === session.session_id) {
                activeSessionRef.current.status = 'ENDED';
              }
              setSession((prev) =>
                prev ? { ...prev, status: 'ENDED', end_reason: endReason } : prev,
              );
              closeActiveWebSocket(false);
            }
          } catch {
            // ignora mensagem textual malformada
          }
        }
      };

      ws.onerror = () => {
        if (cancelled) return;
        const active = activeSessionRef.current;
        if (active && !isTerminalStatus(active.status)) {
          fallbackToHttps();
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        const active = activeSessionRef.current;
        if (active && !stoppedRef.current && !isTerminalStatus(active.status)) {
          fallbackToHttps();
        }
      };
    };

    void connectWebSocket();

    return () => {
      cancelled = true;
      closeActiveWebSocket(false);
    };
  }, [
    device,
    scope,
    session?.session_id,
    session?.status,
    applyIncomingFrameBlob,
    closeActiveWebSocket,
  ]);

  // Polling inteligente de frames JPEG em memória (HTTPS fallback v5.0.0 — pausado quando WS está ativo)
  useEffect(() => {
    if (!device || !session || session.status !== 'ACTIVE' || transportMode !== 'HTTPS') return;
    let cancelled = false;
    let iteration = 0;
    let timeoutId: number | null = null;
    const abortController = new AbortController();

    const pollLoop = async () => {
      if (cancelled) return;
      iteration += 1;
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const res = await apiClient.fetchRemoteAssistFrame(scope, device.id, session.session_id, {
          etag: etagRef.current,
          afterSeq: frameSeqRef.current > 0 ? frameSeqRef.current : undefined,
          signal: abortController.signal,
        });
        if (cancelled) return;

        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        setLatencyMs(Math.max(1, Math.round(nowMs - startedAt)));

        if (res.status === 'FRAME' && res.blob) {
          applyIncomingFrameBlob(res.blob, {
            etag: res.etag,
            frameSeq: res.frameSeq,
            width: res.width,
            height: res.height,
          });
        } else if (res.status === 'ENDED' || isTerminalStatus(res.sessionStatus)) {
          const nextStatus: RemoteAssistSessionStatus =
            res.sessionStatus === 'EXPIRED'
              ? 'EXPIRED'
              : res.sessionStatus === 'DENIED'
                ? 'DENIED'
                : 'ENDED';
          if (activeSessionRef.current?.sessionId === session.session_id) {
            activeSessionRef.current.status = nextStatus;
          }
          setSession((prev) => (prev ? { ...prev, status: nextStatus } : prev));
          return;
        }

        // Sincroniza status / control_capable periodicamente
        if (iteration % 6 === 0) {
          const statusCheck = await apiClient
            .getRemoteAssistStatus(scope, device.id, session.session_id)
            .catch(() => null);
          if (!cancelled && statusCheck) {
            if (activeSessionRef.current?.sessionId === statusCheck.session_id) {
              activeSessionRef.current.status = statusCheck.status;
            }
            setSession(statusCheck);
            if (isTerminalStatus(statusCheck.status)) return;
          }
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
      }

      if (!cancelled) {
        timeoutId = window.setTimeout(() => {
          void pollLoop();
        }, framePollIntervalMs);
      }
    };

    void pollLoop();

    return () => {
      cancelled = true;
      abortController.abort();
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    device,
    scope,
    session?.session_id,
    session?.status,
    transportMode,
    framePollIntervalMs,
    applyIncomingFrameBlob,
  ]);

  const canControl = Boolean(
    session &&
      session.status === 'ACTIVE' &&
      session.mode === 'VIEW_AND_CONTROL' &&
      session.control_capable,
  );

  const isViewOnly = Boolean(
    session &&
      session.status === 'ACTIVE' &&
      (!session.control_capable || session.mode === 'VIEW_ONLY'),
  );

  const sendInput = useCallback(
    async (payload: RemoteAssistInputPayload, feedbackMsg?: string) => {
      if (!device || !session || session.status !== 'ACTIVE') return;
      if (!canControl) {
        setNotice(
          'Esta TV está em modo Somente Visualização. Ative o Assistente de Acessibilidade para controlar à distância.',
        );
        return;
      }
      setSendingInput(true);
      setError(null);
      try {
        const ws = wsRef.current;
        if (
          transportMode === 'WS' &&
          ws &&
          typeof WebSocket !== 'undefined' &&
          ws.readyState === WebSocket.OPEN
        ) {
          try {
            ws.send(JSON.stringify({ type: 'INPUT', payload }));
            if (feedbackMsg) setNotice(feedbackMsg);
            return;
          } catch {
            closeActiveWebSocket(false);
            setTransportMode('HTTPS');
          }
        }
        await apiClient.sendRemoteAssistInput(scope, device.id, session.session_id, payload);
        if (feedbackMsg) setNotice(feedbackMsg);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Não foi possível enviar o comando para a tela da TV.',
        );
      } finally {
        setSendingInput(false);
      }
    },
    [device, session, canControl, scope, transportMode, closeActiveWebSocket],
  );

  // Atalhos de teclado do operador (apenas fora de inputs/textarea/select)
  useEffect(() => {
    if (!device || !canControl) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      let mappedKey: RemoteAssistKey | null = null;
      if (event.key === 'ArrowUp') mappedKey = 'DPAD_UP';
      else if (event.key === 'ArrowDown') mappedKey = 'DPAD_DOWN';
      else if (event.key === 'ArrowLeft') mappedKey = 'DPAD_LEFT';
      else if (event.key === 'ArrowRight') mappedKey = 'DPAD_RIGHT';
      else if (event.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') mappedKey = 'DPAD_CENTER';
      else if (event.key === 'Backspace') mappedKey = 'BACK';

      if (mappedKey) {
        event.preventDefault();
        void sendInput({ type: 'KEY', key: mappedKey });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [device, canControl, sendInput]);

  const addTapRipple = (x: number, y: number) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setRipples((prev) => [...prev.slice(-4), { id, xPercent: x * 100, yPercent: y * 100 }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((item) => item.id !== id));
    }, 420);
  };

  const resolveNormalizedPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = stageRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0.5, y: 0.5 };
    return {
      x: clampNormalized((clientX - rect.left) / rect.width),
      y: clampNormalized((clientY - rect.top) / rect.height),
    };
  };

  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canControl) return;
    const pt = resolveNormalizedPoint(event.clientX, event.clientY);
    pointerDownRef.current = {
      x: pt.x,
      y: pt.y,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  };

  const handleStagePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start || !canControl) return;

    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (Math.hypot(dx, dy) > 28) {
      const end = resolveNormalizedPoint(event.clientX, event.clientY);
      skipNextClickRef.current = true;
      addTapRipple(end.x, end.y);
      void sendInput({
        type: 'SWIPE',
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        duration_ms: 260,
      });
    }
  };

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (skipNextClickRef.current) {
      skipNextClickRef.current = false;
      return;
    }
    if (!session || session.status !== 'ACTIVE') return;
    const { x, y } = resolveNormalizedPoint(event.clientX, event.clientY);
    if (!canControl) {
      setNotice(
        'Modo Somente Visualização ativo. Clique em "Guiar Acessibilidade na TV" para habilitar toque e controle remoto.',
      );
      return;
    }
    addTapRipple(x, y);
    void sendInput({ type: 'TAP', x, y, duration_ms: 60 });
  };

  const handleSendText = async (submit: boolean) => {
    const text = inputText;
    if (!text) return;
    await sendInput(
      { type: 'INPUT_TEXT', text, submit },
      submit ? 'Texto enviado com Enter para a tela da TV.' : 'Texto enviado para a tela da TV.',
    );
    setInputText('');
  };

  const handleSendCustomerCredential = async (kind: 'username' | 'password') => {
    const username = (customer?.tv_username || device?.customer_tv_username || '').trim();
    const password = (customer?.tv_password || '').trim();
    if (kind === 'username' && username) {
      await sendInput(
        { type: 'INPUT_TEXT', text: username, submit: false },
        'Usuário do cliente enviado para o campo ativo na TV.',
      );
    } else if (kind === 'password' && password) {
      await sendInput(
        { type: 'INPUT_TEXT', text: password, submit: true },
        'Senha do cliente enviada com Enter para o campo ativo na TV.',
      );
    }
  };

  const handleOpenAccessibilityGuide = async () => {
    if (!device) return;
    setGuidingA11y(true);
    setError(null);
    try {
      await apiClient.sendRemoteCommand(scope, device.id, 'OPEN_ACCESSIBILITY_GUIDE', {
        reason: 'OPERATOR_GUIDED_SETUP',
        highlight_features: ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'],
      });
      setNotice(
        'Guia do Assistente de Acessibilidade enviado para a TV! Assim que ativar, o controle remoto será liberado.',
      );
      await onActionCompleted?.();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao abrir guia do Assistente de Acessibilidade na TV.',
      );
    } finally {
      setGuidingA11y(false);
    }
  };

  const handleManualStop = async () => {
    const active = activeSessionRef.current;
    closeActiveWebSocket(Boolean(active && !stoppedRef.current && !isTerminalStatus(active.status)));
    if (active && !stoppedRef.current && !isTerminalStatus(active.status)) {
      stoppedRef.current = true;
      try {
        await apiClient.stopRemoteAssist(scope, active.deviceId, active.sessionId);
      } catch {
        // ignora se já finalizada
      }
      active.status = 'ENDED';
      setSession((prev) =>
        prev ? { ...prev, status: 'ENDED', end_reason: 'OPERATOR_STOPPED' } : prev,
      );
    }
    revokeCurrentFrameUrl();
    setNotice('Sessão encerrada com segurança.');
  };

  const handleModalClose = () => {
    stopActiveSessionSilently();
    revokeCurrentFrameUrl();
    onClose();
  };

  const availableCustomerUsername = (
    customer?.tv_username ||
    device?.customer_tv_username ||
    ''
  ).trim();
  const availableCustomerPassword = (customer?.tv_password || '').trim();

  const modalTitle = device
    ? `Acesso Remoto Visual — ${device.customer_name || device.alias || device.model}`
    : 'Acesso Remoto Visual';

  return (
    <Modal
      open={Boolean(device)}
      size="lg"
      title={modalTitle}
      subtitle="Sala de controle ao vivo em memória (zero gravação em disco). Clique na tela ou use o controle remoto virtual."
      onClose={handleModalClose}
    >
      {device ? (
        <div
          data-testid="remote-assist-modal"
          className="nl-ra-container"
          aria-busy={starting}
        >
          {/* Barra superior de status, capacidade e encerramento */}
          <div className="nl-ra-topbar">
            <div className="nl-row" style={{ gap: 8 }}>
              {session?.status === 'ACTIVE' ? (
                canControl ? (
                  <StatusBadge tone="success">
                    <ShieldCheck size={12} aria-hidden="true" />
                    <span data-testid="remote-assist-mode-badge">Controle Total Ativo</span>
                  </StatusBadge>
                ) : (
                  <StatusBadge tone="warning">
                    <Eye size={12} aria-hidden="true" />
                    <span data-testid="remote-assist-mode-badge">Somente Visualização</span>
                  </StatusBadge>
                )
              ) : session?.status === 'PENDING_CONSENT' ? (
                <StatusBadge tone="primary">
                  <Clock size={12} aria-hidden="true" />
                  <span data-testid="remote-assist-mode-badge">
                    Aguardando OK na TV ({consentCountdown}s)
                  </span>
                </StatusBadge>
              ) : session && isTerminalStatus(session.status) ? (
                <StatusBadge tone={session.status === 'DENIED' ? 'danger' : 'neutral'}>
                  <PowerOff size={12} aria-hidden="true" />
                  <span data-testid="remote-assist-mode-badge">
                    {session.status === 'DENIED'
                      ? 'Recusado na TV'
                      : session.status === 'EXPIRED'
                        ? 'Sessão Expirada'
                        : 'Sessão Encerrada'}
                  </span>
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral">
                  <Monitor size={12} aria-hidden="true" /> Conectando...
                </StatusBadge>
              )}

              {session?.status === 'ACTIVE' ? (
                transportMode === 'WS' ? (
                  <StatusBadge tone="success">
                    <Zap size={11} aria-hidden="true" />
                    <span data-testid="remote-assist-transport-badge">Tempo Real (WS)</span>
                  </StatusBadge>
                ) : transportMode === 'HTTPS' ? (
                  <StatusBadge tone="primary">
                    <Wifi size={11} aria-hidden="true" />
                    <span data-testid="remote-assist-transport-badge">HTTPS</span>
                  </StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">
                    <RefreshCw size={11} aria-hidden="true" />
                    <span data-testid="remote-assist-transport-badge">Conectando...</span>
                  </StatusBadge>
                )
              ) : null}

              {resolution ? (
                <span className="nl-ra-telemetry-chip nl-tabular" data-testid="remote-assist-res">
                  {resolution.width}x{resolution.height}
                </span>
              ) : null}
              {session?.status === 'ACTIVE' ? (
                <span className="nl-ra-telemetry-chip nl-tabular" data-testid="remote-assist-fps">
                  {fps.toFixed(1)} FPS
                </span>
              ) : null}
              {latencyMs !== null && session?.status === 'ACTIVE' ? (
                <span
                  className="nl-ra-telemetry-chip nl-tabular"
                  data-testid="remote-assist-latency"
                >
                  {latencyMs} ms
                </span>
              ) : null}
            </div>

            <div className="nl-row" style={{ gap: 8 }}>
              {session && isTerminalStatus(session.status) ? (
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-primary"
                  disabled={starting}
                  data-testid="remote-assist-restart-btn"
                  onClick={() => void startNewSession(device)}
                >
                  <RefreshCw size={14} aria-hidden="true" /> Iniciar Nova Sessão
                </button>
              ) : (
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-danger"
                  disabled={starting || !session}
                  data-testid="remote-assist-stop-btn"
                  onClick={() => void handleManualStop()}
                >
                  <PowerOff size={14} aria-hidden="true" /> Encerrar Sessão
                </button>
              )}
            </div>
          </div>

          {/* Banner Somente Visualização com botão 1-clique para Acessibilidade */}
          {isViewOnly ? (
            <div
              className="nl-banner nl-banner-warning"
              role="status"
              aria-live="polite"
              data-testid="remote-assist-view-only-banner"
              style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <div className="nl-row" style={{ gap: 8, flex: '1 1 260px' }}>
                <AlertTriangle size={17} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>
                  <strong>
                    Somente Visualização (ative o Assistente de Acessibilidade para controlar à
                    distância)
                  </strong>
                </span>
              </div>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-primary"
                disabled={guidingA11y}
                aria-busy={guidingA11y}
                data-testid="remote-assist-open-a11y-btn"
                onClick={() => void handleOpenAccessibilityGuide()}
              >
                <Sparkles size={14} aria-hidden="true" />
                {guidingA11y ? 'Enviando guia...' : 'Guiar Acessibilidade na TV'}
              </button>
            </div>
          ) : null}

          {error ? (
            <ErrorBanner message={error} onRetry={() => void startNewSession(device)} />
          ) : null}

          {notice ? (
            <div
              className="nl-banner nl-banner-success"
              role="status"
              aria-live="polite"
              data-testid="remote-assist-notice"
            >
              <CheckCircle2 size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{notice}</span>
            </div>
          ) : null}

          {/* Corpo Principal da Sala de Controle (Tela 16:9 + Controle Virtual) */}
          <div className="nl-ra-workspace">
            {/* Coluna Esquerda: Tela 16:9 ao vivo */}
            <div className="nl-ra-stage-col">
              <div
                ref={stageRef}
                role="region"
                aria-label={`Tela ao vivo da TV Box ${device.alias || device.model}`}
                className={`nl-ra-screen-stage ${canControl ? 'interactive' : ''}`}
                data-testid="remote-assist-screen-stage"
                onPointerDown={handleStagePointerDown}
                onPointerUp={handleStagePointerUp}
                onClick={handleStageClick}
              >
                {frameUrl && session?.status === 'ACTIVE' ? (
                  <img
                    src={frameUrl}
                    alt={`Tela ao vivo da TV Box ${device.alias || device.model}`}
                    className="nl-ra-screen-img"
                    data-testid="remote-assist-live-frame"
                    draggable={false}
                  />
                ) : (
                  <div className="nl-ra-screen-placeholder" role="status" aria-live="polite">
                    {starting ? (
                      <>
                        <RefreshCw size={28} aria-hidden="true" style={{ color: '#7dd3fc' }} />
                        <strong>Solicitando acesso seguro à TV Box...</strong>
                        <span className="nl-helper">
                          Conectando em modo de baixa latência (sem gravação em disco).
                        </span>
                      </>
                    ) : session?.status === 'PENDING_CONSENT' ? (
                      <div
                        className="nl-ra-consent-card"
                        data-testid="remote-assist-consent-banner"
                      >
                        <Clock size={28} aria-hidden="true" style={{ color: '#38bdf8' }} />
                        <strong style={{ fontSize: 15 }}>
                          Peça ao cliente para apertar OK em &apos;Permitir Suporte&apos; na TV
                        </strong>
                        <span className="nl-helper nl-tabular">
                          Aguardando confirmação na TV Box • tempo restante:{' '}
                          <strong>{consentCountdown}s</strong>
                        </span>
                      </div>
                    ) : session && isTerminalStatus(session.status) ? (
                      <div
                        className="nl-ra-consent-card"
                        data-testid="remote-assist-ended-banner"
                      >
                        <PowerOff size={28} aria-hidden="true" style={{ color: '#fca5a5' }} />
                        <strong>{formatEndReason(session.status, session.end_reason)}</strong>
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            void startNewSession(device);
                          }}
                        >
                          <RefreshCw size={14} aria-hidden="true" /> Pedir Acesso Novamente
                        </button>
                      </div>
                    ) : (
                      <>
                        <Monitor size={28} aria-hidden="true" style={{ color: '#6ee7b7' }} />
                        <strong>Conexão aceita! Aguardando primeiro quadro da TV...</strong>
                        <span className="nl-helper">
                          A imagem ao vivo aparecerá aqui em poucos instantes.
                        </span>
                      </>
                    )}
                  </div>
                )}

                {/* Feedback visual de clique TAP (ripple suave, sem scale(0)) */}
                {ripples.map((r) => (
                  <span
                    key={r.id}
                    className="nl-ra-tap-ripple"
                    aria-hidden="true"
                    style={{ left: `${r.xPercent}%`, top: `${r.yPercent}%` }}
                  />
                ))}
              </div>

              <div className="nl-helper">
                {canControl
                  ? 'Dica: clique em qualquer ponto da tela 16:9 para tocar na TV, arraste para rolar ou use as setas do teclado.'
                  : 'Sessão protegida com consentimento na TV e transporte 100% em memória.'}
              </div>
            </div>

            {/* Coluna Direita: Controle Remoto Virtual + Enviar Texto / Login */}
            <aside className="nl-ra-controls-col" aria-label="Controle remoto virtual e envio de texto">
              {/* Bloco Controle Remoto Virtual */}
              <section className="nl-ra-panel" aria-label="Controle remoto virtual">
                <div className="nl-between" style={{ gap: 6 }}>
                  <strong style={{ fontSize: 13.5 }}>Controle Remoto Virtual</strong>
                  <span className="nl-helper" style={{ fontSize: 11.5 }}>
                    {canControl ? 'Pronto' : 'Aguardando controle'}
                  </span>
                </div>

                {/* D-Pad em cruz ergonômica */}
                <div className="nl-ra-dpad" role="group" aria-label="Direcional D-Pad da TV">
                  <span aria-hidden="true" />
                  <button
                    type="button"
                    className="nl-ra-key-btn"
                    disabled={!canControl || sendingInput}
                    aria-label="Seta para cima"
                    data-testid="ra-key-DPAD_UP"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DPAD_UP' })}
                  >
                    <ArrowUp size={18} aria-hidden="true" />
                  </button>
                  <span aria-hidden="true" />

                  <button
                    type="button"
                    className="nl-ra-key-btn"
                    disabled={!canControl || sendingInput}
                    aria-label="Seta para esquerda"
                    data-testid="ra-key-DPAD_LEFT"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DPAD_LEFT' })}
                  >
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="nl-ra-key-btn nl-ra-key-ok"
                    disabled={!canControl || sendingInput}
                    aria-label="Confirmar OK"
                    data-testid="ra-key-DPAD_CENTER"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DPAD_CENTER' })}
                  >
                    OK
                  </button>
                  <button
                    type="button"
                    className="nl-ra-key-btn"
                    disabled={!canControl || sendingInput}
                    aria-label="Seta para direita"
                    data-testid="ra-key-DPAD_RIGHT"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DPAD_RIGHT' })}
                  >
                    <ArrowRight size={18} aria-hidden="true" />
                  </button>

                  <span aria-hidden="true" />
                  <button
                    type="button"
                    className="nl-ra-key-btn"
                    disabled={!canControl || sendingInput}
                    aria-label="Seta para baixo"
                    data-testid="ra-key-DPAD_DOWN"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DPAD_DOWN' })}
                  >
                    <ArrowDown size={18} aria-hidden="true" />
                  </button>
                  <span aria-hidden="true" />
                </div>

                {/* Navegação: Voltar, Início, Menu, Recentes */}
                <div className="nl-ra-nav-grid" role="group" aria-label="Botões de navegação da TV">
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    data-testid="ra-key-BACK"
                    onClick={() => void sendInput({ type: 'KEY', key: 'BACK' })}
                  >
                    <Undo2 size={15} aria-hidden="true" /> Voltar
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    data-testid="ra-key-HOME"
                    onClick={() => void sendInput({ type: 'KEY', key: 'HOME' })}
                  >
                    <Home size={15} aria-hidden="true" /> Início
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    data-testid="ra-key-MENU"
                    onClick={() => void sendInput({ type: 'KEY', key: 'MENU' })}
                  >
                    <Menu size={15} aria-hidden="true" /> Menu
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    data-testid="ra-key-RECENTS"
                    onClick={() => void sendInput({ type: 'KEY', key: 'RECENTS' })}
                  >
                    <Layers size={15} aria-hidden="true" /> Recentes
                  </button>
                </div>

                {/* Volume & Teclas auxiliares */}
                <div className="nl-ra-vol-grid" role="group" aria-label="Controle de volume e edição">
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    aria-label="Diminuir volume"
                    data-testid="ra-key-VOLUME_DOWN"
                    onClick={() => void sendInput({ type: 'KEY', key: 'VOLUME_DOWN' })}
                  >
                    <Volume1 size={15} aria-hidden="true" /> Vol -
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    aria-label="Silenciar TV"
                    data-testid="ra-key-VOLUME_MUTE"
                    onClick={() => void sendInput({ type: 'KEY', key: 'VOLUME_MUTE' })}
                  >
                    <VolumeX size={15} aria-hidden="true" /> Mudo
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    aria-label="Aumentar volume"
                    data-testid="ra-key-VOLUME_UP"
                    onClick={() => void sendInput({ type: 'KEY', key: 'VOLUME_UP' })}
                  >
                    <Volume2 size={15} aria-hidden="true" /> Vol +
                  </button>
                  <button
                    type="button"
                    className="nl-ra-action-key"
                    disabled={!canControl || sendingInput}
                    aria-label="Apagar caractere"
                    data-testid="ra-key-DEL"
                    onClick={() => void sendInput({ type: 'KEY', key: 'DEL' })}
                  >
                    <Delete size={15} aria-hidden="true" /> Apagar
                  </button>
                </div>
              </section>

              {/* Bloco Enviar Texto / Login para a TV */}
              <section className="nl-ra-panel" aria-label="Enviar texto ou login para a TV">
                <strong style={{ fontSize: 13.5 }}>Enviar Texto / Login para a TV</strong>

                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-input-text`} className="nl-label">
                    Digite usuário, senha ou texto
                  </label>
                  <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <input
                      id={`${idPrefix}-input-text`}
                      type={maskText ? 'password' : 'text'}
                      className="nl-input"
                      data-testid="remote-assist-text-input"
                      autoComplete="off"
                      disabled={!canControl}
                      placeholder={
                        canControl
                          ? 'Ex.: usuario123 ou senha...'
                          : 'Disponível quando Controle Total estiver ativo'
                      }
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && inputText.length > 0) {
                          e.preventDefault();
                          void handleSendText(true);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary"
                      style={{ minWidth: 44, padding: '0 10px' }}
                      aria-label={maskText ? 'Mostrar texto digitado' : 'Ocultar senha'}
                      aria-pressed={maskText}
                      data-testid="remote-assist-toggle-secret"
                      onClick={() => setMaskText((prev) => !prev)}
                    >
                      {maskText ? (
                        <Eye size={15} aria-hidden="true" />
                      ) : (
                        <EyeOff size={15} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="nl-ra-text-actions">
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    disabled={!canControl || sendingInput || !inputText}
                    data-testid="remote-assist-send-text-btn"
                    onClick={() => void handleSendText(false)}
                  >
                    <Send size={14} aria-hidden="true" /> Enviar
                  </button>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-primary"
                    disabled={!canControl || sendingInput || !inputText}
                    data-testid="remote-assist-send-enter-btn"
                    onClick={() => void handleSendText(true)}
                  >
                    <CornerDownLeft size={14} aria-hidden="true" /> Enviar + Enter
                  </button>
                </div>

                {(availableCustomerUsername || availableCustomerPassword) ? (
                  <div className="nl-ra-quick-creds">
                    <span className="nl-helper" style={{ fontSize: 11.5 }}>
                      Credenciais salvas do cliente (1 clique):
                    </span>
                    <div className="nl-row" style={{ gap: 6 }}>
                      {availableCustomerUsername ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-secondary"
                          disabled={!canControl || sendingInput}
                          data-testid="remote-assist-send-customer-user"
                          onClick={() => void handleSendCustomerCredential('username')}
                        >
                          <UserCheck size={13} aria-hidden="true" /> Enviar Usuário
                        </button>
                      ) : null}
                      {availableCustomerPassword ? (
                        <button
                          type="button"
                          className="nl-btn nl-btn-sm nl-btn-warning"
                          disabled={!canControl || sendingInput}
                          data-testid="remote-assist-send-customer-pass"
                          onClick={() => void handleSendCustomerCredential('password')}
                        >
                          <KeyRound size={13} aria-hidden="true" /> Enviar Senha + Enter
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </section>
            </aside>
          </div>

          <div
            className="nl-modal-actions"
            style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12 }}
          >
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              data-testid="remote-assist-close-btn"
              onClick={handleModalClose}
            >
              Fechar e Encerrar
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
};
