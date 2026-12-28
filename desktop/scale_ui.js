/* Violin Trainer 2.1 Scale & Arpeggio Companion Engine (Desktop).
 * Synthesizes warm bowed-string play-along guide tones & continuous tonic Drone,
 * synchronized with compact staff highlighting and real-time mic intonation check.
 */
(function (scope) {
  "use strict";

  const $ = (id) => document.getElementById(id);

  class ScaleCompanionUI {
    constructor() {
      this.type = localStorage.getItem("xy.scale.type") || "major";
      this.keyId = localStorage.getItem("xy.scale.key") || "G";
      this.octaves = Number(localStorage.getItem("xy.scale.oct") || 1);
      this.bpm = Number(localStorage.getItem("xy.scale.bpm") || 60);

      this.current = null;
      this.targets = [];
      this.glyphs = [];
      this.audioCtx = null;
      this.timers = [];
      this.activeMode = null; // "playAlong" | "drone" | "listen" | null
      this.droneNodes = null;
      this.micStream = null;
      this.micRaf = null;
      this.activeIdx = -1;
      this.follower = null;

      this.bindUI();
      this.renderSelectors();
      this.rebuildScale();
    }

    a4() {
      return window.tunerApp?.a4 || Number($("globalA4")?.value || 442);
    }

    ensureAudio() {
      if (!this.audioCtx) this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();
      return this.audioCtx;
    }

    playWarmTone(midiKey, durationSec = 0.75, vol = 0.2) {
      const ctx = this.ensureAudio();
      const freq = Practice.midiToHz(midiKey, this.a4());
      const now = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol, now + Math.min(0.05, durationSec * 0.2));
      g.gain.setValueAtTime(vol, now + Math.max(0.06, durationSec - 0.08));
      g.gain.exponentialRampToValueAtTime(0.0005, now + durationSec + 0.04);
      g.connect(ctx.destination);
      // Warm string/woodwind blend (gentle harmonic roll-off)
      [
        [1, 0.62],
        [2, 0.24],
        [3, 0.1],
        [4, 0.04],
      ].forEach(([h, w]) => {
        const o = ctx.createOscillator();
        const hg = ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq * h;
        hg.gain.value = w;
        o.connect(hg).connect(g);
        o.start(now);
        o.stop(now + durationSec + 0.06);
      });
    }

    playSoftTick(accent) {
      const ctx = this.ensureAudio();
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = accent ? 1320 : 920;
      g.gain.setValueAtTime(accent ? 0.15 : 0.09, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
      o.connect(g).connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.045);
    }

    bindUI() {
      $("scaleBpm")?.addEventListener("change", (e) => {
        this.bpm = Math.max(36, Math.min(160, Math.round(Number(e.target.value) || 60)));
        e.target.value = this.bpm;
        localStorage.setItem("xy.scale.bpm", String(this.bpm));
      });
      if ($("scaleBpm")) $("scaleBpm").value = this.bpm;

      $("scaleOctPills")?.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-oct]");
        if (!btn) return;
        this.stopAll();
        this.octaves = Number(btn.dataset.oct);
        localStorage.setItem("xy.scale.oct", String(this.octaves));
        this.renderSelectors();
        this.rebuildScale();
      });

      $("scalePlayAlongBtn")?.addEventListener("click", () => {
        if (this.activeMode === "playAlong") this.stopAll();
        else this.startPlayAlong(true);
      });

      $("scaleDroneBtn")?.addEventListener("click", () => {
        if (this.activeMode === "drone") this.stopAll();
        else this.startDrone();
      });

      $("scaleListenBtn")?.addEventListener("click", () => {
        if (this.activeMode === "listen") this.stopAll();
        else this.startPlayAlong(false);
      });
    }

    renderSelectors() {
      const typeWrap = $("scaleTypePills");
      if (typeWrap) {
        typeWrap.replaceChildren();
        for (const t of Scales.SCALE_TYPES) {
          const btn = document.createElement("button");
          btn.className = "pill" + (t.id === this.type ? " active" : "");
          btn.textContent = t.label;
          btn.onclick = () => {
            this.stopAll();
            this.type = t.id;
            localStorage.setItem("xy.scale.type", this.type);
            const isMinor = this.type === "minor_melodic" || this.type === "minor_natural";
            const pool =
              this.type === "arpeggio"
                ? [...Scales.MAJOR_KEYS, ...Scales.MINOR_KEYS]
                : isMinor
                  ? Scales.MINOR_KEYS
                  : Scales.MAJOR_KEYS;
            if (!pool.some((k) => k.id === this.keyId)) {
              this.keyId = pool[0].id;
              localStorage.setItem("xy.scale.key", this.keyId);
            }
            this.renderSelectors();
            this.rebuildScale();
          };
          typeWrap.append(btn);
        }
      }

      document.querySelectorAll("#scaleOctPills button").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.oct) === this.octaves);
      });

      const keyWrap = $("scaleKeyPills");
      if (keyWrap) {
        keyWrap.replaceChildren();
        const isMinor = this.type === "minor_melodic" || this.type === "minor_natural";
        const pool =
          this.type === "arpeggio"
            ? [...Scales.MAJOR_KEYS, ...Scales.MINOR_KEYS]
            : isMinor
              ? Scales.MINOR_KEYS
              : Scales.MAJOR_KEYS;
        for (const k of pool) {
          const btn = document.createElement("button");
          btn.className = "pill" + (k.id === this.keyId ? " active" : "");
          btn.textContent = k.label;
          btn.onclick = () => {
            this.stopAll();
            this.keyId = k.id;
            localStorage.setItem("xy.scale.key", this.keyId);
            this.renderSelectors();
            this.rebuildScale();
          };
          keyWrap.append(btn);
        }
      }
    }

    rebuildScale() {
      this.current = Scales.buildScale({
        keyId: this.keyId,
        type: this.type,
        octaves: this.octaves,
        rhythm: "quarter",
      });
      $("scaleTitle").textContent = this.current.title;
      $("scalePaperTitle").textContent = this.current.title;
      $("scaleTip").textContent = this.current.spec.tip;

      const host = $("scaleScoreHost");
      host.replaceChildren();
      this.glyphs = [];
      const pg = this.current.page;
      let barNum = 1;
      for (const r of pg.rows) {
        const ms = Score.measures(pg, r);
        const line = document.createElement("div");
        line.className = "staff-line";
        const tag = document.createElement("span");
        tag.className = "staff-bar-num";
        tag.textContent = String(barNum);
        const svgWrap = document.createElement("div");
        svgWrap.className = "staff-svg-wrap";
        line.append(tag, svgWrap);
        host.append(line);

        ABCJS.renderAbc(svgWrap, Score.abc(pg, r), {
          responsive: "resize",
          add_classes: true,
          stretchlast: true,
          paddingtop: 4,
          paddingbottom: 4,
          paddingleft: 6,
          paddingright: 6,
          staffwidth: 960,
          foregroundColor: "#13253f",
          selectTypes: false,
        });
        this.glyphs.push(...svgWrap.querySelectorAll("g.abcjs-note,g.abcjs-rest"));
        barNum += ms.length;
      }

      this.targets = Practice.plan(pg, pg.rows);
      for (const n of this.targets) {
        for (const s of n.slots) {
          const g = this.glyphs[s];
          if (!g) continue;
          g.onclick = () => {
            this.playWarmTone(n.key, 0.85, 0.22);
            if (window.toast) {
              window.toast(
                `${n.label} (${n.solfege}) · ${Practice.midiToHz(n.key, this.a4()).toFixed(1)} Hz`,
                1800
              );
            }
          };
        }
      }
      this.syncButtons();
    }

    syncButtons() {
      const pBtn = $("scalePlayAlongBtn");
      const dBtn = $("scaleDroneBtn");
      const lBtn = $("scaleListenBtn");
      if (pBtn) {
        pBtn.textContent = this.activeMode === "playAlong" ? "⏹ 停止领奏跟拉" : "🔊 示范领奏跟拉";
        pBtn.classList.toggle("danger", this.activeMode === "playAlong");
        pBtn.classList.toggle("jade", this.activeMode !== "playAlong");
      }
      if (dBtn) {
        dBtn.textContent = this.activeMode === "drone" ? "⏹ 停止主音 Drone" : "🎻 持续主音 Drone";
        dBtn.classList.toggle("danger", this.activeMode === "drone");
        dBtn.classList.toggle("primary", this.activeMode !== "drone");
      }
      if (lBtn) {
        lBtn.textContent = this.activeMode === "listen" ? "⏹ 停止示范" : "👂 仅听示范";
      }
      $("scaleLiveBar").hidden = !this.activeMode;
    }

    highlightIndex(idx) {
      if (this.activeIdx >= 0 && this.targets[this.activeIdx]) {
        for (const s of this.targets[this.activeIdx].slots) {
          this.glyphs[s]?.classList.remove("following");
        }
      }
      this.activeIdx = idx;
      if (idx >= 0 && this.targets[idx]) {
        const n = this.targets[idx];
        for (const s of n.slots) this.glyphs[s]?.classList.add("following");
        $("scaleLiveTarget").textContent = `当前目标：${n.label} (${n.solfege}) · ${Practice.midiToHz(n.key, this.a4()).toFixed(1)} Hz`;
      }
    }

    clearOkMarks() {
      for (const g of this.glyphs) {
        g.classList.remove("following", "scale-ok");
      }
    }

    startPlayAlong(withMic) {
      this.stopAll();
      this.clearOkMarks();
      this.activeMode = withMic ? "playAlong" : "listen";
      this.syncButtons();

      const spb = 60 / this.bpm;
      const lead = withMic ? 4 : 0;
      const liveBarYou = $("scaleLiveYou");
      liveBarYou.className = "scale-live-you";
      liveBarYou.textContent = withMic ? "等待拉弦…" : "示范播放中";

      if (withMic && $("scaleLiveCheck")?.checked) {
        this.startMicMonitor(false);
      }

      if (lead > 0) {
        for (let b = 0; b < 4; b++) {
          const tId = setTimeout(() => {
            if (!this.activeMode) return;
            this.playSoftTick(b === 0);
            $("scaleLiveStatus").textContent = `预备拍 ${4 - b}`;
          }, b * spb * 1000);
          this.timers.push(tId);
        }
      }

      for (let i = 0; i < this.targets.length; i++) {
        const n = this.targets[i];
        const delayMs = (lead + n.beat) * spb * 1000;
        const durSec = Math.max(0.22, n.length * spb - 0.04);
        const tId = setTimeout(() => {
          if (!this.activeMode) return;
          $("scaleLiveStatus").textContent = withMic ? `🔊 领奏跟拉 (${i + 1}/${this.targets.length})` : `👂 示范 (${i + 1}/${this.targets.length})`;
          this.highlightIndex(i);
          this.playWarmTone(n.key, durSec, withMic ? 0.17 : 0.22);
        }, delayMs);
        this.timers.push(tId);
      }

      const endMs = (lead + this.targets.at(-1).beat + this.targets.at(-1).length + 0.35) * spb * 1000;
      this.timers.push(
        setTimeout(() => {
          if (!this.activeMode) return;
          this.stopAll();
          if (window.toast) window.toast("本遍音阶陪练完成！");
        }, endMs)
      );
    }

    startDrone() {
      this.stopAll();
      this.clearOkMarks();
      this.activeMode = "drone";
      this.syncButtons();

      const ctx = this.ensureAudio();
      const freq = Practice.midiToHz(this.current.droneMidi, this.a4());
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, now);
      master.gain.linearRampToValueAtTime(0.14, now + 0.35);
      master.connect(ctx.destination);

      // Warm sustained cello-like drone (tonic + fifth subtle resonance)
      const oscs = [
        [1, 0.56],
        [2, 0.24],
        [3, 0.12],
        [4, 0.06],
      ].map(([h, w]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq * h;
        g.gain.value = w;
        o.connect(g).connect(master);
        o.start(now);
        return o;
      });
      this.droneNodes = { master, oscs };

      const tonicName = Practice.noteName(this.current.droneMidi);
      $("scaleLiveStatus").textContent = `🎻 持续主音 Drone (${tonicName} · ${freq.toFixed(1)} Hz)`;
      $("scaleLiveYou").className = "scale-live-you";
      $("scaleLiveYou").textContent = "自由速度拉音阶，拉准自动变绿";
      this.highlightIndex(0);

      if ($("scaleLiveCheck")?.checked) {
        this.follower = new Practice.ScoreFollower(this.targets, { bpm: this.bpm, clickEnabled: false });
        this.startMicMonitor(true);
      }
    }

    async startMicMonitor(autoAdvance) {
      try {
        const ctx = this.ensureAudio();
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
        });
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        ctx.createMediaStreamSource(this.micStream).connect(analyser);

        const buf4096 = new Float32Array(4096);
        const buf2048 = new Float32Array(2048);
        const mpm = PitchDetector.forFloat32Array(2048);
        const hpf = new Practice.ButterworthHPF4(ctx.sampleRate, 145);
        const startedAt = performance.now();
        let last = 0;

        const loop = (ts) => {
          if (!this.activeMode || !this.micStream) return;
          if (ts - last >= 40) {
            last = ts;
            analyser.getFloatTimeDomainData(buf4096);
            hpf.reset();
            const filt = hpf.processBlock(buf4096.subarray(2048), buf2048);
            let sq = 0;
            for (let i = 0; i < filt.length; i++) sq += filt[i] * filt[i];
            const rms = Math.sqrt(sq / filt.length);
            const youEl = $("scaleLiveYou");
            if (rms > 0.0018) {
              const [f, q] = mpm.findPitch(filt, ctx.sampleRate);
              if (f >= 180 && f <= 2650 && q >= 0.8 && Number.isFinite(f)) {
                const m = Practice.hzToMidi(f, this.a4());
                if (autoAdvance && this.follower) {
                  const nextIdx = this.follower.update({
                    midi: m,
                    rms,
                    elapsedSec: (performance.now() - startedAt) / 1000,
                  });
                  if (nextIdx >= 0) this.highlightIndex(nextIdx);
                }
                const targetNote = this.targets[Math.max(0, this.activeIdx)];
                if (targetNote) {
                  const diffCents = Math.round((m - targetNote.key) * 100);
                  const ok = Math.abs(diffCents) <= 12;
                  youEl.className = "scale-live-you " + (ok ? "ok" : diffCents > 0 ? "high" : "low");
                  youEl.textContent = ok
                    ? `✓ 准确 (${diffCents >= 0 ? "+" : ""}${diffCents}¢)`
                    : diffCents > 0
                      ? `偏高 +${diffCents}¢`
                      : `偏低 ${diffCents}¢`;
                  if (ok) {
                    for (const s of targetNote.slots) this.glyphs[s]?.classList.add("scale-ok");
                  }
                }
              }
            }
          }
          this.micRaf = requestAnimationFrame(loop);
        };
        this.micRaf = requestAnimationFrame(loop);
      } catch {
        $("scaleLiveYou").textContent = "未开启麦克风（仍可听示范）";
      }
    }

    stopAll() {
      for (const id of this.timers) clearTimeout(id);
      this.timers.length = 0;
      if (this.droneNodes) {
        const { master, oscs } = this.droneNodes;
        try {
          const ctx = this.audioCtx;
          if (ctx) master.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
          setTimeout(() => oscs.forEach((o) => { try { o.stop(); } catch {} }), 150);
        } catch {}
        this.droneNodes = null;
      }
      cancelAnimationFrame(this.micRaf);
      this.micRaf = null;
      this.micStream?.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      this.follower = null;
      this.activeMode = null;
      this.highlightIndex(-1);
      this.syncButtons();
    }
  }

  scope.ScaleUI = ScaleCompanionUI;
})(window);
