package com.newlauncher.firevpn.core

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.UserManager
import com.newlauncher.firevpn.BuildConfig
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import com.newlauncher.smartvpn.tunnel.WireGuardKeyPairDto
import org.json.JSONArray
import java.security.SecureRandom

/**
 * Armazenamento persistente Direct-Boot-safe do NewLauncher Fire VPN v1.0.0.
 * Guarda credenciais de ativação, chaves WireGuard, segredos HMAC, modo VPN,
 * preferência de boot, Escudo DNS, cache offline do último `/device/config` e nonces anti-replay.
 */
class FireVpnStore(context: Context) : FireVpnNonceReplayStore {

    private val appContext = context.applicationContext

    private fun isUserUnlocked(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return true
        return try {
            val um = appContext.getSystemService(Context.USER_SERVICE) as? UserManager
            um?.isUserUnlocked ?: true
        } catch (_: Exception) {
            false
        }
    }

    private fun prefs(): SharedPreferences? {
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

    private fun putBoth(block: SharedPreferences.Editor.() -> Unit) {
        prefs()?.edit()?.apply(block)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.apply(block)?.apply()
        }
    }

    fun getServerUrl(): String {
        val saved = prefs()?.getString(KEY_SERVER_URL, "")?.trim().orEmpty()
        return saved.ifEmpty { BuildConfig.DEFAULT_SERVER_URL }.removeSuffix("/")
    }

    fun setServerUrl(url: String) {
        val cleaned = url.trim().removeSuffix("/")
        if (cleaned.isEmpty()) return
        putBoth { putString(KEY_SERVER_URL, cleaned) }
    }

    fun getDeviceId(): String = prefs()?.getString(KEY_DEVICE_ID, "").orEmpty()
    fun getTenantId(): String = prefs()?.getString(KEY_TENANT_ID, "").orEmpty()
    fun getDeviceToken(): String = prefs()?.getString(KEY_DEVICE_TOKEN, "").orEmpty()
    fun isEnrolled(): Boolean = getDeviceId().isNotBlank() && getDeviceToken().isNotBlank()

