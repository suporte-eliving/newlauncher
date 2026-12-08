package com.newlauncher.firevpn.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.newlauncher.firevpn.FireVpnActivity
import com.newlauncher.firevpn.R
import com.newlauncher.firevpn.core.FireVpnGuardianRunMode
import com.newlauncher.firevpn.core.FireVpnMode
import com.newlauncher.firevpn.core.FireVpnStatusKind
import com.newlauncher.smartvpn.model.VpnEndReason
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Serviço Guardião 24h (`ForegroundService specialUse`, `START_STICKY`) do `NewLauncher Fire VPN v1.0.0`.
 *
 * Responsabilidades:
 * - Mantém vigília silenciosa 24h em segundo plano sem substituir a Home da Amazon;
 * - Em `AUTO_ON_BLOCK` (padrão): checa rota direta (`DNS vs DoH` + HTTP/TLS) a cada `25s` com tela ligada,
 *   ativa WireGuard seletivo SÓ para o app de TV quando detectar bloqueio da operadora e desliga ao recuperar;
 * - Em `FIXED_24H`: mantém túnel seletivo 24h (reconectando após queda de Wi-Fi/reboot);
 * - Quando a licença vencer ou o dispositivo for bloqueado (`LOCK_LAUNCHER`), corta o túnel VPN
 *   imediatamente, MAS mantém o loop leve de heartbeat/polling ativo (sem VPN!) para receber
 *   `UNLOCK_LAUNCHER` e `REFRESH_LICENSE` assim que o pagamento PIX for confirmado.
 */
class FireVpnGuardianService : Service() {

    private lateinit var runtime: FireVpnRuntime
    private var scheduler: ScheduledExecutorService? = null
    private var guardianTickTask: ScheduledFuture<*>? = null
    private var heartbeatTask: ScheduledFuture<*>? = null
    private var networkLostDebounceTask: ScheduledFuture<*>? = null

