/* Violin Trainer 2.1 — Library Folders Homepage, Unified Sheet Workspace,
 * In-place Sibelius-style Editor, & homr AI OMR Integration.
 */
"use strict";

const $ = (id) => document.getElementById(id);
const pages = [];
let page = null; // currently opened page of the active piece
let activeView = "library"; // "library" | "sheet" | "scales" | "tuner" | "calendar"
let sheetMode = "practice"; // "practice" | "edit"
let editTarget = { pageRef: null, rowIdx: 0, noteIdx: 0 };
const undoStack = [];
const redoStack = [];
let showInlineOrig = localStorage.getItem("xy.editOrig") !== "0";
let db = null;
let timer = null;
let aiOmrAvailable = false;
let omrServerUrl = null;
const pendingOmrCalls = new Map();
let omrCallSeq = 1;

// Folder & metadata persistence in localStorage
const DEFAULT_FOLDERS = ["正在排练", "独奏收藏", "练习曲"];
function loadMeta() {
  try {
    const raw = JSON.parse(localStorage.getItem("xy.libraryMeta") || "{}");
    return {
      folders: Array.isArray(raw.folders) && raw.folders.length ? raw.folders : DEFAULT_FOLDERS.slice(),
      pieceFolder: raw.pieceFolder || {},
      starred: raw.starred || {},
    };
  } catch {
    return { folders: DEFAULT_FOLDERS.slice(), pieceFolder: {}, starred: {} };
  }
}
let libMeta = loadMeta();
let activeFolder = "__all__";

function saveMeta() {
  try {
    localStorage.setItem("xy.libraryMeta", JSON.stringify(libMeta));
  } catch {}
}

const piecePages = (pieceName = page?.piece) => (pieceName ? pages.filter((p) => p.piece === pieceName) : []);

function pageStart(pg) {
  if (pg.digital) return pg.firstBar || 1;
  const group = pages.filter((p) => p.piece === pg.piece);
  return (
    (group[0].firstBar || 1) +
    group
      .slice(0, group.indexOf(pg))
      .reduce((sum, p) => sum + p.rows.reduce((t, r) => t + Score.measures(p, r).length, 0), 0)
  );
}

function toast(msg, duration = 3400) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => {
    el.hidden = true;
  }, duration);
}
window.toast = toast;

function options(id, items) {
  const sel = $(id);
  if (!sel) return;
  sel.replaceChildren();
  for (const [v, label] of items) sel.add(new Option(label, v));
}
options("edKey", Score.KEYS.map((k, i) => [i - 7, k + " 调"]));
options("edMeter", Score.METERS.map((m) => [m, m]));
options("edLength", Score.lengths);

// ==================== Top-level View Navigation ====================
function switchView(name) {
  if (window.PracticeStudio && activeView === "sheet" && name !== "sheet") {
    if (window.PracticeStudio.isRecording?.()) {
      toast("正在录音中，请先暂停或完成录音");
      return;
    }
    window.PracticeStudio.stopActiveAudio?.();
  }
  if (window.tunerApp && activeView === "tuner" && name !== "tuner") {
    window.tunerApp.stopTuner();
    window.tunerApp.stopMetronome();
  }
  if (window.scaleApp && activeView === "scales" && name !== "scales") {
    window.scaleApp.stopAll();
  }

  activeView = name;
  document.querySelectorAll(".seg-tab").forEach((tab) => {
    const on = tab.dataset.view === (name === "sheet" ? "library" : name);
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.id === "view-" + name);
  });

  if (name === "library") renderLibraryView();
  if (name === "sheet") window.PracticeStudio?.refresh?.();
  if (name === "tuner") window.tunerApp?.onEnterView?.();
  if (name === "scales") window.scaleApp?.rebuildScale?.();
  if (name === "calendar") window.PracticeStudio?.renderCalendar?.();
}
window.switchView = switchView;

document.querySelectorAll(".seg-tab").forEach((tab) => {
  tab.onclick = () => switchView(tab.dataset.view);
});
$("brandHome").onclick = () => switchView("library");
$("backToLibrary").onclick = () => switchView("library");
$("goScalesFromEmpty").onclick = () => switchView("scales");
$("practicePieceTitle").onclick = () => {
  if (!page) return;
  const next = prompt("重命名曲目：", page.piece);
  if (!next || !next.trim() || next.trim() === page.piece) return;
  const oldName = page.piece;
  const newName = next.trim().slice(0, 80);
  for (const pg of piecePages(oldName)) {
    pg.piece = newName;
    save(pg);
  }
  if (libMeta.pieceFolder[oldName]) {
    libMeta.pieceFolder[newName] = libMeta.pieceFolder[oldName];
    delete libMeta.pieceFolder[oldName];
  }
  if (libMeta.starred[oldName]) {
    libMeta.starred[newName] = libMeta.starred[oldName];
    delete libMeta.starred[oldName];
  }
  saveMeta();
  window.PracticeStudio?.refreshPreserveScroll?.();
  toast(`已重命名为「${newName}」`);
};

// ==================== IndexedDB Persistence ====================
function loadDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("xianyin.sheets", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("pages", { keyPath: "id" });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      db = req.result;
      const all = db.transaction("pages").objectStore("pages").getAll();
      all.onsuccess = () => resolve(all.result);
      all.onerror = () => reject(all.error);
    };
  });
}

function storageWarning() {
  if ($("state")) $("state").textContent = "未保存，请及时导出";
}

function save(p = page, remove = false) {
  if (!db || !p) return storageWarning();
  try {
    if ($("state")) $("state").textContent = "正在保存…";
    const t = db.transaction("pages", "readwrite");
    const store = t.objectStore("pages");
    if (remove) store.delete(p.id);
    else if (p.builtin) store.put({ id: p.id, rows: p.rows, key: p.key, meter: p.meter });
    else store.put(p);
    t.oncomplete = () => {
      if ($("state")) $("state").textContent = "已保存在本机";
    };
    t.onabort = storageWarning;
  } catch {
    storageWarning();
  }
}

// ==================== Library Folders Homepage ====================
function bestScoreForPiece(pieceName) {
  let best = null;
  let lastTime = null;
  for (const k of Object.keys(localStorage)) {
    if (!/^practice-\d{4}-\d\d-\d\d$/.test(k)) continue;
    try {
      const d = JSON.parse(localStorage.getItem(k) || "{}");
      for (const st of d.stats || []) {
        if (st.piece === pieceName) {
          if (st.score != null && (best == null || st.score > best)) best = st.score;
          if (!lastTime || st.time > lastTime) lastTime = st.time;
        }
      }
    } catch {}
  }
  return { best, lastDay: lastTime ? lastTime.slice(0, 10) : null };
}

