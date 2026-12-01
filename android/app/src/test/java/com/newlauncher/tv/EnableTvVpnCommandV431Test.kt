package com.newlauncher.tv

import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * Testes unitários v4.3.1 — Comando remoto `ENABLE_TV_VPN` (20º comando predefinido)
 * com validação HMAC-SHA256, anti-replay (`nonce`), expiração e versão 4.3.1.
 */
class EnableTvVpnCommandV431Test {

    private val hmacSecret = "v431-enable-tv-vpn-hmac-secret".toByteArray(Charsets.UTF_8)
    private val fixedNowMs = 1_795_900_000_000L // 2026-11-29

    private fun signedEnableVpnEnvelope(
        id: String = "cmd-enable-vpn-1",
        deviceId: String = "dev-claro-01",
        nonce: String = "nonce-vpn-001",
        expiresAtIso: String = "2026-12-15T00:00:00.000Z",
        payloadJson: String = """{"package_name":"com.global.unitviptv"}"""
    ): RemoteCommandEnvelope {
        val unsigned = RemoteCommandEnvelope(
            id = id,
            tenantId = "ten-prod",
            deviceId = deviceId,
            commandType = "ENABLE_TV_VPN",
            payloadJson = payloadJson,
            nonce = nonce,
            signature = "",
            expiresAtIso = expiresAtIso
        )
        return unsigned.copy(signature = RemoteCommandExecutor.signCommand(unsigned, hmacSecret))
    }

    @Test
    fun enableTvVpnIs20thCatalogCommandAndValidatesHmacAndAntiReplay() {
        assertEquals(20, PredefinedRemoteCommand.values().size)
        assertEquals(PredefinedRemoteCommand.ENABLE_TV_VPN, PredefinedRemoteCommand.fromWireName("ENABLE_TV_VPN"))
        assertEquals(PredefinedRemoteCommand.ENABLE_TV_VPN, PredefinedRemoteCommand.fromWireName("  enable_tv_vpn "))

        val executed = mutableListOf<Pair<PredefinedRemoteCommand, String>>()
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-claro-01" },
            hmacSecretProvider = { hmacSecret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executed.add(command to payload.optString("package_name", ""))
                    return true to "Modo Turbo VPN ativado somente para ${payload.optString("package_name")}."
                }
            },
            clockNowMs = { fixedNowMs }
        )

        // 1. Comando assinado com HMAC-SHA256 válido -> EXECUTED
        val validEnvelope = signedEnableVpnEnvelope()
        val ack = executor.process(validEnvelope)
        assertEquals(CommandAckStatus.EXECUTED, ack.status)
        assertEquals("OK", ack.reasonCode)
        assertEquals(1, executed.size)
        assertEquals(PredefinedRemoteCommand.ENABLE_TV_VPN, executed[0].first)
        assertEquals("com.global.unitviptv", executed[0].second)

        // 2. Replay do mesmo nonce -> REJECTED (anti-replay)
        val replayAck = executor.process(validEnvelope)
        assertEquals(CommandAckStatus.REJECTED, replayAck.status)
        assertEquals("COMMAND_REPLAY_REJECTED", replayAck.reasonCode)
        assertEquals(1, executed.size)

        // 3. Assinatura HMAC adulterada -> REJECTED
        val tampered = signedEnableVpnEnvelope(id = "cmd-enable-vpn-2", nonce = "nonce-vpn-002")
            .copy(signature = "deadbeef0000111122223333444455556666777788889999aaaabbbbccccdddd")
        val tamperedAck = executor.process(tampered)
        assertEquals(CommandAckStatus.REJECTED, tamperedAck.status)
        assertEquals("INVALID_COMMAND_SIGNATURE", tamperedAck.reasonCode)

        // 4. Payload adulterado após assinatura -> REJECTED
        val payloadTampered = signedEnableVpnEnvelope(id = "cmd-enable-vpn-3", nonce = "nonce-vpn-003")
            .copy(payloadJson = """{"package_name":"com.netflix.ninja"}""")
        val payloadTamperedAck = executor.process(payloadTampered)
        assertEquals(CommandAckStatus.REJECTED, payloadTamperedAck.status)
        assertEquals("INVALID_COMMAND_SIGNATURE", payloadTamperedAck.reasonCode)

        // 5. Comando expirado -> REJECTED
        val expiredAck = executor.process(
            signedEnableVpnEnvelope(
                id = "cmd-enable-vpn-4",
                nonce = "nonce-vpn-004",
                expiresAtIso = "2025-01-01T00:00:00.000Z"
            )
        )
        assertEquals(CommandAckStatus.REJECTED, expiredAck.status)
        assertEquals("COMMAND_EXPIRED", expiredAck.reasonCode)

        // 6. Dispositivo incorreto -> REJECTED
        val wrongDeviceAck = executor.process(
            signedEnableVpnEnvelope(
                id = "cmd-enable-vpn-5",
                deviceId = "dev-outro-99",
                nonce = "nonce-vpn-005"
            )
        )
        assertEquals(CommandAckStatus.REJECTED, wrongDeviceAck.status)
        assertEquals("DEVICE_MISMATCH", wrongDeviceAck.reasonCode)
        assertEquals(1, executed.size)
    }

    @Test
    fun enableTvVpnFailsClosedWithoutHmacSecretAndTargetsVersion431() {
        var executed = false
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-claro-01" },
            hmacSecretProvider = { ByteArray(0) },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executed = true
                    return true to "OK"
                }
            },
            clockNowMs = { fixedNowMs }
        )

        val ack = executor.process(signedEnableVpnEnvelope(id = "cmd-no-sec", nonce = "nonce-no-sec"))
        assertEquals(CommandAckStatus.REJECTED, ack.status)
        assertEquals("COMMAND_HMAC_SECRET_MISSING", ack.reasonCode)
        assertFalse(executed)

        assertEquals(40303, BuildConfig.VERSION_CODE)
        assertEquals("4.3.3", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
    }
}
