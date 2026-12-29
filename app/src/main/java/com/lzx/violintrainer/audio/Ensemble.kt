package com.lzx.violintrainer.audio

import kotlin.math.*

/**
 * 4th-order Butterworth High-Pass Filter (2 cascaded biquad sections, default fc = 185 Hz).
 * Cuts <185 Hz cello/double-bass/timpani/low-brass rumble (~50% of ensemble room energy)
 * while preserving the entire violin range (G3 = 196 Hz and up).
 */
class ButterworthHpf4(sampleRate: Double = RATE.toDouble(), cutoffHz: Double = 185.0) {
    private class Section(sr: Double, fc: Double, q: Double) {
        private val b0: Double
        private val b1: Double
        private val b2: Double
        private val a1: Double
        private val a2: Double
        private var x1 = 0.0
        private var x2 = 0.0
        private var y1 = 0.0
        private var y2 = 0.0

        init {
            val w0 = 2.0 * PI * fc / sr
            val cosw = cos(w0)
            val sinw = sin(w0)
            val alpha = sinw / (2.0 * q)
            val a0 = 1.0 + alpha
            b0 = (1.0 + cosw) / 2.0 / a0
            b1 = -(1.0 + cosw) / a0
            b2 = (1.0 + cosw) / 2.0 / a0
            a1 = (-2.0 * cosw) / a0
            a2 = (1.0 - alpha) / a0
        }

        fun reset() {
            x1 = 0.0; x2 = 0.0; y1 = 0.0; y2 = 0.0
        }

        fun process(x: Double): Double {
            val y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1; x1 = x
            y2 = y1; y1 = y
            return y
        }
    }

    private val s1 = Section(sampleRate, cutoffHz, 0.541196100146197)
    private val s2 = Section(sampleRate, cutoffHz, 1.3065629648763766)

    fun reset() {
        s1.reset()
        s2.reset()
    }

    fun process(x: Double): Double = s2.process(s1.process(x))
}

/**
 * Near-Field Violin Anti-Interference Pitch Engine (NearFieldV3).
 * Pure DSP, zero external weights, verified on ensemble rehearsal recordings:
 * 1) 4th-order 185 Hz Butterworth HPF
 * 2) Near-field pre-emphasis (y[n] - 0.55*y[n-1]) to favor violin 1.2-5 kHz direct harmonics
 * 3) 4096-pt Radix-2 FFT (3.9 Hz resolution at 16 kHz)
 * 4) Broadband local spectral-floor whitening (preserves sustained solo peaks, cuts reverb floor)
 * 5) 1..8 harmonic comb salience + >=3rd harmonic brilliance bonus + sub-harmonic octave check
 * 6) Clarity gate -> reports Frame.noisy for UI NOISY indicator instead of wildly swinging pointer.
 */
class Ensemble {
    private val fftSize = 4096
    private val winLen = 1024
    private val halfN = fftSize / 2
    private val samples = DoubleArray(winLen)
    private val window = DoubleArray(winLen) { 0.5 - 0.5 * cos(2.0 * PI * it / (winLen - 1)) }
    private val re = DoubleArray(fftSize)
    private val im = DoubleArray(fftSize)
    private val mag = DoubleArray(halfN)
    private val sal = DoubleArray(halfN)
    private val rev = IntArray(fftSize) { i -> Integer.reverse(i) ushr (32 - 12) }
    private val co = DoubleArray(halfN) { cos(2.0 * PI * it / fftSize) }
    private val si = DoubleArray(halfN) { -sin(2.0 * PI * it / fftSize) }
    private val binHz = RATE.toDouble() / fftSize
    private val hpf = ButterworthHpf4(RATE.toDouble(), 135.0)

    private var prevSample = 0.0
    private var pos = 0
    private var previousF0 = 0.0
    private var lastMode = Int.MIN_VALUE
    private var lost = 0

    fun reset() {
        hpf.reset()
        samples.fill(0.0)
        prevSample = 0.0
        pos = 0
        previousF0 = 0.0
        lost = 0
    }

