#!/usr/bin/env python3
from __future__ import annotations
"""
弦音 (Violin Trainer 3.0) — 音视双模链接/视音频扒谱引擎 (带流式实时进度 + 动态拍网小提琴听音引擎).

核心升级 (v3.0):
  1. 实时流式进度输出 (__XY_PROGRESS__:{pct, stage, detail} -> stderr, 供 macOS 原生与 HTTP 异步队列实时刷新进度条).
  2. 4 项小提琴听音准确度升级:
     - HPSS 谐波-打击乐分离 (去除鼓点/踩镲/拨弦敲击瞬态) + 4 阶 185Hz Butterworth 高通 (切除贝斯/左手钢琴低音)
     - 两阶段 Key-Aware Viterbi 单声部主旋律解码 (首轮判调号, 次轮给调内自然音施加先验权重压制伴奏串音)
     - 动态节拍对齐 (用 librosa beat_times 做分段线性拍位映射, 自动适应 Rubato 渐快渐慢)
     - 8 档强拍相位自动寻优 (自动找到最佳弱起/小节线对齐位置, 大幅削减跨小节切分延音线!)
"""

import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import omr_bridge  # noqa: E402


MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)


def emit_progress(pct: int, stage: str, detail: str = "", cb=None):
    payload = {"pct": max(0, min(100, int(pct))), "stage": stage, "detail": detail}
    if cb:
        try:
            cb(payload)
        except Exception:
            pass
    try:
        sys.stderr.write("__XY_PROGRESS__:" + json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def find_ffmpeg() -> str:
    for c in [shutil.which("ffmpeg"), "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"]:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    raise RuntimeError("未检测到 ffmpeg，请先安装（brew install ffmpeg）后再使用视音频扒谱功能。")


def extract_url_from_text(raw: str) -> str | None:
    m = re.search(r"https?://[^\s<>\"'\]\)]+", raw.strip())
    if not m:
        return None
    return m.group(0).rstrip(".,;:!?。，；：！？")


def clean_piece_title(raw: str, fallback: str = "导入旋律") -> str:
    if not raw:
        return fallback
    t = raw.replace("\r", " ").replace("\n", " ")
    m = re.search(r"《([^《》]{1,36})》", t)
    if m:
        return m.group(1).strip()
    t = re.sub(r"#\S+", "", t)
    t = re.sub(r"https?://\S+", "", t)
    t = re.sub(r"[\[\]【】]", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return (t[:32].strip() if t else fallback)


def _find_json_key(obj, key):
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        for v in obj.values():
            r = _find_json_key(v, key)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _find_json_key(v, key)
            if r is not None:
                return r
    return None


def download_from_url(url_or_text: str, work_dir: Path, need_video: bool, progress_cb=None) -> tuple[Path, str, bool]:
    url = extract_url_from_text(url_or_text)
    if not url:
        raise RuntimeError("未能从输入内容中识别出有效链接（请粘贴包含 https:// 的分享文案或链接）。")

    uv_bin = omr_bridge.find_uv()
    low = url.lower()

    if "douyin.com" in low or "iesdouyin.com" in low:
        emit_progress(10, "正在解析抖音公开分享页…", url, progress_cb)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": MOBILE_UA})
            html = urllib.request.urlopen(req, timeout=16).read().decode("utf-8", "ignore")
            m = re.search(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})\s*</script>", html, re.S)
            if not m:
                raise RuntimeError("页面未包含公开媒体信息（可能触发了平台风控验证）")
            data = json.loads(m.group(1))
            items = _find_json_key(data, "item_list")
            if not items or not isinstance(items, list):
                raise RuntimeError("未找到公开视频数据（可能触发了平台验证或作品仅登录可见）")
            item = items[0]
            desc = item.get("desc", "") or ""
            dur_ms = (item.get("video") or {}).get("duration") or 0
            if dur_ms > 600_000:
                raise RuntimeError("视频时长超过 10 分钟，建议截取想练的乐段后本地导入。")
            urls = ((item.get("video") or {}).get("play_addr") or {}).get("url_list") or []
            if not urls:
                raise RuntimeError("未获取到公开播放地址")
            title = clean_piece_title(desc, clean_piece_title(url_or_text, "抖音小提琴曲"))
            emit_progress(22, f"已定位《{title}》，正在下载视频流…", f"{round(dur_ms/1000)} 秒", progress_cb)
            play_url = urls[0].replace("playwm", "play")
            vreq = urllib.request.Request(play_url, headers={"User-Agent": MOBILE_UA})
            out_mp4 = work_dir / "source_douyin.mp4"
            with urllib.request.urlopen(vreq, timeout=25) as resp:
                raw_bytes = resp.read()
            if len(raw_bytes) < 4096:
                raise RuntimeError("视频流为空")
            out_mp4.write_bytes(raw_bytes)
            return out_mp4, title, True
        except Exception as e:
            raise RuntimeError(
                f"抖音链接暂无法直接解析（{e}）。抖音偶尔会触发验证，建议先保存视频到本地再选择「本地视频/音频」导入即可 100% 成功。"
            )

    emit_progress(12, "正在通过 yt-dlp 获取 B 站/公开视频流…", url, progress_cb)
    yt_bin = shutil.which("yt-dlp")
    if yt_bin:
        base_cmd = [yt_bin]
    elif uv_bin:
        base_cmd = [uv_bin, "tool", "run", "--python", "3.12", "yt-dlp"]
    else:
        raise RuntimeError("未检测到 yt-dlp 或 uv，请先安装 uv (brew install uv)。")

    out_tpl = str(work_dir / "source_link.%(ext)s")
    fmt = "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b" if need_video else "ba/b"
    cmd = base_cmd + [
        "--no-warnings",
        "--no-playlist",
        "--max-filesize",
        "120M",
        "-f",
        fmt,
        *(["--merge-output-format", "mp4"] if need_video else []),
        "--print",
        "after_move:%(title)s\t%(duration)s\t%(filepath)s",
        "-o",
        out_tpl,
        url,
    ]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=90)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        if any(k in err.lower() for k in ("cookie", "login", "captcha", "403", "sign in")):
            raise RuntimeError(
                "该平台链接当前需要登录或触发了验证。请先将视频/音频保存到本地，再点「选择本地视频/音频」直接扒谱。"
            )
        raise RuntimeError(f"链接解析失败：{err[-240:]}")

    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    title = clean_piece_title(url_or_text, "链接提取曲目")
    media_path = None
    for ln in reversed(lines):
        parts = ln.split("\t")
        if len(parts) >= 3 and os.path.isfile(parts[2]):
            title = clean_piece_title(parts[0], title)
            media_path = Path(parts[2])
            break
    if media_path is None:
        cands = sorted(work_dir.glob("source_link.*"))
        if not cands:
            raise RuntimeError("链接下载完成但未找到媒体文件。")
        media_path = cands[0]
    has_video = media_path.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".flv", ".m4v")
    return media_path, title, has_video


