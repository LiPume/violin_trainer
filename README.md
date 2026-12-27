<h1 align="center">𝄞 弦音 · Violin Trainer 2.0</h1>

<p align="center">
  <strong>面向独奏与乐团排练的小提琴全栈练琴工作台（Android + macOS + 跨平台离线版）</strong><br />
  近场抗干扰音高引擎 · 自由速度实时跟谱 · 开源 AI 高精度识谱 (homr) · 灾难乐段循环慢练 · 现代月历打卡
</p>

<p align="center">
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><strong>直接下载 v2.0.0 安装包</strong></a>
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
  <a href="https://github.com/LiPume/violin_trainer/releases/latest"><img src="https://img.shields.io/badge/Release-v2.0.0-2563eb?style=flat-square" alt="Release v2.0.0" /></a>
  <img src="https://img.shields.io/badge/Android-8.0%2B%20APK-0e8a6a?style=flat-square" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Universal%20DMG-13253f?style=flat-square" alt="macOS Universal" />
  <img src="https://img.shields.io/badge/OMR-homr%2096%25--100%25-d97706?style=flat-square" alt="OMR homr" />
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Storage-5a6f88?style=flat-square" alt="100% Local" />
</p>

<br />

<p align="center">
  <img src="docs/assets/showcase-tuner.png" width="920" alt="弦音 2.0 专业深炭灰调音表盘、唱名显示、抗干扰模式与实时音高曲线" />
</p>

---

## 3 分钟快速上手

前往 [**GitHub Releases 最新版 (v2.0.0)**](https://github.com/LiPume/violin_trainer/releases/latest) 按设备下载，**无需任何编程环境，开箱即用**：

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| **Android 手机** | `ViolinTrainer-2.0.0.apk` | Android 8.0+ 手机浏览器下载后直接点击安装；支持拍照/相册/PDF/MusicXML 全格式导入 |
| **macOS 电脑** | `Xianyin-macOS-Universal-2.0.0.dmg` | 支持 Apple Silicon 与 Intel（macOS 13+）；双击挂载后拖入「应用程序」即可使用 |
| **Windows / 免安装版** | `Xianyin-Offline-2.0.0.zip` | 完整解压后用 Chrome / Edge 打开 `index.html`，所有数据仅保存在本机 |

> **首次打开 macOS 提示未公证时**：右键点击「弦音.app」→ 选择「打开」，或在「系统设置 → 隐私与安全性」点击「仍要打开」即可正常使用。

### 推荐日常练琴流程

1. **排练前 10 秒调弦**：打开「调音与节拍」，默认 `A4 = 442 Hz`（可自由调整 `400–480 Hz`），同步显示音名与固定调唱名（`Do Re Mi Fa Sol La Si`）。在嘈杂排练厅打开 **🛡 抗干扰**，有效屏蔽周围大提琴/管乐干扰。
2. **一键导入乐谱**：拖入或选择 **照片（JPG/PNG/WebP）/ PDF / MusicXML / MXL**，自动生成清晰电子谱。需要微调时切换至「谱面校对」标签，原谱与电子谱同步校对并支持导出标准 MusicXML 传给手机。
3. **实时跟谱与录音复盘**：在「练琴与跟谱」点击「开始录音练琴」，无需节拍器也能**根据琴声实时推进谱面光标**；中途可随时 **⏸ 暂停 / ▶ 继续 / ↺ 放弃重录 / ✓ 完成复盘**（中途停止依然按已演奏部分精准打分）。
4. **攻克最薄弱乐段**：复盘页自动定位偏差最集中的**「最需改进乐段」**，一键 **🔁 循环重播此段** 反复细听问题，或点击 **🐢 75% 慢练这段** 立即降速重练；全部记录自动同步至月历打卡。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-practice.png" width="450" alt="练琴与跟谱工作台" /><br />
      <strong>沉浸练琴与灾难乐段复盘</strong><br />
      <sub>音高驱动实时跟谱 · 音准/节奏 KPI · 最需改进乐段循环重播与 75% 慢练</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-tuner.png" width="450" alt="专业深炭灰调音表盘与节拍器" /><br />
      <strong>精密调音表盘与节拍器</strong><br />
      <sub>±50¢ 精细刻度 · 唱名 Do-Re-Mi-Fa-Sol-La-Si · NOISY 抗噪灯 · 实时音高轨迹与波形</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-editor.png" width="450" alt="谱面校对与人工精修工作台" /><br />
      <strong>谱面校对与键盘极速精修</strong><br />
      <sub>原谱可折叠对照 · 方向键选音/改音高 · 拍数自动校验 · 导出标准 MusicXML</sub>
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

### 2. 自由速度实时跟谱与半全局复盘

- **音高驱动 Online Score Follower**：无需打开节拍器，根据实时音高与换弓能量谷值在滑动窗口内平滑推进电子谱高亮光标并自动居中滚屏；开节拍时自动融合预备四拍与节拍先验。
- **完整录音控制**：支持随时 **⏸ 暂停 / ▶ 继续 / ↺ 放弃重录 / ✓ 完成复盘**。
- **半全局前缀对齐（Semi-Global Prefix Alignment）**：只拉了前半首或前几小节就点击完成时，不会把未演奏的尾部算成漏音，依然精准计算已演奏段落的音准分、节奏稳定度与最需改进乐段。

### 3. 开源 AI 高精度识谱与全格式导入

- 深度集成成熟开源深度学习 OMR 引擎 [**homr**](https://github.com/liebharc/homr)（MIT 协议，UNet 分割 + Polyphonic-TrOMR Transformer，ONNX Runtime CPU 运行，无需 GPU）并内置**彩色手写笔迹清洗预处理**（自动去除蓝/红/绿/紫手写指法与弓法标记，保留纯黑印刷谱面）。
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
1. 在 macOS 应用左下角点击 **「📡 手机 AI 识谱服务 → 启动局域网服务」**（免安装浏览器版可在终端运行 `python3 desktop/omr_bridge.py --serve`）。
2. 在 Android 手机「练琴 → 导入乐谱 → 配置电脑 AI 识谱服务」中填入屏幕显示的局域网地址（如 `http://192.168.x.x:8766`）。
3. 之后在手机端拍照、选图或导入 PDF 时会自动调用电脑 `homr` 识别；离开局域网则自动无缝降级为手机本地离线识谱。

---

## 隐私与开源许可

- **100% 本地离线存储**：录音、练习日历、笔记和乐谱均保存在设备本地，无任何账号注册或云端上传；公开代码库与 Release 不包含任何第三方版权曲谱。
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
# 运行桌面端全部算法、跟谱、抗干扰与导出单元测试
node --test desktop/test.cjs

# 构建 macOS Universal DMG/ZIP 与跨平台免安装离线版 ZIP（输出至 build/desktop/）
bash desktop/package.sh
```

### 2. Android 单元测试、录音回归与 APK 构建

需要 JDK 11/21 与 Android SDK 36.1：

```sh
# 标准 Gradle 构建
./gradlew testDebugUnitTest assembleDebug

# 本机快速构建、JUnit 单元测试与签名校验（输出 app/build/outputs/apk/local/ViolinTrainer.apk）
bash tools/build_local.sh

# 启用真实录音回归测试（需本地 ffmpeg 与 demo/*.m4a）
CHECK_VIOLIN_DEMOS=1 bash tools/build_local.sh
```

</details>
