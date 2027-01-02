/* Violin Trainer 3.0 — Stock-Radar Style Library Workspace, Real-Time Stream Progress,
 * Result Summary Report, In-Place Sibelius Editor, homr/Media AI Bridge & Cloud Sync.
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
let syncModeRegister = false;

// Folder & metadata persistence in localStorage
const DEFAULT_FOLDERS = ["正在排练", "独奏收藏", "练习曲"];
function loadMeta() {
  try {
    const raw = JSON.parse(localStorage.getItem("xy.libraryMeta") || "{}");
    return {
      folders: Array.isArray(raw.folders) && raw.folders.length ? raw.folders : DEFAULT_FOLDERS.slice(),
      pieceFolder: raw.pieceFolder || {},
      starred: raw.starred || {},
      pieceUpdatedAt: raw.pieceUpdatedAt || {},
      deleted: raw.deleted || {},
    };
  } catch {
    return { folders: DEFAULT_FOLDERS.slice(), pieceFolder: {}, starred: {}, pieceUpdatedAt: {}, deleted: {} };
  }
}
let libMeta = loadMeta();
let activeFolder = "__all__";

function saveMeta(triggerSync = true) {
  try {
    localStorage.setItem("xy.libraryMeta", JSON.stringify(libMeta));
  } catch {}
  if (triggerSync) window.scheduleCloudSync?.();
}

function stableSyncId(title) {
  let h = 2166136261;
  const s = String(title || "piece").trim();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return "xy_" + (h >>> 0).toString(36);
}

// ==================== 全局顶部实时任务进度条（彻底杜绝解析石沉大海） ====================
function showTaskProgress(pct, stage, detail = "") {
  const clamped = Math.max(2, Math.min(100, Math.round(Number(pct) || 0)));
  const bar = $("globalTaskBar");
  if (bar) {
    bar.hidden = false;
    if ($("gtbStage")) $("gtbStage").textContent = stage || "正在解析…";
    if ($("gtbDetail")) $("gtbDetail").textContent = detail || "";
    if ($("gtbPct")) $("gtbPct").textContent = clamped + "%";
    if ($("gtbFill")) $("gtbFill").style.width = clamped + "%";
  }
  const box = $("mediaProgressBox");
  if (box && !box.hidden && !box.classList.contains("err")) {
    if ($("mpbStage")) $("mpbStage").textContent = stage || "正在解析…";
    if ($("mpbPct")) $("mpbPct").textContent = clamped + "%";
    if ($("mpbFill")) $("mpbFill").style.width = clamped + "%";
    if ($("mpbDetail")) $("mpbDetail").textContent = detail || "";
  }
}

function hideTaskProgress() {
  const bar = $("globalTaskBar");
  if (bar) bar.hidden = true;
}

// ==================== 识别结果汇报弹窗 ====================
let lastSummaryPage = null;
function showResultSummary({ firstPage, engineLabel, subtitle, bpm = 0, advice = "" }) {
  if (!firstPage || !$("resultSummaryModal")) return;
  lastSummaryPage = firstPage;
  const list = piecePages(firstPage.piece);
  let barCount = 0;
  let noteCount = 0;
  let badBars = 0;
  for (const pg of list) {
    let prevTie = false;
    for (const r of pg.rows) {
      const ms = Score.measures(pg, r);
      barCount += ms.length;
      badBars += ms.filter((m) => !m.ok).length;
      for (const n of r.notes) {
        if (!n.rest && !prevTie) noteCount++;
        prevTie = !n.rest && !!n.tie;
      }
    }
  }
  const keyName = Score.KEYS[(firstPage.key ?? 0) + 7] || "C";
  const meter = firstPage.meter || "4/4";
  const isMajor = (firstPage.key ?? 0) >= 0 || true;

  $("resEngineBadge").textContent = engineLabel || "🎼 乐谱导入成功";
  $("resTitle").textContent = firstPage.piece;
  $("resSubtitle").textContent = subtitle || `已自动收藏到你的曲库（共 ${list.length} 页）`;
  $("resKey").textContent = `${keyName} 调`;
  $("resMeterBpm").textContent = bpm ? `${meter} · 约 ${bpm} BPM` : `${meter} · 标准拍`;
  $("resSize").textContent = `${barCount} 小节 · ${noteCount} 音`;
  $("resHealth").textContent = badBars === 0 ? "✓ 全部小节准确" : `⚠ ${badBars} 小节待微调`;
  $("resHealth").style.color = badBars === 0 ? "var(--jade)" : "var(--warn)";
  $("resAdvice").textContent =
    advice ||
    (badBars === 0
      ? "所有小节拍数完全吻合！你可以直接开始跟谱练琴，或点「逐行对照微调」核对细节。"
      : `检测到 ${badBars} 个小节拍数存在细微偏差，建议先点「去逐行对照微调」，对照上方原谱几秒钟即可修完。`);

  $("resultSummaryModal").showModal();
}

$("resGoEditBtn")?.addEventListener("click", () => {
  $("resultSummaryModal").close();
  if (lastSummaryPage) openPiece(lastSummaryPage, "edit");
});
$("resGoPracticeBtn")?.addEventListener("click", () => {
  $("resultSummaryModal").close();
  if (lastSummaryPage) openPiece(lastSummaryPage, "practice");
});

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
  document.querySelectorAll(".seg-tab, .mtab").forEach((tab) => {
    const on = tab.dataset.view === (name === "sheet" ? "library" : name);
    tab.classList.toggle("active", on);
    if (tab.hasAttribute("aria-selected")) tab.setAttribute("aria-selected", on ? "true" : "false");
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

document.querySelectorAll(".seg-tab, .mtab").forEach((tab) => {
  tab.onclick = () => switchView(tab.dataset.view);
});
$("brandHome").onclick = () => switchView("library");
$("backToLibrary").onclick = () => switchView("library");
$("goScalesFromEmpty").onclick = () => switchView("scales");
$("qaGoScales")?.addEventListener("click", () => switchView("scales"));
$("qaGoTuner")?.addEventListener("click", () => switchView("tuner"));
$("dashSyncKpi")?.addEventListener("click", () => openSyncModal());
$("syncNavBtn")?.addEventListener("click", () => openSyncModal());
$("quickSyncNowBtn")?.addEventListener("click", () => triggerManualSync());
$("useAiOmr")?.addEventListener("change", () => updateOmrBadge());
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

function save(p = page, remove = false, { skipSync = false } = {}) {
  if (!db || !p) return storageWarning();
  try {
    if ($("state")) $("state").textContent = "正在保存…";
    if (!remove && p.piece) {
      libMeta.pieceUpdatedAt[p.piece] = Date.now();
      delete libMeta.deleted[p.piece];
      saveMeta(false);
    }
    const t = db.transaction("pages", "readwrite");
    const store = t.objectStore("pages");
    if (remove) store.delete(p.id);
    else if (p.builtin) store.put({ id: p.id, rows: p.rows, key: p.key, meter: p.meter, modified: true });
    else store.put(p);
    t.oncomplete = () => {
      if ($("state")) $("state").textContent = window.CloudSync?.isLoggedIn() ? "已保存 · 自动云同步" : "已保存在本机";
      if (!skipSync) window.scheduleCloudSync?.();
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

function computeMonthPracticeSummary() {
  const now = new Date();
  const prefix = `practice-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-`;
  let days = 0;
  let scoreSum = 0;
  let scoreCnt = 0;
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(prefix)) continue;
    try {
      const d = JSON.parse(localStorage.getItem(k) || "{}");
      if ((d.stats && d.stats.length) || (d.sessions && d.sessions.length)) days++;
      for (const st of d.stats || []) {
        if (st.score != null) {
          scoreSum += st.score;
          scoreCnt++;
        }
      }
    } catch {}
  }
  return { days, avgScore: scoreCnt ? Math.round(scoreSum / scoreCnt) : null };
}

function renderLibraryView() {
  const pieces = allUniquePieces();
  const q = ($("libSearch")?.value || "").trim().toLowerCase();

  // Refresh Stock-Radar style deep-navy summary KPIs
  if ($("dashPiecesCount")) $("dashPiecesCount").textContent = `${pieces.length} 首`;
  if ($("dashFoldersSummary")) {
    const stars = pieces.filter((x) => x.starred).length;
    $("dashFoldersSummary").textContent = `${libMeta.folders.length} 个文件夹 · ${stars} 首星标`;
  }
  const mSum = computeMonthPracticeSummary();
  if ($("dashMonthDays")) $("dashMonthDays").textContent = `${mSum.days} 天`;
  if ($("dashMonthAvg")) $("dashMonthAvg").textContent = mSum.avgScore != null ? `平均音准 ${mSum.avgScore} 分` : "本月尚未评分";
  refreshSyncUi();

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
    ? `当前显示 ${filtered.length} / ${pieces.length} 首乐谱 · 卡片底部可一键直接进入「改谱」或「练琴」`
    : "像整理文件夹一样收藏你学会拉的每一首曲子，从上方彩色快捷入口随时导入";

  const grid = $("libGrid");
  grid.replaceChildren();
  $("libEmpty").hidden = filtered.length > 0;

  for (const item of filtered) {
    const card = document.createElement("article");
    card.className = "score-card";
    card.onclick = () => openPiece(item.first, "practice");

    // Cover thumbnail with mini engraved first 2 active melody bars
    const cover = document.createElement("div");
    cover.className = "card-cover";
    const svgBox = document.createElement("div");
    svgBox.className = "card-cover-svg";
    cover.append(svgBox);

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
    const [srcCls, srcText] = item.first.personal
      ? ["src-personal", "个人曲库"]
      : item.first.omrEngine === "video_sheet+homr"
        ? ["src-video", "🎬 视频识谱"]
        : item.first.omrEngine === "violin-amt"
          ? ["src-audio", "🎵 听音草稿"]
          : item.first.omrEngine === "homr"
            ? ["src-homr", "📷 AI 识谱"]
            : item.first.omrEngine === "cloud"
              ? ["src-cloud", "☁️ 云端同步"]
              : ["src-personal", "🎼 电子谱"];
    srcTag.className = "cover-tag " + srcCls;
    srcTag.textContent = srcText;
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

    const tagsRow = document.createElement("div");
    tagsRow.className = "card-tags-row";
    const keyName = Score.KEYS[(item.first.key ?? 0) + 7] || "C";
    const addTag = (text, cls = "") => {
      const sp = document.createElement("span");
      sp.className = "mini-tag" + (cls ? " " + cls : "");
      sp.textContent = text;
      tagsRow.append(sp);
    };
    addTag(`${keyName} 调`, "key");
    addTag(item.first.meter || "4/4");
    addTag(`${item.totalBars} 小节`);
    if (item.list.length > 1) addTag(`${item.list.length} 页`);
    if (item.lastDay) addTag(`上次 ${item.lastDay.slice(5)}`);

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
      rmBtn.textContent = "🗑";
      rmBtn.title = "从曲库删除";
      rmBtn.onclick = (e) => {
        e.stopPropagation();
        if (!confirm(`确定从曲库移除「${item.piece}」？`)) return;
        const syncId = item.first.syncId || stableSyncId(item.piece);
        libMeta.deleted[syncId] = { title: item.piece, updatedAt: Date.now() };
        for (const pg of item.list) {
          window.removeAudio?.(pg);
          save(pg, true, { skipSync: true });
          const idx = pages.indexOf(pg);
          if (idx >= 0) pages.splice(idx, 1);
        }
        if (page && page.piece === item.piece) page = null;
        saveMeta(true);
        renderLibraryView();
      };
      actionWrap.append(rmBtn);
    }
    const editBtn = document.createElement("button");
    editBtn.className = "btn xs amber-soft";
    editBtn.textContent = "✏️ 改谱";
    editBtn.onclick = (e) => {
      e.stopPropagation();
      openPiece(item.first, "edit");
    };
    const openBtn = document.createElement("button");
    openBtn.className = "btn xs jade-soft";
    openBtn.textContent = "🎻 练琴";
    openBtn.onclick = (e) => {
      e.stopPropagation();
      openPiece(item.first, "practice");
    };
    actionWrap.append(editBtn, openBtn);
    footRow.append(fSel, actionWrap);

    body.append(tRow, tagsRow, footRow);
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
  const title = $("engineStatusTitle");
  const dot = $("engineStatusDot");
  const hint = $("enginePlainHint");
  const checked = $("useAiOmr")?.checked !== false;
  if (aiOmrAvailable && checked) {
    if (badge) { badge.textContent = "高精度 AI 已开"; badge.classList.add("ready"); }
    if (title) title.textContent = "电脑高精度 AI 识谱 & 链接扒谱引擎已就绪";
    if (dot) dot.classList.remove("warn");
    if (hint) {
      hint.textContent =
        "电脑端自带高精度 AI 识谱、视频贴谱抽取与听音扒谱；与「手机纯离线扫谱」相比，能稳定识别手写指法谱、PDF 与抖音/B站链接。";
    }
  } else if (aiOmrAvailable && !checked) {
    if (badge) { badge.textContent = "仅基础扫谱"; badge.classList.remove("ready"); }
    if (title) title.textContent = "已手动切换为本机基础扫谱（适合清晰黑白谱）";
    if (dot) dot.classList.add("warn");
    if (hint) {
      hint.textContent =
        "基础扫谱不调用 AI 模型，速度更快但对复杂排版/PDF 支持有限；勾选右上开关即可随时恢复高精度 AI 引擎。";
    }
  } else {
    const isMobileWeb = !window.webkit?.messageHandlers?.omrCheck &&
      (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "") ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    if (isMobileWeb) {
      if ($("useAiOmr")) $("useAiOmr").hidden = true;
      if (badge) { badge.textContent = "移动全屏版"; badge.classList.add("ready"); }
      if (title) title.textContent = "iPhone / iPad 移动练琴工作台已就绪";
      if (dot) dot.classList.remove("warn");
      if (hint) {
        hint.textContent =
          "完整支持抗干扰调音、音阶发声陪练、电子谱跟拍与录音复盘；登录同一云账号即可自动同步电脑端高精度识谱与练习日历。";
      }
      return;
    }
    if (badge) { badge.textContent = "基础离线模式"; badge.classList.remove("ready"); }
    if (title) title.textContent = "当前处于本机基础离线模式（仅基础扫图）";
    if (dot) dot.classList.add("warn");
    if (hint) {
      hint.textContent =
        "未连接到本机高精度引擎：Mac 客户端打开即自动内置就绪；浏览器版请在终端执行 python3 desktop/omr_bridge.py --serve。";
    }
  }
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
  let importedEngine = xmlFiles.length ? "musicxml" : wantAi ? "homr" : "offline";
  for (const pdf of pdfFiles) {
    if (!wantAi) { toast("PDF 识别需开启右上角「高精度 AI 引擎」（Mac 客户端打开即就绪）", 4500); fail++; continue; }
    try {
      const title = pdf.name.replace(/\.pdf$/i, "");
      showTaskProgress(18, `正在高精度识别 PDF：${title}`, "逐页转为高清谱面并送入 AI 识别，约 8–15 秒…");
      const bundle = await recognizeWithHomr([pdf], title);
      showTaskProgress(92, "正在整理小节与原谱对照…", title);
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
          showTaskProgress(20, `正在高精度识谱：${piece}（共 ${list.length} 页）`, "去噪去手写标记并定位五线谱与音符…");
          const bundle = await recognizeWithHomr(list, piece);
          showTaskProgress(92, "正在排版电子谱并绑定逐行原谱…", piece);
          const imported = Score.parseMusicXMLPages(bundle.musicxml, {
            id: "homr-img-" + piece + "-" + Date.now(),
            name: list[0].name,
            omrEngine: "homr",
            sourcePages: bundle.pages,
          });
          for (const item of imported) { pages.push(item); save(item); first ??= item; }
        } catch {
          for (const f of list) {
            showTaskProgress(55, `切换本机基础扫谱：${f.name}`, "AI 引擎未响应，自动回退基础模式");
            const p = await importImageOffline(f);
            if (p) { importedEngine = "offline"; first ??= p; } else fail++;
          }
        }
      }
    } else {
      for (let idx = 0; idx < imgFiles.length; idx++) {
        const f = imgFiles[idx];
        showTaskProgress(Math.round(15 + (75 * idx) / imgFiles.length), `本机基础扫谱：${f.name}`, "纯前端解析五线谱…");
        const p = await importImageOffline(f);
        if (p) first ??= p; else fail++;
      }
    }
  }
  hideTaskProgress();

  if (first) {
    if (activeFolder !== "__all__" && activeFolder !== "__star__") {
      libMeta.pieceFolder[first.piece] = activeFolder;
      saveMeta();
    }
    renderLibraryView();
    openPiece(first, "practice");
    const engineLabel =
      importedEngine === "homr"
        ? "📷 高精度 AI 识谱完成"
        : importedEngine === "musicxml"
          ? "🎼 MusicXML 导入完成"
          : "📄 基础离线扫谱完成";
    showResultSummary({
      firstPage: first,
      engineLabel,
      subtitle:
        importedEngine === "homr"
          ? "已保留每一行的原谱截图对照，进入编辑模式即可上下核对秒改。"
          : importedEngine === "musicxml"
            ? "已完整解析曲谱结构，可直接开练或原地修改。"
            : "基础离线扫谱已完成，如个别音符有偏差可点下方进入逐行对照微调。",
    });
  } else if (fail) {
    toast(`有 ${fail} 份文件未能识别，请确认格式或开启 AI 识谱`);
  }
}
window.importFiles = importFiles;

// ==================== 3.0 链接 / 视音频双模扒谱（实时流式进度条 + 后台可切页 + 识别摘要汇报） ====================
const pendingMediaCalls = new Map();
let mediaCallSeq = 1;
let selectedMediaFile = null;
let mediaBusy = false;

window.__onNativeMediaProgress = function (id, jsonStr) {
  try {
    const info = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
    if (info && typeof info.pct === "number") {
      showTaskProgress(info.pct, info.stage || "正在解析…", info.detail || "");
    }
  } catch {}
};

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

function setMediaBoxError(errMsg) {
  const box = $("mediaProgressBox");
  if (!box) return;
  box.hidden = false;
  box.classList.add("err");
  if ($("mpbStage")) $("mpbStage").textContent = "解析未完成";
  if ($("mpbPct")) $("mpbPct").textContent = "!";
  if ($("mpbFill")) $("mpbFill").style.width = "100%";
  if ($("mpbDetail")) $("mpbDetail").textContent = errMsg;
}

function openMediaModal(prefillFile = null) {
  const box = $("mediaProgressBox");
  if (box && !mediaBusy) {
    box.hidden = true;
    box.classList.remove("err");
  }
  if (prefillFile) setMediaFile(prefillFile);
  $("mediaImportModal")?.showModal();
  if (!prefillFile && !mediaBusy) $("mediaUrlInput")?.focus();
}

$("openMediaModalBtn")?.addEventListener("click", () => openMediaModal());
$("cancelMediaBtn")?.addEventListener("click", () => {
  $("mediaImportModal")?.close();
  if (mediaBusy) toast("解析仍在后台继续，顶部蓝色进度条会实时显示进度", 3200);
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
    showTaskProgress(4, "正在读取本地视音频文件…", file.name);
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

  // Browser HTTP mode: async job queue (/api/media/start + polling /api/media/status/<id>) for real-time progress!
  const startResp = await fetch("http://127.0.0.1:8766/api/media/start", {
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
  const startJson = await startResp.json().catch(() => ({}));
  if (!startResp.ok || !startJson.ok || !startJson.jobId) {
    throw new Error(startJson.error || "无法连接本机 AI 服务（请确认 omr_bridge.py 已启动）");
  }
  const jobId = startJson.jobId;
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 600));
    const stResp = await fetch(`http://127.0.0.1:8766/api/media/status/${encodeURIComponent(jobId)}`);
    const st = await stResp.json().catch(() => ({}));
    if (!stResp.ok || !st.ok) throw new Error(st.error || "任务查询失败");
    showTaskProgress(st.pct || 8, st.stage || "正在解析…", st.detail || "");
    if (st.status === "done") {
      const res = st.result;
      if (!res?.ok || !res.musicxml) throw new Error(res?.error || "未能生成有效乐谱");
      return res;
    }
    if (st.status === "error") {
      throw new Error(st.error || "扒谱失败");
    }
  }
  throw new Error("任务等待超时，请重试");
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
  if (box) {
    box.hidden = false;
    box.classList.remove("err");
  }
  showTaskProgress(
    5,
    mode === "video_sheet"
      ? "正在解析视频并准备抽取画面乐谱…"
      : mode === "audio_only"
        ? "正在准备小提琴听音扒谱引擎…"
        : "正在解析分享链接并自动检测视频贴谱…",
    "关闭此窗口不会中断任务，顶部进度条会实时更新"
  );

  try {
    const bundle = await runMediaTranscribe({ url, file, mode, meter, bpm, title });
    showTaskProgress(98, "解析完成，正在生成互动乐谱…", bundle.title || "");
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
    hideTaskProgress();
    if ($("mediaImportModal")?.open) $("mediaImportModal").close();
    $("mediaUrlInput").value = "";
    $("mediaTitleInput").value = "";
    $("mediaBpmInput").value = "";
    setMediaFile(null);
    renderLibraryView();

    const isVideoSheet = bundle.modeUsed === "video_sheet";
    openPiece(first, isVideoSheet ? "practice" : "edit");
    showResultSummary({
      firstPage: first,
      engineLabel: isVideoSheet ? "🎬 视频画面乐谱 AI 识别完成" : "🎵 3.0 听音扒谱草稿已生成",
      subtitle: bundle.summary || (isVideoSheet ? "已自动拼接视频中的多行贴谱并保留原视频画面对照" : "已自动去鼓去低音、对齐拍网并附带原曲慢放对照"),
      bpm: bundle.bpm || 0,
      advice: isVideoSheet
        ? "视频画面乐谱准确率很高！每行原视频截图均已保留，点「去逐行对照微调」可边看视频原图边校对。"
        : "纯音频听音版已自动附带底部「🎧 原曲参考」0.6×/0.8× 变速不变调播放器，建议先在编辑模式边听原曲边微调少量滑音/装饰音！",
    });
  } catch (err) {
    hideTaskProgress();
    const msg = err?.message || "请确认网络或电脑端 AI 服务已启动";
    setMediaBoxError(msg);
    if (!$("mediaImportModal")?.open) toast("链接解析未完成：" + msg, 5200);
  } finally {
    mediaBusy = false;
    startBtn.disabled = false;
  }
});

// ==================== 3.0 电脑 ⇄ 手机多端账户云同步 ====================
function refreshSyncUi(state = null, errMsg = "") {
  const cs = window.CloudSync;
  if (!cs) return;
  const cfg = cs.getConfig();
  const loggedIn = cs.isLoggedIn();
  const navBtn = $("syncNavBtn");
  const navLabel = $("syncNavLabel");
  const dashState = $("dashSyncState");
  const dashSub = $("dashSyncSub");
  const quickBtn = $("quickSyncNowBtn");

  if (navBtn) {
    navBtn.classList.toggle("connected", loggedIn && state !== "err");
    navBtn.classList.toggle("syncing", state === "syncing");
  }
  if (navLabel) {
    navLabel.textContent =
      state === "syncing"
        ? "同步中…"
        : loggedIn
          ? `${cs.maskAccount(cfg.account)}`
          : "登录云同步";
  }
  if (dashState) {
    dashState.textContent = state === "syncing" ? "同步中…" : loggedIn ? "云端已通" : "仅本机";
  }
  if (dashSub) {
    dashSub.textContent =
      state === "err"
        ? errMsg || "连接异常，点此重试"
        : loggedIn
          ? `${cs.maskAccount(cfg.account)}${cfg.lastSyncLabel ? " · " + cfg.lastSyncLabel : ""}`
          : "点此登录，手机电脑自动同步";
  }
  if (quickBtn) quickBtn.hidden = !loggedIn;
  if ($("syncCurAccount")) $("syncCurAccount").textContent = cs.maskAccount(cfg.account);
  if ($("syncCurServer")) $("syncCurServer").textContent = "个人云同步 · 30 天免登录";
  if ($("syncLastTime")) $("syncLastTime").textContent = cfg.lastSyncLabel ? `今天 ${cfg.lastSyncLabel}` : "等待首次同步";
}

function getLocalScoresForSync() {
  const out = [];
  for (const item of allUniquePieces()) {
    // Sync all personal scores, imported scores, and any user-modified builtin scores
    const modifiedBuiltin = item.list.some((pg) => pg.modified);
    if (item.first.builtin && !item.first.personal && !modifiedBuiltin) continue;
    try {
      const xml = Score.musicXML(item.list);
      const id = item.first.syncId || stableSyncId(item.piece);
      out.push({
        id,
        title: item.piece,
        folder: item.folder,
        starred: item.starred,
        musicxml: xml,
        updatedAt: Number(libMeta.pieceUpdatedAt[item.piece] || Date.now()),
        deleted: false,
      });
    } catch {}
  }
  // Propagate soft deletes
  for (const [id, info] of Object.entries(libMeta.deleted || {})) {
    if (!out.some((x) => x.id === id)) {
      out.push({
        id,
        title: info.title || "",
        folder: "",
        starred: false,
        musicxml: "",
        updatedAt: Number(info.updatedAt || Date.now()),
        deleted: true,
      });
    }
  }
  return out;
}

function applyRemoteScoresFromSync(remoteScores) {
  let changed = 0;
  for (const s of remoteScores || []) {
    if (!s || !s.id) continue;
    const match = allUniquePieces().find(
      (item) => item.first.syncId === s.id || stableSyncId(item.piece) === s.id || (s.title && item.piece === s.title)
    );
    const localUpdated = match ? Number(libMeta.pieceUpdatedAt[match.piece] || 0) : 0;

    if (s.deleted) {
      if (match && !match.first.builtin && s.updatedAt > localUpdated) {
        for (const pg of match.list) {
          window.removeAudio?.(pg);
          save(pg, true, { skipSync: true });
          const idx = pages.indexOf(pg);
          if (idx >= 0) pages.splice(idx, 1);
        }
        changed++;
      }
      continue;
    }

    if (!s.musicxml) continue;
    if (match && localUpdated >= Number(s.updatedAt || 0)) {
      // Only update folder/starred metadata if newer
      if (s.folder && libMeta.pieceFolder[match.piece] !== s.folder) {
        if (!libMeta.folders.includes(s.folder)) libMeta.folders.push(s.folder);
        libMeta.pieceFolder[match.piece] = s.folder;
      }
      continue;
    }

    try {
      const parsed = Score.parseMusicXMLPages(s.musicxml, {
        id: s.id + "-" + Date.now().toString(36),
        name: (s.title || "云端曲谱") + ".musicxml",
        omrEngine: "cloud",
      });
      if (!parsed.length) continue;
      if (match) {
        for (const pg of match.list) {
          save(pg, true, { skipSync: true });
          const idx = pages.indexOf(pg);
          if (idx >= 0) pages.splice(idx, 1);
        }
      }
      for (const pg of parsed) {
        pg.syncId = s.id;
        if (s.title) pg.piece = s.title;
        pages.push(pg);
        save(pg, false, { skipSync: true });
      }
      const pName = parsed[0].piece;
      if (s.folder) {
        if (!libMeta.folders.includes(s.folder)) libMeta.folders.push(s.folder);
        libMeta.pieceFolder[pName] = s.folder;
      }
      libMeta.starred[pName] = !!s.starred;
      libMeta.pieceUpdatedAt[pName] = Number(s.updatedAt || Date.now());
      delete libMeta.deleted[s.id];
      changed++;
    } catch {}
  }
  if (changed > 0) {
    saveMeta(false);
    if (activeView === "library") renderLibraryView();
  }
  if (activeView === "calendar") window.PracticeStudio?.renderCalendar?.();
  return changed;
}

const syncHooks = {
  getLocalScores: getLocalScoresForSync,
  applyRemoteScores: applyRemoteScoresFromSync,
  getPrefs: () => ({ folders: libMeta.folders, pieceFolder: libMeta.pieceFolder, starred: libMeta.starred }),
  applyPrefs: (remote) => {
    if (!remote || typeof remote !== "object") return;
    if (Array.isArray(remote.folders)) {
      for (const f of remote.folders) {
        if (f && !libMeta.folders.includes(f)) libMeta.folders.push(f);
      }
    }
    if (remote.pieceFolder) Object.assign(libMeta.pieceFolder, remote.pieceFolder);
    if (remote.starred) Object.assign(libMeta.starred, remote.starred);
    saveMeta(false);
    if (activeView === "library") renderLibraryView();
  },
  onStatusChange: (state, err) => refreshSyncUi(state, err),
};

window.scheduleCloudSync = () => window.CloudSync?.scheduleAutoSync(syncHooks);

function triggerManualSync() {
  if (!window.CloudSync?.isLoggedIn()) {
    openSyncModal();
    return;
  }
  window.CloudSync.syncNow(syncHooks, { silent: false });
}

function setSyncFormMessage(text, isOk = false) {
  const el = $("syncFormMsg");
  if (!el) return;
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = text;
  el.classList.toggle("ok", isOk);
}

function openSyncModal() {
  const cs = window.CloudSync;
  if (!cs) return;
  const cfg = cs.getConfig();
  const loggedIn = cs.isLoggedIn();
  $("syncLoginForm").hidden = loggedIn;
  $("syncLoggedInPane").hidden = !loggedIn;
  setSyncFormMessage("");
  if (!loggedIn) {
    const effectiveUrl = cfg.serverUrl || window.__DEFAULT_SYNC_URL || "";
    if ($("syncServerInput") && !$("syncServerInput").value) {
      $("syncServerInput").value = effectiveUrl;
    }
    // Personal edition already has a default server: keep it hidden cleanly; public edition expands only if empty
    if ($("syncAdvBox")) $("syncAdvBox").open = !effectiveUrl;
    if ($("syncAccountInput") && cfg.account) {
      $("syncAccountInput").value = cfg.account;
    }
  }
  refreshSyncUi();
  $("syncModal")?.showModal();
}

$("syncTabLogin")?.addEventListener("click", () => {
  syncModeRegister = false;
  $("syncTabLogin").classList.add("active");
  $("syncTabReg").classList.remove("active");
  $("syncSubmitBtn").textContent = "登录并开始同步 →";
  setSyncFormMessage("");
});
$("syncTabReg")?.addEventListener("click", () => {
  syncModeRegister = true;
  $("syncTabReg").classList.add("active");
  $("syncTabLogin").classList.remove("active");
  $("syncSubmitBtn").textContent = "注册账号并同步 →";
  setSyncFormMessage("");
});
$("syncCloseBtn1")?.addEventListener("click", () => $("syncModal")?.close());
$("syncCloseBtn2")?.addEventListener("click", () => $("syncModal")?.close());

$("syncLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const serverUrl = ($("syncServerInput")?.value || window.__DEFAULT_SYNC_URL || "").trim();
  const account = ($("syncAccountInput")?.value || "").trim();
  const password = $("syncPasswordInput")?.value || "";
  if (!serverUrl) {
    if ($("syncAdvBox")) $("syncAdvBox").open = true;
    setSyncFormMessage("请先在「自定义同步服务器」填写你的同步服务地址", false);
    return;
  }
  const btn = $("syncSubmitBtn");
  btn.disabled = true;
  setSyncFormMessage("正在连接云同步服务器…", true);
  try {
    await window.CloudSync.login({ serverUrl, account, password, register: syncModeRegister });
    localStorage.removeItem("xy.authSkipped");
    $("syncPasswordInput").value = "";
    $("syncLoginForm").hidden = true;
    $("syncLoggedInPane").hidden = false;
    refreshSyncUi("syncing");
    const res = await window.CloudSync.syncNow(syncHooks, { silent: false });
    if (res?.ok) {
      $("syncModal")?.close();
      renderLibraryView();
    }
  } catch (err) {
    setSyncFormMessage(err.message || "连接失败，请检查服务器地址与账号密码", false);
  } finally {
    btn.disabled = false;
  }
});

$("syncTriggerBtn")?.addEventListener("click", async () => {
  $("syncTriggerBtn").disabled = true;
  await window.CloudSync.syncNow(syncHooks, { silent: false });
  $("syncTriggerBtn").disabled = false;
  refreshSyncUi();
});

$("syncLogoutBtn")?.addEventListener("click", () => {
  if (!confirm("退出云同步不会删除本机乐谱，确定退出当前账号？")) return;
  window.CloudSync.logout();
  localStorage.removeItem("xy.authSkipped");
  $("syncModal")?.close();
  refreshSyncUi();
  showAuthGate(false);
  toast("已退出账号");
});

// ==================== 3.2 Stock-Radar 风格首屏注册/登录门户（全端统一 + github.io 默认落地调音） ====================
const isWebPwaEnv = () => !window.webkit?.messageHandlers?.omrCheck;
const defaultLandingView = () => (isWebPwaEnv() ? "tuner" : "library");

let gateRegistering = false;

function setGateMessage(text, isOk = false) {
  const el = $("gateMsg");
  if (!el) return;
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = text;
  el.classList.toggle("ok", isOk);
}

function setGateMode(register) {
  gateRegistering = !!register;
  $("gateTabLogin")?.classList.toggle("active", !gateRegistering);
  $("gateTabReg")?.classList.toggle("active", gateRegistering);
  if ($("authHeading")) $("authHeading").textContent = gateRegistering ? "注册个人账号" : "弦音账号登录";
  if ($("authLead")) {
    $("authLead").textContent = gateRegistering
      ? "注册一个专属账号，自动缓存 30 天，电脑、iPad 与手机随时互通您保存的曲谱与练琴记录。"
      : "登录后自动缓存 30 天，您导入的乐谱、文件夹与练琴打卡跨设备自动保存。";
  }
  if ($("gateConfirmWrap")) $("gateConfirmWrap").hidden = !gateRegistering;
  if ($("gateConfirm")) $("gateConfirm").required = gateRegistering;
  if ($("gatePassword")) $("gatePassword").placeholder = gateRegistering ? "请设置至少 4 位密码" : "请输入密码";
  if ($("gateSubmitText")) $("gateSubmitText").textContent = gateRegistering ? "完成注册并进入" : "登录弦音工作台";
  if ($("gateSwitchModeLink")) {
    $("gateSwitchModeLink").textContent = gateRegistering ? "已有账号？直接登录" : "新用户？注册个人账号";
  }
  setGateMessage("");
}

async function probeGateServer() {
  const dot = $("gateConnDot");
  const txt = $("gateConnText");
  const retry = $("gateRetryBtn");
  const url = ($("gateServer")?.value || window.CloudSync?.getConfig().serverUrl || window.__DEFAULT_SYNC_URL || "").trim();
  if (!dot || !txt) return;
  if (!url) {
    dot.className = "auth-conn-dot offline";
    txt.textContent = "离线模式就绪（如需多端云同步可点上方「自定义同步服务器」）";
    if (retry) retry.hidden = true;
    return;
  }
  dot.className = "auth-conn-dot";
  txt.textContent = "正在连接云同步服务…";
  if (retry) retry.hidden = true;
  const ok = await window.CloudSync.checkHealth(url);
  if (ok) {
    dot.className = "auth-conn-dot online";
    txt.textContent = "云同步后端已连接";
    if (retry) retry.hidden = true;
  } else {
    dot.className = "auth-conn-dot offline";
    txt.textContent = "云同步后端暂未连接（可先点上方离线使用）";
    if (retry) retry.hidden = false;
  }
}

function showAuthGate(registerDefault = false) {
  const gate = $("authGate");
  const frame = $("appFrame");
  if (!gate || !frame) return;
  const cfg = window.CloudSync?.getConfig() || {};
  const effectiveUrl = cfg.serverUrl || window.__DEFAULT_SYNC_URL || "";
  if ($("gateServer")) $("gateServer").value = effectiveUrl;
  if ($("gateAdvBox")) $("gateAdvBox").open = false;
  if ($("gateAccount") && cfg.account) $("gateAccount").value = cfg.account;
  setGateMode(registerDefault);
  frame.hidden = true;
  if ($("mobileTabBar")) $("mobileTabBar").hidden = true;
  gate.hidden = false;
  probeGateServer();
}

function enterAppWorkspace({ doSync = false } = {}) {
  const gate = $("authGate");
  const frame = $("appFrame");
  if (gate) gate.hidden = true;
  if (frame) frame.hidden = false;
  if ($("mobileTabBar")) $("mobileTabBar").hidden = false;
  refreshSyncUi();
  switchView(defaultLandingView());
  if (doSync && window.CloudSync?.isLoggedIn()) {
    window.CloudSync.syncNow(syncHooks, { silent: true });
  }
}

$("gateTabLogin")?.addEventListener("click", () => setGateMode(false));
$("gateTabReg")?.addEventListener("click", () => setGateMode(true));
$("gateSwitchModeLink")?.addEventListener("click", () => setGateMode(!gateRegistering));
$("gateRetryBtn")?.addEventListener("click", () => probeGateServer());
$("gateServer")?.addEventListener("change", () => probeGateServer());

$("gateRevealBtn")?.addEventListener("click", () => {
  const inp = $("gatePassword");
  const conf = $("gateConfirm");
  if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  if (conf) conf.type = show ? "text" : "password";
  $("gateRevealBtn").textContent = show ? "🙈" : "👁";
});

$("gateSkipBtn")?.addEventListener("click", () => {
  localStorage.setItem("xy.authSkipped", "1");
  enterAppWorkspace({ doSync: false });
  toast("已进入离线模式，随时可点右上角登录云同步", 3200);
});

$("gateAuthForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const serverUrl = ($("gateServer")?.value || window.CloudSync?.getConfig().serverUrl || window.__DEFAULT_SYNC_URL || "").trim();
  const account = ($("gateAccount")?.value || "").trim();
  const password = $("gatePassword")?.value || "";
  const confirmPwd = $("gateConfirm")?.value || "";

  if (!account) {
    setGateMessage("请输入账号（手机号或用户名）");
    return;
  }
  if (gateRegistering) {
    if (password.length < 4) {
      setGateMessage("密码至少 4 位");
      return;
    }
    if (password !== confirmPwd) {
      setGateMessage("两次输入的密码不一致");
      return;
    }
  }
  if (!serverUrl) {
    if ($("gateAdvBox")) $("gateAdvBox").open = true;
    setGateMessage("请先在下方「自定义同步服务器」填入同步服务地址，或点击「暂不登录，离线使用」");
    return;
  }

  const btn = $("gateSubmitBtn");
  btn.disabled = true;
  setGateMessage(gateRegistering ? "正在创建账号并初始化云端曲库…" : "正在登录并同步曲库…", true);
  try {
    await window.CloudSync.login({ serverUrl, account, password, register: gateRegistering });
    $("gatePassword").value = "";
    if ($("gateConfirm")) $("gateConfirm").value = "";
    localStorage.removeItem("xy.authSkipped");
    enterAppWorkspace({ doSync: false });
    await window.CloudSync.syncNow(syncHooks, { silent: false });
    renderLibraryView();
  } catch (err) {
    setGateMessage(err.message || "连接失败，请检查账号密码或云同步服务状态", false);
  } finally {
    btn.disabled = false;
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

  // Show Stock-Radar style Auth Gate on first launch when not logged in;
  // once signed in (30-day cache) or explicitly skipped, enter directly into the right landing page
  // (github.io / iPhone / iPad -> Tuner first; macOS desktop app -> Library Workspace).
  const loggedIn = !!window.CloudSync?.isLoggedIn();
  const skipped = localStorage.getItem("xy.authSkipped") === "1";
  if (loggedIn || skipped) {
    enterAppWorkspace({ doSync: loggedIn });
  } else {
    showAuthGate(false);
  }
}
start();
