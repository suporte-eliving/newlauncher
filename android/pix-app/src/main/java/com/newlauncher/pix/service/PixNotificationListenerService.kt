package com.newlauncher.pix.service

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.newlauncher.pix.core.FilterVerdict
import com.newlauncher.pix.core.PixNotificationFilter
import com.newlauncher.pix.data.PixEventItem
import com.newlauncher.pix.data.PixEventStatus
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.network.PixWebhookDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.UUID

class PixNotificationListenerService : NotificationListenerService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var prefsStore: PixPreferencesStore

    companion object {
        private val sharedFilter = PixNotificationFilter()
    }

    override fun onCreate() {
        super.onCreate()
        prefsStore = PixPreferencesStore(applicationContext)
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        prefsStore.setListenerConnected(true)
        if (prefsStore.isMonitoringEnabled() && prefsStore.getPairingConfig() != null) {
            NotificationAccessHelper.startMonitorService(applicationContext)
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        prefsStore.setListenerConnected(false)
        if (prefsStore.isMonitoringEnabled() && prefsStore.getPairingConfig() != null) {
            NotificationAccessHelper.requestRebindListener(applicationContext)
        }
    }

    override fun onDestroy() {
        prefsStore.setListenerConnected(false)
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == applicationContext.packageName) return

        val notification = sbn.notification ?: return
        if (sbn.isOngoing) return
        if ((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0) return
        if ((notification.flags and Notification.FLAG_FOREGROUND_SERVICE) != 0) return

        if (!prefsStore.isMonitoringEnabled()) return
        if (prefsStore.getPairingConfig() == null) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.mapNotNull { it?.toString()?.takeIf { line -> line.isNotBlank() } }
            ?: emptyList()

        val decision = sharedFilter.evaluate(
            packageName = pkg,
            title = title,
            text = text,
            bigText = bigText,
            subText = subText,
            textLines = lines,
            enabledBankIds = prefsStore.getEnabledBankIds(),
            universalModeEnabled = prefsStore.isUniversalModeEnabled(),
            selfPackageName = applicationContext.packageName,
        )

        when (decision.verdict) {
            FilterVerdict.ACCEPTED -> {
                val payload = decision.payload ?: return
                serviceScope.launch {
                    PixWebhookDispatcher.dispatchIncomingPix(applicationContext, payload)
                }
            }

            FilterVerdict.IGNORED_OUTGOING -> {
                val payload = decision.payload ?: return
                // Registra na lista apenas quando veio de um banco conhecido e tinha menção financeira/PIX
                if (decision.isFromKnownBank && (payload.amountBrl != null || payload.combinedText.contains("pix", ignoreCase = true))) {
                    prefsStore.upsertRecentEvent(
                        PixEventItem(
                            id = UUID.randomUUID().toString(),
                            timestampMs = System.currentTimeMillis(),
                            bankName = payload.bankName,
                            packageName = payload.packageName,
                            amountBrl = payload.amountBrl,
                            summary = payload.text.take(120),
                            status = PixEventStatus.IGNORED_OUTGOING,
                            detail = "Proteção anti-falso-positivo (${decision.reason})",
                        ),
                    )
                }
            }

            FilterVerdict.IGNORED_DUPLICATE,
            FilterVerdict.IGNORED_UNRELATED,
            -> Unit
        }
    }
}
