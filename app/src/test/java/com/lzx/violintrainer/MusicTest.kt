package com.lzx.violintrainer

import com.lzx.violintrainer.audio.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.*

class MusicTest {
    private val root = if (File("app/src").exists()) File("app") else File(".")
    private fun read(id: String): Score {
        val file = if (id == "Ode") "ode_to_joy.csv" else "kreutzer.csv"
        return score(id, id, File(root, "src/main/assets/$file").readText())
    }

    @Test fun tuningAndSolfege() {
        assertEquals(69, target(midi(443.0, 442), 0))
        assertEquals(62, target(midi(440.0, 442), 62))
        assertEquals("F♯4", name(target(midi(372.0, 442), -1)))
        assertEquals("La", solfege(69))
        assertEquals("Do", solfege(60))
        assertEquals("Re", solfege(62))
        assertEquals("Mi", solfege(64))
        assertEquals("Fa", solfege(65))
        assertEquals("Sol", solfege(67))
        assertEquals("Si", solfege(71))
        assertEquals(0.0, midi(442.0, 442) - 69, 0.0001)
        assertEquals(7.85, 100 * (midi(442.0, 440) - 69), 0.1)
        for (note in strings + listOf(58, 66, 71, 85)) {
            val y = Detector()
            val f = hz(note.toDouble(), 442)
            val tone = (0..12).map { block ->
                y.add(ShortArray(HOP) { n ->
                    (10000 * sin(2 * PI * f * (block * HOP + n) / RATE)).toInt().toShort()
                })
            }.last()
            assertEquals(note.toDouble(), midi(tone.freq, 442), 0.06)
        }
    }

    @Test fun inclusiveLimits() {
        for (sign in listOf(-1, 1)) {
            assertTrue(inTune(5 * sign, 5))
            assertFalse(inTune(6 * sign, 5))
            assertTrue(inTune(10 * sign, 10))
            assertFalse(inTune(11 * sign, 10))
        }
    }

    @Test fun displayRejectsShortErrorsButFollowsAChange() {
        val meter = DisplayPitch()
        fun feed(hz: Double) = meter.update(Frame(0, hz, 0.1), 442)
        repeat(10) { feed(442.0) }
        repeat(2) { assertEquals(69.0, feed(884.0)!!, 1e-5) }
        repeat(5) { feed(442.0) }
        repeat(2) { feed(663.0) }
        assertEquals(76.0, feed(663.0)!!, 0.05)
        repeat(9) { assertNotNull(feed(0.0)) }
        assertNull(feed(0.0))
        repeat(5) { feed(442.0) }
        repeat(30) { feed(hz(69.08, 442)) }
        assertEquals(69.08, feed(hz(69.08, 442))!!, 0.002)
    }

    @Test fun silence() {
        val y = Detector()
        val silent = List(50) { y.add(ShortArray(HOP)) }
        assertTrue(segment(silent, 442).isEmpty())
        assertEquals(56, review(read("Ode"), silent, 442).pairs.count { it == null })
    }

    @Test fun timeAndPitch() {
        val ode = read("Ode")
        assertEquals(56, ode.notes.size)
        assertEquals(64.0, ode.notes.sumOf { it.length }, 0.0)
        assertEquals(2.0, ode.notes.single { it.start == 47.0 }.length, 0.0)
        assertEquals(listOf(32, 32, 24, 4), listOf("A", "B", "C", "D").map { read(it).notes.size })
        for (id in listOf("A", "B", "C", "D", "Ode")) {
            val song = read(id)
            var time = 0
            val frames = song.notes.flatMap { note ->
                List((note.length * 50).toInt()) { Frame(time++ * HOP, hz(note.key.toDouble(), 442), 0.1) } +
                    List(6) { Frame(time++ * HOP, 0.0, 0.0) }
            }
            val r = review(song, frames, 442)
            assertTrue(song.notes.indices.all { r.delta(it, song.notes[it]) == 0 })
            assertEquals(0, r.extras)
        }
    }

