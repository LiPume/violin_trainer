package com.lzx.violintrainer.audio

import kotlin.math.abs

fun inTune(cents: Int, tolerance: Int) = abs(cents) <= tolerance

/**
 * Display-layer pitch stabilizer with Track-Lock anti-interference mode.
 * Retain raw pitch frames for recording, transcription and review.
 */
class DisplayPitch(private val rehearsal: Boolean = false) {
    private val recent = ArrayDeque<Double>(5)
    private val candBuf = ArrayDeque<Double>(5)
    private var pitch: Double? = null
    private var quiet = 0
    var noisy: Boolean = false
        private set

    fun update(frame: Frame, reference: Int): Double? {
        if (rehearsal) return trackLock(frame, reference)
        noisy = frame.noisy
        if (frame.freq <= 0 || !frame.freq.isFinite() || frame.confidence < 0.78f) {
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
        pitch = if (last == null || abs(median - last) >= 0.45) {
            median
        } else {
            val alpha = if (abs(median - last) > 0.12) 0.48 else 0.20
            last + alpha * (median - last)
        }
        return pitch
    }

    // Track-Lock 3-frame confirmation state machine (matches NearFieldV3 benchmark).
    // Rejects isolated 1-2 frame ensemble interference and holds reading briefly during noisy frames.
    private fun trackLock(frame: Frame, reference: Int): Double? {
        val valid = frame.freq > 0.0 && frame.freq.isFinite() && !frame.noisy
        if (!valid) {
            noisy = frame.noisy
            quiet++
            if (quiet >= 8) {
                pitch = null
                candBuf.clear()
            }
            return if (quiet <= 3) pitch else null
        }
        noisy = false
        val m = midi(frame.freq, reference)
        val old = pitch
        if (old == null) {
            if (candBuf.size == 5) candBuf.removeFirst()
            candBuf.addLast(m)
            val cluster = candBuf.filter { abs(it - m) < 0.55 }.sorted()
            if (cluster.size >= 3) {
                pitch = cluster[cluster.size / 2]
                quiet = 0
            }
        } else if (abs(m - old) < 0.60) {
            val alpha = if (abs(m - old) > 0.12) 0.35 else 0.22
            pitch = old + alpha * (m - old)
            candBuf.clear()
            quiet = 0
        } else {
            if (candBuf.size == 5) candBuf.removeFirst()
            candBuf.addLast(m)
            val cluster = candBuf.filter { abs(it - m) < 0.55 }.sorted()
            if (cluster.size >= 3) {
                pitch = cluster[cluster.size / 2]
                candBuf.clear()
                quiet = 0
            } else {
                quiet++
            }
        }
        return pitch
    }
}
