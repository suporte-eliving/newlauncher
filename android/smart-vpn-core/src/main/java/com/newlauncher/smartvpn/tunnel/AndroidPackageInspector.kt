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
 * Verifica instalação real, hash SHA-256 do certificado de assinatura e compartilhamento de UID (`sharedUserId`).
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
        val normalized = ProtectedAppsPolicy.normalizePackageName(packageName)
        if (normalized.isEmpty()) return null

        val signatures: Array<Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val info = getPackageInfoCompat(normalized, PackageManager.GET_SIGNING_CERTIFICATES) ?: return null
            val signingInfo = info.signingInfo ?: return null
            if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo.signingCertificateHistory
            }
        } else {
            @Suppress("DEPRECATION")
            val info = getPackageInfoCompat(normalized, PackageManager.GET_SIGNATURES) ?: return null
            @Suppress("DEPRECATION")
            info.signatures
        }

        val primarySignature = signatures?.firstOrNull() ?: return null
        return sha256Hex(primarySignature.toByteArray())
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

    companion object {
        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02X".format(it) }
        }
    }
}
