package com.newlauncher.pix

import com.newlauncher.pix.core.BrazilianBanksCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrazilianBanksCatalogTest {

    @Test
    fun catalogHasAtLeast40BanksAndPackages() {
        assertTrue(
            "Esperado >= 40 entradas no catálogo, encontrado ${BrazilianBanksCatalog.BANK_COUNT}",
            BrazilianBanksCatalog.BANK_COUNT >= 40,
        )
        assertTrue(
            "Esperado >= 55 pacotes Android no catálogo, encontrado ${BrazilianBanksCatalog.PACKAGE_COUNT}",
            BrazilianBanksCatalog.PACKAGE_COUNT >= 55,
        )
    }

    @Test
    fun catalogHasUniqueIdsAndNoDuplicatePackages() {
        val ids = BrazilianBanksCatalog.BANKS.map { it.id }
        assertEquals("IDs de bancos devem ser únicos", ids.size, ids.toSet().size)

        val seenPackages = mutableSetOf<String>()
        for (bank in BrazilianBanksCatalog.BANKS) {
            assertTrue("Banco ${bank.id} deve ter ao menos 1 pacote", bank.packages.isNotEmpty())
            for (pkg in bank.packages) {
                val lower = pkg.lowercase()
                assertTrue("Pacote duplicado encontrado: $pkg", seenPackages.add(lower))
            }
        }
    }

    @Test
    fun requiredMajorAndDigitalBanksArePresent() {
        val requiredPackages = mapOf(
            "com.nu.production" to "Nubank",
            "br.com.intermedium" to "Banco Inter",
            "br.com.neon" to "Neon",
            "br.com.neon.android" to "Neon",
            "br.com.meineon" to "Neon",
            "com.uol.ps.myaccount" to "PagBank / PagSeguro",
            "br.com.uol.ps.myaccount" to "PagBank / PagSeguro",
            "com.mercadopago.wallet" to "Mercado Pago",
            "com.picpay" to "PicPay",
            "com.itau" to "Itaú",
            "com.itau.empresas" to "Itaú",
            "com.itau.personnalite" to "Itaú",
            "com.itau.iti" to "Itaú",
            "com.bradesco" to "Bradesco",
            "com.bradesco.next" to "Bradesco",
            "com.bradesco.prime" to "Bradesco",
            "com.bradesco.netempresa" to "Bradesco",
            "com.santander.app" to "Santander",
            "com.santander.way" to "Santander",
            "com.santander.empresas" to "Santander",
            "br.com.gabba.Caixa" to "Caixa",
            "br.gov.caixa.tem" to "Caixa",
            "br.com.bb.android" to "Banco do Brasil",
            "com.bb.android" to "Banco do Brasil",
            "com.c6bank.app" to "C6 Bank",
            "br.com.sicredi.app.group" to "Sicredi",
            "br.com.sicredi.mobile" to "Sicredi",
            "br.com.sicoob.sisbr.mobile" to "Sicoob",
            "br.com.bancopan.cartoes" to "Banco Pan",
            "br.com.bancopan.app" to "Banco Pan",
            "com.btg.pactual.banking" to "BTG Pactual",
            "com.btg.pactual.empresas" to "BTG Pactual",
            "com.cora.android" to "Cora",
            "com.asaas.app" to "Asaas",
            "io.cloudwalk.infinitepay" to "InfinitePay",
            "br.com.stone.banking" to "Stone / Ton",
            "br.com.stone.ton" to "Stone / Ton",
            "br.com.gerencianet.gnc" to "Efí / Gerencianet",
            "br.com.willbank" to "Will Bank",
            "br.com.original.bank" to "Banco Original",
            "br.com.agibank" to "Agibank",
            "br.com.banrisul" to "Banrisul",
            "br.com.bancobs2.digital" to "BS2",
            "br.com.xp.carteira" to "XP",
            "br.com.rico.mobile" to "Rico",
            "br.com.sofisadireto" to "Sofisa Direto",
            "br.com.daycoval.mobile" to "Daycoval",
            "com.recargapay" to "RecargaPay",
            "com.taxis99" to "99Pay",
            "com.b2w.amedigital" to "Ame Digital",
            "com.sumup.bank" to "SumUp Bank",
            "br.com.bmg.meu_bmg" to "Banco BMG",
            "br.com.safra.mobile" to "Banco Safra",
            "br.com.bv.mobile" to "Banco BV",
            "com.nomadglobal.app" to "Nomad",
            "com.transferwise.android" to "Wise",
            "com.google.android.gm" to "Gmail (Alertas PIX)",
            "com.microsoft.office.outlook" to "Outlook (Alertas PIX)",
        )

        for ((pkg, expectedName) in requiredPackages) {
            val found = BrazilianBanksCatalog.findByPackage(pkg)
            assertNotNull("Pacote ausente no catálogo: $pkg", found)
            assertEquals("Nome divergente para $pkg", expectedName, found?.displayName)
        }
    }

    @Test
    fun packageLookupIsCaseInsensitiveAndEmailAppsFlagged() {
        val caixaLower = BrazilianBanksCatalog.findByPackage("br.com.gabba.caixa")
        val caixaUpper = BrazilianBanksCatalog.findByPackage("br.com.gabba.Caixa")
        assertNotNull(caixaLower)
        assertNotNull(caixaUpper)
        assertEquals("Caixa", caixaLower?.displayName)
        assertEquals("Caixa", caixaUpper?.displayName)
        assertFalse(caixaUpper!!.isEmailAlertApp)

        val gmail = BrazilianBanksCatalog.findByPackage("com.google.android.gm")
        val outlook = BrazilianBanksCatalog.findByPackage("com.microsoft.office.outlook")
        assertTrue(gmail!!.isEmailAlertApp)
        assertTrue(outlook!!.isEmailAlertApp)
    }
}
