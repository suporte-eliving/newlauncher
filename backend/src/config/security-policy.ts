import fs from 'node:fs';
import path from 'node:path';

export interface OnDeviceCleanerPolicy {
  policy_version: string;
  strict_safe_only_default: boolean;
  always_preserve_authorized_tv_app: boolean;
  keep_standard_streaming_apps: boolean;
  auto_boost_ram_on_tv_launch: boolean;
  auto_boost_ram_on_boot: boolean;
  detect_hidden_iconless_apps: boolean;
  realtime_package_shield: boolean;
  allowed_front_shortcut_packages: string[];
  safe_client_whitelist_packages: string[];
  known_malware_and_risk_packages: string[];
  known_risk_prefixes: string[];
  high_risk_permissions: string[];
}

export interface DeviceCleanerPolicyOptions {
  keep_standard_streaming_apps?: boolean;
  auto_boost_ram_on_tv_launch?: boolean;
  auto_boost_ram_on_boot?: boolean;
  detect_hidden_iconless_apps?: boolean;
  realtime_package_shield?: boolean;
  allowed_front_shortcut_packages?: string[];
  keepStandardStreamingApps?: boolean;
  autoBoostRamOnTvLaunch?: boolean;
  autoBoostRamOnBoot?: boolean;
  detectHiddenIconlessApps?: boolean;
  realtimePackageShield?: boolean;
  allowedFrontShortcutPackages?: string[];
}

export interface DeviceCleanerPolicyPayload {
  policy_version: string;
  strict_safe_only_default: boolean;
  always_preserve_authorized_tv_app: boolean;
  keep_standard_streaming_apps: boolean;
  auto_boost_ram_on_tv_launch: boolean;
  auto_boost_ram_on_boot: boolean;
  detect_hidden_iconless_apps: boolean;
  realtime_package_shield: boolean;
  allowed_front_shortcut_packages: string[];
  safe_whitelist_packages: string[];
  known_risk_packages: string[];
  known_risk_prefixes: string[];
  high_risk_permissions: string[];
}

export interface SecurityPolicyDocument {
  schema_version: string;
  rule: string;
  never_route_through_vpn_packages: string[];
  never_route_prefixes: string[];
  vpn_mandatory_preconditions: string[];
  smart_connection_states: string[];
  firmware_protected_anti_brick_packages: string[];
  remote_commands?: string[];
  on_device_cleaner_policy?: OnDeviceCleanerPolicy;
}

export const PREDEFINED_REMOTE_COMMANDS = [
  'SYNC_CONFIG',
  'APPLY_THEME',
  'RELOAD_VPN_POLICY',
  'DISCONNECT_VPN',
  'RUN_NETWORK_DIAGNOSTIC',
  'CHECK_DIRECT_ROUTE',
  'CHECK_APP_UPDATES',
  'OPEN_TV_APP',
  'REFRESH_LICENSE',
  'REBOOT_LAUNCHER',
  'SHOW_SUPPORT_MESSAGE',
  'CLEAR_LAUNCHER_CACHE',
  'REVOKE_AND_LOCK',
  'RUN_DEVICE_CLEAN',
  'LOCK_LAUNCHER',
  'UNLOCK_LAUNCHER',
  'UNINSTALL_ALL_THIRD_PARTY_APPS',
  'INSTALL_APK_REMOTE',
  'DELIVER_APP_CREDENTIALS',
  'ENABLE_TV_VPN',
] as const;

export type PredefinedRemoteCommand = (typeof PREDEFINED_REMOTE_COMMANDS)[number];

export const COMMERCIAL_DEFAULTS = {
  fixed_plan_price_brl: 100.0,
  fixed_plan_max_clients: 100,
  default_customer_monthly_price_brl: 35.0,
  carousel_default_interval_sec: 8,
  max_carousel_slides: 5,
} as const;

