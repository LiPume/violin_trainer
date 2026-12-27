"use strict";
const $ = (id) => document.getElementById(id);
const pages = [];
const historyStack = [];
let page = null;
let rowIndex = 0;
let index = 0;
let adding = false;
let zoom = 1;
let sourceFolded = false;
let timer = null;
let db = null;
let activeView = "practice";
let aiOmrAvailable = false;
let omrServerUrl = null;
const pendingOmrCalls = new Map();
let omrCallSeq = 1;

const row = () => page.rows[rowIndex];
const current = () => row().notes[index];
const piecePages = () => (page ? pages.filter((p) => p.piece === page.piece) : []);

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

function toast(msg, duration = 3600) {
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

function button(label, click, active = false) {
  const el = document.createElement("button");
  el.textContent = label;
  el.onclick = click;
  el.classList.toggle("active", active);
  return el;
}

function options(id, items) {
  const sel = $(id);
  if (!sel) return;
  for (const [v, label] of items) sel.add(new Option(label, v));
}

options("key", Score.KEYS.map((k, i) => [i - 7, k + " 调"]));
options("meter", Score.METERS.map((m) => [m, m]));
options("length", Score.lengths);

// Workspace view switcher
function switchView(name) {
  if (window.PracticeStudio && activeView === "practice" && name !== "practice") {
    if (window.PracticeStudio.isRecording && window.PracticeStudio.isRecording()) {
      toast("正在录音中，请先暂停或完成录音");
      return;
    }
    window.PracticeStudio.stopActiveAudio?.();
  }
  if (window.tunerApp && activeView === "tuner" && name !== "tuner") {
    window.tunerApp.stopTuner();
    window.tunerApp.stopMetronome();
  }
  activeView = name;
  document.querySelectorAll(".seg-tab").forEach((tab) => {
    const on = tab.dataset.view === name;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.id === "view-" + name);
  });
  if (name === "practice") window.PracticeStudio?.refresh?.();
  if (name === "tuner") window.tunerApp?.drawDial?.();
  if (name === "calendar") window.PracticeStudio?.renderCalendar?.();
  if (name === "editor" && page) draw();
}
window.switchView = switchView;

document.querySelectorAll(".seg-tab").forEach((tab) => {
  tab.onclick = () => switchView(tab.dataset.view);
});
$("goTunerFromEmpty")?.addEventListener("click", () => switchView("tuner"));
$("study")?.addEventListener("click", () => switchView("practice"));

// IndexedDB persistence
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
  $("state").textContent = "未保存，请及时导出";
}

function save(p = page, remove = false) {
  if (!db) return storageWarning();
  try {
    $("state").textContent = "正在保存…";
    const t = db.transaction("pages", "readwrite");
    const store = t.objectStore("pages");
    if (remove) store.delete(p.id);
    else if (p.builtin) store.put({ id: p.id, rows: p.rows, key: p.key, meter: p.meter });
    else store.put(p);
    t.oncomplete = () => {
      $("state").textContent = "已保存在本机";
    };
    t.onabort = storageWarning;
  } catch {
    storageWarning();
  }
}

function renderLibrary() {
  const nav = $("library");
  nav.replaceChildren();
  const pieceNames = Array.from(new Set(pages.map((a) => a.piece)));
  $("libCount").textContent = pieceNames.length + " 首";
  for (const name of pieceNames) {
    const groupPages = pages.filter((a) => a.piece === name);
    const group = document.createElement("div");
    group.className = "group" + (page && name === page.piece ? " selected" : "");

    const head = document.createElement("div");
    head.className = "group-head";
    const titleEl = document.createElement("strong");
    titleEl.textContent = name;
    const tag = document.createElement("span");
    tag.className = "group-tag";
    const first = groupPages[0];
    tag.textContent = first.personal ? "个人曲库" : first.omrEngine === "homr" ? "AI 识谱" : first.digital ? "电子谱" : "谱图";
    head.append(titleEl, tag);
    head.onclick = () => openPage(groupPages[0]);
    group.append(head);

    if (groupPages.length > 1) {
      const pills = document.createElement("div");
      pills.className = "page-pills";
      groupPages.forEach((a, j) => {
        const btn = button("P" + (j + 1), () => openPage(a), a === page);
        btn.title = a.name;
        pills.append(btn);
      });
      group.append(pills);
    }
    nav.append(group);
  }
}

