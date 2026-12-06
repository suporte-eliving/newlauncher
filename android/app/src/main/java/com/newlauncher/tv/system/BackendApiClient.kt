package com.newlauncher.tv.system

import android.app.ActivityManager
import android.content.Context
import android.net.VpnService
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.SystemClock
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.cleaner.CleanExecutionReport
import com.newlauncher.tv.core.CommandExecutionAck
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteConfigBundle
import com.newlauncher.tv.core.VpnConsentUiPolicy
import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

data class EnrollmentOutcome(
    val success: Boolean,
    val deviceId: String = "",
    val message: String = "",
    val bundle: RemoteConfigBundle? = null
)

data class HeartbeatOutcome(
    val ok: Boolean,
    val licenseStatus: String = "",
    val pendingCommands: List<RemoteCommandEnvelope> = emptyList(),
    val directRecoveryHint: Boolean = false,
    val recommendedDirectCheckIntervalSeconds: Int = 180,
    val recommendedHeartbeatIntervalSeconds: Int = 60,
    val supportFastPollActive: Boolean = false
)

data class HelpRequestOutcome(
    val ok: Boolean,
    val id: String = "",
    val status: String = "",
    val supportMessage: String = "",
    val errorCode: String = ""
)

class BackendApiClient(
    private val context: Context,
    private val http: DirectNetworkHttpClient,
    private val store: DeviceCredentialsStore,
    private val appsRepo: InstalledAppsRepository,
    private val syncedClock: ServerSyncedClockProvider? = null,
    private val eventLog: DiagnosticEventLog? = null
) {
    private val packageInspector by lazy { AndroidPackageInspector(context.applicationContext) }
    private val thirdPartyVpnDetector by lazy { AndroidThirdPartyVpnDetector(context.applicationContext) }

    private fun currentNowEpochMs(): Long = syncedClock?.nowEpochMs() ?: System.currentTimeMillis()

    private fun syncClockFromResponse(data: JSONObject?, httpDateHeaderMs: Long?) {
        val serverEpoch = extractServerTimeEpochMs(data, httpDateHeaderMs, BuildConfig.MIN_VALID_EPOCH_MS)
            ?: return
        syncedClock?.syncWithServerTime(serverEpoch)
        store.saveLastServerEpochMs(serverEpoch)
    }

    fun enrollDevice(serverUrl: String, enrollmentToken: String): EnrollmentOutcome {
        val base = serverUrl.trim().removeSuffix("/")
        if (base.isBlank() || enrollmentToken.isBlank()) {
            return EnrollmentOutcome(false, message = "Digite o código de 6 números para ativar sua TV.")
        }

        val wgKeys = store.getOrCreateWireGuardKeyPair()
        val devicePubKey = store.getOrCreateDeviceIdentityPublicKey()
        val net = http.inspectPhysicalNetwork()
        val dm = context.resources.displayMetrics
        val memStorage = readMemoryAndStorageMb()

        val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(context)
        val hasRealVpnService = probeRealHasVpnService(context)
        val supportsPerAppVpn = VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(Build.VERSION.SDK_INT)
        val payload = JSONObject()
            .put("enrollment_token", enrollmentToken.trim())
            .put("device_public_key", devicePubKey)
            .put("wg_public_key", wgKeys.publicKeyBase64)
            .put(
                "hardware",
                JSONObject()
                    .put("model", Build.MODEL ?: "AndroidTV")
                    .put("manufacturer", Build.MANUFACTURER ?: "Generic")
                    .put("android_version", Build.VERSION.RELEASE ?: "7.1")
                    .put("api_level", Build.VERSION.SDK_INT)
                    .put("firmware_build", Build.DISPLAY ?: "")
                    .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "armeabi-v7a")
                    .put("cpu_info", Build.HARDWARE ?: "")
                    .put("ram_mb", memStorage.ramTotalMb)
                    .put("storage_total_mb", memStorage.storageTotalMb)
                    .put("storage_free_mb", memStorage.storageFreeMb)
                    .put("resolution", "${dm.widthPixels}x${dm.heightPixels}@${dm.densityDpi}dpi")
                    .put("local_ip", net.localIp ?: "")
                    .put("current_launcher", context.packageName)
                    .put("launcher_version", BuildConfig.VERSION_NAME)
            )
            .put(
                "capabilities",
                JSONObject()
                    .put("has_vpn_service", hasRealVpnService)
                    .put("supports_per_app_vpn", supportsPerAppVpn)
                    .put("shared_uid_risk", false)
                    .put("has_gms", appsRepo.isPackageInstalled("com.google.android.gms"))
                    .put("is_device_owner", isOwner)
                    .put("device_owner_active", isOwner)
                    .put("ethernet_available", net.medium == PhysicalMedium.ETHERNET)
            )

        val response = http.postJson("$base/api/v1/device/enroll", payload.toString())
        return response.fold(
            onSuccess = { resp ->
                if (resp.statusCode !in 200..299) {
                    syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
                    val friendlyErr = when (resp.statusCode) {
                        400, 401, 403, 404 -> "Código inválido ou expirado. Confira os 6 números com seu revendedor."
                        409 -> "Este código já foi usado. Peça um novo código ao seu revendedor."
                        429 -> "Muitas tentativas seguidas. Aguarde alguns segundos e tente novamente."
                        else -> "Servidor temporariamente indisponível. Tente novamente em instantes."
                    }
                    EnrollmentOutcome(false, message = friendlyErr)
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
                            return EnrollmentOutcome(false, message = "Não foi possível concluir a ativação. Tente novamente ou fale com seu revendedor.")
                        }
                        store.saveEnrollmentCredentials(base, deviceId, tenantId, deviceToken)
                        val signingKeys = CommercialV3Parser.parseSigningKeys(data)
                        if (signingKeys.hasAny()) {
                            store.saveHmacSecrets(signingKeys.policyHmacSecret, signingKeys.commandHmacSecret)
                        }
                        store.saveLastRawConfig(resp.body)
                        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
                            rawJson = resp.body,
                            serverBaseUrl = base,
                            fallbackProfile = store.loadProfileOffline(),
                            nowEpochMs = currentNowEpochMs()
                        )
                        store.saveProfileOffline(bundle.profile)
                        EnrollmentOutcome(true, deviceId = deviceId, message = "TV ativada com sucesso!", bundle = bundle)
                    } catch (_: Exception) {
                        EnrollmentOutcome(false, message = "Não foi possível concluir a ativação. Tente novamente em instantes.")
                    }
                }
            },
            onFailure = {
                EnrollmentOutcome(false, message = "Sem conexão com a internet. Verifique o Wi-Fi ou cabo de rede e tente novamente.")
            }
        )
    }

    fun fetchDeviceConfig(): Result<RemoteConfigBundle> {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) {
            return Result.failure(IllegalStateException("Dispositivo ainda não provisionado."))
        }
        return http.getJson("$base/api/v1/device/config", bearerToken = token).mapCatching { resp ->
            if (resp.statusCode !in 200..299) {
                syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
                eventLog?.warn("NETWORK", "CONFIG_HTTP_${resp.statusCode}", "Falha ao sincronizar /device/config (HTTP ${resp.statusCode})")
                throw IllegalStateException("HTTP ${resp.statusCode} em /device/config")
            }
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            // [P1-7] Auto-cura de signing_keys recebidas em /device/config
            val signingKeys = CommercialV3Parser.parseSigningKeys(data)
            if (signingKeys.hasAny()) {
                store.saveHmacSecrets(signingKeys.policyHmacSecret, signingKeys.commandHmacSecret)
            }
            val tenantFromConfig = data.optString("tenant_id", "").trim()
                .ifEmpty { data.optJSONObject("vpn_policy")?.optString("tenant_id", "").orEmpty().trim() }
            store.updateTenantIdIfPresent(tenantFromConfig)
            val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
                rawJson = resp.body,
                serverBaseUrl = base,
                fallbackProfile = store.loadProfileOffline(),
                nowEpochMs = currentNowEpochMs()
            )
            store.saveLastRawConfig(resp.body)
            store.saveProfileOffline(bundle.profile)
            bundle
        }
    }

    fun sendHeartbeat(
        snapshot: SmartConnectionSnapshot,
        tvAppPackage: String,
        fallbackPrimaryDownloadPackage: String = "",
        isScreenOn: Boolean = true,
        accessibilityEnabled: Boolean = false,
        usageStatsEnabled: Boolean = false,
        quarantineEnabled: Boolean = false,
        quarantineBlocksCount: Int = 0,
        dnsShieldEnabled: Boolean = false,
        dnsShieldActive: Boolean = false,
        tvAppCrashRestarts24h: Int = 0,
        storageTopApps: JSONArray? = null
    ): HeartbeatOutcome {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) return HeartbeatOutcome(ok = false)

        val net = http.inspectPhysicalNetwork()
        val memStorage = readMemoryAndStorageMb()
        val effectiveTvPkg = resolveEffectiveTvAppPackage(
            configuredPackage = tvAppPackage,
            primaryDownloadPackage = fallbackPrimaryDownloadPackage,
            activeTvPackage = snapshot.activeTvPackage
        )
        val tvAppInstalled = effectiveTvPkg.isNotBlank() && appsRepo.isPackageInstalled(effectiveTvPkg)
        val tvAppVersion = if (tvAppInstalled) appsRepo.getPackageVersionName(effectiveTvPkg).orEmpty() else ""
        val tvAppVersionCode = if (tvAppInstalled) appsRepo.getPackageVersionCode(effectiveTvPkg) else 0
        val tvAppCertSha256 = if (tvAppInstalled) {
            runCatching { packageInspector.getSigningCertificateSha256(effectiveTvPkg)?.lowercase(Locale.US) }.getOrNull().orEmpty()
        } else {
            ""
        }
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(context)
        val isDefaultHome = runCatching { appsRepo.isDefaultHomeLauncher() }.getOrDefault(false)
        val uptimeSec = runCatching { SystemClock.elapsedRealtime() / 1_000L }.getOrDefault(0L).coerceAtLeast(0L)
        val clockSkewSec = DeviceDiagnosticsCollector.computeClockSkewSeconds(syncedClock)
        val installNonMarketApps = DeviceDiagnosticsCollector.readInstallNonMarketAppsFlag(context)
        val screenOnNow = DeviceDiagnosticsCollector.readIsScreenOn(context, isScreenOn)
        val thirdPartyVpnActive = runCatching {
            thirdPartyVpnDetector.detect(ownTunnelActive = snapshot.vpnActive).isActive
        }.getOrDefault(false)

        val body = JSONObject()
            .put("state", snapshot.state.name)
            .put("is_playing", snapshot.activeTvPackage != null)
            .put("direct_ok", snapshot.directOk)
            .put("vpn_active", snapshot.vpnActive)
            .put("network_type", net.medium.name)
            .put("wifi_rssi", net.wifiRssiDbm)
            .put("local_ip", net.localIp ?: "")
            .put("vpn_server_id", snapshot.activeServerId)
            .put("ram_mb", memStorage.ramTotalMb)
            .put("ram_free_mb", memStorage.ramFreeMb)
            .put("ram_spoofed", memStorage.ramSpoofed)
            .put("storage_total_mb", memStorage.storageTotalMb)
            .put("storage_free_mb", memStorage.storageFreeMb)
            .put("storage_spoofed", memStorage.storageSpoofed)
            .put("tv_app_package", effectiveTvPkg)
            .put("tv_app_installed", tvAppInstalled)
            .put("tv_app_version", tvAppVersion)
            .put("tv_app_version_code", tvAppVersionCode)
            .put("tv_app_cert_sha256", tvAppCertSha256)
            .put("is_default_home", isDefaultHome)
            .put("uptime_sec", uptimeSec)
            .put("clock_skew_sec", clockSkewSec)
            .put("install_non_market_apps", installNonMarketApps)
            .put("is_screen_on", screenOnNow)
            .put("third_party_vpn_active", thirdPartyVpnActive)
            .put("engine_reason_code", snapshot.lastReasonCode)
            .put("device_owner_active", isDeviceOwner)
            .put("is_device_owner", isDeviceOwner)
            .put("launcher_version", BuildConfig.VERSION_NAME)
            .put("launcher_version_code", BuildConfig.VERSION_CODE)
            .put("accessibility_enabled", accessibilityEnabled)
            .put("usage_stats_enabled", usageStatsEnabled)
            .put("quarantine_enabled", quarantineEnabled)
            .put("quarantine_blocks_count", quarantineBlocksCount.coerceAtLeast(0))
            .put("dns_shield_enabled", dnsShieldEnabled)
            .put("dns_shield_active", dnsShieldActive && snapshot.vpnActive)
            .put("tv_app_crash_restarts_24h", tvAppCrashRestarts24h.coerceAtLeast(0))
        if (storageTopApps != null) {
            body.put("storage_top_apps", storageTopApps)
        }

        val respResult = http.postJson("$base/api/v1/device/heartbeat", body.toString(), bearerToken = token)
        val resp = respResult.getOrNull()
        if (resp == null) {
            eventLog?.warn(
                "NETWORK",
                "HEARTBEAT_IO_ERROR",
                respResult.exceptionOrNull()?.message ?: "Sem resposta do servidor no heartbeat"
            )
            return HeartbeatOutcome(ok = false)
        }
        if (resp.statusCode !in 200..299) {
            syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
            eventLog?.warn("NETWORK", "HEARTBEAT_HTTP_${resp.statusCode}", "Heartbeat rejeitado (HTTP ${resp.statusCode})")
            return HeartbeatOutcome(ok = false)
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
                            RemoteCommandEnvelope(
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
            val recommendedHbSeconds = data
                .optInt("recommended_heartbeat_interval_seconds", root.optInt("recommended_heartbeat_interval_seconds", 60))
                .let { if (it > 0) it else 60 }
            val fastPollActive = data.optBoolean(
                "support_fast_poll_active",
                recommendedHbSeconds in 5..59
            )
            HeartbeatOutcome(
                ok = true,
                licenseStatus = data.optString("license_status", ""),
                pendingCommands = commands,
                directRecoveryHint = data.optBoolean("direct_recovery_hint", false),
                recommendedDirectCheckIntervalSeconds = data
                    .optInt("recommended_direct_check_interval_seconds", 180)
                    .let { if (it > 0) it else 180 },
                recommendedHeartbeatIntervalSeconds = recommendedHbSeconds,
                supportFastPollActive = fastPollActive
            )
        } catch (_: Exception) {
            HeartbeatOutcome(ok = true)
        }
    }

    /**
     * Valida saúde real dos endpoints autorizados do serviço de TV a partir do backend/VPS
     * (fora da operadora bloqueada), via `POST /api/v1/device/vpn/probe-upstream` na rede direta.
     *
     * REGRA CRÍTICA (T30): se o backend estiver offline, sem token ou indisponível, retorna
     * fallback seguro (`reachable = true`, `BACKEND_OFFLINE_ASSUMED_OK`) para nunca derrubar
     * uma sessão VPN saudável durante queda do painel!
     */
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

        val endpointsJson = JSONArray()
        cleaned.forEach { endpointsJson.put(it) }
        val payload = JSONObject().put("endpoints", endpointsJson)

        val resp = http.postJson(
            "$base/api/v1/device/vpn/probe-upstream",
            payload.toString(),
            bearerToken = token
        ).getOrNull() ?: return EndpointProbeOutcome(
            reachable = true,
            errorCode = "BACKEND_OFFLINE_ASSUMED_OK"
        )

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
            val latencyMs = if (data.has("latency_ms") && !data.isNull("latency_ms")) {
                data.optLong("latency_ms")
            } else {
                null
            }
            val httpStatusCode = when {
                data.has("http_status_code") && !data.isNull("http_status_code") -> data.optInt("http_status_code")
                data.has("http_status") && !data.isNull("http_status") -> data.optInt("http_status")
                else -> null
            }
            val dnsFailed = data.optBoolean("dns_failed", false)
            val timeoutOrReset = data.optBoolean("timeout_or_reset", false)
            val serverGlobalOutageSuspected = data.optBoolean(
                "server_global_outage_suspected",
                data.optBoolean(
                    "outage_suspected",
                    !reachable && (httpStatusCode == null || httpStatusCode in 500..599)
                )
            )
            val errorCode = data.optString("error_code", "").trim().ifEmpty {
                if (reachable) null else "UPSTREAM_UNREACHABLE_VIA_BACKEND"
            }
            EndpointProbeOutcome(
                reachable = reachable,
                latencyMs = latencyMs,
                httpStatusCode = httpStatusCode,
                dnsFailed = dnsFailed,
                timeoutOrReset = timeoutOrReset,
                serverGlobalOutageSuspected = serverGlobalOutageSuspected,
                errorCode = errorCode
            )
        } catch (_: Exception) {
            EndpointProbeOutcome(reachable = true, errorCode = "BACKEND_OFFLINE_ASSUMED_OK")
        }
    }

    fun requestVpnSession(selectedServer: VpnServerProfile, targetPackages: Set<String>): VpnPeerConfig? {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        val targetPkg = targetPackages.firstOrNull() ?: return null
        if (token.isBlank()) return null

        val body = JSONObject()
            .put("trigger_reason", "ROUTE_RECOVERY_ELIGIBLE")
            .put("package_name", targetPkg)
            .put("preferred_server_id", selectedServer.id)

        val resp = http.postJson("$base/api/v1/device/vpn/session/start", body.toString(), bearerToken = token).getOrNull()
            ?: return null
        if (resp.statusCode !in 200..299) return null

        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            val keys = store.getOrCreateWireGuardKeyPair()
            val parsed = parseVpnPeerConfig(data, selectedServer, keys.privateKeyBase64)
            val peerObj = data.optJSONObject("peer")
            val shieldActive = peerObj?.optBoolean("dns_shield_active", parsed.dnsV4 == "10.90.1.1" && parsed.dnsV4Secondary == null)
                ?: (parsed.dnsV4 == "10.90.1.1" && parsed.dnsV4Secondary == null)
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

    fun sendCommandAck(ack: CommandExecutionAck) {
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

    /**
     * Envia o relatório estruturado de limpeza (`POST /api/v1/device/clean-report`)
     * SEMPRE via rede física direta (`DirectNetworkHttpClient`, nunca via VPN).
     */
    fun reportDeviceClean(report: CleanExecutionReport): Boolean {
        val token = store.getDeviceToken()
        val base = store.getServerUrl()
        if (token.isBlank()) return false
        val resp = http.postJson(
            "$base/api/v1/device/clean-report",
            report.toApiJson().toString(),
            bearerToken = token
        ).getOrNull() ?: return false
        return resp.statusCode in 200..299
    }

    /**
     * Envia o relatório completo de Raio-X Remoto (`POST /api/v1/device/diagnostics-report`)
     * SEMPRE via rede física direta (`DirectNetworkHttpClient`, nunca via VPN).
     */
    fun reportDeviceDiagnostics(payload: JSONObject): Pair<Boolean, String> {
        val token = store.getDeviceToken()
        val base = store.getServerUrl().trim().removeSuffix("/")
        if (token.isBlank() || base.isBlank()) {
            return false to "DEVICE_NOT_ENROLLED"
        }
        val respResult = http.postJson(
            "$base/api/v1/device/diagnostics-report",
            payload.toString(),
            bearerToken = token
        )
        val resp = respResult.getOrNull()
            ?: return false to (respResult.exceptionOrNull()?.message ?: "NETWORK_IO_ERROR")
        if (resp.statusCode !in 200..299) {
            syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
            return false to "HTTP_${resp.statusCode}"
        }
        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            syncClockFromResponse(data, resp.serverDateHeaderEpochMs)
            val snapshotId = data.optString("snapshot_id", "").trim().ifEmpty { "ok" }
            true to snapshotId
        } catch (_: Exception) {
            true to "ok"
        }
    }

    /**
     * [v5.1.0] Envia pedido de ajuda SOS ("Preciso de Ajuda") via rede física direta (`NOT_VPN`),
     * com histórico do auto-conserto e Raio-X rápido embutido opcional.
     */
    fun sendHelpRequest(
        reason: String,
        autoRepairAttempted: Boolean,
        autoRepairResolved: Boolean,
        autoRepairSteps: List<JSONObject>,
        diagnosticsReport: JSONObject? = null
    ): HelpRequestOutcome {
        val token = store.getDeviceToken()
        val base = store.getServerUrl().trim().removeSuffix("/")
        if (token.isBlank() || base.isBlank()) {
            return HelpRequestOutcome(
                ok = false,
                errorCode = "DEVICE_NOT_ENROLLED",
                supportMessage = "Esta TV ainda não está vinculada ao painel do seu revendedor."
            )
        }
        val payload = buildHelpRequestPayload(
            reason = reason,
            autoRepairAttempted = autoRepairAttempted,
            autoRepairResolved = autoRepairResolved,
            autoRepairSteps = autoRepairSteps,
            diagnosticsReport = diagnosticsReport
        )
        val respResult = http.postJson(
            urlString = "$base/api/v1/device/help-request",
            jsonBody = payload.toString(),
            bearerToken = token,
            connectTimeoutMs = 8_000,
            readTimeoutMs = 12_000
        )
        val resp = respResult.getOrNull()
        if (resp == null) {
            eventLog?.warn(
                "NETWORK",
                "HELP_REQUEST_IO_ERROR",
                respResult.exceptionOrNull()?.message ?: "Sem conexão ao enviar pedido de ajuda"
            )
            return HelpRequestOutcome(
                ok = false,
                errorCode = "NETWORK_IO_ERROR",
                supportMessage = "Não foi possível falar com o servidor agora. Verifique seu Wi-Fi ou cabo de rede."
            )
        }
        runCatching {
            val root = JSONObject(resp.body)
            syncClockFromResponse(root.optJSONObject("data") ?: root, resp.serverDateHeaderEpochMs)
        }.onFailure {
            syncClockFromResponse(null, resp.serverDateHeaderEpochMs)
        }
        val parsed = parseHelpRequestResponse(resp.statusCode, resp.body)
        if (parsed.ok) {
            store.setLastHelpRequestAtMs(currentNowEpochMs())
            eventLog?.info("SUPPORT", "SOS_HELP_REQUEST_SENT", "id=${parsed.id} status=${parsed.status}")
        } else {
            eventLog?.warn("SUPPORT", "SOS_HELP_REQUEST_FAILED", "${parsed.errorCode}: ${parsed.supportMessage}")
        }
        return parsed
    }

    // =========================================================================
    // [v5.0.0] Acesso Remoto Visual (HTTPS 100% fora da VPN, Zero Disco)
    // =========================================================================

    private fun resolveRemoteAssistUrl(customEndpoint: String?, defaultPath: String): String {
        val base = store.getServerUrl().trim().removeSuffix("/")
        val custom = customEndpoint?.trim().orEmpty()
        if (custom.isEmpty()) return "$base$defaultPath"
        if (custom.startsWith("https://", ignoreCase = true) || custom.startsWith("http://", ignoreCase = true)) {
            return custom
        }
        val normalized = if (custom.startsWith("/")) custom else "/$custom"
        return "$base$normalized"
    }

    fun sendRemoteAssistConsent(
        sessionId: String,
        sessionToken: String,
        decision: String,
        controlCapable: Boolean,
        accessibilityEnabled: Boolean,
        gestureCapable: Boolean,
        screenWidth: Int,
        screenHeight: Int,
        captureWidth: Int,
        captureHeight: Int,
        reason: String? = null,
        customEndpoint: String? = null
    ): Result<HttpResponseData> {
        val token = store.getDeviceToken()
        if (token.isBlank()) return Result.failure(IllegalStateException("DEVICE_NOT_ENROLLED"))
        val url = resolveRemoteAssistUrl(customEndpoint, "/api/v1/device/remote-assist/$sessionId/consent")
        val body = JSONObject()
            .put("decision", decision)
            .put("control_capable", controlCapable)
            .put("accessibility_enabled", accessibilityEnabled)
            .put("gesture_capable", gestureCapable)
            .put("screen_width", screenWidth)
            .put("screen_height", screenHeight)
            .put("capture_width", captureWidth)
            .put("capture_height", captureHeight)
            .put("api_level", Build.VERSION.SDK_INT)
        if (!reason.isNullOrBlank()) {
            body.put("reason", reason)
        }
        return http.postJson(
            urlString = url,
            jsonBody = body.toString(),
            bearerToken = token,
            extraHeaders = mapOf("X-Assist-Token" to sessionToken),
            connectTimeoutMs = 5_000,
            readTimeoutMs = 6_000
        )
    }

    fun uploadRemoteAssistFrame(
        sessionId: String,
        sessionToken: String,
        jpegBytes: ByteArray,
        frameSeq: Long,
        frameWidth: Int,
        frameHeight: Int,
        customEndpoint: String? = null
    ): Result<HttpResponseData> {
        val token = store.getDeviceToken()
        if (token.isBlank()) return Result.failure(IllegalStateException("DEVICE_NOT_ENROLLED"))
        val url = resolveRemoteAssistUrl(customEndpoint, "/api/v1/device/remote-assist/$sessionId/frame")
        return http.postBytes(
            urlString = url,
            bytes = jpegBytes,
            contentType = "image/jpeg",
            bearerToken = token,
            extraHeaders = mapOf(
                "X-Assist-Token" to sessionToken,
                "X-Frame-Seq" to frameSeq.toString(),
                "X-Frame-Width" to frameWidth.toString(),
                "X-Frame-Height" to frameHeight.toString()
            ),
            connectTimeoutMs = 4_000,
            readTimeoutMs = 5_000
        )
    }

    fun pollRemoteAssistInputs(
        sessionId: String,
        sessionToken: String,
        afterSeq: Long,
        waitMs: Int = 1_500,
        customEndpoint: String? = null
    ): Result<HttpResponseData> {
        val token = store.getDeviceToken()
        if (token.isBlank()) return Result.failure(IllegalStateException("DEVICE_NOT_ENROLLED"))
        val baseUrl = resolveRemoteAssistUrl(customEndpoint, "/api/v1/device/remote-assist/$sessionId/inputs")
        val sep = if (baseUrl.contains("?")) "&" else "?"
        val clampedWait = waitMs.coerceIn(0, 1_500)
        val url = "${baseUrl}${sep}wait_ms=$clampedWait&after_seq=${afterSeq.coerceAtLeast(0L)}"
        return http.getJson(
            urlString = url,
            bearerToken = token,
            extraHeaders = mapOf("X-Assist-Token" to sessionToken),
            connectTimeoutMs = 4_000,
            readTimeoutMs = clampedWait + 4_000
        )
    }

    fun sendRemoteAssistEnded(
        sessionId: String,
        sessionToken: String,
        reason: String,
        details: String? = null,
        customEndpoint: String? = null
    ): Result<HttpResponseData> {
        val token = store.getDeviceToken()
        if (token.isBlank()) return Result.failure(IllegalStateException("DEVICE_NOT_ENROLLED"))
        val url = resolveRemoteAssistUrl(customEndpoint, "/api/v1/device/remote-assist/$sessionId/ended")
        val body = JSONObject().put("reason", reason)
        if (!details.isNullOrBlank()) {
            body.put("details", details.take(200))
        }
        return http.postJson(
            urlString = url,
            jsonBody = body.toString(),
            bearerToken = token,
            extraHeaders = mapOf("X-Assist-Token" to sessionToken),
            connectTimeoutMs = 4_000,
            readTimeoutMs = 5_000
        )
    }

    private data class MemoryAndStorageMb(
        val ramTotalMb: Long,
        val ramFreeMb: Long,
        val ramSpoofed: Boolean,
        val storageTotalMb: Long,
        val storageFreeMb: Long,
        val storageSpoofed: Boolean
    )

    private fun resolveEffectiveTvAppPackage(
        configuredPackage: String,
        primaryDownloadPackage: String,
        activeTvPackage: String?
    ): String {
        val configured = configuredPackage.trim()
        val primary = primaryDownloadPackage.trim()
        val active = activeTvPackage?.trim().orEmpty()
        return when {
            configured.isNotEmpty() && appsRepo.isPackageInstalled(configured) -> configured
            primary.isNotEmpty() && appsRepo.isPackageInstalled(primary) -> primary
            active.isNotEmpty() -> active
            configured.isNotEmpty() -> configured
            else -> primary
        }
    }

    private fun readMemoryAndStorageMb(): MemoryAndStorageMb {
        var activityTotalBytes = 0L
        var activityAvailBytes = 0L
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            activityTotalBytes = mi.totalMem
            activityAvailBytes = mi.availMem
        } catch (_: Exception) {
        }
        val has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
        val procMem = HardwareMemoryParser.readProcMemInfoFromSystem()
        val resolvedRam = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = procMem,
            activityTotalMemBytes = activityTotalBytes,
            activityAvailMemBytes = activityAvailBytes,
            has64BitAbi = has64BitAbi
        )
        var totalStorageMb = 0L
        var freeStorageMb = 0L
        try {
            val stat = StatFs(Environment.getDataDirectory().path)
            totalStorageMb = stat.totalBytes / (1024L * 1024L)
            freeStorageMb = stat.availableBytes / (1024L * 1024L)
        } catch (_: Exception) {
        }
        val storageSpoofed = HardwareMemoryParser.isStorageSpoofed(totalStorageMb, has64BitAbi)
        return MemoryAndStorageMb(
            ramTotalMb = resolvedRam.totalMb,
            ramFreeMb = resolvedRam.freeMb,
            ramSpoofed = resolvedRam.spoofedDetected,
            storageTotalMb = totalStorageMb,
            storageFreeMb = freeStorageMb,
            storageSpoofed = storageSpoofed
        )
    }

    companion object {
        /**
         * [P0-2] Detecção real de capacidade `VpnService`/`VpnDialogs` (substitui `isPackageInstalled("com.android.vpndialogs")`):
         * - Retorna `true` se já concedido (`prepare() == null`, inclusive Device Owner) ou se a Intent
         *   de consentimento resolve uma Activity real no PackageManager;
         * - Retorna `false` se `prepare()` lançar exceção ou se a ROM tiver stub `vpndialogs` sem Activity.
         */
        fun probeRealHasVpnService(context: Context): Boolean {
            val prep = runCatching { VpnService.prepare(context) }
            if (prep.isFailure) return false
            val consentIntent = prep.getOrNull() ?: return true
            return runCatching { consentIntent.resolveActivity(context.packageManager) != null }
                .getOrDefault(false)
        }

        /**
         * [P0-6] Extrai timestamp UTC autoritativo de `server_time_epoch_ms`, `server_time` (ISO-8601)
         * ou do cabeçalho HTTP `Date` como fallback, descartando qualquer valor abaixo de `minValidEpochMs`.
         */
        fun extractServerTimeEpochMs(
            data: JSONObject?,
            httpDateHeaderMs: Long? = null,
            minValidEpochMs: Long = BuildConfig.MIN_VALID_EPOCH_MS
        ): Long? {
            if (data != null) {
                val epochMs = data.optLong("server_time_epoch_ms", 0L)
                if (epochMs >= minValidEpochMs) return epochMs
                val iso = data.optString("server_time", "").trim()
                if (iso.isNotEmpty() && !iso.equals("null", ignoreCase = true)) {
                    val parsed = WhiteLabelConfigParser.parseIsoEpochMs(iso, 0L)
                    if (parsed >= minValidEpochMs) return parsed
                }
            }
            if (httpDateHeaderMs != null && httpDateHeaderMs >= minValidEpochMs) {
                return httpDateHeaderMs
            }
            return null
        }

        /**
         * [P1-3 / v5.0.0] Faz parsing do payload `POST /api/v1/device/vpn/session/start` incluindo
         * `dns_v4_secondary` (respeitando `null` explícito para DNS Shield `10.90.1.1`, com fallback
         * `9.9.9.9` apenas quando a chave está ausente no JSON) e `persistent_keepalive` (`10..60`).
         */
        fun parseVpnPeerConfig(
            data: JSONObject,
            selectedServer: VpnServerProfile,
            privateKeyBase64: String
        ): VpnPeerConfig {
            val srv = data.getJSONObject("server")
            val peer = data.getJSONObject("peer")
            val addressV6 = if (peer.has("address_v6") && !peer.isNull("address_v6")) {
                peer.optString("address_v6", "").trim()
                    .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            } else {
                null
            }
            val dnsV4 = peer.optString("dns_v4", "1.1.1.1").trim()
                .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) } ?: "1.1.1.1"
            val dnsV4Secondary = if (peer.has("dns_v4_secondary")) {
                if (peer.isNull("dns_v4_secondary")) {
                    null
                } else {
                    peer.optString("dns_v4_secondary", "").trim()
                        .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
                }
            } else {
                "9.9.9.9"
            }
            val dnsV6 = if (peer.has("dns_v6") && !peer.isNull("dns_v6")) {
                peer.optString("dns_v6", "").trim()
                    .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            } else {
                null
            }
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

        /**
         * [v5.1.0] Constrói payload canônico de `POST /api/v1/device/help-request` (100% puro JVM).
         */
        fun buildHelpRequestPayload(
            reason: String,
            autoRepairAttempted: Boolean,
            autoRepairResolved: Boolean,
            autoRepairSteps: List<JSONObject>,
            diagnosticsReport: JSONObject? = null
        ): JSONObject {
            val cleanReason = reason.trim().ifEmpty { "Cliente acionou Preciso de Ajuda na TV" }.take(500)
            val stepsArr = JSONArray()
            autoRepairSteps.take(20).forEach { stepObj ->
                stepsArr.put(stepObj)
            }
            return JSONObject().apply {
                put("reason", cleanReason)
                put("auto_repair_attempted", autoRepairAttempted)
                put("auto_repair_resolved", autoRepairResolved)
                put("auto_repair_steps", stepsArr)
                if (diagnosticsReport != null) {
                    put("diagnostics_report", diagnosticsReport)
                }
            }
        }

        /**
         * [v5.1.0] Faz parsing resiliente da resposta de `POST /api/v1/device/help-request` (100% puro JVM),
         * aceitando tanto JSON plano (`{ id, status, support_message }`) quanto envelope `{ data: {...} }`.
         */
        fun parseHelpRequestResponse(statusCode: Int, body: String): HelpRequestOutcome {
            if (statusCode !in 200..299) {
                val parsedErr = runCatching {
                    val root = JSONObject(body)
                    val errObj = root.optJSONObject("error")
                    val msg = errObj?.optString("message", "")?.trim().orEmpty()
                        .ifEmpty { root.optString("message", "").trim() }
                    val code = errObj?.optString("code", "")?.trim().orEmpty()
                        .ifEmpty { "HTTP_$statusCode" }
                    code to msg
                }.getOrNull()
                val friendly = parsedErr?.second?.takeIf { it.isNotEmpty() } ?: when (statusCode) {
                    429 -> "Pedido já enviado recentemente. Aguarde alguns instantes que seu suporte já foi avisado."
                    401, 403 -> "Esta TV precisa ser reativada junto ao suporte."
                    else -> "Servidor temporariamente indisponível. Tente novamente em instantes."
                }
                return HelpRequestOutcome(
                    ok = false,
                    errorCode = parsedErr?.first?.takeIf { it.isNotEmpty() } ?: "HTTP_$statusCode",
                    supportMessage = friendly
                )
            }
            return try {
                val root = JSONObject(body)
                val data = root.optJSONObject("data") ?: root
                val id = data.optString("id", "").trim()
                val status = data.optString("status", "OPEN").trim().ifEmpty { "OPEN" }
                val supportMsg = data.optString("support_message", "").trim()
                    .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
                    ?: DEFAULT_HELP_REQUEST_SUCCESS_MESSAGE
                HelpRequestOutcome(
                    ok = true,
                    id = id,
                    status = status,
                    supportMessage = supportMsg
                )
            } catch (_: Exception) {
                HelpRequestOutcome(
                    ok = true,
                    status = "OPEN",
                    supportMessage = DEFAULT_HELP_REQUEST_SUCCESS_MESSAGE
                )
            }
        }

        private const val DEFAULT_HELP_REQUEST_SUCCESS_MESSAGE =
            "Pedido enviado! Fique nesta tela que seu suporte já recebeu o alerta."
    }
}
