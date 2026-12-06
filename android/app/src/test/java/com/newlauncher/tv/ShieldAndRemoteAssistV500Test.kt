package com.newlauncher.tv

import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.accessibility.AccessibilityAutomationController
import com.newlauncher.tv.accessibility.AutomationActionType
import com.newlauncher.tv.accessibility.AutomationTaskType
import com.newlauncher.tv.accessibility.NodeCandidate
import com.newlauncher.tv.assist.RemoteAssistMode
import com.newlauncher.tv.assist.RemoteAssistPolicy
import com.newlauncher.tv.assist.RemoteInputAction
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.cleaner.DeviceCleanerEngine
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.core.WhiteLabelConfigParser
import com.newlauncher.tv.provisioning.ProvisioningExtrasParser
import com.newlauncher.tv.shield.QuarantineAction
import com.newlauncher.tv.shield.QuarantineGuardPolicy
import com.newlauncher.tv.shield.SelfHealActionType
import com.newlauncher.tv.shield.TvAppSelfHealWatchdog
import com.newlauncher.tv.storage.AppStorageAndUsageCollector
import com.newlauncher.tv.storage.StorageTopAppItem
import com.newlauncher.tv.system.BackendApiClient
import com.newlauncher.tv.system.DeviceDiagnosticsCollector
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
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

/**
 * Suíte oficial v5.0.0 (`versionCode = 50000`, `versionName = "5.0.0"`) cobrindo:
 * - Catraca v5.0.0 (versão, 27 comandos HMAC + anti-replay, 127/8 VPN, 17 essenciais, 97/31 anti-brick);
 * - Pilar 1: `AccessibilityAutomationController` (NO_OP sem tarefa/timeout, PT-BR/EN/ES, lista negra P0
 *   contra "Limpar dados"/"Clear storage"/"Borrar datos", bloqueio MediaProjection, debounce, teto cliques,
 *   limpeza de APKs vencidos preservando mídia/documentos);
 * - Pilar 2: `QuarantineGuardPolicy` (bloqueio explícito + risco conhecido, catraca P0, cooldown 1500ms,
 *   escalonamento HOME, `#25 QUARANTINE_APPS` com `mode`/`action:SET`);
 * - Pilar 3: `AppStorageAndUsageCollector` (Top 15 + `estimated`/`last_used_at`) + `TvAppSelfHealWatchdog`
 *   (3x <8s em 90s -> `CLEAR_APP_CACHE_ONLY`, nunca clear data, cooldown 10 min);
 * - Pilar 4: `RemoteAssistPolicy` (TTL 15 min, inatividade 2 min, 640x360 vs 854x480 por RAM, clamp 0..1,
 *   `INPUT_TEXT`/`TEXT`/`KEY`/`TAP`/`SWIPE`, garantia absoluta de `TEXT` nunca vazar no log);
 * - Pilar 5: `BackendApiClient.parseVpnPeerConfig` (`dns_v4_secondary: null` explícito mantém `null` para DNS Shield)
 *   + `shield_v5` em `/device/config` + `isp_block_probe` estruturado;
 * - Pilar 6: `ProvisioningExtrasParser` + catraca P0 `NewLauncherDeviceAdminReceiver` (sempre limpa restrições de instalação).
 */
class ShieldAndRemoteAssistV500Test {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun version500_catalog27CommandsHmacAntiReplay_andAllP0PolicyCountsIntact() {
        assertEquals(50100, BuildConfig.VERSION_CODE)
        assertEquals("5.1.0", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
        assertEquals(27, PredefinedRemoteCommand.values().size)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)
        assertEquals(17, DeviceCleanerPolicy.CORE_PRESERVED_CLIENT_APPS.size)
        assertEquals(97, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.size)
        assertEquals(31, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.size)

