export type UserRole = 'super_admin' | 'reseller_owner' | 'reseller_tech';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  tenant_id: string | null;
  home_tenant_id?: string | null;
  tenant_slug?: string | null;
  public_page_url?: string | null;
  mfa_enabled?: boolean;
  status?: string;
  permissions?: string[];
  brand_name?: string;
  crm_sync_allowed?: boolean;
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface LoginResponseData {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: AuthUser;
  mfa_required?: boolean;
  temp_token?: string;
}

export interface RegisterPartnerPayload {
  name: string;
  brand_name?: string;
  slug?: string;
  email: string;
  password: string;
  whatsapp?: string;
}

export interface RegisterPartnerResponseData extends LoginResponseData {
  tenant?: {
    id: string;
    slug: string;
    name: string;
    billing_mode: BillingMode;
    plan_name: string;
    plan_price_brl: number;
    max_clients: number;
    plan_expires_at?: string | null;
  };
  plan_summary?: PlanSummary;
}

export interface MfaSetupResponse {
  secret: string;
  otpauth_uri: string;
  otpauth_url?: string;
}

export interface MasterOverview {
  devices_total: number;
  devices_online: number;
  devices_playing: number;
  devices_offline: number;
  devices_pending: number;
  devices_blocked: number;
  direct_connections_count: number;
  vpn_active_count: number;
  measured_vpn_rx_bytes: number;
  measured_vpn_tx_bytes: number;
  measured_vpn_total_bytes: number;
  estimated_saved_bytes: number;
  is_estimate_saved: boolean;
  estimated_saved_label?: string;
  period_month?: string;
  period_scope?: 'month' | 'all';
  vpn_capacity_total_devices: number;
  vpn_capacity_used_devices: number;
  vpn_capacity_available_devices: number;
  resellers_total: number;
  resellers_active: number;
  licenses_active: number;
  revenue_cents: number;
  updates_pending: number;
  installation_failures: number;
  alerts_open: number;
  alerts_critical: number;
}

export type BillingMode = 'TRIAL' | 'FIXED_PLAN' | 'CREDITS';

export interface PlanSummary {
  billing_mode: BillingMode;
  plan_name: string;
  plan_price_brl: number;
  max_clients: number;
  active_clients_count: number;
  remaining_slots: number;
  plan_expires_at?: string | null;
  is_trial?: boolean;
  trial_expired?: boolean;
  plan_expired?: boolean;
  remaining_seconds?: number | null;
  crm_sync_allowed?: boolean;
}

export interface CreateResellerPayload {
  name: string;
  slug: string;
  brand_name?: string;
  owner_email: string;
  owner_password: string;
  unit_price_cents?: number;
  initial_credits?: number;
  billing_mode?: BillingMode;
  start_as_trial?: boolean;
  trial_hours?: number;
  plan_name?: string;
  plan_price_brl?: number;
  max_clients?: number;
  plan_expires_at?: string | null;
  support_whatsapp?: string;
  support_email?: string;
  justification?: string;
}

export interface UpdateResellerPayload {
  name?: string;
  status?: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  unit_price_cents?: number;
  brand_name?: string;
  default_offline_grace_hours?: number;
  billing_mode?: BillingMode;
  plan_name?: string;
  plan_price_brl?: number;
  max_clients?: number;
  plan_expires_at?: string | null;
  activate_fixed_plan?: boolean;
  extend_trial_hours?: number;
  justification?: string;
}

export interface PartnerOnboardingChecklist {
  has_tv_app: boolean;
  has_real_whatsapp_and_pix: boolean;
  has_first_customer: boolean;
  completed_count: number;
  total_steps: number;
  all_completed: boolean;
}

export interface PartnerOverview {
  tenant_id: string;
  tenant_slug?: string | null;
  public_page_url?: string | null;
  brand_name?: string;
  credit_balance: number;
  unit_price_cents?: number;
  customers_total: number;
  devices_total: number;
  devices_online: number;
  devices_playing: number;
  devices_offline: number;
  devices_pending: number;
  devices_blocked: number;
  direct_connections_count: number;
  vpn_active_count: number;
  licenses_active: number;
  licenses_suspended: number;
  measured_vpn_bytes: number;
  estimated_saved_bytes: number;
  is_estimate_saved: boolean;
  period_month?: string;
  period_scope?: 'month' | 'all';
  updates_pending: number;
  installation_failures: number;
  alerts_open: number;
  plan_summary?: PlanSummary;
  onboarding_checklist?: PartnerOnboardingChecklist;
}

export interface ResellerItem {
  id: string;
  tenant_id?: string;
  slug: string;
  name: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  plan_type?: string;
  billing_mode?: BillingMode;
  plan_name?: string;
  plan_price_brl?: number;
  max_clients?: number;
  plan_expires_at?: string | null;
  is_trial?: boolean;
  trial_expired?: boolean;
  remaining_seconds?: number | null;
  brand_name?: string;
  support_whatsapp?: string;
  support_email?: string;
  credit_balance: number;
  unit_price_cents: number;
  default_offline_grace_hours?: number;
  devices_count?: number;
  customers_count?: number;
  licenses_count?: number;
  active_licenses_count?: number;
  owner_email?: string;
  created_at?: string;
  // Campos e resumo de cotas v4.0
  plan_activated_at?: string | null;
  change_credits?: number;
  free_image_quota_total?: number;
  free_image_quota_used?: number;
  free_app_quota_total?: number;
  free_app_quota_used?: number;
  free_pix_quota_total?: number;
  free_pix_quota_used?: number;
  ai_free_until?: string | null;
  ai_paid_until?: string | null;
  ai_demo_used?: number;
  ai_cycle_registrations_used?: number;
  ai_total_registrations?: number;
  quota_summary?: PartnerQuotaSummary;
  crm_sync_allowed?: boolean;
  crm_sync_enabled?: boolean;
}

export interface CustomerDeviceSummary {
  id: string;
  alias?: string | null;
  model: string;
  local_ip?: string | null;
  public_ip?: string | null;
  online_status: DeviceOnlineStatus;
  launcher_locked?: boolean;
  lock_message?: string | null;
  device_type?: DeviceType;
  vpn_operation_mode?: VpnOperationMode;
}

export type CustomerDueStatus = 'OK' | 'DUE_SOON' | 'OVERDUE';

export interface CustomerItem {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
  status: string;
  devices_count?: number;
  billing_due_day?: number | null;
  next_due_date?: string | null;
  monthly_price_brl?: number;
  pix_cent_code?: number | null;
  effective_pix_amount_brl?: number;
  show_due_date_on_tv?: boolean;
  due_status?: CustomerDueStatus;
  days_until_due?: number | null;
  tv_username?: string | null;
  tv_password?: string | null;
  protected_doc?: string | null;
  has_protected_data?: boolean;
  auto_lock_on_overdue?: boolean;
  devices?: CustomerDeviceSummary[];
  quick_install_code?: string | null;
  quick_install_url?: string | null;
  direct_apk_url?: string | null;
  short_apk_url?: string | null;
  download_apk_url?: string | null;
  last_download_ip?: string | null;
  last_download_at?: string | null;
  created_at?: string;
}

export type PixKeyType = 'PHONE' | 'CPF' | 'CNPJ' | 'EMAIL' | 'RANDOM';

export interface PixConfig {
  enabled: boolean;
  pix_key: string;
  pix_key_type: PixKeyType;
  merchant_name: string;
  merchant_city: string;
  default_amount_brl: number;
  show_pix_on_tv: boolean;
  support_whatsapp: string;
  use_unique_cents?: boolean;
  webhook_token?: string;
  webhook_url?: string;
  webhook_url_with_token?: string;
  sample_brcode?: string;
  auto_unlock_on_payment: boolean;
}

export interface PixNotificationTestPayload {
  notification_text: string;
  bank_name?: string;
  dry_run?: boolean;
}

