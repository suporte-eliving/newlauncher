package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.PlayerEventType
import com.newlauncher.smartvpn.player.PlayerIntegrationContract
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.GoRuntimeTuner
import com.newlauncher.smartvpn.tunnel.WireGuardConfigFactory
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * Suíte complementar de integridade contratual, criptografia, WireGuard Config,
 * Modalidade A/B, estabilidade (debounce/backoff/anti-loop/cache) e runtime tuning.
 */
class SmartVpnCoreUnitTests {

    @Test
    fun securityPolicyJsonContract_is100PercentSynchronized() {
        val candidates = listOf(
            File("../../contracts/security-policy.json"),
            File("../contracts/security-policy.json"),
            File("d:/dev-2027/vpn/newlauncher/contracts/security-policy.json")
        )
        val contractFile = candidates.firstOrNull { it.exists() }
            ?: error("Arquivo contracts/security-policy.json não localizado para verificação contratual.")

        val json = JSONObject(contractFile.readText(Charsets.UTF_8))

        // 1. Todos os 18 estados obrigatórios
        val jsonStates = json.getJSONArray("smart_connection_states")
        val expectedStates = (0 until jsonStates.length()).map { jsonStates.getString(it) }.toSet()
        val actualStates = SmartConnectionState.values().map { it.name }.toSet()
        assertEquals(18, expectedStates.size)
        assertEquals(expectedStates, actualStates)

        // 2. Todos os pacotes proibidos de never_route_through_vpn_packages
        val jsonPackages = json.getJSONArray("never_route_through_vpn_packages")
        for (i in 0 until jsonPackages.length()) {
            val pkg = jsonPackages.getString(i)
            assertTrue("Pacote $pkg de security-policy.json deve ser protegido!", ProtectedAppsPolicy.isProtected(pkg))
        }

        // 3. Todos os prefixos proibidos
        val jsonPrefixes = json.getJSONArray("never_route_prefixes")
        for (i in 0 until jsonPrefixes.length()) {
            val prefix = jsonPrefixes.getString(i)
            assertTrue("Prefixo $prefix deve estar em NEVER_ROUTE_PREFIXES!", prefix in ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES)
            assertTrue("Pacote sob prefixo $prefix deve ser protegido!", ProtectedAppsPolicy.isProtected("${prefix}sample.pkg"))
        }

        // 4. Regra imutável
        assertEquals(json.getString("rule"), ProtectedAppsPolicy.RULE)
    }

    @Test
    fun wireGuardConfigFactory_buildsStrictPositiveAllowlistAndRejectsProtectedOrEmpty() {
        val clientKp = WireGuardKeyGenerator.generate()
        val serverKp = WireGuardKeyGenerator.generate()
        assertEquals(clientKp.publicKeyBase64, WireGuardKeyGenerator.derivePublicKey(clientKp.privateKeyBase64))

        val h = SmartVpnTestHarness()
        val peer = VpnPeerConfig(
            sessionId = "sess-wg-1",
            server = h.defaultServers().first().copy(publicKey = serverKp.publicKeyBase64),
            privateKeyBase64 = clientKp.privateKeyBase64,
            addressV4 = "10.88.0.12/32",
            addressV6 = "fd88:7670:6e::12/128",
            dnsV4 = "1.1.1.1",
            mtu = 1280
        )

        val config = WireGuardConfigFactory.buildSelectiveConfig(peer, setOf("com.commercial.tvplayer"))
        assertEquals(setOf("com.commercial.tvplayer"), config.`interface`.includedApplications)
        assertTrue(config.`interface`.excludedApplications.isEmpty())
        assertEquals(1, config.peers.size)

        // Lista vazia deve lançar SecurityException
        try {
            WireGuardConfigFactory.buildSelectiveConfig(peer, emptySet())
            fail("Deveria rejeitar lista positiva vazia!")
        } catch (_: SecurityException) {
            // OK
        }

        // App protegido deve lançar SecurityException
        try {
            WireGuardConfigFactory.buildSelectiveConfig(peer, setOf("com.netflix.mediaclient"))
            fail("Deveria rejeitar Netflix na Config WireGuard!")
        } catch (_: SecurityException) {
            // OK
        }
    }

    @Test
    fun hmacPolicySignatureVerifier_detectsAnyTampering() {
        val h = SmartVpnTestHarness()
        val valid = h.createSignedPolicy()
        assertTrue(h.policyVerifier.verify(valid, h.clock.nowEpochMs()).isValid)

        // Qualquer alteração invalida a assinatura
        assertFalse(h.policyVerifier.verify(valid.copy(policyVersion = 99), h.clock.nowEpochMs()).isValid)
        assertFalse(h.policyVerifier.verify(valid.copy(tenantId = "tenant-b"), h.clock.nowEpochMs()).isValid)
        assertFalse(h.policyVerifier.verify(valid.copy(revoked = true), h.clock.nowEpochMs()).isValid)
        assertFalse(h.policyVerifier.verify(valid.copy(mode = "GLOBAL"), h.clock.nowEpochMs()).isValid)

        // Chave diferente produz assinatura diferente
        val otherSig = HmacPolicySignatureVerifier.sign(valid, "other-secret".toByteArray())
        assertNotEquals(valid.policySignature, otherSig)
    }

    @Test
    fun playerIntegrationContract_enforcesSignatureAntiReplayAndProtectedRejection() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        val policy = h.createSignedPolicy()

