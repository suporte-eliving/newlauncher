package com.newlauncher.tv.assist

import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.json.JSONObject
import java.util.Locale

enum class RemoteAssistMode {
    VIEW_AND_CONTROL,
    VIEW_ONLY;

    companion object {
        fun parse(raw: String?): RemoteAssistMode {
            return when (raw?.trim()?.uppercase(Locale.ROOT)) {
                "VIEW_ONLY" -> VIEW_ONLY
                else -> VIEW_AND_CONTROL
            }
        }
    }
}

data class RemoteAssistCaptureProfile(
    val width: Int,
    val height: Int,
    val fps: Int,
    val jpegQuality: Int
)

enum class RemoteAssistTransportMode {
    WEBSOCKET,
    HTTPS_FALLBACK
}

data class RemoteAssistWsCaptureProfile(
    val width: Int,
    val height: Int,
    val jpegQuality: Int,
    val minIntervalMs: Long,
    val throttledIntervalMs: Long
)

data class RemoteAssistSessionRequest(
    val sessionId: String,
    val sessionToken: String,
    val mode: RemoteAssistMode,
    val operatorName: String,
    val expiresAtEpochMs: Long,
    val maxWidth: Int,
    val maxHeight: Int,
    val maxFps: Int,
    val jpegQuality: Int,
    val consentEndpoint: String?,
    val frameEndpoint: String?,
    val inputsEndpoint: String?,
    val endedEndpoint: String?,
    val wsEndpoint: String? = null,
    val wsMaxFps: Int = 6
) {
    fun isExpired(nowEpochMs: Long): Boolean = expiresAtEpochMs <= nowEpochMs

    fun effectiveDeadlineEpochMs(nowEpochMs: Long): Long {
        val cappedByTtl = nowEpochMs + RemoteAssistPolicy.MAX_TTL_MS
        return minOf(expiresAtEpochMs, cappedByTtl)
    }
}

sealed class RemoteInputAction {
    abstract val seq: Long

    /**
     * Resumo 100% sanitizado para logs/diagnóstico.
     * REGRA P0: JAMAIS incluir o conteúdo digitado em [InputText.text]!
     */
    abstract fun safeLogSummary(): String

    data class Key(
        override val seq: Long,
        val key: String
    ) : RemoteInputAction() {
        override fun safeLogSummary(): String = "KEY(seq=$seq, key=$key)"
    }

    data class Tap(
        override val seq: Long,
        val xNorm: Float,
        val yNorm: Float,
        val durationMs: Long = 60L
    ) : RemoteInputAction() {
        override fun safeLogSummary(): String = "TAP(seq=$seq, x=${"%.2f".format(Locale.US, xNorm)}, y=${"%.2f".format(Locale.US, yNorm)})"
    }

    data class Swipe(
        override val seq: Long,
        val x1Norm: Float,
        val y1Norm: Float,
        val x2Norm: Float,
        val y2Norm: Float,
        val durationMs: Long = 280L
    ) : RemoteInputAction() {
        override fun safeLogSummary(): String = "SWIPE(seq=$seq, dur=${durationMs}ms)"
    }

    data class InputText(
        override val seq: Long,
        val text: String,
        val submit: Boolean = false
    ) : RemoteInputAction() {
        override fun safeLogSummary(): String = "INPUT_TEXT(seq=$seq, len=${text.length}, submit=$submit)"
    }
}

data class RemoteAssistInputsBatch(
    val status: String,
    val inputs: List<RemoteInputAction>,
    val highestSeq: Long
)

/**
 * Regras puras (100% JVM) do Acesso Remoto Visual & Controle Remoto v5.0.0.
 */
object RemoteAssistPolicy {
    const val MAX_TTL_MS: Long = 15L * 60L * 1000L          // 15 minutos
    const val INACTIVITY_TIMEOUT_MS: Long = 2L * 60L * 1000L // 2 minutos
    const val CONSENT_TIMEOUT_MS: Long = 60_000L             // 60 segundos
    const val NETWORK_LOSS_TIMEOUT_MS: Long = 30_000L        // 30 segundos
    const val MAX_FRAME_BYTES: Int = 524_288                 // 512 KB
    const val STATIC_KEEPALIVE_MS: Long = 2_000L
    const val LOW_RAM_THRESHOLD_MB: Long = 1_536L

