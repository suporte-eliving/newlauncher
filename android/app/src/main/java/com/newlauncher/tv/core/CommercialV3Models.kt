package com.newlauncher.tv.core

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

data class CustomerBillingInfo(
    val showDueDateOnTv: Boolean = false,
    val billingDueDay: Int = 0,
    val nextDueDateIso: String = "",
    val monthlyPriceBrl: Double = 0.0,
    val dueLabel: String = "",
    val dueTone: String = "OK"
) {
    fun resolvedDueLabel(): String {
        if (dueLabel.isNotBlank()) return dueLabel.trim()
        if (billingDueDay in 1..31) return "Vencimento: Dia $billingDueDay"
        return ""
    }

    fun toJson(): JSONObject = JSONObject()
        .put("show_due_date_on_tv", showDueDateOnTv)
        .put("billing_due_day", billingDueDay)
        .put("next_due_date", nextDueDateIso)
        .put("monthly_price_brl", monthlyPriceBrl)
        .put("due_label", dueLabel)
        .put("due_tone", dueTone)
}

data class PixPaymentConfig(
    val enabled: Boolean = false,
    val showPixOnTv: Boolean = false,
    val pixKey: String = "",
    val merchantName: String = "",
    val amountBrl: Double = 0.0,
    val brcodePayload: String = ""
) {
    fun sanitizedPixKey(): String = PhoneAndQrHelper.sanitizePixKey(pixKey)

    fun hasScannablePix(): Boolean =
        enabled && PhoneAndQrHelper.isValidRealPixBrcode(brcodePayload, pixKey)

    fun toJson(): JSONObject = JSONObject()
        .put("enabled", enabled)
        .put("show_pix_on_tv", showPixOnTv)
        .put("pix_key", pixKey)
        .put("merchant_name", merchantName)
        .put("amount_brl", amountBrl)
        .put("brcode_payload", brcodePayload)
}

enum class CarouselSlideType {
    BANNER,
    WHATSAPP,
    PIX;

    companion object {
        fun fromWire(raw: String?): CarouselSlideType {
            return when (raw?.trim()?.uppercase()) {
                "PIX" -> PIX
                "WHATSAPP", "SUPPORT" -> WHATSAPP
                else -> BANNER
            }
        }
    }
}

data class CarouselSlide(
    val id: String,
    val type: CarouselSlideType,
    val badge: String,
    val title: String,
    val subtitle: String,
    val imageUrl: String = "",
    val qrContent: String = "",
    val durationSec: Int = 8,
    val enabled: Boolean = true,
    val showText: Boolean = true
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("type", type.name)
        .put("badge", badge)
        .put("title", title)
        .put("subtitle", subtitle)
        .put("image_url", imageUrl)
        .put("qr_content", qrContent)
        .put("duration_sec", durationSec)
        .put("enabled", enabled)
        .put("show_text", showText)
}

data class FrontShortcutItem(
    val id: String,
    val label: String,
    val subtitle: String = "",
    val packageName: String = "",
    val iconType: String = "APP",
    val enabled: Boolean = true
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("label", label)
        .put("subtitle", subtitle)
        .put("package_name", packageName)
        .put("icon_type", iconType)
        .put("enabled", enabled)
}

data class LauncherLockState(
    val locked: Boolean = false,
    val message: String = "",
    val supportWhatsapp: String = "",
    val pixBrcode: String = "",
    val pixKey: String = "",
    val amountBrl: Double = 0.0
) {
    fun toJson(): JSONObject = JSONObject()
        .put("locked", locked)
        .put("message", message)
        .put("support_whatsapp", supportWhatsapp)
        .put("pix_brcode", pixBrcode)
        .put("pix_key", pixKey)
        .put("amount_brl", amountBrl)
}

data class DirectSupportMessage(
    val id: String = "",
    val title: String = "",
    val body: String = "",
    val showQr: Boolean = false,
    val qrMode: String = "WHATSAPP",
    val qrContent: String = "",
    val sentAtIso: String = ""
) {
    fun isValid(): Boolean = id.isNotBlank() && body.isNotBlank()

    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("title", title)
        .put("body", body)
        .put("show_qr", showQr)
        .put("qr_mode", qrMode)
        .put("qr_content", qrContent)
        .put("sent_at", sentAtIso)
}

