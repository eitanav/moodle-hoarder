"""Local web app for Moodle Hoarder Transcriber.

A small standard-library HTTP server that serves a browser UI (matching the
extension theme) and exposes a JSON API for:

* warehouses (מחסנים) — named collections of media files,
* drag-and-drop / uploaded files queued per warehouse,
* sequential transcription of a warehouse with live progress (SSE),
* a configurable output location and output formats,
* persistent settings (model / device / compute / language / theme).

The actual speech-to-text work is delegated to :func:`engine.transcribe_file`,
so no transcription dependency is needed just to run the server. Everything is
bound to localhost; recordings never leave the machine. Because any web page in
the user's browser can also send requests to localhost, every request must carry
our own Host and, when the browser sends one, our own Origin.
"""

from __future__ import annotations

import errno
import http.client
import json
import mimetypes
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
import webbrowser
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse, urlsplit

from .engine import DEFAULT_MODEL, RECOMMENDED_MODELS, transcribe_file
from .formatters import SUPPORTED_FORMATS

WEB_DIR = Path(__file__).resolve().parent / "web"
DATA_DIR = Path.home() / ".moodle-hoarder-transcriber"
WORKSPACES_DIR = DATA_DIR / "workspaces"
STATE_PATH = DATA_DIR / "state.json"
DEFAULT_OUTPUT_DIR = Path.home() / "MoodleHoarder" / "Transcripts"

DEVICES = ["auto", "cuda", "cpu"]
COMPUTE_TYPES = ["auto", "float16", "int8_float16", "int8", "float32"]
THEMES = ["system", "light", "dark"]
ACCENTS = ["pink", "blue"]

DEFAULT_SETTINGS: dict[str, Any] = {
    "output_dir": str(DEFAULT_OUTPUT_DIR),
    "formats": list(SUPPORTED_FORMATS),
    "model": DEFAULT_MODEL,
    "language": "he",
    "device": "auto",
    "compute_type": "auto",
    "beam_size": 5,
    "preprocess_audio": True,
    "theme": "system",
    "accent": "pink",
}


LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
MAX_JSON_BYTES = 1024 * 1024
# Kept free on top of an upload; the transcription also writes a temporary WAV.
DISK_RESERVE_BYTES = 200 * 1024 * 1024
UPLOAD_PART_NAME = "upload.part"

# Explicit types: on Windows mimetypes reads the registry, where .js or .css is
# often mapped to something the browser refuses to use.
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
}


class StopTranscription(Exception):
    """Raised from the progress callback to abort the current file."""


class RequestError(Exception):
    """A request that must be answered with an error message and status."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
_WINDOWS_DEVICE_NAMES = frozenset(
    {"con", "prn", "aux", "nul"} | {f"{port}{n}" for port in ("com", "lpt") for n in range(1, 10)}
)


def _portable_name(name: str, max_length: int) -> str:
    """Remove what Windows cannot store in a file or folder name."""

    name = "".join(ch for ch in name if ord(ch) >= 32).strip().rstrip(". ")
    stem, ext = os.path.splitext(name)
    if len(ext) > 16:
        stem, ext = name, ""
    name = stem[: max_length - len(ext)].rstrip(". ") + ext
    if name.split(".")[0].strip().lower() in _WINDOWS_DEVICE_NAMES:
        name = "_" + name
    return name


def _safe_filename(name: str) -> str:
    """Reduce an arbitrary upload name to a safe basename."""

    name = unquote(name or "").replace("\\", "/").split("/")[-1]
    # 120 keeps <home>/.moodle-hoarder-transcriber/workspaces/<id>/<id>/<name>
    # below the classic 260 character path limit of Windows.
    cleaned = _portable_name("".join(ch for ch in name if ch not in '<>:"|?*'), 120)
    return cleaned or f"file-{uuid.uuid4().hex[:8]}"


def _safe_folder(name: str) -> str:
    """Turn a warehouse name into a filesystem-friendly folder name."""

    cleaned = "".join(ch if ch not in '<>:"|?*/\\' else "_" for ch in (name or ""))
    return _portable_name(cleaned.strip(". "), 80) or "warehouse"


def _clean_path(value: Any) -> str:
    """Normalize a typed path; Explorer's "Copy as path" wraps it in quotes."""

    return str(value or "").strip().strip('"').strip()


def _numbered(name: str, taken: set[str]) -> str:
    """Return ``name``, or "name (2)", "name (3)"... when it is already taken."""

    candidate, n = name, 2
    while candidate.casefold() in taken:
        candidate, n = f"{name} ({n})", n + 1
    return candidate


def _host_name(netloc: str) -> str:
    """Host part of a Host header: "localhost:8765" -> "localhost"."""

    try:
        return urlsplit(f"//{netloc}").hostname or ""
    except ValueError:
        return ""


