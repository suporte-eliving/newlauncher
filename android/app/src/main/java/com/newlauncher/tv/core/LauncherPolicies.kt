package com.newlauncher.tv.core

import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

enum class BackAction {
    CLOSE_MODAL,
    FOCUS_PRIMARY_TV,
    ALLOW_EXIT
}

object BackKeyPolicy {
    fun decide(hasOpenModal: Boolean, isDefaultHomeLauncher: Boolean): BackAction {
        if (hasOpenModal) return BackAction.CLOSE_MODAL
        return if (isDefaultHomeLauncher) BackAction.FOCUS_PRIMARY_TV else BackAction.ALLOW_EXIT
    }
}

object BootHomePolicy {
    const val ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED"
    const val ACTION_LOCKED_BOOT_COMPLETED = "android.intent.action.LOCKED_BOOT_COMPLETED"
    const val ACTION_QUICKBOOT_POWERON = "android.intent.action.QUICKBOOT_POWERON"
    const val ACTION_HTC_QUICKBOOT_POWERON = "com.htc.intent.action.QUICKBOOT_POWERON"
    const val ACTION_MY_PACKAGE_REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"

    val SUPPORTED_ACTIONS: Set<String> = setOf(
        ACTION_BOOT_COMPLETED,
        ACTION_LOCKED_BOOT_COMPLETED,
        ACTION_QUICKBOOT_POWERON,
        ACTION_HTC_QUICKBOOT_POWERON,
        ACTION_MY_PACKAGE_REPLACED
    )

    /**
     * Decide se o BootHomeReceiver deve trazer NewLauncherActivity para a tela inicial.
     * - Abre automaticamente no boot quando for HOME padrão OU quando o aparelho já estiver ativado (`isEnrolled`),
     *   garantindo sobreposição automática mesmo se o cliente leigo ainda não marcou "Sempre" no seletor do Android.
     * IMPORTANTE: abrir o launcher no boot NUNCA ativa VPN (sempre conexão direta!).
     */
    fun shouldLaunchHomeOnBoot(
        action: String?,
        isDefaultHomeLauncher: Boolean,
        isEnrolled: Boolean = false
    ): Boolean {
        if (!isDefaultHomeLauncher && !isEnrolled) return false
        return !action.isNullOrBlank() && SUPPORTED_ACTIONS.contains(action)
    }
}

/**
 * Política pura de entrada automática no aplicativo principal de TV ("Ligar e Assistir").
 * Garante ZERO loop infinito quando o usuário aperta Voltar ou Home saindo do app de TV.
 */
object AutoOpenTvPolicy {
    const val DEFAULT_ENABLED: Boolean = true
    const val DEFAULT_DELAY_SEC: Int = 3
    const val MIN_DELAY_SEC: Int = 0
    const val MAX_DELAY_SEC: Int = 10

    fun clampDelaySec(rawDelaySec: Int): Int = rawDelaySec.coerceIn(MIN_DELAY_SEC, MAX_DELAY_SEC)

    fun formatCountdownBanner(secondsRemaining: Int): String {
        val sec = secondsRemaining.coerceAtLeast(1)
        return "Abrindo sua TV em ${sec}s... (aperte Voltar ou Menu para ficar)"
    }

    fun shouldStartAutoOpenCountdown(
        isEnrolled: Boolean,
        isLocked: Boolean,
        autoOpenEnabled: Boolean,
        primaryTvPackageInstalled: Boolean,
        alreadyAutoOpenedInSession: Boolean,
        userReturnedFromTvApp: Boolean,
        hasOpenDialog: Boolean
    ): Boolean {
        return isEnrolled &&
            !isLocked &&
            autoOpenEnabled &&
            primaryTvPackageInstalled &&
            !alreadyAutoOpenedInSession &&
            !userReturnedFromTvApp &&
            !hasOpenDialog
    }
}

enum class VpnConsentDecision {
    OPEN_CONSENT_DIALOG,
    DEFER_UNTIL_VISIBLE,
    SKIP_AUTO_REPROMPT
}

/**
 * Política pura anti-loop de consentimento VPN [P0-2] e proteção Android 5.x / Fire OS 5 [P0-7]:
 * - NUNCA reabre o diálogo de consentimento automaticamente a partir de `snapshotFlow`
 *   (evita loop infinito quando o usuário cancela ou em firmwares com stub `vpndialogs` quebrado).
 * - Solicita consentimento apenas por ação explícita do botão Modo Turbo ou comando remoto
 *   quando a Activity está visível; em background, adia para `pendingRemoteVpnConsentPkg`.
 * - Restringe per-app WireGuard VPN (`libwg-go.so`) à API 23+ (Android 6.0+ / Fire OS 6+).
 */
object VpnConsentUiPolicy {
    const val MIN_PER_APP_VPN_API_LEVEL: Int = 23

    fun decideOnSnapshotUpdate(
        @Suppress("UNUSED_PARAMETER") state: com.newlauncher.smartvpn.model.SmartConnectionState,
        @Suppress("UNUSED_PARAMETER") isActivityVisible: Boolean
    ): VpnConsentDecision = VpnConsentDecision.SKIP_AUTO_REPROMPT

    fun decideOnRemoteEnableConsentRequired(
        isActivityVisible: Boolean,
        isFinishingOrDestroyed: Boolean = false
    ): VpnConsentDecision {
        return if (isActivityVisible && !isFinishingOrDestroyed) {
            VpnConsentDecision.OPEN_CONSENT_DIALOG
        } else {
            VpnConsentDecision.DEFER_UNTIL_VISIBLE
        }
    }

