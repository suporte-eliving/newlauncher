export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: idx >= 2 ? 2 : 0 })} ${units[idx]}`;
}

/**
 * Formata tráfego de rede em base decimal SI (1000) para bater 1:1 com
 * os GB contabilizados pelo wg-agent e pela franquia mensal das VPS.
 */
export function formatNetworkBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1000 && idx < units.length - 1) {
    value /= 1000;
    idx += 1;
  }
  if (idx === 1 && Number(value.toFixed(1)) >= 1000 && idx < units.length - 1) {
    value /= 1000;
    idx += 1;
  } else if (idx >= 2 && idx < units.length - 1 && Number(value.toFixed(2)) >= 1000) {
    value /= 1000;
    idx += 1;
  }
  if (idx === 0) {
    return `${Math.round(value).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} ${units[idx]}`;
  }
  if (idx === 1) {
    return `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${units[idx]}`;
  }
  return `${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${units[idx]}`;
}

/**
 * Formata volumes em GB com leitura natural PT-BR (ex.: "0,08 GB", "12,4 GB", "4.000 GB").
 */
export function formatGbPtBr(gb: number | null | undefined): string {
  if (gb === null || gb === undefined || !Number.isFinite(gb) || gb <= 0) {
    return '0 GB';
  }
  if (gb < 0.01) {
    return '< 0,01 GB';
  }
  if (gb < 1) {
    return `${gb.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GB`;
  }
  if (gb < 10) {
    return `${gb.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GB`;
  }
  if (gb < 1000) {
    return `${gb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
  }
  return `${gb.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} GB`;
}

/**
 * Calcula percentual real de uso da franquia mensal preservando estouros > 100% no texto
 * e exibindo "< 0,1%" para consumos positivos muito pequenos (evitando "(0%)" enganoso).
 */
export function formatTrafficQuotaPercent(
  usedGb: number | null | undefined,
  limitGb: number | null | undefined,
): { rawPct: number; barPct: number; label: string } {
  const used = typeof usedGb === 'number' && Number.isFinite(usedGb) && usedGb > 0 ? usedGb : 0;
  const limit = typeof limitGb === 'number' && Number.isFinite(limitGb) && limitGb > 0 ? limitGb : 0;
  if (limit <= 0 || used <= 0) {
    return { rawPct: 0, barPct: 0, label: '0%' };
  }
  const rawPct = Number(((used * 100) / limit).toFixed(6));
  const barPct = Math.min(100, Math.max(0, rawPct));
  if (rawPct < 0.1) {
    return { rawPct, barPct, label: '< 0,1%' };
  }
  if (rawPct < 10) {
    return {
      rawPct,
      barPct,
      label: `${rawPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
    };
  }
  return {
    rawPct,
    barPct,
    label: `${Math.round(rawPct).toLocaleString('pt-BR')}%`,
  };
}

/**
 * Converte "YYYY-MM" (ex.: "2026-12") para "MM/YYYY" (ex.: "12/2026").
 */
export function formatPeriodMonthPtBr(periodMonth: string | null | undefined): string | null {
  if (!periodMonth) return null;
  const trimmed = periodMonth.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[2]}/${isoMatch[1]}`;
  }
  const brMatch = trimmed.match(/^(\d{2})\/(\d{4})$/);
  if (brMatch) {
    return `${brMatch[1]}/${brMatch[2]}`;
  }
  return null;
}

export function formatCurrencyBRL(cents: number | null | undefined): string {
  const val = (cents ?? 0) / 100;
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return 'Nunca';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeSeen(value: string | null | undefined): string {
  if (!value) return 'Sem comunicação';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return `há ${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  return `há ${Math.floor(diffHours / 24)}d`;
}

export function parseJsonSafe<T>(input: string | T | null | undefined, fallback: T): T {
  if (input === null || input === undefined) return fallback;
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input) as T;
  } catch {
    return fallback;
  }
}

export function generateIdempotencyKey(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${randomPart}`;
}

export const EMAIL_VALIDATION_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return EMAIL_VALIDATION_REGEX.test(raw.trim());
}

/**
 * Converte texto/número (aceitando vírgula decimal PT-BR) preservando o valor 0
 * quando estiver dentro dos limites permitidos. Evita o bug clássico `Number(v) || fallback`.
 */
export function parseFiniteNumber(
  raw: string | number | null | undefined,
  fallback: number,
  opts?: { min?: number; max?: number; integer?: boolean },
): number {
  if (raw === null || raw === undefined) return fallback;
  const cleaned = typeof raw === 'string' ? raw.trim().replace(',', '.') : raw;
  if (cleaned === '') return fallback;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return fallback;
  let value = opts?.integer ? Math.trunc(parsed) : parsed;
  if (opts?.min !== undefined && value < opts.min) value = opts.min;
  if (opts?.max !== undefined && value > opts.max) value = opts.max;
  return value;
}

/**
 * Copia texto para a área de transferência com fallback seguro (`execCommand`)
 * para navegadores sem suporte ou sem permissão em `navigator.clipboard`.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // tenta fallback via textarea abaixo
    }
  }
  if (typeof document === 'undefined' || !document.body) return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Normaliza telefone brasileiro para formato internacional usado em links `wa.me`.
 */
export function normalizeWhatsappDigits(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 10 && digits.length <= 11 && !digits.startsWith('55')) {
    return `55${digits}`;
  }
  return digits;
}

/**
 * Monta link `https://wa.me/...` pronto para compartilhar mensagem no WhatsApp.
 */
export function buildWhatsappShareUrl(phone: string | null | undefined, message: string): string {
  const cleanPhone = normalizeWhatsappDigits(phone);
  const encoded = encodeURIComponent(message || '');
  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}
