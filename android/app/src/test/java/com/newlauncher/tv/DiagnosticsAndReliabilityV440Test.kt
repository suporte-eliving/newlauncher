package com.newlauncher.tv

import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.core.HeartbeatScheduleController
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.system.DeviceDiagnosticsCollector
import com.newlauncher.tv.system.DirectImageLoader
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Suíte unitária oficial v4.4.0 (`versionCode = 40400`, `versionName = "4.4.0"`):
 * - Ring buffer persistente + sanitização de segredos em [DiagnosticEventLog]
 * - Comando remoto #21 `COLLECT_DIAGNOSTICS` com HMAC-SHA256 e anti-replay
 * - Detecção de armazenamento adulterado (`storage_spoofed`, caso real TV Box Fátima)
 * - Fast-Poll 5s por até 2 min em Modo Suporte (`HeartbeatScheduleController`)
 * - Limpeza LRU em disco de imagens (`DirectImageLoader.pruneDiskCacheLru`, mantendo 16 arquivos)
 * - Helpers puros do `DeviceDiagnosticsCollector` (latência mediana/jitter, speedtest Mbps, clock skew)
 */
class DiagnosticsAndReliabilityV440Test {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun diagnosticEventLog_enforcesRingBufferOf30PersistsToDiskSanitizesSecretsAndIsThreadSafe() {
        val logFile = File(tempFolder.root, "nl_diag_events.jsonl")
        var fakeClockMs = 1_764_877_200_000L
        val log = DiagnosticEventLog(
            storageFile = logFile,
            maxEntries = 30,
            nowEpochMsProvider = { fakeClockMs += 1_000L; fakeClockMs }
        )

        // Insere 40 eventos -> ring buffer deve manter exatamente os 30 mais recentes
        for (i in 1..40) {
            log.info("LAUNCHER", "EVT_$i", "Evento número $i")
        }
        val snap = log.snapshot()
        assertEquals(30, snap.size)
        assertEquals("EVT_11", snap.first().code)
        assertEquals("EVT_40", snap.last().code)

        // Sanitização estrita de segredos (Bearer, JWT, password, token)
        val sanitized = log.error(
            "NETWORK",
            "AUTH_FAIL",
            "Authorization: Bearer abc.def.ghi jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig123 password=segredo token=xyz999"
        )
        assertFalse(sanitized.message.contains("abc.def.ghi"))
        assertFalse(sanitized.message.contains("eyJhbGci"))
        assertFalse(sanitized.message.contains("segredo"))
        assertFalse(sanitized.message.contains("xyz999"))
        assertTrue(sanitized.message.contains("[REDACTED]"))

        // Arquivo persistido deve ser compacto e recarregável em nova instância
        assertTrue(logFile.exists())
        assertTrue(logFile.length() in 1L..DiagnosticEventLog.MAX_FILE_BYTES.toLong())

        val reloaded = DiagnosticEventLog(storageFile = logFile, maxEntries = 30)
        assertEquals(30, reloaded.size())
        assertEquals("AUTH_FAIL", reloaded.snapshot().last().code)
        assertEquals(30, reloaded.toJsonArray().length())

        // Concorrência thread-safe
        val pool = Executors.newFixedThreadPool(4)
        val latch = CountDownLatch(4)
        repeat(4) { workerId ->
            pool.execute {
                try {
                    repeat(25) { n ->
                        reloaded.warn("VPN", "CONC_${workerId}_$n", "tick $n")
                    }
                } finally {
                    latch.countDown()
                }
            }
        }
        assertTrue(latch.await(5, TimeUnit.SECONDS))
        pool.shutdownNow()
        assertEquals(30, reloaded.size())
    }