    fun isPerAppVpnSupportedOnApi(apiLevel: Int): Boolean = apiLevel >= MIN_PER_APP_VPN_API_LEVEL
}

/**
 * Deduplicação inteligente de textos entre Hero Esquerdo e Card Lateral Direito (v4.3.0),
 * garantindo que título, subtítulo e rodapé nunca repitam as mesmas frases ou contatos.
 */
object LauncherCopyDeduplicator {
    const val ACTION_HERO_SUBTITLE = "Canais ao vivo, filmes e séries · Aperte OK para assistir"
    const val SIDE_FOOTER_SCAN_QR = "Aponte a câmera do celular"
    const val SIDE_FOOTER_NEXT_SLIDE = "OK para próximo aviso"

    private fun normalize(text: String?): String {
        return text.orEmpty()
            .trim()
            .lowercase(Locale("pt", "BR"))
            .replace(Regex("\\s+"), " ")
    }

    private fun digitsOrEmpty(text: String?): String {
        return text.orEmpty().filter { it.isDigit() }
    }

    fun resolveHeroTitle(
        bannerTitle: String,
        displayBrand: String,
        primaryTvAppName: String,
        currentSlideTitle: String,
        showHeroText: Boolean = true
    ): Pair<String, Boolean> {
        if (!showHeroText) return "" to false
        val rawBanner = bannerTitle.trim()
        val normBanner = normalize(rawBanner)
        val normSlide = normalize(currentSlideTitle)
        val brand = displayBrand.trim()
        val tvName = primaryTvAppName.trim()

        val duplicatedWithSlide = normBanner.isNotEmpty() && normSlide.isNotEmpty() && normBanner == normSlide
        if (duplicatedWithSlide) {
            val replacement = when {
                brand.isNotEmpty() && normalize(brand) != normSlide -> brand
                tvName.isNotEmpty() && normalize(tvName) != normSlide -> tvName
                else -> WhiteLabelProfile.DEFAULT_BANNER_TITLE
            }
            return replacement to true
        }
        val finalTitle = rawBanner.ifEmpty { brand.ifEmpty { WhiteLabelProfile.DEFAULT_BANNER_TITLE } }
        return finalTitle to false
    }

    fun resolveHeroSubtitle(
        bannerSubtitle: String,
        currentSlideTitle: String,
        currentSlideSubtitle: String,
        heroTitleWasDeduplicated: Boolean
    ): String {
        val rawSub = bannerSubtitle.trim()
        val normSub = normalize(rawSub)
        val normSlideTitle = normalize(currentSlideTitle)
        val normSlideSub = normalize(currentSlideSubtitle)
        val normDefaultSub = normalize(WhiteLabelProfile.DEFAULT_BANNER_SUBTITLE)

        val isDuplicated = normSub.isEmpty() ||
            (normSlideTitle.isNotEmpty() && normSub == normSlideTitle) ||
            (normSlideSub.isNotEmpty() && (normSub == normSlideSub || normSlideSub.contains(normSub))) ||
            (heroTitleWasDeduplicated && (normSub == normDefaultSub || normSub.startsWith("bem-vindo")))

        return if (isDuplicated) ACTION_HERO_SUBTITLE else rawSub
    }

    fun resolveSideFooterText(
        slideSubtitle: String,
        rawFooter: String,
        hasQr: Boolean,
        hasMultipleSlides: Boolean
    ): String {
        val footer = rawFooter.trim()
        val normSub = normalize(slideSubtitle)
        val normFooter = normalize(footer)

        val sameDigits = digitsOrEmpty(footer).let { d ->
            d.length >= 8 && digitsOrEmpty(slideSubtitle).contains(d)
        }
        val duplicated = normFooter.isEmpty() ||
            (normSub.isNotEmpty() && (normSub == normFooter || normSub.contains(normFooter) || normFooter.contains(normSub))) ||
            sameDigits

        if (!duplicated) return footer
        return when {
            hasQr -> SIDE_FOOTER_SCAN_QR
            hasMultipleSlides -> SIDE_FOOTER_NEXT_SLIDE
            else -> ""
        }
    }
}

data class HeroBannerPresentation(
    val showLiveBadge: Boolean,
    val title: String,
    val showTitle: Boolean,
    val message: String,
    val showMessage: Boolean,
    val scrimAlpha: Float
)

data class SideBannerPresentation(
    val shouldShowText: Boolean,
    val showTag: Boolean,
    val tagText: String,
    val showTitle: Boolean,
    val titleText: String,
    val showSubtitle: Boolean,
    val subtitleText: String,
    val showQr: Boolean,
    val showFooter: Boolean,
    val footerText: String,
    val scrimAlpha: Float,
    val showScrim: Boolean
)

/**
 * Política pura de apresentação visual dos banners (Hero Esquerdo e Carrossel Direito 1..6),
 * garantindo liberdade total de textos vazios e Modo Somente Imagem sem scrim opaco sobre a arte.
 */
object BannerPresentationPolicy {

    const val HERO_IMAGE_ONLY_SCRIM_ALPHA: Float = 0.22f
    const val NORMAL_SCRIM_ALPHA: Float = 1.0f
    const val CLEAN_IMAGE_ONLY_SCRIM_ALPHA: Float = 0.0f

