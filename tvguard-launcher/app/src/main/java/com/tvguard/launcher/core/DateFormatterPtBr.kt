package com.tvguard.launcher.core

import java.util.Calendar
import java.util.TimeZone

object DateFormatterPtBr {

    private val DAYS = arrayOf(
        "Domingo",
        "Segunda",
        "Terça",
        "Quarta",
        "Quinta",
        "Sexta",
        "Sábado"
    )

    private val MONTHS = arrayOf(
        "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
        "Jul", "Ago", "Set", "Out", "Nov", "Dez"
    )

    /**
     * Formata timestamp no padrão limpo do Dashboard: "Sexta, 27 Nov".
     */
    fun formatHeaderDate(epochMs: Long, timeZone: TimeZone = TimeZone.getDefault()): String {
        val cal = Calendar.getInstance(timeZone)
        cal.timeInMillis = epochMs
        val dowIndex = (cal.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY).coerceIn(0, 6)
        val day = cal.get(Calendar.DAY_OF_MONTH)
        val monthIndex = cal.get(Calendar.MONTH).coerceIn(0, 11)
        return "${DAYS[dowIndex]}, $day ${MONTHS[monthIndex]}"
    }
}
