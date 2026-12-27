"""Run with Python 3.10+ via python -m unittest from this directory."""
import csv
import unittest

import numpy as np

from analyze import HERE, align, frames, modulation, segment, tempo


class Checks(unittest.TestCase):
    def test_ode_to_joy_fractional_beats_and_tied_note(self):
        with (HERE / "ode_to_joy.csv").open() as f:
            score = list(csv.DictReader(f))
        self.assertEqual(len(score), 56)
        played = []
        position = 0
        for note in score:
            start = 4 * (int(note["bar"]) - 1) + float(note["beat"]) - 1
            self.assertEqual(start, position)
            played.append({"observed": note["note"], "start_s": 2 + start * 60 / 96})
            position += float(note["beats"])
        self.assertEqual(position, 64)
        # The tie across the system break sustains F#4 for two beats.
        self.assertEqual([(r["bar"], r["beat"], r["beats"], r["note"])
                          for r in score if r["bar"] in ("12", "13") and r["note"] == "F#4"],
                         [("12", "4", "2", "F#4"), ("13", "2", "1", "F#4")])
        rows = align(score, played)
        self.assertTrue(all(row["status"] == "same" for row in rows))
        self.assertEqual(tempo(rows), 96)

    def test_omission_and_change_do_not_shift_following_notes(self):
        expected = [{"note": s} for s in ("F#4", "G4", "A4", "A4", "B4", "A4", "G4")]
        played = [{"observed": s} for s in ("F4", "G4", "A4", "A4", "A4", "G4")]
        aligned = align(expected, played)
        self.assertEqual([r["status"] for r in aligned],
                         ["changed", "same", "same", "same", "missing", "same", "same"])
        self.assertEqual(aligned[4]["note"], "B4")
        self.assertEqual(align([], played)[0]["status"], "extra")
        self.assertEqual(align(expected, [])[-1]["status"], "missing")

    def test_no_audio_and_unreliable_pitch(self):
        for measurements in ("0,-1,0,-1,0", "0.15,442,0.99,221,0.99"):
            data = "t,r,y,q,m,s\n" + "".join(
                f"{i/100},{measurements}\n" for i in range(150))
            self.assertEqual(segment(data.encode()), [])

    def test_repeated_note_requires_an_acoustic_cue(self):
        def held(dip):
            levels = np.full(150, .1)
            if dip:
                levels[70:80] = .02
            return ("t,r,y,q,m,s\n" + "".join(
                f"{i/100},{r},442,.98,442,.99\n" for i, r in enumerate(levels))).encode()
        self.assertEqual(len(segment(held(False))), 1)
        self.assertEqual(len(segment(held(True))), 2)
        self.assertEqual(segment(held(False))[0]["cents"], 0)
        self.assertAlmostEqual(segment(held(False), 440)[0]["cents"], 7.9, places=1)

    def test_frequency_modulation(self):
        time = np.arange(200)/100
        pitch = 66 + .2 * np.sin(2*np.pi * 5.25 * time)
        self.assertAlmostEqual(modulation(time, pitch), 5.25, delta=.04)
        self.assertIsNone(modulation(time, np.full_like(pitch, 66.)))
        self.assertIsNone(modulation(time[:50], pitch[:50]))


DEMO = HERE.parents[1] / "demo" / "Demo1.m4a"


@unittest.skipUnless(DEMO.exists(), "Optional private recording is not in the checkout")
class DemoRegression(unittest.TestCase):
    def test_private_recording(self):
        with (HERE / "exercise.csv").open() as f:
            score = list(csv.DictReader(f))
        notes = segment(frames(DEMO, 48000, 2304))
        # Separate the takes by long pauses, independent of expected pitch and note count.
        boundaries = [i for i in range(1, len(notes))
                      if notes[i]["start_s"] - notes[i-1]["end_s"] > 2.]
        self.assertEqual(boundaries, [4, 17])
        self.assertEqual(len(notes), 29)
        self.assertTrue(all(r["status"] == "same" for r in align(score, notes)))
        self.assertAlmostEqual(notes[2]["hz"], 444.35, delta=.5)
        a, b = notes[boundaries[0]:boundaries[1]], notes[boundaries[1]:]
        self.assertIsNone(a[-1]["modulation_hz"])
        self.assertAlmostEqual(b[-1]["modulation_hz"], 5.25, delta=.25)
        self.assertTrue(.58 < b[6]["start_s"] - b[5]["end_s"] < .94)
        part_a = [r for r in score if r["part"] == "A"]
        part_b = [r for r in score if r["part"] == "B"]
        self.assertAlmostEqual(tempo(align(part_a, a)), 96, delta=2)
        self.assertAlmostEqual(tempo(align(part_b, b)), 91, delta=2)
        differences = [(r["bar"], r["beat"], r["note"], r.get("observed"))
                       for r in align(part_a, b) if r["status"] != "same"]
        self.assertEqual(differences, [("1", "3", "F#4", "F4"), ("2", "3", "B4", None)])


if __name__ == "__main__":
    unittest.main()
