package com.newlauncher.tv

import com.newlauncher.smartvpn.engine.ClockProvider
import com.newlauncher.smartvpn.engine.SmartConnectionConfig
import com.newlauncher.smartvpn.engine.SmartConnectionEngine
import com.newlauncher.smartvpn.engine.VpnSessionCoordinator
import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.ConnectivityEvent
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.TrafficStats
import com.newlauncher.smartvpn.model.VpnEndReason
import com.newlauncher.smartvpn.model.VpnPeerConfig
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.model.VpnSessionTelemetry
import com.newlauncher.smartvpn.player.EndpointProbeOutcome
import com.newlauncher.smartvpn.player.ExternalAppDiagnosticProbe
import com.newlauncher.smartvpn.player.NetworkProbe
import com.newlauncher.smartvpn.player.PlayerSignalAuthenticator
import com.newlauncher.smartvpn.policy.EstablishedTunnelHandle
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import com.newlauncher.smartvpn.policy.PackageInspector
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.smartvpn.policy.SelectiveVpnGuard
import com.newlauncher.smartvpn.policy.VpnBuilderGateway
import com.newlauncher.smartvpn.tunnel.GatewayDrivenTunnelAdapter
import com.newlauncher.tv.core.AutoOpenTvPolicy
import com.newlauncher.tv.core.CarouselSlide
import com.newlauncher.tv.core.CarouselSlideType
import com.newlauncher.tv.core.CommercialV3Bundle
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.PhoneAndQrHelper
import com.newlauncher.tv.core.PixPaymentConfig
import com.newlauncher.tv.core.SupportContactResolver
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.core.WhiteLabelProfile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Auditoria Final v4.3 ("Pronto para Vender Amanhã"):
 * (a) Zero QR Codes e telefones falsos (WhatsApp/PIX vazios ou placeholder `+5511999990000` / `NEWLAUNCHER`);
 * (b) Entrada direta no app de TV ao ligar (`autoOpenTvOnStart = true`, `delay = 3s`, aviso amigável);
 * (c) Smart VPN Econômica desligada na rede direta saudável, 37 apps protegidos imutáveis e
 *     desligamento imediato ao sair do app de TV (Home/Voltar), apagar tela ou ficar ociosa.
 */
class LaunchReadinessV43Test {

    private val validRealPixBrcode =
        "00020126580014BR.GOV.BCB.PIX0136123e4567-e89b-12d3-a456-426614174000520400005303986540535.005802BR5920MINHA REVENDA TV VIP6009SAO PAULO62220518NL43PIXTXID00000016304ABCD"

    private val fakePhonePixBrcode =
        "00020126360014BR.GOV.BCB.PIX0114+5511999990000520400005303986540535.005802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304ABCD"

    private val fakeNewLauncherNoKeyPixBrcode =
        "00020126330014BR.GOV.BCB.PIX011112345678901520400005303986540535.005802BR5911NEWLAUNCHER6009SAO PAULO62070503***6304ABCD"

    @Test
    fun rejectsAllPlaceholderWhatsappNumbersAndNeverGeneratesFakeQr() {
        val fakeInputs = listOf(
            "",
            "   ",
            "+5511999990000",
            "5511999990000",
            "11999990000",
            "(11) 99999-0000",
            "https://wa.me/5511999990000",
            "https://api.whatsapp.com/send?phone=5511999990000",
            "00000000000",
            "(11) 99999-9999"
        )
        for (raw in fakeInputs) {
            assertEquals("Telefone falso '$raw' deve ser descartado", "", PhoneAndQrHelper.formatBrazilianPhone(raw))
            assertEquals("QR falso para '$raw' deve ser vazio", "", PhoneAndQrHelper.resolveWhatsappQrUrl(raw))
            assertEquals("resolveQrPayload jamais pode gerar QR falso para '$raw'", "", PhoneAndQrHelper.resolveQrPayload(raw, "Fallback Falso"))
            assertEquals("sanitizeWhatsappQr jamais pode gerar QR falso para '$raw'", "", CommercialV3Parser.sanitizeWhatsappQr(raw, raw, "Revenda"))
            assertFalse("hasRealWhatsapp deve ser false para '$raw'", PhoneAndQrHelper.hasRealWhatsapp(raw))

            val supportUi = SupportContactResolver.resolve(raw)
            assertFalse("SupportDialog não pode marcar WhatsApp real para '$raw'", supportUi.hasRealWhatsapp)
            assertEquals("", supportUi.qrPayload)
            assertEquals(SupportContactResolver.NOT_CONFIGURED_TITLE, supportUi.headlineContact)
            assertEquals(SupportContactResolver.NOT_CONFIGURED_BODY, supportUi.extraGuidance)
        }

        // Número real funciona perfeitamente
        assertEquals("(11) 98765-4321", PhoneAndQrHelper.formatBrazilianPhone("11987654321"))
        assertEquals("https://wa.me/5511987654321", PhoneAndQrHelper.resolveWhatsappQrUrl("(11) 98765-4321"))
        val realSupportUi = SupportContactResolver.resolve("11987654321")
        assertTrue(realSupportUi.hasRealWhatsapp)
        assertEquals("(11) 98765-4321", realSupportUi.headlineContact)
        assertEquals("https://wa.me/5511987654321", realSupportUi.qrPayload)
    }

