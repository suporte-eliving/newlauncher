package com.newlauncher.smartvpn.player

import android.content.Intent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Eventos oficiais da Modalidade A (players comerciais de TV com integração de código-fonte/SDK).
 */
enum class PlayerEventType {
    PLAYING,
    BUFFERING,
    CONNECTION_ERROR,
    NETWORK_ROUTE_ERROR,
    AUTH_ERROR,
    STOPPED,
    RECOVERED
}

/**
 * Sinal autenticado emitido por um player de TV comercial parceiro (Modalidade A).
 */
data class PlayerSignal(
    val packageName: String,
    val eventType: PlayerEventType,
    val timestampEpochMs: Long,
    val streamSessionId: String,
    val nonce: String,
    val errorCode: String? = null,
    val detail: String? = null,
    val isSafeTransitionPoint: Boolean = (eventType == PlayerEventType.STOPPED),
    val signature: String
)

data class PlayerSignalValidationResult(
    val accepted: Boolean,
    val code: String,
    val message: String
)

/**
 * Contrato SDK/Intent oficial da Modalidade A para comunicação autenticada entre
 * players comerciais autorizados e o Smart Connection Engine.
 */
object PlayerIntegrationContract {
    const val ACTION_PLAYER_SIGNAL: String = "com.newlauncher.smartvpn.ACTION_PLAYER_SIGNAL"

    const val EXTRA_PACKAGE_NAME: String = "nl_package_name"
    const val EXTRA_EVENT_TYPE: String = "nl_event_type"
    const val EXTRA_TIMESTAMP_MS: String = "nl_timestamp_ms"
    const val EXTRA_STREAM_SESSION_ID: String = "nl_stream_session_id"
    const val EXTRA_NONCE: String = "nl_nonce"
    const val EXTRA_ERROR_CODE: String = "nl_error_code"
    const val EXTRA_DETAIL: String = "nl_detail"
    const val EXTRA_SAFE_TRANSITION: String = "nl_safe_transition"
    const val EXTRA_SIGNATURE: String = "nl_signature"

    private const val HMAC_SHA256 = "HmacSHA256"

    fun canonicalPayload(signal: PlayerSignal): String {
        val pkg = ProtectedAppsPolicy.normalizePackageName(signal.packageName)
        return listOf(
            pkg,
            signal.eventType.name,
            signal.timestampEpochMs.toString(),
            signal.streamSessionId.trim(),
            signal.nonce.trim(),
            signal.errorCode.orEmpty().trim(),
            signal.isSafeTransitionPoint.toString()
        ).joinToString("|")
    }

