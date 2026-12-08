package com.newlauncher.firevpn.core

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import org.json.JSONObject
import java.time.Instant
import java.util.Locale

/**
 * Parser 100% JVM das respostas de `POST /api/v1/device/enroll`, `GET /api/v1/device/config`
 * e `POST /api/v1/device/vpn/session/start` alinhado ao contrato fechado do backend.
 */
object FireVpnConfigParser {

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

    fun parseSigningKeys(data: JSONObject?): FireVpnSigningKeys {
        if (data == null) return FireVpnSigningKeys()
        val keysObj = data.optJSONObject("signing_keys") ?: return FireVpnSigningKeys()
        val policySecret = cleanString(keysObj, "policy_hmac_secret")
        val commandSecret = cleanString(keysObj, "command_hmac_secret")
        return FireVpnSigningKeys(policySecret, commandSecret)
    }

    fun extractServerTimeEpochMs(
        data: JSONObject?,
        httpDateHeaderMs: Long? = null,
        minValidEpochMs: Long = 1_735_689_600_000L
    ): Long? {
        if (data != null) {
            val epochMs = data.optLong("server_time_epoch_ms", 0L)
            if (epochMs >= minValidEpochMs) return epochMs
            val iso = cleanString(data, "server_time")
            if (iso.isNotEmpty()) {
                val parsed = parseIsoEpochMs(iso, 0L)
                if (parsed >= minValidEpochMs) return parsed
            }
        }
        if (httpDateHeaderMs != null && httpDateHeaderMs >= minValidEpochMs) {
            return httpDateHeaderMs
        }
        return null
    }

    fun parseConfigResponse(
        rawJson: String,
        serverBaseUrl: String,
        fallbackMode: FireVpnMode = FireVpnMode.AUTO_ON_BLOCK,
        nowEpochMs: Long = System.currentTimeMillis()
    ): FireVpnConfigBundle {
        val root = JSONObject(rawJson)
        val data = root.optJSONObject("data") ?: root

        val deviceId = cleanString(data, "device_id")
        val vpnPolicy = data.optJSONObject("vpn_policy")?.let { parseVpnPolicy(it, deviceId, nowEpochMs) }
        val tenantId = cleanString(data, "tenant_id").ifEmpty { vpnPolicy?.tenantId.orEmpty() }

        val profileObj = data.optJSONObject("launcher_profile")
        val displayBrand = cleanString(profileObj, "display_brand")
            .ifEmpty { "NewLauncher Fire VPN" }
        val supportContact = cleanString(profileObj, "support_contact")

        val assignedTvPkg = extractPrimaryAssignedTvPackage(data)
        val policyPrimaryApp = vpnPolicy?.allowedApps?.firstOrNull { it.vpnAuthorized }
        val tvAppPackage = assignedTvPkg
            .ifEmpty { policyPrimaryApp?.packageName.orEmpty() }
            .ifEmpty { cleanString(profileObj, "tv_app_package") }
            .ifEmpty { "com.global.unitviptv" }

        val tvAppDisplayName = policyPrimaryApp?.displayName?.takeIf { it.isNotBlank() && it != policyPrimaryApp.packageName }
            ?: resolveFriendlyTvName(tvAppPackage)

        val vpnServers = parseVpnServers(data)
        val license = data.optJSONObject("license")?.let { parseLicense(it, deviceId, nowEpochMs) }

        val lockObj = data.optJSONObject("launcher_lock")
        val locked = lockObj?.optBoolean("locked", false) ?: false
        val lockMessage = cleanString(lockObj, "message")

        val fireVpnConfig = parseFireVpnConfig(data, serverBaseUrl, fallbackMode)
        val shieldConfig = parseShieldConfig(data.optJSONObject("shield_v5") ?: data.optJSONObject("shield_config"))
        val updates = parseUpdates(data, serverBaseUrl)
        val primaryDownload = parsePrimaryTvAppDownload(data, serverBaseUrl)

        val directMsgObj = data.optJSONObject("direct_message")
        val supportBanner = cleanString(directMsgObj, "body").ifEmpty { cleanString(directMsgObj, "message") }

        return FireVpnConfigBundle(
            deviceId = deviceId,
            tenantId = tenantId,
            displayBrand = displayBrand,
            supportContact = supportContact,
            tvAppPackage = tvAppPackage,
            tvAppDisplayName = tvAppDisplayName,
            authorizedApps = vpnPolicy?.allowedApps?.filter { it.vpnAuthorized && !ProtectedAppsPolicy.isProtected(it.packageName) }.orEmpty(),
            vpnPolicy = vpnPolicy,
            vpnServers = vpnServers,
            license = license,
            locked = locked,
            lockMessage = lockMessage,
            fireVpnConfig = fireVpnConfig,
            shieldConfig = shieldConfig,
            availableUpdates = updates,
            primaryTvAppDownload = primaryDownload,
            supportBannerMessage = supportBanner
        )
    }