VIDEO_SHEET_EXTRACT_SCRIPT = r"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

frames_dir = Path(sys.argv[1])
out_sheet = Path(sys.argv[2])
out_meta = Path(sys.argv[3])
LANCZOS = getattr(Image, "Resampling", Image).LANCZOS


def find_sheet_roi(img_rgb: np.ndarray):
    h, w, _ = img_rgb.shape
    gray = 0.299 * img_rgb[:, :, 0] + 0.587 * img_rgb[:, :, 1] + 0.114 * img_rgb[:, :, 2]
    sat = img_rgb.max(axis=2).astype(np.int16) - img_rgb.min(axis=2).astype(np.int16)
    paper = (gray > 152) & (sat < 32)
    row_paper = paper.mean(axis=1)

    segs = []
    y = 0
    while y < h:
        if row_paper[y] > 0.40:
            y0 = y
            while y < h and row_paper[y] > 0.40:
                y += 1
            segs.append([y0, y])
        else:
            y += 1

    max_gap = max(24, int(h * 0.085))
    merged = []
    for s in segs:
        if merged and s[0] - merged[-1][1] <= max_gap:
            merged[-1][1] = s[1]
        else:
            merged.append(s)

    best = None
    for y0, y1 in merged:
        bh = y1 - y0
        if bh < max(42, int(h * 0.04)) or bh > int(h * 0.72):
            continue
        col_p75 = np.percentile(gray[y0:y1, :], 75, axis=0)
        col_sat = np.median(sat[y0:y1, :], axis=0)
        xs = np.where((col_p75 > 158) & (col_sat < 30))[0]
        if len(xs) < int(w * 0.42):
            continue
        x0, x1 = int(xs[0]), int(xs[-1]) + 1
        crop = gray[y0:y1, x0:x1]
        bg = float(np.percentile(crop, 88))
        dark = crop < (bg - 28.0)
        r_dark = dark.mean(axis=1)
        staff_lines = []
        ry = 0
        while ry < crop.shape[0]:
            if r_dark[ry] > 0.44:
                ry0 = ry
                while ry < crop.shape[0] and r_dark[ry] > 0.44:
                    ry += 1
                if ry - ry0 <= max(6, int(bh * 0.08)):
                    staff_lines.append(0.5 * (ry0 + ry - 1))
            else:
                ry += 1
        if len(staff_lines) >= 5:
            diffs = np.diff(staff_lines)
            good_gaps = diffs[(diffs >= 3.0) & (diffs <= max(32.0, bh * 0.25))]
            if len(good_gaps) >= 4:
                score = len(staff_lines) * (x1 - x0)
                if best is None or score > best[0]:
                    best = (score, (x0, y0, x1, y1), crop, staff_lines)
    return best[1:] if best else None


def refine_five_lines(slines):
    if len(slines) <= 5:
        return slines
    diffs = np.diff(slines)
    est_g = float(np.median(diffs[diffs >= 3.0])) if len(diffs) else 8.0
    best_sub = slines[:5]
    best_var = 1e9
    for st in range(len(slines) - 4):
        sub = slines[st : st + 5]
        ds = np.diff(sub)
        var = float(np.std(ds) + abs(np.mean(ds) - est_g))
        if var < best_var:
            best_var = var
            best_sub = sub
    return best_sub


def has_clef_on_left(gray_strip: np.ndarray, five_lines) -> bool:
    h, w = gray_strip.shape
    bg = float(np.percentile(gray_strip, 90))
    dark = gray_strip < (bg - 45)
    st_top, st_bot = int(five_lines[0]), int(five_lines[-1])
    left = dark[:, :max(20, int(w * 0.14))]
    above = int(left[:max(1, st_top - 4), :].sum())
    below = int(left[min(h - 1, st_bot + 5):, :].sum())
    return (above > 14) and (below > 10)