    @Test
    fun rejectsPlaceholderPixWithFakePhoneOrNewLauncherWithoutRealKey() {
        assertFalse(PhoneAndQrHelper.isValidRealPixBrcode("", ""))
        assertFalse(PhoneAndQrHelper.isValidRealPixBrcode(fakePhonePixBrcode, "+5511999990000"))
        assertFalse(PhoneAndQrHelper.isValidRealPixBrcode(fakePhonePixBrcode, ""))
        assertFalse(PhoneAndQrHelper.isValidRealPixBrcode(fakeNewLauncherNoKeyPixBrcode, ""))
        assertFalse(PhoneAndQrHelper.isValidRealPixBrcode(fakeNewLauncherNoKeyPixBrcode, "NEWLAUNCHER"))

        val fakePixCfg = PixPaymentConfig(
            enabled = true,
            showPixOnTv = true,
            pixKey = "+5511999990000",
            merchantName = "NEWLAUNCHER",
            amountBrl = 35.0,
            brcodePayload = fakePhonePixBrcode
        )
        assertFalse(fakePixCfg.hasScannablePix())
        assertEquals("", fakePixCfg.sanitizedPixKey())

        // PIX real com chave e BRCode válidos é aceito normalmente
        assertTrue(PhoneAndQrHelper.isValidRealPixBrcode(validRealPixBrcode, "123e4567-e89b-12d3-a456-426614174000"))
        val realPixCfg = PixPaymentConfig(
            enabled = true,
            showPixOnTv = true,
            pixKey = "financeiro@minharevenda.com.br",
            merchantName = "MINHA REVENDA TV VIP",
            amountBrl = 35.0,
            brcodePayload = validRealPixBrcode
        )
        assertTrue(realPixCfg.hasScannablePix())
        assertEquals("financeiro@minharevenda.com.br", realPixCfg.sanitizedPixKey())
    }

