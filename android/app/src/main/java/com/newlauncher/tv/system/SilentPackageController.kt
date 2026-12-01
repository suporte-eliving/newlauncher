package com.newlauncher.tv.system

import android.app.ActivityManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.newlauncher.tv.NewLauncherDeviceAdminReceiver
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

data class CandidatePackage(
    val packageName: String,
    val isSystemApp: Boolean,
    val isUpdatedSystemApp: Boolean
)

data class PurgeResult(
    val isDeviceOwner: Boolean,
    val candidatesCount: Int,
    val removedPackages: List<String>,
    val failedPackages: List<String>,
    val promptedPackages: List<String>,
    val message: String
) {
    val ok: Boolean
        get() = if (isDeviceOwner) failedPackages.isEmpty() else true
}

data class InstallResult(
    val success: Boolean,
    val silent: Boolean,
    val pendingUserAction: Boolean = false,
    val packageName: String = "",
    val statusCode: Int = PackageInstaller.STATUS_FAILURE,
    val message: String
)

/**
 * Controlador remoto seguro de pacotes para Android TV / TV Box (API 21–35, incluindo Android 7.1 API 25):
 * - Desinstalação em massa de apps de terceiros (`uninstallAllThirdPartyApps`) com proteção anti-brick;
 * - Instalação e auto-atualização silenciosa de APKs (`installApkFile`) via `PackageInstaller.Session`
 *   em Modo Gerenciado (Device Owner), com fallback limpo para o instalador oficial fora de Device Owner.
 */
