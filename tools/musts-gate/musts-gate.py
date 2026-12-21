#!/usr/bin/python3
"""Musts gate: a Claude Code UserPromptSubmit hook.

No personal project session opens until today's musts (named in Today the
night before) are all checked off. Rule decided ahead, not negotiated at 11 AM.

Per session, once per local day:
  - all musts done (or weekend with none named)  -> pass, remembered
  - `override: <reason>` as the prompt           -> pass, logged to Today
  - otherwise                                    -> prompt blocked, musts shown

Never in the way of:
  - headless runs (CLAUDE_CODE_ENTRYPOINT != "cli")
  - quick admin commands (EXEMPT below)
  - a network or server failure: the gate FAILS OPEN, it must never be the
    reason a session cannot work.

Off switch for emergencies: touch ~/.config/musts-gate/off
Installed by tools/musts-gate/install.sh to ~/.claude/hooks/musts-gate.py.
"""

import datetime
import json
import os
import re
import subprocess
import sys

GATE_URL = "https://xsmnfcmtbpeaccnyinkr.supabase.co/functions/v1/today-gate"
ENV_FILE = os.path.expanduser("~/.config/capture-reminders.env")
STATE_DIR = os.environ.get("MUSTS_GATE_STATE") or os.path.expanduser("~/.local/state/musts-gate")
# MUSTS_GATE_DRY=1: never write a gate event (for testing).
DRY = os.environ.get("MUSTS_GATE_DRY") == "1"
OFF_FILE = os.path.expanduser("~/.config/musts-gate/off")

# Prompts that start with one of these always go through: capture, admin and
# closing out, which are quick and are not "a project session".
EXEMPT = (
    "/remind", "/note", "/x", "/park", "/recap", "/focus-mode", "/today",
    "/rename", "/bluf", "/c ", "/c\n", "/capture",
)
OVERRIDE_RE = re.compile(r"^\s*override\s*:\s*(.+)", re.IGNORECASE | re.DOTALL)


def load_key():
    try:
        with open(ENV_FILE) as f:
            for line in f:
                if line.startswith("CAPTURE_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
    return None


def call(method, key, query="", body=None, timeout=4):
    cmd = ["/usr/bin/curl", "-sS", "-m", str(timeout), "-X", method,
           "-H", "x-capture-key: " + key, "-H", "content-type: application/json"]
    if body is not None:
        cmd += ["--data-binary", json.dumps(body)]
    cmd.append(GATE_URL + query)
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 2)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip() or "curl failed")
    data = json.loads(out.stdout)
    if isinstance(data, dict) and data.get("error"):
        raise RuntimeError(data["error"])
    return data


def passed_file(day):
    return os.path.join(STATE_DIR, "passed-" + day)


def already_passed(day, session_id):
    try:
        with open(passed_file(day)) as f:
            ids = f.read().split()
    except OSError:
        return False
    return "ALL" in ids or session_id in ids


def mark_passed(day, token):
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(passed_file(day), "a") as f:
        f.write(token + "\n")


def log_event(key, day, kind, inp, reason=None):
    if DRY:
        return
    try:
        call("POST", key, body={
            "kind": kind, "date": day, "reason": reason,
            "cwd": inp.get("cwd"), "session_id": inp.get("session_id"),
        }, timeout=3)
    except Exception:
        pass  # logging is best effort; never block on it


def block_message(state):
    musts = state.get("musts") or []
    lines = ["Musts first. No project session until today's musts are done."]
    if state.get("why") == "none_named":
        lines.append("")
        lines.append("Nothing named for today. Open Today (Live) and name 1 to 3, then do them.")
    else:
        lines.append("")
        for m in musts:
            box = "[x]" if m.get("done") else "[ ]"
            tag = "  (worst, do first)" if m.get("worst") and not m.get("done") else ""
            lines.append(f"  {box} {m.get('label')}{tag}")
        nxt = state.get("next") or {}
        if nxt.get("first_action"):
            lines.append("")
            lines.append(f"Start here: {nxt['first_action']}")
    lines.append("")
    lines.append("Check them off in Today and this session opens.")
    lines.append("Need in anyway? Send `override: <reason>`. It gets logged.")
    return "\n".join(lines)


def main():
    try:
        inp = json.load(sys.stdin)
    except Exception:
        return 0
    if os.environ.get("CLAUDE_CODE_ENTRYPOINT", "cli") != "cli":
        return 0
    if os.path.exists(OFF_FILE):
        return 0

    prompt = (inp.get("prompt") or "").lstrip()
    session_id = inp.get("session_id") or "unknown"
    day = datetime.date.today().isoformat()  # local Mac day, America/New_York

    if already_passed(day, session_id):
        return 0
    if prompt.startswith(EXEMPT) or prompt.strip() in ("/c", "/x"):
        return 0

    key = load_key()
    if not key:
        return 0  # fail open: no key on this machine

    m = OVERRIDE_RE.match(prompt)
    if m:
        reason = m.group(1).strip().splitlines()[0][:500]
        mark_passed(day, session_id)
        log_event(key, day, "override", inp, reason)
        return 0

    try:
        state = call("GET", key, query="?date=" + day)
    except Exception:
        return 0  # fail open: network or server trouble

    if state.get("open"):
        # Every must done (or weekend, none named): open for every session today.
        if state.get("why") == "all_done":
            mark_passed(day, "ALL")
            log_event(key, day, "open", inp)
        else:
            mark_passed(day, session_id)
        return 0

    log_event(key, day, "blocked", inp)
    print(json.dumps({"decision": "block", "reason": block_message(state)}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)  # never break a session because the gate itself crashed
