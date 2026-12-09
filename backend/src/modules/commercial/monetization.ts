import { runWithRlsContext } from '../../db/adapter.js';
import {
  asBool,
  asNumber,
  nowIso,
  parseJsonSafe,
  type DbAdapter,
  type DbExecutor,
} from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import {
  encryptSensitive,
  randomId,
  randomToken,
  toEpochMsSafe,
  toIsoStringSafe,
} from '../../shared/crypto.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PaymentRequiredError,
} from '../../shared/errors.js';
import { generatePixBrCode, isRealPixKey } from '../../shared/pix-brcode.js';
import type { ParsedBankPixNotification } from '../../shared/pix-notification-parser.js';
import {
  canonicalizeFrontShortcutsList,
  computeTrialAndExpiryMetrics,
  DEFAULT_FRONT_SHORTCUTS,
  isSuperAdminOwnTenant,
  type BillingMode,
} from './service.js';

export type UpgradeItemCode =
  | 'ACTIVATE_PLAN_100'
  | 'CHANGE_CREDITS_1'
  | 'CHANGE_CREDITS_3'
  | 'CHANGE_CREDITS_6'
  | 'AI_30_DAYS'
  | 'EXTRA_100_CLIENTS';

export const VALID_UPGRADE_ITEM_CODES: readonly UpgradeItemCode[] = [
  'ACTIVATE_PLAN_100',
  'CHANGE_CREDITS_1',
  'CHANGE_CREDITS_3',
  'CHANGE_CREDITS_6',
  'AI_30_DAYS',
  'EXTRA_100_CLIENTS',
] as const;

export type MasterQuotaAction =
  | 'ACTIVATE_PLAN_100'
  | 'GRANT_CREDITS'
  | 'GRANT_AI_30_DAYS'
  | 'ADD_100_CLIENTS'
  | 'RESET_FREE_QUOTAS';

export const VALID_MASTER_QUOTA_ACTIONS: readonly MasterQuotaAction[] = [
  'ACTIVATE_PLAN_100',
  'GRANT_CREDITS',
  'GRANT_AI_30_DAYS',
  'ADD_100_CLIENTS',
  'RESET_FREE_QUOTAS',
] as const;

export type AiProviderType = 'openai' | 'openrouter';
export type MasterPixKeyType = 'PHONE' | 'CPF' | 'CNPJ' | 'EMAIL' | 'RANDOM';

