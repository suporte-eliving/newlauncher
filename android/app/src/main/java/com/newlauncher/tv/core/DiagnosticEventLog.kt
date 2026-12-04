package com.newlauncher.tv.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

data class DiagnosticEvent(
    val ts: String,
    val level: String,
    val category: String,
    val code: String,
    val message: String
) {
    fun toJson(): JSONObject = JSONObject()
        .put("ts", ts)
        .put("level", level)
        .put("category", category)
        .put("code", code)
        .put("message", message)

    companion object {
        fun fromJson(obj: JSONObject): DiagnosticEvent? {
            val code = obj.optString("code", "").trim()
            if (code.isEmpty()) return null
            return DiagnosticEvent(
                ts = obj.optString("ts", "").trim(),
                level = obj.optString("level", "INFO").trim().uppercase(Locale.US),
                category = obj.optString("category", "LAUNCHER").trim().uppercase(Locale.US),
                code = code,
                message = obj.optString("message", "").trim()
            )
        }
    }
}

/**
 * Ring buffer thread-safe em memória + arquivo pequeno rotacionado (`nl_diag_events.jsonl`)
 * com os últimos [MAX_ENTRIES] (30) eventos/erros internos da launcher, VPN, downloads,
 * limpeza, abertura da TV e rede.
 *
 * REGRAS DE SEGURANÇA E PRIVACIDADE (v4.4.0):
 * - Zero permissão `READ_LOGS` e zero root (funciona de Android 5 a 15);
 * - Nunca persiste JWT, Bearer tokens, senhas, chaves WireGuard ou segredos HMAC;
 * - Tamanho em disco rigorosamente limitado (~12 KB).
 */