def extract_clean_clef_prefix(norm: np.ndarray, five_lines) -> np.ndarray:
    h, w = norm.shape
    st_top, st_bot = int(five_lines[0]), int(five_lines[-1])
    sym = norm < 155
    for ly in five_lines:
        r0 = max(0, int(round(ly)) - 2)
        r1 = min(h, int(round(ly)) + 3)
        sym[r0:r1, :] = False
    col_ink = sym[max(0, st_top - 12):min(h, st_bot + 12), :].sum(axis=0)
    x_lo = max(12, int(w * 0.115))
    x_hi = min(w - 10, int(w * 0.185))
    cut_x = int(w * 0.145)
    zero_run = 0
    best_cut = None
    for x in range(x_lo, x_hi):
        if col_ink[x] <= 1:
            zero_run += 1
            if zero_run >= 4 and best_cut is None:
                best_cut = x - 1
        else:
            zero_run = 0
    if best_cut is not None:
        cut_x = best_cut
    return norm[:, :cut_x]


strips = []
for fp in sorted(frames_dir.glob("f_*.png")):
    arr = np.array(Image.open(fp).convert("RGB"))
    found = find_sheet_roi(arr)
    if not found:
        continue
    box, crop, slines = found
    five = refine_five_lines(slines)
    sig = np.array(Image.fromarray(crop.astype(np.uint8)).resize((180, 44)), dtype=np.float32)
    sig = (sig - sig.mean()) / (sig.std() + 1e-5)
    if strips:
        corr = float((sig * strips[-1][2]).mean())
        if corr > 0.84:
            continue
    strips.append((fp.name, box, sig, arr[box[1]:box[3], box[0]:box[2]], five))

if not strips:
    out_meta.write_text(json.dumps({"found": False, "count": 0}), encoding="utf-8")
    sys.exit(0)

target_w = 1600
pad_x, pad_y, gap_y = 90, 90, 105
clef_prefix = None
clef_staff = None
prepared = []

for name, box, _, rgb, five in strips[:24]:
    g = np.array(Image.fromarray(rgb).convert("L"), dtype=np.float32)
    bg = float(np.percentile(g, 90))
    fg = float(np.percentile(g, 2))
    norm = np.clip((g - fg) / max(30.0, bg - fg) * 255.0, 0, 255).astype(np.uint8)
    has_clef = has_clef_on_left(norm, five)
    if has_clef and clef_prefix is None:
        clef_prefix = extract_clean_clef_prefix(norm, five)
        clef_staff = (five[0], five[-1])
    elif not has_clef and clef_prefix is not None:
        dark = norm < 170
        xs = np.where(dark.any(axis=0))[0]
        trim_x = int(xs[0]) if len(xs) else 0
        body = norm[:, trim_x:]
        s_ratio = (clef_staff[1] - clef_staff[0]) / max(10.0, five[-1] - five[0])
        new_h = max(20, int(round(body.shape[0] * s_ratio)))
        new_w = max(20, int(round(body.shape[1] * s_ratio)))
        body_r = np.array(Image.fromarray(body).resize((new_w, new_h), LANCZOS))
        ph = clef_prefix.shape[0]
        aligned = np.full((ph, new_w), 255, dtype=np.uint8)
        dy = int(round(clef_staff[0] - five[0] * s_ratio))
        src_y0 = max(0, -dy)
        dst_y0 = max(0, dy)
        copy_h = min(new_h - src_y0, ph - dst_y0)
        if copy_h > 0:
            aligned[dst_y0 : dst_y0 + copy_h, :] = body_r[src_y0 : src_y0 + copy_h, :]
        norm = np.concatenate([clef_prefix, aligned], axis=1)

    pil_clean = Image.fromarray(norm).convert("RGB")
    scale = target_w / pil_clean.width
    nh = int(round(pil_clean.height * scale))
    prepared.append(pil_clean.resize((target_w, nh), LANCZOS))

sheet_paths = []
per_page = 10
for pi in range(0, len(prepared), per_page):
    chunk = prepared[pi : pi + per_page]
    total_h = pad_y * 2 + sum(im.height for im in chunk) + gap_y * (len(chunk) - 1)
    canvas = Image.new("RGB", (target_w + pad_x * 2, total_h), (255, 255, 255))
    cur_y = pad_y
    for im in chunk:
        canvas.paste(im, (pad_x, cur_y))
        cur_y += im.height + gap_y
    p_out = out_sheet.parent / f"{out_sheet.stem}_p{pi // per_page + 1:02d}.png"
    canvas.save(p_out)
    sheet_paths.append(str(p_out))

out_meta.write_text(json.dumps({"found": True, "count": len(prepared), "sheets": sheet_paths}), encoding="utf-8")
"""


# v3.0 Upgraded Violin AMT: HPSS harmonic isolation + 185Hz HPF + Two-pass Key-Aware Viterbi
# + Dynamic Beat-Time Warping + 8-Phase Strong-Beat Downbeat Alignment!
AUDIO_AMT_SCRIPT = r"""
import json
import sys
from pathlib import Path
import numpy as np
import librosa
import soundfile as sf
from scipy.signal import butter, sosfiltfilt
from basic_pitch.inference import predict
from basic_pitch import ICASSP_2022_MODEL_PATH

