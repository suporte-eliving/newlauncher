package com.newlauncher.tv.cleaner

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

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
    val hasLauncherActivity: Boolean = true,
    val isInstalledIme: Boolean = false,
    val hasDisabledLauncherActivity: Boolean = false,
    val grantedHighRiskPermissions: Set<String> = emptySet(),
    val embeddedProxySdkIndicators: List<String> = emptyList()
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
    val allowedFrontShortcutPackages: Set<String> = emptySet(),
    val firmwareProtectedAntiBrickPrefixes: Set<String> = FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES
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
            .put("firmware_protected_anti_brick_prefixes", JSONArray(firmwareProtectedAntiBrickPrefixes.sorted()))
            .toString()
    }

    companion object {
        const val DEFAULT_POLICY_VERSION = "4.1.0"

        /**
         * Whitelist absoluta anti-brick multi-marca do firmware Android TV / TV Box / Fire OS + plataforma (97 pacotes).
         * JAMAIS pode ser sobrescrita ou removida por política remota.
         * Zero colisão com `com.rockchip.update`, `com.softwinner.update`, YouTube ou Prime Video (Modo Fábrica Enxuto).
         */
        val FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES: Set<String> = setOf(
            // 19 pacotes núcleo originais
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
            "com.tvguard.vpn",
            // 78 pacotes multi-marca (AOSP/Google TV/Amlogic/Rockchip/Allwinner/MediaTek/Xiaomi/Fire TV)
            "com.android.bluetooth",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.providers.tv",
            "com.android.providers.media.module",
            "com.google.android.providers.media.module",
            "com.android.networkstack",
            "com.google.android.networkstack",
            "com.android.captiveportallogin",
            "com.google.android.captiveportallogin",
            "com.android.keychain",
            "com.android.certinstaller",
            "com.android.ext.services",
            "com.google.android.ext.services",
            "com.android.se",
            "com.android.shell",
            "com.android.tv",
            "com.android.tv.launcher",
            "com.google.android.gsf",
            "com.google.android.gsf.login",
            "com.google.android.apps.tv.launcherx",
            "com.google.android.tvlauncher",
            "com.google.android.leanbacklauncher",
            "com.google.android.tvrecommendations",
            "com.google.android.apps.mediashell",
            "com.google.android.katniss",
            "com.google.android.tv.remote.service",
            "com.google.android.inputmethod.latin",
            "com.google.android.tts",
            "com.google.android.backdrop",
            "com.droidlogic",
            "com.droidlogic.tv.settings",
            "com.droidlogic.tv.settings.resoverlay",
            "com.droidlogic.overlay",
            "com.droidlogic.BluetoothRemote",
            "com.droidlogic.inputmethod.remote",
            "com.droidlogic.tvinput",
            "com.droidlogic.tvprovider.overlay",
            "com.droidlogic.appinstall",
            "com.rockchip.launcher",
            "com.rockchip.settings",
            "com.rockchip.drmservice",
            "com.rockchip.gpu",
            "com.rockchip.usb.bridge",
            "com.rockchip.accessory",
            "com.softwinner.launcher",
            "com.softwinner.remotelauncher",
            "com.softwinner.settings",
            "com.softwinner.setting",
            "com.softwinner.display",
            "com.softwinner.TvdVideo",
            "com.mediatek.wwtv.tvcenter",
            "com.xiaomi.mitv.res",
            "com.xiaomi.mitv.settings",
            "com.xiaomi.mitv.systemui",
            "com.xiaomi.mitv.providers.settings",
            "com.xiaomi.mitv.tvplayer",
            "com.xiaomi.tv.settings",
            "com.xiaomi.bluetooth",
            "com.mitv.tvhome",
            "com.mitv.tvhome.atv",
            "com.mitv.codec.update",
            "com.amazon.tv.launcher",
            "com.amazon.firehomestarter",
            "com.amazon.tv.settings",
            "com.amazon.tv.settings.v2",
            "com.amazon.tv.settings.core",
            "com.amazon.tv.ime",
            "com.amazon.tv.oobe",
            "com.amazon.tv.notices",
            "com.amazon.dcp",
            "com.amazon.device.settings",
            "com.amazon.device.setup",
            "com.amazon.device.software.ota",
            "com.amazon.imp",
            "com.amazon.venezia",
            "com.amazon.webview",
            "com.amazon.webview.client"
        )

        /**
         * Prefixos imutáveis anti-brick multi-marca (31 prefixos OEM/SoC/Smart TV).
         * Nunca inclui `com.google.android.`, `com.amazon.`, `com.rockchip.` ou `com.softwinner.` abertos,
         * preservando o Modo Fábrica Enxuto e a detecção de droppers OTA (`com.rockchip.update`, `com.softwinner.update`).
         */
        val FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES: Set<String> = setOf(
            "com.droidlogic.",
            "com.amlogic.",
            "android.rockchip.",
            "com.mediatek.",
            "com.realtek.",
            "com.tanix.",
            "com.ugoos.",
            "com.beelink.",
            "com.mecool.",
            "com.nvidia.shieldtech",
            "com.xiaomi.mitv.",
            "com.xiaomi.tv.",
            "com.mitv.",
            "com.amazon.tv.",
            "com.amazon.device.",
            "com.amazon.webview.",
            "com.intelbras.",
            "com.elsys.",
            "com.seirobotics.",
            "com.homatics.",
            "com.aquario.",
            "com.btv.",
            "com.htv.",
            "com.tcl.",
            "com.semp.",
            "org.droidtv.",
            "com.tpv.",
            "com.sony.dtv.",
            "com.hisense.",
            "com.philco.",
            "com.skyworth."
        )

        internal val FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES_LOWER: Set<String> =
            FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES.map { it.lowercase(Locale.ROOT) }.toSet()

        internal val FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES_LOWER: Set<String> =
            FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES.map { it.lowercase(Locale.ROOT) }.toSet()

        /**
         * Whitelist padrão de aplicativos legítimos do cliente BR + Global (72 pacotes).
         * Preservados automaticamente quando `keepStandardStreamingApps = true`.
         */
        val DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES: Set<String> = setOf(
            // 20 pacotes originais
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
            "com.tvguard.vpn",
            // 22 streaming global, Fire TV, SmartTube e players locais
            "org.smarttube.stable",
            "org.smarttube.beta",
            "com.teamsmart.videomanager.tv",
            "com.amazon.firetv.youtube",
            "com.amazon.avod",
            "com.amazon.firebat",
            "com.disney.starplus",
            "com.apple.atve.androidtv.appletv",
            "com.apple.atve.amazon.appletv",
            "com.apple.atve.android.appletv",
            "com.apple.atve.sony.appletv",
            "com.cbs.ca",
            "com.cbs.app",
            "com.cbs.ott",
            "com.crunchyroll.crunchyroid",
            "tv.pluto.android",
            "com.viki.android",
            "tv.twitch.android.app",
            "com.samsung.android.tvplus",
            "com.plexapp.android",
            "org.xbmc.kodi",
            "com.stremio.one",
            // 16 streaming e TV por assinatura no Brasil
            "com.mercadolibre.android.mplay_tv",
            "com.mercadolibre",
            "br.com.claro.now.smarttvclient",
            "br.com.netcombo.now",
            "com.tid.enjoy",
            "br.com.skymais",
            "com.directv.dtvlatam",
            "br.tv.horizonte.android.premierefc",
            "com.globo.muuandroidv1",
            "br.telecine.androidtv",
            "br.com.telecineplay.android",
            "com.mobilus.recordplay.tv",
            "com.mobilus.recordplay",
            "br.com.sbt.mais",
            "br.com.band.guiatv",
            "br.com.encripta.looke",
            // 8 streaming de áudio
            "deezer.android.tv",
            "deezer.android.app",
            "com.amazon.music.tv",
            "com.amazon.mp3",
            "com.google.android.youtube.tvmusic",
            "com.google.android.apps.youtube.music",
            "com.aspiro.tidal",
            "com.apple.android.music",
            // 6 utilitários e navegadores legítimos de TV
            "com.esaba.downloader",
            "com.yablio.sendfilestotv",
            "com.lonelycatgames.Xplore",
            "com.phlox.tvwebbrowser",
            "com.tcl.browser",
            "com.amazon.cloud9"
        )

        internal val DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES_LOWER: Set<String> =
            DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES.map { it.lowercase(Locale.ROOT) }.toSet()

        /**
         * Pacotes conhecidos de malware, adware, BADBOX 1/2/3, XCPE, Vo1d, proxyware e droppers FOTA (90 pacotes).
         */
        val DEFAULT_KNOWN_RISK_PACKAGES: Set<String> = setOf(
            // 43 pacotes originais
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
            "com.ram.booster.pro",
            // 42 pacotes reais 2023–2026 (XCPE, BADBOX, Vo1d, Proxyware real, FOTA, Fake Cleaners, Lojas piratas)
            "x.cpe",
            "com.oemservice",
            "com.debby.devour",
            "com.asshow.asshow",
            "com.mozgame.atask.task.ltask",
            "com.abc.nexus",
            "com.mz.sdk",
            "com.hs.cld.Main",
            "com.oem.qa",
            "com.android.vo1d",
            "com.brd.earnrewards",
            "com.iproyal.android",
            "com.free.iproyal",
            "com.pawns.app",
            "com.app.repocket",
            "com.traffmonetizer.client",
            "com.peer2profit.bagent",
            "com.packetshare.app",
            "com.packetshare.appv2",
            "com.earn_fm.app",
            "com.bytelixir.blapp",
            "io.getgrass.www",
            "com.uprock.mining",
            "com.bytecrafted.wipter",
            "com.proxylite.app",
            "com.mysterium.node",
            "network.mysterium.vpn",
            "com.abupdate.fota_demo_iot",
            "com.fota.wirelessupdate",
            "com.sunvov.ota",
            "com.nb.fota",
            "cm.aptoidetv.pt",
            "com.happymod.apk",
            "com.mobile.indiapp",
            "com.noxgroup.app.cleaner",
            "com.cleanteam.oneboost",
            "com.cleaner.booster.battery.security.master",
            "com.supercleaner.antivirus.filemanager",
            "com.securityantiviruscleanermaster360",
            "com.video.fun.app",
            "com.mobdro.android",
            "com.baidu.searchbox",
            // 5 parasitas reais de fábrica / lojas piratas / AirPlay & DLNA (v4.3.3)
            "com.charon.rocketfly",
            "com.simple.appstore.flymarket",
            "com.waxrain.airplaydmr",
            "com.rockchips.mediacenter",
            "com.rockchips.dlna"
        )

        /**
         * Prefixos de pacotes maliciosos / adware / proxyware SDKs / FOTA droppers conhecidos (46 prefixos).
         */
        val DEFAULT_KNOWN_RISK_PREFIXES: Set<String> = setOf(
            // 22 prefixos originais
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
            "com.vo1d.",
            // 24 prefixos novos (BADBOX, FOTA, Proxyware SDKs/apps, Fake Cleaners, Adware)
            "com.google.system.",
            "com.abupdate.",
            "com.fota.",
            "com.sunvov.",
            "com.nb.fota.",
            "com.brd.earn",
            "com.pawns.",
            "com.packetshare.",
            "com.earn_fm.",
            "com.earnfm.",
            "com.bytelixir.",
            "io.getgrass.",
            "com.uprock.",
            "com.proxylite.",
            "com.castar.",
            "com.packet.sdk.",
            "com.mysterium.",
            "network.mysterium.",
            "com.qihoo360.",
            "com.happymod.",
            "com.noxgroup.",
            "com.cleanteam.",
            "com.mobdro.",
            "com.baidu."
        )

        /**
         * Permissões invasivas usadas no score de risco (13 permissões).
         */
        val DEFAULT_HIGH_RISK_PERMISSIONS: Set<String> = setOf(
            "android.permission.SYSTEM_ALERT_WINDOW",
            "android.permission.BIND_ACCESSIBILITY_SERVICE",
            "android.permission.REQUEST_INSTALL_PACKAGES",
            "android.permission.READ_SMS",
            "android.permission.RECEIVE_SMS",
            "android.permission.PACKAGE_USAGE_STATS",
            "android.permission.BIND_DEVICE_ADMIN",
            "android.permission.INSTALL_PACKAGES",
            "android.permission.DELETE_PACKAGES",
            "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
            "android.permission.WRITE_SETTINGS",
            "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
            "android.permission.ACCESS_BACKGROUND_LOCATION"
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
                ),
                firmwareProtectedAntiBrickPrefixes = readSet(
                    "firmware_protected_anti_brick_prefixes",
                    defaults = FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES,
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
 * Motor puro de classificação e proteção anti-brick multi-marca do Limpar TV Turbo v4.3.3.
 * 100% determinístico, case-insensitive e testável via JUnit sem dependências de Android.
 */
object DeviceCleanerPolicy {

    const val HIDDEN_ICONLESS_REASON =
        "App oculto sem ícone na tela (comportamento típico de adware/vírus em segundo plano)"

    const val SELF_HIDDEN_LAUNCHER_REASON =
        "App ocultou o próprio ícone após a instalação (técnica típica de adware/BADBOX)"

    const val EMBEDDED_PROXYWARE_SDK_REASON =
        "SDK de proxy residencial oculto detectado"

    /**
     * Apps essenciais do cliente que JAMAIS aparecem para apagar na limpeza rápida
     * (UniTV, YouTube, Netflix e o próprio NewLauncher — além do App de TV configurado no painel).
     */
    val CORE_PRESERVED_CLIENT_APPS: Set<String> = setOf(
        "com.global.unitviptv",
        "com.google.android.youtube.tv",
        "com.google.android.youtube",
        "com.google.android.youtube.tvkids",
        "com.google.android.apps.youtube.kids",
        "com.google.android.youtube.tvmusic",
        "com.google.android.apps.youtube.music",
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "org.smarttube.stable",
        "org.smarttube.beta",
        "com.amazon.firetv.youtube",
        "com.netflix.ninja",
        "com.netflix.mediaclient",
        "com.newlauncher.tv",
        "com.tvguard.launcher",
        "com.tvguard.vpn"
    )

    private val CORE_PRESERVED_CLIENT_APPS_LOWER: Set<String> =
        CORE_PRESERVED_CLIENT_APPS.map { it.lowercase(Locale.ROOT) }.toSet()

    /**
     * Decide se um app instalado deve ficar **intocável e oculto da lista de remoção rápida**
     * do modal "Limpar e Proteger TV" (v4.3.4):
     * - Protege sempre: anti-brick multi-marca, launcher atual, teclado ativo/instalado,
     *   App de TV autorizado do cliente, UniTV, YouTube, Netflix, atalhos frontais liberados
     *   e apps de sistema legítimos.
     * - Tudo o mais (apps extras pesados, lojas piratas, AirPin, Aptoide, CleanUp, FlyMarket,
     *   adware/vírus desconhecidos) retorna `false` e já vem **pré-selecionado para apagar**.
     */
    fun isProtectedFromCleanerRemovalList(
        packageName: String,
        authorizedTvPackages: Set<String> = emptySet(),
        isSystemApp: Boolean = false,
        isCurrentLauncher: Boolean = false,
        isActiveIme: Boolean = false,
        isInstalledIme: Boolean = false,
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return true
        val lower = pkg.lowercase(Locale.ROOT)
        if (matchesAntiBrickProtection(pkg, policy)) return true
        if (isCurrentLauncher || isActiveIme || isInstalledIme) return true
        if (lower in CORE_PRESERVED_CLIENT_APPS_LOWER) return true
        if (authorizedTvPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
        if (policy.allowedFrontShortcutPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
        if (isSystemApp && !matchesKnownRisk(pkg, policy)) return true
        return false
    }

    val EMBEDDED_PROXYWARE_NATIVE_LIB_PREFIXES: List<String> = listOf(
        "liblum_sdk",
        "libbright_sdk",
        "libpacket_sdk",
        "libpacketsdk",
        "libcastar",
        "libipidea",
        "libinfatica",
        "libhoneygain",
        "libanl"
    )

    val EMBEDDED_PROXYWARE_COMPONENT_PREFIXES: List<String> = listOf(
        "com.packet.sdk.",
        "com.castar.",
        "com.luminati.",
        "com.brightdata.",
        "com.ipidea.",
        "com.infatica.",
        "com.honeygain.",
        "com.traffmonetizer.",
        "com.peer2profit."
    )

    val VO1D_INDICATOR_PATHS: List<String> = listOf(
        "/system/xbin/vo1d",
        "/system/xbin/wd",
        "/system/bin/debuggerd_real"
    )

    val BADBOX_INDICATOR_PATHS: List<String> = listOf(
        "/data/system/Corejava"
    )

    val BB2DOOR_INDICATOR_PATHS: List<String> = listOf(
        "/system/lib/libanl.so",
        "/system/lib64/libanl.so"
    )

    /**
     * Verifica de forma estritamente **case-insensitive** se o pacote pertence à proteção
     * anti-brick multi-marca (97 pacotes exatos + 31 prefixos OEM/SoC/Smart TV).
     */
    fun matchesAntiBrickProtection(
        packageName: String,
        policy: CleanerPolicyConfig = CleanerPolicyConfig()
    ): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false
        val lower = pkg.lowercase(Locale.ROOT)
        if (lower in CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES_LOWER) return true
        if (CleanerPolicyConfig.FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES_LOWER.any { lower.startsWith(it) }) {
            return true
        }
        return policy.firmwareProtectedAntiBrickPrefixes.any { prefix ->
            val p = prefix.trim().lowercase(Locale.ROOT)
            p.isNotEmpty() && lower.startsWith(p)
        }
    }

    /**
     * Detector puro (zero-root) de SDKs de proxyware residencial embutidos em apps repackaged
     * via nomes de bibliotecas `.so` em `nativeLibraryDir` e classes de `services`/`receivers`.
     */
    fun detectEmbeddedProxywareIndicators(
        nativeLibNames: Collection<String>,
        componentClassNames: Collection<String>
    ): List<String> {
        val hits = LinkedHashSet<String>()
        for (rawLib in nativeLibNames) {
            val name = rawLib.trim()
            if (name.isEmpty()) continue
            val lower = name.lowercase(Locale.ROOT)
            if (EMBEDDED_PROXYWARE_NATIVE_LIB_PREFIXES.any { lower.startsWith(it) }) {
                hits.add("so:$name")
            }
        }
        for (rawComponent in componentClassNames) {
            val comp = rawComponent.trim()
            if (comp.isEmpty()) continue
            val lower = comp.lowercase(Locale.ROOT)
            if (EMBEDDED_PROXYWARE_COMPONENT_PREFIXES.any { lower.startsWith(it) }) {
                hits.add("comp:$comp")
            }
        }
        return hits.toList()
    }

    /**
     * Avalia sinais somente-leitura (zero-root, zero risco de brick) de comprometimento de firmware
     * por Vo1d, BADBOX, BB2DOOR, ROM `test-keys` e vetor Kimwolf (ADB TCP exposto).
     */
    fun evaluateFirmwareCompromiseSignals(
        existingPaths: Collection<String>,
        buildTags: String?,
        adbEnabled: Boolean,
        adbTcpPort: Int?,
        adbSecure: String?
    ): List<String> {
        val signals = LinkedHashSet<String>()
        val pathSet = existingPaths.map { it.trim() }.toSet()

        for (p in VO1D_INDICATOR_PATHS) {
            if (pathSet.contains(p)) signals.add("VO1D_FIRMWARE_INDICATOR:$p")
        }
        for (p in BADBOX_INDICATOR_PATHS) {
            if (pathSet.contains(p)) signals.add("BADBOX_FIRMWARE_INDICATOR:$p")
        }
        for (p in BB2DOOR_INDICATOR_PATHS) {
            if (pathSet.contains(p)) signals.add("BB2DOOR_LIB_INDICATOR:$p")
        }
        if (!buildTags.isNullOrBlank() && buildTags.contains("test-keys", ignoreCase = true)) {
            signals.add("UNVERIFIED_ROM_TEST_KEYS")
        }
        val tcpExposed = adbTcpPort != null && adbTcpPort > 0
        val insecureAdb = adbSecure?.trim() == "0"
        if (adbEnabled && (tcpExposed || insecureAdb)) {
            val detail = buildList {
                if (tcpExposed) add("tcp_port=$adbTcpPort")
                if (insecureAdb) add("ro.adb.secure=0")
            }.joinToString(",")
            signals.add("KIMWOLF_ADB_EXPOSED:$detail")
        }
        return signals.toList()
    }

    fun matchesKnownRisk(packageName: String, policy: CleanerPolicyConfig = CleanerPolicyConfig()): Boolean {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false
        if (policy.knownRiskPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
        val lower = pkg.lowercase(Locale.ROOT)
        return policy.knownRiskPrefixes.any { prefix ->
            val p = prefix.trim().lowercase(Locale.ROOT)
            p.isNotEmpty() && lower.startsWith(p)
        }
    }

    /**
     * Verifica de forma **case-insensitive** se um pacote pertence à whitelist inviolável:
     * - Em Modo Fábrica Enxuto (`keepStandardStreamingApps = false`): preserva exclusivamente
     *   anti-brick multi-marca, launcher atual, teclado ativo, TV autorizada, `allowedFrontShortcutPackages`
     *   e apps de sistema legítimos (não droppers).
     * - Em Modo Padrão (`keepStandardStreamingApps = true`): preserva também os 72 apps oficiais BR/Global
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
        if (matchesAntiBrickProtection(pkg, policy)) return true
        if (isCurrentLauncher || isActiveIme) return true
        if (policy.alwaysPreserveAuthorizedTvApp &&
            authorizedTvPackages.any { it.trim().equals(pkg, ignoreCase = true) }
        ) {
            return true
        }
        if (policy.allowedFrontShortcutPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true

        if (policy.keepStandardStreamingApps) {
            val lower = pkg.lowercase(Locale.ROOT)
            if (lower in CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES_LOWER) return true
            if (policy.safeClientWhitelistPackages.any { it.trim().equals(pkg, ignoreCase = true) }) return true
        }

        // Apps de sistema legítimos que NÃO sejam droppers conhecidos são intocáveis
        if (isSystemApp && !matchesKnownRisk(pkg, policy)) return true
        return false
    }

    /**
     * Decide se o processo em segundo plano de um pacote pode ser encerrado (`killBackgroundProcesses`)
     * para liberar RAM sem risco de brick nem interrupção do app de TV atual.
     *
     * Nunca encerra: núcleo Android/OEM anti-brick multi-marca, próprio NewLauncher, launcher atual,
     * teclado ativo, app de TV ativo no momento, apps desabilitados ou serviços legítimos do sistema.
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
        if (pkg.equals(selfPackageName.trim(), ignoreCase = true)) return false
        if (matchesAntiBrickProtection(pkg, policy)) return false
        if (info.isCurrentLauncher || info.isActiveIme) return false
        if (!activeTvPackage.isNullOrBlank() && pkg.equals(activeTvPackage.trim(), ignoreCase = true)) return false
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
        val lower = pkg.lowercase(Locale.ROOT)

        // Precedência absoluta (case-insensitive): anti-brick multi-marca + launcher/teclado ativo
        // + TV autorizada + atalhos escolhidos (+ 72 apps oficiais quando keepStandardStreamingApps = true)
        val unconditionallySafe =
            matchesAntiBrickProtection(pkg, policy) ||
                info.isCurrentLauncher ||
                info.isActiveIme ||
                (policy.alwaysPreserveAuthorizedTvApp &&
                    authorizedTvPackages.any { it.trim().equals(pkg, ignoreCase = true) }) ||
                policy.allowedFrontShortcutPackages.any { it.trim().equals(pkg, ignoreCase = true) } ||
                (
                    policy.keepStandardStreamingApps && (
                        lower in CleanerPolicyConfig.DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES_LOWER ||
                            policy.safeClientWhitelistPackages.any { it.trim().equals(pkg, ignoreCase = true) }
                        )
                    )

        if (unconditionallySafe) return null

        val highRiskLower = policy.highRiskPermissions.map { it.trim().lowercase(Locale.ROOT) }.toSet()
        val dangerousPerms = info.requestedPermissions
            .filter { it.trim().lowercase(Locale.ROOT) in highRiskLower }
            .sorted()
        val grantedDangerousPerms = info.grantedHighRiskPermissions
            .filter { it.trim().lowercase(Locale.ROOT) in highRiskLower }
            .toSet()
        val grantedBonus = if (grantedDangerousPerms.isNotEmpty()) 8 else 0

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
                    riskScore = (95 + dangerousPerms.size + if (grantedDangerousPerms.isNotEmpty()) 2 else 0).coerceAtMost(100),
                    dangerousPermissions = dangerousPerms,
                    isSystemApp = false,
                    reason = "Aplicativo de risco ou adware conhecido"
                )
            }
        }

        // Apps de sistema legítimos (não droppers) são sempre preservados
        if (info.isSystemApp) return null

        // Detector Zero-Root de Proxyware SDK embutido em apps de usuário fora da whitelist
        if (info.embeddedProxySdkIndicators.isNotEmpty()) {
            val indicatorsSummary = info.embeddedProxySdkIndicators.take(2).joinToString(", ")
            return DetectedThreat(
                packageName = pkg,
                label = info.label.ifBlank { pkg },
                category = ThreatCategory.KNOWN_MALWARE_USER,
                riskScore = (97 + if (grantedDangerousPerms.isNotEmpty()) 2 else 0).coerceAtMost(100),
                dangerousPermissions = dangerousPerms,
                isSystemApp = false,
                reason = "$EMBEDDED_PROXYWARE_SDK_REASON ($indicatorsSummary)"
            )
        }

        // 3 Combos Comportamentais de Malware/Proxyware (+10 bônus)
        fun hasPerm(name: String): Boolean = info.requestedPermissions.any { it.equals(name, ignoreCase = true) }
        val hasInternet = hasPerm("android.permission.INTERNET")
        val hasBoot = hasPerm("android.permission.RECEIVE_BOOT_COMPLETED") ||
            info.requestedPermissions.any { it.endsWith(".BOOT_COMPLETED", ignoreCase = true) }

        val comboDropper = hasInternet &&
            (hasPerm("android.permission.REQUEST_INSTALL_PACKAGES") || hasPerm("android.permission.INSTALL_PACKAGES")) &&
            hasBoot
        val comboAdFraud = hasInternet &&
            (hasPerm("android.permission.SYSTEM_ALERT_WINDOW") || hasPerm("android.permission.BIND_ACCESSIBILITY_SERVICE")) &&
            !info.hasLauncherActivity
        val comboProxy247 = hasInternet &&
            hasBoot &&
            hasPerm("android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS") &&
            (hasPerm("android.permission.FOREGROUND_SERVICE") || hasPerm("android.permission.WAKE_LOCK")) &&
            !info.hasLauncherActivity

        val matchedCombos = buildList {
            if (comboDropper) add("Dropper")
            if (comboAdFraud) add("Ad-Fraud Oculto")
            if (comboProxy247) add("Proxy Residencial 24/7")
        }
        val comboBonus = if (matchedCombos.isNotEmpty()) 10 else 0

        // App auto-oculto: desabilitou programaticamente sua própria Activity de launcher -> score 98 imediato!
        if (!info.isInstalledIme && info.hasDisabledLauncherActivity && policy.detectHiddenIconlessApps) {
            return DetectedThreat(
                packageName = pkg,
                label = info.label.ifBlank { pkg },
                category = ThreatCategory.UNTRUSTED_THIRD_PARTY,
                riskScore = 98,
                dangerousPermissions = dangerousPerms,
                isSystemApp = false,
                reason = SELF_HIDDEN_LAUNCHER_REASON
            )
        }

        // Heurística de Vírus Oculto (sem ícone no launcher) — exclui teclados secundários (isInstalledIme == true)
        if (!info.hasLauncherActivity && !info.isInstalledIme && policy.detectHiddenIconlessApps) {
            val bootBonus = if (hasBoot) 5 else 0
            val permBonus = dangerousPerms.size * 3
            val hiddenScore = (85 + bootBonus + permBonus + grantedBonus + comboBonus).coerceAtMost(99)
            val reason = if (matchedCombos.isNotEmpty()) {
                "$HIDDEN_ICONLESS_REASON · Combo: ${matchedCombos.joinToString(", ")}"
            } else {
                HIDDEN_ICONLESS_REASON
            }
            return DetectedThreat(
                packageName = pkg,
                label = info.label.ifBlank { pkg },
                category = ThreatCategory.UNTRUSTED_THIRD_PARTY,
                riskScore = hiddenScore,
                dangerousPermissions = dangerousPerms,
                isSystemApp = false,
                reason = reason
            )
        }

        // Aplicativo terceiro de usuário fora da whitelist
        if (!policy.strictSafeOnlyDefault && dangerousPerms.isEmpty() && matchedCombos.isEmpty()) {
            return null
        }

        val score = (45 + dangerousPerms.size * 15 + grantedBonus + comboBonus).coerceAtMost(94)
        val reason = when {
            matchedCombos.isNotEmpty() ->
                "App fora da lista segura · Combo comportamental suspeito: ${matchedCombos.joinToString(", ")}"
            dangerousPerms.isNotEmpty() ->
                "App fora da lista segura com ${dangerousPerms.size} permissão(ões) invasiva(s)"
            else ->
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

        val unique = packages.distinctBy { it.packageName.trim().lowercase(Locale.ROOT) }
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
        durationMs: Int,
        firmwareCompromiseSignals: List<String> = emptyList()
    ): JSONObject {
        val safeMode = when (mode) {
            "DEVICE_OWNER_SILENT",
            "ACCESSIBILITY_AUTOMATED",
            "GUIDED_USER_UNINSTALL",
            "REMOTE_ASSISTED_PENDING",
            "CACHE_AND_PROCESS_ONLY" -> mode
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
            .put("firmware_compromise_signals", JSONArray(firmwareCompromiseSignals))
    }
}