    @Test fun scoreFollowerTracksFreeTempoAndRepeatedNotes() {
        val notes = listOf(
            Note(1, 1.0, 1.0, 62, 0.0),
            Note(1, 2.0, 1.0, 64, 1.0),
            Note(1, 3.0, 1.0, 66, 2.0),
            Note(1, 4.0, 1.0, 66, 3.0),
            Note(2, 1.0, 1.0, 67, 4.0)
        )
        val follower = ScoreFollower(notes, 80, false)
        var cur = -1
        for (i in 0..5) cur = follower.update(Frame(i * HOP, hz(62.05, 442), 0.1), 442, i * 0.02)
        assertEquals(0, cur)
        for (i in 6..11) cur = follower.update(Frame(i * HOP, hz(64.0, 442), 0.1), 442, i * 0.02)
        assertEquals(1, cur)
        for (i in 12..17) cur = follower.update(Frame(i * HOP, hz(66.0, 442), 0.1), 442, i * 0.02)
        assertEquals(2, cur)
        // Energy dip + recovery for repeated F#4
        follower.update(Frame(20 * HOP, hz(66.0, 442), 0.01), 442, 0.44)
        cur = follower.update(Frame(21 * HOP, hz(66.0, 442), 0.1), 442, 0.48)
        assertEquals(3, cur)
        for (i in 22..25) cur = follower.update(Frame(i * HOP, hz(67.0, 442), 0.1), 442, i * 0.02)
        assertEquals(4, cur)
    }

    @Test fun prefixSemiGlobalAlignmentScoresPartialTake() {
        val song = read("Ode")
        var time = 0
        // Play only the first 12 notes of 56-note Ode to Joy (stop early!)
        val frames = song.notes.take(12).flatMap { note ->
            List(25) { Frame(time++ * HOP, hz(note.key + 0.03, 442), 0.1) } +
                List(6) { Frame(time++ * HOP, 0.0, 0.0) }
        }
        val r = review(song, frames, 442)
        val grade = rating(song, r)
        assertEquals(12, r.evaluatedCount)
        assertEquals(100, grade.intonation)
        assertEquals(12, grade.matched)
    }

    @Test fun harmonicLockRejectsLowRumbleAndUnrelatedTones() {
        fun test(freq: Double, noise: Double, key: Int): Double? {
            val det = Ensemble()
            val meter = DisplayPitch(true)
            var reading: Double? = null
            for (j in 0..35) {
                val block = ShortArray(HOP) { i ->
                    val t = 2 * PI * (j * HOP + i) / RATE
                    // Simulate strong 110Hz cello/bass rumble + distant brass + near-field violin harmonics
                    val violin = if (freq > 0) (4600 * sin(t * freq) + 3400 * sin(t * freq * 2) + 2600 * sin(t * freq * 3) + 1800 * sin(t * freq * 4)) else 0.0
                    val lowRumble = 9500 * sin(t * 110.0)
                    val rival = 6000 * sin(t * noise)
                    (violin + lowRumble + rival).toInt().coerceIn(-32767, 32767).toShort()
                }
                reading = meter.update(det.add(block, 442, key), 442)
            }
            return reading
        }
        assertNull(test(0.0, 523.25, 69))
        for (key in strings) {
            val goal = hz(key + 0.16, 442)
            assertEquals(key + 0.16, test(goal, 523.25, key)!!, 0.05)
        }
    }

    @Test fun reviewPassageNeedsSeveralSupportedErrors() {
        val song = read("Ode")
        val none = Review(List(song.notes.size) { null }, 0)
        assertNull(trouble(song, none, 10 * RATE))
        val matches = song.notes.mapIndexed { i, n -> Played(i * RATE, (i + 1) * RATE, n.key + if (i in 3..6) 0.23 else 0.01) }
        val p = trouble(song, Review(matches, 0), matches.size * RATE)!!
        assertEquals(3, p.index)
        assertEquals(6, p.last)
        assertTrue(p.avgAbsCents >= 20)
        assertEquals(4, p.badCount)
        assertTrue(p.from >= 0 && p.to <= matches.size * RATE)
        assertNull(trouble(song, Review(matches.map { it.copy(pitch = it.pitch + 12) }, 0), matches.size * RATE))
    }

