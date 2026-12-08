import { runWithRlsContext } from '../../db/adapter.js';
import {
  asBool,
  asNumber,
  nowIso,
  parseJsonSafe,
  type DbExecutor,
} from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  decryptSensitive,
  encryptSensitive,
  randomId,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import { BadRequestError, ForbiddenError } from '../../shared/errors.js';
import { optionalBoolean, optionalNumber, optionalString } from '../../shared/http.js';
import { logStructured } from '../../shared/logger.js';
import { issueSignedRemoteCommand } from '../commands/routes.js';
import {
  allocateUniquePixCentCode,
  computeDueStatus,
  computeNextDueDate,
  markCustomerPaidAndAutoUnlock,
  normalizeDueDateInput,
  setDeviceLauncherLock,
} from '../commercial/service.js';
import { normalizeDeviceType, normalizeVpnOperationMode } from '../diagnostics/analyzer.js';
import { allocateUniqueQuickInstallCode } from '../partner/routes.js';
import {
  assertSafeCrmWebhookUrl,
  computeSyncHash,
  normalizeDueDateYmd,
  normalizePhone,
  signSyncPayload,
} from './protocol.js';

export type CrmSyncOutboundEventType =
  | 'customer.created'
  | 'customer.updated'
  | 'customer.unlinked'
  | 'customer.deleted'
  | 'customer.paid'
  | 'device.status_changed'
  | 'sync.batch';

export interface StoredTenantCrmSyncConfig {
  /** Liberado exclusivamente pelo Master (`super_admin`). Padrão SEMPRE `false`. */
  allowed_by_master: boolean;
  /** Alias espelho persistido por compatibilidade de leitura. */
  crm_sync_allowed_by_master: boolean;
  enabled: boolean;
  crm_webhook_url: string;
  shared_secret_enc: string | null;
  sync_outbound: boolean;
  sync_inbound: boolean;
  auto_unlock_on_crm_paid: boolean;
  /** Padrão SEMPRE `false`: a Launcher é auxiliar do cliente e nunca trava TV sem opt-in explícito. */
  auto_lock_on_crm_cancel: boolean;
  last_sync_at: string | null;
  last_sync_status: 'ok' | 'error' | null;
  last_sync_error: string | null;
  last_sync_direction: 'outbound' | 'inbound' | null;
  synced_count: number;
}

export interface ParsedTenantCrmSyncConfig extends StoredTenantCrmSyncConfig {
  /** Segredo descriptografado apenas em memória — JAMAIS expor em respostas HTTP! */
  shared_secret: string | null;
  has_shared_secret: boolean;
  shared_secret_masked: string | null;
}

export interface PublicTenantCrmSyncConfig {
  allowed_by_master: boolean;
  crm_sync_allowed_by_master: boolean;
  enabled: boolean;
  crm_webhook_url: string;
  has_shared_secret: boolean;
  shared_secret_masked: string | null;
  incoming_webhook_url: string;
  sync_outbound: boolean;
  sync_inbound: boolean;
  auto_unlock_on_crm_paid: boolean;
  auto_lock_on_crm_cancel: boolean;
  last_sync_at: string | null;
  last_sync_status: 'ok' | 'error' | null;
  last_sync_error: string | null;
  last_sync_direction: 'outbound' | 'inbound' | null;
  synced_count: number;
}

export interface BuiltCustomerSyncPayload {
  payload: Record<string, unknown>;
  syncHash: string;
  existingLastSyncHash: string | null;
}

const SYNC_HTTP_TIMEOUT_MS = 8_000;
const SYNC_RETRY_DELAYS_MS = [500, 1500] as const;
const SYNC_BATCH_SIZE = 50;

function maskSecret(secret: string | null): string | null {
  if (!secret) return null;
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '********';
  return `****${trimmed.slice(-4)}`;
}

/**
 * Checagem rápida (sem descriptografar segredo) se o Master liberou a integração CRM para o tenant.
 */
export function isTenantCrmSyncAllowed(rawJson: unknown): boolean {
  const obj = parseJsonSafe<Record<string, unknown>>(rawJson, {});
  return asBool(obj.allowed_by_master) || asBool(obj.crm_sync_allowed_by_master);
}

export function parseTenantCrmSyncConfig(
  rawJson: unknown,
  passwordPepper: string,
): ParsedTenantCrmSyncConfig {
  const obj = parseJsonSafe<Record<string, unknown>>(rawJson, {});
  const allowedByMaster = asBool(obj.allowed_by_master) || asBool(obj.crm_sync_allowed_by_master);
  const sharedSecretEnc =
    typeof obj.shared_secret_enc === 'string' && obj.shared_secret_enc.trim()
      ? obj.shared_secret_enc.trim()
      : null;
  const decryptedSecret = sharedSecretEnc
    ? decryptSensitive(sharedSecretEnc, passwordPepper)
    : null;

  const rawStatus = typeof obj.last_sync_status === 'string' ? obj.last_sync_status.toLowerCase() : null;
  const lastSyncStatus: 'ok' | 'error' | null =
    rawStatus === 'ok' ? 'ok' : rawStatus === 'error' ? 'error' : null;

  const rawDir = typeof obj.last_sync_direction === 'string' ? obj.last_sync_direction.toLowerCase() : null;
  const lastSyncDirection: 'outbound' | 'inbound' | null =
    rawDir === 'outbound' ? 'outbound' : rawDir === 'inbound' ? 'inbound' : null;

  return {
    allowed_by_master: allowedByMaster,
    crm_sync_allowed_by_master: allowedByMaster,
    enabled: asBool(obj.enabled),
    crm_webhook_url: typeof obj.crm_webhook_url === 'string' ? obj.crm_webhook_url.trim() : '',
    shared_secret_enc: sharedSecretEnc,
    sync_outbound: obj.sync_outbound !== undefined ? asBool(obj.sync_outbound) : true,
    sync_inbound: obj.sync_inbound !== undefined ? asBool(obj.sync_inbound) : true,
    auto_unlock_on_crm_paid:
      obj.auto_unlock_on_crm_paid !== undefined ? asBool(obj.auto_unlock_on_crm_paid) : true,
    // Regra de negócio: nasce FALSE por padrão!
    auto_lock_on_crm_cancel:
      obj.auto_lock_on_crm_cancel !== undefined ? asBool(obj.auto_lock_on_crm_cancel) : false,
    last_sync_at: typeof obj.last_sync_at === 'string' && obj.last_sync_at.trim() ? obj.last_sync_at.trim() : null,
    last_sync_status: lastSyncStatus,
    last_sync_error:
      typeof obj.last_sync_error === 'string' && obj.last_sync_error.trim()
        ? obj.last_sync_error.trim()
        : null,
    last_sync_direction: lastSyncDirection,
    synced_count: Math.max(0, Math.round(asNumber(obj.synced_count, 0))),
    shared_secret: decryptedSecret,
    has_shared_secret: Boolean(decryptedSecret),
    shared_secret_masked: maskSecret(decryptedSecret),
  };
}

