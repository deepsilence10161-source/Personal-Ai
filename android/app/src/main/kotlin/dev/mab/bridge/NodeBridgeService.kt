package dev.mab.bridge

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

class NodeBridgeService : Service() {
    private val http = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()
    private val handler = Handler(Looper.getMainLooper())
    private var ws: WebSocket? = null
    private var wsUp = false
    private var reconnectAttempt = 0
    private var pendingRun: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startFg()
        intent?.action?.let { action ->
            when (action) {
                ACTION_PANIC -> {
                    ScreenCapture.stop()
                    sendEvent(JSONObject().put("event", "panic"))
                    Status.post(getString(R.string.status_panic))
                    return 1
                }
                ACTION_RESUME -> {
                    sendEvent(JSONObject().put("event", "resume"))
                    Status.post(getString(R.string.status_running))
                    return 1
                }
                ACTION_RECONNECT -> reconnectNow()
            }
        }
        connectWs()
        return 1
    }

    private fun notification(): Notification {
        val icon = Icon.createWithResource(this, R.drawable.ic_mab)
        return Notification.Builder(this, MabApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_mab)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(getString(R.string.notif_text))
            .setOngoing(true)
            .addAction(
                Notification.Action.Builder(
                    icon,
                    getString(R.string.btn_panic),
                    PendingIntent.getService(
                        this, 1,
                        Intent(this, NodeBridgeService::class.java).setAction(ACTION_PANIC),
                        PendingIntent.FLAG_IMMUTABLE
                    )
                ).build()
            )
            .addAction(
                Notification.Action.Builder(
                    icon,
                    getString(R.string.btn_resume),
                    PendingIntent.getService(
                        this, 2,
                        Intent(this, NodeBridgeService::class.java).setAction(ACTION_RESUME),
                        PendingIntent.FLAG_IMMUTABLE
                    )
                ).build()
            )
            .build()
    }

    private fun startFg() {
        try {
            startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } catch (e: Exception) {
            Status.post("FGS specialUse: ${e.message}")
            try {
                startForeground(NOTIF_ID, notification())
            } catch (e2: Exception) {
                Status.post("FGS fallback: ${e2.message}")
            }
        }
    }

    fun upgradeToProjectionType() {
        try {
            startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } catch (e: Exception) {
            Status.post("MediaProjection type: ${e.message}")
            startFg()
        }
    }

    private fun wsUrl(): String? {
        val url = SettingsRepository.serverUrl() ?: return null
        val token = SettingsRepository.appToken() ?: return null
        return url.trimEnd('/') + "/app?token=" + URLEncoder.encode(token, "UTF-8")
    }

    private fun connectWs() {
        if (wsUp) return
        try { ws?.cancel() } catch (_: Exception) {}
        pendingRun?.let { try { handler.removeCallbacks(it) } catch (_: Exception) {} }
        val url = wsUrl() ?: run {
            Status.post(getString(R.string.status_no_config))
            return
        }
        Status.post(getString(R.string.status_connecting))
        ws = http.newWebSocket(
            Request.Builder().url(url).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                    wsUp = true
                    reconnectAttempt = 0
                    Status.post(getString(R.string.status_connected))
                    sendHello()
                }
                override fun onMessage(webSocket: WebSocket, text: String) {
                    handleServerMessage(text)
                }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    wsUp = false
                    scheduleReconnect()
                }
                override fun onFailure(
                    webSocket: WebSocket, t: Throwable, response: okhttp3.Response?
                ) {
                    wsUp = false
                    scheduleReconnect()
                }
            }
        )
    }

    fun scheduleReconnect() {
        pendingRun?.let { try { handler.removeCallbacks(it) } catch (_: Exception) {} }
        reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(7)
        val delay = (1500L shl (reconnectAttempt - 1)).coerceAtMost(60000L)
        Status.post(getString(R.string.status_reconnecting, delay / 1000))
        val run = Runnable { pendingRun = null; connectWs() }
        pendingRun = run
        handler.postDelayed(run, delay)
    }

    fun reconnectNow() {
        try { ws?.close(1000, "reconnect") } catch (_: Exception) {}
        reconnectAttempt = 0
        connectWs()
    }

    fun sendTestPing(): Boolean {
        val s = ws ?: return false
        val json = JSONObject()
            .put("id", "ping_${System.currentTimeMillis()}")
            .put("op", "ping")
            .put("args", JSONObject())
            .toString()
        return s.send(json)
    }

    private fun sendEvent(obj: JSONObject) {
        try { ws?.send(obj.toString()) } catch (_: Exception) {}
    }

    fun sendForeground(pkg: String) {
        sendEvent(JSONObject().put("event", "foreground").put("pkg", pkg))
    }

    private fun sendHello() {
        val device = JSONObject()
            .put("model", Build.MODEL)
            .put("android", Build.VERSION.RELEASE)
        val vname = try {
            packageManager.getPackageInfo(packageName, 0).versionName
        } catch (_: Exception) {
            "?"
        }
        device.put("app", vname)
        val fg = A11y.service?.getLastPackage() ?: ""
        sendEvent(
            JSONObject()
                .put("id", "hello_${System.currentTimeMillis()}")
                .put("op", "hello")
                .put("args", JSONObject().put("device", device).put("foreground", fg))
        )
    }

    fun handleServerMessage(text: String) {
        try {
            val msg = JSONObject(text)
            val id = msg.optString("id")
            Thread {
                try {
                    val op = msg.optString("op")
                    val args = msg.optJSONObject("args") ?: JSONObject()
                    val result = CommandExecutor.execute(op, args)
                    result.put("id", id)
                    ws?.send(result.toString())
                } catch (e: Exception) {
                    val err = JSONObject()
                        .put("ok", false)
                        .put("error", JSONObject().put("code", "APP_ERROR").put("message", e.message ?: "ऐप त्रुटि"))
                        .put("id", id)
                    ws?.send(err.toString())
                }
            }.start()
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        try { ws?.close(1000, "service-stop") } catch (_: Exception) {}
        instance = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_PANIC = "dev.mab.bridge.PANIC"
        const val ACTION_RECONNECT = "dev.mab.bridge.RECONNECT"
        const val ACTION_RESUME = "dev.mab.bridge.RESUME"
        private const val NOTIF_ID = 42
        @Volatile
        private var instance: NodeBridgeService? = null

        fun getInstance(): NodeBridgeService? = instance
    }
}
