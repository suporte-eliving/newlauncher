package com.newlauncher.firevpn.service

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import com.newlauncher.firevpn.BuildConfig
import com.newlauncher.firevpn.core.FireVpnCommandActionHandler
import com.newlauncher.firevpn.core.FireVpnCompatibilityPolicy
import com.newlauncher.firevpn.core.FireVpnConfigBundle
import com.newlauncher.firevpn.core.FireVpnConfigParser
import com.newlauncher.firevpn.core.FireVpnGuardianLoopPolicy
import com.newlauncher.firevpn.core.FireVpnGuardianRunMode
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnRemoteCommand
import com.newlauncher.firevpn.core.FireVpnRemoteCommandExecutor
import com.newlauncher.firevpn.core.FireVpnStatusMapper
import com.newlauncher.firevpn.core.FireVpnStore
import com.newlauncher.firevpn.core.FireVpnUiState
import com.newlauncher.firevpn.core.FireVpnUpdate
import com.newlauncher.firevpn.core.FireVpnUpdateVerifier
import com.newlauncher.firevpn.network.DirectApkUpdater
import com.newlauncher.firevpn.network.DirectNonVpnHttpClient
import com.newlauncher.firevpn.network.FireEnrollOutcome
import com.newlauncher.firevpn.network.FireVpnApiClient
import com.newlauncher.smartvpn.SmartVpnCore
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Orquestrador singleton de processo do `NewLauncher Fire VPN v1.0.0`.
 * Conecta `:smart-vpn-core` (`SmartConnectionEngine` + `:vpn` `GoBackend`) ao Control Plane,
 * serviço guardião 24h (`FireVpnGuardianService`) e tela Leanback (`FireVpnActivity`).
 */
class FireVpnRuntime private constructor(context: Context) {

