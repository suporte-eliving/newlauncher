package com.newlauncher.smartvpn.engine

import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry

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
    val idleTrafficShutdownMs: Long = 180_000L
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
