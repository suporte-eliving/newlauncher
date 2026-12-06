package com.newlauncher.tv.accessibility

import android.app.Dialog
import android.content.Context
import android.os.Build
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import com.newlauncher.tv.R
import com.newlauncher.tv.databinding.DialogAccessibilityOnboardingBinding
import com.newlauncher.tv.ui.FocusHelper

/**
 * Modal de onboarding em 2 cliques para ativar a Acessibilidade Segura do NewLauncher (API 21–35).
 * Em Android 13–15 (API 33–35), exibe automaticamente a orientação e o atalho para liberar
 * "Configurações restritas" quando o APK foi instalado via sideload.
 */
class AccessibilityOnboardingDialog(
    context: Context,
    private val highlightFeatures: List<String> = emptyList(),
    private val voiceGuide: TvVoiceGuide? = null,
    private val onDismissed: (() -> Unit)? = null
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogAccessibilityOnboardingBinding.inflate(LayoutInflater.from(context))

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.72f).toInt().coerceAtLeast(680)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        val settingsAvailable = NewLauncherAccessibilityService.isAccessibilitySettingsAvailable(context)
        val needsApi33Hint = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

        if (needsApi33Hint) {
            binding.tvAccApi33Hint.visibility = View.VISIBLE
            binding.btnAccAppDetails.visibility = View.VISIBLE
        } else {
            binding.tvAccApi33Hint.visibility = View.GONE
            binding.btnAccAppDetails.visibility = View.GONE
        }

        if (!settingsAvailable) {
            binding.tvAccBody.text =
                "Este modelo de TV Box não exibe o menu de Acessibilidade. " +
                    "O NewLauncher continuará protegendo sua TV no Modo Assistido (1 clique) sempre que necessário."
            binding.btnAccOpenSettings.text = "Abrir Configurações"
        } else if (highlightFeatures.isNotEmpty()) {
            val bullets = buildString {
                append("Ative \"Blindagem e Suporte NewLauncher\" nas Configurações de Acessibilidade:\n")
                if (highlightFeatures.any { it.equals("QUARANTINE", ignoreCase = true) }) {
                    append("• Bloqueia automaticamente apps invasivos e popups (Quarentena)\n")
                }
                if (highlightFeatures.any { it.equals("AUTO_CLEAN", ignoreCase = true) }) {
                    append("• Acelera limpeza de cache e remoção de vírus sem complicação\n")
                }
                if (highlightFeatures.any { it.equals("REMOTE_ASSIST_CONTROL", ignoreCase = true) }) {
                    append("• Permite controle remoto pelo suporte somente quando você autorizar")
                }
            }.trimEnd()
            if (bullets.lines().size >= 2) {
                binding.tvAccBody.text = bullets
            }
        }

        FocusHelper.attachFocusScale(binding.btnAccOpenSettings, FocusHelper.DEFAULT_FOCUSED_SCALE, 10f)
        FocusHelper.attachFocusScale(binding.btnAccAppDetails, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachFocusScale(binding.btnAccLater, FocusHelper.DEFAULT_FOCUSED_SCALE, 8f)
        FocusHelper.attachPressFeedback(binding.btnAccOpenSettings)
        FocusHelper.attachPressFeedback(binding.btnAccAppDetails)
        FocusHelper.attachPressFeedback(binding.btnAccLater)

        binding.btnAccOpenSettings.setOnClickListener {
            // NÃO para a fala aqui para o cliente continuar ouvindo o passo a passo na tela do Android
            voiceGuide?.speak(TvVoiceGuide.Scripts.ACCESSIBILITY_GO_SETTINGS)
            dismiss()
            val opened = NewLauncherAccessibilityService.openAccessibilitySettings(context)
            if (opened) {
                Toast.makeText(
                    context,
                    "Procure \"Blindagem e Suporte NewLauncher\" e ative a chave.",
                    Toast.LENGTH_LONG
                ).show()
            } else {
                Toast.makeText(
                    context,
                    "Menu de Acessibilidade indisponível nesta TV Box.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        binding.btnAccAppDetails.setOnClickListener {
            voiceGuide?.speak(TvVoiceGuide.Scripts.ACCESSIBILITY_API33_DETAILS)
            dismiss()
            val opened = NewLauncherAccessibilityService.openAppDetailsSettings(context)
            if (opened) {
                Toast.makeText(
                    context,
                    "Abra o menu ⋮ no topo e toque em \"Permitir configurações restritas\".",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        binding.btnAccLater.setOnClickListener {
            voiceGuide?.stop()
            dismiss()
        }

        setOnCancelListener {
            voiceGuide?.stop()
        }

        setOnDismissListener {
            onDismissed?.invoke()
        }

        setOnShowListener {
            binding.root.post {
                FocusHelper.animateDialogEnter(binding.root)
                binding.btnAccOpenSettings.requestFocus()
                voiceGuide?.speak(TvVoiceGuide.Scripts.ACCESSIBILITY_OPEN)
            }
        }
    }
}
