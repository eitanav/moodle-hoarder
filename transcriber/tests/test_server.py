import http.client
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]

from mh_transcriber import extension_api, server, worker
from mh_transcriber.engine import Stopped
from speech import make_recording


def _wait_idle(state, timeout=5.0):
    """Block until the queue is empty."""

    deadline = time.monotonic() + timeout
    while state._thread is not None and time.monotonic() < deadline:
        time.sleep(0.02)


class FakeWorker:
    """In place of the process of worker.py. ``work(job, on_event)`` returns the segments."""

    def __init__(self, work=lambda job, on_event: [{"start": 0, "end": 1, "text": "שלום"}]):
        self.work, self.jobs, self.stopped, self.closed = work, [], threading.Event(), 0

    def ready(self):
        self.stopped.clear()

    def stop(self):
        self.stopped.set()

    def close(self):
        self.closed += 1

    def run(self, job, *, on_log, on_event):
        from mh_transcriber.formatters import write_outputs

        self.jobs.append(job)
        on_log("עובד")
        segments = self.work(job, on_event)
        if self.stopped.is_set():
            raise Stopped()
        paths = write_outputs(
            audio_path=Path(job["input_path"]), output_dir=Path(job["output_dir"]), model_name="m", language="he", segments=segments, formats=job["formats"],
        )
        return {"paths": {k: str(v) for k, v in paths.items()}, "segments": segments, "duration": 1, "language": "he", "model": "m"}


