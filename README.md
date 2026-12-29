<h1 align="center">𝄞 弦音 · Violin Trainer 3.0</h1>

<p align="center">
  <strong>面向独奏与乐团排练的小提琴全栈练琴工作台（Android + macOS + 自托管多端云同步）</strong><br />
  高质感紧凑仪表盘 · 实时流式进度与结果报告 · 3.0 抗伴奏听音扒谱 · 电脑 ⇄ 手机同账号云同步 · 逐行原谱改谱 · 抗干扰大字变绿调音盘
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><strong>直接下载 v3.0.0 安装包</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#3-分钟快速上手">快速上手</a>
  &nbsp;&middot;&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;&middot;&nbsp;
  <a href="#核心能力与实测指标">核心能力</a>
  &nbsp;&middot;&nbsp;
  <a href="#自托管多端云同步电脑--手机互通">多端云同步</a>
  &nbsp;&middot;&nbsp;
  <a href="#开发者构建与测试">构建验证</a>
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><img src="https://img.shields.io/badge/Release-v3.0.0-2563eb?style=flat-square" alt="Release v3.0.0" /></a>
  <img src="https://img.shields.io/badge/Android-8.0%2B%20APK-059669?style=flat-square" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Universal%20DMG-102a4c?style=flat-square" alt="macOS Universal" />
  <img src="https://img.shields.io/badge/Sync-Self--Hosted%20Cloud-7c3aed?style=flat-square" alt="Self-Hosted Cloud Sync" />
  <img src="https://img.shields.io/badge/OMR-homr%2096%25--100%25-d97706?style=flat-square" alt="OMR homr" />
</p>

<br />

<p align="center">
  <img src="docs/assets/showcase-library.png" width="920" alt="弦音 3.0 深海仪表盘 + 多彩快捷入口 + 紧凑乐谱卡片工作台" />
</p>

---

## 3 分钟快速上手

