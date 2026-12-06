package com.newlauncher.firevpn.ui

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.abs

/**
 * Gerador QR Code 100% offline (ISO/IEC 18004, modo Byte, ECC L, versões 1..6)
 * usado na tela de ativação para abrir `https://nossacidade.site/firevpn` sem dependências externas.
 */
object FireVpnQrRenderer {

    private data class VersionSpec(
        val version: Int,
        val size: Int,
        val totalCodewords: Int,
        val blocks: Int,
        val dataPerBlock: Int,
        val eccPerBlock: Int,
        val alignmentCenters: IntArray
    ) {
        val totalDataCodewords: Int get() = blocks * dataPerBlock
        val maxPayloadBytes: Int get() = totalDataCodewords - 2
    }

    private val SPECS = arrayOf(
        VersionSpec(1, 21, 26, 1, 19, 7, intArrayOf()),
        VersionSpec(2, 25, 44, 1, 34, 10, intArrayOf(6, 18)),
        VersionSpec(3, 29, 70, 1, 55, 15, intArrayOf(6, 22)),
        VersionSpec(4, 33, 100, 1, 80, 20, intArrayOf(6, 26)),
        VersionSpec(5, 37, 134, 1, 108, 26, intArrayOf(6, 30)),
        VersionSpec(6, 41, 172, 2, 68, 18, intArrayOf(6, 34))
    )

