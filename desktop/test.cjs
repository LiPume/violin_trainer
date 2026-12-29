"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Score } = require("./score.js");
const { scanScore } = require("./scan.js");
const { PitchDetector } = require("./vendor/pitchy.js");
const { Practice } = require("./analysis.js");
const { Scales } = require("./scales.js");

test("empty images do not acquire a staff", () => {
  assert.deepEqual(scanScore(new Uint8Array(640 * 460 * 4).fill(255), 640, 460), []);
});

test("finds a tilted staff with one stemmed note, ignoring saturated ink", () => {
  const w = 800,
    h = 365,
    img = new Uint8Array(w * h * 4).fill(255);
  function dot(x, y, c = 0) {
    const k = 4 * (Math.round(y) * w + x);
    img[k] = c;
    img[k + 1] = img[k + 2] = 0;
  }
  for (let x = 50; x < 750; x++) {
    const offset = Math.round(0.01 * (x - 400));
    for (let j = 0; j < 5; j++) for (let b = 0; b < 2; b++) dot(x, 150 + j * 9 + b + offset);
    for (let y = 110; y < 115; y++) dot(x, y, 255);
  }
  for (let y = 130; y < 168; y++) for (const x of [405, 406]) dot(x, y);
  for (let x = -6; x <= 6; x++)
    for (let y = -5; y <= 5; y++) {
      if ((x * x) / 36 + ((y + 0.24 * x) ** 2) / 18 <= 1) dot(x + 400, y + 168);
    }
  const rows = scanScore(img, w, h);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].notes.length, 1);
  assert.equal(rows[0].notes[0].step, 4);
});

test("measure-scoped accidentals, inherited key and XML escaping", () => {
  const row = Score.initRow({
    notes: [
      { bar: 0, step: 4, len: 12, acc: 0 },
      { bar: 0, step: 4, len: 12 },
      { bar: 1, step: 4, len: 24 },
    ],
  });
  const page = { piece: "A & <B>", key: -1, meter: "2/4", rows: [row] };
  const ms = Score.measures(page, row);
  assert.ok(ms.every((m) => m.ok));
  assert.deepEqual(
    ms.flatMap((m) => m.items.map((i) => i.alt)),
    [0, 0, -1]
  );
  assert.match(Score.musicXML([page]), /A &amp; &lt;B&gt;/);
  assert.match(Score.abc(page, row), /K:F\n=B8 B8 \| B16/);
});

test("tuplets, dots, ties and missing beats survive validation and export", () => {
  const row = {
    notes: [{ step: 0, len: 18, tie: true }, ...Array.from({ length: 3 }, () => ({ step: 0, len: 3, tuple: 3 }))],
  };
  const page = { piece: "Test", key: 0, meter: "2/4", rows: [row] };
  assert.ok(Score.measures(page, row)[0].ok);
  const xml = Score.musicXML([page]);
  assert.match(xml, /<dot\/>/);
  assert.match(xml, /<tied type="stop"\/>/);
  assert.equal((xml.match(/<duration>20<\/duration>/g) || []).length, 3);
  row.notes.pop();
  assert.equal(Score.measures(page, row)[0].ok, false);
});

test("per-system meter changes and a complete five-beat rest", () => {
  const p = {
    piece: "Meter",
    meter: "4/4",
    key: 0,
    rows: [{ notes: [{ step: 2, len: 48 }] }, { meter: "5/4", key: -2, notes: [{ step: 4, rest: true, len: 60 }] }],
  };
  const xml = Score.musicXML([p]);
  assert.match(xml, /<fifths>-2<\/fifths>/);
  assert.match(xml, /<rest measure="yes"\/><duration>600/);
  assert.match(Score.abc(p, p.rows[1]), /K:Bb\nZ/);
});

