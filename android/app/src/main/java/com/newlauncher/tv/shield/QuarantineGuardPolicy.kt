package com.newlauncher.tv.shield

import com.newlauncher.tv.cleaner.CleanerPolicyConfig
import com.newlauncher.tv.cleaner.DeviceCleanerPolicy
import java.util.Locale

enum class QuarantineAction {
    ALLOW,
    BLOCK_BACK_AND_KILL,
    BLOCK_HOME_AND_KILL
}

data class QuarantineDecision(
    val action: QuarantineAction,
    val source: String = "",
    val reason: String = ""
)

data class QuarantineCommandResult(
    val modeNormalized: String,
    val enabled: Boolean,
    val autoBlockKnownRisk: Boolean,
    val resultingPackages: List<String>,
    val rejectedProtectedPackages: List<String>
)

/**
 * Política de Quarentena Ativa & Anti-Popup em Tempo Real (100% puro JVM).
 *
 * REGRAS P0 INVIOLÁVEIS (JAMAIS BLOQUEAR):
 * - NewLauncher (`com.newlauncher.tv` / `.debug`), Settings, SystemUI, PackageInstaller,
 *   PermissionController, VpnDialogs;
 * - Anti-brick multi-marca (`DeviceCleanerPolicy.matchesAntiBrickProtection`: 97 pacotes + 31 prefixos);
 * - Apps essenciais do cliente (`DeviceCleanerPolicy.CORE_PRESERVED_CLIENT_APPS`: 17 pacotes — UniTV, YouTube, Netflix);
 * - Apps de TV autorizados, IMEs ativos/instalados, launcher padrão ou pacote em automação ativa.
 */
class QuarantineGuardPolicy {

    private val lock = Any()
    private val lastBlockAtMsByPkg = HashMap<String, Long>()
    private val recentAttemptWindowMsByPkg = HashMap<String, Pair<Long, Int>>()

    fun evaluateForegroundPackage(
        packageName: String?,
        quarantineEnabled: Boolean,
        quarantinedPackages: Set<String>,
        autoBlockKnownRisk: Boolean,
        authorizedTvPackages: Set<String> = emptySet(),
        installedImePackages: Set<String> = emptySet(),
        defaultLauncherPackage: String? = null,
        activeAutomationTargetPackage: String? = null,
        cleanerPolicy: CleanerPolicyConfig = CleanerPolicyConfig(),
        nowMs: Long = System.currentTimeMillis()
    ): QuarantineDecision {
        val pkg = packageName?.trim().orEmpty()
        if (pkg.isEmpty() || !quarantineEnabled) {
            return QuarantineDecision(QuarantineAction.ALLOW, reason = "DISABLED_OR_EMPTY")
        }

        if (isProtectedFromQuarantine(
                packageName = pkg,
                authorizedTvPackages = authorizedTvPackages,
                installedImePackages = installedImePackages,
                defaultLauncherPackage = defaultLauncherPackage,
                activeAutomationTargetPackage = activeAutomationTargetPackage,
                cleanerPolicy = cleanerPolicy
            )
        ) {
            return QuarantineDecision(QuarantineAction.ALLOW, reason = "PROTECTED_P0")
        }

        val lower = pkg.lowercase(Locale.ROOT)
        val inExplicitList = quarantinedPackages.any { it.trim().equals(pkg, ignoreCase = true) }
        val isKnownRisk = autoBlockKnownRisk && DeviceCleanerPolicy.matchesKnownRisk(pkg, cleanerPolicy)
        if (!inExplicitList && !isKnownRisk) {
            return QuarantineDecision(QuarantineAction.ALLOW, reason = "NOT_QUARANTINED")
        }

        val source = if (inExplicitList) "EXPLICIT_QUARANTINE" else "KNOWN_RISK_AUTO"

        synchronized(lock) {
            val lastBlockedAt = lastBlockAtMsByPkg[lower] ?: 0L
            if (lastBlockedAt > 0L && (nowMs - lastBlockedAt) < COOLDOWN_MS) {
                return QuarantineDecision(QuarantineAction.ALLOW, source = source, reason = "COOLDOWN_ACTIVE")
            }
            lastBlockAtMsByPkg[lower] = nowMs

            val prevWindow = recentAttemptWindowMsByPkg[lower]
            val attemptsInBurst = if (prevWindow != null && (nowMs - prevWindow.first) <= ESCALATION_WINDOW_MS) {
                prevWindow.second + 1
            } else {
                1
            }
            recentAttemptWindowMsByPkg[lower] = nowMs to attemptsInBurst

            // 1ª tentativa: BACK + kill; 2ª+ tentativa em <5s: HOME + kill (vence popups teimosos!)
            val action = if (attemptsInBurst >= 2) {
                QuarantineAction.BLOCK_HOME_AND_KILL
            } else {
                QuarantineAction.BLOCK_BACK_AND_KILL
            }
            return QuarantineDecision(
                action = action,
                source = source,
                reason = if (action == QuarantineAction.BLOCK_HOME_AND_KILL) "ESCALATED_HOME" else "BLOCK_BACK"
            )
        }
    }

    fun resetCooldowns() {
        synchronized(lock) {
            lastBlockAtMsByPkg.clear()
            recentAttemptWindowMsByPkg.clear()
        }
    }

