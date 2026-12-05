package com.newlauncher.tv.assist

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Path
import android.graphics.Rect
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import kotlin.math.abs

/**
 * Despachante de comandos remotos (`KEY`, `TAP`, `SWIPE`, `INPUT_TEXT`/`TEXT`) via
 * [NewLauncherAccessibilityService] (API 21–35).
 *
 * REGRA P0 DE PRIVACIDADE:
 * - JAMAIS logar o conteúdo de `RemoteInputAction.InputText.text` em Logcat ou `DiagnosticEventLog`!
 */
class RemoteInputDispatcher(
    context: Context
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    fun dispatch(
        action: RemoteInputAction,
        screenWidth: Int,
        screenHeight: Int
    ): Boolean {
        return when (action) {
            is RemoteInputAction.Key -> dispatchKey(action.key)
            is RemoteInputAction.Tap -> dispatchTap(action, screenWidth, screenHeight)
            is RemoteInputAction.Swipe -> dispatchSwipe(action, screenWidth, screenHeight)
            is RemoteInputAction.InputText -> dispatchInputText(action)
        }
    }

    private fun dispatchKey(key: String): Boolean {
        // Controle de volume funciona mesmo sem AccessibilityService
        when (key) {
            "VOLUME_UP" -> return adjustVolume(AudioManager.ADJUST_RAISE)
            "VOLUME_DOWN" -> return adjustVolume(AudioManager.ADJUST_LOWER)
            "VOLUME_MUTE" -> return adjustVolume(AudioManager.ADJUST_TOGGLE_MUTE)
        }

        val service = NewLauncherAccessibilityService.activeInstance.get() ?: return false
        return when (key) {
            "BACK" -> service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
            "HOME" -> service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
            "RECENTS" -> service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS)
            "MENU" -> performMenuOrQuickSettings(service)
            "DPAD_UP" -> moveFocusDirection(service, View.FOCUS_UP)
            "DPAD_DOWN" -> moveFocusDirection(service, View.FOCUS_DOWN)
            "DPAD_LEFT" -> moveFocusDirection(service, View.FOCUS_LEFT)
            "DPAD_RIGHT" -> moveFocusDirection(service, View.FOCUS_RIGHT)
            "DPAD_CENTER", "OK", "ENTER" -> clickFocusedNode(service)
            "DEL" -> deleteLastCharacterInFocusedInput(service)
            else -> false
        }
    }

    private fun adjustVolume(direction: Int): Boolean {
        return runCatching {
            val am = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@runCatching false
            val effectiveDir = if (direction == AudioManager.ADJUST_TOGGLE_MUTE && Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                AudioManager.ADJUST_LOWER
            } else {
                direction
            }
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC, effectiveDir, AudioManager.FLAG_SHOW_UI)
            true
        }.getOrDefault(false)
    }

    private fun performMenuOrQuickSettings(service: AccessibilityService): Boolean {
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        try {
            val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                ?: root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)
            if (focused != null) {
                val ok = focused.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)
                recycleSafely(focused)
                if (ok) return true
            }
        } finally {
            recycleSafely(root)
        }
        return false
    }

    private fun moveFocusDirection(service: AccessibilityService, direction: Int): Boolean {
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        val visited = ArrayList<AccessibilityNodeInfo>(64)
        try {
            val currentFocus = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                ?: root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)

            if (currentFocus != null) {
                val directNext = runCatching { currentFocus.focusSearch(direction) }.getOrNull()
                if (directNext != null && directNext != currentFocus) {
                    val focused = focusNode(directNext)
                    recycleSafely(directNext)
                    recycleSafely(currentFocus)
                    if (focused) return true
                }
            }

            // Fallback geométrico via Rect em TV Boxes / Android TV onde focusSearch retorna null
            collectInteractiveNodes(root, visited, maxNodes = 96)
            val focusables = visited.filter { (it.isFocusable || it.isClickable) && it.isEnabled && it.isVisibleToUser }
            if (focusables.isEmpty()) {
                recycleSafely(currentFocus)
                return false
            }

            if (currentFocus == null) {
                return focusNode(focusables.first())
            }

            val curRect = Rect()
            currentFocus.getBoundsInScreen(curRect)
            val curCx = curRect.exactCenterX()
            val curCy = curRect.exactCenterY()

            var best: AccessibilityNodeInfo? = null
            var bestScore = Float.MAX_VALUE
            val candRect = Rect()
            for (cand in focusables) {
                if (cand == currentFocus) continue
                cand.getBoundsInScreen(candRect)
                if (candRect.isEmpty) continue
                val cx = candRect.exactCenterX()
                val cy = candRect.exactCenterY()
                val dx = cx - curCx
                val dy = cy - curCy
                val matchesDir = when (direction) {
                    View.FOCUS_UP -> dy < -8f
                    View.FOCUS_DOWN -> dy > 8f
                    View.FOCUS_LEFT -> dx < -8f
                    View.FOCUS_RIGHT -> dx > 8f
                    else -> false
                }
                if (!matchesDir) continue
                val primary = if (direction == View.FOCUS_UP || direction == View.FOCUS_DOWN) abs(dy) else abs(dx)
                val secondary = if (direction == View.FOCUS_UP || direction == View.FOCUS_DOWN) abs(dx) else abs(dy)
                val score = primary + (secondary * 2.2f)
                if (score < bestScore) {
                    bestScore = score
                    best = cand
                }
            }

            recycleSafely(currentFocus)
            if (best != null) {
                return focusNode(best)
            }

            // Se chegou na borda de lista rolável, tenta scroll
            val scrollable = visited.firstOrNull { it.isScrollable }
            if (scrollable != null) {
                val scrollAction = if (direction == View.FOCUS_DOWN || direction == View.FOCUS_RIGHT) {
                    AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                } else {
                    AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                }
                return runCatching { scrollable.performAction(scrollAction) }.getOrDefault(false)
            }
            return false
        } finally {
            recycleAllSafely(root, visited)
        }
    }

    private fun clickFocusedNode(service: AccessibilityService): Boolean {
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        try {
            val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                ?: root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)
                ?: return false
            try {
                if (focused.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    val rect = Rect()
                    focused.getBoundsInScreen(rect)
                    if (!rect.isEmpty) {
                        return dispatchGestureStroke(
                            service = service,
                            x1 = rect.exactCenterX(),
                            y1 = rect.exactCenterY(),
                            x2 = rect.exactCenterX(),
                            y2 = rect.exactCenterY(),
                            durationMs = 60L
                        )
                    }
                }
                return false
            } finally {
                recycleSafely(focused)
            }
        } finally {
            recycleSafely(root)
        }
    }

    private fun dispatchTap(action: RemoteInputAction.Tap, screenW: Int, screenH: Int): Boolean {
        val service = NewLauncherAccessibilityService.activeInstance.get() ?: return false
        val w = screenW.coerceAtLeast(1)
        val h = screenH.coerceAtLeast(1)
        val px = (action.xNorm * w).coerceIn(1f, (w - 1).toFloat())
        val py = (action.yNorm * h).coerceIn(1f, (h - 1).toFloat())

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            return dispatchGestureStroke(service, px, py, px, py, action.durationMs.coerceIn(40L, 800L))
        }

        // Fallback API 21–23: hit-test no menor nó clicável contendo (px, py)
        return clickSmallestNodeAt(service, px.toInt(), py.toInt())
    }

    private fun dispatchSwipe(action: RemoteInputAction.Swipe, screenW: Int, screenH: Int): Boolean {
        val service = NewLauncherAccessibilityService.activeInstance.get() ?: return false
        val w = screenW.coerceAtLeast(1)
        val h = screenH.coerceAtLeast(1)
        val x1 = (action.x1Norm * w).coerceIn(1f, (w - 1).toFloat())
        val y1 = (action.y1Norm * h).coerceIn(1f, (h - 1).toFloat())
        val x2 = (action.x2Norm * w).coerceIn(1f, (w - 1).toFloat())
        val y2 = (action.y2Norm * h).coerceIn(1f, (h - 1).toFloat())

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            return dispatchGestureStroke(service, x1, y1, x2, y2, action.durationMs.coerceIn(100L, 1_000L))
        }

        // Fallback API 21–23: scroll no primeiro container rolável
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        val visited = ArrayList<AccessibilityNodeInfo>(48)
        try {
            collectInteractiveNodes(root, visited, maxNodes = 64)
            val scrollable = visited.firstOrNull { it.isScrollable } ?: return false
            val forward = (y2 < y1) || (x2 < x1)
            return scrollable.performAction(
                if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            )
        } finally {
            recycleAllSafely(root, visited)
        }
    }

    private fun dispatchInputText(action: RemoteInputAction.InputText): Boolean {
        val service = NewLauncherAccessibilityService.activeInstance.get() ?: return false
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        val visited = ArrayList<AccessibilityNodeInfo>(64)
        var target: AccessibilityNodeInfo? = null
        var ownedTarget = false
        try {
            val focusedInput = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            if (focusedInput != null && isEditableInput(focusedInput)) {
                target = focusedInput
                ownedTarget = true
            } else {
                recycleSafely(focusedInput)
                collectInteractiveNodes(root, visited, maxNodes = 80)
                target = visited.firstOrNull { isEditableInput(it) && it.isVisibleToUser && it.isEnabled }
            }

            val editNode = target ?: return false
            focusNode(editNode)

            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, action.text)
            }
            var applied = runCatching { editNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) }.getOrDefault(false)

            // Fallback Clipboard + ACTION_PASTE limpando clipboard em 3s (JAMAIS logar texto!)
            if (!applied) {
                applied = pasteViaTemporaryClipboard(editNode, action.text)
            }

            if (applied && action.submit) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    runCatching {
                        editNode.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
                    }
                }
            }
            return applied
        } finally {
            if (ownedTarget) recycleSafely(target)
            recycleAllSafely(root, visited)
        }
    }

    private fun deleteLastCharacterInFocusedInput(service: AccessibilityService): Boolean {
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        try {
            val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
            try {
                if (!isEditableInput(focused)) return false
                val current = focused.text?.toString().orEmpty()
                if (current.isEmpty()) return true
                val next = current.dropLast(1)
                val args = Bundle().apply {
                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next)
                }
                return focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            } finally {
                recycleSafely(focused)
            }
        } finally {
            recycleSafely(root)
        }
    }

    private fun pasteViaTemporaryClipboard(node: AccessibilityNodeInfo, secretText: String): Boolean {
        val cm = appContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
        var pasted = false
        val latch = java.util.concurrent.CountDownLatch(1)
        mainHandler.post {
            runCatching {
                cm.setPrimaryClip(ClipData.newPlainText("input", secretText))
                pasted = node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
            }
            latch.countDown()
        }
        runCatching { latch.await(800L, java.util.concurrent.TimeUnit.MILLISECONDS) }
        // Limpa a área de transferência após 3 segundos para proteger senhas digitadas remotamente
        mainHandler.postDelayed({
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    cm.clearPrimaryClip()
                } else {
                    cm.setPrimaryClip(ClipData.newPlainText("", ""))
                }
            }
        }, 3_000L)
        return pasted
    }

    private fun dispatchGestureStroke(
        service: AccessibilityService,
        x1: Float,
        y1: Float,
        x2: Float,
        y2: Float,
        durationMs: Long
    ): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        return runCatching {
            val path = Path().apply {
                moveTo(x1, y1)
                if (x2 != x1 || y2 != y1) lineTo(x2, y2)
            }
            val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(30L, 1_000L))
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            service.dispatchGesture(gesture, null, null)
        }.getOrDefault(false)
    }

    private fun clickSmallestNodeAt(service: AccessibilityService, x: Int, y: Int): Boolean {
        val root = runCatching { service.rootInActiveWindow }.getOrNull() ?: return false
        val visited = ArrayList<AccessibilityNodeInfo>(80)
        try {
            collectInteractiveNodes(root, visited, maxNodes = 96)
            var best: AccessibilityNodeInfo? = null
            var bestArea = Long.MAX_VALUE
            val rect = Rect()
            for (n in visited) {
                if (!n.isClickable || !n.isEnabled || !n.isVisibleToUser) continue
                n.getBoundsInScreen(rect)
                if (rect.contains(x, y)) {
                    val area = rect.width().toLong() * rect.height().toLong()
                    if (area in 1L until bestArea) {
                        bestArea = area
                        best = n
                    }
                }
            }
            return best?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        } finally {
            recycleAllSafely(root, visited)
        }
    }

    private fun focusNode(node: AccessibilityNodeInfo): Boolean {
        return runCatching {
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS) ||
                node.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS)
        }.getOrDefault(false)
    }

    private fun isEditableInput(node: AccessibilityNodeInfo): Boolean {
        if (node.isEditable) return true
        val cls = node.className?.toString().orEmpty()
        return cls.contains("EditText", ignoreCase = true)
    }

    private fun collectInteractiveNodes(
        root: AccessibilityNodeInfo,
        out: MutableList<AccessibilityNodeInfo>,
        maxNodes: Int
    ) {
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.addLast(root)
        while (queue.isNotEmpty() && out.size < maxNodes) {
            val n = queue.removeFirst()
            out.add(n)
            val count = runCatching { n.childCount }.getOrDefault(0).coerceAtMost(24)
            for (i in 0 until count) {
                val c = runCatching { n.getChild(i) }.getOrNull() ?: continue
                queue.addLast(c)
            }
        }
    }

    private fun recycleSafely(node: AccessibilityNodeInfo?) {
        if (node == null || Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
        @Suppress("DEPRECATION")
        runCatching { node.recycle() }
    }

    private fun recycleAllSafely(root: AccessibilityNodeInfo, visited: List<AccessibilityNodeInfo>) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
        val seen = HashSet<Int>(visited.size + 1)
        for (n in visited) {
            if (seen.add(System.identityHashCode(n))) {
                @Suppress("DEPRECATION")
                runCatching { n.recycle() }
            }
        }
        if (seen.add(System.identityHashCode(root))) {
            @Suppress("DEPRECATION")
            runCatching { root.recycle() }
        }
    }
}
