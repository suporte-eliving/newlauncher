package com.newlauncher.tv.cleaner

import android.app.ActivityManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.system.BackendApiClient
import com.newlauncher.tv.system.DeviceCredentialsStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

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
    val healthStatus: CleanerHealthStatus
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
        durationMs = durationMs
    )
}

/**
 * Motor Android do Limpar TV (On-Device Safe Cleaner).
 *
 * REGRAS INEGOCIÁVEIS:
 * - JAMAIS ativa ou depende da Smart VPN.
 * - Verifica [DeviceCleanerPolicy.assertRemovable] antes de qualquer desinstalação, ocultação ou kill.
 * - Reporta `POST /api/v1/device/clean-report` exclusivamente via rota física direta (`DirectNetworkHttpClient`).
 */
class DeviceCleanerEngine(
    context: Context,
    private val store: DeviceCredentialsStore,
    private val apiClient: BackendApiClient,
    private val authorizedTvPackagesProvider: () -> Set<String>
) {
    private val appContext = context.applicationContext

    @Volatile
    private var activePolicy: CleanerPolicyConfig = store.loadCleanerPolicyOffline()

    private val _summaryFlow = MutableStateFlow(store.loadCleanSummaryOffline())
    val summaryFlow: StateFlow<CleanSummaryCache> = _summaryFlow.asStateFlow()

    fun updatePolicy(policy: CleanerPolicyConfig?) {
        if (policy == null) return
        activePolicy = policy
        store.saveCleanerPolicyOffline(policy)
    }

    fun getCurrentPolicy(): CleanerPolicyConfig = activePolicy

    fun scanDevice(): CleanScanSummary {
        val packages = collectInstalledPackages()
        val authorizedTv = authorizedTvPackagesProvider()
        return DeviceCleanerPolicy.scanInstalledPackages(packages, authorizedTv, activePolicy)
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
        onStageProgress: ((stepIndex: Int, percent: Int, label: String) -> Unit)? = null
    ): CleanExecutionReport {
        val startMs = SystemClock.elapsedRealtime()
        val ramSpoofed = isRamSpoofed()
        val ramBeforeMb = if (ramSpoofed) 0 else readAvailableRamMb()
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        val authorizedTv = authorizedTvPackagesProvider()
        val policy = activePolicy

        onStageProgress?.invoke(1, 20, "Analisando aplicativos instalados…")
        val packages = collectInstalledPackages()
        val pkgByName = packages.associateBy { it.packageName }
        if (visualStepDelayMs > 0L) runCatching { Thread.sleep(visualStepDelayMs) }

        onStageProgress?.invoke(2, 50, "Verificando ameaças e preservando sua TV…")
        val scan = DeviceCleanerPolicy.scanInstalledPackages(packages, authorizedTv, policy)
        if (visualStepDelayMs > 0L) runCatching { Thread.sleep(visualStepDelayMs) }

        onStageProgress?.invoke(3, 78, "Liberando memória e limpando arquivos temporários…")
        val killedCount = killUntrustedBackgroundProcesses(scan.removableUserThreats, pkgByName, authorizedTv, policy)
        val freedCacheMb = clearOwnTemporaryCachesMb()

        val removedPackages = ArrayList<String>()
        val hiddenDroppers = ArrayList<String>()
        val pendingGuided = ArrayList<DetectedThreat>()

        if (isDeviceOwner) {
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
        onStageProgress?.invoke(4, 100, "Finalizando verificação de segurança…")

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
            healthStatus = healthStatus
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
            healthStatus = healthStatus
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

    private fun collectInstalledPackages(): List<InstalledPackageInfo> {
        val pm = appContext.packageManager
        val defaultHomePkg = resolveCurrentHomePackage(pm)
        val activeImePkg = resolveActiveImePackage()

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
            val pkg = pi.packageName ?: continue
            val appInfo = pi.applicationInfo
            val flags = appInfo?.flags ?: 0
            val isSystem = (flags and ApplicationInfo.FLAG_SYSTEM) != 0
            val isUpdatedSystem = (flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
            val label = try {
                appInfo?.let { pm.getApplicationLabel(it)?.toString()?.trim() }.orEmpty().ifBlank { pkg }
            } catch (_: Exception) {
                pkg
            }
            val perms = pi.requestedPermissions?.filterNotNull()?.toSet().orEmpty()
            val enabledSetting = try {
                pm.getApplicationEnabledSetting(pkg)
            } catch (_: Exception) {
                PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
            }
            val disabledBySetting = enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED ||
                enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER ||
                enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED
            val isEnabled = (appInfo?.enabled ?: true) && !disabledBySetting

            result.add(
                InstalledPackageInfo(
                    packageName = pkg,
                    label = label,
                    isSystemApp = isSystem,
                    isUpdatedSystemApp = isUpdatedSystem,
                    requestedPermissions = perms,
                    isCurrentLauncher = pkg == defaultHomePkg || pkg == appContext.packageName,
                    isActiveIme = activeImePkg != null && pkg == activeImePkg,
                    isEnabled = isEnabled
                )
            )
        }
        return result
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

    private fun killUntrustedBackgroundProcesses(
        threats: List<DetectedThreat>,
        pkgByName: Map<String, InstalledPackageInfo>,
        authorizedTv: Set<String>,
        policy: CleanerPolicyConfig
    ): Int {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return 0
        var killed = 0
        for (threat in threats) {
            val info = pkgByName[threat.packageName]
            try {
                DeviceCleanerPolicy.assertRemovable(
                    packageName = threat.packageName,
                    authorizedTvPackages = authorizedTv,
                    isSystemApp = info?.isSystemApp ?: threat.isSystemApp,
                    isCurrentLauncher = info?.isCurrentLauncher ?: false,
                    isActiveIme = info?.isActiveIme ?: false,
                    policy = policy
                )
                am.killBackgroundProcesses(threat.packageName)
                killed++
            } catch (_: Exception) {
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
        return bytesFreed.toDouble() / (1024.0 * 1024.0)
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

    private fun uninstallSilentlyAsDeviceOwner(packageName: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
        return try {
            val intent = Intent("com.newlauncher.tv.ACTION_UNINSTALL_RESULT")
                .setPackage(appContext.packageName)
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
            true
        } catch (e: Exception) {
            Log.w(TAG, "Falha na desinstalação silenciosa de $packageName: ${e.message}")
            false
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
    }
}
