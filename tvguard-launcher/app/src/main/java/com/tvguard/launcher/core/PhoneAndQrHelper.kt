package com.tvguard.launcher.core

/**
 * Formatação brasileira de telefone/WhatsApp + gerador de QR Code offline (ISO/IEC 18004, versões 1..6, ECC L)
 * em Kotlin puro, zero dependências externas.
 */
object PhoneAndQrHelper {

    fun extractDigits(raw: String?): String {
        return raw.orEmpty().filter { it.isDigit() }
    }

    fun formatBrazilianPhone(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return ""
        val digits = extractDigits(trimmed)
        val local = if (digits.startsWith("55") && digits.length in 12..13) {
            digits.substring(2)
        } else {
            digits
        }
        return when (local.length) {
            11 -> "(${local.substring(0, 2)}) ${local.substring(2, 7)}-${local.substring(7)}"
            10 -> "(${local.substring(0, 2)}) ${local.substring(2, 6)}-${local.substring(6)}"
            else -> trimmed
        }
    }

    fun buildWhatsAppUrl(rawContact: String?): String? {
        val trimmed = rawContact?.trim().orEmpty()
        if (trimmed.startsWith("https://", ignoreCase = true)) return trimmed
        val digits = extractDigits(trimmed)
        return when {
            digits.length in 10..11 -> "https://wa.me/55$digits"
            digits.startsWith("55") && digits.length in 12..13 -> "https://wa.me/$digits"
            else -> null
        }
    }

    fun resolveQrPayload(supportContact: String?, fallbackText: String = "TVGuard Smart TV"): String {
        val wa = buildWhatsAppUrl(supportContact)
        if (!wa.isNullOrEmpty()) return wa
        val cleaned = supportContact?.trim().orEmpty()
        return if (cleaned.isNotEmpty()) cleaned.take(90) else fallbackText
    }
}

/**
 * Codificador QR Code compacto (ISO/IEC 18004, modo Byte, nível ECC L, versões 1 a 6).
 * Produz matriz quadrada booleana (true = módulo escuro) pronta para renderizar em Bitmap.
 */
object MiniQrEncoder {

    private data class VersionSpec(
        val version: Int,
        val size: Int,
        val totalCodewords: Int,
        val numBlocks: Int,
        val dataPerBlock: Int,
        val eccPerBlock: Int,
        val alignmentCenters: IntArray
    )

    private val SPECS = arrayOf(
        VersionSpec(1, 21, 26, 1, 19, 7, intArrayOf()),
        VersionSpec(2, 25, 44, 1, 34, 10, intArrayOf(6, 18)),
        VersionSpec(3, 29, 70, 1, 55, 15, intArrayOf(6, 22)),
        VersionSpec(4, 33, 100, 1, 80, 20, intArrayOf(6, 26)),
        VersionSpec(5, 37, 134, 1, 108, 26, intArrayOf(6, 30)),
        VersionSpec(6, 41, 172, 2, 68, 18, intArrayOf(6, 34))
    )

    // Pré-calculado para ECC Level L (01) com máscaras 0..7 após BCH(15,5) XOR 0x5412
    private val FORMAT_INFO_L = intArrayOf(
        0x77C4, 0x72F3, 0x7DAA, 0x789D, 0x662F, 0x6318, 0x6C41, 0x6976
    )

    private val GF_EXP = IntArray(512)
    private val GF_LOG = IntArray(256)

    init {
        var x = 1
        for (i in 0 until 255) {
            GF_EXP[i] = x
            GF_LOG[x] = i
            x = x shl 1
            if (x and 0x100 != 0) x = x xor 0x11D
        }
        for (i in 255 until 512) {
            GF_EXP[i] = GF_EXP[i - 255]
        }
    }

    fun encode(text: String): Array<BooleanArray> {
        val bytes = text.toByteArray(Charsets.UTF_8)
        // Overhead do modo Byte (4 bits) + tamanho (8 bits) + terminador (4 bits) = 2 bytes
        val spec = SPECS.firstOrNull { bytes.size + 2 <= it.numBlocks * it.dataPerBlock }
            ?: SPECS.last()
        val maxBytes = spec.numBlocks * spec.dataPerBlock - 2
        val payload = if (bytes.size > maxBytes) bytes.copyOf(maxBytes) else bytes

        val dataCodewords = buildDataCodewords(payload, spec.numBlocks * spec.dataPerBlock)
        val finalCodewords = interleaveWithEcc(dataCodewords, spec)

        val size = spec.size
        val modules = Array(size) { BooleanArray(size) }
        val isFunction = Array(size) { BooleanArray(size) }

        drawFunctionPatterns(spec, modules, isFunction)
        placeCodewords(finalCodewords, modules, isFunction)

        var bestMask = 0
        var bestPenalty = Int.MAX_VALUE
        var bestMatrix = modules
        for (mask in 0..7) {
            val candidate = Array(size) { r -> modules[r].clone() }
            applyMask(candidate, isFunction, mask)
            drawFormatBits(candidate, FORMAT_INFO_L[mask])
            val penalty = computePenalty(candidate)
            if (penalty < bestPenalty) {
                bestPenalty = penalty
                bestMask = mask
                bestMatrix = candidate
            }
        }
        // Garante que format bits do bestMask estejam escritos
        drawFormatBits(bestMatrix, FORMAT_INFO_L[bestMask])
        return bestMatrix
    }

