#!/usr/bin/python3
"""Musts gate: a Claude Code UserPromptSubmit hook.

Rule: until today's musts are done, Claude only works on the musts.

Flow, per local day:
  - weekday, nothing named  -> prompt goes through, but Claude first runs a
                               short interview to find 1 to 3 musts and saves
                               them with ~/.claude/hooks/musts set ...
  - musts named, not done   -> prompt goes through, but Claude is told to do
                               only must-related work and to refuse the rest
  - all done (or weekend with nothing named) -> fully open, every session
  - `override, <reason>`    -> this session fully open for the day, logged
  - `done 2`                -> checks off must #2 (blocked prompt, just a receipt)

Never in the way of:
  - headless runs (CLAUDE_CODE_ENTRYPOINT != "cli")
  - quick admin commands (EXEMPT below)
  - a network or server failure: the gate FAILS OPEN.

Off switch for emergencies: touch ~/.config/musts-gate/off
Installed by tools/musts-gate/install.sh to ~/.claude/hooks/musts-gate.py.
Test without side effects: MUSTS_GATE_DRY=1 MUSTS_GATE_STATE=/tmp/x
  (DRY skips gate-event logging only; set_musts / done still write.)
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
OFF_FILE = os.path.expanduser("~/.config/musts-gate/off")
DRY = os.environ.get("MUSTS_GATE_DRY") == "1"

EXEMPT = (
    "/remind", "/note", "/x", "/park", "/recap", "/focus-mode", "/today",
    "/rename", "/bluf", "/c ", "/c\n", "/capture",
)
# "override: x", "override, x", "override x", "override - x", or bare "override".
OVERRIDE_RE = re.compile(r"^\s*override\b[\s:,.\-]*(.*)", re.IGNORECASE | re.DOTALL)
# "done 2", "done #2", "done: 2"
DONE_RE = re.compile(r"^\s*done\s*[:#]?\s*([1-3])\s*$", re.IGNORECASE)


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


# ── per-day state: which sessions are fully open, which were asked for musts ──

def _path(kind, day):
    return os.path.join(STATE_DIR, f"{kind}-{day}")


def _has(kind, day, token):
    try:
        with open(_path(kind, day)) as f:
            return token in f.read().split()
    except OSError:
        return False


def _add(kind, day, token):
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(_path(kind, day), "a") as f:
        f.write(token + "\n")


def is_open(day, sid):
    return _has("passed", day, "ALL") or _has("passed", day, sid)


def log_event(key, day, kind, inp, reason=None):
    if DRY:
        return
    try:
        call("POST", key, body={
            "kind": kind, "date": day, "reason": reason,
            "cwd": inp.get("cwd"), "session_id": inp.get("session_id"),
        }, timeout=3)
    except Exception:
        pass


# ── output helpers ──

def block(text):
    print(json.dumps({"decision": "block", "reason": text}))
    return 0


def context(text):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "UserPromptSubmit", "additionalContext": text}}))
    return 0


def numbered(musts):
    out = []
    for i, m in enumerate(musts, 1):
        box = "[x]" if m.get("done") else "[ ]"
        tag = "  (worst, do first)" if m.get("worst") and not m.get("done") else ""
        out.append(f"  {i}. {box} {m.get('label')}{tag}")
    return "\n".join(out)


INTERVIEW = """MUSTS GATE: it is a weekday and Nate has named no musts for today. His rule: no project work until he has named 1 to 3 musts, and then only must-related work until they are done.

Before doing anything else for this message (even if it asks for something specific), run a SHORT interview to find today's musts. One question per turn, plain and quick, at most about 5 questions in all:
  1. What is due or at risk today or tomorrow (work and life)?
  2. What has been slipping or nagging for a while?
  3. Which of those does he most want to avoid? (that one is the worst one, done first)
If the Today or Course+ tools are available, you may glance at today's calendar and due tasks to suggest candidates, but keep it fast.
Then propose up to 3 musts, each a concrete outcome for today with a first PHYSICAL action ("open the Q1 doc, write 3 bullets"), and the worst one flagged. Push back if there are more than 3 or they are vague. Ask him to confirm or edit.
Once he confirms, save them by running exactly:
  ~/.claude/hooks/musts set "!Worst label :: first action" "Label :: first action" ...