function allUniquePieces() {
  const seen = new Map();
  for (const p of pages) {
    if (!seen.has(p.piece)) seen.set(p.piece, []);
    seen.get(p.piece).push(p);
  }
  return Array.from(seen.entries()).map(([piece, list]) => {
    const first = list[0];
    const totalBars = list.reduce((sum, pg) => sum + pg.rows.reduce((t, r) => t + Score.measures(pg, r).length, 0), 0);
    const folder = libMeta.pieceFolder[piece] || (first.personal ? "正在排练" : "独奏收藏");
    const starred = !!libMeta.starred[piece];
    const hist = bestScoreForPiece(piece);
    return { piece, list, first, totalBars, folder, starred, ...hist };
  });
}

function renderLibraryView() {
  const pieces = allUniquePieces();
  const q = ($("libSearch")?.value || "").trim().toLowerCase();

  // Render folder pills with counts
  const pillsWrap = $("folderPills");
  pillsWrap.replaceChildren();
  const makePill = (id, icon, label, count) => {
    const btn = document.createElement("button");
    btn.className = "folder-pill" + (activeFolder === id ? " active" : "");
    btn.innerHTML = `${icon} ${label} <span class="cnt">${count}</span>`;
    btn.onclick = () => {
      activeFolder = id;
      renderLibraryView();
    };
    pillsWrap.append(btn);
  };
  makePill("__all__", "📂", "全部曲目", pieces.length);
  makePill("__star__", "⭐", "星标常练", pieces.filter((x) => x.starred).length);
  for (const f of libMeta.folders) {
    makePill(f, "📁", f, pieces.filter((x) => x.folder === f).length);
  }

  const filtered = pieces.filter((item) => {
    if (activeFolder === "__star__" && !item.starred) return false;
    if (activeFolder !== "__all__" && activeFolder !== "__star__" && item.folder !== activeFolder) return false;
    if (q && !item.piece.toLowerCase().includes(q)) return false;
    return true;
  });

  $("libSubtitle").textContent = pieces.length
    ? `共收藏 ${pieces.length} 首乐谱 · 点击任意曲谱封面打开练琴或原地微调`
    : "像整理文件夹一样收藏你学会拉的每一首曲子，点开即可跟谱练琴或原地微调";

  const grid = $("libGrid");
  grid.replaceChildren();
  $("libEmpty").hidden = filtered.length > 0;

  for (const item of filtered) {
    const card = document.createElement("article");
    card.className = "score-card";
    card.onclick = () => openPiece(item.first);

    // Cover thumbnail with mini engraved first 2 bars!
    const cover = document.createElement("div");
    cover.className = "card-cover";
    const svgBox = document.createElement("div");
    svgBox.className = "card-cover-svg";
    cover.append(svgBox);

    // Pick the first 2 consecutive measures that actually contain melody notes (skip leading rest-only intro bars)
    let previewPair = null;
    let previewPage = item.first;
    for (const pg of item.list) {
      for (const r of pg.rows) {
        if (!r.notes.length) continue;
        const ms = Score.measures(pg, r);
        const firstActive = ms.findIndex((m) => m.items.some((it) => !it.n.rest));
        if (firstActive >= 0) {
          const startIdx = Math.min(firstActive, Math.max(0, ms.length - 2));
          previewPair = ms.slice(startIdx, startIdx + 2);
          previewPage = pg;
          break;
        }
      }
      if (previewPair) break;
    }
    if (!previewPair && item.first.rows[0]?.notes.length) {
      previewPair = Score.measures(item.first, item.first.rows[0]).slice(0, 2);
    }
    if (previewPair && previewPair.length) {
      const miniRow = {
        key: previewPair[0].key,
        meter: previewPair[0].num + "/" + previewPair[0].den,
        notes: previewPair.flatMap((m, j) => m.items.map(({ n }, i) => ({ ...n, cut: j > 0 && i === 0 }))),
      };
      try {
        ABCJS.renderAbc(svgBox, Score.abc(previewPage, miniRow), {
          responsive: "resize",
          paddingtop: 2,
          paddingbottom: 2,
          paddingleft: 2,
          paddingright: 2,
          staffwidth: 310,
          foregroundColor: "#1b3354",
          selectTypes: false,
        });
      } catch {}
    }

    const badges = document.createElement("div");
    badges.className = "card-cover-badges";
    const srcTag = document.createElement("span");
    srcTag.className = "cover-tag";
    srcTag.textContent =
      item.first.personal
        ? "个人曲库"
        : item.first.omrEngine === "video_sheet+homr"
          ? "视频识谱"
          : item.first.omrEngine === "violin-amt"
            ? "听音草稿"
            : item.first.omrEngine === "homr"
              ? "AI 识谱"
              : "电子谱";
    badges.append(srcTag);
    if (item.best != null) {
      const scTag = document.createElement("span");
      scTag.className = "cover-tag score-hi";
      scTag.textContent = `最高 ${item.best} 分`;
      badges.append(scTag);
    }
    cover.append(badges);

    // Card body
    const body = document.createElement("div");
    body.className = "card-body";
    const tRow = document.createElement("div");
    tRow.className = "card-title-row";
    const h3 = document.createElement("h3");
    h3.textContent = item.piece;
    const starBtn = document.createElement("button");
    starBtn.className = "star-btn" + (item.starred ? " on" : "");
    starBtn.textContent = item.starred ? "★" : "☆";
    starBtn.title = "星标收藏";
    starBtn.onclick = (e) => {
      e.stopPropagation();
      libMeta.starred[item.piece] = !item.starred;
      saveMeta();
      renderLibraryView();
    };
    tRow.append(h3, starBtn);

    const metaRow = document.createElement("div");
    metaRow.className = "card-meta-row";
    const keyName = Score.KEYS[(item.first.key ?? 0) + 7] || "C";
    metaRow.textContent = `${keyName} 调 · ${item.first.meter || "4/4"} · ${item.totalBars} 小节 · ${item.list.length} 页${item.lastDay ? " · 上次 " + item.lastDay : ""}`;

    const footRow = document.createElement("div");
    footRow.className = "card-foot-row";
    const fSel = document.createElement("select");
    fSel.className = "card-folder-select";
    fSel.title = "归属文件夹";
    for (const f of libMeta.folders) fSel.add(new Option("📁 " + f, f));
    fSel.value = libMeta.folders.includes(item.folder) ? item.folder : libMeta.folders[0];
    fSel.onclick = (e) => e.stopPropagation();
    fSel.onchange = (e) => {
      e.stopPropagation();
      libMeta.pieceFolder[item.piece] = fSel.value;
      saveMeta();
      renderLibraryView();
      toast(`已将「${item.piece}」移入「${fSel.value}」`);
    };

    const actionWrap = document.createElement("div");
    actionWrap.className = "btn-group";
    if (!item.first.builtin) {
      const rmBtn = document.createElement("button");
      rmBtn.className = "btn xs ghost";
      rmBtn.textContent = "删除";
      rmBtn.onclick = (e) => {
        e.stopPropagation();
        if (!confirm(`确定从曲库移除「${item.piece}」？`)) return;
        for (const pg of item.list) {
          window.removeAudio?.(pg);
          save(pg, true);
          const idx = pages.indexOf(pg);
          if (idx >= 0) pages.splice(idx, 1);
        }
        if (page && page.piece === item.piece) page = null;
        renderLibraryView();
      };
      actionWrap.append(rmBtn);
    }
    const openBtn = document.createElement("button");
    openBtn.className = "btn xs primary";
    openBtn.textContent = "打开 →";
    openBtn.onclick = (e) => {
      e.stopPropagation();
      openPiece(item.first);
    };
    actionWrap.append(openBtn);
    footRow.append(fSel, actionWrap);

    body.append(tRow, metaRow, footRow);
    card.append(cover, body);
    grid.append(card);
  }
}

