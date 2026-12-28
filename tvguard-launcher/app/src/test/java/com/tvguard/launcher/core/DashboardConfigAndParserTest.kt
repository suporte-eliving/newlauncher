package com.tvguard.launcher.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DashboardConfigAndParserTest {

    @Test
    fun defaultConfigMatchesTvGuardSpecification() {
        val cfg = DashboardConfig()
        assertEquals("TVGuard", cfg.brandName)
        assertEquals("com.global.unitviptv", cfg.tvPackage)
        assertEquals("TV", cfg.tvTitle)
        assertEquals("Conexão Estável", cfg.tvSubtitle)
        assertEquals("OFERTA ESPECIAL", cfg.adTag)
        assertEquals("INDIQUE E GANHE", cfg.adTitle)
        assertTrue(cfg.includeDefaultYoutube)
        assertTrue(cfg.frontAppPackages.isEmpty())
    }

    @Test
    fun mergeRemoteJsonSupportsFlatAndUiConfigSchemas() {
        val base = DashboardConfig()
        val remoteJson = """
            {
              "support_contact": "(11) 98765-4321",
              "ui_config": {
                "brand_name": "MinhaTV",
                "tv_target_package": "com.example.iptv",
                "tv_card_title": "AO VIVO",
                "tv_card_image_url": "https://cdn.exemplo.com/tv.jpg",
                "front_apps": ["com.netflix.ninja", "com.amazon.amazonvideo.livingroom"],
                "promo_slides": [
                  {
                    "badge": "PROMOÇÃO",
                    "title": "PLANO ANUAL",
                    "desc": "Economize 2 meses",
                    "image_url": "https://cdn.exemplo.com/promo.jpg",
                    "target_package": "com.example.bonus"
                  }
                ]
              }
            }
        """.trimIndent()

        val merged = ConfigParser.mergeRemoteJson(base, remoteJson)
        assertEquals("MinhaTV", merged.brandName)
        assertEquals("com.example.iptv", merged.tvPackage)
        assertEquals("AO VIVO", merged.tvTitle)
        assertEquals("https://cdn.exemplo.com/tv.jpg", merged.tvImageUrl)
        assertEquals("PROMOÇÃO", merged.adTag)
        assertEquals("PLANO ANUAL", merged.adTitle)
        assertEquals("Economize 2 meses", merged.adSubtitle)
        assertEquals("https://cdn.exemplo.com/promo.jpg", merged.adImageUrl)
        assertEquals("com.example.bonus", merged.adTargetPackage)
        assertEquals("(11) 98765-4321", merged.supportContact)
        assertEquals(listOf("com.netflix.ninja", "com.amazon.amazonvideo.livingroom"), merged.frontAppPackages)
    }

    @Test
    fun unsafeUrlsAreRejectedDuringMerge() {
        val base = DashboardConfig(tvImageUrl = "https://safe.example/orig.png")
        val maliciousJson = """
            {
              "tv_image_url": "http://inseguro.example/hack.jpg",
              "ad_image_url": "javascript:alert(1)"
            }
        """.trimIndent()

        val merged = ConfigParser.mergeRemoteJson(base, maliciousJson)
        assertEquals("https://safe.example/orig.png", merged.tvImageUrl)
        assertEquals("", merged.adImageUrl)
        assertFalse(ConfigParser.isSafeRemoteUrl("http://sem-tls.com/config.json"))
        assertTrue(ConfigParser.isSafeRemoteUrl("https://seguro.com/config.json"))
        assertTrue(ConfigParser.isSafeImageSource("/sdcard/banner.png"))
    }
}
