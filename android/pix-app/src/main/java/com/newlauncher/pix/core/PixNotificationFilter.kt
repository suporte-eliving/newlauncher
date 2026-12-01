package com.newlauncher.pix.core

import java.security.MessageDigest
import java.text.Normalizer
import java.util.Locale

enum class FilterVerdict {
    ACCEPTED,
    IGNORED_OUTGOING,
    IGNORED_DUPLICATE,
    IGNORED_UNRELATED,
}

data class NotificationPayload(
    val packageName: String,
    val title: String,
    val text: String,
    val combinedText: String,
    val bankName: String,
    val amountBrl: Double?,
    val fingerprint: String,
)

data class FilterDecision(
    val verdict: FilterVerdict,
    val reason: String,
    val payload: NotificationPayload?,
    val isFromKnownBank: Boolean,
)

object NotificationTextExtractor {

    /**
     * Unifica título, texto, bigText, subText e linhas sem duplicar conteúdo idêntico ou prefixado.
     */
    fun combineFields(
        title: String?,
        text: String?,
        bigText: String?,
        subText: String?,
        textLines: List<String> = emptyList(),
    ): Triple<String, String, String> {
        val cleanTitle = title?.trim().orEmpty()
        val cleanText = text?.trim().orEmpty()
        val cleanBig = bigText?.trim().orEmpty()
        val cleanSub = subText?.trim().orEmpty()

        val primaryBody = when {
            cleanBig.isNotEmpty() && cleanText.isNotEmpty() -> {
                if (cleanBig.contains(cleanText, ignoreCase = true)) {
                    cleanBig
                } else if (cleanText.contains(cleanBig, ignoreCase = true)) {
                    cleanText
                } else {
                    "$cleanText\n$cleanBig"
                }
            }
            cleanBig.isNotEmpty() -> cleanBig
            else -> cleanText
        }

        val orderedParts = mutableListOf<String>()
        fun addUnique(part: String) {
            val trimmed = part.trim()
            if (trimmed.isEmpty()) return
            val alreadyCovered = orderedParts.any { existing ->
                existing.equals(trimmed, ignoreCase = true) ||
                    existing.contains(trimmed, ignoreCase = true)
            }
            if (!alreadyCovered) {
                orderedParts.add(trimmed)
            }
        }

        addUnique(cleanTitle)
        addUnique(primaryBody)
        addUnique(cleanSub)
        for (line in textLines) {
            addUnique(line)
        }

        val combined = orderedParts.joinToString(" - ")
        return Triple(cleanTitle, primaryBody, combined)
    }
}

class NotificationDeduplicator(
    private val windowMs: Long = 60_000L,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    private val seen = LinkedHashMap<String, Long>()

    @Synchronized
    fun isDuplicateAndRecord(fingerprint: String): Boolean {
        val now = clock()
        pruneExpired(now)
        val previous = seen[fingerprint]
        if (previous != null && (now - previous) < windowMs) {
            return true
        }
        seen[fingerprint] = now
        return false
    }

    @Synchronized
    fun clear() {
        seen.clear()
    }

    private fun pruneExpired(now: Long) {
        val iterator = seen.entries.iterator()
        while (iterator.hasNext()) {
            val entry = iterator.next()
            if ((now - entry.value) >= windowMs) {
                iterator.remove()
            }
        }
        if (seen.size > 500) {
            val oldest = seen.entries.iterator()
            repeat(seen.size - 500) {
                if (oldest.hasNext()) {
                    oldest.next()
                    oldest.remove()
                }
            }
        }
    }

    companion object {
        fun computeFingerprint(packageName: String, title: String, text: String): String {
            val canonical = "${packageName.trim().lowercase(Locale.ROOT)}|${title.trim()}|${text.trim()}"
            val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }
        }
    }
}

