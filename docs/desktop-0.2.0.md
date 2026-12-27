## 下载弦音 0.2.0

- [Mac 安装包 DMG](https://github.com/LiPume/violin_trainer/releases/download/desktop-v0.2.0/Xianyin-macOS-Universal-0.2.0.dmg)　双击后把弦音拖进应用程序。支持 macOS 13 以上 Apple 芯片与 Intel 机型。
- [Windows 和 Mac 免安装版 ZIP](https://github.com/LiPume/violin_trainer/releases/download/desktop-v0.2.0/Xianyin-Offline-0.2.0.zip)　先完整解压，用浏览器打开 index.html。保留其他文件。
- [Android 1.2 APK](https://github.com/LiPume/violin_trainer/releases/download/android-v1.2/ViolinTrainer-1.2.apk)　用手机点开安装。无需下载 Source code。

## 新增个人练习

1. 第一次使用可以点「试练 D 大调音阶」。也可以导入单声部 MusicXML、JPG、PNG 或 WebP，Mac 应用的「乐谱」菜单可导入 20 页以内未加密的 PDF。请人工核对识谱结果。
2. 选「开始练习」，练当前行、本页或整首。支持录音或导入现有音频，最长 5 分钟。标准音默认 442 Hz。打拍时建议戴耳机。
3. 演奏后点音符回听，绿色为 ±10 音分内，蓝色偏低，红色偏高，灰色待定。相对响度是当前音相对本次已匹配音的平均电平，不评判乐感。
4. 音准分为匹配音中落在 ±10 音分内的百分比。节奏稳定度统计相邻匹配音的每拍耗时在个人中位数 ±20% 内的比例。匹配率不足 65% 时不打分。重复音、揉弦、录音中的其他乐器都可能干扰判断。
5. 出现连续偏差时可循环回听，或用「慢练这段」抽取相关小节，将节拍速度降到原来的 75% 后重新录音。
6. 支持调音与节拍、练习日历和笔记。电脑在本地按起始谱页保留最近一份有效录音，练习范围、目标音和标准音一致时可恢复。新录音可能覆盖旧录音。录音与日历可分别清除。数据不会自动同步，换浏览器、路径或清除网站数据可能导致记录不可见。

## 已知限制

Mac 应用仅临时签名，尚未通过 Apple Developer ID 签名与公证，未完成图形界面真机验收。系统拦截或麦克风不可用时请使用免安装版或导入录音。免安装版不直接读取 PDF。复杂乐谱可选用独立的 Audiveris 识别，校对后导出未压缩的 MusicXML；手机版还支持单谱 MXL。暂不支持多声部、和弦、反复展开、移调与装饰音。