    fun signSignal(signal: PlayerSignal, sharedSecret: ByteArray): String {
        val mac = Mac.getInstance(HMAC_SHA256)
        mac.init(SecretKeySpec(sharedSecret, HMAC_SHA256))
        val digest = mac.doFinal(canonicalPayload(signal).toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun createSignedSignal(
        packageName: String,
        eventType: PlayerEventType,
        timestampEpochMs: Long,
        streamSessionId: String,
        nonce: String,
        sharedSecret: ByteArray,
        errorCode: String? = null,
        detail: String? = null,
        isSafeTransitionPoint: Boolean = (eventType == PlayerEventType.STOPPED)
    ): PlayerSignal {
        val draft = PlayerSignal(
            packageName = ProtectedAppsPolicy.normalizePackageName(packageName),
            eventType = eventType,
            timestampEpochMs = timestampEpochMs,
            streamSessionId = streamSessionId,
            nonce = nonce,
            errorCode = errorCode,
            detail = detail,
            isSafeTransitionPoint = isSafeTransitionPoint,
            signature = ""
        )
        return draft.copy(signature = signSignal(draft, sharedSecret))
    }

    fun toIntent(signal: PlayerSignal, targetPackage: String? = null): Intent {
        return Intent(ACTION_PLAYER_SIGNAL).apply {
            if (!targetPackage.isNullOrBlank()) {
                setPackage(targetPackage)
            }
            putExtra(EXTRA_PACKAGE_NAME, signal.packageName)
            putExtra(EXTRA_EVENT_TYPE, signal.eventType.name)
            putExtra(EXTRA_TIMESTAMP_MS, signal.timestampEpochMs)
            putExtra(EXTRA_STREAM_SESSION_ID, signal.streamSessionId)
            putExtra(EXTRA_NONCE, signal.nonce)
            putExtra(EXTRA_ERROR_CODE, signal.errorCode)
            putExtra(EXTRA_DETAIL, signal.detail)
            putExtra(EXTRA_SAFE_TRANSITION, signal.isSafeTransitionPoint)
            putExtra(EXTRA_SIGNATURE, signal.signature)
        }
    }

    fun parseFromIntent(intent: Intent): PlayerSignal? {
        if (intent.action != ACTION_PLAYER_SIGNAL) return null
        val pkg = intent.getStringExtra(EXTRA_PACKAGE_NAME)?.takeIf { it.isNotBlank() } ?: return null
        val eventName = intent.getStringExtra(EXTRA_EVENT_TYPE) ?: return null
        val eventType = runCatching { PlayerEventType.valueOf(eventName) }.getOrNull() ?: return null
        val ts = intent.getLongExtra(EXTRA_TIMESTAMP_MS, -1L)
        if (ts <= 0L) return null
        val sessionId = intent.getStringExtra(EXTRA_STREAM_SESSION_ID).orEmpty()
        val nonce = intent.getStringExtra(EXTRA_NONCE)?.takeIf { it.isNotBlank() } ?: return null
        val signature = intent.getStringExtra(EXTRA_SIGNATURE)?.takeIf { it.isNotBlank() } ?: return null

        return PlayerSignal(
            packageName = ProtectedAppsPolicy.normalizePackageName(pkg),
            eventType = eventType,
            timestampEpochMs = ts,
            streamSessionId = sessionId,
            nonce = nonce,
            errorCode = intent.getStringExtra(EXTRA_ERROR_CODE),
            detail = intent.getStringExtra(EXTRA_DETAIL),
            isSafeTransitionPoint = intent.getBooleanExtra(EXTRA_SAFE_TRANSITION, eventType == PlayerEventType.STOPPED),
            signature = signature
        )
    }
}

/**
 * Autenticador de sinais da Modalidade A com validação HMAC-SHA256 em tempo constante,
 * janela temporal e cache anti-replay limitado de nonces.
 */
class PlayerSignalAuthenticator(
    private val secretProvider: () -> ByteArray,
    private val maxClockSkewMs: Long = 60_000L,
    private val maxTrackedNonces: Int = 512
) {
    private val seenNonces = LinkedHashSet<String>()

    @Synchronized
    fun verify(
        signal: PlayerSignal,
        policy: SignedVpnPolicy?,
        nowEpochMs: Long
    ): PlayerSignalValidationResult {
        val normalizedPkg = ProtectedAppsPolicy.normalizePackageName(signal.packageName)
        if (ProtectedAppsPolicy.isProtected(normalizedPkg)) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "PROTECTED_PACKAGE_SIGNAL_REJECTED",
                message = "Sinal rejeitado: '$normalizedPkg' é um pacote protegido fora da VPN."
            )
        }

        val authorizedInPolicy = policy?.allowedApps?.any {
            ProtectedAppsPolicy.normalizePackageName(it.packageName) == normalizedPkg
        } == true
        if (!authorizedInPolicy) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "UNAUTHORIZED_PLAYER_PACKAGE",
                message = "Sinal rejeitado: '$normalizedPkg' não está autorizado na política atual."
            )
        }

        if (signal.nonce.isBlank()) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "MISSING_NONCE",
                message = "Sinal rejeitado: nonce ausente."
            )
        }

        val skew = kotlin.math.abs(nowEpochMs - signal.timestampEpochMs)
        if (skew > maxClockSkewMs) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "SIGNAL_EXPIRED_OR_FUTURE",
                message = "Sinal rejeitado: timestamp fora da janela permitida (${skew}ms)."
            )
        }

        val nonceKey = "$normalizedPkg:${signal.nonce.trim()}"
        if (nonceKey in seenNonces) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "SIGNAL_REPLAY_DETECTED",
                message = "Sinal rejeitado: replay de nonce detectado."
            )
        }

        val secret = secretProvider()
        if (secret.isEmpty()) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "PLAYER_SECRET_UNAVAILABLE",
                message = "Segredo de autenticação da Modalidade A indisponível."
            )
        }

        val expectedSig = PlayerIntegrationContract.signSignal(signal, secret)
        val providedBytes = signal.signature.trim().lowercase().toByteArray(StandardCharsets.UTF_8)
        val expectedBytes = expectedSig.lowercase().toByteArray(StandardCharsets.UTF_8)
        if (!MessageDigest.isEqual(providedBytes, expectedBytes)) {
            return PlayerSignalValidationResult(
                accepted = false,
                code = "INVALID_PLAYER_SIGNATURE",
                message = "Assinatura HMAC do sinal da Modalidade A inválida."
            )
        }

        seenNonces += nonceKey
        while (seenNonces.size > maxTrackedNonces) {
            val oldest = seenNonces.iterator().next()
            seenNonces.remove(oldest)
        }

        return PlayerSignalValidationResult(
            accepted = true,
            code = "PLAYER_SIGNAL_OK",
            message = "Sinal autenticado com sucesso."
        )
    }

    @Synchronized
    fun clearReplayCache() {
        seenNonces.clear()
    }
}
