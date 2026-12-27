"""Offline, score-aware check of short monophonic practice recordings."""
import argparse
import csv
import io
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, median_filter
from scipy.signal import find_peaks, periodogram
from scipy.stats import theilslopes

import upstream

upstream.check()
# Load only Parangonar's unmodified NW module and its two local dependencies.
sys.path.insert(0, str(upstream.DEPS / "parangonar"))
from parangonar.dp.nwtw import NW  # noqa: E402

HERE = Path(__file__).resolve().parent
NAMES = "C C# D D# E F F# G G# A A# B".split()
FRAME_RATE = 100


def name(midi):
    return NAMES[midi % 12] + str(midi // 12 - 1)


def frames(audio, rate, window):
    sources = [upstream.DEPS / k for k in upstream.FILES if k.endswith(".java")]
    with tempfile.TemporaryDirectory() as classes:
        subprocess.run(["javac", "-proc:none", "-encoding", "UTF-8", "-d", classes,
                        *sources, HERE / "PitchFrames.java"], check=True)
        decode = [
            "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
            "-i", audio.resolve(strict=True), "-map", "0:a:0", "-ac", "1",
            "-ar", str(rate), "-f", "f32le", "pipe:1"]
        with subprocess.Popen(decode, stdout=subprocess.PIPE) as process:
            try:
                data = subprocess.check_output(
                    ["java", "-cp", classes, "PitchFrames", str(rate), str(window)],
                    stdin=process.stdout)
            finally:
                process.stdout.close()
            if process.wait():
                raise subprocess.CalledProcessError(process.returncode, decode)
        if data.count(b"\n") < 2:
            raise ValueError("Recording is shorter than one window")
        return data


def modulation(t, pitch):
    """Frequency of a prominent periodic deviation. Does not infer playing intent."""
    if t[-1] - t[0] < 1.0 or np.max(np.diff(t)) > .08:
        return None
    grid = np.arange(t[0], t[-1], 1 / FRAME_RATE)
    freq, power = periodogram(np.interp(grid, t, pitch) * 100, fs=FRAME_RATE,
                              window="hann", detrend="linear", nfft=8192)
    band = (freq >= 3.5) & (freq <= 9.0)
    hz = freq[band][np.argmax(power[band])]
    energy = power[band].sum() * freq[1]
    if energy < 5**2 or power[abs(freq - hz) < 1].sum() < .55 * power[band].sum():
        return None
    return round(float(hz), 2)


def segment(frame_csv, reference=442.0):
    """Extract observed notes without seeing the score, expected tempo or note count."""
    t, rms, yin, yin_q, mpm, mpm_q = np.loadtxt(
        io.BytesIO(frame_csv), delimiter=",", skiprows=1, ndmin=2).T
    db = 20 * np.log10(rms + 1e-12)
    quiet, loud = np.percentile(db, [10, 90])
    gate = max(-75., min(loud - 12, max(quiet + 14, loud - 28)))

    def midi(hz):
        return 69 + 12 * np.log2(np.where(hz > 0, hz, np.nan) / reference)

    y, p = midi(yin), midi(mpm)
    pitch = (y + p) / 2
    good = ((db > gate) & (np.abs(y - p) < .15) & (yin_q >= .80) & (mpm_q >= .80)
            & (pitch > 53.5) & (pitch < 99))
    ids = np.flatnonzero(good)
    # Use energy dips with recovery on both sides to detect re-articulation.
    dips, _ = find_peaks(-gaussian_filter1d(db, 1), prominence=6, wlen=51, distance=20)
    notes = []
    for group in np.split(ids, np.flatnonzero(np.diff(ids) > 10) + 1):
        if len(group) < 12:
            continue
        labels = np.rint(median_filter(pitch[group], size=11, mode="nearest"))
        for span in np.split(group, np.flatnonzero(np.diff(labels)) + 1):
            if len(span) < 12:
                continue
            cuts = dips[(dips > span[0] + 16) & (dips < span[-1] - 16)]
            for run in np.split(span, np.searchsorted(span, cuts)):
                if len(run) < 12:
                    continue
                lo, hi = t[run[0]], t[run[-1]]
                pad = (hi - lo) * .2
                core = run[(t[run] >= lo + pad) & (t[run] <= hi - pad)]
                if len(core) < 5:
                    continue
                center = float(np.median(pitch[core]))
                closest = round(center)
                low, high = np.percentile(pitch[core], [5, 95])
                notes.append(dict(
                    start_s=round(float(lo), 3), end_s=round(float(hi), 3),
                    observed=name(closest), hz=round(reference * 2**((center-69)/12), 2),
                    cents=round((center-closest)*100, 1),
                    spread_cents=round(float(high-low)*100, 1),
                    modulation_hz=modulation(t[run], pitch[run]),
                    detector_delta_cents=round(float(np.median(abs(y[core]-p[core])))*100, 2),
                    reliable_frames=len(core)))
    return notes


def align(score, notes):
    """Parangonar aligns performed notes to score events with explicit gap states."""
    # Exact names match. A substitution costs less than a deletion plus insertion.
    def encode(rows, key):
        return np.array([[NAMES.index(r[key][:-1]) + 12*(int(r[key][-1])+1)]
                         for r in rows])

    if not notes:
        return [{**r, "status": "missing"} for r in score]
    if not score:
        return [{**n, "status": "extra"} for n in notes]
    if len(score) * len(notes) > 250_000:
        raise ValueError("Split long recordings into short exercises before alignment.")
    _, path = NW(metric=lambda a, b: min(float(abs(a[0]-b[0])), 1.2), gamma=.75)(
        encode(score, "note"), encode(notes, "observed"))
    rows = []
    for i, j in path:
        if i == -1:
            rows.append({**notes[j], "status": "extra"})
        elif j == -1:
            rows.append({**score[i], "status": "missing"})
        else:
            same = score[i]["note"] == notes[j]["observed"]
            rows.append({**score[i], **notes[j], "status": "same" if same else "changed"})
    return rows


def tempo(rows):
    """Estimate pulse in a 4/4 section without assuming the written tempo."""
    matched = [r for r in rows if r["status"] == "same"]
    if len(matched) < 5:
        return None
    beats = [4*(int(r["bar"])-1) + float(r["beat"])-1 for r in matched]
    slope = theilslopes([r["start_s"] for r in matched], beats).slope
    return round(60 / slope, 1) if slope > 0 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("--reference", type=float, default=442.)
    parser.add_argument("--score", type=Path, default=HERE / "exercise.csv")
    parser.add_argument("--rate", type=int, default=48000, choices=[16000, 48000])
    parser.add_argument("--window-ms", type=int, default=48, choices=[32, 48, 64])
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if not 400 <= args.reference <= 480:
        parser.error("reference must be in 400..480 Hz")
    with args.score.open(encoding="utf-8-sig") as f:
        score = list(csv.DictReader(f))
    window = args.rate * args.window_ms // 1000
    raw = frames(args.audio, args.rate, window)
    notes = segment(raw, args.reference)
    rows = align(score, notes)
    dest = args.out or HERE / "out" / args.audio.stem
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "frames.csv").write_bytes(raw)
    fields = ["part", "bar", "beat", "beats", "note", "status", "observed", "start_s",
              "end_s", "hz", "cents", "spread_cents", "modulation_hz",
              "detector_delta_cents", "reliable_frames"]
    with (dest / "notes.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields + ["reference_hz", "rate", "window_samples"])
        writer.writeheader()
        for row in rows:
            writer.writerow(dict(row, reference_hz=args.reference, rate=args.rate, window_samples=window))
    print(f"{len(notes)} observed events, {len(score)} expected. A4 = {args.reference:g} Hz.")
    for part in dict.fromkeys(row["part"] for row in score):
        block = [row for row in rows if row.get("part") == part]
        bpm = tempo(block)
        print(part, f"~{bpm} BPM" if bpm else "", " ".join(
            f"{r['observed']}({r['cents']:+g})" if r["status"] == "same"
            else f"{r['note']}->{r.get('observed', 'gap')}" for r in block))
    print("Unmatched extra events:", sum(r["status"] == "extra" for r in rows))
    print(dest / "notes.csv")


if __name__ == "__main__":
    main()
