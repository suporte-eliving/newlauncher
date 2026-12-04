package com.newlauncher.tv.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class RemoteCommandExecutorTest {

    private val secret = "super-secret-command-hmac-key".toByteArray(Charsets.UTF_8)
    private val fixedNowMs = 1795737600000L // 2026-11-27

    private fun signedEnvelope(
        id: String = "cmd-1",
        deviceId: String = "dev-1",
        commandType: String = "SYNC_CONFIG",
        nonce: String = "nonce-1",
        expiresAtIso: String = "2026-12-01T00:00:00.000Z",
        payloadJson: String = "{}"
    ): RemoteCommandEnvelope {
        val unsigned = RemoteCommandEnvelope(
            id = id,
            tenantId = "ten-1",
            deviceId = deviceId,
            commandType = commandType,
            payloadJson = payloadJson,
            nonce = nonce,
            signature = "",
            expiresAtIso = expiresAtIso
        )
        return unsigned.copy(signature = RemoteCommandExecutor.signCommand(unsigned, secret))
    }

    @Test
    fun catalogHasExactly21PredefinedCommandsAndExecutesValidSignedCommand() {
        assertEquals(21, PredefinedRemoteCommand.values().size)
        var executedCmd: PredefinedRemoteCommand? = null
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-1" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executedCmd = command
                    return true to "OK"
                }
            },
            clockNowMs = { fixedNowMs }
        )

        val ack = executor.process(signedEnvelope(commandType = "CHECK_DIRECT_ROUTE"))
        assertEquals(CommandAckStatus.EXECUTED, ack.status)
        assertEquals(PredefinedRemoteCommand.CHECK_DIRECT_ROUTE, executedCmd)

        val cleanAck = executor.process(signedEnvelope(id = "cmd-clean-1", commandType = "RUN_DEVICE_CLEAN", nonce = "nonce-clean-1"))
        assertEquals(CommandAckStatus.EXECUTED, cleanAck.status)
        assertEquals(PredefinedRemoteCommand.RUN_DEVICE_CLEAN, executedCmd)

        val lockAck = executor.process(signedEnvelope(id = "cmd-lock-1", commandType = "LOCK_LAUNCHER", nonce = "nonce-lock-1"))
        assertEquals(CommandAckStatus.EXECUTED, lockAck.status)
        assertEquals(PredefinedRemoteCommand.LOCK_LAUNCHER, executedCmd)

        val unlockAck = executor.process(signedEnvelope(id = "cmd-unlock-1", commandType = "UNLOCK_LAUNCHER", nonce = "nonce-unlock-1"))
        assertEquals(CommandAckStatus.EXECUTED, unlockAck.status)
        assertEquals(PredefinedRemoteCommand.UNLOCK_LAUNCHER, executedCmd)

        val purgeAck = executor.process(
            signedEnvelope(id = "cmd-purge-1", commandType = "UNINSTALL_ALL_THIRD_PARTY_APPS", nonce = "nonce-purge-1")
        )
        assertEquals(CommandAckStatus.EXECUTED, purgeAck.status)
        assertEquals(PredefinedRemoteCommand.UNINSTALL_ALL_THIRD_PARTY_APPS, executedCmd)

        val installAck = executor.process(
            signedEnvelope(id = "cmd-inst-1", commandType = "INSTALL_APK_REMOTE", nonce = "nonce-inst-1")
        )
        assertEquals(CommandAckStatus.EXECUTED, installAck.status)
        assertEquals(PredefinedRemoteCommand.INSTALL_APK_REMOTE, executedCmd)

        val credsAck = executor.process(
            signedEnvelope(id = "cmd-creds-1", commandType = "DELIVER_APP_CREDENTIALS", nonce = "nonce-creds-1")
        )
        assertEquals(CommandAckStatus.EXECUTED, credsAck.status)
        assertEquals(PredefinedRemoteCommand.DELIVER_APP_CREDENTIALS, executedCmd)

        val vpnAck = executor.process(
            signedEnvelope(id = "cmd-vpn-1", commandType = "ENABLE_TV_VPN", nonce = "nonce-vpn-1")
        )
        assertEquals(CommandAckStatus.EXECUTED, vpnAck.status)
        assertEquals(PredefinedRemoteCommand.ENABLE_TV_VPN, executedCmd)

        val diagAck = executor.process(
            signedEnvelope(id = "cmd-diag-1", commandType = "COLLECT_DIAGNOSTICS", nonce = "nonce-diag-1")
        )
        assertEquals(CommandAckStatus.EXECUTED, diagAck.status)
        assertEquals(PredefinedRemoteCommand.COLLECT_DIAGNOSTICS, executedCmd)
    }

    @Test
    fun rejectsReplayExpiredTamperedSignatureAndUnknownCommand() {
        val nonceStore = InMemoryNonceReplayStore()
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-1" },
            hmacSecretProvider = { secret },
            nonceStore = nonceStore,
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> = true to "OK"
            },
            clockNowMs = { fixedNowMs }
        )

        val valid = signedEnvelope(id = "cmd-ok", nonce = "n-unique")
        assertEquals(CommandAckStatus.EXECUTED, executor.process(valid).status)

        // Replay do mesmo nonce deve ser REJECTED
        val replayAck = executor.process(valid)
        assertEquals(CommandAckStatus.REJECTED, replayAck.status)
        assertEquals("COMMAND_REPLAY_REJECTED", replayAck.reasonCode)

        // Expirado
        val expiredAck = executor.process(signedEnvelope(id = "cmd-exp", nonce = "n-2", expiresAtIso = "2025-01-01T00:00:00.000Z"))
        assertEquals(CommandAckStatus.REJECTED, expiredAck.status)
        assertEquals("COMMAND_EXPIRED", expiredAck.reasonCode)

        // Assinatura adulterada
        val tampered = signedEnvelope(id = "cmd-bad", nonce = "n-3").copy(signature = "00000000000000000000000000000000")
        val tamperedAck = executor.process(tampered)
        assertEquals(CommandAckStatus.REJECTED, tamperedAck.status)
        assertEquals("INVALID_COMMAND_SIGNATURE", tamperedAck.reasonCode)

        // Comando fora dos 13 predefinidos (shell arbitrário bloqueado!)
        val unknownAck = executor.process(signedEnvelope(id = "cmd-sh", commandType = "EXEC_SHELL", nonce = "n-4"))
        assertEquals(CommandAckStatus.REJECTED, unknownAck.status)
        assertEquals("UNKNOWN_COMMAND_TYPE", unknownAck.reasonCode)
    }

    @Test
    fun failClosedWhenHmacSecretIsMissing() {
        var executed = false
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-1" },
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

        val ack = executor.process(signedEnvelope(id = "cmd-nosecret", nonce = "n-5"))
        assertEquals(CommandAckStatus.REJECTED, ack.status)
        assertEquals("COMMAND_HMAC_SECRET_MISSING", ack.reasonCode)
        assertEquals(false, executed)
    }
}
