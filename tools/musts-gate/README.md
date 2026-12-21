# Musts gate

Rule: no personal Claude Code session opens until today's musts are done.

- Name 1 to 3 musts on the Tomorrow plan (each needs a first physical action; flag the worst one).
- Check them off on Live.
- The hook (`musts-gate.py`, UserPromptSubmit) asks the `today-gate` edge fn once per session per day.
  - all done, or weekend with none named: pass
  - `override: <reason>`: pass, logged in `today_gate_events`
  - else: prompt blocked, musts + first action shown
- Exempt: `/remind`, `/note`, `/x`, `/park`, `/recap`, `/focus-mode`, `/today`, `/rename`, `/bluf`, `/c`, `/capture`, and any headless run.
- Fails open on any network, key or server error.

Install / update: `tools/musts-gate/install.sh`. Remove: `tools/musts-gate/install.sh --remove`.
Emergency off: `touch ~/.config/musts-gate/off`.
Test without logging: `MUSTS_GATE_DRY=1 MUSTS_GATE_STATE=/tmp/x`.
Auth: reuses `CAPTURE_KEY` from `~/.config/capture-reminders.env`.
