package com.newlauncher.smartvpn

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.TrafficStats as AndroidTrafficStats
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import com.newlauncher.smartvpn.engine.ClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.SystemClockProvider
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.PlayerSignalAuthenticator
import com.newlauncher.smartvpn.player.SocketHttpNetworkProbe
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.PolicyIntegrityVerifier
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidPreflightVpnGateway
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import com.newlauncher.smartvpn.tunnel.NewLauncherVpnService
import com.newlauncher.smartvpn.tunnel.SmartVpnIpcProtocol
import com.newlauncher.smartvpn.tunnel.TunnelStartResult
import com.newlauncher.smartvpn.tunnel.VpnIpcEventDispatcher
import com.newlauncher.smartvpn.tunnel.VpnTunnelAdapter
import com.newlauncher.smartvpn.tunnel.WireGuardGoTunnelAdapter
import java.util.concurrent.atomic.AtomicReference

/**
 * Ponto de entrada simplificado do módulo biblioteca `:smart-vpn-core`
 * para integração direta no módulo `:app` do NewLauncher TV.
 */
object SmartVpnCore {

    private val registeredIpcReceiver = AtomicReference<BroadcastReceiver?>(null)
    private val ipcReceiverThread = AtomicReference<HandlerThread?>(null)

    /**
     * Cria uma instância de produção do [SmartConnectionEngine] conectada ao:
     * - [AndroidThirdPartyVpnDetector] + [AndroidPreflightVpnGateway] ([A-07]: detecção automática
     *   de outra VPN ativa do proprietário sem depender de preenchimento externo em `capabilities`);
     * - [WireGuardGoTunnelAdapter] em modo IPC multi-processo (`:app` -> `:vpn`);
     * - Receptor de broadcasts IPC autenticado por permissão `signature` (`${applicationId}.permission.SMART_VPN_IPC`)
     *   recebendo `ON_REVOKE`, `ON_PACKAGE_REMOVED`, `ON_PACKAGE_REPLACED`, `ON_NETWORK_LOST` e `ON_TUNNEL_STOPPED`
     *   diretamente do processo isolado `:vpn` ([B-12]).
     *
     * Assinatura 100% retrocompatível com o módulo `:app`.
     */
    fun createAndroidEngine(
        context: Context,
        policySecretProvider: () -> ByteArray,
        playerSignalSecretProvider: () -> ByteArray,
        sessionCoordinator: VpnSessionCoordinator,
        config: SmartConnectionConfig = SmartConnectionConfig(),
        networkProbe: NetworkProbe = SocketHttpNetworkProbe(),
        clock: ClockProvider = SystemClockProvider
    ): SmartConnectionEngine {
        val appContext = context.applicationContext
        val packageInspector = AndroidPackageInspector(appContext)
        val policyVerifier: PolicyIntegrityVerifier = HmacPolicySignatureVerifier(policySecretProvider)
        val guard = SelectiveVpnGuard(packageInspector, policyVerifier)
        val diagnosticProbe = ExternalAppDiagnosticProbe(networkProbe)
        val playerAuthenticator = PlayerSignalAuthenticator(playerSignalSecretProvider)

        // [A-07] Detector real de VPN externa + gateway de preflight conectados no adapter e no engine
        val adapterRef = AtomicReference<WireGuardGoTunnelAdapter?>(null)
        val thirdPartyVpnDetector = AndroidThirdPartyVpnDetector(appContext)
        val preflightGateway = AndroidPreflightVpnGateway(
            thirdPartyVpnDetector = thirdPartyVpnDetector,
            ownTunnelActiveProvider = { adapterRef.get()?.isTunnelActive() == true }
        )

        val tunnelAdapter = WireGuardGoTunnelAdapter(
            context = appContext,
            guard = guard,
            preflightGateway = preflightGateway,
            dispatchToVpnProcess = true
        ).also { adapterRef.set(it) }

        val engineTunnelAdapter: VpnTunnelAdapter = AndroidTrafficAwareTunnelAdapter(
            appContext = appContext,
            delegate = tunnelAdapter
        )

        val engine = SmartConnectionEngine(
            guard = guard,
            tunnelAdapter = engineTunnelAdapter,
            diagnosticProbe = diagnosticProbe,
            sessionCoordinator = sessionCoordinator,
            playerAuthenticator = playerAuthenticator,
            builderGatewayForPreChecks = preflightGateway,
            config = config,
            clock = clock
        )

        // [B-12 / P0-1 / P0-3 / P0-9] Despachante IPC multi-processo (:vpn -> :app) protegido por permissão signature
        val ipcDispatcher = VpnIpcEventDispatcher(
            engine = engine,
            onRemoteTunnelStateChanged = { active, allowed, event ->
                tunnelAdapter.onRemoteIpcStateChanged(
                    active = active,
                    allowedPackages = allowed,
                    rxBytes = event.rxBytes,
                    txBytes = event.txBytes,
                    event = event
                )
            }
        )
        registerIpcEventReceiver(appContext, ipcDispatcher)

        // Mantém também listener in-process opcional caso algum ambiente rode em processo único
        NewLauncherVpnService.lifecycleListener = object : NewLauncherVpnService.VpnServiceLifecycleListener {
            override fun onPermissionRevoked() {
                tunnelAdapter.onRemoteIpcStateChanged(false, emptySet())
                engine.onVpnPermissionRevoked()
            }

            override fun onPackageInvalidated(packageName: String, reason: com.newlauncher.smartvpn.model.VpnEndReason) {
                tunnelAdapter.onRemoteIpcStateChanged(false, emptySet())
                if (reason == com.newlauncher.smartvpn.model.VpnEndReason.APK_REPLACED) {
                    engine.onPackageReplaced(packageName)
                } else {
                    engine.onPackageRemoved(packageName)
                }
            }

            override fun onNetworkLost() {
                tunnelAdapter.onRemoteIpcStateChanged(false, emptySet())
                engine.onNetworkLost()
            }

            override fun onTunnelStopped(reason: com.newlauncher.smartvpn.model.VpnEndReason) {
                tunnelAdapter.onRemoteIpcStateChanged(false, emptySet())
                if (engine.state == SmartConnectionState.VPN_ACTIVE ||
                    engine.state == SmartConnectionState.DIRECT_RECOVERY_CHECK
                ) {
                    engine.onRemoteTunnelStoppedUnexpectedly(reason)
                }
            }
        }

        return engine
    }

