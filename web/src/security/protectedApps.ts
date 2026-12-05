/**
 * Espelho imutável de `contracts/security-policy.json` (v2.3.0)
 * REGRA ABSOLUTA: Aplicativos protegidos e prefixos de sistema NUNCA podem entrar na VPN.
 */
export const SECURITY_POLICY_VERSION = '2.3.0';
export const VPN_ALLOWLIST_RULE = 'STRICT_POSITIVE_ALLOWLIST_ONLY';

export const NEVER_ROUTE_THROUGH_VPN_PACKAGES: readonly string[] = [
  // Base oficial (37)
  'com.netflix.mediaclient',
  'com.netflix.ninja',
  'com.amazon.avod.thirdpartyclient',
  'com.amazon.amazonvideo.livingroom',
  'com.google.android.youtube',
  'com.google.android.youtube.tv',
  'com.google.android.youtube.tvkids',
  'com.google.android.apps.youtube.kids',
  'com.liskovsoft.smarttubetv',
  'com.liskovsoft.smarttubetv.beta',
  'com.disney.disneyplus',
  'com.wbd.stream',
  'com.hbo.hbonow',
  'com.globo.globotv',
  'com.spotify.tv.android',
  'com.spotify.music',
  'com.android.chrome',
  'org.mozilla.firefox',
  'com.opera.browser',
  'acr.browser.barebones',
  'com.android.vending',
  'com.google.android.gms',
  'com.google.android.gsf',
  'com.google.android.gsf.login',
  'android',
  'com.android.systemui',
  'com.android.settings',
  'com.android.tv.settings',
  'com.android.vpndialogs',
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
  'com.android.providers.downloads',
  'com.android.providers.settings',
  'com.android.webview',
  'com.google.android.webview',
  'com.newlauncher.tv',
  'com.tvguard.launcher',
  // Sincronização Kotlin / Plataforma (8)
  'com.android.providers.media',
  'com.android.inputmethod.latin',
  'com.droidlogic.mboxlauncher',
  'com.newlauncher.tv.debug',
  'com.newlauncher.updater',
  'com.newlauncher.banners',
  'com.tvguard.launcher.debug',
  'com.tvguard.vpn',
  // Streaming Vídeo Global, Fire TV, SmartTube & Players Locais (22)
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
  // Streaming & TV por Assinatura no Brasil (16)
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
  // Streaming de Áudio (8)
  'deezer.android.tv',
  'deezer.android.app',
  'com.amazon.music.tv',
  'com.amazon.mp3',
  'com.google.android.youtube.tvmusic',
  'com.google.android.apps.youtube.music',
  'com.aspiro.tidal',
  'com.apple.android.music',
  // Navegadores, Downloaders e Transferência de Arquivos — Anti-Proxy Aberto (12)
  'com.microsoft.emmx',
  'com.brave.browser',
  'org.mozilla.tv.firefox',
  'com.opera.mini.native',
  'com.opera.gx',
  'com.phlox.tvwebbrowser',
  'com.tcl.browser',
  'com.cloudmosa.puffinTV',
  'com.amazon.cloud9',
  'com.esaba.downloader',
  'com.yablio.sendfilestotv',
  'com.lonelycatgames.Xplore',
  // Ecossistema Google TV / Android TV / Fire TV / Xiaomi / Lojas (12)
  'com.google.android.apps.tv.launcherx',
  'com.google.android.tvlauncher',
  'com.google.android.leanbacklauncher',
  'com.google.android.tvrecommendations',
  'com.google.android.apps.mediashell',
  'com.google.android.katniss',
  'com.amazon.venezia',
  'com.amazon.tv.launcher',
  'com.amazon.tv.settings.v2',
  'com.xiaomi.mitv.tvhome',
  'cm.aptoidetv.pt',
  'cm.aptoide.pt',
  // Bancos, Carteiras Digitais e Gov.br — Antifraude (12)
  'com.nu.production',
  'com.itau',
  'com.bradesco',
  'br.com.bb.android',
  'br.com.gabba.Caixa',
  'br.gov.caixa.tem',
  'com.santander.app',
  'br.com.intermedium',
  'com.mercadopago.wallet',
  'com.picpay',
  'com.c6bank.app',
  'br.gov.meugovbr',
] as const;

export const NEVER_ROUTE_PREFIXES: readonly string[] = [
  'com.android.',
  'com.google.android.',
  'android.',
  'com.newlauncher.',
  'com.tvguard.',
  'com.amazon.',
  'com.apple.atve.',
  'com.xiaomi.mitv.',
] as const;