function openPage(p, i = 0) {
  page = p || null;
  adding = false;
  zoom = 1;
  index = 0;
  rowIndex = i;
  historyStack.length = 0;

  $("practiceEmpty").hidden = !!page;
  $("practiceMain").hidden = !page;
  $("editorEmpty").hidden = !!page;
  $("editor").hidden = !page;
  $("remove").hidden = !page || !!page.builtin;
  $("export").hidden = !page;

  renderLibrary();
  if (!page) {
    window.PracticeStudio?.refresh?.();
    return;
  }
  if (!page.digital && page.src) $("image").src = page.src;
  const idx = piecePages().indexOf(page) + 1;
  $("title").textContent = page.piece + (piecePages().length > 1 ? " · 第 " + idx + " 页" : "");
  $("scoreScroll").scrollLeft = $("crop").scrollLeft = 0;
  draw();
  window.PracticeStudio?.onPageChanged?.();
}
window.openPage = openPage;

function sourceBox(p, r) {
  const x = Math.max(0, r.l - r.g);
  const right = Math.min(p.w, r.r + r.g);
  const y = Math.max(0, Math.min(...r.fit.map((a) => a[0])) - 9.7 * r.g);
  const bottom = Math.min(p.h, Math.max(...r.fit.map((a) => a[0])) + 6.1 * r.g);
  return { x, y, w: right - x, h: bottom - y };
}

function showSource() {
  const hasImg = !page.digital && !!page.src;
  $("sourcePaneHead").hidden = !hasImg;
  $("crop").hidden = !hasImg || sourceFolded;
  $("addAfter").hidden = hasImg;
  if (!hasImg) return;
  $("toggleSourceFold").textContent = sourceFolded ? "展开原谱" : "折叠原谱";
  if (sourceFolded) return;
  const r = row();
  const b = sourceBox(page, r);
  Object.assign($("source").style, { aspectRatio: b.w + "/" + b.h, width: zoom * 100 + "%" });
  Object.assign($("image").style, {
    left: (-b.x / b.w) * 100 + "%",
    top: (-b.y / b.h) * 100 + "%",
    width: (100 * page.w) / b.w + "%",
  });
  $("source").classList.toggle("add", adding);
  $("insert").classList.toggle("active", adding);
  $("hint").textContent = adding ? "在原谱上点击缺失音符的位置" : "点击原谱音符快速定位";
  $("zoom").textContent = zoom === 1 ? "放大" : "还原";
  $("spots").replaceChildren();
  for (const [i, n] of r.notes.entries()) {
    if (n.x == null || n.y == null) continue;
    const marker = document.createElement("span");
    marker.className = "spot" + (i === index ? " current" : "");
    marker.style.left = ((n.x - b.x) / b.w) * 100 + "%";
    marker.style.top = ((n.y - b.y) / b.h) * 100 + "%";
    $("spots").append(marker);
  }
}

function engrave(target, r, click, pg = page) {
  target.replaceChildren();
  if (!r.notes.length) {
    target.textContent = "本行暂无音符，可点击补音添加。";
    return;
  }
  target.style.minWidth = Math.max(720, r.notes.length * 28 + 150) + "px";
  ABCJS.renderAbc(target, Score.abc(pg, r), {
    responsive: "resize",
    add_classes: true,
    stretchlast: true,
    paddingtop: 10,
    paddingbottom: 10,
    paddingleft: 6,
    paddingright: 6,
    staffwidth: Math.max(760, r.notes.length * 29 + 150),
    foregroundColor: "#13253f",
    format: { stretchlast: 1 },
    selectTypes: false,
  });
  const glyphs = target.querySelectorAll("g.abcjs-note,g.abcjs-rest");
  glyphs.forEach((g, i) => {
    if (!click) return;
    g.onclick = () => click(i);
    if (i === index) {
      g.classList.add("chosen");
      g.querySelectorAll("path").forEach((path) => path.setAttribute("fill", "#2563eb"));
    }
  });
}

