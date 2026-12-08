package com.newlauncher.tv

import com.newlauncher.tv.core.AutoOpenTvPolicy
import com.newlauncher.tv.core.BootHomePolicy
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.LauncherCopyDeduplicator
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoFlowV43Test {

    @Test
    fun bootHomePolicyLaunchesWhenDefaultHomeOrEnrolledAndBlocksUnsupportedActions() {
        // Retrocompatibilidade com 2 argumentos (isEnrolled default = false)
        assertTrue(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_BOOT_COMPLETED, isDefaultHomeLauncher = true))
        assertFalse(BootHomePolicy.shouldLaunchHomeOnBoot(BootHomePolicy.ACTION_BOOT_COMPLETED, isDefaultHomeLauncher = false))

        // Novo v4.3.0: aparelho ativado (isEnrolled = true) sobrepõe automaticamente no boot mesmo sem ser Home padrão
        for (action in BootHomePolicy.SUPPORTED_ACTIONS) {
            assertTrue(
                "Ação suportada $action deve abrir quando isEnrolled=true mesmo sem isDefaultHomeLauncher",
                BootHomePolicy.shouldLaunchHomeOnBoot(
                    action = action,
                    isDefaultHomeLauncher = false,
                    isEnrolled = true
                )
            )
        }

        // Sem ser Home padrão nem ativado -> não abre sozinho
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                action = BootHomePolicy.ACTION_BOOT_COMPLETED,
                isDefaultHomeLauncher = false,
                isEnrolled = false
            )
        )

        // Ações não suportadas ou nulas -> sempre bloqueadas
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                action = "android.intent.action.SCREEN_ON",
                isDefaultHomeLauncher = true,
                isEnrolled = true
            )
        )
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                action = null,
                isDefaultHomeLauncher = true,
                isEnrolled = true
            )
        )
        assertFalse(
            BootHomePolicy.shouldLaunchHomeOnBoot(
                action = "   ",
                isDefaultHomeLauncher = true,
                isEnrolled = true
            )
        )
    }

    @Test
    fun autoOpenTvPolicyOpensOnceOnStartAndNeverLoopsWhenReturningOrBlocked() {
        // Caso feliz: ativado, destravado, habilitado, app instalado, primeira vez, sem retorno nem diálogo
        assertTrue(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando usuário voltou do app de TV (Voltar ou Home) -> ZERO loop infinito!
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = true,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando já autoabriu 1x nesta sessão
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = true,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando travado (inadimplência/lock)
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = true,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando há diálogo aberto na tela
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = true
            )
        )

        // Bloqueia quando desligado pelo revendedor no painel
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = false,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando app de TV ainda não está instalado
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = true,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = false,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )

        // Bloqueia quando aparelho ainda não foi ativado
        assertFalse(
            AutoOpenTvPolicy.shouldStartAutoOpenCountdown(
                isEnrolled = false,
                isLocked = false,
                autoOpenEnabled = true,
                primaryTvPackageInstalled = true,
                alreadyAutoOpenedInSession = false,
                userReturnedFromTvApp = false,
                hasOpenDialog = false
            )
        )
    }

    @Test
    fun parsesAutoOpenTvConfigDefaultsClampAndOfflineRoundTrip() {
        // 1. Padrões quando ausentes no payload: auto_open_tv_on_start = true, auto_open_tv_delay_sec = 3
        val emptyConfigJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-v43-default",
                "launcher_profile": {
                  "id": "wl-default",
                  "display_brand": "TopFlix",
                  "tv_app_package": "com.global.unitviptv"
                }
              }
            }
        """.trimIndent()
        val defaultBundle = WhiteLabelConfigParser.parseRemoteConfigResponse(emptyConfigJson, "https://nossacidade.site")
        assertTrue(defaultBundle.commercialV3.autoOpenTvOnStart)
        assertEquals(3, defaultBundle.commercialV3.autoOpenTvDelaySec)
        assertTrue(defaultBundle.profile.autoOpenTvOnStart)
        assertEquals(3, defaultBundle.profile.autoOpenTvDelaySec)

        // 2. Leitura via theme_json (objeto) com valor acima do máximo -> clamp para 10 e false respeitado
        val themeDisabledJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-v43-theme",
                "launcher_profile": {
                  "id": "wl-theme",
                  "display_brand": "TopFlix",
                  "theme": {
                    "primary_color": "#10B981",
                    "auto_open_tv_on_start": false,
                    "auto_open_tv_delay_sec": 45
                  }
                }
              }
            }
        """.trimIndent()
        val themeBundle = WhiteLabelConfigParser.parseRemoteConfigResponse(themeDisabledJson, "https://nossacidade.site")
        assertFalse(themeBundle.commercialV3.autoOpenTvOnStart)
        assertEquals(10, themeBundle.commercialV3.autoOpenTvDelaySec)
        assertFalse(themeBundle.profile.autoOpenTvOnStart)
        assertEquals(10, themeBundle.profile.autoOpenTvDelaySec)

        // 3. Leitura via layout_json (string JSON ou objeto) com valor negativo -> clamp para 0
        val layoutClampZeroJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-v43-layout",
                "launcher_profile": {
                  "id": "wl-layout",
                  "display_brand": "TopFlix",
                  "layout_json": "{\"auto_open_tv_on_start\":true,\"auto_open_tv_delay_sec\":-5}"
                }
              }
            }
        """.trimIndent()
        val layoutBundle = WhiteLabelConfigParser.parseRemoteConfigResponse(layoutClampZeroJson, "https://nossacidade.site")
        assertTrue(layoutBundle.commercialV3.autoOpenTvOnStart)
        assertEquals(0, layoutBundle.commercialV3.autoOpenTvDelaySec)

        // 4. Round-trip offline-first (CommercialV3Bundle e WhiteLabelProfile)
        val cachedV3 = CommercialV3Parser.fromCacheJson(themeBundle.commercialV3.toJsonString())
        assertFalse(cachedV3.autoOpenTvOnStart)
        assertEquals(10, cachedV3.autoOpenTvDelaySec)

        val profileWithCustom = WhiteLabelProfile(
            displayBrand = "TopFlix",
            autoOpenTvOnStart = false,
            autoOpenTvDelaySec = 7
        )
        val restoredProfile = WhiteLabelConfigParser.profileFromCacheJson(WhiteLabelConfigParser.profileToJson(profileWithCustom))
        assertFalse(restoredProfile.autoOpenTvOnStart)
        assertEquals(7, restoredProfile.autoOpenTvDelaySec)
    }

    @Test
    fun deduplicatesHeroAndSideCarouselCopyWithoutRepeatingWelcomeOrContact() {
        // Caso real Smx68: "Bem-vindo à TopFlix" repetido no Hero e no Card Direito
        val (heroTitle, deduplicated) = LauncherCopyDeduplicator.resolveHeroTitle(
            bannerTitle = "Bem-vindo à TopFlix",
            displayBrand = "TopFlix",
            primaryTvAppName = "UniTV",
            currentSlideTitle = "Bem-vindo à TopFlix"
        )
        assertTrue(deduplicated)
        assertEquals("TopFlix", heroTitle)

        val heroSub = LauncherCopyDeduplicator.resolveHeroSubtitle(
            bannerSubtitle = WhiteLabelProfile.DEFAULT_BANNER_SUBTITLE,
            currentSlideTitle = "Bem-vindo à TopFlix",
            currentSlideSubtitle = "Atendimento suporte@topflix.com",
            heroTitleWasDeduplicated = deduplicated
        )
        assertEquals(LauncherCopyDeduplicator.ACTION_HERO_SUBTITLE, heroSub)

        // Caso real Smx68: mesmo e-mail/telefone repetido em tvSideSubtitle e tvSidePhone
        val footerWithQr = LauncherCopyDeduplicator.resolveSideFooterText(
            slideSubtitle = "Suporte: suporte@topflix.com",
            rawFooter = "suporte@topflix.com",
            hasQr = true,
            hasMultipleSlides = false
        )
        assertEquals(LauncherCopyDeduplicator.SIDE_FOOTER_SCAN_QR, footerWithQr)

        val footerSamePhoneNoQr = LauncherCopyDeduplicator.resolveSideFooterText(
            slideSubtitle = "Fale no WhatsApp (11) 99999-0001",
            rawFooter = "(11) 99999-0001",
            hasQr = false,
            hasMultipleSlides = true
        )
        assertEquals(LauncherCopyDeduplicator.SIDE_FOOTER_NEXT_SLIDE, footerSamePhoneNoQr)

        // Quando o rodapé traz informação nova (diferente do subtítulo), preserva normalmente
        val distinctFooter = LauncherCopyDeduplicator.resolveSideFooterText(
            slideSubtitle = "Dúvidas, renovação ou suporte rápido pelo WhatsApp.",
            rawFooter = "(11) 99999-0001",
            hasQr = true,
            hasMultipleSlides = false
        )
        assertEquals("(11) 99999-0001", distinctFooter)
    }

    @Test
    fun buildConfigIsV440() {
        assertEquals(50101, BuildConfig.VERSION_CODE)
        assertEquals("5.1.1", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
    }
}
