package com.newlauncher.tv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar
import java.util.TimeZone

class LauncherPoliciesTest {

    @Test
    fun backKeyAndBootHomePoliciesBehaveCorrectly() {
        assertEquals(BackAction.CLOSE_MODAL, BackKeyPolicy.decide(hasOpenModal = true, isDefaultHomeLauncher = true))
        assertEquals(BackAction.FOCUS_PRIMARY_TV, BackKeyPolicy.decide(hasOpenModal = false, isDefaultHomeLauncher = true))
        assertEquals(BackAction.ALLOW_EXIT, BackKeyPolicy.decide(hasOpenModal = false, isDefaultHomeLauncher = false))

        assertTrue(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_BOOT_COMPLETED, isDefaultHomeLauncher = true))
        assertTrue(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_LOCKED_BOOT_COMPLETED, isDefaultHomeLauncher = true))
        assertTrue(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_MY_PACKAGE_REPLACED, isDefaultHomeLauncher = true))
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_BOOT_COMPLETED, isDefaultHomeLauncher = false))
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot("android.intent.action.SCREEN_ON", isDefaultHomeLauncher = true))
    }

    @Test
    fun commonAppsResolverPreservesYoutubeAndCommonAppsAlongsideLicensedExtras() {
        val installed = listOf(
            LaunchableApp("com.google.android.youtube.tv", "YouTube", true),
            LaunchableApp("com.global.unitviptv", "UniTV", true),
            LaunchableApp("com.netflix.ninja", "Netflix", true),
            LaunchableApp("com.extra.vod", "VOD Extra", true)
        )
        val profile = WhiteLabelProfile(
            tvAppPackage = "com.global.unitviptv",
            showCommonAppsSection = true,
            commonApps = listOf("com.netflix.ninja"),
            licensedExtraApps = listOf(LicensedExtraApp("com.extra.vod", "VOD Extra"))
        )

        val row = CommonAppsResolver.buildFrontRow(profile, installed)
        assertEquals(5, row.size)
        assertTrue(row[0] is FrontRowTile.LicensedExtraTile)
        assertTrue(row[1] is FrontRowTile.YouTubeTile)
        assertTrue(row[2] is FrontRowTile.CommonAppTile)
        assertEquals(FrontRowTile.CleanerTile, row[3])
        assertEquals(FrontRowTile.MoreAppsTile, row[4])

        // Layout padrão de 3 cartões proporcionais: YouTube · Limpar TV · Mais Apps
        val defaultRow = CommonAppsResolver.buildFrontRow(WhiteLabelProfile(), installed)
        assertEquals(3, defaultRow.size)
        assertTrue(defaultRow[0] is FrontRowTile.YouTubeTile)
        assertEquals(FrontRowTile.CleanerTile, defaultRow[1])
        assertEquals(FrontRowTile.MoreAppsTile, defaultRow[2])
    }

    @Test
    fun formatsPtBrDateAndGeneratesValidQrCode() {
        val tz = TimeZone.getTimeZone("America/Sao_Paulo")
        val cal = Calendar.getInstance(tz).apply { set(2026, Calendar.NOVEMBER, 27, 20, 45, 0) }
        assertEquals("Sexta, 27 Nov", DateFormatterPtBr.formatHeaderDate(cal.timeInMillis, tz))

        val qr = MiniQrEncoder.encode("https://wa.me/5511999998888")
        assertEquals(25, qr.size)
        assertTrue(qr[0][0])
        assertFalse(qr[1][1])
        assertTrue(qr[3][3])
    }
}
