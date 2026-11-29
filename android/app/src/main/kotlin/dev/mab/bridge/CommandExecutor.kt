package dev.mab.bridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.BatteryManager
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject

object CommandExecutor {
    private val APP_RE = Regex("^[A-Za-z][A-Za-z0-9._]+$")

    class OpException(val code: String, message: String) : Exception(message)

    fun execute(op: String, args: JSONObject): JSONObject {
        return try {
            JSONObject().put("ok", true).put("data", exec(op, args))
        } catch (e: OpException) {
            err(e.code, e.message ?: "त्रुटि")
        } catch (e: Exception) {
            err("APP_ERROR", e.message ?: "ऐप त्रुटि")
        }
    }

    private fun err(code: String, msg: String): JSONObject =
        JSONObject().put("ok", false)
            .put("error", JSONObject().put("code", code).put("message", msg))

    private fun coord(args: JSONObject, key: String): Int {
        val v = args.optInt(key, -1)
        if (v < 0 || v > 20000) throw OpException("VALIDATION", "$key अमान्य (0–20000)")
        return v
    }

    private fun a11y(): MabAccessibilityService =
        A11y.service
            ?: throw OpException(
                "A11Y_OFF",
                "Accessibility सेवा चालू नहीं है — ऐप में 'Accessibility चालू करें' दबाएँ"
            )

    private fun exec(op: String, args: JSONObject): JSONObject {
        val a = a11y()
        return when (op) {
            "apps-list" -> appsList(a)
            "battery" -> battery(a)
            "clipboard-read" -> clipboardRead(a)
            "clipboard-write" -> clipboardWrite(a, args)
            "files-list" -> filesList(a, args)
            "notifications" -> notifications(args)
            "open-app" -> openApp(a, args.optString("app"))
            "screenshot" -> ScreenCapture.grab(
                args.optInt("maxWidth", 720),
                args.optInt("quality", 55)
            )
                ?: throw OpException(
                    "CAPTURE_UNAVAILABLE",
                    "स्क्रीन-कैप्चर उपलब्ध नहीं — ऐप में 'स्क्रीन कैप्चर अनुमति' दबाएँ"
                )
            "screen" -> a.snapshot(args.optInt("maxNodes", 140))
            "scroll" -> scroll(a, args.optString("direction", "down")).apply {
                put("foreground", a.getLastPackage())
            }
            "tap" -> JSONObject().put("done", a.gestureTap(coord(args, "x"), coord(args, "y")))
                .put("foreground", a.getLastPackage())
            "long-press" -> JSONObject()
                .put("done", a.gestureLongPress(coord(args, "x"), coord(args, "y"), args.optLong("durationMs", 600)))
                .put("foreground", a.getLastPackage())
            "swipe" -> JSONObject()
                .put("done", a.gestureSwipe(
                    coord(args, "x1"), coord(args, "y1"),
                    coord(args, "x2"), coord(args, "y2"),
                    args.optLong("durationMs", 300)
                ))
                .put("foreground", a.getLastPackage())
            "back" -> JSONObject().put("done", a.globalBack())
            "home" -> JSONObject().put("done", a.globalHome())
            "double-tap" -> JSONObject()
                .put("done", a.gestureDoubleTap(coord(args, "x"), coord(args, "y")))
                .put("foreground", a.getLastPackage())
            "drag" -> JSONObject()
                .put("done", a.gestureDrag(
                    coord(args, "x1"), coord(args, "y1"),
                    coord(args, "x2"), coord(args, "y2"),
                    args.optLong("durationMs", 1500L)
                ))
                .put("foreground", a.getLastPackage())
            "find" -> {
                val t = args.optString("text").ifEmpty { null }
                val d = args.optString("desc").ifEmpty { null }
                val i = args.optString("id").ifEmpty { null }
                if (t == null && d == null && i == null)
                    throw OpException("VALIDATION", "find: text/desc/id में कोई एक आवश्यक")
                a.find(t, d, i, args.optInt("maxResults", 20))
            }
            "scroll-to-text" -> a.scrollToText(
                args.optString("direction", "down"),
                args.optString("text").ifEmpty { null },
                args.optString("desc").ifEmpty { null },
                args.optInt("maxScrolls", 8)
            )
            "wait-for-text" -> a.waitForText(
                args.optString("text").ifEmpty { null },
                args.optString("desc").ifEmpty { null },
                args.optLong("timeoutMs", 5000L),
                args.optLong("pollMs", 500L)
            )
            "app-info" -> appInfo(a, args.optString("app"))
            "force-stop" -> forceStop(a, args.optString("app"))
            "install-apk" -> installApk(a, args)
            // v1.4 native device-control ops (बिना Termux/root)
            "volume" -> volume(a, args)
            "lock" -> JSONObject().put("done", a.globalLock())
            "brightness" -> brightness(a, args)
            "type" -> {
                val text = args.optString("text")
                if (text.isEmpty() || text.length > 500)
                    throw OpException("VALIDATION", "text 1–500 अक्षर चाहिए")
                JSONObject()
                    .put("done", a.typeText(text, args.optString("mode", "replace")))
                    .put("foreground", a.getLastPackage())
            }
            "ping" -> JSONObject().put("done", true)
            else -> throw OpException("UNKNOWN_OP", "अज्ञात op: $op")
        }
    }