    fun saveEnrollmentCredentials(serverUrl: String, deviceId: String, tenantId: String, deviceToken: String) {
        setServerUrl(serverUrl)
        prefs()?.edit()
            ?.putString(KEY_DEVICE_ID, deviceId)
            ?.putString(KEY_TENANT_ID, tenantId)
            ?.putString(KEY_DEVICE_TOKEN, deviceToken)
            ?.putBoolean(KEY_PROTECTION_ENABLED, true)
            ?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()
                ?.putString(KEY_DEVICE_ID, deviceId)
                ?.putString(KEY_TENANT_ID, tenantId)
                ?.putBoolean(KEY_PROTECTION_ENABLED, true)
                ?.apply()
        }
    }

    fun updateTenantIdIfPresent(tenantId: String?) {
        val cleaned = tenantId?.trim().orEmpty()
        if (cleaned.isEmpty()) return
        putBoth { putString(KEY_TENANT_ID, cleaned) }
    }

    fun clearAllForUnlink() {
        prefs()?.edit()?.clear()?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.clear()?.apply()
        }
    }

    fun getOrCreateWireGuardKeyPair(): WireGuardKeyPairDto {
        val p = prefs()
        val priv = p?.getString(KEY_WG_PRIVATE_KEY, "").orEmpty()
        val pub = p?.getString(KEY_WG_PUBLIC_KEY, "").orEmpty()
        if (priv.isNotBlank() && pub.isNotBlank()) {
            return WireGuardKeyPairDto(priv, pub)
        }
        val generated = WireGuardKeyGenerator.generate()
        p?.edit()
            ?.putString(KEY_WG_PRIVATE_KEY, generated.privateKeyBase64)
            ?.putString(KEY_WG_PUBLIC_KEY, generated.publicKeyBase64)
            ?.apply()
        return generated
    }

    fun getOrCreateDeviceIdentityPublicKey(): String {
        val p = prefs()
        val existing = p?.getString(KEY_DEVICE_PUB_KEY, "").orEmpty()
        if (existing.length >= 32) return existing
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        val hex = bytes.joinToString("") { "%02x".format(it) }
        p?.edit()?.putString(KEY_DEVICE_PUB_KEY, hex)?.apply()
        return hex
    }

    fun getPolicyHmacSecret(): ByteArray =
        prefs()?.getString(KEY_POLICY_SECRET, "").orEmpty().toByteArray(Charsets.UTF_8)

    fun getCommandHmacSecret(): ByteArray =
        prefs()?.getString(KEY_COMMAND_SECRET, "").orEmpty().toByteArray(Charsets.UTF_8)

    fun saveHmacSecrets(policySecret: String?, commandSecret: String?) {
        val editor = prefs()?.edit() ?: return
        if (!policySecret.isNullOrBlank()) editor.putString(KEY_POLICY_SECRET, policySecret.trim())
        if (!commandSecret.isNullOrBlank()) editor.putString(KEY_COMMAND_SECRET, commandSecret.trim())
        editor.apply()
    }

    fun getVpnMode(): FireVpnMode {
        val raw = prefs()?.getString(KEY_VPN_MODE, null)
            ?: deviceProtectedPrefs()?.getString(KEY_VPN_MODE, null)
        return FireVpnMode.fromWire(raw, FireVpnMode.AUTO_ON_BLOCK)
    }

    fun setVpnMode(mode: FireVpnMode) {
        putBoth { putString(KEY_VPN_MODE, mode.name) }
    }

    fun isProtectionEnabled(): Boolean {
        val p = prefs()
        if (p != null && p.contains(KEY_PROTECTION_ENABLED)) return p.getBoolean(KEY_PROTECTION_ENABLED, true)
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_PROTECTION_ENABLED)) return dp.getBoolean(KEY_PROTECTION_ENABLED, true)
        return true
    }

    fun setProtectionEnabled(enabled: Boolean) {
        putBoth { putBoolean(KEY_PROTECTION_ENABLED, enabled) }
    }

    fun isAutoStartOnBoot(): Boolean {
        val p = prefs()
        if (p != null && p.contains(KEY_AUTO_START_BOOT)) return p.getBoolean(KEY_AUTO_START_BOOT, true)
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_AUTO_START_BOOT)) return dp.getBoolean(KEY_AUTO_START_BOOT, true)
        return true
    }

    fun setAutoStartOnBoot(enabled: Boolean) {
        putBoth { putBoolean(KEY_AUTO_START_BOOT, enabled) }
    }

    fun isDnsShieldEnabled(): Boolean {
        val p = prefs()
        if (p != null && p.contains(KEY_DNS_SHIELD_ENABLED)) return p.getBoolean(KEY_DNS_SHIELD_ENABLED, false)
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_DNS_SHIELD_ENABLED)) return dp.getBoolean(KEY_DNS_SHIELD_ENABLED, false)
        return false
    }

    fun setDnsShieldEnabled(enabled: Boolean) {
        putBoth { putBoolean(KEY_DNS_SHIELD_ENABLED, enabled) }
    }

    fun isDnsShieldActive(): Boolean = prefs()?.getBoolean(KEY_DNS_SHIELD_ACTIVE, false) ?: false

    fun setDnsShieldActive(active: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_DNS_SHIELD_ACTIVE, active)?.apply()
    }

    fun saveLastRawConfig(rawJson: String) {
        prefs()?.edit()?.putString(KEY_LAST_CONFIG_JSON, rawJson)?.apply()
    }

    fun loadLastRawConfig(): String? = prefs()?.getString(KEY_LAST_CONFIG_JSON, null)

    fun saveLastServerEpochMs(epochMs: Long) {
        if (epochMs < BuildConfig.MIN_VALID_EPOCH_MS) return
        putBoth { putLong(KEY_LAST_SERVER_EPOCH_MS, epochMs) }
    }

    fun getLastServerEpochMs(): Long {
        val saved = prefs()?.getLong(KEY_LAST_SERVER_EPOCH_MS, 0L)
            ?: deviceProtectedPrefs()?.getLong(KEY_LAST_SERVER_EPOCH_MS, 0L)
            ?: 0L
        return if (saved >= BuildConfig.MIN_VALID_EPOCH_MS) saved else 0L
    }

    fun saveSupportBanner(message: String) {
        putBoth { putString(KEY_SUPPORT_BANNER, message.trim()) }
    }

    fun getSupportBanner(): String =
        prefs()?.getString(KEY_SUPPORT_BANNER, "").orEmpty()

    fun saveLockState(locked: Boolean, message: String) {
        putBoth {
            putBoolean(KEY_LOCKED, locked)
            putString(KEY_LOCK_MESSAGE, message.trim())
        }
    }

    fun isLocked(): Boolean =
        prefs()?.getBoolean(KEY_LOCKED, false)
            ?: deviceProtectedPrefs()?.getBoolean(KEY_LOCKED, false)
            ?: false

    fun getLockMessage(): String = prefs()?.getString(KEY_LOCK_MESSAGE, "").orEmpty()

    @Synchronized
    override fun hasConsumed(nonce: String): Boolean = loadNonces().contains(nonce)

    @Synchronized
    override fun markConsumed(nonce: String) {
        val set = LinkedHashSet(loadNonces())
        set.add(nonce)
        while (set.size > 200) {
            set.remove(set.first())
        }
        val arr = JSONArray()
        set.forEach { arr.put(it) }
        prefs()?.edit()?.putString(KEY_CONSUMED_NONCES, arr.toString())?.apply()
    }

    private fun loadNonces(): List<String> {
        val raw = prefs()?.getString(KEY_CONSUMED_NONCES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i, "").trim()
                    if (v.isNotEmpty()) add(v)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    companion object {
        private const val PREFS_NAME = "newlauncher_firevpn_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_TENANT_ID = "tenant_id"
        private const val KEY_DEVICE_TOKEN = "device_token"
        private const val KEY_WG_PRIVATE_KEY = "wg_private_key"
        private const val KEY_WG_PUBLIC_KEY = "wg_public_key"
        private const val KEY_DEVICE_PUB_KEY = "device_public_key"
        private const val KEY_POLICY_SECRET = "policy_hmac_secret"
        private const val KEY_COMMAND_SECRET = "command_hmac_secret"
        private const val KEY_VPN_MODE = "vpn_operation_mode"
        private const val KEY_PROTECTION_ENABLED = "protection_enabled"
        private const val KEY_AUTO_START_BOOT = "auto_start_on_boot"
        private const val KEY_DNS_SHIELD_ENABLED = "dns_shield_enabled"
        private const val KEY_DNS_SHIELD_ACTIVE = "dns_shield_active"
        private const val KEY_LAST_CONFIG_JSON = "last_raw_config_json"
        private const val KEY_LAST_SERVER_EPOCH_MS = "last_server_epoch_ms"
        private const val KEY_SUPPORT_BANNER = "support_banner"
        private const val KEY_LOCKED = "locked"
        private const val KEY_LOCK_MESSAGE = "lock_message"
        private const val KEY_CONSUMED_NONCES = "consumed_command_nonces"
    }
}
