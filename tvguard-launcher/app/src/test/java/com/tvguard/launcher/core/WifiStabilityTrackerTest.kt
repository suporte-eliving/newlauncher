package com.tvguard.launcher.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WifiStabilityTrackerTest {

    @Test
    fun detectsPingPongAfterThreeSwitchesWithinWindow() {
        val tracker = WifiStabilityTracker(windowMs = 3_600_000L, unstableThreshold = 3)
        val t0 = 1_000_000L

        assertFalse(tracker.recordObservation("bssid:AA", t0))
        assertFalse(tracker.recordObservation("bssid:AA", t0 + 10_000L)) // mesmo BSSID
        assertTrue(tracker.recordObservation("bssid:BB", t0 + 20_000L))
        assertTrue(tracker.recordObservation("bssid:AA", t0 + 40_000L))
        assertFalse(tracker.isUnstable(t0 + 40_000L))

        assertTrue(tracker.recordObservation("bssid:BB", t0 + 60_000L))
        assertEquals(3, tracker.switchesInWindow(t0 + 60_000L))
        assertTrue(tracker.isUnstable(t0 + 60_000L))
        assertTrue(tracker.buildDiagnosticMessage(t0 + 60_000L).contains("oscilando", ignoreCase = true))
    }

    @Test
    fun prunesOldSwitchesOutsideOneHourWindow() {
        val tracker = WifiStabilityTracker(windowMs = 3_600_000L, unstableThreshold = 3)
        val t0 = 10_000_000L

        tracker.recordObservation("bssid:AA", t0)
        tracker.recordObservation("bssid:BB", t0 + 1_000L)
        tracker.recordObservation("bssid:AA", t0 + 2_000L)
        tracker.recordObservation("bssid:BB", t0 + 3_000L)
        assertTrue(tracker.isUnstable(t0 + 4_000L))

        // Depois de 61 minutos todas as trocas antigas expiram
        val later = t0 + 3_660_000L
        assertEquals(0, tracker.switchesInWindow(later))
        assertFalse(tracker.isUnstable(later))
        assertTrue(tracker.buildDiagnosticMessage(later).contains("Estável"))
    }
}