$("libSearch")?.addEventListener("input", renderLibraryView);
$("newFolderBtn").onclick = () => {
  $("newFolderName").value = "";
  $("folderModal").showModal();
  $("newFolderName").focus();
};
$("cancelFolderBtn").onclick = () => $("folderModal").close();
$("folderForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("newFolderName").value.trim();
  if (!name) return;
  if (!libMeta.folders.includes(name)) {
    libMeta.folders.push(name);
    saveMeta();
  }
  activeFolder = name;
  $("folderModal").close();
  renderLibraryView();
  toast(`已创建文件夹「${name}」`);
};

// ==================== Open Piece into Unified Sheet Workspace ====================
function openPiece(p, mode = "practice") {
  if (!p) return;
  page = p;
  undoStack.length = 0;
  redoStack.length = 0;
  editTarget = { pageRef: p, rowIdx: 0, noteIdx: 0 };
  setSheetMode(mode, false);
  switchView("sheet");
  window.PracticeStudio?.onPageChanged?.();
}
window.openPiece = openPiece;

function setSheetMode(mode, rerender = true) {
  if (mode === "edit" && window.PracticeStudio?.isRecording?.()) {
    toast("请先结束当前录音再编辑谱面");
    return;
  }
  sheetMode = mode;
  $("modePracticeBtn").classList.toggle("active", mode === "practice");
  $("modeEditBtn").classList.toggle("active", mode === "edit");
  $("practiceToolbar").hidden = mode !== "practice";
  $("editToolbar").hidden = mode !== "edit";
  if (mode === "edit") {
    window.PracticeStudio?.stopActiveAudio?.();
    if (!editTarget.pageRef || editTarget.pageRef.piece !== page?.piece) {
      editTarget = { pageRef: page, rowIdx: 0, noteIdx: 0 };
    }
    syncEditControls();
  }
  if (rerender) window.PracticeStudio?.refresh?.();
}
window.getSheetMode = () => sheetMode;
window.getEditTarget = () => editTarget;
window.isInlineOrigEnabled = () => showInlineOrig;

$("modePracticeBtn").onclick = () => setSheetMode("practice");
$("modeEditBtn").onclick = () => setSheetMode("edit");

// ==================== In-Place Sibelius-Style Editor Engine ====================
function activeEditPage() {
  return editTarget.pageRef || page;
}
function activeEditRow() {
  const pg = activeEditPage();
  return pg?.rows?.[editTarget.rowIdx] || pg?.rows?.[0];
}
function activeEditNote() {
  const r = activeEditRow();
  return r?.notes?.[editTarget.noteIdx] || null;
}

function pushUndo() {
  const pg = activeEditPage();
  if (!pg) return;
  undoStack.push({
    pageId: pg.id,
    rows: structuredClone(pg.rows),
    key: pg.key,
    meter: pg.meter,
    rowIdx: editTarget.rowIdx,
    noteIdx: editTarget.noteIdx,
  });
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
}

function applyEdit(mutator) {
  const pg = activeEditPage();
  const r = activeEditRow();
  if (!pg || !r) return;
  pushUndo();
  r.done = false;
  mutator(activeEditNote(), r, pg);
  save(pg);
  window.PracticeStudio?.refreshPreserveScroll?.();
  syncEditControls();
}

function selectEditNote(pg, rIdx, nIdx, previewSound = true) {
  const r = pg?.rows?.[rIdx];
  if (!r || !r.notes.length) return;
  const clamped = Math.max(0, Math.min(r.notes.length - 1, nIdx));
  editTarget = { pageRef: pg, rowIdx: rIdx, noteIdx: clamped };
  page = pg;
  syncEditControls();
  window.PracticeStudio?.highlightEditSelection?.();
  if (previewSound) {
    const n = r.notes[clamped];
    if (n && !n.rest) {
      const ms = Score.measures(pg, r);
      const flat = ms.flatMap((m) => m.items);
      const alt = flat[clamped]?.alt ?? 0;
      const { letter, oct } = Score.pitch(n.step);
      const midi = 12 * (oct + 1) + [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(letter)] + alt;
      window.PracticeStudio?.playNotePreview?.(midi);
    }
  }
}
window.selectEditNote = selectEditNote;

function moveEditCursor(delta) {
  const list = piecePages();
  const pg = activeEditPage();
  if (!pg) return;
  let rIdx = editTarget.rowIdx;
  let nIdx = editTarget.noteIdx + delta;
  let r = pg.rows[rIdx];
  if (nIdx >= r.notes.length) {
    if (rIdx + 1 < pg.rows.length) {
      selectEditNote(pg, rIdx + 1, 0);
    } else {
      const pIdx = list.indexOf(pg);
      if (pIdx + 1 < list.length) selectEditNote(list[pIdx + 1], 0, 0);
    }
    return;
  }
  if (nIdx < 0) {
    if (rIdx - 1 >= 0) {
      selectEditNote(pg, rIdx - 1, pg.rows[rIdx - 1].notes.length - 1);
    } else {
      const pIdx = list.indexOf(pg);
      if (pIdx - 1 >= 0) {
        const prevPg = list[pIdx - 1];
        const lastR = prevPg.rows.length - 1;
        selectEditNote(prevPg, lastR, prevPg.rows[lastR].notes.length - 1);
      }
    }
    return;
  }
  selectEditNote(pg, rIdx, nIdx);
}