wav_path = Path(sys.argv[1])
title = sys.argv[2]
meter_str = sys.argv[3] or "4/4"
user_bpm = float(sys.argv[4]) if sys.argv[4] and float(sys.argv[4]) > 0 else None
out_json = Path(sys.argv[5])

MAJ_PROF = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN_PROF = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
FIFTHS_MAJ = {0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 5: -1, 10: -2, 3: -3, 8: -4, 1: -5}
FIFTHS_MIN = {9: 0, 4: 1, 11: 2, 6: 3, 1: 4, 8: 5, 3: 6, 2: -1, 7: -2, 0: -3, 5: -4, 10: -5}
KEY_LABELS = {
    -5: "D♭ 大调 / b♭ 小调", -4: "A♭ 大调 / f 小调", -3: "E♭ 大调 / c 小调",
    -2: "B♭ 大调 / g 小调", -1: "F 大调 / d 小调", 0: "C 大调 / a 小调",
    1: "G 大调 / e 小调", 2: "D 大调 / b 小调", 3: "A 大调 / f♯ 小调",
    4: "E 大调 / c♯ 小调", 5: "B 大调 / g♯ 小调", 6: "F♯ 大调 / d♯ 小调",
}
MAJ_PCS = [0, 2, 4, 5, 7, 9, 11]
MIN_PCS = [0, 2, 3, 5, 7, 8, 10, 11]  # include leading tone for minor


def estimate_key(notes):
    hist = np.zeros(12)
    for st, en, m in notes:
        hist[m % 12] += max(0.05, en - st)
    if hist.sum() < 1e-6:
        return 0, KEY_LABELS[0], set(MAJ_PCS)
    best_r, best_f, best_scale = -1e9, 0, set(MAJ_PCS)
    for root in range(12):
        r_maj = float(np.corrcoef(hist, np.roll(MAJ_PROF, root))[0, 1])
        r_min = float(np.corrcoef(hist, np.roll(MIN_PROF, root))[0, 1])
        if r_maj > best_r:
            best_r, best_f = r_maj, FIFTHS_MAJ[root]
            best_scale = {(root + d) % 12 for d in MAJ_PCS}
        if r_min > best_r:
            best_r, best_f = r_min, FIFTHS_MIN[root]
            best_scale = {(root + d) % 12 for d in MIN_PCS}
    return best_f, KEY_LABELS.get(best_f, f"{best_f}"), best_scale


def spell_midi(midi_key: int, fifths: int):
    pc = midi_key % 12
    oct_n = midi_key // 12 - 1
    if fifths >= 0:
        table = [
            ("C", 0), ("C", 1), ("D", 0), ("D", 1), ("E", 0), ("F", 0),
            ("F", 1), ("G", 0), ("G", 1), ("A", 0), ("A", 1), ("B", 0),
        ]
    else:
        table = [
            ("C", 0), ("D", -1), ("D", 0), ("E", -1), ("E", 0), ("F", 0),
            ("G", -1), ("G", 0), ("A", -1), ("A", 0), ("B", -1), ("B", 0),
        ]
    step, alter = table[pc]
    return step, alter, oct_n


# 1. Load audio, extract beats from full audio (drums help beat tracking!), then clean harmonic track for pitch!
y_raw, sr = librosa.load(str(wav_path), sr=22050, mono=True)
dur_sec = len(y_raw) / sr
tempo_raw, beat_frames = librosa.beat.beat_track(y=y_raw, sr=sr, units="frames")
beat_times = librosa.frames_to_time(beat_frames, sr=sr)
est_bpm = float(np.atleast_1d(tempo_raw)[0]) if len(np.atleast_1d(tempo_raw)) else 84.0
# Fold double/half tempo into natural singing violin range [54, 134]
fold_factor = 1.0
while est_bpm > 134:
    est_bpm /= 2.0
    fold_factor *= 0.5
while est_bpm > 0 and est_bpm < 54:
    est_bpm *= 2.0
    fold_factor *= 2.0
bpm = int(round(user_bpm if user_bpm else (est_bpm or 84.0)))
bpm = max(40, min(200, bpm))

# Clean violin track: HPSS removes drums/percussion transients; 4th-order 185Hz HPF removes bass/cello/left-hand piano!
y_harm = librosa.effects.harmonic(y_raw, margin=2.0)
sos = butter(4, 185.0 / (0.5 * sr), btype="highpass", output="sos")
y_clean = sosfiltfilt(sos, y_harm).astype(np.float32)
peak = float(np.max(np.abs(y_clean)))
if peak > 1e-5:
    y_clean = y_clean / peak * 0.92
clean_wav = wav_path.with_name("amt_harmonic_clean.wav")
sf.write(str(clean_wav), y_clean, sr)

# 2. Neural frame posteriorgram via basic-pitch ONNX
model_out, _, _ = predict(str(clean_wav), ICASSP_2022_MODEL_PATH)
note_p = model_out["note"]
onset_p = model_out["onset"]
T = note_p.shape[0]
hop_sec = dur_sec / max(1, T)

LO, HI = 55, 96  # G3 .. C7
P_base = note_p[:, LO - 21 : HI - 21 + 1].copy()
O = onset_p[:, LO - 21 : HI - 21 + 1].copy()
K = P_base.shape[1]

