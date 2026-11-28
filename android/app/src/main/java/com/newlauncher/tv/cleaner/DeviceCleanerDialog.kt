package com.newlauncher.tv.cleaner

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.R
import com.newlauncher.tv.databinding.DialogDeviceCleanerBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.ui.FocusHelper
import java.util.Locale

/**
 * Modal interativo do "Limpar TV Turbo" — seguro, acolhedor para idosos e 100% navegável por D-Pad.
 *
 * - Exibe constantemente proteção da TV, apps escolhidos e sistema.
 * - Em Device Owner: remove ameaças silenciosamente com confirmação real e aplica Escudo Blindado.
 * - Em Modo Convencional (zero root / zero ADB): encerra processos ociosos de terceiros para
 *   acelerar a TV Box, limpa lixo temporário e guia o usuário em fila sequencial (`ACTION_DELETE`).
 */
class DeviceCleanerDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val onLaunchGuidedUninstall: (packageName: String) -> Unit,
    private val onCleanStateUpdated: () -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogDeviceCleanerBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())

    private var isCleaning = false
    private var guidedQueue: MutableList<DetectedThreat> = mutableListOf()
    private var initialGuidedPackages: List<String> = emptyList()
    private var totalGuidedInSession: Int = 0
    private var currentGuidedIndex: Int = 0

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.76f).toInt().coerceAtLeast(720)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        FocusHelper.attachFocusScale(binding.btnCleanerPrimary, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnCleanerSecondary, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnCleanerPrimary)
        FocusHelper.attachPressFeedback(binding.btnCleanerSecondary)

        renderIdleState()

        binding.btnCleanerPrimary.setOnClickListener {
            if (isCleaning) return@setOnClickListener
            if (guidedQueue.isNotEmpty()) {
                startNextGuidedUninstall()
            } else {
                startCleanRun()
            }
        }

        binding.btnCleanerSecondary.setOnClickListener {
            if (!isCleaning) dismiss()
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnCleanerPrimary.requestFocus()
        }
    }

    private fun renderIdleState() {
        val last = runtime.cleanerEngine.summaryFlow.value
        val policy = runtime.cleanerEngine.getCurrentPolicy()
        val isFactoryLean = !policy.keepStandardStreamingApps
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(context)
        val shieldStatus = if (policy.realtimePackageShield) {
            "Escudo em Tempo Real ativo"
        } else {
            "Escudo em Tempo Real desativado"
        }

        binding.cleanRadarView.setState(
            when (last.healthStatus) {
                CleanerHealthStatus.CLEAN -> CleanRadarView.State.CLEAN_OK
                CleanerHealthStatus.CRITICAL, CleanerHealthStatus.WARNING -> CleanRadarView.State.NEEDS_ACTION
                CleanerHealthStatus.NEVER_SCANNED -> CleanRadarView.State.IDLE
            }
        )

        binding.tvCleanerTitle.text = context.getString(R.string.cleaner_modal_title)
        binding.tvCleanerSubtitle.text = when (last.healthStatus) {
            CleanerHealthStatus.CLEAN ->
                "Sua TV está rápida, limpa e protegida. Você pode acelerar a memória e verificar novamente quando quiser."
            CleanerHealthStatus.CRITICAL ->
                "Encontramos ${last.remainingRiskCount} app(s) suspeito(s) na última verificação. Sua TV e seus apps escolhidos ficam 100% protegidos."
            CleanerHealthStatus.WARNING ->
                "O sistema está otimizado, mas existem avisos de aplicativos de fábrica."
            CleanerHealthStatus.NEVER_SCANNED ->
                if (isFactoryLean) {
                    "Modo Fábrica Enxuto ativo: acelera a TV Box, libera memória e mantém apenas sua TV, os apps escolhidos e o sistema."
                } else {
                    "Acelera a TV Box, libera memória e remove apps suspeitos sem tocar na sua TV nem nos seus apps escolhidos."
                }
        }

        binding.pbCleanerProgress.progress = 0
        binding.tvCleanerStepLabel.text = if (isDeviceOwner) {
            "Modo Gerenciado blindado · $shieldStatus"
        } else {
            "$shieldStatus · Pronto para acelerar e proteger sua TV"
        }
        binding.cleanerMetricsRow.visibility = View.GONE
        binding.tvCleanerNoticeBox.visibility = View.GONE

        binding.btnCleanerPrimary.text = context.getString(R.string.cleaner_action_start)
        binding.btnCleanerPrimary.visibility = View.VISIBLE
        binding.btnCleanerPrimary.isEnabled = true
        binding.btnCleanerSecondary.text = context.getString(R.string.close)
        binding.btnCleanerSecondary.isEnabled = true
    }

    private fun startCleanRun() {
        isCleaning = true
        guidedQueue.clear()
        initialGuidedPackages = emptyList()

        binding.cleanRadarView.setState(CleanRadarView.State.SCANNING)
        binding.tvCleanerTitle.text = "Acelerando e limpando sua TV…"
        binding.tvCleanerSubtitle.text = "Aguarde alguns segundos. Sua TV e seus aplicativos escolhidos estão 100% protegidos."
        binding.cleanerMetricsRow.visibility = View.GONE
        binding.tvCleanerNoticeBox.visibility = View.GONE
        binding.pbCleanerProgress.progress = 8
        binding.tvCleanerStepLabel.text = "Iniciando aceleração e varredura segura…"

        binding.btnCleanerPrimary.isEnabled = false
        binding.btnCleanerSecondary.isEnabled = false

        runtime.ioExecutor.execute {
            val report = runtime.cleanerEngine.executeClean(
                triggeredBy = "USER_CLICK",
                visualStepDelayMs = 300L
            ) { _, pct, label ->
                mainHandler.post {
                    if (!isShowing) return@post
                    binding.pbCleanerProgress.progress = pct
                    binding.tvCleanerStepLabel.text = label
                }
            }
            mainHandler.post {
                if (!isShowing) return@post
                isCleaning = false
                renderReport(report)
                onCleanStateUpdated()
            }
        }
    }

    private fun renderReport(report: CleanExecutionReport) {
        binding.pbCleanerProgress.progress = 100
        binding.cleanerMetricsRow.visibility = View.VISIBLE

        val policy = runtime.cleanerEngine.getCurrentPolicy()
        val totalFreedMb = DeviceCleanerPolicy.computeEffectiveFreedMemoryMb(
            freedCacheMb = report.freedCacheMb,
            ramBeforeMb = report.ramBeforeMb,
            ramAfterMb = report.ramAfterMb,
            ramSpoofed = report.isRamSpoofed
        )

        val shieldText = if (policy.realtimePackageShield) {
            "Escudo em Tempo Real ativo"
        } else {
            "Escudo em Tempo Real desativado"
        }
        val autoBoostText = if (policy.autoBoostRamOnTvLaunch) {
            "Auto-Boost de RAM ativo"
        } else {
            "Auto-Boost sob demanda"
        }
        val processesSummary = if (report.backgroundProcessesKilled > 0) {
            "${report.backgroundProcessesKilled} processo(s) em segundo plano encerrado(s) para acelerar a TV Box"
        } else {
            "Processos em segundo plano já estavam leves"
        }
        val memorySummary = if (totalFreedMb >= 1.0) {
            String.format(Locale("pt", "BR"), "%.0f MB de memória liberados", totalFreedMb)
        } else {
            "Memória RAM otimizada"
        }

        binding.tvMetricThreatsValue.text = if (report.pendingGuidedUninstalls.isNotEmpty()) {
            "${report.pendingGuidedUninstalls.size}"
        } else {
            "${report.threatsRemoved}"
        }
        binding.tvMetricThreatsLabel.text = if (report.pendingGuidedUninstalls.isNotEmpty()) {
            "App(s) suspeito(s)"
        } else {
            "Ameaças limpas"
        }
        binding.tvMetricSafeValue.text = "${report.safeAppsPreserved}"
        binding.tvMetricMemoryValue.text = if (totalFreedMb >= 1.0) {
            String.format(Locale("pt", "BR"), "%.0f MB", totalFreedMb)
        } else if (report.backgroundProcessesKilled > 0) {
            "${report.backgroundProcessesKilled} proc."
        } else {
            "Otimizada"
        }

        binding.btnCleanerSecondary.isEnabled = true

        if (report.pendingGuidedUninstalls.isNotEmpty()) {
            guidedQueue = report.pendingGuidedUninstalls.toMutableList()
            initialGuidedPackages = report.pendingGuidedUninstalls.map { it.packageName }
            totalGuidedInSession = guidedQueue.size
            currentGuidedIndex = 0

            binding.cleanRadarView.setState(CleanRadarView.State.NEEDS_ACTION)
            binding.tvCleanerTitle.text = "Encontramos ${guidedQueue.size} app(s) suspeito(s)"
            binding.tvCleanerSubtitle.text =
                "Aperte OK na tela para apagar cada app suspeito — sua TV e seus apps escolhidos ficam 100% protegidos."
            binding.tvCleanerStepLabel.text = "$processesSummary · $memorySummary"

            val previewNames = guidedQueue.take(4).joinToString(" · ") { it.label }
            val extraSuffix = if (guidedQueue.size > 4) " e mais ${guidedQueue.size - 4}" else ""
            val dropperWarning = if (report.systemDropperPackages.isNotEmpty() && !report.isDeviceOwner) {
                "\n\nAviso de fábrica: ${report.systemDropperPackages.size} pacote(s) embutido(s) no sistema exigem Modo Gerenciado pelo técnico e já foram reportados."
            } else {
                ""
            }
            binding.tvCleanerNoticeBox.text =
                "Resumo Turbo: $processesSummary ($memorySummary). ${report.safeAppsPreserved} app(s) escolhido(s) e do sistema protegido(s). $shieldText.\n\n" +
                    "Apps identificados para apagar: $previewNames$extraSuffix$dropperWarning"
            binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
            binding.tvCleanerNoticeBox.visibility = View.VISIBLE

            binding.btnCleanerPrimary.text = "Remover ${guidedQueue.size} App(s) Suspeito(s)"
            binding.btnCleanerPrimary.visibility = View.VISIBLE
            binding.btnCleanerPrimary.isEnabled = true
            binding.btnCleanerSecondary.text = context.getString(R.string.cleaner_action_done)
            binding.btnCleanerPrimary.requestFocus()
        } else {
            guidedQueue.clear()
            val hasUnremovableDroppers = report.systemDropperPackages.isNotEmpty() && !report.isDeviceOwner
            binding.cleanRadarView.setState(
                if (hasUnremovableDroppers) CleanRadarView.State.NEEDS_ACTION else CleanRadarView.State.CLEAN_OK
            )
            binding.tvCleanerTitle.text = if (hasUnremovableDroppers) {
                "TV acelerada com aviso de fábrica"
            } else {
                "Sua TV está rápida, limpa e protegida!"
            }
            binding.tvCleanerSubtitle.text = if (report.isDeviceOwner && report.threatsRemoved > 0) {
                "${report.threatsRemoved} ameaça(s) removida(s) automaticamente e $processesSummary. Seus apps escolhidos foram preservados."
            } else {
                "$processesSummary ($memorySummary). ${report.safeAppsPreserved} app(s) protegido(s) e nenhum app suspeito de usuário encontrado."
            }
            binding.tvCleanerStepLabel.text = "$shieldText · $autoBoostText"

            if (hasUnremovableDroppers) {
                binding.tvCleanerNoticeBox.text =
                    "Aceleração concluída ($memorySummary) · $shieldText.\n\n" +
                        "Atenção: detectamos ${report.systemDropperPackages.size} pacote(s) suspeito(s) gravado(s) no firmware de fábrica da TV Box. Sem o Modo Gerenciado ativado pelo técnico, o Android impede a remoção pelo controle, mas o alerta foi enviado ao suporte."
                binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
                binding.tvCleanerNoticeBox.visibility = View.VISIBLE
            } else if (report.neutralizedFirmwareDroppers.isNotEmpty()) {
                binding.tvCleanerNoticeBox.text =
                    "Proteção confirmada: ${report.neutralizedFirmwareDroppers.size} pacote(s) suspeito(s) de fábrica bloqueado(s) com segurança. " +
                        "$processesSummary ($memorySummary) · ${report.safeAppsPreserved} app(s) protegido(s) · $shieldText."
                binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                binding.tvCleanerNoticeBox.visibility = View.VISIBLE
            } else {
                val modeSuffix = if (report.isDeviceOwner) " · Modo Gerenciado blindado ativo." else "."
                binding.tvCleanerNoticeBox.text =
                    "Resumo Turbo: $processesSummary ($memorySummary) · ${report.safeAppsPreserved} app(s) escolhido(s) e do sistema protegido(s) · $shieldText$modeSuffix"
                binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                binding.tvCleanerNoticeBox.visibility = View.VISIBLE
            }

            binding.btnCleanerPrimary.visibility = View.GONE
            binding.btnCleanerSecondary.text = context.getString(R.string.cleaner_action_done)
            binding.btnCleanerSecondary.requestFocus()
        }
    }

    private fun startNextGuidedUninstall() {
        val next = guidedQueue.removeFirstOrNull()
        if (next == null) {
            finalizeGuidedSession()
            return
        }
        currentGuidedIndex++
        binding.tvCleanerStepLabel.text =
            "Aperte OK na tela ($currentGuidedIndex de $totalGuidedInSession): ${next.label}"
        onLaunchGuidedUninstall(next.packageName)
    }

    /**
     * Chamado pela `NewLauncherActivity` quando o diálogo oficial do Android (`ACTION_DELETE`) retorna.
     */
    fun onGuidedUninstallStepFinished() {
        if (!isShowing) return
        if (guidedQueue.isNotEmpty()) {
            mainHandler.postDelayed({
                if (isShowing) startNextGuidedUninstall()
            }, 220L)
        } else {
            finalizeGuidedSession()
        }
    }

    private fun finalizeGuidedSession() {
        isCleaning = true
        binding.cleanRadarView.setState(CleanRadarView.State.SCANNING)
        binding.tvCleanerStepLabel.text = "Confirmando limpeza final…"
        binding.btnCleanerPrimary.isEnabled = false
        binding.btnCleanerSecondary.isEnabled = false

        val candidates = initialGuidedPackages
        runtime.ioExecutor.execute {
            val finalReport = runtime.cleanerEngine.finalizeAfterGuidedUninstall(
                initialRemovedCandidatePackages = candidates,
                triggeredBy = "USER_CLICK"
            )
            mainHandler.post {
                if (!isShowing) return@post
                isCleaning = false
                renderReport(finalReport)
                onCleanStateUpdated()
            }
        }
    }
}
