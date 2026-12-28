package com.tvguard.launcher.ui

import android.app.AlertDialog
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
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.tvguard.launcher.BuildConfig
import com.tvguard.launcher.R
import com.tvguard.launcher.core.ConfigParser
import com.tvguard.launcher.core.DashboardConfig
import com.tvguard.launcher.core.LaunchableApp
import com.tvguard.launcher.core.PhoneAndQrHelper
import com.tvguard.launcher.core.WifiStabilityTracker
import com.tvguard.launcher.databinding.DialogAdminPanelBinding
import com.tvguard.launcher.databinding.DialogAppPickerBinding
import com.tvguard.launcher.databinding.DialogBannerEditorBinding
import com.tvguard.launcher.databinding.DialogPromoDetailBinding
import com.tvguard.launcher.databinding.DialogSupportBinding
import com.tvguard.launcher.databinding.DialogSupportRemoteEditorBinding
import com.tvguard.launcher.system.AppIconCache
import com.tvguard.launcher.system.HealthChecker
import com.tvguard.launcher.system.InstalledAppsRepository
import com.tvguard.launcher.system.LiveNetworkReport
import com.tvguard.launcher.system.QrBitmapRenderer
import com.tvguard.launcher.system.SystemSettingsNavigator
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Modal ampliado do Banner de Anúncio quando não há App Secundário configurado.
 */
class PromoDetailDialog(
    context: Context,
    config: DashboardConfig
) : Dialog(context, R.style.Theme_TVGuardDialog) {

    init {
        val binding = DialogPromoDetailBinding.inflate(LayoutInflater.from(context))
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        binding.tvPromoModalTag.text = config.adTag
        binding.tvPromoModalTag.visibility = if (config.adTag.isBlank()) View.GONE else View.VISIBLE
        binding.tvPromoModalTitle.text = config.adTitle
        binding.tvPromoModalSubtitle.text = config.adSubtitle

        val formattedContact = PhoneAndQrHelper.formatBrazilianPhone(config.supportContact)
            .ifBlank { "Fale com seu atendimento pelo WhatsApp" }
        binding.tvPromoModalContact.text = formattedContact

        val qrPayload = PhoneAndQrHelper.resolveQrPayload(
            config.supportContact,
            fallbackText = "${config.brandName} - ${config.adTitle}"
        )
        binding.ivPromoModalQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 260))

        binding.btnClosePromoModal.setOnClickListener { dismiss() }
        binding.btnClosePromoModal.requestFocus()
    }
}

/**
 * Modal de Suporte com informações do aparelho, Checklist de Saúde do Técnico
 * e acesso protegido à Área Técnica (segurar OK ou clique por 3 segundos).
 */
