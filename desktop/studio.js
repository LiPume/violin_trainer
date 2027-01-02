/* Violin Trainer 2.1 — Publication-Grade Compact Engraving, Unified Practice/Edit Stage,
 * Pitch-Driven Score Following, Pause/Resume/Discard Recording, Disastrous Passage Replay & Calendar.
 */
"use strict";

function takeStore(id, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xianyin.audio", 1);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => req.result.createObjectStore("takes");
    req.onsuccess = () => {
      const conn = req.result;
      const tx = conn.transaction("takes", value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("takes");
      const op = value === undefined ? store.get(id) : value === null ? store.delete(id) : store.put(value, id);
      tx.oncomplete = () => {
        conn.close();
        resolve(op.result);
      };
      tx.onabort = () => {
        conn.close();
        reject(tx.error);
      };
    };
  });
}

function removeAudio(p) {
  return Promise.all([takeStore(p.id, null), takeStore("ref:" + p.id, null)]).catch(() => {});
}
window.removeAudio = removeAudio;
window.saveRefAudio = (pageId, dataUrl) => takeStore("ref:" + pageId, dataUrl);

(() => {
  const player = $("player");
  const refAudioPlayer = $("refAudioPlayer");
  const feedback = $("feedback");
  const mpmDetector = PitchDetector.forFloat32Array(2048);

  $("refSpeedPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-rate]");
    if (!btn || !refAudioPlayer) return;
    const rate = Number(btn.dataset.rate) || 1;
    refAudioPlayer.playbackRate = rate;
    refAudioPlayer.preservesPitch = true;
    document.querySelectorAll("#refSpeedPills button").forEach((b) => b.classList.toggle("active", b === btn));
  });

  function loadRefAudioForPiece() {
    const bar = $("refAudioBar");
    if (!bar || !refAudioPlayer) return;
    refAudioPlayer.pause();
    const first = piecePages()[0];
    if (!first) {
      bar.hidden = true;
      refAudioPlayer.removeAttribute("src");
      return;
    }
    const pieceKey = first.id;
    takeStore("ref:" + pieceKey)
      .then((dataUrl) => {
        if (piecePages()[0]?.id !== pieceKey) return;
        if (dataUrl) {
          refAudioPlayer.src = dataUrl;
          refAudioPlayer.playbackRate = 1;
          refAudioPlayer.preservesPitch = true;
          document.querySelectorAll("#refSpeedPills button").forEach((b) =>
            b.classList.toggle("active", b.dataset.rate === "1")
          );
          bar.hidden = false;
        } else {
          bar.hidden = true;
          refAudioPlayer.removeAttribute("src");
        }
      })
      .catch(() => {
        bar.hidden = true;
      });
  }

  const formatDate = (d) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  const todayStr = () => formatDate(new Date());

  function logDay(day) {
    try {
      return JSON.parse(localStorage.getItem("practice-" + day) || '{"sessions":[],"stats":[],"note":""}');
    } catch {
      return { sessions: [], stats: [], note: "" };
    }
  }

  function saveDay(day, value) {
    try {
      const payload = { ...value, _updatedAt: Date.now() };
      localStorage.setItem("practice-" + day, JSON.stringify(payload));
      window.scheduleCloudSync?.();
      return true;
    } catch {
      toast("当前环境不支持本地保存");
      return false;
    }
  }

  let ctx = null;
  let stream = null;
  let rec = null;
  let analyser = null;
  let followRaf = null;
  let clicker = null;
  let url = null;
  let loop = null;
  let targets = [];
  let glyphs = [];
  let editGlyphMap = []; // { pg, rowIdx, noteIdx, el, lineEl, spotEl }
  const zoomedOrigRows = new Set();
  const addSpotRows = new Set();
  let barSources = [];
  let fromBar = 1;
  let focusRows = null;
  let session = 0;
  let playToken = 0;

  let isRec = false;
  let isPaused = false;
  let recDiscarded = false;
  let followMode = localStorage.getItem("xy.followMode") || "tempo"; // "tempo" (按拍领跑) | "pitch" (等音慢练)
  let clickOn = localStorage.getItem("xy.practiceClick") !== "0"; // default ON so tempo pulses are audible
  let antiNoise = localStorage.getItem("xy.practiceAnti") === "1";
  let sheetZoom = Number(localStorage.getItem("xy.sheetZoom") || 100);
  let recChunks = [];
  let activeElapsedSec = 0;
  let resumeAnchor = 0;
  let currentHighlightIdx = -1;
  let follower = null;
  let livePitchEngine = null;
  let liveHpf = null;
  let activeGrid = Practice.parseMeterGrid("4/4");
  let lastPulseIdx = -1;
  let activeCountInSec = 0;

  const val = (id, lo, hi) => Math.max(lo, Math.min(hi, Number($(id)?.value || lo)));
  const bpm = () => val("tempo", 30, 240);
  const a4 = () => window.tunerApp?.a4 || val("globalA4", 400, 480);

  function audio() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function playNotePreview(midiKey) {
    const c = audio();
    const freq = Practice.midiToHz(midiKey, a4());
    const now = c.currentTime;
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.52);
    g.connect(c.destination);
    [[1, 0.7], [2, 0.22], [3, 0.08]].forEach(([h, w]) => {
      const o = c.createOscillator();
      const hg = c.createGain();
      o.frequency.value = freq * h;
      hg.gain.value = w;
      o.connect(hg).connect(g);
      o.start(now);
      o.stop(now + 0.55);
    });
  }

  // Sheet zoom (compact publication engraving!)
  function applyZoom() {
    $("sheetZoomVal").textContent = sheetZoom + "%";
    const paper = $("scorePaper");
    if (paper) {
      // Scale staff width inversely so higher zoom makes notation bigger and lower zoom fits more bars cleanly
      paper.style.setProperty("--sheet-zoom", String(sheetZoom / 100));
    }
    renderPractice(false);
  }
  $("sheetZoomVal").textContent = sheetZoom + "%";
  $("sheetZoomIn").onclick = () => {
    sheetZoom = Math.min(125, sheetZoom + 10);
    localStorage.setItem("xy.sheetZoom", String(sheetZoom));
    applyZoom();
  };
  $("sheetZoomOut").onclick = () => {
    sheetZoom = Math.max(75, sheetZoom - 10);
    localStorage.setItem("xy.sheetZoom", String(sheetZoom));
    applyZoom();
  };

  function syncPracticeSwitches() {
    if ($("followModeBtn")) {
      const isTempo = followMode === "tempo";
      $("followModeBtn").textContent = isTempo ? "▶ 按拍领跑" : "🎯 等音慢练";
      $("followModeBtn").classList.toggle("active", isTempo);
    }
    $("tick").textContent = clickOn ? "🔔 节拍声：开" : "🔕 节拍声：关";
    $("tick").classList.toggle("active", clickOn);
    $("practiceAntiNoise").textContent = antiNoise ? "🛡 抗干扰：开" : "🛡 抗干扰：关";
    $("practiceAntiNoise").classList.toggle("verified", antiNoise);
  }
  syncPracticeSwitches();

  function stopClicks() {
    clearInterval(clicker);
    clicker = null;
  }

  function playBeatClick(pulseInBar, grid) {
    if (!clickOn) return;
    const c = audio();
    const isMainAccent = pulseInBar === 0;
    const isSubAccent = grid.subAccent > 0 && pulseInBar === grid.subAccent;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = isMainAccent ? 1520 : isSubAccent ? 1180 : 920;
    const vol = isMainAccent ? 0.18 : isSubAccent ? 0.13 : 0.085;
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.036);
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.045);
  }

  function renderLiveBeatDots(grid, litIndex = -1) {
    const host = $("liveBeatDots");
    if (!host) return;
    if (host.childElementCount !== grid.pulsesPerBar) {
      host.replaceChildren();
      for (let i = 0; i < grid.pulsesPerBar; i++) {
        const d = document.createElement("span");
        d.className = "live-beat-dot" + (i === 0 || i === grid.subAccent ? " accent" : "");
        host.append(d);
      }
    }
    Array.from(host.children).forEach((el, i) => el.classList.toggle("lit", i === litIndex));
  }

  $("followModeBtn")?.addEventListener("click", () => {
    if (isRec) { toast("录音中暂不可切换跟谱方式，请先暂停或完成"); return; }
    followMode = followMode === "tempo" ? "pitch" : "tempo";
    localStorage.setItem("xy.followMode", followMode);
    syncPracticeSwitches();
    toast(
      followMode === "tempo"
        ? "已切换为「按拍领跑」：倒数一小节预备拍后，音符按 BPM 哒哒哒自动往下跳"
        : "已切换为「等音慢练」：自由速度，拉对当前音符才跳下一个音",
      3600
    );
  });

  $("tick").onclick = () => {
    clickOn = !clickOn;
    localStorage.setItem("xy.practiceClick", clickOn ? "1" : "0");
    syncPracticeSwitches();
  };
  $("practiceAntiNoise").onclick = () => {
    antiNoise = !antiNoise;
    localStorage.setItem("xy.practiceAnti", antiNoise ? "1" : "0");
    syncPracticeSwitches();
  };
  $("tempo").onchange = () => {
    if (isRec && follower) {
      toast("速度调整将在下次录音生效");
    }
  };

  function setRecControls(recording, paused = false) {
    isRec = recording;
    isPaused = paused;
    $("mic").hidden = recording;
    $("loadTake").hidden = recording;
    $("recentTake").hidden = recording || $("recentTake").dataset.available !== "1";
    $("pauseRec").hidden = !recording;
    $("discardRec").hidden = !recording;
    $("finishRec").hidden = !recording;
    $("liveBanner").hidden = !recording;
    $("pickBars").disabled = recording;
    $("scope").disabled = recording;
    if (recording) {
      $("pauseRec").textContent = paused ? "▶ 继续录音" : "⏸ 暂停";
      $("recDot").classList.toggle("paused", paused);
    }
  }

  function clearFollowHighlight() {
    if (currentHighlightIdx >= 0 && targets[currentHighlightIdx]) {
      for (const s of targets[currentHighlightIdx].slots) glyphs[s]?.classList.remove("following");
    }
    currentHighlightIdx = -1;
  }

  function highlightFollowNote(idx) {
    if (idx === currentHighlightIdx) return;
    clearFollowHighlight();
    if (idx < 0 || !targets[idx]) return;
    currentHighlightIdx = idx;
    const note = targets[idx];
    let firstEl = null;
    for (const s of note.slots) {
      const g = glyphs[s];
      if (g) {
        g.classList.add("following");
        firstEl ??= g;
      }
    }
    if (firstEl) {
      const rect = firstEl.getBoundingClientRect();
      if (rect.top < 165 || rect.bottom > window.innerHeight - 130) {
        firstEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  function highlightEditSelection() {
    const et = window.getEditTarget?.();
    if (!et) return;
    document.querySelectorAll("#practiceScore .chosen").forEach((el) => el.classList.remove("chosen"));
    document.querySelectorAll("#practiceScore .editing-row").forEach((el) => el.classList.remove("editing-row"));
    document.querySelectorAll("#practiceScore .spot.current").forEach((el) => el.classList.remove("current"));
    for (const item of editGlyphMap) {
      if (item.pg === et.pageRef && item.rowIdx === et.rowIdx) {
        item.lineEl.classList.add("editing-row");
        if (item.noteIdx === et.noteIdx) {
          item.el.classList.add("chosen");
          item.spotEl?.classList.add("current");
        }
      }
    }
  }

  function stopLiveFollowLoop() {
    cancelAnimationFrame(followRaf);
    followRaf = null;
    stopClicks();
    clearFollowHighlight();
  }

  function stopActiveAudio() {
    playToken++;
    player.pause();
    refAudioPlayer?.pause();
    loop = null;
    stopClicks();
    if (isRec) {
      recDiscarded = true;
      stopLiveFollowLoop();
      if (rec && rec.state !== "inactive") rec.stop();
      rec = null;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      setRecControls(false, false);
    }
  }

  function clearPlayer() {
    playToken++;
    player.pause();
    loop = null;
    player.removeAttribute("src");
    if (url) URL.revokeObjectURL(url);
    url = null;
    $("reviewDeck").hidden = true;
    $("disasterCard").hidden = true;
    $("repeat").textContent = "🔁 循环重播此段";
    $("repeat").onclick = $("again").onclick = null;
  }

  const signature = () => JSON.stringify([a4(), targets.map((n) => [n.key, n.beat, n.bar, n.length])]);

  function allRows() {
    const list = [];
    for (const pg of piecePages()) {
      pg.rows.forEach((r, rowIdx) => {
        const ms = Score.measures(pg, r);
        list.push({ pg, r, rowIdx, ms });
      });
    }
    let bar = piecePages()[0]?.firstBar || 1;
    for (const entry of list) {
      entry.start = bar;
      bar += entry.ms.length;
      entry.end = bar - 1;
    }
    return list;
  }

  function choose(start, end, label) {
    session++;
    focusRows = { start, end };
    const opt = $("scope").lastElementChild;
    opt.hidden = false;
    opt.textContent = label + " " + start + "–" + end;
    $("scope").value = "focus";
    renderPractice();
  }

  $("pickBars").onclick = () => {
    if (!page) return;
    const list = allRows();
    if (!list.length) return;
    const lo = list[0].start;
    const hi = list.at(-1).end;
    $("availableBars").textContent = page.piece + " · 全曲第 " + lo + "–" + hi + " 小节";
    for (const input of [$("barFrom"), $("barTo")]) {
      input.min = lo;
      input.max = hi;
      input.setCustomValidity("");
    }
    $("barFrom").value = fromBar;
    $("barTo").value = fromBar + Math.max(0, barSources.length - 1);
    $("shortcuts").replaceChildren();
    for (const [a, b] of piecePages()[0]?.ranges || []) {
      if (a < lo || b > hi) continue;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "btn sm";
      item.textContent = a + "–" + b + " 小节";
      item.onclick = () => {
        $("range").close();
        choose(a, b, "选段");
      };
      $("shortcuts").append(item);
    }
    $("range").showModal();
  };

  $("backToScore").onclick = () => $("range").close();
  $("rangeForm").oninput = () => $("barTo").setCustomValidity("");
  $("rangeForm").onsubmit = (e) => {
    e.preventDefault();
    const a = +$("barFrom").value;
    const b = +$("barTo").value;
    if (a > b) {
      $("barTo").setCustomValidity("结束小节不能早于起始小节");
      $("barTo").reportValidity();
      return;
    }
    $("range").close();
    choose(a, b, "选段");
  };

  function showOriginal(active) {
    $("originalScore").hidden = !active;
    $("toggleOriginal").classList.toggle("active", active);
    $("toggleOriginal").textContent = active ? "隐藏原谱" : "原谱对照";
  }
  $("toggleOriginal").onclick = () => showOriginal($("originalScore").hidden);

  function renderPageTabs() {
    const group = piecePages();
    const wrap = $("pageTabsPractice");
    wrap.replaceChildren();
    if (group.length <= 1 || $("scope").value !== "page") {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    group.forEach((pg, idx) => {
      const b = document.createElement("button");
      b.textContent = "P" + (idx + 1);
      b.classList.toggle("active", pg === page);
      b.onclick = () => {
        page = pg;
        renderPractice();
      };
      wrap.append(b);
    });
  }

  /**
   * Publication-grade compact engraving:
   * - Clean ivory paper sheet, zero chunky "第 1-4 小节" divider bars or wasted vertical padding
   * - Crisp italic measure number tucked discreetly above the clef at the start of each staff line
   * - In Edit Mode, every note across the entire visible score is directly clickable & editable in place!
   */
  function renderPractice(checkSaved = true) {
    if (!page) return;
    clearPlayer();
    clearFollowHighlight();
    glyphs = [];
    editGlyphMap = [];
    targets = [];
    barSources = [];
    $("recentTake").hidden = true;
    $("recentTake").dataset.available = "0";
    $("practiceScore").replaceChildren();
    $("originalScore").replaceChildren();
    showOriginal(false);
    renderPageTabs();

    const mode = window.getSheetMode?.() || "practice";
    const isEdit = mode === "edit";
    const showInlineOrig = isEdit && window.isInlineOrigEnabled?.();
    const list = allRows();
    if (!list.length) return;
    const scopeVal = isEdit && focusRows ? "all" : $("scope").value;
    const selected = list.filter((o) =>
      mode === "practice" && focusRows
        ? o.start <= focusRows.end && o.end >= focusRows.start
        : scopeVal === "all" || o.pg === page
    );
    if (!selected.length) return;

    const hasInlineOrigInView = showInlineOrig && selected.some((o) => !o.pg.digital && o.pg.src);
    $("practiceScore").classList.toggle("is-editing", isEdit);
    $("practiceScore").classList.toggle("with-inline-orig", hasInlineOrigInView);

    fromBar = mode === "practice" && focusRows ? focusRows.start : selected[0].start;
    const rowsForPlan = [];
    const origArea = $("originalScore");
    // Staff width calibrated so 100% zoom feels like crisp printed sheet music (~1060px staffwidth -> compact height!)
    const staffWidth = Math.round(1080 * (100 / sheetZoom));

    for (const { pg, r, rowIdx, ms, start, end } of selected) {
      const lo = mode === "practice" ? Math.max(start, fromBar) : start;
      const hi = mode === "practice" ? Math.min(end, focusRows?.end ?? end) : end;
      const isSliced = lo !== start || hi !== end;
      const sliced = isSliced ? ms.slice(lo - start, hi - start + 1) : ms;
      const key = sliced[0].key;
      const meter = sliced[0].num + "/" + sliced[0].den;
      const nr = isSliced
        ? { key, meter, notes: sliced.flatMap((m, j) => m.items.map(({ n }, i) => ({ ...n, cut: j > 0 && i === 0 }))) }
        : r;

      rowsForPlan.push(nr);
      barSources.push(...sliced);

      const line = document.createElement("div");
      line.className = "staff-line";
      const numTag = document.createElement("span");
      numTag.className = "staff-bar-num";
      numTag.textContent = String(lo);

      const spotEls = new Map();
      // In Edit Mode with original score image: show the original cropped staff strip right ABOVE each digital staff line!
      if (showInlineOrig && !pg.digital && pg.src) {
        line.classList.add("has-orig");
        const rowUid = `${pg.id}#${rowIdx}`;
        const b = window.sourceBox(pg, r);

        const head = document.createElement("div");
        head.className = "inline-orig-head";
        const meta = document.createElement("div");
        meta.className = "inline-orig-meta";
        const barLabel = document.createElement("span");
        barLabel.textContent = lo === hi ? `原谱对照 · 第 ${lo} 小节` : `原谱对照 · 第 ${lo}–${hi} 小节`;
        meta.append(barLabel);

        const badMsgs = [];
        ms.forEach((m, mi) => {
          if (!m.ok) {
            const beatsDiff = Math.round((Math.abs(m.diff) / 12) * 100) / 100;
            badMsgs.push(`第 ${lo + mi} 小节${m.diff < 0 ? "缺" : "多"} ${beatsDiff} 拍`);
          }
        });
        const pill = document.createElement("span");
        pill.className = "bar-check-pill " + (badMsgs.length ? "warn" : "ok");
        pill.textContent = badMsgs.length ? "⚠ " + badMsgs.slice(0, 2).join(" · ") : "✓ 拍数准确";
        meta.append(pill);

        const tools = document.createElement("div");
        tools.className = "btn-group";
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn xs ghost" + (addSpotRows.has(rowUid) ? " active" : "");
        addBtn.textContent = addSpotRows.has(rowUid) ? "点击原图补音…" : "+ 原图补音";
        const zoomBtn = document.createElement("button");
        zoomBtn.type = "button";
        zoomBtn.className = "btn xs ghost" + (zoomedOrigRows.has(rowUid) ? " active" : "");
        zoomBtn.textContent = zoomedOrigRows.has(rowUid) ? "还原大小" : "🔍 放大";
        tools.append(addBtn, zoomBtn);
        head.append(meta, tools);

        const scroller = document.createElement("div");
        scroller.className = "inline-orig-scroll";
        const box = document.createElement("div");
        box.className =
          "inline-orig-box" +
          (zoomedOrigRows.has(rowUid) ? " zoomed" : "") +
          (addSpotRows.has(rowUid) ? " add-spot" : "");
        box.style.aspectRatio = `${b.w} / ${b.h}`;

        const img = new Image();
        img.src = pg.src;
        img.alt = `第 ${lo}–${hi} 小节原谱`;
        Object.assign(img.style, {
          left: (-100 * b.x) / b.w + "%",
          top: (-100 * b.y) / b.h + "%",
          width: (100 * pg.w) / b.w + "%",
        });

        const spotsWrap = document.createElement("div");
        spotsWrap.className = "inline-orig-spots";
        r.notes.forEach((n, ni) => {
          if (n.x == null || n.y == null) return;
          const sp = document.createElement("span");
          sp.className = "spot";
          sp.style.left = ((n.x - b.x) / b.w) * 100 + "%";
          sp.style.top = ((n.y - b.y) / b.h) * 100 + "%";
          spotsWrap.append(sp);
          spotEls.set(ni, sp);
        });

        box.append(img, spotsWrap);
        scroller.append(box);

        zoomBtn.onclick = (e) => {
          e.stopPropagation();
          if (zoomedOrigRows.has(rowUid)) zoomedOrigRows.delete(rowUid);
          else zoomedOrigRows.add(rowUid);
          const on = zoomedOrigRows.has(rowUid);
          box.classList.toggle("zoomed", on);
          zoomBtn.classList.toggle("active", on);
          zoomBtn.textContent = on ? "还原大小" : "🔍 放大";
        };
        addBtn.onclick = (e) => {
          e.stopPropagation();
          if (addSpotRows.has(rowUid)) addSpotRows.delete(rowUid);
          else {
            addSpotRows.clear();
            addSpotRows.add(rowUid);
          }
          const on = addSpotRows.has(rowUid);
          box.classList.toggle("add-spot", on);
          addBtn.classList.toggle("active", on);
          addBtn.textContent = on ? "点击原图补音…" : "+ 原图补音";
        };
        box.onclick = (e) => {
          const rect = box.getBoundingClientRect();
          const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
          const isAdd = addSpotRows.has(rowUid);
          if (isAdd) addSpotRows.delete(rowUid);
          window.handleInlineOrigClick?.(pg, rowIdx, b, normX, normY, isAdd);
        };

        line.append(head, scroller);
      }

      const svgWrap = document.createElement("div");
      svgWrap.className = "staff-svg-wrap";
      line.append(numTag, svgWrap);
      $("practiceScore").append(line);

      ABCJS.renderAbc(svgWrap, Score.abc(pg, nr).replace("X:1\n", "X:1\n%%stretchlast 1\n"), {
        responsive: "resize",
        add_classes: true,
        paddingtop: 3,
        paddingbottom: 1,
        paddingleft: 6,
        paddingright: 6,
        staffwidth: Math.max(760, Math.min(1380, staffWidth)),
        foregroundColor: "#13253f",
        selectTypes: false,
      });

      const lineGlyphs = Array.from(svgWrap.querySelectorAll("g.abcjs-note,g.abcjs-rest"));
      glyphs.push(...lineGlyphs);

      if (isEdit) {
        lineGlyphs.forEach((el, nIdx) => {
          editGlyphMap.push({ pg, rowIdx, noteIdx: nIdx, el, lineEl: line, spotEl: spotEls.get(nIdx) || null });
          el.onclick = () => window.selectEditNote?.(pg, rowIdx, nIdx, true);
        });
      }

      if (!pg.digital && pg.src) {
        const sec = document.createElement("section");
        const box = document.createElement("div");
        const img = new Image();
        const tag = document.createElement("strong");
        const b = window.sourceBox(pg, r);
        tag.textContent = `原谱 第 ${start}–${end} 小节`;
        Object.assign(box.style, {
          aspectRatio: b.w + "/" + b.h,
          overflow: "hidden",
          position: "relative",
          maxWidth: "1160px",
          margin: "auto",
          background: "#fff",
          borderRadius: "8px",
        });
        Object.assign(img.style, {
          position: "absolute",
          maxWidth: "none",
          width: (100 * pg.w) / b.w + "%",
          left: (-100 * b.x) / b.w + "%",
          top: (-100 * b.y) / b.h + "%",
        });
        img.src = pg.src;
        box.append(img);
        sec.append(tag, box);
        origArea.append(sec);
      }
    }

    $("toggleOriginal").hidden = origArea.children.length === 0;
    targets = Practice.plan({ ...page, firstBar: fromBar }, rowsForPlan);

    if (mode === "practice") {
      for (const n of targets) {
        for (const s of n.slots) {
          const g = glyphs[s];
          if (!g) continue;
          g.onclick = () => {
            playNotePreview(n.key);
            feedback.textContent = `示范音：第 ${n.bar} 小节 · ${n.label} (${n.solfege}) · ${Practice.midiToHz(n.key, a4()).toFixed(1)} Hz`;
          };
        }
      }
    } else {
      highlightEditSelection();
    }

    const toBar = fromBar + barSources.length - 1;
    const keyStr = Score.KEYS[(page.key ?? 0) + 7] || "C";
    $("practicePieceTitle").textContent = page.piece;
    $("practicePieceTitle").title = page.piece + "（点击可重命名）";
    $("sheetKeyMeter").textContent = `${keyStr} 调 · ${page.meter || "4/4"}`;
    $("practiceSubMeta").textContent = `第 ${fromBar}–${toBar} 小节 · ${targets.length} 音`;
    $("paperTitle").textContent = page.piece;
    $("paperMeta").textContent = mode === "edit"
      ? "编辑模式：点击任意音符修改 · 快捷键 A–G 改音名 · 1–6 改时值 · 句点附点 · ⌘Z 撤销"
      : `第 ${fromBar}–${toBar} 小节 · 点击音符可听标准示范音`;

    feedback.textContent = mode === "edit"
      ? "原地编辑已开启：所有改动实时保存并自动同步至练琴视图。"
      : followMode === "tempo"
        ? "当前为「▶ 按拍领跑」：点开始录音后倒数 1 小节预备拍，光标即按速度一排排往下跳，跟着拉即可。"
        : "当前为「🎯 等音慢练」：自由速度，拉对当前音符自动跳下一音；点上方可随时切回「按拍领跑」。";

    const tok = session;
    const version = signature();
    if (checkSaved && mode === "practice" && $("scope").value !== "focus") {
      takeStore(page.id)
        .then((last) => {
          if (last && last.signature === version && tok === session && !isRec && !url) {
            $("recentTake").hidden = false;
            $("recentTake").dataset.available = "1";
            $("recentTake").onclick = () => analyse(last.blob, ++session, true);
          }
        })
        .catch(() => {});
    }
  }

  $("scope").onchange = () => {
    session++;
    focusRows = null;
    $("scope").lastElementChild.hidden = true;
    renderPractice();
  };

  $("clearReview").onclick = () => {
    session++;
    renderPractice();
  };

  $("discard").onclick = async () => {
    const tok = ++session;
    if ($("scope").value !== "focus") {
      try { await takeStore(page.id, null); } catch { return; }
    }
    if (tok === session) {
      renderPractice(false);
      toast("本次录音已删除，练习日历记录已保留");
    }
  };

  player.ontimeupdate = () => {
    if (loop && player.currentTime >= loop[1]) {
      player.currentTime = loop[0];
      player.play();
    }
  };
  player.onended = () => {
    if (loop) {
      player.currentTime = loop[0];
      player.play();
    }
  };

  function listen(lo, hi, repeat) {
    const seq = ++playToken;
    loop = repeat ? [lo, hi] : null;
    $("repeat").textContent = repeat ? "⏹ 停止循环重播" : "🔁 循环重播此段";
    player.currentTime = lo;
    player.play();
    if (!repeat) {
      const once = () => {
        if (seq !== playToken || loop || player.paused || player.currentTime < lo) return;
        if (player.currentTime >= hi) player.pause();
        else requestAnimationFrame(once);
      };
      requestAnimationFrame(once);
    }
  }

  function showReview(result, duration, restored) {
    const { pairs, good, worst, worstMeta, rhythm, score, evaluatedCount, partial } = result;
    const average = good.reduce((sum, n) => sum + n.db, 0) / Math.max(1, good.length);
    $("reviewDeck").hidden = false;

    $("kpiIntonation").textContent = score == null ? "—" : score + " 分";
    $("kpiIntonation").style.color =
      score == null ? "var(--muted)" : score >= 85 ? "var(--jade)" : score >= 65 ? "var(--warn)" : "var(--coral)";
    $("kpiIntonationSub").textContent = score == null ? "有效匹配不足，建议重录或开抗干扰" : "±10 音分内合格比例";
    $("kpiRhythm").textContent = rhythm == null ? "—" : rhythm + "%";
    $("kpiMatched").textContent = `${good.length} / ${evaluatedCount}`;
    $("kpiMatchedSub").textContent = partial ? `中途复盘前 ${evaluatedCount} 音（共 ${targets.length} 音）` : "点击音符可单音回听";

    const summary =
      (score == null ? "匹配不足" : `音准 ${score} 分`) +
      ` · 匹配 ${good.length}/${evaluatedCount}` +
      (rhythm == null ? "" : ` · 节奏 ${rhythm}%`);
    feedback.textContent = summary + " · 点击任意音符回听该音表现";

    for (const n of pairs) {
      for (const i of n.slots) {
        const g = glyphs[i];
        if (!g) continue;
        const d = n.cents;
        const known = d != null && Math.abs(d) <= 50;
        const color = !known ? "#97a3b3" : Math.abs(d) <= 10 ? "#0e8a6a" : d > 0 ? "#d9483b" : "#2563eb";
        g.setAttribute("fill", color);
        g.querySelectorAll("path").forEach((p) => p.setAttribute("fill", color));
        g.onclick = () => {
          feedback.textContent =
            `第 ${n.bar} 小节 · ${n.label} (${n.solfege}) · ` +
            (known ? `${d > 0 ? "+" : ""}${d} 音分 · 相对响度 ${Math.round(n.db - average)} dB` : "未匹配或偏差较大");
          if (n.start != null) listen(Math.max(0, n.start - 0.1), n.end + 0.16, false);
        };
      }
    }

    if (worst && worstMeta) {
      const [a, b] = worst;
      const lo = Math.max(0, a.start - 0.7);
      const hi = Math.min(duration, b.end + 0.75);
      $("disasterCard").hidden = false;
      $("disasterTitle").textContent = `第 ${worstMeta.fromBar}–${worstMeta.toBar} 小节`;
      $("disasterDesc").textContent = `平均偏差 ${worstMeta.avgAbsCents}¢ · ${worstMeta.badCount}/${worstMeta.noteCount} 个音超出 ±10¢`;
      $("repeat").onclick = () => {
        if (loop) {
          loop = null;
          player.pause();
          $("repeat").textContent = "🔁 循环重播此段";
        } else {
          listen(lo, hi, true);
        }
      };
      $("again").onclick = () => {
        $("tempo").value = Math.max(30, Math.round(bpm() * 0.75));
        choose(a.bar, b.bar, "慢练");
        toast(`已抽出第 ${a.bar}–${b.bar} 小节降速至 ${bpm()} BPM 慢练`);
      };
    } else {
      $("disasterCard").hidden = true;
    }

    if (restored) return;
    const day = logDay(todayStr());
    const toBar = fromBar + barSources.length - 1;
    (day.stats ??= []).push({
      time: new Date().toISOString(),
      piece: page.piece,
      fromBar,
      toBar,
      referenceHz: a4(),
      tempoSetting: bpm(),
      durationSec: Math.round(duration * 10) / 10,
      targets: evaluatedCount,
      matched: good.length,
      played: pairs.filter((n) => n.start != null).length + result.extra,
      score,
      rhythm,
      suggested: worstMeta ? [worstMeta.fromBar, worstMeta.toBar] : null,
      deviations: good.map((n) => [n.bar, Math.round(n.start * 1000), n.cents]),
    });
    day.sessions.push(
      `${new Date().toTimeString().slice(0, 5)}  ${page.piece} 第 ${fromBar}–${toBar} 小节 · ${Math.round(duration)} 秒 · ${summary}`
    );
    saveDay(todayStr(), day);
  }

  async function analyse(blob, tok, restored = false, countInSec = 0) {
    if (tok !== session) return;
    stopClicks();
    renderPractice(false);
    feedback.textContent = antiNoise ? "正在使用抗干扰近场引擎分析录音…" : "正在分析录音与音准偏差…";
    try {
      const c = audio();
      const decoded = await c.decodeAudioData(await blob.arrayBuffer());
      if (tok !== session) return;
      if (decoded.duration > 305) throw Error("单次录音不超过 5 分钟");
      let samples = decoded.getChannelData(0);
      let rate = decoded.sampleRate;
      if (rate !== 48000) {
        const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 48000), 48000);
        const src = offline.createBufferSource();
        src.buffer = decoded;
        src.connect(offline.destination);
        src.start();
        samples = (await offline.startRendering()).getChannelData(0);
        rate = 48000;
        if (tok !== session) return;
      }
      // Trim count-in silence/clicks before event extraction so count-in ticks never pollute intonation review
      let analysisSamples = samples;
      const trimOffset = countInSec > 0.2 ? Math.max(0, Math.floor((countInSec - 0.15) * rate)) : 0;
      if (trimOffset > 0 && trimOffset < samples.length - rate * 0.5) {
        analysisSamples = new Float32Array(samples.length);
        analysisSamples.set(samples.subarray(trimOffset), trimOffset);
      }
      const played = Practice.events(analysisSamples, rate, a4(), mpmDetector, antiNoise);
      url = URL.createObjectURL(blob);
      player.src = url;
      showReview(Practice.align(targets, played), decoded.duration, restored);
      if (!restored && played.length && $("scope").value !== "focus") {
        takeStore(page.id, { signature: signature(), blob }).catch(() => {});
      }
    } catch (err) {
      if (tok === session) feedback.textContent = "录音分析失败：" + err.message;
    }
  }

  $("loadTake").onclick = () => $("audioFile").click();
  $("audioFile").onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file && file.size <= 80_000_000) analyse(file, ++session);
    else toast("请选择 80 MB 以内的音频文件");
  };

  $("mic").onclick = async () => {
    if (isRec || !page || !targets.length) return;
    refAudioPlayer?.pause();
    const tok = ++session;
    try {
      const c = audio();
      $("mic").disabled = true;
      const incoming = await navigator.mediaDevices.getUserMedia({
        audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
      });
      if (tok !== session) {
        incoming.getTracks().forEach((t) => t.stop());
        return;
      }
      renderPractice(false);
      stream = incoming;
      analyser = c.createAnalyser();
      analyser.fftSize = 4096;
      c.createMediaStreamSource(stream).connect(analyser);

      recChunks = [];
      recDiscarded = false;
      activeElapsedSec = 0;
      resumeAnchor = performance.now();
      const curBpm = bpm();
      activeGrid = Practice.parseMeterGrid(page.meter || "4/4");
      const isTempoMode = followMode === "tempo";
      const countInQuarters = isTempoMode ? activeGrid.barQuarters : 0;
      activeCountInSec = (countInQuarters * 60) / curBpm;
      const pulseSec = (activeGrid.quarterPerPulse * 60) / curBpm;
      lastPulseIdx = -1;

      follower = new Practice.ScoreFollower(targets, {
        bpm: curBpm,
        mode: followMode,
        countInQuarters,
      });
      livePitchEngine = new Practice.NearFieldPitchEngine(c.sampleRate);
      liveHpf = new Practice.ButterworthHPF4(c.sampleRate, 145);
      const buf4096 = new Float32Array(4096);
      const buf2048 = new Float32Array(2048);

      // Pick an audio MIME supported across macOS/Chrome AND iOS/iPadOS Safari (Safari needs audio/mp4!)
      let recOpts = undefined;
      if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function") {
        const pref = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"];
        const hit = pref.find((t) => MediaRecorder.isTypeSupported(t));
        if (hit) recOpts = { mimeType: hit };
      }
      rec = recOpts ? new MediaRecorder(stream, recOpts) : new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
      rec.onstop = () => {
        const blobType = recChunks[0]?.type || rec?.mimeType || "audio/mp4";
        const blob = new Blob(recChunks, { type: blobType });
        stream?.getTracks().forEach((t) => t.stop());
        stream = null;
        analyser = null;
        stopLiveFollowLoop();
        setRecControls(false, false);
        if (!recDiscarded && recChunks.length) analyse(blob, tok, false, activeCountInSec);
        else feedback.textContent = "已放弃本次录音，随时可重新开始。";
      };

      rec.start(200);
      setRecControls(true, false);
      renderLiveBeatDots(activeGrid, -1);
      if ($("liveBeatDots")) $("liveBeatDots").hidden = !isTempoMode && !clickOn;
      highlightFollowNote(0);

      let lastPitchTs = 0;
      const followLoop = (ts) => {
        if (!isRec || tok !== session) return;
        if (!isPaused) {
          const elapsed = activeElapsedSec + (performance.now() - resumeAnchor) / 1000;

          // Precision single-clock metronome & beat dot update (zero drift vs cursor!)
          if (isTempoMode || clickOn) {
            const pIdx = Math.floor(elapsed / pulseSec);
            if (pIdx !== lastPulseIdx && pIdx >= 0) {
              lastPulseIdx = pIdx;
              const inBar = pIdx % activeGrid.pulsesPerBar;
              renderLiveBeatDots(activeGrid, inBar);
              playBeatClick(inBar, activeGrid);
            }
          }

          const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
          const ss = String(Math.floor(elapsed % 60)).padStart(2, "0");
          if (isTempoMode && elapsed < activeCountInSec) {
            const leftPulses = Math.max(1, activeGrid.pulsesPerBar - Math.floor(elapsed / pulseSec));
            $("liveStatusText").textContent = `预备拍 ${leftPulses}（${activeGrid.num}/${activeGrid.den} · ${curBpm} BPM）`;
            $("liveFollowHint").textContent = "准备起弓，预备拍结束即按拍自动领跑…";
          } else {
            $("liveStatusText").textContent = `录音中 ${mm}:${ss}`;
          }

          let info = null;
          let rms = 0;
          let noisy = false;
          if (ts - lastPitchTs >= 32) {
            lastPitchTs = ts;
            analyser.getFloatTimeDomainData(buf4096);
            let freq = 0;
            if (antiNoise) {
              const res = livePitchEngine.analyze(buf4096, {
                sr: c.sampleRate, a4: a4(), mode: -1, trackLock: true, isFullWindow: true,
              });
              freq = res.freq; rms = res.rms; noisy = res.noisy;
            } else {
              liveHpf.reset();
              const filt = liveHpf.processBlock(buf4096.subarray(2048), buf2048);
              let sq = 0;
              for (let i = 0; i < filt.length; i++) sq += filt[i] * filt[i];
              rms = Math.sqrt(sq / filt.length);
              if (rms > 0.0016) {
                const [f, q] = mpmDetector.findPitch(filt, c.sampleRate);
                if (f >= 180 && f <= 2650 && q >= 0.8 && Number.isFinite(f)) freq = f;
                else noisy = rms > 0.025;
              }
            }

            $("liveNoisyPill").hidden = !noisy;
            info = freq > 0 ? Practice.describePitch(freq, a4(), -1) : null;
            const chip = $("livePitchChip");
            if (info) {
              chip.textContent = `${info.name} (${info.cents >= 0 ? "+" : ""}${info.cents}¢)`;
              const curTarget = currentHighlightIdx >= 0 ? targets[currentHighlightIdx] : null;
              const diffFromTarget = curTarget ? Math.round((info.midi - curTarget.key) * 100) : info.cents;
              chip.className =
                "live-pitch-chip " +
                (Math.abs(diffFromTarget) <= 14 ? "in-tune" : diffFromTarget > 0 ? "sharp" : "flat");
            } else {
              chip.textContent = "—";
              chip.className = "live-pitch-chip";
            }
          }

          // In tempo mode update every frame (~16ms) for razor-sharp visual beat jumps!
          if (isTempoMode || info !== null || rms > 0) {
            const curIdx = follower.update({ midi: info?.midi ?? null, rms, elapsedSec: elapsed });
            if (curIdx >= 0) {
              highlightFollowNote(curIdx);
              const curN = targets[curIdx];
              $("liveFollowHint").textContent = `${isTempoMode ? "按拍领跑" : "等音慢练"}：第 ${curN.bar} 小节 · ${curN.label} (${curIdx + 1}/${targets.length})`;
            }
          }
          if (follower.finished) {
            toast("全曲演奏完毕，正在生成音准复盘报告…", 2600);
            $("finishRec").click();
            return;
          }
          if (elapsed >= 300) { $("finishRec").click(); return; }
        }
        followRaf = requestAnimationFrame(followLoop);
      };
      followRaf = requestAnimationFrame(followLoop);
    } catch {
      toast("无法访问麦克风，请检查权限或导入已有录音");
      setRecControls(false, false);
    } finally {
      $("mic").disabled = false;
    }
  };

  $("pauseRec").onclick = () => {
    if (!isRec || !rec) return;
    if (!isPaused) {
      activeElapsedSec += (performance.now() - resumeAnchor) / 1000;
      if (rec.state === "recording") rec.pause();
      setRecControls(true, true);
      $("liveStatusText").textContent = `已暂停 (${Math.floor(activeElapsedSec)} 秒)`;
    } else {
      resumeAnchor = performance.now();
      if (rec.state === "paused") rec.resume();
      setRecControls(true, false);
    }
  };

  $("discardRec").onclick = () => {
    if (!isRec) return;
    recDiscarded = true;
    stopLiveFollowLoop();
    if (rec && rec.state !== "inactive") rec.stop();
    toast("已放弃本次录音");
  };

  $("finishRec").onclick = () => {
    if (!isRec || !rec) return;
    recDiscarded = false;
    stopLiveFollowLoop();
    if (rec.state !== "inactive") rec.stop();
  };

  // ==================== Modern Monthly Calendar ====================
  const nowDate = new Date();
  let calYear = nowDate.getFullYear();
  let calMonth = nowDate.getMonth();
  let selectedDay = todayStr();

  function allPracticeDays() {
    const map = new Map();
    for (const k of Object.keys(localStorage)) {
      if (!/^practice-\d{4}-\d\d-\d\d$/.test(k)) continue;
      const day = k.slice(9);
      const data = logDay(day);
      if ((data.sessions && data.sessions.length) || (data.stats && data.stats.length) || data.note) map.set(day, data);
    }
    return map;
  }

  function renderCalendar() {
    const prefix = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-`;
    $("calMonthTitle").textContent = `${calYear} 年 ${calMonth + 1} 月`;
    const allDays = allPracticeDays();
    let monthDays = 0, monthSec = 0, scoreSum = 0, scoreCnt = 0, totalSessions = 0;

    for (const [day, d] of allDays.entries()) {
      const sCount = Math.max(d.sessions?.length || 0, d.stats?.length || 0);
      totalSessions += sCount;
      if (!day.startsWith(prefix)) continue;
      if (sCount > 0) monthDays++;
      for (const st of d.stats || []) {
        monthSec += st.durationSec || 0;
        if (st.score != null) { scoreSum += st.score; scoreCnt++; }
      }
    }
    $("calDays").textContent = monthDays + " 天";
    $("calMinutes").textContent = Math.max(0, Math.round(monthSec / 60)) + " 分钟";
    $("calAvgScore").textContent = scoreCnt ? Math.round(scoreSum / scoreCnt) + " 分" : "—";
    $("calTotalSessions").textContent = totalSessions + " 次";

    const first = new Date(calYear, calMonth, 1);
    const startPad = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const grid = $("calGrid");
    grid.replaceChildren();
    for (let i = 0; i < startPad; i++) {
      const blank = document.createElement("div");
      blank.className = "cal-cell blank";
      grid.append(blank);
    }
    const today = todayStr();
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const recDay = allDays.get(key);
      const count = recDay ? Math.max(recDay.sessions?.length || 0, recDay.stats?.length || 0) : 0;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className =
        "cal-cell" +
        (count > 0 ? " has-practice" : "") +
        (key === today ? " today" : "") +
        (key === selectedDay ? " selected" : "");
      const num = document.createElement("span");
      num.className = "cal-day-num";
      num.textContent = String(d);
      const badge = document.createElement("span");
      badge.className = "cal-day-badge";
      badge.textContent = count > 0 ? `${count} 次` : recDay?.note ? "有笔记" : "";
      cell.append(num, badge);
      cell.onclick = () => { selectedDay = key; renderCalendar(); };
      grid.append(cell);
    }
    renderDayDetail(selectedDay);
  }

  function renderDayDetail(dayKey) {
    $("calSelectedTitle").textContent = dayKey + (dayKey === todayStr() ? "（今天）" : "") + " 练习记录";
    const d = logDay(dayKey);
    const list = $("sessions");
    list.replaceChildren();
    if (d.stats && d.stats.length) {
      for (const st of d.stats.slice().reverse()) {
        const card = document.createElement("div");
        card.className = "session-item";
        const t = new Date(st.time).toTimeString().slice(0, 5);
        card.innerHTML = `<div class="session-top"><strong>${st.piece} · 第 ${st.fromBar}–${st.toBar} 小节</strong><span class="session-score">${st.score != null ? "音准 " + st.score + " 分" : "已记录"}</span></div><div class="session-meta">${t} · ${Math.round(st.durationSec || 0)} 秒 · 匹配 ${st.matched}/${st.targets}${st.rhythm != null ? " · 节奏 " + st.rhythm + "%" : ""}${st.suggested ? ` · 重点复盘第 ${st.suggested[0]}–${st.suggested[1]} 小节` : ""}</div>`;
        list.append(card);
      }
    } else if (d.sessions && d.sessions.length) {
      for (const line of d.sessions.slice().reverse()) {
        const card = document.createElement("div");
        card.className = "session-item";
        card.textContent = line;
        list.append(card);
      }
    } else {
      const empty = document.createElement("div");
      empty.className = "muted-text";
      empty.textContent = "当天还没有练习录音，练完一首后会自动记录在这里。";
      list.append(empty);
    }
    $("memo").value = d.note || "";
    $("memoSavedHint").textContent = "";
  }

  $("calPrevMonth").onclick = () => { if (--calMonth < 0) { calMonth = 11; calYear--; } renderCalendar(); };
  $("calNextMonth").onclick = () => { if (++calMonth > 11) { calMonth = 0; calYear++; } renderCalendar(); };
  $("calTodayBtn").onclick = () => {
    const n = new Date();
    calYear = n.getFullYear(); calMonth = n.getMonth(); selectedDay = todayStr();
    renderCalendar();
  };
  $("saveDay").onclick = () => {
    const d = logDay(selectedDay);
    d.note = $("memo").value;
    if (saveDay(selectedDay, d)) { $("memoSavedHint").textContent = "已保存 ✓"; renderCalendar(); }
  };
  $("clearDay").onclick = () => {
    if (!confirm(`确定清空 ${selectedDay} 的练习记录和笔记？`)) return;
    if (saveDay(selectedDay, { sessions: [], stats: [], note: "" })) { renderCalendar(); toast("已清空当天记录"); }
  };
  $("exportStats").onclick = () => {
    try {
      const sessions = [];
      for (const k of Object.keys(localStorage).filter((k) => /^practice-\d{4}-\d\d-\d\d$/.test(k)).sort()) {
        sessions.push(...(logDay(k.slice(9)).stats || []));
      }
      if (!sessions.length) { toast("暂无可导出的练习数据"); return; }
      const payload = JSON.stringify({ format: "xianyin.practice.2", sessions }, null, 2);
      const native = window.webkit?.messageHandlers?.saveScore;
      const name = "Xianyin-" + todayStr() + ".json";
      if (native) { native.postMessage({ name, stats: payload }); return; }
      const a = document.createElement("a");
      a.download = name;
      a.href = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch { toast("导出失败"); }
  };

  window.addEventListener("pagehide", () => {
    stopActiveAudio();
    window.tunerApp?.stopTuner?.();
    window.tunerApp?.stopMetronome?.();
    window.scaleApp?.stopAll?.();
  });

  window.PracticeStudio = {
    isRecording: () => isRec,
    stopActiveAudio,
    playNotePreview,
    highlightEditSelection,
    refresh: () => renderPractice(),
    refreshPreserveScroll: () => {
      const y = window.scrollY;
      renderPractice(false);
      window.scrollTo(0, y);
    },
    onPageChanged: () => {
      session++;
      focusRows = null;
      zoomedOrigRows.clear();
      addSpotRows.clear();
      $("scope").lastElementChild.hidden = true;
      $("scope").value = "all";
      renderPractice();
      loadRefAudioForPiece();
    },
    renderCalendar,
  };
})();
