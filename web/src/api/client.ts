import type {
  AiParseCustomersPayload,
  AiParseCustomersResponse,
  AiProvider,
  AiTranscribeResponse,
  AlertItem,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  ApplicationItem,
  ApplicationVersion,
  AuditLogItem,
  AuthUser,
  BandwidthMetricsResponse,
  BillingMode,
  BrandingAssetItem,
  BrandingAssetResponse,
  BulkCustomersPayload,
  BulkCustomersResponse,
  CarouselSlide,
  CleanHealthStatus,
  CleanReportRecord,
  CreateResellerPayload,
  CreditTransaction,
  CrmSyncConfig,
  CrmSyncNowResponse,
  CrmSyncTestResponse,
  CustomerItem,
  DeviceAttentionLevel,
  DeviceCleanHistoryResponse,
  DeviceConnectivityEventRecord,
  DeviceDiagnosticsAnalysis,
  DeviceDiagnosticsResponse,
  DeviceDiagnosticSnapshotRecord,
  DeviceHeartbeatRecord,
  DeviceItem,
  DeviceLastHeartbeatSummary,
  DeviceScope,
  DeviceStorageTopApp,
  DeviceType,
  DeviceVisualOverridePayload,
  DeviceVisualOverrideResponse,
  DeviceVisualOverrideState,
  DiagnosticActionType,
  DiagnosticIssueItem,
  DiagnosticIssueSeverity,
  DiagnosticSnapshotPayload,
  DiagnosticsDeviceInfo,
  EndpointProbeTestResponse,
  EnrollmentTokenResponse,
  FrontShortcutItem,
  HelpRequestAutoRepairStep,
  HelpRequestItem,
  HelpRequestStatus,
  HeroBannerItem,
  InstallDeviceApkRemotePayload,
  InstallKitResponse,
  InstallationJobItem,
  IspBlockProbeResult,
  LauncherLayoutConfig,
  LauncherProfile,
  LauncherThemeConfig,
  LicenseEntitlement,
  LicenseItem,
  LoginResponseData,
  MarkCustomerPaidResponse,
  MasterAiMetrics,
  MasterAiTestConnectionResponse,
  MasterCrmSyncConfig,
  MasterOverview,
  MasterQuotaActionPayload,
  MfaSetupResponse,
  MonetizationSettings,
  OneClickFixCommandItem,
  OneClickFixResponse,
  PartnerAiQuotaStatus,
  PartnerOnboardingChecklist,
  PartnerOverview,
  PartnerQuotaSummary,
  PartnerSlugInfo,
  PixConfig,
  PixKeyType,
  PixNotificationTestPayload,
  PixNotificationTestResponse,
  PixPaymentItem,
  PixPaymentsResponse,
  PlanSummary,
  ProtectedApplicationItem,
  ProvisioningQrResponse,
  PublicCustomerInstallInfo,
  PublicFireVpnCompatibleModel,
  PublicFireVpnInfo,
  PublicResellerPortal,
  PurgeDeviceAppsPayload,
  QuotaLedgerEntry,
  UpdateCrmSyncConfigPayload,
  RegisterPartnerPayload,
  RegisterPartnerResponseData,
  RemoteActionResponse,
  RemoteAssistFrameResult,
  RemoteAssistInputPayload,
  RemoteAssistInputResponse,
  RemoteAssistMode,
  RemoteAssistSession,
  RemoteAssistSessionStatus,
  RemoteAssistWsTicketResponse,
  RemoteCommandRecord,
  ResellerItem,
  ResellerUpgradeOrder,
  SecurityEventItem,
  SendDeviceCredentialsPayload,
  SlugAvailabilityResponse,
  UpdateDeviceShieldPayload,
  UpdateDeviceShieldResponse,
  UpdateJobItem,
  UpdateMonetizationSettingsPayload,
  UpdateResellerPayload,
  UpgradeItemCode,
  VpnOperationMode,
  VpnServerItem,
  WhiteLabelPreviewCostResponse,
} from '../types/api';
import { parseJsonSafe } from '../utils/format';

const STORAGE_ACCESS_KEY = 'nl_access_token';
const STORAGE_REFRESH_KEY = 'nl_refresh_token';
const STORAGE_USER_KEY = 'nl_auth_user';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const UPGRADE_REQUIRED_ERROR_CODES = new Set([
  'INSUFFICIENT_CHANGE_CREDITS',
  'QUOTA_EXHAUSTED',
  'TRIAL_UPGRADE_REQUIRED',
  'AI_SUBSCRIPTION_REQUIRED',
  'AI_DEMO_LIMIT_REACHED',
  'AI_CAP_REACHED',
  'AI_CYCLE_CAP_REACHED',
  'PLAN_CLIENT_LIMIT_REACHED',
  'TRIAL_EXPIRED',
]);

export function isUpgradeRequiredError(err: unknown): err is ApiClientError {
  return (
    err instanceof ApiClientError &&
    (err.status === 402 || UPGRADE_REQUIRED_ERROR_CODES.has(err.code))
  );
}

export function suggestUpgradeItemFromError(err: ApiClientError): UpgradeItemCode {
  if (err.code === 'TRIAL_UPGRADE_REQUIRED' || err.code === 'TRIAL_EXPIRED') {
    return 'ACTIVATE_PLAN_100';
  }
  if (
    err.code === 'AI_SUBSCRIPTION_REQUIRED' ||
    err.code === 'AI_CAP_REACHED' ||
    err.code === 'AI_CYCLE_CAP_REACHED'
  ) {
    return 'AI_30_DAYS';
  }
  if (err.code === 'AI_DEMO_LIMIT_REACHED') {
    return 'ACTIVATE_PLAN_100';
  }
  if (err.code === 'PLAN_CLIENT_LIMIT_REACHED') {
    return 'EXTRA_100_CLIENTS';
  }
  const details =
    err.details && typeof err.details === 'object' ? (err.details as Record<string, unknown>) : null;
  const recommended = details?.recommended_item_code ?? details?.suggested_item_code;
  if (typeof recommended === 'string') {
    return recommended as UpgradeItemCode;
  }
  return 'CHANGE_CREDITS_1';
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  user?: AuthUser;
}

type SessionListener = (user: AuthUser | null) => void;

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (!configured) return '';
  return configured.replace(/\/+$/, '');
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asOptionalNum(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asOptionalBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return undefined;
}

function asOptionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return undefined;
}

function normalizePeriodScope(value: unknown): 'month' | 'all' | undefined {
  if (value === 'month' || value === 'all') return value;
  return undefined;
}

function resolveSignedUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  const base = resolveApiBaseUrl();
  if (!base) return url;
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
}

function extractList<T>(payload: unknown, keys: string[] = ['items', 'rows', 'data']): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(record[key])) {
        return record[key] as T[];
      }
    }
  }
  return [];
}

function normalizeCarouselSlides(input: unknown): CarouselSlide[] | undefined {
  if (!Array.isArray(input)) return undefined;
  return input
    .filter((item) => item && typeof item === 'object')
    .map((item, idx) => {
      const s = item as Record<string, unknown>;
      const rawType = String(s.type ?? 'BANNER').toUpperCase();
      const type: CarouselSlide['type'] =
        rawType === 'PIX' || rawType === 'WHATSAPP' ? rawType : 'BANNER';
      const hasAssetIdKey = Object.prototype.hasOwnProperty.call(s, 'image_asset_id');
      return {
        id: typeof s.id === 'string' && s.id.trim() ? s.id : `slide-${idx + 1}`,
        type,
        badge: typeof s.badge === 'string' ? s.badge : '',
        title: typeof s.title === 'string' ? s.title : '',
        subtitle: typeof s.subtitle === 'string' ? s.subtitle : '',
        ...(hasAssetIdKey
          ? {
              image_asset_id:
                typeof s.image_asset_id === 'string' && s.image_asset_id.trim()
                  ? s.image_asset_id.trim()
                  : null,
            }
          : {}),
        image_url: resolveSignedUrl(s.image_url),
        show_text: typeof s.show_text === 'boolean' ? s.show_text : true,
        qr_content: typeof s.qr_content === 'string' ? s.qr_content : null,
        duration_sec: Math.min(60, Math.max(3, asNum(s.duration_sec, 8))),
        enabled: s.enabled !== false && s.enabled !== 0,
      };
    });
}

function normalizeHeroBanners(input: unknown): HeroBannerItem[] | undefined {
  if (!Array.isArray(input)) return undefined;
  return input
    .filter((item) => item && typeof item === 'object')
    .map((item, idx) => {
      const b = item as Record<string, unknown>;
      return {
        id: typeof b.id === 'string' && b.id.trim() ? b.id : `hero-${idx + 1}`,
        image_asset_id:
          typeof b.image_asset_id === 'string' && b.image_asset_id.trim()
            ? b.image_asset_id.trim()
            : null,
        image_url: resolveSignedUrl(b.image_url),
        title: typeof b.title === 'string' ? b.title : undefined,
        subtitle: typeof b.subtitle === 'string' ? b.subtitle : undefined,
        show_text: typeof b.show_text === 'boolean' ? b.show_text : true,
        duration_sec: Math.min(60, Math.max(3, asNum(b.duration_sec, 8))),
        enabled: b.enabled !== false && b.enabled !== 0,
      };
    });
}

export function normalizeThemeConfig(input: unknown): LauncherThemeConfig {
  const raw = parseJsonSafe<Record<string, unknown>>(input as string | Record<string, unknown>, {});
  const primaryColor = String(raw.primaryColor ?? raw.primary ?? '#0C5CAB');
  const accentColor = String(raw.accentColor ?? raw.accent ?? '#10b981');
  const backgroundColor = String(raw.backgroundColor ?? raw.background ?? '#09090b');
  const surfaceColor = String(raw.surfaceColor ?? raw.surface ?? 'rgba(24, 24, 27, 0.85)');
  const textColor = String(raw.textColor ?? raw.text ?? '#fafafa');
  const iconStyle =
    raw.iconStyle === 'sharp' || raw.iconStyle === 'glass' || raw.iconStyle === 'rounded'
      ? raw.iconStyle
      : 'rounded';

  return {
    primaryColor,
    accentColor,
    backgroundColor,
    surfaceColor,
    textColor,
    iconStyle,
    primary: primaryColor,
    accent: accentColor,
    background: backgroundColor,
    carousel_slides: normalizeCarouselSlides(raw.carousel_slides),
    front_shortcuts: Array.isArray(raw.front_shortcuts)
      ? (raw.front_shortcuts as FrontShortcutItem[])
      : undefined,
    support_whatsapp:
      typeof raw.support_whatsapp === 'string' ? raw.support_whatsapp : undefined,
    show_pix_on_tv: typeof raw.show_pix_on_tv === 'boolean' ? raw.show_pix_on_tv : undefined,
    show_due_date_on_tv:
      typeof raw.show_due_date_on_tv === 'boolean' ? raw.show_due_date_on_tv : undefined,
    cleaner_keep_standard_streaming:
      typeof raw.cleaner_keep_standard_streaming === 'boolean'
        ? raw.cleaner_keep_standard_streaming
        : undefined,
    cleaner_auto_boost_on_tv_launch:
      typeof raw.cleaner_auto_boost_on_tv_launch === 'boolean'
        ? raw.cleaner_auto_boost_on_tv_launch
        : undefined,
    cleaner_auto_boost_on_boot:
      typeof raw.cleaner_auto_boost_on_boot === 'boolean'
        ? raw.cleaner_auto_boost_on_boot
        : undefined,
    auto_open_tv_on_start:
      typeof raw.auto_open_tv_on_start === 'boolean' ? raw.auto_open_tv_on_start : undefined,
    auto_open_tv_delay_sec:
      raw.auto_open_tv_delay_sec !== undefined &&
      raw.auto_open_tv_delay_sec !== null &&
      Number.isFinite(Number(raw.auto_open_tv_delay_sec))
        ? Math.min(10, Math.max(0, Math.round(Number(raw.auto_open_tv_delay_sec))))
        : undefined,
    show_hero_text: typeof raw.show_hero_text === 'boolean' ? raw.show_hero_text : undefined,
    hero_banners: normalizeHeroBanners(raw.hero_banners),
  };
}

export function normalizeProfile(rawInput: unknown): LauncherProfile {
  const raw = asRecord(rawInput);
  const theme = normalizeThemeConfig(raw.theme ?? raw.theme_json);
  const layout = parseJsonSafe<LauncherLayoutConfig>(
    (raw.layout ?? raw.layout_json) as string | LauncherLayoutConfig | undefined,
    {},
  );
  const commonApps = parseJsonSafe<string[]>(
    (raw.common_apps ?? raw.common_apps_json) as string | string[] | undefined,
    ['YouTube', 'Netflix', 'Prime Video'],
  );

  const carouselSlides = normalizeCarouselSlides(raw.carousel_slides) ?? theme.carousel_slides;
  const heroBanners = normalizeHeroBanners(raw.hero_banners) ?? theme.hero_banners;
  const showHeroText =
    typeof raw.show_hero_text === 'boolean'
      ? raw.show_hero_text
      : typeof theme.show_hero_text === 'boolean'
        ? theme.show_hero_text
        : undefined;
  const frontShortcuts = Array.isArray(raw.front_shortcuts)
    ? (raw.front_shortcuts as FrontShortcutItem[])
    : theme.front_shortcuts;
  const resolvedAutoOpenOnStart =
    typeof raw.auto_open_tv_on_start === 'boolean'
      ? raw.auto_open_tv_on_start
      : typeof theme.auto_open_tv_on_start === 'boolean'
        ? theme.auto_open_tv_on_start
        : typeof layout.auto_open_tv_on_start === 'boolean'
          ? layout.auto_open_tv_on_start
          : undefined;
  const rawAutoOpenDelay =
    raw.auto_open_tv_delay_sec ?? theme.auto_open_tv_delay_sec ?? layout.auto_open_tv_delay_sec;
  const resolvedAutoOpenDelay =
    rawAutoOpenDelay !== undefined &&
    rawAutoOpenDelay !== null &&
    Number.isFinite(Number(rawAutoOpenDelay))
      ? Math.min(10, Math.max(0, Math.round(Number(rawAutoOpenDelay))))
      : undefined;

  const resolvedBannerTitle =
    typeof raw.banner_title === 'string'
      ? raw.banner_title
      : raw.banner_title === null
        ? null
        : undefined;
  const resolvedBannerSubtitle =
    typeof raw.banner_subtitle === 'string'
      ? raw.banner_subtitle
      : raw.banner_subtitle === null
        ? null
        : undefined;

  return {
    ...(raw as unknown as LauncherProfile),
    id: String(raw.id ?? ''),
    tenant_id: String(raw.tenant_id ?? ''),
    scope: (raw.scope as LauncherProfile['scope']) ?? 'TENANT_DEFAULT',
    name: String(raw.name ?? 'Perfil White Label'),
    version: asNum(raw.version, 1),
    display_brand: String(raw.display_brand ?? 'NewLauncher TV'),
    primary_button_label: String(raw.primary_button_label ?? 'Assistir TV'),
    show_common_apps_section: raw.show_common_apps_section !== false && raw.show_common_apps_section !== 0,
    is_active: raw.is_active === true || raw.is_active === 1,
    common_apps: commonApps,
    common_apps_json: commonApps,
    theme,
    theme_json: theme,
    layout,
    layout_json: layout,
    carousel_slides: carouselSlides,
    hero_banners: heroBanners,
    show_hero_text: showHeroText,
    banner_title: resolvedBannerTitle,
    banner_subtitle: resolvedBannerSubtitle,
    front_shortcuts: frontShortcuts,
    support_whatsapp:
      (typeof raw.support_whatsapp === 'string' ? raw.support_whatsapp : theme.support_whatsapp) ??
      null,
    show_pix_on_tv:
      typeof raw.show_pix_on_tv === 'boolean' ? raw.show_pix_on_tv : theme.show_pix_on_tv,
    show_due_date_on_tv:
      typeof raw.show_due_date_on_tv === 'boolean'
        ? raw.show_due_date_on_tv
        : theme.show_due_date_on_tv,
    cleaner_keep_standard_streaming:
      typeof raw.cleaner_keep_standard_streaming === 'boolean'
        ? raw.cleaner_keep_standard_streaming
        : theme.cleaner_keep_standard_streaming,
    cleaner_auto_boost_on_tv_launch:
      typeof raw.cleaner_auto_boost_on_tv_launch === 'boolean'
        ? raw.cleaner_auto_boost_on_tv_launch
        : theme.cleaner_auto_boost_on_tv_launch,
    cleaner_auto_boost_on_boot:
      typeof raw.cleaner_auto_boost_on_boot === 'boolean'
        ? raw.cleaner_auto_boost_on_boot
        : theme.cleaner_auto_boost_on_boot,
    auto_open_tv_on_start: resolvedAutoOpenOnStart,
    auto_open_tv_delay_sec: resolvedAutoOpenDelay,
    logo_url: resolveSignedUrl(raw.logo_url ?? raw.logo_signed_url),
    banner_image_url: resolveSignedUrl(raw.banner_image_url ?? raw.banner_signed_url),
    background_url: resolveSignedUrl(raw.background_url ?? raw.background_signed_url),
  };
}

function normalizeCleanHealthStatus(value: unknown): CleanHealthStatus {
  if (value === 'CLEAN' || value === 'ATTENTION' || value === 'FIRMWARE_RISK') {
    return value;
  }
  return 'UNKNOWN';
}

function normalizeAttentionLevel(value: unknown): DeviceAttentionLevel {
  const upper = String(value ?? 'OK').toUpperCase();
  if (upper === 'CRITICAL') return 'CRITICAL';
  if (upper === 'WARNING') return 'WARNING';
  return 'OK';
}

function normalizeDeviceType(value: unknown): DeviceType {
  return String(value ?? '').toUpperCase() === 'FIRESTICK_VPN_ONLY'
    ? 'FIRESTICK_VPN_ONLY'
    : 'TV_BOX_LAUNCHER';
}

function normalizeVpnOperationMode(value: unknown): VpnOperationMode {
  return String(value ?? '').toUpperCase() === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK';
}

function normalizeRemoteCommandRecord(rawInput: unknown): RemoteCommandRecord {
  const raw = asRecord(rawInput);
  const parsedResult =
    raw.result && typeof raw.result === 'object'
      ? (raw.result as Record<string, unknown>)
      : parseJsonSafe<Record<string, unknown> | null>(
          raw.result_json as string | Record<string, unknown> | null | undefined,
          null,
        );
  const parsedPayload =
    raw.payload && typeof raw.payload === 'object'
      ? (raw.payload as Record<string, unknown>)
      : parseJsonSafe<Record<string, unknown>>(
          raw.payload_json as string | Record<string, unknown> | undefined,
          {},
        );
  return {
    ...(raw as unknown as RemoteCommandRecord),
    id: String(raw.id ?? ''),
    command_type: String(raw.command_type ?? ''),
    status: String(raw.status ?? 'PENDING'),
    payload: parsedPayload,
    result: parsedResult,
  };
}

function normalizeCleanReport(rawInput: unknown): CleanReportRecord | null {
  const raw = asRecord(rawInput);
  if (Object.keys(raw).length === 0) return null;
  const base = raw as unknown as CleanReportRecord;
  return {
    ...base,
    removed_packages: Array.isArray(raw.removed_packages) ? (raw.removed_packages as string[]) : [],
    remaining_risk_packages: Array.isArray(raw.remaining_risk_packages)
      ? (raw.remaining_risk_packages as string[])
      : [],
    system_dropper_packages: Array.isArray(raw.system_dropper_packages)
      ? (raw.system_dropper_packages as string[])
      : [],
    preserved_safe_packages: Array.isArray(raw.preserved_safe_packages)
      ? (raw.preserved_safe_packages as string[])
      : [],
    firmware_compromise_signals: Array.isArray(raw.firmware_compromise_signals)
      ? (raw.firmware_compromise_signals as string[])
      : [],
  };
}

