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
  firmware_protected_anti_brick_prefixes: string[];
}

export interface SecurityPolicyDocument {
  schema_version: string;
  rule: string;
  never_route_through_vpn_packages: string[];
  never_route_prefixes: string[];
  vpn_mandatory_preconditions: string[];
  smart_connection_states: string[];
  firmware_protected_anti_brick_packages: string[];
  firmware_protected_anti_brick_prefixes: string[];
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
  'COLLECT_DIAGNOSTICS',
  'START_REMOTE_ASSIST',
  'STOP_REMOTE_ASSIST',
  'CLEAR_TV_APP_CACHE',
  'QUARANTINE_APPS',
  'SET_DNS_SHIELD',
  'OPEN_ACCESSIBILITY_GUIDE',
] as const;

export type PredefinedRemoteCommand = (typeof PREDEFINED_REMOTE_COMMANDS)[number];

export const COMMERCIAL_DEFAULTS = {
  fixed_plan_price_brl: 100.0,
  fixed_plan_max_clients: 100,
  default_customer_monthly_price_brl: 35.0,
  carousel_default_interval_sec: 8,
  max_carousel_slides: 6,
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
  'com.android.bluetooth',
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.android.providers.tv',
  'com.android.providers.media.module',
  'com.google.android.providers.media.module',
  'com.android.networkstack',
  'com.google.android.networkstack',
  'com.android.captiveportallogin',
  'com.google.android.captiveportallogin',
  'com.android.keychain',
  'com.android.certinstaller',
  'com.android.ext.services',
  'com.google.android.ext.services',
  'com.android.se',
  'com.android.shell',
  'com.android.tv',
  'com.android.tv.launcher',
  'com.google.android.gsf',
  'com.google.android.gsf.login',
  'com.google.android.apps.tv.launcherx',
  'com.google.android.tvlauncher',
  'com.google.android.leanbacklauncher',
  'com.google.android.tvrecommendations',
  'com.google.android.apps.mediashell',
  'com.google.android.katniss',
  'com.google.android.tv.remote.service',
  'com.google.android.inputmethod.latin',
  'com.google.android.tts',
  'com.google.android.backdrop',
  'com.droidlogic',
  'com.droidlogic.tv.settings',
  'com.droidlogic.tv.settings.resoverlay',
  'com.droidlogic.overlay',
  'com.droidlogic.BluetoothRemote',
  'com.droidlogic.inputmethod.remote',
  'com.droidlogic.tvinput',
  'com.droidlogic.tvprovider.overlay',
  'com.droidlogic.appinstall',
  'com.rockchip.launcher',
  'com.rockchip.settings',
  'com.rockchip.drmservice',
  'com.rockchip.gpu',
  'com.rockchip.usb.bridge',
  'com.rockchip.accessory',
  'com.softwinner.launcher',
  'com.softwinner.remotelauncher',
  'com.softwinner.settings',
  'com.softwinner.setting',
  'com.softwinner.display',
  'com.softwinner.TvdVideo',
  'com.mediatek.wwtv.tvcenter',
  'com.xiaomi.mitv.res',
  'com.xiaomi.mitv.settings',
  'com.xiaomi.mitv.systemui',
  'com.xiaomi.mitv.providers.settings',
  'com.xiaomi.mitv.tvplayer',
  'com.xiaomi.tv.settings',
  'com.xiaomi.bluetooth',
  'com.mitv.tvhome',
  'com.mitv.tvhome.atv',
  'com.mitv.codec.update',
  'com.amazon.tv.launcher',
  'com.amazon.firehomestarter',
  'com.amazon.tv.settings',
  'com.amazon.tv.settings.v2',
  'com.amazon.tv.settings.core',
  'com.amazon.tv.ime',
  'com.amazon.tv.oobe',
  'com.amazon.tv.notices',
  'com.amazon.dcp',
  'com.amazon.device.settings',
  'com.amazon.device.setup',
  'com.amazon.device.software.ota',
  'com.amazon.imp',
  'com.amazon.venezia',
  'com.amazon.webview',
  'com.amazon.webview.client',
] as const;

