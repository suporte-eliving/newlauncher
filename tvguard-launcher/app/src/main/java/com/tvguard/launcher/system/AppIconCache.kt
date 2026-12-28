package com.tvguard.launcher.system

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Cache LRU de ícones de aplicativos limitados a <= 96x96px para manter
 * pegada mínima de RAM em TV Boxes MXQ de 1 GB.
 */
class AppIconCache(context: Context) {

    private val pm = context.applicationContext.packageManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor: ExecutorService = Executors.newFixedThreadPool(2)

    private val cache = object : LruCache<String, Bitmap>(MAX_CACHED_ICONS) {}

    fun loadIcon(packageName: String, onLoaded: (Bitmap?) -> Unit) {
        cache.get(packageName)?.takeIf { !it.isRecycled }?.let { cached ->
            onLoaded(cached)
            return
        }
        executor.execute {
            val bitmap = try {
                val drawable = pm.getApplicationIcon(packageName)
                drawableToBoundedBitmap(drawable, MAX_ICON_PX)
            } catch (_: Exception) {
                null
            }
            if (bitmap != null) {
                cache.put(packageName, bitmap)
            }
            mainHandler.post { onLoaded(bitmap) }
        }
    }

    fun trimMemory() {
        cache.evictAll()
    }

    fun shutdown() {
        cache.evictAll()
        executor.shutdownNow()
    }

    private fun drawableToBoundedBitmap(drawable: Drawable, maxSizePx: Int): Bitmap {
        if (drawable is BitmapDrawable && drawable.bitmap != null) {
            val src = drawable.bitmap
            if (src.width <= maxSizePx && src.height <= maxSizePx) {
                return src
            }
            return Bitmap.createScaledBitmap(src, maxSizePx, maxSizePx, true)
        }
        val w = drawable.intrinsicWidth.takeIf { it in 1..maxSizePx } ?: maxSizePx
        val h = drawable.intrinsicHeight.takeIf { it in 1..maxSizePx } ?: maxSizePx
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.draw(canvas)
        return bmp
    }

    companion object {
        private const val MAX_ICON_PX = 96
        private const val MAX_CACHED_ICONS = 32
    }
}
