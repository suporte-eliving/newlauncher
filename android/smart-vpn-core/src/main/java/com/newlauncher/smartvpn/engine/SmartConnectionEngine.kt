package com.newlauncher.smartvpn.engine

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.DiagnosticCategory
import com.newlauncher.smartvpn.model.DiagnosticResult
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
import com.newlauncher.smartvpn.player.PlayerEventType
import com.newlauncher.smartvpn.player.PlayerSignal
import com.newlauncher.smartvpn.player.PlayerSignalAuthenticator
import com.newlauncher.smartvpn.policy.GuardEvaluationResult
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import com.newlauncher.smartvpn.tunnel.TunnelStartResult
import com.newlauncher.smartvpn.tunnel.VpnTunnelAdapter
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.ArrayDeque
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.min
import kotlin.math.pow

/**
 * Smart Connection Engine do NewLauncher v2.0 (Seções 6, 7 e 8).
 *
 * REGRAS FUNDAMENTAIS:
 * 1. Conexão direta SEMPRE tem prioridade absoluta: abrir o app de TV ou ligar a TV Box NUNCA ativa VPN automaticamente.
 * 2. Always-on VPN e lockdown permanecem DESLIGADOS por padrão.
 * 3. VPN seletiva só é ativada após diagnóstico honesto comprovando falha específica de rota direta,
 *    respeitando debounce, histerese, backoff exponencial, limite de reconexões, proteção anti-loop
 *    e aprovação integral dos 8 Guardiões Obrigatórios (Seção 5).
 * 4. Desativação Automática Segura (Seção 8): verifica periodicamente a rota direta enquanto `VPN_ACTIVE`
 *    e desconecta em momento seguro assim que a rota direta voltar saudável, confirmando a retomada.
 * 5. Encerramento imediato ao fechar app TV, inatividade, suspensão/expiração/revogação de licença,
 *    remoção/substituição do APK, revogação de política/permissão ou queda de internet.
 */
