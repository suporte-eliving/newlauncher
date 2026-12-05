package com.newlauncher.tv.assist

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.databinding.ActivityRemoteAssistConsentBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime
import com.newlauncher.tv.ui.FocusHelper

/**
 * Activity de consentimento explícito para Acesso Remoto Visual (100% consentido, API 21–35).
 *
 * REGRA P0 INVIOLÁVEL:
 * - JAMAIS auto-clicar consentimento de `MediaProjection` via `AccessibilityService`!
 * - O cliente sempre vê quem está pedindo acesso, o modo (Visualização ou Controle) e um
 *   contador de 60s com opções explícitas "Permitir Suporte" e "Recusar".
 */
class RemoteAssistConsentActivity : AppCompatActivity() {

    private lateinit var binding: ActivityRemoteAssistConsentBinding
    private lateinit var runtime: NewLauncherAppRuntime
    private val mainHandler = Handler(Looper.getMainLooper())

    private var sessionId: String = ""
    private var operatorName: String = "Suporte Técnico"
    private var modeName: String = RemoteAssistMode.VIEW_AND_CONTROL.name
    private var remainingSec: Int = 60
    private var resolved: Boolean = false
    private var projectionPromptLaunched: Boolean = false

    private val countdownTicker = object : Runnable {
        override fun run() {
            if (resolved || isFinishing || isDestroyed) return
            remainingSec -= 1
            if (remainingSec <= 0) {
                denyAndFinish("CONSENT_TIMEOUT")
                return
            }
            updateCountdownText()
            mainHandler.postDelayed(this, 1_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityRemoteAssistConsentBinding.inflate(layoutInflater)
        setContentView(binding.root)

        runtime = NewLauncherAppRuntime.getInstance(this)
        sessionId = intent?.getStringExtra(EXTRA_SESSION_ID)?.trim().orEmpty()
        operatorName = intent?.getStringExtra(EXTRA_OPERATOR_NAME)?.trim().orEmpty().ifEmpty { "Suporte Técnico" }
        modeName = intent?.getStringExtra(EXTRA_MODE)?.trim().orEmpty().ifEmpty { RemoteAssistMode.VIEW_AND_CONTROL.name }

        if (sessionId.isEmpty() || !runtime.remoteAssistManager.isAwaitingConsentFor(sessionId)) {
            finish()
            return
        }

        val accEnabled = NewLauncherAccessibilityService.isAccessibilityServiceEnabled(this)
        val isControlMode = modeName == RemoteAssistMode.VIEW_AND_CONTROL.name && accEnabled
        val modeDesc = if (isControlMode) {
            "Visualização da tela e controle remoto assistido"
        } else {
            "Somente visualização da tela (controle desativado)"
        }

        binding.tvConsentBody.text =
            "O atendente \"$operatorName\" solicitou acesso remoto para ajudar na sua TV.\n\n" +
                "• Modo: $modeDesc\n" +
                "• Duração máxima: 15 minutos (encerra sozinho por inatividade)\n" +
                "• Você pode encerrar a qualquer momento pela tela ou desligando a TV."

        updateCountdownText()

        FocusHelper.attachFocusScale(binding.btnConsentAllow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnConsentDeny, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnConsentAllow)
        FocusHelper.attachPressFeedback(binding.btnConsentDeny)

        binding.btnConsentDeny.setOnClickListener {
            denyAndFinish("USER_DENIED")
        }

        binding.btnConsentAllow.setOnClickListener {
            launchSystemMediaProjectionPrompt()
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnConsentAllow.requestFocus()
        }
        mainHandler.postDelayed(countdownTicker, 1_000L)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && !projectionPromptLaunched) {
            denyAndFinish("USER_BACK_CANCELLED")
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun updateCountdownText() {
        binding.tvConsentCountdown.text = "Esta solicitação expira automaticamente em ${remainingSec}s."
    }

    private fun launchSystemMediaProjectionPrompt() {
        if (resolved || projectionPromptLaunched) return
        projectionPromptLaunched = true
        mainHandler.removeCallbacks(countdownTicker)

        // Garante que nenhuma tarefa de automação esteja ativa enquanto o diálogo de MediaProjection abre
        runtime.accessibilityController.cancelAll()

        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (mpm == null) {
            Toast.makeText(this, "Esta TV Box não suporta compartilhamento de tela.", Toast.LENGTH_LONG).show()
            denyAndFinish("MEDIA_PROJECTION_UNAVAILABLE")
            return
        }

        val captureIntent = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
            } else {
                mpm.createScreenCaptureIntent()
            }
        } catch (_: Throwable) {
            mpm.createScreenCaptureIntent()
        }

        try {
            @Suppress("DEPRECATION")
            startActivityForResult(captureIntent, REQ_MEDIA_PROJECTION)
        } catch (_: Throwable) {
            Toast.makeText(this, "Não foi possível abrir a autorização de tela nesta TV Box.", Toast.LENGTH_LONG).show()
            denyAndFinish("MEDIA_PROJECTION_INTENT_FAILED")
        }
    }

    @Deprecated("Compatibilidade API 21-35")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_MEDIA_PROJECTION) return
        if (resultCode == Activity.RESULT_OK && data != null) {
            resolved = true
            runtime.remoteAssistManager.onConsentApproved(sessionId, resultCode, data)
            finish()
        } else {
            denyAndFinish("MEDIA_PROJECTION_DENIED")
        }
    }

    private fun denyAndFinish(reason: String) {
        if (resolved) return
        resolved = true
        mainHandler.removeCallbacks(countdownTicker)
        if (sessionId.isNotEmpty()) {
            runtime.remoteAssistManager.onConsentDenied(sessionId, reason)
        }
        finish()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(countdownTicker)
        if (!resolved && sessionId.isNotEmpty() && !projectionPromptLaunched) {
            resolved = true
            runtime.remoteAssistManager.onConsentDenied(sessionId, "CONSENT_ACTIVITY_CLOSED")
        }
        super.onDestroy()
    }

    companion object {
        private const val REQ_MEDIA_PROJECTION = 9150
        const val EXTRA_SESSION_ID = "extra_session_id"
        const val EXTRA_OPERATOR_NAME = "extra_operator_name"
        const val EXTRA_MODE = "extra_mode"

        fun createLaunchIntent(
            context: Context,
            sessionId: String,
            operatorName: String,
            mode: RemoteAssistMode
        ): Intent {
            return Intent(context.applicationContext, RemoteAssistConsentActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra(EXTRA_SESSION_ID, sessionId)
                putExtra(EXTRA_OPERATOR_NAME, operatorName)
                putExtra(EXTRA_MODE, mode.name)
            }
        }
    }
}
