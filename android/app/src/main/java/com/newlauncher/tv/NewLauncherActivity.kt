package com.newlauncher.tv

import android.animation.ObjectAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.app.role.RoleManager
import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.NewLauncherVpnService
import com.newlauncher.tv.accessibility.AccessibilityOnboardingDialog
import com.newlauncher.tv.accessibility.AutomationTaskType
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.accessibility.TvVoiceGuide
import com.newlauncher.tv.cleaner.CleanSummaryCache
import com.newlauncher.tv.cleaner.CleanerHealthStatus
import com.newlauncher.tv.cleaner.DetectedThreat
import com.newlauncher.tv.cleaner.DeviceCleanerDialog
import com.newlauncher.tv.core.AutoOpenTvPolicy
import com.newlauncher.tv.core.AvailableUpdate
import com.newlauncher.tv.core.BackAction
import com.newlauncher.tv.core.BackKeyPolicy
import com.newlauncher.tv.core.BannerPresentationPolicy
import com.newlauncher.tv.core.CarouselSlide
import com.newlauncher.tv.core.CarouselSlideType
import com.newlauncher.tv.core.ClientStatusMapper
import com.newlauncher.tv.core.ClientStatusTone
import com.newlauncher.tv.core.CommercialV3Bundle
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.CommonAppsResolver
import com.newlauncher.tv.core.CustomerBillingInfo
import com.newlauncher.tv.core.DateFormatterPtBr
import com.newlauncher.tv.core.DeliveredAppCredentials
import com.newlauncher.tv.core.DirectSupportMessage
import com.newlauncher.tv.core.EasyFlowPolicy
import com.newlauncher.tv.core.FrontRowTile
import com.newlauncher.tv.core.LaunchableApp
import com.newlauncher.tv.core.LauncherCopyDeduplicator
import com.newlauncher.tv.core.LauncherLockState
import com.newlauncher.tv.core.PhoneAndQrHelper
import com.newlauncher.tv.core.VpnConsentDecision
import com.newlauncher.tv.core.VpnConsentUiPolicy
import com.newlauncher.tv.core.WelcomeWizardPolicy
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import com.newlauncher.tv.databinding.ActivityNewLauncherBinding
import com.newlauncher.tv.databinding.DialogRemoteAssistedCleanBinding
import com.newlauncher.tv.databinding.DialogSetDefaultHomeBinding
import com.newlauncher.tv.system.AppIconCache
import com.newlauncher.tv.system.DirectImageLoader
import com.newlauncher.tv.system.EnrollmentReceiver
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.system.PhysicalMedium
import com.newlauncher.tv.system.QrBitmapRenderer
import com.newlauncher.tv.system.SystemSettingsNavigator
import com.newlauncher.tv.ui.ActivateDeviceDialog
import com.newlauncher.tv.ui.AppCredentialsDialog
import com.newlauncher.tv.ui.CinemaFocusColors
import com.newlauncher.tv.ui.DirectMessageDialog
import com.newlauncher.tv.ui.FocusHelper
import com.newlauncher.tv.ui.HelpSosDialog
import com.newlauncher.tv.ui.MoreAppsDialog
import com.newlauncher.tv.ui.SupportDialog
import com.newlauncher.tv.ui.TechDiagnosticsDialog
import com.newlauncher.tv.ui.UpdateAvailableDialog
import com.newlauncher.tv.ui.WelcomeWizardDialog
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * Activity principal do NewLauncher TV v2.0 (Home Launcher Oficial + Leanback + White Label Offline-First).
 *
 * REGRAS INEGOCIÁVEIS:
 * - VPN DESLIGADA por padrão; conexão direta é sempre prioritária.
 * - ZERO termos técnicos de VPN na interface frontal do cliente.
 * - Calibrado para 1280x720@160dpi (MXQ) e 1920x1080 (Android TV), D-Pad + Mouse USB.
 */
class NewLauncherActivity : AppCompatActivity() {

    private lateinit var binding: ActivityNewLauncherBinding
    private lateinit var runtime: NewLauncherAppRuntime
    private lateinit var iconCache: AppIconCache
    private lateinit var imageLoader: DirectImageLoader
    private lateinit var voiceGuide: TvVoiceGuide

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mainHandler = Handler(Looper.getMainLooper())

    private var currentProfile: WhiteLabelProfile = WhiteLabelProfile()
    private var currentSnapshot: SmartConnectionSnapshot? = null
    private var currentUpdate: AvailableUpdate? = null
    private var currentCleanSummary: CleanSummaryCache = CleanSummaryCache()
    private var currentCommercialV3: CommercialV3Bundle = CommercialV3Bundle()
    private var effectiveCarouselSlides: List<CarouselSlide> = emptyList()
    private var carouselIndex: Int = 0
    private var wasLockedUi: Boolean = false
    private var lastLockQrPayload: String? = null
    private var installedApps: List<LaunchableApp> = emptyList()
    private var activeDialog: Dialog? = null
    private var currentlyDisplayedDirectMessageId: String? = null
    private var suppressDirectMessageAckOnDismiss: Boolean = false
    private var isActivityResumed: Boolean = false
    private var activeCleanerSubtitleView: TextView? = null
    private var pendingRealtimeUninstallPackage: String? = null
    private var lastPromptedRealtimeThreatPackage: String? = null
    private var pendingAutoLaunchAfterInstallPackage: String? = null
    private var pendingInstallAfterUninstallPackage: String? = null
    private var pendingInstallAfterUninstallApkPath: String? = null
    private var lastQrPayload: String? = null
    private var receiversRegistered = false
    private var currentPrimaryArgb: Int = CinemaFocusColors.DEFAULT_PRIMARY_ARGB
    private var currentFocusAccentArgb: Int = CinemaFocusColors.DEFAULT_ACCENT_ARGB
    private var statusDotPulseAnimator: ObjectAnimator? = null
    private var launchedExternalTvAppThisSession: Boolean = false
    private var userReturnedFromTvAppThisSession: Boolean = false
    private var hasAutoOpenedTvInSession: Boolean = false
    private var isAutoOpenCountdownActive: Boolean = false
    private var autoOpenRemainingSec: Int = 0
    private var autoOpenCountdownCancelledByUser: Boolean = false
    private var hasPromptedDefaultHomeThisSession: Boolean = false
    private var pendingManualVpnPackage: String? = null
    private var pendingManualVpnAutoOpenTv: Boolean = true
    private var suppressNextResumeVpnTeardown: Boolean = false
    private var vpnConsentDialogInFlight: Boolean = false
    private val assistedCleanQueue = ArrayDeque<String>()
    private var assistedCleanInitialPackages: List<String> = emptyList()

