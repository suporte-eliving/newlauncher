package com.newlauncher.smartvpn.player

import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.DiagnosticResult
import com.newlauncher.smartvpn.model.VpnServerProfile
import org.json.JSONObject
import java.io.BufferedReader
import java.io.EOFException
import java.io.InputStreamReader
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException

/**
 * Veredito determinístico da comparação entre DNS do sistema (operadora) e DNS-over-HTTPS público.
 */
enum class DnsIntegrityVerdict {
    CONSISTENT,
    SYSTEM_FAILED_DOH_OK,
    SYSTEM_POISONED_SINKHOLE,
    DIVERGENT_NEEDS_HTTP_CHECK,
    BOTH_FAILED
}

/**
 * Resultado estruturado da sonda de bloqueio de operadora (DNS vs DoH + rota direta) para o Raio-X v5.0.0.
 */
data class IspBlockProbeSnapshot(
    val checkedAtEpochMs: Long,
    val systemDnsOk: Boolean,
    val dohDnsOk: Boolean,
    val dnsHijackSuspected: Boolean,
    val directTvOk: Boolean,
    val controlPlaneOk: Boolean,
    val blockedEndpoints: List<String> = emptyList(),
    val evidenceCode: String = "DIRECT_OK",
    val dnsSystemIps: List<String> = emptyList(),
    val dnsDohIps: List<String> = emptyList(),
    val details: String = ""
)

/**
 * Analisador puro (100% JVM sem I/O) para detectar envenenamento/sinkhole DNS de operadoras
 * sem falsos positivos em GeoDNS/CDNs.
 */
object DnsComparisonAnalyzer {

    fun isSinkholeOrPrivateIp(rawIp: String): Boolean {
        val ip = rawIp.trim().lowercase()
        if (ip.isEmpty()) return false

        // IPv4-mapped IPv6 (ex.: ::ffff:127.0.0.1)
        if (ip.startsWith("::ffff:")) {
            return isSinkholeOrPrivateIp(ip.removePrefix("::ffff:"))
        }

        // IPv4 literal (a.b.c.d)
        if (ip.contains('.') && !ip.contains(':')) {
            val parts = ip.split('.')
            if (parts.size != 4) return false
            val octets = IntArray(4)
            for (i in 0..3) {
                val v = parts[i].toIntOrNull() ?: return false
                if (v !in 0..255) return false
                octets[i] = v
            }
            val a = octets[0]
            val b = octets[1]
            return when {
                a == 0 -> true                                     // 0.0.0.0/8 (sinkhole clássico)
                a == 127 -> true                                   // 127.0.0.0/8 (loopback sinkhole)
                a == 10 -> true                                    // 10.0.0.0/8 (RFC1918)
                a == 172 && b in 16..31 -> true                    // 172.16.0.0/12 (RFC1918)
                a == 192 && b == 168 -> true                       // 192.168.0.0/16 (RFC1918)
                a == 100 && b in 64..127 -> true                   // 100.64.0.0/10 (CGNAT RFC6598)
                a == 169 && b == 254 -> true                       // 169.254.0.0/16 (link-local)
                a == 255 && b == 255 && octets[2] == 255 && octets[3] == 255 -> true
                else -> false
            }
        }

        // IPv6 literal
        if (ip.contains(':')) {
            val clean = ip.substringBefore('%')
            if (clean == "::" || clean == "::1" || clean == "0:0:0:0:0:0:0:0" || clean == "0:0:0:0:0:0:0:1") {
                return true
            }
            val firstGroup = clean.substringBefore(':').padStart(4, '0')
            val firstVal = firstGroup.toIntOrNull(16) ?: return false
            if ((firstVal and 0xFE00) == 0xFC00) return true // fc00::/7 (ULA)
            if ((firstVal and 0xFFC0) == 0xFE80) return true // fe80::/10 (link-local)
            return false
        }

        return false
    }

