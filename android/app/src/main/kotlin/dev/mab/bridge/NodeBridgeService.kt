package dev.mab.bridge

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.Network
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import java.net.URLEncoder
import java.util.LinkedHashSet
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.ceil
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

class NodeBridgeService : Service() {

    private val wsHttp = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val apiHttp = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val handler = Handler(Looper.getMainLooper())
    private val workerPool = Executors.newCachedThreadPool()
    private val seenIds = LinkedHashSet<String>()

    @Volatile private var ws: WebSocket? = null
    @Volatile private var wsConnecting = false
    @Volatile private var wsJoined = false
    @Volatile private var lastFrameAtMs = 0L
    @Volatile private var reconnectAttempt = 0
    @Volatile private var reconnectCount = 0
    @Volatile private var lastNetHandle = -1L
    @Volatile private var projectionActive = false
    private val startedAtMs = System.currentTimeMillis()

    private var pendingReconnect: Runnable? = null
    private var netCallback: ConnectivityManager.NetworkCallback? = null

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (wsJoined) {
                val idleMs = System.currentTimeMillis() - lastFrameAtMs
                if (idleMs > 55_000L) {
                    Status.post("निष्क्रिय सॉकेट पकड़ा गया — ताज़ा रीकनेक्ट…")
                    reconnectNow()
                    return
                }
                val hb = JSONObject()
                    .put("topic", "phoenix")
                    .put("event", "heartbeat")
                    .put("payload", JSONObject())
                    .put("ref", "hb_${System.currentTimeMillis()}")
                try {
                    ws?.send(hb.toString())
                } catch (_: Exception) {}
                handler.postDelayed(this, 25_000L)
            }
        }
    }

    private val syncRunnable = object : Runnable {
        override fun run() {
            syncWithHubAsync()
            val nextMs = if (wsJoined) 180_000L else 14_000L
            handler.postDelayed(this, nextMs)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        SettingsRepository.init(applicationContext)
        instance = this
        registerNetworkWatcher()
        handler.postDelayed(syncRunnable, 1500L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startFg(projectionActive)
        when (intent?.action) {
            ACTION_PANIC -> {
                ScreenCapture.stop()
                projectionActive = false
                SettingsRepository.setUserPanic(true)
                updateNotification()
                Status.post(getString(R.string.status_panic))
                syncWithHubAsync()
                return START_STICKY
            }
            ACTION_RESUME -> {
                SettingsRepository.setUserPanic(false)
                SettingsRepository.setAgentPaused(false)
                updateNotification()
                Status.post(getString(R.string.status_running))
                reconnectNow()
                syncWithHubAsync()
                return START_STICKY
            }
            ACTION_RECONNECT -> {
                reconnectNow()
                syncWithHubAsync()
                return START_STICKY
            }
        }
        connectWs()
        return START_STICKY
    }

    private fun currentSubtitle(): String {
        return when {
            SettingsRepository.isUserPanic() -> "PANIC रोक सक्रिय — खोलने के लिए Resume दबाएँ"
            SettingsRepository.isAgentPaused() -> "एजेंट द्वारा विराम (Paused) — नियंत्रण सक्रिय"
            wsJoined -> "क्लाउड रिले सक्रिय (शून्य-Termux) • सुरक्षित"
            else -> "क्लाउड रिले से जुड़ रहे हैं…"
        }
    }

    private fun notification(): Notification {
        val icon = Icon.createWithResource(this, R.drawable.ic_mab)
        val openAppIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Builder(this, MabApp.CHANNEL)
            .setSmallIcon(R.drawable.ic_mab)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(currentSubtitle())
            .setContentIntent(openAppIntent)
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

    private fun updateNotification() {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.notify(NOTIF_ID, notification())
        } catch (_: Exception) {}
    }

    private fun startFg(withProjection: Boolean) {
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                val fgsType = if (withProjection) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                }
                startForeground(NOTIF_ID, notification(), fgsType)
            } else if (Build.VERSION.SDK_INT >= 29 && withProjection) {
                startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            } else {
                startForeground(NOTIF_ID, notification())
            }
        } catch (e: Exception) {
            Status.post("FGS fallback: ${e.message}")
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
                } else {
                    startForeground(NOTIF_ID, notification())
                }
            } catch (_: Exception) {}
        }
    }

    fun upgradeToProjectionType() {
        projectionActive = true
        startFg(true)
    }

    private fun registerNetworkWatcher() {
        try {
            val cm = getSystemService(ConnectivityManager::class.java) ?: return
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val h = network.networkHandle
                    if (lastNetHandle != -1L && lastNetHandle != h) {
                        lastNetHandle = h
                        handler.postDelayed({
                            Status.post("नेटवर्क बदला — तुरंत रीकनेक्ट…")
                            reconnectNow()
                            syncWithHubAsync()
                        }, 600L)
                    } else {
                        lastNetHandle = h
                        if (!wsJoined && !wsConnecting) {
                            handler.postDelayed({ connectWs() }, 400L)
                        }
                    }
                }

                override fun onLost(network: Network) {
                    if (network.networkHandle == lastNetHandle) {
                        wsJoined = false
                        wsConnecting = false
                        updateNotification()
                    }
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            netCallback = cb
        } catch (_: Exception) {}
    }

    private fun realtimeTopic(): String = "realtime:${SettingsRepository.channelName()}"

    private fun buildRealtimeWsUrl(): String {
        val base = SettingsRepository.serverUrl()
        val wsOrigin = if (base.contains(".supabase.co")) {
            val host = base.substringAfter("://").substringBefore("/")
            "wss://$host/realtime/v1/websocket"
        } else {
            CloudDefaults.REALTIME_WS_URL
        }
        return "$wsOrigin?apikey=${URLEncoder.encode(CloudDefaults.ANON_KEY, "UTF-8")}&vsn=1.0.0"
    }

    private fun buildHubUrl(): String {
        val base = SettingsRepository.serverUrl().trimEnd('/')
        return if (base.startsWith("https://") && base.contains("/functions/v1/")) {
            base
        } else {
            CloudDefaults.HUB_URL
        }
    }

    @Synchronized
    private fun connectWs() {
        if (wsJoined || wsConnecting) return
        wsConnecting = true
        try { ws?.cancel() } catch (_: Exception) {}
        pendingReconnect?.let { handler.removeCallbacks(it) }
        handler.removeCallbacks(heartbeatRunnable)

        val url = buildRealtimeWsUrl()
        val topic = realtimeTopic()
        Status.post(getString(R.string.status_connecting))

        ws = wsHttp.newWebSocket(
            Request.Builder().url(url).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    lastFrameAtMs = System.currentTimeMillis()
                    val joinCfg = JSONObject()
                        .put("broadcast", JSONObject().put("ack", false).put("self", false))
                        .put("presence", JSONObject().put("enabled", false))
                        .put("private", false)
                    val joinMsg = JSONObject()
                        .put("topic", topic)
                        .put("event", "phx_join")
                        .put("payload", JSONObject().put("config", joinCfg))
                        .put("ref", "join_1")
                        .put("join_ref", "join_1")
                    webSocket.send(joinMsg.toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    lastFrameAtMs = System.currentTimeMillis()
                    handleRealtimeFrame(webSocket, text)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    if (webSocket === ws) {
                        wsJoined = false
                        wsConnecting = false
                        updateNotification()
                        scheduleReconnect()
                    }
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    if (webSocket === ws) {
                        wsJoined = false
                        wsConnecting = false
                        updateNotification()
                        scheduleReconnect()
                    }
                }
            }
        )
    }

    private fun handleRealtimeFrame(webSocket: WebSocket, text: String) {
        val msg = try { JSONObject(text) } catch (_: Exception) { return }
        val event = msg.optString("event")
        val ref = msg.optString("ref")

        if (event == "phx_reply" && ref == "join_1") {
            val status = msg.optJSONObject("payload")?.optString("status")
            if (status == "ok") {
                wsConnecting = false
                wsJoined = true
                reconnectAttempt = 0
                updateNotification()
                Status.post(getString(R.string.status_connected))
                handler.removeCallbacks(heartbeatRunnable)
                handler.postDelayed(heartbeatRunnable, 25_000L)
                syncWithHubAsync()
            } else {
                wsConnecting = false
                wsJoined = false
                scheduleReconnect()
            }
            return
        }

        if (event == "broadcast") {
            val outer = msg.optJSONObject("payload") ?: return
            val bEvent = outer.optString("event")
            if (bEvent == "mab_cmd") {
                val p = outer.optJSONObject("payload") ?: return
                val id = p.optString("id")
                val ts = p.optLong("ts", 0L)
                val op = p.optString("op")
                val argsJson = p.optString("argsJson", "{}")
                val sig = p.optString("sig")
                dispatchIncomingCommand(webSocket, id, ts, op, argsJson, sig, viaMailbox = false)
            }
        }
    }

    private fun markSeenOnce(id: String): Boolean {
        if (id.isBlank()) return false
        synchronized(seenIds) {
            if (seenIds.contains(id)) return false
            seenIds.add(id)
            while (seenIds.size > 300) {
                val it = seenIds.iterator()
                if (it.hasNext()) {
                    it.next()
                    it.remove()
                }
            }
            return true
        }
    }

    private fun dispatchIncomingCommand(
        webSocket: WebSocket?,
        id: String,
        ts: Long,
        op: String,
        argsJson: String,
        sig: String,
        viaMailbox: Boolean
    ) {
        val token = SettingsRepository.appToken()
        val expectedSig = CloudDefaults.hmacSha256Hex(token, "$id|$ts|$op|$argsJson")
        if (!CloudDefaults.timingSafeEquals(expectedSig, sig)) {
            Status.post("⚠ अमान्य हस्ताक्षर अस्वीकृत ($op)")
            return
        }
        if (abs(System.currentTimeMillis() - ts) > 300_000L) {
            return
        }
        if (!markSeenOnce(id)) {
            return
        }

        if (!viaMailbox && webSocket != null) {
            sendBroadcastEvent(webSocket, "mab_ack", JSONObject().put("id", id))
        }

        workerPool.execute {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val wl = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mab:cmd")?.apply {
                acquire(25_000L)
            }
            try {
                val args = try { JSONObject(argsJson) } catch (_: Exception) { JSONObject() }
                val responseObj = executeControlOrDeviceOp(op, args)
                val bodyStr = responseObj.toString()

                if (viaMailbox) {
                    postMailboxReply(id, bodyStr)
                } else {
                    sendChunkedOrSingleResult(webSocket ?: ws, id, bodyStr)
                }
            } catch (e: Exception) {
                val errStr = JSONObject()
                    .put("ok", false)
                    .put("error", JSONObject().put("code", "APP_ERROR").put("message", e.message ?: "त्रुटि"))
                    .toString()
                if (viaMailbox) postMailboxReply(id, errStr)
                else sendChunkedOrSingleResult(webSocket ?: ws, id, errStr)
            } finally {
                try { if (wl?.isHeld == true) wl.release() } catch (_: Exception) {}
            }
        }
    }

    private fun executeControlOrDeviceOp(op: String, args: JSONObject): JSONObject {
        val controlOps = setOf("bridge-status", "bridge-pause", "bridge-resume", "bridge-reconnect", "bridge-restart", "ping")

        if (SettingsRepository.isUserPanic() && op !in controlOps) {
            return JSONObject().put("ok", false).put(
                "error",
                JSONObject().put("code", "DEVICE_IN_PANIC")
                    .put("message", "फोन पर Panic Stop सक्रिय है — ऐप में Resume दबाएँ या अनुमति से mab_bridge_resume चलाएँ")
            )
        }
        if (SettingsRepository.isAgentPaused() && op !in controlOps) {
            return JSONObject().put("ok", false).put(
                "error",
                JSONObject().put("code", "BRIDGE_PAUSED")
                    .put("message", "MAB Bridge अभी विराम (Paused) मोड में है")
            )
        }

        return when (op) {
            "bridge-status" -> JSONObject().put("ok", true).put("data", buildBridgeStatus())
            "bridge-pause" -> {
                SettingsRepository.setAgentPaused(true)
                handler.post {
                    updateNotification()
                    Status.post("⏸ एजेंट द्वारा ब्रिज विराम (Paused)")
                }
                syncWithHubAsync()
                JSONObject().put("ok", true).put("data", JSONObject().put("paused", true))
            }
            "bridge-resume" -> {
                SettingsRepository.setAgentPaused(false)
                if (args.optBoolean("clearPanic", false)) {
                    SettingsRepository.setUserPanic(false)
                }
                handler.post {
                    updateNotification()
                    Status.post("▶ एजेंट द्वारा ब्रिज पुनः सक्रिय")
                }
                syncWithHubAsync()
                JSONObject().put("ok", true).put("data", JSONObject().put("resumed", true))
            }
            "bridge-reconnect" -> {
                handler.postDelayed({ reconnectNow() }, 250L)
                JSONObject().put("ok", true).put("data", JSONObject().put("reconnecting", true))
            }
            "bridge-restart" -> {
                handler.postDelayed({ restartSelfCleanly() }, 350L)
                JSONObject().put("ok", true).put("data", JSONObject().put("restarting", true))
            }
            else -> CommandExecutor.execute(applicationContext, op, args)
        }
    }

    private fun sendBroadcastEvent(sock: WebSocket?, eventName: String, innerPayload: JSONObject) {
        val s = sock ?: return
        val outer = JSONObject()
            .put("topic", realtimeTopic())
            .put("event", "broadcast")
            .put(
                "payload",
                JSONObject()
                    .put("type", "broadcast")
                    .put("event", eventName)
                    .put("payload", innerPayload)
            )
            .put("ref", "b_${System.nanoTime()}")
        try {
            s.send(outer.toString())
        } catch (_: Exception) {}
    }

    private fun sendChunkedOrSingleResult(sock: WebSocket?, id: String, bodyStr: String) {
        if (sock == null) {
            postMailboxReply(id, bodyStr)
            return
        }
        val maxSlice = 135_000
        if (bodyStr.length <= maxSlice) {
            sendBroadcastEvent(sock, "mab_res", JSONObject().put("id", id).put("body", bodyStr))
        } else {
            val total = ceil(bodyStr.length.toDouble() / maxSlice).toInt()
            for (i in 0 until total) {
                val start = i * maxSlice
                val end = (start + maxSlice).coerceAtMost(bodyStr.length)
                val slice = bodyStr.substring(start, end)
                sendBroadcastEvent(
                    sock,
                    "mab_res_chunk",
                    JSONObject()
                        .put("id", id)
                        .put("idx", i)
                        .put("total", total)
                        .put("chunk", slice)
                )
            }
        }
    }

    fun buildBridgeStatus(): JSONObject {
        val pInfo = try { packageManager.getPackageInfo(packageName, 0) } catch (_: Exception) { null }
        val vCode = if (Build.VERSION.SDK_INT >= 28) (pInfo?.longVersionCode ?: 0L) else (pInfo?.versionCode?.toLong() ?: 0L)
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
        return JSONObject()
            .put("wsConnected", wsJoined)
            .put("agentPaused", SettingsRepository.isAgentPaused())
            .put("userPanic", SettingsRepository.isUserPanic())
            .put("uptimeSec", (System.currentTimeMillis() - startedAtMs) / 1000L)
            .put("reconnectCount", reconnectCount)
            .put("appVersion", pInfo?.versionName ?: "2.0.0")
            .put("versionCode", vCode)
            .put("model", Build.MODEL)
            .put("android", Build.VERSION.RELEASE)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("a11yOn", A11y.service != null)
            .put("canInstallPackages", packageManager.canRequestPackageInstalls())
            .put("ignoringBatteryOpt", pm?.isIgnoringBatteryOptimizations(packageName) == true)
            .put("canWriteSettings", android.provider.Settings.System.canWrite(this))
            .put("foreground", A11y.service?.getLastPackage() ?: "")
            .put("battery", bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1)
            .put("charging", bm?.isCharging == true)
    }

    fun syncWithHubAsync() {
        workerPool.execute {
            try {
                val hub = buildHubUrl()
                val st = buildBridgeStatus()
                val statusStr = when {
                    SettingsRepository.isUserPanic() -> "panic"
                    SettingsRepository.isAgentPaused() -> "paused"
                    else -> "online"
                }
                val reqJson = JSONObject()
                    .put("status", statusStr)
                    .put("applied_seq", SettingsRepository.appliedSeq())
                    .put("model", Build.MODEL)
                    .put("android", Build.VERSION.RELEASE)
                    .put("app", st.optString("appVersion"))
                    .put("versionCode", st.optLong("versionCode"))
                    .put("foreground", st.optString("foreground"))
                    .put("battery", st.optInt("battery"))
                    .put("charging", st.optBoolean("charging"))
                    .put("a11y", st.optBoolean("a11yOn"))
                    .put("canInstall", st.optBoolean("canInstallPackages"))
                    .put("ignoringBatteryOpt", st.optBoolean("ignoringBatteryOpt"))
                    .put("wsUp", wsJoined)

                val req = Request.Builder()
                    .url("$hub/device/sync")
                    .header("Authorization", "Bearer ${SettingsRepository.appToken()}")
                    .post(reqJson.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()

                apiHttp.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val raw = resp.body?.string() ?: return@use
                    val j = JSONObject(raw)
                    val ch = j.optString("channel")
                    if (ch.isNotBlank() && ch != SettingsRepository.channelName()) {
                        SettingsRepository.setChannelName(ch)
                        handler.post { reconnectNow() }
                    }
                    val desiredSeq = j.optLong("desired_seq", 0L)
                    val desiredState = j.optString("desired_state", "running")
                    if (desiredSeq > SettingsRepository.appliedSeq()) {
                        SettingsRepository.setAppliedSeq(desiredSeq)
                        applyDesiredState(desiredState)
                    }
                    val cmds = j.optJSONArray("commands")
                    if (cmds != null) {
                        for (i in 0 until cmds.length()) {
                            val c = cmds.optJSONObject(i) ?: continue
                            dispatchIncomingCommand(
                                null,
                                c.optString("id"),
                                c.optLong("ts_ms", System.currentTimeMillis()),
                                c.optString("op"),
                                c.optString("args_json", "{}"),
                                c.optString("sig"),
                                viaMailbox = true
                            )
                        }
                    }
                }
            } catch (_: Exception) {}
        }
    }

    private fun applyDesiredState(state: String) {
        when (state) {
            "paused" -> {
                SettingsRepository.setAgentPaused(true)
                handler.post {
                    updateNotification()
                    Status.post("⏸ क्लाउड से विराम लागू")
                }
            }
            "running" -> {
                SettingsRepository.setAgentPaused(false)
                SettingsRepository.setUserPanic(false)
                handler.post {
                    updateNotification()
                    Status.post("▶ क्लाउड से सक्रिय अवस्था लागू")
                    if (!wsJoined) reconnectNow()
                }
            }
            "reconnect" -> {
                handler.post { reconnectNow() }
            }
            "restart_service" -> {
                handler.post { restartSelfCleanly() }
            }
        }
    }

    private fun postMailboxReply(id: String, resultJsonStr: String) {
        try {
            val hub = buildHubUrl()
            val payload = JSONObject().put("id", id).put("result", resultJsonStr)
            val req = Request.Builder()
                .url("$hub/device/reply")
                .header("Authorization", "Bearer ${SettingsRepository.appToken()}")
                .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            apiHttp.newCall(req).execute().close()
        } catch (_: Exception) {}
    }

    fun scheduleReconnect() {
        pendingReconnect?.let { handler.removeCallbacks(it) }
        reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(6)
        val delay = (1500L shl (reconnectAttempt - 1)).coerceAtMost(30_000L)
        Status.post(getString(R.string.status_reconnecting, delay / 1000))
        val r = Runnable {
            pendingReconnect = null
            connectWs()
        }
        pendingReconnect = r
        handler.postDelayed(r, delay)
    }

    @Synchronized
    fun reconnectNow() {
        reconnectCount++
        wsJoined = false
        wsConnecting = false
        try { ws?.close(1000, "reconnect") } catch (_: Exception) {}
        ws = null
        reconnectAttempt = 0
        connectWs()
    }

    private fun restartSelfCleanly() {
        Status.post("↻ ब्रिज सेवा रीस्टार्ट हो रही है…")
        try { ws?.close(1000, "restart") } catch (_: Exception) {}
        ws = null
        wsJoined = false
        wsConnecting = false
        ScreenCapture.stop()
        projectionActive = false
        reconnectNow()
        syncWithHubAsync()
    }

    fun sendTestPing(): Boolean {
        syncWithHubAsync()
        return if (wsJoined) {
            val hb = JSONObject()
                .put("topic", "phoenix")
                .put("event", "heartbeat")
                .put("payload", JSONObject())
                .put("ref", "ping_${System.currentTimeMillis()}")
            ws?.send(hb.toString()) == true
        } else {
            reconnectNow()
            true
        }
    }

    fun isWsConnected(): Boolean = wsJoined

    /**
     * Live Screen Viewer — latest screenshot को क्लाउड कैश में डालता है।
     * यह screenshot op के बाद automatic fire करता है, ताकि उपयोगकर्ता/एजेंट
     * /v1/screen/latest से तुरंत (zero round-trip) live screen देख सके।
     */
    /** v2.5.27: speculative prefetch (research: pattern-prediction prefetch = 20-48% speedup;
     *  only read-only pre-warm). After EVERY gesture, capture a FRESH frame ~450ms later
     *  (UI settled) and push it to the hub — so the agent's next LOOK is ZERO round-trips.
     *  Latest-wins: a newer gesture supersedes any pending push. */
    private val specPushGen = java.util.concurrent.atomic.AtomicInteger(0)
    fun scheduleSpeculativePush(delayMs: Long = 450L) {
        val my = specPushGen.incrementAndGet()
        workerPool.execute {
            try { Thread.sleep(delayMs) } catch (_: InterruptedException) { return@execute }
            if (my != specPushGen.get()) return@execute // superseded by a newer gesture
            try {
                val fresh = ScreenCapture.grab(1280, 70, fresh = true) ?: return@execute
                if (my != specPushGen.get()) return@execute
                pushScreenshotToCloud(fresh)
            } catch (_: Exception) {}
        }
    }

    fun pushScreenshotToCloud(result: JSONObject) {
        val b64 = result.optString("base64")
        if (b64.isBlank()) return
        workerPool.execute {
            try {
                val hub = buildHubUrl()
                val payload = JSONObject()
                    .put("base64", b64)
                    .put("width", result.optInt("width", 0))
                    .put("height", result.optInt("height", 0))
                    .put("via", result.optString("via", "a11y"))
                val req = Request.Builder()
                    .url("$hub/v1/screen/push")
                    .header("Authorization", "Bearer ${SettingsRepository.appToken()}")
                    .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()
                apiHttp.newCall(req).execute().close()
            } catch (_: Exception) {}
        }
    }

    /** v2.5.17: push the FULL live screen (frame + ui-tree + summary) to cloud in one call.
     *  The hub caches all three, so the agent can perceive the whole world-state with ZERO
     *  device round-trips (mab_live_screen). This is the "live screen, not screenshot" path. */
    fun pushLiveScreenToCloud(shot: JSONObject, tree: JSONObject, summary: JSONObject) {
        val b64 = shot.optString("base64")
        if (b64.isBlank()) return
        workerPool.execute {
            try {
                val hub = buildHubUrl()
                val payload = JSONObject()
                    .put("base64", b64)
                    .put("width", shot.optInt("width", 0))
                    .put("height", shot.optInt("height", 0))
                    .put("via", shot.optString("via", "a11y"))
                    .put("tree", tree.toString())
                    .put("summary", summary.toString())
                val req = Request.Builder()
                    .url("$hub/v1/screen/push")
                    .header("Authorization", "Bearer ${SettingsRepository.appToken()}")
                    .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()
                apiHttp.newCall(req).execute().close()
            } catch (_: Exception) {}
        }
    }

    fun sendForeground(pkg: String) {
        // केवल जब मुख्य पैकेज बदले, हल्के रूप में सिंक करें
        if (pkg.isNotBlank()) {
            syncWithHubAsync()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        netCallback?.let {
            try { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } catch (_: Exception) {}
        }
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
