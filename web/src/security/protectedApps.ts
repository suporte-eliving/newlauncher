/**
 * Espelho imutável de `contracts/security-policy.json` (v2.2.0)
 * REGRA ABSOLUTA: Aplicativos protegidos e prefixos de sistema NUNCA podem entrar na VPN.
 */
export const SECURITY_POLICY_VERSION = '2.2.0';
export const VPN_ALLOWLIST_RULE = 'STRICT_POSITIVE_ALLOWLIST_ONLY';

export const NEVER_ROUTE_THROUGH_VPN_PACKAGES: readonly string[] = [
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
] as const;

export const NEVER_ROUTE_PREFIXES: readonly string[] = [
  'com.android.',
  'com.google.android.',
  'android.',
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
  return NEVER_ROUTE_PREFIXES.some((prefix) => pkg.startsWith(prefix));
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