    private val FORMAT_INFO_L = intArrayOf(0x77C4, 0x72F3, 0x7DAA, 0x789D, 0x662F, 0x6318, 0x6C41, 0x6976)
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
        for (i in 255 until 512) GF_EXP[i] = GF_EXP[i - 255]
    }

    fun render(text: String, pixelSize: Int = 280): Bitmap {
        val matrix = encode(text)
        val modules = matrix.size
        val qz = 4
        val total = modules + qz * 2
        val scale = (pixelSize / total).coerceAtLeast(4)
        val size = total * scale
        val pixels = IntArray(size * size) { Color.WHITE }
        for (r in 0 until modules) {
            for (c in 0 until modules) {
                if (!matrix[r][c]) continue
                val sy = (r + qz) * scale
                val sx = (c + qz) * scale
                for (dy in 0 until scale) {
                    val off = (sy + dy) * size + sx
                    for (dx in 0 until scale) pixels[off + dx] = Color.BLACK
                }
            }
        }
        return Bitmap.createBitmap(size, size, Bitmap.Config.RGB_565).apply {
            setPixels(pixels, 0, size, 0, 0, size, size)
        }
    }

    internal fun encode(text: String): Array<BooleanArray> {
        val bytes = text.toByteArray(Charsets.UTF_8)
        val spec = SPECS.firstOrNull { bytes.size <= it.maxPayloadBytes } ?: SPECS.last()
        val payload = if (bytes.size > spec.maxPayloadBytes) bytes.copyOf(spec.maxPayloadBytes) else bytes

        val dataCodewords = buildDataCodewords(payload, spec)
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
        drawFormatBits(bestMatrix, FORMAT_INFO_L[bestMask])
        return bestMatrix
    }

    private fun buildDataCodewords(payload: ByteArray, spec: VersionSpec): IntArray {
        val totalDataBytes = spec.totalDataCodewords
        val bits = ArrayList<Int>(totalDataBytes * 8)
        fun appendBits(value: Int, count: Int) {
            for (i in count - 1 downTo 0) bits.add((value ushr i) and 1)
        }
        appendBits(0b0100, 4)
        appendBits(payload.size, 8)
        for (b in payload) appendBits(b.toInt() and 0xFF, 8)
        repeat(minOf(4, totalDataBytes * 8 - bits.size)) { bits.add(0) }
        while (bits.size % 8 != 0) bits.add(0)

        val out = IntArray(totalDataBytes)
        var byteIdx = 0
        var bitIdx = 0
        while (bitIdx < bits.size && byteIdx < totalDataBytes) {
            var v = 0
            for (k in 0 until 8) v = (v shl 1) or bits[bitIdx++]
            out[byteIdx++] = v
        }
        var toggle = true
        while (byteIdx < totalDataBytes) {
            out[byteIdx++] = if (toggle) 0xEC else 0x11
            toggle = !toggle
        }
        return out
    }

    private fun interleaveWithEcc(data: IntArray, spec: VersionSpec): IntArray {
        val dataBlocks = ArrayList<IntArray>(spec.blocks)
        var offset = 0
        repeat(spec.blocks) {
            dataBlocks.add(IntArray(spec.dataPerBlock) { i -> data[offset + i] })
            offset += spec.dataPerBlock
        }
        val gen = rsGeneratorPoly(spec.eccPerBlock)
        val eccBlocks = dataBlocks.map { block -> rsComputeRemainder(block, gen) }
        val out = IntArray(spec.totalCodewords)
        var idx = 0
        for (i in 0 until spec.dataPerBlock) {
            for (block in dataBlocks) out[idx++] = block[i]
        }
        for (i in 0 until spec.eccPerBlock) {
            for (ecc in eccBlocks) out[idx++] = ecc[i]
        }
        return out
    }

    private fun gfMul(a: Int, b: Int): Int = if (a == 0 || b == 0) 0 else GF_EXP[GF_LOG[a] + GF_LOG[b]]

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
            if (factor != 0) for (i in 0 until degree) rem[i] = rem[i] xor gfMul(gen[i + 1], factor)
        }
        return rem
    }

    private fun drawFunctionPatterns(spec: VersionSpec, modules: Array<BooleanArray>, isFunction: Array<BooleanArray>) {
        val size = spec.size
        fun setFunc(r: Int, c: Int, dark: Boolean) {
            if (r in 0 until size && c in 0 until size) {
                modules[r][c] = dark
                isFunction[r][c] = true
            }
        }
        fun drawFinder(top: Int, left: Int) {
            for (dr in -1..7) for (dc in -1..7) {
                val r = top + dr; val c = left + dc
                if (r !in 0 until size || c !in 0 until size) continue
                val inBox = dr in 0..6 && dc in 0..6
                setFunc(r, c, inBox && (dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr in 2..4 && dc in 2..4)))
            }
        }
        drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0)
        for (i in 8 until size - 8) { setFunc(6, i, i % 2 == 0); setFunc(i, 6, i % 2 == 0) }
        for (cy in spec.alignmentCenters) for (cx in spec.alignmentCenters) {
            if ((cy == 6 && cx == 6) || (cy == 6 && cx == size - 7) || (cy == size - 7 && cx == 6)) continue
            for (dr in -2..2) for (dc in -2..2) setFunc(cy + dr, cx + dc, maxOf(abs(dr), abs(dc)) != 1)
        }
        for (i in 0..8) if (i != 6) { setFunc(8, i, false); setFunc(i, 8, false) }
        for (i in 0..7) { setFunc(8, size - 1 - i, false); setFunc(size - 1 - i, 8, false) }
        setFunc(4 * spec.version + 9, 8, true)
    }

    private fun placeCodewords(codewords: IntArray, modules: Array<BooleanArray>, isFunction: Array<BooleanArray>) {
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
                        val dark = if (bitIndex < totalBits) ((codewords[bitIndex ushr 3] ushr (7 - (bitIndex and 7))) and 1) != 0 else false
                        modules[row][c] = dark
                        bitIndex++
                    }
                }
            }
            upward = !upward; col -= 2
        }
    }

    private fun applyMask(modules: Array<BooleanArray>, isFunction: Array<BooleanArray>, mask: Int) {
        val size = modules.size
        for (r in 0 until size) for (c in 0 until size) {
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

    private fun drawFormatBits(modules: Array<BooleanArray>, formatBits: Int) {
        val size = modules.size
        fun bit(i: Int) = ((formatBits ushr i) and 1) != 0
        for (i in 0..5) modules[8][i] = bit(14 - i)
        modules[8][7] = bit(8); modules[8][8] = bit(7); modules[7][8] = bit(6)
        for (i in 9..14) modules[14 - i][8] = bit(14 - i)
        for (i in 0..7) modules[8][size - 1 - i] = bit(i)
        for (i in 0..6) modules[size - 1 - i][8] = bit(14 - i)
    }

    private fun computePenalty(m: Array<BooleanArray>): Int {
        val size = m.size
        var p = 0
        for (r in 0 until size) {
            var run = 1
            for (c in 1 until size) if (m[r][c] == m[r][c - 1]) run++ else { if (run >= 5) p += 3 + (run - 5); run = 1 }
            if (run >= 5) p += 3 + (run - 5)
        }
        for (c in 0 until size) {
            var run = 1
            for (r in 1 until size) if (m[r][c] == m[r - 1][c]) run++ else { if (run >= 5) p += 3 + (run - 5); run = 1 }
            if (run >= 5) p += 3 + (run - 5)
        }
        return p
    }
}
