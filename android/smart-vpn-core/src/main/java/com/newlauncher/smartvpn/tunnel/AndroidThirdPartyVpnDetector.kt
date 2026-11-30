package com.newlauncher.smartvpn.tunnel

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import android.os.Process
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import java.io.File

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
 * Marcador multi-processo leve (`:vpn` <-> `:app`) em disco para distinguir o próprio processo `:vpn`
 * após morte por LMK de `:app` em boxes de 1 GB RAM (ou reconexão < 3s) de uma VPN externa real ([P1-1]).
 */
internal object OwnVpnProcessMarker {
    private const val MARKER_FILE_NAME = "nl_smart_vpn_own_state.marker"
    private const val RECENT_STOP_GRACE_MS = 3_000L

    fun markActive(context: Context, sessionId: String?) {
        runCatching {
            val file = markerFile(context) ?: return
            val payload = "ACTIVE|${Process.myPid()}|${sessionId.orEmpty()}|${System.currentTimeMillis()}"
            file.writeText(payload, Charsets.UTF_8)
        }
    }

    fun markStopped(context: Context) {
        runCatching {
            val file = markerFile(context) ?: return
            val payload = "STOPPED|${Process.myPid()}||${System.currentTimeMillis()}"
            file.writeText(payload, Charsets.UTF_8)
        }
    }

    fun isOwnTunnelHeldOrRecentlyStopped(
        context: Context,
        nowEpochMs: Long = System.currentTimeMillis()
    ): Boolean {
        val file = markerFile(context) ?: return false
        if (!file.exists()) return false
        val raw = runCatching { file.readText(Charsets.UTF_8).trim() }.getOrNull() ?: return false
        val parts = raw.split("|")
        val state = parts.getOrNull(0) ?: return false
        val recordedPid = parts.getOrNull(1)?.toIntOrNull()
        val recordedTs = parts.getOrNull(3)?.toLongOrNull() ?: 0L
        return when (state) {
            "ACTIVE" -> {
                if (recordedPid != null && recordedPid > 0) {
                    isVpnProcessAlive(context, expectedPid = recordedPid)
                } else {
                    isVpnProcessAlive(context, expectedPid = null)
                }
            }
            "STOPPED" -> {
                val ageMs = (nowEpochMs - recordedTs).coerceAtLeast(0L)
                ageMs <= RECENT_STOP_GRACE_MS
            }
            else -> false
        }
    }

    fun isVpnProcessAlive(context: Context, expectedPid: Int? = null): Boolean {
        return runCatching {
            val appCtx = context.applicationContext
            val expectedProcessName = "${appCtx.packageName}:vpn"
            val am = appCtx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return@runCatching false
            val procs = am.runningAppProcesses ?: return@runCatching false
            procs.any { proc ->
                val nameMatches = proc.processName == expectedProcessName
                val pidMatches = expectedPid == null || proc.pid == expectedPid
                nameMatches && pidMatches
            }
        }.getOrDefault(false)
    }

    private fun markerFile(context: Context): File? {
        return runCatching {
            val dir = context.applicationContext.noBackupFilesDir ?: context.applicationContext.filesDir
            File(dir, MARKER_FILE_NAME)
        }.getOrNull()
    }
}

/**
 * Implementação Android real de [ThirdPartyVpnDetector] usando [ConnectivityManager] (`TRANSPORT_VPN`)
 * combinada com [VpnService.prepare] e verificação de posse do processo `:vpn` ([P1-1]) para distinguir
 * com precisão outra VPN do proprietário do próprio túnel seletivo do NewLauncher (inclusive após LMK
 * matar `:app` em boxes de 1 GB RAM mantendo `:vpn` vivo).
 */
class AndroidThirdPartyVpnDetector(
    private val context: Context,
    private val activeVpnTransportProvider: (() -> Boolean)? = null,
    private val vpnPrepareProvider: (() -> Result<Intent?>)? = null,
    private val ownVpnProcessActiveProvider: (() -> Boolean)? = null
) : ThirdPartyVpnDetector {

    private val appContext = context.applicationContext

    override fun detect(ownTunnelActive: Boolean): ThirdPartyVpnStatus {
        val anyVpnTransportActive = activeVpnTransportProvider?.invoke() ?: run {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return ThirdPartyVpnStatus(isActive = false)
            hasActiveVpnTransport(cm)
        }
        if (!anyVpnTransportActive) {
            return ThirdPartyVpnStatus(isActive = false)
        }

        // Verifica posse efetiva do VpnService no sistema (envelopado em runCatching).
        // Se VpnService.prepare() != null, outra VPN tomou a posse no Android -> conflito real!
        val prepareResult = vpnPrepareProvider?.invoke() ?: runCatching { VpnService.prepare(appContext) }
        if (prepareResult.isSuccess && prepareResult.getOrNull() != null) {
            return ThirdPartyVpnStatus(
                isActive = true,
                detectedPackageOrSource = if (ownTunnelActive) {
                    "external_owner_vpn_preempted"
                } else {
                    "external_owner_vpn"
                }
            )
        }

        if (prepareResult.isFailure) {
            return if (ownTunnelActive) {
                ThirdPartyVpnStatus(isActive = false)
            } else {
                ThirdPartyVpnStatus(
                    isActive = true,
                    detectedPackageOrSource = "external_owner_vpn_unverified"
                )
            }
        }

        // Neste ponto: TRANSPORT_VPN está ativo E VpnService.prepare(ctx) == null (nosso app detém o consentimento VPN).
        if (ownTunnelActive) {
            return ThirdPartyVpnStatus(isActive = false)
        }

        // [P1-1] Se o LMK matou :app em TV Box de 1 GB RAM mantendo :vpn vivo (ou em reconexão < 3s),
        // o próprio processo :vpn detém o túnel com VpnService.prepare(ctx) == null -> NÃO acusar falso conflito!
        val ownVpnHoldingTunnel = ownVpnProcessActiveProvider?.invoke() ?: isOwnVpnProcessHoldingTunnel()
        return if (ownVpnHoldingTunnel) {
            ThirdPartyVpnStatus(isActive = false)
        } else {
            ThirdPartyVpnStatus(
                isActive = true,
                detectedPackageOrSource = "external_owner_vpn"
            )
        }
    }

    private fun isOwnVpnProcessHoldingTunnel(): Boolean {
        if (NewLauncherVpnService.activeInstance?.isOwnTunnelActive() == true) {
            return true
        }
        if (OwnVpnProcessMarker.isOwnTunnelHeldOrRecentlyStopped(appContext)) {
            return true
        }
        return OwnVpnProcessMarker.isVpnProcessAlive(appContext)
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