export function stripSecretForStorage(cfg: StoredTenantCrmSyncConfig): StoredTenantCrmSyncConfig {
  const allowed = Boolean(cfg.allowed_by_master);
  return {
    allowed_by_master: allowed,
    crm_sync_allowed_by_master: allowed,
    enabled: Boolean(cfg.enabled),
    crm_webhook_url: cfg.crm_webhook_url.trim(),
    shared_secret_enc: cfg.shared_secret_enc ?? null,
    sync_outbound: Boolean(cfg.sync_outbound),
    sync_inbound: Boolean(cfg.sync_inbound),
    auto_unlock_on_crm_paid: Boolean(cfg.auto_unlock_on_crm_paid),
    auto_lock_on_crm_cancel: Boolean(cfg.auto_lock_on_crm_cancel),
    last_sync_at: cfg.last_sync_at ?? null,
    last_sync_status: cfg.last_sync_status ?? null,
    last_sync_error: cfg.last_sync_error ?? null,
    last_sync_direction: cfg.last_sync_direction ?? null,
    synced_count: Math.max(0, Math.round(cfg.synced_count || 0)),
  };
}

export function buildIncomingCrmWebhookUrl(publicApiBaseUrl: string, tenantSlug: string): string {
  const base = publicApiBaseUrl.replace(/\/+$/, '');
  return `${base}/api/v1/integrations/crm/sync/${encodeURIComponent(tenantSlug)}`;
}

export function toPublicCrmSyncConfig(
  cfg: ParsedTenantCrmSyncConfig,
  incomingWebhookUrl: string,
): PublicTenantCrmSyncConfig {
  return {
    allowed_by_master: cfg.allowed_by_master,
    crm_sync_allowed_by_master: cfg.allowed_by_master,
    enabled: cfg.enabled,
    crm_webhook_url: cfg.crm_webhook_url,
    has_shared_secret: cfg.has_shared_secret,
    shared_secret_masked: cfg.shared_secret_masked,
    incoming_webhook_url: incomingWebhookUrl,
    sync_outbound: cfg.sync_outbound,
    sync_inbound: cfg.sync_inbound,
    auto_unlock_on_crm_paid: cfg.auto_unlock_on_crm_paid,
    auto_lock_on_crm_cancel: cfg.auto_lock_on_crm_cancel,
    last_sync_at: cfg.last_sync_at,
    last_sync_status: cfg.last_sync_status,
    last_sync_error: cfg.last_sync_error,
    last_sync_direction: cfg.last_sync_direction,
    synced_count: cfg.synced_count,
  };
}

export async function saveTenantCrmSyncConfig(
  db: DbExecutor,
  tenantId: string,
  nextConfig: StoredTenantCrmSyncConfig,
): Promise<void> {
  const clean = stripSecretForStorage(nextConfig);
  await db.execute(
    'UPDATE tenants SET crm_sync_config_json = ?, updated_at = ? WHERE id = ?',
    [JSON.stringify(clean), nowIso(), tenantId],
  );
}

async function updateTenantSyncTelemetry(
  app: AppContext,
  tenantId: string,
  patch: {
    status: 'ok' | 'error';
    direction: 'outbound' | 'inbound';
    error?: string | null;
    incrementSyncedBy?: number;
  },
): Promise<void> {
  try {
    const row = await app.db.queryOne<{ crm_sync_config_json: string | null }>(
      'SELECT crm_sync_config_json FROM tenants WHERE id = ?',
      [tenantId],
    );
    if (!row) return;
    const current = parseTenantCrmSyncConfig(row.crm_sync_config_json, app.config.passwordPepper);
    const next: StoredTenantCrmSyncConfig = {
      ...stripSecretForStorage(current),
      last_sync_at: nowIso(),
      last_sync_status: patch.status,
      last_sync_error: patch.status === 'error' ? (patch.error ?? 'Falha na sincronização').slice(0, 500) : null,
      last_sync_direction: patch.direction,
      synced_count:
        patch.status === 'ok'
          ? current.synced_count + Math.max(0, Math.round(patch.incrementSyncedBy ?? 0))
          : current.synced_count,
    };
    await saveTenantCrmSyncConfig(app.db, tenantId, next);
  } catch {
    // Telemetria nunca pode derrubar a operação original
  }
}

export async function buildCustomerPayload(
  db: DbExecutor,
  tenantId: string,
  customerId: string,
  passwordPepper: string,
): Promise<BuiltCustomerSyncPayload | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM customers WHERE id = ? AND tenant_id = ?',
    [customerId, tenantId],
  );
  if (!row) return null;

  const devices = await db.query<Record<string, unknown>>(
    `SELECT id, alias, model, device_type, vpn_operation_mode, online_status, vpn_status,
            launcher_locked, lock_message, last_seen_at
     FROM devices
     WHERE tenant_id = ? AND customer_id = ?
     ORDER BY updated_at DESC`,
    [tenantId, customerId],
  );

  const decryptedPassword = decryptSensitive(
    typeof row.tv_password_enc === 'string' ? row.tv_password_enc : null,
    passwordPepper,
  );
  const dueDay =
    row.billing_due_day !== null && row.billing_due_day !== undefined
      ? Math.floor(asNumber(row.billing_due_day, 0)) || null
      : null;
  const nextDueIso = row.next_due_date ? toIsoStringSafe(row.next_due_date) : null;
  const nextDueYmd = normalizeDueDateYmd(nextDueIso);
  const dueInfo = computeDueStatus(nextDueIso, dueDay);
  const monthlyPriceBrl = Math.round(asNumber(row.monthly_price_brl, 35) * 100) / 100;
  const status = String(row.status ?? 'ACTIVE').toUpperCase();
  const rawCent =
    row.pix_cent_code !== null && row.pix_cent_code !== undefined
      ? Math.floor(asNumber(row.pix_cent_code, 0))
      : null;
  const pixCentCode = rawCent && rawCent >= 1 && rawCent <= 99 ? rawCent : null;

  const syncHash = computeSyncHash({
    name: typeof row.name === 'string' ? row.name : '',
    phone: typeof row.phone === 'string' ? row.phone : null,
    email: typeof row.email === 'string' ? row.email : null,
    status,
    tv_username: typeof row.tv_username === 'string' ? row.tv_username : null,
    tv_password: decryptedPassword,
    monthly_price_brl: monthlyPriceBrl,
    next_due_date: nextDueYmd || null,
    notes: typeof row.notes === 'string' ? row.notes : null,
  });

  const payload: Record<string, unknown> = {
    newlauncher_customer_id: String(row.id),
    id: String(row.id),
    crm_lead_id: typeof row.crm_lead_id === 'string' && row.crm_lead_id.trim() ? row.crm_lead_id.trim() : null,
    crm_contact_id:
      typeof row.crm_contact_id === 'string' && row.crm_contact_id.trim()
        ? row.crm_contact_id.trim()
        : null,
    name: String(row.name ?? ''),
    phone: (row.phone as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    status,
    tv_username: (row.tv_username as string | null) ?? null,
    tv_password: decryptedPassword,
    monthly_price_brl: monthlyPriceBrl,
    billing_due_day: dueDay,
    next_due_date: nextDueYmd || null,
    next_due_date_iso: nextDueIso,
    due_status: dueInfo.due_status,
    days_remaining: dueInfo.days_until_due,
    days_until_due: dueInfo.days_until_due,
    due_label: dueInfo.due_label,
    quick_install_code: (row.quick_install_code as string | null) ?? null,
    pix_cent_code: pixCentCode,
    show_due_date_on_tv: row.show_due_date_on_tv !== undefined ? asBool(row.show_due_date_on_tv) : true,
    auto_lock_on_overdue: asBool(row.auto_lock_on_overdue),
    sync_hash: syncHash,
    devices_count: devices.length,
    devices: devices.map((d) => ({
      id: String(d.id),
      alias: (d.alias as string | null) ?? null,
      model: (d.model as string | null) ?? null,
      device_type: normalizeDeviceType(d.device_type),
      vpn_operation_mode: normalizeVpnOperationMode(d.vpn_operation_mode),
      online_status: String(d.online_status ?? 'OFFLINE'),
      vpn_status: String(d.vpn_status ?? 'OFF'),
      launcher_locked: asBool(d.launcher_locked),
      lock_message: (d.lock_message as string | null) ?? null,
      last_seen_at: d.last_seen_at ? toIsoStringSafe(d.last_seen_at) : null,
    })),
    updated_at: toIsoStringSafe(row.updated_at),
  };

  return {
    payload,
    syncHash,
    existingLastSyncHash:
      typeof row.crm_last_sync_hash === 'string' && row.crm_last_sync_hash.trim()
        ? row.crm_last_sync_hash.trim()
        : null,
  };
}

