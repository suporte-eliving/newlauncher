package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.newlauncher.tv.R
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.accessibility.TvVoiceGuide
import com.newlauncher.tv.core.WelcomeWizardPolicy
import com.newlauncher.tv.core.WelcomeWizardStep
import com.newlauncher.tv.databinding.DialogWelcomeWizardBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime
import java.util.Locale

/**
 * Assistente de Boas-Vindas em 3 passos (Obsidian Glass, 100% D-Pad, Guia Falado PT-BR):
 * - Passo 1: Blindagem Automática (Acessibilidade) — avança sozinho ao retornar conectado;
 * - Passo 2: 1ª Limpeza Automática (RAM + APKs vencidos + limpeza segura);
 * - Passo 3: Tudo Pronto ("Abrir Minha TV Agora" / "Ficar na Tela Inicial").
 * - Botão "Pular" sempre acessível grava `welcome_wizard_completed = true` definitivamente.
 */
class WelcomeWizardDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val voiceGuide: TvVoiceGuide? = null,
    private val onOpenTvNow: () -> Unit,
    private val onFinishedOrSkipped: () -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogWelcomeWizardBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())

    private var currentStep: WelcomeWizardStep = WelcomeWizardStep.STEP_1_SHIELD
    private var isCleaning: Boolean = false
    private var shieldActivatedDuringWizard: Boolean = false
    private var cleanSummaryLine: String = "Memória liberada e arquivos temporários limpos."
    private var actionTaken: Boolean = false

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(false)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.74f).toInt().coerceAtLeast(680)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        listOf(
            binding.btnWelcomeSkip,
            binding.btnWelcomeStep1Next,
            binding.btnWelcomeApi33Details,
            binding.btnWelcomeActivateNow,
            binding.btnWelcomeCleanNow,
            binding.btnWelcomeStayHome,
            binding.btnWelcomeOpenTv
        ).forEach { btn ->
            FocusHelper.attachFocusScale(btn, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
            FocusHelper.attachPressFeedback(btn)
        }

        binding.btnWelcomeSkip.setOnClickListener {
            actionTaken = true
            runtime.store.setWelcomeWizardCompleted(true)
            voiceGuide?.stop()
            dismiss()
            onFinishedOrSkipped()
        }

        binding.btnWelcomeActivateNow.setOnClickListener {
            // NÃO para a fala aqui para que o cliente continue ouvindo a orientação na tela do Android
            voiceGuide?.speak(TvVoiceGuide.Scripts.ACCESSIBILITY_GO_SETTINGS)
            val opened = NewLauncherAccessibilityService.openAccessibilitySettings(context)
            if (opened) {
                Toast.makeText(
                    context,
                    "Procure \"Blindagem e Suporte NewLauncher\" e aperte OK duas vezes.",
                    Toast.LENGTH_LONG
                ).show()
            } else {
                Toast.makeText(
                    context,
                    "Menu de Acessibilidade indisponível nesta TV Box. Avançando para a limpeza.",
                    Toast.LENGTH_LONG
                ).show()
                renderStep(WelcomeWizardStep.STEP_2_CLEAN, speak = true)
            }
        }

        binding.btnWelcomeApi33Details.setOnClickListener {
            voiceGuide?.speak(TvVoiceGuide.Scripts.ACCESSIBILITY_API33_DETAILS)
            val opened = NewLauncherAccessibilityService.openAppDetailsSettings(context)
            if (opened) {
                Toast.makeText(
                    context,
                    "Abra o menu ⋮ no topo e toque em \"Permitir configurações restritas\".",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        binding.btnWelcomeStep1Next.setOnClickListener {
            renderStep(WelcomeWizardStep.STEP_2_CLEAN, speak = true)
        }

        binding.btnWelcomeCleanNow.setOnClickListener {
            runFirstCleanAsync()
        }

        binding.btnWelcomeOpenTv.setOnClickListener {
            actionTaken = true
            runtime.store.setWelcomeWizardCompleted(true)
            voiceGuide?.stop()
            dismiss()
            onOpenTvNow()
        }

        binding.btnWelcomeStayHome.setOnClickListener {
            actionTaken = true
            runtime.store.setWelcomeWizardCompleted(true)
            voiceGuide?.stop()
            dismiss()
            onFinishedOrSkipped()
        }

        setOnCancelListener {
            voiceGuide?.stop()
            if (!actionTaken) {
                actionTaken = true
                onFinishedOrSkipped()
            }
        }

        setOnDismissListener {
            mainHandler.removeCallbacksAndMessages(null)
        }

        setOnShowListener {
            binding.root.post {
                FocusHelper.animateDialogEnter(binding.root)
                renderStep(WelcomeWizardStep.STEP_1_SHIELD, speak = true)
            }
        }
    }

    /**
     * Chamado quando a `NewLauncherActivity` volta em `onResume()` ou quando
     * `runtime.accessibilityEnabledFlow` muda para `true`: avança automaticamente
     * do Passo 1 para o Passo 2 assim que a Acessibilidade conectar.
     */
    fun onHostActivityResumed() {
        if (!isShowing) return
        val accEnabled = runtime.refreshAccessibilityState()
        val next = WelcomeWizardPolicy.nextStepAfterAccessibilityReturn(currentStep, accEnabled)
        if (next != currentStep) {
            shieldActivatedDuringWizard = true
            Toast.makeText(
                context,
                "Proteção automática ativada com sucesso!",
                Toast.LENGTH_SHORT
            ).show()
            renderStep(next, speak = true)
        }
    }

    private fun renderStep(step: WelcomeWizardStep, speak: Boolean) {
        currentStep = step
        updateStepPills(step)

        when (step) {
            WelcomeWizardStep.STEP_1_SHIELD -> {
                val showApi33 = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                binding.tvWelcomeTitle.text = "Passo 1: Ligar Proteção Automática"
                binding.tvWelcomeSubtitle.text =
                    "Proteja sua TV contra apps invasivos e libere limpeza e ajuda do suporte sem complicação."
                binding.tvWelcomeStatusLine.text =
                    "Aperte OK em \"Ativar Agora\", encontre \"Blindagem e Suporte NewLauncher\" e ligue a chave."
                binding.pbWelcomeClean.visibility = View.GONE
                binding.tvWelcomeApi33Note.visibility = if (showApi33) View.VISIBLE else View.GONE
                binding.btnWelcomeApi33Details.visibility = if (showApi33) View.VISIBLE else View.GONE

                binding.boxWelcomeStep1Actions.visibility = View.VISIBLE
                binding.boxWelcomeStep2Actions.visibility = View.GONE
                binding.boxWelcomeStep3Actions.visibility = View.GONE
                binding.btnWelcomeSkip.visibility = View.VISIBLE

                binding.btnWelcomeActivateNow.post { binding.btnWelcomeActivateNow.requestFocus() }
                if (speak) {
                    voiceGuide?.speak(TvVoiceGuide.Scripts.WELCOME_STEP_1)
                }
            }

            WelcomeWizardStep.STEP_2_CLEAN -> {
                binding.tvWelcomeTitle.text = "Passo 2: 1ª Limpeza Automática"
                binding.tvWelcomeSubtitle.text =
                    "Vamos liberar memória RAM e apagar arquivos temporários velhos para sua TV abrir mais rápido."
                binding.tvWelcomeStatusLine.text = if (shieldActivatedDuringWizard) {
                    "Proteção automática ligada! Agora aperte OK em \"Limpar Agora\"."
                } else {
                    "Aperte OK em \"Limpar Agora\" para deixar sua TV mais leve em poucos segundos."
                }
                binding.pbWelcomeClean.visibility = View.VISIBLE
                binding.pbWelcomeClean.progress = 0
                binding.tvWelcomeApi33Note.visibility = View.GONE

                binding.boxWelcomeStep1Actions.visibility = View.GONE
                binding.boxWelcomeStep2Actions.visibility = View.VISIBLE
                binding.boxWelcomeStep3Actions.visibility = View.GONE
                binding.btnWelcomeSkip.visibility = View.VISIBLE
                binding.btnWelcomeCleanNow.isEnabled = true
                binding.btnWelcomeCleanNow.text = "Limpar Agora"

                binding.btnWelcomeCleanNow.post { binding.btnWelcomeCleanNow.requestFocus() }
                if (speak) {
                    voiceGuide?.speak(TvVoiceGuide.Scripts.WELCOME_STEP_2)
                }
            }

            WelcomeWizardStep.STEP_3_READY -> {
                runtime.store.setWelcomeWizardCompleted(true)
                val accActive = shieldActivatedDuringWizard ||
                    NewLauncherAccessibilityService.isAccessibilityServiceEnabled(context)
                val shieldLine = if (accActive) {
                    "✓ Proteção automática ativada"
                } else {
                    "✓ Modo seguro básico ativo (você pode ligar a proteção quando quiser)"
                }
                binding.tvWelcomeTitle.text = "Tudo Pronto para Assistir!"
                binding.tvWelcomeSubtitle.text =
                    "Sua TV foi preparada com segurança. Aproveite seus canais, filmes e séries."
                binding.tvWelcomeStatusLine.text =
                    "$shieldLine\n✓ $cleanSummaryLine\n✓ TV pronta para abrir com 1 clique"
                binding.pbWelcomeClean.visibility = View.GONE
                binding.tvWelcomeApi33Note.visibility = View.GONE

                binding.boxWelcomeStep1Actions.visibility = View.GONE
                binding.boxWelcomeStep2Actions.visibility = View.GONE
                binding.boxWelcomeStep3Actions.visibility = View.VISIBLE
                binding.btnWelcomeSkip.visibility = View.GONE

                binding.btnWelcomeOpenTv.post { binding.btnWelcomeOpenTv.requestFocus() }
                if (speak) {
                    voiceGuide?.speak(TvVoiceGuide.Scripts.WELCOME_STEP_3)
                }
            }
        }
    }

    private fun runFirstCleanAsync() {
        if (isCleaning) return
        isCleaning = true
        binding.btnWelcomeCleanNow.isEnabled = false
        binding.btnWelcomeCleanNow.text = "Limpando sua TV..."
        binding.pbWelcomeClean.visibility = View.VISIBLE
        binding.pbWelcomeClean.progress = 20
        binding.tvWelcomeStatusLine.text = "Liberando memória RAM em segundo plano..."

        runtime.telemetryExecutor.execute {
            val killed = runCatching { runtime.cleanerEngine.quickBoostRamForTv(null) }.getOrDefault(0)
            mainHandler.post {
                if (!isShowing) return@post
                binding.pbWelcomeClean.progress = 50
                binding.tvWelcomeStatusLine.text = "Removendo instaladores antigos e arquivos temporários..."
            }

            val apkMb = runCatching { runtime.cleanerEngine.clearExpiredDownloadedApksMb() }.getOrDefault(0.0)
            mainHandler.post {
                if (!isShowing) return@post
                binding.pbWelcomeClean.progress = 85
                binding.tvWelcomeStatusLine.text = "Finalizando verificação de segurança da TV..."
            }

            val report = runCatching {
                runtime.cleanerEngine.executeClean(
                    triggeredBy = "USER_CLICK",
                    visualStepDelayMs = 120L
                )
            }.getOrNull()

            val totalFreedMb = (report?.freedCacheMb ?: 0.0) + apkMb
            val totalProcs = maxOf(killed, report?.backgroundProcessesKilled ?: 0)
            cleanSummaryLine = when {
                totalFreedMb >= 1.0 && totalProcs > 0 ->
                    String.format(
                        Locale("pt", "BR"),
                        "Limpeza concluída: %.1f MB liberados e %d app(s) em segundo plano encerrado(s)",
                        totalFreedMb,
                        totalProcs
                    )
                totalFreedMb >= 1.0 ->
                    String.format(Locale("pt", "BR"), "Limpeza concluída: %.1f MB liberados", totalFreedMb)
                totalProcs > 0 ->
                    "Memória otimizada: $totalProcs processo(s) ocioso(s) encerrado(s)"
                else ->
                    "TV verificada e otimizada com segurança"
            }

            mainHandler.post {
                isCleaning = false
                if (!isShowing) return@post
                binding.pbWelcomeClean.progress = 100
                binding.tvWelcomeStatusLine.text = cleanSummaryLine
                binding.btnWelcomeCleanNow.text = "Limpeza Concluída!"
                mainHandler.postDelayed({
                    if (isShowing) {
                        renderStep(WelcomeWizardStep.STEP_3_READY, speak = true)
                    }
                }, 900L)
            }
        }
    }

    private fun updateStepPills(step: WelcomeWizardStep) {
        val activeBg = R.drawable.bg_header_pill_online
        val doneBg = R.drawable.bg_micro_badge_safe
        val idleBg = R.drawable.bg_micro_badge_neutral
        val activeColor = ContextCompat.getColor(context, R.color.emerald_bright)
        val idleColor = ContextCompat.getColor(context, R.color.text_muted)

        when (step) {
            WelcomeWizardStep.STEP_1_SHIELD -> {
                binding.pillWelcomeStep1.setBackgroundResource(activeBg)
                binding.pillWelcomeStep1.setTextColor(activeColor)
                binding.pillWelcomeStep2.setBackgroundResource(idleBg)
                binding.pillWelcomeStep2.setTextColor(idleColor)
                binding.pillWelcomeStep3.setBackgroundResource(idleBg)
                binding.pillWelcomeStep3.setTextColor(idleColor)
            }
            WelcomeWizardStep.STEP_2_CLEAN -> {
                binding.pillWelcomeStep1.setBackgroundResource(doneBg)
                binding.pillWelcomeStep1.setTextColor(activeColor)
                binding.pillWelcomeStep2.setBackgroundResource(activeBg)
                binding.pillWelcomeStep2.setTextColor(activeColor)
                binding.pillWelcomeStep3.setBackgroundResource(idleBg)
                binding.pillWelcomeStep3.setTextColor(idleColor)
            }
            WelcomeWizardStep.STEP_3_READY -> {
                binding.pillWelcomeStep1.setBackgroundResource(doneBg)
                binding.pillWelcomeStep1.setTextColor(activeColor)
                binding.pillWelcomeStep2.setBackgroundResource(doneBg)
                binding.pillWelcomeStep2.setTextColor(activeColor)
                binding.pillWelcomeStep3.setBackgroundResource(activeBg)
                binding.pillWelcomeStep3.setTextColor(activeColor)
            }
        }
    }
}
