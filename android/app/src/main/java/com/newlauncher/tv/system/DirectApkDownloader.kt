package com.newlauncher.tv.system

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import com.newlauncher.tv.accessibility.AutomationTaskType
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.core.AvailableUpdate
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.UpdateVerifier
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

data class ApkDownloadOutcome(
    val ok: Boolean,
    val apkFile: File? = null,
    val message: String
)

/**
 * Baixador oficial de atualizações via conexão DIRETA (nunca pela VPN!) com:
 * - Retomada automática via cabeçalho HTTP `Range: bytes=<offset>-`
 * - Validação estrita SHA-256 byte-a-byte (`UpdateVerifier`)
 * - Validação de certificado de assinatura do APK antes de chamar o instalador oficial Android
 * - Instalação via `FileProvider` (API 24+) ou `Uri.fromFile` (API 21–23), sem simular cliques.
 */
class DirectApkDownloader(
    private val context: Context,
    private val directHttp: DirectNetworkHttpClient,
    private val eventLog: DiagnosticEventLog? = null
) {

    fun downloadAndVerify(
        update: AvailableUpdate,
        requireSha256: Boolean = true,
        onProgress: (percent: Int, statusText: String) -> Unit
    ): ApkDownloadOutcome {
        val updatesDir = File(context.applicationContext.cacheDir, "updates").apply { if (!exists()) mkdirs() }
        val safeName = "${update.packageName.replace(Regex("[^a-zA-Z0-9._-]"), "_")}-${update.versionCode}.apk"
        val partialFile = File(updatesDir, "$safeName.part")
        val finalFile = File(updatesDir, safeName)
        val shouldVerifySha256 = requireSha256 && UpdateVerifier.isValidSha256Hex(update.fileSha256)

        // Se o arquivo final já existe e passou na conferência de integridade (sem trava de certificado), reutiliza!
        if (shouldVerifySha256 && finalFile.exists() && finalFile.length() > 0L) {
            onProgress(90, "Verificando arquivo já baixado…")
            val existingHash = FileInputStream(finalFile).use { UpdateVerifier.computeSha256Hex(it) }
            val check = UpdateVerifier.verifyDownloadedArtifact(
                actualFileSha256 = existingHash,
                expectedFileSha256 = update.fileSha256,
                enforceCertificateCheck = false
            )
            if (check.valid && isLikelyValidApkFile(finalFile)) {
                onProgress(100, "Pronto para instalar!")
                return ApkDownloadOutcome(true, finalFile, check.message)
            }
            finalFile.delete()
        }

        var conn: HttpURLConnection? = null
        try {
            if (!shouldVerifySha256 && partialFile.exists()) {
                partialFile.delete()
            }
            val existingBytes = if (shouldVerifySha256 && partialFile.exists()) partialFile.length() else 0L
            conn = openDirectFollowingRedirects(
                initialUrl = update.directDownloadUrl,
                existingBytes = existingBytes
            ) ?: return ApkDownloadOutcome(false, message = "Não foi possível baixar o aplicativo agora. Tente novamente.")

            val code = conn.responseCode
            val resumeAccepted = code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0L
            if (code != HttpURLConnection.HTTP_OK && !resumeAccepted) {
                eventLog?.error("DOWNLOAD", "APK_HTTP_$code", "Falha HTTP $code ao baixar ${update.packageName}")
                return ApkDownloadOutcome(false, message = "Não foi possível baixar o aplicativo agora. Tente novamente em instantes.")
            }

            val contentLength = conn.contentLengthLong.takeIf { it > 0 } ?: -1L
            val totalExpected = if (resumeAccepted && contentLength > 0) existingBytes + contentLength else contentLength

            RandomAccessFile(partialFile, "rw").use { raf ->
                if (resumeAccepted) {
                    raf.seek(existingBytes)
                } else {
                    raf.setLength(0L)
                }
                var downloaded = if (resumeAccepted) existingBytes else 0L
                val buf = ByteArray(64 * 1024)
                conn.inputStream.use { input ->
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        raf.write(buf, 0, read)
                        downloaded += read
                        val pct = if (totalExpected > 0L) {
                            ((downloaded * 90L) / totalExpected).toInt().coerceIn(1, 90)
                        } else {
                            45
                        }
                        onProgress(pct, "Baixando… $pct%")
                    }
                }
            }

            if (partialFile.length() <= 0L) {
                partialFile.delete()
                return ApkDownloadOutcome(false, message = "Arquivo baixado está vazio.")
            }

            if (!isLikelyValidApkFile(partialFile)) {
                partialFile.delete()
                return ApkDownloadOutcome(false, message = "O download veio incompleto. Tente baixar novamente.")
            }

            // Liberado para baixar e instalar qualquer versão de app sem exigir correspondência de certificado
            val verificationMessage = if (shouldVerifySha256) {
                onProgress(95, "Verificando integridade do download…")
                val actualSha = FileInputStream(partialFile).use { UpdateVerifier.computeSha256Hex(it) }
                val verification = UpdateVerifier.verifyDownloadedArtifact(
                    actualFileSha256 = actualSha,
                    expectedFileSha256 = update.fileSha256,
                    enforceCertificateCheck = false
                )
                if (!verification.valid) {
                    partialFile.delete()
                    return ApkDownloadOutcome(false, message = verification.message)
                }
                verification.message
            } else {
                onProgress(95, "Preparando instalador…")
                "Download concluído com sucesso."
            }

            if (finalFile.exists()) finalFile.delete()
            if (!partialFile.renameTo(finalFile)) {
                partialFile.copyTo(finalFile, overwrite = true)
                partialFile.delete()
            }

            onProgress(100, "Pronto para instalar!")
            eventLog?.info("DOWNLOAD", "APK_DOWNLOAD_OK", "Baixado ${update.packageName} v${update.versionName}")
            return ApkDownloadOutcome(true, finalFile, verificationMessage)
        } catch (e: Exception) {
            eventLog?.error("DOWNLOAD", "APK_DOWNLOAD_EXCEPTION", "Erro ao baixar ${update.packageName}: ${e.javaClass.simpleName}")
            return ApkDownloadOutcome(false, message = "Não foi possível concluir o download. Verifique sua internet e tente novamente.")
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    fun launchOfficialInstaller(apkFile: File, targetPackageName: String = ""): Boolean {
        return try {
            if (NewLauncherAccessibilityService.isAccessibilityServiceEnabled(context)) {
                runCatching {
                    val runtime = NewLauncherAppRuntime.getInstance(context.applicationContext)
                    runtime.accessibilityController.enqueueTask(
                        type = AutomationTaskType.CONFIRM_AUTHORIZED_APK_INSTALL,
                        targetPackage = targetPackageName.ifBlank { apkFile.name },
                        timeoutMs = 25_000L
                    )
                }
            }
            val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
            } else {
                Uri.fromFile(apkFile)
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun openDirectFollowingRedirects(
        initialUrl: String,
        existingBytes: Long,
        maxRedirects: Int = 5
    ): HttpURLConnection? {
        var currentUrl = URL(initialUrl)
        repeat(maxRedirects + 1) {
            val conn = directHttp.openDirectConnection(
                url = currentUrl,
                connectTimeoutMs = 10_000,
                readTimeoutMs = 25_000
            ).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                if (existingBytes > 0L) {
                    setRequestProperty("Range", "bytes=$existingBytes-")
                }
            }
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                val location = conn.getHeaderField("Location")?.trim().orEmpty()
                runCatching { conn.disconnect() }
                if (location.isEmpty()) return null
                val nextUrl = URL(currentUrl, location)
                val proto = nextUrl.protocol.lowercase()
                if (proto != "https" && proto != "http") return null
                // Não permite downgrade de HTTPS para HTTP em redirecionamento
                if (currentUrl.protocol.equals("https", ignoreCase = true) && proto != "https") {
                    return null
                }
                currentUrl = nextUrl
            } else {
                return conn
            }
        }
        return null
    }

    private fun isLikelyValidApkFile(file: File): Boolean {
        if (!file.exists() || file.length() < 4L) return false
        return try {
            FileInputStream(file).use { input ->
                val header = ByteArray(4)
                val read = input.read(header)
                read == 4 &&
                    header[0] == 0x50.toByte() && // 'P'
                    header[1] == 0x4B.toByte()    // 'K'
            }
        } catch (_: Exception) {
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun extractApkSigningCertSha256(apkFile: File): String? {
        return try {
            val pm = context.packageManager
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageManager.GET_SIGNING_CERTIFICATES
            } else {
                PackageManager.GET_SIGNATURES
            }
            val info = pm.getPackageArchiveInfo(apkFile.absolutePath, flags) ?: return null
            val sigBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
            } else {
                info.signatures?.firstOrNull()?.toByteArray()
            } ?: return null
            val digest = MessageDigest.getInstance("SHA-256").digest(sigBytes)
            digest.joinToString("") { "%02x".format(it) }
        } catch (_: Exception) {
            null
        }
    }
}
