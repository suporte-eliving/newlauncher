package com.newlauncher.firevpn

import com.newlauncher.firevpn.core.FireVpnActivationCodeValidator
import com.newlauncher.firevpn.core.FireVpnBootPolicy
import com.newlauncher.firevpn.core.FireVpnCommandAckStatus
import com.newlauncher.firevpn.core.FireVpnCommandActionHandler
import com.newlauncher.firevpn.core.FireVpnCommandEnvelope
import com.newlauncher.firevpn.core.FireVpnCompatibilityPolicy
import com.newlauncher.firevpn.core.FireVpnConfigParser
import com.newlauncher.firevpn.core.FireVpnEnrollmentPayloadBuilder
import com.newlauncher.firevpn.core.FireVpnGuardianLoopPolicy
import com.newlauncher.firevpn.core.FireVpnGuardianRunMode
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnRemoteCommand
import com.newlauncher.firevpn.core.FireVpnRemoteCommandExecutor
import com.newlauncher.firevpn.core.FireVpnStatusKind
import com.newlauncher.firevpn.core.FireVpnStatusMapper
import com.newlauncher.firevpn.core.FireVpnUpdate
import com.newlauncher.firevpn.core.FireVpnUpdateVerifier
import com.newlauncher.firevpn.core.InMemoryFireVpnNonceStore
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File

/**
 * Suíte completa de testes unitários JUnit 4 JVM e Catracas P0 do `NewLauncher Fire VPN v1.0.0`.
 */
class FireVpnCoreTest {

    private fun locateFirestickModuleRoot(): File {
        val candidates = listOf(
            File("src/main/AndroidManifest.xml"),
            File("firestick-vpn/src/main/AndroidManifest.xml"),
            File("android/firestick-vpn/src/main/AndroidManifest.xml")
        )
        val manifest = candidates.firstOrNull { it.exists() }?.absoluteFile
            ?: throw AssertionError("AndroidManifest.xml de :firestick-vpn não localizado a partir de ${File(".").absolutePath}")
        return manifest.parentFile!!.parentFile!!.parentFile!!
    }

    // =========================================================================
    // 1. CATRACA P0 MANIFEST — ZERO LAUNCHER / ZERO DEVICE ADMIN / ZERO ACCESSIBILITY
    // =========================================================================

    @Test
    fun p0ManifestGate_forbidsHomeDeviceAdminAccessibility_andRequiresLeanbackGuardianAndBoot() {
        val moduleRoot = locateFirestickModuleRoot()
        val manifestText = File(moduleRoot, "src/main/AndroidManifest.xml").readText(Charsets.UTF_8)

        // PROIBIÇÕES P0 ABSOLUTAS
        assertFalse(
            "Fire VPN JAMAIS pode declarar android.intent.category.HOME!",
            manifestText.contains("android.intent.category.HOME")
        )
        assertFalse(
            "Fire VPN JAMAIS pode declarar BIND_DEVICE_ADMIN!",
            manifestText.contains("BIND_DEVICE_ADMIN")
        )
        assertFalse(
            "Fire VPN JAMAIS pode declarar BIND_ACCESSIBILITY_SERVICE!",
            manifestText.contains("BIND_ACCESSIBILITY_SERVICE")
        )
        assertFalse(
            "Fire VPN não pode solicitar SYSTEM_ALERT_WINDOW!",
            manifestText.contains("SYSTEM_ALERT_WINDOW")
        )
        assertFalse(
            "Fire VPN não pode solicitar PACKAGE_USAGE_STATS!",
            manifestText.contains("PACKAGE_USAGE_STATS")
        )

        // REQUISITOS OBRIGATÓRIOS DO FIRE TV STICK
        assertTrue(manifestText.contains("android.intent.category.LAUNCHER"))
        assertTrue(manifestText.contains("android.intent.category.LEANBACK_LAUNCHER"))
        assertTrue(manifestText.contains("android:banner=\"@drawable/tv_banner_firevpn\""))
        assertTrue(manifestText.contains(".service.FireVpnGuardianService"))
        assertTrue(manifestText.contains("android:foregroundServiceType=\"specialUse\""))
        assertTrue(manifestText.contains(".receiver.FireVpnBootReceiver"))
        assertTrue(manifestText.contains("android.intent.action.BOOT_COMPLETED"))
        assertTrue(manifestText.contains("android.intent.action.QUICKBOOT_POWERON"))
        assertTrue(manifestText.contains("android.intent.action.MY_PACKAGE_REPLACED"))

        // Banner raster 320x180 PNG + fallback XML obrigatórios
        val bannerPng = File(moduleRoot, "src/main/res/drawable-xhdpi/tv_banner_firevpn.png")
        val bannerXml = File(moduleRoot, "src/main/res/drawable/tv_banner_firevpn.xml")
        assertTrue("Banner PNG 320x180 deve existir em drawable-xhdpi", bannerPng.exists() && bannerPng.length() > 500L)
        assertTrue("Banner XML fallback deve existir em drawable", bannerXml.exists())
    }