    @Test
    fun filtersEmptyAndPlaceholderCarouselSlidesKeepingWelcomeWithResellerBrandName() {
        val profile = WhiteLabelProfile(
            displayBrand = "MegaTV Premium",
            supportContact = "+5511999990000"
        )
        val bundleWithFakeSlides = CommercialV3Bundle(
            pixPayment = PixPaymentConfig(
                enabled = true,
                showPixOnTv = true,
                pixKey = "+5511999990000",
                merchantName = "NEWLAUNCHER",
                amountBrl = 35.0,
                brcodePayload = fakePhonePixBrcode
            ),
            carouselSlides = listOf(
                CarouselSlide(
                    id = "welcome",
                    type = CarouselSlideType.BANNER,
                    badge = "BOAS-VINDAS",
                    title = "Bem-vindo à MegaTV Premium",
                    subtitle = "Canais ao vivo, filmes e séries em alta definição.",
                    qrContent = "",
                    enabled = true
                ),
                CarouselSlide(
                    id = "wa-fake",
                    type = CarouselSlideType.WHATSAPP,
                    badge = "ATENDIMENTO",
                    title = "WhatsApp",
                    subtitle = "(11) 99999-0000",
                    qrContent = "https://wa.me/5511999990000",
                    enabled = true
                ),
                CarouselSlide(
                    id = "pix-fake",
                    type = CarouselSlideType.PIX,
                    badge = "PAGAMENTO PIX",
                    title = "Renove pelo PIX",
                    subtitle = "Chave +5511999990000",
                    qrContent = fakePhonePixBrcode,
                    enabled = true
                ),
                CarouselSlide(
                    id = "pix-newlauncher-fake",
                    type = CarouselSlideType.PIX,
                    badge = "PAGAMENTO PIX",
                    title = "PIX Placeholder",
                    subtitle = "Sem chave real",
                    qrContent = fakeNewLauncherNoKeyPixBrcode,
                    enabled = true
                ),
                CarouselSlide(
                    id = "notice-valid",
                    type = CarouselSlideType.BANNER,
                    badge = "AVISO",
                    title = "Novos canais adicionados",
                    subtitle = "Aproveite nossa grade atualizada hoje.",
                    imageUrl = "https://nossacidade.site/api/v1/files/banner-ok",
                    qrContent = "",
                    enabled = true
                )
            )
        )

        val effective = CommercialV3Parser.buildEffectiveCarouselSlides(bundleWithFakeSlides, profile)
        assertEquals(2, effective.size)
        assertEquals("welcome", effective[0].id)
        assertEquals(CarouselSlideType.BANNER, effective[0].type)
        assertEquals("Bem-vindo à MegaTV Premium", effective[0].title)
        assertEquals("", effective[0].qrContent)
        assertEquals("notice-valid", effective[1].id)
        assertEquals(CarouselSlideType.BANNER, effective[1].type)

        // Quando só existem slides WHATSAPP/PIX vazios ou placeholder (ou lista vazia), gera 1 slide limpo de Boas-Vindas com brandName e ZERO QR
        val emptyOrOnlyFake = CommercialV3Bundle(
            carouselSlides = listOf(
                CarouselSlide(id = "wa-empty", type = CarouselSlideType.WHATSAPP, badge = "ATENDIMENTO", title = "Suporte", subtitle = "", qrContent = "", durationSec = 8, enabled = true),
                CarouselSlide(id = "pix-empty", type = CarouselSlideType.PIX, badge = "PIX", title = "Renove", subtitle = "", qrContent = "", durationSec = 8, enabled = true)
            )
        )
        val fallbackSlides = CommercialV3Parser.buildEffectiveCarouselSlides(
            emptyOrOnlyFake,
            WhiteLabelProfile(displayBrand = "MegaTV Premium", supportContact = "")
        )
        assertEquals(1, fallbackSlides.size)
        assertEquals(CarouselSlideType.BANNER, fallbackSlides[0].type)
        assertEquals("BOAS-VINDAS", fallbackSlides[0].badge)
        assertEquals("MegaTV Premium", fallbackSlides[0].title)
        assertEquals("", fallbackSlides[0].qrContent)
    }

