package com.newlauncher.tv.core

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

enum class PredefinedRemoteCommand {
    SYNC_CONFIG,
    APPLY_THEME,
    RELOAD_VPN_POLICY,
    DISCONNECT_VPN,
    RUN_NETWORK_DIAGNOSTIC,
    CHECK_DIRECT_ROUTE,
    CHECK_APP_UPDATES,
    OPEN_TV_APP,
    REFRESH_LICENSE,
    REBOOT_LAUNCHER,
    SHOW_SUPPORT_MESSAGE,
    CLEAR_LAUNCHER_CACHE,
    REVOKE_AND_LOCK,
    RUN_DEVICE_CLEAN,
    LOCK_LAUNCHER,
    UNLOCK_LAUNCHER,
    UNINSTALL_ALL_THIRD_PARTY_APPS,
    INSTALL_APK_REMOTE,
    DELIVER_APP_CREDENTIALS,
    ENABLE_TV_VPN,
    COLLECT_DIAGNOSTICS,
    START_REMOTE_ASSIST,
    STOP_REMOTE_ASSIST,
    CLEAR_TV_APP_CACHE,
    QUARANTINE_APPS,
    SET_DNS_SHIELD,
    OPEN_ACCESSIBILITY_GUIDE;

    companion object {
        fun fromWireName(name: String?): PredefinedRemoteCommand? {
            val normalized = name?.trim()?.uppercase().orEmpty()
            return values().firstOrNull { it.name == normalized }
        }
    }
}

data class RemoteCommandEnvelope(
    val id: String,
    val tenantId: String,
    val deviceId: String,
    val commandType: String,
    val payloadJson: String,
    val nonce: String,
    val signature: String,
    val expiresAtIso: String
)

enum class CommandAckStatus {
    EXECUTED,
    REJECTED,
    FAILED
}

data class CommandExecutionAck(
    val commandId: String,
    val nonce: String,
    val signature: String,
    val status: CommandAckStatus,
    val reasonCode: String,
    val message: String
)

interface NonceReplayStore {
    fun hasConsumed(nonce: String): Boolean
    fun markConsumed(nonce: String)
}

class InMemoryNonceReplayStore : NonceReplayStore {
    private val consumed = LinkedHashSet<String>()

    @Synchronized
    override fun hasConsumed(nonce: String): Boolean = consumed.contains(nonce)

    @Synchronized
    override fun markConsumed(nonce: String) {
        consumed.add(nonce)
        if (consumed.size > 500) {
            val first = consumed.firstOrNull()
            if (first != null) consumed.remove(first)
        }
    }
}

interface RemoteCommandActionHandler {
    fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String>
}

/**
 * Executor seguro dos 27 comandos remotos predefinidos (v5.0.0 — inclui #22..#27: START_REMOTE_ASSIST,
 * STOP_REMOTE_ASSIST, CLEAR_TV_APP_CACHE, QUARANTINE_APPS, SET_DNS_SHIELD e OPEN_ACCESSIBILITY_GUIDE).
 * Valida catálogo fechado, expiração (`expires_at`), proteção anti-replay (`nonce`)
 * e assinatura HMAC-SHA256 em tempo constante (idêntica ao backend).
 */