前往 [**GitHub Releases 最新版 (v3.0.0)**](https://github.com/LiPume/violin_trainer/releases/latest) 按设备下载，**开箱即用**：

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| **Android 手机** | `ViolinTrainer-3.0.0.apk` | Android 8.0+ 直接安装；含 5 大标签、顶部彩色快捷栏、实时任务进度条与云同步 |
| **macOS 电脑** | `Xianyin-macOS-Universal-3.0.0.dmg` | 支持 Apple Silicon 与 Intel（macOS 13+）；拖入「应用程序」即用，内置高精度 AI 引擎与流式链接扒谱 |
| **Windows / 免安装版** | `Xianyin-Offline-3.0.0.zip` | 解压后用 Chrome / Edge 打开 `index.html`，所有数据默认保存本机，可选登录自建云同步 |

> **首次打开 macOS 提示未公证时**：右键点击「弦音.app」→「打开」，或在「系统设置 → 隐私与安全性」点击「仍要打开」。

### 3.0 相比旧版的 5 大跃升

1. **全新紧凑高质感工作台，一眼找到全部入口**：首页改用深海仪器总览卡（曲库数 / 本月练琴 / 云同步状态）+ 3 栏彩色语义快捷入口（📷 扫图导 PDF / 🎬 抖音 B 站转谱 / 🪜 音阶 & 🎯 调音），乐谱卡片直接提供 **`✏️ 改谱`** 与 **`🎻 练琴`** 按钮；彻底消除技术黑话，直白区分「电脑高精度 AI 引擎」与「本机基础离线模式」。
2. **彻底根治链接转谱“石沉大海” + 实时流式进度 + 识别结果汇报卡**：
   - 修复 macOS 原生客户端子进程 64 KB 管道缓冲死锁，升级全链路流式进度推送；
   - 顶部常驻蓝色渐变实时进度条（关闭弹窗或切换页面继续显示百分比与当前阶段）；
   - 导入图片/PDF/视频/链接完成后自动弹出 **4 格 KPI 识别报告卡**（调号 / 拍号与 BPM / 小节与音符数 / 拍数校验结果），识别出什么一目了然。
3. **3.0 抗伴奏小提琴听音扒谱引擎**：引入 **HPSS 谐波/打击乐分离去鼓 + 185 Hz 4 阶高通切低音伴奏 + 两阶段 Key-Aware Viterbi 单声部解码 + 动态拍网 Warping + 8 档强拍相位寻优**，大幅减少跨小节碎延音，实测 B 站流行演奏音频自动判准调号且节奏规整易微调，并附带 `0.6× / 0.8× / 1.0×` 原曲变速不变调播放器。
4. **电脑 ⇄ 手机多端账户云同步（开源自托管）**：附带零依赖 Python 标准库服务端（[`server/sync_server.py`](server/sync_server.py)，SQLite WAL + PBKDF2 密码哈希 + 30 天免登录 Token，内存 `<25 MB`），登录后电脑识谱/改谱、文件夹星标与手机每日练琴打卡和笔记全自动双向合并同步。
5. **保留并打磨全部练琴核心**：逐行「原谱截图 + 电子谱」上下对照与 Sibelius 快捷键改谱、打开即自动拾音的大字居中变绿调音盘（音名/唱名一键切换）、12 大调/7 小调温暖弦乐领奏与 Drone 音阶陪练、乐团排练抗干扰引擎、灾难乐段循环重播与 75% 慢练。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-media.png" width="450" alt="音视双模链接转谱弹窗与实时流式进度条" /><br />
      <strong>音视双模链接转谱 &amp; 实时流式进度条</strong><br />
      <sub>弹窗内与页面顶部双进度实时推进 · 关闭弹窗后台继续 · 智能区分贴谱与纯音频</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-result.png" width="450" alt="识别完成 4 格 KPI 结果汇报弹窗" /><br />
      <strong>识别结果 4 格 KPI 汇报卡</strong><br />
      <sub>调号 · 拍速 · 小节音数 · 拍数健康度一目了然 · 一键去逐行微调或直接开练</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-sync.png" width="450" alt="电脑与手机多端云同步登录弹窗" /><br />
      <strong>电脑 ⇄ 手机多端云同步账户</strong><br />
      <sub>自托管轻量化服务端 · 30 天免登录 · 曲谱、文件夹与练琴日历智能合并防覆盖</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-editor.png" width="450" alt="3.0 听音结果与原地 Sibelius 快捷键改谱" /><br />
      <strong>3.0 抗伴奏听音成谱 &amp; Sibelius 快捷键改谱</strong><br />
      <sub>HPSS 去鼓 + 强拍相位对齐 · 拍面整洁易微调 · 支持逐行原谱对照与 60 步撤销</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-tuner.png" width="450" alt="大字居中变绿调音盘与节拍器" /><br />
      <strong>自动监听大字变绿调音盘</strong><br />
      <sub>音名/唱名互斥切换居中放大 · 拉准整块变绿 · 排练厅抗干扰模式 · 顶部精巧音叉</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-calendar.png" width="450" alt="3.0 多彩月历练习日历" /><br />
      <strong>多彩月历打卡与跨端复盘笔记</strong><br />
      <sub>月度天数/时长/均分语义卡片 · 每日流水与心得 · 双端自动云同步</sub>
    </td>
  </tr>
</table>

---

## 核心能力与实测指标

### 1. 本机离线模式 vs 电脑高精度引擎区别

| 场景 | 手机本机离线模式 | 电脑高精度 AI 引擎（含手机局域网连接） |
| --- | --- | --- |
| 清晰黑白印刷谱拍照 | ✅ 纯离线直接可用 | ✅ **96–100% 准确率** |
| 手写指法/弓法/多页 PDF | ⚠️ 易受手写干扰 | ✅ 自动去彩色笔迹 + 保留每行原谱对照 |
| 抖音 / B 站 / 小红书链接转谱 | ❌ 需连接电脑引擎 | ✅ 自动抽取视频贴谱（`homr`）或 3.0 听音扒谱 |
| 调音 / 节拍 / 音阶 / 跟谱 / 日历 | ✅ 100% 离线完整可用 | ✅ 100% 离线完整可用 + 云同步互通 |

### 2. 近场小提琴抗干扰音高引擎 (`NearFieldV3`)

| 实测排练场景 | 原版 YIN 有效帧率 | **NearFieldV3 有效帧率** | 原版大跳变率 (>150¢) | **NearFieldV3 大跳变率** |
| --- | :---: | :---: | :---: | :---: |
| 乐团排练《碟中谍》片段 A | 8.2% | **52.5% (6.4×)** | 24.9% | **9.3% (↓63%)** |
| 乐团排练《碟中谍》片段 B | 8.7% | **63.3% (7.3×)** | 22.4% | **3.0% (↓87%)** |
| 乐团排练《寻一页星光》二提 | 38.6% | **78.1% (2.0×)** | 14.9% | **1.9% (↓87%)** |
| 弦乐排练《寻一页星光》33–53 | 50.4% | **68.9% (1.4×)** | 25.6% | **6.8% (↓73%)** |
| 独奏《克莱采尔》4 组练习 (A/B/C/D) | — | **100% 匹配 (32/32, 32/32, 24/24, 4/4)** | — | **0 多余音** |

### 3. Sibelius 风格原地改谱快捷键（电脑端编辑模式）

| 快捷键 | 操作 | 快捷键 | 操作 |
| --- | --- | --- | --- |
| `A`–`G` | 直接设为最近八度的对应音名 | `1`–`6` | 32 分 / 16 分 / 8 分 / 4 分 / 2 分 / 全音符 |
| `↑` / `↓` | 音高微调 ±1 级 | `Shift + ↑` / `↓` | 整八度升降（±8va） |
| `.`（句点） | 切换附点时值 | `7` / `8` / `9` / `0` | 升号 ♯ / 降号 ♭ / 还原 ♮ / 随调号 |
| `R` / `T` / `B` | 切换休止符 / 延音线 / 小节线 | `I` 或 `空格` / `Delete` | 后插新音符 / 删除选中音符 |
| `←` / `→` | 切换上一个 / 下一个音符 | `⌘Z` / `⌘⇧Z` | 60 步撤销 / 重做 |

---

## 自托管多端云同步（电脑 ⇄ 手机互通）

弦音 3.0 内置完全自托管、零第三方依赖的云同步服务端 [`server/sync_server.py`](server/sync_server.py)（纯 Python 标准库 + SQLite WAL，内存占用 `<25 MB`，支持通过 Caddy/Nginx 挂载在 `/violin-api` 子路径，与已有业务零冲突）：

```sh
# 方式 1：在自己的 Linux 服务器一键部署（自动安装 systemd 服务 + 配置 Caddy 反代 + 创建账号）
bash server/deploy_hk.sh root@你的服务器IP 你的账号 你的密码 [可选SSH私钥路径]

# 方式 2：本地或内网直接运行
python3 server/sync_server.py --host 0.0.0.0 --port 8770 --db ./xianyin_sync.db
```

部署完成后，在 macOS 电脑端顶栏点 **「登录云同步」**、在 Android 手机端顶栏点 **「☁️ 云同步」**，填写服务器地址（如 `https://你的域名或IP/violin-api`）与同一账号即可双向自动同步曲谱、文件夹分类与每日练琴打卡记录。不登录账号时，所有数据保持 **100% 本地离线存储**。

---

## 开发者构建与测试

<details>
<summary><strong>展开查看：桌面端测试与打包、Android 构建与录音回归验证</strong></summary>

### 1. 桌面端测试与 macOS 通用打包

需要 Node.js 20+ 与 Xcode Command Line Tools：

```sh
# 运行桌面端全部算法、跟谱、抗干扰、音阶生成与导出单元测试（12 项）
node --test desktop/test.cjs

# 构建 macOS Universal DMG/ZIP 与跨平台免安装离线版 ZIP（输出至 build/desktop/）
bash desktop/package.sh
```

### 2. Android 单元测试、录音回归与 APK 构建

需要 JDK 11/21 与 Android SDK 36.1：

```sh
# 本机快速构建、JUnit 单元测试（14 项）与 v2/v3 签名校验
bash tools/build_local.sh

# 启用真实录音回归测试（需本地 ffmpeg 与 demo/*.m4a）
CHECK_VIOLIN_DEMOS=1 bash tools/build_local.sh
```

</details>
