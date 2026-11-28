package com.newlauncher.tv.cleaner

import org.json.JSONArray
import org.json.JSONObject

enum class ThreatCategory {
    SAFE_PROTECTED,
    KNOWN_MALWARE_USER,
    FIRMWARE_DROPPER,
    UNTRUSTED_THIRD_PARTY
}

enum class CleanerHealthStatus {
    CLEAN,
    WARNING,
    CRITICAL,
    NEVER_SCANNED
}

data class InstalledPackageInfo(
    val packageName: String,
    val label: String,
    val isSystemApp: Boolean,
    val isUpdatedSystemApp: Boolean = false,
    val requestedPermissions: Set<String> = emptySet(),
    val isCurrentLauncher: Boolean = false,
    val isActiveIme: Boolean = false,
    val isEnabled: Boolean = true
)

data class DetectedThreat(
    val packageName: String,
    val label: String,
    val category: ThreatCategory,
    val riskScore: Int,
    val dangerousPermissions: List<String>,
    val isSystemApp: Boolean,
    val reason: String
)

data class CleanScanSummary(
    val totalAppsScanned: Int,
    val preservedSafePackages: List<String>,
    val removableUserThreats: List<DetectedThreat>,
    val firmwareDroppers: List<DetectedThreat>,
    val neutralizedFirmwareDroppers: List<DetectedThreat> = emptyList()
) {
    val allThreats: List<DetectedThreat>
        get() = removableUserThreats + firmwareDroppers
}

data class CleanSummaryCache(
    val healthStatus: CleanerHealthStatus = CleanerHealthStatus.NEVER_SCANNED,
    val remainingRiskCount: Int = 0,
    val droppersCount: Int = 0,
    val lastCleanEpochMs: Long = 0L,
    val freedMb: Double = 0.0
) {
    fun toJsonString(): String {
        return JSONObject()
            .put("health_status", healthStatus.name)
            .put("remaining_risk_count", remainingRiskCount)
            .put("droppers_count", droppersCount)
            .put("last_clean_epoch_ms", lastCleanEpochMs)
            .put("freed_mb", freedMb)
            .toString()
    }

    companion object {
        fun fromJsonString(raw: String?): CleanSummaryCache {
            if (raw.isNullOrBlank()) return CleanSummaryCache()
            return try {
                val obj = JSONObject(raw)
                val status = runCatching {
                    CleanerHealthStatus.valueOf(obj.optString("health_status", "NEVER_SCANNED").uppercase())
                }.getOrDefault(CleanerHealthStatus.NEVER_SCANNED)
                CleanSummaryCache(
                    healthStatus = status,
                    remainingRiskCount = obj.optInt("remaining_risk_count", 0).coerceAtLeast(0),
                    droppersCount = obj.optInt("droppers_count", 0).coerceAtLeast(0),
                    lastCleanEpochMs = obj.optLong("last_clean_epoch_ms", 0L).coerceAtLeast(0L),
                    freedMb = obj.optDouble("freed_mb", 0.0).coerceAtLeast(0.0)
                )
            } catch (_: Exception) {
                CleanSummaryCache()
            }
        }
    }
}