export interface PlatformMonetizationSettings {
  id: string;
  trial_duration_hours: number;
  trial_max_clients: number;
  trial_ai_demo_limit: number;
  base_plan_price_brl: number;
  base_plan_max_clients: number;
  extra_100_clients_price_brl: number;
  single_change_price_brl: number;
  pack_3_changes_price_brl: number;
  pack_6_changes_price_brl: number;
  ai_free_days: number;
  ai_monthly_price_brl: number;
  ai_free_period_cap: number;
  ai_monthly_cap: number;
  charge_first_pix_activation: boolean;
  free_tv_messages_enabled: boolean;
  free_remote_lock_enabled: boolean;
  free_cleaner_enabled: boolean;
  master_pix_key: string;
  master_pix_key_type: MasterPixKeyType;
  master_pix_merchant_name: string;
  master_pix_merchant_city: string;
  master_pix_webhook_token: string;
  ai_provider: AiProviderType;
  ai_model: string;
  ai_api_key_enc: string | null;
  ai_api_key_mask: string | null;
  ai_estimated_brl_per_1k_tokens: number;
  downloader_short_code: string | null;
  firevpn_downloader_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpgradePackageOption {
  item_code: UpgradeItemCode;
  label: string;
  description: string;
  price_brl: number;
  savings_brl: number;
  badge: string | null;
  credits_granted?: number;
  ai_days_granted?: number;
  extra_clients_granted?: number;
}

export interface PartnerQuotaSummary {
  tenant_id: string;
  billing_mode: BillingMode;
  plan_name: string;
  plan_price_brl: number;
  plan_activated_at: string | null;
  plan_expires_at: string | null;
  is_trial: boolean;
  trial_expired: boolean;
  plan_expired: boolean;
  remaining_seconds: number | null;
  clients: {
    active: number;
    max: number;
    remaining: number;
  };
  free_quotas: {
    image: { total: number; used: number; remaining: number };
    app: { total: number; used: number; remaining: number };
    pix: { total: number; used: number; remaining: number };
  };
  change_credits: number;
  ai: {
    status:
      | 'TRIAL_DEMO'
      | 'TRIAL_DEMO_EXHAUSTED'
      | 'FREE_TRIAL_7D'
      | 'PAID_ACTIVE'
      | 'EXPIRED_LOCKED'
      | 'CAP_REACHED';
    allowed: boolean;
    mode: 'DEMO' | 'FREE_7D' | 'PAID_30D' | 'LOCKED';
    days_remaining: number;
    free_until: string | null;
    paid_until: string | null;
    active_until: string | null;
    demo_used: number;
    demo_limit: number;
    demo_remaining: number;
    cycle_used: number;
    cycle_cap: number;
    cycle_remaining: number;
    total_registrations: number;
    badge_text: string;
    lock_reason: string | null;
    provider: AiProviderType;
    model: string;
    configured: boolean;
  };
  included_free_features: {
    tv_messages: boolean;
    remote_lock: boolean;
    cleaner: boolean;
  };
  pricing: {
    trial_duration_hours: number;
    trial_max_clients: number;
    trial_ai_demo_limit: number;
    base_plan_price_brl: number;
    base_plan_max_clients: number;
    extra_100_clients_price_brl: number;
    single_change_price_brl: number;
    pack_3_changes_price_brl: number;
    pack_6_changes_price_brl: number;
    ai_free_days: number;
    ai_monthly_price_brl: number;
    charge_first_pix_activation: boolean;
  };
  packages: UpgradePackageOption[];
  master_pix_configured: boolean;
  recent_ledger?: Array<Record<string, unknown>>;
  pending_orders?: Array<Record<string, unknown>>;
}

export interface WhiteLabelChangeDetection {
  image_changed: boolean;
  app_changed: boolean;
  changed_image_fields: string[];
  changed_app_fields: string[];
}

export interface WhiteLabelCostPreview {
  image_changed: boolean;
  app_changed: boolean;
  changed_image_fields: string[];
  changed_app_fields: string[];
  free_image_will_be_used: boolean;
  free_app_will_be_used: boolean;
  credits_required: number;
  current_credits: number;
  has_enough_quota: boolean;
  missing_credits: number;
  requires_trial_upgrade: boolean;
  confirmation_message: string;
  packages: UpgradePackageOption[];
  quotas: PartnerQuotaSummary;
}

export function maskApiKey(plainKey: string): string {
  const trimmed = plainKey.trim();
  if (!trimmed) return '';
  const last4 = trimmed.slice(-4);
  if (trimmed.length <= 8) {
    return `****${trimmed.slice(-2)}`;
  }
  if (trimmed.startsWith('sk-or-')) {
    return `sk-or-...${last4}`;
  }
  if (trimmed.startsWith('sk-')) {
    return `sk-...${last4}`;
  }
  return `${trimmed.slice(0, 3)}...${last4}`;
}

export async function getPlatformMonetizationSettings(
  db: DbExecutor,
): Promise<PlatformMonetizationSettings> {
  const now = nowIso();
  let row = await db.queryOne<Record<string, unknown>>(
    `SELECT * FROM platform_monetization_settings WHERE id = 'default'`,
  );

  if (!row) {
    const generatedToken = `pixmwh_${randomToken(20)}`;
    await db.execute(
      `INSERT INTO platform_monetization_settings (id, master_pix_webhook_token, created_at, updated_at)
       VALUES ('default', ?, ?, ?)`,
      [generatedToken, now, now],
    );
    row = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM platform_monetization_settings WHERE id = 'default'`,
    );
  }

  let webhookToken = String(row?.master_pix_webhook_token ?? '').trim();
  if (!webhookToken) {
    webhookToken = `pixmwh_${randomToken(20)}`;
    await db.execute(
      `UPDATE platform_monetization_settings SET master_pix_webhook_token = ?, updated_at = ? WHERE id = 'default'`,
      [webhookToken, now],
    );
  }

  const keyTypeRaw = String(row?.master_pix_key_type ?? 'PHONE').toUpperCase();
  const keyType = (['PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM'].includes(keyTypeRaw)
    ? keyTypeRaw
    : 'PHONE') as MasterPixKeyType;

  const providerRaw = String(row?.ai_provider ?? 'openai').toLowerCase();
  const aiProvider: AiProviderType = providerRaw === 'openrouter' ? 'openrouter' : 'openai';

  return {
    id: 'default',
    trial_duration_hours: Math.max(0.5, asNumber(row?.trial_duration_hours, 2)),
    trial_max_clients: Math.max(1, Math.floor(asNumber(row?.trial_max_clients, 5))),
    trial_ai_demo_limit: Math.max(0, Math.floor(asNumber(row?.trial_ai_demo_limit, 3))),
    base_plan_price_brl: Math.max(0, asNumber(row?.base_plan_price_brl, 100)),
    base_plan_max_clients: Math.max(1, Math.floor(asNumber(row?.base_plan_max_clients, 100))),
    extra_100_clients_price_brl: Math.max(0, asNumber(row?.extra_100_clients_price_brl, 50)),
    single_change_price_brl: Math.max(0, asNumber(row?.single_change_price_brl, 20)),
    pack_3_changes_price_brl: Math.max(0, asNumber(row?.pack_3_changes_price_brl, 50)),
    pack_6_changes_price_brl: Math.max(0, asNumber(row?.pack_6_changes_price_brl, 90)),
    ai_free_days: Math.max(0, Math.floor(asNumber(row?.ai_free_days, 7))),
    ai_monthly_price_brl: Math.max(0, asNumber(row?.ai_monthly_price_brl, 50)),
    ai_free_period_cap: Math.max(1, Math.floor(asNumber(row?.ai_free_period_cap, 150))),
    ai_monthly_cap: Math.max(1, Math.floor(asNumber(row?.ai_monthly_cap, 300))),
    charge_first_pix_activation: asBool(row?.charge_first_pix_activation),
    free_tv_messages_enabled:
      row?.free_tv_messages_enabled !== undefined ? asBool(row.free_tv_messages_enabled) : true,
    free_remote_lock_enabled:
      row?.free_remote_lock_enabled !== undefined ? asBool(row.free_remote_lock_enabled) : true,
    free_cleaner_enabled:
      row?.free_cleaner_enabled !== undefined ? asBool(row.free_cleaner_enabled) : true,
    master_pix_key: String(row?.master_pix_key ?? '').trim(),
    master_pix_key_type: keyType,
    master_pix_merchant_name:
      String(row?.master_pix_merchant_name ?? 'NEWLAUNCHER MASTER').trim() || 'NEWLAUNCHER MASTER',
    master_pix_merchant_city:
      String(row?.master_pix_merchant_city ?? 'SAO PAULO').trim() || 'SAO PAULO',
    master_pix_webhook_token: webhookToken,
    ai_provider: aiProvider,
    ai_model:
      String(row?.ai_model ?? '').trim() ||
      (aiProvider === 'openrouter' ? 'openai/gpt-6-luna' : 'gpt-6-luna'),
    ai_api_key_enc: typeof row?.ai_api_key_enc === 'string' && row.ai_api_key_enc ? row.ai_api_key_enc : null,
    ai_api_key_mask: typeof row?.ai_api_key_mask === 'string' && row.ai_api_key_mask ? row.ai_api_key_mask : null,
    ai_estimated_brl_per_1k_tokens: Math.max(0, asNumber(row?.ai_estimated_brl_per_1k_tokens, 0.02)),
    downloader_short_code:
      typeof row?.downloader_short_code === 'string' && row.downloader_short_code.trim()
        ? row.downloader_short_code.trim()
        : null,
    firevpn_downloader_code:
      typeof row?.firevpn_downloader_code === 'string' && row.firevpn_downloader_code.trim()
        ? row.firevpn_downloader_code.trim()
        : null,
    created_at: toIsoStringSafe(row?.created_at) || now,
    updated_at: toIsoStringSafe(row?.updated_at) || now,
  };
}

export function formatSettingsForMasterApi(
  settings: PlatformMonetizationSettings,
  app: AppContext,
): Record<string, unknown> {
  const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
  const webhookUrl = `${basePublicUrl}/api/v1/webhooks/pix-master`;
  const webhookUrlWithToken = `${webhookUrl}?token=${encodeURIComponent(settings.master_pix_webhook_token)}`;

  const masterPixConfigured = isRealPixKey(settings.master_pix_key);
  let sampleBrcode: string | null = null;
  if (masterPixConfigured) {
    try {
      sampleBrcode = generatePixBrCode({
        pixKey: settings.master_pix_key,
        merchantName: settings.master_pix_merchant_name,
        merchantCity: settings.master_pix_merchant_city,
        amountBrl: settings.base_plan_price_brl,
        txid: 'MASTERPIXTEST',
      });
    } catch {
      sampleBrcode = null;
    }
  }

  return {
    id: settings.id,
    trial_duration_hours: settings.trial_duration_hours,
    trial_max_clients: settings.trial_max_clients,
    trial_ai_demo_limit: settings.trial_ai_demo_limit,
    base_plan_price_brl: settings.base_plan_price_brl,
    base_plan_max_clients: settings.base_plan_max_clients,
    extra_100_clients_price_brl: settings.extra_100_clients_price_brl,
    single_change_price_brl: settings.single_change_price_brl,
    pack_3_changes_price_brl: settings.pack_3_changes_price_brl,
    pack_6_changes_price_brl: settings.pack_6_changes_price_brl,
    ai_free_days: settings.ai_free_days,
    ai_monthly_price_brl: settings.ai_monthly_price_brl,
    ai_free_period_cap: settings.ai_free_period_cap,
    ai_monthly_cap: settings.ai_monthly_cap,
    charge_first_pix_activation: settings.charge_first_pix_activation,
    free_tv_messages_enabled: settings.free_tv_messages_enabled,
    free_remote_lock_enabled: settings.free_remote_lock_enabled,
    free_cleaner_enabled: settings.free_cleaner_enabled,
    master_pix_configured: masterPixConfigured,
    master_pix_key: masterPixConfigured ? settings.master_pix_key : '',
    master_pix_key_type: settings.master_pix_key_type,
    master_pix_merchant_name: settings.master_pix_merchant_name,
    master_pix_merchant_city: settings.master_pix_merchant_city,
    master_pix_webhook_token: settings.master_pix_webhook_token,
    master_pix_webhook_url: webhookUrl,
    master_pix_webhook_url_with_token: webhookUrlWithToken,
    master_pix_sample_brcode: sampleBrcode,
    ai_provider: settings.ai_provider,
    ai_model: settings.ai_model,
    ai_api_key_configured: Boolean(settings.ai_api_key_enc),
    ai_api_key_mask: settings.ai_api_key_mask,
    ai_estimated_brl_per_1k_tokens: settings.ai_estimated_brl_per_1k_tokens,
    downloader_short_code: settings.downloader_short_code ?? app.config.downloaderShortCode ?? null,
    firevpn_downloader_code:
      settings.firevpn_downloader_code ?? app.config.fireVpnDownloaderCode ?? null,
    updated_at: settings.updated_at,
  };
}

export async function updatePlatformMonetizationSettings(
  app: AppContext,
  body: Record<string, unknown>,
  actor: { id: string; role: string; ip: string },
): Promise<PlatformMonetizationSettings> {
  const current = await getPlatformMonetizationSettings(app.db);

  const readNonNegNum = (key: string, fallback: number, min = 0): number => {
    if (body[key] === undefined || body[key] === null || body[key] === '') return fallback;
    const n = Number(body[key]);
    if (!Number.isFinite(n) || n < min) {
      throw new BadRequestError(`Campo '${key}' inválido (deve ser número >= ${min}).`);
    }
    return n;
  };

  const readBool = (key: string, fallback: boolean): boolean => {
    if (body[key] === undefined || body[key] === null) return fallback;
    const val = body[key];
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === '1' || val === 1) return true;
    if (val === 'false' || val === '0' || val === 0) return false;
    return fallback;
  };

  const trialDurationHours = readNonNegNum('trial_duration_hours', current.trial_duration_hours, 0.5);
  const trialMaxClients = Math.floor(readNonNegNum('trial_max_clients', current.trial_max_clients, 1));
  const trialAiDemoLimit = Math.floor(readNonNegNum('trial_ai_demo_limit', current.trial_ai_demo_limit, 0));
  const basePlanPriceBrl = readNonNegNum('base_plan_price_brl', current.base_plan_price_brl, 0);
  const basePlanMaxClients = Math.floor(
    readNonNegNum('base_plan_max_clients', current.base_plan_max_clients, 1),
  );
  const extra100ClientsPriceBrl = readNonNegNum(
    'extra_100_clients_price_brl',
    current.extra_100_clients_price_brl,
    0,
  );
  const singleChangePriceBrl = readNonNegNum(
    'single_change_price_brl',
    current.single_change_price_brl,
    0,
  );
  const pack3ChangesPriceBrl = readNonNegNum(
    'pack_3_changes_price_brl',
    current.pack_3_changes_price_brl,
    0,
  );
  const pack6ChangesPriceBrl = readNonNegNum(
    'pack_6_changes_price_brl',
    current.pack_6_changes_price_brl,
    0,
  );
  const aiFreeDays = Math.floor(readNonNegNum('ai_free_days', current.ai_free_days, 0));
  const aiMonthlyPriceBrl = readNonNegNum('ai_monthly_price_brl', current.ai_monthly_price_brl, 0);
  const aiFreePeriodCap = Math.floor(readNonNegNum('ai_free_period_cap', current.ai_free_period_cap, 1));
  const aiMonthlyCap = Math.floor(readNonNegNum('ai_monthly_cap', current.ai_monthly_cap, 1));
  const aiEstimatedBrlPer1k = readNonNegNum(
    'ai_estimated_brl_per_1k_tokens',
    current.ai_estimated_brl_per_1k_tokens,
    0,
  );

  const chargeFirstPixActivation = readBool(
    'charge_first_pix_activation',
    current.charge_first_pix_activation,
  );
  const freeTvMessagesEnabled = readBool('free_tv_messages_enabled', current.free_tv_messages_enabled);
  const freeRemoteLockEnabled = readBool('free_remote_lock_enabled', current.free_remote_lock_enabled);
  const freeCleanerEnabled = readBool('free_cleaner_enabled', current.free_cleaner_enabled);

  const masterPixKey =
    body.master_pix_key !== undefined ? String(body.master_pix_key ?? '').trim() : current.master_pix_key;
  if (masterPixKey && !isRealPixKey(masterPixKey)) {
    throw new BadRequestError(
      'Informe uma Chave PIX Master real (CPF, CNPJ, e-mail, telefone válido ou chave aleatória). Valores de exemplo não são permitidos.',
      'INVALID_PIX_KEY',
    );
  }

  const keyTypeRaw =
    body.master_pix_key_type !== undefined
      ? String(body.master_pix_key_type ?? '').trim().toUpperCase()
      : current.master_pix_key_type;
  if (!['PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM'].includes(keyTypeRaw)) {
    throw new BadRequestError('master_pix_key_type inválido. Use PHONE, CPF, CNPJ, EMAIL ou RANDOM.');
  }
  const masterPixKeyType = keyTypeRaw as MasterPixKeyType;

  const masterPixMerchantName =
    body.master_pix_merchant_name !== undefined
      ? String(body.master_pix_merchant_name ?? '').trim() || 'NEWLAUNCHER MASTER'
      : current.master_pix_merchant_name;
  const masterPixMerchantCity =
    body.master_pix_merchant_city !== undefined
      ? String(body.master_pix_merchant_city ?? '').trim() || 'SAO PAULO'
      : current.master_pix_merchant_city;

  const regenerateToken = readBool('regenerate_webhook_token', false);
  const masterPixWebhookToken = regenerateToken
    ? `pixmwh_${randomToken(20)}`
    : typeof body.master_pix_webhook_token === 'string' && body.master_pix_webhook_token.trim()
      ? body.master_pix_webhook_token.trim()
      : current.master_pix_webhook_token;

  const aiProviderRaw =
    body.ai_provider !== undefined
      ? String(body.ai_provider ?? '').trim().toLowerCase()
      : current.ai_provider;
  if (!['openai', 'openrouter'].includes(aiProviderRaw)) {
    throw new BadRequestError("ai_provider inválido. Use 'openai' ou 'openrouter'.");
  }
  const aiProvider = aiProviderRaw as AiProviderType;

  const aiModel =
    body.ai_model !== undefined && String(body.ai_model ?? '').trim()
      ? String(body.ai_model).trim()
      : aiProvider !== current.ai_provider
        ? aiProvider === 'openrouter'
          ? 'openai/gpt-6-luna'
          : 'gpt-6-luna'
        : current.ai_model;

  let aiApiKeyEnc = current.ai_api_key_enc;
  let aiApiKeyMask = current.ai_api_key_mask;

  const clearApiKey = readBool('clear_ai_api_key', false);
  if (clearApiKey) {
    aiApiKeyEnc = null;
    aiApiKeyMask = null;
  } else if (typeof body.ai_api_key === 'string' && body.ai_api_key.trim() !== '') {
    const plain = body.ai_api_key.trim();
    if (plain.length < 8) {
      throw new BadRequestError('A chave de API da IA parece curta demais (mínimo 8 caracteres).');
    }
    aiApiKeyEnc = encryptSensitive(plain, app.config.passwordPepper);
    aiApiKeyMask = maskApiKey(plain);
  }

  const now = nowIso();
  await app.db.execute(
    `UPDATE platform_monetization_settings
     SET trial_duration_hours = ?,
         trial_max_clients = ?,
         trial_ai_demo_limit = ?,
         base_plan_price_brl = ?,
         base_plan_max_clients = ?,
         extra_100_clients_price_brl = ?,
         single_change_price_brl = ?,
         pack_3_changes_price_brl = ?,
         pack_6_changes_price_brl = ?,
         ai_free_days = ?,
         ai_monthly_price_brl = ?,
         ai_free_period_cap = ?,
         ai_monthly_cap = ?,
         charge_first_pix_activation = ?,
         free_tv_messages_enabled = ?,
         free_remote_lock_enabled = ?,
         free_cleaner_enabled = ?,
         master_pix_key = ?,
         master_pix_key_type = ?,
         master_pix_merchant_name = ?,
         master_pix_merchant_city = ?,
         master_pix_webhook_token = ?,
         ai_provider = ?,
         ai_model = ?,
         ai_api_key_enc = ?,
         ai_api_key_mask = ?,
         ai_estimated_brl_per_1k_tokens = ?,
         updated_at = ?
     WHERE id = 'default'`,
    [
      trialDurationHours,
      trialMaxClients,
      trialAiDemoLimit,
      basePlanPriceBrl,
      basePlanMaxClients,
      extra100ClientsPriceBrl,
      singleChangePriceBrl,
      pack3ChangesPriceBrl,
      pack6ChangesPriceBrl,
      aiFreeDays,
      aiMonthlyPriceBrl,
      aiFreePeriodCap,
      aiMonthlyCap,
      chargeFirstPixActivation,
      freeTvMessagesEnabled,
      freeRemoteLockEnabled,
      freeCleanerEnabled,
      masterPixKey,
      masterPixKeyType,
      masterPixMerchantName,
      masterPixMerchantCity,
      masterPixWebhookToken,
      aiProvider,
      aiModel,
      aiApiKeyEnc,
      aiApiKeyMask,
      aiEstimatedBrlPer1k,
      now,
    ],
  );

  const updated = await getPlatformMonetizationSettings(app.db);

  await recordAuditLog(app.db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'UPDATE_MONETIZATION_SETTINGS',
    entityType: 'platform_monetization_settings',
    entityId: 'default',
    justification:
      typeof body.justification === 'string' && body.justification.trim()
        ? body.justification.trim()
        : 'Atualização das configurações globais de monetização, PIX Master e IA GPT-6 Luna',
    ipAddress: actor.ip,
    after: {
      base_plan_price_brl: updated.base_plan_price_brl,
      single_change_price_brl: updated.single_change_price_brl,
      pack_3_changes_price_brl: updated.pack_3_changes_price_brl,
      pack_6_changes_price_brl: updated.pack_6_changes_price_brl,
      ai_monthly_price_brl: updated.ai_monthly_price_brl,
      extra_100_clients_price_brl: updated.extra_100_clients_price_brl,
      charge_first_pix_activation: updated.charge_first_pix_activation,
      ai_provider: updated.ai_provider,
      ai_model: updated.ai_model,
      ai_api_key_configured: Boolean(updated.ai_api_key_enc),
      ai_api_key_mask: updated.ai_api_key_mask,
      master_pix_key_configured: isRealPixKey(updated.master_pix_key),
    },
  });

  return updated;
}

export function buildUpgradePackagesList(
  settings: PlatformMonetizationSettings,
): UpgradePackageOption[] {
  const pack3Savings = Math.max(
    0,
    Math.round((settings.single_change_price_brl * 3 - settings.pack_3_changes_price_brl) * 100) / 100,
  );
  const pack6Savings = Math.max(
    0,
    Math.round((settings.single_change_price_brl * 6 - settings.pack_6_changes_price_brl) * 100) / 100,
  );

  return [
    {
      item_code: 'ACTIVATE_PLAN_100',
      label: `Plano Fixo ${settings.base_plan_max_clients} Clientes`,
      description: `Até ${settings.base_plan_max_clients} clientes + 1ª Montagem Completa Grátis (1 imagem + 1 app + 1ª config PIX) + ${settings.ai_free_days} dias grátis de IA GPT-6 Luna`,
      price_brl: settings.base_plan_price_brl,
      savings_brl: 0,
      badge: 'Entrada fixa',
      ai_days_granted: settings.ai_free_days,
    },
    {
      item_code: 'CHANGE_CREDITS_1',
      label: '1 Alteração Avulsa',
      description: '1 crédito para publicar nova imagem, novo App/APK ou trocar chave PIX',
      price_brl: settings.single_change_price_brl,
      savings_brl: 0,
      badge: null,
      credits_granted: 1,
    },
    {
      item_code: 'CHANGE_CREDITS_3',
      label: 'Pacote 3 Alterações',
      description: '3 créditos de alteração sob demanda para imagem, App/APK ou chave PIX',
      price_brl: settings.pack_3_changes_price_brl,
      savings_brl: pack3Savings,
      badge: pack3Savings > 0 ? `Economize R$ ${pack3Savings.toFixed(0)}` : 'Mais popular',
      credits_granted: 3,
    },
    {
      item_code: 'CHANGE_CREDITS_6',
      label: 'Pacote 6 Alterações',
      description: '6 créditos de alteração sob demanda com o menor custo por publicação',
      price_brl: settings.pack_6_changes_price_brl,
      savings_brl: pack6Savings,
      badge: pack6Savings > 0 ? `Economize R$ ${pack6Savings.toFixed(0)}` : 'Melhor custo',
      credits_granted: 6,
    },
    {
      item_code: 'AI_30_DAYS',
      label: 'Cadastro por IA GPT-6 Luna (+30 dias)',
      description: `Cadastro por Foto em lote e Voz liberado por 30 dias (até ${settings.ai_monthly_cap} cadastros/ciclo)`,
      price_brl: settings.ai_monthly_price_brl,
      savings_brl: 0,
      badge: 'IA GPT-6 Luna',
      ai_days_granted: 30,
    },
    {
      item_code: 'EXTRA_100_CLIENTS',
      label: 'Expansão +100 Clientes',
      description: 'Adiciona +100 vagas ativas na sua carteira de clientes imediatamente',
      price_brl: settings.extra_100_clients_price_brl,
      savings_brl: 0,
      badge: 'Escala',
      extra_clients_granted: 100,
    },
  ];
}

export async function appendQuotaLedger(
  tx: DbExecutor,
  input: {
    tenantId: string;
    actorUserId?: string | null;
    eventType: string;
    resourceType: string;
    deltaCredits?: number;
    creditsAfter: number;
    referenceOrderId?: string | null;
    notes?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<string> {
  const id = randomId();
  const now = nowIso();
  await tx.execute(
    `INSERT INTO reseller_quota_ledger (
      id, tenant_id, actor_user_id, event_type, resource_type,
      delta_credits, credits_after, reference_order_id, notes, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.tenantId,
      input.actorUserId ?? null,
      input.eventType,
      input.resourceType,
      input.deltaCredits ?? 0,
      Math.max(0, input.creditsAfter),
      input.referenceOrderId ?? null,
      input.notes ?? null,
      JSON.stringify(input.metadata ?? {}),
      now,
    ],
  );
  return id;
}

export async function expireStaleUpgradeOrders(
  db: DbExecutor,
  tenantId?: string | null,
): Promise<number> {
  const now = nowIso();
  const res = tenantId
    ? await db.execute(
        `UPDATE reseller_upgrade_orders
         SET status = 'EXPIRED', updated_at = ?
         WHERE tenant_id = ? AND status = 'PENDING' AND expires_at <= ?`,
        [now, tenantId, now],
      )
    : await db.execute(
        `UPDATE reseller_upgrade_orders
         SET status = 'EXPIRED', updated_at = ?
         WHERE status = 'PENDING' AND expires_at <= ?`,
        [now, now],
      );
  return res.changes;
}

export async function getPartnerQuotaSummary(
  db: DbExecutor,
  tenantId: string,
  options: { includeHistory?: boolean; settings?: PlatformMonetizationSettings; nowMs?: number } = {},
): Promise<PartnerQuotaSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const settings = options.settings ?? (await getPlatformMonetizationSettings(db));