    fun resolveHero(
        profile: WhiteLabelProfile,
        primaryTvAppName: String,
        currentSlideTitle: String,
        currentSlideSubtitle: String,
        hasCustomHeroImage: Boolean,
        connectionState: com.newlauncher.smartvpn.model.SmartConnectionState? = null
    ): HeroBannerPresentation {
        if (!profile.showHeroText) {
            return HeroBannerPresentation(
                showLiveBadge = false,
                title = "",
                showTitle = false,
                message = "",
                showMessage = false,
                scrimAlpha = if (hasCustomHeroImage) HERO_IMAGE_ONLY_SCRIM_ALPHA else NORMAL_SCRIM_ALPHA
            )
        }

        val (resolvedTitle, titleWasDeduplicated) = if (profile.bannerTitle.isBlank()) {
            "" to false
        } else {
            LauncherCopyDeduplicator.resolveHeroTitle(
                bannerTitle = profile.bannerTitle,
                displayBrand = profile.displayBrand,
                primaryTvAppName = primaryTvAppName,
                currentSlideTitle = currentSlideTitle,
                showHeroText = true
            )
        }

        val resolvedMessage = if (profile.bannerSubtitle.isBlank()) {
            if (connectionState != null) {
                val mapped = ClientStatusMapper.map(connectionState, "")
                if (mapped.tone == ClientStatusTone.OK) "" else mapped.heroMessage
            } else {
                ""
            }
        } else {
            val deduplicatedReadySubtitle = LauncherCopyDeduplicator.resolveHeroSubtitle(
                bannerSubtitle = profile.bannerSubtitle,
                currentSlideTitle = currentSlideTitle,
                currentSlideSubtitle = currentSlideSubtitle,
                heroTitleWasDeduplicated = titleWasDeduplicated
            )
            if (connectionState != null) {
                ClientStatusMapper.map(connectionState, deduplicatedReadySubtitle).heroMessage
            } else {
                deduplicatedReadySubtitle
            }
        }

        return HeroBannerPresentation(
            showLiveBadge = true,
            title = resolvedTitle,
            showTitle = resolvedTitle.isNotBlank(),
            message = resolvedMessage,
            showMessage = resolvedMessage.isNotBlank(),
            scrimAlpha = NORMAL_SCRIM_ALPHA
        )
    }

    fun resolveSideSlide(
        slide: CarouselSlide,
        hasCustomBg: Boolean,
        qrPayload: String,
        rawFooterText: String,
        hasMultipleSlides: Boolean
    ): SideBannerPresentation {
        val hasQr = qrPayload.isNotBlank()
        val tagText = if (slide.showText) slide.badge.trim() else ""
        val titleText = if (slide.showText) slide.title.trim() else ""
        val subtitleText = if (slide.showText) slide.subtitle.trim() else ""
        val shouldShowText = slide.showText && (tagText.isNotBlank() || titleText.isNotBlank() || subtitleText.isNotBlank())

        val hideFooterForImageOnly = !hasQr && (!slide.showText || (!shouldShowText && hasCustomBg))
        val footerText = if (hideFooterForImageOnly) {
            ""
        } else {
            LauncherCopyDeduplicator.resolveSideFooterText(
                slideSubtitle = subtitleText,
                rawFooter = rawFooterText,
                hasQr = hasQr,
                hasMultipleSlides = hasMultipleSlides
            )
        }

        val isCleanImageOnly = hasCustomBg && !shouldShowText && !hasQr
        return SideBannerPresentation(
            shouldShowText = shouldShowText,
            showTag = tagText.isNotBlank(),
            tagText = tagText,
            showTitle = titleText.isNotBlank(),
            titleText = titleText,
            showSubtitle = subtitleText.isNotBlank(),
            subtitleText = subtitleText,
            showQr = hasQr,
            showFooter = footerText.isNotBlank(),
            footerText = footerText,
            scrimAlpha = if (isCleanImageOnly) CLEAN_IMAGE_ONLY_SCRIM_ALPHA else NORMAL_SCRIM_ALPHA,
            showScrim = !isCleanImageOnly
        )
    }
}

data class LaunchableApp(
    val packageName: String,
    val label: String,
    val isLeanback: Boolean = false
)

sealed class FrontRowTile {
    data class LicensedExtraTile(val app: LaunchableApp, val displayName: String) : FrontRowTile()
    data class YouTubeTile(val resolvedPackage: String?) : FrontRowTile()
    data class CommonAppTile(val app: LaunchableApp) : FrontRowTile()
    data class CustomShortcutTile(
        val shortcut: FrontShortcutItem,
        val resolvedPackage: String?,
        val installedApp: LaunchableApp?
    ) : FrontRowTile()
    object CleanerTile : FrontRowTile()
    object MoreAppsTile : FrontRowTile()
}

object CommonAppsResolver {

    val YOUTUBE_CANDIDATES = listOf(
        "com.google.android.youtube.tv",
        "com.amazon.firetv.youtube",
        "org.smarttube.stable",
        "org.smarttube.beta",
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "com.teamsmart.videomanager.tv",
        "com.google.android.youtube"
    )

    private val STREAMING_FALLBACKS: Map<String, List<String>> = mapOf(
        "NETFLIX" to listOf("com.netflix.ninja", "com.netflix.mediaclient"),
        "PRIME" to listOf("com.amazon.amazonvideo.livingroom", "com.amazon.avod", "com.amazon.avod.thirdpartyclient"),
        "PRIME_VIDEO" to listOf("com.amazon.amazonvideo.livingroom", "com.amazon.avod", "com.amazon.avod.thirdpartyclient"),
        "GLOBOPLAY" to listOf("com.globo.globotv"),
        "DISNEY" to listOf("com.disney.disneyplus"),
        "DISNEY_PLUS" to listOf("com.disney.disneyplus"),
        "SPOTIFY" to listOf("com.spotify.tv.android", "com.spotify.music"),
        "MAX" to listOf("com.wbd.stream", "com.hbo.hbonow")
    )

