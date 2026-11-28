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
import com.wireguard.android.backend.Tunnel
import java.util.Collections
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Serviço VpnService dedicado do NewLauncher v2.0 rodando no processo isolado `:vpn`.
 *
 * GARANTIAS ESTRUTURAIS:
 * - Always-on VPN e lockdown DESLIGADOS por padrão (`SUPPORTS_ALWAYS_ON=false`).
 * - Opera no mesmo processo `:vpn` que `GoBackend$VpnService`, executando `GoBackend` localmente
 *   após aplicar `GOGC=20` e `GOMEMLIMIT=18MiB`.
 * - Foreground Service + notificação discreta existem SOMENTE enquanto um túnel seletivo estiver ativo.
 * - `addAllowedApplication(pkg)` / `Interface.Builder.includeApplications(...)` usado exclusivamente
 *   para pacotes aprovados pelos 8 Guardiões; `addDisallowedApplication` é estruturalmente bloqueado.
 * - Lista vazia JAMAIS chama `establish()`.
 * - Protege sockets do túnel via `protect(fd)` contra roteamento circular.
 * - TEARDOWN AUTÔNOMO NO PROCESSO `:vpn` ([B-12]): em `onRevoke()`, remoção/substituição de APK
 *   autorizado (`packageReceiver`) ou perda total de rede (`networkCallback`), derruba imediatamente
 *   o `GoBackend` local e o FD do túnel SEM depender do processo `:app` estar acordado, e emite
 *   broadcast IPC explícito protegido por permissão `signature` (`${applicationId}.permission.SMART_VPN_IPC`).
 */
class NewLauncherVpnService : VpnService() {

    private var activePfd: ParcelFileDescriptor? = null
    private val tunnelActive = AtomicBoolean(false)
    private val activeAllowedPackages = CopyOnWriteArraySet<String>()
    private val activeSessionId = AtomicReference<String?>(null)
    private val activeServerId = AtomicReference<String?>(null)
    private val lastPeerConfig = AtomicReference<VpnPeerConfig?>(null)

