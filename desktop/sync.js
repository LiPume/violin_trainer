/* Violin Trainer 3.0 — Multi-device Cloud Sync Client (Mac <-> Android <-> Self-hosted Server).
 * Syncs scores (MusicXML + folder + starred + soft deletes) and practice calendar records automatically.
 */
(function (scope) {
  "use strict";

  const STORE_KEY = "xy.cloudSync.v1";

  function loadCfg() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      return {
        serverUrl: saved.serverUrl || window.__DEFAULT_SYNC_URL || "",
        account: saved.account || "",
        token: saved.token || "",
        lastSync: Number(saved.lastSync || 0),
        lastSyncLabel: saved.lastSyncLabel || "",
      };
    } catch {
      return { serverUrl: window.__DEFAULT_SYNC_URL || "", account: "", token: "", lastSync: 0, lastSyncLabel: "" };
    }
  }

  let cfg = loadCfg();
  let syncing = false;
  let debounceTimer = null;

  function saveCfg() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(cfg));
    } catch {}
  }

  function cleanBase(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  async function api(path, { method = "GET", body = null, baseUrl = cfg.serverUrl, token = cfg.token } = {}) {
    const base = cleanBase(baseUrl);
    if (!base || !/^https?:\/\//i.test(base)) throw new Error("请填写有效的同步服务器地址（以 https:// 或 http:// 开头）");
    const headers = {};
    if (body !== null) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = "Bearer " + token;
    const resp = await fetch(base + path, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(18000),
    });
    const json = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      cfg.token = "";
      saveCfg();
      throw new Error(json.error || "登录状态已过期，请重新登录");
    }
    if (!resp.ok || json.ok === false) {
      throw new Error(json.error || `服务器返回异常 (${resp.status})`);
    }
    return json;
  }

  function isLoggedIn() {
    return !!(cfg.serverUrl && cfg.account && cfg.token);
  }

  function maskAccount(acc) {
    const s = String(acc || "");
    if (s.length === 11 && /^\d+$/.test(s)) return s.slice(0, 3) + "****" + s.slice(7);
    return s;
  }

  async function checkHealth(baseUrl = cfg.serverUrl) {
    try {
      const res = await api("/health", { baseUrl, token: "" });
      return !!res.ok;
    } catch {
      return false;
    }
  }

  async function login({ serverUrl, account, password, register = false }) {
    const base = cleanBase(serverUrl);
    const res = await api(register ? "/auth/register" : "/auth/login", {
      method: "POST",
      baseUrl: base,
      token: "",
      body: { account: account.trim(), password },
    });
    cfg.serverUrl = base;
    cfg.account = res.account;
    cfg.token = res.token;
    cfg.lastSync = 0; // trigger full initial merge upon login
    saveCfg();
    return res;
  }

  function logout() {
    cfg.token = "";
    cfg.lastSync = 0;
    cfg.lastSyncLabel = "";
    saveCfg();
  }

  function collectCalendarDays() {
    const days = [];
    for (const k of Object.keys(localStorage)) {
      if (!/^practice-\d{4}-\d\d-\d\d$/.test(k)) continue;
      try {
        const day = k.slice(9);
        const payload = JSON.parse(localStorage.getItem(k) || "{}");
        if ((payload.stats && payload.stats.length) || (payload.sessions && payload.sessions.length) || payload.note) {
          days.push({ day, payload, updatedAt: Number(payload._updatedAt || Date.now()) });
        }
      } catch {}
    }
    return days;
  }

  function applyPulledDays(remoteDays) {
    let changed = 0;
    for (const item of remoteDays || []) {
      const k = "practice-" + item.day;
      let local = {};
      try {
        local = JSON.parse(localStorage.getItem(k) || "{}");
      } catch {}
      const seenStats = new Map();
      for (const st of [...(local.stats || []), ...(item.payload?.stats || [])]) {
        if (!st || typeof st !== "object") continue;
        seenStats.set(`${st.time || ""}|${st.piece || ""}|${st.durationSec || ""}`, st);
      }
      const sessions = Array.from(new Set([...(local.sessions || []), ...(item.payload?.sessions || [])]));
      const note = (item.payload?.note || "").trim() || (local.note || "").trim();
      const merged = {
        stats: Array.from(seenStats.values()),
        sessions,
        note,
        _updatedAt: Math.max(Number(local._updatedAt || 0), Number(item.updatedAt || 0)),
      };
      localStorage.setItem(k, JSON.stringify(merged));
      changed++;
    }
    return changed;
  }

  /**
   * Perform full two-way incremental sync with the cloud server.
   * hooks: { getLocalPieces(), applyRemoteScores(scores), getPrefs(), applyPrefs(prefs), onStatusChange() }
   */
  async function syncNow(hooks = {}, { silent = false } = {}) {
    if (!isLoggedIn() || syncing) return null;
    syncing = true;
    hooks.onStatusChange?.("syncing");
    try {
      // 1. Push local scores, calendar & folders
      const localScores = hooks.getLocalScores ? hooks.getLocalScores() : [];
      const localDays = collectCalendarDays();
      const prefs = hooks.getPrefs ? hooks.getPrefs() : {};
      await api("/sync/push", {
        method: "POST",
        body: { scores: localScores, days: localDays, prefs, prefsUpdatedAt: Date.now() },
      });

      // 2. Pull any updates from other devices (e.g. phone or another computer)
      const pulled = await api(`/sync/pull?since=${cfg.lastSync || 0}`);
      let importedCount = 0;
      if (pulled.scores && pulled.scores.length && hooks.applyRemoteScores) {
        importedCount = hooks.applyRemoteScores(pulled.scores);
      }
      if (pulled.days && pulled.days.length) {
        applyPulledDays(pulled.days);
      }
      if (pulled.prefs && hooks.applyPrefs) {
        hooks.applyPrefs(pulled.prefs);
      }

      cfg.lastSync = pulled.serverTime || Date.now();
      const t = new Date();
      cfg.lastSyncLabel = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
      saveCfg();
      hooks.onStatusChange?.("ok");
      if (!silent && scope.toast) {
        scope.toast(
          importedCount > 0 ? `云端同步完成 · 更新了 ${importedCount} 首曲谱与日历` : "云端同步完成 · 手机与电脑数据已一致",
          3200
        );
      }
      return { ok: true, importedCount, remoteScores: pulled.scores?.length || 0, remoteDays: pulled.days?.length || 0 };
    } catch (err) {
      hooks.onStatusChange?.("err", err.message);
      if (!silent && scope.toast) scope.toast("云同步失败：" + err.message, 4200);
      return { ok: false, error: err.message };
    } finally {
      syncing = false;
    }
  }

  function scheduleAutoSync(hooks) {
    if (!isLoggedIn()) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => syncNow(hooks, { silent: true }), 2500);
  }

  scope.CloudSync = {
    getConfig: () => ({ ...cfg }),
    isLoggedIn,
    maskAccount,
    checkHealth,
    login,
    logout,
    syncNow,
    scheduleAutoSync,
  };
})(window);
