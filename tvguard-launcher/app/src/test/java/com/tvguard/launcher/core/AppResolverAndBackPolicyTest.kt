package com.tvguard.launcher.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar
import java.util.TimeZone

class AppResolverAndBackPolicyTest {

    @Test
    fun resolvesYoutubeInStrictPriorityOrder() {
        assertEquals(
            "com.google.android.youtube.tv",
            AppResolver.resolveYoutubePackage(
                setOf("com.google.android.youtube", "com.liskovsoft.smarttubetv", "com.google.android.youtube.tv")
            )
        )
        assertEquals(
            "com.liskovsoft.smarttubetv",
            AppResolver.resolveYoutubePackage(
                setOf("com.google.android.youtube", "com.liskovsoft.smarttubetv")
            )
        )
        assertEquals(
            "com.liskovsoft.smarttubetv.beta",
            AppResolver.resolveYoutubePackage(setOf("com.liskovsoft.smarttubetv.beta"))
        )
        assertEquals(
            "com.google.android.youtube",
            AppResolver.resolveYoutubePackage(setOf("com.google.android.youtube"))
        )
        assertNull(AppResolver.resolveYoutubePackage(setOf("com.global.unitviptv")))
    }

    @Test
    fun buildsDefaultFrontRowAndCustomFrontRowWithoutDuplicatesOrMissingApps() {
        val installed = listOf(
            LaunchableApp("com.google.android.youtube.tv", "YouTube", true),
            LaunchableApp("com.global.unitviptv", "UniTV", true),
            LaunchableApp("com.netflix.ninja", "Netflix", true)
        )

        val defaultTiles = AppResolver.buildFrontTiles(DashboardConfig(), installed)
        assertEquals(2, defaultTiles.size)
        assertTrue(defaultTiles[0] is FrontTile.YouTubeTile)
        assertEquals("com.google.android.youtube.tv", (defaultTiles[0] as FrontTile.YouTubeTile).resolvedPackage)
        assertEquals(FrontTile.MoreAppsTile, defaultTiles[1])

        val customConfig = DashboardConfig(
            frontAppPackages = listOf(
                "com.google.android.youtube.tv", // duplicado do YouTube -> deve ser ignorado
                "com.netflix.ninja",
                "com.nao.existe"                 // não instalado -> deve ser ignorado
            )
        )
        val customTiles = AppResolver.buildFrontTiles(customConfig, installed)
        assertEquals(3, customTiles.size)
        assertTrue(customTiles[0] is FrontTile.YouTubeTile)
        assertEquals("com.netflix.ninja", (customTiles[1] as FrontTile.CustomAppTile).app.packageName)
        assertEquals(FrontTile.MoreAppsTile, customTiles[2])
    }

    @Test
    fun filterMoreAppsExcludesSelfAndPrioritizesLeanback() {
        val raw = listOf(
            LaunchableApp("com.tvguard.launcher", "TVGuard", true),
            LaunchableApp("com.android.chrome", "Chrome", false),
            LaunchableApp("com.global.unitviptv", "UniTV", true),
            LaunchableApp("com.google.android.youtube.tv", "YouTube", true)
        )
        val filtered = AppResolver.filterMoreApps(raw, "com.tvguard.launcher")
        assertEquals(3, filtered.size)
        assertEquals("com.global.unitviptv", filtered[0].packageName)
        assertEquals("com.google.android.youtube.tv", filtered[1].packageName)
        assertEquals("com.android.chrome", filtered[2].packageName)
    }

    @Test
    fun backKeyPolicyRespectsModalAndHomeRole() {
        assertEquals(BackAction.CLOSE_MODAL, BackKeyPolicy.decide(hasOpenModal = true, isDefaultHomeLauncher = true))
        assertEquals(BackAction.CLOSE_MODAL, BackKeyPolicy.decide(hasOpenModal = true, isDefaultHomeLauncher = false))
        assertEquals(BackAction.FOCUS_TV_BANNER, BackKeyPolicy.decide(hasOpenModal = false, isDefaultHomeLauncher = true))
        assertEquals(BackAction.ALLOW_EXIT, BackKeyPolicy.decide(hasOpenModal = false, isDefaultHomeLauncher = false))
    }

    @Test
    fun formatsHeaderDateInPtBr() {
        val tz = TimeZone.getTimeZone("America/Sao_Paulo")
        val cal = Calendar.getInstance(tz).apply {
            set(2026, Calendar.NOVEMBER, 27, 20, 45, 0)
            set(Calendar.MILLISECOND, 0)
        }
        assertEquals("Sexta, 27 Nov", DateFormatterPtBr.formatHeaderDate(cal.timeInMillis, tz))
    }
}
