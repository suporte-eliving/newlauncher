package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.R
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.databinding.DialogActivateDeviceBinding
import com.newlauncher.tv.system.NewLauncherAppRuntime

/**
 * Modal ultra-rápido de ativação na própria TV Box (`Ativar sua TV` v4.3):
 * - Teclado 100% numérico por padrão (`inputType="number"`, máximo 6 números) para digitar em 3 segundos
 *   usando as teclas 0–9 do controle remoto;
 * - Auto-envio imediato ao digitar o 6º número (zero cliques extras!);
 * - Modo "Avançado / Letras" opcional caso um técnico precise digitar um código antigo ou URL customizada.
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
    private var advancedServerVisible = false
    private var lastAutoSubmittedCode = ""

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.68f).toInt().coerceAtLeast(660)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        binding.etServerUrl.setText(runtime.store.getServerUrl().ifBlank { BuildConfig.DEFAULT_SERVER_URL })
        applyAdvancedServerVisibility(visible = false, focusServerInput = false)

        FocusHelper.attachFocusScale(binding.btnActivateNow, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnActivateCancel, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachFocusScale(binding.btnToggleAdvancedServer, FocusHelper.DEFAULT_FOCUSED_SCALE, 6f)
        FocusHelper.attachPressFeedback(binding.btnActivateNow)
        FocusHelper.attachPressFeedback(binding.btnActivateCancel)
        FocusHelper.attachPressFeedback(binding.btnToggleAdvancedServer)

        binding.btnToggleAdvancedServer.setOnClickListener {
            if (!submitting) {
                applyAdvancedServerVisibility(visible = !advancedServerVisible, focusServerInput = false)
            }
        }

        // Auto-envio instantâneo assim que o 6º número é digitado no modo rápido (sem letras!)
        binding.etActivationCode.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (submitting || advancedServerVisible) return
                val digits = s?.toString()?.filter { it.isDigit() }.orEmpty()
                if (digits.length < 6) {
                    lastAutoSubmittedCode = ""
                } else if (digits.length == 6 && digits != lastAutoSubmittedCode) {
                    lastAutoSubmittedCode = digits
                    mainHandler.post {
                        if (isShowing && !submitting) submitActivation()
                    }
                }
            }
        })

        binding.etActivationCode.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
                submitActivation()
                true
            } else {
                false
            }
        }

        binding.etServerUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
                submitActivation()
                true
            } else {
                false
            }
        }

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

    private fun applyAdvancedServerVisibility(visible: Boolean, focusServerInput: Boolean) {
        advancedServerVisible = visible
        binding.boxAdvancedServer.visibility = if (visible) View.VISIBLE else View.GONE
        binding.btnToggleAdvancedServer.text = context.getString(
            if (visible) R.string.activate_advanced_hide else R.string.activate_advanced_show
        )
        if (visible) {
            binding.etActivationCode.inputType =
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            binding.etActivationCode.filters = emptyArray()
            binding.etActivationCode.hint = "482915 ou código antigo"
        } else {
            binding.etActivationCode.inputType = InputType.TYPE_CLASS_NUMBER
            binding.etActivationCode.filters = arrayOf(InputFilter.LengthFilter(6))
            binding.etActivationCode.hint = "482915"
        }
        binding.etActivationCode.setSelection(binding.etActivationCode.text?.length ?: 0)
        val upTargetForButtons = if (visible) R.id.etServerUrl else R.id.etActivationCode
        binding.etActivationCode.nextFocusDownId = if (visible) R.id.etServerUrl else R.id.btnActivateNow
        binding.btnToggleAdvancedServer.nextFocusUpId = upTargetForButtons
        binding.btnActivateCancel.nextFocusUpId = upTargetForButtons
        binding.btnActivateNow.nextFocusUpId = upTargetForButtons
        if (visible && focusServerInput) {
            binding.etServerUrl.requestFocus()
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
            binding.tvActivateStatus.text = "Digite o código de 6 números recebido no WhatsApp (ex.: 482915)."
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
        binding.btnToggleAdvancedServer.isEnabled = false
        binding.etActivationCode.isEnabled = false
        binding.etServerUrl.isEnabled = false
        binding.tvActivateStatus.text = "Ativando sua TV, aguarde..."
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
                    Toast.makeText(context, "TV ativada com sucesso!", Toast.LENGTH_LONG).show()
                    dismiss()
                    onActivated()
                } else {
                    binding.btnActivateNow.isEnabled = true
                    binding.btnActivateCancel.isEnabled = true
                    binding.btnToggleAdvancedServer.isEnabled = true
                    binding.etActivationCode.isEnabled = true
                    binding.etServerUrl.isEnabled = true
                    binding.tvActivateStatus.text = outcome.message.ifBlank {
                        "Código inválido ou expirado. Peça um novo código ao seu revendedor no WhatsApp."
                    }
                    binding.tvActivateStatus.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
                    binding.tvActivateStatus.visibility = View.VISIBLE
                    binding.etActivationCode.requestFocus()
                }
            }
        }
    }
}