    fun parseFireVpnConfig(
        data: JSONObject,
        serverBaseUrl: String,
        fallbackMode: FireVpnMode = FireVpnMode.AUTO_ON_BLOCK
    ): FireVpnRemoteConfig {
        val obj = data.optJSONObject("fire_vpn_config")
        val topLevelMode = cleanString(data, "vpn_operation_mode")
        val nestedMode = cleanString(obj, "vpn_operation_mode")
        val resolvedMode = FireVpnMode.fromWire(nestedMode.ifEmpty { topLevelMode }, fallbackMode)
        val deviceType = cleanString(obj, "device_type")
            .ifEmpty { cleanString(data, "device_type") }
            .ifEmpty { "FIRESTICK_VPN_ONLY" }
        val apkUrl = resolveAssetUrl(cleanString(obj, "firevpn_apk_url"), serverBaseUrl)
            .ifEmpty { "${serverBaseUrl.trim().removeSuffix("/")}/firevpn-apk" }
        val directApkUrl = resolveAssetUrl(cleanString(obj, "firevpn_direct_apk_url"), serverBaseUrl)
        return FireVpnRemoteConfig(
            deviceType = deviceType,
            vpnOperationMode = resolvedMode,
            autoStartOnBoot = obj?.optBoolean("auto_start_on_boot", true) ?: true,
            protectedAppsExcluded = obj?.optBoolean("protected_apps_excluded", true) ?: true,
            fireVpnLatestVersion = cleanString(obj, "firevpn_latest_version").ifEmpty { "1.0.0" },
            fireVpnLatestVersionCode = obj?.optInt("firevpn_latest_version_code", 10000) ?: 10000,
            fireVpnApkUrl = apkUrl,
            fireVpnDirectApkUrl = directApkUrl
        )
    }

    fun parseShieldConfig(obj: JSONObject?): FireVpnShieldConfig {
        if (obj == null) return FireVpnShieldConfig()
        val ipv4 = cleanString(obj, "dns_shield_ipv4").ifEmpty { "10.90.1.1" }
        return FireVpnShieldConfig(
            dnsShieldEnabled = obj.optBoolean("dns_shield_enabled", false),
            dnsShieldIpv4 = ipv4,
            dnsShieldServerReady = obj.optBoolean("dns_shield_server_ready", false)
        )
    }