(prefix ! marks the worst one; the command prints the saved list). Tell him they are in Today, then pick up his original request ONLY if it is work on one of the musts; otherwise remind him of the rule.
If he says `override` at any point, the gate opens for this session (the hook handles it); just carry on. Keep the interview warm and brisk, no lecture."""


def gate_context(state):
    musts = state.get("musts") or []
    nxt = state.get("next") or {}
    start = f" Next up: {nxt.get('label')}" + (f" (first action: {nxt['first_action']})" if nxt.get("first_action") else "") + "." if nxt else ""
    return (
        "MUSTS GATE IS CLOSED. Nate's rule, decided ahead of time: until today's musts are done, "
        "you only do work that moves one of them forward.\n"
        f"Today's musts:\n{numbered(musts)}\n{start}\n\n"
        "Before doing anything for this message, judge on substance (not keywords) whether it is "
        "work on one of these musts, or a quick question about the musts themselves. "
        "If it is: help normally. "
        "If it is not: do NOT do the task, do not start tools for it. Reply in at most 4 short lines: "
        "say it is outside today's musts, list the open ones, point at the next one, and tell him "
        "he can reply `override, <reason>` to do it anyway or `done <n>` when one is finished. "
        "If he pushes back without the word override, hold the line once and repeat that option. "
        "Do not lecture."
    )


def main():
    try:
        inp = json.load(sys.stdin)
    except Exception:
        return 0
    if os.environ.get("CLAUDE_CODE_ENTRYPOINT", "cli") != "cli":
        return 0
    if os.path.exists(OFF_FILE):
        return 0

    prompt = (inp.get("prompt") or "").strip()
    sid = inp.get("session_id") or "unknown"
    # Local Mac day. MUSTS_GATE_DATE overrides it for tests only.
    day = os.environ.get("MUSTS_GATE_DATE") or datetime.date.today().isoformat()

    if is_open(day, sid):
        return 0
    if prompt.startswith(EXEMPT) or prompt in ("/c", "/x"):
        return 0

    key = load_key()
    if not key:
        return 0

    m = OVERRIDE_RE.match(prompt)
    if m:
        reason = (m.group(1).strip().splitlines() or [""])[0][:500] or "(no reason given)"
        _add("passed", day, sid)
        log_event(key, day, "override", inp, reason)
        return context(
            "Nate used an override on his musts gate for this session (logged). "
            "Treat this session as fully open today. If the message carries a request "
            "after the override reason, do it; if it is only the override, reply with one short line "
            "saying it is noted and he is clear."
        )

    d = DONE_RE.match(prompt)
    if d:
        try:
            st = call("POST", key, body={"action": "done", "date": day, "index": int(d.group(1))})
        except Exception as e:
            return block(f"Could not check that off: {e}")
        if st.get("open"):
            _add("passed", day, "ALL")
            log_event(key, day, "open", inp)
            return block(f"Checked: {st.get('checked')}.\n\nAll musts done. Gate open, every session. Go have fun.")
        return block(f"Checked: {st.get('checked')}.\n\n{numbered(st.get('musts') or [])}")

    try:
        try:
            state = call("GET", key, query="?date=" + day, timeout=3)
        except Exception:
            state = call("GET", key, query="?date=" + day, timeout=3)  # one retry
    except Exception as e:
        if os.environ.get("MUSTS_GATE_DEBUG"):
            print(f"gate GET failed: {e}", file=sys.stderr)
        return 0  # fail open

    if state.get("open"):
        if state.get("why") == "all_done":
            _add("passed", day, "ALL")
            log_event(key, day, "open", inp)
        else:
            _add("passed", day, sid)  # weekend, nothing named
        return 0

    if state.get("why") == "none_named":
        # Weekday, nothing named: Claude interviews him first (weekends are
        # already open above). Logged once per session.
        if not _has("asked", day, sid):
            _add("asked", day, sid)
            log_event(key, day, "blocked", inp, "interview for musts")
        return context(INTERVIEW)

    # Musts named, some open: let it through, Claude enforces relatedness.
    return context(gate_context(state))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
