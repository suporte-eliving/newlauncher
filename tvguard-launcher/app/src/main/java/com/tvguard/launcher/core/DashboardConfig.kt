package com.tvguard.launcher.core

import org.json.JSONArray
import org.json.JSONObject

data class DashboardConfig(
    val brandName: String = DEFAULT_BRAND_NAME,
    val tvPackage: String = DEFAULT_TV_PACKAGE,
    val tvTitle: String = DEFAULT_TV_TITLE,
    val tvSubtitle: String = DEFAULT_TV_SUBTITLE,
    val tvButtonLabel: String = DEFAULT_TV_BUTTON,
    val tvImageUrl: String = "",
    val tvImageOnly: Boolean = false,
    val adTag: String = DEFAULT_AD_TAG,
    val adTitle: String = DEFAULT_AD_TITLE,
    val adSubtitle: String = DEFAULT_AD_SUBTITLE,
    val adImageUrl: String = "",
    val adImageOnly: Boolean = false,
    val adTargetPackage: String = "",
    val includeDefaultYoutube: Boolean = true,
    val frontAppPackages: List<String> = emptyList(),
    val supportContact: String = "",
    val remoteConfigUrl: String = ""
) {
    companion object {
        const val DEFAULT_BRAND_NAME = "TVGuard"
        const val DEFAULT_TV_PACKAGE = "com.global.unitviptv"
        const val DEFAULT_TV_TITLE = "TV"
        const val DEFAULT_TV_SUBTITLE = "Conexão Estável"
        const val DEFAULT_TV_BUTTON = "Abrir TV"
        const val DEFAULT_AD_TAG = "OFERTA ESPECIAL"
        const val DEFAULT_AD_TITLE = "INDIQUE E GANHE"
        const val DEFAULT_AD_SUBTITLE = "Traga um amigo e ganhe 1 mês grátis · Fale no WhatsApp"
    }
}

object ConfigParser {

    fun isSafeRemoteUrl(url: String?): Boolean {
        val trimmed = url?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        return trimmed.startsWith("https://", ignoreCase = true)
    }

    fun isSafeImageSource(source: String?): Boolean {
        val trimmed = source?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        if (trimmed.startsWith("https://", ignoreCase = true)) return true
        if (trimmed.startsWith("file://", ignoreCase = true)) return true
        if (trimmed.startsWith("/")) return true
        return false
    }

    fun toJson(config: DashboardConfig): String {
        val obj = JSONObject()
        obj.put("brand_name", config.brandName)
        obj.put("tv_package", config.tvPackage)
        obj.put("tv_title", config.tvTitle)
        obj.put("tv_subtitle", config.tvSubtitle)
        obj.put("tv_button_label", config.tvButtonLabel)
        obj.put("tv_image_url", config.tvImageUrl)
        obj.put("tv_image_only", config.tvImageOnly)
        obj.put("ad_tag", config.adTag)
        obj.put("ad_title", config.adTitle)
        obj.put("ad_subtitle", config.adSubtitle)
        obj.put("ad_image_url", config.adImageUrl)
        obj.put("ad_image_only", config.adImageOnly)
        obj.put("ad_target_package", config.adTargetPackage)
        obj.put("include_default_youtube", config.includeDefaultYoutube)
        obj.put("front_apps", JSONArray(config.frontAppPackages))
        obj.put("support_contact", config.supportContact)
        obj.put("remote_config_url", config.remoteConfigUrl)
        return obj.toString()
    }

    /**
     * Faz merge retrocompatível de um JSON remoto (formato plano ou formato com objeto ui_config/promo_slides)
     * sobre a configuração base atual. Campos ausentes ou inválidos mantêm o valor base.
     */
    fun mergeRemoteJson(base: DashboardConfig, rawJson: String): DashboardConfig {
        val root = JSONObject(rawJson)
        val ui = root.optJSONObject("ui_config") ?: root

        fun str(vararg keys: String): String? {
            for (k in keys) {
                val fromUi = ui.optString(k, "").trim()
                if (fromUi.isNotEmpty() && fromUi != "null") return fromUi
                val fromRoot = root.optString(k, "").trim()
                if (fromRoot.isNotEmpty() && fromRoot != "null") return fromRoot
            }
            return null
        }

        fun bool(defaultVal: Boolean, vararg keys: String): Boolean {
            for (k in keys) {
                if (ui.has(k)) return ui.optBoolean(k, defaultVal)
                if (root.has(k)) return root.optBoolean(k, defaultVal)
            }
            return defaultVal
        }

        val firstSlide = ui.optJSONArray("promo_slides")?.optJSONObject(0)

        val tvImgCandidate = str("tv_image_url", "tv_card_image_url")
        val tvImageUrl = when {
            tvImgCandidate == null -> base.tvImageUrl
            isSafeImageSource(tvImgCandidate) -> tvImgCandidate
            else -> base.tvImageUrl
        }

        val adImgCandidate = str("ad_image_url")
            ?: firstSlide?.optString("image_url", "")?.trim()?.takeIf { it.isNotEmpty() }
        val adImageUrl = when {
            adImgCandidate == null -> base.adImageUrl
            isSafeImageSource(adImgCandidate) -> adImgCandidate
            else -> base.adImageUrl
        }

        val frontAppsArray = ui.optJSONArray("front_apps") ?: root.optJSONArray("front_apps")
        val parsedFrontApps = if (frontAppsArray != null) {
            buildList {
                for (i in 0 until frontAppsArray.length()) {
                    val pkg = frontAppsArray.optString(i, "").trim()
                    if (pkg.isNotEmpty() && !contains(pkg)) add(pkg)
                }
            }
        } else {
            base.frontAppPackages
        }

        val adTarget = str("ad_target_package")
            ?: firstSlide?.optString("target_package", "")?.trim()?.takeIf { it.isNotEmpty() }
            ?: base.adTargetPackage

        return base.copy(
            brandName = str("brand_name") ?: base.brandName,
            tvPackage = str("tv_package", "tv_target_package") ?: base.tvPackage,
            tvTitle = str("tv_title", "tv_card_title") ?: base.tvTitle,
            tvSubtitle = str("tv_subtitle", "tv_card_subtitle") ?: base.tvSubtitle,
            tvButtonLabel = str("tv_button_label") ?: base.tvButtonLabel,
            tvImageUrl = tvImageUrl,
            tvImageOnly = bool(base.tvImageOnly, "tv_image_only"),
            adTag = str("ad_tag")
                ?: firstSlide?.optString("badge", "")?.trim()?.takeIf { it.isNotEmpty() }
                ?: base.adTag,
            adTitle = str("ad_title")
                ?: firstSlide?.optString("title", "")?.trim()?.takeIf { it.isNotEmpty() }
                ?: base.adTitle,
            adSubtitle = str("ad_subtitle")
                ?: firstSlide?.optString("desc", "")?.trim()?.takeIf { it.isNotEmpty() }
                ?: base.adSubtitle,
            adImageUrl = adImageUrl,
            adImageOnly = bool(base.adImageOnly, "ad_image_only"),
            adTargetPackage = adTarget,
            includeDefaultYoutube = bool(base.includeDefaultYoutube, "include_default_youtube"),
            frontAppPackages = parsedFrontApps,
            supportContact = str("support_contact", "operator_phone") ?: base.supportContact
        )
    }
}
