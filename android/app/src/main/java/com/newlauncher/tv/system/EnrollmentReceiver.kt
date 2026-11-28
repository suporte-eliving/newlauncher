package com.newlauncher.tv.system

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Recebe o provisionamento autenticado enviado pelo NewLauncher Installer via ADB
 * (`com.newlauncher.tv.action.ENROLL` ou `com.newlauncher.tv.ACTION_APPLY_BOOTSTRAP`)
 * com `server_url` e `enrollment_token` de uso único — ZERO digitação de código na TV!
 */
class EnrollmentReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != ACTION_ENROLL && action != ACTION_APPLY_BOOTSTRAP) return

        val appContext = context.applicationContext
        val runtime = NewLauncherAppRuntime.getInstance(appContext)

        // [APP-03] Segurança pós-enroll: recusa sobrescrita de server_url/segredos HMAC ou re-enroll por broadcast externo
        if (runtime.store.isEnrolled()) {
            Log.w(TAG, "Tentativa externa de sobrescrever provisionamento rejeitada (dispositivo já provisionado).")
            return
        }

        val serverUrl = (
            intent.getStringExtra(EXTRA_SERVER_URL)?.trim()?.ifEmpty { null }
                ?: intent.getStringExtra(EXTRA_API_BASE_URL)?.trim()?.ifEmpty { null }
                ?: runtime.store.getServerUrl()
            )
        val token = intent.getStringExtra(EXTRA_ENROLLMENT_TOKEN)?.trim().orEmpty()

        val policySecret = intent.getStringExtra(EXTRA_POLICY_SECRET)
        val commandSecret = intent.getStringExtra(EXTRA_COMMAND_SECRET)
        if (!policySecret.isNullOrBlank() || !commandSecret.isNullOrBlank()) {
            runtime.store.saveHmacSecrets(policySecret, commandSecret)
        }

        if (serverUrl.isNotBlank()) {
            runtime.store.setServerUrl(serverUrl)
        }

        if (token.isBlank()) {
            Log.i(TAG, "Bootstrap recebido sem enrollment_token (serverUrl=$serverUrl).")
            return
        }

        val pending = goAsync()
        runtime.performAutoEnrollment(serverUrl, token) { outcome ->
            Log.i(TAG, "Auto-enrollment concluído: ok=${outcome.success} deviceId=${outcome.deviceId} msg=${outcome.message}")
            try {
                pending.finish()
            } catch (_: Exception) {
            }
        }
    }

    companion object {
        private const val TAG = "NewLauncherEnroll"
        const val ACTION_ENROLL = "com.newlauncher.tv.action.ENROLL"
        const val ACTION_APPLY_BOOTSTRAP = "com.newlauncher.tv.ACTION_APPLY_BOOTSTRAP"
        const val EXTRA_SERVER_URL = "server_url"
        const val EXTRA_API_BASE_URL = "api_base_url"
        const val EXTRA_ENROLLMENT_TOKEN = "enrollment_token"
        const val EXTRA_POLICY_SECRET = "policy_hmac_secret"
        const val EXTRA_COMMAND_SECRET = "command_hmac_secret"
    }
}
