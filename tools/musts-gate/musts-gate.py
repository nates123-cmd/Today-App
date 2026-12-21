#!/usr/bin/python3
"""Musts gate: a Claude Code UserPromptSubmit hook.

Rule: until today's musts are done, Claude only works on the musts.

Flow, per local day:
  - weekday, nothing named  -> blocked: "Wait. What do you need to do today?"
                               the NEXT prompt in that session is the answer;
                               it is saved to Today as the musts (cap 3)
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


def parse_musts(text):
    """Split a free-text answer into up to 3 musts.
    One per line, or separated by ';', or (single line) by commas."""
    t = text.strip()
    parts = [p for p in re.split(r"\n+", t) if p.strip()]
    if len(parts) == 1:
        # One line: split on ; and , together when that gives 2 or 3 items
        # ("a, b; c" is three musts). More than 3 pieces means commas are
        # inside a must, so fall back to ; only.
        both = [p for p in re.split(r"[;,]", t) if p.strip()]
        parts = both if len(both) <= 3 else [p for p in t.split(";") if p.strip()]
    clean = []
    for p in parts:
        p = re.sub(r"^\s*(?:[-*\u2022]|\d+[.)])\s*", "", p).strip()
        p = re.sub(r"^(?:and|then)\s+", "", p, flags=re.IGNORECASE)
        if p:
            clean.append(p[:200])
    return clean


ASK = (
    "Wait. What do you need to do today?\n\n"
    "Reply with 1 to 3 musts, one per line (or separated by ;). They get saved to Today, "
    "and until they are done I will only work on them.\n\n"
    "Need in anyway? Reply `override, <reason>`. It gets logged."
)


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
        if not _has("asked", day, sid):
            _add("asked", day, sid)
            log_event(key, day, "blocked", inp, "asked for musts")
            return block(ASK)
        # This prompt is the answer to "what do you need to do today?"
        musts = parse_musts(prompt)
        if not musts:
            return block(ASK)
        try:
            st = call("POST", key, body={
                "action": "set_musts", "date": day,
                "musts": [{"label": x} for x in musts],
            })
        except Exception as e:
            return block(f"Could not save those to Today: {e}\n\nTry again, or name them in the Today app.")
        extra = f"\n\n(Kept the first 3. Musts are capped at 3.)" if st.get("dropped") else ""
        return block(
            "Saved to Today:\n" + numbered(st.get("musts") or []) + extra +
            "\n\nUntil these are done I will only work on them. `done <n>` checks one off. "
            "Now, what do you want to start with?"
        )

    # Musts named, some open: let it through, Claude enforces relatedness.
    return context(gate_context(state))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
