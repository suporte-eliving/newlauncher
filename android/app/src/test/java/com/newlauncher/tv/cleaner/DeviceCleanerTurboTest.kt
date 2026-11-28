package com.newlauncher.tv.cleaner

import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class DeviceCleanerTurboTest {

    @Test
    fun detectsBadBoxVo1dProxySdksAndOtaDroppers2024To2026() {
        val authorizedTv = setOf("com.global.unitviptv")

        val userMalwareAndProxyPackages = listOf(
            "com.honeygain.make.money",
            "com.earnapp.android",
            "com.peer2profit.app",
            "com.packetstream.app",
            "com.iproyal.pawns",
            "com.repocket.app",
            "com.traffmonetizer.app",
            "com.badbox.proxy",
            "com.vo1d.service",
            "com.es.file.explorer",
            "com.xunlei.downloadprovider",
            "com.appshare.market",
            "com.droid.box.booster",
            "com.super.cleaner.tv",
            "com.ram.booster.pro",
            // Variantes por prefixo 2024–2026
            "com.badbox.hidden.daemon",
            "com.vo1d.backdoor.agent",
            "com.honeygain.sdk.worker",
            "com.earnapp.proxy.node",
            "com.peer2profit.worker",
            "com.packetstream.daemon",
            "com.iproyal.sdk",
            "com.repocket.node",
            "com.traffmonetizer.daemon",
            "com.xunlei.downloader.box",
            "com.appshare.store.tv"
        )

        for (pkg in userMalwareAndProxyPackages) {
            val threat = DeviceCleanerPolicy.classifyPackage(
                info = InstalledPackageInfo(packageName = pkg, label = pkg, isSystemApp = false),
                authorizedTvPackages = authorizedTv
            )
            assertNotNull("Pacote malicioso '$pkg' deve ser detectado", threat)
            assertEquals("Pacote '$pkg' deve ser KNOWN_MALWARE_USER", ThreatCategory.KNOWN_MALWARE_USER, threat!!.category)
            assertTrue("Score de '$pkg' deve ser >= 95", threat.riskScore >= 95)
        }

        val firmwareDroppers = listOf(
            "com.adups.fota.sysoper",
            "com.redstone.ota",
            "com.fw.upgrade",
            "com.rockchip.update",
            "com.softwinner.update",
            "com.redstone.ota.helper"
        )

        for (pkg in firmwareDroppers) {
            val threat = DeviceCleanerPolicy.classifyPackage(
                info = InstalledPackageInfo(packageName = pkg, label = pkg, isSystemApp = true),
                authorizedTvPackages = authorizedTv
            )
            assertNotNull("Dropper OTA '$pkg' deve ser detectado", threat)
            assertEquals("Dropper '$pkg' deve ser FIRMWARE_DROPPER", ThreatCategory.FIRMWARE_DROPPER, threat!!.category)
            assertTrue("Dropper '$pkg' deve marcar isSystemApp = true", threat.isSystemApp)
            assertTrue("Score de dropper '$pkg' deve ser >= 92", threat.riskScore >= 92)
        }
    }

    @Test
    fun detectsHiddenIconlessUserAppWithHighRiskScoreAndClearReason() {
        val authorizedTv = setOf("com.global.unitviptv")
        val hiddenVirus = InstalledPackageInfo(
            packageName = "com.stealth.box.service",
            label = "System Update Service",
            isSystemApp = false,
            hasLauncherActivity = false,
            requestedPermissions = setOf(
                "android.permission.RECEIVE_BOOT_COMPLETED",
                "android.permission.SYSTEM_ALERT_WINDOW",
                "android.permission.REQUEST_INSTALL_PACKAGES"
            )
        )

        val threat = DeviceCleanerPolicy.classifyPackage(hiddenVirus, authorizedTv)
        assertNotNull("App de usuário oculto sem ícone deve ser detectado", threat)
        assertTrue("riskScore de vírus oculto deve ser >= 85 (foi ${threat!!.riskScore})", threat.riskScore >= 85)
        assertTrue("Com BOOT_COMPLETED e permissões perigosas score deve ser >= 93", threat.riskScore >= 93)
        assertEquals(
            "App oculto sem ícone na tela (comportamento típico de adware/vírus em segundo plano)",
            threat.reason
        )
        assertEquals(2, threat.dangerousPermissions.size)

        // Mesmo sem strictSafeOnlyDefault, heurística de app oculto continua ativa quando detectHiddenIconlessApps = true
        val relaxedPolicy = CleanerPolicyConfig(strictSafeOnlyDefault = false, detectHiddenIconlessApps = true)
        val hiddenNoExtraPerms = InstalledPackageInfo(
            packageName = "com.stealth.quiet.agent",
            label = "Quiet Agent",
            isSystemApp = false,
            hasLauncherActivity = false
        )
        val quietThreat = DeviceCleanerPolicy.classifyPackage(hiddenNoExtraPerms, authorizedTv, relaxedPolicy)
        assertNotNull(quietThreat)
        assertTrue(quietThreat!!.riskScore >= 85)
        assertEquals(DeviceCleanerPolicy.HIDDEN_ICONLESS_REASON, quietThreat.reason)

        // Desligando a heurística explicitamente no modo não-estrito sem permissões perigosas
        val disabledHeuristic = CleanerPolicyConfig(strictSafeOnlyDefault = false, detectHiddenIconlessApps = false)
        assertNull(DeviceCleanerPolicy.classifyPackage(hiddenNoExtraPerms, authorizedTv, disabledHeuristic))

        // App de sistema legítimo sem ícone (ex.: serviço HDMI) JAMAS é marcado como vírus oculto
        val systemService = InstalledPackageInfo(
            packageName = "com.amlogic.hdmi.cecservice",
            label = "HDMI CEC",
            isSystemApp = true,
            hasLauncherActivity = false,
            requestedPermissions = setOf("android.permission.RECEIVE_BOOT_COMPLETED")
        )
        assertNull(DeviceCleanerPolicy.classifyPackage(systemService, authorizedTv))
    }

    @Test
    fun factoryLeanModePreservesOnlyAntiBrickAuthorizedTvAndAllowedFrontShortcuts() {
        val authorizedTv = setOf("com.global.unitviptv")
        val leanPolicy = CleanerPolicyConfig(
            keepStandardStreamingApps = false,
            allowedFrontShortcutPackages = setOf("com.google.android.youtube.tv", "com.globo.globotv")
        )

        val installed = listOf(
            // Devem ser preservados no Modo Fábrica Enxuto
            InstalledPackageInfo("android", "Android", isSystemApp = true),
            InstalledPackageInfo("com.android.systemui", "System UI", isSystemApp = true),
            InstalledPackageInfo("com.android.settings", "Configurações", isSystemApp = true),
            InstalledPackageInfo("com.google.android.webview", "WebView", isSystemApp = true),
            InstalledPackageInfo("com.newlauncher.tv", "NewLauncher", isSystemApp = false, isCurrentLauncher = true),
            InstalledPackageInfo("com.amlogic.audio", "Audio Service", isSystemApp = true),
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube TV", isSystemApp = false),
            InstalledPackageInfo("com.globo.globotv", "Globoplay", isSystemApp = false),
            // Streamings NÃO escolhidos pelo revendedor -> devem ser marcados para remoção no Modo Fábrica Enxuto
            InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
            InstalledPackageInfo("com.spotify.tv.android", "Spotify", isSystemApp = false),
            InstalledPackageInfo("com.disney.disneyplus", "Disney+", isSystemApp = false)
        )

        val scan = DeviceCleanerPolicy.scanInstalledPackages(installed, authorizedTv, leanPolicy)

        assertEquals(9, scan.preservedSafePackages.size)
        assertTrue(scan.preservedSafePackages.contains("com.global.unitviptv"))
        assertTrue(scan.preservedSafePackages.contains("com.google.android.youtube.tv"))
        assertTrue(scan.preservedSafePackages.contains("com.globo.globotv"))
        assertTrue(scan.preservedSafePackages.contains("com.newlauncher.tv"))
        assertTrue(scan.preservedSafePackages.contains("com.android.settings"))
        assertTrue(scan.preservedSafePackages.contains("com.amlogic.audio"))

        val removablePkgs = scan.removableUserThreats.map { it.packageName }.toSet()
        assertEquals(setOf("com.netflix.ninja", "com.spotify.tv.android", "com.disney.disneyplus"), removablePkgs)

        assertFalse(DeviceCleanerPolicy.isProtectedPackage("com.netflix.ninja", authorizedTv, policy = leanPolicy))
        assertFalse(DeviceCleanerPolicy.isProtectedPackage("com.spotify.tv.android", authorizedTv, policy = leanPolicy))
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.google.android.youtube.tv", authorizedTv, policy = leanPolicy))
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.global.unitviptv", authorizedTv, policy = leanPolicy))

        try {
            DeviceCleanerPolicy.assertRemovable("com.google.android.youtube.tv", authorizedTv, policy = leanPolicy)
            fail("Atalho escolhido em allowedFrontShortcutPackages deve ser protegido por SecurityException")
        } catch (_: SecurityException) {
            // Esperado
        }
    }

    @Test
    fun standardModePreservesYouTubeNetflixAndAllowedFrontShortcuts() {
        val authorizedTv = setOf("com.global.unitviptv")
        val standardPolicy = CleanerPolicyConfig(
            keepStandardStreamingApps = true,
            allowedFrontShortcutPackages = setOf("com.revenda.meuatalho.tv")
        )

        val installed = listOf(
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
            InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
            InstalledPackageInfo("com.spotify.tv.android", "Spotify", isSystemApp = false),
            InstalledPackageInfo("com.revenda.meuatalho.tv", "Atalho Revenda", isSystemApp = false),
            InstalledPackageInfo("com.unknown.junk.game", "Junk Game", isSystemApp = false)
        )

        val scan = DeviceCleanerPolicy.scanInstalledPackages(installed, authorizedTv, standardPolicy)
        assertEquals(5, scan.preservedSafePackages.size)
        assertTrue(scan.preservedSafePackages.contains("com.google.android.youtube.tv"))
        assertTrue(scan.preservedSafePackages.contains("com.netflix.ninja"))
        assertTrue(scan.preservedSafePackages.contains("com.spotify.tv.android"))
        assertTrue(scan.preservedSafePackages.contains("com.revenda.meuatalho.tv"))
        assertEquals(1, scan.removableUserThreats.size)
        assertEquals("com.unknown.junk.game", scan.removableUserThreats.first().packageName)
    }

    @Test
    fun serializesAndParsesCleanerPolicyV41AndPreservesBackwardsCompatibilityWithLegacyJson() {
        // 1. Round-trip v4.1 completo com Modo Fábrica Enxuto e novos campos
        val original = CleanerPolicyConfig(
            policyVersion = "4.1.0",
            strictSafeOnlyDefault = true,
            alwaysPreserveAuthorizedTvApp = true,
            keepStandardStreamingApps = false,
            autoBoostRamOnTvLaunch = false,
            autoBoostRamOnBoot = true,
            detectHiddenIconlessApps = true,
            realtimePackageShield = false,
            allowedFrontShortcutPackages = setOf("com.google.android.youtube.tv", "com.revenda.vip")
        )

        val rawJson = original.toJsonString()
        val parsedJson = JSONObject(rawJson)
        assertEquals("4.1.0", parsedJson.getString("policy_version"))
        assertFalse(parsedJson.getBoolean("keep_standard_streaming_apps"))
        assertFalse(parsedJson.getBoolean("auto_boost_ram_on_tv_launch"))
        assertTrue(parsedJson.getBoolean("auto_boost_ram_on_boot"))
        assertTrue(parsedJson.getBoolean("detect_hidden_iconless_apps"))
        assertFalse(parsedJson.getBoolean("realtime_package_shield"))
        assertEquals(2, parsedJson.getJSONArray("allowed_front_shortcut_packages").length())

        val restored = CleanerPolicyConfig.fromJsonString(rawJson)
        assertEquals("4.1.0", restored.policyVersion)
        assertFalse(restored.keepStandardStreamingApps)
        assertFalse(restored.autoBoostRamOnTvLaunch)
        assertTrue(restored.autoBoostRamOnBoot)
        assertTrue(restored.detectHiddenIconlessApps)
        assertFalse(restored.realtimePackageShield)
        assertEquals(setOf("com.google.android.youtube.tv", "com.revenda.vip"), restored.allowedFrontShortcutPackages)

        // Em Modo Fábrica Enxuto vindo do JSON remoto, Netflix NÃO é injetado automaticamente
        assertFalse(DeviceCleanerPolicy.isProtectedPackage("com.netflix.ninja", policy = restored))
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.revenda.vip", policy = restored))

        // 2. Retrocompatibilidade total com JSON v2.1 / v2.2 sem os campos v4.1
        val legacyConfigJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-legacy-22",
                "cleaner_policy": {
                  "policy_version": "2.2.0",
                  "strict_safe_only_default": true,
                  "always_preserve_authorized_tv_app": true,
                  "safe_whitelist_packages": ["com.global.unitviptv"],
                  "known_risk_packages": ["com.adups.fota"],
                  "known_risk_prefixes": ["com.adups."],
                  "high_risk_permissions": ["android.permission.SYSTEM_ALERT_WINDOW"]
                }
              }
            }
        """.trimIndent()

        val legacyBundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = legacyConfigJson,
            serverBaseUrl = "https://api.newlauncher.tv"
        )
        val legacyPolicy = legacyBundle.cleanerPolicy
        assertNotNull(legacyPolicy)
        assertEquals("2.2.0", legacyPolicy!!.policyVersion)
        assertTrue(legacyPolicy.keepStandardStreamingApps)
        assertTrue(legacyPolicy.autoBoostRamOnTvLaunch)
        assertTrue(legacyPolicy.autoBoostRamOnBoot)
        assertTrue(legacyPolicy.detectHiddenIconlessApps)
        assertTrue(legacyPolicy.realtimePackageShield)
        assertTrue(legacyPolicy.allowedFrontShortcutPackages.isEmpty())
        // Mantém proteção padrão de YouTube/Netflix no JSON legado
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.netflix.ninja", policy = legacyPolicy))
        assertTrue(DeviceCleanerPolicy.isProtectedPackage("com.google.android.youtube.tv", policy = legacyPolicy))
        // E faz união com assinaturas 2024–2026 embutidas
        assertTrue(DeviceCleanerPolicy.matchesKnownRisk("com.badbox.proxy", legacyPolicy))
        assertTrue(DeviceCleanerPolicy.matchesKnownRisk("com.vo1d.service", legacyPolicy))
    }

    @Test
    fun backgroundProcessKillPolicyAcceleratesIdleThirdPartyWhileProtectingAntiBrickAndActiveTv() {
        val activeTv = "com.global.unitviptv"

        // Deve encerrar processos ociosos de terceiros (inclusive streamings em background) e malware
        assertTrue(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
                activeTvPackage = activeTv
            )
        )
        assertTrue(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
                activeTvPackage = activeTv
            )
        )
        assertTrue(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.badbox.proxy", "BadBox", isSystemApp = false),
                activeTvPackage = activeTv
            )
        )

        // Nunca encerra: app de TV atual, próprio NewLauncher, anti-brick, launcher, IME, sistema legítimo ou app desabilitado
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo(activeTv, "UniTV", isSystemApp = false),
                activeTvPackage = activeTv
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.newlauncher.tv", "NewLauncher", isSystemApp = false),
                activeTvPackage = activeTv
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.newlauncher.tv.debug", "NewLauncher Debug", isSystemApp = false),
                activeTvPackage = activeTv,
                selfPackageName = "com.newlauncher.tv.debug"
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.android.systemui", "System UI", isSystemApp = true),
                activeTvPackage = activeTv
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.amlogic.cec", "HDMI CEC", isSystemApp = true),
                activeTvPackage = activeTv
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.custom.keyboard", "Teclado", isSystemApp = false, isActiveIme = true),
                activeTvPackage = activeTv
            )
        )
        assertFalse(
            DeviceCleanerPolicy.isBackgroundProcessKillable(
                InstalledPackageInfo("com.idle.disabled.app", "Disabled", isSystemApp = false, isEnabled = false),
                activeTvPackage = activeTv
            )
        )
    }
}
