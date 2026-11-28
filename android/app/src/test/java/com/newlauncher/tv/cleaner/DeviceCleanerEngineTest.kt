package com.newlauncher.tv.cleaner

import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class DeviceCleanerEngineTest {

    @Test
    fun absoluteWhitelistThrowsSecurityExceptionForTvStreamingSystemAndPlatformApps() {
        val authorizedTv = setOf("com.global.unitviptv", "com.revenda.meutv")
        val mustNeverBeRemoved = listOf(
            // TV autorizada e customizada
            "com.global.unitviptv",
            "com.revenda.meutv",
            // Streaming legítimo do cliente
            "com.google.android.youtube.tv",
            "com.google.android.youtube",
            "com.liskovsoft.smarttubetv",
            "com.netflix.ninja",
            "com.netflix.mediaclient",
            "com.amazon.amazonvideo.livingroom",
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.globo.globotv",
            "com.spotify.tv.android",
            // Plataforma própria
            "com.newlauncher.tv",
            "com.tvguard.launcher",
            "com.tvguard.vpn",
            // Pacotes críticos anti-brick Android/TV Box
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.vpndialogs",
            "com.android.packageinstaller",
            "com.android.providers.settings",
            "com.android.webview",
            "com.droidlogic.mboxlauncher",
            "com.google.android.gms",
            "com.android.vending"
        )

        for (pkg in mustNeverBeRemoved) {
            assertTrue("Pacote '$pkg' deve estar protegido.", DeviceCleanerPolicy.isProtectedPackage(pkg, authorizedTv))
            try {
                DeviceCleanerPolicy.assertRemovable(pkg, authorizedTv)
                fail("assertRemovable deveria lançar SecurityException para '$pkg'")
            } catch (_: SecurityException) {
                // Esperado!
            }
        }

        // Launcher atual e teclado ativo (IME) também lançam SecurityException mesmo sendo pacotes desconhecidos
        try {
            DeviceCleanerPolicy.assertRemovable("com.custom.launcher.box", isCurrentLauncher = true)
            fail("Launcher atual deve ser protegido por SecurityException")
        } catch (_: SecurityException) {
        }
        try {
            DeviceCleanerPolicy.assertRemovable("com.custom.tv.keyboard", isActiveIme = true)
            fail("Teclado ativo (IME) deve ser protegido por SecurityException")
        } catch (_: SecurityException) {
        }
        // App de sistema legítimo não-dropper também lança SecurityException
        try {
            DeviceCleanerPolicy.assertRemovable("com.amlogic.hdmi.service", isSystemApp = true)
            fail("App de sistema legítimo deve ser protegido por SecurityException")
        } catch (_: SecurityException) {
        }
    }

    @Test
    fun detectsKnownUserMalwareRealMxqFirmwareDroppersAndUntrustedThirdPartyWithDangerousPermissions() {
        val authorizedTv = setOf("com.global.unitviptv")
        val installed = listOf(
            // Protegidos
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
            InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
            InstalledPackageInfo("com.newlauncher.tv", "NewLauncher", isSystemApp = false, isCurrentLauncher = true),
            InstalledPackageInfo("com.android.systemui", "System UI", isSystemApp = true),
            InstalledPackageInfo("com.amlogic.cec", "HDMI CEC", isSystemApp = true),
            // 5 droppers reais de firmware MXQ (FLAG_SYSTEM)
            InstalledPackageInfo("com.adups.fota", "Wireless Update", isSystemApp = true),
            InstalledPackageInfo("com.shzhtxcz.txbox", "TXBox Agent", isSystemApp = true),
            InstalledPackageInfo("com.shzhtxcz.txcz.test", "TXCZ Test", isSystemApp = true),
            InstalledPackageInfo("com.uv.droid.uota", "UOTA", isSystemApp = true),
            InstalledPackageInfo("com.uv.droid.uotaback", "UOTA Back", isSystemApp = true),
            // Malware de usuário conhecido (exato + prefixo)
            InstalledPackageInfo("com.cleanmaster.mguard", "Clean Master", isSystemApp = false),
            InstalledPackageInfo("com.kingroot.helper.xyz", "King Helper", isSystemApp = false),
            // App terceiro fora da whitelist com permissões invasivas
            InstalledPackageInfo(
                packageName = "com.unknown.freeads.player",
                label = "Free Ads Player",
                isSystemApp = false,
                requestedPermissions = setOf(
                    "android.permission.SYSTEM_ALERT_WINDOW",
                    "android.permission.BIND_ACCESSIBILITY_SERVICE",
                    "android.permission.REQUEST_INSTALL_PACKAGES",
                    "android.permission.READ_SMS"
                )
            )
        )

        val scan = DeviceCleanerPolicy.scanInstalledPackages(installed, authorizedTv)

        assertEquals(installed.size, scan.totalAppsScanned)
        assertEquals(6, scan.preservedSafePackages.size)
        assertTrue(scan.preservedSafePackages.contains("com.global.unitviptv"))
        assertTrue(scan.preservedSafePackages.contains("com.google.android.youtube.tv"))
        assertTrue(scan.preservedSafePackages.contains("com.netflix.ninja"))
        assertTrue(scan.preservedSafePackages.contains("com.amlogic.cec"))

        // 5 droppers de firmware detectados separadamente como FIRMWARE_DROPPER
        assertEquals(5, scan.firmwareDroppers.size)
        assertTrue(scan.firmwareDroppers.all { it.category == ThreatCategory.FIRMWARE_DROPPER && it.isSystemApp })

        // Não pode desinstalar dropper de /system via assertUninstallableUserApp
        try {
            DeviceCleanerPolicy.assertUninstallableUserApp("com.adups.fota", authorizedTv, isSystemApp = true)
            fail("Dropper em /system não pode ir para uninstall de app de usuário")
        } catch (_: SecurityException) {
        }

        // 3 ameaças de usuário removíveis
        assertEquals(3, scan.removableUserThreats.size)
        val malwareCleanMaster = scan.removableUserThreats.first { it.packageName == "com.cleanmaster.mguard" }
        assertEquals(ThreatCategory.KNOWN_MALWARE_USER, malwareCleanMaster.category)

        val prefixMalware = scan.removableUserThreats.first { it.packageName == "com.kingroot.helper.xyz" }
        assertEquals(ThreatCategory.KNOWN_MALWARE_USER, prefixMalware.category)

        val untrusted = scan.removableUserThreats.first { it.packageName == "com.unknown.freeads.player" }
        assertEquals(ThreatCategory.UNTRUSTED_THIRD_PARTY, untrusted.category)
        assertEquals(4, untrusted.dangerousPermissions.size)
        assertTrue("Score com 4 permissões perigosas deve ser >= 90", untrusted.riskScore >= 90)

        // App de usuário de risco passa sem exceção no assertUninstallableUserApp
        DeviceCleanerPolicy.assertUninstallableUserApp("com.cleanmaster.mguard", authorizedTv, isSystemApp = false)
    }

    @Test
    fun parsesCleanerPolicyFromBackendConfigAndNeverAllowsWeakeningCoreSafeWhitelist() {
        val backendConfigJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-mxq-21",
                "launcher_profile": {
                  "id": "prof-21",
                  "display_brand": "CinemaTV",
                  "hero_banner_url": "/api/v1/files/hero21",
                  "promo_banner_url": "/api/v1/files/promo21"
                },
                "cleaner_policy": {
                  "policy_version": "2.1.0",
                  "strict_safe_only_default": true,
                  "always_preserve_authorized_tv_app": true,
                  "safe_whitelist_packages": ["com.parceiro.extra.seguro"],
                  "known_risk_packages": ["com.novo.spyware.box"],
                  "known_risk_prefixes": ["com.badbox."],
                  "high_risk_permissions": ["android.permission.SYSTEM_ALERT_WINDOW"]
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = backendConfigJson,
            serverBaseUrl = "https://api.newlauncher.tv"
        )

        assertEquals("https://api.newlauncher.tv/api/v1/files/hero21", bundle.profile.bannerImageUrl)
        assertEquals("https://api.newlauncher.tv/api/v1/files/promo21", bundle.profile.promoBannerImageUrl)

        val policy = bundle.cleanerPolicy
        assertNotNull(policy)
        assertEquals("2.1.0", policy!!.policyVersion)
        // Novo app da whitelist remota é protegido
        assertNull(
            DeviceCleanerPolicy.classifyPackage(
                InstalledPackageInfo("com.parceiro.extra.seguro", "Parceiro", isSystemApp = false),
                policy = policy
            )
        )
        // Mesmo que o remoto tenha enviado apenas 1 pacote na whitelist, YouTube e Netflix continuam protegidos!
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.google.android.youtube.tv", policy = policy))
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.netflix.ninja", policy = policy))
        // Novo pacote/prefixo malicioso remoto é detectado
        val spy = DeviceCleanerPolicy.classifyPackage(
            InstalledPackageInfo("com.badbox.daemon", "Daemon", isSystemApp = false),
            policy = policy
        )
        assertNotNull(spy)
        assertEquals(ThreatCategory.KNOWN_MALWARE_USER, spy!!.category)
    }

    @Test
    fun buildsExactCleanReportContractJsonAndEnforcesHmacFailClosedOnRunDeviceClean() {
        val json = DeviceCleanerPolicy.buildCleanReportJson(
            mode = "DEVICE_OWNER_SILENT",
            triggeredBy = "REMOTE_COMMAND",
            totalAppsScanned = 48,
            safeAppsPreserved = 42,
            threatsDetected = 6,
            threatsRemoved = 5,
            systemDroppersDetected = 5,
            backgroundProcessesKilled = 3,
            freedCacheMb = 18.456,
            ramBeforeMb = 310,
            ramAfterMb = 445,
            removedPackages = listOf("com.cleanmaster.mguard"),
            remainingRiskPackages = emptyList(),
            systemDropperPackages = listOf("com.adups.fota"),
            preservedSafePackages = listOf("com.global.unitviptv", "com.google.android.youtube.tv"),
            durationMs = 1420
        )

        assertEquals("DEVICE_OWNER_SILENT", json.getString("mode"))
        assertEquals("REMOTE_COMMAND", json.getString("triggered_by"))
        assertEquals(48, json.getInt("total_apps_scanned"))
        assertEquals(42, json.getInt("safe_apps_preserved"))
        assertEquals(6, json.getInt("threats_detected"))
        assertEquals(5, json.getInt("threats_removed"))
        assertEquals(5, json.getInt("system_droppers_detected"))
        assertEquals(3, json.getInt("background_processes_killed"))
        assertEquals(18.46, json.getDouble("freed_cache_mb"), 0.001)
        assertEquals(310, json.getInt("ram_before_mb"))
        assertEquals(445, json.getInt("ram_after_mb"))
        assertEquals(1420, json.getInt("duration_ms"))
        assertEquals(1, json.getJSONArray("removed_packages").length())
        assertEquals(0, json.getJSONArray("remaining_risk_packages").length())
        assertEquals(1, json.getJSONArray("system_dropper_packages").length())
        assertEquals(2, json.getJSONArray("preserved_safe_packages").length())

        // Valida RUN_DEVICE_CLEAN via RemoteCommandExecutor (fail-closed sem segredo + sucesso com HMAC + anti-replay)
        val secret = "hmac-cleaner-secret-2026".toByteArray(Charsets.UTF_8)
        val nowMs = 1795737600000L
        val unsigned = RemoteCommandEnvelope(
            id = "cmd-clean-99",
            tenantId = "ten-1",
            deviceId = "dev-mxq-1",
            commandType = "RUN_DEVICE_CLEAN",
            payloadJson = """{"reason":"manual_panel"}""",
            nonce = "nonce-clean-99",
            signature = "",
            expiresAtIso = "2026-12-10T00:00:00.000Z"
        )
        val signed = unsigned.copy(signature = RemoteCommandExecutor.signCommand(unsigned, secret))

        // Sem segredo: fail-closed obrigatório
        var ranWithoutSecret = false
        val failClosedExecutor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-mxq-1" },
            hmacSecretProvider = { ByteArray(0) },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    ranWithoutSecret = true
                    return true to "OK"
                }
            },
            clockNowMs = { nowMs }
        )
        val deniedAck = failClosedExecutor.process(signed)
        assertEquals(CommandAckStatus.REJECTED, deniedAck.status)
        assertEquals("COMMAND_HMAC_SECRET_MISSING", deniedAck.reasonCode)
        assertFalse(ranWithoutSecret)

        // Com segredo válido: executa uma vez e rejeita replay
        var cleanCalls = 0
        val validExecutor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-mxq-1" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    if (command == PredefinedRemoteCommand.RUN_DEVICE_CLEAN) cleanCalls++
                    return true to "Limpeza executada"
                }
            },
            clockNowMs = { nowMs }
        )
        assertEquals(CommandAckStatus.EXECUTED, validExecutor.process(signed).status)
        assertEquals(1, cleanCalls)
        assertEquals("COMMAND_REPLAY_REJECTED", validExecutor.process(signed).reasonCode)
        assertEquals(1, cleanCalls)
    }

    @Test
    fun disabledFirmwareDroppersAreNeutralizedResultingInCleanHealthWhileActiveDroppersAlert() {
        val authorizedTv = setOf("com.global.unitviptv")
        val baseSafe = listOf(
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
            InstalledPackageInfo("com.newlauncher.tv", "NewLauncher", isSystemApp = false, isCurrentLauncher = true)
        )

        // (a) Cenário MXQ real: os 5 droppers em /system JÁ estão desativados (isEnabled = false)
        val disabledDroppers = listOf(
            InstalledPackageInfo("com.adups.fota", "Wireless Update", isSystemApp = true, isEnabled = false),
            InstalledPackageInfo("com.shzhtxcz.txbox", "TXBox Agent", isSystemApp = true, isEnabled = false),
            InstalledPackageInfo("com.shzhtxcz.txcz.test", "TXCZ Test", isSystemApp = true, isEnabled = false),
            InstalledPackageInfo("com.uv.droid.uota", "UOTA", isSystemApp = true, isEnabled = false),
            InstalledPackageInfo("com.uv.droid.uotaback", "UOTA Back", isSystemApp = true, isEnabled = false)
        )
        val cleanScan = DeviceCleanerPolicy.scanInstalledPackages(baseSafe + disabledDroppers, authorizedTv)
        assertEquals(0, cleanScan.firmwareDroppers.size)
        assertEquals(5, cleanScan.neutralizedFirmwareDroppers.size)
        assertEquals(0, cleanScan.allThreats.size)
        val cleanStatus = DeviceCleanerPolicy.deriveHealthStatus(
            remainingRiskCount = cleanScan.removableUserThreats.size,
            droppersCount = cleanScan.firmwareDroppers.size,
            isDeviceOwner = false
        )
        assertEquals(CleanerHealthStatus.CLEAN, cleanStatus)

        // (b) Cenário de risco ativo: 1 dropper em /system ainda habilitado (isEnabled = true)
        val mixedDroppers = listOf(
            InstalledPackageInfo("com.adups.fota", "Wireless Update", isSystemApp = true, isEnabled = true),
            InstalledPackageInfo("com.uv.droid.uota", "UOTA", isSystemApp = true, isEnabled = false)
        )
        val alertScan = DeviceCleanerPolicy.scanInstalledPackages(baseSafe + mixedDroppers, authorizedTv)
        assertEquals(1, alertScan.firmwareDroppers.size)
        assertEquals("com.adups.fota", alertScan.firmwareDroppers[0].packageName)
        assertEquals(1, alertScan.neutralizedFirmwareDroppers.size)
        assertEquals("com.uv.droid.uota", alertScan.neutralizedFirmwareDroppers[0].packageName)
        val alertStatus = DeviceCleanerPolicy.deriveHealthStatus(
            remainingRiskCount = alertScan.removableUserThreats.size,
            droppersCount = alertScan.firmwareDroppers.size,
            isDeviceOwner = false
        )
        assertEquals(CleanerHealthStatus.WARNING, alertStatus)
    }

    @Test
    fun sanitizesSpoofedRamOn32BitBoardsWithoutInflatingFreedMemoryCard() {
        val fake255Gb = 255L * 1024L * 1024L * 1024L
        val real2Gb = 2L * 1024L * 1024L * 1024L
        val real12Gb64Bit = 12L * 1024L * 1024L * 1024L

        assertTrue(DeviceCleanerPolicy.isRamSpoofed(fake255Gb, has64BitAbi = false))
        assertFalse(DeviceCleanerPolicy.isRamSpoofed(real2Gb, has64BitAbi = false))
        assertFalse(DeviceCleanerPolicy.isRamSpoofed(real12Gb64Bit, has64BitAbi = true))

        // Com RAM spoofada, ignora delta de 2651 MB do kernel e usa somente cache real (0.4 MB)
        assertEquals(
            0.4,
            DeviceCleanerPolicy.computeEffectiveFreedMemoryMb(
                freedCacheMb = 0.4,
                ramBeforeMb = 120_000,
                ramAfterMb = 122_651,
                ramSpoofed = true
            ),
            0.001
        )
        // Em placa honesta sem spoofing, soma cache real + delta de RAM
        assertEquals(
            62.5,
            DeviceCleanerPolicy.computeEffectiveFreedMemoryMb(
                freedCacheMb = 12.5,
                ramBeforeMb = 300,
                ramAfterMb = 350,
                ramSpoofed = false
            ),
            0.001
        )
    }
}
