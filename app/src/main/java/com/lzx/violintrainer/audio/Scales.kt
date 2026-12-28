package com.lzx.violintrainer.audio

import kotlin.math.*

/**
 * Violin Scales & Arpeggios library for Android (12 Major + 7 Natural/Melodic Minor, 1-2 octaves + Arpeggio)
 * with warm bowed-string style companion playback & continuous tonic Drone synthesis.
 */
object Scales {
    data class KeySpec(
        val id: String,
        val label: String,
        val tonicMidi: Int,
        val fifths: Int,
        val tip: String,
        val isMinor: Boolean = false
    ) {
        val droneMidi: Int get() = if (tonicMidi >= 67) tonicMidi - 12 else tonicMidi
    }

    val majorKeys = listOf(
        KeySpec("G", "G 大调", 55, 1, "1 个升号 (F♯) · G 弦空弦起，2-3 指贴紧"),
        KeySpec("D", "D 大调", 62, 2, "2 个升号 (F♯, C♯) · D/A 弦 2-3 指贴紧"),
        KeySpec("A", "A 大调", 57, 3, "3 个升号 (F♯, C♯, G♯) · G 弦一指起"),
        KeySpec("C", "C 大调", 60, 0, "无升降号 · 注意 D/A 弦 1-2 指半音贴紧"),
        KeySpec("F", "F 大调", 65, -1, "1 个降号 (B♭) · A 弦低一指 B♭"),
        KeySpec("Bb", "B♭ 大调", 58, -2, "2 个降号 (B♭, E♭) · G 弦低二指起"),
        KeySpec("E", "E 大调", 64, 4, "4 个升号 (F♯, C♯, G♯, D♯)"),
        KeySpec("Eb", "E♭ 大调", 63, -3, "3 个降号 (B♭, E♭, A♭) · D 弦低一指起"),
        KeySpec("Ab", "A♭ 大调", 56, -4, "4 个降号 (B♭, E♭, A♭, D♭)"),
        KeySpec("B", "B 大调", 59, 5, "5 个升号 · G 弦高二指起"),
        KeySpec("Db", "D♭ 大调", 61, -5, "5 个降号 · 全降指位"),
        KeySpec("Gb", "G♭ 大调", 66, -6, "6 个降号 · 注意半音关系")
    )

    val minorKeys = listOf(
        KeySpec("Am", "a 小调", 57, 0, "旋律小调上行升 F♯、G♯，下行还原", true),
        KeySpec("Dm", "d 小调", 62, -1, "旋律小调上行还原 B♮ 升 C♯", true),
        KeySpec("Gm", "g 小调", 55, -2, "G 弦空弦起，上行还原 E♮ 升 F♯", true),
        KeySpec("Em", "e 小调", 64, 1, "旋律小调上行升 C♯、D♯", true),
        KeySpec("Cm", "c 小调", 60, -3, "3 个降号，上行还原 A♮、B♮", true),
        KeySpec("Bm", "b 小调", 59, 2, "2 个升号，上行升 G♯、A♯", true),
        KeySpec("F#m", "f♯ 小调", 66, 3, "3 个升号，上行升 D♯、E♯", true)
    )

    enum class Pattern(val label: String) {
        MAJOR("大调音阶"),
        MINOR_MELODIC("旋律小调"),
        MINOR_NATURAL("自然小调"),
        ARPEGGIO("主三和弦琶音")
    }

