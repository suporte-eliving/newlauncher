package com.newlauncher.tv

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.PersistableBundle
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import com.newlauncher.tv.provisioning.ProvisioningExtrasParser
import com.newlauncher.tv.system.NewLauncherAppRuntime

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

    /**
     * [v5.0.0] Callback oficial do Provisionamento QR Code Android Enterprise (API 24–28 e compat API 29+):
     * - Aplica imediatamente `applyDeviceOwnerShield(context)` (preservando fontes desconhecidas e updates de TV!);
     * - Extrai `EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE`, persiste/dispara auto-enroll respeitando APP-03;
     * - Abre `NewLauncherActivity` diretamente.
     */
    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        val appCtx = context.applicationContext
        Log.i(TAG, "PROFILE_PROVISIONING_COMPLETE recebido — aplicando escudo seguro e provisionamento.")
        applyDeviceOwnerShield(appCtx)

        val extrasBundle: PersistableBundle? = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(
                    DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE,
                    PersistableBundle::class.java
                )
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
            }
        }.getOrNull()

        val parsed = ProvisioningExtrasParser.fromPersistableBundle(extrasBundle, BuildConfig.DEFAULT_SERVER_URL)
        if (parsed != null) {
            runCatching {
                NewLauncherAppRuntime.getInstance(appCtx).handleQrProvisioningData(parsed)
            }
        }

        runCatching {
            val launchHome = Intent(appCtx, NewLauncherActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            appCtx.startActivity(launchHome)
        }
    }

    companion object {
        private const val TAG = "NewLauncherAdmin"

        /**
         * Catraca P0 auditável: restrições que `applyDeviceOwnerShield` SEMPRE limpa (`clearUserRestriction`)
         * e JAMAIS adiciona — garantindo que atualizações do app de TV (ex.: UniTV) nunca sejam bloqueadas!
         */
        val ALWAYS_CLEARED_USER_RESTRICTIONS_BASE: List<String> = listOf(
            UserManager.DISALLOW_INSTALL_APPS,
            UserManager.DISALLOW_UNINSTALL_APPS,
            UserManager.DISALLOW_APPS_CONTROL,
            UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES
        )

        const val ALWAYS_CLEARED_USER_RESTRICTION_API_29: String =
            "no_install_unknown_sources_globally"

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
         * - JAMAIS bloqueia `DISALLOW_INSTALL_UNKNOWN_SOURCES` nem `DISALLOW_INSTALL_APPS`, garantindo que
         *   o app de TV do cliente (ex.: UniTV) e atualizações oficiais fora da Play Store possam sempre
         *   atualizar sem bloqueio do Android (inclusive limpando a restrição de versões anteriores!);
         * - Habilita `install_non_market_apps = 1` em Android < 8.0 para não travar atualizações internas do app de TV;
         * - Protege contra vírus/adware via Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`), nunca travando apps legítimos;
         * - Impede desinstalação acidental do próprio NewLauncher e mantém o NewLauncher como Home padrão;
         * - NUNCA bloqueia Configurações do Android (com.android.settings / com.android.tv.settings).
         */
        fun applyDeviceOwnerShield(context: Context): Boolean {
            val appCtx = context.applicationContext
            return try {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                    ?: return false
                if (!dpm.isDeviceOwnerApp(appCtx.packageName)) return false
                val admin = getComponentName(appCtx)
                // REGRA ABSOLUTA (v4.3.5 / v5.0.0): NUNCA bloquear atualizações do app de TV (UniTV, etc.) nem fontes desconhecidas!
                // Remove também qualquer restrição legada deixada por versões anteriores (<= v4.3.4).
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_UNINSTALL_APPS) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_APPS_CONTROL) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES) }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    runCatching {
                        dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY)
                    }
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    runCatching {
                        @Suppress("DEPRECATION")
                        dpm.setSecureSetting(admin, Settings.Secure.INSTALL_NON_MARKET_APPS, "1")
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
                Log.i(TAG, "Escudo Device Owner aplicado com atualizações liberadas + Home padrão + launcher protegido.")
                true
            } catch (e: Exception) {
                Log.w(TAG, "Falha ao aplicar Escudo Device Owner: ${e.message}")
                false
            }
        }
    }
}
