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
import android.util.Base64
import android.util.DisplayMetrics
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

object ScreenCapture {
    @Volatile
    private var projection: MediaProjection? = null
    @Volatile
    private var reader: ImageReader? = null
    @Volatile
    private var display: VirtualDisplay? = null
    @Volatile
    private var width = 0
    @Volatile
    private var height = 0
    @Volatile
    private var lastError: String = ""

    fun getLastError(): String = lastError
    fun setLastError(e: String) { lastError = e }

    fun onGrant(resultCode: Int, data: Intent, ctx: Context): Boolean {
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
                        ScreenCapture.stop()
                        Status.post(ctx.getString(R.string.status_capture_stopped))
                    }
                },
                Handler(Looper.getMainLooper())
            )
            true
        } catch (e: Exception) {
            lastError = "${e.javaClass.simpleName}: ${e.message ?: "unknown"}"
            Status.post("getMediaProjection त्रुटि: $lastError")
            false
        }
    }

    fun grab(maxWidth: Int, quality: Int): JSONObject? {
        val svc = NodeBridgeService.getInstance() ?: return null
        val proj = projection ?: return null
        val dm = svc.resources.displayMetrics
        val w = dm.widthPixels
        val h = dm.heightPixels
        for (attempt in 0..1) {
            if (reader == null || display == null || width != w || height != h) {
                if (!rebuild(proj, w, h, dm.densityDpi)) return null
            }
            val r = reader ?: return null
            val image = try {
                r.acquireLatestImage()
            } catch (_: Exception) {
                null
            }
            val img = image ?: run {
                try { Thread.sleep(160) } catch (_: Exception) {}
                try { r.acquireLatestImage() } catch (_: Exception) { null }
            }
            if (img != null) {
                val out = jpegFromImage(img, maxWidth, quality)
                try { img.close() } catch (_: Exception) {}
                return out
            }
            if (attempt == 0) {
                try { rebuild(proj, w, h, dm.densityDpi) } catch (_: Exception) {}
            }
        }
        return null
    }

    private fun jpegFromImage(image: Image, maxWidth: Int, quality: Int): JSONObject {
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
        val scale = if (w > maxWidth) maxWidth / w.toFloat() else 1.0f
        val scaled = if (scale < 1.0f)
            Bitmap.createScaledBitmap(bmp, (w * scale).toInt(), (h * scale).toInt(), true)
        else bmp
        val baos = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(10, 90), baos)
        val json = JSONObject()
            .put("width", scaled.width)
            .put("height", scaled.height)
            .put("format", "jpeg")
            .put("base64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
        if (scaled != bmp) scaled.recycle()
        bmp.recycle()
        return json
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
                Handler(Looper.getMainLooper())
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
            try { display?.release() } catch (_: Exception) {}
            try { reader?.close() } catch (_: Exception) {}
            try { projection?.stop() } catch (_: Exception) {}
            display = null
            reader = null
            projection = null
        }
    }
}
