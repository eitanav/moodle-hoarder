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

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mh_transcriber import server


def _wait_idle(state, timeout=5.0):
    """Block until the worker finishes the active warehouse."""

    deadline = time.monotonic() + timeout
    while state.active_warehouse_id is not None and time.monotonic() < deadline:
        time.sleep(0.02)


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

    def test_percent_mapping(self):
        # ffmpeg phase maps into the first 15%.
        self.assertAlmostEqual(server._percent_for("Prepared audio 5s/10s (50.0%).", 0), 7.5)
        # decoded segments map into 15..100%.
        self.assertAlmostEqual(server._percent_for("Decoded 1s-2s (0.0%): hi", 0), 15.0)
        self.assertAlmostEqual(server._percent_for("Decoded 9s-10s (100.0%): hi", 0), 100.0)
        self.assertIsNone(server._percent_for("Loading model", 0))
        # The model download must not fill the bar of the file.
        self.assertIsNone(server._percent_for("Model download progress: 4/4 files (100.0%).", 15))

    def test_ensure_dependencies_does_not_relaunch_when_sentinel_set(self):
        import os

        # With the re-exec sentinel set, ensure_dependencies must never try to
        # relaunch or exit, even if the libraries are missing in this Python.
        os.environ["MH_TR_REEXEC"] = "1"
        try:
            self.assertIsNone(server.ensure_dependencies())
        finally:
            os.environ.pop("MH_TR_REEXEC", None)

    def test_core_deps_present_returns_bool(self):
        self.assertIsInstance(server._core_deps_present(), bool)


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self._tmpdir())
        # Redirect persistence + workspaces away from the real home dir.
        server.DATA_DIR = self.tmp
        server.WORKSPACES_DIR = self.tmp / "workspaces"
        server.STATE_PATH = self.tmp / "state.json"
        server.WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)
        self.state = server.AppState()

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
        calls = {}

        def fake_transcribe(*, input_path, output_dir, progress=None, formats=None, **kwargs):
            calls["formats"] = formats
            calls["output_dir"] = output_dir
            if progress:
                progress("Decoded 9s-10s (100.0%): done")
            return {"txt": Path(output_dir) / "lecture.txt"}

        server.transcribe_file = fake_transcribe
        wh = self._add_warehouse_with_file()
        self.state.settings["formats"] = ["txt"]

        ok, _ = self.state.start_warehouse("wh1")
        self.assertTrue(ok)
        _wait_idle(self.state)

        f = wh["files"][0]
        self.assertEqual(f["status"], "done")
        self.assertEqual(f["progress"], 100)
        expected_txt = str(self.tmp / "out" / "course" / "lecture.txt")
        self.assertEqual(f["outputs"], {"txt": expected_txt})
        self.assertEqual(calls["formats"], ["txt"])
        # output dir gets a per-warehouse subfolder.
        self.assertTrue(str(calls["output_dir"]).endswith("course"))

    def test_queue_error_is_isolated(self):
        def boom(**kwargs):
            raise RuntimeError("no model")

        server.transcribe_file = boom
        wh = self._add_warehouse_with_file()

        self.state.start_warehouse("wh1")
        _wait_idle(self.state)

        f = wh["files"][0]
        self.assertEqual(f["status"], "error")
        self.assertIn("no model", f["error"])
        # Server stayed healthy: active warehouse cleared.
        self.assertIsNone(self.state.active_warehouse_id)

    def test_start_without_pending(self):
        wh = self._add_warehouse_with_file()
        wh["files"][0]["status"] = "done"
        ok, msg = self.state.start_warehouse("wh1")
        self.assertFalse(ok)

    def test_stop_marks_the_file_and_keeps_the_rest_queued(self):
        started = threading.Event()

        def slow(*, progress=None, **kwargs):
            started.set()
            for _ in range(500):
                progress("working")
                time.sleep(0.01)

        wh = self._add_warehouse_with_file()
        wh["files"].append(dict(wh["files"][0], id="f2"))
        with mock.patch.object(server, "transcribe_file", slow):
            self.state.start_warehouse("wh1")
            self.assertTrue(started.wait(5))
            self.assertFalse(self.state.start_warehouse("wh1")[0], "two runs at the same time")
            self.state.request_stop()
            _wait_idle(self.state)
        self.assertEqual([f["status"] for f in wh["files"]], ["stopped", "queued"])

    def test_stop_while_idle_does_not_affect_the_next_run(self):
        self.state.request_stop()
        self.assertFalse(self.state.stop_requested)

    def test_failed_save_does_not_break_the_queue(self):
        wh = self._add_warehouse_with_file()
        with mock.patch.object(server, "transcribe_file", return_value={}), mock.patch.object(
            server, "_replace_file", side_effect=PermissionError(13, "locked")
        ):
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


class HttpTest(unittest.TestCase):
    """The real server on a free port, with a mocked transcription engine."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        for patcher in (
            mock.patch.object(server, "DATA_DIR", self.tmp),
            mock.patch.object(server, "WORKSPACES_DIR", self.tmp / "workspaces"),
            mock.patch.object(server, "STATE_PATH", self.tmp / "state.json"),
            mock.patch.object(server, "transcribe_file", self._fake_transcribe),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.httpd, self.state = server.create_server("127.0.0.1", 0)
        self.addCleanup(self.httpd.server_close)
        self.port = self.httpd.server_address[1]
        self.state.settings["output_dir"] = str(self.tmp / "out")
        thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(self.httpd.shutdown)

    @staticmethod
    def _fake_transcribe(*, input_path, output_dir, progress=None, formats=None, **kwargs):
        from mh_transcriber.formatters import write_outputs

        progress("Decoded 0.0s-1.0s (100.0%): שלום")
        return write_outputs(
            audio_path=input_path, output_dir=output_dir, model_name="m", language="he",
            segments=[{"start": 0, "end": 1, "text": "שלום"}], formats=formats,
        )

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
        self.assertEqual(status, 507)
        self.assertIn("מקום פנוי", data["error"])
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

    def test_cleanup_removes_only_old_leftovers(self):
        temp = self.tmp / "temp"
        parts = self.tmp / "workspaces" / "w"
        old = time.time() - 3 * 24 * 3600
        for folder, name in (
            (temp / "mh-transcriber-old", "audio.wav"),
            (temp / "mh-transcriber-new", "audio.wav"),
            (temp / "other", "audio.wav"),
            (parts / "old", server.UPLOAD_PART_NAME),
            (parts / "finished", "lecture.mp4"),
        ):
            folder.mkdir(parents=True)
            (folder / name).write_bytes(b"x")
            if "new" not in folder.name:
                os.utime(folder / name, (old, old))
                os.utime(folder, (old, old))
        with mock.patch.object(server.tempfile, "gettempdir", return_value=str(temp)):
            server.cleanup_leftovers()
        self.assertEqual(sorted(p.name for p in temp.iterdir()), ["mh-transcriber-new", "other"])
        self.assertEqual([p.name for p in parts.iterdir()], ["finished"])


if __name__ == "__main__":
    unittest.main()
