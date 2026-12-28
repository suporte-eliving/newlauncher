package com.tvguard.launcher.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerStatusEngineTest {

    private val validEpoch2026 = 1795737600000L // Nov 2026
    private val oldEpoch2015 = 1420070400000L   // Jan 2015

    @Test
    fun clockBefore2025_returnsSyncingClock() {
        val snap = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = oldEpoch2015,
                hasInternet = true,
                hasProtectedInterface = true,
                elapsedSinceStartOrNetChangeMs = 60_000L
            )
        )
        assertEquals(ServerStatusState.SYNCING_CLOCK, snap.state)
        assertEquals(ServerVisualTone.WARNING, snap.tone)
        assertTrue(snap.pillLabel.contains("relógio", ignoreCase = true))
    }

    @Test
    fun noInternet_returnsWaitingInternet() {
        val snap = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = validEpoch2026,
                hasInternet = false,
                hasProtectedInterface = false,
                elapsedSinceStartOrNetChangeMs = 60_000L
            )
        )
        assertEquals(ServerStatusState.WAITING_INTERNET, snap.state)
        assertEquals(ServerVisualTone.WARNING, snap.tone)
        assertEquals("Aguardando internet", snap.pillLabel)
    }

    @Test
    fun internetAndProtectedInterface_returnsOnline() {
        val snap = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = validEpoch2026,
                hasInternet = true,
                hasProtectedInterface = true,
                elapsedSinceStartOrNetChangeMs = 1_000L
            )
        )
        assertEquals(ServerStatusState.ONLINE, snap.state)
        assertEquals(ServerVisualTone.ONLINE, snap.tone)
        assertEquals("Servidor Online", snap.pillLabel)
        assertFalse(snap.pillLabel.contains("VPN", ignoreCase = true))
    }

    @Test
    fun internetWithoutTunnelWithinGracePeriod_returnsConnecting() {
        val snap = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = validEpoch2026,
                hasInternet = true,
                hasProtectedInterface = false,
                elapsedSinceStartOrNetChangeMs = 5_000L,
                connectingGraceMs = 20_000L
            )
        )
        assertEquals(ServerStatusState.CONNECTING, snap.state)
        assertEquals(ServerVisualTone.WARNING, snap.tone)
        assertTrue(snap.pillLabel.contains("Conectando"))
    }

    @Test
    fun internetWithoutTunnelPastGracePeriod_returnsUnavailable() {
        val snap = ServerStatusEngine.evaluate(
            NetworkEvaluationInput(
                currentTimeMs = validEpoch2026,
                hasInternet = true,
                hasProtectedInterface = false,
                elapsedSinceStartOrNetChangeMs = 25_000L,
                connectingGraceMs = 20_000L,
                wifiSwitchCountLastHour = 4
            )
        )
        assertEquals(ServerStatusState.UNAVAILABLE, snap.state)
        assertEquals(ServerVisualTone.ERROR, snap.tone)
        assertEquals("Servidor Indisponível", snap.pillLabel)
        assertTrue(snap.hasWifiPingPong)
    }
}
