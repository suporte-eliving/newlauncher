package com.newlauncher.smartvpn.tunnel

import android.content.Context
import android.content.Intent
import android.os.Build
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy

/**
 * Eventos enviados pelo processo isolado `:vpn` (`NewLauncherVpnService`) para o processo principal `:app`
 * via broadcast explícito protegido por permissão `signature` (`${applicationId}.permission.SMART_VPN_IPC`).
 */
enum class VpnIpcEventType {
    ON_REVOKE,
    ON_PACKAGE_REMOVED,
    ON_PACKAGE_REPLACED,
    ON_NETWORK_LOST,
    ON_TUNNEL_STOPPED,
    ON_TUNNEL_STARTED,
    ON_TUNNEL_FAILED,
    ON_TRAFFIC_STATS
}

/**
 * Comandos enviados pelo processo principal `:app` para o `NewLauncherVpnService` (processo `:vpn`).
 */
enum class VpnIpcCommandType {
    START_TUNNEL,
    STOP_TUNNEL,
    RELOAD
}

/**
 * Payload tipado de evento IPC (`:vpn` -> `:app`).
 */
data class VpnIpcEvent(
    val type: VpnIpcEventType,
    val packageName: String? = null,
    val reason: VpnEndReason? = null,
    val sessionId: String? = null,
    val serverId: String? = null,
    val allowedPackages: Set<String> = emptySet(),
    val errorCode: String? = null,
    val detail: String? = null,
    val rxBytes: Long = 0L,
    val txBytes: Long = 0L,
    val timestampEpochMs: Long = System.currentTimeMillis()
)

/**
 * Payload tipado de comando IPC (`:app` -> `:vpn`).
 */
data class VpnIpcCommand(
    val type: VpnIpcCommandType,
    val peerConfig: VpnPeerConfig? = null,
    val allowedPackages: Set<String> = emptySet(),
    val reason: VpnEndReason? = null
)

/**
 * Protocolo IPC multi-processo (`:vpn` <-> `:app`) protegido por permissão `signature`
 * e direcionamento explícito ao próprio pacote da aplicação.
 */
object SmartVpnIpcProtocol {

    const val PERMISSION_SUFFIX: String = ".permission.SMART_VPN_IPC"

    const val ACTION_VPN_IPC_EVENT: String = "com.newlauncher.smartvpn.action.IPC_EVENT"
    const val ACTION_VPN_IPC_COMMAND: String = "com.newlauncher.smartvpn.action.IPC_COMMAND"

    // Extras de evento (:vpn -> :app)
    const val EXTRA_EVENT_TYPE: String = "ipc_event_type"
    const val EXTRA_PACKAGE_NAME: String = "ipc_package_name"
    const val EXTRA_END_REASON: String = "ipc_end_reason"
    const val EXTRA_SESSION_ID: String = "ipc_session_id"
    const val EXTRA_SERVER_ID: String = "ipc_server_id"
    const val EXTRA_ALLOWED_PACKAGES: String = "ipc_allowed_packages"
    const val EXTRA_ERROR_CODE: String = "ipc_error_code"
    const val EXTRA_DETAIL: String = "ipc_detail"
    const val EXTRA_RX_BYTES: String = "ipc_rx_bytes"
    const val EXTRA_TX_BYTES: String = "ipc_tx_bytes"
    const val EXTRA_TIMESTAMP_MS: String = "ipc_timestamp_ms"

    // Extras de comando (:app -> :vpn)
    const val EXTRA_COMMAND_TYPE: String = "ipc_command_type"
    const val EXTRA_SERVER_NAME: String = "ipc_server_name"
    const val EXTRA_SERVER_REGION: String = "ipc_server_region"
    const val EXTRA_SERVER_CITY: String = "ipc_server_city"
    const val EXTRA_SERVER_HOST: String = "ipc_server_host"
    const val EXTRA_SERVER_PORT: String = "ipc_server_port"
    const val EXTRA_SERVER_PUBKEY: String = "ipc_server_pubkey"
    const val EXTRA_SERVER_PRIORITY: String = "ipc_server_priority"
    const val EXTRA_PRIVATE_KEY: String = "ipc_private_key"
    const val EXTRA_ADDRESS_V4: String = "ipc_address_v4"
    const val EXTRA_ADDRESS_V6: String = "ipc_address_v6"
    const val EXTRA_DNS_V4: String = "ipc_dns_v4"
    const val EXTRA_DNS_V4_SECONDARY: String = "ipc_dns_v4_secondary"
    const val EXTRA_DNS_V6: String = "ipc_dns_v6"
    const val EXTRA_MTU: String = "ipc_mtu"
    const val EXTRA_KEEPALIVE: String = "ipc_keepalive"
    const val EXTRA_ALLOWED_IPS: String = "ipc_allowed_ips"