    fun clampNormalized(value: Double): Float {
        if (value.isNaN() || value.isInfinite()) return 0.5f
        return value.toFloat().coerceIn(0.0f, 1.0f)
    }

    /**
     * Calcula resolução, FPS e qualidade JPEG seguros de acordo com a RAM real da TV Box:
     * - RAM <= 1536 MB (ex.: MXQ 1 GB): teto 640×360, JPEG <= 55, FPS <= 2;
     * - RAM > 1536 MB: teto 854×480, JPEG <= 60, FPS <= 3.
     */
    fun resolveCaptureProfile(
        ramTotalMb: Long,
        requestedWidth: Int = 854,
        requestedHeight: Int = 480,
        requestedFps: Int = 2,
        requestedQuality: Int = 58
    ): RemoteAssistCaptureProfile {
        val isLowRam = ramTotalMb in 1L..LOW_RAM_THRESHOLD_MB
        val capW = if (isLowRam) 640 else 854
        val capH = if (isLowRam) 360 else 480
        val capFps = if (isLowRam) 2 else 3
        val capQuality = if (isLowRam) 55 else 60

        val rawW = (if (requestedWidth > 0) requestedWidth else capW).coerceIn(320, capW)
        val rawH = (if (requestedHeight > 0) requestedHeight else capH).coerceIn(180, capH)
        // Dimensões pares para compatibilidade com ImageReader / VirtualDisplay em todos os SoCs
        val evenW = (rawW and 1.inv()).coerceAtLeast(320)
        val evenH = (rawH and 1.inv()).coerceAtLeast(180)
        val fps = (if (requestedFps > 0) requestedFps else 2).coerceIn(1, capFps)
        val quality = (if (requestedQuality > 0) requestedQuality else capQuality).coerceIn(35, capQuality)

        return RemoteAssistCaptureProfile(
            width = evenW,
            height = evenH,
            fps = fps,
            jpegQuality = quality
        )
    }

    /**
     * [v5.1.0] Perfil adaptativo de captura para transporte WebSocket RFC 6455:
     * - RAM > 1536 MB: `854×480`, `jpegQuality = 58`, `minIntervalMs = 140L` (~7 FPS, faixa 6–8 FPS / 130–170ms),
     *   `throttledIntervalMs = 240L` se `sendDurationMs > 180ms`.
     * - RAM <= 1536 MB (ex.: MXQ 1 GB): `640×360`, `jpegQuality = 52`, `minIntervalMs = 280L` (~3.5 FPS, faixa 3–4 FPS / 250–330ms),
     *   `throttledIntervalMs = 420L` se `sendDurationMs > 180ms`.
     */
    fun resolveWsCaptureProfile(
        ramTotalMb: Long,
        requestedWidth: Int = 854,
        requestedHeight: Int = 480,
        requestedWsMaxFps: Int = 6,
        requestedQuality: Int = 58
    ): RemoteAssistWsCaptureProfile {
        val isLowRam = ramTotalMb in 1L..LOW_RAM_THRESHOLD_MB
        val capW = if (isLowRam) 640 else 854
        val capH = if (isLowRam) 360 else 480
        val capQuality = if (isLowRam) 52 else 58
        val baseMinMs = if (isLowRam) 280L else 140L
        val baseThrottledMs = if (isLowRam) 420L else 240L

        val rawW = (if (requestedWidth > 0) requestedWidth else capW).coerceIn(320, capW)
        val rawH = (if (requestedHeight > 0) requestedHeight else capH).coerceIn(180, capH)
        val evenW = (rawW and 1.inv()).coerceAtLeast(320)
        val evenH = (rawH and 1.inv()).coerceAtLeast(180)
        val quality = (if (requestedQuality > 0) requestedQuality else capQuality).coerceIn(35, capQuality)

        val effectiveMinMs = if (requestedWsMaxFps in 1..5 && !isLowRam) {
            maxOf(baseMinMs, 1_000L / requestedWsMaxFps)
        } else if (requestedWsMaxFps in 1..3 && isLowRam) {
            maxOf(baseMinMs, 1_000L / requestedWsMaxFps)
        } else {
            baseMinMs
        }
        val effectiveThrottledMs = maxOf(baseThrottledMs, effectiveMinMs + 100L)

        return RemoteAssistWsCaptureProfile(
            width = evenW,
            height = evenH,
            jpegQuality = quality,
            minIntervalMs = effectiveMinMs,
            throttledIntervalMs = effectiveThrottledMs
        )
    }