class ServerHelpersTest(unittest.TestCase):
    def test_safe_filename(self):
        self.assertEqual(server._safe_filename("../../etc/passwd"), "passwd")
        self.assertEqual(server._safe_filename("a/b/c lecture.mp4"), "c lecture.mp4")
        self.assertTrue(server._safe_filename("") .startswith("file-"))

    def test_safe_filename_windows_rules(self):
        self.assertTrue(server._safe_filename("..").startswith("file-"))
        self.assertEqual(server._safe_filename("a\r\nb.mp4"), "ab.mp4")
        self.assertEqual(server._safe_filename("CON.mp4"), "_CON.mp4")
        self.assertEqual(server._safe_filename("lecture. "), "lecture")
        self.assertEqual(server._safe_filename(quote("הרצאה 100%.mp4")), "הרצאה 100%.mp4")
        long_name = server._safe_filename("א" * 300 + ".mp4")
        self.assertEqual(len(long_name), 120)
        self.assertTrue(long_name.endswith(".mp4"))

    def test_safe_folder(self):
        self.assertEqual(server._safe_folder("Intro / 101"), "Intro _ 101")
        self.assertEqual(server._safe_folder(""), "warehouse")
        self.assertEqual(server._safe_folder(".."), "warehouse")
        self.assertEqual(server._safe_folder("nul"), "_nul")

    def test_percent(self):
        self.assertEqual(server._percent({"phase": "prepare", "done": 5, "total": 10}), 2.5)
        self.assertEqual(server._percent({"phase": "run", "done": 5, "total": 10}), 52.5)
        self.assertEqual(server._percent({"phase": "run", "done": 11, "total": 10}), 100)
        # The model download must not fill the bar of the file.
        self.assertIsNone(server._percent({"phase": "model", "done": 1, "total": 2}))
        self.assertIsNone(server._percent({"phase": "run", "done": 1, "total": 0}))

    def test_ensure_dependencies_does_not_relaunch_when_sentinel_set(self):
        import os

        # With the re-exec sentinel set, ensure_dependencies must never try to
        # relaunch or exit, even if the libraries are missing in this Python.
        os.environ["MH_TR_REEXEC"] = "1"
        try:
            self.assertIsNone(server.ensure_dependencies())
        finally:
            os.environ.pop("MH_TR_REEXEC", None)


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self._tmpdir())
        # Redirect persistence + workspaces away from the real home dir.
        server.DATA_DIR = self.tmp
        server.WORKSPACES_DIR = self.tmp / "workspaces"
        server.STATE_PATH = self.tmp / "state.json"
        server.WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
        self.state = server.AppState()
        self.worker = self.state.worker = FakeWorker()

    def _tmpdir(self):
        import tempfile

        d = tempfile.mkdtemp(prefix="mh-server-test-")
        self.addCleanup(lambda: __import__("shutil").rmtree(d, ignore_errors=True))
        return d

    def _add_warehouse_with_file(self):
        src = self.tmp / "lecture.mp4"
        src.write_bytes(b"fake")
        wh = {
            "id": "wh1",
            "name": "course",
            "created_at": "now",
            "output_dir": str(self.tmp / "out"),
            "files": [{
                "id": "f1", "name": "lecture.mp4", "path": str(src), "size": 4,
                "status": "queued", "progress": 0, "message": "", "outputs": {}, "error": "",
            }],
        }
        self.state.warehouses.append(wh)
        return wh

    def test_queue_success(self):
        wh = self._add_warehouse_with_file()
        self.state.settings["formats"] = ["txt"]
        self.assertTrue(self.state.start_warehouse("wh1")[0])
        _wait_idle(self.state)

        f = wh["files"][0]
        self.assertEqual((f["status"], f["progress"]), ("done", 100))
        # The output folder gets a subfolder for each warehouse.
        self.assertEqual(f["outputs"], {"txt": str(self.tmp / "out" / "course" / "lecture.txt")})
        self.assertEqual((self.worker.jobs[0]["formats"], self.worker.jobs[0]["title"]), (["txt"], "course"))
        self.assertEqual(self.worker.closed, 1)
        self.assertTrue((self.tmp / "lecture.mp4").exists(), "only our own copies are deleted")

    def test_queue_error_is_isolated(self):
        def boom(job, on_event):
            raise RuntimeError("no model")

        self.worker.work = boom
        wh = self._add_warehouse_with_file()
        with mock.patch.object(server.traceback, "print_exc"):
            self.state.start_warehouse("wh1")
            _wait_idle(self.state)
        self.assertEqual(wh["files"][0]["status"], "error")
        self.assertIn("no model", wh["files"][0]["error"])
        self.assertIsNone(self.state.active_warehouse_id)

    def test_start_without_pending(self):
        wh = self._add_warehouse_with_file()
        wh["files"][0]["status"] = "done"
        self.assertFalse(self.state.start_warehouse("wh1")[0])

    def _two_warehouses(self):
        """wh1 with f1 (running, waits for a stop) and f2, wh2 with g1."""

        started = threading.Event()

        def work(job, on_event):
            on_event({"phase": "run", "done": 1, "total": 2, "eta": 60})
            started.set()
            if job["title"] == "course":
                self.worker.stopped.wait(5)
            return []

        self.worker.work = work
        first = self._add_warehouse_with_file()
        first["files"].append(dict(first["files"][0], id="f2"))
        second = {**first, "id": "wh2", "name": "other", "files": [dict(first["files"][0], id="g1")]}
        self.state.warehouses.append(second)
        self.state.start_warehouse("wh1")
        self.assertTrue(started.wait(5))
        return first, second

    def test_second_warehouse_waits_and_stopping_the_first_lets_it_run(self):
        first, second = self._two_warehouses()
        ok, message = self.state.start_warehouse("wh2")
        self.assertTrue(ok and "אחרי" in message)
        self.assertEqual([j["title"] for j in self.worker.jobs], ["course"], "two runs at the same time")
        self.assertEqual((first["files"][0]["eta"], first["files"][0]["progress"]), (60, 52.5))
        self.state.request_stop()
        _wait_idle(self.state)
        self.assertEqual([f["status"] for f in first["files"]], ["stopped", "queued"])
        self.assertEqual(second["files"][0]["status"], "done")

    def test_cancel_one_file_goes_on_with_the_next(self):
        first, _ = self._two_warehouses()
        first["files"].append(dict(first["files"][1], id="f3"))
        self.assertTrue(self.state.cancel_file("f3"))
        self.assertTrue(self.state.cancel_file("f1"))
        deadline = time.monotonic() + 5
        while self.state.active_file_id != "f2" and time.monotonic() < deadline:
            time.sleep(0.01)
        self.state.cancel_file("f2", remove=True)
        _wait_idle(self.state)
        self.assertEqual([(f["id"], f["status"]) for f in first["files"]], [("f1", "stopped"), ("f3", "stopped")])
        self.assertFalse(self.state.cancel_file("nothing"))

    def test_stop_while_idle_does_not_affect_the_next_run(self):
        self.state.request_stop()
        wh = self._add_warehouse_with_file()
        self.state.start_warehouse("wh1")
        _wait_idle(self.state)
        self.assertEqual(wh["files"][0]["status"], "done")

    def test_queue_continues_after_the_window_was_closed(self):
        first, _ = self._two_warehouses()
        self.state.start_warehouse("wh2")
        state = server.AppState.load()  # as it was on the disk at that moment
        self.assertEqual(state.run_ids, ["wh1", "wh2"])
        state.worker = FakeWorker()
        state.resume_queue()
        _wait_idle(state)
        self.assertEqual([f["status"] for wh in state.warehouses for f in wh["files"]], ["done"] * 3)
        self.state.request_stop()
        self.state.request_stop("wh2")
        _wait_idle(self.state)

    def test_failed_save_does_not_break_the_queue(self):
        wh = self._add_warehouse_with_file()
        with mock.patch.object(server, "_replace_file", side_effect=PermissionError(13, "locked")):
            self.state.start_warehouse("wh1")
            _wait_idle(self.state)
        self.assertEqual(wh["files"][0]["status"], "done")
        self.assertTrue(any("שמירת המצב נכשלה" in line for line in self.state.log))

    def test_parallel_saves(self):
        self._add_warehouse_with_file()
        errors = []

        def work():
            for _ in range(30):
                self.state.save()
                try:
                    json.loads(server.STATE_PATH.read_text(encoding="utf-8"))
                except ValueError as exc:
                    errors.append(exc)

        threads = [threading.Thread(target=work) for _ in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual([line for line in self.state.log if "נכשלה" in line], [])

    def test_damaged_state_is_kept_aside(self):
        for content in ('{"settings": {', "[]"):
            server.STATE_PATH.write_text(content, encoding="utf-8")
            state = server.AppState.load()
            self.assertEqual(state.warehouses, [])
            state.save()
            self.assertEqual((self.tmp / "state.damaged.json").read_text(encoding="utf-8"), content)

    def test_reload_keeps_results_and_errors(self):
        wh = self._add_warehouse_with_file()
        first = wh["files"][0]
        gone = str(self.tmp / "gone.mp4")
        wh["files"] = [
            dict(first, id="a", status="done", path=gone, outputs={"txt": "x.txt"}),
            dict(first, id="b", status="queued", path=gone),
            dict(first, id="c", status="error", error="no model"),
            dict(first, id="d", status="running"),
            dict(first, id="e", status="missing"),
        ]
        self.state.save()
        files = server.AppState.load().warehouses[0]["files"]
        self.assertEqual([f["status"] for f in files], ["done", "missing", "error", "queued", "queued"])
        self.assertEqual(files[0]["outputs"], {"txt": "x.txt"})
        self.assertEqual(files[2]["error"], "no model")


    def test_abandoned_uploads_are_deleted(self):
        long_ago = time.time() - 15 * 86400
        wh = self._add_warehouse_with_file()
        first, wh["files"] = wh["files"][0], []
        for name in ("waiting", "forgotten", "done"):
            folder = server.WORKSPACES_DIR / "wh1" / name
            folder.mkdir(parents=True)
            (folder / "a.mp4").write_bytes(b"x")
            wh["files"].append(dict(first, id=name, path=str(folder / "a.mp4"), status="done" if name == "done" else "error"))
        os.utime(server.WORKSPACES_DIR / "wh1" / "forgotten", (long_ago, long_ago))
        (server.WORKSPACES_DIR / "wh1" / "cut-off").mkdir()
        (server.WORKSPACES_DIR / "gone" / "x").mkdir(parents=True)
        wh["files"].append(first)  # not a copy of ours, never touched
        self.state.save()
        files = server.AppState.load().warehouses[0]["files"]
        self.assertEqual([(f["id"], f["status"]) for f in files], [("waiting", "error"), ("forgotten", "missing"), ("done", "done"), ("f1", "queued")])
        self.assertIn("14", files[1]["error"])
        self.assertEqual([str(p.relative_to(server.WORKSPACES_DIR)) for p in server.WORKSPACES_DIR.glob("*/*")], [os.path.join("wh1", "waiting")])
        self.assertEqual([p.name for p in server.WORKSPACES_DIR.iterdir()], ["wh1"])
        self.assertTrue(Path(first["path"]).exists())

    def test_old_settings(self):
        server.STATE_PATH.write_text(json.dumps({"settings": {"model": "large-v3-turbo", "device": "cuda", "preprocess_audio": True}}), encoding="utf-8")
        settings = server.AppState.load().settings
        self.assertEqual((settings["model"], settings["device"], "preprocess_audio" in settings), ("auto", "cuda", False))
        server.STATE_PATH.write_text(json.dumps({"rev": 1, "settings": {"model": "large-v3-turbo"}}), encoding="utf-8")
        self.assertEqual(server.AppState.load().settings["model"], "large-v3-turbo")


class HttpTest(unittest.TestCase):
    """The real server on a free port, with a stand-in for the transcription process."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        for patcher in (
            mock.patch.object(server, "DATA_DIR", self.tmp),
            mock.patch.object(server, "WORKSPACES_DIR", self.tmp / "workspaces"),
            mock.patch.object(server, "STATE_PATH", self.tmp / "state.json"),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.httpd, self.state = server.create_server("127.0.0.1", 0)
        self.addCleanup(self.httpd.server_close)
        self.port = self.httpd.server_address[1]
        self.state.settings["output_dir"] = str(self.tmp / "out")
        self.state.worker = FakeWorker()
        thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(self.httpd.shutdown)

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            if isinstance(body, dict):
                body = json.dumps(body)
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            data = response.read()
            if response.headers.get("Content-Type", "").startswith("application/json"):
                data = json.loads(data)
            return response.status, data, response.headers
        finally:
            connection.close()

    def new_warehouse(self, name="קורס"):
        return self.request("POST", "/api/warehouses", {"name": name})[1]["warehouse"]

    def upload(self, warehouse, name, body=b"data"):
        return self.request("POST", f"/api/warehouses/{warehouse['id']}/files", body, {"X-Filename": quote(name)})

    def test_static_files(self):
        self.assertEqual(self.request("GET", "/")[0], 200)
        # The Windows registry can map .js to text/plain.
        with mock.patch.object(server.mimetypes, "guess_type", return_value=("text/plain", None)):
            headers = self.request("GET", "/static/app.js")[2]
        self.assertEqual(headers["Content-Type"], "text/javascript; charset=utf-8")
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        for path in ("/static/../server.py", "/static/%2e%2e/server.py", "/static//etc/passwd", "/static/"):
            self.assertEqual(self.request("GET", path)[0], 404, path)

    def test_requests_from_other_sites_are_refused(self):
        own = f"127.0.0.1:{self.port}"
        refused = [
            {"Host": f"evil.example:{self.port}"},  # DNS rebinding
            {"Host": "127.0.0.1"},
            {"Origin": "https://evil.example"},
            {"Origin": "null"},
            {"Origin": f"http://127.0.0.1:{self.port + 1}"},  # another local program
            {"Sec-Fetch-Site": "cross-site"},
        ]
        with mock.patch.object(server, "open_in_file_manager") as opened:
            for headers in refused:
                headers = {"Content-Type": "text/plain", **headers}
                for method, path in (
                    ("GET", "/api/state"),
                    ("POST", "/api/settings"),
                    ("POST", "/api/open-folder"),
                    ("DELETE", "/api/warehouses/x"),
                ):
                    status, data, _ = self.request(method, path, {"theme": "dark", "path": "/"}, headers)
                    self.assertEqual((status, data["ok"]), (403, False), (method, path, headers))
            opened.assert_not_called()
        self.assertEqual(self.state.settings["theme"], "system")

        for headers in (
            {},
            {"Origin": f"http://{own}", "Sec-Fetch-Site": "same-origin"},
            {"Host": f"localhost:{self.port}", "Origin": f"http://localhost:{self.port}"},
        ):
            self.assertEqual(self.request("POST", "/api/settings", {"theme": "dark"}, headers)[0], 200, headers)
        # Following a link to the page itself is fine.
        self.assertEqual(self.request("GET", "/", headers={"Sec-Fetch-Site": "cross-site"})[0], 200)

    def test_open_folder_never_opens_a_file(self):
        program = self.tmp / "program.exe"
        program.write_bytes(b"")
        with mock.patch.object(server.sys, "platform", "linux"), mock.patch.object(server.subprocess, "Popen") as popen:
            self.assertTrue(server.open_in_file_manager(str(program)))
        self.assertEqual(popen.call_args.args[0], ["xdg-open", str(self.tmp)])

    def test_upload_transcribe_and_download_with_hebrew_names(self):
        warehouse = self.new_warehouse()
        for name in ("הרצאה 12.3.mp4", "הרצאה 12.4.mp4", "100%25.mp4"):
            self.assertEqual(self.upload(warehouse, name)[0], 200)
        self.assertEqual(self.request("POST", f"/api/warehouses/{warehouse['id']}/start")[0], 200)
        _wait_idle(self.state)
        files = self.request("GET", "/api/state")[1]["warehouses"][0]["files"]
        self.assertEqual([f["status"] for f in files], ["done"] * 3)
        self.assertEqual(self.uploaded_files(), [], "the copies are not needed any more")
        for entry in files:
            path = entry["outputs"]["srt"]
            status, data, headers = self.request("GET", "/api/download?path=" + quote(path))
            self.assertEqual(status, 200)
            self.assertIn("שלום", data.decode("utf-8"))
            self.assertIn("filename*=UTF-8''" + quote(Path(path).name, safe=""), headers["Content-Disposition"])

        Path(files[0]["outputs"]["txt"]).unlink()
        status, data, _ = self.request("GET", "/api/download?path=" + quote(files[0]["outputs"]["txt"]))
        self.assertEqual(status, 404)
        self.assertIn("לא נמצא", data["error"])
        self.assertEqual(self.request("GET", "/api/download?path=/etc/passwd")[0], 403)
        self.assertEqual(self.request("GET", "/api/download?path=" + quote(str(self.tmp / "state.json")))[0], 403)

    def test_same_recording_name_gets_a_number(self):
        warehouse = self.new_warehouse()
        names = [self.upload(warehouse, name)[1]["file"]["name"] for name in ("video.mp4", "video.mp4", "VIDEO.m4a")]
        self.assertEqual(names, ["video.mp4", "video (2).mp4", "VIDEO (3).m4a"])

    def test_same_warehouse_name(self):
        first, second = self.new_warehouse("קורס"), self.new_warehouse("קורס")
        self.assertEqual(second["name"], "קורס (2)")
        rename = f"/api/warehouses/{second['id']}/rename"
        self.assertEqual(self.request("POST", rename, {"name": first["name"]})[0], 409)
        self.assertEqual(self.request("POST", rename, {"name": second["name"], "output_dir": '"C:\\x"'})[0], 200)
        self.assertEqual(self.state.warehouse(second["id"])["output_dir"], "C:\\x")
        long_names = {self.new_warehouse("א" * 200)["name"] for _ in range(3)}
        self.assertEqual(len({server._safe_folder(name) for name in long_names}), 3)

    def uploaded_files(self):
        # os.walk() tolerates folders that the server deletes meanwhile.
        return [name for _, _, names in os.walk(self.tmp / "workspaces") for name in names]

    def wait_for_uploads(self, expected):
        deadline = time.monotonic() + 5
        while self.uploaded_files() != expected and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertEqual(self.uploaded_files(), expected)

    def test_cut_off_upload_is_discarded(self):
        warehouse = self.new_warehouse()
        with socket.create_connection(("127.0.0.1", self.port)) as connection:
            connection.sendall(
                f"POST /api/warehouses/{warehouse['id']}/files HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n"
                "X-Filename: a.mp4\r\nContent-Length: 1000000\r\n\r\npartial".encode()
            )
            self.wait_for_uploads([server.UPLOAD_PART_NAME])
        self.wait_for_uploads([])
        self.assertEqual(self.state.warehouses[0]["files"], [])

    def test_upload_errors(self):
        warehouse = self.new_warehouse()
        self.assertEqual(self.upload(warehouse, "a.mp4", b"")[0], 400)
        self.assertEqual(self.upload({"id": "missing"}, "a.mp4", b"x" * 3_000_000)[0], 404)
        full = mock.Mock(free=1000)
        with mock.patch.object(server.shutil, "disk_usage", return_value=full):
            status, data, _ = self.upload(warehouse, "a.mp4", b"x" * 3_000_000)
            asked = self.request("POST", "/api/space", {"size": 10**9})
        self.assertEqual((status, asked[0]), (507, 507))
        self.assertIn("מקום פנוי", data["error"])
        self.assertIn("1.4 GB", asked[1]["error"])
        self.assertEqual(self.request("POST", "/api/space", {"size": 5})[0], 200)
        for length in ("abc", "-1"):
            path = f"/api/warehouses/{warehouse['id']}/files"
            self.assertEqual(self.request("POST", path, None, {"Content-Length": length})[0], 400)
        self.assertEqual(self.request("POST", "/api/settings", b"x" * 2_000_000)[0], 413)
        self.wait_for_uploads([])

    def test_unexpected_error_is_answered(self):
        with mock.patch.object(server.AppState, "public_state", side_effect=RuntimeError("boom")), mock.patch.object(
            server.traceback, "print_exc"
        ):
            status, data, _ = self.request("GET", "/api/state")
        self.assertEqual(status, 500)
        self.assertIn("boom", data["error"])

    def test_events_stream(self):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(connection.close)
        connection.request("GET", "/api/events")
        response = connection.getresponse()
        self.assertEqual(json.loads(response.readline()[len(b"data: "):])["warehouses"], [])
        response.readline()
        self.new_warehouse("חדש")
        self.assertEqual(json.loads(response.readline()[len(b"data: "):])["warehouses"][0]["name"], "חדש")

    def test_second_copy_opens_the_running_one(self):
        with mock.patch.object(server, "ensure_dependencies"), mock.patch.object(server.webbrowser, "open") as opened:
            self.assertEqual(server.main(["--port", str(self.port)]), 0)
            opened.assert_called_once_with(f"http://127.0.0.1:{self.port}/")

    def test_port_taken_by_another_program(self):
        with socket.create_server(("127.0.0.1", 0)) as other, mock.patch.object(
            server, "ensure_dependencies"
        ), mock.patch.object(server, "_is_our_server", return_value=False), mock.patch("builtins.print") as printed:
            port = other.getsockname()[1]
            self.assertEqual(server.main(["--port", str(port), "--no-browser"]), 1)
        self.assertIn(f"--port {port + 1}", " ".join(str(call) for call in printed.call_args_list))

    def test_debug_report(self):
        report = self.request("POST", "/api/debug-report")[1]
        self.assertEqual(report["settings"]["model"], "auto")

    # ----- The extension ---------------------------------------------------
    EXTENSION = "chrome-extension://" + "a" * 32

    def ext(self, action, body=None, *, token="", origin=EXTENSION, **headers):
        extra = {"Authorization": f"Bearer {token}"} if token else {}
        return self.request("POST", f"/ext/{action}", body if body is not None else {}, {"Origin": origin, **extra, **headers})

    def pair(self, origin=EXTENSION):
        code = self.request("POST", "/api/pair")[1]["code"]
        return self.ext("pair", {"code": code}, origin=origin)[1]["token"]

    def add(self, token, body=b"media", **about):
        return self.ext("add", body, token=token, **{"X-Job": quote(json.dumps({"key": "rec1", "name": "הרצאה 1.mp4", **about}))})

    def test_only_a_paired_extension_gets_in(self):
        token = self.pair()
        self.assertGreater(len(token), 40)
        self.assertNotIn(token, (self.tmp / "pairing.json").read_text())
        self.assertEqual(self.ext("jobs", token=token)[0], 200)
        self.assertEqual(self.ext("hello")[1]["paired"], False)
        self.assertEqual(self.ext("hello", token=token)[1]["paired"], True)
        other = "chrome-extension://" + "b" * 32
        for action in ("status", "jobs", "result", "cancel", "add", "retry", "collected", "nonsense"):
            self.assertEqual(self.ext(action)[0], 401, action)
            self.assertEqual(self.ext(action, token=token + "x")[0], 401, action)
            self.assertEqual(self.ext(action, token=token, origin=other)[0], 401, action)
        # Other web pages, our own page, DNS rebinding and no Origin at all.
        for origin in ("https://evil.example", "null", f"http://127.0.0.1:{self.port}", "chrome-extension://x", self.EXTENSION + ".evil.example"):
            status, data, headers = self.ext("jobs", token=token, origin=origin)
            self.assertEqual((status, data["error"]), (403, "forbidden"), origin)
            self.assertIsNone(headers["Access-Control-Allow-Origin"])
        self.assertEqual(self.request("POST", "/ext/jobs", {}, {"Authorization": f"Bearer {token}"})[0], 403)
        self.assertEqual(self.ext("jobs", token=token, Host=f"evil.example:{self.port}")[0], 403)
        self.assertEqual(self.request("GET", "/ext/jobs", headers={"Origin": self.EXTENSION, "Authorization": f"Bearer {token}"})[0], 404)
        self.assertEqual(self.request("OPTIONS", "/ext/jobs", headers={"Origin": self.EXTENSION})[0], 501)
        # An extension must not reach what belongs to the page, such as the code.
        for path in ("/api/pair", "/api/settings", "/api/open-folder"):
            self.assertEqual(self.request("POST", path, {}, {"Origin": self.EXTENSION, "Authorization": f"Bearer {token}"})[0], 403)
        self.request("POST", "/api/unpair")
        self.assertEqual(self.ext("jobs", token=token)[0], 401)

    def test_pairing_survives_a_restart_and_code_ends(self):
        token = self.pair()
        self.assertTrue(server.Pairing(self.tmp / "pairing.json").allows(token, self.EXTENSION))
        self.assertEqual(self.ext("pair", {"code": ""})[0], 403)
        code = self.request("POST", "/api/pair")[1]["code"]
        wrong = f"{(int(code) + 1) % 10**6:06}"
        for _ in range(5):
            self.assertEqual(self.ext("pair", {"code": wrong})[1]["error"], "wrong-code")
        self.assertEqual(self.ext("pair", {"code": code})[0], 403, "guessing must end the code")
        code = self.request("POST", "/api/pair")[1]["code"]
        self.assertEqual(self.ext("pair", {"code": code})[0], 200)
        self.assertEqual(self.ext("pair", {"code": code})[0], 403, "a code works once")
        code = self.request("POST", "/api/pair")[1]["code"]
        with mock.patch("mh_transcriber.pairing.time.monotonic", return_value=time.monotonic() + 601):
            self.assertEqual(self.ext("pair", {"code": code})[0], 403)

    def test_job_of_the_extension(self):
        token = self.pair()
        status, added, _ = self.add(token, course="פיזיולוגיה", title="כליה", terms=["נפרון", "גלומרולוס"])
        self.assertEqual(status, 200)
        _wait_idle(self.state)
        job = self.ext("jobs", token=token)[1]["jobs"][0]
        self.assertEqual((job["id"], job["key"], job["status"], job["progress"]), (added["id"], "rec1", "done", 100))
        self.assertEqual((self.state.worker.jobs[0]["title"], self.state.worker.jobs[0]["terms"]), ("פיזיולוגיה", ["נפרון", "גלומרולוס"]))
        self.assertEqual(self.add(token)[1]["error"], "exists")
        result = self.ext("result", {"id": added["id"]}, token=token)[1]
        self.assertEqual(result["segments"][0]["text"], "שלום")
        self.ext("collected", {"id": added["id"]}, token=token)
        self.assertEqual(self.ext("jobs", token=token)[1]["jobs"], [])
        self.assertEqual(self.ext("result", {"id": added["id"]}, token=token)[0], 404)
        self.assertEqual(list((self.tmp / "results").iterdir()), [])
        self.assertEqual(self.uploaded_files(), [])
        # The files on the disk stay, and so does the row on the page.
        self.assertTrue((self.tmp / "out" / "פיזיולוגיה" / "הרצאה 1.srt").exists())

    def test_extension_sees_and_touches_only_its_own_files(self):
        token = self.pair()
        warehouse = self.new_warehouse("פיזיולוגיה")
        mine = self.upload(warehouse, "private.mp4")[1]["file"]["id"]
        for action in ("result", "cancel", "collected", "retry"):
            for bad in (mine, "../../state", "", None, {"a": 1}):
                self.ext(action, {"id": bad}, token=token)
        self.assertEqual([f["id"] for f in self.state.warehouse(warehouse["id"])["files"]], [mine])
        self.add(token, course="פיזיולוגיה")
        _wait_idle(self.state)
        self.assertEqual([wh["name"] for wh in self.state.warehouses], ["פיזיולוגיה", "פיזיולוגיה (2)"])
        self.assertEqual(self.state.warehouses[0]["files"][0]["status"], "queued", "not started by the user")

    def test_cancel_and_retry_from_the_extension(self):
        token = self.pair()
        running = threading.Event()

        def work(job, on_event):
            on_event({"notice": "cpu-memory", "text": "..."})
            running.set()
            self.state.worker.stopped.wait(5)
            return []

        self.state.worker.work = work
        first = self.add(token)[1]["id"]
        second = self.add(token, key="rec2")[1]["id"]
        self.assertTrue(running.wait(5))
        jobs = self.ext("jobs", token=token)[1]
        self.assertEqual((jobs["running"], [j["status"] for j in jobs["jobs"]], jobs["jobs"][0]["notice"]), (first, ["running", "queued"], "cpu-memory"))
        self.ext("cancel", {"id": second}, token=token)
        self.ext("cancel", {"id": first}, token=token)
        _wait_idle(self.state)
        self.assertEqual(self.ext("jobs", token=token)[1]["jobs"], [])
        self.wait_for_uploads([])

        def boom(job, on_event):
            raise RuntimeError("no model")

        self.state.worker.work = boom
        with mock.patch.object(server.traceback, "print_exc"):
            third = self.add(token)[1]["id"]
            _wait_idle(self.state)
        self.assertEqual(self.ext("jobs", token=token)[1]["jobs"][0]["error"], "no model")
        self.state.worker = FakeWorker()
        self.assertEqual(self.ext("retry", {"id": third}, token=token)[0], 200)
        _wait_idle(self.state)
        self.assertEqual(self.ext("jobs", token=token)[1]["jobs"][0]["status"], "done")

    def test_bad_requests_of_the_extension(self):
        token = self.pair()
        self.assertEqual(self.ext("add", b"x", token=token)[0], 400)
        for job in ("%", quote("[]"), quote('{"name": "a"}')):
            self.assertEqual(self.ext("add", b"x", token=token, **{"X-Job": job})[0], 400)
        with mock.patch.object(extension_api, "MAX_UPLOAD_BYTES", 3):
            self.assertEqual(self.add(token)[0], 413)
        self.assertEqual(self.ext("jobs", b"x" * 2_000_000, token=token)[0], 413)
        name = self.add(token, name="../../../evil.mp4", course="../..", terms="x" * 9999)
        self.assertEqual(name[0], 200)
        _wait_idle(self.state)
        outside = [p for p in (self.tmp / "out").rglob("*") if p.is_file() and self.tmp / "out" not in p.resolve().parents]
        self.assertEqual(outside, [])
        self.assertTrue(any(p.name == "evil.srt" for p in (self.tmp / "out").rglob("*")))


class WorkerTest(unittest.TestCase):
    """The real process, with the fake model of fake/."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.source = self.tmp / "a.wav"
        self.said = make_recording(self.source, 60)
        patcher = mock.patch.dict(os.environ, {"PYTHONPATH": str(HERE / "fake"), "HOME": str(self.tmp), "USERPROFILE": str(self.tmp)})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.worker = worker.Worker()
        self.addCleanup(self.worker.close)
        self.events, self.lines = [], []

    def _run(self, on_event=None, **fake):
        os.environ["MH_FAKE"] = json.dumps(fake)

        def event(e):
            self.events.append(e)
            if on_event:
                on_event(e)

        job = {"input_path": str(self.source), "output_dir": str(self.tmp / "out"), "formats": ["json"]}
        return self.worker.run(job, on_log=self.lines.append, on_event=event)

    def _words(self, result):
        return [w for s in result["segments"] for w in s["text"].split()]

    def test_crash_of_the_process_is_survived(self):
        result = self._run(gpus=1, die=5)
        self.assertEqual(self._words(result), [w for w, *_ in self.said])
        self.assertEqual([e["notice"] for e in self.events if "notice" in e][-1], "cpu-died")
        self.assertEqual(sum("ended by itself" in line for line in self.lines), 4)

    def test_process_that_cannot_even_start(self):
        with mock.patch.object(worker.sys, "executable", "/bin/false" if os.path.exists("/bin/false") else sys.executable + "-missing"):
            with self.assertRaises((RuntimeError, OSError)) as caught:
                self._run()
        self.assertIn("setup_windows", str(caught.exception))

    def test_stop_and_a_second_file_in_the_same_process(self):
        self.worker.ready()
        with self.assertRaises(Stopped):
            self._run(lambda e: self.worker.stop() if e.get("phase") == "run" else None, slow=0.2)
        process = self.worker._process
        self.worker.ready()
        self.assertEqual(len(self._words(self._run())), 60)
        self.assertIs(self.worker._process, process)
        self.worker.close()
        self.assertIsNotNone(process.poll())

    def test_stop_deep_inside_the_model(self):
        self.worker.ready()
        with mock.patch.object(worker, "STOP_SECONDS", 0.3), self.assertRaises(Stopped):
            self._run(lambda e: self.worker.stop() if e.get("phase") == "run" else None, slow=30)
        self.worker.ready()
        self.events.clear()
        self._run()
        self.assertNotIn("notice", [k for e in self.events for k in e], "being stopped is not a crash")


if __name__ == "__main__":
    unittest.main()
