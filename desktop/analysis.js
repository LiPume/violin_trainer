/* Violin Trainer 2.0 Audio, Anti-Interference Pitch, Score Following & Review Engine.
 * Pure DSP, zero external runtime dependencies. Shared by browser, macOS app & Node tests.
 */
(function (scope) {
  "use strict";

  const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const SOLFEGE_NAMES = ["Do", "♯Do", "Re", "♯Re", "Mi", "Fa", "♯Fa", "Sol", "♯Sol", "La", "♯La", "Si"];
  const SOLFEGE_NUMS = ["1", "♯1", "2", "♯2", "3", "4", "♯4", "5", "♯5", "6", "♯6", "7"];
  const VIOLIN_STRINGS = [55, 62, 69, 76]; // G3, D4, A4, E5

  const median = (xs) => {
    if (!xs.length) return 0;
    const s = xs.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  };

  function hzToMidi(freq, a4 = 442) {
    return 69 + 12 * Math.log2(freq / a4);
  }

  function midiToHz(midi, a4 = 442) {
    return a4 * Math.pow(2, (midi - 69) / 12);
  }

  function noteName(midi) {
    const k = Math.round(midi);
    const pc = ((k % 12) + 12) % 12;
    return NOTE_NAMES[pc] + (Math.floor(k / 12) - 1);
  }

  function solfegeName(midi) {
    const k = Math.round(midi);
    const pc = ((k % 12) + 12) % 12;
    return SOLFEGE_NAMES[pc];
  }

  function solfegeNum(midi) {
    const k = Math.round(midi);
    const pc = ((k % 12) + 12) % 12;
    return SOLFEGE_NUMS[pc];
  }

  function targetKeyFor(midi, mode) {
    if (mode === -1) return Math.round(midi);
    if (mode === 0) {
      let best = VIOLIN_STRINGS[0];
      let bestD = Math.abs(best - midi);
      for (let i = 1; i < VIOLIN_STRINGS.length; i++) {
        const d = Math.abs(VIOLIN_STRINGS[i] - midi);
        if (d < bestD) {
          bestD = d;
          best = VIOLIN_STRINGS[i];
        }
      }
      return best;
    }
    return mode;
  }

  function describePitch(freq, a4 = 442, mode = -1) {
    if (!(freq > 0) || !Number.isFinite(freq)) return null;
    const m = hzToMidi(freq, a4);
    const key = targetKeyFor(m, mode);
    const cents = Math.round((m - key) * 100);
    return {
      freq,
      midi: m,
      key,
      cents,
      name: noteName(key),
      letter: NOTE_NAMES[((key % 12) + 12) % 12],
      octave: Math.floor(key / 12) - 1,
      solfege: solfegeName(key),
      num: solfegeNum(key),
      targetHz: midiToHz(key, a4),
    };
  }

  // 4th-order Butterworth High-Pass Filter (2 cascaded biquad sections, fc = 185 Hz)
  // Cuts <185 Hz cello/bass/timpani/brass low rumble that carries ~50% of ensemble energy.
  class ButterworthHPF4 {
    constructor(sampleRate, cutoffHz = 185) {
      this.sr = sampleRate;
      this.cutoff = cutoffHz;
      const qs = [0.541196100146197, 1.3065629648763766];
      const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
      const cosw = Math.cos(w0);
      const sinw = Math.sin(w0);
      this.sections = qs.map((Q) => {
        const alpha = sinw / (2 * Q);
        const a0 = 1 + alpha;
        return {
          b0: (1 + cosw) / 2 / a0,
          b1: -(1 + cosw) / a0,
          b2: (1 + cosw) / 2 / a0,
          a1: (-2 * cosw) / a0,
          a2: (1 - alpha) / a0,
          x1: 0,
          x2: 0,
          y1: 0,
          y2: 0,
        };
      });
    }
    reset() {
      for (const s of this.sections) s.x1 = s.x2 = s.y1 = s.y2 = 0;
    }
    processSample(x) {
      let v = x;
      for (let i = 0; i < this.sections.length; i++) {
        const s = this.sections[i];
        const y = s.b0 * v + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
        s.x2 = s.x1;
        s.x1 = v;
        s.y2 = s.y1;
        s.y1 = y;
        v = y;
      }
      return v;
    }
    processBlock(input, out = new Float32Array(input.length)) {
      for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
      return out;
    }
  }

  // Fast Radix-2 FFT (4096-point gives 3.9 Hz resolution at 16 kHz)
  class Radix2FFT {
    constructor(size) {
      this.size = size;
      this.bits = Math.round(Math.log2(size));
      this.rev = new Uint32Array(size);
      for (let i = 0; i < size; i++) {
        let x = i;
        let r = 0;
        for (let b = 0; b < this.bits; b++) {
          r = (r << 1) | (x & 1);
          x >>>= 1;
        }
        this.rev[i] = r;
      }
      this.cos = new Float64Array(size >> 1);
      this.sin = new Float64Array(size >> 1);
      for (let i = 0; i < size >> 1; i++) {
        const a = (2 * Math.PI * i) / size;
        this.cos[i] = Math.cos(a);
        this.sin[i] = -Math.sin(a);
      }
      this.re = new Float64Array(size);
      this.im = new Float64Array(size);
    }
    magnitude(frame, window, magOut) {
      const N = this.size;
      const re = this.re;
      const im = this.im;
      const rev = this.rev;
      re.fill(0);
      im.fill(0);
      const len = frame.length;
      for (let i = 0; i < len; i++) {
        re[rev[i]] = frame[i] * window[i];
      }
      for (let size = 2; size <= N; size <<= 1) {
        const half = size >> 1;
        const step = N / size;
        for (let start = 0; start < N; start += size) {
          for (let j = 0; j < half; j++) {
            const a = start + j;
            const b = a + half;
            const k = j * step;
            const co = this.cos[k];
            const si = this.sin[k];
            const tr = re[b] * co - im[b] * si;
            const ti = im[b] * co + re[b] * si;
            re[b] = re[a] - tr;
            im[b] = im[a] - ti;
            re[a] += tr;
            im[a] += ti;
          }
        }
      }
      const halfN = N >> 1;
      for (let i = 0; i < halfN; i++) {
        magOut[i] = Math.hypot(re[i], im[i]);
      }
      return magOut;
    }
  }

  /**
   * Near-field Violin Anti-Interference Pitch Engine (NearFieldV3).
   * Operates at internal 16 kHz (auto-decimates from 48/44.1 kHz via simple anti-aliased averaging),
   * combining 4th-order 185 Hz HPF, near-field pre-emphasis, broadband spectral floor whitening,
   * 1..8 harmonic comb salience, octave sub-harmonic rejection, and 3-frame Track-Lock state machine.
   */
  class NearFieldPitchEngine {
    constructor(inputSampleRate = 16000) {
      this.inputSr = inputSampleRate;
      this.internalSr = 16000;
      this.winLen = 1024;
      this.fftN = 4096;
      this.binHz = this.internalSr / this.fftN;
      this.fft = new Radix2FFT(this.fftN);
      this.hann = new Float64Array(this.winLen);
      for (let i = 0; i < this.winLen; i++) {
        this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.winLen - 1));
      }
      this.hpf = new ButterworthHPF4(this.internalSr, 135);
      this.mag = new Float64Array(this.fftN >> 1);
      this.sal = new Float64Array(this.fftN >> 1);
      this.ring = new Float32Array(this.winLen);
      this.ringFilled = 0;
      this.prevSample = 0;
      this.resetTrack();
    }

    resetTrack() {
      this.lockedMidi = null;
      this.candBuf = [];
      this.lostFrames = 0;
      this.rawPrevF0 = 0;
      this.lastMode = null;
    }

    resetAll() {
      this.hpf.reset();
      this.ring.fill(0);
      this.ringFilled = 0;
      this.prevSample = 0;
      this.resetTrack();
    }

    _resampleTo16k(block, sr) {
      if (sr === 16000) return block;
      const ratio = sr / 16000;
      const outLen = Math.max(1, Math.floor(block.length / ratio));
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const start = Math.floor(i * ratio);
        const end = Math.min(block.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
        let sum = 0;
        for (let k = start; k < end; k++) sum += block[k];
        out[i] = sum / (end - start);
      }
      return out;
    }

    _refine(spec, k) {
      if (k <= 1 || k >= spec.length - 2) return k * this.binHz;
      const a = Math.log(spec[k - 1] + 1e-9);
      const b = Math.log(spec[k] + 1e-9);
      const c = Math.log(spec[k + 1] + 1e-9);
      const denom = a - 2 * b + c;
      const d = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
      return (k + d) * this.binHz;
    }

    // Feed a new hop (e.g. 20ms block) or a full window (if isFullWindow=true, e.g. from AnalyserNode).
    analyze(block, { sr = this.inputSr, a4 = 442, mode = -1, trackLock = true, isFullWindow = false } = {}) {
      if (this.lastMode !== mode) {
        this.resetTrack();
        this.lastMode = mode;
      }
      const x16 = this._resampleTo16k(block, sr);
      let frame;
      let rms = 0;
      if (isFullWindow) {
        // Warm up 4th-order HPF across the full available resampled buffer (e.g. 1365 samples @ 16kHz from 4096 @ 48kHz)
        // so the last 1024 samples are steady-state with zero startup transient distortion on low G-string (196 Hz).
        const hpf = new ButterworthHPF4(this.internalSr, 135);
        frame = new Float32Array(this.winLen);
        let prev = 0;
        const total = x16.length;
        const startOut = Math.max(0, total - this.winLen);
        for (let i = 0; i < total; i++) {
          const v = hpf.processSample(x16[i]);
          const pe = v - 0.35 * prev;
          prev = v;
          if (i >= startOut) {
            const dst = this.winLen - (total - startOut) + (i - startOut);
            frame[dst] = pe;
            rms += pe * pe;
          }
        }
        rms = Math.sqrt(rms / Math.max(1, total - startOut));
      } else {
        const step = Math.min(this.winLen, x16.length);
        if (step < this.winLen) {
          this.ring.copyWithin(0, step);
        }
        const base = this.winLen - step;
        for (let i = 0; i < step; i++) {
          const v = this.hpf.processSample(x16[x16.length - step + i]);
          const pe = v - 0.35 * this.prevSample;
          this.prevSample = v;
          this.ring[base + i] = pe;
          rms += pe * pe;
        }
        this.ringFilled = Math.min(this.winLen, this.ringFilled + step);
        rms = Math.sqrt(rms / Math.max(1, step));
        if (this.ringFilled < this.winLen) {
          return { freq: 0, midi: null, rawFreq: 0, clarity: 0, rms, noisy: false };
        }
        frame = this.ring;
      }

      if (rms < 0.0012) {
        this.lostFrames++;
        if (this.lostFrames >= 8) {
          this.lockedMidi = null;
          this.rawPrevF0 = 0;
          this.candBuf.length = 0;
        }
        return { freq: 0, midi: null, rawFreq: 0, clarity: 0, rms, noisy: false };
      }

      const spec = this.fft.magnitude(frame, this.hann, this.mag);
      const halfN = spec.length;
      const sal = this.sal;
      // 29-bin moving average (~113 Hz) estimates broadband noise floor without erasing narrow harmonics.
      const rad = 14;
      let runSum = 0;
      for (let i = 0; i <= rad && i < halfN; i++) runSum += spec[i];
      for (let i = 0; i < halfN; i++) {
        const right = i + rad + 1;
        const left = i - rad - 1;
        if (right < halfN) runSum += spec[right];
        if (left >= 0) runSum -= spec[left];
        const count = Math.min(halfN - 1, i + rad) - Math.max(0, i - rad) + 1;
        const broad = runSum / count + 1e-7;
        const v = spec[i] - 0.85 * broad;
        sal[i] = v > 0 ? v : 0;
      }

      const loB = Math.floor(155 / this.binHz);
      const hiB = Math.min(halfN - 3, Math.ceil(2650 / this.binHz));
      const maxSearch = Math.min(halfN - 2, 1300);
      let top = 1e-8;
      for (let k = loB; k < maxSearch; k++) if (sal[k] > top) top = sal[k];

      // Collect strongest local spectral peaks
      const peakList = [];
      for (let k = loB + 1; k < hiB - 1; k++) {
        const v = sal[k];
        if (v > 0.06 * top && v > sal[k - 1] && v >= sal[k + 1]) {
          peakList.push(k);
        }
      }
      peakList.sort((a, b) => sal[b] - sal[a]);
      const topPeaks = peakList.slice(0, 16);

      const lockHz = mode > 0 ? midiToHz(mode, a4) : 0;
      const candHz = [];
      for (let p = 0; p < topPeaks.length; p++) {
        const f = this._refine(spec, topPeaks[p]);
        for (let div = 1; div <= 4; div++) {
          const fc = f / div;
          if (fc < 155 || fc > 2650) continue;
          if (lockHz > 0 && Math.abs(1200 * Math.log2(fc / lockHz)) > 250) continue;
          if (mode === 0) {
            const m = hzToMidi(fc, a4);
            if (Math.abs(m - targetKeyFor(m, 0)) > 1.6) continue;
          }
          candHz.push(fc);
        }
      }
      candHz.sort((a, b) => a - b);
      const dedup = [];
      for (let i = 0; i < candHz.length; i++) {
        if (!dedup.length || 1200 * Math.log2(candHz[i] / dedup[dedup.length - 1]) > 25) {
          dedup.push(candHz[i]);
        }
      }

      const scored = [];
      let bestScore = 0;
      let bestF0 = 0;

      for (let ci = 0; ci < dedup.length; ci++) {
        const f0 = dedup[ci];
        let sc = 0;
        let ws = 0;
        let fs = 0;
        let hh = 0;
        let hiH = 0;
        let f1 = 0;
        for (let h = 1; h <= 8; h++) {
          const fh = h * f0;
          if (fh > 7200) break;
          const center = Math.round(fh / this.binHz);
          const r = Math.max(2, Math.round((fh * 0.013) / this.binHz));
          const li = Math.max(1, center - r);
          const ri = Math.min(halfN - 2, center + r);
          let j = li;
          for (let b = li + 1; b <= ri; b++) if (sal[b] > sal[j]) j = b;
          const mag = sal[j] / top;
          if (mag < 0.035 || sal[j] < sal[j - 1] || sal[j] < sal[j + 1]) continue;
          const pf = this._refine(spec, j) / h;
          if (Math.abs(pf - f0) > Math.max(2.5, f0 * 0.013)) continue;
          if (h === 1) f1 = mag;
          const hw = 1 / Math.pow(h, 0.52);
          const contrib = Math.min(mag, 1.0) * hw;
          sc += contrib + 0.06 * hw;
          ws += contrib;
          fs += contrib * pf;
          hh++;
          if (h >= 3) hiH++;
        }
        if (hh < 2 && f1 < 0.65) continue;

        // Sub-harmonic octave check (protects G-string 196Hz from jumping up an octave to G4 392Hz)
        if (f0 >= 310) {
          const sf = f0 * 0.5;
          let so = 0;
          let oddHits = 0;
          for (const oh of [1, 3, 5]) {
            const cb = Math.round((oh * sf) / this.binHz);
            if (cb + 2 < halfN) {
              let mx = 0;
              for (let b = Math.max(1, cb - 2); b <= cb + 2; b++) if (sal[b] > mx) mx = sal[b];
              const mNorm = mx / top;
              so += mNorm;
              if (mNorm > 0.1) oddHits++;
            }
          }
          if (so > 0.34 || oddHits >= 2) sc *= 0.58;
        }

        if (hiH >= 2) sc *= 1.14;
        if (this.rawPrevF0 > 0) {
          const cd = Math.abs(1200 * Math.log2(f0 / this.rawPrevF0));
          if (cd < 55) sc *= 1.25;
          else if (cd < 120) sc *= 1.08;
        }
        const fe = ws > 0 ? fs / ws : f0;
        scored.push({ fe, sc });
        if (sc > bestScore) {
          bestScore = sc;
          bestF0 = fe;
        }
      }

      // Compute true competing-instrument runnerScore while IGNORING harmonic/sub-harmonic shadows of bestF0 itself!
      // (Previously G3's own 2nd/3rd harmonics 392/588Hz and E5's own 1/2 subharmonic fought bestF0 as fake "competitors".)
      const harmonicRatios = [0.25, 1 / 3, 0.5, 2 / 3, 1.5, 2.0, 3.0, 4.0];
      let runnerScore = 0;
      if (bestF0 > 0) {
        for (const item of scored) {
          const centsDiff = Math.abs(1200 * Math.log2(item.fe / bestF0));
          if (centsDiff <= 80) continue;
          const ratio = item.fe / bestF0;
          let isOwnHarmonic = false;
          for (const hr of harmonicRatios) {
            if (Math.abs(1200 * Math.log2(ratio / hr)) <= 65) {
              isOwnHarmonic = true;
              break;
            }
          }
          if (!isOwnHarmonic && item.sc > runnerScore) runnerScore = item.sc;
        }
      }

      const clarity = bestScore > 0 ? bestScore / (bestScore + runnerScore + 0.12) : 0;
      const isNoisy = bestScore < 0.42 || clarity < 0.58;

      if (!trackLock) {
        if (isNoisy) {
          this.lostFrames++;
          if (this.lostFrames >= 6) this.rawPrevF0 = 0;
          return { freq: 0, midi: null, rawFreq: 0, clarity, rms, noisy: true };
        }
        this.rawPrevF0 = bestF0;
        this.lostFrames = 0;
        return { freq: bestF0, midi: hzToMidi(bestF0, a4), rawFreq: bestF0, clarity, rms, noisy: false };
      }

      if (isNoisy) {
        this.lostFrames++;
        if (this.lostFrames >= 8) {
          this.lockedMidi = null;
          this.rawPrevF0 = 0;
          this.candBuf.length = 0;
        }
        const holdMidi = this.lostFrames <= 3 ? this.lockedMidi : null;
        return {
          freq: holdMidi != null ? midiToHz(holdMidi, a4) : 0,
          midi: holdMidi,
          rawFreq: 0,
          clarity,
          rms,
          noisy: true,
        };
      }

      const m = hzToMidi(bestF0, a4);
      if (this.lockedMidi == null) {
        this.candBuf.push(m);
        if (this.candBuf.length > 5) this.candBuf.shift();
        const cluster = this.candBuf.filter((x) => Math.abs(x - m) < 0.55);
        if (cluster.length >= 3) {
          this.lockedMidi = median(cluster);
          this.rawPrevF0 = midiToHz(this.lockedMidi, a4);
          this.lostFrames = 0;
        }
      } else if (Math.abs(m - this.lockedMidi) < 0.6) {
        const alpha = Math.abs(m - this.lockedMidi) > 0.12 ? 0.35 : 0.22;
        this.lockedMidi = this.lockedMidi + alpha * (m - this.lockedMidi);
        this.rawPrevF0 = midiToHz(this.lockedMidi, a4);
        this.candBuf.length = 0;
        this.lostFrames = 0;
      } else {
        this.candBuf.push(m);
        if (this.candBuf.length > 5) this.candBuf.shift();
        const cluster = this.candBuf.filter((x) => Math.abs(x - m) < 0.55);
        if (cluster.length >= 3) {
          this.lockedMidi = median(cluster);
          this.rawPrevF0 = midiToHz(this.lockedMidi, a4);
          this.candBuf.length = 0;
          this.lostFrames = 0;
        } else {
          this.lostFrames++;
        }
      }

      return {
        freq: this.lockedMidi != null ? midiToHz(this.lockedMidi, a4) : 0,
        midi: this.lockedMidi,
        rawFreq: bestF0,
        clarity,
        rms,
        noisy: false,
      };
    }
  }

  function parseMeterGrid(meterStr = "4/4") {
    const [rawN, rawD] = String(meterStr || "4/4").split("/").map((x) => parseInt(x, 10));
    const num = Number.isFinite(rawN) && rawN > 0 ? rawN : 4;
    const den = Number.isFinite(rawD) && rawD > 0 ? rawD : 4;
    const quarterPerPulse = 4 / den; // 4/4 -> 1.0, 3/4 -> 1.0, 6/8 -> 0.5
    const pulsesPerBar = num;
    const barQuarters = pulsesPerBar * quarterPerPulse;
    const subAccent = num === 6 && den === 8 ? 3 : num === 5 ? 3 : -1;
    return { num, den, pulsesPerBar, quarterPerPulse, barQuarters, subAccent };
  }

  /**
   * Real-time Online Score Follower supporting two clear modes:
   * - mode="tempo" (default when rhythm-guided): advances smoothly beat-by-beat along the BPM timeline
   *   after 1 full count-in bar (matching the score's real time signature, e.g. 6/8, 3/4, 4/4).
   * - mode="pitch": free-tempo note-by-note waiting follower that advances only when each pitch is played.
   */
  class ScoreFollower {
    constructor(targets, { bpm = 80, clickEnabled = false, mode = null, countInQuarters = null } = {}) {
      this.targets = targets || [];
      this.bpm = bpm;
      this.mode = mode || (clickEnabled ? "tempo" : "pitch");
      this.clickEnabled = this.mode === "tempo";
      this.countInQuarters = countInQuarters != null ? countInQuarters : 4;
      this.totalQuarters = this.targets.length
        ? Math.max(...this.targets.map((n) => (n.beat || 0) + (n.length || 0.5)))
        : 0;
      this.reset();
    }

    reset() {
      this.cursor = 0;
      this.started = false;
      this.finished = false;
      this.holdOnCurrent = 0;
      this.lookaheadHits = new Map();
      this.prevDb = -90;
      this.dipped = false;
      this.lastAdvanceTime = -1;
    }

    update({ midi, rms, elapsedSec }) {
      if (!this.targets.length) return -1;
      const db = 20 * Math.log10(Math.max(1e-6, rms || 0));

      // Tempo-guided mode: steady metronome-locked cursor progression bar-by-bar, line-by-line!
      if (this.mode === "tempo") {
        const beat = (elapsedSec * this.bpm) / 60 - this.countInQuarters;
        if (beat < 0) return -1; // still in count-in bar
        if (this.totalQuarters > 0 && beat > this.totalQuarters + 1.0) {
          this.finished = true;
        }
        // Find the exact note whose interval [beat, beat + length) covers current beat (or latest started note)
        let activeIdx = -1;
        for (let i = 0; i < this.targets.length; i++) {
          const n = this.targets[i];
          if (n.beat <= beat + 0.04) activeIdx = i;
          else break;
        }
        if (activeIdx < 0) return -1; // leading rest before first note
        this.cursor = activeIdx;
        this.started = true;
        return this.cursor;
      }

      // Pure pitch-driven score following (wait-for-note free tempo)
      if (midi == null) {
        this.dipped = true;
        this.prevDb = db;
        return this.started ? this.cursor : 0;
      }

      if (db < this.prevDb - 5.5) {
        this.dipped = true;
        this.prevDb = db;
        return this.cursor;
      }
      const recovered = this.dipped && db > this.prevDb + 3.5;
      this.prevDb = db;

      const curNote = this.targets[this.cursor];
      if (!this.started) {
        // Wait for first note (or first 3 notes in case user starts slightly in)
        const hi = Math.min(this.targets.length - 1, 2);
        for (let k = 0; k <= hi; k++) {
          if (Math.abs(midi - this.targets[k].key) <= 0.68) {
            const c = (this.lookaheadHits.get(k) || 0) + 1;
            this.lookaheadHits.set(k, c);
            if (c >= 2) {
              this.cursor = k;
              this.started = true;
              this.holdOnCurrent = c;
              this.lookaheadHits.clear();
              this.lastAdvanceTime = elapsedSec;
              this.dipped = false;
              return this.cursor;
            }
          }
        }
        return 0;
      }

      const matchesCurrent = Math.abs(midi - curNote.key) <= 0.65;
      if (matchesCurrent) {
        this.holdOnCurrent++;
        // Handle consecutive repeated pitch via bow-change energy dip + recovery
        const nextNote = this.targets[this.cursor + 1];
        if (
          nextNote &&
          nextNote.key === curNote.key &&
          recovered &&
          this.holdOnCurrent >= 4 &&
          elapsedSec - this.lastAdvanceTime >= 0.14
        ) {
          this.cursor++;
          this.holdOnCurrent = 1;
          this.dipped = false;
          this.lastAdvanceTime = elapsedSec;
          this.lookaheadHits.clear();
          return this.cursor;
        }
        if (recovered) this.dipped = false;
        this.lookaheadHits.clear();
        return this.cursor;
      }

      // Check lookahead window [cursor+1 .. cursor+4]
      const maxAhead = Math.min(this.targets.length - 1, this.cursor + 4);
      for (let k = this.cursor + 1; k <= maxAhead; k++) {
        if (Math.abs(midi - this.targets[k].key) <= 0.65) {
          const hits = (this.lookaheadHits.get(k) || 0) + 1;
          this.lookaheadHits.set(k, hits);
          const needed = k === this.cursor + 1 ? 2 : 4;
          if (hits >= needed) {
            this.cursor = k;
            this.holdOnCurrent = hits;
            this.dipped = false;
            this.lastAdvanceTime = elapsedSec;
            this.lookaheadHits.clear();
            return this.cursor;
          }
        }
      }
      return this.cursor;
    }
  }

  function plan(score, rows) {
    const ScoreRef = scope.Score || (typeof require === "function" ? require("./score.js").Score : null);
    let beat = 0;
    let bar = score.firstBar || 1;
    let link = false;
    let slot = 0;
    const notes = [];
    for (const r of rows) {
      for (const m of ScoreRef.measures(score, r)) {
        for (const { n, alt } of m.items) {
          const length = (n.len / 12) * (n.tuple === 3 ? 2 / 3 : n.tuple === 5 ? 4 / 5 : 1);
          if (!n.rest) {
            const { letter, oct } = ScoreRef.pitch(n.step);
            const key = 12 * (oct + 1) + [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(letter)] + alt;
            const last = notes.at(-1);
            if (link && last?.key === key) {
              last.length += length;
              last.slots.push(slot);
            } else {
              notes.push({
                key,
                beat,
                bar,
                length,
                slots: [slot],
                label: letter + ["♭", "", "♯"][alt + 1] + oct,
                solfege: solfegeName(key),
              });
            }
          }
          link = n.tie && !n.rest;
          beat += length;
          slot++;
        }
        bar++;
      }
    }
    return notes;
  }

  function events(samples, sr, a4, detector, antiInterference = false) {
    const hpf = new ButterworthHPF4(sr, 145);
    const filtered = hpf.processBlock(samples);
    const hop = Math.round(sr * 0.02);
    const out = [];
    let current = [];

    function flush() {
      if (current.length >= 4) {
        const k = Math.floor(current.length * 0.2);
        const body = current.slice(k, current.length - k);
        out.push({
          start: current[0].t,
          end: current.at(-1).t + hop / sr,
          pitch: median(body.map((f) => f.pitch)),
          db: median(body.map((f) => f.db)),
        });
      }
      current = [];
    }

    if (antiInterference) {
      const engine = new NearFieldPitchEngine(sr);
      for (let i = 0; i + hop <= samples.length; i += hop) {
        const chunk = samples.subarray(i, i + hop);
        const res = engine.analyze(chunk, { sr, a4, mode: -1, trackLock: false });
        if (!(res.freq > 180 && res.freq < 2650) || res.noisy) continue;
        const pitch = hzToMidi(res.freq, a4);
        const t = (i + hop * 0.5) / sr;
        const db = 20 * Math.log10(Math.max(1e-6, res.rms));
        if (
          current.length &&
          (t - current.at(-1).t > 0.09 ||
            Math.abs(pitch - median(current.slice(-5).map((p) => p.pitch))) > 0.72 ||
            (current.length > 6 && db < current.at(-1).db - 9))
        ) {
          flush();
        }
        current.push({ t, pitch, db });
      }
      flush();
      return out;
    }

    const win = 2048;
    for (let i = 0; i + win <= filtered.length; i += hop) {
      const buf = filtered.subarray(i, i + win);
      let energy = 0;
      for (let j = 0; j < win; j++) energy += buf[j] * buf[j];
      const rms = Math.sqrt(energy / win);
      if (rms < 0.0018) continue;
      const [f, q] = detector.findPitch(buf, sr);
      if (f < 180 || f > 2650 || q < 0.8 || !Number.isFinite(f)) continue;
      const pitch = hzToMidi(f, a4);
      const t = (i + win / 2) / sr;
      const db = 20 * Math.log10(rms);
      if (
        current.length &&
        (t - current.at(-1).t > 0.085 ||
          Math.abs(pitch - median(current.slice(-5).map((p) => p.pitch))) > 0.72 ||
          (current.length > 6 && db < current.at(-1).db - 9))
      ) {
        flush();
      }
      current.push({ t, pitch, db });
    }
    flush();
    return out;
  }

  /**
   * Prefix-aware Semi-Global Needleman-Wunsch alignment.
   * Allows stopping early mid-piece without penalizing unplayed tail bars,
   * and locates the single "most disastrous" passage (cluster of intonation errors).
   */
  function align(notes, played) {
    if (notes.length > 3200 || played.length > 3800) throw Error("请分段练习");
    const m = notes.length;
    const n = played.length;
    const cost = Array.from({ length: m + 1 }, (_, i) => {
      const row = new Uint16Array(n + 1);
      row[0] = i;
      return row;
    });
    const wrong = (i, j) => (Math.round(played[j - 1].pitch) === notes[i - 1].key ? 0 : 1);
    for (let j = 1; j <= n; j++) cost[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        cost[i][j] = Math.min(cost[i - 1][j - 1] + wrong(i, j), cost[i - 1][j] + 1, cost[i][j - 1] + 1);
      }
    }

    // Semi-global end: if player stopped early (n >= 4 and n < 0.85 * m), allow ending at best prefix iEnd
    let iEnd = m;
    if (n >= 4 && n < m * 0.85) {
      let bestCost = cost[m][n];
      const minPrefix = Math.min(m, Math.max(n, Math.floor(n * 0.8)));
      for (let i = minPrefix; i <= m; i++) {
        if (cost[i][n] < bestCost) {
          bestCost = cost[i][n];
          iEnd = i;
        }
      }
    }

    const pairs = notes.map((item) => ({ ...item }));
    let i = iEnd;
    let j = n;
    let extra = 0;
    while (i || j) {
      if (i && j && cost[i][j] === cost[i - 1][j - 1] + wrong(i, j)) {
        const target = pairs[--i];
        const ev = played[--j];
        Object.assign(target, ev, { cents: Math.round((ev.pitch - target.key) * 100) });
      } else if (j && cost[i][j] === cost[i][j - 1] + 1) {
        extra++;
        j--;
      } else {
        i--;
      }
    }

    const evaluatedCount = iEnd;
    const good = pairs.filter((x) => x.cents != null && Math.abs(x.cents) <= 50);
    const tuned = good.filter((x) => Math.abs(x.cents) <= 10);

    // Find the single most disastrous passage (3..14 notes, <= 8s span, ranked by accumulated severity)
    let worst = null;
    let worstMeta = null;
    let maxLoss = 0;
    for (let a = 0; a < good.length; a++) {
      let penalty = 0;
      let bad = 0;
      let absSum = 0;
      for (let b = a; b < good.length && good[b].start - good[a].start <= 8 && b - a < 14; b++) {
        if (b > a && good[b].start - good[b - 1].end > 2.2) break;
        const d = Math.abs(good[b].cents);
        absSum += d;
        if (d > 10) {
          penalty += Math.min(35, d - 10);
          bad++;
        }
        const len = b - a + 1;
        const rank = penalty / Math.sqrt(len);
        if (len >= 3 && bad >= 2 && rank > maxLoss) {
          maxLoss = rank;
          worst = [good[a], good[b]];
          worstMeta = {
            fromBar: good[a].bar,
            toBar: good[b].bar,
            start: good[a].start,
            end: good[b].end,
            avgAbsCents: Math.round(absSum / len),
            badCount: bad,
            noteCount: len,
          };
        }
      }
    }

    const ratios = [];
    for (let k = 1; k < good.length; k++) {
      const x = good[k];
      const y = good[k - 1];
      const beats = x.beat - y.beat;
      if (beats > 0 && beats <= 3) ratios.push((x.start - y.start) / beats);
    }
    const sec = median(ratios);
    const rhythm =
      ratios.length >= 4
        ? Math.round((100 * ratios.filter((t) => Math.abs(t - sec) <= sec * 0.2).length) / ratios.length)
        : null;

    const denom = Math.max(evaluatedCount, played.length);
    const reliable = good.length > 0 && good.length >= 0.55 * denom;
    return {
      pairs,
      extra,
      good,
      tuned,
      evaluatedCount,
      partial: iEnd < m,
      worst: reliable ? worst : null,
      worstMeta: reliable ? worstMeta : null,
      rhythm: reliable ? rhythm : null,
      score: reliable ? Math.round((100 * tuned.length) / good.length) : null,
    };
  }

  scope.Practice = {
    NOTE_NAMES,
    SOLFEGE_NAMES,
    SOLFEGE_NUMS,
    VIOLIN_STRINGS,
    hzToMidi,
    midiToHz,
    noteName,
    solfegeName,
    solfegeNum,
    targetKeyFor,
    describePitch,
    ButterworthHPF4,
    NearFieldPitchEngine,
    ScoreFollower,
    parseMeterGrid,
    plan,
    events,
    align,
  };
})(typeof window === "undefined" ? module.exports : window);
