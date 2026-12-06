package com.newlauncher.firevpn.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import java.io.BufferedReader
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

data class FireHttpResponse(
    val statusCode: Int,
    val body: String,
    val serverDateHeaderEpochMs: Long? = null
)

enum class FirePhysicalMedium {
    WIFI,
    ETHERNET,
    OTHER,
    NONE
}

data class FirePhysicalNetworkSnapshot(
    val hasInternet: Boolean,
    val medium: FirePhysicalMedium,
    val localIp: String?,
    val wifiRssiDbm: Int?
) {
    fun displayLabel(): String {
        if (!hasInternet) return "Sem rede"
        return when (medium) {
            FirePhysicalMedium.ETHERNET -> "Cabo Ethernet"
            FirePhysicalMedium.WIFI -> "Wi-Fi"
            FirePhysicalMedium.OTHER -> "Online"
            FirePhysicalMedium.NONE -> "Sem rede"
        }
    }
}

/**
 * Cliente HTTP(S) vinculado explicitamente à rede física NÃO-VPN (`NET_CAPABILITY_NOT_VPN`).
 * Garante que Control Plane (`/device/enroll`, `/device/config`, `/device/heartbeat`, sessões VPN)
 * e downloads de APK JAMAIS trafeguem pelo túnel WireGuard seletivo!
 */
class DirectNonVpnHttpClient(context: Context) {

    private val appContext = context.applicationContext
    private val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private val trackedDirectNetworks = ConcurrentHashMap.newKeySet<Network>()

    private val trackerCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            trackedDirectNetworks.add(network)
        }

        override fun onLost(network: Network) {
            trackedDirectNetworks.remove(network)
        }
    }

    init {
        runCatching {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(req, trackerCallback)
        }
    }

    fun findDirectNonVpnNetwork(): Network? {
        return try {
            val candidates = LinkedHashSet<Network>()
            candidates.addAll(trackedDirectNetworks)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                cm.activeNetwork?.let { candidates.add(it) }
            }
            @Suppress("DEPRECATION")
            cm.allNetworks.forEach { candidates.add(it) }

            var fallback: Network? = null
            for (net in candidates) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
                if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                ) {
                    return net
                }
                if (fallback == null) fallback = net
            }
            fallback
        } catch (_: Exception) {
            null
        }
    }

    fun openDirectConnection(
        url: URL,
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 10_000
    ): HttpURLConnection {
        val directNet = findDirectNonVpnNetwork()
        val conn = try {
            if (directNet != null) {
                directNet.openConnection(url) as HttpURLConnection
            } else {
                url.openConnection() as HttpURLConnection
            }
        } catch (_: Exception) {
            url.openConnection() as HttpURLConnection
        }
        conn.connectTimeout = connectTimeoutMs
        conn.readTimeout = readTimeoutMs
        conn.useCaches = false
        conn.setRequestProperty("Connection", "close")
        return conn
    }

    fun getJson(
        urlString: String,
        bearerToken: String? = null,
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 10_000
    ): Result<FireHttpResponse> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString), connectTimeoutMs, readTimeoutMs).apply {
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
            }
            val code = conn.responseCode
            val dateHeaderMs = runCatching { conn.date.takeIf { it > 0L } }.getOrNull()
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 256 * 1024) }.orEmpty()
            Result.success(FireHttpResponse(code, body, dateHeaderMs))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    fun postJson(
        urlString: String,
        jsonBody: String,
        bearerToken: String? = null,
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 10_000
    ): Result<FireHttpResponse> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString), connectTimeoutMs, readTimeoutMs).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(jsonBody)
                writer.flush()
            }
            val code = conn.responseCode
            val dateHeaderMs = runCatching { conn.date.takeIf { it > 0L } }.getOrNull()
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 256 * 1024) }.orEmpty()
            Result.success(FireHttpResponse(code, body, dateHeaderMs))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    fun inspectPhysicalNetwork(): FirePhysicalNetworkSnapshot {
        var hasInternet = false
        var medium = FirePhysicalMedium.NONE
        runCatching {
            val candidates = LinkedHashSet<Network>()
            candidates.addAll(trackedDirectNetworks)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                cm.activeNetwork?.let { candidates.add(it) }
            }
            @Suppress("DEPRECATION")
            cm.allNetworks.forEach { candidates.add(it) }

            for (net in candidates) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
                if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    hasInternet = true
                    when {
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> medium = FirePhysicalMedium.ETHERNET
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> {
                            if (medium != FirePhysicalMedium.ETHERNET) medium = FirePhysicalMedium.WIFI
                        }
                        medium == FirePhysicalMedium.NONE -> medium = FirePhysicalMedium.OTHER
                    }
                }
            }
        }
        var rssi: Int? = null
        val wm = wifiManager
        if (medium == FirePhysicalMedium.WIFI && wm != null) {
            runCatching {
                @Suppress("DEPRECATION")
                val wi = wm.connectionInfo
                if (wi != null && wi.rssi in -120..-1) rssi = wi.rssi
            }
        }
        var lanIp: String? = null
        runCatching {
            for (iface in Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!iface.isUp || iface.isLoopback) continue
                val n = iface.name.orEmpty()
                if (n.startsWith("tun") || n.startsWith("wg")) continue
                val addr = Collections.list(iface.inetAddresses)
                    .firstOrNull { it is Inet4Address && !it.isLoopbackAddress }
                    ?.hostAddress
                if (addr != null) {
                    lanIp = addr
                    break
                }
            }
        }
        return FirePhysicalNetworkSnapshot(
            hasInternet = hasInternet,
            medium = medium,
            localIp = lanIp,
            wifiRssiDbm = rssi
        )
    }

    private fun readUtf8Bounded(stream: InputStream, maxBytes: Int): String {
        return BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { reader ->
            val sb = StringBuilder()
            val buf = CharArray(2048)
            var total = 0
            while (true) {
                val n = reader.read(buf)
                if (n <= 0) break
                total += n
                if (total > maxBytes) break
                sb.append(buf, 0, n)
            }
            sb.toString()
        }
    }
}
