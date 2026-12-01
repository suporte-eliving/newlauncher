package com.newlauncher.pix.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.service.NotificationAccessHelper

class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }

        val prefs = PixPreferencesStore(context)
        val paired = prefs.getPairingConfig() != null
        val enabled = prefs.isMonitoringEnabled()
        val hasAccess = NotificationAccessHelper.isNotificationListenerEnabled(context)

        if (paired && enabled && hasAccess) {
            NotificationAccessHelper.requestRebindListener(context)
            NotificationAccessHelper.startMonitorService(context)
        }
    }
}