        val sig = PlayerIntegrationContract.createSignedSignal(
            packageName = h.defaultTvPackage,
            eventType = PlayerEventType.NETWORK_ROUTE_ERROR,
            timestampEpochMs = h.clock.nowEpochMs(),
            streamSessionId = "s-10",
            nonce = "uniq-nonce-1",
            sharedSecret = h.playerSecret
        )

        // 1ª verificação aceita
        assertTrue(h.playerAuthenticator.verify(sig, policy, h.clock.nowEpochMs()).accepted)
        // Replay com mesmo nonce rejeitado
        val replay = h.playerAuthenticator.verify(sig, policy, h.clock.nowEpochMs())
        assertFalse(replay.accepted)
        assertEquals("SIGNAL_REPLAY_DETECTED", replay.code)

        // Pacote protegido rejeitado mesmo com segredo correto
        val netflixSig = PlayerIntegrationContract.createSignedSignal(
            packageName = "com.netflix.mediaclient",
            eventType = PlayerEventType.CONNECTION_ERROR,
            timestampEpochMs = h.clock.nowEpochMs(),
            streamSessionId = "s-11",
            nonce = "uniq-nonce-2",
            sharedSecret = h.playerSecret
        )
        val resNetflix = h.playerAuthenticator.verify(netflixSig, policy, h.clock.nowEpochMs())
        assertFalse(resNetflix.accepted)
        assertEquals("PROTECTED_PACKAGE_SIGNAL_REJECTED", resNetflix.code)
    }

    @Test
    fun stabilityControls_debounceCacheBackoffMaxReconnectAndAntiLoop() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Cache evita sondagens redundantes dentro do TTL
        h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = false)
        val callsAfterFirst = h.networkProbe.directProbeCallCount
        h.clock.advanceBy(500L) // < probeCacheTtlMs (3000ms)
        h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = false)
        assertEquals(callsAfterFirst, h.networkProbe.directProbeCallCount)

        // Debounce + histerese: duas falhas em < debounceMs contam como apenas 1 suspeita
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
        h.clock.advanceBy(4_000L)
        assertEquals(SmartConnectionState.ROUTE_FAILURE_SUSPECTED, h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        h.clock.advanceBy(200L) // < debounceMs (1000ms)
        assertEquals(SmartConnectionState.ROUTE_FAILURE_SUSPECTED, h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // Backoff exponencial e limite de reconexões (maxReconnectAttempts = 3)
        h.handshakeSucceeds = false
        h.clock.advanceBy(2_000L)
        assertEquals(SmartConnectionState.VPN_FAILED, h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        assertEquals(1, h.engine.currentReconnectAttempts)
        val backoff1 = h.engine.currentBackoffUntilEpochMs - h.clock.nowEpochMs()
        assertEquals(2_000L, backoff1)

        // Antes de vencer backoff não reconecta
        h.clock.advanceBy(1_000L)
        assertEquals(SmartConnectionState.VPN_FAILED, h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        assertEquals(1, h.engine.currentReconnectAttempts)

        // Após vencer backoff1, tenta 2ª vez e dobra backoff (4000ms)
        h.clock.advanceBy(1_500L)
        assertEquals(SmartConnectionState.VPN_FAILED, h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true))
        assertEquals(2, h.engine.currentReconnectAttempts)
        val backoff2 = h.engine.currentBackoffUntilEpochMs - h.clock.nowEpochMs()
        assertEquals(4_000L, backoff2)
    }

    @Test
    fun goRuntimeTuner_appliesLowMemoryLimitsFor1GbTvBox() {
        GoRuntimeTuner.applyLowMemoryTuning()
        assertTrue(GoRuntimeTuner.isTuned)
        assertEquals("20", GoRuntimeTuner.appliedGogc)
        assertEquals("18MiB", GoRuntimeTuner.appliedGoMemLimit)
    }

    @Test
    fun antiLoopProtection_capsActivationsPerWindowAndProtectsTunnelSockets() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Proteção contra roteamento circular (socket protect)
        assertTrue(h.tunnelAdapter.protectSocket(42))
        assertEquals(listOf(42), h.gateway.protectedSocketFds)

        // Realiza 3 ativações dentro da janela antiLoopWindowMs (60s)
        repeat(3) {
            h.clock.advanceBy(2_000L)
            h.triggerEligibleRouteFailureAndActivateVpn()
            assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
            h.engine.onTvAppClosed(h.defaultTvPackage)
            assertEquals(SmartConnectionState.DIRECT_OK, h.engine.state)
        }

        // 4ª ativação na mesma janela de 60s é barrada por ANTI_LOOP_RATE_LIMITED
        h.clock.advanceBy(2_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.DIRECT_DEGRADED, h.engine.state)
        assertEquals("ANTI_LOOP_RATE_LIMITED", h.engine.snapshotFlow.value.lastReasonCode)
        assertFalse(h.tunnelAdapter.isTunnelActive())
    }

    @Test
    fun externalAppDiagnosticProbe_differentiatesUnknownErrorWithoutUndueVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        // Erro HTTP 400 sem evidência de timeout/reset de rota -> UNKNOWN_ERROR -> DIRECT_DEGRADED sem VPN!
        h.networkProbe.directOutcome = EndpointProbeOutcome(
            reachable = false,
            httpStatusCode = 400,
            timeoutOrReset = false,
            errorCode = "HTTP_400_BAD_REQUEST"
        )

        val s = h.engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.DIRECT_DEGRADED, s)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
    }
}
