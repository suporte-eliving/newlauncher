package com.newlauncher.smartvpn

import com.newlauncher.smartvpn.engine.ClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.PlayerSignalAuthenticator
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.PackageInspector
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import com.newlauncher.smartvpn.tunnel.GatewayDrivenTunnelAdapter
import com.newlauncher.smartvpn.tunnel.WireGuardKeyGenerator

class FakeClock(private var currentEpochMs: Long = 1_760_000_000_000L) : ClockProvider {
    override fun nowEpochMs(): Long = currentEpochMs
    fun advanceBy(deltaMs: Long) {
        currentEpochMs += deltaMs
    }
    fun set(epochMs: Long) {
        currentEpochMs = epochMs
    }
}

class FakePackageInspector : PackageInspector {
    data class InstalledAppRecord(
        val packageName: String,
        val certSha256: String,
        val sharedUserId: String? = null
    )

    private val installed = LinkedHashMap<String, InstalledAppRecord>()

    fun install(packageName: String, certSha256: String, sharedUserId: String? = null) {
        val norm = ProtectedAppsPolicy.normalizePackageName(packageName)
        installed[norm] = InstalledAppRecord(
            packageName = norm,
            certSha256 = ProtectedAppsPolicy.normalizeSha256(certSha256),
            sharedUserId = sharedUserId
        )
    }

    fun uninstall(packageName: String) {
        installed.remove(ProtectedAppsPolicy.normalizePackageName(packageName))
    }

    override fun isPackageInstalled(packageName: String): Boolean =
        installed.containsKey(ProtectedAppsPolicy.normalizePackageName(packageName))

    override fun getSigningCertificateSha256(packageName: String): String? =
        installed[ProtectedAppsPolicy.normalizePackageName(packageName)]?.certSha256

    override fun getSharedUserId(packageName: String): String? =
        installed[ProtectedAppsPolicy.normalizePackageName(packageName)]?.sharedUserId

    override fun getPackagesSharingUserId(packageName: String): Set<String> {
        val norm = ProtectedAppsPolicy.normalizePackageName(packageName)
        val record = installed[norm] ?: return emptySet()
        val uid = record.sharedUserId ?: return setOf(norm)
        return installed.values
            .filter { it.sharedUserId == uid }
            .map { it.packageName }
            .toSet()
    }
}

/**
 * Gateway auditável de `VpnService.Builder` que rastreia TODAS as chamadas de allowlist,
 * disallowlist, establish e teardown.
 */
class AuditableVpnBuilderGateway : VpnBuilderGateway {
    var failAddAllowedForAll: Boolean = false
    val failingPackages = mutableSetOf<String>()
    var failEstablish: Boolean = false
    var anotherVpnActive: Boolean = false
    var anotherVpnPackage: String? = null

    var establishCallsCount: Int = 0
        private set
    var teardownCallsCount: Int = 0
        private set
    var disallowedCallsCount: Int = 0
        private set
    val allEverAllowedHistory = mutableListOf<Set<String>>()
    val protectedSocketFds = mutableListOf<Int>()

    private val currentBuilderAllowed = LinkedHashSet<String>()
    private val currentBuilderDisallowed = LinkedHashSet<String>()
    private var activeTunnelAllowed: Set<String> = emptySet()
    private var tunnelEstablished: Boolean = false
    private var fdCounter = 100

    override fun resetBuilder() {
        currentBuilderAllowed.clear()
        currentBuilderDisallowed.clear()
    }

    override fun addAllowedApplication(packageName: String): Boolean {
        val norm = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (failAddAllowedForAll || norm in failingPackages) {
            return false
        }
        currentBuilderAllowed += norm
        return true
    }

    override fun addDisallowedApplication(packageName: String): Boolean {
        disallowedCallsCount += 1
        currentBuilderDisallowed += ProtectedAppsPolicy.normalizePackageName(packageName)
        return true
    }

    override fun establish(
        peerConfig: VpnPeerConfig,
        allowedPackages: Set<String>,
        nowEpochMs: Long
    ): EstablishedTunnelHandle? {
        establishCallsCount += 1
        if (failEstablish) return null
        val snapshot = LinkedHashSet(currentBuilderAllowed)
        activeTunnelAllowed = snapshot
        allEverAllowedHistory += snapshot
        tunnelEstablished = true
        return EstablishedTunnelHandle(
            sessionId = peerConfig.sessionId,
            allowedPackages = snapshot,
            fd = ++fdCounter,
            establishedAtEpochMs = nowEpochMs
        )
    }

