package com.newlauncher.firevpn.ui

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.Window
import com.newlauncher.firevpn.BuildConfig
import com.newlauncher.firevpn.R
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnUiState
import com.newlauncher.firevpn.databinding.DialogFirevpnDetailsBinding
import com.newlauncher.firevpn.service.FireVpnRuntime
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Modal "Ver detalhes / Desvincular" 100% operável por controle remoto D-Pad Fire TV.
 */
object FireVpnDetailsDialog {

    fun show(
        context: Context,
        runtime: FireVpnRuntime,
        onUnlinked: () -> Unit
    ): Dialog {
        val dialog = Dialog(context, R.style.Theme_FireVpnDialog)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val binding = DialogFirevpnDetailsBinding.inflate(LayoutInflater.from(context))
        dialog.setContentView(binding.root)

        val mainHandler = Handler(Looper.getMainLooper())
        var confirmUnlinkArmed = false

        fun bindState(state: FireVpnUiState) {
            binding.tvDetailVersion.text = "v${BuildConfig.VERSION_NAME}"
            binding.tvDetailDeviceId.text = "Dispositivo: ${state.deviceId.ifBlank { "--" }} (FIRESTICK_VPN_ONLY)"
            val licenseText = when {
                state.locked -> "Bloqueada pelo suporte"
                state.license == null -> "Não sincronizada"
                state.licenseValid -> {
                    val exp = if (state.license.expiresAtEpochMs > 4_000_000_000_000L) {
                        "Sem vencimento"
                    } else {
                        SimpleDateFormat("dd/MM/yyyy", Locale("pt", "BR")).format(Date(state.license.expiresAtEpochMs))
                    }
                    "Ativa (válida até $exp)"
                }
                else -> "Vencida ou suspensa (${state.license.status.name})"
            }
            binding.tvDetailLicense.text = "Licença: $licenseText"
            binding.tvDetailMode.text = "Modo VPN: " + if (state.mode == FireVpnMode.FIXED_24H) {
                "Fixa 24h (Modo Turbo)"
            } else {
                "Automática (só quando a operadora bloquear)"
            }
            val tvStatus = if (state.tvAppInstalled) "Instalado" else "Não instalado"
            binding.tvDetailTvApp.text = "App de TV autorizado: ${state.tvAppDisplayName} (${state.tvAppPackage}) · $tvStatus"
            binding.tvDetailServer.text = "Servidor VPN: ${state.activeServerName.ifBlank { "BR São Paulo (Auto)" }} · Escudo DNS: ${if (state.dnsShieldEnabled) "Ligado" else "Desligado"}"
            val probe = state.lastProbeSnapshot
            binding.tvDetailIspProbe.text = if (probe != null) {
                "Teste DNS vs DoH: ${probe.evidenceCode} · ${probe.details}"
            } else {
                "Teste DNS vs DoH: Use 'Testar Bloqueio Agora' para inspecionar sua operadora."
            }
        }

        bindState(runtime.uiState.value)

        FireVpnFocusHelper.attach(binding.btnDetailSync)
        FireVpnFocusHelper.attach(binding.btnDetailUpdate)
        FireVpnFocusHelper.attach(binding.btnDetailUnlink)
        FireVpnFocusHelper.attach(binding.btnDetailClose)

        binding.btnDetailSync.setOnClickListener {
            binding.tvDetailActionStatus.visibility = View.VISIBLE
            binding.tvDetailActionStatus.text = "Sincronizando configuração com o servidor..."
            runtime.syncConfigNow(applyRemoteMode = true) { _, msg ->
                mainHandler.post {
                    binding.tvDetailActionStatus.text = msg
                    bindState(runtime.uiState.value)
                }
            }
        }

        binding.btnDetailUpdate.setOnClickListener {
            binding.tvDetailActionStatus.visibility = View.VISIBLE
            binding.tvDetailActionStatus.text = "Verificando atualização oficial fora da VPN..."
            runtime.checkAndInstallSelfUpdate(
                onProgress = { progressMsg ->
                    mainHandler.post {
                        binding.tvDetailActionStatus.text = progressMsg
                    }
                },
                onDone = { _, msg ->
                    mainHandler.post {
                        binding.tvDetailActionStatus.text = msg
                    }
                }
            )
        }

        binding.btnDetailUnlink.setOnClickListener {
            if (!confirmUnlinkArmed) {
                confirmUnlinkArmed = true
                binding.tvDetailActionStatus.visibility = View.VISIBLE
                binding.tvDetailActionStatus.text = "Aperte OK novamente em Desvincular para confirmar e remover o código deste Fire Stick."
                binding.btnDetailUnlink.text = "Confirmar Desvínculo"
                return@setOnClickListener
            }
            binding.tvDetailActionStatus.text = "Desvinculando aparelho e encerrando VPN..."
            runtime.unlinkDevice {
                mainHandler.post {
                    dialog.dismiss()
                    onUnlinked()
                }
            }
        }

        binding.btnDetailClose.setOnClickListener { dialog.dismiss() }

        dialog.show()
        binding.btnDetailClose.post { binding.btnDetailClose.requestFocus() }
        return dialog
    }
}