    fun ipcPermission(packageName: String): String = "${packageName.trim()}$PERMISSION_SUFFIX"

    fun ipcPermission(context: Context): String = ipcPermission(context.packageName)

    /**
     * Serializa um [VpnIpcEvent] em um mapa chave/valor puro (independente do framework Android para testes JVM).
     */
    fun encodeEventToMap(event: VpnIpcEvent): Map<String, String> {
        val map = LinkedHashMap<String, String>()
        map[EXTRA_EVENT_TYPE] = event.type.name
        event.packageName?.let { map[EXTRA_PACKAGE_NAME] = ProtectedAppsPolicy.normalizePackageName(it) }
        event.reason?.let { map[EXTRA_END_REASON] = it.name }
        event.sessionId?.let { map[EXTRA_SESSION_ID] = it }
        event.serverId?.let { map[EXTRA_SERVER_ID] = it }
        if (event.allowedPackages.isNotEmpty()) {
            map[EXTRA_ALLOWED_PACKAGES] = event.allowedPackages
                .map { ProtectedAppsPolicy.normalizePackageName(it) }
                .filter { it.isNotEmpty() }
                .sorted()
                .joinToString(",")
        }
        event.errorCode?.let { map[EXTRA_ERROR_CODE] = it }
        event.detail?.let { map[EXTRA_DETAIL] = it }
        map[EXTRA_RX_BYTES] = event.rxBytes.coerceAtLeast(0L).toString()
        map[EXTRA_TX_BYTES] = event.txBytes.coerceAtLeast(0L).toString()
        map[EXTRA_TIMESTAMP_MS] = event.timestampEpochMs.toString()
        return map
    }

    /**
     * Desserializa um [VpnIpcEvent] a partir do mapa chave/valor.
     */
    fun decodeEventFromMap(map: Map<String, String>): VpnIpcEvent? {
        val typeName = map[EXTRA_EVENT_TYPE] ?: return null
        val type = runCatching { VpnIpcEventType.valueOf(typeName) }.getOrNull() ?: return null
        val reason = map[EXTRA_END_REASON]?.let { runCatching { VpnEndReason.valueOf(it) }.getOrNull() }
        val allowed = map[EXTRA_ALLOWED_PACKAGES]
            ?.split(",")
            ?.map { ProtectedAppsPolicy.normalizePackageName(it) }
            ?.filter { it.isNotEmpty() }
            ?.toSet()
            .orEmpty()
        val rx = map[EXTRA_RX_BYTES]?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
        val tx = map[EXTRA_TX_BYTES]?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
        val ts = map[EXTRA_TIMESTAMP_MS]?.toLongOrNull() ?: 0L
        return VpnIpcEvent(
            type = type,
            packageName = map[EXTRA_PACKAGE_NAME]?.takeIf { it.isNotBlank() },
            reason = reason,
            sessionId = map[EXTRA_SESSION_ID]?.takeIf { it.isNotBlank() },
            serverId = map[EXTRA_SERVER_ID]?.takeIf { it.isNotBlank() },
            allowedPackages = allowed,
            errorCode = map[EXTRA_ERROR_CODE]?.takeIf { it.isNotBlank() },
            detail = map[EXTRA_DETAIL]?.takeIf { it.isNotBlank() },
            rxBytes = rx,
            txBytes = tx,
            timestampEpochMs = ts
        )
    }

