package com.newlauncher.tv.ui

import android.app.ActivityManager
import android.app.Dialog
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.R
import com.newlauncher.tv.core.AvailableUpdate
import com.newlauncher.tv.core.ClientStatusMapper
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.core.LaunchableApp
import com.newlauncher.tv.core.SupportContactResolver
import com.newlauncher.tv.core.WhiteLabelProfile
import com.newlauncher.tv.databinding.DialogMoreAppsBinding
import com.newlauncher.tv.databinding.DialogSupportTechBinding
import com.newlauncher.tv.databinding.DialogTechDiagnosticsBinding
import com.newlauncher.tv.databinding.DialogUpdateAvailableBinding
import com.newlauncher.tv.system.AppIconCache
import com.newlauncher.tv.system.DirectApkDownloader
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.system.PhysicalMedium
import com.newlauncher.tv.system.QrBitmapRenderer
import com.newlauncher.tv.system.SilentPackageController
import com.newlauncher.tv.system.SystemSettingsNavigator
import android.content.pm.PackageInstaller
import java.io.File
import java.util.concurrent.Executors

/**
 * Modal simples de atualização ou primeira instalação do aplicativo de TV (Seção 22 / v4.3):
 * - Atualização: "Uma atualização está disponível." + [Atualizar agora] e [Mais tarde].
 * - Primeira instalação (`isFirstInstall = true`): "Instalar <App>" + [Baixar e Instalar Agora].
 * - Suporta `autoStartDownload = true` (Ativação Expressa / Pós-Limpeza) e troca automática de
 *   versão/downgrade sem erro "App não instalado" (`onNeedsUninstallBeforeInstall`).
 */