    val appContext: Context = context.applicationContext
    val store = FireVpnStore(appContext)
    val directHttp = DirectNonVpnHttpClient(appContext)
    val syncedClock = ServerSyncedClockProvider(
        persistedServerEpochMs = store.getLastServerEpochMs(),
        minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS,
        onServerTimeSynced = { epochMs -> store.saveLastServerEpochMs(epochMs) }
    )
    val api = FireVpnApiClient(appContext, directHttp, store, syncedClock)
    val apkUpdater = DirectApkUpdater(appContext, directHttp)
    val packageInspector = AndroidPackageInspector(appContext)
    private val thirdPartyVpnDetector = AndroidThirdPartyVpnDetector(appContext)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val vpnControlExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "firevpn-ctrl").apply { isDaemon = true }
    }
    val telemetryExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "firevpn-net").apply { isDaemon = true }
    }

    @Volatile
    private var currentBundle: FireVpnConfigBundle = FireVpnConfigBundle()

    @Volatile
    private var lastProbeSnapshot: IspBlockProbeSnapshot? = null

    @Volatile
    private var recommendedHeartbeatSec: Int = 60

    @Volatile
    private var fastPollActive: Boolean = false

    private val busyActionRef = AtomicReference("")
    private val hysteresisConfirmScheduled = AtomicBoolean(false)

    private val sessionCoordinator = object : VpnSessionCoordinator {
        override fun requestVpnPeerSession(
            selectedServer: VpnServerProfile,
            targetPackages: Set<String>
        ): VpnPeerConfig? = api.requestVpnSession(selectedServer, targetPackages)

        override fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry) {
            telemetryExecutor.execute { runCatching { api.reportVpnSessionEnded(telemetry) } }
        }

        override fun reportConnectivityEvent(event: ConnectivityEvent) {
            telemetryExecutor.execute { runCatching { api.reportConnectivityEvent(event) } }
        }

        override fun reportSecurityEvent(event: SecurityAuditEvent) {
            // Registrado via fluxo do motor; sem bloquear controle VPN
        }
    }

    val engine: SmartConnectionEngine = SmartVpnCore.createAndroidEngine(
        context = appContext,
        policySecretProvider = { store.getPolicyHmacSecret() },
        playerSignalSecretProvider = { store.getPolicyHmacSecret() },
        sessionCoordinator = sessionCoordinator,
        config = SmartConnectionConfig(
            persistentFixedMode = store.getVpnMode() == FireVpnMode.FIXED_24H
        ),
        networkProbe = SocketHttpNetworkProbe(
            vpnEndpointValidator = { endpoints -> api.probeUpstreamEndpoints(endpoints) }
        ),
        clock = syncedClock
    )

    private val commandExecutor = FireVpnRemoteCommandExecutor(
        expectedDeviceId = { store.getDeviceId() },
        hmacSecretProvider = { store.getCommandHmacSecret() },
        nonceStore = store,
        actionHandler = object : FireVpnCommandActionHandler {
            override fun execute(command: FireVpnRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                return handleRemoteCommand(command, payload)
            }
        },
        clockNowMs = { syncedClock.nowEpochMs() }
    )

    private val _uiState = MutableStateFlow(buildUiState())
    val uiState: StateFlow<FireVpnUiState> = _uiState.asStateFlow()

    init {
        refreshCapabilities()
        rehydrateOfflineConfig()
        scope.launch {
            engine.snapshotFlow.collect {
                publishUiState()
            }
        }
    }

    fun getRecommendedHeartbeatSeconds(): Int = if (fastPollActive) recommendedHeartbeatSec.coerceIn(5, 30) else recommendedHeartbeatSec.coerceIn(30, 120)

    fun hasVpnPermission(): Boolean = runCatching { VpnService.prepare(appContext) == null }.getOrDefault(false)

    fun isDeviceCompatible(): Boolean = FireVpnCompatibilityPolicy.isDeviceCompatible(
        apiLevel = Build.VERSION.SDK_INT,
        hasVpnService = FireVpnApiClient.probeRealHasVpnService(appContext)
    )

    fun isLicenseCurrentlyValid(): Boolean {
        if (!store.isEnrolled()) return false
        if (store.isLocked() || currentBundle.locked) return false
        val lic = currentBundle.license ?: return false
        return lic.isValid(syncedClock.nowEpochMs(), engine.snapshotFlow.value.controlPlaneOffline)
    }

    fun resolveGuardianRunMode(): FireVpnGuardianRunMode = FireVpnGuardianLoopPolicy.resolve(
        isEnrolled = store.isEnrolled(),
        isCompatible = isDeviceCompatible(),
        protectionEnabled = store.isProtectionEnabled(),
        licenseValid = isLicenseCurrentlyValid(),
        isLocked = store.isLocked() || currentBundle.locked,
        hasVpnPermission = hasVpnPermission()
    )

    fun canKeepGuardianServiceAlive(): Boolean =
        resolveGuardianRunMode() != FireVpnGuardianRunMode.STOP_SERVICE

    fun canRunGuardian(): Boolean =
        resolveGuardianRunMode() == FireVpnGuardianRunMode.FULL_GUARDIAN

    fun getPrimaryTvPackage(): String {
        val fromBundle = currentBundle.tvAppPackage.trim()
        if (fromBundle.isNotEmpty() && !ProtectedAppsPolicy.isProtected(fromBundle)) {
            return fromBundle
        }
        return BuildConfig.DEFAULT_TV_PACKAGE
    }

    fun refreshCapabilities() {
        val hasVpn = FireVpnApiClient.probeRealHasVpnService(appContext)
        val thirdParty = runCatching {
            thirdPartyVpnDetector.detect(ownTunnelActive = engine.snapshotFlow.value.vpnActive)
        }.getOrNull()
        engine.updateCapabilities(
            DeviceCapabilities(
                apiLevel = Build.VERSION.SDK_INT,
                hasVpnService = hasVpn,
                supportsPerAppVpn = FireVpnCompatibilityPolicy.isDeviceCompatible(Build.VERSION.SDK_INT, hasVpn),
                hasSharedUidLeakRisk = false,
                thirdPartyVpnActive = thirdParty?.isActive == true,
                thirdPartyVpnPackage = thirdParty?.detectedPackageOrSource,
                alwaysOnVpnEnabled = ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT,
                lockdownEnabled = ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT
            )
        )
    }

    private fun rehydrateOfflineConfig() {
        val raw = store.loadLastRawConfig() ?: return
        runCatching {
            val bundle = FireVpnConfigParser.parseConfigResponse(
                rawJson = raw,
                serverBaseUrl = store.getServerUrl(),
                fallbackMode = store.getVpnMode(),
                nowEpochMs = syncedClock.nowEpochMs()
            )
            applyConfigBundle(bundle, respectLocalModeOverride = true)
        }
    }

    private fun applyConfigBundle(bundle: FireVpnConfigBundle, respectLocalModeOverride: Boolean) {
        currentBundle = bundle
        store.saveLockState(bundle.locked, bundle.lockMessage)
        if (bundle.supportBannerMessage.isNotBlank()) {
            store.saveSupportBanner(bundle.supportBannerMessage)
        }
        if (!respectLocalModeOverride) {
            store.setVpnMode(bundle.fireVpnConfig.vpnOperationMode)
        }
        store.setDnsShieldEnabled(bundle.shieldConfig.dnsShieldEnabled)

        val effectiveMode = store.getVpnMode()
        engine.setPersistentFixedMode(effectiveMode == FireVpnMode.FIXED_24H)
        engine.updateAvailableServers(bundle.vpnServers)
        engine.updateLicense(bundle.license)
        engine.updatePolicy(bundle.vpnPolicy)

        if (bundle.locked || !isLicenseCurrentlyValid()) {
            if (engine.snapshotFlow.value.vpnActive) {
                engine.disconnectVpn(VpnEndReason.LICENSE_SUSPENDED)
            }
        }
        publishUiState()
    }

    fun activateWithCode(rawCode: String, onDone: (FireEnrollOutcome) -> Unit) {
        telemetryExecutor.execute {
            setBusy("Validando código de ativação...")
            val outcome = api.enrollDevice(rawCode)
            if (outcome.success) {
                outcome.bundle?.let { applyConfigBundle(it, respectLocalModeOverride = false) }
                // Auto-reconciliação de certificado do app de TV: 1 heartbeat imediato + GET /device/config
                runCatching {
                    api.sendHeartbeat(
                        snapshot = engine.snapshotFlow.value,
                        tvAppPackage = getPrimaryTvPackage(),
                        vpnMode = store.getVpnMode(),
                        dnsShieldEnabled = store.isDnsShieldEnabled(),
                        dnsShieldActive = store.isDnsShieldActive(),
                        isScreenOn = true
                    )
                }
                syncConfigBlocking(applyRemoteMode = false)
                if (canKeepGuardianServiceAlive()) {
                    FireVpnGuardianService.startIfEligible(appContext, "ENROLL_SUCCESS")
                }
            }
            setBusy("")
            publishUiState()
            onDone(outcome)
        }
    }

    fun syncConfigNow(applyRemoteMode: Boolean = true, onDone: ((Boolean, String) -> Unit)? = null) {
        telemetryExecutor.execute {
            setBusy("Sincronizando com o servidor...")
            val (ok, msg) = syncConfigBlocking(applyRemoteMode = applyRemoteMode)
            setBusy("")
            publishUiState()
            onDone?.invoke(ok, msg)
        }
    }

    fun syncConfigBlocking(applyRemoteMode: Boolean = true): Pair<Boolean, String> {
        if (!store.isEnrolled()) return false to "Dispositivo não ativado."
        val previousMode = store.getVpnMode()
        val wasLicenseValid = isLicenseCurrentlyValid()
        val result = api.fetchDeviceConfig()
        return result.fold(
            onSuccess = { bundle ->
                engine.setControlPlaneOffline(false)
                applyConfigBundle(bundle, respectLocalModeOverride = !applyRemoteMode)
                val nextMode = store.getVpnMode()
                if (!isLicenseCurrentlyValid()) {
                    // Corta túnel VPN imediatamente, MAS mantém FireVpnGuardianService em modo standby polling
                    // para receber UNLOCK_LAUNCHER / REFRESH_LICENSE assim que o cliente pagar o PIX!
                    if (engine.snapshotFlow.value.vpnActive) {
                        val endReason = if (store.isLocked() || bundle.locked) {
                            VpnEndReason.LICENSE_REVOKED
                        } else {
                            VpnEndReason.LICENSE_EXPIRED
                        }
                        engine.disconnectVpn(endReason)
                    }
                } else if (canRunGuardian() && (!wasLicenseValid || (applyRemoteMode && nextMode != previousMode))) {
                    FireVpnGuardianService.startIfEligible(appContext, "REMOTE_CONFIG_SYNC")
                    vpnControlExecutor.execute { reconcileProtectionState(isScreenOn = true, trigger = "REMOTE_MODE_SYNC") }
                }
                true to "Configuração sincronizada com sucesso."
            },
            onFailure = { err ->
                engine.setControlPlaneOffline(true)
                publishUiState()
                false to (err.message ?: "Não foi possível sincronizar agora.")
            }
        )
    }

    fun sendHeartbeatAndProcessCommands(isScreenOn: Boolean) {
        if (!store.isEnrolled()) return
        val outcome = api.sendHeartbeat(
            snapshot = engine.snapshotFlow.value,
            tvAppPackage = getPrimaryTvPackage(),
            vpnMode = store.getVpnMode(),
            dnsShieldEnabled = store.isDnsShieldEnabled(),
            dnsShieldActive = store.isDnsShieldActive(),
            isScreenOn = isScreenOn
        )
        if (!outcome.ok) {
            engine.setControlPlaneOffline(true)
            publishUiState()
            return
        }
        engine.setControlPlaneOffline(false)
        recommendedHeartbeatSec = outcome.recommendedHeartbeatIntervalSeconds
        fastPollActive = outcome.supportFastPollActive

        // Se o backend informou licença expirada/suspensa/revogada, corta túnel VPN imediatamente
        // MAS mantém o serviço guardião em modo standby polling leve (sem VPN!) para receber REFRESH_LICENSE / UNLOCK_LAUNCHER!
        val wasLicenseValid = isLicenseCurrentlyValid()
        val hbStatus = runCatching { LicenseStatus.valueOf(outcome.licenseStatus) }.getOrNull()
        if (hbStatus != null && hbStatus != LicenseStatus.ACTIVE) {
            val baseLic = currentBundle.license ?: LicenseSnapshot(
                licenseId = "hb-sync",
                deviceId = store.getDeviceId(),
                status = hbStatus,
                startsAtEpochMs = syncedClock.nowEpochMs() - 60_000L,
                expiresAtEpochMs = syncedClock.nowEpochMs() - 1_000L
            )
            val updatedLic = baseLic.copy(status = hbStatus)
            currentBundle = currentBundle.copy(license = updatedLic)
            engine.updateLicense(updatedLic)
            if (engine.snapshotFlow.value.vpnActive) {
                val endReason = when (hbStatus) {
                    LicenseStatus.REVOKED -> VpnEndReason.LICENSE_REVOKED
                    LicenseStatus.EXPIRED -> VpnEndReason.LICENSE_EXPIRED
                    else -> VpnEndReason.LICENSE_SUSPENDED
                }
                engine.disconnectVpn(endReason)
            }
            publishUiState()
        } else if (hbStatus == LicenseStatus.ACTIVE && !wasLicenseValid && !store.isLocked() && !currentBundle.locked) {
            // Licença renovada detectada via heartbeat (ex.: pagamento PIX confirmado): sincroniza config imediatamente!
            syncConfigBlocking(applyRemoteMode = true)
        }

        // Processa comandos remotos pendentes validando HMAC + nonce + expiração
        for (env in outcome.pendingCommands) {
            val ack = commandExecutor.process(env)
            api.sendCommandAck(ack)
        }
        publishUiState()
    }

    fun setProtectionEnabled(enabled: Boolean) {
        store.setProtectionEnabled(enabled)
        publishUiState()
        vpnControlExecutor.execute {
            if (!enabled) {
                engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                FireVpnGuardianService.stopService(appContext)
            } else if (canRunGuardian()) {
                FireVpnGuardianService.startIfEligible(appContext, "USER_ENABLED")
                reconcileProtectionState(isScreenOn = true, trigger = "USER_ENABLE")
            }
            publishUiState()
        }
    }

    fun setVpnMode(mode: FireVpnMode) {
        val changed = store.getVpnMode() != mode
        store.setVpnMode(mode)
        engine.setPersistentFixedMode(mode == FireVpnMode.FIXED_24H)
        publishUiState()
        vpnControlExecutor.execute {
            if (canRunGuardian()) {
                FireVpnGuardianService.startIfEligible(appContext, "MODE_CHANGED")
                if (mode == FireVpnMode.FIXED_24H) {
                    ensureFixed24hTunnelUp("USER_MODE_FIXED_24H")
                } else if (changed && engine.snapshotFlow.value.vpnActive) {
                    // Ao voltar de Fixa 24h para Automática, desconecta e testa rota direta!
                    engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                    runAutoOnBlockCycle(forceProbe = true)
                }
            }
            publishUiState()
        }
        telemetryExecutor.execute { sendHeartbeatAndProcessCommands(isScreenOn = true) }
    }

    fun setAutoStartOnBoot(enabled: Boolean) {
        store.setAutoStartOnBoot(enabled)
        publishUiState()
    }

    fun setDnsShieldEnabled(enabled: Boolean) {
        store.setDnsShieldEnabled(enabled)
        publishUiState()
        telemetryExecutor.execute {
            // Atualiza o backend primeiro via heartbeat para /vpn/session/start entregar 10.90.1.1
            api.sendHeartbeat(
                snapshot = engine.snapshotFlow.value,
                tvAppPackage = getPrimaryTvPackage(),
                vpnMode = store.getVpnMode(),
                dnsShieldEnabled = enabled,
                dnsShieldActive = store.isDnsShieldActive(),
                isScreenOn = true
            )
            vpnControlExecutor.execute {
                if (engine.snapshotFlow.value.vpnActive && canRunGuardian()) {
                    val tvPkg = getPrimaryTvPackage()
                    engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                    if (store.getVpnMode() == FireVpnMode.FIXED_24H) {
                        engine.activateSelectiveVpnManually(tvPkg, "DNS_SHIELD_REAPPLY")
                    } else {
                        engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true, triggerHint = "DNS_SHIELD_REAPPLY")
                    }
                }
                publishUiState()
            }
        }
    }

    fun onVpnPermissionGranted() {
        refreshCapabilities()
        store.setProtectionEnabled(true)
        publishUiState()
        if (canRunGuardian()) {
            FireVpnGuardianService.startIfEligible(appContext, "VPN_PERMISSION_GRANTED")
            vpnControlExecutor.execute {
                reconcileProtectionState(isScreenOn = true, trigger = "PERMISSION_GRANTED")
                publishUiState()
            }
        }
    }

    fun reconcileProtectionState(isScreenOn: Boolean, trigger: String) {
        refreshCapabilities()
        if (!store.isEnrolled()) {
            if (engine.snapshotFlow.value.vpnActive) {
                engine.disconnectVpn(VpnEndReason.LICENSE_REVOKED)
            }
            FireVpnGuardianService.stopService(appContext)
            publishUiState()
            return
        }
        if (!isLicenseCurrentlyValid()) {
            // Para túnel VPN imediatamente, mas NÃO encerra FireVpnGuardianService:
            // o serviço segue em standby polling leve (sem VPN) para receber UNLOCK_LAUNCHER / REFRESH_LICENSE!
            if (engine.snapshotFlow.value.vpnActive) {
                val endReason = if (store.isLocked() || currentBundle.locked) {
                    VpnEndReason.LICENSE_REVOKED
                } else {
                    VpnEndReason.LICENSE_EXPIRED
                }
                engine.disconnectVpn(endReason)
            }
            publishUiState()
            return
        }
        if (!store.isProtectionEnabled() || !hasVpnPermission()) {
            if (engine.snapshotFlow.value.vpnActive) {
                engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
            }
            publishUiState()
            return
        }
        val net = directHttp.inspectPhysicalNetwork()
        if (!net.hasInternet) {
            publishUiState()
            return
        }

        val mode = store.getVpnMode()
        engine.setPersistentFixedMode(mode == FireVpnMode.FIXED_24H)

        if (mode == FireVpnMode.FIXED_24H) {
            ensureFixed24hTunnelUp(trigger)
        } else {
            if (!isScreenOn) {
                engine.onScreenOff()
            } else {
                runAutoOnBlockCycle(forceProbe = false)
            }
        }
        publishUiState()
    }

    private fun ensureFixed24hTunnelUp(trigger: String) {
        val tvPkg = getPrimaryTvPackage()
        if (ProtectedAppsPolicy.isProtected(tvPkg)) return
        if (!packageInspector.isPackageInstalled(tvPkg)) return
        if (!engine.snapshotFlow.value.vpnActive) {
            engine.activateSelectiveVpnManually(tvPkg, trigger)
        }
    }

    private fun runAutoOnBlockCycle(forceProbe: Boolean) {
        val tvPkg = getPrimaryTvPackage()
        if (ProtectedAppsPolicy.isProtected(tvPkg)) return
        if (!packageInspector.isPackageInstalled(tvPkg)) return

        val snap = engine.snapshotFlow.value
        if (!snap.vpnActive) {
            val state = engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = forceProbe, triggerHint = "GUARDIAN_24H")
            if (state == SmartConnectionState.ROUTE_FAILURE_SUSPECTED && hysteresisConfirmScheduled.compareAndSet(false, true)) {
                // Confirmação 2/2 após 2s (histerese anti-falso-positivo)
                vpnControlExecutor.schedule({
                    hysteresisConfirmScheduled.set(false)
                    if (canRunGuardian() && store.getVpnMode() == FireVpnMode.AUTO_ON_BLOCK) {
                        engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true, triggerHint = "GUARDIAN_HYSTERESIS_CONFIRM")
                        publishUiState()
                    }
                }, 2_000L, TimeUnit.MILLISECONDS)
            }
        } else {
            engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = forceProbe)
            engine.checkIdleTrafficShutdown()
        }
    }

    fun runManualBlockTest(onDone: (String) -> Unit) {
        vpnControlExecutor.execute {
            setBusy("Testando bloqueio de operadora (DNS vs DoH)...")
            val tvPkg = getPrimaryTvPackage()
            val probe = engine.runIspBlockProbeForPackage(tvPkg)
            lastProbeSnapshot = probe
            if (canRunGuardian() && store.getVpnMode() == FireVpnMode.AUTO_ON_BLOCK) {
                val st = engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true, triggerHint = "MANUAL_BLOCK_TEST")
                if (st == SmartConnectionState.ROUTE_FAILURE_SUSPECTED) {
                    runCatching { Thread.sleep(1_600L) }
                    engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true, triggerHint = "MANUAL_BLOCK_TEST_CONFIRM")
                }
            }
            val summary = when {
                probe.dnsHijackSuspected -> "Bloqueio DNS da operadora detectado (${probe.evidenceCode}). VPN seletiva acionada!"
                !probe.directTvOk && probe.controlPlaneOk -> "Bloqueio de rota detectado no App de TV (${probe.evidenceCode})."
                probe.directTvOk -> "Conexão direta limpa e sem bloqueio da operadora."
                else -> "Sem resposta direta. Verifique seu Wi-Fi ou cabo de rede."
            }
            setBusy("")
            publishUiState()
            onDone(summary)
        }
    }

    fun openTvApp(): Boolean {
        val pkg = getPrimaryTvPackage()
        if (pkg.isBlank() || !packageInspector.isPackageInstalled(pkg)) return false
        val pm = appContext.packageManager
        val intent = runCatching {
            pm.getLeanbackLaunchIntentForPackage(pkg) ?: pm.getLaunchIntentForPackage(pkg)
        }.getOrNull() ?: return false
        return try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            appContext.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun installPrimaryTvApp(onProgress: (String) -> Unit, onDone: (Boolean, String) -> Unit) {
        val update = currentBundle.primaryTvAppDownload
            ?: currentBundle.availableUpdates.firstOrNull { it.packageName.equals(getPrimaryTvPackage(), ignoreCase = true) }
        if (update == null) {
            onDone(false, "Nenhum link de instalação configurado para o App de TV no painel.")
            return
        }
        downloadAndInstallUpdate(update, onProgress, onDone)
    }

    fun checkAndInstallSelfUpdate(onProgress: (String) -> Unit, onDone: (Boolean, String) -> Unit) {
        telemetryExecutor.execute {
            syncConfigBlocking(applyRemoteMode = false)
            val fromList = currentBundle.availableUpdates.firstOrNull {
                it.packageName.equals(appContext.packageName, ignoreCase = true)
            }
            val fromFireCfg = currentBundle.fireVpnConfig.let { cfg ->
                val url = cfg.fireVpnDirectApkUrl.ifBlank { cfg.fireVpnApkUrl }
                if (cfg.fireVpnLatestVersionCode > BuildConfig.VERSION_CODE && url.isNotBlank()) {
                    FireVpnUpdate(
                        packageName = appContext.packageName,
                        versionCode = cfg.fireVpnLatestVersionCode,
                        versionName = cfg.fireVpnLatestVersion,
                        directDownloadUrl = url,
                        downloadViaVpn = false,
                        minApiLevel = 23
                    )
                } else {
                    null
                }
            }
            val candidate = fromList ?: fromFireCfg
            if (candidate == null) {
                onDone(true, "Seu NewLauncher Fire VPN já está atualizado (v${BuildConfig.VERSION_NAME}).")
                return@execute
            }
            val check = FireVpnUpdateVerifier.isUpdateEligible(
                update = candidate,
                installedVersionCode = BuildConfig.VERSION_CODE,
                deviceApiLevel = Build.VERSION.SDK_INT,
                selfPackageName = appContext.packageName
            )
            if (!check.valid) {
                onDone(true, check.message)
                return@execute
            }
            downloadAndInstallUpdate(candidate, onProgress, onDone)
        }
    }

    private fun downloadAndInstallUpdate(
        update: FireVpnUpdate,
        onProgress: (String) -> Unit,
        onDone: (Boolean, String) -> Unit
    ) {
        telemetryExecutor.execute {
            onProgress("Baixando ${update.packageName} fora da VPN...")
            val dl = apkUpdater.downloadAndVerify(update) { _, status -> onProgress(status) }
            if (!dl.ok || dl.apkFile == null) {
                onDone(false, dl.message)
                return@execute
            }
            val launched = apkUpdater.launchOfficialInstaller(dl.apkFile)
            onDone(
                launched,
                if (launched) "Instalador oficial aberto. Confirme a instalação na tela."
                else "Não foi possível abrir o instalador do sistema."
            )
        }
    }

    fun unlinkDevice(onDone: () -> Unit) {
        vpnControlExecutor.execute {
            engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
            engine.updatePolicy(null)
            engine.updateLicense(null)
            FireVpnGuardianService.stopService(appContext)
            store.clearAllForUnlink()
            currentBundle = FireVpnConfigBundle()
            lastProbeSnapshot = null
            publishUiState()
            onDone()
        }
    }

    fun onScreenStateChanged(screenOn: Boolean) {
        vpnControlExecutor.execute {
            if (!screenOn) {
                engine.onScreenOff()
            } else {
                engine.onScreenOn()
                reconcileProtectionState(isScreenOn = true, trigger = "SCREEN_ON")
            }
            publishUiState()
        }
    }

    fun onPhysicalNetworkLost() {
        vpnControlExecutor.execute {
            engine.onNetworkLost()
            publishUiState()
        }
    }

    fun onPhysicalNetworkAvailable() {
        vpnControlExecutor.execute {
            engine.onNetworkRestored()
            if (canRunGuardian()) {
                reconcileProtectionState(isScreenOn = true, trigger = "NETWORK_RESTORED")
            }
            publishUiState()
        }
    }

    fun onPackageChanged(action: String?, pkg: String?) {
        val norm = pkg?.trim().orEmpty()
        if (norm.isEmpty()) return
        vpnControlExecutor.execute {
            when (action) {
                Intent.ACTION_PACKAGE_REMOVED -> engine.onPackageRemoved(norm)
                Intent.ACTION_PACKAGE_REPLACED -> engine.onPackageReplaced(norm)
            }
            publishUiState()
        }
    }

    private fun handleRemoteCommand(command: FireVpnRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
        return when (command) {
            FireVpnRemoteCommand.SYNC_CONFIG,
            FireVpnRemoteCommand.RELOAD_VPN_POLICY,
            FireVpnRemoteCommand.REFRESH_LICENSE,
            FireVpnRemoteCommand.APPLY_THEME -> syncConfigBlocking(applyRemoteMode = true)

            FireVpnRemoteCommand.ENABLE_TV_VPN -> {
                val explicitPkg = payload.optString("package_name", "").trim()
                if (explicitPkg.isNotEmpty() && ProtectedAppsPolicy.isProtected(explicitPkg)) {
                    return false to "Pacote protegido '$explicitPkg' jamais pode entrar na VPN."
                }
                // Bug P0: sincroniza política assinada, certificados (trusted_cert_sha256s) e servidores antes de subir a VPN!
                syncConfigBlocking(applyRemoteMode = false)
                val targetPkg = explicitPkg.ifEmpty { getPrimaryTvPackage() }
                if (ProtectedAppsPolicy.isProtected(targetPkg)) {
                    return false to "Pacote protegido '$targetPkg' jamais pode entrar na VPN."
                }
                refreshCapabilities()
                if (!isLicenseCurrentlyValid()) {
                    publishUiState()
                    return false to "Licença vencida ou dispositivo bloqueado."
                }
                val modeRaw = payload.optString("vpn_operation_mode", "").ifBlank { payload.optString("vpn_mode", "") }
                val targetMode = if (modeRaw.isNotBlank()) FireVpnMode.fromWire(modeRaw, FireVpnMode.FIXED_24H) else FireVpnMode.FIXED_24H
                store.setVpnMode(targetMode)
                store.setProtectionEnabled(true)
                engine.setPersistentFixedMode(targetMode == FireVpnMode.FIXED_24H)
                if (!hasVpnPermission()) {
                    publishUiState()
                    return false to "Permissão VPN pendente no Fire TV Stick."
                }
                val st = engine.activateSelectiveVpnManually(targetPkg, "REMOTE_ENABLE_TV_VPN")
                FireVpnGuardianService.startIfEligible(appContext, "REMOTE_ENABLE_TV_VPN")
                publishUiState()
                val reason = engine.snapshotFlow.value.lastReasonCode
                (st == SmartConnectionState.VPN_ACTIVE) to "Estado VPN: ${st.name} ($reason)"
            }

            FireVpnRemoteCommand.DISCONNECT_VPN -> {
                val pauseGuardian = payload.optBoolean("pause_guardian", false)
                store.setVpnMode(FireVpnMode.AUTO_ON_BLOCK)
                engine.setPersistentFixedMode(false)
                if (pauseGuardian) {
                    store.setProtectionEnabled(false)
                    FireVpnGuardianService.stopService(appContext)
                }
                engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                publishUiState()
                true to "VPN desconectada com sucesso."
            }

            FireVpnRemoteCommand.SET_DNS_SHIELD -> {
                val enabled = payload.optBoolean("enabled", payload.optBoolean("dns_shield_enabled", true))
                setDnsShieldEnabled(enabled)
                true to "Escudo DNS atualizado para $enabled."
            }

            FireVpnRemoteCommand.RUN_NETWORK_DIAGNOSTIC,
            FireVpnRemoteCommand.CHECK_DIRECT_ROUTE,
            FireVpnRemoteCommand.COLLECT_DIAGNOSTICS -> {
                val tvPkg = getPrimaryTvPackage()
                val probe = engine.runIspBlockProbeForPackage(tvPkg)
                lastProbeSnapshot = probe
                if (canRunGuardian() && store.getVpnMode() == FireVpnMode.AUTO_ON_BLOCK) {
                    engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true, triggerHint = "REMOTE_DIAGNOSTIC")
                }
                publishUiState()
                true to "Probe: ${probe.evidenceCode} | directTvOk=${probe.directTvOk} | dnsHijack=${probe.dnsHijackSuspected}"
            }

            FireVpnRemoteCommand.LOCK_LAUNCHER,
            FireVpnRemoteCommand.REVOKE_AND_LOCK -> {
                val msg = payload.optString("message", "Dispositivo bloqueado pelo suporte.").trim()
                store.saveLockState(true, msg)
                currentBundle = currentBundle.copy(locked = true, lockMessage = msg)
                engine.disconnectVpn(VpnEndReason.LICENSE_REVOKED)
                // Bug P0: NÃO mata FireVpnGuardianService ao travar — para o túnel VPN mas mantém o loop leve
                // de heartbeat/polling ativo (sem VPN!) para receber UNLOCK_LAUNCHER e REFRESH_LICENSE após PIX!
                if (canKeepGuardianServiceAlive()) {
                    FireVpnGuardianService.startIfEligible(appContext, "LOCKED_STANDBY_POLL")
                }
                publishUiState()
                true to "Proteção bloqueada e túnel encerrado (aguardando liberação remota)."
            }

            FireVpnRemoteCommand.UNLOCK_LAUNCHER -> {
                store.saveLockState(false, "")
                currentBundle = currentBundle.copy(locked = false, lockMessage = "")
                syncConfigBlocking(applyRemoteMode = true)
                if (canRunGuardian()) {
                    FireVpnGuardianService.startIfEligible(appContext, "REMOTE_UNLOCK")
                    vpnControlExecutor.execute { reconcileProtectionState(isScreenOn = true, trigger = "REMOTE_UNLOCK") }
                }
                publishUiState()
                true to "Dispositivo desbloqueado."
            }

            FireVpnRemoteCommand.SHOW_SUPPORT_MESSAGE -> {
                val msg = payload.optString("body", "").ifBlank { payload.optString("message", "") }.trim()
                store.saveSupportBanner(msg)
                currentBundle = currentBundle.copy(supportBannerMessage = msg)
                publishUiState()
                true to "Aviso exibido na tela."
            }

            FireVpnRemoteCommand.OPEN_TV_APP -> {
                val opened = openTvApp()
                opened to if (opened) "App de TV aberto." else "App de TV não instalado."
            }

            FireVpnRemoteCommand.INSTALL_APK_REMOTE,
            FireVpnRemoteCommand.CHECK_APP_UPDATES -> {
                val upd = FireVpnConfigParser.parseRemoteInstallPayload(
                    payload = payload,
                    serverBaseUrl = store.getServerUrl(),
                    selfPackageName = appContext.packageName,
                    primaryTvPackage = getPrimaryTvPackage(),
                    currentVersionCode = BuildConfig.VERSION_CODE
                )
                if (upd != null) {
                    val dl = apkUpdater.downloadAndVerify(upd)
                    if (dl.ok && dl.apkFile != null) {
                        val launched = apkUpdater.launchOfficialInstaller(dl.apkFile)
                        launched to if (launched) "Instalador oficial iniciado." else "Falha ao abrir instalador."
                    } else {
                        false to dl.message
                    }
                } else {
                    syncConfigBlocking(applyRemoteMode = false)
                }
            }
        }
    }

    private fun setBusy(msg: String) {
        busyActionRef.set(msg)
        publishUiState()
    }

    fun publishUiState() {
        _uiState.value = buildUiState()
    }

    private fun buildUiState(): FireVpnUiState {
        val enrolled = store.isEnrolled()
        val compatible = isDeviceCompatible()
        val hasPerm = hasVpnPermission()
        val locked = store.isLocked() || currentBundle.locked
        val license = currentBundle.license
        val licenseValid = isLicenseCurrentlyValid()
        val protectionEnabled = store.isProtectionEnabled()
        val mode = store.getVpnMode()
        val net = directHttp.inspectPhysicalNetwork()
        val snapshot = engine.snapshotFlow.value
        val tvPkg = getPrimaryTvPackage()
        val tvInstalled = packageInspector.isPackageInstalled(tvPkg)
        val serverName = currentBundle.vpnServers.firstOrNull { it.id == snapshot.activeServerId }?.name
            ?: currentBundle.vpnServers.firstOrNull()?.name
            ?: ""

        val presentation = FireVpnStatusMapper.map(
            isEnrolled = enrolled,
            isCompatible = compatible,
            hasVpnPermission = hasPerm,
            isLocked = locked,
            licenseValid = licenseValid,
            protectionEnabled = protectionEnabled,
            mode = mode,
            snapshot = snapshot,
            networkOnline = net.hasInternet
        )

        return FireVpnUiState(
            enrolled = enrolled,
            deviceId = store.getDeviceId(),
            displayBrand = currentBundle.displayBrand.ifBlank { "NewLauncher Fire VPN" },
            mode = mode,
            protectionEnabled = protectionEnabled,
            autoStartOnBoot = store.isAutoStartOnBoot(),
            dnsShieldEnabled = store.isDnsShieldEnabled(),
            dnsShieldActive = store.isDnsShieldActive() && snapshot.vpnActive,
            hasVpnPermission = hasPerm,
            compatible = compatible,
            networkOnline = net.hasInternet,
            networkLabel = net.displayLabel(),
            license = license,
            licenseValid = licenseValid,
            locked = locked,
            lockMessage = store.getLockMessage().ifBlank { currentBundle.lockMessage },
            tvAppPackage = tvPkg,
            tvAppDisplayName = currentBundle.tvAppDisplayName.ifBlank { FireVpnConfigParser.resolveFriendlyTvName(tvPkg) },
            tvAppInstalled = tvInstalled,
            authorizedApps = currentBundle.authorizedApps,
            canInstallTvApp = currentBundle.primaryTvAppDownload != null,
            activeServerName = serverName,
            supportBannerMessage = store.getSupportBanner().ifBlank { currentBundle.supportBannerMessage },
            lastProbeSnapshot = lastProbeSnapshot,
            engineSnapshot = snapshot,
            busyActionMessage = busyActionRef.get(),
            statusPresentation = presentation
        )
    }

    companion object {
        @Volatile
        private var INSTANCE: FireVpnRuntime? = null

        fun getInstance(context: Context): FireVpnRuntime {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: FireVpnRuntime(context.applicationContext).also { INSTANCE = it }
            }
        }
    }
}
