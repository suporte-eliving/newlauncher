package com.tvguard.launcher.core

import java.util.Locale

data class LaunchableApp(
    val packageName: String,
    val label: String,
    val isLeanback: Boolean = false
)

sealed class FrontTile {
    data class YouTubeTile(
        val resolvedPackage: String?
    ) : FrontTile()

    data class CustomAppTile(
        val app: LaunchableApp
    ) : FrontTile()

    object MoreAppsTile : FrontTile()
}

object AppResolver {

    val YOUTUBE_CANDIDATES = listOf(
        "com.google.android.youtube.tv",
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "com.google.android.youtube"
    )

    fun resolveYoutubePackage(installedPackages: Set<String>): String? {
        return YOUTUBE_CANDIDATES.firstOrNull { installedPackages.contains(it) }
    }

    fun buildFrontTiles(
        config: DashboardConfig,
        installedApps: List<LaunchableApp>
    ): List<FrontTile> {
        val byPackage = installedApps.associateBy { it.packageName }
        val installedSet = byPackage.keys
        val tiles = mutableListOf<FrontTile>()
        val usedPackages = mutableSetOf<String>()

        if (config.includeDefaultYoutube) {
            val ytPkg = resolveYoutubePackage(installedSet)
            tiles.add(FrontTile.YouTubeTile(ytPkg))
            if (ytPkg != null) usedPackages.add(ytPkg)
        }

        for (pkg in config.frontAppPackages) {
            if (pkg in usedPackages) continue
            val app = byPackage[pkg] ?: continue
            tiles.add(FrontTile.CustomAppTile(app))
            usedPackages.add(pkg)
            // Mantém legibilidade de sofá (no máximo 4 tiles + Mais Apps = 5 na linha)
            if (tiles.size >= 4) break
        }

        tiles.add(FrontTile.MoreAppsTile)
        return tiles
    }

    fun filterMoreApps(
        allLaunchableApps: List<LaunchableApp>,
        selfPackageName: String
    ): List<LaunchableApp> {
        val localePtBr = Locale("pt", "BR")
        return allLaunchableApps
            .filter { it.packageName != selfPackageName }
            .distinctBy { it.packageName }
            .sortedWith(
                compareByDescending<LaunchableApp> { it.isLeanback }
                    .thenBy { it.label.lowercase(localePtBr) }
            )
    }
}