class UpdateAvailableDialog(
    context: Context,
    private val update: AvailableUpdate,
    private val downloader: DirectApkDownloader,
    private val isFirstInstall: Boolean = false,
    private val appDisplayName: String = "",
    private val packageController: SilentPackageController? = null,
    private val autoStartDownload: Boolean = false,
    private val installedVersionCode: Int = 0,
    private val onNeedsUninstallBeforeInstall: ((packageName: String, apkFile: File) -> Unit)? = null,
    private val onInstallerLaunched: (() -> Unit)? = null,
    private val onCancelled: (() -> Unit)? = null
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogUpdateAvailableBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var installerLaunched = false

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        if (isFirstInstall) {
            val friendlyName = appDisplayName.trim().ifBlank { "Aplicativo de TV" }
            binding.tvUpdateTitle.text = "Instalar $friendlyName"
            binding.tvUpdateDetails.text = if (autoStartDownload) {
                "Baixando automaticamente a versão mais recente de $friendlyName para você — leva só alguns segundos!"
            } else {
                "Seu aplicativo de TV ainda não está instalado nesta TV Box. Aperte OK em Baixar e Instalar — leva só alguns segundos!"
            }
            binding.btnUpdateNow.text = "Baixar e Instalar Agora"
            binding.btnUpdateLater.text = context.getString(R.string.update_later)
        } else {
            val friendlyName = appDisplayName.trim().ifBlank { "Aplicativo de TV" }
            binding.tvUpdateTitle.text = context.getString(R.string.update_modal_title)
            binding.tvUpdateDetails.text =
                "Versão ${update.versionName} ($friendlyName) disponível.\nO download é feito diretamente pela internet e liberado para instalação imediata."
            binding.btnUpdateNow.text = context.getString(R.string.update_now)
            binding.btnUpdateLater.text = context.getString(R.string.update_later)
        }

        binding.btnUpdateLater.setOnClickListener { dismiss() }
        binding.btnUpdateNow.setOnClickListener { startDownload() }
        FocusHelper.attachFocusScale(binding.btnUpdateNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnUpdateLater, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnUpdateNow)
        FocusHelper.attachPressFeedback(binding.btnUpdateLater)
        setOnDismissListener {
            executor.shutdownNow()
            if (!installerLaunched) {
                onCancelled?.invoke()
            }
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnUpdateNow.requestFocus()
            if (autoStartDownload) {
                mainHandler.postDelayed({
                    if (isShowing && binding.btnUpdateNow.isEnabled) {
                        startDownload()
                    }
                }, 120L)
            }
        }
    }

    private fun startDownload() {
        binding.btnUpdateNow.isEnabled = false
        binding.btnUpdateLater.isEnabled = false
        binding.pbUpdateDownload.visibility = View.VISIBLE
        binding.tvUpdateProgressStatus.visibility = View.VISIBLE
        binding.tvUpdateProgressStatus.text = if (isFirstInstall) {
            "Baixando seu aplicativo de TV..."
        } else {
            "Iniciando download..."
        }

        executor.execute {
            val outcome = downloader.downloadAndVerify(
                update = update,
                requireSha256 = !isFirstInstall && update.fileSha256.isNotBlank()
            ) { pct, statusText ->
                mainHandler.post {
                    if (!isShowing) return@post
                    binding.pbUpdateDownload.progress = pct
                    binding.tvUpdateProgressStatus.text = statusText
                }
            }
            if (!outcome.ok || outcome.apkFile == null) {
                mainHandler.post {
                    if (!isShowing) return@post
                    binding.btnUpdateNow.isEnabled = true
                    binding.btnUpdateLater.isEnabled = true
                    binding.tvUpdateProgressStatus.text = outcome.message
                }
                return@execute
            }

            val apkFile = outcome.apkFile
            val controller = packageController ?: SilentPackageController(context, downloader)
            val targetPkg = controller.extractApkPackageName(apkFile).ifBlank { update.packageName }
            val isSelfPackage = targetPkg.equals(context.packageName, ignoreCase = true)
            val isDowngrade = !isSelfPackage && installedVersionCode > 0 && installedVersionCode > update.versionCode

            if (NewLauncherDeviceAdminReceiver.isDeviceOwner(context)) {
                mainHandler.post {
                    if (!isShowing) return@post
                    binding.pbUpdateDownload.progress = 100
                    binding.tvUpdateProgressStatus.text = if (isDowngrade) {
                        "Substituindo versão anterior e instalando a nova..."
                    } else {
                        "Instalando automaticamente..."
                    }
                }
                if (isDowngrade && targetPkg.isNotBlank()) {
                    runCatching { controller.uninstallSingleUserApp(targetPkg) }
                }
                var installResult = controller.installApkFile(apkFile)
                // Se houve conflito de assinatura ou downgrade em app de terceiros, desinstala e tenta de novo
                if (!installResult.success &&
                    !isSelfPackage &&
                    targetPkg.isNotBlank() &&
                    (installResult.statusCode == PackageInstaller.STATUS_FAILURE_CONFLICT ||
                        installResult.statusCode == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE)
                ) {
                    runCatching { controller.uninstallSingleUserApp(targetPkg) }
                    installResult = controller.installApkFile(apkFile)
                }
                mainHandler.post {
                    if (!isShowing) return@post
                    if (installResult.success) {
                        installerLaunched = true
                        Toast.makeText(
                            context,
                            if (installResult.silent) "Aplicativo instalado automaticamente!" else "Instalador aberto na tela.",
                            Toast.LENGTH_LONG
                        ).show()
                        onInstallerLaunched?.invoke()
                        dismiss()
                    } else {
                        binding.btnUpdateNow.isEnabled = true
                        binding.btnUpdateLater.isEnabled = true
                        binding.tvUpdateProgressStatus.text = installResult.message
                    }
                }
                return@execute
            }

            // Fora de Device Owner: se é troca para versão anterior (downgrade), remove antigo primeiro para evitar erro "App não instalado"
            if (isDowngrade && targetPkg.isNotBlank() && onNeedsUninstallBeforeInstall != null) {
                mainHandler.post {
                    if (!isShowing) return@post
                    installerLaunched = true
                    Toast.makeText(
                        context,
                        "Removendo versão anterior para instalar a nova sem erro…",
                        Toast.LENGTH_LONG
                    ).show()
                    onNeedsUninstallBeforeInstall.invoke(targetPkg, apkFile)
                    dismiss()
                }
                return@execute
            }

            mainHandler.post {
                if (!isShowing) return@post
                binding.tvUpdateProgressStatus.text = "Abrindo instalador..."
                val launched = downloader.launchOfficialInstaller(apkFile)
                if (launched) {
                    installerLaunched = true
                    onInstallerLaunched?.invoke()
                    dismiss()
                } else {
                    binding.btnUpdateNow.isEnabled = true
                    binding.btnUpdateLater.isEnabled = true
                    binding.tvUpdateProgressStatus.text = "Permita a instalação de aplicativos nas Configurações."
                }
            }
        }
    }
}

