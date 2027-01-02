<h1 align="center">𝄞 弦音 · Violin Trainer 3.2</h1>

<p align="center">
  <strong>面向独奏练习与乐团排练的小提琴全平台工作台（macOS + iPhone / iPad + Android + 自托管云同步）</strong><br />
  iPhone/iPad 全屏免装 PWA · 全端应用内一键更新 · 排练抗干扰 G–E 全弦调音 · 扫图/PDF/抖音B站转谱 · 逐行原谱改谱 · 录音复盘纠错
</p>

<p align="center">
  <a href="https://lipume.github.io/violin_trainer/"><strong>📱 Android / iPhone / iPad 直接打开</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><strong>下载 v3.2.0 安装包</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="docs/QUICKSTART.md"><strong>3 分钟快速上手指南</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;&middot;&nbsp;
  <a href="#核心能力与实测数据">实测数据</a>
  &nbsp;&middot;&nbsp;
  <a href="#自托管多端云同步">多端云同步</a>
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><img src="https://img.shields.io/badge/Release-v3.2.0-2563eb?style=flat-square" alt="Release v3.2.0" /></a>
  <a href="https://lipume.github.io/violin_trainer/"><img src="https://img.shields.io/badge/iPhone%20%2F%20iPad-PWA%20全屏免装-7c3aed?style=flat-square" alt="iOS iPadOS PWA" /></a>
  <img src="https://img.shields.io/badge/Android-8.0%2B%20APK-059669?style=flat-square" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Universal%20DMG-102a4c?style=flat-square" alt="macOS Universal" />
  <img src="https://img.shields.io/badge/Update-全端应用内一键更新-d97706?style=flat-square" alt="In-App Auto Update" />
</p>

<br />

<p align="center">
  <img src="docs/assets/showcase-library.png" width="920" alt="弦音 3.0 曲库工作台：深海状态总览卡、快捷导入入口与紧凑乐谱卡片" />
</p>

---

## 快速上手（3 分钟用起来）

> 完整图文教程与常见问题排查见 [**《弦音 3.0 快速上手手册》**](docs/QUICKSTART.md)。

### 1. 选择网页版或客户端

