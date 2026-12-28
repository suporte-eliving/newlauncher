package com.tvguard.launcher.system

import com.tvguard.launcher.BuildConfig
import com.tvguard.launcher.core.ConfigParser
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

data class HealthCheckResult(
    val ok: Boolean,
    val httpCode: Int,
    val latencyMs: Long,
    val message: String
)

object HealthChecker {

    private const val CONNECT_TIMEOUT_MS = 5_000
    private const val READ_TIMEOUT_MS = 5_000

    fun checkServerHealth(urlString: String = BuildConfig.HEALTH_CHECK_URL): HealthCheckResult {
        val start = System.nanoTime()
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(urlString)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Connection", "close")
            }
            val code = conn.responseCode
            val latency = ((System.nanoTime() - start) / 1_000_000L).coerceAtLeast(1L)
            if (code in 200..299) {
                HealthCheckResult(
                    ok = true,
                    httpCode = code,
                    latencyMs = latency,
                    message = "Servidor respondeu em ${latency} ms (HTTP $code)"
                )
            } else {
                HealthCheckResult(
                    ok = false,
                    httpCode = code,
                    latencyMs = latency,
                    message = "Resposta inesperada HTTP $code (${latency} ms)"
                )
            }
        } catch (e: Exception) {
            val latency = ((System.nanoTime() - start) / 1_000_000L).coerceAtLeast(1L)
            HealthCheckResult(
                ok = false,
                httpCode = -1,
                latencyMs = latency,
                message = "Falha na verificação: ${e.javaClass.simpleName}"
            )
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    fun fetchRemoteConfigJson(urlString: String): Result<String> {
        if (!ConfigParser.isSafeRemoteUrl(urlString)) {
            return Result.failure(IllegalArgumentException("Use uma URL HTTPS válida."))
        }
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(urlString.trim())
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Connection", "close")
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                return Result.failure(IllegalStateException("HTTP $code ao baixar configuração."))
            }
            val text = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                val sb = StringBuilder()
                val buf = CharArray(2048)
                var total = 0
                while (true) {
                    val n = reader.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > 128 * 1024) break // Limite de segurança 128 KB
                    sb.append(buf, 0, n)
                }
                sb.toString()
            }
            Result.success(text)
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }
}
