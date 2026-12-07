package dev.mab.bridge

import android.app.ActivityManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.provider.MediaStore
import android.provider.Settings
import android.widget.Toast
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.zip.ZipFile
import okhttp3.OkHttpClient
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.devanagari.DevanagariTextRecognizerOptions
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

object CommandExecutor {
    private val APP_RE = Regex("^[A-Za-z][A-Za-z0-9._]+$")

    private val dlHttp = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    class OpException(val code: String, message: String) : Exception(message)

    fun execute(ctx: Context, op: String, args: JSONObject): JSONObject {
        val res = try {
            JSONObject().put("ok", true).put("data", exec(ctx, op, args))
        } catch (e: OpException) {
            err(e.code, e.message ?: "त्रुटि")
        } catch (e: Exception) {
            err("APP_ERROR", e.message ?: "ऐप त्रुटि")
        }
        recordHistory(op, args, res)
        return res
    }

    // ---- Action history + best-effort undo ----
    private val history = ArrayDeque<JSONObject>()
    private fun recordHistory(op: String, args: JSONObject, res: JSONObject) {
        synchronized(history) {
            history.addLast(
                JSONObject()
                    .put("op", op)
                    .put("ts", System.currentTimeMillis())
                    .put("ok", res.optBoolean("ok", false))
                    .put("args", args.toString().take(160))
                    .put("result", res.toString().take(160))
            )
            if (history.size > 50) history.removeFirst()
        }
    }

    fun actionHistory(): JSONObject = synchronized(history) {
        JSONObject().put("count", history.size).put("items", JSONArray(history.toList()))
    }

    fun actionUndo(steps: Int): JSONObject {
        val n = steps.coerceIn(1, 20)
        var backs = 0
        for (i in 0 until n) {
            if (a11yOrNull()?.globalBack() == true) {
                backs++
                try { Thread.sleep(120) } catch (_: Exception) {}
            } else break
        }
        synchronized(history) {
            for (i in 0 until backs) history.removeLast()
        }
        return JSONObject().put("undone", backs).put("requested", n)
    }