export function normalizeCleanHistory(
  rawInput: unknown,
  fallbackDeviceId: string,
): DeviceCleanHistoryResponse {
  const raw = asRecord(rawInput);
  const rawHistory = Array.isArray(raw.history)
    ? raw.history.map((item) => normalizeCleanReport(item)).filter((item): item is CleanReportRecord => Boolean(item))
    : [];
  const latest = normalizeCleanReport(raw.latest_report) ?? rawHistory[0] ?? null;

  return {
    device_id: String(raw.device_id ?? fallbackDeviceId),
    health_status: normalizeCleanHealthStatus(raw.health_status ?? latest?.health_status),
    last_clean_at: typeof raw.last_clean_at === 'string' ? raw.last_clean_at : latest?.recorded_at ?? null,
    total_cleans: asNum(raw.total_cleans, rawHistory.length),
    total_threats_removed: asNum(raw.total_threats_removed, 0),
    total_freed_mb: asNum(raw.total_freed_mb, 0),
    latest_report: latest,
    history: rawHistory,
  };
}

function normalizeStorageTopApps(input: unknown): DeviceStorageTopApp[] {
  const parsed = Array.isArray(input)
    ? input
    : parseJsonSafe<unknown[]>(input as string | unknown[] | undefined, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const rec = item as Record<string, unknown>;
      const pkg = String(rec.package_name ?? '').trim();
      return {
        package_name: pkg,
        label: String(rec.label ?? pkg),
        total_mb: asNum(rec.total_mb, 0),
        app_mb: asNum(rec.app_mb, 0),
        data_mb: asNum(rec.data_mb, 0),
        cache_mb: asNum(rec.cache_mb, 0),
        is_system: rec.is_system === true || rec.is_system === 1,
        is_tv_app: rec.is_tv_app === true || rec.is_tv_app === 1,
        is_risk: rec.is_risk === true || rec.is_risk === 1,
      };
    })
    .filter((item) => Boolean(item.package_name))
    .slice(0, 15);
}

function normalizeStringArray(input: unknown): string[] {
  const parsed = Array.isArray(input)
    ? input
    : parseJsonSafe<unknown[]>(input as string | unknown[] | undefined, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length > 0);
}

function normalizeIspBlockProbe(input: unknown): IspBlockProbeResult | null {
  const rec = asRecord(
    typeof input === 'string' ? parseJsonSafe<Record<string, unknown>>(input, {}) : input,
  );
  if (Object.keys(rec).length === 0) return null;
  const optBool = (v: unknown): boolean | null =>
    typeof v === 'boolean' ? v : v === 1 ? true : v === 0 ? false : null;
  return {
    checked_at: typeof rec.checked_at === 'string' ? rec.checked_at : null,
    system_dns_ok: optBool(rec.system_dns_ok),
    doh_dns_ok: optBool(rec.doh_dns_ok),
    dns_hijack_suspected: optBool(rec.dns_hijack_suspected),
    direct_tv_ok: optBool(rec.direct_tv_ok),
    control_plane_ok: optBool(rec.control_plane_ok),
    blocked_endpoints: normalizeStringArray(rec.blocked_endpoints),
    details: typeof rec.details === 'string' ? rec.details : null,
  };
}

function normalizeRemoteAssistSession(rawInput: unknown): RemoteAssistSession {
  const raw = asRecord(rawInput);
  const rawStatus = String(raw.status ?? 'PENDING_CONSENT').toUpperCase();
  const status: RemoteAssistSessionStatus =
    rawStatus === 'ACTIVE' ||
    rawStatus === 'ENDED' ||
    rawStatus === 'EXPIRED' ||
    rawStatus === 'DENIED'
      ? rawStatus
      : 'PENDING_CONSENT';
  const rawMode = String(raw.mode ?? 'VIEW_AND_CONTROL').toUpperCase();
  const mode: RemoteAssistMode = rawMode === 'VIEW_ONLY' ? 'VIEW_ONLY' : 'VIEW_AND_CONTROL';
  const sessionId = String(raw.session_id ?? raw.id ?? '');
  return {
    id: String(raw.id ?? sessionId),
    session_id: sessionId,
    device_id: String(raw.device_id ?? ''),
    status,
    mode,
    control_capable: raw.control_capable === true || raw.control_capable === 1,
    has_frame: raw.has_frame === true || raw.has_frame === 1,
    frame_seq: asNum(raw.frame_seq, 0),
    frame_width:
      raw.frame_width !== undefined && raw.frame_width !== null ? asNum(raw.frame_width, 0) : null,
    frame_height:
      raw.frame_height !== undefined && raw.frame_height !== null
        ? asNum(raw.frame_height, 0)
        : null,
    frame_updated_at: typeof raw.frame_updated_at === 'string' ? raw.frame_updated_at : null,
    started_at: typeof raw.started_at === 'string' ? raw.started_at : null,
    ended_at: typeof raw.ended_at === 'string' ? raw.ended_at : null,
    end_reason: typeof raw.end_reason === 'string' ? raw.end_reason : null,
    expires_at: String(raw.expires_at ?? ''),
    last_device_ping_at:
      typeof raw.last_device_ping_at === 'string' ? raw.last_device_ping_at : null,
    last_operator_ping_at:
      typeof raw.last_operator_ping_at === 'string' ? raw.last_operator_ping_at : null,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : undefined,
    command_id: typeof raw.command_id === 'string' ? raw.command_id : null,
  };
}

export function normalizeDevice(rawInput: unknown): DeviceItem {
  const raw = asRecord(rawInput);
  const vp = asRecord(raw.visual_preview);
  const hasVisualPreview = Object.keys(vp).length > 0;
  const visualOverrideBannerUrl = resolveSignedUrl(raw.visual_override_banner_url);

  let launcherProfile: Partial<LauncherProfile> | null = null;
  if (raw.launcher_profile && typeof raw.launcher_profile === 'object') {
    launcherProfile = normalizeProfile(raw.launcher_profile);
  } else if (hasVisualPreview) {
    launcherProfile = {
      display_brand: typeof vp.display_brand === 'string' ? vp.display_brand : undefined,
      primary_button_label:
        typeof vp.primary_button_label === 'string' ? vp.primary_button_label : undefined,
      banner_title: typeof vp.banner_title === 'string' ? vp.banner_title : null,
      banner_subtitle: typeof vp.banner_subtitle === 'string' ? vp.banner_subtitle : null,
      logo_url: resolveSignedUrl(vp.logo_url),
      banner_image_url: resolveSignedUrl(vp.banner_image_url),
      background_url: resolveSignedUrl(vp.background_url),
      theme: normalizeThemeConfig(vp.theme),
      theme_json: normalizeThemeConfig(vp.theme),
      layout: parseJsonSafe<LauncherLayoutConfig>(vp.layout as LauncherLayoutConfig | undefined, {}),
    };
  }

  const rawHb = asRecord(raw.last_heartbeat);
  const lastHeartbeat: DeviceLastHeartbeatSummary | null =
    Object.keys(rawHb).length > 0
      ? {
          network_type: typeof rawHb.network_type === 'string' ? rawHb.network_type : null,
          wifi_rssi:
            rawHb.wifi_rssi !== undefined && rawHb.wifi_rssi !== null
              ? asNum(rawHb.wifi_rssi, 0)
              : null,
          ram_free_mb:
            rawHb.ram_free_mb !== undefined && rawHb.ram_free_mb !== null
              ? asNum(rawHb.ram_free_mb, 0)
              : null,
          storage_free_mb:
            rawHb.storage_free_mb !== undefined && rawHb.storage_free_mb !== null
              ? asNum(rawHb.storage_free_mb, 0)
              : null,
          storage_total_mb:
            rawHb.storage_total_mb !== undefined && rawHb.storage_total_mb !== null
              ? asNum(rawHb.storage_total_mb, 0)
              : null,
          state: typeof rawHb.state === 'string' ? rawHb.state : null,
          reported_at: typeof rawHb.reported_at === 'string' ? rawHb.reported_at : null,
        }
      : null;

  return {
    ...(raw as unknown as DeviceItem),
    id: String(raw.id ?? ''),
    tenant_id: String(raw.tenant_id ?? ''),
    tenant_name: (raw.tenant_name ?? raw.reseller_name) as string | undefined,
    reseller_name: (raw.reseller_name ?? raw.tenant_name) as string | undefined,
    alerts_count: asNum(raw.alerts_count ?? raw.open_alerts_count, 0),
    open_alerts_count: asNum(raw.open_alerts_count ?? raw.alerts_count, 0),
    clean_health_status: normalizeCleanHealthStatus(raw.clean_health_status),
    last_clean_at: typeof raw.last_clean_at === 'string' ? raw.last_clean_at : null,
    remaining_risk_count: asNum(raw.remaining_risk_count, 0),
    launcher_locked: raw.launcher_locked === true || raw.launcher_locked === 1,
    lock_message: typeof raw.lock_message === 'string' ? raw.lock_message : null,
    locked_at: typeof raw.locked_at === 'string' ? raw.locked_at : null,
    direct_ok: raw.direct_ok === true || raw.direct_ok === 1,
    device_owner_active: raw.device_owner_active === true || raw.device_owner_active === 1,
    customer_tv_username:
      typeof raw.customer_tv_username === 'string' ? raw.customer_tv_username : null,
    tv_app_cert_sha256:
      typeof raw.tv_app_cert_sha256 === 'string' ? raw.tv_app_cert_sha256 : null,
    is_default_home:
      typeof raw.is_default_home === 'boolean'
        ? raw.is_default_home
        : raw.is_default_home === 1
          ? true
          : raw.is_default_home === 0
            ? false
            : null,
    install_non_market_apps:
      raw.install_non_market_apps !== undefined && raw.install_non_market_apps !== null
        ? asNum(raw.install_non_market_apps, -1)
        : null,
    last_config_sync_at:
      typeof raw.last_config_sync_at === 'string' ? raw.last_config_sync_at : null,
    has_visual_override: raw.has_visual_override === true || raw.has_visual_override === 1,
    visual_override_updated_at:
      typeof raw.visual_override_updated_at === 'string' ? raw.visual_override_updated_at : null,
    visual_override_banner_url: visualOverrideBannerUrl,
    last_heartbeat: lastHeartbeat,
    pending_commands_count: asNum(raw.pending_commands_count, 0),
    failed_commands_count: asNum(raw.failed_commands_count, 0),
    attention_level: normalizeAttentionLevel(raw.attention_level),
    attention_reason: typeof raw.attention_reason === 'string' ? raw.attention_reason : null,
    launcher_profile: launcherProfile,
    accessibility_enabled: raw.accessibility_enabled === true || raw.accessibility_enabled === 1,
    usage_stats_enabled: raw.usage_stats_enabled === true || raw.usage_stats_enabled === 1,
    quarantine_enabled: raw.quarantine_enabled === true || raw.quarantine_enabled === 1,
    quarantined_packages: normalizeStringArray(
      raw.quarantined_packages ?? raw.quarantined_packages_json,
    ),
    quarantine_blocks_count: asNum(raw.quarantine_blocks_count, 0),
    dns_shield_enabled: raw.dns_shield_enabled === true || raw.dns_shield_enabled === 1,
    storage_top_apps: normalizeStorageTopApps(raw.storage_top_apps ?? raw.storage_top_apps_json),
    isp_block_probe: normalizeIspBlockProbe(raw.isp_block_probe),
    tv_app_self_heal_events: asNum(raw.tv_app_self_heal_events, 0),
    device_type: normalizeDeviceType(raw.device_type),
    vpn_operation_mode: normalizeVpnOperationMode(raw.vpn_operation_mode),
  };
}

function normalizeVisualOverrideState(rawInput: unknown): DeviceVisualOverrideState {
  const raw = asRecord(rawInput);
  const rawAutoOpen = raw.auto_open_tv_seconds ?? raw.auto_open_tv_delay_sec;
  const autoOpenSeconds =
    rawAutoOpen !== undefined && rawAutoOpen !== null && Number.isFinite(Number(rawAutoOpen))
      ? Math.min(10, Math.max(0, Math.round(Number(rawAutoOpen))))
      : null;

  return {
    banner_asset_id:
      typeof (raw.banner_asset_id ?? raw.banner_image_asset_id) === 'string'
        ? String(raw.banner_asset_id ?? raw.banner_image_asset_id)
        : null,
    background_asset_id:
      typeof raw.background_asset_id === 'string' ? raw.background_asset_id : null,
    logo_asset_id: typeof raw.logo_asset_id === 'string' ? raw.logo_asset_id : null,
    banner_image_url: resolveSignedUrl(raw.banner_image_url),
    background_url: resolveSignedUrl(raw.background_url),
    logo_url: resolveSignedUrl(raw.logo_url),
    banner_title: typeof raw.banner_title === 'string' ? raw.banner_title : null,
    banner_subtitle: typeof raw.banner_subtitle === 'string' ? raw.banner_subtitle : null,
    show_hero_text: typeof raw.show_hero_text === 'boolean' ? raw.show_hero_text : null,
    display_brand: typeof raw.display_brand === 'string' ? raw.display_brand : null,
    primary_button_label:
      typeof raw.primary_button_label === 'string' ? raw.primary_button_label : null,
    accent_color: typeof raw.accent_color === 'string' ? raw.accent_color : null,
    primary_color: typeof raw.primary_color === 'string' ? raw.primary_color : null,
    pinned_card_message:
      typeof raw.pinned_card_message === 'string' ||
      (raw.pinned_card_message && typeof raw.pinned_card_message === 'object')
        ? (raw.pinned_card_message as DeviceVisualOverrideState['pinned_card_message'])
        : null,
    carousel_slides: normalizeCarouselSlides(raw.carousel_slides) ?? null,
    auto_open_tv_seconds: autoOpenSeconds,
    auto_open_tv_on_start:
      typeof raw.auto_open_tv_on_start === 'boolean' ? raw.auto_open_tv_on_start : null,
  };
}

function normalizeDeviceVisualOverrideResponse(rawInput: unknown): DeviceVisualOverrideResponse {
  const raw = asRecord(rawInput);
  return {
    device_id: typeof raw.device_id === 'string' ? raw.device_id : undefined,
    has_override: raw.has_override === true || raw.has_override === 1,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    override: normalizeVisualOverrideState(raw.override),
    inherited_profile:
      raw.inherited_profile && typeof raw.inherited_profile === 'object'
        ? normalizeProfile(raw.inherited_profile)
        : null,
    effective_profile:
      raw.effective_profile && typeof raw.effective_profile === 'object'
        ? normalizeProfile(raw.effective_profile)
        : null,
    sync_command:
      raw.sync_command && typeof raw.sync_command === 'object'
        ? normalizeRemoteCommandRecord(raw.sync_command)
        : null,
  };
}

function normalizeDiagnosticSeverity(value: unknown): DiagnosticIssueSeverity {
  const upper = String(value ?? 'INFO').toUpperCase();
  if (upper === 'CRITICAL' || upper === 'WARNING' || upper === 'INFO' || upper === 'OK') {
    return upper;
  }
  return 'INFO';
}

function normalizeDiagnosticActionType(value: unknown): DiagnosticActionType {
  const upper = String(value ?? 'NONE').toUpperCase();
  const valid: DiagnosticActionType[] = [
    'RUN_DEVICE_CLEAN',
    'ENABLE_TV_VPN',
    'UPDATE_LAUNCHER',
    'INSTALL_TV_APP',
    'UNLOCK_LAUNCHER',
    'SYNC_CONFIG',
    'COLLECT_DIAGNOSTICS',
    'COPY_WHATSAPP',
    'OPEN_ACCESSIBILITY_GUIDE',
    'CLEAR_TV_APP_CACHE',
    'START_REMOTE_ASSIST',
    'ENABLE_DNS_SHIELD',
    'QUARANTINE_PARASITES',
    'NONE',
  ];
  return (valid.includes(upper as DiagnosticActionType) ? upper : 'NONE') as DiagnosticActionType;
}

function normalizeDiagnosticsAnalysis(rawInput: unknown): DeviceDiagnosticsAnalysis {
  const raw = asRecord(rawInput);
  const rawIssues = Array.isArray(raw.issues) ? raw.issues : [];
  const issues: DiagnosticIssueItem[] = rawIssues.map((item) => {
    const rec = asRecord(item);
    return {
      code: String(rec.code ?? 'ISSUE'),
      severity: normalizeDiagnosticSeverity(rec.severity),
      title: String(rec.title ?? 'Diagnóstico'),
      description: String(rec.description ?? ''),
      recommendation: typeof rec.recommendation === 'string' ? rec.recommendation : null,
      action_type: normalizeDiagnosticActionType(rec.action_type),
      action_label: String(rec.action_label ?? ''),
    };
  });

  const dropRaw = raw.storage_drop_percent_7d;
  const dropVal =
    dropRaw !== undefined && dropRaw !== null && Number.isFinite(Number(dropRaw))
      ? Number(dropRaw)
      : null;

  return {
    health_score: Math.min(100, Math.max(0, Math.round(asNum(raw.health_score, 100)))),
    overall_status: normalizeAttentionLevel(raw.overall_status),
    storage_spoofed: raw.storage_spoofed === true,
    ram_spoofed: raw.ram_spoofed === true,
    storage_drop_percent_7d: dropVal,
    whatsapp_summary_text: String(raw.whatsapp_summary_text ?? ''),
    issues,
  };
}

