"""Chunks: nothing lost, nothing twice, times right, invented text gone."""

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from mh_transcriber import chunks
from mh_transcriber.chunks import Chunk, Piece
from speech import make_recording


class PlanTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.wav = Path(folder.name) / "a.wav"

    def _plan(self, **how):
        said = make_recording(self.wav, 400, **how)
        return said, chunks.plan_chunks(self.wav, chunk_seconds=40)

    def _cuts_between_words(self, said, plan):
        return [not any(a < c.end < b for _, a, b in said) for c in plan[:-1]]

    def test_cuts_in_pauses_and_covers_everything(self):
        for noise in (0, 0.002, 0.03):  # a headset, a room, a noisy hall
            said, plan = self._plan(noise=noise)
            self.assertGreater(len(plan), 4)
            self.assertEqual(plan[0].start, 0)
            self.assertAlmostEqual(plan[-1].end, chunks.wav_seconds(self.wav), places=2)
            self.assertTrue(all(a.end == b.start for a, b in zip(plan, plan[1:])))
            self.assertTrue(all(self._cuts_between_words(said, plan)), noise)
            self.assertTrue(all(c.lead == c.tail == 0 for c in plan), noise)
            self.assertTrue(all(c.end - c.start <= 40 for c in plan[:-1]))

    def test_overlaps_where_nobody_pauses(self):
        _, plan = self._plan(gap=0.05, sentence=0)
        self.assertTrue(all(c.tail == chunks.OVERLAP_SECONDS for c in plan[:-1]))
        self.assertTrue(all(c.lead == chunks.OVERLAP_SECONDS for c in plan[1:]))

    def test_short_and_silent_recordings(self):
        make_recording(self.wav, 0)
        self.assertEqual(len(chunks.plan_chunks(self.wav)), 1)
        make_recording(self.wav, 1, silence={0: 100}, noise=0)
        self.assertTrue(all(c.lead == 0 for c in chunks.plan_chunks(self.wav, chunk_seconds=20)))


class JoinTests(unittest.TestCase):
    def test_same_words_with_other_times(self):
        left = [Piece(90, 99, "ועכשיו נדבר על"), Piece(99, 103.9, "הסינון בכליה ועל הספיגה החוז")]
        right = [Piece(96, 100.5, "ליו הסינון בכליה ועל"), Piece(100.5, 108, "הספיגה החוזרת בצינורית")]
        out = chunks.merge([Chunk(0, 100, 0, 4), Chunk(100, 200, 4, 0)], [left, right])
        self.assertEqual(" ".join(p.text for p in out), "ועכשיו נדבר על הסינון בכליה ועל הספיגה החוזרת בצינורית")
        self.assertTrue(all(a.end <= b.start and a.start <= a.end for a, b in zip(out, out[1:])))

    def test_nothing_in_common_goes_by_time(self):
        out = chunks.merge([Chunk(0, 100, 0, 4), Chunk(100, 200, 4, 0)], [[Piece(98, 102, "א ב ג ד")], [Piece(98, 102, "ה ו ז ח")]])
        self.assertEqual(" ".join(p.text for p in out), "א ב ז ח")

    def test_an_empty_side(self):
        plan = [Chunk(0, 100, 0, 4), Chunk(100, 200, 4, 0)]
        self.assertEqual(chunks.merge(plan, [[], [Piece(101, 102, "א")]]), [Piece(101, 102, "א")])
        self.assertEqual(chunks.merge(plan, [[Piece(90, 91, "א")], []]), [Piece(90, 91, "א")])


class WrongTimesTests(unittest.TestCase):
    def test_times_are_repaired(self):
        seg = lambda start, end, text: type("S", (), {"start": start, "end": end, "text": text})()  # noqa: E731
        raw = [seg(0, 5, "א"), seg(4, 2, "ב"), seg(1, 7, "ג"), seg(float("nan"), 900, "ד"), seg(8, 9, " ")]
        out = chunks.absolute_pieces(raw, Chunk(100, 110))
        self.assertEqual([p.text for p in out], ["א", "ב", "ג", "ד"])
        for piece in out:
            self.assertTrue(100 <= piece.start <= piece.end <= 110, piece)
        self.assertEqual([p.start for p in out], sorted(p.start for p in out))


class InventedTests(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(1)
        self.samples = rng.normal(0, 0.001, 60 * chunks.RATE).astype(np.float32)
        self.samples[10 * chunks.RATE : 40 * chunks.RATE] *= 100  # speech
        self.samples[40 * chunks.RATE : 45 * chunks.RATE] *= 8  # a question from the back of the hall

    def _clean(self, *pieces, **more):
        return [p.text for p in chunks.remove_invented([Piece(*p) for p in pieces], samples=self.samples, base=0, **more)]

    def test_silence_and_credits(self):
        self.assertEqual(self._clean((2, 5, "תודה רבה."), (12, 14, "כתוביות על ידי הצופים"), (20, 22, "תודה על הצפייה!"), (50, 55, "אז בעצם")), [])

    def test_real_speech_stays(self):
        real = [
            (12, 14, "התרגום מתבצע על ידי הריבוזום"), (14, 16, "תרגום על ידי ריבוזומים"), (16, 18, "Transcription by RNA polymerase"),
            (18, 20, "please subscribe to the MQTT topic"), (38, 39, "תודה רבה"), (41, 43, "זה יהיה במבחן?"),
        ]
        self.assertEqual(self._clean(*real), [text for *_, text in real])

    def test_doubtful_pieces(self):
        self.assertEqual(self._clean((12, 14, "תודה רבה"), (14, 16, "פיזיולוגיה, כליה"), (16, 18, "הכליה"), hints="פיזיולוגיה, כליה, דם", doubtful=[True, True, True]), ["הכליה"])

    def test_loops(self):
        self.assertEqual(self._clean(*[(12 + n, 13 + n, "אז בעצם ככה") for n in range(9)], (30, 31, "הלאה")), ["אז בעצם ככה", "אז בעצם ככה", "הלאה"])
        self.assertEqual(self._clean((12, 20, "ואז " + "נלך לשם " * 30 + "וזהו")), ["ואז נלך לשם וזהו"])
        self.assertEqual(self._clean((12, 20, "מאוד מאוד מאוד חשוב")), ["מאוד מאוד מאוד חשוב"])


if __name__ == "__main__":
    unittest.main()