export const FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES: readonly string[] = [
  'android',
  'com.android.systemui',
  'com.android.settings',
  'com.android.tv.settings',
  'com.android.vpndialogs',
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
  'com.android.providers.settings',
  'com.android.providers.media',
  'com.android.providers.downloads',
  'com.android.webview',
  'com.google.android.webview',
  'com.android.inputmethod.latin',
  'com.droidlogic.mboxlauncher',
  'com.google.android.gms',
  'com.android.vending',
  'com.newlauncher.tv',
  'com.tvguard.launcher',
  'com.tvguard.vpn',
] as const;

export const ON_DEVICE_CLEANER_POLICY: OnDeviceCleanerPolicy & {
  firmware_protected_anti_brick_packages: string[];
} = {
  policy_version: '4.1.0',
  strict_safe_only_default: true,
  always_preserve_authorized_tv_app: true,
  keep_standard_streaming_apps: true,
  auto_boost_ram_on_tv_launch: true,
  auto_boost_ram_on_boot: true,
  detect_hidden_iconless_apps: true,
  realtime_package_shield: true,
  allowed_front_shortcut_packages: [],
  safe_client_whitelist_packages: [
    'com.global.unitviptv',
    'com.google.android.youtube.tv',
    'com.google.android.youtube',
    'com.google.android.youtube.tvkids',
    'com.google.android.apps.youtube.kids',
    'com.liskovsoft.smarttubetv',
    'com.liskovsoft.smarttubetv.beta',
    'com.netflix.ninja',
    'com.netflix.mediaclient',
    'com.amazon.amazonvideo.livingroom',
    'com.amazon.avod.thirdpartyclient',
    'com.disney.disneyplus',
    'com.wbd.stream',
    'com.hbo.hbonow',
    'com.globo.globotv',
    'com.spotify.tv.android',
    'com.spotify.music',
    'com.newlauncher.tv',
    'com.tvguard.launcher',
    'com.tvguard.vpn',
  ],
  known_malware_and_risk_packages: [
    'com.adups.fota',
    'com.adups.fota.sysoper',
    'com.shzhtxcz.txbox',
    'com.shzhtxcz.txcz.test',
    'com.uv.droid.uota',
    'com.uv.droid.uotaback',
    'com.estrongs.android.pop',
    'com.cleanmaster.mguard',
    'com.cleanmaster.security',
    'com.qihoo.security',
    'com.qihoo360.mobilesafe',
    'com.kingroot.kinguser',
    'com.kingroot.master',
    'com.dianxinos.optimizer.duplay',
    'com.apusapps.launcher',
    'com.UCMobile.intl',
    'com.uc.browser.en',
    'com.mobogenie.markets',
    'cm.aptoide.pt',
    'com.cmcm.live',
    'com.baidu.appsearch',
    'com.kodi.adware.box',
    'com.mxq.adservice',
    'com.box.hiddenminer',
    'com.redstone.ota',
    'com.fw.upgrade',
    'com.rockchip.update',
    'com.softwinner.update',
    'com.honeygain.make.money',
    'com.earnapp.android',
    'com.peer2profit.app',
    'com.packetstream.app',
    'com.iproyal.pawns',
    'com.repocket.app',
    'com.traffmonetizer.app',
    'com.badbox.proxy',
    'com.vo1d.service',
    'com.es.file.explorer',
    'com.xunlei.downloadprovider',
    'com.appshare.market',
    'com.droid.box.booster',
    'com.super.cleaner.tv',
    'com.ram.booster.pro',
  ],
  known_risk_prefixes: [
    'com.shzhtxcz.',
    'com.uv.droid.',
    'com.adups.',
    'com.qihoo.',
    'com.kingroot.',
    'com.cmcm.',
    'com.dianxinos.',
    'com.apusapps.',
    'com.mobogenie.',
    'com.cleanmaster.',
    'com.redstone.',
    'com.honeygain.',
    'com.earnapp.',
    'com.peer2profit.',
    'com.packetstream.',
    'com.iproyal.',
    'com.repocket.',
    'com.traffmonetizer.',
    'com.xunlei.',
    'com.appshare.',
    'com.badbox.',
    'com.vo1d.',
  ],
  high_risk_permissions: [
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.BIND_ACCESSIBILITY_SERVICE',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.READ_SMS',
    'android.permission.RECEIVE_SMS',
    'android.permission.PACKAGE_USAGE_STATS',
    'android.permission.BIND_DEVICE_ADMIN',
  ],
  firmware_protected_anti_brick_packages: [...FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES],
};

