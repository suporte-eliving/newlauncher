package com.tvguard.launcher.core

/**
 * Monitora trocas de rede/BSSID em janela deslizante (padrão 1 hora)
 * para detectar ping-pong de Wi-Fi 2.4GHz/5GHz em TV Boxes MXQ.
 */
class WifiStabilityTracker(
    private val windowMs: Long = DEFAULT_WINDOW_MS,
    private val unstableThreshold: Int = UNSTABLE_THRESHOLD_PER_HOUR
) {
    private val switchTimestamps = ArrayDeque<Long>()
    private var lastNetworkKey: String? = null

    @Synchronized
    fun recordObservation(networkKey: String?, nowMs: Long): Boolean {
        prune(nowMs)
        val normalized = networkKey?.trim().orEmpty()
        if (normalized.isEmpty()) {
            return false
        }
        val previous = lastNetworkKey
        lastNetworkKey = normalized
        if (previous != null && previous != normalized) {
            switchTimestamps.addLast(nowMs)
            return true
        }
        return false
    }

    @Synchronized
    fun switchesInWindow(nowMs: Long): Int {
        prune(nowMs)
        return switchTimestamps.size
    }

    @Synchronized
    fun isUnstable(nowMs: Long): Boolean {
        return switchesInWindow(nowMs) >= unstableThreshold
    }

    @Synchronized
    fun buildDiagnosticMessage(nowMs: Long): String {
        val count = switchesInWindow(nowMs)
        return if (count >= unstableThreshold) {
            "Wi-Fi oscilando ($count trocas na última hora) — esqueça redes duplicadas (2.4G/5G) ou use cabo"
        } else {
            "Estável ($count trocas na última hora)"
        }
    }

    private fun prune(nowMs: Long) {
        val cutoff = nowMs - windowMs
        while (switchTimestamps.isNotEmpty() && switchTimestamps.first() < cutoff) {
            switchTimestamps.removeFirst()
        }
    }

    companion object {
        const val DEFAULT_WINDOW_MS = 60L * 60L * 1000L // 1 hora
        const val UNSTABLE_THRESHOLD_PER_HOUR = 3
    }
}
