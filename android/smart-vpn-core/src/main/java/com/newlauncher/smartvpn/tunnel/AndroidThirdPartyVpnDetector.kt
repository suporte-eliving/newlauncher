package com.newlauncher.smartvpn.tunnel

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.VpnBuilderGateway

/**
 * Resultado da inspeção de conflito com outra VPN do proprietário ativa no dispositivo.
 */
data class ThirdPartyVpnStatus(
    val isActive: Boolean,
    val detectedPackageOrSource: String? = null
)

/**
 * Contrato testável para detecção de VPN externa ativa no dispositivo (Seção 5 / [A-07]).
 */
interface ThirdPartyVpnDetector {
    fun detect(ownTunnelActive: Boolean): ThirdPartyVpnStatus
}

/**
 * Implementação Android real de [ThirdPartyVpnDetector] usando [ConnectivityManager] (`TRANSPORT_VPN`)
 * combinada com [VpnService.prepare] para distinguir com precisão outra VPN do proprietário
 * do próprio túnel seletivo do NewLauncher (evitando falsos positivos e substituição silenciosa).
 */
class AndroidThirdPartyVpnDetector(
    private val context: Context
) : ThirdPartyVpnDetector {

    private val appContext = context.applicationContext

    override fun detect(ownTunnelActive: Boolean): ThirdPartyVpnStatus {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return ThirdPartyVpnStatus(isActive = false)

        val anyVpnTransportActive = hasActiveVpnTransport(cm)
        if (!anyVpnTransportActive) {
            return ThirdPartyVpnStatus(isActive = false)
        }

        // Se o túnel próprio do NewLauncher NÃO está ativo, mas existe TRANSPORT_VPN ativo -> outra VPN do proprietário!
        if (!ownTunnelActive) {
            return ThirdPartyVpnStatus(
                isActive = true,
                detectedPackageOrSource = "external_owner_vpn"
            )
        }

        // Mesmo que o estado local acreditasse estar ativo, se VpnService.prepare() != null, outro app tomou a VPN!
        val lostVpnOwnership = runCatching { VpnService.prepare(appContext) != null }.getOrDefault(false)
        return if (lostVpnOwnership) {
            ThirdPartyVpnStatus(
                isActive = true,
                detectedPackageOrSource = "external_owner_vpn_preempted"
            )
        } else {
            ThirdPartyVpnStatus(isActive = false)
        }
    }

    private fun hasActiveVpnTransport(cm: ConnectivityManager): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val activeCaps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
                if (activeCaps != null && activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                    return true
                }
                @Suppress("DEPRECATION")
                cm.allNetworks.any { net ->
                    val caps = cm.getNetworkCapabilities(net)
                    caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                }
            } else {
                @Suppress("DEPRECATION")
                val info = cm.getNetworkInfo(ConnectivityManager.TYPE_VPN)
                @Suppress("DEPRECATION")
                info != null && info.isConnectedOrConnecting
            }
        } catch (_: Throwable) {
            false
        }
    }
}

/**
 * Gateway de preflight (somente inspeção) acoplado ao [SmartVpnCore.createAndroidEngine]
 * para garantir que tanto o [WireGuardGoTunnelAdapter] quanto o [com.newlauncher.smartvpn.engine.SmartConnectionEngine]
 * detectem automaticamente outra VPN ativa do proprietário sem depender exclusivamente
 * de `capabilities.thirdPartyVpnActive` preenchido pelo `:app`.
 */
class AndroidPreflightVpnGateway(
    private val thirdPartyVpnDetector: ThirdPartyVpnDetector,
    private val ownTunnelActiveProvider: () -> Boolean
) : VpnBuilderGateway {

    override fun resetBuilder() {
        // Gateway de preflight não manipula Builder diretamente
    }

    override fun addAllowedApplication(packageName: String): Boolean = false

    override fun addDisallowedApplication(packageName: String): Boolean = false

    override fun establish(
        peerConfig: VpnPeerConfig,
        allowedPackages: Set<String>,
        nowEpochMs: Long
    ): EstablishedTunnelHandle? = null

    override fun protectSocket(socketFd: Int): Boolean {
        val service = NewLauncherVpnService.activeInstance ?: return false
        return if (socketFd >= 0) service.protect(socketFd) else false
    }

    override fun teardown() {
        // Preflight não derruba túnel diretamente
    }

    override fun isAnotherVpnActive(): Boolean {
        return thirdPartyVpnDetector.detect(ownTunnelActiveProvider()).isActive
    }

    override fun getActiveOtherVpnPackage(): String? {
        val status = thirdPartyVpnDetector.detect(ownTunnelActiveProvider())
        return if (status.isActive) status.detectedPackageOrSource else null
    }

    override fun getAllowedApplicationsSnapshot(): Set<String> = emptySet()

    override fun getDisallowedApplicationsSnapshot(): Set<String> = emptySet()
}
