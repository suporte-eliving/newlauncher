package com.newlauncher.tv

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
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
         * - Bloqueia instalação de APKs de fontes desconhecidas por terceiros (impede vírus/droppers);
         * - Mantém `DISALLOW_INSTALL_APPS` desativado para garantir que o próprio Device Owner possa
         *   instalar e atualizar silenciosamente via `PackageInstaller` (Android 7.1–15);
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
                // Garante que o próprio Device Owner jamais seja impedido de instalar/atualizar via PackageInstaller
                // e que NENHUM app de usuário seja impedido de ser desinstalado quando travar ou apresentar defeito!
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_UNINSTALL_APPS) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_APPS_CONTROL) }
                dpm.addUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    runCatching {
                        dpm.addUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY)
                    }
                }
                dpm.setUninstallBlocked(admin, appCtx.packageName, true)
                val homeFilter = IntentFilter(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addCategory(Intent.CATEGORY_DEFAULT)
                }
                runCatching {
                    dpm.addPersistentPreferredActivity(
                        admin,
                        homeFilter,
                        ComponentName(appCtx, NewLauncherActivity::class.java)
                    )
                }.onFailure { err ->
                    Log.w(TAG, "Falha ao fixar NewLauncher como Home padrão no Device Owner: ${err.message}")
                }
                Log.i(TAG, "Escudo Device Owner aplicado com segurança (fontes desconhecidas bloqueadas + Home padrão + launcher protegido).")
                true
            } catch (e: Exception) {
                Log.w(TAG, "Falha ao aplicar Escudo Device Owner: ${e.message}")
                false
            }
        }
    }
}