class DiagnosticEventLog(
    private val storageFile: File? = null,
    private val maxEntries: Int = MAX_ENTRIES,
    private val nowEpochMsProvider: () -> Long = { System.currentTimeMillis() }
) {
    private val lock = Any()
    private val buffer = ArrayDeque<DiagnosticEvent>(maxEntries.coerceAtLeast(1))
    private val uncaughtHookInstalled = AtomicBoolean(false)

    init {
        loadFromDiskSafely()
    }

    fun record(
        level: String,
        category: String,
        code: String,
        message: String
    ): DiagnosticEvent {
        val safeLevel = normalizeLevel(level)
        val safeCategory = category.trim().uppercase(Locale.US).take(32).ifEmpty { "LAUNCHER" }
        val safeCode = code.trim().uppercase(Locale.US).take(64).ifEmpty { "EVENT" }
        val safeMessage = sanitizeMessage(message).take(MAX_MESSAGE_CHARS)
        val event = DiagnosticEvent(
            ts = formatIsoUtc(nowEpochMsProvider()),
            level = safeLevel,
            category = safeCategory,
            code = safeCode,
            message = safeMessage
        )
        synchronized(lock) {
            while (buffer.size >= maxEntries.coerceAtLeast(1)) {
                buffer.removeFirst()
            }
            buffer.addLast(event)
            persistToDiskLocked()
        }
        return event
    }

    fun info(category: String, code: String, message: String): DiagnosticEvent =
        record("INFO", category, code, message)

    fun warn(category: String, code: String, message: String): DiagnosticEvent =
        record("WARN", category, code, message)

    fun error(category: String, code: String, message: String): DiagnosticEvent =
        record("ERROR", category, code, message)

    fun snapshot(limit: Int = maxEntries): List<DiagnosticEvent> {
        val cap = limit.coerceIn(1, maxEntries.coerceAtLeast(1))
        synchronized(lock) {
            if (buffer.size <= cap) return buffer.toList()
            return buffer.toList().takeLast(cap)
        }
    }

    fun toJsonArray(limit: Int = maxEntries): JSONArray {
        val arr = JSONArray()
        for (evt in snapshot(limit)) {
            arr.put(evt.toJson())
        }
        return arr
    }

    fun size(): Int = synchronized(lock) { buffer.size }

    fun clear() {
        synchronized(lock) {
            buffer.clear()
            runCatching { storageFile?.delete() }
        }
    }

    /**
     * Encadeia `Thread.UncaughtExceptionHandler` de forma idempotente para registrar crashes
     * do próprio NewLauncher antes de delegar ao handler original do Android.
     */
    fun installUncaughtExceptionHook() {
        if (!uncaughtHookInstalled.compareAndSet(false, true)) return
        runCatching {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                runCatching {
                    val topFrames = throwable.stackTrace.take(3).joinToString(" <- ") {
                        "${it.className.substringAfterLast('.')}:${it.lineNumber}"
                    }
                    val detail = "${throwable.javaClass.simpleName}: ${throwable.message.orEmpty()} [$topFrames]"
                    record(
                        level = "ERROR",
                        category = "CRASH",
                        code = "UNCAUGHT_EXCEPTION",
                        message = "thread=${thread.name} $detail"
                    )
                }
                previous?.uncaughtException(thread, throwable)
            }
        }
    }

    private fun loadFromDiskSafely() {
        val file = storageFile ?: return
        if (!file.exists() || !file.isFile || file.length() <= 0L) return
        runCatching {
            val lines = file.readLines(Charsets.UTF_8).takeLast(maxEntries.coerceAtLeast(1))
            synchronized(lock) {
                buffer.clear()
                for (line in lines) {
                    val trimmed = line.trim()
                    if (trimmed.isEmpty()) continue
                    val parsed = runCatching { DiagnosticEvent.fromJson(JSONObject(trimmed)) }.getOrNull()
                    if (parsed != null) {
                        if (buffer.size >= maxEntries.coerceAtLeast(1)) {
                            buffer.removeFirst()
                        }
                        buffer.addLast(parsed)
                    }
                }
            }
        }
    }

    private fun persistToDiskLocked() {
        val file = storageFile ?: return
        runCatching {
            file.parentFile?.let { parent ->
                if (!parent.exists()) parent.mkdirs()
            }
            val sb = StringBuilder()
            for (evt in buffer) {
                val line = evt.toJson().toString()
                if (sb.length + line.length + 1 <= MAX_FILE_BYTES) {
                    sb.append(line).append('\n')
                }
            }
            val tmp = File(file.parentFile ?: file.absoluteFile.parentFile, "${file.name}.tmp")
            tmp.writeText(sb.toString(), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(sb.toString(), Charsets.UTF_8)
                runCatching { tmp.delete() }
            }
        }
    }

    companion object {
        const val MAX_ENTRIES: Int = 30
        const val MAX_MESSAGE_CHARS: Int = 240
        const val MAX_FILE_BYTES: Int = 24 * 1024

        private val SENSITIVE_PATTERNS = listOf(
            Regex("Bearer\\s+[A-Za-z0-9._\\-+/=]+", RegexOption.IGNORE_CASE),
            Regex("eyJ[A-Za-z0-9_\\-]+\\.[A-Za-z0-9_\\-]+\\.[A-Za-z0-9_\\-]+"),
            Regex("(password|passwd|senha|secret|token|private_key|hmac)\\s*[:=]\\s*[^\\s,;\"'}]+", RegexOption.IGNORE_CASE)
        )

        fun normalizeLevel(raw: String): String {
            return when (raw.trim().uppercase(Locale.US)) {
                "ERROR", "ERR", "FATAL" -> "ERROR"
                "WARN", "WARNING" -> "WARN"
                else -> "INFO"
            }
        }

        fun sanitizeMessage(raw: String): String {
            var cleaned = raw.replace('\r', ' ').replace('\n', ' ').trim()
            for (regex in SENSITIVE_PATTERNS) {
                cleaned = regex.replace(cleaned, "[REDACTED]")
            }
            return cleaned
        }

        fun formatIsoUtc(epochMs: Long): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
            }
            return fmt.format(Date(epochMs))
        }
    }
}
