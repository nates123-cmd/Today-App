#!/bin/sh
# Installs the Board launcher as a launchd agent on this Mac, so the Today
# Board can start Claude Code sessions. Run it yourself, once:
#
#   sh tools/board-launcher/install.sh
#
# Re-running it updates the installed copy and restarts it. To remove it:
#
#   launchctl bootout gui/$(id -u)/com.nate.board-launcher
#   rm ~/Library/LaunchAgents/com.nate.board-launcher.plist

set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/board-launcher"
PLIST="$HOME/Library/LaunchAgents/com.nate.board-launcher.plist"
LABEL="com.nate.board-launcher"
PY="/usr/bin/python3"

mkdir -p "$DEST" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cp "$HERE/launcher.py" "$DEST/launcher.py"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PY</string>
    <string>$DEST/launcher.py</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/board-launcher.log</string>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/board-launcher.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
sleep 1
if curl -s -H "Origin: https://nates123-cmd.github.io" http://127.0.0.1:8796/health | grep -q '"ok": true'; then
  echo "Board launcher is running on 127.0.0.1:8796."
else
  echo "Installed, but it did not answer yet. Check ~/Library/Logs/board-launcher.log"
fi
