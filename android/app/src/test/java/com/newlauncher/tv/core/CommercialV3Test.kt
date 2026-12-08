package com.newlauncher.tv.core

import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CommercialV3Test {

    private val samplePixBrcode =
        "00020126580014BR.GOV.BCB.PIX0136123e4567-e89b-12d3-a456-426614174000520400005303986540535.005802BR5925REVENDEDOR ALPHA TV LTDA6009SAO PAULO62220518NL30PIXTXID00012346304ABCD"

    @Test
    fun parsesCompleteV3DeviceConfigAndRoundTripsOfflineCache() {
        val rawJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-v3-01",
                "launcher_profile": {
                  "id": "wl-3",
                  "display_brand": "Alpha TV v3",
                  "tv_app_package": "com.global.unitviptv",
                  "support_contact": "11999990001"
                },
                "customer_billing": {
                  "show_due_date_on_tv": true,
                  "billing_due_day": 10,
                  "next_due_date": "2026-12-10T00:00:00.000Z",
                  "monthly_price_brl": 35.0,
                  "due_label": "Vencimento: Dia 10",
                  "due_tone": "DUE_SOON"
                },
                "pix_payment": {
                  "enabled": true,
                  "show_pix_on_tv": true,
                  "pix_key": "11999990001",
                  "merchant_name": "ALPHA TV",
                  "amount_brl": 35.0,
                  "brcode_payload": "$samplePixBrcode"
                },
                "carousel_slides": [
                  {
                    "id": "s1",
                    "type": "WHATSAPP",
                    "badge": "ATENDIMENTO",
                    "title": "FALE CONOSCO",
                    "subtitle": "Suporte rápido no WhatsApp",
                    "qr_content": "https://wa.me/5511999990001",
                    "duration_sec": 7,
                    "enabled": true
                  },
                  {
                    "id": "s2",
                    "type": "PIX",
                    "badge": "PAGAMENTO PIX",
                    "title": "RENOVE PELO PIX",
                    "subtitle": "R$ 35,00 mensal",
                    "qr_content": "",
                    "duration_sec": 10,
                    "enabled": true
                  },
                  {
                    "id": "s3",
                    "type": "BANNER",
                    "badge": "PROMOÇÃO",
                    "title": "INDIQUE UM AMIGO",
                    "subtitle": "Ganhe desconto na mensalidade",
                    "image_url": "/api/v1/files/slide3",
                    "duration_sec": 6,
                    "enabled": true
                  }
                ],
                "front_shortcuts": [
                  { "id": "yt", "label": "YouTube", "subtitle": "Internet direta", "package_name": "com.google.android.youtube.tv", "icon_type": "YOUTUBE", "enabled": true },
                  { "id": "nf", "label": "Netflix", "subtitle": "Filmes e séries", "package_name": "com.netflix.ninja", "icon_type": "NETFLIX", "enabled": true },
                  { "id": "cleaner", "label": "Limpar TV", "subtitle": "Protegida", "package_name": "", "icon_type": "CLEANER", "enabled": true },
                  { "id": "more_apps", "label": "Mais Apps", "subtitle": "Todos os aplicativos", "package_name": "", "icon_type": "MORE_APPS", "enabled": true }
                ],
                "launcher_lock": {
                  "locked": true,
                  "message": "Plano vencido. Pague pelo PIX para liberar na hora.",
                  "support_whatsapp": "11999990001",
                  "pix_brcode": "$samplePixBrcode",
                  "pix_key": "11999990001",
                  "amount_brl": 35.0
                },
                "direct_message": {
                  "id": "msg-2026-11",
                  "title": "Lembrete de Vencimento",
                  "body": "Sua mensalidade vence dia 10. Escaneie o PIX para renovar sem interrupção.",
                  "show_qr": true,
                  "qr_mode": "PIX",
                  "sent_at": "2026-11-27T23:00:00.000Z"
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = rawJson,
            serverBaseUrl = "https://newlauncher.d9v63q.easypanel.host"
        )
        val v3 = bundle.commercialV3

        assertTrue(v3.customerBilling.showDueDateOnTv)
        assertEquals(10, v3.customerBilling.billingDueDay)
        assertEquals("Vencimento: Dia 10", v3.customerBilling.resolvedDueLabel())
        assertEquals("DUE_SOON", v3.customerBilling.dueTone)

        assertTrue(v3.pixPayment.hasScannablePix())
        assertEquals(35.0, v3.pixPayment.amountBrl, 0.001)

        assertEquals(3, v3.carouselSlides.size)
        assertEquals(CarouselSlideType.WHATSAPP, v3.carouselSlides[0].type)
        assertEquals(CarouselSlideType.PIX, v3.carouselSlides[1].type)
        // Slide PIX sem qr_content explícito herda automaticamente pix_payment.brcode_payload!
        assertEquals(samplePixBrcode, v3.carouselSlides[1].qrContent)
        assertEquals("https://newlauncher.d9v63q.easypanel.host/api/v1/files/slide3", v3.carouselSlides[2].imageUrl)

        assertEquals(4, v3.frontShortcuts.size)
        assertTrue(v3.launcherLock.locked)
        assertEquals(samplePixBrcode, v3.launcherLock.pixBrcode)

        assertNotNull(v3.directMessage)
        assertEquals("msg-2026-11", v3.directMessage!!.id)
        assertTrue(CommercialV3Parser.shouldShowDirectMessage(v3.directMessage, lastSeenMessageId = ""))
        assertFalse(CommercialV3Parser.shouldShowDirectMessage(v3.directMessage, lastSeenMessageId = "msg-2026-11"))

        // Round-trip offline-first
        val cached = CommercialV3Parser.fromCacheJson(v3.toJsonString())
        assertEquals(v3.customerBilling.dueLabel, cached.customerBilling.dueLabel)
        assertEquals(v3.carouselSlides.size, cached.carouselSlides.size)
        assertEquals(v3.frontShortcuts.size, cached.frontShortcuts.size)
        assertEquals(v3.launcherLock.locked, cached.launcherLock.locked)
        assertEquals(v3.directMessage?.id, cached.directMessage?.id)
    }

    @Test
    fun encodesFullLengthPixEmvBrCodeWithoutTruncatingAndSanitizesWhatsappQr() {
        // BR Code real com 171 bytes exige QR Version >= 8 (49x49)
        assertTrue(samplePixBrcode.toByteArray(Charsets.UTF_8).size > 150)
        val qrMatrix = MiniQrEncoder.encode(samplePixBrcode)
        assertTrue("BR Code PIX longo deve usar QR Version >= 8 (size >= 49), atual=${qrMatrix.size}", qrMatrix.size >= 49)
        // Finder superior-esquerdo intacto
        assertTrue(qrMatrix[0][0])
        assertFalse(qrMatrix[1][1])
        assertTrue(qrMatrix[3][3])

        // Nunca gera QR com e-mail feio para slide WHATSAPP quando há telefone configurado
        val waQr = CommercialV3Parser.sanitizeWhatsappQr(
            rawQr = "suporte@revendedor.com",
            supportContact = "(11) 99999-0001",
            fallbackBrand = "AlphaTV"
        )
        assertEquals("https://wa.me/5511999990001", waQr)
    }

    @Test
    fun buildsDynamicFrontShortcutsRespectingMax4CardsAndSmartVpnProtection() {
        val installed = listOf(
            LaunchableApp("com.google.android.youtube.tv", "YouTube", true),
            LaunchableApp("com.netflix.mediaclient", "Netflix", false),
            LaunchableApp("com.amazon.amazonvideo.livingroom", "Prime Video", true),
            LaunchableApp("com.globo.globotv", "Globoplay", true)
        )
        val shortcuts = listOf(
            FrontShortcutItem("yt", "YouTube", "Internet direta", "com.google.android.youtube.tv", "YOUTUBE", true),
            FrontShortcutItem("nf", "Netflix", "Filmes e séries", "com.netflix.ninja", "NETFLIX", true),
            FrontShortcutItem("prime", "Prime Video", "Streaming", "", "PRIME_VIDEO", true),
            FrontShortcutItem("cleaner", "Limpar TV", "Protegida", "", "CLEANER", true),
            FrontShortcutItem("more", "Mais Apps", "Todos", "", "MORE_APPS", true)
        )

        val row = CommonAppsResolver.buildFrontRow(WhiteLabelProfile(), installed, shortcuts)
        assertEquals(4, row.size)
        assertTrue(row[0] is FrontRowTile.YouTubeTile)
        val nfTile = row[1] as FrontRowTile.CustomShortcutTile
        // Fallback inteligente resolveu com.netflix.mediaclient já que com.netflix.ninja não estava instalado
        assertEquals("com.netflix.mediaclient", nfTile.resolvedPackage)
        val primeTile = row[2] as FrontRowTile.CustomShortcutTile
        assertEquals("com.amazon.amazonvideo.livingroom", primeTile.resolvedPackage)
        assertEquals(FrontRowTile.CleanerTile, row[3])

        // Todos os apps de streaming continuam protegidos fora da Smart VPN!
        assertTrue(ProtectedAppsPolicy.isProtected("com.netflix.mediaclient"))
        assertTrue(ProtectedAppsPolicy.isProtected("com.amazon.amazonvideo.livingroom"))
        assertTrue(ProtectedAppsPolicy.isProtected("com.google.android.youtube.tv"))
        assertTrue(ProtectedAppsPolicy.isProtected("com.globo.globotv"))
    }

    @Test
    fun lockAndUnlockRemoteCommandsEnforceHmacFailClosedAndAntiReplay() {
        val secret = "v3-lock-hmac-secret-key".toByteArray(Charsets.UTF_8)
        val nowMs = 1795737600000L

        fun makeSigned(id: String, type: String, nonce: String): RemoteCommandEnvelope {
            val env = RemoteCommandEnvelope(
                id = id,
                tenantId = "ten-1",
                deviceId = "dev-v3-1",
                commandType = type,
                payloadJson = """{"message":"Regularize seu plano"}""",
                nonce = nonce,
                signature = "",
                expiresAtIso = "2026-12-31T00:00:00.000Z"
            )
            return env.copy(signature = RemoteCommandExecutor.signCommand(env, secret))
        }

        // Fail-closed sem segredo
        val noSecretExec = RemoteCommandExecutor(
            expectedDeviceId = { "dev-v3-1" },
            hmacSecretProvider = { ByteArray(0) },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject) = true to "OK"
            },
            clockNowMs = { nowMs }
        )
        val denied = noSecretExec.process(makeSigned("c1", "LOCK_LAUNCHER", "n1"))
        assertEquals(CommandAckStatus.REJECTED, denied.status)
        assertEquals("COMMAND_HMAC_SECRET_MISSING", denied.reasonCode)

        // Execução válida + anti-replay para LOCK_LAUNCHER e UNLOCK_LAUNCHER
        val executed = mutableListOf<PredefinedRemoteCommand>()
        val exec = RemoteCommandExecutor(
            expectedDeviceId = { "dev-v3-1" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executed.add(command)
                    return true to "OK"
                }
            },
            clockNowMs = { nowMs }
        )
        val lockCmd = makeSigned("c2", "LOCK_LAUNCHER", "n-lock")
        val unlockCmd = makeSigned("c3", "UNLOCK_LAUNCHER", "n-unlock")
        assertEquals(CommandAckStatus.EXECUTED, exec.process(lockCmd).status)
        assertEquals("COMMAND_REPLAY_REJECTED", exec.process(lockCmd).reasonCode)
        assertEquals(CommandAckStatus.EXECUTED, exec.process(unlockCmd).status)
        assertEquals("COMMAND_REPLAY_REJECTED", exec.process(unlockCmd).reasonCode)
        assertEquals(listOf(PredefinedRemoteCommand.LOCK_LAUNCHER, PredefinedRemoteCommand.UNLOCK_LAUNCHER), executed)
    }

    @Test
    fun parsesEnrollmentSigningKeysNormalizesShortCodeAndUsesProductionDefaultServerUrl() {
        val enrollData = JSONObject(
            """
            {
              "device_id": "dev-go-live-1",
              "device_token": "tok_live_abc",
              "signing_keys": {
                "policy_hmac_secret": "per_device_policy_secret_hex_123456",
                "command_hmac_secret": "per_device_command_secret_hex_789012"
              }
            }
            """.trimIndent()
        )
        val keys = CommercialV3Parser.parseSigningKeys(enrollData)
        assertTrue(keys.hasAny())
        assertEquals("per_device_policy_secret_hex_123456", keys.policyHmacSecret)
        assertEquals("per_device_command_secret_hex_789012", keys.commandHmacSecret)

        // Normalização do código curto de 8 dígitos (digitado no controle remoto da TV)
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("a7k4 9m2p"))
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("a7k49m2p"))
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("  A7K4-9M2P  "))
        // Token longo completo continua intacto
        val longToken = "nl_enroll_0123456789abcdef0123456789abcdef"
        assertEquals(longToken, CommercialV3Parser.normalizeActivationCode(longToken))

        // URL padrão de produção (nossacidade.site)
        assertEquals("https://nossacidade.site", com.newlauncher.tv.BuildConfig.DEFAULT_SERVER_URL)
        assertEquals(
            "https://nossacidade.site",
            CommercialV3Parser.normalizeServerUrl("  ", com.newlauncher.tv.BuildConfig.DEFAULT_SERVER_URL)
        )
        assertEquals(
            "https://meu-painel.exemplo.com",
            CommercialV3Parser.normalizeServerUrl("meu-painel.exemplo.com/", com.newlauncher.tv.BuildConfig.DEFAULT_SERVER_URL)
        )
    }

    @Test
    fun directMessageDisplayPolicyDefersInBackgroundPreventsDuplicatesAndShowsOnResume() {
        val msg = DirectSupportMessage(
            id = "broadcast-2026-12",
            title = "Manutenção Programada",
            body = "Hoje às 23h teremos atualização rápida dos canais.",
            showQr = false
        )

        // Recebido enquanto o cliente assistia TV em background -> NÃO abre atrás do app de TV!
        assertFalse(
            CommercialV3Parser.canDisplayDirectMessageNow(
                msg = msg,
                lastSeenMessageId = "",
                isLauncherLocked = false,
                isActivityForeground = false,
                currentlyDisplayedMessageId = null
            )
        )

        // Cliente voltou à Launcher (onResume -> foreground=true) -> AGORA exibe!
        assertTrue(
            CommercialV3Parser.canDisplayDirectMessageNow(
                msg = msg,
                lastSeenMessageId = "",
                isLauncherLocked = false,
                isActivityForeground = true,
                currentlyDisplayedMessageId = null
            )
        )

        // Mesmo aviso já está aberto em tela -> NÃO duplica!
        assertFalse(
            CommercialV3Parser.canDisplayDirectMessageNow(
                msg = msg,
                lastSeenMessageId = "",
                isLauncherLocked = false,
                isActivityForeground = true,
                currentlyDisplayedMessageId = "broadcast-2026-12"
            )
        )

        // Depois que o cliente confirmou ("Entendi") -> NÃO reexibe no próximo onResume!
        assertFalse(
            CommercialV3Parser.canDisplayDirectMessageNow(
                msg = msg,
                lastSeenMessageId = "broadcast-2026-12",
                isLauncherLocked = false,
                isActivityForeground = true,
                currentlyDisplayedMessageId = null
            )
        )

        // Launcher bloqueado -> nunca abre por cima da tela de trava PIX
        assertFalse(
            CommercialV3Parser.canDisplayDirectMessageNow(
                msg = msg,
                lastSeenMessageId = "",
                isLauncherLocked = true,
                isActivityForeground = true,
                currentlyDisplayedMessageId = null
            )
        )
    }
}