interface SignedPostResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  data: Record<string, unknown> | null;
  error: string | null;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postSignedCrmSync(
  webhookUrl: string,
  sharedSecret: string,
  bodyObj: Record<string, unknown>,
  fetchImpl: typeof fetch,
  retries: readonly number[] = SYNC_RETRY_DELAYS_MS,
): Promise<SignedPostResult> {
  const rawBody = JSON.stringify(bodyObj);
  const startedAt = Date.now();
  let lastHttpStatus: number | null = null;
  let lastError = 'Erro desconhecido ao comunicar com o CRM.';

  for (let attempt = 0; attempt <= retries.length; attempt++) {
    if (attempt > 0) {
      await sleepMs(retries[attempt - 1] ?? 500);
    }

    const deliveryId = randomId();
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signSyncPayload(sharedSecret, timestamp, deliveryId, rawBody);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_HTTP_TIMEOUT_MS);

    try {
      const resp = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Sync-Origin': 'newlauncher',
          'X-Sync-Delivery': deliveryId,
          'X-Sync-Timestamp': String(timestamp),
          'X-Sync-Signature': signature,
        },
        body: rawBody,
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastHttpStatus = resp.status;

      const text = await resp.text();
      let parsed: Record<string, unknown> | null = null;
      if (text.trim()) {
        try {
          const json = JSON.parse(text) as unknown;
          if (json && typeof json === 'object' && !Array.isArray(json)) {
            parsed = json as Record<string, unknown>;
          }
        } catch {
          parsed = null;
        }
      }

      if (resp.ok) {
        const innerData =
          parsed?.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
            ? (parsed.data as Record<string, unknown>)
            : parsed;
        return {
          ok: true,
          httpStatus: resp.status,
          latencyMs: Date.now() - startedAt,
          data: innerData,
          error: null,
        };
      }

      const remoteErr =
        (parsed?.error && typeof parsed.error === 'object'
          ? String((parsed.error as Record<string, unknown>).message ?? '')
          : '') ||
        (typeof parsed?.message === 'string' ? parsed.message : '') ||
        `CRM respondeu HTTP ${resp.status}`;
      lastError = remoteErr;

      // Não tenta novamente em erros 4xx (exceto 429)
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        break;
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : 'Falha de rede ao enviar evento ao CRM.';
    }
  }

  return {
    ok: false,
    httpStatus: lastHttpStatus,
    latencyMs: Date.now() - startedAt,
    data: null,
    error: lastError,
  };
}

function extractRemoteIds(data: Record<string, unknown> | null): {
  crmLeadId: string | null;
  crmContactId: string | null;
} {
  if (!data) return { crmLeadId: null, crmContactId: null };
  const leadRaw = data.crm_lead_id ?? data.lead_id;
  const contactRaw = data.crm_contact_id ?? data.contact_id;
  return {
    crmLeadId: typeof leadRaw === 'string' && leadRaw.trim() ? leadRaw.trim() : null,
    crmContactId: typeof contactRaw === 'string' && contactRaw.trim() ? contactRaw.trim() : null,
  };
}

export interface DispatchCrmSyncParams {
  tenantId: string;
  event: CrmSyncOutboundEventType;
  customerId?: string;
  customerIds?: string[];
  customerSnapshot?: Record<string, unknown> | null;
  payment?: {
    amount_brl?: number | null;
    source?: string;
    paid_at?: string;
    unlocked_devices_count?: number;
    next_due_date?: string | null;
  };
  deviceEvent?: {
    device_id: string;
    locked?: boolean;
    lock_message?: string | null;
    sos?: boolean;
    reason?: string | null;
  };
  force?: boolean;
  fetchImpl?: typeof fetch;
}

