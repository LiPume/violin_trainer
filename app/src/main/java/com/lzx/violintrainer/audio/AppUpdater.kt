package com.lzx.violintrainer.audio

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * In-app updater for Android: checks GitHub Releases, downloads latest APK with live progress,
 * and hands off cleanly to Android's system package installer via ApkFileProvider.
 */
object AppUpdater {
    const val CURRENT_VERSION = "3.1.0"
    private const val LATEST_API = "https://api.github.com/repos/LiPume/violin_trainer/releases/latest"

    data class ReleaseInfo(
        val version: String,
        val notes: String,
        val apkUrl: String,
        val htmlUrl: String
    ) {
        val isNewer: Boolean get() = compareVersions(version, CURRENT_VERSION) > 0
    }

    fun compareVersions(a: String, b: String): Int {
        val pa = a.trim().removePrefix("v").removePrefix("V").split(".").map { it.toIntOrNull() ?: 0 }
        val pb = b.trim().removePrefix("v").removePrefix("V").split(".").map { it.toIntOrNull() ?: 0 }
        val len = maxOf(pa.size, pb.size)
        for (i in 0 until len) {
            val d = (pa.getOrElse(i) { 0 }) - (pb.getOrElse(i) { 0 })
            if (d != 0) return d
        }
        return 0
    }

    fun checkLatest(): ReleaseInfo {
        val conn = (URL(LATEST_API).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8000
            readTimeout = 12000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "ViolinTrainer-Android/$CURRENT_VERSION")
        }
        val code = conn.responseCode
        if (code !in 200..299) error("检查更新失败 (HTTP $code)")
        val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        val obj = JSONObject(body)
        val tag = obj.optString("tag_name", "").trim().removePrefix("v").removePrefix("V")
        require(tag.isNotEmpty()) { "未获取到最新版本号" }
        val assets = obj.optJSONArray("assets")
        var apkUrl = ""
        if (assets != null) {
            for (i in 0 until assets.length()) {
                val a = assets.optJSONObject(i) ?: continue
                val name = a.optString("name", "")
                if (name.startsWith("ViolinTrainer-") && name.endsWith(".apk")) {
                    apkUrl = a.optString("browser_download_url", "")
                    break
                }
            }
        }
        val rawNotes = obj.optString("body", "").replace(Regex("^#+\\s*", RegexOption.MULTILINE), "").replace("**", "").trim()
        val notes = if (rawNotes.length > 500) rawNotes.take(500) + "…" else rawNotes.ifBlank { "性能优化与功能升级。" }
        return ReleaseInfo(
            version = tag,
            notes = notes,
            apkUrl = apkUrl,
            htmlUrl = obj.optString("html_url", "https://github.com/LiPume/violin_trainer/releases/latest")
        )
    }

    fun downloadApk(urlStr: String, destFile: File, onProgress: (Int, String) -> Unit) {
        require(urlStr.startsWith("https://github.com/LiPume/violin_trainer/releases/")) {
            "仅允许从官方 Release 下载安装包"
        }
        destFile.parentFile?.mkdirs()
        val tmp = File(destFile.parentFile, "update.apk.part")
        var curUrl = urlStr
        var conn: HttpURLConnection? = null
        // Follow up to 5 HTTP redirects (GitHub -> release-assets CDN)
        repeat(5) {
            val c = (URL(curUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 12000
                readTimeout = 45000
                setRequestProperty("User-Agent", "ViolinTrainer-Android/$CURRENT_VERSION")
            }
            val code = c.responseCode
            if (code in 301..308) {
                val loc = c.getHeaderField("Location") ?: error("下载重定向异常")
                c.disconnect()
                curUrl = loc
            } else {
                conn = c
                return@repeat
            }
        }
        val active = conn ?: error("下载重定向次数过多")
        if (active.responseCode !in 200..299) {
            val rc = active.responseCode
            active.disconnect()
            error("下载安装包失败 (HTTP $rc)")
        }
        val total = active.contentLengthLong
        active.inputStream.use { input ->
            FileOutputStream(tmp).use { output ->
                val buf = ByteArray(16 * 1024)
                var done = 0L
                var lastPct = -1
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    output.write(buf, 0, n)
                    done += n
                    val pct = if (total > 0) ((done * 100L) / total).toInt().coerceIn(2, 99) else 50
                    if (pct != lastPct) {
                        lastPct = pct
                        val detail = if (total > 0) "%.1f / %.1f MB".format(done / 1048576.0, total / 1048576.0)
                        else "%.1f MB".format(done / 1048576.0)
                        onProgress(pct, detail)
                    }
                }
            }
        }
        active.disconnect()
        if (destFile.exists()) destFile.delete()
        require(tmp.renameTo(destFile)) { "保存更新包失败" }
        onProgress(100, "下载完成，准备安装")
    }

    fun canInstallPackages(activity: Activity): Boolean =
        activity.packageManager.canRequestPackageInstalls()

    fun openInstallPermissionSettings(activity: Activity) {
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName))
        activity.startActivity(intent)
    }

    fun launchInstaller(activity: Activity) {
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(ApkFileProvider.UPDATE_URI, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(intent)
    }
}
