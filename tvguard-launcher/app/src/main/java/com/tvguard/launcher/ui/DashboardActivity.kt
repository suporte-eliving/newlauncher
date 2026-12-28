package com.tvguard.launcher.ui

import android.app.AlertDialog
import android.app.Dialog
import android.content.BroadcastReceiver
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.tvguard.launcher.R
import com.tvguard.launcher.core.AppResolver
import com.tvguard.launcher.core.BackAction
import com.tvguard.launcher.core.BackKeyPolicy
import com.tvguard.launcher.core.ConfigParser
import com.tvguard.launcher.core.DashboardConfig
import com.tvguard.launcher.core.DateFormatterPtBr
import com.tvguard.launcher.core.FrontTile
import com.tvguard.launcher.core.LaunchableApp
import com.tvguard.launcher.core.PhoneAndQrHelper
import com.tvguard.launcher.core.ServerStatusState
import com.tvguard.launcher.core.ServerVisualTone
import com.tvguard.launcher.databinding.ActivityDashboardBinding
import com.tvguard.launcher.system.AppIconCache
import com.tvguard.launcher.system.BannerImageLoader
import com.tvguard.launcher.system.ConfigStore
import com.tvguard.launcher.system.ConnectionMedium
import com.tvguard.launcher.system.HealthChecker
import com.tvguard.launcher.system.InstalledAppsRepository
import com.tvguard.launcher.system.LiveNetworkReport
import com.tvguard.launcher.system.NetworkMonitor
import com.tvguard.launcher.system.QrBitmapRenderer
import com.tvguard.launcher.system.SystemSettingsNavigator
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class DashboardActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDashboardBinding
    private lateinit var configStore: ConfigStore
    private lateinit var appsRepo: InstalledAppsRepository
    private lateinit var iconCache: AppIconCache
    private lateinit var bannerLoader: BannerImageLoader
    private lateinit var networkMonitor: NetworkMonitor

    private val backgroundExecutor: ExecutorService = Executors.newSingleThreadExecutor()

    private var config: DashboardConfig = DashboardConfig()
    private var installedApps: List<LaunchableApp> = emptyList()
    private var activeDialog: Dialog? = null
    private var lastQrPayload: String? = null
    private var receiversRegistered = false

    private val packageChangeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            reloadInstalledAppsAndFrontRow()
        }
    }

    private val timeChangeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_USER_UNLOCKED) {
                config = configStore.load()
                applyConfigToUi()
                reloadInstalledAppsAndFrontRow()
            }
            updateHeaderDate()
            networkMonitor.refreshNow()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityDashboardBinding.inflate(layoutInflater)
        setContentView(binding.root)

        configStore = ConfigStore(this)
        appsRepo = InstalledAppsRepository(this)
        iconCache = AppIconCache(this)
        bannerLoader = BannerImageLoader(this)
        networkMonitor = NetworkMonitor(this) { report ->
            renderNetworkReport(report)
        }

        setupVisualChrome()
        setupClickListeners()

        config = configStore.load()
        applyConfigToUi()
        reloadInstalledAppsAndFrontRow()
        updateHeaderDate()
        syncRemoteConfigIfConfigured()

        binding.cardBannerTv.post {
            binding.cardBannerTv.requestFocus()
        }
    }

    override fun onStart() {
        super.onStart()
        isCurrentlyVisible = true
        registerDynamicReceivers()
        networkMonitor.start()
        updateHeaderDate()
        reloadInstalledAppsAndFrontRow()
    }

    override fun onStop() {
        super.onStop()
        isCurrentlyVisible = false
        networkMonitor.stop()
        unregisterDynamicReceivers()
        // Libera caches leves em segundo plano enquanto app de TV reproduz vídeo
        iconCache.trimMemory()
        bannerLoader.trimMemory()
    }

    override fun onDestroy() {
        dismissActiveDialog()
        iconCache.shutdown()
        bannerLoader.shutdown()
        backgroundExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
            iconCache.trimMemory()
            bannerLoader.trimMemory()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        dismissActiveDialog()
        networkMonitor.refreshNow()
        binding.cardBannerTv.post {
            binding.cardBannerTv.requestFocus()
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            when (BackKeyPolicy.decide(activeDialog?.isShowing == true, appsRepo.isDefaultHomeLauncher())) {
                BackAction.CLOSE_MODAL -> {
                    dismissActiveDialog()
                    binding.cardBannerTv.requestFocus()
                    return true
                }
                BackAction.FOCUS_TV_BANNER -> {
                    binding.cardBannerTv.requestFocus()
                    return true
                }
                BackAction.ALLOW_EXIT -> {
                    return super.onKeyDown(keyCode, event)
                }
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun setupVisualChrome() {
        val bannerRadiusPx = resources.getDimension(R.dimen.banner_radius)
        FocusHelper.applyRoundedClip(binding.cardBannerTv, bannerRadiusPx)
        FocusHelper.applyRoundedClip(binding.cardBannerAd, bannerRadiusPx)

        FocusHelper.attachFocusScale(binding.cardBannerTv, focusedScale = 1.02f, focusedElevationPx = 14f)
        FocusHelper.attachFocusScale(binding.cardBannerAd, focusedScale = 1.02f, focusedElevationPx = 14f)
        FocusHelper.attachFocusScale(binding.btnDockServerStatus, focusedScale = 1.04f, focusedElevationPx = 8f)
        FocusHelper.attachFocusScale(binding.btnDockWifi, focusedScale = 1.04f, focusedElevationPx = 8f)
        FocusHelper.attachFocusScale(binding.btnDockSupport, focusedScale = 1.04f, focusedElevationPx = 8f)
        FocusHelper.attachFocusScale(binding.btnDockSettings, focusedScale = 1.04f, focusedElevationPx = 8f)
    }

    private fun setupClickListeners() {
        binding.cardBannerTv.setOnClickListener { onClickBannerTv() }
        binding.cardBannerAd.setOnClickListener { onClickBannerAd() }

        binding.btnDockServerStatus.setOnClickListener { showServerStatusDialog() }
        binding.btnDockWifi.setOnClickListener { SystemSettingsNavigator.openWifiSettings(this) }
        binding.btnDockSupport.setOnClickListener { showSupportDialog() }
        binding.btnDockSettings.setOnClickListener { SystemSettingsNavigator.openSystemSettings(this) }
    }

    private fun applyConfigToUi() {
        binding.tvBrandName.text = config.brandName

        // Banner TV
        binding.tvBannerTvTitle.text = config.tvTitle
        binding.tvBannerTvButton.text = config.tvButtonLabel
        binding.layoutTvOverlay.visibility = if (config.tvImageOnly) View.GONE else View.VISIBLE

        if (config.tvImageUrl.isNotBlank()) {
            bannerLoader.load(config.tvImageUrl) { bmp ->
                if (bmp != null) {
                    binding.ivTvCustomImage.setImageBitmap(bmp)
                    binding.ivTvCustomImage.visibility = View.VISIBLE
                    binding.ivTvDefaultArt.visibility = View.GONE
                    binding.viewTvScrim.visibility = if (config.tvImageOnly) View.GONE else View.VISIBLE
                } else {
                    binding.ivTvCustomImage.visibility = View.GONE
                    binding.ivTvDefaultArt.visibility = View.VISIBLE
                    binding.viewTvScrim.visibility = View.GONE
                }
            }
        } else {
            binding.ivTvCustomImage.visibility = View.GONE
            binding.ivTvDefaultArt.visibility = View.VISIBLE
            binding.viewTvScrim.visibility = View.GONE
        }

        // Banner Anúncio
        binding.tvBannerAdTag.text = config.adTag
        binding.tvBannerAdTag.visibility = if (config.adTag.isBlank()) View.GONE else View.VISIBLE
        binding.tvBannerAdTitle.text = config.adTitle
        binding.tvBannerAdSubtitle.text = config.adSubtitle
        binding.layoutAdOverlay.visibility = if (config.adImageOnly) View.GONE else View.VISIBLE

        if (config.adImageUrl.isNotBlank()) {
            bannerLoader.load(config.adImageUrl) { bmp ->
                if (bmp != null) {
                    binding.ivAdCustomImage.setImageBitmap(bmp)
                    binding.ivAdCustomImage.visibility = View.VISIBLE
                    binding.ivAdDefaultArt.visibility = View.GONE
                    binding.viewAdScrim.visibility = if (config.adImageOnly) View.GONE else View.VISIBLE
                } else {
                    binding.ivAdCustomImage.visibility = View.GONE
                    binding.ivAdDefaultArt.visibility = View.VISIBLE
                    binding.viewAdScrim.visibility = View.GONE
                }
            }
        } else {
            binding.ivAdCustomImage.visibility = View.GONE
            binding.ivAdDefaultArt.visibility = View.VISIBLE
            binding.viewAdScrim.visibility = View.GONE
        }

        val qrPayload = PhoneAndQrHelper.resolveQrPayload(
            config.supportContact,
            fallbackText = "${config.brandName} - ${config.adTitle}"
        )
        if (qrPayload != lastQrPayload) {
            lastQrPayload = qrPayload
            binding.ivBannerAdQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 160))
        }

        // Atualiza subtítulo dinâmico da TV conforme estado atual
        renderNetworkReport(networkMonitor.getCurrentReport())
    }

    private fun renderNetworkReport(report: LiveNetworkReport) {
        binding.tvHeaderStatusText.text = report.status.pillLabel

        when (report.status.tone) {
            ServerVisualTone.ONLINE -> {
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_online)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_green)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.emerald_bright))
                binding.btnDockServerStatus.setBackgroundResource(R.drawable.bg_dock_status_online)
                binding.viewDockStatusDot.setBackgroundResource(R.drawable.ic_dot_green)
            }
            ServerVisualTone.WARNING -> {
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_warn)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_amber)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
                binding.btnDockServerStatus.setBackgroundResource(R.drawable.bg_dock_status_warn)
                binding.viewDockStatusDot.setBackgroundResource(R.drawable.ic_dot_amber)
            }
            ServerVisualTone.ERROR -> {
                binding.statusPillHeader.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.viewHeaderStatusDot.setBackgroundResource(R.drawable.ic_dot_red)
                binding.tvHeaderStatusText.setTextColor(ContextCompat.getColor(this, R.color.red_primary))
                binding.btnDockServerStatus.setBackgroundResource(R.drawable.bg_dock_status_error)
                binding.viewDockStatusDot.setBackgroundResource(R.drawable.ic_dot_red)
            }
        }

        // Ícone de rede no topo direito
        val netIconRes = when (report.medium) {
            ConnectionMedium.ETHERNET -> R.drawable.ic_ethernet
            ConnectionMedium.WIFI, ConnectionMedium.OTHER -> R.drawable.ic_wifi
            ConnectionMedium.NONE -> R.drawable.ic_wifi_off
        }
        binding.ivHeaderNetIcon.setImageResource(netIconRes)

        // Subtítulo do Banner TV: usa o texto editado quando Online, ou o status amigável se fora do ar
        binding.tvBannerTvSubtitle.text = if (report.status.state == ServerStatusState.ONLINE) {
            config.tvSubtitle.ifBlank { report.status.tvSubtitleFallback }
        } else {
            report.status.tvSubtitleFallback
        }

        // Atualiza modal de Status do Servidor se estiver aberto
        (activeDialog as? ServerStatusDialog)?.updateLiveReport(report)
    }

    private fun updateHeaderDate() {
        binding.tvHeaderDate.text = DateFormatterPtBr.formatHeaderDate(System.currentTimeMillis())
    }

    private fun reloadInstalledAppsAndFrontRow() {
        installedApps = appsRepo.queryLaunchableApps()
        renderFrontAppsRow()
    }

    private fun renderFrontAppsRow() {
        val container = binding.frontAppsContainer
        container.removeAllViews()

        val tiles = AppResolver.buildFrontTiles(config, installedApps)
        val gapPx = resources.getDimensionPixelSize(R.dimen.banner_gap)
        val inflater = LayoutInflater.from(this)
        val createdViews = ArrayList<View>(tiles.size)

        tiles.forEachIndexed { idx, tile ->
            val card = inflater.inflate(R.layout.item_front_app_card, container, false)
            card.id = View.generateViewId()
            val lp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
            if (idx < tiles.lastIndex) {
                lp.marginEnd = gapPx
            }
            card.layoutParams = lp

            val ivIcon = card.findViewById<ImageView>(R.id.ivFrontAppIcon)
            val tvTitle = card.findViewById<TextView>(R.id.tvFrontAppTitle)
            val tvSub = card.findViewById<TextView>(R.id.tvFrontAppSubtitle)

            when (tile) {
                is FrontTile.YouTubeTile -> {
                    ivIcon.setImageResource(R.drawable.ic_youtube)
                    tvTitle.text = getString(R.string.front_youtube_title)
                    tvSub.text = getString(R.string.front_youtube_subtitle)
                    card.setOnClickListener {
                        val pkg = tile.resolvedPackage
                        if (pkg != null && appsRepo.launchPackage(pkg)) {
                            return@setOnClickListener
                        }
                        Toast.makeText(this, "YouTube não está instalado nesta TV Box.", Toast.LENGTH_SHORT).show()
                    }
                }
                is FrontTile.CustomAppTile -> {
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = tile.app.label
                    tvSub.text = "Abrir aplicativo"
                    card.tag = tile.app.packageName
                    iconCache.loadIcon(tile.app.packageName) { bmp ->
                        if (card.tag == tile.app.packageName && bmp != null) {
                            ivIcon.setImageBitmap(bmp)
                        }
                    }
                    card.setOnClickListener {
                        if (!appsRepo.launchPackage(tile.app.packageName)) {
                            Toast.makeText(this, "Não foi possível abrir ${tile.app.label}.", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                FrontTile.MoreAppsTile -> {
                    ivIcon.setImageResource(R.drawable.ic_grid_apps)
                    tvTitle.text = getString(R.string.front_more_apps_title)
                    tvSub.text = getString(R.string.front_more_apps_subtitle)
                    card.setOnClickListener { showMoreAppsDialog() }
                }
            }

            FocusHelper.attachFocusScale(card, focusedScale = 1.02f, focusedElevationPx = 10f)
            container.addView(card)
            createdViews.add(card)
        }

        wireFocusGraph(createdViews)
    }

    /**
     * Garante grafo D-Pad 100% fechado (sem becos sem saída) entre Banners,
     * Faixa de Apps da Frente e Barra Inferior de 4 pílulas.
     */
    private fun wireFocusGraph(frontCards: List<View>) {
        if (frontCards.isEmpty()) return

        val firstFrontId = frontCards.first().id
        val lastFrontId = frontCards.last().id

        binding.cardBannerTv.nextFocusDownId = firstFrontId
        binding.cardBannerAd.nextFocusDownId = lastFrontId

        frontCards.forEachIndexed { idx, view ->
            view.nextFocusLeftId = if (idx == 0) view.id else frontCards[idx - 1].id
            view.nextFocusRightId = if (idx == frontCards.lastIndex) view.id else frontCards[idx + 1].id

            val isLeftHalf = idx < (frontCards.size + 1) / 2
            view.nextFocusUpId = if (isLeftHalf) binding.cardBannerTv.id else binding.cardBannerAd.id
            view.nextFocusDownId = if (isLeftHalf) binding.btnDockServerStatus.id else binding.btnDockSupport.id
        }

        binding.btnDockServerStatus.nextFocusUpId = firstFrontId
        binding.btnDockWifi.nextFocusUpId = firstFrontId
        binding.btnDockSupport.nextFocusUpId = lastFrontId
        binding.btnDockSettings.nextFocusUpId = lastFrontId
    }

    private fun onClickBannerTv() {
        val pkg = config.tvPackage
        if (appsRepo.launchPackage(pkg)) {
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Aplicativo de TV não encontrado")
            .setMessage("O aplicativo configurado ($pkg) não está instalado neste aparelho.")
            .setPositiveButton("Mais Apps") { _, _ -> showMoreAppsDialog() }
            .setNeutralButton("Suporte") { _, _ -> showSupportDialog() }
            .setNegativeButton("Fechar", null)
            .show()
    }

    private fun onClickBannerAd() {
        val targetPkg = config.adTargetPackage
        if (targetPkg.isNotBlank()) {
            if (appsRepo.launchPackage(targetPkg)) return
            Toast.makeText(this, "Aplicativo configurado ($targetPkg) não encontrado.", Toast.LENGTH_SHORT).show()
        }
        showDialog(PromoDetailDialog(this, config))
    }

    private fun showMoreAppsDialog() {
        installedApps = appsRepo.queryLaunchableApps()
        val dialog = MoreAppsDialog(this, installedApps, iconCache) { app ->
            if (!appsRepo.launchPackage(app.packageName)) {
                Toast.makeText(this, "Não foi possível abrir ${app.label}.", Toast.LENGTH_SHORT).show()
            }
        }
        showDialog(dialog)
    }

    private fun showServerStatusDialog() {
        showDialog(ServerStatusDialog(this, networkMonitor, appsRepo))
    }

    private fun showSupportDialog() {
        val dialog = SupportDialog(
            context = this,
            config = config,
            report = networkMonitor.getCurrentReport(),
            appsRepo = appsRepo,
            onOpenAdminPanel = { showAdminPanelDialog() }
        )
        showDialog(dialog)
    }

    private fun showAdminPanelDialog() {
        val dialog = AdminPanelDialog(
            context = this,
            initialConfig = config,
            appsRepo = appsRepo,
            iconCache = iconCache,
            onConfigChanged = { updated ->
                config = updated
                configStore.save(updated)
                applyConfigToUi()
                renderFrontAppsRow()
            },
            onResetDefaults = {
                val reset = configStore.resetDefaults()
                config = reset
                applyConfigToUi()
                renderFrontAppsRow()
                reset
            }
        )
        showDialog(dialog)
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

    private fun syncRemoteConfigIfConfigured() {
        val url = config.remoteConfigUrl
        if (!ConfigParser.isSafeRemoteUrl(url)) return
        backgroundExecutor.execute {
            val res = HealthChecker.fetchRemoteConfigJson(url)
            res.onSuccess { json ->
                try {
                    val merged = ConfigParser.mergeRemoteJson(config, json)
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed) {
                            config = merged
                            configStore.save(merged)
                            applyConfigToUi()
                            renderFrontAppsRow()
                        }
                    }
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun registerDynamicReceivers() {
        if (receiversRegistered) return
        receiversRegistered = true
        try {
            val pkgFilter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addAction(Intent.ACTION_PACKAGE_REPLACED)
                addDataScheme("package")
            }
            registerReceiver(packageChangeReceiver, pkgFilter)

            val timeFilter = IntentFilter().apply {
                addAction(Intent.ACTION_DATE_CHANGED)
                addAction(Intent.ACTION_TIME_CHANGED)
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                    addAction(Intent.ACTION_USER_UNLOCKED)
                }
            }
            registerReceiver(timeChangeReceiver, timeFilter)
        } catch (_: Exception) {
        }
    }

    private fun unregisterDynamicReceivers() {
        if (!receiversRegistered) return
        receiversRegistered = false
        try {
            unregisterReceiver(packageChangeReceiver)
        } catch (_: Exception) {
        }
        try {
            unregisterReceiver(timeChangeReceiver)
        } catch (_: Exception) {
        }
    }

    companion object {
        @Volatile
        var isCurrentlyVisible: Boolean = false
    }
}
