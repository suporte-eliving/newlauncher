package com.newlauncher.smartvpn.tunnel

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import com.newlauncher.smartvpn.policy.PackageInspector
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import java.security.MessageDigest

/**
 * Implementação Android real de [PackageInspector] compatível com API 21 até API 35.
 * Verifica instalação real, hash SHA-256 dos certificados de assinatura (com suporte a
 * rotação de chave APK v3 e múltiplos signers ativos — [P1-2]) e compartilhamento de UID (`sharedUserId`).
 */
class AndroidPackageInspector(
    private val context: Context
) : PackageInspector {

    private val pm: PackageManager = context.packageManager

    override fun isPackageInstalled(packageName: String): Boolean {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return false
        return getPackageInfoCompat(normalized, 0) != null
    }

    override fun getSigningCertificateSha256(packageName: String): String? {
        return resolveSigningCertificates(packageName).primarySha256
    }

    override fun getSigningCertificatesSha256(packageName: String): Set<String> {
        return resolveSigningCertificates(packageName).allValidSha256
    }

    private fun resolveSigningCertificates(packageName: String): ResolvedSigningCertificates {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return ResolvedSigningCertificates(null, emptySet())

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val info = getPackageInfoCompat(normalized, PackageManager.GET_SIGNING_CERTIFICATES)
                ?: return ResolvedSigningCertificates(null, emptySet())
            val signingInfo = info.signingInfo
                ?: return ResolvedSigningCertificates(null, emptySet())
            val contentsSigners = runCatching { signingInfo.apkContentsSigners }
                .getOrNull()
                ?.map { it.toByteArray() }
            val certHistory = runCatching { signingInfo.signingCertificateHistory }
                .getOrNull()
                ?.map { it.toByteArray() }
            extractSigningCertificates(
                apkContentsSigners = contentsSigners,
                signingCertificateHistory = certHistory,
                hasMultipleSigners = runCatching { signingInfo.hasMultipleSigners() }.getOrDefault(false)
            )
        } else {
            @Suppress("DEPRECATION")
            val info = getPackageInfoCompat(normalized, PackageManager.GET_SIGNATURES)
                ?: return ResolvedSigningCertificates(null, emptySet())
            @Suppress("DEPRECATION")
            val legacySignatures: Array<Signature>? = info.signatures
            val legacyBytes = legacySignatures?.map { it.toByteArray() }
            extractSigningCertificates(
                apkContentsSigners = legacyBytes,
                signingCertificateHistory = null,
                hasMultipleSigners = (legacyBytes?.size ?: 0) > 1
            )
        }
    }

    override fun getSharedUserId(packageName: String): String? {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return null
        val info = getPackageInfoCompat(normalized, 0) ?: return null
        return info.sharedUserId?.takeIf { it.isNotBlank() }
    }

    override fun getPackagesSharingUserId(packageName: String): Set<String> {
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return emptySet()
        val info = getPackageInfoCompat(normalized, 0) ?: return emptySet()
        val uid = info.applicationInfo?.uid ?: return emptySet()
        val uidPackages = pm.getPackagesForUid(uid) ?: return emptySet()
        return uidPackages
            .map { ProtectedAppsPolicy.normalizePackageName(it) }
            .filter { it.isNotEmpty() }
            .toSet()
    }

    private fun getPackageInfoCompat(packageName: String, flags: Int): PackageInfo? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, flags)
            }
        } catch (_: PackageManager.NameNotFoundException) {
            null
        } catch (_: Throwable) {
            null
        }
    }

    data class ResolvedSigningCertificates(
        val primarySha256: String?,
        val allValidSha256: Set<String>
    )

    companion object {
        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02X".format(it) }
        }

        /**
         * Extrai o certificado primário atual (suportando rotação de chave APK v3 via
         * `signingCertificateHistory.lastOrNull()` com fallback seguro para `apkContentsSigners`
         * quando `signingCertificateHistory == null`) e o conjunto completo de hashes SHA-256 válidos.
         */
        fun extractSigningCertificates(
            apkContentsSigners: List<ByteArray>?,
            signingCertificateHistory: List<ByteArray>?,
            hasMultipleSigners: Boolean
        ): ResolvedSigningCertificates {
            val contents = apkContentsSigners.orEmpty().filter { it.isNotEmpty() }
            val history = signingCertificateHistory.orEmpty().filter { it.isNotEmpty() }

            if (hasMultipleSigners) {
                val all = LinkedHashSet<String>()
                contents.forEach { all += sha256Hex(it) }
                return ResolvedSigningCertificates(
                    primarySha256 = all.firstOrNull(),
                    allValidSha256 = all
                )
            }

            // Em rotação APK v3, o último item de signingCertificateHistory é a chave vigente atual.
            // Em ROMs onde signingCertificateHistory é nulo/vazio, usa apkContentsSigners como fallback seguro.
            val primaryBytes = history.lastOrNull() ?: contents.firstOrNull()
            val primaryHash = primaryBytes?.let { sha256Hex(it) }
            val all = LinkedHashSet<String>()
            if (primaryHash != null) {
                all += primaryHash
            }
            contents.forEach { all += sha256Hex(it) }
            history.asReversed().forEach { all += sha256Hex(it) }

            return ResolvedSigningCertificates(
                primarySha256 = primaryHash,
                allValidSha256 = all
            )
        }
    }
}
