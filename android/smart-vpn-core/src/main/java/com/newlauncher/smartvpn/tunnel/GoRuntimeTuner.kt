package com.newlauncher.smartvpn.tunnel

import android.app.ActivityManager
import android.content.Context
import android.system.Os
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ajusta o runtime Go (`libwg-go.so`) para operar com baixo consumo de RAM em TV Boxes
 * (tuning adaptativo por RAM [P2-1]: `<= 1.5 GB` -> `GOGC=40, GOMEMLIMIT=20MiB`;
 * `>= 2 GB` -> `GOGC=80, GOMEMLIMIT=48MiB`), evitando sobrecarga de GC em ARMv7 sob streaming.
 *
 * DEVE ser invocado obrigatoriamente ANTES de instanciar `GoBackend` ou carregar `libwg-go.so`.
 */
object GoRuntimeTuner {
    const val DEFAULT_GOGC: String = "20"
    const val DEFAULT_GOMEMLIMIT: String = "18MiB"

    /** Limiares de RAM para tuning adaptativo ([P2-1]). */
    const val LOW_RAM_THRESHOLD_BYTES: Long = 1_610_612_736L // 1.5 GiB (1536 MiB)
    const val HIGH_RAM_THRESHOLD_BYTES: Long = 2_147_483_648L // 2.0 GiB (2048 MiB)

    const val LOW_RAM_GOGC: String = "40"
    const val LOW_RAM_GOMEMLIMIT: String = "20MiB"

    const val MID_RAM_GOGC: String = "60"
    const val MID_RAM_GOMEMLIMIT: String = "32MiB"

    const val HIGH_RAM_GOGC: String = "80"
    const val HIGH_RAM_GOMEMLIMIT: String = "48MiB"

    data class GoTuningProfile(
        val gogc: String,
        val goMemLimit: String,
        val tier: String
    )

    private val applied = AtomicBoolean(false)

    @Volatile
    var appliedGogc: String? = null
        private set

    @Volatile
    var appliedGoMemLimit: String? = null
        private set

    val isTuned: Boolean
        get() = applied.get()

    /**
     * Seleciona o perfil ideal de GC e teto de memória do runtime Go conforme a RAM total do aparelho:
     * - `<= 1.5 GB`: `GOGC=40`, `GOMEMLIMIT=20MiB`
     * - `1.5 GB .. 2 GB`: `GOGC=60`, `GOMEMLIMIT=32MiB`
     * - `>= 2 GB`: `GOGC=80`, `GOMEMLIMIT=48MiB`
     */
    fun selectProfileForRamBytes(totalRamBytes: Long): GoTuningProfile {
        return when {
            totalRamBytes <= 0L || totalRamBytes <= LOW_RAM_THRESHOLD_BYTES -> GoTuningProfile(
                gogc = LOW_RAM_GOGC,
                goMemLimit = LOW_RAM_GOMEMLIMIT,
                tier = "LOW_RAM_LE_1_5GB"
            )
            totalRamBytes >= HIGH_RAM_THRESHOLD_BYTES -> GoTuningProfile(
                gogc = HIGH_RAM_GOGC,
                goMemLimit = HIGH_RAM_GOMEMLIMIT,
                tier = "HIGH_RAM_GE_2GB"
            )
            else -> GoTuningProfile(
                gogc = MID_RAM_GOGC,
                goMemLimit = MID_RAM_GOMEMLIMIT,
                tier = "MID_RAM_1_5_TO_2GB"
            )
        }
    }

    /**
     * Aplica tuning adaptativo de acordo com a RAM física do aparelho (via [ActivityManager.MemoryInfo]).
     */
    fun applyAdaptiveTuning(context: Context): Boolean {
        val totalRamBytes = readTotalRamBytes(context)
        val profile = selectProfileForRamBytes(totalRamBytes)
        return applyLowMemoryTuning(
            gogc = profile.gogc,
            goMemLimit = profile.goMemLimit
        )
    }

    /**
     * Aplica tuning adaptativo diretamente a partir de uma capacidade de RAM conhecida (em bytes).
     */
    fun applyAdaptiveTuningForRamBytes(totalRamBytes: Long): GoTuningProfile {
        val profile = selectProfileForRamBytes(totalRamBytes)
        applyLowMemoryTuning(
            gogc = profile.gogc,
            goMemLimit = profile.goMemLimit
        )
        return profile
    }

    /**
     * Aplica `GOGC` e `GOMEMLIMIT` no processo `:vpn` antes do `GoBackend`.
     * Retorna `true` se aplicado via `android.system.Os.setenv` (Android runtime).
     */
    fun applyLowMemoryTuning(
        gogc: String = DEFAULT_GOGC,
        goMemLimit: String = DEFAULT_GOMEMLIMIT
    ): Boolean {
        if (applied.get()) return true
        val ok = try {
            Os.setenv("GOGC", gogc, true)
            Os.setenv("GOMEMLIMIT", goMemLimit, true)
            true
        } catch (_: Throwable) {
            // Em ambiente JVM puro de teste unitário, android.system.Os é stubbed.
            false
        }
        appliedGogc = gogc
        appliedGoMemLimit = goMemLimit
        applied.set(true)
        return ok
    }

    internal fun resetForTesting() {
        applied.set(false)
        appliedGogc = null
        appliedGoMemLimit = null
    }

    private fun readTotalRamBytes(context: Context): Long {
        return runCatching {
            val am = context.applicationContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@runCatching 0L
            val memInfo = ActivityManager.MemoryInfo()
            am.getMemoryInfo(memInfo)
            memInfo.totalMem
        }.getOrDefault(0L)
    }
}