  const t = await db.queryOne<Record<string, unknown>>(
    `SELECT
      id, billing_mode, plan_name, plan_price_brl, max_clients, plan_expires_at,
      plan_activated_at, change_credits,
      free_image_quota_total, free_image_quota_used,
      free_app_quota_total, free_app_quota_used,
      free_pix_quota_total, free_pix_quota_used,
      ai_free_until, ai_paid_until, ai_demo_used,
      ai_cycle_started_at, ai_cycle_registrations_used, ai_total_registrations
     FROM tenants WHERE id = ?`,
    [tenantId],
  );

  if (!t) {
    throw new NotFoundError('Revendedor não encontrado.');
  }

  const cnt = await db.queryOne<{ active_count: number }>(
    `SELECT COUNT(*) AS active_count FROM customers WHERE tenant_id = ? AND status = 'ACTIVE'`,
    [tenantId],
  );

  const rawMode = String(t.billing_mode ?? 'FIXED_PLAN').toUpperCase();
  const billingMode: BillingMode =
    rawMode === 'TRIAL' ? 'TRIAL' : rawMode === 'CREDITS' ? 'CREDITS' : 'FIXED_PLAN';
  const defaultMax =
    billingMode === 'TRIAL' ? settings.trial_max_clients : settings.base_plan_max_clients;
  const maxClients = Math.max(1, Math.floor(asNumber(t.max_clients, defaultMax)));
  const activeClients = Math.floor(asNumber(cnt?.active_count, 0));
  const superAdminOwnTenant = await isSuperAdminOwnTenant(db, tenantId);
  const effectivePlanExpiresAt =
    superAdminOwnTenant && billingMode === 'FIXED_PLAN' ? null : t.plan_expires_at;
  const timing = computeTrialAndExpiryMetrics(billingMode, effectivePlanExpiresAt, nowMs);

  const freeImageTotal = Math.max(0, Math.floor(asNumber(t.free_image_quota_total, 0)));
  const freeImageUsed = Math.max(0, Math.floor(asNumber(t.free_image_quota_used, 0)));
  const freeAppTotal = Math.max(0, Math.floor(asNumber(t.free_app_quota_total, 0)));
  const freeAppUsed = Math.max(0, Math.floor(asNumber(t.free_app_quota_used, 0)));
  const freePixTotal = settings.charge_first_pix_activation
    ? 0
    : Math.max(0, Math.floor(asNumber(t.free_pix_quota_total, 0)));
  const freePixUsed = Math.max(0, Math.floor(asNumber(t.free_pix_quota_used, 0)));

  const changeCredits = Math.max(0, Math.floor(asNumber(t.change_credits, 0)));

  const aiFreeUntil = t.ai_free_until ? toIsoStringSafe(t.ai_free_until) : null;
  const aiPaidUntil = t.ai_paid_until ? toIsoStringSafe(t.ai_paid_until) : null;
  const aiFreeMs = aiFreeUntil ? toEpochMsSafe(aiFreeUntil, 0) : 0;
  const aiPaidMs = aiPaidUntil ? toEpochMsSafe(aiPaidUntil, 0) : 0;

  const aiDemoUsed = Math.max(0, Math.floor(asNumber(t.ai_demo_used, 0)));
  const aiCycleUsed = Math.max(0, Math.floor(asNumber(t.ai_cycle_registrations_used, 0)));
  const aiTotalReg = Math.max(0, Math.floor(asNumber(t.ai_total_registrations, 0)));

  let aiStatus: PartnerQuotaSummary['ai']['status'];
  let aiAllowed = false;
  let aiMode: PartnerQuotaSummary['ai']['mode'];
  let daysRemaining = 0;
  let activeUntil: string | null = null;
  let cycleCap = settings.ai_free_period_cap;
  let badgeText = '';
  let lockReason: string | null = null;

  if (billingMode === 'TRIAL') {
    const demoLimit = settings.trial_ai_demo_limit;
    cycleCap = demoLimit;
    if (timing.trial_expired) {
      aiStatus = 'EXPIRED_LOCKED';
      aiAllowed = false;
      aiMode = 'LOCKED';
      lockReason = 'Seu teste grátis de 2 horas terminou. Ative o Plano Fixo R$ 100 para continuar.';
      badgeText = `Teste encerrado — ative o plano R$ ${settings.base_plan_price_brl} (+${settings.ai_free_days}d IA grátis)`;
    } else if (aiDemoUsed < demoLimit) {
      aiStatus = 'TRIAL_DEMO';
      aiAllowed = true;
      aiMode = 'DEMO';
      badgeText = `Degustação IA: ${aiDemoUsed}/${demoLimit} cadastros usados`;
    } else {
      aiStatus = 'TRIAL_DEMO_EXHAUSTED';
      aiAllowed = false;
      aiMode = 'LOCKED';
      lockReason = `Você atingiu o limite de ${demoLimit} cadastros degustação na IA durante o teste grátis.`;
      badgeText = `Degustação IA concluída (${aiDemoUsed}/${demoLimit}) — ative o plano R$ ${settings.base_plan_price_brl}`;
    }
  } else if (aiPaidMs > nowMs) {
    activeUntil = aiPaidUntil;
    daysRemaining = Math.max(1, Math.ceil((aiPaidMs - nowMs) / (24 * 3600_000)));
    cycleCap = settings.ai_monthly_cap;
    if (aiCycleUsed >= cycleCap) {
      aiStatus = 'CAP_REACHED';
      aiAllowed = false;
      aiMode = 'PAID_30D';
      lockReason = `Limite de ${cycleCap} cadastros IA do ciclo mensal atingido.`;
      badgeText = `Limite IA do ciclo atingido (${aiCycleUsed}/${cycleCap})`;
    } else {
      aiStatus = 'PAID_ACTIVE';
      aiAllowed = true;
      aiMode = 'PAID_30D';
      const diaLabel = daysRemaining === 1 ? 'falta 1 dia' : `faltam ${daysRemaining} dias`;
      badgeText = `IA Ativa: ${diaLabel} — você já cadastrou ${aiTotalReg} clientes com IA`;
    }
  } else if (aiFreeMs > nowMs) {
    activeUntil = aiFreeUntil;
    daysRemaining = Math.max(1, Math.ceil((aiFreeMs - nowMs) / (24 * 3600_000)));
    cycleCap = settings.ai_free_period_cap;
    if (aiCycleUsed >= cycleCap) {
      aiStatus = 'CAP_REACHED';
      aiAllowed = false;
      aiMode = 'FREE_7D';
      lockReason = `Limite de ${cycleCap} cadastros IA do período gratuito de ${settings.ai_free_days} dias atingido.`;
      badgeText = `Limite IA grátis atingido (${aiCycleUsed}/${cycleCap})`;
    } else {
      aiStatus = 'FREE_TRIAL_7D';
      aiAllowed = true;
      aiMode = 'FREE_7D';
      const diaLabel = daysRemaining === 1 ? 'falta 1 dia' : `faltam ${daysRemaining} dias`;
      badgeText = `IA Grátis: ${diaLabel} — você já cadastrou ${aiTotalReg} clientes com IA`;
    }
  } else {
    aiStatus = 'EXPIRED_LOCKED';
    aiAllowed = false;
    aiMode = 'LOCKED';
    cycleCap = settings.ai_monthly_cap;
    lockReason = `Seu período gratuito de ${settings.ai_free_days} dias de IA encerrou. Libere +30 dias por R$ ${settings.ai_monthly_price_brl}.`;
    badgeText = `IA bloqueada — liberar +30 dias por R$ ${settings.ai_monthly_price_brl}`;
  }

