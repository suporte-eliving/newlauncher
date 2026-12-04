import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileAudio,
  Lock,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError, isUpgradeRequiredError } from '../api/client';
import type {
  AiParsedCustomerCandidate,
  BulkCustomerInput,
  PartnerQuotaSummary,
  UpgradeItemCode,
} from '../types/api';
import { emitQuotasUpdated } from './PartnerQuotaBar';
import { Modal, StatusBadge } from './ui';

interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface EditableAiCustomerRow {
  localId: string;
  selected: boolean;
  name: string;
  phone: string;
  dueDay: string;
  monthlyPriceBrl: string;
  tvUsername: string;
  tvPassword: string;
  notes: string;
  confidenceLabel: 'Alta' | 'Média' | 'Revisar';
  confidenceTone: 'success' | 'warning' | 'danger';
}

export interface AiCustomerImportModalProps {
  open: boolean;
  onClose: () => void;
  quotas: PartnerQuotaSummary | null;
  onImported: (createdCount: number) => void;
  onRequestUpgrade: (itemCode: UpgradeItemCode, reason: string) => void;
  onFallbackManual?: () => void;
}

function isAiNotConfiguredError(err: unknown): boolean {
  if (err instanceof ApiClientError) {
    const code = (err.code || '').toUpperCase();
    if (
      code === 'AI_NOT_CONFIGURED' ||
      code === 'AI_PROVIDER_NOT_CONFIGURED' ||
      code === 'AI_UNAVAILABLE' ||
      err.status === 503
    ) {
      return true;
    }
    const msg = (err.message || '').toLowerCase();
    if (
      /chave\s*(de\s*)?api|api[_\s-]?key|openai|openrouter|ia\s*(ainda\s*)?n[ãa]o\s*(est[aá]\s*)?configurad/i.test(
        msg,
      )
    ) {
      return true;
    }
  }
  if (err instanceof Error) {
    const msg = (err.message || '').toLowerCase();
    if (/chave\s*(de\s*)?api|api[_\s-]?key|openai|openrouter|ai_not_configured/i.test(msg)) {
      return true;
    }
  }
  return false;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowWithSpeech;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function mapConfidence(raw?: number | 'HIGH' | 'MEDIUM' | 'LOW'): {
  label: 'Alta' | 'Média' | 'Revisar';
  tone: 'success' | 'warning' | 'danger';
} {
  if (raw === 'HIGH' || (typeof raw === 'number' && raw >= 0.8)) {
    return { label: 'Alta', tone: 'success' };
  }
  if (raw === 'LOW' || (typeof raw === 'number' && raw > 0 && raw < 0.55)) {
    return { label: 'Revisar', tone: 'danger' };
  }
  return { label: 'Média', tone: 'warning' };
}

function toEditableRow(item: AiParsedCustomerCandidate, index: number): EditableAiCustomerRow {
  const conf = mapConfidence(item.confidence);
  const priceBrl =
    typeof item.monthly_price_brl === 'number'
      ? item.monthly_price_brl
      : typeof item.monthly_fee_cents === 'number'
        ? item.monthly_fee_cents / 100
        : 35;

  return {
    localId: `ai-row-${Date.now()}-${index}`,
    selected: true,
    name: String(item.full_name || '').trim(),
    phone: String(item.phone || '').trim(),
    dueDay: item.due_day ? String(item.due_day) : String(Math.min(28, new Date().getDate())),
    monthlyPriceBrl: Number.isFinite(priceBrl) ? priceBrl.toFixed(2) : '35.00',
    tvUsername: String(item.app_username || '').trim(),
    tvPassword: String(item.app_password || '').trim(),
    notes: String(item.notes || '').trim(),
    confidenceLabel: conf.label,
    confidenceTone: conf.tone,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

function splitDataUrl(dataUrl: string, fallbackMime: string): { base64: string; mime: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mime: match[1], base64: match[2] };
  }
  return { mime: fallbackMime || 'image/jpeg', base64: dataUrl };
}

/**
 * Redimensiona e comprime imagem no navegador via <canvas> (máx. 1600px JPEG 0.82)
 * antes de enviar à API GPT-6 Luna, reduzindo tráfego e latência no celular.
 */
async function compressImageForAi(
  file: File,
  maxDimension = 1600,
): Promise<{ base64: string; mime: string; previewUrl: string }> {
  const rawDataUrl = await readFileAsDataUrl(file);
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const parts = splitDataUrl(rawDataUrl, file.type || 'image/jpeg');
    return { ...parts, previewUrl: rawDataUrl };
  }

  // Em ambientes sem suporte a Canvas 2D (ex.: testes jsdom), evita espera desnecessária por Image.onload
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
  if (isJsdom) {
    const parts = splitDataUrl(rawDataUrl, file.type || 'image/jpeg');
    return { ...parts, previewUrl: rawDataUrl };
  }
  try {
    const probeCanvas = document.createElement('canvas');
    if (typeof probeCanvas.getContext !== 'function' || !probeCanvas.getContext('2d')) {
      const parts = splitDataUrl(rawDataUrl, file.type || 'image/jpeg');
      return { ...parts, previewUrl: rawDataUrl };
    }
  } catch {
    const parts = splitDataUrl(rawDataUrl, file.type || 'image/jpeg');
    return { ...parts, previewUrl: rawDataUrl };
  }

  try {
    const compressedUrl = await new Promise<string>((resolve) => {
      const img = new Image();
      const timeoutId = window.setTimeout(() => resolve(rawDataUrl), 1200);
      img.onload = () => {
        window.clearTimeout(timeoutId);
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(rawDataUrl);
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        try {
          const jpeg = canvas.toDataURL('image/jpeg', 0.82);
          resolve(jpeg && jpeg.startsWith('data:image/') ? jpeg : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timeoutId);
        resolve(rawDataUrl);
      };
      img.src = rawDataUrl;
    });

    const parts = splitDataUrl(compressedUrl, file.type || 'image/jpeg');
    return { ...parts, previewUrl: compressedUrl };
  } catch {
    const parts = splitDataUrl(rawDataUrl, file.type || 'image/jpeg');
    return { ...parts, previewUrl: rawDataUrl };
  }
}

export const AiCustomerImportModal: React.FC<AiCustomerImportModalProps> = ({
  open,
  onClose,
  quotas,
  onImported,
  onRequestUpgrade,
  onFallbackManual,
}) => {
  const [mode, setMode] = useState<'PHOTO' | 'VOICE'>('PHOTO');
  const [promptHint, setPromptHint] = useState('');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/jpeg');
  const [compressing, setCompressing] = useState(false);

  // Modo Voz: Web Speech API + fallback áudio/MediaRecorder
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [recordingFallback, setRecordingFallback] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Análise IA e Revisão Editável
  const [analyzing, setAnalyzing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rows, setRows] = useState<EditableAiCustomerRow[]>([]);
  const [usageSummary, setUsageSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiUnavailable, setAiUnavailable] = useState(false);

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const aiQuota = quotas?.ai ?? null;
  const aiBlocked = Boolean(aiQuota && !aiQuota.allowed);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      setListening(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecordingFallback(false);
    } else {
      setError(null);
      setAiUnavailable(false);
    }
  }, [open]);

  const handleImageFileChange = async (file: File | null) => {
    if (!file) return;
    setCompressing(true);
    setError(null);
    try {
      const result = await compressImageForAi(file, 1600);
      setImageBase64(result.base64);
      setImageMime(result.mime);
      setImagePreviewUrl(result.previewUrl);
    } catch {
      setError('Não foi possível processar a imagem selecionada.');
    } finally {
      setCompressing(false);
    }
  };

  const handleToggleSpeech = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError(
        'Seu navegador não suporta ditado ao vivo. Use a opção de gravar ou enviar arquivo de áudio abaixo.',
      );
      return;
    }

    setError(null);
    const recognition = new Ctor();
    recognition.lang = 'pt-BR';
    recognition.continuous = true;
    recognition.interimResults = true;
    const baseText = transcript.trim();

    recognition.onresult = (event) => {
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        parts.push(event.results[i][0].transcript);
      }
      const spoken = parts.join(' ').trim();
      setTranscript(baseText ? `${baseText} ${spoken}` : spoken);
    };
    recognition.onerror = (ev) => {
      setListening(false);
      if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
      }
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const handleAudioFileTranscribe = async (file: File | null) => {
    if (!file) return;
    setTranscribing(true);
    setError(null);
    setAiUnavailable(false);
    try {
      const res = await apiClient.transcribeAudioWithAi(file);
      const text = (res.transcript_text || res.text || '').trim();
      if (text) {
        setTranscript((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
      } else {
        setError('Nenhum texto foi reconhecido neste áudio.');
      }
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        const itemCode: UpgradeItemCode =
          err.code === 'AI_DEMO_LIMIT_REACHED' || quotas?.is_trial
            ? 'ACTIVATE_PLAN_100'
            : 'AI_30_DAYS';
        onRequestUpgrade(itemCode, err.message);
        return;
      }
      if (isAiNotConfiguredError(err)) {
        setAiUnavailable(true);
        setError(null);
        return;
      }
      setError(
        err instanceof ApiClientError && err.status < 500
          ? err.message
          : 'Não foi possível transcrever este áudio agora. Você pode digitar os dados ou cadastrar manualmente.',
      );
    } finally {
      setTranscribing(false);
    }
  };

  const handleToggleFallbackRecord = async () => {
    if (recordingFallback && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingFallback(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Gravação direta indisponível neste dispositivo. Envie um áudio (.ogg, .m4a, .mp3) abaixo.');
      return;
    }

    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const audioFile = new File([blob], 'gravacao-voz.webm', { type: blob.type || 'audio/webm' });
        void handleAudioFileTranscribe(audioFile);
      };
      mediaRecorderRef.current = recorder;
      setRecordingFallback(true);
      recorder.start();
    } catch {
      setError('Permissão de microfone negada. Você pode digitar ou enviar um áudio do WhatsApp.');
    }
  };

  const handleAnalyze = async () => {
    if (mode === 'PHOTO' && !imageBase64) {
      setError('Selecione uma foto ou print de tela antes de analisar.');
      return;
    }
    if (mode === 'VOICE' && !transcript.trim()) {
      setError('Fale no microfone, envie um áudio ou digite os dados dos clientes para extrair.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setAiUnavailable(false);
    setUsageSummary(null);
    try {
      const res = await apiClient.parseCustomersWithAi(
        mode === 'PHOTO'
          ? {
              mode: 'PHOTO',
              image_base64: imageBase64 ?? undefined,
              image_mime: imageMime,
              prompt_hint: promptHint.trim() || undefined,
            }
          : {
              mode: 'VOICE_TEXT',
              transcript_text: transcript.trim(),
              prompt_hint: promptHint.trim() || undefined,
            },
      );
      if (!res.customers || res.customers.length === 0) {
        setError(
          'A IA não identificou clientes nessa entrada. Tente uma foto mais nítida ou informe nome e vencimento.',
        );
        return;
      }
      setRows(res.customers.map(toEditableRow));
      if (res.usage?.total_tokens) {
        setUsageSummary(
          `GPT-6 Luna identificou ${res.customers.length} cliente(s). Revise abaixo antes de confirmar.`,
        );
      } else {
        setUsageSummary(
          `GPT-6 Luna identificou ${res.customers.length} cliente(s). Revise todos os campos antes de salvar.`,
        );
      }
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        const itemCode: UpgradeItemCode =
          err.code === 'AI_DEMO_LIMIT_REACHED' || quotas?.is_trial
            ? 'ACTIVATE_PLAN_100'
            : 'AI_30_DAYS';
        onRequestUpgrade(itemCode, err.message);
        return;
      }
      if (isAiNotConfiguredError(err)) {
        setAiUnavailable(true);
        setError(null);
        return;
      }
      setError(
        err instanceof ApiClientError && err.status < 500
          ? err.message
          : 'Não foi possível usar a IA agora. Você pode fechar esta janela e cadastrar o cliente manualmente.',
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const updateRow = (localId: string, patch: Partial<EditableAiCustomerRow>) => {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, ...patch } : r)));
  };

  const removeRow = (localId: string) => {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  };

  const addEmptyRow = () => {
    setRows((prev) => [
      ...prev,
      {
        localId: `ai-row-${Date.now()}-${prev.length + 1}`,
        selected: true,
        name: '',
        phone: '',
        dueDay: String(Math.min(28, new Date().getDate())),
        monthlyPriceBrl: '35.00',
        tvUsername: '',
        tvPassword: '',
        notes: '',
        confidenceLabel: 'Alta',
        confidenceTone: 'success',
      },
    ]);
  };

  const selectedRows = rows.filter((r) => r.selected && r.name.trim().length > 0);

  const handleConfirmImport = async () => {
    if (selectedRows.length === 0) {
      setError('Selecione ao menos 1 cliente com nome preenchido para importar.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const payloadCustomers: BulkCustomerInput[] = selectedRows.map((r) => {
        const dueNum = Number(r.dueDay);
        const priceNum = Number(r.monthlyPriceBrl.replace(',', '.'));
        return {
          name: r.name.trim(),
          phone: r.phone.trim() || undefined,
          billing_due_day:
            Number.isFinite(dueNum) && dueNum >= 1 && dueNum <= 31 ? Math.floor(dueNum) : undefined,
          monthly_price_brl: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 35,
          show_due_date_on_tv: true,
          tv_username: r.tvUsername.trim() || undefined,
          tv_password: r.tvPassword.trim() || undefined,
          notes: r.notes.trim() || undefined,
        };
      });

      const res = await apiClient.bulkCreatePartnerCustomers({
        customers: payloadCustomers,
        source: mode === 'PHOTO' ? 'AI_PHOTO' : 'AI_VOICE',
      });
      emitQuotasUpdated();
      setRows([]);
      setImageBase64(null);
      setImagePreviewUrl(null);
      setTranscript('');
      setUsageSummary(null);
      onImported(res.created_count || payloadCustomers.length);
      onClose();
    } catch (err) {
      if (isUpgradeRequiredError(err)) {
        const itemCode: UpgradeItemCode =
          err.code === 'PLAN_CLIENT_LIMIT_REACHED'
            ? quotas?.is_trial
              ? 'ACTIVATE_PLAN_100'
              : 'EXTRA_100_CLIENTS'
            : quotas?.is_trial
              ? 'ACTIVATE_PLAN_100'
              : 'AI_30_DAYS';
        onRequestUpgrade(itemCode, err.message);
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao importar clientes revisados.',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      open={open}
      size="lg"
      title="Cadastro Inteligente por IA (GPT-6 Luna)"
      subtitle="Tire foto do caderno, print do WhatsApp ou fale os dados dos clientes — revise tudo antes de gravar."
      onClose={onClose}
    >
      <div
        data-testid="ai-customer-import-modal"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {/* Faixa de status da cota de IA */}
        {aiQuota ? (
          <div
            className={`nl-banner ${aiBlocked ? 'nl-banner-danger' : quotas?.is_trial ? 'nl-banner-warning' : 'nl-banner-info'}`}
            style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <div className="nl-row" style={{ gap: 8 }}>
              {aiBlocked ? <Lock size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
              <span>
                <strong>{aiQuota.badge_text}</strong>
                {!quotas?.is_trial && !aiBlocked ? (
                  <span className="nl-tabular" style={{ marginLeft: 8, opacity: 0.9 }}>
                    ({aiQuota.cycle_used}/{aiQuota.cycle_cap} no ciclo)
                  </span>
                ) : null}
              </span>
            </div>

            {aiBlocked ? (
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-primary"
                onClick={() =>
                  onRequestUpgrade(
                    quotas?.is_trial ? 'ACTIVATE_PLAN_100' : 'AI_30_DAYS',
                    aiQuota.blocked_reason || 'Libere o Cadastro Inteligente por IA GPT-6 Luna.',
                  )
                }
              >
                <Zap size={14} aria-hidden="true" />
                {quotas?.is_trial ? 'Ativar Plano R$ 100 (+7d IA)' : 'Liberar +30 dias (R$ 50)'}
              </button>
            ) : null}
          </div>
        ) : null}

        {aiUnavailable ? (
          <div
            className="nl-banner nl-banner-warning"
            role="status"
            aria-live="polite"
            data-testid="ai-not-configured-card"
            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}
          >
            <div className="nl-row" style={{ gap: 10, alignItems: 'flex-start' }}>
              <AlertTriangle size={19} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong>A Inteligência Artificial ainda está sendo ativada pelo administrador</strong>
                <span>
                  O cadastro por foto e voz (GPT-6 Luna) está em preparação na plataforma. Enquanto isso, você pode cadastrar seus clientes normalmente em poucos segundos pelo formulário rápido!
                </span>
              </div>
            </div>
            <div className="nl-row" style={{ justifyContent: 'flex-end', width: '100%' }}>
              <button
                type="button"
                className="nl-btn nl-btn-primary"
                style={{ minHeight: 44 }}
                data-testid="ai-fallback-manual-btn"
                onClick={() => {
                  onClose();
                  onFallbackManual?.();
                }}
              >
                Fechar e Cadastrar Manualmente
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="nl-banner nl-banner-danger" role="alert">
            {error}
          </div>
        ) : null}

        {usageSummary ? (
          <div className="nl-banner nl-banner-success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{usageSummary}</span>
          </div>
        ) : null}

        {/* Passo 1: Entrada (Foto / Print OU Fala / Áudio) */}
        {rows.length === 0 ? (
          <>
            <div role="tablist" aria-label="Modo de entrada da IA" className="nl-row" style={{ gap: 8 }}>
              <button
                id="ai-tab-photo"
                type="button"
                role="tab"
                aria-selected={mode === 'PHOTO'}
                aria-controls="ai-panel-photo"
                className={`nl-btn nl-btn-sm ${mode === 'PHOTO' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                onClick={() => setMode('PHOTO')}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setMode('VOICE');
                  }
                }}
              >
                <Camera size={15} aria-hidden="true" /> Foto / Print (Caderno ou Planilha)
              </button>
              <button
                id="ai-tab-voice"
                type="button"
                role="tab"
                aria-selected={mode === 'VOICE'}
                aria-controls="ai-panel-voice"
                className={`nl-btn nl-btn-sm ${mode === 'VOICE' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
                onClick={() => setMode('VOICE')}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setMode('PHOTO');
                  }
                }}
              >
                <Mic size={15} aria-hidden="true" /> Fala / Microfone (ou Áudio)
              </button>
            </div>

            {mode === 'PHOTO' ? (
              <div
                id="ai-panel-photo"
                role="tabpanel"
                aria-labelledby="ai-tab-photo"
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <div className="nl-dropzone">
                  <Camera size={26} color="var(--nl-info)" aria-hidden="true" />
                  <div>
                    <strong>Envie uma foto de caderno, print do WhatsApp ou planilha</strong>
                    <div className="nl-helper">
                      A imagem é redimensionada automaticamente no aparelho (máx. 1600px) para envio rápido. Aceita 1 ou dezenas de clientes de uma vez!
                    </div>
                  </div>
                  <div className="nl-row" style={{ justifyContent: 'center', gap: 8 }}>
                    <label className="nl-btn nl-btn-sm nl-btn-primary nl-file-btn" style={{ cursor: 'pointer' }}>
                      <Camera size={14} aria-hidden="true" /> Tirar Foto (Câmera)
                      <input
                        aria-label="Tirar foto com a câmera para cadastro por IA"
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="sr-only"
                        onChange={(e) => void handleImageFileChange(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    <label className="nl-btn nl-btn-sm nl-btn-secondary nl-file-btn" style={{ cursor: 'pointer' }}>
                      <Upload size={14} aria-hidden="true" /> Escolher Print / Imagem
                      <input
                        aria-label="Escolher imagem ou print para cadastro por IA"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/*"
                        className="sr-only"
                        onChange={(e) => void handleImageFileChange(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                  {compressing ? <span className="nl-helper" role="status">Otimizando imagem...</span> : null}
                  {imagePreviewUrl ? (
                    <img
                      src={imagePreviewUrl}
                      alt="Prévia da foto enviada para análise da IA"
                      style={{
                        maxHeight: 180,
                        maxWidth: '100%',
                        borderRadius: 10,
                        border: '1px solid var(--nl-border)',
                        objectFit: 'contain',
                      }}
                    />
                  ) : null}
                </div>

                <div className="nl-field">
                  <label htmlFor="ai-photo-hint" className="nl-label">
                    Dica opcional para a IA (ex.: valor padrão da mensalidade)
                  </label>
                  <input
                    id="ai-photo-hint"
                    className="nl-input"
                    placeholder="Ex.: Todos esses clientes pagam R$ 35 por mês"
                    value={promptHint}
                    onChange={(e) => setPromptHint(e.target.value)}
                  />
                </div>

                <div className="nl-modal-actions">
                  <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="nl-btn nl-btn-ai"
                    disabled={analyzing || compressing || !imageBase64 || aiBlocked}
                    aria-busy={analyzing}
                    onClick={() => void handleAnalyze()}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    {analyzing ? 'Analisando foto com GPT-6 Luna...' : 'Analisar Foto com GPT-6 Luna'}
                  </button>
                </div>
              </div>
            ) : (
              <div
                id="ai-panel-voice"
                role="tabpanel"
                aria-labelledby="ai-tab-voice"
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`nl-btn nl-btn-sm ${listening ? 'nl-btn-danger' : 'nl-btn-ai'}`}
                    disabled={aiBlocked}
                    aria-pressed={listening}
                    onClick={handleToggleSpeech}
                  >
                    {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
                    {listening ? 'Parar Microfone' : 'Falar no Microfone (pt-BR Grátis)'}
                  </button>

                  {!speechSupported ? (
                    <button
                      type="button"
                      className={`nl-btn nl-btn-sm ${recordingFallback ? 'nl-btn-danger' : 'nl-btn-secondary'}`}
                      disabled={transcribing || aiBlocked}
                      aria-pressed={recordingFallback}
                      onClick={() => void handleToggleFallbackRecord()}
                    >
                      <Mic size={14} aria-hidden="true" />
                      {recordingFallback ? 'Parar e Transcrever' : 'Gravar Áudio'}
                    </button>
                  ) : null}

                  <label className="nl-btn nl-btn-sm nl-btn-secondary nl-file-btn" style={{ cursor: 'pointer' }}>
                    <FileAudio size={14} aria-hidden="true" />
                    {transcribing ? 'Transcrevendo áudio...' : 'Enviar Áudio (.ogg / .m4a / .mp3)'}
                    <input
                      aria-label="Enviar arquivo de áudio para transcrição por IA"
                      type="file"
                      accept="audio/*,.ogg,.m4a,.mp3,.webm,.wav"
                      className="sr-only"
                      disabled={transcribing || aiBlocked}
                      onChange={(e) => void handleAudioFileTranscribe(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>

                <div className="nl-field">
                  <label htmlFor="ai-voice-transcript" className="nl-label">
                    Transcrição ao vivo ou texto colado (edite livremente antes de extrair)
                  </label>
                  <textarea
                    id="ai-voice-transcript"
                    className="nl-textarea"
                    rows={4}
                    placeholder="Ex.: Cadastra o João Silva, WhatsApp 11 98888-7777, vence dia 10, mensalidade 35 reais, login joao10 senha 1234..."
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                  />
                </div>

                <div className="nl-modal-actions">
                  <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="nl-btn nl-btn-ai"
                    disabled={analyzing || transcribing || !transcript.trim() || aiBlocked}
                    aria-busy={analyzing}
                    onClick={() => void handleAnalyze()}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    {analyzing ? 'Extraindo clientes com GPT-6 Luna...' : 'Extrair Clientes com GPT-6 Luna'}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          /* Passo 2: Revisão Editável Obrigatória (1 cliente = cartão; vários = tabela lote) */
          <div data-testid="ai-review-stage" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-between">
              <div className="nl-row" style={{ gap: 8 }}>
                <StatusBadge tone="primary">
                  {rows.length === 1 ? '1 cliente extraído — revise e confirme' : `${rows.length} clientes extraídos (lote)`}
                </StatusBadge>
                <span className="nl-helper">Zero gravação cega: edite qualquer campo antes de salvar.</span>
              </div>
              <div className="nl-row" style={{ gap: 6 }}>
                <button type="button" className="nl-btn nl-btn-sm nl-btn-secondary" onClick={addEmptyRow}>
                  <Plus size={14} aria-hidden="true" /> Adicionar linha
                </button>
                <button type="button" className="nl-btn nl-btn-sm nl-btn-secondary" onClick={() => setRows([])}>
                  Nova leitura
                </button>
              </div>
            </div>

            {rows.length === 1 ? (
              (() => {
                const row = rows[0];
                return (
                  <div
                    data-testid="ai-single-review-card"
                    style={{
                      padding: 16,
                      borderRadius: 12,
                      background: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid var(--nl-border-strong)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                    }}
                  >
                    <div className="nl-between">
                      <strong>Cartão Editável do Cliente</strong>
                      <StatusBadge tone={row.confidenceTone}>
                        Confiança IA: {row.confidenceLabel}
                      </StatusBadge>
                    </div>
                    <div className="nl-grid-2">
                      <div className="nl-field">
                        <label htmlFor="ai-s-name" className="nl-label">Nome completo</label>
                        <input
                          id="ai-s-name"
                          className="nl-input"
                          value={row.name}
                          onChange={(e) => updateRow(row.localId, { name: e.target.value })}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="ai-s-phone" className="nl-label">WhatsApp / Telefone</label>
                        <input
                          id="ai-s-phone"
                          className="nl-input"
                          value={row.phone}
                          onChange={(e) => updateRow(row.localId, { phone: e.target.value })}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="ai-s-due" className="nl-label">Dia de vencimento</label>
                        <input
                          id="ai-s-due"
                          type="number"
                          min={1}
                          max={31}
                          className="nl-input"
                          value={row.dueDay}
                          onChange={(e) => updateRow(row.localId, { dueDay: e.target.value })}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="ai-s-price" className="nl-label">Valor mensal (R$)</label>
                        <input
                          id="ai-s-price"
                          className="nl-input"
                          value={row.monthlyPriceBrl}
                          onChange={(e) => updateRow(row.localId, { monthlyPriceBrl: e.target.value })}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="ai-s-user" className="nl-label">Usuário do App TV</label>
                        <input
                          id="ai-s-user"
                          className="nl-input"
                          value={row.tvUsername}
                          onChange={(e) => updateRow(row.localId, { tvUsername: e.target.value })}
                        />
                      </div>
                      <div className="nl-field">
                        <label htmlFor="ai-s-pass" className="nl-label">Senha do App TV (Protegida)</label>
                        <input
                          id="ai-s-pass"
                          className="nl-input"
                          value={row.tvPassword}
                          onChange={(e) => updateRow(row.localId, { tvPassword: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="nl-field">
                      <label htmlFor="ai-s-notes" className="nl-label">Observações</label>
                      <input
                        id="ai-s-notes"
                        className="nl-input"
                        value={row.notes}
                        onChange={(e) => updateRow(row.localId, { notes: e.target.value })}
                      />
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="nl-table-wrap" data-testid="ai-batch-review-table">
                <table className="nl-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Selecionar todos os clientes extraídos"
                          checked={rows.every((r) => r.selected)}
                          onChange={(e) =>
                            setRows((prev) => prev.map((r) => ({ ...r, selected: e.target.checked })))
                          }
                        />
                      </th>
                      <th>Nome</th>
                      <th>WhatsApp</th>
                      <th>Dia</th>
                      <th>Valor (R$)</th>
                      <th>Login / Senha</th>
                      <th>Confiança</th>
                      <th>
                        <span className="sr-only">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => (
                      <tr key={r.localId}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Selecionar cliente ${idx + 1}`}
                            checked={r.selected}
                            onChange={(e) => updateRow(r.localId, { selected: e.target.checked })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label={`Nome do cliente ${idx + 1}`}
                            className="nl-input nl-input-compact"
                            style={{ minWidth: 140 }}
                            value={r.name}
                            onChange={(e) => updateRow(r.localId, { name: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label={`Telefone do cliente ${idx + 1}`}
                            className="nl-input nl-input-compact"
                            style={{ minWidth: 125 }}
                            value={r.phone}
                            onChange={(e) => updateRow(r.localId, { phone: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label={`Dia vencimento do cliente ${idx + 1}`}
                            type="number"
                            min={1}
                            max={31}
                            className="nl-input nl-input-compact nl-tabular"
                            style={{ width: 68 }}
                            value={r.dueDay}
                            onChange={(e) => updateRow(r.localId, { dueDay: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            aria-label={`Mensalidade do cliente ${idx + 1}`}
                            className="nl-input nl-input-compact nl-tabular"
                            style={{ width: 84 }}
                            value={r.monthlyPriceBrl}
                            onChange={(e) => updateRow(r.localId, { monthlyPriceBrl: e.target.value })}
                          />
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <input
                              aria-label={`Usuário TV do cliente ${idx + 1}`}
                              className="nl-input nl-input-compact"
                              style={{ width: 92 }}
                              placeholder="Usuário"
                              value={r.tvUsername}
                              onChange={(e) => updateRow(r.localId, { tvUsername: e.target.value })}
                            />
                            <input
                              aria-label={`Senha TV do cliente ${idx + 1}`}
                              className="nl-input nl-input-compact"
                              style={{ width: 86 }}
                              placeholder="Senha"
                              value={r.tvPassword}
                              onChange={(e) => updateRow(r.localId, { tvPassword: e.target.value })}
                            />
                          </div>
                        </td>
                        <td>
                          <StatusBadge tone={r.confidenceTone}>{r.confidenceLabel}</StatusBadge>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="nl-btn nl-btn-sm nl-btn-danger"
                            aria-label={`Remover linha ${idx + 1}`}
                            onClick={() => removeRow(r.localId)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="nl-modal-actions">
              <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
                Cancelar
              </button>
              <button
                type="button"
                className="nl-btn nl-btn-success"
                disabled={importing || selectedRows.length === 0}
                aria-busy={importing}
                onClick={() => void handleConfirmImport()}
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                {importing
                  ? 'Importando clientes...'
                  : selectedRows.length === 1
                    ? 'Confirmar e Cadastrar 1 Cliente'
                    : `Importar ${selectedRows.length} Clientes Selecionados`}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
