package com.newlauncher.pix.network

import android.content.Context
import com.newlauncher.pix.BuildConfig
import com.newlauncher.pix.core.NotificationPayload
import com.newlauncher.pix.data.PairingConfig
import com.newlauncher.pix.data.PendingWebhookItem
import com.newlauncher.pix.data.PixEventItem
import com.newlauncher.pix.data.PixEventStatus
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.data.RetryQueueStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.UUID

sealed class PingResult {
    data class Success(
        val latencyMs: Long,
        val serverLabel: String?,
        val scope: String?,
        val banksCount: Int?,
    ) : PingResult()

    data class Failure(
        val httpCode: Int?,
        val message: String,
    ) : PingResult()
}

object PixWebhookDispatcher {

    private val flushMutex = Mutex()

    suspend fun sendPing(config: PairingConfig): PingResult = withContext(Dispatchers.IO) {
        val startedNs = System.nanoTime()
        val payload = JSONObject()
            .put("ping", true)
            .put("app_version", BuildConfig.VERSION_NAME)
            .toString()

        val resp = try {
            PanelAuthClient.requestExecutor(
                "POST",
                config.webhookUrl,
                payload,
                mapOf("X-Pix-Webhook-Token" to config.webhookToken),
            )
        } catch (_: Exception) {
            return@withContext PingResult.Failure(
                httpCode = null,
                message = "Sem conexão com o servidor. Verifique sua internet e tente novamente.",
            )
        }

        val elapsedMs = ((System.nanoTime() - startedNs) / 1_000_000L).coerceAtLeast(1L)
        val json = PanelAuthClient.parseJsonSafely(resp.body)
        parsePingResponse(resp.statusCode, json, elapsedMs)
    }

    internal fun parsePingResponse(
        statusCode: Int,
        json: JSONObject,
        elapsedMs: Long,
    ): PingResult {
        if (statusCode in 200..299) {
            val data = PanelAuthClient.unwrapDataObject(json)
            val label = data.optStringClean("label").ifEmpty { null }
            val scope = data.optStringClean("scope").ifEmpty { null }
            val banksCount = if (data.has("banks_count") && !data.isNull("banks_count")) {
                data.optInt("banks_count", 0).takeIf { it > 0 }
            } else {
                null
            }
            return PingResult.Success(
                latencyMs = elapsedMs,
                serverLabel = label,
                scope = scope,
                banksCount = banksCount,
            )
        }

        val message = PanelAuthClient.extractErrorMessage(json) ?: when (statusCode) {
            401, 403 -> "Token de segurança inválido ou revogado. Refaça o pareamento no painel."
            404 -> "Webhook não encontrado no servidor. Verifique o endereço ou refaça o pareamento."
            429 -> "Muitas requisições em sequência. Aguarde alguns segundos."
            in 500..599 -> "Servidor temporariamente indisponível (HTTP $statusCode)."
            else -> "Servidor respondeu com erro HTTP $statusCode."
        }
        return PingResult.Failure(statusCode, message)
    }

    suspend fun dispatchIncomingPix(
        context: Context,
        payload: NotificationPayload,
    ) = withContext(Dispatchers.IO) {
        val prefs = PixPreferencesStore(context)
        val retryStore = RetryQueueStore(context)
        val config = prefs.getPairingConfig() ?: return@withContext

        val eventId = UUID.randomUUID().toString()
        val nowMs = System.currentTimeMillis()
        val summary = buildSummary(payload.title, payload.text)

        val item = PendingWebhookItem(
            eventId = eventId,
            title = payload.title,
            text = payload.text,
            notificationText = payload.combinedText,
            appPackage = payload.packageName,
            bankName = payload.bankName,
            amountBrl = payload.amountBrl,
            createdAtMs = nowMs,
            attemptCount = 0,
            nextAttemptAtMs = nowMs,
        )

        val result = sendItemInternal(config, item)
        when (result) {
            is SendOutcome.Delivered -> {
                prefs.upsertRecentEvent(
                    PixEventItem(
                        id = eventId,
                        timestampMs = nowMs,
                        bankName = payload.bankName,
                        packageName = payload.packageName,
                        amountBrl = payload.amountBrl,
                        summary = summary,
                        status = result.status,
                        detail = result.detail,
                    ),
                )
            }

            is SendOutcome.RetryableFailure -> {
                val firstBackoff = RetryQueueStore.computeNextBackoffMs(0)
                retryStore.enqueue(
                    item.copy(
                        attemptCount = 1,
                        nextAttemptAtMs = nowMs + firstBackoff,
                    ),
                    nowMs = nowMs,
                )
                prefs.upsertRecentEvent(
                    PixEventItem(
                        id = eventId,
                        timestampMs = nowMs,
                        bankName = payload.bankName,
                        packageName = payload.packageName,
                        amountBrl = payload.amountBrl,
                        summary = summary,
                        status = PixEventStatus.QUEUED,
                        detail = result.reason,
                    ),
                )
            }

            is SendOutcome.PermanentFailure -> {
                prefs.upsertRecentEvent(
                    PixEventItem(
                        id = eventId,
                        timestampMs = nowMs,
                        bankName = payload.bankName,
                        packageName = payload.packageName,
                        amountBrl = payload.amountBrl,
                        summary = summary,
                        status = result.status,
                        detail = result.reason,
                    ),
                )
            }
        }
    }

