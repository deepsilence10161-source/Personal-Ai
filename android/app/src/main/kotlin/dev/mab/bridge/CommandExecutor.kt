package dev.mab.bridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.BatteryManager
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
            "files-list" -> filesList(args)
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

    /**
     * Files-list was not fully recoverable from the decompiled APK. Returns a
     * safe empty listing so the op does not crash the bridge.
     */
    private fun filesList(args: JSONObject): JSONObject =
        JSONObject()
            .put("path", args.optString("path", ""))
            .put("files", JSONArray())
            .put("count", 0)
            .put("note", "files-list: decompile-limited stub in v1.1.2")
}
