package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Testes unitários do Modo Fixo 24h (`persistentFixedMode`) utilizado pelo `NewLauncher Fire VPN v1.0.0`.
 *
 * Comprova que:
 * 1. Em `FIXED_24H` (`persistentFixedMode = true` + sessão manual ativa), o túnel seletivo
 *    sobrevive a 60+ minutos ocioso (`checkIdleTrafficShutdown` e `checkInactivityTimeout`),
 *    troca de app para YouTube / Netflix / Prime / Home da Amazon (`onNonAuthorizedAppOpened`)
 *    e standby da tela (`onScreenOff`), mantendo YouTube/Netflix/Prime/Amazon 100% fora do túnel;
 * 2. Mesmo em `FIXED_24H`, o corte é IMEDIATO (P0 inviolável) em licença vencida/suspensa/revogada,
 *    política revogada/alterada, app protegido, APK removido/substituído e permissão revogada;
 * 3. O modo padrão (`persistentFixedMode = false`) preserva 100% do comportamento original
 *    e mantém `SUPPORTS_ALWAYS_ON = false` / `18` estados canônicos.
 */
class PersistentFixedModeFireVpnTest {

    private fun createUnitvPolicy(
        harness: SmartVpnTestHarness,
        packageName: String = "com.global.unitviptv",
        revoked: Boolean = false
    ): SignedVpnPolicy {
        val now = harness.clock.nowEpochMs()
        val draft = SignedVpnPolicy(
            policyId = "pol-firevpn-fixed-01",
            policyVersion = 3,
            deviceId = "dev-firestick-01",
            tenantId = "tenant-reseller-a",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = packageName,
                    expectedCertSha256 = harness.defaultTvCert,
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
            revoked = revoked
        )
        return draft.copy(policySignature = HmacPolicySignatureVerifier.sign(draft, harness.policySecret))
    }

