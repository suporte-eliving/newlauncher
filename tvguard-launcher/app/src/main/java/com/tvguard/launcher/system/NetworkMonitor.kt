package com.tvguard.launcher.system

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.tvguard.launcher.BuildConfig
import com.tvguard.launcher.core.NetworkEvaluationInput
import com.tvguard.launcher.core.ServerStatusEngine
import com.tvguard.launcher.core.ServerStatusSnapshot
import com.tvguard.launcher.core.WifiStabilityTracker
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Collections

enum class ConnectionMedium {
    WIFI,
    ETHERNET,
    OTHER,
    NONE
}

data class LiveNetworkReport(
    val status: ServerStatusSnapshot,
    val medium: ConnectionMedium,
    val hasInternet: Boolean,
    val hasProtectedTunnel: Boolean,
    val tunnelInterfaceName: String?,
    val tunnelIp: String?,
    val localIp: String?,
    val wifiSsid: String?,
    val wifiRssiDbm: Int?,
    val wifiSwitchesLastHour: Int,
    val wifiStabilityText: String,
    val clockValid: Boolean
)

class NetworkMonitor(
    context: Context,
    private val onUpdate: (LiveNetworkReport) -> Unit
) {
    private val appContext = context.applicationContext
    private val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stabilityTracker = WifiStabilityTracker()

    private var started = false
    private var lastNetChangeElapsedMs = SystemClock.elapsedRealtime()
    private var latestReport: LiveNetworkReport? = null

    private val periodicPoll = object : Runnable {
        override fun run() {
            if (!started) return
            refreshNow()
            mainHandler.postDelayed(this, POLL_INTERVAL_MS)
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            lastNetChangeElapsedMs = SystemClock.elapsedRealtime()
            scheduleDebouncedRefresh()
        }

        override fun onLost(network: Network) {
            lastNetChangeElapsedMs = SystemClock.elapsedRealtime()
            scheduleDebouncedRefresh()
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            scheduleDebouncedRefresh()
        }
    }

    @Suppress("DEPRECATION")
    private val legacyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            lastNetChangeElapsedMs = SystemClock.elapsedRealtime()
            scheduleDebouncedRefresh()
        }
    }

    private val debouncedRefresh = Runnable { refreshNow() }

    fun start() {
        if (started) return
        started = true
        lastNetChangeElapsedMs = SystemClock.elapsedRealtime()
        try {
            val request = NetworkRequest.Builder()
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(request, networkCallback)
        } catch (_: Exception) {
            // Fallback garantido abaixo
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            try {
                @Suppress("DEPRECATION")
                val filter = IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION)
                appContext.registerReceiver(legacyReceiver, filter)
            } catch (_: Exception) {
            }
        }
        refreshNow()
        mainHandler.postDelayed(periodicPoll, POLL_INTERVAL_MS)
    }

    fun stop() {
        if (!started) return
        started = false
        mainHandler.removeCallbacks(periodicPoll)
        mainHandler.removeCallbacks(debouncedRefresh)
        try {
            cm.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            try {
                appContext.unregisterReceiver(legacyReceiver)
            } catch (_: Exception) {
            }
        }
    }

    fun getCurrentReport(): LiveNetworkReport {
        return latestReport ?: computeReport().also { latestReport = it }
    }

    fun refreshNow() {
        val report = computeReport()
        latestReport = report
        mainHandler.post { onUpdate(report) }
    }

    private fun scheduleDebouncedRefresh() {
        mainHandler.removeCallbacks(debouncedRefresh)
        mainHandler.postDelayed(debouncedRefresh, 450L)
    }

    private fun computeReport(): LiveNetworkReport {
        val nowWall = System.currentTimeMillis()
        val nowElapsed = SystemClock.elapsedRealtime()

        var hasInternet = false
        var hasVpnTransport = false
        var medium = ConnectionMedium.NONE
        var activeNetId = ""

        try {
            @Suppress("DEPRECATION")
            val allNetworks = cm.allNetworks
            for (net in allNetworks) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                    hasVpnTransport = true
                }
                val isInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                if (isInternet) {
                    val validated = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ||
                            isActiveNetworkFallback(net)
                    } else {
                        true
                    }
                    if (validated) {
                        hasInternet = true
                    }
                    when {
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> {
                            medium = ConnectionMedium.ETHERNET
                            activeNetId = "eth:${net.hashCode()}"
                        }
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> {
                            if (medium != ConnectionMedium.ETHERNET) {
                                medium = ConnectionMedium.WIFI
                                activeNetId = "wifi:${net.hashCode()}"
                            }
                        }
                        medium == ConnectionMedium.NONE -> {
                            medium = ConnectionMedium.OTHER
                            activeNetId = "net:${net.hashCode()}"
                        }
                    }
                }
            }
        } catch (_: Exception) {
        }

        // Fallback para ROMs Android 5–7 onde activeNetworkInfo reporta estado físico
        if (!hasInternet || medium == ConnectionMedium.NONE) {
            try {
                @Suppress("DEPRECATION")
                val info = cm.activeNetworkInfo
                if (info != null && info.isConnected) {
                    hasInternet = true
                    @Suppress("DEPRECATION")
                    when (info.type) {
                        ConnectivityManager.TYPE_ETHERNET -> medium = ConnectionMedium.ETHERNET
                        ConnectivityManager.TYPE_WIFI -> medium = ConnectionMedium.WIFI
                        else -> if (medium == ConnectionMedium.NONE) medium = ConnectionMedium.OTHER
                    }
                }
            } catch (_: Exception) {
            }
        }

        val (tunName, tunIp, lanIp) = inspectNetworkInterfaces()
        val hasProtected = hasVpnTransport || tunName != null

        var ssid: String? = null
        var rssi: Int? = null
        if (medium == ConnectionMedium.WIFI && wifiManager != null) {
            try {
                @Suppress("DEPRECATION")
                val wi = wifiManager.connectionInfo
                if (wi != null) {
                    if (wi.rssi in -120..-1) {
                        rssi = wi.rssi
                    }
                    val rawSsid = wi.ssid?.trim()?.removePrefix("\"")?.removeSuffix("\"")
                    if (!rawSsid.isNullOrBlank() && rawSsid != "<unknown ssid>" && rawSsid != "0x") {
                        ssid = rawSsid
                    }
                    val bssid = wi.bssid?.takeIf { it.isNotBlank() && it != "02:00:00:00:00:00" }
                    if (!bssid.isNullOrBlank()) {
                        activeNetId = "bssid:$bssid"
                    } else if (!ssid.isNullOrBlank()) {
                        activeNetId = "ssid:$ssid"
                    }
                }
            } catch (_: Exception) {
            }
        }

        if (medium == ConnectionMedium.WIFI && activeNetId.isNotBlank()) {
            stabilityTracker.recordObservation(activeNetId, nowWall)
        }
        val switchCount = stabilityTracker.switchesInWindow(nowWall)
        val stabilityText = stabilityTracker.buildDiagnosticMessage(nowWall)

        val status = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = nowWall,
                minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS,
                hasInternet = hasInternet,
                hasProtectedInterface = hasProtected,
                elapsedSinceStartOrNetChangeMs = (nowElapsed - lastNetChangeElapsedMs).coerceAtLeast(0L),
                wifiSwitchCountLastHour = switchCount
            )
        )

        return LiveNetworkReport(
            status = status,
            medium = medium,
            hasInternet = hasInternet,
            hasProtectedTunnel = hasProtected,
            tunnelInterfaceName = tunName,
            tunnelIp = tunIp,
            localIp = lanIp,
            wifiSsid = ssid,
            wifiRssiDbm = rssi,
            wifiSwitchesLastHour = switchCount,
            wifiStabilityText = stabilityText,
            clockValid = ServerStatusEngine.isClockValid(nowWall, BuildConfig.MIN_VALID_EPOCH_MS)
        )
    }

    private fun isActiveNetworkFallback(net: Network): Boolean {
        return try {
            @Suppress("DEPRECATION")
            val active = cm.activeNetworkInfo
            active != null && active.isConnected
        } catch (_: Exception) {
            false
        }
    }

    private data class InterfaceInspection(
        val tunName: String?,
        val tunIp: String?,
        val lanIp: String?
    )

    private fun inspectNetworkInterfaces(): InterfaceInspection {
        var tunName: String? = null
        var tunIp: String? = null
        var lanIp: String? = null
        try {
            val ifaces = Collections.list(NetworkInterface.getNetworkInterfaces())
            for (iface in ifaces) {
                if (!iface.isUp || iface.isLoopback) continue
                val name = iface.name.orEmpty()
                val ipv4 = Collections.list(iface.inetAddresses)
                    .firstOrNull { it is Inet4Address && !it.isLoopbackAddress }
                    ?.hostAddress
                if (name.startsWith("tun") || name.startsWith("wg")) {
                    if (tunName == null || name == "tun0") {
                        tunName = name
                        tunIp = ipv4
                    }
                } else if (lanIp == null && ipv4 != null && (name.startsWith("wlan") || name.startsWith("eth"))) {
                    lanIp = ipv4
                }
            }
        } catch (_: Exception) {
        }
        return InterfaceInspection(tunName, tunIp, lanIp)
    }

    companion object {
        private const val POLL_INTERVAL_MS = 5_000L
    }
}
