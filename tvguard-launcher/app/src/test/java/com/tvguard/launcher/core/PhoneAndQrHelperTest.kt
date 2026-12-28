package com.tvguard.launcher.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneAndQrHelperTest {

    @Test
    fun formatsBrazilianPhoneNumbersAndBuildsWhatsAppUrls() {
        assertEquals("(11) 98765-4321", PhoneAndQrHelper.formatBrazilianPhone("11987654321"))
        assertEquals("(11) 98765-4321", PhoneAndQrHelper.formatBrazilianPhone("+55 11 98765-4321"))
        assertEquals("(21) 3344-5566", PhoneAndQrHelper.formatBrazilianPhone("2133445566"))

        assertEquals("https://wa.me/5511987654321", PhoneAndQrHelper.buildWhatsAppUrl("(11) 98765-4321"))
        assertEquals("https://wa.me/5511987654321", PhoneAndQrHelper.buildWhatsAppUrl("5511987654321"))
        assertEquals("https://exemplo.com/suporte", PhoneAndQrHelper.buildWhatsAppUrl("https://exemplo.com/suporte"))
        assertNull(PhoneAndQrHelper.buildWhatsAppUrl("fale com o tecnico"))
    }

    @Test
    fun miniQrEncoderGeneratesValidFinderPatternsAndExpectedDimensions() {
        val m1 = MiniQrEncoder.encode("TVGuard") // <= 17 bytes -> V1 (21x21)
        assertEquals(21, m1.size)
        assertEquals(21, m1[0].size)

        val m2 = MiniQrEncoder.encode("https://wa.me/5511987654321") // 27 bytes -> V2 (25x25)
        assertEquals(25, m2.size)
        assertEquals(25, m2[0].size)

        // Verifica Finder Pattern superior esquerdo (7x7: borda escura, anel branco, miolo 3x3 escuro)
        assertTrue(m2[0][0])
        assertTrue(m2[0][6])
        assertFalse(m2[1][1])
        assertTrue(m2[3][3])
        // Separador branco na linha 7 col 0..7
        assertFalse(m2[7][0])
        // Dark module oficial em (4*2 + 9, 8) = (17, 8)
        assertTrue(m2[17][8])
    }
}
