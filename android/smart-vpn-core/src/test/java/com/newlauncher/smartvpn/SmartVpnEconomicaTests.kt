package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.tunnel.GatewayDrivenTunnelAdapter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Testes unitários da Smart VPN Econômica (GAPs #1, #2 e #3 + Economia Máxima de Banda):
 * 1. Detecção real de bloqueio de DNS da operadora via DoH vs falha real de DNS.
 * 2. Validação pós-VPN via `vpnEndpointValidator` customizado (sem falso negativo da rota direta).
 * 3. Backoff adaptativo em `runPeriodicDirectRecoveryCheck` + reset imediato com `forceCheck = true`.
 * 4. Desligamento automático por tráfego ocioso (`checkIdleTrafficShutdown`) sem derrubar streaming ativo.
 * 5. Desligamento imediato ao apagar tela (`onScreenOff`) economizando banda da VPS.
 */
class SmartVpnEconomicaTests {

    private class DohAwareNetworkProbe : NetworkProbe {
        var generalInternetOk: Boolean = true
        var dnsOk: Boolean = true
        var dohOk: Boolean = false
        var directOutcome: EndpointProbeOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 20L, httpStatusCode = 200)
        var vpnValidationOutcome: EndpointProbeOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 30L, httpStatusCode = 200)
        var healthyServerIds: MutableSet<String> = mutableSetOf("vps-sp-01", "vps-sp-02")

        var dohCheckCalls: Int = 0
            private set
        var directProbeCalls: Int = 0
            private set

        override fun checkGeneralInternet(): Boolean = generalInternetOk

        override fun checkDns(hosts: List<String>): Boolean = dnsOk

        override fun checkDnsOverHttps(hosts: List<String>): Boolean {
            dohCheckCalls += 1
            return dohOk
        }

        override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome {
            directProbeCalls += 1
            return directOutcome
        }

        override fun probeVpnServerHealth(server: VpnServerProfile): Boolean =
            server.isEligible() && server.id in healthyServerIds

        override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
            vpnValidationOutcome
    }

    private fun createHarnessWithCustomProbe(
        probe: NetworkProbe,
        config: SmartConnectionConfig = SmartConnectionConfig(
            debounceMs = 1_000L,
            hysteresisFailureThreshold = 2,
            hysteresisRecoveryThreshold = 2,
            initialBackoffMs = 2_000L,
            maxBackoffMs = 16_000L,
            maxReconnectAttempts = 3,
            probeCacheTtlMs = 3_000L,
            directRecoveryCheckIntervalMs = 30_000L,
            maxDirectRecoveryCheckIntervalMs = 240_000L,
            inactivityShutdownMs = 300_000L,
            idleTrafficThresholdBytesPerSec = 40_960L,
            idleTrafficShutdownMs = 180_000L,
            antiLoopWindowMs = 60_000L,
            maxActivationsPerWindow = 3
        ),
        statsProvider: (() -> TrafficStats)? = null
    ): Pair<SmartVpnTestHarness, SmartConnectionEngine> {
        val h = SmartVpnTestHarness(config = config)
        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert)

        val effectiveAdapter = if (statsProvider != null) {
            GatewayDrivenTunnelAdapter(
                guard = h.guard,
                builderGateway = h.gateway,
                permissionGrantedProvider = { h.vpnPermissionGranted },
                statsProvider = statsProvider,
                onHandshakeConnect = { _, _ -> h.handshakeSucceeds }
            )
        } else {
            h.tunnelAdapter
        }

        val engine = SmartConnectionEngine(
            guard = h.guard,
            tunnelAdapter = effectiveAdapter,
            diagnosticProbe = ExternalAppDiagnosticProbe(probe),
            sessionCoordinator = h.coordinator,
            playerAuthenticator = h.playerAuthenticator,
            builderGatewayForPreChecks = h.gateway,
            config = config,
            clock = h.clock
        )

        engine.updateCapabilities(
            com.newlauncher.smartvpn.model.DeviceCapabilities(
                apiLevel = 25,
                hasVpnService = true,
                supportsPerAppVpn = true,
                hasSharedUidLeakRisk = false,
                thirdPartyVpnActive = false,
                alwaysOnVpnEnabled = false,
                lockdownEnabled = false
            )
        )
        engine.updateLicense(h.createValidLicense())
        engine.updatePolicy(h.createSignedPolicy())
        engine.updateAvailableServers(h.defaultServers())
        return h to engine
    }

    // 1A) Bloqueio de DNS da operadora (checkDns=false, checkDnsOverHttps=true) -> elegível e ativa Smart VPN seletiva
    @Test
    fun ispDnsBlockConfirmedByDoh_becomesEligibleAndActivatesSelectiveVpn() {
        val probe = DohAwareNetworkProbe().apply {
            generalInternetOk = true
            dnsOk = false
            dohOk = true
            vpnValidationOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 28L, httpStatusCode = 200)
        }

        // Valida diretamente o resultado diagnóstico da sonda
        val diagProbe = ExternalAppDiagnosticProbe(probe)
        val diag = diagProbe.diagnoseDirectRoute(listOf("https://tv-edge.commercial.internal/health"), 1_000L)
        assertEquals(DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE, diag.category)
        assertEquals("ISP_DNS_BLOCKED_DOH_CONFIRMED", diag.evidenceCode)
        assertTrue(diag.internetReachable)
        assertFalse(diag.dnsOk)
        assertFalse(diag.tvEndpointsReachableDirect)

        // Valida ativação ponta a ponta no SmartConnectionEngine (com histerese 2/2)
        val (h, engine) = createHarnessWithCustomProbe(probe)

        val firstState = engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.ROUTE_FAILURE_SUSPECTED, firstState)
        assertFalse(h.gateway.isTunnelCurrentlyEstablished())

        h.clock.advanceBy(1_800L)
        val secondState = engine.evaluateExternalTvAppHealth(
            h.defaultTvPackage,
            forceProbe = true,
            triggerHint = "HYSTERESIS_CONFIRM"
        )
        assertEquals(SmartConnectionState.VPN_ACTIVE, secondState)
        assertTrue(h.gateway.isTunnelCurrentlyEstablished())
        assertEquals(setOf(h.defaultTvPackage), h.gateway.getActiveTunnelAllowedPackages())
        assertTrue("DoH deve ter sido consultado", probe.dohCheckCalls >= 2)
    }

    // 1B) Falha real de DNS (checkDns=false, checkDnsOverHttps=false) -> continua DNS_FAILURE sem ligar VPN
    @Test
    fun realDnsFailureWithDohFalse_staysDnsFailureAndNeverActivatesVpn() {
        val probe = DohAwareNetworkProbe().apply {
            generalInternetOk = true
            dnsOk = false
            dohOk = false
        }
        val (h, engine) = createHarnessWithCustomProbe(probe)

        val state1 = engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(2_000L)
        val state2 = engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)

        assertEquals(SmartConnectionState.DNS_FAILURE, state1)
        assertEquals(SmartConnectionState.DNS_FAILURE, state2)
        assertFalse(h.gateway.isTunnelCurrentlyEstablished())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(probe.dohCheckCalls >= 2)
    }

    // 1C) Parser de resposta JSON DoH (Cloudflare / Google)
    @Test
    fun socketHttpNetworkProbe_parsesDohJsonCorrectly() {
        val validCloudflare = """{"Status":0,"TC":false,"RD":true,"RA":true,"Answer":[{"name":"tv.example.com","type":1,"TTL":60,"data":"203.0.113.10"}]}"""
        val nxdomain = """{"Status":3,"TC":false,"RD":true,"RA":true}"""
        val emptyAnswer = """{"Status":0,"Answer":[]}"""

        assertTrue(SocketHttpNetworkProbe.parseDohHasValidAnswer(validCloudflare))
        assertFalse(SocketHttpNetworkProbe.parseDohHasValidAnswer(nxdomain))
        assertFalse(SocketHttpNetworkProbe.parseDohHasValidAnswer(emptyAnswer))
        assertFalse(SocketHttpNetworkProbe.parseDohHasValidAnswer("not-json"))
    }

    // 2) vpnEndpointValidator customizado no SocketHttpNetworkProbe valida via backend sem falso negativo
    @Test
    fun socketHttpNetworkProbe_delegatesVpnValidationToCustomValidatorWithoutFalseNegative() {
        val capturedEndpoints = mutableListOf<String>()
        val probe = SocketHttpNetworkProbe(
            vpnEndpointValidator = { endpoints ->
                capturedEndpoints.addAll(endpoints)
                EndpointProbeOutcome(
                    reachable = true,
                    latencyMs = 44L,
                    httpStatusCode = 200,
                    errorCode = null
                )
            }
        )

        val targetEndpoints = listOf("https://blocked-locally.invalid/stream/health")
        val outcome = probe.probeTvEndpointsViaVpn(targetEndpoints)

        assertTrue("Validador customizado deve confirmar upstream sem tentar socket direto bloqueado", outcome.reachable)
        assertEquals(200, outcome.httpStatusCode)
        assertEquals(44L, outcome.latencyMs)
        assertEquals(targetEndpoints, capturedEndpoints)

        // Valida também propagação de outage global detectado pelo backend
        val outageProbe = SocketHttpNetworkProbe(
            vpnEndpointValidator = {
                EndpointProbeOutcome(
                    reachable = false,
                    httpStatusCode = 503,
                    serverGlobalOutageSuspected = true,
                    errorCode = "HTTP_503_UPSTREAM_DOWN"
                )
            }
        )
        val outageOutcome = outageProbe.probeTvEndpointsViaVpn(targetEndpoints)
        assertFalse(outageOutcome.reachable)
        assertTrue(outageOutcome.serverGlobalOutageSuspected)
        assertEquals(503, outageOutcome.httpStatusCode)
    }

    // 3) Backoff adaptativo de runPeriodicDirectRecoveryCheck (1x -> 2x -> 4x -> max) + forceCheck=true (hint coletivo)
    @Test
    fun periodicDirectRecoveryCheck_scalesAdaptiveBackoffAndResetsOnForceCheckHint() {
        val probe = DohAwareNetworkProbe().apply {
            generalInternetOk = true
            dnsOk = true
            directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true, errorCode = "ISP_ROUTE_BLOCK")
            vpnValidationOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 25L, httpStatusCode = 200)
        }
        val config = SmartConnectionConfig(
            debounceMs = 1_000L,
            hysteresisFailureThreshold = 2,
            hysteresisRecoveryThreshold = 2,
            directRecoveryCheckIntervalMs = 30_000L,
            maxDirectRecoveryCheckIntervalMs = 120_000L
        )
        val (h, engine) = createHarnessWithCustomProbe(probe, config = config)

        // Ativa VPN seletiva
        engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(1_500L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        assertEquals(30_000L, engine.currentDirectRecoveryCheckIntervalMs)

        val callsBeforePeriodic = probe.directProbeCalls

        // 1ª checagem em +30s (1x): rota continua bloqueada -> escala para 60s (2x)
        h.clock.advanceBy(30_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true))
        assertEquals(callsBeforePeriodic + 1, probe.directProbeCalls)
        assertEquals(60_000L, engine.currentDirectRecoveryCheckIntervalMs)

        // Em +30s adicionais (< 60s), NÃO deve sondar (economiza probes)
        h.clock.advanceBy(30_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true))
        assertEquals(callsBeforePeriodic + 1, probe.directProbeCalls)

        // Em +30s adicionais (total 60s = 2x): sonda novamente -> ainda bloqueado -> escala para 120s (4x / teto max)
        h.clock.advanceBy(30_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true))
        assertEquals(callsBeforePeriodic + 2, probe.directProbeCalls)
        assertEquals(120_000L, engine.currentDirectRecoveryCheckIntervalMs)

        // Mais +120s: continua limitado ao teto de 120_000ms (maxDirectRecoveryCheckIntervalMs)
        h.clock.advanceBy(120_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true))
        assertEquals(callsBeforePeriodic + 3, probe.directProbeCalls)
        assertEquals(120_000L, engine.currentDirectRecoveryCheckIntervalMs)

        // Hint coletivo do backend (`forceCheck = true`) ignora backoff de 120s e reseta intervalo para 1x (30s)!
        probe.directOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 15L, httpStatusCode = 200)
        h.clock.advanceBy(5_000L) // Muito antes de 120s!
        assertEquals(
            SmartConnectionState.VPN_ACTIVE,
            engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = true)
        )
        assertEquals(callsBeforePeriodic + 4, probe.directProbeCalls)
        assertEquals(30_000L, engine.currentDirectRecoveryCheckIntervalMs)

        // 2ª confirmação de histerese ocorre já após 1x (30s) e desliga VPN voltando para DIRECT_OK!
        h.clock.advanceBy(30_000L)
        assertEquals(
            SmartConnectionState.DIRECT_OK,
            engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = false)
        )
        assertFalse(h.gateway.isTunnelCurrentlyEstablished())
        assertEquals(VpnEndReason.DIRECT_RECOVERED, h.coordinator.endedSessions.last().endReason)
    }

    // 4) checkIdleTrafficShutdown() derruba VPN após tráfego ocioso < 40 KB/s por 3 min e NÃO derruba durante streaming ativo
    @Test
    fun checkIdleTrafficShutdown_keepsActiveStreamingAliveAndShutsDownIdleTunnelAfter3Min() {
        var simulatedRxBytes = 0L
        var simulatedTxBytes = 0L
        val probe = DohAwareNetworkProbe().apply {
            generalInternetOk = true
            dnsOk = true
            directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
            vpnValidationOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 20L, httpStatusCode = 200)
        }
        val config = SmartConnectionConfig(
            debounceMs = 1_000L,
            hysteresisFailureThreshold = 2,
            idleTrafficThresholdBytesPerSec = 40_960L, // 40 KB/s
            idleTrafficShutdownMs = 180_000L // 3 min
        )
        val (h, engine) = createHarnessWithCustomProbe(
            probe = probe,
            config = config,
            statsProvider = { TrafficStats(rxBytes = simulatedRxBytes, txBytes = simulatedTxBytes) }
        )

        // Ativa VPN seletiva
        engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(1_500L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))

        // Streaming ativo por 5 minutos (500 KB/s = 30 MB/min >> 40 KB/s): NÃO deve desligar!
        repeat(5) {
            h.clock.advanceBy(60_000L)
            simulatedRxBytes += 30_000_000L
            simulatedTxBytes += 200_000L
            assertEquals(SmartConnectionState.VPN_ACTIVE, engine.checkIdleTrafficShutdown())
            assertTrue(h.gateway.isTunnelCurrentlyEstablished())
        }

        // Usuário pausa o vídeo: tráfego cai para ~1 KB/s (60 KB/min < 40 KB/s)
        // Minuto 1 de ociosidade -> mantém VPN
        h.clock.advanceBy(60_000L)
        simulatedRxBytes += 60_000L
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.checkIdleTrafficShutdown())
        assertTrue(h.gateway.isTunnelCurrentlyEstablished())

        // Minuto 2 de ociosidade -> mantém VPN
        h.clock.advanceBy(60_000L)
        simulatedRxBytes += 60_000L
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.checkIdleTrafficShutdown())
        assertTrue(h.gateway.isTunnelCurrentlyEstablished())

        // Minuto 3 de ociosidade contínua (180s >= 180s) -> desliga VPN automaticamente!
        h.clock.advanceBy(60_000L)
        simulatedRxBytes += 60_000L
        val afterIdle = engine.checkIdleTrafficShutdown()
        assertEquals(SmartConnectionState.DIRECT_OK, afterIdle)
        assertFalse(h.gateway.isTunnelCurrentlyEstablished())
        assertEquals("IDLE_TRAFFIC_VPN_OFF", engine.snapshotFlow.value.lastReasonCode)
        assertEquals(VpnEndReason.INACTIVITY_TIMEOUT, h.coordinator.endedSessions.last().endReason)
    }

    // 5) onScreenOff() derruba VPN imediatamente economizando banda da VPS
    @Test
    fun onScreenOff_immediatelyStopsActiveVpnWithInactivityTimeout() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(h.tunnelAdapter.isTunnelActive())

        val afterScreenOff = h.engine.onScreenOff()

        assertEquals(SmartConnectionState.DIRECT_OK, afterScreenOff)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.gateway.isTunnelCurrentlyEstablished())
        assertEquals("SCREEN_OFF_VPN_OFF", h.engine.snapshotFlow.value.lastReasonCode)
        assertEquals(VpnEndReason.INACTIVITY_TIMEOUT, h.coordinator.endedSessions.last().endReason)

        // Chamada repetida com VPN já desligada não gera erro nem sessões duplicadas
        val sessionsBefore = h.coordinator.endedSessions.size
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.onScreenOff())
        assertEquals(sessionsBefore, h.coordinator.endedSessions.size)
    }
}
