package com.newlauncher.tv.system

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.VpnService
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import com.newlauncher.smartvpn.engine.ServerSyncedClockProvider
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
import com.newlauncher.smartvpn.tunnel.AndroidPackageInspector
import com.newlauncher.smartvpn.tunnel.AndroidThirdPartyVpnDetector
import com.newlauncher.tv.BuildConfig
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.cleaner.DeviceCleanerEngine
import com.newlauncher.tv.core.DiagnosticEventLog
import com.newlauncher.tv.core.HardwareMemoryParser
import com.newlauncher.tv.storage.AppStorageAndUsageCollector
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.URL
import java.util.Collections
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.round

data class LatencySampleSummary(
    val medianMs: Long?,
    val jitterMs: Long?,
    val successCount: Int
)

/**
 * Coletor de Raio-X Remoto completo da TV Box (v4.4.0, 100% Zero-Root, Android 5–15).
 *
 * PRINCÍPIOS:
 * - Cada bloco é isolado com `runCatching` e timeout curto (jamais trava ou derruba o app);
 * - Toda sondagem de rede e teste de velocidade (1 MB) usa exclusivamente `DirectNetworkHttpClient`
 *   (fora da VPN);
 * - Segue exatamente o contrato oficial v4.4.0 de `POST /api/v1/device/diagnostics-report`.
 */