class RemoteCommandExecutor(
    private val expectedDeviceId: () -> String,
    private val hmacSecretProvider: () -> ByteArray,
    private val nonceStore: NonceReplayStore,
    private val actionHandler: RemoteCommandActionHandler,
    private val clockNowMs: () -> Long = { System.currentTimeMillis() }
) {

    fun process(envelope: RemoteCommandEnvelope): CommandExecutionAck {
        val cmd = PredefinedRemoteCommand.fromWireName(envelope.commandType)
            ?: return reject(envelope, "UNKNOWN_COMMAND_TYPE", "Comando '${envelope.commandType}' não pertence ao catálogo de 27 comandos.")

        if (envelope.id.isBlank() || envelope.nonce.isBlank()) {
            return reject(envelope, "MISSING_REQUIRED_FIELDS", "ID ou nonce do comando ausentes.")
        }

        val localDevice = expectedDeviceId().trim()
        if (localDevice.isNotEmpty() && envelope.deviceId.isNotBlank() && envelope.deviceId != localDevice) {
            return reject(envelope, "DEVICE_MISMATCH", "Comando destinado a outro dispositivo.")
        }

        val nowMs = clockNowMs()
        val expiresMs = WhiteLabelConfigParser.parseIsoEpochMs(envelope.expiresAtIso, 0L)
        if (expiresMs <= 0L || expiresMs <= nowMs) {
            return reject(envelope, "COMMAND_EXPIRED", "Comando expirado em ${envelope.expiresAtIso}.")
        }

        if (nonceStore.hasConsumed(envelope.nonce)) {
            return reject(envelope, "COMMAND_REPLAY_REJECTED", "Nonce já consumido anteriormente (anti-replay).")
        }

        val secret = hmacSecretProvider()
        if (secret.isEmpty()) {
            return reject(envelope, "COMMAND_HMAC_SECRET_MISSING", "Chave HMAC de verificação de comandos ausente (fail-closed).")
        }
        if (envelope.signature.isBlank()) {
            return reject(envelope, "INVALID_COMMAND_SIGNATURE", "Assinatura HMAC ausente.")
        }
        val expectedSig = signCommand(envelope, secret)
        val a = envelope.signature.trim().lowercase().toByteArray(StandardCharsets.UTF_8)
        val b = expectedSig.lowercase().toByteArray(StandardCharsets.UTF_8)
        if (!MessageDigest.isEqual(a, b)) {
            return reject(envelope, "INVALID_COMMAND_SIGNATURE", "Assinatura HMAC-SHA256 inválida.")
        }

        // Marca nonce ANTES da execução para blindar contra replay concorrente
        nonceStore.markConsumed(envelope.nonce)

        val payloadObj = try {
            if (envelope.payloadJson.isBlank()) JSONObject() else JSONObject(envelope.payloadJson)
        } catch (_: Exception) {
            JSONObject()
        }

        return try {
            val (ok, msg) = actionHandler.execute(cmd, payloadObj)
            CommandExecutionAck(
                commandId = envelope.id,
                nonce = envelope.nonce,
                signature = envelope.signature,
                status = if (ok) CommandAckStatus.EXECUTED else CommandAckStatus.FAILED,
                reasonCode = if (ok) "OK" else "EXECUTION_FAILED",
                message = msg
            )
        } catch (e: Exception) {
            CommandExecutionAck(
                commandId = envelope.id,
                nonce = envelope.nonce,
                signature = envelope.signature,
                status = CommandAckStatus.FAILED,
                reasonCode = "EXECUTION_EXCEPTION",
                message = e.message ?: "Erro ao executar comando."
            )
        }
    }

    private fun reject(env: RemoteCommandEnvelope, code: String, msg: String): CommandExecutionAck {
        return CommandExecutionAck(
            commandId = env.id,
            nonce = env.nonce,
            signature = env.signature,
            status = CommandAckStatus.REJECTED,
            reasonCode = code,
            message = msg
        )
    }

    companion object {
        private const val HMAC_SHA256 = "HmacSHA256"

        fun canonicalPayload(envelope: RemoteCommandEnvelope): String {
            return listOf(
                envelope.id,
                envelope.tenantId,
                envelope.deviceId,
                envelope.commandType.uppercase(),
                envelope.payloadJson,
                envelope.nonce,
                envelope.expiresAtIso
            ).joinToString("|")
        }

        fun signCommand(envelope: RemoteCommandEnvelope, secretKey: ByteArray): String {
            val mac = Mac.getInstance(HMAC_SHA256)
            mac.init(SecretKeySpec(secretKey, HMAC_SHA256))
            val digest = mac.doFinal(canonicalPayload(envelope).toByteArray(StandardCharsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}
