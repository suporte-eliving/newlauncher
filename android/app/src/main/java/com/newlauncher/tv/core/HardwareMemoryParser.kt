package com.newlauncher.tv.core

import java.io.File

data class ParsedMemInfoKb(
    val memTotalKb: Long? = null,
    val memAvailableKb: Long? = null,
    val memFreeKb: Long? = null
)

data class ResolvedRamMb(
    val totalMb: Long,
    val freeMb: Long,
    val spoofedDetected: Boolean
)

/**
 * Leitor e normalizador puro de memória RAM real para TV Boxes Android (API 21–35).
 *
 * Em firmwares chineses modificados (ex.: Rockchip `Smx68` Android 7.1 32-bit `armeabi-v7a`),
 * `ActivityManager.MemoryInfo.totalMem` frequentemente reporta valores falsos como `131072 MB`
 * (128 GB) em hardware real de 1 GB.
 *
 * Esta classe prioriza `MemTotal:` de `/proc/meminfo` e aplica sanity check seguro para
 * arquitetura 32-bit vs 64-bit, garantindo telemetria realista no painel.
 */
object HardwareMemoryParser {

    const val MAX_PLAUSIBLE_32BIT_RAM_MB = 4096L
    const val MAX_PLAUSIBLE_64BIT_RAM_MB = 32768L
    const val FALLBACK_SPOOFED_32BIT_CAP_MB = 4096L
    const val FALLBACK_SPOOFED_64BIT_CAP_MB = 16384L
    const val MAX_PLAUSIBLE_32BIT_STORAGE_MB = 256_000L
    const val MAX_PLAUSIBLE_64BIT_STORAGE_MB = 512_000L

    /**
     * [v4.4.0] Detecta adulteração (spoofing) de armazenamento `/data` em TV Boxes chinesas:
     * - Em hardware 32-bit (ex.: RK30board / Android 7.1): acima de 256.000 MB (~256 GB) é falso;
     * - Em qualquer arquitetura (64-bit inclusive): acima de 512.000 MB (~512 GB) em `/data` de TV Box é suspeito.
     */
    fun isStorageSpoofed(storageTotalMb: Long, has64BitAbi: Boolean): Boolean {
        if (storageTotalMb <= 0L) return false
        val maxPlausibleMb = if (has64BitAbi) MAX_PLAUSIBLE_64BIT_STORAGE_MB else MAX_PLAUSIBLE_32BIT_STORAGE_MB
        return storageTotalMb > maxPlausibleMb
    }

    private val MEMINFO_LINE_REGEX = Regex("^([A-Za-z0-9_()]+):\\s*(\\d+)\\s*kB", RegexOption.IGNORE_CASE)

    fun parseProcMemInfoText(rawText: String?): ParsedMemInfoKb {
        if (rawText.isNullOrBlank()) return ParsedMemInfoKb()
        var totalKb: Long? = null
        var availKb: Long? = null
        var freeKb: Long? = null
        for (line in rawText.lineSequence()) {
            val match = MEMINFO_LINE_REGEX.find(line.trim()) ?: continue
            val key = match.groupValues[1]
            val value = match.groupValues[2].toLongOrNull() ?: continue
            when {
                key.equals("MemTotal", ignoreCase = true) -> totalKb = value
                key.equals("MemAvailable", ignoreCase = true) -> availKb = value
                key.equals("MemFree", ignoreCase = true) -> freeKb = value
            }
            if (totalKb != null && availKb != null && freeKb != null) break
        }
        return ParsedMemInfoKb(
            memTotalKb = totalKb,
            memAvailableKb = availKb,
            memFreeKb = freeKb
        )
    }

    fun readProcMemInfoFromSystem(): ParsedMemInfoKb {
        return try {
            val file = File("/proc/meminfo")
            if (!file.exists() || !file.canRead()) return ParsedMemInfoKb()
            val text = file.bufferedReader().use { reader ->
                buildString {
                    repeat(20) {
                        val line = reader.readLine() ?: return@repeat
                        append(line).append('\n')
                    }
                }
            }
            parseProcMemInfoText(text)
        } catch (_: Exception) {
            ParsedMemInfoKb()
        }
    }

    fun resolveRealRamMb(
        procMemInfo: ParsedMemInfoKb,
        activityTotalMemBytes: Long,
        activityAvailMemBytes: Long,
        has64BitAbi: Boolean
    ): ResolvedRamMb {
        val procTotalMb = procMemInfo.memTotalKb?.takeIf { it > 0L }?.div(1024L) ?: 0L
        val procFreeRawKb = procMemInfo.memAvailableKb?.takeIf { it > 0L }
            ?: procMemInfo.memFreeKb?.takeIf { it > 0L }
        val procFreeMb = procFreeRawKb?.div(1024L) ?: 0L

        val amTotalMb = if (activityTotalMemBytes > 0L) activityTotalMemBytes / (1024L * 1024L) else 0L
        val amFreeMb = if (activityAvailMemBytes > 0L) activityAvailMemBytes / (1024L * 1024L) else 0L

        val maxPlausibleMb = if (has64BitAbi) MAX_PLAUSIBLE_64BIT_RAM_MB else MAX_PLAUSIBLE_32BIT_RAM_MB
        val spoofCapMb = if (has64BitAbi) FALLBACK_SPOOFED_64BIT_CAP_MB else FALLBACK_SPOOFED_32BIT_CAP_MB

        val spoofed = (amTotalMb > maxPlausibleMb) || (procTotalMb > maxPlausibleMb)

        // Prioriza /proc/meminfo; em 32-bit com valor acima de 4096 MB usa o menor válido entre /proc/meminfo e totalMem
        var resolvedTotalMb = when {
            procTotalMb in 1L..maxPlausibleMb -> procTotalMb
            amTotalMb in 1L..maxPlausibleMb -> amTotalMb
            procTotalMb > 0L && amTotalMb > 0L -> minOf(procTotalMb, amTotalMb)
            procTotalMb > 0L -> procTotalMb
            else -> amTotalMb
        }

        if (resolvedTotalMb > maxPlausibleMb) {
            resolvedTotalMb = resolvedTotalMb.coerceAtMost(spoofCapMb)
        }

        var resolvedFreeMb = when {
            procFreeMb > 0L && (resolvedTotalMb <= 0L || procFreeMb <= resolvedTotalMb) -> procFreeMb
            amFreeMb > 0L && (resolvedTotalMb <= 0L || amFreeMb <= resolvedTotalMb) -> amFreeMb
            procFreeMb > 0L && amFreeMb > 0L -> minOf(procFreeMb, amFreeMb)
            procFreeMb > 0L -> procFreeMb
            else -> amFreeMb
        }

        if (resolvedTotalMb > 0L) {
            resolvedFreeMb = resolvedFreeMb.coerceIn(0L, resolvedTotalMb)
        } else {
            resolvedFreeMb = resolvedFreeMb.coerceAtLeast(0L)
        }

        return ResolvedRamMb(
            totalMb = resolvedTotalMb.coerceAtLeast(0L),
            freeMb = resolvedFreeMb,
            spoofedDetected = spoofed
        )
    }
}
