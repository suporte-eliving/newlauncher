package com.newlauncher.tv.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Outline
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.StateListDrawable
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import com.newlauncher.tv.core.WhiteLabelConfigParser
import kotlin.math.roundToInt

/**
 * Funções puras de paleta Cinema 4K & Obsidian Glass (sem dependência de `android.graphics.Color`,
 * 100% testáveis em JVM JUnit).
 */
object CinemaFocusColors {

    const val DEFAULT_ACCENT_ARGB: Int = 0xFF34D399.toInt()
    const val DEFAULT_PRIMARY_ARGB: Int = 0xFF10B981.toInt()
    const val GLASS_BORDER_12_ARGB: Int = 0x1FFFFFFF
    const val GLASS_BORDER_14_ARGB: Int = 0x24FFFFFF
    const val GLASS_SURFACE_ARGB: Int = 0xCC0C1322.toInt()
    const val GLASS_SURFACE_FOCUSED_ARGB: Int = 0xE616243D.toInt()
    const val GLASS_PILL_ARGB: Int = 0xB80C1322.toInt()
    const val GLASS_PILL_FOCUSED_ARGB: Int = 0xE0182942.toInt()
    const val CLEANER_SURFACE_ARGB: Int = 0xCC0D232A.toInt()
    const val CLEANER_FOCUSED_ARGB: Int = 0xE612383D.toInt()

    /**
     * Converte `#RRGGBB` ou `#AARRGGBB` validado para inteiro ARGB, ou `null` se inválido.
     */
    fun parseHexArgb(hex: String?): Int? {
        val cleaned = hex?.trim().orEmpty()
        if (!WhiteLabelConfigParser.isSafeColorHex(cleaned)) return null
        val raw = cleaned.removePrefix("#")
        return when (raw.length) {
            6 -> {
                val rgb = raw.toLongOrNull(16) ?: return null
                (0xFF000000L or rgb).toInt()
            }
            8 -> raw.toLongOrNull(16)?.toInt()
            else -> null
        }
    }

    /**
     * Calcula luminância relativa simples (0.0 .. 1.0) a partir de um inteiro ARGB.
     */
    fun relativeLuminance(argb: Int): Double {
        val r = ((argb ushr 16) and 0xFF) / 255.0
        val g = ((argb ushr 8) and 0xFF) / 255.0
        val b = (argb and 0xFF) / 255.0
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    /**
     * Mistura dois canais RGB (`ratio = 0f` retorna `baseArgb`, `ratio = 1f` retorna `targetArgb`),
     * preservando o canal alpha de `baseArgb`.
     */
    fun blendRgb(baseArgb: Int, targetArgb: Int, ratio: Float): Int {
        val t = ratio.coerceIn(0f, 1f)
        val a = (baseArgb ushr 24) and 0xFF
        val br = (baseArgb ushr 16) and 0xFF
        val bg = (baseArgb ushr 8) and 0xFF
        val bb = baseArgb and 0xFF

        val tr = (targetArgb ushr 16) and 0xFF
        val tg = (targetArgb ushr 8) and 0xFF
        val tb = targetArgb and 0xFF

        val r = (br + (tr - br) * t).roundToInt().coerceIn(0, 255)
        val g = (bg + (tg - bg) * t).roundToInt().coerceIn(0, 255)
        val b = (bb + (tb - bb) * t).roundToInt().coerceIn(0, 255)
        return (a shl 24) or (r shl 16) or (g shl 8) or b
    }

    /**
     * Substitui o canal alpha de uma cor ARGB (`0..255`).
     */
    fun withAlpha(argb: Int, alpha: Int): Int {
        val clamped = alpha.coerceIn(0, 255)
        return (clamped shl 24) or (argb and 0x00FFFFFF)
    }

    /**
     * Resolve a cor luminosa do anel de foco D-Pad respeitando `accentColor` e `primaryColor`
     * do perfil do revendedor. Caso a cor escolhida seja muito escura para telas TV Obsidian,
     * eleva a luminosidade suavemente preservando o matiz para garantir foco inequívoco.
     */
    fun resolveFocusAccentArgb(
        primaryColorHex: String?,
        accentColorHex: String?,
        fallbackArgb: Int = DEFAULT_ACCENT_ARGB
    ): Int {
        val parsedAccent = parseHexArgb(accentColorHex)
        val parsedPrimary = parseHexArgb(primaryColorHex)
        val chosen = parsedAccent ?: parsedPrimary ?: fallbackArgb
        val opaque = withAlpha(chosen, 255)
        val lum = relativeLuminance(opaque)
        return when {
            lum < 0.20 -> blendRgb(opaque, 0xFFFFFFFF.toInt(), 0.45f)
            lum < 0.32 -> blendRgb(opaque, 0xFFFFFFFF.toInt(), 0.25f)
            else -> opaque
        }
    }

    /**
     * Resolve a cor primária do botão CTA do revendedor com fallback seguro.
     */
    fun resolvePrimaryArgb(
        primaryColorHex: String?,
        fallbackArgb: Int = DEFAULT_PRIMARY_ARGB
    ): Int {
        return withAlpha(parseHexArgb(primaryColorHex) ?: fallbackArgb, 255)
    }
}

/**
 * Micro-interações nativas 60 FPS para Android TV (Cinema 4K & Obsidian Glass):
 * - Escala suave `1.035f` + elevação sutil em `180ms` (`DecelerateInterpolator`).
 * - Anel luminoso dinâmico na cor de destaque do revendedor (`primaryColor` / `accentColor`),
 *   renderizado somente com `GradientDrawable` e `LayerDrawable` leves na GPU (zero RenderEffect/blur).
 * - Compatível com Android 7.1+ (minSdk 21) e TV Box MXQ / Amlogic / Rockchip 1GB–2GB RAM.
 */
object FocusHelper {

