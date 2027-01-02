/* Violin Trainer 2.1 Pro Tuner Controller:
 * - Auto-starts listening upon entering Tuner tab (no redundant Start/Stop button; click dial to pause/resume)
 * - Display mode toggle: Note Name (A4) OR Solfege (La) — single massive centered hero text!
 * - In-tune visual pop: entire center band glows emerald green and the giant note turns vivid green!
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
      this.mode = Number(localStorage.getItem("xy.mode") ?? -1); // default full chromatic!
      this.displayMode = localStorage.getItem("xy.dispMode") || "letter"; // "letter" | "solfege"
      this.antiInterference = localStorage.getItem("xy.anti") === "1";
      this.bpm = Number(localStorage.getItem("xy.bpm") || 96);
      this.beats = Number(localStorage.getItem("xy.beats") || 4);

      this.audioCtx = null;
      this.micGeneration = 0;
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
      this.userPaused = false;
      this.metroOn = false;
      this.beatIndex = 0;
      this.forkOsc = null;
      this.taps = [];

      this.currentReading = null;
      this.isNoisy = false;
      this.trace = [];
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

      $("phoneA4").onchange = e => this.setA4(e.target.value === "" ? this.a4 : Number(e.target.value));
      this.canvas.addEventListener("keydown", e => {
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); $("dialShell").click(); }
      });
      $("dialTolBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.tolerance = this.tolerance === 10 ? 5 : 10;
        localStorage.setItem("xy.tol", String(this.tolerance));
        this.syncUI();
        this.drawDial();
      });

      $("dialShell")?.addEventListener("click", () => {
        if (this.live) {
          this.userPaused = true;
          this.stopTuner();
        } else {
          this.userPaused = false;
          this.startTuner();
        }
      });

      document.querySelectorAll(".dm-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.displayMode = btn.dataset.disp;
          localStorage.setItem("xy.dispMode", this.displayMode);
          this.syncUI();
          this.drawDial();
        });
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

      $("tunerForkBtn")?.addEventListener("click", () => {
        const key = this.mode > 0 ? this.mode : 69;
        this.playReferenceTone(key);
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

    onEnterView() {
      this.drawDial();
      const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || "") ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (!this.live && !this.userPaused) {
        if (isIos) {
          // iOS Safari requires direct user tap on dial to unlock microphone/audio cleanly
          this.syncUI();
          this.drawDial();
        } else {
          this.startTuner(true);
        }
      }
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
      $("phoneA4").value = this.a4;
      this.canvas.setAttribute("aria-pressed", String(this.live));
      if ($("dialA4Label")) $("dialA4Label").textContent = `A4 = ${this.a4}Hz`;
      if ($("dialTolBtn")) $("dialTolBtn").textContent = `判准 ±${this.tolerance}¢`;
      if ($("tunerAntiState")) $("tunerAntiState").textContent = this.antiInterference ? "开" : "关";
      $("tunerAntiBtn")?.classList.toggle("on", this.antiInterference);

      const pill = $("dialLivePill");
      if (pill) {
        pill.textContent = this.live ? "● 监听中" : "点击监听";
        pill.classList.toggle("paused", !this.live);
      }

      document.querySelectorAll(".dm-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.disp === this.displayMode);
      });

      const key = this.mode > 0 ? this.mode : 69;
      if ($("tunerForkLabel")) {
        $("tunerForkLabel").textContent =
          this.displayMode === "solfege" ? Practice.solfegeName(key) : Practice.noteName(key);
      }

      document.querySelectorAll("#tunerModes button").forEach((b) => {
        const key = Number(b.dataset.mode);
        b.classList.toggle("active", key === this.mode);
        b.setAttribute("aria-pressed", String(key === this.mode));
        b.textContent = key === -1 ? "全音域" : key === 0 ? "空弦" :
          (this.displayMode === "solfege" ? Practice.solfegeName(key) : Practice.noteName(key)).replace(/\d+/g, "");
      });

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
      gain.gain.linearRampToValueAtTime(0.2, now + 0.04);
      gain.gain.setValueAtTime(0.2, now + 1.8);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 2.2);
      gain.connect(ctx.destination);
      const oscs = [[1, 0.7], [2, 0.22], [3, 0.08]].map(([h, w]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = freq * h;
        g.gain.value = w;
        o.connect(g).connect(gain);
        o.start(now);
        o.stop(now + 2.25);
        return o;
      });
      this.forkOsc = { stop: () => oscs.forEach((o) => { try { o.stop(); } catch {} }) };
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

    async startTuner(silentOnFail = false) {
      if (this.live) return;
      const generation = ++this.micGeneration;
      try {
        const ctx = this.ensureAudio();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
        });
        if (generation !== this.micGeneration) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        this.stream = stream;
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 4096;
        ctx.createMediaStreamSource(this.stream).connect(this.analyser);

        this.pitchEngine = new Practice.NearFieldPitchEngine(ctx.sampleRate);
        this.mpm = PitchDetector.forFloat32Array(2048);
        this.hpf = new Practice.ButterworthHPF4(ctx.sampleRate, 125);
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
      } catch {
        if (generation !== this.micGeneration) return;
        if (!silentOnFail && window.toast) window.toast("点击表盘授权麦克风即可开始调音");
        this.stopTuner();
      }
    }

    stopTuner() {
      ++this.micGeneration;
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

      let rawSq = 0;
      for (let i = 0; i < 1024; i++) rawSq += this.buf4096[3072 + i] ** 2;
      const rawRms = Math.sqrt(rawSq / 1024);
      this.wave.shift();
      this.wave.push(Math.min(1, rawRms * 5.2));

      if (this.forkOsc) {
        this.drawDial();
        return;
      }

      let freq = 0;
      let noisy = false;

      if (this.antiInterference) {
        const res = this.pitchEngine.analyze(this.buf4096, {
          sr, a4: this.a4, mode: this.mode, trackLock: true, isFullWindow: true,
        });
        freq = res.freq;
        noisy = res.noisy;
      } else {
        const slice = this.buf4096.subarray(2048);
        this.hpf.reset();
        const filt = this.hpf.processBlock(slice, this.buf2048);
        let sq = 0;
        for (let i = 0; i < filt.length; i++) sq += filt[i] * filt[i];
        const rms = Math.sqrt(sq / filt.length);
        if (rms > 0.0014) {
          const [f, q] = this.mpm.findPitch(filt, sr);
          if (f >= 155 && f <= 2650 && q >= 0.8 && Number.isFinite(f)) {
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
          const lbl = this.displayMode === "solfege" ? this.currentReading.solfege : this.currentReading.letter;
          this.trace.push({ cents: this.currentReading.cents, label: switched ? lbl : null });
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
      const phone = window.matchMedia("(max-width: 768px)").matches;
      const H = phone ? 906 : 600;
      if (this.canvas.height !== H) this.canvas.height = H;
      c.clearRect(0, 0, W, H);

      const reading = this.currentReading;
      const key = reading ? reading.key : this.mode > 0 ? this.mode : null;
      const cents = reading ? reading.cents : null;
      const inZone = cents != null && Math.abs(cents) <= this.tolerance;

      if (phone) return this.drawPhone(c, key, cents, inZone);
      // 1. Upper charcoal gauge panel
      c.fillStyle = "#26303a";
      c.fillRect(0, 0, W, 304);

      // 2. Middle hero band — glows lush emerald when in tune!
      c.fillStyle = inZone ? "#1e4234" : "#34414e";
      c.fillRect(0, 304, W, 146);
      if (inZone) {
        c.fillStyle = "rgba(110, 231, 85, 0.14)";
        c.fillRect(0, 304, W, 146);
      }

      // 3. Lower dark pitch trace + waveform area
      c.fillStyle = "#1d262f";
      c.fillRect(0, 450, W, H - 450);

      const labelOf = (k) => (this.displayMode === "solfege" ? Practice.solfegeName(k) : Practice.noteName(k));

      // Header frequency line (placed cleanly below top overlay pills across both desktop & iPhone)
      c.textAlign = "center";
      c.fillStyle = inZone ? "#86efac" : "#79b8ff";
      c.font = '600 19px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      if (reading) {
        c.fillText(`${labelOf(reading.key)}: ${reading.freq.toFixed(1)} Hz`, W / 2, 82);
      } else if (key != null) {
        c.fillStyle = "#94acc4";
        c.fillText(`目标 ${labelOf(key)}: ${Practice.midiToHz(key, this.a4).toFixed(1)} Hz`, W / 2, 82);
      } else {
        c.fillStyle = "#8ca2b8";
        c.fillText(this.live ? "请拉响琴弦…" : "轻触表盘开启麦克风监听", W / 2, 82);
      }

      // Precision semicircular gauge
      const cx = W / 2;
      const cy = 324;
      const rOuter = 206;
      const rInner = 176;
      const maxDeg = 58;

      c.save();
      c.beginPath();
      c.moveTo(cx, cy);
      const tolRad = ((this.tolerance / 50) * maxDeg * Math.PI) / 180;
      c.arc(cx, cy, rInner - 8, -Math.PI / 2 - tolRad, -Math.PI / 2 + tolRad);
      c.closePath();
      c.fillStyle = inZone ? "rgba(110, 231, 85, 0.28)" : "rgba(120, 170, 195, 0.11)";
      c.fill();
      c.restore();

      for (let i = -50; i <= 50; i += 1) {
        const major = i % 10 === 0;
        const mid = i % 5 === 0;
        if (!major && !mid && i % 2 !== 0) continue;
        const ang = -Math.PI / 2 + ((i / 50) * maxDeg * Math.PI) / 180;
        const inside = Math.abs(i) <= this.tolerance;
        const len = major ? 27 : mid ? 18 : 12;
        c.strokeStyle = inside ? "#7ae958" : major ? "#9cb6d4" : "#5e768f";
        c.lineWidth = major ? 2.8 : 1.5;
        c.beginPath();
        c.moveTo(cx + Math.cos(ang) * (rOuter - len), cy + Math.sin(ang) * (rOuter - len));
        c.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
        c.stroke();

        if (major) {
          c.fillStyle = inside ? "#96f275" : "#8aa6c4";
          c.font = "600 15px -apple-system, sans-serif";
          c.fillText(
            String(i),
            cx + Math.cos(ang) * (rOuter + 19),
            cy + Math.sin(ang) * (rOuter + 19) + 5
          );
        }
      }

      if (key != null) {
        c.font = "600 16px -apple-system, sans-serif";
        c.fillStyle = "#8aa6c4";
        c.textAlign = "left";
        c.fillText(labelOf(key - 1), 62, 286);
        c.textAlign = "right";
        c.fillText(labelOf(key + 1), W - 62, 286);
        c.textAlign = "center";
      }

      // NOISY lamp
      c.font = "700 22px -apple-system, sans-serif";
      c.fillStyle = this.isNoisy ? "#fbbf24" : "rgba(148, 163, 184, 0.14)";
      c.fillText("NOISY", cx - 122, 260);

      // Right cent digital box
      const boxX = cx + 52;
      const boxY = 224;
      const boxW = 148;
      const boxH = 54;
      c.fillStyle = inZone ? "rgba(30, 82, 54, 0.9)" : "rgba(44, 62, 82, 0.85)";
      c.strokeStyle = cents == null ? "#51657a" : inZone ? "#6ee755" : cents > 0 ? "#ef4444" : "#5cc8ff";
      c.lineWidth = 2.2;
      this.roundRect(c, boxX, boxY, boxW, boxH, 10);
      c.fill();
      c.stroke();
      c.font = "700 31px -apple-system, sans-serif";
      c.fillStyle = cents == null ? "#7b91a8" : inZone ? "#86efac" : cents > 0 ? "#fca5a5" : "#7dd3fc";
      const centStr = cents == null ? "— ¢" : `${cents > 0 ? "+" : ""}${cents}¢`;
      c.fillText(centStr, boxX + boxW / 2, boxY + 38);

      // Needle
      if (cents != null) {
        const clamped = Math.max(-50, Math.min(50, cents));
        const ang = -Math.PI / 2 + ((clamped / 50) * maxDeg * Math.PI) / 180;
        c.strokeStyle = inZone ? "#6ee755" : "#ef4444";
        c.lineWidth = 5;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(cx + Math.cos(ang) * (rOuter - 4), cy + Math.sin(ang) * (rOuter - 4));
        c.stroke();
        c.fillStyle = inZone ? "#6ee755" : "#ef4444";
        c.beginPath();
        c.arc(cx, cy, 8, 0, Math.PI * 2);
        c.fill();
      }

      // 2. SINGLE MASSIVE CENTERED NOTE OR SOLFEGE — TURNS VIVID GREEN WHEN IN TUNE!
      c.textAlign = "center";
      if (key != null) {
        const heroText = this.displayMode === "solfege" ? Practice.solfegeName(key) : Practice.noteName(key);
        const heroColor = cents == null ? "#ffffff" : inZone ? "#6ee755" : cents < 0 ? "#7dd3fc" : "#fca5a5";
        c.fillStyle = heroColor;
        const heroSize = heroText.length >= 3 ? 98 : 114;
        c.font = `750 ${heroSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        c.fillText(heroText, cx, 412);

        // Subtle status caption right below hero when active
        if (cents != null) {
          c.font = "650 15px -apple-system, sans-serif";
          c.fillStyle = inZone ? "#86efac" : cents < 0 ? "#bae6fd" : "#fecaca";
          const st = inZone ? "音准准确" : cents < 0 ? `偏低 ${-cents}¢` : `偏高 +${cents}¢`;
          c.fillText(st, cx, 439);
        }
      } else {
        c.fillStyle = "#94a3b8";
        c.font = "700 76px -apple-system, sans-serif";
        c.fillText("—", cx, 404);
      }

      // 3. Scrolling Pitch Trace
      const gLeft = 46;
      const gRight = W - 18;
      const gTop = 462;
      const gBottom = 550;
      const gMid = (gTop + gBottom) / 2;
      const gHalf = (gBottom - gTop) / 2;

      const bandH = (this.tolerance / 45) * gHalf;
      c.fillStyle = "rgba(110, 231, 85, 0.12)";
      c.fillRect(gLeft, gMid - bandH, gRight - gLeft, bandH * 2);

      c.font = "500 11px -apple-system, sans-serif";
      c.textAlign = "right";
      for (const v of [-40, -20, -10, 0, 10, 20, 40]) {
        const y = gMid - (v / 45) * gHalf;
        c.strokeStyle = v === 0 ? "rgba(110,231,85,0.45)" : "rgba(148,163,184,0.16)";
        c.lineWidth = v === 0 ? 1.4 : 1;
        c.beginPath();
        c.moveTo(gLeft, y);
        c.lineTo(gRight, y);
        c.stroke();
        if (v === -40 || v === 0 || v === 40) {
          c.fillStyle = v === 0 ? "#86efac" : "#8aa0b8";
          c.fillText(v > 0 ? "+40" : String(v), gLeft - 8, y + 4);
        }
      }

      c.strokeStyle = "#ffffff";
      c.lineWidth = 2.5;
      c.lineJoin = "round";
      c.beginPath();
      let drawing = false;
      const stepX = (gRight - gLeft) / 139;
      for (let i = 0; i < this.trace.length; i++) {
        const pt = this.trace[i];
        if (!pt) { drawing = false; continue; }
        const x = gRight - (this.trace.length - 1 - i) * stepX;
        const y = gMid - (Math.max(-45, Math.min(45, pt.cents)) / 45) * gHalf;
        if (!drawing) { c.moveTo(x, y); drawing = true; } else c.lineTo(x, y);
        if (pt.label && x > gLeft + 14) {
          c.fillStyle = "#cbd5e1";
          c.font = "600 12.5px -apple-system, sans-serif";
          c.textAlign = "center";
          c.fillText(pt.label, x, gTop + 13);
        }
      }
      c.stroke();

      // 4. Bottom live waveform bars
      const wTop = 562;
      const wH = 28;
      const barW = (gRight - gLeft) / this.wave.length;
      c.fillStyle = inZone ? "#6ee755" : "#6289b8";
      for (let i = 0; i < this.wave.length; i++) {
        const amp = Math.max(2, this.wave[i] * wH);
        const x = gLeft + i * barW;
        c.fillRect(x + 1, wTop + (wH - amp) / 2, Math.max(2, barW - 3), amp);
      }
    }

drawPhone(c, key, cents, inZone) {
      const label = key == null ? "—" :
        (this.displayMode === "solfege" ? Practice.solfegeName(key) : Practice.noteName(key));
      const color = cents == null ? "#e5edf6" : inZone ? "#79f497" : cents < 0 ? "#7ecaff" : "#ff9386";
      const text = (str, x, y, size, fill, weight=600) => {
        c.font = weight+" "+size+"px -apple-system, sans-serif";
        c.fillStyle = fill;
        c.fillText(str, x, y);
      };
      c.save();
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#162738";
      c.fillRect(0,0,760,906);
      const cx=380,cy=428,angle=v=>v*Math.PI/144-Math.PI/2;
      const arc=(a,b,r,w,ink)=>{
        c.strokeStyle=ink;c.lineWidth=w;c.beginPath();c.arc(cx,cy,r,angle(a),angle(b));c.stroke();
      };
      arc(-50,50,278,7,"#40586b");
      arc(-this.tolerance,this.tolerance,278,8,"#71e5ad");
      for(let v=-50;v<=50;v+=2){
        const big=v%10===0, x=Math.cos(angle(v)),y=Math.sin(angle(v));
        c.strokeStyle=Math.abs(v)<=this.tolerance?"#70ebb0":big?"#e1ebf5":"#7690a6";
        c.lineWidth=big?4:2;
        c.beginPath();c.moveTo(cx+x*264,cy+y*264);
        c.lineTo(cx+x*(big?231:249),cy+y*(big?231:249));c.stroke();
        if(big)text((v>0?"+":"")+v,cx+310*x,cy+310*y,25,v===0?"#71e5ad":"#cad8e4");
      }
      if(cents!=null){
        const a=angle(Math.max(-50,Math.min(50,cents)));
        c.lineWidth=7;c.strokeStyle=color;c.lineCap="round";
        c.beginPath();c.moveTo(cx,cy);c.lineTo(cx+274*Math.cos(a),cy+274*Math.sin(a));c.stroke();
      }
      c.fillStyle=color;c.beginPath();c.arc(cx,cy,11,0,Math.PI*2);c.fill();
      const hz=this.currentReading?.freq ?? (key==null?null:Practice.midiToHz(key,this.a4));
      text(hz==null?"— Hz":hz.toFixed(1)+" Hz",155,399,32,"#c2d1df");
      text(cents==null?"— ¢":(cents>0?"+":"")+cents+" ¢",605,399,38,color,700);
      c.fillStyle=inZone?"#154539":"#20384c";c.fillRect(0,462,760,266);
      text(label,cx,561,label.length>3?121:158,color,750);
      const status=!this.live?"轻触表盘开启监听":this.isNoisy?"干扰较强":cents==null?"请拉响琴弦":inZone?"音准准确":cents<0?"偏低 ↑":"偏高 ↓";
      text(status,cx,682,33,this.isNoisy?"#ffd38a":color);
      c.fillStyle="#102031";c.fillRect(0,728,760,178);
      c.fillStyle="#193b3b";c.fillRect(0,816-this.tolerance*1.5,760,this.tolerance*3);
      c.fillStyle="#508477";c.fillRect(0,815,760,2);
      c.beginPath();c.lineWidth=4;c.strokeStyle="#dae8f5";
      let linked=false;
      this.trace.forEach((pt,i)=>{
        if(!pt){linked=false;return}
        const x=757-(this.trace.length-1-i)*5.4,y=816-1.5*Math.max(-50,Math.min(50,pt.cents));
        if(linked)c.lineTo(x,y);else c.moveTo(x,y);
        linked=true;
      });
      c.stroke();c.restore();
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