    private fun scroll(a: MabAccessibilityService, dir: String): JSONObject {
        val cx = a.displayWidth() / 2
        val cy = a.displayHeight() / 2
        val dy = (a.displayHeight() * 0.35).toInt()
        val dx = (a.displayWidth() * 0.35).toInt()
        val done = when (dir) {
            "up" -> a.gestureSwipe(cx, cy - dy, cx, cy + dy, 300)
            "down" -> a.gestureSwipe(cx, cy + dy, cx, cy - dy, 300)
            "left" -> a.gestureSwipe(cx + dx, cy, cx - dx, cy, 300)
            "right" -> a.gestureSwipe(cx - dx, cy, cx + dx, cy, 300)
            else -> throw OpException("VALIDATION", "direction: up|down|left|right")
        }
        return JSONObject().put("done", done).put("direction", dir)
    }

    private fun openApp(a: MabAccessibilityService, pkg: String): JSONObject {
        if (!APP_RE.matches(pkg))
            throw OpException("VALIDATION", "app package-name अमान्य (जैसे com.example.app)")
        val target = if (pkg == "settings") "com.android.settings" else pkg
        val intent = a.packageManager.getLaunchIntentForPackage(target)
            ?: throw OpException("APP_NOT_FOUND", "इस फोन पर ऐप नहीं मिला: $target")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        a.startActivity(intent)
        val deadline = System.currentTimeMillis() + 5000
        var verified = false
        var foreground: String? = null
        while (System.currentTimeMillis() < deadline) {
            foreground = a.getLastPackage()
            if (foreground == target) {
                verified = true
                break
            }
            Thread.sleep(250)
        }
        return JSONObject()
            .put("launched", true)
            .put("app", target)
            .put("verified", verified)
            .put("foreground", foreground)
    }

