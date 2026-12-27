package com.lzx.violintrainer.audio

import be.tarsos.dsp.pitch.Yin
import kotlin.math.*

const val RATE = 16000
const val HOP = 320
val strings = listOf(55, 62, 69, 76)
private val names = "C C# D D# E F F# G G# A A# B".split(" ")
private val solfegeNames = listOf("Do", "♯Do", "Re", "♯Re", "Mi", "Fa", "♯Fa", "Sol", "♯Sol", "La", "♯La", "Si")
private val solfegeNums = listOf("1", "♯1", "2", "♯2", "3", "4", "♯4", "5", "♯5", "6", "♯6", "7")

fun name(midi: Int) = names[midi.mod(12)].replace("#", "♯") + (midi / 12 - 1)
fun solfege(midi: Int) = solfegeNames[midi.mod(12)]
fun solfegeNum(midi: Int) = solfegeNums[midi.mod(12)]
fun hz(note: Double, a: Int) = a * 2.0.pow((note - 69) / 12)
fun midi(hz: Double, a: Int) = 69 + 12 * log2(hz / a)
fun target(note: Double, mode: Int): Int = when (mode) {
    -1 -> note.roundToInt()
    0 -> strings.minBy { abs(it - note) }
    else -> mode
}

data class Note(
    val bar: Int,
    val beat: Double,
    val length: Double,
    val key: Int,
    val start: Double = (bar - 1) * 4 + beat - 1
)

data class Score(
    val id: String,
    val title: String,
    val tempo: Int,
    val notes: List<Note>,
    val widths: List<Double> = emptyList(),
    val pulseCount: Int = 4,
    val firstBar: Int = 1,
    val keyFifths: Int = 0
) {
    fun number(index: Int) = notes[index].bar + firstBar - 1
}

fun score(id: String, title: String, data: String): Score {
    val notes = data.lineSequence().filter { it.startsWith("$id,") }.map {
        val (_, bar, beat, len, pitch) = it.split(",")
        val key = 12 * (1 + pitch.last().digitToInt()) + names.indexOf(pitch.dropLast(1))
        Note(bar.toInt(), beat.toDouble(), len.toDouble(), key)
    }.toList()
    require(notes.isNotEmpty())
    return Score(id, title, if (id == "Ode") 96 else 60, notes, keyFifths = if (id == "Ode") 2 else 0)
}

data class Frame(
    val sample: Int,
    val freq: Double,
    val level: Double,
    val confidence: Float = 1f,
    val noisy: Boolean = false
)

/**
 * Standard high-precision violin detector (4th-order 185 Hz HPF + TarsosDSP YIN).
 * Cuts low-frequency room/ensemble rumble while keeping 1-2 cent precision for solo & practice.
 */
class Detector {
    private val window = FloatArray(768)
    private val yin = Yin(RATE.toFloat(), window.size)
    private val hpf = ButterworthHpf4(RATE.toDouble(), 85.0)
    private var end = 0

    fun add(block: ShortArray): Frame {
        val offset = window.size - HOP
        window.copyInto(window, 0, HOP)
        var power = 0.0
        for (i in 0 until HOP) {
            val value = hpf.process(block[i] / 32768.0).toFloat()
            window[offset + i] = value
            power += value * value
        }
        end += HOP
        val rms = sqrt(power / HOP)
        val result = if (rms > 0.0015 && end >= window.size) yin.getPitch(window) else null
        val freq = result?.pitch?.toDouble() ?: 0.0
        val ok = freq in 155.0..2700.0 && result != null && result.probability >= 0.78f
        return Frame(
            end - window.size / 2,
            if (ok) freq else 0.0,
            rms,
            result?.probability ?: 0f,
            !ok && rms > 0.02
        )
    }
}

/**
 * Pitch-driven real-time online score follower for both free-tempo and metronome practice.
 */
