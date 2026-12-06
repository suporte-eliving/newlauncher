package com.newlauncher.tv.system

import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.newlauncher.smartvpn.SmartVpnCore
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherActivity
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.accessibility.AccessibilityAutomationController
import com.newlauncher.tv.accessibility.AutomationTaskType
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.assist.RemoteAssistManager
import com.newlauncher.tv.cleaner.CleanSummaryCache
import com.newlauncher.tv.cleaner.DetectedThreat
import com.newlauncher.tv.cleaner.DeviceCleanerEngine
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import com.newlauncher.tv.core.AvailableUpdate
import com.newlauncher.tv.core.CommercialV3Bundle
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.CommonAppsResolver
import com.newlauncher.tv.core.DeliveredAppCredentials
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.DirectSupportMessage
import com.newlauncher.tv.core.HeartbeatScheduleController
import com.newlauncher.tv.core.LauncherLockState
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.UpdateVerifier
import com.newlauncher.tv.core.VpnConsentDecision
import com.newlauncher.tv.core.VpnConsentUiPolicy
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import com.newlauncher.tv.provisioning.ProvisioningExtrasParser
import com.newlauncher.tv.provisioning.QrProvisioningData
import com.newlauncher.tv.shield.QuarantineGuardPolicy
import com.newlauncher.tv.shield.SelfHealActionType
import com.newlauncher.tv.shield.TvAppSelfHealWatchdog
import com.newlauncher.tv.storage.AppStorageAndUsageCollector
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Runtime central do NewLauncher TV integrando:
 * - `:smart-vpn-core` (`SmartVpnCore.createAndroidEngine`) com VPN DESLIGADA por padrão
 * - Cache offline-first do perfil White Label
 * - Sincronização direta com `/api/v1/device/config` e `/api/v1/device/heartbeat`
 * - Executor seguro dos 21 comandos remotos predefinidos com anti-replay e ACK (inclui COLLECT_DIAGNOSTICS)
 * - Controle remoto silencioso de pacotes em Device Owner (`SilentPackageController`)
 * - Motor seguro de limpeza local (`DeviceCleanerEngine`) sem nunca ativar VPN.
 */
class NewLauncherAppRuntime private constructor(context: Context) {

    private val appContext = context.applicationContext
    val store = DeviceCredentialsStore(appContext)
    val syncedClock = ServerSyncedClockProvider(
        persistedServerEpochMs = store.getLastServerEpochMs(),
        minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS,
        onServerTimeSynced = { epochMs -> store.saveLastServerEpochMs(epochMs) }
    )
    val eventLog = DiagnosticEventLog(
        storageFile = resolveDiagnosticLogFile(appContext),
        nowEpochMsProvider = { syncedClock.nowEpochMs() }
    )
    val heartbeatSchedule = HeartbeatScheduleController()
    val directHttp = DirectNetworkHttpClient(appContext)
    val appsRepo = InstalledAppsRepository(appContext)
    val apiClient = BackendApiClient(appContext, directHttp, store, appsRepo, syncedClock, eventLog)
    val apkDownloader = DirectApkDownloader(appContext, directHttp, eventLog)
    val packageController = SilentPackageController(appContext, apkDownloader)

    // [v5.0.0 / v5.1.0] Pilares de Blindagem, Armazenamento Top 15, Auto-Cura Cache-Only e Acesso Remoto Visual WS
    val accessibilityController = AccessibilityAutomationController(clockNowMs = { syncedClock.nowEpochMs() })
    val quarantinePolicy = QuarantineGuardPolicy()
    val storageCollector = AppStorageAndUsageCollector(appContext)
    val selfHealWatchdog = TvAppSelfHealWatchdog()
    val remoteAssistManager = RemoteAssistManager(appContext, apiClient, syncedClock, eventLog, directHttp, store)

    @Volatile
    private var remoteAssistPolicyEnabled: Boolean = true

    @Volatile
    private var tvAppSelfHealCacheOnlyEnabled: Boolean = true

    @Volatile
    private var pendingRelaunchAfterCacheClearPkg: String? = null

    @Volatile
    private var cachedInstalledImePackages: Set<String> = emptySet()

    private val vpnCtrlThreadSeq = AtomicInteger(1)
    private val telemetryThreadSeq = AtomicInteger(1)

    /** [P1-5] Pool dedicado de controle VPN / Modo Turbo / sincronismo rápido (sem starvation por heartbeats/limpeza). */
    val vpnControlExecutor: ExecutorService = Executors.newFixedThreadPool(2) { runnable ->
        Thread(runnable, "nl-vpn-ctrl-${vpnCtrlThreadSeq.getAndIncrement()}").apply { isDaemon = true }
    }

    /** [P1-5] Pool dedicado para telemetria, heartbeats, eventos de conectividade e varredura do limpador. */
    val telemetryExecutor: ExecutorService = Executors.newFixedThreadPool(2) { runnable ->
        Thread(runnable, "nl-telemetry-${telemetryThreadSeq.getAndIncrement()}").apply { isDaemon = true }
    }

    /** Alias retrocompatível direcionado ao pool de telemetria. */
    val ioExecutor: ExecutorService
        get() = telemetryExecutor

    private val _profileFlow = MutableStateFlow(store.loadProfileOffline())
    val profileFlow: StateFlow<WhiteLabelProfile> = _profileFlow.asStateFlow()

    private val _availableUpdateFlow = MutableStateFlow<AvailableUpdate?>(null)
    val availableUpdateFlow: StateFlow<AvailableUpdate?> = _availableUpdateFlow.asStateFlow()

    private val _licenseFlow = MutableStateFlow<LicenseSnapshot?>(null)
    val licenseFlow: StateFlow<LicenseSnapshot?> = _licenseFlow.asStateFlow()

    private val _commercialV3Flow = MutableStateFlow(store.loadCommercialV3Offline())
    val commercialV3Flow: StateFlow<CommercialV3Bundle> = _commercialV3Flow.asStateFlow()

    private val _enrolledFlow = MutableStateFlow(store.isEnrolled())
    val enrolledFlow: StateFlow<Boolean> = _enrolledFlow.asStateFlow()

