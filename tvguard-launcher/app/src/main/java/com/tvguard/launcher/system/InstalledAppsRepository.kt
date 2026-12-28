package com.tvguard.launcher.system

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import com.tvguard.launcher.core.AppResolver
import com.tvguard.launcher.core.LaunchableApp

class InstalledAppsRepository(private val context: Context) {

    private val pm: PackageManager = context.packageManager

    fun queryLaunchableApps(): List<LaunchableApp> {
        val byPkg = LinkedHashMap<String, LaunchableApp>()

        fun collect(category: String, isLeanback: Boolean) {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(category)
            val resolved = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.queryIntentActivities(
                        intent,
                        PackageManager.ResolveInfoFlags.of(0L)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    pm.queryIntentActivities(intent, 0)
                }
            } catch (_: Exception) {
                emptyList()
            }
            for (ri in resolved) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (byPkg.containsKey(pkg)) continue
                val label = try {
                    ri.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { pkg }
                } catch (_: Exception) {
                    pkg
                }
                byPkg[pkg] = LaunchableApp(
                    packageName = pkg,
                    label = label,
                    isLeanback = isLeanback
                )
            }
        }

        // Prioriza apps Android TV (Leanback) antes dos demais
        collect(Intent.CATEGORY_LEANBACK_LAUNCHER, isLeanback = true)
        collect(Intent.CATEGORY_LAUNCHER, isLeanback = false)

        return AppResolver.filterMoreApps(byPkg.values.toList(), context.packageName)
    }

    fun isPackageInstalled(packageName: String): Boolean {
        if (packageName.isBlank()) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun getPackageVersionName(packageName: String): String? {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            info.versionName
        } catch (_: Exception) {
            null
        }
    }

    fun getAppLabel(packageName: String): String? {
        return try {
            val ai = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(packageName, 0)
            }
            pm.getApplicationLabel(ai)?.toString()?.trim()
        } catch (_: Exception) {
            null
        }
    }

    fun isDefaultHomeLauncher(): Boolean {
        return try {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.resolveActivity(homeIntent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            resolved?.activityInfo?.packageName == context.packageName
        } catch (_: Exception) {
            false
        }
    }

    fun launchPackage(packageName: String): Boolean {
        if (packageName.isBlank()) return false
        val intent = buildLaunchIntent(packageName) ?: return false
        return try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun buildLaunchIntent(packageName: String): Intent? {
        try {
            val leanback = pm.getLeanbackLaunchIntentForPackage(packageName)
            if (leanback != null) return leanback
        } catch (_: Exception) {
            // Ignora em ROMs sem suporte completo
        }
        return try {
            pm.getLaunchIntentForPackage(packageName)
        } catch (_: Exception) {
            null
        }
    }
}