        val newCommandsV500 = listOf(
            "START_REMOTE_ASSIST",
            "STOP_REMOTE_ASSIST",
            "CLEAR_TV_APP_CACHE",
            "QUARANTINE_APPS",
            "SET_DNS_SHIELD",
            "OPEN_ACCESSIBILITY_GUIDE"
        )
        val secret = "v500-shield-command-hmac-secret".toByteArray(Charsets.UTF_8)
        val nowMs = 1_765_000_000_000L
        val executed = mutableListOf<PredefinedRemoteCommand>()

        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-v500-01" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executed.add(command)
                    return true to "OK:${command.name}"
                }
            },
            clockNowMs = { nowMs }
        )

        newCommandsV500.forEachIndexed { idx, cmdName ->
            val env = RemoteCommandEnvelope(
                id = "cmd-v500-$idx",
                tenantId = "ten-prod",
                deviceId = "dev-v500-01",
                commandType = cmdName,
                payloadJson = """{"enabled":true}""",
                nonce = "nonce-v500-$idx",
                signature = "",
                expiresAtIso = "2027-06-01T00:00:00.000Z"
            )
            val signed = env.copy(signature = RemoteCommandExecutor.signCommand(env, secret))
            val ack = executor.process(signed)
            assertEquals("Comando $cmdName deve executar", CommandAckStatus.EXECUTED, ack.status)
            // Anti-replay obrigatório
            val replay = executor.process(signed)
            assertEquals(CommandAckStatus.REJECTED, replay.status)
            assertEquals("COMMAND_REPLAY_REJECTED", replay.reasonCode)
        }
        assertEquals(6, executed.size)
    }

    @Test
    fun accessibilityController_enforcesNoOpWithoutTaskTimeoutBlacklistAndNeverAutoClicksMediaProjection() {
        var clock = 1_000_000L
        val ctrl = AccessibilityAutomationController(clockNowMs = { clock })

        // 1. Sem tarefa ativa -> sempre NO_OP
        val noTaskDecision = ctrl.evaluateScreen(
            windowPackage = "com.android.packageinstaller",
            windowClassName = "UninstallActivity",
            nodes = listOf(NodeCandidate(0, "android:id/button1", "OK", null)),
            nowMs = clock
        )
        assertEquals(AutomationActionType.NO_OP, noTaskDecision.action)

        // 2. CLEAR_APP_CACHE_ONLY: rejeita absolutamente "Limpar dados" / "Clear storage" / "Borrar datos"!
        ctrl.enqueueTask(AutomationTaskType.CLEAR_APP_CACHE_ONLY, "com.global.unitviptv", 30_000L, clock)
        val dangerousScreen = listOf(
            NodeCandidate(0, "com.android.settings:id/button1", "Limpar dados", null),
            NodeCandidate(1, "com.android.settings:id/button2", "Clear storage", null),
            NodeCandidate(2, "com.android.settings:id/button3", "Borrar datos", null),
            NodeCandidate(3, "com.android.settings:id/button4", "Factory reset", null),
            NodeCandidate(4, "com.android.settings:id/button5", "Cancelar", null)
        )
        val dangerDecision = ctrl.evaluateScreen("com.android.settings", "InstalledAppDetails", dangerousScreen, clock)
        assertEquals(AutomationActionType.NO_OP, dangerDecision.action)

        // Agora com botão "Armazenamento" (Android 8+) -> entra em Armazenamento, depois clica SOMENTE "Limpar cache"
        clock += 500L
        val appDetailsNodes = listOf(
            NodeCandidate(0, null, "Armazenamento e cache", null),
            NodeCandidate(1, null, "Limpar dados", null)
        )
        val openStorage = ctrl.evaluateScreen("com.android.settings", "InstalledAppDetails", appDetailsNodes, clock)
        assertEquals(AutomationActionType.CLICK_NODE, openStorage.action)
        assertEquals(0, openStorage.targetNodeIndex)

        clock += 600L
        val storageNodes = listOf(
            NodeCandidate(0, "com.android.settings:id/button1", "Limpar armazenamento", null),
            NodeCandidate(1, "com.android.settings:id/button2", "Limpar cache", null)
        )
        val clearCache = ctrl.evaluateScreen("com.android.settings", "AppStorageSettings", storageNodes, clock)
        assertEquals(AutomationActionType.CLICK_NODE, clearCache.action)
        assertEquals(1, clearCache.targetNodeIndex)
        assertEquals("CLICK_CLEAR_CACHE_ONLY", clearCache.reason)

        // 3. Debounce 450ms e timeout 30s
        ctrl.cancelAll()
        ctrl.enqueueTask(AutomationTaskType.UNINSTALL_PACKAGE, "com.bad.adware", 30_000L, clock)
        val uninstallNodes = listOf(
            NodeCandidate(0, "android:id/button2", "Cancelar", null),
            NodeCandidate(1, "android:id/button1", "Desinstalar", null)
        )
        val click1 = ctrl.evaluateScreen("com.android.packageinstaller", "Dialog", uninstallNodes, clock)
        assertEquals(AutomationActionType.CLICK_NODE, click1.action)
        assertEquals(1, click1.targetNodeIndex)

        // Dentro da janela de debounce (< 450ms) na mesma tela -> NO_OP
        val debounced = ctrl.evaluateScreen("com.android.packageinstaller", "Dialog", uninstallNodes, clock + 200L)
        assertEquals(AutomationActionType.NO_OP, debounced.action)

        // Após 30s -> TASK_TIMED_OUT e próximo evento NO_OP
        val timedOut = ctrl.evaluateScreen("com.android.packageinstaller", "Dialog", uninstallNodes, clock + 31_000L)
        assertEquals(AutomationActionType.TASK_TIMED_OUT, timedOut.action)
        assertFalse(ctrl.hasActiveTask(clock + 31_000L))

        // 4. P0: JAMAIS auto-clicar consentimento de MediaProjection mesmo com tarefa CONFIRM_VPN_CONSENT ativa!
        clock += 35_000L
        ctrl.enqueueTask(AutomationTaskType.CONFIRM_VPN_CONSENT, "com.global.unitviptv", 12_000L, clock)
        val mediaProjNodes = listOf(
            NodeCandidate(0, null, "Iniciar gravação ou transmissão com NewLauncher?", null),
            NodeCandidate(1, "android:id/button1", "Iniciar agora", null)
        )
        val mpDecision = ctrl.evaluateScreen(
            windowPackage = "com.android.systemui",
            windowClassName = "com.android.systemui.media.MediaProjectionPermissionActivity",
            nodes = mediaProjNodes,
            nowMs = clock
        )
        assertEquals(AutomationActionType.NO_OP, mpDecision.action)
        assertEquals("MEDIA_PROJECTION_CONSENT_FORBIDDEN", mpDecision.reason)

        // Mas diálogo real de VPN em com.android.vpndialogs clica OK corretamente
        val vpnNodes = listOf(
            NodeCandidate(0, "android:id/button2", "Cancelar", null),
            NodeCandidate(1, "android:id/button1", "OK", null)
        )
        val vpnDecision = ctrl.evaluateScreen("com.android.vpndialogs", "ConfirmDialog", vpnNodes, clock + 600L)
        assertEquals(AutomationActionType.CLICK_NODE, vpnDecision.action)
        assertEquals(1, vpnDecision.targetNodeIndex)

        // 5. Teto máximo de 8 cliques por tarefa
        ctrl.cancelAll()
        ctrl.enqueueTask(AutomationTaskType.CONFIRM_AUTHORIZED_APK_INSTALL, "com.global.unitviptv", 25_000L, clock)
        for (step in 1..8) {
            clock += 600L
            val d = ctrl.evaluateScreen(
                "com.android.packageinstaller",
                "Step$step",
                listOf(NodeCandidate(0, null, "Instalar", null)),
                clock
            )
            assertEquals(AutomationActionType.CLICK_NODE, d.action)
        }
        clock += 600L
        val capped = ctrl.evaluateScreen(
            "com.android.packageinstaller",
            "Step9",
            listOf(NodeCandidate(0, null, "Instalar", null)),
            clock
        )
        assertEquals(AutomationActionType.TASK_COMPLETED, capped.action)
    }

    @Test
    fun deviceCleaner_cleansExpiredApksAndPreservesUserMediaAndFreshApks() {
        val internalDir = tempFolder.newFolder("updates")
        val publicDownloads = tempFolder.newFolder("public_downloads")
        val now = 1_765_000_000_000L

        val oldInternalApk = File(internalDir, "old.apk").apply {
            writeBytes(ByteArray(2048))
            setLastModified(now - 36L * 3600_000L) // > 24h -> deve apagar
        }
        val oldInternalPart = File(internalDir, "broken.apk.part").apply {
            writeBytes(ByteArray(1024))
            setLastModified(now - 30L * 3600_000L) // > 24h -> deve apagar
        }
        val freshInternalApk = File(internalDir, "fresh.apk").apply {
            writeBytes(ByteArray(2048))
            setLastModified(now - 2L * 3600_000L) // < 24h -> deve manter
        }

        val oldPublicApk = File(publicDownloads, "pirata_antigo.apk").apply {
            writeBytes(ByteArray(4096))
            setLastModified(now - 10L * 24L * 3600_000L) // > 7d -> deve apagar
        }
        val recentPublicApk = File(publicDownloads, "recente.apk").apply {
            writeBytes(ByteArray(4096))
            setLastModified(now - 2L * 24L * 3600_000L) // < 7d -> deve manter
        }
        val userPhoto = File(publicDownloads, "foto_familia.jpg").apply {
            writeBytes(ByteArray(8192))
            setLastModified(now - 30L * 24L * 3600_000L) // mídia antiga -> JAMAIS apagar!
        }

        val freed = DeviceCleanerEngine.cleanExpiredApksInDirs(
            internalDirs = listOf(internalDir),
            publicDownloadsDir = publicDownloads,
            nowEpochMs = now
        )

        assertEquals(2048L + 1024L + 4096L, freed)
        assertFalse(oldInternalApk.exists())
        assertFalse(oldInternalPart.exists())
        assertTrue(freshInternalApk.exists())
        assertFalse(oldPublicApk.exists())
        assertTrue(recentPublicApk.exists())
        assertTrue("Mídia do usuário NUNCA pode ser apagada!", userPhoto.exists())

        // Clean report JSON aceita novos modos v5.0.0
        val reportJson = DeviceCleanerPolicy.buildCleanReportJson(
            mode = "ACCESSIBILITY_AUTOMATED",
            triggeredBy = "REMOTE_COMMAND",
            totalAppsScanned = 20,
            safeAppsPreserved = 18,
            threatsDetected = 2,
            threatsRemoved = 2,
            systemDroppersDetected = 0,
            backgroundProcessesKilled = 3,
            freedCacheMb = 12.5,
            ramBeforeMb = 300,
            ramAfterMb = 450,
            removedPackages = listOf("com.bad.a"),
            remainingRiskPackages = emptyList(),
            systemDropperPackages = emptyList(),
            preservedSafePackages = listOf("com.global.unitviptv"),
            durationMs = 900
        )
        assertEquals("ACCESSIBILITY_AUTOMATED", reportJson.getString("mode"))
    }

    @Test
    fun quarantineGuardPolicy_blocksThreatsRespectsCooldownEscalationAndProtectsP0Apps() {
        val policy = QuarantineGuardPolicy()
        val now = 1_765_000_000_000L

        // 1. P0: JAMAIS bloquear NewLauncher, Settings, UniTV, YouTube, Netflix, anti-brick, IME ou pacote em automação
        val protectedSamples = listOf(
            "com.newlauncher.tv",
            "com.newlauncher.tv.debug",
            "com.android.settings",
            "com.android.tv.settings",
            "com.global.unitviptv",
            "com.google.android.youtube.tv",
            "com.netflix.ninja",
            "com.droidlogic.mboxlauncher",
            "com.custom.keyboard.ime",
            "com.bad.in.automation"
        )
        for (pkg in protectedSamples) {
            val d = policy.evaluateForegroundPackage(
                packageName = pkg,
                quarantineEnabled = true,
                quarantinedPackages = setOf(pkg),
                autoBlockKnownRisk = true,
                authorizedTvPackages = setOf("com.global.unitviptv"),
                installedImePackages = setOf("com.custom.keyboard.ime"),
                defaultLauncherPackage = "com.newlauncher.tv",
                activeAutomationTargetPackage = "com.bad.in.automation",
                nowMs = now
            )
            assertEquals("Pacote P0 '$pkg' JAMAIS pode ser bloqueado!", QuarantineAction.ALLOW, d.action)
        }

        // 2. Bloqueio de malware conhecido + cooldown 1.500ms + escalonamento para HOME na 2ª tentativa < 5s
        val block1 = policy.evaluateForegroundPackage(
            packageName = "com.charon.rocketfly",
            quarantineEnabled = true,
            quarantinedPackages = emptySet(),
            autoBlockKnownRisk = true,
            nowMs = now
        )
        assertEquals(QuarantineAction.BLOCK_BACK_AND_KILL, block1.action)
        assertEquals("KNOWN_RISK_AUTO", block1.source)

        // Dentro do cooldown (< 1.500ms) -> ALLOW (anti-loop)
        val cooldownAllow = policy.evaluateForegroundPackage(
            packageName = "com.charon.rocketfly",
            quarantineEnabled = true,
            quarantinedPackages = emptySet(),
            autoBlockKnownRisk = true,
            nowMs = now + 800L
        )
        assertEquals(QuarantineAction.ALLOW, cooldownAllow.action)

        // 2ª tentativa após cooldown (2.000ms < 5.000ms) -> escalona para BLOCK_HOME_AND_KILL!
        val block2 = policy.evaluateForegroundPackage(
            packageName = "com.charon.rocketfly",
            quarantineEnabled = true,
            quarantinedPackages = emptySet(),
            autoBlockKnownRisk = true,
            nowMs = now + 2_000L
        )
        assertEquals(QuarantineAction.BLOCK_HOME_AND_KILL, block2.action)

        // 3. Sanitização de #25 QUARANTINE_APPS: action="SET" -> REPLACE, filtra protegidos, ADD/REMOVE/CLEAR
        val cmdReplace = QuarantineGuardPolicy.applyQuarantineCommand(
            currentPackages = listOf("com.old.bad"),
            currentEnabled = false,
            currentAutoKnownRisk = true,
            rawMode = null,
            rawActionFallback = "SET",
            requestedEnabled = true,
            requestedAutoKnownRisk = true,
            incomingPackages = listOf("com.bad.popup", "com.global.unitviptv", "com.android.settings"),
            authorizedTvPackages = setOf("com.global.unitviptv")
        )
        assertEquals("REPLACE", cmdReplace.modeNormalized)
        assertTrue(cmdReplace.enabled)
        assertEquals(listOf("com.bad.popup"), cmdReplace.resultingPackages)
        assertEquals(2, cmdReplace.rejectedProtectedPackages.size)

        val cmdAdd = QuarantineGuardPolicy.applyQuarantineCommand(
            currentPackages = cmdReplace.resultingPackages,
            currentEnabled = true,
            currentAutoKnownRisk = true,
            rawMode = "ADD",
            rawActionFallback = null,
            requestedEnabled = true,
            requestedAutoKnownRisk = null,
            incomingPackages = listOf("com.bad.second")
        )
        assertEquals(listOf("com.bad.popup", "com.bad.second"), cmdAdd.resultingPackages)

        val cmdRemove = QuarantineGuardPolicy.applyQuarantineCommand(
            currentPackages = cmdAdd.resultingPackages,
            currentEnabled = true,
            currentAutoKnownRisk = true,
            rawMode = "REMOVE",
            rawActionFallback = null,
            requestedEnabled = true,
            requestedAutoKnownRisk = null,
            incomingPackages = listOf("com.bad.popup")
        )
        assertEquals(listOf("com.bad.second"), cmdRemove.resultingPackages)

        val cmdClear = QuarantineGuardPolicy.applyQuarantineCommand(
            currentPackages = cmdRemove.resultingPackages,
            currentEnabled = true,
            currentAutoKnownRisk = true,
            rawMode = "CLEAR",
            rawActionFallback = null,
            requestedEnabled = null,
            requestedAutoKnownRisk = null,
            incomingPackages = emptyList()
        )
        assertTrue(cmdClear.resultingPackages.isEmpty())
        assertFalse(cmdClear.enabled)
    }

    @Test
    fun storageRankingTop15_andTvAppSelfHealWatchdog_onlyClearsCacheAndRespectsCooldown() {
        // Ranking Top 15 ordenado por totalMb DESC preservando estimated e last_used_at
        val rawItems = (1..20).map { i ->
            StorageTopAppItem(
                packageName = "com.app.item$i",
                label = "App $i",
                totalMb = i * 15.5,
                appMb = i * 10.0,
                dataMb = if (i % 2 == 0) i * 3.5 else null,
                cacheMb = if (i % 2 == 0) i * 2.0 else null,
                isSystem = false,
                isTvApp = i == 20,
                estimated = i % 2 != 0,
                lastUsedAt = "2026-12-05T10:00:00Z"
            )
        }
        val ranked = AppStorageAndUsageCollector.rankTopApps(rawItems, limit = 15)
        assertEquals(15, ranked.size)
        assertEquals("com.app.item20", ranked.first().packageName)
        assertEquals("com.app.item6", ranked.last().packageName)
        val jsonArr = AppStorageAndUsageCollector.toJsonArray(ranked)
        assertEquals(15, jsonArr.length())
        assertEquals(false, jsonArr.getJSONObject(0).getBoolean("estimated"))
        assertEquals("2026-12-05T10:00:00Z", jsonArr.getJSONObject(0).getString("last_used_at"))

        // TvAppSelfHealWatchdog: 3x saídas abruptas <8s em 90s -> CLEAR_APP_CACHE_ONLY!
        val wd = TvAppSelfHealWatchdog()
        var t = 1_765_000_000_000L
        val tvPkg = "com.global.unitviptv"

        // Sessão >= 8s não dispara
        wd.onTvAppLaunched(tvPkg, t)
        assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 10_000L).action)

        // Saída manual (Voltar) ou durante consentimento VPN não dispara
        t += 15_000L
        wd.onTvAppLaunched(tvPkg, t)
        assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 2_000L, userInitiatedBack = true).action)
        t += 5_000L
        wd.onTvAppLaunched(tvPkg, t)
        assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 2_000L, vpnConsentInFlight = true).action)

        // 3 crashes rápidos < 8s dentro de 90s -> dispara CLEAR_APP_CACHE_ONLY!
        t += 10_000L
        wd.onTvAppLaunched(tvPkg, t)
        assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 3_000L).action)
        t += 10_000L
        wd.onTvAppLaunched(tvPkg, t)
        assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 2_500L).action)
        t += 10_000L
        wd.onTvAppLaunched(tvPkg, t)
        val trigger = wd.onReturnedToLauncher(t + 4_000L)
        assertEquals(SelfHealActionType.CLEAR_APP_CACHE_ONLY, trigger.action)
        assertEquals(tvPkg, trigger.packageName)
        assertEquals(3, wd.crashRestartsLast24h(t + 4_000L))

        // Dentro do cooldown de 10 min não dispara de novo mesmo com 3 novos crashes
        repeat(3) {
            t += 10_000L
            wd.onTvAppLaunched(tvPkg, t)
            assertEquals(SelfHealActionType.NONE, wd.onReturnedToLauncher(t + 2_000L).action)
        }
    }

    @Test
    fun remoteAssistPolicy_validatesAdaptiveResolutionTtlClampAndNeverLeaksInputText() {
        val now = 1_765_000_000_000L

        // RAM <= 1536 MB -> 640x360, q<=55, fps<=2
        val lowRam = RemoteAssistPolicy.resolveCaptureProfile(
            ramTotalMb = 1_024L,
            requestedWidth = 854,
            requestedHeight = 480,
            requestedFps = 3,
            requestedQuality = 60
        )
        assertEquals(640, lowRam.width)
        assertEquals(360, lowRam.height)
        assertEquals(2, lowRam.fps)
        assertEquals(55, lowRam.jpegQuality)

        // RAM > 1536 MB -> 854x480, q<=60, fps<=3
        val normalRam = RemoteAssistPolicy.resolveCaptureProfile(
            ramTotalMb = 2_048L,
            requestedWidth = 854,
            requestedHeight = 480,
            requestedFps = 3,
            requestedQuality = 58
        )
        assertEquals(854, normalRam.width)
        assertEquals(480, normalRam.height)
        assertEquals(3, normalRam.fps)
        assertEquals(58, normalRam.jpegQuality)

        // Parsing payload #22 START_REMOTE_ASSIST com max_width/max_height + endpoints canônicos
        val startJson = JSONObject(
            """
            {
              "session_id": "sess-ra-001",
              "session_token": "tok-super-secret",
              "mode": "VIEW_AND_CONTROL",
              "operator_name": "Suporte TopFlix",
              "expires_at": "2027-01-01T00:00:00Z",
              "max_width": 854,
              "max_height": 480,
              "max_fps": 3,
              "jpeg_quality": 58,
              "consent_endpoint": "/api/v1/device/remote-assist/sess-ra-001/consent",
              "frame_endpoint": "/api/v1/device/remote-assist/sess-ra-001/frame",
              "inputs_endpoint": "/api/v1/device/remote-assist/sess-ra-001/inputs",
              "ended_endpoint": "/api/v1/device/remote-assist/sess-ra-001/ended"
            }
            """.trimIndent()
        )
        val req = RemoteAssistPolicy.parseStartCommandPayload(startJson, now)
        assertNotNull(req)
        assertEquals(RemoteAssistMode.VIEW_AND_CONTROL, req!!.mode)
        assertEquals(854, req.maxWidth)
        assertEquals("/api/v1/device/remote-assist/sess-ra-001/inputs", req.inputsEndpoint)
        // TTL estritamente limitado a 15 min
        assertEquals(now + RemoteAssistPolicy.MAX_TTL_MS, req.effectiveDeadlineEpochMs(now))

        // Timeouts: TTL 15 min, inatividade 2 min, rede 30s
        assertEquals("TTL_EXPIRED", RemoteAssistPolicy.hasTimedOut(now + 900_000L, now + 900_000L, now, null))
        assertEquals("OPERATOR_INACTIVITY_TIMEOUT", RemoteAssistPolicy.hasTimedOut(now + 125_000L, now + 900_000L, now, null))
        assertEquals("NETWORK_LOST_TIMEOUT", RemoteAssistPolicy.hasTimedOut(now + 35_000L, now + 900_000L, now + 30_000L, now))

        // Parser de inputs: KEY, TAP (clamp 0..1), SWIPE, INPUT_TEXT e alias TEXT
        val inputsRaw = """
            {
              "status": "ACTIVE",
              "inputs": [
                {"seq": 10, "type": "KEY", "key": "DPAD_DOWN"},
                {"seq": 11, "type": "TAP", "x": 1.8, "y": -0.4},
                {"seq": 12, "type": "SWIPE", "x1": 0.2, "y1": 0.8, "x2": 0.2, "y2": 0.1},
                {"seq": 13, "type": "INPUT_TEXT", "text": "MinhaSenhaUltraSecreta99!", "submit": true},
                {"seq": 14, "type": "TEXT", "text": "OutraSenhaSecreta88", "submit": false}
              ]
            }
        """.trimIndent()
        val batch = RemoteAssistPolicy.parseInputsResponse(inputsRaw, currentLastSeq = 5L)
        assertEquals(5, batch.inputs.size)
        assertEquals(14L, batch.highestSeq)

        val tap = batch.inputs[1] as RemoteInputAction.Tap
        assertEquals(1.0f, tap.xNorm, 0.001f)
        assertEquals(0.0f, tap.yNorm, 0.001f)

        val text1 = batch.inputs[3] as RemoteInputAction.InputText
        val text2 = batch.inputs[4] as RemoteInputAction.InputText
        assertEquals("MinhaSenhaUltraSecreta99!", text1.text)
        assertEquals("OutraSenhaSecreta88", text2.text)

        // P0 PRIVACIDADE: safeLogSummary() e DiagnosticEventLog JAMAIS contêm o texto digitado!
        val summary1 = text1.safeLogSummary()
        val summary2 = text2.safeLogSummary()
        assertFalse(summary1.contains("MinhaSenhaUltraSecreta99!"))
        assertFalse(summary2.contains("OutraSenhaSecreta88"))

        val eventLog = DiagnosticEventLog()
        val evt = eventLog.info("ASSIST", "INPUT_EXEC", summary1)
        assertFalse(evt.message.contains("MinhaSenhaUltraSecreta99!"))
    }

    @Test
    fun parseVpnPeerConfig_respectsExplicitNullSecondaryDnsForDnsShield_andParsesShieldV5Config() {
        val dummyServer = VpnServerProfile(
            id = "srv-1",
            name = "SP",
            endpointHost = "vpn.nossacidade.site",
            wgPort = 51821,
            publicKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        )

        // 1. DNS Shield ativo: dns_v4 = 10.90.1.1, dns_v4_secondary = null explícito -> DEVE manter null (NÃO injetar 9.9.9.9!)
        val shieldSessionJson = JSONObject(
            """
            {
              "session_id": "sess-dns-shield",
              "server": {
                "id": "srv-1",
                "endpoint": "vpn.nossacidade.site",
                "port": 51821,
                "public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
              },
              "peer": {
                "address_v4": "10.90.1.22/32",
                "address_v6": null,
                "dns_v4": "10.90.1.1",
                "dns_v4_secondary": null,
                "dns_v6": null,
                "dns_shield_active": true,
                "mtu": 1280,
                "persistent_keepalive": 15
              }
            }
            """.trimIndent()
        )
        val parsedShield = BackendApiClient.parseVpnPeerConfig(shieldSessionJson, dummyServer, "PRIV_KEY")
        assertEquals("10.90.1.1", parsedShield.dnsV4)
        assertNull("dns_v4_secondary explícito null JAMAIS pode cair em 9.9.9.9!", parsedShield.dnsV4Secondary)
        assertNull(parsedShield.dnsV6)

        // 2. Retrocompatibilidade v4.4: quando a chave dns_v4_secondary NÃO existe no JSON -> fallback 9.9.9.9
        val legacySessionJson = JSONObject(
            """
            {
              "session_id": "sess-legacy",
              "server": {
                "id": "srv-1",
                "endpoint": "vpn.nossacidade.site",
                "port": 51821,
                "public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
              },
              "peer": {
                "address_v4": "10.90.1.23/32",
                "dns_v4": "1.1.1.1",
                "mtu": 1280
              }
            }
            """.trimIndent()
        )
        val parsedLegacy = BackendApiClient.parseVpnPeerConfig(legacySessionJson, dummyServer, "PRIV_KEY")
        assertEquals("1.1.1.1", parsedLegacy.dnsV4)
        assertEquals("9.9.9.9", parsedLegacy.dnsV4Secondary)

        // 3. Parsing do bloco shield_v5 em GET /api/v1/device/config
        val configRaw = """
            {
              "success": true,
              "data": {
                "device_id": "dev-500",
                "shield_v5": {
                  "quarantine_enabled": true,
                  "quarantined_packages": ["com.bad.popup", "com.charon.rocketfly"],
                  "dns_shield_enabled": true,
                  "dns_shield_ipv4": "10.90.1.1",
                  "dns_shield_server_ready": true,
                  "tv_app_self_heal_cache_only": true,
                  "remote_assist_enabled": true
                }
              }
            }
        """.trimIndent()
        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(configRaw, "https://nossacidade.site")
        assertNotNull(bundle.shieldV5)
        assertTrue(bundle.shieldV5!!.quarantineEnabled)
        assertEquals(listOf("com.bad.popup", "com.charon.rocketfly"), bundle.shieldV5!!.quarantinedPackages)
        assertTrue(bundle.shieldV5!!.dnsShieldEnabled)
        assertEquals("10.90.1.1", bundle.shieldV5!!.dnsShieldIpv4)
        assertTrue(bundle.shieldV5!!.dnsShieldServerReady)
        assertTrue(bundle.shieldV5!!.tvAppSelfHealCacheOnly)
        assertTrue(bundle.shieldV5!!.remoteAssistEnabled)

        // 4. Estrutura JSON canônica de isp_block_probe
        val probeJson = DeviceDiagnosticsCollector.buildIspBlockProbeJson(
            IspBlockProbeSnapshot(
                checkedAtEpochMs = 1_765_000_000_000L,
                systemDnsOk = false,
                dohDnsOk = true,
                dnsHijackSuspected = true,
                directTvOk = false,
                controlPlaneOk = true,
                blockedEndpoints = listOf("https://tv.exemplo.com/health"),
                evidenceCode = "ISP_DNS_POISONED_SINKHOLE",
                dnsSystemIps = listOf("127.0.0.1"),
                dnsDohIps = listOf("104.21.44.10"),
                details = "Sinkhole detectado"
            )
        )
        assertTrue(probeJson.getBoolean("dns_hijack_suspected"))
        assertEquals("ISP_DNS_POISONED_SINKHOLE", probeJson.getString("evidence_code"))
        assertEquals("127.0.0.1", probeJson.getJSONArray("dns_system_ips").getString(0))
        assertEquals("104.21.44.10", probeJson.getJSONArray("dns_doh_ips").getString(0))
    }

    @Test
    fun provisioningExtrasParser_andDeviceOwnerShieldP0RestrictionClearGuard() {
        val parsed = ProvisioningExtrasParser.fromMap(
            extras = mapOf(
                "server_url" to "https://nossacidade.site/",
                "activation_code" to "482-915",
                "tenant_slug" to "topflix",
                "dns_shield_enabled" to true
            ),
            defaultServerUrl = BuildConfig.DEFAULT_SERVER_URL
        )
        assertEquals("https://nossacidade.site", parsed.serverUrl)
        assertEquals("482915", parsed.activationCode)
        assertEquals("topflix", parsed.tenantSlug)
        assertEquals(true, parsed.dnsShieldEnabled)

        // Round-trip JSON para persistência resiliente pós-OOBE
        val roundTripped = ProvisioningExtrasParser.fromJsonString(parsed.toJsonString(), BuildConfig.DEFAULT_SERVER_URL)
        assertNotNull(roundTripped)
        assertEquals(parsed, roundTripped)

        // Aliases api_base_url + enrollment_token
        val fromAliases = ProvisioningExtrasParser.fromMap(
            extras = mapOf(
                "api_base_url" to "https://nossacidade.site",
                "enrollment_token" to "nl_enroll_abc123"
            ),
            defaultServerUrl = BuildConfig.DEFAULT_SERVER_URL
        )
        assertEquals("nl_enroll_abc123", fromAliases.activationCode)

        // CATRACA P0 ABSOLUTA: NewLauncherDeviceAdminReceiver SEMPRE limpa restrições de instalação e fontes desconhecidas!
        val clearedBase = NewLauncherDeviceAdminReceiver.ALWAYS_CLEARED_USER_RESTRICTIONS_BASE
        assertTrue(clearedBase.contains("no_install_apps"))
        assertTrue(clearedBase.contains("no_uninstall_apps"))
        assertTrue(clearedBase.contains("no_control_apps"))
        assertTrue(clearedBase.contains("no_install_unknown_sources"))
        assertEquals(
            "no_install_unknown_sources_globally",
            NewLauncherDeviceAdminReceiver.ALWAYS_CLEARED_USER_RESTRICTION_API_29
        )
    }
}