    private val isScreenOn = AtomicBoolean(true)
    private val lastHeartbeatEpochMs = AtomicLong(0L)
    private val receiversRegistered = AtomicBoolean(false)
    private val netCallbackRegistered = AtomicBoolean(false)

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    isScreenOn.set(false)
                    runtime.onScreenStateChanged(false)
                    updateNotification()
                }
                Intent.ACTION_SCREEN_ON -> {
                    isScreenOn.set(true)
                    runtime.onScreenStateChanged(true)
                    updateNotification()
                }
            }
        }
    }

    private val packageReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val pkg = intent?.data?.schemeSpecificPart ?: return
            runtime.onPackageChanged(intent.action, pkg)
            updateNotification()
        }
    }

    private val physicalNetCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            networkLostDebounceTask?.cancel(false)
            runtime.onPhysicalNetworkAvailable()
            updateNotification()
        }

        override fun onLost(network: Network) {
            networkLostDebounceTask?.cancel(false)
            // Debounce 4.5s contra oscilações rápidas de Wi-Fi do Fire Stick
            networkLostDebounceTask = scheduler?.schedule({
                if (!runtime.directHttp.inspectPhysicalNetwork().hasInternet) {
                    runtime.onPhysicalNetworkLost()
                    updateNotification()
                }
            }, NETWORK_LOST_DEBOUNCE_MS, TimeUnit.MILLISECONDS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        runtime = FireVpnRuntime.getInstance(applicationContext)
        isScreenOn.set(readInteractiveScreenState())
        ensureNotificationChannel()
        startForegroundSafe(buildNotification())
        registerReceiversAndNetworkCallback()
        startLoops()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP_GUARDIAN) {
            runtime.vpnControlExecutor.execute {
                runtime.engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
            }
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        // Gate P0: sem código ativado, incompatível ou proteção pausada pelo usuário -> encerra serviço.
        // Quando bloqueado/licença vencida (STANDBY_POLL_ONLY), mantém serviço em polling leve SEM VPN!
        val initialMode = runtime.resolveGuardianRunMode()
        if (initialMode == FireVpnGuardianRunMode.STOP_SERVICE) {
            runtime.vpnControlExecutor.execute {
                if (runtime.engine.snapshotFlow.value.vpnActive) {
                    runtime.engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                }
            }
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        // Sincroniza e reconcilia imediatamente conforme o modo atual (FULL_GUARDIAN ou STANDBY_POLL_ONLY)
        runtime.telemetryExecutor.execute {
            runtime.syncConfigBlocking(applyRemoteMode = true)
            when (runtime.resolveGuardianRunMode()) {
                FireVpnGuardianRunMode.STOP_SERVICE -> {
                    runtime.vpnControlExecutor.execute {
                        if (runtime.engine.snapshotFlow.value.vpnActive) {
                            runtime.engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                        }
                    }
                    stopForegroundCompat()
                    stopSelf()
                }
                FireVpnGuardianRunMode.STANDBY_POLL_ONLY -> {
                    runtime.vpnControlExecutor.execute {
                        disconnectVpnIfActiveForStandby()
                        updateNotification()
                    }
                }
                FireVpnGuardianRunMode.FULL_GUARDIAN -> {
                    runtime.vpnControlExecutor.execute {
                        runtime.reconcileProtectionState(
                            isScreenOn = isScreenOn.get(),
                            trigger = intent?.getStringExtra(EXTRA_REASON) ?: "GUARDIAN_START"
                        )
                        updateNotification()
                    }
                }
            }
        }
        updateNotification()
        return START_STICKY
    }

    override fun onDestroy() {
        guardianTickTask?.cancel(true)
        heartbeatTask?.cancel(true)
        networkLostDebounceTask?.cancel(true)
        scheduler?.shutdownNow()
        unregisterReceiversAndNetworkCallback()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startLoops() {
        val exec = Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "firevpn-guardian").apply { isDaemon = true }
        }
        scheduler = exec

        // Loop principal de guarda 24h a cada 25s
        guardianTickTask = exec.scheduleWithFixedDelay({
            runCatching {
                when (runtime.resolveGuardianRunMode()) {
                    FireVpnGuardianRunMode.STOP_SERVICE -> {
                        runtime.vpnControlExecutor.execute {
                            if (runtime.engine.snapshotFlow.value.vpnActive) {
                                runtime.engine.disconnectVpn(VpnEndReason.MANUAL_STOP)
                            }
                        }
                        stopForegroundCompat()
                        stopSelf()
                    }
                    FireVpnGuardianRunMode.STANDBY_POLL_ONLY -> {
                        // Mantém serviço vivo em modo polling leve (sem VPN!) para receber UNLOCK_LAUNCHER / REFRESH_LICENSE
                        runtime.vpnControlExecutor.execute {
                            disconnectVpnIfActiveForStandby()
                            updateNotification()
                        }
                    }
                    FireVpnGuardianRunMode.FULL_GUARDIAN -> {
                        runtime.vpnControlExecutor.execute {
                            runtime.reconcileProtectionState(isScreenOn = isScreenOn.get(), trigger = "GUARDIAN_TICK")
                            updateNotification()
                        }
                    }
                }
            }
        }, 5L, GUARDIAN_TICK_SECONDS, TimeUnit.SECONDS)

        // Heartbeat adaptativo (60s normal / 5s em Fast-Poll) — permanece ativo em STANDBY_POLL_ONLY (sem VPN!)
        heartbeatTask = exec.scheduleWithFixedDelay({
            runCatching {
                if (!runtime.store.isEnrolled()) return@runCatching
                val now = System.currentTimeMillis()
                val intervalMs = runtime.getRecommendedHeartbeatSeconds() * 1_000L
                if ((now - lastHeartbeatEpochMs.get()) >= intervalMs) {
                    lastHeartbeatEpochMs.set(now)
                    runtime.telemetryExecutor.execute {
                        runtime.sendHeartbeatAndProcessCommands(isScreenOn = isScreenOn.get())
                        updateNotification()
                    }
                }
            }
        }, 5L, 5L, TimeUnit.SECONDS)
    }

    private fun disconnectVpnIfActiveForStandby() {
        if (!runtime.engine.snapshotFlow.value.vpnActive) return
        val reason = when {
            runtime.store.isLocked() || runtime.uiState.value.locked -> VpnEndReason.LICENSE_REVOKED
            !runtime.isLicenseCurrentlyValid() -> VpnEndReason.LICENSE_EXPIRED
            else -> VpnEndReason.PERMISSION_REVOKED
        }
        runtime.engine.disconnectVpn(reason)
        runtime.publishUiState()
    }

    private fun registerReceiversAndNetworkCallback() {
        if (receiversRegistered.compareAndSet(false, true)) {
            val screenFilter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
            }
            ContextCompat.registerReceiver(this, screenReceiver, screenFilter, ContextCompat.RECEIVER_NOT_EXPORTED)

            val pkgFilter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REPLACED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addDataScheme("package")
            }
            ContextCompat.registerReceiver(this, packageReceiver, pkgFilter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }
        if (netCallbackRegistered.compareAndSet(false, true)) {
            runCatching {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                val req = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                    .build()
                cm.registerNetworkCallback(req, physicalNetCallback)
            }
        }
    }

    private fun unregisterReceiversAndNetworkCallback() {
        if (receiversRegistered.compareAndSet(true, false)) {
            runCatching { unregisterReceiver(screenReceiver) }
            runCatching { unregisterReceiver(packageReceiver) }
        }
        if (netCallbackRegistered.compareAndSet(true, false)) {
            runCatching {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(physicalNetCallback)
            }
        }
    }

    private fun readInteractiveScreenState(): Boolean {
        return runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isInteractive ?: true
        }.getOrDefault(true)
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.guardian_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.guardian_channel_desc)
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val state = runtime.uiState.value
        val title = when {
            state.locked -> "Fire VPN — Acesso Bloqueado"
            state.statusPresentation.kind == FireVpnStatusKind.FIXED_24H_ACTIVE -> "Fire VPN Fixa 24h Ativa"
            state.statusPresentation.kind == FireVpnStatusKind.BLOCK_DETECTED_VPN_ACTIVE -> "Bloqueio Contornado — VPN Ativa"
            state.statusPresentation.kind == FireVpnStatusKind.GUARDING_DIRECT -> "Fire VPN de Guarda (Conexão Direta)"
            state.statusPresentation.kind == FireVpnStatusKind.LICENSE_EXPIRED -> "Fire VPN — Licença Vencida"
            state.statusPresentation.kind == FireVpnStatusKind.PERMISSION_REQUIRED -> "Fire VPN — Permissão Pendente"
            else -> "NewLauncher Fire VPN"
        }
        val text = when {
            state.locked -> "Proteção VPN parada. Aguardando liberação automática..."
            !state.licenseValid -> "Proteção VPN parada. Aguardando renovação automática..."
            !state.hasVpnPermission -> "Abra o Fire VPN para autorizar a proteção do App de TV."
            state.mode == FireVpnMode.FIXED_24H ->
                "Protegendo apenas ${state.tvAppDisplayName}. YouTube/Netflix fora da VPN."
            else ->
                "Monitorando bloqueios 24h apenas para ${state.tvAppDisplayName}."
        }
        val openIntent = PendingIntent.getActivity(
            this,
            1001,
            Intent(this, FireVpnActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_firevpn)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openIntent)
            .build()
    }

    private fun updateNotification() {
        runCatching {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.notify(NOTIFICATION_ID, buildNotification())
        }
    }

    private fun startForegroundSafe(notification: Notification) {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }
    }

    private fun stopForegroundCompat() {
        runCatching {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        }
    }

    companion object {
        private const val CHANNEL_ID = "firevpn_guardian_24h"
        private const val NOTIFICATION_ID = 4109
        private const val GUARDIAN_TICK_SECONDS = 25L
        private const val NETWORK_LOST_DEBOUNCE_MS = 4_500L

        const val ACTION_START_GUARDIAN = "com.newlauncher.firevpn.action.START_GUARDIAN"
        const val ACTION_STOP_GUARDIAN = "com.newlauncher.firevpn.action.STOP_GUARDIAN"
        const val EXTRA_REASON = "reason"

        fun startIfEligible(context: Context, reason: String = "APP"): Boolean {
            val appCtx = context.applicationContext
            val runtime = FireVpnRuntime.getInstance(appCtx)
            if (!runtime.canKeepGuardianServiceAlive()) return false
            val intent = Intent(appCtx, FireVpnGuardianService::class.java).apply {
                action = ACTION_START_GUARDIAN
                putExtra(EXTRA_REASON, reason)
            }
            return runCatching {
                ContextCompat.startForegroundService(appCtx, intent)
                true
            }.getOrDefault(false)
        }

        fun stopService(context: Context) {
            val appCtx = context.applicationContext
            runCatching {
                appCtx.stopService(Intent(appCtx, FireVpnGuardianService::class.java))
            }
        }
    }
}
