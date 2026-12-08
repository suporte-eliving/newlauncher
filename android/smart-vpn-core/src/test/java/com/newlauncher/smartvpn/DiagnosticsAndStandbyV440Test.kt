package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Testes unitários v4.4.0 do `:smart-vpn-core` cobrindo os bugs reais descobertos no aparelho da Fátima:
 * 1. Fim das 5.530 falhas `NO_AUTHORIZED_ENDPOINTS` quando app autorizado (`quick-upload` UniTV)
 *    não possui `diagnostic_endpoints` cadastrados;
 * 2. Fim do estado congelado `PLAYING` + `DIRECT_DEGRADED` no standby (`onScreenOff`/`onScreenOn`)
 *    quando `vpnActive == false`.
 */
class DiagnosticsAndStandbyV440Test {

    @Test
    fun externalAppDiagnosticProbe_usesSafeControlPlaneFallbackWhenEndpointsEmpty() {
        val probedDirectUrls = mutableListOf<String>()
        val probe = ExternalAppDiagnosticProbe(
            networkProbe = object : NetworkProbe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
                override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome {
                    probedDirectUrls.addAll(endpoints)
                    return EndpointProbeOutcome(reachable = true, latencyMs = 14L, httpStatusCode = 200)
                }
                override fun probeVpnServerHealth(server: com.newlauncher.smartvpn.model.VpnServerProfile): Boolean = true
                override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = true)
            }
        )

        val result = probe.diagnoseDirectRoute(authorizedEndpoints = emptyList(), nowEpochMs = 1_764_877_200_000L)
        assertEquals(DiagnosticCategory.DIRECT_OK, result.category)
        assertTrue(result.internetReachable)
        assertTrue(result.dnsOk)
        assertTrue(result.tvEndpointsReachableDirect)
        assertEquals("DIRECT_FALLBACK_CONTROL_PLANE_OK", result.evidenceCode)
        assertEquals(listOf(ExternalAppDiagnosticProbe.DEFAULT_CONTROL_PLANE_HEALTH_URL), probedDirectUrls)
    }

    @Test
    fun externalAppDiagnosticProbe_emptyEndpointsDoesNotMarkDirectDegradedWhenControlPlaneTemporarilyDown() {
        val probe = ExternalAppDiagnosticProbe(
            networkProbe = object : NetworkProbe {
                override fun checkGeneralInternet(): Boolean = true
                override fun checkDns(hosts: List<String>): Boolean = true
                override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = false, httpStatusCode = 503, serverGlobalOutageSuspected = true)
                override fun probeVpnServerHealth(server: com.newlauncher.smartvpn.model.VpnServerProfile): Boolean = true
                override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                    EndpointProbeOutcome(reachable = false)
            }
        )

        val result = probe.diagnoseDirectRoute(authorizedEndpoints = emptyList(), nowEpochMs = 1_764_877_200_000L)
        assertEquals(DiagnosticCategory.DIRECT_OK, result.category)
        assertEquals("DIRECT_FALLBACK_INTERNET_DNS_OK", result.evidenceCode)
    }

    @Test
    fun socketHttpNetworkProbe_emptyEndpointsFallsBackToHealthCheckInsteadOfNoAuthorizedEndpoints() {
        val attempted = mutableListOf<String>()
        val probe = SocketHttpNetworkProbe(
            httpExecutor = { url, method, _ ->
                attempted += "$method:$url"
                EndpointProbeOutcome(reachable = true, latencyMs = 11L, httpStatusCode = 200)
            }
        )

        val outcome = probe.probeDirectTvEndpoints(emptyList())
        assertTrue(outcome.reachable)
        assertEquals(200, outcome.httpStatusCode)
        assertTrue(attempted.any { it.contains("nossacidade.site/api/v1/health") })
    }

    @Test
    fun engineWithQuickUploadAppWithoutEndpointsStaysDirectOkAndNeverTriggersVpn() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        val unitvPkg = "com.global.unitviptv"
        val unitvCert = "AABBCCDDEEFF00112233445566778899AABBCCDDEEFF00112233445566778899"
        h.packageInspector.install(unitvPkg, unitvCert)

        val now = h.clock.nowEpochMs()
        val draftPolicy = SignedVpnPolicy(
            policyId = "pol-fatima-unitv",
            policyVersion = 2,
            deviceId = "dev-fatima-001",
            tenantId = "tenant-topflix",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = unitvPkg,
                    expectedCertSha256 = unitvCert,
                    displayName = "UniTV",
                    vpnAuthorized = true,
                    isPrimaryTv = true,
                    diagnosticEndpoints = emptyList()
                )
            ),
            allowedEndpoints = emptyList(),
            issuedAtEpochMs = now - 60_000L,
            validUntilEpochMs = now + 86_400_000L,
            policySignature = "",
            revoked = false
        )
        h.engine.updatePolicy(
            draftPolicy.copy(policySignature = HmacPolicySignatureVerifier.sign(draftPolicy, h.policySecret))
        )
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        h.networkProbe.directOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 15L, httpStatusCode = 200)

        val state = h.engine.onTvAppOpened(unitvPkg)
        assertEquals(SmartConnectionState.DIRECT_OK, state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals("DIRECT_FALLBACK_CONTROL_PLANE_OK", h.engine.snapshotFlow.value.lastReasonCode)
    }

    @Test
    fun onScreenOffAndOnScreenOn_reconcileFrozenPlayingAndDirectDegradedWhenVpnInactive() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.networkProbe.generalInternetOk = true
        h.networkProbe.dnsOk = true
        // Força entrada em DIRECT_DEGRADED com vpnActive == false e activeTvPackage != null (cenário Fátima)
        h.networkProbe.directOutcome = EndpointProbeOutcome(
            reachable = false,
            httpStatusCode = 400,
            timeoutOrReset = false,
            errorCode = "HTTP_400_BAD_REQUEST"
        )

        assertEquals(SmartConnectionState.DIRECT_DEGRADED, h.engine.onTvAppOpened(h.defaultTvPackage))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(h.defaultTvPackage, h.engine.snapshotFlow.value.activeTvPackage)

        // Ao desligar a tela (standby), NÃO fica congelado em PLAYING + DIRECT_DEGRADED!
        val afterOff = h.engine.onScreenOff()
        assertEquals(SmartConnectionState.DIRECT_OK, afterOff)
        assertNull(h.engine.snapshotFlow.value.activeTvPackage)
        assertTrue(h.engine.snapshotFlow.value.directOk)
        assertFalse(h.engine.snapshotFlow.value.vpnActive)
        assertEquals("SCREEN_OFF_STANDBY_RESET", h.engine.snapshotFlow.value.lastReasonCode)

        // Chamada repetida em standby é idempotente (não gera transição duplicada)
        val eventsBefore = h.engine.connectivityEvents.size
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.onScreenOff())
        assertEquals(eventsBefore, h.engine.connectivityEvents.size)

        // Se ficar em NETWORK_OFFLINE e a tela acender com internet restaurada, onScreenOn reconcilia para DIRECT_OK
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, h.engine.onNetworkLost())
        h.networkProbe.generalInternetOk = true
        val afterOn = h.engine.onScreenOn()
        assertEquals(SmartConnectionState.DIRECT_OK, afterOn)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals("SCREEN_ON_DIRECT_RECONCILED", h.engine.snapshotFlow.value.lastReasonCode)
    }

    @Test
    fun selectiveVpnGuard_acceptsAnyCertificateListedInTrustedCertSha256s_casoFatima() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        val unitvPkg = "com.global.unitviptv"
        val oldCert = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        val rotatedCert = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
        val evilCert = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"

        // Aparelho da Fátima atualizou o UniTV externamente -> certificado instalado agora é rotatedCert
        h.packageInspector.install(unitvPkg, rotatedCert)

        val now = h.clock.nowEpochMs()
        val draftPolicy = SignedVpnPolicy(
            policyId = "pol-fatima-trusted-certs",
            policyVersion = 5,
            deviceId = "dev-fatima-001",
            tenantId = "tenant-topflix",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = unitvPkg,
                    expectedCertSha256 = oldCert,
                    displayName = "UniTV",
                    vpnAuthorized = true,
                    isPrimaryTv = true,
                    diagnosticEndpoints = listOf("https://nossacidade.site/api/v1/health"),
                    trustedCertSha256s = listOf(oldCert.lowercase(), rotatedCert.lowercase())
                )
            ),
            allowedEndpoints = listOf("https://nossacidade.site/api/v1/health"),
            issuedAtEpochMs = now - 60_000L,
            validUntilEpochMs = now + 86_400_000L,
            policySignature = "",
            revoked = false
        )
        val signedPolicy = draftPolicy.copy(
            policySignature = HmacPolicySignatureVerifier.sign(draftPolicy, h.policySecret)
        )

        // Assinatura canônica HMAC permanece válida com trustedCertSha256s populado
        assertTrue(h.policyVerifier.verify(signedPolicy, now).isValid)

        val caps = com.newlauncher.smartvpn.model.DeviceCapabilities(apiLevel = 25)

        // Guardião 3 aceita rotatedCert presente em trustedCertSha256s
        val approved = h.guard.evaluatePreConditions(
            policy = signedPolicy,
            license = h.createValidLicense(),
            capabilities = caps,
            builderGateway = h.gateway,
            targetPackagesFilter = setOf(unitvPkg),
            nowEpochMs = now
        )
        assertTrue("Deveria aprovar certificado listado em trustedCertSha256s: $approved", approved is com.newlauncher.smartvpn.policy.GuardEvaluationResult.Approved)
        assertEquals(setOf(unitvPkg), (approved as com.newlauncher.smartvpn.policy.GuardEvaluationResult.Approved).approvedPackages)

        // Certificado fora de expectedCertSha256 e trustedCertSha256s continua bloqueado!
        h.packageInspector.install(unitvPkg, evilCert)
        val deniedEvil = h.guard.evaluatePreConditions(
            policy = signedPolicy,
            license = h.createValidLicense(),
            capabilities = caps,
            builderGateway = h.gateway,
            targetPackagesFilter = setOf(unitvPkg),
            nowEpochMs = now
        )
        assertTrue(deniedEvil is com.newlauncher.smartvpn.policy.GuardEvaluationResult.Denied)
        assertTrue((deniedEvil as com.newlauncher.smartvpn.policy.GuardEvaluationResult.Denied).violations.any { it.code == "SIGNING_CERTIFICATE_MISMATCH" })

        // PENDING_APK_CERT nunca é aceito como certificado real
        val pendingDraft = draftPolicy.copy(
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = unitvPkg,
                    expectedCertSha256 = "PENDING_APK_CERT",
                    trustedCertSha256s = listOf("PENDING_APK_CERT")
                )
            )
        )
        val pendingSigned = pendingDraft.copy(
            policySignature = HmacPolicySignatureVerifier.sign(pendingDraft, h.policySecret)
        )
        val deniedPending = h.guard.evaluatePreConditions(
            policy = pendingSigned,
            license = h.createValidLicense(),
            capabilities = caps,
            builderGateway = h.gateway,
            targetPackagesFilter = setOf(unitvPkg),
            nowEpochMs = now
        )
        assertTrue(deniedPending is com.newlauncher.smartvpn.policy.GuardEvaluationResult.Denied)
    }
}