    fun buildScore(spec: KeySpec, pattern: Pattern, octaves: Int = 1, bpm: Int = 60): Score {
        val majorUp = intArrayOf(0, 2, 4, 5, 7, 9, 11)
        val natMinor = intArrayOf(0, 2, 3, 5, 7, 8, 10)
        val melMinor = intArrayOf(0, 2, 3, 5, 7, 9, 11)
        val arpMaj = intArrayOf(0, 4, 7)
        val arpMin = intArrayOf(0, 3, 7)

        val midis = mutableListOf<Int>()
        if (pattern == Pattern.ARPEGGIO) {
            val pat = if (spec.isMinor) arpMin else arpMaj
            for (o in 0 until octaves) for (s in pat) midis.add(spec.tonicMidi + o * 12 + s)
            midis.add(spec.tonicMidi + octaves * 12)
            for (i in midis.size - 2 downTo 0) midis.add(midis[i])
        } else {
            val up = when (pattern) {
                Pattern.MAJOR -> majorUp
                Pattern.MINOR_MELODIC -> melMinor
                else -> natMinor
            }
            val dn = if (pattern == Pattern.MAJOR) majorUp else natMinor
            for (o in 0 until octaves) for (s in up) midis.add(spec.tonicMidi + o * 12 + s)
            midis.add(spec.tonicMidi + octaves * 12)
            for (o in octaves - 1 downTo 0) for (i in 6 downTo 0) midis.add(spec.tonicMidi + o * 12 + dn[i])
        }

        val notes = mutableListOf<Note>()
        var beatPos = 0.0
        for ((idx, k) in midis.withIndex()) {
            val len = if (idx == midis.lastIndex) {
                val rem = 4.0 - (beatPos % 4.0)
                if (rem in 1.0..4.0) rem else 2.0
            } else 1.0
            val bar = (beatPos / 4.0).toInt() + 1
            val beatInBar = (beatPos % 4.0) + 1.0
            notes.add(Note(bar, beatInBar, len, k, beatPos))
            beatPos += len
        }
        val barCount = notes.last().bar
        val widths = List(barCount) { 4.0 }
        return Score(
            id = "scale-${spec.id}-${pattern.name}-$octaves",
            title = "${spec.label} · ${pattern.label}（${octaves}八度）",
            tempo = bpm,
            notes = notes,
            widths = widths,
            pulseCount = 4,
            firstBar = 1,
            keyFifths = spec.fifths
        )
    }

    /**
     * Synthesize a warm, gentle violin/woodwind-like companion sequence for the given scale score.
     * Plays 4 soft count-in ticks followed by each scale note in tune at A4 = ref.
     */
    fun renderPlayAlongPcm(score: Score, bpm: Int, ref: Int, countIn: Boolean = true): ShortArray {
        val spb = 60.0 / bpm
        val leadBeats = if (countIn) 4.0 else 0.0
        val totalBeats = leadBeats + score.notes.last().start + score.notes.last().length + 0.35
        val totalSamples = (totalBeats * spb * RATE).roundToInt()
        val buf = ShortArray(totalSamples)

        // 4 gentle woodblock count-in clicks
        if (countIn) {
            for (b in 0 until 4) {
                val startS = (b * spb * RATE).roundToInt()
                val accent = b == 0
                val freq = if (accent) 1320.0 else 920.0
                val clickLen = (0.035 * RATE).toInt()
                for (i in 0 until clickLen) {
                    val idx = startS + i
                    if (idx >= buf.size) break
                    val t = i.toDouble() / RATE
                    val v = sin(2.0 * PI * freq * t) * exp(-t * 140.0) * (if (accent) 13000 else 9000)
                    buf[idx] = v.roundToInt().coerceIn(-32767, 32767).toShort()
                }
            }
        }

        // Warm bowed-string tone per note (1st..4th harmonics + smooth attack/release + soft legato separation)
        for (n in score.notes) {
            val startS = ((leadBeats + n.start) * spb * RATE).roundToInt()
            val durS = max(1, ((n.length * spb - 0.03) * RATE).roundToInt())
            val f = hz(n.key.toDouble(), ref)
            val atk = min(durS / 4.0, 0.045 * RATE)
            val rel = min(durS / 3.0, 0.07 * RATE)
            for (i in 0 until durS) {
                val idx = startS + i
                if (idx >= buf.size) break
                val env = min(1.0, min(i / max(1.0, atk), (durS - i) / max(1.0, rel)))
                val ph = 2.0 * PI * f * i / RATE
                // Warm string harmonic recipe (gentle rolloff, zero harsh buzz)
                val wave = 0.62 * sin(ph) + 0.24 * sin(2.0 * ph) + 0.10 * sin(3.0 * ph) + 0.04 * sin(4.0 * ph)
                val sample = (buf[idx].toInt() + (8800.0 * env * wave).roundToInt()).coerceIn(-32767, 32767)
                buf[idx] = sample.toShort()
            }
        }
        return buf
    }
}
