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
    val isEnabled: Boolean = true,
    val hasLauncherActivity: Boolean = true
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
    val highRiskPermissions: Set<String> = DEFAULT_HIGH_RISK_PERMISSIONS,
    val keepStandardStreamingApps: Boolean = true,
    val autoBoostRamOnTvLaunch: Boolean = true,
    val autoBoostRamOnBoot: Boolean = true,
    val detectHiddenIconlessApps: Boolean = true,
    val realtimePackageShield: Boolean = true,
    val allowedFrontShortcutPackages: Set<String> = emptySet()
) {
    fun toJsonString(): String {
        return JSONObject()
            .put("policy_version", policyVersion)
            .put("strict_safe_only_default", strictSafeOnlyDefault)
            .put("always_preserve_authorized_tv_app", alwaysPreserveAuthorizedTvApp)
            .put("keep_standard_streaming_apps", keepStandardStreamingApps)
            .put("auto_boost_ram_on_tv_launch", autoBoostRamOnTvLaunch)
            .put("auto_boost_ram_on_boot", autoBoostRamOnBoot)
            .put("detect_hidden_iconless_apps", detectHiddenIconlessApps)
            .put("realtime_package_shield", realtimePackageShield)
            .put("allowed_front_shortcut_packages", JSONArray(allowedFrontShortcutPackages.sorted()))
            .put("safe_whitelist_packages", JSONArray(safeClientWhitelistPackages.sorted()))
            .put("known_risk_packages", JSONArray(knownRiskPackages.sorted()))
            .put("known_risk_prefixes", JSONArray(knownRiskPrefixes.sorted()))
            .put("high_risk_permissions", JSONArray(highRiskPermissions.sorted()))
            .toString()
    }

    companion object {
        const val DEFAULT_POLICY_VERSION = "4.1.0"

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
         * Preservados automaticamente quando `keepStandardStreamingApps = true`.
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
         * Pacotes conhecidos de malware, adware, BadBox, Triada, Vo1d, proxy SDKs e droppers de TV Box (43 pacotes).
         */
        val DEFAULT_KNOWN_RISK_PACKAGES: Set<String> = setOf(
            "com.adups.fota",
            "com.adups.fota.sysoper",
            "com.shzhtxcz.txbox",
            "com.shzhtxcz.txcz.test",
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
            "com.redstone.ota",
            "com.fw.upgrade",
            "com.rockchip.update",
            "com.softwinner.update",
            "com.estrongs.android.pop",
            "com.es.file.explorer",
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
            "com.box.hiddenminer",
            "com.honeygain.make.money",
            "com.earnapp.android",
            "com.peer2profit.app",
            "com.packetstream.app",
            "com.iproyal.pawns",
            "com.repocket.app",
            "com.traffmonetizer.app",
            "com.badbox.proxy",
            "com.vo1d.service",
            "com.xunlei.downloadprovider",
            "com.appshare.market",
            "com.droid.box.booster",
            "com.super.cleaner.tv",
            "com.ram.booster.pro"
        )

        /**
         * Prefixos de pacotes maliciosos / adware / proxy SDKs conhecidos (22 prefixos).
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
            "com.cleanmaster.",
            "com.redstone.",
            "com.honeygain.",
            "com.earnapp.",
            "com.peer2profit.",
            "com.packetstream.",
            "com.iproyal.",
            "com.repocket.",
            "com.traffmonetizer.",
            "com.xunlei.",
            "com.appshare.",
            "com.badbox.",
            "com.vo1d."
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

            val keepStandardStreaming = obj.optBoolean("keep_standard_streaming_apps", true)

            return CleanerPolicyConfig(
                policyVersion = obj.optString("policy_version", DEFAULT_POLICY_VERSION)
                    .trim().ifEmpty { DEFAULT_POLICY_VERSION },
                strictSafeOnlyDefault = obj.optBoolean("strict_safe_only_default", true),
                alwaysPreserveAuthorizedTvApp = obj.optBoolean("always_preserve_authorized_tv_app", true),
                // Quando keep_standard_streaming_apps = true, faz união com a whitelist segura padrão
                // para evitar que config remota esvazie a proteção; quando false (Modo Fábrica Enxuto),
                // não injeta Netflix/Spotify automaticamente.
                safeClientWhitelistPackages = readSet(
                    "safe_whitelist_packages",
                    "safe_client_whitelist_packages",
                    defaults = if (keepStandardStreaming) DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES else emptySet(),
                    unionWithDefaults = keepStandardStreaming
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
                ),
                keepStandardStreamingApps = keepStandardStreaming,
                autoBoostRamOnTvLaunch = obj.optBoolean("auto_boost_ram_on_tv_launch", true),
                autoBoostRamOnBoot = obj.optBoolean("auto_boost_ram_on_boot", true),
                detectHiddenIconlessApps = obj.optBoolean("detect_hidden_iconless_apps", true),
                realtimePackageShield = obj.optBoolean("realtime_package_shield", true),
                allowedFrontShortcutPackages = readSet(
                    "allowed_front_shortcut_packages",
                    defaults = emptySet(),
                    unionWithDefaults = false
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
 * Motor puro de classificação e proteção anti-brick do Limpar TV Turbo v4.1.
 * 100% determinístico e testável via JUnit sem dependências de Android.
 */
object DeviceCleanerPolicy {

    const val HIDDEN_ICONLESS_REASON =
        "App oculto sem ícone na tela (comportamento típico de adware/vírus em segundo plano)"

    fun matchesKnownRisk(packageName: String, policy: CleanerPolicyConfig = CleanerPolicyConfig()): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false
        if (policy.knownRiskPackages.any { it.equals(pkg, ignoreCase = true) }) return true
        val lower = pkg.lowercase()
        return policy.knownRiskPrefixes.any { prefix -> lower.startsWith(prefix.lowercase()) }
    }

    /**
     * Verifica se um pacote pertence à whitelist inviolável:
     * - Em Modo Fábrica Enxuto (`keepStandardStreamingApps = false`): preserva exclusivamente
     *   anti-brick, launcher atual, teclado ativo, TV autorizada, `allowedFrontShortcutPackages`
     *   e apps de sistema legítimos (não droppers).
     * - Em Modo Padrão (`keepStandardStreamingApps = true`): preserva também streamings oficiais
     *   (`DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES` e `safeClientWhitelistPackages`).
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
        if (policy.allowedFrontShortcutPackages.any { it.trim() == pkg }) return true

        if (policy.keepStandardStreamingApps) {
            if (CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.contains(pkg)) return true
            if (policy.safeClientWhitelistPackages.any { it.trim() == pkg }) return true
        }

        // Apps de sistema legítimos que NÃO sejam droppers conhecidos são intocáveis
        if (isSystemApp && !matchesKnownRisk(pkg, policy)) return true
        return false
    }

    /**
     * Decide se o processo em segundo plano de um pacote pode ser encerrado (`killBackgroundProcesses`)
     * para liberar RAM sem risco de brick nem interrupção do app de TV atual.
     *
     * Nunca encerra: núcleo Android anti-brick, próprio NewLauncher, launcher atual, teclado ativo,
     * app de TV ativo no momento, apps desabilitados ou serviços legítimos do sistema.
     * Encerra: todos os apps de terceiros de usuário ociosos (inclusive streamings em background)
     * e qualquer pacote de risco conhecido.
     */
    fun isBackgroundProcessKillable(
        info: InstalledPackageInfo,
        activeTvPackage: String? = null,
        selfPackageName: String = "com.newlauncher.tv",
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): Boolean {
        val pkg = info.packageName.trim()
        if (pkg.isEmpty() || !info.isEnabled) return false
        if (pkg == selfPackageName.trim()) return false
        if (CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.contains(pkg)) return false
        if (info.isCurrentLauncher || info.isActiveIme) return false
        if (!activeTvPackage.isNullOrBlank() && pkg == activeTvPackage.trim()) return false
        if (info.isSystemApp && !matchesKnownRisk(pkg, policy)) return false
        return true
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

        // Precedência absoluta: whitelist anti-brick + launcher/teclado + TV autorizada + atalhos escolhidos
        // (+ streamings padrão quando keepStandardStreamingApps = true)
        val unconditionallySafe =
            CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.contains(pkg) ||
                info.isCurrentLauncher ||
                info.isActiveIme ||
                (policy.alwaysPreserveAuthorizedTvApp && authorizedTvPackages.any { it.trim() == pkg }) ||
                policy.allowedFrontShortcutPackages.any { it.trim() == pkg } ||
                (
                    policy.keepStandardStreamingApps && (
                        CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.contains(pkg) ||
                            policy.safeClientWhitelistPackages.any { it.trim() == pkg }
                        )
                    )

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

        // Heurística de Vírus Oculto (sem ícone no launcher)
        if (!info.hasLauncherActivity && policy.detectHiddenIconlessApps) {
            val requestsBoot = info.requestedPermissions.any {
                it.equals("android.permission.RECEIVE_BOOT_COMPLETED", ignoreCase = true) ||
                    it.endsWith(".BOOT_COMPLETED", ignoreCase = true)
            }
            val bootBonus = if (requestsBoot) 5 else 0
            val permBonus = dangerousPerms.size * 3
            val hiddenScore = (85 + bootBonus + permBonus).coerceAtMost(99)
            return DetectedThreat(
                packageName = pkg,
                label = info.label.ifBlank { pkg },
                category = ThreatCategory.UNTRUSTED_THIRD_PARTY,
                riskScore = hiddenScore,
                dangerousPermissions = dangerousPerms,
                isSystemApp = false,
                reason = HIDDEN_ICONLESS_REASON
            )
        }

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