/**
 * Modal de Suporte ao cliente com acesso protegido ao Diagnóstico Técnico (segurar OK 3s).
 */
class SupportDialog(
    context: Context,
    profile: WhiteLabelProfile,
    snapshot: SmartConnectionSnapshot,
    customSupportMessage: String,
    private val hasSavedCredentials: Boolean = false,
    private val onOpenSavedCredentials: (() -> Unit)? = null,
    private val onOpenTechDiagnostics: () -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogSupportTechBinding.inflate(LayoutInflater.from(context))
    private val handler = Handler(Looper.getMainLooper())
    private var holding = false
    private var remainingSec = 3

    private val holdTick = object : Runnable {
        override fun run() {
            if (!holding) return
            remainingSec--
            if (remainingSec <= 0) {
                holding = false
                binding.btnTechDiagnosticsHold.text = "Abrindo Diagnóstico…"
                dismiss()
                onOpenTechDiagnostics()
            } else {
                binding.btnTechDiagnosticsHold.text = "Segure OK… ${remainingSec}s"
                handler.postDelayed(this, 1_000L)
            }
        }
    }

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val supportState = SupportContactResolver.resolve(profile.supportContact)
        binding.tvSupportContactBig.text = supportState.headlineContact

        val friendly = ClientStatusMapper.map(snapshot.state, profile.bannerSubtitle)
        binding.tvSupportFriendlyState.text = buildString {
            append("Status: ").append(friendly.headerPillLabel).append("\n")
            append(friendly.heroMessage)
            if (supportState.extraGuidance.isNotBlank()) {
                append("\n\n").append(supportState.extraGuidance)
            }
            if (customSupportMessage.isNotBlank()) {
                append("\n\nAviso do suporte: ").append(customSupportMessage)
            }
        }

        if (supportState.qrPayload.isNotBlank()) {
            binding.boxSupportQrCode.visibility = View.VISIBLE
            binding.ivSupportQrCode.setImageBitmap(QrBitmapRenderer.render(supportState.qrPayload, 320))
        } else {
            binding.boxSupportQrCode.visibility = View.GONE
            binding.ivSupportQrCode.setImageDrawable(null)
        }
        FocusHelper.attachFocusScale(binding.btnCloseSupportModal, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnTechDiagnosticsHold, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnCloseSupportModal)

        if (hasSavedCredentials && onOpenSavedCredentials != null) {
            binding.btnViewSavedCredentials.visibility = View.VISIBLE
            FocusHelper.attachFocusScale(binding.btnViewSavedCredentials, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
            FocusHelper.attachPressFeedback(binding.btnViewSavedCredentials)
            binding.btnViewSavedCredentials.setOnClickListener {
                dismiss()
                onOpenSavedCredentials.invoke()
            }
        } else {
            binding.btnViewSavedCredentials.visibility = View.GONE
            binding.btnTechDiagnosticsHold.nextFocusLeftId = binding.btnTechDiagnosticsHold.id
        }

        binding.btnTechDiagnosticsHold.setOnKeyListener { _, keyCode, event ->
            val isOk = keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                keyCode == KeyEvent.KEYCODE_ENTER ||
                keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            if (!isOk) return@setOnKeyListener false
            when (event.action) {
                KeyEvent.ACTION_DOWN -> {
                    if (event.repeatCount == 0) startHold()
                    true
                }
                KeyEvent.ACTION_UP -> {
                    if (holding) {
                        cancelHold()
                        Toast.makeText(context, "Segure OK por 3 segundos para abrir o Diagnóstico Técnico.", Toast.LENGTH_SHORT).show()
                    }
                    true
                }
                else -> false
            }
        }

        binding.btnTechDiagnosticsHold.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> { startHold(); true }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (holding) {
                        cancelHold()
                        Toast.makeText(context, "Mantenha pressionado por 3 segundos para abrir o Diagnóstico Técnico.", Toast.LENGTH_SHORT).show()
                    }
                    true
                }
                else -> false
            }
        }

        binding.btnCloseSupportModal.setOnClickListener { dismiss() }
        setOnDismissListener { cancelHold() }
        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnCloseSupportModal.requestFocus()
        }
    }

    private fun startHold() {
        cancelHold()
        holding = true
        remainingSec = 3
        binding.btnTechDiagnosticsHold.text = "Segure OK… 3s"
        handler.postDelayed(holdTick, 1_000L)
    }

    private fun cancelHold() {
        holding = false
        handler.removeCallbacks(holdTick)
        binding.btnTechDiagnosticsHold.text = "Diagnóstico Técnico (Segurar OK 3s)"
    }
}

