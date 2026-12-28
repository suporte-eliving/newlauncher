package com.tvguard.launcher.system

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.UserManager
import android.util.LruCache
import com.tvguard.launcher.core.ConfigParser
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Carregador ultraleve de imagens de banner (URL HTTPS com cache em cacheDir/banners/
 * ou arquivo local), decodificando com inSampleSize para economizar RAM em MXQ 1 GB.
 */
class BannerImageLoader(context: Context) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor: ExecutorService = Executors.newFixedThreadPool(2)

    private fun resolveBannerCacheDir(): File {
        val baseCache = try {
            val unlocked = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                (appContext.getSystemService(Context.USER_SERVICE) as? UserManager)?.isUserUnlocked ?: true
            } else {
                true
            }
            if (!unlocked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                appContext.createDeviceProtectedStorageContext().cacheDir
            } else {
                appContext.cacheDir
            }
        } catch (_: Exception) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                appContext.createDeviceProtectedStorageContext().cacheDir
            } else {
                appContext.cacheDir
            }
        }
        return File(baseCache, "banners").apply { if (!exists()) mkdirs() }
    }

    // Máximo 2 bitmaps de banner em memória (TV + Anúncio)
    private val memoryCache = object : LruCache<String, Bitmap>(2) {}

    fun load(
        source: String,
        targetWidthPx: Int = MAX_BANNER_WIDTH,
        targetHeightPx: Int = MAX_BANNER_HEIGHT,
        onResult: (Bitmap?) -> Unit
    ) {
        val cleaned = source.trim()
        if (!ConfigParser.isSafeImageSource(cleaned)) {
            mainHandler.post { onResult(null) }
            return
        }

        memoryCache.get(cleaned)?.takeIf { !it.isRecycled }?.let { cached ->
            mainHandler.post { onResult(cached) }
            return
        }

        executor.execute {
            val bmp = try {
                val file = resolveToFile(cleaned)
                if (file != null && file.exists() && file.length() > 0L) {
                    decodeSampledBitmap(file, targetWidthPx, targetHeightPx)
                } else {
                    null
                }
            } catch (_: Exception) {
                null
            }
            if (bmp != null) {
                memoryCache.put(cleaned, bmp)
            }
            mainHandler.post { onResult(bmp) }
        }
    }

    fun trimMemory() {
        memoryCache.evictAll()
    }

    fun shutdown() {
        memoryCache.evictAll()
        executor.shutdownNow()
    }

    private fun resolveToFile(source: String): File? {
        if (source.startsWith("file://", ignoreCase = true)) {
            return File(source.removePrefix("file://"))
        }
        if (source.startsWith("/")) {
            return File(source)
        }
        if (source.startsWith("https://", ignoreCase = true)) {
            val dir = resolveBannerCacheDir()
            val cacheFile = File(dir, "${sha256Hex(source)}.img")
            if (cacheFile.exists() && cacheFile.length() > 0L) {
                return cacheFile
            }
            var conn: HttpURLConnection? = null
            return try {
                conn = (URL(source).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 6_000
                    readTimeout = 8_000
                    setRequestProperty("Connection", "close")
                }
                if (conn.responseCode in 200..299) {
                    val tmp = File(dir, "${cacheFile.name}.tmp")
                    conn.inputStream.use { input ->
                        FileOutputStream(tmp).use { output ->
                            val buf = ByteArray(8192)
                            var total = 0
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                total += read
                                if (total > MAX_DOWNLOAD_BYTES) {
                                    tmp.delete()
                                    return null
                                }
                                output.write(buf, 0, read)
                            }
                        }
                    }
                    if (tmp.renameTo(cacheFile)) cacheFile else tmp
                } else {
                    null
                }
            } catch (_: Exception) {
                null
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                }
            }
        }
        return null
    }

    private fun decodeSampledBitmap(file: File, reqWidth: Int, reqHeight: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, reqWidth, reqHeight)
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return BitmapFactory.decodeFile(file.absolutePath, decodeOpts)
    }

    private fun calculateInSampleSize(width: Int, height: Int, reqWidth: Int, reqHeight: Int): Int {
        var inSampleSize = 1
        if (height > reqHeight || width > reqWidth) {
            val halfHeight = height / 2
            val halfWidth = width / 2
            while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
                inSampleSize *= 2
            }
        }
        return inSampleSize.coerceAtLeast(1)
    }

    private fun sha256Hex(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    companion object {
        private const val MAX_BANNER_WIDTH = 640
        private const val MAX_BANNER_HEIGHT = 380
        private const val MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024 // 4 MB
    }
}
