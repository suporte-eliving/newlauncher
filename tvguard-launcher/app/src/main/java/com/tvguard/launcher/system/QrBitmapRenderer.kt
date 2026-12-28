package com.tvguard.launcher.system

import android.graphics.Bitmap
import android.graphics.Color
import com.tvguard.launcher.core.MiniQrEncoder

object QrBitmapRenderer {

    fun render(text: String, pixelSize: Int = 220): Bitmap {
        val matrix = MiniQrEncoder.encode(text)
        val modules = matrix.size
        val quietZone = 2
        val totalModules = modules + quietZone * 2
        val scale = (pixelSize / totalModules).coerceAtLeast(2)
        val imgSize = totalModules * scale

        val pixels = IntArray(imgSize * imgSize) { Color.WHITE }
        val darkColor = 0xFF0A0F1C.toInt()

        for (r in 0 until modules) {
            for (c in 0 until modules) {
                if (!matrix[r][c]) continue
                val startY = (r + quietZone) * scale
                val startX = (c + quietZone) * scale
                for (dy in 0 until scale) {
                    val rowOffset = (startY + dy) * imgSize + startX
                    for (dx in 0 until scale) {
                        pixels[rowOffset + dx] = darkColor
                    }
                }
            }
        }
        val bmp = Bitmap.createBitmap(imgSize, imgSize, Bitmap.Config.RGB_565)
        bmp.setPixels(pixels, 0, imgSize, 0, 0, imgSize, imgSize)
        return bmp
    }
}