function normalizeDeviceDiagnosticsResponse(rawInput: unknown): DeviceDiagnosticsResponse {
  const raw = asRecord(rawInput);
  const rawDevice = asRecord(raw.device);
  const normalizedDevice = normalizeDevice(rawDevice) as DiagnosticsDeviceInfo;
  if (rawDevice.capabilities && typeof rawDevice.capabilities === 'object') {
    normalizedDevice.capabilities = rawDevice.capabilities as Record<string, unknown>;
  }
  if (rawDevice.license && typeof rawDevice.license === 'object') {
    normalizedDevice.license = rawDevice.license as Record<string, unknown>;
  }
  if (rawDevice.vpn_policy && typeof rawDevice.vpn_policy === 'object') {
    normalizedDevice.vpn_policy = rawDevice.vpn_policy as Record<string, unknown>;
  }
  if (rawDevice.catalog_tv_app && typeof rawDevice.catalog_tv_app === 'object') {
    const cat = asRecord(rawDevice.catalog_tv_app);
    normalizedDevice.catalog_tv_app = {
      package_name: String(cat.package_name ?? ''),
      name: String(cat.name ?? ''),
      latest_version_name:
        typeof cat.latest_version_name === 'string' ? cat.latest_version_name : null,
      latest_version_code:
        cat.latest_version_code !== undefined && cat.latest_version_code !== null
          ? asNum(cat.latest_version_code, 0)
          : null,
      cert_sha256: typeof cat.cert_sha256 === 'string' ? cat.cert_sha256 : null,
    };
  }

  let latestSnapshot: DeviceDiagnosticSnapshotRecord | null = null;
  if (raw.latest_snapshot && typeof raw.latest_snapshot === 'object') {
    const snap = asRecord(raw.latest_snapshot);
    const rawPayload = parseJsonSafe<DiagnosticSnapshotPayload>(
      (snap.payload ?? snap.payload_json) as string | DiagnosticSnapshotPayload | undefined,
      {},
    );
    const payload: DiagnosticSnapshotPayload = {
      ...rawPayload,
      storage_top_apps: normalizeStorageTopApps(rawPayload.storage_top_apps),
      quarantined_packages:
        rawPayload.quarantined_packages !== undefined
          ? normalizeStringArray(rawPayload.quarantined_packages)
          : undefined,
      isp_block_probe: normalizeIspBlockProbe(rawPayload.isp_block_probe),
    };
    const summaryRaw = snap.summary ?? snap.summary_json;
    latestSnapshot = {
      id: String(snap.id ?? ''),
      device_id: typeof snap.device_id === 'string' ? snap.device_id : normalizedDevice.id,
      triggered_by: typeof snap.triggered_by === 'string' ? snap.triggered_by : null,
      created_at: String(snap.created_at ?? ''),
      payload,
      summary: summaryRaw
        ? parseJsonSafe<Record<string, unknown>>(
            summaryRaw as string | Record<string, unknown>,
            {},
          )
        : null,
    };
  }

  const recentHeartbeats: DeviceHeartbeatRecord[] = Array.isArray(raw.recent_heartbeats)
    ? raw.recent_heartbeats.map((hb) => {
        const rec = asRecord(hb);
        return {
          id: typeof rec.id === 'string' ? rec.id : undefined,
          state: typeof rec.state === 'string' ? rec.state : null,
          is_playing: rec.is_playing === true || rec.is_playing === 1,
          network_type: typeof rec.network_type === 'string' ? rec.network_type : null,
          wifi_rssi:
            rec.wifi_rssi !== undefined && rec.wifi_rssi !== null
              ? asNum(rec.wifi_rssi, 0)
              : null,
          vpn_active: rec.vpn_active === true || rec.vpn_active === 1,
          ram_free_mb:
            rec.ram_free_mb !== undefined && rec.ram_free_mb !== null
              ? asNum(rec.ram_free_mb, 0)
              : null,
          storage_free_mb:
            rec.storage_free_mb !== undefined && rec.storage_free_mb !== null
              ? asNum(rec.storage_free_mb, 0)
              : null,
          storage_total_mb:
            rec.storage_total_mb !== undefined && rec.storage_total_mb !== null
              ? asNum(rec.storage_total_mb, 0)
              : null,
          rx_bytes: asNum(rec.rx_bytes, 0),
          tx_bytes: asNum(rec.tx_bytes, 0),
          direct_ok:
            typeof rec.direct_ok === 'boolean' ? rec.direct_ok : null,
          reported_at: String(rec.reported_at ?? ''),
        };
      })
    : [];

  const recentCommands: RemoteCommandRecord[] = Array.isArray(raw.recent_commands)
    ? raw.recent_commands.map(normalizeRemoteCommandRecord)
    : [];

  const recentConnectivityEvents: DeviceConnectivityEventRecord[] = Array.isArray(
    raw.recent_connectivity_events,
  )
    ? raw.recent_connectivity_events.map((ev) => {
        const rec = asRecord(ev);
        return {
          id: typeof rec.id === 'string' ? rec.id : undefined,
          previous_state: typeof rec.previous_state === 'string' ? rec.previous_state : null,
          new_state: typeof rec.new_state === 'string' ? rec.new_state : null,
          event_type: typeof rec.event_type === 'string' ? rec.event_type : null,
          reason_code: typeof rec.reason_code === 'string' ? rec.reason_code : null,
          direct_ok: typeof rec.direct_ok === 'boolean' ? rec.direct_ok : null,
          vpn_active: typeof rec.vpn_active === 'boolean' ? rec.vpn_active : null,
          severity: typeof rec.severity === 'string' ? rec.severity : null,
          message: typeof rec.message === 'string' ? rec.message : null,
          details:
            rec.details && typeof rec.details === 'object'
              ? (rec.details as Record<string, unknown>)
              : parseJsonSafe<Record<string, unknown> | null>(
                  rec.details_json as string | Record<string, unknown> | null | undefined,
                  null,
                ),
          occurred_at: typeof rec.occurred_at === 'string' ? rec.occurred_at : undefined,
          created_at: typeof rec.created_at === 'string' ? rec.created_at : undefined,
        };
      })
    : [];

  return {
    device: normalizedDevice,
    support_fast_poll_active: raw.support_fast_poll_active === true,
    latest_launcher_version:
      typeof raw.latest_launcher_version === 'string' ? raw.latest_launcher_version : '5.1.0',
    latest_launcher_version_code: asNum(raw.latest_launcher_version_code, 50100),
    latest_snapshot: latestSnapshot,
    recent_heartbeats: recentHeartbeats,
    recent_commands: recentCommands,
    recent_connectivity_events: recentConnectivityEvents,
    recent_vpn_sessions: Array.isArray(raw.recent_vpn_sessions)
      ? (raw.recent_vpn_sessions as Array<Record<string, unknown>>)
      : [],
    open_alerts: Array.isArray(raw.open_alerts)
      ? (raw.open_alerts as Array<Record<string, unknown>>)
      : [],
    latest_clean_report: normalizeCleanReport(raw.latest_clean_report),
    analysis: normalizeDiagnosticsAnalysis(raw.analysis),
  };
}

function parseBillingMode(val: unknown): BillingMode {
  if (val === 'TRIAL') return 'TRIAL';
  if (val === 'CREDITS') return 'CREDITS';
  return 'FIXED_PLAN';
}

function computeRemainingSeconds(raw: Record<string, unknown>, expiresAt: string | null): number | null {
  if (typeof raw.remaining_seconds === 'number' && Number.isFinite(raw.remaining_seconds)) {
    return Math.max(0, Math.floor(raw.remaining_seconds));
  }
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((ms - Date.now()) / 1000));
}

export function normalizePlanSummary(rawInput: unknown, fallbackActiveClients = 0): PlanSummary | undefined {
  const raw = asRecord(rawInput);
  if (Object.keys(raw).length === 0) return undefined;
  const billingMode = parseBillingMode(raw.billing_mode);
  const isTrial = raw.is_trial === true || billingMode === 'TRIAL';
  const defaultMax = isTrial ? 5 : 100;
  const defaultPrice = isTrial ? 0 : 100;
  const maxClients = asNum(raw.max_clients, defaultMax);
  const activeCount = asNum(raw.active_clients_count, fallbackActiveClients);
  const expiresAt = typeof raw.plan_expires_at === 'string' ? raw.plan_expires_at : null;
  const remainingSeconds = computeRemainingSeconds(raw, expiresAt);
  const trialExpired =
    raw.trial_expired === true ||
    (isTrial && remainingSeconds !== null && remainingSeconds <= 0);
  const planExpired =
    raw.plan_expired === true ||
    trialExpired ||
    (remainingSeconds !== null && remainingSeconds <= 0);

  return {
    billing_mode: billingMode,
    plan_name: String(
      raw.plan_name ?? (isTrial ? 'Teste Grátis 2h (até 5 clientes)' : 'Plano Fixo 100 Clientes'),
    ),
    plan_price_brl: asNum(raw.plan_price_brl, defaultPrice),
    max_clients: maxClients,
    active_clients_count: activeCount,
    remaining_slots: asNum(raw.remaining_slots, Math.max(0, maxClients - activeCount)),
    plan_expires_at: expiresAt,
    is_trial: isTrial,
    trial_expired: trialExpired,
    plan_expired: planExpired,
    remaining_seconds: remainingSeconds,
    crm_sync_allowed: raw.crm_sync_allowed === true,
  };
}

export function normalizeReseller(rawInput: unknown): ResellerItem {
  const raw = asRecord(rawInput);
  const activeLic = asNum(raw.licenses_count ?? raw.active_licenses_count, 0);
  const billingMode = parseBillingMode(raw.billing_mode);
  const isTrial = raw.is_trial === true || billingMode === 'TRIAL';
  const expiresAt = typeof raw.plan_expires_at === 'string' ? raw.plan_expires_at : null;
  const remainingSeconds = computeRemainingSeconds(raw, expiresAt);
  const trialExpired =
    raw.trial_expired === true ||
    (isTrial && remainingSeconds !== null && remainingSeconds <= 0);

  return {
    ...(raw as unknown as ResellerItem),
    id: String(raw.id ?? ''),
    tenant_id: String(raw.tenant_id ?? raw.id ?? ''),
    billing_mode: billingMode,
    plan_name:
      typeof raw.plan_name === 'string'
        ? raw.plan_name
        : isTrial
          ? 'Teste Grátis 2h (até 5 clientes)'
          : 'Plano Fixo 100 Clientes',
    plan_price_brl: asNum(raw.plan_price_brl, isTrial ? 0 : 100),
    max_clients: asNum(raw.max_clients, isTrial ? 5 : 100),
    plan_expires_at: expiresAt,
    is_trial: isTrial,
    trial_expired: trialExpired,
    remaining_seconds: remainingSeconds,
    credit_balance: asNum(raw.credit_balance, 0),
    unit_price_cents: asNum(raw.unit_price_cents, 0),
    devices_count: asNum(raw.devices_count, 0),
    customers_count: asNum(raw.customers_count, 0),
    licenses_count: activeLic,
    active_licenses_count: activeLic,
    change_credits: asNum(raw.change_credits, 0),
    free_image_quota_total: asNum(raw.free_image_quota_total, 0),
    free_image_quota_used: asNum(raw.free_image_quota_used, 0),
    free_app_quota_total: asNum(raw.free_app_quota_total, 0),
    free_app_quota_used: asNum(raw.free_app_quota_used, 0),
    free_pix_quota_total: asNum(raw.free_pix_quota_total, 0),
    free_pix_quota_used: asNum(raw.free_pix_quota_used, 0),
    ai_free_until: typeof raw.ai_free_until === 'string' ? raw.ai_free_until : null,
    ai_paid_until: typeof raw.ai_paid_until === 'string' ? raw.ai_paid_until : null,
    ai_demo_used: asNum(raw.ai_demo_used, 0),
    ai_cycle_registrations_used: asNum(raw.ai_cycle_registrations_used, 0),
    ai_total_registrations: asNum(raw.ai_total_registrations, 0),
    quota_summary: raw.quota_summary ? normalizePartnerQuotaSummary(raw.quota_summary) : undefined,
    crm_sync_allowed: raw.crm_sync_allowed === true,
    crm_sync_enabled: raw.crm_sync_enabled === true,
  };
}

export function normalizePartnerAiQuota(rawInput: unknown): PartnerAiQuotaStatus {
  const raw = asRecord(rawInput);
  const demoUsed = asNum(raw.demo_used ?? raw.ai_demo_used, 0);
  const demoLimit = asNum(raw.demo_limit ?? raw.trial_ai_demo_limit, 3);
  const cycleUsed = asNum(raw.cycle_used ?? raw.ai_cycle_registrations_used, 0);
  const cycleCap = asNum(raw.cycle_cap, 150);
  const totalRegs = asNum(raw.total_registrations ?? raw.ai_total_registrations, 0);
  const daysRemaining = asNum(raw.days_remaining, 0);
  const status = String(raw.status ?? (daysRemaining > 0 ? 'FREE_TRIAL_7D' : 'EXPIRED_LOCKED'));
  const allowed = raw.allowed === true || (raw.allowed === undefined && daysRemaining > 0);
  const defaultBadge =
    status === 'TRIAL_DEMO'
      ? `Degustação IA: ${demoUsed}/${demoLimit}`
      : status === 'PAID_ACTIVE'
        ? `IA GPT-6 Luna: ${daysRemaining} ${daysRemaining === 1 ? 'dia' : 'dias'} (${totalRegs} cadastros)`
        : status === 'FREE_TRIAL_7D' && daysRemaining > 0
          ? `IA Grátis: faltam ${daysRemaining} ${daysRemaining === 1 ? 'dia' : 'dias'} — você já cadastrou ${totalRegs} clientes com IA`
          : `IA bloqueada — Liberar +30 dias R$ ${asNum(raw.monthly_price_brl, 50)}`;

  const lockReason =
    typeof raw.lock_reason === 'string'
      ? raw.lock_reason
      : typeof raw.blocked_reason === 'string'
        ? raw.blocked_reason
        : null;

  return {
    status,
    allowed,
    is_trial_demo: raw.is_trial_demo === true || status === 'TRIAL_DEMO' || raw.mode === 'DEMO',
    days_remaining: daysRemaining,
    free_until: typeof raw.free_until === 'string' ? raw.free_until : null,
    paid_until: typeof raw.paid_until === 'string' ? raw.paid_until : null,
    active_until: typeof raw.active_until === 'string' ? raw.active_until : null,
    demo_used: demoUsed,
    demo_limit: demoLimit,
    cycle_used: cycleUsed,
    cycle_cap: cycleCap,
    total_registrations: totalRegs,
    badge_text: typeof raw.badge_text === 'string' && raw.badge_text.trim() ? raw.badge_text : defaultBadge,
    blocked_reason: lockReason,
    monthly_price_brl: asNum(raw.monthly_price_brl, 50),
  };
}

export function normalizePartnerQuotaSummary(rawInput: unknown): PartnerQuotaSummary | undefined {
  const raw = asRecord(rawInput);
  if (Object.keys(raw).length === 0) return undefined;
  const billingMode = parseBillingMode(raw.billing_mode);
  const isTrial = raw.is_trial === true || billingMode === 'TRIAL';

  // Suporta tanto formato aninhado canônico do backend (`clients`, `free_quotas`, `pricing`) quanto formato plano
  const clientsObj = asRecord(raw.clients);
  const freeQuotasObj = asRecord(raw.free_quotas);
  const imgObj = asRecord(freeQuotasObj.image);
  const appObj = asRecord(freeQuotasObj.app);
  const pixObj = asRecord(freeQuotasObj.pix);
  const pricesRaw = asRecord(raw.pricing ?? raw.prices);

  const maxClients = asNum(clientsObj.max ?? raw.max_clients, isTrial ? 5 : 100);
  const activeClients = asNum(clientsObj.active ?? raw.active_clients_count, 0);
  const remainingSlots = asNum(
    clientsObj.remaining ?? raw.remaining_slots,
    Math.max(0, maxClients - activeClients),
  );

  const freeImgTotal = asNum(imgObj.total ?? raw.free_image_quota_total, isTrial ? 0 : 1);
  const freeImgUsed = asNum(imgObj.used ?? raw.free_image_quota_used, 0);
  const freeImgRemaining = asNum(
    imgObj.remaining ?? raw.free_image_remaining,
    Math.max(0, freeImgTotal - freeImgUsed),
  );

  const freeAppTotal = asNum(appObj.total ?? raw.free_app_quota_total, isTrial ? 0 : 1);
  const freeAppUsed = asNum(appObj.used ?? raw.free_app_quota_used, 0);
  const freeAppRemaining = asNum(
    appObj.remaining ?? raw.free_app_remaining,
    Math.max(0, freeAppTotal - freeAppUsed),
  );

  const freePixTotal = asNum(pixObj.total ?? raw.free_pix_quota_total, isTrial ? 0 : 1);
  const freePixUsed = asNum(pixObj.used ?? raw.free_pix_quota_used, 0);
  const freePixRemaining = asNum(
    pixObj.remaining ?? raw.free_pix_remaining,
    Math.max(0, freePixTotal - freePixUsed),
  );

  const aiObj = asRecord(raw.ai);
  const aiNormalized = normalizePartnerAiQuota({
    ...aiObj,
    monthly_price_brl: aiObj.monthly_price_brl ?? pricesRaw.ai_monthly_price_brl ?? 50,
  });

  return {
    tenant_id: typeof raw.tenant_id === 'string' ? raw.tenant_id : undefined,
    billing_mode: billingMode,
    is_trial: isTrial,
    plan_name: typeof raw.plan_name === 'string' ? raw.plan_name : undefined,
    plan_price_brl: asNum(raw.plan_price_brl, isTrial ? 0 : 100),
    max_clients: maxClients,
    active_clients_count: activeClients,
    remaining_slots: remainingSlots,
    plan_activated_at: typeof raw.plan_activated_at === 'string' ? raw.plan_activated_at : null,
    plan_expires_at: typeof raw.plan_expires_at === 'string' ? raw.plan_expires_at : null,
    change_credits: asNum(raw.change_credits, 0),
    free_image_quota_total: freeImgTotal,
    free_image_quota_used: freeImgUsed,
    free_image_remaining: freeImgRemaining,
    free_app_quota_total: freeAppTotal,
    free_app_quota_used: freeAppUsed,
    free_app_remaining: freeAppRemaining,
    free_pix_quota_total: freePixTotal,
    free_pix_quota_used: freePixUsed,
    free_pix_remaining: freePixRemaining,
    charge_first_pix_activation:
      raw.charge_first_pix_activation === true || pricesRaw.charge_first_pix_activation === true,
    ai: aiNormalized,
    prices:
      Object.keys(pricesRaw).length > 0
        ? {
            base_plan_price_brl: asNum(pricesRaw.base_plan_price_brl, 100),
            single_change_price_brl: asNum(pricesRaw.single_change_price_brl, 20),
            pack_3_changes_price_brl: asNum(pricesRaw.pack_3_changes_price_brl, 50),
            pack_6_changes_price_brl: asNum(pricesRaw.pack_6_changes_price_brl, 90),
            ai_monthly_price_brl: asNum(pricesRaw.ai_monthly_price_brl, 50),
            extra_100_clients_price_brl: asNum(pricesRaw.extra_100_clients_price_brl, 50),
            ai_free_days: asNum(pricesRaw.ai_free_days, 7),
          }
        : undefined,
    recent_ledger: Array.isArray(raw.recent_ledger)
      ? (raw.recent_ledger as QuotaLedgerEntry[])
      : undefined,
    pending_orders: Array.isArray(raw.pending_orders)
      ? (raw.pending_orders as ResellerUpgradeOrder[])
      : undefined,
  };
}

export function normalizeMasterAiMetrics(rawInput: unknown): MasterAiMetrics {
  const raw = asRecord(rawInput);
  const byModeRaw = Array.isArray(raw.by_mode) ? raw.by_mode : [];
  return {
    total_calls: asNum(raw.total_calls, 0),
    success_calls: asNum(raw.successful_calls ?? raw.success_calls, asNum(raw.total_calls, 0)),
    failed_calls: asNum(raw.failed_calls, 0),
    total_registrations: asNum(
      raw.total_ai_registrations ??
        raw.total_registrations ??
        raw.total_extracted_customers ??
        raw.extracted_count,
      0,
    ),
    total_prompt_tokens: asNum(raw.total_prompt_tokens ?? raw.prompt_tokens, 0),
    total_completion_tokens: asNum(raw.total_completion_tokens ?? raw.completion_tokens, 0),
    total_tokens: asNum(raw.total_tokens, 0),
    estimated_cost_brl: asNum(raw.total_estimated_cost_brl ?? raw.estimated_cost_brl, 0),
    by_mode: byModeRaw.map((item) => {
      const m = asRecord(item);
      return {
        input_mode: String(m.input_mode ?? ''),
        calls: asNum(m.calls_count ?? m.calls, 0),
        extracted_count: asNum(m.extracted_count, 0),
        total_tokens: asNum(m.total_tokens, 0),
        estimated_cost_brl: asNum(m.estimated_cost_brl, 0),
      };
    }),
    recent_logs: Array.isArray(raw.recent_logs)
      ? (raw.recent_logs as MasterAiMetrics['recent_logs'])
      : [],
  };
}

export function normalizeUpgradeOrder(rawInput: unknown): ResellerUpgradeOrder {
  const raw = asRecord(rawInput);
  return {
    ...(raw as unknown as ResellerUpgradeOrder),
    id: String(raw.id ?? ''),
    tenant_id: String(raw.tenant_id ?? ''),
    reseller_name:
      typeof (raw.reseller_name ?? raw.tenant_name ?? raw.brand_name) === 'string'
        ? String(raw.reseller_name ?? raw.tenant_name ?? raw.brand_name)
        : undefined,
    reseller_slug:
      typeof (raw.reseller_slug ?? raw.tenant_slug) === 'string'
        ? String(raw.reseller_slug ?? raw.tenant_slug)
        : undefined,
    base_amount_brl: asNum(raw.base_amount_brl, 0),
    unique_cents: asNum(raw.unique_cents, 0),
    amount_brl: asNum(raw.amount_brl, 0),
  };
}