data class CleanerPolicyConfig(
    val policyVersion: String = DEFAULT_POLICY_VERSION,
    val strictSafeOnlyDefault: Boolean = true,
    val alwaysPreserveAuthorizedTvApp: Boolean = true,
    val safeClientWhitelistPackages: Set<String> = DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES,
    val knownRiskPackages: Set<String> = DEFAULT_KNOWN_RISK_PACKAGES,
    val knownRiskPrefixes: Set<String> = DEFAULT_KNOWN_RISK_PREFIXES,
    val highRiskPermissions: Set<String> = DEFAULT_HIGH_RISK_PERMISSIONS
) {
    fun toJsonString(): String {
        return JSONObject()
            .put("policy_version", policyVersion)
            .put("strict_safe_only_default", strictSafeOnlyDefault)
            .put("always_preserve_authorized_tv_app", alwaysPreserveAuthorizedTvApp)
            .put("safe_whitelist_packages", JSONArray(safeClientWhitelistPackages.sorted()))
            .put("known_risk_packages", JSONArray(knownRiskPackages.sorted()))
            .put("known_risk_prefixes", JSONArray(knownRiskPrefixes.sorted()))
            .put("high_risk_permissions", JSONArray(highRiskPermissions.sorted()))
            .toString()
    }

    companion object {
        const val DEFAULT_POLICY_VERSION = "2.1.0"

        /**
         * Whitelist absoluta anti-brick do firmware Android/TV Box + plataforma (19 pacotes).
         * JAMAIS pode ser sobrescrita ou removida por política remota.
         */
        val FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES: Set<String> = setOf(
            "android",
            "com.android.systemui",
            "com.android.settings",
            "com.android.tv.settings",
            "com.android.vpndialogs",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.providers.settings",
            "com.android.providers.media",
            "com.android.providers.downloads",
            "com.android.webview",
            "com.google.android.webview",
            "com.android.inputmethod.latin",
            "com.droidlogic.mboxlauncher",
            "com.google.android.gms",
            "com.android.vending",
            "com.newlauncher.tv",
            "com.tvguard.launcher",
            "com.tvguard.vpn"
        )

        /**
         * Whitelist padrão de aplicativos legítimos do cliente (20 pacotes).
         * Nunca podem ser removidos pelo limpador.
         */
        val DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES: Set<String> = setOf(
            "com.global.unitviptv",
            "com.google.android.youtube.tv",
            "com.google.android.youtube",
            "com.google.android.youtube.tvkids",
            "com.google.android.apps.youtube.kids",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta",
            "com.netflix.ninja",
            "com.netflix.mediaclient",
            "com.amazon.amazonvideo.livingroom",
            "com.amazon.avod.thirdpartyclient",
            "com.disney.disneyplus",
            "com.wbd.stream",
            "com.hbo.hbonow",
            "com.globo.globotv",
            "com.spotify.tv.android",
            "com.spotify.music",
            "com.newlauncher.tv",
            "com.tvguard.launcher",
            "com.tvguard.vpn"
        )

        /**
         * Pacotes conhecidos de malware, adware e droppers de TV Box (23 pacotes).
         */
        val DEFAULT_KNOWN_RISK_PACKAGES: Set<String> = setOf(
            "com.adups.fota",
            "com.shzhtxcz.txbox",
            "com.shzhtxcz.txcz.test",
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
            "com.estrongs.android.pop",
            "com.cleanmaster.mguard",
            "com.cleanmaster.security",
            "com.qihoo.security",
            "com.qihoo360.mobilesafe",
            "com.kingroot.kinguser",
            "com.kingroot.master",
            "com.dianxinos.optimizer.duplay",
            "com.apusapps.launcher",
            "com.UCMobile.intl",
            "com.uc.browser.en",
            "com.mobogenie.markets",
            "cm.aptoide.pt",
            "com.cmcm.live",
            "com.baidu.appsearch",
            "com.kodi.adware.box",
            "com.mxq.adservice",
            "com.box.hiddenminer"
        )

        /**
         * Prefixos de pacotes maliciosos / adware conhecidos (10 prefixos).
         */
        val DEFAULT_KNOWN_RISK_PREFIXES: Set<String> = setOf(
            "com.shzhtxcz.",
            "com.uv.droid.",
            "com.adups.",
            "com.qihoo.",
            "com.kingroot.",
            "com.cmcm.",
            "com.dianxinos.",
            "com.apusapps.",
            "com.mobogenie.",
            "com.cleanmaster."
        )

        /**
         * Permissões invasivas usadas no score de risco (7 permissões).
         */
        val DEFAULT_HIGH_RISK_PERMISSIONS: Set<String> = setOf(
            "android.permission.SYSTEM_ALERT_WINDOW",
            "android.permission.BIND_ACCESSIBILITY_SERVICE",
            "android.permission.REQUEST_INSTALL_PACKAGES",
            "android.permission.READ_SMS",
            "android.permission.RECEIVE_SMS",
            "android.permission.PACKAGE_USAGE_STATS",
            "android.permission.BIND_DEVICE_ADMIN"
        )

        fun fromJson(obj: JSONObject?): CleanerPolicyConfig {
            if (obj == null) return CleanerPolicyConfig()

            fun readSet(vararg keys: String, defaults: Set<String>, unionWithDefaults: Boolean): Set<String> {
                val found = LinkedHashSet<String>()
                var anyPresent = false
                for (k in keys) {
                    val arr = obj.optJSONArray(k) ?: continue
                    anyPresent = true
                    for (i in 0 until arr.length()) {
                        val v = arr.optString(i, "").trim()
                        if (v.isNotEmpty()) found.add(v)
                    }
                }
                if (!anyPresent) return defaults
                if (unionWithDefaults) found.addAll(defaults)
                return found
            }

            return CleanerPolicyConfig(
                policyVersion = obj.optString("policy_version", DEFAULT_POLICY_VERSION)
                    .trim().ifEmpty { DEFAULT_POLICY_VERSION },
                strictSafeOnlyDefault = obj.optBoolean("strict_safe_only_default", true),
                alwaysPreserveAuthorizedTvApp = obj.optBoolean("always_preserve_authorized_tv_app", true),
                // Sempre faz união com a whitelist segura padrão para evitar que config remota esvazie a proteção
                safeClientWhitelistPackages = readSet(
                    "safe_whitelist_packages",
                    "safe_client_whitelist_packages",
                    defaults = DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES,
                    unionWithDefaults = true
                ),
                knownRiskPackages = readSet(
                    "known_risk_packages",
                    "known_malware_and_risk_packages",
                    defaults = DEFAULT_KNOWN_RISK_PACKAGES,
                    unionWithDefaults = true
                ),
                knownRiskPrefixes = readSet(
                    "known_risk_prefixes",
                    defaults = DEFAULT_KNOWN_RISK_PREFIXES,
                    unionWithDefaults = true
                ),
                highRiskPermissions = readSet(
                    "high_risk_permissions",
                    defaults = DEFAULT_HIGH_RISK_PERMISSIONS,
                    unionWithDefaults = true
                )
            )
        }

        fun fromJsonString(raw: String?): CleanerPolicyConfig {
            if (raw.isNullOrBlank()) return CleanerPolicyConfig()
            return try {
                fromJson(JSONObject(raw))
            } catch (_: Exception) {
                CleanerPolicyConfig()
            }
        }
    }
}

