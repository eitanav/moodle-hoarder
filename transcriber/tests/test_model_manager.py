import importlib.machinery
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber.model_manager import download_model, model_repo


class ModelManagerTests(unittest.TestCase):
    def test_model_repo_maps_recommended_names(self):
        self.assertEqual(model_repo("small"), "Systran/faster-whisper-small")
        self.assertEqual(model_repo("large-v3-turbo"), "deepdml/faster-whisper-large-v3-turbo-ct2")

    def test_model_repo_allows_custom_repo_id(self):
        self.assertEqual(model_repo("owner/model"), "owner/model")


    def _download(self, snapshot_download):
        """Run download_model() with stand-ins, so no network and no packages are needed."""

        class FakeTqdm:
            def __init__(self, total=0, unit="it"):
                self.total, self.unit, self.n = total, unit, 0

            def update(self, n=1):
                self.n += n

        def module(name, **attributes):
            fake = types.ModuleType(name)
            fake.__spec__ = importlib.machinery.ModuleSpec(name, None)
            vars(fake).update(attributes)
            return fake

        messages = []
        modules = {
            "huggingface_hub": module("huggingface_hub", snapshot_download=snapshot_download),
            "tqdm": module("tqdm"),
            "tqdm.auto": module("tqdm.auto", tqdm=FakeTqdm),
        }
        with mock.patch.dict(sys.modules, modules):
            return download_model("small", progress=messages.append), messages

    def test_download_progress_units(self):
        def snapshot_download(repo_id, tqdm_class=None, local_files_only=False, **_):
            if local_files_only:
                raise FileNotFoundError("not in the cache")
            tqdm_class(total=4).update(1)
            tqdm_class(total=2_000_000, unit="B").update(1_000_000)
            return "/cache/model"

        path, messages = self._download(snapshot_download)
        self.assertEqual(path, Path("/cache/model"))
        self.assertIn("Model download progress: 1/4 files (25.0%).", messages)
        self.assertIn("Model download progress: 1/2 MB (50.0%).", messages)

    def test_nothing_goes_online_when_the_model_is_here(self):
        import tempfile

        with tempfile.TemporaryDirectory() as folder:
            asked = []

            def snapshot_download(repo_id, local_files_only=False, **_):
                asked.append(local_files_only)
                return folder

            for name in ("config.json", "vocabulary.json"):
                (Path(folder) / name).touch()
            self._download(snapshot_download)
            self.assertEqual(asked, [True, False], "model.bin is missing, so it is not complete")
            (Path(folder) / "model.bin").touch()
            asked.clear()
            self.assertEqual(self._download(snapshot_download)[0], Path(folder))
            self.assertEqual(asked, [True])

    def test_download_errors(self):
        class Cancel(Exception):
            pass

        def failing_with(error):
            def snapshot_download(repo_id, **_):
                raise error

            return snapshot_download

        httpx_error = type("ReadTimeout", (Exception,), {"__module__": "httpx"})
        for error in (FileNotFoundError("cannot find the snapshot folder"), httpx_error("timed out")):
            with self.assertRaises(RuntimeError) as caught:
                self._download(failing_with(error))
            self.assertIn("חיבור לאינטרנט", str(caught.exception))
            self.assertIn(str(error), str(caught.exception))
        with self.assertRaises(Cancel):
            self._download(failing_with(Cancel()))


if __name__ == "__main__":
    unittest.main()