    fun parseVpnPeerConfig(
        data: JSONObject,
        selectedServer: VpnServerProfile,
        privateKeyBase64: String
    ): VpnPeerConfig {
        val srv = data.getJSONObject("server")
        val peer = data.getJSONObject("peer")
        val addressV6 = cleanNullableString(peer, "address_v6")
        val dnsV4 = cleanNullableString(peer, "dns_v4") ?: "1.1.1.1"
        val dnsV4Secondary = if (peer.has("dns_v4_secondary")) {
            cleanNullableString(peer, "dns_v4_secondary")
        } else {
            "9.9.9.9"
        }
        val dnsV6 = cleanNullableString(peer, "dns_v6")
        val keepalive = peer.optInt("persistent_keepalive", 15).coerceIn(10, 60)
        val allowedIps = if (addressV6 != null) listOf("0.0.0.0/0", "::/0") else listOf("0.0.0.0/0")
        return VpnPeerConfig(
            sessionId = data.getString("session_id"),
            server = VpnServerProfile(
                id = srv.optString("id", selectedServer.id),
                name = srv.optString("name", selectedServer.name),
                region = srv.optString("region", selectedServer.region),
                city = srv.optString("city", selectedServer.city),
                endpointHost = srv.optString("endpoint", selectedServer.endpointHost),
                wgPort = srv.optInt("port", selectedServer.wgPort),
                publicKey = srv.optString("public_key", selectedServer.publicKey)
            ),
            privateKeyBase64 = privateKeyBase64,
            addressV4 = peer.getString("address_v4"),
            addressV6 = addressV6,
            dnsV4 = dnsV4,
            dnsV6 = dnsV6,
            mtu = peer.optInt("mtu", 1280),
            persistentKeepaliveSeconds = keepalive,
            allowedIps = allowedIps,
            dnsV4Secondary = dnsV4Secondary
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
                            displayName = item.optString("display_name", pkg).ifBlank { resolveFriendlyTvName(pkg) },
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
                        displayName = resolveFriendlyTvName(pkg),
                        vpnAuthorized = obj.optBoolean("enabled", true),
                        isPrimaryTv = diagProfile?.optBoolean("is_primary_tv", true) ?: true,
                        diagnosticEndpoints = diagEndpoints,
                        trustedCertSha256s = policyLevelTrustedCerts
                    )
                )
            }
        }

        if (allowedApps.isEmpty()) return null

        val policyId = cleanString(obj, "policy_id").ifEmpty { cleanString(obj, "id") }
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
            deviceId = cleanString(obj, "device_id").ifEmpty { fallbackDeviceId },
            tenantId = cleanString(obj, "tenant_id"),
            mode = cleanString(obj, "mode").ifEmpty { SignedVpnPolicy.REQUIRED_POLICY_MODE },
            allowedApps = allowedApps,
            allowedEndpoints = endpoints,
            issuedAtEpochMs = issuedAt,
            validUntilEpochMs = validUntil,
            policySignature = cleanString(obj, "policy_signature"),
            revoked = revoked
        )
    }

    private fun parseVpnServers(data: JSONObject): List<VpnServerProfile> {
        val arr = data.optJSONArray("vpn_servers") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                val host = cleanString(s, "endpoint_host")
                val pubKey = cleanString(s, "public_key")
                if (host.isEmpty() || pubKey.isEmpty()) continue
                val health = runCatching {
                    VpnServerHealth.valueOf(cleanString(s, "health_status").uppercase(Locale.US))
                }.getOrDefault(VpnServerHealth.HEALTHY)
                add(
                    VpnServerProfile(
                        id = cleanString(s, "id").ifEmpty { "srv-$i" },
                        name = cleanString(s, "name").ifEmpty { "BR-$i" },
                        region = cleanString(s, "region").ifEmpty { "BR" },
                        city = cleanString(s, "city").ifEmpty { "Sao Paulo" },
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

    private fun parseLicense(obj: JSONObject, fallbackDeviceId: String, nowEpochMs: Long): LicenseSnapshot {
        val status = runCatching {
            LicenseStatus.valueOf(cleanString(obj, "status").uppercase(Locale.US))
        }.getOrDefault(LicenseStatus.SUSPENDED)
        val startsAt = parseIsoEpochMs(obj.optString("starts_at", ""), nowEpochMs - 60_000L)
        val expiresRaw = cleanString(obj, "expires_at")
        val expiresAt = if (expiresRaw.isEmpty()) Long.MAX_VALUE / 2 else parseIsoEpochMs(expiresRaw, nowEpochMs)
        return LicenseSnapshot(
            licenseId = cleanString(obj, "id"),
            deviceId = cleanString(obj, "device_id").ifEmpty { fallbackDeviceId },
            status = status,
            startsAtEpochMs = startsAt,
            expiresAtEpochMs = expiresAt,
            offlineGraceHours = obj.optInt("offline_grace_hours", 72),
            lastVerifiedOnlineEpochMs = nowEpochMs
        )
    }

    private fun parseUpdates(data: JSONObject, serverBaseUrl: String): List<FireVpnUpdate> {
        val arr = data.optJSONArray("updates") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val u = arr.optJSONObject(i) ?: continue
                val pkg = cleanString(u, "package_name")
                val url = resolveAssetUrl(cleanString(u, "direct_download_url"), serverBaseUrl)
                if (pkg.isEmpty() || url.isEmpty()) continue
                add(
                    FireVpnUpdate(
                        updateJobId = cleanString(u, "update_job_id"),
                        applicationId = cleanString(u, "application_id"),
                        packageName = pkg,
                        versionCode = u.optInt("version_code", 0),
                        versionName = cleanString(u, "version_name"),
                        fileSha256 = cleanString(u, "file_sha256").lowercase(Locale.US),
                        certSha256 = cleanString(u, "cert_sha256").lowercase(Locale.US),
                        directDownloadUrl = url,
                        downloadViaVpn = false,
                        expiresAtIso = cleanString(u, "expires_at"),
                        minApiLevel = u.optInt("min_api_level", 23)
                    )
                )
            }
        }
    }

    private fun parsePrimaryTvAppDownload(data: JSONObject, serverBaseUrl: String): FireVpnUpdate? {
        val obj = data.optJSONObject("primary_tv_app_download") ?: return null
        val pkg = cleanString(obj, "package_name")
        val url = resolveAssetUrl(cleanString(obj, "direct_download_url"), serverBaseUrl)
        if (pkg.isEmpty() || url.isEmpty()) return null
        return FireVpnUpdate(
            updateJobId = "primary-tv-$pkg",
            applicationId = cleanString(obj, "application_id"),
            packageName = pkg,
            versionCode = obj.optInt("version_code", 1).coerceAtLeast(1),
            versionName = cleanString(obj, "version_name").ifEmpty { "1.0" },
            fileSha256 = cleanString(obj, "file_sha256").lowercase(Locale.US),
            certSha256 = cleanString(obj, "cert_sha256").lowercase(Locale.US),
            directDownloadUrl = url,
            downloadViaVpn = false,
            minApiLevel = 21
        )
    }

    private fun extractPrimaryAssignedTvPackage(data: JSONObject): String {
        val arr = data.optJSONArray("assigned_apps") ?: return ""
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            val role = cleanString(item, "role")
            val pkg = cleanString(item, "package_name")
            if (role == "PRIMARY_TV" && pkg.isNotEmpty() && !ProtectedAppsPolicy.isProtected(pkg)) {
                return pkg
            }
        }
        return ""
    }

    /**
     * Faz parsing completo do payload de `INSTALL_APK_REMOTE` / `CHECK_APP_UPDATES`,
     * alinhado 100% com o backend e a TV Box:
     * - Aceita `apk_url`, `direct_download_url`, `download_url` e `url`;
     * - Aceita `sha256` e `file_sha256` (e `cert_sha256`);
     * - Respeita `update_firevpn_self` e `update_launcher_self`;
     * - Garante sempre `downloadViaVpn = false`.
     */
    fun parseRemoteInstallPayload(
        payload: JSONObject,
        serverBaseUrl: String,
        selfPackageName: String,
        primaryTvPackage: String,
        currentVersionCode: Int
    ): FireVpnUpdate? {
        val rawUrl = cleanString(payload, "apk_url")
            .ifEmpty { cleanString(payload, "direct_download_url") }
            .ifEmpty { cleanString(payload, "download_url") }
            .ifEmpty { cleanString(payload, "url") }
        val resolvedUrl = resolveAssetUrl(rawUrl, serverBaseUrl)
        if (resolvedUrl.isBlank()) return null

        val isSelfUpdate = payload.optBoolean("update_firevpn_self", false) ||
            payload.optBoolean("update_launcher_self", false)
        val pkg = cleanString(payload, "package_name")
            .ifEmpty { if (isSelfUpdate) selfPackageName else primaryTvPackage }
        val fileSha = cleanString(payload, "sha256")
            .ifEmpty { cleanString(payload, "file_sha256") }
            .lowercase(Locale.US)
        val certSha = cleanString(payload, "cert_sha256").lowercase(Locale.US)
        val versionCode = payload.optInt("version_code", currentVersionCode + 1)
            .let { if (it > 0) it else currentVersionCode + 1 }
        val versionName = cleanString(payload, "version_name").ifEmpty { "1.0.0" }

        return FireVpnUpdate(
            updateJobId = cleanString(payload, "update_job_id"),
            applicationId = cleanString(payload, "application_id"),
            packageName = pkg,
            versionCode = versionCode,
            versionName = versionName,
            fileSha256 = fileSha,
            certSha256 = certSha,
            directDownloadUrl = resolvedUrl,
            downloadViaVpn = false,
            minApiLevel = payload.optInt("min_api_level", 23)
        )
    }

    fun resolveFriendlyTvName(packageName: String): String {
        val norm = packageName.trim().lowercase(Locale.US)
        return when {
            norm.contains("unitv") -> "UniTV"
            norm.contains("xciptv") -> "XCIPTV"
            norm.contains("smarters") -> "IPTV Smarters"
            norm.contains("tivimate") -> "TiviMate"
            norm.isEmpty() -> "App de TV"
            else -> packageName
        }
    }

    private fun cleanString(obj: JSONObject?, key: String): String {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return ""
        val value = obj.optString(key, "").trim()
        return if (value.equals("null", ignoreCase = true)) "" else value
    }

    private fun cleanNullableString(obj: JSONObject, key: String): String? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val value = obj.optString(key, "").trim()
        return value.takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
    }
}