  const packages = buildUpgradePackagesList(settings);

  const summary: PartnerQuotaSummary = {
    tenant_id: tenantId,
    billing_mode: billingMode,
    plan_name:
      String(t.plan_name ?? '') ||
      (billingMode === 'TRIAL'
        ? `Teste Grátis ${settings.trial_duration_hours}h (até ${settings.trial_max_clients} clientes)`
        : `Plano Fixo ${settings.base_plan_max_clients} Clientes`),
    plan_price_brl: asNumber(
      t.plan_price_brl,
      billingMode === 'TRIAL' ? 0 : settings.base_plan_price_brl,
    ),
    plan_activated_at: t.plan_activated_at ? toIsoStringSafe(t.plan_activated_at) : null,
    ...timing,
    clients: {
      active: activeClients,
      max: maxClients,
      remaining: Math.max(0, maxClients - activeClients),
    },
    free_quotas: {
      image: {
        total: freeImageTotal,
        used: freeImageUsed,
        remaining: Math.max(0, freeImageTotal - freeImageUsed),
      },
      app: {
        total: freeAppTotal,
        used: freeAppUsed,
        remaining: Math.max(0, freeAppTotal - freeAppUsed),
      },
      pix: {
        total: freePixTotal,
        used: freePixUsed,
        remaining: Math.max(0, freePixTotal - freePixUsed),
      },
    },
    change_credits: changeCredits,
    ai: {
      status: aiStatus,
      allowed: aiAllowed,
      mode: aiMode,
      days_remaining: daysRemaining,
      free_until: aiFreeUntil,
      paid_until: aiPaidUntil,
      active_until: activeUntil,
      demo_used: aiDemoUsed,
      demo_limit: settings.trial_ai_demo_limit,
      demo_remaining: Math.max(0, settings.trial_ai_demo_limit - aiDemoUsed),
      cycle_used: billingMode === 'TRIAL' ? aiDemoUsed : aiCycleUsed,
      cycle_cap: cycleCap,
      cycle_remaining: Math.max(
        0,
        cycleCap - (billingMode === 'TRIAL' ? aiDemoUsed : aiCycleUsed),
      ),
      total_registrations: aiTotalReg,
      badge_text: badgeText,
      lock_reason: lockReason,
      provider: settings.ai_provider,
      model: settings.ai_model,
      configured: Boolean(settings.ai_api_key_enc),
    },
    included_free_features: {
      tv_messages: settings.free_tv_messages_enabled,
      remote_lock: settings.free_remote_lock_enabled,
      cleaner: settings.free_cleaner_enabled,
    },
    pricing: {
      trial_duration_hours: settings.trial_duration_hours,
      trial_max_clients: settings.trial_max_clients,
      trial_ai_demo_limit: settings.trial_ai_demo_limit,
      base_plan_price_brl: settings.base_plan_price_brl,
      base_plan_max_clients: settings.base_plan_max_clients,
      extra_100_clients_price_brl: settings.extra_100_clients_price_brl,
      single_change_price_brl: settings.single_change_price_brl,
      pack_3_changes_price_brl: settings.pack_3_changes_price_brl,
      pack_6_changes_price_brl: settings.pack_6_changes_price_brl,
      ai_free_days: settings.ai_free_days,
      ai_monthly_price_brl: settings.ai_monthly_price_brl,
      charge_first_pix_activation: settings.charge_first_pix_activation,
    },
    packages,
    master_pix_configured: isRealPixKey(settings.master_pix_key),
  };

  if (options.includeHistory) {
    await expireStaleUpgradeOrders(db, tenantId);
    const ledgerRows = await db.query<Record<string, unknown>>(
      `SELECT * FROM reseller_quota_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 30`,
      [tenantId],
    );
    const pendingRows = await db.query<Record<string, unknown>>(
      `SELECT * FROM reseller_upgrade_orders WHERE tenant_id = ? AND status = 'PENDING' ORDER BY created_at DESC LIMIT 10`,
      [tenantId],
    );

    summary.recent_ledger = ledgerRows.map((r) => ({
      ...r,
      metadata: parseJsonSafe(r.metadata_json, {}),
      created_at: toIsoStringSafe(r.created_at),
    }));
    summary.pending_orders = pendingRows.map(formatUpgradeOrderRow);
  }

  return summary;
}

export function formatUpgradeOrderRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    base_amount_brl: asNumber(row.base_amount_brl, 0),
    unique_cents: Math.floor(asNumber(row.unique_cents, 0)),
    amount_brl: asNumber(row.amount_brl, 0),
    expires_at: toIsoStringSafe(row.expires_at),
    paid_at: row.paid_at ? toIsoStringSafe(row.paid_at) : null,
    created_at: toIsoStringSafe(row.created_at),
    updated_at: toIsoStringSafe(row.updated_at),
  };
}

// =============================================================================
// ATIVAÇÃO PLANO R$ 100 (+ 1ª Montagem Completa Grátis + 7 dias IA GPT-6 Luna)
// =============================================================================
export async function activateFixedPlanBenefitInTx(
  tx: DbExecutor,
  params: {
    tenantId: string;
    actorUserId?: string | null;
    settings: PlatformMonetizationSettings;
    referenceOrderId?: string | null;
    notes?: string;
    planPriceOverride?: number | null;
    maxClientsOverride?: number | null;
    planExpiresAtOverride?: string | null;
    planNameOverride?: string | null;
  },
): Promise<void> {
  const existing = await tx.queryOne<{
    max_clients: number | null;
    change_credits: number | null;
    free_image_quota_total: number | null;
    free_app_quota_total: number | null;
    free_pix_quota_total: number | null;
    plan_activated_at: string | Date | null;
    ai_free_until: string | Date | null;
  }>(
    `SELECT max_clients, change_credits, free_image_quota_total, free_app_quota_total,
            free_pix_quota_total, plan_activated_at, ai_free_until
     FROM tenants WHERE id = ?`,
    [params.tenantId],
  );
  if (!existing) {
    throw new NotFoundError('Revendedor não encontrado para ativação do plano.');
  }

  const now = nowIso();
  const nowMs = Date.now();
  const targetMaxClients = Math.max(
    params.maxClientsOverride ?? params.settings.base_plan_max_clients,
    Math.floor(asNumber(existing.max_clients, 0)),
    params.settings.base_plan_max_clients,
  );
  const planPrice = params.planPriceOverride ?? params.settings.base_plan_price_brl;
  const planName =
    params.planNameOverride ?? `Plano Fixo ${targetMaxClients} Clientes`;
  const planExpiresAt =
    params.planExpiresAtOverride ?? new Date(nowMs + 30 * 24 * 3600_000).toISOString();

  const planActivatedAt = existing.plan_activated_at
    ? toIsoStringSafe(existing.plan_activated_at)
    : now;

  const nextFreeImageTotal = Math.max(1, Math.floor(asNumber(existing.free_image_quota_total, 0)));
  const nextFreeAppTotal = Math.max(1, Math.floor(asNumber(existing.free_app_quota_total, 0)));
  const nextFreePixTotal = params.settings.charge_first_pix_activation
    ? Math.floor(asNumber(existing.free_pix_quota_total, 0))
    : Math.max(1, Math.floor(asNumber(existing.free_pix_quota_total, 0)));

  const aiFreeDays = params.settings.ai_free_days;
  const candidateAiFreeMs = nowMs + aiFreeDays * 24 * 3600_000;
  const existingAiFreeMs = existing.ai_free_until ? toEpochMsSafe(existing.ai_free_until, 0) : 0;
  const nextAiFreeUntil =
    aiFreeDays > 0
      ? new Date(Math.max(existingAiFreeMs, candidateAiFreeMs)).toISOString()
      : existing.ai_free_until
        ? toIsoStringSafe(existing.ai_free_until)
        : null;

  await tx.execute(
    `UPDATE tenants
     SET billing_mode = 'FIXED_PLAN',
         plan_type = 'PRO',
         plan_name = ?,
         plan_price_brl = ?,
         max_clients = ?,
         plan_expires_at = ?,
         plan_activated_at = ?,
         free_image_quota_total = ?,
         free_app_quota_total = ?,
         free_pix_quota_total = ?,
         ai_free_until = ?,
         ai_cycle_started_at = ?,
         ai_cycle_registrations_used = 0,
         updated_at = ?
     WHERE id = ?`,
    [
      planName,
      planPrice,
      targetMaxClients,
      planExpiresAt,
      planActivatedAt,
      nextFreeImageTotal,
      nextFreeAppTotal,
      nextFreePixTotal,
      nextAiFreeUntil,
      now,
      now,
      params.tenantId,
    ],
  );

  await appendQuotaLedger(tx, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId ?? null,
    eventType: 'ACTIVATE_PLAN_100',
    resourceType: 'PLAN',
    deltaCredits: 0,
    creditsAfter: Math.max(0, Math.floor(asNumber(existing.change_credits, 0))),
    referenceOrderId: params.referenceOrderId ?? null,
    notes:
      params.notes ??
      `Ativação do Plano Fixo (${targetMaxClients} clientes) com 1ª Montagem Completa Grátis + ${aiFreeDays} dias grátis de IA GPT-6 Luna`,
    metadata: {
      max_clients: targetMaxClients,
      free_image_quota_total: nextFreeImageTotal,
      free_app_quota_total: nextFreeAppTotal,
      free_pix_quota_total: nextFreePixTotal,
      ai_free_until: nextAiFreeUntil,
    },
  });
}

