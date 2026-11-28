package com.newlauncher.tv

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Suporte oficial opcional a Modo Gerenciado / Device Owner quando provisionado
 * explicitamente pelo proprietário/técnico via:
 * `adb shell dpm set-device-owner com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`
 *
 * REGRA ÉTICA E DE SEGURANÇA: nunca bloqueia o proprietário de acessar as Configurações
 * do Android nem impede a remoção autorizada do gerenciamento.
 */
class NewLauncherDeviceAdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Log.i(TAG, "Modo Gerenciado NewLauncher habilitado.")
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        Log.i(TAG, "Modo Gerenciado NewLauncher desabilitado pelo proprietário.")
    }

    companion object {
        private const val TAG = "NewLauncherAdmin"

        fun getComponentName(context: Context): ComponentName {
            return ComponentName(context.applicationContext, NewLauncherDeviceAdminReceiver::class.java)
        }

        fun isDeviceOwner(context: Context): Boolean {
            return try {
                val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                dpm?.isDeviceOwnerApp(context.packageName) == true
            } catch (_: Exception) {
                false
            }
        }
    }
}
