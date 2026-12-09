import { runWithRlsContext } from '../../db/adapter.js';
import { asBool, asNumber, nowIso, parseJsonSafe, type DbAdapter, type DbExecutor } from '../../db/types.js';
import { recordAuditLog, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, sha256Hex, toEpochMsSafe, toIsoStringSafe } from '../../shared/crypto.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import {
  generatePixBrCode,
  isFakeQrContent,
  isRealPixKey,
  isRealWhatsapp,
  normalizeRealPixKey,
  normalizeRealWhatsapp,
  pickRealWhatsapp,
} from '../../shared/pix-brcode.js';

export {
  isRealPixKey,
  isRealWhatsapp,
  normalizeRealPixKey,
  normalizeRealWhatsapp,
  pickRealWhatsapp,
};
import type { ParsedBankPixNotification } from '../../shared/pix-notification-parser.js';
import { enqueueSyncConfigForDevices, issueSignedRemoteCommand } from '../commands/routes.js';
import { dispatchCrmSyncEvent } from '../crm-sync/service.js';

export type BillingMode = 'TRIAL' | 'FIXED_PLAN' | 'CREDITS';

export const TRIAL_MAX_CLIENTS = 5;
export const TRIAL_DURATION_HOURS = 2;
export const TRIAL_PLAN_NAME = 'Teste Grátis 2h (até 5 clientes)';

export interface TenantPlanSummary {
  billing_mode: BillingMode;
  plan_name: string;
  plan_price_brl: number;
  max_clients: number;
  active_clients_count: number;
  remaining_slots: number;
  plan_expires_at: string | null;
  is_trial: boolean;
  trial_expired: boolean;
  plan_expired: boolean;
  remaining_seconds: number | null;
}

export interface TenantPixConfig {
  enabled: boolean;
  pix_key: string;
  pix_key_type: 'PHONE' | 'CPF' | 'CNPJ' | 'EMAIL' | 'RANDOM';
  merchant_name: string;
  merchant_city: string;
  default_amount_brl: number;
  show_pix_on_tv: boolean;
  support_whatsapp: string;
  webhook_token: string;
  auto_unlock_on_payment: boolean;
  use_unique_cents: boolean;
}

export const MAX_CAROUSEL_SLIDES = 6;
export const MAX_HERO_BANNERS = 6;

export interface CarouselSlide {
  id: string;
  type: 'BANNER' | 'WHATSAPP' | 'PIX';
  badge: string;
  title: string;
  subtitle: string;
  show_text: boolean;
  image_asset_id: string | null;
  image_url: string | null;
  qr_content: string | null;
  duration_sec: number;
  enabled: boolean;
}

export interface HeroBannerItem {
  id: string;
  image_asset_id: string | null;
  image_url: string | null;
  title: string;
  subtitle: string;
  show_text: boolean;
  duration_sec: number;
  enabled: boolean;
}

export function sanitizeStoredCarouselSlides(raw: unknown): CarouselSlide[] {
  if (!Array.isArray(raw)) return [];
  const out: CarouselSlide[] = [];
  for (let i = 0; i < Math.min(MAX_CAROUSEL_SLIDES, raw.length); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const typeRaw = String(obj.type ?? 'BANNER').toUpperCase();
    const type: CarouselSlide['type'] =
      typeRaw === 'PIX' || typeRaw === 'WHATSAPP' ? typeRaw : 'BANNER';
    const showText = obj.show_text !== undefined ? asBool(obj.show_text) : true;
    const id =
      typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `slide-${i + 1}`;
    const badge = typeof obj.badge === 'string' ? obj.badge.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const subtitle = typeof obj.subtitle === 'string' ? obj.subtitle.trim() : '';
    const imageAssetId =
      typeof obj.image_asset_id === 'string' && obj.image_asset_id.trim()
        ? obj.image_asset_id.trim()
        : null;
    const imageUrl =
      typeof obj.image_url === 'string' && obj.image_url.trim()
        ? obj.image_url.trim()
        : null;
    const rawQr =
      typeof obj.qr_content === 'string' && obj.qr_content.trim()
        ? obj.qr_content.trim()
        : null;
    const qrContent = rawQr && !isFakeQrContent(rawQr) ? rawQr : null;
    const durationSec = Math.max(3, Math.min(60, Math.round(asNumber(obj.duration_sec, 8))));
    const enabled = obj.enabled !== undefined ? asBool(obj.enabled) : true;

    out.push({
      id,
      type,
      badge,
      title,
      subtitle,
      show_text: showText,
      image_asset_id: imageAssetId,
      image_url: imageUrl,
      qr_content: qrContent,
      duration_sec: durationSec,
      enabled,
    });
  }
  return out;
}

export function sanitizeStoredHeroBanners(raw: unknown): HeroBannerItem[] {
  if (!Array.isArray(raw)) return [];
  const out: HeroBannerItem[] = [];
  for (let i = 0; i < Math.min(MAX_HERO_BANNERS, raw.length); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `hero-${i + 1}`;
    const showText = obj.show_text !== undefined ? asBool(obj.show_text) : true;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const subtitle = typeof obj.subtitle === 'string' ? obj.subtitle.trim() : '';
    const imageAssetId =
      typeof obj.image_asset_id === 'string' && obj.image_asset_id.trim()
        ? obj.image_asset_id.trim()
        : null;
    const imageUrl =
      typeof obj.image_url === 'string' && obj.image_url.trim()
        ? obj.image_url.trim()
        : null;
    const durationSec = Math.max(3, Math.min(60, Math.round(asNumber(obj.duration_sec, 8))));
    const enabled = obj.enabled !== undefined ? asBool(obj.enabled) : true;

    out.push({
      id,
      image_asset_id: imageAssetId,
      image_url: imageUrl,
      title,
      subtitle,
      show_text: showText,
      duration_sec: durationSec,
      enabled,
    });
  }
  return out;
}

export async function signCarouselSlidesAssets(
  slides: CarouselSlide[],
  signAsset: (assetId: string) => Promise<string | null>,
): Promise<CarouselSlide[]> {
  const cache = new Map<string, string | null>();
  const resolveUrl = async (assetId: string): Promise<string | null> => {
    if (cache.has(assetId)) return cache.get(assetId) ?? null;
    const signed = await signAsset(assetId);
    cache.set(assetId, signed);
    return signed;
  };
  return Promise.all(
    slides.map(async (slide) => {
      if (slide.image_asset_id) {
        const freshUrl = await resolveUrl(slide.image_asset_id);
        return {
          ...slide,
          image_url: freshUrl,
        };
      }
      return slide;
    }),
  );
}

export async function signHeroBannersAssets(
  banners: HeroBannerItem[],
  signAsset: (assetId: string) => Promise<string | null>,
): Promise<HeroBannerItem[]> {
  const cache = new Map<string, string | null>();
  const resolveUrl = async (assetId: string): Promise<string | null> => {
    if (cache.has(assetId)) return cache.get(assetId) ?? null;
    const signed = await signAsset(assetId);
    cache.set(assetId, signed);
    return signed;
  };
  return Promise.all(
    banners.map(async (banner) => {
      if (banner.image_asset_id) {
        const freshUrl = await resolveUrl(banner.image_asset_id);
        return {
          ...banner,
          image_url: freshUrl,
        };
      }
      return banner;
    }),
  );
}

export interface FrontShortcut {
  id: string;
  label: string;
  subtitle: string;
  package_name: string;
  icon_type: string;
  enabled: boolean;
}

