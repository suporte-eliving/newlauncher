package com.newlauncher.tv

import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.accessibility.TtsEngineAdapter
import com.newlauncher.tv.accessibility.TvVoiceGuide
import com.newlauncher.tv.assist.RemoteAssistPolicy
import com.newlauncher.tv.assist.RemoteAssistTransportMode
import com.newlauncher.tv.assist.RemoteAssistWsClient
import com.newlauncher.tv.assist.RemoteAssistWsListener
import com.newlauncher.tv.assist.RemoteInputAction
import com.newlauncher.tv.assist.Rfc6455Codec
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import com.newlauncher.tv.core.HeartbeatScheduleController
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.WelcomeWizardPolicy
import com.newlauncher.tv.core.WelcomeWizardStep
import com.newlauncher.tv.shield.AutoRepairOutcomeType
import com.newlauncher.tv.shield.AutoRepairStepResult
import com.newlauncher.tv.shield.TvAutoRepairEngine
import com.newlauncher.tv.shield.TvAutoRepairGateway
import com.newlauncher.tv.system.BackendApiClient
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Suíte oficial NewLauncher TV **v5.1.0** (`versionCode = 50100`, `versionName = "5.1.0"`) — 100% JVM pura:
 * 1. Catraca v5.1.0 + todas as invariantes P0 intactas + parsing `#22 START_REMOTE_ASSIST` WS;
 * 2. Codec `Rfc6455Codec` (vetor oficial RFC, URLs ws/wss, Binary 16/64-bit, MASK=1, Ping/Pong, Close, limite OOM);
 * 3. Loopback real `RemoteAssistWsClient` contra `ServerSocket(0)` em `127.0.0.1` (headers, JPEG binário, Ping→Pong,
 *    `INPUT` KEY + `INPUT_TEXT` com sigilo P0, fallback não-terminal vs encerramento terminal 4410/410);
 * 4. FPS adaptativo WS (`resolveWsCaptureProfile` + `computeNextAdaptiveIntervalMs`);
 * 5. `TvAutoRepairEngine` (otimização, cache-only com/sem Acessibilidade, bloqueio ISP → Smart VPN, bloqueio P0, offline);
 * 6. `WelcomeWizardPolicy` (1 única vez pós-ativação, Pular, avanço automático Passo 1 → Passo 2);
 * 7. Payload & parser `POST /api/v1/device/help-request` + `HeartbeatScheduleController.activateLocalFastPoll(5, 300_000L)`;
 * 8. `TvVoiceGuide` offline-safe / null-safe (lazy init, pendingUtterance, exceção TTS, sanitizeSpeechText, shutdown idempotente).
 */
class EasyUxAndWsV510Test {

    // =========================================================================
    // BLOCO 1: Catraca v5.1.0 + Invariantes P0 + Comando #22 WS
    // =========================================================================
    @Test
    fun block1_version510_p0InvariantsIntact_andStartRemoteAssistWsFields() {
        assertEquals(50101, BuildConfig.VERSION_CODE)
        assertEquals("5.1.1", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
        assertEquals(27, PredefinedRemoteCommand.values().size)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)
        assertEquals(17, DeviceCleanerPolicy.CORE_PRESERVED_CLIENT_APPS.size)
        assertEquals(97, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.size)
        assertEquals(31, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.size)

        // Catraca P0 Device Owner: jamais bloqueia instalação/fontes desconhecidas
        val clearedBase = NewLauncherDeviceAdminReceiver.ALWAYS_CLEARED_USER_RESTRICTIONS_BASE
        assertTrue(clearedBase.contains("no_install_apps"))
        assertTrue(clearedBase.contains("no_install_unknown_sources"))
        assertEquals(
            "no_install_unknown_sources_globally",
            NewLauncherDeviceAdminReceiver.ALWAYS_CLEARED_USER_RESTRICTION_API_29
        )

        // Comando #22 START_REMOTE_ASSIST: lê ws_device_endpoint (fallback ws_endpoint) e ws_max_fps (default 6)
        val nowMs = 1_766_000_000_000L
        val payloadWithDeviceEndpoint = JSONObject()
            .put("session_id", "sess-510-a")
            .put("session_token", "tok-abc-123")
            .put("max_fps", 3)
            .put("ws_max_fps", 7)
            .put("ws_device_endpoint", "/api/v1/ws/remote-assist/device/sess-510-a")
            .put("ws_endpoint", "/legacy/ws/ignored")
        val reqA = RemoteAssistPolicy.parseStartCommandPayload(payloadWithDeviceEndpoint, nowMs)
        assertNotNull(reqA)
        assertEquals(3, reqA!!.maxFps)
        assertEquals(7, reqA.wsMaxFps)
        assertEquals("/api/v1/ws/remote-assist/device/sess-510-a", reqA.wsEndpoint)

        val payloadFallback = JSONObject()
            .put("session_id", "sess-510-b")
            .put("session_token", "tok-xyz-789")
            .put("ws_endpoint", "/api/v1/ws/remote-assist/device/sess-510-b")
        val reqB = RemoteAssistPolicy.parseStartCommandPayload(payloadFallback, nowMs)
        assertNotNull(reqB)
        assertEquals(6, reqB!!.wsMaxFps)
        assertEquals("/api/v1/ws/remote-assist/device/sess-510-b", reqB.wsEndpoint)
    }