    private fun battery(ctx: Context): JSONObject {
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return JSONObject()
            .put("percent", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
            .put("charging", bm.isCharging)
    }

    private fun appInfo(ctx: Context, pkg: String): JSONObject {
        val pm = ctx.packageManager
        return try {
            val info = pm.getPackageInfo(pkg, 0)
            JSONObject()
                .put("app", pkg)
                .put("installed", true)
                .put("versionName", info.versionName ?: "")
                .put("versionCode", info.versionCode)
        } catch (_: Exception) {
            JSONObject().put("app", pkg).put("installed", false)
        }
    }

    private fun forceStop(ctx: Context, pkg: String): JSONObject {
        // forceStopPackage hidden system API hai — normal app use nahi kar sakta।
        // Rooted device (su) पर `am force-stop` shell से reliable hai; root न होने पर honest failure।
        return try {
            val p = ProcessBuilder("su", "-c", "am force-stop \"$pkg\"")
                .redirectErrorStream(true)
                .start()
            p.waitFor()
            val out = p.inputStream.bufferedReader().readText().trim()
            JSONObject().put("stopped", true).put("app", pkg).put("via", "su")
                .put("output", out.take(200))
        } catch (e: Exception) {
            JSONObject().put("stopped", false).put("app", pkg).put("error", e.message ?: "")
        }
    }

    /**
     * APK install via PackageInstaller session API (no root needed).
     * source: url (download to cache) या path (app-readable file).
     * requires REQUEST_INSTALL_PACKAGES permission. Result via InstallReceiver.
     * Returns {status:"pending", session, source} immediately; final result is async.
     */
    private fun installApk(ctx: Context, args: org.json.JSONObject): JSONObject {
        val url = args.optString("url")
        val path = args.optString("path")
        if (url.isBlank() && path.isBlank()) throw OpException("VALIDATION", "install-apk: url या path आवश्यक")
        return try {
            val pi = ctx.getSystemService(PackageInstaller::class.java) ?: run {
                return JSONObject().put("status", "error")
                    .put("error", "PackageInstaller service unavailable")
            }
            val params = PackageInstaller.SessionParams(
                2 // PackageInstaller.SessionParams.FLAG_INSTALL_REPLACE_EXISTING
            )
            val sessionId = pi.createSession(params)
            val intentSender = android.app.PendingIntent.getBroadcast(
                ctx, sessionId,
                Intent("dev.mab.bridge.INSTALL_RESULT").setPackage(ctx.packageName),
                android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
            ).intentSender
            pi.openSession(sessionId).use { session ->
                val cacheFile = java.io.File(ctx.cacheDir, "install-$sessionId.apk")
                if (url.isNotBlank()) {
                    java.net.URL(url).openStream().use { input ->
                        cacheFile.outputStream().use { output -> input.copyTo(output) }
                    }
                } else {
                    java.io.File(path).copyTo(cacheFile, overwrite = true)
                }
                session.openWrite("base.apk", 0, cacheFile.length()).use { fos ->
                    cacheFile.inputStream().use { it.copyTo(fos) }
                }
                session.commit(intentSender)
            }
            JSONObject().put("status", "pending").put("session", sessionId)
                .put("source", url.ifBlank { path })
        } catch (e: Exception) {
            JSONObject().put("status", "error").put("error", e.message ?: "")
        }
    }

    private fun appsList(ctx: Context): JSONObject {
        val pm: PackageManager = ctx.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = pm.queryIntentActivities(main, 0)
        val pairs = resolved.map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinct()
            .sortedBy { it.second.lowercase() }
        val arr = JSONArray()
        for ((pkg, label) in pairs) {
            arr.put(JSONObject().put("app", pkg).put("label", label))
        }
        return JSONObject().put("count", arr.length()).put("apps", arr)
    }

    private fun clipboardRead(ctx: Context): JSONObject {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip
        if (clip == null || clip.itemCount == 0) return JSONObject().put("empty", true)
        val text = clip.getItemAt(0).coerceToText(ctx).toString()
        return JSONObject()
            .put("text", text.take(4000))
            .put("items", clip.itemCount)
            .put("note", if (text.isEmpty()) "सामग्री खाली या OS द्वारा सीमित (background-पाठ-सीमा)" else "")
    }

    private fun clipboardWrite(ctx: Context, args: JSONObject): JSONObject {
        val text = args.optString("text")
        if (text.isEmpty() || text.length > 4000)
            throw OpException("VALIDATION", "text 1–4000 अक्षर चाहिए")
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("mab", text))
        return JSONObject().put("done", true)
    }

    private fun notifications(args: JSONObject): JSONObject {
        val listener = MabNotificationListener.getInstance()
            ?: throw OpException(
                "NOTIF_LISTENER_OFF",
                "सूचना-सेवा चालू नहीं — Settings → Special app access → Notification access → MAB चालू करें"
            )
        return listener.snapshot(args.optInt("limit", 20))
    }

    // v1.4 — docs (pdf/doc/xls/txt/...) के लिए MediaStore selection
    private val DOC_MIME_SELECTION = "${MediaStore.Files.FileColumns.MIME_TYPE} IN (?,?,?,?,?,?)"
    private val DOC_MIME_ARGS = arrayOf(
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "text/plain",
    )