export async function dispatchCrmSyncEvent(
  app: AppContext,
  params: DispatchCrmSyncParams,
): Promise<{ dispatched: boolean; skipped?: boolean; reason?: string; error?: string | null }> {
  try {
    return await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
      const tenant = await app.db.queryOne<{
        id: string;
        slug: string;
        crm_sync_config_json: string | null;
      }>('SELECT id, slug, crm_sync_config_json FROM tenants WHERE id = ?', [params.tenantId]);
      if (!tenant) {
        return { dispatched: false, skipped: true, reason: 'TENANT_NOT_FOUND' };
      }

      const cfg = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
      if (
        !cfg.allowed_by_master ||
        !cfg.enabled ||
        !cfg.sync_outbound ||
        !cfg.crm_webhook_url ||
        !cfg.shared_secret
      ) {
        return { dispatched: false, skipped: true, reason: 'SYNC_DISABLED_OR_NOT_ALLOWED' };
      }

      const safeUrl = assertSafeCrmWebhookUrl(cfg.crm_webhook_url, app.config.nodeEnv);
      const fetchFn = params.fetchImpl ?? app.crmSyncFetch ?? globalThis.fetch;

      // Caso especial: envio em lote de uma lista de IDs (ex.: POST /partner/customers/bulk)
      if (params.event === 'sync.batch' && Array.isArray(params.customerIds)) {
        const res = await pushCustomerIdsToCrmInternal(
          app,
          tenant.id,
          tenant.slug,
          safeUrl,
          cfg.shared_secret,
          params.customerIds,
          fetchFn,
        );
        return {
          dispatched: res.synced > 0,
          error: res.errors.length > 0 ? res.errors[0] : null,
        };
      }

      // Caso especial: desvínculo / remoção da Launcher (NÃO cancela serviço de TV no CRM!)
      if (params.event === 'customer.unlinked' || params.event === 'customer.deleted') {
        const snap = params.customerSnapshot ?? {};
        const cid = String(snap.id ?? params.customerId ?? '');
        const bodyObj: Record<string, unknown> = {
          event: params.event,
          tenant_slug: tenant.slug,
          sent_at: nowIso(),
          launcher_only: true,
          reason: 'LAUNCHER_CUSTOMER_REMOVED',
          customer: {
            newlauncher_customer_id: cid,
            id: cid,
            crm_lead_id:
              typeof snap.crm_lead_id === 'string' && snap.crm_lead_id.trim()
                ? snap.crm_lead_id.trim()
                : null,
            crm_contact_id:
              typeof snap.crm_contact_id === 'string' && snap.crm_contact_id.trim()
                ? snap.crm_contact_id.trim()
                : null,
            name: typeof snap.name === 'string' ? snap.name : '',
            phone: (snap.phone as string | null) ?? null,
            email: (snap.email as string | null) ?? null,
            tv_username: (snap.tv_username as string | null) ?? null,
            launcher_unlinked: true,
          },
        };
        const res = await postSignedCrmSync(safeUrl, cfg.shared_secret, bodyObj, fetchFn);
        await updateTenantSyncTelemetry(app, tenant.id, {
          status: res.ok ? 'ok' : 'error',
          direction: 'outbound',
          error: res.error,
          incrementSyncedBy: res.ok ? 1 : 0,
        });
        return { dispatched: res.ok, error: res.error };
      }

      if (!params.customerId) {
        return { dispatched: false, skipped: true, reason: 'MISSING_CUSTOMER_ID' };
      }

      const built = await buildCustomerPayload(
        app.db,
        tenant.id,
        params.customerId,
        app.config.passwordPepper,
      );
      if (!built) {
        return { dispatched: false, skipped: true, reason: 'CUSTOMER_NOT_FOUND' };
      }

      // Trava anti-loop: se customer.updated tem exatamente o último hash já sincronizado, pula (exceto se force=true para atualização de devices_count)!
      if (
        !params.force &&
        params.event === 'customer.updated' &&
        built.existingLastSyncHash &&
        built.existingLastSyncHash === built.syncHash
      ) {
        return { dispatched: false, skipped: true, reason: 'UNCHANGED_HASH' };
      }

      const bodyObj: Record<string, unknown> = {
        event: params.event,
        tenant_slug: tenant.slug,
        sent_at: nowIso(),
        sync_hash: built.syncHash,
        customer: built.payload,
        ...(params.payment ? { payment: params.payment } : {}),
        ...(params.deviceEvent ? { device_event: params.deviceEvent } : {}),
      };

      const res = await postSignedCrmSync(safeUrl, cfg.shared_secret, bodyObj, fetchFn);
      if (res.ok) {
        const { crmLeadId, crmContactId } = extractRemoteIds(res.data);
        const now = nowIso();
        await app.db.execute(
          `UPDATE customers
           SET crm_lead_id = COALESCE(crm_lead_id, ?),
               crm_contact_id = COALESCE(crm_contact_id, ?),
               crm_last_synced_at = ?,
               crm_last_sync_hash = ?
           WHERE id = ? AND tenant_id = ?`,
          [crmLeadId, crmContactId, now, built.syncHash, params.customerId, tenant.id],
        );
        await updateTenantSyncTelemetry(app, tenant.id, {
          status: 'ok',
          direction: 'outbound',
          incrementSyncedBy: 1,
        });
        return { dispatched: true, error: null };
      }

      await updateTenantSyncTelemetry(app, tenant.id, {
        status: 'error',
        direction: 'outbound',
        error: res.error,
      });
      logStructured('WARN', 'CRM_SYNC_OUTBOUND_ERROR', {
        tenant_id: tenant.id,
        event: params.event,
        customer_id: params.customerId,
        http_status: res.httpStatus,
        error: res.error,
      });
      return { dispatched: false, error: res.error };
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro inesperado no envio ao CRM.';
    await updateTenantSyncTelemetry(app, params.tenantId, {
      status: 'error',
      direction: 'outbound',
      error: errMsg,
    });
    logStructured('WARN', 'CRM_SYNC_OUTBOUND_EXCEPTION', {
      tenant_id: params.tenantId,
      event: params.event,
      error: errMsg,
    });
    return { dispatched: false, error: errMsg };
  }
}

async function pushCustomerIdsToCrmInternal(
  app: AppContext,
  tenantId: string,
  tenantSlug: string,
  safeUrl: string,
  sharedSecret: string,
  customerIds: string[],
  fetchFn: typeof fetch,
): Promise<{ total: number; synced: number; failed: number; errors: string[] }> {
  const builtList: BuiltCustomerSyncPayload[] = [];
  for (const cid of customerIds) {
    const built = await buildCustomerPayload(app.db, tenantId, cid, app.config.passwordPepper);
    if (built) builtList.push(built);
  }

  const total = builtList.length;
  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < builtList.length; i += SYNC_BATCH_SIZE) {
    const slice = builtList.slice(i, i + SYNC_BATCH_SIZE);
    const bodyObj: Record<string, unknown> = {
      event: 'sync.batch',
      tenant_slug: tenantSlug,
      sent_at: nowIso(),
      customers: slice.map((item) => item.payload),
    };

    const res = await postSignedCrmSync(safeUrl, sharedSecret, bodyObj, fetchFn);
    if (!res.ok) {
      failed += slice.length;
      errors.push(res.error ?? `Falha no lote ${Math.floor(i / SYNC_BATCH_SIZE) + 1}`);
      continue;
    }

    const now = nowIso();
    const rawResults = Array.isArray(res.data?.results)
      ? res.data.results
      : Array.isArray(res.data?.items)
        ? res.data.items
        : Array.isArray(res.data?.synced_items)
          ? res.data.synced_items
          : [];

    const remoteMap = new Map<string, { crmLeadId: string | null; crmContactId: string | null }>();
    for (const entry of rawResults) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const cidRaw = rec.newlauncher_customer_id ?? rec.customer_id ?? rec.id;
      if (typeof cidRaw === 'string' && cidRaw.trim()) {
        remoteMap.set(cidRaw.trim(), extractRemoteIds(rec));
      }
    }

    for (const item of slice) {
      const cid = String(item.payload.newlauncher_customer_id);
      const ids = remoteMap.get(cid) ?? { crmLeadId: null, crmContactId: null };
      await app.db.execute(
        `UPDATE customers
         SET crm_lead_id = COALESCE(crm_lead_id, ?),
             crm_contact_id = COALESCE(crm_contact_id, ?),
             crm_last_synced_at = ?,
             crm_last_sync_hash = ?
         WHERE id = ? AND tenant_id = ?`,
        [ids.crmLeadId, ids.crmContactId, now, item.syncHash, cid, tenantId],
      );
      synced++;
    }
  }

  await updateTenantSyncTelemetry(app, tenantId, {
    status: failed === 0 ? 'ok' : synced > 0 ? 'ok' : 'error',
    direction: 'outbound',
    error: errors.length > 0 ? errors.join('; ') : null,
    incrementSyncedBy: synced,
  });

  return { total, synced, failed, errors };
}

