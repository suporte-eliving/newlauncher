package com.newlauncher.tv.cleaner

import android.app.ActivityManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.system.BackendApiClient
import com.newlauncher.tv.system.DeviceCredentialsStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class CleanExecutionReport(
    val mode: String,
    val triggeredBy: String,
    val isDeviceOwner: Boolean,
    val totalAppsScanned: Int,
    val safeAppsPreserved: Int,
    val threatsDetected: Int,
    val threatsRemoved: Int,
    val systemDroppersDetected: Int,
    val backgroundProcessesKilled: Int,
    val freedCacheMb: Double,
    val ramBeforeMb: Int,
    val ramAfterMb: Int,
    val removedPackages: List<String>,
    val remainingRiskPackages: List<String>,
    val systemDropperPackages: List<String>,
    val preservedSafePackages: List<String>,
    val pendingGuidedUninstalls: List<DetectedThreat>,
    val hiddenSystemDroppers: List<String>,
    val neutralizedFirmwareDroppers: List<String> = emptyList(),
    val isRamSpoofed: Boolean = false,
    val durationMs: Int,
    val healthStatus: CleanerHealthStatus,
    val firmwareCompromiseSignals: List<String> = emptyList()
) {
    fun toApiJson() = DeviceCleanerPolicy.buildCleanReportJson(
        mode = mode,
        triggeredBy = triggeredBy,
        totalAppsScanned = totalAppsScanned,
        safeAppsPreserved = safeAppsPreserved,
        threatsDetected = threatsDetected,
        threatsRemoved = threatsRemoved,
        systemDroppersDetected = systemDroppersDetected,
        backgroundProcessesKilled = backgroundProcessesKilled,
        freedCacheMb = freedCacheMb,
        ramBeforeMb = ramBeforeMb,
        ramAfterMb = ramAfterMb,
        removedPackages = removedPackages,
        remainingRiskPackages = remainingRiskPackages,
        systemDropperPackages = systemDropperPackages,
        preservedSafePackages = preservedSafePackages,
        durationMs = durationMs,
        firmwareCompromiseSignals = firmwareCompromiseSignals
    )
}

/**
 * Motor Android do Limpar TV Turbo v4.1 (Zero-Root & Zero-ADB + Modo Gerenciado blindado).
 *
 * REGRAS INEGOCIÁVEIS:
 * - JAMAIS ativa ou depende da Smart VPN.
 * - Verifica [DeviceCleanerPolicy.assertRemovable] antes de qualquer desinstalação ou ocultação
 *   e [DeviceCleanerPolicy.isBackgroundProcessKillable] antes de encerrar processos em segundo plano.
 * - Reporta `POST /api/v1/device/clean-report` exclusivamente via rota física direta (`DirectNetworkHttpClient`).
 */
