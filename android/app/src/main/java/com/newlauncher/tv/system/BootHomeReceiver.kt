package com.newlauncher.tv.system

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.newlauncher.tv.NewLauncherActivity
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.core.BootHomePolicy

/**
 * Garante que a TV Box abra direto no NewLauncher no cold-boot (quando for HOME padrão)
 * e reabra automaticamente após auto-atualização silenciosa (`MY_PACKAGE_REPLACED`),
 * mantendo SEMPRE a VPN DESLIGADA no boot (`onDeviceBootCompleted()` -> rota direta).
 */
class BootHomeReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action
        val appContext = context.applicationContext
        val appsRepo = InstalledAppsRepository(appContext)
        val isDefaultHome = appsRepo.isDefaultHomeLauncher()
        val isEnrolled = try {
            NewLauncherAppRuntime.getInstance(appContext).store.isEnrolled()
        } catch (_: Exception) {
            false
        }

        // Notifica SmartConnectionEngine: boot SEMPRE começa em rota direta, sem Always-on VPN!
        try {
            NewLauncherAppRuntime.getInstance(appContext).engine.onDeviceBootCompleted()
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao notificar SmartConnectionEngine no boot: ${e.message}")
        }

        val shouldLaunchAfterSelfUpdate = action == BootHomePolicy.ACTION_MY_PACKAGE_REPLACED &&
            NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)

        if (!BootHomePolicy.shouldLaunchHomeOnBoot(action, isDefaultHome, isEnrolled) && !shouldLaunchAfterSelfUpdate) {
            return
        }

        launchHome(appContext, action ?: "boot")

        if (action == BootHomePolicy.ACTION_BOOT_COMPLETED ||
            action == BootHomePolicy.ACTION_LOCKED_BOOT_COMPLETED
        ) {
            val pending = goAsync()
            Handler(Looper.getMainLooper()).postDelayed({
                try {
                    val stillEnrolled = try {
                        NewLauncherAppRuntime.getInstance(appContext).store.isEnrolled()
                    } catch (_: Exception) {
                        isEnrolled
                    }
                    if (!NewLauncherActivity.isCurrentlyVisible &&
                        (appsRepo.isDefaultHomeLauncher() || stillEnrolled)
                    ) {
                        launchHome(appContext, "$action-reinforce")
                    }
                } catch (_: Exception) {
                } finally {
                    try {
                        pending.finish()
                    } catch (_: Exception) {
                    }
                }
            }, 2_500L)
        }
    }

    private fun launchHome(context: Context, reason: String) {
        try {
            val homeIntent = Intent(context, NewLauncherActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                )
            }
            context.startActivity(homeIntent)
            Log.i(TAG, "NewLauncherActivity iniciada automaticamente no boot ($reason)")
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao abrir NewLauncherActivity no boot: ${e.message}")
        }
    }

    companion object {
        private const val TAG = "NewLauncherBootHome"
    }
}