    // =========================================================================
    // 2. CATRACA P0 ISOLAMENTO ANTI-VPN-GLOBAL
    // =========================================================================

    @Test
    fun p0IsolationGate_protectsFireVpnYoutubeNetflixPrimeAmazonAndPreserves127AppsAnd8Prefixes() {
        assertEquals("2.3.0", ProtectedAppsPolicy.SCHEMA_VERSION)
        assertEquals("STRICT_POSITIVE_ALLOWLIST_ONLY", ProtectedAppsPolicy.RULE)
        assertEquals(127, ProtectedAppsPolicy.NEVER_ROUTE_THROUGH_VPN_PACKAGES.size)
        assertEquals(8, ProtectedAppsPolicy.NEVER_ROUTE_PREFIXES.size)
        assertFalse(ProtectedAppsPolicy.ALWAYS_ON_VPN_DEFAULT)
        assertFalse(ProtectedAppsPolicy.LOCKDOWN_VPN_DEFAULT)

        val mustNeverRoute = listOf(
            "com.newlauncher.firevpn",
            "com.newlauncher.firevpn.debug",
            "com.google.android.youtube.tv",
            "com.amazon.firetv.youtube",
            "com.netflix.ninja",
            "com.netflix.mediaclient",
            "com.amazon.amazonvideo.livingroom",
            "com.amazon.avod",
            "com.amazon.tv.launcher",
            "com.amazon.cloud9",
            "com.esaba.downloader",
            "com.android.settings"
        )
        for (pkg in mustNeverRoute) {
            assertTrue("Pacote $pkg JAMAIS pode entrar na VPN!", ProtectedAppsPolicy.isProtected(pkg))
        }
        assertFalse("App de TV comercial deve ser elegível na allowlist", ProtectedAppsPolicy.isProtected("com.global.unitviptv"))
    }

    // =========================================================================
    // 3. CATRACA P0 ATIVAÇÃO (CÓDIGO 6 DÍGITOS) & PAYLOAD ENROLL
    // =========================================================================

    @Test
    fun p0ActivationGate_validatesSixDigitCodesAndBuildsCanonicalFireStickEnrollPayload() {
        assertEquals("482915", FireVpnActivationCodeValidator.normalize("482 915"))
        assertEquals("482915", FireVpnActivationCodeValidator.normalize("482-915"))
        assertTrue(FireVpnActivationCodeValidator.isSixDigitCode("482915"))
        assertTrue(FireVpnActivationCodeValidator.isAcceptedActivationInput("482 915"))
        assertTrue(FireVpnActivationCodeValidator.isAcceptedActivationInput("a7k4 9m2p"))
        assertFalse(FireVpnActivationCodeValidator.isAcceptedActivationInput(""))
        assertFalse(FireVpnActivationCodeValidator.isAcceptedActivationInput("12345"))
        assertFalse(FireVpnActivationCodeValidator.isAcceptedActivationInput("abc"))

        val payload = FireVpnEnrollmentPayloadBuilder.build(
            activationCode = "482-915",
            devicePublicKey = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            wgPublicKey = "wgPublicKeyBase64Value123456789012345678901=",
            initialMode = FireVpnMode.AUTO_ON_BLOCK,
            model = "AFTMM",
            manufacturer = "Amazon",
            androidVersion = "7.1.2",
            apiLevel = 25,
            firmwareBuild = "NS6298",
            abi = "armeabi-v7a",
            cpuInfo = "mt8695",
            ramMb = 1536L,
            storageTotalMb = 8192L,
            storageFreeMb = 3200L,
            resolution = "1920x1080@320dpi",
            localIp = "192.168.1.44"
        )

        assertEquals("482915", payload.getString("enrollment_token"))
        assertEquals("482915", payload.getString("activation_code"))
        assertEquals("FIRESTICK_VPN_ONLY", payload.getString("device_type"))
        assertEquals("AUTO_ON_BLOCK", payload.getString("vpn_operation_mode"))
        assertEquals("com.newlauncher.firevpn", payload.getJSONObject("hardware").getString("current_launcher"))
        assertEquals("1.0.0", payload.getJSONObject("hardware").getString("app_version"))
        assertFalse(payload.getJSONObject("capabilities").getBoolean("is_device_owner"))
        assertTrue(payload.getJSONObject("capabilities").getBoolean("supports_per_app_vpn"))
    }

