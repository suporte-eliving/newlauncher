package com.newlauncher.tv

import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.tv.core.BannerPresentationPolicy
import com.newlauncher.tv.core.CarouselSlide
import com.newlauncher.tv.core.CarouselSlideType
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.LauncherCopyDeduplicator
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Valida liberdade total dos Banners 1..6 e Modo Somente Imagem (v4.3.0):
 * - Suporte a até 6 slides em `carousel_slides` com `image_url` individual e `show_text = false`;
 * - Preservação explícita de textos vazios (`""`) em `badge`, `title`, `subtitle`, `banner_title` e `banner_subtitle`;
 * - Suporte a `show_hero_text = false` e `hero_banners` + roundtrip offline JSON;
 * - Scrim limpo (`0f` nos banners laterais somente imagem e `0.22f` no Hero somente imagem) preservando WCAG AA quando há texto/QR;
 * - Retrocompatibilidade 100% com payloads legados sem `show_text` / `show_hero_text`.
 */
class BannersFreedomV43Test {

    private val validRealPixBrcode =
        "00020126580014BR.GOV.BCB.PIX0136123e4567-e89b-12d3-a456-426614174000520400005303986540535.005802BR5920MINHA REVENDA TV VIP6009SAO PAULO62220518NL43PIXTXID00000016304ABCD"