    /**
     * v1.4 — असली files-list: MediaStore से images/video/audio/docs पढ़ें (read-only, बिना Termux)।
     * QUERY_ARG_LIMIT (Bundle query, API 26+) से कैप किया गया — कम RAM, तेज़।
     */
    private fun filesList(ctx: Context, args: JSONObject): JSONObject {
        val kind = (args.optString("kind").ifEmpty { "images" })
            .takeIf { it in setOf("images", "video", "audio", "docs") } ?: "images"
        val limit = args.optInt("limit", 30).coerceIn(1, 200)
        val arr = JSONArray()
        return try {
            val uri = when (kind) {
                "video" -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                "audio" -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                "docs" -> MediaStore.Files.getContentUri("external")
                else -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            }
            val cols = arrayOf(
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.DATA,
            )
            // 4-arg Bundle overload (API 26+): selection/args/limit/sort सब Bundle में; 5-arg classic
            // overload sortOrder:String? लेता है, इसलिए Bundle वाला ही सही है (बिना root/extra-perm)।
            val bundle = Bundle().apply {
                putString(android.content.ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")
                putInt(android.content.ContentResolver.QUERY_ARG_LIMIT, limit)
                if (kind == "docs") {
                    putString(android.content.ContentResolver.QUERY_ARG_SQL_SELECTION, DOC_MIME_SELECTION)
                    putStringArray(android.content.ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, DOC_MIME_ARGS)
                }
            }
            ctx.contentResolver.query(uri, cols, bundle, null)?.use { c ->
                val iName = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val iSize = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val iMod = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
                val iData = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATA)
                while (c.moveToNext() && arr.length() < limit) {
                    arr.put(JSONObject().apply {
                        put("name", c.getString(iName) ?: "")
                        put("size", if (c.isNull(iSize)) 0L else c.getLong(iSize))
                        put("modifiedSec", if (c.isNull(iMod)) 0L else c.getLong(iMod))
                        put("path", if (c.isNull(iData)) "" else c.getString(iData))
                    })
                }
            }
            JSONObject().put("kind", kind).put("count", arr.length()).put("files", arr).put("note", "")
        } catch (e: Exception) {
            JSONObject().put("kind", kind).put("count", arr.length()).put("files", arr)
                .put("note", "files-list: कुछ मीडिया नहीं पढ़ा जा सका (अनुमति/Android-संस्करण): ${e.message?.take(160)}")
        }
    }

    /**
     * v1.4 — ऑडियो वॉल्यूम पढ़ें/बदलें (AudioManager; बिना root)।
     * action: get|set|up|down; stream: music|ring|alarm|call|system|notification; level 0–100 (set के लिए)।
     */
    private fun volume(ctx: Context, args: JSONObject): JSONObject {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val streamMap = mapOf(
            "music" to AudioManager.STREAM_MUSIC,
            "ring" to AudioManager.STREAM_RING,
            "alarm" to AudioManager.STREAM_ALARM,
            "call" to AudioManager.STREAM_VOICE_CALL,
            "system" to AudioManager.STREAM_SYSTEM,
            "notification" to AudioManager.STREAM_NOTIFICATION,
        )
        val key = (args.optString("stream").ifEmpty { "music" }).takeIf { it in streamMap } ?: "music"
        val s = streamMap[key]!!
        val action = (args.optString("action").ifEmpty { "get" }).takeIf { it in setOf("get", "set", "up", "down") } ?: "get"
        val max = am.getStreamMaxVolume(s)
        val res = JSONObject().put("stream", key).put("max", max)
        val flags = if (args.optBoolean("showUi", false)) AudioManager.FLAG_SHOW_UI else 0
        when (action) {
            "set" -> {
                val lvl = args.optInt("level", -1)
                if (lvl < 0 || lvl > 100) throw OpException("VALIDATION", "volume: level 0–100 चाहिए")
                am.setStreamVolume(s, (lvl * max) / 100, flags)
            }
            "up" -> am.adjustStreamVolume(s, AudioManager.ADJUST_RAISE, flags)
            "down" -> am.adjustStreamVolume(s, AudioManager.ADJUST_LOWER, flags)
        }
        val cur = am.getStreamVolume(s)
        res.put("current", cur).put("percent", if (max > 0) (cur * 100 / max) else 0)
        return res
    }

    /**
     * v1.4 — सिस्टम स्क्रीन-ब्राइटनेस पढ़ें (get) और, अगर WRITE_SETTINGS अनुमति हो, बदलें (set)।
     * बिना अनुमति के error नहीं देता — सिर्फ canWrite:false। बिना root।
     */
    private fun brightness(ctx: Context, args: JSONObject): JSONObject {
        val cr = ctx.contentResolver
        val canWrite = Settings.System.canWrite(ctx)
        val cur = try { Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS) } catch (_: Exception) { -1 }
        val mode = try { Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE) } catch (_: Exception) { -1 }
        val res = JSONObject().put("current", cur).put("mode", mode).put("canWrite", canWrite)
        if (args.optString("action", "get") == "set") {
            if (!canWrite) {
                res.put("set", false).put("reason", "WRITE_SETTINGS अनुमति नहीं — ऐप को Settings.ACTION_MANAGE_WRITE_SETTINGS से दें")
                return res
            }
            val lvl = args.optInt("level", -1)
            if (lvl < 0 || lvl > 100) throw OpException("VALIDATION", "brightness: level 0–100 चाहिए")
            val b = (lvl * 255) / 100
            Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, b)
            res.put("set", true).put("setLevel", b)
        }
        return res
    }
}