    // =========================================================================
    // 4. STATUS GIGANTES PT-BR, GATE DE LICENÇA & ZERO EMOJIS
    // =========================================================================

    @Test
    fun statusMapperCoversAllFivePrimaryStatesPlusAuxiliariesWithZeroEmojis() {
        val directSnap = SmartConnectionSnapshot(
            state = SmartConnectionState.DIRECT_OK,
            activeTvPackage = "com.global.unitviptv",
            vpnActive = false,
            vpnAllowedPackages = emptySet(),
            activeSessionId = null,
            activeServerId = null,
            directOk = true,
            pendingSafeRecoveryDisconnect = false,
            controlPlaneOffline = false,
            alwaysOnEnabled = false,
            lockdownEnabled = false,
            lastReasonCode = "DIRECT_OK",
            lastUpdatedEpochMs = 1_760_000_000_000L
        )
        val vpnSnap = directSnap.copy(
            state = SmartConnectionState.VPN_ACTIVE,
            vpnActive = true,
            vpnAllowedPackages = setOf("com.global.unitviptv"),
            directOk = false
        )

        // 1. DE GUARDA — CONEXÃO DIRETA
        val s1 = FireVpnStatusMapper.map(true, true, true, false, true, true, FireVpnMode.AUTO_ON_BLOCK, directSnap, true)
        assertEquals(FireVpnStatusKind.GUARDING_DIRECT, s1.kind)
        assertEquals("DE GUARDA — CONEXÃO DIRETA", s1.title)

        // 2. BLOQUEIO DETECTADO — VPN ATIVA
        val s2 = FireVpnStatusMapper.map(true, true, true, false, true, true, FireVpnMode.AUTO_ON_BLOCK, vpnSnap, true)
        assertEquals(FireVpnStatusKind.BLOCK_DETECTED_VPN_ACTIVE, s2.kind)
        assertEquals("BLOQUEIO DETECTADO — VPN ATIVA", s2.title)

        // 3. VPN FIXA 24H ATIVA
        val s3 = FireVpnStatusMapper.map(true, true, true, false, true, true, FireVpnMode.FIXED_24H, vpnSnap, true)
        assertEquals(FireVpnStatusKind.FIXED_24H_ACTIVE, s3.kind)
        assertEquals("VPN FIXA 24H ATIVA", s3.title)

        // 4. PAUSADA
        val s4 = FireVpnStatusMapper.map(true, true, true, false, true, false, FireVpnMode.AUTO_ON_BLOCK, directSnap, true)
        assertEquals(FireVpnStatusKind.PAUSED, s4.kind)
        assertEquals("PAUSADA", s4.title)

        // 5. LICENÇA VENCIDA (ou sem enrollment ou bloqueada)
        val s5 = FireVpnStatusMapper.map(true, true, true, false, false, true, FireVpnMode.AUTO_ON_BLOCK, directSnap, true)
        assertEquals(FireVpnStatusKind.LICENSE_EXPIRED, s5.kind)
        assertEquals("LICENÇA VENCIDA", s5.title)
        val s5Locked = FireVpnStatusMapper.map(true, true, true, true, true, true, FireVpnMode.FIXED_24H, vpnSnap, true)
        assertEquals(FireVpnStatusKind.LICENSE_EXPIRED, s5Locked.kind)

        // Auxiliares: PERMISSÃO NECESSÁRIA, SEM INTERNET, INCOMPATÍVEL
        val sPerm = FireVpnStatusMapper.map(true, true, false, false, true, true, FireVpnMode.AUTO_ON_BLOCK, directSnap, true)
        assertEquals(FireVpnStatusKind.PERMISSION_REQUIRED, sPerm.kind)
        val sOff = FireVpnStatusMapper.map(true, true, true, false, true, true, FireVpnMode.AUTO_ON_BLOCK, directSnap, false)
        assertEquals(FireVpnStatusKind.NO_INTERNET, sOff.kind)
        val sUn = FireVpnStatusMapper.map(true, false, true, false, true, true, FireVpnMode.AUTO_ON_BLOCK, directSnap, true)
        assertEquals(FireVpnStatusKind.UNSUPPORTED_DEVICE, sUn.kind)

        // Catraca Zero Emojis em strings.xml e layouts XML
        val moduleRoot = locateFirestickModuleRoot()
        val xmlFiles = listOf(
            File(moduleRoot, "src/main/res/values/strings.xml"),
            File(moduleRoot, "src/main/res/layout/view_firevpn_activation.xml"),
            File(moduleRoot, "src/main/res/layout/view_firevpn_dashboard.xml"),
            File(moduleRoot, "src/main/res/layout/dialog_firevpn_details.xml")
        )
        for (f in xmlFiles) {
            val content = f.readText(Charsets.UTF_8)
            val hasEmoji = content.codePoints().anyMatch { cp ->
                cp in 0x1F300..0x1FAFF || cp in 0x2600..0x27BF
            }
            assertFalse("Arquivo ${f.name} não pode conter emojis!", hasEmoji)
        }
    }