    @Test
    fun collectDiagnosticsIs21stRemoteCommandWithHmacAndAntiReplay() {
        assertEquals(27, PredefinedRemoteCommand.values().size)
        assertEquals(
            PredefinedRemoteCommand.COLLECT_DIAGNOSTICS,
            PredefinedRemoteCommand.fromWireName("COLLECT_DIAGNOSTICS")
        )
        assertEquals(
            PredefinedRemoteCommand.COLLECT_DIAGNOSTICS,
            PredefinedRemoteCommand.fromWireName("  collect_diagnostics ")
        )

        val secret = "v440-diag-hmac-secret".toByteArray(Charsets.UTF_8)
        val fixedNowMs = 1_764_877_200_000L
        var capturedSpeedtestFlag: Boolean? = null

        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-fatima-01" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    assertEquals(PredefinedRemoteCommand.COLLECT_DIAGNOSTICS, command)
                    capturedSpeedtestFlag = payload.optBoolean("include_speedtest", true)
                    return true to "Raio-X enviado (snap-123)."
                }
            },
            clockNowMs = { fixedNowMs }
        )

        val unsigned = RemoteCommandEnvelope(
            id = "cmd-diag-440",
            tenantId = "tenant-topflix",
            deviceId = "dev-fatima-01",
            commandType = "COLLECT_DIAGNOSTICS",
            payloadJson = """{"include_speedtest":true}""",
            nonce = "nonce-diag-440-a",
            signature = "",
            expiresAtIso = "2027-01-01T00:00:00.000Z"
        )
        val signed = unsigned.copy(signature = RemoteCommandExecutor.signCommand(unsigned, secret))

        val ack = executor.process(signed)
        assertEquals(CommandAckStatus.EXECUTED, ack.status)
        assertEquals("OK", ack.reasonCode)
        assertEquals(true, capturedSpeedtestFlag)

        // Anti-replay: segunda tentativa com o mesmo nonce deve ser rejeitada
        val replayAck = executor.process(signed)
        assertEquals(CommandAckStatus.REJECTED, replayAck.status)
        assertEquals("COMMAND_REPLAY_REJECTED", replayAck.reasonCode)
    }

    @Test
    fun storageSpoofedDetectionCatchesFatimaFake1TbBoxAndPreservesRealBoxes() {
        // Caso real da Fátima: 32-bit armeabi-v7a reportando 1.233.093 MB (~1,2 TB)
        assertTrue(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 1_233_093L, has64BitAbi = false))
        assertTrue(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 256_001L, has64BitAbi = false))

        // TV Boxes 32-bit legítimas (8 GB, 16 GB, 32 GB, 64 GB, até 256 GB)
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 3_948L, has64BitAbi = false))
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 8_192L, has64BitAbi = false))
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 32_768L, has64BitAbi = false))
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 256_000L, has64BitAbi = false))

        // TV Boxes 64-bit legítimas até 512 GB vs adulteradas > 512 GB
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 512_000L, has64BitAbi = true))
        assertTrue(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 512_001L, has64BitAbi = true))
        assertTrue(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 1_048_576L, has64BitAbi = true))

        // Valores zerados/negativos não acusam falso positivo
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = 0L, has64BitAbi = false))
        assertFalse(HardwareMemoryParser.isStorageSpoofed(storageTotalMb = -1L, has64BitAbi = false))
    }

    @Test
    fun heartbeatFastPollAcceleratesTo5sForUpTo2MinAndReturnsTo60sAutomatically() {
        val controller = HeartbeatScheduleController()
        val t0 = 1_764_877_200_000L

        // Padrão inicial: 60s
        assertEquals(60_000L, controller.currentIntervalMs(t0))
        assertFalse(controller.isFastPollActive(t0))

        // Servidor ativa Modo Suporte: 5s
        val intervalFast = controller.onServerRecommendedInterval(5, t0)
        assertEquals(5_000L, intervalFast)
        assertTrue(controller.isFastPollActive(t0))
        assertTrue(controller.isFastPollActive(t0 + 60_000L))
        assertEquals(5_000L, controller.currentIntervalMs(t0 + 119_000L))

        // Anti-duplicação respeita intervalo Fast-Poll de 5s
        controller.markHeartbeatDispatched(t0)
        assertFalse(controller.shouldSendHeartbeatNow(t0 + 2_000L, force = false))
        assertTrue(controller.shouldSendHeartbeatNow(t0 + 5_000L, force = false))
        assertTrue(controller.shouldSendHeartbeatNow(t0 + 1_000L, force = true))

        // Após 2 minutos (120_000ms), expira automaticamente e volta para 60s
        assertFalse(controller.isFastPollActive(t0 + 120_000L))
        assertEquals(60_000L, controller.currentIntervalMs(t0 + 120_000L))

        // Se o servidor encerrar o Modo Suporte antecipadamente devolvendo 60s, volta na hora
        controller.onServerRecommendedInterval(5, t0 + 200_000L)
        assertTrue(controller.isFastPollActive(t0 + 205_000L))
        assertEquals(60_000L, controller.onServerRecommendedInterval(60, t0 + 210_000L))
        assertFalse(controller.isFastPollActive(t0 + 210_000L))
    }

    @Test
    fun directImageLoaderLruDiskCacheKeepsLatest16ImagesAndPrunesOldestAndOrphanTmp() {
        val cacheDir = tempFolder.newFolder("wl_assets")
        val baseTime = System.currentTimeMillis() - 300_000L

        // Cria 24 arquivos .img com timestamps crescentes (img_01 mais antigo .. img_24 mais recente)
        val created = (1..24).map { idx ->
            val f = File(cacheDir, "img_%02d.img".format(idx))
            f.writeBytes(byteArrayOf(1, 2, 3, 4))
            f.setLastModified(baseTime + idx * 1_000L)
            f
        }
        // Cria 1 arquivo .tmp órfão antigo (> 5 min)
        val orphanTmp = File(cacheDir, "abandoned.tmp").apply {
            writeBytes(byteArrayOf(9, 9))
            setLastModified(System.currentTimeMillis() - 600_000L)
        }

        val removedCount = DirectImageLoader.pruneDiskCacheLru(cacheDir, DirectImageLoader.MAX_DISK_CACHE_FILES)
        assertEquals(16, DirectImageLoader.MAX_DISK_CACHE_FILES)
        assertEquals(9, removedCount) // 8 .img mais antigos + 1 .tmp órfão
        assertFalse(orphanTmp.exists())

        val remaining = cacheDir.listFiles()?.filter { it.name.endsWith(".img") }.orEmpty()
        assertEquals(16, remaining.size)

        // Os 8 mais antigos (img_01..img_08) foram removidos e os 16 mais recentes (img_09..img_24) mantidos
        for (i in 0 until 8) {
            assertFalse("Esperava remoção de ${created[i].name}", created[i].exists())
        }
        for (i in 8 until 24) {
            assertTrue("Esperava preservação de ${created[i].name}", created[i].exists())
        }
    }

    @Test
    fun diagnosticsCollectorPureMetricsComputeMedianLatencySpeedAndClockSkew() {
        val lat = DeviceDiagnosticsCollector.summarizeLatencySamples(listOf(42L, 12L, 20L))
        assertEquals(20L, lat.medianMs)
        assertEquals(30L, lat.jitterMs)
        assertEquals(3, lat.successCount)

        val emptyLat = DeviceDiagnosticsCollector.summarizeLatencySamples(emptyList())
        assertNull(emptyLat.medianMs)
        assertEquals(0, emptyLat.successCount)

        // 1 MiB (1.048.576 bytes) em 500ms => ~16.78 Mbps
        val mbps = DeviceDiagnosticsCollector.computeDownloadMbps(1_048_576L, 500L)
        assertNotNull(mbps)
        assertEquals(16.78, mbps!!, 0.02)
        assertNull(DeviceDiagnosticsCollector.computeDownloadMbps(1_024L, 500L))

        // Clock skew: parede 600s atrasada em relação ao servidor
        var elapsed = 10_000L
        val serverNow = 1_764_877_200_000L
        val syncedClock = ServerSyncedClockProvider(
            elapsedRealtimeProvider = { elapsed },
            minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS,
            systemWallClockProvider = { serverNow - 600_000L }
        )
        syncedClock.syncWithServerTime(serverNow)
        assertEquals(-600L, DeviceDiagnosticsCollector.computeClockSkewSeconds(syncedClock, serverNow - 600_000L))

        // Versão v5.1.0 + P0 intacto (127 apps protegidos + 8 prefixos)
        assertEquals(50100, BuildConfig.VERSION_CODE)
        assertEquals("5.1.0", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)
    }
}
