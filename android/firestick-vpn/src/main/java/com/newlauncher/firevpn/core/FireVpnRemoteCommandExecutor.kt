package com.newlauncher.firevpn.core

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

enum class FireVpnRemoteCommand {
    SYNC_CONFIG,
    APPLY_THEME,
    RELOAD_VPN_POLICY,
    DISCONNECT_VPN,
    RUN_NETWORK_DIAGNOSTIC,
    CHECK_DIRECT_ROUTE,
    CHECK_APP_UPDATES,
    OPEN_TV_APP,
    REFRESH_LICENSE,
    SHOW_SUPPORT_MESSAGE,
    REVOKE_AND_LOCK,
    LOCK_LAUNCHER,
    UNLOCK_LAUNCHER,
    INSTALL_APK_REMOTE,
    ENABLE_TV_VPN,
    SET_DNS_SHIELD,
    COLLECT_DIAGNOSTICS;

    companion object {
        /**
         * Converte o nome do comando recebido do backend para o catálogo suportado pelo Fire VPN.
         * Trata `DISABLE_TV_VPN` apenas como alias defensivo para o comando canônico `DISCONNECT_VPN`.
         */
        fun fromWireName(name: String?): FireVpnRemoteCommand? {
            val normalized = name?.trim()?.uppercase().orEmpty()
            if (normalized == "DISABLE_TV_VPN") return DISCONNECT_VPN
            return values().firstOrNull { it.name == normalized }
        }
    }
}

data class FireVpnCommandEnvelope(
    val id: String,
    val tenantId: String,
    val deviceId: String,
    val commandType: String,
    val payloadJson: String,
    val nonce: String,
    val signature: String,
    val expiresAtIso: String
)

enum class FireVpnCommandAckStatus {
    EXECUTED,
    REJECTED,
    FAILED
}

data class FireVpnCommandAck(
    val commandId: String,
    val nonce: String,
    val signature: String,
    val status: FireVpnCommandAckStatus,
    val reasonCode: String,
    val message: String
)

interface FireVpnNonceReplayStore {
    fun hasConsumed(nonce: String): Boolean
    fun markConsumed(nonce: String)
}

class InMemoryFireVpnNonceStore : FireVpnNonceReplayStore {
    private val consumed = LinkedHashSet<String>()

    @Synchronized
    override fun hasConsumed(nonce: String): Boolean = consumed.contains(nonce)

    @Synchronized
    override fun markConsumed(nonce: String) {
        consumed.add(nonce)
        if (consumed.size > 300) {
            consumed.firstOrNull()?.let { consumed.remove(it) }
        }
    }
}

interface FireVpnCommandActionHandler {
    fun execute(command: FireVpnRemoteCommand, payload: JSONObject): Pair<Boolean, String>
}

/**
 * Validador e executor seguro de comandos remotos do Fire VPN:
 * verifica catálogo permitido, `device_id`, `expires_at`, anti-replay `nonce` e assinatura HMAC-SHA256
 * em tempo constante (formato canônico 1:1 com o backend).
 */
class FireVpnRemoteCommandExecutor(
    private val expectedDeviceId: () -> String,
    private val hmacSecretProvider: () -> ByteArray,
    private val nonceStore: FireVpnNonceReplayStore,
    private val actionHandler: FireVpnCommandActionHandler,
    private val clockNowMs: () -> Long = { System.currentTimeMillis() }
) {

    fun process(envelope: FireVpnCommandEnvelope): FireVpnCommandAck {
        val cmd = FireVpnRemoteCommand.fromWireName(envelope.commandType)
            ?: return reject(envelope, "UNSUPPORTED_FIREVPN_COMMAND", "Comando '${envelope.commandType}' não suportado no Fire VPN.")

        if (envelope.id.isBlank() || envelope.nonce.isBlank()) {
            return reject(envelope, "MISSING_REQUIRED_FIELDS", "ID ou nonce do comando ausentes.")
        }

        val localDevice = expectedDeviceId().trim()
        if (localDevice.isNotEmpty() && envelope.deviceId.isNotBlank() && envelope.deviceId != localDevice) {
            return reject(envelope, "DEVICE_MISMATCH", "Comando destinado a outro dispositivo.")
        }

        val nowMs = clockNowMs()
        val expiresMs = FireVpnConfigParser.parseIsoEpochMs(envelope.expiresAtIso, 0L)
        if (expiresMs <= 0L || expiresMs <= nowMs) {
            return reject(envelope, "COMMAND_EXPIRED", "Comando expirado em ${envelope.expiresAtIso}.")
        }

        if (nonceStore.hasConsumed(envelope.nonce)) {
            return reject(envelope, "COMMAND_REPLAY_REJECTED", "Nonce já consumido anteriormente (anti-replay).")
        }

        val secret = hmacSecretProvider()
        if (secret.isEmpty()) {
            return reject(envelope, "COMMAND_HMAC_SECRET_MISSING", "Chave HMAC de comandos ausente (fail-closed).")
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

        // Consome o nonce antes da execução para impedir replay concorrente
        nonceStore.markConsumed(envelope.nonce)

        val payloadObj = try {
            if (envelope.payloadJson.isBlank()) JSONObject() else JSONObject(envelope.payloadJson)
        } catch (_: Exception) {
            JSONObject()
        }

        return try {
            val (ok, msg) = actionHandler.execute(cmd, payloadObj)
            FireVpnCommandAck(
                commandId = envelope.id,
                nonce = envelope.nonce,
                signature = envelope.signature,
                status = if (ok) FireVpnCommandAckStatus.EXECUTED else FireVpnCommandAckStatus.FAILED,
                reasonCode = if (ok) "OK" else "EXECUTION_FAILED",
                message = msg
            )
        } catch (e: Exception) {
            FireVpnCommandAck(
                commandId = envelope.id,
                nonce = envelope.nonce,
                signature = envelope.signature,
                status = FireVpnCommandAckStatus.FAILED,
                reasonCode = "EXECUTION_EXCEPTION",
                message = e.message ?: "Erro ao executar comando remoto."
            )
        }
    }

    private fun reject(env: FireVpnCommandEnvelope, code: String, msg: String): FireVpnCommandAck {
        return FireVpnCommandAck(
            commandId = env.id,
            nonce = env.nonce,
            signature = env.signature,
            status = FireVpnCommandAckStatus.REJECTED,
            reasonCode = code,
            message = msg
        )
    }

    companion object {
        private const val HMAC_SHA256 = "HmacSHA256"

        fun canonicalPayload(envelope: FireVpnCommandEnvelope): String {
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

        fun signCommand(envelope: FireVpnCommandEnvelope, secretKey: ByteArray): String {
            val mac = Mac.getInstance(HMAC_SHA256)
            mac.init(SecretKeySpec(secretKey, HMAC_SHA256))
            val digest = mac.doFinal(canonicalPayload(envelope).toByteArray(StandardCharsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}