    private fun buildDataCodewords(payload: ByteArray, totalDataBytes: Int): IntArray {
        val bits = ArrayList<Int>(totalDataBytes * 8)
        fun appendBits(value: Int, count: Int) {
            for (i in count - 1 downTo 0) {
                bits.add((value ushr i) and 1)
            }
        }
        // Modo Byte = 0100
        appendBits(0b0100, 4)
        // Contagem de caracteres (8 bits para versões 1..9)
        appendBits(payload.size, 8)
        for (b in payload) {
            appendBits(b.toInt() and 0xFF, 8)
        }
        val capacityBits = totalDataBytes * 8
        val terminatorLen = minOf(4, capacityBits - bits.size)
        repeat(terminatorLen) { bits.add(0) }
        while (bits.size % 8 != 0) bits.add(0)

        val out = IntArray(totalDataBytes)
        var byteIdx = 0
        var bitIdx = 0
        while (bitIdx < bits.size && byteIdx < totalDataBytes) {
            var v = 0
            for (k in 0 until 8) {
                v = (v shl 1) or bits[bitIdx++]
            }
            out[byteIdx++] = v
        }
        var padToggle = true
        while (byteIdx < totalDataBytes) {
            out[byteIdx++] = if (padToggle) 0xEC else 0x11
            padToggle = !padToggle
        }
        return out
    }

    private fun interleaveWithEcc(data: IntArray, spec: VersionSpec): IntArray {
        val dataBlocks = Array(spec.numBlocks) { b ->
            IntArray(spec.dataPerBlock) { i -> data[b * spec.dataPerBlock + i] }
        }
        val gen = rsGeneratorPoly(spec.eccPerBlock)
        val eccBlocks = Array(spec.numBlocks) { b -> rsComputeRemainder(dataBlocks[b], gen) }

        val out = IntArray(spec.totalCodewords)
        var idx = 0
        for (i in 0 until spec.dataPerBlock) {
            for (b in 0 until spec.numBlocks) {
                out[idx++] = dataBlocks[b][i]
            }
        }
        for (i in 0 until spec.eccPerBlock) {
            for (b in 0 until spec.numBlocks) {
                out[idx++] = eccBlocks[b][i]
            }
        }
        return out
    }

    private fun gfMul(a: Int, b: Int): Int {
        if (a == 0 || b == 0) return 0
        return GF_EXP[GF_LOG[a] + GF_LOG[b]]
    }

    private fun rsGeneratorPoly(degree: Int): IntArray {
        var poly = intArrayOf(1)
        for (i in 0 until degree) {
            val next = IntArray(poly.size + 1)
            val root = GF_EXP[i]
            for (j in poly.indices) {
                next[j] = next[j] xor poly[j]
                next[j + 1] = next[j + 1] xor gfMul(poly[j], root)
            }
            poly = next
        }
        return poly
    }

    private fun rsComputeRemainder(data: IntArray, gen: IntArray): IntArray {
        val degree = gen.size - 1
        val rem = IntArray(degree)
        for (b in data) {
            val factor = b xor rem[0]
            System.arraycopy(rem, 1, rem, 0, degree - 1)
            rem[degree - 1] = 0
            if (factor != 0) {
                for (i in 0 until degree) {
                    rem[i] = rem[i] xor gfMul(gen[i + 1], factor)
                }
            }
        }
        return rem
    }

