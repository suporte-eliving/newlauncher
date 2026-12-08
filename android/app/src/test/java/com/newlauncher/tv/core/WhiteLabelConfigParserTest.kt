package com.newlauncher.tv.core

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseStatus
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.VpnServerHealth
import com.newlauncher.smartvpn.policy.HmacPolicySignatureVerifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WhiteLabelConfigParserTest {

    @Test
    fun offlineProfileRoundTripPreservesAllWhiteLabelFields() {
        val original = WhiteLabelProfile(
            profileId = "prof-1",
            name = "Revenda Ouro",
            version = 4,
            displayBrand = "MegaTV+",
            primaryButtonLabel = "Assistir Canais",
            tvAppPackage = "com.custom.tvplayer",
            showCommonAppsSection = true,
            commonApps = listOf("com.netflix.ninja", "com.google.android.youtube.tv"),
            licensedExtraApps = listOf(LicensedExtraApp("com.extra.vod", "VOD Plus", vpnAuthorized = false)),
            bannerTitle = "MEGA TV 4K",
            bannerSubtitle = "Suporte 24h",
            supportContact = "(11) 99999-8888",
            bannerImageUrl = "https://panel.example.com/api/v1/files/tok1",
            logoUrl = "https://panel.example.com/api/v1/files/tok2",
            primaryColorHex = "#14B8A6"
        )
        val json = WhiteLabelConfigParser.profileToJson(original)
        val restored = WhiteLabelConfigParser.profileFromCacheJson(json)

        assertEquals(original.displayBrand, restored.displayBrand)
        assertEquals(original.primaryButtonLabel, restored.primaryButtonLabel)
        assertEquals(original.tvAppPackage, restored.tvAppPackage)
        assertEquals(original.commonApps, restored.commonApps)
        assertEquals(1, restored.licensedExtraApps.size)
        assertEquals("VOD Plus", restored.licensedExtraApps[0].displayName)
        assertEquals("#14B8A6", restored.primaryColorHex)
    }

    @Test
    fun parsesCompleteBackendConfigEnvelopeIncludingPolicyServersLicenseAndDirectUpdates() {
        val backendJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-123",
                "launcher_profile": {
                  "id": "p-99",
                  "name": "Perfil Premium",
                  "version": 3,
                  "display_brand": "AlphaTV",
                  "primary_button_label": "Assistir TV",
                  "tv_app_package": "com.global.unitviptv",
                  "show_common_apps_section": true,
                  "common_apps": ["com.google.android.youtube.tv"],
                  "banner_title": "ALPHA TV",
                  "banner_subtitle": "Qualidade HD",
                  "support_contact": "11988887777",
                  "banner_image_url": "/api/v1/files/banner_signed_token",
                  "logo_url": "/api/v1/files/logo_signed_token",
                  "theme": { "primary_color": "#10B981", "accent_color": "#34D399" }
                },
                "vpn_policy": {
                  "id": "pol-1",
                  "tenant_id": "ten-1",
                  "device_id": "dev-123",
                  "package_name": "com.global.unitviptv",
                  "cert_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "allowed_endpoints": ["https://tv.exemplo.com/health"],
                  "policy_version": 2,
                  "policy_signature": "deadbeef",
                  "enabled": true,
                  "valid_until": "2027-01-01T00:00:00.000Z"
                },
                "vpn_servers": [
                  {
                    "id": "vps-sp-1",
                    "name": "SP-01",
                    "region": "BR-SP",
                    "city": "Sao Paulo",
                    "endpoint_host": "203.0.113.10",
                    "wg_port": 51820,
                    "public_key": "PUBKEY_BASE64",
                    "latency_ms": 14,
                    "priority": 1,
                    "health_status": "HEALTHY"
                  }
                ],
                "license": {
                  "id": "lic-1",
                  "device_id": "dev-123",
                  "status": "ACTIVE",
                  "starts_at": "2026-01-01T00:00:00.000Z",
                  "expires_at": "2027-01-01T00:00:00.000Z",
                  "offline_grace_hours": 72
                },
                "updates": [
                  {
                    "update_job_id": "upd-1",
                    "application_id": "app-1",
                    "package_name": "com.newlauncher.tv",
                    "version_code": 20100,
                    "version_name": "2.1.0",
                    "file_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                    "cert_sha256": "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
                    "direct_download_url": "/api/v1/files/apk_signed_token",
                    "download_via_vpn": true
                  }
                ]
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = backendJson,
            serverBaseUrl = "https://api.newlauncher.tv"
        )

        assertEquals("dev-123", bundle.deviceId)
        assertEquals("AlphaTV", bundle.profile.displayBrand)
        assertEquals("https://api.newlauncher.tv/api/v1/files/banner_signed_token", bundle.profile.bannerImageUrl)
        assertEquals("https://api.newlauncher.tv/api/v1/files/logo_signed_token", bundle.profile.logoUrl)
        assertNotNull(bundle.vpnPolicy)
        assertEquals("com.global.unitviptv", bundle.vpnPolicy!!.allowedApps.first().packageName)
        assertEquals(1, bundle.vpnServers.size)
        assertEquals(VpnServerHealth.HEALTHY, bundle.vpnServers[0].healthStatus)
        assertEquals(LicenseStatus.ACTIVE, bundle.license?.status)
        assertEquals(1, bundle.availableUpdates.size)
        // Mesmo que JSON tentasse download_via_vpn=true, parser impõe downloadViaVpn=false!
        assertFalse(bundle.availableUpdates[0].downloadViaVpn)
        assertEquals("https://api.newlauncher.tv/api/v1/files/apk_signed_token", bundle.availableUpdates[0].directDownloadUrl)
    }

    @Test
    fun protectedPackageInVpnPolicyIsRejectedDuringParsing() {
        val maliciousJson = """
            {
              "data": {
                "device_id": "dev-123",
                "vpn_policy": {
                  "id": "pol-bad",
                  "tenant_id": "ten-1",
                  "device_id": "dev-123",
                  "package_name": "com.netflix.ninja",
                  "cert_sha256": "aaaa",
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "policy_version": 1,
                  "policy_signature": "sig",
                  "enabled": true,
                  "valid_until": "2027-01-01T00:00:00.000Z"
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(maliciousJson, "https://api.newlauncher.tv")
        assertNull(bundle.vpnPolicy)
        assertTrue(WhiteLabelConfigParser.resolveAssetUrl("javascript:alert(1)", "https://api.newlauncher.tv").isEmpty())
    }

    @Test
    fun parsedCanonicalBackendVpnPolicyPassesRealHmacPolicySignatureVerifier() {
        val secret = "newlauncher-policy-hmac-test-secret".toByteArray(Charsets.UTF_8)
        val issuedAt = 1795730000000L
        val validUntil = 1798322000000L
        val cert = "aabbccdd00112233445566778899aabbccdd00112233445566778899aabbccdd"

        // Calcula assinatura canônica exatamente como backend/src/modules/vpn/policy.ts
        val canonicalPolicy = SignedVpnPolicy(
            policyId = "pol-canon-1",
            policyVersion = 3,
            deviceId = "dev-999",
            tenantId = "ten-alpha",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = "com.global.unitviptv",
                    expectedCertSha256 = cert,
                    vpnAuthorized = true,
                    isPrimaryTv = true,
                    diagnosticEndpoints = emptyList()
                )
            ),
            allowedEndpoints = listOf("https://tv.exemplo.com/health"),
            issuedAtEpochMs = issuedAt,
            validUntilEpochMs = validUntil,
            policySignature = "",
            revoked = false
        )
        val validSig = HmacPolicySignatureVerifier.sign(canonicalPolicy, secret)

        val backendPayload = """
            {
              "success": true,
              "data": {
                "device_id": "dev-999",
                "tenant_id": "ten-alpha",
                "vpn_policy": {
                  "id": "pol-canon-1",
                  "policy_id": "pol-canon-1",
                  "tenant_id": "ten-alpha",
                  "device_id": "dev-999",
                  "package_name": "com.global.unitviptv",
                  "cert_sha256": "$cert",
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "allowed_apps": [
                    {
                      "package_name": "com.global.unitviptv",
                      "expected_cert_sha256": "$cert",
                      "vpn_authorized": true,
                      "is_primary_tv": true,
                      "diagnostic_endpoints": []
                    }
                  ],
                  "allowed_endpoints": ["https://tv.exemplo.com/health"],
                  "policy_version": 3,
                  "issued_at_epoch_ms": $issuedAt,
                  "valid_until_epoch_ms": $validUntil,
                  "revoked": false,
                  "enabled": true,
                  "policy_signature": "$validSig"
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = backendPayload,
            serverBaseUrl = "https://api.newlauncher.tv",
            nowEpochMs = issuedAt + 10_000L
        )
        assertNotNull(bundle.vpnPolicy)
        val verifier = HmacPolicySignatureVerifier { secret }
        val result = verifier.verify(bundle.vpnPolicy!!, issuedAt + 10_000L)
        assertTrue("Assinatura real do backend deve passar no HmacPolicySignatureVerifier: ${result.message}", result.isValid)
        assertEquals("POLICY_SIGNATURE_OK", result.code)
        assertTrue(bundle.vpnPolicy!!.allowedApps.first().diagnosticEndpoints.isEmpty())
    }

    @Test
    fun automaticWcagForegroundContrastAdaptsToDarkAndLightPrimaryColors() {
        // Azul escuro (#0C5CAB -> luminância ~0.316 < 0.45) => texto/ícone branco
        assertEquals("#FFFFFF", WhiteLabelConfigParser.pickContrastingForegroundHex("#0C5CAB"))
        // Verde esmeralda (#10B981 -> luminância ~0.569 >= 0.45) => texto/ícone escuro
        assertEquals("#07111F", WhiteLabelConfigParser.pickContrastingForegroundHex("#10B981"))
        // Preto e branco extremos
        assertEquals("#FFFFFF", WhiteLabelConfigParser.pickContrastingForegroundHex("#000000"))
        assertEquals("#07111F", WhiteLabelConfigParser.pickContrastingForegroundHex("#FFFFFF"))
    }

    @Test
    fun parsesLayoutAnnouncementClearsOnEmptyAndRoundTripsOfflineCache() {
        val withAnnouncement = """
            {
              "success": true,
              "data": {
                "device_id": "dev-ann-1",
                "launcher_profile": {
                  "id": "p-ann",
                  "display_brand": "CinemaTV",
                  "layout": {
                    "announcement": "Atendimento no WhatsApp todos os dias das 8h às 22h"
                  }
                }
              }
            }
        """.trimIndent()

        val bundle1 = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = withAnnouncement,
            serverBaseUrl = "https://nossacidade.site"
        )
        assertEquals("Atendimento no WhatsApp todos os dias das 8h às 22h", bundle1.profile.announcement)

        // Round-trip offline preserva layout.announcement
        val cachedJson = WhiteLabelConfigParser.profileToJson(bundle1.profile)
        val restored = WhiteLabelConfigParser.profileFromCacheJson(cachedJson)
        assertEquals("Atendimento no WhatsApp todos os dias das 8h às 22h", restored.announcement)

        // Limpeza explícita enviada pelo painel ("") sobrescreve cache anterior
        val clearedJson = """
            {
              "success": true,
              "data": {
                "device_id": "dev-ann-1",
                "launcher_profile": {
                  "id": "p-ann",
                  "display_brand": "CinemaTV",
                  "layout": {
                    "announcement": ""
                  }
                }
              }
            }
        """.trimIndent()
        val bundleCleared = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = clearedJson,
            serverBaseUrl = "https://nossacidade.site",
            fallbackProfile = restored
        )
        assertEquals("", bundleCleared.profile.announcement)
    }

    @Test
    fun parsesTrustedCertSha256sFromBackendPolicyWhileKeepingHmacSignatureValid() {
        val secret = "newlauncher-policy-hmac-test-secret".toByteArray(Charsets.UTF_8)
        val issuedAt = 1795730000000L
        val validUntil = 1798322000000L
        val certOld = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        val certNew = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

        val canonicalPolicy = SignedVpnPolicy(
            policyId = "pol-trusted-1",
            policyVersion = 4,
            deviceId = "dev-fatima",
            tenantId = "ten-alpha",
            mode = SignedVpnPolicy.REQUIRED_POLICY_MODE,
            allowedApps = listOf(
                AuthorizedTvApp(
                    packageName = "com.global.unitviptv",
                    expectedCertSha256 = certOld,
                    vpnAuthorized = true,
                    isPrimaryTv = true,
                    diagnosticEndpoints = emptyList()
                )
            ),
            allowedEndpoints = listOf("https://nossacidade.site/api/v1/health"),
            issuedAtEpochMs = issuedAt,
            validUntilEpochMs = validUntil,
            policySignature = "",
            revoked = false
        )
        val validSig = HmacPolicySignatureVerifier.sign(canonicalPolicy, secret)

        val backendPayload = """
            {
              "success": true,
              "data": {
                "device_id": "dev-fatima",
                "tenant_id": "ten-alpha",
                "vpn_policy": {
                  "id": "pol-trusted-1",
                  "policy_id": "pol-trusted-1",
                  "tenant_id": "ten-alpha",
                  "device_id": "dev-fatima",
                  "package_name": "com.global.unitviptv",
                  "cert_sha256": "$certOld",
                  "trusted_cert_sha256s": ["$certOld", "$certNew"],
                  "mode": "STRICT_ALLOWLIST_ON_DEMAND",
                  "allowed_apps": [
                    {
                      "package_name": "com.global.unitviptv",
                      "expected_cert_sha256": "$certOld",
                      "vpn_authorized": true,
                      "is_primary_tv": true,
                      "diagnostic_endpoints": []
                    }
                  ],
                  "allowed_endpoints": ["https://nossacidade.site/api/v1/health"],
                  "policy_version": 4,
                  "issued_at_epoch_ms": $issuedAt,
                  "valid_until_epoch_ms": $validUntil,
                  "revoked": false,
                  "enabled": true,
                  "policy_signature": "$validSig"
                }
              }
            }
        """.trimIndent()

        val bundle = WhiteLabelConfigParser.parseRemoteConfigResponse(
            rawJson = backendPayload,
            serverBaseUrl = "https://nossacidade.site",
            nowEpochMs = issuedAt + 10_000L
        )
        val appPolicy = bundle.vpnPolicy?.allowedApps?.firstOrNull()
        assertNotNull(appPolicy)
        assertEquals(listOf(certOld, certNew), appPolicy!!.trustedCertSha256s)
        val verifier = HmacPolicySignatureVerifier { secret }
        assertTrue(verifier.verify(bundle.vpnPolicy!!, issuedAt + 10_000L).isValid)
    }
}