export interface PixNotificationTestResponse {
  parsed: {
    isIncomingPix: boolean;
    ignoredReason?: string | null;
    amountBrl?: number | null;
    payerName?: string | null;
    bankName?: string | null;
  };
  matched: boolean;
  match_strategy: string;
  matched_customer: { id: string; name: string } | null;
  dry_run: boolean;
  applied: boolean;
  next_due_date?: string | null;
  unlocked_devices_count?: number;
}

export interface PixPaymentItem {
  id: string;
  tenant_id: string;
  customer_id?: string | null;
  customer_name?: string | null;
  device_id?: string | null;
  txid: string;
  amount_brl: number;
  pix_key: string;
  brcode_payload?: string | null;
  status: 'PENDING' | 'PAID' | 'CANCELLED';
  source: 'DIRECT_KEY' | 'WEBHOOK' | 'MANUAL_CONFIRM';
  payer_name?: string | null;
  paid_at?: string | null;
  created_at: string;
}

export interface PixPaymentsResponse {
  summary: {
    paid_count: number;
    paid_total_brl: number;
    pending_count: number;
  };
  payments: PixPaymentItem[];
}

export type CarouselSlideType = 'BANNER' | 'WHATSAPP' | 'PIX';

export interface CarouselSlide {
  id: string;
  type: CarouselSlideType;
  badge: string;
  title: string;
  subtitle: string;
  image_asset_id?: string | null;
  image_url?: string | null;
  show_text?: boolean;
  qr_content?: string | null;
  duration_sec: number;
  enabled: boolean;
}

export interface HeroBannerItem {
  id: string;
  image_asset_id?: string | null;
  image_url?: string | null;
  title?: string;
  subtitle?: string;
  show_text?: boolean;
  duration_sec?: number;
  enabled?: boolean;
}

export interface MarkCustomerPaidResponse {
  payment?: PixPaymentItem;
  next_due_date?: string | null;
  unlocked_devices_count?: number;
  due_status?: CustomerDueStatus;
  days_until_due?: number | null;
  due_label?: string;
  due_tone?: string;
  [key: string]: unknown;
}

export type FrontShortcutIconType =
  | 'youtube'
  | 'netflix'
  | 'prime'
  | 'globoplay'
  | 'disney'
  | 'clean'
  | 'cleaner'
  | 'CLEANER'
  | 'apps'
  | 'more_apps'
  | 'MORE_APPS'
  | 'tv'
  | 'TV'
  | (string & {});

export interface FrontShortcutItem {
  id: string;
  label: string;
  subtitle: string;
  package_name: string;
  icon_type: FrontShortcutIconType;
  enabled: boolean;
}

export interface DirectMessagePayload {
  id?: string;
  title: string;
  body: string;
  show_qr?: boolean;
  qr_mode?: 'WHATSAPP' | 'PIX' | 'NONE';
  sent_at?: string;
}

export type DeviceOnlineStatus = 'ONLINE' | 'PLAYING' | 'OFFLINE' | 'PENDING' | 'BLOCKED';
export type DeviceVpnStatus = 'OFF' | 'CONNECTING' | 'ACTIVE' | 'FAILED' | 'RESTRICTED' | 'UNSUPPORTED';
export type DeviceType = 'TV_BOX_LAUNCHER' | 'FIRESTICK_VPN_ONLY';
export type VpnOperationMode = 'AUTO_ON_BLOCK' | 'FIXED_24H';

export type CleanExecutionMode =
  | 'DEVICE_OWNER_SILENT'
  | 'GUIDED_USER_UNINSTALL'
  | 'CACHE_AND_PROCESS_ONLY';

export type CleanTriggerSource = 'USER_CLICK' | 'REMOTE_COMMAND';

export type CleanHealthStatus = 'UNKNOWN' | 'CLEAN' | 'ATTENTION' | 'FIRMWARE_RISK';

export interface CleanReportRecord {
  report_id: string;
  event_type: string;
  device_id: string;
  tenant_id: string;
  mode: CleanExecutionMode;
  triggered_by: CleanTriggerSource;
  health_status: Exclude<CleanHealthStatus, 'UNKNOWN'>;
  total_apps_scanned: number;
  safe_apps_preserved: number;
  threats_detected: number;
  threats_removed: number;
  system_droppers_detected: number;
  background_processes_killed: number;
  freed_cache_mb: number;
  ram_before_mb: number;
  ram_after_mb: number;
  duration_ms: number;
  removed_packages: string[];
  remaining_risk_packages: string[];
  system_dropper_packages: string[];
  preserved_safe_packages: string[];
  firmware_compromise_signals?: string[];
  recorded_at: string;
}

export interface DeviceCleanHistoryResponse {
  device_id: string;
  health_status: CleanHealthStatus;
  last_clean_at: string | null;
  total_cleans: number;
  total_threats_removed: number;
  total_freed_mb: number;
  latest_report: CleanReportRecord | null;
  history: CleanReportRecord[];
}

export interface LauncherThemeConfig {
  primaryColor?: string;
  accentColor?: string;
  surfaceColor?: string;
  backgroundColor?: string;
  textColor?: string;
  iconStyle?: 'rounded' | 'sharp' | 'glass';
  // Aliases canônicos do seed/backend
  primary?: string;
  accent?: string;
  background?: string;
  surface?: string;
  text?: string;
  // Extensões v3.0
  carousel_slides?: CarouselSlide[];
  front_shortcuts?: FrontShortcutItem[];
  support_whatsapp?: string;
  show_pix_on_tv?: boolean;
  show_due_date_on_tv?: boolean;
  // Extensões v4.1 — Limpar TV Turbo (Zero-Root & Anti-Vírus)
  cleaner_keep_standard_streaming?: boolean;
  cleaner_auto_boost_on_tv_launch?: boolean;
  cleaner_auto_boost_on_boot?: boolean;
  // Extensões v4.3 — Abertura Direta na TV (Modo Fácil no Controle Remoto)
  auto_open_tv_on_start?: boolean;
  auto_open_tv_delay_sec?: number;
  // Extensões v4.3 — Banners livres e Modo Somente Imagem
  show_hero_text?: boolean;
  hero_banners?: HeroBannerItem[];
}

export interface LauncherLayoutConfig {
  mode?: 'hero-cards' | 'grid' | 'compact';
  heroRatio?: string;
  showClock?: boolean;
  showNetworkBadge?: boolean;
  announcement?: string;
  auto_open_tv_on_start?: boolean;
  auto_open_tv_delay_sec?: number;
}

