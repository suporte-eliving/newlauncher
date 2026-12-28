package com.tvguard.launcher.system

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.widget.Toast

object SystemSettingsNavigator {

    fun openWifiSettings(context: Context) {
        val actions = listOf(
            Settings.ACTION_WIFI_SETTINGS,
            Settings.ACTION_WIRELESS_SETTINGS,
            Settings.ACTION_SETTINGS
        )
        if (!tryActions(context, actions)) {
            Toast.makeText(context, "Não foi possível abrir as configurações de Wi-Fi.", Toast.LENGTH_SHORT).show()
        }
    }

    fun openSystemSettings(context: Context) {
        if (!tryActions(context, listOf(Settings.ACTION_SETTINGS))) {
            Toast.makeText(context, "Configurações indisponíveis neste aparelho.", Toast.LENGTH_SHORT).show()
        }
    }

    fun openHomeLauncherSettings(context: Context) {
        val actions = listOf(
            Settings.ACTION_HOME_SETTINGS,
            Settings.ACTION_SETTINGS
        )
        if (!tryActions(context, actions)) {
            Toast.makeText(context, "Abra Configurações > Aplicativos para alterar a tela inicial.", Toast.LENGTH_LONG).show()
        }
    }

    private fun tryActions(context: Context, actions: List<String>): Boolean {
        for (action in actions) {
            try {
                val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                return true
            } catch (_: ActivityNotFoundException) {
                // Tenta próximo fallback
            } catch (_: SecurityException) {
                // Tenta próximo fallback
            } catch (_: Exception) {
                // Tenta próximo fallback
            }
        }
        return false
    }
}
