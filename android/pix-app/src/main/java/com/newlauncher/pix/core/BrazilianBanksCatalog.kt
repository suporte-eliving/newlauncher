package com.newlauncher.pix.core

data class BankEntry(
    val id: String,
    val displayName: String,
    val category: String,
    val packages: List<String>,
    val isEmailAlertApp: Boolean = false,
)

object BrazilianBanksCatalog {

    val BANKS: List<BankEntry> = listOf(
        BankEntry("nubank", "Nubank", "Banco Digital", listOf("com.nu.production")),
        BankEntry("inter", "Banco Inter", "Banco Digital", listOf("br.com.intermedium")),
        BankEntry(
            "neon",
            "Neon",
            "Banco Digital",
            listOf("br.com.neon", "br.com.neon.android", "br.com.meineon"),
        ),
        BankEntry(
            "pagbank",
            "PagBank / PagSeguro",
            "Banco Digital",
            listOf("com.uol.ps.myaccount", "br.com.uol.ps.myaccount"),
        ),
        BankEntry("mercadopago", "Mercado Pago", "Carteira Digital", listOf("com.mercadopago.wallet")),
        BankEntry("picpay", "PicPay", "Carteira Digital", listOf("com.picpay")),
        BankEntry(
            "itau",
            "Itaú",
            "Banco Tradicional",
            listOf("com.itau", "com.itau.empresas", "com.itau.personnalite", "com.itau.iti"),
        ),
        BankEntry(
            "bradesco",
            "Bradesco",
            "Banco Tradicional",
            listOf(
                "com.bradesco",
                "com.bradesco.next",
                "com.bradesco.prime",
                "com.bradesco.netempresa",
            ),
        ),
        BankEntry(
            "santander",
            "Santander",
            "Banco Tradicional",
            listOf(
                "com.santander.app",
                "com.santander.way",
                "br.com.santander.way",
                "com.santander.empresas",
                "br.com.santander.empresas",
            ),
        ),
        BankEntry(
            "caixa",
            "Caixa",
            "Banco Tradicional",
            listOf("br.com.gabba.Caixa", "br.gov.caixa.tem"),
        ),
        BankEntry(
            "bb",
            "Banco do Brasil",
            "Banco Tradicional",
            listOf("br.com.bb.android", "com.bb.android"),
        ),
        BankEntry("c6bank", "C6 Bank", "Banco Digital", listOf("com.c6bank.app")),
        BankEntry(
            "sicredi",
            "Sicredi",
            "Cooperativa",
            listOf("br.com.sicredi.app.group", "br.com.sicredi.mobile"),
        ),
        BankEntry("sicoob", "Sicoob", "Cooperativa", listOf("br.com.sicoob.sisbr.mobile")),
        BankEntry(
            "pan",
            "Banco Pan",
            "Banco Digital",
            listOf("br.com.bancopan.cartoes", "br.com.bancopan.app"),
        ),
        BankEntry(
            "btg",
            "BTG Pactual",
            "Banco Digital / PJ",
            listOf("com.btg.pactual.banking", "com.btg.pactual.empresas"),
        ),
        BankEntry("cora", "Cora", "Conta PJ", listOf("com.cora.android")),
        BankEntry("asaas", "Asaas", "Conta PJ", listOf("com.asaas.app")),
        BankEntry("infinitepay", "InfinitePay", "Maquininha / PJ", listOf("io.cloudwalk.infinitepay")),
        BankEntry(
            "stone",
            "Stone / Ton",
            "Maquininha / PJ",
            listOf("br.com.stone.banking", "br.com.stone.ton"),
        ),
        BankEntry("efi", "Efí / Gerencianet", "Conta PJ", listOf("br.com.gerencianet.gnc")),
        BankEntry("willbank", "Will Bank", "Banco Digital", listOf("br.com.willbank")),
        BankEntry("original", "Banco Original", "Banco Digital", listOf("br.com.original.bank")),
        BankEntry("agibank", "Agibank", "Banco Digital", listOf("br.com.agibank")),
        BankEntry("banrisul", "Banrisul", "Banco Tradicional", listOf("br.com.banrisul")),
        BankEntry("bs2", "BS2", "Banco Digital / PJ", listOf("br.com.bancobs2.digital")),
        BankEntry("xp", "XP", "Investimentos", listOf("br.com.xp.carteira")),
        BankEntry("rico", "Rico", "Investimentos", listOf("br.com.rico.mobile")),
        BankEntry("sofisa", "Sofisa Direto", "Banco Digital", listOf("br.com.sofisadireto")),
        BankEntry("daycoval", "Daycoval", "Banco Digital", listOf("br.com.daycoval.mobile")),
        BankEntry("recargapay", "RecargaPay", "Carteira Digital", listOf("com.recargapay")),
        BankEntry("99pay", "99Pay", "Carteira Digital", listOf("com.taxis99")),
        BankEntry("ame", "Ame Digital", "Carteira Digital", listOf("com.b2w.amedigital")),
        BankEntry("sumup", "SumUp Bank", "Maquininha / PJ", listOf("com.sumup.bank")),
        BankEntry("bmg", "Banco BMG", "Banco Digital", listOf("br.com.bmg.meu_bmg")),
        BankEntry("safra", "Banco Safra", "Banco Tradicional", listOf("br.com.safra.mobile")),
        BankEntry("bv", "Banco BV", "Banco Digital", listOf("br.com.bv.mobile")),
        BankEntry("nomad", "Nomad", "Conta Internacional", listOf("com.nomadglobal.app")),
        BankEntry("wise", "Wise", "Conta Internacional", listOf("com.transferwise.android")),
        BankEntry("bnb", "Banco do Nordeste", "Banco Tradicional", listOf("br.com.bnb.mobile")),
        BankEntry("unicred", "Unicred", "Cooperativa", listOf("br.com.unicred.mobile")),
        BankEntry("digio", "Digio", "Banco Digital", listOf("br.com.digio.app")),
        BankEntry("brb", "BRB", "Banco Tradicional", listOf("br.com.brb.mobile")),
        BankEntry("banestes", "Banestes", "Banco Tradicional", listOf("br.com.banestes.app")),
        BankEntry(
            "gmail",
            "Gmail (Alertas PIX)",
            "Alerta por E-mail",
            listOf("com.google.android.gm"),
            isEmailAlertApp = true,
        ),
        BankEntry(
            "outlook",
            "Outlook (Alertas PIX)",
            "Alerta por E-mail",
            listOf("com.microsoft.office.outlook"),
            isEmailAlertApp = true,
        ),
    )

