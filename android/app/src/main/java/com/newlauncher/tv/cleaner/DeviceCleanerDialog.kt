package com.newlauncher.tv.cleaner

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.R
import com.newlauncher.tv.databinding.DialogDeviceCleanerBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.ui.FocusHelper
import java.util.Locale

/**
 * Modal interativo do "Limpar TV Turbo v4.3" — rápido (~1s), seguro e 100% navegável por D-Pad:
 *
 * - Exibe caixa de seleção (checkboxes) para clientes que já têm apps instalados escolherem
 *   facilmente quais manter ou apagar (incluindo reinstalar o app de TV se estiver com defeito).
 * - Ao concluir a limpeza, sincroniza com o painel e já puxa automaticamente qualquer atualização
 *   nova da Launcher ou do App de TV (`onPostCleanSyncAndUpdate`).
 */
class DeviceCleanerDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val onLaunchGuidedUninstall: (packageName: String) -> Unit,
    private val onCleanStateUpdated: () -> Unit,
    private val onPostCleanSyncAndUpdate: ((removedTvApp: Boolean) -> Unit)? = null,
    private val onLaunchGuidedDisableSystemApp: ((packageName: String) -> Unit)? = null
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private data class SelectableUserApp(
        val packageName: String,
        val label: String,
        val isKnownRisk: Boolean
    )

    private val binding = DialogDeviceCleanerBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())

    private var isCleaning = false
    private var guidedQueue: MutableList<DetectedThreat> = mutableListOf()
    private var initialGuidedPackages: List<String> = emptyList()
    private var totalGuidedInSession: Int = 0
    private var currentGuidedIndex: Int = 0
    private var guidedDisableQueue: MutableList<String> = mutableListOf()
    private var totalGuidedDisableInSession: Int = 0
    private var currentGuidedDisableIndex: Int = 0
    private var pendingPostCleanSyncOnClose: Boolean = false
    private val selectedPackagesToRemove = LinkedHashSet<String>()
    private var selectableApps: List<SelectableUserApp> = emptyList()
    private var tvAppRemovedInSession = false

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.78f).toInt().coerceAtLeast(740)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        FocusHelper.attachFocusScale(binding.btnCleanerPrimary, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnCleanerSecondary, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnCleanerPrimary)
        FocusHelper.attachPressFeedback(binding.btnCleanerSecondary)

        populateInstalledAppsSelector()
        renderIdleState()

        binding.btnCleanerPrimary.setOnClickListener {
            if (isCleaning) return@setOnClickListener
            when {
                guidedQueue.isNotEmpty() -> startNextGuidedUninstall()
                guidedDisableQueue.isNotEmpty() -> startNextGuidedDisableSystemApp()
                else -> startCleanRun()
            }
        }

        binding.btnCleanerSecondary.setOnClickListener {
            if (!isCleaning) {
                val triggerPostSync = pendingPostCleanSyncOnClose
                val removedTv = tvAppRemovedInSession
                pendingPostCleanSyncOnClose = false
                dismiss()
                if (triggerPostSync) {
                    onPostCleanSyncAndUpdate?.invoke(removedTv)
                }
            }
        }

        setOnShowListener {
            binding.root.post {
                FocusHelper.animateDialogEnter(binding.root)
                binding.btnCleanerPrimary.requestFocus()
            }
        }
    }

    private fun resolveInstalledImePackagesLower(pm: PackageManager): Set<String> {
        val result = HashSet<String>()
        runCatching {
            val imeIntent = Intent("android.view.InputMethod")
            val services = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentServices(imeIntent, PackageManager.ResolveInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentServices(imeIntent, 0)
            }
            for (ri in services) {
                val pkg = ri.serviceInfo?.packageName?.trim()
                if (!pkg.isNullOrEmpty()) {
                    result.add(pkg.lowercase(Locale.ROOT))
                }
            }
        }
        return result
    }

    private fun populateInstalledAppsSelector() {
        val pm = context.packageManager
        val selfPkg = context.packageName
        val policy = runtime.cleanerEngine.getCurrentPolicy()
        val authorizedTv = buildSet {
            val profileTv = runtime.profileFlow.value.tvAppPackage.trim()
            if (profileTv.isNotEmpty()) add(profileTv)
            val primaryDownloadPkg = runtime.commercialV3Flow.value.primaryTvAppDownload?.packageName.orEmpty().trim()
            if (primaryDownloadPkg.isNotEmpty()) add(primaryDownloadPkg)
        }
        val installedImeLower = resolveInstalledImePackagesLower(pm)

        val removableUserApps = try {
            val all = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getInstalledApplications(0)
            }
            all.mapNotNull { info ->
                val pkg = info.packageName?.trim().orEmpty()
                if (pkg.isEmpty() || pkg.equals(selfPkg, ignoreCase = true)) return@mapNotNull null
                val isSystem = (info.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
                if (isSystem) return@mapNotNull null
                val isInstalledIme = installedImeLower.contains(pkg.lowercase(Locale.ROOT))
                // Protege sempre: App de TV do cliente, UniTV, YouTube, Netflix, NewLauncher, teclados e anti-brick
                if (DeviceCleanerPolicy.isProtectedFromCleanerRemovalList(
                        packageName = pkg,
                        authorizedTvPackages = authorizedTv,
                        isSystemApp = false,
                        isCurrentLauncher = false,
                        isActiveIme = isInstalledIme,
                        isInstalledIme = isInstalledIme,
                        policy = policy
                    )
                ) {
                    return@mapNotNull null
                }
                val label = runCatching { pm.getApplicationLabel(info)?.toString()?.trim() }.getOrNull()
                    .orEmpty().ifBlank { pkg }
                SelectableUserApp(
                    packageName = pkg,
                    label = label,
                    isKnownRisk = DeviceCleanerPolicy.matchesKnownRisk(pkg, policy)
                )
            }.sortedWith(
                compareByDescending<SelectableUserApp> { it.isKnownRisk }
                    .thenBy { it.label.lowercase(Locale.ROOT) }
            )
        } catch (_: Exception) {
            emptyList()
        }

        selectableApps = removableUserApps
        selectedPackagesToRemove.clear()
        binding.llInstalledAppsCheckList.removeAllViews()

        if (removableUserApps.isEmpty()) {
            binding.boxInstalledAppsSelector.visibility = View.GONE
            return
        }

        binding.boxInstalledAppsSelector.visibility = View.VISIBLE
        val padH = FocusHelper.dpToPx(context, 10f)
        val padV = FocusHelper.dpToPx(context, 6f)
        val gap = FocusHelper.dpToPx(context, 4f)
        val textColor = ContextCompat.getColor(context, R.color.text_primary)

        removableUserApps.forEach { app ->
            // Todos os apps extras/pesados/vírus já vêm PRÉ-MARCADOS para limpeza em 1 clique!
            selectedPackagesToRemove.add(app.packageName)
            val cb = CheckBox(context).apply {
                isFocusable = true
                isFocusableInTouchMode = false
                isChecked = true
                text = if (app.isKnownRisk) {
                    "${app.label} (pesado / suspeito — será apagado)"
                } else {
                    "${app.label} (app extra — será apagado)"
                }
                setTextColor(textColor)
                textSize = 14f
                setPadding(padH, padV, padH, padV)
                setBackgroundResource(R.drawable.bg_dialog_button_selector)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    bottomMargin = gap
                }
                setOnCheckedChangeListener { _, checked ->
                    if (checked) {
                        selectedPackagesToRemove.add(app.packageName)
                    } else {
                        selectedPackagesToRemove.remove(app.packageName)
                    }
                    updateCleanPrimaryButtonLabel()
                }
            }
            binding.llInstalledAppsCheckList.addView(cb)
        }
    }

    private fun updateCleanPrimaryButtonLabel() {
        if (isCleaning || guidedQueue.isNotEmpty() || guidedDisableQueue.isNotEmpty()) return
        val count = selectedPackagesToRemove.size
        binding.btnCleanerPrimary.text = if (count > 0) {
            "Limpar e Apagar $count App(s)"
        } else {
            "Limpar e Verificar TV"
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
                    "Limpeza completa ativa: acelera a TV Box, libera memória e mantém apenas sua TV, os apps escolhidos e o sistema."
                } else {
                    "Acelera a TV Box, libera memória e remove apps suspeitos sem tocar na sua TV nem nos seus apps escolhidos."
                }
        }

        binding.pbCleanerProgress.progress = 0
        binding.tvCleanerStepLabel.text = if (isDeviceOwner) {
            "Proteção automática ativa · $shieldStatus"
        } else {
            "$shieldStatus · Pronto para acelerar e proteger sua TV"
        }
        binding.cleanerMetricsRow.visibility = View.GONE
        binding.tvCleanerNoticeBox.visibility = View.GONE

        binding.btnCleanerPrimary.visibility = View.VISIBLE
        binding.btnCleanerPrimary.isEnabled = true
        updateCleanPrimaryButtonLabel()
        binding.btnCleanerSecondary.text = context.getString(R.string.close)
        binding.btnCleanerSecondary.isEnabled = true
    }

    private fun startCleanRun() {
        isCleaning = true
        guidedQueue.clear()
        guidedDisableQueue.clear()
        initialGuidedPackages = emptyList()
        pendingPostCleanSyncOnClose = false
        val chosenToRemove = selectedPackagesToRemove.toSet()
        val chosenAppsMeta = selectableApps.filter { chosenToRemove.contains(it.packageName) }
        val userKeptPackages = selectableApps
            .map { it.packageName }
            .filterNot { chosenToRemove.contains(it) }
            .toSet()
        tvAppRemovedInSession = false

        binding.boxInstalledAppsSelector.visibility = View.GONE
        binding.cleanRadarView.setState(CleanRadarView.State.SCANNING)
        binding.tvCleanerTitle.text = "Limpando TV e mantendo seus apps…"
        binding.tvCleanerSubtitle.text = "Aguarde — apagando apps pesados/suspeitos e mantendo TV, YouTube e Netflix intactos."
        binding.cleanerMetricsRow.visibility = View.GONE
        binding.tvCleanerNoticeBox.visibility = View.GONE
        binding.pbCleanerProgress.progress = 12
        binding.tvCleanerStepLabel.text = "Iniciando limpeza turbo…"

        binding.btnCleanerPrimary.isEnabled = false
        binding.btnCleanerSecondary.isEnabled = false

        runtime.telemetryExecutor.execute {
            // 1. Executa limpeza turbo super rápida (80ms por etapa), respeitando apps desmarcados manualmente
            val baseReport = runtime.cleanerEngine.executeClean(
                triggeredBy = "USER_CLICK",
                visualStepDelayMs = 80L,
                excludedPackages = userKeptPackages
            ) { _, pct, label ->
                mainHandler.post {
                    if (!isShowing) return@post
                    binding.pbCleanerProgress.progress = (pct * 0.85f).toInt().coerceIn(10, 85)
                    binding.tvCleanerStepLabel.text = label
                }
            }

            // 2. Garante remoção de todos os apps extras pré-marcados que ainda não tenham sido removidos na etapa 1
            val alreadyHandledLower = (
                baseReport.removedPackages +
                    baseReport.pendingGuidedUninstalls.map { it.packageName }
                ).map { it.lowercase(Locale.ROOT) }.toSet()
            val remainingChosen = chosenAppsMeta.filterNot {
                alreadyHandledLower.contains(it.packageName.lowercase(Locale.ROOT))
            }
            val manualGuided = ArrayList<DetectedThreat>()
            var manualSilentRemoved = 0
            if (remainingChosen.isNotEmpty()) {
                val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(context)
                for (app in remainingChosen) {
                    val manualEntry = DetectedThreat(
                        packageName = app.packageName,
                        label = app.label,
                        category = ThreatCategory.UNTRUSTED_THIRD_PARTY,
                        riskScore = if (app.isKnownRisk) 95 else 55,
                        dangerousPermissions = emptyList(),
                        isSystemApp = false,
                        reason = "App extra/pesado marcado para remoção na limpeza rápida"
                    )
                    if (isOwner) {
                        val (ok, _) = runtime.packageController.uninstallSingleUserApp(app.packageName)
                        if (ok) {
                            manualSilentRemoved++
                        } else {
                            manualGuided.add(manualEntry)
                        }
                    } else {
                        manualGuided.add(manualEntry)
                    }
                }
            }

            val mergedPending = (baseReport.pendingGuidedUninstalls + manualGuided)
                .distinctBy { it.packageName }
            val report = baseReport.copy(
                threatsRemoved = baseReport.threatsRemoved + manualSilentRemoved,
                pendingGuidedUninstalls = mergedPending
            )

            // 3. Sincroniza com o servidor para já puxar a versão nova logo após limpar!
            mainHandler.post {
                if (!isShowing) return@post
                binding.pbCleanerProgress.progress = 92
                binding.tvCleanerStepLabel.text = "Verificando atualizações novas no servidor…"
            }
            val syncDone = java.util.concurrent.CountDownLatch(1)
            runtime.syncRemoteConfigAsync { syncDone.countDown() }
            runCatching { syncDone.await(4L, java.util.concurrent.TimeUnit.SECONDS) }

            mainHandler.post {
                if (!isShowing) return@post
                isCleaning = false
                renderReport(report)
                onCleanStateUpdated()
                val hasDroppersToDisable = !report.isDeviceOwner && report.systemDropperPackages.isNotEmpty()
                if (report.pendingGuidedUninstalls.isEmpty() && !hasDroppersToDisable && onPostCleanSyncAndUpdate != null) {
                    val removedTv = tvAppRemovedInSession
                    mainHandler.postDelayed({
                        if (isShowing) {
                            dismiss()
                            onPostCleanSyncAndUpdate.invoke(removedTv)
                        }
                    }, 900L)
                } else if (report.pendingGuidedUninstalls.isEmpty() && hasDroppersToDisable && onPostCleanSyncAndUpdate != null) {
                    pendingPostCleanSyncOnClose = true
                }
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
            "Aceleração automática ativa"
        } else {
            "Aceleração sob demanda"
        }
        val processesSummary = if (report.backgroundProcessesKilled > 0) {
            "${report.backgroundProcessesKilled} aplicativo(s) em segundo plano fechado(s) para acelerar a TV Box"
        } else {
            "TV Box já estava leve em segundo plano"
        }
        val memorySummary = if (totalFreedMb >= 1.0) {
            String.format(Locale("pt", "BR"), "%.0f MB de memória liberados", totalFreedMb)
        } else {
            "Memória otimizada"
        }

        val hasUnremovableDroppers = report.systemDropperPackages.isNotEmpty() && !report.isDeviceOwner
        binding.tvMetricThreatsValue.text = when {
            report.pendingGuidedUninstalls.isNotEmpty() -> "${report.pendingGuidedUninstalls.size}"
            hasUnremovableDroppers -> "${report.systemDropperPackages.size}"
            report.threatsRemoved > 0 -> "${report.threatsRemoved}"
            report.neutralizedFirmwareDroppers.isNotEmpty() -> "${report.neutralizedFirmwareDroppers.size}"
            else -> "0"
        }
        binding.tvMetricThreatsLabel.text = when {
            report.pendingGuidedUninstalls.isNotEmpty() -> "App(s) suspeito(s)"
            hasUnremovableDroppers -> "Parasitas de fábrica"
            report.threatsRemoved == 0 && report.neutralizedFirmwareDroppers.isNotEmpty() -> "Bloqueados"
            else -> "Ameaças limpas"
        }
        binding.tvMetricSafeValue.text = "${report.safeAppsPreserved}"
        binding.tvMetricMemoryValue.text = if (totalFreedMb >= 1.0) {
            String.format(Locale("pt", "BR"), "%.0f MB", totalFreedMb)
        } else if (report.backgroundProcessesKilled > 0) {
            "${report.backgroundProcessesKilled} apps"
        } else {
            "Otimizada"
        }

        binding.btnCleanerSecondary.isEnabled = true

        if (report.pendingGuidedUninstalls.isNotEmpty()) {
            guidedQueue = report.pendingGuidedUninstalls.toMutableList()
            guidedDisableQueue.clear()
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
            val dropperWarning = if (hasUnremovableDroppers) {
                "\n\nParasitas de fábrica (${report.systemDropperPackages.size}): após apagar os apps acima, você poderá desativá-los em 1 clique."
            } else {
                ""
            }
            binding.tvCleanerNoticeBox.text =
                "Limpeza concluída: $processesSummary ($memorySummary). ${report.safeAppsPreserved} app(s) escolhido(s) e do sistema protegido(s). $shieldText.\n\n" +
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
            binding.cleanRadarView.setState(
                if (hasUnremovableDroppers) CleanRadarView.State.NEEDS_ACTION else CleanRadarView.State.CLEAN_OK
            )
            binding.tvCleanerTitle.text = if (hasUnremovableDroppers) {
                "TV acelerada · ${report.systemDropperPackages.size} parasita(s) de fábrica"
            } else {
                "Sua TV está rápida, limpa e protegida!"
            }
            binding.tvCleanerSubtitle.text = when {
                hasUnremovableDroppers ->
                    "Aperte no botão abaixo e depois em DESATIVAR em cada app de fábrica para impedir que volte a travar a TV."
                report.isDeviceOwner && report.threatsRemoved > 0 ->
                    "${report.threatsRemoved} ameaça(s) removida(s) automaticamente e $processesSummary. Seus apps escolhidos foram preservados."
                else ->
                    "$processesSummary ($memorySummary). ${report.safeAppsPreserved} app(s) protegido(s) e nenhum app suspeito encontrado."
            }
            binding.tvCleanerStepLabel.text = "$shieldText · $autoBoostText"

            if (hasUnremovableDroppers) {
                guidedDisableQueue = report.systemDropperPackages.toMutableList()
                totalGuidedDisableInSession = guidedDisableQueue.size
                currentGuidedDisableIndex = 0

                val previewDroppers = report.systemDropperPackages.take(4).joinToString(" · ") { resolvePackageDisplayLabel(it) }
                val extraDropperSuffix = if (report.systemDropperPackages.size > 4) {
                    " e mais ${report.systemDropperPackages.size - 4}"
                } else {
                    ""
                }
                binding.tvCleanerNoticeBox.text =
                    "Aceleração concluída ($memorySummary) · $shieldText.\n\n" +
                        "Parasitas de fábrica encontrados: $previewDroppers$extraDropperSuffix. Clique abaixo e aperte DESATIVAR para impedir que voltem a travar a TV."
                binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
                binding.tvCleanerNoticeBox.visibility = View.VISIBLE

                binding.btnCleanerPrimary.text = "Desativar parasitas de fábrica (${guidedDisableQueue.size})"
                binding.btnCleanerPrimary.visibility = View.VISIBLE
                binding.btnCleanerPrimary.isEnabled = true
                binding.btnCleanerSecondary.text = context.getString(R.string.cleaner_action_done)
                binding.btnCleanerPrimary.requestFocus()
            } else {
                guidedDisableQueue.clear()
                if (report.neutralizedFirmwareDroppers.isNotEmpty()) {
                    binding.tvCleanerNoticeBox.text =
                        "Proteção confirmada: ${report.neutralizedFirmwareDroppers.size} aplicativo(s) indesejado(s) de fábrica bloqueado(s) com segurança. " +
                            "$processesSummary ($memorySummary) · ${report.safeAppsPreserved} app(s) protegido(s) · $shieldText."
                    binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                    binding.tvCleanerNoticeBox.visibility = View.VISIBLE
                } else {
                    val modeSuffix = if (report.isDeviceOwner) " · Proteção automática ativa." else "."
                    binding.tvCleanerNoticeBox.text =
                        "Limpeza concluída: $processesSummary ($memorySummary) · ${report.safeAppsPreserved} app(s) escolhido(s) e do sistema protegido(s) · $shieldText$modeSuffix"
                    binding.tvCleanerNoticeBox.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
                    binding.tvCleanerNoticeBox.visibility = View.VISIBLE
                }

                binding.btnCleanerPrimary.visibility = View.GONE
                binding.btnCleanerSecondary.text = context.getString(R.string.cleaner_action_done)
                binding.btnCleanerSecondary.requestFocus()
            }
        }
    }

    private fun resolvePackageDisplayLabel(packageName: String): String {
        return runCatching {
            val pm = context.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(packageName, 0)
            }
            pm.getApplicationLabel(info)?.toString()?.trim()?.ifBlank { packageName } ?: packageName
        }.getOrDefault(packageName)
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

    private fun startNextGuidedDisableSystemApp() {
        val nextPkg = guidedDisableQueue.removeFirstOrNull()
        if (nextPkg == null) {
            finalizeGuidedSession()
            return
        }
        currentGuidedDisableIndex++
        val label = resolvePackageDisplayLabel(nextPkg)
        binding.tvCleanerStepLabel.text =
            "Aperte DESATIVAR ($currentGuidedDisableIndex de $totalGuidedDisableInSession): $label"
        Toast.makeText(
            context,
            "Aperte DESATIVAR para impedir que volte a travar a TV",
            Toast.LENGTH_LONG
        ).show()
        if (onLaunchGuidedDisableSystemApp != null) {
            onLaunchGuidedDisableSystemApp.invoke(nextPkg)
        } else {
            try {
                val detailsIntent = Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:$nextPkg")
                )
                if (context !is Activity) {
                    detailsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(detailsIntent)
            } catch (_: Exception) {
                Toast.makeText(
                    context,
                    "Não foi possível abrir os detalhes do aplicativo de fábrica.",
                    Toast.LENGTH_SHORT
                ).show()
                onGuidedDisableStepFinished()
            }
        }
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

    /**
     * Chamado pela `NewLauncherActivity` quando a tela de detalhes do app de fábrica
     * (`ACTION_APPLICATION_DETAILS_SETTINGS`) retorna após o usuário apertar DESATIVAR.
     */
    fun onGuidedDisableStepFinished() {
        if (!isShowing) return
        if (guidedDisableQueue.isNotEmpty()) {
            mainHandler.postDelayed({
                if (isShowing) startNextGuidedDisableSystemApp()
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
        runtime.telemetryExecutor.execute {
            val finalReport = runtime.cleanerEngine.finalizeAfterGuidedUninstall(
                initialRemovedCandidatePackages = candidates,
                triggeredBy = "USER_CLICK"
            )
            val syncDone = java.util.concurrent.CountDownLatch(1)
            runtime.syncRemoteConfigAsync { syncDone.countDown() }
            runCatching { syncDone.await(4L, java.util.concurrent.TimeUnit.SECONDS) }

            mainHandler.post {
                if (!isShowing) return@post
                isCleaning = false
                renderReport(finalReport)
                onCleanStateUpdated()
                val hasDroppersToDisable = !finalReport.isDeviceOwner && finalReport.systemDropperPackages.isNotEmpty()
                if (finalReport.pendingGuidedUninstalls.isEmpty() && !hasDroppersToDisable && onPostCleanSyncAndUpdate != null) {
                    pendingPostCleanSyncOnClose = false
                    val removedTv = tvAppRemovedInSession
                    mainHandler.postDelayed({
                        if (isShowing) {
                            dismiss()
                            onPostCleanSyncAndUpdate.invoke(removedTv)
                        }
                    }, 900L)
                } else if (finalReport.pendingGuidedUninstalls.isEmpty() && hasDroppersToDisable && onPostCleanSyncAndUpdate != null) {
                    pendingPostCleanSyncOnClose = true
                }
            }
        }
    }
}
