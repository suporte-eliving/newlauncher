package com.newlauncher.smartvpn.model

/**
 * Máquina de estados formal do Smart Connection Engine (NewLauncher v2.0).
 * Contém exatamente os 18 estados canônicos de contracts/security-policy.json.
 */
enum class SmartConnectionState {
    DIRECT_OK,
    DIRECT_CHECKING,
    DIRECT_DEGRADED,
    NETWORK_OFFLINE,
    DNS_FAILURE,
    SERVICE_UNAVAILABLE,
    AUTHENTICATION_FAILURE,
    ROUTE_FAILURE_SUSPECTED,
    ROUTE_RECOVERY_ELIGIBLE,
    VPN_CONNECTING,
    VPN_VALIDATING,
    VPN_ACTIVE,
    DIRECT_RECOVERY_CHECK,
    VPN_DISCONNECTING,
    VPN_FAILED,
    VPN_PERMISSION_REQUIRED,
    POLICY_RESTRICTED,
    UNSUPPORTED_DEVICE
}

enum class LicenseStatus {
    ACTIVE,
    SUSPENDED,
    EXPIRED,
    REVOKED
}

/**
 * Estado da licença do dispositivo retornado em /api/v1/device/enroll e /api/v1/device/config.
 */
data class LicenseSnapshot(
    val licenseId: String,
    val deviceId: String,
    val status: LicenseStatus,
    val startsAtEpochMs: Long,
    val expiresAtEpochMs: Long,
    val offlineGraceHours: Int = 24,
    val lastVerifiedOnlineEpochMs: Long = startsAtEpochMs
) {
    /**
     * Valida se a licença permite operação/ativação no instante [nowEpochMs].
     * Licenças SUSPENDED, EXPIRED ou REVOKED são sempre recusadas imediatamente.
     * Inclui tolerância de skew de relógio de 5 minutos ([CLOCK_SKEW_TOLERANCE_MS]) em `startsAtEpochMs`
     * para evitar falsas recusas em TV Boxes recém-enroladas com leve atraso de RTC ([P0-6]).
     * Quando o painel está inacessível ([controlPlaneOffline] == true), respeita a carência offline configurada.
     */
    fun isValid(nowEpochMs: Long, controlPlaneOffline: Boolean = false): Boolean {
        if (status != LicenseStatus.ACTIVE) return false
        if (nowEpochMs + CLOCK_SKEW_TOLERANCE_MS < startsAtEpochMs) return false
        if (nowEpochMs > expiresAtEpochMs) return false
        if (controlPlaneOffline) {
            val graceLimitMs = lastVerifiedOnlineEpochMs + (offlineGraceHours.coerceAtLeast(0) * 3_600_000L)
            if (nowEpochMs > graceLimitMs) return false
        }
        return true
    }

    companion object {
        /** Tolerância de skew de 5 minutos para `startsAtEpochMs` em TV Boxes com relógio atrasado. */
        const val CLOCK_SKEW_TOLERANCE_MS: Long = 300_000L
    }
}

/**
 * Aplicativo comercial de TV autorizado explicitamente para o dispositivo.
 * Mantém [expectedCertSha256] como certificado principal (usado na assinatura canônica HMAC)
 * e [trustedCertSha256s] como lista retrocompatível de certificados confiáveis adicionais
 * ("Caso Fátima" — rotação/atualização externa do app de TV autorizado).
 */
data class AuthorizedTvApp(
    val packageName: String,
    val expectedCertSha256: String,
    val displayName: String = packageName,
    val vpnAuthorized: Boolean = true,
    val isPrimaryTv: Boolean = true,
    val diagnosticEndpoints: List<String> = emptyList(),
    val trustedCertSha256s: List<String> = emptyList()
)

/**
 * Política de VPN seletiva assinada pelo backend (/api/v1/device/config).
 */
data class SignedVpnPolicy(
    val policyId: String,
    val policyVersion: Int,
    val deviceId: String,
    val tenantId: String,
    val mode: String = REQUIRED_POLICY_MODE,
    val allowedApps: List<AuthorizedTvApp>,
    val allowedEndpoints: List<String> = emptyList(),
    val issuedAtEpochMs: Long,
    val validUntilEpochMs: Long,
    val policySignature: String,
    val revoked: Boolean = false
) {
    fun isExpired(nowEpochMs: Long): Boolean = nowEpochMs > validUntilEpochMs

    companion object {
        const val REQUIRED_POLICY_MODE = "STRICT_ALLOWLIST_ON_DEMAND"
    }
}

enum class VpnServerHealth {
    HEALTHY,
    DEGRADED,
    OVERLOADED,
    OFFLINE
}

/**
 * Metadados de VPS WireGuard BR elegível (balanceamento e failover).
 */