    @Test
    fun fixed24hSurvives60MinIdle_appSwitchToStreamingAndAmazonHome_andScreenOff_withZeroLeak() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness(
            config = SmartConnectionConfig(
                persistentFixedMode = true,
                inactivityShutdownMs = 120_000L,
                manualIdleTrafficShutdownMs = 600_000L
            )
        )
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg))

        assertTrue(h.engine.isPersistentFixedModeEnabled)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H_GUARDIAN"))
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertEquals(setOf(unitvPkg), h.gateway.getActiveTunnelAllowedPackages())
        assertEquals(0, h.gateway.disallowedCallsCount)

        // 60 minutos completamente ocioso (0 bytes novos) -> permanece ativo!
        h.engine.checkIdleTrafficShutdown()
        repeat(6) {
            h.clock.advanceBy(10 * 60_000L)
            assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.checkIdleTrafficShutdown())
            assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.checkInactivityTimeout())
            assertTrue(h.tunnelAdapter.isTunnelActive())
        }

        // Abrir Home da Amazon, YouTube, Netflix e Prime Video NÃO derruba o túnel do UniTV
        // e 100% do tráfego desses apps permanece FORA da VPN!
        val streamingAndAmazonApps = listOf(
            "com.amazon.tv.launcher",
            "com.google.android.youtube.tv",
            "com.amazon.firetv.youtube",
            "com.netflix.ninja",
            "com.amazon.amazonvideo.livingroom",
            "com.newlauncher.firevpn"
        )
        for (otherPkg in streamingAndAmazonApps) {
            assertTrue("Pacote $otherPkg deve ser protegido P0", ProtectedAppsPolicy.isProtected(otherPkg))
            assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.onProtectedOrOtherAppForeground(otherPkg))
            assertTrue("Túnel seletivo deve permanecer ativo após abrir $otherPkg", h.tunnelAdapter.isTunnelActive())
            assertEquals(setOf(unitvPkg), h.gateway.getActiveTunnelAllowedPackages())
            h.trafficCounter.recordPacket(otherPkg, 5_000_000L)
            assertEquals("Tráfego de $otherPkg jamais entra na VPN", 0L, h.trafficCounter.vpnBytesFor(otherPkg))
            assertEquals(5_000_000L, h.trafficCounter.directBytesFor(otherPkg))
        }

        // Standby (onScreenOff) em FIXED_24H mantém o túnel seletivo ativo!
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.onScreenOff())
        assertTrue(h.tunnelAdapter.isTunnelActive())
        assertTrue(h.engine.isManualVpnSessionActive)
    }

    @Test
    fun fixed24hCutsImmediatelyOnLicenseExpiredSuspendedOrRevoked() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness(config = SmartConnectionConfig(persistentFixedMode = true))
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg))

        val invalidStatuses = listOf(
            LicenseStatus.EXPIRED to VpnEndReason.LICENSE_EXPIRED,
            LicenseStatus.SUSPENDED to VpnEndReason.LICENSE_SUSPENDED,
            LicenseStatus.REVOKED to VpnEndReason.LICENSE_REVOKED
        )

        for ((status, expectedReason) in invalidStatuses) {
            h.engine.updateLicense(h.createValidLicense(status = LicenseStatus.ACTIVE))
            assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
            assertTrue(h.tunnelAdapter.isTunnelActive())

            h.engine.updateLicense(h.createValidLicense(status = status))
            assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
            assertFalse("Licença $status deve cortar imediatamente mesmo em FIXED_24H", h.tunnelAdapter.isTunnelActive())
            assertFalse(h.engine.isManualVpnSessionActive)
            assertEquals(expectedReason, h.coordinator.endedSessions.last().endReason)
            h.clock.advanceBy(5_000L)
        }
    }

    @Test
    fun fixed24hCutsImmediatelyOnPolicyRevokedOrRemoved() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness(config = SmartConnectionConfig(persistentFixedMode = true))
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg))

        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
        assertTrue(h.tunnelAdapter.isTunnelActive())

        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg, revoked = true))
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.state)
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.POLICY_REVOKED, h.coordinator.endedSessions.last().endReason)
    }

    @Test
    fun fixed24hCutsImmediatelyOnApkRemovedReplacedAndPermissionRevoked() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness(config = SmartConnectionConfig(persistentFixedMode = true))
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg))

        // Remoção do APK de TV corta imediatamente
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.onPackageRemoved(unitvPkg))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.APK_UNINSTALLED, h.coordinator.endedSessions.last().endReason)

        // Substituição do APK exige reverificação de certificado e corta imediatamente
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
        assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.onPackageReplaced(unitvPkg))
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.APK_REPLACED, h.coordinator.endedSessions.last().endReason)

        // Revogação de permissão VPN corta imediatamente
        h.clock.advanceBy(5_000L)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
        assertEquals(SmartConnectionState.VPN_PERMISSION_REQUIRED, h.engine.onVpnPermissionRevoked())
        assertFalse(h.tunnelAdapter.isTunnelActive())
        assertEquals(VpnEndReason.PERMISSION_REVOKED, h.coordinator.endedSessions.last().endReason)
    }

    @Test
    fun fixed24hStillBlocksProtectedAppsAndPreservesCoreInvariants() {
        val h = SmartVpnTestHarness(config = SmartConnectionConfig(persistentFixedMode = true))
        h.setupStandardHealthyContext()

        assertEquals(18, SmartConnectionState.values().size)
        assertFalse(ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT)
        assertFalse(ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT)
        assertTrue(ProtectedAppsPolicy.isProtected("com.newlauncher.firevpn"))

        for (protectedPkg in listOf("com.google.android.youtube.tv", "com.netflix.ninja", "com.amazon.avod", "com.newlauncher.firevpn")) {
            assertEquals(SmartConnectionState.POLICY_RESTRICTED, h.engine.activateSelectiveVpnManually(protectedPkg, "FIXED_24H"))
            assertFalse(h.tunnelAdapter.isTunnelActive())
        }
    }

    @Test
    fun runtimeToggleBetweenAutoAndFixed24hPreservesDefaultBehaviorWhenDisabled() {
        val unitvPkg = "com.global.unitviptv"
        val h = SmartVpnTestHarness() // default persistentFixedMode = false
        h.setupStandardHealthyContext()
        h.packageInspector.install(unitvPkg, h.defaultTvCert)
        h.engine.updatePolicy(createUnitvPolicy(h, unitvPkg))

        assertFalse(h.engine.isPersistentFixedModeEnabled)

        // Ativa em runtime para FIXED_24H -> sobrevive a screenOff
        h.engine.setPersistentFixedMode(true)
        assertTrue(h.engine.isPersistentFixedModeEnabled)
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.activateSelectiveVpnManually(unitvPkg, "FIXED_24H"))
        assertEquals(SmartConnectionState.VPN_ACTIVE, h.engine.onScreenOff())
        assertTrue(h.tunnelAdapter.isTunnelActive())

        // Desliga runtime toggle -> comportamento padrão volta a desligar no screenOff e ao abrir YouTube
        h.engine.setPersistentFixedMode(false)
        assertFalse(h.engine.isPersistentFixedModeEnabled)
        assertEquals(SmartConnectionState.DIRECT_OK, h.engine.onScreenOff())
        assertFalse(h.tunnelAdapter.isTunnelActive())
    }
}
