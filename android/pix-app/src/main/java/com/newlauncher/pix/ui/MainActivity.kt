package com.newlauncher.pix.ui

import android.Manifest
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.widget.EditText
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.LinearLayoutManager
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.newlauncher.pix.R
import com.newlauncher.pix.core.PairingParseResult
import com.newlauncher.pix.core.PairingUriParser
import com.newlauncher.pix.data.AccountRole
import com.newlauncher.pix.data.PairingConfig
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.data.RetryQueueStore
import com.newlauncher.pix.databinding.ActivityMainBinding
import com.newlauncher.pix.network.AuthBootstrapResult
import com.newlauncher.pix.network.PanelAuthClient
import com.newlauncher.pix.network.PingResult
import com.newlauncher.pix.network.PixWebhookDispatcher
import com.newlauncher.pix.service.NotificationAccessHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefsStore: PixPreferencesStore
    private lateinit var retryStore: RetryQueueStore
    private lateinit var eventsAdapter: RecentEventsAdapter

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var forceConnectScreen: Boolean = false
    private var pulseAnimator: AnimatorSet? = null

    private val prefChangeListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (
            key == PixPreferencesStore.KEY_RECENT_EVENTS ||
            key == PixPreferencesStore.KEY_MONITORING_ENABLED ||
            key == PixPreferencesStore.KEY_LISTENER_CONNECTED ||
            key == PixPreferencesStore.KEY_DISABLED_BANKS ||
            key == PixPreferencesStore.KEY_UNIVERSAL_MODE
        ) {
            runOnUiThread { renderUi() }
        }
    }

    private val qrScanLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents
        if (!raw.isNullOrBlank()) {
            handlePairingString(raw, sourceLabel = "QR Code")
        }
    }

    private val postNotificationsLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            // Mesmo se negada, o listener de notificações continua funcionando
            if (prefsStore.isMonitoringEnabled() && NotificationAccessHelper.isNotificationListenerEnabled(this)) {
                NotificationAccessHelper.startMonitorService(this)
            }
            renderUi()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        prefsStore = PixPreferencesStore(this)
        retryStore = RetryQueueStore(this)
        eventsAdapter = RecentEventsAdapter()

        binding.rvRecentEvents.layoutManager = LinearLayoutManager(this)
        binding.rvRecentEvents.adapter = eventsAdapter
        binding.inputServerUrl.setText(prefsStore.getServerUrl())

        bindConnectActions()
        bindDashboardActions()

        handleDeepLinkIntent(intent)
        renderUi()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLinkIntent(intent)
        renderUi()
    }

    override fun onResume() {
        super.onResume()
        prefsStore.registerListener(prefChangeListener)

        // Se o usuário acabou de conceder a permissão de Ler Notificações, ativa automaticamente!
        val hasAccess = NotificationAccessHelper.isNotificationListenerEnabled(this)
        val paired = prefsStore.getPairingConfig() != null
        if (paired && hasAccess && prefsStore.isPendingAutoActivate()) {
            prefsStore.setPendingAutoActivate(false)
            activateMonitoringFlow()
        } else if (paired && hasAccess && prefsStore.isMonitoringEnabled()) {
            NotificationAccessHelper.requestRebindListener(this)
            NotificationAccessHelper.startMonitorService(this)
        }

        renderUi()
    }

    override fun onPause() {
        prefsStore.unregisterListener(prefChangeListener)
        stopPulseAnimation()
        super.onPause()
    }

    override fun onDestroy() {
        stopPulseAnimation()
        uiScope.cancel()
        super.onDestroy()
    }

    private fun handleDeepLinkIntent(intent: Intent?) {
        val data: Uri = intent?.data ?: return
        if (data.scheme.equals("nlpix", ignoreCase = true)) {
            handlePairingString(data.toString(), sourceLabel = "Link do painel")
        }
    }

    private fun bindConnectActions() {
        binding.btnBackToDashboard.setOnClickListener {
            forceConnectScreen = false
            renderUi()
        }

        binding.btnToggleAdvancedServer.setOnClickListener {
            val visible = binding.inputServerUrl.visibility == View.VISIBLE
            binding.inputServerUrl.visibility = if (visible) View.GONE else View.VISIBLE
        }

        binding.btnLoginConnect.setOnClickListener {
            performEmailPasswordLogin()
        }

        binding.btnScanQr.setOnClickListener {
            val options = ScanOptions().apply {
                setCaptureActivity(PortraitCaptureActivity::class.java)
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt(getString(R.string.qr_scan_prompt))
                setBeepEnabled(false)
                setBarcodeImageEnabled(false)
                setOrientationLocked(true)
            }
            qrScanLauncher.launch(options)
        }

        binding.btnPasteCode.setOnClickListener {
            openPastePairingDialog()
        }
    }

    private fun bindDashboardActions() {
        binding.btnSwitchAccount.setOnClickListener {
            forceConnectScreen = true
            binding.tvLoginError.visibility = View.GONE
            binding.layoutMfaContainer.visibility = View.GONE
            binding.inputTotpCode.setText("")
            renderUi()
        }

        binding.btnPrimaryAction.setOnClickListener {
            val hasAccess = NotificationAccessHelper.isNotificationListenerEnabled(this)
            val monitoring = prefsStore.isMonitoringEnabled()
            when {
                !hasAccess -> showNotificationPermissionPrompt()
                !monitoring -> activateMonitoringFlow()
                else -> pauseMonitoringFlow()
            }
        }

        binding.btnDisableBatteryOpt.setOnClickListener {
            try {
                startActivity(NotificationAccessHelper.buildBatteryOptimizationIntent(this))
            } catch (_: Exception) {
                Toast.makeText(
                    this,
                    "Abra as configurações do app para liberar uso de bateria em segundo plano.",
                    Toast.LENGTH_LONG,
                ).show()
            }
        }

        binding.btnTestConnection.setOnClickListener {
            runConnectionPingTest()
        }

        binding.btnMonitoredBanks.setOnClickListener {
            startActivity(Intent(this, BanksActivity::class.java))
        }

        binding.btnClearEvents.setOnClickListener {
            prefsStore.clearRecentEvents()
            renderUi()
        }
    }

    private fun performEmailPasswordLogin() {
        val email = binding.inputEmail.text?.toString()?.trim().orEmpty()
        val password = binding.inputPassword.text?.toString().orEmpty()
        val totp = binding.inputTotpCode.text?.toString()?.trim().orEmpty()
        val serverUrl = binding.inputServerUrl.text?.toString()?.trim().orEmpty()

        if (email.isEmpty() || !email.contains("@")) {
            showLoginError("Informe um e-mail válido do painel.")
            return
        }
        if (password.isEmpty()) {
            showLoginError("Informe sua senha do painel.")
            return
        }

        prefsStore.setServerUrl(serverUrl)
        setLoginLoading(true)
        binding.tvLoginError.visibility = View.GONE

        uiScope.launch {
            val result = PanelAuthClient.loginAndBootstrap(
                serverUrl = serverUrl,
                email = email,
                password = password,
                totpCode = totp.ifEmpty { null },
            )
            setLoginLoading(false)

            when (result) {
                is AuthBootstrapResult.Success -> {
                    binding.inputPassword.setText("")
                    binding.inputTotpCode.setText("")
                    binding.layoutMfaContainer.visibility = View.GONE
                    onPairingSucceeded(result.config, "Conta conectada com sucesso.")
                }

                is AuthBootstrapResult.MfaRequired -> {
                    binding.layoutMfaContainer.visibility = View.VISIBLE
                    binding.inputTotpCode.requestFocus()
                    showLoginError(result.message)
                }

                is AuthBootstrapResult.Error -> {
                    if (result.isMfaInvalid) {
                        binding.layoutMfaContainer.visibility = View.VISIBLE
                        binding.inputTotpCode.requestFocus()
                    }
                    showLoginError(result.message)
                }
            }
        }
    }

    private fun setLoginLoading(loading: Boolean) {
        binding.btnLoginConnect.isEnabled = !loading
        binding.btnScanQr.isEnabled = !loading
        binding.btnPasteCode.isEnabled = !loading
        binding.progressLogin.visibility = if (loading) View.VISIBLE else View.GONE
        binding.btnLoginConnect.text = if (loading) {
            getString(R.string.btn_login_loading)
        } else {
            getString(R.string.btn_login_connect)
        }
    }

    private fun showLoginError(message: String) {
        binding.tvLoginError.text = message
        binding.tvLoginError.visibility = View.VISIBLE
    }

    private fun openPastePairingDialog() {
        val clipboardText = readClipboardText()
        // Se a área de transferência já contém um código nlpix://pair ou webhook válido, pré-preenche
        val dialogView = LayoutInflater.from(this).inflate(R.layout.dialog_paste_pairing, null)
        val input = dialogView.findViewById<EditText>(R.id.inputPastePairing)
        if (!clipboardText.isNullOrBlank()) {
            input.setText(clipboardText)
            input.setSelection(clipboardText.length)
        }

        AlertDialog.Builder(this)
            .setTitle(R.string.paste_dialog_title)
            .setView(dialogView)
            .setNegativeButton(R.string.dialog_cancel, null)
            .setPositiveButton(R.string.paste_dialog_confirm) { _, _ ->
                val raw = input.text?.toString().orEmpty()
                handlePairingString(raw, sourceLabel = "Código colado")
            }
            .show()
    }

    private fun readClipboardText(): String? {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount <= 0) return null
        return clip.getItemAt(0)?.coerceToText(this)?.toString()?.trim()
    }

    private fun handlePairingString(raw: String, sourceLabel: String) {
        when (val parsed = PairingUriParser.parse(raw)) {
            is PairingParseResult.Success -> {
                onPairingSucceeded(parsed.config, "Pareado via $sourceLabel.")
            }

            is PairingParseResult.Error -> {
                showLoginError(parsed.message)
                Toast.makeText(this, parsed.message, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun onPairingSucceeded(config: PairingConfig, toastMessage: String) {
        prefsStore.savePairingConfig(config)
        forceConnectScreen = false
        binding.tvPingResult.visibility = View.GONE

        if (NotificationAccessHelper.isNotificationListenerEnabled(this)) {
            activateMonitoringFlow()
        }

        Toast.makeText(this, toastMessage, Toast.LENGTH_SHORT).show()
        renderUi()
    }

    private fun showNotificationPermissionPrompt() {
        AlertDialog.Builder(this)
            .setTitle(R.string.dialog_listener_title)
            .setMessage(R.string.dialog_listener_message)
            .setNegativeButton(R.string.dialog_cancel, null)
            .setPositiveButton(R.string.dialog_listener_confirm) { _, _ ->
                prefsStore.setPendingAutoActivate(true)
                try {
                    startActivity(NotificationAccessHelper.buildNotificationListenerSettingsIntent())
                } catch (_: Exception) {
                    Toast.makeText(
                        this,
                        "Abra Configurações > Acesso a notificações e ative NewLauncher PIX.",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
            .show()
    }

    private fun activateMonitoringFlow() {
        prefsStore.setMonitoringEnabled(true)
        NotificationAccessHelper.requestRebindListener(this)

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            postNotificationsLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        NotificationAccessHelper.startMonitorService(this)
        renderUi()
    }

    private fun pauseMonitoringFlow() {
        prefsStore.setMonitoringEnabled(false)
        prefsStore.setPendingAutoActivate(false)
        NotificationAccessHelper.stopMonitorService(this)
        renderUi()
    }

    private fun runConnectionPingTest() {
        val config = prefsStore.getPairingConfig() ?: return
        binding.btnTestConnection.isEnabled = false
        binding.btnTestConnection.text = getString(R.string.btn_testing_connection)
        binding.tvPingResult.visibility = View.GONE

        uiScope.launch {
            val result = PixWebhookDispatcher.sendPing(config)
            binding.btnTestConnection.isEnabled = true
            binding.btnTestConnection.text = getString(R.string.btn_test_connection)
            binding.tvPingResult.visibility = View.VISIBLE

            when (result) {
                is PingResult.Success -> {
                    val extra = if (!result.serverLabel.isNullOrBlank()) {
                        " (${result.serverLabel})"
                    } else {
                        ""
                    }
                    binding.tvPingResult.setBackgroundResource(R.drawable.bg_pill_emerald)
                    binding.tvPingResult.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.emerald_primary))
                    binding.tvPingResult.text = "Conectado! Servidor respondeu em ${result.latencyMs} ms$extra"
                }

                is PingResult.Failure -> {
                    binding.tvPingResult.setBackgroundResource(R.drawable.bg_pill_crimson)
                    binding.tvPingResult.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.crimson_error))
                    binding.tvPingResult.text = result.message
                }
            }
        }
    }

    private fun renderUi() {
        val config = prefsStore.getPairingConfig()
        val showConnect = (config == null) || forceConnectScreen

        binding.layoutConnect.visibility = if (showConnect) View.VISIBLE else View.GONE
        binding.layoutDashboard.visibility = if (showConnect) View.GONE else View.VISIBLE

        if (showConnect) {
            binding.btnBackToDashboard.visibility = if (config != null) View.VISIBLE else View.GONE
            stopPulseAnimation()
            return
        }

        val activeConfig = config!!
        binding.tvAccountLabel.text = activeConfig.label
        binding.tvAccountRoleBadge.text = activeConfig.role.badgePtBr
        if (activeConfig.role == AccountRole.MASTER) {
            binding.tvAccountRoleBadge.setBackgroundResource(R.drawable.bg_pill_indigo)
            binding.tvAccountRoleBadge.setTextColor(ContextCompat.getColor(this, R.color.indigo_master))
        } else {
            binding.tvAccountRoleBadge.setBackgroundResource(R.drawable.bg_pill_emerald)
            binding.tvAccountRoleBadge.setTextColor(ContextCompat.getColor(this, R.color.emerald_primary))
        }

        val hasNotificationAccess = NotificationAccessHelper.isNotificationListenerEnabled(this)
        val monitoringEnabled = prefsStore.isMonitoringEnabled()
        val isFullyActive = hasNotificationAccess && monitoringEnabled
        val enabledBanks = prefsStore.getEnabledBanksCount()
        val queuedCount = retryStore.count()

        if (isFullyActive) {
            binding.cardStatus.setBackgroundResource(R.drawable.bg_card_active)
            binding.viewStatusDot.setBackgroundResource(R.drawable.bg_dot_emerald)
            binding.viewStatusPulseHalo.visibility = View.VISIBLE
            startPulseAnimation()

            binding.tvStatusHeadline.text = if (enabledBanks >= 40) {
                getString(R.string.status_active_40_plus)
            } else {
                getString(R.string.status_active_count, enabledBanks)
            }

            val parts = mutableListOf<String>()
            if (prefsStore.isUniversalModeEnabled()) {
                parts.add("Modo Universal PIX ativo")
            }
            if (queuedCount > 0) {
                parts.add("$queuedCount na fila de reenvio automático")
            } else {
                parts.add("Baixa instantânea pronta")
            }
            binding.tvStatusSubtitle.text = parts.joinToString(" · ")

            binding.btnPrimaryAction.setBackgroundResource(R.drawable.bg_btn_active_pause)
            binding.btnPrimaryAction.setTextColor(ContextCompat.getColor(this, R.color.emerald_primary))
            binding.btnPrimaryAction.text = getString(R.string.cta_active_pause)
        } else {
            binding.cardStatus.setBackgroundResource(R.drawable.bg_card_warning)
            binding.viewStatusDot.setBackgroundResource(R.drawable.bg_dot_amber)
            binding.viewStatusPulseHalo.visibility = View.INVISIBLE
            stopPulseAnimation()

            binding.tvStatusHeadline.text = getString(R.string.status_inactive)
            binding.tvStatusSubtitle.text = if (!hasNotificationAccess) {
                "Falta liberar a permissão de leitura de notificações (1 toque abaixo)."
            } else {
                "Permissão concedida. Toque no botão abaixo para ativar o monitoramento."
            }

            binding.btnPrimaryAction.setBackgroundResource(R.drawable.bg_btn_emerald)
            binding.btnPrimaryAction.setTextColor(ContextCompat.getColor(this, R.color.text_on_emerald))
            binding.btnPrimaryAction.text = if (!hasNotificationAccess) {
                getString(R.string.cta_enable_listener)
            } else {
                getString(R.string.cta_activate_monitoring)
            }
        }

        val batteryExempt = NotificationAccessHelper.isIgnoringBatteryOptimizations(this)
        binding.cardBatteryOptimization.visibility = if (batteryExempt) View.GONE else View.VISIBLE

        binding.btnMonitoredBanks.text = if (enabledBanks >= 40) {
            getString(R.string.btn_monitored_banks_40_plus)
        } else {
            getString(R.string.btn_monitored_banks_count, enabledBanks)
        }

        val events = prefsStore.getRecentEvents()
        if (events.isEmpty()) {
            binding.tvEmptyEvents.visibility = View.VISIBLE
            binding.rvRecentEvents.visibility = View.GONE
            binding.btnClearEvents.visibility = View.GONE
            binding.tvEventsCount.text = ""
        } else {
            binding.tvEmptyEvents.visibility = View.GONE
            binding.rvRecentEvents.visibility = View.VISIBLE
            binding.btnClearEvents.visibility = View.VISIBLE
            binding.tvEventsCount.text = "${events.size} recentes"
            eventsAdapter.submitList(events)
        }
    }

    private fun startPulseAnimation() {
        if (pulseAnimator?.isRunning == true) return
        val scaleX = ObjectAnimator.ofFloat(binding.viewStatusPulseHalo, View.SCALE_X, 0.7f, 1.45f).apply {
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.RESTART
        }
        val scaleY = ObjectAnimator.ofFloat(binding.viewStatusPulseHalo, View.SCALE_Y, 0.7f, 1.45f).apply {
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.RESTART
        }
        val alpha = ObjectAnimator.ofFloat(binding.viewStatusPulseHalo, View.ALPHA, 0.85f, 0.0f).apply {
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.RESTART
        }
        pulseAnimator = AnimatorSet().apply {
            duration = 1400L
            playTogether(scaleX, scaleY, alpha)
            start()
        }
    }

    private fun stopPulseAnimation() {
        pulseAnimator?.cancel()
        pulseAnimator = null
    }
}
