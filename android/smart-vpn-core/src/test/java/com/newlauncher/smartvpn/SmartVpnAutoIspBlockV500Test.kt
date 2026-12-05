package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.player.DnsComparisonAnalyzer
import com.newlauncher.smartvpn.player.DnsIntegrityVerdict
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.WireGuardConfigFactory
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Suíte oficial v5.0.0 do `:smart-vpn-core`:
 * - Detecção real de bloqueio de operadora (DNS sinkhole/envenenamento vs DoH público,
 *   DNS bloqueado com DoH OK, TLS/SNI reset com nossacidade.site OK);
 * - Zero falsos positivos (GeoDNS divergente com HTTP 200 -> DIRECT_OK; TV server down no upstream
 *   -> SERVICE_UNAVAILABLE sem VPN; fallback somente nossacidade.site -> DIRECT_OK sem VPN);
 * - Preservação estrita de `STRICT_POSITIVE_ALLOWLIST_ONLY` (zero apps protegidos, zero `addDisallowedApplication`);
 * - `WireGuardConfigFactory` com DNS Shield (`dnsV4 = "10.90.1.1"`, `dnsV4Secondary = null`, `dnsV6 = null`)
 *   gerando exatamente 1 servidor DNS na `Config`.
 */
class SmartVpnAutoIspBlockV500Test {

    @Test
    fun dnsComparisonAnalyzer_detectsSinkholeAndPrivateIpsVsPublicDoh() {
        val sinkholes = listOf(
            "127.0.0.1",
            "0.0.0.0",
            "10.0.0.1",
            "10.90.1.1",
            "100.64.0.12",
            "100.127.255.254",
            "192.168.1.1",
            "172.16.0.5",
            "169.254.10.20",
            "::",
            "::1",
            "::ffff:127.0.0.1",
            "fd00::1",
            "fe80::1"
        )
        for (ip in sinkholes) {
            assertTrue("Esperava sinkhole/privado para $ip", DnsComparisonAnalyzer.isSinkholeOrPrivateIp(ip))
            assertEquals(
                "Esperava SYSTEM_POISONED_SINKHOLE para $ip vs DoH público",
                DnsIntegrityVerdict.SYSTEM_POISONED_SINKHOLE,
                DnsComparisonAnalyzer.evaluateDnsIntegrity(
                    systemIps = listOf(ip),
                    dohIps = listOf("104.21.44.10")
                )
            )
        }

        // IPs públicos legítimos não são sinkhole
        assertFalse(DnsComparisonAnalyzer.isSinkholeOrPrivateIp("104.21.44.10"))
        assertFalse(DnsComparisonAnalyzer.isSinkholeOrPrivateIp("1.1.1.1"))
        assertFalse(DnsComparisonAnalyzer.isSinkholeOrPrivateIp("2606:4700:4700::1111"))

        // DNS sistema falhou, DoH OK -> SYSTEM_FAILED_DOH_OK
        assertEquals(
            DnsIntegrityVerdict.SYSTEM_FAILED_DOH_OK,
            DnsComparisonAnalyzer.evaluateDnsIntegrity(
                systemIps = emptyList(),
                dohIps = listOf("104.21.44.10")
            )
        )

        // Ambos resolveram mesmo IP público -> CONSISTENT
        assertEquals(
            DnsIntegrityVerdict.CONSISTENT,
            DnsComparisonAnalyzer.evaluateDnsIntegrity(
                systemIps = listOf("104.21.44.10"),
                dohIps = listOf("104.21.44.10", "172.67.180.5")
            )
        )

        // GeoDNS / CDN com IPs públicos diferentes -> DIVERGENT_NEEDS_HTTP_CHECK (nunca falso positivo!)
        assertEquals(
            DnsIntegrityVerdict.DIVERGENT_NEEDS_HTTP_CHECK,
            DnsComparisonAnalyzer.evaluateDnsIntegrity(
                systemIps = listOf("104.21.44.10"),
                dohIps = listOf("172.67.180.5")
            )
        )

        // Ambos falharam -> BOTH_FAILED
        assertEquals(
            DnsIntegrityVerdict.BOTH_FAILED,
            DnsComparisonAnalyzer.evaluateDnsIntegrity(emptyList(), emptyList())
        )
    }

