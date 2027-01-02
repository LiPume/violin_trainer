package com.lzx.violintrainer.ui

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.*
import com.lzx.violintrainer.audio.*
import com.lzx.violintrainer.ui.theme.*
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.*

class MainScreen(private val host: Activity) : LinearLayout(host) {
    private val prefs = host.getSharedPreferences("practice", Context.MODE_PRIVATE)
    private val input = AudioInputManager(host)
    private val output = Output()
    private val io = Executors.newSingleThreadExecutor()
    private val font = Typeface.createFromAsset(host.assets, "Bravura.otf")

    private fun asset(file: String) = host.assets.open(file).bufferedReader().use { it.readText() }
    private fun importedDir() = File(host.noBackupFilesDir, "library").apply { mkdirs() }
    private val defaultSyncUrl: String = runCatching { asset("library/sync_default.txt").trim() }.getOrDefault("")
    private var initialCloudSyncDone = false
    private var initialUpdateChecked = false
    private var availableUpdate: AppUpdater.ReleaseInfo? = null
    private var pendingUpdateInstall = false
    private var syncingCloud = false
    private var authSkipped: Boolean
        get() = prefs.getBoolean("auth_skipped", false)
        set(v) { prefs.edit().putBoolean("auth_skipped", v).apply() }
    private var authRegistering = false
    private var authConnState = "checking" // "checking" | "online" | "offline"
    private var authConnChecked = false
    private var authBusy = false
    private var authErrorText = ""
    private var authAccountDraft = ""
    private var authServerExpanded = false
    private var taskActive = false
    private var taskPct = 0
    private var taskStage = ""
    private var taskDetail = ""
    private var taskBanner: LinearLayout? = null
    private var taskLabel: TextView? = null
    private var taskBar: ProgressBar? = null

    private val scores = buildList<Score> {
        runCatching { host.assets.list("library") }.getOrNull().orEmpty()
            .filter { it.endsWith(".musicxml") || it.endsWith(".xml") }
            .sorted()
            .forEach { fn ->
                runCatching {
                    val text = asset("library/$fn")
                    importScore(text, "lib-${fn.substringBeforeLast('.')}", fn.substringBeforeLast('.'))
                }.getOrNull()?.let { add(it) }
            }
        importedDir().listFiles()?.filter { it.extension == "xml" }?.sortedByDescending { it.lastModified() }
            ?.take(200)?.forEach { file ->
                runCatching { importScore(file.readText(), file.nameWithoutExtension) }.getOrNull()?.let { add(it) }
            }
        add(score("Ode", "欢乐颂", asset("ode_to_joy.csv")))
        val drills = asset("kreutzer.csv")
        listOf("分弓", "连弓", "混合节奏", "长音与揉弦").forEachIndexed { i, title ->
            add(score("ABCD"[i].toString(), "克莱采尔 · $title", drills))
        }
    }.toMutableList()

    // Core persisted preferences
    private var tune = prefs.getInt("mode", -1) // default full chromatic!
    private var showSolfege = prefs.getBoolean("show_solfege", false)
    private var rehearsal = prefs.getBoolean("rehearsal", false)
    private var tolerance = prefs.getInt("tolerance", 10)
    private var ref = prefs.getInt("ref", 442)
    private var page = 0 // 0=调音, 1=节拍, 2=音阶, 3=练琴, 4=日历
    private var bpm = prefs.getInt("bpm", 96)
    private var beats = prefs.getInt("beats", 4)
    private var choice = prefs.getInt("score", 0).coerceIn(scores.indices)
    private var drill: Score? = null
    private val song get() = drill ?: scores[choice]
    private var speed = prefs.getInt(song.id, song.tempo)
    private var tempoFollow = prefs.getBoolean("tempo_follow", true) // default: steady BPM-guided cursor
    private var clickEnabled = prefs.getBoolean("guide", true)
    private var omrServerUrl: String
        get() = prefs.getString("omr_server_url", "") ?: ""
        set(v) { prefs.edit().putString("omr_server_url", v.trim()).apply() }

    // Scale companion state
    private var scalePattern = Scales.Pattern.entries.getOrElse(prefs.getInt("scale_pat", 0)) { Scales.Pattern.MAJOR }
    private var scaleKeyIdx = prefs.getInt("scale_key", 0)
    private var scaleOctaves = prefs.getInt("scale_oct", 1).coerceIn(1, 2)
    private var scaleBpm = prefs.getInt("scale_bpm", 60).coerceIn(36, 160)
    private var scaleMode = 0 // 0=idle, 1=playAlong, 2=drone
    private val scalePool get() = if (scalePattern == Scales.Pattern.MINOR_MELODIC || scalePattern == Scales.Pattern.MINOR_NATURAL) Scales.minorKeys else Scales.majorKeys
    private val currentScaleKey get() = scalePool[scaleKeyIdx.coerceIn(scalePool.indices)]

    private var live = false
    private var tunerPaused = false
    private var metro = false
    private var running = false
    private var recording = false
    private var pausedRec = false
    private var saving = false
    private var playing = false
    private var active = false
    private var closed = false
    private var token = 0
    private var repeatToken = 0
    private var requesting = false
    private var askedInitialMic = false
    private var afterPermission: (() -> Unit)? = null
    private var pendingCameraUri: Uri? = null

    private var reviewMode = false
    private var take: Take? = null
    private var report: Review? = null
    private var follower: ScoreFollower? = null
    private val rowViews = mutableListOf<Staff>()
    private val dots = mutableListOf<TextView>()
    private var dial = Dial(host)
    private lateinit var scroll: ScrollView
    private lateinit var body: LinearLayout
    private lateinit var footer: LinearLayout
    private lateinit var status: TextView
    private var livePitchBadge: TextView? = null
    private var startStop: TextView? = null
    private var pauseBtn: TextView? = null
    private var discardBtn: TextView? = null
    private var taps = mutableListOf<Long>()
    private var guideIndex = -1

    private var calMonth: YearMonth = YearMonth.now()
    private var calSelected: LocalDate = LocalDate.now()

