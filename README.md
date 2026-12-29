<h1 align="center">𝄞 弦音 · Violin Trainer 2.2</h1>

<p align="center">
  <strong>面向独奏与乐团排练的小提琴全栈练琴工作台（Android + macOS + 跨平台离线版）</strong><br />
  抖音/B站链接双模转谱 · 文件夹乐谱库 · 逐行原谱原地改谱 · 音阶发声陪练 · 大字变绿调音盘 · 排练抗干扰引擎
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><strong>直接下载 v2.2.0 安装包</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#3-分钟快速上手">快速上手</a>
  &nbsp;&middot;&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;&middot;&nbsp;
  <a href="#核心能力与实测指标">核心能力</a>
  &nbsp;&middot;&nbsp;
  <a href="#开源-ai-识谱与局域网协同">AI 识谱</a>
  &nbsp;&middot;&nbsp;
  <a href="#开发者构建与测试">构建验证</a>
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><img src="https://img.shields.io/badge/Release-v2.2.0-2563eb?style=flat-square" alt="Release v2.2.0" /></a>
  <img src="https://img.shields.io/badge/Android-8.0%2B%20APK-0e8a6a?style=flat-square" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Universal%20DMG-13253f?style=flat-square" alt="macOS Universal" />
  <img src="https://img.shields.io/badge/OMR-homr%2096%25--100%25-d97706?style=flat-square" alt="OMR homr" />
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Storage-5a6f88?style=flat-square" alt="100% Local" />
</p>

<br />

<p align="center">
  <img src="docs/assets/showcase-library.png" width="920" alt="弦音 2.1 文件夹式个人乐谱库主页，带每首曲目旋律封面预览" />
</p>

---

## 3 分钟快速上手

