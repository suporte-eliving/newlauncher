package com.newlauncher.firevpn.network

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import com.newlauncher.firevpn.core.FireVpnUpdate
import com.newlauncher.firevpn.core.FireVpnUpdateVerifier
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL

data class FireApkDownloadResult(
    val ok: Boolean,
    val apkFile: File? = null,
    val message: String
)

/**
 * Baixador resumível de APKs (auto-update do Fire VPN ou instalação do App de TV)
 * utilizando EXCLUSIVAMENTE a rede física direta (`NET_CAPABILITY_NOT_VPN`) e instalador oficial.
 */
class DirectApkUpdater(
    private val context: Context,
    private val directHttp: DirectNonVpnHttpClient
) {
    private val appContext = context.applicationContext

    fun downloadAndVerify(
        update: FireVpnUpdate,
        onProgress: (percent: Int, statusText: String) -> Unit = { _, _ -> }
    ): FireApkDownloadResult {
        if (update.downloadViaVpn) {
            return FireApkDownloadResult(false, message = "Download via VPN bloqueado pela política de segurança.")
        }
        val updatesDir = File(appContext.cacheDir, "updates").apply { if (!exists()) mkdirs() }
        val safeName = "${update.packageName.replace(Regex("[^a-zA-Z0-9._-]"), "_")}-${update.versionCode}.apk"
        val partialFile = File(updatesDir, "$safeName.part")
        val finalFile = File(updatesDir, safeName)
        val hasExpectedSha = FireVpnUpdateVerifier.isValidSha256Hex(update.fileSha256)

        if (hasExpectedSha && finalFile.exists() && finalFile.length() > 0L) {
            onProgress(90, "Verificando arquivo já baixado...")
            val existingHash = FileInputStream(finalFile).use { FireVpnUpdateVerifier.computeSha256Hex(it) }
            val check = FireVpnUpdateVerifier.verifyDownloadedArtifact(existingHash, update.fileSha256)
            if (check.valid && isLikelyZipApk(finalFile)) {
                onProgress(100, "Pronto para instalar!")
                return FireApkDownloadResult(true, finalFile, check.message)
            }
            finalFile.delete()
        }

        var conn: HttpURLConnection? = null
        try {
            if (!hasExpectedSha && partialFile.exists()) partialFile.delete()
            val existingBytes = if (hasExpectedSha && partialFile.exists()) partialFile.length() else 0L
            conn = openDirectFollowingRedirects(update.directDownloadUrl, existingBytes)
                ?: return FireApkDownloadResult(false, message = "Não foi possível conectar ao servidor de download.")

            val code = conn.responseCode
            val resumeAccepted = code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0L
            if (code != HttpURLConnection.HTTP_OK && !resumeAccepted) {
                return FireApkDownloadResult(false, message = "Servidor retornou HTTP $code ao baixar atualização.")
            }

            val contentLen = conn.contentLengthLong.takeIf { it > 0L } ?: -1L
            val totalExpected = if (resumeAccepted && contentLen > 0L) existingBytes + contentLen else contentLen

            RandomAccessFile(partialFile, "rw").use { raf ->
                if (resumeAccepted) raf.seek(existingBytes) else raf.setLength(0L)
                var downloaded = if (resumeAccepted) existingBytes else 0L
                val buf = ByteArray(64 * 1024)
                conn.inputStream.use { input ->
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        raf.write(buf, 0, n)
                        downloaded += n
                        val pct = if (totalExpected > 0L) ((downloaded * 90L) / totalExpected).toInt().coerceIn(1, 90) else 45
                        onProgress(pct, "Baixando... $pct%")
                    }
                }
            }

            if (!isLikelyZipApk(partialFile)) {
                partialFile.delete()
                return FireApkDownloadResult(false, message = "Download incompleto ou arquivo inválido.")
            }

            if (hasExpectedSha) {
                onProgress(95, "Validando integridade SHA-256...")
                val actualHash = FileInputStream(partialFile).use { FireVpnUpdateVerifier.computeSha256Hex(it) }
                val check = FireVpnUpdateVerifier.verifyDownloadedArtifact(actualHash, update.fileSha256)
                if (!check.valid) {
                    partialFile.delete()
                    return FireApkDownloadResult(false, message = check.message)
                }
            }

            if (finalFile.exists()) finalFile.delete()
            if (!partialFile.renameTo(finalFile)) {
                partialFile.copyTo(finalFile, overwrite = true)
                partialFile.delete()
            }
            onProgress(100, "Pronto para instalar!")
            return FireApkDownloadResult(true, finalFile, "Download concluído com sucesso.")
        } catch (_: Exception) {
            return FireApkDownloadResult(false, message = "Falha durante o download. Verifique a internet e tente novamente.")
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    fun launchOfficialInstaller(apkFile: File): Boolean {
        return try {
            val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(appContext, "${appContext.packageName}.fileprovider", apkFile)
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
            appContext.startActivity(intent)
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
            val conn = directHttp.openDirectConnection(currentUrl, 10_000, 25_000).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                if (existingBytes > 0L) setRequestProperty("Range", "bytes=$existingBytes-")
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
                if (currentUrl.protocol.equals("https", ignoreCase = true) && proto != "https") return null
                currentUrl = nextUrl
            } else {
                return conn
            }
        }
        return null
    }

    private fun isLikelyZipApk(file: File): Boolean {
        if (!file.exists() || file.length() < 4L) return false
        return try {
            FileInputStream(file).use { input ->
                val header = ByteArray(4)
                input.read(header) == 4 && header[0] == 0x50.toByte() && header[1] == 0x4B.toByte()
            }
        } catch (_: Exception) {
            false
        }
    }
}