data class DeliveredAppCredentials(
    val appName: String = "",
    val packageName: String = "",
    val username: String = "",
    val password: String = "",
    val serverUrl: String = "",
    val notes: String = "",
    val deliveredAtIso: String = ""
) {
    fun isValid(): Boolean = username.isNotBlank() || password.isNotBlank()

    fun displayAppName(): String = appName.trim().ifBlank { "Aplicativo de TV" }

    fun toJson(): JSONObject = JSONObject()
        .put("app_name", appName)
        .put("package_name", packageName)
        .put("username", username)
        .put("password", password)
        .put("server_url", serverUrl)
        .put("notes", notes)
        .put("delivered_at", deliveredAtIso)

    fun toJsonString(): String = toJson().toString()

    companion object {
        fun fromJson(obj: JSONObject?, fallbackPackage: String = "", fallbackAppName: String = ""): DeliveredAppCredentials? {
            if (obj == null) return null
            fun pick(vararg keys: String): String {
                for (k in keys) {
                    if (!obj.has(k) || obj.isNull(k)) continue
                    val v = obj.optString(k, "").trim()
                    if (v.isNotEmpty() && !v.equals("null", ignoreCase = true)) return v
                }
                return ""
            }

            val username = pick("username", "user", "login", "usuario")
            val password = pick("password", "pass", "senha")
            if (username.isEmpty() && password.isEmpty()) return null

            val appName = pick("app_name", "appName", "name").ifBlank { fallbackAppName.trim().ifBlank { "Aplicativo de TV" } }
            val packageName = pick("package_name", "packageName").ifBlank { fallbackPackage.trim() }
            val serverUrl = pick("server_url", "portal_url", "dns", "url")
            val notes = pick("notes", "message", "instructions", "observacoes")
            val deliveredAt = pick("delivered_at", "sent_at")

            return DeliveredAppCredentials(
                appName = appName,
                packageName = packageName,
                username = username,
                password = password,
                serverUrl = serverUrl,
                notes = notes,
                deliveredAtIso = deliveredAt
            )
        }

        fun fromJsonString(raw: String?): DeliveredAppCredentials? {
            if (raw.isNullOrBlank()) return null
            return try {
                fromJson(JSONObject(raw))
            } catch (_: Exception) {
                null
            }
        }
    }
}

data class DeviceSigningKeys(
    val policyHmacSecret: String = "",
    val commandHmacSecret: String = ""
) {
    fun hasAny(): Boolean = policyHmacSecret.isNotBlank() || commandHmacSecret.isNotBlank()
}

data class PrimaryTvAppDownload(
    val applicationId: String = "",
    val name: String = "",
    val packageName: String = "",
    val versionCode: Int = 1,
    val versionName: String = "",
    val fileSha256: String = "",
    val certSha256: String = "",
    val sizeBytes: Long = 0L,
    val directDownloadUrl: String = "",
    val downloadViaVpn: Boolean = false
) {
    fun isReadyForDownload(): Boolean =
        packageName.isNotBlank() && directDownloadUrl.isNotBlank() && !downloadViaVpn

    fun displayName(): String = name.trim().ifBlank { "Aplicativo de TV" }

    fun toAvailableUpdate(): AvailableUpdate = AvailableUpdate(
        updateJobId = "primary-tv-${applicationId.ifBlank { packageName }}",
        applicationId = applicationId,
        packageName = packageName,
        versionCode = versionCode.coerceAtLeast(1),
        versionName = versionName.ifBlank { "1.0" },
        fileSha256 = fileSha256.trim().lowercase(Locale.US),
        certSha256 = certSha256.trim().lowercase(Locale.US),
        directDownloadUrl = directDownloadUrl.trim(),
        // Download de APK sempre pela rede física direta (custo zero de VPN)
        downloadViaVpn = false,
        expiresAtIso = "",
        minApiLevel = 21
    )

    fun toJson(): JSONObject = JSONObject()
        .put("application_id", applicationId)
        .put("name", name)
        .put("package_name", packageName)
        .put("version_code", versionCode)
        .put("version_name", versionName)
        .put("file_sha256", fileSha256)
        .put("cert_sha256", certSha256)
        .put("size_bytes", sizeBytes)
        .put("direct_download_url", directDownloadUrl)
        .put("download_via_vpn", false)
}

data class CommercialV3Bundle(
    val customerBilling: CustomerBillingInfo = CustomerBillingInfo(),
    val pixPayment: PixPaymentConfig = PixPaymentConfig(),
    val carouselSlides: List<CarouselSlide> = emptyList(),
    val frontShortcuts: List<FrontShortcutItem> = emptyList(),
    val launcherLock: LauncherLockState = LauncherLockState(),
    val directMessage: DirectSupportMessage? = null,
    val primaryTvAppDownload: PrimaryTvAppDownload? = null,
    val autoOpenTvOnStart: Boolean = AutoOpenTvPolicy.DEFAULT_ENABLED,
    val autoOpenTvDelaySec: Int = AutoOpenTvPolicy.DEFAULT_DELAY_SEC
) {
    fun toJsonString(): String {
        val slidesArr = JSONArray()
        carouselSlides.forEach { slidesArr.put(it.toJson()) }
        val shortcutsArr = JSONArray()
        frontShortcuts.forEach { shortcutsArr.put(it.toJson()) }

        val obj = JSONObject()
            .put("customer_billing", customerBilling.toJson())
            .put("pix_payment", pixPayment.toJson())
            .put("carousel_slides", slidesArr)
            .put("front_shortcuts", shortcutsArr)
            .put("launcher_lock", launcherLock.toJson())
            .put("auto_open_tv_on_start", autoOpenTvOnStart)
            .put("auto_open_tv_delay_sec", AutoOpenTvPolicy.clampDelaySec(autoOpenTvDelaySec))
        if (directMessage != null && directMessage.isValid()) {
            obj.put("direct_message", directMessage.toJson())
        }
        if (primaryTvAppDownload != null && primaryTvAppDownload.isReadyForDownload()) {
            obj.put("primary_tv_app_download", primaryTvAppDownload.toJson())
        }
        return obj.toString()
    }
}