class SmartConnectionEngine(
    private val guard: SelectiveVpnGuard,
    private val tunnelAdapter: VpnTunnelAdapter,
    private val diagnosticProbe: ExternalAppDiagnosticProbe,
    private val sessionCoordinator: VpnSessionCoordinator,
    private val playerAuthenticator: PlayerSignalAuthenticator,
    private val builderGatewayForPreChecks: VpnBuilderGateway? = null,
    private val config: SmartConnectionConfig = SmartConnectionConfig(),
    private val clock: ClockProvider = SystemClockProvider
) {

    private var currentState: SmartConnectionState = SmartConnectionState.DIRECT_OK
    private var currentPolicy: SignedVpnPolicy? = null
    private var currentLicense: LicenseSnapshot? = null
    private var currentCapabilities: DeviceCapabilities = DeviceCapabilities(
        apiLevel = 21,
        alwaysOnVpnEnabled = ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT,
        lockdownEnabled = ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT
    )
    private var availableServers: List<VpnServerProfile> = emptyList()

    private var activeTvPackage: String? = null
    private var isActivelyPlaying: Boolean = false
    private var lastSafeTransitionPoint: Boolean = true
    private var lastActivityEpochMs: Long = clock.nowEpochMs()

    private var activeSessionId: String? = null
    private var activeServerId: String? = null
    private var activeSessionStartedEpochMs: Long = 0L
    private var activeSessionAllowedPackages: Set<String> = emptySet()
    private var pendingSafeRecoveryDisconnect: Boolean = false
    private var controlPlaneOffline: Boolean = false
    private var lastReasonCode: String = "ENGINE_INITIALIZED_DIRECT"
    @Volatile
    private var manualVpnSessionActive: Boolean = false
    @Volatile
    private var persistentFixedModeEnabled: Boolean = config.persistentFixedMode

    // Controles de estabilidade (debounce, histerese, backoff, cache, anti-loop, cancelamento)
    private var consecutiveRouteFailures: Int = 0
    private var consecutiveDirectRecoveries: Int = 0
    private var lastFailureEventEpochMs: Long = 0L
    private var reconnectAttempts: Int = 0
    private var nextAllowedConnectEpochMs: Long = 0L
    private var lastRecoveryCheckEpochMs: Long = 0L
    private var currentDirectRecoveryIntervalMs: Long = config.directRecoveryCheckIntervalMs
    private var lastObservedTrafficBytes: Long = 0L
    private var lastTrafficCheckEpochMs: Long = 0L
    private var lowTrafficSinceEpochMs: Long? = null
    private var cachedDiagnostic: DiagnosticResult? = null
    private var cachedDiagnosticPackage: String? = null
    private val activationTimestamps = ArrayDeque<Long>()
    private val probeGeneration = AtomicLong(0L)

    // Histórico auditável
    private val _connectivityEvents = mutableListOf<ConnectivityEvent>()
    val connectivityEvents: List<ConnectivityEvent> get() = _connectivityEvents.toList()

    private val _completedSessions = mutableListOf<VpnSessionTelemetry>()
    val completedSessions: List<VpnSessionTelemetry> get() = _completedSessions.toList()

    private val _securityEvents = mutableListOf<SecurityAuditEvent>()
    val securityEvents: List<SecurityAuditEvent> get() = _securityEvents.toList()

    private val _snapshotFlow = MutableStateFlow(buildSnapshot())
    val snapshotFlow: StateFlow<SmartConnectionSnapshot> = _snapshotFlow.asStateFlow()

    val state: SmartConnectionState get() = currentState
    val isPendingSafeRecoveryDisconnect: Boolean get() = pendingSafeRecoveryDisconnect
    val isManualVpnSessionActive: Boolean get() = manualVpnSessionActive
    val isPersistentFixedModeEnabled: Boolean get() = persistentFixedModeEnabled

    @Synchronized
    fun setPersistentFixedMode(enabled: Boolean) {
        persistentFixedModeEnabled = enabled
        publishSnapshot()
    }
    val currentReconnectAttempts: Int get() = reconnectAttempts
    val currentBackoffUntilEpochMs: Long get() = nextAllowedConnectEpochMs
    val currentDirectRecoveryCheckIntervalMs: Long get() = currentDirectRecoveryIntervalMs

    @Synchronized
    fun hasSignedPolicyForPackage(packageName: String): Boolean {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return false
        val policy = currentPolicy ?: return false
        if (currentLicense == null) return false
        if (policy.revoked || policy.isExpired(clock.nowEpochMs())) return false
        return findAuthorizedApp(normalized) != null
    }

    @Synchronized
    fun hasAvailableVpnServers(): Boolean = availableServers.any { it.isEligible() }

    /**
     * [v5.0.0] Executa a sonda estruturada de bloqueio de operadora (DNS vs DoH + rota direta)
     * para os endpoints configurados do aplicativo de TV autorizado (ou fallback do servidor de controle).
     */
    @Synchronized
    fun runIspBlockProbeForPackage(packageName: String?): IspBlockProbeSnapshot {
        val norm = packageName?.let { ProtectedAppsPolicy.normalizePackageName(it) }.orEmpty()
        val app = if (norm.isNotEmpty()) findAuthorizedApp(norm) else null
        val endpoints = when {
            app != null -> resolveEndpointsForApp(app)
            else -> currentPolicy?.allowedApps?.firstOrNull { it.vpnAuthorized }?.let { resolveEndpointsForApp(it) }
                ?: currentPolicy?.allowedEndpoints.orEmpty()
        }
        return diagnosticProbe.runIspBlockProbe(endpoints, clock.nowEpochMs())
    }

    // =========================================================================
    // Atualização de contexto (Política, Licença, Capacidades, Servidores, Painel)
    // =========================================================================

    @Synchronized
    fun updatePolicy(policy: SignedVpnPolicy?) {
        val previous = currentPolicy
        currentPolicy = policy
        invalidateProbeCache()
        val now = clock.nowEpochMs()

        if (tunnelAdapter.isTunnelActive()) {
            val activePackages = tunnelAdapter.getActiveAllowedPackages()
            if (policy == null) {
                stopActiveTunnel(VpnEndReason.POLICY_REVOKED, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, "POLICY_REMOVED_WHILE_ACTIVE")
                return
            }
            val evaluation = guard.evaluatePreConditions(
                policy = policy,
                license = currentLicense,
                capabilities = currentCapabilities,
                builderGateway = builderGatewayForPreChecks,
                targetPackagesFilter = activePackages,
                nowEpochMs = now,
                controlPlaneOffline = controlPlaneOffline
            )
            if (evaluation is GuardEvaluationResult.Denied) {
                val endReason = if (policy.revoked) VpnEndReason.POLICY_REVOKED else VpnEndReason.POLICY_INVALID
                emitSecurityEvents(evaluation.securityEvents)
                stopActiveTunnel(endReason, recoveryConfirmed = false, unnecessary = false)
                transitionTo(evaluation.resultingState, evaluation.violations.first().code)
                return
            }
            // Se o pacote ativo mudou de certificado ou saiu da política, encerra imediatamente
            val approved = (evaluation as GuardEvaluationResult.Approved).approvedPackages
            if (!approved.containsAll(activePackages) || previous?.policyVersion != policy.policyVersion && approved != activePackages) {
                stopActiveTunnel(VpnEndReason.POLICY_REVOKED, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, "POLICY_ALLOWLIST_CHANGED")
            }
        }
    }

    @Synchronized
    fun updateLicense(license: LicenseSnapshot?) {
        currentLicense = license
        val now = clock.nowEpochMs()
        if (tunnelAdapter.isTunnelActive()) {
            if (license == null || !license.isValid(now, controlPlaneOffline)) {
                val endReason = when (license?.status) {
                    LicenseStatus.SUSPENDED -> VpnEndReason.LICENSE_SUSPENDED
                    LicenseStatus.EXPIRED -> VpnEndReason.LICENSE_EXPIRED
                    LicenseStatus.REVOKED -> VpnEndReason.LICENSE_REVOKED
                    else -> VpnEndReason.LICENSE_EXPIRED
                }
                stopActiveTunnel(endReason, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, "LICENSE_INVALIDATED_${endReason.name}")
            }
        }
    }

    @Synchronized
    fun updateCapabilities(capabilities: DeviceCapabilities) {
        currentCapabilities = capabilities
        if (tunnelAdapter.isTunnelActive()) {
            if (capabilities.thirdPartyVpnActive) {
                stopActiveTunnel(VpnEndReason.THIRD_PARTY_VPN_CONFLICT, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, "THIRD_PARTY_VPN_CONFLICT")
            } else if (!capabilities.hasVpnService || !capabilities.supportsPerAppVpn || capabilities.hasSharedUidLeakRisk) {
                stopActiveTunnel(VpnEndReason.GUARD_REJECTED, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.UNSUPPORTED_DEVICE, "CAPABILITIES_UNSUPPORTED")
            }
        }
    }

    @Synchronized
    fun updateAvailableServers(servers: List<VpnServerProfile>) {
        availableServers = servers.sortedWith(compareBy<VpnServerProfile> { it.priority }.thenBy { it.latencyMs })
    }

    /**
     * Marca o painel administrativo/backend como indisponível ou disponível.
     * REGRA CRÍTICA (T30): queda do painel JAMAIS deve ativar VPN indevidamente!
     */
    @Synchronized
    fun setControlPlaneOffline(offline: Boolean) {
        controlPlaneOffline = offline
        val now = clock.nowEpochMs()
        if (offline && tunnelAdapter.isTunnelActive()) {
            // Se já estiver com VPN ativa e a licença/política local expirou além da carência offline, encerra!
            val licenseStillValid = currentLicense?.isValid(now, controlPlaneOffline = true) == true
            val policyStillValid = currentPolicy?.let { !it.revoked && !it.isExpired(now) } == true
            if (!licenseStillValid || !policyStillValid) {
                stopActiveTunnel(
                    if (!licenseStillValid) VpnEndReason.LICENSE_EXPIRED else VpnEndReason.POLICY_INVALID,
                    recoveryConfirmed = false,
                    unnecessary = false
                )
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, "OFFLINE_GRACE_OR_POLICY_EXPIRED")
                return
            }
        }
        publishSnapshot()
    }

    // =========================================================================
    // Eventos de Abertura de Apps, Modalidade A e Modalidade B
    // =========================================================================

    /**
     * Chamado quando o usuário abre um aplicativo de TV.
     * Conexão direta é SEMPRE testada primeiro; abrir TV NUNCA liga VPN automaticamente!
     */
    @Synchronized
    fun onTvAppOpened(packageName: String): SmartConnectionState {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        lastActivityEpochMs = clock.nowEpochMs()

        // Aplicativos protegidos ou não autorizados NUNCA disparam VPN
        if (ProtectedAppsPolicy.isProtected(normalized)) {
            onNonAuthorizedAppOpened(normalized)
            return currentState
        }

        val authorizedApp = findAuthorizedApp(normalized)
        if (authorizedApp == null) {
            onNonAuthorizedAppOpened(normalized)
            return currentState
        }

        // Troca de app de TV autorizado enquanto túnel antigo estava em outro app -> encerra túnel antigo
        if (tunnelAdapter.isTunnelActive() && normalized !in tunnelAdapter.getActiveAllowedPackages()) {
            stopActiveTunnel(VpnEndReason.TV_APP_CLOSED, recoveryConfirmed = false, unnecessary = false)
        }

        activeTvPackage = normalized
        lastSafeTransitionPoint = true
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0

        // Prioridade absoluta à conexão direta
        return evaluateExternalTvAppHealth(normalized, forceProbe = true)
    }

    /**
     * Chamado quando o usuário abre um aplicativo não autorizado (Netflix, Prime, YouTube,
     * navegador, Play Store, tela do NewLauncher, updates, banners, etc.).
     * JAMAIS ativa VPN nem inclui esse pacote no túnel — e encerra imediatamente qualquer
     * túnel seletivo ativo do app de TV ao sair para outro app.
     */
    @Synchronized
    fun onNonAuthorizedAppOpened(packageName: String) {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        val isProtected = ProtectedAppsPolicy.isProtected(normalized)
        if (isProtected && normalized in tunnelAdapter.getActiveAllowedPackages()) {
            emitSecurityEvents(
                listOf(
                    SecurityAuditEvent(
                        eventType = "PROTECTED_APP_DETECTED_IN_TUNNEL",
                        severity = "CRITICAL",
                        packageName = normalized,
                        details = "Pacote protegido detectado; túnel encerrado imediatamente.",
                        occurredAtEpochMs = clock.nowEpochMs()
                    )
                )
            )
            manualVpnSessionActive = false
            isActivelyPlaying = false
            pendingSafeRecoveryDisconnect = false
            stopActiveTunnel(VpnEndReason.GUARD_REJECTED, recoveryConfirmed = false, unnecessary = true)
            activeTvPackage = null
            transitionTo(SmartConnectionState.POLICY_RESTRICTED, "PROTECTED_APP_TEARDOWN")
            return
        }
        if (tunnelAdapter.isTunnelActive()) {
            // Modo Fixo 24h (Fire VPN): mantém o túnel seletivo exclusivamente no app de TV autorizado
            // mesmo ao navegar na Home da Amazon ou abrir YouTube/Netflix/Prime (100% fora do túnel por UID).
            if (persistentFixedModeEnabled && manualVpnSessionActive) {
                publishSnapshot()
                return
            }
            manualVpnSessionActive = false
            isActivelyPlaying = false
            lastSafeTransitionPoint = true
            pendingSafeRecoveryDisconnect = false
            consecutiveRouteFailures = 0
            consecutiveDirectRecoveries = 0
            stopActiveTunnel(VpnEndReason.TV_APP_CLOSED, recoveryConfirmed = false, unnecessary = false)
            activeTvPackage = null
            transitionTo(
                SmartConnectionState.DIRECT_OK,
                if (isProtected) "PROTECTED_APP_FOREGROUND_VPN_OFF" else "NON_AUTHORIZED_APP_OPENED_VPN_OFF"
            )
            return
        }
        publishSnapshot()
    }

    /**
     * Alias explícito para entrada de app protegido ou não autorizado em primeiro plano.
     */
    @Synchronized
    fun onProtectedOrOtherAppForeground(packageName: String): SmartConnectionState {
        onNonAuthorizedAppOpened(packageName)
        return currentState
    }

    /**
     * Recebe um sinal autenticado de um player com integração (Modalidade A).
     */
    @Synchronized
    fun onPlayerSignal(signal: PlayerSignal): SmartConnectionState {
        val now = clock.nowEpochMs()
        val validation = playerAuthenticator.verify(signal, currentPolicy, now)
        if (!validation.accepted) {
            emitSecurityEvents(
                listOf(
                    SecurityAuditEvent(
                        eventType = "PLAYER_SIGNAL_REJECTED",
                        severity = "WARNING",
                        packageName = signal.packageName,
                        details = "${validation.code}: ${validation.message}",
                        occurredAtEpochMs = now
                    )
                )
            )
            return currentState
        }

        val normalizedPkg = ProtectedAppsPolicy.normalizePackageName(signal.packageName)
        activeTvPackage = normalizedPkg
        lastActivityEpochMs = now
        lastSafeTransitionPoint = signal.isSafeTransitionPoint

        return when (signal.eventType) {
            PlayerEventType.PLAYING -> {
                isActivelyPlaying = true
                if (!tunnelAdapter.isTunnelActive()) {
                    consecutiveRouteFailures = 0
                    transitionTo(SmartConnectionState.DIRECT_OK, "PLAYER_PLAYING_DIRECT")
                } else {
                    publishSnapshot()
                    currentState
                }
            }
            PlayerEventType.RECOVERED -> {
                if (tunnelAdapter.isTunnelActive()) {
                    if (pendingSafeRecoveryDisconnect && signal.isSafeTransitionPoint) {
                        executeSafeRecoveryDisconnect("PLAYER_RECOVERED_SAFE_POINT")
                    } else {
                        publishSnapshot()
                        currentState
                    }
                } else {
                    consecutiveRouteFailures = 0
                    transitionTo(SmartConnectionState.DIRECT_OK, "PLAYER_RECOVERED_DIRECT")
                }
            }
            PlayerEventType.STOPPED -> {
                isActivelyPlaying = false
                lastSafeTransitionPoint = true
                if (tunnelAdapter.isTunnelActive() && pendingSafeRecoveryDisconnect) {
                    executeSafeRecoveryDisconnect("PLAYER_STOPPED_SAFE_DISCONNECT")
                } else if (tunnelAdapter.isTunnelActive()) {
                    stopActiveTunnel(VpnEndReason.TV_APP_CLOSED, recoveryConfirmed = false, unnecessary = false)
                    transitionTo(SmartConnectionState.DIRECT_OK, "PLAYER_STOPPED_VPN_OFF")
                } else {
                    transitionTo(SmartConnectionState.DIRECT_OK, "PLAYER_STOPPED")
                }
            }
            PlayerEventType.AUTH_ERROR -> {
                isActivelyPlaying = false
                consecutiveRouteFailures = 0
                if (tunnelAdapter.isTunnelActive()) {
                    stopActiveTunnel(VpnEndReason.VALIDATION_FAILED, recoveryConfirmed = false, unnecessary = true)
                }
                transitionTo(
                    SmartConnectionState.AUTHENTICATION_FAILURE,
                    signal.errorCode ?: "PLAYER_AUTH_ERROR"
                )
            }
            PlayerEventType.BUFFERING,
            PlayerEventType.CONNECTION_ERROR,
            PlayerEventType.NETWORK_ROUTE_ERROR -> {
                if (tunnelAdapter.isTunnelActive()) {
                    publishSnapshot()
                    currentState
                } else {
                    evaluateExternalTvAppHealth(
                        packageName = normalizedPkg,
                        forceProbe = true,
                        triggerHint = signal.eventType.name
                    )
                }
            }
        }
    }

    /**
     * Modalidade B (e verificação leve compartilhada): avalia a saúde da rota direta
     * para o aplicativo comercial de TV autorizado, com debounce, cache, histerese
     * e cancelamento de probes obsoletos.
     */
    @Synchronized
    fun evaluateExternalTvAppHealth(
        packageName: String,
        forceProbe: Boolean = false,
        triggerHint: String = "EXTERNAL_PROBE"
    ): SmartConnectionState {
        val now = clock.nowEpochMs()
        val normalizedPkg = ProtectedAppsPolicy.normalizePackageName(packageName)

        // Proteção absoluta contra pacotes protegidos/não autorizados
        if (ProtectedAppsPolicy.isProtected(normalizedPkg)) {
            emitSecurityEvents(
                listOf(
                    SecurityAuditEvent(
                        eventType = "PROTECTED_APP_DIAGNOSTIC_IGNORED",
                        severity = "WARNING",
                        packageName = normalizedPkg,
                        details = "Diagnóstico para ativação de VPN ignorado para pacote protegido '$normalizedPkg'.",
                        occurredAtEpochMs = now
                    )
                )
            )
            return currentState
        }

        val authorizedApp = findAuthorizedApp(normalizedPkg)
        if (authorizedApp == null) {
            // Checa se a política inteira tem alguma violação crítica (ex.: política contém protegido ou inválida)
            val preCheck = guard.evaluatePreConditions(
                policy = currentPolicy,
                license = currentLicense,
                capabilities = currentCapabilities,
                builderGateway = builderGatewayForPreChecks,
                targetPackagesFilter = setOf(normalizedPkg),
                nowEpochMs = now,
                controlPlaneOffline = controlPlaneOffline
            )
            if (preCheck is GuardEvaluationResult.Denied) {
                emitSecurityEvents(preCheck.securityEvents)
                return transitionTo(preCheck.resultingState, preCheck.violations.first().code)
            }
            return transitionTo(SmartConnectionState.POLICY_RESTRICTED, "APP_NOT_AUTHORIZED")
        }

        activeTvPackage = normalizedPkg
        lastActivityEpochMs = now

        if (tunnelAdapter.isTunnelActive()) {
            return currentState
        }

        val generation = probeGeneration.incrementAndGet()
        transitionTo(SmartConnectionState.DIRECT_CHECKING, "CHECKING_DIRECT_$triggerHint")

        val endpoints = resolveEndpointsForApp(authorizedApp)
        val diagnostic = obtainDiagnosticWithCache(normalizedPkg, endpoints, now, forceProbe)

        // Cancelamento de testes obsoletos: se outro evento avançou a geração, ignora este resultado
        if (probeGeneration.get() != generation) {
            return currentState
        }

        return handleDirectDiagnosticResult(normalizedPkg, authorizedApp, diagnostic, now)
    }

    /**
     * Invalida testes/sondagens em andamento obsoletos.
     */
    fun cancelPendingProbes() {
        probeGeneration.incrementAndGet()
        invalidateProbeCache()
    }

    /**
     * Modo Turbo (v4.3.1): ativa a VPN seletiva sob demanda (1 clique do usuário ou comando remoto
     * `ENABLE_TV_VPN`) EXCLUSIVAMENTE para o aplicativo de TV autorizado, passando obrigatoriamente
     * pelos 8 Guardiões do [SelectiveVpnGuard] e lista positiva estrita (`addAllowedApplication` /
     * `includeApplications`).
     *
     * Funciona inclusive para apps fechados sem `diagnostic_endpoints` públicos (ex.: UniTV em
     * operadoras Claro/NET Brasil), mantendo o desligamento automático ao sair/fechar o app de TV,
     * abrir app protegido, apagar a tela, ficar ocioso ou perder licença.
     */
    @Synchronized
    fun activateSelectiveVpnManually(
        packageName: String,
        triggerHint: String = "MANUAL_USER_BOOST"
    ): SmartConnectionState {
        val now = clock.nowEpochMs()
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) {
            return transitionTo(
                SmartConnectionState.POLICY_RESTRICTED,
                "EMPTY_TARGET_PACKAGE",
                mapOf("message" to "Aplicativo de TV não informado para o Modo Turbo.")
            )
        }

        // Proteção inviolável contra aplicativos protegidos (YouTube, Netflix, Prime, Sistema, NewLauncher)
        if (ProtectedAppsPolicy.isProtected(normalized)) {
            emitSecurityEvents(
                listOf(
                    SecurityAuditEvent(
                        eventType = "SECURITY_POLICY_VIOLATION",
                        severity = "CRITICAL",
                        packageName = normalized,
                        details = ProtectedAppsPolicy.getProtectionReason(normalized)
                            ?: "Tentativa de ativação manual de VPN para pacote protegido '$normalized' bloqueada.",
                        occurredAtEpochMs = now
                    )
                )
            )
            return transitionTo(
                SmartConnectionState.POLICY_RESTRICTED,
                "PROTECTED_APP_REJECTED",
                mapOf("message" to "O Modo Turbo funciona somente para o aplicativo de TV autorizado.")
            )
        }

        // Exige licença e política assinada carregadas antes de prosseguir
        if (currentLicense == null || currentPolicy == null) {
            return transitionTo(
                SmartConnectionState.POLICY_RESTRICTED,
                "POLICY_OR_LICENSE_MISSING",
                mapOf("message" to "Política ou licença VPN ainda não sincronizada. Aguarde alguns segundos e tente novamente.")
            )
        }

        // Se o túnel já estiver ativo exatamente para este App de TV, apenas confirma Modo Turbo ativo
        if (tunnelAdapter.isTunnelActive() && normalized in tunnelAdapter.getActiveAllowedPackages()) {
            activeTvPackage = normalized
            lastActivityEpochMs = now
            manualVpnSessionActive = true
            return if (currentState != SmartConnectionState.VPN_ACTIVE) {
                transitionTo(SmartConnectionState.VPN_ACTIVE, "MANUAL_BOOST_ALREADY_ACTIVE")
            } else {
                publishSnapshot()
                SmartConnectionState.VPN_ACTIVE
            }
        }

        // Se havia túnel ativo para outro app, encerra antes de subir para o alvo atual
        if (tunnelAdapter.isTunnelActive()) {
            stopActiveTunnel(VpnEndReason.TV_APP_CLOSED, recoveryConfirmed = false, unnecessary = false)
        }

        // Verifica se há conectividade física com a internet
        if (!diagnosticProbe.isInternetReachable()) {
            return transitionTo(
                SmartConnectionState.NETWORK_OFFLINE,
                "NETWORK_OFFLINE_MANUAL_BOOST",
                mapOf("message" to "Sem internet na TV Box. Verifique o Wi-Fi ou cabo de rede.")
            )
        }

        // Avalia TODOS os 8 Guardiões obrigatórios (Guardiões 1..6 e 8 + anti-conflito 3rd-party VPN)
        val guardResult = guard.evaluatePreConditions(
            policy = currentPolicy,
            license = currentLicense,
            capabilities = currentCapabilities,
            builderGateway = builderGatewayForPreChecks,
            targetPackagesFilter = setOf(normalized),
            nowEpochMs = now,
            controlPlaneOffline = controlPlaneOffline
        )
        if (guardResult is GuardEvaluationResult.Denied) {
            emitSecurityEvents(guardResult.securityEvents)
            return transitionTo(guardResult.resultingState, guardResult.violations.first().code)
        }

        val approvedPackages = (guardResult as GuardEvaluationResult.Approved).approvedPackages

        // Seleciona VPS WireGuard saudável (BR São Paulo + failover)
        val chosenServer = selectHealthyServer()
            ?: return transitionTo(SmartConnectionState.VPN_FAILED, "NO_HEALTHY_VPN_SERVER")

        // Solicita sessão WireGuard ao backend (respeitando lista positiva estrita)
        val peerConfig = runCatching {
            sessionCoordinator.requestVpnPeerSession(chosenServer, approvedPackages)
        }.getOrNull() ?: return transitionTo(SmartConnectionState.VPN_FAILED, "VPN_PEER_ALLOCATION_FAILED")

        // Sobe túnel seletivo exclusivamente para approvedPackages (Guardião 7 + permissão VpnService)
        transitionTo(SmartConnectionState.VPN_CONNECTING, "CONNECTING_MANUAL_${chosenServer.id}")
        val startResult = tunnelAdapter.startSelectiveTunnel(
            peerConfig = peerConfig,
            policy = currentPolicy,
            license = currentLicense,
            capabilities = currentCapabilities,
            targetPackagesFilter = approvedPackages,
            nowEpochMs = now,
            controlPlaneOffline = controlPlaneOffline
        )

        return when (startResult) {
            is TunnelStartResult.PermissionRequired -> {
                transitionTo(SmartConnectionState.VPN_PERMISSION_REQUIRED, "VPN_PERMISSION_REQUIRED")
            }
            is TunnelStartResult.BlockedByGuard -> {
                emitSecurityEvents(startResult.securityEvents)
                transitionTo(startResult.resultingState, startResult.reasonCode)
            }
            is TunnelStartResult.Failed -> {
                transitionTo(SmartConnectionState.VPN_FAILED, startResult.reasonCode)
            }
            is TunnelStartResult.Started -> {
                activeTvPackage = normalized
                lastActivityEpochMs = now
                activeSessionId = startResult.sessionId
                activeServerId = startResult.serverId
                activeSessionStartedEpochMs = now
                activeSessionAllowedPackages = startResult.allowedPackages
                lastRecoveryCheckEpochMs = now
                currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
                val initialStats = tunnelAdapter.getTrafficStats()
                lastObservedTrafficBytes = (initialStats.rxBytes + initialStats.txBytes).coerceAtLeast(0L)
                lastTrafficCheckEpochMs = now
                lowTrafficSinceEpochMs = null
                pendingSafeRecoveryDisconnect = false
                consecutiveDirectRecoveries = 0

                val authorizedApp = findAuthorizedApp(normalized)
                val endpoints = authorizedApp?.let { resolveEndpointsForApp(it) }.orEmpty()

                if (endpoints.isEmpty()) {
                    // App fechado sem diagnostic_endpoints públicos (ex.: UniTV): considera túnel validado!
                    manualVpnSessionActive = true
                    reconnectAttempts = 0
                    nextAllowedConnectEpochMs = 0L
                    transitionTo(
                        SmartConnectionState.VPN_ACTIVE,
                        "MANUAL_BOOST_TUNNEL_UP",
                        mapOf("trigger" to triggerHint)
                    )
                } else {
                    transitionTo(SmartConnectionState.VPN_VALIDATING, "VALIDATING_TV_ENDPOINTS_VIA_VPN")
                    val validation = diagnosticProbe.validateViaVpn(endpoints)
                    if (validation.reachable) {
                        manualVpnSessionActive = true
                        reconnectAttempts = 0
                        nextAllowedConnectEpochMs = 0L
                        transitionTo(
                            SmartConnectionState.VPN_ACTIVE,
                            "VPN_SELECTIVE_VALIDATED",
                            mapOf("trigger" to triggerHint)
                        )
                    } else {
                        stopActiveTunnel(
                            reason = VpnEndReason.VALIDATION_FAILED,
                            recoveryConfirmed = false,
                            unnecessary = true
                        )
                        val httpCode = validation.httpStatusCode
                        if (httpCode == 401 || httpCode == 403) {
                            transitionTo(SmartConnectionState.AUTHENTICATION_FAILURE, "VPN_VALIDATION_AUTH_$httpCode")
                        } else if (validation.serverGlobalOutageSuspected || (httpCode != null && httpCode in 500..599) || !validation.timeoutOrReset) {
                            transitionTo(SmartConnectionState.SERVICE_UNAVAILABLE, validation.errorCode ?: "TV_SERVER_DOWN_CONFIRMED")
                        } else {
                            transitionTo(SmartConnectionState.VPN_FAILED, validation.errorCode ?: "VPN_VALIDATION_FAILED")
                        }
                    }
                }
            }
        }
    }

    /**
     * Desconecta imediatamente o túnel seletivo ativo (botão Modo Turbo, comando remoto ou teardown manual)
     * e retorna para conexão direta padrão (`DIRECT_OK`).
     */
    @Synchronized
    fun disconnectVpn(reason: VpnEndReason = VpnEndReason.MANUAL_STOP): SmartConnectionState {
        manualVpnSessionActive = false
        isActivelyPlaying = false
        lastSafeTransitionPoint = true
        pendingSafeRecoveryDisconnect = false
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0
        if (tunnelAdapter.isTunnelActive()) {
            stopActiveTunnel(reason, recoveryConfirmed = false, unnecessary = false)
        }
        return transitionTo(SmartConnectionState.DIRECT_OK, "VPN_DISCONNECTED_${reason.name}")
    }

    // =========================================================================
    // Seção 8: Desativação Automática Segura & Eventos de Teardown
    // =========================================================================

    /**
     * Enquanto `VPN_ACTIVE`, verifica periodicamente se a rota direta voltou saudável.
     * Só desconecta em momento seguro (evita cortar vídeo no meio da reprodução contínua).
     */
    @Synchronized
    fun runPeriodicDirectRecoveryCheck(
        isSafeMomentNow: Boolean = false,
        forceCheck: Boolean = false
    ): SmartConnectionState {
        if (currentState != SmartConnectionState.VPN_ACTIVE || !tunnelAdapter.isTunnelActive()) {
            return currentState
        }
        val now = clock.nowEpochMs()
        if (forceCheck) {
            currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
        } else if ((now - lastRecoveryCheckEpochMs) < currentDirectRecoveryIntervalMs) {
            return currentState
        }
        lastRecoveryCheckEpochMs = now

        val pkg = activeTvPackage ?: tunnelAdapter.getActiveAllowedPackages().firstOrNull() ?: return currentState
        val app = findAuthorizedApp(pkg) ?: return currentState
        val endpoints = resolveEndpointsForApp(app)

        if (manualVpnSessionActive) {
            // [P0-9] Sessão manual (Modo Turbo): NUNCA executa executeSafeRecoveryDisconnect automaticamente,
            // mesmo que o app possua diagnostic_endpoints (evita cortar vídeo quando portal responde 200 direto
            // mas a CDN de vídeo está bloqueada pela operadora). Apenas verifica queda física de rede;
            // continua desligando ao fechar app, abrir app protegido, apagar tela, inatividade prolongada,
            // perder licença ou desconectar manualmente.
            if (!diagnosticProbe.isInternetReachable()) {
                stopActiveTunnel(VpnEndReason.NETWORK_LOST, recoveryConfirmed = false, unnecessary = false)
                return transitionTo(SmartConnectionState.NETWORK_OFFLINE, "NETWORK_LOST_DURING_RECOVERY_CHECK")
            }
            return currentState
        }

        transitionTo(SmartConnectionState.DIRECT_RECOVERY_CHECK, "PERIODIC_DIRECT_RECOVERY_CHECK")
        val diagnostic = diagnosticProbe.diagnoseDirectRoute(endpoints, now)

        return when (diagnostic.category) {
            DiagnosticCategory.NETWORK_OFFLINE -> {
                stopActiveTunnel(VpnEndReason.NETWORK_LOST, recoveryConfirmed = false, unnecessary = false)
                transitionTo(SmartConnectionState.NETWORK_OFFLINE, "NETWORK_LOST_DURING_RECOVERY_CHECK")
            }
            DiagnosticCategory.DIRECT_OK -> {
                currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
                consecutiveDirectRecoveries += 1
                if (consecutiveDirectRecoveries >= config.hysteresisRecoveryThreshold) {
                    val safeToDisconnect = isSafeMomentNow || !isActivelyPlaying || lastSafeTransitionPoint
                    if (safeToDisconnect) {
                        executeSafeRecoveryDisconnect("DIRECT_ROUTE_RECOVERED_SAFE")
                    } else {
                        pendingSafeRecoveryDisconnect = true
                        transitionTo(SmartConnectionState.VPN_ACTIVE, "DIRECT_RECOVERED_AWAITING_SAFE_MOMENT")
                    }
                } else {
                    transitionTo(SmartConnectionState.VPN_ACTIVE, "DIRECT_RECOVERY_HYSTERESIS_$consecutiveDirectRecoveries")
                }
            }
            else -> {
                consecutiveDirectRecoveries = 0
                pendingSafeRecoveryDisconnect = false
                currentDirectRecoveryIntervalMs = if (forceCheck) {
                    config.directRecoveryCheckIntervalMs
                } else {
                    val maxCap = maxOf(config.directRecoveryCheckIntervalMs, config.maxDirectRecoveryCheckIntervalMs)
                    val baseStep = currentDirectRecoveryIntervalMs.coerceAtLeast(config.directRecoveryCheckIntervalMs)
                    min(baseStep * 2L, maxCap)
                }
                transitionTo(SmartConnectionState.VPN_ACTIVE, "DIRECT_STILL_UNHEALTHY_${diagnostic.category.name}")
            }
        }
    }

    /**
     * Monitora tráfego real do túnel ativo para economia de banda da VPS:
     * se a taxa média permanecer abaixo de [SmartConnectionConfig.idleTrafficThresholdBytesPerSec]
     * continuamente por [SmartConnectionConfig.idleTrafficShutdownMs] (ex.: vídeo pausado/menu),
     * encerra o túnel seletivo com `VpnEndReason.INACTIVITY_TIMEOUT` (`IDLE_TRAFFIC_VPN_OFF`).
     */
    @Synchronized
    fun checkIdleTrafficShutdown(): SmartConnectionState {
        if (!tunnelAdapter.isTunnelActive()) {
            resetTrafficIdleTracking()
            return currentState
        }

        val now = clock.nowEpochMs()
        val stats = tunnelAdapter.getTrafficStats()
        val currentTotalBytes = (stats.rxBytes + stats.txBytes).coerceAtLeast(0L)

        if (lastTrafficCheckEpochMs <= 0L) {
            lastObservedTrafficBytes = currentTotalBytes
            lastTrafficCheckEpochMs = now
            lowTrafficSinceEpochMs = null
            return currentState
        }

        val elapsedMs = now - lastTrafficCheckEpochMs
        if (elapsedMs <= 0L) {
            return currentState
        }

        val previousCheckEpochMs = lastTrafficCheckEpochMs
        val deltaBytes = (currentTotalBytes - lastObservedTrafficBytes).coerceAtLeast(0L)
        val bytesPerSec = (deltaBytes.toDouble() * 1_000.0) / elapsedMs.toDouble()

        lastObservedTrafficBytes = currentTotalBytes
        lastTrafficCheckEpochMs = now

        if (persistentFixedModeEnabled && manualVpnSessionActive) {
            lowTrafficSinceEpochMs = null
            lastActivityEpochMs = now
            return currentState
        }

        val effectiveThresholdBps = if (manualVpnSessionActive) {
            config.manualIdleTrafficThresholdBytesPerSec
        } else {
            config.idleTrafficThresholdBytesPerSec
        }
        val effectiveShutdownMs = if (manualVpnSessionActive) {
            config.manualIdleTrafficShutdownMs
        } else {
            config.idleTrafficShutdownMs
        }

        if (bytesPerSec < effectiveThresholdBps.toDouble()) {
            val idleStart = lowTrafficSinceEpochMs ?: previousCheckEpochMs.also { lowTrafficSinceEpochMs = it }
            if ((now - idleStart) >= effectiveShutdownMs) {
                isActivelyPlaying = false
                pendingSafeRecoveryDisconnect = false
                resetTrafficIdleTracking()
                stopActiveTunnel(VpnEndReason.INACTIVITY_TIMEOUT, recoveryConfirmed = false, unnecessary = false)
                return transitionTo(SmartConnectionState.DIRECT_OK, "IDLE_TRAFFIC_VPN_OFF")
            }
        } else {
            lowTrafficSinceEpochMs = null
            lastActivityEpochMs = now
        }
        return currentState
    }

    /**
     * Chamado quando a tela da TV/TV Box apaga (`ACTION_SCREEN_OFF`):
     * - Se o túnel seletivo estiver ativo, encerra imediatamente para não consumir banda da VPS;
     * - Se `vpnActive == false`, reconcilia o estado em standby limpando `activeTvPackage` e
     *   saindo de estados degradados/transitórios (`DIRECT_DEGRADED`, `ROUTE_FAILURE_SUSPECTED`, etc.)
     *   para evitar ficar congelado em `PLAYING` + `DIRECT_DEGRADED` durante toda a madrugada.
     */
    @Synchronized
    fun onScreenOff(): SmartConnectionState {
        if (persistentFixedModeEnabled && manualVpnSessionActive && tunnelAdapter.isTunnelActive()) {
            cancelPendingProbes()
            publishSnapshot()
            return currentState
        }
        cancelPendingProbes()
        consecutiveRouteFailures = 0
        manualVpnSessionActive = false
        isActivelyPlaying = false
        lastSafeTransitionPoint = true
        pendingSafeRecoveryDisconnect = false
        consecutiveDirectRecoveries = 0
        resetTrafficIdleTracking()

        if (tunnelAdapter.isTunnelActive()) {
            activeTvPackage = null
            stopActiveTunnel(VpnEndReason.INACTIVITY_TIMEOUT, recoveryConfirmed = false, unnecessary = false)
            return transitionTo(SmartConnectionState.DIRECT_OK, "SCREEN_OFF_VPN_OFF")
        }

        val hadActiveTv = activeTvPackage != null
        activeTvPackage = null
        val shouldResetToDirect = currentState == SmartConnectionState.DIRECT_DEGRADED ||
            currentState == SmartConnectionState.DIRECT_CHECKING ||
            currentState == SmartConnectionState.ROUTE_FAILURE_SUSPECTED ||
            currentState == SmartConnectionState.ROUTE_RECOVERY_ELIGIBLE ||
            currentState == SmartConnectionState.VPN_CONNECTING ||
            currentState == SmartConnectionState.VPN_VALIDATING ||
            currentState == SmartConnectionState.VPN_FAILED

        if (shouldResetToDirect) {
            return transitionTo(SmartConnectionState.DIRECT_OK, "SCREEN_OFF_STANDBY_RESET")
        }
        if (hadActiveTv) {
            publishSnapshot()
        }
        return currentState
    }

    /**
     * Chamado quando a tela da TV/TV Box liga novamente (`ACTION_SCREEN_ON`):
     * invalida cache de sonda e reconcilia estado degradado/offline quando a conexão direta já voltou.
     */
    @Synchronized
    fun onScreenOn(): SmartConnectionState {
        invalidateProbeCache()
        lastActivityEpochMs = clock.nowEpochMs()
        consecutiveRouteFailures = 0
        if (!tunnelAdapter.isTunnelActive()) {
            val needsReconciliation = currentState == SmartConnectionState.DIRECT_DEGRADED ||
                currentState == SmartConnectionState.DIRECT_CHECKING ||
                currentState == SmartConnectionState.ROUTE_FAILURE_SUSPECTED ||
                currentState == SmartConnectionState.VPN_FAILED ||
                currentState == SmartConnectionState.NETWORK_OFFLINE
            if (needsReconciliation) {
                return if (diagnosticProbe.isInternetReachable()) {
                    reconnectAttempts = 0
                    nextAllowedConnectEpochMs = 0L
                    transitionTo(SmartConnectionState.DIRECT_OK, "SCREEN_ON_DIRECT_RECONCILED")
                } else if (currentState != SmartConnectionState.NETWORK_OFFLINE) {
                    transitionTo(SmartConnectionState.NETWORK_OFFLINE, "SCREEN_ON_NETWORK_OFFLINE")
                } else {
                    publishSnapshot()
                    currentState
                }
            }
        }
        publishSnapshot()
        return currentState
    }

    /**
     * Notifica o motor de um momento seguro de transição (troca de canal, pausa, menu ou fim de vídeo).
     */
    @Synchronized
    fun onSafeTransitionPointReached(): SmartConnectionState {
        lastSafeTransitionPoint = true
        if (currentState == SmartConnectionState.VPN_ACTIVE && pendingSafeRecoveryDisconnect) {
            return executeSafeRecoveryDisconnect("SAFE_TRANSITION_DISCONNECT")
        }
        publishSnapshot()
        return currentState
    }

    @Synchronized
    fun onTvAppClosed(packageName: String? = null): SmartConnectionState {
        val target = packageName?.let { ProtectedAppsPolicy.normalizePackageName(it) }
        if (target == null || target == activeTvPackage || target in tunnelAdapter.getActiveAllowedPackages()) {
            manualVpnSessionActive = false
            isActivelyPlaying = false
            lastSafeTransitionPoint = true
            pendingSafeRecoveryDisconnect = false
            consecutiveRouteFailures = 0
            consecutiveDirectRecoveries = 0
            if (tunnelAdapter.isTunnelActive()) {
                stopActiveTunnel(VpnEndReason.TV_APP_CLOSED, recoveryConfirmed = false, unnecessary = false)
            }
            activeTvPackage = null
            return transitionTo(SmartConnectionState.DIRECT_OK, "TV_APP_CLOSED")
        }
        return currentState
    }

    @Synchronized
    fun checkInactivityTimeout(): SmartConnectionState {
        if (persistentFixedModeEnabled && manualVpnSessionActive) {
            return currentState
        }
        val now = clock.nowEpochMs()
        if (tunnelAdapter.isTunnelActive() && (now - lastActivityEpochMs) >= config.inactivityShutdownMs) {
            isActivelyPlaying = false
            pendingSafeRecoveryDisconnect = false
            stopActiveTunnel(VpnEndReason.INACTIVITY_TIMEOUT, recoveryConfirmed = false, unnecessary = false)
            return transitionTo(SmartConnectionState.DIRECT_OK, "INACTIVITY_TIMEOUT_VPN_OFF")
        }
        return currentState
    }

    @Synchronized
    fun onPackageRemoved(packageName: String): SmartConnectionState {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        invalidateProbeCache()
        if (normalized == activeTvPackage || normalized in tunnelAdapter.getActiveAllowedPackages()) {
            isActivelyPlaying = false
            pendingSafeRecoveryDisconnect = false
            if (tunnelAdapter.isTunnelActive()) {
                stopActiveTunnel(VpnEndReason.APK_UNINSTALLED, recoveryConfirmed = false, unnecessary = false)
            }
            activeTvPackage = null
            return transitionTo(SmartConnectionState.POLICY_RESTRICTED, "AUTHORIZED_APK_UNINSTALLED")
        }
        return currentState
    }

    @Synchronized
    fun onPackageReplaced(packageName: String): SmartConnectionState {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        invalidateProbeCache()
        if (normalized == activeTvPackage || normalized in tunnelAdapter.getActiveAllowedPackages()) {
            isActivelyPlaying = false
            pendingSafeRecoveryDisconnect = false
            if (tunnelAdapter.isTunnelActive()) {
                stopActiveTunnel(VpnEndReason.APK_REPLACED, recoveryConfirmed = false, unnecessary = false)
            }
            return transitionTo(SmartConnectionState.POLICY_RESTRICTED, "AUTHORIZED_APK_REPLACED_REVERIFY")
        }
        return currentState
    }

    @Synchronized
    fun onVpnPermissionRevoked(): SmartConnectionState {
        pendingSafeRecoveryDisconnect = false
        if (tunnelAdapter.isTunnelActive()) {
            stopActiveTunnel(VpnEndReason.PERMISSION_REVOKED, recoveryConfirmed = false, unnecessary = false)
        }
        return transitionTo(SmartConnectionState.VPN_PERMISSION_REQUIRED, "VPN_PERMISSION_REVOKED")
    }

    /**
     * Chamado quando o processo isolado `:vpn` notifica falha assíncrona na ativação/execução
     * do `GoBackend` (`ON_TUNNEL_FAILED`), garantindo transição limpa de `VPN_ACTIVE`/`VPN_CONNECTING`/
     * `VPN_VALIDATING` para `VPN_FAILED` com backoff e registro de telemetria (sem travar em `VPN_ACTIVE`).
     */
    @Synchronized
    fun onRemoteTunnelFailed(reason: String = "REMOTE_VPN_PROCESS_FAILED"): SmartConnectionState {
        val normalizedReason = reason.trim().ifEmpty { "REMOTE_VPN_PROCESS_FAILED" }
        val now = clock.nowEpochMs()
        pendingSafeRecoveryDisconnect = false
        consecutiveDirectRecoveries = 0

        val wasInVpnLifecycle = currentState == SmartConnectionState.VPN_ACTIVE ||
            currentState == SmartConnectionState.VPN_CONNECTING ||
            currentState == SmartConnectionState.VPN_VALIDATING ||
            currentState == SmartConnectionState.DIRECT_RECOVERY_CHECK ||
            tunnelAdapter.isTunnelActive() ||
            activeSessionId != null

        if (wasInVpnLifecycle) {
            stopActiveTunnel(
                reason = VpnEndReason.VALIDATION_FAILED,
                recoveryConfirmed = false,
                unnecessary = false
            )
            scheduleBackoff(now)
            return transitionTo(SmartConnectionState.VPN_FAILED, normalizedReason)
        }
        return currentState
    }

    /**
     * Chamado quando o processo isolado `:vpn` reporta encerramento inesperado do túnel (`ON_TUNNEL_STOPPED`)
     * enquanto o motor ainda acredita estar em `VPN_ACTIVE` ou `DIRECT_RECOVERY_CHECK` ([P0-3]).
     * Garante saída limpa de `VPN_ACTIVE`, registro de encerramento da sessão (`/vpn/session/end`)
     * e retorno a `DIRECT_OK` sem deixar sessão zumbi.
     */
    @Synchronized
    fun onRemoteTunnelStoppedUnexpectedly(
        reason: VpnEndReason = VpnEndReason.MANUAL_STOP
    ): SmartConnectionState {
        if (currentState != SmartConnectionState.VPN_ACTIVE &&
            currentState != SmartConnectionState.DIRECT_RECOVERY_CHECK
        ) {
            return currentState
        }
        manualVpnSessionActive = false
        isActivelyPlaying = false
        lastSafeTransitionPoint = true
        pendingSafeRecoveryDisconnect = false
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0
        stopActiveTunnel(reason, recoveryConfirmed = false, unnecessary = false)
        return transitionTo(SmartConnectionState.DIRECT_OK, "REMOTE_TUNNEL_STOPPED_${reason.name}")
    }

    @Synchronized
    fun onNetworkLost(): SmartConnectionState {
        cancelPendingProbes()
        pendingSafeRecoveryDisconnect = false
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0
        if (tunnelAdapter.isTunnelActive()) {
            stopActiveTunnel(VpnEndReason.NETWORK_LOST, recoveryConfirmed = false, unnecessary = false)
        }
        return transitionTo(SmartConnectionState.NETWORK_OFFLINE, "NETWORK_LOST")
    }

    @Synchronized
    fun onNetworkRestored(): SmartConnectionState {
        invalidateProbeCache()
        reconnectAttempts = 0
        nextAllowedConnectEpochMs = 0L
        if (currentState == SmartConnectionState.NETWORK_OFFLINE) {
            val pkg = activeTvPackage
            return if (pkg != null) {
                evaluateExternalTvAppHealth(pkg, forceProbe = true, triggerHint = "NETWORK_RESTORED")
            } else {
                transitionTo(SmartConnectionState.DIRECT_OK, "NETWORK_RESTORED_DIRECT")
            }
        }
        return currentState
    }

    @Synchronized
    fun onDeviceBootCompleted(): SmartConnectionState {
        // Always-on VPN e lockdown são DESLIGADOS por padrão: boot inicia sempre em rota direta!
        cancelPendingProbes()
        manualVpnSessionActive = false
        pendingSafeRecoveryDisconnect = false
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0
        reconnectAttempts = 0
        nextAllowedConnectEpochMs = 0L
        currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
        resetTrafficIdleTracking()
        if (tunnelAdapter.isTunnelActive()) {
            stopActiveTunnel(VpnEndReason.MANUAL_STOP, recoveryConfirmed = false, unnecessary = false)
        }
        return transitionTo(SmartConnectionState.DIRECT_OK, "BOOT_DEFAULT_DIRECT_NO_ALWAYS_ON")
    }

    // =========================================================================
    // Fluxo Interno de Diagnóstico -> Elegibilidade -> Ativação -> Validação
    // =========================================================================

    private fun handleDirectDiagnosticResult(
        packageName: String,
        authorizedApp: AuthorizedTvApp,
        diagnostic: DiagnosticResult,
        nowEpochMs: Long
    ): SmartConnectionState {
        return when (diagnostic.category) {
            DiagnosticCategory.DIRECT_OK -> {
                consecutiveRouteFailures = 0
                reconnectAttempts = 0
                nextAllowedConnectEpochMs = 0L
                transitionTo(SmartConnectionState.DIRECT_OK, diagnostic.evidenceCode)
            }
            DiagnosticCategory.NETWORK_OFFLINE -> {
                consecutiveRouteFailures = 0
                transitionTo(SmartConnectionState.NETWORK_OFFLINE, diagnostic.evidenceCode)
            }
            DiagnosticCategory.DNS_FAILURE -> {
                consecutiveRouteFailures = 0
                transitionTo(SmartConnectionState.DNS_FAILURE, diagnostic.evidenceCode)
            }
            DiagnosticCategory.AUTH_FAILURE -> {
                consecutiveRouteFailures = 0
                transitionTo(SmartConnectionState.AUTHENTICATION_FAILURE, diagnostic.evidenceCode)
            }
            DiagnosticCategory.TV_SERVER_DOWN -> {
                consecutiveRouteFailures = 0
                transitionTo(SmartConnectionState.SERVICE_UNAVAILABLE, diagnostic.evidenceCode)
            }
            DiagnosticCategory.POLICY_RESTRICTED -> {
                transitionTo(SmartConnectionState.POLICY_RESTRICTED, diagnostic.evidenceCode)
            }
            DiagnosticCategory.UNSUPPORTED_DEVICE -> {
                transitionTo(SmartConnectionState.UNSUPPORTED_DEVICE, diagnostic.evidenceCode)
            }
            DiagnosticCategory.UNKNOWN_ERROR -> {
                // Erro desconhecido sem evidência de falha de rota -> degradação direta SEM ligar VPN
                transitionTo(SmartConnectionState.DIRECT_DEGRADED, diagnostic.evidenceCode)
            }
            DiagnosticCategory.DIRECT_ROUTE_FAILURE_ELIGIBLE -> {
                handleEligibleDirectRouteFailure(packageName, authorizedApp, nowEpochMs, diagnostic.evidenceCode)
            }
            DiagnosticCategory.VPN_SERVER_UNAVAILABLE -> {
                transitionTo(SmartConnectionState.VPN_FAILED, diagnostic.evidenceCode)
            }
        }
    }

    private fun handleEligibleDirectRouteFailure(
        packageName: String,
        authorizedApp: AuthorizedTvApp,
        nowEpochMs: Long,
        evidenceCode: String
    ): SmartConnectionState {
        // Debounce: ignora incrementos duplicados dentro da janela de debounce
        val elapsedSinceLastFailure = nowEpochMs - lastFailureEventEpochMs
        if (lastFailureEventEpochMs == 0L || elapsedSinceLastFailure >= config.debounceMs) {
            consecutiveRouteFailures += 1
            lastFailureEventEpochMs = nowEpochMs
        } else if (consecutiveRouteFailures == 0) {
            consecutiveRouteFailures = 1
            lastFailureEventEpochMs = nowEpochMs
        }

        // Histerese: exige falhas consecutivas para evitar disparo por micro-oscilação
        if (consecutiveRouteFailures < config.hysteresisFailureThreshold) {
            return transitionTo(
                SmartConnectionState.ROUTE_FAILURE_SUSPECTED,
                "${evidenceCode}_HYSTERESIS_${consecutiveRouteFailures}_OF_${config.hysteresisFailureThreshold}"
            )
        }

        // Elegível para recuperação de rota
        transitionTo(SmartConnectionState.ROUTE_RECOVERY_ELIGIBLE, evidenceCode)

        // Proteção contra loops (teto de ativações dentro de janela deslizante)
        pruneActivationWindow(nowEpochMs)
        if (activationTimestamps.size >= config.maxActivationsPerWindow) {
            return transitionTo(SmartConnectionState.DIRECT_DEGRADED, "ANTI_LOOP_RATE_LIMITED")
        }

        // Proteção contra backoff / limite de reconexões
        if (reconnectAttempts >= config.maxReconnectAttempts) {
            return transitionTo(SmartConnectionState.VPN_FAILED, "MAX_RECONNECT_ATTEMPTS_REACHED")
        }
        if (nowEpochMs < nextAllowedConnectEpochMs) {
            return transitionTo(SmartConnectionState.VPN_FAILED, "BACKOFF_COOLDOWN_ACTIVE")
        }

        // Avalia os 8 Guardiões antes mesmo de solicitar peer à VPS!
        val guardResult = guard.evaluatePreConditions(
            policy = currentPolicy,
            license = currentLicense,
            capabilities = currentCapabilities,
            builderGateway = builderGatewayForPreChecks,
            targetPackagesFilter = setOf(packageName),
            nowEpochMs = nowEpochMs,
            controlPlaneOffline = controlPlaneOffline
        )
        if (guardResult is GuardEvaluationResult.Denied) {
            emitSecurityEvents(guardResult.securityEvents)
            return transitionTo(guardResult.resultingState, guardResult.violations.first().code)
        }

        val approvedPackages = (guardResult as GuardEvaluationResult.Approved).approvedPackages

        // Seleciona VPS saudável (prioridade BR São Paulo + failover)
        val chosenServer = selectHealthyServer()
        if (chosenServer == null) {
            scheduleBackoff(nowEpochMs)
            return transitionTo(SmartConnectionState.VPN_FAILED, "NO_HEALTHY_VPN_SERVER")
        }

        // Solicita configuração do peer para a sessão
        val peerConfig = runCatching {
            sessionCoordinator.requestVpnPeerSession(chosenServer, approvedPackages)
        }.getOrNull()
        if (peerConfig == null) {
            scheduleBackoff(nowEpochMs)
            return transitionTo(SmartConnectionState.VPN_FAILED, "VPN_PEER_ALLOCATION_FAILED")
        }

        // Conecta o túnel seletivo exclusivamente para approvedPackages
        transitionTo(SmartConnectionState.VPN_CONNECTING, "CONNECTING_SELECTIVE_${chosenServer.id}")
        val startResult = tunnelAdapter.startSelectiveTunnel(
            peerConfig = peerConfig,
            policy = currentPolicy,
            license = currentLicense,
            capabilities = currentCapabilities,
            targetPackagesFilter = approvedPackages,
            nowEpochMs = nowEpochMs,
            controlPlaneOffline = controlPlaneOffline
        )

        return when (startResult) {
            is TunnelStartResult.PermissionRequired -> {
                transitionTo(SmartConnectionState.VPN_PERMISSION_REQUIRED, "VPN_PERMISSION_REQUIRED")
            }
            is TunnelStartResult.BlockedByGuard -> {
                emitSecurityEvents(startResult.securityEvents)
                transitionTo(startResult.resultingState, startResult.reasonCode)
            }
            is TunnelStartResult.Failed -> {
                scheduleBackoff(nowEpochMs)
                transitionTo(SmartConnectionState.VPN_FAILED, startResult.reasonCode)
            }
            is TunnelStartResult.Started -> {
                activeSessionId = startResult.sessionId
                activeServerId = startResult.serverId
                activeSessionStartedEpochMs = nowEpochMs
                activeSessionAllowedPackages = startResult.allowedPackages
                lastRecoveryCheckEpochMs = nowEpochMs
                currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
                val initialStats = tunnelAdapter.getTrafficStats()
                lastObservedTrafficBytes = (initialStats.rxBytes + initialStats.txBytes).coerceAtLeast(0L)
                lastTrafficCheckEpochMs = nowEpochMs
                lowTrafficSinceEpochMs = null
                pendingSafeRecoveryDisconnect = false
                consecutiveDirectRecoveries = 0

                // Valida se o túnel realmente recuperou acesso aos endpoints autorizados do serviço TV
                transitionTo(SmartConnectionState.VPN_VALIDATING, "VALIDATING_TV_ENDPOINTS_VIA_VPN")
                val endpoints = resolveEndpointsForApp(authorizedApp)
                val validation = diagnosticProbe.validateViaVpn(endpoints)

                if (validation.reachable) {
                    activationTimestamps.addLast(nowEpochMs)
                    reconnectAttempts = 0
                    nextAllowedConnectEpochMs = 0L
                    transitionTo(SmartConnectionState.VPN_ACTIVE, "VPN_SELECTIVE_VALIDATED")
                } else {
                    // Se mesmo pela VPN saudável o servidor TV falhou, encerra VPN e marca ativação desnecessária!
                    stopActiveTunnel(
                        reason = VpnEndReason.VALIDATION_FAILED,
                        recoveryConfirmed = false,
                        unnecessary = true
                    )
                    val httpCode = validation.httpStatusCode
                    if (httpCode == 401 || httpCode == 403) {
                        transitionTo(SmartConnectionState.AUTHENTICATION_FAILURE, "VPN_VALIDATION_AUTH_$httpCode")
                    } else if (validation.serverGlobalOutageSuspected || (httpCode != null && httpCode in 500..599) || !validation.timeoutOrReset) {
                        transitionTo(SmartConnectionState.SERVICE_UNAVAILABLE, validation.errorCode ?: "TV_SERVER_DOWN_CONFIRMED")
                    } else {
                        scheduleBackoff(nowEpochMs)
                        transitionTo(SmartConnectionState.VPN_FAILED, validation.errorCode ?: "VPN_VALIDATION_FAILED")
                    }
                }
            }
        }
    }

    private fun executeSafeRecoveryDisconnect(reasonCode: String): SmartConnectionState {
        val now = clock.nowEpochMs()
        transitionTo(SmartConnectionState.VPN_DISCONNECTING, reasonCode)
        val pkg = activeTvPackage
        val endpoints = pkg?.let { findAuthorizedApp(it) }?.let { resolveEndpointsForApp(it) }.orEmpty()

        // Desliga o túnel seletivo primeiro
        val sessionSnapshotId = activeSessionId
        val serverSnapshotId = activeServerId
        val allowedSnapshot = tunnelAdapter.getActiveAllowedPackages().ifEmpty { activeSessionAllowedPackages }
        val startedAt = activeSessionStartedEpochMs
        val finalStats = tunnelAdapter.stopTunnel(VpnEndReason.DIRECT_RECOVERED)

        activeSessionId = null
        activeServerId = null
        activeSessionStartedEpochMs = 0L
        activeSessionAllowedPackages = emptySet()
        manualVpnSessionActive = false
        pendingSafeRecoveryDisconnect = false
        consecutiveRouteFailures = 0
        consecutiveDirectRecoveries = 0
        currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
        resetTrafficIdleTracking()

        // Confirma rota direta após desligar a VPN
        val confirm = if (endpoints.isNotEmpty()) {
            diagnosticProbe.diagnoseDirectRoute(endpoints, now)
        } else {
            DiagnosticResult(
                category = DiagnosticCategory.DIRECT_OK,
                internetReachable = true,
                dnsOk = true,
                tvEndpointsReachableDirect = true,
                evidenceCode = "DIRECT_CONFIRMED_NO_ENDPOINTS",
                message = "Rota direta assumida após desconexão.",
                timestampEpochMs = now
            )
        }
        val confirmedOk = confirm.category == DiagnosticCategory.DIRECT_OK

        if (sessionSnapshotId != null && serverSnapshotId != null) {
            val telemetry = VpnSessionTelemetry(
                sessionId = sessionSnapshotId,
                serverId = serverSnapshotId,
                endReason = VpnEndReason.DIRECT_RECOVERED,
                rxBytes = finalStats.rxBytes,
                txBytes = finalStats.txBytes,
                recoveryConfirmed = confirmedOk,
                unnecessaryActivationFlag = false,
                allowedPackages = allowedSnapshot,
                startedAtEpochMs = startedAt,
                endedAtEpochMs = now
            )
            _completedSessions += telemetry
            sessionCoordinator.reportVpnSessionEnded(telemetry)
        }

        return if (confirmedOk) {
            transitionTo(SmartConnectionState.DIRECT_OK, "DIRECT_RECOVERY_CONFIRMED")
        } else {
            transitionTo(SmartConnectionState.DIRECT_DEGRADED, "DIRECT_CONFIRM_FAILED_${confirm.category.name}")
        }
    }

    private fun stopActiveTunnel(
        reason: VpnEndReason,
        recoveryConfirmed: Boolean,
        unnecessary: Boolean
    ) {
        val now = clock.nowEpochMs()
        val sessionId = activeSessionId
        val serverId = activeServerId
        val startedAt = activeSessionStartedEpochMs
        val allowed = tunnelAdapter.getActiveAllowedPackages().ifEmpty { activeSessionAllowedPackages }

        if (currentState == SmartConnectionState.VPN_ACTIVE || currentState == SmartConnectionState.DIRECT_RECOVERY_CHECK) {
            transitionTo(SmartConnectionState.VPN_DISCONNECTING, "STOPPING_${reason.name}")
        }

        val stats = tunnelAdapter.stopTunnel(reason)
        activeSessionId = null
        activeServerId = null
        activeSessionStartedEpochMs = 0L
        activeSessionAllowedPackages = emptySet()
        manualVpnSessionActive = false
        pendingSafeRecoveryDisconnect = false
        currentDirectRecoveryIntervalMs = config.directRecoveryCheckIntervalMs
        resetTrafficIdleTracking()

        if (sessionId != null && serverId != null) {
            val telemetry = VpnSessionTelemetry(
                sessionId = sessionId,
                serverId = serverId,
                endReason = reason,
                rxBytes = stats.rxBytes,
                txBytes = stats.txBytes,
                recoveryConfirmed = recoveryConfirmed,
                unnecessaryActivationFlag = unnecessary,
                allowedPackages = allowed,
                startedAtEpochMs = startedAt,
                endedAtEpochMs = now
            )
            _completedSessions += telemetry
            sessionCoordinator.reportVpnSessionEnded(telemetry)
        }
    }

    private fun selectHealthyServer(): VpnServerProfile? {
        return availableServers.firstOrNull { server ->
            diagnosticProbe.isVpnServerHealthy(server)
        }
    }

    private fun scheduleBackoff(nowEpochMs: Long) {
        reconnectAttempts += 1
        val exponent = (reconnectAttempts - 1).coerceAtLeast(0)
        val rawDelay = (config.initialBackoffMs * config.backoffMultiplier.pow(exponent.toDouble())).toLong()
        val boundedDelay = min(rawDelay, config.maxBackoffMs)
        nextAllowedConnectEpochMs = nowEpochMs + boundedDelay
    }

    private fun pruneActivationWindow(nowEpochMs: Long) {
        val cutoff = nowEpochMs - config.antiLoopWindowMs
        while (activationTimestamps.isNotEmpty() && activationTimestamps.first() < cutoff) {
            activationTimestamps.removeFirst()
        }
    }

    private fun obtainDiagnosticWithCache(
        packageName: String,
        endpoints: List<String>,
        nowEpochMs: Long,
        forceProbe: Boolean
    ): DiagnosticResult {
        val cached = cachedDiagnostic
        if (!forceProbe &&
            cached != null &&
            cachedDiagnosticPackage == packageName &&
            (nowEpochMs - cached.timestampEpochMs) < config.probeCacheTtlMs
        ) {
            return cached
        }
        return diagnosticProbe.diagnoseDirectRoute(endpoints, nowEpochMs).also {
            cachedDiagnostic = it
            cachedDiagnosticPackage = packageName
        }
    }

    private fun invalidateProbeCache() {
        cachedDiagnostic = null
        cachedDiagnosticPackage = null
    }

    private fun resetTrafficIdleTracking() {
        lastObservedTrafficBytes = 0L
        lastTrafficCheckEpochMs = 0L
        lowTrafficSinceEpochMs = null
    }

    private fun findAuthorizedApp(normalizedPkg: String): AuthorizedTvApp? {
        return currentPolicy?.allowedApps?.firstOrNull {
            it.vpnAuthorized && ProtectedAppsPolicy.normalizePackageName(it.packageName) == normalizedPkg
        }
    }

    private fun resolveEndpointsForApp(app: AuthorizedTvApp): List<String> {
        return if (app.diagnosticEndpoints.isNotEmpty()) {
            app.diagnosticEndpoints
        } else {
            currentPolicy?.allowedEndpoints.orEmpty()
        }
    }

    private fun emitSecurityEvents(events: List<SecurityAuditEvent>) {
        events.forEach { evt ->
            _securityEvents += evt
            sessionCoordinator.reportSecurityEvent(evt)
        }
    }

    private fun transitionTo(
        newState: SmartConnectionState,
        reasonCode: String,
        details: Map<String, String> = emptyMap()
    ): SmartConnectionState {
        val previous = currentState
        currentState = newState
        lastReasonCode = reasonCode
        val now = clock.nowEpochMs()
        val event = ConnectivityEvent(
            previousState = previous,
            newState = newState,
            reasonCode = reasonCode,
            directOk = newState == SmartConnectionState.DIRECT_OK,
            vpnActive = tunnelAdapter.isTunnelActive(),
            details = details,
            occurredAtEpochMs = now
        )
        _connectivityEvents += event
        sessionCoordinator.reportConnectivityEvent(event)
        publishSnapshot()
        return newState
    }

    private fun publishSnapshot() {
        _snapshotFlow.value = buildSnapshot()
    }

    private fun buildSnapshot(): SmartConnectionSnapshot {
        return SmartConnectionSnapshot(
            state = currentState,
            activeTvPackage = activeTvPackage,
            vpnActive = tunnelAdapter.isTunnelActive(),
            vpnAllowedPackages = tunnelAdapter.getActiveAllowedPackages(),
            activeSessionId = activeSessionId,
            activeServerId = activeServerId,
            directOk = currentState == SmartConnectionState.DIRECT_OK,
            pendingSafeRecoveryDisconnect = pendingSafeRecoveryDisconnect,
            controlPlaneOffline = controlPlaneOffline,
            alwaysOnEnabled = currentCapabilities.alwaysOnVpnEnabled,
            lockdownEnabled = currentCapabilities.lockdownEnabled,
            lastReasonCode = lastReasonCode,
            lastUpdatedEpochMs = clock.nowEpochMs()
        )
    }
}
