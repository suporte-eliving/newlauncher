package com.newlauncher.pix

import android.app.Application
import com.newlauncher.pix.data.PixPreferencesStore
import com.newlauncher.pix.service.NotificationAccessHelper

class PixApp : Application() {

    override fun onCreate() {
        super.onCreate()
        val prefs = PixPreferencesStore(this)
        if (
            prefs.getPairingConfig() != null &&
            prefs.isMonitoringEnabled() &&
            NotificationAccessHelper.isNotificationListenerEnabled(this)
        ) {
            NotificationAccessHelper.requestRebindListener(this)
        }
    }
}
