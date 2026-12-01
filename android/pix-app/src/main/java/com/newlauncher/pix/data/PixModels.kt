package com.newlauncher.pix.data

enum class AccountRole(val wireValue: String, val badgePtBr: String) {
    MASTER("MASTER", "MASTER"),
    PARTNER("PARTNER", "REVENDEDOR");

    companion object {
        fun fromWire(value: String?): AccountRole {
            return when (value?.trim()?.uppercase()) {
                "MASTER", "SUPER_ADMIN" -> MASTER
                else -> PARTNER
            }
        }
    }
}

data class PairingConfig(
    val webhookUrl: String,
    val webhookToken: String,
    val role: AccountRole,
    val label: String,
    val pixKey: String = "",
) {
    val isValid: Boolean
        get() = webhookUrl.isNotBlank() && webhookToken.isNotBlank()
}

enum class PixEventStatus(val labelPtBr: String) {
    CONFIRMED("Confirmado"),
    RECEIVED("Recebido pelo servidor"),
    IGNORED_OUTGOING("Ignorado (saída)"),
    QUEUED("Na fila (sem internet)"),
    AUTH_ERROR("Token inválido"),
    SERVER_ERROR("Erro no envio");

    companion object {
        fun fromName(raw: String?): PixEventStatus {
            return entries.firstOrNull { it.name == raw } ?: RECEIVED
        }
    }
}

data class PixEventItem(
    val id: String,
    val timestampMs: Long,
    val bankName: String,
    val packageName: String,
    val amountBrl: Double?,
    val summary: String,
    val status: PixEventStatus,
    val detail: String = "",
)

data class PendingWebhookItem(
    val eventId: String,
    val title: String,
    val text: String,
    val notificationText: String,
    val appPackage: String,
    val bankName: String,
    val amountBrl: Double?,
    val createdAtMs: Long,
    val attemptCount: Int,
    val nextAttemptAtMs: Long,
)
