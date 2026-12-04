package com.newlauncher.smartvpn.player

import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.DiagnosticResult
import com.newlauncher.smartvpn.model.VpnServerProfile
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException

/**
 * Resultado de sondagem leve a endpoints autorizados.
 */
data class EndpointProbeOutcome(
    val reachable: Boolean,
    val latencyMs: Long? = null,
    val httpStatusCode: Int? = null,
    val dnsFailed: Boolean = false,
    val timeoutOrReset: Boolean = false,
    val serverGlobalOutageSuspected: Boolean = false,
    val errorCode: String? = null
)

/**
 * Abstração de sondas leves de conectividade (zero AccessibilityService, zero inspeção invasiva).
 */
interface NetworkProbe {
    fun checkGeneralInternet(): Boolean
    fun checkDns(hosts: List<String>): Boolean
    fun checkDnsOverHttps(hosts: List<String>): Boolean = false
    fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome
    fun probeVpnServerHealth(server: VpnServerProfile): Boolean
    fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome
}

/**
 * Modalidade B: Diagnóstico independente e honesto para aplicativos externos de TV
 * (sem integração de código-fonte).
 *
 * PRINCÍPIOS:
 * - ZERO AccessibilityService, ZERO leitura de tela, ZERO invasão de processo.
 * - Sonda apenas internet geral, DNS e endpoints autorizados pela política do app TV.
 * - NUNCA afirma bloqueio de operadora sem evidência conclusiva; diferencia honestamente
 *   offline, DNS, autenticação (401/403), servidor de TV fora do ar (5xx/outage),
 *   falha específica de rota direta elegível e erro desconhecido.
 */