class ScoreFollower(
    private val notes: List<Note>,
    private val bpm: Int,
    private val clickEnabled: Boolean
) {
    var cursor: Int = 0
        private set
    private var started = false
    private var holdOnCurrent = 0
    private val lookaheadHits = HashMap<Int, Int>()
    private var prevDb = -90.0
    private var dipped = false
    private var lastAdvanceSec = -1.0

    fun update(frame: Frame, ref: Int, elapsedSec: Double): Int {
        if (notes.isEmpty()) return -1
        val db = 20.0 * log10(max(1e-6, frame.level))
        val curMidi = if (frame.freq > 0.0 && frame.freq.isFinite() && !frame.noisy) midi(frame.freq, ref) else null

        if (clickEnabled) {
            val beat = elapsedSec * bpm / 60.0 - 4.0
            if (beat < -0.25) return -1
            var beatIdx = 0
            for (i in notes.indices) {
                if (notes[i].start <= beat + 0.15) beatIdx = i else break
            }
            if (curMidi != null) {
                val lo = max(cursor, beatIdx - 2)
                val hi = min(notes.lastIndex, beatIdx + 2)
                for (k in lo..hi) {
                    if (abs(curMidi - notes[k].key) <= 0.65) {
                        cursor = k
                        started = true
                        return cursor
                    }
                }
            }
            cursor = max(cursor, beatIdx)
            started = true
            return cursor
        }

        // Pure pitch-driven score following (free tempo)
        if (curMidi == null) {
            dipped = true
            prevDb = db
            return if (started) cursor else 0
        }
        if (db < prevDb - 5.5) {
            dipped = true
            prevDb = db
            return if (started) cursor else 0
        }
        val recovered = dipped && db > prevDb + 3.5
        prevDb = db

        if (!started) {
            val hi = min(notes.lastIndex, 2)
            for (k in 0..hi) {
                if (abs(curMidi - notes[k].key) <= 0.68) {
                    val c = (lookaheadHits[k] ?: 0) + 1
                    lookaheadHits[k] = c
                    if (c >= 2) {
                        cursor = k
                        started = true
                        holdOnCurrent = c
                        lookaheadHits.clear()
                        lastAdvanceSec = elapsedSec
                        dipped = false
                        return cursor
                    }
                }
            }
            return 0
        }

        val currentNote = notes[cursor]
        if (abs(curMidi - currentNote.key) <= 0.65) {
            holdOnCurrent++
            val nextNote = notes.getOrNull(cursor + 1)
            if (nextNote != null && nextNote.key == currentNote.key && recovered &&
                holdOnCurrent >= 4 && elapsedSec - lastAdvanceSec >= 0.14
            ) {
                cursor++
                holdOnCurrent = 1
                dipped = false
                lastAdvanceSec = elapsedSec
                lookaheadHits.clear()
                return cursor
            }
            if (recovered) dipped = false
            lookaheadHits.clear()
            return cursor
        }

        val maxAhead = min(notes.lastIndex, cursor + 4)
        for (k in cursor + 1..maxAhead) {
            if (abs(curMidi - notes[k].key) <= 0.65) {
                val hits = (lookaheadHits[k] ?: 0) + 1
                lookaheadHits[k] = hits
                val needed = if (k == cursor + 1) 2 else 4
                if (hits >= needed) {
                    cursor = k
                    holdOnCurrent = hits
                    dipped = false
                    lastAdvanceSec = elapsedSec
                    lookaheadHits.clear()
                    return cursor
                }
            }
        }
        return cursor
    }
}

data class Played(val first: Int, val end: Int, val pitch: Double)
data class Review(val pairs: List<Played?>, val extras: Int, val evaluatedCount: Int = pairs.size) {
    fun delta(index: Int, item: Note) = pairs[index]?.let { ((it.pitch - item.key) * 100).roundToInt() }
}

private fun median(x: List<Double>) = x.sorted()[x.size / 2]

// Detect before aligning. Silent frames and bow changes are independent of the score.
fun segment(frames: List<Frame>, ref: Int, splitDips: Boolean = true): List<Played> {
    if (frames.size < 6) return emptyList()
    val levels = frames.map { it.level }.sorted()
    val gate = max(0.0015, levels[levels.size * 9 / 10] * 0.035)
    val values = frames.map { if (it.freq > 0 && !it.noisy && it.level >= gate) midi(it.freq, ref) else null }
    val result = mutableListOf<Played>()
    var group = mutableListOf<Int>()
    var key = -1
    fun flush() {
        if (group.size >= 5 && (group.size >= 9 || group.count { frames[it].confidence >= 0.9f } >= 3)) {
            val trim = group.size / 5
            val pitch = median(group.subList(trim, group.size - trim).map { values[it]!! })
            result += Played(max(0, frames[group.first()].sample), frames[group.last()].sample + HOP, pitch)
        }
        group = mutableListOf()
    }
    for (i in values.indices) {
        if (values[i] == null) continue
        val smooth = median(values.subList(max(0, i - 2), min(values.size, i + 3)).filterNotNull())
        val label = smooth.roundToInt()
        if (group.isNotEmpty()) {
            val gap = i - group.last()
            val dip = splitDips && group.size >= 7 && i >= 4 && i + 4 < frames.size &&
                frames[i].level < 0.52 * min(frames[i - 4].level, frames[i + 4].level)
            if (gap > 4 || (label != key && abs(smooth - key) > 0.55) || dip) flush()
        }
        if (group.isEmpty()) key = label
        group.add(i)
    }
    flush()
    return result
}

// Prefix-aware Semi-Global Needleman-Wunsch alignment: allows stopping early without penalizing unplayed tail.
fun review(score: Score, frames: List<Frame>, ref: Int): Review {
    val notes = score.notes
    val played = segment(frames, ref, notes.zipWithNext().any { (a, b) -> a.key == b.key })
    val m = notes.size
    val n = played.size
    val cost = Array(m + 1) { i -> IntArray(n + 1) { j -> i + j } }
    fun diff(i: Int, j: Int) = if (notes[i - 1].key == played[j - 1].pitch.roundToInt()) 0 else 1
    for (i in 1..m) for (j in 1..n)
        cost[i][j] = minOf(cost[i - 1][j] + 1, cost[i][j - 1] + 1, cost[i - 1][j - 1] + diff(i, j))

    var iEnd = m
    if (n >= 4 && n < (m * 0.85).toInt()) {
        var best = cost[m][n]
        val minPrefix = min(m, max(n, (n * 0.8).toInt()))
        for (k in minPrefix..m) {
            if (cost[k][n] < best) {
                best = cost[k][n]
                iEnd = k
            }
        }
    }

    val matches = MutableList<Played?>(m) { null }
    var i = iEnd
    var j = n
    var extras = 0
    while (i > 0 || j > 0) when {
        i > 0 && j > 0 && cost[i][j] == cost[i - 1][j - 1] + diff(i, j) -> matches[--i] = played[--j]
        j > 0 && cost[i][j] == cost[i][j - 1] + 1 -> { extras++; j-- }
        else -> i--
    }
    return Review(matches, extras, iEnd)
}