export const FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES: readonly string[] = [
  'com.droidlogic.',
  'com.amlogic.',
  'android.rockchip.',
  'com.mediatek.',
  'com.realtek.',
  'com.tanix.',
  'com.ugoos.',
  'com.beelink.',
  'com.mecool.',
  'com.nvidia.shieldtech',
  'com.xiaomi.mitv.',
  'com.xiaomi.tv.',
  'com.mitv.',
  'com.amazon.tv.',
  'com.amazon.device.',
  'com.amazon.webview.',
  'com.intelbras.',
  'com.elsys.',
  'com.seirobotics.',
  'com.homatics.',
  'com.aquario.',
  'com.btv.',
  'com.htv.',
  'com.tcl.',
  'com.semp.',
  'org.droidtv.',
  'com.tpv.',
  'com.sony.dtv.',
  'com.hisense.',
  'com.philco.',
  'com.skyworth.',
] as const;

export const ON_DEVICE_CLEANER_POLICY: OnDeviceCleanerPolicy & {
  firmware_protected_anti_brick_packages: string[];
  firmware_protected_anti_brick_prefixes: string[];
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
    'org.smarttube.stable',
    'org.smarttube.beta',
    'com.teamsmart.videomanager.tv',
    'com.amazon.firetv.youtube',
    'com.amazon.avod',
    'com.amazon.firebat',
    'com.disney.starplus',
    'com.apple.atve.androidtv.appletv',
    'com.apple.atve.amazon.appletv',
    'com.apple.atve.android.appletv',
    'com.apple.atve.sony.appletv',
    'com.cbs.ca',
    'com.cbs.app',
    'com.cbs.ott',
    'com.crunchyroll.crunchyroid',
    'tv.pluto.android',
    'com.viki.android',
    'tv.twitch.android.app',
    'com.samsung.android.tvplus',
    'com.plexapp.android',
    'org.xbmc.kodi',
    'com.stremio.one',
    'com.mercadolibre.android.mplay_tv',
    'com.mercadolibre',
    'br.com.claro.now.smarttvclient',
    'br.com.netcombo.now',
    'com.tid.enjoy',
    'br.com.skymais',
    'com.directv.dtvlatam',
    'br.tv.horizonte.android.premierefc',
    'com.globo.muuandroidv1',
    'br.telecine.androidtv',
    'br.com.telecineplay.android',
    'com.mobilus.recordplay.tv',
    'com.mobilus.recordplay',
    'br.com.sbt.mais',
    'br.com.band.guiatv',
    'br.com.encripta.looke',
    'deezer.android.tv',
    'deezer.android.app',
    'com.amazon.music.tv',
    'com.amazon.mp3',
    'com.google.android.youtube.tvmusic',
    'com.google.android.apps.youtube.music',
    'com.aspiro.tidal',
    'com.apple.android.music',
    'com.esaba.downloader',
    'com.yablio.sendfilestotv',
    'com.lonelycatgames.Xplore',
    'com.phlox.tvwebbrowser',
    'com.tcl.browser',
    'com.amazon.cloud9',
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
    'x.cpe',
    'com.oemservice',
    'com.debby.devour',
    'com.asshow.asshow',
    'com.mozgame.atask.task.ltask',
    'com.abc.nexus',
    'com.mz.sdk',
    'com.hs.cld.Main',
    'com.oem.qa',
    'com.android.vo1d',
    'com.brd.earnrewards',
    'com.iproyal.android',
    'com.free.iproyal',
    'com.pawns.app',
    'com.app.repocket',
    'com.traffmonetizer.client',
    'com.peer2profit.bagent',
    'com.packetshare.app',
    'com.packetshare.appv2',
    'com.earn_fm.app',
    'com.bytelixir.blapp',
    'io.getgrass.www',
    'com.uprock.mining',
    'com.bytecrafted.wipter',
    'com.proxylite.app',
    'com.mysterium.node',
    'network.mysterium.vpn',
    'com.abupdate.fota_demo_iot',
    'com.fota.wirelessupdate',
    'com.sunvov.ota',
    'com.nb.fota',
    'cm.aptoidetv.pt',
    'com.happymod.apk',
    'com.mobile.indiapp',
    'com.noxgroup.app.cleaner',
    'com.cleanteam.oneboost',
    'com.cleaner.booster.battery.security.master',
    'com.supercleaner.antivirus.filemanager',
    'com.securityantiviruscleanermaster360',
    'com.video.fun.app',
    'com.mobdro.android',
    'com.baidu.searchbox',
    'com.charon.rocketfly',
    'com.simple.appstore.flymarket',
    'com.waxrain.airplaydmr',
    'com.rockchips.mediacenter',
    'com.rockchips.dlna',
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
    'com.google.system.',
    'com.abupdate.',
    'com.fota.',
    'com.sunvov.',
    'com.nb.fota.',
    'com.brd.earn',
    'com.pawns.',
    'com.packetshare.',
    'com.earn_fm.',
    'com.earnfm.',
    'com.bytelixir.',
    'io.getgrass.',
    'com.uprock.',
    'com.proxylite.',
    'com.castar.',
    'com.packet.sdk.',
    'com.mysterium.',
    'network.mysterium.',
    'com.qihoo360.',
    'com.happymod.',
    'com.noxgroup.',
    'com.cleanteam.',
    'com.mobdro.',
    'com.baidu.',
  ],
  high_risk_permissions: [
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.BIND_ACCESSIBILITY_SERVICE',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.READ_SMS',
    'android.permission.RECEIVE_SMS',
    'android.permission.PACKAGE_USAGE_STATS',
    'android.permission.BIND_DEVICE_ADMIN',
    'android.permission.INSTALL_PACKAGES',
    'android.permission.DELETE_PACKAGES',
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    'android.permission.WRITE_SETTINGS',
    'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
    'android.permission.ACCESS_BACKGROUND_LOCATION',
  ],
  firmware_protected_anti_brick_packages: [...FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES],
  firmware_protected_anti_brick_prefixes: [...FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES],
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
  'com.android.providers.media': { display_name: 'Media Provider', category: 'ANDROID_SYSTEM', reason: 'Provedor de mídia do sistema não pode entrar no túnel VPN' },
  'com.android.inputmethod.latin': { display_name: 'Teclado AOSP', category: 'ANDROID_SYSTEM', reason: 'Teclado do sistema não pode entrar no túnel VPN' },
  'com.droidlogic.mboxlauncher': { display_name: 'Droidlogic Launcher', category: 'SYSTEM_OEM', reason: 'Launcher de firmware Amlogic não pode trafegar na VPN' },
  'com.newlauncher.tv.debug': { display_name: 'NewLauncher TV Debug', category: 'PLATFORM_SELF', reason: 'Build debug do launcher nunca passa pela VPN' },
  'com.newlauncher.updater': { display_name: 'NewLauncher Updater', category: 'PLATFORM_SELF', reason: 'Atualizador da plataforma nunca passa pela VPN' },
  'com.newlauncher.banners': { display_name: 'NewLauncher Banners', category: 'PLATFORM_SELF', reason: 'Módulo de banners da plataforma nunca passa pela VPN' },
  'com.tvguard.launcher.debug': { display_name: 'TVGuard Launcher Debug', category: 'PLATFORM_SELF', reason: 'Build debug TVGuard nunca passa pela VPN' },
  'com.tvguard.vpn': { display_name: 'TVGuard VPN', category: 'PLATFORM_SELF', reason: 'Núcleo VPN da plataforma nunca passa pela VPN' },
  'org.smarttube.stable': { display_name: 'SmartTube', category: 'STREAMING_VIDEO', reason: 'Cliente YouTube oficial atual deve trafegar 100% direto' },
  'org.smarttube.beta': { display_name: 'SmartTube Beta', category: 'STREAMING_VIDEO', reason: 'Cliente YouTube beta atual deve trafegar 100% direto' },
  'com.teamsmart.videomanager.tv': { display_name: 'SmartTube (Legado)', category: 'STREAMING_VIDEO', reason: 'Cliente YouTube legado deve trafegar 100% direto' },
  'com.amazon.firetv.youtube': { display_name: 'YouTube Fire TV', category: 'STREAMING_VIDEO', reason: 'YouTube no Fire TV deve trafegar 100% direto' },
  'com.amazon.avod': { display_name: 'Prime Video Fire TV', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM/anti-proxy nunca deve passar pela VPN' },
  'com.amazon.firebat': { display_name: 'Prime Video Fire TV Core', category: 'STREAMING_GLOBAL', reason: 'Componente nativo Prime Video Fire TV sempre direto' },
  'com.disney.starplus': { display_name: 'Star+ (Legado)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM global nunca deve passar pela VPN' },
  'com.apple.atve.androidtv.appletv': { display_name: 'Apple TV (Android TV)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM Widevine nunca deve passar pela VPN' },
  'com.apple.atve.amazon.appletv': { display_name: 'Apple TV (Fire TV)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM Widevine nunca deve passar pela VPN' },
  'com.apple.atve.android.appletv': { display_name: 'Apple TV (Android)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM Widevine nunca deve passar pela VPN' },
  'com.apple.atve.sony.appletv': { display_name: 'Apple TV (Sony TV)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM Widevine nunca deve passar pela VPN' },
  'com.cbs.ca': { display_name: 'Paramount+ (Brasil/LatAm)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM com bloqueio anti-VPN sempre direto' },
  'com.cbs.app': { display_name: 'Paramount+ (Mobile/US)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM com bloqueio anti-VPN sempre direto' },
  'com.cbs.ott': { display_name: 'Paramount+ (TV US)', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM com bloqueio anti-VPN sempre direto' },
  'com.crunchyroll.crunchyroid': { display_name: 'Crunchyroll', category: 'STREAMING_GLOBAL', reason: 'Streaming oficial de anime sempre na internet direta' },
  'tv.pluto.android': { display_name: 'Pluto TV', category: 'STREAMING_VIDEO', reason: 'Streaming FAST gratuito geolocalizado sempre direto' },
  'com.viki.android': { display_name: 'Rakuten Viki', category: 'STREAMING_GLOBAL', reason: 'Streaming DRM com bloqueio anti-VPN sempre direto' },
  'tv.twitch.android.app': { display_name: 'Twitch', category: 'STREAMING_VIDEO', reason: 'Plataforma de lives de alto tráfego sempre direta' },
  'com.samsung.android.tvplus': { display_name: 'Samsung TV Plus', category: 'STREAMING_VIDEO', reason: 'Streaming FAST oficial sempre na internet direta' },
  'com.plexapp.android': { display_name: 'Plex', category: 'MEDIA_PLAYER', reason: 'Servidor/player de mídia local e streaming sempre direto' },
  'org.xbmc.kodi': { display_name: 'Kodi', category: 'MEDIA_PLAYER', reason: 'Central de mídia local/extensões não deve usar túnel VPN' },
  'com.stremio.one': { display_name: 'Stremio', category: 'MEDIA_PLAYER', reason: 'Player com risco de tráfego P2P/torrent proibido na VPN' },
  'com.mercadolibre.android.mplay_tv': { display_name: 'Mercado Play TV', category: 'STREAMING_BR', reason: 'Streaming gratuito Mercado Livre (Android TV) sempre direto' },
  'com.mercadolibre': { display_name: 'Mercado Livre / Play', category: 'STREAMING_BR', reason: 'App oficial Mercado Livre/Play (anti-fraude) sempre direto' },
  'br.com.claro.now.smarttvclient': { display_name: 'Claro tv+ (Android TV)', category: 'STREAMING_BR', reason: 'TV por assinatura DRM/geo Brasil sempre na internet direta' },
  'br.com.netcombo.now': { display_name: 'Claro tv+ / NOW', category: 'STREAMING_BR', reason: 'App oficial Claro tv+ (mobile/legado) sempre direto' },
  'com.tid.enjoy': { display_name: 'Vivo Play / Vivo TV', category: 'STREAMING_BR', reason: 'App oficial Telefônica/Vivo Play (DRM) sempre direto' },
  'br.com.skymais': { display_name: 'SKY+ Brasil', category: 'STREAMING_BR', reason: 'Streaming oficial SKY+ (DRM/geo BR) sempre direto' },
  'com.directv.dtvlatam': { display_name: 'DGO (DIRECTV GO)', category: 'STREAMING_BR', reason: 'Streaming oficial DGO/Vrio (DRM/geo) sempre direto' },
  'br.tv.horizonte.android.premierefc': { display_name: 'Premiere (Globo)', category: 'STREAMING_BR', reason: 'Streaming esportivo DRM Globo sempre direto' },
  'com.globo.muuandroidv1': { display_name: 'Canais Globo (Legado)', category: 'STREAMING_BR', reason: 'Streaming DRM Grupo Globo sempre direto' },
  'br.telecine.androidtv': { display_name: 'Telecine TV (Legado)', category: 'STREAMING_BR', reason: 'Streaming DRM Telecine sempre direto' },
  'br.com.telecineplay.android': { display_name: 'Telecine (Legado)', category: 'STREAMING_BR', reason: 'Streaming DRM Telecine sempre direto' },
  'com.mobilus.recordplay.tv': { display_name: 'RecordPlus / PlayPlus TV', category: 'STREAMING_BR', reason: 'Streaming oficial Record (Android TV) sempre direto' },
  'com.mobilus.recordplay': { display_name: 'RecordPlus / PlayPlus', category: 'STREAMING_BR', reason: 'Streaming oficial Record sempre direto' },
  'br.com.sbt.mais': { display_name: '+SBT', category: 'STREAMING_BR', reason: 'Streaming oficial SBT sempre na internet direta' },
  'br.com.band.guiatv': { display_name: 'Bandplay', category: 'STREAMING_BR', reason: 'Streaming oficial Grupo Bandeirantes sempre direto' },
  'br.com.encripta.looke': { display_name: 'Looke', category: 'STREAMING_BR', reason: 'Streaming DRM brasileiro sempre na internet direta' },
  'deezer.android.tv': { display_name: 'Deezer TV', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'deezer.android.app': { display_name: 'Deezer', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.amazon.music.tv': { display_name: 'Amazon Music TV', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.amazon.mp3': { display_name: 'Amazon Music', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.google.android.youtube.tvmusic': { display_name: 'YouTube Music TV', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.google.android.apps.youtube.music': { display_name: 'YouTube Music', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.aspiro.tidal': { display_name: 'TIDAL', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio Hi-Fi deve trafegar 100% direto' },
  'com.apple.android.music': { display_name: 'Apple Music', category: 'STREAMING_AUDIO', reason: 'Streaming de áudio deve trafegar 100% direto' },
  'com.microsoft.emmx': { display_name: 'Microsoft Edge', category: 'BROWSER', reason: 'Navegador proibido na VPN para impedir proxy aberto' },
  'com.brave.browser': { display_name: 'Brave Browser', category: 'BROWSER', reason: 'Navegador proibido na VPN para impedir proxy aberto' },
  'org.mozilla.tv.firefox': { display_name: 'Firefox TV', category: 'BROWSER', reason: 'Navegador proibido na VPN para impedir proxy aberto' },
  'com.opera.mini.native': { display_name: 'Opera Mini', category: 'BROWSER', reason: 'Navegador proibido na VPN para impedir proxy aberto' },
  'com.opera.gx': { display_name: 'Opera GX', category: 'BROWSER', reason: 'Navegador proibido na VPN para impedir proxy aberto' },
  'com.phlox.tvwebbrowser': { display_name: 'TV Bro', category: 'BROWSER', reason: 'Navegador TV proibido na VPN para impedir proxy aberto' },
  'com.tcl.browser': { display_name: 'BrowseHere', category: 'BROWSER', reason: 'Navegador TV proibido na VPN para impedir proxy aberto' },
  'com.cloudmosa.puffinTV': { display_name: 'Puffin TV', category: 'BROWSER', reason: 'Navegador TV proibido na VPN para impedir proxy aberto' },
  'com.amazon.cloud9': { display_name: 'Amazon Silk Browser', category: 'BROWSER', reason: 'Navegador Fire TV proibido na VPN para impedir proxy aberto' },
  'com.esaba.downloader': { display_name: 'Downloader by AFTVnews', category: 'DOWNLOADER_UTILITY', reason: 'Downloader possui navegador/downloads e não pode usar a VPN' },
  'com.yablio.sendfilestotv': { display_name: 'Send Files to TV', category: 'DOWNLOADER_UTILITY', reason: 'Transferência LAN exige rede local direta fora da VPN' },
  'com.lonelycatgames.Xplore': { display_name: 'X-plore File Manager', category: 'DOWNLOADER_UTILITY', reason: 'Gerenciador LAN/nuvem exige rede direta fora da VPN' },
  'com.google.android.apps.tv.launcherx': { display_name: 'Google TV Home', category: 'SYSTEM_GOOGLE', reason: 'Launcher Google TV nunca entra no túnel VPN' },
  'com.google.android.tvlauncher': { display_name: 'Android TV Home', category: 'SYSTEM_GOOGLE', reason: 'Launcher Android TV nunca entra no túnel VPN' },
  'com.google.android.leanbacklauncher': { display_name: 'Android TV Leanback', category: 'SYSTEM_GOOGLE', reason: 'Launcher Leanback nunca entra no túnel VPN' },
  'com.google.android.tvrecommendations': { display_name: 'Android TV Core Services', category: 'SYSTEM_GOOGLE', reason: 'Serviço de sistema Android TV nunca entra no túnel VPN' },
  'com.google.android.apps.mediashell': { display_name: 'Chromecast built-in', category: 'SYSTEM_GOOGLE', reason: 'Cast exige rede local LAN fora da VPN' },
  'com.google.android.katniss': { display_name: 'Google Assistant TV', category: 'SYSTEM_GOOGLE', reason: 'Assistente Google nunca entra no túnel VPN' },
  'com.amazon.venezia': { display_name: 'Amazon Appstore', category: 'SYSTEM_STORE', reason: 'Loja Fire TV e downloads nunca trafegam na VPN' },
  'com.amazon.tv.launcher': { display_name: 'Fire TV Home', category: 'SYSTEM_OEM', reason: 'Launcher Fire OS nunca entra no túnel VPN' },
  'com.amazon.tv.settings.v2': { display_name: 'Fire TV Settings', category: 'SYSTEM_OEM', reason: 'Configurações Fire OS nunca entram no túnel VPN' },
  'com.xiaomi.mitv.tvhome': { display_name: 'Xiaomi PatchWall / Mi TV', category: 'SYSTEM_OEM', reason: 'Launcher Xiaomi TV nunca entra no túnel VPN' },
  'cm.aptoidetv.pt': { display_name: 'Aptoide TV', category: 'SYSTEM_STORE', reason: 'Loja alternativa de APKs proibida na VPN' },
  'cm.aptoide.pt': { display_name: 'Aptoide Store', category: 'SYSTEM_STORE', reason: 'Loja alternativa de APKs proibida na VPN' },
  'com.nu.production': { display_name: 'Nubank', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'com.itau': { display_name: 'Itaú', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'com.bradesco': { display_name: 'Bradesco', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'br.com.bb.android': { display_name: 'Banco do Brasil', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'br.com.gabba.Caixa': { display_name: 'Caixa', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'br.gov.caixa.tem': { display_name: 'CAIXA Tem', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'com.santander.app': { display_name: 'Santander Brasil', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'br.com.intermedium': { display_name: 'Banco Inter', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'com.mercadopago.wallet': { display_name: 'Mercado Pago', category: 'BANKING_BR', reason: 'Carteira digital exige IP residencial direto (antifraude)' },
  'com.picpay': { display_name: 'PicPay', category: 'BANKING_BR', reason: 'Carteira digital exige IP residencial direto (antifraude)' },
  'com.c6bank.app': { display_name: 'C6 Bank', category: 'BANKING_BR', reason: 'App bancário exige IP residencial direto (segurança/antifraude)' },
  'br.gov.meugovbr': { display_name: 'Gov.br', category: 'BANKING_BR', reason: 'Identidade digital governamental nunca deve passar pela VPN' },
};

const FALLBACK_POLICY: SecurityPolicyDocument = {
  schema_version: '2.3.0',
  rule: 'STRICT_POSITIVE_ALLOWLIST_ONLY',
  never_route_through_vpn_packages: Object.keys(PROTECTED_METADATA),
  never_route_prefixes: [
    'com.android.',
    'com.google.android.',
    'android.',
    'com.newlauncher.',
    'com.tvguard.',
    'com.amazon.',
    'com.apple.atve.',
    'com.xiaomi.mitv.',
  ],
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
  firmware_protected_anti_brick_prefixes: [...FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES],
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
        firmware_protected_anti_brick_prefixes:
          Array.isArray(parsed.firmware_protected_anti_brick_prefixes) &&
          parsed.firmware_protected_anti_brick_prefixes.length > 0
            ? parsed.firmware_protected_anti_brick_prefixes
            : FALLBACK_POLICY.firmware_protected_anti_brick_prefixes,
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
  const antiBrickPrefixes =
    policy.firmware_protected_anti_brick_prefixes?.length > 0
      ? policy.firmware_protected_anti_brick_prefixes
      : ON_DEVICE_CLEANER_POLICY.firmware_protected_anti_brick_prefixes;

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
    firmware_protected_anti_brick_prefixes: Array.from(new Set(antiBrickPrefixes)),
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

const EXTRA_SYSTEM_PROTECTED_PACKAGES = new Set<string>([
  'android',
  'com.android.systemui',
  'com.android.settings',
  'com.android.tv.settings',
  'com.newlauncher.tv',
  'com.newlauncher.tv.debug',
  'com.tvguard.launcher',
  'com.tvguard.launcher.debug',
  'com.tvguard.vpn',
]);

/**
 * Verifica se um pacote é protegido pela lista imutável anti-brick (97 pacotes + 31 prefixos +
 * núcleos de sistema/NewLauncher/Settings) e, opcionalmente, pelo App de TV principal do aparelho.
 * Usado por `#24 CLEAR_TV_APP_CACHE`, `#25 QUARANTINE_APPS` e `PATCH /devices/:id/shield`.
 */
export function isPackageAntiBrickProtected(
  packageName: string,
  policy: SecurityPolicyDocument,
  extraProtectedPackages: Iterable<string> = [],
): { protected: boolean; reason: string } {
  const normalized = packageName.trim().toLowerCase();
  if (!normalized) {
    return { protected: true, reason: 'Nome de pacote vazio é proibido.' };
  }

  if (EXTRA_SYSTEM_PROTECTED_PACKAGES.has(normalized)) {
    return {
      protected: true,
      reason: `O pacote '${packageName}' é protegido pelo núcleo da plataforma/sistema e não pode sofrer quarentena ou bloqueio.`,
    };
  }

  for (const extra of extraProtectedPackages) {
    if (typeof extra === 'string' && extra.trim().toLowerCase() === normalized) {
      return {
        protected: true,
        reason: `O pacote '${packageName}' é o aplicativo de TV protegido deste dispositivo e não pode ser bloqueado.`,
      };
    }
  }

  const antiBrickList =
    policy.firmware_protected_anti_brick_packages?.length > 0
      ? policy.firmware_protected_anti_brick_packages
      : FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES;
  if (antiBrickList.some((p) => p.toLowerCase() === normalized)) {
    return {
      protected: true,
      reason: `O pacote '${packageName}' consta na lista imutável anti-brick de firmware e não pode ser bloqueado.`,
    };
  }

  const antiBrickPrefixes =
    policy.firmware_protected_anti_brick_prefixes?.length > 0
      ? policy.firmware_protected_anti_brick_prefixes
      : FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES;
  for (const prefix of antiBrickPrefixes) {
    if (normalized.startsWith(prefix.toLowerCase())) {
      return {
        protected: true,
        reason: `O pacote '${packageName}' utiliza o prefixo protegido anti-brick '${prefix}' e não pode ser bloqueado.`,
      };
    }
  }

  return { protected: false, reason: '' };
}
