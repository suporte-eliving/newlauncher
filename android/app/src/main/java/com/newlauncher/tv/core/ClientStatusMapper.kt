package com.newlauncher.tv.core

import com.newlauncher.smartvpn.model.SmartConnectionState

enum class ClientStatusTone {
    OK,
    ADJUSTING,
    UNAVAILABLE
}

data class ClientFriendlyStatus(
    val headerPillLabel: String,
    val heroMessage: String,
    val tone: ClientStatusTone,
    val technicalLabel: String
)

/**
 * Mapeia os 18 estados formais do SmartConnectionEngine para mensagens
 * ultra simples e amigáveis para clientes finais/idosos (ZERO jargão técnico
 * ou palavra "VPN" na interface frontal!).
 */
object ClientStatusMapper {

    const val MSG_ADJUSTING = "Estamos ajustando sua conexão."
    const val MSG_UNAVAILABLE = "Não foi possível conectar. Tente novamente ou fale com o suporte."
    const val MSG_READY = "Pronto para assistir"

    fun map(state: SmartConnectionState, customReadySubtitle: String = MSG_READY): ClientFriendlyStatus {
        val readySub = customReadySubtitle.trim().ifEmpty { MSG_READY }
        return when (state) {
            SmartConnectionState.DIRECT_OK -> ClientFriendlyStatus(
                headerPillLabel = "Conectado",
                heroMessage = readySub,
                tone = ClientStatusTone.OK,
                technicalLabel = "DIRECT_OK (Conexão direta saudável — VPN desligada)"
            )
            SmartConnectionState.VPN_ACTIVE -> ClientFriendlyStatus(
                headerPillLabel = "Conectado",
                heroMessage = readySub,
                tone = ClientStatusTone.OK,
                technicalLabel = "VPN_ACTIVE (Rota alternativa seletiva ativa apenas para app de TV autorizado)"
            )
            SmartConnectionState.DIRECT_CHECKING,
            SmartConnectionState.DIRECT_DEGRADED,
            SmartConnectionState.ROUTE_FAILURE_SUSPECTED,
            SmartConnectionState.ROUTE_RECOVERY_ELIGIBLE,
            SmartConnectionState.VPN_CONNECTING,
            SmartConnectionState.VPN_VALIDATING,
            SmartConnectionState.DIRECT_RECOVERY_CHECK,
            SmartConnectionState.VPN_DISCONNECTING -> ClientFriendlyStatus(
                headerPillLabel = "Ajustando conexão",
                heroMessage = MSG_ADJUSTING,
                tone = ClientStatusTone.ADJUSTING,
                technicalLabel = "${state.name} (Verificação ou recuperação automática de conectividade)"
            )
            SmartConnectionState.NETWORK_OFFLINE,
            SmartConnectionState.DNS_FAILURE,
            SmartConnectionState.SERVICE_UNAVAILABLE,
            SmartConnectionState.AUTHENTICATION_FAILURE,
            SmartConnectionState.VPN_FAILED,
            SmartConnectionState.VPN_PERMISSION_REQUIRED,
            SmartConnectionState.POLICY_RESTRICTED,
            SmartConnectionState.UNSUPPORTED_DEVICE -> ClientFriendlyStatus(
                headerPillLabel = "Sem conexão",
                heroMessage = MSG_UNAVAILABLE,
                tone = ClientStatusTone.UNAVAILABLE,
                technicalLabel = "${state.name} (Indisponibilidade ou restrição de política/dispositivo)"
            )
        }
    }
}