function syncEditControls() {
  const pg = activeEditPage();
  const r = activeEditRow();
  const n = activeEditNote();
  $("edUndo").disabled = !undoStack.length;
  $("edRedo").disabled = !redoStack.length;
  const hasAnyOrig = piecePages().some((p) => !p.digital && p.src);
  $("edShowOrigBtn").hidden = !hasAnyOrig;
  $("edShowOrigBtn").textContent = showInlineOrig ? "🖼 逐行原谱：开" : "🖼 逐行原谱：关";
  $("edShowOrigBtn").classList.toggle("active", showInlineOrig);
  if (!pg || !r) return;

  $("edKey").value = r.key ?? pg.key ?? 0;
  $("edMeter").value = r.meter || pg.meter || "4/4";

  for (const id of ["edDown", "edUp", "edOctDown", "edOctUp", "edAcc", "edLength", "edDot", "edTuple", "edRest", "edTie", "edBar", "edDelete"]) {
    $(id).disabled = !n;
  }
  if (!n) {
    $("editNotePill").textContent = "点选音符";
    return;
  }

  const ms = Score.measures(pg, r);
  const flat = ms.flatMap((m) => m.items);
  const alt = flat[editTarget.noteIdx]?.alt ?? 0;
  const { letter, oct } = Score.pitch(n.step);
  const midiKey = 12 * (oct + 1) + [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(letter)] + alt;
  $("editNotePill").textContent = n.rest
    ? "休止符"
    : `${letter}${["♭", "", "♯"][alt + 1]}${oct} · ${Practice.solfegeName(midiKey)}`;
  $("edLength").options[0].disabled = !n.rest || $("edMeter").value !== "5/4";
  $("edLength").value = n.len;
  $("edAcc").value = n.acc ?? "";
  $("edTuple").value = n.tuple || 0;
  $("edDot").classList.toggle("active", [4.5, 9, 18, 36].includes(n.len));
  $("edRest").classList.toggle("active", !!n.rest);
  $("edTie").classList.toggle("active", !!n.tie);
  $("edBar").classList.toggle("active", !!n.cut);
  for (const id of ["edAcc", "edUp", "edDown", "edOctUp", "edOctDown", "edTie"]) $(id).disabled = !!n.rest;
  $("edBar").disabled = editTarget.noteIdx === 0;
}

// Sibelius helper: toggle dot cleanly
function toggleDotOnNote(n) {
  if (!n) return;
  const dottedMap = { 3: 4.5, 6: 9, 12: 18, 24: 36, 4.5: 3, 9: 6, 18: 12, 36: 24 };
  if (dottedMap[n.len]) n.len = dottedMap[n.len];
}

// Sibelius helper: set pitch directly by letter A-G (nearest octave to current note)
function setLetterNearestOctave(n, letter) {
  if (!n) return;
  n.rest = false;
  const targetIdx = "CDEFGAB".indexOf(letter);
  const curV = n.step + 30;
  let bestStep = n.step;
  let bestDist = Infinity;
  for (let oct = 3; oct <= 7; oct++) {
    const candV = oct * 7 + targetIdx;
    const step = candV - 30;
    if (step < -10 || step > 24) continue;
    const dist = Math.abs(candV - curV);
    if (dist < bestDist) {
      bestDist = dist;
      bestStep = step;
    }
  }
  n.step = bestStep;
}

// Wire edit buttons
$("edUp").onclick = () => applyEdit((n) => n && !n.rest && (n.step = Math.min(24, n.step + 1)));
$("edDown").onclick = () => applyEdit((n) => n && !n.rest && (n.step = Math.max(-10, n.step - 1)));
$("edOctUp").onclick = () => applyEdit((n) => n && !n.rest && (n.step = Math.min(24, n.step + 7)));
$("edOctDown").onclick = () => applyEdit((n) => n && !n.rest && (n.step = Math.max(-10, n.step - 7)));
$("edAcc").onchange = (e) => applyEdit((n) => n && (n.acc = e.target.value === "" ? null : +e.target.value));
$("edLength").onchange = (e) => applyEdit((n) => n && (n.len = +e.target.value));
$("edDot").onclick = () => applyEdit((n) => toggleDotOnNote(n));
$("edTuple").onchange = (e) => applyEdit((n) => n && (n.tuple = +e.target.value));
$("edRest").onclick = () =>
  applyEdit((n) => {
    if (!n) return;
    n.rest = !n.rest;
    n.tie = false;
    if (!n.rest && n.len === 60) n.len = 12;
  });
$("edTie").onclick = () => applyEdit((n) => n && (n.tie = !n.tie));
$("edBar").onclick = () => applyEdit((n) => n && editTarget.noteIdx > 0 && (n.cut = !n.cut));
$("edInsertAfter").onclick = () =>
  applyEdit((n, r) => {
    const copy = n ? { step: n.step, len: n.len === 60 ? 12 : n.len, rest: false, tuple: 0, tie: false } : { step: 4, len: 12 };
    const pos = n ? editTarget.noteIdx + 1 : 0;
    r.notes.splice(pos, 0, copy);
    editTarget.noteIdx = pos;
  });
$("edDelete").onclick = () =>
  applyEdit((n, r) => {
    if (!n) return;
    if (n.cut && r.notes[editTarget.noteIdx + 1]) r.notes[editTarget.noteIdx + 1].cut = true;
    r.notes.splice(editTarget.noteIdx, 1);
    if (r.notes.length) r.notes[0].cut = false;
    editTarget.noteIdx = Math.max(0, Math.min(editTarget.noteIdx, r.notes.length - 1));
  });
$("edKey").onchange = (e) => applyEdit((_, r) => (r.key = +e.target.value));
$("edMeter").onchange = (e) => applyEdit((_, r) => (r.meter = e.target.value));
$("edApplyPage").onclick = () =>
  applyEdit((_, __, pg) => {
    pg.key = +$("edKey").value;
    pg.meter = $("edMeter").value;
    for (const r of pg.rows) {
      delete r.key;
      delete r.meter;
    }
  });

