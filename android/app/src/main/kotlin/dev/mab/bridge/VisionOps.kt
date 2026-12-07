package dev.mab.bridge

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import kotlin.random.Random

/**
 * v2.5.28 — Device-side vision command layer (MAB-HANDOFF P0-1 / P1-2 / P1-3).
 *
 * Pure-Kotlin coarse-to-fine TM_CCOEFF_NORMED template matching (no OpenCV dep),
 * ported from the measured ffvision.py reference:
 *  - (a) flat-crop rejection: stddev < 18 OR edge-pixels < 25 → refuse template
 *  - (b) analytic scale from ref_w/ref_h (anisotropic allowed) + ±5% fine band,
 *        coarse pyramid only as fallback — never a blind scale pyramid
 *  - (c) gaussian k=3 blur on BOTH frame and template before correlating
 *  - (d) anchor proposal: cheap stddev+edge prefilter → uniqueness test on the
 *        survivors only (neighborhood-masked second-best), at reduced resolution
 *
 * Timing target: find-image 0.3–0.6 s on-device (capture + match, one RTT from hub).
 */
object VisionOps {

    const val DEFAULT_MIN = 0.88f

    /** Host bridge — capture + tap are provided by CommandExecutor. */
    interface Host {
        fun capture(maxWidth: Int, fresh: Boolean): Bitmap?
        fun tap(x: Int, y: Int): Boolean
    }

    internal class Tpl(val bmp: Bitmap, val refW: Int, val refH: Int, val name: String?)

    // ------------------------------------------------------------------
    // Gray + blur + downscale (handoff bug (c): blur both sides, k=3)
    // ------------------------------------------------------------------
    internal class Gray(val w: Int, val h: Int, val px: IntArray)

    private fun toGray(src: Bitmap): Gray {
        val w = src.width
        val h = src.height
        val pix = IntArray(w * h)
        src.getPixels(pix, 0, w, 0, 0, w, h)
        val g = IntArray(w * h)
        for (i in pix.indices) {
            val p = pix[i]
            g[i] = ((p shr 16 and 255) * 299 + (p shr 8 and 255) * 587 + (p and 255) * 114) shr 10
        }
        return Gray(w, h, g)
    }