object EasyFlowPolicy {

    /**
     * Resolve o download direto do aplicativo de TV quando o pacote clicado não está instalado.
     * - Prefere correspondência exata de `packageName`.
     * - No botão principal da TV (`isPrimaryHeroClick`), usa `primaryTvAppDownload` como fallback.
     */
    fun resolveMissingTvAppDownload(
        requestedPackage: String,
        isPrimaryHeroClick: Boolean,
        primaryDownload: PrimaryTvAppDownload?
    ): PrimaryTvAppDownload? {
        if (primaryDownload == null || !primaryDownload.isReadyForDownload()) return null
        val req = requestedPackage.trim()
        if (req.isNotEmpty() && primaryDownload.packageName.equals(req, ignoreCase = true)) {
            return primaryDownload
        }
        return if (isPrimaryHeroClick) primaryDownload else null
    }

    /**
     * Decide se o modal de ativação simples deve abrir automaticamente na inicialização.
     */
    fun shouldAutoPromptActivation(
        isEnrolled: Boolean,
        isLauncherLocked: Boolean,
        alreadyPromptedThisSession: Boolean,
        hasAutoEnrollIntent: Boolean
    ): Boolean {
        return !isEnrolled && !isLauncherLocked && !alreadyPromptedThisSession && !hasAutoEnrollIntent
    }
}

object CommercialV3Parser {

    fun formatCurrencyBrl(amount: Double): String {
        if (amount <= 0.0 || amount.isNaN() || amount.isInfinite()) return ""
        return String.format(Locale("pt", "BR"), "R$ %.2f", amount)
    }

    fun fromCacheJson(rawJson: String?, fallback: CommercialV3Bundle = CommercialV3Bundle()): CommercialV3Bundle {
        if (rawJson.isNullOrBlank()) return fallback
        return try {
            parseFromConfigData(JSONObject(rawJson), profileObj = null, serverBaseUrl = "", fallback = fallback)
        } catch (_: Exception) {
            fallback
        }
    }

