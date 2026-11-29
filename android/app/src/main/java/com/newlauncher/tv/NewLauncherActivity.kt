package com.newlauncher.tv

import android.animation.ObjectAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.NewLauncherVpnService
import com.newlauncher.tv.cleaner.CleanSummaryCache
import com.newlauncher.tv.cleaner.CleanerHealthStatus
import com.newlauncher.tv.cleaner.DetectedThreat
import com.newlauncher.tv.cleaner.DeviceCleanerDialog
import com.newlauncher.tv.core.AvailableUpdate
import com.newlauncher.tv.core.BackAction
import com.newlauncher.tv.core.BackKeyPolicy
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
import com.newlauncher.tv.core.LauncherLockState
import com.newlauncher.tv.core.PhoneAndQrHelper
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import com.newlauncher.tv.databinding.ActivityNewLauncherBinding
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
import com.newlauncher.tv.ui.MoreAppsDialog
import com.newlauncher.tv.ui.SupportDialog
import com.newlauncher.tv.ui.TechDiagnosticsDialog
import com.newlauncher.tv.ui.UpdateAvailableDialog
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
    private var activeCleanerSubtitleView: TextView? = null
    private var pendingRealtimeUninstallPackage: String? = null
    private var lastPromptedRealtimeThreatPackage: String? = null
    private var pendingAutoLaunchAfterInstallPackage: String? = null
    private var lastQrPayload: String? = null
    private var receiversRegistered = false
    private var networkCallbackRegistered = false
    private var currentPrimaryArgb: Int = CinemaFocusColors.DEFAULT_PRIMARY_ARGB
    private var currentFocusAccentArgb: Int = CinemaFocusColors.DEFAULT_ACCENT_ARGB
    private var statusDotPulseAnimator: ObjectAnimator? = null

    private val carouselEaseOut = DecelerateInterpolator()

    private val carouselTicker = object : Runnable {
        override fun run() {
            if (!isCurrentlyVisible || currentCommercialV3.launcherLock.locked) return
            if (effectiveCarouselSlides.size >= 2) {
                advanceCarouselSlide(animate = true)
            }
        }
    }

    private val heartbeatTicker = object : Runnable {
        override fun run() {
            runtime.sendHeartbeatAndProcessCommandsAsync()
            runtime.ioExecutor.execute {
                runtime.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = isCurrentlyVisible)
                runtime.engine.checkInactivityTimeout()
            }
            mainHandler.postDelayed(this, HEARTBEAT_INTERVAL_MS)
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

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runtime.ioExecutor.execute { runtime.engine.onNetworkRestored() }
            mainHandler.post { updateHeaderDateAndNetworkIcon() }
        }

        override fun onLost(network: Network) {
            val net = runtime.directHttp.inspectPhysicalNetwork()
            if (!net.hasInternet) {
                runtime.ioExecutor.execute { runtime.engine.onNetworkLost() }
            }
            mainHandler.post { updateHeaderDateAndNetworkIcon() }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityNewLauncherBinding.inflate(layoutInflater)
        setContentView(binding.root)

        runtime = NewLauncherAppRuntime.getInstance(this)
        iconCache = AppIconCache(this)
        imageLoader = DirectImageLoader(this, runtime.directHttp)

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
        if (EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = runtime.store.isEnrolled(),
                isLauncherLocked = currentCommercialV3.launcherLock.locked,
                alreadyPromptedThisSession = hasAutoPromptedActivationInSession,
                hasAutoEnrollIntent = hasAutoEnrollIntent
            )
        ) {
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
        }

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
        registerNetworkObserver()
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
        }
        updateHeaderDateAndNetworkIcon()
        reloadAppsAndFrontRow()
        currentSnapshot?.let { applyConnectionStatusToUi(it) }
        scheduleNextCarouselTick()
        mainHandler.removeCallbacks(heartbeatTicker)
        mainHandler.postDelayed(heartbeatTicker, 10_000L)
    }

    override fun onResume() {
        super.onResume()
        // Ao voltar para o Launcher, sinaliza ponto seguro para encerrar eventual VPN seletiva ociosa
        runtime.ioExecutor.execute {
            runtime.engine.onSafeTransitionPointReached()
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
        }
        val pendingThreat = runtime.pendingRealtimeThreatFlow.value
        if (pendingThreat != null &&
            !currentCommercialV3.launcherLock.locked &&
            pendingThreat.packageName != lastPromptedRealtimeThreatPackage
        ) {
            if (runtime.appsRepo.isPackageInstalled(pendingThreat.packageName)) {
                showRealtimeThreatAlertDialog(pendingThreat)
            } else {
                runtime.clearPendingRealtimeThreat(pendingThreat.packageName)
            }
        }
    }

    override fun onStop() {
        super.onStop()
        isCurrentlyVisible = false
        stopStatusDotPulse()
        mainHandler.removeCallbacks(heartbeatTicker)
        mainHandler.removeCallbacks(carouselTicker)
        unregisterDynamicReceivers()
        unregisterNetworkObserver()
        iconCache.trimMemory()
        imageLoader.trimMemory()
    }

    override fun onDestroy() {
        stopStatusDotPulse()
        dismissActiveDialog()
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
        dismissActiveDialog()
        handleIncomingIntent(intent)
        // Ao pressionar HOME vindo do app de TV, encerra sessão TV ativa se necessário
        runtime.ioExecutor.execute {
            runtime.engine.onTvAppClosed(null)
        }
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
            if (resultCode == Activity.RESULT_OK) {
                Toast.makeText(this, "Permissão de conexão confirmada.", Toast.LENGTH_SHORT).show()
            } else {
                runtime.engine.onVpnPermissionRevoked()
            }
        } else if (requestCode == REQ_GUIDED_UNINSTALL) {
            (activeDialog as? DeviceCleanerDialog)?.onGuidedUninstallStepFinished()
            reloadAppsAndFrontRow()
        } else if (requestCode == REQ_REALTIME_UNINSTALL) {
            val targetPkg = pendingRealtimeUninstallPackage
            pendingRealtimeUninstallPackage = null
            if (!targetPkg.isNullOrBlank()) {
                runtime.clearPendingRealtimeThreat(targetPkg)
                runtime.ioExecutor.execute {
                    runtime.cleanerEngine.finalizeAfterGuidedUninstall(
                        initialRemovedCandidatePackages = listOf(targetPkg),
                        triggeredBy = "USER_CLICK"
                    )
                }
            }
            reloadAppsAndFrontRow()
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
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
        FocusHelper.attachFocusScale(binding.btnDockSupport, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockWifi, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnDockSettings, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachPressFeedback(binding.btnDockUpdate)
        FocusHelper.attachPressFeedback(binding.btnDockActivate)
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
            if (!currentCommercialV3.launcherLock.locked) {
                launchTvApp(currentProfile.tvAppPackage, isPrimaryHeroClick = true)
            }
        }
        binding.cardHeroTv.setOnLongClickListener {
            if (!currentCommercialV3.launcherLock.locked) {
                showTvAppRecoveryOptionsDialog()
                true
            } else {
                false
            }
        }
        binding.cardSideBanner.setOnClickListener {
            if (!currentCommercialV3.launcherLock.locked) handleSideCarouselClick()
        }
        binding.btnDockUpdate.setOnClickListener { showUpdateDialog() }
        binding.btnDockActivate.setOnClickListener { showActivateDeviceDialog(allowRebind = false) }
        binding.btnDockSupport.setOnClickListener { showSupportDialog() }
        binding.btnDockWifi.setOnClickListener { SystemSettingsNavigator.openWifiSettings(this) }
        binding.btnDockSettings.setOnClickListener { SystemSettingsNavigator.openSystemSettings(this) }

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
                wireDockFocusLinks()
            }
        }
        uiScope.launch {
            runtime.cleanSummaryFlow.collectLatest { summary ->
                currentCleanSummary = summary
                applyCleanerBadgeText(activeCleanerSubtitleView, summary)
            }
        }
    }

    private fun applyProfileToUi(profile: WhiteLabelProfile) {
        binding.tvBrandName.text = profile.displayBrand
        binding.tvLockBrandName.text = profile.displayBrand
        binding.tvHeroTitle.text = profile.bannerTitle
        binding.tvPrimaryTvButtonLabel.text = profile.primaryButtonLabel

        // Aplica tema dinâmico Cinema 4K & anel luminoso na cor do revendedor (primaryColor/accentColor)
        applyDynamicFocusTheme(profile)

        // Imagens White Label sempre carregadas via conexão DIRETA (fora da VPN!)
        if (profile.logoUrl.isNotBlank()) {
            imageLoader.load(profile.logoUrl, maxW = 144, maxH = 144) { bmp ->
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

        if (profile.bannerImageUrl.isNotBlank()) {
            imageLoader.load(profile.bannerImageUrl, maxW = 960, maxH = 540) { bmp ->
                if (bmp != null) {
                    binding.ivHeroBannerImage.setImageBitmap(bmp)
                    binding.ivHeroBannerImage.visibility = View.VISIBLE
                    binding.ivHeroDefaultArt.visibility = View.GONE
                } else {
                    binding.ivHeroBannerImage.visibility = View.GONE
                    binding.ivHeroDefaultArt.visibility = View.VISIBLE
                }
            }
        } else {
            binding.ivHeroBannerImage.visibility = View.GONE
            binding.ivHeroDefaultArt.visibility = View.VISIBLE
        }

        if (profile.backgroundUrl.isNotBlank()) {
            imageLoader.load(profile.backgroundUrl, maxW = 1280, maxH = 720) { bmp ->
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
        listOf(binding.btnDockSupport, binding.btnDockWifi, binding.btnDockSettings).forEach { dockBtn ->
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
    }

    private fun applyCommercialV3ToUi(v3: CommercialV3Bundle) {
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
            binding.tvSideTag.text = slide.badge
            if (slide.type == CarouselSlideType.PIX) {
                binding.tvSideTag.setBackgroundResource(R.drawable.bg_pix_tag_pill)
                binding.tvSideTag.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
            } else {
                binding.tvSideTag.setBackgroundResource(R.drawable.bg_ad_tag_pill)
                binding.tvSideTag.setTextColor(ContextCompat.getColor(this, R.color.gold_tag_text))
            }

            binding.tvSideTitle.text = slide.title
            binding.tvSideSubtitle.text = slide.subtitle

            val footerText = when (slide.type) {
                CarouselSlideType.PIX -> {
                    val amount = CommercialV3Parser.formatCurrencyBrl(currentCommercialV3.pixPayment.amountBrl)
                    when {
                        amount.isNotBlank() && currentCommercialV3.pixPayment.pixKey.isNotBlank() ->
                            "$amount · PIX ${currentCommercialV3.pixPayment.pixKey}"
                        currentCommercialV3.pixPayment.pixKey.isNotBlank() ->
                            "PIX: ${currentCommercialV3.pixPayment.pixKey}"
                        amount.isNotBlank() -> "Valor: $amount"
                        else -> "Clique OK para ampliar"
                    }
                }
                CarouselSlideType.WHATSAPP -> {
                    val phoneFormatted = PhoneAndQrHelper.formatBrazilianPhone(currentProfile.supportContact)
                    phoneFormatted.ifBlank { "Suporte autorizado" }
                }
                CarouselSlideType.BANNER -> {
                    if (effectiveCarouselSlides.size >= 2) "OK para próximo aviso" else ""
                }
            }
            binding.tvSidePhone.text = footerText
            binding.tvSidePhone.visibility = if (footerText.isBlank()) View.GONE else View.VISIBLE

            // QR Code real (PIX EMV ou WhatsApp wa.me) em alta nitidez dentro de moldura branca pura (>= 12dp)
            val qrPayload = slide.qrContent.trim()
            if (qrPayload.isNotBlank()) {
                binding.boxSideQr.visibility = View.VISIBLE
                if (qrPayload != lastQrPayload) {
                    lastQrPayload = qrPayload
                    binding.ivSideQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 320))
                }
            } else {
                binding.boxSideQr.visibility = View.GONE
            }

            // Imagem de fundo do slide (baixada sempre via conexão direta fora da VPN)
            val bgUrl = slide.imageUrl.ifBlank { currentProfile.promoBannerImageUrl }
            if (bgUrl.isNotBlank()) {
                imageLoader.load(bgUrl, maxW = 768, maxH = 512) { bmp ->
                    if (bmp != null) {
                        binding.ivSideBannerImage.setImageBitmap(bmp)
                        binding.ivSideBannerImage.visibility = View.VISIBLE
                        binding.ivSideDefaultArt.visibility = View.GONE
                    } else {
                        binding.ivSideBannerImage.visibility = View.GONE
                        binding.ivSideDefaultArt.visibility = View.VISIBLE
                    }
                }
            } else {
                binding.ivSideBannerImage.visibility = View.GONE
                binding.ivSideDefaultArt.visibility = View.VISIBLE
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

    private fun maybeShowPendingDirectMessage(msg: DirectSupportMessage?) {
        if (msg == null || currentCommercialV3.launcherLock.locked) return
        if (!CommercialV3Parser.shouldShowDirectMessage(msg, runtime.store.getLastSeenDirectMessageId())) return
        // Marca como exibida assim que abrir/confirmar para não reabrir repetidamente
        showDialog(
            DirectMessageDialog.fromDirectMessage(
                context = this,
                msg = msg,
                profile = currentProfile,
                pix = currentCommercialV3.pixPayment,
                onAcknowledged = {
                    runtime.store.markDirectMessageSeen(msg.id)
                }
            )
        )
    }

    private fun applyLauncherLockState(lock: LauncherLockState) {
        if (lock.locked) {
            if (!wasLockedUi) {
                dismissActiveDialog()
                mainHandler.removeCallbacks(carouselTicker)
            }
            wasLockedUi = true
            binding.rootLauncher.visibility = View.INVISIBLE
            binding.lockOverlay.visibility = View.VISIBLE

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

            val rawWa = lock.supportWhatsapp.ifBlank { currentProfile.supportContact }
            val formattedWa = PhoneAndQrHelper.formatBrazilianPhone(rawWa)
            if (formattedWa.isNotBlank()) {
                binding.tvLockWhatsapp.text = "WhatsApp: $formattedWa"
                binding.tvLockWhatsapp.visibility = View.VISIBLE
            } else {
                binding.tvLockWhatsapp.visibility = View.GONE
            }

            val brcode = lock.pixBrcode.ifBlank { currentCommercialV3.pixPayment.brcodePayload }
            val qrPayload = if (brcode.isNotBlank()) {
                brcode
            } else {
                CommercialV3Parser.sanitizeWhatsappQr("", rawWa, currentProfile.displayBrand)
            }

            if (qrPayload.isNotBlank()) {
                binding.boxLockQrSection.visibility = View.VISIBLE
                if (qrPayload != lastLockQrPayload) {
                    lastLockQrPayload = qrPayload
                    binding.ivLockQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 380))
                }
                if (brcode.isNotBlank()) {
                    val amountTxt = CommercialV3Parser.formatCurrencyBrl(
                        lock.amountBrl.takeIf { it > 0.0 } ?: currentCommercialV3.pixPayment.amountBrl
                    )
                    val keyTxt = lock.pixKey.ifBlank { currentCommercialV3.pixPayment.pixKey }
                    binding.tvLockQrCaption.text = buildString {
                        append(getString(R.string.lock_qr_pix_caption))
                        if (amountTxt.isNotBlank()) append("\n").append(amountTxt)
                        if (keyTxt.isNotBlank()) append(" · ").append(keyTxt)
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
                    binding.tvLockStatus.text = if (ok) {
                        "Pagamento ainda não confirmado. Aguarde alguns segundos ou fale no WhatsApp."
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
        binding.tvHeroMessage.text = friendly.heroMessage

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

        if (snapshot.state == SmartConnectionState.VPN_PERMISSION_REQUIRED && isCurrentlyVisible) {
            requestVpnConsentIfNeeded()
        }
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
        binding.tvHeaderDate.text = DateFormatterPtBr.formatHeaderDate(System.currentTimeMillis())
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
                    card.setOnClickListener { launchTvApp(tile.app.packageName) }
                }
                is FrontRowTile.YouTubeTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, 0xFFEF4444.toInt(), capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_youtube)
                    tvTitle.text = getString(R.string.front_youtube_title)
                    applyDockMicroBadge(tvSub, getString(R.string.front_youtube_subtitle), MicroBadgeStyle.DIRECT)
                    card.setOnClickListener {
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
                    card.setOnClickListener { showDeviceCleanerDialog() }
                }
                FrontRowTile.MoreAppsTile -> {
                    flCapsule.background = FocusHelper.buildIconCapsule(this, 0xFF6366F1.toInt(), capsuleRadiusPx)
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = getString(R.string.front_more_apps_title)
                    applyDockMicroBadge(tvSub, getString(R.string.front_more_apps_subtitle), MicroBadgeStyle.NEUTRAL)
                    card.setOnClickListener { showMoreAppsDialog() }
                }
            }

            FocusHelper.attachFocusScale(card, FocusHelper.DEFAULT_FOCUSED_SCALE, 14f)
            FocusHelper.attachPressFeedback(card)
            container.addView(card)
            createdViews.add(card)
        }

        wireFocusGraph(createdViews)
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
        binding.btnDockSupport.nextFocusUpId = firstId
        binding.btnDockWifi.nextFocusUpId = middleId
        binding.btnDockSettings.nextFocusUpId = lastId
        wireDockFocusLinks()
    }

    private fun wireDockFocusLinks() {
        val updateVisible = binding.btnDockUpdate.visibility == View.VISIBLE
        val activateVisible = binding.btnDockActivate.visibility == View.VISIBLE

        binding.btnDockUpdate.nextFocusRightId = if (activateVisible) binding.btnDockActivate.id else binding.btnDockSupport.id
        binding.btnDockActivate.nextFocusLeftId = if (updateVisible) binding.btnDockUpdate.id else binding.btnDockActivate.id
        binding.btnDockActivate.nextFocusRightId = binding.btnDockSupport.id
        binding.btnDockSupport.nextFocusLeftId = when {
            activateVisible -> binding.btnDockActivate.id
            updateVisible -> binding.btnDockUpdate.id
            else -> binding.btnDockSupport.id
        }
    }

    private fun launchTvApp(packageName: String, isPrimaryHeroClick: Boolean = false) {
        // Abre o app de TV prioritariamente em conexão direta; watchdog de rota monitora em background
        runtime.onTvAppLaunched(packageName)
        if (runtime.appsRepo.launchPackage(packageName)) return

        val primaryDownload = currentCommercialV3.primaryTvAppDownload
        if (isPrimaryHeroClick &&
            primaryDownload != null &&
            primaryDownload.packageName.isNotBlank() &&
            !primaryDownload.packageName.equals(packageName, ignoreCase = true) &&
            runtime.appsRepo.isPackageInstalled(primaryDownload.packageName)
        ) {
            runtime.onTvAppLaunched(primaryDownload.packageName)
            if (runtime.appsRepo.launchPackage(primaryDownload.packageName)) return
        }

        val download = EasyFlowPolicy.resolveMissingTvAppDownload(
            requestedPackage = packageName,
            isPrimaryHeroClick = isPrimaryHeroClick,
            primaryDownload = primaryDownload
        )
        if (download != null) {
            pendingAutoLaunchAfterInstallPackage = download.packageName
            showDialog(
                UpdateAvailableDialog(
                    context = this,
                    update = download.toAvailableUpdate(),
                    downloader = runtime.apkDownloader,
                    isFirstInstall = true,
                    appDisplayName = download.displayName(),
                    packageController = runtime.packageController,
                    onInstallerLaunched = {
                        reloadAppsAndFrontRow()
                    },
                    onCancelled = {
                        if (pendingAutoLaunchAfterInstallPackage == download.packageName) {
                            pendingAutoLaunchAfterInstallPackage = null
                        }
                    }
                )
            )
            return
        }

        val fallbackDialog = AlertDialog.Builder(this)
            .setTitle("Aplicativo de TV ainda não configurado")
            .setMessage("Fale com seu revendedor no WhatsApp para liberar o aplicativo da TV.")
            .setPositiveButton("Suporte") { _, _ -> showSupportDialog() }
            .setNeutralButton("Mais Apps") { _, _ -> showMoreAppsDialog() }
            .setNegativeButton("Fechar", null)
            .create()
        showDialog(fallbackDialog)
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
        val consent = NewLauncherVpnService.prepareConsentIntent(this) ?: return
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(consent, REQ_VPN_CONSENT)
        } catch (_: Exception) {
        }
    }

    private fun showUpdateDialog() {
        val upd = currentUpdate ?: return
        showDialog(
            UpdateAvailableDialog(
                context = this,
                update = upd,
                downloader = runtime.apkDownloader,
                packageController = runtime.packageController,
                onInstallerLaunched = {
                    reloadAppsAndFrontRow()
                }
            )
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
                    wireDockFocusLinks()
                    reloadAppsAndFrontRow()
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
                "O Escudo em Tempo Real detectou um novo aplicativo suspeito instalado nesta TV Box:\n\n" +
                    "${threat.label} (${threat.packageName})\n" +
                    "Motivo: ${threat.reason}\n\n" +
                    "O processo já foi encerrado para proteger sua TV Box. Aperte OK em \"Remover agora\" para apagar este app com segurança."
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
                        val uninstallIntent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg"))
                        @Suppress("DEPRECATION")
                        startActivityForResult(uninstallIntent, REQ_GUIDED_UNINSTALL)
                    } catch (_: Exception) {
                        Toast.makeText(this, "Não foi possível abrir o desinstalador do sistema.", Toast.LENGTH_SHORT).show()
                        (activeDialog as? DeviceCleanerDialog)?.onGuidedUninstallStepFinished()
                    }
                },
                onCleanStateUpdated = {
                    currentCleanSummary = runtime.cleanSummaryFlow.value
                    applyCleanerBadgeText(activeCleanerSubtitleView, currentCleanSummary)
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

        val dialog = AlertDialog.Builder(this)
            .setTitle("Opções rápidas — $tvLabel")
            .setMessage("Se o aplicativo de TV estiver travado ou com problema, você pode reiniciar ou desinstalar diretamente sem depender das Configurações da TV Box.")
            .setPositiveButton("Destravar e Abrir") { _, _ ->
                runCatching {
                    val am = getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
                    am?.killBackgroundProcesses(tvPkg)
                }
                launchTvApp(tvPkg, isPrimaryHeroClick = true)
            }
            .setNeutralButton("Desinstalar $tvLabel") { _, _ ->
                confirmAndUninstallUserApp(tvPkg, tvLabel)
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
            .setMessage("O processo do aplicativo será encerrado e a desinstalação será aberta diretamente para remover $displayName ($pkg) com segurança.")
            .setPositiveButton("Desinstalar agora") { _, _ ->
                runtime.ioExecutor.execute {
                    val (ok, msg) = runtime.packageController.uninstallSingleUserApp(pkg)
                    runOnUiThread {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                        if (ok) reloadAppsAndFrontRow()
                    }
                }
            }
            .setNegativeButton("Cancelar", null)
            .create()
        showDialog(confirm)
    }

    private fun showDialog(dialog: Dialog) {
        dismissActiveDialog()
        activeDialog = dialog
        dialog.show()
    }

    private fun dismissActiveDialog() {
        try {
            activeDialog?.takeIf { it.isShowing }?.dismiss()
        } catch (_: Exception) {
        }
        activeDialog = null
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

    private fun registerNetworkObserver() {
        if (networkCallbackRegistered) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(req, networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
        }
    }

    private fun unregisterNetworkObserver() {
        if (!networkCallbackRegistered) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            cm.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {
        } finally {
            networkCallbackRegistered = false
        }
    }

    companion object {
        private const val REQ_VPN_CONSENT = 9041
        private const val REQ_GUIDED_UNINSTALL = 9042
        private const val REQ_REALTIME_UNINSTALL = 9043
        private const val HEARTBEAT_INTERVAL_MS = 60_000L
        private const val AUTO_PROMPT_ACTIVATION_DELAY_MS = 450L

        @Volatile
        var isCurrentlyVisible: Boolean = false

        @Volatile
        private var hasAutoPromptedActivationInSession: Boolean = false
    }
}
