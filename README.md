# 弦音 · Violin Trainer

Android 8.0 及以上的离线小提琴练习工具。Kotlin、原生 View 和 Canvas。只申请麦克风权限，无服务器依赖。

## 使用

- **调音器** 默认 A4 = 442 Hz。点右上角修改标准音。自动模式匹配最近的空弦，点 G、D、A、E 可单独锁定，点全音域可测半音。听标准音时暂停刷新表盘。点顶部音分按钮切换日常 ±10 和精调 ±5，自动记住设置。表盘会平滑小幅抖动，换音时快速切换。判准范围和平滑只影响实时显示。
- **节拍器** 可拖动、点数字、微调或连续点按测速。拍号从 2/4 到 6/4。切换页面停止声音。调音器内也可以打拍。
- **练习** 点曲名选择《欢乐颂》或克莱采尔四组练习之一。开节拍时等四拍再演奏，建议用耳机。谱面指示按预设速度移动，关节拍可以自由演奏。结束时点完成录音。单次上限三分钟，退至后台会停止采集。
- **复盘** 谱面数字表示相对十二平均律目标的音分偏差，正数偏高，负数偏低。绿色为 ±10 音分内，问号表示未匹配或音名不一致。点音符回听，或播放整段。每首只保留最近一份有效录音及分析数据，存在应用私有的 noBackupFilesDir 下，可在复盘页删除。卸载会丢失录音。

目前只分析单声部。谱面光标是节拍提示，录后使用音高序列对齐。连续同音、伴奏、强揉弦、漏音和八度跳变仍可能误判。未实现自由导入、拍照识谱、实时跟谱或节奏评分。

## 构建与验证

使用 Android Studio 的 JDK 21、Android SDK 36.1。常规构建从项目根目录运行以下命令。

```sh
./gradlew testDebugUnitTest assembleDebug
```

本机离线备用脚本使用已有 Kotlin 2.2.21 编译器缓存、JUnit 4.13.2、SDK Build Tools 36.1.0、Android Studio JBR 和本机 Android 调试证书。仅适用于当前无第三方 Android AAR 的应用，不能替代通用 Gradle 构建。脚本输出 `app/build/outputs/apk/local/ViolinTrainer.apk`，用于个人测试。

```sh
bash tools/build_local.sh
# 本地有 FFmpeg 和三段 demo/Demo1.m4a 至 Demo3.m4a 时启用录音回归
CHECK_VIOLIN_DEMOS=1 bash tools/build_local.sh
```

录音回归在 JVM 以 16 kHz 单声道 PCM 喂给应用的 Detector。Demo3 按已知行间停顿分四段。样本用于开发和调参，匹配数不能代表独立测试集准确率。真机需另测麦克风授权与撤销、空弦识别、节拍漏录、横竖屏、自动滚谱和保存后回放。

## 依赖与谱源

- 基频使用 [TarsosDSP v2.6.0](https://github.com/JorenSix/TarsosDSP/tree/28d3f6b1b7ec7f4bc81166d22f94225c05684dcf) 的原版 Yin、PitchDetector、PitchDetectionResult。GPL v3 文本随包提供。项目尚未对外发布，外部分发前需核对许可证及对应源码提供要求。
- 乐谱使用 [Bravura](https://github.com/steinbergmedia/bravura) 原始字体，SIL OFL 1.1。许可与谱源可在 A4 设置中查看。
- 《欢乐颂》据 George Grove 1882 年版 Beethoven’s Ninth Symphony (Choral) 第 44 页谱例 35。克莱采尔第 2 首据 G. Schirmer 1894 年 E. Singer 编订版第 4 页，含节奏和长音改编。
- 手机与 [离线工具](tools/violin_check/README.md) 使用相同的两份 CSV。手机采用 Kotlin 实现的 Needleman–Wunsch 对齐，离线参考程序使用 Parangonar 和双检测器。两条分析路径的输出有差异。
