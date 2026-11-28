package com.newlauncher.smartvpn.player

import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.DiagnosticResult
import com.newlauncher.smartvpn.model.VpnServerProfile
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL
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
    private val networkProbe: NetworkProbe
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

        // 2. Resolução DNS funcionando?
        val hosts = extractHosts(authorizedEndpoints)
        val dnsOk = runCatching { networkProbe.checkDns(hosts) }.getOrDefault(false)
        if (!dnsOk) {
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
            networkProbe.probeDirectTvEndpoints(authorizedEndpoints)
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

    companion object {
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
 * Usa sondagens HEAD/GET rápidas com timeouts curtos (sem trafegar vídeo).
 */
class SocketHttpNetworkProbe(
    private val generalInternetCheckUrl: String = "https://clients3.google.com/generate_204",
    private val connectTimeoutMs: Int = 2_500,
    private val readTimeoutMs: Int = 2_500
) : NetworkProbe {

    override fun checkGeneralInternet(): Boolean {
        return probeSingleHttp(generalInternetCheckUrl).reachable
    }

    override fun checkDns(hosts: List<String>): Boolean {
        val targets = if (hosts.isEmpty()) listOf("one.one.one.one") else hosts
        return targets.any { host ->
            runCatching { InetAddress.getByName(host) != null }.getOrDefault(false)
        }
    }

    override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome {
        if (endpoints.isEmpty()) {
            return EndpointProbeOutcome(reachable = false, errorCode = "NO_AUTHORIZED_ENDPOINTS")
        }
        var lastOutcome = EndpointProbeOutcome(reachable = false, errorCode = "ALL_ENDPOINTS_FAILED")
        for (endpoint in endpoints) {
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
        return probeDirectTvEndpoints(endpoints)
    }

    private fun probeSingleHttp(urlString: String): EndpointProbeOutcome {
        val start = System.currentTimeMillis()
        var conn: HttpURLConnection? = null
        return try {
            val normalizedUrl = if (urlString.startsWith("http://") || urlString.startsWith("https://")) {
                urlString
            } else {
                "https://$urlString"
            }
            conn = (URL(normalizedUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                instanceFollowRedirects = false
                useCaches = false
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
