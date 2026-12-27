package com.lzx.violintrainer.audio

import java.io.StringReader
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.*
import org.xml.sax.helpers.DefaultHandler
import kotlin.math.*

/**
 * Tolerant MusicXML importer for violin practice:
 * - Accepts single-part AND multi-part MusicXML/MXL (automatically picks Violin / first treble part).
 * - Gracefully skips grace notes, secondary chord notes (keeps top melody note), and multi-voice backups.
 * - Rejects DOCTYPE/ENTITY XML injection safely.
 */
fun importScore(data: String, id: String, fallbackTitle: String = "导入乐谱"): Score {
    require(
        data.length in 1..4_000_000 &&
            !data.contains("<!DOCTYPE", true) &&
            !data.contains("<!ENTITY", true) &&
            '\u0000' !in data
    )
    val notes = mutableListOf<Note>()
    val bars = mutableListOf<Double>()
    var title = fallbackTitle
    var divisions = 1
    var beats = 4
    var unit = 4
    var keyFifths = 0
    var elapsed = 0.0
    var cursor = 0.0
    var parts = 0
    var firstBar = 1
    var depth = 0
    var duration = 0
    var step = -1
    var octave = -1
    var alter = 0
    var rest = false
    var tied = false
    var grace = false
    var chord = false
    var voice = ""
    var primaryVoice = ""
    var inNote = false
    var inBar = false
    var inBackupOrForward = false
    var forwardDur = 0
    var pulse = 0
    var detectedTempo = 96
    val text = StringBuilder()

    val handler = object : DefaultHandler() {
        override fun resolveEntity(publicId: String?, systemId: String?): InputSource =
            throw SAXException("External reference")

        override fun startElement(uri: String?, local: String?, q: String, a: Attributes) {
            require(++depth <= 48)
            if (depth == 1) require(q == "score-partwise")
            text.clear()
            when (q) {
                "part" -> parts++
                "measure" -> if (parts == 1 && bars.size < 400) {
                    cursor = 0.0
                    inBar = true
                    primaryVoice = ""
                    if (bars.isEmpty()) firstBar = a.getValue("number")?.toIntOrNull()?.coerceIn(0, 9999) ?: 1
                }
                "note" -> if (parts == 1 && inBar) {
                    inNote = true
                    step = -1; octave = -1; alter = 0; duration = 0
                    rest = false; tied = false; grace = false; chord = false; voice = ""
                }
                "backup", "forward" -> if (parts == 1 && inBar) {
                    inBackupOrForward = true; forwardDur = 0
                }
                "chord" -> if (inNote) chord = true
                "grace" -> if (inNote) grace = true
                "rest" -> if (inNote) rest = true
                "tie" -> if (inNote && a.getValue("type") == "stop") tied = true
                "sound" -> {
                    a.getValue("tempo")?.toDoubleOrNull()?.roundToInt()?.let {
                        if (it in 30..240) detectedTempo = it
                    }
                }
            }
        }

        override fun characters(c: CharArray, start: Int, length: Int) {
            text.append(c, start, length)
        }

        override fun endElement(uri: String?, local: String?, q: String) {
            depth--
            val t = text.toString().trim()
            when (q) {
                "work-title", "movement-title" -> if (t.isNotEmpty() && title == fallbackTitle) {
                    title = t.replace(Regex("\\s+"), " ").take(48)
                }
                "divisions" -> if (parts == 1) divisions = t.toIntOrNull()?.coerceIn(1, 100000) ?: divisions
                "fifths" -> if (parts == 1 && bars.isEmpty()) keyFifths = t.toIntOrNull()?.coerceIn(-7, 7) ?: 0
                "beats" -> if (parts == 1) beats = t.toIntOrNull()?.coerceIn(1, 32) ?: beats
                "beat-type" -> if (parts == 1) {
                    val u = t.toIntOrNull()
                    if (u in listOf(1, 2, 4, 8, 16, 32)) unit = u!!
                }
                "voice" -> if (inNote) voice = t
                "step" -> if (inNote) step = listOf("C", "D", "E", "F", "G", "A", "B").indexOf(t)
                "alter" -> if (inNote) alter = t.toDoubleOrNull()?.roundToInt()?.coerceIn(-2, 2) ?: 0
                "octave" -> if (inNote) octave = t.toIntOrNull()?.coerceIn(2, 8) ?: -1
                "duration" -> {
                    if (inNote) duration = t.toIntOrNull() ?: 0
                    else if (inBackupOrForward) forwardDur = t.toIntOrNull() ?: 0
                }
                "backup" -> if (parts == 1 && inBar) {
                    inBackupOrForward = false
                    cursor = max(0.0, cursor - forwardDur.toDouble() / divisions)
                }
                "forward" -> if (parts == 1 && inBar) {
                    inBackupOrForward = false
                    cursor += forwardDur.toDouble() / divisions
                }
                "note" -> if (parts == 1 && inNote) {
                    inNote = false
                    if (!grace && duration > 0) {
                        val len = duration.toDouble() / divisions
                        if (primaryVoice.isEmpty() && voice.isNotEmpty()) primaryVoice = voice
                        val sameVoice = primaryVoice.isEmpty() || voice.isEmpty() || voice == primaryVoice
                        if (sameVoice && len in 0.02..64.0) {
                            if (!rest && step >= 0 && octave >= 0 && notes.size < 3200) {
                                val key = (octave + 1) * 12 + listOf(0, 2, 4, 5, 7, 9, 11)[step] + alter
                                if (key in 48..105) {
                                    if (chord) {
                                        // Keep the upper melody voice in double-stops/chords
                                        val prior = notes.lastOrNull()
                                        if (prior != null && abs(prior.start - (elapsed + cursor - len)) < 0.01 && key > prior.key) {
                                            notes[notes.lastIndex] = prior.copy(key = key)
                                        }
                                    } else {
                                        val prior = notes.lastOrNull()
                                        if (tied && prior != null && prior.key == key &&
                                            abs(prior.start + prior.length - (elapsed + cursor)) < 0.02
                                        ) {
                                            notes[notes.lastIndex] = prior.copy(length = prior.length + len)
                                        } else {
                                            notes += Note(bars.size + 1, cursor + 1.0, len, key, elapsed + cursor)
                                        }
                                    }
                                }
                            }
                            if (!chord) cursor += len
                        }
                    }
                }
                "measure" -> if (parts == 1 && inBar) {
                    val expected = beats * 4.0 / unit
                    val width = if (cursor > 0.01) min(64.0, cursor) else expected
                    bars += width
                    elapsed += width
                    inBar = false
                    val p = if (expected % 1.0 == 0.0 && expected in 2.0..8.0) expected.toInt() else 1
                    pulse = if (pulse == 0 || pulse == p) p else 1
                }
            }
            text.clear()
        }
    }

    val parser = SAXParserFactory.newInstance().newSAXParser()
    parser.parse(InputSource(StringReader(data)), handler)
    require(notes.isNotEmpty() && bars.isNotEmpty())
    return Score(id, title, detectedTempo, notes, bars, if (pulse > 0) pulse else 4, firstBar, keyFifths)
}

