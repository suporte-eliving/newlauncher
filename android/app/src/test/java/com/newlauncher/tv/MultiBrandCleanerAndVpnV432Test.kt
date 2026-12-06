package com.newlauncher.tv

import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import com.newlauncher.tv.cleaner.InstalledPackageInfo
import com.newlauncher.tv.cleaner.ThreatCategory
import com.newlauncher.tv.core.CommandAckStatus
import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.CommonAppsResolver
import com.newlauncher.tv.core.FrontShortcutItem
import com.newlauncher.tv.core.InMemoryNonceReplayStore
import com.newlauncher.tv.core.PredefinedRemoteCommand
import com.newlauncher.tv.core.RemoteCommandActionHandler
import com.newlauncher.tv.core.RemoteCommandEnvelope
import com.newlauncher.tv.core.RemoteCommandExecutor
import com.newlauncher.tv.core.VpnConsentDecision
import com.newlauncher.tv.core.VpnConsentUiPolicy
import com.newlauncher.tv.system.BackendApiClient
import com.newlauncher.tv.system.CandidatePackage
import com.newlauncher.tv.system.SilentPackageController
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Suite v4.3.3 (`versionCode = 40303`, `versionName = "4.3.3"`):
 * - Anti-brick multi-marca (97 pacotes + 31 prefixos) case-insensitive e zero colisão com Modo Fábrica Enxuto;
 * - Banco expandido de malwares/botnets/proxyware/parasitas de fábrica 2023–2026 (90 pacotes, 46 prefixos, 72 whitelist, 13 permissões);
 * - Zero falso positivo em teclado secundário (`isInstalledIme`), app auto-oculto (`score 98`),
 *   permissões concedidas (+8) + 3 combos comportamentais (+10) e detector Zero-Root de Proxyware SDK (`score >= 97`);
 * - Varredura somente-leitura de sinais de comprometimento de firmware (Vo1d, BADBOX, BB2DOOR, test-keys, Kimwolf);
 * - Apps oficiais multi-marca (SmartTube, Fire TV YouTube/Prime Video);
 * - Blindagem VPN no `:app` (fim do loop infinito de consentimento VPN, `ENABLE_TV_VPN` em background,
 *   proteção Android 5.x/Fire OS 5, `ServerSyncedClockProvider`, `dns_v4_secondary` + `persistent_keepalive` + `signing_keys`).
 */
class MultiBrandCleanerAndVpnV432Test {

    @Test
    fun securityListsMatchExactV432MultiBrandCounts() {
        assertEquals(90, CleanerPolicyConfig.DEFAULT_KNOWN_RISK_PACKAGES.size)
        assertEquals(46, CleanerPolicyConfig.DEFAULT_KNOWN_RISK_PREFIXES.size)
        assertEquals(97, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.size)
        assertEquals(31, CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.size)
        assertEquals(72, CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.size)
        assertEquals(13, CleanerPolicyConfig.DEFAULT_HIGH_RISK_PERMISSIONS.size)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)
        for (mixedCaseProtected in listOf(
            "com.lonelycatgames.Xplore",
            "com.lonelycatgames.xplore",
            "com.cloudmosa.puffinTV",
            "br.com.gabba.Caixa",
            "br.com.claro.now.smarttvclient",
            "com.nu.production",
            "com.amazon.avod",
            "org.smarttube.stable"
        )) {
            assertTrue("ProtectedAppsPolicy deve bloquear '$mixedCaseProtected'", ProtectedAppsPolicy.isProtected(mixedCaseProtected))
        }
        assertEquals(50100, BuildConfig.VERSION_CODE)
        assertEquals("5.1.0", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
    }

