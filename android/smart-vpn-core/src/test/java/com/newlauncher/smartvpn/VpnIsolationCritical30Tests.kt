package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.PlayerEventType
import com.newlauncher.smartvpn.player.PlayerIntegrationContract
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * OS 30 TESTES CRÍTICOS DE ISOLAMENTO DA VPN (Seção 28 — NewLauncher v2.0).
 *
 * Prova matemática e determinística de 0 bytes de aplicativos não autorizados no túnel VPN
 * e 0 chamadas a `addDisallowedApplication` em TODOS os 30 cenários (T01 a T30).
 */
class VpnIsolationCritical30Tests {

    private fun assertZeroUnauthorizedTunnelTraffic(
        harness: SmartVpnTestHarness,
        authorizedPackages: Set<String> = setOf(harness.defaultTvPackage)
    ) {
        harness.trafficCounter.simulateBackgroundAndProtectedAppsTraffic()
        assertEquals(
            "ERRO CRÍTICO: Tráfego de aplicativo não autorizado vazou para o túnel VPN!",
            0L,
            harness.trafficCounter.vpnBytesForUnauthorizedApps(authorizedPackages)
        )
        assertEquals(
            "ERRO CRÍTICO: addDisallowedApplication jamais pode ser usado como isolamento principal!",
            0,
            harness.gateway.disallowedCallsCount
        )
    }

    // T01: App de TV funcionando normalmente na rota direta -> VPN permanece desligada
    @Test
    fun T01_tvAppDirectOk_vpnStaysOff() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        val state = h.engine.onTvAppOpened(h.defaultTvPackage)
        h.trafficCounter.recordPacket(h.defaultTvPackage, 5_000_000L)

