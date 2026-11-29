package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Testes unitários v4.3.1 — Modo Turbo (VPN Seletiva Manual 1 Clique — Somente App de TV).
 *
 * Comprova:
 * 1. Ativação manual funciona mesmo para apps fechados sem `diagnostic_endpoints` (ex.: UniTV na Claro/NET);
 * 2. Passa integralmente pelos 8 Guardiões + lista positiva estrita (`addAllowedApplication` somente);
 * 3. `runPeriodicDirectRecoveryCheck()` NÃO derruba sessão manual quando não há endpoints diagnósticos públicos;
 * 4. Desliga automaticamente ao fechar o app de TV, abrir YouTube/app protegido, apagar tela,
 *    ficar ocioso, perder licença ou desconectar manualmente;
 * 5. Bloqueia com `POLICY_RESTRICTED` e evento `SECURITY_POLICY_VIOLATION` qualquer tentativa
 *    em apps protegidos (`com.netflix.ninja`, `com.google.android.youtube.tv`, `com.newlauncher.tv`).
 */
class ManualSelectiveVpnV431Test {

    private fun createClosedTvAppPolicy(
        harness: SmartVpnTestHarness,
        packageName: String = "com.global.unitviptv",
        certSha256: String = harness.defaultTvCert
    ): SignedVpnPolicy {
        val now = harness.clock.nowEpochMs()
        val draft = SignedVpnPolicy(
            policyId = "pol-unitv-v431",
            policyVersion = 2,
            deviceId = "dev-mxq-001",
            tenantId = "tenant-reseller-a",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = packageName,
                    expectedCertSha256 = certSha256,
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
        return draft.copy(policySignature = HmacPolicySignatureVerifier.sign(draft, harness.policySecret))
    }

    @Test
    fun manualBoostActivatesOnlyTvAppWithoutDiagnosticEndpoints_survivesPeriodicCheck_andAutoStopsOnLifecycleEvents() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createClosedTvAppPolicy(h, packageName = unitvPkg))

        // 1. Ativa Modo Turbo manualmente SEM diagnostic_endpoints -> VPN_ACTIVE apenas para UniTV!
        val activated = h.engine.activateSelectiveVpnManually(unitvPkg, "MANUAL_USER_BOOST")
        assertEquals(SmartConnectionState.VPN_ACTIVE, activated)
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertTrue(h.engine.isManualVpnSessionActive)
        assertEquals("MANUAL_BOOST_TUNNEL_UP", h.engine.snapshotFlow.value.lastReasonCode)
        assertEquals(setOf(unitvPkg), h.gateway.getActiveTunnelAllowedPackages())
        assertEquals(0, h.gateway.disallowedCallsCount)

        // Tráfego de YouTube, Netflix, Prime, NewLauncher e sistema JAMAIS entra no túnel!
        h.trafficCounter.recordPacket(unitvPkg, 8_000_000L)
        h.trafficCounter.simulateBackgroundAndProtectedAppsTraffic(bytesPerApp = 2_000_000L)
        assertEquals(8_000_000L, h.trafficCounter.vpnBytesFor(unitvPkg))
        assertEquals(0L, h.trafficCounter.vpnBytesForUnauthorizedApps(setOf(unitvPkg)))