function runUndo() {
  const s = undoStack.pop();
  if (!s) return;
  const pg = pages.find((p) => p.id === s.pageId) || activeEditPage();
  if (!pg) return;
  redoStack.push({
    pageId: pg.id,
    rows: structuredClone(pg.rows),
    key: pg.key,
    meter: pg.meter,
    rowIdx: editTarget.rowIdx,
    noteIdx: editTarget.noteIdx,
  });
  Object.assign(pg, { rows: s.rows, key: s.key, meter: s.meter });
  editTarget = { pageRef: pg, rowIdx: s.rowIdx, noteIdx: s.noteIdx };
  save(pg);
  window.PracticeStudio?.refreshPreserveScroll?.();
  syncEditControls();
}

function runRedo() {
  const s = redoStack.pop();
  if (!s) return;
  const pg = pages.find((p) => p.id === s.pageId) || activeEditPage();
  if (!pg) return;
  undoStack.push({
    pageId: pg.id,
    rows: structuredClone(pg.rows),
    key: pg.key,
    meter: pg.meter,
    rowIdx: editTarget.rowIdx,
    noteIdx: editTarget.noteIdx,
  });
  Object.assign(pg, { rows: s.rows, key: s.key, meter: s.meter });
  editTarget = { pageRef: pg, rowIdx: s.rowIdx, noteIdx: s.noteIdx };
  save(pg);
  window.PracticeStudio?.refreshPreserveScroll?.();
  syncEditControls();
}
$("edUndo").onclick = runUndo;
$("edRedo").onclick = runRedo;

$("edShortcutHelpBtn").onclick = () => $("shortcutModal").showModal();
$("closeShortcutModal").onclick = () => $("shortcutModal").close();

// Sibelius-style Keyboard Shortcuts when in Edit Mode!
document.addEventListener("keydown", (e) => {
  if (activeView !== "sheet" || sheetMode !== "edit" || document.querySelector("dialog[open]") || e.target.matches("input,select,textarea"))
    return;
  const k = e.key;
  if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) runRedo();
    else runUndo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  // Navigation
  if (k === "ArrowLeft") { e.preventDefault(); moveEditCursor(-1); return; }
  if (k === "ArrowRight") { e.preventDefault(); moveEditCursor(1); return; }
  if (k === "ArrowUp") {
    e.preventDefault();
    if (e.shiftKey) $("edOctUp").click();
    else $("edUp").click();
    return;
  }
  if (k === "ArrowDown") {
    e.preventDefault();
    if (e.shiftKey) $("edOctDown").click();
    else $("edDown").click();
    return;
  }
  if (k === "Delete" || k === "Backspace") { e.preventDefault(); $("edDelete").click(); return; }

  // Sibelius A-G direct pitch input!
  const upper = k.toUpperCase();
  if (upper.length === 1 && "ABCDEFG".includes(upper)) {
    e.preventDefault();
    applyEdit((n) => setLetterNearestOctave(n, upper));
    selectEditNote(activeEditPage(), editTarget.rowIdx, editTarget.noteIdx, true);
    return;
  }

  // Sibelius Keypad numeric durations (1=32nd, 2=16th, 3=8th, 4=quarter, 5=half, 6=whole)
  const durMap = { 1: 1.5, 2: 3, 3: 6, 4: 12, 5: 24, 6: 48 };
  if (durMap[k]) {
    e.preventDefault();
    applyEdit((n) => n && (n.len = durMap[k]));
    return;
  }
  if (k === ".") { e.preventDefault(); $("edDot").click(); return; }

  // Accidentals: 7/# sharp, 8 flat, 9/n natural, 0 key default
  if (k === "7" || k === "#") { e.preventDefault(); applyEdit((n) => n && !n.rest && (n.acc = 1)); return; }
  if (k === "8") { e.preventDefault(); applyEdit((n) => n && !n.rest && (n.acc = -1)); return; }
  if (k === "9" || k.toLowerCase() === "n") { e.preventDefault(); applyEdit((n) => n && !n.rest && (n.acc = 0)); return; }
  if (k === "0") { e.preventDefault(); applyEdit((n) => n && !n.rest && (n.acc = null)); return; }

  // Structural toggles
  if (k.toLowerCase() === "r") { e.preventDefault(); $("edRest").click(); return; }
  if (k.toLowerCase() === "t" || k === "Enter") { e.preventDefault(); $("edTie").click(); return; }
  if (k.toLowerCase() === "b" || k === "|") { e.preventDefault(); $("edBar").click(); return; }
  if (k.toLowerCase() === "i" || k === " ") { e.preventDefault(); $("edInsertAfter").click(); return; }
});

// Unified per-row original score crop box (supports both homr auto-detected `r.crop` and offline/personal `r.fit`)
function sourceBox(p, r) {
  if (r.crop && r.crop.w > 0 && r.crop.h > 0) return r.crop;
  const x = Math.max(0, r.l - r.g);
  const right = Math.min(p.w, r.r + r.g);
  const y = Math.max(0, Math.min(...r.fit.map((a) => a[0])) - 9.7 * r.g);
  const bottom = Math.min(p.h, Math.max(...r.fit.map((a) => a[0])) + 6.1 * r.g);
  return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
}
window.sourceBox = sourceBox;

$("edShowOrigBtn").onclick = () => {
  showInlineOrig = !showInlineOrig;
  localStorage.setItem("xy.editOrig", showInlineOrig ? "1" : "0");
  syncEditControls();
  window.PracticeStudio?.refreshPreserveScroll?.();
};