    @Test
    fun multiBrandAntiBrickProtectsAllMajorTvAndBoxOemsCaseInsensitivelyWithoutBreakingLeanModeOrOtaDroppers() {
        val leanPolicy = CleanerPolicyConfig(keepStandardStreamingApps = false)

        // Pacotes críticos de todas as grandes marcas (incluindo mixed-case proposital)
        val multiBrandCritical = listOf(
            // Xiaomi Mi Box / Stick / PatchWall
            "com.xiaomi.mitv.settings",
            "COM.XIAOMI.MITV.SYSTEMUI",
            "com.xiaomi.tv.settings",
            "com.xiaomi.bluetooth",
            "com.mitv.tvhome",
            "com.mitv.tvhome.atv",
            "com.xiaomi.mitv.tvhome",
            // Amazon Fire TV Stick / Fire OS
            "com.amazon.tv.launcher",
            "com.amazon.tv.settings.v2",
            "com.amazon.firehomestarter",
            "com.amazon.device.settings",
            "com.amazon.webview.client",
            "com.amazon.venezia",
            // Chromecast com Google TV / Onn 4K / Android TV certificado
            "com.google.android.apps.tv.launcherx",
            "com.google.android.tvlauncher",
            "com.google.android.leanbacklauncher",
            "com.google.android.apps.mediashell",
            "com.google.android.katniss",
            "com.google.android.tv.remote.service",
            // Intelbras / Elsys / Aquário / Homatics / BTV / HTV
            "com.intelbras.izy.settings",
            "com.elsys.smarty.remote",
            "com.aquario.stv.launcher",
            "com.homatics.settings",
            "com.btv.system.launcher",
            "com.htv.system.service",
            // Smart TVs Android (TCL, Semp, Philips/TPV, Sony, Philco, Hisense, Skyworth)
            "com.tcl.tv.cec",
            "com.semp.tv.overlay",
            "org.droidtv.tvsystem",
            "com.tpv.ambilight.service",
            "com.sony.dtv.bravia.sync",
            "com.philco.tv.settings",
            "com.hisense.tv.launcher",
            "com.skyworth.tv.service",
            // Amlogic / Rockchip / Allwinner / MediaTek (com variação de maiúsculas/minúsculas!)
            "com.droidlogic.BluetoothRemote",
            "com.droidlogic.bluetoothremote",
            "com.amlogic.hdmi.cec",
            "com.rockchip.launcher",
            "com.rockchip.drmservice",
            "android.rockchip.display",
            "com.softwinner.TvdVideo",
            "com.softwinner.tvdvideo",
            "com.mediatek.wwtv.tvcenter"
        )

        for (pkg in multiBrandCritical) {
            assertTrue("Anti-brick deve proteger '$pkg'", DeviceCleanerPolicy.matchesAntiBrickProtection(pkg, leanPolicy))
            assertTrue("isProtectedPackage deve proteger '$pkg' mesmo no Modo Fábrica Enxuto",
                DeviceCleanerPolicy.isProtectedPackage(pkg, policy = leanPolicy))
            assertNull("classifyPackage nunca pode marcar '$pkg' como ameaça",
                DeviceCleanerPolicy.classifyPackage(InstalledPackageInfo(pkg, pkg, isSystemApp = false), policy = leanPolicy))
            try {
                DeviceCleanerPolicy.assertRemovable(pkg, policy = leanPolicy)
                fail("assertRemovable deveria lançar SecurityException para '$pkg'")
            } catch (_: SecurityException) {
                // Esperado
            }
        }

        // ZERO colisão com droppers OTA de chipset (`com.rockchip.update`, `com.softwinner.update`)
        for (otaDropper in listOf("com.rockchip.update", "com.softwinner.update")) {
            assertFalse("Dropper '$otaDropper' não pode ser coberto por anti-brick",
                DeviceCleanerPolicy.matchesAntiBrickProtection(otaDropper, leanPolicy))
            val threat = DeviceCleanerPolicy.classifyPackage(
                InstalledPackageInfo(otaDropper, otaDropper, isSystemApp = true),
                policy = leanPolicy
            )
            assertNotNull("Dropper '$otaDropper' deve seguir sendo detectado", threat)
            assertEquals(ThreatCategory.FIRMWARE_DROPPER, threat!!.category)
        }

        // ZERO colisão com YouTube e Prime Video no Modo Fábrica Enxuto (`keepStandardStreamingApps = false`)
        for (leanRemovable in listOf(
            "com.google.android.youtube.tv",
            "com.amazon.amazonvideo.livingroom",
            "com.amazon.avod",
            "com.netflix.ninja"
        )) {
            assertFalse("'$leanRemovable' não pode estar em anti-brick (quebraria Modo Fábrica Enxuto)",
                DeviceCleanerPolicy.matchesAntiBrickProtection(leanRemovable, leanPolicy))
            assertFalse("'$leanRemovable' deve poder ser removido no Modo Fábrica Enxuto quando não escolhido",
                DeviceCleanerPolicy.isProtectedPackage(leanRemovable, policy = leanPolicy))
        }
    }

