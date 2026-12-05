package com.newlauncher.tv.storage

import android.app.AppOpsManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.os.storage.StorageManager
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import com.newlauncher.tv.core.DiagnosticEventLog
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlin.math.round

data class StorageTopAppItem(
    val packageName: String,
    val label: String,
    val totalMb: Double,
    val appMb: Double,
    val dataMb: Double?,
    val cacheMb: Double?,
    val isSystem: Boolean,
    val isTvApp: Boolean,
    val isRisk: Boolean = false,
    val estimated: Boolean,
    val lastUsedAt: String? = null
) {
    fun toJson(): JSONObject {
        return JSONObject().apply {
            put("package_name", packageName)
            put("label", label.take(80))
            put("total_mb", round2(totalMb))
            put("app_mb", round2(appMb))
            put("data_mb", dataMb?.let { round2(it) } ?: JSONObject.NULL)
            put("cache_mb", cacheMb?.let { round2(it) } ?: JSONObject.NULL)
            put("is_system", isSystem)
            put("is_tv_app", isTvApp)
            put("is_risk", isRisk)
            put("estimated", estimated)
            put("last_used_at", lastUsedAt ?: JSONObject.NULL)
        }
    }

    companion object {
        private fun round2(v: Double): Double = round(v.coerceAtLeast(0.0) * 100.0) / 100.0
    }
}

/**
 * Coletor de Ranking Top 15 Apps por Consumo de Armazenamento & Cache (API 21–35, 100% Zero-Root).
 *
 * - API 26+ com `PACKAGE_USAGE_STATS`: usa `StorageStatsManager` + `UsageStatsManager` (`estimated = false`).
 * - Fallback API 21–25 (ex.: Rockchip 7.1) ou API 26+ sem permissão: estima via tamanho dos APKs/libs
 *   (`estimated = true`, `cache_mb = null`, `data_mb = null`), respeitando orçamento de tempo de 2.500ms.
 */
class AppStorageAndUsageCollector(context: Context) {

    private val appContext = context.applicationContext

    @Volatile
    private var cachedTopApps: List<StorageTopAppItem> = emptyList()

    @Volatile
    private var lastCollectedAtMs: Long = 0L

    fun hasUsageStatsPermission(): Boolean = hasUsageStatsPermission(appContext)

    fun getCachedOrCollectForHeartbeat(
        tvAppPackage: String,
        cleanerPolicy: CleanerPolicyConfig,
        nowMs: Long = System.currentTimeMillis(),
        forceRefresh: Boolean = false
    ): List<StorageTopAppItem>? {
        val elapsed = nowMs - lastCollectedAtMs
        if (!forceRefresh && lastCollectedAtMs > 0L && elapsed < HEARTBEAT_STORAGE_INTERVAL_MS) {
            return null
        }
        return collectTopApps(tvAppPackage, cleanerPolicy, nowMs = nowMs)
    }