// Handle click on any inline original score strip in Edit Mode (jump to nearest note or insert missing note)
window.handleInlineOrigClick = function (pg, rIdx, box, normX, normY, isAddSpot) {
  const r = pg?.rows?.[rIdx];
  if (!r) return;
  const x = box.x + normX * box.w;
  const y = box.y + normY * box.h;
  const hasCoords = r.notes.some((n) => n.x != null && n.y != null);

  if (!isAddSpot) {
    let idx = 0;
    if (hasCoords) {
      let bestD = Infinity;
      r.notes.forEach((n, i) => {
        if (n.x == null || n.y == null) return;
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < bestD) { bestD = d; idx = i; }
      });
    } else if (r.notes.length) {
      // Proportional horizontal estimate past clef/key signature (~9% left margin)
      const frac = Math.max(0, Math.min(1, (normX - 0.09) / 0.89));
      idx = Math.min(r.notes.length - 1, Math.round(frac * (r.notes.length - 1)));
    }
    selectEditNote(pg, rIdx, idx, true);
    return;
  }

  // Insert a note at clicked position
  editTarget = { pageRef: pg, rowIdx: rIdx, noteIdx: Math.min(editTarget.noteIdx, Math.max(0, r.notes.length - 1)) };
  page = pg;
  if (r.fit && r.fit.length >= 13 && r.dx) {
    const t = (x - r.mid) / r.dx + 6;
    const i = Math.max(0, Math.min(11, Math.floor(t)));
    const u = t - i;
    const [cy, g] = r.fit[i].map((v, k) => v * (1 - u) + r.fit[i + 1][k] * u);
    const step = Math.max(-10, Math.min(24, Math.round(4 - (2 * (y - cy)) / g)));
    applyEdit((cur, row) => {
      const n = { step, len: cur?.len === 60 ? 12 : cur?.len || 12, x, y };
      row.notes.push(n);
      row.notes.sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
      editTarget.noteIdx = row.notes.indexOf(n);
    });
  } else {
    const frac = Math.max(0, Math.min(1, (normX - 0.09) / 0.89));
    const pos = Math.min(r.notes.length, Math.round(frac * r.notes.length));
    const refNote = r.notes[Math.max(0, pos - 1)] || r.notes[0];
    applyEdit((_, row) => {
      const n = { step: refNote?.step ?? 4, len: refNote?.len && refNote.len !== 60 ? refNote.len : 12, rest: false, tuple: 0, tie: false };
      row.notes.splice(pos, 0, n);
      editTarget.noteIdx = pos;
    });
  }
  toast("已插入新音符，可按 A–G / 1–6 微调", 2200);
};

// ==================== Export MusicXML ====================
$("export").onclick = () => {
  if (!page) return;
  const list = piecePages();
  const totalBars = list.reduce((s, p) => s + p.rows.reduce((t, r) => t + Score.measures(p, r).length, 0), 0);
  $("progress").textContent = `《${page.piece}》共 ${list.length} 页 · ${totalBars} 小节`;
  $("download").showModal();
};
$("cancel").onclick = () => $("download").close();

function downloadXML(list, label) {
  const xml = Score.musicXML(list);
  const filename = `${page.piece}-${label}.musicxml`;
  const native = window.webkit?.messageHandlers?.saveScore;
  if (native) {
    native.postMessage({ name: filename, xml });
    $("download").close();
    return;
  }
  const a = document.createElement("a");
  a.download = filename;
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  $("download").close();
}
$("pageXML").onclick = () => downloadXML([{ ...page, firstBar: pageStart(page) }], "第" + (piecePages().indexOf(page) + 1) + "页");
$("pieceXML").onclick = () => downloadXML(piecePages(), "全曲");

// ==================== Native macOS homr Bridge & File Import ====================
window.__onNativeOmrResult = function (id, ok, payload) {
  const entry = pendingOmrCalls.get(id);
  if (!entry) return;
  pendingOmrCalls.delete(id);
  if (ok) entry.resolve(payload);
  else entry.reject(new Error(payload || "OMR 识别失败"));
};

window.__onNativeOmrStatus = function (info) {
  aiOmrAvailable = !!info?.ok;
  updateOmrBadge();
  if (info?.serverUrl !== undefined) {
    omrServerUrl = info.serverUrl || null;
    updateLanModal();
  }
};

function updateOmrBadge() {
  const badge = $("omrStatusBadge");
  if (!badge) return;
  badge.textContent = aiOmrAvailable ? "homr 就绪" : "离线内置";
  badge.classList.toggle("ready", aiOmrAvailable);
}

function updateLanModal() {
  const box = $("lanStatusBox");
  const btn = $("lanToggleBtn");
  if (!box || !btn) return;
  if (omrServerUrl) {
    box.innerHTML = `<strong>✅ 服务运行中</strong><br>手机端「设置 → AI 识谱地址」填写：<br><strong style="color:#2563eb;font-size:15px">${omrServerUrl}</strong>`;
    btn.textContent = "停止服务";
    btn.className = "btn danger";
  } else {
    box.textContent = "服务状态：未启动（免安装浏览器版可在终端运行 python3 desktop/omr_bridge.py --serve）";
    btn.textContent = "启动局域网服务";
    btn.className = "btn primary";
  }
}

$("lanBridgeBtn").onclick = () => {
  updateLanModal();
  $("lanModal").showModal();
};
$("lanCloseBtn").onclick = () => $("lanModal").close();
$("lanToggleBtn").onclick = () => {
  const native = window.webkit?.messageHandlers?.omrServer;
  if (native) native.postMessage({ action: omrServerUrl ? "stop" : "start" });
  else toast("浏览器版请在终端执行：python3 desktop/omr_bridge.py --serve", 5000);
};

async function probeOmrBackend() {
  if (window.webkit?.messageHandlers?.omrCheck) {
    window.webkit.messageHandlers.omrCheck.postMessage({});
    return;
  }
  try {
    const resp = await fetch("http://127.0.0.1:8766/api/omr/health", { signal: AbortSignal.timeout(1200) });
    if (resp.ok) {
      const data = await resp.json();
      aiOmrAvailable = !!data.available;
      if (data.lan_ip) omrServerUrl = `http://${data.lan_ip}:8766`;
    }
  } catch {
    aiOmrAvailable = false;
  }
  updateOmrBadge();
}

function readURL(file) {
  return new Promise((resolve, reject) => {
    const f = new FileReader();
    f.onload = () => resolve(f.result);
    f.onerror = () => reject(f.error);
    f.readAsDataURL(file);
  });
}

async function recognizeWithHomr(filesList, title) {
  const payloadFiles = [];
  for (const f of filesList) {
    const dataUrl = await readURL(f);
    payloadFiles.push({ name: f.name, data: dataUrl.split(",")[1] || "" });
  }
  if (window.webkit?.messageHandlers?.omrRecognize) {
    const id = omrCallSeq++;
    const rawPayload = await new Promise((resolve, reject) => {
      pendingOmrCalls.set(id, { resolve, reject });
      window.webkit.messageHandlers.omrRecognize.postMessage({ id, title, files: payloadFiles });
    });
    if (typeof rawPayload === "string" && rawPayload.trim().startsWith("{")) {
      const parsed = JSON.parse(rawPayload);
      if (!parsed.musicxml) throw new Error(parsed.error || "AI 识谱失败");
      return { musicxml: parsed.musicxml, pages: parsed.pages || [] };
    }
    return { musicxml: String(rawPayload || ""), pages: [] };
  }
  const resp = await fetch("http://127.0.0.1:8766/api/omr/recognize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, files: payloadFiles, includePages: true }),
  });
  const json = await resp.json();
  if (!resp.ok || !json.ok || !json.musicxml) throw new Error(json.error || "AI 识谱失败");
  return { musicxml: json.musicxml, pages: json.pages || [] };
}