class ExternalAppDiagnosticProbe(
    private val networkProbe: NetworkProbe,
    private val fallbackControlPlaneUrl: String = DEFAULT_CONTROL_PLANE_HEALTH_URL
) {

    fun diagnoseDirectRoute(
        authorizedEndpoints: List<String>,
        nowEpochMs: Long
    ): DiagnosticResult {
        // 1. Internet geral disponível?
        val internetOk = runCatching { networkProbe.checkGeneralInternet() }.getOrDefault(false)
        if (!internetOk) {
            return DiagnosticResult(
                category = DiagnosticCategory.NETWORK_OFFLINE,
                internetReachable = false,
                dnsOk = false,
                tvEndpointsReachableDirect = false,
                evidenceCode = "INTERNET_UNREACHABLE",
                message = "Sem conectividade geral com a internet; VPN não deve ser ativada.",
                timestampEpochMs = nowEpochMs
            )
        }

        val sanitizedEndpoints = authorizedEndpoints.map { it.trim() }.filter { it.isNotEmpty() }

        // 1b. [v4.4.0] Fallback seguro quando o app autorizado (ex.: UniTV via quick-upload)
        // não possui diagnostic_endpoints cadastrados: valida conectividade direta via DNS +
        // servidor de controle sem marcar eternamente DIRECT_DEGRADED (NO_AUTHORIZED_ENDPOINTS).
        if (sanitizedEndpoints.isEmpty()) {
            val fallbackTargets = listOf(fallbackControlPlaneUrl.trim()).filter { it.isNotEmpty() }
            val fallbackHosts = extractHosts(fallbackTargets).ifEmpty { listOf("one.one.one.one") }
            val fallbackDnsOk = runCatching { networkProbe.checkDns(fallbackHosts) }.getOrDefault(false)
            if (!fallbackDnsOk) {
                return DiagnosticResult(
                    category = DiagnosticCategory.DNS_FAILURE,
                    internetReachable = true,
                    dnsOk = false,
                    tvEndpointsReachableDirect = false,
                    evidenceCode = "FALLBACK_DNS_RESOLUTION_FAILED",
                    message = "Falha na resolução DNS durante fallback seguro de conectividade direta.",
                    timestampEpochMs = nowEpochMs
                )
            }

            val fallbackOutcome = if (fallbackTargets.isNotEmpty()) {
                runCatching {
                    networkProbe.probeDirectTvEndpoints(fallbackTargets)
                }.getOrElse {
                    EndpointProbeOutcome(reachable = false, errorCode = "FALLBACK_PROBE_EXCEPTION")
                }
            } else {
                EndpointProbeOutcome(reachable = true, errorCode = "FALLBACK_INTERNET_DNS_OK")
            }

            if (fallbackOutcome.dnsFailed) {
                return DiagnosticResult(
                    category = DiagnosticCategory.DNS_FAILURE,
                    internetReachable = true,
                    dnsOk = false,
                    tvEndpointsReachableDirect = false,
                    evidenceCode = fallbackOutcome.errorCode ?: "FALLBACK_PROBE_DNS_FAILED",
                    message = "Falha de DNS durante sondagem de fallback de conectividade direta.",
                    timestampEpochMs = nowEpochMs
                )
            }

            return if (fallbackOutcome.reachable) {
                DiagnosticResult(
                    category = DiagnosticCategory.DIRECT_OK,
                    internetReachable = true,
                    dnsOk = true,
                    tvEndpointsReachableDirect = true,
                    directLatencyMs = fallbackOutcome.latencyMs,
                    httpStatusCode = fallbackOutcome.httpStatusCode,
                    evidenceCode = "DIRECT_FALLBACK_CONTROL_PLANE_OK",
                    message = "Sem endpoints específicos do app de TV; conectividade direta saudável via fallback do servidor de controle.",
                    timestampEpochMs = nowEpochMs
                )
            } else {
                // Regra T30: internet geral + DNS OK mas sem endpoints específicos do app TV ->
                // queda momentânea do servidor de controle JAMAIS marca DIRECT_DEGRADED nem ativa VPN.
                DiagnosticResult(
                    category = DiagnosticCategory.DIRECT_OK,
                    internetReachable = true,
                    dnsOk = true,
                    tvEndpointsReachableDirect = true,
                    directLatencyMs = fallbackOutcome.latencyMs,
                    httpStatusCode = fallbackOutcome.httpStatusCode,
                    evidenceCode = "DIRECT_FALLBACK_INTERNET_DNS_OK",
                    message = "Sem endpoints específicos do app de TV; internet geral e DNS saudáveis na rota direta.",
                    timestampEpochMs = nowEpochMs
                )
            }
        }

        // 2. Resolução DNS funcionando?
        val hosts = extractHosts(sanitizedEndpoints)
        val dnsOk = runCatching { networkProbe.checkDns(hosts) }.getOrDefault(false)
        if (!dnsOk) {
            val dohOk = runCatching { networkProbe.checkDnsOverHttps(hosts) }.getOrDefault(false)
            if (dohOk) {
                return DiagnosticResult(
                    category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                    internetReachable = true,
                    dnsOk = false,
                    tvEndpointsReachableDirect = false,
                    evidenceCode = "ISP_DNS_BLOCKED_DOH_CONFIRMED",
                    message = "DNS da operadora bloqueou o destino confirmado via DoH; elegível para rota alternativa seletiva.",
                    timestampEpochMs = nowEpochMs
                )
            }
            return DiagnosticResult(
                category = DiagnosticCategory.DNS_FAILURE,
                internetReachable = true,
                dnsOk = false,
                tvEndpointsReachableDirect = false,
                evidenceCode = "DNS_RESOLUTION_FAILED",
                message = "Falha na resolução DNS dos endpoints; problema de DNS, não elegível para VPN automática.",
                timestampEpochMs = nowEpochMs
            )
        }

        // 3. Sondagem leve direta nos endpoints autorizados do serviço de TV
        val outcome = runCatching {
            networkProbe.probeDirectTvEndpoints(sanitizedEndpoints)
        }.getOrElse {
            EndpointProbeOutcome(
                reachable = false,
                errorCode = "PROBE_EXCEPTION"
            )
        }

        if (outcome.reachable) {
            return DiagnosticResult(
                category = DiagnosticCategory.DIRECT_OK,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = true,
                directLatencyMs = outcome.latencyMs,
                httpStatusCode = outcome.httpStatusCode,
                evidenceCode = "DIRECT_ENDPOINTS_HEALTHY",
                message = "Rota direta saudável para os endpoints autorizados.",
                timestampEpochMs = nowEpochMs
            )
        }

        if (outcome.dnsFailed) {
            return DiagnosticResult(
                category = DiagnosticCategory.DNS_FAILURE,
                internetReachable = true,
                dnsOk = false,
                tvEndpointsReachableDirect = false,
                evidenceCode = outcome.errorCode ?: "DIRECT_PROBE_DNS_FAILED",
                message = "Falha de DNS durante sondagem dos endpoints autorizados.",
                timestampEpochMs = nowEpochMs
            )
        }

        val httpCode = outcome.httpStatusCode
        if (httpCode == 401 || httpCode == 403) {
            return DiagnosticResult(
                category = DiagnosticCategory.AUTH_FAILURE,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = false,
                httpStatusCode = httpCode,
                evidenceCode = "HTTP_AUTH_$httpCode",
                message = "Servidor alcançável mas retornou HTTP $httpCode (autenticação/assinatura); VPN não aplicável.",
                timestampEpochMs = nowEpochMs
            )
        }

        if (outcome.serverGlobalOutageSuspected || (httpCode != null && httpCode in 500..599)) {
            return DiagnosticResult(
                category = DiagnosticCategory.TV_SERVER_DOWN,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = false,
                httpStatusCode = httpCode,
                evidenceCode = outcome.errorCode ?: "TV_SERVER_HTTP_${httpCode ?: "OUTAGE"}",
                message = "Indício objetivo de indisponibilidade no servidor do serviço de TV.",
                timestampEpochMs = nowEpochMs
            )
        }

        if (outcome.timeoutOrReset) {
            return DiagnosticResult(
                category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = false,
                directLatencyMs = outcome.latencyMs,
                evidenceCode = outcome.errorCode ?: "DIRECT_ROUTE_TIMEOUT_OR_RESET",
                message = "Internet geral e DNS OK, porém endpoints autorizados falharam por timeout/reset na rota direta (elegível para teste de rota alternativa; causa externa não afirmada sem evidência).",
                timestampEpochMs = nowEpochMs
            )
        }

        return DiagnosticResult(
            category = DiagnosticCategory.UNKNOWN_ERROR,
            internetReachable = true,
            dnsOk = true,
            tvEndpointsReachableDirect = false,
            httpStatusCode = httpCode,
            evidenceCode = outcome.errorCode ?: "DIRECT_UNKNOWN_FAILURE",
            message = "Falha sem evidência suficiente de problema específico de rota direta; mantendo sem ativação indevida de VPN.",
            timestampEpochMs = nowEpochMs
        )
    }

    /**
     * Valida se o túnel VPN realmente restabeleceu acesso aos endpoints autorizados.
     */
    fun validateViaVpn(authorizedEndpoints: List<String>): EndpointProbeOutcome {
        return runCatching {
            networkProbe.probeTvEndpointsViaVpn(authorizedEndpoints)
        }.getOrElse {
            EndpointProbeOutcome(reachable = false, errorCode = "VPN_VALIDATION_EXCEPTION")
        }
    }

    fun isVpnServerHealthy(server: VpnServerProfile): Boolean {
        if (!server.isEligible()) return false
        return runCatching { networkProbe.probeVpnServerHealth(server) }.getOrDefault(false)
    }

    fun isInternetReachable(): Boolean {
        return runCatching { networkProbe.checkGeneralInternet() }.getOrDefault(false)
    }

    companion object {
        const val DEFAULT_CONTROL_PLANE_HEALTH_URL: String = "https://nossacidade.site/api/v1/health"

        fun extractHosts(endpoints: List<String>): List<String> {
            return endpoints.mapNotNull { raw ->
                runCatching {
                    val trimmed = raw.trim()
                    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                        URI(trimmed).host
                    } else {
                        trimmed.substringBefore(":").substringBefore("/")
                    }
                }.getOrNull()?.takeIf { it.isNotBlank() }
            }.distinct()
        }
    }
}

