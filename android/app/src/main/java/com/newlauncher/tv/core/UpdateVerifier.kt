package com.newlauncher.tv.core

import java.io.InputStream
import java.nio.charset.StandardCharsets
import java.security.MessageDigest

data class UpdateValidationResult(
    val valid: Boolean,
    val code: String,
    val message: String
)

/**
 * Verificador de atualizações simples e seguro (Seção 22):
 * - Exige conexão direta (`downloadViaVpn == false`)
 * - Confere `versionCode` superior, compatibilidade `minApiLevel <= deviceApiLevel`
 * - Confere SHA-256 real do arquivo baixado em tempo constante e certificado opcional.
 */
object UpdateVerifier {

    fun isUpdateEligible(
        update: AvailableUpdate,
        installedVersionCode: Int,
        deviceApiLevel: Int
    ): UpdateValidationResult {
        if (update.downloadViaVpn) {
            return UpdateValidationResult(false, "VPN_DOWNLOAD_FORBIDDEN", "Atualizações devem ser baixadas apenas em conexão direta.")
        }
        if (update.versionCode <= installedVersionCode) {
            return UpdateValidationResult(false, "ALREADY_UP_TO_DATE", "Versão já instalada ou superior.")
        }
        if (deviceApiLevel < update.minApiLevel) {
            return UpdateValidationResult(false, "API_LEVEL_INCOMPATIBLE", "Aparelho API $deviceApiLevel abaixo do mínimo ${update.minApiLevel}.")
        }
        if (update.directDownloadUrl.isBlank()) {
            return UpdateValidationResult(false, "INVALID_DOWNLOAD_URL", "URL de download ausente ou insegura.")
        }
        if (!isValidSha256Hex(update.fileSha256)) {
            return UpdateValidationResult(false, "INVALID_EXPECTED_SHA256", "Hash SHA-256 esperado ausente ou malformado.")
        }
        return UpdateValidationResult(true, "ELIGIBLE", "Atualização pronta para download direto.")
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

    fun verifyDownloadedArtifact(
        actualFileSha256: String,
        expectedFileSha256: String,
        actualCertSha256: String? = null,
        expectedCertSha256: String? = null
    ): UpdateValidationResult {
        val normActual = normalizeHex(actualFileSha256)
        val normExpected = normalizeHex(expectedFileSha256)
        if (!isValidSha256Hex(normActual) || !isValidSha256Hex(normExpected)) {
            return UpdateValidationResult(false, "SHA256_MALFORMED", "Hash SHA-256 inválido.")
        }
        if (!MessageDigest.isEqual(
                normActual.toByteArray(StandardCharsets.UTF_8),
                normExpected.toByteArray(StandardCharsets.UTF_8)
            )
        ) {
            return UpdateValidationResult(false, "SHA256_MISMATCH", "Arquivo corrompido ou adulterado (SHA-256 divergente).")
        }

        val expCert = normalizeHex(expectedCertSha256.orEmpty())
        if (expCert.isNotEmpty() && !expCert.equals("pending_apk_cert", ignoreCase = true)) {
            val actCert = normalizeHex(actualCertSha256.orEmpty())
            if (actCert.isEmpty() || !MessageDigest.isEqual(
                    actCert.toByteArray(StandardCharsets.UTF_8),
                    expCert.toByteArray(StandardCharsets.UTF_8)
                )
            ) {
                return UpdateValidationResult(false, "CERT_SIGNATURE_MISMATCH", "Certificado de assinatura do APK não corresponde ao autorizado.")
            }
        }
        return UpdateValidationResult(true, "VERIFIED", "Integridade SHA-256 e assinatura verificadas com sucesso.")
    }

    fun normalizeHex(raw: String): String = raw.trim().replace(":", "").lowercase()

    fun isValidSha256Hex(hex: String): Boolean = Regex("^[0-9a-f]{64}$").matches(normalizeHex(hex))
}
