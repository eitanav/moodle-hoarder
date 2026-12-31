import importlib.machinery
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]

from mh_transcriber import checkpoint, cli, engine, model_manager
from mh_transcriber.chunks import plan_chunks
from speech import make_recording


def _module(name, **attributes):
    fake = types.ModuleType(name)
    fake.__spec__ = importlib.machinery.ModuleSpec(name, None)
    vars(fake).update(attributes)
    return fake


class RungTests(unittest.TestCase):
    def _rungs(self, device, compute="auto", *, gpus=1, supported=("int8", "int8_float16", "float16", "float32")):
        fake = _module(
            "ctranslate2",
            get_cuda_device_count=lambda: gpus,
            get_supported_compute_types=lambda device: set(supported),
        )
        with mock.patch.dict(sys.modules, {"ctranslate2": fake}):
            return [str(r) for r in engine.plan_rungs(device, compute, 5)]

    def test_without_a_card(self):
        # float16 here made every transcription fail on a computer without NVIDIA.
        self.assertEqual(self._rungs("auto", gpus=0), ["cpu/int8"])
        self.assertEqual(self._rungs("cpu"), ["cpu/int8"])
        self.assertEqual(self._rungs("cpu", "float32"), ["cpu/float32", "cpu/int8"])
        # Asked for by name: tried, so that the reason is shown.
        self.assertEqual(self._rungs("cuda", gpus=0)[0], "cuda/float16")

    def test_with_a_card(self):
        full = ["cuda/float16", "cuda/int8_float16", "cuda/int8", "cuda/int8, beam 1", "cpu/int8"]
        self.assertEqual(self._rungs("auto"), full)
        self.assertEqual(self._rungs("cuda"), full)
        # Older cards have no efficient float16.
        self.assertEqual(self._rungs("auto", supported=["int8", "float32"]), ["cuda/int8", "cuda/int8, beam 1", "cpu/int8"])

    def test_explicit_choice_comes_first(self):
        self.assertEqual(self._rungs("auto", "float32")[:2], ["cuda/float32", "cuda/float16"])
        self.assertEqual(self._rungs("auto", "int8_float16")[:2], ["cuda/int8_float16", "cuda/int8"])


class ErrorTextTests(unittest.TestCase):
    def test_known_errors_get_a_hint(self):
        for message, expected in (
            ("Requested float16 compute type, but the target device or backend do not support efficient float16 computation.", "סוג חישוב אוטומטי"),
            ("CUDA failed with error out of memory", "int8_float16"),
            ("CUDA failed with error CUDA driver version is insufficient for CUDA runtime version", "חישוב במעבד"),
            ("Library cublas64_12.dll is not found or cannot be loaded", "nvidia-cublas-cu12"),
        ):
            translated = engine._explain_model_error(RuntimeError(message))
            self.assertIn(expected, str(translated))
            self.assertIn(message, str(translated))

    def test_unknown_errors_pass_through(self):
        self.assertIsNone(engine._explain_model_error(ValueError("something else")))