export const DEFAULT_FRONT_SHORTCUTS: FrontShortcut[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    subtitle: 'Vídeos na internet direta',
    package_name: 'com.google.android.youtube.tv',
    icon_type: 'YOUTUBE',
    enabled: true,
  },
  {
    id: 'cleaner',
    label: 'Limpar TV',
    subtitle: 'Remover vírus e otimizar',
    package_name: 'internal://clean',
    icon_type: 'CLEANER',
    enabled: true,
  },
  {
    id: 'more_apps',
    label: 'Mais Apps',
    subtitle: 'Outros aplicativos da TV',
    package_name: 'internal://more_apps',
    icon_type: 'MORE_APPS',
    enabled: true,
  },
];

const CLEANER_SHORTCUT_ALIASES = new Set([
  'clean',
  'cleaner',
  'limpar_tv',
  'internal:clean',
  'internal://clean',
]);

const MORE_APPS_SHORTCUT_ALIASES = new Set([
  'apps',
  'more_apps',
  'mais_apps',
  'internal:apps',
  'internal://apps',
  'internal://more_apps',
]);

export function canonicalizeFrontShortcut(
  rawItem: unknown,
  fallbackIndex: number,
): FrontShortcut | null {
  if (!rawItem || typeof rawItem !== 'object') return null;
  const item = rawItem as Record<string, unknown>;
  const rawId = typeof item.id === 'string' ? item.id.trim() : '';
  const rawPkg = typeof item.package_name === 'string' ? item.package_name.trim() : '';
  const rawIcon = typeof item.icon_type === 'string' ? item.icon_type.trim() : '';
  const rawLabel = typeof item.label === 'string' ? item.label.trim() : '';
  const rawSubtitle = typeof item.subtitle === 'string' ? item.subtitle.trim() : '';
  const enabled = item.enabled !== false;

  const idLow = rawId.toLowerCase();
  const pkgLow = rawPkg.toLowerCase();
  const iconLow = rawIcon.toLowerCase();

  // [B-02] Canonicalização obrigatória alinhada ao LauncherPolicies.kt (Android v3.0)
  if (
    CLEANER_SHORTCUT_ALIASES.has(idLow) ||
    CLEANER_SHORTCUT_ALIASES.has(pkgLow) ||
    CLEANER_SHORTCUT_ALIASES.has(iconLow)
  ) {
    return {
      id: 'cleaner',
      label: rawLabel || 'Limpar TV',
      subtitle: rawSubtitle || 'Remover vírus e otimizar',
      package_name: 'internal://clean',
      icon_type: 'CLEANER',
      enabled,
    };
  }

  if (
    MORE_APPS_SHORTCUT_ALIASES.has(idLow) ||
    MORE_APPS_SHORTCUT_ALIASES.has(pkgLow) ||
    MORE_APPS_SHORTCUT_ALIASES.has(iconLow)
  ) {
    return {
      id: 'more_apps',
      label: rawLabel || 'Mais Apps',
      subtitle: rawSubtitle || 'Outros aplicativos da TV',
      package_name: 'internal://more_apps',
      icon_type: 'MORE_APPS',
      enabled,
    };
  }

  if (!rawPkg || !rawLabel) return null;
  return {
    id: rawId || `shortcut-${fallbackIndex + 1}`,
    label: rawLabel,
    subtitle: rawSubtitle,
    package_name: rawPkg,
    icon_type: (rawIcon || 'APP').toUpperCase(),
    enabled,
  };
}

export function canonicalizeFrontShortcutsList(rawShortcuts: unknown): FrontShortcut[] {
  if (!Array.isArray(rawShortcuts)) return [];
  const list: FrontShortcut[] = [];
  for (let i = 0; i < Math.min(8, rawShortcuts.length); i++) {
    const normalized = canonicalizeFrontShortcut(rawShortcuts[i], i);
    if (normalized) list.push(normalized);
  }
  return list;
}

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

interface CalendarDayParts {
  year: number;
  month: number;
  day: number;
  noonUtcMs: number;
}

function getBrtCalendarDay(refDate: Date): CalendarDayParts {
  const shifted = new Date(refDate.getTime() - BRT_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    noonUtcMs: Date.UTC(year, month, day, 12, 0, 0, 0),
  };
}

export function normalizeDueDateInput(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString() : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Converte YYYY-MM-DD para meio-dia UTC (12:00:00.000Z) para eliminar shift de dia em UTC-3 (BRT)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const candidate = `${trimmed}T12:00:00.000Z`;
      const parsed = Date.parse(candidate);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    }
    const iso = toIsoStringSafe(trimmed);
    return iso && Number.isFinite(Date.parse(iso)) ? iso : null;
  }
  const iso = toIsoStringSafe(raw);
  return iso && Number.isFinite(Date.parse(iso)) ? iso : null;
}

function getStoredDateCalendarDay(raw: unknown): CalendarDayParts | null {
  const normalized = normalizeDueDateInput(raw);
  if (!normalized) return null;
  const d = new Date(normalized);
  if (!Number.isFinite(d.getTime())) return null;
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  return {
    year,
    month,
    day,
    noonUtcMs: Date.UTC(year, month, day, 12, 0, 0, 0),
  };
}

function clampDayInMonth(year: number, monthIndex0: number, desiredDay: number): Date {
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const clamped = Math.max(1, Math.min(desiredDay, lastDay));
  return new Date(Date.UTC(year, monthIndex0, clamped, 12, 0, 0, 0));
}

export function computeNextDueDate(dueDay: number, refDate = new Date()): string {
  const safeDay = Math.max(1, Math.min(31, Math.floor(dueDay)));
  const todayBrt = getBrtCalendarDay(refDate);
  let candidate = clampDayInMonth(todayBrt.year, todayBrt.month, safeDay);
  if (candidate.getTime() < todayBrt.noonUtcMs) {
    candidate = clampDayInMonth(todayBrt.year, todayBrt.month + 1, safeDay);
  }
  return candidate.toISOString();
}

export function advanceDueDateOneMonth(
  currentDueDate: unknown,
  dueDay?: number | null,
  refDate = new Date(),
): string {
  const todayBrt = getBrtCalendarDay(refDate);
  const stored = getStoredDateCalendarDay(currentDueDate);
  // Se o vencimento atual ainda é hoje ou futuro (em BRT), avança +1 mês a partir dele;
  // se já venceu no passado (ou não existe), avança +1 mês a partir da data civil de hoje (BRT).
  const effectiveBase =
    stored && stored.noonUtcMs >= todayBrt.noonUtcMs ? stored : todayBrt;
  const targetDay =
    typeof dueDay === 'number' && Number.isFinite(dueDay) && dueDay >= 1 && dueDay <= 31
      ? Math.floor(dueDay)
      : effectiveBase.day;
  let next = clampDayInMonth(effectiveBase.year, effectiveBase.month + 1, targetDay);
  // Garante que pagar no próprio dia do vencimento SEMPRE avance para o mês seguinte,
  // independente do fuso UTC vs BRT (UTC-3).
  const minFutureNoonMs = Math.max(
    todayBrt.noonUtcMs,
    Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), 12, 0, 0, 0),
  );
  if (next.getTime() <= minFutureNoonMs) {
    next = clampDayInMonth(effectiveBase.year, effectiveBase.month + 2, targetDay);
  }
  return next.toISOString();
}