    override fun protectSocket(socketFd: Int): Boolean {
        protectedSocketFds += socketFd
        return socketFd >= 0
    }

    override fun teardown() {
        teardownCallsCount += 1
        tunnelEstablished = false
        activeTunnelAllowed = emptySet()
        currentBuilderAllowed.clear()
        currentBuilderDisallowed.clear()
    }

    override fun isAnotherVpnActive(): Boolean = anotherVpnActive

    override fun getActiveOtherVpnPackage(): String? = anotherVpnPackage

    override fun getAllowedApplicationsSnapshot(): Set<String> = LinkedHashSet(currentBuilderAllowed)

    override fun getDisallowedApplicationsSnapshot(): Set<String> = LinkedHashSet(currentBuilderDisallowed)

    fun isTunnelCurrentlyEstablished(): Boolean = tunnelEstablished
    fun getActiveTunnelAllowedPackages(): Set<String> = activeTunnelAllowed
}

/**
 * Contador de tráfego auditável que simula o roteamento do kernel Android baseado
 * EXCLUSIVAMENTE na allowlist ativa do `AuditableVpnBuilderGateway`.
 * Se o túnel NÃO está ativo, ou se o pacote NÃO está na allowlist positiva ativa,
 * 100% do tráfego vai para a interface direta (0 bytes no túnel VPN).
 *
 * ATENÇÃO: se houvesse bug de VPN global (túnel estabelecido com allowlist vazia),
 * o contador rotearia TODOS os pacotes para o túnel, fazendo os testes falharem imediatamente!
 */
class AuditableTrafficCounter(
    private val gateway: AuditableVpnBuilderGateway
) {
    private val vpnBytesByPackage = LinkedHashMap<String, Long>()
    private val directBytesByPackage = LinkedHashMap<String, Long>()

    fun recordPacket(packageName: String, bytes: Long) {
        val norm = ProtectedAppsPolicy.normalizePackageName(packageName)
        val routedViaVpn = if (!gateway.isTunnelCurrentlyEstablished()) {
            false
        } else {
            val allowed = gateway.getActiveTunnelAllowedPackages()
            // Simula comportamento real do Android: lista vazia em establish() viraria VPN global!
            if (allowed.isEmpty()) true else norm in allowed
        }

        if (routedViaVpn) {
            vpnBytesByPackage[norm] = (vpnBytesByPackage[norm] ?: 0L) + bytes
        } else {
            directBytesByPackage[norm] = (directBytesByPackage[norm] ?: 0L) + bytes
        }
    }

    fun simulateBackgroundAndProtectedAppsTraffic(bytesPerApp: Long = 1_048_576L) {
        val sampleApps = listOf(
            "com.netflix.mediaclient",
            "com.netflix.ninja",
            "com.amazon.avod.thirdpartyclient",
            "com.amazon.amazonvideo.livingroom",
            "com.google.android.youtube",
            "com.google.android.youtube.tv",
            "com.google.android.youtube.tvkids",
            "com.google.android.apps.youtube.kids",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta",
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.hbo.hbonow",
            "com.globo.globotv",
            "com.spotify.tv.android",
            "com.spotify.music",
            "com.android.chrome",
            "org.mozilla.firefox",
            "com.opera.browser",
            "com.android.vending",
            "com.google.android.gms",
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.newlauncher.tv",
            "com.newlauncher.updater",
            "com.newlauncher.banners",
            "com.tvguard.launcher"
        )
        sampleApps.forEach { pkg -> recordPacket(pkg, bytesPerApp) }
    }

    fun vpnBytesFor(packageName: String): Long =
        vpnBytesByPackage[ProtectedAppsPolicy.normalizePackageName(packageName)] ?: 0L

    fun directBytesFor(packageName: String): Long =
        directBytesByPackage[ProtectedAppsPolicy.normalizePackageName(packageName)] ?: 0L

    fun vpnBytesForUnauthorizedApps(authorizedPackages: Set<String>): Long {
        val normAuth = authorizedPackages.map { ProtectedAppsPolicy.normalizePackageName(it) }.toSet()
        return vpnBytesByPackage.entries
            .filter { (pkg, _) -> pkg !in normAuth }
            .sumOf { it.value }
    }

    fun totalVpnBytes(): Long = vpnBytesByPackage.values.sum()
}