data class VpnServerProfile(
    val id: String,
    val name: String,
    val region: String = "BR",
    val city: String = "Sao Paulo",
    val endpointHost: String,
    val wgPort: Int = 51820,
    val publicKey: String,
    val priority: Int = 1,
    val healthStatus: VpnServerHealth = VpnServerHealth.HEALTHY,
    val latencyMs: Int = 20
) {
    fun isEligible(): Boolean =
        healthStatus == VpnServerHealth.HEALTHY || healthStatus == VpnServerHealth.DEGRADED
}

/**
 * Configuração de peer WireGuard entregue por POST /api/v1/device/vpn/session/start.
 */
data class VpnPeerConfig(
    val sessionId: String,
    val server: VpnServerProfile,
    val privateKeyBase64: String,
    val addressV4: String,
    val addressV6: String? = null,
    val dnsV4: String = "1.1.1.1",
    val dnsV6: String? = null,
    val mtu: Int = 1280,
    val persistentKeepaliveSeconds: Int = 15,
    val allowedIps: List<String> = listOf("0.0.0.0/0", "::/0"),
    val dnsV4Secondary: String? = "9.9.9.9"
)

/**
 * Capacidades de isolamento e estado de VPN do firmware/dispositivo.
 */
data class DeviceCapabilities(
    val apiLevel: Int,
    val hasVpnService: Boolean = true,
    val supportsPerAppVpn: Boolean = true,
    val hasSharedUidLeakRisk: Boolean = false,
    val thirdPartyVpnActive: Boolean = false,
    val thirdPartyVpnPackage: String? = null,
    val alwaysOnVpnEnabled: Boolean = false,
    val lockdownEnabled: Boolean = false
)

/**
 * Classificação diagnóstica honesta (nunca afirma bloqueio de operadora sem evidência).
 */
enum class DiagnosticCategory {
    DIRECT_OK,
    NETWORK_OFFLINE,
    DNS_FAILURE,
    AUTH_FAILURE,
    TV_SERVER_DOWN,
    DIRECT_ROUTE_FAILURE_ELIGIBLE,
    VPN_SERVER_UNAVAILABLE,
    POLICY_RESTRICTED,
    UNSUPPORTED_DEVICE,
    UNKNOWN_ERROR
}

data class DiagnosticResult(
    val category: DiagnosticCategory,
    val internetReachable: Boolean,
    val dnsOk: Boolean,
    val tvEndpointsReachableDirect: Boolean,
    val directLatencyMs: Long? = null,
    val httpStatusCode: Int? = null,
    val evidenceCode: String,
    val message: String,
    val timestampEpochMs: Long
)

enum class VpnEndReason {
    DIRECT_RECOVERED,
    TV_APP_CLOSED,
    INACTIVITY_TIMEOUT,
    LICENSE_SUSPENDED,
    LICENSE_EXPIRED,
    LICENSE_REVOKED,
    APK_UNINSTALLED,
    APK_REPLACED,
    POLICY_REVOKED,
    POLICY_INVALID,
    PERMISSION_REVOKED,
    NETWORK_LOST,
    THIRD_PARTY_VPN_CONFLICT,
    MANUAL_STOP,
    VALIDATION_FAILED,
    GUARD_REJECTED
}

/**
 * Evento de transição para telemetria (/api/v1/device/connectivity-events).
 */
data class ConnectivityEvent(
    val previousState: SmartConnectionState,
    val newState: SmartConnectionState,
    val reasonCode: String,
    val directOk: Boolean,
    val vpnActive: Boolean,
    val details: Map<String, String> = emptyMap(),
    val occurredAtEpochMs: Long
)

/**
 * Telemetria final de sessão VPN (/api/v1/device/vpn/session/end).
 */
data class VpnSessionTelemetry(
    val sessionId: String,
    val serverId: String,
    val endReason: VpnEndReason,
    val rxBytes: Long,
    val txBytes: Long,
    val recoveryConfirmed: Boolean,
    val unnecessaryActivationFlag: Boolean,
    val allowedPackages: Set<String>,
    val startedAtEpochMs: Long,
    val endedAtEpochMs: Long
)

/**
 * Evento de segurança gerado quando há tentativa de violação de isolamento ou política.
 */
data class SecurityAuditEvent(
    val eventType: String,
    val severity: String,
    val packageName: String? = null,
    val details: String,
    val occurredAtEpochMs: Long
)

data class TrafficStats(
    val rxBytes: Long = 0L,
    val txBytes: Long = 0L
)

/**
 * Snapshot imutável observável pela UI do NewLauncher TV.
 */
data class SmartConnectionSnapshot(
    val state: SmartConnectionState,
    val activeTvPackage: String?,
    val vpnActive: Boolean,
    val vpnAllowedPackages: Set<String>,
    val activeSessionId: String?,
    val activeServerId: String?,
    val directOk: Boolean,
    val pendingSafeRecoveryDisconnect: Boolean,
    val controlPlaneOffline: Boolean,
    val alwaysOnEnabled: Boolean,
    val lockdownEnabled: Boolean,
    val lastReasonCode: String,
    val lastUpdatedEpochMs: Long
)
