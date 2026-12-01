package com.newlauncher.pix.data

import android.content.Context
import android.content.SharedPreferences
import com.newlauncher.pix.BuildConfig
import com.newlauncher.pix.core.BrazilianBanksCatalog
import org.json.JSONArray
import org.json.JSONObject

class PixPreferencesStore(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    companion object {
        const val PREFS_NAME = "newlauncher_pix_prefs"
        const val KEY_WEBHOOK_URL = "webhook_url"
        const val KEY_WEBHOOK_TOKEN = "webhook_token"
        const val KEY_ROLE = "role"
        const val KEY_LABEL = "label"
        const val KEY_PIX_KEY = "pix_key"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_MONITORING_ENABLED = "monitoring_enabled"
        const val KEY_UNIVERSAL_MODE = "universal_mode_enabled"
        const val KEY_DISABLED_BANKS = "disabled_bank_ids"
        const val KEY_RECENT_EVENTS = "recent_events_json"
        const val KEY_LISTENER_CONNECTED = "listener_connected"
        const val KEY_PENDING_AUTO_ACTIVATE = "pending_auto_activate"
        private const val MAX_RECENT_EVENTS = 30
    }

    fun registerListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        prefs.registerOnSharedPreferenceChangeListener(listener)
    }

    fun unregisterListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        prefs.unregisterOnSharedPreferenceChangeListener(listener)
    }

    fun getPairingConfig(): PairingConfig? {
        val url = prefs.getString(KEY_WEBHOOK_URL, "").orEmpty().trim()
        val token = prefs.getString(KEY_WEBHOOK_TOKEN, "").orEmpty().trim()
        if (url.isEmpty() || token.isEmpty()) return null
        val role = AccountRole.fromWire(prefs.getString(KEY_ROLE, AccountRole.PARTNER.wireValue))
        val label = prefs.getString(KEY_LABEL, "").orEmpty().trim().ifEmpty {
            if (role == AccountRole.MASTER) "NewLauncher Master" else "Revendedor NewLauncher"
        }
        val pixKey = prefs.getString(KEY_PIX_KEY, "").orEmpty().trim()
        return PairingConfig(
            webhookUrl = url,
            webhookToken = token,
            role = role,
            label = label,
            pixKey = pixKey,
        )
    }

    fun savePairingConfig(config: PairingConfig) {
        prefs.edit()
            .putString(KEY_WEBHOOK_URL, config.webhookUrl.trim())
            .putString(KEY_WEBHOOK_TOKEN, config.webhookToken.trim())
            .putString(KEY_ROLE, config.role.wireValue)
            .putString(KEY_LABEL, config.label.trim())
            .putString(KEY_PIX_KEY, config.pixKey.trim())
            .apply()
    }

    fun clearPairingConfig() {
        prefs.edit()
            .remove(KEY_WEBHOOK_URL)
            .remove(KEY_WEBHOOK_TOKEN)
            .remove(KEY_ROLE)
            .remove(KEY_LABEL)
            .remove(KEY_PIX_KEY)
            .putBoolean(KEY_MONITORING_ENABLED, false)
            .putBoolean(KEY_PENDING_AUTO_ACTIVATE, false)
            .apply()
    }

    fun getServerUrl(): String {
        return prefs.getString(KEY_SERVER_URL, BuildConfig.DEFAULT_SERVER_URL)
            .orEmpty()
            .trim()
            .ifEmpty { BuildConfig.DEFAULT_SERVER_URL }
    }

    fun setServerUrl(url: String) {
        val clean = url.trim().trimEnd('/').ifEmpty { BuildConfig.DEFAULT_SERVER_URL }
        prefs.edit().putString(KEY_SERVER_URL, clean).apply()
    }

    fun isMonitoringEnabled(): Boolean = prefs.getBoolean(KEY_MONITORING_ENABLED, false)

    fun setMonitoringEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_MONITORING_ENABLED, enabled).apply()
    }

    fun isListenerConnected(): Boolean = prefs.getBoolean(KEY_LISTENER_CONNECTED, false)

    fun setListenerConnected(connected: Boolean) {
        prefs.edit().putBoolean(KEY_LISTENER_CONNECTED, connected).apply()
    }

    fun isPendingAutoActivate(): Boolean = prefs.getBoolean(KEY_PENDING_AUTO_ACTIVATE, false)

    fun setPendingAutoActivate(pending: Boolean) {
        prefs.edit().putBoolean(KEY_PENDING_AUTO_ACTIVATE, pending).apply()
    }

    fun isUniversalModeEnabled(): Boolean = prefs.getBoolean(KEY_UNIVERSAL_MODE, true)

    fun setUniversalModeEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_UNIVERSAL_MODE, enabled).apply()
    }

    fun getDisabledBankIds(): Set<String> {
        return prefs.getStringSet(KEY_DISABLED_BANKS, emptySet())?.toSet() ?: emptySet()
    }

    fun getEnabledBankIds(): Set<String> {
        val disabled = getDisabledBankIds()
        return BrazilianBanksCatalog.ALL_BANK_IDS - disabled
    }

    fun setBankEnabled(bankId: String, enabled: Boolean) {
        val updated = getDisabledBankIds().toMutableSet()
        if (enabled) {
            updated.remove(bankId)
        } else {
            updated.add(bankId)
        }
        prefs.edit().putStringSet(KEY_DISABLED_BANKS, updated).apply()
    }

    fun enableAllBanks() {
        prefs.edit().remove(KEY_DISABLED_BANKS).apply()
    }

    fun getEnabledBanksCount(): Int = getEnabledBankIds().size

    @Synchronized
    fun getRecentEvents(): List<PixEventItem> {
        val raw = prefs.getString(KEY_RECENT_EVENTS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val amountVal = if (obj.has("amountBrl") && !obj.isNull("amountBrl")) {
                        obj.optDouble("amountBrl").takeIf { it.isFinite() && it > 0.0 }
                    } else {
                        null
                    }
                    add(
                        PixEventItem(
                            id = obj.optString("id"),
                            timestampMs = obj.optLong("timestampMs"),
                            bankName = obj.optString("bankName", "Banco"),
                            packageName = obj.optString("packageName", ""),
                            amountBrl = amountVal,
                            summary = obj.optString("summary", ""),
                            status = PixEventStatus.fromName(obj.optString("status")),
                            detail = obj.optString("detail", ""),
                        ),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun upsertRecentEvent(item: PixEventItem) {
        val current = getRecentEvents().toMutableList()
        val existingIdx = current.indexOfFirst { it.id == item.id }
        if (existingIdx >= 0) {
            current[existingIdx] = item
        } else {
            current.add(0, item)
        }
        val trimmed = current.sortedByDescending { it.timestampMs }.take(MAX_RECENT_EVENTS)
        val arr = JSONArray()
        for (ev in trimmed) {
            val obj = JSONObject()
                .put("id", ev.id)
                .put("timestampMs", ev.timestampMs)
                .put("bankName", ev.bankName)
                .put("packageName", ev.packageName)
                .put("summary", ev.summary)
                .put("status", ev.status.name)
                .put("detail", ev.detail)
            if (ev.amountBrl != null) {
                obj.put("amountBrl", ev.amountBrl)
            } else {
                obj.put("amountBrl", JSONObject.NULL)
            }
            arr.put(obj)
        }
        prefs.edit().putString(KEY_RECENT_EVENTS, arr.toString()).apply()
    }

    @Synchronized
    fun updateEventStatus(eventId: String, status: PixEventStatus, detail: String = "") {
        val current = getRecentEvents()
        val existing = current.firstOrNull { it.id == eventId } ?: return
        upsertRecentEvent(existing.copy(status = status, detail = detail.ifEmpty { existing.detail }))
    }

    fun clearRecentEvents() {
        prefs.edit().remove(KEY_RECENT_EVENTS).apply()
    }
}