    /**
     * [v5.1.0] Calcula o próximo intervalo entre frames de forma suave e sem oscilações:
     * - No WebSocket: faz throttle para `wsProfile.throttledIntervalMs` quando `sendDurationMs > 180ms`,
     *   e reduz gradualmente de volta a `wsProfile.minIntervalMs` quando a rede estabiliza (`<= 120ms`).
     * - No fallback HTTPS: reduz para `maxOf(httpsBaseIntervalMs, 1_000L)` quando `sendDurationMs > 450ms`.
     */
    fun computeNextAdaptiveIntervalMs(
        transport: RemoteAssistTransportMode,
        sendDurationMs: Long,
        wsProfile: RemoteAssistWsCaptureProfile,
        httpsBaseIntervalMs: Long,
        currentIntervalMs: Long
    ): Long {
        val safeDur = sendDurationMs.coerceAtLeast(0L)
        return when (transport) {
            RemoteAssistTransportMode.HTTPS_FALLBACK -> {
                val safeBase = httpsBaseIntervalMs.coerceAtLeast(333L)
                if (safeDur > 450L) maxOf(safeBase, 1_000L) else safeBase
            }
            RemoteAssistTransportMode.WEBSOCKET -> {
                val minMs = wsProfile.minIntervalMs
                val maxMs = wsProfile.throttledIntervalMs.coerceAtLeast(minMs)
                val clampedCurrent = currentIntervalMs.coerceIn(minMs, maxMs)
                when {
                    safeDur > WS_THROTTLE_SEND_DURATION_MS -> maxMs
                    safeDur <= WS_RECOVERY_SEND_DURATION_MS -> (clampedCurrent - WS_RECOVERY_STEP_MS).coerceAtLeast(minMs)
                    else -> clampedCurrent
                }
            }
        }
    }

    const val WS_THROTTLE_SEND_DURATION_MS: Long = 180L
    const val WS_RECOVERY_SEND_DURATION_MS: Long = 120L
    const val WS_RECOVERY_STEP_MS: Long = 40L

    /**
     * Faz parsing do payload do comando `#22 START_REMOTE_ASSIST`, suportando todos os
     * campos canônicos unificados pelo coordenador (`max_width` com fallback `target_width`,
     * `max_height` com fallback `target_height`, endpoints opcionais etc.).
     */
    fun parseStartCommandPayload(
        payload: JSONObject,
        nowEpochMs: Long
    ): RemoteAssistSessionRequest? {
        val sessionId = payload.optString("session_id", "").trim()
        val sessionToken = payload.optString("session_token", "").trim()
        if (sessionId.isEmpty() || sessionToken.isEmpty()) return null

        val expiresIso = payload.optString("expires_at", "").trim()
        val parsedExpiresMs = WhiteLabelConfigParser.parseIsoEpochMs(expiresIso, 0L)
        val effectiveExpiresMs = if (parsedExpiresMs > 0L) {
            minOf(parsedExpiresMs, nowEpochMs + MAX_TTL_MS)
        } else {
            nowEpochMs + MAX_TTL_MS
        }

        val width = payload.optInt("max_width", payload.optInt("target_width", 854))
        val height = payload.optInt("max_height", payload.optInt("target_height", 480))
        val fps = payload.optInt("max_fps", 2).coerceIn(1, 3)
        val wsMaxFps = payload.optInt("ws_max_fps", 6).coerceIn(1, 10)
        val quality = payload.optInt("jpeg_quality", 58).coerceIn(35, 80)
        val operatorName = payload.optString("operator_name", "").trim()
            .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
            ?: "Suporte Técnico"

        fun cleanEndpoint(key: String): String? {
            if (!payload.has(key) || payload.isNull(key)) return null
            return payload.optString(key, "").trim()
                .takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
        }

        val wsEndpoint = cleanEndpoint("ws_device_endpoint") ?: cleanEndpoint("ws_endpoint")

        return RemoteAssistSessionRequest(
            sessionId = sessionId,
            sessionToken = sessionToken,
            mode = RemoteAssistMode.parse(payload.optString("mode", "VIEW_AND_CONTROL")),
            operatorName = operatorName.take(64),
            expiresAtEpochMs = effectiveExpiresMs,
            maxWidth = width,
            maxHeight = height,
            maxFps = fps,
            jpegQuality = quality,
            consentEndpoint = cleanEndpoint("consent_endpoint"),
            frameEndpoint = cleanEndpoint("frame_endpoint"),
            inputsEndpoint = cleanEndpoint("inputs_endpoint"),
            endedEndpoint = cleanEndpoint("ended_endpoint"),
            wsEndpoint = wsEndpoint,
            wsMaxFps = wsMaxFps
        )
    }

