import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber import audio
from mh_transcriber.audio import parse_ffmpeg_duration, parse_ffmpeg_progress_time


class AudioParsingTests(unittest.TestCase):
    def test_parse_ffmpeg_duration(self):
        self.assertEqual(
            parse_ffmpeg_duration("  Duration: 01:02:03.45, start: 0.000000, bitrate: 128 kb/s"),
            3723.45,
        )

    def test_parse_ffmpeg_progress_time(self):
        self.assertEqual(
            parse_ffmpeg_progress_time("size=1234kB time=00:10:05.50 bitrate=128.0kbits/s speed=24x"),
            605.5,
        )

    def test_parse_missing_values(self):
        self.assertIsNone(parse_ffmpeg_duration("hello"))
        self.assertIsNone(parse_ffmpeg_progress_time("hello"))



class PrepareAudioTests(unittest.TestCase):
    """Run the real process handling with a small Python script in place of ffmpeg."""

    def _prepare(self, script, progress=None):
        real_popen = subprocess.Popen

        def fake_popen(command, **kwargs):
            self.command, self.kwargs = command, kwargs
            self.process = real_popen([sys.executable, "-c", script, command[-1]], **kwargs)
            return self.process

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(
            audio, "_resolve_ffmpeg_executable", return_value="ffmpeg"
        ), mock.patch.object(audio.subprocess, "Popen", fake_popen):
            path = audio.prepare_audio_for_transcription(
                input_path=Path("x" * 250 + ".mp4"), work_dir=Path(tmp), progress=progress
            )
            return path.name, path.read_bytes()

    def test_success_with_a_very_long_source_name(self):
        name, data = self._prepare("import sys; open(sys.argv[1], 'wb').write(b'wav')")
        self.assertEqual(data, b"wav")
        self.assertLess(len(name), 40)
        self.assertIn("-nostdin", self.command)
        self.assertEqual(self.kwargs["stdin"], subprocess.DEVNULL)

    def test_cancel_stops_ffmpeg(self):
        class Cancel(Exception):
            pass

        def progress(message):
            if "Prepared audio" in message:
                raise Cancel

        script = (
            "import sys, time; f = open(sys.argv[1], 'wb');"
            "print('Duration: 01:00:00.00, start', file=sys.stderr);"
            "print('time=00:00:30.00', file=sys.stderr, flush=True); time.sleep(60)"
        )
        with self.assertRaises(Cancel):
            self._prepare(script, progress)
        self.assertIsNotNone(self.process.poll(), "ffmpeg is still running after the cancel")

    def test_failure_explains_the_reason(self):
        script = "import sys; print('Output file does not contain any stream', file=sys.stderr); sys.exit(1)"
        with self.assertRaises(RuntimeError) as caught:
            self._prepare(script)
        self.assertIn("אין פס קול", str(caught.exception))
        self.assertIn("exit code 1", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