data class Passage(
    val from: Int,
    val to: Int,
    val index: Int,
    val last: Int,
    val avgAbsCents: Int = 0,
    val badCount: Int = 0,
    val totalCount: Int = 0
)

// Rank clusters of repeated intonation errors ("most disastrous passage"), not isolated single glitches.
fun trouble(score: Score, r: Review, size: Int): Passage? {
    val good = score.notes.indices.filter { abs(r.delta(it, score.notes[it]) ?: 999) <= 50 }
    var best = 0.0
    var range: Passage? = null
    for ((i, k) in good.withIndex()) {
        val first = r.pairs[k]!!.first
        var loss = 0.0
        var bad = 0
        var absSum = 0
        var end = first
        for (j in i until good.size) {
            val n = good[j]
            val v = r.pairs[n]!!
            if (v.first - first > RATE * 8 || v.first - end > RATE * 2.2 || j - i >= 14) break
            end = v.end
            val cents = abs(r.delta(n, score.notes[n])!!)
            absSum += cents
            if (cents > 10) {
                bad++
                loss += min(35, cents - 10)
            }
            val count = j - i + 1
            if (count < 3 || bad < 2) continue
            val rank = loss / sqrt(count.toDouble())
            if (rank > best) {
                best = rank
                range = Passage(
                    from = max(0, first - RATE * 3 / 4),
                    to = min(size, min(end, first + RATE * 9) + RATE * 3 / 4),
                    index = k,
                    last = n,
                    avgAbsCents = (absSum.toDouble() / count).roundToInt(),
                    badCount = bad,
                    totalCount = count
                )
            }
        }
    }
    return range
}

