package com.newlauncher.smartvpn

import android.content.ContextWrapper
import android.content.Intent
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.GuardEvaluationResult
import com.newlauncher.smartvpn.policy.PackageInspector
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import com.newlauncher.smartvpn.tunnel.GatewayDrivenTunnelAdapter
import com.newlauncher.smartvpn.tunnel.GoRuntimeTuner
import com.newlauncher.smartvpn.tunnel.NewLauncherVpnService
import com.newlauncher.smartvpn.tunnel.SmartVpnIpcProtocol
import com.newlauncher.smartvpn.tunnel.TunnelStartResult
import com.newlauncher.smartvpn.tunnel.VpnIpcCommand
import com.newlauncher.smartvpn.tunnel.VpnIpcCommandType
import com.newlauncher.smartvpn.tunnel.VpnIpcEvent
import com.newlauncher.smartvpn.tunnel.VpnIpcEventDispatcher
import com.newlauncher.smartvpn.tunnel.VpnIpcEventType
import com.newlauncher.smartvpn.tunnel.WireGuardConfigFactory
import com.newlauncher.smartvpn.tunnel.WireGuardGoTunnelAdapter
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Suíte v4.3.2 — Blindagem P0/P1/P2 de Resiliência VPN e Política de 127 Apps Oficiais.
 */
class VpnResilienceV432Test {

    // =========================================================================
    // 1. ProtectedAppsPolicy v2.3.0: 127 pacotes + 8 prefixos + case-insensitive
    // =========================================================================

    @Test
    fun protectedAppsPolicy_v230_hasExact127Packages8PrefixesAndCaseInsensitiveMixedCaseMatching() {
        assertEquals("2.3.0", ProtectedAppsPolicy.SCHEMA_VERSION)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES_LOWER.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)

        // Paridade 100% exata com contracts/security-policy.json
        val contractFile = listOf(
            File("../../contracts/security-policy.json"),
            File("../contracts/security-policy.json"),
            File("contracts/security-policy.json")
        ).firstOrNull { it.exists() }
            ?: error("Arquivo contracts/security-policy.json não encontrado.")

        val json = JSONObject(contractFile.readText(Charsets.UTF_8))
        assertEquals("2.3.0", json.getString("schema_version"))

        val jsonPkgs = json.getJSONArray("never_route_through_vpn_packages")
        val contractPkgSet = (0 until jsonPkgs.length()).map { jsonPkgs.getString(it) }.toSet()
        assertEquals(127, contractPkgSet.size)
        assertEquals(contractPkgSet, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES)

        val jsonPrefixes = json.getJSONArray("never_route_prefixes")
        val contractPrefixSet = (0 until jsonPrefixes.length()).map { jsonPrefixes.getString(it) }.toSet()
        assertEquals(8, contractPrefixSet.size)
        assertEquals(contractPrefixSet, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES)

        // Correção do bug de case-sensitivity para pacotes com maiúsculas no manifesto
        val mixedCaseSamples = listOf(
            "com.lonelycatgames.Xplore",
            "com.lonelycatgames.xplore",
            "COM.LONELYCATGAMES.XPLORE",
            "com.cloudmosa.puffinTV",
            "com.cloudmosa.puffintv",
            "COM.CLOUDMOSA.PUFFINTV",
            "br.com.gabba.Caixa",
            "br.com.gabba.caixa",
            "BR.COM.GABBA.CAIXA"
        )
        for (pkg in mixedCaseSamples) {
            assertTrue("Pacote '$pkg' deve ser protegido em qualquer capitalização!", ProtectedAppsPolicy.isProtected(pkg))
            assertNotNull("Motivo de proteção deve existir para '$pkg'", ProtectedAppsPolicy.getProtectionReason(pkg))
            try {
                ProtectedAppsPolicy.assertNotProtected(pkg)
                fail("assertNotProtected deveria lançar SecurityException para '$pkg'")
            } catch (_: SecurityException) {
                // Esperado
            }
        }

        // Novos apps BR/Global/Bancos e novos prefixos (Amazon, Apple TV, Xiaomi)
        val mustBeProtected = listOf(
            "org.smarttube.stable",
            "org.smarttube.beta",
            "com.amazon.firetv.youtube",
            "com.amazon.avod",
            "com.apple.atve.androidtv.appletv",
            "com.cbs.ca",
            "br.com.claro.now.smarttvclient",
            "com.tid.enjoy",
            "br.com.skymais",
            "com.nu.production",
            "com.itau",
            "br.gov.meugovbr",
            "com.esaba.downloader",
            "com.yablio.sendfilestotv",
            "cm.aptoidetv.pt",
            "com.amazon.custom.fireos.app",
            "com.apple.atve.future.tv",
            "com.xiaomi.mitv.patchwall"
        )
        mustBeProtected.forEach { pkg ->
            assertTrue("Pacote/prefixo '$pkg' deve ser protegido!", ProtectedAppsPolicy.isProtected(pkg))
        }

