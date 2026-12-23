#!/bin/bash
# Install (or update) the musts gate hook for Claude Code on this Mac.
#   tools/musts-gate/install.sh            install / update
#   tools/musts-gate/install.sh --remove   take the hook out of settings.json
# Backs up ~/.claude/settings.json before touching it. Idempotent.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.claude/hooks/musts-gate.py"
SETTINGS="$HOME/.claude/settings.json"
CMD="/usr/bin/python3 $DEST"

if [[ "${1:-}" != "--remove" ]]; then
  mkdir -p "$(dirname "$DEST")"
  cp "$HERE/musts-gate.py" "$DEST"
  cp "$HERE/musts" "$HOME/.claude/hooks/musts"
  chmod +x "$DEST" "$HOME/.claude/hooks/musts"
fi
cp "$SETTINGS" "$SETTINGS.bak-musts-gate"

/usr/bin/python3 - "$SETTINGS" "$CMD" "${1:-}" <<'PY'
import json, sys
path, cmd, mode = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(path))
groups = d.setdefault("hooks", {}).setdefault("UserPromptSubmit", [])
# Drop any earlier copy of this hook.
for g in groups:
    g["hooks"] = [h for h in g.get("hooks", []) if "musts-gate" not in h.get("command", "")]
groups[:] = [g for g in groups if g.get("hooks")]
if mode != "--remove":
    groups.insert(0, {"hooks": [{"type": "command", "command": cmd, "timeout": 10}]})
json.dump(d, open(path, "w"), indent=2)
open(path, "a").write("\n")
print("removed" if mode == "--remove" else "installed", "->", cmd)
PY
