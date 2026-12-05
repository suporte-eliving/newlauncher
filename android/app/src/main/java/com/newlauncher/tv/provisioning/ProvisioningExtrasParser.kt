package com.newlauncher.tv.provisioning

import android.os.PersistableBundle
import com.newlauncher.tv.core.CommercialV3Parser
import org.json.JSONObject

data class QrProvisioningData(
    val serverUrl: String,
    val activationCode: String,
    val tenantSlug: String = "",
    val policyHmacSecret: String? = null,
    val commandHmacSecret: String? = null,
    val dnsShieldEnabled: Boolean? = null
) {
    fun hasActivationCode(): Boolean = activationCode.isNotBlank()

    fun toJsonString(): String {
        val obj = JSONObject()
            .put("server_url", serverUrl)
            .put("activation_code", activationCode)
            .put("tenant_slug", tenantSlug)
        if (!policyHmacSecret.isNullOrBlank()) obj.put("policy_hmac_secret", policyHmacSecret)
        if (!commandHmacSecret.isNullOrBlank()) obj.put("command_hmac_secret", commandHmacSecret)
        if (dnsShieldEnabled != null) obj.put("dns_shield_enabled", dnsShieldEnabled)
        return obj.toString()
    }
}

/**
 * Parser 100% puro JVM dos extras de Provisionamento QR Code Android Enterprise
 * (`EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE`).
 *
 * Extras suportados:
 * - `server_url` (alias `api_base_url`, fallback `defaultServerUrl`)
 * - `activation_code` (aliases `enrollment_token`, `code`)
 * - `tenant_slug`
 * - `policy_hmac_secret`, `command_hmac_secret`
 * - `dns_shield_enabled`
 */
object ProvisioningExtrasParser {

    fun fromMap(
        extras: Map<String, Any?>,
        defaultServerUrl: String
    ): QrProvisioningData {
        fun readStr(vararg keys: String): String {
            for (k in keys) {
                val raw = extras[k]?.toString()?.trim().orEmpty()
                if (raw.isNotEmpty() && !raw.equals("null", ignoreCase = true)) {
                    return raw
                }
            }
            return ""
        }

        fun readBoolOrNull(key: String): Boolean? {
            val raw = extras[key] ?: return null
            return when (raw) {
                is Boolean -> raw
                is Number -> raw.toInt() != 0
                is String -> when (raw.trim().lowercase()) {
                    "true", "1", "yes", "on" -> true
                    "false", "0", "no", "off" -> false
                    else -> null
                }
                else -> null
            }
        }

        val rawServer = readStr("server_url", "api_base_url")
        val normalizedServer = CommercialV3Parser.normalizeServerUrl(rawServer, defaultServerUrl)
        val rawCode = readStr("activation_code", "enrollment_token", "code")
        val normalizedCode = CommercialV3Parser.normalizeActivationCode(rawCode)
        val tenantSlug = readStr("tenant_slug").take(64)
        val policySecret = readStr("policy_hmac_secret").takeIf { it.isNotEmpty() }
        val commandSecret = readStr("command_hmac_secret").takeIf { it.isNotEmpty() }
        val dnsShield = readBoolOrNull("dns_shield_enabled")

        return QrProvisioningData(
            serverUrl = normalizedServer,
            activationCode = normalizedCode,
            tenantSlug = tenantSlug,
            policyHmacSecret = policySecret,
            commandHmacSecret = commandSecret,
            dnsShieldEnabled = dnsShield
        )
    }

    fun fromPersistableBundle(
        bundle: PersistableBundle?,
        defaultServerUrl: String
    ): QrProvisioningData? {
        if (bundle == null || bundle.isEmpty) return null
        val map = LinkedHashMap<String, Any?>()
        for (key in bundle.keySet()) {
            @Suppress("DEPRECATION")
            map[key] = bundle.get(key)
        }
        return fromMap(map, defaultServerUrl)
    }

    fun fromJsonString(rawJson: String?, defaultServerUrl: String): QrProvisioningData? {
        if (rawJson.isNullOrBlank()) return null
        return try {
            val obj = JSONObject(rawJson)
            val map = LinkedHashMap<String, Any?>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (!obj.isNull(k)) {
                    map[k] = obj.opt(k)
                }
            }
            fromMap(map, defaultServerUrl)
        } catch (_: Exception) {
            null
        }
    }
}
