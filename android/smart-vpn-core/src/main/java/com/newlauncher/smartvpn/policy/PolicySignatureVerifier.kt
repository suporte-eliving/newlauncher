package com.newlauncher.smartvpn.policy

import com.newlauncher.smartvpn.model.SignedVpnPolicy
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Interface de verificação criptográfica de integridade da política VPN recebida do backend.
 */
interface PolicyIntegrityVerifier {
    fun verify(policy: SignedVpnPolicy, nowEpochMs: Long): PolicyVerificationResult
}

data class PolicyVerificationResult(
    val isValid: Boolean,
    val code: String,
    val message: String
)

/**
 * Verificador canônico HMAC-SHA256 com comparação em tempo constante.
 * Garante que a política não foi adulterada, não está revogada, não expirou
 * e exige explicitamente o modo `STRICT_ALLOWLIST_ON_DEMAND`.
 */
class HmacPolicySignatureVerifier(
    private val secretKeyProvider: () -> ByteArray
) : PolicyIntegrityVerifier {

    override fun verify(policy: SignedVpnPolicy, nowEpochMs: Long): PolicyVerificationResult {
        if (policy.revoked) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_REVOKED",
                message = "Política VPN foi explicitamente revogada."
            )
        }
        if (policy.mode != SignedVpnPolicy.REQUIRED_POLICY_MODE) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_INVALID_MODE",
                message = "Modo de política '${policy.mode}' não permitido; exigido ${SignedVpnPolicy.REQUIRED_POLICY_MODE}."
            )
        }
        if (policy.policyId.isBlank() || policy.deviceId.isBlank() || policy.tenantId.isBlank()) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_MISSING_FIELDS",
                message = "Política VPN incompleta (campos obrigatórios ausentes)."
            )
        }
        if (policy.issuedAtEpochMs > policy.validUntilEpochMs || policy.isExpired(nowEpochMs)) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_EXPIRED",
                message = "Política VPN expirada (validUntil=${policy.validUntilEpochMs}, now=$nowEpochMs)."
            )
        }
        if (policy.policySignature.isBlank()) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_SIGNATURE_MISSING",
                message = "Assinatura criptográfica da política está ausente."
            )
        }

        val secret = secretKeyProvider()
        if (secret.isEmpty()) {
            return PolicyVerificationResult(
                isValid = false,
                code = "POLICY_SECRET_UNAVAILABLE",
                message = "Chave de validação da política indisponível."
            )
        }

        val expectedHex = sign(policy, secret)
        val providedBytes = policy.policySignature.trim().lowercase().toByteArray(StandardCharsets.UTF_8)
        val expectedBytes = expectedHex.lowercase().toByteArray(StandardCharsets.UTF_8)
        val signatureMatches = MessageDigest.isEqual(providedBytes, expectedBytes)

        return if (signatureMatches) {
            PolicyVerificationResult(
                isValid = true,
                code = "POLICY_SIGNATURE_OK",
                message = "Política VPN íntegra e assinatura HMAC-SHA256 válida."
            )
        } else {
            PolicyVerificationResult(
                isValid = false,
                code = "POLICY_SIGNATURE_INVALID",
                message = "Assinatura HMAC-SHA256 da política VPN é inválida ou foi adulterada."
            )
        }
    }

    companion object {
        private const val HMAC_SHA256 = "HmacSHA256"

        /**
         * Constrói a carga canônica determinística da política para assinatura e verificação.
         */
        fun canonicalPayload(policy: SignedVpnPolicy): String {
            val appsPart = policy.allowedApps
                .sortedBy { ProtectedAppsPolicy.normalizePackageName(it.packageName) }
                .joinToString(separator = ",") { app ->
                    val pkg = ProtectedAppsPolicy.normalizePackageName(app.packageName)
                    val cert = ProtectedAppsPolicy.normalizeSha256(app.expectedCertSha256)
                    val eps = app.diagnosticEndpoints.sorted().joinToString(";")
                    "$pkg:$cert:${app.vpnAuthorized}:${app.isPrimaryTv}:$eps"
                }
            val endpointsPart = policy.allowedEndpoints.sorted().joinToString(",")
            return listOf(
                policy.policyId.trim(),
                policy.policyVersion.toString(),
                policy.deviceId.trim(),
                policy.tenantId.trim(),
                policy.mode.trim(),
                appsPart,
                endpointsPart,
                policy.issuedAtEpochMs.toString(),
                policy.validUntilEpochMs.toString(),
                policy.revoked.toString()
            ).joinToString("|")
        }

        /**
         * Calcula a assinatura HMAC-SHA256 hexadecimal em minúsculas para a política.
         */
        fun sign(policy: SignedVpnPolicy, secretKey: ByteArray): String {
            val mac = Mac.getInstance(HMAC_SHA256)
            mac.init(SecretKeySpec(secretKey, HMAC_SHA256))
            val digest = mac.doFinal(canonicalPayload(policy).toByteArray(StandardCharsets.UTF_8))
            return digest.joinToString("") { byte -> "%02x".format(byte) }
        }
    }
}