export async function pushAllCustomersToCrm(
  app: AppContext,
  tenantId: string,
  fetchImpl?: typeof fetch,
): Promise<{ total: number; synced: number; failed: number; errors: string[] }> {
  const tenant = await app.db.queryOne<{
    id: string;
    slug: string;
    crm_sync_config_json: string | null;
  }>('SELECT id, slug, crm_sync_config_json FROM tenants WHERE id = ?', [tenantId]);
  if (!tenant) {
    throw new BadRequestError('Revendedor não encontrado.', 'TENANT_NOT_FOUND');
  }

  const cfg = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
  if (!cfg.allowed_by_master) {
    throw new ForbiddenError('Integração CRM não liberada para este revendedor.', 'CRM_SYNC_NOT_ALLOWED');
  }
  if (!cfg.crm_webhook_url || !cfg.shared_secret) {
    throw new BadRequestError(
      'Configure a URL do webhook do CRM e o segredo compartilhado antes de sincronizar.',
      'CRM_SYNC_INCOMPLETE_CONFIG',
    );
  }

  const safeUrl = assertSafeCrmWebhookUrl(cfg.crm_webhook_url, app.config.nodeEnv);
  const rows = await app.db.query<{ id: string }>(
    'SELECT id FROM customers WHERE tenant_id = ? ORDER BY created_at ASC',
    [tenantId],
  );
  const fetchFn = fetchImpl ?? app.crmSyncFetch ?? globalThis.fetch;

  return pushCustomerIdsToCrmInternal(
    app,
    tenant.id,
    tenant.slug,
    safeUrl,
    cfg.shared_secret,
    rows.map((r) => r.id),
    fetchFn,
  );
}

export async function testCrmSyncConnection(
  app: AppContext,
  tenantId: string,
  fetchImpl?: typeof fetch,
): Promise<{
  ok: boolean;
  reachable: boolean;
  http_status: number | null;
  latency_ms: number;
  message: string;
  remote_response: Record<string, unknown> | null;
  error: string | null;
}> {
  const tenant = await app.db.queryOne<{
    id: string;
    slug: string;
    crm_sync_config_json: string | null;
  }>('SELECT id, slug, crm_sync_config_json FROM tenants WHERE id = ?', [tenantId]);
  if (!tenant) {
    throw new BadRequestError('Revendedor não encontrado.', 'TENANT_NOT_FOUND');
  }

  const cfg = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
  if (!cfg.crm_webhook_url || !cfg.shared_secret) {
    throw new BadRequestError(
      'Informe e salve a URL do webhook do CRM e o segredo compartilhado antes de testar a conexão.',
      'CRM_SYNC_INCOMPLETE_CONFIG',
    );
  }

  const safeUrl = assertSafeCrmWebhookUrl(cfg.crm_webhook_url, app.config.nodeEnv);
  const fetchFn = fetchImpl ?? app.crmSyncFetch ?? globalThis.fetch;
  const res = await postSignedCrmSync(
    safeUrl,
    cfg.shared_secret,
    {
      event: 'sync.ping',
      tenant_slug: tenant.slug,
      sent_at: nowIso(),
    },
    fetchFn,
    [], // No teste manual, 1 tentativa imediata para resposta rápida na UI
  );

  await updateTenantSyncTelemetry(app, tenant.id, {
    status: res.ok ? 'ok' : 'error',
    direction: 'outbound',
    error: res.error,
  });

  return {
    ok: res.ok,
    reachable: res.ok,
    http_status: res.httpStatus,
    latency_ms: res.latencyMs,
    message: res.ok
      ? `Conexão com o CRM validada com sucesso em ${res.latencyMs}ms.`
      : `Falha ao conectar ao CRM: ${res.error ?? 'sem resposta'}.`,
    remote_response: res.data,
    error: res.error,
  };
}

async function resolveSystemActorUserId(db: DbExecutor, tenantId: string): Promise<string | null> {
  const ownerUser = await db.queryOne<{ id: string }>(
    `SELECT id FROM users WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 1`,
    [tenantId],
  );
  if (ownerUser?.id) return ownerUser.id;
  const superAdmin = await db.queryOne<{ id: string }>(
    `SELECT id FROM users WHERE role = 'super_admin' ORDER BY created_at ASC LIMIT 1`,
  );
  return superAdmin?.id ?? null;
}

async function findCustomerForIncomingLead(
  db: DbExecutor,
  tenantId: string,
  lead: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  // 1) Busca direta por newlauncher_customer_id
  const nlCustomerId =
    optionalString(lead, 'newlauncher_customer_id') ?? optionalString(lead, 'customer_id');
  if (nlCustomerId) {
    const byId = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE id = ? AND tenant_id = ?',
      [nlCustomerId, tenantId],
    );
    if (byId) return byId;
  }

  // 2) Busca por crm_lead_id
  const crmLeadId = optionalString(lead, 'crm_lead_id') ?? optionalString(lead, 'lead_id');
  if (crmLeadId) {
    const byCrmLead = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE tenant_id = ? AND crm_lead_id = ? LIMIT 1',
      [tenantId, crmLeadId],
    );
    if (byCrmLead) return byCrmLead;
  }

  // 3) Busca por LOWER(tv_username) quando preenchido
  const tvUsername = optionalString(lead, 'tv_username');
  if (tvUsername) {
    const byTvUser = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM customers WHERE tenant_id = ? AND tv_username IS NOT NULL AND LOWER(tv_username) = LOWER(?) LIMIT 1',
      [tenantId, tvUsername],
    );
    if (byTvUser) return byTvUser;
  }

  // 4) Busca por telefone normalizado igual (apenas quando único no tenant!)
  const incomingPhoneDigits = normalizePhone(optionalString(lead, 'phone'));
  if (incomingPhoneDigits.length >= 8) {
    const allWithPhone = await db.query<Record<string, unknown>>(
      'SELECT * FROM customers WHERE tenant_id = ? AND phone IS NOT NULL',
      [tenantId],
    );
    const phoneMatches = allWithPhone.filter(
      (row) => normalizePhone(typeof row.phone === 'string' ? row.phone : null) === incomingPhoneDigits,
    );
    if (phoneMatches.length === 1) {
      return phoneMatches[0]!;
    }
  }

  return null;
}

export interface IncomingLeadProcessResult {
  action: 'created' | 'updated' | 'unchanged';
  customer_id: string;
  newlauncher_customer_id: string;
  crm_lead_id: string | null;
  crm_contact_id: string | null;
  next_due_date: string | null;
  sync_hash: string;
  paid_applied?: boolean;
  unlocked_devices_count?: number;
  locked_devices_count?: number;
  sync_config_commands_count?: number;
}

export interface IncomingBatchErrorItem {
  ok: false;
  action: 'error';
  crm_lead_id: string | null;
  error: string;
}