# Suppress upper-octave harmonic ghosts & softly favor violin singing register (D4..E6)
for k in range(12, K):
    P_base[:, k] = np.where(P_base[:, k - 12] > P_base[:, k] * 1.12, P_base[:, k] * 0.40, P_base[:, k])
midis = np.arange(LO, HI + 1)
reg_weight = np.where((midis >= 62) & (midis <= 88), 1.18, np.where(midis < 60, 0.70, 0.92))
P_base *= reg_weight[None, :]


def viterbi_decode(P: np.ndarray, scale_bonus: np.ndarray | None = None):
    SIL = K
    scores = np.full((T, K + 1), -1e9, dtype=np.float32)
    back = np.zeros((T, K + 1), dtype=np.int16)
    sil_thr = 0.34
    bonus = scale_bonus if scale_bonus is not None else np.zeros(K, dtype=np.float32)
    scores[0, :K] = np.log(np.clip(P[0], 1e-4, 1.0)) + bonus
    scores[0, SIL] = np.log(sil_thr)

    idx = np.arange(K)
    dist = np.abs(idx[:, None] - idx[None, :])
    trans = np.where(dist == 0, 0.0, -0.68 - 0.10 * np.minimum(dist, 14))
    trans_to_sil = -0.80
    trans_from_sil = -0.35

    for t in range(1, T):
        prev = scores[t - 1]
        emit = np.log(np.clip(P[t], 1e-4, 1.0)) + 0.35 * O[t] + bonus
        cand_pitch = prev[:K, None] + trans
        best_p_idx = np.argmax(cand_pitch, axis=0)
        best_p_val = cand_pitch[best_p_idx, np.arange(K)]
        from_sil_val = prev[SIL] + trans_from_sil
        use_sil = from_sil_val > best_p_val
        scores[t, :K] = emit + np.where(use_sil, from_sil_val, best_p_val)
        back[t, :K] = np.where(use_sil, SIL, best_p_idx)

        stay_sil = prev[SIL]
        drop_p_idx = int(np.argmax(prev[:K]))
        drop_p_val = prev[drop_p_idx] + trans_to_sil
        sil_emit = np.log(sil_thr) if P[t].max() < 0.48 else np.log(0.08)
        if drop_p_val > stay_sil:
            scores[t, SIL] = sil_emit + drop_p_val
            back[t, SIL] = drop_p_idx
        else:
            scores[t, SIL] = sil_emit + stay_sil
            back[t, SIL] = SIL

    path = np.zeros(T, dtype=np.int16)
    path[T - 1] = int(np.argmax(scores[T - 1]))
    for t in range(T - 2, -1, -1):
        path[t] = back[t + 1, path[t + 1]]

    raw_notes = []
    cur_k, cur_st = -1, 0
    for t in range(T):
        st_k = int(path[t])
        if st_k == SIL:
            if cur_k >= 0:
                raw_notes.append((cur_st * hop_sec, t * hop_sec, cur_k + LO))
                cur_k = -1
        else:
            prev_dip = t >= 3 and float(P[max(0, t - 4) : t, st_k].min()) < float(P[t, st_k]) * 0.82
            re_onset = (
                cur_k == st_k
                and (t - cur_st) * hop_sec >= 0.20
                and O[t, st_k] > 0.64
                and prev_dip
                and (t == 0 or O[t, st_k] >= O[t - 1, st_k])
                and (t + 1 >= T or O[t, st_k] >= O[t + 1, st_k])
            )
            if cur_k != st_k or re_onset:
                if cur_k >= 0:
                    raw_notes.append((cur_st * hop_sec, t * hop_sec, cur_k + LO))
                cur_k, cur_st = st_k, t
    if cur_k >= 0:
        raw_notes.append((cur_st * hop_sec, T * hop_sec, cur_k + LO))

    clean = [n for n in raw_notes if (n[1] - n[0]) >= 0.085]
    merged = []
    for st, en, m in clean:
        if merged and merged[-1][2] == m and (st - merged[-1][1]) < 0.085:
            merged[-1] = (merged[-1][0], en, m)
        else:
            merged.append((st, en, m))
    return merged


# Pass 1: initial decode -> detect global key signature
pass1 = viterbi_decode(P_base)
if not pass1:
    raise RuntimeError("未能从音频中检测到清晰的旋律音高，请确认音频包含明显的旋律声部。")
fifths, key_label, in_key_pcs = estimate_key(pass1)

# Pass 2: key-aware refinement (gently penalizes stray out-of-key accompaniment bleed while keeping true accidentals)
key_bonus = np.array([0.24 if ((LO + k) % 12) in in_key_pcs else -0.14 for k in range(K)], dtype=np.float32)
merged = viterbi_decode(P_base, scale_bonus=key_bonus)
if not merged:
    merged = pass1

# 3. Dynamic Beat-Time Warping + 8-Phase Downbeat Alignment (drastically cuts ugly cross-bar ties!)
spb = 60.0 / bpm
use_dynamic_beats = (user_bpm is None) and len(beat_times) >= 6
if use_dynamic_beats:
    # Adjust tracked beat times for octave tempo folding
    bt = beat_times.copy()
    if fold_factor == 0.5 and len(bt) >= 8:
        bt = bt[::2]
    elif fold_factor == 2.0 and len(bt) >= 4:
        mids = 0.5 * (bt[:-1] + bt[1:])
        bt = np.sort(np.concatenate([bt, mids]))
    beat_idx = np.arange(len(bt), dtype=np.float64)
    avg_step = float(np.median(np.diff(bt))) if len(bt) > 1 else spb

    def sec_to_beat(t: float) -> float:
        if t <= bt[0]:
            return (t - bt[0]) / max(0.2, avg_step)
        if t >= bt[-1]:
            return beat_idx[-1] + (t - bt[-1]) / max(0.2, avg_step)
        return float(np.interp(t, bt, beat_idx))
