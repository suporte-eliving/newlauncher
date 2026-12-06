package com.newlauncher.tv.system

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.UserManager
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import com.newlauncher.smartvpn.tunnel.WireGuardKeyPairDto
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.cleaner.CleanSummaryCache
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.core.CommercialV3Bundle
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.DeliveredAppCredentials
import com.newlauncher.tv.core.NonceReplayStore
import com.newlauncher.tv.core.PrimaryTvAppDownload
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/**
 * Armazenamento local Direct-Boot-safe das credenciais de provisionamento,
 * chaves WireGuard locais, cache offline-first do perfil White Label e nonces anti-replay.
 */
class DeviceCredentialsStore(context: Context) : NonceReplayStore {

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

    fun getServerUrl(): String {
        val saved = prefs()?.getString(KEY_SERVER_URL, "")?.trim().orEmpty()
        if (saved.isEmpty()) return BuildConfig.DEFAULT_SERVER_URL
        if (!isEnrolled() && (
                saved.equals("https://api.newlauncher.tv", ignoreCase = true) ||
                    saved.equals("https://newlauncher.d9v63q.easypanel.host", ignoreCase = true)
                )
        ) {
            return BuildConfig.DEFAULT_SERVER_URL
        }
        return saved
    }

    fun setServerUrl(url: String) {
        val cleaned = url.trim().removeSuffix("/")
        if (cleaned.isEmpty()) return
        prefs()?.edit()?.putString(KEY_SERVER_URL, cleaned)?.apply()
        if (isUserUnlocked()) deviceProtectedPrefs()?.edit()?.putString(KEY_SERVER_URL, cleaned)?.apply()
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
            ?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()
                ?.putString(KEY_DEVICE_ID, deviceId)
                ?.putString(KEY_TENANT_ID, tenantId)
                ?.apply()
        }
    }

    fun updateTenantIdIfPresent(tenantId: String?) {
        val cleaned = tenantId?.trim().orEmpty()
        if (cleaned.isEmpty()) return
        prefs()?.edit()?.putString(KEY_TENANT_ID, cleaned)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_TENANT_ID, cleaned)?.apply()
        }
    }

    fun clearEnrollmentAndRevoke() {
        prefs()?.edit()
            ?.remove(KEY_DEVICE_TOKEN)
            ?.remove(KEY_LAST_CONFIG_JSON)
            ?.apply()
    }

    fun getOrCreateWireGuardKeyPair(): WireGuardKeyPairDto {
        val p = prefs()
        val existingPriv = p?.getString(KEY_WG_PRIVATE_KEY, "").orEmpty()
        val existingPub = p?.getString(KEY_WG_PUBLIC_KEY, "").orEmpty()
        if (existingPriv.isNotBlank() && existingPub.isNotBlank()) {
            return WireGuardKeyPairDto(existingPriv, existingPub)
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

    fun getPolicyHmacSecret(): ByteArray {
        return prefs()?.getString(KEY_POLICY_SECRET, "").orEmpty().toByteArray(Charsets.UTF_8)
    }

    fun getCommandHmacSecret(): ByteArray {
        return prefs()?.getString(KEY_COMMAND_SECRET, "").orEmpty().toByteArray(Charsets.UTF_8)
    }

    fun saveHmacSecrets(policySecret: String?, commandSecret: String?) {
        val editor = prefs()?.edit() ?: return
        if (!policySecret.isNullOrBlank()) editor.putString(KEY_POLICY_SECRET, policySecret.trim())
        if (!commandSecret.isNullOrBlank()) editor.putString(KEY_COMMAND_SECRET, commandSecret.trim())
        editor.apply()
    }

    fun saveProfileOffline(profile: WhiteLabelProfile) {
        val json = WhiteLabelConfigParser.profileToJson(profile)
        prefs()?.edit()?.putString(KEY_PROFILE_JSON, json)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_PROFILE_JSON, json)?.apply()
        }
    }

    fun loadProfileOffline(): WhiteLabelProfile {
        val raw = prefs()?.getString(KEY_PROFILE_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_PROFILE_JSON, null)
        return WhiteLabelConfigParser.profileFromCacheJson(raw)
    }

    fun saveLastRawConfig(rawJson: String) {
        prefs()?.edit()?.putString(KEY_LAST_CONFIG_JSON, rawJson)?.apply()
    }

    fun loadLastRawConfig(): String? = prefs()?.getString(KEY_LAST_CONFIG_JSON, null)

    fun saveCustomSupportBanner(message: String) {
        prefs()?.edit()?.putString(KEY_REMOTE_SUPPORT_MSG, message)?.apply()
    }

    fun getCustomSupportBanner(): String = prefs()?.getString(KEY_REMOTE_SUPPORT_MSG, "").orEmpty()

    fun saveLastServerEpochMs(epochMs: Long) {
        if (epochMs < BuildConfig.MIN_VALID_EPOCH_MS) return
        prefs()?.edit()?.putLong(KEY_LAST_SERVER_EPOCH_MS, epochMs)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putLong(KEY_LAST_SERVER_EPOCH_MS, epochMs)?.apply()
        }
    }

    fun getLastServerEpochMs(): Long {
        val saved = prefs()?.getLong(KEY_LAST_SERVER_EPOCH_MS, 0L)
            ?: deviceProtectedPrefs()?.getLong(KEY_LAST_SERVER_EPOCH_MS, 0L)
            ?: 0L
        return if (saved >= BuildConfig.MIN_VALID_EPOCH_MS) saved else 0L
    }

    fun saveCleanerPolicyOffline(policy: CleanerPolicyConfig) {
        val raw = policy.toJsonString()
        prefs()?.edit()?.putString(KEY_CLEANER_POLICY_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_CLEANER_POLICY_JSON, raw)?.apply()
        }
    }

    fun loadCleanerPolicyOffline(): CleanerPolicyConfig {
        val raw = prefs()?.getString(KEY_CLEANER_POLICY_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_CLEANER_POLICY_JSON, null)
        return CleanerPolicyConfig.fromJsonString(raw)
    }

    fun saveCleanSummaryOffline(summary: CleanSummaryCache) {
        val raw = summary.toJsonString()
        prefs()?.edit()?.putString(KEY_CLEAN_SUMMARY_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_CLEAN_SUMMARY_JSON, raw)?.apply()
        }
    }

    fun loadCleanSummaryOffline(): CleanSummaryCache {
        val raw = prefs()?.getString(KEY_CLEAN_SUMMARY_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_CLEAN_SUMMARY_JSON, null)
        return CleanSummaryCache.fromJsonString(raw)
    }

    fun saveCommercialV3Offline(bundle: CommercialV3Bundle) {
        val raw = bundle.toJsonString()
        prefs()?.edit()?.putString(KEY_COMMERCIAL_V3_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_COMMERCIAL_V3_JSON, raw)?.apply()
        }
        savePrimaryTvAppDownloadOffline(bundle.primaryTvAppDownload)
    }

    fun loadCommercialV3Offline(): CommercialV3Bundle {
        val raw = prefs()?.getString(KEY_COMMERCIAL_V3_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_COMMERCIAL_V3_JSON, null)
        val parsed = CommercialV3Parser.fromCacheJson(raw)
        return if (parsed.primaryTvAppDownload != null) {
            parsed
        } else {
            val fallbackDownload = loadPrimaryTvAppDownloadOffline()
            if (fallbackDownload != null) parsed.copy(primaryTvAppDownload = fallbackDownload) else parsed
        }
    }

    fun savePrimaryTvAppDownloadOffline(download: PrimaryTvAppDownload?) {
        val raw = download?.takeIf { it.isReadyForDownload() }?.toJson()?.toString()
        if (raw == null) {
            prefs()?.edit()?.remove(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON)?.apply()
            if (isUserUnlocked()) {
                deviceProtectedPrefs()?.edit()?.remove(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON)?.apply()
            }
        } else {
            prefs()?.edit()?.putString(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON, raw)?.apply()
            if (isUserUnlocked()) {
                deviceProtectedPrefs()?.edit()?.putString(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON, raw)?.apply()
            }
        }
    }

    fun loadPrimaryTvAppDownloadOffline(): PrimaryTvAppDownload? {
        val raw = prefs()?.getString(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_PRIMARY_TV_APP_DOWNLOAD_JSON, null)
            ?: return null
        return try {
            val wrapped = JSONObject().put("primary_tv_app_download", JSONObject(raw))
            CommercialV3Parser.parseFromConfigData(wrapped, profileObj = null, serverBaseUrl = "").primaryTvAppDownload
        } catch (_: Exception) {
            null
        }
    }

    fun getLastSeenDirectMessageId(): String {
        return prefs()?.getString(KEY_LAST_SEEN_MSG_ID, "").orEmpty()
    }

    fun markDirectMessageSeen(messageId: String) {
        val cleaned = messageId.trim()
        if (cleaned.isEmpty()) return
        prefs()?.edit()?.putString(KEY_LAST_SEEN_MSG_ID, cleaned)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_LAST_SEEN_MSG_ID, cleaned)?.apply()
        }
    }

    fun saveDeliveredAppCredentials(credentials: DeliveredAppCredentials) {
        if (!credentials.isValid()) return
        val raw = credentials.toJsonString()
        prefs()?.edit()?.putString(KEY_DELIVERED_APP_CREDENTIALS_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_DELIVERED_APP_CREDENTIALS_JSON, raw)?.apply()
        }
    }

    fun getDeliveredAppCredentials(): DeliveredAppCredentials? {
        val raw = prefs()?.getString(KEY_DELIVERED_APP_CREDENTIALS_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_DELIVERED_APP_CREDENTIALS_JSON, null)
        return DeliveredAppCredentials.fromJsonString(raw)?.takeIf { it.isValid() }
    }

    fun clearDeliveredAppCredentials() {
        prefs()?.edit()?.remove(KEY_DELIVERED_APP_CREDENTIALS_JSON)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.remove(KEY_DELIVERED_APP_CREDENTIALS_JSON)?.apply()
        }
    }

    // =========================================================================
    // [v5.0.0] Blindagem: Quarentena, DNS Shield, Plano B Assistido, QR OOBE
    // =========================================================================

    fun isQuarantineEnabled(): Boolean {
        return prefs()?.getBoolean(KEY_QUARANTINE_ENABLED, false)
            ?: deviceProtectedPrefs()?.getBoolean(KEY_QUARANTINE_ENABLED, false)
            ?: false
    }

    fun setQuarantineEnabled(enabled: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_QUARANTINE_ENABLED, enabled)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putBoolean(KEY_QUARANTINE_ENABLED, enabled)?.apply()
        }
    }

    fun getQuarantinedPackages(): List<String> {
        val raw = prefs()?.getString(KEY_QUARANTINED_PACKAGES_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_QUARANTINED_PACKAGES_JSON, null)
            ?: return emptyList()
        return parseStringListJson(raw)
    }

    fun setQuarantinedPackages(packages: Collection<String>) {
        val arr = JSONArray()
        packages.map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(100).forEach { arr.put(it) }
        val raw = arr.toString()
        prefs()?.edit()?.putString(KEY_QUARANTINED_PACKAGES_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_QUARANTINED_PACKAGES_JSON, raw)?.apply()
        }
    }

    fun isQuarantineAutoKnownRisk(): Boolean {
        return prefs()?.getBoolean(KEY_QUARANTINE_AUTO_KNOWN_RISK, true)
            ?: deviceProtectedPrefs()?.getBoolean(KEY_QUARANTINE_AUTO_KNOWN_RISK, true)
            ?: true
    }

    fun setQuarantineAutoKnownRisk(enabled: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_QUARANTINE_AUTO_KNOWN_RISK, enabled)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putBoolean(KEY_QUARANTINE_AUTO_KNOWN_RISK, enabled)?.apply()
        }
    }

    fun getQuarantineBlocksCount(): Int {
        return (prefs()?.getInt(KEY_QUARANTINE_BLOCKS_COUNT, 0)
            ?: deviceProtectedPrefs()?.getInt(KEY_QUARANTINE_BLOCKS_COUNT, 0)
            ?: 0).coerceAtLeast(0)
    }

    @Synchronized
    fun incrementQuarantineBlocksCount(): Int {
        val next = getQuarantineBlocksCount() + 1
        prefs()?.edit()?.putInt(KEY_QUARANTINE_BLOCKS_COUNT, next)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putInt(KEY_QUARANTINE_BLOCKS_COUNT, next)?.apply()
        }
        return next
    }

    fun isDnsShieldEnabled(): Boolean {
        return prefs()?.getBoolean(KEY_DNS_SHIELD_ENABLED, false)
            ?: deviceProtectedPrefs()?.getBoolean(KEY_DNS_SHIELD_ENABLED, false)
            ?: false
    }

    fun setDnsShieldEnabled(enabled: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_DNS_SHIELD_ENABLED, enabled)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putBoolean(KEY_DNS_SHIELD_ENABLED, enabled)?.apply()
        }
    }

    fun isDnsShieldActive(): Boolean {
        return prefs()?.getBoolean(KEY_DNS_SHIELD_ACTIVE, false) ?: false
    }

    fun setDnsShieldActive(active: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_DNS_SHIELD_ACTIVE, active)?.apply()
    }

    fun savePendingAssistedCleanPackages(packages: Collection<String>) {
        val cleaned = packages.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        if (cleaned.isEmpty()) {
            clearPendingAssistedCleanPackages()
            return
        }
        val arr = JSONArray()
        cleaned.forEach { arr.put(it) }
        val raw = arr.toString()
        prefs()?.edit()?.putString(KEY_PENDING_ASSISTED_CLEAN_JSON, raw)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_PENDING_ASSISTED_CLEAN_JSON, raw)?.apply()
        }
    }

    fun getPendingAssistedCleanPackages(): List<String> {
        val raw = prefs()?.getString(KEY_PENDING_ASSISTED_CLEAN_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_PENDING_ASSISTED_CLEAN_JSON, null)
            ?: return emptyList()
        return parseStringListJson(raw)
    }

    fun clearPendingAssistedCleanPackages() {
        prefs()?.edit()?.remove(KEY_PENDING_ASSISTED_CLEAN_JSON)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.remove(KEY_PENDING_ASSISTED_CLEAN_JSON)?.apply()
        }
    }

    fun savePendingQrProvisioningJson(json: String?) {
        val cleaned = json?.trim().orEmpty()
        if (cleaned.isEmpty()) {
            clearPendingQrProvisioningJson()
            return
        }
        prefs()?.edit()?.putString(KEY_PENDING_QR_PROVISIONING_JSON, cleaned)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_PENDING_QR_PROVISIONING_JSON, cleaned)?.apply()
        }
    }

    fun loadPendingQrProvisioningJson(): String? {
        return prefs()?.getString(KEY_PENDING_QR_PROVISIONING_JSON, null)
            ?: deviceProtectedPrefs()?.getString(KEY_PENDING_QR_PROVISIONING_JSON, null)
    }

    fun clearPendingQrProvisioningJson() {
        prefs()?.edit()?.remove(KEY_PENDING_QR_PROVISIONING_JSON)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.remove(KEY_PENDING_QR_PROVISIONING_JSON)?.apply()
        }
    }

    fun getTenantSlug(): String {
        return prefs()?.getString(KEY_TENANT_SLUG, null)
            ?: deviceProtectedPrefs()?.getString(KEY_TENANT_SLUG, null)
            ?: ""
    }

    fun setTenantSlug(slug: String?) {
        val cleaned = slug?.trim().orEmpty()
        if (cleaned.isEmpty()) return
        prefs()?.edit()?.putString(KEY_TENANT_SLUG, cleaned)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putString(KEY_TENANT_SLUG, cleaned)?.apply()
        }
    }

    fun isPendingOpenAccessibilityGuide(): Boolean {
        return prefs()?.getBoolean(KEY_PENDING_ACCESSIBILITY_GUIDE, false) ?: false
    }

    fun setPendingOpenAccessibilityGuide(pending: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_PENDING_ACCESSIBILITY_GUIDE, pending)?.apply()
    }

    fun getTvAppSelfHealEventsCount(): Int {
        return (prefs()?.getInt(KEY_TV_APP_SELF_HEAL_EVENTS_COUNT, 0) ?: 0).coerceAtLeast(0)
    }

    @Synchronized
    fun incrementTvAppSelfHealEventsCount(): Int {
        val next = getTvAppSelfHealEventsCount() + 1
        prefs()?.edit()?.putInt(KEY_TV_APP_SELF_HEAL_EVENTS_COUNT, next)?.apply()
        return next
    }

    // =========================================================================
    // [v5.1.0] Facilidade Máxima: Guia por Voz, Boas-Vindas 3 Passos, SOS
    // =========================================================================

    fun isVoiceGuideEnabled(): Boolean {
        val p = prefs()
        if (p != null && p.contains(KEY_VOICE_GUIDE_ENABLED)) {
            return p.getBoolean(KEY_VOICE_GUIDE_ENABLED, true)
        }
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_VOICE_GUIDE_ENABLED)) {
            return dp.getBoolean(KEY_VOICE_GUIDE_ENABLED, true)
        }
        return true
    }

    fun setVoiceGuideEnabled(enabled: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_VOICE_GUIDE_ENABLED, enabled)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putBoolean(KEY_VOICE_GUIDE_ENABLED, enabled)?.apply()
        }
    }

    fun isWelcomeWizardCompleted(): Boolean {
        val p = prefs()
        if (p != null && p.contains(KEY_WELCOME_WIZARD_COMPLETED)) {
            return p.getBoolean(KEY_WELCOME_WIZARD_COMPLETED, false)
        }
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_WELCOME_WIZARD_COMPLETED)) {
            return dp.getBoolean(KEY_WELCOME_WIZARD_COMPLETED, false)
        }
        return false
    }

    fun setWelcomeWizardCompleted(completed: Boolean) {
        prefs()?.edit()?.putBoolean(KEY_WELCOME_WIZARD_COMPLETED, completed)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putBoolean(KEY_WELCOME_WIZARD_COMPLETED, completed)?.apply()
        }
    }

    fun getLastHelpRequestAtMs(): Long {
        val p = prefs()
        if (p != null && p.contains(KEY_LAST_HELP_REQUEST_AT_MS)) {
            return p.getLong(KEY_LAST_HELP_REQUEST_AT_MS, 0L).coerceAtLeast(0L)
        }
        val dp = deviceProtectedPrefs()
        if (dp != null && dp.contains(KEY_LAST_HELP_REQUEST_AT_MS)) {
            return dp.getLong(KEY_LAST_HELP_REQUEST_AT_MS, 0L).coerceAtLeast(0L)
        }
        return 0L
    }

    fun setLastHelpRequestAtMs(epochMs: Long) {
        val safe = epochMs.coerceAtLeast(0L)
        prefs()?.edit()?.putLong(KEY_LAST_HELP_REQUEST_AT_MS, safe)?.apply()
        if (isUserUnlocked()) {
            deviceProtectedPrefs()?.edit()?.putLong(KEY_LAST_HELP_REQUEST_AT_MS, safe)?.apply()
        }
    }

    private fun parseStringListJson(raw: String): List<String> {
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

    @Synchronized
    override fun hasConsumed(nonce: String): Boolean {
        return loadNonces().contains(nonce)
    }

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
        private const val PREFS_NAME = "newlauncher_tv_secure_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_TENANT_ID = "tenant_id"
        private const val KEY_DEVICE_TOKEN = "device_token"
        private const val KEY_WG_PRIVATE_KEY = "wg_private_key"
        private const val KEY_WG_PUBLIC_KEY = "wg_public_key"
        private const val KEY_DEVICE_PUB_KEY = "device_public_key"
        private const val KEY_POLICY_SECRET = "policy_hmac_secret"
        private const val KEY_COMMAND_SECRET = "command_hmac_secret"
        private const val KEY_PROFILE_JSON = "white_label_profile_json"
        private const val KEY_LAST_CONFIG_JSON = "last_raw_config_json"
        private const val KEY_CONSUMED_NONCES = "consumed_command_nonces"
        private const val KEY_REMOTE_SUPPORT_MSG = "remote_support_message"
        private const val KEY_CLEANER_POLICY_JSON = "cleaner_policy_json"
        private const val KEY_CLEAN_SUMMARY_JSON = "clean_summary_json"
        private const val KEY_COMMERCIAL_V3_JSON = "commercial_v3_json"
        private const val KEY_PRIMARY_TV_APP_DOWNLOAD_JSON = "primary_tv_app_download_json"
        private const val KEY_LAST_SEEN_MSG_ID = "last_seen_direct_msg_id"
        private const val KEY_DELIVERED_APP_CREDENTIALS_JSON = "delivered_app_credentials_json"
        private const val KEY_LAST_SERVER_EPOCH_MS = "last_server_epoch_ms"
        private const val KEY_QUARANTINE_ENABLED = "quarantine_enabled"
        private const val KEY_QUARANTINED_PACKAGES_JSON = "quarantined_packages_json"
        private const val KEY_QUARANTINE_AUTO_KNOWN_RISK = "quarantine_auto_known_risk"
        private const val KEY_QUARANTINE_BLOCKS_COUNT = "quarantine_blocks_count"
        private const val KEY_DNS_SHIELD_ENABLED = "dns_shield_enabled"
        private const val KEY_DNS_SHIELD_ACTIVE = "dns_shield_active"
        private const val KEY_PENDING_ASSISTED_CLEAN_JSON = "pending_assisted_clean_json"
        private const val KEY_PENDING_QR_PROVISIONING_JSON = "pending_qr_provisioning_json"
        private const val KEY_TENANT_SLUG = "tenant_slug"
        private const val KEY_PENDING_ACCESSIBILITY_GUIDE = "pending_accessibility_guide"
        private const val KEY_TV_APP_SELF_HEAL_EVENTS_COUNT = "tv_app_self_heal_events_count"
        private const val KEY_VOICE_GUIDE_ENABLED = "voice_guide_enabled"
        private const val KEY_WELCOME_WIZARD_COMPLETED = "welcome_wizard_completed"
        private const val KEY_LAST_HELP_REQUEST_AT_MS = "last_help_request_at_ms"
    }
}
