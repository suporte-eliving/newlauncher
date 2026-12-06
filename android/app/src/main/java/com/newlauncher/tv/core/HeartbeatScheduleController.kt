package com.newlauncher.tv.core

/**
 * Controlador puro (JVM/Android) do intervalo adaptativo de heartbeat (v4.4.0):
 * - Operação normal: `60s` (`60_000L`).
 * - Modo Suporte Rápido (Fast-Poll): quando o backend devolve `recommended_heartbeat_interval_seconds`
 *   entre `5` e `59` (ex.: `5s` ao abrir o Raio-X da TV), acelera o heartbeat por no máximo
 *   **2 minutos (`120_000L`)**, voltando automaticamente para `60s` após expiração ou quando o
 *   backend devolver `>= 60`.
 */
class HeartbeatScheduleController(
    private val normalIntervalSeconds: Int = DEFAULT_INTERVAL_SECONDS,
    private val maxFastPollDurationMs: Long = FAST_POLL_MAX_DURATION_MS
) {
    private val lock = Any()
    private var fastPollIntervalMs: Long? = null
    private var fastPollExpiresAtEpochMs: Long = 0L
    private var lastHeartbeatSentEpochMs: Long = 0L

    fun onServerRecommendedInterval(
        recommendedSeconds: Int?,
        nowEpochMs: Long
    ): Long {
        synchronized(lock) {
            if (recommendedSeconds == null || recommendedSeconds <= 0) {
                return currentIntervalMsLocked(nowEpochMs)
            }
            if (recommendedSeconds in FAST_POLL_MIN_SECONDS until normalIntervalSeconds) {
                fastPollIntervalMs = recommendedSeconds.toLong() * 1_000L
                fastPollExpiresAtEpochMs = nowEpochMs + maxFastPollDurationMs
            } else if (recommendedSeconds >= normalIntervalSeconds) {
                fastPollIntervalMs = null
                fastPollExpiresAtEpochMs = 0L
            }
            return currentIntervalMsLocked(nowEpochMs)
        }
    }

    /**
     * [v5.1.0] Ativa Fast-Poll local (ex.: pedido SOS "Preciso de Ajuda" na TV — 5s por 300s),
     * sem alterar `maxFastPollDurationMs = 120_000L` usado por `onServerRecommendedInterval`.
     */
    fun activateLocalFastPoll(
        intervalSeconds: Int = FAST_POLL_MIN_SECONDS,
        durationMs: Long = SOS_FAST_POLL_DURATION_MS,
        nowEpochMs: Long = System.currentTimeMillis()
    ): Long {
        synchronized(lock) {
            val upperSec = (normalIntervalSeconds - 1).coerceAtLeast(FAST_POLL_MIN_SECONDS)
            val clampedSec = intervalSeconds.coerceIn(FAST_POLL_MIN_SECONDS, upperSec)
            val clampedDuration = durationMs.coerceIn(10_000L, 600_000L)
            fastPollIntervalMs = clampedSec.toLong() * 1_000L
            val targetExpiry = nowEpochMs + clampedDuration
            if (targetExpiry > fastPollExpiresAtEpochMs) {
                fastPollExpiresAtEpochMs = targetExpiry
            }
            return currentIntervalMsLocked(nowEpochMs)
        }
    }

    fun isFastPollActive(nowEpochMs: Long): Boolean {
        synchronized(lock) {
            val active = fastPollIntervalMs != null && nowEpochMs < fastPollExpiresAtEpochMs
            if (!active && fastPollIntervalMs != null) {
                fastPollIntervalMs = null
                fastPollExpiresAtEpochMs = 0L
            }
            return active
        }
    }

    fun currentIntervalMs(nowEpochMs: Long): Long {
        synchronized(lock) {
            return currentIntervalMsLocked(nowEpochMs)
        }
    }

    fun shouldSendHeartbeatNow(
        nowEpochMs: Long,
        force: Boolean = false
    ): Boolean {
        synchronized(lock) {
            if (force || lastHeartbeatSentEpochMs <= 0L) return true
            val interval = currentIntervalMsLocked(nowEpochMs)
            val minSpacingMs = (interval - JITTER_ALLOWANCE_MS).coerceAtLeast(MIN_SPACING_FLOOR_MS)
            return (nowEpochMs - lastHeartbeatSentEpochMs) >= minSpacingMs
        }
    }

    fun markHeartbeatDispatched(nowEpochMs: Long) {
        synchronized(lock) {
            lastHeartbeatSentEpochMs = nowEpochMs
        }
    }

    private fun currentIntervalMsLocked(nowEpochMs: Long): Long {
        val fp = fastPollIntervalMs
        if (fp != null) {
            if (nowEpochMs < fastPollExpiresAtEpochMs) {
                return fp
            }
            fastPollIntervalMs = null
            fastPollExpiresAtEpochMs = 0L
        }
        return normalIntervalSeconds.toLong() * 1_000L
    }

    companion object {
        const val DEFAULT_INTERVAL_SECONDS: Int = 60
        const val FAST_POLL_MIN_SECONDS: Int = 5
        const val FAST_POLL_MAX_DURATION_MS: Long = 120_000L
        const val SOS_FAST_POLL_DURATION_MS: Long = 300_000L
        private const val JITTER_ALLOWANCE_MS: Long = 1_000L
        private const val MIN_SPACING_FLOOR_MS: Long = 2_000L
    }
}