    fun collectTopApps(
        tvAppPackage: String,
        cleanerPolicy: CleanerPolicyConfig = CleanerPolicyConfig(),
        maxItems: Int = MAX_TOP_APPS,
        budgetMs: Long = DEFAULT_BUDGET_MS,
        nowMs: Long = System.currentTimeMillis()
    ): List<StorageTopAppItem> {
        val startedElapsed = SystemClock.elapsedRealtime()
        val pm = appContext.packageManager
        val usageAllowed = hasUsageStatsPermission(appContext)
        val normalizedTvPkg = tvAppPackage.trim()

        val lastUsedByPkg: Map<String, Long> = if (usageAllowed && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
            queryRecentLastUsedMapSafely(nowMs)
        } else {
            emptyMap()
        }

        val storageStatsManager = if (usageAllowed && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { appContext.getSystemService(Context.STORAGE_STATS_SERVICE) as? StorageStatsManager }.getOrNull()
        } else {
            null
        }

        val installedApps: List<ApplicationInfo> = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getInstalledApplications(0)
            }
        }.getOrDefault(emptyList())

        val collected = ArrayList<StorageTopAppItem>(installedApps.size.coerceAtMost(128))
        val userHandle = Process.myUserHandle()

        for (appInfo in installedApps) {
            if ((SystemClock.elapsedRealtime() - startedElapsed) > budgetMs) {
                break
            }
            val pkg = appInfo.packageName?.trim().orEmpty()
            if (pkg.isEmpty()) continue

            val isSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
            val isTvApp = normalizedTvPkg.isNotEmpty() && pkg.equals(normalizedTvPkg, ignoreCase = true)
            val isRisk = DeviceCleanerPolicy.matchesKnownRisk(pkg, cleanerPolicy)
            val isSelf = pkg.equals(appContext.packageName, ignoreCase = true)

            // Prioriza apps de usuário, app de TV, próprio launcher e riscos conhecidos; inclui sistema só se tiver storage relevante
            val label = runCatching { pm.getApplicationLabel(appInfo)?.toString()?.trim() }
                .getOrNull().orEmpty().ifBlank { pkg }

            val lastUsedMs = lastUsedByPkg[pkg]
            val lastUsedIso = if (lastUsedMs != null && lastUsedMs > 0L) {
                DiagnosticEventLog.formatIsoUtc(lastUsedMs)
            } else {
                null
            }

            var item: StorageTopAppItem? = null
            if (storageStatsManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                item = runCatching {
                    val stats = storageStatsManager.queryStatsForPackage(
                        StorageManager.UUID_DEFAULT,
                        pkg,
                        userHandle
                    )
                    val appMb = bytesToMb(stats.appBytes)
                    val cacheMb = bytesToMb(stats.cacheBytes)
                    // dataBytes em Android inclui cacheBytes; separa dados líquidos para precisão
                    val netDataBytes = (stats.dataBytes - stats.cacheBytes).coerceAtLeast(0L)
                    val dataMb = bytesToMb(netDataBytes)
                    val totalMb = bytesToMb(stats.appBytes + stats.dataBytes)
                    StorageTopAppItem(
                        packageName = pkg,
                        label = label,
                        totalMb = totalMb,
                        appMb = appMb,
                        dataMb = dataMb,
                        cacheMb = cacheMb,
                        isSystem = isSystem,
                        isTvApp = isTvApp,
                        isRisk = isRisk,
                        estimated = false,
                        lastUsedAt = lastUsedIso
                    )
                }.getOrNull()
            }

            if (item == null) {
                val estBytes = estimateAppBytesFallback(appInfo, isSelf)
                if (estBytes > 0L || isTvApp || isRisk || isSelf) {
                    val appMb = bytesToMb(estBytes)
                    val selfCacheMb = if (isSelf) bytesToMb(dirSizeBounded(appContext.cacheDir)) else null
                    val totalMb = appMb + (selfCacheMb ?: 0.0)
                    item = StorageTopAppItem(
                        packageName = pkg,
                        label = label,
                        totalMb = totalMb,
                        appMb = appMb,
                        dataMb = null,
                        cacheMb = selfCacheMb,
                        isSystem = isSystem,
                        isTvApp = isTvApp,
                        isRisk = isRisk,
                        estimated = true,
                        lastUsedAt = lastUsedIso
                    )
                }
            }

            if (item != null && (item.totalMb >= 0.5 || isTvApp || isRisk || isSelf)) {
                collected.add(item)
            }
        }

        val ranked = rankTopApps(collected, maxItems)
        cachedTopApps = ranked
        lastCollectedAtMs = nowMs
        return ranked
    }

    fun getLastCachedTopApps(): List<StorageTopAppItem> = cachedTopApps

    private fun queryRecentLastUsedMapSafely(nowMs: Long): Map<String, Long> {
        return runCatching {
            val usm = appContext.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                ?: return@runCatching emptyMap()
            val start = (nowMs - SEVEN_DAYS_MS).coerceAtLeast(0L)
            val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_WEEKLY, start, nowMs).orEmpty()
            val out = HashMap<String, Long>(stats.size)
            for (s in stats) {
                val p = s.packageName?.trim().orEmpty()
                if (p.isEmpty() || s.lastTimeUsed <= 0L) continue
                val prev = out[p] ?: 0L
                if (s.lastTimeUsed > prev) out[p] = s.lastTimeUsed
            }
            out
        }.getOrDefault(emptyMap())
    }

    private fun estimateAppBytesFallback(appInfo: ApplicationInfo, isSelf: Boolean): Long {
        var bytes = 0L
        runCatching {
            val src = appInfo.publicSourceDir?.trim().orEmpty()
            if (src.isNotEmpty()) bytes += File(src).length().coerceAtLeast(0L)
        }
        runCatching {
            appInfo.splitPublicSourceDirs?.forEach { p ->
                if (!p.isNullOrBlank()) bytes += File(p).length().coerceAtLeast(0L)
            }
        }
        runCatching {
            val libDir = appInfo.nativeLibraryDir?.trim().orEmpty()
            if (libDir.isNotEmpty()) {
                bytes += dirSizeBounded(File(libDir), maxDepth = 2)
            }
        }
        if (isSelf) {
            runCatching { bytes += dirSizeBounded(appContext.filesDir, maxDepth = 2) }
        }
        return bytes.coerceAtLeast(0L)
    }

    private fun dirSizeBounded(dir: File?, maxDepth: Int = 2, depth: Int = 0): Long {
        if (dir == null || !dir.exists() || depth > maxDepth) return 0L
        val children = dir.listFiles() ?: return 0L
        var total = 0L
        for (c in children) {
            total += if (c.isDirectory) {
                dirSizeBounded(c, maxDepth, depth + 1)
            } else {
                c.length().coerceAtLeast(0L)
            }
        }
        return total
    }

    companion object {
        const val MAX_TOP_APPS: Int = 15
        const val DEFAULT_BUDGET_MS: Long = 2_500L
        const val HEARTBEAT_STORAGE_INTERVAL_MS: Long = 15L * 60L * 1000L
        private const val SEVEN_DAYS_MS: Long = 7L * 24L * 60L * 60L * 1000L

        fun bytesToMb(bytes: Long): Double = bytes.coerceAtLeast(0L).toDouble() / (1024.0 * 1024.0)

        fun hasUsageStatsPermission(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false
            return runCatching {
                val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
                    ?: return@runCatching false
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    appOps.unsafeCheckOpNoThrow(
                        AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(),
                        context.packageName
                    )
                } else {
                    @Suppress("DEPRECATION")
                    appOps.checkOpNoThrow(
                        AppOpsManager.OPSTR_GET_USAGE_STATS,
                        Process.myUid(),
                        context.packageName
                    )
                }
                mode == AppOpsManager.MODE_ALLOWED
            }.getOrDefault(false)
        }

        fun rankTopApps(items: List<StorageTopAppItem>, limit: Int = MAX_TOP_APPS): List<StorageTopAppItem> {
            val cap = limit.coerceIn(1, 50)
            return items
                .distinctBy { it.packageName.trim().lowercase(Locale.ROOT) }
                .sortedWith(
                    compareByDescending<StorageTopAppItem> { it.totalMb }
                        .thenByDescending { it.isTvApp }
                        .thenBy { it.label.lowercase(Locale.ROOT) }
                )
                .take(cap)
        }

        fun toJsonArray(items: List<StorageTopAppItem>): JSONArray {
            val arr = JSONArray()
            for (item in items) {
                arr.put(item.toJson())
            }
            return arr
        }
    }
}