    fun parseFromConfigData(
        data: JSONObject,
        profileObj: JSONObject?,
        serverBaseUrl: String,
        fallback: CommercialV3Bundle = CommercialV3Bundle()
    ): CommercialV3Bundle {
        fun cleanStr(obj: JSONObject, key: String, def: String = ""): String {
            if (!obj.has(key) || obj.isNull(key)) return def
            val v = obj.optString(key, "").trim()
            return if (v.isEmpty() || v.equals("null", ignoreCase = true)) def else v
        }

        val billingObj = data.optJSONObject("customer_billing")
        val billing = if (billingObj != null) {
            CustomerBillingInfo(
                showDueDateOnTv = billingObj.optBoolean("show_due_date_on_tv", false),
                billingDueDay = billingObj.optInt("billing_due_day", 0).coerceIn(0, 31),
                nextDueDateIso = cleanStr(billingObj, "next_due_date"),
                monthlyPriceBrl = billingObj.optDouble("monthly_price_brl", 0.0).takeIf { !it.isNaN() && it >= 0.0 } ?: 0.0,
                dueLabel = cleanStr(billingObj, "due_label"),
                dueTone = cleanStr(billingObj, "due_tone", "OK").uppercase()
            )
        } else {
            fallback.customerBilling
        }

        val pixObj = data.optJSONObject("pix_payment")
        val pix = if (pixObj != null) {
            val rawPixKey = cleanStr(pixObj, "pix_key")
            val safePixKey = PhoneAndQrHelper.sanitizePixKey(rawPixKey)
            val rawBrcode = cleanStr(pixObj, "brcode_payload")
            val safeBrcode = if (PhoneAndQrHelper.isValidRealPixBrcode(rawBrcode, safePixKey)) rawBrcode else ""
            val rawEnabled = pixObj.optBoolean("enabled", false)
            val isFakePix = (rawPixKey.isNotBlank() && safePixKey.isEmpty()) ||
                (rawBrcode.isNotBlank() && safeBrcode.isEmpty())
            val safeEnabled = rawEnabled && !isFakePix && safeBrcode.isNotBlank()
            PixPaymentConfig(
                enabled = safeEnabled,
                showPixOnTv = pixObj.optBoolean("show_pix_on_tv", false) && safeEnabled,
                pixKey = safePixKey,
                merchantName = cleanStr(pixObj, "merchant_name"),
                amountBrl = pixObj.optDouble("amount_brl", 0.0).takeIf { !it.isNaN() && it >= 0.0 } ?: 0.0,
                brcodePayload = safeBrcode
            )
        } else {
            val fbKey = PhoneAndQrHelper.sanitizePixKey(fallback.pixPayment.pixKey)
            val fbBrcode = if (PhoneAndQrHelper.isValidRealPixBrcode(fallback.pixPayment.brcodePayload, fbKey)) {
                fallback.pixPayment.brcodePayload
            } else {
                ""
            }
            val fbEnabled = fallback.pixPayment.enabled && fbBrcode.isNotBlank()
            fallback.pixPayment.copy(
                enabled = fbEnabled,
                showPixOnTv = fallback.pixPayment.showPixOnTv && fbEnabled,
                pixKey = fbKey,
                brcodePayload = fbBrcode
            )
        }

        val themeObj = profileObj?.optJSONObject("theme")
        val slidesArr = data.optJSONArray("carousel_slides")
            ?: profileObj?.optJSONArray("carousel_slides")
            ?: themeObj?.optJSONArray("carousel_slides")

        val slides = if (slidesArr != null) {
            buildList {
                for (i in 0 until slidesArr.length()) {
                    val item = slidesArr.optJSONObject(i) ?: continue
                    val type = CarouselSlideType.fromWire(cleanStr(item, "type", "BANNER"))
                    val rawImg = cleanStr(item, "image_url")
                    val resolvedImg = if (serverBaseUrl.isBlank()) {
                        rawImg
                    } else {
                        WhiteLabelConfigParser.resolveAssetUrl(rawImg, serverBaseUrl)
                    }
                    var qrContent = cleanStr(item, "qr_content")
                    if (type == CarouselSlideType.PIX && qrContent.isBlank() && pix.hasScannablePix()) {
                        qrContent = pix.brcodePayload
                    }
                    val showText = if (item.has("show_text") && !item.isNull("show_text")) {
                        when (val rawShow = item.opt("show_text")) {
                            is Boolean -> rawShow
                            is Number -> rawShow.toInt() != 0
                            is String -> when (rawShow.trim().lowercase(Locale.US)) {
                                "false", "0", "no", "off" -> false
                                "true", "1", "yes", "on" -> true
                                else -> true
                            }
                            else -> item.optBoolean("show_text", true)
                        }
                    } else {
                        true
                    }
                    val defaultBadge = when (type) {
                        CarouselSlideType.PIX -> "PAGAMENTO PIX"
                        CarouselSlideType.WHATSAPP -> "ATENDIMENTO"
                        CarouselSlideType.BANNER -> "DESTAQUE"
                    }
                    val badge = if (item.has("badge") && !item.isNull("badge")) {
                        val rawBadge = item.optString("badge", "").trim()
                        if (rawBadge.equals("null", ignoreCase = true)) {
                            if (showText) defaultBadge else ""
                        } else {
                            rawBadge
                        }
                    } else {
                        if (showText) defaultBadge else ""
                    }
                    add(
                        CarouselSlide(
                            id = cleanStr(item, "id", "slide-${i + 1}"),
                            type = type,
                            badge = badge,
                            title = cleanStr(item, "title"),
                            subtitle = cleanStr(item, "subtitle"),
                            imageUrl = resolvedImg,
                            qrContent = qrContent,
                            durationSec = item.optInt("duration_sec", 8).coerceIn(3, 60),
                            enabled = item.optBoolean("enabled", true),
                            showText = showText
                        )
                    )
                    if (size >= 6) break
                }
            }
        } else {
            fallback.carouselSlides
        }

        val shortcutsArr = data.optJSONArray("front_shortcuts")
            ?: profileObj?.optJSONArray("front_shortcuts")
            ?: themeObj?.optJSONArray("front_shortcuts")

        val shortcuts = if (shortcutsArr != null) {
            buildList {
                for (i in 0 until shortcutsArr.length()) {
                    val item = shortcutsArr.optJSONObject(i) ?: continue
                    val label = cleanStr(item, "label")
                    val pkg = cleanStr(item, "package_name")
                    val iconType = cleanStr(item, "icon_type", "APP").uppercase()
                    if (label.isEmpty() && pkg.isEmpty() && iconType == "APP") continue
                    add(
                        FrontShortcutItem(
                            id = cleanStr(item, "id", "sc-${i + 1}"),
                            label = label.ifEmpty { pkg },
                            subtitle = cleanStr(item, "subtitle"),
                            packageName = pkg,
                            iconType = iconType,
                            enabled = item.optBoolean("enabled", true)
                        )
                    )
                    if (size >= 6) break
                }
            }
        } else {
            fallback.frontShortcuts
        }

        val lockObj = data.optJSONObject("launcher_lock")
        val lock = if (lockObj != null) {
            val rawLockWa = cleanStr(lockObj, "support_whatsapp")
            val safeLockWa = if (PhoneAndQrHelper.isPlaceholderWhatsapp(rawLockWa)) "" else rawLockWa
            val safeLockPixKey = PhoneAndQrHelper.sanitizePixKey(cleanStr(lockObj, "pix_key")).ifBlank { pix.pixKey }
            val safeLockBrcode = PhoneAndQrHelper.sanitizePixBrcode(
                primaryBrcode = cleanStr(lockObj, "pix_brcode"),
                fallbackBrcode = pix.brcodePayload,
                declaredPixKey = safeLockPixKey
            )
            LauncherLockState(
                locked = lockObj.optBoolean("locked", false),
                message = cleanStr(lockObj, "message"),
                supportWhatsapp = safeLockWa,
                pixBrcode = safeLockBrcode,
                pixKey = safeLockPixKey,
                amountBrl = lockObj.optDouble("amount_brl", 0.0).takeIf { !it.isNaN() && it > 0.0 } ?: pix.amountBrl
            )
        } else {
            val fbWa = if (PhoneAndQrHelper.isPlaceholderWhatsapp(fallback.launcherLock.supportWhatsapp)) {
                ""
            } else {
                fallback.launcherLock.supportWhatsapp
            }
            val fbKey = PhoneAndQrHelper.sanitizePixKey(fallback.launcherLock.pixKey).ifBlank { pix.pixKey }
            val fbBrcode = PhoneAndQrHelper.sanitizePixBrcode(
                primaryBrcode = fallback.launcherLock.pixBrcode,
                fallbackBrcode = pix.brcodePayload,
                declaredPixKey = fbKey
            )
            fallback.launcherLock.copy(
                supportWhatsapp = fbWa,
                pixKey = fbKey,
                pixBrcode = fbBrcode
            )
        }

        val msgObj = data.optJSONObject("direct_message")
        val directMsg = if (msgObj != null) {
            val parsed = DirectSupportMessage(
                id = cleanStr(msgObj, "id"),
                title = cleanStr(msgObj, "title", "Aviso do Atendimento"),
                body = cleanStr(msgObj, "body").ifBlank { cleanStr(msgObj, "message") },
                showQr = msgObj.optBoolean("show_qr", false),
                qrMode = cleanStr(msgObj, "qr_mode", "WHATSAPP").uppercase(),
                qrContent = cleanStr(msgObj, "qr_content"),
                sentAtIso = cleanStr(msgObj, "sent_at")
            )
            if (parsed.isValid()) parsed else null
        } else if (data.has("direct_message") && data.isNull("direct_message")) {
            null
        } else {
            fallback.directMessage
        }

        val primaryDownloadObj = data.optJSONObject("primary_tv_app_download")
        val primaryTvAppDownload = if (primaryDownloadObj != null) {
            val pkg = cleanStr(primaryDownloadObj, "package_name")
            val rawUrl = cleanStr(primaryDownloadObj, "direct_download_url")
            val resolvedUrl = if (serverBaseUrl.isBlank()) {
                rawUrl.takeIf {
                    it.startsWith("https://", ignoreCase = true) ||
                        it.startsWith("http://", ignoreCase = true)
                }.orEmpty()
            } else {
                WhiteLabelConfigParser.resolveAssetUrl(rawUrl, serverBaseUrl)
            }
            if (pkg.isNotEmpty() && resolvedUrl.isNotEmpty()) {
                PrimaryTvAppDownload(
                    applicationId = cleanStr(primaryDownloadObj, "application_id"),
                    name = cleanStr(primaryDownloadObj, "name", "Aplicativo de TV"),
                    packageName = pkg,
                    versionCode = primaryDownloadObj.optInt("version_code", 1).coerceAtLeast(1),
                    versionName = cleanStr(primaryDownloadObj, "version_name", "1.0"),
                    fileSha256 = cleanStr(primaryDownloadObj, "file_sha256").lowercase(Locale.US),
                    certSha256 = cleanStr(primaryDownloadObj, "cert_sha256").lowercase(Locale.US),
                    sizeBytes = primaryDownloadObj.optLong("size_bytes", 0L).coerceAtLeast(0L),
                    directDownloadUrl = resolvedUrl,
                    downloadViaVpn = false
                )
            } else {
                null
            }
        } else if (data.has("primary_tv_app_download") && data.isNull("primary_tv_app_download")) {
            null
        } else {
            fallback.primaryTvAppDownload
        }

        val (autoOpenTvOnStart, autoOpenTvDelaySec) = parseAutoOpenTvSettings(
            data = data,
            profileObj = profileObj,
            fallbackEnabled = fallback.autoOpenTvOnStart,
            fallbackDelaySec = fallback.autoOpenTvDelaySec
        )

        return CommercialV3Bundle(
            customerBilling = billing,
            pixPayment = pix,
            carouselSlides = slides,
            frontShortcuts = shortcuts,
            launcherLock = lock,
            directMessage = directMsg,
            primaryTvAppDownload = primaryTvAppDownload,
            autoOpenTvOnStart = autoOpenTvOnStart,
            autoOpenTvDelaySec = autoOpenTvDelaySec
        )
    }