    fun evaluateDnsIntegrity(
        systemIps: List<String>,
        dohIps: List<String>
    ): DnsIntegrityVerdict {
        val sys = systemIps.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct()
        val doh = dohIps.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct()

        if (sys.isEmpty() && doh.isEmpty()) {
            return DnsIntegrityVerdict.BOTH_FAILED
        }
        val dohHasPublicIp = doh.any { !isSinkholeOrPrivateIp(it) }
        if (sys.isEmpty()) {
            return if (dohHasPublicIp) DnsIntegrityVerdict.SYSTEM_FAILED_DOH_OK else DnsIntegrityVerdict.BOTH_FAILED
        }
        val sysHasSinkhole = sys.any { isSinkholeOrPrivateIp(it) }
        if (sysHasSinkhole && dohHasPublicIp) {
            return DnsIntegrityVerdict.SYSTEM_POISONED_SINKHOLE
        }
        if (doh.isEmpty()) {
            return DnsIntegrityVerdict.CONSISTENT
        }
        if (sys.any { it in doh }) {
            return DnsIntegrityVerdict.CONSISTENT
        }
        return DnsIntegrityVerdict.DIVERGENT_NEEDS_HTTP_CHECK
    }
}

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
    fun resolveSystemDnsIps(host: String): List<String> = emptyList()
    fun resolveDohIps(host: String): List<String> = emptyList()
    fun checkControlPlaneDirect(): Boolean = checkGeneralInternet()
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

        // 1b. [v4.4.0/v5.0.0] Fallback seguro quando o app autorizado (ex.: UniTV via quick-upload)
        // não possui diagnostic_endpoints reais cadastrados (vazio ou apontando apenas para o próprio
        // servidor de controle nossacidade.site): valida conectividade direta sem jamais disparar VPN automática!
        if (sanitizedEndpoints.isEmpty() || isControlPlaneOnlyEndpoints(sanitizedEndpoints)) {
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

        // 2. Resolução DNS funcionando + detecção de sinkhole/envenenamento DNS (Sistema vs DoH)?
        val hosts = extractHosts(sanitizedEndpoints)
        val dnsOk = runCatching { networkProbe.checkDns(hosts) }.getOrDefault(false)
        if (!dnsOk) {
            val dohIps = hosts.flatMap { h ->
                runCatching { networkProbe.resolveDohIps(h) }.getOrDefault(emptyList())
            }.distinct()
            val dohOk = dohIps.any { !DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) } ||
                runCatching { networkProbe.checkDnsOverHttps(hosts) }.getOrDefault(false)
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

        // 2b. [v5.0.0] Comparação System DNS vs DoH quando o sistema devolve IPs sinkhole/privados (0.0.0.0, 127.*, 10.*, 100.64.*, 192.168.*)
        for (host in hosts) {
            val sysIps = runCatching { networkProbe.resolveSystemDnsIps(host) }.getOrDefault(emptyList())
            if (sysIps.any { DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) }) {
                val dohIps = runCatching { networkProbe.resolveDohIps(host) }.getOrDefault(emptyList())
                when (DnsComparisonAnalyzer.evaluateDnsIntegrity(sysIps, dohIps)) {
                    DnsIntegrityVerdict.SYSTEM_POISONED_SINKHOLE -> {
                        return DiagnosticResult(
                            category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                            internetReachable = true,
                            dnsOk = false,
                            tvEndpointsReachableDirect = false,
                            evidenceCode = "ISP_DNS_POISONED_SINKHOLE",
                            message = "DNS da operadora devolveu IP sinkhole/privado divergente do DoH público; elegível para rota alternativa seletiva.",
                            timestampEpochMs = nowEpochMs
                        )
                    }
                    DnsIntegrityVerdict.SYSTEM_FAILED_DOH_OK -> {
                        return DiagnosticResult(
                            category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                            internetReachable = true,
                            dnsOk = false,
                            tvEndpointsReachableDirect = false,
                            evidenceCode = "ISP_DNS_BLOCKED_DOH_CONFIRMED",
                            message = "DNS da operadora falhou enquanto DoH público resolveu normalmente; elegível para rota alternativa seletiva.",
                            timestampEpochMs = nowEpochMs
                        )
                    }
                    else -> Unit
                }
            }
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
            val dohFallbackOk = hosts.any { h ->
                runCatching { networkProbe.resolveDohIps(h) }.getOrDefault(emptyList())
                    .any { !DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) }
            } || runCatching { networkProbe.checkDnsOverHttps(hosts) }.getOrDefault(false)
            if (dohFallbackOk) {
                return DiagnosticResult(
                    category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                    internetReachable = true,
                    dnsOk = false,
                    tvEndpointsReachableDirect = false,
                    evidenceCode = "ISP_DNS_BLOCKED_DOH_CONFIRMED",
                    message = "Falha de DNS local na sondagem direta com DoH público funcional; elegível para rota alternativa seletiva.",
                    timestampEpochMs = nowEpochMs
                )
            }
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
            val controlPlaneOk = runCatching { networkProbe.checkControlPlaneDirect() }.getOrDefault(false)
            if (!controlPlaneOk) {
                return DiagnosticResult(
                    category = DiagnosticCategory.NETWORK_OFFLINE,
                    internetReachable = false,
                    dnsOk = true,
                    tvEndpointsReachableDirect = false,
                    directLatencyMs = outcome.latencyMs,
                    evidenceCode = "CONTROL_PLANE_UNREACHABLE_DIRECT",
                    message = "Servidor de controle também inacessível na rota direta; indício de queda geral da conexão local.",
                    timestampEpochMs = nowEpochMs
                )
            }
            return DiagnosticResult(
                category = DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = false,
                directLatencyMs = outcome.latencyMs,
                evidenceCode = outcome.errorCode ?: "DIRECT_ROUTE_TIMEOUT_OR_RESET",
                message = "Internet geral e servidor de controle OK, porém endpoints autorizados falharam por timeout/reset/TLS na rota direta (elegível para rota alternativa seletiva).",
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

    /**
     * [v5.0.0] Executa sonda estruturada de bloqueio de operadora (DNS sistema vs DoH + rota direta)
     * para o Raio-X Remoto (`POST /api/v1/device/diagnostics-report -> isp_block_probe`).
     */
    fun runIspBlockProbe(
        authorizedEndpoints: List<String>,
        nowEpochMs: Long
    ): IspBlockProbeSnapshot {
        val controlPlaneOk = runCatching { networkProbe.checkControlPlaneDirect() }.getOrDefault(false)
        val sanitized = authorizedEndpoints.map { it.trim() }.filter { it.isNotEmpty() }
        if (sanitized.isEmpty() || isControlPlaneOnlyEndpoints(sanitized)) {
            val cpHost = extractHosts(listOf(fallbackControlPlaneUrl)).firstOrNull().orEmpty()
            val sysIps = if (cpHost.isNotEmpty()) runCatching { networkProbe.resolveSystemDnsIps(cpHost) }.getOrDefault(emptyList()) else emptyList()
            val dohIps = if (cpHost.isNotEmpty()) runCatching { networkProbe.resolveDohIps(cpHost) }.getOrDefault(emptyList()) else emptyList()
            return IspBlockProbeSnapshot(
                checkedAtEpochMs = nowEpochMs,
                systemDnsOk = sysIps.isNotEmpty() || controlPlaneOk,
                dohDnsOk = dohIps.isNotEmpty(),
                dnsHijackSuspected = false,
                directTvOk = controlPlaneOk,
                controlPlaneOk = controlPlaneOk,
                blockedEndpoints = emptyList(),
                evidenceCode = if (controlPlaneOk) "DIRECT_FALLBACK_CONTROL_PLANE_OK" else "NO_TV_ENDPOINTS_CONFIGURED",
                dnsSystemIps = sysIps.take(8),
                dnsDohIps = dohIps.take(8),
                details = "Sem endpoints específicos do app de TV cadastrados; verificado apenas servidor de controle."
            )
        }

        val hosts = extractHosts(sanitized)
        val allSysIps = LinkedHashSet<String>()
        val allDohIps = LinkedHashSet<String>()
        val blocked = LinkedHashSet<String>()
        var dnsHijackSuspected = false
        var evidenceCode = "DIRECT_ENDPOINTS_HEALTHY"

        for (host in hosts) {
            val sysIps = runCatching { networkProbe.resolveSystemDnsIps(host) }.getOrDefault(emptyList())
            val dohIps = runCatching { networkProbe.resolveDohIps(host) }.getOrDefault(emptyList())
            allSysIps.addAll(sysIps)
            allDohIps.addAll(dohIps)
            val verdict = DnsComparisonAnalyzer.evaluateDnsIntegrity(sysIps, dohIps)
            if (verdict == DnsIntegrityVerdict.SYSTEM_POISONED_SINKHOLE) {
                dnsHijackSuspected = true
                evidenceCode = "ISP_DNS_POISONED_SINKHOLE"
                sanitized.filter { extractHosts(listOf(it)).contains(host) }.forEach { blocked.add(it) }
            } else if (verdict == DnsIntegrityVerdict.SYSTEM_FAILED_DOH_OK) {
                dnsHijackSuspected = true
                if (evidenceCode == "DIRECT_ENDPOINTS_HEALTHY") {
                    evidenceCode = "ISP_DNS_BLOCKED_DOH_CONFIRMED"
                }
                sanitized.filter { extractHosts(listOf(it)).contains(host) }.forEach { blocked.add(it) }
            }
        }

        val directOutcome = runCatching { networkProbe.probeDirectTvEndpoints(sanitized) }
            .getOrElse { EndpointProbeOutcome(reachable = false, errorCode = "PROBE_EXCEPTION") }

        val directTvOk = directOutcome.reachable && !dnsHijackSuspected
        if (!directOutcome.reachable) {
            blocked.addAll(sanitized)
            if (evidenceCode == "DIRECT_ENDPOINTS_HEALTHY") {
                evidenceCode = directOutcome.errorCode ?: if (directOutcome.timeoutOrReset) {
                    "DIRECT_ROUTE_TIMEOUT_OR_RESET"
                } else {
                    "DIRECT_UNKNOWN_FAILURE"
                }
            }
        }

        val systemDnsOk = allSysIps.isNotEmpty() && !allSysIps.all { DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) }
        val dohDnsOk = allDohIps.any { !DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) }
        val details = when {
            dnsHijackSuspected -> "Divergência crítica detectada entre DNS da operadora e DoH público ($evidenceCode)."
            !directTvOk && controlPlaneOk -> "Servidor de controle acessível, mas endpoint direto do app de TV falhou ($evidenceCode)."
            directTvOk -> "Rota direta e DNS íntegros para os endpoints do app de TV."
            else -> "Sem resposta direta do servidor de controle e dos endpoints de TV."
        }

        return IspBlockProbeSnapshot(
            checkedAtEpochMs = nowEpochMs,
            systemDnsOk = systemDnsOk,
            dohDnsOk = dohDnsOk,
            dnsHijackSuspected = dnsHijackSuspected,
            directTvOk = directTvOk,
            controlPlaneOk = controlPlaneOk,
            blockedEndpoints = blocked.take(10),
            evidenceCode = evidenceCode,
            dnsSystemIps = allSysIps.take(8),
            dnsDohIps = allDohIps.take(8),
            details = details
        )
    }

    private fun isControlPlaneOnlyEndpoints(endpoints: List<String>): Boolean {
        val fallbackHost = extractHosts(listOf(fallbackControlPlaneUrl)).firstOrNull()?.lowercase() ?: return false
        val endpointHosts = extractHosts(endpoints).map { it.lowercase() }
        return endpointHosts.isNotEmpty() && endpointHosts.all { it == fallbackHost }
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
            resolveDohIps(rawHost).any { !DnsComparisonAnalyzer.isSinkholeOrPrivateIp(it) }
        }
    }

    override fun resolveSystemDnsIps(host: String): List<String> {
        val cleanHost = host.trim()
        if (cleanHost.isEmpty()) return emptyList()
        return runCatching {
            InetAddress.getAllByName(cleanHost)
                .mapNotNull { it.hostAddress?.trim()?.takeIf { addr -> addr.isNotEmpty() } }
                .distinct()
        }.getOrDefault(emptyList())
    }

    override fun resolveDohIps(host: String): List<String> {
        val cleanHost = host.trim()
        if (cleanHost.isEmpty()) return emptyList()
        val encodedHost = runCatching { URLEncoder.encode(cleanHost, "UTF-8") }.getOrElse { cleanHost }
        val cfIps = queryDohResolverIps("https://cloudflare-dns.com/dns-query?name=$encodedHost&type=A")
        if (cfIps.isNotEmpty()) return cfIps
        return queryDohResolverIps("https://dns.google/resolve?name=$encodedHost&type=A")
    }

    override fun checkControlPlaneDirect(): Boolean {
        return probeSingleHttp(ExternalAppDiagnosticProbe.DEFAULT_CONTROL_PLANE_HEALTH_URL).reachable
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

    private fun queryDohResolverIps(urlString: String): List<String> {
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
                return emptyList()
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
            parseDohAnswerIps(body)
        } catch (_: Throwable) {
            emptyList()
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

        internal fun parseDohAnswerIps(jsonBody: String): List<String> {
            if (jsonBody.isBlank()) return emptyList()
            return runCatching {
                val json = JSONObject(jsonBody)
                if (json.optInt("Status", -1) != 0) return@runCatching emptyList()
                val answers = json.optJSONArray("Answer") ?: return@runCatching emptyList()
                buildList {
                    for (i in 0 until answers.length()) {
                        val item = answers.optJSONObject(i) ?: continue
                        val type = item.optInt("type", -1)
                        val data = item.optString("data", "").trim()
                        if (data.isEmpty()) continue
                        // A (1) ou AAAA (28)
                        if (type == 1 || type == 28) {
                            add(data)
                        }
                    }
                }.distinct()
            }.getOrDefault(emptyList())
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
        } catch (_: SSLHandshakeException) {
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = true,
                errorCode = "TLS_OR_TCP_BLOCKED"
            )
        } catch (_: SSLException) {
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = true,
                errorCode = "TLS_OR_TCP_BLOCKED"
            )
        } catch (_: EOFException) {
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = true,
                errorCode = "TLS_OR_TCP_BLOCKED"
            )
        } catch (_: ConnectException) {
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = true,
                errorCode = "TLS_OR_TCP_BLOCKED"
            )
        } catch (t: Throwable) {
            val msg = t.message.orEmpty().lowercase()
            val isResetOrRefused = msg.contains("reset") || msg.contains("refused") || msg.contains("unreachable") ||
                msg.contains("handshake") || msg.contains("closed by peer")
            EndpointProbeOutcome(
                reachable = false,
                latencyMs = (System.currentTimeMillis() - start).coerceAtLeast(0L),
                timeoutOrReset = isResetOrRefused,
                errorCode = if (isResetOrRefused) "TLS_OR_TCP_BLOCKED" else t.javaClass.simpleName
            )
        } finally {
            conn?.disconnect()
        }
    }
}
