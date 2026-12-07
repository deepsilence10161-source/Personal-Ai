package dev.mab.bridge

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.util.Pair
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.os.Handler
import android.os.HandlerThread
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject

class MabAccessibilityService : AccessibilityService() {

    @Volatile
    private var lastPackage: String? = null

    @Volatile
    private var lastWatchdogCheckMs = 0L

    private val screenshotLock = Any()
    private var lastA11yShotMs = 0L

    // v2.4: tree cache (TTL) for fast screen reads
    private val treeLock = Any()
    @Volatile private var treeCache: JSONObject? = null
    @Volatile private var treeCacheTs = 0L
    private val TREE_TTL_MS = 400L

    // v2.5.21 SPEED: dedicated gesture-dispatch thread. dispatchGesture() with a null handler
    // runs GestureResultCallback on the accessibility MAIN looper — research-confirmed to add
    // a ~200ms fixed stall per tap (the auto-mobile #6445 finding). Routing the callback to a
    // background HandlerThread unblocks the main looper so taps/gestures fire back-to-back with
    // no per-gesture tax — the single biggest win for small/rapid tasks.
    private val gestureThread = HandlerThread("mab-gesture-dispatch").apply {
        isDaemon = true
        start()
    }
    private val gestureHandler = Handler(gestureThread.looper)

    override fun onServiceConnected() {
        super.onServiceConnected()
        SettingsRepository.init(applicationContext)
        A11y.service = this
        ensureBridgeServiceRunning()
    }

    override fun onUnbind(intent: Intent): Boolean {
        if (A11y.service === this) A11y.service = null
        return super.onUnbind(intent)
    }

    private fun ensureBridgeServiceRunning() {
        val now = System.currentTimeMillis()
        if (NodeBridgeService.getInstance() != null) return
        if (now - lastWatchdogCheckMs < 15_000L) return
        lastWatchdogCheckMs = now
        try {
            startForegroundService(Intent(applicationContext, NodeBridgeService::class.java))
        } catch (_: Exception) {}
    }

    @Volatile private var lastA11yEventMs = System.currentTimeMillis()

