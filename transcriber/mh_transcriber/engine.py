"""faster-whisper based local transcription engine."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass, field
import gc
import importlib
import importlib.util
import os
from pathlib import Path
import shutil
import sys
import threading
import time
from typing import Any, Literal

from .audio import prepare_audio_for_transcription
from .checkpoint import Checkpoint, data_dir
from .chunks import RATE, Chunk, Piece, absolute_pieces, merge, plan_chunks, read_samples, remove_invented, wav_seconds
from .diagnostics import log_cuda_diagnostics
from .formatters import write_outputs
from .model_manager import MODEL_REPOS, choose_model, download_model

ComputeType = Literal["auto", "float16", "int8_float16", "int8", "float32"]
Device = Literal["auto", "cuda", "cpu"]
ProgressCallback = Callable[[str], None]
# {"phase", "done", "total"}, {"notice", "text"} or {"using"}; raise in it to cancel.
EventCallback = Callable[[dict[str, Any]], None]

DEFAULT_MODEL = "auto"
RECOMMENDED_MODELS = ["auto", *MODEL_REPOS]
MAX_HINT = 220  # characters; Whisper has room for about 220 tokens of context


class Stopped(Exception):
    """Raised from a callback to stop. What is transcribed so far is kept."""


@dataclass(frozen=True)
class Rung:
    """One way to run the model. The next one down needs less of the graphics card."""

    device: str
    compute: str
    beam: int

    def __str__(self) -> str:
        return f"{self.device}/{self.compute}" + (f", beam {self.beam}" if self.beam == 1 else "")


@dataclass(frozen=True)
class Transcript:
    paths: dict[str, Path]
    pieces: list[Piece]
    duration: float
    language: str
    model: str
    using: str
    notices: list[dict[str, str]] = field(default_factory=list)


def _supported_cuda_compute_types() -> set[str]:
    """Compute types the NVIDIA GPU supports; empty when there is no usable GPU."""

    try:
        import ctranslate2

        if not ctranslate2.get_cuda_device_count():
            return set()
        return set(ctranslate2.get_supported_compute_types("cuda"))
    except Exception:  # noqa: BLE001 - no GPU / no driver / broken install all mean "do not pick a GPU type"
        return set()


def plan_rungs(device: Device, compute_type: ComputeType, beam_size: int) -> list[Rung]:
    """What to try, in order: as asked, then with less memory, then without the card."""

    supported = _supported_cuda_compute_types() if device != "cpu" else set()
    asked = None if compute_type == "auto" else compute_type
    rungs: list[Rung] = []
    # Somebody who asked for the card by name should hear why it is not used,
    # so it is tried even when CTranslate2 sees none.
    if device == "cuda" or supported:
        types = [asked] if asked else []
        # float16 is refused on older cards, so go by what the card supports.
        types += [c for c in ("float16", "int8_float16", "int8") if c in supported and c not in types]
        if not types:
            types = ["float16"]
        elif asked in types and asked in ("int8_float16", "int8"):
            types = [c for c in types if c not in ("float16",)]
        rungs = [Rung("cuda", c, beam_size) for c in types]
        if beam_size > 1:
            rungs.append(Rung("cuda", types[-1], 1))
    if asked and asked not in ("float16", "int8_float16", "int8") or device == "cpu" and asked and asked != "int8":
        rungs.append(Rung("cpu", asked, beam_size))
    rungs.append(Rung("cpu", "int8", beam_size))
    return rungs


def _what_failed(exc: Exception) -> str:
    """"memory", "compute", "card", or "" when another device would not help."""

    lowered = f"{type(exc).__name__}: {exc}".lower()
    if isinstance(exc, MemoryError) or any(x in lowered for x in ("out of memory", "bad allocation", "failed to allocate", "bad_alloc")):
        return "memory"
    if "compute type" in lowered:
        return "compute"
    if any(x in lowered for x in ("cuda", "cublas", "cudnn", "cudart", "nvidia", "gpu")):
        return "card"
    return ""


NOTICES = {
    "memory": "אין מספיק זיכרון בכרטיס המסך. ממשיכים עליו בהגדרה חסכונית יותר.",
    "compute": "כרטיס המסך לא תומך בסוג החישוב שנבחר. ממשיכים עליו בסוג אחר.",
    "died": "כרטיס המסך הפיל את התמלול. ממשיכים מהמקום שבו נעצר, בהגדרה חסכונית יותר.",
    "cpu-memory": "אין מספיק זיכרון בכרטיס המסך. ממשיכים על המעבד: איטי יותר, אבל התוצאה כמעט זהה.",
    "cpu-card": "אי אפשר להשתמש בכרטיס המסך. ממשיכים על המעבד: איטי יותר, אבל התוצאה כמעט זהה.",
    "cpu-died": "כרטיס המסך הפיל את התמלול. ממשיכים על המעבד מהמקום שבו נעצר: איטי יותר, אבל התוצאה כמעט זהה.",
}



def _prime_pyav_audio_namespace(progress: ProgressCallback | None = None) -> None:
    """Load PyAV audio submodules that faster-whisper expects as av.audio.*.

    Some PyAV builds do not expose ``av.audio`` until an audio submodule is
    imported explicitly. Without this, faster-whisper can fail with:
    ``module 'av' has no attribute 'audio'`` right before decoding.
    """

    if importlib.util.find_spec("av") is None:
        return
    try:
        import av

        audio_module = importlib.import_module("av.audio")
        resampler_module = importlib.import_module("av.audio.resampler")
        frame_module = importlib.import_module("av.audio.frame")
        # Some Windows/PyAV builds put the modules in sys.modules but do not
        # attach them as attributes. faster-whisper accesses av.audio.resampler,
        # so patch the namespace explicitly before decoding.
        if not hasattr(av, "audio"):
            av.audio = audio_module  # type: ignore[attr-defined]
        if not hasattr(av.audio, "resampler"):
            av.audio.resampler = resampler_module  # type: ignore[attr-defined]
        if not hasattr(av.audio, "frame"):
            av.audio.frame = frame_module  # type: ignore[attr-defined]
        if not hasattr(av.audio, "resampler"):
            raise AttributeError("PyAV did not expose av.audio.resampler after importing audio submodules")
    except Exception as exc:  # noqa: BLE001 - provide actionable GUI error instead of raw AttributeError
        requirements_path = Path(__file__).resolve().parents[1] / "requirements.txt"
        raise RuntimeError(
            "PyAV/faster-whisper audio decoder is not initialized correctly. "
            f"Underlying error: {type(exc).__name__}: {exc}. "
            "If the underlying error mentions site/addpackage/.pth/distutils or UnicodeDecodeError, "
            "the local .venv is corrupted — delete transcriber\\.venv and re-run setup_windows.bat. "
            "Otherwise close the transcriber and run transcriber\\run_web_windows.bat so dependencies can update. "
            f"Manual fix: {sys.executable} -m pip install --upgrade --force-reinstall -r {requirements_path}"
        ) from exc
    if progress:
        progress("PyAV audio decoder initialized.")


def _explain_cuda_library_error(exc: Exception) -> RuntimeError | None:
    """Translate a missing CUDA runtime library error into actionable guidance.

    CTranslate2 loads cuBLAS/cuDNN/cudart lazily, so a GPU driver can be
    present and healthy while the matching CUDA runtime DLLs (e.g.
    cublas64_12.dll) fail to load. That surfaces as a raw "Library ... is not
    found or cannot be loaded" error with no hint of the fix, often only once
    the first segment is actually decoded. _add_nvidia_pip_dll_directories()
    already tries to fix this automatically by exposing pip-installed
    nvidia-*-cu12 DLL folders to Windows; this only triggers when that was not
    enough (package missing entirely, or a DLL outside cuBLAS/cuDNN/cudart).
    """

    lowered = str(exc).lower()
    if "cublas" not in lowered and "cudnn" not in lowered and "cudart" not in lowered:
        return None
    return RuntimeError(
        "CUDA runtime library failed to load "
        f"({type(exc).__name__}: {exc}). "
        "Your NVIDIA GPU driver is present, but a CUDA runtime DLL "
        "(cuBLAS/cuDNN/cudart/nvJitLink) could not be loaded, even after this tool tried to expose "
        "and pre-load pip-installed NVIDIA DLLs automatically. Fix options: "
        "1) From transcriber\\.venv run: "
        "python -m pip install --upgrade nvidia-cublas-cu12 nvidia-cudnn-cu12 "
        "nvidia-cuda-runtime-cu12 nvidia-nvjitlink-cu12 nvidia-cuda-nvrtc-cu12 ; "
        "2) Or switch Device to cpu in the settings (slower, no GPU runtime needed); "
        "3) Make sure your NVIDIA GPU driver is up to date."
    )


def _explain_model_error(exc: Exception) -> RuntimeError | None:
    """Translate common model load/decode failures into what the user can change."""

    translated = _explain_cuda_library_error(exc)
    if translated:
        return translated
    lowered = str(exc).lower()
    if "out of memory" in lowered:
        hint = "נגמר הזיכרון של כרטיס המסך. אפשר לבחור בהגדרות סוג חישוב int8_float16, מודל קטן יותר (medium או small) או חישוב במעבד, ולנסות שוב."
    elif isinstance(exc, MemoryError) or "bad allocation" in lowered or "failed to allocate memory" in lowered:
        hint = "אין מספיק זיכרון פנוי במחשב. כדאי לסגור תוכנות אחרות או לבחור מודל קטן יותר (small או base), ולנסות שוב."
    elif "compute type" in lowered and "support" in lowered:
        hint = "סוג החישוב שנבחר לא נתמך במחשב הזה. אפשר לבחור בהגדרות סוג חישוב אוטומטי, או מעבד עם int8, ולנסות שוב."
    elif "cuda" in lowered:
        hint = (
            "אי אפשר להשתמש בכרטיס מסך של NVIDIA במחשב הזה. אפשר לבחור בהגדרות חישוב במעבד עם int8: לאט יותר, אבל עובד בלי כרטיס מסך. "
            "אם יש במחשב כרטיס NVIDIA, כדאי לעדכן את הדרייבר שלו."
        )
    else:
        return None
    return RuntimeError(f"{hint}\n({type(exc).__name__}: {exc})")


def _add_nvidia_pip_dll_directories(progress: ProgressCallback | None = None) -> list[str]:
    """Make pip-installed NVIDIA CUDA runtime DLLs loadable on Windows.

    Packages like nvidia-cublas-cu12/nvidia-cudnn-cu12 ship cublas64_12.dll,
    cudnn64_9.dll, etc. under site-packages/nvidia/<name>/bin, but installing
    them is not enough to make CTranslate2 find them: Windows' "safe DLL
    search mode" (the default since Python 3.8) ignores PATH when an
    extension module loads a DLL, so the file can sit right there in
    site-packages and CTranslate2 still raises "... is not found or cannot be
    loaded". os.add_dll_directory() opts a folder back into that search, but
    it is still not sufficient on its own: CTranslate2's internal Windows
    loader calls LoadLibraryA without LOAD_LIBRARY_SEARCH_USER_DIRS, so it
    never consults directories registered via AddDllDirectory. The reliable
    fix is to also pre-load every DLL in those folders via ctypes.WinDLL()
    (which does honor added directories) before CTranslate2 lazily dlopens
    them by base name at first encode — Windows then returns the
    already-loaded module handle instead of re-resolving the search path.
    """

    added: list[str] = []
    if sys.platform != "win32":
        return added
    try:
        import nvidia  # type: ignore[import-not-found]
    except ImportError:
        return added
    bin_dirs: list[Path] = []
    for nvidia_path in getattr(nvidia, "__path__", []):
        nvidia_dir = Path(nvidia_path)
        if not nvidia_dir.is_dir():
            continue
        for sub in nvidia_dir.iterdir():
            bin_dir = sub / "bin"
            if not bin_dir.is_dir():
                continue
            try:
                os.add_dll_directory(str(bin_dir))  # type: ignore[attr-defined]
            except (OSError, AttributeError):
                continue
            bin_dirs.append(bin_dir)
            added.append(str(bin_dir))

    import ctypes

    preloaded: list[str] = []
    for bin_dir in bin_dirs:
        for dll_path in bin_dir.glob("*.dll"):
            try:
                ctypes.WinDLL(str(dll_path))
            except OSError:
                continue
            preloaded.append(dll_path.name)

    if progress and added:
        progress("Added NVIDIA CUDA runtime DLL directories: " + ", ".join(added))
    if progress and preloaded:
        progress(f"Pre-loaded {len(preloaded)} NVIDIA CUDA DLLs into the process.")
    return added


def _load_whisper_model_with_heartbeat(
    *,
    model_cls: object,
    model_name: str,
    device: str,
    compute_type: str,
    progress: ProgressCallback | None,
) -> object:
    """Load a Whisper model while emitting periodic progress messages.

    The faster-whisper constructor can block for a long time during first-run
    Hugging Face downloads or CTranslate2 initialization, so this keeps the GUI
    log alive and gives the user actionable next steps instead of appearing stuck.
    """

    stop = threading.Event()
    started_at = time.monotonic()

    def heartbeat() -> None:
        while not stop.wait(30):
            elapsed_minutes = (time.monotonic() - started_at) / 60
            if progress:
                try:
                    progress(
                        f"Still loading model {model_name} ({elapsed_minutes:0.1f} min elapsed). "
                        "First run may be downloading; if this passes 10-15 min, try model=base/small once."
                    )
                except Exception:  # noqa: BLE001 - a cancel raised here cannot reach the main thread
                    return

    thread: threading.Thread | None = None
    if progress:
        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
    try:
        return model_cls(model_name, device=device, compute_type=compute_type)
    finally:
        stop.set()
        if thread:
            thread.join(timeout=0.2)
        if progress:
            elapsed = time.monotonic() - started_at
            progress(f"Model load step finished after {elapsed:0.1f}s.")


def _ensure_writable_dir(output_dir: Path) -> None:
    """Fail before the long work, not after it, when results cannot be saved."""

    probe = output_dir / f".mh-write-test-{os.getpid()}-{threading.get_ident()}"
    try:
        output_dir.mkdir(parents=True, exist_ok=True)
        probe.write_bytes(b"")
        probe.unlink()
    except OSError as exc:
        raise RuntimeError(f"אי אפשר לשמור בתיקיית הפלט {output_dir}. צריך לבחור תיקייה אחרת.\n({exc})") from exc


class Models:
    """Keeps the model between the files of a queue: loading takes up to a minute."""

    def __init__(self) -> None:
        self._key: tuple[str, str, str] | None = None
        self._model: Any = None

    def get(self, path: Path, rung: Rung, progress: ProgressCallback | None) -> Any:
        key = (str(path), rung.device, rung.compute)
        if self._key != key:
            self.close()  # first: two models at once would not fit
            self._model = _load_whisper_model_with_heartbeat(
                model_cls=_whisper_class(), model_name=str(path), device=rung.device, compute_type=rung.compute, progress=progress
            )
            self._key = key
        return self._model

    def close(self) -> None:
        self._key = self._model = None
        gc.collect()  # CTranslate2 frees the card's memory with the object


def _whisper_class() -> Any:
    if importlib.util.find_spec("faster_whisper") is None:
        requirements_path = Path(__file__).resolve().parents[1] / "requirements.txt"
        raise RuntimeError(
            "ספריית התמלול faster-whisper לא מותקנת. ב-Windows מפעילים את transcriber\\run_web_windows.bat, והיא מותקנת לבד. "
            f"Manual install for this Python: {sys.executable} -m pip install -r {requirements_path}"
        )
    try:
        from faster_whisper import WhisperModel
    except (ImportError, OSError) as exc:
        raise RuntimeError(
            "ספריות התמלול מותקנות אבל לא נטענות. סיבה נפוצה ב-Windows היא רכיב חסר של Microsoft — "
            "צריך להתקין את Visual C++ Redistributable (x64) מ־https://aka.ms/vs/17/release/vc_redist.x64.exe ולנסות שוב. "
            "אם זה לא עזר, מוחקים את התיקייה transcriber\\.venv ומריצים את setup_windows.bat.\n"
            f"({type(exc).__name__}: {exc})"
        ) from exc
    _prime_pyav_audio_namespace()
    return WhisperModel


def make_hint(title: str, terms: Iterable[str]) -> str:
    """Course name and terms, short enough to leave room for the speech itself."""

    out: list[str] = []
    for item in (title, *terms):
        item = " ".join(str(item or "").split())
        if item and item not in out and len(item) <= 60:
            if len(", ".join([*out, item])) > MAX_HINT:
                break
            out.append(item)
    return ", ".join(out)


def _check_space(folder: Path, seconds: float) -> None:
    need = seconds * RATE * 2 + 200 * 2**20
    free = shutil.disk_usage(folder).free
    if free < need:
        raise RuntimeError(
            f"אין מספיק מקום פנוי בדיסק: לתמלול הזה צריך בערך {need / 2**30:0.1f} GB זמניים, ויש {free / 2**30:0.1f} GB. צריך לפנות מקום ולנסות שוב."
        )


def transcribe_file(
    *,
    input_path: Path,
    output_dir: Path | None = None,
    model_name: str = DEFAULT_MODEL,
    language: str = "he",
    device: Device = "auto",
    compute_type: ComputeType = "auto",
    beam_size: int = 5,
    progress: ProgressCallback | None = None,
    on_event: EventCallback | None = None,
    formats: Iterable[str] | None = None,
    title: str = "",
    terms: Sequence[str] = (),
    work_root: Path | None = None,
    checkpoint_ready: Callable[[Checkpoint], None] | None = None,
    models: Models | None = None,
) -> Transcript:
    """Transcribe one recording and write its txt/srt/vtt/json files.

    The work is saved after every chunk. Calling this again with the same
    recording and settings goes on from there, whatever ended the last call.
    """

    log = progress or (lambda message: None)
    tell = on_event or (lambda event: None)
    input_path = Path(input_path).expanduser().resolve()
    if not input_path.is_file():
        raise FileNotFoundError(f"קובץ ההקלטה לא נמצא: {input_path}")
    output_dir = Path(output_dir or input_path.parent / "transcripts").expanduser().resolve()
    _ensure_writable_dir(output_dir)

    rungs = plan_rungs(device, compute_type, beam_size)
    model_name = choose_model(model_name, language=language, gpu=rungs[0].device == "cuda")
    hint = make_hint(title, terms)
    saved = Checkpoint(
        Path(work_root or data_dir() / "work"), input_path, {"model": model_name, "language": language, "beam": beam_size, "hint": hint}
    )
    if checkpoint_ready:
        checkpoint_ready(saved)
    own_models = models is None
    models = models or Models()
    try:
        pieces, seconds, using, notices = _run_chunks(saved, input_path, model_name, rungs, language, hint, models, log, tell)
    except BaseException as exc:
        saved.ended("failed" if isinstance(exc, Exception) and not isinstance(exc, Stopped) else "stopped")
        saved.drop_audio()
        raise
    finally:
        if own_models:
            models.close()

    log("Writing transcript files...")
    paths = write_outputs(
        audio_path=input_path, output_dir=output_dir, model_name=model_name, language=language or saved.language or "unknown",
        duration=seconds, segments=[{"start": p.start, "end": p.end, "text": p.text} for p in pieces], formats=formats,
    )
    saved.remove()
    log(f"Done. Wrote files to {output_dir}")
    return Transcript(paths, pieces, seconds, language or saved.language, model_name, using, notices)


def _run_chunks(
    saved: Checkpoint, source: Path, model_name: str, rungs: list[Rung], language: str, hint: str,
    models: Models, log: ProgressCallback, tell: EventCallback,
) -> tuple[list[Piece], float, str, list[dict[str, str]]]:
    if not saved.audio.exists():
        saved.dir.mkdir(parents=True, exist_ok=True)
        ready = prepare_audio_for_transcription(
            input_path=source, work_dir=saved.dir, progress=log,
            on_time=lambda done, total: tell({"phase": "prepare", "done": done, "total": total}),
            on_duration=lambda seconds: _check_space(saved.dir, seconds),
        )
        ready.replace(saved.audio)
    seconds = wav_seconds(saved.audio)
    if saved.plan is None:
        saved.save_plan([asdict(c) for c in plan_chunks(saved.audio)])
    chunks = [Chunk(**c) for c in saved.plan or []]
    # Another ffmpeg can decode a file a little differently.
    if not chunks or abs(chunks[-1].end - seconds) > 1:
        raise RuntimeError("ההקלטה השתנתה מאז שהתמלול התחיל. ניסיון נוסף יתחיל מחדש.")

    left = [i for i in range(len(chunks)) if i not in saved.done]
    if saved.done:
        log(f"Continuing: {len(saved.done)} of {len(chunks)} parts are already transcribed.")
        tell({"resumed": len(saved.done), "of": len(chunks)})
    notices: list[dict[str, str]] = []

    def notice(why: str, detail: object = "") -> None:
        code = f"cpu-{'card' if why == 'compute' else why}" if rungs[level].device == "cpu" else why
        notices.append({"notice": code, "text": NOTICES[code]})
        log(f"{NOTICES[code]} ({rungs[level]}){f' {detail}' if detail else ''}")
        tell(notices[-1])

    level = _after_deaths(saved, rungs)
    if level:
        notice("died")
    if left:
        tell({"phase": "model", "done": 0, "total": 0})
        model_path = download_model(model_name, progress=log, on_bytes=lambda done, total: tell({"phase": "model", "done": done, "total": total}))
        if rungs[level].device == "cuda":
            _add_nvidia_pip_dll_directories(log)
            log_cuda_diagnostics(log)
    started, audio_done = time.monotonic(), 0.0
    for index in left:
        chunk = chunks[index]
        first, last = chunk.start - chunk.lead, chunk.end + chunk.tail
        samples = read_samples(saved.audio, first, last)
        while True:
            rung = rungs[level]
            saved.trying(chunk=index, rung=str(rung))
            try:
                tell({"phase": "load", "done": 0, "total": 0, "using": str(rung), "model": model_name})
                model = models.get(model_path, rung, log)
                pieces = _one_chunk(model, samples, chunk, rung, language or saved.language, hint, seconds, log, tell, started, audio_done, saved)
                break
            except (Stopped, KeyboardInterrupt):
                raise
            except Exception as exc:  # noqa: BLE001 - sorted out right below
                why = _what_failed(exc)
                down = _next_rung(rungs, level, why) if rung.device == "cuda" or why == "compute" else None
                if down is None:
                    explained = _explain_model_error(exc)
                    if explained:
                        raise explained from exc
                    raise
                models.close()
                saved.ended("fallback")
                level = down
                notice(why, f"{type(exc).__name__}: {exc}"[:200])
        saved.save_chunk(index, [asdict(p) for p in pieces], language or saved.language)
        audio_done += chunk.end - chunk.start

    pieces = merge(chunks, [[Piece(p["start"], p["end"], p["text"], tuple(tuple(w) for w in p["words"])) for p in saved.done[i]] for i in range(len(chunks))])
    return pieces, seconds, str(rungs[level]) if left else "", notices


def _next_rung(rungs: list[Rung], level: int, why: str) -> int | None:
    """The next thing worth trying, None when nothing is."""

    if not why:
        return None
    for i in range(level + 1, len(rungs)):
        # Less memory does not repair a missing driver.
        if why != "card" or rungs[i].device == "cpu":
            return i
    return None


def _after_deaths(saved: Checkpoint, rungs: list[Rung]) -> int:
    """Where to start when earlier attempts ended without a word.

    A broken CUDA library ends the whole process, so nothing can be caught; the
    only trace is an attempt that never said how it ended.
    """

    names = [str(r) for r in rungs]
    level = 0
    for death in saved.deaths:
        if death.get("rung") in names[:-1]:
            level = max(level, names.index(death["rung"]) + 1)
    here = [d for d in saved.deaths if d.get("rung") == names[-1] and d.get("chunk") not in saved.done]
    if len(here) >= 3:
        raise RuntimeError("התמלול נפל שלוש פעמים באותו מקום, כנראה כי אין מספיק זיכרון פנוי במחשב. כדאי לסגור תוכנות אחרות או לבחור מודל קטן יותר (small), ולנסות שוב.")
    return level


def _one_chunk(
    model: Any, samples: Any, chunk: Chunk, rung: Rung, language: str, hint: str, seconds: float,
    log: ProgressCallback, tell: EventCallback, started: float, audio_done: float, saved: Checkpoint,
) -> list[Piece]:
    base = chunk.start - chunk.lead

    def report(position: float) -> None:
        now = audio_done + max(0.0, position - chunk.start)
        spent = time.monotonic() - started
        rest = seconds - position
        # A first guess after half a minute; before that it jumps around.
        eta = rest * spent / now if now > 0 and spent > 30 else None
        tell({"phase": "run", "done": round(position, 1), "total": round(seconds, 1), "eta": eta and round(eta)})

    def listen(words: bool) -> tuple[list[Any], Any]:
        report(chunk.start)
        segments, info = model.transcribe(
            samples,
            language=language or None,
            beam_size=rung.beam,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            # One wrong line must not pull all the next ones along with it.
            condition_on_previous_text=False,
            hotwords=hint or None,
            word_timestamps=words,
        )
        raw = []
        for segment in segments:
            raw.append(segment)
            at = min(chunk.end, max(chunk.start, base + float(segment.end or 0)))
            report(at)
            log(f"[{at / 60:0.1f}/{seconds / 60:0.1f} min] {str(segment.text or '').strip()[:80]}")
        return raw, info

    try:
        # Times of single words cost extra, and only a cut inside speech needs them.
        raw, info = listen(bool(chunk.lead or chunk.tail))
    except RuntimeError as exc:
        if "alignment_heads" not in str(exc):
            raise
        raw, info = listen(False)  # a model converted without them; estimates have to do
    if not language:
        saved.language = getattr(info, "language", "") or ""
    raw = [s for s in raw if str(getattr(s, "text", "") or "").strip()]
    pieces = absolute_pieces(raw, chunk)
    return remove_invented(
        pieces, samples=samples, base=base, hints=hint, doubtful=[float(getattr(s, "no_speech_prob", 0) or 0) > 0.5 for s in raw]
    )