class FakeNetworkProbe : NetworkProbe {
    var generalInternetOk: Boolean = true
    var dnsOk: Boolean = true
    var directOutcome: EndpointProbeOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 25L, httpStatusCode = 200)
    var vpnValidationOutcome: EndpointProbeOutcome = EndpointProbeOutcome(reachable = true, latencyMs = 35L, httpStatusCode = 200)
    var healthyServerIds: MutableSet<String> = mutableSetOf("vps-sp-01", "vps-sp-02")
    var directProbeCallCount: Int = 0
        private set

    override fun checkGeneralInternet(): Boolean = generalInternetOk
    override fun checkDns(hosts: List<String>): Boolean = dnsOk

    override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome {
        directProbeCallCount += 1
        return directOutcome
    }

    override fun probeVpnServerHealth(server: VpnServerProfile): Boolean =
        server.isEligible() && server.id in healthyServerIds

    override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
        vpnValidationOutcome
}

class FakeVpnSessionCoordinator : VpnSessionCoordinator {
    var allowSessionAllocation: Boolean = true
    var sessionCounter: Int = 0
    val endedSessions = mutableListOf<VpnSessionTelemetry>()
    val connectivityEvents = mutableListOf<ConnectivityEvent>()
    val securityEvents = mutableListOf<SecurityAuditEvent>()

    private val clientKeyPair = WireGuardKeyGenerator.generate()

    override fun requestVpnPeerSession(
        selectedServer: VpnServerProfile,
        targetPackages: Set<String>
    ): VpnPeerConfig? {
        if (!allowSessionAllocation) return null
        sessionCounter += 1
        return VpnPeerConfig(
            sessionId = "sess-$sessionCounter",
            server = selectedServer,
            privateKeyBase64 = clientKeyPair.privateKeyBase64,
            addressV4 = "10.88.0.${10 + sessionCounter}/32",
            addressV6 = "fd88:7670:6e::${10 + sessionCounter}/128",
            dnsV4 = "1.1.1.1",
            mtu = 1280
        )
    }

    override fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry) {
        endedSessions += telemetry
    }

    override fun reportConnectivityEvent(event: ConnectivityEvent) {
        connectivityEvents += event
    }

    override fun reportSecurityEvent(event: SecurityAuditEvent) {
        securityEvents += event
    }
}

/**
 * Harness completo de teste integrando política, 8 guardiões, gateway, contador de tráfego e motor.
 */