    // =========================================================================
    // 5. BOOT POLICY & COMPATIBILIDADE
    // =========================================================================

    @Test
    fun bootPolicyStartsGuardianOnlyWhenEnrolledLicensedAutoStartAndProtectionEnabled() {
        assertTrue(
            FireVpnBootPolicy.shouldStartGuardianOnBoot(
                action = FireVpnBootPolicy.ACTION_BOOT_COMPLETED,
                isEnrolled = true,
                autoStartOnBoot = true,
                protectionEnabled = true,
                licenseValid = true,
                isLocked = false
            )
        )
        assertTrue(
            FireVpnBootPolicy.shouldStartGuardianOnBoot(
                action = FireVpnBootPolicy.ACTION_QUICKBOOT_POWERON,
                isEnrolled = true,
                autoStartOnBoot = true,
                protectionEnabled = true,
                licenseValid = true,
                isLocked = false
            )
        )
        assertTrue(
            FireVpnBootPolicy.shouldStartGuardianOnBoot(
                action = FireVpnBootPolicy.ACTION_MY_PACKAGE_REPLACED,
                isEnrolled = true,
                autoStartOnBoot = true,
                protectionEnabled = true,
                licenseValid = true,
                isLocked = false
            )
        )
        // Qualquer condição falsa bloqueia boot
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot(FireVpnBootPolicy.ACTION_BOOT_COMPLETED, false, true, true, true, false))
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot(FireVpnBootPolicy.ACTION_BOOT_COMPLETED, true, false, true, true, false))
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot(FireVpnBootPolicy.ACTION_BOOT_COMPLETED, true, true, false, true, false))
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot(FireVpnBootPolicy.ACTION_BOOT_COMPLETED, true, true, true, false, false))
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot(FireVpnBootPolicy.ACTION_BOOT_COMPLETED, true, true, true, true, true))
        assertFalse(FireVpnBootPolicy.shouldStartGuardianOnBoot("android.intent.action.AIRPLANE_MODE", true, true, true, true, false))

        // Compatibilidade Fire OS 6+ (API >= 23) + VpnService
        assertFalse(FireVpnCompatibilityPolicy.isDeviceCompatible(apiLevel = 22, hasVpnService = true))
        assertFalse(FireVpnCompatibilityPolicy.isDeviceCompatible(apiLevel = 28, hasVpnService = false))
        assertTrue(FireVpnCompatibilityPolicy.isDeviceCompatible(apiLevel = 23, hasVpnService = true))
        assertTrue(FireVpnCompatibilityPolicy.isDeviceCompatible(apiLevel = 30, hasVpnService = true))
    }

    // =========================================================================
    // 6. CONFIG PARSER (fire_vpn_config, shield_v5, vpn_policy, updates, peer DNS shield)
    // =========================================================================

    @Test
    fun configParserExtractsFireVpnConfigShieldV5UpdatesAndFiltersProtectedAppsFromPolicy() {
        val json = """
            {
              "success": true,
              "data": {
                "device_id": "dev-fire-01",
                "tenant_id": "tenant-alpha",
                "device_type": "FIRESTICK_VPN_ONLY",
                "vpn_operation_mode": "FIXED_24H",
                "launcher_profile": {
                  "display_brand": "MegaTV VIP",
                  "tv_app_package": "com.global.unitviptv",
                  "support_contact": "+5511988887777"
                },
                "fire_vpn_config": {
                  "device_type": "FIRESTICK_VPN_ONLY",
                  "vpn_operation_mode": "FIXED_24H",
                  "auto_start_on_boot": true,
                  "protected_apps_excluded": true,
                  "firevpn_latest_version": "1.1.0",
                  "firevpn_latest_version_code": 10100,
                  "firevpn_apk_url": "/firevpn-apk",
                  "firevpn_direct_apk_url": "https://media.nossacidade.site/releases/newlauncher-firevpn-v1.1.0-release.apk"
                },
                "shield_v5": {
                  "dns_shield_enabled": true,
                  "dns_shield_ipv4": "10.90.1.1",
                  "dns_shield_server_ready": true
                },
                "license": {
                  "id": "lic-fire-01",
                  "device_id": "dev-fire-01",
                  "status": "ACTIVE",
                  "starts_at": "2026-01-01T00:00:00Z",
                  "expires_at": "2027-01-01T00:00:00Z",
                  "offline_grace_hours": 72
                },
                "vpn_policy": {
                  "policy_id": "pol-fire-01",
                  "policy_version": 4,
                  "device_id": "dev-fire-01",
                  "tenant_id": "tenant-alpha",
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "allowed_apps": [
                    {"package_name": "com.global.unitviptv", "expected_cert_sha256": "AA11", "display_name": "UniTV", "vpn_authorized": true},
                    {"package_name": "com.google.android.youtube.tv", "expected_cert_sha256": "BB22", "display_name": "YouTube", "vpn_authorized": true},
                    {"package_name": "com.netflix.ninja", "expected_cert_sha256": "CC33", "display_name": "Netflix", "vpn_authorized": true},
                    {"package_name": "com.amazon.avod", "expected_cert_sha256": "DD44", "display_name": "Prime", "vpn_authorized": true}
                  ],
                  "policy_signature": "sig-123"
                },
                "updates": [
                  {
                    "update_job_id": "upd-1",
                    "application_id": "app-firevpn",
                    "package_name": "com.newlauncher.firevpn",
                    "version_code": 10100,
                    "version_name": "1.1.0",
                    "file_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                    "direct_download_url": "https://media.nossacidade.site/releases/newlauncher-firevpn-v1.1.0-release.apk",
                    "download_via_vpn": true,
                    "min_api_level": 23
                  }
                ]
              }
            }
        """.trimIndent()

        val bundle = FireVpnConfigParser.parseConfigResponse(
            rawJson = json,
            serverBaseUrl = "https://nossacidade.site",
            nowEpochMs = 1_770_000_000_000L
        )
        assertEquals("dev-fire-01", bundle.deviceId)
        assertEquals("MegaTV VIP", bundle.displayBrand)
        assertEquals(FireVpnMode.FIXED_24H, bundle.fireVpnConfig.vpnOperationMode)
        assertEquals(10100, bundle.fireVpnConfig.fireVpnLatestVersionCode)
        assertEquals("https://nossacidade.site/firevpn-apk", bundle.fireVpnConfig.fireVpnApkUrl)
        assertTrue(bundle.shieldConfig.dnsShieldEnabled)
        assertEquals("10.90.1.1", bundle.shieldConfig.dnsShieldIpv4)
        assertEquals(LicenseStatus.ACTIVE, bundle.license?.status)

        // Somente UniTV permanece na política; YouTube/Netflix/Prime são expurgados!
        val allowedPkgs = bundle.vpnPolicy?.allowedApps?.map { it.packageName }
        assertEquals(listOf("com.global.unitviptv"), allowedPkgs)

        // Mesmo que o JSON tivesse download_via_vpn=true, o parser força downloadViaVpn=false!
        assertEquals(1, bundle.availableUpdates.size)
        assertFalse(bundle.availableUpdates.first().downloadViaVpn)

        // Valida parsing de peer WireGuard com Escudo DNS (dns_v4 = 10.90.1.1, dns_v4_secondary = null)
        val peerData = JSONObject(
            """
            {
              "session_id": "sess-fire-99",
              "server": {"id": "wg-sp-1", "name": "SP1", "endpoint": "vpn.nossacidade.site", "port": 51821, "public_key": "pubKey"},
              "peer": {
                "address_v4": "10.90.1.44/32",
                "dns_v4": "10.90.1.1",
                "dns_v4_secondary": null,
                "dns_v6": null,
                "mtu": 1280,
                "persistent_keepalive": 15
              }
            }
            """.trimIndent()
        )
        val parsedPeer = FireVpnConfigParser.parseVpnPeerConfig(
            data = peerData,
            selectedServer = VpnServerProfile("wg-sp-1", "SP1", endpointHost = "vpn.nossacidade.site", publicKey = "pubKey"),
            privateKeyBase64 = "privKey"
        )
        assertEquals("10.90.1.1", parsedPeer.dnsV4)
        assertNull(parsedPeer.dnsV4Secondary)
        assertNull(parsedPeer.dnsV6)
    }

    // =========================================================================
    // 7. REMOTE COMMAND EXECUTOR (HMAC, ANTI-REPLAY, EXPIRAÇÃO, ALIAS DISABLE_TV_VPN)
    // =========================================================================

    @Test
    fun remoteCommandExecutorEnforcesHmacAntiReplayExpiryAndSupportsCanonicalAndAliasCommands() {
        val secret = "firevpn-command-hmac-secret-test-2026".toByteArray()
        val nonces = InMemoryFireVpnNonceStore()
        val executed = mutableListOf<FireVpnRemoteCommand>()
        val nowMs = 1_770_000_000_000L

        val executor = FireVpnRemoteCommandExecutor(
            expectedDeviceId = { "dev-fire-01" },
            hmacSecretProvider = { secret },
            nonceStore = nonces,
            actionHandler = object : FireVpnCommandActionHandler {
                override fun execute(command: FireVpnRemoteCommand, payload: JSONObject): Pair<Boolean, String> {
                    executed += command
                    return true to "EXECUTED_${command.name}"
                }
            },
            clockNowMs = { nowMs }
        )

        fun signedEnvelope(
            id: String,
            cmdType: String,
            nonce: String,
            expiresAtIso: String = "2027-01-01T00:00:00Z",
            deviceId: String = "dev-fire-01",
            sigOverride: String? = null
        ): FireVpnCommandEnvelope {
            val draft = FireVpnCommandEnvelope(
                id = id,
                tenantId = "tenant-a",
                deviceId = deviceId,
                commandType = cmdType,
                payloadJson = "{}",
                nonce = nonce,
                signature = "",
                expiresAtIso = expiresAtIso
            )
            val sig = sigOverride ?: FireVpnRemoteCommandExecutor.signCommand(draft, secret)
            return draft.copy(signature = sig)
        }

        // Assinatura HMAC inválida -> REJECTED
        val badSig = executor.process(signedEnvelope("c1", "ENABLE_TV_VPN", "n1", sigOverride = "deadbeef"))
        assertEquals(FireVpnCommandAckStatus.REJECTED, badSig.status)
        assertEquals("INVALID_COMMAND_SIGNATURE", badSig.reasonCode)

        // Expirado -> REJECTED
        val expired = executor.process(signedEnvelope("c2", "ENABLE_TV_VPN", "n2", expiresAtIso = "2025-01-01T00:00:00Z"))
        assertEquals(FireVpnCommandAckStatus.REJECTED, expired.status)
        assertEquals("COMMAND_EXPIRED", expired.reasonCode)

        // Comandos válidos: ENABLE_TV_VPN, DISCONNECT_VPN, alias defensivo DISABLE_TV_VPN, SET_DNS_SHIELD, LOCK_LAUNCHER, INSTALL_APK_REMOTE
        val validBatch = listOf(
            "c3" to ("ENABLE_TV_VPN" to "n3"),
            "c4" to ("DISCONNECT_VPN" to "n4"),
            "c5" to ("DISABLE_TV_VPN" to "n5"),
            "c6" to ("SET_DNS_SHIELD" to "n6"),
            "c7" to ("LOCK_LAUNCHER" to "n7"),
            "c8" to ("INSTALL_APK_REMOTE" to "n8")
        )
        for ((id, pair) in validBatch) {
            val ack = executor.process(signedEnvelope(id, pair.first, pair.second))
            assertEquals("Comando ${pair.first} deve executar", FireVpnCommandAckStatus.EXECUTED, ack.status)
        }
        assertEquals(
            listOf(
                FireVpnRemoteCommand.ENABLE_TV_VPN,
                FireVpnRemoteCommand.DISCONNECT_VPN,
                FireVpnRemoteCommand.DISCONNECT_VPN,
                FireVpnRemoteCommand.SET_DNS_SHIELD,
                FireVpnRemoteCommand.LOCK_LAUNCHER,
                FireVpnRemoteCommand.INSTALL_APK_REMOTE
            ),
            executed
        )

        // Anti-replay: reutilizar nonce "n3" -> REJECTED
        val replay = executor.process(signedEnvelope("c9", "ENABLE_TV_VPN", "n3"))
        assertEquals(FireVpnCommandAckStatus.REJECTED, replay.status)
        assertEquals("COMMAND_REPLAY_REJECTED", replay.reasonCode)
    }

    // =========================================================================
    // 8. UPDATE VERIFIER (downloadViaVpn=false + SHA-256 em tempo constante)
    // =========================================================================

    @Test
    fun updateVerifierBlocksVpnDownloadsAndVerifiesSha256() {
        val sampleBytes = "newlauncher-firevpn-apk-sample".toByteArray(Charsets.UTF_8)
        val expectedHash = FireVpnUpdateVerifier.computeSha256Hex(ByteArrayInputStream(sampleBytes))

        val blockedVpn = FireVpnUpdate(
            packageName = "com.newlauncher.firevpn",
            versionCode = 10100,
            versionName = "1.1.0",
            fileSha256 = expectedHash,
            directDownloadUrl = "https://media.nossacidade.site/releases/newlauncher-firevpn-v1.1.0-release.apk",
            downloadViaVpn = true,
            minApiLevel = 23
        )
        assertFalse(FireVpnUpdateVerifier.isUpdateEligible(blockedVpn, 10000, 28).valid)
        assertEquals("VPN_DOWNLOAD_FORBIDDEN", FireVpnUpdateVerifier.isUpdateEligible(blockedVpn, 10000, 28).code)

        val validUpd = blockedVpn.copy(downloadViaVpn = false)
        assertTrue(FireVpnUpdateVerifier.isUpdateEligible(validUpd, 10000, 28).valid)
        assertFalse(FireVpnUpdateVerifier.isUpdateEligible(validUpd, 10100, 28).valid)
        assertFalse(FireVpnUpdateVerifier.isUpdateEligible(validUpd, 10000, 22).valid)

        val shaOk = FireVpnUpdateVerifier.verifyDownloadedArtifact(expectedHash, expectedHash)
        assertTrue(shaOk.valid)
        val shaBad = FireVpnUpdateVerifier.verifyDownloadedArtifact(
            "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
            expectedHash
        )
        assertFalse(shaBad.valid)
        assertEquals("SHA256_MISMATCH", shaBad.code)
        assertNotNull(FireVpnConfigParser.resolveFriendlyTvName("com.global.unitviptv"))
    }

    // =========================================================================
    // 9. ALINHAMENTO BACKEND P0: INSTALL_APK_REMOTE (apk_url + sha256),
    //    GUARDIAN STANDBY POLLING QUANDO BLOQUEADO/VENCIDO E trusted_cert_sha256s
    // =========================================================================

    @Test
    fun remoteInstallPayloadParserAcceptsApkUrlSha256AndSelfUpdateFlags() {
        val sampleSha = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

        // Formato canônico do backend / TV Box: apk_url + sha256 + update_firevpn_self
        val backendPayload = JSONObject(
            """
            {
              "apk_url": "/firevpn-apk",
              "sha256": "$sampleSha",
              "update_firevpn_self": true,
              "version_code": 10200,
              "version_name": "1.2.0"
            }
            """.trimIndent()
        )
        val parsed = FireVpnConfigParser.parseRemoteInstallPayload(
            payload = backendPayload,
            serverBaseUrl = "https://nossacidade.site",
            selfPackageName = "com.newlauncher.firevpn",
            primaryTvPackage = "com.global.unitviptv",
            currentVersionCode = 10000
        )
        assertNotNull(parsed)
        assertEquals("com.newlauncher.firevpn", parsed!!.packageName)
        assertEquals("https://nossacidade.site/firevpn-apk", parsed.directDownloadUrl)
        assertEquals(sampleSha, parsed.fileSha256)
        assertEquals(10200, parsed.versionCode)
        assertFalse("Download remoto JAMAIS pode passar pela VPN", parsed.downloadViaVpn)

        // Retrocompatibilidade com direct_download_url + file_sha256
        val legacyPayload = JSONObject(
            """
            {
              "package_name": "com.global.unitviptv",
              "direct_download_url": "https://media.nossacidade.site/releases/unitv.apk",
              "file_sha256": "$sampleSha"
            }
            """.trimIndent()
        )
        val parsedLegacy = FireVpnConfigParser.parseRemoteInstallPayload(
            payload = legacyPayload,
            serverBaseUrl = "https://nossacidade.site",
            selfPackageName = "com.newlauncher.firevpn",
            primaryTvPackage = "com.global.unitviptv",
            currentVersionCode = 10000
        )
        assertNotNull(parsedLegacy)
        assertEquals("com.global.unitviptv", parsedLegacy!!.packageName)
        assertEquals("https://media.nossacidade.site/releases/unitv.apk", parsedLegacy.directDownloadUrl)
        assertEquals(sampleSha, parsedLegacy.fileSha256)
    }

    @Test
    fun guardianLoopPolicyKeepsStandbyPollingAliveWhenLockedOrLicenseExpired() {
        // Ativo, licença válida, desbloqueado, permissão OK -> FULL_GUARDIAN
        assertEquals(
            FireVpnGuardianRunMode.FULL_GUARDIAN,
            FireVpnGuardianLoopPolicy.resolve(
                isEnrolled = true,
                isCompatible = true,
                protectionEnabled = true,
                licenseValid = true,
                isLocked = false,
                hasVpnPermission = true
            )
        )

        // Licença vencida -> STANDBY_POLL_ONLY (para VPN, MAS mantém heartbeat/polling para receber REFRESH_LICENSE após PIX!)
        assertEquals(
            FireVpnGuardianRunMode.STANDBY_POLL_ONLY,
            FireVpnGuardianLoopPolicy.resolve(
                isEnrolled = true,
                isCompatible = true,
                protectionEnabled = true,
                licenseValid = false,
                isLocked = false,
                hasVpnPermission = true
            )
        )

        // Dispositivo bloqueado (LOCK_LAUNCHER) -> STANDBY_POLL_ONLY (para VPN, MAS mantém polling para receber UNLOCK_LAUNCHER!)
        assertEquals(
            FireVpnGuardianRunMode.STANDBY_POLL_ONLY,
            FireVpnGuardianLoopPolicy.resolve(
                isEnrolled = true,
                isCompatible = true,
                protectionEnabled = true,
                licenseValid = true,
                isLocked = true,
                hasVpnPermission = true
            )
        )

        // Não ativado, incompatível ou pausado manualmente -> STOP_SERVICE
        assertEquals(
            FireVpnGuardianRunMode.STOP_SERVICE,
            FireVpnGuardianLoopPolicy.resolve(false, true, true, true, false, true)
        )
        assertEquals(
            FireVpnGuardianRunMode.STOP_SERVICE,
            FireVpnGuardianLoopPolicy.resolve(true, false, true, true, false, true)
        )
        assertEquals(
            FireVpnGuardianRunMode.STOP_SERVICE,
            FireVpnGuardianLoopPolicy.resolve(true, true, false, true, false, true)
        )
    }

    @Test
    fun configParserExtractsTrustedCertSha256sForFireVpnPolicy() {
        val certOld = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        val certNew = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        val json = """
            {
              "success": true,
              "data": {
                "device_id": "dev-fire-trusted",
                "tenant_id": "tenant-alpha",
                "vpn_policy": {
                  "policy_id": "pol-fire-trusted",
                  "policy_version": 2,
                  "device_id": "dev-fire-trusted",
                  "tenant_id": "tenant-alpha",
                  "package_name": "com.global.unitviptv",
                  "cert_sha256": "$certOld",
                  "trusted_cert_sha256s": ["$certOld", "$certNew"],
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "allowed_apps": [
                    {
                      "package_name": "com.global.unitviptv",
                      "expected_cert_sha256": "$certOld",
                      "display_name": "UniTV",
                      "vpn_authorized": true
                    }
                  ],
                  "policy_signature": "sig-ok"
                }
              }
            }
        """.trimIndent()
        val bundle = FireVpnConfigParser.parseConfigResponse(json, "https://nossacidade.site")
        val app = bundle.vpnPolicy?.allowedApps?.firstOrNull()
        assertNotNull(app)
        assertEquals(listOf(certOld, certNew), app!!.trustedCertSha256s)
    }
}
