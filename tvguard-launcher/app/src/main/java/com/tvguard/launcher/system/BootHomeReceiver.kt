package com.tvguard.launcher.system

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.tvguard.launcher.core.BootHomePolicy
import com.tvguard.launcher.ui.DashboardActivity

/**
 * Garante que o Dashboard Smart TV TVGuard assuma automaticamente a tela inicial
 * após cold-boot em ROMs Android TV/MXQ (como Android 7.1.2 onde MboxLauncher
 * sobe na fase inicial do boot) sempre que com.tvguard.launcher for o HOME padrão.
 */
class BootHomeReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action
        val appContext = context.applicationContext
        val appsRepo = InstalledAppsRepository(appContext)
        val isDefaultHome = appsRepo.isDefaultHomeLauncher()

        Log.i(TAG, "Recebido broadcast action=$action isDefaultHome=$isDefaultHome")

        if (!BootHomePolicy.shouldLaunchHomeOnBoot(action, isDefaultHome)) {
            return
        }

        launchDashboard(appContext, reason = action ?: "boot")

        // Em ROMs MXQ 7.1.2 o MboxLauncher pode reassumir o foco 1-2s após o BOOT_COMPLETED;
        // agendar um reforço curto garante que o Dashboard fique na frente se ainda não estiver visível.
        if (action == BootHomePolicy.ACTION_BOOT_COMPLETED ||
            action == BootHomePolicy.ACTION_LOCKED_BOOT_COMPLETED
        ) {
            val pending = goAsync()
            val handler = Handler(Looper.getMainLooper())
            handler.postDelayed({
                try {
                    if (!DashboardActivity.isCurrentlyVisible && appsRepo.isDefaultHomeLauncher()) {
                        launchDashboard(appContext, reason = "$action-reinforce")
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Falha no reforço pós-boot: ${e.message}")
                } finally {
                    try {
                        pending.finish()
                    } catch (_: Exception) {
                    }
                }
            }, REINFORCE_DELAY_MS)
        }
    }

    private fun launchDashboard(context: Context, reason: String) {
        try {
            val homeIntent = Intent(context, DashboardActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                )
            }
            context.startActivity(homeIntent)
            Log.i(TAG, "DashboardActivity iniciada automaticamente ($reason)")
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao iniciar DashboardActivity ($reason): ${e.message}")
        }
    }

    companion object {
        private const val TAG = "TVGuardBootHome"
        private const val REINFORCE_DELAY_MS = 2_500L
    }
}
