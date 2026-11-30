package com.newlauncher.smartvpn.tunnel

import android.content.Context
import android.content.Intent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.EstablishmentOutcome
import com.newlauncher.smartvpn.policy.GuardEvaluationResult
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import com.wireguard.android.backend.BackendException
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import com.wireguard.config.InetEndpoint
import com.wireguard.config.InetNetwork
import com.wireguard.config.Interface
import com.wireguard.config.Peer
import com.wireguard.crypto.Key
import com.wireguard.crypto.KeyPair
import java.net.InetAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Par de chaves Curve25519 gerado localmente no dispositivo (a chave privada nunca sai do aparelho).
 */
data class WireGuardKeyPairDto(
    val privateKeyBase64: String,
    val publicKeyBase64: String
)

object WireGuardKeyGenerator {
    fun generate(): WireGuardKeyPairDto {
        val kp = KeyPair()
        return WireGuardKeyPairDto(
            privateKeyBase64 = kp.privateKey.toBase64(),
            publicKeyBase64 = kp.publicKey.toBase64()
        )
    }

    fun derivePublicKey(privateKeyBase64: String): String {
        val kp = KeyPair(Key.fromBase64(privateKeyBase64))
        return kp.publicKey.toBase64()
    }
}

/**
 * Resultado da tentativa de subir o túnel seletivo.
 */
sealed class TunnelStartResult {
    data class Started(
        val sessionId: String,
        val serverId: String,
        val allowedPackages: Set<String>,
        val auditTrail: List<String>
    ) : TunnelStartResult()

    data class PermissionRequired(
        val message: String
    ) : TunnelStartResult()

    data class BlockedByGuard(
        val resultingState: SmartConnectionState,
        val reasonCode: String,
        val message: String,
        val securityEvents: List<SecurityAuditEvent>,
        val auditTrail: List<String>
    ) : TunnelStartResult()

    data class Failed(
        val reasonCode: String,
        val message: String
    ) : TunnelStartResult()
}

/**
 * Contrato abstrato do motor de túnel seletivo usado pelo [com.newlauncher.smartvpn.engine.SmartConnectionEngine].
 */
interface VpnTunnelAdapter {
    fun startSelectiveTunnel(
        peerConfig: VpnPeerConfig,
        policy: SignedVpnPolicy?,
        license: LicenseSnapshot?,
        capabilities: DeviceCapabilities,
        targetPackagesFilter: Set<String>? = null,
        nowEpochMs: Long,
        controlPlaneOffline: Boolean = false
    ): TunnelStartResult

    fun stopTunnel(reason: VpnEndReason): TrafficStats
    fun isTunnelActive(): Boolean
    fun getActiveAllowedPackages(): Set<String>
    fun getTrafficStats(): TrafficStats
    fun protectSocket(socketFd: Int): Boolean
}

/**
 * Construtor seguro de [com.wireguard.config.Config] que impõe lista positiva estrita
 * (`Interface.Builder.includeApplications`) e proíbe qualquer uso de `excludeApplications`.
 */
object WireGuardConfigFactory {

