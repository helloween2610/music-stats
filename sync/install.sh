#!/bin/zsh
# Install (or update) the launchd agent that pushes the Apple Music export (iCloud Drive
# Library.xml) to the stats server when the app's "Đồng bộ thư viện" button asks for it:
# every 3 minutes it checks GET /library/sync-request and syncs only if a request is pending.
# Run again after editing library_sync.py. Uninstall: ./install.sh --uninstall
set -euo pipefail

LABEL=com.minlab.music-stats.library-sync
HERE=${0:A:h}
APP="$HOME/Library/Application Support/music-stats"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/music-stats-library-sync.log"
PY=$(command -v python3)

launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
if [[ ${1:-} == --uninstall ]]; then rm -f "$PLIST"; echo "đã gỡ $LABEL"; exit 0; fi

mkdir -p "$APP" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
# The script runs from the home folder so it works when the "MIN LAB" volume isn't mounted.
cp "$HERE/library_sync.py" "$APP/library_sync.py"

if [[ ! -f "$APP/config.json" ]]; then
  TOKEN=$(grep '^APP_TOKEN=' "$HERE/../server/.dev.vars" | cut -d= -f2-)
  "$PY" -c 'import json,sys; json.dump({"url": "https://stats.helloween2610.workers.dev", "token": sys.argv[1]}, open(sys.argv[2], "w"))' "$TOKEN" "$APP/config.json"
  chmod 600 "$APP/config.json"
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$PY</string><string>$APP/library_sync.py</string><string>--poll</string></array>
  <key>StartInterval</key><integer>180</integer>
  <key>RunAtLoad</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$UID" "$PLIST"
echo "đã cài $LABEL · nhật ký: $LOG"
