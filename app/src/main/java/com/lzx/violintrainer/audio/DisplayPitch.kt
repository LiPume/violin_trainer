package com.lzx.violintrainer.audio

import kotlin.math.abs

fun inTune(cents: Int, tolerance: Int) = abs(cents) <= tolerance

/** Display only. Retain raw pitch frames for recording, transcription and review. */
class DisplayPitch {
    private val recent = ArrayDeque<Double>(5)
    private var pitch: Double? = null
    private var quiet = 0

    // At 20 ms per hop a five-frame median rejects one or two isolated octave errors.
    // Smooth only small movements. Never interpolate through intervening notes.
    fun update(frame: Frame, reference: Int): Double? {
        if (frame.freq <= 0 || !frame.freq.isFinite() || frame.confidence < .78f) {
            quiet++
            if (quiet >= 4) recent.clear()
            if (quiet >= 10) pitch = null
            return pitch
        }
        quiet = 0
        if (recent.size == 5) recent.removeFirst()
        recent.addLast(midi(frame.freq, reference))
        if (recent.size < 3) return pitch
        val median = recent.sorted()[recent.size / 2]
        val last = pitch
        pitch = if (last == null || abs(median - last) >= .45) median else {
            val alpha = if (abs(median - last) > .12) .48 else .20
            last + alpha * (median - last)
        }
        return pitch
    }
}
