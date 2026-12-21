# Musts gate

Rule: no personal Claude Code session opens until today's musts are done.

- Name 1 to 3 musts on the Tomorrow plan (each needs a first physical action; flag the worst one).
- Check them off on Live.
- Also on the Board (desktop, `#board`) and at the top of Morning.
- The hook (`musts-gate.py`, UserPromptSubmit), on every prompt until the session is open:
  - weekday, nothing named: blocked with "Wait. What do you need to do today?"; the next prompt is saved as the musts (one per line, or `;` / `,` separated, cap 3)
  - musts named, some open: prompt goes through with context telling Claude to do only must-related work and refuse the rest
  - `done <n>`: checks off must n from chat
  - all done, or weekend with none named: open for every session
  - `override, <reason>` (or `override: ...`): this session open for the day, logged in `today_gate_events`
- Exempt: `/remind`, `/note`, `/x`, `/park`, `/recap`, `/focus-mode`, `/today`, `/rename`, `/bluf`, `/c`, `/capture`, and any headless run.
- Fails open on any network, key or server error.

Install / update: `tools/musts-gate/install.sh`. Remove: `tools/musts-gate/install.sh --remove`.
Emergency off: `touch ~/.config/musts-gate/off`.
Test without logging: `MUSTS_GATE_DRY=1 MUSTS_GATE_STATE=/tmp/x`.
Auth: reuses `CAPTURE_KEY` from `~/.config/capture-reminders.env`.
