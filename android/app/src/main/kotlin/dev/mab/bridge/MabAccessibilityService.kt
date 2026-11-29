package dev.mab.bridge

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.util.DisplayMetrics
import android.util.Pair
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class MabAccessibilityService : AccessibilityService() {

    @Volatile
    private var lastPackage: String? = null

    override fun onServiceConnected() {
        A11y.service = this
        super.onServiceConnected()
    }

    override fun onUnbind(intent: Intent): Boolean {
        if (A11y.service === this) A11y.service = null
        return super.onUnbind(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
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

    fun displayWidth(): Int = windowMetrics().first
    fun displayHeight(): Int = windowMetrics().second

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

    fun gestureDoubleTap(x: Int, y: Int): Boolean {
        if (!gestureTap(x, y)) return false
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

    /** सक्रॉल-जेست (बDefaults: केंद्र, 35% travel) — direction: up|down|left|right */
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
            null
        )
        return latch.await(9, TimeUnit.SECONDS) && ok.get()
    }

    fun globalBack(): Boolean = performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
    fun globalHome(): Boolean = performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
    fun globalLock(): Boolean = performGlobalAction(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN)

    /**
     * FIX (v1.1.2): previously the op always appended newText to the existing
     * field text (`existing + text`). Now `mode` controls behaviour:
     *  - "replace" (default): sets the field to exactly `text`
     *  - "append": appends `text` to the existing field text
     */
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
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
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
        val root = appRoot()
        val obj = JSONObject().apply {
            put("width", displayWidth())
            put("height", displayHeight())
            put("foreground", lastPackage ?: root?.packageName?.toString() ?: "")
        }
        val arr = JSONArray()
        if (root != null) dfs(root, arr, maxNodes.coerceIn(10, 500), 0)
        obj.put("nodes", arr)
        obj.put("truncated", arr.length() >= maxNodes)
        return obj
    }

    private fun dfs(node: AccessibilityNodeInfo, arr: JSONArray, max: Int, depth: Int) {
        if (arr.length() >= max || depth > 40) return
        val rect = Rect()
        node.getBoundsInScreen(rect)
        if (!rect.isEmpty) {
            val o = JSONObject().apply {
                put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
                node.text?.let {
                    put("text", if (node.isPassword) "•••" else it.toString().take(120))
                }
                node.contentDescription?.let { put("desc", it.toString().take(120)) }
                node.viewIdResourceName?.let { put("id", it.substringAfter('/')) }
                node.className?.let { put("class", it.toString().substringAfterLast('.')) }
                if (node.isClickable) put("clickable", true)
                if (node.isEditable) put("editable", true)
                if (node.isFocused) put("focused", true)
                if (node.isScrollable) put("scrollable", true)
                if (node.isSelected) put("selected", true)
                if (node.isPassword) put("password", true)
            }
            arr.put(o)
        }
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { dfs(it, arr, max, depth + 1) }
        }
    }

    /**
     * UI tree में text/desc/id से तत्व ढूँढता है — match के bounds + خصائص देता है।
     * read-only; अगला टैप इन bounds से सुरक्षित किया जा सकता है।
     */
    fun find(text: String?, desc: String?, id: String?, maxResults: Int): JSONObject {
        val root = appRoot()
        val arr = JSONArray()
        if (root != null) dfsFind(root, arr, text, desc, id, maxResults, 0)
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
                put("clickable", node.isClickable)
                put("editable", node.isEditable)
                put("focused", node.isFocused)
            })
        }
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { dfsFind(it, arr, text, desc, id, max, depth + 1) }
        }
    }

    /** दिशा में स्क्रॉल करते हुए text/desc ढूँढता है — found:true + scrolls देता है। */
    fun scrollToText(direction: String, text: String?, desc: String?, maxScrolls: Int): JSONObject {
        for (i in 0..maxScrolls) {
            val m = find(text, desc, null, 1)
            if (m.optInt("count", 0) > 0)
                return JSONObject().put("found", true).put("scrolls", i)
                    .put("match", m.optJSONArray("matches").optJSONObject(0))
            scrollGesture(direction)
        }
        return JSONObject().put("found", false).put("scrolls", maxScrolls)
    }

    /** स्क्रीन पर text/desc appear होने तक प्रतीक्षा करता है (timeout तक)। */
    fun waitForText(text: String?, desc: String?, timeoutMs: Long, pollMs: Long): JSONObject {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val m = find(text, desc, null, 1)
            if (m.optInt("count", 0) > 0)
                return JSONObject().put("found", true)
                    .put("match", m.optJSONArray("matches").optJSONObject(0))
            try { Thread.sleep(pollMs.coerceIn(100L, 2000L)) } catch (_: Exception) {}
        }
        return JSONObject().put("found", false)
    }
}
