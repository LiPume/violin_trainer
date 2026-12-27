package com.lzx.violintrainer.ui

import android.content.Context
import android.graphics.*
import android.view.MotionEvent
import android.view.View
import com.lzx.violintrainer.audio.*
import com.lzx.violintrainer.ui.theme.*
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale
import kotlin.math.*

private val pale = Color.rgb(165, 188, 214)

/**
 * Pro Violin Tuner Dial modeled after reference precision tuner UI:
 * - Upper charcoal semi-circular gauge (-50..+50c, highlighted +/-tol green band, bold red needle,
 *   large digital cent readout box, adjacent note labels, NOISY anti-interference indicator)
 * - Middle charcoal band with massive centered note name + Do-Re-Mi-Fa-Sol-La-Si solfege badge
 * - Lower dark grid with real-time scrolling pitch curve (+/-10c safe band + note labels) & live waveform bars
 */
class Dial(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private data class TracePt(val cents: Double, val label: String?)
    private val trace = mutableListOf<TracePt?>()
    private val wave = FloatArray(64)
    private var filter = DisplayPitch()
    private var tolerance = 10
    private var reading: Double? = null
    private var isNoisy = false
    private var ref = 442
    private var mode = 0
    private var listening = false
    private var lastTarget = -1
    private var ticks = 0

    fun reset(a: Int, selection: Int, live: Boolean, limit: Int, rehearsal: Boolean) {
        ref = a
        mode = selection
        listening = live
        filter = DisplayPitch(rehearsal)
        tolerance = limit
        trace.clear()
        wave.fill(0f)
        reading = null
        isNoisy = false
        lastTarget = -1
        invalidate()
    }

    fun feed(f: Frame) {
        reading = filter.update(f, ref)
        isNoisy = filter.noisy
        for (i in 0 until wave.size - 1) wave[i] = wave[i + 1]
        wave[wave.lastIndex] = min(1f, (f.level * 5.8).toFloat())

        if (++ticks % 2 != 0) {
            invalidate()
            return
        }
        val key = reading?.let { target(it, mode) }
        val switched = key != null && key != lastTarget
        if (switched) {
            trace.add(null)
            lastTarget = key!!
        }
        trace.add(reading?.let {
            val c = (it - key!!) * 100.0
            TracePt(c, if (switched) name(key).dropLast(1) else null)
        })
        while (trace.size > 110) trace.removeAt(0)
        invalidate()
    }

    override fun onDraw(c: Canvas) {
        val scale = width / 360f
        if (scale <= 0f) return
        c.scale(scale, scale)
        val h = height / scale

        // Clip outer rounded card
        val cardPath = Path().apply { addRoundRect(0f, 0f, 360f, h, 18f, 18f, Path.Direction.CW) }
        c.save()
        c.clipPath(cardPath)

        val upperH = 198f
        val midH = 100f
        val lowerTop = upperH + midH

        // 1. Upper charcoal gauge panel
        paint.style = Paint.Style.FILL
        paint.color = DialBg
        c.drawRect(0f, 0f, 360f, upperH, paint)

        // 2. Middle wide charcoal band for huge note name + solfege
        paint.color = DialMid
        c.drawRect(0f, upperH, 360f, lowerTop, paint)

        // 3. Lower dark pitch curve & waveform panel
        paint.color = DialTrace
        c.drawRect(0f, lowerTop, 360f, h, paint)

        fun txt(
            value: String,
            y: Float,
            size: Float,
            color: Int = White,
            bold: Boolean = false,
            x: Float = 180f,
            align: Paint.Align = Paint.Align.CENTER
        ) {
            paint.style = Paint.Style.FILL
            paint.textAlign = align
            paint.color = color
            paint.textSize = size
            paint.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            c.drawText(value, x, y, paint)
        }

        val pitch = reading
        val key = pitch?.let { target(it, mode) } ?: mode.takeIf { it > 0 }
        val cents = if (pitch != null && key != null) ((pitch - key) * 100.0).roundToInt() else null
        val inZone = cents != null && inTune(cents, tolerance)

        // Top left A4 badge
        txt("A4 = ${ref}Hz", 20f, 12.5f, pale, true, 14f, Paint.Align.LEFT)
        txt("±${tolerance}¢", 20f, 12f, Mint, true, 346f, Paint.Align.RIGHT)

        // Target note & frequency header
        if (pitch != null && key != null) {
            txt(
                "${name(key)} (${solfege(key)}): ${String.format(Locale.US, "%.1fHz", hz(pitch, ref))}",
                42f, 14.5f, DialCyan, true
            )
        } else if (key != null) {
            txt(
                "目标 ${name(key)} (${solfege(key)}): ${String.format(Locale.US, "%.1fHz", hz(key.toDouble(), ref))}",
                42f, 14.5f, pale, true
            )
        } else {
            txt(if (listening) "请拉响琴弦…" else "点击下方开始调音", 42f, 14f, pale)
        }

        // Precision semicircular dial
        val cx = 180f
        val cy = 212f
        val rOut = 132f
        val rIn = 113f
        val maxDeg = 58f

        // Safe zone wedge
        val wedgeBounds = RectF(cx - rIn + 4, cy - rIn + 4, cx + rIn - 4, cy + rIn - 4)
        val tolSweep = (tolerance / 50f) * maxDeg
        paint.color = if (inZone) 0x368CE04B else 0x1E7CA8C8
        c.drawArc(wedgeBounds, 270f - tolSweep, tolSweep * 2f, true, paint)

        // Ticks (-50..+50)
        for (i in -50..50) {
            val major = i % 10 == 0
            val mid = i % 5 == 0
            if (!major && !mid && i % 2 != 0) continue
            val ang = (-90.0 + (i / 50.0) * maxDeg) * PI / 180.0
            val inside = abs(i) <= tolerance
            val len = if (major) 17f else if (mid) 11.5f else 7.5f
            paint.color = if (inside) Mint else if (major) pale else 0x806D87A3.toInt()
            paint.strokeWidth = if (major) 2f else 1f
            c.drawLine(
                (cx + cos(ang) * (rOut - len)).toFloat(),
                (cy + sin(ang) * (rOut - len)).toFloat(),
                (cx + cos(ang) * rOut).toFloat(),
                (cy + sin(ang) * rOut).toFloat(),
                paint
            )
            if (major) {
                val tx = (cx + cos(ang) * (rOut + 12f)).toFloat()
                val ty = (cy + sin(ang) * (rOut + 12f)).toFloat() + 4f
                txt(i.toString(), ty, 10f, if (inside) Mint else pale, true, tx)
            }
        }

        // Adjacent notes left/right
        if (key != null) {
            txt(name(key - 1), 190f, 11.5f, pale, true, 16f, Paint.Align.LEFT)
            txt(name(key + 1), 190f, 11.5f, pale, true, 344f, Paint.Align.RIGHT)
        }

        // NOISY warning lamp (left)
        txt("NOISY", 172f, 15.5f, if (isNoisy) Color.rgb(251, 191, 36) else 0x2494A3B8, true, cx - 72f)

        // Digital cent box (right)
        val bx = cx + 28f
        val by = 148f
        val bw = 92f
        val bh = 36f
        val boxRect = RectF(bx, by, bx + bw, by + bh)
        paint.style = Paint.Style.FILL
        paint.color = 0xCC2C3E52.toInt()
        c.drawRoundRect(boxRect, 7f, 7f, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.6f
        paint.color = when {
            cents == null -> 0xFF51657A.toInt()
            inZone -> Mint
            cents > 0 -> DialNeedle
            else -> DialCyan
        }
        c.drawRoundRect(boxRect, 7f, 7f, paint)
        val centColor = when {
            cents == null -> pale
            inZone -> Mint
            cents > 0 -> Color.rgb(252, 165, 165)
            else -> DialCyan
        }
        val centLabel = if (cents == null) "— ¢" else "${if (cents > 0) "+" else ""}${cents}¢"
        txt(centLabel, by + 24.5f, 20f, centColor, true, bx + bw / 2f)

        // Bold needle
        if (cents != null) {
            val clamped = cents.coerceIn(-50, 50)
            val ang = (-90.0 + (clamped / 50.0) * maxDeg) * PI / 180.0
            paint.style = Paint.Style.STROKE
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeWidth = 3.4f
            paint.color = if (inZone) Mint else DialNeedle
            c.drawLine(
                cx, cy,
                (cx + cos(ang) * (rOut - 3f)).toFloat(),
                (cy + sin(ang) * (rOut - 3f)).toFloat(),
                paint
            )
            paint.style = Paint.Style.FILL
            c.drawCircle(cx, cy, 5f, paint)
        }

        // Middle band: Giant Note Name + Solfege (Do Re Mi Fa Sol La Si)
        if (key != null) {
            val noteText = name(key)
            txt(noteText, upperH + 72f, 66f, White, true, cx - 44f)

            val px = cx + 44f
            val py = upperH + 22f
            val pillRect = RectF(px, py, px + 96f, py + 56f)
            paint.style = Paint.Style.FILL
            paint.color = if (inZone) 0x2E8CE04B else 0x245CC8FF
            c.drawRoundRect(pillRect, 10f, 10f, paint)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 1.2f
            paint.color = if (inZone) Mint else DialCyan
            c.drawRoundRect(pillRect, 10f, 10f, paint)

            txt(solfege(key), py + 30f, 24f, if (inZone) Mint else Color.rgb(186, 230, 253), true, px + 48f)
            val hint = when {
                cents == null -> "唱名 ${solfegeNum(key)}"
                inZone -> "简谱 ${solfegeNum(key)} · 准确"
                cents < 0 -> "简谱 ${solfegeNum(key)} · 偏低"
                else -> "简谱 ${solfegeNum(key)} · 偏高"
            }
            txt(hint, py + 48f, 11f, pale, true, px + 48f)
            contentDescription = "$noteText ${solfege(key)} $centLabel"
        } else {
            txt("—", upperH + 66f, 52f, pale, true, cx)
            contentDescription = "等待拉弦"
        }

        // Lower panel: Scrolling pitch trace (-40..+40c) + live waveform bars
        val gLeft = 28f
        val gRight = 348f
        val gTop = lowerTop + 10f
        val waveH = 22f
        val gBottom = max(gTop + 54f, h - waveH - 12f)
        val gMid = (gTop + gBottom) / 2f
        val gHalf = (gBottom - gTop) / 2f

        val bandH = (tolerance / 45f) * gHalf
        paint.style = Paint.Style.FILL
        paint.color = 0x1D8CE04B
        c.drawRect(gLeft, gMid - bandH, gRight, gMid + bandH, paint)

        for (v in intArrayOf(-40, -20, -10, 0, 10, 20, 40)) {
            val y = gMid - (v / 45f) * gHalf
            paint.color = if (v == 0) 0x778CE04B else 0x2694A3B8
            paint.strokeWidth = if (v == 0) 1.2f else 0.8f
            c.drawLine(gLeft, y, gRight, y, paint)
            if (abs(v) != 20) txt(v.toString(), y + 3f, 8.5f, pale, false, gLeft - 4f, Paint.Align.RIGHT)
        }
        for (i in 0..10) {
            val x = gLeft + i * (gRight - gLeft) / 10f
            paint.color = 0x1A94A3B8
            c.drawLine(x, gTop, x, gBottom, paint)
        }

        val path = Path()
        var move = true
        val stepX = (gRight - gLeft) / 109f
        for ((idx, pt) in trace.withIndex()) {
            if (pt == null) {
                move = true
                continue
            }
            val x = gRight - (trace.size - 1 - idx) * stepX
            val py = gMid - (pt.cents.toFloat().coerceIn(-45f, 45f) / 45f) * gHalf
            if (move) path.moveTo(x, py) else path.lineTo(x, py)
            move = false
            if (pt.label != null && x > gLeft + 10f) {
                txt(pt.label, gTop + 10f, 9.5f, White, true, x)
            }
        }
        paint.style = Paint.Style.STROKE
        paint.color = White
        paint.strokeWidth = 2f
        c.drawPath(path, paint)

        // Bottom live waveform strip
        val wTop = gBottom + 6f
        val barW = (gRight - gLeft) / wave.size
        paint.style = Paint.Style.FILL
        paint.color = Color.rgb(98, 137, 184)
        for (i in wave.indices) {
            val amp = max(1.8f, wave[i] * waveH)
            val x = gLeft + i * barW
            c.drawRect(x + 0.8f, wTop + (waveH - amp) / 2f, x + barW - 1.2f, wTop + (waveH + amp) / 2f, paint)
        }

        c.restore()
    }
}

class Staff(
    context: Context,
    private val score: Score,
    private val firstBar: Int,
    private val font: Typeface,
    private val listen: (Int) -> Unit
) : View(context) {
    private val span = if (score.id == "Ode") 2 else 1
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val indices = score.notes.indices.filter { score.notes[it].bar in firstBar until firstBar + span }
    var report: Review? = null
    var selected = -1
    private val positions = mutableMapOf<Int, Float>()

    init {
        contentDescription = "第 ${score.firstBar + firstBar - 1} 小节"
        isClickable = true
    }

    fun contains(index: Int) = index in indices

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.action == MotionEvent.ACTION_UP) {
            val x = event.x * 342f / max(1, width)
            positions.minByOrNull { abs(it.value - x) }?.let { listen(it.key) }
            performClick()
        }
        return true
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    override fun onDraw(c: Canvas) {
        c.scale(width / 342f, width / 342f)
        val custom = score.widths.isNotEmpty()
        if (custom) c.translate(0f, 14f)
        val s = 7f
        val mid = 50f
        val left = if (span == 2) 47f else 31f
        val bw = (337f - left) / span

        fun line(x: Float, y: Float, x2: Float, y2: Float, w: Float = 1f, color: Int = Ink) {
            paint.style = Paint.Style.STROKE
            paint.color = color
            paint.strokeWidth = w
            c.drawLine(x, y, x2, y2, paint)
        }

        fun glyph(char: String, x: Float, y: Float, color: Int = Ink) {
            paint.style = Paint.Style.FILL
            paint.typeface = font
            paint.color = color
            paint.textSize = 4f * s
            paint.textAlign = Paint.Align.LEFT
            c.drawText(char, x, y, paint)
        }

        fun label(t: String, x: Float, y: Float, color: Int) {
            paint.style = Paint.Style.FILL
            paint.typeface = Typeface.DEFAULT_BOLD
            paint.color = color
            paint.textSize = 11.5f
            paint.textAlign = Paint.Align.CENTER
            c.drawText(t, x, y, paint)
        }

        fun at(note: Note): Float {
            if (custom) {
                val count = indices.size
                val rank = indices.indexOfFirst { score.notes[it] === note }.coerceAtLeast(0)
                val barW = score.widths.getOrElse(firstBar - 1) { 4.0 }.coerceAtLeast(0.5)
                return 44f + 282f * (0.5f * rank / max(1, count) + 0.5f * ((note.beat - 1.0) / barW).toFloat().coerceIn(0f, 1f))
            }
            val adjust = if (span == 2) 12f else 6f
            return left + (note.bar - firstBar) * bw + adjust + ((note.beat - 1) * (bw - adjust) / 4).toFloat()
        }

        val active = score.notes.getOrNull(selected)
        if (active != null && contains(selected)) {
            paint.style = Paint.Style.FILL
            paint.color = 0x2E2563EB
            val x = at(active)
            c.drawRoundRect(x - 10f, 14f, x + 10f, 84f, 7f, 7f, paint)
        }

        for (i in -2..2) line(4f, mid + i * s, 337f, mid + i * s, 0.8f)
        line(4f, 36f, 4f, 64f)
        glyph("\uE050", 6f, mid + s)
        if (span == 2) {
            glyph("\uE262", 28f, mid - 2 * s)
            glyph("\uE262", 37f, mid - s / 2)
        }
        for (k in 0 until span) {
            val x = left + k * bw
            label((score.firstBar - 1 + firstBar + k).toString(), if (k == 0) 10f else x + 4f, 15f, Muted)
            line(x + bw, 36f, x + bw, 64f)
        }
        if (custom && indices.isEmpty()) label("休止 / 延音", 170f, 22f, Muted)

        val beams = mutableMapOf<Int, MutableList<Pair<Float, Float>>>()
        for (i in indices) {
            val n = score.notes[i]
            val x = at(n)
            positions[i] = x
            val steps = if (custom) {
                (n.key / 12 - 5) * 7 + listOf(0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6)[n.key % 12] - 6
            } else {
                when (n.key) {
                    57 -> -8; 62 -> -5; 64 -> -4; 66 -> -3; 67 -> -2; 69 -> -1
                    71 -> 0; 72 -> 1; 74 -> 2; 76 -> 3; 77 -> 4; 79 -> 5; else -> 0
                }
            }
            val y = mid - steps * s / 2f
            val cents = report?.delta(i, n)
            val color = when {
                report == null -> if (selected == i) Blue else if (selected > i) Green else Ink
                cents == null || abs(cents) > 50 -> Muted
                abs(cents) <= 10 -> Green
                cents > 0 -> Red
                else -> Blue
            }
            if (custom && steps >= 6) for (j in 6..steps step 2) line(x - 6, mid - j * s / 2, x + 6, mid - j * s / 2)
            if (custom && n.key % 12 in listOf(1, 3, 6, 8, 10)) glyph("\uE262", x - 12, y, color)
            if (steps <= -6) for (j in -6 downTo steps step 2) line(x - 6, mid - j * s / 2, x + 6, mid - j * s / 2)
            val tied = score.id == "Ode" && n.bar == 12 && n.beat == 4.0
            glyph(if (n.length >= 2 && !tied) "\uE0A3" else "\uE0A4", x - 4.1f, y, color)
            val up = steps < 0
            val stem = x + (if (up) 3.7f else -3.7f)
            val beam = !custom && n.length <= 0.5 && (span == 1 || n.bar in 10..11)
            val end = if (beam) (if (up) 34f else 71f) else if (up) min(mid, y - 24f) else y + 24f
            if (!custom || n.length < 4) line(stem, y, stem, end, 1f, color)
            if (beam) {
                beams.getOrPut(n.bar * 4 + n.beat.toInt()) { mutableListOf() }.add(stem to end)
            } else if (custom && n.length < 0.99) {
                val flag = when {
                    n.length < 0.24 -> if (up) "\uE244" else "\uE245"
                    n.length < 0.49 -> if (up) "\uE242" else "\uE243"
                    else -> if (up) "\uE240" else "\uE241"
                }
                glyph(flag, stem - 0.4f, end, color)
            } else if (n.length == 0.5) {
                glyph("\uE240", stem - 0.4f, end, color)
            }
            if (n.length == 1.5 || (custom && n.length in listOf(0.375, 0.75, 3.0))) {
                glyph("\uE1E7", x + 6, if (steps % 2 == 0) y - 3.5f else y, color)
            }
            if (tied || (score.id == "Ode" && n.bar == 13 && n.beat == 2.0)) {
                val start = if (tied) x else left + 9
                if (!tied) {
                    glyph("\uE0A4", start - 4, y)
                    line(start + 3.7f, y, start + 3.7f, y - 24)
                }
                val path = Path()
                val length = if (tied) 337f - start else -18f
                path.moveTo(start, y + 6)
                path.quadTo(start + length * 0.3f, y + 13, start + length, y + 12)
                paint.style = Paint.Style.STROKE
                paint.color = Blue
                paint.strokeWidth = 1.5f
                c.drawPath(path, paint)
            }
            if (report != null) {
                val t = if (cents == null || abs(cents) > 50) "?" else if (cents > 0) "+$cents" else "$cents"
                label(t, x.coerceIn(11f, 330f), if (i % 2 == 0) 94f else 108f, color)
            }
        }
        for (group in beams.values) {
            val (x, y) = group.first()
            val tail = group.last().first
            val d = if (span == 2) 1f else -1f
            line(x, y + d, tail, y + d, 3f)
            if (span == 1) {
                val second = if (score.id == "C") group[1].first else x
                line(second, y - 6, tail, y - 6, 3f)
            }
            if (score.id == "B") {
                val path = Path()
                path.moveTo(x + 3, 27f)
                path.quadTo((x + tail) / 2, 8f, tail + 4, 27f)
                paint.style = Paint.Style.STROKE
                paint.color = Green
                paint.strokeWidth = 1.4f
                c.drawPath(path, paint)
            }
        }
    }
}