    @Test
    fun detectsBadboxXcpeVo1dRealProxywareAndAptoideTvCaseInsensitivelyWhilePreservingCaseInsensitiveWhitelist() {
        val newMalwareUserApps = listOf(
            // BADBOX 1/2/3 + prefixo falso com.google.system.
            "com.debby.devour",
            "com.asshow.asshow",
            "com.mozgame.atask.task.ltask",
            "com.hs.cld.Main",
            "com.hs.cld.main", // case-insensitive!
            "com.google.system.updater",
            // XCPE (Videostrong)
            "x.cpe",
            "X.CPE",
            "com.oemservice",
            // Vo1d masquerade
            "com.android.vo1d",
            // Proxyware reais (EarnApp real, Pawns real, Repocket real, Traffmonetizer real, Grass, UpRock)
            "com.brd.earnrewards",
            "COM.BRD.EARNREWARDS",
            "com.brd.earn.daemon",
            "com.iproyal.android",
            "com.free.iproyal",
            "com.pawns.app",
            "com.app.repocket",
            "com.traffmonetizer.client",
            "com.peer2profit.bagent",
            "com.packetshare.appv2",
            "io.getgrass.www",
            "com.uprock.mining",
            // Lojas piratas e fake cleaners
            "cm.aptoidetv.pt",
            "com.happymod.apk",
            "com.noxgroup.app.cleaner",
            "com.cleanteam.oneboost",
            "com.mobdro.android"
        )

        for (pkg in newMalwareUserApps) {
            val threat = DeviceCleanerPolicy.classifyPackage(
                InstalledPackageInfo(packageName = pkg, label = pkg, isSystemApp = false)
            )
            assertNotNull("Malware '$pkg' deve ser detectado", threat)
            assertEquals("'$pkg' deve ser KNOWN_MALWARE_USER", ThreatCategory.KNOWN_MALWARE_USER, threat!!.category)
            assertTrue("Score de '$pkg' deve ser >= 95", threat.riskScore >= 95)
        }

        // Novos FOTA droppers em /system
        for (fota in listOf("com.abupdate.fota_demo_iot", "com.fota.wirelessupdate", "com.sunvov.ota", "com.nb.fota")) {
            val threat = DeviceCleanerPolicy.classifyPackage(
                InstalledPackageInfo(packageName = fota, label = fota, isSystemApp = true)
            )
            assertNotNull("Dropper FOTA '$fota' deve ser detectado", threat)
            assertEquals(ThreatCategory.FIRMWARE_DROPPER, threat!!.category)
        }

        // Whitelist oficial BR/Global + utilitários legítimos (case-insensitive, incluindo Xplore!)
        val safeStandardApps = listOf(
            "com.lonelycatgames.Xplore",
            "com.lonelycatgames.xplore",
            "com.esaba.downloader",
            "com.yablio.sendfilestotv",
            "org.smarttube.stable",
            "org.smarttube.beta",
            "com.amazon.firetv.youtube",
            "com.amazon.avod",
            "br.com.claro.now.smarttvclient",
            "com.tid.enjoy",
            "br.com.skymais",
            "com.apple.atve.androidtv.appletv",
            "com.cbs.ca",
            "deezer.android.tv"
        )
        for (safePkg in safeStandardApps) {
            assertTrue("'$safePkg' deve ser preservado na whitelist padrão",
                DeviceCleanerPolicy.isProtectedPackage(safePkg))
            assertNull("'$safePkg' não pode gerar alerta no modo padrão",
                DeviceCleanerPolicy.classifyPackage(InstalledPackageInfo(safePkg, safePkg, isSystemApp = false)))
        }
    }