else:
    def sec_to_beat(t: float) -> float:
        return t / spb

# Convert notes to beat positions
beat_notes = [(sec_to_beat(st), sec_to_beat(en), m) for st, en, m in merged]
b0 = beat_notes[0][0]
beat_notes = [(st - b0, max(en - b0, st - b0 + 0.25), m) for st, en, m in beat_notes]

# Prefer crisp 8th-note grid (2 units) unless lots of genuine fast 16th runs exist
durs_beats = [en - st for st, en, _ in beat_notes]
grid_step = 2 if (np.percentile(durs_beats, 18) >= 0.34) else 1

try:
    m_num, m_den = [int(x) for x in meter_str.split("/")]
except Exception:
    m_num, m_den = 4, 4
bar_units = int(round(m_num * 16 / m_den))

# Search best phase shift (in 16th-note units, steps of 2 = 8th-note) to maximize notes starting on strong beats & minimize barline splits!
best_phase = 0
best_phase_score = -1e9
for ph in range(0, bar_units, 2):
    sc = 0.0
    for sb, eb, _ in beat_notes:
        su = int(round(sb * 4 / grid_step)) * grid_step + ph
        eu = int(round(eb * 4 / grid_step)) * grid_step + ph
        if eu <= su:
            eu = su + grid_step
        dur_u = eu - su
        pos = su % bar_units
        # Reward landing on beat 1 (pos == 0) and beat 3 (pos == bar_units//2) especially for longer notes
        if pos == 0:
            sc += 2.2 + 0.35 * min(dur_u, 12)
        elif pos == bar_units // 2:
            sc += 1.2 + 0.20 * min(dur_u, 8)
        elif pos % 4 == 0:
            sc += 0.65
        # Strongly penalize crossing a barline!
        if (su // bar_units) != ((eu - 1) // bar_units):
            sc -= 2.4
    if sc > best_phase_score:
        best_phase_score = sc
        best_phase = ph

quant = []
for sb, eb, m in beat_notes:
    su = int(round(sb * 4 / grid_step)) * grid_step + best_phase
    eu = int(round(eb * 4 / grid_step)) * grid_step + best_phase
    if eu <= su:
        eu = su + grid_step
    if quant and su < quant[-1][1]:
        if su > quant[-1][0]:
            quant[-1] = (quant[-1][0], su, quant[-1][2])
        else:
            su = quant[-1][1]
            eu = max(eu, su + grid_step)
    quant.append((su, eu, m))

timeline = []
cur_u = 0
for su, eu, m in quant:
    if su > cur_u:
        gap = su - cur_u
        if timeline and timeline[-1][1] is not None and gap <= grid_step:
            timeline[-1] = (timeline[-1][0] + gap, timeline[-1][1])
        else:
            timeline.append((gap, None))
        cur_u = su
    timeline.append((eu - su, m))
    cur_u = eu

rem_end = (-cur_u) % bar_units
if rem_end > 0:
    timeline.append((rem_end, None))

LEGAL_U = [
    (16, "whole", False), (12, "half", True), (8, "half", False),
    (6, "quarter", True), (4, "quarter", False), (3, "eighth", True),
    (2, "eighth", False), (1, "16th", False),
]


def split_legal(units: int):
    out = []
    left = units
    for u, typ, dot in LEGAL_U:
        while left >= u:
            out.append((u, typ, dot))
            left -= u
    return out


measures = []
bar_events = []
bar_left = bar_units
cross_bar_ties = 0
for total_u, midi_val in timeline:
    rem = total_u
    first_chunk = True
    while rem > 0:
        take = min(rem, bar_left)
        pieces = split_legal(take)
        for pi, (u, typ, dot) in enumerate(pieces):
            tie_stop = (not first_chunk) or (pi > 0)
            tie_start = (rem - take > 0) or (pi < len(pieces) - 1)
            if not first_chunk and pi == 0 and midi_val is not None:
                cross_bar_ties += 1
            bar_events.append((u, typ, dot, midi_val, tie_stop and midi_val is not None, tie_start and midi_val is not None))
        rem -= take
        bar_left -= take
        first_chunk = False
        if bar_left == 0:
            measures.append(bar_events)
            bar_events = []
            bar_left = bar_units
if bar_events:
    measures.append(bar_events)


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


xml_parts = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    f'<score-partwise version="4.0"><work><work-title>{esc(title)}</work-title></work>',
    '<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">',
]