export function computeDueStatus(
  nextDueDateRaw: unknown,
  dueDay?: number | null,
  refDate = new Date(),
): {
  due_status: 'OK' | 'DUE_SOON' | 'OVERDUE';
  days_until_due: number | null;
  due_label: string | null;
  due_tone: 'OK' | 'DUE_SOON' | 'OVERDUE';
} {
  const normalizedIso = normalizeDueDateInput(nextDueDateRaw);
  if (!normalizedIso && !dueDay) {
    return { due_status: 'OK', days_until_due: null, due_label: null, due_tone: 'OK' };
  }

  const effectiveIso = normalizedIso || computeNextDueDate(dueDay!, refDate);
  const dueParts = getStoredDateCalendarDay(effectiveIso);
  if (!dueParts) {
    return { due_status: 'OK', days_until_due: null, due_label: null, due_tone: 'OK' };
  }
  const todayBrt = getBrtCalendarDay(refDate);
  const days = Math.round((dueParts.noonUtcMs - todayBrt.noonUtcMs) / (24 * 3600_000));
  const dayNum = dueDay && dueDay >= 1 && dueDay <= 31 ? dueDay : dueParts.day;

  let status: 'OK' | 'DUE_SOON' | 'OVERDUE' = 'OK';
  let label = `Vencimento: Dia ${String(dayNum).padStart(2, '0')}`;

  if (days < 0) {
    status = 'OVERDUE';
    label = `Vencido há ${Math.abs(days)} dia${Math.abs(days) === 1 ? '' : 's'}`;
  } else if (days === 0) {
    status = 'DUE_SOON';
    label = 'Vence hoje';
  } else if (days <= 5) {
    status = 'DUE_SOON';
    label = `Vence em ${days} dia${days === 1 ? '' : 's'}`;
  }

  return {
    due_status: status,
    days_until_due: days,
    due_label: label,
    due_tone: status,
  };
}

export function buildWhatsAppUrl(phone: string | null | undefined): string | null {
  if (!isRealWhatsapp(phone)) return null;
  const digits = String(phone).replace(/\D/g, '');
  const withCountry = digits.length <= 11 && !digits.startsWith('55') ? `55${digits}` : digits;
  return `https://wa.me/${withCountry}`;
}

export function parseTenantPixConfig(
  rawJson: unknown,
  fallback: { brandName?: string; whatsapp?: string | null; defaultWebhookToken?: string } = {},
): TenantPixConfig {
  const obj = parseJsonSafe<Record<string, unknown>>(rawJson, {});
  const keyTypeRaw = String(obj.pix_key_type ?? 'PHONE').toUpperCase();
  const pixKeyType = (['PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM'].includes(keyTypeRaw)
    ? keyTypeRaw
    : 'PHONE') as TenantPixConfig['pix_key_type'];

  const realPixKey = normalizeRealPixKey(obj.pix_key) ?? '';
  const realWhatsapp = pickRealWhatsapp(obj.support_whatsapp, fallback.whatsapp) ?? '';

  return {
    enabled: asBool(obj.enabled) && Boolean(realPixKey),
    pix_key: realPixKey,
    pix_key_type: pixKeyType,
    merchant_name:
      typeof obj.merchant_name === 'string' && obj.merchant_name.trim()
        ? obj.merchant_name.trim()
        : fallback.brandName || 'NEWLAUNCHER',
    merchant_city:
      typeof obj.merchant_city === 'string' && obj.merchant_city.trim()
        ? obj.merchant_city.trim()
        : 'SAO PAULO',
    default_amount_brl: asNumber(obj.default_amount_brl, 35),
    show_pix_on_tv: obj.show_pix_on_tv !== undefined ? asBool(obj.show_pix_on_tv) : true,
    support_whatsapp: realWhatsapp,
    webhook_token:
      typeof obj.webhook_token === 'string' && obj.webhook_token.trim()
        ? obj.webhook_token.trim()
        : fallback.defaultWebhookToken ?? '',
    auto_unlock_on_payment:
      obj.auto_unlock_on_payment !== undefined ? asBool(obj.auto_unlock_on_payment) : true,
    use_unique_cents:
      obj.use_unique_cents !== undefined ? asBool(obj.use_unique_cents) : true,
  };
}

export function computeTrialAndExpiryMetrics(
  billingMode: BillingMode,
  planExpiresAtRaw: unknown,
  nowMs = Date.now(),
): {
  plan_expires_at: string | null;
  is_trial: boolean;
  trial_expired: boolean;
  plan_expired: boolean;
  remaining_seconds: number | null;
} {
  const planExpiresAt = planExpiresAtRaw ? toIsoStringSafe(planExpiresAtRaw) : null;
  const isTrial = billingMode === 'TRIAL';
  if (!planExpiresAt) {
    return {
      plan_expires_at: null,
      is_trial: isTrial,
      trial_expired: false,
      plan_expired: false,
      remaining_seconds: null,
    };
  }
  const expiresMs = toEpochMsSafe(planExpiresAt, 0);
  const planExpired = expiresMs <= nowMs;
  const remainingSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  return {
    plan_expires_at: planExpiresAt,
    is_trial: isTrial,
    trial_expired: isTrial && planExpired,
    plan_expired: planExpired,
    remaining_seconds: remainingSeconds,
  };
}

export async function isSuperAdminOwnTenant(
  db: DbExecutor,
  tenantId: string,
): Promise<boolean> {
  try {
    const owner = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
      db.queryOne<{ id: string }>(
        `SELECT id FROM users
         WHERE home_tenant_id = ? AND role = 'super_admin' AND status = 'ACTIVE'
         LIMIT 1`,
        [tenantId],
      ),
    );
    return Boolean(owner);
  } catch {
    return false;
  }
}

export async function getTenantPlanSummary(
  db: DbExecutor,
  tenantId: string,
): Promise<TenantPlanSummary> {
  const t = await db.queryOne<{
    billing_mode: string | null;
    plan_name: string | null;
    plan_price_brl: number | null;
    max_clients: number | null;
    plan_expires_at: string | Date | null;
  }>(
    `SELECT billing_mode, plan_name, plan_price_brl, max_clients, plan_expires_at
     FROM tenants WHERE id = ?`,
    [tenantId],
  );

  const cnt = await db.queryOne<{ active_count: number }>(
    `SELECT COUNT(*) AS active_count FROM customers WHERE tenant_id = ? AND status = 'ACTIVE'`,
    [tenantId],
  );

  const rawMode = String(t?.billing_mode ?? 'FIXED_PLAN').toUpperCase();
  const billingMode: BillingMode =
    rawMode === 'TRIAL' ? 'TRIAL' : rawMode === 'CREDITS' ? 'CREDITS' : 'FIXED_PLAN';
  const defaultMax = billingMode === 'TRIAL' ? TRIAL_MAX_CLIENTS : 100;
  const maxClients = Math.max(1, asNumber(t?.max_clients, defaultMax));
  const activeClients = asNumber(cnt?.active_count, 0);
  const superAdminOwnTenant = await isSuperAdminOwnTenant(db, tenantId);
  const effectiveExpiresAt =
    superAdminOwnTenant && billingMode === 'FIXED_PLAN' ? null : t?.plan_expires_at;
  const timing = computeTrialAndExpiryMetrics(billingMode, effectiveExpiresAt);

  return {
    billing_mode: billingMode,
    plan_name:
      t?.plan_name ||
      (billingMode === 'TRIAL' ? TRIAL_PLAN_NAME : 'Plano Fixo 100 Clientes'),
    plan_price_brl: asNumber(t?.plan_price_brl, billingMode === 'TRIAL' ? 0 : 100),
    max_clients: maxClients,
    active_clients_count: activeClients,
    remaining_slots: Math.max(0, maxClients - activeClients),
    ...timing,
  };
}

