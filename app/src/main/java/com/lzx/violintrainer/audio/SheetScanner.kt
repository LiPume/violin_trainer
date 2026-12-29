package com.lzx.violintrainer.audio

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.*

/**
 * On-device offline sheet scanner + optional LAN/remote homr AI OMR client.
 * - Supports camera photo, gallery JPG/PNG/WebP, and PDF (via Android PdfRenderer).
 * - Removes colored pen markings (blue/red/green/purple) before staff & notehead analysis.
 * - Produces clean MusicXML directly importable into the personal practice library.
 */
object SheetScanner {

    data class ScanOutcome(
        val musicXml: String,
        val engine: String,
        val noteCount: Int,
        val rowCount: Int
    )

    fun decodePdfPages(pfd: ParcelFileDescriptor, maxPages: Int = 8): List<Bitmap> {
        val pages = mutableListOf<Bitmap>()
        PdfRenderer(pfd).use { renderer ->
            val count = min(renderer.pageCount, maxPages)
            for (i in 0 until count) {
                renderer.openPage(i).use { page ->
                    val scale = 1800f / max(1, max(page.width, page.height))
                    val w = max(600, (page.width * scale).roundToInt())
                    val h = max(800, (page.height * scale).roundToInt())
                    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    val c = Canvas(bmp)
                    c.drawColor(Color.WHITE)
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    pages.add(bmp)
                }
            }
        }
        return pages
    }