for bi, evs in enumerate(measures, 1):
    xml_parts.append(f'<measure number="{bi}">')
    if bi > 1 and (bi - 1) % 4 == 0:
        xml_parts.append('<print new-system="yes"/>')
    if bi == 1:
        xml_parts.append(
            f'<attributes><divisions>4</divisions><key><fifths>{fifths}</fifths></key>'
            f'<time><beats>{m_num}</beats><beat-type>{m_den}</beat-type></time>'
            f'<clef><sign>G</sign><line>2</line></clef></attributes>'
            f'<direction><sound tempo="{bpm}"/></direction>'
        )
    for u, typ, dot, midi_val, t_stop, t_start in evs:
        if midi_val is None:
            xml_parts.append(f'<note><rest/><duration>{u}</duration><type>{typ}</type>{"<dot/>" if dot else ""}</note>')
        else:
            step, alter, oct_n = spell_midi(midi_val, fifths)
            ties = ('<tie type="stop"/>' if t_stop else "") + ('<tie type="start"/>' if t_start else "")
            notations = (
                "<notations>"
                + ('<tied type="stop"/>' if t_stop else "")
                + ('<tied type="start"/>' if t_start else "")
                + "</notations>"
                if (t_stop or t_start)
                else ""
            )
            xml_parts.append(
                f'<note><pitch><step>{step}</step><alter>{alter}</alter><octave>{oct_n}</octave></pitch>'
                f'<duration>{u}</duration>{ties}<type>{typ}</type>{"<dot/>" if dot else ""}{notations}</note>'
            )
    xml_parts.append("</measure>")
xml_parts.append("</part></score-partwise>")

