package com.newlauncher.smartvpn

import android.content.Intent
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.tunnel.AndroidPreflightVpnGateway
import com.newlauncher.smartvpn.tunnel.NewLauncherVpnService
import com.newlauncher.smartvpn.tunnel.SmartVpnIpcProtocol
import com.newlauncher.smartvpn.tunnel.ThirdPartyVpnDetector
import com.newlauncher.smartvpn.tunnel.ThirdPartyVpnStatus
import com.newlauncher.smartvpn.tunnel.VpnIpcCommand
import com.newlauncher.smartvpn.tunnel.VpnIpcCommandType
import com.newlauncher.smartvpn.tunnel.VpnIpcEvent
import com.newlauncher.smartvpn.tunnel.VpnIpcEventDispatcher
import com.newlauncher.smartvpn.tunnel.VpnIpcEventType
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Testes unitários dedicados à resolução dos achados [B-12] (IPC multi-processo `:vpn` <-> `:app`
 * + teardown local autônomo) e [A-07] (detecção real de VPN externa no preflight do SmartVpnCore).
 */
class SmartVpnIpcAndPreflightTests {

    @Test
    fun ipcProtocol_roundTripAllVpnToAppEventsAndSignaturePermission() {
        assertEquals(
            "com.newlauncher.tv.permission.SMART_VPN_IPC",
            SmartVpnIpcProtocol.ipcPermission("com.newlauncher.tv")
        )

        val events = listOf(
            VpnIpcEvent(
                type = VpnIpcEventType.ON_REVOKE,
                reason = VpnEndReason.PERMISSION_REVOKED,
                sessionId = "sess-1",
                serverId = "vps-sp-01",
                timestampEpochMs = 1_760_000_001_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_PACKAGE_REMOVED,
                packageName = "com.commercial.tvplayer",
                reason = VpnEndReason.APK_UNINSTALLED,
                timestampEpochMs = 1_760_000_002_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_PACKAGE_REPLACED,
                packageName = "com.commercial.tvplayer",
                reason = VpnEndReason.APK_REPLACED,
                timestampEpochMs = 1_760_000_003_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_NETWORK_LOST,
                reason = VpnEndReason.NETWORK_LOST,
                timestampEpochMs = 1_760_000_004_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_TUNNEL_STOPPED,
                reason = VpnEndReason.DIRECT_RECOVERED,
                sessionId = "sess-1",
                serverId = "vps-sp-01",
                timestampEpochMs = 1_760_000_005_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_TUNNEL_STARTED,
                sessionId = "sess-2",
                serverId = "vps-sp-02",
                allowedPackages = setOf("com.commercial.tvplayer"),
                timestampEpochMs = 1_760_000_006_000L
            ),
            VpnIpcEvent(
                type = VpnIpcEventType.ON_TUNNEL_FAILED,
                errorCode = "GOBACKEND_NOT_UP",
                detail = "Falha de ativação",
                timestampEpochMs = 1_760_000_007_000L
            )
        )

        for (event in events) {
            val encoded = SmartVpnIpcProtocol.encodeEventToMap(event)
            val decoded = SmartVpnIpcProtocol.decodeEventFromMap(encoded)
            assertEquals("Round-trip falhou para evento ${event.type}", event, decoded)
        }
    }

