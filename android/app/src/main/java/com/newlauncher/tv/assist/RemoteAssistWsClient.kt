package com.newlauncher.tv.assist

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

typealias DirectSocketOpener = (
    host: String,
    port: Int,
    useTls: Boolean,
    connectTimeoutMs: Int,
    readTimeoutMs: Int
) -> Socket

data class ParsedWsEndpoint(
    val url: String,
    val scheme: String,
    val host: String,
    val port: Int,
    val useTls: Boolean,
    val pathAndQuery: String,
    val hostHeader: String
)

data class WsFrame(
    val fin: Boolean,
    val opcode: Int,
    val payload: ByteArray,
    val masked: Boolean = false
)

data class HandshakeHttpResponse(
    val statusCode: Int,
    val statusLine: String,
    val headers: Map<String, String>
)

interface RemoteAssistWsListener {
    fun onConnected() {}
    fun onInputAction(action: RemoteInputAction) {}
    fun onServerStatus(status: String, operatorActive: Boolean?) {}
    fun onServerStop(reason: String) {}
    fun onClosed(isTerminal: Boolean, closeCode: Int?, httpStatus: Int?, reason: String) {}
}

/**
 * Codec RFC 6455 100% puro Kotlin/JVM (zero dependências externas, compatível API 21–35 e JUnit 4 puro
 * sem `android.util.Base64` nem `java.util.Base64`).
 */
object Rfc6455Codec {
    const val WS_GUID: String = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    const val OPCODE_CONTINUATION: Int = 0x0
    const val OPCODE_TEXT: Int = 0x1
    const val OPCODE_BINARY: Int = 0x2
    const val OPCODE_CLOSE: Int = 0x8
    const val OPCODE_PING: Int = 0x9
    const val OPCODE_PONG: Int = 0xA

    const val DEFAULT_MAX_INCOMING_PAYLOAD_BYTES: Int = 65_536
    const val MAX_HANDSHAKE_HEADER_BYTES: Int = 16_384

    val TERMINAL_CLOSE_CODES: Set<Int> = setOf(1000, 4401, 4403, 4410)
    val TERMINAL_HTTP_STATUS_CODES: Set<Int> = setOf(401, 403, 410)

    private const val BASE64_ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    private val secureRandom = SecureRandom()