class DeviceCleanerEngine(
    context: Context,
    private val store: DeviceCredentialsStore,
    private val apiClient: BackendApiClient,
    private val authorizedTvPackagesProvider: () -> Set<String>,
    private val activeTvPackageProvider: () -> String? = { null }
) {
    private val appContext = context.applicationContext

    @Volatile
    private var activePolicy: CleanerPolicyConfig = store.loadCleanerPolicyOffline()

    @Volatile
    var realtimeThreatListener: ((threat: DetectedThreat, removedSilently: Boolean) -> Unit)? = null

    private val _summaryFlow = MutableStateFlow(store.loadCleanSummaryOffline())
    val summaryFlow: StateFlow<CleanSummaryCache> = _summaryFlow.asStateFlow()

    fun updatePolicy(policy: CleanerPolicyConfig?) {
        if (policy == null) return
        activePolicy = policy
        store.saveCleanerPolicyOffline(policy)
    }

    fun getCurrentPolicy(): CleanerPolicyConfig = activePolicy

    fun applyDeviceOwnerShield(): Boolean {
        return NewLauncherDeviceAdminReceiver.applyDeviceOwnerShield(appContext)
    }

    /**
     * Neutraliza silenciosamente no boot/início (somente em Device Owner) qualquer parasita/dropper
     * conhecido em `/system` (ex.: `uota`, `uotaback`, `abupdate`, `mediacenter`, `dlna`),
     * encerrando processos em segundo plano e ocultando o pacote via `DevicePolicyManager`.
     */
    fun neutralizeKnownSystemDroppersSilently(): List<String> {
        if (!NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)) return emptyList()

        val policy = activePolicy
        val authorizedTv = authorizedTvPackagesProvider()
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val pm = appContext.packageManager
        val homePkg = resolveCurrentHomePackage(pm)
        val imePkg = resolveActiveImePackage()
        val selfPkg = appContext.packageName

        val scan = scanDevice()
        if (scan.firmwareDroppers.isEmpty()) return emptyList()

        val neutralized = ArrayList<String>(scan.firmwareDroppers.size)
        for (threat in scan.firmwareDroppers) {
            val pkg = threat.packageName.trim()
            if (pkg.isEmpty()) continue
            val removableCheck = runCatching {
                DeviceCleanerPolicy.assertRemovable(
                    packageName = pkg,
                    authorizedTvPackages = authorizedTv,
                    isSystemApp = true,
                    isCurrentLauncher = pkg.equals(homePkg, ignoreCase = true) || pkg.equals(selfPkg, ignoreCase = true),
                    isActiveIme = imePkg != null && pkg.equals(imePkg, ignoreCase = true),
                    policy = policy
                )
            }
            if (removableCheck.isFailure) {
                Log.w(TAG, "Auto-neutralização preservou pacote protegido '$pkg': ${removableCheck.exceptionOrNull()?.message}")
                continue
            }
            if (am != null) {
                runCatching { am.killBackgroundProcesses(pkg) }
            }
            if (hideSystemDropperAsDeviceOwner(pkg)) {
                neutralized.add(pkg)
            }
        }
        if (neutralized.isNotEmpty()) {
            Log.i(TAG, "Auto-neutralização de boot ocultou ${neutralized.size} parasita(s) de fábrica: $neutralized")
        }
        return neutralized
    }

    fun scanDevice(): CleanScanSummary {
        val packages = collectInstalledPackages()
        val authorizedTv = authorizedTvPackagesProvider()
        return DeviceCleanerPolicy.scanInstalledPackages(packages, authorizedTv, activePolicy)
    }

    /**
     * Auto-Boost silencioso de RAM (< 150ms, zero cliques, zero root):
     * encerra processos ociosos em segundo plano de aplicativos de terceiros e remove
     * arquivos temporários expirados antes de abrir a TV ou no início da TV Box.
     *
     * Nunca encerra núcleo anti-brick, próprio launcher, teclado ativo ou `activeTvPackage`.
     */
    fun quickBoostRamForTv(activeTvPackage: String? = null): Int {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return 0
        val pm = appContext.packageManager
        val policy = activePolicy
        val selfPkg = appContext.packageName
        val homePkg = resolveCurrentHomePackage(pm)
        val imePkg = resolveActiveImePackage()
        val protectedTv = activeTvPackage?.trim()?.ifEmpty { null }
        val bootProtectedAuthorized = if (protectedTv == null) authorizedTvPackagesProvider() else emptySet()

        val apps: List<ApplicationInfo> = try {
            @Suppress("DEPRECATION")
            pm.getInstalledApplications(0)
        } catch (_: Exception) {
            emptyList()
        }

        var killed = 0
        for (appInfo in apps) {
            val pkg = appInfo.packageName?.trim().orEmpty()
            if (pkg.isEmpty() || !appInfo.enabled) continue
            if (protectedTv == null && bootProtectedAuthorized.any { it.equals(pkg, ignoreCase = true) }) continue
            val isSystem = (appInfo.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
            val lightweightInfo = InstalledPackageInfo(
                packageName = pkg,
                label = pkg,
                isSystemApp = isSystem,
                isCurrentLauncher = pkg.equals(homePkg, ignoreCase = true) || pkg.equals(selfPkg, ignoreCase = true),
                isActiveIme = imePkg != null && pkg.equals(imePkg, ignoreCase = true),
                isEnabled = true
            )
            if (!DeviceCleanerPolicy.isBackgroundProcessKillable(
                    info = lightweightInfo,
                    activeTvPackage = protectedTv,
                    selfPackageName = selfPkg,
                    policy = policy
                )
            ) {
                continue
            }
            if (runCatching { am.killBackgroundProcesses(pkg) }.isSuccess) {
                killed++
            }
        }

        runCatching { clearExpiredTemporaryCachesMb() }
        return killed
    }

    /**
     * Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`) sem root:
     * inspeciona imediatamente qualquer novo app instalado.
     * - Se suspeito, mata o processo na hora;
     * - Em Device Owner: aplica escudo, limpa dados (API 28+) e desinstala silenciosamente;
     * - Em Modo Convencional: atualiza resumo, reporta alerta ao backend e aciona callback de UI
     *   para remoção em 1 clique via `ACTION_DELETE`.
     */
    fun inspectNewlyInstalledPackage(packageName: String): DetectedThreat? {
        val pkg = packageName.trim()
        if (pkg.isEmpty() || pkg == appContext.packageName) return null
        val policy = activePolicy
        if (!policy.realtimePackageShield) return null

        val info = collectSingleInstalledPackage(pkg) ?: return null
        val authorizedTv = authorizedTvPackagesProvider()
        val threat = DeviceCleanerPolicy.classifyPackage(info, authorizedTv, policy) ?: return null

        try {
            DeviceCleanerPolicy.assertRemovable(
                packageName = pkg,
                authorizedTvPackages = authorizedTv,
                isSystemApp = info.isSystemApp,
                isCurrentLauncher = info.isCurrentLauncher,
                isActiveIme = info.isActiveIme,
                policy = policy
            )
        } catch (sec: SecurityException) {
            Log.w(TAG, "Escudo em Tempo Real preservou pacote protegido: ${sec.message}")
            return null
        }

        val ramSpoofed = isRamSpoofed()
        val ramBeforeMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val startMs = SystemClock.elapsedRealtime()

        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        var killed = 0
        if (am != null && runCatching { am.killBackgroundProcesses(pkg) }.isSuccess) {
            killed = 1
        }

        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        var removedSilently = false
        val hiddenDroppers = mutableListOf<String>()

        if (isDeviceOwner) {
            applyDeviceOwnerShield()
            if (info.isSystemApp) {
                if (hideSystemDropperAsDeviceOwner(pkg)) {
                    hiddenDroppers.add(pkg)
                    removedSilently = true
                }
            } else {
                clearThreatAppDataAsDeviceOwner(pkg)
                removedSilently = uninstallSilentlyAsDeviceOwner(pkg)
            }
        }

        val ramAfterMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val durationMs = (SystemClock.elapsedRealtime() - startMs).toInt().coerceAtLeast(1)
        val remainingRisks = if (removedSilently || info.isSystemApp) emptyList() else listOf(pkg)
        val activeDroppers = if (info.isSystemApp && !removedSilently) listOf(pkg) else emptyList()
        val healthStatus = DeviceCleanerPolicy.deriveHealthStatus(
            remainingRiskCount = remainingRisks.size,
            droppersCount = activeDroppers.size,
            isDeviceOwner = isDeviceOwner
        )

        val firmwareSignals = scanFirmwareCompromiseSignals()
        val report = CleanExecutionReport(
            mode = if (isDeviceOwner && removedSilently) "DEVICE_OWNER_SILENT" else "GUIDED_USER_UNINSTALL",
            triggeredBy = "USER_CLICK",
            isDeviceOwner = isDeviceOwner,
            totalAppsScanned = 1,
            safeAppsPreserved = 0,
            threatsDetected = 1,
            threatsRemoved = if (removedSilently) 1 else 0,
            systemDroppersDetected = activeDroppers.size,
            backgroundProcessesKilled = killed,
            freedCacheMb = 0.0,
            ramBeforeMb = ramBeforeMb,
            ramAfterMb = ramAfterMb,
            removedPackages = if (removedSilently) listOf(pkg) else emptyList(),
            remainingRiskPackages = remainingRisks,
            systemDropperPackages = activeDroppers,
            preservedSafePackages = emptyList(),
            pendingGuidedUninstalls = if (removedSilently || info.isSystemApp) emptyList() else listOf(threat),
            hiddenSystemDroppers = hiddenDroppers,
            neutralizedFirmwareDroppers = hiddenDroppers,
            isRamSpoofed = ramSpoofed,
            durationMs = durationMs,
            healthStatus = healthStatus,
            firmwareCompromiseSignals = firmwareSignals
        )

        val prev = _summaryFlow.value
        val updatedRemaining = if (removedSilently) {
            prev.remainingRiskCount
        } else {
            (prev.remainingRiskCount + remainingRisks.size).coerceAtLeast(1)
        }
        val updatedDroppers = if (activeDroppers.isNotEmpty()) {
            (prev.droppersCount + activeDroppers.size).coerceAtLeast(1)
        } else {
            prev.droppersCount
        }
        val updatedSummary = CleanSummaryCache(
            healthStatus = DeviceCleanerPolicy.deriveHealthStatus(updatedRemaining, updatedDroppers, isDeviceOwner),
            remainingRiskCount = updatedRemaining,
            droppersCount = updatedDroppers,
            lastCleanEpochMs = System.currentTimeMillis(),
            freedMb = prev.freedMb
        )
        store.saveCleanSummaryOffline(updatedSummary)
        _summaryFlow.value = updatedSummary

        runCatching { apiClient.reportDeviceClean(report) }
        realtimeThreatListener?.invoke(threat, removedSilently)
        return threat
    }

    /**
     * Executa varredura e limpeza real segura.
     *
     * @param triggeredBy `"USER_CLICK"` ou `"REMOTE_COMMAND"`
     * @param visualStepDelayMs pequeno intervalo entre etapas no modal interativo (0 em comando remoto)
     * @param onStageProgress callback `(stepIndex 1..4, percent 0..100, label)`
     */
    fun executeClean(
        triggeredBy: String,
        visualStepDelayMs: Long = 0L,
        excludedPackages: Set<String> = emptySet(),
        onStageProgress: ((stepIndex: Int, percent: Int, label: String) -> Unit)? = null
    ): CleanExecutionReport {
        val startMs = SystemClock.elapsedRealtime()
        val ramSpoofed = isRamSpoofed()
        val ramBeforeMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        val authorizedTv = authorizedTvPackagesProvider()
        val activeTvPkg = activeTvPackageProvider()
        val basePolicy = activePolicy
        val policy = if (excludedPackages.isEmpty()) {
            basePolicy
        } else {
            basePolicy.copy(
                allowedFrontShortcutPackages = basePolicy.allowedFrontShortcutPackages + excludedPackages
            )
        }

        onStageProgress?.invoke(1, 20, "Analisando aplicativos e vírus ocultos…")
        val packages = collectInstalledPackages()
        val pkgByName = packages.associateBy { it.packageName }
        if (visualStepDelayMs > 0L) runCatching { Thread.sleep(visualStepDelayMs) }

        onStageProgress?.invoke(2, 50, "Verificando ameaças e protegendo seus apps…")
        val scan = DeviceCleanerPolicy.scanInstalledPackages(packages, authorizedTv, policy)
        if (visualStepDelayMs > 0L) runCatching { Thread.sleep(visualStepDelayMs) }

        onStageProgress?.invoke(3, 78, "Acelerando a TV e limpando arquivos temporários...")
        val killedCount = killAllThirdPartyBackgroundProcesses(
            packages = packages,
            activeTvPackage = activeTvPkg,
            authorizedTv = authorizedTv,
            triggeredBy = triggeredBy,
            policy = policy
        )
        val freedCacheMb = clearOwnTemporaryCachesMb() + clearExpiredDownloadedApksMb()

        val removedPackages = ArrayList<String>()
        val hiddenDroppers = ArrayList<String>()
        val pendingGuided = ArrayList<DetectedThreat>()

        if (isDeviceOwner) {
            applyDeviceOwnerShield()

            for (threat in scan.removableUserThreats) {
                val info = pkgByName[threat.packageName]
                try {
                    DeviceCleanerPolicy.assertUninstallableUserApp(
                        packageName = threat.packageName,
                        authorizedTvPackages = authorizedTv,
                        isSystemApp = info?.isSystemApp ?: threat.isSystemApp,
                        isCurrentLauncher = info?.isCurrentLauncher ?: false,
                        isActiveIme = info?.isActiveIme ?: false,
                        policy = policy
                    )
                    clearThreatAppDataAsDeviceOwner(threat.packageName)
                    if (uninstallSilentlyAsDeviceOwner(threat.packageName)) {
                        removedPackages.add(threat.packageName)
                    } else {
                        pendingGuided.add(threat)
                    }
                } catch (sec: SecurityException) {
                    Log.w(TAG, "Proteção anti-brick acionada: ${sec.message}")
                }
            }

            for (dropper in scan.firmwareDroppers) {
                val info = pkgByName[dropper.packageName]
                try {
                    DeviceCleanerPolicy.assertRemovable(
                        packageName = dropper.packageName,
                        authorizedTvPackages = authorizedTv,
                        isSystemApp = true,
                        isCurrentLauncher = info?.isCurrentLauncher ?: false,
                        isActiveIme = info?.isActiveIme ?: false,
                        policy = policy
                    )
                    if (hideSystemDropperAsDeviceOwner(dropper.packageName)) {
                        hiddenDroppers.add(dropper.packageName)
                    }
                } catch (sec: SecurityException) {
                    Log.w(TAG, "Proteção anti-brick em dropper acionada: ${sec.message}")
                }
            }
        } else {
            // Modo convencional sem Device Owner: nunca toca em /system; oferece fila guiada ACTION_DELETE
            for (threat in scan.removableUserThreats) {
                val info = pkgByName[threat.packageName]
                try {
                    DeviceCleanerPolicy.assertUninstallableUserApp(
                        packageName = threat.packageName,
                        authorizedTvPackages = authorizedTv,
                        isSystemApp = info?.isSystemApp ?: threat.isSystemApp,
                        isCurrentLauncher = info?.isCurrentLauncher ?: false,
                        isActiveIme = info?.isActiveIme ?: false,
                        policy = policy
                    )
                    pendingGuided.add(threat)
                } catch (sec: SecurityException) {
                    Log.w(TAG, "Ignorando pacote protegido na fila guiada: ${sec.message}")
                }
            }
        }

        if (visualStepDelayMs > 0L) runCatching { Thread.sleep(visualStepDelayMs) }
        onStageProgress?.invoke(4, 100, "Finalizando aceleração e verificação…")

        val ramAfterMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val durationMs = (SystemClock.elapsedRealtime() - startMs).toInt().coerceAtLeast(1)

        val remainingRiskPackages = pendingGuided.map { it.packageName }
        val activeDropperPackages = scan.firmwareDroppers
            .map { it.packageName }
            .filterNot { hiddenDroppers.contains(it) }
        val neutralizedDroppers = (scan.neutralizedFirmwareDroppers.map { it.packageName } + hiddenDroppers)
            .distinct()
            .sorted()

        val mode = when {
            isDeviceOwner -> "DEVICE_OWNER_SILENT"
            pendingGuided.isNotEmpty() -> "GUIDED_USER_UNINSTALL"
            else -> "CACHE_AND_PROCESS_ONLY"
        }

        val healthStatus = DeviceCleanerPolicy.deriveHealthStatus(
            remainingRiskCount = remainingRiskPackages.size,
            droppersCount = activeDropperPackages.size,
            isDeviceOwner = isDeviceOwner
        )

        val firmwareSignals = scanFirmwareCompromiseSignals()
        val report = CleanExecutionReport(
            mode = mode,
            triggeredBy = triggeredBy,
            isDeviceOwner = isDeviceOwner,
            totalAppsScanned = scan.totalAppsScanned,
            safeAppsPreserved = scan.preservedSafePackages.size,
            threatsDetected = scan.allThreats.size,
            threatsRemoved = removedPackages.size + hiddenDroppers.size,
            systemDroppersDetected = activeDropperPackages.size,
            backgroundProcessesKilled = killedCount,
            freedCacheMb = freedCacheMb,
            ramBeforeMb = ramBeforeMb,
            ramAfterMb = ramAfterMb,
            removedPackages = removedPackages + hiddenDroppers,
            remainingRiskPackages = remainingRiskPackages,
            systemDropperPackages = activeDropperPackages,
            preservedSafePackages = scan.preservedSafePackages,
            pendingGuidedUninstalls = pendingGuided,
            hiddenSystemDroppers = hiddenDroppers,
            neutralizedFirmwareDroppers = neutralizedDroppers,
            isRamSpoofed = ramSpoofed,
            durationMs = durationMs,
            healthStatus = healthStatus,
            firmwareCompromiseSignals = firmwareSignals
        )

        val effectiveFreedMb = DeviceCleanerPolicy.computeEffectiveFreedMemoryMb(
            freedCacheMb = freedCacheMb,
            ramBeforeMb = ramBeforeMb,
            ramAfterMb = ramAfterMb,
            ramSpoofed = ramSpoofed
        )
        val summaryCache = CleanSummaryCache(
            healthStatus = healthStatus,
            remainingRiskCount = remainingRiskPackages.size,
            droppersCount = activeDropperPackages.size,
            lastCleanEpochMs = System.currentTimeMillis(),
            freedMb = effectiveFreedMb
        )
        store.saveCleanSummaryOffline(summaryCache)
        _summaryFlow.value = summaryCache

        // Envia telemetria de limpeza ao backend SEMPRE via rede direta (NOT_VPN)
        runCatching { apiClient.reportDeviceClean(report) }

        return report
    }

    /**
     * Reavalia rapidamente após o usuário concluir a fila guiada de desinstalação (`ACTION_DELETE`)
     * e envia o relatório consolidado final para o backend.
     */
    fun finalizeAfterGuidedUninstall(
        initialRemovedCandidatePackages: List<String>,
        triggeredBy: String = "USER_CLICK"
    ): CleanExecutionReport {
        val ramSpoofed = isRamSpoofed()
        val ramBeforeMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val scan = scanDevice()
        val stillInstalled = scan.removableUserThreats.map { it.packageName }.toSet()
        val actuallyRemoved = initialRemovedCandidatePackages.filter { !stillInstalled.contains(it) }
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        val remaining = scan.removableUserThreats.map { it.packageName }
        val activeDroppers = scan.firmwareDroppers.map { it.packageName }
        val neutralizedDroppers = scan.neutralizedFirmwareDroppers.map { it.packageName }
        val healthStatus = DeviceCleanerPolicy.deriveHealthStatus(remaining.size, activeDroppers.size, isDeviceOwner)

        val firmwareSignals = scanFirmwareCompromiseSignals()
        val report = CleanExecutionReport(
            mode = "GUIDED_USER_UNINSTALL",
            triggeredBy = triggeredBy,
            isDeviceOwner = isDeviceOwner,
            totalAppsScanned = scan.totalAppsScanned,
            safeAppsPreserved = scan.preservedSafePackages.size,
            threatsDetected = scan.allThreats.size + actuallyRemoved.size,
            threatsRemoved = actuallyRemoved.size,
            systemDroppersDetected = activeDroppers.size,
            backgroundProcessesKilled = 0,
            freedCacheMb = 0.0,
            ramBeforeMb = ramBeforeMb,
            ramAfterMb = if (ramSpoofed) 0 else readAvailableRamMb(),
            removedPackages = actuallyRemoved,
            remainingRiskPackages = remaining,
            systemDropperPackages = activeDroppers,
            preservedSafePackages = scan.preservedSafePackages,
            pendingGuidedUninstalls = scan.removableUserThreats,
            hiddenSystemDroppers = emptyList(),
            neutralizedFirmwareDroppers = neutralizedDroppers,
            isRamSpoofed = ramSpoofed,
            durationMs = 250,
            healthStatus = healthStatus,
            firmwareCompromiseSignals = firmwareSignals
        )

        val summaryCache = CleanSummaryCache(
            healthStatus = healthStatus,
            remainingRiskCount = remaining.size,
            droppersCount = activeDroppers.size,
            lastCleanEpochMs = System.currentTimeMillis(),
            freedMb = _summaryFlow.value.freedMb
        )
        store.saveCleanSummaryOffline(summaryCache)
        _summaryFlow.value = summaryCache
        runCatching { apiClient.reportDeviceClean(report) }
        return report
    }

    /**
     * Varredura estritamente somente-leitura (zero-root, 0 risco de brick) de sinais de
     * firmware comprometido em `/system` ou `/data` (Vo1d, BADBOX, BB2DOOR, ROM `test-keys`
     * e vetor Kimwolf com ADB TCP exposto). Jamais tenta apagar ou modificar arquivos do sistema.
     */
    fun scanFirmwareCompromiseSignals(): List<String> {
        val candidatePaths = DeviceCleanerPolicy.VO1D_INDICATOR_PATHS +
            DeviceCleanerPolicy.BADBOX_INDICATOR_PATHS +
            DeviceCleanerPolicy.BB2DOOR_INDICATOR_PATHS
        val existingPaths = buildList {
            for (path in candidatePaths) {
                val exists = runCatching { File(path).exists() }.getOrDefault(false)
                if (exists) add(path)
            }
        }
        val adbEnabled = runCatching {
            Settings.Global.getInt(appContext.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
        }.getOrDefault(false)
        val adbTcpPort = readSystemPropertySafely("service.adb.tcp.port")?.toIntOrNull()
        val adbSecure = readSystemPropertySafely("ro.adb.secure")

        return DeviceCleanerPolicy.evaluateFirmwareCompromiseSignals(
            existingPaths = existingPaths,
            buildTags = Build.TAGS,
            adbEnabled = adbEnabled,
            adbTcpPort = adbTcpPort,
            adbSecure = adbSecure
        )
    }

    private fun readSystemPropertySafely(key: String): String? {
        return runCatching {
            val clazz = Class.forName("android.os.SystemProperties")
            val method = clazz.getMethod("get", String::class.java, String::class.java)
            (method.invoke(null, key, "") as? String)?.trim()?.takeIf { it.isNotEmpty() }
        }.getOrNull()
    }

    private fun collectInstalledPackages(): List<InstalledPackageInfo> {
        val pm = appContext.packageManager
        val defaultHomePkg = resolveCurrentHomePackage(pm)
        val activeImePkg = resolveActiveImePackage()
        val installedImePackages = resolveInstalledImePackages(pm)
        val launcherIconPackages = resolvePackagesWithLauncherIcons(pm)
        val authorizedTv = authorizedTvPackagesProvider()

        val installed: List<PackageInfo> = try {
            @Suppress("DEPRECATION")
            pm.getInstalledPackages(PackageManager.GET_PERMISSIONS)
        } catch (_: Exception) {
            try {
                @Suppress("DEPRECATION")
                pm.getInstalledPackages(0)
            } catch (_: Exception) {
                emptyList()
            }
        }

        val result = ArrayList<InstalledPackageInfo>(installed.size)
        for (pi in installed) {
            val info = buildInstalledPackageInfo(
                pm = pm,
                pi = pi,
                defaultHomePkg = defaultHomePkg,
                activeImePkg = activeImePkg,
                installedImePackages = installedImePackages,
                launcherIconPackages = launcherIconPackages,
                authorizedTvPackages = authorizedTv
            )
            if (info != null) result.add(info)
        }
        return result
    }

    private fun collectSingleInstalledPackage(packageName: String): InstalledPackageInfo? {
        val pm = appContext.packageManager
        val pi: PackageInfo = try {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(packageName, PackageManager.GET_PERMISSIONS)
        } catch (_: Exception) {
            try {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            } catch (_: Exception) {
                return null
            }
        }
        return buildInstalledPackageInfo(
            pm = pm,
            pi = pi,
            defaultHomePkg = resolveCurrentHomePackage(pm),
            activeImePkg = resolveActiveImePackage(),
            installedImePackages = resolveInstalledImePackages(pm),
            launcherIconPackages = null,
            authorizedTvPackages = authorizedTvPackagesProvider()
        )
    }

    private fun buildInstalledPackageInfo(
        pm: PackageManager,
        pi: PackageInfo,
        defaultHomePkg: String?,
        activeImePkg: String?,
        installedImePackages: Set<String>,
        launcherIconPackages: Set<String>?,
        authorizedTvPackages: Set<String>
    ): InstalledPackageInfo? {
        val pkg = pi.packageName ?: return null
        val appInfo = pi.applicationInfo
        val flags = appInfo?.flags ?: 0
        val isSystem = (flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
        val isUpdatedSystem = (flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
        val label = try {
            appInfo?.let { pm.getApplicationLabel(it)?.toString()?.trim() }.orEmpty().ifBlank { pkg }
        } catch (_: Exception) {
            pkg
        }
        val requestedArray = pi.requestedPermissions
        val requestedFlags = pi.requestedPermissionsFlags
        val perms = requestedArray?.filterNotNull()?.toSet().orEmpty()
        val policy = activePolicy
        val highRiskLower = policy.highRiskPermissions.map { it.trim().lowercase(Locale.ROOT) }.toSet()
        val grantedHighRisk = if (requestedArray != null && requestedFlags != null) {
            buildSet {
                val count = minOf(requestedArray.size, requestedFlags.size)
                for (i in 0 until count) {
                    val permName = requestedArray[i] ?: continue
                    val isGranted = (requestedFlags[i] and PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0
                    if (isGranted && permName.trim().lowercase(Locale.ROOT) in highRiskLower) {
                        add(permName)
                    }
                }
            }
        } else {
            emptySet()
        }

        val enabledSetting = try {
            pm.getApplicationEnabledSetting(pkg)
        } catch (_: Exception) {
            PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
        }
        val disabledBySetting = enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED ||
            enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER ||
            enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED
        val isEnabled = (appInfo?.enabled ?: true) && !disabledBySetting
        val isCurrentLauncher = pkg.equals(defaultHomePkg, ignoreCase = true) ||
            pkg.equals(appContext.packageName, ignoreCase = true)
        val isActiveIme = activeImePkg != null && pkg.equals(activeImePkg, ignoreCase = true)
        val isInstalledIme = isActiveIme || installedImePackages.contains(pkg.lowercase(Locale.ROOT))

        val hasLauncher = if (isSystem) {
            launcherIconPackages?.contains(pkg) ?: true
        } else {
            hasAnyLauncherActivity(pm, pkg, launcherIconPackages)
        }

        val isProtectedUserOrSystem = DeviceCleanerPolicy.isProtectedPackage(
            packageName = pkg,
            authorizedTvPackages = authorizedTvPackages,
            isSystemApp = isSystem,
            isCurrentLauncher = isCurrentLauncher,
            isActiveIme = isActiveIme,
            policy = policy
        )

        val hasDisabledLauncherActivity = if (!isSystem && !isProtectedUserOrSystem && !hasLauncher && !isInstalledIme && isEnabled) {
            detectSelfDisabledLauncherActivity(pm, pkg)
        } else {
            false
        }

        val embeddedProxyIndicators = if (!isSystem && !isProtectedUserOrSystem) {
            scanEmbeddedProxywareSdk(pm, pkg, appInfo)
        } else {
            emptyList()
        }

        return InstalledPackageInfo(
            packageName = pkg,
            label = label,
            isSystemApp = isSystem,
            isUpdatedSystemApp = isUpdatedSystem,
            requestedPermissions = perms,
            isCurrentLauncher = isCurrentLauncher,
            isActiveIme = isActiveIme,
            isEnabled = isEnabled,
            hasLauncherActivity = hasLauncher,
            isInstalledIme = isInstalledIme,
            hasDisabledLauncherActivity = hasDisabledLauncherActivity,
            grantedHighRiskPermissions = grantedHighRisk,
            embeddedProxySdkIndicators = embeddedProxyIndicators
        )
    }

    private fun resolveInstalledImePackages(pm: PackageManager): Set<String> {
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

    private fun detectSelfDisabledLauncherActivity(pm: PackageManager, pkg: String): Boolean {
        return runCatching {
            val disabledFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                PackageManager.MATCH_DISABLED_COMPONENTS
            } else {
                @Suppress("DEPRECATION")
                PackageManager.GET_DISABLED_COMPONENTS
            }
            val launcherIntents = listOf(
                Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg),
                Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER).setPackage(pkg)
            )
            val declaredLauncherActivities = HashSet<String>()
            for (intent in launcherIntents) {
                @Suppress("DEPRECATION")
                val resolved = pm.queryIntentActivities(intent, disabledFlag)
                for (ri in resolved) {
                    val actName = ri.activityInfo?.name?.trim()
                    if (!actName.isNullOrEmpty()) {
                        declaredLauncherActivities.add(actName)
                    }
                }
            }
            if (declaredLauncherActivities.isEmpty()) return@runCatching false

            val pkgInfo = try {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES or disabledFlag)
            } catch (_: Exception) {
                null
            }
            val activities = pkgInfo?.activities.orEmpty()
            for (act in activities) {
                val actName = act.name ?: continue
                if (!declaredLauncherActivities.contains(actName)) continue
                val compState = runCatching {
                    pm.getComponentEnabledSetting(ComponentName(pkg, actName))
                }.getOrDefault(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)
                if (compState == PackageManager.COMPONENT_ENABLED_STATE_DISABLED || !act.enabled) {
                    return@runCatching true
                }
            }
            // Se há activity de launcher declarada com MATCH_DISABLED_COMPONENTS mas não apareceu como ativa
            true
        }.getOrDefault(false)
    }

    private fun scanEmbeddedProxywareSdk(
        pm: PackageManager,
        pkg: String,
        appInfo: ApplicationInfo?
    ): List<String> {
        val nativeLibs = runCatching {
            val dirPath = appInfo?.nativeLibraryDir?.trim().orEmpty()
            if (dirPath.isEmpty()) emptyList() else File(dirPath).list()?.toList().orEmpty()
        }.getOrDefault(emptyList())

        val components = runCatching {
            val info = @Suppress("DEPRECATION") pm.getPackageInfo(
                pkg,
                PackageManager.GET_SERVICES or PackageManager.GET_RECEIVERS
            )
            buildList {
                info.services?.forEach { svc -> svc.name?.let { add(it) } }
                info.receivers?.forEach { rcv -> rcv.name?.let { add(it) } }
            }
        }.getOrDefault(emptyList())

        return DeviceCleanerPolicy.detectEmbeddedProxywareIndicators(nativeLibs, components)
    }

    private fun resolvePackagesWithLauncherIcons(pm: PackageManager): Set<String>? {
        val result = HashSet<String>()
        var anySucceeded = false
        val intents = listOf(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER)
        )
        for (intent in intents) {
            try {
                @Suppress("DEPRECATION")
                val resolved = pm.queryIntentActivities(intent, 0)
                anySucceeded = true
                for (ri in resolved) {
                    val pkg = ri.activityInfo?.packageName?.trim()
                    if (!pkg.isNullOrEmpty()) result.add(pkg)
                }
            } catch (_: Exception) {
            }
        }
        return if (anySucceeded && result.isNotEmpty()) result else null
    }

    private fun hasAnyLauncherActivity(
        pm: PackageManager,
        pkg: String,
        precomputed: Set<String>?
    ): Boolean {
        if (precomputed != null && precomputed.contains(pkg)) return true
        val standard = runCatching { pm.getLaunchIntentForPackage(pkg) != null }.getOrNull()
        if (standard == true) return true
        val leanback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            runCatching { pm.getLeanbackLaunchIntentForPackage(pkg) != null }.getOrNull()
        } else {
            false
        }
        if (leanback == true) return true
        // Se todas as consultas falharam (ex.: erro de IPC), assume true para evitar falso positivo
        if (standard == null && leanback == null && precomputed == null) return true
        return false
    }

    private fun resolveCurrentHomePackage(pm: PackageManager): String? {
        return try {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            @Suppress("DEPRECATION")
            pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveActiveImePackage(): String? {
        return try {
            val raw = Settings.Secure.getString(appContext.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
            raw?.substringBefore('/')?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    private fun killAllThirdPartyBackgroundProcesses(
        packages: List<InstalledPackageInfo>,
        activeTvPackage: String?,
        authorizedTv: Set<String>,
        triggeredBy: String,
        policy: CleanerPolicyConfig
    ): Int {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return 0
        val selfPkg = appContext.packageName
        val isRemoteClean = triggeredBy == "REMOTE_COMMAND"
        var killed = 0
        for (info in packages) {
            val pkg = info.packageName.trim()
            if (isRemoteClean && authorizedTv.any { it.equals(pkg, ignoreCase = true) }) continue
            if (!DeviceCleanerPolicy.isBackgroundProcessKillable(
                    info = info,
                    activeTvPackage = activeTvPackage,
                    selfPackageName = selfPkg,
                    policy = policy
                )
            ) {
                continue
            }
            if (runCatching { am.killBackgroundProcesses(pkg) }.isSuccess) {
                killed++
            }
        }
        return killed
    }

    private fun clearOwnTemporaryCachesMb(): Double {
        var bytesFreed = 0L
        val dirs = listOfNotNull(
            File(appContext.cacheDir, "wl_images"),
            File(appContext.cacheDir, "updates"),
            appContext.externalCacheDir
        )
        for (dir in dirs) {
            if (dir.exists()) {
                bytesFreed += deleteChildrenReturningBytes(dir)
            }
        }

        // Remove APKs antigos ou temporários baixados pelo próprio NewLauncher na raiz do cacheDir
        bytesFreed += deleteMatchingFilesReturningBytes(appContext.cacheDir) { file ->
            val lower = file.name.lowercase()
            lower.endsWith(".apk") || lower.endsWith(".part") || lower.endsWith(".tmp")
        }

        // Limpa arquivos temporários não críticos de codeCacheDir (preservando bytecode ativo .dex/.oat/.odex/.vdex/.art)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            runCatching {
                val codeCache = appContext.codeCacheDir
                if (codeCache != null && codeCache.exists()) {
                    bytesFreed += deleteNonCriticalCodeCacheReturningBytes(codeCache)
                }
            }
        }

        return bytesFreed.toDouble() / (1024.0 * 1024.0)
    }

    private fun clearExpiredTemporaryCachesMb(maxAgeMs: Long = EXPIRED_CACHE_MAX_AGE_MS): Double {
        val cutoffMs = System.currentTimeMillis() - maxAgeMs
        var bytesFreed = 0L
        val dirs = listOfNotNull(
            File(appContext.cacheDir, "updates"),
            appContext.externalCacheDir
        )
        for (dir in dirs) {
            if (dir.exists()) {
                bytesFreed += deleteExpiredChildrenReturningBytes(dir, cutoffMs)
            }
        }
        val wlImagesDir = File(appContext.cacheDir, "wl_images")
        if (wlImagesDir.exists()) {
            bytesFreed += deleteExpiredChildrenReturningBytes(wlImagesDir, System.currentTimeMillis() - (maxAgeMs * 3L))
        }
        bytesFreed += deleteMatchingFilesReturningBytes(appContext.cacheDir) { file ->
            val lower = file.name.lowercase()
            val isTemp = lower.endsWith(".apk") || lower.endsWith(".part") || lower.endsWith(".tmp")
            isTemp && file.lastModified() in 1L..cutoffMs
        }
        val expiredApkMb = runCatching { clearExpiredDownloadedApksMb() }.getOrDefault(0.0)
        return (bytesFreed.toDouble() / (1024.0 * 1024.0)) + expiredApkMb
    }

    /**
     * [v5.0.0] Remove APKs/parciais vencidos (> 24h nos diretórios do app e > 7 dias em Downloads público
     * quando acessível sem pedir permissão). NUNCA apaga documentos, fotos, vídeos ou outros arquivos do usuário!
     */
    fun clearExpiredDownloadedApksMb(nowEpochMs: Long = System.currentTimeMillis()): Double {
        val internalDirs = listOfNotNull(
            File(appContext.cacheDir, "updates"),
            appContext.externalCacheDir,
            runCatching { appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) }.getOrNull()
        )
        val publicDownloads = runCatching {
            @Suppress("DEPRECATION")
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        }.getOrNull()
        val freedBytes = cleanExpiredApksInDirs(
            internalDirs = internalDirs,
            publicDownloadsDir = publicDownloads,
            nowEpochMs = nowEpochMs
        )
        return freedBytes.toDouble() / (1024.0 * 1024.0)
    }

    private fun deleteChildrenReturningBytes(dir: File): Long {
        var freed = 0L
        val children = dir.listFiles() ?: return 0L
        for (child in children) {
            if (child.isDirectory) {
                freed += deleteChildrenReturningBytes(child)
                runCatching { child.delete() }
            } else {
                val len = child.length()
                if (runCatching { child.delete() }.getOrDefault(false)) {
                    freed += len
                }
            }
        }
        return freed
    }

    private fun deleteExpiredChildrenReturningBytes(dir: File, cutoffEpochMs: Long): Long {
        var freed = 0L
        val children = dir.listFiles() ?: return 0L
        for (child in children) {
            if (child.isDirectory) {
                freed += deleteExpiredChildrenReturningBytes(child, cutoffEpochMs)
                if (child.listFiles().isNullOrEmpty()) {
                    runCatching { child.delete() }
                }
            } else if (child.lastModified() in 1L..cutoffEpochMs) {
                val len = child.length()
                if (runCatching { child.delete() }.getOrDefault(false)) {
                    freed += len
                }
            }
        }
        return freed
    }

    private fun deleteMatchingFilesReturningBytes(dir: File?, predicate: (File) -> Boolean): Long {
        if (dir == null || !dir.exists()) return 0L
        var freed = 0L
        val children = dir.listFiles() ?: return 0L
        for (child in children) {
            if (child.isFile && predicate(child)) {
                val len = child.length()
                if (runCatching { child.delete() }.getOrDefault(false)) {
                    freed += len
                }
            }
        }
        return freed
    }

    private fun deleteNonCriticalCodeCacheReturningBytes(dir: File): Long {
        var freed = 0L
        val children = dir.listFiles() ?: return 0L
        for (child in children) {
            val lower = child.name.lowercase()
            if (lower.endsWith(".dex") || lower.endsWith(".oat") || lower.endsWith(".odex") ||
                lower.endsWith(".vdex") || lower.endsWith(".art")
            ) {
                continue
            }
            if (child.isDirectory) {
                freed += deleteNonCriticalCodeCacheReturningBytes(child)
                if (child.listFiles().isNullOrEmpty()) {
                    runCatching { child.delete() }
                }
            } else {
                val len = child.length()
                if (runCatching { child.delete() }.getOrDefault(false)) {
                    freed += len
                }
            }
        }
        return freed
    }

    private fun clearThreatAppDataAsDeviceOwner(packageName: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
        return try {
            val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            if (!dpm.isDeviceOwnerApp(appContext.packageName)) return false
            val admin = NewLauncherDeviceAdminReceiver.getComponentName(appContext)
            val latch = CountDownLatch(1)
            val cleared = AtomicBoolean(false)
            dpm.clearApplicationUserData(
                admin,
                packageName,
                { runnable -> runnable.run() },
                DevicePolicyManager.OnClearApplicationUserDataListener { _, succeeded ->
                    cleared.set(succeeded)
                    latch.countDown()
                }
            )
            latch.await(2_000L, TimeUnit.MILLISECONDS)
            cleared.get()
        } catch (e: Exception) {
            Log.w(TAG, "Não foi possível limpar dados de $packageName antes da remoção: ${e.message}")
            false
        }
    }

    private fun isPackageStillInstalled(packageName: String): Boolean {
        return try {
            @Suppress("DEPRECATION")
            appContext.packageManager.getPackageInfo(packageName, 0)
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        } catch (_: Exception) {
            true
        }
    }

    private fun uninstallSilentlyAsDeviceOwner(packageName: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
        val action = "com.newlauncher.tv.ACTION_UNINSTALL_RESULT.${System.nanoTime()}"
        val latch = CountDownLatch(1)
        val statusHolder = AtomicInteger(Int.MIN_VALUE)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val status = intent?.getIntExtra(
                    PackageInstaller.EXTRA_STATUS,
                    PackageInstaller.STATUS_FAILURE
                ) ?: PackageInstaller.STATUS_FAILURE
                statusHolder.set(status)
                latch.countDown()
            }
        }
        var registered = false
        return try {
            ContextCompat.registerReceiver(
                appContext,
                receiver,
                IntentFilter(action),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            registered = true

            val intent = Intent(action).setPackage(appContext.packageName)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pending = PendingIntent.getBroadcast(
                appContext,
                packageName.hashCode() and 0x7FFF,
                intent,
                flags
            )
            appContext.packageManager.packageInstaller.uninstall(packageName, pending.intentSender)

            val received = latch.await(UNINSTALL_CONFIRM_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            if (received && statusHolder.get() == PackageInstaller.STATUS_SUCCESS) {
                true
            } else {
                // Fallback seguro: só confirma sucesso se o pacote realmente não existir mais no sistema
                !isPackageStillInstalled(packageName)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Falha na desinstalação silenciosa de $packageName: ${e.message}")
            !isPackageStillInstalled(packageName)
        } finally {
            if (registered) {
                runCatching { appContext.unregisterReceiver(receiver) }
            }
        }
    }

    private fun hideSystemDropperAsDeviceOwner(packageName: String): Boolean {
        return try {
            val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            if (!dpm.isDeviceOwnerApp(appContext.packageName)) return false
            val admin = NewLauncherDeviceAdminReceiver.getComponentName(appContext)
            dpm.setApplicationHidden(admin, packageName, true)
        } catch (e: Exception) {
            Log.w(TAG, "Não foi possível ocultar dropper $packageName: ${e.message}")
            false
        }
    }

    fun isRamSpoofed(): Boolean {
        return try {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
            val mi = ActivityManager.MemoryInfo()
            am.getMemoryInfo(mi)
            DeviceCleanerPolicy.isRamSpoofed(
                totalMemBytes = mi.totalMem,
                has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
            )
        } catch (_: Exception) {
            false
        }
    }

    private fun readAvailableRamMb(): Int {
        return try {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return 0
            val mi = ActivityManager.MemoryInfo()
            am.getMemoryInfo(mi)
            (mi.availMem / (1024L * 1024L)).toInt().coerceAtLeast(0)
        } catch (_: Exception) {
            0
        }
    }

    companion object {
        private const val TAG = "DeviceCleanerEngine"
        private const val UNINSTALL_CONFIRM_TIMEOUT_MS = 4_000L
        private const val EXPIRED_CACHE_MAX_AGE_MS = 24L * 60L * 60L * 1000L
        private const val PUBLIC_DOWNLOADS_APK_MAX_AGE_MS = 7L * 24L * 60L * 60L * 1000L

        /**
         * Helper 100% puro JVM (testável com TemporaryFolder): remove apenas `*.apk`/`*.part`/`*.tmp`
         * expirados (>24h) nos diretórios internos do app e apenas `*.apk` expirados (>7 dias) em
         * Downloads público, preservando integralmente qualquer mídia ou documento não-APK.
         */
        fun cleanExpiredApksInDirs(
            internalDirs: List<File>,
            publicDownloadsDir: File? = null,
            nowEpochMs: Long = System.currentTimeMillis(),
            internalMaxAgeMs: Long = EXPIRED_CACHE_MAX_AGE_MS,
            publicApkMaxAgeMs: Long = PUBLIC_DOWNLOADS_APK_MAX_AGE_MS
        ): Long {
            var freedBytes = 0L
            val internalCutoff = nowEpochMs - internalMaxAgeMs
            for (dir in internalDirs) {
                if (!dir.exists() || !dir.isDirectory) continue
                val files = runCatching { dir.listFiles() }.getOrNull() ?: continue
                for (f in files) {
                    if (!f.isFile) continue
                    val lower = f.name.lowercase(Locale.ROOT)
                    val isApkOrTemp = lower.endsWith(".apk") || lower.endsWith(".part") || lower.endsWith(".tmp")
                    if (isApkOrTemp && f.lastModified() in 1L..internalCutoff) {
                        val len = f.length().coerceAtLeast(0L)
                        if (runCatching { f.delete() }.getOrDefault(false)) {
                            freedBytes += len
                        }
                    }
                }
            }

            if (publicDownloadsDir != null && publicDownloadsDir.exists() && publicDownloadsDir.isDirectory) {
                val publicCutoff = nowEpochMs - publicApkMaxAgeMs
                val files = runCatching { publicDownloadsDir.listFiles() }.getOrNull().orEmpty()
                for (f in files) {
                    if (!f.isFile) continue
                    val lower = f.name.lowercase(Locale.ROOT)
                    // NUNCA toca em mídia/documentos no Downloads público — EXCLUSIVAMENTE *.apk antigos (>7 dias)
                    if (lower.endsWith(".apk") && f.lastModified() in 1L..publicCutoff) {
                        val len = f.length().coerceAtLeast(0L)
                        if (runCatching { f.delete() }.getOrDefault(false)) {
                            freedBytes += len
                        }
                    }
                }
            }
            return freedBytes
        }
    }
}