    fun resolveYoutubePackage(installedPackages: Set<String>): String? {
        return YOUTUBE_CANDIDATES.firstOrNull { installedPackages.contains(it) }
    }

    fun resolveShortcutPackage(shortcut: FrontShortcutItem, installedPackages: Set<String>): String? {
        val explicit = shortcut.packageName.trim()
        if (explicit.isNotEmpty() && installedPackages.contains(explicit)) return explicit
        val key = shortcut.iconType.trim().uppercase()
        if (key == "YOUTUBE") return resolveYoutubePackage(installedPackages) ?: explicit.ifEmpty { null }
        val candidates = STREAMING_FALLBACKS[key]
        if (candidates != null) {
            return candidates.firstOrNull { installedPackages.contains(it) } ?: explicit.ifEmpty { candidates.first() }
        }
        return explicit.ifEmpty { null }
    }

    fun buildFrontRow(
        profile: WhiteLabelProfile,
        installedApps: List<LaunchableApp>,
        frontShortcuts: List<FrontShortcutItem> = emptyList()
    ): List<FrontRowTile> {
        val byPkg = installedApps.associateBy { it.packageName }

        // Modo v3.0: atalhos dinâmicos configurados pelo revendedor no painel (até 4 cartões proporcionais)
        val activeShortcuts = frontShortcuts.filter { it.enabled }
        if (activeShortcuts.isNotEmpty()) {
            val dynamicTiles = mutableListOf<FrontRowTile>()
            for (sc in activeShortcuts) {
                if (dynamicTiles.size >= 4) break
                val iconKey = sc.iconType.trim().uppercase()
                val idKey = sc.id.trim().lowercase()
                when {
                    iconKey == "CLEANER" || idKey == "cleaner" || idKey == "limpar_tv" -> {
                        if (dynamicTiles.none { it is FrontRowTile.CleanerTile }) {
                            dynamicTiles.add(FrontRowTile.CleanerTile)
                        }
                    }
                    iconKey == "MORE_APPS" || idKey == "more_apps" || idKey == "mais_apps" -> {
                        if (dynamicTiles.none { it is FrontRowTile.MoreAppsTile }) {
                            dynamicTiles.add(FrontRowTile.MoreAppsTile)
                        }
                    }
                    iconKey == "YOUTUBE" || sc.packageName in YOUTUBE_CANDIDATES -> {
                        val ytPkg = resolveYoutubePackage(byPkg.keys)
                        dynamicTiles.add(FrontRowTile.YouTubeTile(ytPkg))
                    }
                    else -> {
                        val resolved = resolveShortcutPackage(sc, byPkg.keys)
                        dynamicTiles.add(
                            FrontRowTile.CustomShortcutTile(
                                shortcut = sc,
                                resolvedPackage = resolved,
                                installedApp = resolved?.let { byPkg[it] }
                            )
                        )
                    }
                }
            }
            if (dynamicTiles.isNotEmpty()) return dynamicTiles
        }

        val used = mutableSetOf<String>()
        val tiles = mutableListOf<FrontRowTile>()

        // 1. Aplicativos adicionais licenciados (se instalados)
        for (extra in profile.licensedExtraApps) {
            if (extra.packageName == profile.tvAppPackage || extra.packageName in used) continue
            val installed = byPkg[extra.packageName] ?: continue
            tiles.add(FrontRowTile.LicensedExtraTile(installed, extra.displayName))
            used.add(extra.packageName)
            if (tiles.size >= 2) break
        }

        // 2. Área secundária de apps comuns preservados (YouTube + apps comuns + Limpar TV + Mais Apps, nunca na VPN!)
        if (profile.showCommonAppsSection) {
            val ytPkg = resolveYoutubePackage(byPkg.keys)
            tiles.add(FrontRowTile.YouTubeTile(ytPkg))
            if (ytPkg != null) used.add(ytPkg)

            for (commonPkg in profile.commonApps) {
                if (commonPkg in used || commonPkg == profile.tvAppPackage) continue
                val app = byPkg[commonPkg] ?: continue
                tiles.add(FrontRowTile.CommonAppTile(app))
                used.add(commonPkg)
                if (tiles.size >= 3) break
            }
        }

        // 3. Limpar TV sempre presente na faixa principal (entre YouTube e Mais Apps)
        tiles.add(FrontRowTile.CleanerTile)
        tiles.add(FrontRowTile.MoreAppsTile)
        return tiles
    }

    fun filterMoreApps(allApps: List<LaunchableApp>, selfPackage: String): List<LaunchableApp> {
        val localePtBr = Locale("pt", "BR")
        return allApps
            .filter { it.packageName != selfPackage }
            .distinctBy { it.packageName }
            .sortedWith(
                compareByDescending<LaunchableApp> { it.isLeanback }
                    .thenBy { it.label.lowercase(localePtBr) }
            )
    }
}

object DateFormatterPtBr {
    private val DAYS = arrayOf("Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado")
    private val MONTHS = arrayOf("Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez")

    fun formatHeaderDate(epochMs: Long, timeZone: TimeZone = TimeZone.getDefault()): String {
        val cal = Calendar.getInstance(timeZone).apply { timeInMillis = epochMs }
        val dow = (cal.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY).coerceIn(0, 6)
        val day = cal.get(Calendar.DAY_OF_MONTH)
        val month = cal.get(Calendar.MONTH).coerceIn(0, 11)
        return "${DAYS[dow]}, $day ${MONTHS[month]}"
    }
}