    fun encodeBase64(bytes: ByteArray): String {
        if (bytes.isEmpty()) return ""
        val out = StringBuilder(((bytes.size + 2) / 3) * 4)
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val hasB1 = (i + 1) < bytes.size
            val hasB2 = (i + 2) < bytes.size
            val b1 = if (hasB1) bytes[i + 1].toInt() and 0xFF else 0
            val b2 = if (hasB2) bytes[i + 2].toInt() and 0xFF else 0

            val triple = (b0 shl 16) or (b1 shl 8) or b2
            out.append(BASE64_ALPHABET[(triple ushr 18) and 0x3F])
            out.append(BASE64_ALPHABET[(triple ushr 12) and 0x3F])
            out.append(if (hasB1) BASE64_ALPHABET[(triple ushr 6) and 0x3F] else '=')
            out.append(if (hasB2) BASE64_ALPHABET[triple and 0x3F] else '=')
            i += 3
        }
        return out.toString()
    }

    fun generateSecWebSocketKey(random: SecureRandom = secureRandom): String {
        val raw = ByteArray(16)
        random.nextBytes(raw)
        return encodeBase64(raw)
    }

    fun computeSecWebSocketAccept(secWebSocketKey: String): String {
        val input = (secWebSocketKey.trim() + WS_GUID).toByteArray(Charsets.US_ASCII)
        val sha1 = MessageDigest.getInstance("SHA-1").digest(input)
        return encodeBase64(sha1)
    }

    fun isTerminalCloseCode(closeCode: Int): Boolean = closeCode in TERMINAL_CLOSE_CODES

    fun isTerminalHttpStatus(statusCode: Int): Boolean = statusCode in TERMINAL_HTTP_STATUS_CODES

    /**
     * Converte `serverBaseUrl` (`https://` → `wss://`, `http://` → `ws://`) e anexa o path canônico
     * `/api/v1/ws/remote-assist/device/<sessionId>` ou `customWsEndpoint` se fornecido.
     */
    fun buildWsUrl(
        serverBaseUrl: String,
        sessionId: String,
        customWsEndpoint: String? = null
    ): String {
        val custom = customWsEndpoint?.trim().orEmpty()
        if (custom.startsWith("wss://", ignoreCase = true) || custom.startsWith("ws://", ignoreCase = true)) {
            return custom
        }
        if (custom.startsWith("https://", ignoreCase = true)) {
            return "wss://" + custom.substring(8)
        }
        if (custom.startsWith("http://", ignoreCase = true)) {
            return "ws://" + custom.substring(7)
        }

        val cleanBase = serverBaseUrl.trim().removeSuffix("/")
        val wsBase = when {
            cleanBase.startsWith("wss://", ignoreCase = true) -> cleanBase
            cleanBase.startsWith("ws://", ignoreCase = true) -> cleanBase
            cleanBase.startsWith("https://", ignoreCase = true) -> "wss://" + cleanBase.substring(8)
            cleanBase.startsWith("http://", ignoreCase = true) -> "ws://" + cleanBase.substring(7)
            else -> "wss://$cleanBase"
        }
        val path = if (custom.isNotEmpty()) {
            if (custom.startsWith("/")) custom else "/$custom"
        } else {
            "/api/v1/ws/remote-assist/device/$sessionId"
        }
        return "$wsBase$path"
    }

    fun parseWsUrl(wsUrl: String): ParsedWsEndpoint {
        val uri = URI(wsUrl.trim())
        val scheme = (uri.scheme ?: "wss").lowercase(Locale.US)
        val useTls = scheme == "wss" || scheme == "https"
        val host = uri.host?.trim().orEmpty()
        if (host.isEmpty()) {
            throw IllegalArgumentException("Host WebSocket inválido: $wsUrl")
        }
        val defaultPort = if (useTls) 443 else 80
        val port = if (uri.port > 0) uri.port else defaultPort
        val rawPath = uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
        val rawQuery = uri.rawQuery?.takeIf { it.isNotEmpty() }
        val pathAndQuery = if (rawQuery != null) "$rawPath?$rawQuery" else rawPath
        val hostHeader = if (port == defaultPort) host else "$host:$port"
        return ParsedWsEndpoint(
            url = wsUrl.trim(),
            scheme = scheme,
            host = host,
            port = port,
            useTls = useTls,
            pathAndQuery = pathAndQuery,
            hostHeader = hostHeader
        )
    }

    fun buildHandshakeRequest(
        endpoint: ParsedWsEndpoint,
        secWebSocketKey: String,
        deviceToken: String,
        sessionToken: String
    ): ByteArray {
        val sb = StringBuilder(256)
        sb.append("GET ").append(endpoint.pathAndQuery).append(" HTTP/1.1\r\n")
        sb.append("Host: ").append(endpoint.hostHeader).append("\r\n")
        sb.append("Upgrade: websocket\r\n")
        sb.append("Connection: Upgrade\r\n")
        sb.append("Sec-WebSocket-Key: ").append(secWebSocketKey).append("\r\n")
        sb.append("Sec-WebSocket-Version: 13\r\n")
        if (deviceToken.isNotBlank()) {
            sb.append("Authorization: Bearer ").append(deviceToken.trim()).append("\r\n")
        }
        if (sessionToken.isNotBlank()) {
            sb.append("X-Assist-Token: ").append(sessionToken.trim()).append("\r\n")
        }
        sb.append("\r\n")
        return sb.toString().toByteArray(Charsets.US_ASCII)
    }

    /**
     * Lê a resposta HTTP do handshake byte-a-byte até `\r\n\r\n` para jamais consumir
     * bytes pertencentes ao primeiro frame WebSocket que chegue no mesmo segmento TCP.
     */
    fun readHandshakeResponse(
        input: InputStream,
        maxHeaderBytes: Int = MAX_HANDSHAKE_HEADER_BYTES
    ): HandshakeHttpResponse {
        val baos = ByteArrayOutputStream(512)
        var state = 0
        while (baos.size() < maxHeaderBytes) {
            val b = input.read()
            if (b == -1) {
                throw EOFException("EOF durante handshake HTTP WebSocket")
            }
            baos.write(b)
            state = when (state) {
                0 -> if (b == '\r'.code) 1 else 0
                1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
                2 -> if (b == '\r'.code) 3 else 0
                3 -> if (b == '\n'.code) 4 else if (b == '\r'.code) 1 else 0
                else -> 0
            }
            if (state == 4) break
        }
        if (state != 4) {
            throw IOException("Cabeçalho HTTP de handshake WebSocket excedeu limite ou está incompleto")
        }

        val rawText = String(baos.toByteArray(), Charsets.ISO_8859_1)
        val lines = rawText.split("\r\n")
        val statusLine = lines.firstOrNull().orEmpty().trim()
        val parts = statusLine.split(' ')
        val statusCode = parts.getOrNull(1)?.toIntOrNull()
            ?: throw IOException("Linha de status HTTP inválida no handshake WS: $statusLine")

        val headers = LinkedHashMap<String, String>()
        for (idx in 1 until lines.size) {
            val line = lines[idx]
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon <= 0) continue
            val name = line.substring(0, colon).trim().lowercase(Locale.US)
            val value = line.substring(colon + 1).trim()
            headers[name] = value
        }
        return HandshakeHttpResponse(
            statusCode = statusCode,
            statusLine = statusLine,
            headers = headers
        )
    }

    /**
     * Codifica um frame RFC 6455 cliente → servidor com **bit MASK=1 obrigatório**.
     * Suporta payloads de 7 bits (<= 125), 16 bits (126..65535) e 64 bits (> 65535).
     */
    fun encodeClientFrame(
        opcode: Int,
        payload: ByteArray,
        maskKey: ByteArray? = null,
        fin: Boolean = true
    ): ByteArray {
        val len = payload.size.toLong()
        val mask = if (maskKey != null && maskKey.size == 4) {
            maskKey
        } else {
            ByteArray(4).also { secureRandom.nextBytes(it) }
        }
        val headerSize = 2 + when {
            len <= 125L -> 0
            len <= 65_535L -> 2
            else -> 8
        } + 4

        val out = ByteArray(headerSize + payload.size)
        var pos = 0
        out[pos++] = ((if (fin) 0x80 else 0x00) or (opcode and 0x0F)).toByte()

        when {
            len <= 125L -> {
                out[pos++] = (0x80 or len.toInt()).toByte()
            }
            len <= 65_535L -> {
                out[pos++] = (0x80 or 126).toByte()
                out[pos++] = ((len ushr 8) and 0xFF).toByte()
                out[pos++] = (len and 0xFF).toByte()
            }
            else -> {
                out[pos++] = (0x80 or 127).toByte()
                for (shift in 56 downTo 0 step 8) {
                    out[pos++] = ((len ushr shift) and 0xFF).toByte()
                }
            }
        }

        out[pos++] = mask[0]
        out[pos++] = mask[1]
        out[pos++] = mask[2]
        out[pos++] = mask[3]

        for (i in payload.indices) {
            out[pos + i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
        }
        return out
    }

    /**
     * Codifica frame RFC 6455 servidor → cliente (sem máscara).
     */
    fun encodeServerFrame(
        opcode: Int,
        payload: ByteArray,
        fin: Boolean = true
    ): ByteArray {
        val len = payload.size.toLong()
        val headerSize = 2 + when {
            len <= 125L -> 0
            len <= 65_535L -> 2
            else -> 8
        }
        val out = ByteArray(headerSize + payload.size)
        var pos = 0
        out[pos++] = ((if (fin) 0x80 else 0x00) or (opcode and 0x0F)).toByte()
        when {
            len <= 125L -> {
                out[pos++] = len.toInt().toByte()
            }
            len <= 65_535L -> {
                out[pos++] = 126.toByte()
                out[pos++] = ((len ushr 8) and 0xFF).toByte()
                out[pos++] = (len and 0xFF).toByte()
            }
            else -> {
                out[pos++] = 127.toByte()
                for (shift in 56 downTo 0 step 8) {
                    out[pos++] = ((len ushr shift) and 0xFF).toByte()
                }
            }
        }
        System.arraycopy(payload, 0, out, pos, payload.size)
        return out
    }

    fun buildClosePayload(code: Int, reason: String = ""): ByteArray {
        val reasonBytes = reason.take(120).toByteArray(Charsets.UTF_8)
        val out = ByteArray(2 + reasonBytes.size)
        out[0] = ((code ushr 8) and 0xFF).toByte()
        out[1] = (code and 0xFF).toByte()
        System.arraycopy(reasonBytes, 0, out, 2, reasonBytes.size)
        return out
    }

    fun parseClosePayload(payload: ByteArray): Pair<Int, String> {
        if (payload.size < 2) return 1005 to ""
        val code = ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)
        val reason = if (payload.size > 2) {
            String(payload, 2, payload.size - 2, Charsets.UTF_8)
        } else {
            ""
        }
        return code to reason
    }

    /**
     * Lê um frame RFC 6455 individual com proteção rígida contra OOM (`maxPayloadBytes`).
     * Retorna `null` apenas em EOF limpo no início do frame.
     */
    fun readFrame(
        input: InputStream,
        maxPayloadBytes: Int = DEFAULT_MAX_INCOMING_PAYLOAD_BYTES
    ): WsFrame? {
        val b0 = input.read()
        if (b0 == -1) return null
        val b1 = input.read()
        if (b1 == -1) throw EOFException("EOF inesperado no cabeçalho do frame WS")

        val fin = (b0 and 0x80) != 0
        val opcode = b0 and 0x0F
        val masked = (b1 and 0x80) != 0
        val lenIndicator = b1 and 0x7F

        val payloadLen: Long = when (lenIndicator) {
            126 -> {
                val ext = readExact(input, 2)
                (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
            }
            127 -> {
                val ext = readExact(input, 8)
                if ((ext[0].toInt() and 0x80) != 0) {
                    throw IOException("Comprimento 64-bit negativo inválido no frame WS")
                }
                var v = 0L
                for (i in 0 until 8) {
                    v = (v shl 8) or (ext[i].toLong() and 0xFFL)
                }
                v
            }
            else -> lenIndicator.toLong()
        }

        if (payloadLen < 0L || payloadLen > maxPayloadBytes.toLong()) {
            throw IOException("WS_FRAME_TOO_LARGE: $payloadLen > $maxPayloadBytes")
        }

        val maskKey = if (masked) readExact(input, 4) else null
        val payload = if (payloadLen > 0L) readExact(input, payloadLen.toInt()) else ByteArray(0)
        if (maskKey != null) {
            for (i in payload.indices) {
                payload[i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
            }
        }
        return WsFrame(
            fin = fin,
            opcode = opcode,
            payload = payload,
            masked = masked
        )
    }

    /**
     * Lê uma mensagem RFC 6455 completa, remontando fragmentos (`FIN=0` + `0x0`)
     * e entregando frames de controle intercalados (`PING`/`PONG`/`CLOSE`) a [onControlFrame].
     */
    fun readMessage(
        input: InputStream,
        maxPayloadBytes: Int = DEFAULT_MAX_INCOMING_PAYLOAD_BYTES,
        onControlFrame: ((WsFrame) -> Unit)? = null
    ): WsFrame? {
        var assembledOpcode: Int? = null
        var buffer: ByteArrayOutputStream? = null

        while (true) {
            val frame = readFrame(input, maxPayloadBytes) ?: return null
            val isControl = (frame.opcode and 0x08) != 0
            if (isControl) {
                if (onControlFrame != null) {
                    onControlFrame(frame)
                    if (frame.opcode == OPCODE_CLOSE) return frame
                    continue
                }
                return frame
            }

            if (assembledOpcode == null) {
                if (frame.opcode == OPCODE_CONTINUATION) {
                    throw IOException("Frame de continuação WS inesperado sem frame inicial")
                }
                if (frame.fin) {
                    return frame
                }
                assembledOpcode = frame.opcode
                buffer = ByteArrayOutputStream(frame.payload.size.coerceAtLeast(256)).apply {
                    write(frame.payload)
                }
            } else {
                if (frame.opcode != OPCODE_CONTINUATION) {
                    throw IOException("Novo frame de dados WS recebido antes do término da fragmentação")
                }
                val acc = buffer!!
                if (acc.size() + frame.payload.size > maxPayloadBytes) {
                    throw IOException("WS_FRAGMENTED_MESSAGE_TOO_LARGE")
                }
                acc.write(frame.payload)
                if (frame.fin) {
                    return WsFrame(
                        fin = true,
                        opcode = assembledOpcode,
                        payload = acc.toByteArray(),
                        masked = frame.masked
                    )
                }
            }
        }
    }

    private fun readExact(input: InputStream, count: Int): ByteArray {
        val buf = ByteArray(count)
        var offset = 0
        while (offset < count) {
            val n = input.read(buf, offset, count - offset)
            if (n < 0) throw EOFException("EOF inesperado ao ler $count bytes do socket WS")
            offset += n
        }
        return buf
    }
}

/**
 * Cliente WebSocket RFC 6455 da TV Box para Acesso Remoto Visual Ultra-Fluido (`v5.1.0`):
 * - Sempre abre conexão pela rede física direta (`NOT_VPN`) via [socketOpener];
 * - Envia `Authorization: Bearer <device_token>` + `X-Assist-Token: <session_token>`;
 * - Escritas serializadas por [writeLock], frames cliente sempre com bit `MASK = 1`;
 * - Responde automaticamente `PING` (`0x9`) → `PONG` (`0xA`) e JSON `{"type":"PING"}` → `{"type":"PONG"}`;
 * - P0: JAMAIS loga o texto digitado em `INPUT_TEXT`!
 */
class RemoteAssistWsClient(
    private val wsUrl: String,
    private val deviceToken: String,
    private val sessionToken: String,
    private val socketOpener: DirectSocketOpener,
    private val listener: RemoteAssistWsListener,
    private val connectTimeoutMs: Int = 5_000,
    private val readTimeoutMs: Int = 35_000,
    private val maxIncomingPayloadBytes: Int = Rfc6455Codec.DEFAULT_MAX_INCOMING_PAYLOAD_BYTES
) {
    private val writeLock = Any()
    private val connected = AtomicBoolean(false)
    private val closing = AtomicBoolean(false)
    private val closedNotified = AtomicBoolean(false)

    @Volatile
    private var socket: Socket? = null

    @Volatile
    private var outputStream: OutputStream? = null

    @Volatile
    private var readerThread: Thread? = null

    fun isConnected(): Boolean = connected.get() && !closing.get()

    fun connect(): Boolean {
        if (closing.get()) return false
        val endpoint = try {
            Rfc6455Codec.parseWsUrl(wsUrl)
        } catch (err: Throwable) {
            notifyClosedOnce(
                isTerminal = false,
                closeCode = null,
                httpStatus = null,
                reason = "WS_INVALID_URL:${err.javaClass.simpleName}"
            )
            return false
        }

        val sock: Socket = try {
            socketOpener(
                endpoint.host,
                endpoint.port,
                endpoint.useTls,
                connectTimeoutMs,
                readTimeoutMs
            )
        } catch (err: Throwable) {
            notifyClosedOnce(
                isTerminal = false,
                closeCode = null,
                httpStatus = null,
                reason = "WS_SOCKET_OPEN_FAILED:${err.javaClass.simpleName}"
            )
            return false
        }

        try {
            val input = sock.getInputStream()
            val output = sock.getOutputStream()
            val key = Rfc6455Codec.generateSecWebSocketKey()
            val expectedAccept = Rfc6455Codec.computeSecWebSocketAccept(key)

            val handshakeReq = Rfc6455Codec.buildHandshakeRequest(
                endpoint = endpoint,
                secWebSocketKey = key,
                deviceToken = deviceToken,
                sessionToken = sessionToken
            )
            synchronized(writeLock) {
                output.write(handshakeReq)
                output.flush()
            }

            val resp = Rfc6455Codec.readHandshakeResponse(input)
            if (resp.statusCode != 101) {
                runCatching { sock.close() }
                notifyClosedOnce(
                    isTerminal = Rfc6455Codec.isTerminalHttpStatus(resp.statusCode),
                    closeCode = null,
                    httpStatus = resp.statusCode,
                    reason = "WS_HANDSHAKE_HTTP_${resp.statusCode}"
                )
                return false
            }

            val acceptHeader = resp.headers["sec-websocket-accept"].orEmpty().trim()
            val upgradeHeader = resp.headers["upgrade"].orEmpty().trim()
            if (acceptHeader != expectedAccept || !upgradeHeader.equals("websocket", ignoreCase = true)) {
                runCatching { sock.close() }
                notifyClosedOnce(
                    isTerminal = false,
                    closeCode = null,
                    httpStatus = resp.statusCode,
                    reason = "WS_HANDSHAKE_ACCEPT_MISMATCH"
                )
                return false
            }

            socket = sock
            outputStream = output
            connected.set(true)
            runCatching { listener.onConnected() }

            val thread = Thread({
                runReaderLoop(input)
            }, "nl-assist-ws-reader").apply { isDaemon = true }
            readerThread = thread
            thread.start()
            return true
        } catch (err: Throwable) {
            runCatching { sock.close() }
            notifyClosedOnce(
                isTerminal = false,
                closeCode = null,
                httpStatus = null,
                reason = "WS_HANDSHAKE_IO:${err.javaClass.simpleName}"
            )
            return false
        }
    }

    fun sendBinaryFrame(jpegBytes: ByteArray): Boolean {
        if (!isConnected()) return false
        if (jpegBytes.isEmpty() || jpegBytes.size > RemoteAssistPolicy.MAX_FRAME_BYTES) return false
        return writeFrameSafely(Rfc6455Codec.OPCODE_BINARY, jpegBytes)
    }

    fun sendMeta(width: Int, height: Int, seq: Long): Boolean {
        val json = JSONObject()
            .put("type", "META")
            .put("width", width)
            .put("height", height)
            .put("seq", seq)
            .toString()
        return sendTextJson(json)
    }

    fun sendEnded(reason: String): Boolean {
        val json = JSONObject()
            .put("type", "ENDED")
            .put("reason", reason.take(120))
            .toString()
        return sendTextJson(json)
    }

    fun sendTextJson(json: String): Boolean {
        if (!isConnected()) return false
        return writeFrameSafely(Rfc6455Codec.OPCODE_TEXT, json.toByteArray(Charsets.UTF_8))
    }

    fun close(
        code: Int = 1000,
        reason: String = "NORMAL_CLOSURE",
        notifyListener: Boolean = false
    ) {
        if (!closing.compareAndSet(false, true)) return
        connected.set(false)
        runCatching {
            val out = outputStream
            if (out != null) {
                val closeFrame = Rfc6455Codec.encodeClientFrame(
                    opcode = Rfc6455Codec.OPCODE_CLOSE,
                    payload = Rfc6455Codec.buildClosePayload(code, reason)
                )
                synchronized(writeLock) {
                    out.write(closeFrame)
                    out.flush()
                }
            }
        }
        runCatching { socket?.close() }
        socket = null
        outputStream = null
        runCatching { readerThread?.interrupt() }
        readerThread = null
        if (notifyListener) {
            notifyClosedOnce(
                isTerminal = Rfc6455Codec.isTerminalCloseCode(code),
                closeCode = code,
                httpStatus = null,
                reason = reason
            )
        } else {
            closedNotified.set(true)
        }
    }

    private fun writeFrameSafely(opcode: Int, payload: ByteArray): Boolean {
        val out = outputStream ?: return false
        return try {
            val frame = Rfc6455Codec.encodeClientFrame(opcode = opcode, payload = payload)
            synchronized(writeLock) {
                out.write(frame)
                out.flush()
            }
            true
        } catch (err: Throwable) {
            if (!closing.get()) {
                connected.set(false)
                runCatching { socket?.close() }
                notifyClosedOnce(
                    isTerminal = false,
                    closeCode = 1006,
                    httpStatus = null,
                    reason = "WS_WRITE_FAILED:${err.javaClass.simpleName}"
                )
            }
            false
        }
    }

    private fun runReaderLoop(input: InputStream) {
        var consecutiveTimeouts = 0
        try {
            while (connected.get() && !closing.get() && !Thread.currentThread().isInterrupted) {
                val frame = try {
                    Rfc6455Codec.readMessage(
                        input = input,
                        maxPayloadBytes = maxIncomingPayloadBytes,
                        onControlFrame = { ctrl -> handleControlFrame(ctrl) }
                    )
                } catch (_: SocketTimeoutException) {
                    if (closing.get()) break
                    consecutiveTimeouts++
                    if (consecutiveTimeouts >= 2) {
                        throw IOException("WS_READ_TIMEOUT")
                    }
                    // Envia Ping RFC 6455 para testar se o túnel WS ainda está vivo
                    if (!writeFrameSafely(Rfc6455Codec.OPCODE_PING, ByteArray(0))) {
                        break
                    }
                    continue
                }

                consecutiveTimeouts = 0
                if (frame == null) {
                    if (!closing.get()) {
                        connected.set(false)
                        runCatching { socket?.close() }
                        notifyClosedOnce(
                            isTerminal = false,
                            closeCode = 1006,
                            httpStatus = null,
                            reason = "WS_EOF"
                        )
                    }
                    break
                }

                when (frame.opcode) {
                    Rfc6455Codec.OPCODE_CLOSE -> {
                        val (code, reason) = Rfc6455Codec.parseClosePayload(frame.payload)
                        connected.set(false)
                        runCatching {
                            val out = outputStream
                            if (out != null) {
                                val ack = Rfc6455Codec.encodeClientFrame(
                                    opcode = Rfc6455Codec.OPCODE_CLOSE,
                                    payload = Rfc6455Codec.buildClosePayload(code, reason)
                                )
                                synchronized(writeLock) {
                                    out.write(ack)
                                    out.flush()
                                }
                            }
                        }
                        runCatching { socket?.close() }
                        notifyClosedOnce(
                            isTerminal = Rfc6455Codec.isTerminalCloseCode(code),
                            closeCode = code,
                            httpStatus = null,
                            reason = reason.ifBlank { "WS_CLOSE_$code" }
                        )
                        break
                    }
                    Rfc6455Codec.OPCODE_TEXT -> {
                        val text = String(frame.payload, Charsets.UTF_8)
                        handleIncomingTextMessage(text)
                    }
                    Rfc6455Codec.OPCODE_PING -> handleControlFrame(frame)
                    Rfc6455Codec.OPCODE_PONG -> Unit
                }
            }
        } catch (err: Throwable) {
            if (!closing.get()) {
                connected.set(false)
                runCatching { socket?.close() }
                notifyClosedOnce(
                    isTerminal = false,
                    closeCode = 1006,
                    httpStatus = null,
                    reason = "WS_READ_ERROR:${err.javaClass.simpleName}"
                )
            }
        }
    }

    private fun handleControlFrame(frame: WsFrame) {
        when (frame.opcode) {
            Rfc6455Codec.OPCODE_PING -> {
                writeFrameSafely(Rfc6455Codec.OPCODE_PONG, frame.payload)
            }
            Rfc6455Codec.OPCODE_PONG -> Unit
        }
    }

    private fun handleIncomingTextMessage(rawText: String) {
        val obj = runCatching { JSONObject(rawText) }.getOrNull() ?: return
        val type = obj.optString("type", "").trim().uppercase(Locale.US)
        when (type) {
            "INPUT" -> {
                val inputObj = obj.optJSONObject("input")
                    ?: obj.optJSONObject("payload")
                    ?: obj
                val action = RemoteAssistPolicy.parseInputAction(inputObj) ?: return
                // P0: NUNCA logar action.text aqui!
                runCatching { listener.onInputAction(action) }
            }
            "STOP", "ENDED" -> {
                val reason = obj.optString("reason", "OPERATOR_STOPPED").trim()
                    .ifEmpty { "OPERATOR_STOPPED" }
                closedNotified.set(true)
                runCatching { listener.onServerStop(reason) }
                close(code = 1000, reason = reason, notifyListener = false)
            }
            "PING" -> {
                val pong = JSONObject().put("type", "PONG").toString()
                sendTextJson(pong)
            }
            "STATUS" -> {
                val status = obj.optString("status", "ACTIVE").trim().uppercase(Locale.US)
                val opActive = if (obj.has("operator_active") && !obj.isNull("operator_active")) {
                    obj.optBoolean("operator_active", true)
                } else {
                    null
                }
                runCatching { listener.onServerStatus(status, opActive) }
            }
        }
    }

    private fun notifyClosedOnce(
        isTerminal: Boolean,
        closeCode: Int?,
        httpStatus: Int?,
        reason: String
    ) {
        if (closedNotified.compareAndSet(false, true)) {
            runCatching { listener.onClosed(isTerminal, closeCode, httpStatus, reason) }
        }
    }
}
