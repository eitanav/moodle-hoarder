import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber import diagnostics
from mh_transcriber.diagnostics import format_nvidia_snapshot, parse_nvidia_smi_csv


class DiagnosticsTests(unittest.TestCase):
    def test_parse_nvidia_smi_csv(self):
        snapshots = parse_nvidia_smi_csv("NVIDIA GeForce RTX 3070 Laptop GPU, 8192, 2048, 37\n")

        self.assertEqual(len(snapshots), 1)
        self.assertEqual(snapshots[0].name, "NVIDIA GeForce RTX 3070 Laptop GPU")
        self.assertEqual(snapshots[0].memory_total_mb, 8192)
        self.assertEqual(snapshots[0].memory_used_mb, 2048)
        self.assertEqual(snapshots[0].memory_free_mb, 6144)
        self.assertEqual(snapshots[0].utilization_gpu_percent, 37)

    def test_format_nvidia_snapshot(self):
        snapshots = parse_nvidia_smi_csv("RTX 3070 Laptop, 8192, 4096, 12\n")

        self.assertEqual(
            format_nvidia_snapshot(snapshots),
            ["GPU 0: RTX 3070 Laptop, VRAM 4096MB/8192MB, free 4096MB, utilization 12%"],
        )


    def test_blocked_nvidia_smi_is_not_fatal(self):
        with mock.patch.object(diagnostics.subprocess, "run", side_effect=PermissionError(13, "denied")):
            self.assertEqual(diagnostics.get_nvidia_smi_snapshot(), [])

    def test_ctranslate2_that_fails_to_load_is_reported(self):
        # None in sys.modules makes "import ctranslate2" raise ImportError.
        with mock.patch.dict(sys.modules, {"ctranslate2": None}), mock.patch.object(
            diagnostics.importlib.util, "find_spec", return_value=object()
        ):
            self.assertIn("failed to load", diagnostics.collect_cuda_diagnostics()[0])


if __name__ == "__main__":
    unittest.main()