/**
 * Implementação Android leve de [NetworkProbe] para execução em produção.
 * Usa sondagens HEAD rápidas com fallback automático `GET (Range: bytes=0-0)` em HTTP 405/403
 * e checagem multi-endpoint de internet geral (compatível com Fire TV sem GMS — [P1-4]).
 */
class SocketHttpNetworkProbe(
    private val generalInternetCheckUrl: String = DEFAULT_GENERAL_INTERNET_URLS.first(),
    private val connectTimeoutMs: Int = 2_500,
    private val readTimeoutMs: Int = 2_500,
    private val vpnEndpointValidator: ((List<String>) -> EndpointProbeOutcome)? = null,
    private val fallbackInternetCheckUrls: List<String> = DEFAULT_GENERAL_INTERNET_URLS,
    private val httpExecutor: ((url: String, method: String, rangeHeader: String?) -> EndpointProbeOutcome)? = null
) : NetworkProbe {

    override fun checkGeneralInternet(): Boolean {
        val candidateUrls = LinkedHashSet<String>().apply {
            if (generalInternetCheckUrl.isNotBlank()) add(generalInternetCheckUrl)
            fallbackInternetCheckUrls.forEach { if (it.isNotBlank()) add(it) }
        }
        return candidateUrls.any { url -> probeSingleHttp(url).reachable }
    }

    override fun checkDns(hosts: List<String>): Boolean {
        val targets = if (hosts.isEmpty()) listOf("one.one.one.one") else hosts
        return targets.any { host ->
            runCatching { InetAddress.getByName(host) != null }.getOrDefault(false)
        }
    }

    override fun checkDnsOverHttps(hosts: List<String>): Boolean {
        if (hosts.isEmpty()) return false
        return hosts.any { rawHost ->
            val host = rawHost.trim()
            if (host.isEmpty()) return@any false
            val encodedHost = runCatching { URLEncoder.encode(host, "UTF-8") }.getOrElse { host }
            queryDohResolver("https://cloudflare-dns.com/dns-query?name=$encodedHost&type=A") ||
                queryDohResolver("https://dns.google/resolve?name=$encodedHost&type=A")
        }
    }

    override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome {
        val sanitized = endpoints.map { it.trim() }.filter { it.isNotEmpty() }
        if (sanitized.isEmpty()) {
            // [v4.4.0] Fallback seguro de conectividade direta no servidor de controle / saúde
            val fallbackCandidates = LinkedHashSet<String>().apply {
                add(ExternalAppDiagnosticProbe.DEFAULT_CONTROL_PLANE_HEALTH_URL)
                fallbackInternetCheckUrls.forEach { if (it.isNotBlank()) add(it.trim()) }
            }
            var lastFallback = EndpointProbeOutcome(reachable = false, errorCode = "FALLBACK_ENDPOINTS_FAILED")
            for (url in fallbackCandidates) {
                val outcome = probeSingleHttp(url)
                if (outcome.reachable) return outcome
                lastFallback = outcome
            }
            return lastFallback
        }
        var lastOutcome = EndpointProbeOutcome(reachable = false, errorCode = "ALL_ENDPOINTS_FAILED")
        for (endpoint in sanitized) {
            val outcome = probeSingleHttp(endpoint)
            if (outcome.reachable) return outcome
            lastOutcome = outcome
        }
        return lastOutcome
    }

    override fun probeVpnServerHealth(server: VpnServerProfile): Boolean {
        if (!server.isEligible()) return false
        return runCatching {
            InetAddress.getByName(server.endpointHost) != null
        }.getOrDefault(false)
    }

    override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome {
        val validator = vpnEndpointValidator
        if (validator != null) {
            return runCatching { validator.invoke(endpoints) }.getOrElse {
                EndpointProbeOutcome(reachable = false, errorCode = "VPN_VALIDATOR_EXCEPTION")
            }
        }
        return probeDirectTvEndpoints(endpoints)
    }

    private fun queryDohResolver(urlString: String): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = DOH_TIMEOUT_MS
                readTimeout = DOH_TIMEOUT_MS
                instanceFollowRedirects = false
                useCaches = false
                setRequestProperty("Accept", "application/dns-json")
                setRequestProperty("Connection", "close")
            }
            if (conn.responseCode !in 200..299) {
                return false
            }
            val body = conn.inputStream?.let { stream ->
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { reader ->
                    val sb = StringBuilder()
                    val buf = CharArray(1024)
                    var total = 0
                    while (true) {
                        val n = reader.read(buf)
                        if (n <= 0) break
                        total += n
                        if (total > MAX_DOH_RESPONSE_CHARS) break
                        sb.append(buf, 0, n)
                    }
                    sb.toString()
                }
            }.orEmpty()
            parseDohHasValidAnswer(body)
        } catch (_: Throwable) {
            false
        } finally {
            conn?.disconnect()
        }
    }

    companion object {
        private const val DOH_TIMEOUT_MS = 2_000
        private const val MAX_DOH_RESPONSE_CHARS = 16 * 1024

        /**
         * Endpoints redundantes para checagem de internet geral ([P1-4]):
         * garante funcionamento em Fire TV sem GMS e redes com stall IPv6/Google.
         */
        val DEFAULT_GENERAL_INTERNET_URLS: List<String> = listOf(
            "https://connectivitycheck.gstatic.com/generate_204",
            "https://1.1.1.1/cdn-cgi/trace",
            "https://nossacidade.site/api/v1/health"
        )

        internal fun parseDohHasValidAnswer(jsonBody: String): Boolean {
            if (jsonBody.isBlank()) return false
            return runCatching {
                val json = JSONObject(jsonBody)
                val status = json.optInt("Status", -1)
                val answers = json.optJSONArray("Answer")
                status == 0 && answers != null && answers.length() > 0
            }.getOrDefault(false)
        }
    }

    private fun probeSingleHttp(urlString: String): EndpointProbeOutcome {
        val normalizedUrl = if (urlString.startsWith("http://") || urlString.startsWith("https://")) {
            urlString
        } else {
            "https://$urlString"
        }
        val headOutcome = executeHttpProbe(normalizedUrl, method = "HEAD", rangeHeader = null)
        // [P1-4] Portais/CDNs frequentemente rejeitam HEAD com HTTP 405 ou 403 mas aceitam GET parcial.
        if (!headOutcome.reachable && (headOutcome.httpStatusCode == 405 || headOutcome.httpStatusCode == 403)) {
            return executeHttpProbe(normalizedUrl, method = "GET", rangeHeader = "bytes=0-0")
        }
        return headOutcome
    }

    private fun executeHttpProbe(
        normalizedUrl: String,
        method: String,
        rangeHeader: String?
    ): EndpointProbeOutcome {
        val customExecutor = httpExecutor
        if (customExecutor != null) {
            return runCatching { customExecutor.invoke(normalizedUrl, method, rangeHeader) }.getOrElse {
                EndpointProbeOutcome(reachable = false, errorCode = "HTTP_EXECUTOR_EXCEPTION")
            }
        }
        val start = System.currentTimeMillis()
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(normalizedUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                instanceFollowRedirects = false
                useCaches = false
                setRequestProperty("Connection", "close")
                if (!rangeHeader.isNullOrBlank()) {
                    setRequestProperty("Range", rangeHeader)
                }
            }
            val code = conn.responseCode
            val latency = (System.currentTimeMillis() - start).coerceAtLeast(0L)
            when {
                code in 200..399 -> EndpointProbeOutcome(
                    reachable = true,
                    latencyMs = latency,
                    httpStatusCode = code
                )
                code == 401 || code == 403 -> EndpointProbeOutcome(
                    reachable = false,
                    latencyMs = latency,
                    httpStatusCode = code,
                    errorCode = "HTTP_$code"
                )
                code in 500..599 -> EndpointProbeOutcome(
                    reachable = false,
                    latencyMs = latency,
                    httpStatusCode = code,
                    serverGlobalOutageSuspected = true,
                    errorCode = "HTTP_$code"
                )
                else -> EndpointProbeOutcome(
                    reachable = false,
                    latencyMs = latency,
                    httpStatusCode = code,
                    errorCode = "HTTP_$code"
                )
            }
        } catch (_: UnknownHostException) {
            EndpointProbeOutcome(reachable = false, dnsFailed = true, errorCode = "UNKNOWN_HOST")
        } catch (_: SocketTimeoutException) {
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = true,
                errorCode = "SOCKET_TIMEOUT"
            )
        } catch (t: Throwable) {
            val msg = t.message.orEmpty().lowercase()
            val isResetOrRefused = msg.contains("reset") || msg.contains("refused") || msg.contains("unreachable")
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = isResetOrRefused,
                errorCode = t.javaClass.simpleName
            )
        } finally {
            conn?.disconnect()
        }
    }
}