async function importImageOffline(file) {
  if (file.size > 25 * 1024 * 1024) return null;
  try {
    const id = [file.name, file.size, file.lastModified].join("#");
    const prev = pages.find((p) => p.id === id);
    if (prev) return prev;
    toast("离线识别中：" + file.name);
    const src = await readURL(file);
    const img = new Image();
    img.src = src;
    await img.decode();
    const factor = Math.min(1, 2200 / img.width, 3200 / img.height);
    const canvas = document.createElement("canvas");
    const w = (canvas.width = Math.round(img.width * factor));
    const h = (canvas.height = Math.round(img.height * factor));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const name = file.name;
    const base = name.replace(/\.[^.]+$/, "");
    const piece = base.replace(/[-_ ]*\d+$/, "") || base;
    const prior = pages.find((p) => p.piece === piece);
    const key = prior?.key ?? 0;
    const meter = prior?.meter ?? "4/4";
    const rows = scanScore(ctx.getImageData(0, 0, w, h).data, w, h, { key, first: !prior }).map(Score.initRow);
    if (!rows.length) return null;
    const p = { id, name, piece, src, w, h, rows, key, meter, omrEngine: "offline" };
    pages.push(p);
    save(p);
    return p;
  } catch {
    return null;
  }
}

async function importFiles(files) {
  const sorted = Array.from(files).sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }));
  let first = null;
  let fail = 0;

  const xmlFiles = sorted.filter((f) => /\.(musicxml|xml)$/i.test(f.name));
  const pdfFiles = sorted.filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  const imgFiles = sorted.filter((f) => /^image\/(jpeg|png|webp)$/i.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name));
  const mediaFiles = sorted.filter(
    (f) => /^(video|audio)\//i.test(f.type) || /\.(mp4|mov|mkv|webm|mp3|m4a|wav|flac)$/i.test(f.name)
  );
  if (mediaFiles.length && !xmlFiles.length && !pdfFiles.length && !imgFiles.length) {
    openMediaModal(mediaFiles[0]);
    return;
  }

  for (const file of xmlFiles) {
    try {
      if (file.size > 4_000_000) throw Error("文件过大");
      const item = Score.parseMusicXML(await file.text(), {
        id: "xml-" + file.name + file.size + file.lastModified,
        name: file.name,
        omrEngine: "musicxml",
      });
      const prior = pages.find((p) => p.id === item.id);
      if (!prior) { pages.push(item); save(item); }
      first ??= prior || item;
    } catch { fail++; }
  }

  const wantAi = $("useAiOmr")?.checked && aiOmrAvailable;
  for (const pdf of pdfFiles) {
    if (!wantAi) { toast("PDF 导入请启用 AI 识谱（Mac 应用自动就绪）", 4200); fail++; continue; }
    try {
      const title = pdf.name.replace(/\.pdf$/i, "");
      toast(`正在用 homr AI 识别 PDF：${title}（约 7–12 秒）…`, 18000);
      const bundle = await recognizeWithHomr([pdf], title);
      const imported = Score.parseMusicXMLPages(bundle.musicxml, {
        id: "homr-pdf-" + pdf.name + "-" + Date.now(),
        name: pdf.name,
        omrEngine: "homr",
        sourcePages: bundle.pages,
      });
      for (const item of imported) { pages.push(item); save(item); first ??= item; }
    } catch (e) { toast("PDF 识别失败：" + e.message, 4200); fail++; }
  }

  if (imgFiles.length) {
    if (wantAi) {
      const groups = new Map();
      for (const f of imgFiles) {
        const base = f.name.replace(/\.[^.]+$/, "");
        const piece = base.replace(/[-_ ]*\d+$/, "") || base;
        if (!groups.has(piece)) groups.set(piece, []);
        groups.get(piece).push(f);
      }
      for (const [piece, list] of groups.entries()) {
        try {
          toast(`正在用 homr AI 识谱：${piece}（${list.length} 页）…`, 25000);
          const bundle = await recognizeWithHomr(list, piece);
          const imported = Score.parseMusicXMLPages(bundle.musicxml, {
            id: "homr-img-" + piece + "-" + Date.now(),
            name: list[0].name,
            omrEngine: "homr",
            sourcePages: bundle.pages,
          });
          for (const item of imported) { pages.push(item); save(item); first ??= item; }
        } catch {
          for (const f of list) {
            const p = await importImageOffline(f);
            if (p) first ??= p; else fail++;
          }
        }
      }
    } else {
      for (const f of imgFiles) {
        const p = await importImageOffline(f);
        if (p) first ??= p; else fail++;
      }
    }
  }

  if (first) {
    if (activeFolder !== "__all__" && activeFolder !== "__star__") {
      libMeta.pieceFolder[first.piece] = activeFolder;
      saveMeta();
    }
    renderLibraryView();
    openPiece(first, "practice");
    const badBars = piecePages(first.piece).reduce(
      (sum, pg) => sum + pg.rows.reduce((s, r) => s + Score.measures(pg, r).filter((m) => !m.ok).length, 0),
      0
    );
    toast(
      badBars
        ? `已识别「${first.piece}」（有 ${badBars} 个小节拍数待校对，点「编辑谱面」可逐行对照原谱秒修）`
        : `已识别并收藏「${first.piece}」，全部小节拍数准确！`,
      4800
    );
  } else if (fail) {
    toast(`有 ${fail} 份文件未能识别，请确认格式或开启 AI 识谱`);
  }
}
window.importFiles = importFiles;

// ==================== 2.2 链接 / 视音频双模扒谱 (视频贴谱 + 小提琴听音扒谱) ====================
const pendingMediaCalls = new Map();
let mediaCallSeq = 1;
let selectedMediaFile = null;
let mediaBusy = false;

window.__onNativeMediaResult = function (id, ok, payload) {
  const entry = pendingMediaCalls.get(id);
  if (!entry) return;
  pendingMediaCalls.delete(id);
  if (ok) entry.resolve(payload);
  else entry.reject(new Error(payload || "视音频扒谱失败"));
};

