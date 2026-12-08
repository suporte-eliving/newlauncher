package com.newlauncher.tv.core

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

data class AvailableUpdate(
    val updateJobId: String,
    val applicationId: String,
    val packageName: String,
    val versionCode: Int,
    val versionName: String,
    val fileSha256: String,
    val certSha256: String,
    val directDownloadUrl: String,
    val downloadViaVpn: Boolean = false,
    val expiresAtIso: String = "",
    val minApiLevel: Int = 21
)

data class LicensedExtraApp(
    val packageName: String,
    val displayName: String,
    val vpnAuthorized: Boolean = false
)

data class HeroBannerItem(
    val id: String,
    val imageUrl: String = "",
    val title: String = "",
    val subtitle: String = "",
    val showText: Boolean = true,
    val durationSec: Int = 8,
    val enabled: Boolean = true
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("image_url", imageUrl)
        .put("title", title)
        .put("subtitle", subtitle)
        .put("show_text", showText)
        .put("duration_sec", durationSec)
        .put("enabled", enabled)
}

/**
 * Perfil White Label com suporte offline-first (salvo em cache local para abrir
 * instantaneamente mesmo se o painel administrativo estiver inacessível).
 */
data class WhiteLabelProfile(
    val profileId: String = "default-offline",
    val name: String = "Padrão NewLauncher",
    val version: Int = 1,
    val displayBrand: String = DEFAULT_BRAND,
    val primaryButtonLabel: String = DEFAULT_PRIMARY_BUTTON,
    val tvAppPackage: String = DEFAULT_TV_PACKAGE,
    val showCommonAppsSection: Boolean = true,
    val commonApps: List<String> = emptyList(),
    val licensedExtraApps: List<LicensedExtraApp> = emptyList(),
    val bannerTitle: String = DEFAULT_BANNER_TITLE,
    val bannerSubtitle: String = DEFAULT_BANNER_SUBTITLE,
    val showHeroText: Boolean = true,
    val supportContact: String = "",
    val bannerImageUrl: String = "",
    val heroBanners: List<HeroBannerItem> = emptyList(),
    val promoBannerImageUrl: String = "",
    val logoUrl: String = "",
    val backgroundUrl: String = "",
    val primaryColorHex: String = "#10B981",
    val accentColorHex: String = "#34D399",
    val backgroundColorHex: String = "#090E1A",
    val autoOpenTvOnStart: Boolean = AutoOpenTvPolicy.DEFAULT_ENABLED,
    val autoOpenTvDelaySec: Int = AutoOpenTvPolicy.DEFAULT_DELAY_SEC,
    val announcement: String = "",
    val updatedAtEpochMs: Long = 0L
) {
    companion object {
        const val DEFAULT_BRAND = "NewLauncher"
        const val DEFAULT_PRIMARY_BUTTON = "Assistir TV"
        const val DEFAULT_TV_PACKAGE = "com.global.unitviptv"
        const val DEFAULT_BANNER_TITLE = "TV AO VIVO"
        const val DEFAULT_BANNER_SUBTITLE = "Pronto para assistir com alta qualidade"
    }
}

data class ShieldV5Config(
    val quarantineEnabled: Boolean = false,
    val quarantinedPackages: List<String> = emptyList(),
    val autoBlockKnownRisk: Boolean = true,
    val dnsShieldEnabled: Boolean = false,
    val dnsShieldIpv4: String = "10.90.1.1",
    val dnsShieldServerReady: Boolean = false,
    val tvAppSelfHealCacheOnly: Boolean = true,
    val remoteAssistEnabled: Boolean = true
)

data class RemoteConfigBundle(
    val deviceId: String,
    val profile: WhiteLabelProfile,
    val vpnPolicy: SignedVpnPolicy?,
    val vpnServers: List<VpnServerProfile>,
    val license: LicenseSnapshot?,
    val availableUpdates: List<AvailableUpdate>,
    val cleanerPolicy: CleanerPolicyConfig? = null,
    val commercialV3: CommercialV3Bundle = CommercialV3Bundle(),
    val shieldV5: ShieldV5Config? = null
)

object WhiteLabelConfigParser {

