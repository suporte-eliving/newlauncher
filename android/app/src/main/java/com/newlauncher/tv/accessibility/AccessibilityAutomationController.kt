package com.newlauncher.tv.accessibility

import java.text.Normalizer
import java.util.ArrayDeque
import java.util.Locale

enum class AutomationTaskType(val defaultTimeoutMs: Long) {
    UNINSTALL_PACKAGE(30_000L),
    DISABLE_OR_FORCE_STOP_SYSTEM_APP(30_000L),
    CLEAR_APP_CACHE_ONLY(30_000L),
    CONFIRM_VPN_CONSENT(12_000L),
    CONFIRM_AUTHORIZED_APK_INSTALL(25_000L)
}

data class AutomationTask(
    val id: String,
    val type: AutomationTaskType,
    val targetPackage: String,
    val createdAtMs: Long,
    val expiresAtMs: Long,
    var clickCount: Int = 0,
    var storageStepEntered: Boolean = false,
    var cacheCleared: Boolean = false,
    var disableClicked: Boolean = false,
    var forceStopClicked: Boolean = false,
    var installClicked: Boolean = false
)

data class NodeCandidate(
    val index: Int,
    val viewId: String?,
    val text: String?,
    val contentDescription: String?,
    val clickable: Boolean = true,
    val enabled: Boolean = true
)

enum class AutomationActionType {
    NO_OP,
    CLICK_NODE,
    GLOBAL_BACK,
    TASK_COMPLETED,
    TASK_TIMED_OUT
}

data class AutomationDecision(
    val action: AutomationActionType,
    val targetNodeIndex: Int = -1,
    val reason: String = ""
)

/**
 * Controlador de fila de automação via Acessibilidade 100% puro JVM (sem dependências Android).
 *
 * INVARIANTES P0 INEGOCIÁVEIS:
 * 1. Fora de uma tarefa explícita ativa com `nowMs < task.expiresAtMs`, NUNCA clica em nada (`NO_OP`).
 * 2. LISTA NEGRA ABSOLUTA contra "Limpar dados" / "Clear storage" / "Borrar datos" / "Factory reset" /
 *    "Formatar" / "Cancelar" — JAMAIS permite clicar em botões destrutivos de dados do usuário!
 * 3. JAMAIS interage ou auto-clica em diálogos de consentimento `MediaProjection` (captura de tela).
 * 4. Debounce mínimo de 450ms por assinatura de tela e teto rígido de 8 cliques por tarefa.
 */