    @Test
    fun ipcProtocol_roundTripAppToVpnCommandsAndBlocksProtectedOrEmptyAllowlist() {
        val h = SmartVpnTestHarness()
        val kp = WireGuardKeyGenerator.generate()
        val peer = VpnPeerConfig(
            sessionId = "sess-ipc-1",
            server = h.defaultServers().first(),
            privateKeyBase64 = kp.privateKeyBase64,
            addressV4 = "10.90.1.15/32",
            addressV6 = "fd90:4e4c::15/128",
            dnsV4 = "1.1.1.1",
            mtu = 1280
        )

        // START_TUNNEL válido
        val startCmd = VpnIpcCommand(
            type = VpnIpcCommandType.START_TUNNEL,
            peerConfig = peer,
            allowedPackages = setOf(h.defaultTvPackage)
        )
        val decodedStart = SmartVpnIpcProtocol.decodeCommandFromMap(SmartVpnIpcProtocol.encodeCommandToMap(startCmd))
        assertNotNull(decodedStart)
        assertEquals(VpnIpcCommandType.START_TUNNEL, decodedStart!!.type)
        assertEquals(setOf(h.defaultTvPackage), decodedStart.allowedPackages)
        assertEquals("fd90:4e4c::15/128", decodedStart.peerConfig!!.addressV6)

        // STOP_TUNNEL válido
        val stopCmd = VpnIpcCommand(type = VpnIpcCommandType.STOP_TUNNEL, reason = VpnEndReason.TV_APP_CLOSED)
        val decodedStop = SmartVpnIpcProtocol.decodeCommandFromMap(SmartVpnIpcProtocol.encodeCommandToMap(stopCmd))
        assertEquals(stopCmd, decodedStop)

        // RELOAD válido
        val reloadCmd = VpnIpcCommand(
            type = VpnIpcCommandType.RELOAD,
            peerConfig = peer,
            allowedPackages = setOf(h.defaultTvPackage)
        )
        val decodedReload = SmartVpnIpcProtocol.decodeCommandFromMap(SmartVpnIpcProtocol.encodeCommandToMap(reloadCmd))
        assertEquals(VpnIpcCommandType.RELOAD, decodedReload?.type)

        // START_TUNNEL com lista vazia deve ser bloqueado no encode
        try {
            SmartVpnIpcProtocol.encodeCommandToMap(
                VpnIpcCommand(type = VpnIpcCommandType.START_TUNNEL, peerConfig = peer, allowedPackages = emptySet())
            )
            fail("Deveria rejeitar START_TUNNEL com lista vazia!")
        } catch (_: SecurityException) {
            // Esperado
        }

        // START_TUNNEL com Netflix deve ser bloqueado no encode
        try {
            SmartVpnIpcProtocol.encodeCommandToMap(
                VpnIpcCommand(
                    type = VpnIpcCommandType.START_TUNNEL,
                    peerConfig = peer,
                    allowedPackages = setOf("com.netflix.mediaclient")
                )
            )
            fail("Deveria rejeitar START_TUNNEL com pacote protegido!")
        } catch (_: SecurityException) {
            // Esperado
        }

        // Defesa no lado do processo :vpn (decode rejeita payload adulterado com pacote protegido ou vazio!)
        val tamperedMap = SmartVpnIpcProtocol.encodeCommandToMap(startCmd).toMutableMap()
        tamperedMap[SmartVpnIpcProtocol.EXTRA_ALLOWED_PACKAGES] = "com.google.android.youtube.tv"
        assertNull(SmartVpnIpcProtocol.decodeCommandFromMap(tamperedMap))

        tamperedMap[SmartVpnIpcProtocol.EXTRA_ALLOWED_PACKAGES] = ""
        assertNull(SmartVpnIpcProtocol.decodeCommandFromMap(tamperedMap))
    }

    @Test
    fun ipcEventDispatcher_synchronizesSmartConnectionEngineAcrossProcessesOnAllCriticalEvents() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        val observedRemoteStates = mutableListOf<Boolean>()
        val dispatcher = VpnIpcEventDispatcher(
            engine = h.engine,
            onRemoteTunnelStateChanged = { active, _, _ -> observedRemoteStates += active }
        )

