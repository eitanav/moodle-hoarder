"""Which browser extensions may use this program.

The user reads a short code on our own page and types it into the extension,
once. The extension gets a long random token for it; only a hash is kept here.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

CODE_SECONDS = 600
CODE_TRIES = 5
MAX_PAIRED = 5
EXTENSION_ORIGIN = re.compile(r"chrome-extension://[a-p]{32}")


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Pairing:
    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._code = ""
        self._until = 0.0
        self._tries = 0
        self._paired: list[dict[str, str]] = []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            self._paired = [p for p in data if isinstance(p, dict) and isinstance(p.get("token"), str) and isinstance(p.get("origin"), str)]
        except (OSError, ValueError, TypeError):
            pass

    @property
    def count(self) -> int:
        return len(self._paired)

    def new_code(self) -> str:
        """Called from our own page only. A new code ends the old one."""

        with self._lock:
            self._code = f"{secrets.randbelow(10**6):06}"
            self._until = time.monotonic() + CODE_SECONDS
            self._tries = CODE_TRIES
            return self._code

    def redeem(self, code: str, origin: str) -> str | None:
        """A token for the right code; the code then ends, as it does after a few wrong ones."""

        with self._lock:
            if not self._code or time.monotonic() > self._until:
                return None
            self._tries -= 1
            right = hmac.compare_digest(self._code.encode(), str(code).encode("utf-8", "replace"))
            if right or self._tries <= 0:
                self._code = ""
            if not right:
                return None
            token = secrets.token_urlsafe(32)
            self._paired = [p for p in self._paired if p["origin"] != origin][-(MAX_PAIRED - 1):] + [{"origin": origin, "token": _hash(token)}]
            self._save()
            return token

    def allows(self, token: str, origin: str) -> bool:
        given = _hash(token)
        ok = False
        for paired in list(self._paired):
            # No early exit, and both compared whatever the other says.
            same = hmac.compare_digest(paired["token"], given) & hmac.compare_digest(paired["origin"].encode(), origin.encode())
            ok = ok or same
        return ok

    def forget_all(self) -> None:
        with self._lock:
            self._paired = []
            self._code = ""
            self._save()

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps(self._paired), encoding="utf-8")
        if os.name == "posix":
            self._path.chmod(0o600)
