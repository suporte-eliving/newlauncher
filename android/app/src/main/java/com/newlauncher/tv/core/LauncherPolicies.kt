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
        currentSlideTitle: String
    ): Pair<String, Boolean> {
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
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "com.google.android.youtube"
    )

    private val STREAMING_FALLBACKS: Map<String, List<String>> = mapOf(
        "NETFLIX" to listOf("com.netflix.ninja", "com.netflix.mediaclient"),
        "PRIME" to listOf("com.amazon.amazonvideo.livingroom", "com.amazon.avod.thirdpartyclient"),
        "PRIME_VIDEO" to listOf("com.amazon.amazonvideo.livingroom", "com.amazon.avod.thirdpartyclient"),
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

object PhoneAndQrHelper {
    fun extractDigits(raw: String?): String = raw.orEmpty().filter { it.isDigit() }

    fun formatBrazilianPhone(raw: String?): String {
        val t = raw?.trim().orEmpty()
        if (t.isEmpty()) return ""
        val digits = extractDigits(t)
        val local = if (digits.startsWith("55") && digits.length in 12..13) digits.substring(2) else digits
        return when (local.length) {
            11 -> "(${local.substring(0, 2)}) ${local.substring(2, 7)}-${local.substring(7)}"
            10 -> "(${local.substring(0, 2)}) ${local.substring(2, 6)}-${local.substring(6)}"
            else -> t
        }
    }

    fun resolveQrPayload(supportContact: String?, fallback: String = "NewLauncher TV"): String {
        val trimmed = supportContact?.trim().orEmpty()
        if (trimmed.startsWith("https://", ignoreCase = true)) return trimmed
        val digits = extractDigits(trimmed)
        return when {
            digits.length in 10..11 -> "https://wa.me/55$digits"
            digits.startsWith("55") && digits.length in 12..13 -> "https://wa.me/$digits"
            trimmed.isNotEmpty() -> trimmed.take(90)
            else -> fallback
        }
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