class SupportDialog(
    context: Context,
    private val config: DashboardConfig,
    private val report: LiveNetworkReport,
    private val appsRepo: InstalledAppsRepository,
    private val onOpenAdminPanel: () -> Unit
) : Dialog(context, R.style.Theme_TVGuardDialog) {

    private val binding = DialogSupportBinding.inflate(LayoutInflater.from(context))
    private val handler = Handler(Looper.getMainLooper())
    private var holding = false
    private var holdSecondsRemaining = 3

    private val holdTick = object : Runnable {
        override fun run() {
            if (!holding) return
            holdSecondsRemaining--
            if (holdSecondsRemaining <= 0) {
                holding = false
                binding.btnAdminHold.text = "Abrindo Área Técnica…"
                dismiss()
                onOpenAdminPanel()
            } else {
                binding.btnAdminHold.text = "Segure OK… ${holdSecondsRemaining}s"
                handler.postDelayed(this, 1000L)
            }
        }
    }

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val formattedContact = PhoneAndQrHelper.formatBrazilianPhone(config.supportContact)
            .ifBlank { "Atendimento: configure o WhatsApp na Área Técnica" }
        binding.tvSupportContact.text = formattedContact

        val qrPayload = PhoneAndQrHelper.resolveQrPayload(config.supportContact, "${config.brandName} Suporte")
        binding.ivSupportQr.setImageBitmap(QrBitmapRenderer.render(qrPayload, 200))

        val dm = context.resources.displayMetrics
        val clockStr = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale("pt", "BR")).format(Date())
        binding.tvDeviceInfo.text = buildString {
            append("Aparelho: ").append(Build.MANUFACTURER).append(" ").append(Build.MODEL).append("\n")
            append("Android: ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")\n")
            append("Tela: ").append(dm.widthPixels).append("×").append(dm.heightPixels)
                .append(" @ ").append(dm.densityDpi).append(" dpi\n")
            append("IP local: ").append(report.localIp ?: "Indisponível")
                .append("  |  Relógio: ").append(clockStr).append("\n")
            append("Dashboard: v").append(BuildConfig.VERSION_NAME)
        }

        val hasVpnDialogs = appsRepo.isPackageInstalled("com.android.vpndialogs")
        val hasVpnApp = appsRepo.isPackageInstalled(BuildConfig.VPN_PACKAGE_NAME)
        val hasTvApp = appsRepo.isPackageInstalled(config.tvPackage)
        val wifiStable = report.wifiSwitchesLastHour < WifiStabilityTracker.UNSTABLE_THRESHOLD_PER_HOUR

        fun mark(ok: Boolean) = if (ok) "[OK]" else "[ATENÇÃO]"

        binding.tvHealthChecklist.text = buildString {
            append("${mark(report.clockValid)} Relógio do sistema válido (ano >= 2025)\n")
            append("${mark(hasVpnDialogs)} Componente do sistema com.android.vpndialogs\n")
            append("${mark(hasVpnApp)} Módulo ${BuildConfig.VPN_PACKAGE_NAME} instalado\n")
            append("${mark(report.hasProtectedTunnel)} Proteção ativa (${report.tunnelInterfaceName ?: "inativa"})\n")
            append("${mark(hasTvApp)} App de TV instalado (${config.tvPackage})\n")
            append("${mark(wifiStable)} Wi-Fi estável (${report.wifiSwitchesLastHour} trocas na última hora)")
        }

        // Suporte a segurar OK (D-Pad) por 3s
        binding.btnAdminHold.setOnKeyListener { _, keyCode, event ->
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
                        Toast.makeText(
                            context,
                            "Segure o botão OK por 3 segundos para abrir a Área Técnica.",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    true
                }
                else -> false
            }
        }

        // Suporte a segurar clique do Mouse USB por 3s
        binding.btnAdminHold.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    startHold()
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (holding) {
                        cancelHold()
                        Toast.makeText(
                            context,
                            "Mantenha pressionado por 3 segundos para abrir a Área Técnica.",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    true
                }
                else -> false
            }
        }

        binding.btnCloseSupport.setOnClickListener { dismiss() }
        setOnDismissListener { cancelHold() }
        binding.btnCloseSupport.requestFocus()
    }

    private fun startHold() {
        cancelHold()
        holding = true
        holdSecondsRemaining = 3
        binding.btnAdminHold.text = "Segure OK… 3s"
        handler.postDelayed(holdTick, 1000L)
    }

    private fun cancelHold() {
        holding = false
        handler.removeCallbacks(holdTick)
        binding.btnAdminHold.text = "Área Técnica (Segurar OK 3s)"
    }
}

/**
 * Painel da Área Técnica (Administrador) com sub-modais para personalizar
 * App TV, Banners, Apps da Frente, Contato/JSON remoto, Launcher Padrão e Restaurar Padrões.
 */