res = {
    "ok": True,
    "engine": "violin-amt",
    "bpm": bpm,
    "keyFifths": fifths,
    "keyLabel": key_label,
    "measureCount": len(measures),
    "noteCount": len(quant),
    "crossBarTies": cross_bar_ties,
    "musicxml": "\n".join(xml_parts),
}
out_json.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
"""


def encode_compact_reference_audio(media_path: Path, work_dir: Path, ffmpeg: str) -> str:
    out_m4a = work_dir / "ref_audio.m4a"
    subprocess.run(
        [
            ffmpeg, "-y", "-loglevel", "error", "-i", str(media_path),
            "-t", "240", "-vn", "-ac", "1", "-ar", "24000", "-c:a", "aac", "-b:a", "64k", str(out_m4a),
        ],
        check=True,
    )
    if out_m4a.exists() and out_m4a.stat().st_size <= 3_500_000:
        return "data:audio/mp4;base64," + base64.b64encode(out_m4a.read_bytes()).decode("ascii")
    return ""


def run_video_sheet_pipeline(media_path: Path, work_dir: Path, title: str, ffmpeg: str, uv_bin: str | None, progress_cb=None) -> dict | None:
    emit_progress(36, f"正在扫描《{title}》视频画面是否贴有五线谱…", "每秒抽帧检测白底乐谱区域", progress_cb)
    frames_dir = work_dir / "vframes"
    frames_dir.mkdir(exist_ok=True)
    subprocess.run(
        [ffmpeg, "-y", "-loglevel", "error", "-i", str(media_path), "-t", "240", "-vf", "fps=1", str(frames_dir / "f_%03d.png")],
        check=True,
    )
    if not any(frames_dir.glob("f_*.png")):
        return None

    meta_out = work_dir / "vsheet_meta.json"
    sheet_base = work_dir / "vsheet_stitched.png"
    cmds = []
    try:
        import PIL  # noqa: F401
        import numpy  # noqa: F401
        cmds.append([sys.executable, "-", str(frames_dir), str(sheet_base), str(meta_out)])
    except ImportError:
        pass
    if uv_bin:
        cmds.append([uv_bin, "run", "--python", "3.12", "--with", "pillow", "--with", "numpy", "python", "-", str(frames_dir), str(sheet_base), str(meta_out)])

    meta = None
    for cmd in cmds:
        r = subprocess.run(cmd, input=VIDEO_SHEET_EXTRACT_SCRIPT.encode("utf-8"), capture_output=True)
        if r.returncode == 0 and meta_out.exists():
            meta = json.loads(meta_out.read_text(encoding="utf-8"))
            break

    if not meta or not meta.get("found") or not meta.get("sheets"):
        return None

    cnt = meta.get("count", 0)
    emit_progress(58, f"检测到 {cnt} 行视频贴谱！正在用高精度 AI 识别音符…", "已自动去重并补齐高音谱号与调号", progress_cb)
    sheet_paths = [Path(p) for p in meta["sheets"]]
    bundle = omr_bridge.run_homr_bundle(sheet_paths, title=title, force_title=True)
    return {
        "ok": True,
        "engine": "video_sheet+homr",
        "modeUsed": "video_sheet",
        "title": title,
        "stripCount": cnt,
        "musicxml": bundle["musicxml"],
        "pages": bundle.get("pages", []),
        "summary": f"从视频画面自动提取 {cnt} 行不重复乐谱并完成高精度 AI 识谱（编辑模式支持逐行对照原视频谱面）",
    }


def run_audio_amt_pipeline(media_path: Path, work_dir: Path, title: str, meter: str, bpm: float | None, ffmpeg: str, uv_bin: str | None, progress_cb=None) -> dict:
    if not uv_bin:
        raise RuntimeError("音频听音扒谱需要 uv 环境（请运行 brew install uv）。")
    emit_progress(50, f"正在提取《{title}》纯净音频并剥离鼓点与低音伴奏…", "HPSS 谐波分离 + 185Hz 高通滤波", progress_cb)
    wav_path = work_dir / "amt_mono.wav"
    subprocess.run(
        [ffmpeg, "-y", "-loglevel", "error", "-i", str(media_path), "-t", "240", "-vn", "-ac", "1", "-ar", "22050", str(wav_path)],
        check=True,
    )
    emit_progress(66, "正在运行小提琴单声部神经网络听音与动态节拍对齐…", "自动判调号 · 抑制揉弦碎片 · 强拍对齐", progress_cb)
    out_json = work_dir / "amt_out.json"
    cmd = [
        uv_bin, "run", "--python", "3.11",
        "--with", "setuptools<81",
        "--with", "basic-pitch[onnx]",
        "--with", "librosa",
        "--with", "scipy",
        "--with", "soundfile",
        "--with", "numpy",
        "python", "-",
        str(wav_path), title, meter or "4/4", str(bpm or 0), str(out_json),
    ]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    proc = subprocess.run(cmd, input=AUDIO_AMT_SCRIPT.encode("utf-8"), env=env, capture_output=True)
    if proc.returncode != 0 or not out_json.exists():
        err = (proc.stderr or proc.stdout or b"").decode("utf-8", "ignore")[-450:]
        raise RuntimeError(f"音频扒谱执行失败：{err}")

    data = json.loads(out_json.read_text(encoding="utf-8"))
    data["modeUsed"] = "audio_only"
    data["title"] = title
    data["pages"] = []
    data["summary"] = (
        f"听音扒谱草稿完成：{data['keyLabel']} · {data['bpm']} BPM · "
        f"{data['measureCount']} 小节 {data['noteCount']} 音（已附带原曲慢放，可在编辑页边听边微调）"
    )
    return data


def transcribe_media(
    *,
    url: str | None = None,
    input_path: Path | None = None,
    title: str | None = None,
    mode: str = "auto",
    meter: str = "4/4",
    bpm: float | None = None,
    include_audio: bool = True,
    progress_cb=None,
) -> dict:
    emit_progress(5, "正在准备本地 AI 扒谱环境…", "", progress_cb)
    ffmpeg = find_ffmpeg()
    uv_bin = omr_bridge.find_uv()
    mode = mode if mode in ("auto", "video_sheet", "audio_only") else "auto"

    with tempfile.TemporaryDirectory(prefix="xianyin_media_") as tmp:
        work_dir = Path(tmp)
        if url:
            media_path, detected_title, has_video = download_from_url(url, work_dir, need_video=(mode != "audio_only"), progress_cb=progress_cb)
            piece_title = clean_piece_title(title or "", detected_title)
        elif input_path:
            media_path = input_path.resolve()
            if not media_path.exists():
                raise RuntimeError("找不到指定的本地视音频文件。")
            piece_title = clean_piece_title(title or "", clean_piece_title(media_path.stem, "音频扒谱"))
            has_video = media_path.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi")
            emit_progress(25, f"已载入本地媒体《{piece_title}》…", media_path.name, progress_cb)
        else:
            raise RuntimeError("请提供链接或本地视音频文件。")

        result = None
        if mode in ("auto", "video_sheet") and has_video:
            try:
                result = run_video_sheet_pipeline(media_path, work_dir, piece_title, ffmpeg, uv_bin, progress_cb=progress_cb)
            except Exception as e:
                if mode == "video_sheet":
                    raise RuntimeError(f"视频贴谱识别失败：{e}")
                result = None

        if result is None:
            if mode == "video_sheet":
                raise RuntimeError("未在视频画面中检测到清晰的白底五线谱贴图，请切换为「仅解析音频」或「智能双模」重试。")
            if mode == "auto" and has_video:
                emit_progress(46, "画面未检测到五线谱，自动切换为小提琴听音扒谱…", "", progress_cb)
            result = run_audio_amt_pipeline(media_path, work_dir, piece_title, meter, bpm, ffmpeg, uv_bin, progress_cb=progress_cb)

        if include_audio:
            emit_progress(92, "正在生成原曲变速参考音频…", "支持 0.6×–1.0× 不变调慢放", progress_cb)
            try:
                result["audioRef"] = encode_compact_reference_audio(media_path, work_dir, ffmpeg)
            except Exception:
                result["audioRef"] = ""
        else:
            result["audioRef"] = ""

        emit_progress(100, f"《{piece_title}》解析完成！", result.get("summary", ""), progress_cb)
        return result


def main():
    parser = argparse.ArgumentParser(description="弦音 3.0 音视双模链接/视音频扒谱引擎")
    parser.add_argument("--url", help="抖音 / B站 / 小红书分享文案或链接")
    parser.add_argument("--input", help="本地视频或音频文件路径")
    parser.add_argument("--title", help="自定义曲名")
    parser.add_argument("--mode", choices=["auto", "video_sheet", "audio_only"], default="auto")
    parser.add_argument("--meter", default="4/4")
    parser.add_argument("--bpm", type=float, default=0)
    parser.add_argument("--no-audio", action="store_true")
    parser.add_argument("--bundle-output", help="输出完整 JSON bundle 路径")
    args = parser.parse_args()

    res = transcribe_media(
        url=args.url,
        input_path=Path(args.input) if args.input else None,
        title=args.title,
        mode=args.mode,
        meter=args.meter,
        bpm=args.bpm if args.bpm > 0 else None,
        include_audio=not args.no_audio,
    )
    if args.bundle_output:
        Path(args.bundle_output).write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
    else:
        print(json.dumps({k: v for k, v in res.items() if k not in ("pages", "audioRef", "musicxml")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