    /**
     * Constrói uma [Config] WireGuard estritamente seletiva.
     * Lança [SecurityException] se `approvedPackages` estiver vazia ou contiver qualquer pacote protegido.
     */
    fun buildSelectiveConfig(
        peerConfig: VpnPeerConfig,
        approvedPackages: Set<String>
    ): Config {
        if (approvedPackages.isEmpty()) {
            throw SecurityException("Proibido construir Config WireGuard com lista positiva vazia (sem fallback global).")
        }

        val normalizedPackages = LinkedHashSet<String>()
        for (pkg in approvedPackages) {
            val normalized = ProtectedAppsPolicy.normalizePackageName(pkg)
            ProtectedAppsPolicy.assertNotProtected(normalized)
            normalizedPackages += normalized
        }
        if (normalizedPackages.isEmpty()) {
            throw SecurityException("Nenhum pacote válido restou após validação anti-VPN-global.")
        }

        val interfaceBuilder = Interface.Builder()
            .parsePrivateKey(peerConfig.privateKeyBase64)
            .addAddress(InetNetwork.parse(peerConfig.addressV4))
            .addDnsServer(InetAddress.getByName(peerConfig.dnsV4))
            .setMtu(peerConfig.mtu.coerceIn(1200, 1420))
            // LISTA POSITIVA ESTRITA (JAMAIS excludeApplications!)
            .includeApplications(normalizedPackages)

        val secondaryDnsV4 = peerConfig.dnsV4Secondary?.trim()
            ?.takeIf { it.isNotEmpty() && !it.equals(peerConfig.dnsV4.trim(), ignoreCase = true) }
        if (secondaryDnsV4 != null) {
            interfaceBuilder.addDnsServer(InetAddress.getByName(secondaryDnsV4))
        }
        if (!peerConfig.addressV6.isNullOrBlank()) {
            interfaceBuilder.addAddress(InetNetwork.parse(peerConfig.addressV6))
        }
        if (!peerConfig.dnsV6.isNullOrBlank()) {
            interfaceBuilder.addDnsServer(InetAddress.getByName(peerConfig.dnsV6))
        }

        val wgInterface = interfaceBuilder.build()

        // Dupla trava pós-build: prova estrutural de zero exclusões e lista positiva não-vazia
        if (wgInterface.excludedApplications.isNotEmpty()) {
            throw SecurityException("Violação crítica: excludedApplications não pode ser usado.")
        }
        if (wgInterface.includedApplications.isEmpty()) {
            throw SecurityException("Violação crítica: includedApplications vazio após build.")
        }
        for (included in wgInterface.includedApplications) {
            ProtectedAppsPolicy.assertNotProtected(included)
        }

        val peerBuilder = Peer.Builder()
            .parsePublicKey(peerConfig.server.publicKey)
            .setEndpoint(InetEndpoint.parse("${peerConfig.server.endpointHost}:${peerConfig.server.wgPort}"))
            .setPersistentKeepalive(peerConfig.persistentKeepaliveSeconds.coerceIn(10, 60))

        for (cidr in peerConfig.allowedIps) {
            peerBuilder.addAllowedIp(InetNetwork.parse(cidr))
        }

        return Config.Builder()
            .setInterface(wgInterface)
            .addPeer(peerBuilder.build())
            .build()
    }
}

/**
 * Adaptador real Android baseado no motor oficial `com.wireguard.android:tunnel` (`GoBackend` + `libwg-go.so`).
 *
 * Aplica:
 * 1. `GoRuntimeTuner.applyLowMemoryTuning()` (`GOGC=20`, `GOMEMLIMIT=18MiB`) antes do `GoBackend`.
 * 2. Os 8 Guardiões obrigatórios via [SelectiveVpnGuard] + checagem de VPN de terceiro.
 * 3. `Interface.Builder.includeApplications(...)` (lista positiva estrita que o `GoBackend` repassa
 *    diretamente para `VpnService.Builder.addAllowedApplication(pkg)` e protege sockets v4/v6).
 * 4. Callback opcional de ciclo de vida para o [NewLauncherVpnService] gerenciar notificação Foreground.
 */