    @Test
    fun dnsPoisoningSinkhole_marksRouteEligibleAndActivatesSelectiveVpnOnlyAfterHysteresis() {
        val probe = ExternalAppDiagnosticProbe(
            networkProbe = object : NetworkProbe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
                override fun resolveSystemDnsIps(host: String): List<String> = listOf("127.0.0.1")
                override fun resolveDohIps(host: String): List<String> = listOf("104.21.44.10")
                override fun checkControlPlaneDirect(): Boolean = true
                override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = false, timeoutOrReset = true, errorCode = "CONNECT_REFUSED")
                override fun probeVpnServerHealth(server: VpnServerProfile): Boolean = true
                override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = true, latencyMs = 28L, httpStatusCode = 200)
            }
        )

        val diag = probe.diagnoseDirectRoute(
            authorizedEndpoints = listOf("https://tv-portal.exemplo.tv/health"),
            nowEpochMs = 1_765_000_000_000L
        )
        assertEquals(DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE, diag.category)
        assertEquals("ISP_DNS_POISONED_SINKHOLE", diag.evidenceCode)

        val ispSnapshot = probe.runIspBlockProbe(
            authorizedEndpoints = listOf("https://tv-portal.exemplo.tv/health"),
            nowEpochMs = 1_765_000_000_000L
        )
        assertTrue(ispSnapshot.dnsHijackSuspected)
        assertTrue(ispSnapshot.dohDnsOk)
        assertTrue(ispSnapshot.controlPlaneOk)
        assertFalse(ispSnapshot.directTvOk)
        assertEquals("ISP_DNS_POISONED_SINKHOLE", ispSnapshot.evidenceCode)
        assertEquals(listOf("127.0.0.1"), ispSnapshot.dnsSystemIps)
        assertEquals(listOf("104.21.44.10"), ispSnapshot.dnsDohIps)
    }

    @Test
    fun tlsOrSniResetWithControlPlaneOk_triggersSelectiveVpnStrictAllowlistOnly() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Simula bloqueio DPI/SNI (SSLHandshakeException -> timeoutOrReset=true, TLS_OR_TCP_BLOCKED) com internet/nossacidade OK
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = EndpointProbeOutcome(
            reachable = false,
            timeoutOrReset = true,
            errorCode = "TLS_OR_TCP_BLOCKED"
        )
        h.networkProbe.vpnValidationOutcome = EndpointProbeOutcome(
            reachable = true,
            latencyMs = 24L,
            httpStatusCode = 200
        )

        // 1ª falha -> histerese 1/2 (ainda não sobe VPN)
        val firstState = h.engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.ROUTE_FAILURE_SUSPECTED, firstState)
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // 2ª falha após debounce -> histerese 2/2 + 8 Guardiões + upstream OK -> VPN_ACTIVE estritamente seletiva!
        h.clock.advanceBy(2_000L)
        val secondState = h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)
        assertEquals(SmartConnectionState.VPN_ACTIVE, secondState)
        assertTrue(h.tunnelAdapter.isTunnelActive())

        // P0: STRICT_POSITIVE_ALLOWLIST_ONLY (zero apps protegidos, zero addDisallowedApplication!)
        assertEquals(setOf(h.defaultTvPackage), h.gateway.getActiveTunnelAllowedPackages())
        assertEquals(0, h.gateway.disallowedCallsCount)
        assertTrue(h.gateway.getActiveTunnelAllowedPackages().none { ProtectedAppsPolicy.isProtected(it) })
    }

    @Test
    fun zeroFalsePositives_geoDnsWithHttp200_tvServerDownUpstream_andControlPlaneOnlyFallback() {
        // 1. GeoDNS divergente com HTTP 200 -> DIRECT_OK (zero falso positivo!)
        val geoDnsProbe = ExternalAppDiagnosticProbe(
            networkProbe = object : NetworkProbe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
                override fun resolveSystemDnsIps(host: String): List<String> = listOf("203.0.113.10")
                override fun resolveDohIps(host: String): List<String> = listOf("198.51.100.20")
                override fun checkControlPlaneDirect(): Boolean = true
                override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = true, latencyMs = 19L, httpStatusCode = 200)
                override fun probeVpnServerHealth(server: VpnServerProfile): Boolean = true
                override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = true)
            }
        )
        val geoResult = geoDnsProbe.diagnoseDirectRoute(
            authorizedEndpoints = listOf("https://cdn.tvplayer.example/live"),
            nowEpochMs = 1_765_000_000_000L
        )
        assertEquals(DiagnosticCategory.DIRECT_OK, geoResult.category)

        // 2. Fallback apontando apenas para nossacidade.site -> DIRECT_OK sem jamais ativar VPN!
        val cpOnlyProbe = ExternalAppDiagnosticProbe(
            networkProbe = object : NetworkProbe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
                override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = false, timeoutOrReset = true, errorCode = "TLS_OR_TCP_BLOCKED")
                override fun probeVpnServerHealth(server: VpnServerProfile): Boolean = true
                override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = true)
            }
        )
        val cpOnlyResult = cpOnlyProbe.diagnoseDirectRoute(
            authorizedEndpoints = listOf("https://nossacidade.site/api/v1/health"),
            nowEpochMs = 1_765_000_000_000L
        )
        assertEquals(DiagnosticCategory.DIRECT_OK, cpOnlyResult.category)

        // 3. TV server down confirmado no upstream -> SERVICE_UNAVAILABLE sem manter VPN ativa!
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = EndpointProbeOutcome(
            reachable = false,
            timeoutOrReset = true,
            errorCode = "TLS_OR_TCP_BLOCKED"
        )
        h.networkProbe.vpnValidationOutcome = EndpointProbeOutcome(
            reachable = false,
            httpStatusCode = 503,
            serverGlobalOutageSuspected = true,
            errorCode = "UPSTREAM_503"
        )
        h.engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(2_000L)
        val state = h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)
        assertEquals(SmartConnectionState.SERVICE_UNAVAILABLE, state)
        assertFalse("Servidor TV fora do ar no upstream não pode deixar VPN ligada!", h.tunnelAdapter.isTunnelActive())
    }

    @Test
    fun wireGuardConfigFactory_withDnsShieldSingleIpv4PreservesStrictAllowlistAndSingleDns() {
        val clientKp = WireGuardKeyGenerator.generate()
        val serverKp = WireGuardKeyGenerator.generate()
        val server = VpnServerProfile(
            id = "vps-sp-shield",
            name = "BR SP Shield",
            endpointHost = "vpn.nossacidade.site",
            wgPort = 51821,
            publicKey = serverKp.publicKeyBase64
        )
        val peerConfig = VpnPeerConfig(
            sessionId = "sess-shield-01",
            server = server,
            privateKeyBase64 = clientKp.privateKeyBase64,
            addressV4 = "10.90.1.42/32",
            addressV6 = null,
            dnsV4 = "10.90.1.1",
            dnsV4Secondary = null,
            dnsV6 = null,
            mtu = 1280,
            persistentKeepaliveSeconds = 15,
            allowedIps = listOf("0.0.0.0/0")
        )

        val config = WireGuardConfigFactory.buildSelectiveConfig(
            peerConfig = peerConfig,
            approvedPackages = setOf("com.global.unitviptv")
        )

        assertEquals(1, config.`interface`.dnsServers.size)
        assertEquals("10.90.1.1", config.`interface`.dnsServers.first().hostAddress)
        assertEquals(setOf("com.global.unitviptv"), config.`interface`.includedApplications)
        assertTrue(config.`interface`.excludedApplications.isEmpty())
    }

    @Test
    fun socketHttpNetworkProbe_parsesDohAnswerIpsCorrectly() {
        val sampleJson = """
            {
              "Status": 0,
              "Answer": [
                {"name": "edge.tv.example.", "type": 5, "data": "cdn.tv.example."},
                {"name": "cdn.tv.example.", "type": 1, "data": "104.21.44.10"},
                {"name": "cdn.tv.example.", "type": 1, "data": "172.67.180.5"}
              ]
            }
        """.trimIndent()
        val ips = SocketHttpNetworkProbe.parseDohAnswerIps(sampleJson)
        assertEquals(listOf("104.21.44.10", "172.67.180.5"), ips)
        assertTrue(SocketHttpNetworkProbe.parseDohHasValidAnswer(sampleJson))
        assertTrue(SocketHttpNetworkProbe.parseDohAnswerIps("""{"Status":3}""").isEmpty())
    }
}
