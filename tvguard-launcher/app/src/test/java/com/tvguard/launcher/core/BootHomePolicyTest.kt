package com.tvguard.launcher.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BootHomePolicyTest {

    @Test
    fun launchesDashboardForAllSupportedBootActionsWhenDefaultHome() {
        val actions = listOf(
            BootHomePolicy.ACTION_BOOT_COMPLETED,
            BootHomePolicy.ACTION_LOCKED_BOOT_COMPLETED,
            BootHomePolicy.ACTION_QUICKBOOT_POWERON,
            BootHomePolicy.ACTION_HTC_QUICKBOOT_POWERON,
            BootHomePolicy.ACTION_MY_PACKAGE_REPLACED
        )
        for (action in actions) {
            assertTrue("Deve lançar para $action", BootHomePolicy.shouldLaunchHomeOnBoot(action, isDefaultHomeLauncher = true))
        }
    }

    @Test
    fun doesNotLaunchWhenNotDefaultHomeLauncher() {
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                BootHomePolicy.ACTION_BOOT_COMPLETED,
                isDefaultHomeLauncher = false
            )
        )
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                BootHomePolicy.ACTION_LOCKED_BOOT_COMPLETED,
                isDefaultHomeLauncher = false
            )
        )
    }

    @Test
    fun ignoresUnknownOrBlankActionsEvenWhenDefaultHome() {
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot(null, isDefaultHomeLauncher = true))
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot("", isDefaultHomeLauncher = true))
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot("android.intent.action.SCREEN_ON", isDefaultHomeLauncher = true))
    }
}