    private fun drawFunctionPatterns(
        spec: VersionSpec,
        modules: Array<BooleanArray>,
        isFunction: Array<BooleanArray>
    ) {
        val size = spec.size
        fun setFunc(r: Int, c: Int, dark: Boolean) {
            if (r in 0 until size && c in 0 until size) {
                modules[r][c] = dark
                isFunction[r][c] = true
            }
        }

        // Finder patterns + separadores
        fun drawFinder(top: Int, left: Int) {
            for (dr in -1..7) {
                for (dc in -1..7) {
                    val r = top + dr
                    val c = left + dc
                    if (r !in 0 until size || c !in 0 until size) continue
                    val inBox = dr in 0..6 && dc in 0..6
                    val dark = inBox && (
                        dr == 0 || dr == 6 || dc == 0 || dc == 6 ||
                            (dr in 2..4 && dc in 2..4)
                        )
                    setFunc(r, c, dark)
                }
            }
        }
        drawFinder(0, 0)
        drawFinder(0, size - 7)
        drawFinder(size - 7, 0)

        // Timing patterns
        for (i in 8 until size - 8) {
            setFunc(6, i, i % 2 == 0)
            setFunc(i, 6, i % 2 == 0)
        }

        // Alignment patterns
        val centers = spec.alignmentCenters
        for (cy in centers) {
            for (cx in centers) {
                if ((cy == 6 && cx == 6) ||
                    (cy == 6 && cx == size - 7) ||
                    (cy == size - 7 && cx == 6)
                ) continue
                for (dr in -2..2) {
                    for (dc in -2..2) {
                        val dist = maxOf(kotlin.math.abs(dr), kotlin.math.abs(dc))
                        setFunc(cy + dr, cx + dc, dist != 1)
                    }
                }
            }
        }

        // Reserva áreas de Format Info + Dark module
        for (i in 0..8) {
            if (i != 6) {
                setFunc(8, i, false)
                setFunc(i, 8, false)
            }
        }
        for (i in 0..7) {
            setFunc(8, size - 1 - i, false)
            setFunc(size - 1 - i, 8, false)
        }
        setFunc(4 * spec.version + 9, 8, true)
    }

    private fun placeCodewords(
        codewords: IntArray,
        modules: Array<BooleanArray>,
        isFunction: Array<BooleanArray>
    ) {
        val size = modules.size
        var bitIndex = 0
        val totalBits = codewords.size * 8
        var upward = true
        var col = size - 1
        while (col > 0) {
            if (col == 6) col--
            for (step in 0 until size) {
                val row = if (upward) size - 1 - step else step
                for (dx in 0..1) {
                    val c = col - dx
                    if (!isFunction[row][c]) {
                        val dark = if (bitIndex < totalBits) {
                            val cw = codewords[bitIndex ushr 3]
                            ((cw ushr (7 - (bitIndex and 7))) and 1) != 0
                        } else {
                            false
                        }
                        modules[row][c] = dark
                        bitIndex++
                    }
                }
            }
            upward = !upward
            col -= 2
        }
    }

    private fun applyMask(
        modules: Array<BooleanArray>,
        isFunction: Array<BooleanArray>,
        mask: Int
    ) {
        val size = modules.size
        for (r in 0 until size) {
            for (c in 0 until size) {
                if (isFunction[r][c]) continue
                val invert = when (mask) {
                    0 -> (r + c) % 2 == 0
                    1 -> r % 2 == 0
                    2 -> c % 3 == 0
                    3 -> (r + c) % 3 == 0
                    4 -> ((r / 2) + (c / 3)) % 2 == 0
                    5 -> ((r * c) % 2) + ((r * c) % 3) == 0
                    6 -> (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
                    else -> (((r + c) % 2) + ((r * c) % 3)) % 2 == 0
                }
                if (invert) modules[r][c] = !modules[r][c]
            }
        }
    }

    private fun drawFormatBits(modules: Array<BooleanArray>, formatBits: Int) {
        val size = modules.size
        fun bit(i: Int) = ((formatBits ushr i) and 1) != 0

        for (i in 0..5) modules[8][i] = bit(14 - i)
        modules[8][7] = bit(8)
        modules[8][8] = bit(7)
        modules[7][8] = bit(6)
        for (i in 9..14) modules[14 - i][8] = bit(14 - i)

        for (i in 0..7) modules[8][size - 1 - i] = bit(i)
        for (i in 0..6) modules[size - 1 - i][8] = bit(14 - i)
    }

    private fun computePenalty(m: Array<BooleanArray>): Int {
        val size = m.size
        var penalty = 0
        // Regra 1: linhas/colunas com >= 5 módulos iguais seguidos
        for (r in 0 until size) {
            var runLen = 1
            for (c in 1 until size) {
                if (m[r][c] == m[r][c - 1]) {
                    runLen++
                } else {
                    if (runLen >= 5) penalty += 3 + (runLen - 5)
                    runLen = 1
                }
            }
            if (runLen >= 5) penalty += 3 + (runLen - 5)
        }
        for (c in 0 until size) {
            var runLen = 1
            for (r in 1 until size) {
                if (m[r][c] == m[r - 1][c]) {
                    runLen++
                } else {
                    if (runLen >= 5) penalty += 3 + (runLen - 5)
                    runLen = 1
                }
            }
            if (runLen >= 5) penalty += 3 + (runLen - 5)
        }
        // Regra 2: blocos 2x2 da mesma cor
        for (r in 0 until size - 1) {
            for (c in 0 until size - 1) {
                val color = m[r][c]
                if (m[r][c + 1] == color && m[r + 1][c] == color && m[r + 1][c + 1] == color) {
                    penalty += 3
                }
            }
        }
        return penalty
    }
}
