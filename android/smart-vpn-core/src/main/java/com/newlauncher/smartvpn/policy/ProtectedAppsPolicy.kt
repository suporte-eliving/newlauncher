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

    const val SCHEMA_VERSION: String = "2.3.0"
    const val RULE: String = "STRICT_POSITIVE_ALLOWLIST_ONLY"

    /** Always-on VPN e lockdown são sempre desligados por padrão. */
    const val ALWAYS_ON_VPN_DEFAULT: Boolean = false
    const val LOCKDOWN_VPN_DEFAULT: Boolean = false

    /**
     * Lista imutável de 127 pacotes que JAMAIS podem ser roteados pela VPN.
     * Espelha integralmente `never_route_through_vpn_packages` de `contracts/security-policy.json` (v2.3.0).
     * Preserva o casing oficial do manifesto (ex.: `Xplore`, `puffinTV`, `Caixa`);
     * a verificação usa [NEVER_ROUTE_THROUGH_VPN_PACKAGES_LOWER] para matching case-insensitive.
     */
    val NEVER_ROUTE_THROUGH_VPN_PACKAGES: Set<String> = Collections.unmodifiableSet(
        linkedSetOf(
            // Streaming comercial de terceiros (legado + global + Fire TV + SmartTube + Players locais)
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
            // Navegadores (legado)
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
            "com.tvguard.vpn",
            // Streaming Vídeo Global, Fire TV, SmartTube & Players Locais (22)
            "org.smarttube.stable",
            "org.smarttube.beta",
            "com.teamsmart.videomanager.tv",
            "com.amazon.firetv.youtube",
            "com.amazon.avod",
            "com.amazon.firebat",
            "com.disney.starplus",
            "com.apple.atve.androidtv.appletv",
            "com.apple.atve.amazon.appletv",
            "com.apple.atve.android.appletv",
            "com.apple.atve.sony.appletv",
            "com.cbs.ca",
            "com.cbs.app",
            "com.cbs.ott",
            "com.crunchyroll.crunchyroid",
            "tv.pluto.android",
            "com.viki.android",
            "tv.twitch.android.app",
            "com.samsung.android.tvplus",
            "com.plexapp.android",
            "org.xbmc.kodi",
            "com.stremio.one",
            // Streaming & TV por Assinatura no Brasil (16)
            "com.mercadolibre.android.mplay_tv",
            "com.mercadolibre",
            "br.com.claro.now.smarttvclient",
            "br.com.netcombo.now",
            "com.tid.enjoy",
            "br.com.skymais",
            "com.directv.dtvlatam",
            "br.tv.horizonte.android.premierefc",
            "com.globo.muuandroidv1",
            "br.telecine.androidtv",
            "br.com.telecineplay.android",
            "com.mobilus.recordplay.tv",
            "com.mobilus.recordplay",
            "br.com.sbt.mais",
            "br.com.band.guiatv",
            "br.com.encripta.looke",
            // Streaming de Áudio (8)
            "deezer.android.tv",
            "deezer.android.app",
            "com.amazon.music.tv",
            "com.amazon.mp3",
            "com.google.android.youtube.tvmusic",
            "com.google.android.apps.youtube.music",
            "com.aspiro.tidal",
            "com.apple.android.music",
            // Navegadores, Downloaders e Transferência de Arquivos — Anti-Proxy Aberto (12)
            "com.microsoft.emmx",
            "com.brave.browser",
            "org.mozilla.tv.firefox",
            "com.opera.mini.native",
            "com.opera.gx",
            "com.phlox.tvwebbrowser",
            "com.tcl.browser",
            "com.cloudmosa.puffinTV",
            "com.amazon.cloud9",
            "com.esaba.downloader",
            "com.yablio.sendfilestotv",
            "com.lonelycatgames.Xplore",
            // Ecossistema Google TV / Android TV / Fire TV / Xiaomi / Lojas (12)
            "com.google.android.apps.tv.launcherx",
            "com.google.android.tvlauncher",
            "com.google.android.leanbacklauncher",
            "com.google.android.tvrecommendations",
            "com.google.android.apps.mediashell",
            "com.google.android.katniss",
            "com.amazon.venezia",
            "com.amazon.tv.launcher",
            "com.amazon.tv.settings.v2",
            "com.xiaomi.mitv.tvhome",
            "cm.aptoidetv.pt",
            "cm.aptoide.pt",
            // Bancos, Carteiras Digitais e Gov.br — Antifraude (12)
            "com.nu.production",
            "com.itau",
            "com.bradesco",
            "br.com.bb.android",
            "br.com.gabba.Caixa",
            "br.gov.caixa.tem",
            "com.santander.app",
            "br.com.intermedium",
            "com.mercadopago.wallet",
            "com.picpay",
            "com.c6bank.app",
            "br.gov.meugovbr"
        )
    )

    /**
     * Espelho normalizado em minúsculas de [NEVER_ROUTE_THROUGH_VPN_PACKAGES] para
     * impedir bypass por capitalização mista (ex.: `Xplore`, `puffinTV`, `Caixa`).
     */
    val NEVER_ROUTE_THROUGH_VPN_PACKAGES_LOWER: Set<String> = Collections.unmodifiableSet(
        NEVER_ROUTE_THROUGH_VPN_PACKAGES.mapTo(LinkedHashSet()) { it.lowercase() }
    )

    /**
     * Prefixos imutáveis de pacotes proibidos na VPN (8 prefixos oficiais — v2.3.0).
     * Espelha `never_route_prefixes` de `contracts/security-policy.json`.
     */
    val NEVER_ROUTE_PREFIXES: Set<String> = Collections.unmodifiableSet(
        linkedSetOf(
            "com.android.",
            "com.google.android.",
            "android.",
            "com.newlauncher.",
            "com.tvguard.",
            "com.amazon.",
            "com.apple.atve.",
            "com.xiaomi.mitv."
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
        if (normalized in NEVER_ROUTE_THROUGH_VPN_PACKAGES_LOWER) return true
        return NEVER_ROUTE_PREFIXES.any { prefix -> normalized.startsWith(prefix) }
    }

    /**
     * Retorna o motivo legível pelo qual o pacote é proibido na VPN, ou `null` se elegível para avaliação.
     */
    fun getProtectionReason(packageName: String): String? {
        val normalized = normalizePackageName(packageName)
        if (normalized.isEmpty()) return "Nome de pacote vazio é proibido na VPN."
        if (!PACKAGE_NAME_REGEX.matches(normalized)) return "Nome de pacote inválido: '$packageName'."
        if (normalized in NEVER_ROUTE_THROUGH_VPN_PACKAGES_LOWER) {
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
