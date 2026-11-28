package com.newlauncher.tv

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.UserManager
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
        if (isDeviceOwner(context)) {
            applyDeviceOwnerShield(context)
        }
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

        /**
         * Aplica o Escudo Blindado em Modo Gerenciado (Device Owner) de forma segura e idempotente:
         * - Bloqueia instalação de APKs de fontes desconhecidas (impede vírus/droppers de instalar APKs);
         * - Impede desinstalação acidental ou maliciosa do próprio NewLauncher;
         * - NUNCA bloqueia Configurações do Android (com.android.settings / com.android.tv.settings).
         */
        fun applyDeviceOwnerShield(context: Context): Boolean {
            val appCtx = context.applicationContext
            return try {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                    ?: return false
                if (!dpm.isDeviceOwnerApp(appCtx.packageName)) return false
                val admin = getComponentName(appCtx)
                dpm.addUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
                dpm.setUninstallBlocked(admin, appCtx.packageName, true)
                Log.i(TAG, "Escudo Device Owner aplicado com segurança (fontes desconhecidas bloqueadas + launcher protegido).")
                true
            } catch (e: Exception) {
                Log.w(TAG, "Falha ao aplicar Escudo Device Owner: ${e.message}")
                false
            }
        }
    }
}