export interface LauncherProfile {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  scope: 'TENANT_DEFAULT' | 'GROUP' | 'DEVICE';
  target_id?: string | null;
  name: string;
  version: number;
  parent_profile_id?: string | null;
  display_brand: string;
  primary_button_label: string;
  tv_app_package?: string | null;
  show_common_apps_section: boolean;
  common_apps?: string[];
  common_apps_json?: string | string[];
  theme?: LauncherThemeConfig;
  theme_json?: string | LauncherThemeConfig;
  layout?: LauncherLayoutConfig;
  layout_json?: string | LauncherLayoutConfig;
  carousel_slides?: CarouselSlide[];
  front_shortcuts?: FrontShortcutItem[];
  support_whatsapp?: string | null;
  show_pix_on_tv?: boolean;
  show_due_date_on_tv?: boolean;
  cleaner_keep_standard_streaming?: boolean;
  cleaner_auto_boost_on_tv_launch?: boolean;
  cleaner_auto_boost_on_boot?: boolean;
  auto_open_tv_on_start?: boolean;
  auto_open_tv_delay_sec?: number;
  show_hero_text?: boolean;
  hero_banners?: HeroBannerItem[];
  banner_title?: string | null;
  banner_subtitle?: string | null;
  banner_image_asset_id?: string | null;
  banner_image_url?: string | null;
  logo_asset_id?: string | null;
  logo_url?: string | null;
  background_asset_id?: string | null;
  background_url?: string | null;
  support_contact?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export type DeviceAttentionLevel = 'OK' | 'WARNING' | 'CRITICAL';

export interface DeviceLastHeartbeatSummary {
  network_type?: string | null;
  wifi_rssi?: number | null;
  ram_free_mb?: number | null;
  storage_free_mb?: number | null;
  storage_total_mb?: number | null;
  state?: string | null;
  reported_at?: string | null;
}

export interface DeviceStorageTopApp {
  package_name: string;
  label: string;
  total_mb: number;
  app_mb: number;
  data_mb: number;
  cache_mb: number;
  is_system?: boolean;
  is_tv_app?: boolean;
  is_risk?: boolean;
}

export interface IspBlockProbeResult {
  checked_at?: string | null;
  system_dns_ok?: boolean | null;
  doh_dns_ok?: boolean | null;
  dns_hijack_suspected?: boolean | null;
  direct_tv_ok?: boolean | null;
  control_plane_ok?: boolean | null;
  blocked_endpoints?: string[];
  details?: string | null;
}

export interface DeviceItem {
  id: string;
  tenant_id: string;
  tenant_name?: string;
  reseller_name?: string;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_tv_username?: string | null;
  device_owner_active?: boolean;
  alias?: string | null;
  model: string;
  manufacturer?: string;
  android_version?: string;
  api_level?: number;
  firmware_build?: string;
  abi?: string;
  ram_mb?: number;
  storage_total_mb?: number;
  storage_free_mb?: number;
  resolution?: string;
  local_ip?: string;
  public_ip?: string | null;
  current_launcher?: string;
  launcher_version?: string;
  tv_app_package?: string | null;
  tv_app_version?: string | null;
  tv_app_cert_sha256?: string | null;
  is_default_home?: boolean | null;
  install_non_market_apps?: number | null;
  online_status: DeviceOnlineStatus;
  vpn_status: DeviceVpnStatus;
  direct_ok?: boolean;
  license_id?: string | null;
  license_status?: string;
  license_plan?: string;
  alerts_count?: number;
  open_alerts_count?: number;
  clean_health_status?: CleanHealthStatus;
  last_clean_at?: string | null;
  remaining_risk_count?: number;
  launcher_locked?: boolean;
  lock_message?: string | null;
  locked_at?: string | null;
  direct_message_json?: string | DirectMessagePayload | null;
  last_seen_at?: string | null;
  last_config_sync_at?: string | null;
  created_at?: string;
  // v4.4.0 — Personalização Individual + Saúde / Atenção Proativa
  has_visual_override?: boolean;
  visual_override_banner_url?: string | null;
  visual_override_updated_at?: string | null;
  last_heartbeat?: DeviceLastHeartbeatSummary | null;
  pending_commands_count?: number;
  failed_commands_count?: number;
  attention_level?: DeviceAttentionLevel;
  attention_reason?: string | null;
  launcher_profile?: Partial<LauncherProfile> | null;
  visual_preview?: {
    display_brand?: string;
    primary_button_label?: string;
    banner_title?: string | null;
    banner_subtitle?: string | null;
    logo_url?: string | null;
    banner_image_url?: string | null;
    background_url?: string | null;
    theme?: LauncherThemeConfig;
    layout?: LauncherLayoutConfig;
  } | null;
  // v5.0.0 — Blindagem, Quarentena, Escudo DNS, Storage Top 15 & ISP Probe
  accessibility_enabled?: boolean;
  usage_stats_enabled?: boolean;
  quarantine_enabled?: boolean;
  quarantined_packages?: string[];
  quarantine_blocks_count?: number;
  dns_shield_enabled?: boolean;
  storage_top_apps?: DeviceStorageTopApp[];
  isp_block_probe?: IspBlockProbeResult | null;
  tv_app_self_heal_events?: number;
  // Fire VPN v1.0.0 — Tipo do aparelho e modo de operação da VPN seletiva
  device_type?: DeviceType;
  vpn_operation_mode?: VpnOperationMode;
}

export type DeviceScope = 'partner' | 'master';

export type PinnedCardMessageValue =
  | string
  | {
      badge?: string;
      title: string;
      subtitle?: string;
    };

export interface DeviceVisualOverridePayload {
  banner_asset_id?: string | null;
  banner_image_asset_id?: string | null;
  background_asset_id?: string | null;
  logo_asset_id?: string | null;
  banner_title?: string | null;
  banner_subtitle?: string | null;
  show_hero_text?: boolean | null;
  display_brand?: string | null;
  primary_button_label?: string | null;
  accent_color?: string | null;
  primary_color?: string | null;
  pinned_card_message?: PinnedCardMessageValue | null;
  carousel_slides?: CarouselSlide[] | null;
  auto_open_tv_seconds?: number | null;
  auto_open_tv_on_start?: boolean | null;
  auto_open_tv_delay_sec?: number | null;
  sync_now?: boolean;
  justification?: string;
}

export interface DeviceVisualOverrideState {
  banner_asset_id?: string | null;
  background_asset_id?: string | null;
  logo_asset_id?: string | null;
  banner_image_url?: string | null;
  background_url?: string | null;
  logo_url?: string | null;
  banner_title?: string | null;
  banner_subtitle?: string | null;
  show_hero_text?: boolean | null;
  display_brand?: string | null;
  primary_button_label?: string | null;
  accent_color?: string | null;
  primary_color?: string | null;
  pinned_card_message?: PinnedCardMessageValue | null;
  carousel_slides?: CarouselSlide[] | null;
  auto_open_tv_seconds?: number | null;
  auto_open_tv_on_start?: boolean | null;
}

export interface DeviceVisualOverrideResponse {
  device_id?: string;
  has_override: boolean;
  updated_at: string | null;
  override: DeviceVisualOverrideState;
  inherited_profile: LauncherProfile | null;
  effective_profile: LauncherProfile | null;
  sync_command?: RemoteCommandRecord | null;
}

export type DiagnosticIssueSeverity = 'CRITICAL' | 'WARNING' | 'INFO' | 'OK';

export type DiagnosticActionType =
  | 'RUN_DEVICE_CLEAN'
  | 'ENABLE_TV_VPN'
  | 'UPDATE_LAUNCHER'
  | 'INSTALL_TV_APP'
  | 'UNLOCK_LAUNCHER'
  | 'SYNC_CONFIG'
  | 'COLLECT_DIAGNOSTICS'
  | 'COPY_WHATSAPP'
  | 'OPEN_ACCESSIBILITY_GUIDE'
  | 'CLEAR_TV_APP_CACHE'
  | 'START_REMOTE_ASSIST'
  | 'ENABLE_DNS_SHIELD'
  | 'QUARANTINE_PARASITES'
  | 'NONE';

export interface DiagnosticIssueItem {
  code: string;
  severity: DiagnosticIssueSeverity;
  title: string;
  description: string;
  recommendation?: string | null;
  action_type: DiagnosticActionType;
  action_label: string;
}

export interface DiagnosticEventItem {
  ts?: string;
  timestamp?: string;
  at?: string;
  level?: string;
  category?: string;
  code?: string;
  message: string;
  details?: string | null;
}

export interface DiagnosticInstalledAppItem {
  package_name: string;
  label?: string;
  version_name?: string | null;
  version_code?: number | null;
  is_tv_app?: boolean;
}

export interface DiagnosticSnapshotPayload {
  triggered_by?: string | null;
  collected_at?: string | null;
  command_id?: string | null;
  network_type?: string | null;
  wifi_rssi?: number | null;
  wifi_rssi_dbm?: number | null;
  wifi_link_speed_mbps?: number | null;
  wifi_frequency_mhz?: number | null;
  local_ip?: string | null;
  public_ip?: string | null;
  has_ipv4?: boolean | null;
  has_ipv6?: boolean | null;
  dns_ok?: boolean | null;
  internet_ok?: boolean | null;
  tv_endpoint_ok?: boolean | null;
  dns_servers?: string[];
  server_latency_ms?: number | null;
  jitter_ms?: number | null;
  download_mbps?: number | null;
  third_party_vpn_active?: boolean | null;
  vpn_permission_granted?: boolean | null;
  ram_total_mb?: number | null;
  ram_free_mb?: number | null;
  ram_spoofed?: boolean | null;
  storage_total_mb?: number | null;
  storage_free_mb?: number | null;
  storage_spoofed?: boolean | null;
  uptime_sec?: number | null;
  clock_skew_sec?: number | null;
  timezone_id?: string | null;
  device_time_iso?: string | null;
  is_device_owner?: boolean | null;
  is_default_home?: boolean | null;
  current_home_package?: string | null;
  install_non_market_apps?: number | null;
  is_screen_on?: boolean | null;
  android_version?: string | null;
  api_level?: number | null;
  launcher_version?: string | null;
  launcher_version_code?: number | null;
  tv_app_package?: string | null;
  tv_app_installed?: boolean | null;
  tv_app_version?: string | null;
  tv_app_version_code?: number | null;
  tv_app_cert_sha256?: string | null;
  third_party_apps?: DiagnosticInstalledAppItem[];
  active_parasites?: string[];
  system_droppers?: string[];
  firmware_compromise_signals?: string[];
  recent_events?: DiagnosticEventItem[];
  // v5.0.0 — Blindagem, Storage Top 15 & Teste de Bloqueio de Operadora
  accessibility_enabled?: boolean | null;
  usage_stats_enabled?: boolean | null;
  quarantine_enabled?: boolean | null;
  quarantined_packages?: string[];
  quarantine_blocks_count?: number | null;
  dns_shield_enabled?: boolean | null;
  storage_top_apps?: DeviceStorageTopApp[];
  isp_block_probe?: IspBlockProbeResult | null;
  tv_app_self_heal_events?: number | null;
  [key: string]: unknown;
}

export interface DeviceDiagnosticSnapshotRecord {
  id: string;
  device_id?: string;
  triggered_by?: string | null;
  created_at: string;
  payload: DiagnosticSnapshotPayload;
  summary?: DeviceDiagnosticsAnalysis | Record<string, unknown> | null;
}

export interface DeviceHeartbeatRecord {
  id?: string;
  state?: string | null;
  is_playing?: boolean;
  network_type?: string | null;
  wifi_rssi?: number | null;
  vpn_active?: boolean;
  ram_free_mb?: number | null;
  storage_free_mb?: number | null;
  storage_total_mb?: number | null;
  rx_bytes?: number;
  tx_bytes?: number;
  direct_ok?: boolean | null;
  reported_at: string;
}

export interface DeviceConnectivityEventRecord {
  id?: string;
  previous_state?: string | null;
  new_state?: string | null;
  event_type?: string | null;
  reason_code?: string | null;
  direct_ok?: boolean | null;
  vpn_active?: boolean | null;
  severity?: string | null;
  message?: string | null;
  details?: Record<string, unknown> | null;
  occurred_at?: string;
  created_at?: string;
}

export interface CatalogTvAppInfo {
  package_name: string;
  name: string;
  latest_version_name: string | null;
  latest_version_code: number | null;
  cert_sha256: string | null;
}

export interface DiagnosticsDeviceInfo extends DeviceItem {
  capabilities?: Record<string, unknown> | null;
  license?: Record<string, unknown> | null;
  vpn_policy?: Record<string, unknown> | null;
  catalog_tv_app?: CatalogTvAppInfo | null;
}

export interface DeviceDiagnosticsAnalysis {
  health_score: number;
  overall_status: DeviceAttentionLevel;
  storage_spoofed: boolean;
  ram_spoofed: boolean;
  storage_drop_percent_7d: number | null;
  whatsapp_summary_text: string;
  issues: DiagnosticIssueItem[];
}

export interface DeviceDiagnosticsResponse {
  device: DiagnosticsDeviceInfo;
  support_fast_poll_active?: boolean;
  latest_launcher_version?: string;
  latest_launcher_version_code?: number;
  latest_snapshot: DeviceDiagnosticSnapshotRecord | null;
  recent_heartbeats: DeviceHeartbeatRecord[];
  recent_commands: RemoteCommandRecord[];
  recent_connectivity_events: DeviceConnectivityEventRecord[];
  recent_vpn_sessions?: Array<Record<string, unknown>>;
  open_alerts?: Array<Record<string, unknown>>;
  latest_clean_report: CleanReportRecord | null;
  analysis: DeviceDiagnosticsAnalysis;
}

export interface LicenseEntitlement {
  id: string;
  license_id: string;
  application_id: string;
  package_name?: string;
  application_name?: string;
  app_name?: string;
  is_primary_tv: boolean;
  vpn_authorized: boolean;
  status: string;
}

export interface LicenseItem {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  device_id?: string | null;
  device_alias?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  plan_type: 'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'TRIAL';
  status: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED';
  starts_at?: string;
  expires_at?: string | null;
  offline_grace_hours: number;
  credits_charged?: number;
  entitlements?: LicenseEntitlement[];
  created_at?: string;
}

export interface CreditTransaction {
  id: string;
  tenant_id: string;
  actor_user_id?: string;
  idempotency_key: string;
  type: 'PURCHASE' | 'GRANT' | 'CONSUME_LICENSE' | 'CONSUME_EXTRA_APP' | 'REFUND' | 'ADJUST';
  amount: number;
  balance_before: number;
  balance_after: number;
  reference_type?: string;
  reference_id?: string;
  notes?: string;
  created_at: string;
}

export interface ApplicationVersion {
  id: string;
  application_id: string;
  version_code: number;
  version_name: string;
  cert_sha256?: string;
  file_sha256?: string;
  size_bytes?: number;
  min_sdk?: number;
  supported_abis?: string[];
  supported_abis_json?: string | string[];
  permissions?: string[];
  permissions_json?: string | string[];
  channel: 'TEST' | 'PRODUCTION';
  rollout_percent: number;
  risk_report?: Record<string, unknown>;
  risk_report_json?: string | Record<string, unknown>;
  status: string;
  download_url?: string;
  signed_download_url?: string;
  created_at?: string;
}

export interface ApplicationItem {
  id: string;
  tenant_id?: string | null;
  name: string;
  package_name: string;
  category: 'COMMERCIAL_TV' | 'LAUNCHER' | 'UTILITY';
  is_commercial: boolean;
  requires_extra_license: boolean;
  default_vpn_eligible: boolean;
  diagnostic_endpoints?: string[];
  status: string;
  versions?: ApplicationVersion[];
  created_at?: string;
}

export interface EndpointProbeTestResponse {
  endpoint: string;
  normalized_url: string;
  reachable: boolean;
  http_status_code: number | null;
  latency_ms: number | null;
  error_code: string | null;
  message: string;
}

export interface ProtectedApplicationItem {
  id: string;
  package_name: string;
  display_name: string;
  category: string;
  reason: string;
  immutable: boolean;
  created_at?: string;
}

export interface VpnServerItem {
  id: string;
  name: string;
  provider: string;
  region: string;
  city: string;
  endpoint_host: string;
  wg_port: number;
  public_key: string;
  subnet_cidr?: string;
  nominal_capacity_devices: number;
  measured_capacity_mbps: number;
  monthly_traffic_limit_gb: number;
  operational_limit_percent: number;
  active_devices_count: number;
  current_bandwidth_mbps: number;
  monthly_traffic_used_gb: number;
  latency_ms?: number | null;
  health_status: 'HEALTHY' | 'DEGRADED' | 'OVERLOADED' | 'OFFLINE';
  priority: number;
  enabled: boolean;
  last_check_at?: string | null;
}

export interface InstallationJobItem {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  customer_id?: string | null;
  device_id?: string | null;
  target_ip?: string | null;
  clean_mode: 'NONE' | 'FAST' | 'DEEP' | 'FACTORY_RESET';
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'RESUMED';
  progress_percent: number;
  current_step?: string | null;
  started_at?: string;
  finished_at?: string | null;
}

export interface UpdateJobItem {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  device_id: string;
  device_alias?: string | null;
  application_id: string;
  app_name?: string | null;
  package_name?: string | null;
  target_version_id: string;
  version_name?: string | null;
  channel: 'TEST' | 'PRODUCTION';
  status: 'PENDING' | 'DOWNLOADING' | 'VERIFIED' | 'INSTALLED' | 'FAILED' | 'DEFERRED';
  error_message?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AlertItem {
  id: string;
  tenant_id?: string | null;
  device_id?: string | null;
  vpn_server_id?: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  category: string;
  fingerprint?: string;
  title: string;
  message: string;
  occurrence_count: number;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  first_seen_at?: string;
  last_seen_at?: string;
}

export interface AuditLogItem {
  id: string;
  actor_user_id: string;
  actor_role: string;
  target_tenant_id?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  justification?: string | null;
  ip_address?: string | null;
  before_json?: string | Record<string, unknown> | null;
  after_json?: string | Record<string, unknown> | null;
  created_at: string;
}

export interface SecurityEventItem {
  id: string;
  tenant_id?: string | null;
  actor_user_id?: string | null;
  device_id?: string | null;
  event_type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  ip_address?: string | null;
  details?: Record<string, unknown> | null;
  details_json?: string | Record<string, unknown> | null;
  created_at: string;
}

export interface BandwidthMetricsResponse {
  period_month?: string;
  period_scope?: 'month' | 'all';
  measured_vpn_rx_bytes: number;
  measured_vpn_tx_bytes: number;
  measured_vpn_total_bytes: number;
  estimated_saved_bytes: number;
  is_estimate_saved: boolean;
  estimation_disclaimer?: string;
  direct_sessions_count: number;
  vpn_sessions_count: number;
  by_server: Array<{
    vpn_server_id: string;
    server_name?: string;
    city?: string;
    health_status?: string;
    enabled?: boolean;
    monthly_traffic_used_gb?: number;
    monthly_traffic_limit_gb?: number;
    operational_limit_percent?: number;
    measured_vpn_rx_bytes: number;
    measured_vpn_tx_bytes: number;
    vpn_sessions_count?: number;
    estimated_saved_bytes: number;
    is_estimate_saved: boolean;
  }>;
  by_reseller: Array<{
    tenant_id: string;
    reseller_name?: string;
    measured_vpn_rx_bytes: number;
    measured_vpn_tx_bytes: number;
    direct_sessions_count?: number;
    vpn_sessions_count?: number;
    estimated_saved_bytes: number;
    is_estimate_saved: boolean;
  }>;
  by_device?: Array<{
    device_id: string;
    tenant_id: string;
    alias?: string | null;
    measured_vpn_rx_bytes: number;
    measured_vpn_tx_bytes: number;
    direct_sessions_count?: number;
    vpn_sessions_count?: number;
    estimated_saved_bytes: number;
    is_estimate_saved: boolean;
  }>;
}

export interface EnrollmentTokenResponse {
  enrollment_token: string;
  short_code?: string;
  quick_install_code?: string | null;
  quick_install_url?: string | null;
  download_apk_url?: string;
  expires_at: string;
  customer_id?: string;
}

export interface BrandingAssetResponse {
  id: string;
  kind: 'LOGO' | 'BANNER' | 'BACKGROUND' | 'ICON';
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  signed_url?: string;
  signed_url_expires_at?: string;
  url?: string;
  created_at?: string;
}

export type BrandingAssetItem = BrandingAssetResponse;

export interface RemoteCommandDefinition {
  type:
    | 'SYNC_CONFIG'
    | 'APPLY_THEME'
    | 'RELOAD_VPN_POLICY'
    | 'DISCONNECT_VPN'
    | 'RUN_NETWORK_DIAGNOSTIC'
    | 'CHECK_DIRECT_ROUTE'
    | 'CHECK_APP_UPDATES'
    | 'OPEN_TV_APP'
    | 'REFRESH_LICENSE'
    | 'REBOOT_LAUNCHER'
    | 'SHOW_SUPPORT_MESSAGE'
    | 'CLEAR_LAUNCHER_CACHE'
    | 'REVOKE_AND_LOCK'
    | 'RUN_DEVICE_CLEAN'
    | 'LOCK_LAUNCHER'
    | 'UNLOCK_LAUNCHER'
    | 'UNINSTALL_ALL_THIRD_PARTY_APPS'
    | 'INSTALL_APK_REMOTE'
    | 'DELIVER_APP_CREDENTIALS'
    | 'ENABLE_TV_VPN'
    | 'COLLECT_DIAGNOSTICS'
    | 'START_REMOTE_ASSIST'
    | 'STOP_REMOTE_ASSIST'
    | 'CLEAR_TV_APP_CACHE'
    | 'QUARANTINE_APPS'
    | 'SET_DNS_SHIELD'
    | 'OPEN_ACCESSIBILITY_GUIDE';
  label: string;
  description: string;
  danger?: boolean;
  highlight?:
    | 'clean'
    | 'unlock'
    | 'install'
    | 'credentials'
    | 'vpn'
    | 'diagnostics'
    | 'remote_assist'
    | 'shield'
    | 'cache'
    | 'accessibility';
  requiresMessage?: boolean;
  interactiveAction?: 'purge' | 'install' | 'credentials';
}

export interface RemoteCommandRecord {
  id: string;
  tenant_id?: string;
  device_id?: string;
  command_type: string;
  payload?: Record<string, unknown>;
  payload_json?: string;
  nonce?: string;
  status: string;
  result?: Record<string, unknown> | null;
  result_json?: string | null;
  expires_at?: string | null;
  created_at?: string;
  executed_at?: string | null;
}

export interface PurgeDeviceAppsPayload {
  keep_youtube?: boolean;
  keep_packages?: string[];
  reason?: string;
}

export interface InstallDeviceApkRemotePayload {
  application_id?: string;
  version_id?: string;
  apk_url?: string;
  package_name?: string;
  app_name?: string;
  set_as_primary?: boolean;
  auto_open?: boolean;
  update_launcher_self?: boolean;
}

export interface SendDeviceCredentialsPayload {
  username: string;
  password: string;
  package_name?: string;
  app_name?: string;
  notes?: string;
  auto_open_app?: boolean;
  customer_id?: string;
}

export interface RemoteActionResponse {
  id?: string;
  command_id?: string;
  nonce?: string;
  status?: string;
  command_type?: string;
  message?: string;
  expires_at?: string;
  customer_saved?: boolean;
  command?: RemoteCommandRecord;
  [key: string]: unknown;
}

/**
 * 100% sincronizado com `contracts/security-policy.json` (v2.2.0 — 16 comandos oficiais).
 */
export const REMOTE_COMMANDS_16: readonly RemoteCommandDefinition[] = [
  {
    type: 'SYNC_CONFIG',
    label: 'Sincronizar Configuração',
    description: 'Força o aparelho a baixar política VPN assinada, perfil White Label e licença atualizados.',
  },
  {
    type: 'APPLY_THEME',
    label: 'Aplicar Visual White Label',
    description: 'Atualiza imediatamente marca, cores, carrossel e apps da frente no NewLauncher TV.',
  },
  {
    type: 'RELOAD_VPN_POLICY',
    label: 'Recarregar Política VPN Seletiva',
    description: 'Revalida os 8 guardiões e sincroniza a política assinada e lista de servidores VPS BR.',
  },
  {
    type: 'DISCONNECT_VPN',
    label: 'Desconectar VPN Agora',
    description: 'Encerra imediatamente o túnel WireGuard seletivo e retorna o aparelho para rota direta.',
  },
  {
    type: 'RUN_NETWORK_DIAGNOSTIC',
    label: 'Testar Conexão da TV',
    description: 'Verifica rapidamente se a internet da TV Box está alcançando o servidor do App de TV.',
  },
  {
    type: 'CHECK_DIRECT_ROUTE',
    label: 'Testar Rota Direta',
    description: 'Verifica se o app de TV já consegue operar em internet direta sem necessidade de VPN.',
  },
  {
    type: 'CHECK_APP_UPDATES',
    label: 'Verificar Atualizações de Apps',
    description: 'Consulta versões novas do NewLauncher TV e do app comercial (download direto fora da VPN).',
  },
  {
    type: 'OPEN_TV_APP',
    label: 'Abrir Aplicativo de TV',
    description: 'Abre remotamente o aplicativo comercial principal vinculado ao aparelho.',
  },
  {
    type: 'REFRESH_LICENSE',
    label: 'Revalidar Licença',
    description: 'Força revalidação imediata da licença e vencimento do cliente no servidor.',
  },
  {
    type: 'REBOOT_LAUNCHER',
    label: 'Reiniciar Launcher',
    description: 'Reinicia apenas a interface do NewLauncher TV mantendo sistema Android intacto.',
  },
  {
    type: 'SHOW_SUPPORT_MESSAGE',
    label: 'Exibir Mensagem na TV',
    description: 'Mostra aviso elegante em tela cheia com texto grande e QR Code opcional na TV do cliente.',
    requiresMessage: true,
  },
  {
    type: 'CLEAR_LAUNCHER_CACHE',
    label: 'Limpar Cache do Launcher',
    description: 'Limpa caches temporários do NewLauncher preservando contas, apps comuns e firmware.',
  },
  {
    type: 'REVOKE_AND_LOCK',
    label: 'Revogar Acesso e Bloquear',
    description: 'Suspende acesso comercial e revoga VPN do aparelho sem apagar dados pessoais do Android.',
    danger: true,
  },
  {
    type: 'RUN_DEVICE_CLEAN',
    label: 'Limpar TV e Remover Vírus',
    description:
      'Executa varredura e limpeza segura on-device preservando seu App de TV, aplicativos essenciais e sistema, e envia relatório ao painel.',
    highlight: 'clean',
  },
  {
    type: 'LOCK_LAUNCHER',
    label: 'Travar Tela da TV Box',
    description:
      'Bloqueia a tela inicial da TV com aviso de pagamento, QR Code PIX e WhatsApp (mantém acesso ao Wi-Fi anti-brick).',
    danger: true,
  },
  {
    type: 'UNLOCK_LAUNCHER',
    label: 'Destravar Tela da TV Box',
    description: 'Remove imediatamente o bloqueio da launcher e libera a TV do cliente.',
    highlight: 'unlock',
  },
] as const;

/** Aliases retrocompatíveis apontando para a lista clássica de 16 comandos (v3.0). */
export const REMOTE_COMMANDS_14 = REMOTE_COMMANDS_16;
export const REMOTE_COMMANDS_13 = REMOTE_COMMANDS_16;

/**
 * Catálogo completo v4.2 — 19 comandos oficiais (16 clássicos + 3 controles totais à distância).
 */
export const REMOTE_COMMANDS_19: readonly RemoteCommandDefinition[] = [
  ...REMOTE_COMMANDS_16,
  {
    type: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
    label: 'Excluir Todos os Apps',
    description:
      'Remove todos os aplicativos extras instalados na TV Box à distância mantendo NewLauncher, Wi-Fi e YouTube (opcional) intactos.',
    danger: true,
    interactiveAction: 'purge',
  },
  {
    type: 'INSTALL_APK_REMOTE',
    label: 'Instalar Novo App / APK',
    description:
      'Instala um APK cadastrado no painel, um link direto de APK ou atualiza o próprio NewLauncher TV na TV Box à distância.',
    highlight: 'install',
    interactiveAction: 'install',
  },
  {
    type: 'DELIVER_APP_CREDENTIALS',
    label: 'Enviar Usuário e Senha',
    description:
      'Salva criptografado no cadastro do cliente e envia Usuário e Senha direto para a tela da TV Box.',
    highlight: 'credentials',
    interactiveAction: 'credentials',
  },
] as const;

/**
 * Catálogo completo v4.3.1 — 20 comandos oficiais (19 anteriores + Modo Turbo VPN Seletiva em 1 clique).
 */
export const REMOTE_COMMANDS_20: readonly RemoteCommandDefinition[] = [
  ...REMOTE_COMMANDS_19,
  {
    type: 'ENABLE_TV_VPN',
    label: 'Ativar VPN na TV (Modo Turbo)',
    description:
      'Ativa a VPN Própria deixando o App de TV livre de bloqueio de qualquer operadora.',
    highlight: 'vpn',
  },
] as const;

/**
 * Catálogo completo v4.4.0 — 21 comandos oficiais (20 anteriores + Raio-X Remoto COLLECT_DIAGNOSTICS).
 */
export const REMOTE_COMMANDS_21: readonly RemoteCommandDefinition[] = [
  ...REMOTE_COMMANDS_20,
  {
    type: 'COLLECT_DIAGNOSTICS',
    label: 'Fazer Raio-X Remoto da TV',
    description:
      'Coleta telemetria completa de rede, velocidade, memória, disco, apps e últimos erros da TV Box sem reiniciar o aparelho.',
    highlight: 'diagnostics',
  },
] as const;

/**
 * Catálogo completo v5.0.0 — 27 comandos oficiais (21 anteriores + Acesso Remoto Visual,
 * Cache do App de TV mantendo login, Quarentena Ativa, Escudo DNS Anti-Vírus e Guia de Acessibilidade).
 */
export const REMOTE_COMMANDS_27: readonly RemoteCommandDefinition[] = [
  ...REMOTE_COMMANDS_21,
  {
    type: 'START_REMOTE_ASSIST',
    label: 'Iniciar Acesso Remoto Visual',
    description:
      'Abre sessão segura para ver a tela da TV ao vivo e controlar à distância após consentimento do cliente.',
    highlight: 'remote_assist',
  },
  {
    type: 'STOP_REMOTE_ASSIST',
    label: 'Encerrar Acesso Remoto Visual',
    description:
      'Finaliza imediatamente qualquer sessão de compartilhamento de tela aberta nesta TV Box.',
  },
  {
    type: 'CLEAR_TV_APP_CACHE',
    label: 'Limpar Só Cache do App de TV',
    description:
      'Remove apenas arquivos temporários do App de TV para resolver travamentos sem apagar login nem senha.',
    highlight: 'cache',
  },
  {
    type: 'QUARANTINE_APPS',
    label: 'Quarentena Ativa de Parasitas',
    description:
      'Bloqueia em tempo real a abertura de apps parasitas e vírus mantendo apps essenciais e sistema protegidos.',
    highlight: 'shield',
  },
  {
    type: 'SET_DNS_SHIELD',
    label: 'Escudo DNS Anti-Vírus (10.90.1.1)',
    description:
      'Filtra domínios de botnets, droppers FOTA e adware diretamente pelo DNS blindado da VPN Própria.',
    highlight: 'shield',
  },
  {
    type: 'OPEN_ACCESSIBILITY_GUIDE',
    label: 'Guiar Assistente de Acessibilidade',
    description:
      'Abre passo a passo simples na TV para ativar limpeza automática, quarentena e controle remoto total.',
    highlight: 'accessibility',
  },
] as const;

// ===================== NEWLAUNCHER v5.0.0 — ACESSO REMOTO VISUAL, QR BANCADA & ESCUDO =====================

export type RemoteAssistSessionStatus =
  | 'PENDING_CONSENT'
  | 'ACTIVE'
  | 'ENDED'
  | 'EXPIRED'
  | 'DENIED';

export type RemoteAssistMode = 'VIEW_AND_CONTROL' | 'VIEW_ONLY';

export type RemoteAssistKey =
  | 'DPAD_UP'
  | 'DPAD_DOWN'
  | 'DPAD_LEFT'
  | 'DPAD_RIGHT'
  | 'DPAD_CENTER'
  | 'BACK'
  | 'HOME'
  | 'MENU'
  | 'RECENTS'
  | 'ENTER'
  | 'DEL'
  | 'VOLUME_UP'
  | 'VOLUME_DOWN'
  | 'VOLUME_MUTE';

export type RemoteAssistInputPayload =
  | { type: 'KEY'; key: RemoteAssistKey }
  | { type: 'TAP'; x: number; y: number; duration_ms?: number }
  | {
      type: 'SWIPE';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      duration_ms?: number;
    }
  | { type: 'INPUT_TEXT'; text: string; submit?: boolean };

export interface RemoteAssistSession {
  id: string;
  session_id: string;
  device_id: string;
  status: RemoteAssistSessionStatus;
  mode: RemoteAssistMode;
  control_capable: boolean;
  has_frame?: boolean;
  frame_seq?: number;
  frame_width?: number | null;
  frame_height?: number | null;
  frame_updated_at?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  end_reason?: string | null;
  expires_at: string;
  last_device_ping_at?: string | null;
  last_operator_ping_at?: string | null;
  created_at?: string;
  command_id?: string | null;
}

export interface RemoteAssistFrameResult {
  status: 'FRAME' | 'NOT_MODIFIED' | 'NO_FRAME' | 'ENDED';
  blob?: Blob;
  etag?: string | null;
  frameSeq?: number;
  width?: number | null;
  height?: number | null;
  updatedAt?: string | null;
  sessionStatus?: RemoteAssistSessionStatus | string | null;
}

export interface RemoteAssistInputResponse {
  queued: boolean;
  seq?: number;
  queue_depth?: number;
}

export interface ProvisioningQrAdminExtras {
  server_url: string;
  tenant_slug: string;
  activation_code?: string;
  [key: string]: unknown;
}

export interface ProvisioningQrPayload {
  'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': string;
  'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': string;
  'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': string;
  'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': boolean;
  'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': boolean;
  'android.app.extra.PROVISIONING_LOCALE': string;
  'android.app.extra.PROVISIONING_TIME_ZONE': string;
  'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': ProvisioningQrAdminExtras;
  'android.app.extra.PROVISIONING_WIFI_SSID'?: string;
  'android.app.extra.PROVISIONING_WIFI_PASSWORD'?: string;
  'android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'?: 'WPA' | 'WEP' | 'NONE';
  [key: string]: unknown;
}

export interface ProvisioningQrResponse {
  apk_version: string;
  apk_download_url: string;
  component_name: string;
  cert_sha256_hex: string;
  signature_checksum_b64url: string;
  qr_payload: ProvisioningQrPayload;
}

export interface UpdateDeviceShieldPayload {
  dns_shield_enabled?: boolean;
  quarantine_enabled?: boolean;
  quarantined_packages?: string[];
  vpn_operation_mode?: VpnOperationMode;
  sync_now?: boolean;
}

export interface UpdateDeviceShieldResponse {
  device?: DeviceItem;
  dns_shield_enabled?: boolean;
  quarantine_enabled?: boolean;
  quarantined_packages?: string[];
  vpn_operation_mode?: VpnOperationMode;
  device_type?: DeviceType;
  commands?: RemoteCommandRecord[];
  message?: string;
  [key: string]: unknown;
}

// ===================== NEWLAUNCHER v4.0 — MONETIZAÇÃO, COTAS & IA GPT-6 LUNA =====================

export type UpgradeItemCode =
  | 'ACTIVATE_PLAN_100'
  | 'CHANGE_CREDITS_1'
  | 'CHANGE_CREDITS_3'
  | 'CHANGE_CREDITS_6'
  | 'AI_30_DAYS'
  | 'EXTRA_100_CLIENTS';

export type AiProvider = 'openai' | 'openrouter';

export type MasterQuotaActionType =
  | 'ACTIVATE_PLAN_100'
  | 'GRANT_CREDITS'
  | 'GRANT_AI_30_DAYS'
  | 'ADD_100_CLIENTS'
  | 'RESET_FREE_QUOTAS';

export interface MasterQuotaActionPayload {
  action: MasterQuotaActionType;
  credits_amount?: number;
  ai_days?: number;
  extra_clients?: number;
  justification?: string;
}

export interface MasterAiUsageLogItem {
  id: string;
  tenant_id?: string | null;
  reseller_name?: string;
  provider: string;
  model: string;
  input_mode: 'PHOTO' | 'VOICE_TEXT' | 'AUDIO_TRANSCRIBE' | 'TEST_CONNECTION' | string;
  extracted_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_brl: number;
  success: boolean;
  error_message?: string | null;
  created_at: string;
}

export interface MasterAiMetrics {
  total_calls: number;
  success_calls: number;
  failed_calls: number;
  total_registrations: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_tokens: number;
  estimated_cost_brl: number;
  by_mode?: Array<{
    input_mode: string;
    calls: number;
    extracted_count: number;
    total_tokens: number;
    estimated_cost_brl: number;
  }>;
  recent_logs?: MasterAiUsageLogItem[];
}

export interface MonetizationSettings {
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
  master_pix_key_type: PixKeyType;
  master_pix_merchant_name: string;
  master_pix_merchant_city: string;
  master_pix_webhook_token?: string;
  master_pix_webhook_url?: string;
  master_pix_webhook_url_with_token?: string;
  ai_provider: AiProvider;
  ai_model: string;
  ai_api_key_configured: boolean;
  ai_api_key_mask?: string | null;
  ai_estimated_brl_per_1k_tokens: number;
  downloader_short_code?: string | null;
  firevpn_downloader_code?: string | null;
  metrics?: MasterAiMetrics;
}

export interface UpdateMonetizationSettingsPayload extends Partial<Omit<MonetizationSettings, 'ai_api_key_configured' | 'ai_api_key_mask' | 'metrics'>> {
  ai_api_key?: string;
  clear_ai_api_key?: boolean;
}

export interface MasterAiTestConnectionResponse {
  ok: boolean;
  provider: AiProvider;
  model: string;
  latency_ms?: number;
  message: string;
  reply_preview?: string;
}

export interface ResellerUpgradeOrder {
  id: string;
  tenant_id: string;
  reseller_name?: string;
  reseller_slug?: string;
  created_by_user_id?: string | null;
  item_code: UpgradeItemCode;
  item_label: string;
  base_amount_brl: number;
  unique_cents: number;
  amount_brl: number;
  txid: string;
  pix_key: string;
  brcode_payload?: string | null;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED';
  payment_source?: 'WEBHOOK' | 'MANUAL_MASTER' | null;
  payer_name?: string | null;
  confirmed_by_user_id?: string | null;
  expires_at?: string | null;
  paid_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface QuotaLedgerEntry {
  id: string;
  tenant_id: string;
  event_type: string;
  resource_type?: string | null;
  delta_credits: number;
  credits_after: number;
  reference_order_id?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface PartnerAiQuotaStatus {
  status: 'TRIAL_DEMO' | 'FREE_TRIAL_7D' | 'PAID_ACTIVE' | 'EXPIRED_LOCKED' | 'CAP_REACHED' | string;
  allowed: boolean;
  is_trial_demo?: boolean;
  days_remaining: number;
  free_until?: string | null;
  paid_until?: string | null;
  active_until?: string | null;
  demo_used: number;
  demo_limit: number;
  cycle_used: number;
  cycle_cap: number;
  total_registrations: number;
  badge_text: string;
  blocked_reason?: string | null;
  monthly_price_brl?: number;
}

export interface PartnerQuotaPrices {
  base_plan_price_brl: number;
  single_change_price_brl: number;
  pack_3_changes_price_brl: number;
  pack_6_changes_price_brl: number;
  ai_monthly_price_brl: number;
  extra_100_clients_price_brl: number;
  ai_free_days: number;
}

export interface PartnerQuotaSummary {
  tenant_id?: string;
  billing_mode: BillingMode;
  is_trial: boolean;
  plan_name?: string;
  plan_price_brl?: number;
  max_clients: number;
  active_clients_count: number;
  remaining_slots?: number;
  plan_activated_at?: string | null;
  plan_expires_at?: string | null;
  change_credits: number;
  free_image_quota_total: number;
  free_image_quota_used: number;
  free_image_remaining: number;
  free_app_quota_total: number;
  free_app_quota_used: number;
  free_app_remaining: number;
  free_pix_quota_total: number;
  free_pix_quota_used: number;
  free_pix_remaining: number;
  charge_first_pix_activation?: boolean;
  ai: PartnerAiQuotaStatus;
  prices?: PartnerQuotaPrices;
  recent_ledger?: QuotaLedgerEntry[];
  pending_orders?: ResellerUpgradeOrder[];
}

export interface WhiteLabelPreviewCostResponse {
  image_changed: boolean;
  app_changed: boolean;
  free_image_will_be_used: boolean;
  free_app_will_be_used: boolean;
  credits_required: number;
  current_credits: number;
  has_enough_quota: boolean;
  confirmation_message: string;
  missing_credits: number;
  suggested_item_code?: UpgradeItemCode;
}

export interface AiParsedCustomerCandidate {
  full_name: string;
  phone?: string | null;
  due_day?: number | null;
  monthly_fee_cents?: number | null;
  monthly_price_brl?: number | null;
  app_username?: string | null;
  app_password?: string | null;
  notes?: string | null;
  confidence?: number | 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface AiParseCustomersPayload {
  mode: 'PHOTO' | 'VOICE_TEXT';
  image_base64?: string;
  image_mime?: string;
  transcript_text?: string;
  prompt_hint?: string;
}

export interface AiParseCustomersResponse {
  customers: AiParsedCustomerCandidate[];
  usage?: {
    provider?: string;
    model?: string;
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    estimated_cost_brl?: number;
  };
  ai_quota?: PartnerAiQuotaStatus;
}

export interface AiTranscribeResponse {
  transcript_text: string;
  text?: string;
  language?: string;
  provider?: string;
  model?: string;
}

export interface BulkCustomerInput {
  name: string;
  phone?: string;
  notes?: string;
  billing_due_day?: number | null;
  monthly_price_brl?: number;
  show_due_date_on_tv?: boolean;
  auto_lock_on_overdue?: boolean;
  tv_username?: string;
  tv_password?: string;
  protected_doc?: string;
}

export interface BulkCustomersPayload {
  customers: BulkCustomerInput[];
  source?: 'AI_PHOTO' | 'AI_VOICE' | 'MANUAL_BULK' | string;
}

export interface BulkCustomersResponse {
  created_count: number;
  customers: CustomerItem[];
  ai_quota?: PartnerAiQuotaStatus;
}

export interface PublicResellerPortal {
  slug: string;
  public_url: string;
  brand_name: string;
  display_brand: string;
  primary_button_label: string;
  banner_title?: string | null;
  banner_subtitle?: string | null;
  show_hero_text?: boolean;
  hero_banners?: HeroBannerItem[];
  support_whatsapp?: string | null;
  whatsapp_url?: string | null;
  download_apk_url: string;
  logo_url?: string | null;
  banner_image_url?: string | null;
  background_url?: string | null;
  show_pix_on_tv?: boolean;
  show_due_date_on_tv?: boolean;
  theme?: LauncherThemeConfig;
  carousel_slides?: CarouselSlide[];
  front_shortcuts?: FrontShortcutItem[];
  pix?: {
    enabled: boolean;
    merchant_name: string;
    default_amount_brl: number;
    brcode_payload?: string | null;
  };
}

export interface PublicCustomerInstallInfo {
  code: string;
  public_url: string;
  direct_apk_url?: string;
  short_apk_url?: string;
  customer_first_name: string;
  reseller_slug: string;
  display_brand: string;
  logo_url: string | null;
  support_whatsapp: string | null;
  whatsapp_url: string | null;
  download_apk_url: string;
  apk_version_name: string;
  tv_app_name: string | null;
  has_tv_app_apk: boolean;
  theme: { primaryColor: string; accentColor: string; backgroundColor: string };
}

export interface PartnerSlugInfo {
  slug: string;
  previous_slug?: string;
  changed?: boolean;
  public_url: string;
  webhook_url?: string;
}

export interface SlugAvailabilityResponse {
  slug: string;
  normalized: string;
  available: boolean;
  reason?: string | null;
  message: string;
}

// ===================== NEWLAUNCHER v5.1.0 — FACILIDADE MÁXIMA (SOS, 1-CLIQUE, WS & DOWNLOADER) =====================

export type HelpRequestStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';

export type HelpRequestAutoRepairStep =
  | {
      step?: string;
      label?: string;
      ok?: boolean;
      detail?: string;
    }
  | string;

export interface HelpRequestItem {
  id: string;
  tenant_id: string;
  tenant_name?: string | null;
  device_id: string;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  device_alias?: string | null;
  device_model?: string | null;
  online_status?: DeviceOnlineStatus | string | null;
  accessibility_enabled?: boolean;
  vpn_status?: DeviceVpnStatus | string | null;
  launcher_version?: string | null;
  status: HelpRequestStatus;
  reason?: string | null;
  auto_repair_attempted: boolean;
  auto_repair_resolved: boolean;
  auto_repair_steps: HelpRequestAutoRepairStep[];
  diagnostics_snapshot_id?: string | null;
  resolved_by_user_id?: string | null;
  resolved_note?: string | null;
  created_at: string;
  updated_at?: string | null;
  resolved_at?: string | null;
}

export interface OneClickFixCommandItem {
  id: string;
  command_type: string;
  label: string;
}

export interface OneClickFixResponse {
  ok: boolean;
  device_id: string;
  device_alias?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  actions_summary: string[];
  commands_issued: OneClickFixCommandItem[];
  help_requests_moved_to_in_progress: number;
  fast_poll_active: boolean;
  device_version_outdated: boolean;
  current_version?: string | null;
  latest_version: string;
  whatsapp_message: string;
}

export interface RemoteAssistWsTicketResponse {
  ticket: string;
  session_id: string;
  ws_path: string;
  expires_in_seconds: number;
  expires_at?: string | null;
}

export interface InstallKitResponse {
  apk_version: string;
  short_url: string;
  apk_download_url: string;
  downloader_short_code: string | null;
  downloader_short_code_source: 'DATABASE' | 'ENV' | 'NONE' | string;
  whatsapp_template: string;
  firevpn_version?: string;
  firevpn_page_url?: string;
  firevpn_apk_url?: string;
  firevpn_downloader_code?: string | null;
  firevpn_downloader_code_source?: 'DATABASE' | 'ENV' | 'NONE' | string;
  firevpn_whatsapp_template?: string;
}

export interface PublicFireVpnCompatibleModel {
  name: string;
  fire_os: string;
  compatible: boolean;
  notes?: string;
}

export interface PublicFireVpnInfo {
  app_name: string;
  version: string;
  version_code: number;
  package_name: string;
  apk_download_url: string;
  direct_r2_url?: string;
  page_url: string;
  downloader_short_code: string | null;
  downloader_short_code_source: 'DATABASE' | 'ENV' | 'NONE' | string;
  requires_activation_code: boolean;
  protected_apps_count: number;
  never_route_prefixes_count: number;
  default_operation_mode: VpnOperationMode;
  compatible_models: PublicFireVpnCompatibleModel[];
}

// ===================== INTEGRAÇÃO BIDIRECIONAL CRM SYNC (MIGRATION 012) =====================

export interface CrmSyncConfig {
  allowed_by_master?: boolean;
  crm_sync_allowed_by_master?: boolean;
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

export interface MasterCrmSyncConfig extends CrmSyncConfig {
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
}

export interface UpdateCrmSyncConfigPayload {
  allowed_by_master?: boolean;
  enabled?: boolean;
  crm_webhook_url?: string;
  shared_secret?: string | null;
  sync_outbound?: boolean;
  sync_inbound?: boolean;
  auto_unlock_on_crm_paid?: boolean;
  auto_lock_on_crm_cancel?: boolean;
  justification?: string;
}

export interface CrmSyncTestResponse {
  ok: boolean;
  reachable: boolean;
  http_status: number | null;
  latency_ms: number;
  message: string;
  remote_response?: Record<string, unknown> | null;
  error?: string | null;
}

export interface CrmSyncNowResponse {
  total: number;
  synced: number;
  failed: number;
  errors: string[];
}