/**
 * Accept plain MusicXML or compressed MXL (zip). No zip entry extracted to disk.
 */
fun readSheet(stream: java.io.InputStream): String = stream.buffered().use { src ->
    var remaining = 4_000_000
    fun read(input: java.io.InputStream): String {
        val buf = ByteArray(8192)
        val out = java.io.ByteArrayOutputStream()
        while (true) {
            val count = input.read(buf)
            if (count < 0) break
            remaining -= count
            require(remaining >= 0)
            out.write(buf, 0, count)
        }
        return out.toString("UTF-8")
    }
    src.mark(4)
    val zipped = src.read() == 80 && src.read() == 75
    src.reset()
    val xml = if (!zipped) {
        read(src)
    } else {
        java.util.zip.ZipInputStream(src).use { zip ->
            var body: String? = null
            var entries = 0
            while (true) {
                val entry = zip.nextEntry ?: break
                require(++entries <= 64)
                val text = read(zip)
                if (!entry.name.startsWith("META-INF/") && text.contains("<score-partwise")) {
                    if (body == null) body = text
                }
            }
            requireNotNull(body)
        }
    }
    xml.removePrefix("\uFEFF")
        .replace(Regex("""<!DOCTYPE\s+score-partwise\s+(?:PUBLIC|SYSTEM)\s+[^\[<>]+>"""), "")
}

data class Rating(val matched: Int, val evaluated: Int, val intonation: Int?, val rhythm: Int?)

fun rating(score: Score, r: Review): Rating {
    val matched = score.notes.indices.filter { abs(r.delta(it, score.notes[it]) ?: 999) <= 50 }
    val evaluated = r.evaluatedCount.coerceIn(1, score.notes.size)
    val playedTotal = r.pairs.count { it != null } + r.extras
    if (matched.size < 0.55 * max(evaluated, playedTotal)) {
        return Rating(matched.size, evaluated, null, null)
    }
    val tuned = matched.count { abs(r.delta(it, score.notes[it])!!) <= 10 }
    val ratios = matched.zipWithNext().mapNotNull { (a, b) ->
        val beats = score.notes[b].start - score.notes[a].start
        if (beats <= 0 || beats > 3) null else (r.pairs[b]!!.first - r.pairs[a]!!.first) / beats
    }.sorted()
    val rhythm = if (ratios.size < 4) null else {
        val base = ratios[ratios.size / 2]
        (100.0 * ratios.count { abs(it - base) <= base * 0.2 } / ratios.size).roundToInt()
    }
    return Rating(matched.size, evaluated, (100.0 * tuned / matched.size).roundToInt(), rhythm)
}

fun focused(score: Score, first: Int, last: Int, bpm: Int): Score? {
    val widths = score.widths.ifEmpty { List(score.notes.last().bar) { 4.0 } }
    if (first < 1 || last > widths.size || first > last) return null
    val offset = widths.take(first - 1).sum()
    val part = score.notes.filter { it.bar in first..last }.map {
        it.copy(bar = it.bar - first + 1, start = it.start - offset)
    }
    if (part.isEmpty()) return null
    return Score(
        "drill",
        "第 ${score.firstBar + first - 1}–${score.firstBar + last - 1} 小节",
        bpm,
        part,
        widths.subList(first - 1, last),
        score.pulseCount,
        score.firstBar + first - 1,
        score.keyFifths
    )
}