    fun decodeScaledBitmap(bytes: ByteArray, maxDim: Int = 1800): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (max(bounds.outWidth / sample, bounds.outHeight / sample) > maxDim * 2) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
        val m = max(raw.width, raw.height)
        if (m <= maxDim) return raw
        val scale = maxDim.toFloat() / m
        val scaled = Bitmap.createScaledBitmap(raw, (raw.width * scale).roundToInt(), (raw.height * scale).roundToInt(), true)
        if (scaled !== raw) raw.recycle()
        return scaled
    }

    /**
     * Try high-accuracy homr server (e.g. user's Mac on LAN or self-hosted server).
     * Returns null on timeout / unreachable so caller falls back seamlessly to offline scanner.
     */
    fun tryRemoteHomr(serverUrl: String, fileBytes: ByteArray, fileName: String): String? {
        val cleanUrl = serverUrl.trim().trimEnd('/')
        if (cleanUrl.isEmpty() || (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://"))) return null
        return runCatching {
            val conn = (URL("$cleanUrl/api/omr/recognize").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 4000
                readTimeout = 90000
                doOutput = true
                setRequestProperty("Content-Type", "application/octet-stream")
                setRequestProperty("X-Filename", fileName)
            }
            conn.outputStream.use { it.write(fileBytes) }
            if (conn.responseCode != 200) return null
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            // Extract "musicxml" JSON string without extra JSON dependencies
            val marker = "\"musicxml\":"
            val idx = body.indexOf(marker)
            if (idx < 0) return null
            val startQuote = body.indexOf('"', idx + marker.length)
            if (startQuote < 0) return null
            val sb = StringBuilder()
            var i = startQuote + 1
            var esc = false
            while (i < body.length) {
                val ch = body[i++]
                if (esc) {
                    when (ch) {
                        'n' -> sb.append('\n')
                        'r' -> sb.append('\r')
                        't' -> sb.append('\t')
                        '"' -> sb.append('"')
                        '\\' -> sb.append('\\')
                        'u' -> {
                            val hex = body.substring(i, min(body.length, i + 4))
                            sb.append(hex.toInt(16).toChar())
                            i += 4
                        }
                        else -> sb.append(ch)
                    }
                    esc = false
                } else if (ch == '\\') {
                    esc = true
                } else if (ch == '"') {
                    break
                } else {
                    sb.append(ch)
                }
            }
            val xml = sb.toString()
            if (xml.contains("<score-partwise")) xml else null
        }.getOrNull()
    }

    data class MediaTranscribeResult(
        val musicXml: String,
        val title: String,
        val summary: String,
        val modeUsed: String
    )

    /**
     * Call user's LAN Mac/PC media_transcribe backend to extract sheet music from a Douyin/Bilibili/XHS link.
     * Prefers async /api/media/start + polling /api/media/status/<id> for real-time stage progress;
     * falls back cleanly to synchronous /api/media/transcribe on older servers.
     */
    fun transcribeMediaRemote(
        serverUrl: String,
        urlText: String,
        mode: String = "auto",
        meter: String = "4/4",
        onProgress: (Int, String, String) -> Unit = { _, _, _ -> }
    ): MediaTranscribeResult {
        val cleanUrl = serverUrl.trim().trimEnd('/')
        require(cleanUrl.startsWith("http://") || cleanUrl.startsWith("https://")) {
            "请先配置电脑局域网 AI 服务地址（在电脑端「📡 手机连接」开启）"
        }
        val payload = JSONObject().apply {
            put("url", urlText.trim())
            put("mode", mode)
            put("meter", meter)
            put("includeAudio", false)
            put("includePages", false)
        }.toString().toByteArray(Charsets.UTF_8)

        onProgress(5, "正在连接电脑 AI 服务…", cleanUrl)
        val startConn = (URL("$cleanUrl/api/media/start").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 5000
            readTimeout = 15000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        startConn.outputStream.use { it.write(payload) }

        if (startConn.responseCode in 200..299) {
            val startBody = startConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val startObj = JSONObject(startBody)
            val jobId = startObj.optString("jobId", "")
            if (startObj.optBoolean("ok", false) && jobId.isNotEmpty()) {
                repeat(450) {
                    Thread.sleep(700)
                    val stConn = (URL("$cleanUrl/api/media/status/$jobId").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 5000
                        readTimeout = 10000
                    }
                    val stStream = if (stConn.responseCode in 200..299) stConn.inputStream else stConn.errorStream
                    val stBody = stStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
                    val stObj = JSONObject(stBody)
                    onProgress(
                        stObj.optInt("pct", 10),
                        stObj.optString("stage", "正在解析中…"),
                        stObj.optString("detail", "")
                    )
                    when (stObj.optString("status", "")) {
                        "done" -> {
                            val res = stObj.optJSONObject("result") ?: error("未返回解析结果")
                            if (!res.optBoolean("ok", false)) error(res.optString("error", "解析失败"))
                            val xml = res.optString("musicxml", "")
                            require(xml.contains("<score-partwise")) { "未生成有效 MusicXML 乐谱" }
                            return MediaTranscribeResult(
                                musicXml = xml,
                                title = res.optString("title", "链接扒谱"),
                                summary = res.optString("summary", "解析完成"),
                                modeUsed = res.optString("modeUsed", mode)
                            )
                        }
                        "error" -> error(stObj.optString("error", "解析失败"))
                    }
                }
                error("等待解析超时，请重试")
            }
        }

        // Fallback to synchronous endpoint
        onProgress(20, "正在解析链接并生成乐谱…", "约 12–30 秒")
        val conn = (URL("$cleanUrl/api/media/transcribe").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 5000
            readTimeout = 150000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        conn.outputStream.use { it.write(payload) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        val obj = JSONObject(body)
        if (!obj.optBoolean("ok", false)) {
            error(obj.optString("error", "解析失败（HTTP ${conn.responseCode}）"))
        }
        val xml = obj.optString("musicxml", "")
        require(xml.contains("<score-partwise")) { "未生成有效 MusicXML 乐谱" }
        return MediaTranscribeResult(
            musicXml = xml,
            title = obj.optString("title", "链接扒谱"),
            summary = obj.optString("summary", "解析完成"),
            modeUsed = obj.optString("modeUsed", mode)
        )
    }

    /**
     * 100% offline Android sheet music scanner (supports multi-page bitmaps, tilted photos, colored pen removal).
     */
    fun scanBitmapsOffline(bitmaps: List<Bitmap>, title: String, keyFifths: Int = 0, beats: Int = 4, beatType: Int = 4): ScanOutcome {
        val allRows = mutableListOf<List<ScannedNote>>()
        for (bmp in bitmaps) {
            allRows.addAll(scanSingleBitmap(bmp))
        }
        val validRows = allRows.filter { it.isNotEmpty() }
        require(validRows.isNotEmpty()) { "未在图片中识别到清晰的五线谱，请正对乐谱拍摄或在电脑端用 AI 识谱导入" }

        val xml = buildMusicXml(title, validRows, keyFifths, beats, beatType)
        val totalNotes = validRows.sumOf { it.size }
        return ScanOutcome(xml, "offline", totalNotes, validRows.size)
    }

    private data class ScannedNote(val x: Float, val step: Int, val ticks: Int, val barIndex: Int)

    private fun scanSingleBitmap(bmp: Bitmap): List<List<ScannedNote>> {
        val w = bmp.width
        val h = bmp.height
        val argb = IntArray(w * h)
        bmp.getPixels(argb, 0, w, 0, 0, w, h)

        // 1. Ink map with colored-pen removal & integral image local paper threshold
        val gray = IntArray(w * h)
        val stride = w + 1
        val integral = DoubleArray((w + 1) * (h + 1))
        val r = max(10, (w / 70.0).roundToInt())
        for (y in 0 until h) {
            var sum = 0.0
            val rowOff = y * w
            val intRow = (y + 1) * stride
            val prevRow = y * stride
            for (x in 0 until w) {
                val c = argb[rowOff + x]
                val red = (c ushr 16) and 0xFF
                val grn = (c ushr 8) and 0xFF
                val blu = c and 0xFF
                val hi = max(red, max(grn, blu))
                val lo = min(red, min(grn, blu))
                // Suppress colored handwriting (blue/red/green/purple)
                val gVal = if (hi - lo > 36) 255 else hi
                gray[rowOff + x] = gVal
                sum += gVal
                integral[intRow + x + 1] = sum + integral[prevRow + x + 1]
            }
        }

        val ink = FloatArray(w * h)
        for (y in 0 until h) {
            val t = max(0, y - r)
            val d = min(h, y + r + 1)
            val dStride = d * stride
            val tStride = t * stride
            val yW = y * w
            for (x in 0 until w) {
                val l = max(0, x - r)
                val u = min(w, x + r + 1)
                val mean = (integral[dStride + u] - integral[tStride + u] - integral[dStride + l] + integral[tStride + l]) /
                    ((d - t) * (u - l))
                val v = ((mean - gray[yW + x] - 7.0) / max(42.0, mean * 0.39)).coerceIn(0.0, 1.0)
                ink[yW + x] = v.toFloat()
            }
        }

        fun getInk(x: Double, y: Double): Float {
            val ix = x.roundToInt()
            val iy = y.roundToInt()
            return if (ix in 0 until w && iy in 0 until h) ink[iy * w + ix] else 0f
        }

        // 2. Locate staves across 13 vertical strips (handles slight tilt / perspective)
        val dx = max(12, (w / 14.0).roundToInt())
        val mid = w / 2
        val rad = max(6, (0.51 * dx).roundToInt())
        val strips = Array(13) { idx ->
            val cx = (mid + (idx - 6) * dx).coerceIn(rad, w - rad - 1)
            FloatArray(h + 2) { y ->
                if (y >= h) 0f else {
                    var s = 0f
                    val yW = y * w
                    for (x in cx - rad until cx + rad) s += ink[yW + x]
                    s / (rad * 2)
                }
            }
        }

        fun comb(proj: FloatArray, cy: Double, g: Double): Double {
            var lines = 0.0
            var spaces = 0.0
            var weak = 1.0
            for (i in -2..2) {
                val yy = cy + i * g
                val k = floor(yy).toInt().coerceIn(0, h - 2)
                val p = proj[k] + (proj[k + 1] - proj[k]) * (yy - k)
                lines += p
                weak = min(weak, p)
                if (i < 2) spaces += proj[(yy + g / 2.0).roundToInt().coerceIn(0, h - 1)]
            }
            return (lines + weak) / 6.0 - spaces * 0.2
        }

        data class Cand(val y: Double, val g: Double, var score: Double)
        val options = mutableListOf<Cand>()
        val yMin = (w * 0.04).roundToInt()
        val yMax = h - yMin
        val gMin = max(4.0, (w / 190.0).roundToInt().toDouble())
        val gMax = w / 68.0
        for (y in yMin until yMax step 2) {
            var g = gMin
            while (g <= gMax) {
                var sc = 0.0
                for (j in 5..7) {
                    var v = -1.0
                    for (a in -2..2) v = max(v, comb(strips[j], y + a.toDouble(), g) - abs(a) * 0.017)
                    sc += v / 3.0
                }
                if (sc > 0.10) options.add(Cand(y.toDouble(), g, sc))
                g += 0.35
            }
        }
        val slopes = doubleArrayOf(-0.022, -0.011, 0.0, 0.011, 0.022)
        for (o in options) {
            var best = 0.0
            for (sl in slopes) {
                var sum = 0.0
                for (j in 2..10) {
                    val yy = o.y + (j - 6) * dx * sl
                    val p = strips[j]
                    sum += maxOf(comb(p, yy, o.g), comb(p, yy - 1, o.g) - 0.03, comb(p, yy + 1, o.g) - 0.03)
                }
                best = max(best, sum / 9.0)
            }
            o.score = 0.23 * o.score + 0.77 * best
        }

        data class StaffRow(val y: Double, val g: Double, val l: Int, val r: Int, val fitY: DoubleArray, val fitG: DoubleArray)
        val rows = mutableListOf<StaffRow>()
        for (c in options.sortedByDescending { it.score }) {
            if (c.score < 0.092) continue
            if (rows.any { abs(it.y - c.y) < max(c.g, it.g) * 6.0 }) continue
            val fitY = DoubleArray(13)
            val fitG = DoubleArray(13)
            var goodStrips = 0
            for (dir in intArrayOf(1, -1)) {
                var last = c.y
                var sl = 0.0
                var j = 6
                while (j in 0..12) {
                    val exp = last + sl
                    val radius = 0.43 * c.g
                    var by = exp
                    var bg = c.g
                    var bs = -1.0
                    var gg = c.g * 0.92
                    while (gg <= c.g * 1.08) {
                        var yy = exp - radius
                        while (yy <= exp + radius) {
                            val sc = comb(strips[j], yy, gg)
                            if (sc > bs) { bs = sc; by = yy; bg = gg }
                            yy += 0.35
                        }
                        gg += 0.2
                    }
                    if (bs < 0.065) { by = exp; bg = c.g } else if (dir == 1 || j != 6) goodStrips++
                    fitY[j] = by; fitG[j] = bg
                    sl = if (j == 6) 0.0 else ((by - last) * 0.7 + sl * 0.3).coerceIn(-0.37 * c.g, 0.37 * c.g)
                    last = by
                    j += dir
                }
            }
            if (goodStrips < 5) continue

            fun at(x: Double): Pair<Double, Double> {
                val fIdx = (x - mid) / dx + 6.0
                val k = floor(fIdx).toInt().coerceIn(0, 11)
                val u = (fIdx - k).coerceIn(0.0, 1.0)
                return (fitY[k] + (fitY[k + 1] - fitY[k]) * u) to (fitG[k] + (fitG[k + 1] - fitG[k]) * u)
            }

            var leftX = mid
            var rightX = mid
            for (x in 1 until w - 1) {
                val (cy, gap) = at(x.toDouble())
                var hit = 0
                for (j in -2..2) {
                    val k = (cy + j * gap).roundToInt().coerceIn(1, h - 2) * w + x
                    if (maxOf(ink[k], ink[k - w], ink[k + w]) > 0.16f) hit++
                }
                if (hit >= 4 && x - rightX < 7 * c.g) rightX = max(rightX, x)
            }
            var x = mid
            while (x > leftX - 7 * c.g && x >= 1) {
                val (cy, gap) = at(x.toDouble())
                var hit = 0
                for (j in -2..2) {
                    val k = (cy + j * gap).roundToInt().coerceIn(1, h - 2) * w + x
                    if (maxOf(ink[k], ink[k - w], ink[k + w]) > 0.16f) hit++
                }
                if (hit >= 4) leftX = x
                x--
            }
            if (rightX - leftX > w * 0.42) {
                rows.add(StaffRow(at(mid.toDouble()).first, c.g, leftX, rightX, fitY, fitG))
            }
        }
        rows.sortBy { it.y }

        // 3. Extract barlines & notes on each detected staff
        return rows.mapIndexed { rowIdx, row ->
            fun at(x: Double): Pair<Double, Double> {
                val fIdx = (x - mid) / dx + 6.0
                val k = floor(fIdx).toInt().coerceIn(0, 11)
                val u = (fIdx - k).coerceIn(0.0, 1.0)
                return (row.fitY[k] + (row.fitY[k + 1] - row.fitY[k]) * u) to (row.fitG[k] + (row.fitG[k + 1] - row.fitG[k]) * u)
            }

            val leftStart = (row.l + row.g * (4.6 + if (rowIdx == 0) 2.5 else 0.0)).roundToInt()
            val bars = mutableListOf<Int>()
            for (x in leftStart..(row.r - row.g).toInt()) {
                val (cy, s) = at(x.toDouble())
                var n = 0; var side = 0.0; var ext = 0.0
                for (j in -10..10) {
                    val yy = cy + s * j / 5.0
                    if (maxOf(getInk(x.toDouble(), yy), getInk(x - 1.0, yy), getInk(x + 1.0, yy)) > 0.3f) n++
                    if (j % 5 != 0) side += getInk(x - 0.44 * s, yy) + getInk(x + 0.44 * s, yy)
                }
                for (d in intArrayOf(-1, 1)) for (u in -1..1) ext += getInk(x + u.toDouble(), cy + d * s * 2.36)
                if (n >= 20 && side < 5.0 && ext < 0.7 && x > leftStart + s) {
                    if (bars.isEmpty() || x - bars.last() > s) bars.add(x)
                }
            }

            data class RawNote(val x: Int, val y: Double, val step: Int, val conf: Double, val stemX: Int, val dir: Int, val s: Double, val hollow: Boolean)
            val cands = mutableListOf<RawNote>()
            for (x in leftStart until (row.r - row.g * 0.55).toInt() step 2) {
                val (cy, s) = at(x.toDouble())
                if (bars.any { abs(x - it) < s * 0.65 }) continue
                for (step in -6..19) {
                    val y = cy + (4 - step) * s * 0.5
                    fun p(a: Double, b: Double) = getInk(x + a * s, y + (b - a * 0.23) * s)
                    if (p(-0.35, 0.18) + p(0.35, -0.18) + p(0.43, 0.12) + p(-0.43, -0.12) < 0.33f) continue
                    var core = 0.0; var edge = 0.0
                    for (a in doubleArrayOf(-0.38, -0.19, 0.0, 0.19, 0.38)) {
                        for (b in doubleArrayOf(-0.235, -0.12, 0.12, 0.235)) core += p(a, b)
                        for (b in doubleArrayOf(-0.61, 0.61)) edge += p(a, b)
                    }
                    var ring = 0.0; var hole = 0.0
                    for (d in intArrayOf(-1, 1)) {
                        for (a in doubleArrayOf(-0.22, 0.0, 0.22)) ring += p(a, d * 0.378)
                        for (b in doubleArrayOf(-0.13, 0.0, 0.13)) ring += p(d * 0.475, b)
                        for (a in doubleArrayOf(-0.2, 0.0, 0.2)) hole += p(a, d * 0.12)
                    }
                    val hollow = hole < 1.77 && ring > 6.2
                    if (core < 11.7 && !hollow) continue
                    for (d in intArrayOf(-1, 1)) for (t in doubleArrayOf(-0.27, -0.14, 0.14, 0.27)) edge += getInk(x + d * 0.74 * s, y + t * s)
                    var stem = 0.0; var dir = 0; var stemX = x
                    for (d in intArrayOf(-1, 1)) {
                        var z = (x + d * 0.33 * s).roundToInt()
                        while (abs(z - x) < 0.83 * s) {
                            var sc = 0.0
                            for (i in 0 until 12) sc += getInk(z.toDouble(), y - d * s * (0.42 + i * 0.171))
                            if (sc > stem) { stem = sc; dir = d; stemX = z }
                            z += d
                        }
                    }
                    var band = 0.0
                    for (b in doubleArrayOf(-0.18, 0.18)) for (a in doubleArrayOf(0.76, 0.92, 1.05)) band += getInk(x - dir * a * s, y + b * s)
                    val conf = (if (hollow) ring / 12.0 + 0.14 else core / 20.0) - edge / 22.0 + stem / 36.0 - band * 0.056
                    if (conf < (if (hollow) 0.675 else 0.82) || stem < (if (hollow) 5.7 else 6.4)) continue
                    cands.add(RawNote(x, y, step, conf, stemX, dir, s, hollow))
                }
            }

            val picked = mutableListOf<RawNote>()
            for (n in cands.sortedByDescending { it.conf }) {
                if (picked.any { abs(it.x - n.x) < 1.48 * row.g }) continue
                if (n.hollow && cands.any { !it.hollow && abs(it.x - n.x) < row.g * 0.61 && it.conf > n.conf - 0.22 }) continue
                picked.add(n)
            }
            picked.sortBy { it.x }
            bars.removeAll { bx -> picked.any { abs(it.x - bx) < 1.08 * it.s } }

            picked.map { n ->
                var beams = 0
                var endLen = 2.0
                for (i in (1.95 * n.s).roundToInt()..(6 * n.s).toInt()) {
                    if (max(getInk(n.stemX.toDouble(), n.y - n.dir * i), getInk(n.stemX.toDouble(), n.y - n.dir * (i + 1))) < 0.28f) break
                    endLen = i / n.s
                }
                for (d in intArrayOf(-1, 1)) {
                    var count = 0; var run = 0
                    val j0 = (n.s * max(1.26, endLen - 1.8)).roundToInt()
                    val j1 = (n.s * (endLen + 0.48)).roundToInt()
                    for (j in j0..j1) {
                        var sum = 0.0
                        for (i in 2..6) sum += getInk(n.stemX + d * n.s * i * 0.14, n.y - n.dir * j)
                        if (sum >= 3.0) { run++; continue }
                        if (run >= n.s * 0.32) count++
                        run = 0
                    }
                    beams = max(beams, count)
                }
                var ticks = if (n.hollow) 24 else if (beams >= 2) 3 else if (beams == 1) 6 else 12
                val dotY = n.y - (if (n.step % 2 == 0) 0.5 * n.s else 0.0)
                for (i in (n.s * 0.84).roundToInt()..(n.s * 1.43).toInt()) {
                    val xx = n.x + i.toDouble()
                    if (getInk(xx, dotY) < 0.69f || getInk(xx, dotY - 1) + getInk(xx, dotY + 1) < 0.68f) continue
                    var sur = 0.0
                    for (t in 0 until 8) sur += getInk(xx + 0.33 * n.s * cos(t * PI / 4), dotY + 0.33 * n.s * sin(t * PI / 4))
                    if (sur < 0.71) { ticks = (ticks * 1.5).roundToInt(); break }
                }
                ScannedNote(n.x.toFloat(), n.step, ticks, bars.count { it < n.x })
            }
        }
    }

    private fun buildMusicXml(title: String, rows: List<List<ScannedNote>>, keyFifths: Int, beats: Int, beatType: Int): String {
        val sb = StringBuilder()
        val escTitle = title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
        sb.append("<score-partwise version=\"4.0\"><work><work-title>").append(escTitle).append("</work-title></work>")
        sb.append("<part-list><score-part id=\"P1\"><part-name>Violin</part-name></score-part></part-list><part id=\"P1\">\n")
        val letters = "CDEFGAB"
        val sharpOrder = "FCGDAEB"
        val flatOrder = "BEADGCF"
        var barNo = 0
        for (row in rows) {
            val grouped = row.groupBy { it.barIndex }.toSortedMap().values
            for (barNotes in grouped) {
                barNo++
                sb.append("<measure number=\"").append(barNo).append("\">")
                if (barNo == 1) {
                    sb.append("<attributes><divisions>12</divisions><key><fifths>").append(keyFifths)
                        .append("</fifths></key><time><beats>").append(beats).append("</beats><beat-type>")
                        .append(beatType).append("</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>")
                }
                for (n in barNotes) {
                    val v = n.step + 30
                    val letter = letters[((v % 7) + 7) % 7]
                    val oct = floor(v / 7.0).toInt().coerceIn(3, 7)
                    val alter = when {
                        keyFifths > 0 && sharpOrder.take(keyFifths).contains(letter) -> 1
                        keyFifths < 0 && flatOrder.take(-keyFifths).contains(letter) -> -1
                        else -> 0
                    }
                    sb.append("<note><pitch><step>").append(letter).append("</step>")
                    if (alter != 0) sb.append("<alter>").append(alter).append("</alter>")
                    sb.append("<octave>").append(oct).append("</octave></pitch><duration>").append(n.ticks).append("</duration></note>")
                }
                sb.append("</measure>\n")
            }
        }
        sb.append("</part></score-partwise>")
        return sb.toString()
    }
}