    fun parseIsoEpochMs(iso: String?, fallbackMs: Long = 0L): Long {
        if (iso.isNullOrBlank()) return fallbackMs
        return try {
            Instant.parse(iso.trim()).toEpochMilli()
        } catch (_: Exception) {
            fallbackMs
        }
    }

    fun resolveAssetUrl(rawUrl: String?, serverBaseUrl: String): String {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.equals("null", ignoreCase = true)) return ""
        if (trimmed.startsWith("https://", ignoreCase = true)) return trimmed
        if (trimmed.startsWith("http://", ignoreCase = true)) {
            // Aceita http apenas se for o mesmo host local/LAN configurado no serverBaseUrl (dev/lab)
            val base = serverBaseUrl.trim().removeSuffix("/")
            return if (base.startsWith("http://", ignoreCase = true) && trimmed.startsWith(base, ignoreCase = true)) {
                trimmed
            } else {
                ""
            }
        }
        if (trimmed.startsWith("/")) {
            val base = serverBaseUrl.trim().removeSuffix("/")
            if (base.startsWith("https://", ignoreCase = true) || base.startsWith("http://", ignoreCase = true)) {
                return "$base$trimmed"
            }
        }
        return ""
    }

    fun isSafeColorHex(hex: String?): Boolean {
        val t = hex?.trim().orEmpty()
        return Regex("^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$").matches(t)
    }

    /**
     * Calcula luminância relativa da cor hex (0.2126*R + 0.7152*G + 0.0722*B)
     * e retorna cor de texto/ícone de alto contraste WCAG:
     * `#FFFFFF` sobre fundos escuros (< 0.45) e `#07111F` sobre fundos claros (>= 0.45).
     */
    fun computeRelativeLuminance(hexColor: String): Double {
        val cleaned = hexColor.trim().removePrefix("#")
        val rgbHex = when (cleaned.length) {
            6 -> cleaned
            8 -> cleaned.substring(2) // ignora alpha ARGB
            else -> return 0.5
        }
        val r = rgbHex.substring(0, 2).toIntOrNull(16)?.div(255.0) ?: return 0.5
        val g = rgbHex.substring(2, 4).toIntOrNull(16)?.div(255.0) ?: return 0.5
        val b = rgbHex.substring(4, 6).toIntOrNull(16)?.div(255.0) ?: return 0.5
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    fun pickContrastingForegroundHex(backgroundHex: String): String {
        return if (computeRelativeLuminance(backgroundHex) < 0.45) "#FFFFFF" else "#07111F"
    }

    fun profileToJson(profile: WhiteLabelProfile): String {
        val obj = JSONObject()
        obj.put("id", profile.profileId)
        obj.put("name", profile.name)
        obj.put("version", profile.version)
        obj.put("display_brand", profile.displayBrand)
        obj.put("primary_button_label", profile.primaryButtonLabel)
        obj.put("tv_app_package", profile.tvAppPackage)
        obj.put("show_common_apps_section", profile.showCommonAppsSection)
        obj.put("common_apps", JSONArray(profile.commonApps))
        val extrasArr = JSONArray()
        for (app in profile.licensedExtraApps) {
            extrasArr.put(
                JSONObject()
                    .put("package_name", app.packageName)
                    .put("display_name", app.displayName)
                    .put("vpn_authorized", app.vpnAuthorized)
            )
        }
        obj.put("licensed_extra_apps", extrasArr)
        obj.put("banner_title", profile.bannerTitle)
        obj.put("banner_subtitle", profile.bannerSubtitle)
        obj.put("show_hero_text", profile.showHeroText)
        obj.put("support_contact", profile.supportContact)
        obj.put("banner_image_url", profile.bannerImageUrl)
        if (profile.heroBanners.isNotEmpty()) {
            val heroArr = JSONArray()
            for (hb in profile.heroBanners) heroArr.put(hb.toJson())
            obj.put("hero_banners", heroArr)
        }
        obj.put("promo_banner_url", profile.promoBannerImageUrl)
        obj.put("logo_url", profile.logoUrl)
        obj.put("background_url", profile.backgroundUrl)
        obj.put("announcement", profile.announcement)
        obj.put(
            "layout",
            JSONObject()
                .put("announcement", profile.announcement)
                .put("auto_open_tv_on_start", profile.autoOpenTvOnStart)
                .put("auto_open_tv_delay_sec", AutoOpenTvPolicy.clampDelaySec(profile.autoOpenTvDelaySec))
        )
        obj.put(
            "theme",
            JSONObject()
                .put("primary_color", profile.primaryColorHex)
                .put("accent_color", profile.accentColorHex)
                .put("background_color", profile.backgroundColorHex)
                .put("show_hero_text", profile.showHeroText)
                .put("auto_open_tv_on_start", profile.autoOpenTvOnStart)
                .put("auto_open_tv_delay_sec", AutoOpenTvPolicy.clampDelaySec(profile.autoOpenTvDelaySec))
        )
        obj.put("updated_at_epoch_ms", profile.updatedAtEpochMs)
        return obj.toString()
    }

    fun profileFromCacheJson(rawJson: String?, fallback: WhiteLabelProfile = WhiteLabelProfile()): WhiteLabelProfile {
        if (rawJson.isNullOrBlank()) return fallback
        return try {
            parseProfileObject(JSONObject(rawJson), serverBaseUrl = "", fallback = fallback)
        } catch (_: Exception) {
            fallback
        }
    }

    fun parseProfileObject(
        obj: JSONObject,
        serverBaseUrl: String,
        fallback: WhiteLabelProfile = WhiteLabelProfile(),
        nowEpochMs: Long = System.currentTimeMillis()
    ): WhiteLabelProfile {
        fun cleanStr(key: String, defaultVal: String): String {
            val v = obj.optString(key, "").trim()
            return if (v.isEmpty() || v.equals("null", ignoreCase = true)) defaultVal else v
        }

        // Preserva string vazia explícita ("") enviada pelo painel quando o revendedor apaga o texto,
        // mantendo o fallback apenas quando a chave não existe ou é null (retrocompatibilidade total).
        fun clearableStr(key: String, defaultVal: String): String {
            if (!obj.has(key) || obj.isNull(key)) return defaultVal
            val raw = obj.opt(key)
            if (raw is String) {
                val trimmed = raw.trim()
                return if (trimmed.equals("null", ignoreCase = true)) defaultVal else trimmed
            }
            val v = obj.optString(key, "").trim()
            return if (v.equals("null", ignoreCase = true)) defaultVal else v
        }

        fun parseFlexibleBool(src: JSONObject?, key: String): Boolean? {
            if (src == null || !src.has(key) || src.isNull(key)) return null
            return when (val raw = src.opt(key)) {
                is Boolean -> raw
                is Number -> raw.toInt() != 0
                is String -> when (raw.trim().lowercase()) {
                    "false", "0", "no", "off" -> false
                    "true", "1", "yes", "on" -> true
                    else -> null
                }
                else -> src.optBoolean(key, true)
            }
        }

        val theme = obj.optJSONObject("theme")
            ?: obj.optJSONObject("theme_json")
            ?: obj.optString("theme_json", "").trim().takeIf { it.startsWith("{") && it.endsWith("}") }?.let {
                try { JSONObject(it) } catch (_: Exception) { null }
            }
        val layout = obj.optJSONObject("layout")
            ?: obj.optJSONObject("layout_json")
            ?: obj.optString("layout_json", "").trim().takeIf { it.startsWith("{") && it.endsWith("}") }?.let {
                try { JSONObject(it) } catch (_: Exception) { null }
            }
        fun clearableFrom(src: JSONObject?, key: String): String? {
            if (src == null || !src.has(key)) return null
            if (src.isNull(key)) return ""
            val raw = src.opt(key)
            val v = if (raw is String) raw.trim() else src.optString(key, "").trim()
            return if (v.equals("null", ignoreCase = true)) "" else v
        }
        val announcement = clearableFrom(layout, "announcement")
            ?: clearableFrom(obj, "announcement")
            ?: clearableFrom(theme, "announcement")
            ?: fallback.announcement
        fun pickThemeColor(vararg keys: String, fallbackHex: String): String {
            if (theme != null) {
                for (k in keys) {
                    val v = theme.optString(k, "").trim()
                    if (isSafeColorHex(v)) return v
                }
            }
            return fallbackHex
        }
        val primaryColor = pickThemeColor("primary_color", "primaryColor", "primary", fallbackHex = fallback.primaryColorHex)
        val accentColor = pickThemeColor("accent_color", "accentColor", "accent", fallbackHex = fallback.accentColorHex)
        val bgColor = pickThemeColor("background_color", "backgroundColor", "background", fallbackHex = fallback.backgroundColorHex)
        val showHeroText = parseFlexibleBool(obj, "show_hero_text")
            ?: parseFlexibleBool(theme, "show_hero_text")
            ?: fallback.showHeroText

        val commonAppsArr = obj.optJSONArray("common_apps")
        val commonApps = if (commonAppsArr != null) {
            buildList {
                for (i in 0 until commonAppsArr.length()) {
                    val pkg = commonAppsArr.optString(i, "").trim()
                    if (pkg.isNotEmpty() && !contains(pkg)) add(pkg)
                }
            }
        } else {
            fallback.commonApps
        }

        val extraArr = obj.optJSONArray("licensed_extra_apps")
        val extras = if (extraArr != null) {
            buildList {
                for (i in 0 until extraArr.length()) {
                    val item = extraArr.optJSONObject(i) ?: continue
                    val pkg = item.optString("package_name", "").trim()
                    if (pkg.isNotEmpty()) {
                        add(
                            LicensedExtraApp(
                                packageName = pkg,
                                displayName = item.optString("display_name", pkg).trim().ifEmpty { pkg },
                                vpnAuthorized = item.optBoolean("vpn_authorized", false)
                            )
                        )
                    }
                }
            }
        } else {
            fallback.licensedExtraApps
        }

        val heroBannersArr = obj.optJSONArray("hero_banners") ?: theme?.optJSONArray("hero_banners")
        val heroBanners = if (heroBannersArr != null) {
            buildList {
                for (i in 0 until heroBannersArr.length()) {
                    val item = heroBannersArr.optJSONObject(i) ?: continue
                    val rawImg = item.optString("image_url", "").trim()
                        .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
                    val resolvedImg = if (serverBaseUrl.isBlank()) rawImg else resolveAssetUrl(rawImg, serverBaseUrl)
                    val hbShowText = parseFlexibleBool(item, "show_text") ?: true
                    add(
                        HeroBannerItem(
                            id = item.optString("id", "").trim()
                                .takeUnless { it.isEmpty() || it.equals("null", ignoreCase = true) }
                                ?: "hero-${i + 1}",
                            imageUrl = resolvedImg,
                            title = item.optString("title", "").trim()
                                .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty(),
                            subtitle = item.optString("subtitle", "").trim()
                                .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty(),
                            showText = hbShowText,
                            durationSec = item.optInt("duration_sec", 8).coerceIn(3, 60),
                            enabled = item.optBoolean("enabled", true)
                        )
                    )
                    if (size >= 6) break
                }
            }
        } else {
            fallback.heroBanners
        }

        val rawBannerUrl = obj.optString("hero_banner_url", "").trim()
            .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            ?: obj.optString("banner_image_url", "")
        val resolvedDirectBannerUrl = if (serverBaseUrl.isBlank()) {
            rawBannerUrl.trim().takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
        } else {
            resolveAssetUrl(rawBannerUrl, serverBaseUrl)
        }
        val resolvedBannerImageUrl = resolvedDirectBannerUrl.ifBlank {
            heroBanners.firstOrNull { it.enabled && it.imageUrl.isNotBlank() }?.imageUrl.orEmpty()
        }

        val rawPromoBannerUrl = obj.optString("promo_banner_url", "").trim()
            .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            ?: obj.optString("promo_banner_image_url", "")
        val rawLogoUrl = obj.optString("logo_url", "")
        val rawBgUrl = obj.optString("background_url", "")

        val (autoOpenTvOnStart, autoOpenTvDelaySec) = CommercialV3Parser.parseAutoOpenTvSettings(
            data = null,
            profileObj = obj,
            fallbackEnabled = fallback.autoOpenTvOnStart,
            fallbackDelaySec = fallback.autoOpenTvDelaySec
        )

        val safeFallbackSupport = if (PhoneAndQrHelper.isPlaceholderWhatsapp(fallback.supportContact)) {
            ""
        } else {
            fallback.supportContact
        }
        val rawSupport = cleanStr("support_contact", safeFallbackSupport)
        val safeSupport = if (PhoneAndQrHelper.isPlaceholderWhatsapp(rawSupport)) "" else rawSupport

        return WhiteLabelProfile(
            profileId = cleanStr("id", fallback.profileId),
            name = cleanStr("name", fallback.name),
            version = obj.optInt("version", fallback.version),
            displayBrand = cleanStr("display_brand", fallback.displayBrand),
            primaryButtonLabel = cleanStr("primary_button_label", fallback.primaryButtonLabel),
            tvAppPackage = cleanStr("tv_app_package", fallback.tvAppPackage),
            showCommonAppsSection = obj.optBoolean("show_common_apps_section", fallback.showCommonAppsSection),
            commonApps = commonApps,
            licensedExtraApps = extras,
            bannerTitle = clearableStr("banner_title", fallback.bannerTitle),
            bannerSubtitle = clearableStr("banner_subtitle", fallback.bannerSubtitle),
            showHeroText = showHeroText,
            supportContact = safeSupport,
            bannerImageUrl = resolvedBannerImageUrl,
            heroBanners = heroBanners,
            promoBannerImageUrl = if (serverBaseUrl.isBlank()) rawPromoBannerUrl.takeIf { it != "null" }.orEmpty()
            else resolveAssetUrl(rawPromoBannerUrl, serverBaseUrl),
            logoUrl = if (serverBaseUrl.isBlank()) rawLogoUrl.takeIf { it != "null" }.orEmpty()
            else resolveAssetUrl(rawLogoUrl, serverBaseUrl),
            backgroundUrl = if (serverBaseUrl.isBlank()) rawBgUrl.takeIf { it != "null" }.orEmpty()
            else resolveAssetUrl(rawBgUrl, serverBaseUrl),
            primaryColorHex = primaryColor,
            accentColorHex = accentColor,
            backgroundColorHex = bgColor,
            autoOpenTvOnStart = autoOpenTvOnStart,
            autoOpenTvDelaySec = autoOpenTvDelaySec,
            announcement = announcement,
            updatedAtEpochMs = obj.optLong("updated_at_epoch_ms", nowEpochMs)
        )
    }

    /**
     * Faz parsing completo da resposta de `GET /api/v1/device/config` ou `POST /api/v1/device/enroll`.
     * Suporta envelope `{ "success": true, "data": { ... } }` ou objeto direto.
     */
    fun parseRemoteConfigResponse(
        rawJson: String,
        serverBaseUrl: String,
        fallbackProfile: WhiteLabelProfile = WhiteLabelProfile(),
        nowEpochMs: Long = System.currentTimeMillis()
    ): RemoteConfigBundle {
        val root = JSONObject(rawJson)
        val data = root.optJSONObject("data") ?: root
        val deviceId = data.optString("device_id", "").trim()

        val profileObj = data.optJSONObject("launcher_profile")
        var profile = if (profileObj != null) {
            parseProfileObject(profileObj, serverBaseUrl, fallbackProfile, nowEpochMs)
        } else {
            fallbackProfile
        }

        // Suporte defensivo a layout.announcement também no root de data (caso não esteja em launcher_profile)
        val profileHasLayoutAnnouncement = profileObj?.let { p ->
            val pLayout = p.optJSONObject("layout") ?: p.optJSONObject("layout_json")
            p.has("announcement") || (pLayout?.has("announcement") == true)
        } ?: false
        if (!profileHasLayoutAnnouncement) {
            val dataLayout = data.optJSONObject("layout")
                ?: data.optJSONObject("layout_json")
                ?: data.optString("layout_json", "").trim().takeIf { it.startsWith("{") && it.endsWith("}") }?.let {
                    try { JSONObject(it) } catch (_: Exception) { null }
                }
            val dataAnnouncement = when {
                dataLayout != null && dataLayout.has("announcement") ->
                    if (dataLayout.isNull("announcement")) "" else dataLayout.optString("announcement", "").trim()
                        .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
                data.has("announcement") ->
                    if (data.isNull("announcement")) "" else data.optString("announcement", "").trim()
                        .takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
                else -> null
            }
            if (dataAnnouncement != null) {
                profile = profile.copy(announcement = dataAnnouncement)
            }
        }

        // Mescla assigned_apps (quando vindo do /device/enroll)
        val assignedArr = data.optJSONArray("assigned_apps")
        if (assignedArr != null) {
            val extras = mutableListOf<LicensedExtraApp>()
            for (i in 0 until assignedArr.length()) {
                val item = assignedArr.optJSONObject(i) ?: continue
                val pkg = item.optString("package_name", "").trim()
                val role = item.optString("role", "")
                if (pkg.isEmpty()) continue
                if (role == "PRIMARY_TV") {
                    profile = profile.copy(tvAppPackage = pkg)
                } else {
                    extras.add(
                        LicensedExtraApp(
                            packageName = pkg,
                            displayName = item.optString("name", pkg).ifBlank { pkg },
                            vpnAuthorized = item.optBoolean("vpn_authorized", false)
                        )
                    )
                }
            }
            if (extras.isNotEmpty()) {
                profile = profile.copy(licensedExtraApps = extras)
            }
        }

        val vpnPolicy = data.optJSONObject("vpn_policy")?.let { parseVpnPolicy(it, deviceId, nowEpochMs) }

        val servers = buildList {
            val arr = data.optJSONArray("vpn_servers")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val s = arr.optJSONObject(i) ?: continue
                    val host = s.optString("endpoint_host", "").trim()
                    val pubKey = s.optString("public_key", "").trim()
                    if (host.isEmpty() || pubKey.isEmpty()) continue
                    val health = runCatching {
                        VpnServerHealth.valueOf(s.optString("health_status", "HEALTHY").uppercase())
                    }.getOrDefault(VpnServerHealth.HEALTHY)
                    add(
                        VpnServerProfile(
                            id = s.optString("id", "srv-$i"),
                            name = s.optString("name", "BR-$i"),
                            region = s.optString("region", "BR"),
                            city = s.optString("city", "Sao Paulo"),
                            endpointHost = host,
                            wgPort = s.optInt("wg_port", 51820),
                            publicKey = pubKey,
                            priority = s.optInt("priority", 10),
                            healthStatus = health,
                            latencyMs = s.optInt("latency_ms", 25)
                        )
                    )
                }
            }
        }

        val license = data.optJSONObject("license")?.let { parseLicense(it, deviceId, nowEpochMs) }

        val updates = buildList {
            val arr = data.optJSONArray("updates")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val u = arr.optJSONObject(i) ?: continue
                    val pkg = u.optString("package_name", "").trim()
                    val rawUrl = u.optString("direct_download_url", "").trim()
                    val resolvedUrl = resolveAssetUrl(rawUrl, serverBaseUrl)
                    if (pkg.isEmpty() || resolvedUrl.isEmpty()) continue
                    add(
                        AvailableUpdate(
                            updateJobId = u.optString("update_job_id", ""),
                            applicationId = u.optString("application_id", ""),
                            packageName = pkg,
                            versionCode = u.optInt("version_code", 0),
                            versionName = u.optString("version_name", ""),
                            fileSha256 = u.optString("file_sha256", "").trim().lowercase(),
                            certSha256 = u.optString("cert_sha256", "").trim().lowercase(),
                            directDownloadUrl = resolvedUrl,
                            // Regra inegociável: updates NUNCA passam pela VPN!
                            downloadViaVpn = false,
                            expiresAtIso = u.optString("expires_at", ""),
                            minApiLevel = u.optInt("min_api_level", 21)
                        )
                    )
                }
            }
        }

        val cleanerPolicyObj = data.optJSONObject("cleaner_policy")
            ?: data.optJSONObject("on_device_cleaner_policy")
        val cleanerPolicy = cleanerPolicyObj?.let { CleanerPolicyConfig.fromJson(it) }

        val commercialV3 = CommercialV3Parser.parseFromConfigData(
            data = data,
            profileObj = profileObj,
            serverBaseUrl = serverBaseUrl
        )

        val shieldV5 = parseShieldV5Config(
            data.optJSONObject("shield_v5") ?: data.optJSONObject("shield_config")
        )

        return RemoteConfigBundle(
            deviceId = deviceId,
            profile = profile,
            vpnPolicy = vpnPolicy,
            vpnServers = servers,
            license = license,
            availableUpdates = updates,
            cleanerPolicy = cleanerPolicy,
            commercialV3 = commercialV3,
            shieldV5 = shieldV5
        )
    }

    fun parseShieldV5Config(obj: JSONObject?): ShieldV5Config? {
        if (obj == null) return null
        val qArr = obj.optJSONArray("quarantined_packages")
        val qPkgs = buildList {
            if (qArr != null) {
                for (i in 0 until qArr.length()) {
                    val p = qArr.optString(i, "").trim()
                    if (p.isNotEmpty() && !contains(p)) add(p)
                }
            }
        }
        val ipv4 = obj.optString("dns_shield_ipv4", "10.90.1.1").trim()
            .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) } ?: "10.90.1.1"
        return ShieldV5Config(
            quarantineEnabled = obj.optBoolean("quarantine_enabled", false),
            quarantinedPackages = qPkgs,
            autoBlockKnownRisk = obj.optBoolean("auto_block_known_risk", true),
            dnsShieldEnabled = obj.optBoolean("dns_shield_enabled", false),
            dnsShieldIpv4 = ipv4,
            dnsShieldServerReady = obj.optBoolean("dns_shield_server_ready", false),
            tvAppSelfHealCacheOnly = obj.optBoolean("tv_app_self_heal_cache_only", true),
            remoteAssistEnabled = obj.optBoolean("remote_assist_enabled", true)
        )
    }

    private fun parseVpnPolicy(obj: JSONObject, fallbackDeviceId: String, nowEpochMs: Long): SignedVpnPolicy? {
        val endpointsArr = obj.optJSONArray("allowed_endpoints")
        val endpoints = buildList {
            if (endpointsArr != null) {
                for (i in 0 until endpointsArr.length()) {
                    val ep = endpointsArr.optString(i, "").trim()
                    if (ep.isNotEmpty()) add(ep)
                }
            }
        }

        fun extractTrustedCerts(src: JSONObject?): List<String> {
            val arr = src?.optJSONArray("trusted_cert_sha256s") ?: return emptyList()
            return buildList {
                for (k in 0 until arr.length()) {
                    val c = arr.optString(k, "").trim()
                    if (c.isNotEmpty() && !c.equals("null", ignoreCase = true)) add(c)
                }
            }
        }
        val policyLevelPkg = obj.optString("package_name", "").trim()
        val policyLevelTrustedCerts = (
            extractTrustedCerts(obj) + extractTrustedCerts(obj.optJSONObject("diagnostic_profile"))
            ).distinct()

        val allowedAppsArr = obj.optJSONArray("allowed_apps")
        val allowedApps: List<AuthorizedTvApp> = if (allowedAppsArr != null && allowedAppsArr.length() > 0) {
            buildList {
                for (i in 0 until allowedAppsArr.length()) {
                    val item = allowedAppsArr.optJSONObject(i) ?: continue
                    val pkg = item.optString("package_name", "").trim()
                    if (pkg.isEmpty() || ProtectedAppsPolicy.isProtected(pkg)) continue
                    val diagArr = item.optJSONArray("diagnostic_endpoints")
                    val diagEndpoints = buildList {
                        if (diagArr != null) {
                            for (j in 0 until diagArr.length()) {
                                val dep = diagArr.optString(j, "").trim()
                                if (dep.isNotEmpty()) add(dep)
                            }
                        }
                    }
                    val itemTrusted = extractTrustedCerts(item)
                    val appliesPolicyLevelTrusted =
                        (policyLevelPkg.isNotEmpty() && pkg.equals(policyLevelPkg, ignoreCase = true)) ||
                            allowedAppsArr.length() == 1
                    val combinedTrusted = buildList {
                        addAll(itemTrusted)
                        if (appliesPolicyLevelTrusted) addAll(policyLevelTrustedCerts)
                    }.distinct()
                    add(
                        AuthorizedTvApp(
                            packageName = pkg,
                            expectedCertSha256 = item.optString("expected_cert_sha256", "")
                                .ifBlank { item.optString("cert_sha256", "") },
                            displayName = item.optString("display_name", pkg).ifBlank { pkg },
                            vpnAuthorized = item.optBoolean("vpn_authorized", true),
                            isPrimaryTv = item.optBoolean("is_primary_tv", true),
                            diagnosticEndpoints = diagEndpoints,
                            trustedCertSha256s = combinedTrusted
                        )
                    )
                }
            }
        } else {
            val pkg = obj.optString("package_name", "").trim()
            if (pkg.isEmpty() || ProtectedAppsPolicy.isProtected(pkg)) {
                emptyList()
            } else {
                val diagProfile = obj.optJSONObject("diagnostic_profile")
                val diagArr = diagProfile?.optJSONArray("diagnostic_endpoints")
                val diagEndpoints = buildList {
                    if (diagArr != null) {
                        for (j in 0 until diagArr.length()) {
                            val dep = diagArr.optString(j, "").trim()
                            if (dep.isNotEmpty()) add(dep)
                        }
                    }
                }
                listOf(
                    AuthorizedTvApp(
                        packageName = pkg,
                        expectedCertSha256 = obj.optString("cert_sha256", ""),
                        displayName = pkg,
                        vpnAuthorized = obj.optBoolean("enabled", true),
                        isPrimaryTv = diagProfile?.optBoolean("is_primary_tv", true) ?: true,
                        diagnosticEndpoints = diagEndpoints,
                        trustedCertSha256s = policyLevelTrustedCerts
                    )
                )
            }
        }

        if (allowedApps.isEmpty()) return null

        val policyId = obj.optString("policy_id", "").trim().ifEmpty { obj.optString("id", "").trim() }
        val issuedAt = obj.optLong("issued_at_epoch_ms", 0L).takeIf { it > 0L }
            ?: parseIsoEpochMs(obj.optString("updated_at", ""), nowEpochMs - 60_000L)
        val validUntil = obj.optLong("valid_until_epoch_ms", 0L).takeIf { it > 0L }
            ?: parseIsoEpochMs(obj.optString("valid_until", ""), nowEpochMs + 24 * 3600_000L)
        val revoked = if (obj.has("revoked")) {
            obj.optBoolean("revoked", false)
        } else {
            !obj.optBoolean("enabled", true)
        }

        return SignedVpnPolicy(
            policyId = policyId,
            policyVersion = obj.optInt("policy_version", 1),
            deviceId = obj.optString("device_id", fallbackDeviceId).ifBlank { fallbackDeviceId },
            tenantId = obj.optString("tenant_id", ""),
            mode = obj.optString("mode", SignedVpnPolicy.REQUIRED_POLICY_MODE),
            allowedApps = allowedApps,
            allowedEndpoints = endpoints,
            issuedAtEpochMs = issuedAt,
            validUntilEpochMs = validUntil,
            policySignature = obj.optString("policy_signature", ""),
            revoked = revoked
        )
    }

    private fun parseLicense(obj: JSONObject, fallbackDeviceId: String, nowEpochMs: Long): LicenseSnapshot {
        val status = runCatching {
            LicenseStatus.valueOf(obj.optString("status", "ACTIVE").uppercase())
        }.getOrDefault(LicenseStatus.SUSPENDED)

        val startsAt = parseIsoEpochMs(obj.optString("starts_at", ""), nowEpochMs - 60_000L)
        val expiresAtRaw = obj.optString("expires_at", "")
        val expiresAt = if (expiresAtRaw.isBlank() || expiresAtRaw.equals("null", ignoreCase = true)) {
            Long.MAX_VALUE / 2
        } else {
            parseIsoEpochMs(expiresAtRaw, nowEpochMs)
        }

        return LicenseSnapshot(
            licenseId = obj.optString("id", ""),
            deviceId = obj.optString("device_id", fallbackDeviceId).ifBlank { fallbackDeviceId },
            status = status,
            startsAtEpochMs = startsAt,
            expiresAtEpochMs = expiresAt,
            offlineGraceHours = obj.optInt("offline_grace_hours", 72),
            lastVerifiedOnlineEpochMs = nowEpochMs
        )
    }
}