class WireGuardGoTunnelAdapter(
    private val context: Context,
    private val guard: SelectiveVpnGuard,
    private val preflightGateway: VpnBuilderGateway? = null,
    private val tunnelName: String = "nlvpn0",
    private val dispatchToVpnProcess: Boolean = true,
    private val onStateNotification: ((active: Boolean, allowedPackages: Set<String>, reason: String) -> Unit)? = null,
    private val ipcCommandDispatcher: (Context, VpnIpcCommand) -> Boolean = { ctx, cmd ->
        SmartVpnIpcProtocol.dispatchCommandToVpnService(ctx, cmd)
    },
    private val vpnPrepareProvider: (Context) -> Result<Intent?> = { ctx ->
        runCatching { android.net.VpnService.prepare(ctx.applicationContext) }
    },
    private val ipcStartConfirmationTimeoutMs: Long = DEFAULT_IPC_START_TIMEOUT_MS,
    private val awaitIpcStartConfirmation: Boolean = true
) : VpnTunnelAdapter {

    private sealed class IpcStartOutcome {
        data class Started(val allowedPackages: Set<String>) : IpcStartOutcome()
        data class Failed(val errorCode: String, val detail: String) : IpcStartOutcome()
        data class Revoked(val message: String) : IpcStartOutcome()
    }

    private class PendingStartConfirmation(
        val sessionId: String
    ) {
        val latch = CountDownLatch(1)
        @Volatile
        var outcome: IpcStartOutcome? = null

        fun complete(result: IpcStartOutcome) {
            if (outcome == null) {
                outcome = result
                latch.countDown()
            }
        }
    }

    private var goBackend: GoBackend? = null
    private val activeTunnelRef = AtomicReference<NamedTunnel?>(null)
    private val activeAllowedRef = AtomicReference<Set<String>>(emptySet())
    private val activeHandleRef = AtomicReference<String?>(null)
    private val pendingStartRef = AtomicReference<PendingStartConfirmation?>(null)
    private val liveIpcStatsReceived = AtomicBoolean(false)
    @Volatile
    private var remoteProcessTunnelActive: Boolean = false
    private var lastStats: TrafficStats = TrafficStats()

    internal fun hasLiveIpcTrafficStats(): Boolean = liveIpcStatsReceived.get()

    /**
     * Sincroniza o estado local do adaptador quando o processo isolado `:vpn` emite
     * eventos IPC (`ON_TUNNEL_STARTED`, `ON_TUNNEL_STOPPED`, `ON_REVOKE`, `ON_NETWORK_LOST`,
     * `ON_TUNNEL_FAILED`, `ON_TRAFFIC_STATS`).
     * Desbloqueia imediatamente qualquer [CountDownLatch] aguardando confirmação de [startSelectiveTunnel] ([P0-1]).
     */
    fun onRemoteIpcStateChanged(
        active: Boolean,
        allowedPackages: Set<String>,
        rxBytes: Long = -1L,
        txBytes: Long = -1L,
        event: VpnIpcEvent? = null
    ) {
        if (event?.type == VpnIpcEventType.ON_TRAFFIC_STATS) {
            if (remoteProcessTunnelActive && (rxBytes >= 0L || txBytes >= 0L)) {
                val nextRx = if (rxBytes >= 0L) rxBytes else lastStats.rxBytes
                val nextTx = if (txBytes >= 0L) txBytes else lastStats.txBytes
                lastStats = TrafficStats(rxBytes = nextRx, txBytes = nextTx)
                liveIpcStatsReceived.set(true)
            }
            return
        }

        remoteProcessTunnelActive = active
        if (rxBytes >= 0L || txBytes >= 0L) {
            val nextRx = if (rxBytes >= 0L) rxBytes else lastStats.rxBytes
            val nextTx = if (txBytes >= 0L) txBytes else lastStats.txBytes
            if (nextRx > 0L || nextTx > 0L || active) {
                lastStats = TrafficStats(rxBytes = nextRx, txBytes = nextTx)
                if (nextRx > 0L || nextTx > 0L) {
                    liveIpcStatsReceived.set(true)
                }
            }
        }
        if (active) {
            if (allowedPackages.isNotEmpty()) {
                activeAllowedRef.set(allowedPackages)
            }
            val pending = pendingStartRef.get()
            if (pending != null && (event?.sessionId == null || event.sessionId == pending.sessionId)) {
                pending.complete(IpcStartOutcome.Started(allowedPackages))
            }
        } else {
            activeAllowedRef.set(emptySet())
            activeHandleRef.set(null)
            liveIpcStatsReceived.set(false)
            val pending = pendingStartRef.get()
            if (pending != null && (event?.sessionId == null || event.sessionId == pending.sessionId)) {
                val outcome = when {
                    event?.type == VpnIpcEventType.ON_REVOKE || event?.reason == VpnEndReason.PERMISSION_REVOKED ->
                        IpcStartOutcome.Revoked(event.detail ?: "Permissão de VPN revogada pelo sistema.")
                    event?.type == VpnIpcEventType.ON_TUNNEL_FAILED ->
                        IpcStartOutcome.Failed(
                            errorCode = event.errorCode ?: "VPN_PROCESS_START_ERROR",
                            detail = event.detail ?: "Falha ao iniciar túnel no processo :vpn."
                        )
                    else ->
                        IpcStartOutcome.Failed(
                            errorCode = event?.errorCode ?: "VPN_STOPPED_DURING_START",
                            detail = event?.detail ?: "Túnel encerrado durante inicialização (${event?.reason ?: "UNKNOWN"})."
                        )
                }
                pending.complete(outcome)
            }
        }
    }

    /**
     * Solicita recarga controlada do túnel seletivo no processo `:vpn` (após validação anti-VPN-global).
     */
    fun reloadSelectiveTunnel(peerConfig: VpnPeerConfig, approvedPackages: Set<String>): Boolean {
        if (approvedPackages.isEmpty() || approvedPackages.any { ProtectedAppsPolicy.isProtected(it) }) {
            stopTunnel(VpnEndReason.POLICY_INVALID)
            return false
        }
        if (dispatchToVpnProcess) {
            val dispatched = ipcCommandDispatcher(
                context,
                VpnIpcCommand(
                    type = VpnIpcCommandType.RELOAD,
                    peerConfig = peerConfig,
                    allowedPackages = approvedPackages
                )
            )
            if (dispatched) {
                activeAllowedRef.set(approvedPackages)
            }
            return dispatched
        }
        return false
    }

    private class NamedTunnel(
        private val name: String,
        private val onChange: (Tunnel.State) -> Unit
    ) : Tunnel {
        override fun getName(): String = name
        override fun onStateChange(newState: Tunnel.State) {
            onChange(newState)
        }
    }

    private fun ensureBackend(): GoBackend {
        val existing = goBackend
        if (existing != null) return existing
        // CRÍTICO: configurar GOGC e GOMEMLIMIT adaptativos por RAM ANTES de inicializar GoBackend / libwg-go.so
        GoRuntimeTuner.applyAdaptiveTuning(context.applicationContext)
        return GoBackend(context.applicationContext).also { goBackend = it }
    }

    override fun startSelectiveTunnel(
        peerConfig: VpnPeerConfig,
        policy: SignedVpnPolicy?,
        license: LicenseSnapshot?,
        capabilities: DeviceCapabilities,
        targetPackagesFilter: Set<String>?,
        nowEpochMs: Long,
        controlPlaneOffline: Boolean
    ): TunnelStartResult {
        // Guardiões 1..6 e 8 + proteção contra VPN de terceiro (via preflightGateway real!)
        val evaluation = guard.evaluatePreConditions(
            policy = policy,
            license = license,
            capabilities = capabilities,
            builderGateway = preflightGateway,
            targetPackagesFilter = targetPackagesFilter,
            nowEpochMs = nowEpochMs,
            controlPlaneOffline = controlPlaneOffline
        )

        if (evaluation is GuardEvaluationResult.Denied) {
            val primary = evaluation.violations.first()
            return TunnelStartResult.BlockedByGuard(
                resultingState = evaluation.resultingState,
                reasonCode = primary.code,
                message = primary.message,
                securityEvents = evaluation.securityEvents,
                auditTrail = evaluation.auditTrail
            )
        }

        val approved = (evaluation as GuardEvaluationResult.Approved).approvedPackages

        // Valida permissão VpnService em runCatching antes de invocar processo :vpn / GoBackend ([P0-2 / P1-1])
        val prepareResult = vpnPrepareProvider(context)
        if (prepareResult.isFailure) {
            return TunnelStartResult.Failed(
                reasonCode = "VPN_PREPARE_EXCEPTION",
                message = "Falha ao verificar permissão VPN no sistema: ${prepareResult.exceptionOrNull()?.message}"
            )
        }
        if (prepareResult.getOrNull() != null) {
            return TunnelStartResult.PermissionRequired(
                "Permissão de VpnService ainda não concedida pelo usuário."
            )
        }

        // Constrói e valida Config WireGuard estritamente seletiva (lista positiva obrigatória)
        val wgConfig = try {
            WireGuardConfigFactory.buildSelectiveConfig(peerConfig, approved)
        } catch (se: SecurityException) {
            return TunnelStartResult.BlockedByGuard(
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                reasonCode = "CONFIG_SECURITY_REJECTED",
                message = se.message ?: "Configuração WireGuard rejeitada pela política anti-VPN-global.",
                securityEvents = listOf(
                    SecurityAuditEvent(
                        eventType = "WIREGUARD_CONFIG_REJECTED",
                        severity = "CRITICAL",
                        details = se.message ?: "Violação na construção da Config WireGuard.",
                        occurredAtEpochMs = nowEpochMs
                    )
                ),
                auditTrail = evaluation.auditTrail + "WG_CONFIG_SECURITY_REJECTED"
            )
        } catch (t: Throwable) {
            return TunnelStartResult.Failed(
                reasonCode = "WG_CONFIG_PARSE_ERROR",
                message = "Erro ao construir configuração WireGuard: ${t.message}"
            )
        }

        // Modo IPC multi-processo (:app -> :vpn): o NewLauncherVpnService executa GoBackend localmente em :vpn ([P0-1])
        if (dispatchToVpnProcess) {
            liveIpcStatsReceived.set(false)
            lastStats = TrafficStats()
            val pending = PendingStartConfirmation(peerConfig.sessionId)
            pendingStartRef.set(pending)

            val dispatched = ipcCommandDispatcher(
                context,
                VpnIpcCommand(
                    type = VpnIpcCommandType.START_TUNNEL,
                    peerConfig = peerConfig,
                    allowedPackages = approved
                )
            )
            if (!dispatched) {
                pendingStartRef.compareAndSet(pending, null)
                remoteProcessTunnelActive = false
                activeAllowedRef.set(emptySet())
                activeHandleRef.set(null)
                return TunnelStartResult.Failed(
                    reasonCode = "VPN_BACKGROUND_START_BLOCKED",
                    message = "Não foi possível iniciar o serviço VPN em segundo plano. Volte à tela inicial e toque em Modo Turbo."
                )
            }

            if (!awaitIpcStartConfirmation || ipcStartConfirmationTimeoutMs <= 0L) {
                pendingStartRef.compareAndSet(pending, null)
                activeAllowedRef.set(approved)
                activeHandleRef.set(peerConfig.sessionId)
                remoteProcessTunnelActive = true
                onStateNotification?.invoke(true, approved, "TUNNEL_UP_IPC")
                return TunnelStartResult.Started(
                    sessionId = peerConfig.sessionId,
                    serverId = peerConfig.server.id,
                    allowedPackages = approved,
                    auditTrail = evaluation.auditTrail + "VPN_PROCESS_IPC_START: $approved"
                )
            }

            val signaled = try {
                pending.latch.await(ipcStartConfirmationTimeoutMs, TimeUnit.MILLISECONDS)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                false
            }
            pendingStartRef.compareAndSet(pending, null)

            return when (val outcome = if (signaled) pending.outcome else null) {
                is IpcStartOutcome.Started -> {
                    val effectiveAllowed = outcome.allowedPackages.ifEmpty { approved }
                    activeAllowedRef.set(effectiveAllowed)
                    activeHandleRef.set(peerConfig.sessionId)
                    remoteProcessTunnelActive = true
                    onStateNotification?.invoke(true, effectiveAllowed, "TUNNEL_UP_IPC")
                    TunnelStartResult.Started(
                        sessionId = peerConfig.sessionId,
                        serverId = peerConfig.server.id,
                        allowedPackages = effectiveAllowed,
                        auditTrail = evaluation.auditTrail + "VPN_PROCESS_IPC_CONFIRMED: $effectiveAllowed"
                    )
                }
                is IpcStartOutcome.Revoked -> {
                    remoteProcessTunnelActive = false
                    activeAllowedRef.set(emptySet())
                    activeHandleRef.set(null)
                    TunnelStartResult.PermissionRequired(outcome.message)
                }
                is IpcStartOutcome.Failed -> {
                    remoteProcessTunnelActive = false
                    activeAllowedRef.set(emptySet())
                    activeHandleRef.set(null)
                    TunnelStartResult.Failed(outcome.errorCode, outcome.detail)
                }
                null -> {
                    // Timeout aguardando confirmação real do processo :vpn -> envia teardown preventivo
                    ipcCommandDispatcher(
                        context,
                        VpnIpcCommand(type = VpnIpcCommandType.STOP_TUNNEL, reason = VpnEndReason.VALIDATION_FAILED)
                    )
                    remoteProcessTunnelActive = false
                    activeAllowedRef.set(emptySet())
                    activeHandleRef.set(null)
                    TunnelStartResult.Failed(
                        reasonCode = "VPN_IPC_START_TIMEOUT",
                        message = "O processo VPN não confirmou a conexão em ${ipcStartConfirmationTimeoutMs}ms."
                    )
                }
            }
        }

        val backend = ensureBackend()
        val tunnel = activeTunnelRef.get() ?: NamedTunnel(tunnelName) { state ->
            if (state == Tunnel.State.DOWN) {
                activeAllowedRef.set(emptySet())
                activeHandleRef.set(null)
                onStateNotification?.invoke(false, emptySet(), "TUNNEL_DOWN")
            }
        }.also { activeTunnelRef.set(it) }

        return try {
            val state = backend.setState(tunnel, Tunnel.State.UP, wgConfig)
            if (state == Tunnel.State.UP) {
                activeAllowedRef.set(approved)
                activeHandleRef.set(peerConfig.sessionId)
                onStateNotification?.invoke(true, approved, "TUNNEL_UP")
                TunnelStartResult.Started(
                    sessionId = peerConfig.sessionId,
                    serverId = peerConfig.server.id,
                    allowedPackages = approved,
                    auditTrail = evaluation.auditTrail + "GOBACKEND_UP_SELECTIVE: $approved"
                )
            } else {
                TunnelStartResult.Failed(
                    reasonCode = "GOBACKEND_NOT_UP",
                    message = "GoBackend retornou estado $state ao tentar ativar túnel."
                )
            }
        } catch (be: BackendException) {
            if (be.reason == BackendException.Reason.VPN_NOT_AUTHORIZED) {
                TunnelStartResult.PermissionRequired("Permissão VPN negada ou revogada pelo sistema.")
            } else {
                TunnelStartResult.Failed(
                    reasonCode = "GOBACKEND_${be.reason.name}",
                    message = "Falha WireGuard GoBackend: ${be.reason}"
                )
            }
        } catch (t: Throwable) {
            TunnelStartResult.Failed(
                reasonCode = "GOBACKEND_EXCEPTION",
                message = "Exceção ao ativar túnel WireGuard: ${t.message}"
            )
        }
    }

    override fun stopTunnel(reason: VpnEndReason): TrafficStats {
        val finalStats = getTrafficStats()
        lastStats = finalStats
        liveIpcStatsReceived.set(false)
        pendingStartRef.getAndSet(null)?.complete(
            IpcStartOutcome.Failed("VPN_STOPPED_BY_CALLER", "Túnel cancelado pelo cliente ($reason).")
        )
        if (dispatchToVpnProcess) {
            ipcCommandDispatcher(
                context,
                VpnIpcCommand(type = VpnIpcCommandType.STOP_TUNNEL, reason = reason)
            )
            remoteProcessTunnelActive = false
        } else {
            val tunnel = activeTunnelRef.get()
            val backend = goBackend
            if (tunnel != null && backend != null) {
                try {
                    backend.setState(tunnel, Tunnel.State.DOWN, null)
                } catch (_: Throwable) {
                    // Garante teardown sem crash mesmo se serviço já encerrou
                }
            }
        }
        activeAllowedRef.set(emptySet())
        activeHandleRef.set(null)
        onStateNotification?.invoke(false, emptySet(), reason.name)
        return finalStats
    }

    override fun isTunnelActive(): Boolean {
        if (dispatchToVpnProcess) {
            return remoteProcessTunnelActive
        }
        val tunnel = activeTunnelRef.get() ?: return false
        val backend = goBackend ?: return false
        return try {
            backend.getState(tunnel) == Tunnel.State.UP
        } catch (_: Throwable) {
            false
        }
    }

    override fun getActiveAllowedPackages(): Set<String> = activeAllowedRef.get()

    override fun getTrafficStats(): TrafficStats {
        if (dispatchToVpnProcess) {
            return lastStats
        }
        val tunnel = activeTunnelRef.get() ?: return lastStats
        val backend = goBackend ?: return lastStats
        return try {
            val stats = backend.getStatistics(tunnel)
            TrafficStats(rxBytes = stats.totalRx(), txBytes = stats.totalTx()).also { lastStats = it }
        } catch (_: Throwable) {
            lastStats
        }
    }

    override fun protectSocket(socketFd: Int): Boolean {
        return preflightGateway?.protectSocket(socketFd) ?: false
    }

    companion object {
        const val DEFAULT_IPC_START_TIMEOUT_MS: Long = 8_000L
    }
}

