"""What is already transcribed, on disk after every chunk.

One JSON object per line, only ever appended to: a line that was cut off by a
crash is ignored, and everything before it still counts.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import threading
import time
from pathlib import Path
from typing import Any

FORMAT = 1
KEEP_DAYS = 30


def data_dir() -> Path:
    return Path.home() / ".moodle-hoarder-transcriber"


def fingerprint(path: Path) -> str:
    """Recognizes the same recording under any name, without reading gigabytes."""

    size = path.stat().st_size
    digest = hashlib.sha256(str(size).encode())
    with path.open("rb") as handle:
        for n in range(17):
            handle.seek(max(0, size - 65536) * n // 16)
            digest.update(handle.read(65536))
    return digest.hexdigest()


class Checkpoint:
    """The progress of one recording with one set of settings."""

    def __init__(self, root: Path, source: Path, settings: dict[str, Any]) -> None:
        # The key covers everything that changes the text, so chunks of another
        # model or file can never be mixed in.
        self.about = {"format": FORMAT, "file": fingerprint(source), **settings}
        key = hashlib.sha256(json.dumps(self.about, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]
        self.dir = root / key
        self.path = self.dir / "progress.jsonl"
        self.audio = self.dir / "audio.16k.wav"
        self.plan: list[dict[str, float]] | None = None
        self.language = ""
        self.done: dict[int, list[dict[str, Any]]] = {}
        # Attempts that ended without a word: the process was killed or crashed.
        self.deaths: list[dict[str, Any]] = []
        self._lock = threading.Lock()
        self._load()

    def _load(self) -> None:
        try:
            lines = self.path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        records = []
        for line in lines:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if isinstance(record, dict):
                records.append(record)
        if not records or records[0].get("about") != self.about:
            self.path.unlink(missing_ok=True)  # damaged from the first line on
            return
        trying = None
        for record in records[1:]:
            if "plan" in record:
                self.plan = record["plan"]
            elif "try" in record:
                if trying:
                    self.deaths.append(trying)
                trying = record["try"]
            elif "chunk" in record:
                self.done[int(record["chunk"])] = record["pieces"]
                self.language = record.get("language") or self.language
                trying = None
            elif "end" in record:  # "stopped", "failed" or "fallback"
                trying = None
                if record["end"] == "failed":
                    self.deaths = []
        if trying:
            self.deaths.append(trying)

    def _write(self, record: dict[str, Any]) -> None:
        with self._lock:
            fresh = not self.path.exists() or not self.path.stat().st_size
            if fresh:
                self.dir.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as handle:
                if fresh:
                    handle.write(json.dumps({"about": self.about}, ensure_ascii=False) + "\n")
                elif not self._ends_with_newline():
                    handle.write("\n")
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
                handle.flush()
                os.fsync(handle.fileno())

    def _ends_with_newline(self) -> bool:
        with self.path.open("rb") as handle:
            handle.seek(-1, os.SEEK_END)
            return handle.read(1) == b"\n"

    def save_plan(self, plan: list[dict[str, float]]) -> None:
        self.plan = plan
        self._write({"plan": plan})

    def trying(self, **what: Any) -> None:
        self._write({"try": what})

    def save_chunk(self, index: int, pieces: list[dict[str, Any]], language: str) -> None:
        self.done[index] = pieces
        self.language = language
        self._write({"chunk": index, "language": language, "pieces": pieces})

    def ended(self, how: str) -> None:
        """Say that this attempt ends in an orderly way, not in a crash."""

        if self.path.exists():
            self._write({"end": how})

    def drop_audio(self) -> None:
        self.audio.unlink(missing_ok=True)

    def remove(self) -> None:
        shutil.rmtree(self.dir, ignore_errors=True)


def remove_old(root: Path, *, days: float = KEEP_DAYS) -> None:
    """Forget unfinished work nobody came back to, and audio left by a crash."""

    now = time.time()
    try:
        for folder in root.iterdir():
            newest = max((p.stat().st_mtime for p in (folder, *folder.iterdir())), default=0)
            if now - newest > days * 86400:
                shutil.rmtree(folder, ignore_errors=True)
            elif now - newest > 86400:
                for audio in folder.glob("audio*"):
                    audio.unlink(missing_ok=True)
    except OSError:
        pass  # best effort