export interface ProtectedAppSeedEntry {
  id: string;
  package_name: string;
  display_name: string;
  category: string;
  reason: string;
}

const PROTECTED_METADATA: Record<string, { display_name: string; category: string; reason: string }> = {
  'com.netflix.mediaclient': { display_name: 'Netflix', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.netflix.ninja': { display_name: 'Netflix TV', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.amazon.avod.thirdpartyclient': { display_name: 'Prime Video', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.amazon.amazonvideo.livingroom': { display_name: 'Prime Video TV', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.google.android.youtube': { display_name: 'YouTube', category: 'STREAMING_VIDEO', reason: 'YouTube deve trafegar 100% na internet direta do cliente' },
  'com.google.android.youtube.tv': { display_name: 'YouTube TV', category: 'STREAMING_VIDEO', reason: 'YouTube TV deve trafegar 100% na internet direta do cliente' },
  'com.google.android.youtube.tvkids': { display_name: 'YouTube Kids TV', category: 'STREAMING_VIDEO', reason: 'YouTube Kids TV deve trafegar 100% na internet direta do cliente' },
  'com.google.android.apps.youtube.kids': { display_name: 'YouTube Kids', category: 'STREAMING_VIDEO', reason: 'YouTube Kids deve trafegar 100% na internet direta do cliente' },
  'com.liskovsoft.smarttubetv': { display_name: 'SmartTube', category: 'STREAMING_VIDEO', reason: 'Cliente YouTube deve trafegar 100% na internet direta' },
  'com.liskovsoft.smarttubetv.beta': { display_name: 'SmartTube Beta', category: 'STREAMING_VIDEO', reason: 'Cliente YouTube deve trafegar 100% na internet direta' },
  'com.disney.disneyplus': { display_name: 'Disney+', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.wbd.stream': { display_name: 'Max', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.hbo.hbonow': { display_name: 'HBO', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN comercial' },
  'com.globo.globotv': { display_name: 'Globoplay', category: 'STREAMING_GLOBAL', reason: 'Streaming comercial de terceiros nunca deve passar pela VPN' },
  'com.spotify.tv.android': { display_name: 'Spotify TV', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.spotify.music': { display_name: 'Spotify', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.android.chrome': { display_name: 'Google Chrome', category: 'BROWSER', reason: 'Navegadores são proibidos na VPN para impedir uso como proxy aberto' },
  'org.mozilla.firefox': { display_name: 'Mozilla Firefox', category: 'BROWSER', reason: 'Navegadores são proibidos na VPN para impedir uso como proxy aberto' },
  'com.opera.browser': { display_name: 'Opera Browser', category: 'BROWSER', reason: 'Navegadores são proibidos na VPN para impedir uso como proxy aberto' },
  'acr.browser.barebones': { display_name: 'Browser Barebones', category: 'BROWSER', reason: 'Navegadores são proibidos na VPN para impedir uso como proxy aberto' },
  'com.android.vending': { display_name: 'Google Play Store', category: 'SYSTEM_STORE', reason: 'Loja e downloads de sistema nunca devem trafegar na VPN' },
  'com.google.android.gms': { display_name: 'Google Play Services', category: 'SYSTEM_GOOGLE', reason: 'Serviços Google são críticos e nunca devem passar pela VPN' },
  'com.google.android.gsf': { display_name: 'Google Services Framework', category: 'SYSTEM_GOOGLE', reason: 'Serviços Google são críticos e nunca devem passar pela VPN' },
  'com.google.android.gsf.login': { display_name: 'Google Account Login', category: 'SYSTEM_GOOGLE', reason: 'Serviços Google são críticos e nunca devem passar pela VPN' },
  'android': { display_name: 'Android System', category: 'ANDROID_SYSTEM', reason: 'Núcleo Android nunca pode entrar no túnel VPN' },
  'com.android.systemui': { display_name: 'Android System UI', category: 'ANDROID_SYSTEM', reason: 'Sistema Android nunca pode entrar no túnel VPN' },
  'com.android.settings': { display_name: 'Android Settings', category: 'ANDROID_SYSTEM', reason: 'Configurações do sistema nunca podem entrar no túnel VPN' },
  'com.android.tv.settings': { display_name: 'Android TV Settings', category: 'ANDROID_SYSTEM', reason: 'Configurações do sistema nunca podem entrar no túnel VPN' },
  'com.android.vpndialogs': { display_name: 'Android VPN Dialogs', category: 'ANDROID_SYSTEM', reason: 'Sistema de diálogo VPN não pode entrar no túnel VPN' },
  'com.android.packageinstaller': { display_name: 'Package Installer', category: 'ANDROID_SYSTEM', reason: 'Instalador de pacotes não pode entrar no túnel VPN' },
  'com.google.android.packageinstaller': { display_name: 'Google Package Installer', category: 'ANDROID_SYSTEM', reason: 'Instalador de pacotes não pode entrar no túnel VPN' },
  'com.android.providers.downloads': { display_name: 'Download Provider', category: 'ANDROID_SYSTEM', reason: 'Downloads do sistema não podem trafegar na VPN' },
  'com.android.providers.settings': { display_name: 'Settings Provider', category: 'ANDROID_SYSTEM', reason: 'Provedor de configurações não pode trafegar na VPN' },
  'com.android.webview': { display_name: 'Android WebView', category: 'ANDROID_SYSTEM', reason: 'WebView do sistema não pode entrar no túnel VPN' },
  'com.google.android.webview': { display_name: 'Google WebView', category: 'ANDROID_SYSTEM', reason: 'WebView do sistema não pode entrar no túnel VPN' },
  'com.newlauncher.tv': { display_name: 'NewLauncher TV', category: 'PLATFORM_SELF', reason: 'O próprio launcher, banners e updates NUNCA passam pela VPN' },
  'com.tvguard.launcher': { display_name: 'TVGuard Launcher', category: 'PLATFORM_SELF', reason: 'Launcher da plataforma NUNCA passa pela VPN' },
};

const FALLBACK_POLICY: SecurityPolicyDocument = {
  schema_version: '2.1.0',
  rule: 'STRICT_POSITIVE_ALLOWLIST_ONLY',
  never_route_through_vpn_packages: Object.keys(PROTECTED_METADATA),
  never_route_prefixes: ['com.android.', 'com.google.android.', 'android.'],
  vpn_mandatory_preconditions: [
    'authorized_tv_app_present',
    'authorized_tv_app_installed',
    'signing_certificate_matches',
    'device_license_valid',
    'policy_signature_valid',
    'package_not_in_protected_list',
    'add_allowed_application_succeeded',
    'firmware_isolation_supported_and_no_shared_uid_leak',
  ],
  smart_connection_states: [
    'DIRECT_OK',
    'DIRECT_CHECKING',
    'DIRECT_DEGRADED',
    'NETWORK_OFFLINE',
    'DNS_FAILURE',
    'SERVICE_UNAVAILABLE',
    'AUTHENTICATION_FAILURE',
    'ROUTE_FAILURE_SUSPECTED',
    'ROUTE_RECOVERY_ELIGIBLE',
    'VPN_CONNECTING',
    'VPN_VALIDATING',
    'VPN_ACTIVE',
    'DIRECT_RECOVERY_CHECK',
    'VPN_DISCONNECTING',
    'VPN_FAILED',
    'VPN_PERMISSION_REQUIRED',
    'POLICY_RESTRICTED',
    'UNSUPPORTED_DEVICE',
  ],
  firmware_protected_anti_brick_packages: [...FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES],
  remote_commands: [...PREDEFINED_REMOTE_COMMANDS],
  on_device_cleaner_policy: {
    policy_version: ON_DEVICE_CLEANER_POLICY.policy_version,
    strict_safe_only_default: ON_DEVICE_CLEANER_POLICY.strict_safe_only_default,
    always_preserve_authorized_tv_app: ON_DEVICE_CLEANER_POLICY.always_preserve_authorized_tv_app,
    keep_standard_streaming_apps: ON_DEVICE_CLEANER_POLICY.keep_standard_streaming_apps,
    auto_boost_ram_on_tv_launch: ON_DEVICE_CLEANER_POLICY.auto_boost_ram_on_tv_launch,
    auto_boost_ram_on_boot: ON_DEVICE_CLEANER_POLICY.auto_boost_ram_on_boot,
    detect_hidden_iconless_apps: ON_DEVICE_CLEANER_POLICY.detect_hidden_iconless_apps,
    realtime_package_shield: ON_DEVICE_CLEANER_POLICY.realtime_package_shield,
    allowed_front_shortcut_packages: [...ON_DEVICE_CLEANER_POLICY.allowed_front_shortcut_packages],
    safe_client_whitelist_packages: [...ON_DEVICE_CLEANER_POLICY.safe_client_whitelist_packages],
    known_malware_and_risk_packages: [...ON_DEVICE_CLEANER_POLICY.known_malware_and_risk_packages],
    known_risk_prefixes: [...ON_DEVICE_CLEANER_POLICY.known_risk_prefixes],
    high_risk_permissions: [...ON_DEVICE_CLEANER_POLICY.high_risk_permissions],
  },
};

const PLATFORM_SELF_PROTECTED_PACKAGES = [
  'com.newlauncher.tv',
  'com.tvguard.launcher',
  'com.tvguard.vpn',
] as const;

function sanitizeExternalPackageList(packages: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const rawPkg of packages) {
    if (typeof rawPkg !== 'string') continue;
    const clean = rawPkg.trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (low.startsWith('internal://') || low.startsWith('internal:')) continue;
    unique.add(clean);
  }
  return Array.from(unique);
}

export function loadSecurityPolicy(contractsDir: string): SecurityPolicyDocument {
  const filePath = path.join(contractsDir, 'security-policy.json');
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as SecurityPolicyDocument;
      const mergedRemoteCommands = Array.from(
        new Set([...(parsed.remote_commands ?? []), ...PREDEFINED_REMOTE_COMMANDS]),
      );
      return {
        ...FALLBACK_POLICY,
        ...parsed,
        remote_commands: mergedRemoteCommands,
        on_device_cleaner_policy: parsed.on_device_cleaner_policy
          ? {
              ...FALLBACK_POLICY.on_device_cleaner_policy!,
              ...parsed.on_device_cleaner_policy,
            }
          : FALLBACK_POLICY.on_device_cleaner_policy,
      };
    }
  } catch {
    // Fallback embutido sincronizado com contracts/security-policy.json
  }
  return FALLBACK_POLICY;
}

export function buildDeviceCleanerPolicyPayload(
  policy: SecurityPolicyDocument,
  authorizedDeviceTvPackages: string[] = [],
  options: DeviceCleanerPolicyOptions = {},
): DeviceCleanerPolicyPayload {
  const base = policy.on_device_cleaner_policy ?? ON_DEVICE_CLEANER_POLICY;
  const antiBrick =
    policy.firmware_protected_anti_brick_packages?.length > 0
      ? policy.firmware_protected_anti_brick_packages
      : ON_DEVICE_CLEANER_POLICY.firmware_protected_anti_brick_packages;

  const keepStandardStreamingApps =
    options.keep_standard_streaming_apps ??
    options.keepStandardStreamingApps ??
    base.keep_standard_streaming_apps ??
    true;
  const autoBoostRamOnTvLaunch =
    options.auto_boost_ram_on_tv_launch ??
    options.autoBoostRamOnTvLaunch ??
    base.auto_boost_ram_on_tv_launch ??
    true;
  const autoBoostRamOnBoot =
    options.auto_boost_ram_on_boot ??
    options.autoBoostRamOnBoot ??
    base.auto_boost_ram_on_boot ??
    true;
  const detectHiddenIconlessApps =
    options.detect_hidden_iconless_apps ??
    options.detectHiddenIconlessApps ??
    base.detect_hidden_iconless_apps ??
    true;
  const realtimePackageShield =
    options.realtime_package_shield ??
    options.realtimePackageShield ??
    base.realtime_package_shield ??
    true;

  const allowedFrontShortcutPackages = sanitizeExternalPackageList([
    ...(base.allowed_front_shortcut_packages ?? []),
    ...(options.allowed_front_shortcut_packages ?? []),
    ...(options.allowedFrontShortcutPackages ?? []),
  ]);

  const sanitizedAuthorizedTvPackages = sanitizeExternalPackageList(authorizedDeviceTvPackages);

  const whitelistSet = new Set<string>();
  const whitelistSources = keepStandardStreamingApps
    ? [
        ...base.safe_client_whitelist_packages,
        ...sanitizedAuthorizedTvPackages,
        ...allowedFrontShortcutPackages,
        ...antiBrick,
        ...PLATFORM_SELF_PROTECTED_PACKAGES,
      ]
    : [
        ...antiBrick,
        ...PLATFORM_SELF_PROTECTED_PACKAGES,
        ...sanitizedAuthorizedTvPackages,
        ...allowedFrontShortcutPackages,
      ];

  for (const pkg of whitelistSources) {
    const clean = pkg.trim();
    if (clean) whitelistSet.add(clean);
  }

  return {
    policy_version: base.policy_version,
    strict_safe_only_default: base.strict_safe_only_default,
    always_preserve_authorized_tv_app: base.always_preserve_authorized_tv_app,
    keep_standard_streaming_apps: keepStandardStreamingApps,
    auto_boost_ram_on_tv_launch: autoBoostRamOnTvLaunch,
    auto_boost_ram_on_boot: autoBoostRamOnBoot,
    detect_hidden_iconless_apps: detectHiddenIconlessApps,
    realtime_package_shield: realtimePackageShield,
    allowed_front_shortcut_packages: allowedFrontShortcutPackages,
    safe_whitelist_packages: Array.from(whitelistSet),
    known_risk_packages: Array.from(new Set(base.known_malware_and_risk_packages)),
    known_risk_prefixes: Array.from(new Set(base.known_risk_prefixes)),
    high_risk_permissions: Array.from(new Set(base.high_risk_permissions)),
  };
}

export function buildProtectedAppSeedList(policy: SecurityPolicyDocument): ProtectedAppSeedEntry[] {
  return policy.never_route_through_vpn_packages.map((pkg, idx) => {
    const meta = PROTECTED_METADATA[pkg];
    return {
      id: `prot-${String(idx + 1).padStart(3, '0')}-${pkg.replace(/[^a-z0-9]/gi, '-')}`,
      package_name: pkg,
      display_name: meta?.display_name ?? pkg,
      category: meta?.category ?? 'PROTECTED_SYSTEM',
      reason: meta?.reason ?? 'Pacote protegido imutável fora da VPN',
    };
  });
}

export function isPackageBlockedByPolicy(
  packageName: string,
  policy: SecurityPolicyDocument,
  extraDbProtectedPackages: Set<string> = new Set(),
): { blocked: boolean; reason: string } {
  const normalized = packageName.trim().toLowerCase();
  if (!normalized) {
    return { blocked: true, reason: 'Nome de pacote vazio não pode entrar na VPN.' };
  }
  if (
    policy.never_route_through_vpn_packages.some((p) => p.toLowerCase() === normalized) ||
    extraDbProtectedPackages.has(normalized)
  ) {
    return {
      blocked: true,
      reason: `O pacote '${packageName}' consta na lista imutável de aplicativos protegidos e NUNCA pode ser roteado pela VPN.`,
    };
  }
  for (const prefix of policy.never_route_prefixes) {
    if (normalized.startsWith(prefix.toLowerCase())) {
      return {
        blocked: true,
        reason: `O pacote '${packageName}' utiliza o prefixo protegido '${prefix}' e NUNCA pode ser roteado pela VPN.`,
      };
    }
  }
  return { blocked: false, reason: '' };
}