class PixNotificationFilter(
    private val deduplicator: NotificationDeduplicator = NotificationDeduplicator(),
) {

    companion object {
        private val OUTGOING_SIGNALS: List<Pair<String, String>> = listOf(
            "transferencia enviada" to "OUTGOING_TRANSFER",
            "pix enviado" to "OUTGOING_PIX",
            "voce enviou" to "OUTGOING_USER_SENT",
            "voce transferiu" to "OUTGOING_USER_TRANSFERRED",
            "voce pagou" to "OUTGOING_USER_PAID",
            "estorno enviado" to "OUTGOING_REFUND",
            "pagamento efetuado" to "OUTGOING_PAYMENT",
            "pagamento realizado" to "OUTGOING_PAYMENT",
            "compra aprovada" to "CARD_PURCHASE",
            "compra no debito" to "CARD_PURCHASE",
            "compra no credito" to "CARD_PURCHASE",
            "boleto pago" to "OUTGOING_BOLETO",
            "saque realizado" to "OUTGOING_WITHDRAWAL",
            "fatura" to "BILL_OR_INVOICE",
            "agendado" to "SCHEDULED_PAYMENT",
            "agendamento" to "SCHEDULED_PAYMENT",
            "cancelado" to "CANCELLED_PAYMENT",
            "cashback" to "CASHBACK_PROMO",
            "promocao" to "PROMO_NOTIFICATION",
            "cupom" to "PROMO_NOTIFICATION",
            "desconto" to "PROMO_NOTIFICATION",
            "emprestimo" to "LOAN_OFFER",
            "limite disponivel" to "CREDIT_LIMIT_PROMO",
            "enviou" to "OUTGOING_VERB_ENVIOU",
            "enviado" to "OUTGOING_VERB_ENVIADO",
            "pagou" to "OUTGOING_VERB_PAGOU",
        )

        private val INCOMING_SIGNALS: List<String> = listOf(
            "transferencia recebida",
            "pix recebido",
            "pagamento recebido",
            "deposito recebido",
            "credito pix",
            "pix creditado",
            "recebimento de pix",
            "recebimento pix",
            "valor creditado",
            "voce recebeu",
            "entrou na sua conta",
            "entrou em sua conta",
            "dinheiro recebido",
            "valor recebido",
            "recebeu um pix",
            "recebeu uma transferencia",
            "recebeu",
            "recebido",
            "recebida",
        )

        private val ENVIADO_POR_REGEX = Regex("\\benviad[oa]\\s+por\\b")
        private val PIX_KEYWORD_REGEX = Regex("\\bpix\\b|transferencia\\s+recebida|credito\\s+pix")
        private val BRL_WITH_SYMBOL_REGEX = Regex(
            "R\\$\\s*(\\d{1,3}(?:\\.\\d{3})+,\\d{2}|\\d+,\\d{2}|\\d+\\.\\d{2}|\\d{1,6})(?!\\d)",
            RegexOption.IGNORE_CASE,
        )
        private val BR_DECIMAL_REGEX = Regex("\\b(\\d{1,3}(?:\\.\\d{3})+,\\d{2}|\\d+,\\d{2})\\b")
        private val DOT_DECIMAL_REGEX = Regex("\\b(\\d+\\.\\d{2})\\b")

        fun stripAccentsLower(input: String): String {
            val normalized = Normalizer.normalize(input, Normalizer.Form.NFD)
            val sb = StringBuilder(normalized.length)
            for (ch in normalized) {
                val type = Character.getType(ch)
                if (type != Character.NON_SPACING_MARK.toInt()) {
                    sb.append(ch.lowercaseChar())
                }
            }
            return sb.toString()
        }

        fun parseBrlAmount(rawText: String, requireExplicitSymbol: Boolean = false): Double? {
            val withSymbol = BRL_WITH_SYMBOL_REGEX.find(rawText)?.groupValues?.getOrNull(1)
            if (withSymbol != null) {
                val parsed = convertNumericString(withSymbol)
                if (parsed != null && parsed > 0.0) return parsed
            }
            if (requireExplicitSymbol) return null

            val brDec = BR_DECIMAL_REGEX.find(rawText)?.groupValues?.getOrNull(1)
            if (brDec != null) {
                val parsed = convertNumericString(brDec)
                if (parsed != null && parsed > 0.0) return parsed
            }

            val dotDec = DOT_DECIMAL_REGEX.find(rawText)?.groupValues?.getOrNull(1)
            if (dotDec != null) {
                val parsed = convertNumericString(dotDec)
                if (parsed != null && parsed > 0.0) return parsed
            }
            return null
        }

        private fun convertNumericString(raw: String): Double? {
            val trimmed = raw.trim()
            val normalized = if (trimmed.contains(',')) {
                trimmed.replace(".", "").replace(',', '.')
            } else {
                trimmed
            }
            val value = normalized.toDoubleOrNull() ?: return null
            if (!value.isFinite() || value <= 0.0) return null
            return Math.round(value * 100.0) / 100.0
        }

        fun formatBrl(amount: Double): String {
            return String.format(Locale("pt", "BR"), "R$ %,.2f", amount)
        }
    }

    fun evaluate(
        packageName: String,
        title: String?,
        text: String?,
        bigText: String? = null,
        subText: String? = null,
        textLines: List<String> = emptyList(),
        enabledBankIds: Set<String> = BrazilianBanksCatalog.ALL_BANK_IDS,
        universalModeEnabled: Boolean = true,
        selfPackageName: String = "com.newlauncher.pix",
    ): FilterDecision {
        val pkg = packageName.trim()
        val pkgLower = pkg.lowercase(Locale.ROOT)
        if (pkgLower.isEmpty() || pkgLower == selfPackageName.lowercase(Locale.ROOT) || pkgLower == "$selfPackageName.debug".lowercase(Locale.ROOT)) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "SELF_OR_EMPTY_PACKAGE", null, false)
        }

        val (cleanTitle, cleanBody, combinedText) = NotificationTextExtractor.combineFields(
            title = title,
            text = text,
            bigText = bigText,
            subText = subText,
            textLines = textLines,
        )
        if (combinedText.isBlank()) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "EMPTY_TEXT", null, false)
        }

        val knownBank = BrazilianBanksCatalog.findByPackage(pkg)
        val isKnownBankEnabled = knownBank != null && enabledBankIds.contains(knownBank.id)
        val isEmailAlert = knownBank?.isEmailAlertApp == true

        if (knownBank != null && !isKnownBankEnabled) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "BANK_DISABLED_BY_USER", null, true)
        }

        val isUniversalCandidate = knownBank == null &&
            universalModeEnabled &&
            !BrazilianBanksCatalog.UNIVERSAL_EXCLUDED_PACKAGES.contains(pkgLower)

        if (!isKnownBankEnabled && !isUniversalCandidate) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "PACKAGE_NOT_MONITORED", null, false)
        }

        val normalized = stripAccentsLower(combinedText)
        val hasIncomingSignal = INCOMING_SIGNALS.any { normalized.contains(it) }
        val requiresStrictPixAndSymbol = isEmailAlert || isUniversalCandidate

        val bankName = when {
            knownBank != null && !isEmailAlert -> knownBank.displayName
            else -> BrazilianBanksCatalog.inferBankNameFromText(combinedText)
                ?: knownBank?.displayName
                ?: "Outro Banco"
        }

        val fingerprint = NotificationDeduplicator.computeFingerprint(pkgLower, cleanTitle, cleanBody.ifEmpty { combinedText })
        val amountCandidate = parseBrlAmount(combinedText, requireExplicitSymbol = requiresStrictPixAndSymbol)
        val payload = NotificationPayload(
            packageName = pkg,
            title = cleanTitle,
            text = cleanBody.ifEmpty { combinedText },
            combinedText = combinedText,
            bankName = bankName,
            amountBrl = amountCandidate,
            fingerprint = fingerprint,
        )

        // 1) Bloqueio estrito contra PIX enviado, compra, fatura, cashback e promoções
        for ((needle, reason) in OUTGOING_SIGNALS) {
            if (
                (needle == "enviado" || needle == "enviou") &&
                ENVIADO_POR_REGEX.containsMatchIn(normalized) &&
                hasIncomingSignal
            ) {
                continue
            }
            if (normalized.contains(needle)) {
                return FilterDecision(
                    verdict = FilterVerdict.IGNORED_OUTGOING,
                    reason = reason,
                    payload = payload,
                    isFromKnownBank = isKnownBankEnabled && !isEmailAlert,
                )
            }
        }

        // 2) Modo Universal e Apps de E-mail exigem menção explícita a PIX/transferência recebida + valor R$
        if (requiresStrictPixAndSymbol) {
            val hasPixMention = PIX_KEYWORD_REGEX.containsMatchIn(normalized)
            if (!hasPixMention) {
                return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "NO_PIX_KEYWORD_STRICT", null, false)
            }
        }

        // 3) Exige sinal inequívoco de entrada de valor
        if (!hasIncomingSignal) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "NO_INCOMING_SIGNAL", null, isKnownBankEnabled)
        }

        // 4) Exige valor válido > 0
        if (amountCandidate == null || amountCandidate <= 0.0) {
            return FilterDecision(FilterVerdict.IGNORED_UNRELATED, "AMOUNT_NOT_FOUND", null, isKnownBankEnabled)
        }

        // 5) Deduplicação de 60 segundos por SHA-256(package|title|text)
        if (deduplicator.isDuplicateAndRecord(fingerprint)) {
            return FilterDecision(FilterVerdict.IGNORED_DUPLICATE, "DUPLICATE_WITHIN_60S", payload, isKnownBankEnabled)
        }

        return FilterDecision(
            verdict = FilterVerdict.ACCEPTED,
            reason = "INCOMING_PIX_CONFIRMED",
            payload = payload,
            isFromKnownBank = isKnownBankEnabled,
        )
    }
}