    @Test
    fun remoteConfigParserSanitizesPlaceholderWhatsappAndPixFromServerAndOfflineCache() {
        val rawConfigWithPlaceholders = """
            {
              "success": true,
              "data": {
                "device_id": "dev-audit-2c",
                "launcher_profile": {
                  "id": "wl-audit",
                  "display_brand": "StarPlay TV",
                  "support_contact": "+5511999990000"
                },
                "pix_payment": {
                  "enabled": true,
                  "show_pix_on_tv": true,
                  "pix_key": "+5511999990000",
                  "merchant_name": "NEWLAUNCHER",
                  "amount_brl": 35.0,
                  "brcode_payload": "$fakePhonePixBrcode"
                },
                "launcher_lock": {
                  "locked": true,
                  "message": "Plano vencido.",
                  "support_whatsapp": "(11) 99999-0000",
                  "pix_key": "+5511999990000",
                  "pix_brcode": "$fakePhonePixBrcode"
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = rawConfigWithPlaceholders,
            serverBaseUrl = "https://nossacidade.site"
        )
        assertEquals("", bundle.profile.supportContact)
        assertFalse(bundle.commercialV3.pixPayment.enabled)
        assertFalse(bundle.commercialV3.pixPayment.hasScannablePix())
        assertEquals("", bundle.commercialV3.pixPayment.pixKey)
        assertEquals("", bundle.commercialV3.pixPayment.brcodePayload)
        assertEquals("", bundle.commercialV3.launcherLock.supportWhatsapp)
        assertEquals("", bundle.commercialV3.launcherLock.pixKey)
        assertEquals("", bundle.commercialV3.launcherLock.pixBrcode)

        val slides = CommercialV3Parser.buildEffectiveCarouselSlides(bundle.commercialV3, bundle.profile)
        assertEquals(1, slides.size)
        assertEquals("StarPlay TV", slides[0].title)
        assertEquals("", slides[0].qrContent)
    }

    @Test
    fun autoOpenTvOnBootDefaultsToTrue3SecondsWithFriendlyPtBrCountdownAndAliasSupport() {
        assertTrue(AutoOpenTvPolicy.DEFAULT_ENABLED)
        assertEquals(3, AutoOpenTvPolicy.DEFAULT_DELAY_SEC)
        val defaultProfile = WhiteLabelProfile()
        val defaultBundle = CommercialV3Bundle()
        assertTrue(defaultProfile.autoOpenTvOnStart)
        assertEquals(3, defaultProfile.autoOpenTvDelaySec)
        assertTrue(defaultBundle.autoOpenTvOnStart)
        assertEquals(3, defaultBundle.autoOpenTvDelaySec)

        val banner3 = AutoOpenTvPolicy.formatCountdownBanner(3)
        assertTrue(banner3.startsWith("Abrindo sua TV em 3s..."))
        assertTrue(banner3.contains("Voltar"))
        assertTrue(banner3.contains("Menu"))

        // Alias auto_open_tv_on_boot também é respeitado
        val aliasJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-boot-alias",
                "launcher_profile": {
                  "id": "wl-alias",
                  "display_brand": "TopTV",
                  "auto_open_tv_on_boot": false,
                  "auto_open_tv_delay": 5
                }
              }
            }
        """.trimIndent()
        val parsed = WhiteLabelConfigParser.parseRemoteConfigResponse(aliasJson, "https://nossacidade.site")
        assertFalse(parsed.commercialV3.autoOpenTvOnStart)
        assertEquals(5, parsed.commercialV3.autoOpenTvDelaySec)
    }