// =============================================================================
// BLINDAGEM #2 — DETECÇÃO DE MUDANÇA EFETIVA E CONSUMO ATÔMICO DE COTAS/CRÉDITOS
// =============================================================================
export function normalizeStableImageUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // 1) URL assinada interna `/api/v1/files/<base64urlPayload>.<sig>`: extrai `relPath` estável
  const signedFileMatch = /\/api\/v1\/files\/([A-Za-z0-9_-]+)\.[0-9a-fA-F]+(?:[?#].*)?$/.exec(
    trimmed,
  );
  if (signedFileMatch && signedFileMatch[1]) {
    try {
      const decoded = JSON.parse(
        Buffer.from(signedFileMatch[1], 'base64url').toString('utf8'),
      ) as { relPath?: unknown };
      if (typeof decoded.relPath === 'string' && decoded.relPath.trim()) {
        return `file:${decoded.relPath.trim().toLowerCase()}`;
      }
    } catch {
      // Fallback para normalização de URL abaixo
    }
  }

  // 2) URL HTTP(S) com query mutável (?token=..., ?X-Amz-Signature=...): remove query/fragmento
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `url:${parsed.origin.toLowerCase()}${cleanPath}`;
  } catch {
    const withoutQuery = trimmed.split(/[?#]/)[0]?.trim() ?? '';
    return withoutQuery ? `path:${withoutQuery.toLowerCase()}` : null;
  }
}

interface MediaImageRefSets {
  assetIds: Set<string>;
  stableUrls: Set<string>;
}

function extractMediaImageRefSets(itemsRaw: unknown): MediaImageRefSets {
  const assetIds = new Set<string>();
  const stableUrls = new Set<string>();
  if (!Array.isArray(itemsRaw)) {
    return { assetIds, stableUrls };
  }
  for (const item of itemsRaw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const rawAssetId =
      typeof obj.image_asset_id === 'string' && obj.image_asset_id.trim()
        ? obj.image_asset_id.trim()
        : null;
    if (rawAssetId) {
      assetIds.add(rawAssetId);
    }
    const rawUrl =
      typeof obj.image_url === 'string' && obj.image_url.trim() ? obj.image_url.trim() : null;
    if (rawUrl) {
      const stable = normalizeStableImageUrl(rawUrl);
      if (stable) {
        stableUrls.add(stable);
      }
    }
  }
  return { assetIds, stableUrls };
}

function hasNewMediaCollectionImage(
  prevItemsRaw: unknown,
  nextItemsRaw: unknown,
  extraAllowedAssetIds: string[] = [],
): boolean {
  if (!Array.isArray(nextItemsRaw)) return false;
  const prev = extractMediaImageRefSets(prevItemsRaw);
  for (const allowed of extraAllowedAssetIds) {
    if (allowed) prev.assetIds.add(allowed);
  }

  for (const item of nextItemsRaw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const nextAssetId =
      typeof obj.image_asset_id === 'string' && obj.image_asset_id.trim()
        ? obj.image_asset_id.trim()
        : null;
    if (nextAssetId) {
      // Prioriza image_asset_id: se já estava presente antes, nunca é nova imagem (mesmo com nova URL assinada)
      if (!prev.assetIds.has(nextAssetId)) {
        return true;
      }
      continue;
    }
    const nextUrl =
      typeof obj.image_url === 'string' && obj.image_url.trim() ? obj.image_url.trim() : null;
    if (nextUrl) {
      const stable = normalizeStableImageUrl(nextUrl);
      if (stable && !prev.stableUrls.has(stable)) {
        return true;
      }
    }
  }
  return false;
}

function extractExternalShortcutPackages(shortcutsRaw: unknown): string[] {
  const list = canonicalizeFrontShortcutsList(shortcutsRaw);
  return Array.from(
    new Set(
      list
        .filter((s) => s.enabled && !s.package_name.toLowerCase().startsWith('internal://'))
        .map((s) => s.package_name.trim().toLowerCase()),
    ),
  ).sort();
}

export function detectWhiteLabelChanges(
  currentProfile: Record<string, unknown> | null,
  candidateBody: Record<string, unknown>,
): WhiteLabelChangeDetection {
  const changedImageFields: string[] = [];
  const changedAppFields: string[] = [];

  const prevLogo =
    typeof currentProfile?.logo_asset_id === 'string' ? currentProfile.logo_asset_id.trim() : '';
  const prevBanner =
    typeof currentProfile?.banner_image_asset_id === 'string'
      ? currentProfile.banner_image_asset_id.trim()
      : '';
  const prevBg =
    typeof currentProfile?.background_asset_id === 'string'
      ? currentProfile.background_asset_id.trim()
      : '';

  if (candidateBody.logo_asset_id !== undefined) {
    const nextLogo =
      typeof candidateBody.logo_asset_id === 'string' ? candidateBody.logo_asset_id.trim() : '';
    if (nextLogo && nextLogo !== prevLogo) {
      changedImageFields.push('logo_asset_id');
    }
  }

  if (candidateBody.banner_image_asset_id !== undefined) {
    const nextBanner =
      typeof candidateBody.banner_image_asset_id === 'string'
        ? candidateBody.banner_image_asset_id.trim()
        : '';
    if (nextBanner && nextBanner !== prevBanner) {
      changedImageFields.push('banner_image_asset_id');
    }
  }

  if (candidateBody.background_asset_id !== undefined) {
    const nextBg =
      typeof candidateBody.background_asset_id === 'string'
        ? candidateBody.background_asset_id.trim()
        : '';
    if (nextBg && nextBg !== prevBg) {
      changedImageFields.push('background_asset_id');
    }
  }

  const prevTheme = parseJsonSafe<Record<string, unknown>>(currentProfile?.theme_json, {});
  const candidateThemeObj =
    candidateBody.theme &&
    typeof candidateBody.theme === 'object' &&
    !Array.isArray(candidateBody.theme)
      ? (candidateBody.theme as Record<string, unknown>)
      : typeof candidateBody.theme_json === 'string'
        ? parseJsonSafe<Record<string, unknown>>(candidateBody.theme_json, {})
        : null;

  let nextSlidesCandidate: unknown = undefined;
  if (candidateBody.carousel_slides !== undefined) {
    nextSlidesCandidate = candidateBody.carousel_slides;
  } else if (candidateThemeObj && candidateThemeObj.carousel_slides !== undefined) {
    nextSlidesCandidate = candidateThemeObj.carousel_slides;
  }

  if (nextSlidesCandidate !== undefined) {
    if (hasNewMediaCollectionImage(prevTheme.carousel_slides, nextSlidesCandidate)) {
      changedImageFields.push('carousel_slides.image_url');
    }
  }

  let nextHeroBannersCandidate: unknown = undefined;
  if (candidateBody.hero_banners !== undefined) {
    nextHeroBannersCandidate = candidateBody.hero_banners;
  } else if (candidateThemeObj && candidateThemeObj.hero_banners !== undefined) {
    nextHeroBannersCandidate = candidateThemeObj.hero_banners;
  }

  if (nextHeroBannersCandidate !== undefined) {
    if (
      hasNewMediaCollectionImage(
        prevTheme.hero_banners,
        nextHeroBannersCandidate,
        prevBanner ? [prevBanner] : [],
      )
    ) {
      changedImageFields.push('hero_banners.image_url');
    }
  }

  // Mudanças de App (tv_app_package ou front_shortcuts apps externos)
  // [QA #191] Quando o perfil ainda usa o padrão de fábrica (tv_app_package = NULL / sem front_shortcuts),
  // o fallback padrão já ativo no launcher/painel (UniTV + YouTube padrão) NÃO deve ser tarifado como troca!
  const DEFAULT_TV_APP_PACKAGE = 'com.global.unitviptv';
  const prevTvPkg =
    typeof currentProfile?.tv_app_package === 'string'
      ? currentProfile.tv_app_package.trim().toLowerCase()
      : '';
  if (candidateBody.tv_app_package !== undefined) {
    const nextTvPkg =
      typeof candidateBody.tv_app_package === 'string'
        ? candidateBody.tv_app_package.trim().toLowerCase()
        : '';
    const isUnchangedDefaultTv = prevTvPkg === '' && nextTvPkg === DEFAULT_TV_APP_PACKAGE;
    if (nextTvPkg && nextTvPkg !== prevTvPkg && !isUnchangedDefaultTv) {
      changedAppFields.push('tv_app_package');
    }
  }

  let nextShortcutsCandidate: unknown = undefined;
  if (candidateBody.front_shortcuts !== undefined) {
    nextShortcutsCandidate = candidateBody.front_shortcuts;
  } else if (
    candidateBody.theme &&
    typeof candidateBody.theme === 'object' &&
    !Array.isArray(candidateBody.theme) &&
    (candidateBody.theme as Record<string, unknown>).front_shortcuts !== undefined
  ) {
    nextShortcutsCandidate = (candidateBody.theme as Record<string, unknown>).front_shortcuts;
  }

  if (nextShortcutsCandidate !== undefined) {
    const hasPrevShortcuts =
      Array.isArray(prevTheme.front_shortcuts) && prevTheme.front_shortcuts.length > 0;
    const prevPkgs = extractExternalShortcutPackages(
      hasPrevShortcuts
        ? prevTheme.front_shortcuts
        : currentProfile
          ? DEFAULT_FRONT_SHORTCUTS
          : [],
    );
    const nextPkgs = extractExternalShortcutPackages(nextShortcutsCandidate);
    if (nextPkgs.length > 0 && JSON.stringify(prevPkgs) !== JSON.stringify(nextPkgs)) {
      changedAppFields.push('front_shortcuts');
    }
  }

  return {
    image_changed: changedImageFields.length > 0,
    app_changed: changedAppFields.length > 0,
    changed_image_fields: changedImageFields,
    changed_app_fields: changedAppFields,
  };
}

export async function previewWhiteLabelPublishCost(
  db: DbExecutor,
  tenantId: string,
  currentProfile: Record<string, unknown> | null,
  candidateBody: Record<string, unknown>,
): Promise<WhiteLabelCostPreview> {
  const detection = detectWhiteLabelChanges(currentProfile, candidateBody);
  const quotas = await getPartnerQuotaSummary(db, tenantId);

  const freeImageWillBeUsed = detection.image_changed && quotas.free_quotas.image.remaining > 0;
  const freeAppWillBeUsed = detection.app_changed && quotas.free_quotas.app.remaining > 0;

  let creditsRequired = 0;
  if (detection.image_changed && !freeImageWillBeUsed) creditsRequired += 1;
  if (detection.app_changed && !freeAppWillBeUsed) creditsRequired += 1;

  const currentCredits = quotas.change_credits;
  const hasEnoughQuota = currentCredits >= creditsRequired;
  const missingCredits = Math.max(0, creditsRequired - currentCredits);
  const requiresTrialUpgrade = quotas.billing_mode === 'TRIAL' && !hasEnoughQuota;

  let confirmationMessage: string;
  if (!detection.image_changed && !detection.app_changed) {
    confirmationMessage =
      'Nenhuma mudança tarifada de imagem ou aplicativo detectada. Cores, textos e avisos podem ser publicados gratuitamente.';
  } else if (!hasEnoughQuota) {
    confirmationMessage = requiresTrialUpgrade
      ? `No Teste Grátis 2h você pode testar ilimitadamente na prévia 16:9. Para publicar nas TVs, ative o Plano Fixo R$ ${quotas.pricing.base_plan_price_brl} (inclui 1ª montagem grátis + ${quotas.pricing.ai_free_days} dias de IA).`
      : `Saldo insuficiente: esta publicação exige ${creditsRequired} crédito(s) de alteração e você possui ${currentCredits}. Adquira um pacote PIX (1 por R$ ${quotas.pricing.single_change_price_brl}, 3 por R$ ${quotas.pricing.pack_3_changes_price_brl} ou 6 por R$ ${quotas.pricing.pack_6_changes_price_brl}).`;
  } else if (creditsRequired === 0) {
    const usedLabels: string[] = [];
    if (freeImageWillBeUsed) usedLabels.push('1 imagem grátis inclusa');
    if (freeAppWillBeUsed) usedLabels.push('1 app grátis incluso');
    confirmationMessage = `Esta publicação utilizará ${usedLabels.join(' e ')} da sua 1ª Montagem Completa Grátis (sem custo extra).`;
  } else {
    const parts: string[] = [];
    if (freeImageWillBeUsed) parts.push('1 imagem grátis');
    if (freeAppWillBeUsed) parts.push('1 app grátis');
    parts.push(`${creditsRequired} crédito(s) de alteração`);
    const remainingAfter = currentCredits - creditsRequired;
    confirmationMessage = `Esta publicação consumirá ${parts.join(' + ')}. Saldo de créditos após publicar: ${remainingAfter}.`;
  }

  return {
    image_changed: detection.image_changed,
    app_changed: detection.app_changed,
    changed_image_fields: detection.changed_image_fields,
    changed_app_fields: detection.changed_app_fields,
    free_image_will_be_used: freeImageWillBeUsed,
    free_app_will_be_used: freeAppWillBeUsed,
    credits_required: creditsRequired,
    current_credits: currentCredits,
    has_enough_quota: hasEnoughQuota,
    missing_credits: missingCredits,
    requires_trial_upgrade: requiresTrialUpgrade,
    confirmation_message: confirmationMessage,
    packages: quotas.packages,
    quotas,
  };
}

export interface QuotaConsumptionResult {
  free_image_consumed: number;
  free_app_consumed: number;
  free_pix_consumed: number;
  credits_consumed: number;
  credits_after: number;
}

export async function consumeQuotaCategoriesInTx(
  tx: DbExecutor,
  params: {
    tenantId: string;
    actorUserId: string;
    imageChanged?: boolean;
    appChanged?: boolean;
    pixFirstActivation?: boolean;
    pixKeyChange?: boolean;
    notes: string;
    metadata?: Record<string, unknown>;
  },
): Promise<QuotaConsumptionResult> {
  const imageChanged = params.imageChanged === true;
  const appChanged = params.appChanged === true;
  const pixFirstActivation = params.pixFirstActivation === true;
  const pixKeyChange = params.pixKeyChange === true;

  if (!imageChanged && !appChanged && !pixFirstActivation && !pixKeyChange) {
    const row = await tx.queryOne<{ change_credits: number }>(
      'SELECT change_credits FROM tenants WHERE id = ?',
      [params.tenantId],
    );
    return {
      free_image_consumed: 0,
      free_app_consumed: 0,
      free_pix_consumed: 0,
      credits_consumed: 0,
      credits_after: Math.max(0, Math.floor(asNumber(row?.change_credits, 0))),
    };
  }

  const settings = await getPlatformMonetizationSettings(tx);
  const tenant = await tx.queryOne<{
    billing_mode: string;
    plan_expires_at: string | Date | null;
    change_credits: number;
    free_image_quota_total: number;
    free_image_quota_used: number;
    free_app_quota_total: number;
    free_app_quota_used: number;
    free_pix_quota_total: number;
    free_pix_quota_used: number;
  }>(
    `SELECT billing_mode, plan_expires_at, change_credits,
            free_image_quota_total, free_image_quota_used,
            free_app_quota_total, free_app_quota_used,
            free_pix_quota_total, free_pix_quota_used
     FROM tenants WHERE id = ?`,
    [params.tenantId],
  );
  if (!tenant) {
    throw new NotFoundError('Revendedor não encontrado.');
  }

  const rawMode = String(tenant.billing_mode ?? 'FIXED_PLAN').toUpperCase();
  const billingMode: BillingMode =
    rawMode === 'TRIAL' ? 'TRIAL' : rawMode === 'CREDITS' ? 'CREDITS' : 'FIXED_PLAN';
  const timing = computeTrialAndExpiryMetrics(billingMode, tenant.plan_expires_at);
  if (timing.trial_expired) {
    throw new ForbiddenError(
      'Seu teste grátis de 2 horas terminou. Ative o Plano Fixo (R$ 100 · até 100 clientes) para publicar alterações.',
      'TRIAL_EXPIRED',
    );
  }

  const freeImageRem = Math.max(
    0,
    Math.floor(asNumber(tenant.free_image_quota_total, 0)) -
      Math.floor(asNumber(tenant.free_image_quota_used, 0)),
  );
  const freeAppRem = Math.max(
    0,
    Math.floor(asNumber(tenant.free_app_quota_total, 0)) -
      Math.floor(asNumber(tenant.free_app_quota_used, 0)),
  );
  const freePixRem = settings.charge_first_pix_activation
    ? 0
    : Math.max(
        0,
        Math.floor(asNumber(tenant.free_pix_quota_total, 0)) -
          Math.floor(asNumber(tenant.free_pix_quota_used, 0)),
      );

  let freeImageConsumed = 0;
  let freeAppConsumed = 0;
  let freePixConsumed = 0;
  let creditsNeeded = 0;
  const resourcesConsumed: string[] = [];

  if (imageChanged) {
    if (freeImageRem > 0) {
      freeImageConsumed = 1;
      resourcesConsumed.push('FREE_IMAGE');
    } else {
      creditsNeeded += 1;
      resourcesConsumed.push('PAID_IMAGE_CHANGE');
    }
  }

  if (appChanged) {
    if (freeAppRem > 0) {
      freeAppConsumed = 1;
      resourcesConsumed.push('FREE_APP');
    } else {
      creditsNeeded += 1;
      resourcesConsumed.push('PAID_APP_CHANGE');
    }
  }

  if (pixFirstActivation) {
    if (!settings.charge_first_pix_activation && freePixRem > 0) {
      freePixConsumed = 1;
      resourcesConsumed.push('FREE_PIX_ACTIVATION');
    } else {
      creditsNeeded += 1;
      resourcesConsumed.push('PAID_PIX_ACTIVATION');
    }
  } else if (pixKeyChange) {
    // Troca de chave PIX após 1ª configuração exige sempre 1 crédito de alteração
    creditsNeeded += 1;
    resourcesConsumed.push('PAID_PIX_KEY_CHANGE');
  }

  const currentCredits = Math.max(0, Math.floor(asNumber(tenant.change_credits, 0)));
  if (creditsNeeded > currentCredits) {
    const packages = buildUpgradePackagesList(settings);
    const missingCredits = creditsNeeded - currentCredits;
    if (billingMode === 'TRIAL') {
      throw new PaymentRequiredError(
        `No Teste Grátis 2h você pode testar à vontade na prévia 16:9. Para publicar imagem, app ou PIX nas TVs, ative o Plano Fixo R$ ${settings.base_plan_price_brl} (inclui 1ª Montagem Completa Grátis + ${settings.ai_free_days} dias grátis de IA).`,
        'TRIAL_UPGRADE_REQUIRED',
        {
          billing_mode: billingMode,
          credits_required: creditsNeeded,
          current_credits: currentCredits,
          missing_credits: missingCredits,
          recommended_item_code: 'ACTIVATE_PLAN_100',
          packages,
        },
      );
    }

    throw new PaymentRequiredError(
      `Créditos de alteração insuficientes (necessário: ${creditsNeeded}, disponível: ${currentCredits}). Adquira 1 alteração por R$ ${settings.single_change_price_brl}, 3 por R$ ${settings.pack_3_changes_price_brl} ou 6 por R$ ${settings.pack_6_changes_price_brl} via PIX.`,
      'INSUFFICIENT_CHANGE_CREDITS',
      {
        billing_mode: billingMode,
        credits_required: creditsNeeded,
        current_credits: currentCredits,
        missing_credits: missingCredits,
        recommended_item_code: creditsNeeded >= 3 ? 'CHANGE_CREDITS_3' : 'CHANGE_CREDITS_1',
        packages,
      },
    );
  }

  const now = nowIso();
  const upd = await tx.execute(
    `UPDATE tenants
     SET free_image_quota_used = free_image_quota_used + ?,
         free_app_quota_used = free_app_quota_used + ?,
         free_pix_quota_used = free_pix_quota_used + ?,
         change_credits = change_credits - ?,
         updated_at = ?
     WHERE id = ? AND change_credits >= ?`,
    [
      freeImageConsumed,
      freeAppConsumed,
      freePixConsumed,
      creditsNeeded,
      now,
      params.tenantId,
      creditsNeeded,
    ],
  );
  if (upd.changes !== 1) {
    throw new PaymentRequiredError(
      'Saldo de créditos alterado simultaneamente. Recarregue seus créditos e tente novamente.',
      'INSUFFICIENT_CHANGE_CREDITS',
      {
        credits_required: creditsNeeded,
        current_credits: currentCredits,
        packages: buildUpgradePackagesList(settings),
      },
    );
  }

  const creditsAfter = currentCredits - creditsNeeded;
  await appendQuotaLedger(tx, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    eventType: creditsNeeded > 0 ? 'CONSUME_CHANGE_CREDITS' : 'CONSUME_FREE_QUOTA',
    resourceType: resourcesConsumed.join('+'),
    deltaCredits: -creditsNeeded,
    creditsAfter,
    notes: params.notes,
    metadata: {
      ...(params.metadata ?? {}),
      free_image_consumed: freeImageConsumed,
      free_app_consumed: freeAppConsumed,
      free_pix_consumed: freePixConsumed,
      credits_consumed: creditsNeeded,
    },
  });

  return {
    free_image_consumed: freeImageConsumed,
    free_app_consumed: freeAppConsumed,
    free_pix_consumed: freePixConsumed,
    credits_consumed: creditsNeeded,
    credits_after: creditsAfter,
  };
}