    private var localGoBackend: GoBackend? = null
    private val localTunnelRef = AtomicReference<ServiceNamedTunnel?>(null)
    private val wgExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "nl-vpn-go-worker").apply { isDaemon = true }
    }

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
        override fun onLost(network: Network) {
            if (tunnelActive.get() && !hasAnyValidatedNonVpnInternet()) {
                teardownAndStopForeground(
                    reason = VpnEndReason.NETWORK_LOST,
                    ipcEventType = VpnIpcEventType.ON_NETWORK_LOST
                )
                lifecycleListener?.onNetworkLost()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        // Aplica tuning de baixa RAM para o processo :vpn antes de qualquer carga de libwg-go.so
        GoRuntimeTuner.applyLowMemoryTuning()
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        activeInstance = this
        ensureNotificationChannel()
        registerPackageMonitor()
        registerNetworkMonitor()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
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
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onRevoke() {
        // Derruba imediatamente o GoBackend no processo :vpn + avisa :app via broadcast IPC signature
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
        stopLocalGoBackendSafely()
        closeTunnelFdSafely()
        tunnelActive.set(false)
        activeAllowedPackages.clear()
        activeSessionId.set(null)
        activeServerId.set(null)
        lastPeerConfig.set(null)
        wgExecutor.shutdownNow()
        if (activeInstance === this) {
            activeInstance = null
        }
        super.onDestroy()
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
        GoRuntimeTuner.applyLowMemoryTuning()
        return GoBackend(applicationContext).also { localGoBackend = it }
    }

    private fun startLocalGoBackendTunnel(peerConfig: VpnPeerConfig, allowedPackages: Set<String>) {
        // Promove imediatamente para Foreground (obrigatório em Android 8+ após startForegroundService)
        activeAllowedPackages.clear()
        activeAllowedPackages.addAll(allowedPackages)
        promoteToForeground(allowedPackages)

        wgExecutor.execute {
            try {
                // Revalidação de conflito com VPN externa antes de acionar GoBackend
                if (!tunnelActive.get() && detectExternalActiveVpn()) {
                    emitIpcEvent(
                        VpnIpcEvent(
                            type = VpnIpcEventType.ON_TUNNEL_FAILED,
                            reason = VpnEndReason.THIRD_PARTY_VPN_CONFLICT,
                            errorCode = "THIRD_PARTY_VPN_ACTIVE",
                            detail = "Outra VPN do proprietário detectada no processo :vpn."
                        )
                    )
                    teardownAndStopForeground(VpnEndReason.THIRD_PARTY_VPN_CONFLICT, ipcEventType = null)
                    return@execute
                }

                // Constrói Config WireGuard com lista positiva estrita (zero excludeApplications)
                val wgConfig = WireGuardConfigFactory.buildSelectiveConfig(peerConfig, allowedPackages)
                val backend = ensureLocalGoBackend()
                val tunnel = localTunnelRef.get() ?: ServiceNamedTunnel(LOCAL_TUNNEL_NAME) {
                    if (tunnelActive.getAndSet(false)) {
                        val stats = readLocalGoBackendStats()
                        activeAllowedPackages.clear()
                        emitIpcEvent(
                            VpnIpcEvent(
                                type = VpnIpcEventType.ON_TUNNEL_STOPPED,
                                reason = VpnEndReason.MANUAL_STOP,
                                sessionId = activeSessionId.get(),
                                serverId = activeServerId.get(),
                                rxBytes = stats.rxBytes,
                                txBytes = stats.txBytes
                            )
                        )
                    }
                }.also { localTunnelRef.set(it) }

                val state = backend.setState(tunnel, Tunnel.State.UP, wgConfig)
                if (state == Tunnel.State.UP) {
                    lastPeerConfig.set(peerConfig)
                    activeSessionId.set(peerConfig.sessionId)
                    activeServerId.set(peerConfig.server.id)
                    activeAllowedPackages.clear()
                    activeAllowedPackages.addAll(allowedPackages)
                    tunnelActive.set(true)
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
                } else {
                    emitIpcEvent(
                        VpnIpcEvent(
                            type = VpnIpcEventType.ON_TUNNEL_FAILED,
                            sessionId = peerConfig.sessionId,
                            serverId = peerConfig.server.id,
                            errorCode = "GOBACKEND_NOT_UP",
                            detail = "GoBackend retornou estado $state no processo :vpn."
                        )
                    )
                    // Limpa localmente SEM emitir ON_TUNNEL_STOPPED(MANUAL_STOP) após ON_TUNNEL_FAILED
                    teardownAndStopForeground(VpnEndReason.VALIDATION_FAILED, ipcEventType = null)
                }
            } catch (t: Throwable) {
                emitIpcEvent(
                    VpnIpcEvent(
                        type = VpnIpcEventType.ON_TUNNEL_FAILED,
                        sessionId = peerConfig.sessionId,
                        serverId = peerConfig.server.id,
                        errorCode = "VPN_PROCESS_START_ERROR",
                        detail = t.message ?: t.javaClass.simpleName
                    )
                )
                // Limpa localmente SEM sobrescrever ON_TUNNEL_FAILED com MANUAL_STOP
                teardownAndStopForeground(VpnEndReason.VALIDATION_FAILED, ipcEventType = null)
            }
        }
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
        try {
            backend.setState(tunnel, Tunnel.State.DOWN, null)
        } catch (_: Throwable) {
            // Garante que o teardown nunca lança exceção no encerramento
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
        val prevSession = activeSessionId.getAndSet(null)
        val prevServer = activeServerId.getAndSet(null)
        val finalStats = readLocalGoBackendStats()
        lastPeerConfig.set(null)

        // 1. Derruba imediatamente GoBackend + TUN FD localmente no processo :vpn
        stopLocalGoBackendSafely()
        closeTunnelFdSafely()
        tunnelActive.set(false)
        activeAllowedPackages.clear()

        // 2. Remove notificação Foreground e encerra serviço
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

    private fun emitIpcEvent(event: VpnIpcEvent) {
        SmartVpnIpcProtocol.sendEventFromVpnProcess(applicationContext, event)
    }

    internal fun attachEstablishedPfd(pfd: ParcelFileDescriptor, allowedPackages: Set<String>) {
        closeTunnelFdSafely()
        activePfd = pfd
        activeAllowedPackages.clear()
        activeAllowedPackages.addAll(allowedPackages)
        tunnelActive.set(true)
        promoteToForeground(allowedPackages)
    }

    internal fun isOwnTunnelActive(): Boolean = tunnelActive.get()

    internal fun detectExternalActiveVpn(): Boolean {
        return AndroidThirdPartyVpnDetector(applicationContext).detect(tunnelActive.get()).isActive
    }

    private fun hasAnyValidatedNonVpnInternet(): Boolean {
        val cm = connectivityManager ?: return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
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

    private fun promoteToForeground(allowedPackages: Set<String>) {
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
        val contentText = if (appCount == 1) {
            "Rota alternativa ativa exclusivamente para o app de TV autorizado."
        } else {
            "Rota alternativa ativa exclusivamente para $appCount apps de TV autorizados."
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
         * Verifica se o sistema exige solicitação de permissão VPN (retorna Intent de consentimento ou null).
         */
        fun prepareConsentIntent(context: Context): Intent? = prepare(context.applicationContext)

        fun notifyTunnelActive(context: Context, allowedPackages: Set<String>) {
            if (allowedPackages.isEmpty() || allowedPackages.any { ProtectedAppsPolicy.isProtected(it) }) return
            val intent = Intent(context.applicationContext, NewLauncherVpnService::class.java).apply {
                action = ACTION_SHOW_ACTIVE_NOTIFICATION
                putStringArrayListExtra(EXTRA_ALLOWED_PACKAGES, ArrayList(allowedPackages))
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.applicationContext.startForegroundService(intent)
            } else {
                context.applicationContext.startService(intent)
            }
        }

        fun notifyTunnelStopped(context: Context, reason: VpnEndReason) {
            SmartVpnIpcProtocol.dispatchCommandToVpnService(
                context,
                VpnIpcCommand(type = VpnIpcCommandType.STOP_TUNNEL, reason = reason)
            )
        }
    }
}
