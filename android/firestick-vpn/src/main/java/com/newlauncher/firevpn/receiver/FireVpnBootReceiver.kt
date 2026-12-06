package com.newlauncher.firevpn.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.newlauncher.firevpn.core.FireVpnBootPolicy
import com.newlauncher.firevpn.service.FireVpnGuardianService
import com.newlauncher.firevpn.service.FireVpnRuntime

/**
 * Receptor de boot do `NewLauncher Fire VPN v1.0.0`.
 *
 * REGRA P0:
 * - JAMAIS abre Activity nem substitui a tela inicial da Amazon no boot!
 * - Sobe silenciosamente apenas o [FireVpnGuardianService] em segundo plano quando
 *   o aparelho já está ativado, com licença válida, auto-start ligado, proteção ativa
 *   e permissão VPN previamente concedida.
 */
class FireVpnBootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val appCtx = context.applicationContext
        val runtime = FireVpnRuntime.getInstance(appCtx)
        val store = runtime.store

        val shouldStart = FireVpnBootPolicy.shouldStartGuardianOnBoot(
            action = action,
            isEnrolled = store.isEnrolled(),
            autoStartOnBoot = store.isAutoStartOnBoot(),
            protectionEnabled = store.isProtectionEnabled(),
            licenseValid = runtime.isLicenseCurrentlyValid(),
            isLocked = store.isLocked()
        )
        if (!shouldStart) return

        // Somente inicia se a permissão VPN de sistema já tiver sido concedida 1x pelo usuário
        if (runtime.hasVpnPermission()) {
            FireVpnGuardianService.startIfEligible(appCtx, reason = "BOOT_$action")
        }
    }
}