    private val _accessibilityEnabledFlow = MutableStateFlow(
        runCatching { NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext) }.getOrDefault(false)
    )
    val accessibilityEnabledFlow: StateFlow<Boolean> = _accessibilityEnabledFlow.asStateFlow()

    val cleanerEngine: DeviceCleanerEngine = DeviceCleanerEngine(
        context = appContext,
        store = store,
        apiClient = apiClient,
        authorizedTvPackagesProvider = { collectAuthorizedAndChosenPackages() },
        activeTvPackageProvider = { engine.snapshotFlow.value.activeTvPackage }
    )

    val diagnosticsCollector: DeviceDiagnosticsCollector = DeviceDiagnosticsCollector(
        context = appContext,
        directHttp = directHttp,
        store = store,
        appsRepo = appsRepo,
        cleanerEngine = cleanerEngine,
        syncedClock = syncedClock,
        eventLog = eventLog,
        storageCollector = storageCollector,
        ispBlockProbeProvider = { tvPkg -> engine.runIspBlockProbeForPackage(tvPkg) },
        selfHealEventsProvider = { store.getTvAppSelfHealEventsCount() }
    )

    private val activeRemoteCommandId = ThreadLocal<String?>()

    val cleanSummaryFlow: StateFlow<CleanSummaryCache> = cleanerEngine.summaryFlow

    private val _pendingRealtimeThreatFlow = MutableStateFlow<DetectedThreat?>(null)
    val pendingRealtimeThreatFlow: StateFlow<DetectedThreat?> = _pendingRealtimeThreatFlow.asStateFlow()

    fun clearPendingRealtimeThreat(packageName: String? = null) {
        val current = _pendingRealtimeThreatFlow.value ?: return
        if (packageName.isNullOrBlank() || current.packageName == packageName.trim()) {
            _pendingRealtimeThreatFlow.value = null
        }
    }

    private fun collectAuthorizedAndChosenPackages(): Set<String> {
        return buildSet {
            val prof = _profileFlow.value
            if (prof.tvAppPackage.isNotBlank()) add(prof.tvAppPackage.trim())
            _commercialV3Flow.value.primaryTvAppDownload?.packageName?.trim()
                ?.takeIf { it.isNotEmpty() }
                ?.let { add(it) }
            prof.licensedExtraApps.forEach { if (it.packageName.isNotBlank()) add(it.packageName.trim()) }
            prof.commonApps.forEach { if (it.isNotBlank()) add(it.trim()) }
            _commercialV3Flow.value.frontShortcuts.forEach { sc ->
                if (!sc.enabled) return@forEach
                if (sc.packageName.isNotBlank()) {
                    add(sc.packageName.trim())
                } else {
                    val iconKey = sc.iconType.trim().uppercase()
                    if (iconKey == "YOUTUBE") {
                        addAll(CommonAppsResolver.YOUTUBE_CANDIDATES)
                    } else {
                        CommonAppsResolver.resolveShortcutPackage(sc, emptySet())?.let { add(it) }
                    }
                }
            }
            engine.snapshotFlow.value.vpnAllowedPackages.forEach { if (it.isNotBlank()) add(it.trim()) }
            cleanerEngine.getCurrentPolicy().allowedFrontShortcutPackages.forEach {
                if (it.isNotBlank()) add(it.trim())
            }
        }
    }

    @Volatile
    var uiCommandCallbacks: UiCommandCallbacks? = null

    @Volatile
    var onVpnConsentRequiredForBoost: ((packageName: String) -> Unit)? = null

    @Volatile
    var onNetworkStatusChanged: (() -> Unit)? = null

    private val pendingRemoteVpnConsentRef = AtomicReference<String?>(null)

    fun setPendingRemoteVpnConsentPkg(packageName: String?) {
        pendingRemoteVpnConsentRef.set(packageName?.trim()?.takeIf { it.isNotEmpty() })
    }

    fun peekPendingRemoteVpnConsentPkg(): String? = pendingRemoteVpnConsentRef.get()

    fun consumePendingRemoteVpnConsentPkg(): String? = pendingRemoteVpnConsentRef.getAndSet(null)

    interface UiCommandCallbacks {
        fun onOpenTvRequested(packageName: String)
        fun onShowSupportMessage(message: String)
        fun onShowDirectMessage(message: DirectSupportMessage)
        fun onLauncherLockChanged(lockState: LauncherLockState)
        fun onRebootLauncherRequested()
        fun onClearCachesRequested()
        fun onAppsChanged() {}
        fun onAppCredentialsDelivered(
            credentials: DeliveredAppCredentials,
            autoOpenApp: Boolean,
            showOverlay: Boolean
        ) {}
        fun onRealtimeThreatDetected(threat: DetectedThreat, removedSilently: Boolean) {}
        fun onOpenAccessibilityGuideRequested(highlightFeatures: List<String>) {}
        fun onPendingAssistedCleanAvailable(packages: List<String>) {}
        fun onSuggestManualClearTvCache(packageName: String, relaunchAfter: Boolean) {}
    }

    private val sessionCoordinator = object : VpnSessionCoordinator {
        override fun requestVpnPeerSession(
            selectedServer: VpnServerProfile,
            targetPackages: Set<String>
        ): VpnPeerConfig? {
            return apiClient.requestVpnSession(selectedServer, targetPackages)
        }

        override fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry) {
            telemetryExecutor.execute { apiClient.reportVpnSessionEnded(telemetry) }
        }

        override fun reportConnectivityEvent(event: ConnectivityEvent) {
            if (event.newState == SmartConnectionState.VPN_FAILED ||
                event.newState == SmartConnectionState.DNS_FAILURE ||
                event.newState == SmartConnectionState.NETWORK_OFFLINE ||
                event.newState == SmartConnectionState.POLICY_RESTRICTED ||
                event.newState == SmartConnectionState.SERVICE_UNAVAILABLE ||
                event.newState == SmartConnectionState.DIRECT_DEGRADED ||
                event.newState == SmartConnectionState.VPN_ACTIVE
            ) {
                val lvl = when (event.newState) {
                    SmartConnectionState.VPN_ACTIVE -> "INFO"
                    SmartConnectionState.VPN_FAILED, SmartConnectionState.DNS_FAILURE -> "ERROR"
                    else -> "WARN"
                }
                val cat = if (event.vpnActive || event.newState.name.startsWith("VPN")) "VPN" else "NETWORK"
                eventLog.record(
                    level = lvl,
                    category = cat,
                    code = event.newState.name,
                    message = "${event.previousState.name}->${event.newState.name} (${event.reasonCode})"
                )
            }
            telemetryExecutor.execute { apiClient.reportConnectivityEvent(event) }
        }

        override fun reportSecurityEvent(event: SecurityAuditEvent) {
            Log.w(TAG, "SecurityAuditEvent: ${event.eventType} [${event.severity}] ${event.details}")
            eventLog.warn("VPN", event.eventType, "${event.packageName.orEmpty()} ${event.details}".trim())
        }
    }

    val engine: SmartConnectionEngine = SmartVpnCore.createAndroidEngine(
        context = appContext,
        policySecretProvider = { store.getPolicyHmacSecret() },
        playerSignalSecretProvider = { store.getPolicyHmacSecret() },
        sessionCoordinator = sessionCoordinator,
        config = SmartConnectionConfig(),
        networkProbe = SocketHttpNetworkProbe(
            vpnEndpointValidator = { endpoints -> apiClient.probeUpstreamEndpoints(endpoints) }
        ),
        clock = syncedClock
    )

    private val watchdogScheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "nl-smart-route-watchdog").apply { isDaemon = true }
    }
    private val watchdogLock = Any()
    private var watchdogFuture: ScheduledFuture<*>? = null
    private var fastPollHeartbeatFuture: ScheduledFuture<*>? = null
    private var hysteresisFuture: ScheduledFuture<*>? = null

    @Volatile
    private var isScreenOn: Boolean = true

    @Volatile
    private var processNetworkCallbackRegistered: Boolean = false

    private val processNetworkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            vpnControlExecutor.execute {
                drainPendingQrProvisioningIfNeeded()
                val prevSnap = engine.snapshotFlow.value
                engine.onNetworkRestored()
                val afterSnap = engine.snapshotFlow.value
                val activePkg = afterSnap.activeTvPackage
                if (activePkg != null &&
                    (prevSnap.state == SmartConnectionState.NETWORK_OFFLINE ||
                        prevSnap.state == SmartConnectionState.VPN_FAILED)
                ) {
                    val recovered = engine.evaluateExternalTvAppHealth(
                        packageName = activePkg,
                        forceProbe = true,
                        triggerHint = "NETWORK_RESTORED_PROCESS"
                    )
                    if (recovered == SmartConnectionState.ROUTE_FAILURE_SUSPECTED) {
                        scheduleHysteresisConfirmation(activePkg)
                    }
                }
            }
            onNetworkStatusChanged?.invoke()
        }

        override fun onLost(network: Network) {
            val net = directHttp.inspectPhysicalNetwork()
            if (!net.hasInternet) {
                vpnControlExecutor.execute { engine.onNetworkLost() }
            }
            onNetworkStatusChanged?.invoke()
        }
    }

    private val screenStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    isScreenOn = false
                    cancelPendingHysteresisConfirm()
                    eventLog.info("LAUNCHER", "SCREEN_OFF", "Tela apagada — reconciliando estado em standby")
                    vpnControlExecutor.execute {
                        engine.onScreenOff()
                        sendHeartbeatAndProcessCommandsAsync(force = true)
                    }
                }
                Intent.ACTION_SCREEN_ON -> {
                    isScreenOn = true
                    eventLog.info("LAUNCHER", "SCREEN_ON", "Tela acesa — reconciliando conectividade direta")
                    vpnControlExecutor.execute {
                        engine.onScreenOn()
                        sendHeartbeatAndProcessCommandsAsync(force = true)
                    }
                }
            }
        }
    }

    private val packageShieldReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val pkg = intent.data?.schemeSpecificPart?.trim().orEmpty()
            if (pkg.isEmpty() || pkg == appContext.packageName) return
            when (action) {
                Intent.ACTION_PACKAGE_ADDED -> {
                    val isReplacing = intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)
                    if (isReplacing) return
                    if (!cleanerEngine.getCurrentPolicy().realtimePackageShield) return
                    telemetryExecutor.execute {
                        runCatching { cleanerEngine.inspectNewlyInstalledPackage(pkg) }
                    }
                }
                Intent.ACTION_PACKAGE_REMOVED, Intent.ACTION_PACKAGE_FULLY_REMOVED -> {
                    clearPendingRealtimeThreat(pkg)
                }
            }
        }
    }

    val remoteCommandExecutor = RemoteCommandExecutor(
        expectedDeviceId = { store.getDeviceId() },
        hmacSecretProvider = { store.getCommandHmacSecret() },
        nonceStore = store,
        actionHandler = object : RemoteCommandActionHandler {
            override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                return handlePredefinedCommand(command, payload)
            }
        },
        clockNowMs = { syncedClock.nowEpochMs() }
    )

    init {
        eventLog.installUncaughtExceptionHook()
        eventLog.info(
            "LAUNCHER",
            "RUNTIME_STARTED",
            "NewLauncher TV v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) API=${Build.VERSION.SDK_INT}"
        )
        cleanerEngine.realtimeThreatListener = { threat, removedSilently ->
            eventLog.warn(
                "CLEANER",
                if (removedSilently) "THREAT_REMOVED_SILENTLY" else "THREAT_DETECTED",
                "${threat.packageName} (${threat.category})"
            )
            if (removedSilently) {
                clearPendingRealtimeThreat(threat.packageName)
            } else {
                _pendingRealtimeThreatFlow.value = threat
            }
            uiCommandCallbacks?.onRealtimeThreatDetected(threat, removedSilently)
        }
        refreshDeviceCapabilities()
        restoreCachedBundleOffline()
        registerScreenStateReceiver()
        registerPackageShieldReceiver()
        registerProcessNetworkObserver()
        startSmartRouteWatchdog()
        runStartupTurboMaintenanceAsync()
    }

    /**
     * [P0-8] Observador de rede física em escopo de processo (nunca desregistrado em Activity.onStop()),
     * assegurando chamada a `engine.onNetworkRestored()` e recuperação automática mesmo enquanto
     * o cliente está assistindo TV dentro do aplicativo externo.
     */
    private fun registerProcessNetworkObserver() {
        if (processNetworkCallbackRegistered) return
        try {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(req, processNetworkCallback)
            processNetworkCallbackRegistered = true
        } catch (_: Throwable) {
            // Ambiente de teste JVM sem ConnectivityManager Android real
        }
    }

    private fun runStartupTurboMaintenanceAsync() {
        telemetryExecutor.execute {
            refreshInstalledImePackagesCache()
            drainPendingQrProvisioningIfNeeded()
            if (NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)) {
                runCatching { cleanerEngine.applyDeviceOwnerShield() }
                runCatching { cleanerEngine.neutralizeKnownSystemDroppersSilently() }
            }
            if (cleanerEngine.getCurrentPolicy().autoBoostRamOnBoot) {
                runCatching { cleanerEngine.quickBoostRamForTv(activeTvPackage = null) }
            }
        }
    }

    // =========================================================================
    // [v5.0.0] Helpers de Blindagem, Acessibilidade, Self-Heal e QR OOBE
    // =========================================================================

    fun getProtectedTvPackagesSnapshot(): Set<String> = collectAuthorizedAndChosenPackages()

    fun getInstalledImePackagesSnapshot(): Set<String> {
        val current = cachedInstalledImePackages
        if (current.isNotEmpty()) return current
        return refreshInstalledImePackagesCache()
    }

    private fun refreshInstalledImePackagesCache(): Set<String> {
        val out = HashSet<String>()
        runCatching {
            val pm = appContext.packageManager
            val imeIntent = Intent("android.view.InputMethod")
            val services = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentServices(imeIntent, PackageManager.ResolveInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentServices(imeIntent, 0)
            }
            for (ri in services) {
                ri.serviceInfo?.packageName?.trim()?.takeIf { it.isNotEmpty() }?.let { out.add(it) }
            }
            val activeIme = Settings.Secure.getString(
                appContext.contentResolver,
                Settings.Secure.DEFAULT_INPUT_METHOD
            )?.substringBefore('/')?.trim()
            if (!activeIme.isNullOrEmpty()) out.add(activeIme)
        }
        cachedInstalledImePackages = out
        return out
    }

    fun onAccessibilityServiceConnected() {
        _accessibilityEnabledFlow.value = true
        store.setPendingOpenAccessibilityGuide(false)
        eventLog.info("ACCESSIBILITY", "SERVICE_CONNECTED", "Blindagem e Suporte NewLauncher ativado")
        remoteAssistManager.onAccessibilityConnected()
        sendHeartbeatAndProcessCommandsAsync(force = true)
    }

    fun onAccessibilityServiceDisconnected() {
        _accessibilityEnabledFlow.value = false
        eventLog.info("ACCESSIBILITY", "SERVICE_DISCONNECTED", "Blindagem e Suporte NewLauncher desconectado")
    }

    fun refreshAccessibilityState(): Boolean {
        val enabled = runCatching {
            NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        }.getOrDefault(false)
        _accessibilityEnabledFlow.value = enabled
        return enabled
    }

    /**
     * [v5.1.0] Ativa Fast-Poll local de 5s durante `durationMs` (default 5 minutos = 300_000L)
     * quando o cliente solicita ajuda SOS na TV, disparando heartbeat imediato.
     */
    fun activateSosFastPoll(durationMs: Long = HeartbeatScheduleController.SOS_FAST_POLL_DURATION_MS) {
        heartbeatSchedule.activateLocalFastPoll(
            intervalSeconds = HeartbeatScheduleController.FAST_POLL_MIN_SECONDS,
            durationMs = durationMs,
            nowEpochMs = syncedClock.nowEpochMs()
        )
        syncFastPollLoopIfNeeded()
        sendHeartbeatAndProcessCommandsAsync(force = true)
    }

    fun onAutomatedClearCacheFinished() {
        val pkg = pendingRelaunchAfterCacheClearPkg
        pendingRelaunchAfterCacheClearPkg = null
        accessibilityController.completeActiveTask()
        if (!pkg.isNullOrBlank()) {
            Handler(Looper.getMainLooper()).postDelayed({
                uiCommandCallbacks?.onOpenTvRequested(pkg) ?: appsRepo.launchPackage(pkg)
            }, 600L)
        }
    }

    fun onTvAppCrashDialogDetectedByAccessibility(tvPkg: String) {
        if (!tvAppSelfHealCacheOnlyEnabled) return
        val decision = selfHealWatchdog.onCrashDialogDetected(tvPkg, syncedClock.nowEpochMs())
        if (decision.action == SelfHealActionType.CLEAR_APP_CACHE_ONLY) {
            executeSelfHealClearCacheOnly(decision.packageName, decision.reason)
        }
    }

    fun onReturnedFromTvApp(userInitiatedBack: Boolean, vpnConsentInFlight: Boolean) {
        if (!tvAppSelfHealCacheOnlyEnabled) return
        val decision = selfHealWatchdog.onReturnedToLauncher(
            nowMs = syncedClock.nowEpochMs(),
            userInitiatedBack = userInitiatedBack,
            vpnConsentInFlight = vpnConsentInFlight
        )
        if (decision.action == SelfHealActionType.CLEAR_APP_CACHE_ONLY) {
            executeSelfHealClearCacheOnly(decision.packageName, decision.reason)
        }
    }

    private fun executeSelfHealClearCacheOnly(packageName: String, reason: String) {
        val count = store.incrementTvAppSelfHealEventsCount()
        eventLog.warn(
            "SHIELD",
            "TV_APP_CRASH_LOOP_DETECTED",
            "pkg=$packageName reason=$reason self_heal_count=$count (SOMENTE CACHE)"
        )
        triggerClearTvAppCacheOnly(
            packageName = packageName,
            relaunchAfter = true,
            reason = reason
        )
    }

    /**
     * P0 INVIOLÁVEL: limpa EXCLUSIVAMENTE cache/processo travado do App de TV —
     * JAMAIS chama `dpm.clearApplicationUserData` nem apaga dados/login do cliente!
     */
    fun triggerClearTvAppCacheOnly(
        packageName: String,
        relaunchAfter: Boolean = true,
        reason: String = "MANUAL_OR_REMOTE"
    ): Pair<Boolean, String> {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false to "Pacote do aplicativo de TV ausente."
        val lower = pkg.lowercase(Locale.ROOT)
        if (lower == "android" ||
            lower == "com.android.systemui" ||
            lower == "com.android.settings" ||
            lower == "com.android.tv.settings" ||
            lower == appContext.packageName.lowercase(Locale.ROOT)
        ) {
            return false to "Pacote protegido '$pkg' não pode receber limpeza de cache."
        }
        if (!appsRepo.isPackageInstalled(pkg)) {
            return false to "Aplicativo '$pkg' não está instalado nesta TV."
        }

        // 1. Encerra processo travado + libera RAM ociosa sem apagar nenhum dado/login
        runCatching {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            am?.killBackgroundProcesses(pkg)
        }
        runCatching { cleanerEngine.quickBoostRamForTv(activeTvPackage = null) }
        eventLog.info("SHIELD", "CLEAR_TV_CACHE_START", "pkg=$pkg relaunch=$relaunchAfter reason=$reason")

        val accEnabled = NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        return if (accEnabled) {
            pendingRelaunchAfterCacheClearPkg = if (relaunchAfter) pkg else null
            accessibilityController.enqueueTask(
                type = AutomationTaskType.CLEAR_APP_CACHE_ONLY,
                targetPackage = pkg,
                timeoutMs = 30_000L
            )
            val opened = NewLauncherAccessibilityService.openAppDetailsSettings(appContext, pkg)
            if (opened) {
                true to "Limpeza automática SOMENTE de cache iniciada para $pkg (dados e login preservados)."
            } else {
                pendingRelaunchAfterCacheClearPkg = null
                accessibilityController.completeActiveTask()
                false to "Não foi possível abrir os detalhes do aplicativo $pkg para limpar cache."
            }
        } else {
            uiCommandCallbacks?.onSuggestManualClearTvCache(pkg, relaunchAfter)
            true to "Processo travado de $pkg encerrado e RAM liberada. Como a Acessibilidade está inativa, aviso 1-clique para Limpar Cache foi enviado à TV (login 100% preservado)."
        }
    }

    /**
     * [v5.0.0] Provisionamento QR Code de Bancada (Pilar 6):
     * - Respeita estritamente APP-03 (ignora se `store.isEnrolled()` já for `true`);
     * - Persiste pendência em `KEY_PENDING_QR_PROVISIONING_JSON` para retry automático quando rede subir pós-OOBE.
     */
    fun handleQrProvisioningData(data: QrProvisioningData) {
        if (store.isEnrolled()) {
            Log.w(TAG, "Provisionamento QR ignorado (APP-03): dispositivo já provisionado.")
            store.clearPendingQrProvisioningJson()
            return
        }
        if (data.serverUrl.isNotBlank()) {
            store.setServerUrl(data.serverUrl)
        }
        if (data.tenantSlug.isNotBlank()) {
            store.setTenantSlug(data.tenantSlug)
        }
        if (!data.policyHmacSecret.isNullOrBlank() || !data.commandHmacSecret.isNullOrBlank()) {
            store.saveHmacSecrets(data.policyHmacSecret, data.commandHmacSecret)
        }
        if (data.dnsShieldEnabled != null) {
            store.setDnsShieldEnabled(data.dnsShieldEnabled)
        }
        if (!data.hasActivationCode()) {
            return
        }
        store.savePendingQrProvisioningJson(data.toJsonString())
        drainPendingQrProvisioningIfNeeded()
    }

    fun drainPendingQrProvisioningIfNeeded() {
        if (store.isEnrolled()) {
            store.clearPendingQrProvisioningJson()
            return
        }
        val raw = store.loadPendingQrProvisioningJson() ?: return
        val parsed = ProvisioningExtrasParser.fromJsonString(raw, BuildConfig.DEFAULT_SERVER_URL) ?: run {
            store.clearPendingQrProvisioningJson()
            return
        }
        if (!parsed.hasActivationCode()) {
            store.clearPendingQrProvisioningJson()
            return
        }
        performAutoEnrollment(parsed.serverUrl, parsed.activationCode) { outcome ->
            if (outcome.success) {
                store.clearPendingQrProvisioningJson()
                eventLog.info("PROVISIONING", "QR_AUTO_ENROLL_OK", "deviceId=${outcome.deviceId}")
            }
        }
    }

    private fun registerPackageShieldReceiver() {
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addAction(Intent.ACTION_PACKAGE_FULLY_REMOVED)
                addDataScheme("package")
            }
            ContextCompat.registerReceiver(
                appContext,
                packageShieldReceiver,
                filter,
                ContextCompat.RECEIVER_EXPORTED
            )
        } catch (_: Throwable) {
            // Ambiente de teste JVM sem contexto Android real
        }
    }

    private fun registerScreenStateReceiver() {
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
            }
            ContextCompat.registerReceiver(
                appContext,
                screenStateReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
        } catch (_: Throwable) {
            // Ambiente de teste JVM sem contexto Android real
        }
    }

    /**
     * Chamado quando o usuário abre um app comercial de TV.
     * - Executa Auto-Boost silencioso de RAM (< 150ms, em background) quando habilitado;
     * - Prioriza conexão direta; caso a 1ª sonda suspeite de falha de rota (`ROUTE_FAILURE_SUSPECTED`),
     *   agenda automaticamente a 2ª sonda de confirmação após 1.800ms para ativação seletiva em ~4s.
     */
    fun onTvAppLaunched(packageName: String, skipEngineDirectOpen: Boolean = false) {
        isScreenOn = true
        selfHealWatchdog.onTvAppLaunched(packageName, syncedClock.nowEpochMs())
        eventLog.info("TV_APP", "TV_APP_LAUNCHED", "Abrindo $packageName")
        startSmartRouteWatchdog()
        cancelPendingHysteresisConfirm()
        vpnControlExecutor.execute {
            if (cleanerEngine.getCurrentPolicy().autoBoostRamOnTvLaunch) {
                runCatching { cleanerEngine.quickBoostRamForTv(activeTvPackage = packageName) }
            }
            if (skipEngineDirectOpen) return@execute
            val initialState = engine.onTvAppOpened(packageName)
            if (initialState == SmartConnectionState.ROUTE_FAILURE_SUSPECTED) {
                scheduleHysteresisConfirmation(packageName)
            }
        }
    }

    fun startSmartRouteWatchdog() {
        synchronized(watchdogLock) {
            val current = watchdogFuture
            if (current != null && !current.isCancelled && !current.isDone) {
                return
            }
            watchdogFuture = watchdogScheduler.scheduleWithFixedDelay(
                { runWatchdogTickSafely() },
                WATCHDOG_INTERVAL_MS,
                WATCHDOG_INTERVAL_MS,
                TimeUnit.MILLISECONDS
            )
        }
    }

    fun stopSmartRouteWatchdog() {
        synchronized(watchdogLock) {
            watchdogFuture?.cancel(false)
            watchdogFuture = null
            fastPollHeartbeatFuture?.cancel(false)
            fastPollHeartbeatFuture = null
            hysteresisFuture?.cancel(false)
            hysteresisFuture = null
        }
    }

    fun getEffectiveHeartbeatIntervalMs(): Long {
        return heartbeatSchedule.currentIntervalMs(syncedClock.nowEpochMs())
    }

    private fun syncFastPollLoopIfNeeded() {
        val nowMs = syncedClock.nowEpochMs()
        val fastPollActive = heartbeatSchedule.isFastPollActive(nowMs)
        val delayMs = heartbeatSchedule.currentIntervalMs(nowMs)
        synchronized(watchdogLock) {
            fastPollHeartbeatFuture?.cancel(false)
            fastPollHeartbeatFuture = null
            if (fastPollActive && store.isEnrolled()) {
                fastPollHeartbeatFuture = watchdogScheduler.schedule(
                    {
                        if (heartbeatSchedule.isFastPollActive(syncedClock.nowEpochMs())) {
                            sendHeartbeatAndProcessCommandsAsync(force = false)
                        }
                    },
                    delayMs,
                    TimeUnit.MILLISECONDS
                )
            }
        }
    }

    private fun cancelPendingHysteresisConfirm() {
        synchronized(watchdogLock) {
            hysteresisFuture?.cancel(false)
            hysteresisFuture = null
        }
    }

    private fun scheduleHysteresisConfirmation(packageName: String) {
        synchronized(watchdogLock) {
            hysteresisFuture?.cancel(false)
            hysteresisFuture = watchdogScheduler.schedule(
                {
                    if (!isScreenOn) return@schedule
                    val snap = engine.snapshotFlow.value
                    if (snap.activeTvPackage != null && !snap.vpnActive) {
                        vpnControlExecutor.execute {
                            val confirmedState = engine.evaluateExternalTvAppHealth(
                                packageName = packageName,
                                forceProbe = true,
                                triggerHint = "HYSTERESIS_CONFIRM"
                            )
                            if (confirmedState == SmartConnectionState.VPN_ACTIVE) {
                                sendHeartbeatAndProcessCommandsAsync(force = true)
                            }
                        }
                    }
                },
                HYSTERESIS_CONFIRM_DELAY_MS,
                TimeUnit.MILLISECONDS
            )
        }
    }

    private fun runWatchdogTickSafely() {
        try {
            val snapshot = engine.snapshotFlow.value

            // [v4.4.0] Fim do "falso offline" e comandos travados enquanto assiste TV:
            // drena heartbeat + comandos pendentes SEMPRE em processo (mesmo com vpnActive == false,
            // mesmo com usuário no UniTV/YouTube após NewLauncherActivity.onStop(), e mesmo sem activeTvPackage).
            if (store.isEnrolled()) {
                sendHeartbeatAndProcessCommandsAsync(force = false)
            }

            if (!isScreenOn) {
                if (snapshot.vpnActive ||
                    snapshot.activeTvPackage != null ||
                    snapshot.state == SmartConnectionState.DIRECT_DEGRADED
                ) {
                    engine.onScreenOff()
                }
                return
            }
            val pkg = snapshot.activeTvPackage ?: return

            if (snapshot.vpnActive || snapshot.state == SmartConnectionState.VPN_ACTIVE) {
                val isSafeMoment = NewLauncherActivity.isCurrentlyVisible
                engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = isSafeMoment)
                engine.checkIdleTrafficShutdown()
            } else if (
                snapshot.state == SmartConnectionState.DIRECT_OK ||
                snapshot.state == SmartConnectionState.ROUTE_FAILURE_SUSPECTED ||
                snapshot.state == SmartConnectionState.DIRECT_DEGRADED
            ) {
                val nextState = engine.evaluateExternalTvAppHealth(
                    packageName = pkg,
                    forceProbe = true,
                    triggerHint = "WATCHDOG_DIRECT"
                )
                if (nextState == SmartConnectionState.ROUTE_FAILURE_SUSPECTED) {
                    scheduleHysteresisConfirmation(pkg)
                }
            } else if (
                snapshot.state == SmartConnectionState.NETWORK_OFFLINE ||
                snapshot.state == SmartConnectionState.VPN_FAILED
            ) {
                // [P0-8] Recuperação automática quando internet retorna enquanto app de TV segue aberto
                if (directHttp.inspectPhysicalNetwork().hasInternet) {
                    engine.onNetworkRestored()
                    val recoveredState = engine.evaluateExternalTvAppHealth(
                        packageName = pkg,
                        forceProbe = true,
                        triggerHint = "WATCHDOG_RECOVERY"
                    )
                    if (recoveredState == SmartConnectionState.ROUTE_FAILURE_SUSPECTED) {
                        scheduleHysteresisConfirmation(pkg)
                    }
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "SmartRouteWatchdog tick falhou: ${t.message}")
            eventLog.warn("LAUNCHER", "WATCHDOG_ERROR", t.message ?: t.javaClass.simpleName)
        }
    }

    fun refreshDeviceCapabilities() {
        engine.updateCapabilities(
            DeviceCapabilities(
                apiLevel = Build.VERSION.SDK_INT,
                hasVpnService = BackendApiClient.probeRealHasVpnService(appContext),
                supportsPerAppVpn = VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(Build.VERSION.SDK_INT),
                hasSharedUidLeakRisk = false,
                alwaysOnVpnEnabled = ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT,
                lockdownEnabled = ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT
            )
        )
    }

    private fun restoreCachedBundleOffline() {
        val cachedV3 = store.loadCommercialV3Offline()
        val raw = store.loadLastRawConfig() ?: return
        try {
            val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
                rawJson = raw,
                serverBaseUrl = store.getServerUrl(),
                fallbackProfile = store.loadProfileOffline(),
                nowEpochMs = syncedClock.nowEpochMs()
            )
            val mergedV3 = if (bundle.commercialV3.primaryTvAppDownload == null && cachedV3.primaryTvAppDownload != null) {
                bundle.commercialV3.copy(primaryTvAppDownload = cachedV3.primaryTvAppDownload)
            } else {
                bundle.commercialV3
            }
            applyBundle(bundle.copy(commercialV3 = mergedV3))
        } catch (_: Exception) {
        }
    }

    private val enrollLock = Any()
    @Volatile
    private var inFlightEnrollmentToken: String? = null

    fun performAutoEnrollment(
        serverUrl: String,
        enrollmentToken: String,
        allowRebind: Boolean = false,
        onComplete: ((EnrollmentOutcome) -> Unit)? = null
    ) {
        val normalizedToken = CommercialV3Parser.normalizeActivationCode(enrollmentToken)
        val normalizedServer = CommercialV3Parser.normalizeServerUrl(serverUrl, BuildConfig.DEFAULT_SERVER_URL)
        synchronized(enrollLock) {
            if (!allowRebind && store.isEnrolled()) {
                onComplete?.invoke(EnrollmentOutcome(false, store.getDeviceId(), "Dispositivo já provisionado."))
                return
            }
            if (normalizedToken.isEmpty() || inFlightEnrollmentToken == normalizedToken) {
                onComplete?.invoke(EnrollmentOutcome(false, message = "Informe um código de ativação válido."))
                return
            }
            inFlightEnrollmentToken = normalizedToken
        }

        vpnControlExecutor.execute {
            try {
                val outcome = apiClient.enrollDevice(normalizedServer, normalizedToken)
                if (outcome.success && outcome.bundle != null) {
                    _enrolledFlow.value = store.isEnrolled()
                    applyBundle(outcome.bundle)
                    syncRemoteConfigAsync()
                }
                onComplete?.invoke(outcome)
            } finally {
                synchronized(enrollLock) {
                    if (inFlightEnrollmentToken == normalizedToken) {
                        inFlightEnrollmentToken = null
                    }
                }
            }
        }
    }

    fun syncRemoteConfigAsync(onDone: ((Boolean) -> Unit)? = null) {
        if (!store.isEnrolled()) {
            onDone?.invoke(false)
            return
        }
        vpnControlExecutor.execute {
            val res = apiClient.fetchDeviceConfig()
            res.onSuccess { bundle ->
                engine.setControlPlaneOffline(false)
                applyBundle(bundle)
                onDone?.invoke(true)
            }.onFailure {
                // Queda do painel JAMAIS ativa VPN indevidamente!
                engine.setControlPlaneOffline(true)
                onDone?.invoke(false)
            }
        }
    }

    fun sendHeartbeatAndProcessCommandsAsync(force: Boolean = false) {
        if (!store.isEnrolled()) return
        val dispatchNowMs = syncedClock.nowEpochMs()
        if (!heartbeatSchedule.shouldSendHeartbeatNow(dispatchNowMs, force = force)) {
            return
        }
        heartbeatSchedule.markHeartbeatDispatched(dispatchNowMs)
        telemetryExecutor.execute {
            val snapshot = engine.snapshotFlow.value
            val primaryDownloadPkg = _commercialV3Flow.value.primaryTvAppDownload?.packageName.orEmpty()
            val nowMs = syncedClock.nowEpochMs()
            val accEnabled = runCatching {
                NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
            }.getOrDefault(false)
            val usageEnabled = runCatching { storageCollector.hasUsageStatsPermission() }.getOrDefault(false)
            val storageBatch = runCatching {
                storageCollector.getCachedOrCollectForHeartbeat(
                    tvAppPackage = _profileFlow.value.tvAppPackage,
                    cleanerPolicy = cleanerEngine.getCurrentPolicy(),
                    nowMs = nowMs
                )
            }.getOrNull()
            val storageJson = storageBatch?.let { AppStorageAndUsageCollector.toJsonArray(it) }

            val outcome = apiClient.sendHeartbeat(
                snapshot = snapshot,
                tvAppPackage = _profileFlow.value.tvAppPackage,
                fallbackPrimaryDownloadPackage = primaryDownloadPkg,
                isScreenOn = isScreenOn,
                accessibilityEnabled = accEnabled,
                usageStatsEnabled = usageEnabled,
                quarantineEnabled = store.isQuarantineEnabled(),
                quarantineBlocksCount = store.getQuarantineBlocksCount(),
                dnsShieldEnabled = store.isDnsShieldEnabled(),
                dnsShieldActive = store.isDnsShieldActive() && snapshot.vpnActive,
                tvAppCrashRestarts24h = selfHealWatchdog.crashRestartsLast24h(nowMs),
                storageTopApps = storageJson
            )
            if (!outcome.ok) {
                engine.setControlPlaneOffline(true)
                syncFastPollLoopIfNeeded()
                return@execute
            }
            engine.setControlPlaneOffline(false)
            heartbeatSchedule.onServerRecommendedInterval(
                recommendedSeconds = outcome.recommendedHeartbeatIntervalSeconds,
                nowEpochMs = syncedClock.nowEpochMs()
            )
            syncFastPollLoopIfNeeded()
            if (outcome.directRecoveryHint && engine.snapshotFlow.value.vpnActive) {
                engine.runPeriodicDirectRecoveryCheck(
                    isSafeMomentNow = NewLauncherActivity.isCurrentlyVisible,
                    forceCheck = true
                )
            }
            for (cmd in outcome.pendingCommands) {
                activeRemoteCommandId.set(cmd.id)
                val ack = try {
                    remoteCommandExecutor.process(cmd)
                } finally {
                    activeRemoteCommandId.remove()
                }
                if (ack.status != CommandAckStatus.EXECUTED) {
                    eventLog.warn(
                        "COMMAND",
                        "CMD_${ack.status.name}",
                        "${cmd.commandType}: ${ack.reasonCode} — ${ack.message}"
                    )
                }
                apiClient.sendCommandAck(ack)
            }
        }
    }

    private fun applyBundle(bundle: com.newlauncher.tv.core.RemoteConfigBundle) {
        _profileFlow.value = bundle.profile
        _licenseFlow.value = bundle.license
        _commercialV3Flow.value = bundle.commercialV3
        store.saveCommercialV3Offline(bundle.commercialV3)
        store.savePrimaryTvAppDownloadOffline(bundle.commercialV3.primaryTvAppDownload)
        engine.updatePolicy(bundle.vpnPolicy)
        engine.updateLicense(bundle.license)
        engine.updateAvailableServers(bundle.vpnServers)
        bundle.cleanerPolicy?.let { cleanerEngine.updatePolicy(it) }
        bundle.shieldV5?.let { shield ->
            remoteAssistPolicyEnabled = shield.remoteAssistEnabled
            tvAppSelfHealCacheOnlyEnabled = shield.tvAppSelfHealCacheOnly
            store.setDnsShieldEnabled(shield.dnsShieldEnabled)
            val sanitizedQ = QuarantineGuardPolicy.applyQuarantineCommand(
                currentPackages = emptyList(),
                currentEnabled = shield.quarantineEnabled,
                currentAutoKnownRisk = shield.autoBlockKnownRisk,
                rawMode = "REPLACE",
                rawActionFallback = null,
                requestedEnabled = shield.quarantineEnabled,
                requestedAutoKnownRisk = shield.autoBlockKnownRisk,
                incomingPackages = shield.quarantinedPackages,
                authorizedTvPackages = collectAuthorizedAndChosenPackages(),
                cleanerPolicy = cleanerEngine.getCurrentPolicy()
            )
            store.setQuarantineEnabled(sanitizedQ.enabled)
            store.setQuarantineAutoKnownRisk(sanitizedQ.autoBlockKnownRisk)
            store.setQuarantinedPackages(sanitizedQ.resultingPackages)
        }

        val incomingMsg = bundle.commercialV3.directMessage
        if (CommercialV3Parser.shouldShowDirectMessage(incomingMsg, store.getLastSeenDirectMessageId()) && incomingMsg != null) {
            uiCommandCallbacks?.onShowDirectMessage(incomingMsg)
        }

        val eligibleUpdate = bundle.availableUpdates.firstOrNull { upd ->
            val currentVerCode = if (upd.packageName == appContext.packageName) {
                BuildConfig.VERSION_CODE
            } else {
                appsRepo.getPackageVersionCode(upd.packageName)
            }
            UpdateVerifier.isUpdateEligible(upd, currentVerCode, Build.VERSION.SDK_INT).valid
        }
        _availableUpdateFlow.value = eligibleUpdate
    }

    /**
     * Modo Turbo (v4.3.1): ativa VPN seletiva sob demanda somente para o aplicativo de TV autorizado.
     * Sincroniza `/api/v1/device/config` antes se a política assinada ou servidores VPN ainda não
     * estiverem carregados para o pacote alvo, e envia heartbeat imediato ao painel web.
     */
    fun activateManualTvVpn(
        packageName: String = profileFlow.value.tvAppPackage,
        triggerHint: String = "MANUAL_USER_BOOST",
        onResult: ((SmartConnectionState, String) -> Unit)? = null
    ) {
        val targetPkg = resolveManualVpnTargetPackage(packageName)
        vpnControlExecutor.execute {
            if (targetPkg.isBlank()) {
                onResult?.invoke(
                    SmartConnectionState.POLICY_RESTRICTED,
                    "Aplicativo de TV ainda não configurado neste aparelho."
                )
                return@execute
            }
            if (ProtectedAppsPolicy.isProtected(targetPkg)) {
                val state = engine.activateSelectiveVpnManually(targetPkg, triggerHint)
                val reason = engine.snapshotFlow.value.lastReasonCode
                onResult?.invoke(state, formatManualVpnMessage(state, reason))
                return@execute
            }
            ensurePolicySyncedForManualVpn(targetPkg)
            val state = engine.activateSelectiveVpnManually(targetPkg, triggerHint)
            val reason = engine.snapshotFlow.value.lastReasonCode
            if (state == SmartConnectionState.VPN_PERMISSION_REQUIRED) {
                onVpnConsentRequiredForBoost?.invoke(targetPkg)
            }
            sendHeartbeatAndProcessCommandsAsync(force = true)
            onResult?.invoke(state, formatManualVpnMessage(state, reason))
        }
    }

    /**
     * Desliga imediatamente a VPN seletiva (Modo Turbo) e atualiza o painel web via heartbeat.
     */
    fun disableTvVpn(
        reason: VpnEndReason = VpnEndReason.MANUAL_STOP,
        onResult: (() -> Unit)? = null
    ) {
        vpnControlExecutor.execute {
            engine.disconnectVpn(reason)
            sendHeartbeatAndProcessCommandsAsync(force = true)
            onResult?.invoke()
        }
    }

    fun resolveEffectiveTvPackageForRepair(): String = resolveManualVpnTargetPackage(null)

    fun ensureVpnPolicySyncedForPackage(targetPkg: String) {
        ensurePolicySyncedForManualVpn(targetPkg)
    }

    private fun resolveManualVpnTargetPackage(requestedPackage: String?): String {
        val explicit = requestedPackage?.trim().orEmpty()
        if (explicit.isNotEmpty()) return explicit
        val profilePkg = _profileFlow.value.tvAppPackage.trim()
        val downloadPkg = _commercialV3Flow.value.primaryTvAppDownload?.packageName?.trim().orEmpty()
        if (profilePkg.isNotEmpty() && appsRepo.isPackageInstalled(profilePkg)) return profilePkg
        if (downloadPkg.isNotEmpty() && appsRepo.isPackageInstalled(downloadPkg)) return downloadPkg
        if (profilePkg.isNotEmpty()) return profilePkg
        return downloadPkg
    }

    private fun ensurePolicySyncedForManualVpn(targetPkg: String) {
        if (!store.isEnrolled()) return
        if (!engine.hasSignedPolicyForPackage(targetPkg) || !engine.hasAvailableVpnServers()) {
            apiClient.fetchDeviceConfig().onSuccess { bundle ->
                engine.setControlPlaneOffline(false)
                applyBundle(bundle)
            }
        }
    }

    private fun formatManualVpnMessage(state: SmartConnectionState, reasonCode: String): String {
        return when (state) {
            SmartConnectionState.VPN_ACTIVE ->
                "Modo Turbo ativado só para sua TV!"
            SmartConnectionState.VPN_PERMISSION_REQUIRED ->
                "Confirme a permissão na tela da TV para ativar o Modo Turbo."
            SmartConnectionState.NETWORK_OFFLINE ->
                "Sem internet na TV Box. Verifique o Wi-Fi ou cabo de rede."
            SmartConnectionState.UNSUPPORTED_DEVICE ->
                "Esta TV Box não suporta VPN seletiva segura por aplicativo."
            SmartConnectionState.SERVICE_UNAVAILABLE ->
                "O servidor da sua TV parece indisponível no momento."
            SmartConnectionState.AUTHENTICATION_FAILURE ->
                "Falha de acesso/assinatura no aplicativo de TV."
            SmartConnectionState.POLICY_RESTRICTED -> when (reasonCode) {
                "POLICY_OR_LICENSE_MISSING" ->
                    "TV ainda não vinculada ou sem política sincronizada. Aguarde e tente novamente."
                "AUTHORIZED_TV_APP_NOT_INSTALLED" ->
                    "Instale o aplicativo de TV antes de ativar o Modo Turbo."
                "AUTHORIZED_TV_APP_ABSENT" ->
                    "Aplicativo de TV ainda não liberado para VPN pelo revendedor."
                "SIGNING_CERTIFICATE_MISMATCH" ->
                    "Aplicativo de TV instalado diverge da versão autorizada."
                "DEVICE_LICENSE_INVALID" ->
                    "Licença expirada ou suspensa. Fale com seu revendedor."
                "THIRD_PARTY_VPN_ACTIVE" ->
                    "Outra VPN já está ativa na TV Box. Desligue-a primeiro."
                "PROTECTED_APP_REJECTED" ->
                    "Modo Turbo só funciona para o aplicativo de TV autorizado."
                else ->
                    "Modo Turbo indisponível pela política atual ($reasonCode)."
            }
            SmartConnectionState.VPN_FAILED -> when (reasonCode) {
                "NO_HEALTHY_VPN_SERVER" ->
                    "Nenhum servidor Turbo disponível no momento. Tente novamente em instantes."
                "VPN_PEER_ALLOCATION_FAILED" ->
                    "Não foi possível conectar ao servidor Turbo agora. Tente novamente."
                "VPN_BACKGROUND_START_BLOCKED" ->
                    "Volte à tela inicial do NewLauncher e aperte OK em Modo Turbo para ativar."
                "WG_HANDSHAKE_TIMEOUT" ->
                    "O servidor Turbo não respondeu nesta rede. Tente novamente em instantes."
                else ->
                    "Não foi possível ativar o Modo Turbo agora ($reasonCode)."
            }
            else ->
                "Não foi possível ativar o Modo Turbo ($reasonCode)."
        }
    }

    private fun handlePredefinedCommand(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
        return when (command) {
            PredefinedRemoteCommand.SYNC_CONFIG,
            PredefinedRemoteCommand.APPLY_THEME,
            PredefinedRemoteCommand.RELOAD_VPN_POLICY,
            PredefinedRemoteCommand.REFRESH_LICENSE -> {
                val ok = apiClient.fetchDeviceConfig().onSuccess { applyBundle(it) }.isSuccess
                ok to if (ok) "Configuração sincronizada ($command)." else "Painel indisponível no momento."
            }
            PredefinedRemoteCommand.CHECK_APP_UPDATES -> {
                val ok = apiClient.fetchDeviceConfig().onSuccess { applyBundle(it) }.isSuccess
                if (!ok) {
                    false to "Painel indisponível no momento."
                } else {
                    val upd = _availableUpdateFlow.value
                    val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
                    val allowSilentAutoInstall = payload.optBoolean("auto_install", true)
                    if (upd != null && isOwner && allowSilentAutoInstall) {
                        val dl = apkDownloader.downloadAndVerify(
                            update = upd,
                            requireSha256 = upd.fileSha256.isNotBlank()
                        ) { _, _ -> }
                        if (!dl.ok || dl.apkFile == null) {
                            false to "Atualização ${upd.versionName} encontrada, mas download falhou: ${dl.message}"
                        } else {
                            val isSelf = upd.packageName.equals(appContext.packageName, ignoreCase = true)
                            val installRes = packageController.installApkFile(
                                apkFile = dl.apkFile,
                                deferCommitForSelfUpdateMs = if (isSelf) 1_500L else 0L
                            )
                            if (installRes.success) {
                                if (!isSelf) {
                                    _availableUpdateFlow.value = null
                                    uiCommandCallbacks?.onAppsChanged()
                                }
                                true to "Atualização ${upd.versionName} (${upd.packageName}) instalada: ${installRes.message}"
                            } else {
                                false to "Falha ao instalar atualização ${upd.versionName}: ${installRes.message}"
                            }
                        }
                    } else {
                        true to "Configuração sincronizada ($command)."
                    }
                }
            }
            PredefinedRemoteCommand.DISCONNECT_VPN -> {
                engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                sendHeartbeatAndProcessCommandsAsync(force = true)
                true to "Conexão alternativa encerrada com segurança."
            }
            PredefinedRemoteCommand.ENABLE_TV_VPN -> {
                val requestedPkg = payload.optString("package_name", "").trim()
                val targetPkg = resolveManualVpnTargetPackage(requestedPkg)
                if (targetPkg.isBlank()) {
                    false to "Aplicativo de TV não configurado neste dispositivo."
                } else if (ProtectedAppsPolicy.isProtected(targetPkg)) {
                    engine.activateSelectiveVpnManually(targetPkg, "REMOTE_COMMAND_ENABLE_TV_VPN")
                    false to "Pacote protegido '$targetPkg' nunca pode entrar na VPN seletiva."
                } else {
                    ensurePolicySyncedForManualVpn(targetPkg)
                    val state = engine.activateSelectiveVpnManually(targetPkg, "REMOTE_COMMAND_ENABLE_TV_VPN")
                    val reasonCode = engine.snapshotFlow.value.lastReasonCode
                    when (state) {
                        SmartConnectionState.VPN_PERMISSION_REQUIRED -> {
                            val consentDecision = VpnConsentUiPolicy.decideOnRemoteEnableConsentRequired(
                                isActivityVisible = NewLauncherActivity.isCurrentlyVisible
                            )
                            if (consentDecision == VpnConsentDecision.OPEN_CONSENT_DIALOG &&
                                onVpnConsentRequiredForBoost != null
                            ) {
                                onVpnConsentRequiredForBoost?.invoke(targetPkg)
                                true to "Permissão VPN solicitada na tela da TV para ativar o Modo Turbo."
                            } else {
                                // [P0-2] Nunca mentir que o diálogo já foi aberto em background:
                                // agenda para solicitar assim que o usuário voltar ao launcher.
                                setPendingRemoteVpnConsentPkg(targetPkg)
                                false to "Aparelho não está na tela inicial; permissão VPN será solicitada assim que o cliente voltar ao NewLauncher."
                            }
                        }
                        SmartConnectionState.VPN_ACTIVE -> {
                            sendHeartbeatAndProcessCommandsAsync(force = true)
                            true to "Modo Turbo VPN ativado somente para $targetPkg."
                        }
                        else -> {
                            false to "Não foi possível ativar VPN ($reasonCode)."
                        }
                    }
                }
            }
            PredefinedRemoteCommand.RUN_NETWORK_DIAGNOSTIC,
            PredefinedRemoteCommand.CHECK_DIRECT_ROUTE -> {
                val pkg = _profileFlow.value.tvAppPackage
                val state = engine.evaluateExternalTvAppHealth(pkg, forceProbe = true, triggerHint = command.name)
                true to "Diagnóstico executado: estado=${state.name}."
            }
            PredefinedRemoteCommand.OPEN_TV_APP -> {
                val pkg = payload.optString("package_name", "").ifBlank { _profileFlow.value.tvAppPackage }
                uiCommandCallbacks?.onOpenTvRequested(pkg)
                true to "Solicitada abertura de $pkg."
            }
            PredefinedRemoteCommand.REBOOT_LAUNCHER -> {
                uiCommandCallbacks?.onRebootLauncherRequested()
                true to "Launcher reiniciado com segurança."
            }
            PredefinedRemoteCommand.SHOW_SUPPORT_MESSAGE -> {
                val body = payload.optString("body", "").trim()
                    .ifEmpty { payload.optString("message", "").trim() }
                if (body.isNotEmpty()) {
                    val title = payload.optString("title", "").trim().ifEmpty { "Aviso do Atendimento" }
                    val msgId = payload.optString("id", "").trim().ifEmpty { "cmd-${System.currentTimeMillis()}" }
                    val showQr = payload.optBoolean("show_qr", false)
                    val qrMode = payload.optString("qr_mode", "WHATSAPP").trim().uppercase()
                    val qrContent = payload.optString("qr_content", "").trim()
                    val directMsg = DirectSupportMessage(
                        id = msgId,
                        title = title,
                        body = body,
                        showQr = showQr,
                        qrMode = qrMode,
                        qrContent = qrContent,
                        sentAtIso = payload.optString("sent_at", "")
                    )
                    store.saveCustomSupportBanner(body)
                    val updated = _commercialV3Flow.value.copy(directMessage = directMsg)
                    _commercialV3Flow.value = updated
                    store.saveCommercialV3Offline(updated)
                    uiCommandCallbacks?.onShowDirectMessage(directMsg)
                }
                true to "Mensagem direta do atendimento exibida."
            }
            PredefinedRemoteCommand.CLEAR_LAUNCHER_CACHE -> {
                uiCommandCallbacks?.onClearCachesRequested()
                true to "Cache local do launcher limpo."
            }
            PredefinedRemoteCommand.REVOKE_AND_LOCK -> {
                engine.updatePolicy(null)
                engine.updateLicense(null)
                store.clearEnrollmentAndRevoke()
                _enrolledFlow.value = false
                val currentV3 = _commercialV3Flow.value
                val locked = LauncherLockState(
                    locked = true,
                    message = payload.optString("message", "").trim()
                        .ifEmpty { "Dispositivo desvinculado. Fale com o atendimento para reativar." },
                    supportWhatsapp = _profileFlow.value.supportContact,
                    pixBrcode = currentV3.pixPayment.brcodePayload,
                    pixKey = currentV3.pixPayment.pixKey,
                    amountBrl = currentV3.pixPayment.amountBrl
                )
                val updated = currentV3.copy(launcherLock = locked)
                _commercialV3Flow.value = updated
                store.saveCommercialV3Offline(updated)
                uiCommandCallbacks?.onLauncherLockChanged(locked)
                true to "Credenciais revogadas e launcher bloqueado."
            }
            PredefinedRemoteCommand.RUN_DEVICE_CLEAN -> {
                val report = cleanerEngine.executeClean(
                    triggeredBy = "REMOTE_COMMAND",
                    visualStepDelayMs = 0L
                )
                eventLog.info(
                    "CLEANER",
                    "REMOTE_CLEAN_DONE",
                    "mode=${report.mode} threats=${report.threatsDetected} removed=${report.threatsRemoved}"
                )
                val accEnabled = NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
                if (!report.isDeviceOwner && report.remainingRiskPackages.isNotEmpty()) {
                    if (accEnabled) {
                        val firstPkg = report.remainingRiskPackages.first()
                        accessibilityController.enqueueTask(
                            type = AutomationTaskType.UNINSTALL_PACKAGE,
                            targetPackage = firstPkg,
                            timeoutMs = 30_000L
                        )
                        runCatching {
                            val delIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$firstPkg")).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            appContext.startActivity(delIntent)
                        }
                    } else {
                        // Plano B assistido: grava pendência e abre modal 1-clique na TV
                        store.savePendingAssistedCleanPackages(report.remainingRiskPackages)
                        uiCommandCallbacks?.onPendingAssistedCleanAvailable(report.remainingRiskPackages)
                    }
                }
                true to "Limpeza concluída (${report.mode}): ${report.threatsDetected} detectada(s), ${report.threatsRemoved} removida(s), ${report.remainingRiskPackages.size} pendente(s), ${report.systemDroppersDetected} dropper(s)."
            }
            PredefinedRemoteCommand.LOCK_LAUNCHER -> {
                engine.onTvAppClosed(null)
                val currentV3 = _commercialV3Flow.value
                val lockMsg = payload.optString("message", "").trim()
                    .ifEmpty { "Acesso temporariamente suspenso. Regularize seu plano para liberar a TV imediatamente." }
                val lockState = LauncherLockState(
                    locked = true,
                    message = lockMsg,
                    supportWhatsapp = payload.optString("support_whatsapp", "").trim()
                        .ifEmpty { currentV3.launcherLock.supportWhatsapp.ifBlank { _profileFlow.value.supportContact } },
                    pixBrcode = payload.optString("pix_brcode", "").trim()
                        .ifEmpty { currentV3.pixPayment.brcodePayload },
                    pixKey = payload.optString("pix_key", "").trim()
                        .ifEmpty { currentV3.pixPayment.pixKey },
                    amountBrl = payload.optDouble("amount_brl", 0.0).takeIf { !it.isNaN() && it > 0.0 }
                        ?: currentV3.pixPayment.amountBrl
                )
                val updated = currentV3.copy(launcherLock = lockState)
                _commercialV3Flow.value = updated
                store.saveCommercialV3Offline(updated)
                uiCommandCallbacks?.onLauncherLockChanged(lockState)
                syncRemoteConfigAsync()
                true to "Launcher bloqueado com sucesso."
            }
            PredefinedRemoteCommand.UNLOCK_LAUNCHER -> {
                val unlocked = _commercialV3Flow.value.launcherLock.copy(locked = false)
                val updated = _commercialV3Flow.value.copy(launcherLock = unlocked)
                _commercialV3Flow.value = updated
                store.saveCommercialV3Offline(updated)
                uiCommandCallbacks?.onLauncherLockChanged(unlocked)
                syncRemoteConfigAsync()
                true to "Launcher desbloqueado com sucesso."
            }
            PredefinedRemoteCommand.UNINSTALL_ALL_THIRD_PARTY_APPS -> {
                val keepYoutube = payload.optBoolean("keep_youtube", true)
                val extraKeep = LinkedHashSet<String>()
                listOf("extra_keep_packages", "keep_packages").forEach { key ->
                    val arr = payload.optJSONArray(key)
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val pkg = arr.optString(i, "").trim()
                            if (pkg.isNotEmpty()) extraKeep.add(pkg)
                        }
                    }
                }
                if (payload.optBoolean("keep_tv_app", false)) {
                    _profileFlow.value.tvAppPackage.trim().takeIf { it.isNotEmpty() }?.let { extraKeep.add(it) }
                }
                val result = packageController.uninstallAllThirdPartyApps(
                    keepYoutube = keepYoutube,
                    extraKeepPackages = extraKeep
                )
                if (!result.isDeviceOwner && (result.promptedPackages.isNotEmpty() || result.failedPackages.isNotEmpty())) {
                    val remaining = (result.promptedPackages + result.failedPackages).distinct()
                    if (!NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)) {
                        store.savePendingAssistedCleanPackages(remaining)
                        uiCommandCallbacks?.onPendingAssistedCleanAvailable(remaining)
                    } else if (result.promptedPackages.isNotEmpty()) {
                        accessibilityController.enqueueTask(
                            type = AutomationTaskType.UNINSTALL_PACKAGE,
                            targetPackage = result.promptedPackages.first(),
                            timeoutMs = 30_000L
                        )
                    }
                }
                uiCommandCallbacks?.onAppsChanged()
                result.ok to result.message
            }
            PredefinedRemoteCommand.INSTALL_APK_REMOTE -> {
                val rawUrl = payload.optString("apk_url", "").trim()
                    .ifEmpty { payload.optString("direct_download_url", "").trim() }
                    .ifEmpty { payload.optString("url", "").trim() }
                val resolvedUrl = WhiteLabelConfigParser.resolveAssetUrl(rawUrl, store.getServerUrl())
                if (resolvedUrl.isBlank()) {
                    false to "URL do APK ausente ou insegura."
                } else {
                    val declaredPkg = payload.optString("package_name", "").trim()
                    val appName = payload.optString("app_name", "").trim()
                        .ifEmpty { payload.optString("name", "").trim() }
                    val versionCode = payload.optInt("version_code", 1).coerceAtLeast(1)
                    val versionName = payload.optString("version_name", "1.0").trim().ifEmpty { "1.0" }
                    val sha256 = payload.optString("sha256", "").trim()
                        .ifEmpty { payload.optString("file_sha256", "").trim() }
                        .lowercase(Locale.US)
                    val certSha256 = payload.optString("cert_sha256", "").trim().lowercase(Locale.US)
                    val setAsPrimary = payload.optBoolean("set_as_primary", false)
                    val autoOpen = payload.optBoolean("auto_open", false)

                    val remoteUpdate = AvailableUpdate(
                        updateJobId = "remote-${System.currentTimeMillis()}",
                        applicationId = payload.optString("application_id", ""),
                        packageName = declaredPkg.ifBlank { "remote.apk" },
                        versionCode = versionCode,
                        versionName = versionName,
                        fileSha256 = sha256,
                        certSha256 = certSha256,
                        directDownloadUrl = resolvedUrl,
                        downloadViaVpn = false,
                        minApiLevel = 21
                    )
                    val dl = apkDownloader.downloadAndVerify(
                        update = remoteUpdate,
                        requireSha256 = sha256.isNotBlank()
                    ) { _, _ -> }

                    if (!dl.ok || dl.apkFile == null) {
                        false to dl.message
                    } else {
                        val apkPkg = packageController.extractApkPackageName(dl.apkFile).ifBlank { declaredPkg }
                        val isSelfUpdate = apkPkg.equals(appContext.packageName, ignoreCase = true)
                        val installRes = packageController.installApkFile(
                            apkFile = dl.apkFile,
                            deferCommitForSelfUpdateMs = if (isSelfUpdate) 1_500L else 0L
                        )
                        if (installRes.success) {
                            val finalPkg = installRes.packageName.ifBlank { apkPkg }
                            if (setAsPrimary &&
                                finalPkg.isNotBlank() &&
                                !finalPkg.equals(appContext.packageName, ignoreCase = true)
                            ) {
                                val updatedProfile = _profileFlow.value.copy(tvAppPackage = finalPkg)
                                _profileFlow.value = updatedProfile
                                store.saveProfileOffline(updatedProfile)
                            }
                            uiCommandCallbacks?.onAppsChanged()
                            if (autoOpen && installRes.silent && !isSelfUpdate && finalPkg.isNotBlank()) {
                                uiCommandCallbacks?.onOpenTvRequested(finalPkg)
                            }
                            val label = appName.ifBlank { finalPkg.ifBlank { "APK remoto" } }
                            true to "$label: ${installRes.message}"
                        } else {
                            false to installRes.message
                        }
                    }
                }
            }
            PredefinedRemoteCommand.DELIVER_APP_CREDENTIALS -> {
                val fallbackAppName = _commercialV3Flow.value.primaryTvAppDownload?.displayName()
                    ?: _profileFlow.value.primaryButtonLabel.ifBlank { "Aplicativo de TV" }
                val creds = DeliveredAppCredentials.fromJson(
                    obj = payload,
                    fallbackPackage = _profileFlow.value.tvAppPackage,
                    fallbackAppName = fallbackAppName
                )
                if (creds == null || !creds.isValid()) {
                    false to "Usuário e senha ausentes no payload do comando."
                } else {
                    store.saveDeliveredAppCredentials(creds)
                    val autoOpenApp = payload.optBoolean("auto_open_app", payload.optBoolean("auto_open", false))
                    val showOverlay = payload.optBoolean("show_overlay", true)
                    val textToCopy = creds.username.ifBlank { creds.password }
                    if (textToCopy.isNotBlank()) {
                        Handler(Looper.getMainLooper()).post {
                            runCatching {
                                val cm = appContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("Usuário TV", textToCopy))
                            }
                        }
                    }
                    uiCommandCallbacks?.onAppCredentialsDelivered(
                        credentials = creds,
                        autoOpenApp = autoOpenApp,
                        showOverlay = showOverlay
                    )
                    true to "Credenciais de ${creds.displayAppName()} salvas e exibidas na TV."
                }
            }
            PredefinedRemoteCommand.COLLECT_DIAGNOSTICS -> {
                val includeSpeedtest = payload.optBoolean(
                    "include_speedtest",
                    payload.optBoolean("include_speed_test", true)
                )
                val triggeredBy = payload.optString("triggered_by", "").trim().ifEmpty { "REMOTE_COMMAND" }
                val commandId = payload.optString("command_id", "").trim()
                    .ifEmpty { activeRemoteCommandId.get().orEmpty() }
                    .ifEmpty { null }
                eventLog.info("COMMAND", "COLLECT_DIAGNOSTICS_START", "include_speedtest=$includeSpeedtest")
                val diagPayload = diagnosticsCollector.collectDiagnosticsPayload(
                    snapshot = engine.snapshotFlow.value,
                    tvAppPackage = _profileFlow.value.tvAppPackage,
                    fallbackPrimaryDownloadPackage = _commercialV3Flow.value.primaryTvAppDownload?.packageName.orEmpty(),
                    isScreenOnFallback = isScreenOn,
                    includeSpeedtest = includeSpeedtest,
                    triggeredBy = triggeredBy,
                    commandId = commandId
                )
                val (sent, detail) = apiClient.reportDeviceDiagnostics(diagPayload)
                if (sent) {
                    val netType = diagPayload.optString("network_type", "NONE")
                    val rssiText = if (diagPayload.isNull("wifi_rssi")) "N/A" else "${diagPayload.optInt("wifi_rssi")}dBm"
                    val latText = if (diagPayload.isNull("server_latency_ms")) "N/A" else "${diagPayload.optLong("server_latency_ms")}ms"
                    val speedText = if (diagPayload.isNull("download_mbps")) "N/A" else "${diagPayload.optDouble("download_mbps")}Mbps"
                    val freeMb = diagPayload.optLong("storage_free_mb", 0L)
                    eventLog.info("COMMAND", "COLLECT_DIAGNOSTICS_OK", "snapshot=$detail net=$netType lat=$latText speed=$speedText")
                    true to "Raio-X enviado ($detail): rede=$netType, sinal=$rssiText, latência=$latText, vel=$speedText, disco livre=${freeMb}MB."
                } else {
                    eventLog.error("COMMAND", "COLLECT_DIAGNOSTICS_FAILED", detail)
                    false to "Falha ao enviar Raio-X ao servidor ($detail)."
                }
            }
            PredefinedRemoteCommand.START_REMOTE_ASSIST -> {
                val screenOnNow = DeviceDiagnosticsCollector.readIsScreenOn(appContext, isScreenOn)
                remoteAssistManager.startSessionFromCommand(
                    payload = payload,
                    isScreenOn = screenOnNow,
                    remoteAssistEnabled = remoteAssistPolicyEnabled
                )
            }
            PredefinedRemoteCommand.STOP_REMOTE_ASSIST -> {
                val sid = payload.optString("session_id", "").trim().ifEmpty { null }
                val reason = payload.optString("reason", "").trim().ifEmpty { null }
                remoteAssistManager.stopSessionFromCommand(sid, reason)
            }
            PredefinedRemoteCommand.CLEAR_TV_APP_CACHE -> {
                val requestedPkg = payload.optString("package_name", "").trim()
                val targetPkg = resolveManualVpnTargetPackage(requestedPkg)
                val relaunchAfter = if (payload.has("relaunch_after")) {
                    payload.optBoolean("relaunch_after", true)
                } else {
                    payload.optBoolean("relaunch", true)
                }
                val reason = payload.optString("reason", "").trim().ifEmpty { "REMOTE_COMMAND" }
                triggerClearTvAppCacheOnly(
                    packageName = targetPkg,
                    relaunchAfter = relaunchAfter,
                    reason = reason
                )
            }
            PredefinedRemoteCommand.QUARANTINE_APPS -> {
                val rawMode = if (payload.has("mode") && !payload.isNull("mode")) {
                    payload.optString("mode", "").trim()
                } else null
                val rawAction = if (payload.has("action") && !payload.isNull("action")) {
                    payload.optString("action", "").trim()
                } else null
                val requestedEnabled = if (payload.has("enabled") && !payload.isNull("enabled")) {
                    payload.optBoolean("enabled")
                } else null
                val requestedAutoRisk = if (payload.has("auto_block_known_risk") && !payload.isNull("auto_block_known_risk")) {
                    payload.optBoolean("auto_block_known_risk")
                } else null
                val incomingPkgs = buildList {
                    val arr = payload.optJSONArray("packages")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val p = arr.optString(i, "").trim()
                            if (p.isNotEmpty()) add(p)
                        }
                    }
                }
                val result = QuarantineGuardPolicy.applyQuarantineCommand(
                    currentPackages = store.getQuarantinedPackages(),
                    currentEnabled = store.isQuarantineEnabled(),
                    currentAutoKnownRisk = store.isQuarantineAutoKnownRisk(),
                    rawMode = rawMode,
                    rawActionFallback = rawAction,
                    requestedEnabled = requestedEnabled,
                    requestedAutoKnownRisk = requestedAutoRisk,
                    incomingPackages = incomingPkgs,
                    authorizedTvPackages = collectAuthorizedAndChosenPackages(),
                    cleanerPolicy = cleanerEngine.getCurrentPolicy()
                )
                store.setQuarantineEnabled(result.enabled)
                store.setQuarantineAutoKnownRisk(result.autoBlockKnownRisk)
                store.setQuarantinedPackages(result.resultingPackages)
                eventLog.info(
                    "SHIELD",
                    "QUARANTINE_UPDATED",
                    "mode=${result.modeNormalized} enabled=${result.enabled} count=${result.resultingPackages.size} rejected=${result.rejectedProtectedPackages.size}"
                )
                sendHeartbeatAndProcessCommandsAsync(force = true)
                val rejectedInfo = if (result.rejectedProtectedPackages.isNotEmpty()) {
                    " (${result.rejectedProtectedPackages.size} protegido(s) preservado(s))"
                } else ""
                true to "Quarentena atualizada (${result.modeNormalized}): ativa=${result.enabled}, ${result.resultingPackages.size} pacote(s)$rejectedInfo."
            }
            PredefinedRemoteCommand.SET_DNS_SHIELD -> {
                val enabled = payload.optBoolean("enabled", false)
                val applyImmediately = payload.optBoolean("apply_immediately", true)
                store.setDnsShieldEnabled(enabled)
                eventLog.info("SHIELD", "DNS_SHIELD_UPDATED", "enabled=$enabled apply_immediately=$applyImmediately")

                val currentSnap = engine.snapshotFlow.value
                val activePkg = currentSnap.activeTvPackage
                if (applyImmediately && currentSnap.vpnActive && !activePkg.isNullOrBlank()) {
                    vpnControlExecutor.execute {
                        engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                        engine.activateSelectiveVpnManually(activePkg, "DNS_SHIELD_REAPPLY")
                        sendHeartbeatAndProcessCommandsAsync(force = true)
                    }
                } else {
                    sendHeartbeatAndProcessCommandsAsync(force = true)
                }
                true to if (enabled) {
                    "Escudo DNS Anti-Malware ativado para a VPN seletiva."
                } else {
                    "Escudo DNS Anti-Malware desativado."
                }
            }
            PredefinedRemoteCommand.OPEN_ACCESSIBILITY_GUIDE -> {
                val highlights = buildList {
                    val arr = payload.optJSONArray("highlight_features")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val f = arr.optString(i, "").trim()
                            if (f.isNotEmpty()) add(f)
                        }
                    }
                }
                if (NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)) {
                    store.setPendingOpenAccessibilityGuide(false)
                    sendHeartbeatAndProcessCommandsAsync(force = true)
                    true to "Acessibilidade do NewLauncher já está ativada nesta TV."
                } else if (NewLauncherActivity.isCurrentlyVisible && uiCommandCallbacks != null) {
                    store.setPendingOpenAccessibilityGuide(false)
                    uiCommandCallbacks?.onOpenAccessibilityGuideRequested(highlights)
                    true to "Guia de Acessibilidade exibido na tela da TV."
                } else {
                    store.setPendingOpenAccessibilityGuide(true)
                    true to "TV fora da tela inicial; guia de Acessibilidade agendado para o próximo retorno ao NewLauncher."
                }
            }
        }
    }

    companion object {
        private const val TAG = "NewLauncherRuntime"
        private const val WATCHDOG_INTERVAL_MS = 60_000L
        private const val HYSTERESIS_CONFIRM_DELAY_MS = 1_800L
        private const val DIAG_LOG_FILE_NAME = "nl_diag_events.jsonl"

        private fun resolveDiagnosticLogFile(context: Context): File? {
            return runCatching {
                val appCtx = context.applicationContext
                val baseDir = appCtx.noBackupFilesDir ?: appCtx.filesDir
                File(baseDir, DIAG_LOG_FILE_NAME)
            }.getOrNull()
        }

        @Volatile
        private var instance: NewLauncherAppRuntime? = null

        fun getInstance(context: Context): NewLauncherAppRuntime {
            return instance ?: synchronized(this) {
                instance ?: NewLauncherAppRuntime(context.applicationContext).also { instance = it }
            }
        }
    }
}