    val UNIVERSAL_EXCLUDED_PACKAGES: Set<String> = setOf(
        "com.newlauncher.pix",
        "com.newlauncher.pix.debug",
        "android",
        "com.android.systemui",
        "com.whatsapp",
        "com.whatsapp.w4b",
        "org.telegram.messenger",
        "org.telegram.messenger.web",
        "com.instagram.android",
        "com.facebook.orca",
        "com.facebook.katana",
        "com.twitter.android",
        "com.google.android.apps.messaging",
        "com.samsung.android.messaging",
        "com.android.mms",
        "com.discord",
        "com.zhiliaoapp.musically",
        "com.spotify.music",
        "com.google.android.youtube",
    )

    private val packageLookup: Map<String, BankEntry> by lazy {
        buildMap {
            for (bank in BANKS) {
                for (pkg in bank.packages) {
                    put(pkg.lowercase(), bank)
                }
            }
        }
    }

    val ALL_PACKAGES: Set<String> by lazy {
        BANKS.flatMap { it.packages }.toSet()
    }

    val ALL_BANK_IDS: Set<String> by lazy {
        BANKS.map { it.id }.toSet()
    }

    val BANK_COUNT: Int get() = BANKS.size

    val PACKAGE_COUNT: Int get() = ALL_PACKAGES.size

    fun findByPackage(packageName: String?): BankEntry? {
        if (packageName.isNullOrBlank()) return null
        return packageLookup[packageName.trim().lowercase()]
    }

    fun findById(id: String?): BankEntry? {
        if (id.isNullOrBlank()) return null
        return BANKS.firstOrNull { it.id == id }
    }

    fun inferBankNameFromText(rawText: String): String? {
        val text = rawText.lowercase()
        val keywords = listOf(
            "nubank" to "Nubank",
            "nu pagamentos" to "Nubank",
            "banco inter" to "Banco Inter",
            "neon" to "Neon",
            "pagbank" to "PagBank / PagSeguro",
            "pagseguro" to "PagBank / PagSeguro",
            "mercado pago" to "Mercado Pago",
            "mercadopago" to "Mercado Pago",
            "picpay" to "PicPay",
            "itaú" to "Itaú",
            "itau" to "Itaú",
            "bradesco" to "Bradesco",
            "santander" to "Santander",
            "caixa" to "Caixa",
            "banco do brasil" to "Banco do Brasil",
            "c6 bank" to "C6 Bank",
            "c6bank" to "C6 Bank",
            "sicredi" to "Sicredi",
            "sicoob" to "Sicoob",
            "banco pan" to "Banco Pan",
            "btg" to "BTG Pactual",
            "cora" to "Cora",
            "asaas" to "Asaas",
            "infinitepay" to "InfinitePay",
            "stone" to "Stone / Ton",
            "gerencianet" to "Efí / Gerencianet",
            "will bank" to "Will Bank",
            "banco original" to "Banco Original",
            "agibank" to "Agibank",
            "banrisul" to "Banrisul",
            "bs2" to "BS2",
            "sofisa" to "Sofisa Direto",
            "daycoval" to "Daycoval",
            "recargapay" to "RecargaPay",
            "99pay" to "99Pay",
            "ame digital" to "Ame Digital",
            "sumup" to "SumUp Bank",
            "safra" to "Banco Safra",
            "nomad" to "Nomad",
            "wise" to "Wise",
            "digio" to "Digio",
            "unicred" to "Unicred",
            "banco do nordeste" to "Banco do Nordeste",
            "banco de brasília" to "BRB",
            "banco de brasilia" to "BRB",
            "brb" to "BRB",
            "banestes" to "Banestes",
        )
        return keywords.firstOrNull { (k, _) -> text.contains(k) }?.second
    }
}