    @Test
    fun avoidsFalsePositiveOnSecondaryKeyboardDetectsSelfHiddenAppCombosAndEmbeddedProxywareSdk() {
        val relaxedPolicy = CleanerPolicyConfig(strictSafeOnlyDefault = false, detectHiddenIconlessApps = true)

        // 1. Teclado secundário instalado (isInstalledIme = true, isActiveIme = false, sem ícone)
        //    JAMAIS é classificado como vírus oculto!
        val secondaryKeyboard = InstalledPackageInfo(
            packageName = "org.liskovsoft.leankeykeyboard",
            label = "LeanKey Keyboard",
            isSystemApp = false,
            isActiveIme = false,
            isInstalledIme = true,
            hasLauncherActivity = false
        )
        assertNull(
            "Teclado secundário sem permissões invasivas não pode disparar falso positivo no modo não-estrito",
            DeviceCleanerPolicy.classifyPackage(secondaryKeyboard, policy = relaxedPolicy)
        )
        val strictKeyboardResult = DeviceCleanerPolicy.classifyPackage(
            secondaryKeyboard,
            policy = CleanerPolicyConfig(strictSafeOnlyDefault = true, detectHiddenIconlessApps = true)
        )
        assertNotNull(strictKeyboardResult)
        assertTrue(
            "Teclado secundário não pode receber score de vírus oculto >= 85 (recebeu ${strictKeyboardResult!!.riskScore})",
            strictKeyboardResult.riskScore < 85
        )
        assertFalse(strictKeyboardResult.reason.contains("App oculto sem ícone"))

        // 2. App auto-oculto (desabilitou a própria Activity de launcher) -> score 98 imediato!
        val selfHiddenApp = InstalledPackageInfo(
            packageName = "com.sneaky.adbox.app",
            label = "Free TV Boost",
            isSystemApp = false,
            hasLauncherActivity = false,
            hasDisabledLauncherActivity = true
        )
        val selfHiddenThreat = DeviceCleanerPolicy.classifyPackage(selfHiddenApp, policy = relaxedPolicy)
        assertNotNull(selfHiddenThreat)
        assertEquals(98, selfHiddenThreat!!.riskScore)
        assertEquals(DeviceCleanerPolicy.SELF_HIDDEN_LAUNCHER_REASON, selfHiddenThreat.reason)

        // 3. Permissões efetivamente concedidas (+8) + 3 combos comportamentais (+10)
        val dropperApp = InstalledPackageInfo(
            packageName = "com.shady.installer.app",
            label = "Updater",
            isSystemApp = false,
            hasLauncherActivity = true,
            requestedPermissions = setOf(
                "android.permission.INTERNET",
                "android.permission.REQUEST_INSTALL_PACKAGES",
                "android.permission.RECEIVE_BOOT_COMPLETED"
            ),
            grantedHighRiskPermissions = setOf("android.permission.REQUEST_INSTALL_PACKAGES")
        )
        val dropperThreat = DeviceCleanerPolicy.classifyPackage(dropperApp, policy = relaxedPolicy)
        assertNotNull(dropperThreat)
        // 45 base + 15 (1 high-risk) + 8 (granted) + 10 (Combo Dropper) = 78
        assertEquals(78, dropperThreat!!.riskScore)
        assertTrue(dropperThreat.reason.contains("Dropper"))

        val adFraudHidden = InstalledPackageInfo(
            packageName = "com.invisible.overlay.ads",
            label = "Service",
            isSystemApp = false,
            hasLauncherActivity = false,
            requestedPermissions = setOf(
                "android.permission.INTERNET",
                "android.permission.SYSTEM_ALERT_WINDOW"
            )
        )
        val adFraudThreat = DeviceCleanerPolicy.classifyPackage(adFraudHidden, policy = relaxedPolicy)
        assertNotNull(adFraudThreat)
        // 85 base + 3 (1 high-risk) + 10 (Combo Ad-Fraud Oculto) = 98
        assertEquals(98, adFraudThreat!!.riskScore)
        assertTrue(adFraudThreat.reason.contains("Ad-Fraud Oculto"))

        val proxy247Hidden = InstalledPackageInfo(
            packageName = "com.silent.node.worker",
            label = "Net Helper",
            isSystemApp = false,
            hasLauncherActivity = false,
            requestedPermissions = setOf(
                "android.permission.INTERNET",
                "android.permission.RECEIVE_BOOT_COMPLETED",
                "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
                "android.permission.FOREGROUND_SERVICE"
            )
        )
        val proxy247Threat = DeviceCleanerPolicy.classifyPackage(proxy247Hidden, policy = relaxedPolicy)
        assertNotNull(proxy247Threat)
        // 85 base + 5 (boot) + 3 (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) + 10 (Combo Proxy Residencial 24/7) = 99 (capped)
        assertTrue(proxy247Threat!!.riskScore >= 98)
        assertTrue(proxy247Threat.reason.contains("Proxy Residencial 24/7"))

        // 4. Detector Zero-Root de Proxyware SDK embutido (.so + services/receivers) -> KNOWN_MALWARE_USER score >= 97!
        val detectedIndicators = DeviceCleanerPolicy.detectEmbeddedProxywareIndicators(
            nativeLibNames = listOf("libvlc.so", "libpacket_sdk.so", "libcastar_jni.so"),
            componentClassNames = listOf(
                "com.repackaged.player.MainService",
                "com.brightdata.sdk.BrightService",
                "com.ipidea.proxy.BootReceiver"
            )
        )
        assertEquals(4, detectedIndicators.size)
        val repackagedPlayer = InstalledPackageInfo(
            packageName = "com.random.cloned.freeplayer",
            label = "Free Player HD",
            isSystemApp = false,
            hasLauncherActivity = true,
            embeddedProxySdkIndicators = detectedIndicators
        )
        val proxySdkThreat = DeviceCleanerPolicy.classifyPackage(repackagedPlayer, policy = relaxedPolicy)
        assertNotNull(proxySdkThreat)
        assertEquals(ThreatCategory.KNOWN_MALWARE_USER, proxySdkThreat!!.category)
        assertTrue("Proxyware SDK embutido deve receber score >= 97", proxySdkThreat.riskScore >= 97)
        assertTrue(proxySdkThreat.reason.contains(DeviceCleanerPolicy.EMBEDDED_PROXYWARE_SDK_REASON))
    }

