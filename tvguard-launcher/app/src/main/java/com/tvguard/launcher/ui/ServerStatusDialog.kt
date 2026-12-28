package com.tvguard.launcher.ui

import android.app.Dialog
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.tvguard.launcher.BuildConfig
import com.tvguard.launcher.R
import com.tvguard.launcher.core.ServerVisualTone
import com.tvguard.launcher.core.WifiStabilityTracker
import com.tvguard.launcher.databinding.DialogServerStatusBinding
import com.tvguard.launcher.system.ConnectionMedium
import com.tvguard.launcher.system.HealthChecker
import com.tvguard.launcher.system.InstalledAppsRepository
import com.tvguard.launcher.system.LiveNetworkReport
import com.tvguard.launcher.system.NetworkMonitor
import java.util.concurrent.Executors

class ServerStatusDialog(
    context: Context,
    private val networkMonitor: NetworkMonitor,
    private val appsRepo: InstalledAppsRepository
) : Dialog(context, R.style.Theme_TVGuardDialog) {

    private val binding = DialogServerStatusBinding.inflate(LayoutInflater.from(context))
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    init {
        setContentView(binding.root)
        setCancelable(true)
        setCanceledOnTouchOutside(true)

        renderReport(networkMonitor.getCurrentReport())

        binding.btnTestNow.setOnClickListener {
            networkMonitor.refreshNow()
            renderReport(networkMonitor.getCurrentReport())
            runLatencyCheck()
        }

        binding.btnManageConnection.setOnClickListener {
            val launched = appsRepo.launchPackage(BuildConfig.VPN_PACKAGE_NAME)
            if (launched) {
                dismiss()
            } else {
                Toast.makeText(
                    context,
                    "Aplicativo de conexão (${BuildConfig.VPN_PACKAGE_NAME}) não está instalado.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        binding.btnCloseServerStatus.setOnClickListener { dismiss() }

        setOnDismissListener {
            ioExecutor.shutdownNow()
        }

        binding.btnTestNow.requestFocus()
        runLatencyCheck()
    }

    fun updateLiveReport(report: LiveNetworkReport) {
        if (isShowing) {
            renderReport(report)
        }
    }

    private fun renderReport(report: LiveNetworkReport) {
        binding.tvModalStatusBadge.text = report.status.pillLabel
        when (report.status.tone) {
            ServerVisualTone.ONLINE -> {
                binding.viewModalStatusDot.setBackgroundResource(R.drawable.ic_dot_green)
                binding.tvModalStatusBadge.setBackgroundResource(R.drawable.bg_header_pill_online)
                binding.tvModalStatusBadge.setTextColor(ContextCompat.getColor(context, R.color.emerald_bright))
            }
            ServerVisualTone.WARNING -> {
                binding.viewModalStatusDot.setBackgroundResource(R.drawable.ic_dot_amber)
                binding.tvModalStatusBadge.setBackgroundResource(R.drawable.bg_header_pill_warn)
                binding.tvModalStatusBadge.setTextColor(ContextCompat.getColor(context, R.color.amber_bright))
            }
            ServerVisualTone.ERROR -> {
                binding.viewModalStatusDot.setBackgroundResource(R.drawable.ic_dot_red)
                binding.tvModalStatusBadge.setBackgroundResource(R.drawable.bg_header_pill_error)
                binding.tvModalStatusBadge.setTextColor(ContextCompat.getColor(context, R.color.red_primary))
            }
        }

        val mediumText = when (report.medium) {
            ConnectionMedium.WIFI -> "Wi-Fi conectado"
            ConnectionMedium.ETHERNET -> "Cabo Ethernet conectado"
            ConnectionMedium.OTHER -> "Rede ativa"
            ConnectionMedium.NONE -> "Sem conexão de rede"
        }
        binding.tvNetType.text = mediumText

        val details = buildString {
            if (report.medium == ConnectionMedium.WIFI) {
                append("Rede: ").append(report.wifiSsid ?: "Wi-Fi ativo").append("\n")
                val rssi = report.wifiRssiDbm
                if (rssi != null) {
                    val quality = when {
                        rssi >= -60 -> "Ótimo"
                        rssi >= -72 -> "Bom"
                        rssi >= -82 -> "Regular"
                        else -> "Fraco"
                    }
                    append("Sinal: ").append(rssi).append(" dBm (").append(quality).append(")\n")
                }
            }
            append("IP local: ").append(report.localIp ?: "Indisponível").append("\n")
            append("Trocas Wi-Fi (1h): ").append(report.wifiSwitchesLastHour)
        }
        binding.tvNetDetails.text = details

        if (report.wifiSwitchesLastHour >= WifiStabilityTracker.UNSTABLE_THRESHOLD_PER_HOUR) {
            binding.tvWifiFlapAlert.visibility = View.VISIBLE
            binding.tvWifiFlapAlert.text = "⚠ ${report.wifiStabilityText}"
        } else {
            binding.tvWifiFlapAlert.visibility = View.GONE
        }

        val vpnInstalled = appsRepo.isPackageInstalled(BuildConfig.VPN_PACKAGE_NAME)
        val vpnVersion = appsRepo.getPackageVersionName(BuildConfig.VPN_PACKAGE_NAME)

        binding.tvProtectedState.text = if (report.hasProtectedTunnel) {
            "Ativa (${report.tunnelInterfaceName ?: "tun0"})"
        } else {
            "Inativa no momento"
        }

        binding.tvProtectedDetails.text = buildString {
            append("Interface: ").append(report.tunnelInterfaceName ?: "Nenhuma detectada").append("\n")
            append("IP interno: ").append(report.tunnelIp ?: "Não atribuído").append("\n")
            append("Módulo TVGuard: ").append(
                if (vpnInstalled) "Instalado (v${vpnVersion ?: "?"})" else "Não instalado"
            )
            if (!report.clockValid) {
                append("\n⚠ Relógio do aparelho desatualizado")
            }
        }
    }

    private fun runLatencyCheck() {
        binding.tvLatencyResult.text = "Testando conexão com o servidor…"
        binding.tvLatencyResult.setTextColor(ContextCompat.getColor(context, R.color.text_secondary))
        binding.btnTestNow.isEnabled = false

        ioExecutor.execute {
            val result = HealthChecker.checkServerHealth()
            mainHandler.post {
                if (!isShowing) return@post
                binding.btnTestNow.isEnabled = true
                binding.tvLatencyResult.text = result.message
                val colorRes = if (result.ok) R.color.emerald_bright else R.color.amber_bright
                binding.tvLatencyResult.setTextColor(ContextCompat.getColor(context, colorRes))
            }
        }
    }
}