class DeviceDiagnosticsCollector(
    context: Context,
    private val directHttp: DirectNetworkHttpClient,
    private val store: DeviceCredentialsStore,
    private val appsRepo: InstalledAppsRepository,
    private val cleanerEngine: DeviceCleanerEngine,
    private val syncedClock: ServerSyncedClockProvider,
    private val eventLog: DiagnosticEventLog,
    private val storageCollector: AppStorageAndUsageCollector = AppStorageAndUsageCollector(context),
    private val ispBlockProbeProvider: ((tvAppPackage: String) -> IspBlockProbeSnapshot?)? = null,
    private val selfHealEventsProvider: (() -> Int)? = null
) {
    private val appContext = context.applicationContext
    private val packageInspector = AndroidPackageInspector(appContext)
    private val thirdPartyVpnDetector = AndroidThirdPartyVpnDetector(appContext)

    fun collectDiagnosticsPayload(
        snapshot: SmartConnectionSnapshot,
        tvAppPackage: String,
        fallbackPrimaryDownloadPackage: String = "",
        isScreenOnFallback: Boolean = true,
        includeSpeedtest: Boolean = true,
        triggeredBy: String = "REMOTE_COMMAND",
        commandId: String? = null
    ): JSONObject {
        val nowMs = syncedClock.nowEpochMs()
        val serverBase = store.getServerUrl().trim().removeSuffix("/")
        val deviceToken = store.getDeviceToken()

        // 1. Rede física, Wi-Fi, IPv4/IPv6, DNS, Latência e Speedtest sob demanda
        val net = runCatching { directHttp.inspectPhysicalNetwork() }.getOrNull()
        val ipFlags = inspectIpStackSafely()
        val wifiExtras = inspectWifiExtrasSafely(net?.medium == PhysicalMedium.WIFI)
        val serverHost = runCatching { URL(serverBase).host }.getOrNull().orEmpty()
        val dnsOk = checkDnsSafely(serverHost)
        val latencySummary = measureServerLatencySafely(serverBase)
        val downloadMbps = if (includeSpeedtest && deviceToken.isNotBlank() && serverBase.isNotBlank()) {
            measureDownloadSpeedMbpsSafely(serverBase, deviceToken)
        } else {
            null
        }
        val thirdPartyVpnActive = runCatching {
            thirdPartyVpnDetector.detect(ownTunnelActive = snapshot.vpnActive).isActive
        }.getOrDefault(false)
        val vpnPermissionGranted = runCatching { VpnService.prepare(appContext) == null }.getOrDefault(false)
        val internetOk = (latencySummary.medianMs != null) || (net?.hasInternet == true)

        // 2. Hardware & Sistema (com detecção explícita de RAM e Storage falsificados!)
        val has64BitAbi = Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()
        val ram = readRealRamSafely(has64BitAbi)
        val (storageTotalMb, storageFreeMb) = readStorageDataMbSafely()
        val storageSpoofed = HardwareMemoryParser.isStorageSpoofed(storageTotalMb, has64BitAbi)
        val uptimeSec = runCatching { SystemClock.elapsedRealtime() / 1_000L }.getOrDefault(0L).coerceAtLeast(0L)
        val clockSkewSec = computeClockSkewSeconds(syncedClock)
        val timezoneId = runCatching { TimeZone.getDefault().id }.getOrDefault("UTC")
        val isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        val isDefaultHome = runCatching { appsRepo.isDefaultHomeLauncher() }.getOrDefault(false)
        val currentHomePackage = resolveCurrentHomePackageSafely()
        val installNonMarketApps = readInstallNonMarketAppsFlag(appContext)
        val isScreenOn = readIsScreenOn(appContext, isScreenOnFallback)

        // 3. App de TV, assinatura instalada, apps de terceiros (até 40), parasitas e sinais de firmware
        val effectiveTvPkg = resolveEffectiveTvPackage(
            configured = tvAppPackage,
            primaryDownload = fallbackPrimaryDownloadPackage,
            activeTv = snapshot.activeTvPackage
        )
        val tvInstalled = effectiveTvPkg.isNotBlank() && runCatching { appsRepo.isPackageInstalled(effectiveTvPkg) }.getOrDefault(false)
        val tvVersionName = if (tvInstalled) runCatching { appsRepo.getPackageVersionName(effectiveTvPkg) }.getOrNull().orEmpty() else ""
        val tvVersionCode = if (tvInstalled) runCatching { appsRepo.getPackageVersionCode(effectiveTvPkg) }.getOrDefault(0) else 0
        val tvCertSha256 = if (tvInstalled) {
            runCatching { packageInspector.getSigningCertificateSha256(effectiveTvPkg)?.lowercase(Locale.US) }.getOrNull().orEmpty()
        } else {
            ""
        }

        val thirdPartyAppsArr = collectThirdPartyAppsJson(effectiveTvPkg, MAX_THIRD_PARTY_APPS)
        val scanSummary = runCatching { cleanerEngine.scanDevice() }.getOrNull()
        val activeParasitesArr = JSONArray().apply {
            val pkgs = LinkedHashSet<String>()
            scanSummary?.removableUserThreats?.forEach { pkgs.add(it.packageName) }
            scanSummary?.firmwareDroppers?.forEach { pkgs.add(it.packageName) }
            pkgs.forEach { put(it) }
        }
        val systemDroppersArr = JSONArray().apply {
            scanSummary?.firmwareDroppers?.forEach { put(it.packageName) }
        }
        val firmwareSignalsArr = JSONArray().apply {
            runCatching { cleanerEngine.scanFirmwareCompromiseSignals() }
                .getOrDefault(emptyList())
                .forEach { put(it) }
        }

        // 4. [v5.0.0] Blindagem, Top 15 Storage/Cache, Sonda de Bloqueio de Operadora (DNS vs DoH) e Logs internos
        val accessibilityEnabled = runCatching {
            NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        }.getOrDefault(false)
        val usageStatsEnabled = runCatching { storageCollector.hasUsageStatsPermission() }.getOrDefault(false)
        val quarantineEnabled = store.isQuarantineEnabled()
        val quarantinedPackagesArr = JSONArray().apply {
            store.getQuarantinedPackages().forEach { put(it) }
        }
        val quarantineBlocksCount = store.getQuarantineBlocksCount()
        val dnsShieldEnabled = store.isDnsShieldEnabled()
        val tvAppSelfHealEvents = runCatching {
            selfHealEventsProvider?.invoke() ?: store.getTvAppSelfHealEventsCount()
        }.getOrDefault(0).coerceAtLeast(0)

        val storageTopAppsList = runCatching {
            storageCollector.collectTopApps(
                tvAppPackage = effectiveTvPkg,
                cleanerPolicy = cleanerEngine.getCurrentPolicy(),
                nowMs = nowMs
            )
        }.getOrDefault(emptyList())
        val storageTopAppsArr = AppStorageAndUsageCollector.toJsonArray(storageTopAppsList)

        val ispProbeSnapshot = runCatching { ispBlockProbeProvider?.invoke(effectiveTvPkg) }.getOrNull()
        val ispProbeJson = ispProbeSnapshot?.let { buildIspBlockProbeJson(it) }

        val recentEventsArr = eventLog.toJsonArray(DiagnosticEventLog.MAX_ENTRIES)

        return JSONObject().apply {
            put("triggered_by", triggeredBy)
            put("collected_at", DiagnosticEventLog.formatIsoUtc(nowMs))
            if (!commandId.isNullOrBlank()) {
                put("command_id", commandId)
            }
            // Rede
            put("network_type", net?.medium?.name ?: PhysicalMedium.NONE.name)
            put("wifi_rssi", net?.wifiRssiDbm ?: JSONObject.NULL)
            put("wifi_link_speed_mbps", wifiExtras.first ?: JSONObject.NULL)
            put("wifi_frequency_mhz", wifiExtras.second ?: JSONObject.NULL)
            put("local_ip", net?.localIp.orEmpty())
            put("has_ipv4", ipFlags.first)
            put("has_ipv6", ipFlags.second)
            put("dns_ok", dnsOk)
            put("internet_ok", internetOk)
            put("tv_endpoint_ok", snapshot.directOk)
            put("server_latency_ms", latencySummary.medianMs ?: JSONObject.NULL)
            put("jitter_ms", latencySummary.jitterMs ?: JSONObject.NULL)
            put("download_mbps", downloadMbps ?: JSONObject.NULL)
            put("third_party_vpn_active", thirdPartyVpnActive)
            put("vpn_permission_granted", vpnPermissionGranted)
            // Hardware & Sistema
            put("ram_total_mb", ram.totalMb)
            put("ram_free_mb", ram.freeMb)
            put("ram_spoofed", ram.spoofedDetected)
            put("storage_total_mb", storageTotalMb)
            put("storage_free_mb", storageFreeMb)
            put("storage_spoofed", storageSpoofed)
            put("uptime_sec", uptimeSec)
            put("clock_skew_sec", clockSkewSec)
            put("timezone_id", timezoneId)
            put("is_device_owner", isDeviceOwner)
            put("is_default_home", isDefaultHome)
            put("current_home_package", currentHomePackage)
            put("install_non_market_apps", installNonMarketApps)
            put("is_screen_on", isScreenOn)
            put("android_version", Build.VERSION.RELEASE ?: "")
            put("api_level", Build.VERSION.SDK_INT)
            put("launcher_version", BuildConfig.VERSION_NAME)
            put("launcher_version_code", BuildConfig.VERSION_CODE)
            // App de TV & Apps
            put("tv_app_package", effectiveTvPkg)
            put("tv_app_installed", tvInstalled)
            put("tv_app_version", tvVersionName)
            put("tv_app_version_code", tvVersionCode)
            put("tv_app_cert_sha256", tvCertSha256)
            put("third_party_apps", thirdPartyAppsArr)
            put("active_parasites", activeParasitesArr)
            put("system_droppers", systemDroppersArr)
            put("firmware_compromise_signals", firmwareSignalsArr)
            // Logs internos
            put("recent_events", recentEventsArr)
            // [v5.0.0] Blindagem, Quarentena, Armazenamento Top 15, Auto-Cura e Bloqueio de Operadora
            put("accessibility_enabled", accessibilityEnabled)
            put("usage_stats_enabled", usageStatsEnabled)
            put("quarantine_enabled", quarantineEnabled)
            put("quarantined_packages", quarantinedPackagesArr)
            put("quarantine_blocks_count", quarantineBlocksCount)
            put("dns_shield_enabled", dnsShieldEnabled)
            put("tv_app_self_heal_events", tvAppSelfHealEvents)
            put("storage_top_apps", storageTopAppsArr)
            if (ispProbeSnapshot != null && ispProbeJson != null) {
                put("isp_block_probe", ispProbeJson)
                put("isp_block_suspected", ispProbeSnapshot.dnsHijackSuspected || (ispProbeSnapshot.controlPlaneOk && !ispProbeSnapshot.directTvOk))
                put("isp_block_evidence_code", ispProbeSnapshot.evidenceCode)
                put("dns_system_ips", JSONArray(ispProbeSnapshot.dnsSystemIps))
                put("dns_doh_ips", JSONArray(ispProbeSnapshot.dnsDohIps))
            }
        }
    }

    private fun resolveEffectiveTvPackage(
        configured: String,
        primaryDownload: String,
        activeTv: String?
    ): String {
        val c = configured.trim()
        val p = primaryDownload.trim()
        val a = activeTv?.trim().orEmpty()
        return when {
            c.isNotEmpty() && runCatching { appsRepo.isPackageInstalled(c) }.getOrDefault(false) -> c
            p.isNotEmpty() && runCatching { appsRepo.isPackageInstalled(p) }.getOrDefault(false) -> p
            a.isNotEmpty() -> a
            c.isNotEmpty() -> c
            else -> p
        }
    }

    private fun inspectIpStackSafely(): Pair<Boolean, Boolean> {
        var hasV4 = false
        var hasV6 = false
        runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return@runCatching
            for (iface in Collections.list(interfaces)) {
                if (!iface.isUp || iface.isLoopback) continue
                val n = iface.name.orEmpty().lowercase(Locale.US)
                if (n.startsWith("tun") || n.startsWith("wg") || n.startsWith("lo")) continue
                for (addr in Collections.list(iface.inetAddresses)) {
                    if (addr.isLoopbackAddress) continue
                    when (addr) {
                        is Inet4Address -> hasV4 = true
                        is Inet6Address -> if (!addr.isLinkLocalAddress) hasV6 = true
                    }
                }
            }
        }
        return hasV4 to hasV6
    }

    private fun inspectWifiExtrasSafely(isWifi: Boolean): Pair<Int?, Int?> {
        if (!isWifi) return null to null
        return runCatching {
            val wm = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return@runCatching null to null
            @Suppress("DEPRECATION")
            val info = wm.connectionInfo ?: return@runCatching null to null
            val linkSpeed = info.linkSpeed.takeIf { it > 0 }
            val freq = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                info.frequency.takeIf { it > 0 }
            } else {
                null
            }
            linkSpeed to freq
        }.getOrDefault(null to null)
    }

    private fun checkDnsSafely(serverHost: String): Boolean {
        val targets = buildList {
            if (serverHost.isNotBlank()) add(serverHost)
            add("one.one.one.one")
        }.distinct()
        return targets.any { host ->
            runCatching { InetAddress.getByName(host) != null }.getOrDefault(false)
        }
    }

    private fun measureServerLatencySafely(serverBase: String): LatencySampleSummary {
        if (serverBase.isBlank()) return LatencySampleSummary(null, null, 0)
        val healthUrl = "$serverBase/api/v1/health"
        val samples = mutableListOf<Long>()
        repeat(PING_ATTEMPTS) {
            var conn: HttpURLConnection? = null
            try {
                val start = SystemClock.elapsedRealtime()
                conn = directHttp.openDirectConnection(
                    url = URL(healthUrl),
                    connectTimeoutMs = PING_TIMEOUT_MS,
                    readTimeoutMs = PING_TIMEOUT_MS
                ).apply {
                    requestMethod = "HEAD"
                    instanceFollowRedirects = false
                }
                val code = conn.responseCode
                val elapsed = (SystemClock.elapsedRealtime() - start).coerceAtLeast(1L)
                if (code in 200..499) {
                    samples.add(elapsed)
                }
            } catch (_: Throwable) {
                // Ignora amostra falha e segue para a próxima
            } finally {
                runCatching { conn?.disconnect() }
            }
        }
        return summarizeLatencySamples(samples)
    }

    private fun measureDownloadSpeedMbpsSafely(serverBase: String, deviceToken: String): Double? {
        val url = "$serverBase/api/v1/device/speedtest-chunk?bytes=$SPEEDTEST_BYTES"
        var conn: HttpURLConnection? = null
        return try {
            conn = directHttp.openDirectConnection(
                url = URL(url),
                connectTimeoutMs = SPEEDTEST_CONNECT_TIMEOUT_MS,
                readTimeoutMs = SPEEDTEST_TIMEOUT_MS
            ).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                setRequestProperty("Authorization", "Bearer $deviceToken")
                setRequestProperty("Cache-Control", "no-store")
            }
            val code = conn.responseCode
            if (code !in 200..299) return null

            val startMs = SystemClock.elapsedRealtime()
            val deadlineMs = startMs + SPEEDTEST_TIMEOUT_MS
            var totalBytes = 0L
            val buf = ByteArray(32 * 1024)
            conn.inputStream.use { input ->
                while (totalBytes < SPEEDTEST_MAX_READ_BYTES) {
                    if (SystemClock.elapsedRealtime() > deadlineMs) break
                    val read = input.read(buf)
                    if (read <= 0) break
                    totalBytes += read
                }
            }
            val elapsedMs = (SystemClock.elapsedRealtime() - startMs).coerceAtLeast(1L)
            computeDownloadMbps(totalBytes, elapsedMs)
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun readRealRamSafely(has64BitAbi: Boolean): com.newlauncher.tv.core.ResolvedRamMb {
        var amTotal = 0L
        var amAvail = 0L
        runCatching {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            amTotal = mi.totalMem
            amAvail = mi.availMem
        }
        val procMem = HardwareMemoryParser.readProcMemInfoFromSystem()
        return HardwareMemoryParser.resolveRealRamMb(
            procMemInfo = procMem,
            activityTotalMemBytes = amTotal,
            activityAvailMemBytes = amAvail,
            has64BitAbi = has64BitAbi
        )
    }

    private fun readStorageDataMbSafely(): Pair<Long, Long> {
        return runCatching {
            val stat = StatFs(Environment.getDataDirectory().path)
            val total = stat.totalBytes / (1024L * 1024L)
            val free = stat.availableBytes / (1024L * 1024L)
            total.coerceAtLeast(0L) to free.coerceAtLeast(0L)
        }.getOrDefault(0L to 0L)
    }

    private fun resolveCurrentHomePackageSafely(): String {
        return runCatching {
            val pm = appContext.packageManager
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.resolveActivity(homeIntent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            resolved?.activityInfo?.packageName.orEmpty()
        }.getOrDefault("")
    }

    private fun collectThirdPartyAppsJson(tvAppPackage: String, maxApps: Int): JSONArray {
        val arr = JSONArray()
        runCatching {
            val pm = appContext.packageManager
            val installed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getInstalledPackages(0)
            }
            val items = installed.mapNotNull { pi ->
                val pkg = pi.packageName?.trim().orEmpty()
                if (pkg.isEmpty() || pkg == appContext.packageName) return@mapNotNull null
                val appInfo = pi.applicationInfo
                val flags = appInfo?.flags ?: 0
                val isPureSystem = (flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                    (flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
                if (isPureSystem && !pkg.equals(tvAppPackage, ignoreCase = true)) return@mapNotNull null
                val label = runCatching { appInfo?.loadLabel(pm)?.toString()?.trim().orEmpty() }
                    .getOrDefault("")
                    .ifEmpty { pkg }
                Triple(pkg, label.take(80), pi.versionName.orEmpty().take(48))
            }.sortedWith(
                compareByDescending<Triple<String, String, String>> { it.first.equals(tvAppPackage, ignoreCase = true) }
                    .thenBy { it.second.lowercase(Locale("pt", "BR")) }
            ).take(maxApps)

            for ((pkg, label, ver) in items) {
                arr.put(
                    JSONObject()
                        .put("package_name", pkg)
                        .put("label", label)
                        .put("version_name", ver)
                )
            }
        }
        return arr
    }

    companion object {
        const val MAX_THIRD_PARTY_APPS: Int = 40
        const val SPEEDTEST_BYTES: Int = 1_048_576
        private const val SPEEDTEST_MAX_READ_BYTES: Long = 1_572_864L
        private const val SPEEDTEST_CONNECT_TIMEOUT_MS: Int = 4_000
        private const val SPEEDTEST_TIMEOUT_MS: Int = 8_000
        private const val PING_ATTEMPTS: Int = 3
        private const val PING_TIMEOUT_MS: Int = 2_500

        fun summarizeLatencySamples(samples: List<Long>): LatencySampleSummary {
            val valid = samples.filter { it >= 0L }.sorted()
            if (valid.isEmpty()) return LatencySampleSummary(null, null, 0)
            val median = valid[valid.size / 2]
            val jitter = if (valid.size >= 2) (valid.last() - valid.first()).coerceAtLeast(0L) else 0L
            return LatencySampleSummary(medianMs = median, jitterMs = jitter, successCount = valid.size)
        }

        fun computeDownloadMbps(bytesRead: Long, elapsedMs: Long): Double? {
            if (bytesRead < 16_384L || elapsedMs <= 0L) return null
            val bitsPerSec = (bytesRead.toDouble() * 8.0) / (elapsedMs.toDouble() / 1_000.0)
            val mbps = bitsPerSec / 1_000_000.0
            if (mbps.isNaN() || mbps.isInfinite() || mbps <= 0.0) return null
            return round(mbps * 100.0) / 100.0
        }

        fun computeClockSkewSeconds(
            syncedClock: ServerSyncedClockProvider?,
            wallClockMs: Long = System.currentTimeMillis()
        ): Long {
            if (syncedClock == null) return 0L
            if (!syncedClock.isSyncedWithServer && syncedClock.lastKnownServerEpochMs <= 0L) return 0L
            val diffSec = (wallClockMs - syncedClock.nowEpochMs()) / 1_000L
            return if (abs(diffSec) < 2L) 0L else diffSec
        }

        fun readInstallNonMarketAppsFlag(context: Context): Int {
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val canInstall = runCatching { context.packageManager.canRequestPackageInstalls() }.getOrNull()
                    if (canInstall != null) return if (canInstall) 1 else 0
                }
                @Suppress("DEPRECATION")
                Settings.Secure.getInt(context.contentResolver, Settings.Secure.INSTALL_NON_MARKET_APPS, -1)
            } catch (_: Throwable) {
                -1
            }
        }

        fun buildIspBlockProbeJson(snapshot: IspBlockProbeSnapshot): JSONObject {
            return JSONObject().apply {
                put("checked_at", DiagnosticEventLog.formatIsoUtc(snapshot.checkedAtEpochMs))
                put("system_dns_ok", snapshot.systemDnsOk)
                put("doh_dns_ok", snapshot.dohDnsOk)
                put("dns_hijack_suspected", snapshot.dnsHijackSuspected)
                put("direct_tv_ok", snapshot.directTvOk)
                put("control_plane_ok", snapshot.controlPlaneOk)
                put("blocked_endpoints", JSONArray(snapshot.blockedEndpoints))
                put("evidence_code", snapshot.evidenceCode)
                put("dns_system_ips", JSONArray(snapshot.dnsSystemIps))
                put("dns_doh_ips", JSONArray(snapshot.dnsDohIps))
                put("details", snapshot.details)
            }
        }

        fun readIsScreenOn(context: Context, fallback: Boolean = true): Boolean {
            return try {
                val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return fallback
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                    pm.isInteractive
                } else {
                    @Suppress("DEPRECATION")
                    pm.isScreenOn
                }
            } catch (_: Throwable) {
                fallback
            }
        }
    }
}