data class SupportDisplayState(
    val hasRealWhatsapp: Boolean,
    val headlineContact: String,
    val qrPayload: String,
    val extraGuidance: String
)

object SupportContactResolver {
    const val NOT_CONFIGURED_TITLE = "WhatsApp ainda não cadastrado"
    const val NOT_CONFIGURED_BODY =
        "Seu revendedor ainda não cadastrou um número de WhatsApp neste aparelho."

    fun resolve(supportContact: String?): SupportDisplayState {
        val qrUrl = PhoneAndQrHelper.resolveWhatsappQrUrl(supportContact)
        val formatted = PhoneAndQrHelper.formatBrazilianPhone(supportContact)
        if (qrUrl.isNotBlank()) {
            return SupportDisplayState(
                hasRealWhatsapp = true,
                headlineContact = formatted.ifBlank { "Atendimento pelo WhatsApp" },
                qrPayload = qrUrl,
                extraGuidance = "Aponte a câmera do celular para falar no WhatsApp."
            )
        }
        if (formatted.isNotBlank()) {
            return SupportDisplayState(
                hasRealWhatsapp = false,
                headlineContact = formatted,
                qrPayload = "",
                extraGuidance = ""
            )
        }
        return SupportDisplayState(
            hasRealWhatsapp = false,
            headlineContact = NOT_CONFIGURED_TITLE,
            qrPayload = "",
            extraGuidance = NOT_CONFIGURED_BODY
        )
    }
}

object PhoneAndQrHelper {
    private val PLACEHOLDER_LOCAL_PHONES = setOf(
        "11999990000",
        "11900000000",
        "11000000000",
        "0000000000",
        "00000000000",
        "11999999999",
        "99999999999",
        "1234567890",
        "12345678901"
    )

    private val PLACEHOLDER_TEXT_TOKENS = listOf(
        "5511999990000",
        "11999990000",
        "99999-0000",
        "999990000",
        "00000-0000",
        "placeholder",
        "seu-numero",
        "seunumero",
        "seu_numero",
        "example.com",
        "exemplo.com",
        "newlauncher.local"
    )

    fun extractDigits(raw: String?): String = raw.orEmpty().filter { it.isDigit() }

    fun isPlaceholderWhatsapp(raw: String?): Boolean {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        val lower = trimmed.lowercase(Locale.US)
        if (PLACEHOLDER_TEXT_TOKENS.any { lower.contains(it) }) return true

        val digits = extractDigits(trimmed)
        if (digits.isNotEmpty()) {
            val local = if (digits.startsWith("55") && digits.length in 12..13) digits.substring(2) else digits
            if (local in PLACEHOLDER_LOCAL_PHONES) return true
            if (local.length in 10..11) {
                val ddd = local.substring(0, 2)
                val subscriber = local.substring(2)
                if (ddd == "00") return true
                if (subscriber.isNotEmpty() && subscriber.all { it == subscriber[0] }) return true
                if (subscriber == "999990000" || subscriber == "99990000") return true
            }
        }
        return false
    }

    fun containsPlaceholderPhoneOrKey(raw: String?): Boolean {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        val lower = trimmed.lowercase(Locale.US)
        if (PLACEHOLDER_TEXT_TOKENS.any { lower.contains(it) }) return true
        val digits = extractDigits(trimmed)
        if (digits.contains("5511999990000") || digits.contains("11999990000")) return true
        return false
    }

    fun formatBrazilianPhone(raw: String?): String {
        val t = raw?.trim().orEmpty()
        if (t.isEmpty() || t.equals("null", ignoreCase = true) || t == "-" || t.equals("n/a", ignoreCase = true)) {
            return ""
        }
        if (isPlaceholderWhatsapp(t)) return ""
        val digits = extractDigits(t)
        val local = if (digits.startsWith("55") && digits.length in 12..13) digits.substring(2) else digits
        return when {
            local.length == 11 -> "(${local.substring(0, 2)}) ${local.substring(2, 7)}-${local.substring(7)}"
            local.length == 10 -> "(${local.substring(0, 2)}) ${local.substring(2, 6)}-${local.substring(6)}"
            t.startsWith("https://", ignoreCase = true) || t.startsWith("http://", ignoreCase = true) -> ""
            else -> t
        }
    }

