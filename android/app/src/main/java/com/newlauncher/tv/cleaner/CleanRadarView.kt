package com.newlauncher.tv.cleaner

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.SweepGradient
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import kotlin.math.min

/**
 * View nativa ultra leve em Canvas (60 FPS na MXQ, zero WebView / zero Lottie)
 * com radar rotativo suave, anéis concêntricos pulsantes e escudo animado com
 * checkmark desenhado via [PathMeasure].
 */
class CleanRadarView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    enum class State {
        IDLE,
        SCANNING,
        CLEAN_OK,
        NEEDS_ACTION
    }

    private var currentState: State = State.IDLE
    private var sweepAngleDeg = 0f
    private var pulsePhase = 0f
    private var checkProgress = 0f

    private var scanAnimator: ValueAnimator? = null
    private var checkAnimator: ValueAnimator? = null

    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.5f
    }
    private val pulsePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
    }
    private val sweepPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val shieldFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val shieldStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.5f
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val checkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 7f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = Color.parseColor("#ECFDF5")
    }
    private val alertPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 7f
        strokeCap = Paint.Cap.ROUND
        color = Color.parseColor("#FEF3C7")
    }

    private val shieldPath = Path()
    private val checkFullPath = Path()
    private val checkPartialPath = Path()
    private val checkMeasure = PathMeasure()
    private val sweepMatrix = Matrix()
    private var cachedSweepShader: SweepGradient? = null
    private var lastRadius = -1f

    fun setState(newState: State) {
        if (currentState == newState) return
        currentState = newState
        stopAnimators()

        when (newState) {
            State.IDLE -> {
                pulsePhase = 0f
                checkProgress = 0f
                invalidate()
            }
            State.SCANNING -> {
                checkProgress = 0f
                scanAnimator = ValueAnimator.ofFloat(0f, 360f).apply {
                    duration = 1400L
                    repeatCount = ValueAnimator.INFINITE
                    interpolator = LinearInterpolator()
                    addUpdateListener { anim ->
                        sweepAngleDeg = anim.animatedValue as Float
                        pulsePhase = (sweepAngleDeg / 360f)
                        invalidate()
                    }
                    start()
                }
            }
            State.CLEAN_OK -> {
                checkProgress = 0f
                checkAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                    duration = 380L
                    interpolator = PathInterpolator(0.23f, 1f, 0.32f, 1f)
                    addUpdateListener { anim ->
                        checkProgress = anim.animatedValue as Float
                        invalidate()
                    }
                    start()
                }
            }
            State.NEEDS_ACTION -> {
                checkProgress = 1f
                invalidate()
            }
        }
    }

    override fun onDetachedFromWindow() {
        stopAnimators()
        super.onDetachedFromWindow()
    }

    private fun stopAnimators() {
        scanAnimator?.cancel()
        scanAnimator = null
        checkAnimator?.cancel()
        checkAnimator = null
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val maxR = min(width, height) * 0.46f
        if (maxR <= 8f) return

        val accentColor = when (currentState) {
            State.NEEDS_ACTION -> Color.parseColor("#F59E0B")
            else -> Color.parseColor("#10B981")
        }
        val brightAccent = when (currentState) {
            State.NEEDS_ACTION -> Color.parseColor("#FBBF24")
            else -> Color.parseColor("#34D399")
        }

        // Anéis concêntricos sutis
        ringPaint.color = withAlpha(accentColor, 55)
        canvas.drawCircle(cx, cy, maxR, ringPaint)
        ringPaint.color = withAlpha(accentColor, 40)
        canvas.drawCircle(cx, cy, maxR * 0.72f, ringPaint)
        ringPaint.color = withAlpha(accentColor, 30)
        canvas.drawCircle(cx, cy, maxR * 0.46f, ringPaint)

        if (currentState == State.SCANNING) {
            if (cachedSweepShader == null || lastRadius != maxR) {
                lastRadius = maxR
                cachedSweepShader = SweepGradient(
                    cx,
                    cy,
                    intArrayOf(
                        Color.TRANSPARENT,
                        Color.TRANSPARENT,
                        withAlpha(Color.parseColor("#06B6D4"), 70),
                        withAlpha(Color.parseColor("#34D399"), 165)
                    ),
                    floatArrayOf(0f, 0.58f, 0.86f, 1f)
                )
            }
            sweepMatrix.setRotate(sweepAngleDeg, cx, cy)
            cachedSweepShader?.setLocalMatrix(sweepMatrix)
            sweepPaint.shader = cachedSweepShader
            canvas.drawCircle(cx, cy, maxR * 0.96f, sweepPaint)

            // Onda pulsante expandindo do centro
            val waveR = maxR * (0.35f + 0.65f * pulsePhase)
            pulsePaint.color = withAlpha(brightAccent, ((1f - pulsePhase) * 160f).toInt().coerceIn(0, 160))
            canvas.drawCircle(cx, cy, waveR, pulsePaint)
        }

        // Escudo central
        val s = maxR * 0.50f
        buildShieldPath(cx, cy, s)
        shieldFillPaint.color = when (currentState) {
            State.CLEAN_OK -> Color.parseColor("#114338")
            State.NEEDS_ACTION -> Color.parseColor("#422D10")
            State.SCANNING -> Color.parseColor("#0E2D36")
            State.IDLE -> Color.parseColor("#11263B")
        }
        shieldStrokePaint.color = brightAccent
        canvas.drawPath(shieldPath, shieldFillPaint)
        canvas.drawPath(shieldPath, shieldStrokePaint)

        when (currentState) {
            State.CLEAN_OK -> {
                checkFullPath.reset()
                checkFullPath.moveTo(cx - s * 0.34f, cy + s * 0.02f)
                checkFullPath.lineTo(cx - s * 0.08f, cy + s * 0.28f)
                checkFullPath.lineTo(cx + s * 0.38f, cy - s * 0.24f)

                checkMeasure.setPath(checkFullPath, false)
                checkPartialPath.reset()
                checkMeasure.getSegment(0f, checkMeasure.length * checkProgress, checkPartialPath, true)
                canvas.drawPath(checkPartialPath, checkPaint)
            }
            State.NEEDS_ACTION -> {
                canvas.drawLine(cx, cy - s * 0.28f, cx, cy + s * 0.12f, alertPaint)
                canvas.drawCircle(cx, cy + s * 0.30f, 3.8f, alertPaint)
            }
            State.IDLE, State.SCANNING -> {
                // Brilho interno sutil de escudo pronto
                checkFullPath.reset()
                checkFullPath.moveTo(cx - s * 0.24f, cy + s * 0.02f)
                checkFullPath.lineTo(cx - s * 0.04f, cy + s * 0.20f)
                checkFullPath.lineTo(cx + s * 0.28f, cy - s * 0.16f)
                checkPaint.alpha = if (currentState == State.SCANNING) 115 else 210
                canvas.drawPath(checkFullPath, checkPaint)
                checkPaint.alpha = 255
            }
        }
    }

    private fun buildShieldPath(cx: Float, cy: Float, s: Float) {
        shieldPath.reset()
        shieldPath.moveTo(cx, cy - s)
        shieldPath.lineTo(cx + s * 0.82f, cy - s * 0.62f)
        shieldPath.lineTo(cx + s * 0.82f, cy + s * 0.08f)
        shieldPath.cubicTo(
            cx + s * 0.82f,
            cy + s * 0.64f,
            cx + s * 0.34f,
            cy + s * 0.96f,
            cx,
            cy + s * 1.12f
        )
        shieldPath.cubicTo(
            cx - s * 0.34f,
            cy + s * 0.96f,
            cx - s * 0.82f,
            cy + s * 0.64f,
            cx - s * 0.82f,
            cy + s * 0.08f
        )
        shieldPath.lineTo(cx - s * 0.82f, cy - s * 0.62f)
        shieldPath.close()
    }

    private fun withAlpha(color: Int, alpha: Int): Int {
        return Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))
    }
}