前往 [**GitHub Releases 最新版 (v2.2.0)**](https://github.com/LiPume/violin_trainer/releases/latest) 按设备下载，**无需任何编程环境，开箱即用**：

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| **Android 手机** | `ViolinTrainer-2.2.0.apk` | Android 8.0+ 手机直接点击安装；含 5 大标签、全格式识谱及连电脑 AI 链接转谱 |
| **macOS 电脑** | `Xianyin-macOS-Universal-2.2.0.dmg` | 支持 Apple Silicon 与 Intel（macOS 13+）；双击挂载后拖入「应用程序」即可使用 |
| **Windows / 免安装版** | `Xianyin-Offline-2.2.0.zip` | 完整解压后用 Chrome / Edge 打开 `index.html`，所有数据仅保存在本机 |

> **首次打开 macOS 提示未公证时**：右键点击「弦音.app」→ 选择「打开」，或在「系统设置 → 隐私与安全性」点击「仍要打开」即可正常使用。

### 推荐日常练琴流程

1. **进门 5 秒自动调音**：打开「调音」，**默认全音域自动实时拾音**（无需点击多余的开始按钮，轻触表盘即可暂停/继续）。支持「音名 `A4` / 唱名 `La`」一键切换，中央单个超大字号居中显示；**拉准瞬间整块中栏背景与大字同步变亮绿**，余光一眼看清。排练厅嘈杂时打开 **🛡 抗干扰** 过滤低音与旁人乐器。
2. **开练 5 分钟音阶热身**：切到「🪜 音阶陪练」，选择 12 个大调或 7 个常用小调（大调音阶 / 旋律小调 / 自然小调 / 主三和弦琶音，1–2 八度）。点 **🔊 示范领奏跟拉** 或 **🎻 持续主音 Drone**，设备用温暖弦乐音色自动发声陪练，电脑端还会实时测音准把拉准的音符标绿。
3. **像文件夹一样管理曲库 + 抖音/B站链接一键转谱**：电脑端首屏即「我的乐谱夹」，支持拖入照片 / PDF / MusicXML；刷到好听的小提琴视频可直接点 **`🎬 链接 / 视频扒谱`** 整段粘贴分享文案或拖入本地视频/音频，自选 **✨ 智能双模 / 🎬 仅识别视频画面贴谱 / 🎵 仅听音扒谱**，生成谱子并附带 **🎧 变速不变调原曲参考音（0.6× / 0.8× / 1.0×）**。
4. **出版级紧凑谱面 + 逐行原谱对照原地改谱**：点开曲子进入纯净乐谱纸，顶部一键切换 **`🎻 练琴模式` ⇄ `✏️ 编辑谱面`**。编辑模式下自动在**每一行电子谱正上方紧贴显示该行原谱截图**与实时小节拍数校验（缺拍/多拍立即标黄提醒，支持单行原图放大与原图补音）；按西贝柳斯习惯键位（`A–G` 改音名、`1–6` 改时值、`.` 切附点、`7/8/9/0` 临时记号、`↑/↓` 与 `Shift+↑/↓` 移高移八度、`⌘Z/⌘⇧Z` 撤销重做）秒修并实时同步。
5. **实时跟谱与攻克灾难乐段**：点「开始录音练琴」即根据琴声自动推进光标（支持暂停/继续/放弃/中途完成复盘），复盘页自动锁定最薄弱连续乐段，支持 **🔁 循环重播此段** 与 **🐢 75% 慢练这段**，全部记录自动汇总进月历打卡。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-practice.png" width="450" alt="出版级紧凑五线谱与练琴工作台" /><br />
      <strong>出版级紧凑谱面与实时跟谱</strong><br />
      <sub>小节号紧贴谱头不占空间 · 75%–125% 缩放 · 自由速度跟谱与灾难乐段慢练</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-editor.png" width="450" alt="谱面内原地 Sibelius 快捷键编辑" /><br />
      <strong>逐行原谱对照编辑 &amp; Sibelius 快捷键</strong><br />
      <sub>一行原谱截图 + 一行电子谱精准对齐 · 实时拍数查错 · A–G/1–6 快捷键秒修同步</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-scales.png" width="450" alt="12 大调与 7 小调发声陪练" /><br />
      <strong>双端音阶与琶音发声陪练</strong><br />
      <sub>12 大调 + 7 小调（自然/旋律/琶音）· 示范领奏跟拉 · 持续主音 Drone · 实时标绿</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-tuner.png" width="450" alt="大字居中变绿调音表盘与节拍器" /><br />
      <strong>自动监听大字变绿调音盘</strong><br />
      <sub>音名/唱名互斥切换居中放大 · 拉准整块变绿 · 抗干扰排练模式 · 顶部精巧音叉</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-media.png" width="450" alt="抖音与 B 站链接音视双模自动扒谱弹窗" /><br />
      <strong>音视双模链接 / 视频自动转谱</strong><br />
      <sub>自动抽取视频翻页五线谱贴图（homr 高精度识谱）或纯音频单声部扒谱 · 附带 0.6×–1.0× 原曲参考</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-calendar.png" width="450" alt="现代月历练习日历" /><br />
      <strong>现代月历练习日历</strong><br />
      <sub>月度天数/时长/均分统计 · 每日练琴流水卡片 · 复盘笔记与 JSON 导出</sub>
    </td>
  </tr>
</table>

---

## 核心能力与实测指标

### 1. 近场小提琴抗干扰音高引擎 (`NearFieldV3`)

针对乐团排练厅中低频轰鸣（实测 `<200 Hz` 占总能量 48–52%）与远场管乐/他声部串音导致传统 YIN 调音器剧烈甩针的痛点，双端采用统一的纯 DSP 抗干扰引擎（零模型体积、毫秒级延迟）：

- **4 阶 Butterworth 高通滤波（165 Hz）**：切除大提琴、低音提琴、定音鼓与铜管低音轰鸣，完整保留小提琴全音域（G3 = 196 Hz 及以上）。
- **近场高频预加重 + 宽带局部谱白化**：放大近场小提琴 1.2–5 kHz 直达弓弦谐波，压制房间混响底噪且不削弱持续独奏长音。
- **4096 点高分辨率谐波梳状显著性（1–8 次泛音）+ 次谐波八度抑制**：有效防止八度跳变。
- **3 帧 Track-Lock 状态机 + `NOISY` 竞争提示灯**：面对多声部竞争瞬间稳住指针并点亮 `NOISY`，绝不乱甩。

在真实排练合奏录音上的量化回归对比（与原版 YIN 对比）：

| 实测排练场景 | 原版 YIN 有效帧率 | **NearFieldV3 有效帧率** | 原版大跳变率 (>150¢) | **NearFieldV3 大跳变率** |
| --- | :---: | :---: | :---: | :---: |
| 乐团排练《碟中谍》片段 A | 8.2% | **52.5% (6.4×)** | 24.9% | **9.3% (↓63%)** |
| 乐团排练《碟中谍》片段 B | 8.7% | **63.3% (7.3×)** | 22.4% | **3.0% (↓87%)** |
| 乐团排练《寻一页星光》二提 | 38.6% | **78.1% (2.0×)** | 14.9% | **1.9% (↓87%)** |
| 弦乐排练《寻一页星光》33–53 | 50.4% | **68.9% (1.4×)** | 25.6% | **6.8% (↓73%)** |
| 独奏《克莱采尔》4 组练习 (A/B/C/D) | — | **100% 匹配 (32/32, 32/32, 24/24, 4/4)** | — | **0 多余音** |

### 2. Sibelius 风格原地改谱快捷键（电脑端编辑模式）

| 快捷键 | 操作 | 快捷键 | 操作 |
| --- | --- | --- | --- |
| `A`–`G` | 直接设为最近八度的对应音名 | `1`–`6` | 32 分 / 16 分 / 8 分 / 4 分 / 2 分 / 全音符 |
| `↑` / `↓` | 音高微调 ±1 级 | `Shift + ↑` / `↓` | 整八度升降（±8va） |
| `.`（句点） | 切换附点时值 | `7` / `8` / `9` / `0` | 升号 ♯ / 降号 ♭ / 还原 ♮ / 随调号 |
| `R` / `T` / `B` | 切换休止符 / 延音线 / 小节线 | `I` 或 `空格` / `Delete` | 后插新音符 / 删除选中音符 |
| `←` / `→` | 切换上一个 / 下一个音符 | `⌘Z` / `⌘⇧Z` | 60 步撤销 / 重做 |

### 3. 开源 AI 高精度识谱与全格式导入

- 深度集成开源深度学习 OMR 引擎 [**homr**](https://github.com/liebharc/homr)（MIT 协议，UNet 分割 + Polyphonic-TrOMR Transformer，ONNX Runtime CPU 运行，无需 GPU）并内置**彩色手写笔迹清洗预处理**（自动去除蓝/红/绿/紫手写指法与弓法标记，保留纯黑印刷谱面）。
- 在 4 类高难度真实谱面上的实测精确音高匹配率（LCS）：
  - 含水印与印刷指法谱（6/8 拍）：**100.0%**（188/188）
  - 手机斜拍纸质谱（5/4 拍含三/五连音）：**100.0%**（200/200）
  - 满屏蓝紫绿红手写标记密集十六分谱：**99.3%**（279/281）
  - 电子 PDF（含多小节休止、32 分音符、跨小节延音）：**96.2%**（128/133）
- **手机端全格式导入**：支持**相机拍照识谱、相册选图、PDF（原生 PdfRenderer）、MusicXML / MXL（自动兼容多声部提取主旋律，曲库上限 200 首）**；支持纯离线识别，也可连接局域网电脑共享 `homr` 高精度引擎。

---

## 开源 AI 识谱与局域网协同

在 Mac 上安装 [`uv`](https://docs.astral.sh/uv/)（`brew install uv`）后，打开「弦音.app」即自动检测到 `homr` 高精度 AI 识谱（首次导入自动下载约 70 MB 轻量 ONNX 权重，之后每页仅需 6–7 秒）。

如需让同一 Wi-Fi 下的 Android 手机也调用电脑的高精度 AI 识谱：
1. 在 macOS 应用右上角点击 **「📡 手机识谱 → 启动局域网服务」**（免安装浏览器版可在终端运行 `python3 desktop/omr_bridge.py --serve`）。
2. 在 Android 手机「练琴 → 导入乐谱 → 配置电脑 AI 识谱服务」中填入屏幕显示的局域网地址（如 `http://192.168.x.x:8766`）。
3. 之后在手机端拍照、选图或导入 PDF 时会自动调用电脑 `homr` 识别；离开局域网则自动无缝降级为手机本地离线识谱。

---

## 隐私与开源许可

- **100% 本地离线存储**：录音、练习日历、笔记、文件夹分类和乐谱均保存在设备本地，无任何账号注册或云端上传；公开代码库与 Release 不包含任何第三方版权曲谱。
- **核心开源组件致谢**：
  - [TarsosDSP v2.6.0](https://github.com/JorenSix/TarsosDSP)（GNU GPL v3，Android 端标准模式 YIN 检测器）
  - [Pitchy](https://github.com/ianprime0509/pitchy) & [fft.js](https://github.com/indutny/fft.js)（MIT，桌面端 MPM 检测）
  - [abcjs](https://github.com/paulrosen/abcjs)（MIT，桌面端矢量电子谱排版）
  - [Bravura](https://github.com/steinbergmedia/bravura)（SIL OFL 1.1，Android 端乐谱字体）
  - [homr](https://github.com/liebharc/homr)（MIT，可选本地/局域网高精度 AI OMR 引擎）

---

## 开发者构建与测试

<details>
<summary><strong>展开查看：桌面端测试与打包、Android 构建与录音回归验证</strong></summary>

### 1. 桌面端测试与 macOS 通用打包

需要 Node.js 20+ 与 Xcode Command Line Tools：

```sh
# 运行桌面端全部算法、跟谱、抗干扰、音阶生成与导出单元测试（11 项）
node --test desktop/test.cjs

# 构建 macOS Universal DMG/ZIP 与跨平台免安装离线版 ZIP（输出至 build/desktop/）
bash desktop/package.sh
```

### 2. Android 单元测试、录音回归与 APK 构建

需要 JDK 11/21 与 Android SDK 36.1：

```sh
# 标准 Gradle 构建
./gradlew testDebugUnitTest assembleDebug

# 本机快速构建、JUnit 单元测试（14 项）与 v2/v3 签名校验（输出 app/build/outputs/apk/local/ViolinTrainer.apk）
bash tools/build_local.sh

# 启用真实录音回归测试（需本地 ffmpeg 与 demo/*.m4a）
CHECK_VIOLIN_DEMOS=1 bash tools/build_local.sh
```

</details>