    /**
     * Desregistra explicitamente o receptor IPC quando o ciclo de vida da aplicação encerrar (opcional).
     */
    fun unregisterIpcReceiver(context: Context) {
        val old = registeredIpcReceiver.getAndSet(null)
        if (old != null) {
            try {
                context.applicationContext.unregisterReceiver(old)
            } catch (_: Throwable) {
                // Já desregistrado
            }
        }
        val oldThread = ipcReceiverThread.getAndSet(null)
        if (oldThread != null) {
            runCatching { oldThread.quitSafely() }
        }
    }

    private fun registerIpcEventReceiver(appContext: Context, dispatcher: VpnIpcEventDispatcher) {
        unregisterIpcReceiver(appContext)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent == null) return
                val event = SmartVpnIpcProtocol.parseEventIntent(intent) ?: return
                dispatcher.dispatch(event)
            }
        }
        val filter = IntentFilter(SmartVpnIpcProtocol.ACTION_VPN_IPC_EVENT)
        val permission = SmartVpnIpcProtocol.ipcPermission(appContext)
        // Handler dedicado evita deadlock caso startSelectiveTunnel aguarde CountDownLatch IPC
        val handler: Handler? = runCatching {
            val thread = HandlerThread("nl-vpn-ipc-rx").apply {
                isDaemon = true
                start()
            }
            val looper = thread.looper
            if (looper != null) {
                ipcReceiverThread.set(thread)
                Handler(looper)
            } else {
                thread.quitSafely()
                null
            }
        }.getOrNull()

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(receiver, filter, permission, handler, Context.RECEIVER_NOT_EXPORTED)
            } else {
                appContext.registerReceiver(receiver, filter, permission, handler)
            }
            registeredIpcReceiver.set(receiver)
        } catch (_: Throwable) {
            // Ambiente de teste JVM sem contexto Android real
            ipcReceiverThread.getAndSet(null)?.let { runCatching { it.quitSafely() } }
        }
    }

    /**
     * Wrapper leve para produção multi-processo (`:app` -> `:vpn`) que prioriza os contadores
     * reais de `GoBackend.getStatistics(tunnel)` entregues periodicamente por IPC (`ON_TRAFFIC_STATS`,
     * imunes às restrições de `TrafficStats` no Android 10–15 — [P0-9]), com fallback para leitura
     * local enquanto o primeiro broadcast periódico ainda não chegou.
     */
    private class AndroidTrafficAwareTunnelAdapter(
        private val appContext: Context,
        private val delegate: WireGuardGoTunnelAdapter
    ) : VpnTunnelAdapter {
        private var lastDelegateSum: Long = 0L
        @Volatile
        private var hasAuthoritativeIpcStats: Boolean = false

        override fun startSelectiveTunnel(
            peerConfig: VpnPeerConfig,
            policy: SignedVpnPolicy?,
            license: LicenseSnapshot?,
            capabilities: DeviceCapabilities,
            targetPackagesFilter: Set<String>?,
            nowEpochMs: Long,
            controlPlaneOffline: Boolean
        ): TunnelStartResult {
            lastDelegateSum = 0L
            hasAuthoritativeIpcStats = false
            return delegate.startSelectiveTunnel(
                peerConfig = peerConfig,
                policy = policy,
                license = license,
                capabilities = capabilities,
                targetPackagesFilter = targetPackagesFilter,
                nowEpochMs = nowEpochMs,
                controlPlaneOffline = controlPlaneOffline
            )
        }

        override fun stopTunnel(reason: VpnEndReason): TrafficStats {
            lastDelegateSum = 0L
            hasAuthoritativeIpcStats = false
            return delegate.stopTunnel(reason)
        }

        override fun isTunnelActive(): Boolean = delegate.isTunnelActive()

        override fun getActiveAllowedPackages(): Set<String> = delegate.getActiveAllowedPackages()

        override fun getTrafficStats(): TrafficStats {
            val ipcStats = delegate.getTrafficStats()
            val ipcSum = (ipcStats.rxBytes + ipcStats.txBytes).coerceAtLeast(0L)
            if (delegate.hasLiveIpcTrafficStats() || ipcSum > lastDelegateSum) {
                lastDelegateSum = maxOf(lastDelegateSum, ipcSum)
                hasAuthoritativeIpcStats = true
                return ipcStats
            }
            if (hasAuthoritativeIpcStats || !delegate.isTunnelActive()) {
                return ipcStats
            }
            return readLiveAndroidTrafficStats(delegate.getActiveAllowedPackages()) ?: ipcStats
        }

        override fun protectSocket(socketFd: Int): Boolean = delegate.protectSocket(socketFd)

        private fun readLiveAndroidTrafficStats(allowedPackages: Set<String>): TrafficStats? {
            return runCatching {
                var uidRx = 0L
                var uidTx = 0L
                var anyUidSupported = false
                val pm = appContext.packageManager
                for (pkg in allowedPackages) {
                    val uid = runCatching { pm.getApplicationInfo(pkg, 0).uid }.getOrNull() ?: continue
                    val r = AndroidTrafficStats.getUidRxBytes(uid)
                    val t = AndroidTrafficStats.getUidTxBytes(uid)
                    if (r >= 0L || t >= 0L) {
                        anyUidSupported = true
                        if (r > 0L) uidRx += r
                        if (t > 0L) uidTx += t
                    }
                }
                if (anyUidSupported && (uidRx > 0L || uidTx > 0L)) {
                    return@runCatching TrafficStats(rxBytes = uidRx, txBytes = uidTx)
                }
                val totalRx = AndroidTrafficStats.getTotalRxBytes()
                val totalTx = AndroidTrafficStats.getTotalTxBytes()
                if (totalRx >= 0L || totalTx >= 0L) {
                    TrafficStats(
                        rxBytes = totalRx.coerceAtLeast(0L),
                        txBytes = totalTx.coerceAtLeast(0L)
                    )
                } else {
                    null
                }
            }.getOrNull()
        }
    }
}