    /**
     * Serializa um [VpnIpcCommand] em mapa chave/valor aplicando a trava anti-VPN-global
     * (rejeita comandos START_TUNNEL/RELOAD com lista vazia ou com qualquer pacote protegido).
     */
    fun encodeCommandToMap(command: VpnIpcCommand): Map<String, String> {
        if (command.type == VpnIpcCommandType.START_TUNNEL || command.type == VpnIpcCommandType.RELOAD) {
            if (command.allowedPackages.isEmpty()) {
                throw SecurityException("Comando IPC ${command.type} rejeitado: lista positiva de pacotes não pode ser vazia.")
            }
            command.allowedPackages.forEach { ProtectedAppsPolicy.assertNotProtected(it) }
        }
        val map = LinkedHashMap<String, String>()
        map[EXTRA_COMMAND_TYPE] = command.type.name
        command.reason?.let { map[EXTRA_END_REASON] = it.name }
        if (command.allowedPackages.isNotEmpty()) {
            map[EXTRA_ALLOWED_PACKAGES] = command.allowedPackages
                .map { ProtectedAppsPolicy.normalizePackageName(it) }
                .filter { it.isNotEmpty() }
                .sorted()
                .joinToString(",")
        }
        command.peerConfig?.let { peer ->
            map[EXTRA_SESSION_ID] = peer.sessionId
            map[EXTRA_SERVER_ID] = peer.server.id
            map[EXTRA_SERVER_NAME] = peer.server.name
            map[EXTRA_SERVER_REGION] = peer.server.region
            map[EXTRA_SERVER_CITY] = peer.server.city
            map[EXTRA_SERVER_HOST] = peer.server.endpointHost
            map[EXTRA_SERVER_PORT] = peer.server.wgPort.toString()
            map[EXTRA_SERVER_PUBKEY] = peer.server.publicKey
            map[EXTRA_SERVER_PRIORITY] = peer.server.priority.toString()
            map[EXTRA_PRIVATE_KEY] = peer.privateKeyBase64
            map[EXTRA_ADDRESS_V4] = peer.addressV4
            peer.addressV6?.let { map[EXTRA_ADDRESS_V6] = it }
            map[EXTRA_DNS_V4] = peer.dnsV4
            peer.dnsV4Secondary?.takeIf { it.isNotBlank() }?.let { map[EXTRA_DNS_V4_SECONDARY] = it }
            peer.dnsV6?.let { map[EXTRA_DNS_V6] = it }
            map[EXTRA_MTU] = peer.mtu.toString()
            map[EXTRA_KEEPALIVE] = peer.persistentKeepaliveSeconds.toString()
            map[EXTRA_ALLOWED_IPS] = peer.allowedIps.joinToString(",")
        }
        return map
    }

    /**
     * Desserializa um [VpnIpcCommand] a partir do mapa chave/valor, rejeitando comandos inválidos ou inseguros.
     */
    fun decodeCommandFromMap(map: Map<String, String>): VpnIpcCommand? {
        val typeName = map[EXTRA_COMMAND_TYPE] ?: return null
        val type = runCatching { VpnIpcCommandType.valueOf(typeName) }.getOrNull() ?: return null
        val reason = map[EXTRA_END_REASON]?.let { runCatching { VpnEndReason.valueOf(it) }.getOrNull() }
        val allowed = map[EXTRA_ALLOWED_PACKAGES]
            ?.split(",")
            ?.map { ProtectedAppsPolicy.normalizePackageName(it) }
            ?.filter { it.isNotEmpty() }
            ?.toSet()
            .orEmpty()

        val peerConfig = if (map.containsKey(EXTRA_SESSION_ID) && map.containsKey(EXTRA_PRIVATE_KEY)) {
            val sessionId = map[EXTRA_SESSION_ID] ?: return null
            val serverId = map[EXTRA_SERVER_ID] ?: return null
            val host = map[EXTRA_SERVER_HOST] ?: return null
            val pubKey = map[EXTRA_SERVER_PUBKEY] ?: return null
            val privKey = map[EXTRA_PRIVATE_KEY] ?: return null
            val addrV4 = map[EXTRA_ADDRESS_V4] ?: return null
            val allowedIps = map[EXTRA_ALLOWED_IPS]
                ?.split(",")
                ?.map { it.trim() }
                ?.filter { it.isNotEmpty() }
                ?.takeIf { it.isNotEmpty() }
                ?: listOf("0.0.0.0/0", "::/0")

            VpnPeerConfig(
                sessionId = sessionId,
                server = VpnServerProfile(
                    id = serverId,
                    name = map[EXTRA_SERVER_NAME] ?: serverId,
                    region = map[EXTRA_SERVER_REGION] ?: "BR",
                    city = map[EXTRA_SERVER_CITY] ?: "Sao Paulo",
                    endpointHost = host,
                    wgPort = map[EXTRA_SERVER_PORT]?.toIntOrNull() ?: 51820,
                    publicKey = pubKey,
                    priority = map[EXTRA_SERVER_PRIORITY]?.toIntOrNull() ?: 1,
                    healthStatus = VpnServerHealth.HEALTHY
                ),
                privateKeyBase64 = privKey,
                addressV4 = addrV4,
                addressV6 = map[EXTRA_ADDRESS_V6]?.takeIf { it.isNotBlank() },
                dnsV4 = map[EXTRA_DNS_V4]?.takeIf { it.isNotBlank() } ?: "1.1.1.1",
                dnsV6 = map[EXTRA_DNS_V6]?.takeIf { it.isNotBlank() },
                mtu = map[EXTRA_MTU]?.toIntOrNull() ?: 1280,
                persistentKeepaliveSeconds = map[EXTRA_KEEPALIVE]?.toIntOrNull() ?: 15,
                allowedIps = allowedIps,
                dnsV4Secondary = map[EXTRA_DNS_V4_SECONDARY]?.takeIf { it.isNotBlank() }
            )
        } else {
            null
        }

        if (type == VpnIpcCommandType.START_TUNNEL) {
            if (peerConfig == null || allowed.isEmpty() || allowed.any { ProtectedAppsPolicy.isProtected(it) }) {
                return null
            }
        }
        if (type == VpnIpcCommandType.RELOAD) {
            if (allowed.isEmpty() || allowed.any { ProtectedAppsPolicy.isProtected(it) }) {
                return null
            }
        }

        return VpnIpcCommand(
            type = type,
            peerConfig = peerConfig,
            allowedPackages = allowed,
            reason = reason
        )
    }

