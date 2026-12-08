package com.newlauncher.firevpn

import android.app.Activity
import android.net.VpnService
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.newlauncher.firevpn.core.FireVpnActivationCodeValidator
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnStatusKind
import com.newlauncher.firevpn.core.FireVpnStatusTone
import com.newlauncher.firevpn.core.FireVpnUiState
import com.newlauncher.firevpn.databinding.ActivityFireVpnBinding
import com.newlauncher.firevpn.service.FireVpnGuardianService
import com.newlauncher.firevpn.service.FireVpnRuntime
import com.newlauncher.firevpn.ui.FireVpnDetailsDialog
import com.newlauncher.firevpn.ui.FireVpnFocusHelper
import com.newlauncher.firevpn.ui.FireVpnQrRenderer
import kotlinx.coroutines.launch

/**
 * Tela única Leanback D-Pad do `NewLauncher Fire VPN v1.0.0`.
 *
 * - NÃO é launcher HOME: apertar Voltar sai normalmente para a tela da Amazon Fire TV.
 * - Alterna entre Ativação por código de 6 dígitos (child 0) e Dashboard 24h (child 1).
 * - Solicita consentimento VPN (`VpnService.prepare()`) apenas 1 vez após ativação ou ação explícita.
 */
class FireVpnActivity : AppCompatActivity() {

    private lateinit var binding: ActivityFireVpnBinding
    private lateinit var runtime: FireVpnRuntime

    private var activationInFlight = false
    private var lastSubmittedSixDigitCode = ""
    private var lastDisplayedScreen = -1