    @Test fun importKeepsTimingHandlesChordsAndRejectsExternalResources() {
        val xml = """<score-partwise><part><measure number="33"><attributes><divisions>4</divisions></attributes><note><rest/><duration>4</duration></note><note><pitch><step>G</step><octave>4</octave></pitch><duration>12</duration></note><note><chord/><pitch><step>D</step><octave>5</octave></pitch><duration>12</duration></note></measure></part></score-partwise>"""
        val bytes = java.io.ByteArrayOutputStream()
        java.util.zip.ZipOutputStream(bytes).use {
            it.putNextEntry(java.util.zip.ZipEntry("sheet.xml"))
            it.write(xml.toByteArray())
        }
        val song = importScore(readSheet(bytes.toByteArray().inputStream()), "sample")
        assertEquals(33, song.number(0))
        // Should pick the upper melody voice (D5 = 74) from chord
        assertEquals(74, song.notes.single().key)
        assertEquals(1.0, song.notes.single().start, 0.001)
        assertTrue(runCatching { importScore("<!DOCTYPE a>" + xml, "bad") }.isFailure)
        assertTrue(runCatching { importScore("<!ENTITY x 'y'>" + xml, "bad") }.isFailure)
    }

    @Test fun independentRepractice() {
        val piece = read("Ode").copy(firstBar = 33)
        val drill = focused(piece, 2, 3, 72)!!
        assertEquals(34, drill.number(0))
        assertEquals(0.0, drill.notes.first().start, 0.001)
        assertEquals(2, drill.widths.size)
        assertNull(focused(piece, 8, 4, 72))
        val pairs = drill.notes.map { Played((it.start * RATE).toInt(), ((it.start + it.length) * RATE).toInt(), it.key + 0.02) }
        assertEquals(100, rating(drill, Review(pairs, 0)).intonation)
        assertEquals(100, rating(drill, Review(pairs, 0)).rhythm)
        assertNull(rating(drill, Review(pairs, 20)).intonation)
    }