class AdminPanelDialog(
    context: Context,
    initialConfig: DashboardConfig,
    private val appsRepo: InstalledAppsRepository,
    private val iconCache: AppIconCache,
    private val onConfigChanged: (DashboardConfig) -> Unit,
    private val onResetDefaults: () -> DashboardConfig
) : Dialog(context, R.style.Theme_TVGuardDialog) {

    private var currentConfig = initialConfig
    private val binding = DialogAdminPanelBinding.inflate(LayoutInflater.from(context))

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        refreshSummary()

        binding.btnAdminChangeTvApp.setOnClickListener {
            openSingleAppPicker(
                title = "Escolher App do botão TV",
                subtitle = "Selecione o aplicativo aberto ao clicar no banner principal TV.",
                currentSelected = currentConfig.tvPackage,
                allowNone = false
            ) { selectedPkg ->
                if (!selectedPkg.isNullOrBlank()) {
                    applyConfig(currentConfig.copy(tvPackage = selectedPkg))
                }
            }
        }

        binding.btnAdminEditTvBanner.setOnClickListener {
            openBannerEditor(isAdBanner = false)
        }

        binding.btnAdminEditAdBanner.setOnClickListener {
            openBannerEditor(isAdBanner = true)
        }

        binding.btnAdminFrontApps.setOnClickListener {
            openFrontAppsPicker()
        }

        binding.btnAdminSupportRemote.setOnClickListener {
            openSupportRemoteEditor()
        }

        binding.btnAdminChangeHome.setOnClickListener {
            SystemSettingsNavigator.openHomeLauncherSettings(context)
        }

        binding.btnAdminResetDefaults.setOnClickListener {
            AlertDialog.Builder(context)
                .setTitle("Restaurar Padrões")
                .setMessage("Deseja restaurar banners, apps da frente e contato para os valores originais do TVGuard?")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Restaurar") { _, _ ->
                    currentConfig = onResetDefaults()
                    refreshSummary()
                    Toast.makeText(context, "Configurações restauradas.", Toast.LENGTH_SHORT).show()
                }
                .show()
        }

        binding.btnAdminClose.setOnClickListener { dismiss() }
        binding.btnAdminChangeTvApp.requestFocus()
    }

    private fun applyConfig(updated: DashboardConfig) {
        currentConfig = updated
        onConfigChanged(updated)
        refreshSummary()
    }

    private fun refreshSummary() {
        val tvLabel = appsRepo.getAppLabel(currentConfig.tvPackage) ?: currentConfig.tvPackage
        val adAction = if (currentConfig.adTargetPackage.isBlank()) {
            "Abrir detalhes"
        } else {
            appsRepo.getAppLabel(currentConfig.adTargetPackage) ?: currentConfig.adTargetPackage
        }
        binding.tvAdminSummary.text =
            "App TV: $tvLabel  |  Banner 2: $adAction  |  Apps extras na frente: ${currentConfig.frontAppPackages.size}"
    }

    private fun openBannerEditor(isAdBanner: Boolean) {
        val dialog = Dialog(context, R.style.Theme_TVGuardDialog)
        val b = DialogBannerEditorBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(b.root)

        var selectedAdPkg = currentConfig.adTargetPackage

        if (isAdBanner) {
            b.tvBannerEditorTitle.text = "Editar Banner Anúncio"
            b.lblFieldTag.visibility = View.VISIBLE
            b.etFieldTag.visibility = View.VISIBLE
            b.etFieldTag.setText(currentConfig.adTag)
            b.etFieldTitle.setText(currentConfig.adTitle)
            b.etFieldSubtitle.setText(currentConfig.adSubtitle)
            b.etFieldImageUrl.setText(currentConfig.adImageUrl)
            b.cbImageOnly.isChecked = currentConfig.adImageOnly
            b.btnPickAdTargetApp.visibility = View.VISIBLE
            fun refreshAdPkgButton() {
                val txt = if (selectedAdPkg.isBlank()) {
                    "App Secundário ao clicar: Nenhum (abrir detalhes)"
                } else {
                    "App Secundário ao clicar: ${appsRepo.getAppLabel(selectedAdPkg) ?: selectedAdPkg}"
                }
                b.btnPickAdTargetApp.text = txt
            }
            refreshAdPkgButton()
            b.btnPickAdTargetApp.setOnClickListener {
                openSingleAppPicker(
                    title = "App Secundário do Banner 2",
                    subtitle = "Escolha um app para abrir ao clicar no banner de anúncio, ou 'Nenhum'.",
                    currentSelected = selectedAdPkg,
                    allowNone = true
                ) { pkg ->
                    selectedAdPkg = pkg.orEmpty()
                    refreshAdPkgButton()
                }
            }
        } else {
            b.tvBannerEditorTitle.text = "Editar Banner TV"
            b.lblFieldTag.visibility = View.GONE
            b.etFieldTag.visibility = View.GONE
            b.btnPickAdTargetApp.visibility = View.GONE
            b.etFieldTitle.setText(currentConfig.tvTitle)
            b.etFieldSubtitle.setText(currentConfig.tvSubtitle)
            b.etFieldImageUrl.setText(currentConfig.tvImageUrl)
            b.cbImageOnly.isChecked = currentConfig.tvImageOnly
        }

        b.btnBannerEditorCancel.setOnClickListener { dialog.dismiss() }
        b.btnBannerEditorSave.setOnClickListener {
            val img = b.etFieldImageUrl.text.toString().trim()
            if (img.isNotEmpty() && !ConfigParser.isSafeImageSource(img)) {
                Toast.makeText(context, "Use URL https:// ou caminho local iniciando com /.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            val updated = if (isAdBanner) {
                currentConfig.copy(
                    adTag = b.etFieldTag.text.toString().trim(),
                    adTitle = b.etFieldTitle.text.toString().trim().ifEmpty { DashboardConfig.DEFAULT_AD_TITLE },
                    adSubtitle = b.etFieldSubtitle.text.toString().trim(),
                    adImageUrl = img,
                    adImageOnly = b.cbImageOnly.isChecked,
                    adTargetPackage = selectedAdPkg
                )
            } else {
                currentConfig.copy(
                    tvTitle = b.etFieldTitle.text.toString().trim().ifEmpty { DashboardConfig.DEFAULT_TV_TITLE },
                    tvSubtitle = b.etFieldSubtitle.text.toString().trim(),
                    tvImageUrl = img,
                    tvImageOnly = b.cbImageOnly.isChecked
                )
            }
            applyConfig(updated)
            dialog.dismiss()
            Toast.makeText(context, "Banner atualizado!", Toast.LENGTH_SHORT).show()
        }

        dialog.show()
    }

    private fun openSingleAppPicker(
        title: String,
        subtitle: String,
        currentSelected: String,
        allowNone: Boolean,
        onPicked: (String?) -> Unit
    ) {
        val dialog = Dialog(context, R.style.Theme_TVGuardDialog)
        val b = DialogAppPickerBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(b.root)

        b.tvAppPickerTitle.text = title
        b.tvAppPickerSubtitle.text = subtitle
        b.cbIncludeYoutube.visibility = View.GONE
        b.btnAppPickerClear.visibility = if (allowNone) View.VISIBLE else View.GONE
        b.btnAppPickerConfirm.visibility = View.GONE

        val apps = appsRepo.queryLaunchableApps()
        val selectedSet = mutableSetOf<String>().apply { if (currentSelected.isNotBlank()) add(currentSelected) }
        b.rvAppPicker.layoutManager = LinearLayoutManager(context)
        b.rvAppPicker.adapter = PickerAdapter(apps, selectedSet, iconCache) { app ->
            dialog.dismiss()
            onPicked(app.packageName)
        }

        b.btnAppPickerClear.setOnClickListener {
            dialog.dismiss()
            onPicked("")
        }
        b.btnAppPickerCancel.setOnClickListener { dialog.dismiss() }
        dialog.show()
    }

    private fun openFrontAppsPicker() {
        val dialog = Dialog(context, R.style.Theme_TVGuardDialog)
        val b = DialogAppPickerBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(b.root)

        b.tvAppPickerTitle.text = "Escolher Apps da Frente"
        b.tvAppPickerSubtitle.text = "Selecione os apps extras exibidos ao lado de Mais Apps (até 3 extras)."
        b.cbIncludeYoutube.visibility = View.VISIBLE
        b.cbIncludeYoutube.isChecked = currentConfig.includeDefaultYoutube
        b.btnAppPickerClear.visibility = View.VISIBLE
        b.btnAppPickerClear.text = "Limpar extras"

        val apps = appsRepo.queryLaunchableApps()
        val selected = LinkedHashSet(currentConfig.frontAppPackages)
        lateinit var adapter: PickerAdapter
        adapter = PickerAdapter(apps, selected, iconCache) { app ->
            if (selected.contains(app.packageName)) {
                selected.remove(app.packageName)
            } else {
                if (selected.size >= 3) {
                    Toast.makeText(context, "Máximo de 3 apps extras na tela inicial.", Toast.LENGTH_SHORT).show()
                } else {
                    selected.add(app.packageName)
                }
            }
            adapter.notifyDataSetChanged()
        }
        b.rvAppPicker.layoutManager = LinearLayoutManager(context)
        b.rvAppPicker.adapter = adapter

        b.btnAppPickerClear.setOnClickListener {
            selected.clear()
            adapter.notifyDataSetChanged()
        }
        b.btnAppPickerCancel.setOnClickListener { dialog.dismiss() }
        b.btnAppPickerConfirm.setOnClickListener {
            applyConfig(
                currentConfig.copy(
                    includeDefaultYoutube = b.cbIncludeYoutube.isChecked,
                    frontAppPackages = selected.toList()
                )
            )
            dialog.dismiss()
            Toast.makeText(context, "Apps da frente atualizados!", Toast.LENGTH_SHORT).show()
        }
        dialog.show()
    }

    private fun openSupportRemoteEditor() {
        val dialog = Dialog(context, R.style.Theme_TVGuardDialog)
        val b = DialogSupportRemoteEditorBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(b.root)

        b.etSupportContact.setText(currentConfig.supportContact)
        b.etRemoteConfigUrl.setText(currentConfig.remoteConfigUrl)

        val exec = Executors.newSingleThreadExecutor()
        val mainHandler = Handler(Looper.getMainLooper())

        b.btnSyncRemoteNow.setOnClickListener {
            val url = b.etRemoteConfigUrl.text.toString().trim()
            if (!ConfigParser.isSafeRemoteUrl(url)) {
                b.tvSyncStatus.visibility = View.VISIBLE
                b.tvSyncStatus.text = "Informe uma URL HTTPS válida."
                return@setOnClickListener
            }
            b.tvSyncStatus.visibility = View.VISIBLE
            b.tvSyncStatus.text = "Sincronizando configuração remota…"
            b.btnSyncRemoteNow.isEnabled = false
            exec.execute {
                val res = HealthChecker.fetchRemoteConfigJson(url)
                mainHandler.post {
                    if (!dialog.isShowing) return@post
                    b.btnSyncRemoteNow.isEnabled = true
                    res.onSuccess { json ->
                        try {
                            val merged = ConfigParser.mergeRemoteJson(
                                currentConfig.copy(
                                    supportContact = b.etSupportContact.text.toString().trim(),
                                    remoteConfigUrl = url
                                ),
                                json
                            )
                            applyConfig(merged)
                            b.etSupportContact.setText(merged.supportContact)
                            b.tvSyncStatus.text = "Configuração sincronizada com sucesso!"
                        } catch (e: Exception) {
                            b.tvSyncStatus.text = "JSON inválido: ${e.message}"
                        }
                    }.onFailure { err ->
                        b.tvSyncStatus.text = "Falha ao sincronizar: ${err.message}"
                    }
                }
            }
        }

        b.btnSupportRemoteCancel.setOnClickListener { dialog.dismiss() }
        b.btnSupportRemoteSave.setOnClickListener {
            val url = b.etRemoteConfigUrl.text.toString().trim()
            if (url.isNotEmpty() && !ConfigParser.isSafeRemoteUrl(url)) {
                Toast.makeText(context, "A URL remota precisa começar com https://", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            applyConfig(
                currentConfig.copy(
                    supportContact = b.etSupportContact.text.toString().trim(),
                    remoteConfigUrl = url
                )
            )
            dialog.dismiss()
            Toast.makeText(context, "Contato e URL salvos!", Toast.LENGTH_SHORT).show()
        }

        dialog.setOnDismissListener { exec.shutdownNow() }
        dialog.show()
    }

    private class PickerAdapter(
        private val items: List<LaunchableApp>,
        private val selected: Set<String>,
        private val iconCache: AppIconCache,
        private val onClick: (LaunchableApp) -> Unit
    ) : RecyclerView.Adapter<PickerAdapter.Holder>() {

        class Holder(view: View) : RecyclerView.ViewHolder(view) {
            val icon: ImageView = view.findViewById(R.id.ivPickerAppIcon)
            val name: TextView = view.findViewById(R.id.tvPickerAppName)
            val pkg: TextView = view.findViewById(R.id.tvPickerAppPkg)
            val check: TextView = view.findViewById(R.id.tvPickerCheck)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_app_picker_row, parent, false)
            return Holder(v)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val app = items[position]
            holder.name.text = app.label
            holder.pkg.text = app.packageName
            holder.check.text = if (selected.contains(app.packageName)) "SELECIONADO" else ""
            holder.icon.setImageResource(R.drawable.ic_grid_apps)
            holder.itemView.tag = app.packageName
            iconCache.loadIcon(app.packageName) { bmp ->
                if (holder.itemView.tag == app.packageName && bmp != null) {
                    holder.icon.setImageBitmap(bmp)
                }
            }
            holder.itemView.setOnClickListener { onClick(app) }
        }

        override fun getItemCount(): Int = items.size
    }
}