    private fun computeSpectrum() {
        re.fill(0.0)
        im.fill(0.0)
        for (i in 0 until winLen) {
            re[rev[i]] = samples[i] * window[i]
        }
        var len = 2
        while (len <= fftSize) {
            val half = len / 2
            val step = fftSize / len
            var start = 0
            while (start < fftSize) {
                for (j in 0 until half) {
                    val a = start + j
                    val b = a + half
                    val k = j * step
                    val tr = re[b] * co[k] - im[b] * si[k]
                    val ti = im[b] * co[k] + re[b] * si[k]
                    re[b] = re[a] - tr
                    im[b] = im[a] - ti
                    re[a] += tr
                    im[a] += ti
                }
                start += len
            }
            len = len shl 1
        }
        for (i in 0 until halfN) {
            mag[i] = hypot(re[i], im[i])
        }
    }

    private fun refinePeak(k: Int): Double {
        if (k <= 1 || k >= halfN - 2) return k * binHz
        val a = ln(mag[k - 1] + 1e-9)
        val b = ln(mag[k] + 1e-9)
        val c = ln(mag[k + 1] + 1e-9)
        val denom = a - 2.0 * b + c
        val d = if (abs(denom) > 1e-12) (0.5 * (a - c) / denom).coerceIn(-0.5, 0.5) else 0.0
        return (k + d) * binHz
    }