    @Test
    fun parsesUpToSixImageOnlyCarouselBannersWithoutInventingTextAndRoundTripsCache() {
        val rawJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-banners-6",
                "launcher_profile": {
                  "id": "wl-banners",
                  "display_brand": "CinemaPlay",
                  "tv_app_package": "com.global.unitviptv"
                },
                "carousel_slides": [
                  { "id": "b1", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-1", "duration_sec": 6, "enabled": true },
                  { "id": "b2", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-2", "duration_sec": 6, "enabled": true },
                  { "id": "b3", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-3", "duration_sec": 6, "enabled": true },
                  { "id": "b4", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-4", "duration_sec": 6, "enabled": true },
                  { "id": "b5", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-5", "duration_sec": 6, "enabled": true },
                  { "id": "b6", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-6", "duration_sec": 6, "enabled": true },
                  { "id": "b7-overflow", "type": "BANNER", "badge": "", "title": "", "subtitle": "", "show_text": false, "image_url": "/api/v1/files/banner-7", "duration_sec": 6, "enabled": true }
                ]
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = rawJson,
            serverBaseUrl = "https://nossacidade.site"
        )

        // Limite elevado de 5 para 6 slides!
        assertEquals(6, bundle.commercialV3.carouselSlides.size)
        for (i in 0 until 6) {
            val s = bundle.commercialV3.carouselSlides[i]
            assertEquals("b${i + 1}", s.id)
            assertEquals(CarouselSlideType.BANNER, s.type)
            assertFalse("Slide b${i + 1} deve preservar showText=false", s.showText)
            assertEquals("", s.badge)
            assertEquals("", s.title)
            assertEquals("", s.subtitle)
            assertEquals("https://nossacidade.site/api/v1/files/banner-${i + 1}", s.imageUrl)
        }

        // buildEffectiveCarouselSlides NÃO descarta nem inventa texto ("DESTAQUE" ou displayBrand)!
        val effective = CommercialV3Parser.buildEffectiveCarouselSlides(bundle.commercialV3, bundle.profile)
        assertEquals(6, effective.size)
        for (i in 0 until 6) {
            assertEquals("b${i + 1}", effective[i].id)
            assertFalse(effective[i].showText)
            assertEquals("", effective[i].badge)
            assertEquals("", effective[i].title)
            assertEquals("", effective[i].subtitle)
            assertEquals("https://nossacidade.site/api/v1/files/banner-${i + 1}", effective[i].imageUrl)
        }

        // Roundtrip offline JSON preserva show_text=false e strings vazias!
        val cachedJson = bundle.commercialV3.toJsonString()
        val cached = CommercialV3Parser.fromCacheJson(cachedJson)
        assertEquals(6, cached.carouselSlides.size)
        for (i in 0 until 6) {
            assertFalse(cached.carouselSlides[i].showText)
            assertEquals("", cached.carouselSlides[i].badge)
            assertEquals("", cached.carouselSlides[i].title)
            assertEquals("", cached.carouselSlides[i].subtitle)
            assertEquals("https://nossacidade.site/api/v1/files/banner-${i + 1}", cached.carouselSlides[i].imageUrl)
        }
    }

    @Test
    fun respectsExplicitEmptyBadgeAndTextsEvenWhenShowTextIsTrueWithImage() {
        val rawJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-empty-badge",
                "launcher_profile": {
                  "id": "wl-1",
                  "display_brand": "StarTV"
                },
                "carousel_slides": [
                  {
                    "id": "img-no-text",
                    "type": "BANNER",
                    "badge": "",
                    "title": "",
                    "subtitle": "",
                    "show_text": true,
                    "image_url": "/api/v1/files/promo-clean",
                    "enabled": true
                  },
                  {
                    "id": "img-only-title",
                    "type": "BANNER",
                    "badge": "",
                    "title": "PROMOÇÃO DE NATAL",
                    "subtitle": "",
                    "show_text": true,
                    "image_url": "/api/v1/files/promo-natal",
                    "enabled": true
                  },
                  {
                    "id": "showtext-false-no-badge-key",
                    "type": "BANNER",
                    "show_text": false,
                    "image_url": "/api/v1/files/promo-only-img",
                    "enabled": true
                  }
                ]
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(rawJson, "https://nossacidade.site")
        val effective = CommercialV3Parser.buildEffectiveCarouselSlides(bundle.commercialV3, bundle.profile)

        assertEquals(3, effective.size)
        // Slide 1: show_text=true, imagem preenchida, todos textos vazios -> NÃO força "DESTAQUE" nem "StarTV"!
        assertTrue(effective[0].showText)
        assertEquals("", effective[0].badge)
        assertEquals("", effective[0].title)
        assertEquals("", effective[0].subtitle)

        // Slide 2: apenas título preenchido -> badge continua "" (nunca "DESTAQUE")
        assertEquals("", effective[1].badge)
        assertEquals("PROMOÇÃO DE NATAL", effective[1].title)
        assertEquals("", effective[1].subtitle)

        // Slide 3: show_text=false sem chave "badge" -> badge continua "" (nunca "DESTAQUE")
        assertFalse(effective[2].showText)
        assertEquals("", effective[2].badge)
    }

    @Test
    fun parsesShowHeroTextFalseExplicitEmptyHeroTextsAndHeroBannersWithCacheRoundTrip() {
        val rawJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-hero-clean",
                "launcher_profile": {
                  "id": "wl-hero-clean",
                  "name": "Perfil Limpo",
                  "display_brand": "UltraBox TV",
                  "banner_title": "",
                  "banner_subtitle": "",
                  "show_hero_text": false,
                  "banner_image_url": "",
                  "hero_banners": [
                    {
                      "id": "hb-1",
                      "image_url": "/api/v1/files/hero-art-1",
                      "title": "",
                      "subtitle": "",
                      "show_text": false,
                      "duration_sec": 8,
                      "enabled": true
                    },
                    {
                      "id": "hb-2",
                      "image_url": "/api/v1/files/hero-art-2",
                      "title": "FUTEBOL AO VIVO",
                      "subtitle": "4K HDR",
                      "show_text": true,
                      "duration_sec": 10,
                      "enabled": true
                    }
                  ],
                  "theme": {
                    "primary_color": "#0EA5E9",
                    "show_hero_text": false
                  }
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(rawJson, "https://nossacidade.site")
        val profile = bundle.profile

        assertFalse(profile.showHeroText)
        assertEquals("", profile.bannerTitle)
        assertEquals("", profile.bannerSubtitle)
        assertEquals(2, profile.heroBanners.size)
        assertEquals("https://nossacidade.site/api/v1/files/hero-art-1", profile.heroBanners[0].imageUrl)
        assertFalse(profile.heroBanners[0].showText)
        // Quando banner_image_url está vazio, herda automaticamente a 1ª imagem habilitada de hero_banners!
        assertEquals("https://nossacidade.site/api/v1/files/hero-art-1", profile.bannerImageUrl)

        // Serialização em cache inclui theme.show_hero_text e preserva "" no roundtrip!
        val cachedStr = WhiteLabelConfigParser.profileToJson(profile)
        val cachedObj = JSONObject(cachedStr)
        assertFalse(cachedObj.getJSONObject("theme").getBoolean("show_hero_text"))
        assertEquals("", cachedObj.getString("banner_title"))
        assertEquals("", cachedObj.getString("banner_subtitle"))

        val restored = WhiteLabelConfigParser.profileFromCacheJson(cachedStr)
        assertFalse(restored.showHeroText)
        assertEquals("", restored.bannerTitle)
        assertEquals("", restored.bannerSubtitle)
        assertEquals("https://nossacidade.site/api/v1/files/hero-art-1", restored.bannerImageUrl)
        assertEquals(2, restored.heroBanners.size)

        // Também funciona quando show_hero_text vem apenas dentro de theme
        val themeOnlyJson = """
            {
              "data": {
                "launcher_profile": {
                  "id": "wl-theme-only",
                  "display_brand": "ThemeTV",
                  "theme": { "show_hero_text": false }
                }
              }
            }
        """.trimIndent()
        val themeOnly = WhiteLabelConfigParser.parseRemoteConfigResponse(themeOnlyJson, "https://nossacidade.site")
        assertFalse(themeOnly.profile.showHeroText)
        // Chaves banner_title/banner_subtitle ausentes mantêm fallback padrão!
        assertEquals(WhiteLabelProfile.DEFAULT_BANNER_TITLE, themeOnly.profile.bannerTitle)
        assertEquals(WhiteLabelProfile.DEFAULT_BANNER_SUBTITLE, themeOnly.profile.bannerSubtitle)
    }

    @Test
    fun legacyPayloadsWithoutShowTextOrShowHeroTextRemain100PercentCompatible() {
        val legacyJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-legacy",
                "launcher_profile": {
                  "id": "wl-legacy",
                  "display_brand": "Legacy TV",
                  "banner_title": null,
                  "banner_subtitle": null,
                  "support_contact": "11988887777"
                },
                "carousel_slides": [
                  {
                    "id": "leg-1",
                    "type": "BANNER",
                    "title": "Oferta Legada",
                    "subtitle": "Assista em Full HD",
                    "enabled": true
                  },
                  {
                    "id": "leg-2",
                    "type": "WHATSAPP",
                    "title": "Suporte",
                    "subtitle": "Fale no WhatsApp",
                    "qr_content": "https://wa.me/5511988887777",
                    "enabled": true
                  }
                ]
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(legacyJson, "https://nossacidade.site")
        // Perfil legado: showHeroText = true, banner_title/banner_subtitle null -> mantém fallback padrão!
        assertTrue(bundle.profile.showHeroText)
        assertEquals(WhiteLabelProfile.DEFAULT_BANNER_TITLE, bundle.profile.bannerTitle)
        assertEquals(WhiteLabelProfile.DEFAULT_BANNER_SUBTITLE, bundle.profile.bannerSubtitle)

        // Slides legados sem show_text e sem badge -> showText = true e badges padrão preservados!
        assertEquals(2, bundle.commercialV3.carouselSlides.size)
        assertTrue(bundle.commercialV3.carouselSlides[0].showText)
        assertEquals("DESTAQUE", bundle.commercialV3.carouselSlides[0].badge)
        assertTrue(bundle.commercialV3.carouselSlides[1].showText)
        assertEquals("ATENDIMENTO", bundle.commercialV3.carouselSlides[1].badge)
    }

    @Test
    fun bannerPresentationPolicyControlsScrimAndTextVisibilityForHeroAndSideCarousel() {
        // 1. Hero com showHeroText=false e imagem personalizada -> oculta textos/badge e reduz scrim para 0.22f
        val imageOnlyProfile = WhiteLabelProfile(
            displayBrand = "MegaTV",
            bannerTitle = "",
            bannerSubtitle = "",
            showHeroText = false,
            bannerImageUrl = "https://nossacidade.site/api/v1/files/hero-custom"
        )
        val heroImageOnly = BannerPresentationPolicy.resolveHero(
            profile = imageOnlyProfile,
            primaryTvAppName = "UniTV",
            currentSlideTitle = "",
            currentSlideSubtitle = "",
            hasCustomHeroImage = true,
            connectionState = SmartConnectionState.DIRECT_OK
        )
        assertFalse(heroImageOnly.showLiveBadge)
        assertFalse(heroImageOnly.showTitle)
        assertFalse(heroImageOnly.showMessage)
        assertEquals("", heroImageOnly.title)
        assertEquals("", heroImageOnly.message)
        assertEquals(0.22f, heroImageOnly.scrimAlpha, 0.001f)

        // LauncherCopyDeduplicator.resolveHeroTitle com showHeroText=false retorna vazio
        val (dedupHidden, wasDedup) = LauncherCopyDeduplicator.resolveHeroTitle(
            bannerTitle = "",
            displayBrand = "MegaTV",
            primaryTvAppName = "UniTV",
            currentSlideTitle = "",
            showHeroText = false
        )
        assertEquals("", dedupHidden)
        assertFalse(wasDedup)

        // 2. Hero com showHeroText=true mas título/subtítulo explicitamente vazios -> oculta título/mensagem, mantém badge e scrim 1.0f
        val heroEmptyCopy = BannerPresentationPolicy.resolveHero(
            profile = imageOnlyProfile.copy(showHeroText = true),
            primaryTvAppName = "UniTV",
            currentSlideTitle = "",
            currentSlideSubtitle = "",
            hasCustomHeroImage = true,
            connectionState = SmartConnectionState.DIRECT_OK
        )
        assertTrue(heroEmptyCopy.showLiveBadge)
        assertFalse(heroEmptyCopy.showTitle)
        assertFalse(heroEmptyCopy.showMessage)
        assertEquals(1.0f, heroEmptyCopy.scrimAlpha, 0.001f)

        // Quando sem rede, ainda alerta o usuário mesmo com bannerSubtitle vazio
        val heroOfflineAlert = BannerPresentationPolicy.resolveHero(
            profile = imageOnlyProfile.copy(showHeroText = true),
            primaryTvAppName = "UniTV",
            currentSlideTitle = "",
            currentSlideSubtitle = "",
            hasCustomHeroImage = true,
            connectionState = SmartConnectionState.NETWORK_OFFLINE
        )
        assertTrue(heroOfflineAlert.showMessage)
        assertTrue(heroOfflineAlert.message.isNotBlank())

        // 3. Banner lateral 1..4 modo somente imagem (showText=false + imagem + sem QR + 4 slides) -> scrim 0f + rodapé oculto!
        val imageOnlySlide = CarouselSlide(
            id = "b1",
            type = CarouselSlideType.BANNER,
            badge = "",
            title = "",
            subtitle = "",
            imageUrl = "https://nossacidade.site/api/v1/files/b1",
            qrContent = "",
            showText = false
        )
        val sideClean = BannerPresentationPolicy.resolveSideSlide(
            slide = imageOnlySlide,
            hasCustomBg = true,
            qrPayload = "",
            rawFooterText = LauncherCopyDeduplicator.SIDE_FOOTER_NEXT_SLIDE,
            hasMultipleSlides = true
        )
        assertFalse(sideClean.shouldShowText)
        assertFalse(sideClean.showTag)
        assertFalse(sideClean.showTitle)
        assertFalse(sideClean.showSubtitle)
        assertFalse(sideClean.showQr)
        assertFalse(sideClean.showFooter)
        assertFalse(sideClean.showScrim)
        assertEquals(0.0f, sideClean.scrimAlpha, 0.001f)

        // 4. Banner lateral com showText=true e apenas título (badge/subtítulo vazios) -> oculta badge e subtítulo, mantém scrim 1.0f (WCAG AA)
        val titleOnlySlide = imageOnlySlide.copy(
            id = "b2",
            showText = true,
            badge = "",
            title = "SUPER OFERTA",
            subtitle = ""
        )
        val sideTitleOnly = BannerPresentationPolicy.resolveSideSlide(
            slide = titleOnlySlide,
            hasCustomBg = true,
            qrPayload = "",
            rawFooterText = LauncherCopyDeduplicator.SIDE_FOOTER_NEXT_SLIDE,
            hasMultipleSlides = true
        )
        assertTrue(sideTitleOnly.shouldShowText)
        assertFalse(sideTitleOnly.showTag)
        assertTrue(sideTitleOnly.showTitle)
        assertEquals("SUPER OFERTA", sideTitleOnly.titleText)
        assertFalse(sideTitleOnly.showSubtitle)
        assertTrue(sideTitleOnly.showScrim)
        assertEquals(1.0f, sideTitleOnly.scrimAlpha, 0.001f)

        // 5. Slide com QR PIX real mesmo com showText=false -> oculta textos, mantém QR + rodapé + scrim 1.0f (WCAG AA)
        val pixImageSlide = CarouselSlide(
            id = "pix-img",
            type = CarouselSlideType.PIX,
            badge = "",
            title = "",
            subtitle = "",
            imageUrl = "https://nossacidade.site/api/v1/files/pix-bg",
            qrContent = validRealPixBrcode,
            showText = false
        )
        val sidePix = BannerPresentationPolicy.resolveSideSlide(
            slide = pixImageSlide,
            hasCustomBg = true,
            qrPayload = validRealPixBrcode,
            rawFooterText = "R$ 35,00",
            hasMultipleSlides = true
        )
        assertFalse(sidePix.showTag)
        assertFalse(sidePix.showTitle)
        assertFalse(sidePix.showSubtitle)
        assertTrue(sidePix.showQr)
        assertTrue(sidePix.showFooter)
        assertTrue(sidePix.showScrim)
        assertEquals(1.0f, sidePix.scrimAlpha, 0.001f)
    }
}
