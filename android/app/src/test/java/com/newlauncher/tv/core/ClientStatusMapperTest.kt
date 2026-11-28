package com.newlauncher.tv.core

import com.newlauncher.smartvpn.model.SmartConnectionState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ClientStatusMapperTest {

    @Test
    fun all18StatesNeverExposeVpnJargonInClientFacingLabels() {
        assertEquals(18, SmartConnectionState.values().size)
        val forbiddenTerms = listOf("vpn", "wireguard", "tun0", "túnel", "handshake", "peer")
        for (state in SmartConnectionState.values()) {
            val mapped = ClientStatusMapper.map(state)
            val combined = "${mapped.headerPillLabel} ${mapped.heroMessage}".lowercase()
            for (term in forbiddenTerms) {
                assertFalse("Estado $state expôs jargão '$term' ao cliente: $combined", combined.contains(term))
            }
        }
    }

    @Test
    fun recoveryStatesShowExactFriendlyAdjustingMessage() {
        val adjustingStates = listOf(
            SmartConnectionState.VPN_CONNECTING,
            SmartConnectionState.VPN_VALIDATING,
            SmartConnectionState.DIRECT_CHECKING,
            SmartConnectionState.DIRECT_RECOVERY_CHECK
        )
        for (state in adjustingStates) {
            val mapped = ClientStatusMapper.map(state)
            assertEquals("Estamos ajustando sua conexão.", mapped.heroMessage)
            assertEquals(ClientStatusTone.ADJUSTING, mapped.tone)
        }
    }

    @Test
    fun unavailableStatesShowExactFriendlyErrorMessage() {
        val errorStates = listOf(
            SmartConnectionState.NETWORK_OFFLINE,
            SmartConnectionState.SERVICE_UNAVAILABLE,
            SmartConnectionState.VPN_FAILED,
            SmartConnectionState.DNS_FAILURE
        )
        for (state in errorStates) {
            val mapped = ClientStatusMapper.map(state)
            assertEquals("Não foi possível conectar. Tente novamente ou fale com o suporte.", mapped.heroMessage)
            assertEquals(ClientStatusTone.UNAVAILABLE, mapped.tone)
        }
    }
}