        assertEquals(SmartConnectionState.DIRECT_OK, state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertEquals(0L, h.trafficCounter.totalVpnBytes())
        assertEquals(5_000_000L, h.trafficCounter.directBytesFor(h.defaultTvPackage))
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T02: Falha específica de rota direta no app TV -> VPN seletiva ativa APENAS para o app TV
    @Test
    fun T02_tvAppDirectRouteFailure_activatesSelectiveVpnOnlyForTvApp() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        h.triggerEligibleRouteFailureAndActivateVpn()
        h.trafficCounter.recordPacket(h.defaultTvPackage, 4_000_000L)

        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals(setOf(h.defaultTvPackage), h.gateway.getActiveTunnelAllowedPackages())
        assertEquals(4_000_000L, h.trafficCounter.vpnBytesFor(h.defaultTvPackage))
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T03: Netflix rodando com VPN ativa para o app TV -> 0 bytes da Netflix no túnel
    @Test
    fun T03_netflixTrafficNeverEntersTunnelEvenWhenVpnActive() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        h.engine.onNonAuthorizedAppOpened("com.netflix.mediaclient")
        h.trafficCounter.recordPacket("com.netflix.mediaclient", 10_000_000L)
        h.trafficCounter.recordPacket("com.netflix.ninja", 8_000_000L)

        assertEquals(0L, h.trafficCounter.vpnBytesFor("com.netflix.mediaclient"))
        assertEquals(0L, h.trafficCounter.vpnBytesFor("com.netflix.ninja"))
        assertEquals(10_000_000L, h.trafficCounter.directBytesFor("com.netflix.mediaclient"))
        assertEquals(8_000_000L, h.trafficCounter.directBytesFor("com.netflix.ninja"))
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T04: Amazon Prime Video rodando com VPN ativa -> 0 bytes no túnel
    @Test
    fun T04_primeVideoTrafficNeverEntersTunnelEvenWhenVpnActive() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        h.engine.onNonAuthorizedAppOpened("com.amazon.avod.thirdpartyclient")
        h.trafficCounter.recordPacket("com.amazon.avod.thirdpartyclient", 9_000_000L)
        h.trafficCounter.recordPacket("com.amazon.amazonvideo.livingroom", 7_000_000L)

        assertEquals(0L, h.trafficCounter.vpnBytesFor("com.amazon.avod.thirdpartyclient"))
        assertEquals(0L, h.trafficCounter.vpnBytesFor("com.amazon.amazonvideo.livingroom"))
        assertEquals(9_000_000L, h.trafficCounter.directBytesFor("com.amazon.avod.thirdpartyclient"))
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T05: YouTube, YouTube TV, YouTube Kids e SmartTube -> 0 bytes no túnel
    @Test
    fun T05_youtubeAndKidsAndSmartTubeNeverEnterTunnel() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        val videoApps = listOf(
            "com.google.android.youtube",
            "com.google.android.youtube.tv",
            "com.google.android.youtube.tvkids",
            "com.google.android.apps.youtube.kids",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta"
        )
        videoApps.forEach { pkg ->
            h.engine.onNonAuthorizedAppOpened(pkg)
            h.trafficCounter.recordPacket(pkg, 6_000_000L)
            assertEquals("Pacote $pkg não pode entrar no túnel!", 0L, h.trafficCounter.vpnBytesFor(pkg))
            assertEquals(6_000_000L, h.trafficCounter.directBytesFor(pkg))
        }
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T06: Disney+, Max, HBO, Globoplay e Spotify -> 0 bytes no túnel
    @Test
    fun T06_disneyMaxGloboplaySpotifyNeverEnterTunnel() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        val apps = listOf(
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.hbo.hbonow",
            "com.globo.globotv",
            "com.spotify.tv.android",
            "com.spotify.music"
        )
        apps.forEach { pkg ->
            h.trafficCounter.recordPacket(pkg, 3_000_000L)
            assertEquals(0L, h.trafficCounter.vpnBytesFor(pkg))
            assertEquals(3_000_000L, h.trafficCounter.directBytesFor(pkg))
        }
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T07: Navegadores, Play Store e Google Play Services -> 0 bytes no túnel
    @Test
    fun T07_browsersAndPlayStoreAndGmsNeverEnterTunnel() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        val apps = listOf(
            "com.android.chrome",
            "org.mozilla.firefox",
            "com.opera.browser",
            "acr.browser.barebones",
            "com.android.vending",
            "com.google.android.gms",
            "com.google.android.gsf"
        )
        apps.forEach { pkg ->
            h.trafficCounter.recordPacket(pkg, 2_000_000L)
            assertEquals(0L, h.trafficCounter.vpnBytesFor(pkg))
            assertEquals(2_000_000L, h.trafficCounter.directBytesFor(pkg))
        }
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T08: Sistema Android e prefixos proibidos (com.android., com.google.android., android.) -> 0 bytes
    @Test
    fun T08_androidSystemAndSystemPrefixesNeverEnterTunnel() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        val systemPackages = listOf(
            "android",
            "android.ext.services",
            "com.android.systemui",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.providers.downloads",
            "com.google.android.webview",
            "com.google.android.custom.internal"
        )
        systemPackages.forEach { pkg ->
            assertTrue("Pacote do sistema $pkg deve ser protegido!", ProtectedAppsPolicy.isProtected(pkg))
            h.trafficCounter.recordPacket(pkg, 1_500_000L)
            assertEquals(0L, h.trafficCounter.vpnBytesFor(pkg))
        }
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T09: Próprio NewLauncher, updates de APK, banners e chamadas de API -> 0 bytes no túnel
    @Test
    fun T09_newLauncherAppUpdatesBannersAndApiNeverEnterTunnel() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()

        val launcherAndInfraPackages = listOf(
            "com.newlauncher.tv",
            "com.newlauncher.tv.debug",
            "com.newlauncher.updater",
            "com.newlauncher.banners",
            "com.tvguard.launcher",
            "com.tvguard.vpn"
        )
        launcherAndInfraPackages.forEach { pkg ->
            assertTrue(ProtectedAppsPolicy.isProtected(pkg))
            h.trafficCounter.recordPacket(pkg, 12_000_000L)
            assertEquals(0L, h.trafficCounter.vpnBytesFor(pkg))
        }
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T10: Política tentando incluir app protegido (Netflix/YouTube/Prime) -> Guardião 6 bloqueia + gera security_event
    @Test
    fun T10_protectedAppInPolicyRejectedByGuard() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.packageInspector.install("com.netflix.mediaclient", h.defaultTvCert)

        val poisonedPolicy = h.createSignedPolicy(
            apps = listOf(
                AuthorizedTvApp(
                    packageName = "com.netflix.mediaclient",
                    expectedCertSha256 = h.defaultTvCert,
                    vpnAuthorized = true
                ),
                AuthorizedTvApp(
                    packageName = h.defaultTvPackage,
                    expectedCertSha256 = h.defaultTvCert,
                    vpnAuthorized = true,
                    diagnosticEndpoints = listOf("https://tv-edge.commercial.internal/health")
                )
            )
        )
        h.engine.updatePolicy(poisonedPolicy)
        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "PROTECTED_APP_VPN_ATTEMPT" })
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T11: Nenhum app de TV autorizado na política -> Guardião 1 bloqueia, establish() nunca chamado
    @Test
    fun T11_noAuthorizedTvApp_vpnNeverEstablished() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.engine.updatePolicy(h.createSignedPolicy(apps = emptyList()))

        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
        h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T12: App TV autorizado não está instalado -> Guardião 2 bloqueia, establish() nunca chamado
    @Test
    fun T12_authorizedTvAppNotInstalled_vpnNeverEstablished() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.packageInspector.uninstall(h.defaultTvPackage)

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T13: Certificado SHA-256 divergente (APK adulterado/clonado) -> Guardião 3 bloqueia
    @Test
    fun T13_signingCertificateMismatch_vpnBlocked() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        // Reinstala com assinatura diferente da política
        h.packageInspector.install(
            h.defaultTvPackage,
            "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF"
        )

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "SIGNING_CERTIFICATE_MISMATCH" })
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T14: Licença suspensa, expirada ou revogada -> bloqueia ativação E encerra túnel já ativo
    @Test
    fun T14_licenseSuspendedExpiredOrRevoked_blocksAndStopsVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // 1) Bloqueia se já estiver suspensa antes de conectar
        h.engine.updateLicense(h.createValidLicense(status = LicenseStatus.SUSPENDED))
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertEquals(0, h.gateway.establishCallsCount)

        // 2) Reativa licença, conecta VPN seletiva, depois revoga -> teardown imediato!
        h.engine.updateLicense(h.createValidLicense(status = LicenseStatus.ACTIVE))
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        h.engine.updateLicense(h.createValidLicense(status = LicenseStatus.REVOKED))
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.LICENSE_REVOKED, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T15: Assinatura HMAC da política inválida ou política expirada -> Guardião 5 bloqueia e derruba VPN ativa
    @Test
    fun T15_invalidOrExpiredPolicySignature_blocksVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Assinatura adulterada
        val tampered = h.createSignedPolicy().copy(policySignature = "deadbeef0000")
        h.engine.updatePolicy(tampered)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "INVALID_VPN_POLICY_SIGNATURE" })

        // Política válida -> ativa -> depois política expirada recebida -> encerra imediatamente
        h.engine.updatePolicy(h.createSignedPolicy())
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        val expiredPolicy = h.createSignedPolicy(validDurationMs = -1_000L)
        h.engine.updatePolicy(expiredPolicy)
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T16: addAllowedApplication falha para todos os pacotes (lista vazia) -> ABORTA sem establish(), ZERO fallback global!
    @Test
    fun T16_emptyAddAllowedApplication_neverFallsBackToGlobalVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.gateway.failAddAllowedForAll = true

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.UNSUPPORTED_DEVICE, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals("establish() JAMAIS pode ser chamado com allowlist vazia!", 0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "VPN_ALLOWLIST_EMPTY_ABORTED" })
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T17: Firmware sem suporte a isolamento por aplicativo -> UNSUPPORTED_DEVICE, sem fallback global
    @Test
    fun T17_unsupportedFirmwarePerAppVpn_marksUnsupportedAndNoGlobalFallback() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.engine.updateCapabilities(
            DeviceCapabilities(apiLevel = 21, hasVpnService = true, supportsPerAppVpn = false)
        )

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.UNSUPPORTED_DEVICE, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T18: App TV compartilha sharedUserId com outro pacote não autorizado -> Guardião 8 bloqueia vazamento
    @Test
    fun T18_sharedUserIdLeakDetected_blocksVpnActivation() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        // Instala app TV e outro pacote não autorizado sob o mesmo sharedUserId
        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert, sharedUserId = "com.shared.media.uid")
        h.packageInspector.install("com.untrusted.companion", "111122223333", sharedUserId = "com.shared.media.uid")

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.UNSUPPORTED_DEVICE, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "SHARED_UID_LEAK_BLOCKED" })
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T19: Outra VPN do proprietário já está ativa -> NUNCA substitui silenciosamente
    @Test
    fun T19_ownerThirdPartyVpnActive_neverSilentlyReplaced() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.gateway.anotherVpnActive = true
        h.gateway.anotherVpnPackage = "com.wireguard.android"

        h.triggerEligibleRouteFailureAndActivateVpn()

        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.coordinator.securityEvents.any { it.eventType == "THIRD_PARTY_VPN_CONFLICT_AVOIDED" })
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T20: Dispositivo sem internet (offline) -> não liga VPN; se estava ligada e internet cai, desliga limpo
    @Test
    fun T20_deviceOffline_vpnStaysOffAndStopsIfActive() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.generalInternetOk = false

        val s1 = h.engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, s1)
        assertEquals(0, h.gateway.establishCallsCount)

        // Volta internet, ativa VPN por falha de rota, depois perde rede -> encerra imediatamente
        h.networkProbe.generalInternetOk = true
        h.engine.onNetworkRestored()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        val s2 = h.engine.onNetworkLost()
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, s2)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.NETWORK_LOST, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T21: Falha específica de DNS -> DNS_FAILURE, NÃO ativa VPN
    @Test
    fun T21_dnsFailure_doesNotActivateVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = false

        val state = h.engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.DNS_FAILURE, state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T22: Erro de autenticação/conta (Modalidade A AUTH_ERROR e HTTP 401/403) -> AUTHENTICATION_FAILURE, sem VPN
    @Test
    fun T22_authenticationFailure_doesNotActivateVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Modalidade B: HTTP 401
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = false, httpStatusCode = 401)
        assertEquals(SmartConnectionState.AUTHENTICATION_FAILURE, h.engine.onTvAppOpened(h.defaultTvPackage))
        assertEquals(0, h.gateway.establishCallsCount)

        // Modalidade A: player autenticado reporta AUTH_ERROR
        val authSignal = PlayerIntegrationContract.createSignedSignal(
            packageName = h.defaultTvPackage,
            eventType = PlayerEventType.AUTH_ERROR,
            timestampEpochMs = h.clock.nowEpochMs(),
            streamSessionId = "stream-1",
            nonce = "nonce-auth-1",
            sharedSecret = h.playerSecret,
            errorCode = "SUBSCRIPTION_EXPIRED"
        )
        assertEquals(SmartConnectionState.AUTHENTICATION_FAILURE, h.engine.onPlayerSignal(authSignal))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T23: Servidor de TV fora do ar globalmente -> se VPN tentar validar e falhar, desliga e marca unnecessary=true
    @Test
    fun T23_tvServerOutage_vpnValidationFailsAndRollsBackCleanly() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
        // Mesmo via VPN saudável, servidor do serviço de TV está fora do ar (HTTP 503)
        h.networkProbe.vpnValidationOutcome = EndpointProbeOutcome(
            reachable = false,
            httpStatusCode = 503,
            serverGlobalOutageSuspected = true,
            errorCode = "HTTP_503_TV_OUTAGE"
        )

        h.engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(2_000L)
        val finalState = h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)

        assertEquals(SmartConnectionState.SERVICE_UNAVAILABLE, finalState)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertTrue(h.coordinator.endedSessions.isNotEmpty())
        assertTrue(h.coordinator.endedSessions.last().unnecessaryActivationFlag)
        assertEquals(VpnEndReason.VALIDATION_FAILED, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T24: VPS VPN indisponível / falha de handshake -> VPN_FAILED com backoff exponencial, limite e sem fallback global
    @Test
    fun T24_vpnServerUnavailable_entersVpnFailedWithBackoffAndNoGlobalFallback() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.healthyServerIds.clear() // Todas VPS fora
        h.engine.updateAvailableServers(
            h.defaultServers().map { it.copy(healthStatus = VpnServerHealth.OVERLOADED) }
        )

        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = false, timeoutOrReset = true)
        h.engine.onTvAppOpened(h.defaultTvPackage)
        h.clock.advanceBy(2_000L)
        val s1 = h.engine.evaluateExternalTvAppHealth(h.defaultTvPackage, forceProbe = true)

        assertEquals(SmartConnectionState.VPN_FAILED, s1)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertEquals(1, h.engine.currentReconnectAttempts)
        assertTrue(h.engine.currentBackoffUntilEpochMs > h.clock.nowEpochMs())
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T25: Revogação da permissão de VPN pelo usuário/sistema durante VPN_ACTIVE -> teardown limpo imediato
    @Test
    fun T25_vpnPermissionRevoked_immediateCleanTeardown() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        h.vpnPermissionGranted = false
        val state = h.engine.onVpnPermissionRevoked()

        assertEquals(SmartConnectionState.VPN_PERMISSION_REQUIRED, state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.PERMISSION_REVOKED, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T26: Desinstalação ou substituição do APK do app TV com VPN ativa -> invalida e encerra imediatamente
    @Test
    fun T26_tvAppUninstalledOrReplaced_invalidatesAndStopsVpnImmediately() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        // Caso A: substituição do APK (troca de assinatura)
        h.packageInspector.install(h.defaultTvPackage, "9999888877776666")
        val afterReplace = h.engine.onPackageReplaced(h.defaultTvPackage)
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, afterReplace)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.APK_REPLACED, h.coordinator.endedSessions.last().endReason)

        // Caso B: restaura APK válido, reativa, depois desinstala completamente
        h.packageInspector.install(h.defaultTvPackage, h.defaultTvCert)
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        h.packageInspector.uninstall(h.defaultTvPackage)
        val afterUninstall = h.engine.onPackageRemoved(h.defaultTvPackage)
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, afterUninstall)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.APK_UNINSTALLED, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T27: Fechamento do app TV ou timeout de inatividade -> encerra VPN automaticamente
    @Test
    fun T27_tvAppClosedOrInactivityTimeout_stopsVpnAutomatically() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        // Fechamento explícito do app TV
        val afterClose = h.engine.onTvAppClosed(h.defaultTvPackage)
        assertEquals(SmartConnectionState.DIRECT_OK, afterClose)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.TV_APP_CLOSED, h.coordinator.endedSessions.last().endReason)

        // Timeout de inatividade
        h.clock.advanceBy(5_000L)
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        h.clock.advanceBy(130_000L) // > inactivityShutdownMs (120s)
        val afterIdle = h.engine.checkInactivityTimeout()
        assertEquals(SmartConnectionState.DIRECT_OK, afterIdle)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.INACTIVITY_TIMEOUT, h.coordinator.endedSessions.last().endReason)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T28: Desativação Automática Segura (Seção 8) -> rota direta recupera, aguarda momento seguro, desconecta e confirma!
    @Test
    fun T28_directRouteRecovery_safeDisconnectOnlyAtSafeMoment() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.triggerEligibleRouteFailureAndActivateVpn()
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.state)

        // Player Modalidade A informa reprodução ativa (NÃO é momento seguro para cortar)
        val playingSignal = PlayerIntegrationContract.createSignedSignal(
            packageName = h.defaultTvPackage,
            eventType = PlayerEventType.PLAYING,
            timestampEpochMs = h.clock.nowEpochMs(),
            streamSessionId = "stream-live-1",
            nonce = "n-play-1",
            sharedSecret = h.playerSecret,
            isSafeTransitionPoint = false
        )
        h.engine.onPlayerSignal(playingSignal)

        // Rota direta volta saudável
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 18L, httpStatusCode = 200)

        // 1ª checagem periódica -> histerese (1/2)
        h.clock.advanceBy(35_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = false))
        assertTrue(h.tunnelAdapter.isTunnelActive())

        // 2ª checagem periódica -> atingiu histerese, mas está reproduzindo -> marca pendente sem cortar vídeo!
        h.clock.advanceBy(35_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = false))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertTrue(h.engine.isPendingSafeRecoveryDisconnect)

        // Chega momento seguro (troca de canal / pausa / stop) -> desconecta, confirma rota direta e registra telemetry!
        val finalState = h.engine.onSafeTransitionPointReached()
        assertEquals(SmartConnectionState.DIRECT_OK, finalState)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isPendingSafeRecoveryDisconnect)
        val lastSession = h.coordinator.endedSessions.last()
        assertEquals(VpnEndReason.DIRECT_RECOVERED, lastSession.endReason)
        assertTrue(lastSession.recoveryConfirmed)
        assertFalse(lastSession.unnecessaryActivationFlag)
        assertZeroUnauthorizedTunnelTraffic(h)
    }

    // T29: Pós-boot com Always-on VPN e lockdown desligados por padrão -> inicia sempre em DIRECT_OK sem túnel
    @Test
    fun T29_rebootAndAlwaysOnDisabledByDefault_startsDirectNotVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        val bootState = h.engine.onDeviceBootCompleted()
        val snapshot = h.engine.snapshotFlow.value

        assertEquals(SmartConnectionState.DIRECT_OK, bootState)
        assertFalse(ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT)
        assertFalse(ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT)
        assertFalse(snapshot.alwaysOnEnabled)
        assertFalse(snapshot.lockdownEnabled)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }

    // T30: Indisponibilidade do painel administrativo -> NENHUMA ativação indevida de VPN
    @Test
    fun T30_adminPanelOutage_noUndueVpnActivation() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Painel admin cai (503 / inacessível)
        h.engine.setControlPlaneOffline(true)
        h.coordinator.allowSessionAllocation = false

        // Rota direta do app TV continua funcionando normalmente -> fica em DIRECT_OK sem tocar na VPN!
        val state = h.engine.onTvAppOpened(h.defaultTvPackage)
        assertEquals(SmartConnectionState.DIRECT_OK, state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertTrue(h.engine.snapshotFlow.value.controlPlaneOffline)

        // Mesmo que o tempo avance além da carência offline enquanto painel está fora, continua sem VPN indevida
        h.clock.advanceBy(30L * 3_600_000L)
        h.engine.setControlPlaneOffline(true)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(0, h.gateway.establishCallsCount)
        assertZeroUnauthorizedTunnelTraffic(h, emptySet())
    }
}
