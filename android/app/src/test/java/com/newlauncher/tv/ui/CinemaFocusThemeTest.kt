package com.newlauncher.tv.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CinemaFocusThemeTest {

    @Test
    fun focusHelperDefaultsMatchCinema4kSpec() {
        assertEquals(1.035f, FocusHelper.DEFAULT_FOCUSED_SCALE, 0.0001f)
        assertEquals(180L, FocusHelper.FOCUS_DURATION_MS)
    }

    @Test
    fun parsesValidHexColorsAndRejectsUnsafeInputs() {
        assertEquals(0xFF10B981.toInt(), CinemaFocusColors.parseHexArgb("#10B981"))
        assertEquals(0xCC0C1322.toInt(), CinemaFocusColors.parseHexArgb("#CC0C1322"))
        assertNull(CinemaFocusColors.parseHexArgb(""))
        assertNull(CinemaFocusColors.parseHexArgb("#FFF"))
        assertNull(CinemaFocusColors.parseHexArgb("javascript:alert(1)"))
    }

    @Test
    fun resolvesDynamicFocusAccentRespectingResellerProfileAndLiftingDarkColors() {
        // Prioriza accentColor quando válido e luminoso
        assertEquals(
            0xFF38BDF8.toInt(),
            CinemaFocusColors.resolveFocusAccentArgb("#10B981", "#38BDF8")
        )

        // Faz fallback para primaryColor quando accentColor não está preenchido
        assertEquals(
            0xFFF59E0B.toInt(),
            CinemaFocusColors.resolveFocusAccentArgb("#F59E0B", "")
        )

        // Faz fallback para esmeralda padrão quando ambos são inválidos
        assertEquals(
            CinemaFocusColors.DEFAULT_ACCENT_ARGB,
            CinemaFocusColors.resolveFocusAccentArgb("invalido", null)
        )

        // Cor muito escura recebe elevação suave de luminosidade para foco D-Pad inequívoco
        val darkBlue = 0xFF0A1633.toInt()
        val lifted = CinemaFocusColors.resolveFocusAccentArgb("#0A1633", "")
        assertTrue(
            "Anel de foco derivado de cor muito escura deve ganhar luminosidade visível em TV Obsidian",
            CinemaFocusColors.relativeLuminance(lifted) > CinemaFocusColors.relativeLuminance(darkBlue) + 0.25
        )
    }

    @Test
    fun alphaAndBlendHelpersClampCorrectly() {
        val color = 0xFF10B981.toInt()
        assertEquals(0x8010B981.toInt(), CinemaFocusColors.withAlpha(color, 128))
        assertEquals(0x0010B981, CinemaFocusColors.withAlpha(color, -20))
        assertEquals(0xFF10B981.toInt(), CinemaFocusColors.withAlpha(color, 999))

        val halfWhite = CinemaFocusColors.blendRgb(0xFF000000.toInt(), 0xFFFFFFFF.toInt(), 0.5f)
        val r = (halfWhite ushr 16) and 0xFF
        val g = (halfWhite ushr 8) and 0xFF
        val b = halfWhite and 0xFF
        assertTrue(r in 127..128 && g in 127..128 && b in 127..128)
    }
}