export function normalizeMonetizationSettings(rawInput: unknown): MonetizationSettings {
  const raw = asRecord(rawInput);
  const settings = asRecord(raw.settings ?? raw);
  const providerRaw = String(settings.ai_provider ?? 'openai').toLowerCase();
  const aiProvider: AiProvider = providerRaw === 'openrouter' ? 'openrouter' : 'openai';
  return {
    trial_duration_hours: asNum(settings.trial_duration_hours, 2),
    trial_max_clients: asNum(settings.trial_max_clients, 5),
    trial_ai_demo_limit: asNum(settings.trial_ai_demo_limit, 3),
    base_plan_price_brl: asNum(settings.base_plan_price_brl, 100),
    base_plan_max_clients: asNum(settings.base_plan_max_clients, 100),
    extra_100_clients_price_brl: asNum(settings.extra_100_clients_price_brl, 50),
    single_change_price_brl: asNum(settings.single_change_price_brl, 20),
    pack_3_changes_price_brl: asNum(settings.pack_3_changes_price_brl, 50),
    pack_6_changes_price_brl: asNum(settings.pack_6_changes_price_brl, 90),
    ai_free_days: asNum(settings.ai_free_days, 7),
    ai_monthly_price_brl: asNum(settings.ai_monthly_price_brl, 50),
    ai_free_period_cap: asNum(settings.ai_free_period_cap, 150),
    ai_monthly_cap: asNum(settings.ai_monthly_cap, 300),
    charge_first_pix_activation:
      settings.charge_first_pix_activation === true || settings.charge_first_pix_activation === 1,
    free_tv_messages_enabled:
      settings.free_tv_messages_enabled !== false && settings.free_tv_messages_enabled !== 0,
    free_remote_lock_enabled:
      settings.free_remote_lock_enabled !== false && settings.free_remote_lock_enabled !== 0,
    free_cleaner_enabled:
      settings.free_cleaner_enabled !== false && settings.free_cleaner_enabled !== 0,
    master_pix_key: String(settings.master_pix_key ?? ''),
    master_pix_key_type: ((settings.master_pix_key_type as PixKeyType) || 'PHONE'),
    master_pix_merchant_name: String(settings.master_pix_merchant_name ?? 'NEWLAUNCHER'),
    master_pix_merchant_city: String(settings.master_pix_merchant_city ?? 'SAO PAULO'),
    master_pix_webhook_token:
      typeof settings.master_pix_webhook_token === 'string'
        ? settings.master_pix_webhook_token
        : undefined,
    master_pix_webhook_url:
      typeof (settings.master_pix_webhook_url ?? raw.webhook_url) === 'string'
        ? String(settings.master_pix_webhook_url ?? raw.webhook_url)
        : undefined,
    master_pix_webhook_url_with_token:
      typeof (settings.master_pix_webhook_url_with_token ?? raw.webhook_url_with_token) === 'string'
        ? String(settings.master_pix_webhook_url_with_token ?? raw.webhook_url_with_token)
        : undefined,
    ai_provider: aiProvider,
    ai_model: String(
      settings.ai_model ?? (aiProvider === 'openrouter' ? 'openai/gpt-6-luna' : 'gpt-6-luna'),
    ),
    ai_api_key_configured:
      settings.ai_api_key_configured === true || Boolean(settings.ai_api_key_mask),
    ai_api_key_mask: typeof settings.ai_api_key_mask === 'string' ? settings.ai_api_key_mask : null,
    ai_estimated_brl_per_1k_tokens: asNum(settings.ai_estimated_brl_per_1k_tokens, 0.02),
    downloader_short_code:
      typeof settings.downloader_short_code === 'string' && settings.downloader_short_code.trim()
        ? settings.downloader_short_code.trim()
        : null,
    firevpn_downloader_code:
      typeof settings.firevpn_downloader_code === 'string' &&
      settings.firevpn_downloader_code.trim()
        ? settings.firevpn_downloader_code.trim()
        : null,
    metrics:
      raw.ai_metrics || raw.metrics
        ? normalizeMasterAiMetrics(raw.ai_metrics ?? raw.metrics)
        : undefined,
  };
}

export function normalizeLicense(rawInput: unknown): LicenseItem {
  const raw = asRecord(rawInput);
  const rawEnts = Array.isArray(raw.entitlements) ? raw.entitlements : [];
  const entitlements: LicenseEntitlement[] = rawEnts.map((item) => {
    const e = asRecord(item);
    return {
      ...(e as unknown as LicenseEntitlement),
      application_name: (e.application_name ?? e.app_name) as string | undefined,
      app_name: (e.app_name ?? e.application_name) as string | undefined,
      is_primary_tv: e.is_primary_tv === true || e.is_primary_tv === 1,
      vpn_authorized: e.vpn_authorized === true || e.vpn_authorized === 1,
    };
  });

  return {
    ...(raw as unknown as LicenseItem),
    offline_grace_hours: asNum(raw.offline_grace_hours, 72),
    entitlements,
  };
}

export function normalizeAppVersion(rawInput: unknown): ApplicationVersion {
  const raw = asRecord(rawInput);
  const abis = parseJsonSafe<string[]>(
    (raw.supported_abis ?? raw.supported_abis_json) as string | string[] | undefined,
    [],
  );
  const perms = parseJsonSafe<string[]>(
    (raw.permissions ?? raw.permissions_json) as string | string[] | undefined,
    [],
  );
  const risk = parseJsonSafe<Record<string, unknown>>(
    (raw.risk_report ?? raw.risk_report_json) as string | Record<string, unknown> | undefined,
    {},
  );
  const downloadUrl = resolveSignedUrl(raw.signed_download_url ?? raw.download_url) ?? undefined;

  return {
    ...(raw as unknown as ApplicationVersion),
    supported_abis: abis,
    supported_abis_json: abis,
    permissions: perms,
    permissions_json: perms,
    risk_report: risk,
    risk_report_json: risk,
    download_url: downloadUrl,
    signed_download_url: downloadUrl,
  };
}

