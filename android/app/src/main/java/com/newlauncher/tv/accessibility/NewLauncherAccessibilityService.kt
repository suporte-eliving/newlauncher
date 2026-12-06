package com.newlauncher.tv.accessibility

import android.accessibilityservice.AccessibilityService
import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.newlauncher.tv.NewLauncherActivity
import com.newlauncher.tv.shield.QuarantineAction
import com.newlauncher.tv.shield.TvAppSelfHealWatchdog
import com.newlauncher.tv.system.NewLauncherAppRuntime
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Serviço de Acessibilidade Seguro do NewLauncher TV v5.0.0 (API 21–35).
 *
 * RESPONSABILIDADES E GARANTIAS P0:
 * 1. Fora de uma tarefa explícita ativa com timeout no [AccessibilityAutomationController], NUNCA clica em nada.
 * 2. Nunca auto-clica em diálogos de consentimento de `MediaProjection` nem em "Limpar dados"/"Clear storage".
 * 3. Executa Quarentena Ativa & Anti-Popup em `TYPE_WINDOW_STATE_CHANGED` preservando 100% dos pacotes P0.
 * 4. Detecta diálogos de crash do app de TV para acionar auto-cura SOMENTE de cache.
 * 5. Serve como executor seguro para [com.newlauncher.tv.assist.RemoteInputDispatcher] e overlay
 *    `TYPE_ACCESSIBILITY_OVERLAY` (API 22+) durante sessões consentidas de Acesso Remoto Visual.
 */
