"""Runs the transcription in a process of its own.

A broken CUDA library, or a computer that runs out of memory, ends the whole
process without an exception. The web server must live on, start another one,
and let it continue from the last saved chunk (see engine._after_deaths). It
also makes "cancel" immediate, and gives all the memory back afterwards.

One JSON object per line: jobs and {"stop": true} come in on stdin, everything
that happens goes out on stdout. The end of stdin means that the server is gone.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .engine import Models, Stopped, transcribe_file

STOP_SECONDS = 6.0


# --------------------------------------------------------------------------- #
# In the worker process
# --------------------------------------------------------------------------- #
def _serve() -> None:
    from .audio import stop_ffmpeg

    # Libraries print to stdout too, and that would break the protocol.
    out = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", newline="\n")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    writing = threading.Lock()

    def send(message: dict[str, Any]) -> None:
        with writing:
            out.write(json.dumps(message, ensure_ascii=False) + "\n")
            out.flush()

    jobs: queue.Queue[dict[str, Any] | None] = queue.Queue()
    stop = threading.Event()
    current: list[Any] = [None]

    def listen() -> None:
        for line in sys.stdin.buffer:
            message = json.loads(line)
            if "job" in message:
                stop.clear()
                jobs.put(message["job"])
                continue
            stop.set()
            # Noted here, because the main thread can be deep inside the model;
            # being killed later must not look like a crash of the card.
            if current[0]:
                current[0].ended("stopped")
        stop.set()
        jobs.put(None)
        if current[0]:
            current[0].ended("stopped")
            stop_ffmpeg()
            os._exit(0)

    threading.Thread(target=listen, daemon=True).start()

    def check() -> None:
        if stop.is_set():
            raise Stopped()

    def on_event(event: dict[str, Any]) -> None:
        check()
        send({"event": event})

    def on_log(line: str) -> None:
        check()
        send({"log": line})

    models = Models()
    while (job := jobs.get()) is not None:
        try:
            result = transcribe_file(
                **{**job, "input_path": Path(job["input_path"]), "output_dir": Path(job["output_dir"])},
                progress=on_log, on_event=on_event, models=models, checkpoint_ready=lambda saved: current.__setitem__(0, saved),
            )
            current[0] = None
            send({"done": {
                "paths": {kind: str(path) for kind, path in result.paths.items()}, "duration": result.duration, "language": result.language,
                "model": result.model, "segments": [{"start": p.start, "end": p.end, "text": p.text} for p in result.pieces],
            }})
        except Stopped:
            send({"stopped": True})
        except Exception as exc:  # noqa: BLE001 - the server shows it
            import traceback

            traceback.print_exc()
            send({"failed": str(exc) or type(exc).__name__})
        finally:
            current[0] = None


# --------------------------------------------------------------------------- #
# In the server
# --------------------------------------------------------------------------- #
class Worker:
    """The server's end. One thread calls run(); any thread may call stop()."""

    def __init__(self) -> None:
        self._process: subprocess.Popen | None = None
        self._stopping = threading.Event()

    def _start(self) -> subprocess.Popen:
        folder = str(Path(__file__).resolve().parents[1])
        environment = dict(os.environ, PYTHONPATH=os.pathsep.join(filter(None, [os.environ.get("PYTHONPATH"), folder])), PYTHONUTF8="1")
        return subprocess.Popen([sys.executable, "-m", "mh_transcriber.worker"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=environment)

    def ready(self) -> None:
        """Before each file: a stop from here on is meant for that one."""

        self._stopping.clear()

    def run(self, job: dict[str, Any], *, on_log: Callable[[str], None], on_event: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
        """Transcribe one file. Raises Stopped, or RuntimeError with words for the user."""

        early_ends = 0
        while True:
            if self._stopping.is_set():
                raise Stopped()
            if self._process is None or self._process.poll() is not None:
                self._process = self._start()
            process = self._process
            loaded = False
            self._send({"job": job})
            assert process.stdout is not None
            for line in process.stdout:
                message = json.loads(line)
                if "log" in message:
                    on_log(message["log"])
                elif "event" in message:
                    loaded = loaded or message["event"].get("phase") in ("load", "run")
                    on_event(message["event"])
                elif "done" in message:
                    return message["done"]
                elif "failed" in message:
                    raise RuntimeError(message["failed"])
                else:
                    raise Stopped()
            code = process.wait()
            self._process = None
            if self._stopping.is_set():
                raise Stopped()
            on_log(f"The transcription process ended by itself (code {code}). Starting it again; finished parts are kept.")
            # Ends inside the model are counted by the engine, which then uses
            # less memory or the processor. Before that, trying on is useless.
            early_ends += not loaded
            if early_ends >= 2:
                raise RuntimeError("תהליך התמלול נסגר מיד אחרי שהופעל. כדאי למחוק את התיקייה transcriber/.venv, להריץ את setup_windows.bat ולנסות שוב.")

    def stop(self) -> None:
        self._stopping.set()
        process = self._process
        if process is None:
            return
        self._send({"stop": True})
        # The model cannot be interrupted between two lines of text.
        killer = threading.Timer(STOP_SECONDS, lambda: self._stopping.is_set() and process.kill())
        killer.daemon = True
        killer.start()

    def _send(self, message: dict[str, Any]) -> None:
        try:
            self._process.stdin.write(json.dumps(message, ensure_ascii=False).encode() + b"\n")
            self._process.stdin.flush()
        except (OSError, AttributeError, ValueError):
            pass  # it just ended; run() notices

    def close(self) -> None:
        """End the process, and with it free the memory of the model."""

        process, self._process = self._process, None
        if process is None:
            return
        try:
            process.stdin.close()
            process.wait(timeout=STOP_SECONDS)
        except (OSError, subprocess.TimeoutExpired):
            process.kill()
        process.stdout.close()


if __name__ == "__main__":
    _serve()
