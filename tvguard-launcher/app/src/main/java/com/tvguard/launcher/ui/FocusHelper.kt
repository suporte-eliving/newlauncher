package com.tvguard.launcher.ui

import android.graphics.Outline
import android.view.View
import android.view.ViewOutlineProvider

object FocusHelper {

    fun applyRoundedClip(view: View, radiusPx: Float) {
        view.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) {
                outline.setRoundRect(0, 0, v.width, v.height, radiusPx)
            }
        }
        view.clipToOutline = true
    }

    fun attachFocusScale(view: View, focusedScale: Float = 1.02f, focusedElevationPx: Float = 12f) {
        view.setOnFocusChangeListener { v, hasFocus ->
            val targetScale = if (hasFocus) focusedScale else 1.0f
            val targetElevation = if (hasFocus) focusedElevationPx else 0f
            v.animate()
                .scaleX(targetScale)
                .scaleY(targetScale)
                .setDuration(130L)
                .start()
            v.elevation = targetElevation
        }
    }
}