test("solfege mapping and pitch description", () => {
  const a4 = Practice.describePitch(442, 442, -1);
  assert.equal(a4.name, "A4");
  assert.equal(a4.solfege, "La");
  assert.equal(a4.num, "6");
  assert.equal(a4.cents, 0);
  const c5 = Practice.describePitch(Practice.midiToHz(72, 442), 442, -1);
  assert.equal(c5.solfege, "Do");
  assert.equal(Practice.solfegeName(62), "Re");
  assert.equal(Practice.solfegeName(64), "Mi");
  assert.equal(Practice.solfegeName(65), "Fa");
  assert.equal(Practice.solfegeName(67), "Sol");
  assert.equal(Practice.solfegeName(71), "Si");
});

test("isolated tone, silence and one missing event", () => {
  const sr = 48000,
    d = PitchDetector.forFloat32Array(2048);
  const samples = Float32Array.from({ length: sr }, (_, i) => 0.28 * Math.sin((2 * Math.PI * 442 * i) / sr));
  const notes = Practice.events(samples, sr, 442, d);
  assert.equal(notes.length, 1);
  assert(Math.abs(notes[0].pitch - 69) < 0.03);
  assert.equal(Practice.events(new Float32Array(sr), sr, 442, d).length, 0);
  const result = Practice.align(
    [
      { key: 62, beat: 0, bar: 1 },
      { key: 69, beat: 1, bar: 1 },
    ],
    notes
  );
  assert.equal(result.tuned.length, 1);
  assert.equal(result.pairs[0].start, undefined);
});

test("NearFieldPitchEngine rejects heavy <185Hz ensemble rumble and locks near-field violin", () => {
  const sr = 16000;
  const eng = new Practice.NearFieldPitchEngine(sr);
  const goalHz = Practice.midiToHz(69.18, 442);
  let last = null;
  for (let b = 0; b < 30; b++) {
    const chunk = new Float32Array(320);
    for (let i = 0; i < 320; i++) {
      const t = (b * 320 + i) / sr;
      const violin =
        0.16 * Math.sin(2 * Math.PI * goalHz * t) +
        0.12 * Math.sin(2 * Math.PI * goalHz * 2 * t) +
        0.09 * Math.sin(2 * Math.PI * goalHz * 3 * t) +
        0.06 * Math.sin(2 * Math.PI * goalHz * 4 * t);
      const bassRumble = 0.35 * Math.sin(2 * Math.PI * 105 * t);
      const rival = 0.14 * Math.sin(2 * Math.PI * 523.25 * t);
      chunk[i] = violin + bassRumble + rival;
    }
    last = eng.analyze(chunk, { sr, a4: 442, mode: 69, trackLock: true });
  }
  assert.ok(last && last.midi != null);
  assert.ok(Math.abs(last.midi - 69.18) < 0.05);
});

test("NearFieldPitchEngine locks G-string (172-196Hz, even weak/missing fundamental) & E5 while still rejecting competing instruments", () => {
  const sr = 48000;
  const run = (f0, harms, noiseFn = null) => {
    const eng = new Practice.NearFieldPitchEngine(sr);
    const n = Math.floor(sr * 0.45);
    const sig = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let s = 0;
      harms.forEach((a, idx) => { s += a * Math.sin(2 * Math.PI * f0 * (idx + 1) * t); });
      if (noiseFn) s += noiseFn(t);
      sig[i] = s * 0.15;
    }
    let last = null;
    for (let off = 0; off + 4096 <= n; off += 960) {
      last = eng.analyze(sig.subarray(off, off + 4096), { sr, a4: 440, mode: -1, trackLock: true, isFullWindow: true });
    }
    return last;
  };
  const gWeak = run(196.0, [0.04, 1.0, 0.9, 0.6, 0.4, 0.25]);
  assert.equal(gWeak.noisy, false);
  assert.ok(Math.abs(gWeak.freq - 196.0) < 0.8, `G3 weak F1 got ${gWeak.freq}`);

  const gFlat = run(184.0, [0.12, 1.0, 0.85, 0.5, 0.35]);
  assert.equal(gFlat.noisy, false);
  assert.ok(Math.abs(gFlat.freq - 184.0) < 0.8, `G3 flat got ${gFlat.freq}`);

  const gRumble = run(196.0, [0.1, 1.0, 0.85, 0.5], (t) => 1.8 * Math.sin(2 * Math.PI * 98 * t));
  assert.equal(gRumble.noisy, false);
  assert.ok(Math.abs(gRumble.freq - 196.0) < 0.8, `G3+rumble got ${gRumble.freq}`);

  const competing = run(196.0, [0.1, 0.6, 0.5, 0.3], (t) => 0.7 * Math.sin(2 * Math.PI * 466.16 * t) + 0.5 * Math.sin(2 * Math.PI * 932.32 * t));
  assert.equal(competing.noisy, true);

  const e5 = run(659.25, [1.0, 0.7, 0.4, 0.2]);
  assert.equal(e5.noisy, false);
  assert.ok(Math.abs(e5.freq - 659.25) < 1.5, `E5 got ${e5.freq}`);
});

