package com.newlauncher.tv.ui

import android.graphics.Outline
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.PathInterpolator

/**
 * Micro-interações nativas 60 FPS (Emil Kowalski / Android TV):
 * - Somente propriedades compositor (`scaleX`, `scaleY`, `alpha`, `elevation`).
 * - Curva cubic-bezier ease-out `(0.23, 1, 0.32, 1)` sem overshoot nem jank na MXQ.
 */
object FocusHelper {

    private val EASE_OUT_FAST = PathInterpolator(0.23f, 1f, 0.32f, 1f)

    fun applyRoundedClip(view: View, radiusPx: Float) {
        view.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) {
                outline.setRoundRect(0, 0, v.width, v.height, radiusPx)
            }
        }
        view.clipToOutline = true
    }

    fun attachFocusScale(view: View, focusedScale: Float = 1.028f, focusedElevationPx: Float = 14f) {
        view.setTag(TAG_FOCUSED_SCALE, focusedScale)
        view.setOnFocusChangeListener { v, hasFocus ->
            val targetScale = if (hasFocus) focusedScale else 1.0f
            val targetElevation = if (hasFocus) focusedElevationPx else 0f
            v.animate()
                .scaleX(targetScale)
                .scaleY(targetScale)
                .setDuration(180L)
                .setInterpolator(EASE_OUT_FAST)
                .start()
            v.elevation = targetElevation
        }
    }

    /**
     * Feedback tátil visual rápido ao pressionar OK no controle ou clicar com mouse (`scale 0.97` em 110ms).
     */
    fun attachPressFeedback(view: View) {
        fun animateDown(v: View) {
            v.animate()
                .scaleX(0.97f)
                .scaleY(0.97f)
                .setDuration(110L)
                .setInterpolator(EASE_OUT_FAST)
                .start()
        }

        fun animateUp(v: View) {
            val focusedScale = (v.getTag(TAG_FOCUSED_SCALE) as? Float) ?: 1.028f
            val target = if (v.isFocused) focusedScale else 1.0f
            v.animate()
                .scaleX(target)
                .scaleY(target)
                .setDuration(140L)
                .setInterpolator(EASE_OUT_FAST)
                .start()
        }

        view.setOnTouchListener { v, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> animateDown(v)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> animateUp(v)
            }
            false
        }

        view.setOnKeyListener { v, keyCode, event ->
            val isConfirm = keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                keyCode == KeyEvent.KEYCODE_ENTER ||
                keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            if (isConfirm) {
                when (event.action) {
                    KeyEvent.ACTION_DOWN -> if (event.repeatCount == 0) animateDown(v)
                    KeyEvent.ACTION_UP -> animateUp(v)
                }
            }
            false
        }
    }

    /**
     * Entrada elegante de modais a partir de `scale 0.95 + alpha 0` (nunca `scale 0`) em `220ms` ease-out.
     */
    fun animateDialogEnter(rootView: View) {
        rootView.scaleX = 0.95f
        rootView.scaleY = 0.95f
        rootView.alpha = 0f
        rootView.animate()
            .scaleX(1.0f)
            .scaleY(1.0f)
            .alpha(1.0f)
            .setDuration(220L)
            .setInterpolator(EASE_OUT_FAST)
            .start()
    }

    private const val TAG_FOCUSED_SCALE = 0x5F0C0001
}
