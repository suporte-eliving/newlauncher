package com.tvguard.launcher.core

enum class ServerVisualTone {
    ONLINE,
    WARNING,
    ERROR
}

enum class ServerStatusState {
    ONLINE,
    CONNECTING,
    SYNCING_CLOCK,
    WAITING_INTERNET,
    UNAVAILABLE
}

data class ServerStatusSnapshot(
    val state: ServerStatusState,
    val pillLabel: String,
    val tvSubtitleFallback: String,
    val tone: ServerVisualTone,
    val hasWifiPingPong: Boolean
)

data class NetworkEvaluationInput(
    val currentTimeMs: Long,
    val minValidEpochMs: Long = MIN_VALID_EPOCH_2025_MS,
    val hasInternet: Boolean,
    val hasProtectedInterface: Boolean,
    val elapsedSinceStartOrNetChangeMs: Long,
    val connectingGraceMs: Long = DEFAULT_CONNECTING_GRACE_MS,
    val wifiSwitchCountLastHour: Int = 0
) {
    companion object {
        // 2025-01-01T00:00:00Z
        const val MIN_VALID_EPOCH_2025_MS = 1735689600000L
        const val DEFAULT_CONNECTING_GRACE_MS = 20_000L
    }
}

object ServerStatusEngine {

    fun isClockValid(currentTimeMs: Long, minValidEpochMs: Long = NetworkEvaluationInput.MIN_VALID_EPOCH_2025_MS): Boolean {
        return currentTimeMs >= minValidEpochMs
    }

    fun evaluate(input: NetworkEvaluationInput): ServerStatusSnapshot {
        val pingPong = input.wifiSwitchCountLastHour >= WifiStabilityTracker.UNSTABLE_THRESHOLD_PER_HOUR

        if (!isClockValid(input.currentTimeMs, input.minValidEpochMs)) {
            return ServerStatusSnapshot(
                state = ServerStatusState.SYNCING_CLOCK,
                pillLabel = "Sincronizando relógio…",
                tvSubtitleFallback = "Ajustando data e hora",
                tone = ServerVisualTone.WARNING,
                hasWifiPingPong = pingPong
            )
        }

        if (!input.hasInternet) {
            return ServerStatusSnapshot(
                state = ServerStatusState.WAITING_INTERNET,
                pillLabel = "Aguardando internet",
                tvSubtitleFallback = "Verifique o Wi-Fi ou cabo",
                tone = ServerVisualTone.WARNING,
                hasWifiPingPong = pingPong
            )
        }

        if (input.hasProtectedInterface) {
            return ServerStatusSnapshot(
                state = ServerStatusState.ONLINE,
                pillLabel = "Servidor Online",
                tvSubtitleFallback = "Conexão Estável",
                tone = ServerVisualTone.ONLINE,
                hasWifiPingPong = pingPong
            )
        }

        if (input.elapsedSinceStartOrNetChangeMs < input.connectingGraceMs) {
            return ServerStatusSnapshot(
                state = ServerStatusState.CONNECTING,
                pillLabel = "Conectando ao servidor…",
                tvSubtitleFallback = "Preparando conexão",
                tone = ServerVisualTone.WARNING,
                hasWifiPingPong = pingPong
            )
        }

        return ServerStatusSnapshot(
            state = ServerStatusState.UNAVAILABLE,
            pillLabel = "Servidor Indisponível",
            tvSubtitleFallback = "Verifique Status do Servidor",
            tone = ServerVisualTone.ERROR,
            hasWifiPingPong = pingPong
        )
    }
}
