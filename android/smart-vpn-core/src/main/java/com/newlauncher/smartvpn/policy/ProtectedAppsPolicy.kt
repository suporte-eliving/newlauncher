package com.newlauncher.smartvpn.policy

import java.util.Collections

/**
 * Política Imutável Anti-VPN-Global do NewLauncher v2.0 (Seção 5 / contracts/security-policy.json).
 *
 * REGRAS INVIOLÁVEIS:
 * 1. Isolamento EXCLUSIVAMENTE por lista positiva estrita (`STRICT_POSITIVE_ALLOWLIST_ONLY`).
 * 2. NUNCA utilizar lista de exclusão (`addDisallowedApplication`) como mecanismo principal de isolamento.
 * 3. Aplicativos de streaming de terceiros, navegadores, lojas, serviços Google, sistema Android,
 *    updates, banners, API administrativa e o próprio NewLauncher NUNCA entram no túnel VPN.
 * 4. Always-on VPN e Lockdown permanecem DESLIGADOS por padrão.
 */
object ProtectedAppsPolicy {

    const val SCHEMA_VERSION: String = "2.0.0"
    const val RULE: String = "STRICT_POSITIVE_ALLOWLIST_ONLY"

    /** Always-on VPN e lockdown são sempre desligados por padrão. */
    const val ALWAYS_ON_VPN_DEFAULT: Boolean = false
    const val LOCKDOWN_VPN_DEFAULT: Boolean = false

    /**
     * Lista imutável de pacotes que JAMAIS podem ser roteados pela VPN.
     * Espelha integralmente `never_route_through_vpn_packages` + `firmware_protected_anti_brick_packages`
     * de `contracts/security-policy.json`.
     */
    val NEVER_ROUTE_THROUGH_VPN_PACKAGES: Set<String> = Collections.unmodifiableSet(
        linkedSetOf(
            // Streaming comercial de terceiros
            "com.netflix.mediaclient",
            "com.netflix.ninja",
            "com.amazon.avod.thirdpartyclient",
            "com.amazon.amazonvideo.livingroom",
            "com.google.android.youtube",
            "com.google.android.youtube.tv",
            "com.google.android.youtube.tvkids",
            "com.google.android.apps.youtube.kids",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta",
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.hbo.hbonow",
            "com.globo.globotv",
            "com.spotify.tv.android",
            "com.spotify.music",
            // Navegadores
            "com.android.chrome",
            "org.mozilla.firefox",
            "com.opera.browser",
            "acr.browser.barebones",
            // Loja e Google Play Services / Framework
            "com.android.vending",
            "com.google.android.gms",
            "com.google.android.gsf",
            "com.google.android.gsf.login",
            // Sistema Android e componentes críticos anti-brick
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.vpndialogs",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.providers.downloads",
            "com.android.providers.settings",
            "com.android.providers.media",
            "com.android.webview",
            "com.google.android.webview",
            "com.android.inputmethod.latin",
            "com.droidlogic.mboxlauncher",
            // Próprio NewLauncher / TVGuard, updates, banners e API
            "com.newlauncher.tv",
            "com.newlauncher.tv.debug",
            "com.newlauncher.updater",
            "com.newlauncher.banners",
            "com.tvguard.launcher",
            "com.tvguard.launcher.debug",
            "com.tvguard.vpn"
        )
    )

    /**
     * Prefixos imutáveis de pacotes proibidos na VPN.
     * Espelha `never_route_prefixes` de `contracts/security-policy.json` + namespace interno NewLauncher.
     */
    val NEVER_ROUTE_PREFIXES: Set<String> = Collections.unmodifiableSet(
        linkedSetOf(
            "com.android.",
            "com.google.android.",
            "android.",
            "com.newlauncher.",
            "com.tvguard."
        )
    )

    /**
     * Validação rigorosa de sintaxe de package name Android.
     */
    private val PACKAGE_NAME_REGEX = Regex("^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z0-9_]+)*$")

    /**
     * Retorna `true` se o pacote for protegido/proibido e JAMAIS puder entrar na allowlist da VPN.
     */
    fun isProtected(packageName: String): Boolean {
        val normalized = normalizePackageName(packageName)
        if (normalized.isEmpty()) return true
        if (!PACKAGE_NAME_REGEX.matches(normalized)) return true
        if (normalized in NEVER_ROUTE_THROUGH_VPN_PACKAGES) return true
        return NEVER_ROUTE_PREFIXES.any { prefix -> normalized.startsWith(prefix) }
    }

    /**
     * Retorna o motivo legível pelo qual o pacote é proibido na VPN, ou `null` se elegível para avaliação.
     */
    fun getProtectionReason(packageName: String): String? {
        val normalized = normalizePackageName(packageName)
        if (normalized.isEmpty()) return "Nome de pacote vazio é proibido na VPN."
        if (!PACKAGE_NAME_REGEX.matches(normalized)) return "Nome de pacote inválido: '$packageName'."
        if (normalized in NEVER_ROUTE_THROUGH_VPN_PACKAGES) {
            return "Pacote '$normalized' pertence à lista imutável de aplicativos protegidos fora da VPN."
        }
        val matchedPrefix = NEVER_ROUTE_PREFIXES.firstOrNull { normalized.startsWith(it) }
        if (matchedPrefix != null) {
            return "Pacote '$normalized' pertence ao prefixo protegido '$matchedPrefix' (nunca roteado na VPN)."
        }
        return null
    }

    /**
     * Filtra uma coleção mantendo exclusivamente pacotes que NÃO são protegidos.
     */
    fun filterNonProtected(packages: Collection<String>): Set<String> {
        return packages
            .asSequence()
            .map { normalizePackageName(it) }
            .filter { it.isNotEmpty() && !isProtected(it) }
            .toCollection(LinkedHashSet())
    }

    /**
     * Lança [SecurityException] imediatamente se o pacote for protegido.
     */
    fun assertNotProtected(packageName: String) {
        val reason = getProtectionReason(packageName)
        if (reason != null) {
            throw SecurityException(reason)
        }
    }

    fun normalizePackageName(packageName: String): String = packageName.trim().lowercase()

    fun normalizeSha256(certSha256: String): String =
        certSha256.trim().replace(":", "").replace("-", "").replace(" ", "").uppercase()
}
