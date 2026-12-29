import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber.formatters import (
    TranscriptSegment,
    format_plain_text,
    format_srt,
    format_timestamp,
    format_vtt,
    write_outputs,
)


class FormatterTests(unittest.TestCase):
    def test_format_timestamp_srt_and_vtt(self):
        self.assertEqual(format_timestamp(3661.234), "01:01:01,234")
        self.assertEqual(format_timestamp(3661.234, vtt=True), "01:01:01.234")

    def test_text_and_subtitle_exports(self):
        segments = [TranscriptSegment(1.0, 2.5, "שלום עולם"), TranscriptSegment(3.0, 4.0, "בדיקה")]
        self.assertIn("[00:00:01.000 → 00:00:02.500] שלום עולם", format_plain_text(segments))
        self.assertIn("1\n00:00:01,000 --> 00:00:02,500\nשלום עולם", format_srt(segments))
        self.assertTrue(format_vtt(segments).startswith("WEBVTT\n\n00:00:01.000 --> 00:00:02.500"))

    def test_write_outputs(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "lecture.mp4"
            source.write_bytes(b"fake")
            paths = write_outputs(
                audio_path=source,
                output_dir=tmp_path / "out",
                model_name="large-v3-turbo",
                language="he",
                duration=12.0,
                segments=[{"start": 0, "end": 1.25, "text": "טקסט"}],
            )
            self.assertEqual(set(paths), {"txt", "srt", "vtt", "json"})
            self.assertEqual(paths["json"].read_text(encoding="utf-8").count("moodle-hoarder-transcript-v1"), 1)
            self.assertIn("טקסט", paths["txt"].read_text(encoding="utf-8"))

    def test_write_outputs_formats_subset(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "lecture.mp4"
            source.write_bytes(b"fake")
            out_dir = tmp_path / "out"
            paths = write_outputs(
                audio_path=source,
                output_dir=out_dir,
                model_name="base",
                language="he",
                segments=[{"start": 0, "end": 1.0, "text": "א"}],
                formats=["txt", "srt"],
            )
            self.assertEqual(set(paths), {"txt", "srt"})
            self.assertTrue((out_dir / "lecture.txt").exists())
            self.assertFalse((out_dir / "lecture.vtt").exists())
            self.assertFalse((out_dir / "lecture.json").exists())

    def test_write_outputs_invalid_formats_default_to_all(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "lecture.mp4"
            source.write_bytes(b"fake")
            paths = write_outputs(
                audio_path=source,
                output_dir=tmp_path / "out",
                model_name="base",
                language="he",
                segments=[{"start": 0, "end": 1.0, "text": "א"}],
                formats=["bogus"],
            )
            self.assertEqual(set(paths), {"txt", "srt", "vtt", "json"})


    def test_timestamp_rollover(self):
        # Rounding must carry into seconds, minutes and hours.
        self.assertEqual(format_timestamp(59.9996), "00:01:00,000")
        self.assertEqual(format_timestamp(3599.9996), "01:00:00,000")
        self.assertEqual(format_timestamp(10 * 3600 + 5), "10:00:05,000")
        self.assertEqual(format_timestamp(100 * 3600, vtt=True), "100:00:00.000")
        self.assertEqual(format_timestamp(-1), "00:00:00,000")

    def test_subtitles_skip_empty_segments_and_blank_lines(self):
        segments = [
            TranscriptSegment(0, 1, "א"),
            TranscriptSegment(1, 2, "  "),
            TranscriptSegment(2, 3, "ב\n\nג"),
        ]
        self.assertEqual(
            format_srt(segments),
            "1\n00:00:00,000 --> 00:00:01,000\nא\n\n2\n00:00:02,000 --> 00:00:03,000\nב\nג\n",
        )
        self.assertEqual(format_vtt(segments).count("-->"), 2)
        self.assertIn("ב\nג\n", format_vtt(segments))

    def test_vtt_escapes_markup(self):
        text = format_vtt([TranscriptSegment(0, 1, "a < b & c --> d")])
        self.assertIn("a &lt; b &amp; c --&gt; d", text)

    def _write(self, tmp, name, **kwargs):
        return write_outputs(
            audio_path=Path(tmp) / name,
            output_dir=Path(tmp) / "out",
            model_name="base",
            language="he",
            segments=[{"start": 0, "end": 1.0, "text": "שלום"}],
            **kwargs,
        )

    def test_dots_in_the_recording_name_are_kept(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            first = self._write(tmp, "הרצאה 12.3.2026.mp4")
            second = self._write(tmp, "הרצאה 12.4.2026.mp4")
            self.assertEqual(first["srt"].name, "הרצאה 12.3.2026.srt")
            self.assertEqual(second["srt"].name, "הרצאה 12.4.2026.srt")
            self.assertEqual(len(list((Path(tmp) / "out").iterdir())), 8)

    def test_files_are_utf8_without_bom(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            for path in self._write(tmp, "a.mp4").values():
                data = path.read_bytes()
                self.assertFalse(data.startswith(b"\xef\xbb\xbf"))
                self.assertIn("שלום", data.decode("utf-8"))
                self.assertNotIn(b"\r\r\n", data)

    def test_locked_output_file_falls_back_to_a_new_name(self):
        import tempfile
        from unittest import mock

        real_write = Path.write_text

        def locked(self, *args, **kwargs):
            if self.name == "a.txt":
                raise PermissionError(13, "used by another process")
            return real_write(self, *args, **kwargs)

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(Path, "write_text", locked):
            paths = self._write(tmp, "a.mp4", formats=["txt", "srt"])
            self.assertRegex(paths["txt"].name, r"^a \(\d{8}-\d{6}\)\.txt$")
            self.assertTrue(paths["txt"].is_file())
            self.assertEqual(paths["srt"].name, "a.srt")


if __name__ == "__main__":
    unittest.main()