export async function assertTenantPlanActive(
  db: DbExecutor,
  tenantId: string,
): Promise<TenantPlanSummary> {
  const summary = await getTenantPlanSummary(db, tenantId);
  if (summary.trial_expired) {
    throw new ForbiddenError(
      'Seu teste grátis de 2 horas terminou. Fale com o administrador para ativar o Plano Revendedor (R$ 100 pagamento único · até 100 clientes).',
      'TRIAL_EXPIRED',
    );
  }
  return summary;
}

export async function assertFixedPlanHasClientSlot(
  db: DbExecutor,
  tenantId: string,
): Promise<TenantPlanSummary> {
  const summary = await assertTenantPlanActive(db, tenantId);
  if (
    (summary.billing_mode === 'FIXED_PLAN' || summary.billing_mode === 'TRIAL') &&
    summary.active_clients_count >= summary.max_clients
  ) {
    const msg =
      summary.billing_mode === 'TRIAL'
        ? `Limite do teste grátis atingido (${summary.active_clients_count}/${summary.max_clients} clientes ativos). Fale com o administrador para ativar o Plano Revendedor (R$ 100 pagamento único · até 100 clientes).`
        : `Limite do plano fixo atingido (${summary.active_clients_count}/${summary.max_clients} clientes ativos). Aumente seu plano no Painel Master para cadastrar novos clientes.`;
    throw new ConflictError(msg, 'PLAN_CLIENT_LIMIT_REACHED', {
      active_clients_count: summary.active_clients_count,
      max_clients: summary.max_clients,
      billing_mode: summary.billing_mode,
    });
  }
  return summary;
}

/**
 * Reconcilia automaticamente TV Boxes sem heartbeat há mais de `staleThresholdMs` (default 5 min),
 * marcando `online_status = 'OFFLINE'` e desligando `vpn_status` ativo para `'OFF'` (compatível PG16 CHECK + SQLite).
 */
export async function reconcileStaleDevicesOffline(
  db: DbExecutor,
  staleThresholdMs = 5 * 60_000,
  tenantId?: string | null,
): Promise<number> {
  const now = nowIso();
  const cutoffIso = new Date(Date.now() - staleThresholdMs).toISOString();
  const res = tenantId
    ? await db.execute(
        `UPDATE devices
         SET online_status = 'OFFLINE',
             vpn_status = CASE WHEN vpn_status = 'ACTIVE' THEN 'OFF' ELSE vpn_status END,
             updated_at = ?
         WHERE tenant_id = ?
           AND online_status IN ('ONLINE', 'PLAYING')
           AND (last_seen_at IS NULL OR last_seen_at < ?)`,
        [now, tenantId, cutoffIso],
      )
    : await db.execute(
        `UPDATE devices
         SET online_status = 'OFFLINE',
             vpn_status = CASE WHEN vpn_status = 'ACTIVE' THEN 'OFF' ELSE vpn_status END,
             updated_at = ?
         WHERE online_status IN ('ONLINE', 'PLAYING')
           AND (last_seen_at IS NULL OR last_seen_at < ?)`,
        [now, cutoffIso],
      );
  return res.changes;
}

/**
 * Remove com segurança uma TV Box antiga (ex.: cliente trocou de aparelho), limpando todas as
 * FKs em ordem determinística (especialmente vpn_sessions -> vpn_peers ON DELETE RESTRICT)
 * para nunca falhar em PostgreSQL 16 nem em SQLite, e grava trilha em audit_logs.
 */