class SilentPackageController(
    context: Context,
    private val apkDownloader: DirectApkDownloader? = null
) {

    private val appContext = context.applicationContext

    fun uninstallAllThirdPartyApps(
        keepYoutube: Boolean = true,
        extraKeepPackages: Set<String> = emptySet()
    ): PurgeResult {
        val pm = appContext.packageManager
        val installedApps: List<ApplicationInfo> = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getInstalledApplications(0)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Falha ao listar aplicativos instalados: ${e.message}")
            return PurgeResult(
                isDeviceOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext),
                candidatesCount = 0,
                removedPackages = emptyList(),
                failedPackages = emptyList(),
                promptedPackages = emptyList(),
                message = "Não foi possível consultar os aplicativos instalados: ${e.message}"
            )
        }

        val activeIme = resolveActiveImePackage()
        val candidates = filterThirdPartyCandidates(
            packages = installedApps.mapNotNull { info ->
                val pkg = info.packageName?.trim().orEmpty()
                if (pkg.isEmpty()) return@mapNotNull null
                CandidatePackage(
                    packageName = pkg,
                    isSystemApp = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0,
                    isUpdatedSystemApp = (info.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
                )
            },
            selfPackageName = appContext.packageName,
            keepYoutube = keepYoutube,
            extraKeepPackages = extraKeepPackages,
            activeImePackage = activeIme
        )

        val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        if (candidates.isEmpty()) {
            return PurgeResult(
                isDeviceOwner = isOwner,
                candidatesCount = 0,
                removedPackages = emptyList(),
                failedPackages = emptyList(),
                promptedPackages = emptyList(),
                message = "Nenhum aplicativo de terceiros encontrado para remover."
            )
        }

        if (!isOwner) {
            val firstPkg = candidates.first()
            val opened = launchUserDeletePrompt(firstPkg)
            val msg = if (opened) {
                "Aparelho não está em Modo Gerenciado (Device Owner). Confirmação de desinstalação aberta na tela para $firstPkg (${candidates.size} app(s) de terceiros encontrado(s))."
            } else {
                "Aparelho não está em Modo Gerenciado (Device Owner) e não foi possível abrir a confirmação na tela para $firstPkg."
            }
            return PurgeResult(
                isDeviceOwner = false,
                candidatesCount = candidates.size,
                removedPackages = emptyList(),
                failedPackages = candidates.drop(1),
                promptedPackages = if (opened) listOf(firstPkg) else emptyList(),
                message = msg
            )
        }

        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val admin = NewLauncherDeviceAdminReceiver.getComponentName(appContext)
        val removed = ArrayList<String>(candidates.size)
        val failed = ArrayList<String>()

        for (pkg in candidates) {
            // Dupla proteção anti-brick antes de qualquer chamada ao PackageInstaller
            if (isProtectedFromPurge(
                    packageName = pkg,
                    isSystemApp = false,
                    isUpdatedSystemApp = false,
                    selfPackageName = appContext.packageName,
                    keepYoutube = keepYoutube,
                    extraKeepPackages = extraKeepPackages,
                    activeImePackage = activeIme
                )
            ) {
                continue
            }

            runCatching { am?.killBackgroundProcesses(pkg) }
            if (dpm != null && !pkg.equals(appContext.packageName, ignoreCase = true)) {
                runCatching {
                    if (dpm.isUninstallBlocked(admin, pkg)) {
                        dpm.setUninstallBlocked(admin, pkg, false)
                    }
                }
            }

            if (uninstallPackageSilently(pkg)) {
                removed.add(pkg)
            } else {
                failed.add(pkg)
            }
        }

        val message = buildString {
            append("${removed.size} app(s) removido(s) silenciosamente de ${candidates.size} candidato(s)")
            if (keepYoutube) append(" (YouTube preservado)")
            if (failed.isNotEmpty()) {
                append(". Falha ao remover ${failed.size}: ${failed.take(5).joinToString()}")
            } else {
                append(".")
            }
        }

        return PurgeResult(
            isDeviceOwner = true,
            candidatesCount = candidates.size,
            removedPackages = removed,
            failedPackages = failed,
            promptedPackages = emptyList(),
            message = message
        )
    }

    /**
     * Desinstala sob demanda um único aplicativo de usuário (ex.: app de TV travado ou com defeito)
     * SEM nunca depender do `com.android.settings` (que crasha em firmwares Rockchip 7.1.2).
     *
     * - Encerra imediatamente processos travados em segundo plano (`killBackgroundProcesses`);
     * - Protege estritamente pacotes críticos de sistema e o próprio launcher contra brick;
     * - Em Device Owner: limpa qualquer `isUninstallBlocked` residual e remove silenciosamente via `PackageInstaller`;
     * - Em Modo Convencional: dispara `Intent.ACTION_DELETE` direto para `PackageInstaller`.
     */
    fun uninstallSingleUserApp(packageName: String): Pair<Boolean, String> {
        val pkg = packageName.trim()
        if (pkg.isEmpty()) return false to "Pacote inválido."
        if (pkg.equals(appContext.packageName, ignoreCase = true) ||
            ALWAYS_PROTECTED_PACKAGES.any { it.equals(pkg, ignoreCase = true) } ||
            pkg.equals("android", ignoreCase = true) ||
            pkg.startsWith("com.android.", ignoreCase = true)
        ) {
            return false to "Aplicativo protegido do sistema não pode ser desinstalado."
        }

        val isSystemOnly = try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.getApplicationInfo(pkg, 0)
            }
            (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                (info.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
        } catch (_: Exception) {
            false
        }
        if (isSystemOnly) {
            return false to "Aplicativo embutido no sistema de fábrica não pode ser desinstalado."
        }

        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        runCatching { am?.killBackgroundProcesses(pkg) }

        val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        if (isOwner) {
            val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            val admin = NewLauncherDeviceAdminReceiver.getComponentName(appContext)
            if (dpm != null) {
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_UNINSTALL_APPS) }
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_APPS_CONTROL) }
                runCatching {
                    if (dpm.isUninstallBlocked(admin, pkg)) {
                        dpm.setUninstallBlocked(admin, pkg, false)
                    }
                }
            }
            val removed = uninstallPackageSilently(pkg)
            return if (removed) {
                true to "Aplicativo $pkg desinstalado com sucesso."
            } else {
                val opened = launchUserDeletePrompt(pkg)
                opened to if (opened) {
                    "Confirmação de desinstalação aberta na tela para $pkg."
                } else {
                    "Não foi possível desinstalar $pkg."
                }
            }
        }

        val opened = launchUserDeletePrompt(pkg)
        return opened to if (opened) {
            "Desinstalador oficial aberto na tela para $pkg."
        } else {
            "Não foi possível abrir o desinstalador do sistema para $pkg."
        }
    }

    /**
     * Instala um arquivo APK já baixado e validado:
     * - Em Device Owner: usa `PackageInstaller.Session` com streaming em chunks de 64 KB + `fsync` + `commit`.
     * - Para auto-atualização do próprio `com.newlauncher.tv` via comando remoto, permite `deferCommitForSelfUpdateMs`
     *   para que o ACK chegue ao backend antes do sistema encerrar o processo antigo durante a substituição do APK.
     * - Fora de Device Owner (ou quando `STATUS_PENDING_USER_ACTION`): abre o instalador oficial do Android.
     */
    fun installApkFile(
        apkFile: File,
        deferCommitForSelfUpdateMs: Long = 0L
    ): InstallResult {
        if (!apkFile.exists() || apkFile.length() <= 0L) {
            return InstallResult(
                success = false,
                silent = false,
                message = "Arquivo APK ausente ou vazio para instalação."
            )
        }

        val archivePkg = extractApkPackageName(apkFile)
        val isOwner = NewLauncherDeviceAdminReceiver.isDeviceOwner(appContext)
        if (!isOwner || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
            val launched = launchFallbackOfficialInstaller(apkFile)
            return InstallResult(
                success = launched,
                silent = false,
                pendingUserAction = launched,
                packageName = archivePkg,
                statusCode = PackageInstaller.STATUS_PENDING_USER_ACTION,
                message = if (launched) {
                    "Aparelho não está em Modo Gerenciado (Device Owner). Instalador oficial aberto na tela para confirmação."
                } else {
                    "Não foi possível abrir o instalador oficial do Android."
                }
            )
        }

        // Garante que DISALLOW_INSTALL_APPS não bloqueie a sessão do próprio Device Owner
        ensureDeviceOwnerCanInstall()

        val packageInstaller = appContext.packageManager.packageInstaller
        var sessionId = -1
        var session: PackageInstaller.Session? = null
        try {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setSize(apkFile.length())
                if (archivePkg.isNotBlank()) {
                    setAppPackageName(archivePkg)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
            }

            sessionId = packageInstaller.createSession(params)
            session = packageInstaller.openSession(sessionId)

            session.openWrite("base.apk", 0L, apkFile.length()).use { out ->
                FileInputStream(apkFile).use { input ->
                    val buffer = ByteArray(STREAM_CHUNK_BYTES)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        out.write(buffer, 0, read)
                    }
                }
                session.fsync(out)
            }

            val isSelfUpdate = archivePkg.equals(appContext.packageName, ignoreCase = true)
            if (isSelfUpdate && deferCommitForSelfUpdateMs > 0L) {
                val stagedSession = session
                val stagedSessionId = sessionId
                session = null // propriedade transferida para a thread de commit diferido
                val commitThread = Thread({
                    try {
                        Thread.sleep(deferCommitForSelfUpdateMs.coerceIn(300L, 5_000L))
                        val opId = nextOperationId()
                        val action = "$ACTION_INSTALL_RESULT_PREFIX$opId"
                        val pending = buildResultPendingIntent(action, opId)
                        stagedSession.commit(pending.intentSender)
                        Log.i(TAG, "Commit silencioso de auto-atualização disparado para $archivePkg.")
                    } catch (e: Exception) {
                        Log.w(TAG, "Falha ao confirmar auto-atualização silenciosa: ${e.message}")
                        runCatching { packageInstaller.abandonSession(stagedSessionId) }
                    } finally {
                        runCatching { stagedSession.close() }
                    }
                }, "nl-self-update-commit").apply { isDaemon = false }
                commitThread.start()

                return InstallResult(
                    success = true,
                    silent = true,
                    pendingUserAction = false,
                    packageName = archivePkg,
                    statusCode = PackageInstaller.STATUS_SUCCESS,
                    message = "Auto-atualização silenciosa do NewLauncher preparada e iniciada (o launcher reabrirá automaticamente)."
                )
            }

            val opId = nextOperationId()
            val action = "$ACTION_INSTALL_RESULT_PREFIX$opId"
            val latch = CountDownLatch(1)
            val statusHolder = AtomicInteger(Int.MIN_VALUE)
            val statusMsgHolder = AtomicReference<String?>(null)
            val confirmIntentHolder = AtomicReference<Intent?>(null)
            val resultPkgHolder = AtomicReference(archivePkg)

            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    if (intent == null) {
                        latch.countDown()
                        return
                    }
                    val status = intent.getIntExtra(
                        PackageInstaller.EXTRA_STATUS,
                        PackageInstaller.STATUS_FAILURE
                    )
                    statusHolder.set(status)
                    statusMsgHolder.set(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE))
                    intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME)
                        ?.trim()
                        ?.takeIf { it.isNotEmpty() }
                        ?.let { resultPkgHolder.set(it) }

                    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                        val confirm = extractExtraIntent(intent)
                        confirmIntentHolder.set(confirm)
                    }
                    latch.countDown()
                }
            }

            var registered = false
            try {
                ContextCompat.registerReceiver(
                    appContext,
                    receiver,
                    IntentFilter(action),
                    ContextCompat.RECEIVER_NOT_EXPORTED
                )
                registered = true

                val pending = buildResultPendingIntent(action, opId)
                session.commit(pending.intentSender)
                runCatching { session.close() }
                session = null

                val completed = latch.await(INSTALL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                val resolvedPkg = resultPkgHolder.get().orEmpty()
                if (!completed) {
                    return InstallResult(
                        success = false,
                        silent = true,
                        packageName = resolvedPkg,
                        statusCode = PackageInstaller.STATUS_FAILURE,
                        message = "Tempo esgotado (60s) aguardando instalação silenciosa de ${resolvedPkg.ifBlank { apkFile.name }}."
                    )
                }

                return when (val status = statusHolder.get()) {
                    PackageInstaller.STATUS_SUCCESS -> InstallResult(
                        success = true,
                        silent = true,
                        packageName = resolvedPkg,
                        statusCode = status,
                        message = "Aplicativo ${resolvedPkg.ifBlank { apkFile.name }} instalado silenciosamente com sucesso."
                    )
                    PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                        val confirm = confirmIntentHolder.get()
                        val opened = if (confirm != null) {
                            try {
                                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                appContext.startActivity(confirm)
                                true
                            } catch (_: Exception) {
                                launchFallbackOfficialInstaller(apkFile)
                            }
                        } else {
                            launchFallbackOfficialInstaller(apkFile)
                        }
                        InstallResult(
                            success = opened,
                            silent = false,
                            pendingUserAction = opened,
                            packageName = resolvedPkg,
                            statusCode = status,
                            message = if (opened) {
                                "Sistema solicitou confirmação do usuário na tela para concluir a instalação."
                            } else {
                                "Não foi possível abrir a confirmação do instalador na tela."
                            }
                        )
                    }
                    else -> {
                        val detail = statusMsgHolder.get()?.trim().orEmpty()
                        val readableStatus = describeInstallerFailure(status)
                        InstallResult(
                            success = false,
                            silent = true,
                            packageName = resolvedPkg,
                            statusCode = status,
                            message = if (detail.isNotEmpty()) {
                                "Falha na instalação silenciosa ($readableStatus): $detail"
                            } else {
                                "Falha na instalação silenciosa ($readableStatus)."
                            }
                        )
                    }
                }
            } finally {
                if (registered) {
                    runCatching { appContext.unregisterReceiver(receiver) }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao instalar APK silenciosamente (${apkFile.name}): ${e.message}")
            runCatching { session?.close() }
            if (sessionId >= 0) {
                runCatching { packageInstaller.abandonSession(sessionId) }
            }
            return InstallResult(
                success = false,
                silent = true,
                packageName = archivePkg,
                statusCode = PackageInstaller.STATUS_FAILURE,
                message = "Erro na instalação silenciosa: ${e.message ?: "falha desconhecida"}"
            )
        } finally {
            runCatching { session?.close() }
        }
    }

    fun extractApkPackageName(apkFile: File): String {
        return try {
            val pm = appContext.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageArchiveInfo(apkFile.absolutePath, 0)
            }
            info?.packageName?.trim().orEmpty()
        } catch (_: Exception) {
            ""
        }
    }

    private fun uninstallPackageSilently(packageName: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return false
        val opId = nextOperationId()
        val action = "$ACTION_UNINSTALL_RESULT_PREFIX$opId"
        val latch = CountDownLatch(1)
        val statusHolder = AtomicInteger(Int.MIN_VALUE)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val status = intent?.getIntExtra(
                    PackageInstaller.EXTRA_STATUS,
                    PackageInstaller.STATUS_FAILURE
                ) ?: PackageInstaller.STATUS_FAILURE
                statusHolder.set(status)
                latch.countDown()
            }
        }
        var registered = false
        return try {
            ContextCompat.registerReceiver(
                appContext,
                receiver,
                IntentFilter(action),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            registered = true

            val pending = buildResultPendingIntent(action, opId)
            appContext.packageManager.packageInstaller.uninstall(packageName, pending.intentSender)

            val completed = latch.await(UNINSTALL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            if (completed && statusHolder.get() == PackageInstaller.STATUS_SUCCESS) {
                true
            } else {
                !isPackageStillInstalled(packageName)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao desinstalar silenciosamente $packageName: ${e.message}")
            !isPackageStillInstalled(packageName)
        } finally {
            if (registered) {
                runCatching { appContext.unregisterReceiver(receiver) }
            }
        }
    }

    private fun buildResultPendingIntent(action: String, operationId: Long): PendingIntent {
        val intent = Intent(action).setPackage(appContext.packageName)
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val requestCode = (operationId and 0x7FFF).toInt()
        return PendingIntent.getBroadcast(appContext, requestCode, intent, flags)
    }

    private fun extractExtraIntent(intent: Intent): Intent? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_INTENT)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun ensureDeviceOwnerCanInstall() {
        try {
            val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
            if (!dpm.isDeviceOwnerApp(appContext.packageName)) return
            val admin = NewLauncherDeviceAdminReceiver.getComponentName(appContext)
            runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS) }
            runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES) }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching { dpm.clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY) }
            }
        } catch (_: Exception) {
        }
    }

    private fun launchUserDeletePrompt(packageName: String): Boolean {
        val pkgUri = Uri.parse("package:$packageName")
        val actions = listOf(Intent.ACTION_DELETE, Intent.ACTION_UNINSTALL_PACKAGE)
        for (action in actions) {
            try {
                val intent = Intent(action, pkgUri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                appContext.startActivity(intent)
                return true
            } catch (e: Exception) {
                Log.w(TAG, "Falha ao abrir $action para $packageName: ${e.message}")
            }
        }
        return false
    }

    private fun launchFallbackOfficialInstaller(apkFile: File): Boolean {
        if (apkDownloader != null) {
            return apkDownloader.launchOfficialInstaller(apkFile)
        }
        return try {
            val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(appContext, "${appContext.packageName}.fileprovider", apkFile)
            } else {
                Uri.fromFile(apkFile)
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            appContext.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun isPackageStillInstalled(packageName: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        } catch (_: Exception) {
            true
        }
    }

    private fun resolveActiveImePackage(): String? {
        return try {
            val raw = Settings.Secure.getString(appContext.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
            raw?.substringBefore('/')?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    private fun describeInstallerFailure(status: Int): String {
        return when (status) {
            PackageInstaller.STATUS_FAILURE_ABORTED -> "ABORTED"
            PackageInstaller.STATUS_FAILURE_BLOCKED -> "BLOCKED"
            PackageInstaller.STATUS_FAILURE_CONFLICT -> "CONFLICT (assinatura divergente)"
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "INCOMPATIBLE (ABI ou Android incompatível)"
            PackageInstaller.STATUS_FAILURE_INVALID -> "INVALID (APK inválido)"
            PackageInstaller.STATUS_FAILURE_STORAGE -> "STORAGE (espaço insuficiente)"
            else -> "FAILURE_$status"
        }
    }

    companion object {
        private const val TAG = "SilentPkgController"
        private const val ACTION_UNINSTALL_RESULT_PREFIX = "com.newlauncher.tv.ACTION_PKG_UNINSTALL_RESULT."
        private const val ACTION_INSTALL_RESULT_PREFIX = "com.newlauncher.tv.ACTION_PKG_INSTALL_RESULT."
        private const val UNINSTALL_TIMEOUT_MS = 20_000L
        private const val INSTALL_TIMEOUT_MS = 60_000L
        private const val STREAM_CHUNK_BYTES = 64 * 1024

        private val operationSequence = AtomicLong(1L)

        private fun nextOperationId(): Long =
            (System.nanoTime() and 0xFFFFFFL) xor (operationSequence.incrementAndGet() shl 24)

        val YOUTUBE_PACKAGES: Set<String> = setOf(
            "com.google.android.youtube.tv",
            "com.google.android.youtube",
            "com.amazon.firetv.youtube",
            "org.smarttube.stable",
            "org.smarttube.beta",
            "com.liskovsoft.smarttubetv",
            "com.liskovsoft.smarttubetv.beta",
            "com.teamsmart.videomanager.tv"
        )

        val ALWAYS_PROTECTED_PACKAGES: Set<String> = setOf(
            "android",
            "com.newlauncher.tv",
            "com.google.android.gms",
            "com.android.vending",
            "com.google.android.gsf",
            "com.google.android.webview",
            "com.google.android.packageinstaller"
        )

        /**
         * Filtro puro anti-brick para purga remota de aplicativos de terceiros.
         * NUNCA permite remover apps de sistema, apps de sistema atualizados, próprio launcher,
         * núcleo Android (`android`, `com.android.*`), GMS/Play Store, IME ativo, `extraKeepPackages`
         * ou YouTube quando `keepYoutube == true`.
         */
        fun isProtectedFromPurge(
            packageName: String,
            isSystemApp: Boolean,
            isUpdatedSystemApp: Boolean,
            selfPackageName: String = "com.newlauncher.tv",
            keepYoutube: Boolean = true,
            extraKeepPackages: Set<String> = emptySet(),
            activeImePackage: String? = null
        ): Boolean {
            val pkg = packageName.trim()
            if (pkg.isEmpty()) return true
            if (isSystemApp || isUpdatedSystemApp) return true
            if (pkg.equals(selfPackageName.trim(), ignoreCase = true)) return true
            if (pkg.equals("com.newlauncher.tv", ignoreCase = true)) return true
            if (pkg.equals("android", ignoreCase = true) || pkg.startsWith("com.android.", ignoreCase = true)) {
                return true
            }
            if (ALWAYS_PROTECTED_PACKAGES.any { it.equals(pkg, ignoreCase = true) }) return true
            if (!activeImePackage.isNullOrBlank() && pkg.equals(activeImePackage.trim(), ignoreCase = true)) {
                return true
            }
            if (keepYoutube && YOUTUBE_PACKAGES.any { it.equals(pkg, ignoreCase = true) }) {
                return true
            }
            if (extraKeepPackages.any { it.trim().equals(pkg, ignoreCase = true) }) {
                return true
            }
            return false
        }

        fun filterThirdPartyCandidates(
            packages: List<CandidatePackage>,
            selfPackageName: String = "com.newlauncher.tv",
            keepYoutube: Boolean = true,
            extraKeepPackages: Set<String> = emptySet(),
            activeImePackage: String? = null
        ): List<String> {
            return packages
                .filterNot { candidate ->
                    isProtectedFromPurge(
                        packageName = candidate.packageName,
                        isSystemApp = candidate.isSystemApp,
                        isUpdatedSystemApp = candidate.isUpdatedSystemApp,
                        selfPackageName = selfPackageName,
                        keepYoutube = keepYoutube,
                        extraKeepPackages = extraKeepPackages,
                        activeImePackage = activeImePackage
                    )
                }
                .map { it.packageName.trim() }
                .distinct()
                .sorted()
        }
    }
}