    private fun blur3(g: Gray): Gray {
        val w = g.w
        val h = g.h
        val tmp = IntArray(w * h)
        val out = IntArray(w * h)
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                val l = g.px[row + (if (x > 0) x - 1 else x)]
                val c = g.px[row + x]
                val r = g.px[row + (if (x < w - 1) x + 1 else x)]
                tmp[row + x] = (l + 2 * c + r) shr 2
            }
        }
        for (y in 0 until h) {
            val y0 = if (y > 0) y - 1 else y
            val y1 = if (y < h - 1) y + 1 else y
            for (x in 0 until w) {
                val t = tmp[y0 * w + x]
                val c = tmp[y * w + x]
                val b = tmp[y1 * w + x]
                out[y * w + x] = (t + 2 * c + b) shr 2
            }
        }
        return Gray(w, h, out)
    }

    private fun down2(g: Gray): Gray {
        val nw = g.w / 2
        val nh = g.h / 2
        if (nw < 4 || nh < 4) return g
        val out = IntArray(nw * nh)
        for (y in 0 until nh) {
            for (x in 0 until nw) {
                val i = (y * 2) * g.w + x * 2
                out[y * nw + x] = (g.px[i] + g.px[i + 1] + g.px[i + g.w] + g.px[i + g.w + 1]) shr 2
            }
        }
        return Gray(nw, nh, out)
    }

    /** Handoff bug (a) guard — registration-time rejection of flat/uniform crops. */
    internal fun qualityStats(bmp: Bitmap): Pair<Double, Int> {
        val g = toGray(bmp)
        val n = g.w * g.h
        if (n < 16) return Pair(0.0, 0)
        var sum = 0.0
        var sum2 = 0.0
        for (v in g.px) {
            sum += v
            sum2 += v.toDouble() * v
        }
        val mean = sum / n
        val variance = sum2 / n - mean * mean
        val stddev = sqrt(max(0.0, variance))
        var edges = 0
        for (y in 1 until g.h - 1) {
            for (x in 1 until g.w - 1) {
                val i = y * g.w + x
                val gx = abs(g.px[i + 1] - g.px[i - 1])
                val gy = abs(g.px[i + g.w] - g.px[i - g.w])
                if (gx + gy > 60) edges++
            }
        }
        return Pair(stddev, edges)
    }

    // ------------------------------------------------------------------
    // Core matcher: TM_CCOEFF_NORMED via integral images + direct Σt'·w
    // ------------------------------------------------------------------
    internal class MatchRes(var score: Float = -1f, var x: Int = 0, var y: Int = 0, var tw: Int = 0, var th: Int = 0)

    private fun matchOnGray(
        frame: Gray, tpl: IntArray, tw: Int, th: Int,
        x0: Int, y0: Int, x1: Int, y1: Int,
        stride: Int = 1,
        exclCx: Int = Int.MIN_VALUE, exclCy: Int = 0, exclR: Int = 0,
    ): MatchRes {
        val res = MatchRes(tw = tw, th = th)
        if (tw < 4 || th < 4 || tw > frame.w || th > frame.h) return res
        val n = tw * th
        var tsum = 0
        for (v in tpl) tsum += v
        val tmean = tsum.toDouble() / n
        val tc = FloatArray(n) { i -> (tpl[i] - tmean).toFloat() }
        var tss = 0.0
        for (v in tc) tss += v.toDouble() * v
        if (tss < 1e-6) return res

        val fw = frame.w
        val fh = frame.h
        val iw = fw + 1
        val ii1 = LongArray(iw * (fh + 1))
        val ii2 = LongArray(iw * (fh + 1))
        for (y in 0 until fh) {
            val fy = (y + 1) * iw
            val py = y * iw
            var rs = 0L
            var rs2 = 0L
            val rowBase = y * fw
            for (x in 0 until fw) {
                val v = frame.px[rowBase + x]
                rs += v
                rs2 += v.toLong() * v
                ii1[fy + x + 1] = ii1[py + x + 1] + rs
                ii2[fy + x + 1] = ii2[py + x + 1] + rs2
            }
        }
        fun wsum(ii: LongArray, x: Int, y: Int): Long =
            ii[(y + th) * iw + (x + tw)] - ii[y * iw + (x + tw)] - ii[(y + th) * iw + x] + ii[y * iw + x]

        val xMax = min(x1, fw - tw)
        val yMax = min(y1, fh - th)
        var xStart = max(0, x0)
        var y = max(0, y0)
        val hasExcl = exclR > 0 && exclCx != Int.MIN_VALUE
        while (y <= yMax) {
            var x = xStart
            while (x <= xMax) {
                var skip = false
                if (hasExcl) {
                    val dx = x + tw / 2 - exclCx
                    val dy = y + th / 2 - exclCy
                    if (dx * dx + dy * dy < exclR * exclR) skip = true
                }
                if (!skip) {
                    val s = wsum(ii1, x, y)
                    val s2 = wsum(ii2, x, y)
                    val varw = s2 - s * s / n
                    if (varw > 0) {
                        var num = 0.0
                        for (ty in 0 until th) {
                            val frow = (y + ty) * fw + x
                            val trow = ty * tw
                            var xi = 0
                            while (xi < tw) {
                                num += tc[trow + xi] * frame.px[frow + xi]
                                xi++
                            }
                        }
                        val score = (num / sqrt(tss * varw)).toFloat()
                        if (score > res.score) {
                            res.score = score
                            res.x = x
                            res.y = y
                        }
                    }
                }
                x += stride
            }
            y += stride
        }
        return res
    }

    // ------------------------------------------------------------------
    // Template store (device files: templates/<name>.png + .json meta)
    // ------------------------------------------------------------------
    private fun tplDir(ctx: Context): File = File(ctx.filesDir, "templates").apply { mkdirs() }

    fun saveTemplate(ctx: Context, name: String, bmp: Bitmap, extra: JSONObject? = JSONObject()): JSONObject {
        val (stddev, edges) = qualityStats(bmp)
        if (stddev < 18.0 || edges < 25) {
            return JSONObject()
                .put("ok", false)
                .put("error", "TEMPLATE_FLAT — stddev=${"%.1f".format(stddev)} edges=$edges (flat crops match confidently at the WRONG coordinate — rejected)")
                .put("stddev", stddev).put("edges", edges)
        }
        try {
            val png = File(tplDir(ctx), "$name.png")
            png.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            val meta = JSONObject()
                .put("name", name)
                .put("ref_w", bmp.width).put("ref_h", bmp.height)
                .put("stddev", stddev).put("edges", edges)
                .put("created_at", System.currentTimeMillis())
            if (extra != null) {
                val keys = extra.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k !in setOf("ref_w", "ref_h")) meta.put(k, extra.opt(k))
                }
            }
            File(tplDir(ctx), "$name.json").writeText(meta.toString())
            return JSONObject().put("ok", true).put("name", name)
                .put("ref_w", bmp.width).put("ref_h", bmp.height)
                .put("stddev", stddev).put("edges", edges)
        } catch (e: Exception) {
            return JSONObject().put("ok", false).put("error", "save failed: ${e.message}")
        }
    }

    fun loadTemplate(ctx: Context, name: String): Tpl? {
        return try {
            val png = File(tplDir(ctx), "$name.png")
            if (!png.exists()) return null
            val bmp = BitmapFactory.decodeFile(png.absolutePath) ?: return null
            val meta = try { JSONObject(File(tplDir(ctx), "$name.json").readText()) } catch (_: Exception) { JSONObject() }
            Tpl(bmp, meta.optInt("ref_w", bmp.width), meta.optInt("ref_h", bmp.height), name)
        } catch (_: Exception) {
            null
        }
    }

    fun templateFromB64(b64: String): Tpl? {
        return try {
            val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            Tpl(bmp, bmp.width, bmp.height, null)
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveTpl(ctx: Context, args: JSONObject): Tpl? {
        val name = args.optString("template", "")
        if (name.isNotEmpty()) loadTemplate(ctx, name)?.let { return it }
        val b64 = args.optString("templateB64", "")
        if (b64.isNotEmpty()) return templateFromB64(b64)
        return null
    }

    private fun roiPx(roi: JSONArray?, fw: Int, fh: Int): IntArray {
        if (roi == null || roi.length() < 4) return intArrayOf(0, 0, fw, fh)
        val x0 = (roi.optDouble(0, 0.0) * fw).toInt().coerceIn(0, fw - 1)
        val y0 = (roi.optDouble(1, 0.0) * fh).toInt().coerceIn(0, fh - 1)
        val x1 = (roi.optDouble(2, 1.0) * fw).toInt().coerceIn(x0 + 1, fw)
        val y1 = (roi.optDouble(3, 1.0) * fh).toInt().coerceIn(y0 + 1, fh)
        return intArrayOf(x0, y0, x1, y1)
    }

    private fun scaledTpl(t: Tpl, sx: Double, sy: Double): Bitmap {
        val nw = max(4, (t.refW.let { t.bmp.width } * sx).toInt()) // scale relative to bitmap pixels
        val nh = max(4, (t.bmp.height * sy).toInt())
        if (nw == t.bmp.width && nh == t.bmp.height) return t.bmp
        return Bitmap.createScaledBitmap(t.bmp, nw, nh, true)
    }

    internal class FrameMatch(val score: Float, val x: Int, val y: Int, val tw: Int, val th: Int)

    /**
     * Match one template against a captured frame (blurred once by caller? we blur here).
     * Handoff (b): analytic scale from ref dims + ±5% band; coarse /2 then full-res refine;
     * coarse-pyramid fallback only when the band fails.
     */
    internal fun matchOnFrame(frameBmp: Bitmap, t: Tpl, roi: IntArray?, minScore: Float, scalesOverride: DoubleArray?): FrameMatch {
        val full = blur3(toGray(frameBmp))
        val fw = full.w
        val fh = full.h
        val r = roi ?: intArrayOf(0, 0, fw, fh)

        // template variants
        val variants = ArrayList<Pair<Bitmap, String>>()
        if (scalesOverride != null && scalesOverride.isNotEmpty()) {
            for (s in scalesOverride) {
                val nw = max(4, (t.bmp.width * s).toInt())
                val nh = max(4, (t.bmp.height * s).toInt())
                val b = if (nw != t.bmp.width || nh != t.bmp.height) Bitmap.createScaledBitmap(t.bmp, nw, nh, true) else t.bmp
                variants.add(Pair(b, "raw:$s"))
            }
        } else {
            // analytic: sx = live_w / ref_w, sy = live_h / ref_h (anisotropic allowed)
            val sx = fw.toDouble() / t.refW.toDouble()
            val sy = fh.toDouble() / t.refH.toDouble()
            val base = scaledTpl(t, sx, sy)
            for (b in listOf(0.95, 1.0, 1.05)) {
                val nw = max(4, (base.width * b).toInt())
                val nh = max(4, (base.height * b).toInt())
                val vb = if (nw != base.width || nh != base.height) Bitmap.createScaledBitmap(base, nw, nh, true) else base
                variants.add(Pair(vb, "band:$b"))
            }
        }

        var best = FrameMatch(-1f, 0, 0, 0, 0)

        // ---- Stage A: coarse /2, stride 2, single (expected) variant ----
        val coarseFrame = down2(full)
        val mainBmp = variants.getOrElse(1) { variants[0] }.first
        val mainGray = blur3(toGray(mainBmp))
        val cTw = mainGray.w / 2
        val cTh = mainGray.h / 2
        if (cTw >= 4 && cTh >= 4) {
            val cTpl = IntArray(cTw * cTh)
            for (y in 0 until cTh) for (x in 0 until cTw) cTpl[y * cTw + x] = mainGray.px[(y * 2) * mainGray.w + x * 2]
            val cx0 = r[0] / 2
            val cy0 = r[1] / 2
            val cx1 = r[2] / 2
            val cy1 = r[3] / 2
            val c = matchOnGray(coarseFrame, cTpl, cTw, cTh, cx0, cy0, cx1, cy1, stride = 2)
            if (c.score > -1f) {
                // ---- Stage B: full-res refine around coarse best, ±5% band, ±14px window ----
                val bx = c.x * 2
                val by = c.y * 2
                val rx0 = max(r[0], bx - 14)
                val ry0 = max(r[1], by - 14)
                val rx1 = min(r[2], bx + 14 + mainGray.w)
                val ry1 = min(r[3], by + 14 + mainGray.h)
                for ((vb, _) in variants) {
                    val g = if (vb === mainBmp) mainGray else blur3(toGray(vb))
                    val m = matchOnGray(full, flatten(g), g.w, g.h, rx0, ry0, rx1, ry1, stride = 1)
                    if (m.score > best.score) best = FrameMatch(m.score, m.x, m.y, m.tw, m.th)
                }
            }
        }

        // ---- Fallback: /4 pyramid if band failed badly ----
        if (best.score < minScore) {
            val q = down2(down2(full))
            val qg = down2(down2(mainGray))
            val qTw = qg.w
            val qTh = qg.h
            if (qTw >= 4 && qTh >= 4) {
                val qTpl = flatten(qg)
                val q = matchOnGray(q, qTpl, qTw, qTh, r[0] / 4, r[1] / 4, r[2] / 4, r[3] / 4, stride = 1)
                if (q.score > -1f) {
                    val bx = q.x * 4
                    val by = q.y * 4
                    for ((vb, _) in variants) {
                        val g = if (vb === mainBmp) mainGray else blur3(toGray(vb))
                        val rx0 = max(r[0], bx - 20)
                        val ry0 = max(r[1], by - 20)
                        val rx1 = min(r[2], bx + 20 + g.w)
                        val ry1 = min(r[3], by + 20 + g.h)
                        val m = matchOnGray(full, flatten(g), g.w, g.h, rx0, ry0, rx1, ry1, stride = 1)
                        if (m.score > best.score) best = FrameMatch(m.score, m.x, m.y, m.tw, m.th)
                    }
                }
            }
        }
        return best
    }

    private fun flatten(g: Gray): IntArray = g.px

    // ------------------------------------------------------------------
    // Ops
    // ------------------------------------------------------------------
    fun findImage(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val t0 = System.currentTimeMillis()
        val t = resolveTpl(ctx, args)
            ?: return JSONObject().put("found", false).put("error", "template न मिला (name या templateB64 दें)")
        val frame = host.capture(args.optInt("maxWidth", 4096), args.optBoolean("fresh", false))
            ?: return JSONObject().put("found", false).put("error", "capture unavailable")
        val roi = if (args.has("roi")) roiPx(args.optJSONArray("roi"), frame.width, frame.height) else null
        val minScore = args.optDouble("minScore", DEFAULT_MIN.toDouble()).toFloat()
        val scales = args.optJSONArray("scales")?.let { arr ->
            DoubleArray(arr.length()) { arr.optDouble(it, 1.0) }
        }
        val m = matchOnFrame(frame, t, roi, minScore, scales)
        val found = m.score >= minScore
        val out = JSONObject()
            .put("found", found)
            .put("x", m.x + m.tw / 2)
            .put("y", m.y + m.th / 2)
            .put("nx", if (frame.width > 0) (m.x + m.tw / 2).toDouble() / frame.width else 0.0)
            .put("ny", if (frame.height > 0) (m.y + m.th / 2).toDouble() / frame.height else 0.0)
            .put("score", Math.round(m.score * 1000.0) / 1000.0)
            .put("box", JSONArray().put(m.x).put(m.y).put(m.x + m.tw).put(m.y + m.th))
            .put("ms", System.currentTimeMillis() - t0)
        if (t.name != null) out.put("template", t.name)
        if (!found) out.put("note", "score < minScore ($minScore) — tap NAHI karo, template re-capture karein")
        return out
    }

    fun waitImage(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val t0 = System.currentTimeMillis()
        val timeout = args.optLong("timeoutMs", 10000L).coerceIn(500L, 60000L)
        val poll = args.optLong("pollMs", 250L).coerceIn(100L, 5000L)
        val deadline = t0 + timeout
        var last = JSONObject().put("found", false)
        var attempts = 0
        while (System.currentTimeMillis() < deadline) {
            attempts++
            val a2 = JSONObject(args.toString()).put("fresh", true)
            last = findImage(ctx, host, a2)
            if (last.optBoolean("found", false)) {
                last.put("waitedMs", System.currentTimeMillis() - t0)
                last.put("attempts", attempts)
                return last
            }
            try { Thread.sleep(poll) } catch (_: Exception) { break }
        }
        last.put("found", false)
        last.put("waitedMs", System.currentTimeMillis() - t0)
        last.put("attempts", attempts)
        last.put("timeout", true)
        return last
    }

    /** Never blind: throws NOT_FOUND when nothing matches (script flow stops safely). */
    fun tapImage(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val f = findImage(ctx, host, JSONObject(args.toString()).put("fresh", true))
        if (!f.optBoolean("found", false)) {
            throw CommandExecutor.OpException(
                "NOT_FOUND",
                "tap-image: template match nahi mila (score=${f.opt("score")}) — blind tap banned"
            )
        }
        // human-like jitter180–450 ms (handoff safety rule 3)
        try { Thread.sleep(Random.nextLong(180, 451)) } catch (_: Exception) {}
        val x = f.optInt("x")
        val y = f.optInt("y")
        val ok = host.tap(x, y)
        f.put("tapped", ok)
        f.put("jitterMs", "applied")
        if (!ok) throw CommandExecutor.OpException("INJECT_FAILED", "tap-image: gesture dispatch fail")
        return f
    }

    /** Assertion op: throws when not found so script onError/stop semantics work. */
    fun expectImage(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val f = findImage(ctx, host, args)
        if (!f.optBoolean("found", false)) {
            throw CommandExecutor.OpException(
                "NOT_FOUND",
                "expect-image: '${args.optString("template", args.optString("templateB64", "").take(16))}' screen par nahi mila (score=${f.opt("score")})"
            )
        }
        return f
    }

    // ---------------- P1-2: screen-state classifier ----------------
    fun classifyScreen(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val t0 = System.currentTimeMillis()
        val states = when {
            args.has("states") -> args.optJSONObject("states")
            args.optString("profile", "").isNotEmpty() -> {
                val f = File(File(ctx.filesDir, "states"), "${args.optString("profile")}.json")
                if (!f.exists()) return JSONObject().put("state", "unknown").put("unknown", true)
                    .put("error", "profile '${args.optString("profile")}' states file नहीं — पहले mab_set_states चलाएँ")
                try { JSONObject(f.readText()) } catch (_: Exception) { null }
            }
            else -> null
        } ?: return JSONObject().put("state", "unknown").put("unknown", true).put("error", "states या profile आवश्यक")

        val frame = host.capture(args.optInt("maxWidth", 4096), false)
            ?: return JSONObject().put("state", "unknown").put("unknown", true).put("error", "capture unavailable")
        val defaultMin = args.optDouble("minScore", DEFAULT_MIN.toDouble()).toFloat()

        var bestState = "unknown"
        var bestMatched = 0
        var bestNeed = 0
        var bestScoreSum = -1.0
        var bestHits = JSONObject()
        var anyAnchor = false

        val names = states.keys()
        while (names.hasNext()) {
            val sName = names.next()
            val st = states.optJSONObject(sName) ?: continue
            val anchors = st.optJSONArray("anchors") ?: continue
            val need = st.optInt("need", anchors.length())
            val hits = JSONObject()
            var matched = 0
            var scoreSum = 0.0
            for (i in 0 until anchors.length()) {
                val an = anchors.optJSONObject(i) ?: continue
                val aName = an.optString("template", "")
                val t = if (aName.isNotEmpty()) loadTemplate(ctx, aName) else an.optString("templateB64", "").takeIf { it.isNotEmpty() }?.let { templateFromB64(it) }
                if (t == null) { hits.put(if (aName.isNotEmpty()) aName else "anchor$i", "missing"); continue }
                anyAnchor = true
                val aMin = an.optDouble("minScore", defaultMin.toDouble()).toFloat()
                val roi = if (an.has("box")) roiPx(an.optJSONArray("box"), frame.width, frame.height) else null
                val m = matchOnFrame(frame, t, roi, aMin, null)
                val okHit = m.score >= aMin
                hits.put(if (aName.isNotEmpty()) aName else "anchor$i", Math.round(m.score * 1000.0) / 1000.0)
                if (okHit) { matched++; scoreSum += m.score }
            }
            if (matched >= need && matched > 0) {
                if (matched > bestMatched || (matched == bestMatched && scoreSum > bestScoreSum)) {
                    bestState = sName
                    bestMatched = matched
                    bestNeed = need
                    bestScoreSum = scoreSum
                    bestHits = hits
                }
            }
        }
        val unknown = bestState == "unknown"
        return JSONObject()
            .put("state", bestState)
            .put("score", if (bestMatched > 0) Math.round(bestScoreSum / bestMatched * 1000.0) / 1000.0 else 0.0)
            .put("matched", bestMatched)
            .put("need", bestNeed)
            .put("hits", bestHits)
            .put("unknown", unknown)
            .put("ms", System.currentTimeMillis() - t0)
            .put("note", if (!anyAnchor && unknown) "कोई template library नहीं — mab_capture_templates से बनाएँ" else "")
    }

    // ---------------- P1-3: anchor proposal + template capture ----------------
    fun proposeAnchors(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val t0 = System.currentTimeMillis()
        val top = args.optInt("top", 12).coerceIn(1, 30)
        val frame = host.capture(args.optInt("maxWidth", 4096), false)
            ?: return JSONObject().put("error", "capture unavailable")
        val full = toGray(frame)
        val roi = if (args.has("roi")) roiPx(args.optJSONArray("roi"), full.w, full.h) else intArrayOf(0, 0, full.w, full.h)
        val win = args.optInt("winPx", min(full.w, full.h) / 7).coerceIn(40, 220)
        val stride = max(8, win / 2)

        // Pass 1: stddev + edge-density prefilter (handoff bug (d): cheap first)
        data class Cand(val x: Int, val y: Int, val stddev: Double, val edges: Int, val quality: Double)
        val cands = ArrayList<Cand>()
        var y = roi[1]
        while (y + win <= roi[3]) {
            var x = roi[0]
            while (x + win <= roi[2]) {
                var sum = 0.0
                var sum2 = 0.0
                var edgeN = 0
                val n = win * win
                for (yy in y until y + win step 2) {
                    for (xx in x until x + win step 2) {
                        val v = full.px[yy * full.w + xx]
                        sum += v
                        sum2 += v.toDouble() * v
                        if (xx + 1 < full.w && yy + 1 < full.h) {
                            val gx = abs(full.px[yy * full.w + xx + 1] - v)
                            val gy = abs(full.px[(yy + 1) * full.w + xx] - v)
                            if (gx + gy > 60) edgeN++
                        }
                    }
                }
                val samples = ((win + 1) / 2) * ((win + 1) / 2)
                val mean = sum / samples
                val variance = sum2 / samples - mean * mean
                val stddev = sqrt(max(0.0, variance))
                val edges = edgeN * 4 // sampled at step2 → scale back approx
                if (stddev >= 18.0 && edges >= 25) {
                    val quality = min(1.0, stddev / 60.0) * 0.6 + min(1.0, edges / (win * win * 0.08)) * 0.4
                    cands.add(Cand(x, y, stddev, edges, quality))
                }
                x += stride
            }
            y += stride
        }
        cands.sortByDescending { it.quality }
        val survivors = cands.take(20)

        // Pass 2: uniqueness at /4 — second-best elsewhere (neighborhood masked)
        val qFrame = blur3(down2(down2(full)))
        data class Scored(val c: Cand, val uniq: Double, val score: Double)
        val scored = survivors.map { c ->
            val cx = c.x / 4
            val cy = c.y / 4
            val cw = max(4, win / 4)
            if (cx + cw >= qFrame.w || cy + cw >= qFrame.h) return@map Scored(c, 0.0, c.quality * 0.6)
            val tpl = IntArray(cw * cw)
            for (yy in 0 until cw) for (xx in 0 until cw) tpl[yy * cw + xx] = qFrame.px[(cy + yy) * qFrame.w + cx + xx]
            // exclusion radius = own window + margin → best match ANYWHERE else
            val m = matchOnGray(qFrame, tpl, cw, cw, 0, 0, qFrame.w - cw, qFrame.h - cw, stride = 1,
                exclCx = cx + cw / 2, exclCy = cy + cw / 2, exclR = (cw * 1.6).toInt())
            val sOther = if (m.score > -1f) m.score else 0f
            val uniq = (1.0 - sOther).coerceIn(0.0, 1.0)
            Scored(c, uniq, c.quality * 0.6 + uniq * 0.4)
        }
        val outList = scored.sortedByDescending { it.score }.take(top)
        val boxes = JSONArray()
        for (s in outList) {
            boxes.put(
                JSONObject()
                    .put("box", JSONArray().put(s.c.x).put(s.c.y).put(s.c.x + win).put(s.c.y + win))
                    .put("boxNorm", JSONArray()
                        .put(Math.round(s.c.x.toDouble() / full.w * 10000) / 10000.0)
                        .put(Math.round(s.c.y.toDouble() / full.h * 10000) / 10000.0)
                        .put(Math.round((s.c.x + win).toDouble() / full.w * 10000) / 10000.0)
                        .put(Math.round((s.c.y + win).toDouble() / full.h * 10000) / 10000.0))
                    .put("quality", Math.round(s.score * 1000.0) / 1000.0)
                    .put("stddev", Math.round(s.c.stddev * 10.0) / 10.0)
                    .put("edges", s.c.edges)
                    .put("uniq", Math.round(s.uniq * 1000.0) / 1000.0)
            )
        }
        return JSONObject()
            .put("candidates", cands.size)
            .put("survivors", survivors.size)
            .put("boxes", boxes)
            .put("winPx", win)
            .put("ms", System.currentTimeMillis() - t0)
    }

    fun captureTemplates(ctx: Context, host: Host, args: JSONObject): JSONObject {
        val screen = args.optString("screen", "").ifBlank { "screen" }
        val boxes = args.optJSONArray("boxes")
            ?: return JSONObject().put("error", "boxes [[x0,y0,x1,y1] norm0..1] आवश्यक")
        val frame = host.capture(args.optInt("maxWidth", 4096), false)
            ?: return JSONObject().put("error", "capture unavailable")
        val saved = JSONArray()
        val rejected = JSONArray()
        for (i in 0 until boxes.length()) {
            val b = boxes.optJSONArray(i) ?: continue
            if (b.length() < 4) continue
            val x0 = (b.optDouble(0) * frame.width).toInt().coerceIn(0, frame.width - 2)
            val y0 = (b.optDouble(1) * frame.height).toInt().coerceIn(0, frame.height - 2)
            val x1 = (b.optDouble(2) * frame.width).toInt().coerceIn(x0 + 2, frame.width)
            val y1 = (b.optDouble(3) * frame.height).toInt().coerceIn(y0 + 2, frame.height)
            val crop = Bitmap.createBitmap(frame, x0, y0, x1 - x0, y1 - y0)
            val name = "${screen}_$i"
            val res = saveTemplate(ctx, name, crop, JSONObject().put("screen", screen).put("index", i))
            if (res.optBoolean("ok", false)) saved.put(res) else rejected.put(res.put("name", name))
            if (crop !== frame) crop.recycle()
        }
        return JSONObject()
            .put("screen", screen)
            .put("saved", saved)
            .put("savedCount", saved.length())
            .put("rejected", rejected)
            .put("frame", "${frame.width}x${frame.height}")
            .put("note", "ref_w/ref_h = frame dims se saved — baaki states me anchors bhar dein")
    }

    fun setStates(ctx: Context, args: JSONObject): JSONObject {
        val profile = args.optString("profile", "").ifBlank { return JSONObject().put("error", "profile आवश्यक") }
        val states = args.optJSONObject("states")
            ?: return JSONObject().put("error", "states object आवश्यक")
        return try {
            val dir = File(ctx.filesDir, "states").apply { mkdirs() }
            File(dir, "$profile.json").writeText(states.toString())
            JSONObject().put("ok", true).put("profile", profile)
                .put("states", states.keys().let { k -> val a = JSONArray(); while (k.hasNext()) a.put(k.next()); a })
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "write failed")
        }
    }
}