class AccessibilityAutomationController(
    private val clockNowMs: () -> Long = { System.currentTimeMillis() }
) {
    private val lock = Any()
    private val queue = ArrayDeque<AutomationTask>()
    private var activeTask: AutomationTask? = null
    private var lastSignature: String = ""
    private var lastActionAtMs: Long = 0L
    private var seq: Long = 0L

    fun enqueueTask(
        type: AutomationTaskType,
        targetPackage: String,
        timeoutMs: Long = type.defaultTimeoutMs,
        nowMs: Long = clockNowMs()
    ): AutomationTask {
        val safeTimeout = timeoutMs.coerceIn(3_000L, 60_000L)
        synchronized(lock) {
            pruneExpiredLocked(nowMs)
            val task = AutomationTask(
                id = "auto-${++seq}",
                type = type,
                targetPackage = targetPackage.trim(),
                createdAtMs = nowMs,
                expiresAtMs = nowMs + safeTimeout
            )
            if (activeTask == null) {
                activeTask = task
            } else {
                queue.addLast(task)
            }
            return task
        }
    }

    fun getActiveTask(nowMs: Long = clockNowMs()): AutomationTask? {
        synchronized(lock) {
            pruneExpiredLocked(nowMs)
            return activeTask
        }
    }

    fun getActiveTargetPackage(nowMs: Long = clockNowMs()): String? {
        return getActiveTask(nowMs)?.targetPackage?.takeIf { it.isNotBlank() }
    }

    fun hasActiveTask(nowMs: Long = clockNowMs()): Boolean = getActiveTask(nowMs) != null

    fun cancelAll() {
        synchronized(lock) {
            activeTask = null
            queue.clear()
            lastSignature = ""
            lastActionAtMs = 0L
        }
    }

    fun completeActiveTask(nowMs: Long = clockNowMs()) {
        synchronized(lock) {
            activeTask = null
            lastSignature = ""
            advanceQueueLocked(nowMs)
        }
    }

    fun evaluateScreen(
        windowPackage: String?,
        windowClassName: String?,
        nodes: List<NodeCandidate>,
        nowMs: Long = clockNowMs()
    ): AutomationDecision {
        synchronized(lock) {
            val current = activeTask ?: return AutomationDecision(AutomationActionType.NO_OP, reason = "NO_ACTIVE_TASK")
            if (nowMs >= current.expiresAtMs) {
                activeTask = null
                lastSignature = ""
                advanceQueueLocked(nowMs)
                return AutomationDecision(AutomationActionType.TASK_TIMED_OUT, reason = "TASK_TIMEOUT_EXPIRED")
            }
            if (current.clickCount >= MAX_CLICKS_PER_TASK) {
                activeTask = null
                lastSignature = ""
                advanceQueueLocked(nowMs)
                return AutomationDecision(AutomationActionType.TASK_COMPLETED, reason = "MAX_CLICKS_REACHED")
            }

            val pkg = windowPackage?.trim()?.lowercase(Locale.ROOT).orEmpty()
            val cls = windowClassName?.trim().orEmpty()

            // P0 ABSOLUTO: JAMAIS interagir com tela de consentimento de MediaProjection (gravação/captura de tela)!
            if (isMediaProjectionConsentScreen(pkg, cls, nodes)) {
                return AutomationDecision(AutomationActionType.NO_OP, reason = "MEDIA_PROJECTION_CONSENT_FORBIDDEN")
            }

            if (!isPackageAllowedForTask(current.type, pkg)) {
                return AutomationDecision(AutomationActionType.NO_OP, reason = "PACKAGE_OUT_OF_SCOPE:$pkg")
            }

            // Monta assinatura de tela para debounce 450ms
            val signature = buildScreenSignature(pkg, cls, nodes)
            if (signature == lastSignature && (nowMs - lastActionAtMs) < DEBOUNCE_MS) {
                return AutomationDecision(AutomationActionType.NO_OP, reason = "DEBOUNCE_ACTIVE")
            }

            // Filtra estritamente nós seguros (habilitados e NUNCA na lista negra absoluta)
            val safeNodes = nodes.filter { node ->
                node.enabled && !isForbiddenButton(node)
            }

            val decision = when (current.type) {
                AutomationTaskType.UNINSTALL_PACKAGE -> evaluateUninstall(current, safeNodes)
                AutomationTaskType.DISABLE_OR_FORCE_STOP_SYSTEM_APP -> evaluateDisableOrForceStop(current, safeNodes)
                AutomationTaskType.CLEAR_APP_CACHE_ONLY -> evaluateClearCacheOnly(current, safeNodes)
                AutomationTaskType.CONFIRM_VPN_CONSENT -> evaluateVpnConsent(current, safeNodes)
                AutomationTaskType.CONFIRM_AUTHORIZED_APK_INSTALL -> evaluateApkInstall(current, safeNodes)
            }

            if (decision.action == AutomationActionType.CLICK_NODE || decision.action == AutomationActionType.GLOBAL_BACK) {
                current.clickCount += 1
                lastSignature = signature
                lastActionAtMs = nowMs
            } else if (decision.action == AutomationActionType.TASK_COMPLETED) {
                activeTask = null
                lastSignature = ""
                advanceQueueLocked(nowMs)
            }

            return decision
        }
    }

    private fun evaluateUninstall(task: AutomationTask, safeNodes: List<NodeCandidate>): AutomationDecision {
        val byId = findByViewIds(safeNodes, UNINSTALL_POSITIVE_IDS)
        if (byId != null && !isForbiddenButton(byId)) {
            return AutomationDecision(AutomationActionType.CLICK_NODE, byId.index, "UNINSTALL_CLICK_ID")
        }
        val byText = findByKeywords(safeNodes, UNINSTALL_CONFIRM_KEYWORDS)
        if (byText != null) {
            return AutomationDecision(AutomationActionType.CLICK_NODE, byText.index, "UNINSTALL_CLICK_TEXT")
        }
        return AutomationDecision(AutomationActionType.NO_OP, reason = "UNINSTALL_BUTTON_NOT_FOUND")
    }

    private fun evaluateDisableOrForceStop(task: AutomationTask, safeNodes: List<NodeCandidate>): AutomationDecision {
        // Diálogo de confirmação OK em aberto após clicar em Desativar ou Forçar parada
        if (task.disableClicked || task.forceStopClicked) {
            val confirmId = findByViewIds(safeNodes, DIALOG_OK_IDS)
            if (confirmId != null) {
                return AutomationDecision(AutomationActionType.CLICK_NODE, confirmId.index, "CONFIRM_DISABLE_STOP_ID")
            }
            val confirmText = findByKeywords(safeNodes, DISABLE_STOP_CONFIRM_KEYWORDS)
            if (confirmText != null) {
                return AutomationDecision(AutomationActionType.CLICK_NODE, confirmText.index, "CONFIRM_DISABLE_STOP_TEXT")
            }
        }

        if (!task.disableClicked) {
            val disableBtn = findByKeywords(safeNodes, DISABLE_KEYWORDS)
            if (disableBtn != null) {
                task.disableClicked = true
                return AutomationDecision(AutomationActionType.CLICK_NODE, disableBtn.index, "CLICK_DISABLE")
            }
        }

        if (!task.forceStopClicked) {
            val forceStopBtn = findByKeywords(safeNodes, FORCE_STOP_KEYWORDS)
            if (forceStopBtn != null) {
                task.forceStopClicked = true
                return AutomationDecision(AutomationActionType.CLICK_NODE, forceStopBtn.index, "CLICK_FORCE_STOP")
            }
        }

        if (task.disableClicked || task.forceStopClicked) {
            return AutomationDecision(AutomationActionType.GLOBAL_BACK, reason = "DISABLE_STOP_DONE_BACK")
        }
        return AutomationDecision(AutomationActionType.NO_OP, reason = "DISABLE_STOP_WAITING")
    }

    private fun evaluateClearCacheOnly(task: AutomationTask, safeNodes: List<NodeCandidate>): AutomationDecision {
        if (task.cacheCleared) {
            return AutomationDecision(AutomationActionType.TASK_COMPLETED, reason = "CACHE_ONLY_COMPLETED")
        }

        // P0 ABSOLUTO: em CLEAR_APP_CACHE_ONLY, SOMENTE botões que mencionem explicitamente CACHE (ou abrir Armazenamento)!
        // JAMAIS clicar por View ID genérico sem verificar o texto "cache".
        val clearCacheNode = findByKeywords(safeNodes, CLEAR_CACHE_ONLY_KEYWORDS)
        if (clearCacheNode != null) {
            task.cacheCleared = true
            return AutomationDecision(AutomationActionType.CLICK_NODE, clearCacheNode.index, "CLICK_CLEAR_CACHE_ONLY")
        }

        // Android 8+ (API 26+): precisa entrar na sub-tela "Armazenamento" / "Storage" primeiro
        if (!task.storageStepEntered) {
            val storageNode = findByKeywords(safeNodes, STORAGE_MENU_KEYWORDS)
            if (storageNode != null) {
                task.storageStepEntered = true
                return AutomationDecision(AutomationActionType.CLICK_NODE, storageNode.index, "OPEN_STORAGE_SUBMENU")
            }
        }

        return AutomationDecision(AutomationActionType.NO_OP, reason = "CLEAR_CACHE_BUTTON_NOT_FOUND")
    }

    private fun evaluateVpnConsent(task: AutomationTask, safeNodes: List<NodeCandidate>): AutomationDecision {
        val byId = findByViewIds(safeNodes, DIALOG_OK_IDS)
        if (byId != null) {
            return AutomationDecision(AutomationActionType.CLICK_NODE, byId.index, "VPN_CONSENT_OK_ID")
        }
        val byText = findByKeywords(safeNodes, VPN_CONSENT_KEYWORDS)
        if (byText != null) {
            return AutomationDecision(AutomationActionType.CLICK_NODE, byText.index, "VPN_CONSENT_OK_TEXT")
        }
        return AutomationDecision(AutomationActionType.NO_OP, reason = "VPN_CONSENT_WAITING")
    }

    private fun evaluateApkInstall(task: AutomationTask, safeNodes: List<NodeCandidate>): AutomationDecision {
        if (task.installClicked) {
            val doneNode = findByKeywords(safeNodes, APK_DONE_KEYWORDS)
            if (doneNode != null) {
                return AutomationDecision(AutomationActionType.CLICK_NODE, doneNode.index, "APK_INSTALL_DONE")
            }
        }
        val byId = findByViewIds(safeNodes, APK_INSTALL_IDS)
        if (byId != null) {
            val txt = normalizedNodeText(byId)
            if (txt.isEmpty() || APK_INSTALL_KEYWORDS.any { txt.contains(it) } || APK_DONE_KEYWORDS.any { txt.contains(it) }) {
                task.installClicked = true
                return AutomationDecision(AutomationActionType.CLICK_NODE, byId.index, "APK_INSTALL_CLICK_ID")
            }
        }
        val byText = findByKeywords(safeNodes, APK_INSTALL_KEYWORDS)
        if (byText != null) {
            task.installClicked = true
            return AutomationDecision(AutomationActionType.CLICK_NODE, byText.index, "APK_INSTALL_CLICK_TEXT")
        }
        return AutomationDecision(AutomationActionType.NO_OP, reason = "APK_INSTALL_WAITING")
    }

    private fun pruneExpiredLocked(nowMs: Long) {
        val active = activeTask
        if (active != null && nowMs >= active.expiresAtMs) {
            activeTask = null
            lastSignature = ""
        }
        while (queue.isNotEmpty() && nowMs >= queue.first().expiresAtMs) {
            queue.removeFirst()
        }
        if (activeTask == null) {
            advanceQueueLocked(nowMs)
        }
    }

    private fun advanceQueueLocked(nowMs: Long) {
        while (queue.isNotEmpty()) {
            val next = queue.removeFirst()
            if (nowMs < next.expiresAtMs) {
                activeTask = next
                return
            }
        }
    }

    private fun buildScreenSignature(pkg: String, cls: String, nodes: List<NodeCandidate>): String {
        val summary = nodes.take(8).joinToString(",") { n ->
            "${n.viewId.orEmpty()}:${normalizedNodeText(n).take(24)}"
        }
        return "$pkg|$cls|$summary"
    }

    companion object {
        const val DEBOUNCE_MS: Long = 450L
        const val MAX_CLICKS_PER_TASK: Int = 8

        /**
         * LISTA NEGRA ABSOLUTA (P0): palavras-chave que JAMAIS podem ser clicadas por automação!
         * Bloqueia qualquer tentativa de apagar dados/login do app de TV, resetar TV Box ou cancelar.
         */
        val FORBIDDEN_BUTTON_KEYWORDS: Set<String> = setOf(
            "limpar dados",
            "limpar armazenamento",
            "apagar dados",
            "clear data",
            "clear storage",
            "clear user data",
            "delete data",
            "borrar datos",
            "borrar almacenamiento",
            "eliminar datos",
            "redefinir",
            "factory reset",
            "restaurar dados de fabrica",
            "formatar",
            "cancelar",
            "cancel",
            "negar",
            "recusar",
            "deny",
            "decline"
        )

        private val MEDIA_PROJECTION_FORBIDDEN_KEYWORDS: Set<String> = setOf(
            "gravar ou transmitir",
            "iniciar gravacao",
            "iniciar transmissao",
            "recording or casting",
            "start recording",
            "start casting",
            "screen capture",
            "captura de tela",
            "empezar a grabar",
            "grabar o transmitir",
            "iniciar agora"
        )

        private val UNINSTALL_ALLOWED_PACKAGES = setOf(
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.droidlogic.appinstall"
        )

        private val SETTINGS_ALLOWED_PACKAGES = setOf(
            "com.android.settings",
            "com.android.tv.settings",
            "com.droidlogic.tv.settings",
            "com.rockchip.settings",
            "com.softwinner.settings",
            "com.softwinner.setting",
            "com.xiaomi.mitv.settings",
            "com.xiaomi.tv.settings",
            "com.amazon.tv.settings",
            "com.amazon.tv.settings.v2"
        )

        private val VPN_CONSENT_ALLOWED_PACKAGES = setOf(
            "com.android.vpndialogs",
            "com.android.systemui"
        )

        private val APK_INSTALL_ALLOWED_PACKAGES = setOf(
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.droidlogic.appinstall",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller"
        )

        private val DIALOG_OK_IDS = listOf(
            "android:id/button1",
            "com.android.packageinstaller:id/ok_button",
            "com.google.android.packageinstaller:id/ok_button"
        )

        private val UNINSTALL_POSITIVE_IDS = listOf(
            "android:id/button1",
            "com.android.packageinstaller:id/ok_button",
            "com.google.android.packageinstaller:id/ok_button"
        )

        private val APK_INSTALL_IDS = listOf(
            "android:id/button1",
            "com.android.packageinstaller:id/ok_button",
            "com.google.android.packageinstaller:id/ok_button",
            "com.android.packageinstaller:id/done_button",
            "com.google.android.packageinstaller:id/done_button"
        )

        private val UNINSTALL_CONFIRM_KEYWORDS = listOf(
            "desinstalar", "uninstall", "ok", "aceptar", "aceitar", "confirmar"
        )

        private val DISABLE_KEYWORDS = listOf(
            "desativar", "disable", "inhabilitar", "deshabilitar"
        )

        private val FORCE_STOP_KEYWORDS = listOf(
            "forcar parada", "force stop", "forzar detencion", "parar"
        )

        private val DISABLE_STOP_CONFIRM_KEYWORDS = listOf(
            "desativar app", "disable app", "inhabilitar aplicacion", "ok", "forcar parada", "force stop", "aceptar", "aceitar"
        )

        private val CLEAR_CACHE_ONLY_KEYWORDS = listOf(
            "limpar cache", "clear cache", "borrar cache", "esvaziar cache", "apagar cache"
        )

        private val STORAGE_MENU_KEYWORDS = listOf(
            "armazenamento e cache", "armazenamento", "storage & cache", "storage and cache", "storage", "almacenamiento"
        )

        private val VPN_CONSENT_KEYWORDS = listOf(
            "ok", "aceitar", "permitir", "accept", "allow", "aceptar"
        )

        private val APK_INSTALL_KEYWORDS = listOf(
            "instalar", "atualizar", "install", "update", "actualizar"
        )

        private val APK_DONE_KEYWORDS = listOf(
            "concluido", "done", "listo", "pronto"
        )

        fun normalizeText(raw: String?): String {
            if (raw.isNullOrBlank()) return ""
            val decomposed = Normalizer.normalize(raw.trim(), Normalizer.Form.NFD)
            val withoutAccents = Regex("\\p{InCombiningDiacriticalMarks}+").replace(decomposed, "")
            return withoutAccents
                .lowercase(Locale.ROOT)
                .replace(Regex("\\s+"), " ")
                .trim()
        }

        fun normalizedNodeText(node: NodeCandidate): String {
            val t = normalizeText(node.text)
            if (t.isNotEmpty()) return t
            return normalizeText(node.contentDescription)
        }

        fun isForbiddenButton(node: NodeCandidate): Boolean {
            val txt = normalizedNodeText(node)
            val desc = normalizeText(node.contentDescription)
            val combined = "$txt $desc".trim()
            if (combined.isEmpty()) return false
            return FORBIDDEN_BUTTON_KEYWORDS.any { forbidden ->
                combined == forbidden || combined.contains(forbidden)
            }
        }

        fun isMediaProjectionConsentScreen(
            windowPackage: String,
            windowClassName: String,
            nodes: List<NodeCandidate>
        ): Boolean {
            val clsLower = windowClassName.lowercase(Locale.ROOT)
            if (clsLower.contains("mediaprojection")) return true
            if (windowPackage == "com.android.systemui" || clsLower.contains("projection")) {
                for (node in nodes) {
                    val txt = normalizedNodeText(node)
                    if (MEDIA_PROJECTION_FORBIDDEN_KEYWORDS.any { txt.contains(it) }) {
                        return true
                    }
                }
            }
            return false
        }

        fun isPackageAllowedForTask(type: AutomationTaskType, windowPackageLower: String): Boolean {
            if (windowPackageLower.isEmpty()) return false
            return when (type) {
                AutomationTaskType.UNINSTALL_PACKAGE -> windowPackageLower in UNINSTALL_ALLOWED_PACKAGES
                AutomationTaskType.DISABLE_OR_FORCE_STOP_SYSTEM_APP -> windowPackageLower in SETTINGS_ALLOWED_PACKAGES
                AutomationTaskType.CLEAR_APP_CACHE_ONLY -> windowPackageLower in SETTINGS_ALLOWED_PACKAGES
                AutomationTaskType.CONFIRM_VPN_CONSENT -> windowPackageLower in VPN_CONSENT_ALLOWED_PACKAGES
                AutomationTaskType.CONFIRM_AUTHORIZED_APK_INSTALL -> windowPackageLower in APK_INSTALL_ALLOWED_PACKAGES
            }
        }

        private fun findByViewIds(nodes: List<NodeCandidate>, ids: List<String>): NodeCandidate? {
            for (targetId in ids) {
                val found = nodes.firstOrNull { n ->
                    n.viewId != null && n.viewId.equals(targetId, ignoreCase = true) && !isForbiddenButton(n)
                }
                if (found != null) return found
            }
            return null
        }

        private fun findByKeywords(nodes: List<NodeCandidate>, keywords: List<String>): NodeCandidate? {
            // Prioridade 1: match exato
            for (kw in keywords) {
                val exact = nodes.firstOrNull { n ->
                    val txt = normalizedNodeText(n)
                    txt.isNotEmpty() && txt == kw && !isForbiddenButton(n)
                }
                if (exact != null) return exact
            }
            // Prioridade 2: contains seguro
            for (kw in keywords) {
                if (kw.length <= 2) continue // evita "ok" dar match em "tok"
                val partial = nodes.firstOrNull { n ->
                    val txt = normalizedNodeText(n)
                    txt.isNotEmpty() && txt.contains(kw) && !isForbiddenButton(n)
                }
                if (partial != null) return partial
            }
            return null
        }
    }
}
