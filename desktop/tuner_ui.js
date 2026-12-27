/* High-precision Pro Tuner Dial + Real-time Pitch Trace + Waveform + Metronome & Tuning Forks.
 * Visual architecture inspired by the user's reference pro violin tuner (charcoal precision dial,
 * bold red needle, large cent box, huge centered note + solfege Do-Re-Mi-Fa-Sol-La-Si,
 * live scrolling pitch curve with +/-10c safe band, waveform bars, and NOISY indicator).
 */
(function (scope) {
  "use strict";

  const $ = (id) => document.getElementById(id);

  class TunerController {
    constructor() {
      this.canvas = $("tunerCanvas");
      this.ctx2d = this.canvas ? this.canvas.getContext("2d") : null;
      this.a4 = Number(localStorage.getItem("xy.a4") || 442);
      this.tolerance = Number(localStorage.getItem("xy.tol") || 10);
      this.mode = Number(localStorage.getItem("xy.mode") || 0);
      this.antiInterference = localStorage.getItem("xy.anti") === "1";
      this.bpm = Number(localStorage.getItem("xy.bpm") || 96);
      this.beats = Number(localStorage.getItem("xy.beats") || 4);

      this.audioCtx = null;
      this.stream = null;
      this.analyser = null;
      this.rafId = null;
      this.tickTimer = null;
      this.pitchEngine = null;
      this.mpm = null;
      this.hpf = null;
      this.recentMidi = [];
      this.smoothedMidi = null;
      this.quietFrames = 0;

      this.live = false;
      this.metroOn = false;
      this.beatIndex = 0;
      this.forkOsc = null;
      this.taps = [];

      this.currentReading = null; // { freq, midi, key, cents, name, letter, octave, solfege, num, targetHz }
      this.isNoisy = false;
      this.trace = []; // last 140 points: { cents, label } | null
      this.wave = new Array(72).fill(0);
      this.lastTraceKey = -1;
      this.frameCounter = 0;

      this.bindUI();
      this.syncUI();
      this.drawDial();
    }

    ensureAudio() {
      if (!this.audioCtx) this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();
      return this.audioCtx;
    }

    setA4(val) {
      this.a4 = Math.max(400, Math.min(480, Math.round(val)));
      localStorage.setItem("xy.a4", String(this.a4));
      this.syncUI();
      this.drawDial();
    }

    setBpm(val) {
      this.bpm = Math.max(30, Math.min(240, Math.round(val)));
      localStorage.setItem("xy.bpm", String(this.bpm));
      this.syncUI();
      if (this.metroOn) {
        this.stopMetronome();
        this.startMetronome();
      }
    }

    bindUI() {
      const globalA4 = $("globalA4");
      if (globalA4) {
        globalA4.value = this.a4;
        globalA4.onchange = () => this.setA4(Number(globalA4.value));
      }

      $("dialTolBtn")?.addEventListener("click", () => {
        this.tolerance = this.tolerance === 10 ? 5 : 10;
        localStorage.setItem("xy.tol", String(this.tolerance));
        this.syncUI();
        this.drawDial();
      });

      $("tunerAntiBtn")?.addEventListener("click", () => {
        this.antiInterference = !this.antiInterference;
        localStorage.setItem("xy.anti", this.antiInterference ? "1" : "0");
        this.resetFilters();
        this.syncUI();
      });

      $("tunerModes")?.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-mode]");
        if (!btn) return;
        this.mode = Number(btn.dataset.mode);
        localStorage.setItem("xy.mode", String(this.mode));
        this.resetFilters();
        this.syncUI();
        this.drawDial();
      });

      $("tunerPowerBtn")?.addEventListener("click", () => {
        if (this.live) this.stopTuner();
        else this.startTuner();
      });

      $("tunerForkBtn")?.addEventListener("click", () => {
        const key = this.mode > 0 ? this.mode : 69;
        this.playReferenceTone(key);
      });

      $("forkGrid")?.addEventListener("click", (e) => {
        const tile = e.target.closest("button[data-midi]");
        if (!tile) return;
        this.playReferenceTone(Number(tile.dataset.midi));
      });

      $("tunerBpmBadge")?.addEventListener("click", () => {
        $("bpmSlider")?.focus();
      });

      $("tunerMetroToggle")?.addEventListener("click", () => this.toggleMetronome());
      $("metroMainToggle")?.addEventListener("click", () => this.toggleMetronome());

      $("bpmSlider")?.addEventListener("input", (e) => this.setBpm(Number(e.target.value)));
      $("bpmMinus")?.addEventListener("click", () => this.setBpm(this.bpm - 1));
      $("bpmPlus")?.addEventListener("click", () => this.setBpm(this.bpm + 1));

      $("metroMeters")?.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-beats]");
        if (!btn) return;
        this.beats = Number(btn.dataset.beats);
        localStorage.setItem("xy.beats", String(this.beats));
        this.syncUI();
        if (this.metroOn) {
          this.stopMetronome();
          this.startMetronome();
        }
      });

      $("tapTempoBtn")?.addEventListener("click", () => {
        const now = performance.now();
        if (this.taps.length && now - this.taps.at(-1) > 2200) this.taps.length = 0;
        this.taps.push(now);
        if (this.taps.length > 6) this.taps.shift();
        if (this.taps.length >= 2) {
          const avgMs = (this.taps.at(-1) - this.taps[0]) / (this.taps.length - 1);
          if (avgMs > 200) this.setBpm(Math.round(60000 / avgMs));
        }
      });
    }

    resetFilters() {
      this.recentMidi.length = 0;
      this.smoothedMidi = null;
      this.quietFrames = 0;
      this.isNoisy = false;
      this.currentReading = null;
      if (this.pitchEngine) this.pitchEngine.resetTrack();
    }

    syncUI() {
      if ($("globalA4")) $("globalA4").value = this.a4;
      if ($("dialA4Label")) $("dialA4Label").textContent = `A4 = ${this.a4}Hz`;
      if ($("forkA4Tag")) $("forkA4Tag").textContent = `A4 = ${this.a4} Hz`;
      if ($("dialTolBtn")) $("dialTolBtn").textContent = `判准 ±${this.tolerance}¢`;
      if ($("tunerAntiState")) $("tunerAntiState").textContent = this.antiInterference ? "开" : "关";
      $("tunerAntiBtn")?.classList.toggle("on", this.antiInterference);

      const key = this.mode > 0 ? this.mode : 69;
      if ($("tunerForkLabel")) {
        $("tunerForkLabel").textContent = `听标准音 ${Practice.noteName(key)} (${Practice.solfegeName(key)})`;
      }

      document.querySelectorAll("#tunerModes button").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.mode) === this.mode);
      });

      for (const m of [55, 62, 69, 76]) {
        const el = $(`hz-${m}`);
        if (el) el.textContent = Practice.midiToHz(m, this.a4).toFixed(1) + " Hz";
      }

      if ($("tunerBpmVal")) $("tunerBpmVal").textContent = this.bpm;
      if ($("metroBpmBig")) $("metroBpmBig").textContent = this.bpm;
      if ($("bpmSlider")) $("bpmSlider").value = this.bpm;
      if ($("tunerMetroToggle")) {
        $("tunerMetroToggle").textContent = this.metroOn ? "⏸" : "▶";
        $("tunerMetroToggle").classList.toggle("on", this.metroOn);
      }
      if ($("metroMainToggle")) {
        $("metroMainToggle").textContent = this.metroOn ? "⏸ 暂停打拍" : "▶ 开始打拍";
      }
      if ($("metroStatusTag")) {
        $("metroStatusTag").textContent = this.metroOn ? `${this.beats}/4 · 运行中` : "待机";
      }

      document.querySelectorAll("#metroMeters button").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.beats) === this.beats);
      });

      const dotsWrap = $("metroDots");
      if (dotsWrap && dotsWrap.children.length !== this.beats) {
        dotsWrap.replaceChildren();
        for (let i = 0; i < this.beats; i++) {
          const d = document.createElement("span");
          d.className = "beat-dot" + (i === 0 ? " accent" : "");
          dotsWrap.append(d);
        }
      }

      if ($("tunerPowerBtn")) {
        $("tunerPowerBtn").textContent = this.live ? "⏹ 停止调音" : "🎙 开始调音";
        $("tunerPowerBtn").classList.toggle("danger", this.live);
        $("tunerPowerBtn").classList.toggle("jade", !this.live);
      }
    }

    playReferenceTone(midiKey) {
      const ctx = this.ensureAudio();
      if (this.forkOsc) {
        try { this.forkOsc.stop(); } catch {}
        this.forkOsc = null;
        $("tunerForkBtn")?.classList.remove("playing");
        return;
      }
      const freq = Practice.midiToHz(midiKey, this.a4);
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
      gain.gain.setValueAtTime(0.22, now + 1.9);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 2.3);
      gain.connect(ctx.destination);

      // Warm violin-like harmonic tone (fundamental + gentle 2nd & 3rd harmonics)
      const oscs = [
        [1, 0.72],
        [2, 0.2],
        [3, 0.08],
      ].map(([h, w]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq * h;
        g.gain.value = w;
        o.connect(g).connect(gain);
        o.start(now);
        o.stop(now + 2.35);
        return o;
      });
      this.forkOsc = {
        stop: () => oscs.forEach((o) => { try { o.stop(); } catch {} }),
      };
      $("tunerForkBtn")?.classList.add("playing");
      oscs[0].onended = () => {
        this.forkOsc = null;
        $("tunerForkBtn")?.classList.remove("playing");
      };
    }

    toggleMetronome() {
      if (this.metroOn) this.stopMetronome();
      else this.startMetronome();
    }

    startMetronome() {
      const ctx = this.ensureAudio();
      this.metroOn = true;
      this.beatIndex = 0;
      const pulse = () => {
        const idx = this.beatIndex % this.beats;
        const accent = idx === 0;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = accent ? 1480 : 960;
        g.gain.setValueAtTime(accent ? 0.24 : 0.14, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.036);
        o.connect(g).connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 0.045);

        const dots = $("metroDots")?.children || [];
        for (let i = 0; i < dots.length; i++) dots[i].classList.toggle("lit", i === idx);
        this.beatIndex++;
      };
      pulse();
      this.tickTimer = setInterval(pulse, 60000 / this.bpm);
      this.syncUI();
    }

    stopMetronome() {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
      this.metroOn = false;
      const dots = $("metroDots")?.children || [];
      for (let i = 0; i < dots.length; i++) dots[i].classList.remove("lit");
      this.syncUI();
    }

    async startTuner() {
      if (this.live) return;
      try {
        const ctx = this.ensureAudio();
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
        });
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 4096;
        ctx.createMediaStreamSource(this.stream).connect(this.analyser);

        this.pitchEngine = new Practice.NearFieldPitchEngine(ctx.sampleRate);
        this.mpm = PitchDetector.forFloat32Array(2048);
        this.hpf = new Practice.ButterworthHPF4(ctx.sampleRate, 145);
        this.buf4096 = new Float32Array(4096);
        this.buf2048 = new Float32Array(2048);
        this.resetFilters();
        this.trace.length = 0;
        this.wave.fill(0);
        this.live = true;
        this.syncUI();

        let lastTime = 0;
        const loop = (ts) => {
          if (!this.live) return;
          if (ts - lastTime >= 32) {
            lastTime = ts;
            this.processFrame();
          }
          this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
      } catch (err) {
        if (window.toast) window.toast("无法打开麦克风，请检查系统麦克风权限");
        this.stopTuner();
      }
    }

    stopTuner() {
      this.live = false;
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.analyser = null;
      this.isNoisy = false;
      this.syncUI();
      this.drawDial();
    }

    processFrame() {
      if (!this.analyser || !this.audioCtx) return;
      const sr = this.audioCtx.sampleRate;
      this.analyser.getFloatTimeDomainData(this.buf4096);

      // Compute raw energy for bottom waveform visual
      let rawSq = 0;
      for (let i = 0; i < 1024; i++) rawSq += this.buf4096[3072 + i] ** 2;
      const rawRms = Math.sqrt(rawSq / 1024);
      this.wave.shift();
      this.wave.push(Math.min(1, rawRms * 5.2));

      // Pause updates while playing reference fork tone to avoid self-feedback
      if (this.forkOsc) {
        this.drawDial();
        return;
      }

      let freq = 0;
      let noisy = false;

      if (this.antiInterference) {
        const res = this.pitchEngine.analyze(this.buf4096, {
          sr,
          a4: this.a4,
          mode: this.mode,
          trackLock: true,
          isFullWindow: true,
        });
        freq = res.freq;
        noisy = res.noisy;
      } else {
        // Standard high-precision HPF + MPM
        const slice = this.buf4096.subarray(2048);
        this.hpf.reset();
        const filt = this.hpf.processBlock(slice, this.buf2048);
        let sq = 0;
        for (let i = 0; i < filt.length; i++) sq += filt[i] * filt[i];
        const rms = Math.sqrt(sq / filt.length);
        if (rms > 0.0014) {
          const [f, q] = this.mpm.findPitch(filt, sr);
          if (f >= 180 && f <= 2650 && q >= 0.8 && Number.isFinite(f)) {
            const m = Practice.hzToMidi(f, this.a4);
            this.quietFrames = 0;
            this.recentMidi.push(m);
            if (this.recentMidi.length > 5) this.recentMidi.shift();
            if (this.recentMidi.length >= 2) {
              const med = this.recentMidi.slice().sort((a, b) => a - b)[this.recentMidi.length >> 1];
              if (this.smoothedMidi == null || Math.abs(med - this.smoothedMidi) >= 0.45) {
                this.smoothedMidi = med;
              } else {
                const alpha = Math.abs(med - this.smoothedMidi) > 0.12 ? 0.46 : 0.22;
                this.smoothedMidi += alpha * (med - this.smoothedMidi);
              }
              freq = Practice.midiToHz(this.smoothedMidi, this.a4);
            }
          } else {
            noisy = rms > 0.025;
            this.quietFrames++;
            if (this.quietFrames >= 4) this.recentMidi.length = 0;
            if (this.quietFrames >= 10) this.smoothedMidi = null;
            else if (this.smoothedMidi != null) freq = Practice.midiToHz(this.smoothedMidi, this.a4);
          }
        } else {
          this.quietFrames++;
          if (this.quietFrames >= 4) this.recentMidi.length = 0;
          if (this.quietFrames >= 10) this.smoothedMidi = null;
        }
      }

      this.isNoisy = noisy;
      this.currentReading = freq > 0 ? Practice.describePitch(freq, this.a4, this.mode) : null;

      if (++this.frameCounter % 2 === 0) {
        if (this.currentReading) {
          const k = this.currentReading.key;
          const switched = k !== this.lastTraceKey;
          if (switched) {
            this.trace.push(null);
            this.lastTraceKey = k;
          }
          this.trace.push({
            cents: this.currentReading.cents,
            label: switched ? this.currentReading.letter : null,
          });
        } else {
          this.trace.push(null);
          this.lastTraceKey = -1;
        }
        while (this.trace.length > 140) this.trace.shift();
      }

      this.drawDial();
    }

    drawDial() {
      const c = this.ctx2d;
      if (!c) return;
      const W = 760;
      const H = 620;
      c.clearRect(0, 0, W, H);

      // 1. Upper dark charcoal gauge background
      c.fillStyle = "#26303a";
      c.fillRect(0, 0, W, 310);

      // Middle charcoal band for huge note name (matching reference pro tuner layout!)
      c.fillStyle = "#36434f";
      c.fillRect(0, 310, W, 152);

      // Lower dark pitch trace + waveform area
      c.fillStyle = "#1d262f";
      c.fillRect(0, 462, W, H - 462);

      const reading = this.currentReading;
      const key = reading ? reading.key : this.mode > 0 ? this.mode : null;
      const cents = reading ? reading.cents : null;
      const inZone = cents != null && Math.abs(cents) <= this.tolerance;

      // Target frequency header (plenty of clearance above 0-cent tick label)
      c.textAlign = "center";
      c.fillStyle = "#79b8ff";
      c.font = '600 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      if (reading) {
        c.fillText(`${reading.name} (${reading.solfege}): ${reading.freq.toFixed(1)} Hz`, W / 2, 54);
      } else if (key != null) {
        c.fillText(
          `目标 ${Practice.noteName(key)} (${Practice.solfegeName(key)}): ${Practice.midiToHz(key, this.a4).toFixed(1)} Hz`,
          W / 2,
          54
        );
      } else {
        c.fillStyle = "#8ca2b8";
        c.fillText(this.live ? "请拉响琴弦…" : "点击下方「开始调音」开启拾音", W / 2, 54);
      }

      // Precision semicircular gauge (-50 to +50 cents)
      const cx = W / 2;
      const cy = 332;
      const rOuter = 212;
      const rInner = 182;
      const maxDeg = 58; // +/-58 degrees sweep

      // Center safe zone wedge glow
      c.save();
      c.beginPath();
      c.moveTo(cx, cy);
      const tolRad = ((this.tolerance / 50) * maxDeg * Math.PI) / 180;
      c.arc(cx, cy, rInner - 8, -Math.PI / 2 - tolRad, -Math.PI / 2 + tolRad);
      c.closePath();
      c.fillStyle = inZone ? "rgba(140, 224, 75, 0.20)" : "rgba(120, 170, 195, 0.11)";
      c.fill();
      c.restore();

      // 100 fine tick marks
      for (let i = -50; i <= 50; i += 1) {
        const major = i % 10 === 0;
        const mid = i % 5 === 0;
        if (!major && !mid && i % 2 !== 0) continue;
        const ang = -Math.PI / 2 + ((i / 50) * maxDeg * Math.PI) / 180;
        const inside = Math.abs(i) <= this.tolerance;
        const len = major ? 28 : mid ? 19 : 13;
        c.strokeStyle = inside ? "#9ae64b" : major ? "#9cb6d4" : "#5e768f";
        c.lineWidth = major ? 2.8 : 1.5;
        c.beginPath();
        c.moveTo(cx + Math.cos(ang) * (rOuter - len), cy + Math.sin(ang) * (rOuter - len));
        c.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
        c.stroke();

        if (major) {
          c.fillStyle = inside ? "#a8f05b" : "#8aa6c4";
          c.font = "600 15px -apple-system, sans-serif";
          const tx = cx + Math.cos(ang) * (rOuter + 20);
          const ty = cy + Math.sin(ang) * (rOuter + 20) + 5;
          c.fillText(String(i), tx, ty);
        }
      }

      // Adjacent note labels left & right (e.g. G#4 / A#4)
      if (key != null) {
        c.font = "600 17px -apple-system, sans-serif";
        c.fillStyle = "#8aa6c4";
        c.textAlign = "left";
        c.fillText(Practice.noteName(key - 1), 62, 294);
        c.textAlign = "right";
        c.fillText(Practice.noteName(key + 1), W - 62, 294);
        c.textAlign = "center";
      }

      // NOISY badge (left inside dial, like reference app)
      c.font = "700 22px -apple-system, sans-serif";
      c.fillStyle = this.isNoisy ? "#fbbf24" : "rgba(148, 163, 184, 0.14)";
      c.fillText("NOISY", cx - 122, 266);

      // Right cent digital readout box (reference app signature!)
      const boxX = cx + 52;
      const boxY = 230;
      const boxW = 148;
      const boxH = 56;
      c.fillStyle = "rgba(44, 62, 82, 0.85)";
      c.strokeStyle = cents == null ? "#51657a" : inZone ? "#8ce04b" : cents > 0 ? "#ef4444" : "#5cc8ff";
      c.lineWidth = 2;
      this.roundRect(c, boxX, boxY, boxW, boxH, 10);
      c.fill();
      c.stroke();
      c.font = "700 32px -apple-system, sans-serif";
      c.fillStyle = cents == null ? "#7b91a8" : inZone ? "#9ae64b" : cents > 0 ? "#fca5a5" : "#7dd3fc";
      const centStr = cents == null ? "— ¢" : `${cents > 0 ? "+" : ""}${cents}¢`;
      c.fillText(centStr, boxX + boxW / 2, boxY + 39);

      // Bold Red Needle (or Green when locked in tune)
      if (cents != null) {
        const clamped = Math.max(-50, Math.min(50, cents));
        const ang = -Math.PI / 2 + ((clamped / 50) * maxDeg * Math.PI) / 180;
        c.strokeStyle = inZone ? "#8ce04b" : "#ef4444";
        c.lineWidth = 5;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(cx + Math.cos(ang) * (rOuter - 4), cy + Math.sin(ang) * (rOuter - 4));
        c.stroke();
        c.fillStyle = inZone ? "#8ce04b" : "#ef4444";
        c.beginPath();
        c.arc(cx, cy, 8, 0, Math.PI * 2);
        c.fill();
      }

      // 2. Huge centered Note Name + Solfege (Do Re Mi Fa Sol La Si)
      if (key != null) {
        const noteFull = Practice.noteName(key);
        const sol = Practice.solfegeName(key);
        const num = Practice.solfegeNum(key);
        c.fillStyle = "#ffffff";
        c.font = "700 104px -apple-system, BlinkMacSystemFont, sans-serif";
        c.textAlign = "center";
        c.fillText(noteFull, cx - 54, 418);

        // Solfege pill next to big note
        const pillX = cx + 74;
        const pillY = 348;
        c.fillStyle = inZone ? "rgba(140, 224, 75, 0.18)" : "rgba(125, 211, 252, 0.15)";
        c.strokeStyle = inZone ? "#8ce04b" : "#5cc8ff";
        c.lineWidth = 1.6;
        this.roundRect(c, pillX, pillY, 136, 76, 14);
        c.fill();
        c.stroke();

        c.fillStyle = inZone ? "#a8f05b" : "#bae6fd";
        c.font = "700 34px -apple-system, sans-serif";
        c.fillText(sol, pillX + 68, pillY + 42);
        c.fillStyle = "#cbd5e1";
        c.font = "600 16px -apple-system, sans-serif";
        const statusTxt =
          cents == null
            ? `唱名 ${num}`
            : inZone
              ? `简谱 ${num} · 准确`
              : cents < 0
                ? `简谱 ${num} · 偏低`
                : `简谱 ${num} · 偏高`;
        c.fillText(statusTxt, pillX + 68, pillY + 66);
      } else {
        c.fillStyle = "#94a3b8";
        c.font = "700 72px -apple-system, sans-serif";
        c.fillText("—", cx, 410);
      }

      // 3. Real-time scrolling Pitch Trace (-40..+40 cents)
      const gLeft = 46;
      const gRight = W - 18;
      const gTop = 474;
      const gBottom = 568;
      const gMid = (gTop + gBottom) / 2;
      const gHalf = (gBottom - gTop) / 2;

      // Safe +/-tolerance green band
      const bandH = (this.tolerance / 45) * gHalf;
      c.fillStyle = "rgba(140, 224, 75, 0.11)";
      c.fillRect(gLeft, gMid - bandH, gRight - gLeft, bandH * 2);

      // Grid lines
      c.font = "500 11px -apple-system, sans-serif";
      c.textAlign = "right";
      for (const v of [-40, -20, -10, 0, 10, 20, 40]) {
        const y = gMid - (v / 45) * gHalf;
        c.strokeStyle = v === 0 ? "rgba(140,224,75,0.45)" : "rgba(148,163,184,0.16)";
        c.lineWidth = v === 0 ? 1.4 : 1;
        c.beginPath();
        c.moveTo(gLeft, y);
        c.lineTo(gRight, y);
        c.stroke();
        if (Math.abs(v) !== 20) {
          c.fillStyle = "#8aa0b8";
          c.fillText(String(v), gLeft - 8, y + 4);
        }
      }
      for (let i = 0; i <= 14; i++) {
        const x = gLeft + (i / 14) * (gRight - gLeft);
        c.strokeStyle = "rgba(148,163,184,0.10)";
        c.beginPath();
        c.moveTo(x, gTop);
        c.lineTo(x, gBottom);
        c.stroke();
      }

      // Trace polyline
      c.strokeStyle = "#ffffff";
      c.lineWidth = 2.6;
      c.lineJoin = "round";
      c.beginPath();
      let drawing = false;
      const stepX = (gRight - gLeft) / 139;
      for (let i = 0; i < this.trace.length; i++) {
        const pt = this.trace[i];
        if (!pt) {
          drawing = false;
          continue;
        }
        const x = gRight - (this.trace.length - 1 - i) * stepX;
        const y = gMid - (Math.max(-45, Math.min(45, pt.cents)) / 45) * gHalf;
        if (!drawing) {
          c.moveTo(x, y);
          drawing = true;
        } else {
          c.lineTo(x, y);
        }
        if (pt.label && x > gLeft + 14) {
          c.fillStyle = "#cbd5e1";
          c.font = "600 13px -apple-system, sans-serif";
          c.textAlign = "center";
          c.fillText(pt.label, x, gTop + 14);
        }
      }
      c.stroke();

      // 4. Bottom live audio waveform bars
      const wTop = 580;
      const wH = 30;
      const barW = (gRight - gLeft) / this.wave.length;
      c.fillStyle = "#6289b8";
      for (let i = 0; i < this.wave.length; i++) {
        const amp = Math.max(2, this.wave[i] * wH);
        const x = gLeft + i * barW;
        c.fillRect(x + 1, wTop + (wH - amp) / 2, Math.max(2, barW - 3), amp);
      }
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  scope.TunerUI = TunerController;
})(window);