/**
 * Painel de Diagnóstico Técnico (protegido por segurar OK 3s):
 * exibe Device ID, estado exato do Smart Connection Engine (18 estados),
 * modo Direto vs VPN seletiva, licença, Wi-Fi/Ethernet, Configurações e Alterar Launcher.
 */
class TechDiagnosticsDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val onOpenActivateDevice: (() -> Unit)? = null
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogTechDiagnosticsBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        renderReport()

        binding.btnTechCheckDirect.setOnClickListener {
            Toast.makeText(context, "Executando diagnóstico leve de rota direta…", Toast.LENGTH_SHORT).show()
            runtime.vpnControlExecutor.execute {
                val pkg = runtime.profileFlow.value.tvAppPackage
                runtime.engine.evaluateExternalTvAppHealth(pkg, forceProbe = true, triggerHint = "TECH_DIAGNOSTIC")
                mainHandler.post { if (isShowing) renderReport() }
            }
        }

        binding.btnTechSyncConfig.setOnClickListener {
            Toast.makeText(context, "Sincronizando perfil White Label…", Toast.LENGTH_SHORT).show()
            runtime.syncRemoteConfigAsync { ok ->
                mainHandler.post {
                    if (!isShowing) return@post
                    renderReport()
                    Toast.makeText(
                        context,
                        if (ok) "Perfil sincronizado com sucesso." else "Modo offline ativo (painel inacessível).",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        binding.btnTechActivateDevice.setOnClickListener {
            dismiss()
            onOpenActivateDevice?.invoke()
        }

        binding.btnTechSettings.setOnClickListener { SystemSettingsNavigator.openSystemSettings(context) }
        binding.btnTechChangeLauncher.setOnClickListener { SystemSettingsNavigator.openHomeLauncherSettings(context) }
        binding.btnTechClose.setOnClickListener { dismiss() }
        listOf(
            binding.btnTechCheckDirect,
            binding.btnTechSyncConfig,
            binding.btnTechActivateDevice,
            binding.btnTechSettings,
            binding.btnTechChangeLauncher,
            binding.btnTechClose
        ).forEach { btn ->
            FocusHelper.attachFocusScale(btn, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
            FocusHelper.attachPressFeedback(btn)
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnTechClose.requestFocus()
        }
    }

    private fun renderReport() {
        val snap: SmartConnectionSnapshot = runtime.engine.snapshotFlow.value
        val lic: LicenseSnapshot? = runtime.licenseFlow.value
        val net = runtime.directHttp.inspectPhysicalNetwork()
        val deviceId = runtime.store.getDeviceId().ifBlank { "Não provisionado (modo offline)" }
        val modeLabel = if (snap.vpnActive) {
            "VPN Seletiva ATIVA (somente: ${snap.vpnAllowedPackages.joinToString()})"
        } else {
            "Conexão Direta (VPN desligada)"
        }
        val netLabel = when (net.medium) {
            PhysicalMedium.WIFI -> "Wi-Fi (${net.wifiSsid ?: "conectado"}${net.wifiRssiDbm?.let { ", $it dBm" }.orEmpty()})"
            PhysicalMedium.ETHERNET -> "Ethernet (Cabo)"
            PhysicalMedium.OTHER -> "Rede ativa"
            PhysicalMedium.NONE -> "Sem conexão"
        }
        val dm = context.resources.displayMetrics
        val ownerMode = if (NewLauncherDeviceAdminReceiver.isDeviceOwner(context)) "Modo Gerenciado (Device Owner)" else "Modo Convencional"
        val cleanSum = runtime.cleanSummaryFlow.value
        val ramReal = try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            HardwareMemoryParser.resolveRealRamMb(
                procMemInfo = HardwareMemoryParser.readProcMemInfoFromSystem(),
                activityTotalMemBytes = mi.totalMem,
                activityAvailMemBytes = mi.availMem,
                has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
            )
        } catch (_: Exception) {
            null
        }

        binding.tvTechFullReport.text = buildString {
            append("Device ID: ").append(deviceId).append("\n")
            append("Servidor: ").append(runtime.store.getServerUrl()).append("\n")
            append("Smart Connection Engine: ").append(snap.state.name)
                .append(" (motivo: ").append(snap.lastReasonCode).append(")\n")
            append("Modo de Rota: ").append(modeLabel).append("\n")
            append("Always-on / Lockdown: ").append(snap.alwaysOnEnabled).append(" / ").append(snap.lockdownEnabled).append("\n")
            append("Limpar TV: ").append(cleanSum.healthStatus.name)
                .append(" (riscos=").append(cleanSum.remainingRiskCount)
                .append(", droppers=").append(cleanSum.droppersCount).append(")\n")
            append("Licença: ").append(lic?.status?.name ?: "Offline / Padrão").append("\n")
            append("Rede: ").append(netLabel).append(" | IP: ").append(net.localIp ?: "-").append("\n")
            append("Operação: ").append(ownerMode).append("\n")
            append("Hardware: ").append(Build.MANUFACTURER).append(" ").append(Build.MODEL)
                .append(" | Android ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")")
                .append(" | ").append(dm.widthPixels).append("×").append(dm.heightPixels).append("@").append(dm.densityDpi).append("dpi")
            if (ramReal != null && ramReal.totalMb > 0L) {
                append(" | RAM: ").append(ramReal.totalMb).append(" MB (").append(ramReal.freeMb).append(" MB livres)")
            }
            append("\n")
            append("Versão: NewLauncher TV v").append(BuildConfig.VERSION_NAME)
        }
    }
}

/**
 * Grade de aplicativos comuns preservados (Mais Apps — nunca roteados pela VPN).
 * Inclui Modo Desinstalação direto (`ACTION_DELETE` / `PackageInstaller`, pulando `com.android.settings`
 * bugado em TV Boxes Rockchip) e long-press em qualquer app para destravar/desinstalar na hora.
 */
class MoreAppsDialog(
    context: Context,
    apps: List<LaunchableApp>,
    iconCache: AppIconCache,
    private val onUninstallApp: ((LaunchableApp) -> Unit)? = null,
    onLaunchApp: (LaunchableApp) -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private var uninstallMode = false

    init {
        val binding = DialogMoreAppsBinding.inflate(LayoutInflater.from(context))
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        // Amplia largura do modal em 1280x720 (~68% da tela) evitando truncamento de nomes na grade 4x3
        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.68f).toInt().coerceAtLeast(680)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        fun updateUninstallModeUi() {
            if (uninstallMode) {
                binding.btnToggleUninstallMode.text = "Cancelar Desinstalação"
                binding.tvMoreAppsHint.text = "MODO DESINSTALAÇÃO ATIVO: selecione o aplicativo abaixo e aperte OK para desinstalar na hora."
                binding.tvMoreAppsHint.setTextColor(androidx.core.content.ContextCompat.getColor(context, R.color.amber_bright))
            } else {
                binding.btnToggleUninstallMode.text = "Desinstalar App"
                binding.tvMoreAppsHint.text = "Aperte OK para abrir · Segure OK (ou clique em Desinstalar App) para remover qualquer app travado."
                binding.tvMoreAppsHint.setTextColor(androidx.core.content.ContextCompat.getColor(context, R.color.text_secondary))
            }
        }

        if (onUninstallApp == null) {
            binding.btnToggleUninstallMode.visibility = View.GONE
        } else {
            binding.btnToggleUninstallMode.setOnClickListener {
                uninstallMode = !uninstallMode
                updateUninstallModeUi()
            }
            FocusHelper.attachFocusScale(binding.btnToggleUninstallMode, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
            FocusHelper.attachPressFeedback(binding.btnToggleUninstallMode)
        }

        binding.btnCloseMoreApps.setOnClickListener { dismiss() }
        FocusHelper.attachFocusScale(binding.btnCloseMoreApps, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnCloseMoreApps)
        binding.root.post { FocusHelper.animateDialogEnter(binding.root) }
        if (apps.isEmpty()) {
            binding.rvMoreApps.visibility = View.GONE
            binding.tvMoreAppsEmpty.visibility = View.VISIBLE
            binding.btnCloseMoreApps.requestFocus()
        } else {
            binding.rvMoreApps.layoutManager = GridLayoutManager(context, 4)
            binding.rvMoreApps.adapter = MoreAppsAdapter(
                items = apps,
                iconCache = iconCache,
                onClick = { app ->
                    dismiss()
                    if (uninstallMode && onUninstallApp != null) {
                        onUninstallApp.invoke(app)
                    } else {
                        onLaunchApp(app)
                    }
                },
                onLongClick = { app ->
                    if (onUninstallApp != null) {
                        dismiss()
                        onUninstallApp.invoke(app)
                        true
                    } else {
                        false
                    }
                }
            )
            binding.rvMoreApps.post {
                binding.rvMoreApps.findViewHolderForAdapterPosition(0)?.itemView?.requestFocus()
                    ?: binding.btnCloseMoreApps.requestFocus()
            }
        }
    }

    private class MoreAppsAdapter(
        private val items: List<LaunchableApp>,
        private val iconCache: AppIconCache,
        private val onClick: (LaunchableApp) -> Unit,
        private val onLongClick: (LaunchableApp) -> Boolean
    ) : RecyclerView.Adapter<MoreAppsAdapter.Holder>() {

        class Holder(view: View) : RecyclerView.ViewHolder(view) {
            val icon: ImageView = view.findViewById(R.id.ivAppIcon)
            val label: TextView = view.findViewById(R.id.tvAppLabel)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_more_app, parent, false)
            FocusHelper.attachFocusScale(v, focusedScale = FocusHelper.DEFAULT_FOCUSED_SCALE, focusedElevationPx = 10f)
            FocusHelper.attachPressFeedback(v)
            return Holder(v)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val app = items[position]
            holder.label.text = app.label
            holder.icon.setImageResource(R.drawable.ic_grid_apps)
            holder.itemView.tag = app.packageName
            iconCache.loadIcon(app.packageName) { bmp ->
                if (holder.itemView.tag == app.packageName && bmp != null) holder.icon.setImageBitmap(bmp)
            }
            holder.itemView.setOnClickListener { onClick(app) }
            holder.itemView.setOnLongClickListener { onLongClick(app) }
        }

        override fun getItemCount(): Int = items.size
    }
}