**网页版 3.2.1** 支持 Android Chrome。打开 [弦音](https://lipume.github.io/violin_trainer/)，从 Chrome 菜单安装到主屏幕。手机底部有调音、节拍、音阶、练琴和日历五个入口。标准音默认 442 Hz，可在表盘下方修改。首次请联网加载，练琴前可断网重开测试缓存。

Android APK 和浏览器分别保存本地录音和设置。使用相同账户同步乐谱与日历后，请检查曲库是否齐全。网页版支持未压缩的 MusicXML，压缩的 MXL 请用 APK 导入。网页版使用浏览器音频接口，APK 在设备支持时优先请求原始音频。

前往 [**GitHub Releases 最新版 (v3.2.0)**](https://github.com/LiPume/violin_trainer/releases/latest) 下载，或直接用苹果设备 Safari 打开在线全屏版（登录后**默认直达调音器**），**后续新版本均支持在应用内直接一键更新，无需再手动重装**：

| 平台 | 获取方式 | 更新方式 |
| --- | --- | --- |
| **iPhone / iPad (iOS / iPadOS)** | Safari 打开 [**https://lipume.github.io/violin_trainer/**](https://lipume.github.io/violin_trainer/) → 点「分享」→「添加到主屏幕」 | **自动热更新**：打开即登录/注册门户，进入后默认直达调音器；有新版 1 秒在线刷新 |
| **macOS 电脑** | `Xianyin-macOS-Universal-3.2.0.dmg`（Apple Silicon & Intel 通用） | **应用内一键更新**：点右上角版本徽章自动下载、保留个人曲库并重启升级 |
| **Android 手机** | `ViolinTrainer-3.2.0.apk`（Android 8.0+） | **应用内一键更新**：自动提示新版，点击后后台下载并直接拉起系统覆盖安装 |
| **Windows / 免安装版** | `Xianyin-Offline-3.2.0.zip`（解压后浏览器打开 `index.html`） | 自动提示最新 Release 版本 |

> **macOS 首次打开提示“无法验证开发者”**：在「应用程序」里右键点击 `弦音.app` → 选择「打开」，或在「系统设置 → 隐私与安全性」点「仍要打开」即可。

### 2. 日常练琴 5 步推荐用法

1. **打开就调音（5 秒稳锁四根弦）**：进入「调音与节拍」即**自动实时拾音**（轻触表盘暂停/继续）。支持「音名 `A4` / 唱名 `La`」一键切换、中央超大字号居中显示、**拉准瞬间整块中栏同步变绿**。排练厅嘈杂时打开 **🛡 抗干扰**，有效屏蔽周围管乐/低音轰鸣，同时完整保留第四根弦 G 弦（172–196 Hz 弱基频亦可稳锁）。
2. **导入自己的乐谱或抖音/B站链接**：
   - **扫图 / PDF 乐谱**：直接拖入拍照谱、带手写指法的纸质谱、PDF 或 MusicXML；电脑端自动去彩色笔迹识别，并保留**每一行的原谱截图对照**。
   - **抖音 / B 站链接转谱**：点击 **`🎬 抖音 / B 站链接转谱`** 整段粘贴分享文案或选择本地视频/音频；可选「✨ 智能双模 / 🎬 仅识别视频贴谱 / 🎵 仅听音扒谱」，页面顶部实时显示百分比进度条，完成后弹出 **4 格 KPI 识别报告卡** 并附带 `0.6× / 0.8× / 1.0×` 原曲慢放。
3. **逐行对照秒改错音**：点曲谱卡片上的 **`✏️ 改谱`**，每行电子谱正上方紧贴对应原谱截图，自动标出缺拍/多拍小节；按 Sibelius 习惯快捷键（`A–G` 改音名、`1–6` 改时值、`.` 附点、`↑/↓` 移音、`⌘Z` 撤销）几秒修完实时同步。
4. **按需选择练琴模式 & 后期纠错复盘**：
   - **熟谱跟拍过曲（默认）**：使用 **`▶ 按拍领跑`** + **`🔔 节拍声：开`**，程序按曲谱真实拍号（`6/8` 强-弱-弱-次强-弱-弱、`3/4`、`4/4` 等）先打 1 小节预备拍，光标随后严格按 BPM 哒哒哒一排排往下跳并自动滚屏。
   - **生谱慢练 / 后期纠错**：点 **`▶ 按拍领跑`** 切到 **`🎯 等音慢练`** 或用 **`选小节`** 单独圈出 4–8 小节慢慢拉完，点「完成复盘」即可查看逐音红（偏高）/蓝（偏低）/绿（±10¢ 准确）标注，并自动抓出**最薄弱乐段**支持 **🔁 循环重播** 与 **🐢 75% 慢练**。
5. **音阶热身 & 电脑手机云同步**：在「🪜 音阶陪练」用 12 大调 / 7 小调温暖弦乐领奏或持续主音 Drone 热身；登录自建云同步账号后，电脑识谱改谱与手机练琴日历自动双向互通。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-practice.png" width="450" alt="出版级紧凑五线谱与按拍领跑练琴工作台" /><br />
      <strong>出版级紧凑谱面 &amp; 按拍领跑练琴台</strong><br />
      <sub>支持按拍领跑 / 等音慢练一键切换 · 真实拍号预备拍 · 选小节与录音复盘纠错</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-editor.png" width="450" alt="原地 Sibelius 快捷键改谱与 3.0 听音成谱" /><br />
      <strong>逐行原谱改谱 &amp; 3.0 听音成谱</strong><br />
      <sub>A–G/1–6 西贝柳斯快捷键秒修 · 拍照/视频谱自带逐行原图上下对照与拍数校验</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-media.png" width="450" alt="音视双模链接转谱弹窗与实时流式进度条" /><br />
      <strong>抖音 / B 站双模转谱 &amp; 实时流式进度</strong><br />
      <sub>弹窗内与页面顶部双进度实时推送 · 关闭弹窗后台继续 · 有贴谱识图无谱听音</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-result.png" width="450" alt="识别完成 4 格 KPI 结果汇报弹窗" /><br />
      <strong>识别结果 4 格 KPI 汇报卡</strong><br />
      <sub>调号 · 拍速 · 小节音数 · 拍数校验一目了然 · 一键进入逐行微调或直接开练</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-tuner.png" width="450" alt="自动监听大字变绿调音盘与节拍器" /><br />
      <strong>自动监听大字变绿调音盘</strong><br />
      <sub>音名/唱名一键切换居中放大 · 拉准整块变绿 · 排练抗干扰稳锁 G/D/A/E 四弦</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-scales.png" width="450" alt="12 大调与 7 小调发声陪练" /><br />
      <strong>双端音阶与琶音发声陪练</strong><br />
      <sub>12 大调 + 7 小调（自然/旋律/琶音）· 温暖弦乐领奏 · 持续主音 Drone · 实时标绿</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-sync.png" width="450" alt="三端统一首屏注册与登录门户页" /><br />
      <strong>三端统一首屏注册 / 登录门户</strong><br />
      <sub>深海声学仪表卡片 + 30 天免登录 · 支持随时切换离线模式 · 跨设备自动同步曲库与日历</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-calendar.png" width="450" alt="3.0 多彩月历练习日历" /><br />
      <strong>多彩月历打卡与跨端复盘笔记</strong><br />
      <sub>月度天数 / 时长 / 均分统计 · 每日练习流水卡片 · 复盘心得与 JSON 导出</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-ipad.png" width="450" alt="iPad 横屏大号电子谱架自适应视图" /><br />
      <strong>iPad 横竖屏电子谱架 &amp; iPhone 全屏 PWA</strong><br />
      <sub>Safari「添加到主屏幕」即原生全屏图标 · 免开发者年费与 7 天续签 · 自动在线热更新</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-update.png" width="450" alt="应用内一键检查并自动更新重启弹窗" /><br />
      <strong>全平台应用内一键更新</strong><br />
      <sub>macOS 原生下载校验并自动迁移曲库重启 · Android 应用内下载覆盖 · iOS 1 秒在线热刷新</sub>
    </td>
  </tr>
</table>

---

## 核心能力与实测数据

### 1. 本机离线模式 vs 电脑高精度 AI 引擎

| 场景 | 手机本机离线模式 | 电脑高精度 AI 引擎（含手机局域网连接） |
| --- | --- | --- |
| 调音 / 抗干扰 / 节拍 / 音阶 / 跟谱 / 日历 | ✅ 100% 离线完整可用 | ✅ 100% 离线完整可用 + 云同步互通 |
| 清晰黑白印刷谱拍照 | ✅ 纯离线直接识别 | ✅ **96–100% 准确率** |
| 手写指法/弓法/多页 PDF | ⚠️ 易受手写笔迹干扰 | ✅ 自动去彩色笔迹 + 保留逐行原谱截图 |
| 抖音 / B 站 / 小红书链接转谱 | ❌ 需连接同局域网电脑引擎 | ✅ 自动抽取视频贴谱（`homr`）或 3.0 抗伴奏听音扒谱 |

### 2. 近场小提琴抗干扰音高引擎（双端统一纯 DSP，零模型体积）

针对排练厅低频轰鸣（`<185 Hz` 占合奏能量约一半）与多乐器串音，采用 **135 Hz 4 阶 Butterworth 高通 + 温和近场预加重 + 4096 点高分辨率局部谱白化 + 1–8 次谐波梳状显著性 + 自身谐波影子隔离（防止 G 弦 196 Hz 与 E 弦 659 Hz 自身泛音触发误杀）+ 3 帧 Track-Lock**。

- **全音域低音保护**：实测第四根弦 **G3（196 Hz，即使基频极弱或归零）及偏低失准的 G 弦（172–184 Hz）** 在开启抗干扰后清晰度均达 `0.95+` 稳锁不丢；同时遇到旁人吹奏不同音高的竞争乐器仍 100% 精准点亮 `NOISY` 拦截。
- **4 段真实乐团排练合奏录音定量回归**（对比原版 YIN）：

| 实测排练合奏录音 | 原版 YIN 有效帧率 | **3.0 抗干扰有效帧率** | 原版大跳变率 (>150¢) | **3.0 抗干扰大跳变率** |
| --- | :---: | :---: | :---: | :---: |
| 乐团排练《碟中谍》片段 A | 8.2% | **66.5% (8.1×)** | 24.9% | **9.2% (↓63%)** |
| 乐团排练《碟中谍》片段 B | 8.7% | **83.9% (9.6×)** | 22.4% | **5.0% (↓78%)** |
| 乐团排练《寻一页星光》二提 | 38.6% | **87.6% (2.3×)** | 14.9% | **2.7% (↓82%)** |
| 弦乐排练《寻一页星光》33–53 | 50.4% | **88.7% (1.8×)** | 25.6% | **9.2% (↓64%)** |
| 独奏《克莱采尔》4 组练习 (A/B/C/D) | — | **100% 匹配 (32/32, 32/32, 24/24, 4/4)** | — | **0 多余音** |

### 3. 高精度识谱（OMR）与 3.0 听音扒谱

- **图片 / PDF 识谱**：深度集成开源深度学习引擎 [**homr**](https://github.com/liebharc/homr)（MIT，ONNX CPU 运行）+ 彩色手写笔迹清洗预处理。真实谱面实测音高精确匹配率（LCS）：水印指法谱 **100.0%**、手机斜拍纸质谱 **100.0%**、满屏彩色手写谱 **99.3%**、多小节休止电子 PDF **96.2%**。
- **抖音 / B 站音视双模转谱**：
  - 视频画面贴有乐谱时，自动检测、抽帧去重拼接并用 `homr` 识谱（自带逐行原视频截图对照）；
  - 纯音频视频自动切入 **3.0 听音引擎**（HPSS 谐波/打击乐分离去鼓 + 185 Hz 高通切低音 + 两阶段 Key-Aware Viterbi + 动态拍网 Warping + 8 档强拍相位寻优），并附带原曲 `0.6× / 0.8× / 1.0×` 变速不变调对照播放器。

### 4. Sibelius 风格原地改谱快捷键（电脑端编辑模式）

| 快捷键 | 操作 | 快捷键 | 操作 |
| --- | --- | --- | --- |
| `A`–`G` | 直接改为最近八度的对应音名 | `1`–`6` | 32 分 / 16 分 / 8 分 / 4 分 / 2 分 / 全音符 |
| `↑` / `↓` | 音高微调 ±1 级 | `Shift + ↑` / `↓` | 整八度升降（±8va） |
| `.`（句点） | 切换附点时值 | `7` / `8` / `9` / `0` | 升号 ♯ / 降号 ♭ / 还原 ♮ / 随调号 |
| `R` / `T` / `B` | 切换休止符 / 延音线 / 小节线 | `I` 或 `空格` / `Delete` | 后插新音符 / 删除当前音符 |
| `←` / `→` | 切换上一个 / 下一个音符 | `⌘Z` / `⌘⇧Z` | 60 步撤销 / 重做 |

---

## 自托管多端云同步

不登录账号时，**100% 数据仅保存在设备本地**。如需让自己的电脑与手机曲库、文件夹分类与每日练琴打卡自动互通，可在任意一台 Linux 服务器上一键部署自带的零依赖同步服务端 [`server/sync_server.py`](server/sync_server.py)（纯 Python 标准库 + SQLite WAL + PBKDF2 密码哈希，内存 `<25 MB`，可与现有 Caddy/Nginx 服务共存）：

```sh
# 方式 1：一键无侵入部署至已有 Caddy 的 Linux 服务器并创建初始账号
bash server/deploy_hk.sh root@你的服务器IP 你的账号 你的密码 [可选SSH私钥路径]

# 方式 2：本地或内网直接启动
python3 server/sync_server.py --host 0.0.0.0 --port 8770 --db ./xianyin_sync.db
```

部署完成后，在电脑端顶栏点 **「登录云同步」** 或手机端顶栏点 **「☁️ 云同步」**，展开底部 `⚙ 高级：自定义同步服务器` 填入 `https://你的域名或IP/violin-api` 并登录账号即可长期免登录双向同步（详见 [快速上手手册 §6](docs/QUICKSTART.md#6-多端云同步电脑--手机互通)）。

---

## 隐私与开源致谢

- **公开版 100% 干净**：公开代码仓库与 GitHub Release 不内置任何第三方版权曲谱、私人账号或固定服务器地址。
- **核心开源组件**：[TarsosDSP v2.6.0](https://github.com/JorenSix/TarsosDSP)（GPL v3）· [Pitchy](https://github.com/ianprime0509/pitchy) & [fft.js](https://github.com/indutny/fft.js)（MIT）· [abcjs](https://github.com/paulrosen/abcjs)（MIT）· [Bravura](https://github.com/steinbergmedia/bravura)（SIL OFL 1.1）· [homr](https://github.com/liebharc/homr)（MIT）· [basic-pitch](https://github.com/spotify/basic-pitch)（Apache 2.0）。

---

## 开发者构建与验证

<details>
<summary><strong>展开查看：桌面端测试（14 项）、macOS 通用打包、Android 构建与真机录音回归（14 项）</strong></summary>

### 1. 桌面端单元测试与 macOS 打包（Node.js 20+ & Xcode CLT）

```sh
# 运行全部桌面端单元测试（14 项：含 G 弦弱基频/偏低锁定、E 弦、多乐器竞争、6/8 拍按拍领跑、音阶生成等）
node --test desktop/test.cjs

# 构建 macOS Universal DMG/ZIP 与免安装离线版 ZIP（输出至 build/desktop/）
bash desktop/package.sh
```

### 2. Android 单元测试与 APK 构建（JDK 11/21 & Android SDK 36.1）

```sh
# 快速构建、运行全部 14 项 JUnit 单测并校验 APK v2/v3 签名
bash tools/build_local.sh

# 开启真实排练录音回归测试（需本地 ffmpeg 与 demo/*.m4a）
CHECK_VIOLIN_DEMOS=1 bash tools/build_local.sh
```

</details>
