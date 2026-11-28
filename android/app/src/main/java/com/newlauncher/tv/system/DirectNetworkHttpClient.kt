package com.newlauncher.tv.system

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL
import java.util.Collections

data class HttpResponseData(
    val statusCode: Int,
    val body: String
)

enum class PhysicalMedium {
    WIFI,
    ETHERNET,
    OTHER,
    NONE
}

data class PhysicalNetworkSnapshot(
    val hasInternet: Boolean,
    val medium: PhysicalMedium,
    val localIp: String?,
    val wifiSsid: String?,
    val wifiRssiDbm: Int?
)

/**
 * Cliente HTTP que vincula explicitamente chamadas do Control Plane, downloads de APK,
 * banners, imagens e heartbeat à rede física NÃO-VPN (`NET_CAPABILITY_NOT_VPN`),
 * assegurando que tráfego da plataforma NUNCA passe pela VPN seletiva!
 */
class DirectNetworkHttpClient(context: Context) {

    private val appContext = context.applicationContext
    private val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager

    fun findDirectNonVpnNetwork(): Network? {
        return try {
            @Suppress("DEPRECATION")
            val networks = cm.allNetworks
            var fallback: Network? = null
            for (net in networks) {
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

    fun openDirectConnection(url: URL, connectTimeoutMs: Int = 8_000, readTimeoutMs: Int = 10_000): HttpURLConnection {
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

    fun getJson(urlString: String, bearerToken: String? = null): Result<HttpResponseData> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString)).apply {
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 256 * 1024) }.orEmpty()
            Result.success(HttpResponseData(code, body))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    fun postJson(urlString: String, jsonBody: String, bearerToken: String? = null): Result<HttpResponseData> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString)).apply {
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
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 256 * 1024) }.orEmpty()
            Result.success(HttpResponseData(code, body))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    fun inspectPhysicalNetwork(): PhysicalNetworkSnapshot {
        var hasInternet = false
        var medium = PhysicalMedium.NONE
        try {
            @Suppress("DEPRECATION")
            for (net in cm.allNetworks) {
                val caps = cm.getNetworkCapabilities(net) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
                if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    hasInternet = true
                    when {
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> medium = PhysicalMedium.ETHERNET
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> {
                            if (medium != PhysicalMedium.ETHERNET) medium = PhysicalMedium.WIFI
                        }
                        medium == PhysicalMedium.NONE -> medium = PhysicalMedium.OTHER
                    }
                }
            }
        } catch (_: Exception) {
        }
        if (!hasInternet) {
            try {
                @Suppress("DEPRECATION")
                val info = cm.activeNetworkInfo
                @Suppress("DEPRECATION")
                if (info != null && info.isConnected) {
                    hasInternet = true
                    @Suppress("DEPRECATION")
                    medium = when (info.type) {
                        ConnectivityManager.TYPE_ETHERNET -> PhysicalMedium.ETHERNET
                        ConnectivityManager.TYPE_WIFI -> PhysicalMedium.WIFI
                        else -> PhysicalMedium.OTHER
                    }
                }
            } catch (_: Exception) {
            }
        }

        var ssid: String? = null
        var rssi: Int? = null
        if (medium == PhysicalMedium.WIFI && wifiManager != null) {
            try {
                @Suppress("DEPRECATION")
                val wi = wifiManager.connectionInfo
                if (wi != null) {
                    if (wi.rssi in -120..-1) rssi = wi.rssi
                    val raw = wi.ssid?.trim()?.removePrefix("\"")?.removeSuffix("\"")
                    if (!raw.isNullOrBlank() && raw != "<unknown ssid>" && raw != "0x") ssid = raw
                }
            } catch (_: Exception) {
            }
        }

        var lanIp: String? = null
        try {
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
        } catch (_: Exception) {
        }

        return PhysicalNetworkSnapshot(
            hasInternet = hasInternet,
            medium = medium,
            localIp = lanIp,
            wifiSsid = ssid,
            wifiRssiDbm = rssi
        )
    }

    private fun readUtf8Bounded(stream: java.io.InputStream, maxBytes: Int): String {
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