    companion object {
        const val COOLDOWN_MS: Long = 1_500L
        const val ESCALATION_WINDOW_MS: Long = 5_000L
        const val MAX_QUARANTINE_PACKAGES: Int = 100

        val NEVER_QUARANTINE_PACKAGES: Set<String> = setOf(
            "android",
            "com.newlauncher.tv",
            "com.newlauncher.tv.debug",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.systemui",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.vpndialogs"
        )

        private val NEVER_QUARANTINE_LOWER: Set<String> =
            NEVER_QUARANTINE_PACKAGES.map { it.lowercase(Locale.ROOT) }.toSet()

        fun isProtectedFromQuarantine(
            packageName: String,
            authorizedTvPackages: Set<String> = emptySet(),
            installedImePackages: Set<String> = emptySet(),
            defaultLauncherPackage: String? = null,
            activeAutomationTargetPackage: String? = null,
            cleanerPolicy: CleanerPolicyConfig = CleanerPolicyConfig()
        ): Boolean {
            val pkg = packageName.trim()
            if (pkg.isEmpty()) return true
            val lower = pkg.lowercase(Locale.ROOT)
            if (lower in NEVER_QUARANTINE_LOWER) return true
            if (DeviceCleanerPolicy.matchesAntiBrickProtection(pkg, cleanerPolicy)) return true
            if (DeviceCleanerPolicy.CORE_PRESERVED_CLIENT_APPS.any { it.equals(pkg, ignoreCase = true) }) return true
            if (authorizedTvPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
            if (installedImePackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
            if (!defaultLauncherPackage.isNullOrBlank() && defaultLauncherPackage.trim().equals(pkg, ignoreCase = true)) {
                return true
            }
            if (!activeAutomationTargetPackage.isNullOrBlank() &&
                activeAutomationTargetPackage.trim().equals(pkg, ignoreCase = true)
            ) {
                return true
            }
            return false
        }

        /**
         * Aplica e sanitiza o comando `#25 QUARANTINE_APPS` aceitando `mode` (com fallback `action`,
         * mapeando `SET` -> `REPLACE`, suportando `REPLACE|ADD|REMOVE|CLEAR`).
         */
        fun applyQuarantineCommand(
            currentPackages: Collection<String>,
            currentEnabled: Boolean,
            currentAutoKnownRisk: Boolean,
            rawMode: String?,
            rawActionFallback: String?,
            requestedEnabled: Boolean?,
            requestedAutoKnownRisk: Boolean?,
            incomingPackages: Collection<String>,
            authorizedTvPackages: Set<String> = emptySet(),
            cleanerPolicy: CleanerPolicyConfig = CleanerPolicyConfig()
        ): QuarantineCommandResult {
            val rawOp = rawMode?.trim()?.takeIf { it.isNotEmpty() }
                ?: rawActionFallback?.trim()?.takeIf { it.isNotEmpty() }
                ?: "REPLACE"
            val normalizedMode = when (rawOp.uppercase(Locale.ROOT)) {
                "SET", "REPLACE" -> "REPLACE"
                "ADD" -> "ADD"
                "REMOVE", "DELETE" -> "REMOVE"
                "CLEAR" -> "CLEAR"
                else -> "REPLACE"
            }

            val rejected = mutableListOf<String>()
            val accepted = mutableListOf<String>()
            for (rawPkg in incomingPackages) {
                val pkg = rawPkg.trim()
                if (pkg.isEmpty()) continue
                if (isProtectedFromQuarantine(
                        packageName = pkg,
                        authorizedTvPackages = authorizedTvPackages,
                        cleanerPolicy = cleanerPolicy
                    )
                ) {
                    rejected.add(pkg)
                } else {
                    accepted.add(pkg)
                }
            }

            val currentClean = currentPackages
                .map { it.trim() }
                .filter { pkg ->
                    pkg.isNotEmpty() && !isProtectedFromQuarantine(
                        packageName = pkg,
                        authorizedTvPackages = authorizedTvPackages,
                        cleanerPolicy = cleanerPolicy
                    )
                }

            val resulting = when (normalizedMode) {
                "CLEAR" -> emptyList()
                "ADD" -> (currentClean + accepted).distinctBy { it.lowercase(Locale.ROOT) }.take(MAX_QUARANTINE_PACKAGES)
                "REMOVE" -> {
                    val toRemoveLower = incomingPackages.map { it.trim().lowercase(Locale.ROOT) }.toSet()
                    currentClean.filterNot { it.lowercase(Locale.ROOT) in toRemoveLower }
                }
                else -> accepted.distinctBy { it.lowercase(Locale.ROOT) }.take(MAX_QUARANTINE_PACKAGES)
            }

            val nextEnabled = requestedEnabled ?: if (normalizedMode == "CLEAR") false else currentEnabled
            val nextAutoKnownRisk = requestedAutoKnownRisk ?: currentAutoKnownRisk

            return QuarantineCommandResult(
                modeNormalized = normalizedMode,
                enabled = nextEnabled,
                autoBlockKnownRisk = nextAutoKnownRisk,
                resultingPackages = resulting,
                rejectedProtectedPackages = rejected.distinct()
            )
        }
    }
}