/**
 * Adaptador orientado a [VpnBuilderGateway] e [SelectiveVpnGuard].
 * Executa integralmente os 8 Guardiões (incluindo o Guardião 7 sobre `addAllowedApplication` + `establish`)
 * e permite validação unitária determinística (Os 30 Testes Críticos da Seção 28) e execução direta no serviço.
 */
class GatewayDrivenTunnelAdapter(
    private val guard: SelectiveVpnGuard,
    private val builderGateway: VpnBuilderGateway,
    private val permissionGrantedProvider: () -> Boolean = { true },
    private val statsProvider: () -> TrafficStats = { TrafficStats() },
    private val onHandshakeConnect: ((VpnPeerConfig, EstablishedTunnelHandle) -> Boolean)? = null
) : VpnTunnelAdapter {

    private var activeHandle: EstablishedTunnelHandle? = null

    override fun startSelectiveTunnel(
        peerConfig: VpnPeerConfig,
        policy: SignedVpnPolicy?,
        license: LicenseSnapshot?,
        capabilities: DeviceCapabilities,
        targetPackagesFilter: Set<String>?,
        nowEpochMs: Long,
        controlPlaneOffline: Boolean
    ): TunnelStartResult {
        // Pré-condições: Guardiões 1..6 e 8 + anti-conflito com VPN de terceiros
        val evaluation = guard.evaluatePreConditions(
            policy = policy,
            license = license,
            capabilities = capabilities,
            builderGateway = builderGateway,
            targetPackagesFilter = targetPackagesFilter,
            nowEpochMs = nowEpochMs,
            controlPlaneOffline = controlPlaneOffline
        )
        if (evaluation is GuardEvaluationResult.Denied) {
            val primary = evaluation.violations.first()
            return TunnelStartResult.BlockedByGuard(
                resultingState = evaluation.resultingState,
                reasonCode = primary.code,
                message = primary.message,
                securityEvents = evaluation.securityEvents,
                auditTrail = evaluation.auditTrail
            )
        }

        val approved = (evaluation as GuardEvaluationResult.Approved).approvedPackages

        if (!permissionGrantedProvider()) {
            return TunnelStartResult.PermissionRequired("Permissão de VPN não concedida no dispositivo.")
        }

        // Aplica otimizações de memória do runtime Go antes de estabelecer
        GoRuntimeTuner.applyLowMemoryTuning()

        // Guardião 7: addAllowedApplication obrigatório >= 1 pacote antes de establish()
        return when (val outcome = guard.applyStrictAllowlistAndEstablish(approved, builderGateway, peerConfig, nowEpochMs)) {
            is EstablishmentOutcome.Rejected -> TunnelStartResult.BlockedByGuard(
                resultingState = outcome.violation.resultingState,
                reasonCode = outcome.violation.code,
                message = outcome.violation.message,
                securityEvents = listOfNotNull(outcome.securityEvent),
                auditTrail = evaluation.auditTrail + outcome.auditTrail
            )
            is EstablishmentOutcome.EstablishFailed -> TunnelStartResult.Failed(
                reasonCode = outcome.code,
                message = outcome.message
            )
            is EstablishmentOutcome.Established -> {
                val handshakeOk = onHandshakeConnect?.invoke(peerConfig, outcome.handle) ?: true
                if (!handshakeOk) {
                    builderGateway.teardown()
                    activeHandle = null
                    TunnelStartResult.Failed(
                        reasonCode = "WIREGUARD_HANDSHAKE_FAILED",
                        message = "Handshake WireGuard com a VPS ${peerConfig.server.id} falhou."
                    )
                } else {
                    activeHandle = outcome.handle
                    TunnelStartResult.Started(
                        sessionId = outcome.handle.sessionId,
                        serverId = peerConfig.server.id,
                        allowedPackages = outcome.handle.allowedPackages,
                        auditTrail = evaluation.auditTrail + outcome.auditTrail
                    )
                }
            }
        }
    }

    override fun stopTunnel(reason: VpnEndReason): TrafficStats {
        val finalStats = statsProvider()
        activeHandle = null
        builderGateway.teardown()
        return finalStats
    }

    override fun isTunnelActive(): Boolean = activeHandle != null

    override fun getActiveAllowedPackages(): Set<String> = activeHandle?.allowedPackages ?: emptySet()

    override fun getTrafficStats(): TrafficStats = statsProvider()

    override fun protectSocket(socketFd: Int): Boolean = builderGateway.protectSocket(socketFd)
}