export async function deleteDeviceSafely(
  db: DbAdapter,
  params: {
    deviceId: string;
    tenantId: string;
    actorUserId: string;
    actorRole: string;
    ipAddress: string;
    justification: string;
    deviceSnapshot?: Record<string, unknown> | null;
  },
): Promise<{ deleted: true; device_id: string }> {
  await db.transaction(async (tx) => {
    // 1. Se houver sessões VPN ainda abertas, decrementa contador nas VPS afetadas
    const openSessions = await tx.query<{ vpn_server_id: string }>(
      `SELECT vpn_server_id FROM vpn_sessions
       WHERE device_id = ? AND tenant_id = ? AND ended_at IS NULL`,
      [params.deviceId, params.tenantId],
    );

    if (openSessions.length > 0) {
      await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
        for (const s of openSessions) {
          await tx.execute(
            `UPDATE vpn_servers
             SET active_devices_count = CASE WHEN active_devices_count > 0 THEN active_devices_count - 1 ELSE 0 END
             WHERE id = ?`,
            [s.vpn_server_id],
          );
        }
      });
    }

    // 2. Remove vpn_sessions ANTES de vpn_peers (FK vpn_sessions.vpn_peer_id -> vpn_peers(id) ON DELETE RESTRICT!)
    await tx.execute('DELETE FROM vpn_sessions WHERE device_id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);
    await tx.execute('DELETE FROM vpn_peers WHERE device_id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);

    // 3. Limpa referências nullable (inclusive eventuais alertas/eventos globais sob RLS super_admin)
    await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      await tx.execute(
        'UPDATE enrollment_tokens SET used_by_device_id = NULL WHERE used_by_device_id = ?',
        [params.deviceId],
      );
      await tx.execute('UPDATE pix_payments SET device_id = NULL WHERE device_id = ?', [
        params.deviceId,
      ]);
      await tx.execute('UPDATE installation_jobs SET device_id = NULL WHERE device_id = ?', [
        params.deviceId,
      ]);
      await tx.execute(
        `UPDATE alerts
         SET device_id = NULL,
             status = CASE WHEN status IN ('OPEN', 'ACKNOWLEDGED') THEN 'RESOLVED' ELSE status END,
             last_seen_at = ?
         WHERE device_id = ?`,
        [nowIso(), params.deviceId],
      );
      await tx.execute('UPDATE security_events SET device_id = NULL WHERE device_id = ?', [
        params.deviceId,
      ]);
    });

    // 3b. Remove pedidos de ajuda (SOS), snapshots de diagnóstico e sessões de acesso remoto antes de deletar devices
    await tx.execute('DELETE FROM device_help_requests WHERE device_id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);
    await tx.execute('DELETE FROM device_diagnostic_snapshots WHERE device_id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);
    await tx.execute('DELETE FROM remote_assist_sessions WHERE device_id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);

    // 4. Remove o dispositivo (cascateia device_credentials, device_capabilities, heartbeats, licenses,
    //    license_entitlements, application_assignments, vpn_app_policies, diagnostics, metrics, commands)
    await tx.execute('DELETE FROM devices WHERE id = ? AND tenant_id = ?', [
      params.deviceId,
      params.tenantId,
    ]);

    // 5. Registra trilha de auditoria
    await recordAuditLog(tx, {
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      targetTenantId: params.tenantId,
      action: 'DELETE_DEVICE',
      entityType: 'device',
      entityId: params.deviceId,
      justification: params.justification,
      ipAddress: params.ipAddress,
      before: params.deviceSnapshot
        ? {
            id: params.deviceId,
            alias: params.deviceSnapshot.alias ?? null,
            model: params.deviceSnapshot.model ?? null,
            customer_id: params.deviceSnapshot.customer_id ?? null,
          }
        : { id: params.deviceId },
      after: { deleted: true },
    });
  });

  return { deleted: true, device_id: params.deviceId };
}

export function resolveCarouselSlidesForDevice(params: {
  configuredSlides: unknown;
  brandName: string;
  bannerTitle?: string | null;
  bannerSubtitle?: string | null;
  bannerImageUrl?: string | null;
  showHeroText?: boolean;
  respectExplicitEmpty?: boolean;
  supportWhatsapp?: string | null;
  pixConfig: TenantPixConfig;
  customerAmountBrl?: number | null;
  txid?: string | null;
}): {
  slides: CarouselSlide[];
  pixBrCode: string | null;
} {
  const amount =
    typeof params.customerAmountBrl === 'number' && params.customerAmountBrl > 0
      ? params.customerAmountBrl
      : params.pixConfig.default_amount_brl;

  let pixBrCode: string | null = null;
  const realPixKey = normalizeRealPixKey(params.pixConfig.pix_key);
  if (params.pixConfig.enabled && realPixKey) {
    try {
      pixBrCode = generatePixBrCode({
        pixKey: realPixKey,
        merchantName: params.pixConfig.merchant_name || params.brandName,
        merchantCity: params.pixConfig.merchant_city || 'SAO PAULO',
        amountBrl: amount,
        txid: params.txid || 'RENOVACAOTV',
      });
    } catch {
      pixBrCode = null;
    }
  }

  const realWhatsapp = pickRealWhatsapp(params.supportWhatsapp, params.pixConfig.support_whatsapp);
  const waUrl = buildWhatsAppUrl(realWhatsapp);
  const hasConfiguredArray = Array.isArray(params.configuredSlides);
  const rawList: unknown[] = Array.isArray(params.configuredSlides) ? params.configuredSlides : [];

  if (hasConfiguredArray && rawList.length === 0 && params.respectExplicitEmpty === true) {
    return { slides: [], pixBrCode };
  }

  if (rawList.length > 0) {
    const allExplicitlyDisabled = rawList.every(
      (item) => item && typeof item === 'object' && (item as Record<string, unknown>).enabled === false,
    );
    if (allExplicitlyDisabled) {
      return { slides: [], pixBrCode };
    }

    const resolved: CarouselSlide[] = [];
    for (let i = 0; i < Math.min(MAX_CAROUSEL_SLIDES, rawList.length); i++) {
      const item = rawList[i] as Record<string, unknown>;
      if (!item || typeof item !== 'object') continue;
      if (item.enabled === false) continue;
      const typeRaw = String(item.type ?? 'BANNER').toUpperCase();
      const type: CarouselSlide['type'] =
        typeRaw === 'PIX' || typeRaw === 'WHATSAPP' ? typeRaw : 'BANNER';

      // Nunca enviar slide PIX sem Chave PIX real ativa ou slide WHATSAPP sem WhatsApp real
      if (type === 'PIX' && (!pixBrCode || !params.pixConfig.show_pix_on_tv)) {
        continue;
      }
      if (type === 'WHATSAPP' && !waUrl) {
        continue;
      }

      const rawQr =
        typeof item.qr_content === 'string' && item.qr_content.trim() ? item.qr_content.trim() : null;
      let qrContent = rawQr && !isFakeQrContent(rawQr) ? rawQr : null;
      if (type === 'PIX') {
        qrContent = pixBrCode;
      } else if (type === 'WHATSAPP') {
        qrContent = qrContent || waUrl;
      }

      const showText = item.show_text !== undefined ? asBool(item.show_text) : true;
      const hasBadgeKey = item.badge !== undefined && item.badge !== null;
      const hasTitleKey = item.title !== undefined && item.title !== null;
      const hasSubtitleKey = item.subtitle !== undefined && item.subtitle !== null;
      const defaultBadge =
        type === 'PIX' ? 'PAGAMENTO PIX' : type === 'WHATSAPP' ? 'ATENDIMENTO' : 'DESTAQUE';

      const badge = !showText
        ? hasBadgeKey
          ? String(item.badge).trim()
          : ''
        : hasBadgeKey
          ? String(item.badge).trim()
          : defaultBadge;
      const title = !showText
        ? hasTitleKey
          ? String(item.title).trim()
          : ''
        : hasTitleKey
          ? String(item.title).trim()
          : params.brandName;
      const subtitle = hasSubtitleKey ? String(item.subtitle).trim() : '';

      const imageAssetId =
        typeof item.image_asset_id === 'string' && item.image_asset_id.trim()
          ? item.image_asset_id.trim()
          : null;
      const imageUrl =
        typeof item.image_url === 'string' && item.image_url.trim()
          ? item.image_url.trim()
          : item.image_url === undefined && !imageAssetId && type === 'BANNER'
            ? params.bannerImageUrl ?? null
            : null;

      resolved.push({
        id: String(item.id ?? `slide-${i + 1}`),
        type,
        badge,
        title,
        subtitle,
        show_text: showText,
        image_asset_id: imageAssetId,
        image_url: imageUrl,
        qr_content: qrContent,
        duration_sec: Math.max(3, Math.min(60, Math.round(asNumber(item.duration_sec, 8)))),
        enabled: true,
      });
    }
    if (resolved.length > 0) {
      return { slides: resolved, pixBrCode };
    }
  }

  // Fallback automático inteligente: gera apenas slides com dados reais prontos para a TV
  const defaults: CarouselSlide[] = [];
  if (waUrl && realWhatsapp) {
    defaults.push({
      id: 'default-whatsapp',
      type: 'WHATSAPP',
      badge: 'ATENDIMENTO',
      title: `Fale com ${params.brandName}`,
      subtitle: realWhatsapp,
      show_text: true,
      image_asset_id: null,
      image_url: null,
      qr_content: waUrl,
      duration_sec: 8,
      enabled: true,
    });
  }
  if (pixBrCode && realPixKey && params.pixConfig.show_pix_on_tv) {
    defaults.push({
      id: 'default-pix',
      type: 'PIX',
      badge: 'PAGAMENTO PIX',
      title: `Renove por R$ ${amount.toFixed(2).replace('.', ',')}`,
      subtitle: `Chave PIX: ${realPixKey}`,
      show_text: true,
      image_asset_id: null,
      image_url: null,
      qr_content: pixBrCode,
      duration_sec: 10,
      enabled: true,
    });
  }
  if (defaults.length === 0 || params.bannerTitle || params.bannerImageUrl) {
    const showHeroText = params.showHeroText !== false;
    const hasExplicitEmptyTitle = params.bannerTitle === '';
    const hasExplicitEmptySubtitle = params.bannerSubtitle === '';
    defaults.push({
      id: 'default-banner',
      type: 'BANNER',
      badge: showHeroText ? 'CENTRAL DO CLIENTE' : '',
      title: !showHeroText
        ? ''
        : hasExplicitEmptyTitle
          ? ''
          : params.bannerTitle || `Bem-vindo à ${params.brandName}`,
      subtitle: !showHeroText
        ? ''
        : hasExplicitEmptySubtitle
          ? ''
          : params.bannerSubtitle || 'Atendimento rápido sempre que precisar',
      show_text: showHeroText,
      image_asset_id: null,
      image_url: params.bannerImageUrl ?? null,
      qr_content: waUrl,
      duration_sec: 8,
      enabled: true,
    });
  }

  return { slides: defaults.slice(0, MAX_CAROUSEL_SLIDES), pixBrCode };
}

export function resolveFrontShortcutsForDevice(rawShortcuts: unknown): FrontShortcut[] {
  if (!Array.isArray(rawShortcuts) || rawShortcuts.length === 0) {
    return DEFAULT_FRONT_SHORTCUTS;
  }
  const list: FrontShortcut[] = [];
  for (let i = 0; i < rawShortcuts.length; i++) {
    const normalized = canonicalizeFrontShortcut(rawShortcuts[i], i);
    if (!normalized || !normalized.enabled) continue;
    list.push(normalized);
  }
  return list.length > 0 ? list.slice(0, 4) : DEFAULT_FRONT_SHORTCUTS;
}

export async function setDeviceLauncherLock(
  app: AppContext,
  params: {
    tenantId: string;
    deviceId: string;
    actorUserId: string;
    ipAddress: string;
    locked: boolean;
    message?: string | null;
    skipCrmSync?: boolean;
  },
): Promise<{
  device_id: string;
  launcher_locked: boolean;
  lock_message: string | null;
  locked_at: string | null;
  command: Record<string, unknown>;
}> {
  const now = nowIso();
  const lockMsg = params.locked
    ? params.message?.trim() ||
      'Acesso temporariamente suspenso. Realize o pagamento pelo PIX ou fale com seu atendimento.'
    : null;
  const lockedAt = params.locked ? now : null;

  await app.db.execute(
    `UPDATE devices
     SET launcher_locked = ?, lock_message = ?, locked_at = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`,
    [params.locked, lockMsg, lockedAt, now, params.deviceId, params.tenantId],
  );

  const command = await issueSignedRemoteCommand(app, {
    tenantId: params.tenantId,
    deviceId: params.deviceId,
    actorUserId: params.actorUserId,
    ipAddress: params.ipAddress,
    body: {
      command_type: params.locked ? 'LOCK_LAUNCHER' : 'UNLOCK_LAUNCHER',
      payload: params.locked ? { message: lockMsg, locked: true } : { locked: false },
    },
  });

  if (!params.skipCrmSync) {
    const devRow = await app.db.queryOne<{ customer_id: string | null }>(
      'SELECT customer_id FROM devices WHERE id = ? AND tenant_id = ?',
      [params.deviceId, params.tenantId],
    );
    if (devRow?.customer_id) {
      void dispatchCrmSyncEvent(app, {
        tenantId: params.tenantId,
        event: 'device.status_changed',
        customerId: devRow.customer_id,
        deviceEvent: {
          device_id: params.deviceId,
          locked: params.locked,
          lock_message: lockMsg,
        },
      });
    }
  }

  return {
    device_id: params.deviceId,
    launcher_locked: params.locked,
    lock_message: lockMsg,
    locked_at: lockedAt,
    command,
  };
}

export async function markCustomerPaidAndAutoUnlock(
  app: AppContext,
  params: {
    tenantId: string;
    customerId: string;
    actorUserId: string | null;
    ipAddress: string;
    amountBrl?: number | null;
    payerName?: string | null;
    source: 'MANUAL_CONFIRM' | 'WEBHOOK';
    existingPaymentId?: string | null;
    explicitNextDueDate?: string | null;
    skipCrmSync?: boolean;
    autoUnlockOverride?: boolean;
  },
): Promise<{
  payment: Record<string, unknown>;
  next_due_date: string;
  unlocked_devices_count: number;
  due_status: 'OK' | 'DUE_SOON' | 'OVERDUE';
  days_until_due: number | null;
  due_label: string | null;
  due_tone: 'OK' | 'DUE_SOON' | 'OVERDUE';
}> {
  const customer = await app.db.queryOne<{
    id: string;
    name: string;
    billing_due_day: number | null;
    next_due_date: string | Date | null;
    monthly_price_brl: number | null;
  }>(
    'SELECT id, name, billing_due_day, next_due_date, monthly_price_brl FROM customers WHERE id = ? AND tenant_id = ?',
    [params.customerId, params.tenantId],
  );
  // [B-04] Defesa em profundidade: nunca inserir pix_payments nem prosseguir para cliente inexistente/externo
  if (!customer) {
    throw new NotFoundError('Cliente não encontrado para este revendedor.');
  }

  const tenant = await app.db.queryOne<{ pix_config_json: string }>(
    'SELECT pix_config_json FROM tenants WHERE id = ?',
    [params.tenantId],
  );
  const profile = await app.db.queryOne<{ brand_name: string; support_whatsapp: string | null }>(
    'SELECT brand_name, support_whatsapp FROM reseller_profiles WHERE tenant_id = ?',
    [params.tenantId],
  );
  const pixCfg = parseTenantPixConfig(tenant?.pix_config_json, {
    brandName: profile?.brand_name,
    whatsapp: profile?.support_whatsapp,
  });

  const now = nowIso();
  const amount =
    typeof params.amountBrl === 'number' && params.amountBrl > 0
      ? params.amountBrl
      : asNumber(customer.monthly_price_brl, pixCfg.default_amount_brl);

  // Respeita next_due_date explícita futura quando fornecida pelo revendedor; senão avança +1 mês
  const normalizedExplicit = params.explicitNextDueDate
    ? normalizeDueDateInput(params.explicitNextDueDate)
    : null;
  const explicitDay = normalizedExplicit ? getStoredDateCalendarDay(normalizedExplicit) : null;
  const todayBrt = getBrtCalendarDay(new Date());
  const useExplicitFuture = Boolean(
    normalizedExplicit && explicitDay && explicitDay.noonUtcMs > todayBrt.noonUtcMs,
  );
  const newDueDate = useExplicitFuture
    ? normalizedExplicit!
    : advanceDueDateOneMonth(customer.next_due_date, customer.billing_due_day);

  let paymentId = params.existingPaymentId ?? null;
  if (paymentId) {
    await app.db.execute(
      `UPDATE pix_payments
       SET status = 'PAID',
           source = ?,
           amount_brl = COALESCE(?, amount_brl),
           payer_name = COALESCE(?, payer_name),
           paid_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        params.source,
        typeof params.amountBrl === 'number' && params.amountBrl > 0 ? params.amountBrl : null,
        params.payerName ?? customer.name ?? null,
        now,
        paymentId,
        params.tenantId,
      ],
    );
  } else {
    paymentId = randomId();
    const txid = `NL${paymentId.replace(/-/g, '').slice(0, 20).toUpperCase()}`;
    const pixKey = pixCfg.pix_key || 'MANUAL';
    let brcode = 'CONFIRMADO_MANUALMENTE';
    if (pixCfg.pix_key && isRealPixKey(pixCfg.pix_key)) {
      try {
        brcode = generatePixBrCode({
          pixKey: pixCfg.pix_key,
          merchantName: pixCfg.merchant_name,
          merchantCity: pixCfg.merchant_city,
          amountBrl: amount,
          txid,
        });
      } catch {
        brcode = 'CONFIRMADO_MANUALMENTE';
      }
    }

    await app.db.execute(
      `INSERT INTO pix_payments (
        id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key,
        brcode_payload, status, source, payer_name, paid_at, created_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?)`,
      [
        paymentId,
        params.tenantId,
        customer.id,
        txid,
        amount,
        pixKey,
        brcode,
        params.source,
        params.payerName ?? customer.name ?? null,
        now,
        now,
      ],
    );
  }

  // Avança vencimento recorrente +1 mês e garante status = 'ACTIVE' ao dar baixa
  await app.db.execute(
    `UPDATE customers SET status = 'ACTIVE', next_due_date = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
    [newDueDate, now, customer.id, params.tenantId],
  );

  // Captura TVs já destravadas antes do auto-unlock para propagar o novo vencimento/status em tempo real via SYNC_CONFIG
  const alreadyUnlockedDevices = await app.db.query<{ id: string }>(
    `SELECT id FROM devices WHERE tenant_id = ? AND customer_id = ? AND launcher_locked = ?`,
    [params.tenantId, customer.id, false],
  );

  // Destrava automaticamente TVs travadas deste cliente
  let unlockedCount = 0;
  const shouldAutoUnlock =
    params.autoUnlockOverride !== undefined
      ? params.autoUnlockOverride
      : pixCfg.auto_unlock_on_payment !== false;
  if (shouldAutoUnlock) {
    const lockedDevices = await app.db.query<{ id: string }>(
      `SELECT id FROM devices WHERE tenant_id = ? AND customer_id = ? AND launcher_locked = ?`,
      [params.tenantId, customer.id, true],
    );
    for (const d of lockedDevices) {
      if (params.actorUserId) {
        await setDeviceLauncherLock(app, {
          tenantId: params.tenantId,
          deviceId: d.id,
          actorUserId: params.actorUserId,
          ipAddress: params.ipAddress,
          locked: false,
          skipCrmSync: true,
        });
      } else {
        await app.db.execute(
          `UPDATE devices
           SET launcher_locked = ?, lock_message = NULL, locked_at = NULL, updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [false, now, d.id, params.tenantId],
        );
      }
      unlockedCount++;
    }
  }

  if (alreadyUnlockedDevices.length > 0) {
    await enqueueSyncConfigForDevices(app, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      ipAddress: params.ipAddress,
      deviceIds: alreadyUnlockedDevices.map((d) => d.id),
      reason: 'CUSTOMER_PAYMENT_CONFIRMED',
      extraPayload: {
        customer_id: customer.id,
        next_due_date: newDueDate.slice(0, 10),
      },
    });
  }

  const paymentRow = await app.db.queryOne<Record<string, unknown>>(
    'SELECT * FROM pix_payments WHERE id = ?',
    [paymentId],
  );
  const dueInfo = computeDueStatus(newDueDate, customer.billing_due_day);

  if (!params.skipCrmSync) {
    void dispatchCrmSyncEvent(app, {
      tenantId: params.tenantId,
      event: 'customer.paid',
      customerId: customer.id,
      payment: {
        amount_brl: amount,
        source: params.source,
        paid_at: now,
        unlocked_devices_count: unlockedCount,
        next_due_date: newDueDate.slice(0, 10),
      },
    });
  }

  return {
    payment: paymentRow ?? { id: paymentId, status: 'PAID', amount_brl: amount, paid_at: now },
    next_due_date: newDueDate,
    unlocked_devices_count: unlockedCount,
    due_status: dueInfo.due_status,
    days_until_due: dueInfo.days_until_due,
    due_label: dueInfo.due_label,
    due_tone: dueInfo.due_tone,
  };
}

// =============================================================================
// [v3.2.0] CENTAVOS IDENTIFICADORES AUTOMÁTICOS + MATCHING DE NOTIFICAÇÃO PIX
// =============================================================================
function stableCentCodeFromSeed(seed: string): number {
  const hex = sha256Hex(seed).slice(0, 8);
  const num = Number.parseInt(hex, 16);
  return (num % 99) + 1;
}

export async function allocateUniquePixCentCode(
  db: DbExecutor,
  tenantId: string,
  fallbackSeed?: string,
): Promise<number> {
  const rows = await db.query<{ pix_cent_code: number | null }>(
    `SELECT pix_cent_code FROM customers
     WHERE tenant_id = ? AND status = 'ACTIVE' AND pix_cent_code IS NOT NULL`,
    [tenantId],
  );
  const used = new Set<number>();
  for (const r of rows) {
    const val = Math.floor(asNumber(r.pix_cent_code, 0));
    if (val >= 1 && val <= 99) used.add(val);
  }
  for (let code = 1; code <= 99; code++) {
    if (!used.has(code)) return code;
  }
  return stableCentCodeFromSeed(fallbackSeed ?? `${tenantId}:${randomId()}`);
}

export async function ensureCustomerPixCentCode(
  db: DbExecutor,
  tenantId: string,
  customerId: string,
  existingCentCode: unknown,
): Promise<number> {
  const parsed = Math.floor(asNumber(existingCentCode, 0));
  if (parsed >= 1 && parsed <= 99) {
    return parsed;
  }
  const allocated = await allocateUniquePixCentCode(db, tenantId, customerId);
  try {
    await db.execute(
      `UPDATE customers SET pix_cent_code = ?
       WHERE id = ? AND tenant_id = ? AND pix_cent_code IS NULL`,
      [allocated, customerId, tenantId],
    );
  } catch {
    // Melhor esforço (nunca interrompe leitura /device/config)
  }
  return allocated;
}

export function computeCustomerEffectivePixAmount(
  monthlyPriceBrl: number,
  pixCentCode: number | null | undefined,
  useUniqueCents: boolean,
): number {
  const safeBase = Number.isFinite(monthlyPriceBrl) && monthlyPriceBrl > 0 ? monthlyPriceBrl : 0;
  if (
    useUniqueCents &&
    typeof pixCentCode === 'number' &&
    Number.isFinite(pixCentCode) &&
    pixCentCode >= 1 &&
    pixCentCode <= 99 &&
    safeBase > 0
  ) {
    return Math.round((Math.floor(safeBase) + Math.floor(pixCentCode) / 100) * 100) / 100;
  }
  return Math.round(safeBase * 100) / 100;
}

const NAME_STOP_WORDS = new Set(['dos', 'das', 'del', 'com', 'por', 'para', 'que', 'pix', 'ltda']);

function tokenizeNameForMatch(input: string | null | undefined): string[] {
  if (!input) return [];
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  return Array.from(
    new Set(
      normalized
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3 && !NAME_STOP_WORDS.has(t)),
    ),
  );
}

export type PixMatchStrategy =
  | 'UNIQUE_CENTS'
  | 'NAME_AND_AMOUNT'
  | 'SINGLE_AMOUNT_CANDIDATE'
  | 'NEEDS_REVIEW';

export async function resolveCustomerForIncomingPix(
  db: DbExecutor,
  params: {
    tenantId: string;
    amountBrl: number;
    payerName: string | null;
    useUniqueCents: boolean;
    defaultAmountBrl: number;
  },
): Promise<{
  matchedCustomer: { id: string; name: string } | null;
  matchStrategy: PixMatchStrategy;
}> {
  const rows = await db.query<{
    id: string;
    name: string;
    monthly_price_brl: number | null;
    pix_cent_code: number | null;
  }>(
    `SELECT id, name, monthly_price_brl, pix_cent_code
     FROM customers
     WHERE tenant_id = ? AND status = 'ACTIVE'`,
    [params.tenantId],
  );

  const candidates = rows.map((r) => {
    const baseAmount = Math.round(asNumber(r.monthly_price_brl, params.defaultAmountBrl) * 100) / 100;
    const rawCent = Math.floor(asNumber(r.pix_cent_code, 0));
    const centCode = rawCent >= 1 && rawCent <= 99 ? rawCent : null;
    const effectiveAmount = computeCustomerEffectivePixAmount(
      baseAmount,
      centCode,
      params.useUniqueCents,
    );
    return {
      id: r.id,
      name: r.name,
      baseAmount,
      centCode,
      effectiveAmount,
      nameTokens: tokenizeNameForMatch(r.name),
    };
  });

  // 1) Centavos únicos (ex.: R$ 35,01 vs R$ 35,02) -> match 100% inequívoco!
  if (params.useUniqueCents) {
    const uniqueCentMatches = candidates.filter(
      (c) => c.centCode !== null && Math.abs(c.effectiveAmount - params.amountBrl) < 0.005,
    );
    if (uniqueCentMatches.length === 1) {
      const m = uniqueCentMatches[0]!;
      return { matchedCustomer: { id: m.id, name: m.name }, matchStrategy: 'UNIQUE_CENTS' };
    }
  }

  // Filtra candidatos compatíveis por valor (base ou efetivo)
  const amountMatches = candidates.filter(
    (c) =>
      Math.abs(c.baseAmount - params.amountBrl) < 0.005 ||
      Math.abs(c.effectiveAmount - params.amountBrl) < 0.005,
  );

  // 2) Nome + Valor (tokens >= 3 chars sem acento)
  const payerTokens = tokenizeNameForMatch(params.payerName);
  if (payerTokens.length > 0 && amountMatches.length > 0) {
    const scored = amountMatches
      .map((c) => {
        const overlap = payerTokens.filter((pt) => c.nameTokens.includes(pt)).length;
        return { c, overlap };
      })
      .filter((x) => x.overlap > 0);

    if (scored.length === 1) {
      const m = scored[0]!.c;
      return { matchedCustomer: { id: m.id, name: m.name }, matchStrategy: 'NAME_AND_AMOUNT' };
    }
    if (scored.length > 1) {
      const maxOverlap = Math.max(...scored.map((s) => s.overlap));
      const best = scored.filter((s) => s.overlap === maxOverlap);
      if (best.length === 1 && maxOverlap >= 2) {
        const m = best[0]!.c;
        return { matchedCustomer: { id: m.id, name: m.name }, matchStrategy: 'NAME_AND_AMOUNT' };
      }
    }
  }

  // 3) Único cliente ativo com aquele valor exato no tenant
  if (amountMatches.length === 1) {
    const m = amountMatches[0]!;
    return {
      matchedCustomer: { id: m.id, name: m.name },
      matchStrategy: 'SINGLE_AMOUNT_CANDIDATE',
    };
  }

  // 4) Ambíguo ou desconhecido -> NUNCA dar baixa errada! Encaminhar para revisão 1-clique!
  return { matchedCustomer: null, matchStrategy: 'NEEDS_REVIEW' };
}

export async function processIncomingBankPixNotification(
  app: AppContext,
  params: {
    tenantId: string;
    pixCfg: TenantPixConfig;
    parsed: ParsedBankPixNotification;
    actorUserId: string | null;
    ipAddress: string;
    dryRun?: boolean;
  },
): Promise<Record<string, unknown>> {
  const dryRun = params.dryRun === true;
  const { parsed } = params;

  if (!parsed.isIncomingPix || parsed.amountBrl === null || parsed.amountBrl <= 0) {
    return {
      ignored: true,
      reason: parsed.ignoredReason ?? 'NOT_INCOMING_PIX',
      parsed,
      matched: false,
      match_strategy: 'NEEDS_REVIEW',
      matched_customer: null,
      dry_run: dryRun,
      applied: false,
    };
  }

  const amountBrl = Math.round(parsed.amountBrl * 100) / 100;
  const amountCents = Math.round(amountBrl * 100);
  const formattedPayer = `${parsed.payerName || 'Pagador não informado'} (${parsed.bankName})`;
  const normalizedPayerLower = formattedPayer.toLowerCase();
  const rawPayerLower = (parsed.payerName ?? '').trim().toLowerCase();

  // Deduplicação (janela 180s) para evitar duplicidade se MacroDroid/Android reenviar notificação
  if (!dryRun) {
    const cutoffIso = new Date(Date.now() - 180_000).toISOString();
    const recent = await app.db.query<{
      id: string;
      amount_brl: number;
      payer_name: string | null;
      status: string;
    }>(
      `SELECT id, amount_brl, payer_name, status
       FROM pix_payments
       WHERE tenant_id = ? AND source = 'WEBHOOK' AND created_at >= ?
       ORDER BY created_at DESC LIMIT 50`,
      [params.tenantId, cutoffIso],
    );
    const duplicate = recent.find((r) => {
      const rCents = Math.round(asNumber(r.amount_brl, 0) * 100);
      if (rCents !== amountCents) return false;
      const rPayer = String(r.payer_name ?? '').trim().toLowerCase();
      return (
        rPayer === normalizedPayerLower ||
        (rawPayerLower !== '' && (rPayer === rawPayerLower || rPayer.startsWith(`${rawPayerLower} (`)))
      );
    });
    if (duplicate) {
      return {
        duplicate_ignored: true,
        existing_payment_id: duplicate.id,
        parsed,
        matched: duplicate.status === 'PAID',
        match_strategy: 'DUPLICATE_IGNORED',
        matched_customer: null,
        dry_run: false,
        applied: false,
      };
    }
  }

  const resolution = await resolveCustomerForIncomingPix(app.db, {
    tenantId: params.tenantId,
    amountBrl,
    payerName: parsed.payerName,
    useUniqueCents: params.pixCfg.use_unique_cents,
    defaultAmountBrl: params.pixCfg.default_amount_brl,
  });

  if (dryRun) {
    return {
      parsed,
      matched: Boolean(resolution.matchedCustomer),
      match_strategy: resolution.matchStrategy,
      matched_customer: resolution.matchedCustomer,
      dry_run: true,
      applied: false,
    };
  }

  if (resolution.matchedCustomer) {
    const paidRes = await markCustomerPaidAndAutoUnlock(app, {
      tenantId: params.tenantId,
      customerId: resolution.matchedCustomer.id,
      actorUserId: params.actorUserId,
      ipAddress: params.ipAddress,
      amountBrl,
      payerName: formattedPayer,
      source: 'WEBHOOK',
    });

    return {
      parsed,
      matched: true,
      match_strategy: resolution.matchStrategy,
      matched_customer: resolution.matchedCustomer,
      dry_run: false,
      applied: true,
      ...paidRes,
    };
  }

  // NEEDS_REVIEW: grava pendente para vínculo 1-clique sem dar baixa no cliente errado!
  const paymentId = randomId();
  const txid = `BN${paymentId.replace(/-/g, '').slice(0, 18).toUpperCase()}`;
  const now = nowIso();
  await app.db.execute(
    `INSERT INTO pix_payments (
      id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key,
      brcode_payload, status, source, payer_name, paid_at, created_at
    ) VALUES (?, ?, NULL, NULL, ?, ?, ?, 'BANK_NOTIFICATION_REVIEW', 'PENDING', 'WEBHOOK', ?, NULL, ?)`,
    [
      paymentId,
      params.tenantId,
      txid,
      amountBrl,
      params.pixCfg.pix_key || 'WEBHOOK_BANK',
      formattedPayer,
      now,
    ],
  );

  await upsertGroupedAlert(app.db, {
    tenantId: params.tenantId,
    severity: 'INFO',
    category: 'BILLING',
    fingerprint: `pix_review:${params.tenantId}:${paymentId}`,
    title: 'PIX recebido aguardando vínculo com cliente',
    message: `Recebido R$ ${amountBrl.toFixed(2).replace('.', ',')} de ${formattedPayer}. Abra PIX & Pagamentos para vincular em 1 clique.`,
    webhookUrl: app.config.alertWebhookUrl,
  });

  const saved = await app.db.queryOne<Record<string, unknown>>(
    'SELECT * FROM pix_payments WHERE id = ?',
    [paymentId],
  );

  return {
    parsed,
    matched: false,
    needs_review: true,
    match_strategy: 'NEEDS_REVIEW',
    matched_customer: null,
    dry_run: false,
    applied: true,
    payment: saved ?? {
      id: paymentId,
      status: 'PENDING',
      source: 'WEBHOOK',
      amount_brl: amountBrl,
      payer_name: formattedPayer,
    },
    next_due_date: null,
    unlocked_devices_count: 0,
  };
}