        // 2. Check periódico de rota direta NÃO derruba sessão manual quando endpoints diagnósticos estão vazios
        val probesBefore = h.networkProbe.directProbeCallCount
        h.clock.advanceBy(180_000L)
        assertEquals(
            SmartConnectionState.VPN_ACTIVE,
            h.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = false)
        )
        h.clock.advanceBy(180_000L)
        assertEquals(
            SmartConnectionState.VPN_ACTIVE,
            h.engine.runPeriodicDirectRecoveryCheck(isSafeMomentNow = true, forceCheck = true)
        )
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals(probesBefore, h.networkProbe.directProbeCallCount)

        // 3. Fechar o App de TV desliga imediatamente!
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.onTvAppClosed(unitvPkg))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isManualVpnSessionActive)
        assertEquals(VpnEndReason.TV_APP_CLOSED, h.coordinator.endedSessions.last().endReason)

        // 4. Reativa Modo Turbo e abre YouTube -> desliga automaticamente!
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        val afterYoutube = h.engine.onProtectedOrOtherAppForeground("com.google.android.youtube.tv")
        assertEquals(SmartConnectionState.DIRECT_OK, afterYoutube)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isManualVpnSessionActive)
        assertEquals("PROTECTED_APP_FOREGROUND_VPN_OFF", h.engine.snapshotFlow.value.lastReasonCode)

        // 5. Reativa Modo Turbo e desliga tela (ACTION_SCREEN_OFF) -> desliga imediatamente!
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.onScreenOff())
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isManualVpnSessionActive)
        assertEquals("SCREEN_OFF_VPN_OFF", h.engine.snapshotFlow.value.lastReasonCode)

        // 6. Reativa Modo Turbo e desconecta manualmente via disconnectVpn() -> desliga com MANUAL_STOP!
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.disconnectVpn(VpnEndReason.MANUAL_STOP))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isManualVpnSessionActive)
        assertEquals(VpnEndReason.MANUAL_STOP, h.coordinator.endedSessions.last().endReason)

        // 7. Reativa Modo Turbo e licença é suspensa -> desliga imediatamente!
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        h.engine.updateLicense(h.createValidLicense(status = LicenseStatus.SUSPENDED))
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertFalse(h.engine.isManualVpnSessionActive)
    }

    @Test
    fun manualBoostBlocksProtectedAppsWithPolicyRestrictedAndSecurityAuditEvent() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        val protectedTargets = listOf(
            "com.netflix.ninja",
            "com.google.android.youtube.tv",
            "com.newlauncher.tv",
            "com.android.settings"
        )

        for (pkg in protectedTargets) {
            val state = h.engine.activateSelectiveVpnManually(pkg, "MANUAL_USER_BOOST")
            assertEquals("Pacote protegido '$pkg' deve retornar POLICY_RESTRICTED", SmartConnectionState.POLICY_RESTRICTED, state)
            assertFalse("Túnel jamais pode subir para '$pkg'", h.tunnelAdapter.isTunnelActive())
            assertEquals("establish() jamais pode ser chamado para '$pkg'", 0, h.gateway.establishCallsCount)
            assertTrue(
                "Deve registrar SECURITY_POLICY_VIOLATION para '$pkg'",
                h.coordinator.securityEvents.any { it.eventType == "SECURITY_POLICY_VIOLATION" && it.packageName == pkg }
            )
        }
    }

    @Test
    fun manualBoostHandlesMissingPolicyOfflinePermissionRequiredAndEndpointValidationSafely() {
        val h = SmartVpnTestHarness()
        h.setupStandardHealthyContext()

        // Sem política carregada -> POLICY_RESTRICTED (POLICY_OR_LICENSE_MISSING)
        h.engine.updatePolicy(null)
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertEquals("POLICY_OR_LICENSE_MISSING", h.engine.snapshotFlow.value.lastReasonCode)
        assertEquals(0, h.gateway.establishCallsCount)

        // Restaura política com diagnosticEndpoints não vazios -> valida via VPN normalmente
        h.engine.updatePolicy(h.createSignedPolicy())

        // Sem internet física -> NETWORK_OFFLINE
        h.networkProbe.generalInternetOk = false
        assertEquals(SmartConnectionState.NETWORK_OFFLINE, h.engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertEquals(0, h.gateway.establishCallsCount)
        h.networkProbe.generalInternetOk = true

        // Sem permissão VpnService -> VPN_PERMISSION_REQUIRED
        h.vpnPermissionGranted = false
        assertEquals(SmartConnectionState.VPN_PERMISSION_REQUIRED, h.engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        h.vpnPermissionGranted = true

        // Com endpoints configurados e saudáveis via VPN -> VPN_ACTIVE + VPN_SELECTIVE_VALIDATED
        h.networkProbe.vpnValidationOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 24L, httpStatusCode = 200)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals("VPN_SELECTIVE_VALIDATED", h.engine.snapshotFlow.value.lastReasonCode)

        // Chamar novamente com túnel já ativo para o mesmo app é idempotente
        val establishBefore = h.gateway.establishCallsCount
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(h.defaultTvPackage))
        assertEquals(establishBefore, h.gateway.establishCallsCount)
    }
}
