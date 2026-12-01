package com.newlauncher.pix.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.newlauncher.pix.R
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.data.RetryQueueStore
import com.newlauncher.pix.network.PixWebhookDispatcher
import com.newlauncher.pix.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class PixMonitorForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var prefsStore: PixPreferencesStore
    private lateinit var retryStore: RetryQueueStore
    private var retryLoopJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    companion object {
        const val ACTION_START = "com.newlauncher.pix.ACTION_START_MONITOR"
        const val ACTION_STOP = "com.newlauncher.pix.ACTION_STOP_MONITOR"
        const val ACTION_FLUSH_QUEUE = "com.newlauncher.pix.ACTION_FLUSH_QUEUE"
        private const val CHANNEL_ID = "newlauncher_pix_monitor"
        private const val NOTIFICATION_ID = 41001
        private const val RETRY_POLL_INTERVAL_MS = 15_000L
    }

    override fun onCreate() {
        super.onCreate()
        prefsStore = PixPreferencesStore(applicationContext)
        retryStore = RetryQueueStore(applicationContext)
        ensureNotificationChannel()
        registerNetworkReconnectCallback()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (!prefsStore.isMonitoringEnabled() || prefsStore.getPairingConfig() == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        try {
            startInForeground()
        } catch (_: Exception) {
            stopSelf()
            return START_NOT_STICKY
        }
        NotificationAccessHelper.requestRebindListener(applicationContext)
        startRetryLoop()

        if (intent?.action == ACTION_FLUSH_QUEUE) {
            serviceScope.launch {
                PixWebhookDispatcher.flushRetryQueue(applicationContext, forceAll = true)
                refreshNotification()
            }
        }

        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTimeout(startId: Int) {
        stopSelf(startId)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf(startId)
    }

    override fun onDestroy() {
        unregisterNetworkCallback()
        retryLoopJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun startInForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun refreshNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        nm.notify(NOTIFICATION_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags)

        val queuedCount = retryStore.count()
        val enabledBanks = prefsStore.getEnabledBanksCount()
        val contentText = if (queuedCount > 0) {
            "Monitorando $enabledBanks bancos · $queuedCount PIX na fila de reenvio"
        } else {
            "Monitorando $enabledBanks bancos em tempo real"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_pix)
            .setContentTitle(getString(R.string.fg_notification_title))
            .setContentText(contentText)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.fg_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.fg_channel_description)
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun startRetryLoop() {
        if (retryLoopJob?.isActive == true) return
        retryLoopJob = serviceScope.launch {
            while (isActive) {
                val pending = retryStore.count()
                if (pending > 0) {
                    val sent = PixWebhookDispatcher.flushRetryQueue(applicationContext, forceAll = false)
                    if (sent > 0 || retryStore.count() != pending) {
                        refreshNotification()
                    }
                }
                delay(RETRY_POLL_INTERVAL_MS)
            }
        }
    }

    private fun registerNetworkReconnectCallback() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                serviceScope.launch {
                    val sent = PixWebhookDispatcher.flushRetryQueue(applicationContext, forceAll = true)
                    if (sent > 0) {
                        refreshNotification()
                    }
                }
            }
        }
        try {
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(request, callback)
            networkCallback = callback
        } catch (_: Exception) {
        }
    }

    private fun unregisterNetworkCallback() {
        val cb = networkCallback ?: return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            cm.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
        }
        networkCallback = null
    }
}