function setMediaFile(file) {
  selectedMediaFile = file || null;
  if ($("mediaFileName")) {
    $("mediaFileName").textContent = file
      ? `已选：${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`
      : "未选择本地文件";
  }
  if ($("mediaClearFileBtn")) $("mediaClearFileBtn").hidden = !file;
}

function openMediaModal(prefillFile = null) {
  if ($("mediaProgressBox")) {
    $("mediaProgressBox").hidden = true;
    $("mediaProgressBox").classList.remove("err");
  }
  if (prefillFile) setMediaFile(prefillFile);
  $("mediaImportModal")?.showModal();
  if (!prefillFile) $("mediaUrlInput")?.focus();
}

$("openMediaModalBtn")?.addEventListener("click", () => openMediaModal());
$("cancelMediaBtn")?.addEventListener("click", () => {
  if (!mediaBusy) $("mediaImportModal")?.close();
});
$("mediaPickFileBtn")?.addEventListener("click", () => $("mediaFileInput")?.click());
$("mediaClearFileBtn")?.addEventListener("click", () => setMediaFile(null));
$("mediaFileInput")?.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) setMediaFile(f);
  e.target.value = "";
});

$("mediaModeGroup")?.addEventListener("change", () => {
  document.querySelectorAll("#mediaModeGroup .mode-option").forEach((lbl) => {
    lbl.classList.toggle("active", !!lbl.querySelector("input:checked"));
  });
});

async function runMediaTranscribe({ url, file, mode, meter, bpm, title }) {
  let fileObj = null;
  if (file) {
    if (file.size > 120 * 1024 * 1024) throw new Error("本地视频/音频不能超过 120 MB");
    const dataUrl = await readURL(file);
    fileObj = { name: file.name, data: dataUrl.split(",")[1] || "" };
  }
  if (window.webkit?.messageHandlers?.mediaTranscribe) {
    const id = mediaCallSeq++;
    const raw = await new Promise((resolve, reject) => {
      pendingMediaCalls.set(id, { resolve, reject });
      window.webkit.messageHandlers.mediaTranscribe.postMessage({
        id,
        url: url || "",
        file: fileObj,
        mode,
        meter,
        bpm: Number(bpm) || 0,
        title: title || "",
      });
    });
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed?.ok || !parsed.musicxml) throw new Error(parsed?.error || "扒谱失败");
    return parsed;
  }
  const resp = await fetch("http://127.0.0.1:8766/api/media/transcribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: url || "",
      file: fileObj,
      mode,
      meter,
      bpm: Number(bpm) || 0,
      title: title || "",
      includeAudio: true,
      includePages: true,
    }),
  });
  const json = await resp.json();
  if (!resp.ok || !json.ok || !json.musicxml) throw new Error(json.error || "扒谱服务返回错误");
  return json;
}

$("mediaImportForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (mediaBusy) return;
  const url = ($("mediaUrlInput")?.value || "").trim();
  const file = selectedMediaFile;
  if (!url && !file) {
    toast("请先粘贴分享链接或选择一个本地视频/音频文件");
    return;
  }
  const mode = document.querySelector('#mediaModeGroup input[name="mediaMode"]:checked')?.value || "auto";
  const meter = $("mediaMeterSelect")?.value || "4/4";
  const bpm = Number($("mediaBpmInput")?.value || 0);
  const title = ($("mediaTitleInput")?.value || "").trim();

  const box = $("mediaProgressBox");
  const startBtn = $("startMediaBtn");
  mediaBusy = true;
  startBtn.disabled = true;
  $("cancelMediaBtn").disabled = true;
  box.hidden = false;
  box.classList.remove("err");
  box.textContent =
    mode === "video_sheet"
      ? "⏳ 正在解析视频并自动抽取去重画面中的五线谱，随后由 homr AI 识谱（约 15–35 秒）…"
      : mode === "audio_only"
        ? "⏳ 正在提取音频并运行小提琴单声部听音扒谱（自动判调号与量化，约 10–25 秒）…"
        : "⏳ 正在解析链接/媒体，自动检测视频是否有贴谱并生成乐谱（约 12–35 秒）…";

  try {
    const bundle = await runMediaTranscribe({ url, file, mode, meter, bpm, title });
    const imported = Score.parseMusicXMLPages(bundle.musicxml, {
      id: "media-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      name: (bundle.title || title || "扒谱曲目") + ".musicxml",
      omrEngine: bundle.engine || "violin-amt",
      sourcePages: bundle.pages || [],
    });
    const first = imported[0];
    if (bundle.audioRef && first && window.saveRefAudio) {
      first.hasRefAudio = true;
      await window.saveRefAudio(first.id, bundle.audioRef).catch(() => {});
    }
    for (const item of imported) {
      pages.push(item);
      save(item);
    }
    if (activeFolder !== "__all__" && activeFolder !== "__star__") {
      libMeta.pieceFolder[first.piece] = activeFolder;
      saveMeta();
    }
    $("mediaImportModal").close();
    $("mediaUrlInput").value = "";
    $("mediaTitleInput").value = "";
    $("mediaBpmInput").value = "";
    setMediaFile(null);
    renderLibraryView();
    openPiece(first, bundle.modeUsed === "audio_only" ? "edit" : "practice");
    toast(bundle.summary || `已导入「${first.piece}」`, 5600);
  } catch (err) {
    box.classList.add("err");
    box.textContent = "解析未完成：" + (err?.message || "请确认网络或电脑端 AI 服务已启动");
  } finally {
    mediaBusy = false;
    startBtn.disabled = false;
    $("cancelMediaBtn").disabled = false;
  }
});

$("choose").onclick = $("import").onclick = () => $("files").click();
$("files").onchange = (e) => {
  importFiles(Array.from(e.target.files));
  e.target.value = "";
};
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
});

async function start() {
  window.tunerApp = new window.TunerUI();
  window.scaleApp = new window.ScaleUI();
  probeOmrBackend();
  let records = [];
  try { records = await loadDB(); } catch { storageWarning(); }
  for (const p of window.localLibrary || []) {
    const rec = records.find((a) => a.id === p.id);
    pages.push(Object.assign(p, rec || {}, { builtin: true }));
  }
  pages.push(
    ...records
      .filter((a) => a.src || a.digital)
      .sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }))
  );
  // Start cleanly on the Library Folders homepage (NOT throwing a score in the user's face!)
  switchView("library");
}
start();