        // 1) ON_REVOKE vindo do processo :vpn -> engine no processo :app vai para VPN_PERMISSION_REQUIRED
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(dispatcher.dispatch(VpnIpcEvent(type = VpnIpcEventType.ON_REVOKE, reason = VpnEndReason.PERMISSION_REVOKED)))
        assertEquals(SmartConnectionState.VPN_PERMISSION_REQUIRED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // 2) ON_PACKAGE_REMOVED vindo do processo :vpn -> engine vai para POLICY_RESTRICTED
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(
            dispatcher.dispatch(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_PACKAGE_REMOVED,
                    packageName = h.defaultTvPackage,
                    reason = VpnEndReason.APK_UNINSTALLED
                )
            )
        )
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // 3) ON_PACKAGE_REPLACED vindo do processo :vpn -> engine vai para POLICY_RESTRICTED
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(
            dispatcher.dispatch(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_PACKAGE_REPLACED,
                    packageName = h.defaultTvPackage,
                    reason = VpnEndReason.APK_REPLACED
                )
            )
        )
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // 4) ON_NETWORK_LOST vindo do processo :vpn -> engine vai para NETWORK_OFFLINE
        // Avança além da janela anti-loop (60s) pois já houve 3 ativações anteriores neste teste
        h.clock.advanceBy(65_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(dispatcher.dispatch(VpnIpcEvent(type = VpnIpcEventType.ON_NETWORK_LOST, reason = VpnEndReason.NETWORK_LOST)))
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())

        // 5) ON_TUNNEL_STARTED / ON_TUNNEL_FAILED atualizam callback remoto
        assertTrue(
            dispatcher.dispatch(
                VpnIpcEvent(type = VpnIpcEventType.ON_TUNNEL_STARTED, allowedPackages = setOf(h.defaultTvPackage))
            )
        )
        assertTrue(dispatcher.dispatch(VpnIpcEvent(type = VpnIpcEventType.ON_TUNNEL_FAILED, errorCode = "HANDSHAKE_FAIL")))
        assertTrue(observedRemoteStates.contains(true))
        assertTrue(observedRemoteStates.contains(false))
    }

    @Test
    fun vpnProcessAutonomousPackageMonitor_triggersTeardownOnlyForAuthorizedActivePackage() {
        val activeAllowed = setOf("com.commercial.tvplayer")

        // Remoção do app autorizado -> teardown imediato + ON_PACKAGE_REMOVED
        val removed = NewLauncherVpnService.evaluatePackageChangeAction(
            Intent.ACTION_PACKAGE_REMOVED,
            "com.commercial.tvplayer",
            activeAllowed
        )
        assertNotNull(removed)
        assertEquals(VpnEndReason.APK_UNINSTALLED, removed!!.endReason)
        assertEquals(VpnIpcEventType.ON_PACKAGE_REMOVED, removed.ipcEventType)

        // Substituição do app autorizado -> teardown imediato + ON_PACKAGE_REPLACED
        val replaced = NewLauncherVpnService.evaluatePackageChangeAction(
            Intent.ACTION_PACKAGE_REPLACED,
            "com.commercial.tvplayer",
            activeAllowed
        )
        assertNotNull(replaced)
        assertEquals(VpnEndReason.APK_REPLACED, replaced!!.endReason)
        assertEquals(VpnIpcEventType.ON_PACKAGE_REPLACED, replaced.ipcEventType)

        // Remoção de outro app qualquer (ex.: Netflix) NÃO derruba indevidamente o túnel do app TV
        val unrelated = NewLauncherVpnService.evaluatePackageChangeAction(
            Intent.ACTION_PACKAGE_REMOVED,
            "com.netflix.mediaclient",
            activeAllowed
        )
        assertNull(unrelated)
    }

    @Test
    fun preflightThirdPartyVpnDetector_blocksActivationEvenWhenCapabilitiesFlagIsFalse() {
        // [A-07] Prova que mesmo se o :app passar capabilities.thirdPartyVpnActive = false,
        // o AndroidPreflightVpnGateway conectado ao engine bloqueia substituição silenciosa!
        val h = SmartVpnTestHarness()
        val fakeDetector = object : ThirdPartyVpnDetector {
            var externalVpnActive = true
            override fun detect(ownTunnelActive: Boolean): ThirdPartyVpnStatus {
                return if (externalVpnActive && !ownTunnelActive) {
                    ThirdPartyVpnStatus(isActive = true, detectedPackageOrSource = "external_owner_vpn")
                } else {
                    ThirdPartyVpnStatus(isActive = false)
                }
            }
        }
        val preflightGateway = AndroidPreflightVpnGateway(
            thirdPartyVpnDetector = fakeDetector,
            ownTunnelActiveProvider = { h.tunnelAdapter.isTunnelActive() }
        )

        // Bloqueio estrutural contra addDisallowedApplication e establish no preflightGateway
        assertFalse(preflightGateway.addDisallowedApplication("com.netflix.mediaclient"))
        assertTrue(preflightGateway.isAnotherVpnActive())
        assertEquals("external_owner_vpn", preflightGateway.getActiveOtherVpnPackage())

        val engineWithPreflight = SmartConnectionEngine(
            guard = h.guard,
            tunnelAdapter = h.tunnelAdapter,
            diagnosticProbe = h.diagnosticProbe,
            sessionCoordinator = h.coordinator,
            playerAuthenticator = h.playerAuthenticator,
            builderGatewayForPreChecks = preflightGateway,
            clock = h.clock
        )

        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert)
        // App NÃO marcou thirdPartyVpnActive = true em capabilities!
        engineWithPreflight.updateCapabilities(
            DeviceCapabilities(
                apiLevel = 25,
                hasVpnService = true,
                supportsPerAppVpn = true,
                thirdPartyVpnActive = false
            )
        )
        engineWithPreflight.updateLicense(h.createValidLicense())
        engineWithPreflight.updatePolicy(h.createSignedPolicy())
        engineWithPreflight.updateAvailableServers(h.defaultServers())

        // Força falha elegível de rota direta
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = com.newlauncher.smartvpn.player.EndpointProbeOutcome(
            reachable = false,
            timeoutOrReset = true
        )
        engineWithPreflight.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(2_000L)
        val blockedState = engineWithPreflight.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, blockedState)
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "THIRD_PARTY_VPN_CONFLICT_AVOIDED" })

        // Quando a outra VPN do proprietário é desligada, a VPN seletiva pode operar normalmente
        fakeDetector.externalVpnActive = false
        assertFalse(preflightGateway.isAnotherVpnActive())
        h.clock.advanceBy(2_000L)
        val activeState = engineWithPreflight.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)
        assertEquals(SmartConnectionState.VPN_ACTIVE, activeState)
        assertEquals(setOf(h.defaultTvPackage), h.gateway.getActiveTunnelAllowedPackages())
        assertFalse(ProtectedAppsPolicy.isProtected(h.defaultTvPackage))
    }

    @Test
    fun preflightDetector_ignoresOwnTunnelToPreventFalsePositiveConflict() {
        var ownActive = false
        val detector = object : ThirdPartyVpnDetector {
            override fun detect(ownTunnelActive: Boolean): ThirdPartyVpnStatus {
                // Simula TRANSPORT_VPN presente: se ownTunnelActive == true, é o próprio túnel (sem conflito!)
                return ThirdPartyVpnStatus(
                    isActive = !ownTunnelActive,
                    detectedPackageOrSource = if (!ownTunnelActive) "external_owner_vpn" else null
                )
            }
        }
        val preflight = AndroidPreflightVpnGateway(detector) { ownActive }

        // Antes do túnel próprio subir -> detecta conflito externo
        assertTrue(preflight.isAnotherVpnActive())
        // Quando nosso próprio túnel está ativo -> NÃO gera falso positivo
        ownActive = true
        assertFalse(preflight.isAnotherVpnActive())
        assertNull(preflight.getActiveOtherVpnPackage())
    }

    @Test
    fun ipcOnTunnelFailed_transitionsFromVpnActiveToVpnFailedWithBackoffAndTelemetry() {
        // [B-12 / IPC-FAIL] Prova que falha assíncrona no GoBackend do processo :vpn
        // (ON_TUNNEL_FAILED) tira o SmartConnectionEngine de VPN_ACTIVE para VPN_FAILED
        // com teardown limpo, backoff e telemetria — nunca ficando preso em VPN_ACTIVE!
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        val remoteActiveUpdates = mutableListOf<Boolean>()
        val dispatcher = VpnIpcEventDispatcher(
            engine = h.engine,
            onRemoteTunnelStateChanged = { active, _, _ -> remoteActiveUpdates += active }
        )

        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(h.tunnelAdapter.isTunnelActive())

        val failedEvent = VpnIpcEvent(
            type = VpnIpcEventType.ON_TUNNEL_FAILED,
            sessionId = h.engine.snapshotFlow.value.activeSessionId,
            serverId = h.engine.snapshotFlow.value.activeServerId,
            errorCode = "GOBACKEND_NOT_UP",
            detail = "GoBackend falhou ao subir túnel no processo :vpn"
        )
        assertTrue(dispatcher.dispatch(failedEvent))

        assertEquals(SmartConnectionState.VPN_FAILED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals("GOBACKEND_NOT_UP", h.engine.snapshotFlow.value.lastReasonCode)
        assertTrue("Deveria ter agendado backoff após ON_TUNNEL_FAILED", h.engine.currentBackoffUntilEpochMs > h.clock.nowEpochMs())
        assertEquals(1, h.engine.currentReconnectAttempts)
        assertEquals(VpnEndReason.VALIDATION_FAILED, h.coordinator.endedSessions.last().endReason)
        assertEquals(listOf(false), remoteActiveUpdates)
    }

    @Test
    fun ipcTrafficStats_roundTripRxTxBytesAndPreservesValuesInEventPayload() {
        // [APP-A3] Prova round-trip de rx_bytes e tx_bytes nos broadcasts ON_TUNNEL_STARTED / ON_TUNNEL_STOPPED
        val startedEvent = VpnIpcEvent(
            type = VpnIpcEventType.ON_TUNNEL_STARTED,
            sessionId = "sess-stats-1",
            serverId = "vps-sp-01",
            allowedPackages = setOf("com.commercial.tvplayer"),
            rxBytes = 12_345L,
            txBytes = 6_789L,
            timestampEpochMs = 1_760_000_100_000L
        )
        val decodedStarted = SmartVpnIpcProtocol.decodeEventFromMap(SmartVpnIpcProtocol.encodeEventToMap(startedEvent))
        assertNotNull(decodedStarted)
        assertEquals(12_345L, decodedStarted!!.rxBytes)
        assertEquals(6_789L, decodedStarted.txBytes)

        val stoppedEvent = VpnIpcEvent(
            type = VpnIpcEventType.ON_TUNNEL_STOPPED,
            reason = VpnEndReason.DIRECT_RECOVERED,
            sessionId = "sess-stats-1",
            serverId = "vps-sp-01",
            rxBytes = 98_765_432L,
            txBytes = 12_345_678L,
            timestampEpochMs = 1_760_000_200_000L
        )
        val decodedStopped = SmartVpnIpcProtocol.decodeEventFromMap(SmartVpnIpcProtocol.encodeEventToMap(stoppedEvent))
        assertNotNull(decodedStopped)
        assertEquals(98_765_432L, decodedStopped!!.rxBytes)
        assertEquals(12_345_678L, decodedStopped.txBytes)

        // Valida que VpnIpcEventDispatcher entrega rxBytes/txBytes intactos ao callback do adapter remoto
        val h = SmartVpnTestHarness()
        var capturedRx = 0L
        var capturedTx = 0L
        val dispatcher = VpnIpcEventDispatcher(
            engine = h.engine,
            onRemoteTunnelStateChanged = { _, _, evt ->
                capturedRx = evt.rxBytes
                capturedTx = evt.txBytes
            }
        )
        dispatcher.dispatch(decodedStopped)
        assertEquals(98_765_432L, capturedRx)
        assertEquals(12_345_678L, capturedTx)
    }
}
