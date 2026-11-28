package dev.mab.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class MabNotificationListener : NotificationListenerService() {
    private val recent = ArrayDeque<JSONObject>()

    override fun onListenerConnected() {
        instance = this
    }

    override fun onListenerDisconnected() {
        instance = null
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val n = sbn.notification ?: return
        val extras = n.extras ?: return
        val obj = JSONObject().apply {
            put("pkg", sbn.packageName ?: "")
            put("title", extras.getCharSequence("android.title")?.toString() ?: "")
            put("text", extras.getCharSequence("android.text")?.toString() ?: "")
            put("when", sbn.postTime)
        }
        synchronized(recent) {
            recent.addFirst(obj)
            while (recent.size > MAX) recent.removeLast()
        }
    }

    fun snapshot(limit: Int): JSONObject {
        val arr = JSONArray()
        synchronized(recent) {
            for (n in recent.take(limit.coerceIn(1, MAX))) arr.put(n)
        }
        return JSONObject()
            .put("count", arr.length())
            .put("notifications", arr)
            .put("listener", "enabled")
    }

    companion object {
        private const val MAX = 50
        @Volatile
        private var instance: MabNotificationListener? = null
        fun getInstance(): MabNotificationListener? = instance
    }
}