export const VPN_MANDATORY_PRECONDITIONS: readonly string[] = [
  'authorized_tv_app_present',
  'authorized_tv_app_installed',
  'signing_certificate_matches',
  'device_license_valid',
  'policy_signature_valid',
  'package_not_in_protected_list',
  'add_allowed_application_succeeded',
  'firmware_isolation_supported_and_no_shared_uid_leak',
] as const;

export interface VpnPackageValidationResult {
  allowed: boolean;
  normalizedPackage: string;
  reason?: string;
}

const PROTECTED_SET = new Set(NEVER_ROUTE_THROUGH_VPN_PACKAGES.map((p) => p.toLowerCase()));
const PROTECTED_PREFIXES_LOWER = NEVER_ROUTE_PREFIXES.map((prefix) => prefix.toLowerCase());

/**
 * Verifica no frontend se um pacote Android está terminantemente proibido de entrar na VPN.
 * Complementa (mas nunca substitui) a trava HTTP 422 do backend e os 8 guardiões do Android.
 */
export function isProtectedVpnPackage(
  packageName: string,
  extraProtectedPackages: readonly string[] = [],
): boolean {
  const pkg = packageName.trim().toLowerCase();
  if (!pkg) return true;
  if (PROTECTED_SET.has(pkg)) return true;
  if (extraProtectedPackages.some((item) => item.trim().toLowerCase() === pkg)) return true;
  return PROTECTED_PREFIXES_LOWER.some((prefix) => pkg.startsWith(prefix));
}

export function validatePackageForVpn(
  packageName: string,
  extraProtectedPackages: readonly string[] = [],
): VpnPackageValidationResult {
  const normalizedPackage = packageName.trim();
  if (!normalizedPackage) {
    return {
      allowed: false,
      normalizedPackage: '',
      reason: 'Informe um nome de pacote Android válido (ex.: com.empresa.tv).',
    };
  }
  if (isProtectedVpnPackage(normalizedPackage, extraProtectedPackages)) {
    return {
      allowed: false,
      normalizedPackage,
      reason:
        `BLOQUEADO PELA POLÍTICA DE SEGURANÇA: "${normalizedPackage}" é um aplicativo protegido ou componente de sistema e NUNCA pode trafegar pela VPN (lista positiva estrita).`,
    };
  }
  return {
    allowed: true,
    normalizedPackage,
  };
}

const ANTI_BRICK_QUARANTINE_PACKAGES = new Set(
  [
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
    'com.google.android.gms',
    'com.android.vending',
    'com.google.android.gsf',
    'com.google.android.gsf.login',
    'com.google.android.apps.tv.launcherx',
    'com.google.android.tvlauncher',
    'com.google.android.leanbacklauncher',
    'com.android.bluetooth',
    'com.android.permissioncontroller',
    'com.google.android.permissioncontroller',
    'com.android.networkstack',
    'com.google.android.networkstack',
    'com.newlauncher.tv',
    'com.newlauncher.tv.debug',
    'com.tvguard.launcher',
    'com.tvguard.vpn',
    'com.global.unitviptv',
    'com.google.android.youtube.tv',
    'com.google.android.youtube',
    'com.google.android.youtube.tvkids',
    'com.google.android.apps.youtube.kids',
    'com.liskovsoft.smarttubetv',
    'com.liskovsoft.smarttubetv.beta',
    'org.smarttube.stable',
    'org.smarttube.beta',
    'com.netflix.ninja',
    'com.netflix.mediaclient',
  ].map((p) => p.toLowerCase()),
);

const ANTI_BRICK_QUARANTINE_PREFIXES: readonly string[] = [
  'com.newlauncher.',
  'com.tvguard.',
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
];

/**
 * Impede no frontend que aplicativos essenciais (NewLauncher, Configurações/Wi-Fi,
 * sistema anti-brick, YouTube, Netflix ou o App de TV do cliente) sejam enviados para Quarentena.
 */
export function isProtectedFromQuarantine(
  packageName: string,
  tvAppPackage?: string | null,
): boolean {
  const pkg = packageName.trim().toLowerCase();
  if (!pkg) return true;
  if (tvAppPackage && pkg === tvAppPackage.trim().toLowerCase()) return true;
  if (ANTI_BRICK_QUARANTINE_PACKAGES.has(pkg)) return true;
  return ANTI_BRICK_QUARANTINE_PREFIXES.some((prefix) => pkg.startsWith(prefix));
}