async function processSingleIncomingLead(
  app: AppContext,
  params: {
    tenantId: string;
    cfg: ParsedTenantCrmSyncConfig;
    event: string;
    lead: Record<string, unknown>;
    payment: Record<string, unknown> | null;
    payloadOptions?: Record<string, unknown> | null;
    actorUserId: string | null;
    ipAddress: string;
  },
): Promise<IncomingLeadProcessResult> {
  const { tenantId, cfg, event, lead, payment, payloadOptions, actorUserId, ipAddress } = params;
  const existing = await findCustomerForIncomingLead(app.db, tenantId, lead);

  const crmLeadId =
    optionalString(lead, 'crm_lead_id') ??
    optionalString(lead, 'lead_id') ??
    (existing && typeof existing.crm_lead_id === 'string' ? existing.crm_lead_id : null);
  const crmContactId =
    optionalString(lead, 'crm_contact_id') ??
    optionalString(lead, 'contact_id') ??
    (existing && typeof existing.crm_contact_id === 'string' ? existing.crm_contact_id : null);

  const hasName = lead.name !== undefined || lead.full_name !== undefined;
  const name = hasName
    ? (optionalString(lead, 'name') ?? optionalString(lead, 'full_name') ?? (existing ? String(existing.name) : 'Cliente CRM'))
    : existing
      ? String(existing.name)
      : 'Cliente CRM';

  const phone =
    lead.phone !== undefined
      ? optionalString(lead, 'phone')
      : existing
        ? ((existing.phone as string | null) ?? null)
        : null;
  const email =
    lead.email !== undefined
      ? optionalString(lead, 'email')
      : existing
        ? ((existing.email as string | null) ?? null)
        : null;
  const notes =
    lead.notes !== undefined
      ? optionalString(lead, 'notes')
      : existing
        ? ((existing.notes as string | null) ?? null)
        : null;

  const rawIncomingStatus = optionalString(lead, 'status')?.toUpperCase() ?? null;
  const validIncomingStatus =
    rawIncomingStatus && ['ACTIVE', 'SUSPENDED', 'ARCHIVED'].includes(rawIncomingStatus)
      ? rawIncomingStatus
      : null;
  const effectiveStatus =
    event === 'lead.cancelled'
      ? 'SUSPENDED'
      : event === 'lead.paid'
        ? 'ACTIVE'
        : validIncomingStatus ?? (existing ? String(existing.status ?? 'ACTIVE').toUpperCase() : 'ACTIVE');

  const existingTvUsername = existing ? ((existing.tv_username as string | null) ?? null) : null;
  const tvUsername =
    lead.tv_username !== undefined ? optionalString(lead, 'tv_username') : existingTvUsername;

  const existingPasswordEnc = existing ? ((existing.tv_password_enc as string | null) ?? null) : null;
  const existingPasswordPlain = decryptSensitive(existingPasswordEnc, app.config.passwordPepper);
  const incomingPasswordPlain = optionalString(lead, 'tv_password');
  // Atualiza tv_password_enc somente se tv_password veio preenchido!
  const effectivePasswordPlain = incomingPasswordPlain ?? existingPasswordPlain;
  const effectivePasswordEnc = incomingPasswordPlain
    ? encryptSensitive(incomingPasswordPlain, app.config.passwordPepper)
    : existingPasswordEnc;

  const incomingPrice = optionalNumber(lead, 'monthly_price_brl');
  const existingPrice = existing ? asNumber(existing.monthly_price_brl, 35) : 35;
  const monthlyPriceBrl =
    incomingPrice !== null && incomingPrice >= 0
      ? Math.round(incomingPrice * 100) / 100
      : Math.round(existingPrice * 100) / 100;

  const incomingDueDayRaw = optionalNumber(lead, 'billing_due_day');
  let billingDueDay: number | null =
    existing && existing.billing_due_day !== null && existing.billing_due_day !== undefined
      ? Math.floor(asNumber(existing.billing_due_day, 0)) || null
      : null;
  if (lead.billing_due_day === null) {
    billingDueDay = null;
  } else if (incomingDueDayRaw !== null) {
    const dInt = Math.floor(incomingDueDayRaw);
    if (dInt >= 1 && dInt <= 31) billingDueDay = dInt;
  }

  const existingNextDueIso = existing?.next_due_date
    ? normalizeDueDateInput(existing.next_due_date)
    : null;
  const existingNextDueYmd = normalizeDueDateYmd(existingNextDueIso);

  let nextDueDateIso: string | null = existingNextDueIso;
  if (lead.next_due_date === null) {
    nextDueDateIso = null;
  } else if (optionalString(lead, 'next_due_date') !== null) {
    const parsedDue = normalizeDueDateInput(optionalString(lead, 'next_due_date'));
    if (parsedDue) {
      nextDueDateIso = parsedDue;
    }
  } else if (!existing && billingDueDay !== null) {
    nextDueDateIso = computeNextDueDate(billingDueDay);
  }
  const nextDueYmd = normalizeDueDateYmd(nextDueDateIso);

  const incomingHash = computeSyncHash({
    name,
    phone,
    email,
    status: effectiveStatus,
    tv_username: tvUsername,
    tv_password: effectivePasswordPlain,
    monthly_price_brl: monthlyPriceBrl,
    next_due_date: nextDueYmd || null,
    notes,
  });

  const markAsPaid = event === 'lead.paid' || optionalBoolean(lead, 'mark_as_paid') === true;
  const optionsObj =
    lead.options && typeof lead.options === 'object' && !Array.isArray(lead.options)
      ? (lead.options as Record<string, unknown>)
      : null;
  const explicitLockDevices =
    optionalBoolean(lead, 'lock_devices') === true ||
    optionalBoolean(lead, 'lock_tv_on_cancel') === true ||
    (optionsObj
      ? optionalBoolean(optionsObj, 'lock_tv_on_cancel') === true ||
        optionalBoolean(optionsObj, 'lock_devices') === true
      : false) ||
    (payloadOptions
      ? optionalBoolean(payloadOptions, 'lock_tv_on_cancel') === true ||
        optionalBoolean(payloadOptions, 'lock_devices') === true
      : false);

  // Trava anti-loop: hash idêntico e não é lead.paid nem lead.cancelled
  if (
    existing &&
    typeof existing.crm_last_sync_hash === 'string' &&
    existing.crm_last_sync_hash === incomingHash &&
    !markAsPaid &&
    event !== 'lead.cancelled'
  ) {
    // Garante gravação dos IDs CRM caso ainda estivessem nulos
    if ((crmLeadId && !existing.crm_lead_id) || (crmContactId && !existing.crm_contact_id)) {
      await app.db.execute(
        `UPDATE customers
         SET crm_lead_id = COALESCE(?, crm_lead_id),
             crm_contact_id = COALESCE(?, crm_contact_id),
             crm_last_synced_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [crmLeadId, crmContactId, nowIso(), String(existing.id), tenantId],
      );
    }
    return {
      action: 'unchanged',
      customer_id: String(existing.id),
      newlauncher_customer_id: String(existing.id),
      crm_lead_id: crmLeadId,
      crm_contact_id: crmContactId,
      next_due_date: nextDueYmd || null,
      sync_hash: incomingHash,
    };
  }

  const now = nowIso();
  let customerId: string;
  let action: 'created' | 'updated';

  if (!existing) {
    customerId = randomId();
    const pixCentCode = await allocateUniquePixCentCode(app.db, tenantId, customerId);
    const quickInstallCode = await allocateUniqueQuickInstallCode(app.db);

    await app.db.execute(
      `INSERT INTO customers (
        id, tenant_id, name, phone, email, notes, status,
        billing_due_day, next_due_date, monthly_price_brl, show_due_date_on_tv,
        tv_username, tv_password_enc, protected_doc_enc, auto_lock_on_overdue,
        pix_cent_code, quick_install_code,
        crm_lead_id, crm_contact_id, crm_last_synced_at, crm_last_sync_hash,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        customerId,
        tenantId,
        name,
        phone,
        email,
        notes,
        effectiveStatus,
        billingDueDay,
        nextDueDateIso,
        monthlyPriceBrl,
        true,
        tvUsername,
        effectivePasswordEnc,
        false,
        pixCentCode,
        quickInstallCode,
        crmLeadId,
        crmContactId,
        now,
        incomingHash,
        now,
        now,
      ],
    );
    action = 'created';
  } else {
    customerId = String(existing.id);
    await app.db.execute(
      `UPDATE customers
       SET name = ?,
           phone = ?,
           email = ?,
           notes = ?,
           status = ?,
           billing_due_day = ?,
           next_due_date = ?,
           monthly_price_brl = ?,
           tv_username = ?,
           tv_password_enc = ?,
           crm_lead_id = COALESCE(?, crm_lead_id),
           crm_contact_id = COALESCE(?, crm_contact_id),
           crm_last_synced_at = ?,
           crm_last_sync_hash = ?,
           updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        name,
        phone,
        email,
        notes,
        effectiveStatus,
        billingDueDay,
        nextDueDateIso,
        monthlyPriceBrl,
        tvUsername,
        effectivePasswordEnc,
        crmLeadId,
        crmContactId,
        now,
        incomingHash,
        now,
        customerId,
        tenantId,
      ],
    );
    action = 'updated';
  }

  let finalHash = incomingHash;
  let finalNextDueYmd = nextDueYmd;
  let paidApplied = false;
  let unlockedDevicesCount = 0;
  let lockedDevicesCount = 0;

  // 1) Pagamento confirmado no CRM -> renova + destrava TV (se auto_unlock_on_crm_paid !== false) SEM LOOP!
  if (markAsPaid) {
    const amountBrl =
      optionalNumber(lead, 'payment_amount_brl') ??
      optionalNumber(lead, 'amount_brl') ??
      (payment ? optionalNumber(payment, 'amount_brl') : null) ??
      monthlyPriceBrl;
    const explicitPaidNextDue =
      optionalString(lead, 'next_due_date') ??
      (payment ? optionalString(payment, 'next_due_date') : null);

    const paidRes = await markCustomerPaidAndAutoUnlock(app, {
      tenantId,
      customerId,
      actorUserId,
      ipAddress,
      amountBrl,
      payerName: name,
      source: 'WEBHOOK',
      explicitNextDueDate: explicitPaidNextDue,
      skipCrmSync: true,
      autoUnlockOverride: cfg.auto_unlock_on_crm_paid !== false,
    });
    paidApplied = true;
    unlockedDevicesCount = paidRes.unlocked_devices_count;
    finalNextDueYmd = normalizeDueDateYmd(paidRes.next_due_date);

    // Recalcula hash pós-renovação para evitar eco em futuras edições
    finalHash = computeSyncHash({
      name,
      phone,
      email,
      status: 'ACTIVE',
      tv_username: tvUsername,
      tv_password: effectivePasswordPlain,
      monthly_price_brl: monthlyPriceBrl,
      next_due_date: finalNextDueYmd || null,
      notes,
    });
    await app.db.execute(
      `UPDATE customers SET crm_last_synced_at = ?, crm_last_sync_hash = ? WHERE id = ? AND tenant_id = ?`,
      [nowIso(), finalHash, customerId, tenantId],
    );
  }

  // 2) Cancelamento no CRM: REGRA 2 — a Launcher é auxiliar do cliente;
  //    Trava automática SÓ pode acontecer em `event === 'lead.cancelled'` (NUNCA em `lead.updated`
  //    nem em `sync.batch`), com `auto_lock_on_crm_cancel === true` E pedido explícito (`explicitLockDevices`)!
  if (event === 'lead.cancelled' && cfg.auto_lock_on_crm_cancel === true && explicitLockDevices) {
    const linkedDevices = await app.db.query<{ id: string }>(
      'SELECT id FROM devices WHERE tenant_id = ? AND customer_id = ?',
      [tenantId, customerId],
    );
    const lockMsg =
      optionalString(lead, 'lock_message') ??
      'Assinatura suspensa no CRM. Entre em contato com o atendimento para reativar.';
    for (const dev of linkedDevices) {
      if (actorUserId) {
        await setDeviceLauncherLock(app, {
          tenantId,
          deviceId: dev.id,
          actorUserId,
          ipAddress,
          locked: true,
          message: lockMsg,
          skipCrmSync: true,
        });
      } else {
        await app.db.execute(
          `UPDATE devices
           SET launcher_locked = ?, lock_message = ?, locked_at = ?, updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [true, lockMsg, nowIso(), nowIso(), dev.id, tenantId],
        );
      }
      lockedDevicesCount++;
    }
  }

  // 3) Disparo completo de SYNC_CONFIG para as TVs vinculadas quando mudar vencimento,
  //    credenciais de TV, mensalidade, status ou pagamento confirmado (mesmo em TV já destravada).
  //    Mantém apenas SYNC_CONFIG silencioso (sem popup intrusivo sem pedido).
  const dueDateChanged = existingNextDueYmd !== finalNextDueYmd;
  const tvUsernameChanged = (existingTvUsername ?? '') !== (tvUsername ?? '');
  const tvPasswordChanged = (existingPasswordPlain ?? '') !== (effectivePasswordPlain ?? '');
  const monthlyPriceChanged = Math.round(existingPrice * 100) !== Math.round(monthlyPriceBrl * 100);
  const statusChanged =
    (existing ? String(existing.status ?? 'ACTIVE').toUpperCase() : '') !== effectiveStatus;
  const onlyTvCredentialsChanged =
    (tvUsernameChanged || tvPasswordChanged) &&
    !dueDateChanged &&
    !monthlyPriceChanged &&
    !statusChanged &&
    !paidApplied;
  const shouldSyncConfig =
    dueDateChanged ||
    tvUsernameChanged ||
    tvPasswordChanged ||
    monthlyPriceChanged ||
    statusChanged ||
    paidApplied;
  let syncConfigCommandsCount = 0;

  if (shouldSyncConfig && actorUserId) {
    const linkedDevices = await app.db.query<{ id: string; device_type: string | null }>(
      'SELECT id, device_type FROM devices WHERE tenant_id = ? AND customer_id = ?',
      [tenantId, customerId],
    );
    for (const dev of linkedDevices) {
      if (onlyTvCredentialsChanged && normalizeDeviceType(dev.device_type) === 'FIRESTICK_VPN_ONLY') {
        continue;
      }
      await issueSignedRemoteCommand(app, {
        tenantId,
        deviceId: dev.id,
        actorUserId,
        ipAddress,
        body: {
          command_type: 'SYNC_CONFIG',
          payload: {
            reason: paidApplied ? 'CRM_SYNC_PAYMENT_CONFIRMED' : 'CRM_SYNC_CUSTOMER_UPDATED',
            customer_id: customerId,
            next_due_date: finalNextDueYmd || null,
            tv_username: tvUsername,
            monthly_price_brl: monthlyPriceBrl,
            status: effectiveStatus,
            credentials_updated: tvUsernameChanged || tvPasswordChanged,
          },
        },
      });
      syncConfigCommandsCount++;
    }
  }

  return {
    action,
    customer_id: customerId,
    newlauncher_customer_id: customerId,
    crm_lead_id: crmLeadId,
    crm_contact_id: crmContactId,
    next_due_date: finalNextDueYmd || null,
    sync_hash: finalHash,
    ...(paidApplied ? { paid_applied: true, unlocked_devices_count: unlockedDevicesCount } : {}),
    ...(lockedDevicesCount > 0 ? { locked_devices_count: lockedDevicesCount } : {}),
    ...(syncConfigCommandsCount > 0 ? { sync_config_commands_count: syncConfigCommandsCount } : {}),
  };
}

