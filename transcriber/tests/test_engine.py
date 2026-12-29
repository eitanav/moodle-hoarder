import importlib.machinery
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber import cli, engine


def _module(name, **attributes):
    fake = types.ModuleType(name)
    fake.__spec__ = importlib.machinery.ModuleSpec(name, None)
    vars(fake).update(attributes)
    return fake


class ComputeTypeTests(unittest.TestCase):
    def _resolve(self, device, *, gpus, supported=()):
        fake = _module(
            "ctranslate2",
            get_cuda_device_count=lambda: gpus,
            get_supported_compute_types=lambda device: set(supported),
        )
        with mock.patch.dict(sys.modules, {"ctranslate2": fake}):
            return engine._resolve_compute_type(device, "auto")

    def test_auto_without_gpu_uses_int8(self):
        # float16 here made every transcription fail on a computer without NVIDIA.
        self.assertEqual(self._resolve("auto", gpus=0), "int8")
        self.assertEqual(self._resolve("cpu", gpus=0), "int8")

    def test_auto_with_gpu(self):
        self.assertEqual(self._resolve("auto", gpus=1, supported=["int8", "float16", "float32"]), "float16")
        self.assertEqual(self._resolve("cuda", gpus=1, supported=["int8", "float16", "float32"]), "float16")
        # Older cards have no efficient float16.
        self.assertEqual(self._resolve("auto", gpus=1, supported=["int8", "int8_float32", "float32"]), "int8")

    def test_explicit_choice_is_kept(self):
        self.assertEqual(engine._resolve_compute_type("auto", "float32"), "float32")


class ErrorTextTests(unittest.TestCase):
    def test_known_errors_get_a_hint(self):
        for message, expected in (
            ("Requested float16 compute type, but the target device or backend do not support efficient float16 computation.", "Compute=auto"),
            ("CUDA failed with error out of memory", "int8_float16"),
            ("CUDA failed with error CUDA driver version is insufficient for CUDA runtime version", "Device=cpu"),
            ("Library cublas64_12.dll is not found or cannot be loaded", "nvidia-cublas-cu12"),
        ):
            translated = engine._explain_model_error(RuntimeError(message))
            self.assertIn(expected, str(translated))
            self.assertIn(message, str(translated))

    def test_unknown_errors_pass_through(self):
        self.assertIsNone(engine._explain_model_error(ValueError("something else")))


class TranscribeFileTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.source = self.tmp / "הרצאה 1.2.mp4"
        self.source.write_bytes(b"fake")
        segment = types.SimpleNamespace(start=0.0, end=2.0, text=" שלום ")
        info = types.SimpleNamespace(duration=2.0, language="he")

        class FakeModel:
            def __init__(self, *args, **kwargs):
                pass

            def transcribe(self, *args, **kwargs):
                return iter([segment]), info

        for patcher in (
            mock.patch.dict(sys.modules, {"faster_whisper": _module("faster_whisper", WhisperModel=FakeModel)}),
            mock.patch.object(engine, "download_model", return_value=Path("model")),
            mock.patch.object(engine, "log_cuda_diagnostics"),
            mock.patch.object(engine, "_prime_pyav_audio_namespace"),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_full_run_with_a_fake_model(self):
        paths = engine.transcribe_file(
            input_path=self.source, output_dir=self.tmp / "out", device="cpu", preprocess_audio=False
        )
        self.assertEqual(paths["txt"].name, "הרצאה 1.2.txt")
        self.assertIn("שלום", paths["txt"].read_text(encoding="utf-8"))
        self.assertEqual(sorted(p.name for p in (self.tmp / "out").iterdir()), sorted(p.name for p in paths.values()))

    def test_unusable_output_folder_fails_before_the_work_starts(self):
        blocker = self.tmp / "file"
        blocker.write_bytes(b"")
        with mock.patch.object(engine, "prepare_audio_for_transcription") as prepare:
            with self.assertRaises(RuntimeError) as caught:
                engine.transcribe_file(input_path=self.source, output_dir=blocker / "out")
        self.assertIn("תיקיית הפלט", str(caught.exception))
        prepare.assert_not_called()

    def test_cli_prints_a_message_instead_of_a_traceback(self):
        import contextlib
        import io

        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(cli.main([str(self.tmp / "missing.mp4")]), 1)
        self.assertIn("missing.mp4", err.getvalue())
        self.assertNotIn("Traceback", err.getvalue())

    def test_cli_survives_text_outside_the_console_encoding(self):
        import io

        out = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
        with mock.patch.object(sys, "stdout", out):
            code = cli.main([str(self.source), "--out", str(self.tmp / "out"), "--device", "cpu", "--no-preprocess-audio"])
        self.assertEqual(code, 0)


if __name__ == "__main__":
    unittest.main()
