package com.newlauncher.smartvpn.tunnel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.OsConstants
import androidx.core.app.NotificationCompat
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Statistics
import com.wireguard.android.backend.Tunnel
import java.util.Collections
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Serviço VpnService dedicado do NewLauncher v4.3.2 rodando no processo isolado `:vpn`.
 *
 * GARANTIAS ESTRUTURAIS:
 * - Always-on VPN e lockdown DESLIGADOS por padrão (`SUPPORTS_ALWAYS_ON=false`).
 * - Opera no mesmo processo `:vpn` que `GoBackend$VpnService`, executando `GoBackend` localmente
 *   após aplicar tuning adaptativo por RAM ([GoRuntimeTuner.applyAdaptiveTuning]).
 * - [P0-1] Promove imediatamente para Foreground na 1ª linha de `onStartCommand()` (em `runCatching`)
 *   para evitar crash `ForegroundServiceDidNotStartInTimeException` em Android 8–15 (API 26–35).
 * - [P0-3] Serializa TODAS as operações de `GoBackend` (`START_TUNNEL`, `RELOAD`, `STOP_TUNNEL`,
 *   `onRevoke`, `onLost`, soft-rebind e `onDestroy`) no mesmo `wgExecutor` single-thread, e trata
 *   `ServiceNamedTunnel.onStateChange(DOWN)` eliminando Foreground zumbi e emitindo `ON_REVOKE`
 *   quando `VpnService.prepare() != null`.
 * - [P0-4] Confirma handshake WireGuard real (`latestHandshakeEpochMillis > 0` ou `rxBytes > 0`
 *   em até 5s com polling de 250ms) antes de emitir `ON_TUNNEL_STARTED`.
 * - [P0-8] Debounce de 4.5s em `onLost` (imune a micro-quedas) + soft-rebind automático no `wgExecutor`
 *   ao alternar entre Wi-Fi ↔ Cabo para renovar socket UDP no novo `NetID`.
 * - [P0-9] Broadcast IPC periódico de `rxBytes`/`txBytes` reais a cada 30s (`ON_TRAFFIC_STATS`).
 * - `addAllowedApplication(pkg)` / `Interface.Builder.includeApplications(...)` usado exclusivamente
 *   para pacotes aprovados pelos 8 Guardiões; `addDisallowedApplication` é estruturalmente bloqueado.
 */
class NewLauncherVpnService : VpnService() {

    private var activePfd: ParcelFileDescriptor? = null
    private val tunnelActive = AtomicBoolean(false)
    private val stoppingInternally = AtomicBoolean(false)
    private val operationGeneration = AtomicLong(0L)
    private val activeAllowedPackages = CopyOnWriteArraySet<String>()
    private val activeSessionId = AtomicReference<String?>(null)
    private val activeServerId = AtomicReference<String?>(null)
    private val lastPeerConfig = AtomicReference<VpnPeerConfig?>(null)