    suspend fun flushRetryQueue(
        context: Context,
        forceAll: Boolean = false,
    ): Int = withContext(Dispatchers.IO) {
        flushMutex.withLock {
            val prefs = PixPreferencesStore(context)
            val retryStore = RetryQueueStore(context)
            val config = prefs.getPairingConfig() ?: return@withLock 0

            val nowMs = System.currentTimeMillis()
            val due = retryStore.getDueItems(nowMs = nowMs, forceAll = forceAll)
            if (due.isEmpty()) return@withLock 0

            var deliveredCount = 0
            for (item in due) {
                when (val outcome = sendItemInternal(config, item)) {
                    is SendOutcome.Delivered -> {
                        retryStore.remove(item.eventId)
                        prefs.updateEventStatus(item.eventId, outcome.status, outcome.detail)
                        deliveredCount++
                    }

                    is SendOutcome.PermanentFailure -> {
                        retryStore.remove(item.eventId)
                        prefs.updateEventStatus(item.eventId, outcome.status, outcome.reason)
                    }

                    is SendOutcome.RetryableFailure -> {
                        retryStore.rescheduleAfterFailure(item.eventId, System.currentTimeMillis())
                        prefs.updateEventStatus(item.eventId, PixEventStatus.QUEUED, outcome.reason)
                    }
                }
            }
            deliveredCount
        }
    }

    internal sealed class SendOutcome {
        data class Delivered(val status: PixEventStatus, val detail: String) : SendOutcome()
        data class RetryableFailure(val reason: String) : SendOutcome()
        data class PermanentFailure(val status: PixEventStatus, val reason: String) : SendOutcome()
    }

    private fun JSONObject.optStringClean(key: String): String =
        if (isNull(key)) "" else optString(key, "").trim()

    private fun sendItemInternal(
        config: PairingConfig,
        item: PendingWebhookItem,
    ): SendOutcome {
        val bodyJson = JSONObject()
            .put("title", item.title)
            .put("text", item.text)
            .put("notification_text", item.notificationText)
            .put("app_package", item.appPackage)
            .put("bank_name", item.bankName)
            .put("app_version", BuildConfig.VERSION_NAME)
            .toString()

        val resp = try {
            PanelAuthClient.requestExecutor(
                "POST",
                config.webhookUrl,
                bodyJson,
                mapOf("X-Pix-Webhook-Token" to config.webhookToken),
            )
        } catch (_: Exception) {
            return SendOutcome.RetryableFailure("Sem conexão — reenvio automático agendado")
        }

        val root = PanelAuthClient.parseJsonSafely(resp.body)
        return classifyWebhookResponse(resp.statusCode, root)
    }

    internal fun classifyWebhookResponse(
        statusCode: Int,
        root: JSONObject,
    ): SendOutcome {
        if (statusCode in 200..299) {
            val data = PanelAuthClient.unwrapDataObject(root)
            val matched = data.optBoolean("matched", false)
            val ignored = data.optBoolean("ignored", false)
            val duplicateIgnored = data.optBoolean("duplicate_ignored", false)
            val needsReview = data.optBoolean("needs_review", false)
            val matchedCustomer = data.optJSONObject("matched_customer")?.optStringClean("name").orEmpty()

            return when {
                duplicateIgnored -> {
                    SendOutcome.Delivered(PixEventStatus.RECEIVED, "Já processado anteriormente")
                }

                matched -> {
                    val detail = if (matchedCustomer.isNotEmpty()) {
                        "Baixa automática: $matchedCustomer"
                    } else {
                        "Baixa automática confirmada"
                    }
                    SendOutcome.Delivered(PixEventStatus.CONFIRMED, detail)
                }

                ignored -> {
                    SendOutcome.Delivered(PixEventStatus.IGNORED_OUTGOING, "Ignorado pelo servidor")
                }

                needsReview -> {
                    SendOutcome.Delivered(PixEventStatus.RECEIVED, "Recebido — aguardando vínculo no painel")
                }

                else -> {
                    SendOutcome.Delivered(PixEventStatus.RECEIVED, "Recebido pelo servidor")
                }
            }
        }

        if (statusCode == 401 || statusCode == 403) {
            return SendOutcome.PermanentFailure(
                PixEventStatus.AUTH_ERROR,
                "Token inválido (HTTP $statusCode)",
            )
        }

        if (statusCode in 500..599 || statusCode == 429 || statusCode == 408) {
            return SendOutcome.RetryableFailure("Servidor indisponível (HTTP $statusCode) — na fila")
        }

        return SendOutcome.PermanentFailure(
            PixEventStatus.SERVER_ERROR,
            "Erro HTTP $statusCode",
        )
    }

    private fun buildSummary(title: String, text: String): String {
        val raw = when {
            text.isNotBlank() -> text
            else -> title
        }.replace('\n', ' ').replace(Regex("\\s+"), " ").trim()
        return if (raw.length > 120) raw.take(117) + "..." else raw
    }
}