    /**
     * Faz parsing de uma ação de entrada remota, aceitando `KEY`, `TAP`, `SWIPE`,
     * `INPUT_TEXT` e alias `TEXT`, com clamp obrigatório `0..1` nas coordenadas.
     */
    fun parseInputAction(obj: JSONObject, fallbackSeq: Long = 0L): RemoteInputAction? {
        val seq = obj.optLong("seq", fallbackSeq).coerceAtLeast(0L)
        val rawType = obj.optString("type", "").trim().uppercase(Locale.ROOT)
        return when (rawType) {
            "KEY" -> {
                val key = obj.optString("key", "").trim().uppercase(Locale.ROOT)
                if (key.isEmpty()) null else RemoteInputAction.Key(seq = seq, key = key)
            }
            "TAP" -> {
                if (!obj.has("x") || !obj.has("y")) return null
                val x = clampNormalized(obj.optDouble("x", 0.5))
                val y = clampNormalized(obj.optDouble("y", 0.5))
                val dur = obj.optLong("duration_ms", 60L).coerceIn(30L, 1_000L)
                RemoteInputAction.Tap(seq = seq, xNorm = x, yNorm = y, durationMs = dur)
            }
            "SWIPE" -> {
                val x1 = clampNormalized(obj.optDouble("x1", 0.5))
                val y1 = clampNormalized(obj.optDouble("y1", 0.5))
                val x2 = clampNormalized(obj.optDouble("x2", 0.5))
                val y2 = clampNormalized(obj.optDouble("y2", 0.5))
                val dur = obj.optLong("duration_ms", 280L).coerceIn(100L, 1_000L)
                RemoteInputAction.Swipe(seq = seq, x1Norm = x1, y1Norm = y1, x2Norm = x2, y2Norm = y2, durationMs = dur)
            }
            "INPUT_TEXT", "TEXT" -> {
                val text = obj.optString("text", "")
                if (text.isEmpty()) return null
                val bounded = text.take(512)
                val submit = obj.optBoolean("submit", false)
                RemoteInputAction.InputText(seq = seq, text = bounded, submit = submit)
            }
            else -> null
        }
    }

    fun parseInputsResponse(rawJson: String, currentLastSeq: Long): RemoteAssistInputsBatch {
        return try {
            val root = JSONObject(rawJson)
            val data = root.optJSONObject("data") ?: root
            val status = data.optString("status", "ACTIVE").trim().uppercase(Locale.ROOT)
            val arr = data.optJSONArray("inputs")
            var highest = currentLastSeq
            val parsed = buildList {
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        val action = parseInputAction(item, fallbackSeq = highest + 1L) ?: continue
                        if (action.seq > highest) highest = action.seq
                        add(action)
                    }
                }
            }
            RemoteAssistInputsBatch(status = status, inputs = parsed, highestSeq = highest)
        } catch (_: Exception) {
            RemoteAssistInputsBatch(status = "ACTIVE", inputs = emptyList(), highestSeq = currentLastSeq)
        }
    }

    fun hasTimedOut(
        nowMs: Long,
        deadlineMs: Long,
        lastOperatorActivityMs: Long,
        networkDownSinceMs: Long?
    ): String? {
        if (nowMs >= deadlineMs) return "TTL_EXPIRED"
        if (lastOperatorActivityMs > 0L && (nowMs - lastOperatorActivityMs) >= INACTIVITY_TIMEOUT_MS) {
            return "OPERATOR_INACTIVITY_TIMEOUT"
        }
        if (networkDownSinceMs != null && (nowMs - networkDownSinceMs) >= NETWORK_LOSS_TIMEOUT_MS) {
            return "NETWORK_LOST_TIMEOUT"
        }
        return null
    }
}
