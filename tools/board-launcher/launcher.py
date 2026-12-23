#!/usr/bin/env python3
"""Board launcher: lets the Today Board start Claude Code sessions on this Mac.

The Board is a web page, and a web page cannot start programs. This small
server runs on the Mac (launchd keeps it up) and does three things for it:

  GET  /folders   the project folders a session can start in
  POST /guess     asks Claude which of those folders fits a task
  POST /launch    starts `claude --bg` in a folder with a prompt, so the
                  session shows up in `claude agents` and on the Stream Deck

It starts programs on request, so it is locked down:
  - it listens on 127.0.0.1 only, never on the network
  - the Host header must be this server, which stops DNS-rebinding pages
  - the Origin must be the Board (the live site or a local dev server), so no
    other web page can use it
  - a launch can only start in a folder from the list it hands out (or home)

Standard library only. Logs to stderr, which launchd sends to
~/Library/Logs/board-launcher.log.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("BOARD_LAUNCHER_PORT", "8796"))
HOME = os.path.expanduser("~")

ALLOWED_ORIGINS = {
    "https://nates123-cmd.github.io",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5199",
    "http://127.0.0.1:5199",
}
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}

# Where his projects live. Each entry: (root, depth). A folder counts when it
# is a git repository. Depth 2 covers "Stock App/stock", where the repo is the
# inner folder.
ROOTS = [
    (os.path.join(HOME, "Developer"), 1),
    (os.path.join(HOME, "Documents", "Claude-Code-projects"), 2),
    (os.path.join(HOME, "Desktop"), 1),
]
GUESS_MODEL = "claude-opus-5-5"
MAX_BODY = 64 * 1024
SHORT_ID = re.compile(r"\b([0-9a-f]{8})\b")


def log(*parts):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *parts, file=sys.stderr, flush=True)


def claude_bin():
    return shutil.which("claude", path=spawn_env()["PATH"]) or "claude"


def spawn_env():
    # launchd starts with a bare PATH; put the usual install places first, the
    # same way agentpad does.
    env = dict(os.environ)
    extra = ["/opt/homebrew/bin", "/usr/local/bin", os.path.join(HOME, ".local", "bin")]
    env["PATH"] = ":".join(extra + [env.get("PATH", "/usr/bin:/bin")])
    return env


def is_repo(path):
    return os.path.exists(os.path.join(path, ".git"))


# macOS keeps background programs out of ~/Documents and ~/Desktop unless
# python3 is given Full Disk Access. Without it those roots are skipped and
# named here, so the Board can say why its
# folders are missing instead of failing.
BLOCKED = set()


def listdir(path):
    try:
        return sorted(os.listdir(path))
    except PermissionError:
        BLOCKED.add(path)
        return []
    except OSError:
        return []


def scan_folders():
    seen = set()
    out = []
    BLOCKED.clear()

    def add(path):
        real = os.path.realpath(path)
        if real in seen:
            return
        seen.add(real)
        out.append({"name": os.path.basename(path), "path": path})

    for root, depth in ROOTS:
        if not os.path.isdir(root):
            continue
        for entry in listdir(root):
            if entry.startswith("."):
                continue
            p = os.path.join(root, entry)
            if not os.path.isdir(p):
                continue
            if is_repo(p):
                add(p)
            elif depth > 1:
                for sub in listdir(p):
                    q = os.path.join(p, sub)
                    if not sub.startswith(".") and os.path.isdir(q) and is_repo(q):
                        add(q)
    out.sort(key=lambda f: f["name"].lower())
    out.append({"name": "No repo (home folder)", "path": HOME})
    return out


FOLDERS = {"at": 0, "list": []}


def folders():
    # Re-scan at most once a minute; a new repo shows up without a restart.
    if time.time() - FOLDERS["at"] > 60:
        FOLDERS["list"] = scan_folders()
        FOLDERS["at"] = time.time()
    return FOLDERS["list"]


def allowed_path(path):
    return any(f["path"] == path for f in folders())


def run_claude_print(prompt, timeout=60):
    # A one-shot question to Claude on his normal login. Hooks are switched off
    # for this call so it does not light up the Stream Deck as a new session,
    # and nothing is saved as a session to resume.
    cmd = [
        claude_bin(), "-p", prompt,
        "--model", GUESS_MODEL,
        "--effort", "low",
        "--no-session-persistence",
        "--settings", json.dumps({"disableAllHooks": True}),
    ]
    res = subprocess.run(cmd, cwd=HOME, env=spawn_env(), capture_output=True, text=True,
                         timeout=timeout, stdin=subprocess.DEVNULL)
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "claude failed").strip()[:300])
    return res.stdout.strip()


def guess_folder(task):
    options = folders()
    listing = "\n".join(f"- {f['path']}  ({f['name']})" for f in options)
    question = (
        "Pick the folder a coding agent should start in to work on this task.\n\n"
        f"Task: {task.get('title', '')}\n"
        f"Where it came from: {task.get('source', '')}\n"
        f"Course+ project: {task.get('project') or 'none'}\n"
        f"Group on his board: {task.get('group') or 'none'}\n\n"
        "Folders (each is a git repo, except the home folder):\n"
        f"{listing}\n\n"
        "Most of these are apps in his personal suite, named after the app "
        "(Today, Stock, Cue, Suite, Press, Sip and so on). Work tasks for his "
        "job, errands and anything not about one of these apps go in the home "
        "folder. Reply with the exact folder path from the list and nothing else."
    )
    answer = run_claude_print(question)
    for line in answer.splitlines():
        line = line.strip().strip("`").strip()
        if allowed_path(line):
            return line
    for f in options:
        if f["path"] in answer:
            return f["path"]
    return HOME


def launch(prompt, path, name):
    if not allowed_path(path):
        raise ValueError("that folder is not one the board can launch in")
    cmd = [claude_bin(), "--bg", "-n", name[:60] or "Board task", prompt]
    if os.environ.get("BOARD_LAUNCHER_DRY") == "1":
        # For testing the Board end to end without starting a real session.
        log("dry run, would run in", path, ":", cmd[:4], f"<prompt {len(prompt)} chars>")
        return {"id": "d0d0d0d0", "output": "dry run"}
    try:
        res = subprocess.run(cmd, cwd=path, env=spawn_env(), capture_output=True, text=True,
                             timeout=45, stdin=subprocess.DEVNULL)
    except PermissionError:
        raise RuntimeError(
            "macOS has not let the launcher into that folder (Desktop and Documents "
            "are protected). Pick a folder under ~/Developer or the home folder."
        )
    out = (res.stdout or "") + (res.stderr or "")
    if res.returncode != 0:
        raise RuntimeError(out.strip()[:300] or "claude --bg failed")
    m = SHORT_ID.search(res.stdout or "")
    return {"id": m.group(1) if m else None, "output": (res.stdout or "").strip()[:300]}


class Handler(BaseHTTPRequestHandler):
    server_version = "board-launcher"

    def log_message(self, fmt, *args):
        log(self.address_string(), fmt % args)

    def _origin_ok(self):
        return self.headers.get("Origin") in ALLOWED_ORIGINS

    def _host_ok(self):
        return self.headers.get("Host") in ALLOWED_HOSTS

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin"))
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome asks before a public site may reach a local server.
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")

    def _json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        if self._origin_ok():
            self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _guard(self):
        if not self._host_ok():
            self._json(403, {"error": "wrong host"})
            return False
        if not self._origin_ok():
            self._json(403, {"error": "this page may not use the launcher"})
            return False
        return True

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("request too large")
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            raise ValueError("send JSON")
        data = json.loads(self.rfile.read(n) or b"{}")
        if not isinstance(data, dict):
            raise ValueError("send a JSON object")
        return data

    def do_OPTIONS(self):
        if not (self._host_ok() and self._origin_ok()):
            self.send_response(403)
            self.end_headers()
            return
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if not self._guard():
            return
        if self.path == "/health":
            return self._json(200, {"ok": True})
        if self.path == "/folders":
            return self._json(200, {"folders": folders(), "blocked": sorted(BLOCKED)})
        self._json(404, {"error": "no such path"})

    def do_POST(self):
        if not self._guard():
            return
        try:
            body = self._body()
            if self.path == "/guess":
                path = guess_folder(body)
                log("guess", repr(body.get("title", ""))[:80], "->", path)
                return self._json(200, {"path": path})
            if self.path == "/launch":
                prompt = str(body.get("prompt") or "").strip()
                if not prompt:
                    raise ValueError("empty prompt")
                result = launch(prompt, str(body.get("path") or ""), str(body.get("name") or ""))
                log("launch", repr(body.get("name", ""))[:80], "in", body.get("path"), "->", result.get("id"))
                return self._json(200, result)
            return self._json(404, {"error": "no such path"})
        except ValueError as err:
            return self._json(400, {"error": str(err)})
        except subprocess.TimeoutExpired:
            return self._json(504, {"error": "claude took too long to answer"})
        except Exception as err:  # noqa: BLE001 - report, never crash the server
            log("error", self.path, repr(err))
            return self._json(500, {"error": str(err)[:300]})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    log(f"board-launcher listening on 127.0.0.1:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