    private val titles = listOf("调音", "节拍", "音阶", "练琴", "日历")
    private val maxWidth get() = min(540, (resources.displayMetrics.widthPixels / resources.displayMetrics.density).toInt())
    private val contentWidth get() = maxWidth - 28

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setBackgroundColor(Paper)
    }

    private fun message(value: String) = Toast.makeText(host, value, Toast.LENGTH_SHORT).show()
    private fun saveInt(key: String, value: Int) { prefs.edit().putInt(key, value).apply() }
    private fun awake() { keepScreenOn = live || metro || recording || playing || scaleMode != 0 }

    private fun shouldShowAuthGate(): Boolean =
        !CloudSync.loadConfig(prefs, defaultSyncUrl).loggedIn && !authSkipped

    fun resume() {
        active = true
        if (requesting) return
        if (!shouldShowAuthGate() && page == 0 && !tunerPaused) {
            if (input.hasPermission()) live = true
            else if (!askedInitialMic) {
                askedInitialMic = true
                requireMic { live = true; show() }
            }
        }
        show()
        afterPermission?.let { afterPermission = null; it() }
        if (!initialCloudSyncDone && CloudSync.loadConfig(prefs, defaultSyncUrl).loggedIn) {
            initialCloudSyncDone = true
            triggerCloudSync(silent = true)
        }
        if (!initialUpdateChecked) {
            initialUpdateChecked = true
            checkAppUpdate(silent = true)
        }
        if (pendingUpdateInstall && AppUpdater.canInstallPackages(host)) {
            pendingUpdateInstall = false
            runCatching { AppUpdater.launchInstaller(host) }
        }
    }

    fun pause() {
        active = false
        if (recording) finishTake()
        stopSound()
    }

    fun close() {
        closed = true
        input.close()
        output.close()
        io.shutdown()
    }

    private fun stopSound() {
        input.stopListening()
        output.stop()
        running = false
        live = false
        metro = false
        playing = false
        pausedRec = false
        scaleMode = 0
        awake()
    }

    private fun requireMic(launch: () -> Unit) {
        if (input.hasPermission()) { launch(); return }
        afterPermission = launch
        requesting = true
        host.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 31)
    }

    fun permissionResult() {
        requesting = false
        if (!input.hasPermission()) {
            afterPermission = null
            AlertDialog.Builder(host).setTitle("需要麦克风权限")
                .setMessage("调音、音阶测准和录音跟谱需要使用麦克风。您也可以直接看谱、听音阶示范与使用节拍器。")
                .setNegativeButton("取消", null)
                .setPositiveButton("打开设置") { _, _ ->
                    host.startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + host.packageName))
                    )
                }.show()
        }
        if (active) resume()
    }

    private fun settingsDialog() {
        if (recording || saving || playing) return
        val picker = NumberPicker(host).apply { minValue = 400; maxValue = 480; value = ref; wrapSelectorWheel = false }
        AlertDialog.Builder(host).setTitle("标准音 A4 (Hz)")
            .setView(picker)
            .setNegativeButton("取消", null)
            .setNeutralButton("更多设置") { _, _ -> extraSettingsDialog() }
            .setPositiveButton("确定") { _, _ ->
                picker.clearFocus()
                ref = picker.value
                saveInt("ref", ref)
                show()
            }.show()
    }

    private fun extraSettingsDialog() {
        val updLabel = availableUpdate?.let {
            if (it.isNewer) "⬆️ 立即升级到 v${it.version}（有新版本）" else "🔄 检查应用更新 (当前 v${AppUpdater.CURRENT_VERSION})"
        } ?: "🔄 检查应用更新 (当前 v${AppUpdater.CURRENT_VERSION})"
        val items = arrayOf(
            updLabel,
            "☁️ 个人云同步账户（电脑 ⇄ 手机互通）",
            "📡 配置电脑高精度引擎（本机离线 vs 连电脑区别）",
            "开源许可与版本信息 (v${AppUpdater.CURRENT_VERSION})"
        )
        AlertDialog.Builder(host).setTitle("弦音 ${AppUpdater.CURRENT_VERSION} 设置").setItems(items) { _, i ->
            when (i) {
                0 -> {
                    val u = availableUpdate
                    if (u != null && u.isNewer) showUpdateDialog(u) else checkAppUpdate(silent = false)
                }
                1 -> showCloudSyncDialog()
                2 -> showEngineCompareDialog()
                else -> showLicenses()
            }
        }.show()
    }

    private fun checkAppUpdate(silent: Boolean) {
        if (!silent) message("正在检查是否有新版本…")
        io.execute {
            val res = runCatching { AppUpdater.checkLatest() }
            post {
                if (closed) return@post
                val info = res.getOrNull()
                if (info != null) {
                    availableUpdate = info
                    if (info.isNewer) {
                        show()
                        if (!silent) showUpdateDialog(info)
                    } else if (!silent) {
                        AlertDialog.Builder(host)
                            .setTitle("✅ 当前已是最新版本")
                            .setMessage("当前版本：v${AppUpdater.CURRENT_VERSION}\n最新版本：v${info.version}")
                            .setPositiveButton("知道了", null)
                            .show()
                    }
                } else if (!silent) {
                    message("检查更新失败：${res.exceptionOrNull()?.message ?: "请检查网络"}")
                }
            }
        }
    }

    private fun showUpdateDialog(info: AppUpdater.ReleaseInfo) {
        val msg = buildString {
            append("当前版本：v${AppUpdater.CURRENT_VERSION} → 最新版：v${info.version}\n\n")
            append(info.notes)
            append("\n\n更新将保留您的全部曲谱与练习日历记录。")
        }
        AlertDialog.Builder(host)
            .setTitle("✨ 发现新版本 v${info.version}")
            .setMessage(msg)
            .setNegativeButton("稍后再说", null)
            .setPositiveButton("⬇ 立即下载更新") { _, _ -> startApkUpdateDownload(info) }
            .show()
    }

    private fun startApkUpdateDownload(info: AppUpdater.ReleaseInfo) {
        if (info.apkUrl.isBlank()) {
            runCatching { host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.htmlUrl))) }
            return
        }
        val destFile = File(File(host.cacheDir, "updates"), "update.apk")
        updateTaskProgress(4, "正在下载新版弦音 v${info.version}…", "连接官方 Release")
        io.execute {
            val res = runCatching {
                AppUpdater.downloadApk(info.apkUrl, destFile) { pct, detail ->
                    updateTaskProgress(pct, "正在下载新版 v${info.version}…", detail)
                }
            }
            hideTaskProgress()
            post {
                if (closed) return@post
                if (res.isSuccess) {
                    if (AppUpdater.canInstallPackages(host)) {
                        runCatching { AppUpdater.launchInstaller(host) }
                            .onFailure { message("无法启动安装器：${it.message}") }
                    } else {
                        pendingUpdateInstall = true
                        AlertDialog.Builder(host)
                            .setTitle("开启应用内安装权限")
                            .setMessage("新版安装包已下载完毕。首次在应用内直接更新需要您打开一次「允许来自此来源的应用」开关，返回后将自动继续覆盖安装。")
                            .setNegativeButton("取消") { _, _ -> pendingUpdateInstall = false }
                            .setPositiveButton("去开启") { _, _ -> AppUpdater.openInstallPermissionSettings(host) }
                            .show()
                    }
                } else {
                    message("下载更新失败：${res.exceptionOrNull()?.message ?: "请检查网络"}")
                }
            }
        }
    }

    private fun showEngineCompareDialog() {
        val connected = omrServerUrl.isNotBlank()
        val msg = buildString {
            append("【手机本机离线模式】\n")
            append("• 无需联网、不依赖电脑，直接拍清晰的黑白印刷谱即可识别。\n")
            append("• 局限：不支持抖音/B站链接转谱，遇到手写指法或复杂 PDF 准确率有限。\n\n")
            append("【连接电脑高精度 AI 引擎】\n")
            append("• 同一 Wi-Fi 下调用电脑端 AI 识谱（96–100% 准确），完美去手写笔记、支持多页 PDF，并支持抖音/B站视频贴谱与听音扒谱。\n\n")
            append(if (connected) "当前状态：已配置电脑地址 $omrServerUrl" else "当前状态：手机纯离线模式")
        }
        AlertDialog.Builder(host)
            .setTitle("本机离线 vs 连电脑有什么区别？")
            .setMessage(msg)
            .setPositiveButton(if (connected) "修改电脑地址" else "去连接电脑") { _, _ -> configureOmrServer() }
            .setNegativeButton("知道了", null)
            .show()
    }

    private fun configureOmrServer() {
        val box = host.stack().apply { pad(18, 10) }
        box.put(host.label("输入电脑端右上角「📡 手机连接」显示的局域网地址（例如 http://192.168.1.39:8766）。留空则使用手机本机离线扫谱。", 14, Muted))
        val edit = EditText(host).apply {
            hint = "http://192.168.x.x:8766"
            setText(omrServerUrl)
            isSingleLine = true
        }
        box.put(edit, top = 10)
        AlertDialog.Builder(host).setTitle("连接电脑高精度引擎").setView(box)
            .setNegativeButton("取消", null)
            .setNeutralButton("切回离线") { _, _ -> omrServerUrl = ""; show(); message("已切换为手机本机离线模式") }
            .setPositiveButton("保存") { _, _ ->
                omrServerUrl = edit.text.toString()
                show()
                message(if (omrServerUrl.isEmpty()) "已设为本机离线模式" else "已连接电脑高精度引擎")
            }.show()
    }

    private fun showLicenses() {
        val names = arrayOf("TarsosDSP 2.6.0 · GPL v3", "Bravura 乐谱字体 · SIL OFL", "弦音 3.0.0 新特性")
        AlertDialog.Builder(host).setTitle("弦音 3.0.0").setItems(names) { _, i ->
            val txt = when (i) {
                0 -> "Joren Six · github.com/JorenSix/TarsosDSP\n" + asset("TarsosDSP-LICENSE.txt")
                1 -> asset("Bravura-LICENSE.txt")
                else -> "弦音 3.0.0：全新紧凑多彩工作台、电脑⇄手机多端账户云同步（曲谱与练习日历自动互通）、实时百分比进度条、识别结果汇报卡、音视双模链接转谱、大字居中变绿调音盘、12 大调/7 小调音阶发声陪练与排练抗干扰近场引擎。"
            }
            AlertDialog.Builder(host).setTitle(names[i]).setMessage(txt).setPositiveButton("关闭", null).show()
        }.show()
    }

    private fun updateTaskProgress(pct: Int, stage: String, detail: String = "") {
        taskActive = true
        taskPct = pct.coerceIn(2, 100)
        taskStage = stage
        taskDetail = detail
        post {
            if (closed) return@post
            taskBanner?.visibility = VISIBLE
            taskLabel?.text = if (detail.isNotBlank()) "$stage ($taskPct%) · $detail" else "$stage ($taskPct%)"
            taskBar?.progress = taskPct
        }
    }

    private fun hideTaskProgress() {
        taskActive = false
        post {
            if (closed) return@post
            taskBanner?.visibility = GONE
        }
    }

    private fun showCloudSyncDialog() {
        val cfg = CloudSync.loadConfig(prefs, defaultSyncUrl)
        if (cfg.loggedIn) {
            val box = host.stack().apply { pad(18, 12) }
            box.put(host.label("账号：${CloudSync.maskAccount(cfg.account)}", 16, Navy, true).apply { gravity = Gravity.START })
            box.put(
                host.label(
                    "上次同步：${cfg.lastSyncLabel.ifBlank { "等待首次同步" }} · 自动同步曲谱与每日练琴打卡",
                    13, Green
                ).apply { gravity = Gravity.START },
                top = 6
            )
            AlertDialog.Builder(host)
                .setTitle("☁️ 云端账户已连接")
                .setView(box)
                .setPositiveButton("⟳ 立即双向同步") { _, _ -> triggerCloudSync(silent = false) }
                .setNeutralButton("退出账号") { _, _ ->
                    CloudSync.logout(prefs)
                    authSkipped = false
                    authConnChecked = false
                    stopSound()
                    show()
                    message("已退出云同步账号")
                }
                .setNegativeButton("关闭", null)
                .show()
            return
        }

        val box = host.stack().apply { pad(18, 10) }
        box.put(host.label("登录后，电脑端识别和修改的新谱、以及手机端的练习日历会自动双向互通。", 13, Muted).apply { gravity = Gravity.START })
        val accInput = EditText(host).apply {
            hint = "账号（手机号或用户名）"
            setText(cfg.account)
            isSingleLine = true
        }
        val pwdInput = EditText(host).apply {
            hint = "密码"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
        }
        val hasPresetServer = cfg.serverUrl.isNotBlank()
        val urlInput = EditText(host).apply {
            hint = "同步服务器地址 (https://.../violin-api)"
            setText(cfg.serverUrl)
            isSingleLine = true
            visibility = if (hasPresetServer) GONE else VISIBLE
        }
        box.put(accInput, top = 8)
        box.put(pwdInput, top = 6)
        if (hasPresetServer) {
            box.put(host.label("⚙ 更改自定义服务器", 12, Muted).apply {
                gravity = Gravity.START
                setOnClickListener { urlInput.visibility = if (urlInput.visibility == GONE) VISIBLE else GONE }
            }, top = 8)
        }
        box.put(urlInput, top = 6)

        fun doAuth(isRegister: Boolean) {
            val sUrl = urlInput.text.toString().trim()
            val acc = accInput.text.toString().trim()
            val pwd = pwdInput.text.toString()
            if (sUrl.isEmpty() || acc.isEmpty() || pwd.isEmpty()) {
                message("请填写服务器地址、账号和密码")
                return
            }
            message(if (isRegister) "正在注册账号…" else "正在登录云同步…")
            io.execute {
                val res = runCatching { CloudSync.login(prefs, sUrl, acc, pwd, isRegister) }
                post {
                    if (closed) return@post
                    if (res.isSuccess) {
                        message("登录成功，正在双向同步曲库与日历…")
                        show()
                        triggerCloudSync(silent = false)
                    } else {
                        message("登录失败：${res.exceptionOrNull()?.message ?: "请检查网络或账号密码"}")
                    }
                }
            }
        }

        AlertDialog.Builder(host)
            .setTitle("☁️ 登录弦音云同步")
            .setView(box)
            .setPositiveButton("登录并同步") { _, _ -> doAuth(false) }
            .setNeutralButton("注册新账号") { _, _ -> doAuth(true) }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun triggerCloudSync(silent: Boolean) {
        if (syncingCloud) return
        val cfg = CloudSync.loadConfig(prefs, defaultSyncUrl)
        if (!cfg.loggedIn) {
            if (!silent) showCloudSyncDialog()
            return
        }
        syncingCloud = true
        if (!silent) updateTaskProgress(35, "正在与云端双向同步曲谱与练习日历…", cfg.account)
        io.execute {
            val locals = mutableListOf<CloudSync.LocalScorePayload>()
            // Gather user imported XMLs
            importedDir().listFiles()?.filter { it.extension == "xml" }?.forEach { f ->
                runCatching {
                    val xml = f.readText()
                    val sc = importScore(xml, f.nameWithoutExtension)
                    val sid = if (f.nameWithoutExtension.startsWith("xy_")) f.nameWithoutExtension else CloudSync.stableSyncId(sc.title)
                    locals.add(CloudSync.LocalScorePayload(sid, sc.title, xml, f.lastModified()))
                }
            }
            // Gather preloaded personal library XMLs (if present in personal build)
            runCatching { host.assets.list("library") }.getOrNull().orEmpty()
                .filter { it.endsWith(".musicxml") || it.endsWith(".xml") }
                .forEach { fn ->
                    runCatching {
                        val xml = asset("library/$fn")
                        val title = fn.substringBeforeLast('.')
                        val sc = importScore(xml, "lib-$title", title)
                        val sid = CloudSync.stableSyncId(sc.title)
                        if (locals.none { it.id == sid }) {
                            locals.add(CloudSync.LocalScorePayload(sid, sc.title, xml, 1_700_000_000_000L))
                        }
                    }
                }

            val outcome = CloudSync.syncNow(prefs, importedDir(), locals, defaultSyncUrl)
            var updatedCount = 0
            if (outcome.ok) {
                for (item in outcome.importedScores) {
                    val safeId = item.id.replace(Regex("[^A-Za-z0-9_-]"), "_")
                    val targetFile = File(importedDir(), "$safeId.xml")
                    if (item.deleted) {
                        if (targetFile.exists()) { targetFile.delete(); updatedCount++ }
                        continue
                    }
                    if (!item.xml.contains("<score-partwise")) continue
                    if (targetFile.exists() && targetFile.lastModified() >= item.updatedAt) continue
                    runCatching {
                        importScore(item.xml, safeId, item.title)
                        targetFile.writeText(item.xml)
                        targetFile.setLastModified(item.updatedAt)
                        updatedCount++
                    }
                }
            }

            post {
                syncingCloud = false
                if (!silent) hideTaskProgress()
                if (closed) return@post
                if (outcome.ok) {
                    if (updatedCount > 0) reloadScoresFromDisk()
                    show()
                    if (!silent) {
                        message(
                            if (updatedCount > 0 || outcome.mergedDays > 0)
                                "同步完成 · 更新 $updatedCount 首曲谱、${outcome.mergedDays} 天练习记录"
                            else "同步完成 · 手机与电脑数据已一致"
                        )
                    }
                } else if (!silent) {
                    message("云同步失败：${outcome.error}")
                }
            }
        }
    }

    private fun reloadScoresFromDisk() {
        val currentId = scores.getOrNull(choice)?.id
        val rebuilt = buildList<Score> {
            val seenTitles = mutableSetOf<String>()
            importedDir().listFiles()?.filter { it.extension == "xml" }?.sortedByDescending { it.lastModified() }
                ?.take(200)?.forEach { file ->
                    runCatching { importScore(file.readText(), file.nameWithoutExtension) }.getOrNull()?.let {
                        seenTitles.add(it.title)
                        add(it)
                    }
                }
            runCatching { host.assets.list("library") }.getOrNull().orEmpty()
                .filter { it.endsWith(".musicxml") || it.endsWith(".xml") }
                .sorted()
                .forEach { fn ->
                    runCatching {
                        val text = asset("library/$fn")
                        importScore(text, "lib-${fn.substringBeforeLast('.')}", fn.substringBeforeLast('.'))
                    }.getOrNull()?.let { if (seenTitles.add(it.title)) add(it) }
                }
            add(score("Ode", "欢乐颂", asset("ode_to_joy.csv")))
            val drills = asset("kreutzer.csv")
            listOf("分弓", "连弓", "混合节奏", "长音与揉弦").forEachIndexed { i, title ->
                add(score("ABCD"[i].toString(), "克莱采尔 · $title", drills))
            }
        }
        scores.clear()
        scores.addAll(rebuilt)
        val idx = scores.indexOfFirst { it.id == currentId }
        choice = if (idx >= 0) idx else 0
    }

    private fun tabs() {
        val bar = host.stack(true).apply {
            setBackgroundColor(White)
            pad(8, 7)
        }
        titles.forEachIndexed { i, label ->
            val on = i == page
            bar.cell(
                host.action(
                    label,
                    if (on) Navy else White,
                    if (on) White else Muted,
                    14,
                    radius = 11
                ) {
                    if (i != page && !recording && !saving) {
                        stopSound()
                        page = i
                        reviewMode = false
                        if (page == 0 && !tunerPaused) {
                            if (input.hasPermission()) live = true
                            else requireMic { live = true; show() }
                        }
                        show()
                    } else if (recording) {
                        message("请先暂停或结束当前录音")
                    }
                },
                gap = 4
            )
        }
        put(bar)
    }

    private fun probeAuthServerHealth(serverUrl: String) {
        if (serverUrl.isBlank()) {
            authConnState = "offline"
            return
        }
        authConnState = "checking"
        io.execute {
            val ok = CloudSync.checkHealth(serverUrl)
            post {
                if (closed) return@post
                authConnState = if (ok) "online" else "offline"
                if (shouldShowAuthGate()) show()
            }
        }
    }

    /**
     * Stock-Radar inspired full-screen Auth Gate shown on first launch when not signed in.
     * Encourages registering/signing in for 30-day multi-device score & calendar cloud sync,
     * while keeping an instant offline bypass so nobody is ever blocked.
     */
    private fun authGatePage() {
        val cfg = CloudSync.loadConfig(prefs, defaultSyncUrl)
        if (!authConnChecked) {
            authConnChecked = true
            probeAuthServerHealth(cfg.serverUrl)
        }

        // Top minimal brand bar
        val topBar = host.stack(true).apply {
            setBackgroundColor(White)
            pad(16, 12)
        }
        topBar.put(host.label("𝄞", 18, Gold, true).apply {
            background = host.panel(Navy, 10)
            pad(9, 4)
        }, w = 36, h = 36)
        topBar.cell(host.label("弦音", 20, Navy, true).apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL }, gap = 10)
        topBar.put(host.label("v${AppUpdater.CURRENT_VERSION}", 12, Blue, true).apply {
            background = host.panel(BlueSoft, 10, BlueBorder)
            pad(8, 3)
        }, w = 64)
        put(topBar, w = maxWidth)

        scroll = ScrollView(host).apply { isVerticalScrollBarEnabled = false }
        body = host.stack().apply { pad(16, 14) }
        scroll.addView(body)
        put(scroll, 0, maxWidth, 1f)

        val outerCard = host.stack().apply {
            background = host.panel(White, 22, Stroke)
            pad(0, 0)
        }

        // Upper deep-navy Stock-Radar style acoustic instrument banner
        val hero = host.stack().apply {
            background = host.panel(Navy, 20)
            pad(20, 20)
        }
        hero.put(host.label("● 多端乐谱与练琴云同步", 12, Gold, true).apply { gravity = Gravity.START })
        hero.put(host.label("弦音工作台", 28, White, true).apply { gravity = Gravity.START }, top = 8)
        hero.put(
            host.label("专业抗干扰小提琴调音、电子谱跟拍复盘，手机 · iPad · 电脑自动云同步您的曲库。", 13, Color.rgb(190, 213, 243))
                .apply { gravity = Gravity.START },
            top = 6
        )
        outerCard.put(hero)

        // Lower crisp white login / register form
        val form = host.stack().apply { pad(20, 20) }
        form.put(host.label(if (authRegistering) "注册个人账号" else "弦音账号登录", 22, Navy, true).apply { gravity = Gravity.START })
        form.put(
            host.label(
                if (authRegistering) "注册后自动缓存 30 天，方便保存您导入的所有乐谱并在多设备间互通。"
                else "登录后自动缓存 30 天，刷新无需重输密码，自动同步曲库与练习日历。",
                13, Muted
            ).apply { gravity = Gravity.START },
            top = 4
        )

        val seg = host.stack(true).apply {
            background = host.panel(Color.rgb(233, 239, 247), 12)
            pad(4, 4)
        }
        seg.cell(host.action("账号登录", if (!authRegistering) White else Color.TRANSPARENT, if (!authRegistering) Navy else Muted, 14, radius = 9) {
            authRegistering = false; authErrorText = ""; show()
        }, gap = 4, h = 40)
        seg.cell(host.action("注册新账号", if (authRegistering) White else Color.TRANSPARENT, if (authRegistering) Navy else Muted, 14, radius = 9) {
            authRegistering = true; authErrorText = ""; show()
        }, gap = 4, h = 40)
        form.put(seg, top = 14)

        form.put(host.label("账号（手机号或用户名）", 13, Navy, true).apply { gravity = Gravity.START }, top = 14)
        val accInput = EditText(host).apply {
            hint = "请输入手机号或用户名"
            setText(authAccountDraft.ifBlank { cfg.account })
            isSingleLine = true
            background = host.panel(White, 11, Stroke)
            pad(12, 10)
        }
        form.put(accInput, top = 6)

        form.put(host.label("登录密码", 13, Navy, true).apply { gravity = Gravity.START }, top = 12)
        val pwdInput = EditText(host).apply {
            hint = if (authRegistering) "请设置至少 4 位密码" else "请输入密码"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
            background = host.panel(White, 11, Stroke)
            pad(12, 10)
        }
        form.put(pwdInput, top = 6)

        var confirmInput: EditText? = null
        if (authRegistering) {
            form.put(host.label("确认密码", 13, Navy, true).apply { gravity = Gravity.START }, top = 12)
            confirmInput = EditText(host).apply {
                hint = "再次输入密码"
                inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                isSingleLine = true
                background = host.panel(White, 11, Stroke)
                pad(12, 10)
            }
            form.put(confirmInput, top = 6)
        }

        val urlInput = EditText(host).apply {
            hint = "https://你的服务器/violin-api"
            setText(cfg.serverUrl)
            isSingleLine = true
            background = host.panel(CardSoft, 11, Stroke)
            pad(12, 9)
            visibility = if (authServerExpanded) VISIBLE else GONE
        }
        form.put(host.label("⚙ 高级：自定义同步服务器", 12, Muted).apply {
            gravity = Gravity.START
            setOnClickListener {
                authServerExpanded = !authServerExpanded
                urlInput.visibility = if (authServerExpanded) VISIBLE else GONE
            }
        }, top = 10)
        form.put(urlInput, top = 6)

        if (authErrorText.isNotBlank()) {
            form.put(host.label(authErrorText, 13, Red).apply {
                gravity = Gravity.START
                background = host.panel(RedSoft, 10)
                pad(12, 8)
            }, top = 10)
        }

        form.put(
            host.action(
                if (authBusy) "请稍候…" else if (authRegistering) "完成注册并进入  ›" else "登录弦音工作台  ›",
                Navy, White, 16, radius = 13
            ) {
                if (authBusy) return@action
                val acc = accInput.text.toString().trim()
                val pwd = pwdInput.text.toString()
                val sUrl = urlInput.text.toString().trim().ifBlank { cfg.serverUrl }
                authAccountDraft = acc
                if (acc.isEmpty()) { authErrorText = "请输入账号（手机号或用户名）"; show(); return@action }
                if (authRegistering) {
                    if (pwd.length < 4) { authErrorText = "密码至少 4 位"; show(); return@action }
                    if (pwd != (confirmInput?.text?.toString() ?: "")) { authErrorText = "两次输入的密码不一致"; show(); return@action }
                } else if (pwd.isEmpty()) {
                    authErrorText = "请输入密码"; show(); return@action
                }
                if (sUrl.isEmpty()) {
                    authServerExpanded = true
                    authErrorText = "请先填写同步服务器地址，或点下方「暂不登录，离线使用」"
                    show(); return@action
                }
                authBusy = true; authErrorText = ""; show()
                io.execute {
                    val res = runCatching { CloudSync.login(prefs, sUrl, acc, pwd, authRegistering) }
                    post {
                        authBusy = false
                        if (closed) return@post
                        if (res.isSuccess) {
                            authSkipped = false
                            page = 0
                            if (input.hasPermission()) live = true
                            show()
                            message("登录成功，正在双向同步曲库与日历…")
                            triggerCloudSync(silent = false)
                        } else {
                            authErrorText = res.exceptionOrNull()?.message ?: "连接失败，请检查账号密码或云同步服务"
                            show()
                        }
                    }
                }
            },
            h = 50,
            top = 14
        )

        val linksRow = host.stack(true)
        linksRow.cell(host.label(if (authRegistering) "已有账号？直接登录" else "新用户？注册个人账号", 13, Muted, true).apply {
            pad(4, 10)
            setOnClickListener { authRegistering = !authRegistering; authErrorText = ""; show() }
        })
        linksRow.cell(host.label("暂不登录，离线使用 →", 13, Blue, true).apply {
            pad(4, 10)
            setOnClickListener {
                authSkipped = true
                page = 0
                if (input.hasPermission()) live = true
                else if (!askedInitialMic) { askedInitialMic = true; requireMic { live = true; show() } }
                show()
                message("已进入离线模式，随时可点顶栏登录云同步")
            }
        })
        form.put(linksRow, top = 8)

        val connColor = when (authConnState) {
            "online" -> Green
            "offline" -> Amber
            else -> Muted
        }
        val connTxt = when {
            cfg.serverUrl.isBlank() -> "● 离线模式就绪（点上方高级项可配云同步）"
            authConnState == "online" -> "● 云同步后端已连接"
            authConnState == "offline" -> "● 云同步后端暂未连接（点此重试）"
            else -> "● 正在连接云同步服务…"
        }
        form.put(host.label(connTxt, 12, connColor, true).apply {
            gravity = Gravity.START
            setOnClickListener { probeAuthServerHealth(urlInput.text.toString().trim().ifBlank { cfg.serverUrl }) }
        }, top = 12)

        outerCard.put(form)
        body.put(outerCard)
        awake()
    }

    private fun show() {
        if (!active || closed) return
        token++
        removeAllViews()
        dots.clear()
        rowViews.clear()
        startStop = null
        pauseBtn = null
        discardBtn = null
        livePitchBadge = null

        if (shouldShowAuthGate()) {
            authGatePage()
            return
        }

        val head = host.stack(true).apply { pad(14, 8) }
        val pageTitle = when (page) {
            0 -> "调音器"
            1 -> "节拍器"
            2 -> "音阶陪练"
            3 -> "练琴与跟谱"
            else -> "练习日历"
        }
        head.cell(host.label(pageTitle, 23, Ink, true).apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL })
        if (page == 0) {
            head.put(host.action(if (showSolfege) "唱名" else "音名", BlueSoft, Blue, 13, BlueBorder, 10) {
                showSolfege = !showSolfege
                prefs.edit().putBoolean("show_solfege", showSolfege).apply()
                show()
            }, w = 56)
            head.put(host.action("±$tolerance¢", White, Blue, 13, Stroke, 10) {
                tolerance = if (tolerance == 10) 5 else 10
                saveInt("tolerance", tolerance)
                show()
            }, w = 60, start = 5)
        } else {
            val syncCfg = CloudSync.loadConfig(prefs, defaultSyncUrl)
            head.put(
                host.action(
                    if (syncCfg.loggedIn) "☁️ 已同步" else "☁️ 云同步",
                    if (syncCfg.loggedIn) GreenSoft else BlueSoft,
                    if (syncCfg.loggedIn) Green else Blue,
                    12,
                    if (syncCfg.loggedIn) GreenBorder else BlueBorder,
                    10
                ) { showCloudSyncDialog() },
                w = 88
            )
        }
        head.put(host.action("A4 $ref", White, Navy, 13, Stroke, 10) { settingsDialog() }, w = 74, start = 5)
        put(head, w = maxWidth)

        // Global real-time task progress banner (never leaves the user wondering!)
        taskBanner = host.stack().apply {
            background = host.panel(Navy, 12)
            pad(12, 8)
            visibility = if (taskActive) VISIBLE else GONE
        }
        taskLabel = host.label(
            if (taskDetail.isNotBlank()) "$taskStage ($taskPct%) · $taskDetail" else "$taskStage ($taskPct%)",
            12, White, true
        ).apply { gravity = Gravity.START }
        taskBar = ProgressBar(host, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = taskPct
            progressTintList = android.content.res.ColorStateList.valueOf(Gold)
            progressBackgroundTintList = android.content.res.ColorStateList.valueOf(0x33FFFFFF)
        }
        taskBanner!!.put(taskLabel!!)
        taskBanner!!.put(taskBar!!, h = 6, top = 5)
        put(taskBanner!!, w = maxWidth - 28, top = 2)

        scroll = ScrollView(host).apply { isVerticalScrollBarEnabled = false }
        body = host.stack().apply { pad(14, 4) }
        scroll.addView(body)
        put(scroll, 0, maxWidth, 1f)
        footer = host.stack().apply { pad(14, 6) }
        put(footer, w = maxWidth)

        when (page) {
            0 -> tunerPage()
            1 -> metronomePage()
            2 -> scalePage()
            3 -> practicePage()
            else -> calendarPage()
        }
        tabs()
        awake()
    }

    // ==================== TAB 1: 大气居中变绿、打开即自动拾音调音器 ====================
    private fun tunerPage() {
        // Compact reference-inspired top quickbar: BPM + play + tiny tuning fork icon + anti-interference
        val quick = host.stack(true)
        quick.cell(host.action("♩=$bpm", QuickGreen, White, 15, radius = 11) { pickSpeed(false) }, 1.0f)
        quick.cell(host.action(if (metro) "⏸" else "▶", if (metro) Amber else QuickGreen, White, 17, radius = 11) {
            toggleMetro(); show()
        }, 0.65f)
        val forkKey = if (tune > 0) tune else 69
        quick.cell(
            host.action(
                if (playing) "⏹" else "⑂",
                if (playing) BlueSoft else White,
                if (playing) Blue else Ink,
                18, Stroke, 11
            ) {
                if (playing) {
                    output.stop(); playing = false; show()
                } else {
                    metro = false; playing = true; show()
                    output.reference(hz(forkKey.toDouble(), ref)) {
                        playing = false; show()
                    }
                }
            },
            0.7f
        )
        quick.cell(
            host.action(
                if (rehearsal) "🛡 抗干扰开" else "🛡 抗干扰关",
                if (rehearsal) Green else White,
                if (rehearsal) White else Ink,
                14, if (rehearsal) 0 else Stroke, 11
            ) {
                rehearsal = !rehearsal
                prefs.edit().putBoolean("rehearsal", rehearsal).apply()
                input.stopListening(); running = false; show()
            },
            1.4f
        )
        body.put(quick)

        // Hero Charcoal Precision Dial — fills screen generously! Tap dial to pause/resume.
        dial = Dial(host) {
            if (live) {
                tunerPaused = true
                input.stopListening(); running = false; live = false
                show()
            } else {
                tunerPaused = false
                requireMic { live = true; show() }
            }
        }
        input.calibration = ref
        input.targetMode = tune
        input.rehearsal = rehearsal
        dial.reset(ref, tune, live, tolerance, rehearsal, showSolfege)
        body.put(dial, h = (contentWidth * 1.30).toInt(), top = 10)

        // Clean single-row string/range strip (default Chromatic full range — no Start/Stop clutter!)
        val row = host.stack(true)
        val choices = listOf(-1, 0, 55, 62, 69, 76)
        for (i in choices) {
            val on = tune == i
            val txt = when (i) {
                -1 -> "全音域"
                0 -> "空弦"
                55 -> if (showSolfege) "Sol" else "G"
                62 -> if (showSolfege) "Re" else "D"
                69 -> if (showSolfege) "La" else "A"
                else -> if (showSolfege) "Mi" else "E"
            }
            row.cell(
                host.action(txt, if (on) Navy else White, if (on) White else Ink, 14, if (on) 0 else Stroke, 11) {
                    if (playing) { output.stop(); playing = false }
                    tune = i
                    saveInt("mode", i)
                    show()
                },
                weight = if (i == -1) 1.4f else if (i == 0) 1.1f else 0.9f,
                gap = 5
            )
        }
        body.put(row, top = 10)

        // Auto-start listening immediately when mic permission is granted
        if (live && !running) {
            running = true
            input.start(ref, bpm, false, {}, { if (!playing) dial.feed(it) }, {}, {
                running = false; live = false; show(); message("麦克风无法启动，请检查权限")
            })
        }
    }

    // ==================== TAB 2: 节拍器 ====================
    private fun changeTempo(n: Int) {
        bpm = n.coerceIn(30, 240)
        saveInt("bpm", bpm)
        if (metro) startMetro()
    }

    private fun pickSpeed(practice: Boolean) {
        if (recording || saving || playing) return
        val picker = NumberPicker(host).apply {
            minValue = 30; maxValue = 240
            value = if (practice) speed else bpm
            wrapSelectorWheel = false
        }
        AlertDialog.Builder(host).setTitle("选择速度 (BPM)").setView(picker)
            .setNegativeButton("取消", null)
            .setPositiveButton("确定") { _, _ ->
                picker.clearFocus()
                if (practice) {
                    speed = picker.value
                    if (drill == null) saveInt(song.id, speed)
                } else changeTempo(picker.value)
                show()
            }.show()
    }

    private fun startMetro() {
        metro = true
        awake()
        output.click(bpm, beats, { n ->
            dots.forEachIndexed { i, v ->
                v.background = host.panel(if (i == n % beats) if (i == 0) Mint else White else 0x336C8EB3, 12)
            }
        }, { metro = false; show(); message("节拍器启动失败") })
    }

    private fun toggleMetro() {
        playing = false
        if (metro) { output.stop(); metro = false; awake() } else startMetro()
    }

    private fun metronomePage() {
        val panel = host.stack().apply { background = host.panel(DialBg, 22); pad(16, 24) }
        val indicator = host.stack(true)
        repeat(beats) { i ->
            val v = host.label("", 14).apply { background = host.panel(if (i == 0) Mint else 0x336C8EB3, 12) }
            dots.add(v)
            indicator.cell(v, h = 16)
        }
        panel.put(indicator)
        val digits = host.label(bpm.toString(), 74, White, true).apply { setOnClickListener { pickSpeed(false) } }
        panel.put(digits, top = 16)
        panel.put(host.label("BPM", 16, Mint, true))
        val adjust = host.stack(true)
        adjust.put(host.action("−", 0x33FFFFFF, White, 22, radius = 11) { changeTempo(bpm - 1); show() }, w = 48)
        adjust.cell(SeekBar(host).apply {
            max = 210
            progress = bpm - 30
            progressTintList = android.content.res.ColorStateList.valueOf(Mint)
            thumbTintList = progressTintList
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) {}
                override fun onProgressChanged(bar: SeekBar, v: Int, user: Boolean) { digits.text = (v + 30).toString() }
                override fun onStopTrackingTouch(bar: SeekBar) { changeTempo(bar.progress + 30) }
            })
        })
        adjust.put(host.action("+", 0x33FFFFFF, White, 22, radius = 11) { changeTempo(bpm + 1); show() }, w = 48)
        panel.put(adjust, top = 16)
        body.put(panel)

        val types = host.stack(true)
        for (n in listOf(2, 3, 4, 5, 6)) {
            types.cell(
                host.action("$n/4", if (n == beats) Navy else White, if (n == beats) White else Navy, 16, Stroke, 12) {
                    beats = n; saveInt("beats", n); if (metro) startMetro(); show()
                }
            )
        }
        body.put(types, top = 14)

        body.put(host.action("👆 点按测速 (Tap Tempo)", White, Blue, 16, Stroke, 14) {
            val time = SystemClock.elapsedRealtime()
            if (taps.isNotEmpty() && time - taps.last() > 2100) taps.clear()
            taps.add(time)
            if (taps.size > 6) taps.removeAt(0)
            if (taps.size >= 2) {
                val elapsed = time - taps.first()
                if (elapsed > 0) { changeTempo((60000.0 * (taps.size - 1) / elapsed).roundToInt()); show() }
            } else message("请按心中节奏连续点按")
        }, h = 54, top = 12)

        footer.put(
            host.action(if (metro) "⏸ 暂停打拍" else "▶ 开始打拍", if (metro) Amber else Green, White, 17, radius = 14) {
                toggleMetro(); show()
            },
            h = 52
        )
    }

    // ==================== TAB 3: 音阶与基本功发声陪练（全新！） ====================
    private fun scalePage() {
        val spec = currentScaleKey
        val sc = Scales.buildScore(spec, scalePattern, scaleOctaves, scaleBpm)

        // Key + Pattern selector card
        val topCard = host.stack().apply { background = host.panel(White, 16, Stroke); pad(12, 12) }
        val headRow = host.stack(true)
        headRow.cell(host.action("🎼 ${spec.label}  ▾", BlueSoft, Blue, 16, 0, 11) {
            stopSound()
            val pool = scalePool
            AlertDialog.Builder(host).setTitle("选择调性").setItems(pool.map { it.label }.toTypedArray()) { _, idx ->
                scaleKeyIdx = idx
                saveInt("scale_key", idx)
                show()
            }.show()
        }, 1.1f)
        headRow.cell(host.action("${scalePattern.label}  ▾", CardSoft, Ink, 15, Stroke, 11) {
            stopSound()
            val pats = Scales.Pattern.entries
            AlertDialog.Builder(host).setTitle("音阶类型").setItems(pats.map { it.label }.toTypedArray()) { _, idx ->
                scalePattern = pats[idx]
                saveInt("scale_pat", idx)
                scaleKeyIdx = scaleKeyIdx.coerceIn(scalePool.indices)
                show()
            }.show()
        }, 1.2f)
        topCard.put(headRow)

        val optRow = host.stack(true)
        optRow.cell(host.action("${scaleOctaves} 个八度", White, Navy, 14, Stroke, 10) {
            stopSound()
            scaleOctaves = if (scaleOctaves == 1) 2 else 1
            saveInt("scale_oct", scaleOctaves)
            show()
        })
        optRow.cell(host.action("$scaleBpm BPM", White, Blue, 14, Stroke, 10) {
            stopSound()
            val p = NumberPicker(host).apply { minValue = 36; maxValue = 160; value = scaleBpm; wrapSelectorWheel = false }
            AlertDialog.Builder(host).setTitle("音阶陪练速度 (BPM)").setView(p)
                .setNegativeButton("取消", null)
                .setPositiveButton("确定") { _, _ ->
                    p.clearFocus(); scaleBpm = p.value; saveInt("scale_bpm", scaleBpm); show()
                }.show()
        })
        topCard.put(optRow, top = 8)
        topCard.put(host.label(spec.tip, 13, Muted).apply { gravity = Gravity.START }, top = 8)
        body.put(topCard)

        // Compact scale staff (tap any note to hear warm reference tone!)
        val paper = host.stack().apply { background = host.panel(White, 16, Stroke); pad(6, 8) }
        val maxBar = max(sc.widths.size, sc.notes.last().bar)
        for (bar in 1..maxBar) {
            val staff = Staff(host, sc, bar, font) { idx ->
                val n = sc.notes[idx]
                output.reference(hz(n.key.toDouble(), ref)) {}
                message("${name(n.key)} (${solfege(n.key)})")
            }
            rowViews.add(staff)
            paper.put(staff, h = ((contentWidth - 12) * 0.36).roundToInt())
        }
        body.put(paper, top = 10)

        status = host.label(
            when (scaleMode) {
                1 -> "🔊 正在领奏跟拉 · 戴耳机跟着声音拉"
                2 -> "🎻 持续主音 Drone (${name(spec.droneMidi)}) 伴奏中"
                else -> "点击音符可单音试听 · 选下方模式设备发声陪练"
            },
            13, Muted, true
        )
        footer.put(status)

        val actRow = host.stack(true)
        actRow.cell(
            host.action(
                if (scaleMode == 1) "⏹ 停止领奏" else "🔊 领奏跟拉",
                if (scaleMode == 1) Red else Green,
                White, 15, radius = 12
            ) {
                if (scaleMode == 1) {
                    stopSound(); show()
                } else {
                    stopSound()
                    scaleMode = 1
                    awake()
                    val here = token
                    output.playScaleGuide(sc, scaleBpm, ref, true, { noteIdx, countLeft ->
                        if (here != token || closed) return@playScaleGuide
                        if (countLeft > 0) status.text = "预备拍 $countLeft…"
                        else if (noteIdx in sc.notes.indices) {
                            val n = sc.notes[noteIdx]
                            status.text = "🔊 领奏：${name(n.key)} (${solfege(n.key)}) · ${noteIdx + 1}/${sc.notes.size}"
                            focusNote(noteIdx)
                        }
                    }, {
                        if (here == token && !closed) {
                            scaleMode = 0; awake(); focusNote(-1); show()
                            message("音阶领奏完成！")
                        }
                    })
                    show()
                }
            },
            1.15f, h = 50
        )
        actRow.cell(
            host.action(
                if (scaleMode == 2) "⏹ 停主音" else "🎻 主音 Drone",
                if (scaleMode == 2) Red else Blue,
                White, 15, radius = 12
            ) {
                if (scaleMode == 2) {
                    stopSound(); show()
                } else {
                    stopSound()
                    scaleMode = 2
                    awake()
                    output.drone(hz(spec.droneMidi.toDouble(), ref)) {
                        scaleMode = 0; show()
                    }
                    show()
                }
            },
            1.05f, h = 50
        )
        footer.put(actRow, top = 6)
    }

    // ==================== 全格式乐谱导入 (拍照 / 相册 / PDF / MusicXML / 链接转谱) ====================
    private fun showImportMenu() {
        val options = arrayOf(
            "📷 拍照识谱（直接拍纸质乐谱）",
            "🖼 相册选图识谱（JPG / PNG / WebP）",
            "📄 导入 PDF 乐谱（自动识别多页）",
            "🎬 粘贴抖音 / B站链接转谱（连电脑 AI）",
            "🎼 导入 MusicXML / MXL 乐谱",
            "⚙️ 配置电脑 AI 识谱服务（可选）"
        )
        AlertDialog.Builder(host).setTitle("导入乐谱（支持全格式）").setItems(options) { _, which ->
            when (which) {
                0 -> launchCameraCapture()
                1 -> host.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "image/*"
                }, 53)
                2 -> host.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "application/pdf"
                }, 54)
                3 -> showLinkTranscribeDialog()
                4 -> host.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "*/*"
                }, 52)
                5 -> configureOmrServer()
            }
        }.show()
    }

    private fun showLinkTranscribeDialog() {
        if (omrServerUrl.isBlank()) {
            AlertDialog.Builder(host)
                .setTitle("需要先连接电脑端服务")
                .setMessage("链接转谱需使用电脑端 AI 引擎（含视频画面识谱与听音扒谱）。请在电脑端「弦音」右上角点「📡 手机识谱 → 启动局域网服务」，然后填入显示的局域网地址。")
                .setPositiveButton("去配置地址") { _, _ -> configureOmrServer() }
                .setNegativeButton("取消", null)
                .show()
            return
        }
        val box = host.stack().apply { pad(18, 12) }
        val urlInput = EditText(host).apply {
            hint = "直接粘贴抖音 / B站分享文案或链接"
            minLines = 2
            maxLines = 4
        }
        box.put(urlInput)
        box.put(host.label("选择识别模式：", 13, Muted), top = 10)
        val group = RadioGroup(host)
        val rbAuto = RadioButton(host).apply { text = "✨ 智能双模（有贴谱识谱，无谱听音）"; id = 1001; isChecked = true }
        val rbSheet = RadioButton(host).apply { text = "🎬 仅识别视频画面乐谱"; id = 1002 }
        val rbAudio = RadioButton(host).apply { text = "🎵 仅解析音频（听音扒谱草稿）"; id = 1003 }
        group.addView(rbAuto); group.addView(rbSheet); group.addView(rbAudio)
        box.put(group, top = 4)

        AlertDialog.Builder(host)
            .setTitle("🎬 链接转谱（抖音 / B站）")
            .setView(box)
            .setPositiveButton("开始生成") { _, _ ->
                val raw = urlInput.text.toString().trim()
                if (raw.isEmpty()) { message("请先粘贴分享链接"); return@setPositiveButton }
                val mode = when (group.checkedRadioButtonId) {
                    1002 -> "video_sheet"
                    1003 -> "audio_only"
                    else -> "auto"
                }
                updateTaskProgress(8, "正在连接电脑解析链接…", "约 12–35 秒，实时推送进度")
                io.execute {
                    val parsed = runCatching {
                        val res = SheetScanner.transcribeMediaRemote(omrServerUrl, raw, mode) { pct, stage, detail ->
                            updateTaskProgress(pct, stage, detail)
                        }
                        val score = saveImportedXml(res.musicXml, res.title)
                        Triple(
                            score,
                            if (res.modeUsed == "video_sheet") "🎬 视频画面乐谱 AI 识别" else "🎵 3.0 听音扒谱草稿",
                            res.summary
                        )
                    }
                    hideTaskProgress()
                    post {
                        val tri = parsed.getOrNull()
                        if (tri != null) onScoreImported(Result.success(tri.first), tri.second, tri.third)
                        else onScoreImported(Result.failure(parsed.exceptionOrNull() ?: Exception("链接解析失败")), "链接")
                    }
                }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun launchCameraCapture() {
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, "xianyin_${System.currentTimeMillis()}.jpg")
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            }
            pendingCameraUri = host.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            pendingCameraUri?.let { intent.putExtra(MediaStore.EXTRA_OUTPUT, it) }
        }
        runCatching { host.startActivityForResult(intent, 55) }
            .onFailure { message("未能打开相机，请改用「相册选图识谱」") }
    }

    private fun queryFileName(uri: Uri, fallback: String): String {
        runCatching {
            host.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) return c.getString(0) ?: fallback
            }
        }
        return fallback
    }

    fun receivedDocument(uri: Uri) {
        val fname = queryFileName(uri, "导入乐谱")
        val lower = fname.lowercase(Locale.ROOT)
        val mime = host.contentResolver.getType(uri) ?: ""
        when {
            lower.endsWith(".pdf") || mime == "application/pdf" -> receivedPdf(uri)
            mime.startsWith("image/") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") ||
                lower.endsWith(".png") || lower.endsWith(".webp") -> receivedImage(uri)
            else -> importMusicXmlUri(uri, fname.substringBeforeLast('.'))
        }
    }

    private fun importMusicXmlUri(uri: Uri, titleHint: String) {
        message("正在解析乐谱…")
        io.execute {
            val parsed = runCatching {
                val stream = host.contentResolver.openInputStream(uri) ?: error("无法读取文件")
                val data = readSheet(stream)
                saveImportedXml(data, titleHint)
            }
            post { onScoreImported(parsed, "MusicXML") }
        }
    }

    fun receivedImage(uri: Uri) {
        val fname = queryFileName(uri, "拍照乐谱.jpg")
        val title = fname.substringBeforeLast('.')
        updateTaskProgress(20, if (omrServerUrl.isNotEmpty()) "电脑高精度 AI 识谱中：$title" else "本机离线扫谱中：$title", "请稍候…")
        io.execute {
            val parsed = runCatching {
                val bytes = host.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error("无法读取图片")
                val remoteXml = if (omrServerUrl.isNotEmpty()) SheetScanner.tryRemoteHomr(omrServerUrl, bytes, fname) else null
                if (remoteXml != null) {
                    saveImportedXml(remoteXml, title) to "📷 电脑高精度 AI 识谱"
                } else {
                    updateTaskProgress(55, "本机离线扫谱解析中…", title)
                    val bmp = SheetScanner.decodeScaledBitmap(bytes) ?: error("图片解码失败")
                    try {
                        val out = SheetScanner.scanBitmapsOffline(listOf(bmp), title)
                        saveImportedXml(out.musicXml, title) to "📱 本机离线扫谱"
                    } finally {
                        bmp.recycle()
                    }
                }
            }
            hideTaskProgress()
            post {
                val pair = parsed.getOrNull()
                if (pair != null) onScoreImported(Result.success(pair.first), pair.second)
                else onScoreImported(Result.failure(parsed.exceptionOrNull() ?: Exception("识别失败")), "图片")
            }
        }
    }

    fun receivedPdf(uri: Uri) {
        val fname = queryFileName(uri, "乐谱.pdf")
        val title = fname.substringBeforeLast('.')
        updateTaskProgress(18, if (omrServerUrl.isNotEmpty()) "电脑高精度 AI 识别 PDF：$title" else "本机离线解析 PDF：$title", "逐页转图并识谱…")
        io.execute {
            val parsed = runCatching {
                val bytes = host.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error("无法读取 PDF")
                val remoteXml = if (omrServerUrl.isNotEmpty()) SheetScanner.tryRemoteHomr(omrServerUrl, bytes, fname) else null
                if (remoteXml != null) {
                    saveImportedXml(remoteXml, title) to "📄 电脑高精度 AI 识别 PDF"
                } else {
                    updateTaskProgress(55, "本机离线解析 PDF 页面…", title)
                    val pfd = host.contentResolver.openFileDescriptor(uri, "r") ?: error("无法打开 PDF")
                    val bitmaps = pfd.use { SheetScanner.decodePdfPages(it) }
                    try {
                        val out = SheetScanner.scanBitmapsOffline(bitmaps, title)
                        saveImportedXml(out.musicXml, title) to "📱 本机离线 PDF 扫谱"
                    } finally {
                        bitmaps.forEach { it.recycle() }
                    }
                }
            }
            hideTaskProgress()
            post {
                val pair = parsed.getOrNull()
                if (pair != null) onScoreImported(Result.success(pair.first), pair.second)
                else onScoreImported(Result.failure(parsed.exceptionOrNull() ?: Exception("PDF 识别失败")), "PDF")
            }
        }
    }

    fun receivedCameraPhoto(data: Intent?) {
        val uri = pendingCameraUri
        pendingCameraUri = null
        if (uri != null) { receivedImage(uri); return }
        @Suppress("DEPRECATION")
        val thumb = data?.extras?.get("data") as? Bitmap
        if (thumb == null) { message("未获取到照片，请重试"); return }
        message("正在识别拍摄的乐谱…")
        io.execute {
            val parsed = runCatching {
                val baos = ByteArrayOutputStream()
                thumb.compress(Bitmap.CompressFormat.JPEG, 92, baos)
                val bytes = baos.toByteArray()
                val title = "拍照乐谱 ${LocalTime.now().toString().take(5)}"
                val remoteXml = if (omrServerUrl.isNotEmpty()) SheetScanner.tryRemoteHomr(omrServerUrl, bytes, "photo.jpg") else null
                if (remoteXml != null) saveImportedXml(remoteXml, title) to "homr AI"
                else {
                    val out = SheetScanner.scanBitmapsOffline(listOf(thumb), title)
                    saveImportedXml(out.musicXml, title) to "离线拍照识别"
                }
            }
            post {
                val pair = parsed.getOrNull()
                if (pair != null) onScoreImported(Result.success(pair.first), pair.second)
                else onScoreImported(Result.failure(parsed.exceptionOrNull() ?: Exception("识别失败")), "拍照")
            }
        }
    }

    private fun saveImportedXml(xmlData: String, titleHint: String): Score {
        val prelim = importScore(xmlData, "tmp", titleHint)
        val id = CloudSync.stableSyncId(prelim.title)
        val result = importScore(xmlData, id, titleHint)
        val folder = importedDir()
        require((folder.list()?.size ?: 0) < 200) { "曲库已达 200 首上限，请先清理旧谱" }
        File(folder, "$id.xml").writeText(xmlData)
        return result
    }

    private fun onScoreImported(res: Result<Score>, engineTag: String, extraSummary: String = "") {
        if (closed) return
        val item = res.getOrNull()
        if (item == null) { message("导入失败：${res.exceptionOrNull()?.message ?: "请检查乐谱文件"}"); return }
        scores.removeAll { it.id == item.id }
        scores.add(0, item)
        if (recording || saving) return
        stopSound()
        page = 3
        drill = null
        choice = 0
        saveInt("score", 0)
        speed = item.tempo
        reviewMode = false
        take = null
        report = null
        show()
        val barCnt = max(item.widths.size, item.notes.lastOrNull()?.bar ?: 0)
        val detailMsg = buildString {
            append("识别方式：$engineTag\n")
            append("曲目名称：${item.title}\n")
            append("识别规模：约 $barCnt 小节 · ${item.notes.size} 个音符\n")
            if (extraSummary.isNotBlank()) append("\n$extraSummary\n")
            append("\n已自动加入个人曲库，点击下方按钮立即开始跟谱练琴。")
        }
        AlertDialog.Builder(host)
            .setTitle("✅ 乐谱识别完成")
            .setMessage(detailMsg)
            .setPositiveButton("🎻 立即开始练琴", null)
            .show()
        if (CloudSync.loadConfig(prefs, defaultSyncUrl).loggedIn) {
            triggerCloudSync(silent = true)
        }
    }

    // ==================== TAB 4: 练琴与实时跟谱 ====================
    private fun loop(p: Passage) {
        val saved = take ?: return
        val here = token
        val seq = ++repeatToken
        playing = true
        awake()
        startStop?.text = "⏹ 停止循环"
        focusNote(p.index)
        status.text = "循环灾难段 · 第 ${song.number(p.index)}–${song.number(p.last)} 小节（平均偏 ${p.avgAbsCents}¢）"
        output.replay(saved.samples, p.from, p.to) { ok ->
            if (!ok) playEnded()
            else postDelayed({ if (playing && active && here == token && repeatToken == seq) loop(p) }, 450)
        }
    }

    private fun startRange(first: Int, last: Int, slow: Boolean) {
        val original = scores[choice]
        val targetBpm = if (slow) max(30, (speed * 0.75).roundToInt()) else speed
        val sub = focused(original, first, last, targetBpm)
        if (sub == null) { message("请选择包含音符的连续小节"); return }
        stopSound()
        drill = sub
        take = null
        report = null
        reviewMode = false
        speed = targetBpm
        show()
    }

    private fun chooseRange() {
        if (saving || recording || playing) return
        val original = scores[choice]
        val low = original.firstBar
        val high = low + max(original.notes.last().bar, original.widths.size) - 1
        val a = NumberPicker(host).apply { minValue = low; maxValue = high; value = low; wrapSelectorWheel = false }
        val b = NumberPicker(host).apply { minValue = low; maxValue = high; value = min(high, low + 7); wrapSelectorWheel = false }
        val box = host.stack(true).apply { put(a, w = 104); put(host.label("至"), w = 40); put(b, w = 104) }
        AlertDialog.Builder(host).setTitle("分段练习 · 起止小节").setView(box)
            .setPositiveButton("练这段") { _, _ ->
                a.clearFocus(); b.clearFocus()
                startRange(a.value - low + 1, b.value - low + 1, false)
            }
            .setNegativeButton("取消", null).show()
    }

    private fun practicePage() {
        val here = token
        val selected = song

        // Stock-Radar inspired compact deep-navy status strip + 3 vibrant quick-action cards!
        if (!reviewMode && drill == null) {
            val syncCfg = CloudSync.loadConfig(prefs, defaultSyncUrl)
            val statusCard = host.stack().apply {
                background = host.panel(Navy, 15)
                pad(12, 10)
            }
            val topLine = host.stack(true)
            val engineTxt = if (omrServerUrl.isNotBlank()) "🟢 已连电脑高精度 AI 引擎" else "🟡 本机离线模式（点此了解区别）"
            topLine.cell(
                host.label(engineTxt, 12, White, true).apply {
                    gravity = Gravity.START or Gravity.CENTER_VERTICAL
                    setOnClickListener { showEngineCompareDialog() }
                },
                1.6f
            )
            val syncTag = if (syncCfg.loggedIn) "☁️ ${CloudSync.maskAccount(syncCfg.account)}" else "☁️ 登录同步电脑"
            topLine.put(
                host.label(syncTag, 11, Gold, true).apply {
                    setOnClickListener { showCloudSyncDialog() }
                },
                w = 112
            )
            statusCard.put(topLine)
            body.put(statusCard)

            val upd = availableUpdate
            if (upd != null && upd.isNewer) {
                body.put(
                    host.action("✨ 发现新版本 v${upd.version} · 点此一键下载更新 →", AmberSoft, Amber, 13, AmberBorder, 12) {
                        if (!saving && !recording) showUpdateDialog(upd)
                    },
                    top = 7, h = 40
                )
            }

            val qaRow = host.stack(true)
            qaRow.cell(
                host.action("📷 扫谱/PDF", BlueSoft, Blue, 13, BlueBorder, 12) {
                    if (!saving && !recording) showImportMenu()
                },
                1f, gap = 6, h = 44
            )
            qaRow.cell(
                host.action("🎬 链接转谱", VioletSoft, Violet, 13, VioletBorder, 12) {
                    if (!saving && !recording) showLinkTranscribeDialog()
                },
                1f, gap = 6, h = 44
            )
            qaRow.cell(
                host.action(
                    if (syncCfg.loggedIn) "⟳ 同步曲库" else "☁️ 同步账号",
                    GreenSoft, Green, 13, GreenBorder, 12
                ) {
                    if (!saving && !recording) {
                        if (syncCfg.loggedIn) triggerCloudSync(silent = false) else showCloudSyncDialog()
                    }
                },
                1f, gap = 6, h = 44
            )
            body.put(qaRow, top = 8)
        }

        body.put(
            host.action("🎼 ${selected.title}   ▾", White, Navy, 17, Stroke, 14) {
                if (!recording && !saving) {
                    AlertDialog.Builder(host).setTitle("选择曲目（共 ${scores.size} 首）")
                        .setItems(scores.map { "${it.title}  (${it.notes.size} 音)" }.toTypedArray()) { _, index ->
                            stopSound()
                            drill = null; choice = index; saveInt("score", choice)
                            speed = prefs.getInt(song.id, song.tempo)
                            take = null; report = null; reviewMode = false; show()
                        }.show()
                }
            },
            h = 48,
            top = if (!reviewMode && drill == null) 8 else 0
        )

        if (drill != null) {
            body.put(host.action("← 返回全曲（当前为分段慢练）", BlueSoft, Blue, 14, BlueBorder, 12) {
                if (!recording && !saving) {
                    stopSound(); drill = null; take = null; report = null; reviewMode = false
                    speed = prefs.getInt(song.id, song.tempo); show()
                }
            }, top = 8)
        } else if (!reviewMode) {
            val manage = host.stack(true)
            manage.cell(host.action("选小节练段", White, Navy, 13, Stroke, 11) { chooseRange() }, 1.1f)
            if (selected.id.startsWith("user") || selected.id.startsWith("xy_")) {
                manage.cell(host.action("移除曲谱", RedSoft, Red, 13, 0, 11) {
                    if (!saving && !recording) AlertDialog.Builder(host).setMessage("移除「${selected.title}」及其录音？")
                        .setNegativeButton("取消", null).setPositiveButton("移除") { _, _ ->
                            stopSound()
                            File(importedDir(), selected.id + ".xml").delete()
                            io.execute { TakeStore(host, selected).delete() }
                            scores.removeAt(choice); choice = 0; saveInt("score", 0)
                            take = null; report = null; speed = prefs.getInt(song.id, song.tempo); show()
                        }.show()
                }, 0.8f)
            }
            body.put(manage, top = 7)
        }

        if (!reviewMode) {
            val controls = host.stack(true)
            controls.cell(
                host.action(
                    if (tempoFollow) "▶ 按拍领跑" else "🎯 等音慢练",
                    if (tempoFollow) BlueSoft else White, if (tempoFollow) Blue else Ink, 13, if (tempoFollow) BlueBorder else Stroke, 11
                ) {
                    if (!recording && !saving) {
                        tempoFollow = !tempoFollow; prefs.edit().putBoolean("tempo_follow", tempoFollow).apply(); show()
                    }
                },
                1.15f
            )
            controls.cell(host.action("$speed BPM", White, Blue, 13, Stroke, 11) { pickSpeed(true) }, 0.9f)
            controls.cell(
                host.action(
                    if (clickEnabled) "🔔 节拍开" else "🔕 节拍关",
                    if (clickEnabled) Navy else White, if (clickEnabled) White else Ink, 13, Stroke, 11
                ) {
                    if (!recording && !saving) {
                        clickEnabled = !clickEnabled; prefs.edit().putBoolean("guide", clickEnabled).apply(); show()
                    }
                },
                1.0f
            )
            controls.cell(
                host.action(
                    if (rehearsal) "🛡 抗干扰" else "🛡 关",
                    if (rehearsal) Green else White, if (rehearsal) White else Ink, 13, Stroke, 11
                ) {
                    if (!recording && !saving) {
                        rehearsal = !rehearsal; prefs.edit().putBoolean("rehearsal", rehearsal).apply(); show()
                    }
                },
                0.85f
            )
            body.put(controls, top = 8)
        }

        if (reviewMode && report != null) {
            val result = report!!
            val grade = rating(selected, result)
            val kpiRow = host.stack(true)
            fun kpiCard(title: String, value: String, color: Int): LinearLayout = host.stack().apply {
                background = host.panel(White, 14, Stroke); pad(8, 10)
                put(host.label(title, 12, Muted, true))
                put(host.label(value, 22, color, true), top = 2)
            }
            val scoreColor = when {
                grade.intonation == null -> Muted
                grade.intonation >= 85 -> Green
                grade.intonation >= 65 -> Amber
                else -> Red
            }
            kpiRow.cell(kpiCard("音准得分", grade.intonation?.let { "${it}分" } ?: "待定", scoreColor))
            kpiRow.cell(kpiCard("节奏稳定", grade.rhythm?.let { "$it%" } ?: "—", Navy))
            kpiRow.cell(kpiCard("音符匹配", "${grade.matched}/${grade.evaluated}", Blue))
            body.put(kpiRow, top = 10)

            trouble(selected, result, take!!.samples.size)?.let { p ->
                val dCard = host.stack().apply {
                    background = host.panel(RedSoft, 16, Color.rgb(246, 201, 195)); pad(12, 12)
                }
                dCard.put(host.label("🔥 最需改进乐段：第 ${selected.number(p.index)}–${selected.number(p.last)} 小节", 15, Red, true))
                dCard.put(host.label("平均偏差 ${p.avgAbsCents}¢ · ${p.badCount}/${p.totalCount} 个音超出 ±10¢", 13, Muted), top = 3)
                val dBtns = host.stack(true)
                dBtns.cell(host.action("🔁 循环重播此段", Red, White, 14, radius = 11) {
                    if (playing) { output.stop(); playEnded() } else loop(p)
                }, 1.15f)
                if (drill == null) {
                    val slowBpm = max(30, (speed * 0.75).roundToInt())
                    dBtns.cell(host.action("🐢 ${slowBpm} BPM 慢练", White, Blue, 14, Stroke, 11) {
                        startRange(selected.notes[p.index].bar, selected.notes[p.last].bar, true)
                    }, 1f)
                }
                dCard.put(dBtns, top = 10)
                body.put(dCard, top = 10)
            }
        }

        val paper = host.stack().apply { background = host.panel(White, 16, Stroke); pad(6, 8) }
        val step = if (selected.id == "Ode") 2 else 1
        val maxBar = max(selected.widths.size, selected.notes.last().bar)
        for (bar in 1..maxBar step step) {
            val staff = Staff(host, selected, bar, font) { idx ->
                if (reviewMode) replay(idx)
                else if (!recording) {
                    val n = selected.notes[idx]
                    output.reference(hz(n.key.toDouble(), ref)) {}
                    message("示范音：${name(n.key)} (${solfege(n.key)})")
                }
            }
            if (reviewMode) staff.report = report
            rowViews.add(staff)
            val ratio = if (selected.widths.isNotEmpty()) 0.39 else if (reviewMode) 0.32 else 0.24
            paper.put(staff, h = ((contentWidth - 12) * ratio).roundToInt())
        }
        body.put(paper, top = 10)

        if (reviewMode) {
            body.put(host.label("蓝偏低  ·  绿 ±10¢ 准确  ·  红偏高  ·  点音符单音回听", 13, Muted), top = 10)
            body.put(host.action("删除本次录音", Paper, Red, 14, radius = 11) {
                AlertDialog.Builder(host).setTitle("删除这段录音及复盘？")
                    .setNegativeButton("取消", null).setPositiveButton("删除") { _, _ ->
                        stopSound(); reviewMode = false; report = null; take = null
                        io.execute { TakeStore(host, selected).delete() }; show()
                    }.show()
            }, top = 8)
        }

        val statusRow = host.stack(true)
        status = host.label("", 13, Muted, true)
        statusRow.cell(status, 1.8f)
        livePitchBadge = host.label("", 13, Green, true).apply { visibility = GONE }
        statusRow.cell(livePitchBadge!!, 1f)
        footer.put(statusRow)

        if (reviewMode) {
            val result = report!!
            val grade = rating(selected, result)
            status.text = (grade.intonation?.let { "音准 ${it}分" } ?: "已复盘") +
                (grade.rhythm?.let { " · 节奏 $it%" } ?: "") + " · 点音符回听"
            val row = host.stack(true)
            row.cell(host.action("返回练琴", White, Navy, 15, Stroke, 12) { stopSound(); reviewMode = false; show() })
            startStop = host.action("▶ 播放整段", Green, White, 15, radius = 12) {
                if (playing) { output.stop(); playEnded() } else replay(null)
            }
            row.cell(startStop!!, 1.2f)
            footer.put(row, top = 6)
        } else {
            status.text = when {
                saving -> "正在复盘分析…"
                tempoFollow -> "按拍领跑：倒数 1 小节预备拍后光标按 $speed BPM 自动往下跳"
                else -> "等音慢练：自由速度，拉对当前音符再跳下一音"
            }
            val row = host.stack(true)
            val previous = host.action("上次复盘", White, Navy, 14, Stroke, 12) {
                if (take != null && !recording && !saving) { reviewMode = true; show() }
            }
            previous.visibility = if (take != null && !saving) VISIBLE else GONE
            row.cell(previous, 0.9f)

            pauseBtn = host.action("⏸ 暂停", AmberSoft, Amber, 14, radius = 12) { togglePauseTake() }.apply { visibility = GONE }
            row.cell(pauseBtn!!, 0.95f)

            discardBtn = host.action("↺ 重录", RedSoft, Red, 14, radius = 12) { discardTake() }.apply { visibility = GONE }
            row.cell(discardBtn!!, 0.85f)

            startStop = host.action("● 开始录音", Green, White, 15, radius = 12) {
                if (recording) finishTake()
                else if (!saving) requireMic { beginTake() }
            }
            row.cell(startStop!!, 1.25f, h = 48)
            footer.put(row, top = 6)

            if (take == null && !saving && drill == null) {
                val start = startStop!!
                start.isEnabled = false
                io.execute {
                    val saved = TakeStore(host, selected).read()
                    val result = saved?.let { review(selected, it.frames, it.ref) }
                    post {
                        if (here == token && !recording && !saving && !closed) {
                            start.isEnabled = true
                            if (saved != null) { take = saved; report = result; previous.visibility = VISIBLE }
                        }
                    }
                }
            }
        }
    }

    private fun focusNote(i: Int) {
        if (i == guideIndex && i >= 0) return
        guideIndex = i
        rowViews.forEach { row ->
            row.selected = i
            row.invalidate()
            if (row.contains(i) && (recording || scaleMode == 1)) {
                val top = (row.parent as View).top + row.top
                if (top < scroll.scrollY || top + row.height > scroll.scrollY + scroll.height) {
                    scroll.smoothScrollTo(0, (top - host.dp(24)).coerceAtLeast(0))
                }
            }
        }
    }

    private fun playEnded() {
        repeatToken++
        playing = false
        awake()
        startStop?.text = "▶ 播放整段"
        focusNote(-1)
    }

    private fun replay(index: Int?) {
        val saved = take ?: return
        val item = index?.let { report?.pairs?.get(it) }
        if (index != null && item == null) { message("该音暂无可靠匹配录音"); return }
        val from = item?.let { max(0, it.first - RATE / 10) } ?: 0
        val to = item?.let { min(saved.samples.size, it.end + RATE / 6) } ?: saved.samples.size
        playing = true
        awake()
        startStop?.text = "⏹ 停止播放"
        focusNote(index ?: -1)
        if (index != null && item != null) {
            val n = song.notes[index]
            val delta = report!!.delta(index, n)!!
            status.text = "第 ${song.number(index)} 小节 ${name(n.key)}(${solfege(n.key)}) " +
                if (abs(delta) > 50) "待确认" else "${if (delta > 0) "+" else ""}$delta¢"
        }
        output.replay(saved.samples, from, to) { ok ->
            playEnded()
            if (!ok) message("无法播放录音")
        }
    }

    private fun beginTake() {
        if (!active || recording || saving) return
        recording = true
        pausedRec = false
        awake()
        guideIndex = -1
        val selected = song
        val countInBeats = if (tempoFollow) max(2, selected.pulseCount).toDouble() else 0.0
        follower = ScoreFollower(selected.notes, speed, tempoFollow, countInBeats)
        input.rehearsal = rehearsal
        input.calibration = ref
        input.targetMode = -1

        startStop?.apply { text = "✓ 完成复盘"; background = host.panel(Blue, 12) }
        pauseBtn?.apply { visibility = VISIBLE; text = "⏸ 暂停" }
        discardBtn?.visibility = VISIBLE
        livePitchBadge?.visibility = VISIBLE
        status.text = "准备录音…"
        scroll.scrollTo(0, 0)
        focusNote(0)

        val button = startStop
        input.start(ref, speed, true, {
            if (clickEnabled) output.click(speed, max(1, selected.pulseCount), {}, { message("节拍启动失败，仍在录音") })
        }, { f ->
            if (pausedRec) return@start
            val sec = max(0.0, f.sample.toDouble() / RATE)
            val s = sec.toInt()
            val duration = "%02d:%02d".format(s / 60, s % 60)
            status.text = if (tempoFollow && sec * speed / 60.0 < countInBeats) {
                "预备拍 ${ceil(countInBeats - sec * speed / 60.0).toInt()}"
            } else "录音中 $duration"

            if (f.freq > 0 && !f.noisy) {
                val m = midi(f.freq, ref)
                val k = m.roundToInt()
                val c = ((m - k) * 100).roundToInt()
                livePitchBadge?.text = "${if (showSolfege) solfege(k) else name(k)} ${if (c >= 0) "+" else ""}${c}¢"
                livePitchBadge?.setTextColor(if (abs(c) <= 10) Green else if (c > 0) Red else Blue)
            } else if (f.noisy) {
                livePitchBadge?.text = "NOISY"
                livePitchBadge?.setTextColor(Amber)
            }

            val curIdx = follower?.update(f, ref, sec) ?: -1
            if (curIdx >= 0) focusNote(curIdx)
        }, { saved ->
            if (closed || (startStop !== button && !saving)) return@start
            output.stop()
            recording = false; pausedRec = false; saving = true; awake()
            val offset = if (tempoFollow) (countInBeats * 60 / saved.bpm * RATE).toInt() - RATE / 8 else 0
            val analysis = saved.frames.map { if (it.sample < offset) it.copy(freq = 0.0) else it }
            val data = saved.copy(frames = analysis)
            io.execute {
                val result = review(selected, analysis, saved.ref)
                val valid = result.pairs.any { it != null }
                val written = valid && (selected.id == "drill" || runCatching { TakeStore(host, selected).write(data) }.isSuccess)
                post {
                    if (!closed) {
                        saving = false
                        if (valid) {
                            val grade = rating(selected, result)
                            recordPracticeSession(selected, data.samples.size / RATE, grade.intonation, grade.rhythm)
                            take = data; report = result; reviewMode = true
                            if (!written) message("保存失败，本次仅供临时回听")
                        } else message("未检测到足够清晰的小提琴声，保留上次录音")
                        show()
                    }
                }
            }
        }, {
            if (closed) return@start
            recording = false; pausedRec = false; saving = false; output.stop(); show(); message("无法录音，请检查麦克风")
        })
    }

    private fun togglePauseTake() {
        if (!recording) return
        pausedRec = !pausedRec
        input.setPause(pausedRec)
        if (pausedRec) {
            output.stop(); pauseBtn?.text = "▶ 继续"; status.text = "已暂停 · 可继续、放弃或完成复盘"
        } else {
            pauseBtn?.text = "⏸ 暂停"
            if (clickEnabled) output.click(speed, if (song.pulseCount == 4) 4 else 1, {}, {})
            status.text = "继续录音中…"
        }
    }

    private fun discardTake() {
        if (!recording) return
        output.stop(); input.cancelRecording()
        recording = false; pausedRec = false; saving = false; awake()
        message("已放弃本次录音"); show()
    }

    private fun finishTake() {
        output.stop(); input.stopListening()
        recording = false; pausedRec = false; saving = true
        status.text = "正在复盘分析…"
        startStop?.isEnabled = false; pauseBtn?.isEnabled = false; discardBtn?.isEnabled = false; awake()
    }

    // ==================== TAB 5: 现代月历练习日历 ====================
    private fun recordPracticeSession(selected: Score, seconds: Int, scoreVal: Int?, rhythmVal: Int?) {
        val today = LocalDate.now().toString()
        val key = "day-$today"
        val title = if (selected.id == "drill") "${scores[choice].title} ${selected.title}" else selected.title
        val scoreStr = scoreVal?.let { " · 音准 ${it}分" } ?: ""
        val rhythmStr = rhythmVal?.let { " · 节奏 $it%" } ?: ""
        val entry = "${LocalTime.now().toString().take(5)}  $title · ${seconds}秒$scoreStr$rhythmStr"
        val updated = ((prefs.getString(key, "").orEmpty() + "\n" + entry).trim()).takeLast(4000)
        val edit = prefs.edit()
            .putString(key, updated)
            .putInt("sec-$today", prefs.getInt("sec-$today", 0) + seconds)
            .putInt("cnt-$today", prefs.getInt("cnt-$today", 0) + 1)
        if (scoreVal != null) {
            edit.putInt("scsum-$today", prefs.getInt("scsum-$today", 0) + scoreVal)
                .putInt("sccnt-$today", prefs.getInt("sccnt-$today", 0) + 1)
        }
        edit.putLong("day-ts-$today", System.currentTimeMillis()).apply()
        if (CloudSync.loadConfig(prefs, defaultSyncUrl).loggedIn) {
            triggerCloudSync(silent = true)
        }
    }

    private fun calendarPage() {
        val counts = mutableMapOf<LocalDate, Int>()
        var monthDays = 0; var monthSec = 0; var scoreSum = 0; var scoreCnt = 0
        for (d in 1..calMonth.lengthOfMonth()) {
            val dt = calMonth.atDay(d); val ds = dt.toString()
            val eff = max(prefs.getInt("cnt-$ds", 0), if (!prefs.getString("day-$ds", "").isNullOrBlank()) 1 else 0)
            if (eff > 0) { counts[dt] = eff; monthDays++ }
            monthSec += prefs.getInt("sec-$ds", 0)
            scoreSum += prefs.getInt("scsum-$ds", 0)
            scoreCnt += prefs.getInt("sccnt-$ds", 0)
        }

        val statsRow = host.stack(true)
        fun statCard(label: String, value: String, color: Int) = host.stack().apply {
            background = host.panel(White, 14, Stroke); pad(8, 10)
            put(host.label(label, 12, Muted, true))
            put(host.label(value, 20, color, true), top = 2)
        }
        statsRow.cell(statCard("本月打卡", "${monthDays} 天", Green))
        statsRow.cell(statCard("累计时长", "${max(0, (monthSec + 30) / 60)} 分钟", Blue))
        statsRow.cell(statCard("平均音准", if (scoreCnt > 0) "${scoreSum / scoreCnt}分" else "—", Navy))
        body.put(statsRow)

        val calCard = host.stack().apply { background = host.panel(White, 18, Stroke); pad(12, 12) }
        val nav = host.stack(true)
        nav.put(host.action("‹ 上月", CardSoft, Ink, 14, Stroke, 10) { calMonth = calMonth.minusMonths(1); show() }, w = 72)
        nav.cell(host.label("${calMonth.year} 年 ${calMonth.monthValue} 月", 17, Ink, true))
        nav.put(host.action("下月 ›", CardSoft, Ink, 14, Stroke, 10) { calMonth = calMonth.plusMonths(1); show() }, w = 72)
        calCard.put(nav)

        val grid = MonthCalendarView(host) { date -> calSelected = date; show() }
            .apply { bind(calMonth, calSelected, counts) }
        calCard.put(grid, h = 270, top = 8)
        body.put(calCard, top = 12)

        val dayKey = calSelected.toString()
        val detailCard = host.stack().apply { background = host.panel(White, 18, Stroke); pad(14, 14) }
        val headRow = host.stack(true)
        headRow.cell(host.label("$dayKey${if (calSelected == LocalDate.now()) "（今天）" else ""} 练习记录", 16, Ink, true).apply { gravity = Gravity.START })
        headRow.put(host.action("清空当天", RedSoft, Red, 13, radius = 9) {
            AlertDialog.Builder(host).setMessage("清空 $dayKey 的练习记录和笔记？")
                .setNegativeButton("取消", null).setPositiveButton("清空") { _, _ ->
                    prefs.edit().remove("day-$dayKey").remove("day-$dayKey-note")
                        .remove("sec-$dayKey").remove("cnt-$dayKey").remove("scsum-$dayKey").remove("sccnt-$dayKey").apply()
                    show()
                }.show()
        }, w = 82)
        detailCard.put(headRow)

        val logText = prefs.getString("day-$dayKey", "").orEmpty()
        if (logText.isBlank()) {
            detailCard.put(host.label("当天暂无录音记录，练琴复盘后会自动打卡。", 14, Muted), top = 10)
        } else {
            for (line in logText.lines().reversed()) {
                detailCard.put(host.label(line, 14, Ink).apply {
                    gravity = Gravity.START; background = host.panel(CardSoft, 10, Stroke); pad(10, 8)
                }, top = 8)
            }
        }

        val noteInput = EditText(host).apply {
            hint = "记下今天拉了哪些段落、音准/换把心得…"
            setText(prefs.getString("day-$dayKey-note", ""))
            minLines = 3; maxLines = 5; background = host.panel(CardSoft, 12, Stroke); pad(12, 10)
        }
        detailCard.put(noteInput, top = 12)
        detailCard.put(host.action("保存当日笔记", Blue, White, 15, radius = 12) {
            prefs.edit()
                .putString("day-$dayKey-note", noteInput.text.toString())
                .putLong("day-ts-$dayKey", System.currentTimeMillis())
                .apply()
            message("已保存 $dayKey 练琴笔记")
            if (CloudSync.loadConfig(prefs, defaultSyncUrl).loggedIn) {
                triggerCloudSync(silent = true)
            }
        }, top = 10)
        body.put(detailCard, top = 12)
    }
}
