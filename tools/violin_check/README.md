# 小提琴短练习的离线复盘

在本机用一份已知的单声部练习谱检查录音。当前目录独立于 Android 构建。原始录音留在本机，分析命令只读取本地音频。它输出两张 CSV 表，聊天里标过音分的 PDF 是依据本次结果单独排的。

## 运行

需要 Python 3.10 或更高版本、NumPy、SciPy、FFmpeg 和 JDK 11 或更高版本。已在 macOS 上用 Python 3.12、JDK 11 验证。从本目录运行以下命令。

```sh
python -m pip install -r requirements.txt
python upstream.py
python analyze.py ../../demo/Demo1.m4a
python -m unittest -v test_check
```

当前工作区已经有经过校验的依赖缓存。新检出时，第二条命令从 GitHub 获取锁定版本中用到的源文件和许可证，写入忽略版本控制的 `.deps/`。分析阶段校验摘要，不联网。原录音缺失时，最后一项个人录音回归测试会自动跳过。

另一次录音可以直接指定路径。默认采用 A4 = 442 Hz，48 kHz 单声道，48 ms 窗，10 ms 步长。可选参数包括 `--reference 440`、`--rate 16000`、`--window-ms 32`、`--score 练习.csv` 和 `--out 目录`。相同的输出目录会更新同名结果文件。

## 第二段实录 · 《欢乐颂》

从本目录运行下面的命令，读取录好的第二段音频。

```sh
python analyze.py ../../demo/Demo2.m4a --score ode_to_joy.csv --reference 442
```

乐谱依据 George Grove 于 1882 年在波士顿出版的 [Beethoven’s Ninth Symphony (Choral)，第 44 页谱例 35](https://s9.imslp.org/files/imglnks/usimg/a/ad/IMSLP93498-PMLP192828-Beethoven_s_ninth_symphony_choral.pdf#page=44)。旋律提高一个八度供小提琴演奏，省略反复和原有的力度、分句标记。练习速度为每分钟 96 个四分音符，16 小节共 64 拍，约 40 秒。

`ode_to_joy.csv` 的每一行对应一次起音。拍位从 1 开始，2.5 表示第二拍的后半拍。第 12 小节第 4 拍的升 F 跨小节延长到第 13 小节第 1 拍，合计 2 拍。第 13 小节第 2 拍的升 F 重新起音。全段应有 56 次起音。先观察相邻同音有没有被合并或拆开，再判断音准。当前速度估计可读取半拍位置，音符对齐仍以音高和先后顺序为依据。

## 实际使用的开源实现

| 环节 | 上游 | 本项目如何使用 |
| --- | --- | --- |
| 解码 | [FFmpeg](https://ffmpeg.org/) | 把本地录音解成单声道浮点采样，直接通过管道送给 Java |
| 基频 | [TarsosDSP v2.6.0](https://github.com/JorenSix/TarsosDSP/releases/tag/v2.6.0) | 调用原版 Yin 和 McLeodPitchMethod，保留两个读数、强度和时间。上游采用 GPL-3.0，当前没有打包进 Android 应用 |
| 同音换弓 | [小提琴音符分割研究](https://doi.org/10.3390/electronics15235541) 与 [SciPy find_peaks](https://docs.scipy.org/doc/scipy/reference/generated/scipy.signal.find_peaks.html) | 借鉴振幅下降后回升的思路，在连续同音内查找局部能量低谷。这里的阈值和窗口是本项目的选择 |
| 音符对应 | [Parangonar](https://github.com/sildater/parangonar) | 直接调用 Apache-2.0 的 Needleman–Wunsch 模块，给音名不一致和缺失事件不同代价，允许增删 |
| 速度与周期 | [SciPy](https://scipy.org/) | 用 Theil–Sen 斜率估算局部练习速度，用频谱估计长音内的周期波动 |

## 谱面与输出

`exercise.csv` 记录四根空弦、第一遍 A 和第二遍 B。小节与拍从 1 开始。使用固定音名和八度，升号写成 #。第一遍 13 个音，第二遍 12 个音。B 的第一小节第三拍为 F4，第二小节第三拍留空。休止占据拍位，不当作一个发声音符。当前只支持 4/4 拍的短练习。谱面时值已保留，尚未对每个音的实际时长评分。

- `out/<录音名>/frames.csv` 保存每帧的时间、均方根音量和两路原始检测结果。
- `out/<录音名>/notes.csv` 填入谱面位置、有效音高片段的起止秒数、音名、中心频率和偏差。起止时刻取可靠帧，可能比实际起弓晚、收弓早。
- `status` 只描述对齐后的音名关系。same 为同音名同八度，changed 为替换，missing 为未检测到，extra 为多检测到。不能据此给音乐表现打总分。
- `cents` 比较片段中央 60% 内音高的中位数和最近的十二平均律音高。正数偏高，负数偏低。若状态为 changed，偏差相对实际测到的音名。
- `spread_cents` 是中央帧音高第 95 与第 5 百分位之差。`modulation_hz` 是长音中显著的周期波动频率，空白表示未检出可靠周期。`detector_delta_cents` 描述两算法差异，不能当作对真值的误差。

## 适用范围

先测音和分割，再对照乐谱。不会按 60 BPM 强行切音，也不会将录音自动吸附到谱面目标。当前筛选条件包括两路基频估计相差小于 15 音分、两个强度均至少 0.8、动态音量门限、至少 12 个有效帧。短促的快音可能被滤掉，强揉弦和弓压变化可能误触发分割，两个算法也可能同时认错八度。

回归测试按长停顿隔开两遍，将同一段第二遍录音分别匹配 A、B 两份谱。此处是已知样本的回归检查。后续应另外用未参与调整的实录和人工标注，分别统计错报、漏报和音高误差。目前没有验证伴奏、双音、跳段或长曲跟踪。