def _replace_file(source: Path, target: Path) -> None:
    """os.replace with a short retry: antivirus/indexing can hold a file for a moment on Windows."""

    for attempt in range(5):
        try:
            source.replace(target)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.1)


def _percent_for(message: str, current: float) -> float | None:
    """Map an engine progress line to an overall 0–100 percent for one file.

    ffmpeg preparation maps to the first 15%; decoded segments map to 15–100%
    so the bar advances smoothly across both phases instead of resetting.
    """

    match = re.search(r"\(([\d.]+)%\)", message)
    if not match:
        return None
    try:
        raw = float(match.group(1))
    except ValueError:
        return None
    if "Prepared audio" in message:
        return min(15.0, raw * 0.15)
    if "Decoded" in message:
        return 15.0 + min(85.0, raw * 0.85)
    # Other percentages (model download) are not progress of this file; mapping
    # them here made the bar jump to 100% and then fall back to 15%.
    return None


# --------------------------------------------------------------------------- #
# Server-sent events hub
# --------------------------------------------------------------------------- #
class Hub:
    """Fan-out of state snapshots to connected EventSource clients."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[queue.Queue[str]] = set()

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=64)
        with self._lock:
            self._subscribers.add(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            self._subscribers.discard(q)

    def publish(self, payload: str) -> None:
        with self._lock:
            subscribers = list(self._subscribers)
        for q in subscribers:
            try:
                q.put_nowait(payload)
            except queue.Full:
                # Slow client: drop the oldest snapshot and keep the newest.
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except (queue.Empty, queue.Full):
                    pass


# --------------------------------------------------------------------------- #
# Application state
# --------------------------------------------------------------------------- #
@dataclass
class AppState:
    settings: dict[str, Any] = field(default_factory=lambda: dict(DEFAULT_SETTINGS))
    warehouses: list[dict[str, Any]] = field(default_factory=list)
    log: list[str] = field(default_factory=list)
    active_warehouse_id: str | None = None
    stop_requested: bool = False

    lock: threading.RLock = field(default_factory=threading.RLock, repr=False)
    hub: Hub = field(default_factory=Hub, repr=False)
    _last_broadcast: float = field(default=0.0, repr=False)

    # ---- persistence -----------------------------------------------------
    @classmethod
    def load(cls) -> "AppState":
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
        state = cls()
        if STATE_PATH.exists():
            try:
                data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    raise ValueError("state is not a JSON object")
            except (OSError, ValueError) as exc:
                # The next save would overwrite the file, so keep the damaged copy.
                backup = STATE_PATH.with_name("state.damaged.json")
                try:
                    STATE_PATH.replace(backup)
                    state.append_log(f"קובץ המצב היה פגום ונשמר בשם {backup}. מתחילים ממצב נקי. ({exc})")
                except OSError:
                    pass
                data = {}
            if isinstance(data.get("settings"), dict):
                state.settings.update(data["settings"])
            for wh in data.get("warehouses") or []:
                if isinstance(wh, dict):
                    state.warehouses.append(_normalize_warehouse(wh))
        return state

    def save(self) -> None:
        """Persist the state. A failure is logged, it never breaks a request or a running queue."""

        # Writing happens under the lock too: requests and the worker save at the
        # same time and share one temporary file.
        with self.lock:
            payload = {
                "settings": self.settings,
                "warehouses": [
                    {
                        "id": wh["id"],
                        "name": wh["name"],
                        "created_at": wh["created_at"],
                        "output_dir": wh.get("output_dir") or "",
                        "files": [
                            {k: f.get(k) for k in (
                                "id", "name", "path", "size", "status",
                                "progress", "message", "outputs", "error",
                            )}
                            for f in wh["files"]
                        ],
                    }
                    for wh in self.warehouses
                ],
            }
            try:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                tmp = STATE_PATH.with_suffix(".tmp")
                tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
                _replace_file(tmp, STATE_PATH)
            except OSError as exc:
                self.append_log(f"שמירת המצב נכשלה (המחסנים וההגדרות לא יישמרו לפעם הבאה): {exc}")

    # ---- lookups ---------------------------------------------------------
    def warehouse(self, warehouse_id: str) -> dict[str, Any] | None:
        for wh in self.warehouses:
            if wh["id"] == warehouse_id:
                return wh
        return None

    def file_in(self, warehouse: dict[str, Any], file_id: str) -> dict[str, Any] | None:
        for f in warehouse["files"]:
            if f["id"] == file_id:
                return f
        return None

    def warehouse_name_taken(self, name: str, *, except_id: str = "") -> bool:
        folder = _safe_folder(name).casefold()
        return any(wh["id"] != except_id and _safe_folder(wh["name"]).casefold() == folder for wh in self.warehouses)

    # ---- public snapshot + broadcast ------------------------------------
    def public_state(self) -> dict[str, Any]:
        with self.lock:
            return {
                "settings": dict(self.settings),
                "warehouses": [
                    {
                        "id": wh["id"],
                        "name": wh["name"],
                        "created_at": wh["created_at"],
                        "output_dir": wh.get("output_dir") or "",
                        "files": [
                            {
                                "id": f["id"],
                                "name": f["name"],
                                "size": f.get("size", 0),
                                "status": f.get("status", "queued"),
                                "progress": round(float(f.get("progress", 0)), 1),
                                "message": f.get("message", ""),
                                "outputs": f.get("outputs", {}),
                                "error": f.get("error", ""),
                            }
                            for f in wh["files"]
                        ],
                    }
                    for wh in self.warehouses
                ],
                "active_warehouse_id": self.active_warehouse_id,
                "running": self.active_warehouse_id is not None,
                "log": self.log[-200:],
                "meta": {
                    "models": list(RECOMMENDED_MODELS),
                    "devices": list(DEVICES),
                    "compute_types": list(COMPUTE_TYPES),
                    "formats": list(SUPPORTED_FORMATS),
                    "themes": list(THEMES),
                    "accents": list(ACCENTS),
                    "default_output_dir": str(DEFAULT_OUTPUT_DIR),
                },
            }

    def broadcast(self, *, force: bool = True) -> None:
        now = time.monotonic()
        if not force and now - self._last_broadcast < 0.3:
            return
        self._last_broadcast = now
        self.hub.publish(json.dumps(self.public_state(), ensure_ascii=False))

    def append_log(self, message: str) -> None:
        line = f"[{datetime.now():%H:%M:%S}] {message}"
        with self.lock:
            self.log.append(line)
            if len(self.log) > 1000:
                self.log = self.log[-1000:]

    # ---- transcription worker -------------------------------------------
    def start_warehouse(self, warehouse_id: str) -> tuple[bool, str]:
        with self.lock:
            if self.active_warehouse_id is not None:
                return False, "כבר רץ תמלול. עצור אותו או חכה שיסתיים."
            warehouse = self.warehouse(warehouse_id)
            if warehouse is None:
                return False, "מחסן לא נמצא."
            pending = [f for f in warehouse["files"] if f.get("status") in ("queued", "error", "stopped")]
            if not pending:
                return False, "אין קבצים בהמתנה לתמלול במחסן הזה."
            self.active_warehouse_id = warehouse_id
            self.stop_requested = False
            for f in pending:
                f["status"] = "queued"
                f["progress"] = 0
                f["message"] = "ממתין בתור"
                f["error"] = ""
        self.append_log(f"מתחיל תמלול ברצף של מחסן '{warehouse['name']}' ({len(pending)} קבצים).")
        self.broadcast()
        thread = threading.Thread(target=self._run_warehouse, args=(warehouse_id,), daemon=True)
        thread.start()
        return True, "התחיל"

    def request_stop(self) -> None:
        with self.lock:
            if self.active_warehouse_id is None:
                return
            self.stop_requested = True
        self.append_log("התקבלה בקשת עצירה. נעצור אחרי הקטע הנוכחי.")
        self.broadcast()

    def _run_warehouse(self, warehouse_id: str) -> None:
        try:
            while True:
                with self.lock:
                    if self.stop_requested:
                        break
                    warehouse = self.warehouse(warehouse_id)
                    if warehouse is None:
                        break
                    next_file = next(
                        (f for f in warehouse["files"] if f.get("status") == "queued"),
                        None,
                    )
                    if next_file is not None:
                        # Marked under the lock so it cannot be deleted in between.
                        next_file["status"] = "running"
                if next_file is None:
                    break
                self._transcribe_one(warehouse, next_file)
        finally:
            with self.lock:
                self.active_warehouse_id = None
                self.stop_requested = False
            self.append_log("התור הסתיים.")
            self.broadcast()
            self.save()

    def _effective_output_dir(self, warehouse: dict[str, Any]) -> Path:
        base = warehouse.get("output_dir") or self.settings.get("output_dir") or str(DEFAULT_OUTPUT_DIR)
        return Path(base).expanduser() / _safe_folder(warehouse["name"])

    def _transcribe_one(self, warehouse: dict[str, Any], file_entry: dict[str, Any]) -> None:
        with self.lock:
            file_entry["status"] = "running"
            file_entry["progress"] = 0
            file_entry["message"] = "מתחיל..."
            file_entry["error"] = ""
            settings = dict(self.settings)
        self.append_log(f"מתמלל: {file_entry['name']}")
        self.broadcast()

        def progress(message: str) -> None:
            if self.stop_requested:
                raise StopTranscription()
            with self.lock:
                file_entry["message"] = message[:240]
                pct = _percent_for(message, float(file_entry.get("progress", 0)))
                if pct is not None:
                    file_entry["progress"] = pct
            self.append_log(message)
            self.broadcast(force=False)

        try:
            output_dir = self._effective_output_dir(warehouse)
            paths = transcribe_file(
                input_path=Path(file_entry["path"]),
                output_dir=output_dir,
                model_name=settings.get("model", DEFAULT_MODEL),
                language=settings.get("language", "he"),
                device=settings.get("device", "auto"),
                compute_type=settings.get("compute_type", "auto"),
                beam_size=int(settings.get("beam_size", 5)),
                progress=progress,
                preprocess_audio=bool(settings.get("preprocess_audio", True)),
                formats=settings.get("formats"),
            )
        except StopTranscription:
            with self.lock:
                file_entry["status"] = "stopped"
                file_entry["message"] = "בוטל"
            self.append_log(f"בוטל: {file_entry['name']}")
            self.broadcast()
        except Exception as exc:  # noqa: BLE001 - surface engine errors to the UI
            with self.lock:
                file_entry["status"] = "error"
                file_entry["error"] = str(exc) or type(exc).__name__
                file_entry["message"] = "שגיאה"
            traceback.print_exc()
            self.append_log(f"שגיאה ב-{file_entry['name']}: {file_entry['error']}")
            self.broadcast()
        else:
            with self.lock:
                file_entry["status"] = "done"
                file_entry["progress"] = 100
                file_entry["message"] = "הושלם"
                file_entry["outputs"] = {k: str(v) for k, v in paths.items()}
            self.append_log(f"הושלם: {file_entry['name']}")
            self.broadcast()
        self.save()


def _normalize_warehouse(raw: dict[str, Any]) -> dict[str, Any]:
    files: list[dict[str, Any]] = []
    for f in raw.get("files") or []:
        if not isinstance(f, dict):
            continue
        path = f.get("path") or ""
        exists = bool(path) and Path(path).exists()
        status = f.get("status", "queued")
        # Reset transient states from a previous run that was interrupted.
        if status == "running" or (status == "missing" and exists):
            status = "queued"
        # A finished file keeps its transcripts even if the recording was deleted.
        if not exists and status != "done":
            status = "missing"
        files.append(
            {
                "id": f.get("id") or uuid.uuid4().hex,
                "name": f.get("name", Path(path).name if path else "file"),
                "path": path,
                "size": f.get("size", 0),
                "status": status,
                "progress": f.get("progress", 0) if status == "done" else 0,
                "message": f.get("message", "") if status in ("done", "missing") else "",
                "outputs": f.get("outputs", {}) or {},
                "error": "הקובץ המקורי לא נמצא בדיסק." if status == "missing" else (f.get("error") or "") if status == "error" else "",
            }
        )
    return {
        "id": raw.get("id") or uuid.uuid4().hex,
        "name": raw.get("name", "מחסן"),
        "created_at": raw.get("created_at") or datetime.now().isoformat(timespec="seconds"),
        "output_dir": raw.get("output_dir") or "",
        "files": files,
    }


# --------------------------------------------------------------------------- #
# Native folder helpers (best effort, desktop only)
# --------------------------------------------------------------------------- #
_PICK_FOLDER_SCRIPT = (
    "import sys, tkinter as tk\n"
    "from tkinter import filedialog\n"
    "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
    "print(filedialog.askdirectory(initialdir=sys.argv[1] or None) or '')\n"
)


def pick_folder_dialog(initial: str = "") -> str | None:
    """Open a native folder picker in a child process; return the chosen path."""

    try:
        result = subprocess.run(
            # UTF-8 mode on both sides: a Hebrew folder name does not fit in the
            # default pipe encoding of a non-Hebrew Windows.
            [sys.executable, "-X", "utf8", "-c", _PICK_FOLDER_SCRIPT, initial],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=600,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    path = (result.stdout or "").strip().splitlines()
    return path[-1].strip() if path else ""


def open_in_file_manager(path: str) -> bool:
    """Open a folder in the OS file manager (best effort)."""

    # Folders only: os.startfile() on a file would run or open it.
    target = Path(path).expanduser()
    if not target.is_dir():
        target = target.parent
    if not target.is_dir():
        return False
    try:
        if sys.platform == "win32":
            os.startfile(str(target))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(target)])
        else:
            subprocess.Popen(["xdg-open", str(target)])
        return True
    except (OSError, subprocess.SubprocessError):
        return False


# --------------------------------------------------------------------------- #
# HTTP request handler
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = "MoodleHoarderTranscriber/1.0"
    state: AppState  # injected on the server instance
    allowed_hosts: frozenset[str] = LOOPBACK_HOSTS
    _body_left = 0

    # Silence default noisy logging.
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    # ---- low level helpers ----------------------------------------------
    def _is_allowed(self) -> bool:
        """Accept only this computer, and only our own page inside its browser.

        The client address alone is not enough: any web site can make the browser
        send requests to localhost (CSRF), or point its own domain name at
        127.0.0.1 and read the answers (DNS rebinding).
        """

        if not self.client_address or self.client_address[0] not in LOOPBACK_HOSTS:
            return False
        host = self.headers.get("Host", "")
        if _host_name(host) not in self.allowed_hosts:
            return False
        origin = self.headers.get("Origin")
        if origin is not None:
            return origin.lower() == f"http://{host}".lower()
        # No Origin: a plain GET, a typed address, or a client that is not a browser.
        if urlparse(self.path).path.startswith("/api/"):
            return self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin")
        return True

    def _dispatch(self, route: Callable[[], None]) -> None:
        """Run one request; every failure becomes a JSON answer, not a dropped connection."""

        try:
            try:
                length = (self.headers.get("Content-Length") or "0").strip()
                self._body_left = int(length) if length.isascii() and length.isdigit() else 0
                if not self._is_allowed():
                    raise RequestError("הבקשה נחסמה: הממשק זמין רק מהדף שלו, בדפדפן של המחשב הזה.", 403)
                route()
            except RequestError as exc:
                self._error(str(exc), exc.status)
            except ConnectionError:
                raise
            except Exception as exc:  # noqa: BLE001 - keep the server and the UI alive
                traceback.print_exc()
                self._error(f"שגיאה פנימית: {str(exc) or type(exc).__name__}", 500)
        except ConnectionError:
            self.close_connection = True  # the browser closed the tab or cancelled

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()

    def _send_json(self, obj: Any, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _error(self, message: str, status: int = 400) -> None:
        # Closing with unread data resets the connection, and the browser then
        # reports a network failure instead of showing this message.
        while self._body_left and self._read_chunk():
            pass
        self._send_json({"ok": False, "error": message}, status=status)

    def _read_chunk(self) -> bytes:
        chunk = self.rfile.read(min(self._body_left, 1024 * 1024))
        self._body_left -= len(chunk)
        return chunk

    def _read_json(self) -> dict[str, Any]:
        if self._body_left > MAX_JSON_BYTES:
            raise RequestError("הבקשה גדולה מדי.", 413)
        raw = self._read_chunk() if self._body_left else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    # ---- routing ---------------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        self._dispatch(self._route_get)

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch(self._route_post)

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch(self._route_delete)

    def _route_get(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/" or path == "/index.html":
            self._serve_static("index.html")
        elif path.startswith("/static/"):
            self._serve_static(path[len("/static/"):])
        elif path == "/api/state":
            self._send_json(self.state.public_state())
        elif path == "/api/events":
            self._serve_events()
        elif path == "/api/download":
            self._serve_download(parse_qs(parsed.query))
        else:
            self._error("not found", 404)

    def _route_post(self) -> None:
        path = urlparse(self.path).path
        parts = [p for p in path.split("/") if p]
        if path == "/api/settings":
            self._update_settings()
        elif path == "/api/warehouses":
            self._create_warehouse()
        elif len(parts) == 4 and parts[:2] == ["api", "warehouses"] and parts[3] == "files":
            self._upload_file(parts[2])
        elif len(parts) == 4 and parts[:2] == ["api", "warehouses"] and parts[3] == "rename":
            self._rename_warehouse(parts[2])
        elif len(parts) == 4 and parts[:2] == ["api", "warehouses"] and parts[3] == "start":
            self._start_warehouse(parts[2])
        elif path == "/api/stop":
            self.state.request_stop()
            self._send_json({"ok": True})
        elif path == "/api/pick-folder":
            self._pick_folder()
        elif path == "/api/open-folder":
            self._open_folder()
        else:
            self._error("not found", 404)

    def _route_delete(self) -> None:
        parts = [p for p in urlparse(self.path).path.split("/") if p]
        if len(parts) == 3 and parts[:2] == ["api", "warehouses"]:
            self._delete_warehouse(parts[2])
        elif len(parts) == 5 and parts[:2] == ["api", "warehouses"] and parts[3] == "files":
            self._delete_file(parts[2], parts[4])
        else:
            self._error("not found", 404)

    # ---- static + downloads ---------------------------------------------
    def _serve_static(self, rel: str) -> None:
        rel = rel.lstrip("/")
        target = (WEB_DIR / rel).resolve()
        if WEB_DIR not in target.parents or not target.is_file():
            self._error("not found", 404)
            return
        ctype = STATIC_TYPES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")  # pick up a new version after an update
        self.end_headers()
        self.wfile.write(data)

    def _serve_download(self, query: dict[str, list[str]]) -> None:
        wanted = (query.get("path") or [""])[0]
        if not wanted:
            self._error("missing path", 400)
            return
        # parse_qs already decoded the value; decoding twice breaks names with "%".
        target = Path(wanted).resolve()
        with self.state.lock:
            outputs = [p for wh in self.state.warehouses for f in wh["files"] for p in (f.get("outputs") or {}).values()]
        if target not in {Path(p).resolve() for p in outputs}:
            self._error("forbidden", 403)
            return
        if not target.is_file():
            self._error("קובץ התמלול לא נמצא. ייתכן שנמחק או הועבר לתיקייה אחרת.", 404)
            return
        data = target.read_bytes()
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        # Headers are latin-1 only: a Hebrew name must go in the RFC 5987 form.
        fallback = "".join(ch if ch.isascii() and ch.isprintable() and ch not in '"\\' else "_" for ch in target.name)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header(
            "Content-Disposition",
            f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(target.name, safe='')}",
        )
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _serve_events(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = self.state.hub.subscribe()
        try:
            self.wfile.write(f"data: {json.dumps(self.state.public_state(), ensure_ascii=False)}\n\n".encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    payload = q.get(timeout=15)
                    self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except OSError:
            self.close_connection = True
        finally:
            self.state.hub.unsubscribe(q)

    # ---- settings + warehouses ------------------------------------------
    def _update_settings(self) -> None:
        data = self._read_json()
        with self.state.lock:
            settings = self.state.settings
            if "output_dir" in data:
                settings["output_dir"] = _clean_path(data["output_dir"])
            if "formats" in data and isinstance(data["formats"], list):
                fmts = [f for f in data["formats"] if f in SUPPORTED_FORMATS]
                settings["formats"] = fmts or list(SUPPORTED_FORMATS)
            if data.get("model") in RECOMMENDED_MODELS:
                settings["model"] = data["model"]
            if "language" in data:
                settings["language"] = str(data["language"] or "").strip().lower()
            if data.get("device") in DEVICES:
                settings["device"] = data["device"]
            if data.get("compute_type") in COMPUTE_TYPES:
                settings["compute_type"] = data["compute_type"]
            if "beam_size" in data:
                try:
                    settings["beam_size"] = max(1, min(10, int(data["beam_size"])))
                except (TypeError, ValueError):
                    pass
            if "preprocess_audio" in data:
                settings["preprocess_audio"] = bool(data["preprocess_audio"])
            if data.get("theme") in THEMES:
                settings["theme"] = data["theme"]
            if data.get("accent") in ACCENTS:
                settings["accent"] = data["accent"]
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True, "settings": self.state.settings})

    def _create_warehouse(self) -> None:
        data = self._read_json()
        warehouse = {
            "id": uuid.uuid4().hex,
            "name": "",
            "created_at": datetime.now().isoformat(timespec="seconds"),
            "output_dir": "",
            "files": [],
        }
        with self.state.lock:
            # Two warehouses with one name would write into the same output folder
            # and overwrite each other's transcripts.
            base = str(data.get("name") or "").strip() or f"מחסן {len(self.state.warehouses) + 1}"
            name, n = base, 2
            while self.state.warehouse_name_taken(name):
                name, n = f"{base[:70]} ({n})", n + 1
            warehouse["name"] = name
            self.state.warehouses.append(warehouse)
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True, "warehouse": warehouse})

    def _rename_warehouse(self, warehouse_id: str) -> None:
        data = self._read_json()
        with self.state.lock:
            warehouse = self.state.warehouse(warehouse_id)
            if warehouse is None:
                self._error("warehouse not found", 404)
                return
            name = str(data.get("name") or "").strip()
            if name:
                if self.state.warehouse_name_taken(name, except_id=warehouse_id):
                    raise RequestError("כבר יש מחסן בשם הזה. בחר שם אחר, כדי שהתמלולים לא ידרסו זה את זה.", 409)
                warehouse["name"] = name
            if "output_dir" in data:
                warehouse["output_dir"] = _clean_path(data["output_dir"])
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True})

    def _delete_warehouse(self, warehouse_id: str) -> None:
        with self.state.lock:
            if self.state.active_warehouse_id == warehouse_id:
                self._error("לא ניתן למחוק מחסן בזמן שהוא מתמלל.", 409)
                return
            warehouse = self.state.warehouse(warehouse_id)
            if warehouse is None:
                self._error("warehouse not found", 404)
                return
            self.state.warehouses = [w for w in self.state.warehouses if w["id"] != warehouse_id]
        shutil.rmtree(WORKSPACES_DIR / warehouse_id, ignore_errors=True)
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True})

    def _upload_file(self, warehouse_id: str) -> None:
        with self.state.lock:
            warehouse = self.state.warehouse(warehouse_id)
            if warehouse is None:
                self._error("warehouse not found", 404)
                return
        if not self._body_left:
            self._error("הקובץ ריק.", 400)
            return
        size = self._body_left
        name = _safe_filename(self.headers.get("X-Filename", ""))
        file_id = uuid.uuid4().hex
        dest_dir = WORKSPACES_DIR / warehouse_id / file_id
        entry = {
            "id": file_id,
            "name": name,
            "path": "",
            "size": size,
            "status": "queued",
            "progress": 0,
            "message": "ממתין",
            "outputs": {},
            "error": "",
        }
        try:
            dest_dir.mkdir(parents=True, exist_ok=True)
            part = dest_dir / UPLOAD_PART_NAME
            self._receive_upload(part, size)
            with self.state.lock:
                if self.state.warehouse(warehouse_id) is not warehouse:
                    raise RequestError("המחסן נמחק בזמן ההעלאה.", 404)
                # Transcripts are named after the recording, so "lecture.mp4" and
                # "lecture.m4a" (or two "video.mp4") need different names.
                stem, ext = os.path.splitext(name)
                entry["name"] = _numbered(stem, {os.path.splitext(f["name"])[0].casefold() for f in warehouse["files"]}) + ext
                dest = dest_dir / entry["name"]
                _replace_file(part, dest)
                entry["path"] = str(dest)
                warehouse["files"].append(entry)
        except BaseException:
            shutil.rmtree(dest_dir, ignore_errors=True)
            raise
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True, "file": entry})

    def _receive_upload(self, target: Path, size: int) -> None:
        """Stream the body to disk: recordings are often larger than the free RAM."""

        no_space = RequestError("אין מספיק מקום פנוי בדיסק לקובץ הזה. פנה מקום ונסה שוב.", 507)
        if shutil.disk_usage(target.parent).free < size + DISK_RESERVE_BYTES:
            raise no_space
        try:
            with target.open("wb") as out:
                while self._body_left:
                    chunk = self._read_chunk()
                    if not chunk:
                        raise ConnectionAbortedError("upload was cut off")
                    out.write(chunk)
        except OSError as exc:
            if exc.errno == errno.ENOSPC:
                raise no_space from exc
            raise

    def _delete_file(self, warehouse_id: str, file_id: str) -> None:
        with self.state.lock:
            warehouse = self.state.warehouse(warehouse_id)
            if warehouse is None:
                self._error("warehouse not found", 404)
                return
            entry = self.state.file_in(warehouse, file_id)
            if entry and entry.get("status") == "running":
                self._error("לא ניתן למחוק קובץ שמתמלל כרגע.", 409)
                return
            warehouse["files"] = [f for f in warehouse["files"] if f["id"] != file_id]
        shutil.rmtree(WORKSPACES_DIR / warehouse_id / file_id, ignore_errors=True)
        self.state.save()
        self.state.broadcast()
        self._send_json({"ok": True})

    def _start_warehouse(self, warehouse_id: str) -> None:
        ok, message = self.state.start_warehouse(warehouse_id)
        self._send_json({"ok": ok, "message": message}, status=200 if ok else 409)

    # ---- native helpers --------------------------------------------------
    def _pick_folder(self) -> None:
        data = self._read_json()
        path = pick_folder_dialog(str(data.get("initial", "")))
        if path is None:
            self._send_json({"ok": False, "error": "בורר התיקיות לא זמין בסביבה הזו."})
            return
        self._send_json({"ok": True, "path": path})

    def _open_folder(self) -> None:
        data = self._read_json()
        path = _clean_path(data.get("path")) or self.state.settings.get("output_dir") or str(DEFAULT_OUTPUT_DIR)
        ok = open_in_file_manager(path)
        self._send_json({"ok": ok})


# --------------------------------------------------------------------------- #
# Server bootstrap
# --------------------------------------------------------------------------- #
class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows SO_REUSEADDR lets a second copy bind the same port without an
    # error; both would then answer at random and overwrite the same state file.
    allow_reuse_address = sys.platform != "win32"
    allow_reuse_port = False

    def handle_error(self, request: Any, client_address: Any) -> None:
        if not isinstance(sys.exc_info()[1], ConnectionError):  # a closed tab is not an error
            super().handle_error(request, client_address)


def create_server(host: str = "127.0.0.1", port: int = 8765) -> tuple[ThreadingHTTPServer, AppState]:
    allowed_hosts = LOOPBACK_HOSTS | ({host.lower()} - {"", "0.0.0.0", "::"})
    handler = type("BoundHandler", (Handler,), {"allowed_hosts": allowed_hosts})
    # Bind first: when another copy already runs, its state must not be touched.
    httpd = LocalServer((host, port), handler)
    try:
        handler.state = state = AppState.load()
    except BaseException:
        httpd.server_close()
        raise
    return httpd, state


def _is_our_server(host: str, port: int) -> bool:
    """True when the program that already holds the port is this app."""

    connection = http.client.HTTPConnection(host, port, timeout=3)
    try:
        connection.request("GET", "/api/state")
        return "active_warehouse_id" in json.loads(connection.getresponse().read())
    except (OSError, ValueError, TypeError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def cleanup_leftovers(max_age_hours: float = 24) -> None:
    """Delete temporary audio and cut-off uploads left by a run that was killed.

    Closing the console window (the documented way to stop) ends the process
    without cleanup, and every hour of audio leaves about 115 MB behind.
    """

    cutoff = time.time() - max_age_hours * 3600
    try:
        folders = [p for p in Path(tempfile.gettempdir()).glob("mh-transcriber-*") if p.is_dir()]
        folders += [p.parent for p in WORKSPACES_DIR.glob(f"*/*/{UPLOAD_PART_NAME}")]
        for folder in folders:
            if max(p.stat().st_mtime for p in (folder, *folder.iterdir())) < cutoff:
                shutil.rmtree(folder, ignore_errors=True)
    except OSError:
        pass  # best effort


def _core_deps_present() -> bool:
    """True when the transcription libraries are importable in this interpreter."""

    import importlib.util

    return all(importlib.util.find_spec(mod) is not None for mod in ("faster_whisper", "huggingface_hub"))


def _transcriber_venv_python() -> Path | None:
    """Return the dedicated transcriber/.venv interpreter if it exists."""

    base = Path(__file__).resolve().parents[1]  # transcriber/
    candidate = base / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    return candidate if candidate.exists() else None


def ensure_dependencies() -> None:
    """Make sure the running interpreter can actually transcribe.

    A common failure mode is launching ``run_web.py`` with whatever Python is on
    PATH (or a double-click file association) instead of the dedicated
    ``transcriber/.venv``. That Python has no faster-whisper/huggingface-hub, so
    transcription fails midway with a confusing error. When that happens, and a
    ``.venv`` with the libraries exists, transparently relaunch the server using
    it. Otherwise, print a clear, actionable message and keep serving so the UI
    still loads.
    """

    if _core_deps_present() or os.environ.get("MH_TR_REEXEC"):
        return

    venv_py = _transcriber_venv_python()
    if venv_py and venv_py.resolve() != Path(sys.executable).resolve():
        try:
            probe_ok = subprocess.run(
                [str(venv_py), "-c", "import faster_whisper, huggingface_hub"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=120,
            ).returncode == 0
        except (OSError, subprocess.TimeoutExpired):  # e.g. the Python it was created from was removed
            probe_ok = False
        if probe_ok:
            print(f"Dependencies are missing in this Python ({sys.executable}).")
            print(f"Relaunching with the transcriber environment: {venv_py}")
            env = dict(os.environ, MH_TR_REEXEC="1")
            result = subprocess.run([str(venv_py), *sys.argv], env=env)
            raise SystemExit(result.returncode)

    req = Path(__file__).resolve().parents[1] / "requirements.txt"
    print("=" * 72)
    print("Transcription libraries are NOT installed for this Python:")
    print(f"  {sys.executable}")
    print("The web UI will still open, but transcribing will fail until you do one of:")
    if sys.platform == "win32":
        print("  1) Close this and double-click  transcriber\\run_web_windows.bat  (recommended)")
    else:
        print("  1) Run it via the dedicated virtual environment (see transcriber/README.md)")
    print(f'  2) Install the libraries here:  "{sys.executable}" -m pip install -r "{req}"')
    print("=" * 72)


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Run the Moodle Hoarder Transcriber web app.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true", help="Do not open a browser automatically")
    args = parser.parse_args(argv)

    ensure_dependencies()

    browse_host = "127.0.0.1" if args.host in ("", "0.0.0.0") else args.host
    url = f"http://{browse_host}:{args.port}/"
    try:
        httpd, _ = create_server(args.host, args.port)
    except OSError as exc:
        if _is_our_server(browse_host, args.port):
            print(f"Moodle Hoarder Transcriber is already running: {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return 0
        print(f"Could not start on port {args.port}: {exc}")
        print("Another program is probably using this port. Close it, or choose a different port, for example:")
        print(f'  "{sys.executable}" run_web.py --port {args.port + 1}')
        return 1
    threading.Thread(target=cleanup_leftovers, daemon=True).start()
    print(f"Moodle Hoarder Transcriber UI: {url}")
    print("Press Ctrl+C to stop.")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
    finally:
        httpd.shutdown()
        httpd.server_close()
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
