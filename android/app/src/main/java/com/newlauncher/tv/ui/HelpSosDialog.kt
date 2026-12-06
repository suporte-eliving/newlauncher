package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import com.newlauncher.tv.R
import com.newlauncher.tv.accessibility.TvVoiceGuide
import com.newlauncher.tv.core.PhoneAndQrHelper
import com.newlauncher.tv.databinding.DialogHelpSosBinding
import com.newlauncher.tv.shield.AndroidTvAutoRepairGateway
import com.newlauncher.tv.shield.AutoRepairOutcomeType
import com.newlauncher.tv.shield.AutoRepairReport
import com.newlauncher.tv.shield.AutoRepairStepResult
import com.newlauncher.tv.shield.TvAutoRepairEngine
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.system.SystemSettingsNavigator

/**
 * Modal SOS ("Preciso de Ajuda") com Auto-Conserto automático de ~5 segundos (NewLauncher v5.1.0):
 * 1. Abre rodando imediatamente o [TvAutoRepairEngine] com checklist ao vivo e Guia Falado PT-BR;
 * 2. Exibe diagnóstico claro e 2 botões grandes: "Abrir TV Agora" (ou "Abrir Wi-Fi"/"Ligar Modo Turbo")
 *    e "Ainda não resolveu — Chamar Suporte";
 * 3. Ao chamar suporte, coleta Raio-X rápido (sem speedtest), ativa `runtime.activateSosFastPoll(300_000L)`
 *    e envia `POST /api/v1/device/help-request` via rede física direta (`NOT_VPN`).
 */
class HelpSosDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val voiceGuide: TvVoiceGuide? = null,
    private val onOpenTvNow: () -> Unit,
    private val onRequestEnableVpnTurbo: (tvPackage: String) -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogHelpSosBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())
    private val repairEngine = TvAutoRepairEngine(AndroidTvAutoRepairGateway(context, runtime))

    private var lastReport: AutoRepairReport? = null
    private var supportRequestSent: Boolean = false
    private var sendingSupportRequest: Boolean = false

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.76f).toInt().coerceAtLeast(680)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        listOf(
            binding.btnSosClose,
            binding.btnSosCallSupport,
            binding.btnSosPrimaryAction
        ).forEach { btn ->
            FocusHelper.attachFocusScale(btn, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
            FocusHelper.attachPressFeedback(btn)
        }

        binding.btnSosClose.setOnClickListener {
            voiceGuide?.stop()
            dismiss()
        }

        binding.btnSosPrimaryAction.setOnClickListener {
            val report = lastReport
            voiceGuide?.stop()
            when {
                report?.outcome == AutoRepairOutcomeType.NO_INTERNET -> {
                    dismiss()
                    SystemSettingsNavigator.openWifiSettings(context)
                }
                report?.outcome == AutoRepairOutcomeType.ISP_BLOCK_NEEDS_CONSENT &&
                    !supportRequestSent &&
                    report.tvPackage.isNotBlank() -> {
                    dismiss()
                    onRequestEnableVpnTurbo(report.tvPackage)
                }
                else -> {
                    dismiss()
                    onOpenTvNow()
                }
            }
        }

        binding.btnSosCallSupport.setOnClickListener {
            if (supportRequestSent) {
                voiceGuide?.stop()
                dismiss()
            } else {
                sendSupportHelpRequestAsync()
            }
        }

        setOnCancelListener {
            voiceGuide?.stop()
        }

        setOnDismissListener {
            mainHandler.removeCallbacksAndMessages(null)
        }

        setOnShowListener {
            binding.root.post {
                FocusHelper.animateDialogEnter(binding.root)
                startAutoRepairAsync()
            }
        }
    }

    private fun startAutoRepairAsync() {
        binding.tvSosTitle.text = "Verificando e consertando sua TV..."
        binding.tvSosSubtitle.text =
            "Aguarde 5 segundos enquanto conferimos memória, cache e conexão sem apagar seu login."
        binding.pbSosProgress.visibility = View.VISIBLE
        binding.pbSosProgress.progress = 15
        binding.boxSosActions.visibility = View.GONE
        binding.tvSosSupportConfirmation.visibility = View.GONE

        voiceGuide?.speak(TvVoiceGuide.Scripts.SOS_START)

        runtime.telemetryExecutor.execute {
            val report = repairEngine.runAutoRepair(
                stepDelayMs = TvAutoRepairEngine.DEFAULT_STEP_DELAY_MS
            ) { stepIndex, _, label, completedStep ->
                mainHandler.post {
                    if (!isShowing) return@post
                    updateChecklistProgress(stepIndex, label, completedStep)
                }
            }

            mainHandler.post {
                if (!isShowing) return@post
                lastReport = report
                renderAutoRepairCompleted(report)
            }
        }
    }

    private fun updateChecklistProgress(
        stepIndex: Int,
        label: String,
        completedStep: AutoRepairStepResult?
    ) {
        val textPrimary = ContextCompat.getColor(context, R.color.text_primary)
        val textOk = ContextCompat.getColor(context, R.color.emerald_bright)
        val textWarn = ContextCompat.getColor(context, R.color.amber_bright)

        val progress = when {
            stepIndex == 1 && completedStep == null -> 20
            stepIndex == 1 -> 38
            stepIndex == 2 && completedStep == null -> 55
            stepIndex == 2 -> 72
            stepIndex >= 3 && completedStep == null -> 85
            else -> 100
        }
        binding.pbSosProgress.progress = progress

        val targetView = when (stepIndex) {
            1 -> binding.tvSosStep1
            2 -> binding.tvSosStep2
            else -> binding.tvSosStep3
        }
        if (completedStep == null) {
            targetView.text = "… Etapa $stepIndex: $label"
            targetView.setTextColor(textPrimary)
        } else {
            val prefix = if (completedStep.ok) "✓" else "!"
            targetView.text = "$prefix ${completedStep.label}: ${completedStep.detail}"
            targetView.setTextColor(if (completedStep.ok) textOk else textWarn)
        }
    }

    private fun renderAutoRepairCompleted(report: AutoRepairReport) {
        binding.pbSosProgress.progress = 100
        binding.tvSosTitle.text = report.headline
        binding.tvSosSubtitle.text = report.detailMessage
        binding.boxSosActions.visibility = View.VISIBLE
        binding.btnSosCallSupport.isEnabled = true

        when (report.outcome) {
            AutoRepairOutcomeType.ISP_BLOCK_TURBO_ENABLED -> {
                binding.tvSosBadge.setBackgroundResource(R.drawable.bg_header_pill_online)
                binding.tvSosBadge.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                binding.tvSosBadge.text = "MODO TURBO ATIVADO"
                binding.btnSosPrimaryAction.text = "Abrir TV Agora"
                binding.btnSosCallSupport.text = "Ainda não resolveu — Chamar Suporte"
                voiceGuide?.speak(TvVoiceGuide.Scripts.SOS_FIXED_TURBO)
            }
            AutoRepairOutcomeType.OPTIMIZED_OK -> {
                binding.tvSosBadge.setBackgroundResource(R.drawable.bg_header_pill_online)
                binding.tvSosBadge.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                binding.tvSosBadge.text = "TV OTIMIZADA"
                binding.btnSosPrimaryAction.text = "Abrir TV Agora"
                binding.btnSosCallSupport.text = "Ainda não resolveu — Chamar Suporte"
                voiceGuide?.speak(TvVoiceGuide.Scripts.SOS_FIXED_OPTIMIZED)
            }
            AutoRepairOutcomeType.ISP_BLOCK_NEEDS_CONSENT -> {
                binding.btnSosPrimaryAction.text = "Ligar Modo Turbo"
                binding.btnSosCallSupport.text = "Ainda não resolveu — Chamar Suporte"
                voiceGuide?.speak(report.headline)
            }
            AutoRepairOutcomeType.NO_INTERNET -> {
                binding.tvSosBadge.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.tvSosBadge.setTextColor(ContextCompat.getColor(context, R.color.red_bright))
                binding.tvSosBadge.text = "SEM INTERNET"
                binding.btnSosPrimaryAction.text = "Abrir Wi-Fi"
                binding.btnSosCallSupport.text = "Tentar Chamar Suporte"
                voiceGuide?.speak(report.headline)
            }
            AutoRepairOutcomeType.TV_APP_MISSING -> {
                binding.btnSosPrimaryAction.text = "Abrir TV Agora"
                binding.btnSosCallSupport.text = "Chamar Suporte Agora"
                voiceGuide?.speak(report.headline)
            }
        }

        if (report.resolved) {
            binding.btnSosPrimaryAction.post { binding.btnSosPrimaryAction.requestFocus() }
        } else {
            binding.btnSosCallSupport.post { binding.btnSosCallSupport.requestFocus() }
        }
    }

    private fun sendSupportHelpRequestAsync() {
        if (sendingSupportRequest || supportRequestSent) return
        sendingSupportRequest = true
        binding.btnSosCallSupport.isEnabled = false
        binding.btnSosCallSupport.text = "Enviando alerta ao suporte..."
        binding.tvSosSupportConfirmation.visibility = View.VISIBLE
        binding.tvSosSupportConfirmation.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
        binding.tvSosSupportConfirmation.text = "Coletando Raio-X rápido e avisando seu revendedor..."

        val report = lastReport
        runtime.telemetryExecutor.execute {
            val tvPkg = report?.tvPackage?.takeIf { it.isNotBlank() }
                ?: runtime.profileFlow.value.tvAppPackage
            val fallbackPkg = runtime.commercialV3Flow.value.primaryTvAppDownload?.packageName.orEmpty()
            val diagPayload = runCatching {
                runtime.diagnosticsCollector.collectDiagnosticsPayload(
                    snapshot = runtime.engine.snapshotFlow.value,
                    tvAppPackage = tvPkg,
                    fallbackPrimaryDownloadPackage = fallbackPkg,
                    includeSpeedtest = false,
                    triggeredBy = "SOS_HELP_REQUEST"
                )
            }.getOrNull()

            // Acelera heartbeat para 5s durante 5 minutos (300s) para resposta imediata do suporte!
            runCatching { runtime.activateSosFastPoll(300_000L) }

            val reason = report?.let {
                "SOS na TV (${it.outcome.name}): ${it.headline}"
            } ?: "Cliente acionou Preciso de Ajuda na TV"

            val outcome = runtime.apiClient.sendHelpRequest(
                reason = reason,
                autoRepairAttempted = report != null,
                autoRepairResolved = report?.resolved == true,
                autoRepairSteps = report?.steps?.map { it.toJson() }.orEmpty(),
                diagnosticsReport = diagPayload
            )

            mainHandler.post {
                sendingSupportRequest = false
                if (!isShowing) return@post

                if (outcome.ok) {
                    supportRequestSent = true
                    val rawWa = runtime.profileFlow.value.supportContact
                    val waFormatted = if (PhoneAndQrHelper.hasRealWhatsapp(rawWa)) {
                        PhoneAndQrHelper.formatBrazilianPhone(rawWa)
                    } else {
                        ""
                    }
                    val confirmText = buildString {
                        append("Pedido enviado! Fique nesta tela que seu suporte já recebeu o alerta.")
                        if (waFormatted.isNotBlank()) {
                            append("\nWhatsApp do suporte: ").append(waFormatted)
                        }
                    }
                    binding.tvSosBadge.setBackgroundResource(R.drawable.bg_header_pill_online)
                    binding.tvSosBadge.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                    binding.tvSosBadge.text = "SUPORTE AVISADO"
                    binding.tvSosTitle.text = "Pedido enviado ao suporte!"
                    binding.tvSosSubtitle.text =
                        "Mantenha a TV ligada nesta tela. O suporte pode otimizar ou pedir para ver sua tela em instantes."
                    binding.tvSosSupportConfirmation.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                    binding.tvSosSupportConfirmation.text = confirmText
                    binding.tvSosSupportConfirmation.visibility = View.VISIBLE

                    binding.btnSosCallSupport.isEnabled = true
                    binding.btnSosCallSupport.text = "Fechar"
                    binding.btnSosPrimaryAction.text = "Abrir TV Agora"
                    binding.btnSosPrimaryAction.post { binding.btnSosPrimaryAction.requestFocus() }

                    voiceGuide?.speak(TvVoiceGuide.Scripts.SOS_SUPPORT_SENT)
                } else {
                    binding.tvSosSupportConfirmation.setTextColor(ContextCompat.getColor(context, R.color.red_bright))
                    binding.tvSosSupportConfirmation.text =
                        "${outcome.supportMessage} Você pode abrir o Wi-Fi ou tentar novamente."
                    binding.tvSosSupportConfirmation.visibility = View.VISIBLE
                    binding.btnSosCallSupport.isEnabled = true
                    binding.btnSosCallSupport.text = "Tentar Novamente"
                    binding.btnSosPrimaryAction.text = "Abrir Wi-Fi"
                    binding.btnSosCallSupport.post { binding.btnSosCallSupport.requestFocus() }
                }
            }
        }
    }
}
