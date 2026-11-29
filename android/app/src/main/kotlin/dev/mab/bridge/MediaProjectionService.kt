package dev.mab.bridge

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Persistent MediaProjection foreground service.
 * Owns the long-lived screen capture session so screenshots stay instant.
 * Started by MainActivity after the user grants the capture consent,
 * or by the `capture-enable` hub op (via MainActivity).
 */
class MediaProjectionService : Service() {

    override fun onBind(intent: Intent): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                ScreenCapture.stop()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val rc = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
                val data = intent.getParcelableExtra<Intent>(EXTRA_DATA)
                if (data == null) {
                    Status.post("कैप्चरsession data नहीं — पुनः अनुमति mange करो")
                    stopSelf()
                    return START_NOT_STICKY
                }
                startForegroundCompat(rc, data)
                return START_NOT_STICKY
            }
            else -> {
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    private fun startForegroundCompat(resultCode: Int, data: Intent) {
        try {
            val n = buildNotification()
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(
                    NOTIF_ID,
                    n,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                )
            } else {
                startForeground(NOTIF_ID, n)
            }
        } catch (_: Exception) {
            // Some OEMs reject the type — retry plain
            try { startForeground(NOTIF_ID, buildNotification()) } catch (_: Exception) {}
        }
        if (!ScreenCapture.startPersistent(applicationContext, resultCode, data)) {
            Status.post("MediaProjection शुरू न हो सका: ${ScreenCapture.getLastError()}")
        }
    }

    private fun buildNotification(): Notification {
        val openApp = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Builder(this, MabApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_mab)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(getString(R.string.status_capture_active))
            .setContentIntent(openApp)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        ScreenCapture.stop()
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "dev.mab.bridge.CAPTURE_START"
        const val ACTION_STOP = "dev.mab.bridge.CAPTURE_STOP"
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_DATA = "data"
        private const val NOTIF_ID = 47
    }
}