    const val DEFAULT_FOCUSED_SCALE: Float = 1.035f
    const val FOCUS_DURATION_MS: Long = 180L

    private val FOCUS_INTERPOLATOR = DecelerateInterpolator()
    private val PULSE_INTERPOLATOR = AccelerateDecelerateInterpolator()

    fun dpToPx(context: Context, dp: Float): Int {
        return (dp * context.resources.displayMetrics.density).roundToInt().coerceAtLeast(1)
    }

    fun applyRoundedClip(view: View, radiusPx: Float) {
        view.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) {
                outline.setRoundRect(0, 0, v.width, v.height, radiusPx)
            }
        }
        view.clipToOutline = true
    }

    fun attachFocusScale(
        view: View,
        focusedScale: Float = DEFAULT_FOCUSED_SCALE,
        focusedElevationPx: Float = 16f
    ) {
        view.setTag(TAG_FOCUSED_SCALE, focusedScale)
        view.setOnFocusChangeListener { v, hasFocus ->
            val targetScale = if (hasFocus) focusedScale else 1.0f
            val targetElevation = if (hasFocus) focusedElevationPx else 0f
            v.animate().cancel()
            v.animate()
                .scaleX(targetScale)
                .scaleY(targetScale)
                .setDuration(FOCUS_DURATION_MS)
                .setInterpolator(FOCUS_INTERPOLATOR)
                .start()
            v.elevation = targetElevation
        }
    }

    /**
     * Feedback tátil visual rápido ao pressionar OK no controle ou clicar com mouse (`scale 0.97` em 100ms).
     */
    fun attachPressFeedback(view: View) {
        fun animateDown(v: View) {
            v.animate().cancel()
            v.animate()
                .scaleX(0.97f)
                .scaleY(0.97f)
                .setDuration(100L)
                .setInterpolator(FOCUS_INTERPOLATOR)
                .start()
        }

        fun animateUp(v: View) {
            val focusedScale = (v.getTag(TAG_FOCUSED_SCALE) as? Float) ?: DEFAULT_FOCUSED_SCALE
            val target = if (v.isFocused) focusedScale else 1.0f
            v.animate().cancel()
            v.animate()
                .scaleX(target)
                .scaleY(target)
                .setDuration(140L)
                .setInterpolator(FOCUS_INTERPOLATOR)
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
     * Entrada elegante de modais Obsidian Glass (`scale 0.96 -> 1.0`, `alpha 0 -> 1` em `200ms`).
     */
    fun animateDialogEnter(rootView: View) {
        rootView.scaleX = 0.96f
        rootView.scaleY = 0.96f
        rootView.alpha = 0f
        rootView.animate()
            .scaleX(1.0f)
            .scaleY(1.0f)
            .alpha(1.0f)
            .setDuration(200L)
            .setInterpolator(FOCUS_INTERPOLATOR)
            .start()
    }

    /**
     * Cria `StateListDrawable` de foreground para os cartões principais (Hero 62% e Lateral 38%):
     * - Sem foco: borda ultrafina translúcida (`1dp` branco 14% opacidade).
     * - Com foco: halo luminoso duplo na cor do revendedor + brilho interno sutil.
     */
    fun buildCinemaCardForeground(
        context: Context,
        cornerRadiusPx: Float,
        accentArgb: Int
    ): StateListDrawable {
        val unfocusedStrokePx = dpToPx(context, 1f)
        val hoverStrokePx = dpToPx(context, 2f)
        val innerRingPx = dpToPx(context, 3f)
        val outerGlowPx = dpToPx(context, 5.5f)
        val insetPx = dpToPx(context, 1f)

        fun buildFocusedLayer(tintAlpha: Int): Drawable {
            val outerGlow = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = cornerRadiusPx
                setColor(0x00000000)
                setStroke(outerGlowPx, CinemaFocusColors.withAlpha(accentArgb, 115))
            }
            val crispRing = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = (cornerRadiusPx - insetPx).coerceAtLeast(4f)
                setColor(CinemaFocusColors.withAlpha(accentArgb, tintAlpha))
                setStroke(innerRingPx, CinemaFocusColors.withAlpha(accentArgb, 255))
            }
            return LayerDrawable(arrayOf(outerGlow, crispRing)).apply {
                setLayerInset(1, insetPx, insetPx, insetPx, insetPx)
            }
        }

        val hovered = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(CinemaFocusColors.withAlpha(accentArgb, 16))
            setStroke(hoverStrokePx, CinemaFocusColors.withAlpha(accentArgb, 200))
        }

        val normal = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(0x00000000)
            setStroke(unfocusedStrokePx, CinemaFocusColors.GLASS_BORDER_14_ARGB)
        }

        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), buildFocusedLayer(tintAlpha = 34))
            addState(intArrayOf(android.R.attr.state_focused), buildFocusedLayer(tintAlpha = 20))
            addState(intArrayOf(android.R.attr.state_hovered), hovered)
            addState(IntArray(0), normal)
        }
    }

    /**
     * Cria `StateListDrawable` Obsidian Glass para cards do Glass App Dock (`16dp`) e pílulas
     * utilitárias inferiores (`999dp`), com anel luminoso na cor do revendedor ao focar.
     */
    fun buildGlassSurfaceSelector(
        context: Context,
        cornerRadiusPx: Float,
        accentArgb: Int,
        baseFillArgb: Int = CinemaFocusColors.GLASS_SURFACE_ARGB,
        focusedFillArgb: Int = CinemaFocusColors.GLASS_SURFACE_FOCUSED_ARGB,
        unfocusedBorderArgb: Int = CinemaFocusColors.GLASS_BORDER_12_ARGB,
        focusStrokeDp: Float = 2.8f
    ): StateListDrawable {
        val unfocusedStrokePx = dpToPx(context, 1f)
        val hoverStrokePx = dpToPx(context, 2f)
        val focusStrokePx = dpToPx(context, focusStrokeDp)

        val tintedFocusBg = CinemaFocusColors.blendRgb(focusedFillArgb, accentArgb, 0.14f)
        val tintedPressBg = CinemaFocusColors.blendRgb(focusedFillArgb, accentArgb, 0.22f)

        val pressed = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(tintedPressBg)
            setStroke(focusStrokePx, CinemaFocusColors.withAlpha(accentArgb, 255))
        }
        val focused = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(tintedFocusBg)
            setStroke(focusStrokePx, CinemaFocusColors.withAlpha(accentArgb, 255))
        }
        val hovered = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(tintedFocusBg)
            setStroke(hoverStrokePx, CinemaFocusColors.withAlpha(accentArgb, 190))
        }
        val normal = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(baseFillArgb)
            setStroke(unfocusedStrokePx, unfocusedBorderArgb)
        }

        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressed)
            addState(intArrayOf(android.R.attr.state_focused), focused)
            addState(intArrayOf(android.R.attr.state_hovered), hovered)
            addState(IntArray(0), normal)
        }
    }

    /**
     * Cria botão CTA pílula luminoso na cor primária do revendedor com brilho superior sutil.
     */
    fun buildPrimaryCtaPill(
        context: Context,
        primaryArgb: Int,
        accentArgb: Int
    ): GradientDrawable {
        val highlightTop = CinemaFocusColors.blendRgb(primaryArgb, 0xFFFFFFFF.toInt(), 0.16f)
        val luminousRim = CinemaFocusColors.withAlpha(
            CinemaFocusColors.blendRgb(accentArgb, 0xFFFFFFFF.toInt(), 0.45f),
            155
        )
        return GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(highlightTop, primaryArgb)
        ).apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dpToPx(context, 999f).toFloat()
            setStroke(dpToPx(context, 1.5f), luminousRim)
        }
    }

    /**
     * Cria cápsula translúcida colorida por categoria para ícones do Glass App Dock.
     */
    fun buildIconCapsule(
        context: Context,
        tintColorArgb: Int,
        cornerRadiusPx: Float
    ): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusPx
            setColor(CinemaFocusColors.withAlpha(tintColorArgb, 46))
            setStroke(dpToPx(context, 1f), CinemaFocusColors.withAlpha(tintColorArgb, 105))
        }
    }

    /**
     * Cria pílula indicadora ativa do carrossel lateral na cor de destaque do revendedor.
     */
    fun buildCarouselActivePill(context: Context, accentArgb: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dpToPx(context, 999f).toFloat()
            setColor(CinemaFocusColors.withAlpha(accentArgb, 255))
        }
    }

    /**
     * Cria animação alpha discreta para o ponto de status conectado no Top HUD.
     * Deve ser ativada APENAS quando conectado (`ClientStatusTone.OK`) e encerrada fora de foco/tela.
     */
    fun createConnectedDotPulseAnimator(dotView: View): ObjectAnimator {
        return ObjectAnimator.ofFloat(dotView, View.ALPHA, 1.0f, 0.35f).apply {
            duration = 1350L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = PULSE_INTERPOLATOR
        }
    }

    private const val TAG_FOCUSED_SCALE = 0x5F0C0001
}