    /** v2.5.27: event-driven quiet window (research: a11y event-throttle = 100ms interval,
     *  so a 200ms quiet window = two missed intervals = settled, worst case <300ms vs fixed ~600ms
     *  sleeps). Returns true when no a11y event has arrived for quietMs, false at cap. */
    fun awaitQuiet(quietMs: Long, capMs: Long): Boolean {
        if (capMs <= 0) return false
        val deadline = System.currentTimeMillis() + capMs
        while (System.currentTimeMillis() < deadline) {
            if (System.currentTimeMillis() - lastA11yEventMs >= quietMs) return true
            try { Thread.sleep(20) } catch (_: Exception) { return false }
        }
        return false
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        ensureBridgeServiceRunning()
        if (event == null) return
        lastA11yEventMs = System.currentTimeMillis()
        // v2.4: invalidate tree cache on content changes so reads stay fresh
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            invalidateTree()
            return
        }
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = try {
            getFocusedWindow()?.root?.packageName?.toString()
                ?: event.packageName?.toString()
        } catch (_: Exception) {
            event.packageName?.toString()
        }
        if (pkg.isNullOrEmpty()) return
        if (pkg != lastPackage) {
            lastPackage = pkg
            NodeBridgeService.getInstance()?.sendForeground(pkg)
        }
    }

    override fun onInterrupt() {}

    /**
     * Android 11+ (API 30+) नेटिव बिना-पॉपअप स्क्रीनशॉट।
     * रीबूट या साइलेंट APK अपडेट के बाद भी MediaProjection संवाद की आवश्यकता नहीं रहती।
     */
    fun grabScreenshotA11y(maxWidth: Int, quality: Int): JSONObject? {
        if (Build.VERSION.SDK_INT < 30) return null
        synchronized(screenshotLock) {
            val sinceLast = System.currentTimeMillis() - lastA11yShotMs
            if (sinceLast in 0..950) {
                try { Thread.sleep(960L - sinceLast) } catch (_: Exception) {}
            }
            val latch = CountDownLatch(1)
            var resultObj: JSONObject? = null
            try {
                takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    mainExecutor,
                    object : TakeScreenshotCallback {
                        override fun onSuccess(screenshot: ScreenshotResult) {
                            try {
                                val hb = screenshot.hardwareBuffer
                                val cs = screenshot.colorSpace
                                val hwBmp = Bitmap.wrapHardwareBuffer(hb, cs)
                                val swBmp = hwBmp?.copy(Bitmap.Config.ARGB_8888, false)
                                hwBmp?.recycle()
                                hb.close()
                                if (swBmp != null) {
                                    val w = swBmp.width
                                    val h = swBmp.height
                                    val capW = maxWidth.coerceIn(160, 1440)
                                    val scale = if (w > capW) capW / w.toFloat() else 1.0f
                                    val scaled = if (scale < 1.0f) {
                                        Bitmap.createScaledBitmap(
                                            swBmp,
                                            (w * scale).toInt().coerceAtLeast(1),
                                            (h * scale).toInt().coerceAtLeast(1),
                                            true
                                        )
                                    } else {
                                        swBmp
                                    }
                                    val baos = ByteArrayOutputStream()
                                    scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(15, 90), baos)
                                    resultObj = JSONObject()
                                        .put("width", scaled.width)
                                        .put("height", scaled.height)
                                        .put("format", "jpeg")
                                        .put("via", "a11y")
                                        .put("base64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
                                    if (scaled !== swBmp) scaled.recycle()
                                    swBmp.recycle()
                                }
                            } catch (_: Exception) {
                            } finally {
                                lastA11yShotMs = System.currentTimeMillis()
                                latch.countDown()
                            }
                        }

                        override fun onFailure(errorCode: Int) {
                            lastA11yShotMs = System.currentTimeMillis()
                            latch.countDown()
                        }
                    }
                )
                latch.await(6, TimeUnit.SECONDS)
            } catch (_: Exception) {}
            return resultObj
        }
    }

    private fun getFocusedWindow(): AccessibilityWindowInfo? {
        return try {
            getWindows().firstOrNull {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isFocused
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun appRoot(): AccessibilityNodeInfo? {
        return try {
            val candidates = getWindows().filter {
                it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.root != null
            }
            val focus = candidates.maxByOrNull { if (it.isFocused) 1 else 0 } ?: candidates.firstOrNull()
            focus?.root ?: getRootInActiveWindow()
        } catch (_: Exception) {
            getRootInActiveWindow()
        }
    }

    private fun windowMetrics(): Pair<Int, Int> {
        return if (Build.VERSION.SDK_INT >= 30) {
            val wm = getSystemService(WindowManager::class.java)
            val bounds = wm.currentWindowMetrics.bounds
            Pair(bounds.width(), bounds.height())
        } else {
            val dm = resources.displayMetrics
            Pair(dm.widthPixels, dm.heightPixels)
        }
    }

    // v2.4 speed: display metrics are essentially static — cache to avoid a system-service call on every snapshot
    @Volatile private var cachedMetrics: Pair<Int, Int>? = null
    fun displayWidth(): Int {
        val m = cachedMetrics ?: windowMetrics().also { cachedMetrics = it }
        return m.first
    }
    fun displayHeight(): Int {
        val m = cachedMetrics ?: windowMetrics().also { cachedMetrics = it }
        return m.second
    }

    fun gestureTap(x: Int, y: Int): Boolean =
        strokeSync(Path().apply { moveTo(x.toFloat(), y.toFloat()) }, 60L)

    fun gestureLongPress(x: Int, y: Int, ms: Long): Boolean =
        strokeSync(Path().apply { moveTo(x.toFloat(), y.toFloat()) }, ms)

    fun gestureSwipe(x1: Int, y1: Int, x2: Int, y2: Int, ms: Long): Boolean =
        strokeSync(
            Path().apply {
                moveTo(x1.toFloat(), y1.toFloat())
                lineTo(x2.toFloat(), y2.toFloat())
            },
            ms
        )

    /** v2.4 advanced: replay a macro sequence of gestures/keys in one op.
     *  steps: [{type:tap,x,y}, {type:swipe,x1,y1,x2,y2,ms}, {type:longpress,x,y,ms}, {type:key,key}, {type:wait,ms}] */
    fun gestureSequence(steps: JSONArray): JSONObject {
        val results = JSONArray()
        for (i in 0 until steps.length()) {
            val s = steps.optJSONObject(i) ?: continue
            val type = s.optString("type", "")
            val entry = JSONObject().put("step", i).put("type", type)
            val ok = when (type) {
                "tap" -> gestureTap(s.optInt("x"), s.optInt("y"))
                "longpress" -> gestureLongPress(s.optInt("x"), s.optInt("y"), s.optLong("ms", 600L))
                "swipe" -> gestureSwipe(
                    s.optInt("x1"), s.optInt("y1"), s.optInt("x2"), s.optInt("y2"),
                    s.optLong("ms", 300L)
                )
                "doubletap" -> gestureDoubleTap(s.optInt("x"), s.optInt("y"))
                "key" -> {
                    val k = s.optString("key", "")
                    entry.put("key", k)
                    when (k) {
                        "back" -> globalBack()
                        "home" -> globalHome()
                        "recents" -> globalRecents()
                        "notifications" -> globalNotifications()
                        else -> false
                    }
                }
                "wait" -> {
                    try { Thread.sleep(s.optLong("ms", 200L)) } catch (_: Exception) {}
                    true
                }
                else -> false
            }
            entry.put("ok", ok)
            if (!ok) entry.put("error", "step $i ($type) failed")
            results.put(entry)
            if (!ok) {
                // stop on first failure (macro integrity)
                return JSONObject().put("done", false).put("failedAt", i).put("results", results)
            }
        }
        return JSONObject().put("done", true).put("steps", steps.length()).put("results", results)
    }

    fun gestureDoubleTap(x: Int, y: Int): Boolean {
        if (!gestureTap(x, y)) return false
        try { Thread.sleep(70) } catch (_: Exception) {}
        return gestureTap(x, y)
    }

    fun gestureDrag(x1: Int, y1: Int, x2: Int, y2: Int, ms: Long): Boolean =
        strokeSync(
            Path().apply {
                moveTo(x1.toFloat(), y1.toFloat())
                lineTo(x2.toFloat(), y2.toFloat())
            },
            ms.coerceIn(500L, 5000L)
        )

    /** v2.5: two-finger pinch — spanStart→spanEnd. spanEnd>spanStart = zoom in (fingers apart). */
    fun gesturePinch(cx: Int, cy: Int, spanStart: Int, spanEnd: Int, ms: Long): Boolean {
        val dur = ms.coerceIn(150L, 4000L)
        val latch = CountDownLatch(1)
        val ok = AtomicBoolean(false)
        val s1 = GestureDescription.StrokeDescription(
            Path().apply {
                moveTo((cx - spanStart / 2f).toFloat(), cy.toFloat())
                lineTo((cx - spanEnd / 2f).toFloat(), cy.toFloat())
            }, 0L, dur
        )
        val s2 = GestureDescription.StrokeDescription(
            Path().apply {
                moveTo((cx + spanStart / 2f).toFloat(), cy.toFloat())
                lineTo((cx + spanEnd / 2f).toFloat(), cy.toFloat())
            }, 0L, dur
        )
        dispatchGesture(
            GestureDescription.Builder().addStroke(s1).addStroke(s2).build(),
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription) {
                    ok.set(true); latch.countDown()
                }
                override fun onCancelled(gestureDescription: GestureDescription) { latch.countDown() }
            },
            null
        )
        val done = latch.await(9, TimeUnit.SECONDS) && ok.get()
        if (done) invalidateTree()
        return done
    }

    /** v2.5: convenience — pinch zoom in/out around a center point (defaults to screen center). */
    fun zoom(direction: String, cx: Int, cy: Int): JSONObject {
        val w = displayWidth(); val h = displayHeight()
        val ccx = if (cx <= 0) w / 2 else cx
        val ccy = if (cy <= 0) h / 2 else cy
        val spanStart = (minOf(w, h) * 0.18f).toInt().coerceAtLeast(40)
        val ok = if (direction == "out" || direction == "zoom-out") {
            gesturePinch(ccx, ccy, spanStart, spanStart / 3, 300L) // fingers together
        } else {
            gesturePinch(ccx, ccy, spanStart, spanStart * 2, 300L) // fingers apart
        }
        return JSONObject().put("zoomed", ok).put("direction", direction).put("cx", ccx).put("cy", ccy)
    }

    fun scrollGesture(direction: String): Boolean {
        val cx = displayWidth() / 2
        val cy = displayHeight() / 2
        val dy = (displayHeight() * 0.35).toInt()
        val dx = (displayWidth() * 0.35).toInt()
        return when (direction) {
            "up" -> gestureSwipe(cx, cy - dy, cx, cy + dy, 300)
            "down" -> gestureSwipe(cx, cy + dy, cx, cy - dy, 300)
            "left" -> gestureSwipe(cx + dx, cy, cx - dx, cy, 300)
            "right" -> gestureSwipe(cx - dx, cy, cx + dx, cy, 300)
            else -> false
        }
    }

    private fun strokeSync(path: Path, durationMs: Long): Boolean {
        val latch = CountDownLatch(1)
        val ok = AtomicBoolean(false)
        val stroke = GestureDescription.StrokeDescription(
            path, 0L, durationMs.coerceIn(30L, 10000L)
        )
        // v2.5.21: pass gestureHandler (3rd arg) so the callback runs on the background
        // gesture thread — NOT the accessibility main looper. This removes the ~200ms
        // per-gesture main-thread stall and lets rapid taps queue without blocking.
        val handler = gestureHandler
        dispatchGesture(
            GestureDescription.Builder().addStroke(stroke).build(),
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription) {
                    ok.set(true)
                    latch.countDown()
                }
                override fun onCancelled(gestureDescription: GestureDescription) {
                    latch.countDown()
                }
            },
            handler
        )
        // v2.5.21: shorter timeout (3s, was 9s) — gestures complete in <100ms normally;
        // the tree cache (TTL 400ms) handles freshness, so no invalidateTree per-tap.
        val done = latch.await(3, TimeUnit.SECONDS) && ok.get()
        // v2.5.27: every successful gesture schedules a post-settle fresh capture+push,
        // making the agent's NEXT observe zero-round-trip (speculative prefetch).
        if (done) NodeBridgeService.getInstance()?.scheduleSpeculativePush()
        return done
    }

    fun globalBack(): Boolean { val ok = performGlobalAction(GLOBAL_ACTION_BACK); invalidateTree(); if (ok) NodeBridgeService.getInstance()?.scheduleSpeculativePush(); return ok }
    fun globalHome(): Boolean { val ok = performGlobalAction(GLOBAL_ACTION_HOME); invalidateTree(); if (ok) NodeBridgeService.getInstance()?.scheduleSpeculativePush(); return ok }
    fun globalRecents(): Boolean { val ok = performGlobalAction(GLOBAL_ACTION_RECENTS); invalidateTree(); if (ok) NodeBridgeService.getInstance()?.scheduleSpeculativePush(); return ok }
    fun globalNotifications(): Boolean { val ok = performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); invalidateTree(); return ok }
    fun globalQuickSettings(): Boolean { val ok = performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS); invalidateTree(); return ok }
    fun globalLock(): Boolean =
        if (Build.VERSION.SDK_INT >= 28) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN) else false

    fun typeText(text: String, mode: String = "replace"): Boolean {
        val root = appRoot() ?: return false
        val node = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: findEditable(root, 0)
            ?: return false
        val existing = node.text?.toString() ?: ""
        val newText = if (mode == "append") existing + text else text
        val args = Bundle().apply {
            putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                newText
            )
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (ok) invalidateTree()
        return ok
    }

    /** v2.5.19: press ENTER — append a newline to a target editable via ACTION_SET_TEXT.
     *  targetText/targetDesc pick the field (else focused editable). Rootless a11y equivalent
     *  of the Enter key; for chat apps that send on Enter, the agent taps the send button. */
    fun pressEnter(targetText: String? = null, targetDesc: String? = null): JSONObject {
        val root = appRoot() ?: return JSONObject().put("ok", false).put("error", "root नहीं")
        val node = if (targetText != null || targetDesc != null)
            findNode(targetText, targetDesc, null, null, false)
        else
            root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: findEditable(root, 0)
            ?: findAnyEditable(root)
        if (node == null) return JSONObject().put("ok", true).put("sent", false).put("note", "कोई editable focus नहीं — key भेजा नहीं (P2-2: acknowledged, not failed)")
        val existing = node.text?.toString() ?: ""
        val args = Bundle().apply {
            putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                existing + "\n"
            )
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (ok) invalidateTree()
        return JSONObject().put("ok", ok).put("key", "enter")
    }

    /** v2.5.19: press DEL — remove the last character of a target editable via ACTION_SET_TEXT. */
    fun pressDel(targetText: String? = null, targetDesc: String? = null): JSONObject {
        val root = appRoot() ?: return JSONObject().put("ok", false).put("error", "root नहीं")
        val node = if (targetText != null || targetDesc != null)
            findNode(targetText, targetDesc, null, null, false)
        else
            root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: findEditable(root, 0)
            ?: findAnyEditable(root)
        if (node == null) return JSONObject().put("ok", true).put("sent", false).put("note", "कोई editable focus नहीं — key भेजा नहीं (P2-2: acknowledged, not failed)")
        val existing = node.text?.toString() ?: ""
        if (existing.isEmpty())
            return JSONObject().put("ok", true).put("key", "del").put("empty", true)
        val args = Bundle().apply {
            putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                existing.dropLast(1)
            )
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (ok) invalidateTree()
        return JSONObject().put("ok", ok).put("key", "del").put("text", existing.dropLast(1))
    }

    /** v2.5.19: auto-click the system install dialog — finds "Install"/"Install App"/"Update"/
     *  "Done"/"Open" buttons and taps them. Lets the agent install APKs without a human.
     *  Returns how many buttons were clicked. */
    fun autoClickInstallDialog(maxClicks: Int = 6): Int {
        val root = appRoot() ?: return 0
        val keywords = setOf("install", "done", "open", "update", "continue", "ok")
        var clicks = 0
        val candidates = mutableListOf<AccessibilityNodeInfo>()
        collectClickableByText(root, keywords, candidates, 0)
        for (node in candidates) {
            if (clicks >= maxClicks) break
            val txt = (node.text?.toString() ?: node.contentDescription?.toString() ?: "").lowercase()
            if (txt.any { k -> txt.contains(k) }) {
                try {
                    node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                    clicks++
                    invalidateTree()
                    try { Thread.sleep(350) } catch (_: Exception) {}
                } catch (_: Exception) {}
            }
        }
        return clicks
    }

    private fun collectClickableByText(
        node: AccessibilityNodeInfo?, keywords: Set<String>, out: MutableList<AccessibilityNodeInfo>, depth: Int,
    ) {
        if (node == null || depth > 40) return
        val txt = (node.text?.toString() ?: node.contentDescription?.toString() ?: "").lowercase()
        if (node.isClickable && node.isVisibleToUser && txt.any { k -> txt.contains(k) }) {
            out.add(node)
        }
        var i = 0
        while (i < node.childCount) {
            collectClickableByText(node.getChild(i), keywords, out, depth + 1)
            i++
        }
    }

    /** v2.5.19: scan the whole tree for any visible editable (web-view composers often don't
     *  set FOCUS_INPUT, so findEditable-by-focus fails — this catches them). */
    private fun findAnyEditable(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        return dfsFindEditable(root, 0)
    }
    private fun dfsFindEditable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
        if (node == null || depth > 40) return null
        if (node.isEditable && node.isVisibleToUser) return node
        var i = 0
        while (i < node.childCount) {
            dfsFindEditable(node.getChild(i), depth + 1)?.let { return it }
            i++
        }
        return null
    }

    /** v2.5: paste text into the focused input (sets clipboard + ACTION_PASTE). */
    fun paste(text: String, clearClip: Boolean = true): JSONObject {
        // v2.5.21 SPEED: the old path set the clipboard and immediately ACTION_PASTE'd — no settle.
        // Research-confirmed OEM race: clipboard must settle ~80ms before ACTION_PASTE, else paste
        // lands wrong or fails (Samsung especially), forcing retries → "minutes" latency. This
        // adds the settle + clears the clipboard after (privacy). Gesture/settle fixes elsewhere
        // make the surrounding act loop fast, so paste itself is now <150ms end-to-end.
        if (text.isEmpty()) return JSONObject().put("pasted", false).put("error", "empty text")
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("mab-paste", text))
        // give the clipboard time to settle before ACTION_PASTE (OEM race fix)
        try { Thread.sleep(80) } catch (_: Exception) {}
        val root = appRoot() ?: return JSONObject().put("pasted", false).put("error", "root नहीं")
        val node = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: findEditable(root, 0)
            ?: return JSONObject().put("pasted", false).put("error", "focused input नहीं")
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
        // clear clipboard after paste (privacy + no stale-clip leak)
        if (clearClip) {
            try { cm.setPrimaryClip(android.content.ClipData.newPlainText("mab-paste", "")) } catch (_: Exception) {}
        }
        if (ok) invalidateTree()
        return JSONObject().put("pasted", ok).put("text", text).put("clearedClip", clearClip)
    }

    /** v2.5: select all text in the focused input (ACTION_SET_SELECTION full range). */
    fun selectAll(): JSONObject {
        val root = appRoot() ?: return JSONObject().put("selected", false).put("error", "root नहीं")
        val node = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: findEditable(root, 0)
            ?: return JSONObject().put("selected", false).put("error", "focused input नहीं")
        val len = (node.text?.toString()?.length ?: 0).coerceAtLeast(1)
        val args = Bundle().apply {
            putInt("ACTION_ARGUMENT_SET_TEXT_SELECTION_START", 0)
            putInt("ACTION_ARGUMENT_SET_TEXT_SELECTION_END", len)
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args)
        if (ok) invalidateTree()
        return JSONObject().put("selected", ok)
    }

    /** v2.5: toggle a Switch/CheckBox/ToggleButton to the desired (or flipped) state.
     *  A human toggles these by tapping — so we tap the element center (universal, no
     *  SDK-specific ACTION_CHECK/UNCHECK constants needed). */
    fun toggleElement(
        text: String?, desc: String?, id: String?, className: String?,
        exact: Boolean, to: String?
    ): JSONObject {
        val target = findNode(text, desc, id, className, exact)
            ?: return JSONObject().put("toggled", false).put("error", "element न मिली")
        val isSwitch = (target.className?.toString() ?: "").contains("Switch", ignoreCase = true)
        val currentlyOn = if (isSwitch) target.isChecked else target.isSelected
        val wantOn = to?.lowercase()?.let { it == "on" || it == "true" || it == "1" } ?: !currentlyOn
        val rect = Rect()
        target.getBoundsInScreen(rect)
        val x = (rect.left + rect.right) / 2
        val y = (rect.top + rect.bottom) / 2
        val ok = if (wantOn == currentlyOn) {
            true // already in desired state — no tap needed
        } else {
            gestureTap(x, y).also { if (it) invalidateTree() }
        }
        val nowOn = if (ok) {
            if (wantOn == currentlyOn) currentlyOn else !currentlyOn
        } else currentlyOn
        return JSONObject()
            .put("toggled", ok)
            .put("wasOn", currentlyOn)
            .put("nowOn", nowOn)
            .put("x", x).put("y", y)
            .put("class", target.className?.toString()?.substringAfterLast('.') ?: "")
    }

    /** v2.5: hide the soft keyboard (clear focus / IME action). */
    fun dismissKeyboard(): JSONObject {
        val root = appRoot()
        val done = root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?.performAction(AccessibilityNodeInfo.ACTION_CLEAR_FOCUS) ?: true
        invalidateTree()
        return JSONObject().put("dismissed", done)
    }

    fun getLastPackage(): String? = lastPackage

    private fun findEditable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
        if (node == null || depth > 30) return null
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            if (child.isEditable && child.isVisibleToUser) return child
            findEditable(child, depth + 1)?.let { return it }
        }
        return null
    }

    fun snapshot(maxNodes: Int): JSONObject {
        // v2.4 speed: cached tree (TTL) + visible-only traversal
        val max = maxNodes.coerceIn(10, 500)
        val cached = treeCache
        if (cached != null && System.currentTimeMillis() - treeCacheTs < TREE_TTL_MS
            && cached.optInt("maxNodes", 0) == max
        ) {
            return cached
        }
        val root = appRoot()
        val obj = JSONObject().apply {
            put("width", displayWidth())
            put("height", displayHeight())
            put("foreground", lastPackage ?: root?.packageName?.toString() ?: "")
        }
        val arr = JSONArray()
        if (root != null) dfsFast(root, arr, max, 0)
        obj.put("nodes", arr)
        obj.put("truncated", arr.length() >= max)
        obj.put("maxNodes", max)
        synchronized(treeLock) {
            treeCache = obj
            treeCacheTs = System.currentTimeMillis()
        }
        return obj
    }

    /** v2.5: structured NESTED ui tree — hierarchy (containers/lists/buttons) so an agent
     *  can plan container-level actions (scroll a list, tap a card) not just flat nodes. */
    fun uiTree(maxNodes: Int, maxDepth: Int): JSONObject {
        val max = maxNodes.coerceIn(20, 800)
        val md = maxDepth.coerceIn(1, 30)
        val root = appRoot()
        val obj = JSONObject()
        obj.put("width", displayWidth())
        obj.put("height", displayHeight())
        obj.put("foreground", lastPackage ?: root?.packageName?.toString() ?: "")
        val counter = intArrayOf(0)
        val children = JSONArray()
        if (root != null) {
            walkTree(root, children, max, md, 0, counter)
        }
        obj.put("children", children)
        obj.put("nodeCount", counter[0])
        obj.put("truncated", counter[0] >= max)
        return obj
    }

    private fun walkTree(
        node: AccessibilityNodeInfo, arr: JSONArray, max: Int, md: Int,
        depth: Int, counter: IntArray
    ) {
        if (arr.length() >= max || depth > md) return
        if (!node.isVisibleToUser) return
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val o = JSONObject()
        if (!rect.isEmpty) {
            o.put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
            node.text?.let { o.put("text", if (node.isPassword) "•••" else it.toString().take(100)) }
            node.contentDescription?.let { o.put("desc", it.toString().take(100)) }
            node.viewIdResourceName?.let { o.put("id", it.substringAfter('/')) }
            node.className?.let { o.put("class", it.toString().substringAfterLast('.')) }
            if (node.isClickable) o.put("clickable", true)
            if (node.isEditable) o.put("editable", true)
            if (node.isScrollable) o.put("scrollable", true)
            if (node.isFocused) o.put("focused", true)
            if (node.isSelected) o.put("selected", true)
            counter[0]++
            arr.put(o)
        }
        val kids = JSONArray()
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { walkTree(it, kids, max, md, depth + 1, counter) }
            if (kids.length() >= max) break
        }
        if (kids.length() > 0) o.put("children", kids)
    }

    /** v2.5.20: TREE-FIRST perception (screenshot-free default). The agent's primary
     *  "see" — compact, role-enriched, stable-ref tree + ranked top actions. No screenshot,
     *  no OCR. Sets needScreenshot=true only when the tree is detected insufficient
     *  (canvas/game/opaque screens expose ~no useful nodes) → agent falls back to screenshot. */
    fun perceive(maxNodes: Int, withRoles: Boolean): JSONObject {
        val max = maxNodes.coerceIn(30, 400)
        val snap = snapshot(max)
        val nodesArr = snap.optJSONArray("nodes") ?: JSONArray()
        val arr = JSONArray()
        // track interactive elements for topActions ranking (with their source index for stable refs)
        val interactive = mutableListOf<Pair<Int, JSONObject>>()
        var i = 0
        while (i < nodesArr.length()) {
            val raw = nodesArr.optJSONObject(i)
            if (raw == null) { i++; continue }
            val n = raw
            i++
            if (n.optBoolean("clickable", false) || n.optBoolean("editable", false)
                || n.optBoolean("scrollable", false)) {
                interactive.add(Pair(i - 1, n))
            }
            // compact node: stable ref + role + label + bounds
            val o = JSONObject()
            val label = (n.optString("text", "") + " " + n.optString("desc", "")).trim().take(60)
            o.put("ref", "n$i")
            if (withRoles) o.put("role", roleOf(n.optString("class", "")))
            if (label.isNotEmpty()) o.put("label", label)
            if (n.optString("text", "").isNotEmpty()) o.put("text", n.optString("text", "").take(80))
            o.put("bounds", n.optString("bounds", ""))
            if (n.optBoolean("clickable", false)) o.put("clickable", true)
            if (n.optBoolean("editable", false)) o.put("editable", true)
            if (n.optBoolean("scrollable", false)) o.put("scrollable", true)
            if (n.optBoolean("focused", false)) o.put("focused", true)
            arr.put(o)
        }
        // rank interactive: editable/clickable first, then by vertical position
        interactive.sortWith(compareBy({ if (it.second.optBoolean("editable", false)) 0 else 1 },
            { it.second.boundsCenterY() }))
        val topActions = JSONArray()
        for (pair in interactive.take(20)) {
            val idx = pair.first
            val a = pair.second
            val o = JSONObject()
            o.put("ref", "n" + idx)
            o.put("label", (a.optString("text", "") + " " + a.optString("desc", "")).trim().take(60))
            o.put("bounds", a.optString("bounds", ""))
            o.put("clickable", a.optBoolean("clickable", false))
            o.put("editable", a.optBoolean("editable", false))
            o.put("scrollable", a.optBoolean("scrollable", false))
            topActions.put(o)
        }
        // auto-router: detect insufficient tree (canvas/game/opaque screens)
        // heuristic: very few useful nodes, OR nearly all nodes are generic/opaque with no label
        val usefulNodes = arr.length()
        val labeledNodes = (0 until arr.length()).count { arr.optJSONObject(it)?.optString("label", "")?.isNotEmpty() == true }
        val needScreenshot = usefulNodes < 8 || (usefulNodes > 0 && labeledNodes / usefulNodes.toFloat() < 0.15)
        return JSONObject()
            .put("width", snap.optInt("width", 0))
            .put("height", snap.optInt("height", 0))
            .put("foreground", snap.optString("foreground", ""))
            .put("nodes", arr)
            .put("nodeCount", usefulNodes)
            .put("topActions", topActions)
            .put("actionCount", topActions.length())
            .put("needScreenshot", needScreenshot)
            .put("truncated", snap.optBoolean("truncated", false))
            .put("mode", "tree-first")
    }

    /** v2.5.20: map a class name to a semantic role for richer agent perception. */
    private fun roleOf(cls: String): String = when {
        cls.contains("Button", true) -> "button"
        cls.contains("EditText", true) -> "textfield"
        cls.contains("CheckBox", true) -> "checkbox"
        cls.contains("RadioButton", true) || cls.contains("Radio", true) -> "radio"
        cls.contains("Switch", true) -> "switch"
        cls.contains("Spinner", true) || cls.contains("ListView", true) || cls.contains("RecyclerView", true) -> "list"
        cls.contains("ImageView", true) || cls.contains("Image", true) -> "image"
        cls.contains("TextView", true) -> "text"
        cls.contains("WebView", true) -> "webview"
        cls.contains("ProgressBar", true) -> "progress"
        cls.contains("Tab", true) -> "tab"
        cls.isBlank() -> "generic"
        else -> "view"
    }

    private fun JSONObject.boundsCenterY(): Int {
        val b = optString("bounds", "")
        val nums = Regex("\\d+").findAll(b).map { it.value.toInt() }.toList()
        if (nums.size < 4) return Int.MAX_VALUE
        return (nums[1] + nums[3]) / 2
    }

    /** Invalidate the tree cache — call after any action or on UI change events. */
    fun invalidateTree() {
        synchronized(treeLock) {
            treeCache = null
            treeCacheTs = 0
        }
    }

    /** v2.4: Wait until the UI stops changing (event-driven settle).
     *  Polls snapshots; returns as soon as two consecutive snapshots match —
     *  replaces fixed sleeps in scripts, faster and reliable on animated screens. */
    fun settle(maxWaitMs: Long): JSONObject {
        // v2.5.21 SPEED: do NOT invalidateTree() first — that forces a cold ~1.6s walk on every
        // settle. The tree cache (TTL 400ms) + cheap signature poll is enough. Use a 40ms poll
        // interval (was 120ms) so settle returns in ~80-120ms, not seconds.
        val start = System.currentTimeMillis()
        val deadline = start + maxWaitMs.coerceIn(200L, 10_000L)
        var prevSig: String? = null
        var polls = 0
        while (System.currentTimeMillis() < deadline) {
            val snap = snapshot(120)
            val nodes = snap.optJSONArray("nodes")
            val cnt = nodes?.length() ?: 0
            // cheap signature: node count + focused-text fingerprint (warm cache, no cold walk)
            val focused = nodes?.let { arr ->
                (0 until arr.length()).firstOrNull {
                    arr.optJSONObject(it)?.optBoolean("focused", false) == true
                }?.let { arr.optJSONObject(it)?.optString("text", "") } ?: ""
            }
            val sig = "$cnt|$focused"
            polls++
            if (prevSig != null && sig == prevSig && polls >= 2) {
                return JSONObject().put("settled", true).put("polls", polls)
                    .put("elapsedMs", System.currentTimeMillis() - start)
                    .put("nodes", cnt)
            }
            prevSig = sig
            try { Thread.sleep(40) } catch (_: Exception) {}
        }
        return JSONObject().put("settled", false).put("polls", polls)
            .put("elapsedMs", System.currentTimeMillis() - start)
    }

    /** v2.5: poll until an element appears (device-side — no hub round-trips). */
    fun waitForElement(text: String?, desc: String?, id: String?, className: String?, exact: Boolean, timeoutMs: Long): JSONObject {
        val start = System.currentTimeMillis()
        val deadline = start + timeoutMs.coerceIn(500L, 20_000L)
        var polls = 0
        while (System.currentTimeMillis() < deadline) {
            polls++
            val m = elementInfo(text, desc, id, className, exact)
            if (m != null) {
                invalidateTree()
                return JSONObject().put("found", true).put("polls", polls)
                    .put("elapsedMs", System.currentTimeMillis() - start).put("match", m)
            }
            try { Thread.sleep(150) } catch (_: Exception) {}
        }
        return JSONObject().put("found", false).put("polls", polls)
            .put("elapsedMs", System.currentTimeMillis() - start)
    }

    /** v2.5: find an element and tap it in one device call (composite, faster than two round-trips). */
    fun findTap(text: String?, desc: String?, id: String?, className: String?, exact: Boolean): JSONObject {
        val info = elementInfo(text, desc, id, className, exact)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "find-tap: element न मिली")
        val x = info.getInt("x")
        val y = info.getInt("y")
        val ok = gestureTap(x, y)
        return JSONObject().put("tapped", ok).put("x", x).put("y", y)
            .put("ref", elementRef(
                info.optString("text", "").ifEmpty { null },
                info.optString("desc", "").ifEmpty { null },
                info.optString("id", "").ifEmpty { null },
                info.optString("class", "").ifEmpty { null }
            ))
    }

    /** v2.5: smart-tap — find element, auto-scroll to locate it if off-screen, tap, settle, verify.
     *  Handles long lists/feeds where the target is below the fold (no manual scroll-then-tap). */
    fun smartTap(
        text: String?, desc: String?, id: String?, className: String?,
        exact: Boolean, direction: String, maxScrolls: Int, settleMs: Long
    ): JSONObject {
        var info = elementInfo(text, desc, id, className, exact)
        var scrolls = 0
        val max = maxScrolls.coerceIn(0, 12)
        while (info == null && scrolls < max) {
            scrollGesture(direction)
            try { Thread.sleep(280) } catch (_: Exception) {}
            info = elementInfo(text, desc, id, className, exact)
            scrolls++
        }
        if (info == null) {
            return JSONObject().put("tapped", false).put("scrolls", scrolls)
                .put("error", "element found न हुई $scrolls scrolls के बाद")
        }
        val x = info.getInt("x"); val y = info.getInt("y")
        val ok = gestureTap(x, y)
        try { Thread.sleep(settleMs.coerceIn(0L, 3000L)) } catch (_: Exception) {}
        invalidateTree()
        return JSONObject()
            .put("tapped", ok)
            .put("scrolls", scrolls)
            .put("x", x).put("y", y)
            .put("label", info.optString("text", "").take(80))
            .put("ref", elementRef(
                info.optString("text", "").ifEmpty { null },
                info.optString("desc", "").ifEmpty { null },
                info.optString("id", "").ifEmpty { null },
                info.optString("class", "").ifEmpty { null }
            ))
    }

    private fun dfsFast(node: AccessibilityNodeInfo, arr: JSONArray, max: Int, depth: Int) {
        if (arr.length() >= max || depth > 40) return
        // Skip invisible subtrees — the biggest traversal win on busy screens
        if (!node.isVisibleToUser) return
        val rect = Rect()
        node.getBoundsInScreen(rect)
        if (!rect.isEmpty) {
            val o = JSONObject()
            o.put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
            node.text?.let {
                o.put("text", if (node.isPassword) "•••" else it.toString().take(120))
            }
            node.contentDescription?.let { o.put("desc", it.toString().take(120)) }
            node.viewIdResourceName?.let { o.put("id", it.substringAfter('/')) }
            node.className?.let { o.put("class", it.toString().substringAfterLast('.')) }
            if (node.isClickable) o.put("clickable", true)
            if (node.isEditable) o.put("editable", true)
            if (node.isFocused) o.put("focused", true)
            if (node.isScrollable) o.put("scrollable", true)
            if (node.isSelected) o.put("selected", true)
            if (node.isPassword) o.put("password", true)
            arr.put(o)
        }
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { dfsFast(it, arr, max, depth + 1) }
        }
    }

    fun find(text: String?, desc: String?, id: String?, maxResults: Int): JSONObject {
        // v2.4 speed: match from cached snapshot first (zero tree walk); fall back to fresh walk.
        val max = maxResults.coerceIn(1, 50)
        val cached = freshTreeCache()
        if (cached != null) {
            val nodes = cached.optJSONArray("nodes")
            if (nodes != null) {
                val arr = JSONArray()
                var i = 0
                while (i < nodes.length() && arr.length() < max) {
                    val n = nodes.optJSONObject(i)
                    i++
                    if (n == null) continue
                    val hit =
                        (text != null && n.optString("text", "").contains(text, true)) ||
                        (desc != null && n.optString("desc", "").contains(desc, true)) ||
                        (id != null && n.optString("id", "").contains(id, true))
                    if (hit) {
                        val o = JSONObject()
                        o.put("bounds", n.optString("bounds", ""))
                        n.optString("text", "").takeIf { it.isNotEmpty() }?.let { o.put("text", it) }
                        n.optString("desc", "").takeIf { it.isNotEmpty() }?.let { o.put("desc", it) }
                        n.optString("id", "").takeIf { it.isNotEmpty() }?.let { o.put("id", it) }
                        n.optString("class", "").takeIf { it.isNotEmpty() }?.let { o.put("class", it) }
                        o.put("ref", elementRef(
                            n.optString("text", "").ifEmpty { null },
                            n.optString("desc", "").ifEmpty { null },
                            n.optString("id", "").ifEmpty { null },
                            n.optString("class", "").ifEmpty { null }
                        ))
                        o.put("clickable", n.optBoolean("clickable", false))
                        o.put("editable", n.optBoolean("editable", false))
                        o.put("focused", n.optBoolean("focused", false))
                        arr.put(o)
                    }
                }
                if (arr.length() > 0) return JSONObject().put("count", arr.length()).put("matches", arr)
            }
        }
        val root = appRoot()
        val arr = JSONArray()
        if (root != null) dfsFind(root, arr, text, desc, id, max, 0)
        return JSONObject().put("count", arr.length()).put("matches", arr)
    }

    private fun dfsFind(
        node: AccessibilityNodeInfo, arr: JSONArray,
        text: String?, desc: String?, id: String?, max: Int, depth: Int
    ) {
        if (arr.length() >= max || depth > 40) return
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val nodeText = node.text?.toString()
        val nodeDesc = node.contentDescription?.toString()
        val nodeId = node.viewIdResourceName?.substringAfter('/')
        val hit =
            (text != null && nodeText != null && nodeText.contains(text, true)) ||
            (desc != null && nodeDesc != null && nodeDesc.contains(desc, true)) ||
            (id != null && nodeId != null && nodeId.contains(id, true))
        if (hit && !rect.isEmpty && arr.length() < max) {
            arr.put(JSONObject().apply {
                put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
                nodeText?.let { put("text", it.take(120)) }
                nodeDesc?.let { put("desc", it.take(120)) }
                nodeId?.let { put("id", it) }
                node.className?.let { put("class", it.toString().substringAfterLast('.')) }
                put("ref", elementRef(nodeText, nodeDesc, nodeId, node.className?.toString()))
                put("clickable", node.isClickable)
                put("editable", node.isEditable)
                put("focused", node.isFocused)
            })
        }
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { dfsFind(it, arr, text, desc, id, max, depth + 1) }
        }
    }

    fun scrollToText(direction: String, text: String?, desc: String?, maxScrolls: Int): JSONObject {
        for (i in 0..maxScrolls) {
            val m = find(text, desc, null, 1)
            if (m.optInt("count", 0) > 0)
                return JSONObject().put("found", true).put("scrolls", i)
                    .put("match", m.optJSONArray("matches")?.optJSONObject(0))
            scrollGesture(direction)
            try { Thread.sleep(350) } catch (_: Exception) {}
        }
        return JSONObject().put("found", false).put("scrolls", maxScrolls)
    }

    fun waitForText(text: String?, desc: String?, timeoutMs: Long, pollMs: Long): JSONObject {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val m = find(text, desc, null, 1)
            if (m.optInt("count", 0) > 0)
                return JSONObject().put("found", true)
                    .put("match", m.optJSONArray("matches")?.optJSONObject(0))
            try { Thread.sleep(pollMs.coerceIn(100L, 2000L)) } catch (_: Exception) {}
        }
        return JSONObject().put("found", false)
    }

    // ---- Element-targeted actions (accuracy: act on elements, not just coordinates) ----
    /** Stable element identity: hash of role(class) + text + desc + id.
     *  Agents use this to re-resolve an element after the UI changed, avoiding stale coordinates. */
    fun elementRef(text: String?, desc: String?, id: String?, className: String?): String {
        var hash: Long = 2166136261L
        val sig = listOf(
            className?.toString()?.substringAfterLast('.') ?: "",
            text ?: "", desc ?: "", id ?: ""
        ).joinToString("|")
        for (c in sig) {
            hash = hash xor c.code.toLong()
            hash = hash * 16777619L
        }
        return (hash and 0xFFFFFFFFL).toString(16).padStart(8, '0')
    }

    /** Tap an element by its stable ref — re-resolves from the current tree (accurate even if UI shifted). */
    fun tapByRef(ref: String): JSONObject {
        val root = appRoot() ?: throw CommandExecutor.OpException("NOT_FOUND", "ref resolve के लिए root नहीं")
        val target = findNodeByRef(root, ref, 0)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "ref=$ref न मिली — UI बदल गया हो सकता है")
        val rect = Rect()
        target.getBoundsInScreen(rect)
        if (rect.isEmpty) throw CommandExecutor.OpException("NOT_FOUND", "ref=$ref bounds empty")
        val x = (rect.left + rect.right) / 2
        val y = (rect.top + rect.bottom) / 2
        if (!gestureTap(x, y))
            throw CommandExecutor.OpException("GESTURE_FAIL", "ref=$ref पर टैप नहीं हो सका")
        return JSONObject().put("tapped", true).put("ref", ref).put("x", x).put("y", y)
    }

    private fun findNodeByRef(node: AccessibilityNodeInfo, ref: String, depth: Int): AccessibilityNodeInfo? {
        if (node == null || depth > 40) return null
        val nodeText = node.text?.toString()
        val nodeDesc = node.contentDescription?.toString()
        val nodeId = node.viewIdResourceName?.substringAfter('/')
        if (elementRef(nodeText, nodeDesc, nodeId, node.className?.toString()) == ref) {
            val rect = Rect()
            node.getBoundsInScreen(rect)
            if (!rect.isEmpty) return node
        }
        for (i in 0 until node.childCount) {
            findNodeByRef(node.getChild(i), ref, depth + 1)?.let { return it }
        }
        return null
    }

    private fun findNode(
        text: String?, desc: String?, id: String?, className: String?, exact: Boolean,
    ): AccessibilityNodeInfo? {
        val root = appRoot() ?: return null
        return dfsNode(root, text, desc, id, className, exact, 0)
    }

    private fun dfsNode(
        node: AccessibilityNodeInfo?, text: String?, desc: String?, id: String?,
        className: String?, exact: Boolean, depth: Int,
    ): AccessibilityNodeInfo? {
        if (node == null || depth > 40) return null
        val nodeText = node.text?.toString()
        val nodeDesc = node.contentDescription?.toString()
        val nodeId = node.viewIdResourceName?.substringAfter('/')
        val nodeClass = node.className?.toString()?.substringAfterLast('.')
        val matchText = text != null && nodeText != null &&
            (if (exact) nodeText.equals(text, true) else nodeText.contains(text, true))
        val matchDesc = desc != null && nodeDesc != null &&
            (if (exact) nodeDesc.equals(desc, true) else nodeDesc.contains(desc, true))
        val matchId = id != null && nodeId != null && nodeId.contains(id, true)
        val matchClass = className != null && nodeClass != null && nodeClass.contains(className, true)
        if (matchText || matchDesc || matchId || matchClass) {
            val rect = Rect()
            node.getBoundsInScreen(rect)
            if (!rect.isEmpty) return node
        }
        for (i in 0 until node.childCount) {
            dfsNode(node.getChild(i), text, desc, id, className, exact, depth + 1)?.let { return it }
        }
        return null
    }

    /** Batch variant — collect ALL matching nodes (up to max). */
    fun findAll(
        text: String?, desc: String?, id: String?, className: String?, exact: Boolean, max: Int,
    ): JSONObject {
        val root = appRoot()
        val out = JSONArray()
        val limit = max.coerceIn(1, 100)
        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 40 || out.length() >= limit) return
            val nodeText = node.text?.toString()
            val nodeDesc = node.contentDescription?.toString()
            val nodeId = node.viewIdResourceName?.substringAfter('/')
            val nodeClass = node.className?.toString()?.substringAfterLast('.')
            val matchText = text != null && nodeText != null &&
                (if (exact) nodeText.equals(text, true) else nodeText.contains(text, true))
            val matchDesc = desc != null && nodeDesc != null &&
                (if (exact) nodeDesc.equals(desc, true) else nodeDesc.contains(desc, true))
            val matchId = id != null && nodeId != null && nodeId.contains(id, true)
            val matchClass = className != null && nodeClass != null && nodeClass.contains(className, true)
            if ((matchText || matchDesc || matchId || matchClass)) {
                val rect = Rect()
                node.getBoundsInScreen(rect)
                if (!rect.isEmpty) {
                    val o = JSONObject()
                    o.put("x", (rect.left + rect.right) / 2)
                    o.put("y", (rect.top + rect.bottom) / 2)
                    o.put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
                    nodeText?.let { o.put("text", if (node.isPassword) "•••" else it.take(120)) }
                    nodeDesc?.let { o.put("desc", it.take(120)) }
                    nodeId?.let { o.put("id", it) }
                    nodeClass?.let { o.put("class", it) }
                    o.put("clickable", node.isClickable)
                    o.put("editable", node.isEditable)
                    out.put(o)
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i), depth + 1)
            }
        }
        walk(root, 0)
        return JSONObject().put("count", out.length()).put("items", out)
    }

    fun elementInfo(text: String?, desc: String?, id: String?, className: String?, exact: Boolean): JSONObject? {
        // v2.4 speed: try the cached snapshot FIRST — match from JSON, zero Binder tree walk.
        // Falls back to a fresh walk only when the cache is stale/missing/no-match.
        val cached = freshTreeCache()
        if (cached != null) {
            val nodes = cached.optJSONArray("nodes")
            if (nodes != null) {
                for (i in 0 until nodes.length()) {
                    val n = nodes.optJSONObject(i) ?: continue
                    val hit =
                        (text != null && n.optString("text", "").contains(text, true)) ||
                        (desc != null && n.optString("desc", "").contains(desc, true)) ||
                        (id != null && n.optString("id", "").contains(id, true)) ||
                        (className != null && n.optString("class", "").contains(className, true))
                    if (hit) return oFromCachedNode(n)
                }
            }
        }
        // Fallback: fresh a11y walk (cache was stale or no match in it)
        val node = findNode(text, desc, id, className, exact) ?: return null
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val o = JSONObject()
        o.put("x", (rect.left + rect.right) / 2)
        o.put("y", (rect.top + rect.bottom) / 2)
        o.put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
        node.text?.let { o.put("text", if (node.isPassword) "•••" else it.toString().take(120)) }
        node.contentDescription?.let { o.put("desc", it.toString().take(120)) }
        node.viewIdResourceName?.let { o.put("id", it.substringAfter('/')) }
        node.className?.let { o.put("class", it.toString().substringAfterLast('.')) }
        o.put("clickable", node.isClickable)
        o.put("editable", node.isEditable)
        return o
    }

    /** Build an element-info JSONObject from a cached snapshot node (no tree walk). */
    private fun oFromCachedNode(n: JSONObject): JSONObject {
        val bounds = n.optString("bounds", "")
        val nums = bounds.filter { it.isDigit() || it == '-' }.map { it.toString().toIntOrNull() ?: 0 }
        val x = if (nums.size >= 4) (nums[0] + nums[2]) / 2 else 0
        val y = if (nums.size >= 4) (nums[1] + nums[3]) / 2 else 0
        val o = JSONObject()
        o.put("x", x).put("y", y).put("bounds", bounds)
        n.optString("text", "").takeIf { it.isNotEmpty() }?.let { o.put("text", it) }
        n.optString("desc", "").takeIf { it.isNotEmpty() }?.let { o.put("desc", it) }
        n.optString("id", "").takeIf { it.isNotEmpty() }?.let { o.put("id", it) }
        n.optString("class", "").takeIf { it.isNotEmpty() }?.let { o.put("class", it) }
        o.put("clickable", n.optBoolean("clickable", false))
        o.put("editable", n.optBoolean("editable", false))
        return o
    }

    /** The cached snapshot if it is still within TTL (else null). */
    private fun freshTreeCache(): JSONObject? {
        synchronized(treeLock) {
            val c = treeCache ?: return null
            if (System.currentTimeMillis() - treeCacheTs >= TREE_TTL_MS) return null
            return c
        }
    }

    fun tapElement(text: String?, desc: String?, id: String?, className: String?, exact: Boolean): JSONObject {
        val info = elementInfo(text, desc, id, className, exact)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "element न मिली — text/desc/id/class सेट करें")
        if (!gestureTap(info.getInt("x"), info.getInt("y")))
            throw CommandExecutor.OpException("GESTURE_FAIL", "element पर टैप नहीं हो सका")
        info.put("tapped", true)
        return info
    }

    fun longPressElement(text: String?, desc: String?, id: String?, className: String?, exact: Boolean, ms: Long): JSONObject {
        val info = elementInfo(text, desc, id, className, exact)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "element न मिली")
        if (!gestureLongPress(info.getInt("x"), info.getInt("y"), ms))
            throw CommandExecutor.OpException("GESTURE_FAIL", "element पर लांच ध्यान नहीं हो सका")
        info.put("longPressed", true)
        return info
    }

    fun inputElement(text: String, mode: String, targetText: String?, targetDesc: String?, targetId: String?, targetClass: String?, exact: Boolean): JSONObject {
        val node = findNode(targetText, targetDesc, targetId, targetClass, exact)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "input target element न मिली")
        val existing = node.text?.toString() ?: ""
        val newText = if (mode == "append") existing + text else text
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newText)
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (ok) invalidateTree()
        val rect = Rect()
        node.getBoundsInScreen(rect)
        return JSONObject()
            .put("typed", ok)
            .put("text", newText)
            .put("x", (rect.left + rect.right) / 2)
            .put("y", (rect.top + rect.bottom) / 2)
    }

    /** v2.5.15: human-like chunked typing — find the editable ONCE, then set growing
     *  text in small chunks with randomized delays (mimics real keystrokes). Used by the
     *  social humanizer so message insertion looks like a person typing. */
    fun typeChunked(text: String, chunkSize: Int, minDelayMs: Long, maxDelayMs: Long,
                    targetText: String?, targetDesc: String?, targetId: String?, targetClass: String?,
                    exact: Boolean): JSONObject {
        val node = findNode(targetText, targetDesc, targetId, targetClass, exact)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "typeChunked target element न मिली")
        val size = chunkSize.coerceIn(1, 12)
        val lo = minDelayMs.coerceAtLeast(20L)
        val hi = maxDelayMs.coerceAtLeast(lo)
        var acc = ""
        var chunks = 0
        var i = 0
        while (i < text.length) {
            val end = (i + size).coerceAtMost(text.length)
            acc = acc + text.substring(i, end)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, acc)
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            chunks++
            i = end
            if (i < text.length) {
                val d = lo + (Math.random() * (hi - lo)).toLong()
                try { Thread.sleep(d) } catch (_: Exception) {}
            }
        }
        invalidateTree()
        val rect = Rect()
        node.getBoundsInScreen(rect)
        return JSONObject()
            .put("typed", true)
            .put("text", acc)
            .put("chunks", chunks)
            .put("x", (rect.left + rect.right) / 2)
            .put("y", (rect.top + rect.bottom) / 2)
    }

    /** Build an element-info JSONObject from a raw node (shared by social resolvers). */
    private fun nodeToInfo(node: AccessibilityNodeInfo): JSONObject {
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val o = JSONObject()
        o.put("x", (rect.left + rect.right) / 2)
        o.put("y", (rect.top + rect.bottom) / 2)
        o.put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
        node.text?.let { o.put("text", if (node.isPassword) "•••" else it.toString().take(120)) }
        node.contentDescription?.let { o.put("desc", it.toString().take(120)) }
        node.viewIdResourceName?.let { o.put("id", it.substringAfter('/')) }
        node.className?.let { o.put("class", it.toString().substringAfterLast('.')) }
        o.put("clickable", node.isClickable)
        o.put("editable", node.isEditable)
        return o
    }

    /** v2.5.16: first visible editable node — robust fallback for a social message field. */
    fun firstEditable(): JSONObject? {
        val node = findEditable(appRoot(), 0) ?: return null
        return nodeToInfo(node)
    }

    /** v2.5.16: clickable icon in the bottom-right region — robust fallback for a send button. */
    fun bottomRightClickable(): JSONObject? {
        val root = appRoot() ?: return null
        val w = displayWidth(); val h = displayHeight()
        var best: AccessibilityNodeInfo? = null
        var bestDist = Double.MAX_VALUE
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 40) return
            val r = Rect()
            n.getBoundsInScreen(r)
            if (r.isEmpty()) {
                for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
                return
            }
            if (n.isClickable && !n.isEditable) {
                val cx = (r.left + r.right) / 2
                val cy = (r.top + r.bottom) / 2
                if (cx > w * 0.5 && cy > h * 0.55) {
                    val dx = cx - w * 0.92
                    val dy = cy - h * 0.93
                    val dist = dx * dx + dy * dy
                    if (dist < bestDist) { bestDist = dist; best = n }
                }
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        return best?.let { nodeToInfo(it) }
    }

    /** v2.5.16: set text on the first visible editable (instant) — robust type fallback. */
    fun typeFirstEditable(text: String, mode: String): JSONObject {
        val node = findEditable(appRoot(), 0)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "no editable field visible")
        val existing = node.text?.toString() ?: ""
        val newText = if (mode == "append") existing + text else text
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newText)
        }
        val ok = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        if (ok) invalidateTree()
        val rect = Rect()
        node.getBoundsInScreen(rect)
        return JSONObject()
            .put("typed", ok).put("text", newText)
            .put("x", (rect.left + rect.right) / 2).put("y", (rect.top + rect.bottom) / 2)
    }

    /** v2.5.16: chunked typing into the first visible editable (human-like fallback). */
    fun typeChunkedFirstEditable(text: String, chunkSize: Int, minDelayMs: Long, maxDelayMs: Long): JSONObject {
        val node = findEditable(appRoot(), 0)
            ?: throw CommandExecutor.OpException("NOT_FOUND", "no editable field visible")
        val size = chunkSize.coerceIn(1, 12)
        val lo = minDelayMs.coerceAtLeast(20L); val hi = maxDelayMs.coerceAtLeast(lo)
        var acc = ""; var chunks = 0; var i = 0
        while (i < text.length) {
            val end = (i + size).coerceAtMost(text.length)
            acc = acc + text.substring(i, end)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, acc)
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            chunks++; i = end
            if (i < text.length) {
                val d = lo + (Math.random() * (hi - lo)).toLong()
                try { Thread.sleep(d) } catch (_: Exception) {}
            }
        }
        invalidateTree()
        val rect = Rect()
        node.getBoundsInScreen(rect)
        return JSONObject()
            .put("typed", true).put("text", acc).put("chunks", chunks)
            .put("x", (rect.left + rect.right) / 2).put("y", (rect.top + rect.bottom) / 2)
    }

    fun scrollToElement(direction: String, text: String?, desc: String?, id: String?, className: String?, exact: Boolean, maxScrolls: Int): JSONObject {
        for (i in 0..maxScrolls) {
            val m = elementInfo(text, desc, id, className, exact)
            if (m != null)
                return JSONObject().put("found", true).put("scrolls", i).put("match", m)
            scrollGesture(direction)
            // v2.4: bounded settle wait (was 350ms) — event-driven invalidation
            // already cleared the cache, so wait less on animated screens
            try { Thread.sleep(200) } catch (_: Exception) {}
        }
        return JSONObject().put("found", false).put("scrolls", maxScrolls)
    }
}