function draw() {
  if (!page) return;
  const r = row();
  const n = current();
  $("rows").replaceChildren();
  page.rows.forEach((other, i) => {
    const btn = button(String(i + 1), () => openPage(page, i), i === rowIndex);
    if (other.done && i !== rowIndex) btn.classList.add("verified");
    btn.title = "第 " + (i + 1) + " 行";
    $("rows").append(btn);
  });
  $("meter").value = r.meter || page.meter;
  $("key").value = r.key ?? page.key;
  $("prev").disabled = !rowIndex;
  $("next").disabled = rowIndex === page.rows.length - 1;
  $("undo").disabled = !historyStack.length;
  $("done").textContent = r.done ? "已校对 ✓" : "标为已校对";
  $("done").classList.toggle("verified", !!r.done);

  const ms = Score.measures(page, r);
  const bad = ms.map((m, i) => (m.ok ? 0 : i + 1)).filter(Boolean);
  $("check").textContent = bad.length
    ? "第 " + bad.join("、") + " 小节拍数待核"
    : r.done
      ? "本行已校对"
      : page.omrEngine === "homr"
        ? "homr AI 识谱 · 拍数吻合"
        : page.personal
          ? "个人曲库 · 拍数吻合"
          : "拍数吻合，可按需微调";
  $("check").classList.toggle("good", !bad.length);

  showSource();
  engrave($("score"), r, select);

  for (const el of document.querySelectorAll(".controls button, .controls select")) el.disabled = !n;
  if (n) {
    const { letter, oct } = Score.pitch(n.step);
    const flatItems = ms.flatMap((m) => m.items);
    const alt = flatItems[index]?.alt ?? 0;
    const midiKey = 12 * (oct + 1) + [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(letter)] + alt;
    $("note").textContent = n.rest ? "休止" : letter + ["♭", "", "♯"][alt + 1] + oct + " " + Practice.solfegeName(midiKey);
    $("length").options[0].disabled = !n.rest || $("meter").value !== "5/4";
    $("length").value = n.len;
    $("acc").value = n.acc ?? "";
    $("tuple").value = n.tuple || 0;
    for (const id of ["rest", "bar", "tie"]) $(id).classList.toggle("active", !!n[id === "bar" ? "cut" : id]);
    for (const id of ["acc", "up", "down", "tie"]) $(id).disabled = !!n.rest;
    $("bar").disabled = index === 0;
  } else {
    $("note").textContent = "—";
  }
}

function select(i) {
  if (!row().notes[i]) return;
  index = i;
  adding = false;
  draw();
  for (const el of [document.querySelector("#spots .current"), document.querySelector("#score .chosen")]) {
    if (!el) continue;
    const box = el.getBoundingClientRect();
    const parent = el.closest("#crop,#scoreScroll");
    if (!parent) continue;
    const bounds = parent.getBoundingClientRect();
    if (box.left < bounds.left || box.right > bounds.right) {
      parent.scrollLeft += box.left - bounds.left - bounds.width / 2;
    }
  }
}

function edit(action, keep = false) {
  historyStack.push({ rows: structuredClone(page.rows), key: page.key, meter: page.meter, index });
  if (historyStack.length > 50) historyStack.shift();
  if (!keep) {
    row().done = false;
    row().sample = false;
  }
  action(current(), row());
  save();
  draw();
}

function staffAt(x) {
  const r = row();
  const t = (x - r.mid) / r.dx + 6;
  const i = Math.max(0, Math.min(11, Math.floor(t)));
  const u = t - i;
  return r.fit[i].map((v, k) => v * (1 - u) + r.fit[i + 1][k] * u);
}

$("toggleSourceFold").onclick = () => {
  sourceFolded = !sourceFolded;
  showSource();
};

$("source").onclick = (e) => {
  const r = row();
  const b = sourceBox(page, r);
  const rect = $("source").getBoundingClientRect();
  const x = b.x + ((e.clientX - rect.left) * b.w) / rect.width;
  const y = b.y + ((e.clientY - rect.top) * b.h) / rect.height;
  if (!adding) {
    let d = Infinity;
    let idx = 0;
    r.notes.forEach((n, i) => {
      if (n.x == null || n.y == null) return;
      const dist = Math.hypot(n.x - x, n.y - y);
      if (dist < d) {
        idx = i;
        d = dist;
      }
    });
    select(idx);
    return;
  }
  const [cy, g] = staffAt(x);
  const step = Math.max(-10, Math.min(24, Math.round(4 - (2 * (y - cy)) / g)));
  edit(() => {
    const n = { step, len: current()?.len === 60 ? 12 : current()?.len || 12, x, y };
    r.notes.push(n);
    r.notes.sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
    index = r.notes.indexOf(n);
    adding = false;
  });
};