test("ScoreFollower tempo mode advances smoothly beat-by-beat (including 6/8 Snow Waltz grid) without waiting for pitch", () => {
  const grid = Practice.parseMeterGrid("6/8");
  assert.equal(grid.pulsesPerBar, 6);
  assert.equal(grid.quarterPerPulse, 0.5);
  assert.equal(grid.barQuarters, 3);
  const targets = [
    { key: 69, beat: 0.0, bar: 1, length: 0.5 },
    { key: 71, beat: 0.5, bar: 1, length: 0.5 },
    { key: 73, beat: 1.0, bar: 1, length: 0.5 },
    { key: 74, beat: 1.5, bar: 1, length: 0.5 },
    { key: 76, beat: 2.0, bar: 1, length: 1.0 },
  ];
  const f = new Practice.ScoreFollower(targets, { bpm: 80, mode: "tempo", countInQuarters: grid.barQuarters });
  // 80 BPM -> 1 quarter = 0.75s -> 3-quarter count-in = 2.25s; each eighth = 0.375s
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 1.0 }), -1);
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 2.26 }), 0);
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 2.65 }), 1);
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 3.05 }), 2);
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 3.45 }), 3);
  assert.equal(f.update({ midi: null, rms: 0, elapsedSec: 3.85 }), 4);
  assert.equal(f.finished, false);
  f.update({ midi: null, rms: 0, elapsedSec: 5.5 });
  assert.equal(f.finished, true);
});

test("ScoreFollower tracks free-tempo melody and repeated notes", () => {
  const targets = [
    { key: 62, beat: 0, bar: 1, length: 1 },
    { key: 64, beat: 1, bar: 1, length: 1 },
    { key: 66, beat: 2, bar: 1, length: 1 },
    { key: 66, beat: 3, bar: 1, length: 1 },
    { key: 67, beat: 4, bar: 2, length: 1 },
  ];
  const f = new Practice.ScoreFollower(targets, { bpm: 80, clickEnabled: false });
  let cur = -1;
  for (let i = 0; i < 6; i++) cur = f.update({ midi: 62.05, rms: 0.1, elapsedSec: i * 0.02 });
  assert.equal(cur, 0);
  for (let i = 6; i < 12; i++) cur = f.update({ midi: 64.0, rms: 0.1, elapsedSec: i * 0.02 });
  assert.equal(cur, 1);
  for (let i = 12; i < 18; i++) cur = f.update({ midi: 66.0, rms: 0.1, elapsedSec: i * 0.02 });
  assert.equal(cur, 2);
  f.update({ midi: 66.0, rms: 0.01, elapsedSec: 0.42 });
  cur = f.update({ midi: 66.0, rms: 0.1, elapsedSec: 0.46 });
  assert.equal(cur, 3);
  for (let i = 0; i < 4; i++) cur = f.update({ midi: 67.0, rms: 0.1, elapsedSec: 0.6 + i * 0.02 });
  assert.equal(cur, 4);
});

