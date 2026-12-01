package com.newlauncher.tv

import com.newlauncher.tv.core.CommercialV3Parser
import com.newlauncher.tv.core.EasyFlowPolicy
import com.newlauncher.tv.core.PrimaryTvAppDownload
import com.newlauncher.tv.core.WhiteLabelConfigParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EasyFlowV41Test {

    @Test
    fun buildConfigTargetsV433AndNossacidadeProductionServer() {
        assertEquals(40303, BuildConfig.VERSION_CODE)
        assertEquals("4.3.3", BuildConfig.VERSION_NAME.removeSuffix("-debug"))
        assertEquals("https://nossacidade.site", BuildConfig.DEFAULT_SERVER_URL)
        assertEquals(
            "https://nossacidade.site",
            CommercialV3Parser.normalizeServerUrl("", BuildConfig.DEFAULT_SERVER_URL)
        )
    }

    @Test
    fun normalizesSixDigitNumericEightCharShortAndFullEnrollmentTokens() {
        // 6-digit numeric quick install codes (sem hifen!)
        assertEquals("482915", CommercialV3Parser.normalizeActivationCode("482915"))
        assertEquals("482915", CommercialV3Parser.normalizeActivationCode("482 915"))
        assertEquals("482915", CommercialV3Parser.normalizeActivationCode("482-915"))
        assertEquals("482915", CommercialV3Parser.normalizeActivationCode("  48 29 15  "))

        // 8-char legacy short codes continuam com hifen XXXX-XXXX
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("A7K49M2P"))
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("a7k4 9m2p"))
        assertEquals("A7K4-9M2P", CommercialV3Parser.normalizeActivationCode("  a7k4-9m2p  "))

        // Token completo intacto
        val fullToken = "nl_enroll_0123456789abcdef0123456789abcdef"
        assertEquals(fullToken, CommercialV3Parser.normalizeActivationCode(fullToken))
        assertEquals("", CommercialV3Parser.normalizeActivationCode("   "))
        assertEquals("", CommercialV3Parser.normalizeActivationCode(null))
    }

    @Test
    fun parsesPrimaryTvAppDownloadFromDeviceConfigAndRoundTripsOfflineCache() {
        val sha = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
        val cert = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20"
        val configJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-easy-41",
                "launcher_profile": {
                  "id": "wl-easy",
                  "display_brand": "Minha TV Facil",
                  "tv_app_package": "com.example.unitv"
                },
                "primary_tv_app_download": {
                  "application_id": "app-tv-01",
                  "name": "UniTV VIP",
                  "package_name": "com.example.unitv",
                  "version_code": 12,
                  "version_name": "2.4.1",
                  "file_sha256": "${sha.uppercase()}",
                  "cert_sha256": "${cert.uppercase()}",
                  "size_bytes": 24576000,
                  "direct_download_url": "/api/v1/files/unitv-vip-token",
                  "download_via_vpn": true
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = configJson,
            serverBaseUrl = "https://nossacidade.site"
        )
        val download = bundle.commercialV3.primaryTvAppDownload
        assertNotNull(download)
        assertEquals("app-tv-01", download!!.applicationId)
        assertEquals("UniTV VIP", download.name)
        assertEquals("com.example.unitv", download.packageName)
        assertEquals(12, download.versionCode)
        assertEquals("2.4.1", download.versionName)
        assertEquals(sha, download.fileSha256)
        assertEquals(cert, download.certSha256)
        assertEquals(24576000L, download.sizeBytes)
        assertEquals("https://nossacidade.site/api/v1/files/unitv-vip-token", download.directDownloadUrl)
        // Download de APK sempre direto (NOT_VPN), mesmo se JSON vier true
        assertFalse(download.downloadViaVpn)
        assertTrue(download.isReadyForDownload())

        val asUpdate = download.toAvailableUpdate()
        assertEquals("com.example.unitv", asUpdate.packageName)
        assertEquals(12, asUpdate.versionCode)
        assertEquals(sha, asUpdate.fileSha256)
        assertFalse(asUpdate.downloadViaVpn)

        // Round-trip offline cache
        val cached = CommercialV3Parser.fromCacheJson(bundle.commercialV3.toJsonString())
        assertNotNull(cached.primaryTvAppDownload)
        assertEquals(download.applicationId, cached.primaryTvAppDownload!!.applicationId)
        assertEquals(download.name, cached.primaryTvAppDownload!!.name)
        assertEquals(download.packageName, cached.primaryTvAppDownload!!.packageName)
        assertEquals(download.directDownloadUrl, cached.primaryTvAppDownload!!.directDownloadUrl)
        assertEquals(download.fileSha256, cached.primaryTvAppDownload!!.fileSha256)
        assertEquals(download.sizeBytes, cached.primaryTvAppDownload!!.sizeBytes)
        assertFalse(cached.primaryTvAppDownload!!.downloadViaVpn)
    }

    @Test
    fun rejectsUnsafePrimaryDownloadUrlAndClearsWhenExplicitNull() {
        val unsafeJson = """
            {
              "data": {
                "primary_tv_app_download": {
                  "application_id": "bad-1",
                  "name": "Bad App",
                  "package_name": "com.bad.app",
                  "direct_download_url": "javascript:alert(1)"
                }
              }
            }
        """.trimIndent()
        val unsafeBundle = WhiteLabelConfigParser.parseRemoteConfigResponse(unsafeJson, "https://nossacidade.site")
        assertNull(unsafeBundle.commercialV3.primaryTvAppDownload)

        val cachedWithDownload = CommercialV3Parser.fromCacheJson(
            """
            {
              "primary_tv_app_download": {
                "application_id": "app-1",
                "name": "UniTV VIP",
                "package_name": "com.example.tv",
                "direct_download_url": "https://cdn.nossacidade.site/unitv.apk"
              }
            }
            """.trimIndent()
        )
        assertNotNull(cachedWithDownload.primaryTvAppDownload)

        val cleared = CommercialV3Parser.parseFromConfigData(
            data = org.json.JSONObject("""{"primary_tv_app_download": null}"""),
            profileObj = null,
            serverBaseUrl = "https://nossacidade.site",
            fallback = cachedWithDownload
        )
        assertNull(cleared.primaryTvAppDownload)
    }

    @Test
    fun resolvesOneClickMissingTvAppDownloadForHeroAndExactMatches() {
        val primary = PrimaryTvAppDownload(
            applicationId = "app-tv-1",
            name = "UniTV VIP",
            packageName = "com.example.unitv",
            versionCode = 5,
            versionName = "1.5.0",
            directDownloadUrl = "https://cdn.nossacidade.site/apks/unitv.apk",
            downloadViaVpn = false
        )

        // Match exato funciona para qualquer clique
        assertEquals(
            primary,
            EasyFlowPolicy.resolveMissingTvAppDownload("com.example.unitv", isPrimaryHeroClick = false, primaryDownload = primary)
        )
        // Botao principal Hero TV faz fallback para primaryTvAppDownload mesmo quando tv_app_package difere
        assertEquals(
            primary,
            EasyFlowPolicy.resolveMissingTvAppDownload("com.global.unitviptv", isPrimaryHeroClick = true, primaryDownload = primary)
        )
        // Atalho secundario de outro pacote nao baixa o app primario por engano
        assertNull(
            EasyFlowPolicy.resolveMissingTvAppDownload("com.other.extra", isPrimaryHeroClick = false, primaryDownload = primary)
        )
        // Sem URL configurada retorna null (mostra dialogo amigavel de WhatsApp)
        assertNull(
            EasyFlowPolicy.resolveMissingTvAppDownload(
                "com.example.unitv",
                isPrimaryHeroClick = true,
                primaryDownload = primary.copy(directDownloadUrl = "")
            )
        )
    }

    @Test
    fun autoPromptActivationOpensOnlyWhenUnenrolledUnlockedAndFirstTimeInSession() {
        assertTrue(
            EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = false,
                isLauncherLocked = false,
                alreadyPromptedThisSession = false,
                hasAutoEnrollIntent = false
            )
        )
        assertFalse(
            EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = true,
                isLauncherLocked = false,
                alreadyPromptedThisSession = false,
                hasAutoEnrollIntent = false
            )
        )
        assertFalse(
            EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = false,
                isLauncherLocked = true,
                alreadyPromptedThisSession = false,
                hasAutoEnrollIntent = false
            )
        )
        assertFalse(
            EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = false,
                isLauncherLocked = false,
                alreadyPromptedThisSession = true,
                hasAutoEnrollIntent = false
            )
        )
        assertFalse(
            EasyFlowPolicy.shouldAutoPromptActivation(
                isEnrolled = false,
                isLauncherLocked = false,
                alreadyPromptedThisSession = false,
                hasAutoEnrollIntent = true
            )
        )
    }
}
