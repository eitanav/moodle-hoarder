"""Tests for native-host/mh_updater.py: real git, real pipes, a local "GitHub"."""

import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HOST = Path(__file__).resolve().parents[2] / "native-host" / "mh_updater.py"
sys.path.insert(0, str(HOST.parent))

import mh_updater


@unittest.skipUnless(shutil.which("git"), "git is not installed")
class UpdaterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        # No global identity or settings, as on a freshly installed computer.
        environment = {
            "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "HOME": folder.name, "USERPROFILE": folder.name,
        }
        patcher = mock.patch.dict(os.environ, environment)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.origin = self.tmp / "origin"
        (self.origin / "native-host").mkdir(parents=True)
        shutil.copy(HOST, self.origin / "native-host")
        self.git(self.origin, "init", "-q", "-b", "main")
        self.publish("1.0.0")
        self.clone = self.tmp / "תוסף של דנה"
        self.git(self.tmp, "clone", "-q", str(self.origin), str(self.clone))

    def git(self, folder, *args):
        command = ["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@localhost", *args]
        return subprocess.run(command, check=True, capture_output=True, text=True, encoding="utf-8").stdout

    def publish(self, version):
        (self.origin / "manifest.json").write_text(json.dumps({"version": version}), encoding="utf-8")
        self.git(self.origin, "add", "-A")
        self.git(self.origin, "commit", "-q", "-m", version)

    def send_raw(self, data, folder=None):
        host = (folder or self.clone) / "native-host" / "mh_updater.py"
        result = subprocess.run([sys.executable, str(host)], input=data, capture_output=True, timeout=60)
        if not result.stdout:
            return None
        length = struct.unpack("<I", result.stdout[:4])[0]
        self.assertEqual(len(result.stdout), 4 + length, "stdout must hold exactly one framed message")
        return json.loads(result.stdout[4:].decode("utf-8"))

    def send(self, message, folder=None):
        body = json.dumps(message).encode("utf-8")
        return self.send_raw(struct.pack("<I", len(body)) + body, folder)

    def assert_failure(self, reply, code):
        self.assertEqual((reply["ok"], reply["code"]), (False, code), reply)
        # The extension puts this text into innerHTML.
        self.assertNotRegex(reply["error"], "[<>&]")
        self.assertRegex(reply["error"], "[א-ת]")

    def test_ping(self):
        self.assertEqual(self.send({"cmd": "ping"}), {"ok": True, "pong": True, "version": "1.0.0"})

    def test_update(self):
        self.publish("1.1.0")
        reply = self.send({"cmd": "update"})
        self.assertEqual((reply["ok"], reply["before"], reply["after"]), (True, "1.0.0", "1.1.0"), reply)
        self.assertEqual((reply["updated"], reply["stashed"]), (True, False))
        self.assertFalse(self.send({"cmd": "update"})["updated"])

    def test_malformed_messages_are_answered(self):
        self.assertIsNone(self.send_raw(b""))
        self.assert_failure(self.send_raw(struct.pack("<I", 4) + b"nope"), "bad-message")
        self.assert_failure(self.send_raw(struct.pack("<I", 2**32 - 1)), "bad-message")
        self.assert_failure(self.send(["update"]), "bad-message")
        self.assert_failure(self.send({"cmd": "rm"}), "unknown-cmd")

    def test_offline_is_not_reported_as_up_to_date(self):
        shutil.move(self.origin, self.tmp / "gone")
        self.assert_failure(self.send({"cmd": "update"}), "fetch-failed")

    def test_local_edits_are_stashed_and_own_files_are_kept(self):
        (self.clone / "manifest.json").write_text('{"version": "my edit"}', encoding="utf-8")
        recording = self.clone / "transcriber" / "lecture.mp4"
        recording.parent.mkdir()
        recording.write_bytes(b"recording")
        self.publish("1.1.0")
        reply = self.send({"cmd": "update"})
        self.assertEqual((reply["ok"], reply["after"], reply["stashed"]), (True, "1.1.0", True), reply)
        self.assertTrue(recording.is_file())
        self.assertIn("my edit", self.git(self.clone, "stash", "show", "-p"))

    def test_zip_download_inside_another_repository(self):
        outer = self.tmp / "outer"
        extension = outer / "moodle-hoarder"
        (extension / "native-host").mkdir(parents=True)
        shutil.copy(HOST, extension / "native-host")
        self.assert_failure(self.send({"cmd": "update"}, extension), "not-a-git-repo")
        # The other repository even has an origin/main: it must not be reset.
        self.git(outer, "init", "-q", "-b", "main")
        self.git(outer, "remote", "add", "origin", str(self.origin))
        self.git(outer, "fetch", "-q", "origin")
        notes = outer / "notes.txt"
        notes.write_text("homework", encoding="utf-8")
        self.git(outer, "add", "notes.txt")
        self.git(outer, "commit", "-q", "-m", "homework")
        self.assert_failure(self.send({"cmd": "update"}, extension), "not-a-git-repo")
        self.assertTrue(notes.is_file())

    def test_index_lock(self):
        self.publish("1.1.0")
        (self.clone / ".git" / "index.lock").write_bytes(b"")
        self.assert_failure(self.send({"cmd": "update"}), "locked")

    def test_missing_git_and_timeout(self):
        with mock.patch.object(mh_updater.subprocess, "Popen", side_effect=FileNotFoundError):
            self.assert_failure(mh_updater.do_update(str(self.clone)), "git-not-found")
        with mock.patch.object(mh_updater, "git", side_effect=subprocess.TimeoutExpired("git", 1)):
            self.assert_failure(mh_updater.do_update(str(self.clone)), "timeout")

    @unittest.skipIf(os.name == "nt", "uses a shell script")
    def test_timeout_also_stops_helper_processes(self):
        fake = self.tmp / "bin" / "git"
        fake.parent.mkdir()
        # Like git-remote-https: a child that keeps git's output pipe open.
        fake.write_text('#!/bin/sh\nsleep 30 &\necho $! > "$PIDFILE"\nwait\n')
        fake.chmod(0o755)
        pidfile = self.tmp / "pid"
        started = time.monotonic()
        path = f"{fake.parent}{os.pathsep}{os.environ['PATH']}"
        with mock.patch.dict(os.environ, {"PATH": path, "PIDFILE": str(pidfile)}):
            with self.assertRaises(subprocess.TimeoutExpired):
                mh_updater.git(str(self.clone), "fetch", timeout=1)
        self.assertLess(time.monotonic() - started, 10)
        stat = Path("/proc") / pidfile.read_text().strip() / "stat"
        if Path("/proc/self/stat").exists():
            time.sleep(0.2)
            self.assertTrue(not stat.exists() or " Z " in stat.read_text())


if __name__ == "__main__":
    unittest.main()
