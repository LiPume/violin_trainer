/* Pure score operations shared by the editor, OMR import, MusicXML export and tests. */
(function (scope) {
  "use strict";
  const KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
  const METERS = ["2/4", "3/4", "4/4", "5/4", "6/4", "2/2", "3/8", "6/8", "9/8", "12/8"];
  const lengths = [
    [60, "五拍休止"],
    [48, "全音符"],
    [36, "附点二分"],
    [24, "二分"],
    [18, "附点四分"],
    [12, "四分"],
    [9, "附点八分"],
    [6, "八分"],
    [4.5, "附点十六分"],
    [3, "十六分"],
    [1.5, "三十二分"],
  ];

  function pitch(step) {
    const v = step + 30;
    return { letter: "CDEFGAB"[((v % 7) + 7) % 7], oct: Math.floor(v / 7) };
  }

  function alter(note, key, active) {
    const { letter } = pitch(note.step);
    if (note.acc != null) active[note.step] = note.acc;
    return (
      active[note.step] ??
      ((key < 0 ? "BEADGCF" : "FCGDAEB").slice(0, Math.abs(key)).includes(letter) ? Math.sign(key) : 0)
    );
  }

  const time = (n) => n.len * (n.tuple === 3 ? 2 / 3 : n.tuple === 5 ? 4 / 5 : 1);

  function groups(row) {
    const a = [[]];
    for (const n of row.notes) {
      if (n.cut && a.at(-1).length) a.push([]);
      a.at(-1).push(n);
    }
    return a;
  }

  function measures(page, row) {
    const meter = row.meter || page.meter || "4/4";
    const key = row.key ?? page.key ?? 0;
    const [num, den] = meter.split("/").map(Number);
    const ticks = (num * 48) / den;
    return groups(row).map((notes) => {
      const active = {};
      let diff = -ticks;
      let left = 0;
      let bad = false;
      let type;
      const items = notes.map((n) => {
        diff += time(n);
        if (!n.tuple && left) {
          bad = true;
          left = 0;
        }
        const begin = n.tuple && !left;
        if (begin) {
          left = n.tuple;
          type = n.tuple;
        }
        if (n.tuple && type !== n.tuple) bad = true;
        const end = n.tuple && !--left;
        return { n, begin, end, alt: n.rest ? 0 : alter(n, key, active) };
      });
      return { items, num, den, key, diff, ok: Math.abs(diff) < 0.001 && !bad && !left };
    });
  }

  function abc(page, row) {
    const ms = measures(page, row);
    const bar = ms[0];
    let out = "X:1\nM:" + bar.num + "/" + bar.den + "\nL:1/32\nK:" + KEYS[bar.key + 7] + "\n";
    for (const { items } of ms) {
      let beat = 0;
      for (const { n, begin } of items) {
        if (beat && Math.abs(beat % (bar.den === 8 && bar.num % 3 === 0 ? 18 : 12)) < 0.001) out += " ";
        if (begin) out += "(" + n.tuple + ":" + (n.tuple === 3 ? 2 : 4) + ":" + n.tuple;
        const { letter, oct } = pitch(n.step);
        const sign = n.acc === -1 ? "_" : n.acc === 1 ? "^" : n.acc === 0 ? "=" : "";
        if (n.len === 60 && n.rest) {
          out += "Z";
          continue;
        }
        out += n.rest
          ? "z"
          : sign + (oct >= 5 ? letter.toLowerCase() + "'".repeat(oct - 5) : letter + ",".repeat(4 - oct));
        out += n.len / 1.5 + (n.tie && !n.rest ? "-" : "");
        beat += time(n);
      }
      out += " | ";
    }
    return out.trim();
  }

  const escape = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  function musicXML(pages) {
    let xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' +
      escape(pages[0].piece) +
      '</work-title></work><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">\n';
    let k = (pages[0].firstBar || 1) - 1;
    let prevKey;
    let prevMeter;
    let prevTie = false;
    for (const page of pages) {
      for (const row of page.rows) {
        let first = true;
        for (const { num, den, key, items } of measures(page, row)) {
          xml += '<measure number="' + ++k + '">';
          if (first && k > 1) xml += '<print new-system="yes"/>';
          first = false;
          if (key !== prevKey || num + "/" + den !== prevMeter) {
            xml +=
              "<attributes><divisions>120</divisions><key><fifths>" +
              key +
              "</fifths></key><time><beats>" +
              num +
              "</beats><beat-type>" +
              den +
              "</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>";
            prevKey = key;
            prevMeter = num + "/" + den;
          }
          for (const { n, alt, begin, end } of items) {
            if (n.rest && n.len === 60) {
              xml += '<note><rest measure="yes"/><duration>600</duration></note>';
              prevTie = false;
              continue;
            }
            const { letter, oct } = pitch(n.step);
            const dotted = [4.5, 9, 18, 36].includes(n.len);
            const type = { 48: "whole", 24: "half", 12: "quarter", 6: "eighth", 3: "16th", 1.5: "32nd" }[
              dotted ? n.len / 1.5 : n.len
            ];
            const ties = (prevTie && !n.rest ? '<tie type="stop"/>' : "") + (n.tie && !n.rest ? '<tie type="start"/>' : "");
            prevTie = n.tie && !n.rest;
            xml +=
              "<note>" +
              (n.rest
                ? "<rest/>"
                : "<pitch><step>" + letter + "</step><alter>" + alt + "</alter><octave>" + oct + "</octave></pitch>") +
              "<duration>" +
              Math.round(time(n) * 10) +
              "</duration>" +
              ties +
              "<type>" +
              type +
              "</type>" +
              (dotted ? "<dot/>" : "");
            if (n.acc != null && !n.rest) xml += "<accidental>" + ["flat", "natural", "sharp"][n.acc + 1] + "</accidental>";
            if (n.tuple)
              xml +=
                "<time-modification><actual-notes>" +
                n.tuple +
                "</actual-notes><normal-notes>" +
                (n.tuple === 3 ? 2 : 4) +
                "</normal-notes></time-modification>";
            const marks =
              ties.replaceAll("<tie ", "<tied ") +
              (begin ? '<tuplet type="start"/>' : "") +
              (end ? '<tuplet type="stop"/>' : "");
            if (marks) xml += "<notations>" + marks + "</notations>";
            xml += "</note>";
          }
          xml += "</measure>\n";
        }
      }
    }
    return xml + "</part></score-partwise>";
  }

  function initRow(row) {
    let last;
    for (const n of row.notes) {
      n.cut = last != null && last !== n.bar;
      last = n.bar;
    }
    return row;
  }

  /**
   * Tolerant MusicXML -> internal desktop score page parser.
   * Handles homr, Audiveris, MuseScore, Finale, and Sibelius MusicXML cleanly:
   * - Picks first / Violin part automatically even in multi-part orchestral scores
   * - Expands multi-measure rests, ignores grace notes, picks top melody note in chords
   * - Snaps any fractional durations cleanly to supported ticks so OMR outputs never crash import
   */
  function snapLength(rawTicks, isRest, meter) {
    if (isRest && meter === "5/4" && Math.abs(rawTicks - 60) < 3) return 60;
    const candidates = isRest ? lengths : lengths.slice(1);
    let best = candidates[0][0];
    let bestD = Infinity;
    for (const [val] of candidates) {
      const d = Math.abs(val - rawTicks);
      if (d < bestD) {
        bestD = d;
        best = val;
      }
    }
    return best;
  }

  function parseMusicXML(xml, meta = {}) {
    if (/<!ENTITY/i.test(xml)) throw Error("不支持包含外部实体的 XML");
    const clean = xml.replace(/^\uFEFF/, "").replace(/<!DOCTYPE\s+score-partwise[^>]*>/i, "");
    const parser = new DOMParser();
    const doc = parser.parseFromString(clean, "application/xml");
    if (doc.querySelector("parsererror")) throw Error("MusicXML 格式解析失败");
    const parts = Array.from(doc.querySelectorAll("score-partwise > part"));
    if (!parts.length) throw Error("未在文件中找到乐谱声部");
    const part = parts[0];
    const bars = Array.from(part.querySelectorAll(":scope > measure"));
    if (!bars.length) throw Error("乐谱中没有小节");

    const textOf = (el, q) => el.querySelector(q)?.textContent?.trim();
    const rows = [];
    let divisions = 1;
    let key = 0;
    let meter = "4/4";
    let r = null;

    for (const bar of bars.slice(0, 400)) {
      const divStr = textOf(bar, "divisions");
      if (divStr && Number(divStr) > 0) divisions = Number(divStr);
      const fifthStr = textOf(bar, "fifths");
      if (fifthStr != null && fifthStr !== "") {
        const k = Math.round(Number(fifthStr));
        if (k >= -7 && k <= 7) key = k;
      }
      const bStr = textOf(bar, "beats");
      const btStr = textOf(bar, "beat-type");
      if (bStr && btStr) {
        const mCand = bStr + "/" + btStr;
        meter = METERS.includes(mCand) ? mCand : "4/4";
      }

      const [num, den] = meter.split("/").map(Number);
      const measureTicks = (num * 48) / den;
      const newSystem = !!bar.querySelector('print[new-system="yes"], print[new-page="yes"]');

      // Collect primary voice notes only, skipping grace notes and collapsing chords to upper voice
      const rawNotes = Array.from(bar.querySelectorAll(":scope > note"));
      let primaryVoice = null;
      const barItems = [];
      const active = {};

      for (const el of rawNotes) {
        if (el.querySelector("grace")) continue;
        const v = textOf(el, "voice") || "1";
        if (primaryVoice === null) primaryVoice = v;
        if (v !== primaryVoice) continue;

        const isRest = !!el.querySelector("rest");
        const isChord = !!el.querySelector("chord");
        const durVal = Number(textOf(el, "duration") || 0);
        if (!(durVal > 0)) continue;

        let tuple = Number(textOf(el, "actual-notes") || 0);
        if (tuple !== 3 && tuple !== 5) tuple = 0;

        const rawTicks = (12 * durVal) / divisions * (tuple === 3 ? 1.5 : tuple === 5 ? 1.25 : 1);
        const len = snapLength(rawTicks, isRest, meter);

        if (isRest) {
          barItems.push({ step: 4, rest: true, len, tuple, tie: false });
          continue;
        }
        const letter = textOf(el, "step");
        const oct = Number(textOf(el, "octave"));
        const alt = Math.max(-1, Math.min(1, Math.round(Number(textOf(el, "alter") || 0))));
        if (!letter || !"CDEFGAB".includes(letter) || !Number.isFinite(oct)) continue;
        const step = Math.max(-10, Math.min(24, oct * 7 + "CDEFGAB".indexOf(letter) - 30));

        if (isChord && barItems.length && !barItems.at(-1).rest) {
          // Keep higher melody note in chords / double-stops
          if (step > barItems.at(-1).step) {
            barItems.at(-1).step = step;
            if (alter(barItems.at(-1), key, active) !== alt) {
              barItems.at(-1).acc = alt;
              active[step] = alt;
            }
          }
          continue;
        }

        const noteObj = {
          step,
          rest: false,
          len,
          tuple,
          tie: !!el.querySelector('tie[type="start"]'),
        };
        if (alter(noteObj, key, active) !== alt) {
          noteObj.acc = alt;
          active[step] = alt;
        }
        barItems.push(noteObj);
      }

      // If bar was empty or multi-measure rest, fill with one measure rest
      if (!barItems.length) {
        barItems.push({ step: 4, rest: true, len: snapLength(measureTicks, true, meter), tuple: 0, tie: false });
      }

      if (!r || newSystem || r.key !== key || r.meter !== meter || r.count >= 4 || r.notes.length + barItems.length > 32) {
        r = { key, meter, count: 0, notes: [], fit: [[100, 10]], l: 0, r: 800, g: 10, y: 100, done: !!meta.verified };
        rows.push(r);
      }
      barItems.forEach((n, idx) => {
        n.cut = idx === 0 && r.count > 0;
        r.notes.push(n);
      });
      r.count++;
    }

    const workTitle = textOf(doc, "work-title") || textOf(doc, "movement-title");
    const fallbackName = (meta.name || "导入乐谱").replace(/\.[^.]+$/, "");
    const piece = (workTitle && !/^(clean_|raw_|pdf_page_)/i.test(workTitle) ? workTitle : fallbackName).slice(0, 80);

    return {
      id: meta.id || "xml-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      name: meta.name || piece + ".musicxml",
      piece,
      digital: !meta.src,
      src: meta.src || "",
      w: meta.w || 800,
      h: meta.h || 200,
      key: rows[0].key,
      meter: rows[0].meter,
      rows,
      firstBar: Number(bars[0].getAttribute("number")) || 1,
      omrEngine: meta.omrEngine || "musicxml",
    };
  }

  scope.Score = { KEYS, METERS, lengths, pitch, alter, abc, musicXML, measures, initRow, parseMusicXML };
})(typeof module === "object" ? module.exports : window);