    // =========================================================================
    // BLOCO 2: Codec Rfc6455Codec puro JVM
    // =========================================================================
    @Test
    fun block2_rfc6455Codec_acceptVectorUrlsMaskingBinary16And64BitPingPongCloseAndOomGuard() {
        // Vetor oficial da RFC 6455 Seção 1.3
        assertEquals(
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
            Rfc6455Codec.computeSecWebSocketAccept("dGhlIHNhbXBsZSBub25jZQ==")
        )

        // Conversão https->wss, http->ws e endpoints custom/default
        assertEquals(
            "wss://nossacidade.site/api/v1/ws/remote-assist/device/sess-1",
            Rfc6455Codec.buildWsUrl("https://nossacidade.site", "sess-1", null)
        )
        assertEquals(
            "ws://127.0.0.1:3333/api/v1/ws/remote-assist/device/sess-2",
            Rfc6455Codec.buildWsUrl("http://127.0.0.1:3333/", "sess-2", "/api/v1/ws/remote-assist/device/sess-2")
        )

        // Text frame (7-bit) com bit MASK=1 obrigatório
        val maskKey = byteArrayOf(0x12, 0x34, 0x56, 0x78)
        val txtPayload = """{"type":"META","width":854,"height":480,"seq":1}""".toByteArray(Charsets.UTF_8)
        val encodedText = Rfc6455Codec.encodeClientFrame(Rfc6455Codec.OPCODE_TEXT, txtPayload, maskKey)
        assertEquals(0x81, encodedText[0].toInt() and 0xFF)
        assertTrue("Bit MASK=1 é obrigatório cliente->servidor", (encodedText[1].toInt() and 0x80) != 0)
        val decodedText = Rfc6455Codec.readFrame(ByteArrayInputStream(encodedText))!!
        assertEquals(Rfc6455Codec.OPCODE_TEXT, decodedText.opcode)
        assertTrue(decodedText.masked)
        assertArrayEquals(txtPayload, decodedText.payload)

        // Binary frame JPEG 16-bit length (1.500 bytes)
        val jpeg16 = ByteArray(1_500) { idx ->
            when (idx) {
                0 -> 0xFF.toByte()
                1 -> 0xD8.toByte()
                2 -> 0xFF.toByte()
                else -> (idx and 0xFF).toByte()
            }
        }
        val encodedBin16 = Rfc6455Codec.encodeClientFrame(Rfc6455Codec.OPCODE_BINARY, jpeg16, maskKey)
        assertEquals(0x82, encodedBin16[0].toInt() and 0xFF)
        assertEquals(0x80 or 126, encodedBin16[1].toInt() and 0xFF)
        val decodedBin16 = Rfc6455Codec.readFrame(ByteArrayInputStream(encodedBin16), maxPayloadBytes = 4_096)!!
        assertEquals(Rfc6455Codec.OPCODE_BINARY, decodedBin16.opcode)
        assertArrayEquals(jpeg16, decodedBin16.payload)

        // Binary frame JPEG 64-bit length (70.000 bytes > 65.535)
        val jpeg64 = ByteArray(70_000) { idx -> (idx * 7 and 0xFF).toByte() }
        val encodedBin64 = Rfc6455Codec.encodeClientFrame(Rfc6455Codec.OPCODE_BINARY, jpeg64, maskKey)
        assertEquals(0x80 or 127, encodedBin64[1].toInt() and 0xFF)
        val decodedBin64 = Rfc6455Codec.readFrame(ByteArrayInputStream(encodedBin64), maxPayloadBytes = 100_000)!!
        assertEquals(Rfc6455Codec.OPCODE_BINARY, decodedBin64.opcode)
        assertArrayEquals(jpeg64, decodedBin64.payload)

        // Proteção OOM: frame acima do teto deve lançar IOException
        var rejectedOom = false
        try {
            Rfc6455Codec.readFrame(ByteArrayInputStream(encodedBin64), maxPayloadBytes = 65_536)
        } catch (err: IOException) {
            rejectedOom = err.message.orEmpty().contains("WS_FRAME_TOO_LARGE")
        }
        assertTrue("Frame acima do teto deve ser rejeitado", rejectedOom)

        // Ping / Pong e fragmentação FIN=0 + 0x0 com controle intercalado
        val fragStream = ByteArrayOutputStream().apply {
            write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_TEXT, "ola ".toByteArray(), fin = false))
            write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_PING, "hb".toByteArray(), fin = true))
            write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_CONTINUATION, "tv!".toByteArray(), fin = true))
        }
        var controlPingReceived = false
        val reassembled = Rfc6455Codec.readMessage(
            ByteArrayInputStream(fragStream.toByteArray()),
            onControlFrame = { ctrl ->
                if (ctrl.opcode == Rfc6455Codec.OPCODE_PING && String(ctrl.payload) == "hb") {
                    controlPingReceived = true
                }
            }
        )!!
        assertTrue(controlPingReceived)
        assertEquals("ola tv!", String(reassembled.payload, Charsets.UTF_8))

        // Classificação terminal vs recuperável
        listOf(1000, 4401, 4403, 4410).forEach { code ->
            assertTrue("Close $code deve ser terminal", Rfc6455Codec.isTerminalCloseCode(code))
        }
        listOf(1001, 1006, 1011, 1012, 1013).forEach { code ->
            assertFalse("Close $code deve acionar fallback HTTPS", Rfc6455Codec.isTerminalCloseCode(code))
        }
        listOf(401, 403, 410).forEach { status ->
            assertTrue("HTTP $status deve ser terminal", Rfc6455Codec.isTerminalHttpStatus(status))
        }
        listOf(404, 426, 502, 503, 504).forEach { status ->
            assertFalse("HTTP $status deve acionar fallback HTTPS", Rfc6455Codec.isTerminalHttpStatus(status))
        }
    }

    // =========================================================================
    // BLOCO 3: Loopback REAL ServerSocket(0) em 127.0.0.1 do RemoteAssistWsClient
    // =========================================================================
    @Test
    fun block3_realLoopbackWebSocket_authHeadersBinaryJpegPingPongInputsSecretPrivacyFallbackAndTerminalClose() {
        val secretTypedPassword = "SenhaUltraSecretaTv#9921"
        val jpegPayload = byteArrayOf(
            0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(),
            0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0xFF.toByte(), 0xD9.toByte()
        )

        // 3A. Fluxo completo: handshake auth + binary JPEG mascarado + Ping->Pong + INPUT KEY & INPUT_TEXT + Close 4410 (terminal)
        ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).use { server ->
            val port = server.localPort
            val capturedHeaders = AtomicReference<Map<String, String>>(emptyMap())
            val capturedBinaryFrame = AtomicReference<ByteArray?>(null)
            val capturedBinaryWasMasked = AtomicBoolean(false)
            val capturedPongPayload = AtomicReference<String?>(null)
            val serverDoneLatch = CountDownLatch(1)

            val serverThread = Thread {
                try {
                    server.soTimeout = 5_000
                    server.accept().use { clientSock ->
                        clientSock.soTimeout = 5_000
                        val input = clientSock.getInputStream()
                        val output = clientSock.getOutputStream()

                        val reqHeaders = readRawHttpRequestHeaders(input)
                        capturedHeaders.set(reqHeaders)
                        val key = reqHeaders["sec-websocket-key"].orEmpty()
                        val accept = Rfc6455Codec.computeSecWebSocketAccept(key)
                        val resp = (
                            "HTTP/1.1 101 Switching Protocols\r\n" +
                                "Upgrade: websocket\r\n" +
                                "Connection: Upgrade\r\n" +
                                "Sec-WebSocket-Accept: $accept\r\n\r\n"
                            ).toByteArray(Charsets.US_ASCII)
                        output.write(resp)
                        output.flush()

                        // 1. Recebe frame binário JPEG enviado pela TV Box
                        val binFrame = Rfc6455Codec.readFrame(input, maxPayloadBytes = 65_536)!!
                        capturedBinaryWasMasked.set(binFrame.masked)
                        capturedBinaryFrame.set(binFrame.payload)

                        // 2. Envia RFC Ping -> espera Pong automático com mesmo payload
                        output.write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_PING, "ping-510".toByteArray()))
                        output.flush()
                        val pongFrame = Rfc6455Codec.readFrame(input, maxPayloadBytes = 4_096)!!
                        if (pongFrame.opcode == Rfc6455Codec.OPCODE_PONG) {
                            capturedPongPayload.set(String(pongFrame.payload, Charsets.UTF_8))
                        }

                        // 3. Envia INPUT KEY e INPUT_TEXT (com senha secreta)
                        val keyMsg = """{"type":"INPUT","input":{"seq":1,"type":"KEY","key":"DPAD_DOWN"}}"""
                        val textMsg = """{"type":"INPUT","input":{"seq":2,"type":"INPUT_TEXT","text":"$secretTypedPassword","submit":true}}"""
                        output.write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_TEXT, keyMsg.toByteArray(Charsets.UTF_8)))
                        output.write(Rfc6455Codec.encodeServerFrame(Rfc6455Codec.OPCODE_TEXT, textMsg.toByteArray(Charsets.UTF_8)))
                        output.flush()

                        Thread.sleep(80L)

                        // 4. Envia Close 4410 (sessão encerrada -> terminal!)
                        output.write(
                            Rfc6455Codec.encodeServerFrame(
                                Rfc6455Codec.OPCODE_CLOSE,
                                Rfc6455Codec.buildClosePayload(4410, "SESSION_ENDED")
                            )
                        )
                        output.flush()
                    }
                } finally {
                    serverDoneLatch.countDown()
                }
            }.apply { isDaemon = true; start() }

            val receivedActions = CopyOnWriteArrayList<RemoteInputAction>()
            val inputsLatch = CountDownLatch(2)
            val closedLatch = CountDownLatch(1)
            val closedTerminal = AtomicBoolean(false)
            val closedCode = AtomicReference<Int?>(null)

            val wsUrl = Rfc6455Codec.buildWsUrl("http://127.0.0.1:$port", "sess-loop-1", null)
            val client = RemoteAssistWsClient(
                wsUrl = wsUrl,
                deviceToken = "dev-tok-510",
                sessionToken = "assist-tok-510",
                socketOpener = { host, p, _, connMs, readMs ->
                    Socket().apply {
                        tcpNoDelay = true
                        soTimeout = readMs
                        connect(InetSocketAddress(host, p), connMs)
                    }
                },
                listener = object : RemoteAssistWsListener {
                    override fun onInputAction(action: RemoteInputAction) {
                        receivedActions.add(action)
                        inputsLatch.countDown()
                    }

                    override fun onClosed(isTerminal: Boolean, closeCode: Int?, httpStatus: Int?, reason: String) {
                        closedTerminal.set(isTerminal)
                        closedCode.set(closeCode)
                        closedLatch.countDown()
                    }
                }
            )

            assertTrue("Cliente WS deve conectar ao loopback real", client.connect())
            assertTrue("Envio JPEG binário deve retornar true", client.sendBinaryFrame(jpegPayload))
            assertTrue("Deve receber 2 ações INPUT pelo socket", inputsLatch.await(4, TimeUnit.SECONDS))
            assertTrue("Deve encerrar ao receber Close 4410", closedLatch.await(4, TimeUnit.SECONDS))
            assertTrue(serverDoneLatch.await(4, TimeUnit.SECONDS))
            serverThread.join(1_000)

            val hdrs = capturedHeaders.get()
            assertEquals("Bearer dev-tok-510", hdrs["authorization"])
            assertEquals("assist-tok-510", hdrs["x-assist-token"])
            assertTrue("Frame binário enviado pelo cliente deve estar mascarado (MASK=1)", capturedBinaryWasMasked.get())
            assertArrayEquals(jpegPayload, capturedBinaryFrame.get())
            assertEquals("ping-510", capturedPongPayload.get())

            assertEquals(2, receivedActions.size)
            assertEquals(RemoteInputAction.Key(seq = 1L, key = "DPAD_DOWN"), receivedActions[0])
            val textAction = receivedActions[1] as RemoteInputAction.InputText
            assertEquals(secretTypedPassword, textAction.text)
            assertTrue(textAction.submit)
            // P0: safeLogSummary JAMAIS pode expor o texto digitado!
            val safeSummary = textAction.safeLogSummary()
            assertFalse(safeSummary.contains(secretTypedPassword))
            assertTrue(safeSummary.contains("len=${secretTypedPassword.length}"))

            assertTrue("Close 4410 deve encerrar sessão definitivamente (isTerminal=true)", closedTerminal.get())
            assertEquals(4410, closedCode.get())
        }

        // 3B. Queda abrupta de socket -> fallback HTTPS (isTerminal=false)
        ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).use { server ->
            val port = server.localPort
            Thread {
                server.soTimeout = 5_000
                server.accept().use { sock ->
                    val hdrs = readRawHttpRequestHeaders(sock.getInputStream())
                    val accept = Rfc6455Codec.computeSecWebSocketAccept(hdrs["sec-websocket-key"].orEmpty())
                    val out = sock.getOutputStream()
                    out.write(
                        ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n")
                            .toByteArray(Charsets.US_ASCII)
                    )
                    out.flush()
                    Thread.sleep(60L)
                    // Fecha abruptamente sem frame CLOSE (simula queda de Wi-Fi/proxy)
                }
            }.apply { isDaemon = true; start() }

            val closedLatch = CountDownLatch(1)
            val isTerminalRef = AtomicBoolean(true)
            val client = RemoteAssistWsClient(
                wsUrl = "ws://127.0.0.1:$port/api/v1/ws/remote-assist/device/sess-drop",
                deviceToken = "dev-tok",
                sessionToken = "sess-tok",
                socketOpener = { host, p, _, connMs, readMs ->
                    Socket().apply { soTimeout = readMs; connect(InetSocketAddress(host, p), connMs) }
                },
                listener = object : RemoteAssistWsListener {
                    override fun onClosed(isTerminal: Boolean, closeCode: Int?, httpStatus: Int?, reason: String) {
                        isTerminalRef.set(isTerminal)
                        closedLatch.countDown()
                    }
                }
            )
            assertTrue(client.connect())
            assertTrue(closedLatch.await(4, TimeUnit.SECONDS))
            assertFalse("Queda abrupta deve acionar fallback HTTPS (isTerminal=false)", isTerminalRef.get())
        }

        // 3C. HTTP 502 (recuperável -> fallback) vs HTTP 410 (terminal -> encerra sessão)
        listOf(502 to false, 410 to true).forEach { (httpCode, expectedTerminal) ->
            ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).use { server ->
                val port = server.localPort
                Thread {
                    server.soTimeout = 5_000
                    server.accept().use { sock ->
                        readRawHttpRequestHeaders(sock.getInputStream())
                        val body = "HTTP/1.1 $httpCode Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        sock.getOutputStream().write(body.toByteArray(Charsets.US_ASCII))
                        sock.getOutputStream().flush()
                    }
                }.apply { isDaemon = true; start() }

                val closedLatch = CountDownLatch(1)
                val isTerminalRef = AtomicBoolean(!expectedTerminal)
                val statusRef = AtomicReference<Int?>(null)
                val client = RemoteAssistWsClient(
                    wsUrl = "ws://127.0.0.1:$port/api/v1/ws/remote-assist/device/sess-http-$httpCode",
                    deviceToken = "dev-tok",
                    sessionToken = "sess-tok",
                    socketOpener = { host, p, _, connMs, readMs ->
                        Socket().apply { soTimeout = readMs; connect(InetSocketAddress(host, p), connMs) }
                    },
                    listener = object : RemoteAssistWsListener {
                        override fun onClosed(isTerminal: Boolean, closeCode: Int?, httpStatus: Int?, reason: String) {
                            isTerminalRef.set(isTerminal)
                            statusRef.set(httpStatus)
                            closedLatch.countDown()
                        }
                    }
                )
                assertFalse(client.connect())
                assertTrue(closedLatch.await(4, TimeUnit.SECONDS))
                assertEquals(httpCode, statusRef.get())
                assertEquals(expectedTerminal, isTerminalRef.get())
            }
        }
    }

    // =========================================================================
    // BLOCO 4: FPS Adaptativo WS vs Fallback HTTPS
    // =========================================================================
    @Test
    fun block4_wsAdaptiveCaptureProfileAndIntervalCalculation() {
        // RAM > 1536 MB (ex.: 2048 MB)
        val highRamProfile = RemoteAssistPolicy.resolveWsCaptureProfile(ramTotalMb = 2_048L)
        assertEquals(854, highRamProfile.width)
        assertEquals(480, highRamProfile.height)
        assertEquals(58, highRamProfile.jpegQuality)
        assertTrue(highRamProfile.minIntervalMs in 130L..170L)
        assertEquals(140L, highRamProfile.minIntervalMs)
        assertEquals(240L, highRamProfile.throttledIntervalMs)

        // Throttle imediato se sendDurationMs > 180ms
        val throttledHigh = RemoteAssistPolicy.computeNextAdaptiveIntervalMs(
            transport = RemoteAssistTransportMode.WEBSOCKET,
            sendDurationMs = 230L,
            wsProfile = highRamProfile,
            httpsBaseIntervalMs = 333L,
            currentIntervalMs = 140L
        )
        assertEquals(240L, throttledHigh)

        // Recuperação suave quando rede melhora (<= 120ms)
        val stepBack1 = RemoteAssistPolicy.computeNextAdaptiveIntervalMs(
            transport = RemoteAssistTransportMode.WEBSOCKET,
            sendDurationMs = 45L,
            wsProfile = highRamProfile,
            httpsBaseIntervalMs = 333L,
            currentIntervalMs = throttledHigh
        )
        assertEquals(200L, stepBack1)

        // RAM <= 1536 MB (ex.: TV Box 1 GB)
        val lowRamProfile = RemoteAssistPolicy.resolveWsCaptureProfile(ramTotalMb = 1_024L)
        assertEquals(640, lowRamProfile.width)
        assertEquals(360, lowRamProfile.height)
        assertEquals(52, lowRamProfile.jpegQuality)
        assertTrue(lowRamProfile.minIntervalMs in 250L..330L)
        assertEquals(280L, lowRamProfile.minIntervalMs)
        assertEquals(420L, lowRamProfile.throttledIntervalMs)

        // Fallback HTTPS: > 450ms -> 1000ms
        val httpsSlow = RemoteAssistPolicy.computeNextAdaptiveIntervalMs(
            transport = RemoteAssistTransportMode.HTTPS_FALLBACK,
            sendDurationMs = 520L,
            wsProfile = lowRamProfile,
            httpsBaseIntervalMs = 500L,
            currentIntervalMs = 500L
        )
        assertEquals(1_000L, httpsSlow)

        val httpsFast = RemoteAssistPolicy.computeNextAdaptiveIntervalMs(
            transport = RemoteAssistTransportMode.HTTPS_FALLBACK,
            sendDurationMs = 180L,
            wsProfile = lowRamProfile,
            httpsBaseIntervalMs = 500L,
            currentIntervalMs = 1_000L
        )
        assertEquals(500L, httpsFast)
    }

    // =========================================================================
    // BLOCO 5: TvAutoRepairEngine (Cache-Only P0 + Bloqueio ISP + P0 VPN)
    // =========================================================================
    @Test
    fun block5_tvAutoRepairEngine_allScenariosAndP0Guards() {
        // 5A. TV saudável -> OPTIMIZED_OK
        val gwHealthy = FakeAutoRepairGateway(tvPkg = "com.global.unitviptv", cacheMb = 25.0)
        val repHealthy = TvAutoRepairEngine(gwHealthy).runAutoRepair(stepDelayMs = 0L)
        assertEquals(AutoRepairOutcomeType.OPTIMIZED_OK, repHealthy.outcome)
        assertTrue(repHealthy.resolved)
        assertFalse(gwHealthy.clearCacheCalled)
        assertFalse(gwHealthy.vpnActivateCalled)
        assertEquals(3, repHealthy.steps.size)
        val stepJson = repHealthy.steps.first().toJson()
        assertEquals(TvAutoRepairEngine.STEP_RAM_AND_APKS, stepJson.getString("step"))
        assertTrue(stepJson.getBoolean("ok"))

        // 5B. Cache alto (>= 80 MB) + Acessibilidade ativa -> chama SOMENTE cache (nunca clear data!)
        val gwHighCache = FakeAutoRepairGateway(
            tvPkg = "com.global.unitviptv",
            cacheMb = 142.5,
            accessibilityEnabled = true
        )
        val repHighCache = TvAutoRepairEngine(gwHighCache).runAutoRepair(stepDelayMs = 0L)
        assertEquals(AutoRepairOutcomeType.OPTIMIZED_OK, repHighCache.outcome)
        assertTrue("Deve limpar SOMENTE cache via Acessibilidade", gwHighCache.clearCacheCalled)
        assertEquals("com.global.unitviptv", gwHighCache.lastClearedCachePkg)

        // 5C. Bloqueio ISP DNS/DoH -> ativa Smart VPN seletiva automaticamente
        val gwIspBlock = FakeAutoRepairGateway(
            tvPkg = "com.global.unitviptv",
            ispProbe = IspBlockProbeSnapshot(
                checkedAtEpochMs = 1_766_000_000_000L,
                systemDnsOk = false,
                dohDnsOk = true,
                dnsHijackSuspected = true,
                directTvOk = false,
                controlPlaneOk = true,
                evidenceCode = "ISP_DNS_POISONED_SINKHOLE"
            ),
            vpnResultState = SmartConnectionState.VPN_ACTIVE
        )
        val repIsp = TvAutoRepairEngine(gwIspBlock).runAutoRepair(stepDelayMs = 0L)
        assertEquals(AutoRepairOutcomeType.ISP_BLOCK_TURBO_ENABLED, repIsp.outcome)
        assertTrue(repIsp.resolved)
        assertTrue(repIsp.vpnActivated)
        assertTrue(gwIspBlock.policySyncedCalled)
        assertTrue(gwIspBlock.vpnActivateCalled)
        assertEquals("com.global.unitviptv", gwIspBlock.lastVpnTargetPkg)

        // 5D. Bloqueio ISP em pacote PROTEGIDO P0 (YouTube) -> NUNCA aciona VPN!
        val gwProtected = FakeAutoRepairGateway(
            tvPkg = "com.google.android.youtube.tv",
            ispProbe = IspBlockProbeSnapshot(
                checkedAtEpochMs = 1_766_000_000_000L,
                systemDnsOk = false,
                dohDnsOk = true,
                dnsHijackSuspected = true,
                directTvOk = false,
                controlPlaneOk = true,
                evidenceCode = "ISP_DNS_POISONED_SINKHOLE"
            ),
            vpnResultState = SmartConnectionState.VPN_ACTIVE
        )
        val repProtected = TvAutoRepairEngine(gwProtected).runAutoRepair(stepDelayMs = 0L)
        assertFalse("Pacote protegido P0 JAMAIS pode acionar Smart VPN", gwProtected.vpnActivateCalled)
        assertFalse(repProtected.vpnActivated)
        assertTrue(repProtected.ispBlockedDetected)

        // 5E. Sem internet -> NO_INTERNET
        val gwOffline = FakeAutoRepairGateway(tvPkg = "com.global.unitviptv", hasInternet = false)
        val repOffline = TvAutoRepairEngine(gwOffline).runAutoRepair(stepDelayMs = 0L)
        assertEquals(AutoRepairOutcomeType.NO_INTERNET, repOffline.outcome)
        assertFalse(repOffline.resolved)
    }

    // =========================================================================
    // BLOCO 6: WelcomeWizardPolicy
    // =========================================================================
    @Test
    fun block6_welcomeWizardPolicy_showsOnceAndAutoAdvancesOnAccessibilityReturn() {
        assertTrue(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = false,
                isAccessibilityEnabled = false,
                hasActiveDialog = false,
                hasPendingDownloadFlow = false
            )
        )

        // Qualquer condição bloqueante impede abertura (Pular/concluído, Device Owner, Acessibilidade já ativa, etc.)
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = true,
                isDeviceOwner = false,
                isAccessibilityEnabled = false,
                hasActiveDialog = false
            )
        )
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = true,
                isAccessibilityEnabled = false,
                hasActiveDialog = false
            )
        )
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = false,
                isAccessibilityEnabled = true,
                hasActiveDialog = false
            )
        )
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = false,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = false,
                isAccessibilityEnabled = false,
                hasActiveDialog = false
            )
        )
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = true,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = false,
                isAccessibilityEnabled = false,
                hasActiveDialog = false
            )
        )
        assertFalse(
            WelcomeWizardPolicy.shouldShowOnFirstActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                isWelcomeWizardCompleted = false,
                isDeviceOwner = false,
                isAccessibilityEnabled = false,
                hasActiveDialog = false,
                hasPendingDownloadFlow = true
            )
        )

        // Avanço automático Passo 1 -> Passo 2 quando Acessibilidade conecta
        assertEquals(
            WelcomeWizardStep.STEP_2_CLEAN,
            WelcomeWizardPolicy.nextStepAfterAccessibilityReturn(WelcomeWizardStep.STEP_1_SHIELD, true)
        )
        assertEquals(
            WelcomeWizardStep.STEP_1_SHIELD,
            WelcomeWizardPolicy.nextStepAfterAccessibilityReturn(WelcomeWizardStep.STEP_1_SHIELD, false)
        )
        assertEquals(
            WelcomeWizardStep.STEP_2_CLEAN,
            WelcomeWizardPolicy.nextStepAfterAccessibilityReturn(WelcomeWizardStep.STEP_2_CLEAN, true)
        )
    }

    // =========================================================================
    // BLOCO 7: Help Request payload/parser + HeartbeatScheduleController SOS Fast-Poll
    // =========================================================================
    @Test
    fun block7_helpRequestPayloadParser_andSosLocalFastPoll300s() {
        val steps = listOf(
            AutoRepairStepResult("RAM_AND_APKS", "Memória", true, "OK").toJson(),
            AutoRepairStepResult("TV_APP_CACHE", "Cache TV", true, "Cache limpo").toJson()
        )
        val diag = JSONObject().put("internet_ok", true).put("ram_total_mb", 2048)
        val payload = BackendApiClient.buildHelpRequestPayload(
            reason = "TV travando nos canais",
            autoRepairAttempted = true,
            autoRepairResolved = false,
            autoRepairSteps = steps,
            diagnosticsReport = diag
        )
        assertEquals("TV travando nos canais", payload.getString("reason"))
        assertTrue(payload.getBoolean("auto_repair_attempted"))
        assertFalse(payload.getBoolean("auto_repair_resolved"))
        assertEquals(2, payload.getJSONArray("auto_repair_steps").length())
        assertEquals("RAM_AND_APKS", payload.getJSONArray("auto_repair_steps").getJSONObject(0).getString("step"))
        assertEquals(2048, payload.getJSONObject("diagnostics_report").getInt("ram_total_mb"))

        // Resposta JSON plano (201)
        val flatOutcome = BackendApiClient.parseHelpRequestResponse(
            201,
            """{"id":"hr-001","status":"OPEN","support_message":"Seu pedido chegou!"}"""
        )
        assertTrue(flatOutcome.ok)
        assertEquals("hr-001", flatOutcome.id)
        assertEquals("OPEN", flatOutcome.status)
        assertEquals("Seu pedido chegou!", flatOutcome.supportMessage)

        // Resposta envelope { data: {...} }
        val envOutcome = BackendApiClient.parseHelpRequestResponse(
            201,
            """{"data":{"id":"hr-002","status":"OPEN","support_message":"Equipe notificada."}}"""
        )
        assertTrue(envOutcome.ok)
        assertEquals("hr-002", envOutcome.id)
        assertEquals("Equipe notificada.", envOutcome.supportMessage)

        // Erro HTTP 429
        val rateLimited = BackendApiClient.parseHelpRequestResponse(429, """{"error":{"code":"RATE_LIMITED"}}""")
        assertFalse(rateLimited.ok)
        assertEquals("RATE_LIMITED", rateLimited.errorCode)

        // HeartbeatScheduleController: Fast-Poll local SOS 5s por 300s (preservando 120s do servidor!)
        val hb = HeartbeatScheduleController()
        val t0 = 1_766_000_000_000L
        assertEquals(5_000L, hb.activateLocalFastPoll(5, 300_000L, nowEpochMs = t0))
        assertTrue(hb.isFastPollActive(t0 + 299_000L))
        assertEquals(5_000L, hb.currentIntervalMs(t0 + 299_000L))
        assertFalse(hb.isFastPollActive(t0 + 300_001L))
        assertEquals(60_000L, hb.currentIntervalMs(t0 + 300_001L))

        // Retrocompatibilidade onServerRecommendedInterval: continua com 120s
        assertEquals(5_000L, hb.onServerRecommendedInterval(5, t0 + 400_000L))
        assertTrue(hb.isFastPollActive(t0 + 519_000L))
        assertFalse(hb.isFastPollActive(t0 + 520_001L))
    }

    // =========================================================================
    // BLOCO 8: TvVoiceGuide offline-safe / null-safe
    // =========================================================================
    @Test
    fun block8_tvVoiceGuide_nullSafeOfflineSafeLazyPendingQueueSanitizeAndIdempotentShutdown() {
        // 8A. context = null sem engineFactory -> silencioso, marca unavailable
        val nullGuide = TvVoiceGuide(context = null, enabledProvider = { true })
        nullGuide.speak("Olá TV")
        assertTrue(nullGuide.isUnavailable())
        assertFalse(nullGuide.isReady())
        nullGuide.shutdown()

        // 8B. Exceção na engineFactory (TV Box sem TTS) -> silencioso, sem crash
        val brokenGuide = TvVoiceGuide(
            context = null,
            enabledProvider = { true },
            engineFactory = { _, _ -> throw IllegalStateException("TTS indisponível nesta ROM") }
        )
        brokenGuide.speak("Testando erro TTS")
        assertTrue(brokenGuide.isUnavailable())

        // 8C. enabled = false -> ZERO inicialização de TTS
        val initCountDisabled = AtomicInteger(0)
        val disabledGuide = TvVoiceGuide(
            context = null,
            enabledProvider = { false },
            engineFactory = { _, _ ->
                initCountDisabled.incrementAndGet()
                FakeTtsAdapter()
            }
        )
        disabledGuide.speak("Não deve inicializar")
        assertEquals(0, initCountDisabled.get())

        // 8D. Lazy init + fila pendingUtterance antes de onInit(true) + speechRate 0.95f + shutdown idempotente
        val fakeAdapter = FakeTtsAdapter()
        var initCallback: ((Boolean) -> Unit)? = null
        val guide = TvVoiceGuide(
            context = null,
            enabledProvider = { true },
            engineFactory = { _, cb ->
                initCallback = cb
                fakeAdapter
            }
        )
        guide.speak("Primeira frase antiga")
        guide.speak("Segunda frase mais recente")
        assertNotNull(initCallback)
        assertTrue("Ainda não falou antes de onInit(SUCCESS)", fakeAdapter.spokenTexts.isEmpty())

        initCallback!!.invoke(true)
        assertTrue(guide.isReady())
        assertEquals(TvVoiceGuide.DEFAULT_SPEECH_RATE, fakeAdapter.lastSpeechRate, 0.001f)
        assertEquals(listOf("Segunda frase mais recente"), fakeAdapter.spokenTexts)

        guide.speak(TvVoiceGuide.Scripts.WELCOME_STEP_3)
        assertEquals(2, fakeAdapter.spokenTexts.size)

        guide.shutdown()
        guide.shutdown() // idempotente!
        assertEquals(1, fakeAdapter.shutdownCalls)
        assertTrue(guide.isShutdown())

        // 8E. Sanitização de símbolos, emojis, quebras de linha e limite 240 chars
        val sanitized = TvVoiceGuide.sanitizeSpeechText("• Olá!\n● Aperte OK → ✓ 📺\nMenu ⋮ agora")
        assertFalse(sanitized.contains("•"))
        assertFalse(sanitized.contains("●"))
        assertFalse(sanitized.contains("→"))
        assertFalse(sanitized.contains("✓"))
        assertFalse(sanitized.contains("⋮"))
        assertFalse(sanitized.contains("\n"))
        assertTrue(sanitized.contains("Olá!"))
        assertTrue(sanitized.contains("Aperte OK"))

        val longText = "palavra ".repeat(60)
        val truncated = TvVoiceGuide.sanitizeSpeechText(longText)
        assertTrue("Limite máximo de 240 caracteres", truncated.length <= TvVoiceGuide.MAX_SPEECH_CHARS)
    }

    // =========================================================================
    // Helpers de Teste (Puros JVM)
    // =========================================================================
    private fun readRawHttpRequestHeaders(input: java.io.InputStream): Map<String, String> {
        val baos = ByteArrayOutputStream()
        var state = 0
        while (baos.size() < 16_384) {
            val b = input.read()
            if (b == -1) break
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
        val lines = String(baos.toByteArray(), Charsets.ISO_8859_1).split("\r\n")
        val map = LinkedHashMap<String, String>()
        for (i in 1 until lines.size) {
            val line = lines[i]
            if (line.isEmpty()) break
            val idx = line.indexOf(':')
            if (idx > 0) {
                map[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
            }
        }
        return map
    }

    private class FakeTtsAdapter(
        private val ptBrSupported: Boolean = true
    ) : TtsEngineAdapter {
        val spokenTexts = mutableListOf<String>()
        var lastSpeechRate: Float = 1.0f
        var stopCalls: Int = 0
        var shutdownCalls: Int = 0

        override fun setLanguagePtBr(): Boolean = ptBrSupported
        override fun setSpeechRate(rate: Float) { lastSpeechRate = rate }
        override fun speakFlush(text: String, utteranceId: String) { spokenTexts.add(text) }
        override fun stop() { stopCalls++ }
        override fun shutdown() { shutdownCalls++ }
    }

    private class FakeAutoRepairGateway(
        private val tvPkg: String = "com.global.unitviptv",
        private val tvInstalled: Boolean = true,
        private val cacheMb: Double? = 20.0,
        private val crashes24h: Int = 0,
        private val accessibilityEnabled: Boolean = false,
        private val hasInternet: Boolean = true,
        private val ispProbe: IspBlockProbeSnapshot? = IspBlockProbeSnapshot(
            checkedAtEpochMs = 1_766_000_000_000L,
            systemDnsOk = true,
            dohDnsOk = true,
            dnsHijackSuspected = false,
            directTvOk = true,
            controlPlaneOk = true,
            evidenceCode = "DIRECT_OK"
        ),
        private val vpnResultState: SmartConnectionState = SmartConnectionState.VPN_ACTIVE
    ) : TvAutoRepairGateway {
        var clearCacheCalled: Boolean = false
        var lastClearedCachePkg: String? = null
        var restartBgCalled: Boolean = false
        var policySyncedCalled: Boolean = false
        var vpnActivateCalled: Boolean = false
        var lastVpnTargetPkg: String? = null

        override fun quickBoostRam(): Int = 3
        override fun clearExpiredApksMb(): Double = 12.4
        override fun resolveTvAppPackage(): String = tvPkg
        override fun isPackageInstalled(packageName: String): Boolean = tvInstalled && packageName == tvPkg
        override fun getTvAppCacheMb(packageName: String): Double? = cacheMb
        override fun getRecentTvCrashCount24h(): Int = crashes24h
        override fun isAccessibilityEnabled(): Boolean = accessibilityEnabled
        override fun clearTvAppCacheOnlyViaAccessibility(packageName: String): Pair<Boolean, String> {
            clearCacheCalled = true
            lastClearedCachePkg = packageName
            return true to "Cache limpo"
        }
        override fun restartTvAppBackgroundProcess(packageName: String) {
            restartBgCalled = true
        }
        override fun hasPhysicalInternet(): Boolean = hasInternet
        override fun runIspBlockProbe(packageName: String): IspBlockProbeSnapshot? = ispProbe
        override fun ensureVpnPolicySynced(packageName: String) {
            policySyncedCalled = true
        }
        override fun activateSelectiveVpn(packageName: String, triggerHint: String): SmartConnectionState {
            vpnActivateCalled = true
            lastVpnTargetPkg = packageName
            return vpnResultState
        }
        override fun lastVpnReasonCode(): String = "OK"
    }
}
