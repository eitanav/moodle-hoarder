"""Model download helpers for faster-whisper."""

from __future__ import annotations

from collections.abc import Callable
import importlib.util
import os
import sys
import threading
import time
from pathlib import Path

ProgressCallback = Callable[[str], None]

MODEL_REPOS = {
    # Fine-tuned for Hebrew by ivrit.ai, Apache-2.0.
    "ivrit-turbo": "ivrit-ai/whisper-large-v3-turbo-ct2",
    "ivrit-large": "ivrit-ai/whisper-large-v3-ct2",
    "large-v3-turbo": "deepdml/faster-whisper-large-v3-turbo-ct2",
    "large-v3": "Systran/faster-whisper-large-v3",
    "medium": "Systran/faster-whisper-medium",
    "small": "Systran/faster-whisper-small",
    "base": "Systran/faster-whisper-base",
}
# About how much is downloaded, in GB.
MODEL_GB = {"ivrit-turbo": 1.6, "ivrit-large": 3.1, "large-v3-turbo": 1.6, "large-v3": 3.1, "medium": 1.5, "small": 0.5, "base": 0.15}
# What faster-whisper reads; the repositories also hold other things.
MODEL_FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]


def total_ram_gb() -> float:
    """Memory of this computer, 0 when it cannot be told."""

    try:
        if sys.platform == "win32":
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                    (name, ctypes.c_ulonglong) for name in ("total", "free", "page", "freepage", "virtual", "freevirtual", "extended")
                ]

            status = Status(length=ctypes.sizeof(Status))
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
            return status.total / 2**30
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30
    except (AttributeError, OSError, ValueError):
        return 0.0


def choose_model(name: str, *, language: str, gpu: bool) -> str:
    """Turn "auto" into a model that suits the language and the computer."""

    if name != "auto":
        return name
    # The large models need about 2 GB for themselves. On less than 6 GB the
    # computer would only swap.
    if not gpu and 0 < total_ram_gb() < 6:
        return "small"
    return "ivrit-turbo" if language == "he" else "large-v3-turbo"


def model_repo(model_name: str) -> str:
    """Return the Hugging Face repository used by faster-whisper for a model."""

    return MODEL_REPOS.get(model_name, model_name)


def cached_model(model_name: str) -> Path | None:
    """The model if it is completely on this computer; nothing goes online."""

    ensure_huggingface_hub()
    from huggingface_hub import snapshot_download

    try:
        path = Path(snapshot_download(repo_id=model_repo(model_name), local_files_only=True))
    except Exception:  # noqa: BLE001 - not downloaded yet, in the words of any version
        return None
    whole = all((path / name).exists() for name in ("model.bin", "config.json"))
    return path if whole and ((path / "tokenizer.json").exists() or any(path.glob("vocabulary.*"))) else None


def ensure_huggingface_hub() -> None:
    if importlib.util.find_spec("huggingface_hub") is None:
        requirements_path = Path(__file__).resolve().parents[1] / "requirements.txt"
        raise RuntimeError(
            "Missing dependency huggingface_hub. "
            "Launch via transcriber\\run_web_windows.bat so it can install "
            "dependencies automatically into the dedicated .venv. "
            f"Manual install for this Python: {sys.executable} -m pip install -r {requirements_path}"
        )


def download_model(
    model_name: str, progress: ProgressCallback | None = None, on_bytes: Callable[[float, float], None] | None = None
) -> Path:
    """Download a faster-whisper model with visible progress.

    The audio is not uploaded anywhere. This only downloads public model files
    from Hugging Face into the local cache so transcription can run offline-ish
    afterwards (apart from future cache misses).
    """

    cached = cached_model(model_name)
    if cached:
        return cached
    from huggingface_hub import snapshot_download
    from tqdm.auto import tqdm

    repo_id = model_repo(model_name)
    if progress:
        progress(f"Downloading model files for {model_name} from {repo_id}...")
        progress("Only model weights are downloaded; recordings are not uploaded.")

    class ProgressTqdm(tqdm):  # type: ignore[misc]
        def __init__(self, *args: object, **kwargs: object) -> None:
            super().__init__(*args, **kwargs)
            self._last_report = 0.0

        def update(self, n: int = 1) -> bool | None:  # type: ignore[override]
            result = super().update(n)
            now = time.monotonic()
            if on_bytes and getattr(self, "unit", "") == "B" and (self.total or 0) > 5e7:
                on_bytes(self.n, self.total)
            if progress and now - self._last_report >= 1.0:
                self._last_report = now
                total = self.total or 0
                current = self.n
                if getattr(self, "unit", "") == "B":
                    # Newer huggingface_hub versions report bytes, not files.
                    percent = f" ({min(100.0, current / total * 100):0.1f}%)" if total else ""
                    progress(f"Model download progress: {current / 1e6:0.0f}/{total / 1e6:0.0f} MB{percent}.")
                elif total:
                    percent = min(100.0, current / total * 100)
                    progress(f"Model download progress: {current}/{total} files ({percent:0.1f}%).")
                else:
                    progress(f"Model download progress: {current} files checked/downloaded.")
            return result

    stop = threading.Event()
    started = time.monotonic()

    def heartbeat() -> None:
        while not stop.wait(20):
            if progress:
                elapsed = (time.monotonic() - started) / 60
                try:
                    progress(f"Still downloading/checking {model_name} ({elapsed:0.1f} min elapsed).")
                except Exception:  # noqa: BLE001 - a cancel raised here cannot reach the main thread
                    return

    thread: threading.Thread | None = None
    if progress:
        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
    try:
        path = snapshot_download(repo_id=repo_id, tqdm_class=ProgressTqdm, allow_patterns=MODEL_FILES)
    except Exception as exc:  # noqa: BLE001 - narrowed right below
        # No connection, server error or full disk. Newer huggingface_hub versions
        # raise httpx errors, which are not OSError. Anything else passes through,
        # notably a cancel raised by the progress callback.
        from_network_library = type(exc).__module__.startswith(("httpx", "httpcore", "huggingface_hub"))
        if not isinstance(exc, OSError) and not from_network_library:
            raise
        raise RuntimeError(
            f"הורדת המודל {model_name} נכשלה. צריך חיבור לאינטרנט ומקום פנוי בדיסק, ואז לנסות שוב "
            f"(ההורדה תמשיך מהמקום שבו נעצרה).\n({type(exc).__name__}: {exc})"
        ) from exc
    finally:
        stop.set()
        if thread:
            thread.join(timeout=0.2)

    cache_path = Path(path)
    if progress:
        progress(f"Model ready in cache: {cache_path}")
    return cache_path