    private val vpnConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK || runtime.hasVpnPermission()) {
            showQuickFeedback("Permissão VPN concedida! Guarda 24h ativada em segundo plano.")
            runtime.onVpnPermissionGranted()
        } else {
            showQuickFeedback("Permissão VPN cancelada. Aperte em Permitir Conexão VPN para ativar a proteção.")
            runtime.publishUiState()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityFireVpnBinding.inflate(layoutInflater)
        setContentView(binding.root)

        runtime = FireVpnRuntime.getInstance(applicationContext)

        setupActivationView()
        setupDashboardView()

        lifecycleScope.launch {
            runtime.uiState.collect { state ->
                renderUiState(state)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        runtime.refreshCapabilities()
        runtime.publishUiState()
        if (runtime.store.isEnrolled()) {
            runtime.syncConfigNow(applyRemoteMode = true)
            if (runtime.canKeepGuardianServiceAlive()) {
                FireVpnGuardianService.startIfEligible(applicationContext, "ACTIVITY_RESUME")
            }
        }
    }

    private fun setupActivationView() {
        val act = binding.viewActivation
        FireVpnFocusHelper.attach(act.btnActivateCode)

        runCatching {
            act.ivActivationQr.setImageBitmap(FireVpnQrRenderer.render("https://nossacidade.site/firevpn", 260))
        }

        act.etActivationCode.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val digits = s?.toString().orEmpty().filter { it.isDigit() }
                if (digits.length == 6 && !activationInFlight && digits != lastSubmittedSixDigitCode) {
                    lastSubmittedSixDigitCode = digits
                    submitActivationCode(digits)
                } else if (digits.length < 6) {
                    lastSubmittedSixDigitCode = ""
                }
            }
        })

        act.etActivationCode.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                submitActivationCode(act.etActivationCode.text?.toString().orEmpty())
                true
            } else {
                false
            }
        }

        act.btnActivateCode.setOnClickListener {
            submitActivationCode(act.etActivationCode.text?.toString().orEmpty())
        }
    }

    private fun submitActivationCode(rawCode: String) {
        if (activationInFlight) return
        val act = binding.viewActivation
        val normalized = FireVpnActivationCodeValidator.normalize(rawCode)
        if (!FireVpnActivationCodeValidator.isAcceptedActivationInput(normalized)) {
            act.tvActivationFeedback.visibility = View.VISIBLE
            act.tvActivationFeedback.setTextColor(ContextCompat.getColor(this, R.color.amber_bright))
            act.tvActivationFeedback.text = "Digite os 6 dígitos do código de ativação enviado pelo seu revendedor."
            return
        }

        activationInFlight = true
        act.btnActivateCode.isEnabled = false
        act.pbActivation.visibility = View.VISIBLE
        act.tvActivationFeedback.visibility = View.VISIBLE
        act.tvActivationFeedback.setTextColor(ContextCompat.getColor(this, R.color.cyan_bright))
        act.tvActivationFeedback.text = getString(R.string.activation_loading)

        runtime.activateWithCode(normalized) { outcome ->
            runOnUiThread {
                activationInFlight = false
                act.btnActivateCode.isEnabled = true
                act.pbActivation.visibility = View.GONE
                if (outcome.success) {
                    act.etActivationCode.setText("")
                    act.tvActivationFeedback.visibility = View.INVISIBLE
                    requestVpnConsentIfNeeded()
                } else {
                    lastSubmittedSixDigitCode = ""
                    act.tvActivationFeedback.visibility = View.VISIBLE
                    act.tvActivationFeedback.setTextColor(ContextCompat.getColor(this, R.color.red_bright))
                    act.tvActivationFeedback.text = outcome.message
                    act.etActivationCode.requestFocus()
                }
            }
        }
    }

    private fun setupDashboardView() {
        val dash = binding.viewDashboard
        FireVpnFocusHelper.attach(dash.btnPrimaryProtection)
        FireVpnFocusHelper.attach(dash.cardModeAuto)
        FireVpnFocusHelper.attach(dash.cardModeFixed)
        FireVpnFocusHelper.attach(dash.rowSwitchBoot)
        FireVpnFocusHelper.attach(dash.rowSwitchDns)
        FireVpnFocusHelper.attach(dash.btnOpenTvApp)
        FireVpnFocusHelper.attach(dash.btnTestBlockNow)
        FireVpnFocusHelper.attach(dash.btnDetailsUnlink)

        dash.btnPrimaryProtection.setOnClickListener {
            val state = runtime.uiState.value
            when (state.statusPresentation.kind) {
                FireVpnStatusKind.LICENSE_EXPIRED -> {
                    showQuickFeedback("Verificando renovação da licença no servidor...")
                    runtime.syncConfigNow(applyRemoteMode = true) { ok, msg ->
                        runOnUiThread {
                            showQuickFeedback(if (ok) "Licença sincronizada!" else msg)
                        }
                    }
                }
                FireVpnStatusKind.PERMISSION_REQUIRED -> requestVpnConsentIfNeeded()
                FireVpnStatusKind.PAUSED -> {
                    if (!runtime.hasVpnPermission()) {
                        requestVpnConsentIfNeeded()
                    } else {
                        runtime.setProtectionEnabled(true)
                        showQuickFeedback("Proteção 24h ativada!")
                    }
                }
                FireVpnStatusKind.UNSUPPORTED_DEVICE -> Unit
                else -> {
                    runtime.setProtectionEnabled(false)
                    showQuickFeedback("Proteção pausada. Você pode reativar quando quiser.")
                }
            }
        }

        dash.cardModeAuto.setOnClickListener {
            runtime.setVpnMode(FireVpnMode.AUTO_ON_BLOCK)
            showQuickFeedback("Modo Automático ativado: VPN liga somente quando a operadora bloquear.")
        }

        dash.cardModeFixed.setOnClickListener {
            if (!runtime.hasVpnPermission()) {
                runtime.setVpnMode(FireVpnMode.FIXED_24H)
                requestVpnConsentIfNeeded()
            } else {
                runtime.setVpnMode(FireVpnMode.FIXED_24H)
                showQuickFeedback("Modo Fixo 24h (Turbo) ativado exclusivamente para o App de TV.")
            }
        }

        dash.rowSwitchBoot.setOnClickListener {
            val next = !runtime.store.isAutoStartOnBoot()
            runtime.setAutoStartOnBoot(next)
            showQuickFeedback(
                if (next) "Guarda 24h iniciará automaticamente ao ligar o Fire Stick."
                else "Início automático no boot desativado."
            )
        }

        dash.rowSwitchDns.setOnClickListener {
            val next = !runtime.store.isDnsShieldEnabled()
            runtime.setDnsShieldEnabled(next)
            showQuickFeedback(
                if (next) "Escudo DNS Anti-Anúncio ligado."
                else "Escudo DNS Anti-Anúncio desligado."
            )
        }

        dash.btnOpenTvApp.setOnClickListener {
            val state = runtime.uiState.value
            if (state.tvAppInstalled) {
                val ok = runtime.openTvApp()
                if (!ok) showQuickFeedback("Não foi possível abrir ${state.tvAppDisplayName}.")
            } else if (state.canInstallTvApp) {
                showQuickFeedback("Baixando ${state.tvAppDisplayName} fora da VPN...")
                runtime.installPrimaryTvApp(
                    onProgress = { msg -> runOnUiThread { showQuickFeedback(msg) } },
                    onDone = { _, msg -> runOnUiThread { showQuickFeedback(msg) } }
                )
            } else {
                showQuickFeedback("${state.tvAppDisplayName} não está instalado neste Fire Stick.")
            }
        }

        dash.btnTestBlockNow.setOnClickListener {
            showQuickFeedback("Testando DNS vs DoH e rota direta...")
            runtime.runManualBlockTest { resultMsg ->
                runOnUiThread { showQuickFeedback(resultMsg) }
            }
        }

        dash.btnDetailsUnlink.setOnClickListener {
            FireVpnDetailsDialog.show(this, runtime) {
                showQuickFeedback("Dispositivo desvinculado.")
            }
        }
    }

    private fun requestVpnConsentIfNeeded() {
        val prepIntent = runCatching { VpnService.prepare(this) }.getOrNull()
        if (prepIntent != null) {
            runCatching { vpnConsentLauncher.launch(prepIntent) }
                .onFailure {
                    showQuickFeedback("Este dispositivo não suporta diálogo de permissão VPN.")
                }
        } else {
            runtime.onVpnPermissionGranted()
        }
    }

    private fun renderUiState(state: FireVpnUiState) {
        val targetChild = if (state.enrolled) 1 else 0
        if (binding.viewFlipper.displayedChild != targetChild) {
            binding.viewFlipper.displayedChild = targetChild
        }
        if (lastDisplayedScreen != targetChild) {
            lastDisplayedScreen = targetChild
            if (targetChild == 0) {
                binding.viewActivation.etActivationCode.post {
                    binding.viewActivation.etActivationCode.requestFocus()
                }
            } else {
                binding.viewDashboard.btnPrimaryProtection.post {
                    binding.viewDashboard.btnPrimaryProtection.requestFocus()
                }
            }
        }

        if (!state.enrolled) return

        val dash = binding.viewDashboard
        dash.tvBrandName.text = state.displayBrand
        dash.tvVersionPill.text = "v${BuildConfig.VERSION_NAME}"
        dash.tvNetworkPill.text = "Rede: ${state.networkLabel}"
        dash.tvNetworkPill.setTextColor(
            ContextCompat.getColor(this, if (state.networkOnline) R.color.cyan_bright else R.color.red_bright)
        )

        dash.tvLicensePill.text = when {
            state.locked -> "Licença: Bloqueada"
            state.licenseValid -> "Licença: Ativa"
            else -> "Licença: Vencida"
        }
        dash.tvLicensePill.setTextColor(
            ContextCompat.getColor(this, if (state.licenseValid && !state.locked) R.color.emerald_bright else R.color.red_bright)
        )

        if (state.supportBannerMessage.isNotBlank()) {
            dash.tvSupportBanner.visibility = View.VISIBLE
            dash.tvSupportBanner.text = state.supportBannerMessage
        } else {
            dash.tvSupportBanner.visibility = View.GONE
        }

        val pres = state.statusPresentation
        dash.tvHeroModeBadge.text = pres.modeBadge
        dash.tvHeroStatusTitle.text = pres.title
        dash.tvHeroStatusDesc.text = if (state.locked && state.lockMessage.isNotBlank()) {
            state.lockMessage
        } else {
            pres.description
        }

        val heroBgRes = when (pres.tone) {
            FireVpnStatusTone.DIRECT_OK -> R.drawable.bg_card_status_direct
            FireVpnStatusTone.VPN_ACTIVE -> R.drawable.bg_card_status_vpn
            FireVpnStatusTone.PAUSED_OR_WARN -> R.drawable.bg_card_status_paused
            FireVpnStatusTone.ERROR_OR_EXPIRED -> R.drawable.bg_card_status_expired
        }
        dash.cardHeroStatus.setBackgroundResource(heroBgRes)

        dash.tvHeroTelemetry.text = when {
            state.busyActionMessage.isNotBlank() -> state.busyActionMessage
            state.engineSnapshot?.vpnActive == true -> {
                val srv = state.activeServerName.ifBlank { "BR São Paulo" }
                val dns = if (state.dnsShieldActive) " · Escudo DNS ativo" else ""
                "Servidor: $srv$dns"
            }
            state.lastProbeSnapshot != null -> "Último teste: ${state.lastProbeSnapshot.evidenceCode}"
            else -> "Rota direta sem consumo de VPN"
        }

        dash.btnPrimaryProtection.text = pres.primaryButtonLabel
        dash.btnPrimaryProtection.isEnabled = pres.primaryButtonEnabled

        val isFixed = state.mode == FireVpnMode.FIXED_24H
        dash.cardModeAuto.isSelected = !isFixed
        dash.cardModeFixed.isSelected = isFixed
        dash.tvModeAutoBadge.visibility = if (!isFixed) View.VISIBLE else View.INVISIBLE
        dash.tvModeFixedBadge.visibility = if (isFixed) View.VISIBLE else View.INVISIBLE

        val appsText = if (state.authorizedApps.isNotEmpty()) {
            state.authorizedApps.joinToString(" · ") { it.displayName.ifBlank { it.packageName } }
        } else {
            state.tvAppDisplayName
        }
        val installSuffix = if (state.tvAppInstalled) " (Instalado)" else " (Não instalado)"
        dash.tvProtectedAppsSummary.text = appsText + installSuffix

        dash.btnOpenTvApp.text = if (state.tvAppInstalled || !state.canInstallTvApp) {
            getString(R.string.btn_open_tv_app)
        } else {
            getString(R.string.btn_install_tv_app)
        }

        updateSwitchBadge(dash.tvBootSwitchState, state.autoStartOnBoot)
        updateSwitchBadge(dash.tvDnsSwitchState, state.dnsShieldEnabled)
    }

    private fun updateSwitchBadge(view: android.widget.TextView, enabled: Boolean) {
        view.text = if (enabled) "LIGADO" else "DESLIGADO"
        view.setBackgroundResource(if (enabled) R.drawable.bg_chip_tv else R.drawable.bg_pill_hud)
        view.setTextColor(
            ContextCompat.getColor(this, if (enabled) R.color.emerald_bright else R.color.text_muted)
        )
    }

    private fun showQuickFeedback(message: String) {
        val tv = binding.viewDashboard.tvQuickActionFeedback
        tv.visibility = View.VISIBLE
        tv.text = message
    }
}
