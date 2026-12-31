"""What the Moodle Hoarder extension can ask for: /ext/...

Everything is a POST with an ``Origin`` of an extension and, except for hello
and pairing, the token of that extension. No answer carries CORS headers, so a
web page can neither send these requests nor read an answer. No request names a
path: files come as the body, and everything else goes by ids made here.
"""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import unquote

from . import __version__
from .pairing import EXTENSION_ORIGIN

if TYPE_CHECKING:
    from .server import AppState, Handler

API_VERSION = 1
MAX_UPLOAD_BYTES = 12 * 2**30
DEFAULT_WAREHOUSE = "מהתוסף"


def route(handler: Handler, action: str) -> None:
    """Answer one request, or raise RequestError with a code the extension knows."""

    from .server import RequestError

    origin = handler.headers.get("Origin", "")
    if not EXTENSION_ORIGIN.fullmatch(origin):
        raise RequestError("forbidden", 403)
    state = handler.state
    given = handler.headers.get("Authorization", "")
    paired = state.pairing.allows(given.removeprefix("Bearer "), origin) if given else False
    if action == "hello":
        handler._send_json({"ok": True, "app": "moodle-hoarder-transcriber", "api": API_VERSION, "version": __version__, "paired": paired})
        return
    if action == "pair":
        token = state.pairing.redeem(str(handler._read_json().get("code", "")).strip(), origin)
        if not token:
            raise RequestError("wrong-code", 403)
        state.append_log("התוסף Moodle Hoarder חובר.")
        state.broadcast()
        handler._send_json({"ok": True, "token": token})
        return
    if not paired:
        raise RequestError("not-paired", 401)
    if action == "add":
        handler._send_json(_add(handler))
        return
    answer = _ACTIONS.get(action)
    if answer is None:
        raise RequestError("unknown", 404)
    handler._send_json({"ok": True, **answer(state, handler._read_json())})


def _text(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _add(handler: Handler) -> dict[str, Any]:
    from .server import RequestError

    try:
        about = json.loads(unquote(handler.headers.get("X-Job", "")))
    except ValueError:
        about = None
    if not isinstance(about, dict) or not about.get("key"):
        raise RequestError("bad-request", 400)
    if handler._body_left > MAX_UPLOAD_BYTES:
        raise RequestError("too-big", 413)
    terms = about.get("terms")
    ext = {
        "key": _text(about["key"], 300),
        "title": _text(about.get("title"), 200),
        "course": _text(about.get("course"), 100),
        "terms": [_text(x, 60) for x in terms[:60]] if isinstance(terms, list) else [],
    }
    state = handler.state
    if old := _find(state, ext["key"]):
        if old["status"] in ("queued", "running", "done"):
            raise RequestError("exists", 409)
        state.remove_file(old["id"])
    warehouse = state.extension_warehouse(ext["course"] or DEFAULT_WAREHOUSE)
    entry = handler._store_upload(warehouse, _text(about.get("name"), 200) or "recording.mp4", ext=ext)
    state.start_warehouse(warehouse["id"])
    return {"ok": True, "id": entry["id"]}


def _jobs_of(state: AppState) -> list[dict[str, Any]]:
    """The files that came from the extension, in the order they will run."""

    order = {warehouse_id: n for n, warehouse_id in enumerate(state.run_ids)}
    ordered = sorted(state.warehouses, key=lambda wh: order.get(wh["id"], len(order)))
    return [f for wh in ordered for f in wh["files"] if f.get("ext") and not f["ext"].get("collected")]


def _find(state: AppState, key: str) -> dict[str, Any] | None:
    with state.lock:
        return next((f for f in _jobs_of(state) if f["ext"]["key"] == key), None)


def _jobs(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    with state.lock:
        on = {f["id"] for wh in state.warehouses if wh["id"] in state.run_ids for f in wh["files"]}
        return {"running": state.active_file_id or "", "jobs": [
            {
                # The user can take a whole warehouse off the queue on the page.
                "id": f["id"], "key": f["ext"]["key"], "status": "stopped" if f["status"] == "queued" and f["id"] not in on else f["status"], "phase": f.get("phase", ""), "progress": round(f.get("progress", 0), 1),
                "eta": f.get("eta"), "notice": f.get("notice", ""), "using": f.get("using", ""), "error": f.get("error", ""),
            }
            for f in _jobs_of(state)
        ]}


def _status(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    from .server import DATA_DIR
    from .engine import plan_rungs
    from .model_manager import MODEL_GB, cached_model, choose_model

    settings = state.settings
    missing = state.missing
    answer: dict[str, Any] = {"missing": missing, "free": shutil.disk_usage(DATA_DIR).free}
    if not missing:
        gpu = plan_rungs(settings["device"], settings["compute_type"], 1)[0].device == "cuda"
        model = choose_model(settings["model"], language=settings["language"], gpu=gpu)
        answer |= {"model": model, "gpu": gpu, "downloaded": cached_model(model) is not None, "download": MODEL_GB.get(model, 0) * 1e9}
    return answer


def _result(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    from .server import RequestError, results_dir

    entry = state.extension_file(str(data.get("id", "")))
    if entry is None or entry["status"] != "done":
        raise RequestError("not-found", 404)
    try:
        # The id is one of ours by now, so this is a name we made.
        return json.loads((results_dir() / f"{entry['id']}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise RequestError("not-found", 404) from exc


def _collected(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    from .server import results_dir

    entry = state.extension_file(str(data.get("id", "")))
    if entry is not None:
        with state.lock:
            entry["ext"]["collected"] = True
        (results_dir() / f"{entry['id']}.json").unlink(missing_ok=True)
        state.save()
    return {}


def _cancel(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    entry = state.extension_file(str(data.get("id", "")))
    if entry is not None:
        state.cancel_file(entry["id"], remove=True)
    return {}


def _retry(state: AppState, data: dict[str, Any]) -> dict[str, Any]:
    from .server import RequestError

    entry = state.extension_file(str(data.get("id", "")))
    if entry is None or not entry["path"] or not Path(entry["path"]).is_file():
        raise RequestError("not-found", 404)
    warehouse = state.warehouse_of(entry["id"])
    if entry["status"] in ("error", "stopped") and warehouse:
        with state.lock:
            entry["status"] = "queued"
        state.start_warehouse(warehouse["id"])
    return {}


_ACTIONS = {"status": _status, "jobs": _jobs, "result": _result, "collected": _collected, "cancel": _cancel, "retry": _retry}


def forget_old_results(folder: Path, *, days: float = 30) -> None:
    try:
        for path in folder.glob("*.json"):
            if time.time() - path.stat().st_mtime > days * 86400:
                path.unlink(missing_ok=True)
    except OSError:
        pass  # best effort