    fun resolveWhatsappQrUrl(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.equals("null", ignoreCase = true)) return ""
        if (isPlaceholderWhatsapp(trimmed)) return ""
        if (trimmed.contains("@")) return ""
        if (trimmed.startsWith("https://wa.me/", ignoreCase = true) ||
            trimmed.startsWith("https://api.whatsapp.com/", ignoreCase = true)
        ) {
            val digits = extractDigits(trimmed)
            return if (digits.length >= 10 && !isPlaceholderWhatsapp(digits)) trimmed else ""
        }
        if (trimmed.startsWith("https://", ignoreCase = true)) {
            return if (trimmed.length > 12) trimmed else ""
        }
        val digits = extractDigits(trimmed)
        return when {
            digits.length in 10..11 -> "https://wa.me/55$digits"
            digits.startsWith("55") && digits.length in 12..13 -> "https://wa.me/$digits"
            else -> ""
        }
    }

    fun hasRealWhatsapp(raw: String?): Boolean = resolveWhatsappQrUrl(raw).isNotBlank()

    /**
     * Resolve payload de QR Code de atendimento SEM jamais inventar QR falso com texto genérico
     * ou telefone placeholder (`+5511999990000`).
     */
    @Suppress("UNUSED_PARAMETER")
    fun resolveQrPayload(supportContact: String?, fallback: String = ""): String {
        return resolveWhatsappQrUrl(supportContact)
    }

    fun isPlaceholderPixKey(rawKey: String?): Boolean {
        val k = rawKey?.trim().orEmpty()
        if (k.isEmpty() || k.equals("null", ignoreCase = true)) return true
        if (isPlaceholderWhatsapp(k)) return true
        val lower = k.lowercase(Locale.US)
        if (lower.contains("newlauncher") ||
            lower.contains("placeholder") ||
            lower.contains("exemplo") ||
            lower.contains("example.com") ||
            lower.contains("sua-chave") ||
            lower.contains("suachave") ||
            lower.contains("chave-pix") ||
            lower.contains("chave_pix")
        ) {
            return true
        }
        val stripped = k.replace(Regex("[.\\-/+()\\s]"), "")
        val digits = extractDigits(k)
        if (stripped.isNotEmpty() && digits.length == stripped.length) {
            if (digits.length < 10) return true
            if (digits.all { it == digits[0] }) return true
            if (digits == "12345678900" || digits == "12345678909" || digits == "12345678901") return true
        }
        return false
    }

    fun sanitizePixKey(rawKey: String?): String {
        return if (isPlaceholderPixKey(rawKey)) "" else rawKey!!.trim()
    }

    private fun parseEmvTlv(payload: String): Map<String, String> {
        val result = LinkedHashMap<String, String>()
        var idx = 0
        while (idx + 4 <= payload.length) {
            val tag = payload.substring(idx, idx + 2)
            val len = payload.substring(idx + 2, idx + 4).toIntOrNull() ?: break
            val valueStart = idx + 4
            val valueEnd = valueStart + len
            if (len < 0 || valueEnd > payload.length) break
            result[tag] = payload.substring(valueStart, valueEnd)
            idx = valueEnd
        }
        return result
    }

    /**
     * Valida se o código PIX (EMVCo) é real e possui chave PIX real (nunca placeholder `+5511999990000`
     * nem `NEWLAUNCHER` como placeholder sem chave real).
     */
    fun isValidRealPixBrcode(brcode: String?, declaredPixKey: String = ""): Boolean {
        val raw = brcode?.trim().orEmpty()
        if (raw.length < 40 || !raw.startsWith("000201")) return false
        if (!raw.contains("BR.GOV.BCB.PIX", ignoreCase = true)) return false
        if (!raw.contains("6304")) return false
        if (containsPlaceholderPhoneOrKey(raw)) return false
        if (declaredPixKey.isNotBlank() && isPlaceholderPixKey(declaredPixKey)) return false

        val fields = parseEmvTlv(raw)
        val mai = fields["26"].orEmpty()
        if (mai.isEmpty()) return false
        val maiFields = parseEmvTlv(mai)
        val gui = maiFields["00"].orEmpty()
        if (!gui.equals("BR.GOV.BCB.PIX", ignoreCase = true)) return false

        val embeddedKey = maiFields["01"].orEmpty().trim()
        if (embeddedKey.isEmpty() || isPlaceholderPixKey(embeddedKey)) return false

        if (raw.contains("NEWLAUNCHER", ignoreCase = true)) {
            // Rejeita BRCode contendo NEWLAUNCHER como placeholder sem chave real declarada
            if (declaredPixKey.isBlank() || isPlaceholderPixKey(declaredPixKey)) return false
        }
        return true
    }

    fun sanitizePixBrcode(
        primaryBrcode: String?,
        fallbackBrcode: String = "",
        declaredPixKey: String = ""
    ): String {
        if (isValidRealPixBrcode(primaryBrcode, declaredPixKey)) return primaryBrcode!!.trim()
        if (isValidRealPixBrcode(fallbackBrcode, declaredPixKey)) return fallbackBrcode.trim()
        return ""
    }
}

/**
 * Codificador QR Code compacto offline (ISO/IEC 18004, modo Byte, ECC L, versões 1..10 — até 271 bytes).
 * Suporta perfeitamente QR Codes de WhatsApp (`https://wa.me/...`) e **PIX EMV BR Code reais** (~130–220 bytes)
 * sem truncar o CRC16!
 */
object MiniQrEncoder {
    private data class VersionSpec(
        val version: Int,
        val size: Int,
        val totalCodewords: Int,
        val blocksG1: Int,
        val dataG1: Int,
        val blocksG2: Int,
        val dataG2: Int,
        val eccPerBlock: Int,
        val alignmentCenters: IntArray,
        val versionInfoBits: Int = 0
    ) {
        val totalDataCodewords: Int get() = blocksG1 * dataG1 + blocksG2 * dataG2
        val charCountBits: Int get() = if (version >= 10) 16 else 8
        val headerOverheadBytes: Int get() = if (version >= 10) 3 else 2
        val maxPayloadBytes: Int get() = totalDataCodewords - headerOverheadBytes
    }