function extractDiagnosticEndpoints(raw: Record<string, unknown>): string[] {
  const collect = (items: unknown[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const clean = String(item ?? '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  };

  if (Array.isArray(raw.diagnostic_endpoints)) {
    return collect(raw.diagnostic_endpoints);
  }
  if (typeof raw.diagnostic_endpoints === 'string' && raw.diagnostic_endpoints.trim()) {
    const parsed = parseJsonSafe<string[]>(raw.diagnostic_endpoints, []);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return collect(parsed);
    }
    return collect(raw.diagnostic_endpoints.split(/[\r\n,]+/));
  }
  if (raw.diagnostic_endpoints_json !== undefined) {
    const parsed = parseJsonSafe<string[]>(
      raw.diagnostic_endpoints_json as string | string[] | undefined,
      [],
    );
    if (Array.isArray(parsed) && parsed.length > 0) {
      return collect(parsed);
    }
  }
  const techProfile = parseJsonSafe<Record<string, unknown>>(
    (raw.technical_profile ?? raw.technical_profile_json) as
      | string
      | Record<string, unknown>
      | undefined,
    {},
  );
  if (Array.isArray(techProfile.diagnostic_endpoints)) {
    return collect(techProfile.diagnostic_endpoints);
  }
  return [];
}

export function normalizeApplication(rawInput: unknown): ApplicationItem {
  const raw = asRecord(rawInput);
  const versions = Array.isArray(raw.versions) ? raw.versions.map(normalizeAppVersion) : [];
  const diagnosticEndpoints = extractDiagnosticEndpoints(raw);
  return {
    ...(raw as unknown as ApplicationItem),
    is_commercial: raw.is_commercial === true || raw.is_commercial === 1,
    requires_extra_license: raw.requires_extra_license === true || raw.requires_extra_license === 1,
    default_vpn_eligible: raw.default_vpn_eligible === true || raw.default_vpn_eligible === 1,
    diagnostic_endpoints: diagnosticEndpoints,
    versions,
  };
}

class NewLauncherApiClient {
  private refreshPromise: Promise<boolean> | null = null;
  private listeners = new Set<SessionListener>();

  public getBaseUrl(): string {
    return resolveApiBaseUrl();
  }

  public onSessionChange(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifySession(user: AuthUser | null): void {
    for (const listener of this.listeners) {
      listener(user);
    }
  }

  public getAccessToken(): string | null {
    try {
      return sessionStorage.getItem(STORAGE_ACCESS_KEY);
    } catch {
      return null;
    }
  }

  public getRefreshToken(): string | null {
    try {
      return sessionStorage.getItem(STORAGE_REFRESH_KEY);
    } catch {
      return null;
    }
  }

  public getStoredUser(): AuthUser | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_USER_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  }

  public saveSession(tokens: SessionTokens): void {
    try {
      sessionStorage.setItem(STORAGE_ACCESS_KEY, tokens.accessToken);
      sessionStorage.setItem(STORAGE_REFRESH_KEY, tokens.refreshToken);
      if (tokens.user) {
        sessionStorage.setItem(STORAGE_USER_KEY, JSON.stringify(tokens.user));
      }
    } catch {
      // ignora restrição de storage em ambientes isolados
    }
    if (tokens.user) {
      this.notifySession(tokens.user);
    }
  }

  public clearSession(): void {
    try {
      sessionStorage.removeItem(STORAGE_ACCESS_KEY);
      sessionStorage.removeItem(STORAGE_REFRESH_KEY);
      sessionStorage.removeItem(STORAGE_USER_KEY);
    } catch {
      // ignora
    }
    this.notifySession(null);
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
  ): string {
    const base = this.getBaseUrl();
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const full = `${base}${normalizedPath}`;
    if (!query) return full;

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value));
      }
    }
    const qs = params.toString();
    return qs ? `${full}?${qs}` : full;
  }

  private async tryRefreshToken(): Promise<boolean> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const refreshToken = this.getRefreshToken();
      if (!refreshToken) return false;

      try {
        const res = await fetch(this.buildUrl('/api/v1/auth/refresh'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });

        if (!res.ok) {
          this.clearSession();
          return false;
        }

        const body = (await res.json()) as ApiSuccessEnvelope<{
          access_token: string;
          refresh_token: string;
          user?: AuthUser;
        }>;

        if (!body?.success || !body.data?.access_token || !body.data?.refresh_token) {
          this.clearSession();
          return false;
        }

        this.saveSession({
          accessToken: body.data.access_token,
          refreshToken: body.data.refresh_token,
          user: body.data.user ?? this.getStoredUser() ?? undefined,
        });
        return true;
      } catch {
        this.clearSession();
        return false;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  public async request<T>(
    path: string,
    options: {
      method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
      body?: unknown;
      query?: Record<string, string | number | boolean | undefined | null>;
      skipAuth?: boolean;
      retryOn401?: boolean;
      isFormData?: boolean;
    } = {},
  ): Promise<T> {
    const {
      method = 'GET',
      body,
      query,
      skipAuth = false,
      retryOn401 = true,
      isFormData = false,
    } = options;

    const headers: Record<string, string> = {};
    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    if (!skipAuth) {
      const token = this.getAccessToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    let response: Response;
    try {
      response = await fetch(this.buildUrl(path, query), {
        method,
        headers,
        body:
          body === undefined
            ? undefined
            : isFormData
              ? (body as FormData)
              : JSON.stringify(body),
      });
    } catch {
      throw new ApiClientError(
        'Não foi possível conectar ao servidor agora. Verifique sua internet e tente novamente.',
        0,
        'NETWORK_UNREACHABLE',
      );
    }

    if (response.status === 401 && !skipAuth && retryOn401 && this.getRefreshToken()) {
      const refreshed = await this.tryRefreshToken();
      if (refreshed) {
        return this.request<T>(path, { ...options, retryOn401: false });
      }
    }

    let parsed: ApiSuccessEnvelope<T> | ApiErrorEnvelope | null = null;
    try {
      parsed = (await response.json()) as ApiSuccessEnvelope<T> | ApiErrorEnvelope;
    } catch {
      parsed = null;
    }

    if (!response.ok || (parsed && parsed.success === false)) {
      const errObj = parsed && 'error' in parsed ? parsed.error : undefined;
      const fallbackMessage =
        response.status === 401
          ? 'Sessão expirada ou credenciais inválidas. Faça login novamente.'
          : response.status === 402
            ? 'Cota esgotada ou recurso pago. Recarregue seus créditos ou libere o recurso via PIX.'
            : response.status === 403
              ? 'Você não possui permissão para executar esta operação.'
              : response.status === 404
                ? 'Recurso não encontrado ou inacessível neste ambiente.'
                : response.status === 422
                  ? 'Operação bloqueada pelas regras de segurança ou validação.'
                  : response.status === 423
                    ? 'Conta temporariamente bloqueada após múltiplas tentativas inválidas.'
                    : response.status === 429
                      ? 'Muitas tentativas seguidas. Aguarde alguns instantes antes de tentar novamente.'
                      : response.status === 503
                        ? 'Este recurso está temporariamente sendo ativado ou em manutenção. Tente novamente em instantes.'
                        : 'Não foi possível concluir esta ação agora. Tente novamente em alguns instantes.';

      throw new ApiClientError(
        errObj?.message || fallbackMessage,
        response.status,
        errObj?.code || `HTTP_${response.status}`,
        errObj?.details,
      );
    }

    if (parsed && parsed.success === true) {
      return parsed.data;
    }

    return parsed as unknown as T;
  }

  // ===================== SAÚDE =====================
  public health(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/api/v1/health', { skipAuth: true });
  }

  // ===================== AUTH & MFA =====================
  public async login(payload: {
    email: string;
    password: string;
    totp_code?: string;
  }): Promise<LoginResponseData> {
    const data = await this.request<LoginResponseData>('/api/v1/auth/login', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    if (data.access_token && data.refresh_token) {
      this.saveSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: data.user,
      });
    }
    return data;
  }

  public async registerPartner(payload: RegisterPartnerPayload): Promise<RegisterPartnerResponseData> {
    const data = await this.request<RegisterPartnerResponseData>('/api/v1/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    if (data.access_token && data.refresh_token) {
      this.saveSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: data.user,
      });
    }
    return data;
  }

  public async me(): Promise<AuthUser> {
    const user = await this.request<AuthUser>('/api/v1/auth/me');
    const access = this.getAccessToken();
    const refresh = this.getRefreshToken();
    if (access && refresh) {
      this.saveSession({ accessToken: access, refreshToken: refresh, user });
    }
    return user;
  }

  public async logout(): Promise<void> {
    try {
      const refreshToken = this.getRefreshToken();
      await this.request('/api/v1/auth/logout', {
        method: 'POST',
        body: refreshToken ? { refresh_token: refreshToken } : {},
        retryOn401: false,
      });
    } catch {
      // garante encerramento local mesmo se o servidor não responder
    } finally {
      this.clearSession();
    }
  }

  public async setupMfa(): Promise<MfaSetupResponse> {
    const raw = await this.request<Record<string, unknown>>('/api/v1/auth/mfa/setup', {
      method: 'POST',
    });
    const uri = String(raw.otpauth_uri ?? raw.otpauth_url ?? '');
    return {
      secret: String(raw.secret ?? ''),
      otpauth_uri: uri,
      otpauth_url: uri,
    };
  }

  public verifyMfa(totp_code: string): Promise<{ mfa_enabled: boolean }> {
    return this.request<{ mfa_enabled: boolean }>('/api/v1/auth/mfa/verify', {
      method: 'POST',
      body: { totp_code },
    });
  }

  // ===================== MASTER (`/api/v1/master/*`) =====================
  public async getMasterOverview(): Promise<MasterOverview> {
    const raw = asRecord(await this.request<Record<string, unknown>>('/api/v1/master/overview'));
    const devices = asRecord(raw.devices);
    const bandwidth = asRecord(raw.bandwidth);
    const vpnCap = asRecord(raw.vpn_capacity);
    const business = asRecord(raw.business);
    const ops = asRecord(raw.operations);

    const measuredRx = asNum(bandwidth.measured_vpn_rx_bytes ?? raw.measured_vpn_rx_bytes, 0);
    const measuredTx = asNum(bandwidth.measured_vpn_tx_bytes ?? raw.measured_vpn_tx_bytes, 0);
    const measuredTotal = asNum(
      bandwidth.measured_vpn_total_bytes ?? raw.measured_vpn_total_bytes,
      measuredRx + measuredTx,
    );
    const capTotal = asNum(
      vpnCap.nominal_capacity_devices ?? raw.vpn_capacity_total_devices,
      0,
    );
    const capUsed = asNum(
      vpnCap.active_vpn_devices ?? raw.vpn_capacity_used_devices ?? devices.vpn_active ?? raw.vpn_active_count,
      0,
    );

    return {
      devices_total: asNum(devices.total ?? raw.devices_total ?? raw.total_devices, 0),
      devices_online: asNum(devices.online ?? raw.devices_online ?? raw.online_devices, 0),
      devices_playing: asNum(devices.playing ?? raw.devices_playing ?? raw.playing_devices, 0),
      devices_offline: asNum(devices.offline ?? raw.devices_offline ?? raw.offline_devices, 0),
      devices_pending: asNum(devices.pending ?? raw.devices_pending ?? raw.pending_devices, 0),
      devices_blocked: asNum(devices.blocked ?? raw.devices_blocked ?? raw.blocked_devices, 0),
      direct_connections_count: asNum(
        devices.direct_active ?? raw.direct_connections_count ?? raw.direct_count,
        0,
      ),
      vpn_active_count: asNum(devices.vpn_active ?? raw.vpn_active_count ?? raw.vpn_count, 0),
      measured_vpn_rx_bytes: measuredRx,
      measured_vpn_tx_bytes: measuredTx,
      measured_vpn_total_bytes: measuredTotal,
      estimated_saved_bytes: asNum(bandwidth.estimated_saved_bytes ?? raw.estimated_saved_bytes, 0),
      is_estimate_saved: (bandwidth.is_estimate_saved ?? raw.is_estimate_saved) !== false,
      estimated_saved_label:
        typeof bandwidth.estimated_saved_label === 'string'
          ? bandwidth.estimated_saved_label
          : undefined,
      period_month: asOptionalNonEmptyString(bandwidth.period_month ?? raw.period_month),
      period_scope: normalizePeriodScope(bandwidth.period_scope ?? raw.period_scope),
      vpn_capacity_total_devices: capTotal,
      vpn_capacity_used_devices: capUsed,
      vpn_capacity_available_devices: asNum(
        vpnCap.available_capacity_devices ?? raw.vpn_capacity_available_devices,
        Math.max(0, capTotal - capUsed),
      ),
      resellers_total: asNum(business.total_resellers ?? raw.resellers_total ?? raw.total_resellers, 0),
      resellers_active: asNum(business.active_resellers ?? raw.resellers_active ?? raw.active_resellers, 0),
      licenses_active: asNum(business.active_licenses ?? raw.licenses_active ?? raw.active_licenses, 0),
      revenue_cents: asNum(business.estimated_revenue_cents ?? raw.revenue_cents, 0),
      updates_pending: asNum(ops.pending_updates ?? raw.updates_pending, 0),
      installation_failures: asNum(ops.failed_installations ?? raw.installation_failures, 0),
      alerts_open: asNum(ops.open_alerts ?? raw.alerts_open, 0),
      alerts_critical: asNum(ops.critical_alerts ?? raw.alerts_critical, 0),
    };
  }

  public async getMasterResellers(): Promise<ResellerItem[]> {
    const res = await this.request<unknown>('/api/v1/master/resellers');
    return extractList<unknown>(res, ['resellers', 'items']).map(normalizeReseller);
  }

  public async createMasterReseller(payload: CreateResellerPayload): Promise<ResellerItem> {
    const res = await this.request<unknown>('/api/v1/master/resellers', {
      method: 'POST',
      body: payload,
    });
    return normalizeReseller(res);
  }

  public async updateMasterReseller(
    id: string,
    payload: UpdateResellerPayload,
  ): Promise<ResellerItem> {
    const res = await this.request<unknown>(`/api/v1/master/resellers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    });
    return normalizeReseller(res);
  }

  public async grantMasterCredits(payload: {
    tenant_id: string;
    amount: number;
    idempotency_key: string;
    notes?: string;
    justification?: string;
  }): Promise<CreditTransaction> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/credits/grant', {
        method: 'POST',
        body: payload,
      }),
    );
    const tx = asRecord(raw.transaction ?? raw);
    return {
      ...(tx as unknown as CreditTransaction),
      balance_before: asNum(tx.balance_before, 0),
      balance_after: asNum(tx.balance_after ?? raw.credit_balance, 0),
    };
  }

  public async getMasterVpnServers(): Promise<VpnServerItem[]> {
    const res = await this.request<unknown>('/api/v1/master/vpn-servers');
    return extractList<VpnServerItem>(res, ['servers', 'vpn_servers', 'items']);
  }

  public async createMasterVpnServer(payload: {
    name: string;
    provider: string;
    region: string;
    city: string;
    endpoint_host: string;
    wg_port: number;
    public_key: string;
    subnet_cidr: string;
    nominal_capacity_devices: number;
    measured_capacity_mbps: number;
    monthly_traffic_limit_gb: number;
    operational_limit_percent: number;
    priority: number;
    enabled: boolean;
  }): Promise<VpnServerItem & { agent_key?: string }> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/vpn-servers', {
        method: 'POST',
        body: payload,
      }),
    );
    const serverSource =
      raw.server && typeof raw.server === 'object' ? asRecord(raw.server) : raw;
    const server = serverSource as unknown as VpnServerItem;
    const agentKey =
      typeof raw.agent_key === 'string' && raw.agent_key.trim()
        ? raw.agent_key.trim()
        : typeof serverSource.agent_key === 'string' && serverSource.agent_key.trim()
          ? serverSource.agent_key.trim()
          : undefined;
    return agentKey ? { ...server, agent_key: agentKey } : { ...server };
  }

  public updateMasterVpnServer(
    id: string,
    payload: Partial<VpnServerItem> & {
      endpoint_host?: string;
      wg_port?: number;
      public_key?: string;
      subnet_cidr?: string;
      justification?: string;
    },
  ): Promise<VpnServerItem> {
    return this.request<VpnServerItem>(`/api/v1/master/vpn-servers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    });
  }

  public async rotateMasterVpnServerKey(
    id: string,
  ): Promise<{ id: string; name: string; agent_key: string }> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/master/vpn-servers/${encodeURIComponent(id)}/rotate-key`,
        {
          method: 'POST',
          body: {},
        },
      ),
    );
    return {
      id: String(raw.id ?? id),
      name: String(raw.name ?? ''),
      agent_key: String(raw.agent_key ?? ''),
    };
  }

  public async getMasterProtectedApps(): Promise<ProtectedApplicationItem[]> {
    const res = await this.request<unknown>('/api/v1/master/protected-apps');
    return extractList<ProtectedApplicationItem>(res, ['protected_apps', 'apps', 'items']);
  }

  public addMasterProtectedApp(payload: {
    package_name: string;
    display_name: string;
    category: string;
    reason: string;
  }): Promise<ProtectedApplicationItem> {
    return this.request<ProtectedApplicationItem>('/api/v1/master/protected-apps', {
      method: 'POST',
      body: payload,
    });
  }

  public async getMasterApplications(): Promise<ApplicationItem[]> {
    const res = await this.request<unknown>('/api/v1/master/applications');
    return extractList<unknown>(res, ['applications', 'items']).map(normalizeApplication);
  }

  public async updateMasterApplication(
    appId: string,
    payload: {
      name?: string;
      default_vpn_eligible?: boolean;
      diagnostic_endpoints?: string[];
    },
  ): Promise<ApplicationItem & { synced_policies_count?: number }> {
    const res = await this.request<Record<string, unknown>>(
      `/api/v1/master/applications/${encodeURIComponent(appId)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
    const raw = asRecord(res);
    const appSource =
      raw.application && typeof raw.application === 'object' ? raw.application : raw;
    const normalized = normalizeApplication(appSource);
    const syncedCount =
      raw.synced_policies_count !== undefined ? asNum(raw.synced_policies_count, 0) : undefined;
    return syncedCount !== undefined
      ? { ...normalized, synced_policies_count: syncedCount }
      : normalized;
  }

  public async testMasterApplicationEndpoint(
    endpoint: string,
  ): Promise<EndpointProbeTestResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/applications/test-endpoint', {
        method: 'POST',
        body: { endpoint },
      }),
    );
    return {
      endpoint: String(raw.endpoint ?? endpoint),
      normalized_url: String(raw.normalized_url ?? raw.endpoint ?? endpoint),
      reachable: raw.reachable === true,
      http_status_code:
        typeof raw.http_status_code === 'number' && Number.isFinite(raw.http_status_code)
          ? raw.http_status_code
          : null,
      latency_ms:
        typeof raw.latency_ms === 'number' && Number.isFinite(raw.latency_ms)
          ? raw.latency_ms
          : null,
      error_code: typeof raw.error_code === 'string' ? raw.error_code : null,
      message: String(
        raw.message ??
          (raw.reachable === true
            ? 'Servidor respondeu normalmente pela VPS.'
            : 'Não foi possível alcançar o servidor informado.'),
      ),
    };
  }

  public async uploadMasterApplicationVersion(
    applicationId: string,
    payload: {
      file: File;
      version_code: number;
      version_name: string;
      channel: 'TEST' | 'PRODUCTION';
      rollout_percent: number;
    },
  ): Promise<ApplicationVersion> {
    const form = new FormData();
    form.append('file', payload.file);
    form.append('version_code', String(payload.version_code));
    form.append('version_name', payload.version_name);
    form.append('channel', payload.channel);
    form.append('rollout_percent', String(payload.rollout_percent));
    const res = await this.request<unknown>(
      `/api/v1/master/applications/${encodeURIComponent(applicationId)}/versions`,
      {
        method: 'POST',
        body: form,
        isFormData: true,
      },
    );
    return normalizeAppVersion(res);
  }

  public async quickUploadMasterApplication(payload: {
    file: File;
    name?: string;
    vpn_eligible?: boolean;
    changelog?: string;
    set_as_default_tv?: boolean;
    diagnostic_endpoints?: string[];
  }): Promise<{ application: ApplicationItem; version: ApplicationVersion; download_url?: string }> {
    const form = new FormData();
    form.append('file', payload.file);
    if (payload.name?.trim()) form.append('name', payload.name.trim());
    form.append('vpn_eligible', String(Boolean(payload.vpn_eligible)));
    if (payload.changelog?.trim()) form.append('changelog', payload.changelog.trim());
    if (payload.set_as_default_tv !== undefined) {
      form.append('set_as_default_tv', String(payload.set_as_default_tv));
    }
    if (payload.diagnostic_endpoints && payload.diagnostic_endpoints.length > 0) {
      form.append('diagnostic_endpoints', JSON.stringify(payload.diagnostic_endpoints));
    }
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/applications/quick-upload', {
        method: 'POST',
        body: form,
        isFormData: true,
      }),
    );
    return {
      application: normalizeApplication(raw.application ?? raw),
      version: normalizeAppVersion(raw.version ?? raw),
      download_url: resolveSignedUrl(raw.download_url) ?? undefined,
    };
  }

  public async getMasterDevices(
    filters?: Record<string, string | undefined>,
  ): Promise<DeviceItem[]> {
    const res = await this.request<unknown>('/api/v1/master/devices', { query: filters });
    return extractList<unknown>(res, ['devices', 'items']).map(normalizeDevice);
  }

  public lockMasterDevice(deviceId: string, lock_message: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/master/devices/${encodeURIComponent(deviceId)}/lock`, {
      method: 'POST',
      body: { message: lock_message, lock_message },
    });
  }

  public unlockMasterDevice(deviceId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/master/devices/${encodeURIComponent(deviceId)}/unlock`, {
      method: 'POST',
      body: {},
    });
  }

  public async getMasterDeviceCleanHistory(deviceId: string): Promise<DeviceCleanHistoryResponse> {
    const res = await this.request<unknown>(
      `/api/v1/master/devices/${encodeURIComponent(deviceId)}/clean-history`,
    );
    return normalizeCleanHistory(res, deviceId);
  }

  public sendMasterDeviceCommand(
    deviceId: string,
    payload: { command_type: string; payload?: Record<string, unknown> },
  ): Promise<RemoteActionResponse & { id: string; nonce: string; status: string; expires_at?: string }> {
    return this.request(`/api/v1/master/devices/${encodeURIComponent(deviceId)}/commands`, {
      method: 'POST',
      body: payload,
    });
  }

  public async getMasterAlerts(status?: string): Promise<AlertItem[]> {
    const res = await this.request<unknown>('/api/v1/master/alerts', {
      query: status ? { status } : undefined,
    });
    return extractList<AlertItem>(res, ['alerts', 'items']);
  }

  public updateMasterAlert(
    id: string,
    status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED',
  ): Promise<AlertItem> {
    return this.request<AlertItem>(`/api/v1/master/alerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { status },
    });
  }

  public async getMasterAuditLogs(): Promise<AuditLogItem[]> {
    const res = await this.request<unknown>('/api/v1/master/audit-logs');
    return extractList<AuditLogItem>(res, ['audit_logs', 'logs', 'items']);
  }

  public async getMasterSecurityEvents(): Promise<SecurityEventItem[]> {
    const res = await this.request<unknown>('/api/v1/master/security-events');
    return extractList<SecurityEventItem>(res, ['security_events', 'events', 'items']);
  }

  public async getMasterBandwidthMetrics(): Promise<BandwidthMetricsResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/metrics/bandwidth'),
    );
    const byServer: BandwidthMetricsResponse['by_server'] = Array.isArray(raw.by_server)
      ? raw.by_server.map((item) => {
          const rec = asRecord(item);
          const enabled = asOptionalBool(rec.enabled);
          const monthlyUsedGb = asOptionalNum(rec.monthly_traffic_used_gb);
          const monthlyLimitGb = asOptionalNum(rec.monthly_traffic_limit_gb);
          const operationalLimitPct = asOptionalNum(rec.operational_limit_percent);
          const vpnSessionsCount = asOptionalNum(rec.vpn_sessions_count);
          return {
            ...(rec as unknown as BandwidthMetricsResponse['by_server'][number]),
            vpn_server_id: String(rec.vpn_server_id ?? ''),
            server_name: asOptionalNonEmptyString(rec.server_name),
            city: asOptionalNonEmptyString(rec.city),
            health_status: asOptionalNonEmptyString(rec.health_status),
            ...(enabled !== undefined ? { enabled } : {}),
            ...(monthlyUsedGb !== undefined ? { monthly_traffic_used_gb: monthlyUsedGb } : {}),
            ...(monthlyLimitGb !== undefined ? { monthly_traffic_limit_gb: monthlyLimitGb } : {}),
            ...(operationalLimitPct !== undefined
              ? { operational_limit_percent: operationalLimitPct }
              : {}),
            measured_vpn_rx_bytes: asNum(rec.measured_vpn_rx_bytes, 0),
            measured_vpn_tx_bytes: asNum(rec.measured_vpn_tx_bytes, 0),
            ...(vpnSessionsCount !== undefined ? { vpn_sessions_count: vpnSessionsCount } : {}),
            estimated_saved_bytes: asNum(rec.estimated_saved_bytes, 0),
            is_estimate_saved: rec.is_estimate_saved !== false,
          };
        })
      : [];
    const byReseller = Array.isArray(raw.by_reseller)
      ? (raw.by_reseller as BandwidthMetricsResponse['by_reseller'])
      : [];
    const byDevice = Array.isArray(raw.by_device)
      ? (raw.by_device as BandwidthMetricsResponse['by_device'])
      : [];

    const sourceList = byReseller.length > 0 ? byReseller : byServer;
    const sumRx = sourceList.reduce((acc, item) => acc + asNum(item.measured_vpn_rx_bytes, 0), 0);
    const sumTx = sourceList.reduce((acc, item) => acc + asNum(item.measured_vpn_tx_bytes, 0), 0);
    const sumSaved = sourceList.reduce((acc, item) => acc + asNum(item.estimated_saved_bytes, 0), 0);
    const sumDirect = byReseller.reduce((acc, item) => acc + asNum(item.direct_sessions_count, 0), 0);
    const sumVpn = sourceList.reduce((acc, item) => acc + asNum(item.vpn_sessions_count, 0), 0);

    const measuredRx = asNum(raw.measured_vpn_rx_bytes, sumRx);
    const measuredTx = asNum(raw.measured_vpn_tx_bytes, sumTx);

    return {
      period_month: asOptionalNonEmptyString(raw.period_month),
      period_scope: normalizePeriodScope(raw.period_scope),
      measured_vpn_rx_bytes: measuredRx,
      measured_vpn_tx_bytes: measuredTx,
      measured_vpn_total_bytes: asNum(raw.measured_vpn_total_bytes, measuredRx + measuredTx),
      estimated_saved_bytes: asNum(raw.estimated_saved_bytes, sumSaved),
      is_estimate_saved: raw.is_estimate_saved !== false,
      estimation_disclaimer:
        typeof raw.estimation_disclaimer === 'string'
          ? raw.estimation_disclaimer
          : typeof raw.note === 'string'
            ? raw.note
            : 'Economia estimada calculada com base em sessões mantidas em conexão direta fora da VPN (valor estimado, não medido na rede do cliente).',
      direct_sessions_count: asNum(raw.direct_sessions_count, sumDirect),
      vpn_sessions_count: asNum(raw.vpn_sessions_count, sumVpn),
      by_server: byServer,
      by_reseller: byReseller,
      by_device: byDevice,
    };
  }

  public async getMasterOptionalList<T>(
    path: string,
    keys: string[],
  ): Promise<{
    items: T[];
    endpointAvailable: boolean;
  }> {
    try {
      const res = await this.request<unknown>(path);
      return { items: extractList<T>(res, keys), endpointAvailable: true };
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        return { items: [], endpointAvailable: false };
      }
      throw err;
    }
  }

  // ===================== PARTNER (`/api/v1/partner/*`) =====================
  public async getPartnerOverview(): Promise<PartnerOverview> {
    const raw = asRecord(await this.request<Record<string, unknown>>('/api/v1/partner/overview'));
    const devices = asRecord(raw.devices);
    const licenses = asRecord(raw.licenses);
    const bandwidth = asRecord(raw.bandwidth);

    const online = asNum(devices.online ?? raw.devices_online, 0);
    const playing = asNum(devices.playing ?? raw.devices_playing, 0);
    const vpnActive = asNum(devices.vpn_active ?? raw.vpn_active_count, 0);
    const measuredRx = asNum(bandwidth.measured_vpn_rx_bytes ?? raw.measured_vpn_rx_bytes, 0);
    const measuredTx = asNum(bandwidth.measured_vpn_tx_bytes ?? raw.measured_vpn_tx_bytes, 0);
    const directFallback = Math.max(0, online + playing - vpnActive);

    const rawChecklist = asRecord(raw.onboarding_checklist);
    const onboardingChecklist: PartnerOnboardingChecklist | undefined =
      Object.keys(rawChecklist).length > 0
        ? (() => {
            const hasTvApp = rawChecklist.has_tv_app === true || rawChecklist.has_tv_app === 1;
            const hasRealWhatsappAndPix =
              rawChecklist.has_real_whatsapp_and_pix === true ||
              rawChecklist.has_real_whatsapp_and_pix === 1;
            const hasFirstCustomer =
              rawChecklist.has_first_customer === true || rawChecklist.has_first_customer === 1;
            const totalSteps = asNum(rawChecklist.total_steps, 3);
            const computedCompleted =
              (hasTvApp ? 1 : 0) + (hasRealWhatsappAndPix ? 1 : 0) + (hasFirstCustomer ? 1 : 0);
            const completedCount = asNum(rawChecklist.completed_count, computedCompleted);
            const allCompleted =
              rawChecklist.all_completed === true ||
              rawChecklist.all_completed === 1 ||
              (hasTvApp && hasRealWhatsappAndPix && hasFirstCustomer);
            return {
              has_tv_app: hasTvApp,
              has_real_whatsapp_and_pix: hasRealWhatsappAndPix,
              has_first_customer: hasFirstCustomer,
              completed_count: completedCount,
              total_steps: totalSteps,
              all_completed: allCompleted,
            };
          })()
        : undefined;

    return {
      tenant_id: String(raw.tenant_id ?? ''),
      tenant_slug: typeof raw.tenant_slug === 'string' ? raw.tenant_slug : null,
      public_page_url: typeof raw.public_page_url === 'string' ? raw.public_page_url : null,
      brand_name: typeof raw.brand_name === 'string' ? raw.brand_name : undefined,
      credit_balance: asNum(raw.credit_balance, 0),
      unit_price_cents: asNum(raw.unit_price_cents, 0),
      customers_total: asNum(raw.customers_total, 0),
      devices_total: asNum(devices.total ?? raw.devices_total, 0),
      devices_online: online,
      devices_playing: playing,
      devices_offline: asNum(devices.offline ?? raw.devices_offline, 0),
      devices_pending: asNum(devices.pending ?? raw.devices_pending, 0),
      devices_blocked: asNum(devices.blocked ?? raw.devices_blocked, 0),
      direct_connections_count: asNum(
        devices.direct_active ?? raw.direct_connections_count,
        directFallback,
      ),
      vpn_active_count: vpnActive,
      licenses_active: asNum(licenses.active ?? raw.licenses_active, 0),
      licenses_suspended: asNum(licenses.suspended ?? raw.licenses_suspended, 0),
      measured_vpn_bytes: asNum(
        bandwidth.measured_vpn_total_bytes ?? raw.measured_vpn_bytes,
        measuredRx + measuredTx,
      ),
      estimated_saved_bytes: asNum(bandwidth.estimated_saved_bytes ?? raw.estimated_saved_bytes, 0),
      is_estimate_saved: (bandwidth.is_estimate_saved ?? raw.is_estimate_saved) !== false,
      period_month: asOptionalNonEmptyString(bandwidth.period_month ?? raw.period_month),
      period_scope: normalizePeriodScope(bandwidth.period_scope ?? raw.period_scope),
      updates_pending: asNum(raw.updates_pending, 0),
      installation_failures: asNum(raw.installation_failures, 0),
      alerts_open: asNum(raw.open_alerts ?? raw.alerts_open, 0),
      plan_summary: normalizePlanSummary(raw.plan_summary, asNum(raw.customers_total, 0)),
      onboarding_checklist: onboardingChecklist,
    };
  }

  public async getPartnerPlan(): Promise<PlanSummary> {
    const raw = asRecord(await this.request<Record<string, unknown>>('/api/v1/partner/plan'));
    return (
      normalizePlanSummary(raw.plan_summary ?? raw) ?? {
        billing_mode: 'FIXED_PLAN',
        plan_name: 'Plano Fixo 100 Clientes',
        plan_price_brl: 100,
        max_clients: 100,
        active_clients_count: 0,
        remaining_slots: 100,
      }
    );
  }

  public async getPartnerCustomers(): Promise<CustomerItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/customers');
    return extractList<CustomerItem>(res, ['customers', 'items']);
  }

  public createPartnerCustomer(payload: {
    name: string;
    phone?: string;
    email?: string;
    notes?: string;
    billing_due_day?: number | null;
    next_due_date?: string | null;
    monthly_price_brl?: number;
    show_due_date_on_tv?: boolean;
    tv_username?: string;
    tv_password?: string;
    protected_doc?: string;
    auto_lock_on_overdue?: boolean;
    mark_as_paid?: boolean;
    payment_amount_brl?: number;
  }): Promise<CustomerItem> {
    return this.request<CustomerItem>('/api/v1/partner/customers', {
      method: 'POST',
      body: payload,
    });
  }

  public updatePartnerCustomer(
    id: string,
    payload: Partial<{
      name: string;
      phone: string;
      email: string;
      notes: string;
      status: string;
      billing_due_day: number | null;
      next_due_date: string | null;
      monthly_price_brl: number;
      show_due_date_on_tv: boolean;
      tv_username: string;
      tv_password: string;
      protected_doc: string;
      auto_lock_on_overdue: boolean;
      mark_as_paid: boolean;
      payment_amount_brl: number;
    }>,
  ): Promise<CustomerItem> {
    return this.request<CustomerItem>(`/api/v1/partner/customers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    });
  }

  public deletePartnerCustomer(id: string, lockDevices = false): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      `/api/v1/partner/customers/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        query: { lock_devices: lockDevices ? 'true' : 'false' },
      },
    );
  }

  public markPartnerCustomerPaid(
    customerId: string,
    payload: { amount_brl?: number; payer_name?: string; notes?: string } = {},
  ): Promise<MarkCustomerPaidResponse> {
    return this.request<MarkCustomerPaidResponse>(
      `/api/v1/partner/customers/${encodeURIComponent(customerId)}/mark-paid`,
      {
        method: 'POST',
        body: payload,
      },
    );
  }

  public createPartnerCustomerPixCharge(
    customerId: string,
    payload: { amount_brl?: number; device_id?: string } = {},
  ): Promise<PixPaymentItem> {
    return this.request<PixPaymentItem>(
      `/api/v1/partner/customers/${encodeURIComponent(customerId)}/pix-charge`,
      {
        method: 'POST',
        body: payload,
      },
    );
  }

  public lockPartnerDevice(deviceId: string, lock_message: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/devices/${encodeURIComponent(deviceId)}/lock`, {
      method: 'POST',
      body: { message: lock_message, lock_message },
    });
  }

  public unlockPartnerDevice(deviceId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/devices/${encodeURIComponent(deviceId)}/unlock`, {
      method: 'POST',
      body: {},
    });
  }

  public deletePartnerDevice(deviceId: string): Promise<{ deleted: boolean; device_id: string }> {
    return this.request<{ deleted: boolean; device_id: string }>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}`,
      {
        method: 'DELETE',
      },
    );
  }

  public deleteMasterDevice(deviceId: string): Promise<{ deleted: boolean; device_id: string }> {
    return this.request<{ deleted: boolean; device_id: string }>(
      `/api/v1/master/devices/${encodeURIComponent(deviceId)}`,
      {
        method: 'DELETE',
      },
    );
  }

  public sendPartnerDeviceMessage(
    deviceId: string,
    payload: {
      title: string;
      body: string;
      show_qr?: boolean;
      qr_mode?: 'WHATSAPP' | 'PIX' | 'NONE';
    },
  ): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/devices/${encodeURIComponent(deviceId)}/message`, {
      method: 'POST',
      body: payload,
    });
  }

  public broadcastPartnerMessage(payload: {
    title: string;
    body: string;
    show_qr?: boolean;
    qr_mode?: 'WHATSAPP' | 'PIX' | 'NONE';
  }): Promise<{
    broadcast_id?: string;
    sent_devices_count?: number;
    sent_count?: number;
    devices_count?: number;
  }> {
    return this.request('/api/v1/partner/messages/broadcast', {
      method: 'POST',
      body: payload,
    });
  }

  public async getPartnerPixConfig(): Promise<PixConfig> {
    const raw = asRecord(await this.request<Record<string, unknown>>('/api/v1/partner/pix-config'));
    return {
      enabled: raw.enabled === true,
      pix_key: String(raw.pix_key ?? ''),
      pix_key_type: (raw.pix_key_type as PixConfig['pix_key_type']) || 'PHONE',
      merchant_name: String(raw.merchant_name ?? ''),
      merchant_city: String(raw.merchant_city ?? 'SAO PAULO'),
      default_amount_brl: asNum(raw.default_amount_brl, 35),
      show_pix_on_tv: raw.show_pix_on_tv !== false,
      support_whatsapp: String(raw.support_whatsapp ?? ''),
      use_unique_cents: raw.use_unique_cents !== false,
      webhook_token: typeof raw.webhook_token === 'string' ? raw.webhook_token : undefined,
      webhook_url: typeof raw.webhook_url === 'string' ? raw.webhook_url : undefined,
      webhook_url_with_token:
        typeof raw.webhook_url_with_token === 'string' ? raw.webhook_url_with_token : undefined,
      sample_brcode: typeof raw.sample_brcode === 'string' ? raw.sample_brcode : undefined,
      auto_unlock_on_payment: raw.auto_unlock_on_payment !== false,
    };
  }

  public async updatePartnerPixConfig(payload: Partial<PixConfig>): Promise<PixConfig> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/pix-config', {
        method: 'PUT',
        body: payload,
      }),
    );
    return {
      enabled: raw.enabled === true,
      pix_key: String(raw.pix_key ?? payload.pix_key ?? ''),
      pix_key_type:
        (raw.pix_key_type as PixConfig['pix_key_type']) || payload.pix_key_type || 'PHONE',
      merchant_name: String(raw.merchant_name ?? payload.merchant_name ?? ''),
      merchant_city: String(raw.merchant_city ?? payload.merchant_city ?? 'SAO PAULO'),
      default_amount_brl: asNum(raw.default_amount_brl, payload.default_amount_brl ?? 35),
      show_pix_on_tv: raw.show_pix_on_tv !== false,
      support_whatsapp: String(raw.support_whatsapp ?? payload.support_whatsapp ?? ''),
      use_unique_cents:
        raw.use_unique_cents !== undefined
          ? raw.use_unique_cents !== false
          : payload.use_unique_cents !== false,
      webhook_token: typeof raw.webhook_token === 'string' ? raw.webhook_token : undefined,
      webhook_url: typeof raw.webhook_url === 'string' ? raw.webhook_url : undefined,
      webhook_url_with_token:
        typeof raw.webhook_url_with_token === 'string' ? raw.webhook_url_with_token : undefined,
      sample_brcode: typeof raw.sample_brcode === 'string' ? raw.sample_brcode : undefined,
      auto_unlock_on_payment: raw.auto_unlock_on_payment !== false,
    };
  }

  public async getPartnerPayments(): Promise<PixPaymentsResponse> {
    const raw = asRecord(await this.request<Record<string, unknown>>('/api/v1/partner/payments'));
    const summary = asRecord(raw.summary);
    const payments = extractList<PixPaymentItem>(raw.payments ?? raw, ['payments', 'items']);
    return {
      summary: {
        paid_count: asNum(summary.paid_count, payments.filter((p) => p.status === 'PAID').length),
        paid_total_brl: asNum(
          summary.paid_total_brl,
          payments
            .filter((p) => p.status === 'PAID')
            .reduce((acc, p) => acc + asNum(p.amount_brl, 0), 0),
        ),
        pending_count: asNum(
          summary.pending_count,
          payments.filter((p) => p.status === 'PENDING').length,
        ),
      },
      payments,
    };
  }

  public confirmPartnerPayment(
    paymentId: string,
    payload?: { customer_id?: string; payer_name?: string },
  ): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/payments/${encodeURIComponent(paymentId)}/confirm`, {
      method: 'POST',
      body: payload ?? {},
    });
  }

  public testPartnerPixNotification(
    payload: PixNotificationTestPayload,
  ): Promise<PixNotificationTestResponse> {
    return this.request<PixNotificationTestResponse>('/api/v1/partner/pix/test-notification', {
      method: 'POST',
      body: payload,
    });
  }

  public async quickUploadPartnerApplication(payload: {
    file: File;
    name?: string;
    vpn_eligible?: boolean;
    changelog?: string;
    set_as_default_tv?: boolean;
    diagnostic_endpoints?: string[];
  }): Promise<{ application: ApplicationItem; version: ApplicationVersion; download_url?: string }> {
    const form = new FormData();
    form.append('file', payload.file);
    if (payload.name?.trim()) form.append('name', payload.name.trim());
    form.append('vpn_eligible', String(Boolean(payload.vpn_eligible)));
    if (payload.changelog?.trim()) form.append('changelog', payload.changelog.trim());
    if (payload.set_as_default_tv !== undefined) {
      form.append('set_as_default_tv', String(payload.set_as_default_tv));
    }
    if (payload.diagnostic_endpoints && payload.diagnostic_endpoints.length > 0) {
      form.append('diagnostic_endpoints', JSON.stringify(payload.diagnostic_endpoints));
    }
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/applications/quick-upload', {
        method: 'POST',
        body: form,
        isFormData: true,
      }),
    );
    return {
      application: normalizeApplication(raw.application ?? raw),
      version: normalizeAppVersion(raw.version ?? raw),
      download_url: resolveSignedUrl(raw.download_url) ?? undefined,
    };
  }

  public async getPartnerDevices(
    filters?: Record<string, string | undefined>,
  ): Promise<DeviceItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/devices', { query: filters });
    return extractList<unknown>(res, ['devices', 'items']).map(normalizeDevice);
  }

  public async getPartnerDevice(id: string): Promise<DeviceItem> {
    const res = await this.request<unknown>(`/api/v1/partner/devices/${encodeURIComponent(id)}`);
    return normalizeDevice(res);
  }

  public async updatePartnerDevice(
    id: string,
    payload: {
      alias?: string;
      customer_id?: string | null;
      online_status?: DeviceItem['online_status'];
    },
  ): Promise<DeviceItem> {
    const res = await this.request<unknown>(`/api/v1/partner/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    });
    const raw = asRecord(res);
    return normalizeDevice(raw.device ?? raw);
  }

  public async getPartnerDeviceCommands(deviceId: string): Promise<RemoteCommandRecord[]> {
    const res = await this.request<unknown>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}/commands`,
    );
    return extractList<unknown>(res, ['commands', 'items', 'data']).map(normalizeRemoteCommandRecord);
  }

  public sendRemoteCommand(
    scope: DeviceScope,
    deviceId: string,
    commandType: string,
    payload: Record<string, unknown> = {},
  ): Promise<RemoteActionResponse & { id: string; nonce: string; status: string; expires_at?: string }> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    return this.request(`/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/commands`, {
      method: 'POST',
      body: { command_type: commandType, payload },
    });
  }

  public async getDeviceVisualOverride(
    scope: DeviceScope,
    deviceId: string,
  ): Promise<DeviceVisualOverrideResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/visual-override`,
    );
    return normalizeDeviceVisualOverrideResponse(raw);
  }

  public async updateDeviceVisualOverride(
    scope: DeviceScope,
    deviceId: string,
    payload: DeviceVisualOverridePayload,
  ): Promise<DeviceVisualOverrideResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/visual-override`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
    return normalizeDeviceVisualOverrideResponse(raw);
  }

  public async resetDeviceVisualOverride(
    scope: DeviceScope,
    deviceId: string,
    justification?: string,
  ): Promise<DeviceVisualOverrideResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/visual-override`,
      {
        method: 'DELETE',
        body: justification ? { justification } : undefined,
      },
    );
    return normalizeDeviceVisualOverrideResponse(raw);
  }

  public async getDeviceDiagnostics(
    scope: DeviceScope,
    deviceId: string,
  ): Promise<DeviceDiagnosticsResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/diagnostics`,
    );
    return normalizeDeviceDiagnosticsResponse(raw);
  }

  // ===================== NEWLAUNCHER v5.0.0 — REMOTE ASSIST, QR BANCADA & ESCUDO =====================
  public async startRemoteAssist(
    scope: DeviceScope,
    deviceId: string,
    payload: { mode?: RemoteAssistMode; ttl_seconds?: number } = {},
  ): Promise<RemoteAssistSession> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist`,
      {
        method: 'POST',
        body: payload,
      },
    );
    return normalizeRemoteAssistSession(raw);
  }

  public async getRemoteAssistStatus(
    scope: DeviceScope,
    deviceId: string,
    sessionId: string,
  ): Promise<RemoteAssistSession> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist/${encodeURIComponent(sessionId)}`,
    );
    return normalizeRemoteAssistSession(raw);
  }

  public async fetchRemoteAssistFrame(
    scope: DeviceScope,
    deviceId: string,
    sessionId: string,
    options: {
      etag?: string | null;
      afterSeq?: number;
      signal?: AbortSignal;
      retryOn401?: boolean;
    } = {},
  ): Promise<RemoteAssistFrameResult> {
    const { etag, afterSeq, signal, retryOn401 = true } = options;
    const prefix = scope === 'master' ? 'master' : 'partner';
    const url = this.buildUrl(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist/${encodeURIComponent(sessionId)}/frame`,
      typeof afterSeq === 'number' && afterSeq > 0 ? { after_seq: afterSeq } : undefined,
    );

    const headers: Record<string, string> = {};
    const token = this.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (etag) {
      headers['If-None-Match'] = etag;
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiClientError(
        'Não foi possível receber a imagem da tela da TV agora.',
        0,
        'NETWORK_UNREACHABLE',
      );
    }

    if (response.status === 401 && retryOn401 && this.getRefreshToken()) {
      const refreshed = await this.tryRefreshToken();
      if (refreshed) {
        return this.fetchRemoteAssistFrame(scope, deviceId, sessionId, {
          ...options,
          retryOn401: false,
        });
      }
    }

    const sessionStatus = response.headers.get('X-Session-Status');

    if (response.status === 304) {
      return {
        status: 'NOT_MODIFIED',
        etag: response.headers.get('ETag') ?? etag ?? null,
        sessionStatus,
      };
    }

    if (response.status === 204) {
      return {
        status: 'NO_FRAME',
        sessionStatus,
      };
    }

    if (response.status === 410 || response.status === 404) {
      return {
        status: 'ENDED',
        sessionStatus: sessionStatus ?? 'ENDED',
      };
    }

    if (!response.ok) {
      let message = 'Falha ao carregar o quadro da tela da TV.';
      let code = `HTTP_${response.status}`;
      try {
        const parsed = (await response.json()) as ApiErrorEnvelope;
        if (parsed?.error?.message) message = parsed.error.message;
        if (parsed?.error?.code) code = parsed.error.code;
      } catch {
        // ignora erro de parse em resposta não JSON
      }
      throw new ApiClientError(message, response.status, code);
    }

    const blob = await response.blob();
    const seqHeader = response.headers.get('X-Frame-Seq');
    const widthHeader = response.headers.get('X-Frame-Width');
    const heightHeader = response.headers.get('X-Frame-Height');
    return {
      status: 'FRAME',
      blob,
      etag: response.headers.get('ETag'),
      frameSeq: seqHeader !== null ? asNum(seqHeader, 0) : undefined,
      width: widthHeader !== null ? asNum(widthHeader, 0) : null,
      height: heightHeader !== null ? asNum(heightHeader, 0) : null,
      updatedAt: response.headers.get('X-Frame-Updated-At'),
      sessionStatus,
    };
  }

  public sendRemoteAssistInput(
    scope: DeviceScope,
    deviceId: string,
    sessionId: string,
    payload: RemoteAssistInputPayload,
  ): Promise<RemoteAssistInputResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    return this.request<RemoteAssistInputResponse>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist/${encodeURIComponent(sessionId)}/input`,
      {
        method: 'POST',
        body: payload,
      },
    );
  }

  public stopRemoteAssist(
    scope: DeviceScope,
    deviceId: string,
    sessionId: string,
  ): Promise<Record<string, unknown>> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    return this.request<Record<string, unknown>>(
      `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist/${encodeURIComponent(sessionId)}/stop`,
      {
        method: 'POST',
        body: {},
      },
    );
  }

  // ===================== NEWLAUNCHER v5.1.0 — SOS, CONSERTAR 1-CLIQUE, WS & DOWNLOADER =====================
  public async requestRemoteAssistWsTicket(
    scope: DeviceScope,
    deviceId: string,
    sessionId: string,
  ): Promise<RemoteAssistWsTicketResponse | null> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/remote-assist/${encodeURIComponent(sessionId)}/ws-ticket`,
        {
          method: 'POST',
          body: {},
        },
      ),
    );
    const ticket = typeof raw.ticket === 'string' ? raw.ticket.trim() : '';
    const wsPath = typeof raw.ws_path === 'string' ? raw.ws_path.trim() : '';
    if (!ticket || !wsPath) {
      return null;
    }
    return {
      ticket,
      session_id: String(raw.session_id ?? sessionId),
      ws_path: wsPath,
      expires_in_seconds: asNum(raw.expires_in_seconds, 30),
      expires_at: typeof raw.expires_at === 'string' ? raw.expires_at : null,
    };
  }

  public buildWebSocketUrl(wsPath: string): string {
    const trimmed = wsPath.trim();
    if (/^wss?:\/\//i.test(trimmed)) return trimmed;
    const pathPart = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const apiBase = resolveApiBaseUrl();
    if (apiBase && /^https?:\/\//i.test(apiBase)) {
      return `${apiBase.replace(/^http/i, 'ws')}${pathPart}`;
    }
    if (typeof window !== 'undefined' && window.location?.host) {
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${window.location.host}${pathPart}`;
    }
    return `wss://nossacidade.site${pathPart}`;
  }

  private normalizeHelpRequest(rawInput: unknown): HelpRequestItem {
    const raw = asRecord(rawInput);
    const rawStatus = String(raw.status ?? 'OPEN').toUpperCase();
    const status: HelpRequestStatus =
      rawStatus === 'IN_PROGRESS' || rawStatus === 'RESOLVED' ? rawStatus : 'OPEN';
    const rawSteps = Array.isArray(raw.auto_repair_steps)
      ? raw.auto_repair_steps
      : parseJsonSafe<unknown[]>(
          (raw.auto_repair_steps_json ?? raw.auto_repair_steps) as string | unknown[] | undefined,
          [],
        );
    const steps: HelpRequestAutoRepairStep[] = Array.isArray(rawSteps)
      ? rawSteps
          .map((item) => {
            if (typeof item === 'string') return item.trim();
            if (item && typeof item === 'object') {
              const rec = item as Record<string, unknown>;
              return {
                step: typeof rec.step === 'string' ? rec.step : undefined,
                label: typeof rec.label === 'string' ? rec.label : undefined,
                ok: typeof rec.ok === 'boolean' ? rec.ok : undefined,
                detail: typeof rec.detail === 'string' ? rec.detail : undefined,
              };
            }
            return '';
          })
          .filter((entry) => (typeof entry === 'string' ? entry.length > 0 : Boolean(entry.label || entry.step || entry.detail)))
      : [];

    return {
      id: String(raw.id ?? ''),
      tenant_id: String(raw.tenant_id ?? ''),
      tenant_name: typeof raw.tenant_name === 'string' ? raw.tenant_name : null,
      device_id: String(raw.device_id ?? ''),
      customer_id: typeof raw.customer_id === 'string' ? raw.customer_id : null,
      customer_name: typeof raw.customer_name === 'string' ? raw.customer_name : null,
      customer_phone: typeof raw.customer_phone === 'string' ? raw.customer_phone : null,
      device_alias: typeof raw.device_alias === 'string' ? raw.device_alias : null,
      device_model: typeof raw.device_model === 'string' ? raw.device_model : null,
      online_status: typeof raw.online_status === 'string' ? raw.online_status : null,
      accessibility_enabled: raw.accessibility_enabled === true || raw.accessibility_enabled === 1,
      vpn_status: typeof raw.vpn_status === 'string' ? raw.vpn_status : null,
      launcher_version: typeof raw.launcher_version === 'string' ? raw.launcher_version : null,
      status,
      reason: typeof raw.reason === 'string' ? raw.reason : null,
      auto_repair_attempted: raw.auto_repair_attempted === true || raw.auto_repair_attempted === 1,
      auto_repair_resolved: raw.auto_repair_resolved === true || raw.auto_repair_resolved === 1,
      auto_repair_steps: steps,
      diagnostics_snapshot_id:
        typeof raw.diagnostics_snapshot_id === 'string' ? raw.diagnostics_snapshot_id : null,
      resolved_by_user_id:
        typeof raw.resolved_by_user_id === 'string' ? raw.resolved_by_user_id : null,
      resolved_note: typeof raw.resolved_note === 'string' ? raw.resolved_note : null,
      created_at: String(raw.created_at ?? new Date().toISOString()),
      updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : null,
      resolved_at: typeof raw.resolved_at === 'string' ? raw.resolved_at : null,
    };
  }

  public async getHelpRequests(
    scope: DeviceScope,
    status?: HelpRequestStatus | 'ALL',
    tenantId?: string,
  ): Promise<HelpRequestItem[]> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const query: Record<string, string | undefined> = {};
    if (status) query.status = status;
    if (scope === 'master' && tenantId?.trim()) query.tenant_id = tenantId.trim();
    const res = await this.request<unknown>(`/api/v1/${prefix}/help-requests`, {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
    return extractList<unknown>(res, ['help_requests', 'items', 'data']).map((item) =>
      this.normalizeHelpRequest(item),
    );
  }

  public async resolveHelpRequest(
    scope: DeviceScope,
    id: string,
    resolvedNote?: string,
  ): Promise<HelpRequestItem> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = await this.request<unknown>(
      `/api/v1/${prefix}/help-requests/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        body: resolvedNote?.trim() ? { resolved_note: resolvedNote.trim() } : {},
      },
    );
    const rec = asRecord(raw);
    return this.normalizeHelpRequest(rec.help_request ?? rec);
  }

  public async oneClickFixDevice(
    scope: DeviceScope,
    deviceId: string,
    payload: { include_launcher_update?: boolean; force_vpn?: boolean } = {},
  ): Promise<OneClickFixResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/one-click-fix`,
        {
          method: 'POST',
          body: payload,
        },
      ),
    );
    const rawCommands = Array.isArray(raw.commands_issued) ? raw.commands_issued : [];
    const commandsIssued: OneClickFixCommandItem[] = rawCommands
      .filter((item) => item && typeof item === 'object')
      .map((item) => {
        const c = item as Record<string, unknown>;
        return {
          id: String(c.id ?? ''),
          command_type: String(c.command_type ?? ''),
          label: String(c.label ?? c.command_type ?? ''),
        };
      });

    return {
      ok: raw.ok !== false,
      device_id: String(raw.device_id ?? deviceId),
      device_alias: typeof raw.device_alias === 'string' ? raw.device_alias : null,
      customer_name: typeof raw.customer_name === 'string' ? raw.customer_name : null,
      customer_phone: typeof raw.customer_phone === 'string' ? raw.customer_phone : null,
      actions_summary: normalizeStringArray(raw.actions_summary),
      commands_issued: commandsIssued,
      help_requests_moved_to_in_progress: asNum(raw.help_requests_moved_to_in_progress, 0),
      fast_poll_active: raw.fast_poll_active !== false,
      device_version_outdated: raw.device_version_outdated === true,
      current_version: typeof raw.current_version === 'string' ? raw.current_version : null,
      latest_version:
        typeof raw.latest_version === 'string' && raw.latest_version.trim()
          ? raw.latest_version.trim()
          : '5.1.0',
      whatsapp_message: String(raw.whatsapp_message ?? ''),
    };
  }

  private normalizeInstallKit(rawInput: unknown): InstallKitResponse {
    const raw = asRecord(rawInput);
    const shortCode =
      typeof raw.downloader_short_code === 'string' && raw.downloader_short_code.trim()
        ? raw.downloader_short_code.trim()
        : null;
    const shortUrl =
      typeof raw.short_url === 'string' && raw.short_url.trim()
        ? raw.short_url.trim()
        : 'https://nossacidade.site/tv';
    const fireVpnCode =
      typeof raw.firevpn_downloader_code === 'string' && raw.firevpn_downloader_code.trim()
        ? raw.firevpn_downloader_code.trim()
        : null;
    const fireVpnPageUrl =
      typeof raw.firevpn_page_url === 'string' && raw.firevpn_page_url.trim()
        ? raw.firevpn_page_url.trim()
        : 'https://nossacidade.site/firevpn';
    const fireVpnApkUrl =
      typeof raw.firevpn_apk_url === 'string' && raw.firevpn_apk_url.trim()
        ? raw.firevpn_apk_url.trim()
        : 'https://nossacidade.site/firevpn-apk';
    return {
      apk_version:
        typeof raw.apk_version === 'string' && raw.apk_version.trim()
          ? raw.apk_version.trim()
          : '5.1.0',
      short_url: shortUrl,
      apk_download_url:
        typeof raw.apk_download_url === 'string' && raw.apk_download_url.trim()
          ? raw.apk_download_url.trim()
          : shortUrl,
      downloader_short_code: shortCode,
      downloader_short_code_source:
        typeof raw.downloader_short_code_source === 'string'
          ? raw.downloader_short_code_source
          : shortCode
            ? 'DATABASE'
            : 'NONE',
      whatsapp_template: typeof raw.whatsapp_template === 'string' ? raw.whatsapp_template : '',
      firevpn_version:
        typeof raw.firevpn_version === 'string' && raw.firevpn_version.trim()
          ? raw.firevpn_version.trim()
          : '1.0.0',
      firevpn_page_url: fireVpnPageUrl,
      firevpn_apk_url: fireVpnApkUrl,
      firevpn_downloader_code: fireVpnCode,
      firevpn_downloader_code_source:
        typeof raw.firevpn_downloader_code_source === 'string'
          ? raw.firevpn_downloader_code_source
          : fireVpnCode
            ? 'DATABASE'
            : 'NONE',
      firevpn_whatsapp_template:
        typeof raw.firevpn_whatsapp_template === 'string' ? raw.firevpn_whatsapp_template : '',
    };
  }

  public async getInstallKit(scope: DeviceScope, customerId?: string): Promise<InstallKitResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const query =
      scope === 'partner' && customerId?.trim() ? { customer_id: customerId.trim() } : undefined;
    const raw = await this.request<unknown>(`/api/v1/${prefix}/install-kit`, { query });
    return this.normalizeInstallKit(raw);
  }

  public async updateMasterInstallKit(
    payloadOrCode:
      | string
      | null
      | {
          downloader_short_code?: string | null;
          firevpn_downloader_code?: string | null;
        },
  ): Promise<InstallKitResponse> {
    const cleanOpt = (value: string | null | undefined): string | null =>
      typeof value === 'string' && value.trim() ? value.trim() : null;

    let body: Record<string, string | null>;
    if (payloadOrCode === null || typeof payloadOrCode === 'string') {
      body = { downloader_short_code: cleanOpt(payloadOrCode) };
    } else {
      body = {};
      if (Object.prototype.hasOwnProperty.call(payloadOrCode, 'downloader_short_code')) {
        body.downloader_short_code = cleanOpt(payloadOrCode.downloader_short_code);
      }
      if (Object.prototype.hasOwnProperty.call(payloadOrCode, 'firevpn_downloader_code')) {
        body.firevpn_downloader_code = cleanOpt(payloadOrCode.firevpn_downloader_code);
      }
    }

    const raw = await this.request<unknown>('/api/v1/master/install-kit', {
      method: 'PATCH',
      body,
    });
    return this.normalizeInstallKit(raw);
  }

  public getProvisioningQr(
    scope: DeviceScope,
    query?: { customer_id?: string; tenant_id?: string },
  ): Promise<ProvisioningQrResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const safeQuery: Record<string, string | undefined> = {};
    if (query?.customer_id?.trim()) safeQuery.customer_id = query.customer_id.trim();
    if (scope === 'master' && query?.tenant_id?.trim()) safeQuery.tenant_id = query.tenant_id.trim();
    return this.request<ProvisioningQrResponse>(`/api/v1/${prefix}/provisioning-qr`, {
      query: Object.keys(safeQuery).length > 0 ? safeQuery : undefined,
    });
  }

  public async updateDeviceShield(
    scope: DeviceScope,
    deviceId: string,
    payload: UpdateDeviceShieldPayload,
  ): Promise<UpdateDeviceShieldResponse> {
    const prefix = scope === 'master' ? 'master' : 'partner';
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/${prefix}/devices/${encodeURIComponent(deviceId)}/shield`,
        {
          method: 'PATCH',
          body: payload,
        },
      ),
    );
    return {
      ...raw,
      device: raw.device && typeof raw.device === 'object' ? normalizeDevice(raw.device) : undefined,
      dns_shield_enabled:
        typeof raw.dns_shield_enabled === 'boolean' ? raw.dns_shield_enabled : undefined,
      quarantine_enabled:
        typeof raw.quarantine_enabled === 'boolean' ? raw.quarantine_enabled : undefined,
      quarantined_packages:
        raw.quarantined_packages !== undefined
          ? normalizeStringArray(raw.quarantined_packages)
          : undefined,
      vpn_operation_mode:
        raw.vpn_operation_mode !== undefined
          ? normalizeVpnOperationMode(raw.vpn_operation_mode)
          : undefined,
      device_type:
        raw.device_type !== undefined ? normalizeDeviceType(raw.device_type) : undefined,
      commands: Array.isArray(raw.commands)
        ? raw.commands.map(normalizeRemoteCommandRecord)
        : undefined,
      message: typeof raw.message === 'string' ? raw.message : undefined,
    };
  }

  public sendPartnerDeviceCommand(
    deviceId: string,
    payload: { command_type: string; payload?: Record<string, unknown> },
  ): Promise<RemoteActionResponse & { id: string; nonce: string; status: string; expires_at?: string }>;
  public sendPartnerDeviceCommand(
    deviceId: string,
    commandType: string,
    payload?: Record<string, unknown>,
  ): Promise<RemoteActionResponse & { id: string; nonce: string; status: string; expires_at?: string }>;
  public sendPartnerDeviceCommand(
    deviceId: string,
    commandOrPayload: string | { command_type: string; payload?: Record<string, unknown> },
    extraPayload?: Record<string, unknown>,
  ): Promise<RemoteActionResponse & { id: string; nonce: string; status: string; expires_at?: string }> {
    const body =
      typeof commandOrPayload === 'string'
        ? { command_type: commandOrPayload, payload: extraPayload ?? {} }
        : commandOrPayload;
    return this.request(`/api/v1/partner/devices/${encodeURIComponent(deviceId)}/commands`, {
      method: 'POST',
      body,
    });
  }

  public purgeDeviceApps(
    deviceId: string,
    body: PurgeDeviceAppsPayload = {},
  ): Promise<RemoteActionResponse> {
    return this.request<RemoteActionResponse>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}/purge-apps`,
      {
        method: 'POST',
        body,
      },
    );
  }

  public installDeviceApkRemote(
    deviceId: string,
    body: InstallDeviceApkRemotePayload,
  ): Promise<RemoteActionResponse> {
    return this.request<RemoteActionResponse>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}/install-apk`,
      {
        method: 'POST',
        body,
      },
    );
  }

  public sendDeviceCredentials(
    deviceId: string,
    body: SendDeviceCredentialsPayload,
  ): Promise<RemoteActionResponse> {
    return this.request<RemoteActionResponse>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}/send-credentials`,
      {
        method: 'POST',
        body,
      },
    );
  }

  public async getPartnerDeviceCleanHistory(deviceId: string): Promise<DeviceCleanHistoryResponse> {
    const res = await this.request<unknown>(
      `/api/v1/partner/devices/${encodeURIComponent(deviceId)}/clean-history`,
    );
    return normalizeCleanHistory(res, deviceId);
  }

  public replacePartnerDeviceTvApp(
    deviceId: string,
    payload: {
      application_id: string;
      application_version_id?: string;
      package_name?: string;
      vpn_authorized: boolean;
      confirm_vpn_invalidation: boolean;
    },
  ): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/devices/${encodeURIComponent(deviceId)}/replace-tv-app`, {
      method: 'POST',
      body: payload,
    });
  }

  public createEnrollmentToken(payload: {
    customer_id: string;
    profile_id?: string;
    tv_app_id?: string;
    plan_type: 'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'TRIAL';
  }): Promise<EnrollmentTokenResponse> {
    return this.request<EnrollmentTokenResponse>('/api/v1/enrollment/tokens', {
      method: 'POST',
      body: payload,
    });
  }

  public async getPartnerLicenses(): Promise<LicenseItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/licenses');
    return extractList<unknown>(res, ['licenses', 'items']).map(normalizeLicense);
  }

  public async createPartnerLicense(payload: {
    device_id: string;
    customer_id?: string;
    primary_application_id?: string;
    vpn_authorized?: boolean;
    plan_type: 'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'TRIAL';
    offline_grace_hours: number;
    idempotency_key: string;
  }): Promise<LicenseItem> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/licenses', {
        method: 'POST',
        body: payload,
      }),
    );
    return normalizeLicense(raw.license ?? raw);
  }

  public async suspendPartnerLicense(id: string, reason?: string): Promise<LicenseItem> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/partner/licenses/${encodeURIComponent(id)}/suspend`,
        {
          method: 'POST',
          body: { reason },
        },
      ),
    );
    const lic = asRecord(raw.license ?? raw);
    return normalizeLicense({
      ...lic,
      id: String(lic.id ?? raw.license_id ?? id),
      status: String(lic.status ?? raw.status ?? 'SUSPENDED'),
    });
  }

  public async reactivatePartnerLicense(id: string): Promise<LicenseItem> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/partner/licenses/${encodeURIComponent(id)}/reactivate`,
        { method: 'POST' },
      ),
    );
    return normalizeLicense(raw.license ?? raw);
  }

  public addPartnerLicenseEntitlement(
    id: string,
    payload: {
      application_id: string;
      package_name?: string;
      is_primary_tv: boolean;
      vpn_authorized: boolean;
      idempotency_key?: string;
    },
  ): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/partner/licenses/${encodeURIComponent(id)}/entitlements`, {
      method: 'POST',
      body: payload,
    });
  }

  public async getPartnerCreditTransactions(): Promise<CreditTransaction[]> {
    const res = await this.request<unknown>('/api/v1/partner/credits/transactions');
    return extractList<CreditTransaction>(res, ['transactions', 'items']);
  }

  public async purchasePartnerCredits(payload: {
    amount: number;
    idempotency_key: string;
    notes?: string;
  }): Promise<CreditTransaction> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/credits/purchase', {
        method: 'POST',
        body: payload,
      }),
    );
    const tx = asRecord(raw.transaction ?? raw);
    return {
      ...(tx as unknown as CreditTransaction),
      balance_before: asNum(tx.balance_before, 0),
      balance_after: asNum(tx.balance_after ?? raw.credit_balance, 0),
    };
  }

  public async getPartnerProfiles(includeHistory = true): Promise<LauncherProfile[]> {
    const res = await this.request<unknown>('/api/v1/partner/profiles', {
      query: includeHistory ? { include_history: 'true' } : undefined,
    });
    return extractList<unknown>(res, ['profiles', 'items']).map(normalizeProfile);
  }

  public async createPartnerProfile(payload: Record<string, unknown>): Promise<LauncherProfile> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/profiles', {
        method: 'POST',
        body: payload,
      }),
    );
    return normalizeProfile(raw.profile ?? raw);
  }

  public async updatePartnerProfile(
    id: string,
    payload: Record<string, unknown>,
  ): Promise<LauncherProfile> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(`/api/v1/partner/profiles/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      }),
    );
    return normalizeProfile(raw.profile ?? raw);
  }

  public async restorePartnerProfile(id: string): Promise<LauncherProfile> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/partner/profiles/${encodeURIComponent(id)}/restore`,
        { method: 'POST' },
      ),
    );
    return normalizeProfile(raw.profile ?? raw);
  }

  public async uploadPartnerAsset(
    kind: 'LOGO' | 'BANNER' | 'BACKGROUND' | 'ICON',
    file: File,
  ): Promise<BrandingAssetResponse> {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    const raw = await this.request<BrandingAssetResponse>('/api/v1/partner/assets', {
      method: 'POST',
      body: form,
      isFormData: true,
    });
    return {
      ...raw,
      signed_url: resolveSignedUrl(raw.signed_url ?? raw.url) ?? undefined,
      url: resolveSignedUrl(raw.url ?? raw.signed_url) ?? undefined,
    };
  }

  public async getMasterAssets(tenantId?: string, kind?: string): Promise<BrandingAssetItem[]> {
    const query: Record<string, string | undefined> = {};
    if (tenantId) query.tenant_id = tenantId;
    if (kind) query.kind = kind;
    const res = await this.request<unknown>('/api/v1/master/assets', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
    return extractList<BrandingAssetItem>(res, ['assets', 'items', 'data']).map((item) => ({
      ...item,
      signed_url: resolveSignedUrl(item.signed_url ?? item.url) ?? undefined,
      url: resolveSignedUrl(item.url ?? item.signed_url) ?? undefined,
    }));
  }

  public async uploadMasterAsset(
    tenantId: string,
    kind: 'LOGO' | 'BANNER' | 'BACKGROUND' | 'ICON',
    file: File,
  ): Promise<BrandingAssetResponse> {
    const form = new FormData();
    form.append('tenant_id', tenantId);
    form.append('kind', kind);
    form.append('file', file);
    const raw = await this.request<BrandingAssetResponse>('/api/v1/master/assets', {
      method: 'POST',
      body: form,
      isFormData: true,
    });
    return {
      ...raw,
      signed_url: resolveSignedUrl(raw.signed_url ?? raw.url) ?? undefined,
      url: resolveSignedUrl(raw.url ?? raw.signed_url) ?? undefined,
    };
  }

  public async getPartnerAssets(kind?: string): Promise<BrandingAssetItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/assets', {
      query: kind ? { kind } : undefined,
    });
    return extractList<BrandingAssetItem>(res, ['assets', 'items', 'data']).map((item) => ({
      ...item,
      signed_url: resolveSignedUrl(item.signed_url ?? item.url) ?? undefined,
      url: resolveSignedUrl(item.url ?? item.signed_url) ?? undefined,
    }));
  }

  public async deletePartnerAsset(id: string): Promise<void> {
    await this.request<unknown>(`/api/v1/partner/assets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  public async getPartnerApplications(): Promise<ApplicationItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/applications');
    return extractList<unknown>(res, ['applications', 'items']).map(normalizeApplication);
  }

  public async createPartnerApplication(payload: {
    name: string;
    package_name: string;
    category: 'COMMERCIAL_TV' | 'LAUNCHER' | 'UTILITY';
    is_commercial: boolean;
    requires_extra_license: boolean;
    default_vpn_eligible: boolean;
    diagnostic_endpoints?: string[];
  }): Promise<ApplicationItem> {
    const res = await this.request<unknown>('/api/v1/partner/applications', {
      method: 'POST',
      body: payload,
    });
    return normalizeApplication(res);
  }

  public async updatePartnerApplication(
    appId: string,
    payload: {
      name?: string;
      default_vpn_eligible?: boolean;
      diagnostic_endpoints?: string[];
    },
  ): Promise<ApplicationItem & { synced_policies_count?: number }> {
    const res = await this.request<Record<string, unknown>>(
      `/api/v1/partner/applications/${encodeURIComponent(appId)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
    const raw = asRecord(res);
    const appSource =
      raw.application && typeof raw.application === 'object' ? raw.application : raw;
    const normalized = normalizeApplication(appSource);
    const syncedCount =
      raw.synced_policies_count !== undefined ? asNum(raw.synced_policies_count, 0) : undefined;
    return syncedCount !== undefined
      ? { ...normalized, synced_policies_count: syncedCount }
      : normalized;
  }

  public async testPartnerApplicationEndpoint(
    endpoint: string,
  ): Promise<EndpointProbeTestResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/applications/test-endpoint', {
        method: 'POST',
        body: { endpoint },
      }),
    );
    return {
      endpoint: String(raw.endpoint ?? endpoint),
      normalized_url: String(raw.normalized_url ?? raw.endpoint ?? endpoint),
      reachable: raw.reachable === true,
      http_status_code:
        typeof raw.http_status_code === 'number' && Number.isFinite(raw.http_status_code)
          ? raw.http_status_code
          : null,
      latency_ms:
        typeof raw.latency_ms === 'number' && Number.isFinite(raw.latency_ms)
          ? raw.latency_ms
          : null,
      error_code: typeof raw.error_code === 'string' ? raw.error_code : null,
      message: String(
        raw.message ??
          (raw.reachable === true
            ? 'Servidor respondeu normalmente pela VPS.'
            : 'Não foi possível alcançar o servidor informado.'),
      ),
    };
  }

  public async uploadPartnerApplicationVersion(
    applicationId: string,
    payload: {
      file: File;
      version_code: number;
      version_name: string;
      channel: 'TEST' | 'PRODUCTION';
      rollout_percent: number;
    },
  ): Promise<ApplicationVersion> {
    const form = new FormData();
    form.append('file', payload.file);
    form.append('version_code', String(payload.version_code));
    form.append('version_name', payload.version_name);
    form.append('channel', payload.channel);
    form.append('rollout_percent', String(payload.rollout_percent));
    const res = await this.request<unknown>(
      `/api/v1/partner/applications/${encodeURIComponent(applicationId)}/versions`,
      {
        method: 'POST',
        body: form,
        isFormData: true,
      },
    );
    return normalizeAppVersion(res);
  }

  public async getPartnerInstallationJobs(): Promise<InstallationJobItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/installation-jobs');
    return extractList<InstallationJobItem>(res, ['jobs', 'installation_jobs', 'items']);
  }

  public async getPartnerUpdateJobs(): Promise<UpdateJobItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/update-jobs');
    return extractList<UpdateJobItem>(res, ['jobs', 'update_jobs', 'items']);
  }

  public createPartnerUpdateJob(payload: {
    device_id: string;
    application_id: string;
    target_version_id: string;
    channel: 'TEST' | 'PRODUCTION';
  }): Promise<UpdateJobItem> {
    return this.request<UpdateJobItem>('/api/v1/partner/update-jobs', {
      method: 'POST',
      body: payload,
    });
  }

  public async getPartnerAlerts(status?: string): Promise<AlertItem[]> {
    const res = await this.request<unknown>('/api/v1/partner/alerts', {
      query: status ? { status } : undefined,
    });
    return extractList<AlertItem>(res, ['alerts', 'items']);
  }

  public updatePartnerAlert(
    id: string,
    status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED',
  ): Promise<AlertItem> {
    return this.request<AlertItem>(`/api/v1/partner/alerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { status },
    });
  }

  // ===================== NEWLAUNCHER v4.0 — MASTER MONETIZAÇÃO & IA =====================
  public async getMasterMonetizationSettings(): Promise<MonetizationSettings> {
    const raw = await this.request<unknown>('/api/v1/master/monetization/settings');
    return normalizeMonetizationSettings(raw);
  }

  public async updateMasterMonetizationSettings(
    payload: UpdateMonetizationSettingsPayload,
  ): Promise<MonetizationSettings> {
    const raw = await this.request<unknown>('/api/v1/master/monetization/settings', {
      method: 'PUT',
      body: payload,
    });
    return normalizeMonetizationSettings(raw);
  }

  public async testMasterAiConnection(payload?: {
    ai_provider?: AiProvider;
    ai_model?: string;
    ai_api_key?: string;
  }): Promise<MasterAiTestConnectionResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/master/ai/test-connection', {
        method: 'POST',
        body: payload ?? {},
      }),
    );
    const providerRaw = String(raw.provider ?? payload?.ai_provider ?? 'openai').toLowerCase();
    return {
      ok: raw.ok !== false,
      provider: providerRaw === 'openrouter' ? 'openrouter' : 'openai',
      model: String(raw.model ?? payload?.ai_model ?? 'gpt-6-luna'),
      latency_ms: raw.latency_ms !== undefined ? asNum(raw.latency_ms, 0) : undefined,
      message: String(raw.message ?? 'Conexão validada com sucesso com o modelo GPT-6 Luna.'),
      reply_preview: typeof raw.reply_preview === 'string' ? raw.reply_preview : undefined,
    };
  }

  public async getMasterAiMetrics(): Promise<MasterAiMetrics> {
    const raw = await this.request<unknown>('/api/v1/master/ai/metrics');
    return normalizeMasterAiMetrics(raw);
  }

  public async getMasterUpgradeOrders(status?: string): Promise<ResellerUpgradeOrder[]> {
    const res = await this.request<unknown>('/api/v1/master/upgrade-orders', {
      query: status ? { status } : undefined,
    });
    return extractList<unknown>(res, ['orders', 'upgrade_orders', 'items']).map(normalizeUpgradeOrder);
  }

  public async confirmMasterUpgradeOrder(
    orderId: string,
    payload?: { payer_name?: string; notes?: string },
  ): Promise<{ order: ResellerUpgradeOrder; quotas?: PartnerQuotaSummary }> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/master/upgrade-orders/${encodeURIComponent(orderId)}/confirm`,
        {
          method: 'POST',
          body: payload ?? {},
        },
      ),
    );
    return {
      order: normalizeUpgradeOrder(raw.order ?? raw),
      quotas: raw.quotas ? normalizePartnerQuotaSummary(raw.quotas) : undefined,
    };
  }

  public async cancelMasterUpgradeOrder(
    orderId: string,
    payload?: { reason?: string },
  ): Promise<ResellerUpgradeOrder> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/master/upgrade-orders/${encodeURIComponent(orderId)}/cancel`,
        {
          method: 'POST',
          body: payload ?? {},
        },
      ),
    );
    return normalizeUpgradeOrder(raw.order ?? raw);
  }

  public async executeMasterResellerQuotaAction(
    resellerId: string,
    payload: MasterQuotaActionPayload,
  ): Promise<{ reseller?: ResellerItem; quotas?: PartnerQuotaSummary; message?: string }> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/master/resellers/${encodeURIComponent(resellerId)}/quota-action`,
        {
          method: 'POST',
          body: payload,
        },
      ),
    );
    return {
      reseller: raw.reseller ? normalizeReseller(raw.reseller) : undefined,
      quotas: raw.quotas ? normalizePartnerQuotaSummary(raw.quotas) : undefined,
      message: typeof raw.message === 'string' ? raw.message : undefined,
    };
  }

  // ===================== NEWLAUNCHER v4.0 — PARTNER COTAS, UPGRADE PIX & IA =====================
  public async getPartnerQuotas(): Promise<PartnerQuotaSummary | null> {
    const raw = await this.request<unknown>('/api/v1/partner/quotas');
    return normalizePartnerQuotaSummary(raw) ?? null;
  }

  public async createPartnerUpgradeOrder(payload: {
    item_code: UpgradeItemCode;
  }): Promise<ResellerUpgradeOrder> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/upgrade-orders', {
        method: 'POST',
        body: payload,
      }),
    );
    return normalizeUpgradeOrder(raw.order ?? raw);
  }

  public async getPartnerUpgradeOrders(): Promise<ResellerUpgradeOrder[]> {
    const res = await this.request<unknown>('/api/v1/partner/upgrade-orders');
    return extractList<unknown>(res, ['orders', 'upgrade_orders', 'items']).map(
      normalizeUpgradeOrder,
    );
  }

  public async getPartnerUpgradeOrder(
    orderId: string,
  ): Promise<{ order: ResellerUpgradeOrder; quotas?: PartnerQuotaSummary }> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/partner/upgrade-orders/${encodeURIComponent(orderId)}`,
      ),
    );
    return {
      order: normalizeUpgradeOrder(raw.order ?? raw),
      quotas: raw.quotas ? normalizePartnerQuotaSummary(raw.quotas) : undefined,
    };
  }

  public async previewWhiteLabelCost(
    payload: Record<string, unknown>,
  ): Promise<WhiteLabelPreviewCostResponse | null> {
    const res = await this.request<unknown>('/api/v1/partner/white-label/preview-cost', {
      method: 'POST',
      body: payload,
    });
    const raw = asRecord(res);
    const hasExplicitShape =
      typeof raw.has_enough_quota === 'boolean' ||
      typeof raw.credits_required === 'number' ||
      typeof raw.free_image_will_be_used === 'boolean' ||
      typeof raw.free_app_will_be_used === 'boolean' ||
      typeof raw.image_changed === 'boolean' ||
      typeof raw.app_changed === 'boolean';
    if (!hasExplicitShape) return null;

    return {
      image_changed: raw.image_changed === true,
      app_changed: raw.app_changed === true,
      free_image_will_be_used: raw.free_image_will_be_used === true,
      free_app_will_be_used: raw.free_app_will_be_used === true,
      credits_required: asNum(raw.credits_required, 0),
      current_credits: asNum(raw.current_credits, 0),
      has_enough_quota: raw.has_enough_quota !== false && raw.requires_trial_upgrade !== true,
      confirmation_message: String(raw.confirmation_message ?? ''),
      missing_credits: asNum(raw.missing_credits, 0),
      suggested_item_code:
        typeof raw.suggested_item_code === 'string'
          ? (raw.suggested_item_code as UpgradeItemCode)
          : raw.requires_trial_upgrade === true
            ? 'ACTIVATE_PLAN_100'
            : undefined,
    };
  }

  public async parseCustomersWithAi(
    payload: AiParseCustomersPayload,
  ): Promise<AiParseCustomersResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/ai/parse-customers', {
        method: 'POST',
        body: payload,
      }),
    );
    const customers = extractList<AiParseCustomersResponse['customers'][number]>(
      raw.customers ?? raw,
      ['customers', 'items'],
    );
    return {
      customers,
      usage: raw.usage ? (raw.usage as AiParseCustomersResponse['usage']) : undefined,
      ai_quota: raw.ai_quota ? normalizePartnerAiQuota(raw.ai_quota) : undefined,
    };
  }

  public async transcribeAudioWithAi(
    payload:
      | File
      | {
          audio_base64: string;
          filename?: string;
          mime_type?: string;
        },
  ): Promise<AiTranscribeResponse> {
    let raw: Record<string, unknown>;
    if (typeof File !== 'undefined' && payload instanceof File) {
      const form = new FormData();
      form.append('file', payload);
      raw = asRecord(
        await this.request<Record<string, unknown>>('/api/v1/partner/ai/transcribe', {
          method: 'POST',
          body: form,
          isFormData: true,
        }),
      );
    } else {
      raw = asRecord(
        await this.request<Record<string, unknown>>('/api/v1/partner/ai/transcribe', {
          method: 'POST',
          body: payload,
        }),
      );
    }
    const text = String(raw.transcript_text ?? raw.text ?? '');
    return {
      transcript_text: text,
      text,
      language: typeof raw.language === 'string' ? raw.language : 'pt',
      provider: typeof raw.provider === 'string' ? raw.provider : undefined,
      model: typeof raw.model === 'string' ? raw.model : undefined,
    };
  }

  public async bulkCreatePartnerCustomers(
    payload: BulkCustomersPayload,
  ): Promise<BulkCustomersResponse> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/partner/customers/bulk', {
        method: 'POST',
        body: payload,
      }),
    );
    const customers = extractList<CustomerItem>(raw.customers ?? raw, ['customers', 'items']);
    const quotasObj = asRecord(raw.quotas);
    return {
      created_count: asNum(raw.imported_count ?? raw.created_count, customers.length),
      customers,
      ai_quota:
        raw.ai_quota || quotasObj.ai
          ? normalizePartnerAiQuota(raw.ai_quota ?? quotasObj.ai)
          : undefined,
    };
  }

  // ===================== PORTAL PÚBLICO `nossacidade.site/:slug` & `/firevpn` =====================
  public async getPublicFireVpnInfo(): Promise<PublicFireVpnInfo> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>('/api/v1/public/firevpn-info', {
        skipAuth: true,
      }),
    );
    const shortCode =
      typeof raw.downloader_short_code === 'string' && raw.downloader_short_code.trim()
        ? raw.downloader_short_code.trim()
        : null;

    const rawModels = Array.isArray(raw.compatible_models) ? raw.compatible_models : [];
    const compatibleModels: PublicFireVpnCompatibleModel[] = rawModels
      .map((item): PublicFireVpnCompatibleModel | null => {
        if (typeof item === 'string' && item.trim()) {
          return {
            name: item.trim(),
            fire_os: 'Fire OS 6 / 7 / 8',
            compatible: true,
          };
        }
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const name = String(rec.name ?? rec.model ?? '').trim();
          if (!name) return null;
          return {
            name,
            fire_os: String(rec.fire_os ?? rec.os ?? 'Fire OS 6 / 7 / 8').trim(),
            compatible: rec.compatible !== false,
            notes: typeof rec.notes === 'string' ? rec.notes : undefined,
          };
        }
        return null;
      })
      .filter((item): item is PublicFireVpnCompatibleModel => Boolean(item));

    return {
      app_name:
        typeof raw.app_name === 'string' && raw.app_name.trim()
          ? raw.app_name.trim()
          : 'NewLauncher Fire VPN',
      version:
        typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.0.0',
      version_code: asNum(raw.version_code, 10000),
      package_name:
        typeof raw.package_name === 'string' && raw.package_name.trim()
          ? raw.package_name.trim()
          : 'com.newlauncher.firevpn',
      apk_download_url:
        typeof raw.apk_download_url === 'string' && raw.apk_download_url.trim()
          ? raw.apk_download_url.trim()
          : '/firevpn-apk',
      direct_r2_url:
        typeof raw.direct_r2_url === 'string' && raw.direct_r2_url.trim()
          ? raw.direct_r2_url.trim()
          : undefined,
      page_url:
        typeof raw.page_url === 'string' && raw.page_url.trim()
          ? raw.page_url.trim()
          : 'https://nossacidade.site/firevpn',
      downloader_short_code: shortCode,
      downloader_short_code_source:
        typeof raw.downloader_short_code_source === 'string'
          ? raw.downloader_short_code_source
          : shortCode
            ? 'DATABASE'
            : 'NONE',
      requires_activation_code: raw.requires_activation_code !== false,
      protected_apps_count: asNum(raw.protected_apps_count, 127),
      never_route_prefixes_count: asNum(raw.never_route_prefixes_count, 8),
      default_operation_mode: normalizeVpnOperationMode(raw.default_operation_mode),
      compatible_models: compatibleModels,
    };
  }

  public async getPublicCustomerInstall(code: string): Promise<PublicCustomerInstallInfo> {
    const cleanCode = code.trim();
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/public/install/${encodeURIComponent(cleanCode)}`,
        { skipAuth: true },
      ),
    );
    const theme = normalizeThemeConfig(raw.theme);
    const resolvedCode = String(raw.code ?? cleanCode);
    return {
      code: resolvedCode,
      public_url: String(raw.public_url ?? `https://nossacidade.site/${resolvedCode}`),
      customer_first_name: String(raw.customer_first_name ?? 'Cliente'),
      reseller_slug: String(raw.reseller_slug ?? ''),
      display_brand: String(raw.display_brand ?? 'NewLauncher TV'),
      logo_url: resolveSignedUrl(raw.logo_url),
      support_whatsapp:
        typeof raw.support_whatsapp === 'string' && raw.support_whatsapp.trim()
          ? raw.support_whatsapp.trim()
          : null,
      whatsapp_url:
        typeof raw.whatsapp_url === 'string' && raw.whatsapp_url.trim()
          ? raw.whatsapp_url.trim()
          : null,
      download_apk_url: String(
        raw.download_apk_url ?? '/downloads/newlauncher-tv-v5.1.0-release.apk',
      ),
      direct_apk_url:
        typeof raw.direct_apk_url === 'string' && raw.direct_apk_url.trim()
          ? raw.direct_apk_url.trim()
          : undefined,
      short_apk_url:
        typeof raw.short_apk_url === 'string' && raw.short_apk_url.trim()
          ? raw.short_apk_url.trim()
          : undefined,
      apk_version_name: String(raw.apk_version_name ?? '5.1.0'),
      tv_app_name:
        typeof raw.tv_app_name === 'string' && raw.tv_app_name.trim()
          ? raw.tv_app_name.trim()
          : null,
      has_tv_app_apk: raw.has_tv_app_apk === true,
      theme: {
        primaryColor: String(theme.primaryColor ?? '#0C5CAB'),
        accentColor: String(theme.accentColor ?? '#10b981'),
        backgroundColor: String(theme.backgroundColor ?? '#09090b'),
      },
    };
  }

  public async getPublicResellerPortal(slug: string): Promise<PublicResellerPortal> {
    const raw = asRecord(
      await this.request<Record<string, unknown>>(
        `/api/v1/public/resellers/${encodeURIComponent(slug.trim().toLowerCase())}`,
        { skipAuth: true },
      ),
    );
    const theme = normalizeThemeConfig(raw.theme);
    const carouselSlides = normalizeCarouselSlides(raw.carousel_slides) ?? theme.carousel_slides;
    const heroBanners = normalizeHeroBanners(raw.hero_banners) ?? theme.hero_banners;
    const showHeroText =
      typeof raw.show_hero_text === 'boolean'
        ? raw.show_hero_text
        : typeof theme.show_hero_text === 'boolean'
          ? theme.show_hero_text
          : undefined;
    return {
      ...(raw as unknown as PublicResellerPortal),
      slug: String(raw.slug ?? slug),
      public_url: String(raw.public_url ?? ''),
      brand_name: String(raw.brand_name ?? raw.display_brand ?? 'NewLauncher'),
      display_brand: String(raw.display_brand ?? raw.brand_name ?? 'NewLauncher'),
      primary_button_label: String(raw.primary_button_label ?? 'Assistir TV'),
      banner_title:
        typeof raw.banner_title === 'string'
          ? raw.banner_title
          : raw.banner_title === null
            ? null
            : undefined,
      banner_subtitle:
        typeof raw.banner_subtitle === 'string'
          ? raw.banner_subtitle
          : raw.banner_subtitle === null
            ? null
            : undefined,
      show_hero_text: showHeroText,
      hero_banners: heroBanners,
      carousel_slides: carouselSlides,
      download_apk_url: String(raw.download_apk_url ?? '/downloads/newlauncher-tv-v5.1.0-release.apk'),
      logo_url: resolveSignedUrl(raw.logo_url),
      banner_image_url: resolveSignedUrl(raw.banner_image_url),
      background_url: resolveSignedUrl(raw.background_url),
      theme,
    };
  }

  public checkSlugAvailability(slug: string): Promise<SlugAvailabilityResponse> {
    return this.request<SlugAvailabilityResponse>(
      `/api/v1/public/slug-availability/${encodeURIComponent(slug.trim().toLowerCase())}`,
      { skipAuth: true },
    );
  }

  public getPartnerSlug(): Promise<PartnerSlugInfo> {
    return this.request<PartnerSlugInfo>('/api/v1/partner/slug');
  }

  public updatePartnerSlug(slug: string): Promise<PartnerSlugInfo> {
    return this.request<PartnerSlugInfo>('/api/v1/partner/slug', {
      method: 'PATCH',
      body: { slug },
    });
  }

  // ===================== INTEGRAÇÃO BIDIRECIONAL CRM SYNC =====================
  public getPartnerCrmSyncConfig(): Promise<CrmSyncConfig> {
    return this.request<CrmSyncConfig>('/api/v1/partner/crm-sync/config');
  }

  public updatePartnerCrmSyncConfig(payload: UpdateCrmSyncConfigPayload): Promise<CrmSyncConfig> {
    return this.request<CrmSyncConfig>('/api/v1/partner/crm-sync/config', {
      method: 'PUT',
      body: payload,
    });
  }

  public testPartnerCrmSync(): Promise<CrmSyncTestResponse> {
    return this.request<CrmSyncTestResponse>('/api/v1/partner/crm-sync/test', {
      method: 'POST',
      body: {},
    });
  }

  public triggerPartnerCrmSyncNow(): Promise<CrmSyncNowResponse> {
    return this.request<CrmSyncNowResponse>('/api/v1/partner/crm-sync/sync-now', {
      method: 'POST',
      body: {},
    });
  }

  public getMasterResellerCrmSync(tenantId: string): Promise<MasterCrmSyncConfig> {
    return this.request<MasterCrmSyncConfig>(
      `/api/v1/master/resellers/${encodeURIComponent(tenantId)}/crm-sync`,
    );
  }

  public updateMasterResellerCrmSync(
    tenantId: string,
    payload: UpdateCrmSyncConfigPayload,
  ): Promise<MasterCrmSyncConfig> {
    return this.request<MasterCrmSyncConfig>(
      `/api/v1/master/resellers/${encodeURIComponent(tenantId)}/crm-sync`,
      {
        method: 'PUT',
        body: payload,
      },
    );
  }

  public testMasterResellerCrmSync(tenantId: string): Promise<CrmSyncTestResponse> {
    return this.request<CrmSyncTestResponse>(
      `/api/v1/master/resellers/${encodeURIComponent(tenantId)}/crm-sync/test`,
      {
        method: 'POST',
        body: {},
      },
    );
  }

  public triggerMasterResellerCrmSyncNow(tenantId: string): Promise<CrmSyncNowResponse> {
    return this.request<CrmSyncNowResponse>(
      `/api/v1/master/resellers/${encodeURIComponent(tenantId)}/crm-sync/sync-now`,
      {
        method: 'POST',
        body: {},
      },
    );
  }
}

export const apiClient = new NewLauncherApiClient();
