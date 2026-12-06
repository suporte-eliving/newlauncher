package com.newlauncher.firevpn.core

import java.io.InputStream
import java.nio.charset.StandardCharsets
import java.security.MessageDigest

data class FireVpnUpdateCheck(
    val valid: Boolean,
    val code: String,
    val message: String
)

/**
 * Verificador de atualizações e instalação direta do Fire VPN:
 * - Exige `downloadViaVpn == false` (updates e APKs JAMAIS trafegam pela VPN!);
 * - Valida `versionCode` para self-update (`com.newlauncher.firevpn`) e `minApiLevel`;
 * - Valida SHA-256 em tempo constante (`MessageDigest.isEqual`).
 */
object FireVpnUpdateVerifier {

    const val SELF_PACKAGE_NAME = "com.newlauncher.firevpn"

    fun isUpdateEligible(
        update: FireVpnUpdate,
        installedVersionCode: Int,
        deviceApiLevel: Int,
        selfPackageName: String = SELF_PACKAGE_NAME
    ): FireVpnUpdateCheck {
        if (update.downloadViaVpn) {
            return FireVpnUpdateCheck(false, "VPN_DOWNLOAD_FORBIDDEN", "Downloads de APK devem ocorrer apenas em conexão direta fora da VPN.")
        }
        val isSelf = update.packageName.equals(selfPackageName, ignoreCase = true)
        if (isSelf) {
            if (update.versionCode <= installedVersionCode) {
                return FireVpnUpdateCheck(false, "ALREADY_UP_TO_DATE", "Esta versão já está instalada.")
            }
        } else if (installedVersionCode > 0 && update.versionCode == installedVersionCode) {
            return FireVpnUpdateCheck(false, "ALREADY_UP_TO_DATE", "Esta versão do aplicativo de TV já está instalada.")
        }
        if (deviceApiLevel < update.minApiLevel) {
            return FireVpnUpdateCheck(false, "API_LEVEL_INCOMPATIBLE", "API $deviceApiLevel abaixo do mínimo ${update.minApiLevel}.")
        }
        val url = update.directDownloadUrl.trim()
        if (url.isBlank() || (!url.startsWith("https://", ignoreCase = true) && !url.startsWith("http://", ignoreCase = true))) {
            return FireVpnUpdateCheck(false, "INVALID_DOWNLOAD_URL", "URL de download ausente ou inválida.")
        }
        if (update.fileSha256.isNotBlank() && !isValidSha256Hex(update.fileSha256)) {
            return FireVpnUpdateCheck(false, "INVALID_EXPECTED_SHA256", "Hash SHA-256 esperado malformado.")
        }
        return FireVpnUpdateCheck(true, "ELIGIBLE", "Pronto para download direto.")
    }

    fun computeSha256Hex(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(16 * 1024)
        while (true) {
            val read = input.read(buf)
            if (read <= 0) break
            md.update(buf, 0, read)
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun verifyDownloadedArtifact(actualFileSha256: String, expectedFileSha256: String): FireVpnUpdateCheck {
        val normExpected = normalizeHex(expectedFileSha256)
        if (normExpected.isEmpty()) {
            return FireVpnUpdateCheck(true, "VERIFIED_NO_HASH", "Download concluído com sucesso.")
        }
        val normActual = normalizeHex(actualFileSha256)
        if (!isValidSha256Hex(normActual) || !isValidSha256Hex(normExpected)) {
            return FireVpnUpdateCheck(false, "SHA256_MALFORMED", "Hash SHA-256 inválido.")
        }
        if (!MessageDigest.isEqual(
                normActual.toByteArray(StandardCharsets.UTF_8),
                normExpected.toByteArray(StandardCharsets.UTF_8)
            )
        ) {
            return FireVpnUpdateCheck(false, "SHA256_MISMATCH", "Arquivo corrompido durante o download (SHA-256 divergente).")
        }
        return FireVpnUpdateCheck(true, "VERIFIED", "Arquivo íntegro e pronto para instalação.")
    }

    fun normalizeHex(raw: String): String = raw.trim().replace(":", "").lowercase()

    fun isValidSha256Hex(hex: String): Boolean = Regex("^[0-9a-f]{64}$").matches(normalizeHex(hex))
}
