package com.newlauncher.firevpn.ui

import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.animation.DecelerateInterpolator

/**
 * Micro-interações 60 FPS para controle remoto Amazon Fire TV Stick (escala 1.035x + feedback de clique).
 */
object FireVpnFocusHelper {
    const val FOCUSED_SCALE = 1.035f
    private const val DURATION_MS = 170L
    private val INTERPOLATOR = DecelerateInterpolator()

    fun attach(view: View, focusedScale: Float = FOCUSED_SCALE) {
        view.setOnFocusChangeListener { v, hasFocus ->
            val target = if (hasFocus) focusedScale else 1.0f
            v.animate().cancel()
            v.animate()
                .scaleX(target)
                .scaleY(target)
                .setDuration(DURATION_MS)
                .setInterpolator(INTERPOLATOR)
                .start()
            v.elevation = if (hasFocus) 14f else 0f
        }

        fun pressDown(v: View) {
            v.animate().cancel()
            v.animate()
                .scaleX(0.97f)
                .scaleY(0.97f)
                .setDuration(90L)
                .setInterpolator(INTERPOLATOR)
                .start()
        }

        fun pressUp(v: View) {
            val target = if (v.isFocused) focusedScale else 1.0f
            v.animate().cancel()
            v.animate()
                .scaleX(target)
                .scaleY(target)
                .setDuration(130L)
                .setInterpolator(INTERPOLATOR)
                .start()
        }

        view.setOnTouchListener { v, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> pressDown(v)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> pressUp(v)
            }
            false
        }

        view.setOnKeyListener { v, keyCode, event ->
            val isConfirm = keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                keyCode == KeyEvent.KEYCODE_ENTER ||
                keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            if (isConfirm) {
                when (event.action) {
                    KeyEvent.ACTION_DOWN -> if (event.repeatCount == 0) pressDown(v)
                    KeyEvent.ACTION_UP -> pressUp(v)
                }
            }
            false
        }
    }
}