$("addAfter").onclick = () =>
  edit((n, r) => {
    const copy = n ? { ...n, cut: false, tie: false } : { step: 4, len: 12 };
    index = n ? index + 1 : 0;
    r.notes.splice(index, 0, copy);
  });
$("insert").onclick = () => {
  adding = !adding;
  showSource();
};
$("zoom").onclick = () => {
  zoom = zoom === 1 ? 1.65 : 1;
  showSource();
  select(index);
};
$("prev").onclick = () => openPage(page, rowIndex - 1);
$("next").onclick = () => openPage(page, rowIndex + 1);
$("up").onclick = () => edit((n) => (n.step = Math.min(24, n.step + 1)));
$("down").onclick = () => edit((n) => (n.step = Math.max(-10, n.step - 1)));
$("delete").onclick = () =>
  edit((n, r) => {
    if (n.cut && r.notes[index + 1]) r.notes[index + 1].cut = true;
    r.notes.splice(index, 1);
    if (r.notes.length) r.notes[0].cut = false;
    index = Math.max(0, Math.min(index, r.notes.length - 1));
  });
$("undo").onclick = () => {
  const s = historyStack.pop();
  if (!s) return;
  Object.assign(page, { rows: s.rows, key: s.key, meter: s.meter });
  index = s.index;
  save();
  draw();
};
$("acc").onchange = (e) => edit((n) => (n.acc = e.target.value === "" ? null : +e.target.value));
$("length").onchange = (e) => edit((n) => (n.len = +e.target.value));
$("tuple").onchange = (e) => edit((n) => (n.tuple = +e.target.value));
$("rest").onclick = () =>
  edit((n) => {
    n.rest = !n.rest;
    n.tie = false;
    if (!n.rest && n.len === 60) n.len = 12;
  });
$("tie").onclick = () => edit((n) => (n.tie = !n.tie));
$("bar").onclick = () => edit((n) => (n.cut = !n.cut));
$("meter").onchange = (e) => edit((_, r) => (r.meter = e.target.value));
$("key").onchange = (e) => edit((_, r) => (r.key = +e.target.value));
$("applyPage").onclick = () =>
  edit(() => {
    page.key = +$("key").value;
    page.meter = $("meter").value;
    for (const r of page.rows) {
      delete r.key;
      delete r.meter;
      r.done = false;
      r.sample = false;
    }
  });
$("done").onclick = () => edit((_, r) => (r.done = !r.done), true);

$("full").onclick = () => {
  $("sheet").replaceChildren();
  page.rows.forEach((r, i) => {
    const box = document.createElement("div");
    const src = document.createElement("div");
    const img = new Image();
    const music = document.createElement("div");
    if (!page.digital && page.src) {
      const b = sourceBox(page, r);
      Object.assign(src.style, { aspectRatio: b.w + "/" + b.h, overflow: "hidden", position: "relative" });
      Object.assign(img.style, {
        position: "absolute",
        width: (100 * page.w) / b.w + "%",
        left: (-b.x / b.w) * 100 + "%",
        top: (-b.y / b.h) * 100 + "%",
      });
      img.src = page.src;
      src.append(img);
    } else {
      src.hidden = true;
    }
    box.append(src, music);
    $("sheet").append(box);
    engrave(music, r);
    music.style.minWidth = "0";
    box.onclick = () => {
      $("preview").close();
      openPage(page, i);
    };
  });
  $("preview").showModal();
  $("preview").scrollTop = 0;
};
$("close").onclick = () => $("preview").close();

function openExportModal() {
  if (!page) return;
  const all = piecePages().flatMap((p) => p.rows);
  $("progress").textContent = "整首共 " + all.length + " 行，已标校对 " + all.filter((r) => r.done).length + " 行。";
  $("download").showModal();
}
$("export").onclick = openExportModal;
$("exportBtn2").onclick = openExportModal;
$("cancel").onclick = () => $("download").close();