    private val vpnConsentLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            handleVpnConsentResult(result.resultCode)
        }

    private val carouselEaseOut = DecelerateInterpolator()

    private val autoOpenCountdownTicker = object : Runnable {
        override fun run() {
            if (!isAutoOpenCountdownActive || !isCurrentlyVisible || isFinishing || isDestroyed) {
                cancelAutoOpenTvCountdown()
                return
            }
            if (currentCommercialV3.launcherLock.locked || activeDialog?.isShowing == true) {
                cancelAutoOpenTvCountdown()
                return
            }
            autoOpenRemainingSec -= 1
            if (autoOpenRemainingSec > 0) {
                updateAutoOpenCountdownBanner(autoOpenRemainingSec)
                mainHandler.postDelayed(this, 1_000L)
            } else {
                isAutoOpenCountdownActive = false
                autoOpenRemainingSec = 0
                binding.tvAutoOpenCountdown.text = ""
                binding.tvAutoOpenCountdown.visibility = View.GONE
                hasAutoOpenedTvInSession = true
                onPrimaryTvClicked()
            }
        }
    }

    private val carouselTicker = object : Runnable {
        override fun run() {
            if (!isCurrentlyVisible || currentCommercialV3.launcherLock.locked) return
            if (effectiveCarouselSlides.size >= 2) {
                advanceCarouselSlide(animate = true)
            }
        }
    }

    private var hasSentInitialStartHeartbeat: Boolean = false

    private val heartbeatTicker = object : Runnable {
        override fun run() {
            val forceInitial = !hasSentInitialStartHeartbeat
            hasSentInitialStartHeartbeat = true
            runtime.sendHeartbeatAndProcessCommandsAsync(force = forceInitial)
            runtime.telemetryExecutor.execute {
                runtime.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = isCurrentlyVisible)
                runtime.engine.checkInactivityTimeout()
            }
            val nextDelayMs = runtime.getEffectiveHeartbeatIntervalMs().coerceIn(5_000L, HEARTBEAT_INTERVAL_MS)
            mainHandler.postDelayed(this, nextDelayMs)
        }
    }

    private val packageReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val pkg = intent.data?.schemeSpecificPart
            if (!pkg.isNullOrBlank()) {
                when (action) {
                    Intent.ACTION_PACKAGE_ADDED -> {
                        val pendingPkg = pendingAutoLaunchAfterInstallPackage
                        if (!pendingPkg.isNullOrBlank() && pkg.equals(pendingPkg, ignoreCase = true)) {
                            pendingAutoLaunchAfterInstallPackage = null
                            Toast.makeText(
                                this@NewLauncherActivity,
                                "Aplicativo de TV instalado! Abrindo...",
                                Toast.LENGTH_LONG
                            ).show()
                            reloadAppsAndFrontRow()
                            mainHandler.postDelayed({
                                if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                                    launchTvApp(pkg, isPrimaryHeroClick = true)
                                }
                            }, 350L)
                            return
                        }
                    }
                    Intent.ACTION_PACKAGE_REMOVED, Intent.ACTION_PACKAGE_FULLY_REMOVED -> {
                        runtime.engine.onPackageRemoved(pkg)
                        if (lastPromptedRealtimeThreatPackage == pkg) {
                            lastPromptedRealtimeThreatPackage = null
                        }
                        val swapPkg = pendingInstallAfterUninstallPackage
                        val swapPath = pendingInstallAfterUninstallApkPath
                        if (!swapPkg.isNullOrBlank() &&
                            !swapPath.isNullOrBlank() &&
                            pkg.equals(swapPkg, ignoreCase = true)
                        ) {
                            pendingInstallAfterUninstallPackage = null
                            pendingInstallAfterUninstallApkPath = null
                            val apkFile = File(swapPath)
                            if (apkFile.exists() && apkFile.length() > 0L) {
                                pendingAutoLaunchAfterInstallPackage = pkg
                                mainHandler.postDelayed({
                                    if (!isFinishing && !isDestroyed) {
                                        Toast.makeText(
                                            this@NewLauncherActivity,
                                            "Versão anterior removida! Instalando a versão nova agora…",
                                            Toast.LENGTH_LONG
                                        ).show()
                                        runtime.apkDownloader.launchOfficialInstaller(apkFile)
                                    }
                                }, 250L)
                            }
                        }
                    }
                    Intent.ACTION_PACKAGE_REPLACED ->
                        runtime.engine.onPackageReplaced(pkg)
                }
            }
            reloadAppsAndFrontRow()
        }
    }

    private val timeAndUnlockReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_USER_UNLOCKED) {
                currentProfile = runtime.store.loadProfileOffline()
                applyProfileToUi(currentProfile)
                reloadAppsAndFrontRow()
                runtime.syncRemoteConfigAsync()
            }
            updateHeaderDateAndNetworkIcon()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityNewLauncherBinding.inflate(layoutInflater)
        setContentView(binding.root)

        runtime = NewLauncherAppRuntime.getInstance(this)
        iconCache = AppIconCache(this)
        imageLoader = DirectImageLoader(this, runtime.directHttp)
        voiceGuide = TvVoiceGuide(this, runtime.store)

        setupVisualChrome()
        setupListeners()
        observeRuntimeFlows()

        currentProfile = runtime.profileFlow.value
        currentCommercialV3 = runtime.commercialV3Flow.value
        applyProfileToUi(currentProfile)
        applyCommercialV3ToUi(currentCommercialV3)
        reloadAppsAndFrontRow()
        updateHeaderDateAndNetworkIcon()

        handleIncomingIntent(intent)
        runtime.syncRemoteConfigAsync()

        val hasAutoEnrollIntent = intent?.action == EnrollmentReceiver.ACTION_ENROLL ||
            intent?.getBooleanExtra("auto_enroll", false) == true
        val willPromptActivation = EasyFlowPolicy.shouldAutoPromptActivation(
            isEnrolled = runtime.store.isEnrolled(),
            isLauncherLocked = currentCommercialV3.launcherLock.locked,
            alreadyPromptedThisSession = hasAutoPromptedActivationInSession,
            hasAutoEnrollIntent = hasAutoEnrollIntent
        )
        if (willPromptActivation) {
            hasAutoPromptedActivationInSession = true
            mainHandler.postDelayed({
                if (!isFinishing &&
                    !isDestroyed &&
                    !runtime.store.isEnrolled() &&
                    !currentCommercialV3.launcherLock.locked &&
                    activeDialog?.isShowing != true
                ) {
                    showActivateDeviceDialog(allowRebind = false)
                }
            }, AUTO_PROMPT_ACTIVATION_DELAY_MS)
        } else if (runtime.store.isEnrolled() && !currentCommercialV3.launcherLock.locked) {
            mainHandler.postDelayed({
                if (isFinishing || isDestroyed || currentCommercialV3.launcherLock.locked) return@postDelayed
                if (!maybeShowWelcomeWizardIfEligible()) {
                    if (!runtime.appsRepo.isDefaultHomeLauncher()) {
                        maybePromptSetDefaultHomeOnce(0L)
                    } else {
                        maybeStartAutoOpenTvCountdown()
                    }
                }
            }, AUTO_PROMPT_DEFAULT_HOME_DELAY_MS)
        } else {
            mainHandler.postDelayed({ maybeStartAutoOpenTvCountdown() }, AUTO_OPEN_EVAL_DELAY_MS)
        }

        updateSetDefaultHomeButtonVisibility()

        binding.cardHeroTv.post {
            if (currentCommercialV3.launcherLock.locked) {
                binding.btnLockVerifyNow.requestFocus()
            } else {
                binding.cardHeroTv.requestFocus()
            }
        }
    }

    override fun onStart() {
        super.onStart()
        isCurrentlyVisible = true
        registerDynamicReceivers()
        runtime.onNetworkStatusChanged = {
            mainHandler.post {
                if (!isFinishing && !isDestroyed) {
                    updateHeaderDateAndNetworkIcon()
                }
            }
        }
        runtime.uiCommandCallbacks = object : NewLauncherAppRuntime.UiCommandCallbacks {
            override fun onOpenTvRequested(packageName: String) {
                runOnUiThread {
                    if (!currentCommercialV3.launcherLock.locked) {
                        launchTvApp(packageName, isPrimaryHeroClick = packageName == currentProfile.tvAppPackage)
                    }
                }
            }

            override fun onShowSupportMessage(message: String) {
                runOnUiThread {
                    Toast.makeText(this@NewLauncherActivity, message, Toast.LENGTH_LONG).show()
                    if (!currentCommercialV3.launcherLock.locked) showSupportDialog()
                }
            }

            override fun onShowDirectMessage(message: DirectSupportMessage) {
                runOnUiThread {
                    maybeShowPendingDirectMessage(message)
                }
            }

            override fun onLauncherLockChanged(lockState: LauncherLockState) {
                runOnUiThread {
                    currentCommercialV3 = currentCommercialV3.copy(launcherLock = lockState)
                    applyLauncherLockState(lockState)
                }
            }

            override fun onRebootLauncherRequested() {
                runOnUiThread { recreate() }
            }

            override fun onClearCachesRequested() {
                runOnUiThread {
                    iconCache.trimMemory()
                    imageLoader.clearDiskAndMemoryCache()
                }
            }

            override fun onAppsChanged() {
                runOnUiThread {
                    reloadAppsAndFrontRow()
                }
            }

            override fun onAppCredentialsDelivered(
                credentials: DeliveredAppCredentials,
                autoOpenApp: Boolean,
                showOverlay: Boolean
            ) {
                runOnUiThread {
                    if (credentials.username.isNotBlank()) {
                        AppCredentialsDialog.copyToClipboard(
                            this@NewLauncherActivity,
                            "Usuário TV",
                            credentials.username
                        )
                    }
                    if (currentCommercialV3.launcherLock.locked) return@runOnUiThread
                    val targetPkg = credentials.packageName.ifBlank { currentProfile.tvAppPackage }
                    if (autoOpenApp && !showOverlay) {
                        Toast.makeText(
                            this@NewLauncherActivity,
                            "Usuário copiado! Abrindo ${credentials.displayAppName()}…",
                            Toast.LENGTH_LONG
                        ).show()
                        launchTvApp(targetPkg, isPrimaryHeroClick = true)
                    } else {
                        showAppCredentialsDialog(credentials)
                    }
                }
            }

            override fun onRealtimeThreatDetected(threat: DetectedThreat, removedSilently: Boolean) {
                runOnUiThread {
                    if (removedSilently) {
                        Toast.makeText(
                            this@NewLauncherActivity,
                            "Escudo NewLauncher bloqueou e removeu o app suspeito: ${threat.label}",
                            Toast.LENGTH_LONG
                        ).show()
                        reloadAppsAndFrontRow()
                    } else if (isCurrentlyVisible && !currentCommercialV3.launcherLock.locked) {
                        showRealtimeThreatAlertDialog(threat)
                    }
                }
            }

            override fun onOpenAccessibilityGuideRequested(highlightFeatures: List<String>) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                        showAccessibilityOnboardingDialog(highlightFeatures)
                    }
                }
            }

            override fun onPendingAssistedCleanAvailable(packages: List<String>) {
                runOnUiThread {
                    if (isCurrentlyVisible && !isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                        showPendingAssistedCleanDialog(packages)
                    }
                }
            }

            override fun onSuggestManualClearTvCache(packageName: String, relaunchAfter: Boolean) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                        showManualClearTvCacheDialog(packageName)
                    }
                }
            }
        }
        runtime.onVpnConsentRequiredForBoost = { targetPkg ->
            runOnUiThread {
                val decision = VpnConsentUiPolicy.decideOnRemoteEnableConsentRequired(
                    isActivityVisible = isCurrentlyVisible,
                    isFinishingOrDestroyed = isFinishing || isDestroyed
                )
                if (decision != VpnConsentDecision.OPEN_CONSENT_DIALOG) {
                    runtime.setPendingRemoteVpnConsentPkg(targetPkg)
                    return@runOnUiThread
                }
                requestManualOrRemoteVpnConsent(targetPkg, autoOpenTv = true)
            }
        }
        updateHeaderDateAndNetworkIcon()
        updateSetDefaultHomeButtonVisibility()
        reloadAppsAndFrontRow()
        currentSnapshot?.let { applyConnectionStatusToUi(it) }
        scheduleNextCarouselTick()
        hasSentInitialStartHeartbeat = false
        mainHandler.removeCallbacks(heartbeatTicker)
        mainHandler.postDelayed(heartbeatTicker, FIRST_HEARTBEAT_DELAY_MS)
    }

    override fun onResume() {
        super.onResume()
        isActivityResumed = true
        isCurrentlyVisible = true
        val returningFromExternalTvApp = launchedExternalTvAppThisSession
        if (returningFromExternalTvApp) {
            launchedExternalTvAppThisSession = false
            userReturnedFromTvAppThisSession = true
            cancelAutoOpenTvCountdown()
            runtime.onReturnedFromTvApp(
                userInitiatedBack = false,
                vpnConsentInFlight = vpnConsentDialogInFlight
            )
        }
        val skipVpnTeardown = suppressNextResumeVpnTeardown
        suppressNextResumeVpnTeardown = false
        // Economia Máxima Smart VPN: ao voltar para a tela inicial (Voltar, Home ou recriação em 1GB RAM), encerra túnel imediatamente!
        // Preserva o túnel apenas durante o retorno do diálogo de consentimento VPN do Android para concluir a ativação do Modo Turbo.
        if (!skipVpnTeardown) {
            runtime.vpnControlExecutor.execute {
                val snap = runtime.engine.snapshotFlow.value
                if (returningFromExternalTvApp || snap.vpnActive || snap.activeTvPackage != null) {
                    runtime.engine.onTvAppClosed(null)
                }
                runtime.engine.onSafeTransitionPointReached()
            }
        }
        updateSetDefaultHomeButtonVisibility()
        runtime.refreshAccessibilityState()
        (activeDialog as? WelcomeWizardDialog)?.onHostActivityResumed()
        if (!currentCommercialV3.launcherLock.locked && !isFinishing && !isDestroyed) {
            val pendingRemoteConsentPkg = runtime.consumePendingRemoteVpnConsentPkg()
            if (!pendingRemoteConsentPkg.isNullOrBlank()) {
                requestManualOrRemoteVpnConsent(pendingRemoteConsentPkg, autoOpenTv = true)
                return
            }
            if (runtime.store.isPendingOpenAccessibilityGuide()) {
                runtime.store.setPendingOpenAccessibilityGuide(false)
                if (!NewLauncherAccessibilityService.isAccessibilityServiceEnabled(this)) {
                    showAccessibilityOnboardingDialog(emptyList())
                    return
                }
            }
            val pendingAssistedPkgs = runtime.store.getPendingAssistedCleanPackages()
                .filter { runtime.appsRepo.isPackageInstalled(it) }
            if (pendingAssistedPkgs.isNotEmpty() && activeDialog?.isShowing != true) {
                showPendingAssistedCleanDialog(pendingAssistedPkgs)
                return
            } else if (pendingAssistedPkgs.isEmpty()) {
                runtime.store.clearPendingAssistedCleanPackages()
            }
        }
        val pendingInstallPkg = pendingAutoLaunchAfterInstallPackage
        if (!pendingInstallPkg.isNullOrBlank() &&
            !currentCommercialV3.launcherLock.locked &&
            runtime.appsRepo.isPackageInstalled(pendingInstallPkg)
        ) {
            pendingAutoLaunchAfterInstallPackage = null
            Toast.makeText(this, "Aplicativo de TV instalado! Abrindo...", Toast.LENGTH_LONG).show()
            reloadAppsAndFrontRow()
            mainHandler.postDelayed({
                if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                    launchTvApp(pendingInstallPkg, isPrimaryHeroClick = true)
                }
            }, 350L)
            return
        }
        val pendingThreat = runtime.pendingRealtimeThreatFlow.value
        if (pendingThreat != null &&
            !currentCommercialV3.launcherLock.locked &&
            pendingThreat.packageName != lastPromptedRealtimeThreatPackage
        ) {
            if (runtime.appsRepo.isPackageInstalled(pendingThreat.packageName)) {
                showRealtimeThreatAlertDialog(pendingThreat)
                return
            } else {
                runtime.clearPendingRealtimeThreat(pendingThreat.packageName)
            }
        }
        // Exibe avisos/broadcasts recebidos enquanto o cliente assistia TV em background (sem duplicar nem perder o aviso!)
        val pendingDirectMsg = runtime.commercialV3Flow.value.directMessage ?: currentCommercialV3.directMessage
        if (!currentCommercialV3.launcherLock.locked &&
            !isFinishing &&
            !isDestroyed &&
            activeDialog?.isShowing != true &&
            maybeShowPendingDirectMessage(pendingDirectMsg)
        ) {
            return
        }
        if (!returningFromExternalTvApp &&
            !currentCommercialV3.launcherLock.locked &&
            activeDialog?.isShowing != true
        ) {
            if (maybeShowWelcomeWizardIfEligible()) {
                return
            }
            if (runtime.store.isEnrolled() &&
                !runtime.appsRepo.isDefaultHomeLauncher() &&
                !hasPromptedDefaultHomeThisSession
            ) {
                maybePromptSetDefaultHomeOnce(AUTO_PROMPT_DEFAULT_HOME_DELAY_MS)
            } else {
                maybeStartAutoOpenTvCountdown()
            }
        }
    }

    override fun onPause() {
        isActivityResumed = false
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        isActivityResumed = false
        isCurrentlyVisible = false
        runtime.onNetworkStatusChanged = null
        cancelAutoOpenTvCountdown()
        stopStatusDotPulse()
        mainHandler.removeCallbacks(heartbeatTicker)
        mainHandler.removeCallbacks(carouselTicker)
        unregisterDynamicReceivers()
        iconCache.trimMemory()
        imageLoader.trimMemory()
    }

    override fun onDestroy() {
        runtime.onVpnConsentRequiredForBoost = null
        vpnConsentDialogInFlight = false
        cancelAutoOpenTvCountdown()
        stopStatusDotPulse()
        dismissActiveDialog(suppressDirectMessageAck = true)
        if (::voiceGuide.isInitialized) {
            voiceGuide.shutdown()
        }
        uiScope.cancel()
        iconCache.shutdown()
        imageLoader.shutdown()
        super.onDestroy()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
            iconCache.trimMemory()
            imageLoader.trimMemory()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (launchedExternalTvAppThisSession) {
            launchedExternalTvAppThisSession = false
            userReturnedFromTvAppThisSession = true
        }
        cancelAutoOpenTvCountdown()
        dismissActiveDialog(suppressDirectMessageAck = !isCurrentlyVisible)
        handleIncomingIntent(intent)
        // Ao pressionar HOME vindo do app de TV, encerra sessão TV ativa se necessário
        runtime.vpnControlExecutor.execute {
            runtime.engine.onTvAppClosed(null)
        }
        updateSetDefaultHomeButtonVisibility()
        binding.cardHeroTv.post {
            if (currentCommercialV3.launcherLock.locked) {
                binding.btnLockVerifyNow.requestFocus()
            } else {
                binding.cardHeroTv.requestFocus()
            }
        }
    }

    @Deprecated("Compatibilidade API 21-35")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_VPN_CONSENT) {
            handleVpnConsentResult(resultCode)
        } else if (requestCode == REQ_HOME_ROLE) {
            updateSetDefaultHomeButtonVisibility()
            if (runtime.appsRepo.isDefaultHomeLauncher()) {
                Toast.makeText(this, "NewLauncher fixado como Tela Inicial da TV!", Toast.LENGTH_LONG).show()
            }
        } else if (requestCode == REQ_GUIDED_UNINSTALL) {
            (activeDialog as? DeviceCleanerDialog)?.onGuidedUninstallStepFinished()
            reloadAppsAndFrontRow()
        } else if (requestCode == REQ_GUIDED_DISABLE_DROPPER) {
            (activeDialog as? DeviceCleanerDialog)?.onGuidedDisableStepFinished()
            reloadAppsAndFrontRow()
        } else if (requestCode == REQ_REALTIME_UNINSTALL) {
            val targetPkg = pendingRealtimeUninstallPackage
            pendingRealtimeUninstallPackage = null
            if (!targetPkg.isNullOrBlank()) {
                runtime.clearPendingRealtimeThreat(targetPkg)
                runtime.telemetryExecutor.execute {
                    runtime.cleanerEngine.finalizeAfterGuidedUninstall(
                        initialRemovedCandidatePackages = listOf(targetPkg),
                        triggeredBy = "USER_CLICK"
                    )
                }
            }
            reloadAppsAndFrontRow()
        } else if (requestCode == REQ_ASSISTED_CLEAN_UNINSTALL) {
            launchNextAssistedCleanStep()
            reloadAppsAndFrontRow()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_LEFT,
                KeyEvent.KEYCODE_DPAD_RIGHT,
                KeyEvent.KEYCODE_DPAD_UP,
                KeyEvent.KEYCODE_DPAD_DOWN -> {
                    if (isAutoOpenCountdownActive) {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                    }
                }
                KeyEvent.KEYCODE_BACK,
                KeyEvent.KEYCODE_ESCAPE,
                KeyEvent.KEYCODE_MENU -> {
                    if (isAutoOpenCountdownActive) {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        return true
                    }
                }
                KeyEvent.KEYCODE_TV,
                KeyEvent.KEYCODE_MEDIA_PLAY,
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                KeyEvent.KEYCODE_CHANNEL_UP -> {
                    if (!currentCommercialV3.launcherLock.locked && activeDialog?.isShowing != true) {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        onPrimaryTvClicked()
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_MENU && isAutoOpenCountdownActive) {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (isAutoOpenCountdownActive) {
                cancelAutoOpenTvCountdown(markCancelledByUser = true)
                return true
            }
            if (currentCommercialV3.launcherLock.locked) {
                if (activeDialog?.isShowing == true) {
                    dismissActiveDialog()
                    binding.btnLockVerifyNow.requestFocus()
                }
                return true
            }
            when (BackKeyPolicy.decide(activeDialog?.isShowing == true, runtime.appsRepo.isDefaultHomeLauncher())) {
                BackAction.CLOSE_MODAL -> {
                    dismissActiveDialog()
                    binding.cardHeroTv.requestFocus()
                    return true
                }
                BackAction.FOCUS_PRIMARY_TV -> {
                    binding.cardHeroTv.requestFocus()
                    return true
                }
                BackAction.ALLOW_EXIT -> return super.onKeyDown(keyCode, event)
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun setupVisualChrome() {
        val radiusPx = resources.getDimension(R.dimen.banner_radius)
        FocusHelper.applyRoundedClip(binding.cardHeroTv, radiusPx)
        FocusHelper.applyRoundedClip(binding.cardSideBanner, radiusPx)

        FocusHelper.attachFocusScale(binding.cardHeroTv, FocusHelper.DEFAULT_FOCUSED_SCALE, 18f)
        FocusHelper.attachFocusScale(binding.cardSideBanner, FocusHelper.DEFAULT_FOCUSED_SCALE, 18f)
        FocusHelper.attachPressFeedback(binding.cardHeroTv)
        FocusHelper.attachPressFeedback(binding.cardSideBanner)

        FocusHelper.attachFocusScale(binding.btnDockUpdate, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockActivate, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnSetDefaultHome, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockVpnTurbo, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockHelpSos, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockSupport, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockWifi, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockSettings, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachPressFeedback(binding.btnDockUpdate)
        FocusHelper.attachPressFeedback(binding.btnDockActivate)
        FocusHelper.attachPressFeedback(binding.btnSetDefaultHome)
        FocusHelper.attachPressFeedback(binding.btnDockVpnTurbo)
        FocusHelper.attachPressFeedback(binding.btnDockHelpSos)
        FocusHelper.attachPressFeedback(binding.btnDockSupport)
        FocusHelper.attachPressFeedback(binding.btnDockWifi)
        FocusHelper.attachPressFeedback(binding.btnDockSettings)

        FocusHelper.attachFocusScale(binding.btnLockVerifyNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 12f)
        FocusHelper.attachFocusScale(binding.btnLockWifiSupport, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachPressFeedback(binding.btnLockVerifyNow)
        FocusHelper.attachPressFeedback(binding.btnLockWifiSupport)
    }

    private fun setupListeners() {
        binding.cardHeroTv.setOnClickListener {
            onPrimaryTvClicked()
        }
        binding.cardHeroTv.setOnLongClickListener {
            if (!currentCommercialV3.launcherLock.locked) {
                cancelAutoOpenTvCountdown(markCancelledByUser = true)
                showTvAppRecoveryOptionsDialog()
                true
            } else {
                false
            }
        }
        binding.cardSideBanner.setOnClickListener {
            if (!currentCommercialV3.launcherLock.locked) {
                cancelAutoOpenTvCountdown(markCancelledByUser = true)
                handleSideCarouselClick()
            }
        }
        binding.btnDockUpdate.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            showUpdateDialog()
        }
        binding.btnDockActivate.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            showActivateDeviceDialog(allowRebind = false)
        }
        binding.btnSetDefaultHome.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            promptSetDefaultHomeLauncher()
        }
        binding.btnDockVpnTurbo.setOnClickListener {
            onDockVpnTurboClicked()
        }
        binding.btnDockHelpSos.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            showHelpSosDialog()
        }
        binding.btnDockSupport.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            showSupportDialog()
        }
        binding.btnDockWifi.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            SystemSettingsNavigator.openWifiSettings(this)
        }
        binding.btnDockSettings.setOnClickListener {
            cancelAutoOpenTvCountdown(markCancelledByUser = true)
            SystemSettingsNavigator.openSystemSettings(this)
        }

        binding.btnLockVerifyNow.setOnClickListener { verifyPaymentAndUnlockNow() }
        binding.btnLockWifiSupport.setOnClickListener { SystemSettingsNavigator.openWifiSettings(this) }
        binding.btnLockWifiSupport.setOnLongClickListener {
            showTechDiagnosticsDialog()
            true
        }
    }

    private fun observeRuntimeFlows() {
        uiScope.launch {
            runtime.profileFlow.collectLatest { profile ->
                currentProfile = profile
                applyProfileToUi(profile)
                updateCarouselSlides(currentCommercialV3, profile)
                reloadAppsAndFrontRow()
            }
        }
        uiScope.launch {
            runtime.commercialV3Flow.collectLatest { v3 ->
                val shortcutsChanged = v3.frontShortcuts != currentCommercialV3.frontShortcuts
                currentCommercialV3 = v3
                applyCommercialV3ToUi(v3)
                if (shortcutsChanged) reloadAppsAndFrontRow()
            }
        }
        uiScope.launch {
            runtime.engine.snapshotFlow.collectLatest { snap ->
                currentSnapshot = snap
                applyConnectionStatusToUi(snap)
            }
        }
        uiScope.launch {
            runtime.availableUpdateFlow.collectLatest { upd ->
                currentUpdate = upd
                binding.btnDockUpdate.visibility = if (upd != null) View.VISIBLE else View.GONE
                wireDockFocusLinks()
            }
        }
        uiScope.launch {
            runtime.enrolledFlow.collectLatest { isEnrolled ->
                binding.btnDockActivate.visibility = if (isEnrolled) View.GONE else View.VISIBLE
                updateSetDefaultHomeButtonVisibility()
                wireDockFocusLinks()
            }
        }
        uiScope.launch {
            runtime.cleanSummaryFlow.collectLatest { summary ->
                currentCleanSummary = summary
                applyCleanerBadgeText(activeCleanerSubtitleView, summary)
            }
        }
        uiScope.launch {
            runtime.accessibilityEnabledFlow.collectLatest { enabled ->
                if (enabled) {
                    (activeDialog as? WelcomeWizardDialog)?.onHostActivityResumed()
                }
            }
        }
    }

    private fun applyProfileToUi(profile: WhiteLabelProfile) {
        binding.tvBrandName.text = profile.displayBrand
        binding.tvLockBrandName.text = profile.displayBrand
        binding.tvPrimaryTvButtonLabel.text = profile.primaryButtonLabel
        applyAnnouncementBanner(profile.announcement)
        refreshHeroTexts()

        // Aplica tema dinâmico Cinema 4K & anel luminoso na cor do revendedor (primaryColor/accentColor)
        applyDynamicFocusTheme(profile)

        // Imagens White Label sempre carregadas via conexão DIRETA (fora da VPN!)
        // [v4.4.0] Tag guard em ivBrandLogo, ivHeroBannerImage e ivCustomBackground evita sobrescrita por carga lenta anterior
        binding.ivBrandLogo.tag = profile.logoUrl
        if (profile.logoUrl.isNotBlank()) {
            imageLoader.load(profile.logoUrl, maxW = 144, maxH = 144) { bmp ->
                if (binding.ivBrandLogo.tag != profile.logoUrl) return@load
                if (bmp != null) {
                    binding.ivBrandLogo.setImageBitmap(bmp)
                    binding.ivLockBrandLogo.setImageBitmap(bmp)
                } else {
                    binding.ivBrandLogo.setImageResource(R.drawable.ic_brand_logo)
                    binding.ivLockBrandLogo.setImageResource(R.drawable.ic_brand_logo)
                }
            }
        } else {
            binding.ivBrandLogo.setImageResource(R.drawable.ic_brand_logo)
            binding.ivLockBrandLogo.setImageResource(R.drawable.ic_brand_logo)
        }

        binding.ivHeroBannerImage.tag = profile.bannerImageUrl
        if (profile.bannerImageUrl.isNotBlank()) {
            imageLoader.load(profile.bannerImageUrl, maxW = 960, maxH = 540) { bmp ->
                if (binding.ivHeroBannerImage.tag != profile.bannerImageUrl) return@load
                if (bmp != null) {
                    binding.ivHeroBannerImage.setImageBitmap(bmp)
                    binding.ivHeroBannerImage.visibility = View.VISIBLE
                    binding.ivHeroDefaultArt.visibility = View.GONE
                    binding.viewHeroScrim.alpha = if (!currentProfile.showHeroText) {
                        BannerPresentationPolicy.HERO_IMAGE_ONLY_SCRIM_ALPHA
                    } else {
                        BannerPresentationPolicy.NORMAL_SCRIM_ALPHA
                    }
                } else {
                    binding.ivHeroBannerImage.visibility = View.GONE
                    binding.ivHeroDefaultArt.visibility = View.VISIBLE
                    binding.viewHeroScrim.alpha = BannerPresentationPolicy.NORMAL_SCRIM_ALPHA
                }
            }
        } else {
            binding.ivHeroBannerImage.visibility = View.GONE
            binding.ivHeroDefaultArt.visibility = View.VISIBLE
            binding.viewHeroScrim.alpha = BannerPresentationPolicy.NORMAL_SCRIM_ALPHA
        }

        binding.ivCustomBackground.tag = profile.backgroundUrl
        if (profile.backgroundUrl.isNotBlank()) {
            imageLoader.load(profile.backgroundUrl, maxW = 1280, maxH = 720) { bmp ->
                if (binding.ivCustomBackground.tag != profile.backgroundUrl) return@load
                if (bmp != null) {
                    binding.ivCustomBackground.setImageBitmap(bmp)
                    binding.ivCustomBackground.alpha = 0.50f
                } else {
                    binding.ivCustomBackground.setImageResource(R.drawable.bg_tv_cinema_default)
                    binding.ivCustomBackground.alpha = 0.88f
                }
            }
        } else {
            binding.ivCustomBackground.setImageResource(R.drawable.bg_tv_cinema_default)
            binding.ivCustomBackground.alpha = 0.88f
        }

        currentSnapshot?.let { applyConnectionStatusToUi(it) }
    }

    private fun applyAnnouncementBanner(rawAnnouncement: String) {
        val clean = rawAnnouncement.trim().takeUnless { it.equals("null", ignoreCase = true) }.orEmpty()
        if (clean.isNotEmpty()) {
            binding.tvAnnouncementText.text = clean
            binding.boxAnnouncementBanner.visibility = View.VISIBLE
        } else {
            binding.tvAnnouncementText.text = ""
            binding.boxAnnouncementBanner.visibility = View.GONE
        }
    }

    private fun applyDynamicFocusTheme(profile: WhiteLabelProfile) {
        currentPrimaryArgb = CinemaFocusColors.resolvePrimaryArgb(profile.primaryColorHex)
        currentFocusAccentArgb = CinemaFocusColors.resolveFocusAccentArgb(
            primaryColorHex = profile.primaryColorHex,
            accentColorHex = profile.accentColorHex
        )

        // Botão CTA primário pílula com brilho na cor do revendedor + contraste automático WCAG
        binding.pillPrimaryTvCta.background = FocusHelper.buildPrimaryCtaPill(
            context = this,
            primaryArgb = currentPrimaryArgb,
            accentArgb = currentFocusAccentArgb
        )
        val safePrimaryHex = if (WhiteLabelConfigParser.isSafeColorHex(profile.primaryColorHex)) {
            profile.primaryColorHex
        } else {
            "#10B981"
        }
        try {
            val fgColor = Color.parseColor(WhiteLabelConfigParser.pickContrastingForegroundHex(safePrimaryHex))
            binding.tvPrimaryTvButtonLabel.setTextColor(fgColor)
            binding.ivPrimaryTvPlayIcon.setColorFilter(fgColor)
        } catch (_: Exception) {
        }

        // Anéis luminosos dinâmicos D-Pad nos cartões principais (20dp)
        val bannerRadiusPx = resources.getDimension(R.dimen.banner_radius)
        binding.cardHeroTv.foreground = FocusHelper.buildCinemaCardForeground(
            context = this,
            cornerRadiusPx = bannerRadiusPx,
            accentArgb = currentFocusAccentArgb
        )
        binding.cardSideBanner.foreground = FocusHelper.buildCinemaCardForeground(
            context = this,
            cornerRadiusPx = bannerRadiusPx,
            accentArgb = currentFocusAccentArgb
        )

        // Pílulas da barra utilitária inferior com borda Obsidian Glass e foco na cor do revendedor
        val pillRadiusPx = FocusHelper.dpToPx(this, 999f).toFloat()
        listOf(binding.btnDockVpnTurbo, binding.btnDockSupport, binding.btnDockWifi, binding.btnDockSettings).forEach { dockBtn ->
            dockBtn.background = FocusHelper.buildGlassSurfaceSelector(
                context = this,
                cornerRadiusPx = pillRadiusPx,
                accentArgb = currentFocusAccentArgb,
                baseFillArgb = CinemaFocusColors.GLASS_PILL_ARGB,
                focusedFillArgb = CinemaFocusColors.GLASS_PILL_FOCUSED_ARGB,
                unfocusedBorderArgb = CinemaFocusColors.GLASS_BORDER_12_ARGB,
                focusStrokeDp = 2.5f
            )
        }
        binding.btnSetDefaultHome.background = FocusHelper.buildGlassSurfaceSelector(
            context = this,
            cornerRadiusPx = pillRadiusPx,
            accentArgb = currentFocusAccentArgb,
            baseFillArgb = CinemaFocusColors.CLEANER_SURFACE_ARGB,
            focusedFillArgb = CinemaFocusColors.CLEANER_FOCUSED_ARGB,
            unfocusedBorderArgb = CinemaFocusColors.withAlpha(currentFocusAccentArgb, 96),
            focusStrokeDp = 2.5f
        )
        binding.btnDockHelpSos.background = FocusHelper.buildGlassSurfaceSelector(
            context = this,
            cornerRadiusPx = pillRadiusPx,
            accentArgb = 0xFFFBBF24.toInt(),
            baseFillArgb = 0xB82B1F0C.toInt(),
            focusedFillArgb = 0xEB452A0A.toInt(),
            unfocusedBorderArgb = 0x59FBBF24.toInt(),
            focusStrokeDp = 2.5f
        )
    }

    private fun refreshHeroTexts() {
        val currentSlide = effectiveCarouselSlides.getOrNull(carouselIndex)
        val tvPkg = currentProfile.tvAppPackage.trim()
        val primaryAppLabel = installedApps.firstOrNull { it.packageName == tvPkg }?.label
            ?: currentCommercialV3.primaryTvAppDownload?.displayName().orEmpty()
        val hasCustomHeroImage = currentProfile.bannerImageUrl.isNotBlank()
        val presentation = BannerPresentationPolicy.resolveHero(
            profile = currentProfile,
            primaryTvAppName = primaryAppLabel,
            currentSlideTitle = if (currentSlide?.showText == true) currentSlide.title else "",
            currentSlideSubtitle = if (currentSlide?.showText == true) currentSlide.subtitle else "",
            hasCustomHeroImage = hasCustomHeroImage,
            connectionState = currentSnapshot?.state
        )

        binding.tvHeroLiveBadge.visibility = if (presentation.showLiveBadge) View.VISIBLE else View.GONE
        binding.tvHeroTitle.text = presentation.title
        binding.tvHeroTitle.visibility = if (presentation.showTitle) View.VISIBLE else View.GONE
        binding.tvHeroMessage.text = presentation.message
        binding.tvHeroMessage.visibility = if (presentation.showMessage) View.VISIBLE else View.GONE
        binding.viewHeroScrim.alpha = presentation.scrimAlpha
    }

    private fun applyCommercialV3ToUi(v3: CommercialV3Bundle) {
        if (!v3.autoOpenTvOnStart && isAutoOpenCountdownActive) {
            cancelAutoOpenTvCountdown()
        }
        applyDueDateBadge(v3.customerBilling)
        updateCarouselSlides(v3, currentProfile)
        applyLauncherLockState(v3.launcherLock)
        if (!v3.launcherLock.locked) {
            maybeShowPendingDirectMessage(v3.directMessage)
        }
    }

    private fun applyDueDateBadge(billing: CustomerBillingInfo) {
        val label = billing.resolvedDueLabel()
        if (!billing.showDueDateOnTv || label.isBlank()) {
            binding.tvDueDateBadge.visibility = View.GONE
            return
        }
        binding.tvDueDateBadge.text = label
        binding.tvDueDateBadge.visibility = View.VISIBLE
        // Cor semântica no Top HUD: verde (OK), âmbar (DUE_SOON) e vermelho (OVERDUE)
        when (billing.dueTone.uppercase()) {
            "DUE_SOON" -> {
                binding.tvDueDateBadge.setBackgroundResource(R.drawable.bg_header_pill_warn)
                binding.tvDueDateBadge.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
            }
            "OVERDUE" -> {
                binding.tvDueDateBadge.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.tvDueDateBadge.setTextColor(ContextCompat.getColor(this, R.color.red_bright))
            }
            else -> {
                binding.tvDueDateBadge.setBackgroundResource(R.drawable.bg_due_pill_ok)
                binding.tvDueDateBadge.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
            }
        }
    }

    private fun updateCarouselSlides(v3: CommercialV3Bundle, profile: WhiteLabelProfile) {
        val newSlides = CommercialV3Parser.buildEffectiveCarouselSlides(v3, profile)
        val changed = newSlides != effectiveCarouselSlides
        effectiveCarouselSlides = newSlides
        if (changed) {
            carouselIndex = 0
            renderCarouselSlide(animate = false)
            scheduleNextCarouselTick()
        } else if (effectiveCarouselSlides.isNotEmpty()) {
            renderCarouselSlide(animate = false)
        }
    }

    private fun advanceCarouselSlide(animate: Boolean) {
        if (effectiveCarouselSlides.size < 2) return
        carouselIndex = (carouselIndex + 1) % effectiveCarouselSlides.size
        renderCarouselSlide(animate = animate)
        scheduleNextCarouselTick()
    }

    private fun scheduleNextCarouselTick() {
        mainHandler.removeCallbacks(carouselTicker)
        if (!isCurrentlyVisible || currentCommercialV3.launcherLock.locked) return
        if (effectiveCarouselSlides.size < 2) return
        val current = effectiveCarouselSlides.getOrNull(carouselIndex) ?: return
        val delayMs = current.durationSec.coerceIn(3, 60) * 1_000L
        mainHandler.postDelayed(carouselTicker, delayMs)
    }

    private fun renderCarouselSlide(animate: Boolean) {
        val slide = effectiveCarouselSlides.getOrNull(carouselIndex) ?: return

        fun applySlideContent() {
            val bgUrl = slide.imageUrl.ifBlank { currentProfile.promoBannerImageUrl }
            val hasCustomBg = bgUrl.isNotBlank()

            val rawFooterText = when (slide.type) {
                CarouselSlideType.PIX -> {
                    val amount = CommercialV3Parser.formatCurrencyBrl(currentCommercialV3.pixPayment.amountBrl)
                    val safePixKey = PhoneAndQrHelper.sanitizePixKey(currentCommercialV3.pixPayment.pixKey)
                    when {
                        amount.isNotBlank() && safePixKey.isNotBlank() ->
                            "$amount · PIX $safePixKey"
                        safePixKey.isNotBlank() ->
                            "PIX: $safePixKey"
                        amount.isNotBlank() -> "Valor: $amount"
                        else -> "Clique OK para ampliar"
                    }
                }
                CarouselSlideType.WHATSAPP -> {
                    val phoneFormatted = PhoneAndQrHelper.formatBrazilianPhone(currentProfile.supportContact)
                    phoneFormatted.ifBlank { "" }
                }
                CarouselSlideType.BANNER -> {
                    if (effectiveCarouselSlides.size >= 2) LauncherCopyDeduplicator.SIDE_FOOTER_NEXT_SLIDE else ""
                }
            }
            val qrPayload = when (slide.type) {
                CarouselSlideType.PIX -> PhoneAndQrHelper.sanitizePixBrcode(
                    primaryBrcode = slide.qrContent,
                    fallbackBrcode = if (currentCommercialV3.pixPayment.enabled) currentCommercialV3.pixPayment.brcodePayload else "",
                    declaredPixKey = currentCommercialV3.pixPayment.pixKey
                )
                CarouselSlideType.WHATSAPP -> CommercialV3Parser.sanitizeWhatsappQr(
                    slide.qrContent,
                    currentProfile.supportContact,
                    ""
                )
                CarouselSlideType.BANNER -> {
                    val rawQr = slide.qrContent.trim()
                    when {
                        rawQr.isEmpty() -> ""
                        PhoneAndQrHelper.isValidRealPixBrcode(rawQr, currentCommercialV3.pixPayment.pixKey) -> rawQr
                        else -> PhoneAndQrHelper.resolveWhatsappQrUrl(rawQr)
                    }
                }
            }

            val presentation = BannerPresentationPolicy.resolveSideSlide(
                slide = slide,
                hasCustomBg = hasCustomBg,
                qrPayload = qrPayload,
                rawFooterText = rawFooterText,
                hasMultipleSlides = effectiveCarouselSlides.size >= 2
            )

            binding.tvSideTag.text = presentation.tagText
            if (slide.type == CarouselSlideType.PIX) {
                binding.tvSideTag.setBackgroundResource(R.drawable.bg_pix_tag_pill)
                binding.tvSideTag.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
            } else {
                binding.tvSideTag.setBackgroundResource(R.drawable.bg_ad_tag_pill)
                binding.tvSideTag.setTextColor(ContextCompat.getColor(this, R.color.gold_tag_text))
            }
            binding.tvSideTag.visibility = if (presentation.showTag) View.VISIBLE else View.GONE

            binding.tvSideTitle.text = presentation.titleText
            binding.tvSideTitle.visibility = if (presentation.showTitle) View.VISIBLE else View.GONE

            binding.tvSideSubtitle.text = presentation.subtitleText
            binding.tvSideSubtitle.visibility = if (presentation.showSubtitle) View.VISIBLE else View.GONE

            binding.tvSidePhone.text = presentation.footerText
            binding.tvSidePhone.visibility = if (presentation.showFooter) View.VISIBLE else View.GONE

            // QR Code real (PIX EMV ou WhatsApp wa.me) em alta nitidez dentro de moldura branca pura arredondada (16dp)
            if (presentation.showQr) {
                binding.boxSideQr.visibility = View.VISIBLE
                if (qrPayload != lastQrPayload) {
                    lastQrPayload = qrPayload
                    binding.ivSideQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 320))
                }
            } else {
                binding.boxSideQr.visibility = View.GONE
            }
            binding.sideBodyContainer.visibility =
                if (presentation.showSubtitle || presentation.showQr) View.VISIBLE else View.GONE

            // Scrim limpo/transparente no modo somente imagem (100% brilho e nitidez para Banners 1..6),
            // mantendo scrim WCAG AA sempre que houver texto ou QR Code!
            binding.viewSideScrim.alpha = presentation.scrimAlpha
            binding.viewSideScrim.visibility = if (presentation.showScrim) View.VISIBLE else View.GONE

            refreshHeroTexts()

            // Imagem de fundo do slide (baixada sempre via conexão direta fora da VPN)
            binding.ivSideBannerImage.tag = bgUrl
            if (hasCustomBg) {
                imageLoader.load(bgUrl, maxW = 768, maxH = 512) { bmp ->
                    if (binding.ivSideBannerImage.tag != bgUrl) return@load
                    if (bmp != null) {
                        binding.ivSideBannerImage.setImageBitmap(bmp)
                        binding.ivSideBannerImage.visibility = View.VISIBLE
                        binding.ivSideDefaultArt.visibility = View.GONE
                        binding.viewSideScrim.alpha = presentation.scrimAlpha
                        binding.viewSideScrim.visibility = if (presentation.showScrim) View.VISIBLE else View.GONE
                    } else {
                        binding.ivSideBannerImage.visibility = View.GONE
                        binding.ivSideDefaultArt.visibility = View.VISIBLE
                        binding.viewSideScrim.alpha = BannerPresentationPolicy.NORMAL_SCRIM_ALPHA
                        binding.viewSideScrim.visibility = View.VISIBLE
                    }
                }
            } else {
                binding.ivSideBannerImage.visibility = View.GONE
                binding.ivSideDefaultArt.visibility = View.VISIBLE
                binding.viewSideScrim.alpha = BannerPresentationPolicy.NORMAL_SCRIM_ALPHA
                binding.viewSideScrim.visibility = View.VISIBLE
            }

            renderCarouselDots()
        }

        if (!animate) {
            binding.sideCarouselContent.animate().cancel()
            binding.sideCarouselContent.alpha = 1f
            applySlideContent()
            return
        }

        binding.sideCarouselContent.animate().cancel()
        binding.sideCarouselContent.animate()
            .alpha(0f)
            .setDuration(130L)
            .setInterpolator(carouselEaseOut)
            .withEndAction {
                applySlideContent()
                binding.sideCarouselContent.animate()
                    .alpha(1f)
                    .setDuration(250L)
                    .setInterpolator(carouselEaseOut)
                    .start()
            }
            .start()
    }

    private fun renderCarouselDots() {
        val container = binding.carouselDotsContainer
        container.removeAllViews()
        if (effectiveCarouselSlides.size < 2) {
            container.visibility = View.GONE
            return
        }
        container.visibility = View.VISIBLE
        val density = resources.displayMetrics.density
        val dotHeight = (5 * density).toInt().coerceAtLeast(4)
        val dotInactiveW = (7 * density).toInt().coerceAtLeast(5)
        val dotActiveW = (22 * density).toInt().coerceAtLeast(16)
        val dotGap = (5 * density).toInt().coerceAtLeast(4)

        effectiveCarouselSlides.forEachIndexed { idx, _ ->
            val dot = View(this)
            val isActive = idx == carouselIndex
            val lp = LinearLayout.LayoutParams(if (isActive) dotActiveW else dotInactiveW, dotHeight)
            if (idx < effectiveCarouselSlides.lastIndex) lp.marginEnd = dotGap
            dot.layoutParams = lp
            if (isActive) {
                dot.background = FocusHelper.buildCarouselActivePill(this, currentFocusAccentArgb)
            } else {
                dot.setBackgroundResource(R.drawable.bg_carousel_dot_inactive)
            }
            container.addView(dot)
        }
    }

    private fun handleSideCarouselClick() {
        val slide = effectiveCarouselSlides.getOrNull(carouselIndex)
        if (slide == null) {
            showSupportDialog()
            return
        }
        when (slide.type) {
            CarouselSlideType.PIX -> {
                showDialog(
                    DirectMessageDialog.forPixPayment(
                        context = this,
                        pix = currentCommercialV3.pixPayment,
                        brcodeOverride = slide.qrContent,
                        title = slide.title,
                        subtitle = slide.subtitle,
                        supportContact = currentProfile.supportContact,
                        hasMultipleSlides = effectiveCarouselSlides.size >= 2,
                        onNextSlide = { advanceCarouselSlide(animate = true) }
                    )
                )
            }
            CarouselSlideType.BANNER -> {
                if (effectiveCarouselSlides.size >= 2) {
                    advanceCarouselSlide(animate = true)
                } else {
                    showSupportDialog()
                }
            }
            CarouselSlideType.WHATSAPP -> {
                showSupportDialog()
            }
        }
    }

    private fun maybeShowPendingDirectMessage(msg: DirectSupportMessage?): Boolean {
        if (msg == null || isFinishing || isDestroyed) return false
        if (activeDialog?.isShowing == true && currentlyDisplayedDirectMessageId == msg.id) {
            return true
        }
        val canDisplay = CommercialV3Parser.canDisplayDirectMessageNow(
            msg = msg,
            lastSeenMessageId = runtime.store.getLastSeenDirectMessageId(),
            isLauncherLocked = currentCommercialV3.launcherLock.locked,
            isActivityForeground = isCurrentlyVisible && isActivityResumed,
            currentlyDisplayedMessageId = if (activeDialog?.isShowing == true) currentlyDisplayedDirectMessageId else null
        )
        if (!canDisplay) return false

        // Marca como exibida apenas quando o usuário fechar/confirmar o diálogo visto em primeiro plano
        showDialog(
            DirectMessageDialog.fromDirectMessage(
                context = this,
                msg = msg,
                profile = currentProfile,
                pix = currentCommercialV3.pixPayment,
                onAcknowledged = {
                    val suppressed = suppressDirectMessageAckOnDismiss
                    if (currentlyDisplayedDirectMessageId == msg.id) {
                        currentlyDisplayedDirectMessageId = null
                    }
                    if (!suppressed) {
                        runtime.store.markDirectMessageSeen(msg.id)
                    }
                }
            )
        )
        currentlyDisplayedDirectMessageId = msg.id
        return true
    }

    private fun applyLauncherLockState(lock: LauncherLockState) {
        if (lock.locked) {
            cancelAutoOpenTvCountdown()
            if (!wasLockedUi) {
                dismissActiveDialog()
                mainHandler.removeCallbacks(carouselTicker)
            }
            wasLockedUi = true
            binding.rootLauncher.visibility = View.INVISIBLE
            binding.lockOverlay.visibility = View.VISIBLE
            updateSetDefaultHomeButtonVisibility()

            binding.tvLockBrandName.text = currentProfile.displayBrand
            val dueInfo = currentCommercialV3.customerBilling
            val dueBadgeText = dueInfo.resolvedDueLabel().ifBlank { getString(R.string.lock_due_badge_default) }
            binding.tvLockBrandPill.text = dueBadgeText.uppercase()
            if (dueInfo.dueTone.equals("OVERDUE", ignoreCase = true)) {
                binding.tvLockBrandPill.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.tvLockBrandPill.setTextColor(ContextCompat.getColor(this, R.color.red_bright))
            } else {
                binding.tvLockBrandPill.setBackgroundResource(R.drawable.bg_header_pill_warn)
                binding.tvLockBrandPill.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
            }
            binding.tvLockTitle.text = getString(R.string.lock_title_default)
            binding.tvLockMessage.text = lock.message.ifBlank { getString(R.string.lock_message_default) }

            val rawWa = lock.supportWhatsapp.takeUnless {
                it.isBlank() || PhoneAndQrHelper.isPlaceholderWhatsapp(it)
            } ?: currentProfile.supportContact
            val formattedWa = PhoneAndQrHelper.formatBrazilianPhone(rawWa)
            val realWaQr = CommercialV3Parser.sanitizeWhatsappQr("", rawWa, "")
            if (formattedWa.isNotBlank() && realWaQr.isNotBlank()) {
                binding.tvLockWhatsapp.text = "WhatsApp: $formattedWa"
                binding.tvLockWhatsapp.visibility = View.VISIBLE
            } else if (formattedWa.isNotBlank()) {
                binding.tvLockWhatsapp.text = "Atendimento: $formattedWa"
                binding.tvLockWhatsapp.visibility = View.VISIBLE
            } else {
                binding.tvLockWhatsapp.visibility = View.GONE
            }

            val safeKeyTxt = PhoneAndQrHelper.sanitizePixKey(lock.pixKey)
                .ifBlank { PhoneAndQrHelper.sanitizePixKey(currentCommercialV3.pixPayment.pixKey) }
            val safePixBrcode = PhoneAndQrHelper.sanitizePixBrcode(
                primaryBrcode = lock.pixBrcode,
                fallbackBrcode = if (currentCommercialV3.pixPayment.enabled) currentCommercialV3.pixPayment.brcodePayload else "",
                declaredPixKey = safeKeyTxt
            )
            binding.boxLockAutoUnlock.visibility = if (safePixBrcode.isNotBlank()) View.VISIBLE else View.GONE

            val qrPayload = safePixBrcode.ifBlank { realWaQr }

            if (qrPayload.isNotBlank()) {
                binding.boxLockQrSection.visibility = View.VISIBLE
                if (qrPayload != lastLockQrPayload) {
                    lastLockQrPayload = qrPayload
                    binding.ivLockQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 380))
                }
                if (safePixBrcode.isNotBlank()) {
                    val amountTxt = CommercialV3Parser.formatCurrencyBrl(
                        lock.amountBrl.takeIf { it > 0.0 } ?: currentCommercialV3.pixPayment.amountBrl
                    )
                    binding.tvLockQrCaption.text = buildString {
                        append(getString(R.string.lock_qr_pix_caption))
                        if (amountTxt.isNotBlank()) append("\n").append(amountTxt)
                        if (safeKeyTxt.isNotBlank()) append(" · ").append(safeKeyTxt)
                    }
                } else {
                    binding.tvLockQrCaption.text = getString(R.string.lock_qr_whatsapp_caption)
                }
            } else {
                binding.boxLockQrSection.visibility = View.GONE
            }

            binding.btnLockVerifyNow.post { binding.btnLockVerifyNow.requestFocus() }
        } else {
            val justUnlocked = wasLockedUi
            wasLockedUi = false
            binding.lockOverlay.visibility = View.GONE
            binding.tvLockStatus.visibility = View.GONE
            binding.rootLauncher.visibility = View.VISIBLE
            updateSetDefaultHomeButtonVisibility()
            scheduleNextCarouselTick()
            if (justUnlocked) {
                Toast.makeText(this, "Acesso liberado!", Toast.LENGTH_SHORT).show()
                binding.cardHeroTv.post { binding.cardHeroTv.requestFocus() }
            }
        }
    }

    private fun verifyPaymentAndUnlockNow() {
        binding.btnLockVerifyNow.isEnabled = false
        binding.tvLockStatus.text = "Verificando liberação com o servidor…"
        binding.tvLockStatus.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
        binding.tvLockStatus.visibility = View.VISIBLE

        runtime.syncRemoteConfigAsync { ok ->
            runOnUiThread {
                binding.btnLockVerifyNow.isEnabled = true
                if (!runtime.commercialV3Flow.value.launcherLock.locked) {
                    applyLauncherLockState(runtime.commercialV3Flow.value.launcherLock)
                } else {
                    val hasRealWa = PhoneAndQrHelper.hasRealWhatsapp(
                        runtime.commercialV3Flow.value.launcherLock.supportWhatsapp.takeUnless {
                            it.isBlank() || PhoneAndQrHelper.isPlaceholderWhatsapp(it)
                        } ?: currentProfile.supportContact
                    )
                    binding.tvLockStatus.text = if (ok) {
                        if (hasRealWa) {
                            "Pagamento ainda não confirmado. Aguarde alguns segundos ou fale no WhatsApp."
                        } else {
                            "Pagamento ainda não confirmado. Aguarde alguns segundos ou fale com seu revendedor."
                        }
                    } else {
                        "Sem comunicação com o servidor. Verifique seu Wi-Fi no botão ao lado."
                    }
                    binding.tvLockStatus.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
                    binding.tvLockStatus.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun applyConnectionStatusToUi(snapshot: SmartConnectionSnapshot) {
        val friendly = ClientStatusMapper.map(snapshot.state, currentProfile.bannerSubtitle)
        binding.tvHeaderStatusText.text = friendly.headerPillLabel
        refreshHeroTexts()
        updateDockVpnTurboUi(snapshot)

        when (friendly.tone) {
            ClientStatusTone.OK -> {
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_online)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_green)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
                // Ponto pulsante discreto via alpha suave APENAS quando conectado
                startStatusDotPulse()
            }
            ClientStatusTone.ADJUSTING -> {
                stopStatusDotPulse()
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_warn)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_amber)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
            }
            ClientStatusTone.UNAVAILABLE -> {
                stopStatusDotPulse()
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_red)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.red_bright))
            }
        }

        // [P0-2] Nunca reabrir diálogo de consentimento automaticamente ao observar VPN_PERMISSION_REQUIRED
        // (evita loop infinito quando o cliente cancela ou em ROMs com stub vpndialogs quebrado).
        // O diálogo abre apenas por ação explícita do botão Modo Turbo ou comando remoto.
        VpnConsentUiPolicy.decideOnSnapshotUpdate(snapshot.state, isCurrentlyVisible)
    }

    private fun startStatusDotPulse() {
        if (!isCurrentlyVisible) return
        if (statusDotPulseAnimator?.isRunning == true) return
        stopStatusDotPulse()
        statusDotPulseAnimator = FocusHelper.createConnectedDotPulseAnimator(binding.viewHeaderStatusDot).also {
            it.start()
        }
    }

    private fun stopStatusDotPulse() {
        statusDotPulseAnimator?.cancel()
        statusDotPulseAnimator = null
        binding.viewHeaderStatusDot.alpha = 1f
    }

    private fun updateHeaderDateAndNetworkIcon() {
        binding.tvHeaderDate.text = DateFormatterPtBr.formatHeaderDate(runtime.syncedClock.nowEpochMs())
        val net = runtime.directHttp.inspectPhysicalNetwork()
        val iconRes = when (net.medium) {
            PhysicalMedium.ETHERNET -> R.drawable.ic_ethernet
            PhysicalMedium.WIFI, PhysicalMedium.OTHER -> R.drawable.ic_wifi
            PhysicalMedium.NONE -> R.drawable.ic_wifi_off
        }
        binding.ivHeaderNetIcon.setImageResource(iconRes)
    }

    private fun reloadAppsAndFrontRow() {
        installedApps = runtime.appsRepo.queryLaunchableApps()
        val container = binding.frontAppsContainer
        container.removeAllViews()
        activeCleanerSubtitleView = null

        val tiles = CommonAppsResolver.buildFrontRow(
            profile = currentProfile,
            installedApps = installedApps,
            frontShortcuts = currentCommercialV3.frontShortcuts
        )
        val gapPx = resources.getDimensionPixelSize(R.dimen.banner_gap)
        val frontRadiusPx = resources.getDimension(R.dimen.front_card_radius)
        val capsuleRadiusPx = resources.getDimension(R.dimen.front_capsule_radius)
        val inflater = LayoutInflater.from(this)
        val createdViews = ArrayList<View>(tiles.size)

        tiles.forEachIndexed { idx, tile ->
            val card = inflater.inflate(R.layout.item_front_app_card, container, false)
            card.id = View.generateViewId()
            val lp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
            if (idx < tiles.lastIndex) lp.marginEnd = gapPx
            card.layoutParams = lp

            val isCleanerCard = tile is FrontRowTile.CleanerTile
            card.background = FocusHelper.buildGlassSurfaceSelector(
                context = this,
                cornerRadiusPx = frontRadiusPx,
                accentArgb = currentFocusAccentArgb,
                baseFillArgb = if (isCleanerCard) CinemaFocusColors.CLEANER_SURFACE_ARGB else CinemaFocusColors.GLASS_SURFACE_ARGB,
                focusedFillArgb = if (isCleanerCard) CinemaFocusColors.CLEANER_FOCUSED_ARGB else CinemaFocusColors.GLASS_SURFACE_FOCUSED_ARGB,
                unfocusedBorderArgb = if (isCleanerCard) CinemaFocusColors.GLASS_BORDER_14_ARGB else CinemaFocusColors.GLASS_BORDER_12_ARGB,
                focusStrokeDp = 3f
            )

            val flCapsule = card.findViewById<FrameLayout>(R.id.flFrontIconCapsule)
            val ivIcon = card.findViewById<ImageView>(R.id.ivFrontAppIcon)
            val tvTitle = card.findViewById<TextView>(R.id.tvFrontAppTitle)
            val tvSub = card.findViewById<TextView>(R.id.tvFrontAppSubtitle)

            when (tile) {
                is FrontRowTile.LicensedExtraTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, currentPrimaryArgb, capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = tile.displayName
                    applyDockMicroBadge(tvSub, getString(R.string.front_authorized_app), MicroBadgeStyle.SAFE)
                    card.tag = tile.app.packageName
                    iconCache.loadIcon(tile.app.packageName) { bmp ->
                        if (card.tag == tile.app.packageName && bmp != null) ivIcon.setImageBitmap(bmp)
                    }
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        launchTvApp(tile.app.packageName)
                    }
                }
                is FrontRowTile.YouTubeTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, 0xFFEF4444.toInt(), capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_youtube)
                    tvTitle.text = getString(R.string.front_youtube_title)
                    applyDockMicroBadge(tvSub, getString(R.string.front_youtube_subtitle), MicroBadgeStyle.DIRECT)
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        val pkg = tile.resolvedPackage
                        if (pkg != null) {
                            // YouTube SEMPRE em conexão direta, NUNCA na VPN!
                            runtime.engine.onNonAuthorizedAppOpened(pkg)
                            if (runtime.appsRepo.launchPackage(pkg)) return@setOnClickListener
                        }
                        Toast.makeText(this, "YouTube não está instalado neste aparelho.", Toast.LENGTH_SHORT).show()
                    }
                }
                is FrontRowTile.CommonAppTile -> {
                    val catTint = resolveAppCategoryTintArgb(tile.app.packageName, "")
                    flCapsule.background = FocusHelper.buildIconCapsule(this, catTint, capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = tile.app.label
                    val badgeLabel = if (ProtectedAppsPolicy.isProtected(tile.app.packageName)) {
                        getString(R.string.front_outside_vpn)
                    } else {
                        getString(R.string.front_youtube_subtitle)
                    }
                    applyDockMicroBadge(tvSub, badgeLabel, MicroBadgeStyle.DIRECT)
                    card.tag = tile.app.packageName
                    iconCache.loadIcon(tile.app.packageName) { bmp ->
                        if (card.tag == tile.app.packageName && bmp != null) ivIcon.setImageBitmap(bmp)
                    }
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        runtime.engine.onNonAuthorizedAppOpened(tile.app.packageName)
                        if (!runtime.appsRepo.launchPackage(tile.app.packageName)) {
                            Toast.makeText(this, "Não foi possível abrir ${tile.app.label}.", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                is FrontRowTile.CustomShortcutTile -> {
                    val pkg = tile.resolvedPackage
                    val catTint = resolveAppCategoryTintArgb(pkg.orEmpty(), tile.shortcut.iconType)
                    flCapsule.background = FocusHelper.buildIconCapsule(this, catTint, capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_shortcut_streaming)
                    tvTitle.text = tile.shortcut.label.ifBlank { tile.installedApp?.label ?: "Aplicativo" }
                    val defaultStatusLabel = if (!pkg.isNullOrBlank() && ProtectedAppsPolicy.isProtected(pkg)) {
                        getString(R.string.front_outside_vpn)
                    } else {
                        getString(R.string.front_youtube_subtitle)
                    }
                    applyDockMicroBadge(tvSub, tile.shortcut.subtitle.ifBlank { defaultStatusLabel }, MicroBadgeStyle.DIRECT)
                    if (!pkg.isNullOrBlank()) {
                        card.tag = pkg
                        iconCache.loadIcon(pkg) { bmp ->
                            if (card.tag == pkg && bmp != null) ivIcon.setImageBitmap(bmp)
                        }
                    }
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        if (pkg.isNullOrBlank()) {
                            Toast.makeText(this, "${tile.shortcut.label} não está configurado.", Toast.LENGTH_SHORT).show()
                            return@setOnClickListener
                        }
                        val isExplicitVpnTvApp = !ProtectedAppsPolicy.isProtected(pkg) && (
                            pkg == currentProfile.tvAppPackage ||
                                currentProfile.licensedExtraApps.any { it.packageName == pkg && it.vpnAuthorized }
                            )
                        if (isExplicitVpnTvApp) {
                            launchTvApp(pkg)
                        } else {
                            // REGRA INVIOLÁVEL: streaming/apps comuns NUNCA acionam Smart VPN!
                            runtime.engine.onNonAuthorizedAppOpened(pkg)
                            if (!runtime.appsRepo.launchPackage(pkg)) {
                                Toast.makeText(this, "${tile.shortcut.label} não está instalado neste aparelho.", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
                FrontRowTile.CleanerTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, 0xFF14B8A6.toInt(), capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_shield_clean)
                    tvTitle.text = getString(R.string.front_cleaner_title)
                    activeCleanerSubtitleView = tvSub
                    applyCleanerBadgeText(tvSub, currentCleanSummary)
                    // Limpar TV NUNCA aciona VPN; roda 100% local com telemetria direta NOT_VPN
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        showDeviceCleanerDialog()
                    }
                }
                FrontRowTile.MoreAppsTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, 0xFF6366F1.toInt(), capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = getString(R.string.front_more_apps_title)
                    applyDockMicroBadge(tvSub, getString(R.string.front_more_apps_subtitle), MicroBadgeStyle.NEUTRAL)
                    card.setOnClickListener {
                        cancelAutoOpenTvCountdown(markCancelledByUser = true)
                        showMoreAppsDialog()
                    }
                }
            }

            FocusHelper.attachFocusScale(card, FocusHelper.DEFAULT_FOCUSED_SCALE, 14f)
            FocusHelper.attachPressFeedback(card)
            container.addView(card)
            createdViews.add(card)
        }

        wireFocusGraph(createdViews)
        refreshHeroTexts()
    }

    private enum class MicroBadgeStyle {
        DIRECT,
        SAFE,
        WARN,
        NEUTRAL
    }

    private fun applyDockMicroBadge(badgeView: TextView, label: String, style: MicroBadgeStyle) {
        badgeView.text = label
        when (style) {
            MicroBadgeStyle.DIRECT -> {
                badgeView.setBackgroundResource(R.drawable.bg_micro_badge_direct)
                badgeView.setTextColor(ContextCompat.getColor(this, R.color.blue_bright))
            }
            MicroBadgeStyle.SAFE -> {
                badgeView.setBackgroundResource(R.drawable.bg_micro_badge_safe)
                badgeView.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
            }
            MicroBadgeStyle.WARN -> {
                badgeView.setBackgroundResource(R.drawable.bg_micro_badge_warn)
                badgeView.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
            }
            MicroBadgeStyle.NEUTRAL -> {
                badgeView.setBackgroundResource(R.drawable.bg_micro_badge_neutral)
                badgeView.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
            }
        }
    }

    private fun resolveAppCategoryTintArgb(packageName: String, iconType: String): Int {
        val key = iconType.trim().uppercase()
        val pkg = packageName.trim().lowercase()
        return when {
            key == "YOUTUBE" || pkg.contains("youtube") || pkg.contains("smarttube") -> 0xFFEF4444.toInt()
            key == "NETFLIX" || pkg.contains("netflix") -> 0xFFE50914.toInt()
            key == "PRIME" || key == "PRIME_VIDEO" || pkg.contains("amazonvideo") || pkg.contains("avod") -> 0xFF00A8E1.toInt()
            key == "GLOBOPLAY" || pkg.contains("globo") -> 0xFFF97316.toInt()
            key == "DISNEY" || key == "DISNEY_PLUS" || pkg.contains("disney") -> 0xFF3B82F6.toInt()
            key == "SPOTIFY" || pkg.contains("spotify") -> 0xFF22C55E.toInt()
            key == "MAX" || pkg.contains("hbo") || pkg.contains("wbd") -> 0xFF8B5CF6.toInt()
            else -> 0xFF38BDF8.toInt()
        }
    }

    private fun applyCleanerBadgeText(subtitleView: TextView?, summary: CleanSummaryCache) {
        if (subtitleView == null) return
        when (summary.healthStatus) {
            CleanerHealthStatus.CLEAN -> {
                applyDockMicroBadge(subtitleView, getString(R.string.front_cleaner_subtitle_clean), MicroBadgeStyle.SAFE)
            }
            CleanerHealthStatus.CRITICAL -> {
                val n = summary.remainingRiskCount.coerceAtLeast(1)
                applyDockMicroBadge(subtitleView, if (n == 1) "1 alerta" else "$n alertas", MicroBadgeStyle.WARN)
            }
            CleanerHealthStatus.WARNING -> {
                applyDockMicroBadge(subtitleView, "Ver aviso", MicroBadgeStyle.WARN)
            }
            CleanerHealthStatus.NEVER_SCANNED -> {
                applyDockMicroBadge(subtitleView, getString(R.string.front_cleaner_subtitle_default), MicroBadgeStyle.SAFE)
            }
        }
    }

    private fun wireFocusGraph(frontCards: List<View>) {
        if (frontCards.isEmpty()) return
        val firstId = frontCards.first().id
        val middleId = frontCards[frontCards.size / 2].id
        val lastId = frontCards.last().id

        binding.cardHeroTv.nextFocusDownId = firstId
        binding.cardSideBanner.nextFocusDownId = lastId

        val leftDockTarget = when {
            binding.btnDockUpdate.visibility == View.VISIBLE -> binding.btnDockUpdate.id
            binding.btnDockActivate.visibility == View.VISIBLE -> binding.btnDockActivate.id
            binding.btnSetDefaultHome.visibility == View.VISIBLE -> binding.btnSetDefaultHome.id
            binding.btnDockVpnTurbo.visibility == View.VISIBLE -> binding.btnDockVpnTurbo.id
            else -> binding.btnDockSupport.id
        }

        frontCards.forEachIndexed { idx, view ->
            view.nextFocusLeftId = if (idx == 0) view.id else frontCards[idx - 1].id
            view.nextFocusRightId = if (idx == frontCards.lastIndex) view.id else frontCards[idx + 1].id
            val isLeftHalf = idx < (frontCards.size + 1) / 2
            view.nextFocusUpId = if (isLeftHalf) binding.cardHeroTv.id else binding.cardSideBanner.id
            view.nextFocusDownId = when {
                idx == 0 -> leftDockTarget
                idx == frontCards.lastIndex -> binding.btnDockSettings.id
                else -> binding.btnDockWifi.id
            }
        }

        binding.btnDockUpdate.nextFocusUpId = firstId
        binding.btnDockActivate.nextFocusUpId = firstId
        binding.btnSetDefaultHome.nextFocusUpId = firstId
        binding.btnDockVpnTurbo.nextFocusUpId = firstId
        binding.btnDockHelpSos.nextFocusUpId = middleId
        binding.btnDockSupport.nextFocusUpId = middleId
        binding.btnDockWifi.nextFocusUpId = middleId
        binding.btnDockSettings.nextFocusUpId = lastId
        wireDockFocusLinks()
    }

    private fun wireDockFocusLinks() {
        val visibleDockButtons = listOf(
            binding.btnDockUpdate,
            binding.btnDockActivate,
            binding.btnSetDefaultHome,
            binding.btnDockVpnTurbo,
            binding.btnDockHelpSos,
            binding.btnDockSupport,
            binding.btnDockWifi,
            binding.btnDockSettings
        ).filter { it.visibility == View.VISIBLE }

        visibleDockButtons.forEachIndexed { idx, btn ->
            btn.nextFocusLeftId = if (idx == 0) btn.id else visibleDockButtons[idx - 1].id
            btn.nextFocusRightId = if (idx == visibleDockButtons.lastIndex) btn.id else visibleDockButtons[idx + 1].id
            btn.nextFocusDownId = btn.id
        }

        if (binding.frontAppsContainer.childCount > 0) {
            val firstFrontCard = binding.frontAppsContainer.getChildAt(0)
            val leftDockTarget = visibleDockButtons.firstOrNull()?.id ?: binding.btnDockVpnTurbo.id
            firstFrontCard.nextFocusDownId = leftDockTarget
        }
    }

    private fun updateSetDefaultHomeButtonVisibility() {
        val showSetHome = !runtime.appsRepo.isDefaultHomeLauncher() && !currentCommercialV3.launcherLock.locked
        val targetVis = if (showSetHome) View.VISIBLE else View.GONE
        if (binding.btnSetDefaultHome.visibility != targetVis) {
            binding.btnSetDefaultHome.visibility = targetVis
            wireDockFocusLinks()
        }
    }

    private fun promptSetDefaultHomeLauncher() {
        cancelAutoOpenTvCountdown(markCancelledByUser = true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val roleManager = getSystemService(RoleManager::class.java)
                if (roleManager != null &&
                    roleManager.isRoleAvailable(RoleManager.ROLE_HOME) &&
                    !roleManager.isRoleHeld(RoleManager.ROLE_HOME)
                ) {
                    val roleIntent = roleManager.createRequestRoleIntent(RoleManager.ROLE_HOME)
                    @Suppress("DEPRECATION")
                    startActivityForResult(roleIntent, REQ_HOME_ROLE)
                    return
                }
            } catch (_: Exception) {
            }
        }

        Toast.makeText(
            this,
            getString(R.string.default_home_toast_choose),
            Toast.LENGTH_LONG
        ).show()

        val homeIntent = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_HOME)
            .apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK }

        val resolvedHomePkg = try {
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.resolveActivity(
                    homeIntent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            resolved?.activityInfo?.packageName
        } catch (_: Exception) {
            null
        }

        val anotherLauncherIsDefault = !resolvedHomePkg.isNullOrBlank() &&
            resolvedHomePkg != "android" &&
            resolvedHomePkg != packageName

        if (anotherLauncherIsDefault) {
            try {
                val homeSettingsIntent = Intent(Settings.ACTION_HOME_SETTINGS).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                if (homeSettingsIntent.resolveActivity(packageManager) != null) {
                    startActivity(homeSettingsIntent)
                    return
                }
            } catch (_: Exception) {
            }
        }

        try {
            if (homeIntent.resolveActivity(packageManager) != null) {
                startActivity(homeIntent)
                return
            }
        } catch (_: Exception) {
        }

        SystemSettingsNavigator.openHomeLauncherSettings(this)
    }

    private fun maybePromptSetDefaultHomeOnce(delayMs: Long = AUTO_PROMPT_DEFAULT_HOME_DELAY_MS) {
        if (hasPromptedDefaultHomeThisSession) return
        mainHandler.postDelayed({
            if (isFinishing || isDestroyed || !isCurrentlyVisible) return@postDelayed
            if (!runtime.store.isEnrolled() || currentCommercialV3.launcherLock.locked) return@postDelayed
            if (runtime.appsRepo.isDefaultHomeLauncher()) {
                updateSetDefaultHomeButtonVisibility()
                maybeStartAutoOpenTvCountdown()
                return@postDelayed
            }
            if (hasPromptedDefaultHomeThisSession || activeDialog?.isShowing == true) return@postDelayed
            hasPromptedDefaultHomeThisSession = true
            showSetDefaultHomeDialog()
        }, delayMs)
    }

    private fun showSetDefaultHomeDialog() {
        cancelAutoOpenTvCountdown()
        val dialog = Dialog(this, R.style.Theme_NewLauncherDialog)
        val dialogBinding = DialogSetDefaultHomeBinding.inflate(LayoutInflater.from(this))
        dialog.setContentView(dialogBinding.root)
        dialog.setCancelable(true)
        dialog.setCanceledOnTouchOutside(true)

        FocusHelper.attachFocusScale(dialogBinding.btnSetHomeNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(dialogBinding.btnSetHomeLater, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(dialogBinding.btnSetHomeNow)
        FocusHelper.attachPressFeedback(dialogBinding.btnSetHomeLater)

        dialogBinding.btnSetHomeNow.setOnClickListener {
            dialog.dismiss()
            promptSetDefaultHomeLauncher()
        }
        dialogBinding.btnSetHomeLater.setOnClickListener {
            dialog.dismiss()
            binding.cardHeroTv.post {
                binding.cardHeroTv.requestFocus()
                maybeStartAutoOpenTvCountdown()
            }
        }
        dialog.setOnCancelListener {
            binding.cardHeroTv.post { binding.cardHeroTv.requestFocus() }
        }
        dialogBinding.root.post {
            FocusHelper.animateDialogEnter(dialogBinding.root)
            dialogBinding.btnSetHomeNow.requestFocus()
        }
        showDialog(dialog)
    }

    private fun onPrimaryTvClicked() {
        cancelAutoOpenTvCountdown(markCancelledByUser = true)
        if (!currentCommercialV3.launcherLock.locked) {
            launchTvApp(currentProfile.tvAppPackage, isPrimaryHeroClick = true)
        }
    }

    private fun resolveInstalledPrimaryTvPackage(): String? {
        val profilePkg = currentProfile.tvAppPackage.trim()
        if (profilePkg.isNotEmpty() && runtime.appsRepo.isPackageInstalled(profilePkg)) {
            return profilePkg
        }
        val primaryDownloadPkg = currentCommercialV3.primaryTvAppDownload?.packageName?.trim().orEmpty()
        if (primaryDownloadPkg.isNotEmpty() && runtime.appsRepo.isPackageInstalled(primaryDownloadPkg)) {
            return primaryDownloadPkg
        }
        return null
    }

    private fun maybeStartAutoOpenTvCountdown() {
        if (!isCurrentlyVisible || isFinishing || isDestroyed) return
        if (isAutoOpenCountdownActive || autoOpenCountdownCancelledByUser) return
        val autoOpenEnabled = currentCommercialV3.autoOpenTvOnStart
        val eligible = AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
            isEnrolled = runtime.store.isEnrolled(),
            isLocked = currentCommercialV3.launcherLock.locked,
            autoOpenEnabled = autoOpenEnabled,
            primaryTvPackageInstalled = resolveInstalledPrimaryTvPackage() != null,
            alreadyAutoOpenedInSession = hasAutoOpenedTvInSession,
            userReturnedFromTvApp = userReturnedFromTvAppThisSession,
            hasOpenDialog = activeDialog?.isShowing == true
        )
        if (!eligible) return

        val delaySec = AutoOpenTvPolicy.clampDelaySec(currentCommercialV3.autoOpenTvDelaySec)
        if (delaySec <= 0) {
            hasAutoOpenedTvInSession = true
            onPrimaryTvClicked()
            return
        }

        isAutoOpenCountdownActive = true
        autoOpenRemainingSec = delaySec
        updateAutoOpenCountdownBanner(autoOpenRemainingSec)
        mainHandler.removeCallbacks(autoOpenCountdownTicker)
        mainHandler.postDelayed(autoOpenCountdownTicker, 1_000L)
    }

    private fun updateAutoOpenCountdownBanner(secondsRemaining: Int) {
        binding.tvAutoOpenCountdown.text = AutoOpenTvPolicy.formatCountdownBanner(secondsRemaining)
        binding.tvAutoOpenCountdown.visibility = View.VISIBLE
    }

    private fun cancelAutoOpenTvCountdown(markCancelledByUser: Boolean = false) {
        mainHandler.removeCallbacks(autoOpenCountdownTicker)
        isAutoOpenCountdownActive = false
        autoOpenRemainingSec = 0
        if (markCancelledByUser) {
            autoOpenCountdownCancelledByUser = true
        }
        if (::binding.isInitialized) {
            binding.tvAutoOpenCountdown.text = ""
            binding.tvAutoOpenCountdown.visibility = View.GONE
        }
    }

    private fun launchTvApp(
        packageName: String,
        isPrimaryHeroClick: Boolean = false,
        fromManualVpnBoost: Boolean = false
    ): Boolean {
        cancelAutoOpenTvCountdown()
        // Abre o app de TV prioritariamente em conexão direta; watchdog de rota monitora em background
        runtime.onTvAppLaunched(packageName, skipEngineDirectOpen = fromManualVpnBoost)
        if (runtime.appsRepo.launchPackage(packageName)) {
            launchedExternalTvAppThisSession = true
            return true
        }

        val primaryDownload = currentCommercialV3.primaryTvAppDownload
        if (isPrimaryHeroClick &&
            !fromManualVpnBoost &&
            primaryDownload != null &&
            primaryDownload.packageName.isNotBlank() &&
            !primaryDownload.packageName.equals(packageName, ignoreCase = true) &&
            runtime.appsRepo.isPackageInstalled(primaryDownload.packageName)
        ) {
            runtime.onTvAppLaunched(primaryDownload.packageName)
            if (runtime.appsRepo.launchPackage(primaryDownload.packageName)) {
                launchedExternalTvAppThisSession = true
                return true
            }
        }

        val download = EasyFlowPolicy.resolveMissingTvAppDownload(
            requestedPackage = packageName,
            isPrimaryHeroClick = isPrimaryHeroClick,
            primaryDownload = primaryDownload
        )
        if (download != null) {
            openManagedDownloadDialog(
                update = download.toAvailableUpdate(),
                isFirstInstall = true,
                appDisplayName = download.displayName(),
                autoStartDownload = false
            )
            return false
        }

        val hasRealWa = PhoneAndQrHelper.hasRealWhatsapp(currentProfile.supportContact)
        val fallbackMsg = if (hasRealWa) {
            "Fale com seu revendedor no WhatsApp para liberar o aplicativo da TV."
        } else {
            "Fale com seu revendedor para liberar o aplicativo da TV."
        }
        val fallbackDialog = AlertDialog.Builder(this)
            .setTitle("Aplicativo de TV ainda não configurado")
            .setMessage(fallbackMsg)
            .setPositiveButton("Suporte") { _, _ -> showSupportDialog() }
            .setNeutralButton("Mais Apps") { _, _ -> showMoreAppsDialog() }
            .setNegativeButton("Fechar", null)
            .create()
        showDialog(fallbackDialog)
        return false
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        if (intent.getBooleanExtra("request_vpn_permission", false)) {
            requestVpnConsentIfNeeded()
        }
        if (intent.action == EnrollmentReceiver.ACTION_ENROLL || intent.getBooleanExtra("auto_enroll", false)) {
            // [APP-03] Recusa sobrescrita de credenciais/segredos quando o aparelho já está provisionado
            if (runtime.store.isEnrolled()) return
            val serverUrl = (
                intent.getStringExtra(EnrollmentReceiver.EXTRA_SERVER_URL)?.trim()?.ifEmpty { null }
                    ?: intent.getStringExtra(EnrollmentReceiver.EXTRA_API_BASE_URL)?.trim()?.ifEmpty { null }
                    ?: runtime.store.getServerUrl()
                )
            val token = intent.getStringExtra(EnrollmentReceiver.EXTRA_ENROLLMENT_TOKEN)?.trim().orEmpty()
            val pSec = intent.getStringExtra(EnrollmentReceiver.EXTRA_POLICY_SECRET)
            val cSec = intent.getStringExtra(EnrollmentReceiver.EXTRA_COMMAND_SECRET)
            if (!pSec.isNullOrBlank() || !cSec.isNullOrBlank()) {
                runtime.store.saveHmacSecrets(pSec, cSec)
            }
            if (token.isNotBlank()) {
                runtime.performAutoEnrollment(serverUrl, token) { outcome ->
                    runOnUiThread {
                        val msg = if (outcome.success) "Aparelho configurado automaticamente!" else outcome.message
                        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    private fun requestVpnConsentIfNeeded() {
        if (!VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(Build.VERSION.SDK_INT)) return
        val consent = runCatching { NewLauncherVpnService.prepareConsentIntent(this) }.getOrNull() ?: return
        val resolvable = runCatching { consent.resolveActivity(packageManager) != null }.getOrDefault(false)
        if (!resolvable) return
        launchVpnConsentDialog(consent)
    }

    private fun requestManualOrRemoteVpnConsent(tvPkg: String, autoOpenTv: Boolean) {
        if (!VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(Build.VERSION.SDK_INT)) {
            Toast.makeText(
                this,
                "Esta TV Box (Android 5) não suporta o Modo Turbo VPN; sua TV segue na internet direta.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        val prep = runCatching { VpnService.prepare(this) }
        if (prep.isFailure) {
            Toast.makeText(
                this,
                "Esta TV Box não suporta permissão de VPN seletiva.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        val consentIntent = prep.getOrNull()
        if (consentIntent != null) {
            val hasDialogActivity = runCatching { consentIntent.resolveActivity(packageManager) != null }
                .getOrDefault(false)
            if (!hasDialogActivity) {
                Toast.makeText(
                    this,
                    "Firmware desta TV Box não possui tela de permissão VPN (VpnDialogs).",
                    Toast.LENGTH_LONG
                ).show()
                return
            }
            pendingManualVpnPackage = tvPkg
            pendingManualVpnAutoOpenTv = autoOpenTv
            suppressNextResumeVpnTeardown = true
            launchVpnConsentDialog(consentIntent)
        } else {
            triggerManualVpnActivation(tvPkg, autoOpenTvOnSuccess = autoOpenTv)
        }
    }

    private fun launchVpnConsentDialog(consentIntent: Intent) {
        if (vpnConsentDialogInFlight || isFinishing || isDestroyed) return
        vpnConsentDialogInFlight = true
        suppressNextResumeVpnTeardown = true
        if (NewLauncherAccessibilityService.isAccessibilityServiceEnabled(this)) {
            runtime.accessibilityController.enqueueTask(
                type = AutomationTaskType.CONFIRM_VPN_CONSENT,
                targetPackage = pendingManualVpnPackage ?: currentProfile.tvAppPackage,
                timeoutMs = 12_000L
            )
        }
        try {
            vpnConsentLauncher.launch(consentIntent)
        } catch (_: Exception) {
            vpnConsentDialogInFlight = false
            suppressNextResumeVpnTeardown = false
            runtime.accessibilityController.completeActiveTask()
            Toast.makeText(
                this,
                "Não foi possível abrir a tela de permissão VPN nesta TV Box.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun handleVpnConsentResult(resultCode: Int) {
        vpnConsentDialogInFlight = false
        if (runtime.accessibilityController.getActiveTask()?.type == AutomationTaskType.CONFIRM_VPN_CONSENT) {
            runtime.accessibilityController.completeActiveTask()
        }
        val pendingPkg = pendingManualVpnPackage
        val shouldAutoOpen = pendingManualVpnAutoOpenTv
        pendingManualVpnPackage = null
        pendingManualVpnAutoOpenTv = true
        if (resultCode == Activity.RESULT_OK) {
            if (!pendingPkg.isNullOrBlank()) {
                suppressNextResumeVpnTeardown = true
                triggerManualVpnActivation(pendingPkg, autoOpenTvOnSuccess = shouldAutoOpen)
            } else {
                Toast.makeText(this, "Permissão de conexão confirmada.", Toast.LENGTH_SHORT).show()
            }
        } else {
            suppressNextResumeVpnTeardown = false
            runtime.vpnControlExecutor.execute { runtime.engine.onVpnPermissionRevoked() }
            if (!pendingPkg.isNullOrBlank()) {
                Toast.makeText(
                    this,
                    "Permissão cancelada. Aperte OK em Modo Turbo quando quiser ativar.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    private fun resolvePrimaryTvPackageForVpn(): String {
        val installed = resolveInstalledPrimaryTvPackage()
        if (!installed.isNullOrBlank()) return installed
        return currentProfile.tvAppPackage.trim().ifBlank {
            currentCommercialV3.primaryTvAppDownload?.packageName?.trim().orEmpty()
        }
    }

    private fun onDockVpnTurboClicked() {
        cancelAutoOpenTvCountdown(markCancelledByUser = true)
        if (currentCommercialV3.launcherLock.locked) return
        val snap = currentSnapshot ?: runtime.engine.snapshotFlow.value
        if (snap.vpnActive) {
            runtime.disableTvVpn(VpnEndReason.MANUAL_STOP) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        updateDockVpnTurboUi(runtime.engine.snapshotFlow.value)
                        Toast.makeText(
                            this,
                            "Modo Turbo desligado — internet normal ativa.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
            return
        }

        val tvPkg = resolvePrimaryTvPackageForVpn()
        if (tvPkg.isBlank()) {
            Toast.makeText(
                this,
                "Aplicativo de TV ainda não configurado neste aparelho.",
                Toast.LENGTH_LONG
            ).show()
            return
        }

        requestManualOrRemoteVpnConsent(tvPkg, autoOpenTv = true)
    }

    private fun triggerManualVpnActivation(tvPkg: String, autoOpenTvOnSuccess: Boolean) {
        binding.tvDockVpnLabel.text = getString(R.string.dock_vpn_connecting)
        binding.tvDockVpnLabel.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
        binding.ivDockVpnIcon.setColorFilter(ContextCompat.getColor(this, R.color.amber_bright))
        runtime.activateManualTvVpn(
            packageName = tvPkg,
            triggerHint = "MANUAL_USER_BOOST"
        ) { state, friendlyMessage ->
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                updateDockVpnTurboUi(runtime.engine.snapshotFlow.value)
                when (state) {
                    SmartConnectionState.VPN_ACTIVE -> {
                        if (autoOpenTvOnSuccess && !currentCommercialV3.launcherLock.locked) {
                            val opened = launchTvApp(
                                packageName = tvPkg,
                                isPrimaryHeroClick = true,
                                fromManualVpnBoost = true
                            )
                            if (opened) {
                                Toast.makeText(
                                    this,
                                    "Modo Turbo ativado só para sua TV! Abrindo canais...",
                                    Toast.LENGTH_LONG
                                ).show()
                            } else {
                                // [P2-3] Proteção ao falhar launchPackage(tvPkg): desliga a VPN automaticamente!
                                runtime.disableTvVpn(VpnEndReason.TV_APP_CLOSED)
                                Toast.makeText(
                                    this,
                                    "Não foi possível abrir o aplicativo de TV — Modo Turbo desligado automaticamente.",
                                    Toast.LENGTH_LONG
                                ).show()
                            }
                        } else {
                            Toast.makeText(this, friendlyMessage, Toast.LENGTH_LONG).show()
                        }
                    }
                    SmartConnectionState.VPN_PERMISSION_REQUIRED -> {
                        // O consentimento oficial do Android já foi acionado via onVpnConsentRequiredForBoost.
                    }
                    else -> {
                        Toast.makeText(this, friendlyMessage, Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }

    private fun updateDockVpnTurboUi(snapshot: SmartConnectionSnapshot) {
        if (!::binding.isInitialized) return
        when {
            snapshot.vpnActive || snapshot.state == SmartConnectionState.VPN_ACTIVE -> {
                binding.tvDockVpnLabel.text = getString(R.string.dock_vpn_active)
                binding.tvDockVpnLabel.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
                binding.ivDockVpnIcon.setColorFilter(ContextCompat.getColor(this, R.color.emerald_bright))
            }
            snapshot.state == SmartConnectionState.VPN_CONNECTING ||
                snapshot.state == SmartConnectionState.VPN_VALIDATING -> {
                binding.tvDockVpnLabel.text = getString(R.string.dock_vpn_connecting)
                binding.tvDockVpnLabel.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
                binding.ivDockVpnIcon.setColorFilter(ContextCompat.getColor(this, R.color.amber_bright))
            }
            else -> {
                binding.tvDockVpnLabel.text = getString(R.string.dock_vpn_turbo)
                binding.tvDockVpnLabel.setTextColor(ContextCompat.getColor(this, R.color.text_primary))
                binding.ivDockVpnIcon.clearColorFilter()
            }
        }
    }

    private fun openManagedDownloadDialog(
        update: AvailableUpdate,
        isFirstInstall: Boolean,
        appDisplayName: String,
        autoStartDownload: Boolean
    ) {
        val targetPkg = update.packageName.trim()
        val isSelf = targetPkg.equals(packageName, ignoreCase = true)
        val installedVer = if (isSelf) {
            BuildConfig.VERSION_CODE
        } else if (targetPkg.isNotBlank()) {
            runtime.appsRepo.getPackageVersionCode(targetPkg)
        } else {
            0
        }
        if (!isSelf && targetPkg.isNotBlank()) {
            pendingAutoLaunchAfterInstallPackage = targetPkg
        }
        showDialog(
            UpdateAvailableDialog(
                context = this,
                update = update,
                downloader = runtime.apkDownloader,
                isFirstInstall = isFirstInstall,
                appDisplayName = appDisplayName,
                packageController = runtime.packageController,
                autoStartDownload = autoStartDownload,
                installedVersionCode = installedVer,
                onNeedsUninstallBeforeInstall = { pkgToReplace, apkFile ->
                    pendingInstallAfterUninstallPackage = pkgToReplace
                    pendingInstallAfterUninstallApkPath = apkFile.absolutePath
                    runtime.telemetryExecutor.execute {
                        runtime.packageController.uninstallSingleUserApp(pkgToReplace)
                    }
                },
                onInstallerLaunched = {
                    reloadAppsAndFrontRow()
                },
                onCancelled = {
                    if (pendingAutoLaunchAfterInstallPackage == targetPkg) {
                        pendingAutoLaunchAfterInstallPackage = null
                    }
                }
            )
        )
    }

    /**
     * Fluxo Expresso pós-ativação (6 números) ou pós-Limpar TV:
     * busca imediatamente qualquer atualização disponível ou versão nova/ausente do App de TV
     * e já inicia o download automático sem exigir cliques extras.
     */
    private fun triggerExpressSyncAndUpdateFlow(fromCleaner: Boolean, removedTvApp: Boolean = false): Boolean {
        if (isFinishing || isDestroyed || currentCommercialV3.launcherLock.locked) return false

        // 1. Prioridade: App de TV configurado no painel ausente ou em versão diferente (ou acabado de remover na limpeza)
        val primaryDownload = runtime.commercialV3Flow.value.primaryTvAppDownload
        if (primaryDownload != null && primaryDownload.isReadyForDownload()) {
            val installedVer = runtime.appsRepo.getPackageVersionCode(primaryDownload.packageName)
            val needsInstallOrChange = removedTvApp ||
                installedVer <= 0 ||
                (primaryDownload.versionCode > 0 && primaryDownload.versionCode > installedVer)
            if (needsInstallOrChange) {
                openManagedDownloadDialog(
                    update = primaryDownload.toAvailableUpdate(),
                    isFirstInstall = installedVer <= 0,
                    appDisplayName = primaryDownload.displayName(),
                    autoStartDownload = true
                )
                return true
            }
        }

        // 2. Atualização disponível (Launcher ou App comercial com update job pendente)
        val availableUpd = runtime.availableUpdateFlow.value ?: currentUpdate
        if (availableUpd != null) {
            openManagedDownloadDialog(
                update = availableUpd,
                isFirstInstall = false,
                appDisplayName = resolveFriendlyAppDisplayName(availableUpd.packageName),
                autoStartDownload = true
            )
            return true
        }

        if (fromCleaner) {
            Toast.makeText(
                this,
                "TV limpa e tudo já está na versão mais recente!",
                Toast.LENGTH_SHORT
            ).show()
        }
        return false
    }

    private fun resolveFriendlyAppDisplayName(packageName: String): String {
        val pkg = packageName.trim()
        if (pkg.equals(this.packageName, ignoreCase = true)) {
            return currentProfile.displayBrand.ifBlank { getString(R.string.app_name) }
        }
        installedApps.firstOrNull { it.packageName.equals(pkg, ignoreCase = true) }?.label
            ?.takeIf { it.isNotBlank() }?.let { return it }
        currentCommercialV3.primaryTvAppDownload
            ?.takeIf { it.packageName.equals(pkg, ignoreCase = true) }
            ?.displayName()
            ?.takeIf { it.isNotBlank() }?.let { return it }
        return "Aplicativo de TV"
    }

    private fun showUpdateDialog() {
        val upd = currentUpdate ?: return
        openManagedDownloadDialog(
            update = upd,
            isFirstInstall = false,
            appDisplayName = resolveFriendlyAppDisplayName(upd.packageName),
            autoStartDownload = false
        )
    }

    private fun showSupportDialog() {
        val snap = currentSnapshot ?: runtime.engine.snapshotFlow.value
        val savedCredentials = runtime.store.getDeliveredAppCredentials()
        showDialog(
            SupportDialog(
                context = this,
                profile = currentProfile,
                snapshot = snap,
                customSupportMessage = runtime.store.getCustomSupportBanner(),
                hasSavedCredentials = savedCredentials != null,
                onOpenSavedCredentials = {
                    runtime.store.getDeliveredAppCredentials()?.let { showAppCredentialsDialog(it) }
                },
                onOpenTechDiagnostics = { showTechDiagnosticsDialog() }
            )
        )
    }

    private fun showAppCredentialsDialog(credentials: DeliveredAppCredentials) {
        if (isFinishing || isDestroyed) return
        showDialog(
            AppCredentialsDialog(
                context = this,
                credentials = credentials,
                fallbackTvPackage = currentProfile.tvAppPackage,
                onOpenTvApp = { targetPkg ->
                    if (!currentCommercialV3.launcherLock.locked) {
                        launchTvApp(
                            packageName = targetPkg.ifBlank { currentProfile.tvAppPackage },
                            isPrimaryHeroClick = true
                        )
                    }
                }
            )
        )
    }

    private fun showTechDiagnosticsDialog() {
        showDialog(
            TechDiagnosticsDialog(
                context = this,
                runtime = runtime,
                onOpenActivateDevice = { showActivateDeviceDialog(allowRebind = true) }
            )
        )
    }

    private fun showActivateDeviceDialog(allowRebind: Boolean) {
        showDialog(
            ActivateDeviceDialog(
                context = this,
                runtime = runtime,
                allowRebind = allowRebind,
                onActivated = {
                    binding.btnDockActivate.visibility = View.GONE
                    updateSetDefaultHomeButtonVisibility()
                    wireDockFocusLinks()
                    reloadAppsAndFrontRow()
                    // Ativação Expressa: já baixa e instala o App de TV automaticamente assim que ativa!
                    mainHandler.postDelayed({
                        val openedDownload = triggerExpressSyncAndUpdateFlow(fromCleaner = false, removedTvApp = false)
                        if (!openedDownload && maybeShowWelcomeWizardIfEligible(hasPendingDownloadFlow = false)) {
                            return@postDelayed
                        }
                        if (!openedDownload && !runtime.appsRepo.isDefaultHomeLauncher()) {
                            maybePromptSetDefaultHomeOnce(250L)
                        } else if (!openedDownload) {
                            maybeStartAutoOpenTvCountdown()
                        }
                    }, 350L)
                }
            )
        )
    }

    private fun showRealtimeThreatAlertDialog(threat: DetectedThreat) {
        if (isFinishing || isDestroyed) return
        if (!runtime.appsRepo.isPackageInstalled(threat.packageName)) {
            runtime.clearPendingRealtimeThreat(threat.packageName)
            return
        }
        lastPromptedRealtimeThreatPackage = threat.packageName
        val dialog = AlertDialog.Builder(this)
            .setTitle("Alerta de Segurança — App Suspeito")
            .setMessage(
                "A proteção da TV detectou um novo aplicativo suspeito instalado neste aparelho:\n\n" +
                    "${threat.label}\n" +
                    "Motivo: ${threat.reason}\n\n" +
                    "Ele já foi interrompido para proteger sua TV Box. Aperte OK em \"Remover agora\" para apagar este app com segurança."
            )
            .setPositiveButton("Remover agora") { _, _ ->
                pendingRealtimeUninstallPackage = threat.packageName
                try {
                    val uninstallIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:${threat.packageName}"))
                    @Suppress("DEPRECATION")
                    startActivityForResult(uninstallIntent, REQ_REALTIME_UNINSTALL)
                } catch (_: Exception) {
                    pendingRealtimeUninstallPackage = null
                    Toast.makeText(this, "Não foi possível abrir o desinstalador do sistema.", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("Depois") { _, _ ->
                runtime.clearPendingRealtimeThreat(threat.packageName)
            }
            .create()
        showDialog(dialog)
    }

    private fun showDeviceCleanerDialog() {
        showDialog(
            DeviceCleanerDialog(
                context = this,
                runtime = runtime,
                onLaunchGuidedUninstall = { pkg ->
                    try {
                        if (NewLauncherAccessibilityService.isAccessibilityServiceEnabled(this)) {
                            runtime.accessibilityController.enqueueTask(
                                type = AutomationTaskType.UNINSTALL_PACKAGE,
                                targetPackage = pkg,
                                timeoutMs = 30_000L
                            )
                        }
                        val uninstallIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg"))
                        @Suppress("DEPRECATION")
                        startActivityForResult(uninstallIntent, REQ_GUIDED_UNINSTALL)
                    } catch (_: Exception) {
                        Toast.makeText(this, "Não foi possível abrir o desinstalador do sistema.", Toast.LENGTH_SHORT).show()
                        (activeDialog as? DeviceCleanerDialog)?.onGuidedUninstallStepFinished()
                    }
                },
                onLaunchGuidedDisableSystemApp = { pkg ->
                    try {
                        if (NewLauncherAccessibilityService.isAccessibilityServiceEnabled(this)) {
                            runtime.accessibilityController.enqueueTask(
                                type = AutomationTaskType.DISABLE_OR_FORCE_STOP_SYSTEM_APP,
                                targetPackage = pkg,
                                timeoutMs = 30_000L
                            )
                        }
                        val detailsIntent = Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:$pkg")
                        )
                        @Suppress("DEPRECATION")
                        startActivityForResult(detailsIntent, REQ_GUIDED_DISABLE_DROPPER)
                    } catch (_: Exception) {
                        Toast.makeText(this, "Não foi possível abrir os detalhes do aplicativo de fábrica.", Toast.LENGTH_SHORT).show()
                        (activeDialog as? DeviceCleanerDialog)?.onGuidedDisableStepFinished()
                    }
                },
                onCleanStateUpdated = {
                    currentCleanSummary = runtime.cleanSummaryFlow.value
                    applyCleanerBadgeText(activeCleanerSubtitleView, currentCleanSummary)
                    reloadAppsAndFrontRow()
                },
                onPostCleanSyncAndUpdate = { removedTvApp ->
                    reloadAppsAndFrontRow()
                    triggerExpressSyncAndUpdateFlow(fromCleaner = true, removedTvApp = removedTvApp)
                }
            )
        )
    }

    private fun showMoreAppsDialog() {
        installedApps = runtime.appsRepo.queryLaunchableApps()
        showDialog(
            MoreAppsDialog(
                context = this,
                apps = installedApps,
                iconCache = iconCache,
                onUninstallApp = { app -> confirmAndUninstallUserApp(app.packageName, app.label) },
                onLaunchApp = { app ->
                    runtime.engine.onNonAuthorizedAppOpened(app.packageName)
                    if (!runtime.appsRepo.launchPackage(app.packageName)) {
                        Toast.makeText(this, "Não foi possível abrir ${app.label}.", Toast.LENGTH_SHORT).show()
                    }
                }
            )
        )
    }

    private fun showTvAppRecoveryOptionsDialog() {
        val tvPkg = currentProfile.tvAppPackage.trim().ifBlank {
            currentCommercialV3.primaryTvAppDownload?.packageName.orEmpty()
        }
        if (tvPkg.isBlank()) return
        val tvLabel = installedApps.firstOrNull { it.packageName == tvPkg }?.label
            ?: currentCommercialV3.primaryTvAppDownload?.displayName()
            ?: "App de TV"
        val vpnCurrentlyActive = (currentSnapshot ?: runtime.engine.snapshotFlow.value).vpnActive
        val vpnOptionLabel = if (vpnCurrentlyActive) {
            "Desligar Modo Turbo (VPN)"
        } else {
            "Ativar Modo Turbo (VPN)"
        }
        val options = arrayOf(
            "Destravar e Abrir $tvLabel",
            vpnOptionLabel,
            "Desinstalar $tvLabel"
        )

        val dialog = AlertDialog.Builder(this)
            .setTitle("Opções rápidas — $tvLabel")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> {
                        runCatching {
                            val am = getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
                            am?.killBackgroundProcesses(tvPkg)
                        }
                        launchTvApp(tvPkg, isPrimaryHeroClick = true)
                    }
                    1 -> onDockVpnTurboClicked()
                    2 -> confirmAndUninstallUserApp(tvPkg, tvLabel)
                }
            }
            .setNegativeButton("Cancelar", null)
            .create()
        showDialog(dialog)
    }

    private fun confirmAndUninstallUserApp(packageName: String, displayName: String) {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return
        val confirm = AlertDialog.Builder(this)
            .setTitle("Desinstalar $displayName?")
            .setMessage("Deseja remover $displayName desta TV Box com segurança?")
            .setPositiveButton("Desinstalar agora") { _, _ ->
                runtime.telemetryExecutor.execute {
                    val (ok, _) = runtime.packageController.uninstallSingleUserApp(pkg)
                    runOnUiThread {
                        val feedback = if (ok) {
                            "$displayName pronto para remoção."
                        } else {
                            "Não foi possível desinstalar $displayName."
                        }
                        Toast.makeText(this, feedback, Toast.LENGTH_LONG).show()
                        if (ok) reloadAppsAndFrontRow()
                    }
                }
            }
            .setNegativeButton("Cancelar", null)
            .create()
        showDialog(confirm)
    }

    private fun showAccessibilityOnboardingDialog(highlightFeatures: List<String>) {
        if (isFinishing || isDestroyed) return
        showDialog(
            AccessibilityOnboardingDialog(
                context = this,
                highlightFeatures = highlightFeatures,
                voiceGuide = voiceGuide
            )
        )
    }

    private fun maybeShowWelcomeWizardIfEligible(hasPendingDownloadFlow: Boolean = false): Boolean {
        if (isFinishing || isDestroyed) return false
        val shouldShow = WelcomeWizardPolicy.shouldShowOnFirstActivation(
            isEnrolled = runtime.store.isEnrolled(),
            isLauncherLocked = currentCommercialV3.launcherLock.locked,
            isWelcomeWizardCompleted = runtime.store.isWelcomeWizardCompleted(),
            isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(this),
            isAccessibilityEnabled = runtime.refreshAccessibilityState(),
            hasActiveDialog = activeDialog?.isShowing == true,
            hasPendingDownloadFlow = hasPendingDownloadFlow
        )
        if (!shouldShow) return false
        showWelcomeWizardDialog()
        return true
    }

    private fun showWelcomeWizardDialog() {
        if (isFinishing || isDestroyed || currentCommercialV3.launcherLock.locked) return
        cancelAutoOpenTvCountdown()
        showDialog(
            WelcomeWizardDialog(
                context = this,
                runtime = runtime,
                voiceGuide = voiceGuide,
                onOpenTvNow = {
                    if (!isFinishing && !isDestroyed) {
                        onPrimaryTvClicked()
                    }
                },
                onFinishedOrSkipped = {
                    if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                        if (!runtime.appsRepo.isDefaultHomeLauncher()) {
                            maybePromptSetDefaultHomeOnce(250L)
                        } else {
                            binding.cardHeroTv.post { binding.cardHeroTv.requestFocus() }
                        }
                    }
                }
            )
        )
    }

    private fun showHelpSosDialog() {
        if (isFinishing || isDestroyed || currentCommercialV3.launcherLock.locked) return
        cancelAutoOpenTvCountdown(markCancelledByUser = true)
        showDialog(
            HelpSosDialog(
                context = this,
                runtime = runtime,
                voiceGuide = voiceGuide,
                onOpenTvNow = {
                    if (!isFinishing && !isDestroyed) {
                        onPrimaryTvClicked()
                    }
                },
                onRequestEnableVpnTurbo = { tvPkg ->
                    if (!isFinishing && !isDestroyed && !currentCommercialV3.launcherLock.locked) {
                        requestManualOrRemoteVpnConsent(tvPkg, autoOpenTv = true)
                    }
                }
            )
        )
    }

    private fun showPendingAssistedCleanDialog(packages: List<String>) {
        val installedTargets = packages.filter { runtime.appsRepo.isPackageInstalled(it) }.distinct()
        if (installedTargets.isEmpty()) {
            runtime.store.clearPendingAssistedCleanPackages()
            return
        }
        val dialog = Dialog(this, R.style.Theme_NewLauncherDialog)
        val dialogBinding = DialogRemoteAssistedCleanBinding.inflate(LayoutInflater.from(this))
        dialog.setContentView(dialogBinding.root)
        dialog.setCancelable(true)
        dialog.setCanceledOnTouchOutside(true)

        dialogBinding.tvAssistedCleanList.text = installedTargets.take(6).joinToString("\n") { "• $it" } +
            if (installedTargets.size > 6) "\n• e mais ${installedTargets.size - 6} app(s)" else ""

        FocusHelper.attachFocusScale(dialogBinding.btnAssistedCleanNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(dialogBinding.btnAssistedCleanLater, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(dialogBinding.btnAssistedCleanNow)
        FocusHelper.attachPressFeedback(dialogBinding.btnAssistedCleanLater)

        dialogBinding.btnAssistedCleanNow.setOnClickListener {
            dialog.dismiss()
            assistedCleanQueue.clear()
            assistedCleanInitialPackages = installedTargets
            installedTargets.forEach { assistedCleanQueue.addLast(it) }
            launchNextAssistedCleanStep()
        }
        dialogBinding.btnAssistedCleanLater.setOnClickListener {
            dialog.dismiss()
        }
        dialogBinding.root.post {
            FocusHelper.animateDialogEnter(dialogBinding.root)
            dialogBinding.btnAssistedCleanNow.requestFocus()
        }
        showDialog(dialog)
    }

    private fun launchNextAssistedCleanStep() {
        while (assistedCleanQueue.isNotEmpty()) {
            val nextPkg = assistedCleanQueue.removeFirst()
            if (!runtime.appsRepo.isPackageInstalled(nextPkg)) continue
            val opened = runCatching {
                val uninstallIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$nextPkg"))
                @Suppress("DEPRECATION")
                startActivityForResult(uninstallIntent, REQ_ASSISTED_CLEAN_UNINSTALL)
                true
            }.getOrDefault(false)
            if (opened) return
        }
        val initial = assistedCleanInitialPackages
        assistedCleanInitialPackages = emptyList()
        runtime.store.clearPendingAssistedCleanPackages()
        if (initial.isNotEmpty()) {
            runtime.telemetryExecutor.execute {
                runtime.cleanerEngine.finalizeAfterGuidedUninstall(
                    initialRemovedCandidatePackages = initial,
                    triggeredBy = "REMOTE_COMMAND"
                )
            }
            Toast.makeText(this, "Limpeza assistida concluída!", Toast.LENGTH_LONG).show()
        }
    }

    private fun showManualClearTvCacheDialog(packageName: String) {
        if (isFinishing || isDestroyed) return
        val label = resolveFriendlyAppDisplayName(packageName)
        val dialog = AlertDialog.Builder(this)
            .setTitle("Limpar Cache — $label")
            .setMessage(
                "Para destravar o $label sem apagar seu login, aperte OK abaixo e selecione apenas \"Limpar cache\" (não toque em Limpar dados)."
            )
            .setPositiveButton("Limpar Cache da TV") { _, _ ->
                Toast.makeText(
                    this,
                    "Selecione apenas \"Limpar cache\" (não apague dados/login).",
                    Toast.LENGTH_LONG
                ).show()
                NewLauncherAccessibilityService.openAppDetailsSettings(this, packageName)
            }
            .setNegativeButton("Agora não", null)
            .create()
        showDialog(dialog)
    }

    private fun showDialog(dialog: Dialog) {
        cancelAutoOpenTvCountdown()
        dismissActiveDialog()
        activeDialog = dialog
        dialog.show()
    }

    private fun dismissActiveDialog(suppressDirectMessageAck: Boolean = false) {
        val prevSuppress = suppressDirectMessageAckOnDismiss
        if (suppressDirectMessageAck) {
            suppressDirectMessageAckOnDismiss = true
        }
        try {
            activeDialog?.takeIf { it.isShowing }?.dismiss()
        } catch (_: Exception) {
        } finally {
            suppressDirectMessageAckOnDismiss = prevSuppress
            activeDialog = null
            currentlyDisplayedDirectMessageId = null
        }
    }

    private fun registerDynamicReceivers() {
        if (receiversRegistered) return
        receiversRegistered = true
        try {
            val pkgFilter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addAction(Intent.ACTION_PACKAGE_FULLY_REMOVED)
                addAction(Intent.ACTION_PACKAGE_REPLACED)
                addDataScheme("package")
            }
            ContextCompat.registerReceiver(this, packageReceiver, pkgFilter, ContextCompat.RECEIVER_EXPORTED)

            val timeFilter = IntentFilter().apply {
                addAction(Intent.ACTION_DATE_CHANGED)
                addAction(Intent.ACTION_TIME_CHANGED)
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    addAction(Intent.ACTION_USER_UNLOCKED)
                }
            }
            ContextCompat.registerReceiver(this, timeAndUnlockReceiver, timeFilter, ContextCompat.RECEIVER_EXPORTED)
        } catch (_: Exception) {
        }
    }

    private fun unregisterDynamicReceivers() {
        if (!receiversRegistered) return
        receiversRegistered = false
        try { unregisterReceiver(packageReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(timeAndUnlockReceiver) } catch (_: Exception) {}
    }

    companion object {
        private const val REQ_VPN_CONSENT = 9041
        private const val REQ_GUIDED_UNINSTALL = 9042
        private const val REQ_REALTIME_UNINSTALL = 9043
        private const val REQ_HOME_ROLE = 9044
        private const val REQ_GUIDED_DISABLE_DROPPER = 9045
        private const val REQ_ASSISTED_CLEAN_UNINSTALL = 9046
        private const val FIRST_HEARTBEAT_DELAY_MS = 1_500L
        private const val HEARTBEAT_INTERVAL_MS = 60_000L
        private const val AUTO_PROMPT_ACTIVATION_DELAY_MS = 450L
        private const val AUTO_PROMPT_DEFAULT_HOME_DELAY_MS = 550L
        private const val AUTO_OPEN_EVAL_DELAY_MS = 400L

        @Volatile
        var isCurrentlyVisible: Boolean = false

        @Volatile
        private var hasAutoPromptedActivationInSession: Boolean = false
    }
}
