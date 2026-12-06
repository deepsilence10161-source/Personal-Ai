package dev.mab.bridge

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Base64
import android.util.DisplayMetrics
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Persistent MediaProjection capture with an in-memory latest-frame cache.
 *
 * Speed design: the background capture loop continuously encodes the screen into a
 * small JPEG JSON and keeps only the latest one. `grab()` / `latestJson()` then
 * return the cached frame instantly — zero capture/encode latency on the op path.
 * Falls back to one-shot ImageReader acquisition, then to a11y (slow) at the caller.
 */
object ScreenCapture {
    @Volatile private var projection: MediaProjection? = null
    @Volatile private var reader: ImageReader? = null
    @Volatile private var display: VirtualDisplay? = null
    @Volatile private var width = 0
    @Volatile private var height = 0
    @Volatile private var lastError: String = ""
    @Volatile private var active = false

    @Volatile private var latestJson: JSONObject? = null
    @Volatile private var latestTs = 0L
    @Volatile private var captureThread: Thread? = null

    // v2.5.17: keep-screen-on while capture is active — a partial WakeLock
    // (SCREEN_BRIGHT) so the screen never dims/locks mid-capture (smoother frames,
    // no re-acquire after the user looks away). Released in stop().
    @Volatile private var wakeLock: PowerManager.WakeLock? = null

    private val mainHandler = Handler(Looper.getMainLooper())

    fun getLastError(): String = lastError
    fun setLastError(e: String) { lastError = e }
    fun isActive(): Boolean = active

