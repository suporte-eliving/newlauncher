package com.newlauncher.tv

import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.DeliveredAppCredentials
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.ParsedMemInfoKb
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.system.CandidatePackage
import com.newlauncher.tv.system.SilentPackageController
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteControlV42Test {

    private val hmacSecret = "v42-remote-control-hmac-secret".toByteArray(Charsets.UTF_8)
    private val fixedNowMs = 1795824000000L // 2026-11-28

    private fun buildSignedEnvelope(
        id: String,
        commandType: String,
        payloadJson: String,
        nonce: String
    ): RemoteCommandEnvelope {
        val unsigned = RemoteCommandEnvelope(
            id = id,
            tenantId = "ten-prod",
            deviceId = "dev-smx68",
            commandType = commandType,
            payloadJson = payloadJson,
            nonce = nonce,
            signature = "",
            expiresAtIso = "2026-12-10T00:00:00.000Z"
        )
        return unsigned.copy(signature = RemoteCommandExecutor.signCommand(unsigned, hmacSecret))
    }

    @Test
    fun remoteCommandExecutorAcceptsAndPassesPayloadsForThe3NewV42Commands() {
        val received = mutableListOf<Pair<PredefinedRemoteCommand, JSONObject>>()
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-smx68" },
            hmacSecretProvider = { hmacSecret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    received.add(command to payload)
                    return true to "OK:${command.name}"
                }
            },
            clockNowMs = { fixedNowMs }
        )

        val ackPurge = executor.process(
            buildSignedEnvelope(
                id = "cmd-v42-1",
                commandType = "UNINSTALL_ALL_THIRD_PARTY_APPS",
                payloadJson = """{"keep_youtube":true,"extra_keep_packages":["com.exemplo.manter"]}""",
                nonce = "nonce-v42-1"
            )
        )
        assertEquals(CommandAckStatus.EXECUTED, ackPurge.status)

        val ackInstall = executor.process(
            buildSignedEnvelope(
                id = "cmd-v42-2",
                commandType = "INSTALL_APK_REMOTE",
                payloadJson = """{"apk_url":"https://nossacidade.site/apks/untiv2026.apk","package_name":"com.untiv.tv","app_name":"UNTIV2026","set_as_primary":true,"auto_open":true}""",
                nonce = "nonce-v42-2"
            )
        )
        assertEquals(CommandAckStatus.EXECUTED, ackInstall.status)

        val ackCreds = executor.process(
            buildSignedEnvelope(
                id = "cmd-v42-3",
                commandType = "DELIVER_APP_CREDENTIALS",
                payloadJson = """{"app_name":"UNTIV2026","package_name":"com.untiv.tv","username":"cliente01","password":"senha123","auto_open_app":false}""",
                nonce = "nonce-v42-3"
            )
        )
        assertEquals(CommandAckStatus.EXECUTED, ackCreds.status)

        assertEquals(3, received.size)
        assertEquals(PredefinedRemoteCommand.UNINSTALL_ALL_THIRD_PARTY_APPS, received[0].first)
        assertTrue(received[0].second.getBoolean("keep_youtube"))
        assertEquals(PredefinedRemoteCommand.INSTALL_APK_REMOTE, received[1].first)
        assertEquals("com.untiv.tv", received[1].second.getString("package_name"))
        assertEquals(PredefinedRemoteCommand.DELIVER_APP_CREDENTIALS, received[2].first)
        assertEquals("cliente01", received[2].second.getString("username"))
    }

    @Test
    fun silentPackageControllerAntiBrickFilterProtectsSystemLauncherGmsAndYoutube() {
        val installed = listOf(
            // Sistema e sistema atualizado — NUNCA remover
            CandidatePackage("android", isSystemApp = true, isUpdatedSystemApp = false),
            CandidatePackage("com.android.settings", isSystemApp = true, isUpdatedSystemApp = false),
            CandidatePackage("com.android.tv.settings", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.rockchip.mediacenter", isSystemApp = true, isUpdatedSystemApp = false),
            CandidatePackage("com.google.android.webview", isSystemApp = false, isUpdatedSystemApp = true),
            // Próprio launcher e serviços Google essenciais — NUNCA remover
            CandidatePackage("com.newlauncher.tv", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.google.android.gms", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.android.vending", isSystemApp = false, isUpdatedSystemApp = false),
            // Teclado ativo de terceiros — preservar
            CandidatePackage("com.custom.tv.keyboard", isSystemApp = false, isUpdatedSystemApp = false),
            // Extra keep — preservar
            CandidatePackage("com.cliente.appvip", isSystemApp = false, isUpdatedSystemApp = false),
            // YouTube — preservar quando keepYoutube=true
            CandidatePackage("com.google.android.youtube.tv", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.google.android.youtube", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.liskovsoft.smarttubetv", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.liskovsoft.smarttubetv.beta", isSystemApp = false, isUpdatedSystemApp = false),
            // Terceiros comuns — DEVEM entrar na lista de remoção
            CandidatePackage("com.iptv.antigo.app", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.lixo.game.tv", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.netflix.ninja", isSystemApp = false, isUpdatedSystemApp = false)
        )

        val candidatesKeepYt = SilentPackageController.filterThirdPartyCandidates(
            packages = installed,
            selfPackageName = "com.newlauncher.tv",
            keepYoutube = true,
            extraKeepPackages = setOf("com.cliente.appvip"),
            activeImePackage = "com.custom.tv.keyboard"
        )

        assertEquals(
            listOf("com.iptv.antigo.app", "com.lixo.game.tv", "com.netflix.ninja"),
            candidatesKeepYt
        )

        // Quando keepYoutube = false, YouTube de terceiros entra para remoção, mas anti-brick continua intocável
        val candidatesDropYt = SilentPackageController.filterThirdPartyCandidates(
            packages = installed,
            selfPackageName = "com.newlauncher.tv",
            keepYoutube = false,
            extraKeepPackages = setOf("com.cliente.appvip"),
            activeImePackage = "com.custom.tv.keyboard"
        )
        assertTrue(candidatesDropYt.contains("com.google.android.youtube.tv"))
        assertTrue(candidatesDropYt.contains("com.liskovsoft.smarttubetv"))
        assertFalse(candidatesDropYt.contains("com.newlauncher.tv"))
        assertFalse(candidatesDropYt.contains("android"))
        assertFalse(candidatesDropYt.contains("com.android.settings"))
        assertFalse(candidatesDropYt.contains("com.google.android.gms"))
        assertFalse(candidatesDropYt.contains("com.android.vending"))
        assertFalse(candidatesDropYt.contains("com.cliente.appvip"))
        assertFalse(candidatesDropYt.contains("com.custom.tv.keyboard"))
    }

    @Test
    fun hardwareMemoryParserFixesFake131072MbOnRockchip32BitAndParsesProcMeminfo() {
        val sampleProcMemInfo = """
            MemTotal:        1004532 kB
            MemFree:          142312 kB
            MemAvailable:     385120 kB
            Buffers:           16200 kB
        """.trimIndent()

        val parsed = HardwareMemoryParser.parseProcMemInfoText(sampleProcMemInfo)
        assertEquals(1004532L, parsed.memTotalKb)
        assertEquals(385120L, parsed.memAvailableKb)
        assertEquals(142312L, parsed.memFreeKb)

        // Cenário real TV Box Smx68 (armeabi-v7a 32-bit): ActivityManager reporta 131072 MB fake, /proc/meminfo traz ~980 MB real
        val fake128GbBytes = 131072L * 1024L * 1024L
        val fakeFreeBytes = 90000L * 1024L * 1024L
        val smx68 = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = parsed,
            activityTotalMemBytes = fake128GbBytes,
            activityAvailMemBytes = fakeFreeBytes,
            has64BitAbi = false
        )
        assertEquals(980L, smx68.totalMb)
        assertEquals(376L, smx68.freeMb)
        assertTrue(smx68.spoofedDetected)

        // Cenário extremo: até /proc/meminfo spoofado para 131072 MB em 32-bit -> limita em <= 4096 MB
        val doubleSpoofed = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = ParsedMemInfoKb(memTotalKb = 131072L * 1024L, memAvailableKb = 90000L * 1024L),
            activityTotalMemBytes = fake128GbBytes,
            activityAvailMemBytes = fakeFreeBytes,
            has64BitAbi = false
        )
        assertTrue("RAM 32-bit jamais deve exceder 4096 MB (foi ${doubleSpoofed.totalMb})", doubleSpoofed.totalMb <= 4096L)
        assertTrue(doubleSpoofed.freeMb <= doubleSpoofed.totalMb)
        assertTrue(doubleSpoofed.spoofedDetected)

        // Cenário Android TV 64-bit legítima (4 GB RAM)
        val legit64Bit = HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = ParsedMemInfoKb(memTotalKb = 3980L * 1024L, memAvailableKb = 1800L * 1024L),
            activityTotalMemBytes = 4096L * 1024L * 1024L,
            activityAvailMemBytes = 1850L * 1024L * 1024L,
            has64BitAbi = true
        )
        assertEquals(3980L, legit64Bit.totalMb)
        assertEquals(1800L, legit64Bit.freeMb)
        assertFalse(legit64Bit.spoofedDetected)
    }

    @Test
    fun deliveredAppCredentialsRoundTripsJsonAndSupportsPortugueseAliases() {
        val fromPayload = DeliveredAppCredentials.fromJson(
            obj = JSONObject("""{"app_name":"UNTIV2026","package_name":"com.untiv.tv","usuario":"joao77","senha":"tv2026","notes":"Entrar na aba Ao Vivo"}""")
        )
        assertNotNull(fromPayload)
        assertEquals("UNTIV2026", fromPayload!!.appName)
        assertEquals("com.untiv.tv", fromPayload.packageName)
        assertEquals("joao77", fromPayload.username)
        assertEquals("tv2026", fromPayload.password)
        assertEquals("Entrar na aba Ao Vivo", fromPayload.notes)

        val restored = DeliveredAppCredentials.fromJsonString(fromPayload.toJsonString())
        assertEquals(fromPayload, restored)

        // Payload sem usuário nem senha deve retornar null
        assertNull(DeliveredAppCredentials.fromJson(JSONObject("""{"app_name":"UNTIV2026"}""")))
    }
}