// =============================================================================
// BLINDAGEM #4 — VALIDAÇÃO DE ACESSO E LIMITES DA IA GPT-6 LUNA
// =============================================================================
export async function assertAiAccessAllowed(
  db: DbExecutor,
  tenantId: string,
  options: { requestedRegistrations?: number; isParseCall?: boolean } = {},
): Promise<{ quotas: PartnerQuotaSummary; settings: PlatformMonetizationSettings }> {
  const settings = await getPlatformMonetizationSettings(db);
  const quotas = await getPartnerQuotaSummary(db, tenantId, { settings });
  const requested = Math.max(0, Math.floor(options.requestedRegistrations ?? 0));

  if (quotas.trial_expired) {
    throw new ForbiddenError(
      'Seu teste grátis de 2 horas terminou. Ative o Plano Fixo R$ 100 (+7 dias grátis de IA) para continuar.',
      'TRIAL_EXPIRED',
      { recommended_item_code: 'ACTIVATE_PLAN_100', packages: quotas.packages },
    );
  }

  if (quotas.billing_mode === 'TRIAL') {
    const limit = settings.trial_ai_demo_limit;
    if (quotas.ai.demo_used >= limit || (requested > 0 && quotas.ai.demo_used + requested > limit)) {
      throw new PaymentRequiredError(
        `Limite de ${limit} cadastros degustação na IA atingido no Teste Grátis 2h. Ative o Plano Fixo R$ ${settings.base_plan_price_brl} para liberar ${settings.ai_free_days} dias grátis de IA GPT-6 Luna!`,
        'AI_DEMO_LIMIT_REACHED',
        {
          demo_used: quotas.ai.demo_used,
          demo_limit: limit,
          demo_remaining: Math.max(0, limit - quotas.ai.demo_used),
          requested_registrations: requested,
          recommended_item_code: 'ACTIVATE_PLAN_100',
          packages: quotas.packages,
        },
      );
    }

    if (options.isParseCall) {
      const parseCountRow = await db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM ai_usage_logs
         WHERE tenant_id = ? AND success = ? AND input_mode IN ('PHOTO', 'VOICE_TEXT')`,
        [tenantId, true],
      );
      const parseCalls = Math.floor(asNumber(parseCountRow?.cnt, 0));
      if (parseCalls >= limit) {
        throw new PaymentRequiredError(
          `Você já utilizou as ${limit} análises degustação da IA no Teste Grátis 2h. Ative o Plano Fixo R$ ${settings.base_plan_price_brl} para liberar ${settings.ai_free_days} dias grátis de IA GPT-6 Luna!`,
          'AI_DEMO_LIMIT_REACHED',
          {
            demo_used: parseCalls,
            demo_limit: limit,
            demo_remaining: 0,
            recommended_item_code: 'ACTIVATE_PLAN_100',
            packages: quotas.packages,
          },
        );
      }
    }

    return { quotas, settings };
  }

  // Plano Fixo / Créditos: 7 dias grátis -> trava automática no 8º dia -> desbloqueio +30d R$ 50
  if (quotas.ai.status === 'EXPIRED_LOCKED') {
    throw new PaymentRequiredError(
      `Seu período gratuito de ${settings.ai_free_days} dias de IA GPT-6 Luna encerrou. Libere mais 30 dias via PIX por R$ ${settings.ai_monthly_price_brl}.`,
      'AI_SUBSCRIPTION_REQUIRED',
      {
        ai_status: quotas.ai.status,
        ai_free_until: quotas.ai.free_until,
        ai_paid_until: quotas.ai.paid_until,
        ai_monthly_price_brl: settings.ai_monthly_price_brl,
        recommended_item_code: 'AI_30_DAYS',
        packages: quotas.packages,
      },
    );
  }

  if (
    quotas.ai.status === 'CAP_REACHED' ||
    (requested > 0 && quotas.ai.cycle_used + requested > quotas.ai.cycle_cap)
  ) {
    throw new PaymentRequiredError(
      `Limite de ${quotas.ai.cycle_cap} cadastros IA do ciclo atual atingido (usados: ${quotas.ai.cycle_used}). Renove a assinatura de 30 dias da IA ou aguarde o próximo ciclo.`,
      'AI_CYCLE_CAP_REACHED',
      {
        cycle_used: quotas.ai.cycle_used,
        cycle_cap: quotas.ai.cycle_cap,
        cycle_remaining: quotas.ai.cycle_remaining,
        requested_registrations: requested,
        recommended_item_code: 'AI_30_DAYS',
        packages: quotas.packages,
      },
    );
  }

  return { quotas, settings };
}

export async function recordAiCustomerRegistrationsInTx(
  tx: DbExecutor,
  params: {
    tenantId: string;
    actorUserId: string;
    count: number;
    source: string;
  },
): Promise<void> {
  if (params.count <= 0) return;
  const tenant = await tx.queryOne<{ billing_mode: string; change_credits: number }>(
    'SELECT billing_mode, change_credits FROM tenants WHERE id = ?',
    [params.tenantId],
  );
  if (!tenant) return;

  const isTrial = String(tenant.billing_mode ?? '').toUpperCase() === 'TRIAL';
  const now = nowIso();
  await tx.execute(
    `UPDATE tenants
     SET ai_total_registrations = ai_total_registrations + ?,
         ai_cycle_registrations_used = ai_cycle_registrations_used + ?,
         ai_demo_used = ai_demo_used + ?,
         updated_at = ?
     WHERE id = ?`,
    [params.count, params.count, isTrial ? params.count : 0, now, params.tenantId],
  );

  await appendQuotaLedger(tx, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    eventType: 'AI_BULK_IMPORT',
    resourceType: 'AI',
    deltaCredits: 0,
    creditsAfter: Math.max(0, Math.floor(asNumber(tenant.change_credits, 0))),
    notes: `Importação de ${params.count} cliente(s) via IA (${params.source})`,
    metadata: { count: params.count, source: params.source, is_trial: isTrial },
  });
}

// =============================================================================
// BLINDAGEM #3 — PEDIDOS PIX MASTER (CENTAVOS ÚNICOS + BAIXA AUTOMÁTICA/MANUAL)
// =============================================================================
function resolveUpgradeItemSpec(
  itemCode: UpgradeItemCode,
  settings: PlatformMonetizationSettings,
): { label: string; baseAmountBrl: number } {
  switch (itemCode) {
    case 'ACTIVATE_PLAN_100':
      return {
        label: `Plano Fixo ${settings.base_plan_max_clients} Clientes (+${settings.ai_free_days}d IA + 1ª Montagem Grátis)`,
        baseAmountBrl: settings.base_plan_price_brl,
      };
    case 'CHANGE_CREDITS_1':
      return {
        label: '1 Alteração Avulsa (Imagem / App / PIX)',
        baseAmountBrl: settings.single_change_price_brl,
      };
    case 'CHANGE_CREDITS_3':
      return {
        label: 'Pacote 3 Alterações (Imagem / App / PIX)',
        baseAmountBrl: settings.pack_3_changes_price_brl,
      };
    case 'CHANGE_CREDITS_6':
      return {
        label: 'Pacote 6 Alterações (Imagem / App / PIX)',
        baseAmountBrl: settings.pack_6_changes_price_brl,
      };
    case 'AI_30_DAYS':
      return {
        label: 'Cadastro por IA GPT-6 Luna (+30 dias)',
        baseAmountBrl: settings.ai_monthly_price_brl,
      };
    case 'EXTRA_100_CLIENTS':
      return {
        label: 'Expansão de Carteira (+100 Clientes)',
        baseAmountBrl: settings.extra_100_clients_price_brl,
      };
  }
}

export async function createResellerUpgradeOrder(
  app: AppContext,
  params: {
    tenantId: string;
    actorUserId: string;
    itemCode: UpgradeItemCode;
  },
): Promise<{ order: Record<string, unknown>; quotas: PartnerQuotaSummary }> {
  const settings = await getPlatformMonetizationSettings(app.db);
  if (!isRealPixKey(settings.master_pix_key)) {
    throw new BadRequestError(
      'O administrador ainda não configurou a chave PIX Master. Solicite a liberação ao suporte.',
      'MASTER_PIX_NOT_CONFIGURED',
    );
  }

  const spec = resolveUpgradeItemSpec(params.itemCode, settings);
  if (spec.baseAmountBrl <= 0) {
    throw new BadRequestError('O valor configurado para este pacote deve ser maior que zero.');
  }

  const now = nowIso();
  const expiresAt = new Date(Date.now() + 2 * 3600_000).toISOString();
  const baseFloor = Math.floor(spec.baseAmountBrl);

  // Busca centavos ocupados globalmente entre pedidos PENDING ativos (sob super_admin RLS)
  const uniqueCents = await runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
    await expireStaleUpgradeOrders(app.db);
    const pendingRows = await app.db.query<{ unique_cents: number; amount_brl: number }>(
      `SELECT unique_cents, amount_brl FROM reseller_upgrade_orders WHERE status = 'PENDING'`,
    );
    const usedAmountsCents = new Set<number>();
    const usedCents = new Set<number>();
    for (const r of pendingRows) {
      usedAmountsCents.add(Math.round(asNumber(r.amount_brl, 0) * 100));
      usedCents.add(Math.floor(asNumber(r.unique_cents, 0)));
    }

    for (let c = 1; c <= 99; c++) {
      const candidateAmountCents = baseFloor * 100 + c;
      if (!usedAmountsCents.has(candidateAmountCents)) {
        return c;
      }
    }
    for (let c = 1; c <= 99; c++) {
      if (!usedCents.has(c)) return c;
    }
    return (Math.floor(Date.now() / 1000) % 99) + 1;
  });

  const amountBrl = Math.round((baseFloor + uniqueCents / 100) * 100) / 100;
  const orderId = randomId();
  const txid = `NLU${orderId.replace(/-/g, '').slice(0, 19).toUpperCase()}`;

  const brcodePayload = generatePixBrCode({
    pixKey: settings.master_pix_key,
    merchantName: settings.master_pix_merchant_name,
    merchantCity: settings.master_pix_merchant_city,
    amountBrl,
    txid,
    description: params.itemCode.replace(/_/g, ' ').slice(0, 32),
  });

  await app.db.execute(
    `INSERT INTO reseller_upgrade_orders (
      id, tenant_id, created_by_user_id, item_code, item_label,
      base_amount_brl, unique_cents, amount_brl, txid, pix_key, brcode_payload,
      status, payment_source, payer_name, confirmed_by_user_id,
      expires_at, paid_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, NULL, ?, NULL, ?, ?)`,
    [
      orderId,
      params.tenantId,
      params.actorUserId,
      params.itemCode,
      spec.label,
      spec.baseAmountBrl,
      uniqueCents,
      amountBrl,
      txid,
      settings.master_pix_key,
      brcodePayload,
      expiresAt,
      now,
      now,
    ],
  );

  const saved = await app.db.queryOne<Record<string, unknown>>(
    'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
    [orderId],
  );
  const quotas = await getPartnerQuotaSummary(app.db, params.tenantId, { settings });

  return {
    order: saved ? formatUpgradeOrderRow(saved) : { id: orderId, status: 'PENDING', amount_brl: amountBrl },
    quotas,
  };
}

export async function fulfillUpgradeOrder(
  db: DbAdapter,
  params: {
    orderId: string;
    paymentSource: 'WEBHOOK' | 'MANUAL_MASTER';
    payerName?: string | null;
    confirmedByUserId?: string | null;
    actorRole?: string;
    ipAddress?: string;
    justification?: string;
  },
): Promise<{
  already_paid: boolean;
  order: Record<string, unknown>;
  quotas: PartnerQuotaSummary;
}> {
  return runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
    const out = await db.transaction(async (tx) => {
      const orderRow = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
        [params.orderId],
      );
      if (!orderRow) {
        throw new NotFoundError('Pedido de upgrade PIX não encontrado.');
      }

      const tenantId = String(orderRow.tenant_id);
      const status = String(orderRow.status);
      if (status === 'PAID') {
        const quotas = await getPartnerQuotaSummary(tx, tenantId);
        return { already_paid: true, order: formatUpgradeOrderRow(orderRow), quotas };
      }
      if (status === 'CANCELLED') {
        throw new ConflictError('Este pedido PIX já foi cancelado e não pode ser confirmado.', 'ORDER_CANCELLED');
      }

      const now = nowIso();
      const updatedRes = await tx.execute(
        `UPDATE reseller_upgrade_orders
         SET status = 'PAID',
             payment_source = ?,
             payer_name = COALESCE(?, payer_name),
             confirmed_by_user_id = ?,
             paid_at = ?,
             updated_at = ?
         WHERE id = ? AND status IN ('PENDING', 'EXPIRED')`,
        [
          params.paymentSource,
          params.payerName ?? null,
          params.confirmedByUserId ?? null,
          now,
          now,
          params.orderId,
        ],
      );

      if (updatedRes.changes !== 1) {
        const latest = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
          [params.orderId],
        );
        const quotas = await getPartnerQuotaSummary(tx, tenantId);
        return {
          already_paid: true,
          order: latest ? formatUpgradeOrderRow(latest) : formatUpgradeOrderRow(orderRow),
          quotas,
        };
      }

      const settings = await getPlatformMonetizationSettings(tx);
      const itemCode = String(orderRow.item_code) as UpgradeItemCode;
      const tenant = await tx.queryOne<{
        change_credits: number;
        max_clients: number;
        ai_paid_until: string | Date | null;
        ai_free_until: string | Date | null;
      }>(
        'SELECT change_credits, max_clients, ai_paid_until, ai_free_until FROM tenants WHERE id = ?',
        [tenantId],
      );
      if (!tenant) {
        throw new NotFoundError('Revendedor associado ao pedido não encontrado.');
      }

      const currentCredits = Math.max(0, Math.floor(asNumber(tenant.change_credits, 0)));

      if (itemCode === 'ACTIVATE_PLAN_100') {
        await activateFixedPlanBenefitInTx(tx, {
          tenantId,
          actorUserId: params.confirmedByUserId ?? (orderRow.created_by_user_id as string | null),
          settings,
          referenceOrderId: params.orderId,
          notes: `Plano Fixo ativado via PIX Master (${params.paymentSource}) — pedido ${String(orderRow.txid)}`,
        });
      } else if (
        itemCode === 'CHANGE_CREDITS_1' ||
        itemCode === 'CHANGE_CREDITS_3' ||
        itemCode === 'CHANGE_CREDITS_6'
      ) {
        const creditsToAdd =
          itemCode === 'CHANGE_CREDITS_6' ? 6 : itemCode === 'CHANGE_CREDITS_3' ? 3 : 1;
        await tx.execute(
          `UPDATE tenants SET change_credits = change_credits + ?, updated_at = ? WHERE id = ?`,
          [creditsToAdd, now, tenantId],
        );
        await appendQuotaLedger(tx, {
          tenantId,
          actorUserId: params.confirmedByUserId ?? (orderRow.created_by_user_id as string | null),
          eventType: 'PURCHASE_CHANGE_CREDITS',
          resourceType: 'CHANGE_CREDITS',
          deltaCredits: creditsToAdd,
          creditsAfter: currentCredits + creditsToAdd,
          referenceOrderId: params.orderId,
          notes: `Compra PIX confirmada (${params.paymentSource}): +${creditsToAdd} crédito(s) de alteração`,
          metadata: { item_code: itemCode, txid: orderRow.txid },
        });
      } else if (itemCode === 'AI_30_DAYS') {
        const nowMs = Date.now();
        const existingPaidMs = tenant.ai_paid_until ? toEpochMsSafe(tenant.ai_paid_until, 0) : 0;
        const baseMs = Math.max(nowMs, existingPaidMs);
        const nextAiPaidUntil = new Date(baseMs + 30 * 24 * 3600_000).toISOString();
        await tx.execute(
          `UPDATE tenants
           SET ai_paid_until = ?,
               ai_cycle_started_at = ?,
               ai_cycle_registrations_used = 0,
               updated_at = ?
           WHERE id = ?`,
          [nextAiPaidUntil, now, now, tenantId],
        );
        await appendQuotaLedger(tx, {
          tenantId,
          actorUserId: params.confirmedByUserId ?? (orderRow.created_by_user_id as string | null),
          eventType: 'ACTIVATE_AI_30_DAYS',
          resourceType: 'AI',
          deltaCredits: 0,
          creditsAfter: currentCredits,
          referenceOrderId: params.orderId,
          notes: `Assinatura IA GPT-6 Luna +30 dias liberada via PIX Master (${params.paymentSource})`,
          metadata: { ai_paid_until: nextAiPaidUntil, txid: orderRow.txid },
        });
      } else if (itemCode === 'EXTRA_100_CLIENTS') {
        const nextMaxClients = Math.max(1, Math.floor(asNumber(tenant.max_clients, 100))) + 100;
        await tx.execute(
          `UPDATE tenants
           SET max_clients = ?,
               plan_name = ?,
               updated_at = ?
           WHERE id = ?`,
          [nextMaxClients, `Plano Fixo ${nextMaxClients} Clientes`, now, tenantId],
        );
        await appendQuotaLedger(tx, {
          tenantId,
          actorUserId: params.confirmedByUserId ?? (orderRow.created_by_user_id as string | null),
          eventType: 'ADD_100_CLIENTS',
          resourceType: 'CLIENTS',
          deltaCredits: 0,
          creditsAfter: currentCredits,
          referenceOrderId: params.orderId,
          notes: `Expansão +100 clientes liberada via PIX Master (${params.paymentSource}). Novo teto: ${nextMaxClients}`,
          metadata: { max_clients: nextMaxClients, txid: orderRow.txid },
        });
      }

      await recordAuditLog(tx, {
        actorUserId: params.confirmedByUserId ?? null,
        actorRole: params.actorRole ?? (params.paymentSource === 'WEBHOOK' ? 'system' : 'super_admin'),
        targetTenantId: tenantId,
        action:
          params.paymentSource === 'WEBHOOK'
            ? 'PIX_MASTER_WEBHOOK_ORDER_PAID'
            : 'MASTER_CONFIRM_UPGRADE_ORDER',
        entityType: 'reseller_upgrade_order',
        entityId: params.orderId,
        justification:
          params.justification ??
          `Confirmação de pedido PIX Master ${String(orderRow.txid)} (${itemCode})`,
        ipAddress: params.ipAddress ?? null,
        after: {
          order_id: params.orderId,
          item_code: itemCode,
          amount_brl: asNumber(orderRow.amount_brl, 0),
          payment_source: params.paymentSource,
          payer_name: params.payerName ?? null,
        },
      });

      const updatedOrder = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
        [params.orderId],
      );
      const quotas = await getPartnerQuotaSummary(tx, tenantId, { settings });
      return {
        already_paid: false,
        order: updatedOrder ? formatUpgradeOrderRow(updatedOrder) : formatUpgradeOrderRow(orderRow),
        quotas,
      };
    });

    return out;
  });
}

export async function cancelUpgradeOrder(
  db: DbAdapter,
  params: {
    orderId: string;
    actorUserId: string;
    actorRole: string;
    ipAddress: string;
    justification?: string;
  },
): Promise<Record<string, unknown>> {
  const orderRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
    [params.orderId],
  );
  if (!orderRow) {
    throw new NotFoundError('Pedido de upgrade PIX não encontrado.');
  }
  if (orderRow.status === 'PAID') {
    throw new ConflictError('Não é possível cancelar um pedido PIX que já foi pago e liberado.');
  }

  const now = nowIso();
  await db.execute(
    `UPDATE reseller_upgrade_orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?`,
    [now, params.orderId],
  );

  await recordAuditLog(db, {
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    targetTenantId: String(orderRow.tenant_id),
    action: 'MASTER_CANCEL_UPGRADE_ORDER',
    entityType: 'reseller_upgrade_order',
    entityId: params.orderId,
    justification: params.justification ?? 'Cancelamento de pedido PIX pelo Painel Master',
    ipAddress: params.ipAddress,
    after: { status: 'CANCELLED' },
  });

  const updated = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM reseller_upgrade_orders WHERE id = ?',
    [params.orderId],
  );
  return updated ? formatUpgradeOrderRow(updated) : formatUpgradeOrderRow({ ...orderRow, status: 'CANCELLED' });
}

export async function applyMasterQuotaAction(
  app: AppContext,
  params: {
    tenantId: string;
    action: MasterQuotaAction;
    actorUserId: string;
    actorRole: string;
    ipAddress: string;
    creditsAmount?: number | null;
    aiDays?: number | null;
    extraClients?: number | null;
    justification?: string | null;
  },
): Promise<{
  action: MasterQuotaAction;
  tenant_id: string;
  quota_summary: PartnerQuotaSummary;
  quotas: PartnerQuotaSummary;
}> {
  const settings = await getPlatformMonetizationSettings(app.db);
  const now = nowIso();

  await app.db.transaction(async (tx) => {
    const tenant = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM tenants WHERE id = ?',
      [params.tenantId],
    );
    if (!tenant) {
      throw new NotFoundError('Revendedor não encontrado.');
    }

    const currentCredits = Math.max(0, Math.floor(asNumber(tenant.change_credits, 0)));

    if (params.action === 'ACTIVATE_PLAN_100') {
      await activateFixedPlanBenefitInTx(tx, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        settings,
        notes: params.justification ?? 'Ativação 1-clique do Plano Fixo R$ 100 pelo Painel Master',
      });
    } else if (params.action === 'GRANT_CREDITS') {
      const amount = Math.floor(params.creditsAmount ?? 1);
      if (!Number.isInteger(amount) || amount < 1 || amount > 1000) {
        throw new BadRequestError('credits_amount deve ser um inteiro entre 1 e 1000.');
      }
      await tx.execute(
        `UPDATE tenants SET change_credits = change_credits + ?, updated_at = ? WHERE id = ?`,
        [amount, now, params.tenantId],
      );
      await appendQuotaLedger(tx, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        eventType: 'MASTER_GRANT_CREDITS',
        resourceType: 'CHANGE_CREDITS',
        deltaCredits: amount,
        creditsAfter: currentCredits + amount,
        notes:
          params.justification ?? `Cortesia/Liberação Master de +${amount} crédito(s) de alteração`,
        metadata: { credits_amount: amount },
      });
    } else if (params.action === 'GRANT_AI_30_DAYS') {
      const days = Math.floor(params.aiDays ?? 30);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new BadRequestError('ai_days deve ser um inteiro entre 1 e 365.');
      }
      const existingPaidMs = tenant.ai_paid_until ? toEpochMsSafe(tenant.ai_paid_until, 0) : 0;
      const baseMs = Math.max(Date.now(), existingPaidMs);
      const nextAiPaidUntil = new Date(baseMs + days * 24 * 3600_000).toISOString();
      await tx.execute(
        `UPDATE tenants
         SET ai_paid_until = ?,
             ai_cycle_started_at = ?,
             ai_cycle_registrations_used = 0,
             updated_at = ?
         WHERE id = ?`,
        [nextAiPaidUntil, now, now, params.tenantId],
      );
      await appendQuotaLedger(tx, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        eventType: 'MASTER_GRANT_AI_DAYS',
        resourceType: 'AI',
        deltaCredits: 0,
        creditsAfter: currentCredits,
        notes:
          params.justification ?? `Liberação Master de +${days} dias de IA GPT-6 Luna`,
        metadata: { ai_days: days, ai_paid_until: nextAiPaidUntil },
      });
    } else if (params.action === 'ADD_100_CLIENTS') {
      const extra = Math.floor(params.extraClients ?? 100);
      if (!Number.isInteger(extra) || extra < 1 || extra > 10000) {
        throw new BadRequestError('extra_clients deve ser um inteiro entre 1 e 10000.');
      }
      const nextMax = Math.max(1, Math.floor(asNumber(tenant.max_clients, 100))) + extra;
      await tx.execute(
        `UPDATE tenants
         SET max_clients = ?,
             plan_name = ?,
             updated_at = ?
         WHERE id = ?`,
        [nextMax, `Plano Fixo ${nextMax} Clientes`, now, params.tenantId],
      );
      await appendQuotaLedger(tx, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        eventType: 'MASTER_ADD_CLIENTS',
        resourceType: 'CLIENTS',
        deltaCredits: 0,
        creditsAfter: currentCredits,
        notes:
          params.justification ?? `Expansão Master de +${extra} clientes (novo limite: ${nextMax})`,
        metadata: { extra_clients: extra, max_clients: nextMax },
      });
    } else if (params.action === 'RESET_FREE_QUOTAS') {
      await tx.execute(
        `UPDATE tenants
         SET free_image_quota_total = 1,
             free_image_quota_used = 0,
             free_app_quota_total = 1,
             free_app_quota_used = 0,
             free_pix_quota_total = 1,
             free_pix_quota_used = 0,
             updated_at = ?
         WHERE id = ?`,
        [now, params.tenantId],
      );
      await appendQuotaLedger(tx, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        eventType: 'MASTER_RESET_FREE_QUOTAS',
        resourceType: 'FREE_QUOTAS',
        deltaCredits: 0,
        creditsAfter: currentCredits,
        notes:
          params.justification ??
          'Reinício administrativo das cotas gratuitas da 1ª Montagem Completa (1 imagem, 1 app, 1 PIX)',
      });
    }

    await recordAuditLog(tx, {
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      targetTenantId: params.tenantId,
      action: `MASTER_QUOTA_${params.action}`,
      entityType: 'tenant',
      entityId: params.tenantId,
      justification:
        params.justification ?? `Ação administrativa de monetização: ${params.action}`,
      ipAddress: params.ipAddress,
      after: {
        action: params.action,
        credits_amount: params.creditsAmount ?? null,
        ai_days: params.aiDays ?? null,
        extra_clients: params.extraClients ?? null,
      },
    });
  });

  const quotaSummary = await getPartnerQuotaSummary(app.db, params.tenantId, { settings });
  return {
    action: params.action,
    tenant_id: params.tenantId,
    quota_summary: quotaSummary,
    quotas: quotaSummary,
  };
}

export async function processIncomingMasterPixNotification(
  app: AppContext,
  params: {
    parsed?: ParsedBankPixNotification | null;
    txid?: string | null;
    amountBrl?: number | null;
    payerName?: string | null;
    ipAddress: string;
  },
): Promise<Record<string, unknown>> {
  return runWithRlsContext({ role: 'super_admin', tenantId: null }, async () => {
    await expireStaleUpgradeOrders(app.db);

    if (params.parsed) {
      if (!params.parsed.isIncomingPix || !params.parsed.amountBrl || params.parsed.amountBrl <= 0) {
        return {
          webhook_accepted: true,
          ignored: true,
          matched: false,
          reason: params.parsed.ignoredReason ?? 'NOT_INCOMING_PIX',
          parsed: params.parsed,
        };
      }
    }

    let matchedOrder: Record<string, unknown> | null = null;
    let matchStrategy: 'TXID' | 'UNIQUE_CENTS_AMOUNT' | 'NOT_FOUND' = 'NOT_FOUND';

    if (params.txid) {
      matchedOrder = await app.db.queryOne<Record<string, unknown>>(
        `SELECT * FROM reseller_upgrade_orders WHERE txid = ? LIMIT 1`,
        [params.txid],
      );
      if (matchedOrder) {
        matchStrategy = 'TXID';
      }
    }

    const effectiveAmount =
      params.parsed?.amountBrl ?? (params.amountBrl && params.amountBrl > 0 ? params.amountBrl : null);

    if (!matchedOrder && effectiveAmount !== null) {
      const pendingOrders = await app.db.query<Record<string, unknown>>(
        `SELECT * FROM reseller_upgrade_orders WHERE status = 'PENDING' ORDER BY created_at DESC LIMIT 200`,
      );
      const exactMatches = pendingOrders.filter(
        (o) => Math.abs(asNumber(o.amount_brl, 0) - effectiveAmount) < 0.005,
      );
      if (exactMatches.length === 1) {
        matchedOrder = exactMatches[0]!;
        matchStrategy = 'UNIQUE_CENTS_AMOUNT';
      }
    }

    if (!matchedOrder) {
      return {
        webhook_accepted: true,
        matched: false,
        match_strategy: 'NOT_FOUND',
        reason: 'NO_PENDING_ORDER_FOR_PAYMENT',
        parsed: params.parsed ?? null,
      };
    }

    const payerLabel = params.parsed
      ? `${params.parsed.payerName || 'Pagador PIX'} (${params.parsed.bankName})`
      : params.payerName ?? 'Webhook PIX Master';

    const fulfilled = await fulfillUpgradeOrder(app.db, {
      orderId: String(matchedOrder.id),
      paymentSource: 'WEBHOOK',
      payerName: payerLabel,
      actorRole: 'system',
      ipAddress: params.ipAddress,
      justification: `Baixa automática via Webhook PIX Master (${matchStrategy})`,
    });

    return {
      webhook_accepted: true,
      matched: true,
      match_strategy: matchStrategy,
      already_paid: fulfilled.already_paid,
      order: fulfilled.order,
      quotas: fulfilled.quotas,
      parsed: params.parsed ?? null,
    };
  });
}