test("rate, isolate disastrous passage, and score partial early-stop take", () => {
  const notes = Array.from({ length: 16 }, (_, i) => ({ beat: i, bar: 1 + (i >> 2), key: 69 + (i % 4) }));
  const played = notes.slice(0, 8).map((n, i) => ({
    pitch: i >= 3 && i < 6 ? n.key + 0.24 : n.key,
    start: i,
    end: i + 0.8,
  }));
  const r = Practice.align(notes, played);
  assert.equal(r.partial, true);
  assert.equal(r.evaluatedCount, 8);
  assert.equal(r.rhythm, 100);
  assert.equal(r.score, 63);
  assert.deepEqual(
    r.worst.map((n) => n.start),
    [3, 5]
  );
  assert.equal(r.worstMeta.avgAbsCents, 24);
  assert.equal(Practice.align(notes, []).score, null);
});

test("Scales generator builds valid 12 major, 7 minor (natural/melodic), and arpeggios across 1-2 octaves", () => {
  for (const octaves of [1, 2]) {
    for (const k of Scales.MAJOR_KEYS) {
      const maj = Scales.buildScale({ keyId: k.id, type: "major", octaves });
      const plan = Practice.plan(maj.page, maj.page.rows);
      assert.equal(plan.length, octaves === 1 ? 15 : 29, `${k.id} major ${octaves} oct`);
      assert.equal(plan[0].key, maj.tonicMidi);
      assert.equal(plan[octaves * 7].key, maj.tonicMidi + octaves * 12);
      assert.equal(plan.at(-1).key, maj.tonicMidi);
      for (const r of maj.page.rows) {
        assert.ok(Score.measures(maj.page, r).every((m) => m.ok), `${k.id} major bars ok`);
      }

      const arp = Scales.buildScale({ keyId: k.id, type: "arpeggio", octaves });
      const arpPlan = Practice.plan(arp.page, arp.page.rows);
      assert.equal(arpPlan.length, octaves === 1 ? 7 : 13);
      assert.equal(arpPlan[1].key - arpPlan[0].key, 4);
      assert.equal(arpPlan[2].key - arpPlan[0].key, 7);
    }
    for (const k of Scales.MINOR_KEYS) {
      const mel = Scales.buildScale({ keyId: k.id, type: "minor_melodic", octaves });
      const melPlan = Practice.plan(mel.page, mel.page.rows);
      assert.equal(melPlan.length, octaves === 1 ? 15 : 29);
      // Melodic minor raised 6th & 7th ascending, lowered descending
      assert.equal(melPlan[5].key - melPlan[0].key, 9, `${k.id} mel up 6th`);
      assert.equal(melPlan[6].key - melPlan[0].key, 11, `${k.id} mel up 7th`);
      const peakIdx = octaves * 7;
      assert.equal(melPlan[peakIdx + 1].key - melPlan[peakIdx].key, -2, `${k.id} mel down b7`);
      assert.equal(melPlan[peakIdx + 2].key - melPlan[peakIdx].key, -4, `${k.id} mel down b6`);
      for (const r of mel.page.rows) {
        assert.ok(Score.measures(mel.page, r).every((m) => m.ok), `${k.id} melodic bars ok`);
      }

      const minArp = Scales.buildScale({ keyId: k.id, type: "arpeggio", octaves });
      const minArpPlan = Practice.plan(minArp.page, minArp.page.rows);
      assert.equal(minArpPlan[1].key - minArpPlan[0].key, 3, `${k.id} minor arpeggio b3`);
      assert.equal(minArpPlan[2].key - minArpPlan[0].key, 7, `${k.id} minor arpeggio 5th`);
    }
  }
});

test("Score.musicXML preserves new-system breaks across dense 32nd-note bars", () => {
  const dense32 = Array.from({ length: 32 }, (_, i) => ({ step: i % 7, len: 1.5 }));
  const pg = {
    piece: "Winter Dense",
    key: -4,
    meter: "4/4",
    firstBar: 19,
    rows: [
      { key: -4, meter: "4/4", notes: dense32 },
      { key: -4, meter: "4/4", notes: dense32.map((n) => ({ ...n })) },
    ],
  };
  assert.ok(Score.measures(pg, pg.rows[0])[0].ok);
  const xml = Score.musicXML([pg]);
  assert.match(xml, /<measure number="19">/);
  assert.match(xml, /<print new-system="yes"\/>/);
  assert.match(xml, /<type>32nd<\/type>/);
});
