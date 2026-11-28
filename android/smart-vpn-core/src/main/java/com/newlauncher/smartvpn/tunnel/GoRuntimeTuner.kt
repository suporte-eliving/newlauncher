package com.newlauncher.smartvpn.tunnel

import android.system.Os
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ajusta o runtime Go (`libwg-go.so`) para operar com baixo consumo de RAM em TV Boxes
 * (ex.: 1 GB RAM / ARMv7), evitando crescimento descontrolado de heap/stack do Go.
 *
 * DEVE ser invocado obrigatoriamente ANTES de instanciar `GoBackend` ou carregar `libwg-go.so`.
 */
object GoRuntimeTuner {
    const val DEFAULT_GOGC: String = "20"
    const val DEFAULT_GOMEMLIMIT: String = "18MiB"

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
     * Aplica `GOGC=20` e `GOMEMLIMIT=18MiB` no processo `:vpn` antes do `GoBackend`.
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
}
