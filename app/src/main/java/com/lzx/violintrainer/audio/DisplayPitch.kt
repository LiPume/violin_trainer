package com.lzx.violintrainer.audio

import kotlin.math.abs

fun inTune(cents: Int, tolerance: Int) = abs(cents) <= tolerance

/** Display only. Retain raw pitch frames for recording, transcription and review. */
class DisplayPitch(private val rehearsal:Boolean=false) {
    private val recent = ArrayDeque<Double>(5)
    private var pitch: Double? = null
    private var quiet = 0

    // At 20 ms per hop a five-frame median rejects one or two isolated octave errors.
    // Smooth only small movements. Never interpolate through intervening notes.
    fun update(frame: Frame, reference: Int): Double? {
        if(rehearsal) return steady(frame,reference)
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

    // Require several observations of the same pitch. Silence occupies a slot:
    // unrelated isolated peaks must not accumulate into a displayed reading.
    private fun steady(frame:Frame,reference:Int):Double? {
        val value=if(frame.freq>0 && frame.freq.isFinite())midi(frame.freq,reference) else Double.NaN
        if(recent.size==9)recent.removeFirst()
        recent.addLast(value)
        val group=recent.filter {abs(it-value)<.58}.sorted()
        val old=pitch
        val same=old!=null && abs(value-old)<.62
        if(group.size >= (if(same)3 else 5)){
            val center=group[group.size/2]
            pitch=if(old!=null && same)old+.28*(center-old) else center
            quiet=0
        }else if(++quiet>=9)pitch=null
        return pitch
    }
}
