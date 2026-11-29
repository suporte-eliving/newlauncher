package com.newlauncher.tv.system

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.StatFs
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.cleaner.CleanExecutionReport
import com.newlauncher.tv.core.CommandExecutionAck
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteConfigBundle
import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.json.JSONArray
import org.json.JSONObject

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
    val recommendedDirectCheckIntervalSeconds: Int = 180
)

class BackendApiClient(
    private val context: Context,
    private val http: DirectNetworkHttpClient,
    private val store: DeviceCredentialsStore,
    private val appsRepo: InstalledAppsRepository
) {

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
                    .put("has_vpn_service", appsRepo.isPackageInstalled("com.android.vpndialogs"))
                    .put("supports_per_app_vpn", Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP)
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
                            fallbackProfile = store.loadProfileOffline()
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
                throw IllegalStateException("HTTP ${resp.statusCode} em /device/config")
            }
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
            val tenantFromConfig = data.optString("tenant_id", "").trim()
                .ifEmpty { data.optJSONObject("vpn_policy")?.optString("tenant_id", "").orEmpty().trim() }
            store.updateTenantIdIfPresent(tenantFromConfig)
            val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
                rawJson = resp.body,
                serverBaseUrl = base,
                fallbackProfile = store.loadProfileOffline()
            )
            store.saveLastRawConfig(resp.body)
            store.saveProfileOffline(bundle.profile)
            bundle
        }
    }

    fun sendHeartbeat(
        snapshot: SmartConnectionSnapshot,
        tvAppPackage: String,
        fallbackPrimaryDownloadPackage: String = ""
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
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(context)
        val body = JSONObject()
            .put("state", snapshot.state.name)
            .put("is_playing", snapshot.activeTvPackage != null)
            .put("direct_ok", snapshot.directOk)
            .put("vpn_active", snapshot.vpnActive)
            .put("network_type", net.medium.name)
            .put("wifi_rssi", net.wifiRssiDbm)
            .put("vpn_server_id", snapshot.activeServerId)
            .put("ram_mb", memStorage.ramTotalMb)
            .put("ram_free_mb", memStorage.ramFreeMb)
            .put("storage_total_mb", memStorage.storageTotalMb)
            .put("storage_free_mb", memStorage.storageFreeMb)
            .put("tv_app_package", effectiveTvPkg)
            .put("tv_app_version", appsRepo.getPackageVersionName(effectiveTvPkg) ?: "")
            .put("device_owner_active", isDeviceOwner)
            .put("is_device_owner", isDeviceOwner)
            .put("launcher_version", BuildConfig.VERSION_NAME)
            .put("launcher_version_code", BuildConfig.VERSION_CODE)

        val resp = http.postJson("$base/api/v1/device/heartbeat", body.toString(), bearerToken = token).getOrNull()
            ?: return HeartbeatOutcome(ok = false)
        if (resp.statusCode !in 200..299) return HeartbeatOutcome(ok = false)

        return try {
            val root = JSONObject(resp.body)
            val data = root.optJSONObject("data") ?: root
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
            HeartbeatOutcome(
                ok = true,
                licenseStatus = data.optString("license_status", ""),
                pendingCommands = commands,
                directRecoveryHint = data.optBoolean("direct_recovery_hint", false),
                recommendedDirectCheckIntervalSeconds = data
                    .optInt("recommended_direct_check_interval_seconds", 180)
                    .let { if (it > 0) it else 180 }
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
            val srv = data.getJSONObject("server")
            val peer = data.getJSONObject("peer")
            val keys = store.getOrCreateWireGuardKeyPair()
            VpnPeerConfig(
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
                privateKeyBase64 = keys.privateKeyBase64,
                addressV4 = peer.getString("address_v4"),
                addressV6 = peer.optString("address_v6", "").takeIf { it.isNotBlank() },
                dnsV4 = peer.optString("dns_v4", "1.1.1.1"),
                dnsV6 = peer.optString("dns_v6", "").takeIf { it.isNotBlank() },
                mtu = peer.optInt("mtu", 1280)
            )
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

    private data class MemoryAndStorageMb(
        val ramTotalMb: Long,
        val ramFreeMb: Long,
        val storageTotalMb: Long,
        val storageFreeMb: Long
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
        val procMem = HardwareMemoryParser.readProcMemInfoFromSystem()
        val resolvedRam = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = procMem,
            activityTotalMemBytes = activityTotalBytes,
            activityAvailMemBytes = activityAvailBytes,
            has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
        )
        var totalStorageMb = 0L
        var freeStorageMb = 0L
        try {
            val stat = StatFs(Environment.getDataDirectory().path)
            totalStorageMb = stat.totalBytes / (1024L * 1024L)
            freeStorageMb = stat.availableBytes / (1024L * 1024L)
        } catch (_: Exception) {
        }
        return MemoryAndStorageMb(resolvedRam.totalMb, resolvedRam.freeMb, totalStorageMb, freeStorageMb)
    }
}
