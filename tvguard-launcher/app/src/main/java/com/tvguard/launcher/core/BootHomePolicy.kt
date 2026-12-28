package com.tvguard.launcher.core

/**
 * Regra pura de decisão para assumir a tela inicial da TV no boot quando
 * com.tvguard.launcher estiver configurado como Home Launcher padrão.
 */
object BootHomePolicy {

    const val ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED"
    const val ACTION_LOCKED_BOOT_COMPLETED = "android.intent.action.LOCKED_BOOT_COMPLETED"
    const val ACTION_QUICKBOOT_POWERON = "android.intent.action.QUICKBOOT_POWERON"
    const val ACTION_HTC_QUICKBOOT_POWERON = "com.htc.intent.action.QUICKBOOT_POWERON"
    const val ACTION_MY_PACKAGE_REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"

    val SUPPORTED_ACTIONS: Set<String> = setOf(
        ACTION_BOOT_COMPLETED,
        ACTION_LOCKED_BOOT_COMPLETED,
        ACTION_QUICKBOOT_POWERON,
        ACTION_HTC_QUICKBOOT_POWERON,
        ACTION_MY_PACKAGE_REPLACED
    )

    fun isSupportedBootAction(action: String?): Boolean {
        return !action.isNullOrBlank() && SUPPORTED_ACTIONS.contains(action)
    }

    fun shouldLaunchHomeOnBoot(action: String?, isDefaultHomeLauncher: Boolean): Boolean {
        if (!isDefaultHomeLauncher) return false
        return isSupportedBootAction(action)
    }
}
