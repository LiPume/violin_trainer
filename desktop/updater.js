/* Violin Trainer 3.1 — Unified In-App Updater (macOS Native 1-Click Replace & Restart + iOS/iPadOS PWA Hot Reload). */
(function (scope) {
  "use strict";

  const REPO = "LiPume/violin_trainer";
  const GITHUB_LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const CURRENT_VERSION = scope.__APP_VERSION || "3.1.0";

  const $ = (id) => document.getElementById(id);
  const isNativeMac = () => !!scope.webkit?.messageHandlers?.appUpdate;
  const isHttpPwa = () => scope.location.protocol === "https:" || scope.location.hostname === "localhost" || scope.location.hostname === "127.0.0.1";

  let latestInfo = null; // { version, notes, macZipUrl, htmlUrl, isPwaHot }
  let updating = false;
  let swReg = null;

  function cmpVer(a, b) {
    const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  }

  async function fetchJsonCross(url) {
    if (scope.webkit?.messageHandlers?.cloudApi) {
      const res = await new Promise((resolve) => {
        const id = Math.floor(Math.random() * 1e9) + 10000;
        const prev = scope.__onNativeCloudApi;
        const origMap = scope.__updaterNativeWaiters || (scope.__updaterNativeWaiters = new Map());
        origMap.set(id, resolve);
        if (!scope.__updaterPatchedCloud) {
          scope.__updaterPatchedCloud = true;
          scope.__onNativeCloudApi = function (rid, status, text, err) {
            if (origMap.has(rid)) {
              const fn = origMap.get(rid);
              origMap.delete(rid);
              fn({ status: Number(status || 0), text: String(text || ""), err: String(err || "") });
              return;
            }
            if (prev) prev(rid, status, text, err);
          };
        }
        scope.webkit.messageHandlers.cloudApi.postMessage({ id, url, method: "GET", token: "", body: null });
      });
      if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status || res.err}`);
      return JSON.parse(res.text || "{}");
    }
    const resp = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  function updateNavBadge() {
    const btn = $("updateNavBtn");
    const lbl = $("updateNavLabel");
    if (!btn || !lbl) return;
    if (latestInfo && cmpVer(latestInfo.version, CURRENT_VERSION) > 0) {
      btn.classList.add("has-update");
      lbl.textContent = `⬆ 更新 v${latestInfo.version}`;
      btn.title = `发现新版本 v${latestInfo.version}，点击一键更新`;
    } else {
      btn.classList.remove("has-update");
      lbl.textContent = `v${CURRENT_VERSION}`;
      btn.title = "检查应用更新";
    }
  }

  async function checkForUpdates({ silent = true } = {}) {
    try {
      // 1. In HTTPS PWA (iPhone/iPad/Browser), also check same-origin version.json + SW update
      if (!isNativeMac() && isHttpPwa()) {
        try {
          if (swReg) await swReg.update().catch(() => {});
          const vData = await fetch("./version.json?t=" + Date.now(), { cache: "no-store", signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.json() : null));
          if (vData && vData.version && cmpVer(vData.version, CURRENT_VERSION) > 0) {
            latestInfo = {
              version: vData.version,
              notes: vData.notes || "已发布新版本，点击下方按钮 1 秒在线热更新，曲谱与日历完整保留。",
              macZipUrl: "",
              htmlUrl: vData.releaseUrl || `https://github.com/${REPO}/releases/latest`,
              isPwaHot: true,
            };
            updateNavBadge();
            if (!silent) openUpdateModal();
            return latestInfo;
          }
        } catch {}
      }

      // 2. Check GitHub Releases latest
      const rel = await fetchJsonCross(GITHUB_LATEST_API);
      const tag = String(rel.tag_name || "").replace(/^v/i, "").trim();
      if (!tag) throw new Error("未读取到版本号");
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const macZip = assets.find((a) => /^Xianyin-macOS-Universal-.*\.zip$/i.test(a.name || ""));
      latestInfo = {
        version: tag,
        notes: (rel.body || "").trim() || "性能优化与体验升级。",
        macZipUrl: macZip?.browser_download_url || "",
        htmlUrl: rel.html_url || `https://github.com/${REPO}/releases/latest`,
        isPwaHot: !isNativeMac() && isHttpPwa(),
      };
      updateNavBadge();
      if (!silent) {
        if (cmpVer(tag, CURRENT_VERSION) > 0) openUpdateModal();
        else openUpdateModal(true);
      }
      return latestInfo;
    } catch (err) {
      if (!silent && scope.toast) {
        scope.toast("检查更新失败：" + (err?.message || "请检查网络连接"), 3600);
      }
      return null;
    }
  }

  function renderNotesSnippet(raw) {
    const clean = String(raw || "")
      .replace(/^#+\s*/gm, "")
      .replace(/\*\*/g, "")
      .trim();
    return clean.length > 620 ? clean.slice(0, 620) + "…" : clean;
  }

  function openUpdateModal(alreadyLatest = false) {
    const modal = $("updateModal");
    if (!modal) return;
    const hasNew = latestInfo && cmpVer(latestInfo.version, CURRENT_VERSION) > 0;
    $("updCurVer").textContent = "v" + CURRENT_VERSION;
    $("updNewVer").textContent = latestInfo ? "v" + latestInfo.version : "v" + CURRENT_VERSION;
    $("updProgressBox").hidden = true;
    $("updProgressBox").classList.remove("err");

    if (hasNew && !alreadyLatest) {
      $("updTitle").textContent = `✨ 发现新版本 v${latestInfo.version}`;
      $("updSub").textContent = isNativeMac()
        ? "点击「立即一键更新」，客户端将自动下载、校验签名、保留个人曲库并重启升级。"
        : isHttpPwa()
          ? "点一下即可 1 秒在线刷新升级，无需重新安装，曲谱与日历完整保留。"
          : "点击前往最新 Release 页面下载新版安装包。";
      $("updNotes").textContent = renderNotesSnippet(latestInfo.notes);
      $("updNotes").hidden = false;
      $("updActionBtn").hidden = false;
      $("updActionBtn").disabled = false;
      $("updActionBtn").textContent = isNativeMac()
        ? "⬇ 立即一键更新并重启"
        : isHttpPwa()
          ? "⟳ 1 秒在线升级"
          : "前往下载最新版";
    } else {
      $("updTitle").textContent = "✅ 当前已是最新版本";
      $("updSub").textContent = isHttpPwa()
        ? "iPhone / iPad / 网页版支持在线自动热更新，每次发版后打开即自动获取最新版。"
        : "您的「弦音」已经是最新发布的版本。";
      $("updNotes").hidden = true;
      $("updActionBtn").hidden = true;
    }
    modal.showModal();
  }

  scope.__onNativeUpdateProgress = function (pct, stage, detail, isErr) {
    const box = $("updProgressBox");
    if (!box) return;
    box.hidden = false;
    box.classList.toggle("err", !!isErr);
    $("updStage").textContent = stage || "正在更新…";
    $("updPct").textContent = isErr ? "!" : Math.max(0, Math.min(100, Math.round(Number(pct) || 0))) + "%";
    $("updFill").style.width = isErr ? "100%" : Math.max(4, Math.min(100, Math.round(Number(pct) || 0))) + "%";
    $("updDetail").textContent = detail || "";
    if (isErr) {
      updating = false;
      if ($("updActionBtn")) $("updActionBtn").disabled = false;
    }
  };

  async function triggerInstallUpdate() {
    if (updating || !latestInfo) return;
    if (isNativeMac()) {
      if (!latestInfo.macZipUrl) {
        scope.toast?.("未在 Release 中找到 macOS 安装包，请稍后重试", 4000);
        return;
      }
      updating = true;
      $("updActionBtn").disabled = true;
      scope.__onNativeUpdateProgress(6, "正在连接 GitHub 下载新版本…", `v${latestInfo.version}`, false);
      scope.webkit.messageHandlers.appUpdate.postMessage({
        url: latestInfo.macZipUrl,
        version: latestInfo.version,
      });
      return;
    }
    if (isHttpPwa()) {
      updating = true;
      $("updActionBtn").disabled = true;
      scope.__onNativeUpdateProgress(60, "正在清理旧缓存并切换至最新版本…", "曲谱与练习日历完整保留", false);
      try {
        if (swReg?.waiting) swReg.waiting.postMessage({ type: "SKIP_WAITING" });
        if ("caches" in scope) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch {}
      setTimeout(() => scope.location.reload(), 350);
      return;
    }
    window.open(latestInfo.htmlUrl, "_blank", "noopener");
  }

  function initIosInstallBanner() {
    const bar = $("iosInstallBar");
    if (!bar) return;
    const ua = navigator.userAgent || "";
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
    const dismissed = localStorage.getItem("xy.iosBannerDismissed") === "1";
    if (isIos && !isStandalone && !dismissed && isHttpPwa()) {
      bar.hidden = false;
    }
    $("iosBannerClose")?.addEventListener("click", () => {
      bar.hidden = true;
      localStorage.setItem("xy.iosBannerDismissed", "1");
    });
  }

  function registerPwaServiceWorker() {
    if (isNativeMac() || !isHttpPwa() || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        swReg = reg;
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              // A brand new PWA bundle just finished caching in background!
              latestInfo = {
                version: "新版已就绪",
                notes: "检测到新版「弦音」已在后台下载完成，点下方按钮 1 秒切换，曲谱与日历完整保留。",
                macZipUrl: "",
                htmlUrl: `https://github.com/${REPO}/releases/latest`,
                isPwaHot: true,
              };
              const btn = $("updateNavBtn");
              const lbl = $("updateNavLabel");
              if (btn && lbl) {
                btn.classList.add("has-update");
                lbl.textContent = "⬆ 点此升级";
              }
              scope.toast?.("✨ 发现新版本，点右上角「⬆ 点此升级」立即刷新", 5200);
            }
          });
        });
      })
      .catch(() => {});
  }

  function init() {
    updateNavBadge();
    initIosInstallBanner();
    registerPwaServiceWorker();

    // Hide desktop-only LAN bridge button on iOS/iPadOS/mobile browsers where local Python OMR server isn't hosted
    const lanBtn = $("lanBridgeBtn");
    if (lanBtn && !isNativeMac() && window.innerWidth <= 1024 && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
      lanBtn.hidden = true;
    }

    $("updateNavBtn")?.addEventListener("click", () => {
      if (latestInfo && cmpVer(latestInfo.version, CURRENT_VERSION) > 0) openUpdateModal();
      else {
        scope.toast?.("正在检查是否有新版本…", 2000);
        checkForUpdates({ silent: false });
      }
    });
    $("updCloseBtn")?.addEventListener("click", () => $("updateModal")?.close());
    $("updCheckAgainBtn")?.addEventListener("click", () => checkForUpdates({ silent: false }));
    $("updActionBtn")?.addEventListener("click", () => triggerInstallUpdate());

    // Silent background update check 2.5s after launch
    setTimeout(() => checkForUpdates({ silent: true }), 2500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  scope.AppUpdater = { checkForUpdates, openUpdateModal, CURRENT_VERSION };
})(window);