/**
 * Motor puro de classificação e proteção anti-brick do Limpar TV.
 * 100% determinístico e testável via JUnit sem dependências de Android.
 */
object DeviceCleanerPolicy {

    fun matchesKnownRisk(packageName: String, policy: CleanerPolicyConfig = CleanerPolicyConfig()): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false
        if (policy.knownRiskPackages.any { it.equals(pkg, ignoreCase = true) }) return true
        val lower = pkg.lowercase()
        return policy.knownRiskPrefixes.any { prefix -> lower.startsWith(prefix.lowercase()) }
    }

    /**
     * Verifica se um pacote pertence à whitelist inviolável (anti-brick, TV autorizada,
     * streaming legítimo, launcher atual, teclado ativo ou app de sistema legítimo).
     */
    fun isProtectedPackage(
        packageName: String,
        authorizedTvPackages: Set<String> = emptySet(),
        isSystemApp: Boolean = false,
        isCurrentLauncher: Boolean = false,
        isActiveIme: Boolean = false,
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return true
        if (CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.contains(pkg)) return true
        if (isCurrentLauncher || isActiveIme) return true
        if (policy.alwaysPreserveAuthorizedTvApp && authorizedTvPackages.any { it.trim() == pkg }) return true
        if (CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.contains(pkg)) return true
        if (policy.safeClientWhitelistPackages.contains(pkg)) return true

        // Apps de sistema legítimos que NÃO sejam droppers conhecidos são intocáveis
        if (isSystemApp && !matchesKnownRisk(pkg, policy)) return true
        return false
    }

    /**
     * Guardião obrigatório chamado antes de qualquer desinstalação, ocultação ou kill.
     * Lança [SecurityException] caso haja tentativa de tocar em pacote protegido.
     */
    @Throws(SecurityException::class)
    fun assertRemovable(
        packageName: String,
        authorizedTvPackages: Set<String> = emptySet(),
        isSystemApp: Boolean = false,
        isCurrentLauncher: Boolean = false,
        isActiveIme: Boolean = false,
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ) {
        if (isProtectedPackage(packageName, authorizedTvPackages, isSystemApp, isCurrentLauncher, isActiveIme, policy)) {
            throw SecurityException("Bloqueio anti-brick: pacote protegido '$packageName' não pode ser removido.")
        }
    }

    /**
     * Guardião adicional específico para desinstalação de aplicativos de usuário:
     * além de bloquear toda a whitelist, impede tentar desinstalar pacotes de `/system`.
     */
    @Throws(SecurityException::class)
    fun assertUninstallableUserApp(
        packageName: String,
        authorizedTvPackages: Set<String> = emptySet(),
        isSystemApp: Boolean = false,
        isCurrentLauncher: Boolean = false,
        isActiveIme: Boolean = false,
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ) {
        assertRemovable(packageName, authorizedTvPackages, isSystemApp, isCurrentLauncher, isActiveIme, policy)
        if (isSystemApp) {
            throw SecurityException("Pacote de sistema '$packageName' não pode ser desinstalado diretamente; use ocultação controlada em Device Owner.")
        }
    }

    fun classifyPackage(
        info: InstalledPackageInfo,
        authorizedTvPackages: Set<String> = emptySet(),
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): DetectedThreat? {
        val pkg = info.packageName.trim()
        if (pkg.isEmpty()) return null

        // Precedência absoluta: whitelist anti-brick + TV autorizada + streaming seguro + launcher/teclado
        val unconditionallySafe =
            CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.contains(pkg) ||
                info.isCurrentLauncher ||
                info.isActiveIme ||
                (policy.alwaysPreserveAuthorizedTvApp && authorizedTvPackages.any { it.trim() == pkg }) ||
                CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.contains(pkg) ||
                policy.safeClientWhitelistPackages.contains(pkg)

        if (unconditionallySafe) return null

        val dangerousPerms = info.requestedPermissions
            .filter { policy.highRiskPermissions.contains(it) }
            .sorted()

        if (matchesKnownRisk(pkg, policy)) {
            return if (info.isSystemApp) {
                DetectedThreat(
                    packageName = pkg,
                    label = info.label.ifBlank { pkg },
                    category = ThreatCategory.FIRMWARE_DROPPER,
                    riskScore = (92 + dangerousPerms.size * 2).coerceAtMost(100),
                    dangerousPermissions = dangerousPerms,
                    isSystemApp = true,
                    reason = "Pacote suspeito embutido no firmware da TV Box"
                )
            } else {
                DetectedThreat(
                    packageName = pkg,
                    label = info.label.ifBlank { pkg },
                    category = ThreatCategory.KNOWN_MALWARE_USER,
                    riskScore = (95 + dangerousPerms.size).coerceAtMost(100),
                    dangerousPermissions = dangerousPerms,
                    isSystemApp = false,
                    reason = "Aplicativo de risco ou adware conhecido"
                )
            }
        }

        // Apps de sistema legítimos (não droppers) são sempre preservados
        if (info.isSystemApp) return null

        // Aplicativo terceiro de usuário fora da whitelist
        if (!policy.strictSafeOnlyDefault && dangerousPerms.isEmpty()) {
            return null
        }

        val score = (45 + dangerousPerms.size * 15).coerceAtMost(94)
        val reason = if (dangerousPerms.isNotEmpty()) {
            "App fora da lista segura com ${dangerousPerms.size} permissão(ões) invasiva(s)"
        } else {
            "Aplicativo de terceiros fora da lista segura"
        }

        return DetectedThreat(
            packageName = pkg,
            label = info.label.ifBlank { pkg },
            category = ThreatCategory.UNTRUSTED_THIRD_PARTY,
            riskScore = score,
            dangerousPermissions = dangerousPerms,
            isSystemApp = false,
            reason = reason
        )
    }

    fun scanInstalledPackages(
        packages: List<InstalledPackageInfo>,
        authorizedTvPackages: Set<String> = emptySet(),
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): CleanScanSummary {
        val preservedSafe = ArrayList<String>()
        val removableThreats = ArrayList<DetectedThreat>()
        val activeFirmwareDroppers = ArrayList<DetectedThreat>()
        val neutralizedDroppers = ArrayList<DetectedThreat>()

        val unique = packages.distinctBy { it.packageName.trim() }
        for (pkgInfo in unique) {
            val threat = classifyPackage(pkgInfo, authorizedTvPackages, policy)
            if (threat == null) {
                preservedSafe.add(pkgInfo.packageName.trim())
            } else if (threat.category == ThreatCategory.FIRMWARE_DROPPER) {
                if (pkgInfo.isEnabled) {
                    activeFirmwareDroppers.add(threat)
                } else {
                    neutralizedDroppers.add(threat)
                }
            } else {
                removableThreats.add(threat)
            }
        }

        return CleanScanSummary(
            totalAppsScanned = unique.size,
            preservedSafePackages = preservedSafe.sorted(),
            removableUserThreats = removableThreats.sortedWith(
                compareByDescending<DetectedThreat> { it.riskScore }.thenBy { it.label.lowercase() }
            ),
            firmwareDroppers = activeFirmwareDroppers.sortedBy { it.packageName },
            neutralizedFirmwareDroppers = neutralizedDroppers.sortedBy { it.packageName }
        )
    }

    /**
     * Detecta kernels 32-bit de TV Box com RAM falsificada/spoofada (> 8 GB em arquitetura 32-bit).
     */
    fun isRamSpoofed(totalMemBytes: Long, has64BitAbi: Boolean): Boolean {
        return !has64BitAbi && totalMemBytes > 8L * 1024L * 1024L * 1024L
    }

    /**
     * Calcula a memória efetivamente liberada sem somar deltas irreais de `availMem` em kernels com RAM spoofada.
     */
    fun computeEffectiveFreedMemoryMb(
        freedCacheMb: Double,
        ramBeforeMb: Int,
        ramAfterMb: Int,
        ramSpoofed: Boolean
    ): Double {
        val safeCache = freedCacheMb.coerceAtLeast(0.0)
        if (ramSpoofed) return safeCache
        return safeCache + (ramAfterMb - ramBeforeMb).coerceAtLeast(0)
    }

    fun deriveHealthStatus(remainingRiskCount: Int, droppersCount: Int, isDeviceOwner: Boolean): CleanerHealthStatus {
        return when {
            remainingRiskCount > 0 -> CleanerHealthStatus.CRITICAL
            droppersCount > 0 && !isDeviceOwner -> CleanerHealthStatus.WARNING
            else -> CleanerHealthStatus.CLEAN
        }
    }

    /**
     * Monta o payload JSON exato aceito por `POST /api/v1/device/clean-report`.
     */
    fun buildCleanReportJson(
        mode: String,
        triggeredBy: String,
        totalAppsScanned: Int,
        safeAppsPreserved: Int,
        threatsDetected: Int,
        threatsRemoved: Int,
        systemDroppersDetected: Int,
        backgroundProcessesKilled: Int,
        freedCacheMb: Double,
        ramBeforeMb: Int,
        ramAfterMb: Int,
        removedPackages: List<String>,
        remainingRiskPackages: List<String>,
        systemDropperPackages: List<String>,
        preservedSafePackages: List<String>,
        durationMs: Int
    ): JSONObject {
        val safeMode = when (mode) {
            "DEVICE_OWNER_SILENT", "GUIDED_USER_UNINSTALL", "CACHE_AND_PROCESS_ONLY" -> mode
            else -> "CACHE_AND_PROCESS_ONLY"
        }
        val safeTrigger = when (triggeredBy) {
            "USER_CLICK", "REMOTE_COMMAND" -> triggeredBy
            else -> "USER_CLICK"
        }
        return JSONObject()
            .put("mode", safeMode)
            .put("triggered_by", safeTrigger)
            .put("total_apps_scanned", totalAppsScanned.coerceAtLeast(0))
            .put("safe_apps_preserved", safeAppsPreserved.coerceAtLeast(0))
            .put("threats_detected", threatsDetected.coerceAtLeast(0))
            .put("threats_removed", threatsRemoved.coerceAtLeast(0))
            .put("system_droppers_detected", systemDroppersDetected.coerceAtLeast(0))
            .put("background_processes_killed", backgroundProcessesKilled.coerceAtLeast(0))
            .put("freed_cache_mb", Math.round(freedCacheMb.coerceAtLeast(0.0) * 100.0) / 100.0)
            .put("ram_before_mb", ramBeforeMb.coerceAtLeast(0))
            .put("ram_after_mb", ramAfterMb.coerceAtLeast(0))
            .put("removed_packages", JSONArray(removedPackages))
            .put("remaining_risk_packages", JSONArray(remainingRiskPackages))
            .put("system_dropper_packages", JSONArray(systemDropperPackages))
            .put("preserved_safe_packages", JSONArray(preservedSafePackages))
            .put("duration_ms", durationMs.coerceAtLeast(0))
    }
}