    private var localGoBackend: GoBackend? = null
    private val localTunnelRef = AtomicReference<ServiceNamedTunnel?>(null)
    @Volatile
    private var wgWorkerThread: Thread? = null
    private val wgExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "nl-vpn-go-worker").apply {
            isDaemon = true
            wgWorkerThread = this
        }
    }

    private val activePhysicalNetwork = AtomicReference<Network?>(null)
    private val pendingNetworkLostTask = AtomicReference<ScheduledFuture<*>?>(null)
    private val periodicStatsTask = AtomicReference<ScheduledFuture<*>?>(null)
    @Volatile
    private var lastSoftRebindEpochMs: Long = 0L

    private var packageMonitorRegistered = false
    private var networkCallbackRegistered = false
    private var connectivityManager: ConnectivityManager? = null

    private class ServiceNamedTunnel(
        private val tunnelName: String,
        private val onDownFromBackend: () -> Unit
    ) : Tunnel {
        override fun getName(): String = tunnelName
        override fun onStateChange(newState: Tunnel.State) {
            if (newState == Tunnel.State.DOWN) {
                onDownFromBackend()
            }
        }
    }

    private val packageReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val pkg = intent.data?.schemeSpecificPart
                ?.let { ProtectedAppsPolicy.normalizePackageName(it) }
                ?: return
            val decision = evaluatePackageChangeAction(action, pkg, activeAllowedPackages) ?: return
            // Teardown imediato e autônomo no processo :vpn + notificação IPC signature para :app
            teardownAndStopForeground(
                reason = decision.endReason,
                ipcEventType = decision.ipcEventType,
                affectedPackage = pkg
            )
            lifecycleListener?.onPackageInvalidated(pkg, decision.endReason)
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            if (!isNonVpnInternetNetwork(network)) return
            cancelPendingNetworkLostDebounce()
            val previous = activePhysicalNetwork.getAndSet(network)
            if (previous != null && previous != network && tunnelActive.get()) {
                scheduleSoftRebindOnWorker("NETWORK_AVAILABLE_SWITCH")
            }
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            val isPhysicalInternet = !networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            if (!isPhysicalInternet) return
            cancelPendingNetworkLostDebounce()
            val previous = activePhysicalNetwork.get()
            if (previous == null) {
                activePhysicalNetwork.set(network)
            } else if (previous != network && tunnelActive.get()) {
                activePhysicalNetwork.set(network)
                scheduleSoftRebindOnWorker("NETWORK_CAPABILITIES_SWITCH")
            }
        }

        override fun onLost(network: Network) {
            activePhysicalNetwork.compareAndSet(network, null)
            if (!tunnelActive.get()) return
            if (hasAnyValidatedNonVpnInternet()) {
                // [P0-8] Outra interface física (ex.: Cabo enquanto Wi-Fi caiu) segue ativa -> soft-rebind no novo NetID!
                activePhysicalNetwork.set(findCurrentNonVpnNetwork())
                scheduleSoftRebindOnWorker("PRIMARY_NETWORK_LOST_FALLBACK_ACTIVE")
            } else {
                // [P0-8] Debounce de 4.5s para evitar matar túnel em micro-quedas ou roaming de Wi-Fi
                scheduleDebouncedNetworkLostTeardown()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        // [P2-1] Tuning adaptativo por RAM para o processo :vpn antes de qualquer carga de libwg-go.so
        GoRuntimeTuner.applyAdaptiveTuning(applicationContext)
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        activePhysicalNetwork.set(findCurrentNonVpnNetwork())
        activeInstance = this
        ensureNotificationChannel()
        registerPackageMonitor()
        registerNetworkMonitor()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // [P0-1] Promover imediatamente para Foreground na 1ª linha (em runCatching) ANTES de validar
        // payload/guard, evitando crash fatal ForegroundServiceDidNotStartInTimeException (API 26–35).
        promoteToForeground(activeAllowedPackages)

        val action = intent?.action
        when (action) {
            SmartVpnIpcProtocol.ACTION_VPN_IPC_COMMAND -> {
                val command = SmartVpnIpcProtocol.parseCommandIntent(intent)
                if (command == null) {
                    teardownAndStopForeground(VpnEndReason.GUARD_REJECTED, VpnIpcEventType.ON_TUNNEL_STOPPED)
                } else {
                    handleIpcCommand(command)
                }
            }
            ACTION_SHOW_ACTIVE_NOTIFICATION -> {
                val pkgs = intent.getStringArrayListExtra(EXTRA_ALLOWED_PACKAGES)?.toSet().orEmpty()
                if (pkgs.isEmpty() || pkgs.any { ProtectedAppsPolicy.isProtected(it) }) {
                    teardownAndStopForeground(VpnEndReason.GUARD_REJECTED, VpnIpcEventType.ON_TUNNEL_STOPPED)
                } else {
                    activeAllowedPackages.clear()
                    activeAllowedPackages.addAll(pkgs)
                    tunnelActive.set(true)
                    promoteToForeground(pkgs)
                }
            }
            ACTION_STOP_SELECTIVE_VPN -> {
                val reasonName = intent.getStringExtra(EXTRA_END_REASON)
                val reason = reasonName?.let { runCatching { VpnEndReason.valueOf(it) }.getOrNull() }
                    ?: VpnEndReason.MANUAL_STOP
                teardownAndStopForeground(reason, VpnIpcEventType.ON_TUNNEL_STOPPED)
            }
            else -> {
                // Evita ativação espontânea (ex.: Always-on VPN sem necessidade comprovada)
                if (!tunnelActive.get()) {
                    stopForegroundCompat()
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onRevoke() {
        // [P0-3] Derruba GoBackend no wgExecutor single-thread + avisa :app via broadcast IPC signature
        teardownAndStopForeground(
            reason = VpnEndReason.PERMISSION_REVOKED,
            ipcEventType = VpnIpcEventType.ON_REVOKE
        )
        lifecycleListener?.onPermissionRevoked()
        super.onRevoke()
    }

    override fun onDestroy() {
        unregisterPackageMonitor()
        unregisterNetworkMonitor()
        operationGeneration.incrementAndGet()
        cancelPendingNetworkLostDebounce()
        cancelPeriodicStatsTimer()

        // [P0-3] Serializa encerramento do GoBackend no próprio wgExecutor (nunca na Main Thread em corrida!)
        runCatching {
            if (Thread.currentThread() === wgWorkerThread) {
                stopLocalGoBackendSafely()
                closeTunnelFdSafely()
            } else if (!wgExecutor.isShutdown) {
                wgExecutor.submit {
                    stopLocalGoBackendSafely()
                    closeTunnelFdSafely()
                }.get(1_500L, TimeUnit.MILLISECONDS)
            }
        }
        tunnelActive.set(false)
        activeAllowedPackages.clear()
        activeSessionId.set(null)
        activeServerId.set(null)
        lastPeerConfig.set(null)
        OwnVpnProcessMarker.markStopped(applicationContext)
        wgExecutor.shutdownNow()
        if (activeInstance === this) {
            activeInstance = null
        }
        super.onDestroy()
    }

    private fun runOnWgExecutor(task: () -> Unit) {
        if (Thread.currentThread() === wgWorkerThread) {
            task()
        } else {
            try {
                wgExecutor.execute(task)
            } catch (_: Throwable) {
                // Executor já encerrado em onDestroy
            }
        }
    }

    private fun handleIpcCommand(command: VpnIpcCommand) {
        when (command.type) {
            VpnIpcCommandType.START_TUNNEL -> {
                val peer = command.peerConfig
                val pkgs = command.allowedPackages
                if (peer == null || pkgs.isEmpty() || pkgs.any { ProtectedAppsPolicy.isProtected(it) }) {
                    emitIpcEvent(
                        VpnIpcEvent(
                            type = VpnIpcEventType.ON_TUNNEL_FAILED,
                            reason = VpnEndReason.GUARD_REJECTED,
                            errorCode = "VPN_PROCESS_GUARD_REJECTED",
                            detail = "Comando START_TUNNEL rejeitado no processo :vpn por política anti-VPN-global."
                        )
                    )
                    teardownAndStopForeground(VpnEndReason.GUARD_REJECTED, ipcEventType = null)
                    return
                }
                startLocalGoBackendTunnel(peer, pkgs)
            }
            VpnIpcCommandType.RELOAD -> {
                val peer = command.peerConfig ?: lastPeerConfig.get()
                val pkgs = command.allowedPackages
                if (peer == null || pkgs.isEmpty() || pkgs.any { ProtectedAppsPolicy.isProtected(it) }) {
                    teardownAndStopForeground(VpnEndReason.POLICY_INVALID, VpnIpcEventType.ON_TUNNEL_STOPPED)
                    return
                }
                startLocalGoBackendTunnel(peer, pkgs)
            }
            VpnIpcCommandType.STOP_TUNNEL -> {
                val reason = command.reason ?: VpnEndReason.MANUAL_STOP
                teardownAndStopForeground(reason, VpnIpcEventType.ON_TUNNEL_STOPPED)
            }
        }
    }

    private fun ensureLocalGoBackend(): GoBackend {
        val existing = localGoBackend
        if (existing != null) return existing
        GoRuntimeTuner.applyAdaptiveTuning(applicationContext)
        return GoBackend(applicationContext).also { localGoBackend = it }
    }

    private fun startLocalGoBackendTunnel(peerConfig: VpnPeerConfig, allowedPackages: Set<String>) {
        val expectedGen = operationGeneration.incrementAndGet()
        cancelPendingNetworkLostDebounce()
        activeAllowedPackages.clear()
        activeAllowedPackages.addAll(allowedPackages)
        promoteToForeground(allowedPackages)

        runOnWgExecutor {
            startTunnelOnWorker(peerConfig, allowedPackages, expectedGen)
        }
    }

    private fun startTunnelOnWorker(
        peerConfig: VpnPeerConfig,
        allowedPackages: Set<String>,
        expectedGen: Long
    ) {
        if (operationGeneration.get() != expectedGen) return
        try {
            // Revalidação de conflito com VPN externa antes de acionar GoBackend
            if (!tunnelActive.get() && detectExternalActiveVpn()) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_FAILED,
                        sessionId = peerConfig.sessionId,
                        serverId = peerConfig.server.id,
                        reason = VpnEndReason.THIRD_PARTY_VPN_CONFLICT,
                        errorCode = "THIRD_PARTY_VPN_ACTIVE",
                        detail = "Outra VPN do proprietário detectada no processo :vpn."
                    )
                )
                performTeardownOnWorker(VpnEndReason.THIRD_PARTY_VPN_CONFLICT, ipcEventType = null)
                return
            }

            // Constrói Config WireGuard com lista positiva estrita (zero excludeApplications)
            val wgConfig = WireGuardConfigFactory.buildSelectiveConfig(peerConfig, allowedPackages)
            val backend = ensureLocalGoBackend()
            val tunnel = localTunnelRef.get() ?: ServiceNamedTunnel(LOCAL_TUNNEL_NAME) {
                runOnWgExecutor { handleUnexpectedBackendDownOnWorker() }
            }.also { localTunnelRef.set(it) }

            val state = backend.setState(tunnel, Tunnel.State.UP, wgConfig)
            if (operationGeneration.get() != expectedGen) {
                return
            }
            if (state != Tunnel.State.UP) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_FAILED,
                        sessionId = peerConfig.sessionId,
                        serverId = peerConfig.server.id,
                        errorCode = "GOBACKEND_NOT_UP",
                        detail = "GoBackend retornou estado $state no processo :vpn."
                    )
                )
                performTeardownOnWorker(VpnEndReason.VALIDATION_FAILED, ipcEventType = null)
                return
            }

            // [P0-4] Polling real de handshake WireGuard (até 5s, a cada 250ms) antes de declarar ON_TUNNEL_STARTED
            val handshakeConfirmed = awaitHandshakeConfirmation(
                timeoutMs = HANDSHAKE_TIMEOUT_MS,
                pollIntervalMs = HANDSHAKE_POLL_INTERVAL_MS,
                isCancelled = { operationGeneration.get() != expectedGen }
            ) {
                val stats = runCatching { backend.getStatistics(tunnel) }.getOrNull()
                    ?: return@awaitHandshakeConfirmation false
                hasConfirmedHandshake(stats)
            }

            if (operationGeneration.get() != expectedGen) {
                return
            }

            if (!handshakeConfirmed) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_FAILED,
                        sessionId = peerConfig.sessionId,
                        serverId = peerConfig.server.id,
                        errorCode = "WG_HANDSHAKE_TIMEOUT",
                        detail = "Handshake WireGuard não confirmado em ${HANDSHAKE_TIMEOUT_MS}ms (UDP bloqueado ou peer indisponível)."
                    )
                )
                performTeardownOnWorker(VpnEndReason.VALIDATION_FAILED, ipcEventType = null)
                return
            }

            lastPeerConfig.set(peerConfig)
            activeSessionId.set(peerConfig.sessionId)
            activeServerId.set(peerConfig.server.id)
            activeAllowedPackages.clear()
            activeAllowedPackages.addAll(allowedPackages)
            tunnelActive.set(true)
            activePhysicalNetwork.set(findCurrentNonVpnNetwork())
            OwnVpnProcessMarker.markActive(applicationContext, peerConfig.sessionId)
            startPeriodicStatsTimer()

            val stats = readLocalGoBackendStats()
            emitIpcEvent(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_TUNNEL_STARTED,
                    sessionId = peerConfig.sessionId,
                    serverId = peerConfig.server.id,
                    allowedPackages = allowedPackages,
                    rxBytes = stats.rxBytes,
                    txBytes = stats.txBytes
                )
            )
        } catch (t: Throwable) {
            if (operationGeneration.get() != expectedGen) return
            emitIpcEvent(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_TUNNEL_FAILED,
                    sessionId = peerConfig.sessionId,
                    serverId = peerConfig.server.id,
                    errorCode = "VPN_PROCESS_START_ERROR",
                    detail = t.message ?: t.javaClass.simpleName
                )
            )
            performTeardownOnWorker(VpnEndReason.VALIDATION_FAILED, ipcEventType = null)
        }
    }

    /**
     * [P0-3] Trata encerramento inesperado reportado por `GoBackend$VpnService` (`ServiceNamedTunnel.onStateChange(DOWN)`):
     * - Verifica `VpnService.prepare(applicationContext) != null` para emitir `ON_REVOKE` quando revogado;
     * - Encerra sempre a notificação Foreground (`stopForeground(REMOVE)` + `stopSelf()`) eliminando zumbis;
     * - Notifica `:app` para sair de `VPN_ACTIVE` e fechar a sessão no backend.
     */
    private fun handleUnexpectedBackendDownOnWorker() {
        if (stoppingInternally.get()) {
            return
        }
        cancelPendingNetworkLostDebounce()
        cancelPeriodicStatsTimer()

        val wasActive = tunnelActive.getAndSet(false)
        val prevSession = activeSessionId.getAndSet(null)
        val prevServer = activeServerId.getAndSet(null)
        val finalStats = readLocalGoBackendStats()
        lastPeerConfig.set(null)
        activeAllowedPackages.clear()
        closeTunnelFdSafely()
        OwnVpnProcessMarker.markStopped(applicationContext)

        stopForegroundCompat()
        stopSelf()

        if (!wasActive && prevSession == null) {
            return
        }

        val permissionRevoked = runCatching { VpnService.prepare(applicationContext) }.getOrNull() != null
        if (permissionRevoked) {
            emitIpcEvent(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_REVOKE,
                    reason = VpnEndReason.PERMISSION_REVOKED,
                    sessionId = prevSession,
                    serverId = prevServer,
                    rxBytes = finalStats.rxBytes,
                    txBytes = finalStats.txBytes
                )
            )
            lifecycleListener?.onPermissionRevoked()
        } else {
            emitIpcEvent(
                VpnIpcEvent(
                    type = VpnIpcEventType.ON_TUNNEL_STOPPED,
                    reason = VpnEndReason.MANUAL_STOP,
                    sessionId = prevSession,
                    serverId = prevServer,
                    detail = "UNEXPECTED_BACKEND_DOWN",
                    rxBytes = finalStats.rxBytes,
                    txBytes = finalStats.txBytes
                )
            )
            lifecycleListener?.onTunnelStopped(VpnEndReason.MANUAL_STOP)
        }
    }

    /**
     * [P0-8] Agenda teardown com debounce de 4.5s em `onLost` (cancelado automaticamente se a rede retornar).
     */
    private fun scheduleDebouncedNetworkLostTeardown() {
        cancelPendingNetworkLostDebounce()
        val expectedGen = operationGeneration.get()
        try {
            val future = wgExecutor.schedule(
                {
                    if (operationGeneration.get() != expectedGen) return@schedule
                    if (tunnelActive.get() && !hasAnyValidatedNonVpnInternet()) {
                        performTeardownOnWorker(
                            reason = VpnEndReason.NETWORK_LOST,
                            ipcEventType = VpnIpcEventType.ON_NETWORK_LOST
                        )
                        lifecycleListener?.onNetworkLost()
                    }
                },
                NETWORK_LOST_DEBOUNCE_MS,
                TimeUnit.MILLISECONDS
            )
            pendingNetworkLostTask.set(future)
        } catch (_: Throwable) {
            // Executor já encerrado
        }
    }

    private fun cancelPendingNetworkLostDebounce() {
        pendingNetworkLostTask.getAndSet(null)?.cancel(false)
    }

    /**
     * [P0-8] Executa soft-rebind serializado no `wgExecutor` quando a rede física ativa muda (Wi-Fi ↔ Cabo),
     * renovando o socket UDP no novo `NetID` sem perder `sessionId` nem sair de `VPN_ACTIVE`.
     */
    private fun scheduleSoftRebindOnWorker(trigger: String) {
        val expectedGen = operationGeneration.get()
        runOnWgExecutor {
            if (operationGeneration.get() != expectedGen || !tunnelActive.get()) return@runOnWgExecutor
            val nowMs = System.currentTimeMillis()
            if ((nowMs - lastSoftRebindEpochMs) < SOFT_REBIND_MIN_INTERVAL_MS) return@runOnWgExecutor
            val peer = lastPeerConfig.get() ?: return@runOnWgExecutor
            val pkgs = LinkedHashSet(activeAllowedPackages)
            if (pkgs.isEmpty() || pkgs.any { ProtectedAppsPolicy.isProtected(it) }) return@runOnWgExecutor
            val backend = localGoBackend ?: return@runOnWgExecutor
            val tunnel = localTunnelRef.get() ?: return@runOnWgExecutor

            lastSoftRebindEpochMs = nowMs
            try {
                val wgConfig = WireGuardConfigFactory.buildSelectiveConfig(peer, pkgs)
                stopLocalGoBackendSafely()
                if (operationGeneration.get() != expectedGen) return@runOnWgExecutor
                val state = backend.setState(tunnel, Tunnel.State.UP, wgConfig)
                if (state != Tunnel.State.UP) {
                    emitIpcEvent(
                        VpnIpcEvent(
                            type = VpnIpcEventType.ON_TUNNEL_FAILED,
                            sessionId = peer.sessionId,
                            serverId = peer.server.id,
                            errorCode = "SOFT_REBIND_FAILED",
                            detail = "Soft-rebind ($trigger) retornou estado $state."
                        )
                    )
                    performTeardownOnWorker(VpnEndReason.NETWORK_LOST, ipcEventType = null)
                }
            } catch (t: Throwable) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_FAILED,
                        sessionId = peer.sessionId,
                        serverId = peer.server.id,
                        errorCode = "SOFT_REBIND_EXCEPTION",
                        detail = "Soft-rebind ($trigger) falhou: ${t.message ?: t.javaClass.simpleName}"
                    )
                )
                performTeardownOnWorker(VpnEndReason.NETWORK_LOST, ipcEventType = null)
            }
        }
    }

    /**
     * [P0-9] Emite broadcast IPC periódico de `rxBytes`/`txBytes` reais a cada 30s a partir de
     * `GoBackend.getStatistics(tunnel)` (imune às restrições de `TrafficStats` no Android 10–15).
     */
    private fun startPeriodicStatsTimer() {
        cancelPeriodicStatsTimer()
        try {
            val task = wgExecutor.scheduleWithFixedDelay(
                {
                    if (!tunnelActive.get()) {
                        cancelPeriodicStatsTimer()
                        return@scheduleWithFixedDelay
                    }
                    val stats = readLocalGoBackendStats()
                    emitIpcEvent(
                        VpnIpcEvent(
                            type = VpnIpcEventType.ON_TRAFFIC_STATS,
                            sessionId = activeSessionId.get(),
                            serverId = activeServerId.get(),
                            allowedPackages = LinkedHashSet(activeAllowedPackages),
                            rxBytes = stats.rxBytes,
                            txBytes = stats.txBytes
                        )
                    )
                },
                TRAFFIC_STATS_BROADCAST_INTERVAL_MS,
                TRAFFIC_STATS_BROADCAST_INTERVAL_MS,
                TimeUnit.MILLISECONDS
            )
            periodicStatsTask.set(task)
        } catch (_: Throwable) {
            // Executor já encerrado
        }
    }

    private fun cancelPeriodicStatsTimer() {
        periodicStatsTask.getAndSet(null)?.cancel(false)
    }

    private fun readLocalGoBackendStats(): TrafficStats {
        val backend = localGoBackend ?: return TrafficStats()
        val tunnel = localTunnelRef.get() ?: return TrafficStats()
        return try {
            val stats = backend.getStatistics(tunnel)
            TrafficStats(rxBytes = stats.totalRx(), txBytes = stats.totalTx())
        } catch (_: Throwable) {
            TrafficStats()
        }
    }

    private fun stopLocalGoBackendSafely() {
        val backend = localGoBackend ?: return
        val tunnel = localTunnelRef.get() ?: return
        stoppingInternally.set(true)
        try {
            backend.setState(tunnel, Tunnel.State.DOWN, null)
        } catch (_: Throwable) {
            // Garante que o teardown nunca lança exceção no encerramento
        } finally {
            stoppingInternally.set(false)
        }
    }

    /**
     * Cria um [VpnBuilderGateway] real acoplado a esta instância de [VpnService].
     */
    fun createBuilderGateway(): VpnBuilderGateway = AndroidVpnBuilderGateway(this)

    fun teardownAndStopForeground(
        reason: VpnEndReason,
        ipcEventType: VpnIpcEventType? = VpnIpcEventType.ON_TUNNEL_STOPPED,
        affectedPackage: String? = null
    ) {
        operationGeneration.incrementAndGet()
        cancelPendingNetworkLostDebounce()
        cancelPeriodicStatsTimer()
        runOnWgExecutor {
            performTeardownOnWorker(reason, ipcEventType, affectedPackage)
        }
    }

    private fun performTeardownOnWorker(
        reason: VpnEndReason,
        ipcEventType: VpnIpcEventType?,
        affectedPackage: String? = null
    ) {
        cancelPendingNetworkLostDebounce()
        cancelPeriodicStatsTimer()

        val prevSession = activeSessionId.getAndSet(null)
        val prevServer = activeServerId.getAndSet(null)
        val finalStats = readLocalGoBackendStats()
        lastPeerConfig.set(null)

        // 1. Derruba imediatamente GoBackend + TUN FD no wgExecutor single-thread
        stopLocalGoBackendSafely()
        closeTunnelFdSafely()
        tunnelActive.set(false)
        activeAllowedPackages.clear()
        OwnVpnProcessMarker.markStopped(applicationContext)

        // 2. Remove notificação Foreground e encerra serviço
        stopForegroundCompat()
        stopSelf()

        // 3. Notifica o processo :app via broadcast explícito protegido por permissão signature (com rx/tx reais!)
        if (ipcEventType != null) {
            emitIpcEvent(
                VpnIpcEvent(
                    type = ipcEventType,
                    packageName = affectedPackage,
                    reason = reason,
                    sessionId = prevSession,
                    serverId = prevServer,
                    rxBytes = finalStats.rxBytes,
                    txBytes = finalStats.txBytes
                )
            )
            if (ipcEventType != VpnIpcEventType.ON_TUNNEL_STOPPED) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_STOPPED,
                        packageName = affectedPackage,
                        reason = reason,
                        sessionId = prevSession,
                        serverId = prevServer,
                        rxBytes = finalStats.rxBytes,
                        txBytes = finalStats.txBytes
                    )
                )
            }
        }
        lifecycleListener?.onTunnelStopped(reason)
    }

    private fun stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Throwable) {
            // Serviço pode não estar em foreground
        }
    }

    private fun emitIpcEvent(event: VpnIpcEvent) {
        SmartVpnIpcProtocol.sendEventFromVpnProcess(applicationContext, event)
    }

    internal fun attachEstablishedPfd(pfd: ParcelFileDescriptor, allowedPackages: Set<String>) {
        closeTunnelFdSafely()
        activePfd = pfd
        activeAllowedPackages.clear()
        activeAllowedPackages.addAll(allowedPackages)
        tunnelActive.set(true)
        OwnVpnProcessMarker.markActive(applicationContext, activeSessionId.get())
        promoteToForeground(allowedPackages)
    }

    internal fun isOwnTunnelActive(): Boolean = tunnelActive.get()

    internal fun detectExternalActiveVpn(): Boolean {
        return AndroidThirdPartyVpnDetector(applicationContext).detect(tunnelActive.get()).isActive
    }

    private fun isNonVpnInternetNetwork(network: Network): Boolean {
        val cm = connectivityManager ?: return false
        return runCatching {
            val caps = cm.getNetworkCapabilities(network) ?: return@runCatching false
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(false)
    }

    private fun findCurrentNonVpnNetwork(): Network? {
        val cm = connectivityManager ?: return null
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val active = cm.activeNetwork
                if (active != null && isNonVpnInternetNetwork(active)) {
                    return@runCatching active
                }
                @Suppress("DEPRECATION")
                cm.allNetworks.firstOrNull { net -> isNonVpnInternetNetwork(net) }
            } else {
                null
            }
        }.getOrNull()
    }

    private fun hasAnyValidatedNonVpnInternet(): Boolean {
        val cm = connectivityManager ?: return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val active = cm.activeNetwork
                if (active != null && isNonVpnInternetNetwork(active)) {
                    return true
                }
                @Suppress("DEPRECATION")
                cm.allNetworks.any { net ->
                    val caps = cm.getNetworkCapabilities(net)
                    caps != null &&
                        !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                }
            } else {
                @Suppress("DEPRECATION")
                cm.activeNetworkInfo?.isConnected == true
            }
        } catch (_: Throwable) {
            true
        }
    }

    private fun promoteToForeground(allowedPackages: Set<String>): Boolean {
        return runCatching {
            ensureNotificationChannel()
            val notification = buildDiscreteNotification(allowedPackages)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        }.getOrDefault(false)
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                "NewLauncher Smart VPN",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Exibida apenas enquanto a rota alternativa seletiva estiver ativa para o app de TV autorizado."
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildDiscreteNotification(allowedPackages: Set<String>): Notification {
        val appCount = allowedPackages.size
        val contentText = when (appCount) {
            0 -> "Preparando rota alternativa seletiva para o app de TV autorizado."
            1 -> "Rota alternativa ativa exclusivamente para o app de TV autorizado."
            else -> "Rota alternativa ativa exclusivamente para $appCount apps de TV autorizados."
        }
        return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setContentTitle("NewLauncher Smart Connection")
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun registerPackageMonitor() {
        if (packageMonitorRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addAction(Intent.ACTION_PACKAGE_FULLY_REMOVED)
            addAction(Intent.ACTION_PACKAGE_REPLACED)
            addDataScheme("package")
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(packageReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(packageReceiver, filter)
            }
            packageMonitorRegistered = true
        } catch (_: Throwable) {
            packageMonitorRegistered = false
        }
    }

    private fun unregisterPackageMonitor() {
        if (!packageMonitorRegistered) return
        try {
            unregisterReceiver(packageReceiver)
        } catch (_: Throwable) {
            // Ignora se já desregistrado
        } finally {
            packageMonitorRegistered = false
        }
    }

    private fun registerNetworkMonitor() {
        if (networkCallbackRegistered) return
        val cm = connectivityManager ?: return
        try {
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(request, networkCallback)
            networkCallbackRegistered = true
        } catch (_: Throwable) {
            networkCallbackRegistered = false
        }
    }

    private fun unregisterNetworkMonitor() {
        if (!networkCallbackRegistered) return
        try {
            connectivityManager?.unregisterNetworkCallback(networkCallback)
        } catch (_: Throwable) {
            // Ignora
        } finally {
            networkCallbackRegistered = false
        }
    }

    private fun closeTunnelFdSafely() {
        val pfd = activePfd
        activePfd = null
        if (pfd != null) {
            try {
                pfd.close()
            } catch (_: Throwable) {
                // Ignora erro de fechamento
            }
        }
    }

    /**
     * Listener in-process opcional (mantido por retrocompatibilidade; entre `:vpn` e `:app`
     * a comunicação oficial ocorre via [SmartVpnIpcProtocol] com permissão `signature`).
     */
    interface VpnServiceLifecycleListener {
        fun onPermissionRevoked()
        fun onPackageInvalidated(packageName: String, reason: VpnEndReason)
        fun onNetworkLost()
        fun onTunnelStopped(reason: VpnEndReason)
    }

    /**
     * Decisão pura e testável de teardown autônomo quando o sistema notifica mudança de pacote no processo `:vpn`.
     */
    data class PackageTeardownDecision(
        val endReason: VpnEndReason,
        val ipcEventType: VpnIpcEventType
    )

    /**
     * Gateway real sobre `VpnService.Builder` com bloqueio físico contra VPN global e lista de exclusão.
     */
    class AndroidVpnBuilderGateway(
        private val service: NewLauncherVpnService
    ) : VpnBuilderGateway {

        private var currentBuilder: Builder? = null
        private val addedAllowed = LinkedHashSet<String>()

        override fun resetBuilder() {
            currentBuilder = service.Builder()
            addedAllowed.clear()
        }

        override fun addAllowedApplication(packageName: String): Boolean {
            val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
            if (ProtectedAppsPolicy.isProtected(normalized)) {
                return false
            }
            val builder = currentBuilder ?: service.Builder().also { currentBuilder = it }
            return try {
                builder.addAllowedApplication(normalized)
                addedAllowed += normalized
                true
            } catch (_: Throwable) {
                false
            }
        }

        override fun addDisallowedApplication(packageName: String): Boolean {
            // PROIBIDO ESTRUTURALMENTE: NewLauncher v2.0 opera EXCLUSIVAMENTE por lista positiva estrita!
            return false
        }

        override fun establish(
            peerConfig: VpnPeerConfig,
            allowedPackages: Set<String>,
            nowEpochMs: Long
        ): EstablishedTunnelHandle? {
            if (allowedPackages.isEmpty() || addedAllowed.isEmpty()) {
                // JAMAIS chamar establish() com lista vazia (evita fallback para VPN global!)
                return null
            }
            if (allowedPackages.any { ProtectedAppsPolicy.isProtected(it) } ||
                addedAllowed.any { ProtectedAppsPolicy.isProtected(it) }
            ) {
                return null
            }

            val builder = currentBuilder ?: return null
            val v4Parts = peerConfig.addressV4.split("/")
            val v4Addr = v4Parts.getOrNull(0) ?: return null
            val v4Prefix = v4Parts.getOrNull(1)?.toIntOrNull() ?: 32

            builder
                .setSession("NewLauncher-${peerConfig.sessionId.take(12)}")
                .addAddress(v4Addr, v4Prefix)
                .addDnsServer(peerConfig.dnsV4)
                .addRoute("0.0.0.0", 0)
                .allowFamily(OsConstants.AF_INET)
                .setMtu(peerConfig.mtu.coerceIn(1200, 1420))
                .setBlocking(true)

            val secondaryDnsV4 = peerConfig.dnsV4Secondary?.trim()
                ?.takeIf { it.isNotEmpty() && !it.equals(peerConfig.dnsV4.trim(), ignoreCase = true) }
            if (secondaryDnsV4 != null) {
                builder.addDnsServer(secondaryDnsV4)
            }

            if (!peerConfig.addressV6.isNullOrBlank()) {
                val v6Parts = peerConfig.addressV6.split("/")
                val v6Addr = v6Parts.getOrNull(0)
                val v6Prefix = v6Parts.getOrNull(1)?.toIntOrNull() ?: 128
                if (!v6Addr.isNullOrBlank()) {
                    builder.addAddress(v6Addr, v6Prefix)
                    builder.addRoute("::", 0)
                    builder.allowFamily(OsConstants.AF_INET6)
                }
            }
            if (!peerConfig.dnsV6.isNullOrBlank()) {
                builder.addDnsServer(peerConfig.dnsV6)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setMetered(false)
            }

            val pfd = builder.establish() ?: return null
            val snapshotAllowed = Collections.unmodifiableSet(LinkedHashSet(addedAllowed))
            service.attachEstablishedPfd(pfd, snapshotAllowed)
            return EstablishedTunnelHandle(
                sessionId = peerConfig.sessionId,
                allowedPackages = snapshotAllowed,
                fd = pfd.fd,
                establishedAtEpochMs = nowEpochMs
            )
        }

        override fun protectSocket(socketFd: Int): Boolean {
            return if (socketFd >= 0) service.protect(socketFd) else false
        }

        override fun teardown() {
            currentBuilder = null
            addedAllowed.clear()
            service.teardownAndStopForeground(VpnEndReason.MANUAL_STOP, VpnIpcEventType.ON_TUNNEL_STOPPED)
        }

        override fun isAnotherVpnActive(): Boolean = service.detectExternalActiveVpn()

        override fun getActiveOtherVpnPackage(): String? =
            if (service.detectExternalActiveVpn()) "external_owner_vpn" else null

        override fun getAllowedApplicationsSnapshot(): Set<String> = LinkedHashSet(addedAllowed)

        override fun getDisallowedApplicationsSnapshot(): Set<String> = emptySet()
    }

    companion object {
        const val LOCAL_TUNNEL_NAME = "nlvpn0"
        const val NOTIFICATION_CHANNEL_ID = "newlauncher_smart_vpn_channel"
        const val NOTIFICATION_ID = 20481

        /** [P0-4] Timeout e intervalo de polling para confirmação real do handshake WireGuard. */
        const val HANDSHAKE_TIMEOUT_MS: Long = 5_000L
        const val HANDSHAKE_POLL_INTERVAL_MS: Long = 250L

        /** [P0-8] Debounce de micro-quedas em onLost e intervalo mínimo entre soft-rebinds. */
        const val NETWORK_LOST_DEBOUNCE_MS: Long = 4_500L
        const val SOFT_REBIND_MIN_INTERVAL_MS: Long = 3_000L

        /** [P0-9] Intervalo de emissão periódica de estatísticas reais rx/tx via IPC. */
        const val TRAFFIC_STATS_BROADCAST_INTERVAL_MS: Long = 30_000L

        const val ACTION_SHOW_ACTIVE_NOTIFICATION = "com.newlauncher.smartvpn.ACTION_SHOW_ACTIVE_NOTIFICATION"
        const val ACTION_STOP_SELECTIVE_VPN = "com.newlauncher.smartvpn.ACTION_STOP_SELECTIVE_VPN"
        const val EXTRA_ALLOWED_PACKAGES = "extra_allowed_packages"
        const val EXTRA_END_REASON = "extra_end_reason"

        @Volatile
        var activeInstance: NewLauncherVpnService? = null
            private set

        @Volatile
        var lifecycleListener: VpnServiceLifecycleListener? = null

        /**
         * [P0-4] Verifica se as estatísticas do `GoBackend` já comprovam handshake WireGuard real
         * (`latestHandshakeEpochMillis > 0` ou `rxBytes > 0`).
         */
        fun hasConfirmedHandshake(stats: Statistics): Boolean {
            if (stats.totalRx() > 0L) return true
            val peers = stats.peers() ?: return false
            for (peerKey in peers) {
                val peerStats = stats.peer(peerKey) ?: continue
                if (peerStats.latestHandshakeEpochMillis() > 0L || peerStats.rxBytes() > 0L) {
                    return true
                }
            }
            return false
        }

        /**
         * [P0-4] Loop puro e testável de polling de handshake WireGuard (até 5s, a cada 250ms).
         */
        internal fun awaitHandshakeConfirmation(
            timeoutMs: Long = HANDSHAKE_TIMEOUT_MS,
            pollIntervalMs: Long = HANDSHAKE_POLL_INTERVAL_MS,
            isCancelled: () -> Boolean = { false },
            sleepFn: (Long) -> Unit = { ms -> Thread.sleep(ms) },
            nowMsProvider: () -> Long = { System.nanoTime() / 1_000_000L },
            checkHandshakeConfirmed: () -> Boolean
        ): Boolean {
            val startMs = nowMsProvider()
            val deadlineMs = startMs + timeoutMs.coerceAtLeast(0L)
            while (true) {
                if (isCancelled()) return false
                if (runCatching { checkHandshakeConfirmed() }.getOrDefault(false)) {
                    return true
                }
                val remaining = deadlineMs - nowMsProvider()
                if (remaining <= 0L) return false
                val step = minOf(pollIntervalMs.coerceAtLeast(1L), remaining)
                try {
                    sleepFn(step)
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                    return false
                }
            }
        }

        /**
         * Avalia se uma mudança de pacote do Android deve disparar teardown autônomo imediato no processo `:vpn`.
         */
        fun evaluatePackageChangeAction(
            action: String,
            packageName: String,
            currentAllowedPackages: Set<String>
        ): PackageTeardownDecision? {
            val norm = ProtectedAppsPolicy.normalizePackageName(packageName)
            if (norm.isEmpty() || norm !in currentAllowedPackages) return null
            return when (action) {
                Intent.ACTION_PACKAGE_REPLACED -> PackageTeardownDecision(
                    endReason = VpnEndReason.APK_REPLACED,
                    ipcEventType = VpnIpcEventType.ON_PACKAGE_REPLACED
                )
                Intent.ACTION_PACKAGE_REMOVED,
                Intent.ACTION_PACKAGE_FULLY_REMOVED -> PackageTeardownDecision(
                    endReason = VpnEndReason.APK_UNINSTALLED,
                    ipcEventType = VpnIpcEventType.ON_PACKAGE_REMOVED
                )
                else -> null
            }
        }

        /**
         * Verifica se o sistema exige solicitação de permissão VPN (retorna Intent de consentimento ou null),
         * protegido por `runCatching` contra ROMs sem `VpnDialogs` funcional ([P0-2]).
         */
        fun prepareConsentIntent(context: Context): Intent? =
            runCatching { prepare(context.applicationContext) }.getOrNull()

        /**
         * Variante com [Result] de [prepareConsentIntent] para distinguir erro de firmware de permissão concedida.
         */
        fun prepareConsentIntentResult(context: Context): Result<Intent?> =
            runCatching { prepare(context.applicationContext) }

        fun notifyTunnelActive(context: Context, allowedPackages: Set<String>) {
            if (allowedPackages.isEmpty() || allowedPackages.any { ProtectedAppsPolicy.isProtected(it) }) return
            val intent = Intent(context.applicationContext, NewLauncherVpnService::class.java).apply {
                action = ACTION_SHOW_ACTIVE_NOTIFICATION
                putStringArrayListExtra(EXTRA_ALLOWED_PACKAGES, ArrayList(allowedPackages))
            }
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            }
        }

        fun notifyTunnelStopped(context: Context, reason: VpnEndReason): Boolean {
            return SmartVpnIpcProtocol.dispatchCommandToVpnService(
                context,
                VpnIpcCommand(type = VpnIpcCommandType.STOP_TUNNEL, reason = reason)
            )
        }
    }
}