        // App de TV comercial continua elegível (não protegido)
        assertFalse(ProtectedAppsPolicy.isProtected("com.global.unitviptv"))
        assertFalse(ProtectedAppsPolicy.isProtected("com.commercial.tvplayer"))
    }

    // =========================================================================
    // 2. [P0-6] ServerSyncedClockProvider + LicenseSnapshot skew tolerance (5 min)
    // =========================================================================

    @Test
    fun serverSyncedClockProvider_tracksMonotonicElapsedRealtimeAndResistsInvalidRtc() {
        var fakeElapsedMs = 10_000L
        var fakeWallClockMs = 1_000L // TV Box sem bateria CMOS (1970!)
        val persistedUpdates = mutableListOf<Long>()

        val persistedEpoch = 1_760_000_000_000L
        val clock = ServerSyncedClockProvider(
            elapsedRealtimeProvider = { fakeElapsedMs },
            persistedServerEpochMs = persistedEpoch,
            systemWallClockProvider = { fakeWallClockMs },
            onServerTimeSynced = { persistedUpdates += it }
        )

        assertTrue(clock.isDeviceWallClockInvalid())
        assertFalse(clock.isSyncedWithServer)
        assertEquals(persistedEpoch, clock.nowEpochMs())

        // Avança elapsedRealtime em 45s -> relógio monotônico avança exatamente 45s mesmo com RTC em 1970
        fakeElapsedMs += 45_000L
        assertEquals(persistedEpoch + 45_000L, clock.nowEpochMs())

        // Timestamp inválido (< MIN_VALID_EPOCH_MS) é ignorado sem corromper âncora
        assertFalse(clock.syncWithServerTime(500_000L))
        assertFalse(clock.isSyncedWithServer)
        assertEquals(persistedEpoch + 45_000L, clock.nowEpochMs())

        // Sincronização real com servidor atualiza âncora e callback de persistência
        val freshServerEpoch = 1_770_000_000_000L
        assertTrue(clock.syncWithServerTime(freshServerEpoch))
        assertTrue(clock.isSyncedWithServer)
        assertEquals(listOf(freshServerEpoch), persistedUpdates)
        assertEquals(freshServerEpoch, clock.nowEpochMs())

        fakeElapsedMs += 12_345L
        assertEquals(freshServerEpoch + 12_345L, clock.nowEpochMs())

        // Sincronização via cabeçalho HTTP Date (RFC 1123)
        assertTrue(clock.syncFromHttpDateHeader("Sun, 29 Nov 2026 21:30:00 GMT"))
        assertTrue(clock.nowEpochMs() >= ServerSyncedClockProvider.DEFAULT_MIN_VALID_EPOCH_MS)

        // Sem âncora persistida nem sincronizada -> fallback seguro para relógio de parede do sistema
        fakeWallClockMs = 1_765_000_000_000L
        val unsyncedClock = ServerSyncedClockProvider(
            elapsedRealtimeProvider = { fakeElapsedMs },
            persistedServerEpochMs = 0L,
            systemWallClockProvider = { fakeWallClockMs }
        )
        assertFalse(unsyncedClock.isDeviceWallClockInvalid())
        assertEquals(fakeWallClockMs, unsyncedClock.nowEpochMs())
    }

    @Test
    fun licenseSnapshot_toleratesClockSkewOf5MinutesBeforeStartsAtAndRejectsBeyond() {
        assertEquals(300_000L, LicenseSnapshot.CLOCK_SKEW_TOLERANCE_MS)
        val startsAt = 1_760_000_000_000L
        val expiresAt = startsAt + 30L * 86_400_000L
        val license = LicenseSnapshot(
            licenseId = "lic-skew",
            deviceId = "dev-01",
            status = LicenseStatus.ACTIVE,
            startsAtEpochMs = startsAt,
            expiresAtEpochMs = expiresAt
        )

        // Até 5 minutos atrasado em relação a startsAt -> VÁLIDA (evita falso DEVICE_LICENSE_INVALID pós-enroll!)
        assertTrue(license.isValid(startsAt - 5_000L))
        assertTrue(license.isValid(startsAt - 299_000L))
        assertTrue(license.isValid(startsAt - 300_000L))

        // Acima de 5 minutos atrasado -> INVÁLIDA
        assertFalse(license.isValid(startsAt - 300_001L))

        // Expirada ou suspensa continua rigorosamente bloqueada
        assertFalse(license.isValid(expiresAt + 1L))
        assertFalse(license.copy(status = LicenseStatus.SUSPENDED).isValid(startsAt + 1_000L))
        assertFalse(license.copy(status = LicenseStatus.REVOKED).isValid(startsAt + 1_000L))
    }

    // =========================================================================
    // 3. [P0-9] Modo Turbo manual protegido MESMO COM diagnostic_endpoints + 10 min / 5 KB/s
    // =========================================================================

    @Test
    fun manualModoTurbo_withDiagnosticEndpoints_isNeverAutoDisconnectedByPeriodicCheck_andUses10Min5KBpsIdle() {
        var simulatedRx = 0L
        var simulatedTx = 0L

        val config = SmartConnectionConfig(
            directRecoveryCheckIntervalMs = 30_000L,
            idleTrafficThresholdBytesPerSec = 40_960L,
            idleTrafficShutdownMs = 180_000L,
            manualIdleTrafficThresholdBytesPerSec = 5_120L,
            manualIdleTrafficShutdownMs = 600_000L
        )
        val h = SmartVpnTestHarness(config = config)
        val adapter = GatewayDrivenTunnelAdapter(
            guard = h.guard,
            builderGateway = h.gateway,
            permissionGrantedProvider = { true },
            statsProvider = { TrafficStats(rxBytes = simulatedRx, txBytes = simulatedTx) }
        )
        val engine = SmartConnectionEngine(
            guard = h.guard,
            tunnelAdapter = adapter,
            diagnosticProbe = h.diagnosticProbe,
            sessionCoordinator = h.coordinator,
            playerAuthenticator = h.playerAuthenticator,
            builderGatewayForPreChecks = h.gateway,
            config = config,
            clock = h.clock
        )

        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert)
        engine.updateCapabilities(DeviceCapabilities(apiLevel = 30, hasVpnService = true, supportsPerAppVpn = true))
        engine.updateLicense(h.createValidLicense())
        // Política COM diagnostic_endpoints preenchidos e rota direta respondendo 200 OK (cenário real Claro/Vivo!)
        engine.updatePolicy(h.createSignedPolicy())
        engine.updateAvailableServers(h.defaultServers())
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 15L, httpStatusCode = 200)
        h.networkProbe.vpnValidationOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 25L, httpStatusCode = 200)

        // 1. Ativa Modo Turbo manualmente -> VPN_ACTIVE
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertTrue(engine.isManualVpnSessionActive)
        assertTrue(adapter.isTunnelActive())

        // 2. Múltiplas checagens periódicas de rota direta (inclusive forceCheck=true) NUNCA derrubam Modo Turbo manual!
        val probesBefore = h.networkProbe.directProbeCallCount
        repeat(5) {
            h.clock.advanceBy(60_000L)
            assertEquals(
                SmartConnectionState.VPN_ACTIVE,
                engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = true)
            )
            assertTrue(adapter.isTunnelActive())
        }
        assertEquals(probesBefore, h.networkProbe.directProbeCallCount)

        // 3. Navegação leve no EPG (10 KB/s > 5 KB/s manual, mas < 40 KB/s auto) mantém Modo Turbo ativo!
        repeat(4) {
            h.clock.advanceBy(60_000L)
            simulatedRx += 600_000L // 10 KB/s
            assertEquals(SmartConnectionState.VPN_ACTIVE, engine.checkIdleTrafficShutdown())
            assertTrue(adapter.isTunnelActive())
        }

        // 4. Pausa de filme (1 KB/s < 5 KB/s) por 9 minutos (540s < 600s) -> NÃO derruba ainda!
        repeat(9) {
            h.clock.advanceBy(60_000L)
            simulatedRx += 60_000L // 1 KB/s
            assertEquals(SmartConnectionState.VPN_ACTIVE, engine.checkIdleTrafficShutdown())
            assertTrue(adapter.isTunnelActive())
        }

        // 5. No 10º minuto ocioso contínuo (600s >= 600s) -> desliga limpo por IDLE_TRAFFIC_VPN_OFF!
        h.clock.advanceBy(60_000L)
        simulatedRx += 60_000L
        assertEquals(SmartConnectionState.DIRECT_OK, engine.checkIdleTrafficShutdown())
        assertFalse(adapter.isTunnelActive())
        assertEquals("IDLE_TRAFFIC_VPN_OFF", engine.snapshotFlow.value.lastReasonCode)

        // 6. Queda física de internet durante check periódico em sessão manual ainda encerra limpo -> NETWORK_OFFLINE
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.activateSelectiveVpnManually(h.defaultTvPackage))
        h.networkProbe.generalInternetOk = false
        h.clock.advanceBy(60_000L)
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, engine.runPeriodicDirectRecoveryCheck(forceCheck = true))
        assertFalse(adapter.isTunnelActive())
    }

    // =========================================================================
    // 4. [P1-3] DNS v4 secundário (9.9.9.9) + Keepalive 15s (range 10..60) + IPC
    // =========================================================================

    @Test
    fun vpnPeerConfig_wireGuardFactory_andIpcProtocol_supportDnsV4SecondaryAndKeepalive10To60() {
        val h = SmartVpnTestHarness()
        val clientKp = WireGuardKeyGenerator.generate()
        val serverKp = WireGuardKeyGenerator.generate()

        val peerDefault = VpnPeerConfig(
            sessionId = "sess-p13",
            server = h.defaultServers().first().copy(publicKey = serverKp.publicKeyBase64),
            privateKeyBase64 = clientKp.privateKeyBase64,
            addressV4 = "10.90.1.25/32"
        )
        assertEquals("1.1.1.1", peerDefault.dnsV4)
        assertEquals("9.9.9.9", peerDefault.dnsV4Secondary)
        assertEquals(15, peerDefault.persistentKeepaliveSeconds)

        val wgConfig = WireGuardConfigFactory.buildSelectiveConfig(peerDefault, setOf(h.defaultTvPackage))
        val dnsServers = wgConfig.`interface`.dnsServers
        assertTrue(dnsServers.contains(InetAddress.getByName("1.1.1.1")))
        assertTrue(dnsServers.contains(InetAddress.getByName("9.9.9.9")))
        assertEquals(15, wgConfig.peers.first().persistentKeepalive.get())
        assertEquals(setOf(h.defaultTvPackage), wgConfig.`interface`.includedApplications)
        assertTrue(wgConfig.`interface`.excludedApplications.isEmpty())

        // Range 10..60 respeitado (ex.: 10 permitido, 5 -> 10, 90 -> 60)
        val cfg10 = WireGuardConfigFactory.buildSelectiveConfig(
            peerDefault.copy(persistentKeepaliveSeconds = 10),
            setOf(h.defaultTvPackage)
        )
        assertEquals(10, cfg10.peers.first().persistentKeepalive.get())

        val cfgMin = WireGuardConfigFactory.buildSelectiveConfig(
            peerDefault.copy(persistentKeepaliveSeconds = 5),
            setOf(h.defaultTvPackage)
        )
        assertEquals(10, cfgMin.peers.first().persistentKeepalive.get())

        val cfgMax = WireGuardConfigFactory.buildSelectiveConfig(
            peerDefault.copy(persistentKeepaliveSeconds = 90),
            setOf(h.defaultTvPackage)
        )
        assertEquals(60, cfgMax.peers.first().persistentKeepalive.get())

        // Round-trip IPC preserva dnsV4Secondary, keepalive e ON_TRAFFIC_STATS
        val cmd = VpnIpcCommand(
            type = VpnIpcCommandType.START_TUNNEL,
            peerConfig = peerDefault.copy(dnsV4Secondary = "8.8.8.8", persistentKeepaliveSeconds = 12),
            allowedPackages = setOf(h.defaultTvPackage)
        )
        val decodedCmd = SmartVpnIpcProtocol.decodeCommandFromMap(SmartVpnIpcProtocol.encodeCommandToMap(cmd))
        assertNotNull(decodedCmd)
        assertEquals("8.8.8.8", decodedCmd!!.peerConfig!!.dnsV4Secondary)
        assertEquals(12, decodedCmd.peerConfig!!.persistentKeepaliveSeconds)

        val statsEvent = VpnIpcEvent(
            type = VpnIpcEventType.ON_TRAFFIC_STATS,
            sessionId = "sess-p13",
            serverId = "vps-sp-01",
            allowedPackages = setOf(h.defaultTvPackage),
            rxBytes = 5_000_000L,
            txBytes = 400_000L,
            timestampEpochMs = 1_760_000_999_000L
        )
        assertEquals(statsEvent, SmartVpnIpcProtocol.decodeEventFromMap(SmartVpnIpcProtocol.encodeEventToMap(statsEvent)))
    }

    // =========================================================================
    // 5. [P0-1 / P0-3 / P0-4] WireGuardGoTunnelAdapter IPC Latch + Background Block + Unexpected Stop + Handshake
    // =========================================================================

    @Test
    fun wireGuardGoTunnelAdapter_handlesBackgroundStartBlocked_ipcConfirmationLatch_andPrepareException() {
        val h = SmartVpnTestHarness()
        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert)
        val policy = h.createSignedPolicy()
        val license = h.createValidLicense()
        val caps = DeviceCapabilities(apiLevel = 34, hasVpnService = true, supportsPerAppVpn = true)
        val clientKp = WireGuardKeyGenerator.generate()
        val serverKp = WireGuardKeyGenerator.generate()
        val peer = VpnPeerConfig(
            sessionId = "sess-ipc-latch",
            server = h.defaultServers().first().copy(publicKey = serverKp.publicKeyBase64),
            privateKeyBase64 = clientKp.privateKeyBase64,
            addressV4 = "10.90.1.30/32"
        )
        val dummyContext = ContextWrapper(null)

        // Caso A: dispatchCommandToVpnService retorna false (ForegroundServiceStartNotAllowedException API 31-35)
        val blockedAdapter = WireGuardGoTunnelAdapter(
            context = dummyContext,
            guard = h.guard,
            dispatchToVpnProcess = true,
            ipcCommandDispatcher = { _, _ -> false },
            vpnPrepareProvider = { Result.success(null) },
            ipcStartConfirmationTimeoutMs = 1_000L
        )
        val blockedResult = blockedAdapter.startSelectiveTunnel(
            peerConfig = peer,
            policy = policy,
            license = license,
            capabilities = caps,
            targetPackagesFilter = setOf(h.defaultTvPackage),
            nowEpochMs = h.clock.nowEpochMs()
        )
        assertTrue(blockedResult is TunnelStartResult.Failed)
        blockedResult as TunnelStartResult.Failed
        assertEquals("VPN_BACKGROUND_START_BLOCKED", blockedResult.reasonCode)
        assertTrue(blockedResult.message.contains("Modo Turbo"))
        assertFalse(blockedAdapter.isTunnelActive())

        // Caso B: VpnService.prepare lança exceção em ROM quebrada -> Failed seguro sem crash
        val prepareFailAdapter = WireGuardGoTunnelAdapter(
            context = dummyContext,
            guard = h.guard,
            dispatchToVpnProcess = true,
            ipcCommandDispatcher = { _, _ -> true },
            vpnPrepareProvider = { Result.failure(IllegalStateException("vpndialogs stub crash")) }
        )
        val prepareFail = prepareFailAdapter.startSelectiveTunnel(
            peerConfig = peer,
            policy = policy,
            license = license,
            capabilities = caps,
            targetPackagesFilter = setOf(h.defaultTvPackage),
            nowEpochMs = h.clock.nowEpochMs()
        )
        assertTrue(prepareFail is TunnelStartResult.Failed)
        assertEquals("VPN_PREPARE_EXCEPTION", (prepareFail as TunnelStartResult.Failed).reasonCode)

        // Caso C: confirmação IPC real via CountDownLatch (ON_TUNNEL_STARTED + ON_TRAFFIC_STATS)
        val bg = Executors.newSingleThreadScheduledExecutor()
        try {
            lateinit var liveAdapter: WireGuardGoTunnelAdapter
            liveAdapter = WireGuardGoTunnelAdapter(
                context = dummyContext,
                guard = h.guard,
                dispatchToVpnProcess = true,
                ipcCommandDispatcher = { _, cmd ->
                    if (cmd.type == VpnIpcCommandType.START_TUNNEL) {
                        bg.schedule({
                            liveAdapter.onRemoteIpcStateChanged(
                                active = true,
                                allowedPackages = setOf(h.defaultTvPackage),
                                rxBytes = 128L,
                                txBytes = 64L,
                                event = VpnIpcEvent(
                                    type = VpnIpcEventType.ON_TUNNEL_STARTED,
                                    sessionId = peer.sessionId,
                                    serverId = peer.server.id,
                                    allowedPackages = setOf(h.defaultTvPackage),
                                    rxBytes = 128L,
                                    txBytes = 64L
                                )
                            )
                        }, 40L, TimeUnit.MILLISECONDS)
                    }
                    true
                },
                vpnPrepareProvider = { Result.success(null) },
                ipcStartConfirmationTimeoutMs = 2_000L
            )
            val started = liveAdapter.startSelectiveTunnel(
                peerConfig = peer,
                policy = policy,
                license = license,
                capabilities = caps,
                targetPackagesFilter = setOf(h.defaultTvPackage),
                nowEpochMs = h.clock.nowEpochMs()
            )
            assertTrue(started is TunnelStartResult.Started)
            assertTrue(liveAdapter.isTunnelActive())
            assertEquals(setOf(h.defaultTvPackage), liveAdapter.getActiveAllowedPackages())

            // ON_TRAFFIC_STATS periódico atualiza rx/tx sem alterar estado ativo
            liveAdapter.onRemoteIpcStateChanged(
                active = true,
                allowedPackages = setOf(h.defaultTvPackage),
                rxBytes = 4_500_000L,
                txBytes = 320_000L,
                event = VpnIpcEvent(
                    type = VpnIpcEventType.ON_TRAFFIC_STATS,
                    sessionId = peer.sessionId,
                    rxBytes = 4_500_000L,
                    txBytes = 320_000L
                )
            )
            assertEquals(4_500_000L, liveAdapter.getTrafficStats().rxBytes)
            assertEquals(320_000L, liveAdapter.getTrafficStats().txBytes)

            // Caso D: ON_TUNNEL_FAILED (WG_HANDSHAKE_TIMEOUT) desbloqueia latch retornando Failed real
            lateinit var failAdapter: WireGuardGoTunnelAdapter
            failAdapter = WireGuardGoTunnelAdapter(
                context = dummyContext,
                guard = h.guard,
                dispatchToVpnProcess = true,
                ipcCommandDispatcher = { _, cmd ->
                    if (cmd.type == VpnIpcCommandType.START_TUNNEL) {
                        bg.schedule({
                            failAdapter.onRemoteIpcStateChanged(
                                active = false,
                                allowedPackages = emptySet(),
                                event = VpnIpcEvent(
                                    type = VpnIpcEventType.ON_TUNNEL_FAILED,
                                    sessionId = peer.sessionId,
                                    errorCode = "WG_HANDSHAKE_TIMEOUT",
                                    detail = "Handshake não confirmado em 5s"
                                )
                            )
                        }, 30L, TimeUnit.MILLISECONDS)
                    }
                    true
                },
                vpnPrepareProvider = { Result.success(null) },
                ipcStartConfirmationTimeoutMs = 2_000L
            )
            val handshakeFail = failAdapter.startSelectiveTunnel(
                peerConfig = peer,
                policy = policy,
                license = license,
                capabilities = caps,
                targetPackagesFilter = setOf(h.defaultTvPackage),
                nowEpochMs = h.clock.nowEpochMs()
            )
            assertTrue(handshakeFail is TunnelStartResult.Failed)
            assertEquals("WG_HANDSHAKE_TIMEOUT", (handshakeFail as TunnelStartResult.Failed).reasonCode)
            assertFalse(failAdapter.isTunnelActive())

            // Caso E: Timeout do CountDownLatch envia STOP_TUNNEL preventivo e retorna VPN_IPC_START_TIMEOUT
            val sentCommands = mutableListOf<VpnIpcCommandType>()
            val timeoutAdapter = WireGuardGoTunnelAdapter(
                context = dummyContext,
                guard = h.guard,
                dispatchToVpnProcess = true,
                ipcCommandDispatcher = { _, cmd ->
                    sentCommands += cmd.type
                    true
                },
                vpnPrepareProvider = { Result.success(null) },
                ipcStartConfirmationTimeoutMs = 80L
            )
            val timedOut = timeoutAdapter.startSelectiveTunnel(
                peerConfig = peer,
                policy = policy,
                license = license,
                capabilities = caps,
                targetPackagesFilter = setOf(h.defaultTvPackage),
                nowEpochMs = h.clock.nowEpochMs()
            )
            assertTrue(timedOut is TunnelStartResult.Failed)
            assertEquals("VPN_IPC_START_TIMEOUT", (timedOut as TunnelStartResult.Failed).reasonCode)
            assertEquals(listOf(VpnIpcCommandType.START_TUNNEL, VpnIpcCommandType.STOP_TUNNEL), sentCommands)
        } finally {
            bg.shutdownNow()
        }
    }

    @Test
    fun ipcEventDispatcher_unexpectedOnTunnelStoppedWhileVpnActive_exitsVpnActiveAndEndsSession() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(h.tunnelAdapter.isTunnelActive())

        val dispatcher = VpnIpcEventDispatcher(engine = h.engine)
        val handled = dispatcher.dispatch(
            VpnIpcEvent(
                type = VpnIpcEventType.ON_TUNNEL_STOPPED,
                reason = VpnEndReason.MANUAL_STOP,
                detail = "UNEXPECTED_BACKEND_DOWN"
            )
        )

        assertTrue(handled)
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertTrue(h.coordinator.endedSessions.isNotEmpty())
        assertEquals(VpnEndReason.MANUAL_STOP, h.coordinator.endedSessions.last().endReason)
        assertEquals(setOf(h.defaultTvPackage), h.coordinator.endedSessions.last().allowedPackages)
    }

    @Test
    fun handshakePollingLoop_confirmsOnHandshakeAndTimesOutAfter5Seconds() {
        assertEquals(5_000L, NewLauncherVpnService.HANDSHAKE_TIMEOUT_MS)
        assertEquals(250L, NewLauncherVpnService.HANDSHAKE_POLL_INTERVAL_MS)
        assertEquals(4_500L, NewLauncherVpnService.NETWORK_LOST_DEBOUNCE_MS)
        assertEquals(30_000L, NewLauncherVpnService.TRAFFIC_STATS_BROADCAST_INTERVAL_MS)

        // Sucesso na 3ª checagem (T=500ms)
        var virtualNowMs = 0L
        var attempts = 0
        val ok = NewLauncherVpnService.awaitHandshakeConfirmation(
            timeoutMs = 5_000L,
            pollIntervalMs = 250L,
            sleepFn = { ms -> virtualNowMs += ms },
            nowMsProvider = { virtualNowMs },
            checkHandshakeConfirmed = {
                attempts += 1
                attempts >= 3
            }
        )
        assertTrue(ok)
        assertEquals(3, attempts)
        assertEquals(500L, virtualNowMs)

        // Timeout após 5.000ms sem handshake
        virtualNowMs = 0L
        var timeoutAttempts = 0
        val failed = NewLauncherVpnService.awaitHandshakeConfirmation(
            timeoutMs = 5_000L,
            pollIntervalMs = 250L,
            sleepFn = { ms -> virtualNowMs += ms },
            nowMsProvider = { virtualNowMs },
            checkHandshakeConfirmed = {
                timeoutAttempts += 1
                false
            }
        )
        assertFalse(failed)
        assertEquals(5_000L, virtualNowMs)
        assertTrue(timeoutAttempts >= 20)
    }

    // =========================================================================
    // 6. [P1-1] AndroidThirdPartyVpnDetector: sem falso positivo pós-LMK em 1 GB RAM
    // =========================================================================

    @Test
    fun androidThirdPartyVpnDetector_doesNotFalsePositiveWhenOwnVpnProcessSurvivesLmk() {
        val dummyContext = ContextWrapper(null)

        // Cenário 1: LMK matou :app (ownTunnelActive=false), mas :vpn continua ativo e VpnService.prepare == null
        val detectorAfterLmk = AndroidThirdPartyVpnDetector(
            context = dummyContext,
            activeVpnTransportProvider = { true },
            vpnPrepareProvider = { Result.success(null) },
            ownVpnProcessActiveProvider = { true }
        )
        val afterLmkStatus = detectorAfterLmk.detect(ownTunnelActive = false)
        assertFalse("Não deve acusar falso THIRD_PARTY_VPN_ACTIVE quando :vpn próprio detém o túnel!", afterLmkStatus.isActive)

        // Cenário 2: Outra VPN real assumiu (VpnService.prepare != null) -> DEVE detectar conflito!
        val detectorRealThirdParty = AndroidThirdPartyVpnDetector(
            context = dummyContext,
            activeVpnTransportProvider = { true },
            vpnPrepareProvider = { Result.success(Intent("com.android.vpndialogs.CONFIRM")) },
            ownVpnProcessActiveProvider = { true }
        )
        val thirdPartyStatus = detectorRealThirdParty.detect(ownTunnelActive = false)
        assertTrue(thirdPartyStatus.isActive)
        assertEquals("external_owner_vpn", thirdPartyStatus.detectedPackageOrSource)

        // Cenário 3: Preempção enquanto túnel estava ativo -> detecta external_owner_vpn_preempted
        val preempted = detectorRealThirdParty.detect(ownTunnelActive = true)
        assertTrue(preempted.isActive)
        assertEquals("external_owner_vpn_preempted", preempted.detectedPackageOrSource)

        // Cenário 4: TRANSPORT_VPN ativo sem processo :vpn próprio -> detecta conflito
        val detectorOrphanExternal = AndroidThirdPartyVpnDetector(
            context = dummyContext,
            activeVpnTransportProvider = { true },
            vpnPrepareProvider = { Result.success(null) },
            ownVpnProcessActiveProvider = { false }
        )
        assertTrue(detectorOrphanExternal.detect(ownTunnelActive = false).isActive)
    }

    // =========================================================================
    // 7. [P1-2] AndroidPackageInspector: rotação de chave APK v3 + fallback seguro
    // =========================================================================

    @Test
    fun androidPackageInspector_supportsApkV3KeyRotationAndNullHistoryFallback() {
        val oldKeyBytes = "legacy-v2-signing-key-cert".toByteArray()
        val rotatedNewKeyBytes = "rotated-v3-current-signing-key-cert".toByteArray()
        val expectedOldHash = AndroidPackageInspector.sha256Hex(oldKeyBytes)
        val expectedNewHash = AndroidPackageInspector.sha256Hex(rotatedNewKeyBytes)

        // Rotação APK v3: signingCertificateHistory = [antiga, nova] -> primária DEVE ser a mais recente (lastOrNull!)
        val rotated = AndroidPackageInspector.extractSigningCertificates(
            apkContentsSigners = listOf(rotatedNewKeyBytes),
            signingCertificateHistory = listOf(oldKeyBytes, rotatedNewKeyBytes),
            hasMultipleSigners = false
        )
        assertEquals(expectedNewHash, rotated.primarySha256)
        assertTrue(expectedNewHash in rotated.allValidSha256)
        assertTrue(expectedOldHash in rotated.allValidSha256)

        // Fallback seguro quando signingCertificateHistory == null (ROMs API 28-30)
        val nullHistoryFallback = AndroidPackageInspector.extractSigningCertificates(
            apkContentsSigners = listOf(rotatedNewKeyBytes),
            signingCertificateHistory = null,
            hasMultipleSigners = false
        )
        assertEquals(expectedNewHash, nullHistoryFallback.primarySha256)
        assertEquals(setOf(expectedNewHash), nullHistoryFallback.allValidSha256)

        // SelectiveVpnGuard (Guardião 3) aceita chave presente no conjunto de signers válidos e bloqueia chave falsificada
        val h = SmartVpnTestHarness()
        val multiCertInspector = object : PackageInspector {
            override fun isPackageInstalled(packageName: String): Boolean = packageName == h.defaultTvPackage
            override fun getSigningCertificateSha256(packageName: String): String = expectedNewHash
            override fun getSigningCertificatesSha256(packageName: String): Set<String> = setOf(expectedNewHash, expectedOldHash)
            override fun getSharedUserId(packageName: String): String? = null
            override fun getPackagesSharingUserId(packageName: String): Set<String> = setOf(packageName)
        }
        val guard = SelectiveVpnGuard(multiCertInspector, h.policyVerifier)
        val caps = DeviceCapabilities(apiLevel = 30, hasVpnService = true, supportsPerAppVpn = true)

        // Política assinada com a chave v3 nova -> aprovada!
        val policyWithNewKey = h.createSignedPolicy(
            apps = listOf(AuthorizedTvApp(h.defaultTvPackage, expectedNewHash, vpnAuthorized = true))
        )
        val evalNew = guard.evaluatePreConditions(
            policy = policyWithNewKey,
            license = h.createValidLicense(),
            capabilities = caps,
            nowEpochMs = h.clock.nowEpochMs()
        )
        assertTrue(evalNew is GuardEvaluationResult.Approved)

        // Política com chave da linhagem antiga ainda aceita durante janela de transição -> aprovada!
        val policyWithOldKey = h.createSignedPolicy(
            apps = listOf(AuthorizedTvApp(h.defaultTvPackage, expectedOldHash, vpnAuthorized = true))
        )
        val evalOld = guard.evaluatePreConditions(
            policy = policyWithOldKey,
            license = h.createValidLicense(),
            capabilities = caps,
            nowEpochMs = h.clock.nowEpochMs()
        )
        assertTrue(evalOld is GuardEvaluationResult.Approved)

        // Política com certificado de terceiro não presente nos signers -> BLOQUEADA!
        val policyWithSpoofedKey = h.createSignedPolicy(
            apps = listOf(AuthorizedTvApp(h.defaultTvPackage, "0000111122223333444455556666777788889999AAAABBBBCCCCDDDDEEEEFFFF", vpnAuthorized = true))
        )
        val evalSpoofed = guard.evaluatePreConditions(
            policy = policyWithSpoofedKey,
            license = h.createValidLicense(),
            capabilities = caps,
            nowEpochMs = h.clock.nowEpochMs()
        )
        assertTrue(evalSpoofed is GuardEvaluationResult.Denied)
        assertEquals("SIGNING_CERTIFICATE_MISMATCH", (evalSpoofed as GuardEvaluationResult.Denied).violations.first().code)
    }

    // =========================================================================
    // 8. [P1-4] SocketHttpNetworkProbe: multi-endpoint Fire TV + HEAD -> GET Range fallback
    // =========================================================================

    @Test
    fun socketHttpNetworkProbe_supportsMultiEndpointFallbackAndHeadToGetRangeFallback() {
        assertEquals(
            listOf(
                "https://connectivitycheck.gstatic.com/generate_204",
                "https://1.1.1.1/cdn-cgi/trace",
                "https://nossacidade.site/api/v1/health"
            ),
            SocketHttpNetworkProbe.DEFAULT_GENERAL_INTERNET_URLS
        )

        // Fire TV sem GMS: gstatic falha, mas 1.1.1.1 responde -> checkGeneralInternet() == true!
        val attemptedUrls = mutableListOf<String>()
        val fireTvProbe = SocketHttpNetworkProbe(
            httpExecutor = { url, _, _ ->
                attemptedUrls += url
                if (url.contains("1.1.1.1")) {
                    EndpointProbeOutcome(reachable = true, httpStatusCode = 200, latencyMs = 18L)
                } else {
                    EndpointProbeOutcome(reachable = false, timeoutOrReset = true, errorCode = "SOCKET_TIMEOUT")
                }
            }
        )
        assertTrue(fireTvProbe.checkGeneralInternet())
        assertEquals(2, attemptedUrls.size)
        assertTrue(attemptedUrls[0].contains("connectivitycheck.gstatic.com"))
        assertTrue(attemptedUrls[1].contains("1.1.1.1/cdn-cgi/trace"))

        // Fallback até o 3º endpoint (nossacidade.site/api/v1/health)
        val thirdEndpointProbe = SocketHttpNetworkProbe(
            httpExecutor = { url, _, _ ->
                if (url.contains("nossacidade.site")) {
                    EndpointProbeOutcome(reachable = true, httpStatusCode = 200, latencyMs = 25L)
                } else {
                    EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
                }
            }
        )
        assertTrue(thirdEndpointProbe.checkGeneralInternet())

        // Todos os 3 falham -> false (offline real)
        val offlineProbe = SocketHttpNetworkProbe(
            httpExecutor = { _, _, _ -> EndpointProbeOutcome(reachable = false, timeoutOrReset = true) }
        )
        assertFalse(offlineProbe.checkGeneralInternet())

        // Fallback HEAD -> GET (Range: bytes=0-0) em HTTP 405 e HTTP 403
        val calls = mutableListOf<Triple<String, String, String?>>()
        val head405Probe = SocketHttpNetworkProbe(
            httpExecutor = { url, method, range ->
                calls += Triple(url, method, range)
                if (method == "HEAD") {
                    EndpointProbeOutcome(reachable = false, httpStatusCode = 405, errorCode = "HTTP_405")
                } else {
                    EndpointProbeOutcome(reachable = true, httpStatusCode = 206, latencyMs = 30L)
                }
            }
        )
        val outcome405 = head405Probe.probeDirectTvEndpoints(listOf("https://tv-portal.example/stream"))
        assertTrue(outcome405.reachable)
        assertEquals(206, outcome405.httpStatusCode)
        assertEquals(2, calls.size)
        assertEquals("HEAD", calls[0].second)
        assertNull(calls[0].third)
        assertEquals("GET", calls[1].second)
        assertEquals("bytes=0-0", calls[1].third)

        // HTTP 403 genuíno em HEAD e GET -> permanece AUTH_FAILURE (reachable=false, 403)
        val real403Probe = SocketHttpNetworkProbe(
            httpExecutor = { _, _, _ ->
                EndpointProbeOutcome(reachable = false, httpStatusCode = 403, errorCode = "HTTP_403")
            }
        )
        val diag403 = ExternalAppDiagnosticProbe(
            object : com.newlauncher.smartvpn.player.NetworkProbe by real403Probe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
            }
        ).diagnoseDirectRoute(listOf("https://tv-portal.example/auth"), 1_000L)
        assertEquals(com.newlauncher.smartvpn.model.DiagnosticCategory.AUTH_FAILURE, diag403.category)
    }

    // =========================================================================
    // 9. [P2-1] GoRuntimeTuner: tuning adaptativo por RAM
    // =========================================================================

    @Test
    fun goRuntimeTuner_selectsAdaptiveProfilesForLowAndHighRamBoxes() {
        val box1Gb = GoRuntimeTuner.selectProfileForRamBytes(1_073_741_824L) // 1 GB
        assertEquals("40", box1Gb.gogc)
        assertEquals("20MiB", box1Gb.goMemLimit)

        val box1_5Gb = GoRuntimeTuner.selectProfileForRamBytes(GoRuntimeTuner.LOW_RAM_THRESHOLD_BYTES) // 1.5 GB
        assertEquals("40", box1_5Gb.gogc)
        assertEquals("20MiB", box1_5Gb.goMemLimit)

        val box2Gb = GoRuntimeTuner.selectProfileForRamBytes(GoRuntimeTuner.HIGH_RAM_THRESHOLD_BYTES) // 2 GB
        assertEquals("80", box2Gb.gogc)
        assertEquals("48MiB", box2Gb.goMemLimit)

        val box4Gb = GoRuntimeTuner.selectProfileForRamBytes(4_294_967_296L) // 4 GB
        assertEquals("80", box4Gb.gogc)
        assertEquals("48MiB", box4Gb.goMemLimit)

        // Verifica aplicação sem poluir estado singleton para outros testes
        GoRuntimeTuner.resetForTesting()
        try {
            val applied = GoRuntimeTuner.applyAdaptiveTuningForRamBytes(2_147_483_648L)
            assertEquals("80", applied.gogc)
            assertEquals("48MiB", applied.goMemLimit)
            assertEquals("80", GoRuntimeTuner.appliedGogc)
            assertEquals("48MiB", GoRuntimeTuner.appliedGoMemLimit)
        } finally {
            GoRuntimeTuner.resetForTesting()
        }
    }
}
