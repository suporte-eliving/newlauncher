package com.newlauncher.pix.data

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

class RetryQueueStore(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    companion object {
        const val PREFS_NAME = "newlauncher_pix_retry_queue"
        private const val KEY_QUEUE_JSON = "pending_items_json"
        private const val MAX_QUEUE_SIZE = 50
        private const val MAX_AGE_MS = 24L * 60L * 60L * 1000L

        private val BACKOFF_SCHEDULE_MS = longArrayOf(
            10_000L,
            30_000L,
            60_000L,
            120_000L,
            300_000L,
            600_000L,
        )

        fun computeNextBackoffMs(attemptCount: Int): Long {
            val idx = attemptCount.coerceIn(0, BACKOFF_SCHEDULE_MS.lastIndex)
            return BACKOFF_SCHEDULE_MS[idx]
        }
    }

    @Synchronized
    fun getAll(nowMs: Long = System.currentTimeMillis()): List<PendingWebhookItem> {
        val raw = prefs.getString(KEY_QUEUE_JSON, null) ?: return emptyList()
        val list = parseJson(raw).filter { (nowMs - it.createdAtMs) <= MAX_AGE_MS }
        return list
    }

    @Synchronized
    fun count(): Int = getAll().size

    @Synchronized
    fun enqueue(item: PendingWebhookItem, nowMs: Long = System.currentTimeMillis()) {
        val current = getAll(nowMs).filterNot { it.eventId == item.eventId }.toMutableList()
        current.add(item)
        val trimmed = if (current.size > MAX_QUEUE_SIZE) {
            current.takeLast(MAX_QUEUE_SIZE)
        } else {
            current
        }
        saveAll(trimmed)
    }

    @Synchronized
    fun remove(eventId: String) {
        val updated = getAll().filterNot { it.eventId == eventId }
        saveAll(updated)
    }

    @Synchronized
    fun rescheduleAfterFailure(eventId: String, nowMs: Long = System.currentTimeMillis()) {
        val updated = getAll(nowMs).map { item ->
            if (item.eventId == eventId) {
                val nextAttempts = item.attemptCount + 1
                val delay = computeNextBackoffMs(nextAttempts)
                item.copy(
                    attemptCount = nextAttempts,
                    nextAttemptAtMs = nowMs + delay,
                )
            } else {
                item
            }
        }
        saveAll(updated)
    }

    @Synchronized
    fun getDueItems(nowMs: Long = System.currentTimeMillis(), forceAll: Boolean = false): List<PendingWebhookItem> {
        val all = getAll(nowMs)
        return if (forceAll) all else all.filter { it.nextAttemptAtMs <= nowMs }
    }

    @Synchronized
    fun clear() {
        prefs.edit().remove(KEY_QUEUE_JSON).apply()
    }

    private fun saveAll(items: List<PendingWebhookItem>) {
        val arr = JSONArray()
        for (item in items) {
            val obj = JSONObject()
                .put("eventId", item.eventId)
                .put("title", item.title)
                .put("text", item.text)
                .put("notificationText", item.notificationText)
                .put("appPackage", item.appPackage)
                .put("bankName", item.bankName)
                .put("createdAtMs", item.createdAtMs)
                .put("attemptCount", item.attemptCount)
                .put("nextAttemptAtMs", item.nextAttemptAtMs)
            if (item.amountBrl != null) {
                obj.put("amountBrl", item.amountBrl)
            } else {
                obj.put("amountBrl", JSONObject.NULL)
            }
            arr.put(obj)
        }
        prefs.edit().putString(KEY_QUEUE_JSON, arr.toString()).apply()
    }

    private fun parseJson(raw: String): List<PendingWebhookItem> {
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val amountVal = if (obj.has("amountBrl") && !obj.isNull("amountBrl")) {
                        obj.optDouble("amountBrl").takeIf { it.isFinite() && it > 0.0 }
                    } else {
                        null
                    }
                    add(
                        PendingWebhookItem(
                            eventId = obj.optString("eventId"),
                            title = obj.optString("title"),
                            text = obj.optString("text"),
                            notificationText = obj.optString("notificationText"),
                            appPackage = obj.optString("appPackage"),
                            bankName = obj.optString("bankName"),
                            amountBrl = amountVal,
                            createdAtMs = obj.optLong("createdAtMs"),
                            attemptCount = obj.optInt("attemptCount", 0),
                            nextAttemptAtMs = obj.optLong("nextAttemptAtMs"),
                        ),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }
}
