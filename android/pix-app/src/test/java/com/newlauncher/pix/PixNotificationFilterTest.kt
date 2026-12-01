package com.newlauncher.pix

import com.newlauncher.pix.core.FilterVerdict
import com.newlauncher.pix.core.NotificationDeduplicator
import com.newlauncher.pix.core.NotificationTextExtractor
import com.newlauncher.pix.core.PixNotificationFilter
import com.newlauncher.pix.data.RetryQueueStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PixNotificationFilterTest {

    private fun newFilter(clock: () -> Long = { 1_700_000_000_000L }): PixNotificationFilter {
        return PixNotificationFilter(NotificationDeduplicator(windowMs = 60_000L, clock = clock))
    }

    @Test
    fun acceptsIncomingPixFromMajorBrazilianBanks() {
        val cases = listOf(
            Triple("br.com.intermedium", "Pix recebido!", "R$ 35,01 de JOAO SILVA") to Pair("Banco Inter", 35.01),
            Triple("br.com.neon", "Neon", "Você recebeu um Pix de R$ 35,02 de Maria Souza") to Pair("Neon", 35.02),
            Triple("br.com.neon.android", "Pix recebido", "Entrou na sua conta R$ 40,00") to Pair("Neon", 40.00),
            Triple("com.nu.production", "Transferência recebida", "Você recebeu uma transferência de R$ 100,01 de Pedro Lima.") to Pair("Nubank", 100.01),
            Triple("com.uol.ps.myaccount", "PagBank", "Pix recebido de CARLOS MENDES no valor de R$ 35,05") to Pair("PagBank / PagSeguro", 35.05),
            Triple("br.com.uol.ps.myaccount", "PagSeguro", "Você recebeu um Pix de R$ 70,00") to Pair("PagBank / PagSeguro", 70.00),
            Triple("br.com.gabba.Caixa", "CAIXA", "Você recebeu um PIX de R$ 50,00 enviado por Ana Costa") to Pair("Caixa", 50.00),
            Triple("com.itau", "Itaú", "Pix recebido no valor de R$ 1.250,50. Pagador: Lucas Pereira") to Pair("Itaú", 1250.50),
            Triple("com.cora.android", "Pix recebido", "Você recebeu R$ 150,00 na sua conta Cora.") to Pair("Cora", 150.00),
            Triple("io.cloudwalk.infinitepay", "Pix recebido", "Entrou na sua conta R$ 45,00 via Pix") to Pair("InfinitePay", 45.00),
            Triple("br.com.stone.banking", "Stone", "Pix recebido! R$ 70,00 de FERNANDA ALVES") to Pair("Stone / Ton", 70.00),
            Triple("br.com.stone.ton", "Ton", "Você recebeu um Pix de R$ 99,90") to Pair("Stone / Ton", 99.90),
            Triple("com.mercadopago.wallet", "Mercado Pago", "Você recebeu R$ 35,03 via Pix de Marcos") to Pair("Mercado Pago", 35.03),
            Triple("com.picpay", "PicPay", "Você recebeu um pagamento de R$ 35,04 de Julia") to Pair("PicPay", 35.04),
            Triple("br.com.digio.app", "Digio", "Pix creditado no valor de R$ 55,00 de Rafael") to Pair("Digio", 55.00),
            Triple("br.com.brb.mobile", "BRB", "Recebimento de Pix de R$ 65,10 de Camila") to Pair("BRB", 65.10),
            Triple("br.com.banestes.app", "Banestes", "R$ 75,20 entrou em sua conta") to Pair("Banestes", 75.20),
        )

        val filter = newFilter()
        for ((input, expected) in cases) {
            val decision = filter.evaluate(
                packageName = input.first,
                title = input.second,
                text = input.third,
            )
            assertEquals("Deveria aceitar ${input.first}: ${decision.reason}", FilterVerdict.ACCEPTED, decision.verdict)
            assertNotNull(decision.payload)
            assertEquals(expected.first, decision.payload?.bankName)
            assertEquals(expected.second, decision.payload?.amountBrl ?: 0.0, 0.001)
        }
    }

    @Test
    fun handlesEmailPixAlertsStrictly() {
        val filter = newFilter()

        // Gmail com alerta de PIX recebido + R$ -> ACEITO
        val validEmail = filter.evaluate(
            packageName = "com.google.android.gm",
            title = "Nubank - Você recebeu um Pix",
            text = "Você recebeu uma transferência via Pix de R$ 100,00 de João Silva.",
        )
        assertEquals(FilterVerdict.ACCEPTED, validEmail.verdict)
        assertEquals("Nubank", validEmail.payload?.bankName)
        assertEquals(100.00, validEmail.payload?.amountBrl ?: 0.0, 0.001)

        // Gmail comum sem menção a PIX -> IGNORADO
        val nonPixEmail = filter.evaluate(
            packageName = "com.google.android.gm",
            title = "Seu pedido foi recebido",
            text = "Você recebeu um vale-presente de R$ 50,00 na loja.",
        )
        assertEquals(FilterVerdict.IGNORED_UNRELATED, nonPixEmail.verdict)
    }

    @Test
    fun universalModeAcceptsUnknownBankAndBlocksMessagingApps() {
        val filter = newFilter()

        // Banco desconhecido com Modo Universal ativo -> ACEITO
        val unknownBank = filter.evaluate(
            packageName = "br.com.bancoregional.pixapp",
            title = "Banco Regional",
            text = "Você recebeu um Pix de R$ 80,05 de Roberto Carlos",
            universalModeEnabled = true,
        )
        assertEquals(FilterVerdict.ACCEPTED, unknownBank.verdict)
        assertEquals(80.05, unknownBank.payload?.amountBrl ?: 0.0, 0.001)

        // Mesmo banco com Modo Universal desligado -> IGNORADO
        val universalOff = filter.evaluate(
            packageName = "br.com.bancoregional.pixapp",
            title = "Banco Regional",
            text = "Você recebeu um Pix de R$ 80,06 de Roberto Carlos",
            universalModeEnabled = false,
        )
        assertEquals(FilterVerdict.IGNORED_UNRELATED, universalOff.verdict)

        // Mensagem de WhatsApp perguntando sobre PIX -> NUNCA dispara falso positivo!
        val whatsappChat = filter.evaluate(
            packageName = "com.whatsapp",
            title = "João Cliente",
            text = "Oi, você recebeu meu pix de R$ 35,00?",
            universalModeEnabled = true,
        )
        assertEquals(FilterVerdict.IGNORED_UNRELATED, whatsappChat.verdict)
    }

    @Test
    fun blocksOutgoingPixPurchasesInvoicesAndPromos() {
        val blockedCases = listOf(
            Triple("com.nu.production", "Transferência enviada", "Você enviou um Pix de R$ 35,00 para Maria"),
            Triple("br.com.intermedium", "Pix enviado", "Pix enviado no valor de R$ 50,00 para Carlos"),
            Triple("com.itau", "Compra aprovada", "Compra aprovada no valor de R$ 89,90 em Supermercado"),
            Triple("com.bradesco", "Fatura fechada", "Sua fatura de R$ 450,00 está disponível"),
            Triple("com.picpay", "Cashback recebido", "Você recebeu R$ 10,00 de cashback promocional"),
            Triple("br.com.neon", "Pagamento realizado", "Pagamento realizado de R$ 120,00"),
            Triple("com.uol.ps.myaccount", "Pix agendado", "Seu Pix agendado de R$ 60,00 foi programado"),
            Triple("com.c6bank.app", "Pix cancelado", "Pix cancelado no valor de R$ 35,00"),
        )

        val filter = newFilter()
        for ((pkg, title, text) in blockedCases) {
            val decision = filter.evaluate(pkg, title, text)
            assertEquals("Deveria bloquear saída/compra: $title / $text", FilterVerdict.IGNORED_OUTGOING, decision.verdict)
        }
    }

    @Test
    fun deduplicatesIdenticalNotificationWithin60Seconds() {
        var now = 1_700_000_000_000L
        val filter = newFilter(clock = { now })

        val first = filter.evaluate(
            packageName = "com.nu.production",
            title = "Transferência recebida",
            text = "Você recebeu R$ 35,01 de João",
        )
        assertEquals(FilterVerdict.ACCEPTED, first.verdict)

        // 15 segundos depois: duplicata bloqueada
        now += 15_000L
        val second = filter.evaluate(
            packageName = "com.nu.production",
            title = "Transferência recebida",
            text = "Você recebeu R$ 35,01 de João",
        )
        assertEquals(FilterVerdict.IGNORED_DUPLICATE, second.verdict)

        // 61 segundos depois do primeiro: janela expirou, aceita novamente
        now += 46_000L
        val third = filter.evaluate(
            packageName = "com.nu.production",
            title = "Transferência recebida",
            text = "Você recebeu R$ 35,01 de João",
        )
        assertEquals(FilterVerdict.ACCEPTED, third.verdict)
    }

    @Test
    fun ignoresOwnPackageAndUserDisabledBank() {
        val filter = newFilter()

        val selfNotif = filter.evaluate(
            packageName = "com.newlauncher.pix",
            title = "Pix recebido",
            text = "Você recebeu R$ 35,00",
        )
        assertEquals(FilterVerdict.IGNORED_UNRELATED, selfNotif.verdict)

        val disabledBank = filter.evaluate(
            packageName = "com.nu.production",
            title = "Transferência recebida",
            text = "Você recebeu R$ 35,01 de Maria",
            enabledBankIds = emptySet(),
            universalModeEnabled = true,
        )
        assertEquals(FilterVerdict.IGNORED_UNRELATED, disabledBank.verdict)
    }

    @Test
    fun combinesNotificationExtrasWithoutDuplicationAndComputesBackoff() {
        val (_, body, combined) = NotificationTextExtractor.combineFields(
            title = "Pix recebido!",
            text = "Você recebeu R$ 35,01",
            bigText = "Você recebeu R$ 35,01 de JOAO SILVA via Pix",
            subText = "Banco Inter",
            textLines = listOf("Pix recebido!", "Chave: celular"),
        )
        assertEquals("Você recebeu R$ 35,01 de JOAO SILVA via Pix", body)
        assertTrue(combined.contains("Pix recebido!"))
        assertTrue(combined.contains("JOAO SILVA"))
        assertTrue(combined.contains("Banco Inter"))
        assertTrue(combined.contains("Chave: celular"))

        assertEquals(10_000L, RetryQueueStore.computeNextBackoffMs(0))
        assertEquals(30_000L, RetryQueueStore.computeNextBackoffMs(1))
        assertEquals(60_000L, RetryQueueStore.computeNextBackoffMs(2))
        assertEquals(120_000L, RetryQueueStore.computeNextBackoffMs(3))
        assertEquals(300_000L, RetryQueueStore.computeNextBackoffMs(4))
        assertEquals(600_000L, RetryQueueStore.computeNextBackoffMs(5))
        assertEquals(600_000L, RetryQueueStore.computeNextBackoffMs(99))
    }

    @Test
    fun acceptsAllFiveBackendParityIncomingPhrases() {
        val filter = newFilter()
        val parityCases = listOf(
            Triple("br.com.digio.app", "Digio", "Pix creditado R$ 42,00") to 42.00,
            Triple("br.com.brb.mobile", "BRB", "Recebimento de Pix no valor de R$ 52,50") to 52.50,
            Triple("br.com.banestes.app", "Banestes", "Recebimento Pix R$ 62,00") to 62.00,
            Triple("com.itau", "Itaú", "Valor creditado R$ 72,30 na conta corrente") to 72.30,
            Triple("com.nu.production", "Nubank", "R$ 82,40 entrou em sua conta") to 82.40,
        )

        for ((input, expectedAmount) in parityCases) {
            val decision = filter.evaluate(
                packageName = input.first,
                title = input.second,
                text = input.third,
            )
            assertEquals(
                "Deveria aceitar frase de paridade '${input.third}': ${decision.reason}",
                FilterVerdict.ACCEPTED,
                decision.verdict,
            )
            assertEquals(expectedAmount, decision.payload?.amountBrl ?: 0.0, 0.001)
        }
    }
}
