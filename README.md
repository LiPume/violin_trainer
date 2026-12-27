# 弦音 · Violin Trainer

[安装包与版本说明](https://github.com/LiPume/violin_trainer/releases) · [Android 1.3 APK](https://github.com/LiPume/violin_trainer/releases/download/android-v1.3/ViolinTrainer-1.3.apk) · [Mac 0.2.1 DMG](https://github.com/LiPume/violin_trainer/releases/download/desktop-v0.2.1/Xianyin-macOS-Universal-0.2.1.dmg)

个人离线练琴工具。Android 8.0 及以上，只申请麦克风权限。Mac 包未公证，系统拦截时请使用免安装版。版本详情见 [手机说明](docs/android-1.3.md) 和 [电脑说明](docs/desktop-0.2.1.md)。

手机 1.3 支持按小节练习、音准评分和节奏稳定度分析，复盘后可把偏差较集中的几小节单独降速重练。

## 从电脑到手机

电脑导出单声部 MusicXML 后，保存到手机，在练习页点“导入乐谱”。可选用已安装的 [Audiveris](https://github.com/Audiveris/audiveris) 处理 PDF 或较复杂谱图。在 Mac 项目根目录运行 `bash desktop/audiveris.sh`，选谱后在输出目录中打开 .omr 校对并重新导出 .mxl。手机可直接导入只有一份谱面的 MXL。此工具独立安装，未打包进应用。

## 电脑个人练习 0.2.1

可按起止小节跨页选段，图片谱支持原谱对照。练习日历可导出本机统计 JSON，不含音频和笔记。首次打开可试练 D 大调音阶。导入单声部 MusicXML 或图片后，点击「开始练习」录制或导入音频。支持调音、节拍、音准与节奏复盘、相对响度、片段循环、降速重练、录音删除和练习日历。算法说明与实机限制见 [版本说明](docs/desktop-0.2.1.md)。音高检测使用 [Pitchy](https://github.com/ianprime0509/pitchy) 和 [fft.js](https://github.com/indutny/fft.js)，许可随 desktop/vendor/pitchy.js 保留。Mac 应用还可通过乐谱菜单导入 PDF。

## 电脑乐谱夹

Mac 上双击项目根目录里的 `打开乐谱.command`。其他系统用浏览器打开 [desktop/index.html](desktop/index.html)。识谱和排版都在浏览器本地完成。新克隆的项目不包含私人曲谱。

- 拖入单声部高音谱表的 JPG、PNG 或 WebP 图片（单张最多 25 MB）。同一曲名加连续页码的图片可以一次导入。新曲默认 C 调、4/4，先核对调号和拍号，再点“应用到本页”。暂不支持同一行内换调、换拍。
- 选页和谱行，点原图或电子谱上的音符。左右键换音，上下键改谱位。可以切换临时记号、时值、休止、延音和前置小节线。选“补音”后点原图空缺的位置。三连音或五连音需给组内每个音设相同的连音类型。
- 点“整页对照”浏览整页，点击对应行返回编辑。可以按行、页、整首导出 MusicXML。未全部标记校对的导出文件带“草稿”字样。拍数吻合只检查时值总和和连音分组，仍应检查音高、漏音和错音。
- 自动保存依赖当前浏览器的 IndexedDB。换浏览器、清除网站数据或移动文件可能导致原编辑记录不可见。显示“未保存”时请及时导出。导入的图像和编辑数据不会同步至手机或 GitHub。

识别器按局部对比度、五线间隔、符头与符干形状估计位置和时值，适合清晰、完整、近水平的单谱表照片。手写压线、密集符杠、空心符头和大角度形变会导致误判。调号、拍号、临时记号、休止、延音和复杂连音需要手工输入。指法、弓法、奏法和反复记号不会自动还原。排版使用 [abcjs 6.7.3](https://github.com/paulrosen/abcjs)，MIT 许可随附在 `desktop/vendor/`。在 Node.js 20 以上可运行 `node --test desktop/test.cjs` 验证识别与导出。

## 打包和分享

在装有 Xcode 命令行工具的 Mac 上执行 `bash desktop/package.sh`，在 `build/desktop/` 生成两个压缩包。打包只读取编辑器与应用资源，不包含个人谱库、录音和浏览器记录。

- 免安装版适合先分享给乐团试用。完整解压后在电脑浏览器打开 `index.html`，保留同目录其他文件。建议固定使用同一个文件夹和浏览器，校对后导出 MusicXML 留存。
- macOS 13 及以上的通用应用使用系统 WebKit，支持 Intel 和 Apple 芯片。默认临时签名，供本地测试。应用和浏览器的存储相互独立。请在目标 Mac 验证首次打开、导入、重开、导出和删除。
- 具备开发者证书时，配置环境变量 `SIGN_ID`（Developer ID Application 身份）与 `NOTARY_PROFILE`（本机钥匙串里的 notarytool 配置名），脚本会执行签名、公证和票据验证。不要将证书或凭据提交到项目。
- 版本号在 `desktop/mac/Info.plist` 与 `desktop/package.sh` 中。提交并同步 main 后，用已登录的 GitHub CLI 执行 `bash desktop/draft-release.sh` 创建试用版草稿。默认只附免安装包，配置签名并通过公证后才附 Mac 包。核对草稿附件与目标机器测试结果后再手动发布。

## Android 使用

- **调音器** 默认 A4 = 442 Hz。点右上角修改标准音。自动模式匹配最近的空弦，点 G、D、A、E 可单独锁定，点全音域可测半音。听标准音时暂停刷新表盘。点顶部音分按钮切换日常 ±10 和精调 ±5，自动记住设置。表盘会平滑小幅抖动，换音时快速切换。判准范围和平滑只影响实时显示。
- **节拍器** 可拖动、点数字、微调或连续点按测速。拍号从 2/4 到 6/4。切换页面停止声音。调音器内也可以打拍。
- **练习** 点曲名选择《欢乐颂》或克莱采尔四组练习之一。开节拍时等四拍再演奏，建议用耳机。谱面指示按预设速度移动，关节拍可以自由演奏。结束时点完成录音。单次上限三分钟，退至后台会停止采集。
- **复盘** 谱面数字表示相对十二平均律目标的音分偏差，正数偏高，负数偏低。绿色为 ±10 音分内，问号表示未匹配或音名不一致。点音符回听，或播放整段。每首只保留最近一份有效录音及分析数据，存在应用私有的 noBackupFilesDir 下，可在复盘页删除。卸载会丢失录音。

目前只分析单声部。谱面光标是节拍提示，录后使用音高序列对齐。连续同音、伴奏、强揉弦、漏音和八度跳变仍可能误判。支持个人练习日历、偏差集中段循环回听。抗干扰开关仅影响调音器。导入谱按简化谱位显示，不还原完整排版。Android 暂不支持直接拍照识谱、实时跟谱或节奏评分。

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

- 基频使用 [TarsosDSP v2.6.0](https://github.com/JorenSix/TarsosDSP/tree/28d3f6b1b7ec7f4bc81166d22f94225c05684dcf) 的原版 Yin、PitchDetector、PitchDetectionResult。GPL v3 文本随包提供。对应源代码和构建脚本随本版本提供。
- 乐谱使用 [Bravura](https://github.com/steinbergmedia/bravura) 原始字体，SIL OFL 1.1。许可与谱源可在 A4 设置中查看。
- 《欢乐颂》据 George Grove 1882 年版 Beethoven’s Ninth Symphony (Choral) 第 44 页谱例 35。克莱采尔第 2 首据 G. Schirmer 1894 年 E. Singer 编订版第 4 页，含节奏和长音改编。
- 手机与 [离线工具](tools/violin_check/README.md) 使用相同的两份 CSV。手机采用 Kotlin 实现的 Needleman–Wunsch 对齐，离线参考程序使用 Parangonar 和双检测器。两条分析路径的输出有差异。
