package com.tvguard.launcher.system

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.UserManager
import com.tvguard.launcher.core.DashboardConfig
import org.json.JSONArray

/**
 * Armazenamento de configuração 100% compatível com Direct Boot (API 24+):
 * se o usuário ainda estiver bloqueado no boot, lê do Device-Protected Storage
 * sem jamais lançar IllegalStateException; após o unlock, lê/salva no storage normal
 * e espelha no Device-Protected Storage para manter consistência imediata no boot.
 */
class ConfigStore(context: Context) {

    private val appContext: Context = context.applicationContext

    private fun isUserUnlocked(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return true
        return try {
            val um = appContext.getSystemService(Context.USER_SERVICE) as? UserManager
            um?.isUserUnlocked ?: true
        } catch (_: Exception) {
            false
        }
    }

    private fun activePrefs(): SharedPreferences? {
        return try {
            if (isUserUnlocked()) {
                appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                appContext.createDeviceProtectedStorageContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            } else {
                appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun deviceProtectedPrefs(): SharedPreferences? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return null
        return try {
            appContext.createDeviceProtectedStorageContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        } catch (_: Exception) {
            null
        }
    }

    fun load(): DashboardConfig {
        val prefs = activePrefs() ?: return DashboardConfig()
        val frontJson = prefs.getString(KEY_FRONT_APPS, null)
        val frontList = parseStringList(frontJson)
        return DashboardConfig(
            brandName = prefs.getString(KEY_BRAND_NAME, DashboardConfig.DEFAULT_BRAND_NAME)
                ?.takeIf { it.isNotBlank() } ?: DashboardConfig.DEFAULT_BRAND_NAME,
            tvPackage = prefs.getString(KEY_TV_PACKAGE, DashboardConfig.DEFAULT_TV_PACKAGE)
                ?.takeIf { it.isNotBlank() } ?: DashboardConfig.DEFAULT_TV_PACKAGE,
            tvTitle = prefs.getString(KEY_TV_TITLE, DashboardConfig.DEFAULT_TV_TITLE)
                ?.takeIf { it.isNotBlank() } ?: DashboardConfig.DEFAULT_TV_TITLE,
            tvSubtitle = prefs.getString(KEY_TV_SUBTITLE, DashboardConfig.DEFAULT_TV_SUBTITLE)
                ?: DashboardConfig.DEFAULT_TV_SUBTITLE,
            tvButtonLabel = prefs.getString(KEY_TV_BUTTON, DashboardConfig.DEFAULT_TV_BUTTON)
                ?.takeIf { it.isNotBlank() } ?: DashboardConfig.DEFAULT_TV_BUTTON,
            tvImageUrl = prefs.getString(KEY_TV_IMAGE_URL, "").orEmpty(),
            tvImageOnly = prefs.getBoolean(KEY_TV_IMAGE_ONLY, false),
            adTag = prefs.getString(KEY_AD_TAG, DashboardConfig.DEFAULT_AD_TAG)
                ?: DashboardConfig.DEFAULT_AD_TAG,
            adTitle = prefs.getString(KEY_AD_TITLE, DashboardConfig.DEFAULT_AD_TITLE)
                ?: DashboardConfig.DEFAULT_AD_TITLE,
            adSubtitle = prefs.getString(KEY_AD_SUBTITLE, DashboardConfig.DEFAULT_AD_SUBTITLE)
                ?: DashboardConfig.DEFAULT_AD_SUBTITLE,
            adImageUrl = prefs.getString(KEY_AD_IMAGE_URL, "").orEmpty(),
            adImageOnly = prefs.getBoolean(KEY_AD_IMAGE_ONLY, false),
            adTargetPackage = prefs.getString(KEY_AD_TARGET_PACKAGE, "").orEmpty(),
            includeDefaultYoutube = prefs.getBoolean(KEY_INCLUDE_YOUTUBE, true),
            frontAppPackages = frontList,
            supportContact = prefs.getString(KEY_SUPPORT_CONTACT, "").orEmpty(),
            remoteConfigUrl = prefs.getString(KEY_REMOTE_CONFIG_URL, "").orEmpty()
        )
    }

    fun save(config: DashboardConfig) {
        activePrefs()?.let { writeTo(it, config) }
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.let { writeTo(it, config) }
        }
    }

    fun resetDefaults(): DashboardConfig {
        try {
            activePrefs()?.edit()?.clear()?.apply()
            deviceProtectedPrefs()?.edit()?.clear()?.apply()
        } catch (_: Exception) {
        }
        return DashboardConfig()
    }

    private fun writeTo(prefs: SharedPreferences, config: DashboardConfig) {
        val arr = JSONArray()
        config.frontAppPackages.forEach { arr.put(it) }
        prefs.edit()
            .putString(KEY_BRAND_NAME, config.brandName)
            .putString(KEY_TV_PACKAGE, config.tvPackage)
            .putString(KEY_TV_TITLE, config.tvTitle)
            .putString(KEY_TV_SUBTITLE, config.tvSubtitle)
            .putString(KEY_TV_BUTTON, config.tvButtonLabel)
            .putString(KEY_TV_IMAGE_URL, config.tvImageUrl)
            .putBoolean(KEY_TV_IMAGE_ONLY, config.tvImageOnly)
            .putString(KEY_AD_TAG, config.adTag)
            .putString(KEY_AD_TITLE, config.adTitle)
            .putString(KEY_AD_SUBTITLE, config.adSubtitle)
            .putString(KEY_AD_IMAGE_URL, config.adImageUrl)
            .putBoolean(KEY_AD_IMAGE_ONLY, config.adImageOnly)
            .putString(KEY_AD_TARGET_PACKAGE, config.adTargetPackage)
            .putBoolean(KEY_INCLUDE_YOUTUBE, config.includeDefaultYoutube)
            .putString(KEY_FRONT_APPS, arr.toString())
            .putString(KEY_SUPPORT_CONTACT, config.supportContact)
            .putString(KEY_REMOTE_CONFIG_URL, config.remoteConfigUrl)
            .apply()
    }

    private fun parseStringList(json: String?): List<String> {
        if (json.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(json)
            buildList {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i, "").trim()
                    if (v.isNotEmpty() && !contains(v)) add(v)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    companion object {
        private const val PREFS_NAME = "tvguard_launcher_prefs"
        private const val KEY_BRAND_NAME = "brand_name"
        private const val KEY_TV_PACKAGE = "tv_package"
        private const val KEY_TV_TITLE = "tv_title"
        private const val KEY_TV_SUBTITLE = "tv_subtitle"
        private const val KEY_TV_BUTTON = "tv_button"
        private const val KEY_TV_IMAGE_URL = "tv_image_url"
        private const val KEY_TV_IMAGE_ONLY = "tv_image_only"
        private const val KEY_AD_TAG = "ad_tag"
        private const val KEY_AD_TITLE = "ad_title"
        private const val KEY_AD_SUBTITLE = "ad_subtitle"
        private const val KEY_AD_IMAGE_URL = "ad_image_url"
        private const val KEY_AD_IMAGE_ONLY = "ad_image_only"
        private const val KEY_AD_TARGET_PACKAGE = "ad_target_package"
        private const val KEY_INCLUDE_YOUTUBE = "include_default_youtube"
        private const val KEY_FRONT_APPS = "front_apps_json"
        private const val KEY_SUPPORT_CONTACT = "support_contact"
        private const val KEY_REMOTE_CONFIG_URL = "remote_config_url"
    }
}
