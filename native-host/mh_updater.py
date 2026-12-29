#!/usr/bin/env python3
"""Moodle Hoarder native messaging host — performs the on-disk update.

A Chrome extension cannot write its own files, so it can't update itself.
This tiny host (registered once via install.bat) lets the extension trigger a
`git pull` of the extension folder. The extension then reloads itself.

Protocol: Chrome native messaging — each message is a 4-byte little-endian
length prefix followed by a UTF-8 JSON body, over stdin/stdout (binary).

Accepted commands:
  {"cmd": "ping"}    -> {"ok": true, "pong": true, "version": "x.y.z"}
  {"cmd": "update"}  -> {"ok": true, "before": "..", "after": "..", "updated": bool,
                         "stashed": bool, "log": ".."}

Failure: {"ok": false, "code": "<stable id>", "error": "<text for the user>", "log": ".."}
The extension shows "error" as is, so it never contains raw git output.
"""
import sys
import os
import json
import signal
import struct
import subprocess

MAX_MESSAGE_BYTES = 1024 * 1024

ERRORS = {
    'bad-message': 'התקבלה בקשה לא תקינה מהתוסף.',
    'unknown-cmd': 'התקבלה פקודה לא מוכרת. רענן את התוסף ונסה שוב.',
    'git-not-found': 'Git לא מותקן במחשב. התקן אותו מ-git-scm.com, סגור ופתח את הדפדפן, ונסה שוב.',
    'not-a-git-repo': 'תיקיית התוסף לא הותקנה דרך git clone (כנראה הורדה כ-ZIP), ולכן אי אפשר לעדכן אותה בלחיצה.',
    'unsafe-repo': 'Git חוסם את תיקיית התוסף כי היא שייכת למשתמש אחר במחשב. הפעל את update.bat שבתיקייה — הוא מציג את הפקודה שמתקנת את זה.',
    'fetch-failed': 'לא הצלחתי להוריד את העדכון מ-GitHub. בדוק את החיבור לאינטרנט ונסה שוב.',
    'locked': 'פעולת git אחרת עדיין רצה בתיקיית התוסף, או נקטעה באמצע. חכה דקה ונסה שוב. אם זה חוזר, מחק את הקובץ index.lock שבתיקייה .git.',
    'reset-failed': 'העדכון ירד, אבל לא ניתן היה להחליף את הקבצים. סגור תוכנות שמשתמשות בתיקיית התוסף ונסה שוב.',
    'timeout': 'העדכון ארך יותר מדי זמן ונעצר. בדוק את החיבור לאינטרנט ונסה שוב.',
    'internal': 'שגיאה לא צפויה בעדכון. נסה להפעיל את update.bat שבתיקיית התוסף.',
}


def failure(code, log=''):
    return {'ok': False, 'code': code, 'error': ERRORS[code], 'log': log.strip()[-600:]}


def read_message():
    """Return the message, None when the browser closed the pipe, ValueError when malformed."""
    raw_len = sys.stdin.buffer.read(4)
    if len(raw_len) < 4:
        return None
    msg_len = struct.unpack('<I', raw_len)[0]
    if msg_len > MAX_MESSAGE_BYTES:
        raise ValueError('message too long')
    msg = json.loads(sys.stdin.buffer.read(msg_len).decode('utf-8'))
    if not isinstance(msg, dict):
        raise ValueError('message is not an object')
    return msg


def send_message(obj):
    data = json.dumps(obj).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I', len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def get_version(repo_dir):
    try:
        with open(os.path.join(repo_dir, 'manifest.json'), encoding='utf-8') as f:
            return json.load(f).get('version')
    except Exception:
        return None


def kill_tree(proc):
    """Kill git and its helpers (git-remote-https), which would otherwise keep running."""
    if os.name == 'nt':
        subprocess.run(
            ['taskkill', '/T', '/F', '/PID', str(proc.pid)],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    else:
        os.killpg(proc.pid, signal.SIGKILL)
    proc.kill()


def git(repo_dir, *args, timeout=60):
    proc = subprocess.Popen(
        ['git', '-C', repo_dir, *args],
        # Not our stdin: that is the browser's message pipe.
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding='utf-8', errors='replace',
        # There is nobody to answer a login prompt, it would only hang.
        env=dict(os.environ, GIT_TERMINAL_PROMPT='0', GCM_INTERACTIVE='never'),
        start_new_session=os.name != 'nt',
    )
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        raise
    return subprocess.CompletedProcess(proc.args, proc.returncode, out, err)


def do_update(repo_dir):
    before = get_version(repo_dir)
    try:
        # A non-empty prefix means the folder only sits inside some other git
        # repository, and the reset below would overwrite that one.
        prefix = git(repo_dir, 'rev-parse', '--show-prefix')
        if prefix.returncode != 0 and 'dubious ownership' in prefix.stderr:
            return failure('unsafe-repo', prefix.stderr)
        if prefix.returncode != 0 or prefix.stdout.strip():
            return failure('not-a-git-repo', prefix.stderr)

        # Without this check an offline update "succeeded" and reported that the
        # installed version is the latest one.
        fetch = git(repo_dir, 'fetch', 'origin', timeout=180)
        if fetch.returncode != 0:
            return failure('fetch-failed', fetch.stderr)

        # The update replaces local edits, so keep them recoverable (git stash).
        stashed = False
        if git(repo_dir, 'status', '--porcelain', '--untracked-files=no').stdout.strip():
            stash = git(
                repo_dir, '-c', 'user.name=Moodle Hoarder updater', '-c', 'user.email=updater@localhost',
                'stash', 'push', '-m', 'before Moodle Hoarder update',
            )
            stashed = stash.returncode == 0

        # Untracked files are left alone: they may be the user's own recordings
        # and transcripts, and a stale one does not affect the extension.
        reset = git(repo_dir, 'reset', '--hard', 'origin/main', timeout=180)
        if reset.returncode != 0:
            return failure('locked' if 'index.lock' in reset.stderr else 'reset-failed', reset.stderr)
        after = get_version(repo_dir)
        return {
            'ok': True,
            'before': before,
            'after': after,
            'updated': before != after,
            'stashed': stashed,
            'log': (reset.stdout + reset.stderr).strip()[-600:],
        }
    except FileNotFoundError:
        return failure('git-not-found')
    except subprocess.TimeoutExpired as e:
        return failure('timeout', str(e))
    except Exception as e:  # noqa: BLE001
        return failure('internal', repr(e))


def main():
    host_dir = os.path.dirname(os.path.abspath(__file__))
    repo_dir = os.path.dirname(host_dir)
    try:
        msg = read_message()
    except ValueError as e:
        # Always answer: a silent exit looks to the extension like a missing host.
        send_message(failure('bad-message', str(e)))
        return
    if msg is None:
        return
    cmd = msg.get('cmd')
    if cmd == 'ping':
        send_message({'ok': True, 'pong': True, 'version': get_version(repo_dir)})
    elif cmd == 'update':
        send_message(do_update(repo_dir))
    else:
        send_message(failure('unknown-cmd'))


if __name__ == '__main__':
    main()
