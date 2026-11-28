package dev.mab.bridge

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager

class MabApp : Application() {
    override fun onCreate() {
        super.onCreate()
        SettingsRepository.init(this)
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL,
            getString(R.string.notif_channel),
            NotificationManager.IMPORTANCE_DEFAULT
        )
        channel.description = getString(R.string.notif_title)
        manager.createNotificationChannel(channel)
    }

    companion object {
        const val CHANNEL = "mab_control"
    }
}