    @Test
    fun smartVpnEconomicaStaysOffOnHealthyDirectProtects37AppsImmutablyAndStopsOnCloseOrScreenOff() {
        // 1. Confirma todos os 37 apps protegidos de contracts/security-policy.json + imutabilidade em runtime
        val contract37Protected = listOf(
            "com.netflix.mediaclient",
            "com.netflix.ninja",
            "com.amazon.avod.thirdpartyclient",
            "com.amazon.amazonvideo.livingroom",
            "com.google.android.youtube",
            "com.google.android.youtube.tv",
            "com.google.android.youtube.tvkids",
            "com.google.android.apps.youtube.kids",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta",
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.hbo.hbonow",
            "com.globo.globotv",
            "com.spotify.tv.android",
            "com.spotify.music",
            "com.android.chrome",
            "org.mozilla.firefox",
            "com.opera.browser",
            "acr.browser.barebones",
            "com.android.vending",
            "com.google.android.gms",
            "com.google.android.gsf",
            "com.google.android.gsf.login",
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.vpndialogs",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.providers.downloads",
            "com.android.providers.settings",
            "com.android.webview",
            "com.google.android.webview",
            "com.newlauncher.tv",
            "com.tvguard.launcher"
        )
        assertEquals(37, contract37Protected.size)
        for (pkg in contract37Protected) {
            assertTrue("Pacote protegido '$pkg' deve estar em ProtectedAppsPolicy", ProtectedAppsPolicy.isProtected(pkg))
        }
        assertFalse(ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT)
        assertFalse(ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT)

        // Imutabilidade estrutural em runtime
        var mutationBlocked = false
        try {
            @Suppress("UNCHECKED_CAST")
            (ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES as MutableSet<String>).clear()
        } catch (_: UnsupportedOperationException) {
            mutationBlocked = true
        }
        assertTrue("NEVER_ROUTE_THROUGH_VPN_PACKAGES deve ser imutável em runtime", mutationBlocked)

        // 2. Motor Smart VPN Econômica: 100% desligada quando rede direta está saudável,
        //    e desliga imediatamente ao fechar TV (Home/Voltar), apagar tela (ScreenOff) ou ficar ociosa
        val tvPkg = "com.global.unitviptv"
        val tvCert = "AABBCCDDEEFF00112233445566778899AABBCCDDEEFF00112233445566778899"
        val hmacSecret = "audit-v43-policy-secret".toByteArray(Charsets.UTF_8)
        var nowMs = 1_795_800_000_000L
        val clock = object : ClockProvider {
            override fun nowEpochMs(): Long = nowMs
        }

        var directHealthy = true
        var rxBytes = 0L
        val endedReasons = mutableListOf<VpnEndReason>()

        val fakeGateway = object : VpnBuilderGateway {
            private val allowed = linkedSetOf<String>()
            var active = false
            var establishCount = 0
            override fun resetBuilder() { allowed.clear() }
            override fun addAllowedApplication(packageName: String): Boolean {
                if (ProtectedAppsPolicy.isProtected(packageName)) return false
                allowed.add(packageName)
                return true
            }
            override fun addDisallowedApplication(packageName: String): Boolean = false
            override fun establish(peerConfig: VpnPeerConfig, allowedPackages: Set<String>, nowEpochMs: Long): EstablishedTunnelHandle? {
                if (allowed.isEmpty()) return null
                active = true
                establishCount++
                return EstablishedTunnelHandle(peerConfig.sessionId, allowed.toSet(), 42, nowEpochMs)
            }
            override fun protectSocket(socketFd: Int): Boolean = true
            override fun teardown() { active = false; allowed.clear() }
            override fun isAnotherVpnActive(): Boolean = false
            override fun getActiveOtherVpnPackage(): String? = null
            override fun getAllowedApplicationsSnapshot(): Set<String> = allowed.toSet()
            override fun getDisallowedApplicationsSnapshot(): Set<String> = emptySet()
        }

        val fakeInspector = object : PackageInspector {
            override fun isPackageInstalled(packageName: String): Boolean = packageName == tvPkg
            override fun getSigningCertificateSha256(packageName: String): String? =
                if (packageName == tvPkg) tvCert else null
            override fun getSharedUserId(packageName: String): String? = null
            override fun getPackagesSharingUserId(packageName: String): Set<String> =
                if (packageName == tvPkg) setOf(tvPkg) else emptySet()
        }

        val guard = SelectiveVpnGuard(fakeInspector, HmacPolicySignatureVerifier { hmacSecret })
        val adapter = GatewayDrivenTunnelAdapter(
            guard = guard,
            builderGateway = fakeGateway,
            permissionGrantedProvider = { true },
            statsProvider = { TrafficStats(rxBytes = rxBytes, txBytes = 0L) },
            onHandshakeConnect = { _, _ -> true }
        )

        val probe = object : NetworkProbe {
            override fun checkGeneralInternet(): Boolean = true
            override fun checkDns(hosts: List<String>): Boolean = true
            override fun probeDirectTvEndpoints(endpoints: List<String>): EndpointProbeOutcome =
                if (directHealthy) EndpointProbeOutcome(true, 18L, 200) else EndpointProbeOutcome(false, timeoutOrReset = true)
            override fun probeVpnServerHealth(server: VpnServerProfile): Boolean = true
            override fun probeTvEndpointsViaVpn(endpoints: List<String>): EndpointProbeOutcome =
                EndpointProbeOutcome(true, 25L, 200)
        }

        val coordinator = object : VpnSessionCoordinator {
            override fun requestVpnPeerSession(selectedServer: VpnServerProfile, targetPackages: Set<String>): VpnPeerConfig =
                VpnPeerConfig(
                    sessionId = "sess-${nowMs}",
                    server = selectedServer,
                    privateKeyBase64 = "cHJpdmF0ZV9rZXlfYmFzZTY0X3Rlc3RfMzJfYnl0ZXM=",
                    addressV4 = "10.66.0.2/32",
                    dnsV4 = "1.1.1.1"
                )
            override fun reportVpnSessionEnded(telemetry: VpnSessionTelemetry) {
                endedReasons.add(telemetry.endReason)
            }
            override fun reportConnectivityEvent(event: ConnectivityEvent) = Unit
            override fun reportSecurityEvent(event: SecurityAuditEvent) = Unit
        }

        val engine = SmartConnectionEngine(
            guard = guard,
            tunnelAdapter = adapter,
            diagnosticProbe = ExternalAppDiagnosticProbe(probe),
            sessionCoordinator = coordinator,
            playerAuthenticator = PlayerSignalAuthenticator(secretProvider = { hmacSecret }),
            builderGatewayForPreChecks = fakeGateway,
            config = SmartConnectionConfig(
                debounceMs = 1_000L,
                hysteresisFailureThreshold = 2,
                idleTrafficThresholdBytesPerSec = 40_960L,
                idleTrafficShutdownMs = 180_000L
            ),
            clock = clock
        )

        engine.updateCapabilities(DeviceCapabilities(apiLevel = 25, hasVpnService = true, supportsPerAppVpn = true))
        engine.updateLicense(
            LicenseSnapshot(
                licenseId = "lic-v43",
                deviceId = "dev-v43",
                status = LicenseStatus.ACTIVE,
                startsAtEpochMs = nowMs - 60_000L,
                expiresAtEpochMs = nowMs + 86_400_000L,
                lastVerifiedOnlineEpochMs = nowMs
            )
        )
        val unsignedPolicy = SignedVpnPolicy(
            policyId = "pol-v43",
            policyVersion = 1,
            deviceId = "dev-v43",
            tenantId = "ten-v43",
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = tvPkg,
                    expectedCertSha256 = tvCert,
                    vpnAuthorized = true,
                    diagnosticEndpoints = listOf("https://tv.exemplo.internal/health")
                )
            ),
            allowedEndpoints = listOf("https://tv.exemplo.internal/health"),
            issuedAtEpochMs = nowMs - 60_000L,
            validUntilEpochMs = nowMs + 86_400_000L,
            policySignature = ""
        )
        engine.updatePolicy(unsignedPolicy.copy(policySignature = HmacPolicySignatureVerifier.sign(unsignedPolicy, hmacSecret)))
        engine.updateAvailableServers(
            listOf(
                VpnServerProfile(
                    id = "vps-sp-1",
                    name = "SP-01",
                    region = "BR",
                    city = "Sao Paulo",
                    endpointHost = "203.0.113.10",
                    wgPort = 51820,
                    publicKey = "cHVibGljX2tleV9iYXNlNjRfdGVzdF8zMl9ieXRlcw==",
                    healthStatus = VpnServerHealth.HEALTHY
                )
            )
        )

        // A) Rede direta saudável -> VPN 100% DESLIGADA
        assertEquals(SmartConnectionState.DIRECT_OK, engine.onTvAppOpened(tvPkg))
        assertFalse(adapter.isTunnelActive())
        assertEquals(0, fakeGateway.establishCount)

        // B) Falha de rota direta confirmada (2/2 histerese) -> ativa VPN seletiva -> sair do app (Home/Voltar) desliga na hora!
        directHealthy = false
        assertEquals(SmartConnectionState.ROUTE_FAILURE_SUSPECTED, engine.onTvAppOpened(tvPkg))
        nowMs += 1_800L
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true))
        assertTrue(adapter.isTunnelActive())

        assertEquals(SmartConnectionState.DIRECT_OK, engine.onTvAppClosed(null))
        assertFalse(adapter.isTunnelActive())
        assertEquals(VpnEndReason.TV_APP_CLOSED, endedReasons.last())

        // C) Apagar tela (ACTION_SCREEN_OFF -> onScreenOff) desliga na hora!
        nowMs += 5_000L
        engine.onTvAppOpened(tvPkg)
        nowMs += 1_800L
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true))
        assertTrue(adapter.isTunnelActive())

        assertEquals(SmartConnectionState.DIRECT_OK, engine.onScreenOff())
        assertFalse(adapter.isTunnelActive())
        assertEquals(VpnEndReason.INACTIVITY_TIMEOUT, endedReasons.last())

        // D) Tráfego ocioso por 3 minutos (< 40 KB/s) desliga automaticamente!
        nowMs += 5_000L
        engine.onTvAppOpened(tvPkg)
        nowMs += 1_800L
        assertEquals(SmartConnectionState.VPN_ACTIVE, engine.evaluateExternalTvAppHealth(tvPkg, forceProbe = true))
        assertTrue(adapter.isTunnelActive())

        engine.checkIdleTrafficShutdown() // baseline
        nowMs += 180_000L
        rxBytes += 50_000L // ~277 B/s << 40 KB/s
        assertEquals(SmartConnectionState.DIRECT_OK, engine.checkIdleTrafficShutdown())
        assertFalse(adapter.isTunnelActive())
        assertEquals("IDLE_TRAFFIC_VPN_OFF", engine.snapshotFlow.value.lastReasonCode)
    }
}
