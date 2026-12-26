#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_APP="$ROOT_DIR/build/macos/Sổ Nghe Nhạc.app"
INSTALL_DIR="$HOME/Applications"
INSTALLED_APP="$INSTALL_DIR/Sổ Nghe Nhạc.app"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

"$ROOT_DIR/scripts/build-macos-app.sh"
mkdir -p "$INSTALL_DIR"

if pgrep -x StatsMac >/dev/null 2>&1; then
  osascript -e 'tell application "Sổ Nghe Nhạc" to quit' >/dev/null 2>&1 || true
  for _ in {1..30}; do
    pgrep -x StatsMac >/dev/null 2>&1 || break
    sleep 0.1
  done
  if pgrep -x StatsMac >/dev/null 2>&1; then
    pkill -TERM -x StatsMac
    for _ in {1..30}; do
      pgrep -x StatsMac >/dev/null 2>&1 || break
      sleep 0.1
    done
  fi
fi

if pgrep -x StatsMac >/dev/null 2>&1; then
  echo "Không thể đóng bản Sổ Nghe Nhạc đang chạy." >&2
  exit 1
fi

if [[ -x "$LSREGISTER" ]]; then
  "$LSREGISTER" -u "$SOURCE_APP" >/dev/null 2>&1 || true
  "$LSREGISTER" -u "$INSTALLED_APP" >/dev/null 2>&1 || true
fi

ditto "$SOURCE_APP" "$INSTALLED_APP"
SIGN_IDENTITY="${MACOS_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk -F '"' '/Developer ID Application|Apple Development/ { print $2; exit }')}"
if [[ -z "$SIGN_IDENTITY" ]]; then
  SIGN_IDENTITY="-"
fi
codesign --force --deep --timestamp=none --sign "$SIGN_IDENTITY" "$INSTALLED_APP"
codesign --verify --deep --strict "$INSTALLED_APP"
touch "$INSTALLED_APP"
if [[ -x "$LSREGISTER" ]]; then
  "$LSREGISTER" -f "$INSTALLED_APP" >/dev/null
fi
killall Dock >/dev/null 2>&1 || true
open "$INSTALLED_APP"
echo "$INSTALLED_APP"