    fun buildEventIntent(appPackageName: String, event: VpnIpcEvent): Intent {
        val intent = Intent(ACTION_VPN_IPC_EVENT).apply {
            setPackage(appPackageName)
        }
        encodeEventToMap(event).forEach { (k, v) -> intent.putExtra(k, v) }
        return intent
    }

    fun parseEventIntent(intent: Intent): VpnIpcEvent? {
        if (intent.action != ACTION_VPN_IPC_EVENT) return null
        val keys = listOf(
            EXTRA_EVENT_TYPE,
            EXTRA_PACKAGE_NAME,
            EXTRA_END_REASON,
            EXTRA_SESSION_ID,
            EXTRA_SERVER_ID,
            EXTRA_ALLOWED_PACKAGES,
            EXTRA_ERROR_CODE,
            EXTRA_DETAIL,
            EXTRA_RX_BYTES,
            EXTRA_TX_BYTES,
            EXTRA_TIMESTAMP_MS
        )
        val map = LinkedHashMap<String, String>()
        keys.forEach { key ->
            intent.getStringExtra(key)?.let { map[key] = it }
        }
        return decodeEventFromMap(map)
    }

    fun buildCommandIntent(context: Context, command: VpnIpcCommand): Intent {
        val appCtx = context.applicationContext
        val intent = Intent(appCtx, NewLauncherVpnService::class.java).apply {
            action = ACTION_VPN_IPC_COMMAND
            setPackage(appCtx.packageName)
        }
        encodeCommandToMap(command).forEach { (k, v) -> intent.putExtra(k, v) }
        return intent
    }

    fun parseCommandIntent(intent: Intent): VpnIpcCommand? {
        if (intent.action != ACTION_VPN_IPC_COMMAND) return null
        val keys = listOf(
            EXTRA_COMMAND_TYPE,
            EXTRA_END_REASON,
            EXTRA_ALLOWED_PACKAGES,
            EXTRA_SESSION_ID,
            EXTRA_SERVER_ID,
            EXTRA_SERVER_NAME,
            EXTRA_SERVER_REGION,
            EXTRA_SERVER_CITY,
            EXTRA_SERVER_HOST,
            EXTRA_SERVER_PORT,
            EXTRA_SERVER_PUBKEY,
            EXTRA_SERVER_PRIORITY,
            EXTRA_PRIVATE_KEY,
            EXTRA_ADDRESS_V4,
            EXTRA_ADDRESS_V6,
            EXTRA_DNS_V4,
            EXTRA_DNS_V4_SECONDARY,
            EXTRA_DNS_V6,
            EXTRA_MTU,
            EXTRA_KEEPALIVE,
            EXTRA_ALLOWED_IPS
        )
        val map = LinkedHashMap<String, String>()
        keys.forEach { key ->
            intent.getStringExtra(key)?.let { map[key] = it }
        }
        return decodeCommandFromMap(map)
    }

