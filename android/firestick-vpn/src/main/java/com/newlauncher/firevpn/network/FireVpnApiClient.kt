package com.newlauncher.firevpn.network

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.SystemClock
import com.newlauncher.firevpn.BuildConfig
import com.newlauncher.firevpn.core.FireVpnActivationCodeValidator
import com.newlauncher.firevpn.core.FireVpnCommandAck
import com.newlauncher.firevpn.core.FireVpnCommandEnvelope
import com.newlauncher.firevpn.core.FireVpnCompatibilityPolicy
import com.newlauncher.firevpn.core.FireVpnConfigBundle
import com.newlauncher.firevpn.core.FireVpnConfigParser
import com.newlauncher.firevpn.core.FireVpnEnrollmentPayloadBuilder
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnStore
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

data class FireEnrollOutcome(
    val success: Boolean,
    val deviceId: String = "",
    val message: String = "",
    val bundle: FireVpnConfigBundle? = null
)

data class FireHeartbeatOutcome(
    val ok: Boolean,
    val licenseStatus: String = "",
    val vpnOperationMode: FireVpnMode? = null,
    val pendingCommands: List<FireVpnCommandEnvelope> = emptyList(),
    val recommendedHeartbeatIntervalSeconds: Int = 60,
    val supportFastPollActive: Boolean = false
)

/**
 * Cliente REST do `NewLauncher Fire VPN v1.0.0` (100% fora da VPN via [DirectNonVpnHttpClient]).
 */
