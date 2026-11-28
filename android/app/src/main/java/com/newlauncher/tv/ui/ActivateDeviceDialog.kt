package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.R
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.databinding.DialogActivateDeviceBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime

/**
 * Modal simples de ativação na própria TV Box sem PC (`Ativar no Painel`).
 * Aceita código curto de 8 caracteres (ex.: `A7K4-9M2P`) ou token completo,
 * conecta pela rede física direta (`NOT_VPN`), salva `signing_keys` HMAC automaticamente
 * e aplica o perfil White Label + carrossel + PIX na hora.
 */
class ActivateDeviceDialog(
    context: Context,
    private val runtime: NewLauncherAppRuntime,
    private val allowRebind: Boolean = false,
    private val onActivated: () -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogActivateDeviceBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())
    private var submitting = false

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.68f).toInt().coerceAtLeast(660)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        binding.etServerUrl.setText(runtime.store.getServerUrl().ifBlank { BuildConfig.DEFAULT_SERVER_URL })

        FocusHelper.attachFocusScale(binding.btnActivateNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnActivateCancel, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnActivateNow)
        FocusHelper.attachPressFeedback(binding.btnActivateCancel)

        binding.btnActivateCancel.setOnClickListener {
            if (!submitting) dismiss()
        }

        binding.btnActivateNow.setOnClickListener {
            submitActivation()
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.etActivationCode.requestFocus()
        }
    }

    private fun submitActivation() {
        if (submitting) return
        val normalizedCode = CommercialV3Parser.normalizeActivationCode(binding.etActivationCode.text?.toString())
        val normalizedUrl = CommercialV3Parser.normalizeServerUrl(
            binding.etServerUrl.text?.toString(),
            BuildConfig.DEFAULT_SERVER_URL
        )

        if (normalizedCode.length < 6) {
            binding.tvActivateStatus.text = "Digite o código de ativação gerado no painel (ex.: A7K4-9M2P)."
            binding.tvActivateStatus.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
            binding.tvActivateStatus.visibility = View.VISIBLE
            binding.etActivationCode.requestFocus()
            return
        }

        binding.etActivationCode.setText(normalizedCode)
        binding.etServerUrl.setText(normalizedUrl)

        submitting = true
        binding.btnActivateNow.isEnabled = false
        binding.btnActivateCancel.isEnabled = false
        binding.etActivationCode.isEnabled = false
        binding.etServerUrl.isEnabled = false
        binding.tvActivateStatus.text = "Conectando ao painel pela rede direta…"
        binding.tvActivateStatus.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
        binding.tvActivateStatus.visibility = View.VISIBLE

        runtime.performAutoEnrollment(
            serverUrl = normalizedUrl,
            enrollmentToken = normalizedCode,
            allowRebind = allowRebind
        ) { outcome ->
            mainHandler.post {
                if (!isShowing) return@post
                submitting = false
                if (outcome.success) {
                    Toast.makeText(context, "TV vinculada ao painel com sucesso!", Toast.LENGTH_LONG).show()
                    dismiss()
                    onActivated()
                } else {
                    binding.btnActivateNow.isEnabled = true
                    binding.btnActivateCancel.isEnabled = true
                    binding.etActivationCode.isEnabled = true
                    binding.etServerUrl.isEnabled = true
                    binding.tvActivateStatus.text = outcome.message.ifBlank {
                        "Código inválido ou expirado. Gere um novo código no painel do revendedor."
                    }
                    binding.tvActivateStatus.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
                    binding.tvActivateStatus.visibility = View.VISIBLE
                    binding.etActivationCode.requestFocus()
                }
            }
        }
    }
}