class NewLauncherAccessibilityService : AccessibilityService() {

    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        isConnected.set(true)
        activeInstance.set(this)
        Log.i(TAG, "NewLauncherAccessibilityService conectado (API ${Build.VERSION.SDK_INT}).")
        runCatching {
            NewLauncherAppRuntime.getInstance(applicationContext).onAccessibilityServiceConnected()
        }
    }

    override fun onInterrupt() {
        // Sem áudio/TTS para interromper
    }

    override fun onUnbind(intent: Intent?): Boolean {
        isConnected.set(false)
        activeInstance.compareAndSet(this, null)
        Log.i(TAG, "NewLauncherAccessibilityService desconectado.")
        runCatching {
            NewLauncherAppRuntime.getInstance(applicationContext).onAccessibilityServiceDisconnected()
        }
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        isConnected.set(false)
        activeInstance.compareAndSet(this, null)
        mainHandler.removeCallbacksAndMessages(null)
        runCatching {
            NewLauncherAppRuntime.getInstance(applicationContext).onAccessibilityServiceDisconnected()
        }
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val eventType = event.eventType
        if (eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
        ) {
            return
        }

        val runtime = runCatching { NewLauncherAppRuntime.getInstance(applicationContext) }.getOrNull() ?: return
        val windowPkg = event.packageName?.toString()?.trim().orEmpty()
        val windowCls = event.className?.toString()?.trim().orEmpty()

        // 1. Quarentena Ativa & Anti-Popup (somente em troca de janela)
        if (eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && windowPkg.isNotEmpty()) {
            handleQuarantineOnWindowChanged(runtime, windowPkg)
        }

        // 2. Detecção de diálogo de crash do Android ("parou" / "keeps stopping") para Auto-Cura (SOMENTE cache!)
        if (eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            (windowPkg == "android" || windowPkg == "com.android.systemui")
        ) {
            inspectPotentialCrashDialog(runtime, windowPkg, event)
        }

        // 3. Fila de Automação Segura com Timeout (zero ação fora de tarefa explícita ativa)
        val controller = runtime.accessibilityController
        if (!controller.hasActiveTask()) return

        val root = runCatching { rootInActiveWindow }.getOrNull() ?: return
        val collectedNodes = ArrayList<AccessibilityNodeInfo>(64)
        val candidates = ArrayList<NodeCandidate>(64)
        try {
            flattenNodesBounded(root, collectedNodes, candidates, maxNodes = MAX_TRAVERSE_NODES)
            val effectivePkg = windowPkg.ifEmpty { root.packageName?.toString()?.trim().orEmpty() }
            val decision = controller.evaluateScreen(
                windowPackage = effectivePkg,
                windowClassName = windowCls,
                nodes = candidates,
                nowMs = runtime.syncedClock.nowEpochMs()
            )
            when (decision.action) {
                AutomationActionType.CLICK_NODE -> {
                    val targetNode = collectedNodes.getOrNull(decision.targetNodeIndex)
                    if (targetNode != null) {
                        val clicked = clickNodeOrParentSafely(targetNode)
                        if (clicked) {
                            runtime.eventLog.info(
                                "ACCESSIBILITY",
                                "AUTO_CLICK",
                                "${decision.reason} pkg=$effectivePkg"
                            )
                            if (decision.reason == "CLICK_CLEAR_CACHE_ONLY") {
                                // Após limpar cache, devolve à tela anterior de forma limpa
                                mainHandler.postDelayed({
                                    runCatching { performGlobalAction(GLOBAL_ACTION_BACK) }
                                    runtime.onAutomatedClearCacheFinished()
                                }, 450L)
                            }
                        }
                    }
                }
                AutomationActionType.GLOBAL_BACK -> {
                    runCatching { performGlobalAction(GLOBAL_ACTION_BACK) }
                }
                AutomationActionType.TASK_COMPLETED -> {
                    runtime.eventLog.info("ACCESSIBILITY", "TASK_DONE", decision.reason)
                }
                AutomationActionType.TASK_TIMED_OUT -> {
                    runtime.eventLog.warn("ACCESSIBILITY", "TASK_TIMEOUT", decision.reason)
                }
                AutomationActionType.NO_OP -> Unit
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Falha segura ao avaliar árvore de acessibilidade: ${t.message}")
        } finally {
            recycleNodesSafely(root, collectedNodes)
        }
    }

    private fun handleQuarantineOnWindowChanged(runtime: NewLauncherAppRuntime, foregroundPkg: String) {
        val store = runtime.store
        if (!store.isQuarantineEnabled()) return

        val decision = runtime.quarantinePolicy.evaluateForegroundPackage(
            packageName = foregroundPkg,
            quarantineEnabled = true,
            quarantinedPackages = store.getQuarantinedPackages().toSet(),
            autoBlockKnownRisk = store.isQuarantineAutoKnownRisk(),
            authorizedTvPackages = runtime.getProtectedTvPackagesSnapshot(),
            installedImePackages = runtime.getInstalledImePackagesSnapshot(),
            defaultLauncherPackage = applicationContext.packageName,
            activeAutomationTargetPackage = runtime.accessibilityController.getActiveTargetPackage(),
            cleanerPolicy = runtime.cleanerEngine.getCurrentPolicy(),
            nowMs = runtime.syncedClock.nowEpochMs()
        )
        if (decision.action == QuarantineAction.ALLOW) return

        val totalBlocks = store.incrementQuarantineBlocksCount()
        runtime.eventLog.warn(
            "SHIELD",
            "QUARANTINE_BLOCKED",
            "pkg=$foregroundPkg source=${decision.source} action=${decision.action.name} count=$totalBlocks"
        )

        runtime.telemetryExecutor.execute {
            runCatching {
                val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                am?.killBackgroundProcesses(foregroundPkg)
            }
        }

        if (decision.action == QuarantineAction.BLOCK_HOME_AND_KILL) {
            runCatching { performGlobalAction(GLOBAL_ACTION_HOME) }
            returnToSafeForegroundApp(runtime)
        } else {
            runCatching { performGlobalAction(GLOBAL_ACTION_BACK) }
            mainHandler.postDelayed({
                val stillForeground = runCatching { rootInActiveWindow?.packageName?.toString()?.trim() }.getOrNull()
                if (stillForeground != null && stillForeground.equals(foregroundPkg, ignoreCase = true)) {
                    runCatching { performGlobalAction(GLOBAL_ACTION_HOME) }
                    returnToSafeForegroundApp(runtime)
                }
            }, 350L)
        }
    }

    private fun returnToSafeForegroundApp(runtime: NewLauncherAppRuntime) {
        val activeTv = runtime.engine.snapshotFlow.value.activeTvPackage
        if (!activeTv.isNullOrBlank() && runtime.appsRepo.isPackageInstalled(activeTv)) {
            if (runtime.appsRepo.launchPackage(activeTv)) return
        }
        runCatching {
            val home = Intent(applicationContext, NewLauncherActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(home)
        }
    }

    private fun inspectPotentialCrashDialog(
        runtime: NewLauncherAppRuntime,
        windowPkg: String,
        event: AccessibilityEvent
    ) {
        val texts = mutableListOf<String>()
        event.text?.forEach { cs ->
            val n = AccessibilityAutomationController.normalizeText(cs?.toString())
            if (n.isNotEmpty()) texts.add(n)
        }
        if (texts.isEmpty()) {
            val root = runCatching { rootInActiveWindow }.getOrNull() ?: return
            val visited = ArrayList<AccessibilityNodeInfo>(24)
            val candidates = ArrayList<NodeCandidate>(24)
            try {
                flattenNodesBounded(root, visited, candidates, maxNodes = 24)
                for (c in candidates) {
                    val t = AccessibilityAutomationController.normalizedNodeText(c)
                    if (t.isNotEmpty()) texts.add(t)
                }
            } finally {
                recycleNodesSafely(root, visited)
            }
        }
        if (TvAppSelfHealWatchdog.isSystemCrashDialogText(windowPkg, texts)) {
            val tvPkg = runtime.profileFlow.value.tvAppPackage.trim()
            if (tvPkg.isNotEmpty()) {
                runtime.onTvAppCrashDialogDetectedByAccessibility(tvPkg)
            }
        }
    }

    private fun flattenNodesBounded(
        root: AccessibilityNodeInfo,
        outNodes: MutableList<AccessibilityNodeInfo>,
        outCandidates: MutableList<NodeCandidate>,
        maxNodes: Int
    ) {
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        stack.addLast(root)
        while (stack.isNotEmpty() && outNodes.size < maxNodes) {
            val node = stack.removeFirst()
            val idx = outNodes.size
            outNodes.add(node)
            outCandidates.add(
                NodeCandidate(
                    index = idx,
                    viewId = runCatching { node.viewIdResourceName }.getOrNull(),
                    text = runCatching { node.text?.toString() }.getOrNull(),
                    contentDescription = runCatching { node.contentDescription?.toString() }.getOrNull(),
                    clickable = runCatching { node.isClickable }.getOrDefault(false),
                    enabled = runCatching { node.isEnabled }.getOrDefault(true)
                )
            )
            val count = runCatching { node.childCount }.getOrDefault(0).coerceAtMost(32)
            for (i in 0 until count) {
                val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
                stack.addLast(child)
            }
        }
    }

    private fun clickNodeOrParentSafely(node: AccessibilityNodeInfo): Boolean {
        if (node.isClickable && node.isEnabled) {
            if (runCatching { node.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)) {
                return true
            }
        }
        var currentParent: AccessibilityNodeInfo? = runCatching { node.parent }.getOrNull()
        var hops = 0
        while (currentParent != null && hops < 3) {
            val parentToTest = currentParent
            val nextParent = runCatching { parentToTest.parent }.getOrNull()
            val clicked = parentToTest.isClickable && parentToTest.isEnabled &&
                runCatching { parentToTest.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                @Suppress("DEPRECATION")
                runCatching { parentToTest.recycle() }
            }
            if (clicked) {
                if (nextParent != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    @Suppress("DEPRECATION")
                    runCatching { nextParent.recycle() }
                }
                return true
            }
            currentParent = nextParent
            hops++
        }
        if (currentParent != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            @Suppress("DEPRECATION")
            runCatching { currentParent.recycle() }
        }
        return false
    }

    private fun recycleNodesSafely(root: AccessibilityNodeInfo, collected: List<AccessibilityNodeInfo>) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
        val seen = HashSet<Int>(collected.size + 1)
        for (n in collected) {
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

    companion object {
        private const val TAG = "NewLauncherAccSvc"
        private const val MAX_TRAVERSE_NODES = 120

        val isConnected = AtomicBoolean(false)
        val activeInstance = AtomicReference<NewLauncherAccessibilityService?>(null)

        fun isAccessibilityServiceEnabled(context: Context): Boolean {
            if (isConnected.get()) return true
            return runCatching {
                val cr = context.applicationContext.contentResolver
                val enabledInt = Settings.Secure.getInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 0)
                if (enabledInt != 1) return@runCatching false
                val enabledServices = Settings.Secure.getString(
                    cr,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                ).orEmpty()
                if (enabledServices.isBlank()) return@runCatching false
                val pkg = context.applicationContext.packageName
                val shortName = "$pkg/.accessibility.NewLauncherAccessibilityService"
                val fullName = ComponentName(context.applicationContext, NewLauncherAccessibilityService::class.java)
                    .flattenToString()
                enabledServices.split(':').any { entry ->
                    val cleaned = entry.trim()
                    cleaned.equals(shortName, ignoreCase = true) ||
                        cleaned.equals(fullName, ignoreCase = true) ||
                        cleaned.contains("NewLauncherAccessibilityService", ignoreCase = true) &&
                        cleaned.startsWith("$pkg/", ignoreCase = true)
                }
            }.getOrDefault(false)
        }

        fun isAccessibilitySettingsAvailable(context: Context): Boolean {
            return runCatching {
                val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                intent.resolveActivity(context.packageManager) != null
            }.getOrDefault(false)
        }

        fun openAccessibilitySettings(context: Context): Boolean {
            val actions = listOf(Settings.ACTION_ACCESSIBILITY_SETTINGS, Settings.ACTION_SETTINGS)
            for (action in actions) {
                val ok = runCatching {
                    val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (intent.resolveActivity(context.packageManager) != null) {
                        context.startActivity(intent)
                        true
                    } else {
                        false
                    }
                }.getOrDefault(false)
                if (ok) return true
            }
            return false
        }

        fun openAppDetailsSettings(context: Context, packageName: String = context.packageName): Boolean {
            return runCatching {
                val intent = Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:$packageName")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                true
            }.getOrDefault(false)
        }
    }
}
