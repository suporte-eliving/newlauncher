package com.newlauncher.smartvpn.engine

import android.os.SystemClock
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicReference

/**
 * Parâmetros operacionais do Smart Connection Engine (debounce, histerese, backoff,
 * cache de diagnóstico, proteção anti-loop e desativação automática segura).
 */
data class SmartConnectionConfig(
    val debounceMs: Long = 1_500L,
    val hysteresisFailureThreshold: Int = 2,
    val hysteresisRecoveryThreshold: Int = 2,
    val initialBackoffMs: Long = 3_000L,
    val maxBackoffMs: Long = 60_000L,
    val backoffMultiplier: Double = 2.0,
    val maxReconnectAttempts: Int = 3,
    val probeCacheTtlMs: Long = 5_000L,
    val directRecoveryCheckIntervalMs: Long = 60_000L,
    val inactivityShutdownMs: Long = 300_000L,
    val antiLoopWindowMs: Long = 120_000L,
    val maxActivationsPerWindow: Int = 3,
    val maxDirectRecoveryCheckIntervalMs: Long = 900_000L,
    val idleTrafficThresholdBytesPerSec: Long = 40_960L,
    val idleTrafficShutdownMs: Long = 180_000L,
    val manualIdleTrafficThresholdBytesPerSec: Long = 5_120L,
    val manualIdleTrafficShutdownMs: Long = 600_000L,
    val persistentFixedMode: Boolean = false
)

/**
 * Relógio injetável para execução determinística em testes unitários sem espera real.
 */
interface ClockProvider {
    fun nowEpochMs(): Long
}

object SystemClockProvider : ClockProvider {
    override fun nowEpochMs(): Long = System.currentTimeMillis()
}

/**
 * Relógio monotônico sincronizado com o servidor ([P0-6]), imune a TV Boxes sem bateria CMOS
 * cujo RTC reinicia para 1970/2015 ou fica adiantado/atrasado ao perder energia.
 *
 * Calcula `serverEpochMs + (elapsedRealtime - syncedElapsedMs)` a partir da última sincronização
 * recebida do backend (ou do timestamp persistido em disco >= [minValidEpochMs]), com fallback
 * seguro ao relógio de parede do sistema enquanto não houver âncora sincronizada.
 */
class ServerSyncedClockProvider(
    private val elapsedRealtimeProvider: () -> Long = defaultElapsedRealtimeProvider(),
    persistedServerEpochMs: Long = 0L,
    private val minValidEpochMs: Long = DEFAULT_MIN_VALID_EPOCH_MS,
    private val systemWallClockProvider: () -> Long = { System.currentTimeMillis() },
    private val onServerTimeSynced: ((Long) -> Unit)? = null
) : ClockProvider {

    private data class SyncAnchor(
        val serverEpochMs: Long,
        val syncedElapsedMs: Long,
        val authoritative: Boolean
    )

    private val anchorRef = AtomicReference<SyncAnchor?>(
        if (persistedServerEpochMs >= minValidEpochMs) {
            SyncAnchor(
                serverEpochMs = persistedServerEpochMs,
                syncedElapsedMs = safeElapsedRealtime(),
                authoritative = false
            )
        } else {
            null
        }
    )

    /** `true` quando já houve ao menos uma sincronização online bem-sucedida neste ciclo de processo. */
    val isSyncedWithServer: Boolean
        get() = anchorRef.get()?.authoritative == true

    /** Último epoch de servidor conhecido (online ou persistido), ou `0L` se ainda não sincronizado. */
    val lastKnownServerEpochMs: Long
        get() = anchorRef.get()?.serverEpochMs ?: 0L

    /** Indica se o relógio de parede da TV Box parece inválido (ex.: 1970/2015 sem CMOS). */
    fun isDeviceWallClockInvalid(): Boolean = systemWallClockProvider() < minValidEpochMs

    /**
     * Atualiza a âncora temporal com o epoch UTC informado pelo backend (`/enroll`, `/device/config`,
     * `/heartbeat` ou cabeçalho HTTP `Date`). Ignora valores abaixo de [minValidEpochMs].
     */
    fun syncWithServerTime(serverEpochMs: Long): Boolean {
        if (serverEpochMs < minValidEpochMs) {
            return false
        }
        val elapsedNow = safeElapsedRealtime()
        anchorRef.set(
            SyncAnchor(
                serverEpochMs = serverEpochMs,
                syncedElapsedMs = elapsedNow,
                authoritative = true
            )
        )
        runCatching { onServerTimeSynced?.invoke(serverEpochMs) }
        return true
    }

    /**
     * Conveniência para sincronizar a partir de um cabeçalho HTTP `Date` (RFC 1123).
     */
    fun syncFromHttpDateHeader(httpDateHeader: String?): Boolean {
        if (httpDateHeader.isNullOrBlank()) return false
        val parsedMs = parseHttpDateToEpochMs(httpDateHeader) ?: return false
        return syncWithServerTime(parsedMs)
    }

    override fun nowEpochMs(): Long {
        val anchor = anchorRef.get()
        if (anchor != null) {
            val deltaMs = (safeElapsedRealtime() - anchor.syncedElapsedMs).coerceAtLeast(0L)
            return anchor.serverEpochMs + deltaMs
        }
        return systemWallClockProvider()
    }

    private fun safeElapsedRealtime(): Long {
        return runCatching { elapsedRealtimeProvider() }.getOrElse { System.nanoTime() / 1_000_000L }
    }

    companion object {
        /** 2025-01-01T00:00:00Z — espelha BuildConfig.MIN_VALID_EPOCH_MS no módulo :app. */
        const val DEFAULT_MIN_VALID_EPOCH_MS: Long = 1_735_689_600_000L

        private fun defaultElapsedRealtimeProvider(): () -> Long = {
            val rt = runCatching { SystemClock.elapsedRealtime() }.getOrDefault(0L)
            if (rt > 0L) rt else (System.nanoTime() / 1_000_000L)
        }

        internal fun parseHttpDateToEpochMs(httpDateHeader: String): Long? {
            val trimmed = httpDateHeader.trim()
            if (trimmed.isEmpty()) return null
            val patterns = listOf(
                "EEE, dd MMM yyyy HH:mm:ss zzz",
                "EEEE, dd-MMM-yy HH:mm:ss zzz",
                "EEE MMM d HH:mm:ss yyyy"
            )
            for (pattern in patterns) {
                val parsed = runCatching {
                    SimpleDateFormat(pattern, Locale.US).apply {
                        timeZone = TimeZone.getTimeZone("GMT")
                    }.parse(trimmed)?.time
                }.getOrNull()
                if (parsed != null && parsed > 0L) {
                    return parsed
                }
            }
            return null
        }
    }
}

/**
 * Ponte entre o Smart Connection Engine e o backend REST (`/api/v1/device/...`).
 */
interface VpnSessionCoordinator {
    fun requestVpnPeerSession(
        selectedServer: VpnServerProfile,
        targetPackages: Set<String>
    ): VpnPeerConfig?

    fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry)
    fun reportConnectivityEvent(event: ConnectivityEvent)
    fun reportSecurityEvent(event: SecurityAuditEvent)
}
