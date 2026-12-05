package com.newlauncher.tv.provisioning

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.util.Log
import androidx.appcompat.app.AppCompatActivity
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherActivity
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.system.NewLauncherAppRuntime

/**
 * Activity oficial Android Enterprise para Provisionamento QR Code de Bancada em Android 10–15 (API 29–35).
 *
 * - Responde `ACTION_GET_PROVISIONING_MODE` com `PROVISIONING_MODE_FULLY_MANAGED_DEVICE`,
 *   repassando `EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE`.
 * - Responde `ACTION_ADMIN_POLICY_COMPLIANCE` aplicando `NewLauncherDeviceAdminReceiver.applyDeviceOwnerShield(this)`
 *   (que NUNCA bloqueia fontes desconhecidas nem updates de apps de TV!), salvando/disparando auto-enroll
 *   (respeitando APP-03 pós-enroll) e retornando `RESULT_OK`.
 */
class ProvisioningModeActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val action = intent?.action.orEmpty()

        when (action) {
            DevicePolicyManager.ACTION_GET_PROVISIONING_MODE -> {
                handleGetProvisioningMode()
            }
            DevicePolicyManager.ACTION_ADMIN_POLICY_COMPLIANCE -> {
                handleAdminPolicyCompliance()
            }
            else -> {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }
    }

    private fun handleGetProvisioningMode() {
        val resultIntent = Intent()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            resultIntent.putExtra(
                DevicePolicyManager.EXTRA_PROVISIONING_MODE,
                DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
            )
            val adminExtras = extractAdminExtrasBundle(intent)
            if (adminExtras != null) {
                resultIntent.putExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE, adminExtras)
            }
        }
        Log.i(TAG, "ACTION_GET_PROVISIONING_MODE -> PROVISIONING_MODE_FULLY_MANAGED_DEVICE")
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun handleAdminPolicyCompliance() {
        runCatching {
            NewLauncherDeviceAdminReceiver.applyDeviceOwnerShield(this)
        }
        val adminExtras = extractAdminExtrasBundle(intent)
        val parsed = ProvisioningExtrasParser.fromPersistableBundle(adminExtras, BuildConfig.DEFAULT_SERVER_URL)
        if (parsed != null) {
            val runtime = NewLauncherAppRuntime.getInstance(applicationContext)
            runtime.handleQrProvisioningData(parsed)
        }
        Log.i(TAG, "ACTION_ADMIN_POLICY_COMPLIANCE concluído com sucesso.")
        setResult(Activity.RESULT_OK)
        runCatching {
            val launchHome = Intent(this, NewLauncherActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            startActivity(launchHome)
        }
        finish()
    }

    private fun extractAdminExtrasBundle(src: Intent?): PersistableBundle? {
        if (src == null) return null
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                src.getParcelableExtra(
                    DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE,
                    PersistableBundle::class.java
                )
            } else {
                @Suppress("DEPRECATION")
                src.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
            }
        }.getOrNull()
    }

    companion object {
        private const val TAG = "NLProvisioningMode"
    }
}