export async function applyIncomingCrmSyncEvent(
  app: AppContext,
  tenantId: string,
  payload: Record<string, unknown>,
  ipAddress: string,
): Promise<Record<string, unknown>> {
  const tenant = await app.db.queryOne<{
    id: string;
    slug: string;
    crm_sync_config_json: string | null;
  }>('SELECT id, slug, crm_sync_config_json FROM tenants WHERE id = ?', [tenantId]);
  if (!tenant) {
    throw new BadRequestError('Revendedor não encontrado.', 'TENANT_NOT_FOUND');
  }

  const cfg = parseTenantCrmSyncConfig(tenant.crm_sync_config_json, app.config.passwordPepper);
  const event = (optionalString(payload, 'event') ?? '').toLowerCase();

  if (!event) {
    throw new BadRequestError("O campo obrigatório 'event' não foi informado.", 'VALIDATION_ERROR');
  }

  if (event === 'sync.ping') {
    await updateTenantSyncTelemetry(app, tenant.id, {
      status: 'ok',
      direction: 'inbound',
    });
    return {
      pong: true,
      event: 'sync.ping',
      tenant_slug: tenant.slug,
      enabled: cfg.enabled,
      sync_inbound: cfg.sync_inbound,
      server_time: nowIso(),
    };
  }

  if (!cfg.enabled || !cfg.sync_inbound) {
    throw new ForbiddenError(
      'A sincronização de entrada do CRM está desativada para este revendedor.',
      'CRM_SYNC_INBOUND_DISABLED',
    );
  }

  const supportedEvents = new Set([
    'lead.created',
    'lead.updated',
    'lead.paid',
    'lead.cancelled',
    'sync.batch',
  ]);
  if (!supportedEvents.has(event)) {
    throw new BadRequestError(
      `Evento CRM '${event}' não suportado. Use: sync.ping, lead.created, lead.updated, lead.paid, lead.cancelled ou sync.batch.`,
      'UNSUPPORTED_SYNC_EVENT',
    );
  }

  const actorUserId = await resolveSystemActorUserId(app.db, tenant.id);

  if (event === 'sync.batch') {
    const rawItems = Array.isArray(payload.leads)
      ? payload.leads
      : Array.isArray(payload.customers)
        ? payload.customers
        : null;
    if (!rawItems) {
      throw new BadRequestError(
        "O evento 'sync.batch' exige o array 'leads' (ou 'customers').",
        'VALIDATION_ERROR',
      );
    }
    if (rawItems.length > 200) {
      throw new BadRequestError(
        'Limite máximo de 200 leads por lote sync.batch excedido.',
        'BATCH_LIMIT_EXCEEDED',
      );
    }

    const results: Array<IncomingLeadProcessResult | IncomingBatchErrorItem> = [];
    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let failed = 0;
    const errors: string[] = [];

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        failed++;
        const msg = `Item #${i + 1} inválido.`;
        errors.push(msg);
        results.push({
          ok: false,
          action: 'error',
          crm_lead_id: null,
          error: msg,
        });
        continue;
      }
      const itemObj = item as Record<string, unknown>;
      try {
        const res = await processSingleIncomingLead(app, {
          tenantId: tenant.id,
          cfg,
          event: 'lead.updated',
          lead: itemObj,
          payment: null,
          actorUserId,
          ipAddress,
        });
        results.push(res);
        if (res.action === 'created') created++;
        else if (res.action === 'updated') updated++;
        else unchanged++;
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : 'erro desconhecido';
        const itemCrmLeadId =
          optionalString(itemObj, 'crm_lead_id') ?? optionalString(itemObj, 'lead_id');
        errors.push(`Item #${i + 1}: ${msg}`);
        results.push({
          ok: false,
          action: 'error',
          crm_lead_id: itemCrmLeadId,
          error: msg,
        });
      }
    }

    await recordAuditLog(app.db, {
      actorUserId,
      actorRole: 'crm_sync',
      targetTenantId: tenant.id,
      action: 'CRM_SYNC_INBOUND',
      entityType: 'customer_batch',
      entityId: tenant.id,
      justification: `Sincronização em lote recebida do CRM (${created} criados, ${updated} atualizados, ${unchanged} inalterados)`,
      ipAddress,
      after: {
        event: 'sync.batch',
        total: rawItems.length,
        created,
        updated,
        unchanged,
        failed,
      },
    });

    await updateTenantSyncTelemetry(app, tenant.id, {
      status: failed === 0 || created + updated > 0 ? 'ok' : 'error',
      direction: 'inbound',
      error: errors.length > 0 ? errors.join('; ') : null,
      incrementSyncedBy: created + updated,
    });

    return {
      event: 'sync.batch',
      total: rawItems.length,
      created,
      updated,
      unchanged,
      failed,
      errors,
      results,
    };
  }

  const leadObj =
    payload.lead && typeof payload.lead === 'object' && !Array.isArray(payload.lead)
      ? (payload.lead as Record<string, unknown>)
      : payload.customer && typeof payload.customer === 'object' && !Array.isArray(payload.customer)
        ? (payload.customer as Record<string, unknown>)
        : payload;

  const paymentObj =
    payload.payment && typeof payload.payment === 'object' && !Array.isArray(payload.payment)
      ? (payload.payment as Record<string, unknown>)
      : null;

  const payloadOptionsObj =
    payload.options && typeof payload.options === 'object' && !Array.isArray(payload.options)
      ? (payload.options as Record<string, unknown>)
      : null;

  const res = await processSingleIncomingLead(app, {
    tenantId: tenant.id,
    cfg,
    event,
    lead: leadObj,
    payment: paymentObj,
    payloadOptions: payloadOptionsObj,
    actorUserId,
    ipAddress,
  });

  await recordAuditLog(app.db, {
    actorUserId,
    actorRole: 'crm_sync',
    targetTenantId: tenant.id,
    action: 'CRM_SYNC_INBOUND',
    entityType: 'customer',
    entityId: res.customer_id,
    justification: `Evento '${event}' recebido do CRM (${res.action})`,
    ipAddress,
    after: {
      event,
      action: res.action,
      customer_id: res.customer_id,
      crm_lead_id: res.crm_lead_id,
      paid_applied: res.paid_applied ?? false,
      unlocked_devices_count: res.unlocked_devices_count ?? 0,
      locked_devices_count: res.locked_devices_count ?? 0,
      sync_config_commands_count: res.sync_config_commands_count ?? 0,
    },
  });

  await updateTenantSyncTelemetry(app, tenant.id, {
    status: 'ok',
    direction: 'inbound',
    incrementSyncedBy: res.action === 'unchanged' ? 0 : 1,
  });

  return {
    event,
    ...res,
  };
}