    @Test fun recordedTakesAndRehearsalDemos() {
        val demoRoot = File(root, "../../demo").takeIf { it.exists() } ?: File(root, "../demo")
        val files = (1..3).map { File(demoRoot, "Demo$it.m4a") }
        assumeTrue(files.all { it.exists() } && System.getenv("CHECK_VIOLIN_DEMOS") == "1")
        fun decode(f: File): List<ShortArray> {
            val p = ProcessBuilder(
                "ffmpeg", "-loglevel", "error", "-i", f.absolutePath,
                "-ar", "16000", "-ac", "1", "-f", "s16le", "-"
            ).redirectError(ProcessBuilder.Redirect.INHERIT).start()
            val buf = ByteBuffer.wrap(p.inputStream.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
            assertEquals(0, p.waitFor())
            return List(buf.remaining() / 2 / HOP) { ShortArray(HOP) { buf.short } }
        }

        val raw1 = decode(files[0]).let { blocks -> val y = Detector(); blocks.map { y.add(it) } }
        val first = segment(raw1, 442)
        assertEquals(strings, first.take(4).map { it.pitch.roundToInt() })

        val raw2 = decode(files[1]).let { blocks -> val y = Detector(); blocks.map { y.add(it) } }
        val raw3 = decode(files[2]).let { blocks -> val y = Detector(); blocks.map { y.add(it) } }
        fun stats(id: String, frames: List<Frame>): Int {
            val song = read(id)
            val r = review(song, frames, 442)
            val match = song.notes.indices.count { abs(r.delta(it, song.notes[it]) ?: 999) < 50 }
            println("$id $match/${song.notes.size}, extras=${r.extras}")
            return match
        }
        val matches = mutableListOf(stats("Ode", raw2))
        listOf(0..10, 11..21, 22..36, 37..53).forEachIndexed { i, range ->
            matches.add(stats("ABCD"[i].toString(), raw3.filter { it.sample / RATE in range }))
        }
        assertTrue(matches.zip(listOf(47, 26, 26, 20, 3)).all { (m, min) -> m >= min })

        // Verify NearField Ensemble anti-interference engine on real noisy rehearsal recordings (Demo4-7)
        for (name in listOf("Demo4-碟中谍-28 开始.m4a", "Demo5-碟中谍-1 开始.m4a", "Demo6-寻一夜星光-9 开始.m4a", "Demo7-寻一夜星光-弦乐 33-53.m4a")) {
            val f = File(demoRoot, name)
            if (!f.exists()) continue
            val blocks = decode(f).take(1500) // first 30s
            val ens = Ensemble()
            val meter = DisplayPitch(true)
            val shown = blocks.mapNotNull { meter.update(ens.add(it, 442, -1), 442) }
            val jumps = shown.zipWithNext { a, b -> 100 * abs(a - b) }
            val jumpRate = if (jumps.isEmpty()) 100.0 else jumps.count { it > 150.0 } * 100.0 / jumps.size
            val validPct = shown.size * 100.0 / blocks.size
            println("Kotlin NearField $name: valid=${"%.1f".format(validPct)}% jump>150c=${"%.1f".format(jumpRate)}%")
            assertTrue("Expected >=30% valid frames on $name, got $validPct", validPct >= 30.0)
            assertTrue("Expected <10% big jumps on $name, got $jumpRate", jumpRate < 10.0)
        }
    }

    @Test fun scalesAndArpeggiosBuildAndSynthesizeCleanly() {
        for (k in Scales.majorKeys) {
            val sc1 = Scales.buildScore(k, Scales.Pattern.MAJOR, 1, 60)
            assertEquals(15, sc1.notes.size)
            assertEquals(k.tonicMidi, sc1.notes.first().key)
            assertEquals(k.tonicMidi + 12, sc1.notes[7].key)
            assertEquals(k.tonicMidi, sc1.notes.last().key)

            val sc2 = Scales.buildScore(k, Scales.Pattern.MAJOR, 2, 72)
            assertEquals(29, sc2.notes.size)
            assertEquals(k.tonicMidi + 24, sc2.notes[14].key)

            val arp = Scales.buildScore(k, Scales.Pattern.ARPEGGIO, 1, 60)
            assertEquals(7, arp.notes.size)
            assertEquals(4, arp.notes[1].key - arp.notes[0].key)
        }
        for (k in Scales.minorKeys) {
            val mel = Scales.buildScore(k, Scales.Pattern.MINOR_MELODIC, 1, 60)
            assertEquals(15, mel.notes.size)
            assertEquals(9, mel.notes[5].key - mel.notes[0].key)
            assertEquals(11, mel.notes[6].key - mel.notes[0].key)
            assertEquals(10, mel.notes[8].key - mel.notes[0].key)
            assertEquals(8, mel.notes[9].key - mel.notes[0].key)

            val minArp = Scales.buildScore(k, Scales.Pattern.ARPEGGIO, 1, 60)
            assertEquals(3, minArp.notes[1].key - minArp.notes[0].key)
        }

        val gMaj = Scales.buildScore(Scales.majorKeys.first(), Scales.Pattern.MAJOR, 1, 60)
        val pcm = Scales.renderPlayAlongPcm(gMaj, 60, 442, true)
        assertTrue(pcm.size > RATE * 15)
        // Verify non-silent audio output with safe headroom (no clipping)
        val peak = pcm.maxOf { abs(it.toInt()) }
        assertTrue("Expected audible peak, got $peak", peak in 4000..30000)
    }

    @Test fun localMusicXmlSmokeTest() {
        val dir = System.getenv("LOCAL_SCORE_TESTS") ?: return
        for (file in File(dir).listFiles().orEmpty().filter { it.extension == "musicxml" }) {
            val song = importScore(readSheet(file.inputStream()), "test")
            println("XML ${file.name}: ${song.firstBar} + ${song.widths.size} measures, ${song.notes.size} targets")
            assertTrue(song.notes.zipWithNext().all { (a, b) -> a.start < b.start })
        }
    }
}
