/* Violin Scales & Arpeggios Generator (12 Major + 7 Minor Natural/Melodic, 1 or 2 octaves + Arpeggio).
 * Uses exact diatonic spelling so key signatures and accidentals render like conservatory editions.
 */
(function (scope) {
  "use strict";

  const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
  const NATURAL_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  // Ordered by violinist practice ergonomics (G/D/A/C/F/Bb first!)
  const MAJOR_KEYS = [
    { id: "G", label: "G 大调", tonic: "G", alt: 0, fifths: 1, startOct: 3, tip: "1 个升号 (F♯) · G 弦空弦起，2-3 指贴紧" },
    { id: "D", label: "D 大调", tonic: "D", alt: 0, fifths: 2, startOct: 4, tip: "2 个升号 (F♯, C♯) · D/A 弦 2-3 指贴紧" },
    { id: "A", label: "A 大调", tonic: "A", alt: 0, fifths: 3, startOct: 3, tip: "3 个升号 (F♯, C♯, G♯) · G 弦一指起，高把位注意 G♯" },
    { id: "C", label: "C 大调", tonic: "C", alt: 0, fifths: 0, startOct: 4, tip: "无升降号 · 注意 D 弦 1-2 指 (E-F) 与 A 弦 1-2 指 (B-C) 贴紧" },
    { id: "F", label: "F 大调", tonic: "F", alt: 0, fifths: -1, startOct: 4, tip: "1 个降号 (B♭) · A 弦低一指 B♭ 紧贴弦枕" },
    { id: "Bb", label: "B♭ 大调", tonic: "B", alt: -1, fifths: -2, startOct: 3, tip: "2 个降号 (B♭, E♭) · G 弦低二指 B♭ 起" },
    { id: "E", label: "E 大调", tonic: "E", alt: 0, fifths: 4, startOct: 4, tip: "4 个升号 (F♯, C♯, G♯, D♯) · 注意高三指 D♯ 与 G♯" },
    { id: "Eb", label: "E♭ 大调", tonic: "E", alt: -1, fifths: -3, startOct: 4, tip: "3 个降号 (B♭, E♭, A♭) · D 弦低一指 E♭ 起" },
    { id: "Ab", label: "A♭ 大调", tonic: "A", alt: -1, fifths: -4, startOct: 3, tip: "4 个降号 (B♭, E♭, A♭, D♭) · G 弦低一指 A♭ 起" },
    { id: "B", label: "B 大调", tonic: "B", alt: 0, fifths: 5, startOct: 3, tip: "5 个升号 · G 弦高二指 B3 起，注意 A♯ 导音倾向" },
    { id: "Db", label: "D♭ 大调", tonic: "D", alt: -1, fifths: -5, startOct: 4, tip: "5 个降号 · 全降指位，注意半音 G♭-F 与 C-D♭" },
    { id: "Gb", label: "G♭ 大调", tonic: "G", alt: -1, fifths: -6, startOct: 4, tip: "6 个降号 (含 C♭) · 换把保持全半音比例" },
  ];

  const MINOR_KEYS = [
    { id: "Am", label: "a 小调", tonic: "A", alt: 0, fifths: 0, startOct: 3, tip: "无调号 · 旋律小调上行升 F♯、G♯，下行还原" },
    { id: "Dm", label: "d 小调", tonic: "D", alt: 0, fifths: -1, startOct: 4, tip: "1 个降号 (B♭) · 旋律小调上行还原 B♮ 升 C♯" },
    { id: "Gm", label: "g 小调", tonic: "G", alt: 0, fifths: -2, startOct: 3, tip: "2 个降号 (B♭, E♭) · G 弦空弦起，上行还原 E♮ 升 F♯" },
    { id: "Em", label: "e 小调", tonic: "E", alt: 0, fifths: 1, startOct: 4, tip: "1 个升号 (F♯) · 旋律小调上行升 C♯、D♯" },
    { id: "Cm", label: "c 小调", tonic: "C", alt: 0, fifths: -3, startOct: 4, tip: "3 个降号 (B♭, E♭, A♭) · 上行还原 A♮、B♮" },
    { id: "Bm", label: "b 小调", tonic: "B", alt: 0, fifths: 2, startOct: 3, tip: "2 个升号 (F♯, C♯) · 上行升 G♯、A♯" },
    { id: "F#m", label: "f♯ 小调", tonic: "F", alt: 1, fifths: 3, startOct: 4, tip: "3 个升号 (F♯, C♯, G♯) · 上行升 D♯、E♯" },
  ];

  const SCALE_TYPES = [
    { id: "major", label: "大调音阶" },
    { id: "minor_melodic", label: "旋律小调" },
    { id: "minor_natural", label: "自然小调" },
    { id: "arpeggio", label: "主三和弦琶音" },
  ];

  function keyAlterFor(letter, fifths) {
    if (fifths > 0) return "FCGDAEB".slice(0, fifths).includes(letter) ? 1 : 0;
    if (fifths < 0) return "BEADGCF".slice(0, -fifths).includes(letter) ? -1 : 0;
    return 0;
  }

  function diatonicStep(letter, oct) {
    return oct * 7 + LETTERS.indexOf(letter) - 30;
  }

  function makeNote(letter, oct, targetPc, keyFifths, activeBarAlters, len = 12) {
    const step = diatonicStep(letter, oct);
    const nat = NATURAL_PC[letter];
    let alt = ((targetPc - nat) % 12 + 12) % 12;
    if (alt > 6) alt -= 12; // -2..+2 -> clamp to -1..+1
    alt = Math.max(-1, Math.min(1, alt));
    const currentInBar = activeBarAlters[step] ?? keyAlterFor(letter, keyFifths);
    const noteObj = { step, len, rest: false, tuple: 0, tie: false };
    if (alt !== currentInBar) {
      noteObj.acc = alt;
      activeBarAlters[step] = alt;
    }
    const midi = (oct + 1) * 12 + nat + alt;
    return { noteObj, midi, letter, oct, alt };
  }

  /**
   * Build a playable, cleanly notated Scale/Arpeggio score page.
   * @param {Object} opts { keyId, type ('major'|'minor_melodic'|'minor_natural'|'arpeggio'), octaves (1|2), rhythm ('quarter'|'half'|'eighth') }
   */
  function buildScale({ keyId = "G", type = "major", octaves = 1, rhythm = "quarter" } = {}) {
    const isMinor = type === "minor_melodic" || type === "minor_natural";
    const pool = type === "arpeggio" ? [...MAJOR_KEYS, ...MINOR_KEYS] : isMinor ? MINOR_KEYS : MAJOR_KEYS;
    const spec = pool.find((k) => k.id === keyId) || pool[0];
    const isMinorKey = spec.id.endsWith("m");

    const tonicIdx = LETTERS.indexOf(spec.tonic);
    const tonicMidi = (spec.startOct + 1) * 12 + NATURAL_PC[spec.tonic] + spec.alt;

    // Interval formulas (semitones from tonic)
    const majorUp = [0, 2, 4, 5, 7, 9, 11];
    const natMinorUp = [0, 2, 3, 5, 7, 8, 10];
    const melMinorUp = [0, 2, 3, 5, 7, 9, 11];
    const arpMajor = [
      { deg: 0, semi: 0 },
      { deg: 2, semi: 4 },
      { deg: 4, semi: 7 },
    ];
    const arpMinor = [
      { deg: 0, semi: 0 },
      { deg: 2, semi: 3 },
      { deg: 4, semi: 7 },
    ];

    const seq = []; // { degOffset, semiOffset }
    if (type === "arpeggio") {
      const pat = isMinorKey ? arpMinor : arpMajor;
      for (let o = 0; o < octaves; o++) {
        for (const p of pat) seq.push({ deg: o * 7 + p.deg, semi: o * 12 + p.semi });
      }
      seq.push({ deg: octaves * 7, semi: octaves * 12 });
      for (let i = seq.length - 2; i >= 0; i--) seq.push(seq[i]);
    } else {
      const upFormula = type === "major" ? majorUp : type === "minor_melodic" ? melMinorUp : natMinorUp;
      const downFormula = type === "major" ? majorUp : natMinorUp;
      for (let o = 0; o < octaves; o++) {
        for (let d = 0; d < 7; d++) seq.push({ deg: o * 7 + d, semi: o * 12 + upFormula[d] });
      }
      seq.push({ deg: octaves * 7, semi: octaves * 12 });
      for (let o = octaves - 1; o >= 0; o--) {
        for (let d = 6; d >= 0; d--) seq.push({ deg: o * 7 + d, semi: o * 12 + downFormula[d] });
      }
    }

    const baseLen = rhythm === "half" ? 24 : rhythm === "eighth" ? 6 : 12;
    const meter = "4/4";
    const barTicks = 48;

    // Pack notes cleanly into 4/4 measures (ending note stretched to complete the final bar nicely)
    const bars = [];
    let curBar = [];
    let curTicks = 0;
    let activeAlters = {};

    for (let i = 0; i < seq.length; i++) {
      const item = seq[i];
      const absDeg = tonicIdx + item.deg;
      const letter = LETTERS[((absDeg % 7) + 7) % 7];
      const oct = spec.startOct + Math.floor(absDeg / 7);
      const targetPc = (tonicMidi + item.semi) % 12;
      let len = baseLen;
      if (i === seq.length - 1) {
        const rem = barTicks - curTicks;
        if (rem === 48 || rem === 36 || rem === 24 || rem === 18 || rem === 12 || rem === 6) len = rem;
      }
      if (curTicks + len > barTicks && curBar.length) {
        // Fill remaining ticks with rest
        const rem = barTicks - curTicks;
        if (rem > 0) curBar.push({ step: 4, len: rem, rest: true, tuple: 0, tie: false });
        bars.push(curBar);
        curBar = [];
        curTicks = 0;
        activeAlters = {};
      }
      const built = makeNote(letter, oct, targetPc, spec.fifths, activeAlters, len);
      curBar.push(built.noteObj);
      curTicks += len;
      if (curTicks >= barTicks) {
        bars.push(curBar);
        curBar = [];
        curTicks = 0;
        activeAlters = {};
      }
    }
    if (curBar.length) {
      const rem = barTicks - curTicks;
      if (rem === 48 || rem === 36 || rem === 24 || rem === 18 || rem === 12 || rem === 6) {
        curBar.push({ step: 4, len: rem, rest: true, tuple: 0, tie: false });
      } else if (rem > 0) {
        // Split odd remainder cleanly into quarter/eighth rests
        let left = rem;
        for (const rLen of [24, 12, 6, 3]) {
          while (left >= rLen) {
            curBar.push({ step: 4, len: rLen, rest: true, tuple: 0, tie: false });
            left -= rLen;
          }
        }
      }
      bars.push(curBar);
    }

    // Group 4 bars per system for crisp, publication-grade density
    const rows = [];
    for (let i = 0; i < bars.length; i += 4) {
      const slice = bars.slice(i, i + 4);
      const rowNotes = [];
      slice.forEach((bNotes, bi) => {
        bNotes.forEach((n, ni) => {
          rowNotes.push({ ...n, cut: bi > 0 && ni === 0 });
        });
      });
      rows.push({
        key: spec.fifths,
        meter,
        fit: [[100, 10]],
        l: 0,
        r: 800,
        g: 10,
        y: 100,
        done: true,
        notes: rowNotes,
      });
    }

    const typeLabel = SCALE_TYPES.find((t) => t.id === type)?.label || "音阶";
    const title = `${spec.label} · ${typeLabel}（${octaves} 个八度）`;
    return {
      spec,
      title,
      tonicMidi,
      droneMidi: tonicMidi >= 67 ? tonicMidi - 12 : tonicMidi,
      page: {
        id: `scale-${spec.id}-${type}-${octaves}-${rhythm}`,
        name: title,
        piece: title,
        digital: true,
        w: 800,
        h: 200,
        key: spec.fifths,
        meter,
        firstBar: 1,
        rows,
      },
    };
  }

  scope.Scales = { MAJOR_KEYS, MINOR_KEYS, SCALE_TYPES, buildScale };
})(typeof module === "object" ? module.exports : window);