class FireVpnApiClient(
    private val context: Context,
    private val http: DirectNonVpnHttpClient,
    private val store: FireVpnStore,
    private val syncedClock: ServerSyncedClockProvider
) {
    private val appContext = context.applicationContext
    private val packageInspector by lazy { AndroidPackageInspector(appContext) }
    private val thirdPartyVpnDetector by lazy { AndroidThirdPartyVpnDetector(appContext) }

    private fun syncClockFromResponse(data: JSONObject?, httpDateHeaderMs: Long?) {
        val serverEpoch = FireVpnConfigParser.extractServerTimeEpochMs(
            data = data,
            httpDateHeaderMs = httpDateHeaderMs,
            minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS
        ) ?: return
        syncedClock.syncWithServerTime(serverEpoch)
        store.saveLastServerEpochMs(serverEpoch)
    }

    fun enrollDevice(rawActivationCode: String, serverUrl: String = store.getServerUrl()): FireEnrollOutcome {
        val base = serverUrl.trim().removeSuffix("/")
        val code = FireVpnActivationCodeValidator.normalize(rawActivationCode)
        if (base.isBlank() || !FireVpnActivationCodeValidator.isAcceptedActivationInput(code)) {
            return FireEnrollOutcome(
                success = false,
                message = "Digite o código de ativação de 6 dígitos enviado pelo seu revendedor."
            )
        }

        val wgKeys = store.getOrCreateWireGuardKeyPair()
        val devicePubKey = store.getOrCreateDeviceIdentityPublicKey()
        val net = http.inspectPhysicalNetwork()
        val dm = appContext.resources.displayMetrics
        val (ramTotalMb, storageTotalMb, storageFreeMb) = readMemoryAndStorageMb()
        val hasVpn = probeRealHasVpnService(appContext)

        val payload = FireVpnEnrollmentPayloadBuilder.build(
            activationCode = code,
            devicePublicKey = devicePubKey,
            wgPublicKey = wgKeys.publicKeyBase64,
            initialMode = FireVpnMode.AUTO_ON_BLOCK,
            model = Build.MODEL ?: "FireTVStick",
            manufacturer = Build.MANUFACTURER ?: "Amazon",
            androidVersion = Build.VERSION.RELEASE ?: "9",
            apiLevel = Build.VERSION.SDK_INT,
            firmwareBuild = Build.DISPLAY ?: "",
            abi = Build.SUPPORTED_ABIS.firstOrNull() ?: "armeabi-v7a",
            cpuInfo = Build.HARDWARE ?: "",
            ramMb = ramTotalMb,
            storageTotalMb = storageTotalMb,
            storageFreeMb = storageFreeMb,
            resolution = "${dm.widthPixels}x${dm.heightPixels}@${dm.densityDpi}dpi",
            localIp = net.localIp ?: "",
            packageName = appContext.packageName,
            appVersion = BuildConfig.VERSION_NAME,
            hasVpnService = hasVpn,
            supportsPerAppVpn = FireVpnCompatibilityPolicy.isDeviceCompatible(Build.VERSION.SDK_INT, hasVpn),
            hasGms = packageInspector.isPackageInstalled("com.google.android.gms"),
            ethernetAvailable = net.medium == FirePhysicalMedium.ETHERNET
        )

        val respResult = http.postJson("$base/api/v1/device/enroll", payload.toString())
        return respResult.fold(
            onSuccess = { resp ->
                if (resp.statusCode !in 200..299) {
                    syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
                    val friendly = when (resp.statusCode) {
                        400, 401, 403, 404 -> "Código inválido ou expirado. Confira os 6 dígitos com seu revendedor."
                        409 -> "Este código já foi usado em outro aparelho. Peça um novo código ao seu revendedor."
                        429 -> "Muitas tentativas seguidas. Aguarde alguns segundos e tente novamente."
                        else -> "Servidor temporariamente indisponível (HTTP ${resp.statusCode}). Tente novamente."
                    }
                    FireEnrollOutcome(false, message = friendly)
                } else {
                    try {
                        val root = JSONObject(resp.body)
                        val data = root.optJSONObject("data") ?: root
                        syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
                        val deviceId = data.optString("device_id", "").trim()
                        val deviceToken = data.optString("device_token", "").trim()
                        val tenantId = data.optString("tenant_id", "").trim()
                            .ifEmpty { data.optJSONObject("vpn_policy")?.optString("tenant_id", "").orEmpty().trim() }
                        if (deviceId.isEmpty() || deviceToken.isEmpty()) {
                            return FireEnrollOutcome(
                                false,
                                message = "Resposta incompleta na ativação. Tente novamente ou fale com seu suporte."
                            )
                        }
                        store.saveEnrollmentCredentials(base, deviceId, tenantId, deviceToken)
                        val signingKeys = FireVpnConfigParser.parseSigningKeys(data)
                        if (signingKeys.hasAny()) {
                            store.saveHmacSecrets(signingKeys.policyHmacSecret, signingKeys.commandHmacSecret)
                        }
                        store.saveLastRawConfig(resp.body)
                        val bundle = FireVpnConfigParser.parseConfigResponse(
                            rawJson = resp.body,
                            serverBaseUrl = base,
                            fallbackMode = store.getVpnMode(),
                            nowEpochMs = syncedClock.nowEpochMs()
                        )
                        store.setVpnMode(bundle.fireVpnConfig.vpnOperationMode)
                        store.setDnsShieldEnabled(bundle.shieldConfig.dnsShieldEnabled)
                        FireEnrollOutcome(
                            success = true,
                            deviceId = deviceId,
                            message = "Fire VPN ativado com sucesso!",
                            bundle = bundle
                        )
                    } catch (_: Exception) {
                        FireEnrollOutcome(false, message = "Não foi possível concluir a ativação. Tente novamente.")
                    }
                }
            },
            onFailure = {
                FireEnrollOutcome(false, message = "Sem conexão com a internet. Verifique o Wi-Fi do Fire Stick e tente novamente.")
            }
        )
    }

    fun fetchDeviceConfig(): Result<FireVpnConfigBundle> {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) {
            return Result.failure(IllegalStateException("Dispositivo ainda não ativado."))
        }
        return http.getJson("$base/api/v1/device/config", bearerToken = token).mapCatching { resp ->
            if (resp.statusCode !in 200..299) {
                syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
                throw IllegalStateException("HTTP ${resp.statusCode} em /device/config")
            }
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            val signingKeys = FireVpnConfigParser.parseSigningKeys(data)
            if (signingKeys.hasAny()) {
                store.saveHmacSecrets(signingKeys.policyHmacSecret, signingKeys.commandHmacSecret)
            }
            val tenantFromConfig = data.optString("tenant_id", "").trim()
                .ifEmpty { data.optJSONObject("vpn_policy")?.optString("tenant_id", "").orEmpty().trim() }
            store.updateTenantIdIfPresent(tenantFromConfig)
            val bundle = FireVpnConfigParser.parseConfigResponse(
                rawJson = resp.body,
                serverBaseUrl = base,
                fallbackMode = store.getVpnMode(),
                nowEpochMs = syncedClock.nowEpochMs()
            )
            store.saveLastRawConfig(resp.body)
            bundle
        }
    }

    fun sendHeartbeat(
        snapshot: SmartConnectionSnapshot,
        tvAppPackage: String,
        vpnMode: FireVpnMode,
        dnsShieldEnabled: Boolean,
        dnsShieldActive: Boolean,
        isScreenOn: Boolean
    ): FireHeartbeatOutcome {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) return FireHeartbeatOutcome(ok = false)

        val net = http.inspectPhysicalNetwork()
        val (ramTotalMb, storageTotalMb, storageFreeMb) = readMemoryAndStorageMb()
        val effectivePkg = tvAppPackage.trim().ifEmpty { BuildConfig.DEFAULT_TV_PACKAGE }
        val tvInstalled = packageInspector.isPackageInstalled(effectivePkg)
        val tvVersionName = if (tvInstalled) readPackageVersionName(effectivePkg) else ""
        val tvVersionCode = if (tvInstalled) readPackageVersionCode(effectivePkg) else 0
        val tvCertSha256 = if (tvInstalled) {
            runCatching { packageInspector.getSigningCertificateSha256(effectivePkg)?.lowercase(Locale.US) }
                .getOrNull().orEmpty()
        } else {
            ""
        }
        val thirdPartyVpn = runCatching {
            thirdPartyVpnDetector.detect(ownTunnelActive = snapshot.vpnActive).isActive
        }.getOrDefault(false)
        val uptimeSec = runCatching { SystemClock.elapsedRealtime() / 1_000L }.getOrDefault(0L).coerceAtLeast(0L)

        val body = JSONObject()
            .put("state", snapshot.state.name)
            .put("is_playing", snapshot.vpnActive)
            .put("direct_ok", snapshot.directOk)
            .put("vpn_active", snapshot.vpnActive)
            .put("vpn_operation_mode", vpnMode.name)
            .put("network_type", net.medium.name)
            .put("wifi_rssi", net.wifiRssiDbm)
            .put("local_ip", net.localIp ?: "")
            .put("vpn_server_id", snapshot.activeServerId)
            .put("ram_mb", ramTotalMb)
            .put("storage_total_mb", storageTotalMb)
            .put("storage_free_mb", storageFreeMb)
            .put("tv_app_package", effectivePkg)
            .put("tv_app_installed", tvInstalled)
            .put("tv_app_version", tvVersionName)
            .put("tv_app_version_code", tvVersionCode)
            .put("tv_app_cert_sha256", tvCertSha256)
            .put("is_default_home", false)
            .put("device_owner_active", false)
            .put("is_device_owner", false)
            .put("uptime_sec", uptimeSec)
            .put("is_screen_on", isScreenOn)
            .put("third_party_vpn_active", thirdPartyVpn)
            .put("engine_reason_code", snapshot.lastReasonCode)
            .put("launcher_version", BuildConfig.VERSION_NAME)
            .put("launcher_version_code", BuildConfig.VERSION_CODE)
            .put("dns_shield_enabled", dnsShieldEnabled)
            .put("dns_shield_active", dnsShieldActive && snapshot.vpnActive)

        val resp = http.postJson("$base/api/v1/device/heartbeat", body.toString(), bearerToken = token)
            .getOrNull() ?: return FireHeartbeatOutcome(ok = false)
        if (resp.statusCode !in 200..299) {
            syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
            return FireHeartbeatOutcome(ok = false)
        }

        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            val cmdsArr = data.optJSONArray("pending_commands")
            val commands = buildList {
                if (cmdsArr != null) {
                    for (i in 0 until cmdsArr.length()) {
                        val c = cmdsArr.optJSONObject(i) ?: continue
                        val cmdTenantId = c.optString("tenant_id", "").trim().ifEmpty { store.getTenantId() }
                        val rawPayloadJson = c.optString("payload_json", "").takeIf { it.isNotBlank() }
                            ?: c.optJSONObject("payload")?.toString()
                            ?: "{}"
                        add(
                            FireVpnCommandEnvelope(
                                id = c.optString("id", ""),
                                tenantId = cmdTenantId,
                                deviceId = store.getDeviceId(),
                                commandType = c.optString("command_type", ""),
                                payloadJson = rawPayloadJson,
                                nonce = c.optString("nonce", ""),
                                signature = c.optString("signature", ""),
                                expiresAtIso = c.optString("expires_at", "")
                            )
                        )
                    }
                }
            }
            val recHb = data.optInt("recommended_heartbeat_interval_seconds", 60).let { if (it > 0) it else 60 }
            val fastPoll = data.optBoolean("support_fast_poll_active", recHb in 5..59)
            val remoteModeRaw = data.optString("vpn_operation_mode", "").trim()
            val remoteMode = if (remoteModeRaw.isNotEmpty()) FireVpnMode.fromWire(remoteModeRaw, vpnMode) else null
            FireHeartbeatOutcome(
                ok = true,
                licenseStatus = data.optString("license_status", "").trim().uppercase(Locale.US),
                vpnOperationMode = remoteMode,
                pendingCommands = commands,
                recommendedHeartbeatIntervalSeconds = recHb,
                supportFastPollActive = fastPoll
            )
        } catch (_: Exception) {
            FireHeartbeatOutcome(ok = true)
        }
    }

    fun requestVpnSession(selectedServer: VpnServerProfile, targetPackages: Set<String>): VpnPeerConfig? {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        val targetPkg = targetPackages.firstOrNull() ?: return null
        if (token.isBlank()) return null

        val triggerReason = if (store.getVpnMode() == FireVpnMode.FIXED_24H) {
            "FIREVPN_FIXED_24H"
        } else {
            "ROUTE_RECOVERY_ELIGIBLE"
        }
        val body = JSONObject()
            .put("trigger_reason", triggerReason)
            .put("package_name", targetPkg)
            .put("preferred_server_id", selectedServer.id)

        val resp = http.postJson("$base/api/v1/device/vpn/session/start", body.toString(), bearerToken = token)
            .getOrNull() ?: return null
        if (resp.statusCode !in 200..299) {
            syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
            return null
        }
        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            val keys = store.getOrCreateWireGuardKeyPair()
            val parsed = FireVpnConfigParser.parseVpnPeerConfig(data, selectedServer, keys.privateKeyBase64)
            val peerObj = data.optJSONObject("peer")
            val shieldActive = peerObj?.optBoolean(
                "dns_shield_active",
                parsed.dnsV4 == "10.90.1.1" && parsed.dnsV4Secondary == null
            ) ?: (parsed.dnsV4 == "10.90.1.1" && parsed.dnsV4Secondary == null)
            store.setDnsShieldActive(shieldActive)
            parsed
        } catch (_: Exception) {
            null
        }
    }

    fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry) {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) return
        val body = JSONObject()
            .put("session_id", telemetry.sessionId)
            .put("end_reason", telemetry.endReason.name)
            .put("rx_bytes", telemetry.rxBytes)
            .put("tx_bytes", telemetry.txBytes)
            .put("recovery_confirmed", telemetry.recoveryConfirmed)
            .put("unnecessary_activation_flag", telemetry.unnecessaryActivationFlag)
        http.postJson("$base/api/v1/device/vpn/session/end", body.toString(), bearerToken = token)
    }

    fun probeUpstreamEndpoints(endpoints: List<String>): EndpointProbeOutcome {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank() || base.isBlank()) {
            return EndpointProbeOutcome(reachable = true, errorCode = "BACKEND_OFFLINE_ASSUMED_OK")
        }
        val cleaned = endpoints.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) {
            return EndpointProbeOutcome(reachable = true, errorCode = "NO_ENDPOINTS_ASSUMED_OK")
        }
        val arr = JSONArray()
        cleaned.forEach { arr.put(it) }
        val resp = http.postJson(
            "$base/api/v1/device/vpn/probe-upstream",
            JSONObject().put("endpoints", arr).toString(),
            bearerToken = token
        ).getOrNull() ?: return EndpointProbeOutcome(reachable = true, errorCode = "BACKEND_OFFLINE_ASSUMED_OK")
        if (resp.statusCode !in 200..299) {
            return EndpointProbeOutcome(reachable = true, errorCode = "BACKEND_OFFLINE_ASSUMED_OK")
        }
        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            val reachable = when {
                data.has("reachable") -> data.optBoolean("reachable", true)
                data.has("upstream_reachable") -> data.optBoolean("upstream_reachable", true)
                data.has("ok") -> data.optBoolean("ok", true)
                else -> true
            }
            val httpStatus = when {
                data.has("http_status_code") && !data.isNull("http_status_code") -> data.optInt("http_status_code")
                data.has("http_status") && !data.isNull("http_status") -> data.optInt("http_status")
                else -> null
            }
            EndpointProbeOutcome(
                reachable = reachable,
                latencyMs = if (data.has("latency_ms") && !data.isNull("latency_ms")) data.optLong("latency_ms") else null,
                httpStatusCode = httpStatus,
                dnsFailed = data.optBoolean("dns_failed", false),
                timeoutOrReset = data.optBoolean("timeout_or_reset", false),
                serverGlobalOutageSuspected = data.optBoolean(
                    "server_global_outage_suspected",
                    !reachable && (httpStatus == null || httpStatus in 500..599)
                ),
                errorCode = data.optString("error_code", "").trim().ifEmpty { null }
            )
        } catch (_: Exception) {
            EndpointProbeOutcome(reachable = true, errorCode = "BACKEND_OFFLINE_ASSUMED_OK")
        }
    }

    fun reportConnectivityEvent(event: ConnectivityEvent) {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) return
        val detailsObj = JSONObject()
        event.details.forEach { (k, v) -> detailsObj.put(k, v) }
        val body = JSONObject()
            .put("previous_state", event.previousState.name)
            .put("new_state", event.newState.name)
            .put("reason_code", event.reasonCode)
            .put("direct_ok", event.directOk)
            .put("vpn_active", event.vpnActive)
            .put("details", detailsObj)
        http.postJson("$base/api/v1/device/connectivity-events", body.toString(), bearerToken = token)
    }

    fun sendCommandAck(ack: FireVpnCommandAck) {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank() || ack.commandId.isBlank()) return
        val body = JSONObject()
            .put("nonce", ack.nonce)
            .put("signature", ack.signature)
            .put("status", ack.status.name)
            .put(
                "result",
                JSONObject()
                    .put("reason_code", ack.reasonCode)
                    .put("message", ack.message)
            )
        http.postJson("$base/api/v1/device/commands/${ack.commandId}/ack", body.toString(), bearerToken = token)
    }

    private fun readPackageVersionName(pkg: String): String {
        return runCatching {
            val pm = appContext.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(pkg, 0)
            }
            info.versionName.orEmpty()
        }.getOrDefault("")
    }

    @Suppress("DEPRECATION")
    private fun readPackageVersionCode(pkg: String): Int {
        return runCatching {
            val pm = appContext.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0L))
            } else {
                pm.getPackageInfo(pkg, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt() else info.versionCode
        }.getOrDefault(0)
    }

    private fun readMemoryAndStorageMb(): Triple<Long, Long, Long> {
        var ramMb = 0L
        runCatching {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            ramMb = mi.totalMem / (1024L * 1024L)
        }
        var totalStorageMb = 0L
        var freeStorageMb = 0L
        runCatching {
            val stat = StatFs(Environment.getDataDirectory().path)
            totalStorageMb = stat.totalBytes / (1024L * 1024L)
            freeStorageMb = stat.availableBytes / (1024L * 1024L)
        }
        return Triple(ramMb, totalStorageMb, freeStorageMb)
    }

    companion object {
        fun probeRealHasVpnService(context: Context): Boolean {
            val prep = runCatching { VpnService.prepare(context) }
            if (prep.isFailure) return false
            val consentIntent = prep.getOrNull() ?: return true
            return runCatching { consentIntent.resolveActivity(context.packageManager) != null }
                .getOrDefault(false)
        }
    }
}