    private val SPECS = arrayOf(
        VersionSpec(1, 21, 26, 1, 19, 0, 0, 7, intArrayOf()),
        VersionSpec(2, 25, 44, 1, 34, 0, 0, 10, intArrayOf(6, 18)),
        VersionSpec(3, 29, 70, 1, 55, 0, 0, 15, intArrayOf(6, 22)),
        VersionSpec(4, 33, 100, 1, 80, 0, 0, 20, intArrayOf(6, 26)),
        VersionSpec(5, 37, 134, 1, 108, 0, 0, 26, intArrayOf(6, 30)),
        VersionSpec(6, 41, 172, 2, 68, 0, 0, 18, intArrayOf(6, 34)),
        VersionSpec(7, 45, 196, 2, 78, 0, 0, 20, intArrayOf(6, 22, 38), versionInfoBits = 0x07C94),
        VersionSpec(8, 49, 242, 2, 97, 0, 0, 24, intArrayOf(6, 24, 42), versionInfoBits = 0x085BC),
        VersionSpec(9, 53, 292, 2, 116, 0, 0, 30, intArrayOf(6, 26, 46), versionInfoBits = 0x09A99),
        VersionSpec(10, 57, 346, 2, 68, 2, 69, 18, intArrayOf(6, 28, 50), versionInfoBits = 0x0A4D3)
    )

    private val FORMAT_INFO_L = intArrayOf(0x77C4, 0x72F3, 0x7DAA, 0x789D, 0x662F, 0x6318, 0x6C41, 0x6976)
    private val GF_EXP = IntArray(512)
    private val GF_LOG = IntArray(256)

    init {
        var x = 1
        for (i in 0 until 255) {
            GF_EXP[i] = x
            GF_LOG[x] = i
            x = x shl 1
            if (x and 0x100 != 0) x = x xor 0x11D
        }
        for (i in 255 until 512) GF_EXP[i] = GF_EXP[i - 255]
    }

    fun encode(text: String): Array<BooleanArray> {
        val bytes = text.toByteArray(Charsets.UTF_8)
        val spec = SPECS.firstOrNull { bytes.size <= it.maxPayloadBytes } ?: SPECS.last()
        val payload = if (bytes.size > spec.maxPayloadBytes) bytes.copyOf(spec.maxPayloadBytes) else bytes

        val dataCodewords = buildDataCodewords(payload, spec)
        val finalCodewords = interleaveWithEcc(dataCodewords, spec)

        val size = spec.size
        val modules = Array(size) { BooleanArray(size) }
        val isFunction = Array(size) { BooleanArray(size) }
        drawFunctionPatterns(spec, modules, isFunction)
        placeCodewords(finalCodewords, modules, isFunction)

        var bestMask = 0
        var bestPenalty = Int.MAX_VALUE
        var bestMatrix = modules
        for (mask in 0..7) {
            val candidate = Array(size) { r -> modules[r].clone() }
            applyMask(candidate, isFunction, mask)
            drawFormatBits(candidate, FORMAT_INFO_L[mask])
            val penalty = computePenalty(candidate)
            if (penalty < bestPenalty) {
                bestPenalty = penalty
                bestMask = mask
                bestMatrix = candidate
            }
        }
        drawFormatBits(bestMatrix, FORMAT_INFO_L[bestMask])
        return bestMatrix
    }

    private fun buildDataCodewords(payload: ByteArray, spec: VersionSpec): IntArray {
        val totalDataBytes = spec.totalDataCodewords
        val bits = ArrayList<Int>(totalDataBytes * 8)
        fun appendBits(value: Int, count: Int) {
            for (i in count - 1 downTo 0) bits.add((value ushr i) and 1)
        }
        appendBits(0b0100, 4)
        appendBits(payload.size, spec.charCountBits)
        for (b in payload) appendBits(b.toInt() and 0xFF, 8)
        repeat(minOf(4, totalDataBytes * 8 - bits.size)) { bits.add(0) }
        while (bits.size % 8 != 0) bits.add(0)

        val out = IntArray(totalDataBytes)
        var byteIdx = 0
        var bitIdx = 0
        while (bitIdx < bits.size && byteIdx < totalDataBytes) {
            var v = 0
            for (k in 0 until 8) v = (v shl 1) or bits[bitIdx++]
            out[byteIdx++] = v
        }
        var toggle = true
        while (byteIdx < totalDataBytes) {
            out[byteIdx++] = if (toggle) 0xEC else 0x11
            toggle = !toggle
        }
        return out
    }

    private fun interleaveWithEcc(data: IntArray, spec: VersionSpec): IntArray {
        val dataBlocks = ArrayList<IntArray>(spec.blocksG1 + spec.blocksG2)
        var offset = 0
        repeat(spec.blocksG1) {
            dataBlocks.add(IntArray(spec.dataG1) { i -> data[offset + i] })
            offset += spec.dataG1
        }
        repeat(spec.blocksG2) {
            dataBlocks.add(IntArray(spec.dataG2) { i -> data[offset + i] })
            offset += spec.dataG2
        }

        val gen = rsGeneratorPoly(spec.eccPerBlock)
        val eccBlocks = dataBlocks.map { block -> rsComputeRemainder(block, gen) }
        val maxDataLen = maxOf(spec.dataG1, spec.dataG2)

        val out = IntArray(spec.totalCodewords)
        var idx = 0
        for (i in 0 until maxDataLen) {
            for (block in dataBlocks) {
                if (i < block.size) out[idx++] = block[i]
            }
        }
        for (i in 0 until spec.eccPerBlock) {
            for (ecc in eccBlocks) out[idx++] = ecc[i]
        }
        return out
    }

    private fun gfMul(a: Int, b: Int): Int = if (a == 0 || b == 0) 0 else GF_EXP[GF_LOG[a] + GF_LOG[b]]

    private fun rsGeneratorPoly(degree: Int): IntArray {
        var poly = intArrayOf(1)
        for (i in 0 until degree) {
            val next = IntArray(poly.size + 1)
            val root = GF_EXP[i]
            for (j in poly.indices) {
                next[j] = next[j] xor poly[j]
                next[j + 1] = next[j + 1] xor gfMul(poly[j], root)
            }
            poly = next
        }
        return poly
    }

