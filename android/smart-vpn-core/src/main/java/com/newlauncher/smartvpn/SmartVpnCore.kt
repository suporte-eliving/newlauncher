package com.newlauncher.smartvpn

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import com.newlauncher.smartvpn.engine.ClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.SystemClockProvider
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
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
import com.newlauncher.smartvpn.tunnel.VpnIpcEventDispatcher
import com.newlauncher.smartvpn.tunnel.WireGuardGoTunnelAdapter
import java.util.concurrent.atomic.AtomicReference

/**
 * Ponto de entrada simplificado do módulo biblioteca `:smart-vpn-core`
 * para integração direta no módulo `:app` do NewLauncher TV.
 */
object SmartVpnCore {

    private val registeredIpcReceiver = AtomicReference<BroadcastReceiver?>(null)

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

        val engine = SmartConnectionEngine(
            guard = guard,
            tunnelAdapter = tunnelAdapter,
            diagnosticProbe = diagnosticProbe,
            sessionCoordinator = sessionCoordinator,
            playerAuthenticator = playerAuthenticator,
            builderGatewayForPreChecks = preflightGateway,
            config = config,
            clock = clock
        )

        // [B-12] Despachante IPC multi-processo (:vpn -> :app) protegido por permissão signature
        val ipcDispatcher = VpnIpcEventDispatcher(
            engine = engine,
            onRemoteTunnelStateChanged = { active, allowed, event ->
                tunnelAdapter.onRemoteIpcStateChanged(
                    active = active,
                    allowedPackages = allowed,
                    rxBytes = event.rxBytes,
                    txBytes = event.txBytes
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
            }
        }

        return engine
    }

    /**
     * Desregistra explicitamente o receptor IPC quando o ciclo de vida da aplicação encerrar (opcional).
     */
    fun unregisterIpcReceiver(context: Context) {
        val old = registeredIpcReceiver.getAndSet(null) ?: return
        try {
            context.applicationContext.unregisterReceiver(old)
        } catch (_: Throwable) {
            // Já desregistrado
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
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(receiver, filter, permission, null, Context.RECEIVER_NOT_EXPORTED)
            } else {
                appContext.registerReceiver(receiver, filter, permission, null)
            }
            registeredIpcReceiver.set(receiver)
        } catch (_: Throwable) {
            // Ambiente de teste JVM sem contexto Android real
        }
    }
}