/**
 * Clean, modern monthly practice calendar grid (replaces old Android DatePicker dialog).
 * Highlights practiced days in soft emerald with session count dot, today with blue ring, selected day in solid blue.
 */
class MonthCalendarView(
    context: Context,
    private val onSelect: (LocalDate) -> Unit
) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private var month: YearMonth = YearMonth.now()
    private var selected: LocalDate = LocalDate.now()
    private var counts: Map<LocalDate, Int> = emptyMap()
    private var cellW = 0f
    private var cellH = 0f
    private var startPad = 0
    private var headH = 0f

    fun bind(ym: YearMonth, sel: LocalDate, dayCounts: Map<LocalDate, Int>) {
        month = ym
        selected = sel
        counts = dayCounts
        invalidate()
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.action == MotionEvent.ACTION_UP && cellW > 0f && cellH > 0f) {
            val col = (event.x / cellW).toInt()
            val row = ((event.y - headH) / cellH).toInt()
            if (col in 0..6 && row >= 0) {
                val day = row * 7 + col - startPad + 1
                if (day in 1..month.lengthOfMonth()) {
                    onSelect(month.atDay(day))
                    performClick()
                }
            }
        }
        return true
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    override fun onDraw(c: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0 || h <= 0) return

        val d = resources.displayMetrics.density
        headH = 26f * d
        cellW = w / 7f
        val first = month.atDay(1)
        startPad = (first.dayOfWeek.value - 1) // Monday = 0
        val totalCells = startPad + month.lengthOfMonth()
        val rows = ceil(totalCells / 7.0).toInt().coerceAtLeast(5)
        cellH = (h - headH) / rows

        // Weekday headers
        val weekdays = arrayOf("一", "二", "三", "四", "五", "六", "日")
        paint.style = Paint.Style.FILL
        paint.textSize = 12.5f * d
        paint.typeface = Typeface.DEFAULT_BOLD
        paint.color = Muted
        for (i in 0..6) {
            c.drawText(weekdays[i], (i + 0.5f) * cellW, 18f * d, paint)
        }

        val today = LocalDate.now()
        val pad = 3.5f * d
        for (day in 1..month.lengthOfMonth()) {
            val idx = startPad + day - 1
            val col = idx % 7
            val row = idx / 7
            val date = month.atDay(day)
            val left = col * cellW + pad
            val top = headH + row * cellH + pad
            val right = (col + 1) * cellW - pad
            val bottom = headH + (row + 1) * cellH - pad
            val rect = RectF(left, top, right, bottom)
            val cnt = counts[date] ?: 0
            val isSel = date == selected
            val isToday = date == today

            paint.style = Paint.Style.FILL
            paint.color = when {
                isSel -> Blue
                cnt > 0 -> GreenSoft
                else -> CardSoft
            }
            c.drawRoundRect(rect, 10f * d, 10f * d, paint)

            if (isToday && !isSel) {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 1.8f * d
                paint.color = Blue
                c.drawRoundRect(rect, 10f * d, 10f * d, paint)
            }

            paint.style = Paint.Style.FILL
            paint.color = if (isSel) White else Ink
            paint.textSize = 14.5f * d
            paint.typeface = Typeface.DEFAULT_BOLD
            val cx = (left + right) / 2f
            val cy = (top + bottom) / 2f
            c.drawText(day.toString(), cx, cy + (if (cnt > 0) -1f else 5f) * d, paint)

            if (cnt > 0) {
                paint.color = if (isSel) Color.rgb(219, 234, 254) else Green
                paint.textSize = 9.5f * d
                paint.typeface = Typeface.DEFAULT_BOLD
                c.drawText("${cnt}次", cx, bottom - 5f * d, paint)
            }
        }
    }
}