function download(list, label) {
  const xml = Score.musicXML(list);
  const a = document.createElement("a");
  a.download = page.piece + "-" + label + ".musicxml";
  const native = window.webkit?.messageHandlers?.saveScore;
  if (native) {
    native.postMessage({ name: a.download, xml });
    $("download").close();
    return;
  }
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  $("download").close();
}

$("rowXML").onclick = () =>
  download(
    [
      {
        ...page,
        firstBar:
          pageStart(page) + page.rows.slice(0, rowIndex).reduce((t, r) => t + Score.measures(page, r).length, 0),
        rows: [row()],
      },
    ],
    "第" + (rowIndex + 1) + "行"
  );
$("pageXML").onclick = () =>
  download([{ ...page, firstBar: pageStart(page) }], "第" + (piecePages().indexOf(page) + 1) + "页");
$("pieceXML").onclick = () => download(piecePages(), "全曲");

$("remove").onclick = () => {
  if (!page || page.builtin || !confirm("从乐谱夹移除这一页及其本地记录？")) return;
  window.removeAudio?.(page);
  save(page, true);
  pages.splice(pages.indexOf(page), 1);
  openPage(pages[0]);
};

document.addEventListener("keydown", (e) => {
  if (!page || activeView !== "editor" || document.querySelector("dialog[open]") || e.target.matches("select,input,textarea"))
    return;
  const fn = {
    ArrowLeft: () => select(index - 1),
    ArrowRight: () => select(index + 1),
    ArrowUp: () => $("up").click(),
    ArrowDown: () => $("down").click(),
    Delete: () => $("delete").click(),
    Backspace: () => $("delete").click(),
  }[e.key];
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    $("undo").click();
  } else if (fn && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    fn();
  }
});

// Native macOS homr bridge & local HTTP OMR detection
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
  if (aiOmrAvailable) {
    badge.textContent = "homr 就绪";
    badge.classList.add("ready");
  } else {
    badge.textContent = "离线内置";
    badge.classList.remove("ready");
  }
}

function updateLanModal() {
  const box = $("lanStatusBox");
  const btn = $("lanToggleBtn");
  if (!box || !btn) return;
  if (omrServerUrl) {
    box.innerHTML = `<strong>✅ 服务运行中</strong><br>请在手机端「设置 → AI 识谱服务地址」填写：<br><strong style="color:#2563eb;font-size:16px">${omrServerUrl}</strong>`;
    btn.textContent = "停止服务";
    btn.classList.add("danger");
    btn.classList.remove("primary");
  } else {
    box.textContent = "服务状态：未启动（若在免安装浏览器版运行，可在终端执行 python3 desktop/omr_bridge.py --serve）";
    btn.textContent = "启动局域网服务";
    btn.classList.add("primary");
    btn.classList.remove("danger");
  }
}

$("lanBridgeBtn").onclick = () => {
  updateLanModal();
  $("lanModal").showModal();
};
$("lanCloseBtn").onclick = () => $("lanModal").close();
$("lanToggleBtn").onclick = () => {
  const native = window.webkit?.messageHandlers?.omrServer;
  if (native) {
    native.postMessage({ action: omrServerUrl ? "stop" : "start" });
  } else {
    toast("免安装浏览器版请在终端执行：python3 desktop/omr_bridge.py --serve", 5000);
  }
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
  // Path A: macOS native WKWebView bridge
  if (window.webkit?.messageHandlers?.omrRecognize) {
    const id = omrCallSeq++;
    return new Promise((resolve, reject) => {
      pendingOmrCalls.set(id, { resolve, reject });
      window.webkit.messageHandlers.omrRecognize.postMessage({ id, title, files: payloadFiles });
    });
  }
  // Path B: local omr_bridge.py HTTP service
  const resp = await fetch("http://127.0.0.1:8766/api/omr/recognize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, files: payloadFiles }),
  });
  const json = await resp.json();
  if (!resp.ok || !json.ok || !json.musicxml) throw new Error(json.error || "AI 识谱失败");
  return json.musicxml;
}