    @Test
    fun scansFirmwareCompromiseSignalsReadOnlyForVo1dBadboxBb2doorTestKeysAndKimwolf() {
        val signals = DeviceCleanerPolicy.evaluateFirmwareCompromiseSignals(
            existingPaths = listOf(
                "/system/xbin/vo1d",
                "/system/bin/debuggerd_real",
                "/data/system/Corejava",
                "/system/lib64/libanl.so"
            ),
            buildTags = "test-keys",
            adbEnabled = true,
            adbTcpPort = 5555,
            adbSecure = "0"
        )

        assertTrue(signals.any { it.contains("VO1D") && it.contains("/system/xbin/vo1d") })
        assertTrue(signals.any { it.contains("VO1D") && it.contains("/system/bin/debuggerd_real") })
        assertTrue(signals.any { it.contains("BADBOX") && it.contains("/data/system/Corejava") })
        assertTrue(signals.any { it.contains("BB2DOOR") && it.contains("libanl.so") })
        assertTrue(signals.any { it.contains("TEST_KEYS") })
        assertTrue(signals.any { it.contains("KIMWOLF_ADB_EXPOSED") && it.contains("5555") })

        // Aparelho limpo certificado com release-keys e ADB desligado -> 0 sinais
        val cleanSignals = DeviceCleanerPolicy.evaluateFirmwareCompromiseSignals(
            existingPaths = emptyList(),
            buildTags = "release-keys",
            adbEnabled = false,
            adbTcpPort = 5555,
            adbSecure = "1"
        )
        assertTrue(cleanSignals.isEmpty())

        // Payload JSON do clean-report inclui firmware_compromise_signals
        val reportJson = DeviceCleanerPolicy.buildCleanReportJson(
            mode = "CACHE_AND_PROCESS_ONLY",
            triggeredBy = "USER_CLICK",
            totalAppsScanned = 20,
            safeAppsPreserved = 20,
            threatsDetected = 0,
            threatsRemoved = 0,
            systemDroppersDetected = 0,
            backgroundProcessesKilled = 2,
            freedCacheMb = 4.0,
            ramBeforeMb = 500,
            ramAfterMb = 550,
            removedPackages = emptyList(),
            remainingRiskPackages = emptyList(),
            systemDropperPackages = emptyList(),
            preservedSafePackages = emptyList(),
            durationMs = 320,
            firmwareCompromiseSignals = signals
        )
        assertEquals(signals.size, reportJson.getJSONArray("firmware_compromise_signals").length())
    }

