package com.newlauncher.tv.ui

import android.app.Dialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import com.newlauncher.tv.R
import com.newlauncher.tv.core.DeliveredAppCredentials
import com.newlauncher.tv.databinding.DialogAppCredentialsBinding

/**
 * Diálogo Obsidian Glass 4K para exibição de Usuário e Senha enviados pelo painel
 * (`DELIVER_APP_CREDENTIALS`), otimizado para leitura a 3 metros da TV e D-Pad:
 * - Botão primário "Abrir App de TV Agora" focado por padrão (copia usuário + abre o app);
 * - Cópia 1-clique para Usuário e Senha na área de transferência do Android;
 * - Reabrível a qualquer momento no modal de Suporte ("Ver Usuário e Senha").
 */
class AppCredentialsDialog(
    context: Context,
    private val credentials: DeliveredAppCredentials,
    private val fallbackTvPackage: String,
    private val onOpenTvApp: (packageName: String) -> Unit
) : Dialog(context, R.style.Theme_NewLauncherDialog) {

    private val binding = DialogAppCredentialsBinding.inflate(LayoutInflater.from(context))

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        val targetWidth = (context.resources.displayMetrics.widthPixels * 0.72f).toInt().coerceAtLeast(680)
        window?.setLayout(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)

        val friendlyApp = credentials.displayAppName()
        binding.tvCredentialsAppNameBadge.text = friendlyApp
        binding.tvCredentialsTitle.text = "Dados de Acesso da TV"
        binding.tvCredentialsSubtitle.text = "Aplicativo: $friendlyApp"

        binding.tvCredentialsUsername.text = credentials.username.ifBlank { "—" }
        binding.tvCredentialsPassword.text = credentials.password.ifBlank { "—" }

        val extraLines = buildString {
            if (credentials.serverUrl.isNotBlank()) {
                append("Servidor: ").append(credentials.serverUrl)
            }
            if (credentials.notes.isNotBlank()) {
                if (isNotEmpty()) append("\n")
                append(credentials.notes)
            }
        }
        if (extraLines.isNotBlank()) {
            binding.tvCredentialsExtra.text = extraLines
            binding.boxCredentialsExtra.visibility = View.VISIBLE
        }

        val targetPackage = credentials.packageName.ifBlank { fallbackTvPackage }

        binding.btnOpenTvAppNow.setOnClickListener {
            if (credentials.username.isNotBlank()) {
                copyToClipboard(context, "Usuário TV", credentials.username)
                Toast.makeText(context, "Usuário copiado! Abrindo $friendlyApp…", Toast.LENGTH_SHORT).show()
            }
            dismiss()
            onOpenTvApp(targetPackage)
        }

        binding.btnCopyUsername.setOnClickListener {
            if (credentials.username.isBlank()) {
                Toast.makeText(context, "Usuário não informado.", Toast.LENGTH_SHORT).show()
            } else {
                copyToClipboard(context, "Usuário TV", credentials.username)
                Toast.makeText(context, "Usuário copiado!", Toast.LENGTH_SHORT).show()
            }
        }

        binding.btnCopyPassword.setOnClickListener {
            if (credentials.password.isBlank()) {
                Toast.makeText(context, "Senha não informada.", Toast.LENGTH_SHORT).show()
            } else {
                copyToClipboard(context, "Senha TV", credentials.password)
                Toast.makeText(context, "Senha copiada!", Toast.LENGTH_SHORT).show()
            }
        }

        binding.btnCloseCredentials.setOnClickListener { dismiss() }

        listOf(
            binding.btnOpenTvAppNow to 10f,
            binding.btnCopyUsername to 8f,
            binding.btnCopyPassword to 8f,
            binding.btnCloseCredentials to 8f
        ).forEach { (btn, elevation) ->
            FocusHelper.attachFocusScale(btn, FocusHelper.DEFAULT_FOCUSED_SCALE, elevation)
            FocusHelper.attachPressFeedback(btn)
        }

        binding.root.post {
            FocusHelper.animateDialogEnter(binding.root)
            binding.btnOpenTvAppNow.requestFocus()
        }
    }

    companion object {
        fun copyToClipboard(context: Context, label: String, text: String): Boolean {
            if (text.isBlank()) return false
            return try {
                val cm = context.applicationContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    ?: return false
                cm.setPrimaryClip(ClipData.newPlainText(label, text))
                true
            } catch (_: Exception) {
                false
            }
        }
    }
}
