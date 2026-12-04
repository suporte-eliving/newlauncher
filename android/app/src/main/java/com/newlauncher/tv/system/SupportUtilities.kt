package com.newlauncher.tv.system

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.UserManager
import android.provider.Settings
import android.util.LruCache
import android.widget.Toast
import com.newlauncher.tv.core.CommonAppsResolver
import com.newlauncher.tv.core.LaunchableApp
import com.newlauncher.tv.core.MiniQrEncoder
import java.io.File
import java.io.FileOutputStream
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class InstalledAppsRepository(private val context: Context) {

    private val pm: PackageManager = context.packageManager

    fun queryLaunchableApps(): List<LaunchableApp> {
        val byPkg = LinkedHashMap<String, LaunchableApp>()
        fun collect(category: String, isLeanback: Boolean) {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(category)
            val resolved = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
                } else {
                    @Suppress("DEPRECATION")
                    pm.queryIntentActivities(intent, 0)
                }
            } catch (_: Exception) {
                emptyList()
            }
            for (ri in resolved) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (byPkg.containsKey(pkg)) continue
                val label = try {
                    ri.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { pkg }
                } catch (_: Exception) {
                    pkg
                }
                byPkg[pkg] = LaunchableApp(pkg, label, isLeanback)
            }
        }
        collect(Intent.CATEGORY_LEANBACK_LAUNCHER, isLeanback = true)
        collect(Intent.CATEGORY_LAUNCHER, isLeanback = false)
        return CommonAppsResolver.filterMoreApps(byPkg.values.toList(), context.packageName)
    }

    fun isPackageInstalled(packageName: String): Boolean {
        if (packageName.isBlank()) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun getPackageVersionName(packageName: String): String? {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            info.versionName
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    fun getPackageVersionCode(packageName: String): Int {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                pm.getPackageInfo(packageName, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt() else info.versionCode
        } catch (_: Exception) {
            0
        }
    }

    fun isDefaultHomeLauncher(): Boolean {
        return try {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.resolveActivity(homeIntent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            resolved?.activityInfo?.packageName == context.packageName
        } catch (_: Exception) {
            false
        }
    }

    fun launchPackage(packageName: String): Boolean {
        if (packageName.isBlank()) return false
        val intent = try {
            pm.getLeanbackLaunchIntentForPackage(packageName) ?: pm.getLaunchIntentForPackage(packageName)
        } catch (_: Exception) {
            null
        } ?: return false
        return try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }
}

/**
 * Carregador de imagens White Label (logotipo, banner, fundo) usando SEMPRE conexão direta
 * (fora da VPN), cache local em disco Direct-Boot safe e decodificação com inSampleSize.
 */
class DirectImageLoader(
    context: Context,
    private val directHttp: DirectNetworkHttpClient
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor: ExecutorService = Executors.newFixedThreadPool(2)
    private val memCache = object : LruCache<String, Bitmap>(8) {}

    fun load(urlString: String, maxW: Int = 720, maxH: Int = 420, onResult: (Bitmap?) -> Unit) {
        val cleaned = urlString.trim()
        if (cleaned.isEmpty()) {
            mainHandler.post { onResult(null) }
            return
        }
        memCache.get(cleaned)?.takeIf { !it.isRecycled }?.let { cached ->
            mainHandler.post { onResult(cached) }
            return
        }
        executor.execute {
            val bmp = try {
                val file = fetchOrCachedFile(cleaned)
                if (file != null && file.exists() && file.length() > 0L) {
                    decodeSampled(file, maxW, maxH)
                } else {
                    null
                }
            } catch (_: Exception) {
                null
            }
            if (bmp != null) memCache.put(cleaned, bmp)
            mainHandler.post { onResult(bmp) }
        }
    }

    fun clearDiskAndMemoryCache() {
        memCache.evictAll()
        try {
            cacheDirSafe().listFiles()?.forEach { it.delete() }
        } catch (_: Exception) {
        }
    }

    fun trimMemory() {
        memCache.evictAll()
    }

    fun shutdown() {
        memCache.evictAll()
        executor.shutdownNow()
    }

    private fun cacheDirSafe(): File {
        val base = try {
            val unlocked = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                (appContext.getSystemService(Context.USER_SERVICE) as? UserManager)?.isUserUnlocked ?: true
            } else true
            if (!unlocked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                appContext.createDeviceProtectedStorageContext().cacheDir
            } else {
                appContext.cacheDir
            }
        } catch (_: Exception) {
            appContext.cacheDir
        }
        return File(base, "wl_assets").apply { if (!exists()) mkdirs() }
    }

    private fun fetchOrCachedFile(source: String): File? {
        if (source.startsWith("/")) return File(source)
        val dir = cacheDirSafe()
        val key = MessageDigest.getInstance("SHA-256").digest(source.toByteArray()).joinToString("") { "%02x".format(it) }
        val file = File(dir, "$key.img")
        if (file.exists() && file.length() > 0L) {
            runCatching { file.setLastModified(System.currentTimeMillis()) }
            return file
        }

        var conn: java.net.HttpURLConnection? = null
        return try {
            conn = directHttp.openDirectConnection(URL(source), 6_000, 8_000)
            if (conn.responseCode in 200..299) {
                val tmp = File(dir, "$key.tmp")
                conn.inputStream.use { input ->
                    FileOutputStream(tmp).use { out ->
                        val buf = ByteArray(8192)
                        var total = 0
                        while (true) {
                            val r = input.read(buf)
                            if (r <= 0) break
                            total += r
                            if (total > 4 * 1024 * 1024) { tmp.delete(); return null }
                            out.write(buf, 0, r)
                        }
                    }
                }
                val saved = if (tmp.renameTo(file)) file else tmp
                runCatching { saved.setLastModified(System.currentTimeMillis()) }
                runCatching { pruneDiskCacheLru(dir, MAX_DISK_CACHE_FILES) }
                saved
            } else null
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    companion object {
        const val MAX_DISK_CACHE_FILES: Int = 16
        private const val ORPHAN_TMP_MAX_AGE_MS: Long = 5L * 60L * 1000L

        /**
         * [v4.4.0] Limpeza LRU em disco do cache `wl_assets/`: mantém apenas os [maxFiles]
         * arquivos `.img` mais recentes por `lastModified`, evitando lotar TV Boxes de 8 GB
         * quando revendedores trocam imagens individuais com frequência.
         */
        fun pruneDiskCacheLru(dir: File, maxFiles: Int = MAX_DISK_CACHE_FILES): Int {
            if (!dir.exists() || !dir.isDirectory) return 0
            val cap = maxFiles.coerceAtLeast(1)
            val now = System.currentTimeMillis()
            val allFiles = dir.listFiles() ?: return 0
            var removed = 0

            // Remove arquivos .tmp órfãos antigos
            for (f in allFiles) {
                if (f.isFile && f.name.endsWith(".tmp") && (now - f.lastModified()) > ORPHAN_TMP_MAX_AGE_MS) {
                    if (runCatching { f.delete() }.getOrDefault(false)) removed++
                }
            }

            val cachedImgs = allFiles
                .filter { it.isFile && it.name.endsWith(".img") }
                .sortedWith(compareByDescending<File> { it.lastModified() }.thenByDescending { it.name })

            if (cachedImgs.size <= cap) return removed
            for (i in cap until cachedImgs.size) {
                if (runCatching { cachedImgs[i].delete() }.getOrDefault(false)) {
                    removed++
                }
            }
            return removed
        }
    }

    private fun decodeSampled(file: File, reqW: Int, reqH: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while ((bounds.outHeight / 2) / sample >= reqH && (bounds.outWidth / 2) / sample >= reqW) sample *= 2
        return BitmapFactory.decodeFile(
            file.absolutePath,
            BitmapFactory.Options().apply {
                inSampleSize = sample.coerceAtLeast(1)
                inPreferredConfig = Bitmap.Config.RGB_565
            }
        )
    }
}

class AppIconCache(context: Context) {
    private val pm = context.applicationContext.packageManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor: ExecutorService = Executors.newFixedThreadPool(2)
    private val cache = object : LruCache<String, Bitmap>(32) {}

    fun loadIcon(packageName: String, onLoaded: (Bitmap?) -> Unit) {
        cache.get(packageName)?.takeIf { !it.isRecycled }?.let { onLoaded(it); return }
        executor.execute {
            val bmp = try {
                val d = pm.getApplicationIcon(packageName)
                toBoundedBitmap(d, 96)
            } catch (_: Exception) { null }
            if (bmp != null) cache.put(packageName, bmp)
            mainHandler.post { onLoaded(bmp) }
        }
    }

    fun trimMemory() { cache.evictAll() }
    fun shutdown() { cache.evictAll(); executor.shutdownNow() }

    private fun toBoundedBitmap(d: Drawable, maxPx: Int): Bitmap {
        if (d is BitmapDrawable && d.bitmap != null) {
            val src = d.bitmap
            return if (src.width <= maxPx && src.height <= maxPx) src else Bitmap.createScaledBitmap(src, maxPx, maxPx, true)
        }
        val w = d.intrinsicWidth.takeIf { it in 1..maxPx } ?: maxPx
        val h = d.intrinsicHeight.takeIf { it in 1..maxPx } ?: maxPx
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        d.setBounds(0, 0, c.width, c.height)
        d.draw(c)
        return bmp
    }
}

object SystemSettingsNavigator {
    fun openWifiSettings(context: Context) {
        tryActions(context, listOf(Settings.ACTION_WIFI_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS, Settings.ACTION_SETTINGS))
    }

    fun openSystemSettings(context: Context) {
        tryActions(context, listOf(Settings.ACTION_SETTINGS))
    }

    fun openHomeLauncherSettings(context: Context) {
        tryActions(context, listOf(Settings.ACTION_HOME_SETTINGS, Settings.ACTION_SETTINGS))
    }

    private fun tryActions(context: Context, actions: List<String>) {
        for (a in actions) {
            try {
                context.startActivity(Intent(a).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (_: ActivityNotFoundException) {
            } catch (_: Exception) {
            }
        }
        Toast.makeText(context, "Configurações indisponíveis neste aparelho.", Toast.LENGTH_SHORT).show()
    }
}

object QrBitmapRenderer {
    fun render(text: String, pixelSize: Int = 320): Bitmap {
        val matrix = MiniQrEncoder.encode(text)
        val modules = matrix.size
        // Zona de silêncio ISO/IEC 18004 de 4 módulos em branco puro para leitura instantânea a 3 metros
        val qz = 4
        val total = modules + qz * 2
        val scale = (pixelSize / total).coerceAtLeast(4)
        val size = total * scale
        val pixels = IntArray(size * size) { Color.WHITE }
        val dark = Color.BLACK
        for (r in 0 until modules) {
            for (c in 0 until modules) {
                if (!matrix[r][c]) continue
                val sy = (r + qz) * scale
                val sx = (c + qz) * scale
                for (dy in 0 until scale) {
                    val off = (sy + dy) * size + sx
                    for (dx in 0 until scale) pixels[off + dx] = dark
                }
            }
        }
        return Bitmap.createBitmap(size, size, Bitmap.Config.RGB_565).apply {
            setPixels(pixels, 0, size, 0, 0, size, size)
        }
    }
}