    @Test
    fun officialAppsResolversSupportSmartTubeStableBetaLegacyAndFireTvYoutubeAndPrime() {
        assertTrue(CommonAppsResolver.YOUTUBE_CANDIDATES.containsAll(
            listOf(
                "org.smarttube.stable",
                "org.smarttube.beta",
                "com.teamsmart.videomanager.tv",
                "com.amazon.firetv.youtube"
            )
        ))
        assertEquals("org.smarttube.stable", CommonAppsResolver.resolveYoutubePackage(setOf("org.smarttube.stable")))
        assertEquals("com.amazon.firetv.youtube", CommonAppsResolver.resolveYoutubePackage(setOf("com.amazon.firetv.youtube")))
        assertEquals("com.teamsmart.videomanager.tv", CommonAppsResolver.resolveYoutubePackage(setOf("com.teamsmart.videomanager.tv")))

        val primeShortcut = FrontShortcutItem(id = "prime", label = "Prime Video", iconType = "PRIME")
        assertEquals("com.amazon.avod", CommonAppsResolver.resolveShortcutPackage(primeShortcut, setOf("com.amazon.avod")))

        // SilentPackageController preserva todos os clientes YouTube / SmartTube / Fire TV quando keepYoutube = true
        val installed = listOf(
            CandidatePackage("org.smarttube.stable", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("org.smarttube.beta", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.teamsmart.videomanager.tv", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.amazon.firetv.youtube", isSystemApp = false, isUpdatedSystemApp = false),
            CandidatePackage("com.junk.player", isSystemApp = false, isUpdatedSystemApp = false)
        )
        val filtered = SilentPackageController.filterThirdPartyCandidates(installed, keepYoutube = true)
        assertEquals(listOf("com.junk.player"), filtered)
    }

    @Test
    fun vpnHardeningPreventsConsentLoopDefersRemoteBackgroundConsentGuardsApi21AndSyncsClockAndPeerConfig() {
        // [P0-2] Fim do loop infinito de diálogo VPN: snapshotFlow com VPN_PERMISSION_REQUIRED NUNCA reabre diálogo sozinho!
        assertEquals(
            VpnConsentDecision.SKIP_AUTO_REPROMPT,
            VpnConsentUiPolicy.decideOnSnapshotUpdate(
                state = SmartConnectionState.VPN_PERMISSION_REQUIRED,
                isActivityVisible = true
            )
        )
        // [P0-2] ENABLE_TV_VPN remoto em background -> adia para pendingRemoteVpnConsentPkg em vez de mentir
        assertEquals(
            VpnConsentDecision.DEFER_UNTIL_VISIBLE,
            VpnConsentUiPolicy.decideOnRemoteEnableConsentRequired(isActivityVisible = false)
        )
        assertEquals(
            VpnConsentDecision.OPEN_CONSENT_DIALOG,
            VpnConsentUiPolicy.decideOnRemoteEnableConsentRequired(isActivityVisible = true, isFinishingOrDestroyed = false)
        )

        // [P0-7] Android 5.x / Fire OS 5 (API 21–22) sem per-app VPN (evita UnsatisfiedLinkError __register_atfork)
        assertFalse(VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(21))
        assertFalse(VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(22))
        assertTrue(VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(23))
        assertTrue(VpnConsentUiPolicy.isPerAppVpnSupportedOnApi(35))

        // [P0-6] Extração de server_time_epoch_ms, server_time ISO e fallback HTTP Date + ServerSyncedClockProvider
        val validEpoch = 1_795_900_000_000L // 2026-11-29
        assertEquals(
            validEpoch,
            BackendApiClient.extractServerTimeEpochMs(
                JSONObject().put("server_time_epoch_ms", validEpoch),
                httpDateHeaderMs = null
            )
        )
        val isoEpoch = BackendApiClient.extractServerTimeEpochMs(
            JSONObject().put("server_time", "2026-11-29T12:00:00.000Z"),
            httpDateHeaderMs = null
        )
        assertNotNull(isoEpoch)
        assertTrue(isoEpoch!! >= BuildConfig.MIN_VALID_EPOCH_MS)

        // Fallback HTTP Date quando JSON não tem server_time
        assertEquals(
            validEpoch,
            BackendApiClient.extractServerTimeEpochMs(JSONObject(), httpDateHeaderMs = validEpoch)
        )
        // Rejeita relógio de 1970 / 2015 abaixo de MIN_VALID_EPOCH_MS
        assertNull(
            BackendApiClient.extractServerTimeEpochMs(
                JSONObject().put("server_time_epoch_ms", 1_420_070_400_000L), // 2015
                httpDateHeaderMs = 1_000L
            )
        )

        // TV Box com relógio travado em 1970 consegue executar comando remoto após sync com servidor!
        var fakeElapsed = 50_000L
        val syncedClock = ServerSyncedClockProvider(
            elapsedRealtimeProvider = { fakeElapsed },
            minValidEpochMs = BuildConfig.MIN_VALID_EPOCH_MS,
            systemWallClockProvider = { 86_400_000L } // 1970-01-02 sem bateria CMOS!
        )
        assertTrue(syncedClock.isDeviceWallClockInvalid())
        assertTrue(syncedClock.syncWithServerTime(validEpoch))
        fakeElapsed += 10_000L
        assertEquals(validEpoch + 10_000L, syncedClock.nowEpochMs())

        val secret = "v432-clock-sync-secret".toByteArray(Charsets.UTF_8)
        val executor = RemoteCommandExecutor(
            expectedDeviceId = { "dev-no-cmos" },
            hmacSecretProvider = { secret },
            nonceStore = InMemoryNonceReplayStore(),
            actionHandler = object : RemoteCommandActionHandler {
                override fun execute(command: PredefinedRemoteCommand, payload: JSONObject) = true to "OK"
            },
            clockNowMs = { syncedClock.nowEpochMs() }
        )
        val env = RemoteCommandEnvelope(
            id = "cmd-cmos-1",
            tenantId = "ten-1",
            deviceId = "dev-no-cmos",
            commandType = "SYNC_CONFIG",
            payloadJson = "{}",
            nonce = "nonce-cmos-1",
            signature = "",
            expiresAtIso = "2026-12-15T00:00:00.000Z"
        )
        val ack = executor.process(env.copy(signature = RemoteCommandExecutor.signCommand(env, secret)))
        assertEquals(CommandAckStatus.EXECUTED, ack.status)

        // [P1-3] Parsing de dns_v4_secondary e persistent_keepalive (15s CGNAT BR) + IPv4-only sem address_v6
        val sessionStartData = JSONObject(
            """
            {
              "session_id": "sess-v432-1",
              "server": {
                "id": "srv-sp-1",
                "name": "SP-01",
                "region": "BR",
                "city": "Sao Paulo",
                "endpoint": "203.0.113.10",
                "port": 51821,
                "public_key": "cHVibGljX2tleV9iYXNlNjRfdGVzdF8zMl9ieXRlcw=="
              },
              "peer": {
                "address_v4": "10.90.1.42/32",
                "dns_v4": "1.1.1.1",
                "dns_v4_secondary": "9.9.9.9",
                "persistent_keepalive": 15,
                "mtu": 1280
              }
            }
            """.trimIndent()
        )
        val fallbackServer = VpnServerProfile(
            id = "srv-sp-1",
            name = "SP-01",
            endpointHost = "203.0.113.10",
            wgPort = 51821,
            publicKey = "cHVibGljX2tleV9iYXNlNjRfdGVzdF8zMl9ieXRlcw=="
        )
        val peerCfg = BackendApiClient.parseVpnPeerConfig(sessionStartData, fallbackServer, "priv-key-test")
        assertEquals("1.1.1.1", peerCfg.dnsV4)
        assertEquals("9.9.9.9", peerCfg.dnsV4Secondary)
        assertEquals(15, peerCfg.persistentKeepaliveSeconds)
        assertEquals(listOf("0.0.0.0/0"), peerCfg.allowedIps)
        assertNull(peerCfg.addressV6)

        // [P1-7] Auto-cura de signing_keys vindas em /device/config
        val configWithSigningKeys = JSONObject(
            """
            {
              "device_id": "dev-heal-1",
              "signing_keys": {
                "policy_hmac_secret": "healed-policy-secret",
                "command_hmac_secret": "healed-command-secret"
              }
            }
            """.trimIndent()
        )
        val keys = CommercialV3Parser.parseSigningKeys(configWithSigningKeys)
        assertTrue(keys.hasAny())
        assertEquals("healed-policy-secret", keys.policyHmacSecret)
        assertEquals("healed-command-secret", keys.commandHmacSecret)
    }

    @Test
    fun detectsFiveNewV433FactoryParasitesAndUserMalwareWithoutAffectingTvYoutubeOrNetflix() {
        val authorizedTv = setOf("com.global.unitviptv")
        val newUserParasites = listOf(
            "com.charon.rocketfly",
            "com.simple.appstore.flymarket",
            "com.waxrain.airplaydmr"
        )
        val newSystemParasites = listOf(
            "com.rockchips.mediacenter",
            "com.rockchips.dlna"
        )

        // Zero duplicatas (inclusive case-insensitive) nas 90 assinaturas e zero colisão com anti-brick
        val lowerRiskSet = CleanerPolicyConfig.DEFAULT_KNOWN_RISK_PACKAGES.map { it.lowercase() }.toSet()
        assertEquals(90, CleanerPolicyConfig.DEFAULT_KNOWN_RISK_PACKAGES.size)
        assertEquals(90, lowerRiskSet.size)
        for (pkg in newUserParasites + newSystemParasites) {
            assertTrue("'$pkg' deve estar em DEFAULT_KNOWN_RISK_PACKAGES", pkg in CleanerPolicyConfig.DEFAULT_KNOWN_RISK_PACKAGES)
            assertFalse(
                "'$pkg' não pode colidir com proteção anti-brick",
                DeviceCleanerPolicy.matchesAntiBrickProtection(pkg)
            )
        }

        val installed = listOf(
            // Apps protegidos (TV principal, YouTube, Netflix e sistema legítimo)
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
            InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
            InstalledPackageInfo("com.newlauncher.tv", "NewLauncher", isSystemApp = false, isCurrentLauncher = true),
            // 3 novos parasitas de usuário removíveis
            InstalledPackageInfo("com.charon.rocketfly", "RocketFly", isSystemApp = false),
            InstalledPackageInfo("com.simple.appstore.flymarket", "FlyMarket", isSystemApp = false),
            InstalledPackageInfo("com.waxrain.airplaydmr", "AirPlay DMR", isSystemApp = false),
            // 2 novos parasitas de fábrica em /system neutralizáveis
            InstalledPackageInfo("com.rockchips.mediacenter", "Rockchip MediaCenter", isSystemApp = true, isEnabled = true),
            InstalledPackageInfo("com.rockchips.dlna", "Rockchip DLNA", isSystemApp = true, isEnabled = true)
        )

        val scan = DeviceCleanerPolicy.scanInstalledPackages(installed, authorizedTv)

        // YouTube, Netflix, TV principal e NewLauncher 100% preservados
        assertEquals(4, scan.preservedSafePackages.size)
        assertTrue(scan.preservedSafePackages.contains("com.global.unitviptv"))
        assertTrue(scan.preservedSafePackages.contains("com.google.android.youtube.tv"))
        assertTrue(scan.preservedSafePackages.contains("com.netflix.ninja"))
        assertTrue(scan.preservedSafePackages.contains("com.newlauncher.tv"))

        // 3 parasitas de usuário detectados como KNOWN_MALWARE_USER removíveis
        assertEquals(3, scan.removableUserThreats.size)
        for (pkg in newUserParasites) {
            val threat = scan.removableUserThreats.firstOrNull { it.packageName == pkg }
            assertNotNull("Parasita de usuário '$pkg' deve ser detectado em removableUserThreats", threat)
            assertEquals(ThreatCategory.KNOWN_MALWARE_USER, threat!!.category)
            assertFalse(threat.isSystemApp)
            assertTrue("Score de '$pkg' deve ser >= 95", threat.riskScore >= 95)
            DeviceCleanerPolicy.assertUninstallableUserApp(pkg, authorizedTv, isSystemApp = false)
        }

        // 2 parasitas de fábrica em /system detectados como FIRMWARE_DROPPER neutralizáveis
        assertEquals(2, scan.firmwareDroppers.size)
        for (pkg in newSystemParasites) {
            val dropper = scan.firmwareDroppers.firstOrNull { it.packageName == pkg }
            assertNotNull("Parasita de fábrica '$pkg' deve ser detectado em firmwareDroppers", dropper)
            assertEquals(ThreatCategory.FIRMWARE_DROPPER, dropper!!.category)
            assertTrue(dropper.isSystemApp)
            assertTrue("Score de '$pkg' deve ser >= 92", dropper.riskScore >= 92)
            // Neutralizável em Device Owner / via desativação guiada
            DeviceCleanerPolicy.assertRemovable(pkg, authorizedTv, isSystemApp = true)
            // Não pode ir para desinstalação direta de app de usuário
            try {
                DeviceCleanerPolicy.assertUninstallableUserApp(pkg, authorizedTv, isSystemApp = true)
                fail("'$pkg' em /system não deve passar em assertUninstallableUserApp")
            } catch (_: SecurityException) {
                // Esperado
            }
        }

        // Após desativados (isEnabled = false), passam para neutralizedFirmwareDroppers sem alerta
        val afterDisable = listOf(
            InstalledPackageInfo("com.global.unitviptv", "UniTV", isSystemApp = false),
            InstalledPackageInfo("com.google.android.youtube.tv", "YouTube", isSystemApp = false),
            InstalledPackageInfo("com.netflix.ninja", "Netflix", isSystemApp = false),
            InstalledPackageInfo("com.rockchips.mediacenter", "Rockchip MediaCenter", isSystemApp = true, isEnabled = false),
            InstalledPackageInfo("com.rockchips.dlna", "Rockchip DLNA", isSystemApp = true, isEnabled = false)
        )
        val cleanScan = DeviceCleanerPolicy.scanInstalledPackages(afterDisable, authorizedTv)
        assertTrue(cleanScan.firmwareDroppers.isEmpty())
        assertEquals(2, cleanScan.neutralizedFirmwareDroppers.size)
        assertEquals(
            setOf("com.rockchips.mediacenter", "com.rockchips.dlna"),
            cleanScan.neutralizedFirmwareDroppers.map { it.packageName }.toSet()
        )
        assertEquals(
            com.newlauncher.tv.cleaner.CleanerHealthStatus.CLEAN,
            DeviceCleanerPolicy.deriveHealthStatus(
                remainingRiskCount = cleanScan.removableUserThreats.size,
                droppersCount = cleanScan.firmwareDroppers.size,
                isDeviceOwner = false
            )
        )
    }

    @Test
    fun cleanerQuickSelectorProtectsTvAppUnitvYoutubeNetflixAndPreSelectsAllOtherHeavyUserApps() {
        val authorizedTv = setOf("com.custom.reseller.tv")

        // Intocáveis: nunca aparecem na lista para apagar (sempre mantidos)
        val mustStayProtected = listOf(
            "com.custom.reseller.tv",
            "com.global.unitviptv",
            "com.google.android.youtube.tv",
            "com.google.android.youtube",
            "com.liskovsoft.smarttubetv",
            "org.smarttube.stable",
            "com.netflix.ninja",
            "com.netflix.mediaclient",
            "com.newlauncher.tv"
        )
        for (pkg in mustStayProtected) {
            assertTrue(
                "'$pkg' deve permanecer protegido e fora da lista de remoção",
                DeviceCleanerPolicy.isProtectedFromCleanerRemovalList(
                    packageName = pkg,
                    authorizedTvPackages = authorizedTv
                )
            )
        }

        // Teclado instalado também fica protegido
        assertTrue(
            DeviceCleanerPolicy.isProtectedFromCleanerRemovalList(
                packageName = "org.liskovsoft.leankeykeyboard",
                authorizedTvPackages = authorizedTv,
                isInstalledIme = true
            )
        )

        // Qualquer outro app pesado / loja pirata / adware / app extra de terceiros
        // NÃO fica protegido na lista -> aparece JÁ PRÉ-MARCADO para remoção rápida!
        val mustAppearPreSelected = listOf(
            "com.waxrain.airplaydmr",
            "cm.aptoide.pt",
            "com.charon.rocketfly",
            "com.simple.appstore.flymarket",
            "com.random.heavy.game",
            "com.fake.booster.cleaner",
            "org.xbmc.kodi"
        )
        for (pkg in mustAppearPreSelected) {
            assertFalse(
                "'$pkg' deve aparecer pré-marcado para apagar no modal Limpar TV",
                DeviceCleanerPolicy.isProtectedFromCleanerRemovalList(
                    packageName = pkg,
                    authorizedTvPackages = authorizedTv
                )
            )
        }
    }

    @Test
    fun deviceOwnerShieldNeverBlocksUnknownSourcesOrTvAppUpdates() {
        val receiverFile = java.io.File("src/main/java/com/newlauncher/tv/NewLauncherDeviceAdminReceiver.kt")
        assertTrue("NewLauncherDeviceAdminReceiver.kt deve existir", receiverFile.exists())
        val source = receiverFile.readText()
        // Catraca anti-regressão: JAMAIS adicionar restrição que bloqueia atualizações do UniTV / apps de TV!
        assertFalse(
            "Device Owner NUNCA deve adicionar DISALLOW_INSTALL_UNKNOWN_SOURCES",
            source.contains("addUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES")
        )
        assertFalse(
            "Device Owner NUNCA deve adicionar DISALLOW_INSTALL_APPS",
            source.contains("addUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS")
        )
        assertTrue(
            "Device Owner deve limpar explicitamente DISALLOW_INSTALL_UNKNOWN_SOURCES (auto-cura)",
            source.contains("clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)")
        )
        assertTrue(
            "Device Owner deve limpar explicitamente DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY",
            source.contains("clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY)")
        )
    }
}