async function importFiles(files) {
  const sorted = Array.from(files).sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }));
  let first = null;
  let fail = 0;

  const xmlFiles = sorted.filter((f) => /\.(musicxml|xml)$/i.test(f.name));
  const pdfFiles = sorted.filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  const imgFiles = sorted.filter((f) => /^image\/(jpeg|png|webp)$/i.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name));

  // 1. Direct MusicXML import
  for (const file of xmlFiles) {
    try {
      if (file.size > 4_000_000) throw Error("文件过大");
      const item = Score.parseMusicXML(await file.text(), {
        id: "xml-" + file.name + file.size + file.lastModified,
        name: file.name,
        omrEngine: "musicxml",
      });
      const prior = pages.find((p) => p.id === item.id);
      if (!prior) {
        pages.push(item);
        save(item);
      }
      first ??= prior || item;
    } catch (e) {
      console.error(e);
      fail++;
    }
  }

  const wantAi = $("useAiOmr")?.checked && aiOmrAvailable;

  // 2. PDF files -> homr AI OMR
  for (const pdf of pdfFiles) {
    if (!wantAi) {
      toast("PDF 导入需要启用 AI 识谱（Mac 应用或本地 omr_bridge 服务）", 4500);
      fail++;
      continue;
    }
    try {
      const title = pdf.name.replace(/\.pdf$/i, "");
      toast("正在用 homr AI 识别 PDF：" + title + "（约 7–15 秒）…", 15000);
      const xml = await recognizeWithHomr([pdf], title);
      const item = Score.parseMusicXML(xml, {
        id: "homr-pdf-" + pdf.name + pdf.size + pdf.lastModified,
        name: pdf.name,
        omrEngine: "homr",
      });
      pages.push(item);
      save(item);
      first ??= item;
    } catch (e) {
      console.error(e);
      toast("PDF 识别失败：" + e.message, 4500);
      fail++;
    }
  }

  // 3. Images -> try homr AI first (grouped by piece), fallback to enhanced offline JS scanner
  if (imgFiles.length) {
    if (wantAi) {
      // Group images belonging to the same piece (e.g. 千本樱1.jpg, 千本樱2.jpg)
      const groups = new Map();
      for (const f of imgFiles) {
        const base = f.name.replace(/\.[^.]+$/, "");
        const piece = base.replace(/[-_ ]*\d+$/, "") || base;
        if (!groups.has(piece)) groups.set(piece, []);
        groups.get(piece).push(f);
      }
      for (const [piece, list] of groups.entries()) {
        try {
          toast(`正在用 homr AI 识谱：${piece}（${list.length} 页，每页约 6 秒）…`, 25000);
          const xml = await recognizeWithHomr(list, piece);
          const item = Score.parseMusicXML(xml, {
            id: "homr-img-" + piece + "-" + Date.now(),
            name: list[0].name,
            omrEngine: "homr",
          });
          pages.push(item);
          save(item);
          first ??= item;
        } catch (err) {
          console.warn("homr fallback to offline scanner:", err);
          toast("AI 识谱异常，自动切换离线识谱：" + piece);
          for (const f of list) {
            const p = await importImageOffline(f);
            if (p) first ??= p;
            else fail++;
          }
        }
      }
    } else {
      for (const f of imgFiles) {
        const p = await importImageOffline(f);
        if (p) first ??= p;
        else fail++;
      }
    }
  }

  if (first) {
    openPage(first);
    switchView("practice");
  }
  if (fail) toast(`完成导入，另有 ${fail} 份未能识别，请检查文件清晰度或开启 AI 识谱`, 4200);
  else if (first) toast(`已导入「${first.piece}」，可以直接开始跟谱练琴！`);
}
window.importFiles = importFiles;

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
  } catch (err) {
    console.error(err);
    return null;
  }
}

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
  probeOmrBackend();
  let records = [];
  try {
    records = await loadDB();
  } catch {
    storageWarning();
  }
  for (const p of window.localLibrary || []) {
    const rec = records.find((a) => a.id === p.id);
    pages.push(Object.assign(p, rec || {}, { builtin: true }));
  }
  pages.push(
    ...records
      .filter((a) => a.src || a.digital)
      .sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }))
  );
  openPage(pages[0]);
}
start();