class SmartVpnTestHarness(
    config: SmartConnectionConfig = SmartConnectionConfig(
        debounceMs = 1_000L,
        hysteresisFailureThreshold = 2,
        hysteresisRecoveryThreshold = 2,
        initialBackoffMs = 2_000L,
        maxBackoffMs = 16_000L,
        maxReconnectAttempts = 3,
        probeCacheTtlMs = 3_000L,
        directRecoveryCheckIntervalMs = 30_000L,
        inactivityShutdownMs = 120_000L,
        antiLoopWindowMs = 60_000L,
        maxActivationsPerWindow = 3
    )
) {
    val policySecret = "newlauncher-test-policy-hmac-secret-2026".toByteArray()
    val playerSecret = "newlauncher-test-player-hmac-secret-2026".toByteArray()

    val clock = FakeClock()
    val packageInspector = FakePackageInspector()
    val gateway = AuditableVpnBuilderGateway()
    val trafficCounter = AuditableTrafficCounter(gateway)
    val networkProbe = FakeNetworkProbe()
    val coordinator = FakeVpnSessionCoordinator()

    var vpnPermissionGranted: Boolean = true
    var handshakeSucceeds: Boolean = true

    val policyVerifier = HmacPolicySignatureVerifier { policySecret }
    val guard = SelectiveVpnGuard(packageInspector, policyVerifier)
    val diagnosticProbe = ExternalAppDiagnosticProbe(networkProbe)
    val playerAuthenticator = PlayerSignalAuthenticator({ playerSecret })

    val tunnelAdapter = GatewayDrivenTunnelAdapter(
        guard = guard,
        builderGateway = gateway,
        permissionGrantedProvider = { vpnPermissionGranted },
        statsProvider = { TrafficStats(rxBytes = trafficCounter.totalVpnBytes(), txBytes = 4096L) },
        onHandshakeConnect = { _, _ -> handshakeSucceeds }
    )

    val engine = SmartConnectionEngine(
        guard = guard,
        tunnelAdapter = tunnelAdapter,
        diagnosticProbe = diagnosticProbe,
        sessionCoordinator = coordinator,
        playerAuthenticator = playerAuthenticator,
        builderGatewayForPreChecks = gateway,
        config = config,
        clock = clock
    )

    val defaultTvPackage = "com.commercial.tvplayer"
    val defaultTvCert = "A1B2C3D4E5F60718293A4B5C6D7E8F90112233445566778899AABBCCDDEEFF00"
    val serverKeyPair = WireGuardKeyGenerator.generate()

    fun defaultServers(): List<VpnServerProfile> = listOf(
        VpnServerProfile(
            id = "vps-sp-01",
            name = "BR Sao Paulo 01",
            region = "BR",
            city = "Sao Paulo",
            endpointHost = "sp1.vpn.newlauncher.internal",
            wgPort = 51820,
            publicKey = serverKeyPair.publicKeyBase64,
            priority = 1,
            healthStatus = VpnServerHealth.HEALTHY,
            latencyMs = 15
        ),
        VpnServerProfile(
            id = "vps-sp-02",
            name = "BR Sao Paulo 02",
            region = "BR",
            city = "Sao Paulo",
            endpointHost = "sp2.vpn.newlauncher.internal",
            wgPort = 51820,
            publicKey = serverKeyPair.publicKeyBase64,
            priority = 2,
            healthStatus = VpnServerHealth.HEALTHY,
            latencyMs = 22
        )
    )

    fun createSignedPolicy(
        apps: List<AuthorizedTvApp> = listOf(
            AuthorizedTvApp(
                packageName = defaultTvPackage,
                expectedCertSha256 = defaultTvCert,
                displayName = "Commercial TV Player",
                vpnAuthorized = true,
                isPrimaryTv = true,
                diagnosticEndpoints = listOf("https://tv-edge.commercial.internal/health")
            )
        ),
        policyVersion: Int = 1,
        validDurationMs: Long = 86_400_000L,
        revoked: Boolean = false,
        mode: String = SignedVpnPolicy.REQUIRED_POLICY_MODE,
        secret: ByteArray = policySecret
    ): SignedVpnPolicy {
        val now = clock.nowEpochMs()
        val draft = SignedVpnPolicy(
            policyId = "pol-dev-001",
            policyVersion = policyVersion,
            deviceId = "dev-mxq-001",
            tenantId = "tenant-reseller-a",
            mode = mode,
            allowedApps = apps,
            allowedEndpoints = listOf("https://tv-edge.commercial.internal/health"),
            issuedAtEpochMs = now - 60_000L,
            validUntilEpochMs = now + validDurationMs,
            policySignature = "",
            revoked = revoked
        )
        return draft.copy(policySignature = HmacPolicySignatureVerifier.sign(draft, secret))
    }

    fun createValidLicense(
        status: LicenseStatus = LicenseStatus.ACTIVE,
        validDurationMs: Long = 30L * 86_400_000L,
        offlineGraceHours: Int = 24
    ): LicenseSnapshot {
        val now = clock.nowEpochMs()
        return LicenseSnapshot(
            licenseId = "lic-001",
            deviceId = "dev-mxq-001",
            status = status,
            startsAtEpochMs = now - 86_400_000L,
            expiresAtEpochMs = now + validDurationMs,
            offlineGraceHours = offlineGraceHours,
            lastVerifiedOnlineEpochMs = now
        )
    }

    fun setupStandardHealthyContext() {
        packageInspector.install(defaultTvPackage, defaultTvCert)
        engine.updateCapabilities(
            DeviceCapabilities(
                apiLevel = 25,
                hasVpnService = true,
                supportsPerAppVpn = true,
                hasSharedUidLeakRisk = false,
                thirdPartyVpnActive = false,
                alwaysOnVpnEnabled = false,
                lockdownEnabled = false
            )
        )
        engine.updateLicense(createValidLicense())
        engine.updatePolicy(createSignedPolicy())
        engine.updateAvailableServers(defaultServers())
    }

    /**
     * Simula falha consistente de rota direta (superando debounce + histerese) para ativar VPN seletiva.
     */
    fun triggerEligibleRouteFailureAndActivateVpn(tvPkg: String = defaultTvPackage) {
        networkProbe.generalInternetOk = true
        networkProbe.dnsOk = true
        networkProbe.directOutcome = EndpointProbeOutcome(
            reachable = false,
            timeoutOrReset = true,
            errorCode = "DIRECT_ROUTE_TIMEOUT"
        )
        networkProbe.vpnValidationOutcome = EndpointProbeOutcome(
            reachable = true,
            latencyMs = 30L,
            httpStatusCode = 200
        )
        // 1ª falha -> ROUTE_FAILURE_SUSPECTED
        engine.onTvAppOpened(tvPkg)
        // Avança além do debounce para 2ª falha -> ROUTE_RECOVERY_ELIGIBLE -> VPN_ACTIVE
        clock.advanceBy(2_000L)
        engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true)
    }
}
