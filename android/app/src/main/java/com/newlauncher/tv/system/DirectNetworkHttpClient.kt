package com.newlauncher.tv.system

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.URL
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

data class HttpResponseData(
    val statusCode: Int,
    val body: String,
    val serverDateHeaderEpochMs: Long? = null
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
    private val trackedDirectNetworks = ConcurrentHashMap.newKeySet<Network>()

    private val directNetworkTrackerCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            trackedDirectNetworks.add(network)
        }

        override fun onLost(network: Network) {
            trackedDirectNetworks.remove(network)
        }
    }

    init {
        registerDirectNetworkTracker()
    }

    private fun registerDirectNetworkTracker() {
        runCatching {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(req, directNetworkTrackerCallback)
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

    /**
     * [v5.1.0] Abre um socket TCP (ou TLS com validação rigorosa de hostname) vinculado à rede física
     * NÃO-VPN (`NET_CAPABILITY_NOT_VPN`), garantindo que o WebSocket de Acesso Remoto Visual NUNCA
     * trafegue pelo túnel seletivo de TV.
     */
    fun openDirectTcpSocket(
        host: String,
        port: Int,
        useTls: Boolean,
        connectTimeoutMs: Int = 5_000,
        readTimeoutMs: Int = 20_000
    ): Socket {
        val directNet = findDirectNonVpnNetwork()
        val plainSocket: Socket = try {
            directNet?.socketFactory?.createSocket() ?: Socket()
        } catch (_: Exception) {
            Socket()
        }
        try {
            plainSocket.tcpNoDelay = true
            plainSocket.soTimeout = readTimeoutMs
            plainSocket.connect(InetSocketAddress(host, port), connectTimeoutMs)
            if (!useTls) {
                return plainSocket
            }
            val sslFactory = SSLSocketFactory.getDefault() as SSLSocketFactory
            val sslSocket = sslFactory.createSocket(
                plainSocket,
                host,
                port,
                true
            ) as SSLSocket
            try {
                sslSocket.tcpNoDelay = true
                sslSocket.soTimeout = readTimeoutMs
                sslSocket.startHandshake()
                val verified = HttpsURLConnection.getDefaultHostnameVerifier()
                    .verify(host, sslSocket.session)
                if (!verified) {
                    throw SSLPeerUnverifiedException("Hostname '$host' não verificado no certificado TLS.")
                }
                return sslSocket
            } catch (tlsErr: Throwable) {
                runCatching { sslSocket.close() }
                throw tlsErr
            }
        } catch (err: Throwable) {
            runCatching { plainSocket.close() }
            throw err
        }
    }

    fun getJson(
        urlString: String,
        bearerToken: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 10_000
    ): Result<HttpResponseData> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString), connectTimeoutMs, readTimeoutMs).apply {
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
                for ((k, v) in extraHeaders) {
                    if (k.isNotBlank() && v.isNotBlank()) setRequestProperty(k, v)
                }
            }
            val code = conn.responseCode
            val dateHeaderMs = runCatching { conn.date.takeIf { it > 0L } }.getOrNull()
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 256 * 1024) }.orEmpty()
            Result.success(HttpResponseData(code, body, dateHeaderMs))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    fun postJson(
        urlString: String,
        jsonBody: String,
        bearerToken: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 10_000
    ): Result<HttpResponseData> {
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
                for ((k, v) in extraHeaders) {
                    if (k.isNotBlank() && v.isNotBlank()) setRequestProperty(k, v)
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
            Result.success(HttpResponseData(code, body, dateHeaderMs))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Envia payload binário (ex.: frame JPEG do Acesso Remoto Visual) SEMPRE via rede física direta
     * (`NET_CAPABILITY_NOT_VPN`), garantindo que o tráfego de suporte nunca passe pela VPN seletiva.
     */
    fun postBytes(
        urlString: String,
        bytes: ByteArray,
        contentType: String,
        bearerToken: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 5_000,
        readTimeoutMs: Int = 6_000
    ): Result<HttpResponseData> {
        var conn: HttpURLConnection? = null
        return try {
            conn = openDirectConnection(URL(urlString), connectTimeoutMs, readTimeoutMs).apply {
                requestMethod = "POST"
                doOutput = true
                setFixedLengthStreamingMode(bytes.size)
                setRequestProperty("Content-Type", contentType)
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
                for ((k, v) in extraHeaders) {
                    if (k.isNotBlank() && v.isNotBlank()) setRequestProperty(k, v)
                }
            }
            conn.outputStream.use { out ->
                out.write(bytes)
                out.flush()
            }
            val code = conn.responseCode
            val dateHeaderMs = runCatching { conn.date.takeIf { it > 0L } }.getOrNull()
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { readUtf8Bounded(it, 64 * 1024) }.orEmpty()
            Result.success(HttpResponseData(code, body, dateHeaderMs))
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