    /** v2.3: trigger MediaProjection consent dialog on the device (one tap by user). */
    private fun captureEnable(ctx: Context): JSONObject {
        return try {
            MainActivity.requestCapture()
            JSONObject().put("ok", true).put("requested", true)
                .put("note", "MediaProjection अनुमति dialog दबाएँ — एक बार की जांच")
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message)
        }
    }

    /** v2.3: persistent capture session status. */
    private fun captureStatus(): JSONObject = JSONObject()
        .put("active", ScreenCapture.isActive())
        .put("lastError", ScreenCapture.getLastError())
        .put("cached", ScreenCapture.latestJson() != null)

    /** v2.3: key events — back/home/recents/notifications/volume. */
    private fun keyEvent(ctx: Context, args: JSONObject): JSONObject {
        val key = args.optString("key").lowercase()
        val a = a11y()
        return when (key) {
            "back" -> JSONObject().put("ok", a.globalBack()).put("key", "back")
            "home" -> JSONObject().put("ok", a.globalHome()).put("key", "home")
            "recents" -> JSONObject().put("ok", a.globalRecents()).put("key", "recents")
            "notifications" -> JSONObject().put("ok", a.globalNotifications()).put("key", "notifications")
            "volume-up" -> {
                val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                am?.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, 0)
                JSONObject().put("ok", am != null).put("key", "volume-up")
            }
            "volume-down" -> {
                val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                am?.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, 0)
                JSONObject().put("ok", am != null).put("key", "volume-down")
            }
            "enter" -> a.pressEnter(args.optString("targetText", null), args.optString("targetDesc", null))
            "del", "delete" -> a.pressDel(args.optString("targetText", null), args.optString("targetDesc", null))
            else -> throw OpException("VALIDATION", "key: back|home|recents|notifications|volume-up|volume-down|enter|del")
        }
    }

    /** v2.3: swipe from an element center in a direction. */
    private fun swipeElement(
        text: String?, desc: String?, id: String?, className: String?, exact: Boolean,
        direction: String, distance: Int, durationMs: Long,
    ): JSONObject {
        val info = a11y().elementInfo(text, desc, id, className, exact)
            ?: throw OpException("NOT_FOUND", "ويچھا element नहीं मिल सका")
        val x = info.optInt("x")
        val y = info.optInt("y")
        val a = a11y()
        val dist = if (distance > 0) distance else (a.displayHeight() / 3).coerceAtLeast(120)
        val (x2, y2) = when (direction.lowercase()) {
            "down" -> x to y + dist
            "up" -> x to y - dist
            "right" -> x + dist to y
            "left" -> x - dist to y
            else -> throw OpException("VALIDATION", "direction: up|down|left|right")
        }
        val ok = a.gestureSwipe(x, y, x2, y2, durationMs)
        return JSONObject().put("ok", ok).put("from", JSONObject().put("x", x).put("y", y))
            .put("to", JSONObject().put("x", x2).put("y", y2))
    }

    /** v2.3: double tap on an element. */
    private fun doubleTapElement(
        text: String?, desc: String?, id: String?, className: String?, exact: Boolean,
    ): JSONObject {
        val info = a11y().elementInfo(text, desc, id, className, exact)
            ?: throw OpException("NOT_FOUND", "ويچھا element नहीं मिल सका")
        val x = info.optInt("x")
        val y = info.optInt("y")
        val ok = a11y().gestureDoubleTap(x, y)
        return JSONObject().put("ok", ok).put("x", x).put("y", y).put("tapped", ok)
    }

    /** v2.3: list all matching elements (batch). */
    private fun findAllElements(
        text: String?, desc: String?, id: String?, className: String?, exact: Boolean, max: Int,
    ): JSONObject {
        return a11y().findAll(text, desc, id, className, exact, max.coerceIn(1, 100))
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

    private fun exec(ctx: Context, op: String, args: JSONObject): JSONObject {
        // v2.5: batch multiple ops in ONE device call — eliminates hub round-trips between steps
        if (op == "multi-op") {
            val steps = args.optJSONArray("steps") ?: return JSONObject().put("ok", false).put("error", "steps आवश्यक")
            val results = JSONArray()
            var idx = 0
            while (idx < steps.length()) {
                val st = steps.optJSONObject(idx)
                idx++
                if (st == null) continue
                val subOp = st.optString("op", "")
                val subArgs = st.optJSONObject("args") ?: JSONObject()
                val sub = try {
                    JSONObject().put("ok", true).put("data", exec(ctx, subOp, subArgs))
                } catch (e: OpException) {
                    JSONObject().put("ok", false).put("code", e.code).put("error", e.message ?: "")
                } catch (e: Exception) {
                    JSONObject().put("ok", false).put("code", "APP_ERROR").put("error", e.message ?: "")
                }
                sub.put("step", idx - 1).put("op", subOp)
                results.put(sub)
                if (!sub.optBoolean("ok", false) && st.optString("onError", "stop") != "continue") break
            }
            return JSONObject().put("executed", results.length()).put("results", results)
        }
        // वे क्रियाएँ जिन्हें Accessibility की आवश्यकता नहीं है (तब भी चलेंगी जब A11y बंद हो!)
        when (op) {
            "ping" -> return JSONObject().put("done", true).put("ts", System.currentTimeMillis())
            "battery" -> return battery(ctx)
            "device-specs" -> return deviceSpecs(ctx)
            "apps-list" -> return appsList(ctx)
            "app-info" -> return appInfo(ctx, args.optString("app"))
            "clipboard-read" -> return clipboardRead(ctx)
            "clipboard-write" -> return clipboardWrite(ctx, args)
            "copy-element-text" -> return copyElementText(ctx, args)
            "auto-act" -> return autoAct(args)
            "act" -> return act(ctx, args)
            "script" -> return script(ctx, args)
            "smart-input" -> return smartInput(args)
            "social-open" -> return socialOpen(ctx, args)
            "social-send" -> return socialSend(ctx, args)
            "social-read" -> return socialRead(ctx, args)
            "social-status" -> return socialStatus(args)
            "files-list" -> return filesList(ctx, args)
            "notifications" -> return notifications(args)
            "notifications-dismiss" -> return notificationsDismiss(ctx, args)
            "volume" -> return volume(ctx, args)
            "brightness" -> return brightness(ctx, args)
            "open-app" -> return openApp(ctx, args.optString("app"))
            "open-url" -> return openUrl(ctx, args.optString("url"))
            "wake" -> return wakeScreen(ctx)
            "toast" -> return showToast(ctx, args.optString("text"))
            "force-stop" -> return forceStop(args.optString("app"))
            "uninstall" -> return uninstallApp(ctx, args.optString("app"))
            "storage-stats" -> return storageStats(ctx)
            "network-status" -> return networkStatus(ctx)
            "app-clear-data" -> return appClearData(ctx, args)
            "tasker-run" -> return taskerRun(ctx, args)
            "find-element" -> return a11y().elementInfo(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
            ) ?: JSONObject().put("found", false)
            "tap-element" -> return a11y().tapElement(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
            )
            "long-press-element" -> return a11y().longPressElement(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
                args.optLong("durationMs", 600L),
            )
            "input-element" -> return a11y().inputElement(
                args.optString("text"),
                args.optString("mode", "replace"),
                args.optString("targetText").ifBlank { null },
                args.optString("targetDesc").ifBlank { null },
                args.optString("targetId").ifBlank { null },
                args.optString("targetClass").ifBlank { null },
                args.optBoolean("exact", false),
            )
            "scroll-to-element" -> return a11y().scrollToElement(
                args.optString("direction", "down"),
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
                args.optInt("maxScrolls", 20),
            )
            "screen-stream" -> return screenStream(ctx, args)
            "action-history" -> return actionHistory()
            "settle" -> return a11y().settle(args.optLong("maxWaitMs", 3000L))
            "wait-for-element" -> return a11y().waitForElement(
                args.optString("text", null), args.optString("desc", null),
                args.optString("id", null), args.optString("class", null),
                args.optBoolean("exact", false), args.optLong("timeoutMs", 5000L)
            )
            "smart-tap" -> return a11y().smartTap(
                args.optString("text", null), args.optString("desc", null),
                args.optString("id", null), args.optString("class", null),
                args.optBoolean("exact", false),
                args.optString("direction", "down"),
                args.optInt("maxScrolls", 8),
                args.optLong("settleMs", 500L),
            )
            "find-tap" -> return a11y().findTap(
                args.optString("text", null), args.optString("desc", null),
                args.optString("id", null), args.optString("class", null),
                args.optBoolean("exact", false)
            )
            "gesture-sequence" -> return a11y().gestureSequence(args.optJSONArray("steps") ?: JSONArray())
            "action-undo" -> return actionUndo(args.optInt("steps", 1))
            "capture-enable" -> return captureEnable(ctx)
            "capture-status" -> return captureStatus()
            "key-event" -> return keyEvent(ctx, args)
            "swipe" -> {
                val ok = a11y().gestureSwipe(
                    args.optInt("x1"), args.optInt("y1"),
                    args.optInt("x2"), args.optInt("y2"),
                    args.optLong("durationMs", 300L),
                )
                return JSONObject().put("ok", ok)
            }
            "swipe-element" -> return swipeElement(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
                args.optString("direction", "down"),
                args.optInt("distance", 0),
                args.optLong("durationMs", 300L),
            )
            "double-tap-element" -> return doubleTapElement(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
            )
            "find-all-elements" -> return findAllElements(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
                args.optInt("max", 20),
            )
            "install-apk" -> return installApk(ctx, args)
            "self-update" -> {
                val u = args.optString("url").ifBlank { CloudDefaults.DEFAULT_APK_URL }
                return installApk(ctx, JSONObject(args.toString()).put("url", u))
            }
        }

        // स्क्रीनशॉट: पहले cached MediaProjection frame (instant), फिर fresh capture, अन्यथा a11y!
        if (op == "screenshot") {
            val maxW = args.optInt("maxWidth", 720)
            val qual = args.optInt("quality", 55)
            var via: String
            var result: JSONObject
            // Fast path: persistent MediaProjection cache — zero capture latency
            val cached = ScreenCapture.latestJson()
            if (cached != null) {
                result = cached
                via = "mediaProjection-cache"
            } else {
                val grabbed = ScreenCapture.grab(maxW, qual)
                if (grabbed != null) {
                    result = grabbed
                    via = "mediaProjection"
                } else {
                    val a = a11y()
                    result = a.grabScreenshotA11y(maxW, qual)
                        ?: throw OpException(
                            "CAPTURE_UNAVAILABLE",
                            "स्क्रीनशॉट उपलब्ध नहीं हो सका — सुनिश्चित करें Accessibility चालू है (या Android 10 से पुराने फोन पर स्क्रीन कैप्चर अनुमति दें)"
                        )
                    via = "a11y"
                }
            }
            // Live Screen Viewer — क्लाउड कैश में ताज़ा स्क्रीनशॉट डालें (zero round-trip viewing)
            NodeBridgeService.getInstance()?.pushScreenshotToCloud(result)
            return result.put("via", via).put("cached", true)
        }
        if (op == "ocr") {
            return ocr(ctx, args)
        }
        if (op == "vision") {
            // v2.5.24: screenshot + OCR(boxes) + screen-summary in ONE device round-trip.
            // OCR runs on the SAME frame as the screenshot (single capture = consistent state).
            val shotRes = exec(
                ctx, "screenshot",
                JSONObject().put("maxWidth", args.optInt("maxWidth", 720))
                    .put("quality", args.optInt("quality", 55))
            )
            val ocrRes = try {
                val b64 = shotRes.optString("base64", "")
                if (b64.isEmpty()) JSONObject().put("ok", false).put("error", "screenshot unavailable")
                else {
                    val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    if (bmp == null) JSONObject().put("ok", false).put("error", "bitmap decode failed")
                    else ocrFromBitmap(ctx, bmp)
                }
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "ocr exception")
            }
            val sumRes = screenSummary(args.optInt("maxNodes", 140))
            return JSONObject().put("shot", shotRes).put("ocr", ocrRes).put("summary", sumRes)
        }
        // v2.5.25: canvas-native find — OCR text match + box-center tap in ONE round-trip.
        if (op == "ocr-find") {
            return ocrFind(ctx, args)
        }
        if (op == "wait-for-ocr") {
            return waitForOcr(ctx, args)
        }
        // v2.5.25: pixel-level change detection — works on canvas games where the
        // a11y tree is empty and screen-fingerprint always hashes the same.
        if (op == "frame-fingerprint") {
            return frameFingerprint(args)
        }
        // v2.5.28 — MAB-HANDOFF P0-1/P1-2/P1-3: device-side vision command layer
        if (op == "find-image") return VisionOps.findImage(ctx, visionHost, args)
        if (op == "wait-image") return VisionOps.waitImage(ctx, visionHost, args)
        if (op == "tap-image") return VisionOps.tapImage(ctx, visionHost, args)
        if (op == "expect-image") return VisionOps.expectImage(ctx, visionHost, args)
        if (op == "classify-screen") return VisionOps.classifyScreen(ctx, visionHost, args)
        if (op == "propose-anchors") return VisionOps.proposeAnchors(ctx, visionHost, args)
        if (op == "capture-templates") return VisionOps.captureTemplates(ctx, visionHost, args)
        if (op == "set-states") return VisionOps.setStates(ctx, args)
        if (op == "screen-summary") {
            return screenSummary(args.optInt("maxNodes", 140))
        }
        if (op == "ui-tree") {
            return a11y().uiTree(args.optInt("maxNodes", 300), args.optInt("maxDepth", 25))
        }
        if (op == "observe") {
            // v2.5: complete "see" in ONE device call — screenshot + nested ui-tree + summary
            val maxW = args.optInt("maxWidth", 720)
            val qual = args.optInt("quality", 50)
            val shot = ScreenCapture.latestJson() ?: ScreenCapture.grab(maxW, qual)
            val tree = a11y().uiTree(args.optInt("maxNodes", 300), args.optInt("maxDepth", 20))
            val sum = screenSummary(120)
            return JSONObject()
                .put("screenshot", shot)
                .put("tree", tree)
                .put("summary", sum)
        }
        if (op == "element-screenshot") {
            // v2.5: crop a specific element's region for focused agent vision
            val info = a11y().elementInfo(
                args.optString("text", null), args.optString("desc", null),
                args.optString("id", null), args.optString("class", null),
                args.optBoolean("exact", false)
            ) ?: throw OpException("NOT_FOUND", "element-screenshot: element न मिली")
            val bounds = info.optString("bounds", "")
            val nums = bounds.filter { it.isDigit() || it == '-' }.map { it.toString().toIntOrNull() ?: 0 }
            if (nums.size < 4) throw OpException("VALIDATION", "invalid bounds: $bounds")
            val shot = ScreenCapture.grabCrop(
                args.optInt("maxWidth", 480), args.optInt("quality", 60),
                nums[0], nums[1], nums[2], nums[3]
            ) ?: ScreenCapture.grab(args.optInt("maxWidth", 480), args.optInt("quality", 60))
            return JSONObject().put("screenshot", shot).put("bounds", bounds).put("label", info.optString("text", "").take(80))
        }

        // शेष सभी UI/स्पर्श क्रियाएँ Accessibility से चलती हैं
        val a = a11y()
        return when (op) {
            "screen" -> a.snapshot(args.optInt("maxNodes", 140))
            "perceive" -> a.perceive(args.optInt("maxNodes", 200), args.optBoolean("roles", true))
                .put("foreground", a.getLastPackage())
            "scroll" -> scroll(a, args.optString("direction", "down")).apply {
                put("foreground", a.getLastPackage())
            }
            "tap" -> JSONObject().put("done", a.gestureTap(coord(args, "x"), coord(args, "y")))
                .put("foreground", a.getLastPackage())
            "tap-ref" -> a.tapByRef(args.optString("ref", ""))
                .put("foreground", a.getLastPackage())
            "long-press" -> JSONObject()
                .put("done", a.gestureLongPress(coord(args, "x"), coord(args, "y"), args.optLong("durationMs", 600)))
                .put("foreground", a.getLastPackage())
            "swipe" -> JSONObject()
                .put(
                    "done",
                    a.gestureSwipe(
                        coord(args, "x1"), coord(args, "y1"),
                        coord(args, "x2"), coord(args, "y2"),
                        args.optLong("durationMs", 300)
                    )
                )
                .put("foreground", a.getLastPackage())
            "double-tap" -> JSONObject()
                .put("done", a.gestureDoubleTap(coord(args, "x"), coord(args, "y")))
                .put("foreground", a.getLastPackage())
            "zoom" -> a.zoom(
                args.optString("direction", "in"),
                if (args.has("x")) coord(args, "x") else 0,
                if (args.has("y")) coord(args, "y") else 0,
            ).put("foreground", a.getLastPackage())
            "drag" -> JSONObject()
                .put(
                    "done",
                    a.gestureDrag(
                        coord(args, "x1"), coord(args, "y1"),
                        coord(args, "x2"), coord(args, "y2"),
                        args.optLong("durationMs", 1500L)
                    )
                )
                .put("foreground", a.getLastPackage())
            "back" -> JSONObject().put("done", a.globalBack())
            "home" -> JSONObject().put("done", a.globalHome())
            "recents" -> JSONObject().put("done", a.globalRecents())
            "notifications-shade" -> JSONObject().put("done", a.globalNotifications())
            "quick-settings" -> JSONObject().put("done", a.globalQuickSettings())
            "lock" -> JSONObject().put("done", a.globalLock())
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
            "type" -> {
                val text = args.optString("text")
                if (text.isEmpty() || text.length > 5000)
                    throw OpException("VALIDATION", "text 1–5000 अक्षर चाहिए")
                JSONObject()
                    .put("done", a.typeText(text, args.optString("mode", "replace")))
                    .put("foreground", a.getLastPackage())
            }
            "paste" -> a.paste(args.optString("text")).put("foreground", a.getLastPackage())
            "select-all" -> a.selectAll().put("foreground", a.getLastPackage())
            "toggle" -> a.toggleElement(
                args.optString("text").ifBlank { null },
                args.optString("desc").ifBlank { null },
                args.optString("id").ifBlank { null },
                args.optString("class").ifBlank { null },
                args.optBoolean("exact", false),
                args.optString("to").ifBlank { null },
            ).put("foreground", a.getLastPackage())
            "dismiss-keyboard" -> a.dismissKeyboard()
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

    private fun openApp(ctx: Context, pkg: String): JSONObject {
        if (!APP_RE.matches(pkg))
            throw OpException("VALIDATION", "app package-name अमान्य (जैसे com.example.app)")
        val target = if (pkg == "settings") "com.android.settings" else pkg
        val intent = ctx.packageManager.getLaunchIntentForPackage(target)
            ?: throw OpException("APP_NOT_FOUND", "इस फोन पर ऐप नहीं मिला: $target")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)

        val a = A11y.service
        var verified = false
        var foreground: String? = null
        if (a != null) {
            val deadline = System.currentTimeMillis() + 4500L
            while (System.currentTimeMillis() < deadline) {
                foreground = a.getLastPackage()
                if (foreground == target) {
                    verified = true
                    break
                }
                Thread.sleep(220)
            }
        }
        return JSONObject()
            .put("launched", true)
            .put("app", target)
            .put("verified", verified)
            .put("foreground", foreground ?: "")
    }

    private fun openUrl(ctx: Context, url: String): JSONObject {
        if (url.isBlank()) throw OpException("VALIDATION", "url आवश्यक है")
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        return JSONObject().put("opened", true).put("url", url)
    }

    @Suppress("DEPRECATION")
    private fun wakeScreen(ctx: Context): JSONObject {
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wl = pm.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "mab:wake"
        )
        wl.acquire(5000L)
        return JSONObject().put("interactive", pm.isInteractive).put("woke", true)
    }

    private fun showToast(ctx: Context, msg: String): JSONObject {
        if (msg.isBlank()) throw OpException("VALIDATION", "text आवश्यक है")
        val clean = msg.take(160)
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(ctx, clean, Toast.LENGTH_SHORT).show()
        }
        return JSONObject().put("shown", true).put("text", clean)
    }

    private fun battery(ctx: Context): JSONObject {
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return JSONObject()
            .put("percent", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
            .put("charging", bm.isCharging)
    }

    private fun deviceSpecs(ctx: Context): JSONObject {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)

        val stat = StatFs(Environment.getDataDirectory().path)
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val caps = cm?.activeNetwork?.let { cm.getNetworkCapabilities(it) }
        val netType = when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "other"
        }

        val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val pInfo = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0) } catch (_: Exception) { null }
        val vCode = if (Build.VERSION.SDK_INT >= 28) (pInfo?.longVersionCode ?: 0L) else (pInfo?.versionCode?.toLong() ?: 0L)

        return JSONObject()
            .put("manufacturer", Build.MANUFACTURER)
            .put("model", Build.MODEL)
            .put("android", Build.VERSION.RELEASE)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("mabVersion", pInfo?.versionName ?: "2.0.0")
            .put("mabVersionCode", vCode)
            .put("ramTotalMb", memInfo.totalMem / (1024 * 1024))
            .put("ramAvailMb", memInfo.availMem / (1024 * 1024))
            .put("storageFreeMb", stat.availableBytes / (1024 * 1024))
            .put("storageTotalMb", stat.totalBytes / (1024 * 1024))
            .put("network", netType)
            .put("interactive", pm?.isInteractive == true)
            .put("permissions", JSONObject()
                .put("accessibility", A11y.service != null)
                .put("notificationListener", MabNotificationListener.getInstance() != null)
                .put("installUnknownApps", ctx.packageManager.canRequestPackageInstalls())
                .put("ignoringBatteryOptimizations", pm?.isIgnoringBatteryOptimizations(ctx.packageName) == true)
                .put("writeSettings", Settings.System.canWrite(ctx))
            )
    }

    private fun appInfo(ctx: Context, pkg: String): JSONObject {
        if (pkg.isBlank()) throw OpException("VALIDATION", "app आवश्यक है")
        val pm = ctx.packageManager
        return try {
            val info = pm.getPackageInfo(pkg, 0)
            val vCode = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
            JSONObject()
                .put("app", pkg)
                .put("installed", true)
                .put("versionName", info.versionName ?: "")
                .put("versionCode", vCode)
        } catch (_: Exception) {
            JSONObject().put("app", pkg).put("installed", false)
        }
    }

    private fun forceStop(pkg: String): JSONObject {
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

    private fun uninstallApp(ctx: Context, pkg: String): JSONObject {
        if (pkg.isBlank()) return JSONObject().put("uninstalled", false).put("error", "app name आवश्यक है")
        // Root path (reliable). Non-root fallback needs DELETE_PACKAGES (rarely granted).
        return try {
            val p = ProcessBuilder("su", "-c", "pm uninstall --user 0 \"$pkg\"")
                .redirectErrorStream(true)
                .start()
            p.waitFor()
            val out = p.inputStream.bufferedReader().readText().trim()
            val ok = out.contains("Success") || out.contains("Uninstalled")
            JSONObject().put("uninstalled", ok).put("app", pkg).put("via", "su")
                .put("output", out.take(200))
        } catch (e: Exception) {
            JSONObject().put("uninstalled", false).put("app", pkg)
                .put("error", "root unavailable — pm uninstall को root/DELETE_PACKAGES आवश्यक है")
        }
    }

    // v2.5.24: singleton recognizer — reused across OCR calls (bundled model; no per-call reload/close).
    @Volatile private var ocrRec: TextRecognizer? = null
    private fun sharedRec(): TextRecognizer = ocrRec ?: synchronized(this) {
        ocrRec ?: TextRecognition.getClient(
            DevanagariTextRecognizerOptions.Builder().build()
        ).also { ocrRec = it }
    }

    /**
     * v2.5.24: OCR a decoded bitmap → text + line/word bounding boxes (image coords)
     * + imgW/imgH + screenW/screenH so the agent can map a label's box center to a
     * real screen coordinate and tap it — the accuracy mechanism from the live-loop
     * spec (never guess coordinates).
     */
    /** v2.5.27: luma hash (48x96, FNV-1a 32) of the OCR input — key for the OCR result cache. */
    private fun ocrCacheHash(bmp: Bitmap): Int {
        return try {
            val small = Bitmap.createScaledBitmap(bmp, 48, 96, true)
            val px = IntArray(48 * 96)
            small.getPixels(px, 0, 48, 0, 0, 48, 96)
            if (small !== bmp) small.recycle()
            var hsh = -2128831035
            for (q in px) {
                val lum = (((q shr 16 and 255) * 299 + (q shr 8 and 255) * 587 + (q and 255) * 114) shr 10)
                hsh = (hsh xor (lum and 0xff)) * 16777619
            }
            hsh
        } catch (_: Exception) { 0 }
    }

    @Volatile private var lastOcrHash = 0
    @Volatile private var lastOcrResult: JSONObject? = null

    private fun ocrFromBitmap(ctx: Context, bmp: Bitmap, lang: String = "auto", mode: String = "text"): JSONObject {
        // v2.5.27: skip ML Kit entirely when the screen hasn't changed (re-look loops,
        // wait-for-ocr polls on a static screen → ~0ms instead of a full OCR pass)
        val cacheKey = ocrCacheHash(bmp)
        if (cacheKey != 0 && cacheKey == lastOcrHash) {
            lastOcrResult?.let {
                val cached = JSONObject(it.toString())
                cached.put("cached", true)
                return cached
            }
        }
        val latch = java.util.concurrent.CountDownLatch(1)
        var out = JSONObject().put("ok", false)
        try {
            val image = InputImage.fromBitmap(bmp, 0)
            // v2.5.26 token budgets (Claude Code tool-result-budget pattern): cap payloads
            // so OCR never blows the agent's context. Full text stays in `text` (4k cap).
            val maxLines =60
            val maxWords =150
            var truncated = false // written in callback, read after latch (happens-before)
            sharedRec().process(image)
                .addOnCompleteListener { task ->
                    latch.countDown()
                    if (task.isSuccessful) {
                        try {
                            val res = task.result
                            val lines = JSONArray()
                            val words = JSONArray()
                            for (block in res.textBlocks) {
                                for (line in block.lines) {
                                    val r = line.boundingBox
                                    if (r != null && lines.length() < maxLines) {
                                        lines.put(
                                            JSONObject()
                                                .put("text", line.text)
                                                .put("x", r.left).put("y", r.top)
                                                .put("w", r.width()).put("h", r.height())
                                                .put("cx", r.centerX()).put("cy", r.centerY())
                                        )
                                    }
                                    for (el in line.elements) {
                                        if (words.length() >= maxWords) break
                                        val er = el.boundingBox ?: continue
                                        val wj = JSONObject()
                                            .put("text", el.text)
                                            .put("x", er.left).put("y", er.top)
                                            .put("w", er.width()).put("h", er.height())
                                            .put("cx", er.centerX()).put("cy", er.centerY())
                                        // v2.5.27: ML Kit per-word confidence (0-100) — agent can
                                        // drop weak matches (<60) to kill false-positive taps
                                        val ec = el.confidence
                                        if (ec > 0f) wj.put("conf", Math.round(ec * 100f))
                                        words.put(wj)
                                    }
                                }
                            }
                            if (lines.length() >= maxLines || words.length() >= maxWords) {
                                truncated = true
                            }
                            val dm = ctx.resources.displayMetrics
                            out = JSONObject().put("ok", true)
                                .put("text", res.text.take(4000))
                                .put("lines", lines)
                                .put("words", words)
                                .put("truncated", truncated)
                                .put("imgW", bmp.width).put("imgH", bmp.height)
                                .put("screenW", dm.widthPixels).put("screenH", dm.heightPixels)
                                // v2.5.28 P1-1: lang/mode + blocks alias (handoff shape)
                                .put("lang", lang)
                            if (mode == "digits") {
                                val dw = JSONArray()
                                for (i in 0 until words.length()) {
                                    val w = words.optJSONObject(i) ?: continue
                                    if (w.optString("text").any { it.isDigit() }) dw.put(w)
                                }
                                out.put("words", dw)
                                out.put("text", Regex("\\d+").findAll(res.text).joinToString(" ") { it.value })
                            }
                            val blocks = JSONArray()
                            for (i in 0 until lines.length()) {
                                val l = lines.optJSONObject(i) ?: continue
                                val lx = l.optInt("x"); val ly = l.optInt("y")
                                blocks.put(JSONObject().put("text", l.optString("text"))
                                    .put("box", JSONArray().put(lx).put(ly).put(lx + l.optInt("w")).put(ly + l.optInt("h"))))
                            }
                            out.put("blocks", blocks)
                        } catch (e: Exception) {
                            out = JSONObject().put("ok", false).put("error", e.message ?: "ocr parse failed")
                        }
                    } else {
                        out = JSONObject().put("ok", false)
                            .put("error", task.exception?.message ?: "ocr failed")
                    }
                }
        } catch (e: Exception) {
            return JSONObject().put("ok", false).put("error", e.message ?: "ocr exception")
        }
        latch.await(40, java.util.concurrent.TimeUnit.SECONDS)
        if (out.optBoolean("ok") && cacheKey != 0) {
            lastOcrHash = cacheKey
            lastOcrResult = JSONObject(out.toString())
        }
        return out
    }

    /** v2.5.24: on-device OCR — capture (cached -> MediaProjection -> a11y) then OCR with boxes. */
    private fun ocr(ctx: Context, args: JSONObject): JSONObject {
        val maxWidth = args.optInt("maxWidth", 720)
        // Same capture fallback chain as the screenshot op: cached -> MediaProjection -> a11y
        val shot = ScreenCapture.latestJson()
            ?: ScreenCapture.grab(maxWidth, 60)
            ?: a11yOrNull()?.grabScreenshotA11y(maxWidth, 60)
        val b64 = shot?.optString("base64", "") ?: ""
        if (b64.isEmpty()) {
            return JSONObject().put("ok", false).put("error", "screenshot unavailable")
        }
        val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
        var bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            ?: return JSONObject().put("ok", false).put("error", "bitmap decode failed")
        // v2.5.28 P1-1: ROI crop (normalised [x0,y0,x1,y1]) before OCR — faster + focused
        if (args.has("roi")) {
            val roi = args.optJSONArray("roi")
            if (roi != null && roi.length() >= 4) {
                val x0 = (roi.optDouble(0, 0.0) * bmp.width).toInt().coerceIn(0, bmp.width - 2)
                val y0 = (roi.optDouble(1, 0.0) * bmp.height).toInt().coerceIn(0, bmp.height - 2)
                val x1 = (roi.optDouble(2, 1.0) * bmp.width).toInt().coerceIn(x0 + 2, bmp.width)
                val y1 = (roi.optDouble(3, 1.0) * bmp.height).toInt().coerceIn(y0 + 2, bmp.height)
                bmp = Bitmap.createBitmap(bmp, x0, y0, x1 - x0, y1 - y0)
            }
        }
        return ocrFromBitmap(ctx, bmp, args.optString("lang", "auto"), args.optString("mode", "text"))
    }

    /**
     * v2.5.25: OCR find + optional tap — THE canvas-game primitive.
     * Capture → ML Kit OCR → match line/word (exact > contains > fuzzy) → map box center
     * from image coords to screen coords → tap. One round-trip, no guessed coordinates.
     */
    private fun ocrFind(ctx: Context, args: JSONObject): JSONObject {
        val needle = args.optString("text").trim()
        if (needle.isEmpty()) throw OpException("VALIDATION", "ocr-find: text आवश्यक है")
        val doTap = args.optBoolean("tap", false)
        val exact = args.optBoolean("exact", false)
        val settleMs = args.optLong("settleMs", 350L)
        val maxW = args.optInt("maxWidth", 720)
        val shot = ScreenCapture.latestJson()
            ?: ScreenCapture.grab(maxW, 60)
            ?: a11yOrNull()?.grabScreenshotA11y(maxW, 60)
        val b64 = shot?.optString("base64", "") ?: ""
        if (b64.isEmpty()) return JSONObject().put("ok", false).put("error", "screenshot unavailable")
        val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            ?: return JSONObject().put("ok", false).put("error", "bitmap decode failed")
        val ocrRes = ocrFromBitmap(ctx, bmp)
        if (!ocrRes.optBoolean("ok", false)) return ocrRes

        val imgW = ocrRes.optInt("imgW", bmp.width)
        val imgH = ocrRes.optInt("imgH", bmp.height)
        val screenW = ocrRes.optInt("screenW", 0)
        val screenH = ocrRes.optInt("screenH", 0)
        val nl = needle.lowercase()

        fun score(candidate: String): Int {
            val c = candidate.trim().lowercase()
            if (c.isEmpty()) return 0
            if (exact) return if (c == nl) 3 else 0
            return when {
                c == nl -> 3
                c.contains(nl) -> 2
                nl.contains(c) && c.length >= 3 -> 1
                else -> 0
            }
        }

        var bestScore = 0
        var best: JSONObject? = null
        var bestLevel = ""
        val lines = ocrRes.optJSONArray("lines")
        if (lines != null) {
            for (i in 0 until lines.length()) {
                val o = lines.getJSONObject(i)
                val s = score(o.optString("text"))
                if (s > bestScore) { bestScore = s; best = o; bestLevel = "line" }
            }
        }
        if (bestScore < 3) {
            val words = ocrRes.optJSONArray("words")
            if (words != null) {
                for (i in 0 until words.length()) {
                    val o = words.getJSONObject(i)
                    val s = score(o.optString("text"))
                    if (s > bestScore) { bestScore = s; best = o; bestLevel = "word" }
                }
            }
        }

        val m = best
        val found = m != null && bestScore > 0
        val out = JSONObject()
            .put("ok", true)
            .put("found", found)
            .put("imgW", imgW).put("imgH", imgH)
            .put("screenW", screenW).put("screenH", screenH)
            .put("ocrText", ocrRes.optString("text", "").take(600))
        if (found && m != null) {
            val cx = m.optInt("cx")
            val cy = m.optInt("cy")
            val sx = if (imgW > 0 && screenW > 0) cx * screenW / imgW else cx
            val sy = if (imgH > 0 && screenH > 0) cy * screenH / imgH else cy
            out.put(
                "match",
                JSONObject()
                    .put("text", m.optString("text"))
                    .put("level", bestLevel)
                    .put("score", bestScore)
                    .put(
                        "box",
                        JSONObject().put("x", m.optInt("x")).put("y", m.optInt("y"))
                            .put("w", m.optInt("w")).put("h", m.optInt("h"))
                    )
                    .put("screenX", sx).put("screenY", sy)
            )
            if (doTap) {
                val okTap = a11y().gestureTap(sx, sy)
                out.put("tapped", okTap)
                if (okTap && settleMs > 0) settleSmart(settleMs)
            }
        }
        return out
    }

    /** v2.5.25: bounded device-side wait for OCR text — no hub round-trips while polling. */
    private fun waitForOcr(ctx: Context, args: JSONObject): JSONObject {
        val timeoutMs = args.optLong("timeoutMs", 8000L)
        val pollMs = args.optLong("pollMs", 500L)
        val start = System.currentTimeMillis()
        var last: JSONObject? = null
        while (System.currentTimeMillis() - start < timeoutMs) {
            val probe = JSONObject(args.toString()).put("tap", false)
            last = ocrFind(ctx, probe)
            if (last.optBoolean("found", false)) {
                return last.put("elapsedMs", System.currentTimeMillis() - start).put("waited", true)
            }
            if (!last.optBoolean("ok", false)) return last.put("timeout", true)
            Thread.sleep(pollMs)
        }
        return (last ?: JSONObject().put("ok", false).put("error", "ocr unavailable"))
            .put("found", false)
            .put("waited", false)
            .put("timeout", true)
            .put("elapsedMs", System.currentTimeMillis() - start)
    }

    @Volatile private var lastFrameHash: String = ""

    /**
     * v2.5.25: cheap pixel-level fingerprint (48×96 luma FNV-1a). Unlike the a11y-tree
     * screen-fingerprint, this WORKS on canvas games where the tree is empty.
     * changed=true means the screen visually moved — the fastest possible re-look.
     */
    private fun frameFingerprint(args: JSONObject): JSONObject {
        val smallW = args.optInt("w", 48)
        val smallH = args.optInt("h", 96)
        val shot = ScreenCapture.latestJson()
            ?: ScreenCapture.grab(160, 40)
            ?: a11yOrNull()?.grabScreenshotA11y(160, 40)
        val b64 = shot?.optString("base64", "") ?: ""
        if (b64.isEmpty()) return JSONObject().put("ok", false).put("error", "screenshot unavailable")
        val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
        val src = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            ?: return JSONObject().put("ok", false).put("error", "bitmap decode failed")
        val small = Bitmap.createScaledBitmap(src, smallW, smallH, true)
        if (small !== src) src.recycle()
        val px = IntArray(smallW * smallH)
        small.getPixels(px, 0, smallW, 0, 0, smallW, smallH)
        small.recycle()
        var hash = -0x340d631b75dcf785L // FNV-1a 64-bit offset basis
        for (p in px) {
            val r = (p shr 16) and 0xFF
            val g = (p shr 8) and 0xFF
            val b = p and 0xFF
            val luma = (r * 3 + g * 6 + b) / 10
            hash = hash xor luma.toLong()
            hash *= 0x100000001b3L
        }
        val h = java.lang.Long.toHexString(hash)
        val isFirst = lastFrameHash.isEmpty()
        val changed = h != lastFrameHash
        lastFrameHash = h
        return JSONObject()
            .put("ok", true)
            .put("hash", h)
            .put("changed", changed)
            .put("first", isFirst)
            .put("ts", System.currentTimeMillis())
    }

    /**
     * MAB v2.0 साइलेंट सेल्फ़-अपडेट एवं APK इंस्टॉलर (बिना Termux / बिना Root)।
     * - OkHttp से विश्वसनीय डाउनलोड + ZIP/classes.dex व वैकल्पिक SHA-256 सत्यापन
     * - PackageInstaller.SessionParams.MODE_FULL_INSTALL + USER_ACTION_NOT_REQUIRED (API 31+)
     * - सेल्फ़-अपडेट में पहले उत्तर भेजता है और 450ms बाद commit करता है ताकि उत्तर खो न जाए,
     *   और अपडेट पूर्ण होते ही BootReceiver (MY_PACKAGE_REPLACED) सेवा को 2 सेकंड में पुनः जोड़ देता है।
     */
    private fun installApk(ctx: Context, args: JSONObject): JSONObject {
        val url = args.optString("url")
        val path = args.optString("path")
        val expectedSha = args.optString("sha256").trim().lowercase()
        if (url.isBlank() && path.isBlank()) {
            throw OpException("VALIDATION", "install-apk: url या path आवश्यक")
        }

        if (!ctx.packageManager.canRequestPackageInstalls()) {
            try {
                ctx.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${ctx.packageName}")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) {}
            return JSONObject()
                .put("status", "permission_needed")
                .put("openedSettings", true)
                .put("message", "अज्ञात ऐप इंस्टॉल की अनुमति बंद है — फोन पर सेटिंग खोल दी गई है, कृपया स्विच चालू करें")
        }

        val cacheFile = File(ctx.cacheDir, "mab_pkg_${System.currentTimeMillis()}.apk")
        val pi = ctx.packageManager.getPackageInstaller()
            ?: run {
                // v2.5.19: PackageInstaller unavailable — fall back to ACTION_VIEW install
                // (system dialog appears, a11y auto-click handles it).
                val viewIntent = Intent(Intent.ACTION_VIEW, Uri.fromFile(cacheFile))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    .setDataAndType(Uri.fromFile(cacheFile), "application/vnd.android.package-archive")
                try { ctx.startActivity(viewIntent) } catch (_: Exception) {}
                // background auto-click for the install dialog
                startInstallAutoClick()
                return JSONObject()
                    .put("status", "install_dialog_opened")
                    .put("fallback", "action-view")
                    .put("message", "PackageInstaller unavailable — ACTION_VIEW dialog खुला, a11y auto-click chala")
            }

        try {
            if (url.isNotBlank()) {
                Status.post("APK डाउनलोड हो रहा है…")
                val req = Request.Builder().url(url).build()
                dlHttp.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        throw OpException("DOWNLOAD_FAILED", "APK डाउनलोड विफल: HTTP ${resp.code}")
                    }
                    val body = resp.body ?: throw OpException("DOWNLOAD_EMPTY", "खाली उत्तर मिला")
                    cacheFile.outputStream().use { out -> body.byteStream().copyTo(out) }
                }
            } else {
                val src = File(path)
                if (!src.exists()) throw OpException("FILE_NOT_FOUND", "फाइल नहीं मिली: $path")
                src.copyTo(cacheFile, overwrite = true)
            }

            if (cacheFile.length() < 20_000L) {
                cacheFile.delete()
                throw OpException("INVALID_APK", "APK फाइल बहुत छोटी या अपूर्ण है (${cacheFile.length()} bytes)")
            }

            // सत्यापित करें कि यह वैध APK (ZIP + classes.dex) है
            ZipFile(cacheFile).use { zf ->
                if (zf.getEntry("classes.dex") == null || zf.getEntry("AndroidManifest.xml") == null) {
                    throw OpException("INVALID_APK", "अमान्य APK — classes.dex या AndroidManifest अनुपस्थित")
                }
            }

            val actualSha = CloudDefaults.sha256FileHex(cacheFile)
            if (expectedSha.isNotEmpty() && actualSha != expectedSha) {
                cacheFile.delete()
                throw OpException("SHA256_MISMATCH", "SHA-256 मेल नहीं खाया (expected=$expectedSha, got=$actualSha)")
            }

            @Suppress("DEPRECATION")
            val archiveInfo = if (Build.VERSION.SDK_INT >= 33) {
                ctx.packageManager.getPackageArchiveInfo(
                    cacheFile.absolutePath,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                ctx.packageManager.getPackageArchiveInfo(cacheFile.absolutePath, 0)
            }
            val targetPkg = archiveInfo?.packageName ?: ""
            val targetVerName = archiveInfo?.versionName ?: ""
            val targetVerCode = if (Build.VERSION.SDK_INT >= 28) {
                archiveInfo?.longVersionCode ?: 0L
            } else {
                @Suppress("DEPRECATION")
                archiveInfo?.versionCode?.toLong() ?: 0L
            }

            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                if (targetPkg.isNotEmpty()) setAppPackageName(targetPkg)
                if (Build.VERSION.SDK_INT >= 31) {
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
            }

            val sessionId = pi.createSession(params)
            val session = pi.openSession(sessionId)
            session.openWrite("base.apk", 0, cacheFile.length()).use { fos ->
                cacheFile.inputStream().use { ins -> ins.copyTo(fos) }
                session.fsync(fos)
            }

            val piFlags = if (Build.VERSION.SDK_INT >= 31) {
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val intentSender = PendingIntent.getBroadcast(
                ctx,
                sessionId,
                Intent(ctx, InstallReceiver::class.java).setAction("dev.mab.bridge.INSTALL_RESULT"),
                piFlags
            ).intentSender

            val isSelfUpdate = targetPkg == ctx.packageName
            if (isSelfUpdate) {
                Status.post("सेल्फ़-अपडेट ($targetVerName) लागू हो रहा है…")
                Thread {
                    try {
                        Thread.sleep(450L)
                        session.commit(intentSender)
                        session.close()
                        // v2.5.19: a11y auto-click the install/update dialog buttons
                        startInstallAutoClick()
                    } catch (_: Exception) {
                    } finally {
                        cacheFile.delete()
                    }
                }.start()

                return JSONObject()
                    .put("status", "committing_self_update")
                    .put("selfUpdate", true)
                    .put("session", sessionId)
                    .put("packageName", targetPkg)
                    .put("targetVersionName", targetVerName)
                    .put("targetVersionCode", targetVerCode)
                    .put("sha256", actualSha)
                    .put("note", "अपडेट commit हो रहा है — 3–5 सेकंड में ऐप नए संस्करण पर स्वतः जुड़ जाएगा")
            } else {
                session.commit(intentSender)
                session.close()
                cacheFile.delete()
                // v2.5.19: a11y auto-click the install dialog (Install/Done/Open)
                startInstallAutoClick()
                return JSONObject()
                    .put("status", "committed")
                    .put("selfUpdate", false)
                    .put("session", sessionId)
                    .put("packageName", targetPkg)
                    .put("targetVersionName", targetVerName)
                    .put("targetVersionCode", targetVerCode)
                    .put("sha256", actualSha)
            }
        } catch (e: OpException) {
            cacheFile.delete()
            throw e
        } catch (e: Exception) {
            cacheFile.delete()
            throw OpException("INSTALL_ERROR", "APK इंस्टॉल विफल: ${e.message}")
        }
    }

    /** v2.5.19: schedule a11y auto-click for the system install dialog. Runs on a background
     *  thread with retries (the dialog takes a moment to appear after commit). */
    private fun startInstallAutoClick() {
        Thread {
            val a = a11y()
            if (a == null) return@Thread
            // retry over ~4s in case the dialog isn't up yet
            for (i in 0..12) {
                try { Thread.sleep(350L) } catch (_: Exception) { }
                val clicks = a.autoClickInstallDialog(4)
                if (clicks > 0) return@Thread
            }
        }.start()
    }

    private fun notificationsDismiss(ctx: Context, args: JSONObject): JSONObject {
        val listener = MabNotificationListener.getInstance()
            ?: throw OpException(
                "NOTIF_LISTENER_OFF",
                "सूचना-सेवा चालू नहीं — Settings → Notification access → MAB चालू करें"
            )
        return listener.dismiss(args.optString("pkg"), args.optString("title"))
    }

    private fun storageStats(ctx: Context): JSONObject {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)
        val dataDir = Environment.getDataDirectory()
        val stat = StatFs(dataDir.path)
        val cacheDir = ctx.cacheDir
        val filesDir = ctx.filesDir
        return JSONObject()
            .put("ramTotalMb", memInfo.totalMem / (1024 * 1024))
            .put("ramAvailMb", memInfo.availMem / (1024 * 1024))
            .put("storageTotalMb", stat.totalBytes / (1024 * 1024))
            .put("storageFreeMb", stat.availableBytes / (1024 * 1024))
            .put("storageUsedMb", (stat.totalBytes - stat.availableBytes) / (1024 * 1024))
            .put("cacheDirMb", (cacheDir.length() / (1024 * 1024)).coerceAtLeast(0))
            .put("filesDirMb", (filesDir.length() / (1024 * 1024)).coerceAtLeast(0))
            .put("dataDir", dataDir.absolutePath)
    }

    private fun networkStatus(ctx: Context): JSONObject {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val active = cm?.activeNetwork
        val caps = active?.let { cm.getNetworkCapabilities(it) }
        val netType = when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            else -> "other"
        }
        return JSONObject()
            .put("type", netType)
            .put("connected", caps != null)
            .put("hasInternet", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true)
            .put("metered", caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) != true)
            .put("bandwidthKbps", -1)
            .put("note", "ग्राम/KB एक्रोनियम सीमा Metkazy — bandwidth requires API 31+ + permission")
    }

    private fun appClearData(ctx: Context, args: JSONObject): JSONObject {
        val pkg = args.optString("app")
        if (!APP_RE.matches(pkg)) throw OpException("VALIDATION", "app package-name अमान्य")
        val pm = ctx.packageManager
        return try {
            // deleteApplicationCacheFiles is a hidden system API (signature|system permission).
            // Try via reflection; ordinary apps will get SecurityException — report honestly.
            var cleared = false
            var note = "reflection attempted"
            try {
                val observerClass = Class.forName("android.content.pm.IPackageDataObserver")
                val m = pm.javaClass.getMethod("deleteApplicationCacheFiles", String::class.java, observerClass)
                m.invoke(pm, pkg, null)
                cleared = true
                note = "cache delete requested via system API"
            } catch (se: SecurityException) {
                note = "इस ऐप के cache हटाने के लिए सिस्टम permission आवश्यक — ऐपอินफो सेक्शन में manual clear करें"
            } catch (e2: Exception) {
                note = "system API unavailable: " + (e2.message ?: "")
            }
            JSONObject()
                .put("cleared", cleared)
                .put("app", pkg)
                .put("note", note)
        } catch (e: Exception) {
            JSONObject().put("cleared", false).put("app", pkg).put("error", e.message ?: "")
        }
    }

    private fun taskerRun(ctx: Context, args: JSONObject): JSONObject {
        val profile = args.optString("profile").ifBlank { null }
        val action = args.optString("action").ifBlank { null }
        if (profile == null && action == null) {
            throw OpException("VALIDATION", "profile या action में एक आवश्यक")
        }
        // Tasker integration via its local API intent
        val intent = Intent("net.dinglisch.android.tasker.RECEIVE_COMMAND_API_MESSAGE").apply {
            putExtra("command_api_id", System.currentTimeMillis().toString())
            if (profile != null) putExtra("profile_name", profile)
            if (action != null) putExtra("action_name", action)
        }
        return try {
            ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            JSONObject().put("triggered", true).put("profile", profile ?: "").put("action", action ?: "")
                .put("note", "Tasker API intent fired — ensure Tasker is installed and API enabled")
        } catch (e: Exception) {
            JSONObject().put("triggered", false).put("error", e.message ?: "Tasker उपलब्ध नहीं")
                .put("note", "Tasker ऐप install व API enable करना आवश्यक है")
        }
    }

    /** v2.5.28 (handoff P2-3): top clickable/editable labels so NOT_FOUND callers can self-correct. */
    private fun topLabels(a: MabAccessibilityService, max: Int): String {
        return try {
            val snap = a.snapshot(140)
            val nodes = snap.optJSONArray("nodes") ?: JSONArray()
            val out = ArrayList<String>()
            var i = 0
            while (i < nodes.length() && out.size < max) {
                val nn = nodes.optJSONObject(i); i++
                if (nn == null) continue
                val clickable = nn.optBoolean("clickable", false) || nn.optBoolean("editable", false)
                if (!clickable) continue
                val t = (nn.optString("text", "") + " " + nn.optString("desc", "")).trim()
                if (t.isNotEmpty() && !out.contains(t.take(24))) out.add(t.take(24))
            }
            out.joinToString(", ")
        } catch (_: Exception) { "" }
    }

    /** v2.5.27: event-driven settle (research: quiet-window 200ms = two a11y throttle
     *  intervals; typical ~350ms vs fixed 500-600ms sleeps, and it waits for the ACTUAL
     *  event stream to stop instead of guessing). Floor 150ms for tap→UI reaction, then
     *  quiet window, all capped at capMs — same contract as the old fixed sleep. */
    private fun settleSmart(capMs: Long) {
        if (capMs <= 0) return
        val floor = minOf(150L, capMs)
        try { Thread.sleep(floor) } catch (_: Exception) {}
        try { a11y().awaitQuiet(200L, capMs - floor) } catch (_: Exception) {}
    }

    // ---- v2.5.28 vision host (MAB-HANDOFF P0-1) — capture + tap for VisionOps ----
    private fun shotBitmap(maxWidth: Int, fresh: Boolean): Bitmap? {
        val j = if (fresh) {
            ScreenCapture.grab(maxWidth, 75, fresh = true) ?: a11yOrNull()?.grabScreenshotA11y(maxWidth, 75)
        } else {
            ScreenCapture.latestJson() ?: ScreenCapture.grab(maxWidth, 75) ?: a11yOrNull()?.grabScreenshotA11y(maxWidth, 75)
        }
        val b64 = j?.optString("base64", "") ?: ""
        if (b64.isEmpty()) return null
        return try {
            val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } catch (_: Exception) { null }
    }
    private val visionHost by lazy {
        object : VisionOps.Host {
            override fun capture(maxWidth: Int, fresh: Boolean): Bitmap? = shotBitmap(maxWidth, fresh)
            override fun tap(x: Int, y: Int): Boolean = a11y().gestureTap(x, y)
        }
    }

    private val streamLock = Any()
    @Volatile private var streamRunning = false
    private var streamThread: Thread? = null
    @Volatile private var streamLastHash: Int? = null
    @Volatile private var streamLastPushMs = 0L

    /** Realtime screen stream — device periodic capture + cloud cache push (near-live viewing). */
    private fun screenStream(ctx: Context, args: JSONObject): JSONObject {
        val action = args.optString("action", "start")
        return synchronized(streamLock) {
            if (action == "stop") {
                streamRunning = false
                streamThread?.interrupt()
                streamThread = null
                streamLastHash = null
                return JSONObject().put("streaming", false).put("stopped", true)
            }
            if (streamRunning) return JSONObject().put("streaming", true).put("already", true)
            streamRunning = true
            val intervalMs = args.optLong("intervalMs", 2000L).coerceIn(500L, 10000L)
            streamLastHash = null
            val t = Thread {
                while (streamRunning) {
                    try {
                        // Fast path: cached MediaProjection frame (instant, zero capture cost)
                        var shot = ScreenCapture.latestJson(intervalMs + 1500)
                        if (shot == null) shot = ScreenCapture.grab(640, 50)
                        if (shot == null) shot = a11yOrNull()?.grabScreenshotA11y(640, 50)
                        if (shot != null) {
                            // v2.4: change-only push — skip identical frames (saves battery/bandwidth)
                            val hash = shot.hashCode()
                            val pushNow = System.currentTimeMillis()
                            synchronized(streamLock) {
                                // v2.5.28 P2-1: heartbeat — push even when frame unchanged every 4.5s
                                // so cloud cachedAt + tree/summary never go stale (change-only push
                                // left live_screen with tree:null/summary:null on static screens).
                                if (hash != streamLastHash || pushNow - streamLastPushMs > 4500L) {
                                    streamLastHash = hash
                                    streamLastPushMs = pushNow
                                    // v2.5.17: push frame + ui-tree + summary together so the agent
                                    // can perceive the FULL world-state from cloud cache (0 RTT).
                                    val tree = a11yOrNull()?.uiTree(200, 20) ?: JSONObject().put("nodes", JSONArray())
                                    val sum = screenSummary(80)
                                    NodeBridgeService.getInstance()?.pushLiveScreenToCloud(shot, tree, sum)
                                }
                            }
                        }
                    } catch (_: Exception) {
                    }
                    try { Thread.sleep(intervalMs) } catch (_: Exception) {}
                }
            }
            streamThread = t
            t.isDaemon = true
            t.start()
            JSONObject().put("streaming", true).put("intervalMs", intervalMs)
        }
    }

    /** v2.5: compact screen state — fingerprint + foreground + node count + top clickable elements.
     *  Cheap "what's on screen" overview for agents that don't need the full tree. */
    private fun screenSummary(maxNodes: Int): JSONObject {
        val snap = a11y().snapshot(maxNodes)
        val nodes = snap.optJSONArray("nodes") ?: JSONArray()
        val top = JSONArray()
        var i = 0
        while (i < nodes.length() && top.length() < 8) {
            val n = nodes.optJSONObject(i)
            i++
            if (n == null) continue
            if (n.optBoolean("clickable", false) || n.optBoolean("editable", false)) {
                val o = JSONObject()
                n.optString("text", "").takeIf { it.isNotEmpty() }?.let { o.put("text", it) }
                n.optString("desc", "").takeIf { it.isNotEmpty() }?.let { o.put("desc", it) }
                o.put("bounds", n.optString("bounds", ""))
                top.put(o)
            }
        }
        return JSONObject()
            .put("fingerprint", snap.optString("foreground", "") + nodes.length())
            .put("foreground", snap.optString("foreground", ""))
            .put("nodes", nodes.length())
            .put("width", snap.optInt("width", 0))
            .put("height", snap.optInt("height", 0))
            .put("topActions", top)
    }

    private fun a11yOrNull(): MabAccessibilityService? = try { a11y() } catch (_: Exception) { null }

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
            .put("note", if (text.isEmpty()) "सामग्री खाली या OS द्वारा सीमित" else "")
    }

    private fun clipboardWrite(ctx: Context, args: JSONObject): JSONObject {
        val text = args.optString("text")
        if (text.isEmpty() || text.length > 4000)
            throw OpException("VALIDATION", "text 1–4000 अक्षर चाहिए")
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("mab", text))
        return JSONObject().put("done", true)
    }

    /** v2.5: find an element and copy its text to clipboard (agent data extraction). */
    private fun copyElementText(ctx: Context, args: JSONObject): JSONObject {
        val info = a11y().elementInfo(
            args.optString("text", null), args.optString("desc", null),
            args.optString("id", null), args.optString("class", null),
            args.optBoolean("exact", false)
        ) ?: throw OpException("NOT_FOUND", "copy-element-text: element न मिली")
        val txt = info.optString("text", "")
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("mab", txt))
        return JSONObject().put("copied", true).put("text", txt).put("clipboard", true)
    }

    /** v2.5: fastest act+verify path — find element, perform gesture, settle, and read back
     *  compact screen state ALL in ONE device call (vs mab_act's multiple hub round-trips). */
    private fun autoAct(args: JSONObject): JSONObject {
        val action = args.optString("action", "tap")
        val info = a11y().elementInfo(
            args.optString("text", null), args.optString("desc", null),
            args.optString("id", null), args.optString("class", null),
            args.optBoolean("exact", false)
        ) ?: return JSONObject().put("ok", false).put("error", "element न मिली")
        val x = info.optInt("x"); val y = info.optInt("y")
        val ok = when (action) {
            "long-press" -> a11y().gestureLongPress(x, y, args.optLong("durationMs", 600L))
            "double-tap" -> a11y().gestureDoubleTap(x, y)
            else -> a11y().gestureTap(x, y) // tap (default)
        }
        settleSmart(args.optLong("settleMs", 500L).coerceIn(0L, 4000L))
        val summary = screenSummary(120)
        return JSONObject()
            .put("ok", ok)
            .put("action", action)
            .put("x", x).put("y", y)
            .put("label", info.optString("text", "").take(80))
            .put("fingerprint", summary.optString("fingerprint", ""))
            .put("foreground", summary.optString("foreground", ""))
            .put("nodes", summary.optInt("nodes", 0))
    }

    /** v2.5.17: act — universal act+verify in ONE device call (replaces hub-side
     *  handleAct which took 3-5 RTTs: tap-element + type + settle + screen-summary + screenshot).
     *  Do everything locally: find/tap/type/settle/screenshot, return verified state. */
    private fun act(ctx: Context, args: JSONObject): JSONObject {
        val a = a11y()
        val action = args.optString("action", "tap")
        val text = args.optString("text"); val desc = args.optString("desc"); val id = args.optString("id")
        val hasSel = !text.isBlank() || !desc.isBlank() || !id.isBlank()
        val hasCoords = args.has("x") && args.has("y")
        val actionText = args.optString("actionText", "")
        val dur = args.optLong("durationMs", 600L)
        val start = System.currentTimeMillis()

        // resolve target coordinates (element center or explicit coords)
        var x = args.optInt("x", 0); var y = args.optInt("y", 0)
        var label = ""
        if (hasSel) {
            // v2.5.19: auto-scroll fallback — if the element isn't on-screen (e.g. top-10
            // list labels below the fold), scroll down and retry before giving NOT_FOUND.
            var info = a.elementInfo(text.ifBlank { null }, desc.ifBlank { null }, id.ifBlank { null }, null, args.optBoolean("exact", false))
            var scrolls = 0
            val maxScrolls = args.optInt("maxScrolls", 6)
            while (info == null && scrolls < maxScrolls) {
                scroll(a, if (args.has("direction")) args.optString("direction", "down") else args.optString("scrollDirection", "down"))
                try { Thread.sleep(180) } catch (_: Exception) {}
                info = a.elementInfo(text.ifBlank { null }, desc.ifBlank { null }, id.ifBlank { null }, null, args.optBoolean("exact", false))
                scrolls++
            }
            if (info == null) {
                val labels = topLabels(a, 10)
                throw OpException(
                    "NOT_FOUND",
                    "act: target element न मिली (after $scrolls scrolls)" +
                        (if (labels.isNotEmpty()) "\nTop on screen: $labels" else "")
                )
            }
            x = info.optInt("x"); y = info.optInt("y")
            label = (info.optString("text", "") + info.optString("desc", "")).take(80)
        } else if (!hasCoords) {
            throw OpException("VALIDATION", "act: text/desc/id या x,y में से एक आवश्यक")
        }

        // execute the action (all local — no hub round-trip)
        val actOk: Boolean = when (action) {
            "input", "type" -> {
                if (actionText.isEmpty()) throw OpException("VALIDATION", "act input: actionText आवश्यक")
                if (hasSel) a.gestureTap(x, y)
                a.typeText(actionText, args.optString("mode", "replace"))
            }
            "long-press" -> a.gestureLongPress(x, y, dur)
            "double-tap" -> a.gestureDoubleTap(x, y)
            "swipe" -> a.gestureSwipe(
                args.optInt("x1", x), args.optInt("y1", y),
                args.optInt("x2"), args.optInt("y2"), dur)
            "toggle" -> a.gestureTap(x, y) // click toggles most switch/checkbox UI
            "copy" -> {
                if (hasSel) {
                    val info = a.elementInfo(text.ifBlank { null }, desc.ifBlank { null }, id.ifBlank { null }, null, args.optBoolean("exact", false))
                    if (info != null) {
                        val txt = info.optString("text", "")
                        if (txt.isNotEmpty()) clipboardWrite(ctx, JSONObject().put("text", txt))
                    }
                }
                true
            }
            "scroll-to" -> {
                a.scrollToElement(args.optString("direction", "down"),
                    text.ifBlank { null }, desc.ifBlank { null }, id.ifBlank { null }, null,
                    args.optBoolean("exact", false), args.optInt("maxScrolls", 20))
                true
            }
            "scroll" -> { scroll(a, args.optString("direction", "down")); true }
            "paste" -> {
                if (actionText.isEmpty()) throw OpException("VALIDATION", "act paste: actionText आवश्यक")
                a.typeText(actionText, "append")
            }
            else -> a.gestureTap(x, y) // tap (default)
        }

        // settle + verify locally — v2.5.20 TREE-STATE verify by default (screenshot-free,
        // ~4x faster). Screenshot only when verifyScreenshot=true (visual confirmation needed).
        settleSmart(args.optLong("settleMs", 500L).coerceIn(0L, 4000L))
        val summary = screenSummary(args.optInt("maxNodes", 120))
        val verifyObj = JSONObject().put("summary", summary)
        // top actions for agent to act on next (tree-based, no screenshot)
        val perc = a.perceive(args.optInt("vmaxNodes", 120), false)
        verifyObj.put("topActions", perc.optJSONArray("topActions"))
        verifyObj.put("needScreenshot", perc.optBoolean("needScreenshot", false))
        if (args.optBoolean("verifyScreenshot", false)) {
            var shotBase64: String? = null
            var shotW = 0; var shotH = 0
            ScreenCapture.latestJson()?.let { j ->
                shotBase64 = j.optString("base64", ""); shotW = j.optInt("width"); shotH = j.optInt("height")
            } ?: run {
                ScreenCapture.grab(480, 50)?.let { j ->
                    shotBase64 = j.optString("base64", ""); shotW = j.optInt("width"); shotH = j.optInt("height")
                }
            }
            if (shotBase64 == null) verifyObj.put("screenshot", JSONObject().put("null", true))
            else verifyObj.put("screenshot", JSONObject()
                .put("width", shotW).put("height", shotH).put("base64", shotBase64))
        } else {
            verifyObj.put("screenshot", JSONObject().put("skipped", true).put("reason", "tree-state verify (screenshot-free)"))
        }
        return JSONObject()
            .put("ok", actOk)
            .put("action", action)
            .put("x", x).put("y", y)
            .put("label", label)
            .put("settleMs", System.currentTimeMillis() - start)
            .put("fingerprint", summary.optString("fingerprint", ""))
            .put("foreground", summary.optString("foreground", ""))
            .put("nodes", summary.optInt("nodes", 0))
            .put("verify", verifyObj)
    }

    /** v2.5.17: script — run a multi-step flow device-side in ONE RTT (replaces hub-side
     *  handleScript which took N RTTs, one per step). Supports op/wait/if/expect/set/repeat
     *  with ${var} substitution, matching the hub engine's step schema. */
    private fun script(ctx: Context, args: JSONObject): JSONObject {
        val steps = args.optJSONArray("steps") ?: throw OpException("VALIDATION", "script: steps आवश्यक")
        if (steps.length() < 1 || steps.length() > 100)
            throw OpException("VALIDATION", "script steps 1–100 होनी चाहिए")
        val vars = JSONObject(args.optJSONObject("vars")?.toString() ?: "{}")
        val results = JSONArray()
        val start = System.currentTimeMillis()
        fun sub(v: Any?): Any? =
            if (v is String) (Regex("""\$\{([^}]+)\}""").replace(v) { m -> vars.optString(m.groupValues[1], "") }) else v

        fun runSteps(list: JSONArray, depth: Int): Pair<Int, Boolean> {
            if (depth > 6) throw OpException("VALIDATION", "script: loops 6 levels se zyada nahi")
            var executed = 0; var failed = false
            var i = 0
            while (i < list.length()) {
                val st = list.optJSONObject(i); i++
                if (st == null) continue
                val label = st.optString("label", "step$i")
                try {
                    if (st.has("repeat")) {
                        val count = if (st.optInt("repeat", 0) > 0) st.optInt("repeat") else 1
                        val block = st.optJSONArray("do") ?: JSONArray()
                        var r = 0
                        while (r < count) {
                            val sub2 = runSteps(block, depth + 1)
                            executed += sub2.first
                            if (sub2.second && st.optString("onError", "stop") != "continue") { failed = true; break }
                            r++
                        }
                        results.put(JSONObject().put("step", label).put("type", "repeat").put("ok", !failed).put("iterations", count))
                        if (failed && st.optString("onError", "stop") != "continue") break
                        continue
                    }
                    if (st.has("set")) {
                        val name = st.optString("set"); vars.put(name, st.opt("value") ?: "")
                        results.put(JSONObject().put("step", label).put("type", "set").put("ok", true).put("var", name).put("value", vars.opt(name)))
                        executed++; continue
                    }
                    val expect = st.optJSONObject("expect")
                    if (expect != null) {
                        val f = a11y().find(expect.optString("text", null), expect.optString("desc", null), null, 1)
                        val found = (f?.optJSONArray("matches")?.length() ?: 0) > 0
                        results.put(JSONObject().put("step", label).put("type", "expect").put("ok", found == true).put("expected", expect))
                        executed++
                        if (!found && st.optString("onMissing", "continue") == "stop") { failed = true; break }
                        continue
                    }
                    val wait = st.optJSONObject("wait")
                    if (wait != null) {
                        val found = a11y().waitForText(
                            wait.optString("text", null), wait.optString("desc", null),
                            wait.optLong("timeoutMs", 8000L), wait.optLong("pollMs", 500L))
                        results.put(JSONObject().put("step", label).put("type", "wait").put("ok", found.optBoolean("found", false)))
                        executed++
                        if (!found.optBoolean("found", false) && st.optString("onMissing", "continue") == "stop") { failed = true; break }
                        continue
                    }
                    val cond = st.optJSONObject("if")
                    if (cond != null) {
                        val f = a11y().find(cond.optString("text", null), cond.optString("desc", null), null, 1)
                        if ((f?.optJSONArray("matches")?.length() ?: 0) == 0) {
                            results.put(JSONObject().put("step", label).put("type", "condition").put("ok", false).put("skipped", true))
                            executed++; continue
                        }
                    }
                    val subOp = st.optString("op", "")
                    val rawArgs = st.optJSONObject("args") ?: JSONObject()
                    val resArgs = JSONObject()
                    var k = rawArgs.keys()
                    while (k.hasNext()) {
                        val key = k.next(); resArgs.put(key, sub(rawArgs.opt(key)))
                    }
                    val data = try {
                        JSONObject().put("ok", true).put("data", exec(ctx, subOp, resArgs))
                    } catch (e: OpException) {
                        JSONObject().put("ok", false).put("code", e.code).put("error", e.message ?: "")
                    } catch (e: Exception) {
                        JSONObject().put("ok", false).put("code", "APP_ERROR").put("error", e.message ?: "")
                    }
                    results.put(JSONObject().put("step", label).put("op", subOp).put("ok", data.optBoolean("ok", false)).put("data", data))
                    executed++
                    if (!data.optBoolean("ok", false) && st.optString("onError", "stop") != "continue") { failed = true; break }
                } catch (e: OpException) {
                    results.put(JSONObject().put("step", label).put("ok", false).put("code", e.code).put("error", e.message ?: ""))
                    executed++
                    if (st.optString("onError", "stop") != "continue") { failed = true; break }
                } catch (e: Exception) {
                    results.put(JSONObject().put("step", label).put("ok", false).put("code", "APP_ERROR").put("error", e.message ?: ""))
                    executed++
                    if (st.optString("onError", "stop") != "continue") { failed = true; break }
                }
            }
            return Pair(executed, failed)
        }

        val r = runSteps(steps, 0)
        return JSONObject()
            .put("executed", r.first)
            .put("results", results)
            .put("vars", vars)
            .put("elapsedMs", System.currentTimeMillis() - start)
    }

    /** v2.5: smart-input — find element, type/paste text, settle, verify by read-back.
     *  Returns verified state so the agent knows the write actually landed. */
    private fun smartInput(args: JSONObject): JSONObject {
        val text = args.optString("text")
        if (text.isEmpty() || text.length > 2000)
            throw OpException("VALIDATION", "text 1–2000 अक्षर चाहिए")
        val mode = args.optString("mode", "replace")
        val a = a11y()
        val result = a.inputElement(
            text, mode,
            args.optString("targetText", null), args.optString("targetDesc", null),
            args.optString("targetId", null), args.optString("targetClass", null),
            args.optBoolean("exact", false)
        )
        try { Thread.sleep(args.optLong("settleMs", 400L).coerceIn(0L, 3000L)) } catch (_: Exception) {}
        // verify: re-read the element and check the text landed
        val verify = a.elementInfo(
            args.optString("targetText", null), args.optString("targetDesc", null),
            args.optString("targetId", null), args.optString("targetClass", null),
            args.optBoolean("exact", false)
        )
        val current = verify?.optString("text", "") ?: ""
        val verified = current.contains(text, ignoreCase = true) ||
            (mode == "append" && result.optBoolean("typed", false))
        return JSONObject()
            .put("typed", result.optBoolean("typed", false))
            .put("text", text)
            .put("verified", verified)
            .put("currentText", current.take(120))
            .put("x", result.optInt("x"))
            .put("y", result.optInt("y"))
    }

    // =====================================================================
    // v2.5.15: SOCIAL ACCOUNT AUTOMATION — agent uses real social accounts
    // (WhatsApp / Telegram / Instagram) like a normal human. a11y-based
    // (undetectable per research: the message is identical to manual). A
    // humanizer layer (randomized jitter, typing simulation, reading pauses)
    // keeps behavior patterns human so the account stays safe.
    // Login (phone verification / OTP) is a one-time user handoff — once the
    // app is logged in on the device, the agent drives the logged-in app.
    // =====================================================================

    /** Per-app element selectors for navigation + messaging. Data-driven so
     *  profiles can be refined without touching the flow logic. */
    private fun socialProfile(app: String): JSONObject {
        val key = app.lowercase()
        return when {
            key in setOf("whatsapp", "wa") -> JSONObject()
                .put("package", "com.whatsapp").put("label", "WhatsApp")
                .put("searchOpen", JSONObject().put("desc", "Search").put("id", "action_bar_search"))
                .put("searchField", JSONObject().put("id", "search_field_edit_text"))
                .put("messageField", JSONObject().put("id", "entry"))
                .put("sendButton", JSONObject().put("id", "send"))
            key in setOf("telegram", "tg") -> JSONObject()
                .put("package", "org.telegram.messenger").put("label", "Telegram")
                .put("searchOpen", JSONObject().put("desc", "Search").put("id", "search_bar"))
                .put("searchField", JSONObject().put("id", "search_edit_text"))
                .put("messageField", JSONObject().put("id", "message_input_field"))
                .put("sendButton", JSONObject().put("desc", "Send").put("id", "send_message_button"))
            key in setOf("instagram", "ig", "insta") -> JSONObject()
                .put("package", "com.instagram.android").put("label", "Instagram")
                .put("dmOpen", JSONObject().put("desc", "Messages"))
                .put("searchOpen", JSONObject().put("desc", "Search"))
                .put("searchField", JSONObject().put("desc", "Search"))
                .put("messageField", JSONObject().put("id", "message_text_field"))
                .put("sendButton", JSONObject().put("desc", "Send"))
            else -> JSONObject().put("package", "").put("label", app)
        }
    }

    /** Randomized human-like delay between min and max ms. Returns the delay. */
    private fun humanDelay(minMs: Long, maxMs: Long): Long {
        val lo = minMs.coerceAtLeast(0L)
        val hi = maxMs.coerceAtLeast(lo)
        val d = lo + (Math.random() * (hi - lo)).toLong()
        try { Thread.sleep(d) } catch (_: Exception) {}
        return d
    }

    /** Estimated human typing duration for a text (~40 WPM ≈ 5 chars/sec) with jitter. */
    private fun typingDuration(text: String): Long {
        val sec = text.length / 5.0
        return (sec * 1000 * (0.8 + Math.random() * 0.6)).toLong().coerceIn(400L, 9000L)
    }

    /** Try selector hints in priority order (id → desc → text → class). Returns elementInfo or null. */
    private fun findByHints(a: MabAccessibilityService, hints: JSONObject?): JSONObject? {
        if (hints == null) return null
        val id = hints.optString("id", null)
        val desc = hints.optString("desc", null)
        val text = hints.optString("text", null)
        val cls = hints.optString("class", null)
        if (id != null) { val r = a.elementInfo(null, null, id, null, hints.optBoolean("exact", false)); if (r != null) return r }
        if (desc != null) { val r = a.elementInfo(null, desc, null, null, hints.optBoolean("exact", false)); if (r != null) return r }
        if (text != null) { val r = a.elementInfo(text, null, null, null, hints.optBoolean("exact", false)); if (r != null) return r }
        if (cls != null) { val r = a.elementInfo(null, null, null, cls, hints.optBoolean("exact", false)); if (r != null) return r }
        // last resort: any editable (for message field) — match by class fallback
        return null
    }

    /** Find + tap an element by hints. Returns {found, tapped, x, y}. */
    private fun tapByHints(a: MabAccessibilityService, hints: JSONObject?): JSONObject {
        val el = findByHints(a, hints)
        if (el == null) return JSONObject().put("found", false).put("tapped", false)
        val ok = a.gestureTap(el.optInt("x"), el.optInt("y"))
        return JSONObject().put("found", true).put("tapped", ok)
            .put("x", el.optInt("x")).put("y", el.optInt("y"))
    }

    /** v2.5.15: social-open — open a social app and report readiness. */
    private fun socialOpen(ctx: Context, args: JSONObject): JSONObject {
        val app = args.optString("app").lowercase()
        val profile = socialProfile(app)
        val pkg = profile.optString("package")
        if (pkg.isEmpty()) throw OpException("VALIDATION", "unsupported app: $app (whatsapp/telegram/instagram)")
        val fg = screenSummary(60).optString("foreground", "")
        if (fg != pkg) {
            openApp(ctx, pkg)
            humanDelay(1500, 3000)
        } else {
            humanDelay(600, 1400)
        }
        val sum = screenSummary(120)
        return JSONObject()
            .put("app", app)
            .put("package", pkg)
            .put("label", profile.optString("label", app))
            .put("opened", true)
            .put("foreground", sum.optString("foreground", ""))
            .put("fingerprint", sum.optString("fingerprint", ""))
            .put("nodes", sum.optInt("nodes", 0))
            .put("note", "login required if fingerprint empty / login screen visible — user must log in once (phone verification)")
    }

    /** v2.5.15: social-status — is the app foreground and ready (logged in)? */
    private fun socialStatus(args: JSONObject): JSONObject {
        val app = args.optString("app").lowercase()
        val profile = socialProfile(app)
        val pkg = profile.optString("package")
        if (pkg.isEmpty()) throw OpException("VALIDATION", "unsupported app: $app")
        val sum = screenSummary(120)
        val fg = sum.optString("foreground", "")
        val ready = fg == pkg && sum.optInt("nodes", 0) > 0
        return JSONObject()
            .put("app", app).put("package", pkg)
            .put("foreground", fg)
            .put("ready", ready)
            .put("nodes", sum.optInt("nodes", 0))
            .put("fingerprint", sum.optString("fingerprint", ""))
    }

    /** v2.5.15: social-send — the core: open app → navigate to chat → type like a
     *  human → send → verify → back. Returns full trace so the agent can verify. */
    // ---- v2.5.16 SMART SOCIAL ENGINE helpers (adaptive + verified + fast-path) ----

    /** Adaptive delay — context-aware, faster than fixed but still human-like. */
    private fun adaptiveDelay(minMs: Long, maxMs: Long): Long {
        val lo = minMs.coerceAtLeast(0L)
        val hi = maxMs.coerceAtLeast(lo)
        val d = lo + (Math.random() * (hi - lo)).toLong()
        try { Thread.sleep(d) } catch (_: Exception) {}
        return d
    }

    /** Adaptive chunk size — short messages type faster (fewer chunks). */
    private fun chunkFor(text: String): Int = if (text.length < 60) 5 else 4

    /** Adaptive typing pause — scales with length, capped for speed. */
    private fun typingPause(text: String): Long =
        (text.length / 6.0 * 1000 * (0.7 + Math.random() * 0.4)).toLong().coerceIn(300L, 6000L)

    /** Resolve the message field — profile selectors, then first-editable fallback. */
    private fun resolveMessageField(a: MabAccessibilityService, profile: JSONObject): JSONObject? {
        findByHints(a, profile.optJSONObject("messageField"))?.let { return it }
        return a.firstEditable()
    }

    /** Resolve the send button — profile selectors, then bottom-right clickable fallback. */
    private fun resolveSendButton(a: MabAccessibilityService, profile: JSONObject): JSONObject? {
        findByHints(a, profile.optJSONObject("sendButton"))?.let { return it }
        return a.bottomRightClickable()
    }

    /** One-shot state observation — detects where in the flow we already are (cached tree). */
    private fun observeSocial(a: MabAccessibilityService, profile: JSONObject): JSONObject {
        val msgField = resolveMessageField(a, profile) != null
        val searchField = findByHints(a, profile.optJSONObject("searchField")) != null
        return JSONObject()
            .put("messageField", msgField)
            .put("searchField", searchField)
            .put("inChat", msgField && !searchField)
            .put("inSearch", searchField)
    }

    /** Type the message with robust fallback: profile hints, then first-editable. */
    private fun typeMessage(a: MabAccessibilityService, profile: JSONObject, text: String, typeMode: String): JSONObject {
        val mf = profile.optJSONObject("messageField")
        return if (typeMode == "chunked") {
            try {
                a.typeChunked(text, chunkFor(text), 50, 140,
                    mf?.optString("text", null), mf?.optString("desc", null),
                    mf?.optString("id", null), mf?.optString("class", null), mf?.optBoolean("exact", false) ?: false)
            } catch (_: OpException) {
                a.typeChunkedFirstEditable(text, chunkFor(text), 50, 140)
            }
        } else {
            // smart: instant set + adaptive typing pause (fast + human-like)
            try {
                a.inputElement(text, "replace",
                    mf?.optString("text", null), mf?.optString("desc", null),
                    mf?.optString("id", null), mf?.optString("class", null), mf?.optBoolean("exact", false) ?: false)
            } catch (_: OpException) {
                a.typeFirstEditable(text, "replace")
            }
        }
    }

    /** Poll for the recipient result to appear after search, then tap it. */
    private fun waitRecipient(a: MabAccessibilityService, to: String): Boolean {
        var i = 0
        while (i < 8) {
            val el = a.elementInfo(to, null, null, null, false)
            if (el != null) { a.gestureTap(el.optInt("x"), el.optInt("y")); return true }
            try { Thread.sleep(500) } catch (_: Exception) {}
            i++
        }
        return false
    }

    /** Wait for the message field to appear (chat opened). */
    private fun waitForMessageField(a: MabAccessibilityService, profile: JSONObject): Boolean {
        var i = 0
        while (i < 8) {
            if (resolveMessageField(a, profile) != null) return true
            try { Thread.sleep(500) } catch (_: Exception) {}
            i++
        }
        return false
    }

    /** Verify the sent message — look for the text in the tree (the sent bubble). */
    private fun verifySent(a: MabAccessibilityService, text: String): Boolean {
        val probe = text.take(30)
        return a.elementInfo(probe, null, null, null, false) != null
    }

    /** v2.5.16: social-send — verified state machine. Open app → detect state →
     *  fast-path (skip search if recipient visible / already in chat) → navigate with
     *  per-step verification → adaptive human typing → send → read-back verify → back.
     *  Fast (minimal walks, adaptive delays) AND accurate (every transition verified). */
    private fun socialSend(ctx: Context, args: JSONObject): JSONObject {
        val app = args.optString("app").lowercase()
        val to = args.optString("to").trim()
        val text = args.optString("text")
        if (app.isEmpty()) throw OpException("VALIDATION", "app आवश्यक है (whatsapp/telegram/instagram)")
        if (to.isEmpty()) throw OpException("VALIDATION", "to (recipient) आवश्यक है")
        if (text.isEmpty() || text.length > 2000) throw OpException("VALIDATION", "text 1–2000 अक्षर चाहिए")
        val profile = socialProfile(app)
        val pkg = profile.optString("package")
        if (pkg.isEmpty()) throw OpException("VALIDATION", "unsupported app: $app")
        val a = a11y()
        val trace = JSONArray()
        val t0 = System.currentTimeMillis()

        // 1. ensure foreground (fast)
        val fg = screenSummary(60).optString("foreground", "")
        if (fg != pkg) {
            openApp(ctx, pkg)
            adaptiveDelay(1200, 2200)
            trace.put(JSONObject().put("step", "open").put("ok", true))
        }
        adaptiveDelay(500, 1200)

        // 2. ONE observation — detect current state (reuses cached tree)
        val state = observeSocial(a, profile)
        var chatOpen = state.optBoolean("inChat", false)
        trace.put(JSONObject().put("step", "observe").put("inChat", chatOpen).put("inSearch", state.optBoolean("inSearch", false)))

        // 3. If not already in a chat, navigate — with fast paths
        if (!chatOpen) {
            val recipientVisible = if (to.length >= 2) a.elementInfo(to, null, null, null, false) else null
            if (recipientVisible != null) {
                // FAST PATH: recipient already in the visible list — tap directly, skip search
                a.gestureTap(recipientVisible.optInt("x"), recipientVisible.optInt("y"))
                trace.put(JSONObject().put("step", "select_recipient_fast").put("ok", true))
            } else {
                // (Instagram) open DM inbox if a search field isn't already visible
                val dmOpen = profile.optJSONObject("dmOpen")
                if (dmOpen != null && !state.optBoolean("inSearch", false)) {
                    tapByHints(a, dmOpen)
                    adaptiveDelay(800, 1600)
                }
                // open search if not already open
                if (!state.optBoolean("inSearch", false)) {
                    tapByHints(a, profile.optJSONObject("searchOpen"))
                    adaptiveDelay(400, 900)
                    trace.put(JSONObject().put("step", "search_open").put("ok", true))
                }
                // type recipient
                val sf = profile.optJSONObject("searchField")
                if (sf != null) {
                    try {
                        a.inputElement(to, "replace", sf.optString("text", null), sf.optString("desc", null),
                            sf.optString("id", null), sf.optString("class", null), sf.optBoolean("exact", false))
                    } catch (_: OpException) { a.typeFirstEditable(to, "replace") }
                    adaptiveDelay(400, 900)
                    trace.put(JSONObject().put("step", "search_type").put("ok", true))
                }
                // tap recipient result (poll for it)
                val tapped = waitRecipient(a, to)
                trace.put(JSONObject().put("step", "select_recipient").put("ok", tapped))
            }
            // verify the chat actually opened (message field appeared)
            chatOpen = waitForMessageField(a, profile)
            adaptiveDelay(600, 1400)
            trace.put(JSONObject().put("step", "chat_open").put("ok", chatOpen))
        }

        // 4. type the message (robust, adaptive)
        val typeMode = args.optString("typeMode", "smart")
        val mf = resolveMessageField(a, profile)
        if (mf == null) {
            trace.put(JSONObject().put("step", "type_message").put("ok", false).put("error", "field not found"))
            return JSONObject()
                .put("sent", false).put("app", app).put("to", to)
                .put("error", "message field not found — chat may not be open")
                .put("elapsedMs", System.currentTimeMillis() - t0)
                .put("trace", trace)
        }
        val typeRes = typeMessage(a, profile, text, typeMode)
        trace.put(JSONObject().put("step", "type_message").put("ok", typeRes.optBoolean("typed", false)))

        // 5. send (robust resolution)
        adaptiveDelay(300, 700)
        val sendEl = resolveSendButton(a, profile)
        var sent = false
        if (sendEl != null) sent = a.gestureTap(sendEl.optInt("x"), sendEl.optInt("y"))
        trace.put(JSONObject().put("step", "send").put("ok", sent))

        // 6. verify — read back the sent bubble
        adaptiveDelay(500, 1200)
        val verified = sent && verifySent(a, text)

        // 7. back to chat list (optional)
        if (args.optBoolean("back", true)) {
            a.globalBack()
            adaptiveDelay(300, 700)
        }

        return JSONObject()
            .put("sent", sent)
            .put("verified", verified)
            .put("app", app)
            .put("to", to)
            .put("text", text.take(120))
            .put("chatOpen", chatOpen)
            .put("typeMode", typeMode)
            .put("elapsedMs", System.currentTimeMillis() - t0)
            .put("trace", trace)
    }

    /** v2.5.15: social-read — open app + extract recent chat rows (best-effort, generic). */
    private fun socialRead(ctx: Context, args: JSONObject): JSONObject {
        val app = args.optString("app").lowercase()
        val profile = socialProfile(app)
        val pkg = profile.optString("package")
        if (pkg.isEmpty()) throw OpException("VALIDATION", "unsupported app: $app")
        val limit = args.optInt("limit", 15).coerceIn(1, 50)
        val fg = screenSummary(60).optString("foreground", "")
        if (fg != pkg) {
            openApp(ctx, pkg)
            humanDelay(1500, 3000)
        }
        val snap = a11y().snapshot(400)
        val nodes = snap.optJSONArray("nodes") ?: JSONArray()
        val chats = JSONArray()
        var count = 0
        var i = 0
        while (i < nodes.length() && count < limit) {
            val n = nodes.optJSONObject(i)
            i++
            if (n == null) continue
            val txt = n.optString("text", "").trim()
            if (txt.isEmpty()) continue
            if (n.optBoolean("clickable", false) || n.optBoolean("editable", false)) {
                chats.put(JSONObject()
                    .put("name", txt.take(60))
                    .put("id", n.optString("id", ""))
                    .put("x", n.optInt("x", 0)).put("y", n.optInt("y", 0)))
                count++
            }
        }
        return JSONObject()
            .put("app", app).put("package", pkg)
            .put("chats", chats).put("count", chats.length())
    }

    private fun notifications(args: JSONObject): JSONObject {
        val listener = MabNotificationListener.getInstance()
            ?: throw OpException(
                "NOTIF_LISTENER_OFF",
                "सूचना-सेवा चालू नहीं — Settings → Special app access → Notification access → MAB चालू करें"
            )
        return listener.snapshot(args.optInt("limit", 20))
    }

    private val DOC_MIME_SELECTION = "${MediaStore.Files.FileColumns.MIME_TYPE} IN (?,?,?,?,?,?)"
    private val DOC_MIME_ARGS = arrayOf(
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "text/plain",
    )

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
            val bundle = Bundle().apply {
                putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")
                putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
                if (kind == "docs") {
                    putString(ContentResolver.QUERY_ARG_SQL_SELECTION, DOC_MIME_SELECTION)
                    putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, DOC_MIME_ARGS)
                }
            }
            ctx.contentResolver.query(uri, cols, bundle, null)?.use { c ->
                val iName = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val iSize = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val iMod = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
                val iData = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATA)
                while (c.moveToNext() && arr.length() < limit) {
                    arr.put(
                        JSONObject().apply {
                            put("name", c.getString(iName) ?: "")
                            put("size", if (c.isNull(iSize)) 0L else c.getLong(iSize))
                            put("modifiedSec", if (c.isNull(iMod)) 0L else c.getLong(iMod))
                            put("path", if (c.isNull(iData)) "" else c.getString(iData))
                        }
                    )
                }
            }
            JSONObject().put("kind", kind).put("count", arr.length()).put("files", arr).put("note", "")
        } catch (e: Exception) {
            JSONObject().put("kind", kind).put("count", arr.length()).put("files", arr)
                .put("note", "files-list त्रुटि: ${e.message?.take(160)}")
        }
    }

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
        val sName = args.optString("stream").ifEmpty { "music" }.lowercase()
        val sType = streamMap[sName] ?: AudioManager.STREAM_MUSIC
        val action = args.optString("action").ifEmpty { "get" }.lowercase()
        val flags = if (args.optBoolean("showUi", false)) AudioManager.FLAG_SHOW_UI else 0
        val max = am.getStreamMaxVolume(sType).coerceAtLeast(1)

        when (action) {
            "set" -> {
                val pct = args.optInt("level", -1)
                if (pct !in 0..100) throw OpException("VALIDATION", "volume level 0–100 चाहिए")
                val raw = Math.round(pct * max / 100.0).toInt().coerceIn(0, max)
                am.setStreamVolume(sType, raw, flags)
            }
            "up" -> am.adjustStreamVolume(sType, AudioManager.ADJUST_RAISE, flags)
            "down" -> am.adjustStreamVolume(sType, AudioManager.ADJUST_LOWER, flags)
            "get" -> {}
            else -> throw OpException("VALIDATION", "action: get|set|up|down")
        }
        val cur = am.getStreamVolume(sType)
        return JSONObject()
            .put("stream", sName)
            .put("current", cur)
            .put("max", max)
            .put("percent", Math.round(cur * 100.0 / max).toInt())
    }

    private fun brightness(ctx: Context, args: JSONObject): JSONObject {
        val cr = ctx.contentResolver
        val canWrite = Settings.System.canWrite(ctx)
        val action = args.optString("action").ifEmpty { "get" }.lowercase()
        var wrote = false

        if (action == "set") {
            val pct = args.optInt("level", -1)
            if (pct !in 0..100) throw OpException("VALIDATION", "brightness level 0–100 चाहिए")
            if (canWrite) {
                val raw = Math.round(pct * 255.0 / 100.0).toInt().coerceIn(0, 255)
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                wrote = Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, raw)
            }
        } else if (action != "get") {
            throw OpException("VALIDATION", "action: get|set")
        }

        val curRaw = try {
            Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS)
        } catch (_: Exception) {
            128
        }
        return JSONObject()
            .put("raw", curRaw)
            .put("percent", Math.round(curRaw * 100.0 / 255.0).toInt())
            .put("canWrite", canWrite)
            .put("updated", wrote)
    }
}