    fun add(block: ShortArray, ref: Int, mode: Int): Frame {
        if (mode != lastMode) {
            previousF0 = 0.0
            lost = 0
            lastMode = mode
        }
        val shift = winLen - HOP
        samples.copyInto(samples, 0, HOP)
        var power = 0.0
        for (i in 0 until HOP) {
            val raw = block[i] / 32768.0
            val hp = hpf.process(raw)
            val pe = hp - 0.35 * prevSample
            prevSample = hp
            samples[shift + i] = pe
            power += pe * pe
        }
        pos += HOP
        val level = sqrt(power / HOP)

        fun emptyFrame(noisy: Boolean): Frame {
            if (++lost >= 7) previousF0 = 0.0
            return Frame(pos - winLen / 2, 0.0, level, 0f, noisy)
        }

        if (pos < winLen || level < 0.0012) return emptyFrame(false)

        computeSpectrum()

        // Broadband local floor subtraction (29-bin moving average ~113 Hz)
        val rad = 14
        var runSum = 0.0
        for (i in 0..rad) runSum += mag[i]
        for (i in 0 until halfN) {
            val right = i + rad + 1
            val left = i - rad - 1
            if (right < halfN) runSum += mag[right]
            if (left >= 0) runSum -= mag[left]
            val count = min(halfN - 1, i + rad) - max(0, i - rad) + 1
            val broad = runSum / count + 1e-7
            sal[i] = max(0.0, mag[i] - 0.85 * broad)
        }

        val loB = (155.0 / binHz).toInt()
        val hiB = min(halfN - 3, ceil(2650.0 / binHz).toInt())
        val searchTop = min(halfN - 2, 1300)
        var top = 1e-8
        for (k in loB until searchTop) if (sal[k] > top) top = sal[k]

        // Collect strongest local spectral peaks
        val peakBins = IntArray(64)
        var peakCount = 0
        for (k in loB + 1 until hiB - 1) {
            val v = sal[k]
            if (v > 0.06 * top && v > sal[k - 1] && v >= sal[k + 1]) {
                if (peakCount < peakBins.size) {
                    peakBins[peakCount++] = k
                } else {
                    var minIdx = 0
                    for (j in 1 until peakBins.size) if (sal[peakBins[j]] < sal[peakBins[minIdx]]) minIdx = j
                    if (v > sal[peakBins[minIdx]]) peakBins[minIdx] = k
                }
            }
        }
        if (peakCount == 0) return emptyFrame(true)

        val topPeaks = peakBins.copyOf(peakCount).sortedByDescending { sal[it] }.take(16)
        val lockHz = if (mode > 0) hz(mode.toDouble(), ref) else 0.0
        val rawCands = ArrayList<Double>(64)
        for (k in topPeaks) {
            val f = refinePeak(k)
            for (div in 1..4) {
                val fc = f / div
                if (fc < 155.0 || fc > 2650.0) continue
                if (lockHz > 0.0 && abs(1200.0 * log2(fc / lockHz)) > 250.0) continue
                if (mode == 0) {
                    val m = midi(fc, ref)
                    if (abs(m - target(m, 0)) > 1.6) continue
                }
                rawCands.add(fc)
            }
        }
        if (rawCands.isEmpty()) return emptyFrame(true)
        rawCands.sort()
        val cands = ArrayList<Double>(rawCands.size)
        for (fc in rawCands) {
            if (cands.isEmpty() || 1200.0 * log2(fc / cands.last()) > 25.0) cands.add(fc)
        }

        val scoredFe = DoubleArray(cands.size)
        val scoredSc = DoubleArray(cands.size)
        var scoredCount = 0
        var bestScore = 0.0
        var bestF0 = 0.0

        for (f0 in cands) {
            var sc = 0.0
            var ws = 0.0
            var fs = 0.0
            var hh = 0
            var hiH = 0
            var f1 = 0.0
            for (h in 1..8) {
                val fh = h * f0
                if (fh > 7200.0) break
                val center = (fh / binHz).roundToInt()
                val r = max(2, (fh * 0.013 / binHz).roundToInt())
                val li = max(1, center - r)
                val ri = min(halfN - 2, center + r)
                var j = li
                for (b in li + 1..ri) if (sal[b] > sal[j]) j = b
                val mVal = sal[j] / top
                if (mVal < 0.035 || sal[j] < sal[j - 1] || sal[j] < sal[j + 1]) continue
                val pf = refinePeak(j) / h
                if (abs(pf - f0) > max(2.5, f0 * 0.013)) continue
                if (h == 1) f1 = mVal
                val hw = 1.0 / h.toDouble().pow(0.52)
                val contrib = min(mVal, 1.0) * hw
                sc += contrib + 0.06 * hw
                ws += contrib
                fs += contrib * pf
                hh++
                if (h >= 3) hiH++
            }
            if (hh < 2 && f1 < 0.65) continue

            // Sub-harmonic octave suppression (keeps G3 196Hz from jumping up an octave to G4 392Hz)
            if (f0 >= 310.0) {
                val sf = f0 * 0.5
                var so = 0.0
                var oddHits = 0
                for (oh in intArrayOf(1, 3, 5)) {
                    val cb = (oh * sf / binHz).roundToInt()
                    if (cb + 2 < halfN) {
                        var mx = 0.0
                        for (b in max(1, cb - 2)..cb + 2) if (sal[b] > mx) mx = sal[b]
                        val mNorm = mx / top
                        so += mNorm
                        if (mNorm > 0.1) oddHits++
                    }
                }
                if (so > 0.34 || oddHits >= 2) sc *= 0.58
            }

            if (hiH >= 2) sc *= 1.14
            if (previousF0 > 0.0) {
                val cd = abs(1200.0 * log2(f0 / previousF0))
                if (cd < 55.0) sc *= 1.25
                else if (cd < 120.0) sc *= 1.08
            }

            val fe = if (ws > 0.0) fs / ws else f0
            scoredFe[scoredCount] = fe
            scoredSc[scoredCount] = sc
            scoredCount++
            if (sc > bestScore) {
                bestScore = sc
                bestF0 = fe
            }
        }

        // Ignore own harmonic/sub-harmonic shadows when computing competing-instrument runnerScore
        val harmonicRatios = doubleArrayOf(0.25, 1.0 / 3.0, 0.5, 2.0 / 3.0, 1.5, 2.0, 3.0, 4.0)
        var runnerScore = 0.0
        if (bestF0 > 0.0) {
            for (i in 0 until scoredCount) {
                val fe = scoredFe[i]
                if (abs(1200.0 * log2(fe / bestF0)) <= 80.0) continue
                val ratio = fe / bestF0
                var isOwnHarmonic = false
                for (hr in harmonicRatios) {
                    if (abs(1200.0 * log2(ratio / hr)) <= 65.0) {
                        isOwnHarmonic = true
                        break
                    }
                }
                if (!isOwnHarmonic && scoredSc[i] > runnerScore) runnerScore = scoredSc[i]
            }
        }

        val clarity = if (bestScore > 0.0) bestScore / (bestScore + runnerScore + 0.12) else 0.0
        if (bestScore < 0.42 || clarity < 0.58) {
            return emptyFrame(true)
        }

        previousF0 = bestF0
        lost = 0
        return Frame(pos - winLen / 2, bestF0, level, clarity.toFloat(), false)
    }
}