    /**
     * Lê as configurações de entrada direta automática (`auto_open_tv_on_start` e `auto_open_tv_delay_sec`)
     * aceitando chaves em `data`, `launcher_profile`, `layout` / `layout_json` e `theme` / `theme_json`.
     * Padrões seguros: `autoOpenTvOnStart = true`, `autoOpenTvDelaySec = 3` (clamp `0..10`).
     */
    fun parseAutoOpenTvSettings(
        data: JSONObject?,
        profileObj: JSONObject?,
        fallbackEnabled: Boolean = AutoOpenTvPolicy.DEFAULT_ENABLED,
        fallbackDelaySec: Int = AutoOpenTvPolicy.DEFAULT_DELAY_SEC
    ): Pair<Boolean, Int> {
        fun extractNestedObj(parent: JSONObject?, key: String): JSONObject? {
            if (parent == null || !parent.has(key) || parent.isNull(key)) return null
            parent.optJSONObject(key)?.let { return it }
            val raw = parent.optString(key, "").trim()
            if (raw.startsWith("{") && raw.endsWith("}")) {
                return try {
                    JSONObject(raw)
                } catch (_: Exception) {
                    null
                }
            }
            return null
        }

        val sources = listOfNotNull(
            data,
            profileObj,
            extractNestedObj(profileObj, "layout"),
            extractNestedObj(profileObj, "layout_json"),
            extractNestedObj(profileObj, "theme"),
            extractNestedObj(profileObj, "theme_json"),
            extractNestedObj(data, "layout"),
            extractNestedObj(data, "layout_json"),
            extractNestedObj(data, "theme"),
            extractNestedObj(data, "theme_json")
        )

        val enabledKeys = listOf("auto_open_tv_on_start", "auto_open_tv_on_boot")
        var resolvedEnabled = fallbackEnabled
        enabledLoop@ for (src in sources) {
            for (key in enabledKeys) {
                if (src.has(key) && !src.isNull(key)) {
                    val raw = src.opt(key)
                    resolvedEnabled = when (raw) {
                        is Boolean -> raw
                        is Number -> raw.toInt() != 0
                        is String -> when (raw.trim().lowercase(Locale.US)) {
                            "false", "0", "no", "off" -> false
                            "true", "1", "yes", "on" -> true
                            else -> fallbackEnabled
                        }
                        else -> src.optBoolean(key, fallbackEnabled)
                    }
                    break@enabledLoop
                }
            }
        }

        val delayKeys = listOf("auto_open_tv_delay_sec", "auto_open_tv_delay")
        var resolvedDelay = AutoOpenTvPolicy.clampDelaySec(fallbackDelaySec)
        delayLoop@ for (src in sources) {
            for (key in delayKeys) {
                if (src.has(key) && !src.isNull(key)) {
                    val raw = src.opt(key)
                    val parsedInt = when (raw) {
                        is Number -> raw.toInt()
                        is String -> raw.trim().toIntOrNull()
                        else -> null
                    }
                    if (parsedInt != null) {
                        resolvedDelay = AutoOpenTvPolicy.clampDelaySec(parsedInt)
                        break@delayLoop
                    }
                }
            }
        }

        return resolvedEnabled to resolvedDelay
    }

