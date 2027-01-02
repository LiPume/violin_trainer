package com.lzx.violintrainer.audio

import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * Multi-device Cloud Sync client for Violin Trainer 3.0.
 * Syncs scores (MusicXML) and daily practice records with the desktop edition via the user's sync server.
 */
object CloudSync {

    data class Config(
        val serverUrl: String,
        val account: String,
        val token: String,
        val lastSync: Long,
        val lastSyncLabel: String
    ) {
        val loggedIn: Boolean get() = serverUrl.isNotBlank() && account.isNotBlank() && token.isNotBlank()
    }

    data class LocalScorePayload(
        val id: String,
        val title: String,
        val xml: String,
        val updatedAt: Long,
        val deleted: Boolean = false
    )

    data class RemoteScoreItem(
        val id: String,
        val title: String,
        val xml: String,
        val updatedAt: Long,
        val deleted: Boolean
    )

    data class SyncOutcome(
        val ok: Boolean,
        val importedScores: List<RemoteScoreItem> = emptyList(),
        val mergedDays: Int = 0,
        val error: String = ""
    )

    const val DEFAULT_SERVER_URL = "https://8.217.211.34/violin-api"

    fun loadConfig(prefs: SharedPreferences, defaultUrl: String = DEFAULT_SERVER_URL): Config {
        return Config(
            serverUrl = (prefs.getString("sync_server", "") ?: "").ifBlank { defaultUrl.ifBlank { DEFAULT_SERVER_URL } }.trim(),
            account = (prefs.getString("sync_account", "") ?: "").trim(),
            token = (prefs.getString("sync_token", "") ?: "").trim(),
            lastSync = prefs.getLong("sync_last_ts", 0L),
            lastSyncLabel = prefs.getString("sync_last_lbl", "") ?: ""
        )
    }

    fun saveConfig(prefs: SharedPreferences, cfg: Config) {
        prefs.edit()
            .putString("sync_server", cfg.serverUrl)
            .putString("sync_account", cfg.account)
            .putString("sync_token", cfg.token)
            .putLong("sync_last_ts", cfg.lastSync)
            .putString("sync_last_lbl", cfg.lastSyncLabel)
            .apply()
    }

    fun logout(prefs: SharedPreferences) {
        prefs.edit()
            .remove("sync_token")
            .remove("sync_last_ts")
            .remove("sync_last_lbl")
            .apply()
    }

    fun maskAccount(account: String): String {
        val s = account.trim()
        return if (s.length == 11 && s.all { it.isDigit() }) s.take(3) + "****" + s.takeLast(4) else s
    }

    fun stableSyncId(title: String): String {
        var h = 2166136261L
        val s = title.trim().ifEmpty { "piece" }
        for (ch in s) {
            h = (h xor ch.code.toLong()) and 0xFFFFFFFFL
            h = (h * 16777619L) and 0xFFFFFFFFL
        }
        return "xy_" + h.toString(36)
    }

