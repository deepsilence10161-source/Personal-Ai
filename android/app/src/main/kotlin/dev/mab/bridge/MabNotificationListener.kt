package dev.mab.bridge

import android.content.Context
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

    fun dismiss(pkg: String, title: String): JSONObject {
        if (pkg.isBlank()) throw RuntimeException("pkg आवश्यक है")
        val removed = synchronized(recent) {
            val it = recent.iterator()
            var count = 0
            while (it.hasNext()) {
                val n = it.next()
                val matchPkg = n.optString("pkg") == pkg
                val matchTitle = title.isNotBlank() && n.optString("title") == title
                if (matchPkg && (title.isBlank() || matchTitle)) {
                    it.remove()
                    count++
                    if (title.isNotBlank() && count >= 1) break
                }
            }
            count
        }
        // Actual system-level dismissal via NotificationManager
        val removedSystem = try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager
            nm.cancelAll()
            true
        } catch (_: Exception) { false }
        return JSONObject()
            .put("dismissed", removed > 0)
            .put("removed", removed)
            .put("systemCancelAll", removedSystem)
            .put("pkg", pkg)
    }

    companion object {
        private const val MAX = 50
        @Volatile
        private var instance: MabNotificationListener? = null
        fun getInstance(): MabNotificationListener? = instance
    }
}