    /**
     * Envia um broadcast explícito do processo `:vpn` para o processo `:app`
     * exigindo a permissão `signature` `${applicationId}.permission.SMART_VPN_IPC`.
     */
    fun sendEventFromVpnProcess(context: Context, event: VpnIpcEvent) {
        val appCtx = context.applicationContext
        val intent = buildEventIntent(appCtx.packageName, event)
        try {
            appCtx.sendBroadcast(intent, ipcPermission(appCtx))
        } catch (_: Throwable) {
            // Não falha o teardown do túnel caso o processo :app esteja encerrado
        }
    }

    /**
     * Despacha um comando explícito do processo `:app` para o `NewLauncherVpnService` (processo `:vpn`).
     * Retorna `true` se o sistema aceitou o despacho do serviço e `false` se houve bloqueio
     * (ex.: `ForegroundServiceStartNotAllowedException` em Android 12–15 / `targetSdk 35` — [P0-1]).
     */
    fun dispatchCommandToVpnService(context: Context, command: VpnIpcCommand): Boolean {
        val appCtx = context.applicationContext
        val intent = buildCommandIntent(appCtx, command)
        return try {
            val requiresForegroundStart =
                (command.type == VpnIpcCommandType.START_TUNNEL || command.type == VpnIpcCommandType.RELOAD) &&
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            if (requiresForegroundStart) {
                appCtx.startForegroundService(intent)
            } else {
                appCtx.startService(intent)
            }
            true
        } catch (_: Throwable) {
            false
        }
    }
}

/**
 * Despachante puro dos eventos IPC recebidos no processo `:app` para o [SmartConnectionEngine]
 * e o adaptador de túnel (100% testável em JVM sem depender de contexto Android).
 */
class VpnIpcEventDispatcher(
    private val engine: SmartConnectionEngine,
    private val onRemoteTunnelStateChanged: ((active: Boolean, allowedPackages: Set<String>, event: VpnIpcEvent) -> Unit)? = null
) {
    fun dispatch(event: VpnIpcEvent): Boolean {
        return when (event.type) {
            VpnIpcEventType.ON_REVOKE -> {
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                engine.onVpnPermissionRevoked()
                true
            }
            VpnIpcEventType.ON_PACKAGE_REMOVED -> {
                val pkg = event.packageName ?: return false
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                engine.onPackageRemoved(pkg)
                true
            }
            VpnIpcEventType.ON_PACKAGE_REPLACED -> {
                val pkg = event.packageName ?: return false
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                engine.onPackageReplaced(pkg)
                true
            }
            VpnIpcEventType.ON_NETWORK_LOST -> {
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                engine.onNetworkLost()
                true
            }
            VpnIpcEventType.ON_TUNNEL_STOPPED -> {
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                when (event.reason) {
                    VpnEndReason.PERMISSION_REVOKED -> engine.onVpnPermissionRevoked()
                    VpnEndReason.NETWORK_LOST -> engine.onNetworkLost()
                    VpnEndReason.APK_UNINSTALLED -> event.packageName?.let { engine.onPackageRemoved(it) }
                    VpnEndReason.APK_REPLACED -> event.packageName?.let { engine.onPackageReplaced(it) }
                    else -> {
                        // [P0-3] Se ON_TUNNEL_STOPPED inesperado chegou enquanto o engine ainda está
                        // em VPN_ACTIVE / DIRECT_RECOVERY_CHECK (ex.: GoBackend$VpnService morreu),
                        // retira o engine de VPN_ACTIVE e fecha a sessão no backend!
                        if (engine.state == SmartConnectionState.VPN_ACTIVE ||
                            engine.state == SmartConnectionState.DIRECT_RECOVERY_CHECK
                        ) {
                            engine.onRemoteTunnelStoppedUnexpectedly(event.reason ?: VpnEndReason.MANUAL_STOP)
                        }
                    }
                }
                true
            }
            VpnIpcEventType.ON_TUNNEL_STARTED -> {
                onRemoteTunnelStateChanged?.invoke(true, event.allowedPackages, event)
                true
            }
            VpnIpcEventType.ON_TUNNEL_FAILED -> {
                onRemoteTunnelStateChanged?.invoke(false, emptySet(), event)
                engine.onRemoteTunnelFailed(event.errorCode ?: event.detail ?: "REMOTE_VPN_PROCESS_FAILED")
                true
            }
            VpnIpcEventType.ON_TRAFFIC_STATS -> {
                onRemoteTunnelStateChanged?.invoke(true, event.allowedPackages, event)
                true
            }
        }
    }
}