    private fun apiCall(
        baseUrl: String,
        path: String,
        method: String = "GET",
        token: String = "",
        body: JSONObject? = null
    ): JSONObject {
        val clean = baseUrl.trim().trimEnd('/')
        require(clean.startsWith("http://") || clean.startsWith("https://")) {
            "请填写有效的同步服务器地址（以 https:// 或 http:// 开头）"
        }
        val conn = (URL(clean + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 8000
            readTimeout = 20000
            if (token.isNotBlank()) setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        if (body != null) {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
        val obj = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
        if (code == 401) {
            error(obj.optString("error", "登录已过期，请重新登录"))
        }
        if (code == 404) {
            error("云端同步服务尚未在该服务器部署启动（404）")
        }
        if (code !in 200..299 || !obj.optBoolean("ok", true)) {
            error(obj.optString("error", "服务器异常 (HTTP $code)"))
        }
        return obj
    }

    fun checkHealth(baseUrl: String): Boolean {
        val clean = baseUrl.trim().trimEnd('/')
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) return false
        return runCatching {
            val res = apiCall(clean, "/health", "GET", "", null)
            res.optBoolean("ok", true)
        }.getOrDefault(false)
    }

    fun login(
        prefs: SharedPreferences,
        serverUrl: String,
        account: String,
        password: String,
        register: Boolean = false
    ): Config {
        val clean = serverUrl.trim().trimEnd('/')
        val body = JSONObject().apply {
            put("account", account.trim())
            put("password", password)
        }
        val res = apiCall(clean, if (register) "/auth/register" else "/auth/login", "POST", "", body)
        val cfg = Config(
            serverUrl = clean,
            account = res.optString("account", account.trim()),
            token = res.optString("token", ""),
            lastSync = 0L,
            lastSyncLabel = ""
        )
        require(cfg.token.isNotBlank()) { "服务器未返回有效登录凭证" }
        saveConfig(prefs, cfg)
        return cfg
    }

    private fun collectDaysFromPrefs(prefs: SharedPreferences): JSONArray {
        val arr = JSONArray()
        val seenDays = mutableSetOf<String>()
        for (k in prefs.all.keys) {
            if (k.startsWith("day-") && k.length == 14) seenDays.add(k.substring(4))
            else if (k.startsWith("day-") && k.endsWith("-note") && k.length == 19) seenDays.add(k.substring(4, 14))
        }
        for (day in seenDays) {
            val rawLines = (prefs.getString("day-$day", "") ?: "").lines().map { it.trim() }.filter { it.isNotEmpty() }
            val note = (prefs.getString("day-$day-note", "") ?: "").trim()
            if (rawLines.isEmpty() && note.isEmpty()) continue
            val payload = JSONObject().apply {
                put("sessions", JSONArray(rawLines))
                put("stats", JSONArray())
                put("note", note)
            }
            arr.put(JSONObject().apply {
                put("day", day)
                put("payload", payload)
                put("updatedAt", prefs.getLong("day-ts-$day", System.currentTimeMillis()))
            })
        }
        return arr
    }

    private fun mergeDaysIntoPrefs(prefs: SharedPreferences, remoteDays: JSONArray): Int {
        var count = 0
        val ed = prefs.edit()
        for (i in 0 until remoteDays.length()) {
            val item = remoteDays.optJSONObject(i) ?: continue
            val day = item.optString("day", "")
            if (day.length != 10) continue
            val payload = item.optJSONObject("payload") ?: continue

            val mergedLines = LinkedHashSet<String>()
            (prefs.getString("day-$day", "") ?: "").lines().map { it.trim() }.filter { it.isNotEmpty() }
                .forEach { mergedLines.add(it) }
            val rSessions = payload.optJSONArray("sessions")
            if (rSessions != null) {
                for (j in 0 until rSessions.length()) {
                    val line = rSessions.optString(j, "").trim()
                    if (line.isNotEmpty()) mergedLines.add(line)
                }
            }
            if (mergedLines.isNotEmpty()) {
                ed.putString("day-$day", mergedLines.joinToString("\n").takeLast(4000))
                val prevCnt = prefs.getInt("cnt-$day", 0)
                if (mergedLines.size > prevCnt) ed.putInt("cnt-$day", mergedLines.size)
            }

            val rNote = payload.optString("note", "").trim()
            if (rNote.isNotEmpty()) {
                val curNote = (prefs.getString("day-$day-note", "") ?: "").trim()
                if (curNote.isEmpty() || rNote.length >= curNote.length) {
                    ed.putString("day-$day-note", rNote)
                }
            }
            ed.putLong("day-ts-$day", maxOf(prefs.getLong("day-ts-$day", 0L), item.optLong("updatedAt", 0L)))
            count++
        }
        ed.apply()
        return count
    }

    fun syncNow(
        prefs: SharedPreferences,
        importedDir: File,
        localScores: List<LocalScorePayload>,
        defaultUrl: String = ""
    ): SyncOutcome {
        val cfg = loadConfig(prefs, defaultUrl)
        if (!cfg.loggedIn) return SyncOutcome(false, error = "尚未登录云同步账号")
        return runCatching {
            val scoreArr = JSONArray()
            for (sc in localScores) {
                scoreArr.put(JSONObject().apply {
                    put("id", sc.id)
                    put("title", sc.title)
                    put("folder", "")
                    put("starred", false)
                    put("musicxml", sc.xml)
                    put("updatedAt", sc.updatedAt)
                    put("deleted", sc.deleted)
                })
            }
            val pushBody = JSONObject().apply {
                put("scores", scoreArr)
                put("days", collectDaysFromPrefs(prefs))
            }
            apiCall(cfg.serverUrl, "/sync/push", "POST", cfg.token, pushBody)

            val pulled = apiCall(cfg.serverUrl, "/sync/pull?since=${cfg.lastSync}", "GET", cfg.token, null)
            val remoteArr = pulled.optJSONArray("scores") ?: JSONArray()
            val remoteList = mutableListOf<RemoteScoreItem>()
            for (i in 0 until remoteArr.length()) {
                val o = remoteArr.optJSONObject(i) ?: continue
                val id = o.optString("id", "").trim()
                if (id.isEmpty()) continue
                remoteList.add(
                    RemoteScoreItem(
                        id = id,
                        title = o.optString("title", "云端曲谱"),
                        xml = o.optString("musicxml", ""),
                        updatedAt = o.optLong("updatedAt", System.currentTimeMillis()),
                        deleted = o.optBoolean("deleted", false)
                    )
                )
            }
            val remoteDays = pulled.optJSONArray("days") ?: JSONArray()
            val mergedDays = mergeDaysIntoPrefs(prefs, remoteDays)

            val timeLabel = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm"))
            saveConfig(
                prefs,
                cfg.copy(
                    lastSync = pulled.optLong("serverTime", System.currentTimeMillis()),
                    lastSyncLabel = timeLabel
                )
            )
            SyncOutcome(ok = true, importedScores = remoteList, mergedDays = mergedDays)
        }.getOrElse { err ->
            if ((err.message ?: "").contains("过期")) logout(prefs)
            SyncOutcome(ok = false, error = err.message ?: "同步失败")
        }
    }
}
