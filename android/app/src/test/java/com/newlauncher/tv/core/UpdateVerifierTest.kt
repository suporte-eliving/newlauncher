package com.newlauncher.tv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

class UpdateVerifierTest {

    @Test
    fun computesAndVerifiesSha256AndCertificate() {
        val sampleBytes = "newlauncher-apk-binary-payload-v2.1.0".toByteArray(Charsets.UTF_8)
        val sha = UpdateVerifier.computeSha256Hex(ByteArrayInputStream(sampleBytes))
        assertEquals(64, sha.length)

        val valid = UpdateVerifier.verifyDownloadedArtifact(
            actualFileSha256 = sha,
            expectedFileSha256 = sha.uppercase(),
            actualCertSha256 = "aa:bb:cc:dd:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd",
            expectedCertSha256 = "aabbccdd00112233445566778899aabbccdd00112233445566778899aabbccdd"
        )
        assertTrue(valid.valid)

        val tampered = UpdateVerifier.verifyDownloadedArtifact(
            actualFileSha256 = sha,
            expectedFileSha256 = "0".repeat(64)
        )
        assertFalse(tampered.valid)
        assertEquals("SHA256_MISMATCH", tampered.code)

        // Por padrao, qualquer certificado/assinatura e liberado para nao bloquear versoes de apps de TV
        val anyCertAllowed = UpdateVerifier.verifyDownloadedArtifact(
            actualFileSha256 = sha,
            expectedFileSha256 = sha,
            actualCertSha256 = "1".repeat(64),
            expectedCertSha256 = "2".repeat(64)
        )
        assertTrue(anyCertAllowed.valid)

        // Quando enforceCertificateCheck = true explicitamente, valida correspondencia de certificado
        val badCert = UpdateVerifier.verifyDownloadedArtifact(
            actualFileSha256 = sha,
            expectedFileSha256 = sha,
            actualCertSha256 = "1".repeat(64),
            expectedCertSha256 = "2".repeat(64),
            enforceCertificateCheck = true
        )
        assertFalse(badCert.valid)
        assertEquals("CERT_SIGNATURE_MISMATCH", badCert.code)
    }

    @Test
    fun allowsAnyVersionAndOptionalShaForThirdPartyTvAppsWhileProtectingSelfUpdates() {
        val tvAppUpdate = AvailableUpdate(
            updateJobId = "u-tv",
            applicationId = "a-tv",
            packageName = "com.global.unitviptv",
            versionCode = 41601,
            versionName = "4.16.1",
            fileSha256 = "",
            certSha256 = "",
            directDownloadUrl = "https://nossacidade.site/api/v1/files/unitv-4161",
            downloadViaVpn = false,
            minApiLevel = 21
        )
        // Permite instalar do zero ou trocar para versao anterior (downgrade) sem exigir SHA/certificado
        assertTrue(UpdateVerifier.isUpdateEligible(tvAppUpdate, installedVersionCode = 0, deviceApiLevel = 25).valid)
        assertTrue(UpdateVerifier.isUpdateEligible(tvAppUpdate, installedVersionCode = 42200, deviceApiLevel = 25).valid)
        assertFalse(UpdateVerifier.isUpdateEligible(tvAppUpdate, installedVersionCode = 41601, deviceApiLevel = 25).valid)
    }

    @Test
    fun enforcesDirectDownloadVersionCodeAndMinSdk() {
        val validSha = "a".repeat(64)
        val base = AvailableUpdate(
            updateJobId = "u1",
            applicationId = "a1",
            packageName = "com.newlauncher.tv",
            versionCode = 20100,
            versionName = "2.1.0",
            fileSha256 = validSha,
            certSha256 = "",
            directDownloadUrl = "https://api.newlauncher.tv/api/v1/files/tok",
            downloadViaVpn = false,
            minApiLevel = 21
        )
        assertTrue(UpdateVerifier.isUpdateEligible(base, installedVersionCode = 20000, deviceApiLevel = 25).valid)
        assertFalse(UpdateVerifier.isUpdateEligible(base, installedVersionCode = 20100, deviceApiLevel = 25).valid)
        assertFalse(UpdateVerifier.isUpdateEligible(base.copy(downloadViaVpn = true), installedVersionCode = 20000, deviceApiLevel = 25).valid)
        assertFalse(UpdateVerifier.isUpdateEligible(base.copy(minApiLevel = 28), installedVersionCode = 20000, deviceApiLevel = 25).valid)
    }
}
