package com.newlauncher.tv.shield

import java.util.ArrayDeque
import java.util.Locale

enum class SelfHealActionType {
    NONE,
    CLEAR_APP_CACHE_ONLY
}

data class SelfHealDecision(
    val action: SelfHealActionType,
    val packageName: String = "",
    val reason: String = "",
    val rapidExitCountInWindow: Int = 0
)

/**
 * Watchdog determinístico de Auto-Cura contra Crash Loop do App de TV (100% puro JVM).
 *
 * REGRA P0 INVIOLÁVEL:
 * - A ÚNICA ação de cura permitida é `CLEAR_APP_CACHE_ONLY` (JAMAIS limpar dados/login do app de TV!).
 * - Dispara quando há 3 saídas abruptas (`< 8s`, não iniciadas pelo botão Voltar e fora de consentimento VPN)
 *   em uma janela deslizante de 90 segundos, OU 2 ocorrências com diálogo de crash do Android detectado
 *   pela Acessibilidade (`"parou"`, `"keeps stopping"`, `"se detuvo"`).
 * - Respeita cooldown rígido de 10 minutos entre auto-curas para o mesmo pacote.
 */
class TvAppSelfHealWatchdog(
    private val windowMs: Long = DEFAULT_WINDOW_MS,
    private val rapidExitThresholdMs: Long = DEFAULT_RAPID_EXIT_THRESHOLD_MS,
    private val rapidExitCountThreshold: Int = DEFAULT_RAPID_EXIT_COUNT,
    private val crashDialogCountThreshold: Int = DEFAULT_CRASH_DIALOG_COUNT,
    private val cooldownMs: Long = DEFAULT_COOLDOWN_MS
) {
    private val lock = Any()
    private var lastLaunchedPackage: String? = null
    private var lastLaunchedAtMs: Long = 0L
    private val rapidExitTimestamps = ArrayDeque<Long>()
    private val crashDialogTimestamps = ArrayDeque<Long>()
    private val crashRestarts24h = ArrayDeque<Long>()
    private var lastSelfHealAtMs: Long = 0L
    private var lastSelfHealPkg: String = ""
    private var totalSelfHealTriggered: Int = 0

    fun onTvAppLaunched(packageName: String, nowMs: Long) {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return
        synchronized(lock) {
            if (!pkg.equals(lastLaunchedPackage, ignoreCase = true)) {
                rapidExitTimestamps.clear()
                crashDialogTimestamps.clear()
            }
            lastLaunchedPackage = pkg
            lastLaunchedAtMs = nowMs
        }
    }

    fun onReturnedToLauncher(
        nowMs: Long,
        userInitiatedBack: Boolean = false,
        vpnConsentInFlight: Boolean = false
    ): SelfHealDecision {
        synchronized(lock) {
            val pkg = lastLaunchedPackage ?: return SelfHealDecision(SelfHealActionType.NONE, reason = "NO_TV_LAUNCH")
            val launchedAt = lastLaunchedAtMs
            lastLaunchedAtMs = 0L

            if (launchedAt <= 0L || userInitiatedBack || vpnConsentInFlight) {
                return SelfHealDecision(SelfHealActionType.NONE, packageName = pkg, reason = "NORMAL_OR_IGNORED_RETURN")
            }

            val elapsed = nowMs - launchedAt
            if (elapsed < 0L || elapsed >= rapidExitThresholdMs) {
                return SelfHealDecision(SelfHealActionType.NONE, packageName = pkg, reason = "SESSION_LONGER_THAN_THRESHOLD")
            }

            pruneOlderThanLocked(rapidExitTimestamps, nowMs - windowMs)
            rapidExitTimestamps.addLast(nowMs)

            pruneOlderThanLocked(crashRestarts24h, nowMs - TWENTY_FOUR_HOURS_MS)
            crashRestarts24h.addLast(nowMs)

            if (rapidExitTimestamps.size >= rapidExitCountThreshold) {
                return tryTriggerSelfHealLocked(
                    pkg = pkg,
                    nowMs = nowMs,
                    reason = "RAPID_EXIT_CRASH_LOOP_${rapidExitTimestamps.size}X"
                )
            }

            return SelfHealDecision(
                action = SelfHealActionType.NONE,
                packageName = pkg,
                reason = "RAPID_EXIT_RECORDED",
                rapidExitCountInWindow = rapidExitTimestamps.size
            )
        }
    }

    fun onCrashDialogDetected(packageName: String, nowMs: Long): SelfHealDecision {
        val pkg = packageName.trim().ifEmpty { lastLaunchedPackage.orEmpty() }
        if (pkg.isEmpty()) return SelfHealDecision(SelfHealActionType.NONE, reason = "NO_TARGET_PKG")
        synchronized(lock) {
            pruneOlderThanLocked(crashDialogTimestamps, nowMs - windowMs)
            crashDialogTimestamps.addLast(nowMs)

            pruneOlderThanLocked(crashRestarts24h, nowMs - TWENTY_FOUR_HOURS_MS)
            crashRestarts24h.addLast(nowMs)

            if (crashDialogTimestamps.size >= crashDialogCountThreshold) {
                return tryTriggerSelfHealLocked(
                    pkg = pkg,
                    nowMs = nowMs,
                    reason = "SYSTEM_CRASH_DIALOG_${crashDialogTimestamps.size}X"
                )
            }

            return SelfHealDecision(
                action = SelfHealActionType.NONE,
                packageName = pkg,
                reason = "CRASH_DIALOG_RECORDED",
                rapidExitCountInWindow = crashDialogTimestamps.size
            )
        }
    }

    fun crashRestartsLast24h(nowMs: Long = System.currentTimeMillis()): Int {
        synchronized(lock) {
            pruneOlderThanLocked(crashRestarts24h, nowMs - TWENTY_FOUR_HOURS_MS)
            return crashRestarts24h.size
        }
    }

    fun totalSelfHealTriggers(): Int = synchronized(lock) { totalSelfHealTriggered }

    private fun tryTriggerSelfHealLocked(pkg: String, nowMs: Long, reason: String): SelfHealDecision {
        val inCooldown = lastSelfHealAtMs > 0L &&
            pkg.equals(lastSelfHealPkg, ignoreCase = true) &&
            (nowMs - lastSelfHealAtMs) < cooldownMs
        if (inCooldown) {
            return SelfHealDecision(
                action = SelfHealActionType.NONE,
                packageName = pkg,
                reason = "SELF_HEAL_COOLDOWN_ACTIVE",
                rapidExitCountInWindow = rapidExitTimestamps.size
            )
        }

        lastSelfHealAtMs = nowMs
        lastSelfHealPkg = pkg
        totalSelfHealTriggered += 1
        val count = maxOf(rapidExitTimestamps.size, crashDialogTimestamps.size)
        rapidExitTimestamps.clear()
        crashDialogTimestamps.clear()
        return SelfHealDecision(
            action = SelfHealActionType.CLEAR_APP_CACHE_ONLY,
            packageName = pkg,
            reason = reason,
            rapidExitCountInWindow = count
        )
    }

    private fun pruneOlderThanLocked(deque: ArrayDeque<Long>, cutoffMs: Long) {
        while (deque.isNotEmpty() && deque.first() < cutoffMs) {
            deque.removeFirst()
        }
    }

    companion object {
        const val DEFAULT_WINDOW_MS: Long = 90_000L
        const val DEFAULT_RAPID_EXIT_THRESHOLD_MS: Long = 8_000L
        const val DEFAULT_RAPID_EXIT_COUNT: Int = 3
        const val DEFAULT_CRASH_DIALOG_COUNT: Int = 2
        const val DEFAULT_COOLDOWN_MS: Long = 10L * 60L * 1000L
        private const val TWENTY_FOUR_HOURS_MS: Long = 24L * 60L * 60L * 1000L

        private val CRASH_DIALOG_KEYWORDS = listOf(
            "parou",
            "continua parando",
            "nao esta respondendo",
            "keeps stopping",
            "has stopped",
            "isn't responding",
            "se detuvo",
            "sigue fallando",
            "no responde"
        )

        fun isSystemCrashDialogText(windowPackage: String?, normalizedTexts: Collection<String>): Boolean {
            val pkg = windowPackage?.trim()?.lowercase(Locale.ROOT).orEmpty()
            if (pkg != "android" && pkg != "com.android.systemui") return false
            return normalizedTexts.any { txt ->
                CRASH_DIALOG_KEYWORDS.any { kw -> txt.contains(kw) }
            }
        }
    }
}