    /** Start a persistent capture session (called by MediaProjectionService). */
    fun startPersistent(ctx: Context, resultCode: Int, data: Intent): Boolean {
        stop()
        lastError = ""
        val mgr = ctx.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
            ?: run {
                lastError = "MediaProjectionManager उपलब्ध नहीं"
                return false
            }
        return try {
            val proj = mgr.getMediaProjection(resultCode, data)
            projection = proj
            proj.registerCallback(
                object : MediaProjection.Callback() {
                    override fun onStop() {
                        // Session ended (revoked/screen-off) — stop loop; caller falls back to a11y
                        active = false
                        Status.post(ctx.getString(R.string.status_capture_stopped))
                    }
                },
                mainHandler
            )
            val svc = NodeBridgeService.getInstance()
            val dm: DisplayMetrics = svc?.resources?.displayMetrics
                ?: ctx.resources.displayMetrics
            if (!rebuild(proj, dm.widthPixels, dm.heightPixels, dm.densityDpi)) {
                lastError = "VirtualDisplay creation failed"
                return false
            }
            active = true
            // v2.5.17: hold a keep-screen-on WakeLock for the capture session
            try {
                val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                pm?.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK, "mab:capture")?.let {
                    it.setReferenceCounted(false)
                    it.acquire(12 * 60 * 60 * 1000L) // 12h cap; released on stop()
                    wakeLock = it
                }
            } catch (_: Exception) {}
            startLoop()
            true
        } catch (e: Exception) {
            lastError = "${e.javaClass.simpleName}: ${e.message ?: "unknown"}"
            Status.post("MediaProjection त्रुटि: $lastError")
            false
        }
    }

    /** Legacy one-shot grant path (MainActivity compat) — converts to persistent session. */
    fun onGrant(resultCode: Int, data: Intent, ctx: Context): Boolean =
        startPersistent(ctx, resultCode, data)

    private fun startLoop() {
        synchronized(this) {
            if (captureThread?.isAlive == true) return
            val t = Thread {
                while (active) {
                    try {
                        val proj = projection ?: break
                        val svc = NodeBridgeService.getInstance() ?: continue
                        val dm: DisplayMetrics = svc.resources.displayMetrics
                        val w = dm.widthPixels
                        val h = dm.heightPixels
                        if (w > 0 && h > 0 && (w != width || h != height)) {
                            rebuild(proj, w, h, dm.densityDpi)
                        }
                        val r = reader ?: continue
                        val img = try { r.acquireLatestImage() } catch (_: Exception) { null }
                        if (img != null) {
                            try {
                                val out = jpegFromImage(img, 720, 55)
                                synchronized(this) {
                                    latestJson = out
                                    latestTs = System.currentTimeMillis()
                                }
                            } catch (_: Exception) {
                            } finally {
                                try { img.close() } catch (_: Exception) {}
                            }
                        }
                        try { Thread.sleep(150) } catch (_: Exception) {}
                    } catch (_: Exception) {
                        try { Thread.sleep(200) } catch (_: Exception) {}
                    }
                }
            }
            t.isDaemon = true
            captureThread = t
            t.start()
        }
    }

    /** Instant path: return the cached frame if it is fresh (< 1500ms old). */
    fun latestJson(maxAgeMs: Long = 1500): JSONObject? {
        val j = latestJson ?: return null
        if (System.currentTimeMillis() - latestTs > maxAgeMs) return null
        return j
    }

    fun grab(maxWidth: Int, quality: Int, fresh: Boolean = false): JSONObject? {
        // 1) Instant: cached frame (fresh=true skips it — used by post-gesture
        //    speculative push where the PRE-tap cached frame would be stale)
        if (!fresh) latestJson()?.let { return it }
        // 2) One-shot fresh acquisition
        val proj = projection ?: return null
        val svc = NodeBridgeService.getInstance()
        val dm = svc?.resources?.displayMetrics ?: return null
        val w = dm.widthPixels
        val h = dm.heightPixels
        if (reader == null || display == null || width != w || height != h) {
            if (!rebuild(proj, w, h, dm.densityDpi)) return null
        }
        val r = reader ?: return null
        val image = try { r.acquireLatestImage() } catch (_: Exception) { null }
        if (image == null) return null
        return try {
            val out = jpegFromImage(image, maxWidth, quality)
            synchronized(this) {
                latestJson = out
                latestTs = System.currentTimeMillis()
            }
            out
        } catch (_: Exception) {
            null
        } finally {
            try { image.close() } catch (_: Exception) {}
        }
    }

    private fun jpegFromImage(image: Image, maxWidth: Int, quality: Int, crop: IntArray? = null): JSONObject {
        val plane = image.planes[0]
        val buffer = plane.buffer
        val rowStride = plane.rowStride
        val w = image.width
        val h = image.height
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        if (rowStride == w * 4) {
            buffer.rewind()
            bmp.copyPixelsFromBuffer(buffer)
        } else {
            val pixels = IntArray(w * h)
            for (y in 0 until h) {
                buffer.position(y * rowStride)
                for (x in 0 until w) {
                    val b = buffer.get().toInt() and 0xff
                    val g = buffer.get().toInt() and 0xff
                    val rr = buffer.get().toInt() and 0xff
                    buffer.get()
                    pixels[y * w + x] = (rr shl 16) or (-0x1000000) or (g shl 8) or b
                }
            }
            bmp.setPixels(pixels, 0, w, 0, 0, w, h)
        }
        var src = bmp
        var srcW = w; var srcH = h
        if (crop != null && crop.size == 4) {
            val cl = crop[0].coerceIn(0, w); val ct = crop[1].coerceIn(0, h)
            val cr = crop[2].coerceIn(0, w); val cb = crop[3].coerceIn(0, h)
            val cw = (cr - cl).coerceAtLeast(1); val ch = (cb - ct).coerceAtLeast(1)
            src = Bitmap.createBitmap(bmp, cl, ct, cw, ch)
            srcW = cw; srcH = ch
            bmp.recycle()
        }
        val scale = if (srcW > maxWidth) maxWidth / srcW.toFloat() else 1.0f
        val scaled = if (scale < 1.0f)
            Bitmap.createScaledBitmap(src, (srcW * scale).toInt(), (srcH * scale).toInt(), true)
        else src
        val baos = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(10, 90), baos)
        val json = JSONObject()
            .put("width", scaled.width)
            .put("height", scaled.height)
            .put("format", "jpeg")
            .put("base64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
        if (scaled != src) scaled.recycle()
        if (src != bmp) src.recycle()
        return json
    }

    /** v2.5: capture a cropped region (element bounds) as JPEG — focused agent vision on a specific UI area. */
    fun grabCrop(maxWidth: Int, quality: Int, left: Int, top: Int, right: Int, bottom: Int): JSONObject? {
        latestJson()?.let { return it }
        val proj = projection ?: return null
        val svc = NodeBridgeService.getInstance()
        val dm = svc?.resources?.displayMetrics ?: return null
        val w = dm.widthPixels; val h = dm.heightPixels
        if (reader == null || display == null || width != w || height != h) {
            if (!rebuild(proj, w, h, dm.densityDpi)) return null
        }
        val r = reader ?: return null
        val image = try { r.acquireLatestImage() } catch (_: Exception) { null }
        if (image == null) return null
        return try {
            jpegFromImage(image, maxWidth, quality, intArrayOf(left, top, right, bottom))
        } catch (_: Exception) {
            null
        } finally {
            try { image.close() } catch (_: Exception) {}
        }
    }

    private fun rebuild(proj: MediaProjection, w: Int, h: Int, dpi: Int): Boolean {
        try { display?.release() } catch (_: Exception) {}
        try { reader?.close() } catch (_: Exception) {}
        display = null
        reader = null
        width = w
        height = h
        return try {
            val r = ImageReader.newInstance(w, h, 1, 2)
            reader = r
            val d = proj.createVirtualDisplay(
                "mab-capture", w, h, dpi, 16, r.surface, null,
                mainHandler
            )
            display = d
            if (d == null) Status.post("VirtualDisplay: null (FGS mediaProjection-type जाँचें)")
            d != null
        } catch (e: Exception) {
            Status.post("VirtualDisplay त्रुटि: ${e.javaClass.simpleName}: ${e.message}")
            false
        }
    }

    fun stop() {
        synchronized(this) {
            active = false
            // v2.5.17: release the keep-screen-on WakeLock
            try { wakeLock?.let { if (it.isHeld) it.release() } } catch (_: Exception) {}
            wakeLock = null
            try { captureThread?.interrupt() } catch (_: Exception) {}
            captureThread = null
            try { display?.release() } catch (_: Exception) {}
            try { reader?.close() } catch (_: Exception) {}
            try { projection?.stop() } catch (_: Exception) {}
            display = null
            reader = null
            projection = null
            latestJson = null
            latestTs = 0
        }
    }
}