    /**
     * Resolve a lista final de slides ativos do carrossel lateral direito (Item 2C — zero QR/telefone falso):
     * - Oculta automaticamente slides WHATSAPP sem número real (vazio ou placeholder `+5511999990000`).
     * - Oculta automaticamente slides PIX sem código PIX real (vazio ou placeholder `+5511999990000` / `NEWLAUNCHER` sem chave real).
     * - Preserva o slide de boas-vindas com o `displayBrand` real do revendedor e eventuais avisos/banners válidos.
     * - Quando não restar nenhum slide válido, exibe um slide limpo de boas-vindas com o `displayBrand` do revendedor (sem QR falso).
     */
    fun buildEffectiveCarouselSlides(
        v3: CommercialV3Bundle,
        profile: WhiteLabelProfile
    ): List<CarouselSlide> {
        val brand = profile.displayBrand.trim().ifBlank { WhiteLabelProfile.DEFAULT_BRAND }
        val enabled = v3.carouselSlides.filter { it.enabled }.mapNotNull { slide ->
            when (slide.type) {
                CarouselSlideType.WHATSAPP -> {
                    val safeQr = sanitizeWhatsappQr(slide.qrContent, profile.supportContact, "")
                    if (safeQr.isBlank()) return@mapNotNull null
                    if (!slide.showText) {
                        val cleanTitle = slide.title.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        val cleanSub = slide.subtitle.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        slide.copy(
                            badge = slide.badge,
                            title = cleanTitle,
                            subtitle = cleanSub,
                            qrContent = safeQr,
                            showText = false
                        )
                    } else {
                        val safeTitle = slide.title.takeUnless {
                            it.isBlank() || PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it)
                        } ?: "CENTRAL DO CLIENTE"
                        val safeSub = slide.subtitle.takeUnless {
                            it.isBlank() || PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it)
                        } ?: "Dúvidas, renovação ou suporte rápido pelo WhatsApp."
                        slide.copy(
                            badge = slide.badge,
                            title = safeTitle,
                            subtitle = safeSub,
                            qrContent = safeQr
                        )
                    }
                }
                CarouselSlideType.PIX -> {
                    val safeBrcode = PhoneAndQrHelper.sanitizePixBrcode(
                        primaryBrcode = slide.qrContent,
                        fallbackBrcode = if (v3.pixPayment.enabled) v3.pixPayment.brcodePayload else "",
                        declaredPixKey = v3.pixPayment.pixKey
                    )
                    if (safeBrcode.isBlank()) return@mapNotNull null
                    if (!slide.showText) {
                        val cleanTitle = slide.title.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        val cleanSub = slide.subtitle.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        slide.copy(
                            badge = slide.badge,
                            title = cleanTitle,
                            subtitle = cleanSub,
                            qrContent = safeBrcode,
                            showText = false
                        )
                    } else {
                        val amountLabel = formatCurrencyBrl(v3.pixPayment.amountBrl)
                        val defaultSub = buildString {
                            if (amountLabel.isNotBlank()) append("Valor: ").append(amountLabel).append(" · ")
                            append("Aponte a câmera do app do seu banco.")
                        }
                        val safeSub = slide.subtitle.takeUnless {
                            it.isBlank() || PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it)
                        } ?: defaultSub
                        slide.copy(
                            badge = slide.badge,
                            title = slide.title.ifBlank { "RENOVE PELO PIX" },
                            subtitle = safeSub,
                            qrContent = safeBrcode
                        )
                    }
                }
                CarouselSlideType.BANNER -> {
                    val rawBannerQr = slide.qrContent.trim()
                    val safeBannerQr = when {
                        rawBannerQr.isEmpty() -> ""
                        PhoneAndQrHelper.isValidRealPixBrcode(rawBannerQr, v3.pixPayment.pixKey) -> rawBannerQr
                        else -> PhoneAndQrHelper.resolveWhatsappQrUrl(rawBannerQr)
                    }
                    if (!slide.showText) {
                        // Modo somente imagem: preserva o slide sem inventar badge, título ou subtítulo!
                        val cleanTitle = slide.title.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        val cleanSub = slide.subtitle.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        slide.copy(
                            badge = slide.badge,
                            title = cleanTitle,
                            subtitle = cleanSub,
                            qrContent = safeBannerQr,
                            showText = false
                        )
                    } else if (slide.imageUrl.isNotBlank()) {
                        // Banner com imagem própria: respeita textos vazios sem forçar "DESTAQUE" nem inventar título!
                        val cleanTitle = slide.title.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        val cleanSub = slide.subtitle.takeUnless { PhoneAndQrHelper.containsPlaceholderPhoneOrKey(it) }.orEmpty()
                        slide.copy(
                            badge = slide.badge,
                            title = cleanTitle,
                            subtitle = cleanSub,
                            qrContent = safeBannerQr
                        )
                    } else {
                        val hasPlaceholderText = PhoneAndQrHelper.containsPlaceholderPhoneOrKey(slide.title) ||
                            PhoneAndQrHelper.containsPlaceholderPhoneOrKey(slide.subtitle)
                        if (hasPlaceholderText) {
                            return@mapNotNull null
                        }
                        val allTextEmpty = slide.badge.isBlank() && slide.title.isBlank() && slide.subtitle.isBlank()
                        val cleanTitle = if (allTextEmpty) brand else slide.title
                        slide.copy(
                            badge = slide.badge,
                            title = cleanTitle,
                            subtitle = slide.subtitle,
                            qrContent = safeBannerQr
                        )
                    }
                }
            }
        }

        if (enabled.isNotEmpty()) return enabled

        // Fallback offline/padrão limpo: inclui apenas dados reais configurados; se nenhum existir, exibe Boas-Vindas limpa
        val fallbackList = mutableListOf<CarouselSlide>()

        val realWaQr = sanitizeWhatsappQr("", profile.supportContact, "")
        if (realWaQr.isNotBlank()) {
            fallbackList.add(
                CarouselSlide(
                    id = "default-support",
                    type = CarouselSlideType.WHATSAPP,
                    badge = "ATENDIMENTO",
                    title = "CENTRAL DO CLIENTE",
                    subtitle = "Dúvidas, renovação ou suporte rápido pelo WhatsApp.",
                    qrContent = realWaQr,
                    durationSec = 8,
                    enabled = true
                )
            )
        }

        if (v3.pixPayment.hasScannablePix() && v3.pixPayment.showPixOnTv) {
            val amountLabel = formatCurrencyBrl(v3.pixPayment.amountBrl)
            fallbackList.add(
                CarouselSlide(
                    id = "default-pix",
                    type = CarouselSlideType.PIX,
                    badge = "PAGAMENTO PIX",
                    title = "RENOVE PELO PIX",
                    subtitle = if (amountLabel.isNotBlank()) {
                        "Valor $amountLabel · Escaneie com o app do seu banco."
                    } else {
                        "Escaneie o QR Code com o aplicativo do seu banco."
                    },
                    qrContent = v3.pixPayment.brcodePayload.trim(),
                    durationSec = 8,
                    enabled = true
                )
            )
        }

        if (fallbackList.isEmpty()) {
            fallbackList.add(
                CarouselSlide(
                    id = "default-welcome",
                    type = CarouselSlideType.BANNER,
                    badge = "BOAS-VINDAS",
                    title = brand,
                    subtitle = "Sua TV está pronta para assistir com qualidade e estabilidade.",
                    imageUrl = "",
                    qrContent = "",
                    durationSec = 8,
                    enabled = true
                )
            )
        }

        return fallbackList
    }

    @Suppress("UNUSED_PARAMETER")
    fun sanitizeWhatsappQr(rawQr: String, supportContact: String, fallbackBrand: String): String {
        val fromRaw = PhoneAndQrHelper.resolveWhatsappQrUrl(rawQr)
        if (fromRaw.isNotBlank()) return fromRaw
        return PhoneAndQrHelper.resolveWhatsappQrUrl(supportContact)
    }

    fun shouldShowDirectMessage(msg: DirectSupportMessage?, lastSeenMessageId: String): Boolean {
        if (msg == null || !msg.isValid()) return false
        return msg.id != lastSeenMessageId.trim()
    }

    /**
     * Decide de forma pura se uma mensagem direta/broadcast pendente deve abrir o modal agora:
     * - Nunca abre em background ([isActivityForeground] == false), preservando o aviso para `onResume()`;
     * - Nunca abre quando o launcher está bloqueado ([isLauncherLocked] == true);
     * - Nunca duplica se o mesmo `msg.id` já está aberto em tela ([currentlyDisplayedMessageId] == msg.id);
     * - Nunca reexibe se já foi confirmado pelo usuário ([lastSeenMessageId] == msg.id).
     */
    fun canDisplayDirectMessageNow(
        msg: DirectSupportMessage?,
        lastSeenMessageId: String,
        isLauncherLocked: Boolean,
        isActivityForeground: Boolean,
        currentlyDisplayedMessageId: String?
    ): Boolean {
        if (isLauncherLocked || !isActivityForeground) return false
        if (!shouldShowDirectMessage(msg, lastSeenMessageId)) return false
        val id = msg?.id?.trim().orEmpty()
        if (id.isEmpty()) return false
        if (!currentlyDisplayedMessageId.isNullOrBlank() && currentlyDisplayedMessageId.trim() == id) {
            return false
        }
        return true
    }

    /**
     * Extrai as chaves HMAC derivadas por dispositivo enviadas pelo backend em `POST /api/v1/device/enroll`.
     */
    fun parseSigningKeys(data: JSONObject?): DeviceSigningKeys {
        if (data == null) return DeviceSigningKeys()
        val keysObj = data.optJSONObject("signing_keys") ?: return DeviceSigningKeys()
        val policySecret = keysObj.optString("policy_hmac_secret", "").trim()
            .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
        val commandSecret = keysObj.optString("command_hmac_secret", "").trim()
            .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
        return DeviceSigningKeys(
            policyHmacSecret = policySecret,
            commandHmacSecret = commandSecret
        )
    }

    /**
     * Normaliza o código de ativação digitado na TV:
     * - Código numérico de 6 dígitos (ex.: `"482915"`, `"482 915"`, `"482-915"` -> `"482915"`, sem hífen);
     * - Código curto de 8 caracteres (ex.: `"a7k4 9m2p"` ou `"a7k49m2p"` -> `"A7K4-9M2P"`);
     * - Preserva tokens completos de provisionamento quando o usuário colar o token longo.
     */
    fun normalizeActivationCode(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return ""
        val alnumOnly = trimmed.replace("-", "").replace(" ", "")
        if (alnumOnly.length == 6 && alnumOnly.all { it.isDigit() }) {
            return alnumOnly
        }
        val isShortCode = alnumOnly.length == 8 && alnumOnly.all { it.isLetterOrDigit() }
        return if (isShortCode) {
            val upper = alnumOnly.uppercase(Locale.US)
            "${upper.substring(0, 4)}-${upper.substring(4)}"
        } else {
            trimmed
        }
    }

    /**
     * Normaliza a URL do servidor informada pelo usuário/técnico com fallback para a URL oficial de produção.
     */
    fun normalizeServerUrl(raw: String?, defaultUrl: String): String {
        val trimmed = raw?.trim().orEmpty().removeSuffix("/")
        if (trimmed.isEmpty()) return defaultUrl.trim().removeSuffix("/")
        return when {
            trimmed.startsWith("https://", ignoreCase = true) ||
                trimmed.startsWith("http://", ignoreCase = true) -> trimmed
            else -> "https://$trimmed"
        }
    }
}
