package com.newlauncher.tv.assist

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService

/**
 * Indicador visual persistente e discreto no canto superior direito durante uma sessão consentida
 * de Acesso Remoto Visual (`● Suporte Conectado · Encerrar`).
 *
 * Prioriza `TYPE_ACCESSIBILITY_OVERLAY` (API 22+, ZERO permissão extra e visível sobre UniTV/Settings),
 * com fallback para `TYPE_APPLICATION_OVERLAY` / `TYPE_PHONE` (se `canDrawOverlays`), e fallback limpo
 * para notificação + banner no launcher quando sem permissão de overlay.
 */
class RemoteAssistOverlay(
    context: Context,
    private val onStopRequested: () -> Unit
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var attachedWindowManager: WindowManager? = null
    private var overlayView: View? = null

    fun show(operatorName: String) {
        mainHandler.post {
            hideInternal()
            val accService = NewLauncherAccessibilityService.activeInstance.get()
            val (hostContext, windowType) = resolveOverlayContextAndType(accService) ?: return@post

            runCatching {
                val wm = hostContext.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return@runCatching
                val view = buildPillView(hostContext, operatorName)
                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    windowType,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.TOP or Gravity.END
                    x = dp(hostContext, 18)
                    y = dp(hostContext, 14)
                }
                wm.addView(view, params)
                attachedWindowManager = wm
                overlayView = view
            }
        }
    }

    fun hide() {
        mainHandler.post { hideInternal() }
    }

    private fun hideInternal() {
        val view = overlayView ?: return
        val wm = attachedWindowManager
        overlayView = null
        attachedWindowManager = null
        runCatching { wm?.removeViewImmediate(view) }
    }

    private fun resolveOverlayContextAndType(accService: NewLauncherAccessibilityService?): Pair<Context, Int>? {
        if (accService != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
            return accService to WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        }
        val canDraw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            runCatching { Settings.canDrawOverlays(appContext) }.getOrDefault(false)
        } else {
            true
        }
        if (!canDraw) return null

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        return appContext to type
    }

    private fun buildPillView(ctx: Context, operatorName: String): View {
        val bg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(ctx, 20).toFloat()
            setColor(Color.parseColor("#E6141925"))
            setStroke(dp(ctx, 1), Color.parseColor("#EF4444"))
        }

        val container = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = bg
            setPadding(dp(ctx, 12), dp(ctx, 6), dp(ctx, 12), dp(ctx, 6))
        }

        val dot = TextView(ctx).apply {
            text = "● "
            textSize = 12f
            setTextColor(Color.parseColor("#EF4444"))
        }

        val label = TextView(ctx).apply {
            val cleanOp = operatorName.trim().take(18)
            text = if (cleanOp.isNotEmpty()) "Suporte ($cleanOp) · Encerrar" else "Suporte Conectado · Encerrar"
            textSize = 12f
            setTextColor(Color.WHITE)
        }

        container.addView(dot)
        container.addView(label)
        container.setOnClickListener {
            onStopRequested()
        }
        return container
    }

    private fun dp(ctx: Context, value: Int): Int {
        return (value * ctx.resources.displayMetrics.density).toInt().coerceAtLeast(1)
    }
}