    private fun rsComputeRemainder(data: IntArray, gen: IntArray): IntArray {
        val degree = gen.size - 1
        val rem = IntArray(degree)
        for (b in data) {
            val factor = b xor rem[0]
            System.arraycopy(rem, 1, rem, 0, degree - 1)
            rem[degree - 1] = 0
            if (factor != 0) for (i in 0 until degree) rem[i] = rem[i] xor gfMul(gen[i + 1], factor)
        }
        return rem
    }

    private fun drawFunctionPatterns(spec: VersionSpec, modules: Array<BooleanArray>, isFunction: Array<BooleanArray>) {
        val size = spec.size
        fun setFunc(r: Int, c: Int, dark: Boolean) {
            if (r in 0 until size && c in 0 until size) {
                modules[r][c] = dark
                isFunction[r][c] = true
            }
        }
        fun drawFinder(top: Int, left: Int) {
            for (dr in -1..7) for (dc in -1..7) {
                val r = top + dr; val c = left + dc
                if (r !in 0 until size || c !in 0 until size) continue
                val inBox = dr in 0..6 && dc in 0..6
                setFunc(r, c, inBox && (dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr in 2..4 && dc in 2..4)))
            }
        }
        drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0)
        for (i in 8 until size - 8) { setFunc(6, i, i % 2 == 0); setFunc(i, 6, i % 2 == 0) }
        for (cy in spec.alignmentCenters) for (cx in spec.alignmentCenters) {
            if ((cy == 6 && cx == 6) || (cy == 6 && cx == size - 7) || (cy == size - 7 && cx == 6)) continue
            for (dr in -2..2) for (dc in -2..2) setFunc(cy + dr, cx + dc, maxOf(kotlin.math.abs(dr), kotlin.math.abs(dc)) != 1)
        }
        for (i in 0..8) if (i != 6) { setFunc(8, i, false); setFunc(i, 8, false) }
        for (i in 0..7) { setFunc(8, size - 1 - i, false); setFunc(size - 1 - i, 8, false) }
        setFunc(4 * spec.version + 9, 8, true)

        // Version Information (18 bits BCH) obrigatório para versões >= 7 (ISO/IEC 18004)
        if (spec.version >= 7 && spec.versionInfoBits != 0) {
            for (i in 0 until 18) {
                val bit = ((spec.versionInfoBits ushr i) and 1) != 0
                val a = size - 11 + (i % 3)
                val b = i / 3
                setFunc(a, b, bit) // Bloco inferior-esquerdo
                setFunc(b, a, bit) // Bloco superior-direito
            }
        }
    }

    private fun placeCodewords(codewords: IntArray, modules: Array<BooleanArray>, isFunction: Array<BooleanArray>) {
        val size = modules.size
        var bitIndex = 0
        val totalBits = codewords.size * 8
        var upward = true
        var col = size - 1
        while (col > 0) {
            if (col == 6) col--
            for (step in 0 until size) {
                val row = if (upward) size - 1 - step else step
                for (dx in 0..1) {
                    val c = col - dx
                    if (!isFunction[row][c]) {
                        val dark = if (bitIndex < totalBits) ((codewords[bitIndex ushr 3] ushr (7 - (bitIndex and 7))) and 1) != 0 else false
                        modules[row][c] = dark
                        bitIndex++
                    }
                }
            }
            upward = !upward; col -= 2
        }
    }

    private fun applyMask(modules: Array<BooleanArray>, isFunction: Array<BooleanArray>, mask: Int) {
        val size = modules.size
        for (r in 0 until size) for (c in 0 until size) {
            if (isFunction[r][c]) continue
            val invert = when (mask) {
                0 -> (r + c) % 2 == 0
                1 -> r % 2 == 0
                2 -> c % 3 == 0
                3 -> (r + c) % 3 == 0
                4 -> ((r / 2) + (c / 3)) % 2 == 0
                5 -> ((r * c) % 2) + ((r * c) % 3) == 0
                6 -> (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
                else -> (((r + c) % 2) + ((r * c) % 3)) % 2 == 0
            }
            if (invert) modules[r][c] = !modules[r][c]
        }
    }

    private fun drawFormatBits(modules: Array<BooleanArray>, formatBits: Int) {
        val size = modules.size
        fun bit(i: Int) = ((formatBits ushr i) and 1) != 0
        for (i in 0..5) modules[8][i] = bit(14 - i)
        modules[8][7] = bit(8); modules[8][8] = bit(7); modules[7][8] = bit(6)
        for (i in 9..14) modules[14 - i][8] = bit(14 - i)
        for (i in 0..7) modules[8][size - 1 - i] = bit(i)
        for (i in 0..6) modules[size - 1 - i][8] = bit(14 - i)
    }

    private fun computePenalty(m: Array<BooleanArray>): Int {
        val size = m.size
        var p = 0
        for (r in 0 until size) {
            var run = 1
            for (c in 1 until size) if (m[r][c] == m[r][c - 1]) run++ else { if (run >= 5) p += 3 + (run - 5); run = 1 }
            if (run >= 5) p += 3 + (run - 5)
        }
        for (c in 0 until size) {
            var run = 1
            for (r in 1 until size) if (m[r][c] == m[r - 1][c]) run++ else { if (run >= 5) p += 3 + (run - 5); run = 1 }
            if (run >= 5) p += 3 + (run - 5)
        }
        return p
    }
}