class TranscribeFileTests(unittest.TestCase):
    """The whole way, with a model that hears tones. See fake/faster_whisper."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.source = self.tmp / "הרצאה 1.2.wav"
        self.events, self.lines = [], []
        for patcher in (
            mock.patch.object(sys, "path", [str(HERE / "fake"), *sys.path]),
            mock.patch.dict(os.environ, {"MH_FAKE": "{}"}),
            mock.patch.object(engine, "log_cuda_diagnostics"),
            mock.patch.object(engine, "_prime_pyav_audio_namespace"),
            mock.patch.object(engine, "plan_chunks", lambda path: plan_chunks(path, chunk_seconds=30)),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        for name in ("faster_whisper", "ctranslate2", "huggingface_hub"):
            saved = sys.modules.pop(name, None)
            self.addCleanup(lambda name=name, saved=saved: sys.modules.__setitem__(name, saved) if saved else sys.modules.pop(name, None))

    def _run(self, on_event=None, **more):
        def event(e):
            self.events.append(e)
            if on_event:
                on_event(e)

        return engine.transcribe_file(
            input_path=self.source, output_dir=self.tmp / "out", work_root=self.tmp / "work", progress=self.lines.append, on_event=event, **more
        )

    def _fake(self, **how):
        os.environ["MH_FAKE"] = json.dumps(how)

    def _check(self, said, result, *, tolerance=0.3):
        """Every word once, in order, and its segment where it was said."""

        words = [w for p in result.pieces for w in p.text.split()]
        self.assertEqual(words, [w for w, *_ in said])
        when = {w: (a, b) for w, a, b in said}
        for piece in result.pieces:
            first, last = piece.text.split()[0], piece.text.split()[-1]
            self.assertLess(abs(piece.start - when[first][0]), tolerance, piece)
            self.assertLess(abs(piece.end - when[last][1]), tolerance, piece)
        self.assertTrue(all(a.end <= b.start for a, b in zip(result.pieces, result.pieces[1:])))

    def notices(self):
        return [e["notice"] for e in self.events if "notice" in e]

    def test_long_recording_with_pauses(self):
        said = make_recording(self.source, 600)
        result = self._run()
        self._check(said, result)
        self.assertEqual(result.using, "cpu/int8")
        self.assertEqual(result.model, "ivrit-turbo")
        self.assertEqual(result.paths["txt"].name, "הרצאה 1.2.txt")
        self.assertIn("מילה599", result.paths["srt"].read_text(encoding="utf-8"))
        self.assertEqual(list((self.tmp / "work").iterdir()), [])
        done = [e["done"] for e in self.events if e.get("phase") == "run"]
        self.assertEqual(done, sorted(done))

    def test_speech_without_a_single_pause(self):
        said = make_recording(self.source, 600, gap=0.05, sentence=0)
        result = self._run()
        self.assertGreater(len(result.pieces), 60)
        self._check(said, result, tolerance=0.9)

        # Some converted models cannot give times of words.
        self._fake(no_words=True)
        self._check(said, self._run(), tolerance=1.5)

    def test_invented_lines_and_late_times(self):
        self._fake(invent=True, late=True)
        said = make_recording(self.source, 200, silence={0: 6, 100: 45})
        self._check(said, self._run(), tolerance=1.1)

    def test_stop_and_continue_without_doing_a_chunk_twice(self):
        said = make_recording(self.source, 400)

        def stop(event):
            if event.get("phase") == "run" and event["done"] > 70:
                raise engine.Stopped()

        with self.assertRaises(engine.Stopped):
            self._run(stop)
        saved = next((self.tmp / "work").iterdir())
        self.assertEqual([p.name for p in saved.iterdir()], ["progress.jsonl"])
        # A crash in the middle of a write leaves half a line behind.
        with (saved / "progress.jsonl").open("a", encoding="utf-8") as handle:
            handle.write('{"chunk": 2, "pieces": [{"sta')
        self.events.clear()
        self.source = self.source.rename(self.tmp / "same recording, other name.wav")
        result = self._run()
        self._check(said, result)
        self.assertEqual([e["resumed"] for e in self.events if "resumed" in e], [2])
        self.assertGreater(min(e["done"] for e in self.events if e.get("phase") == "run"), 50)

    def test_chunks_of_other_settings_or_files_are_not_used(self):
        make_recording(self.source, 300)

        def stop(event):
            if event.get("phase") == "run" and event["done"] > 40:
                raise engine.Stopped()

        with self.assertRaises(engine.Stopped):
            self._run(stop)
        self.events.clear()
        self._run(model_name="small")
        said = make_recording(self.source, 300, seed=2)
        self._check(said, self._run())
        self.assertEqual([e for e in self.events if "resumed" in e], [])

    def test_card_runs_out_of_memory_in_the_middle(self):
        said = make_recording(self.source, 400)
        self._fake(gpus=1, oom=20, on=["cuda"], spare=["int8_float16"])
        result = self._run()
        self._check(said, result)
        self.assertEqual((self.notices(), result.using), (["memory"], "cuda/int8_float16"))

    def test_card_too_small_for_everything_goes_to_the_processor(self):
        said = make_recording(self.source, 300)
        self._fake(gpus=1, oom=5)
        result = self._run()
        self._check(said, result)
        self.assertEqual((self.notices(), result.using), (["memory", "memory", "memory", "cpu-memory"], "cpu/int8"))

    def test_driver_missing_goes_straight_to_the_processor(self):
        said = make_recording(self.source, 60)
        self._fake(gpus=1, load_error="Library cublas64_12.dll is not found or cannot be loaded")
        result = self._run()
        self._check(said, result)
        self.assertEqual(self.notices(), ["cpu-card"])
        self.assertIn("cublas64_12", " ".join(self.lines))

    def test_failure_on_the_processor_is_explained_and_keeps_the_work(self):
        said = make_recording(self.source, 200)
        marker = self.tmp / "marker"
        self._fake(oom=20, on=["cpu"], marker=str(marker))
        with self.assertRaises(RuntimeError) as caught:
            self._run()
        self.assertIn("זיכרון", str(caught.exception))
        self._check(said, self._run())

    def test_process_that_dies(self):
        """What a broken CUDA library does: the process is gone, nothing is raised."""

        said = make_recording(self.source, 300)
        environment = dict(os.environ, PYTHONPATH=os.pathsep.join([str(HERE / "fake"), str(HERE.parent)]), HOME=str(self.tmp), USERPROFILE=str(self.tmp))
        environment["MH_FAKE"] = json.dumps({"gpus": 1, "die": 20, "spare": ["int8"]})
        code = (
            "import sys; from mh_transcriber import engine, chunks; engine.plan_chunks = lambda p: chunks.plan_chunks(p, chunk_seconds=30);"
            "engine.log_cuda_diagnostics = engine._prime_pyav_audio_namespace = lambda *a: None;"
            "from pathlib import Path; engine.transcribe_file(input_path=Path(sys.argv[1]), output_dir=Path(sys.argv[2]), work_root=Path(sys.argv[3]))"
        )
        run = lambda: subprocess.run([sys.executable, "-c", code, str(self.source), str(self.tmp / "out"), str(self.tmp / "work")], env=environment).returncode  # noqa: E731
        self.assertEqual([run(), run()], [139, 139])  # float16, then int8_float16
        os.environ["MH_FAKE"] = environment["MH_FAKE"]
        result = self._run()
        self._check(said, result)
        self.assertEqual((self.notices(), result.using), (["died"], "cuda/int8"))

    def test_dying_again_and_again_on_the_processor_ends_with_words(self):
        make_recording(self.source, 60)
        saved = checkpoint.Checkpoint(self.tmp / "work", self.source, {"model": "ivrit-turbo", "language": "he", "beam": 5, "hint": ""})
        for _ in range(3):
            saved.trying(chunk=0, rung="cpu/int8")
        with self.assertRaises(RuntimeError) as caught:
            self._run()
        self.assertIn("שלוש פעמים", str(caught.exception))
        self._run()  # and trying again by hand is possible

    def test_no_room_on_the_disk(self):
        make_recording(self.source, 60)
        usage = types.SimpleNamespace(free=10_000_000, total=0, used=0)
        with mock.patch.object(engine.shutil, "disk_usage", return_value=usage):
            with self.assertRaises(RuntimeError) as caught:
                self._run()
        self.assertIn("אין מספיק מקום פנוי בדיסק", str(caught.exception))

    def test_unusable_output_folder_fails_before_the_work_starts(self):
        make_recording(self.source, 5)
        blocker = self.tmp / "out"
        blocker.write_bytes(b"")
        with self.assertRaises(RuntimeError) as caught:
            self._run()
        self.assertIn("תיקיית הפלט", str(caught.exception))
        self.assertEqual(self.events, [])

    def test_cli(self):
        import contextlib
        import io

        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(cli.main([str(self.tmp / "missing.mp4")]), 1)
        self.assertIn("missing.mp4", err.getvalue())
        self.assertNotIn("Traceback", err.getvalue())
        # Hebrew in a console that cannot show it must not end the work.
        make_recording(self.source, 20)
        out = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
        with mock.patch.object(sys, "stdout", out), mock.patch.object(engine, "data_dir", return_value=self.tmp):
            self.assertEqual(cli.main([str(self.source), "--out", str(self.tmp / "out"), "--device", "cpu"]), 0)


class HintTests(unittest.TestCase):
    def test_hint_is_short_and_without_doubles(self):
        self.assertEqual(engine.make_hint(" פיזיולוגיה  א ", ["כליה", "כליה", "", "x" * 100, "נפרון"]), "פיזיולוגיה א, כליה, נפרון")
        self.assertLessEqual(len(engine.make_hint("קורס", [f"מונח{i}" for i in range(200)])), engine.MAX_HINT)

    def test_model_for_the_language_and_the_computer(self):
        with mock.patch.object(model_manager, "total_ram_gb", return_value=16):
            self.assertEqual(model_manager.choose_model("auto", language="he", gpu=False), "ivrit-turbo")
            self.assertEqual(model_manager.choose_model("auto", language="en", gpu=False), "large-v3-turbo")
            self.assertEqual(model_manager.choose_model("medium", language="he", gpu=False), "medium")
        with mock.patch.object(model_manager, "total_ram_gb", return_value=3.8):
            self.assertEqual(model_manager.choose_model("auto", language="he", gpu=False), "small")
            self.assertEqual(model_manager.choose_model("auto", language="he", gpu=True), "ivrit-turbo")


if __name__ == "__main__":
    unittest.main()
