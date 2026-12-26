#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="$ROOT_DIR/build/macos"
export TMPDIR="$BUILD_DIR/tmp"
APP_DIR="$BUILD_DIR/Sổ Nghe Nhạc.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
ICONSET_DIR="$BUILD_DIR/AppIcon.iconset"
MACOS_DEPLOYMENT_TARGET="11.0"
SWIFT_SOURCES=(
  "$ROOT_DIR/ios/App/App/NASWaveformStore.swift"
  "$ROOT_DIR/ios/App/App/PlaylistRosterStore.swift"
  "$ROOT_DIR/ios/App/App/CloudPlayStore.swift"
  "$ROOT_DIR/macos/StatsMac/MusicBridge.swift"
  "$ROOT_DIR/macos/StatsMac/main.swift"
)

cd "$ROOT_DIR"
mkdir -p "$TMPDIR"
npm run build:web

rm -rf "$APP_DIR" "$ICONSET_DIR"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR/Web" "$ICONSET_DIR"
ditto "$ROOT_DIR/dist-web" "$RESOURCES_DIR/Web"
# The native shell enters only through mac.html. Keeping the standalone browser
# and preview entry points bloats the signed bundle and previously left stale,
# unreachable chunks in releases.
rm -f \
  "$RESOURCES_DIR/Web/browser.html" \
  "$RESOURCES_DIR/Web/index.html" \
  "$RESOURCES_DIR/Web/mac-full-preview.html" \
  "$RESOURCES_DIR/Web/web.html"
find "$RESOURCES_DIR/Web/assets" -maxdepth 1 -type f \
  \( -name 'browser-*.js' -o -name 'browser-*.css' \) -delete
cp "$ROOT_DIR/src/assets/sounds/cassette-button.wav" "$RESOURCES_DIR/CassetteButton.wav"
cp "$ROOT_DIR/src/assets/mono-logo-transparent.png" "$RESOURCES_DIR/MonoLaunch.png"
cp "$ROOT_DIR/macos/StatsMac/Info.plist" "$CONTENTS_DIR/Info.plist"

for arch in arm64 x86_64; do
  swiftc \
    -swift-version 5 \
    -O \
    -target "$arch-apple-macosx$MACOS_DEPLOYMENT_TARGET" \
    -framework AppKit \
    -framework AVFoundation \
    -framework Accelerate \
    -framework CloudKit \
    -framework iTunesLibrary \
    -framework Network \
    -framework Security \
    -framework WebKit \
    -lsqlite3 \
    "${SWIFT_SOURCES[@]}" \
    -o "$BUILD_DIR/StatsMac-$arch"
done

lipo -create \
  "$BUILD_DIR/StatsMac-arm64" \
  "$BUILD_DIR/StatsMac-x86_64" \
  -output "$MACOS_DIR/StatsMac"

ICON_SOURCE="$ROOT_DIR/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
MAC_ICON_SOURCE="$BUILD_DIR/AppIcon-rounded.png"
swift "$ROOT_DIR/scripts/round-macos-icon.swift" "$ICON_SOURCE" "$MAC_ICON_SOURCE"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$MAC_ICON_SOURCE" --out "$ICONSET_DIR/icon_${size}x${size}.png" >/dev/null
  double_size=$((size * 2))
  sips -z "$double_size" "$double_size" "$MAC_ICON_SOURCE" --out "$ICONSET_DIR/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET_DIR" -o "$RESOURCES_DIR/AppIcon.icns"

SIGN_IDENTITY="${MACOS_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk -F '"' '/Developer ID Application|Apple Development/ { print $2; exit }')}"
if [[ -z "$SIGN_IDENTITY" ]]; then
  SIGN_IDENTITY="-"
fi
xattr -cr "$APP_DIR"
codesign --force --deep --timestamp=none --sign "$SIGN_IDENTITY" "$APP_DIR"
codesign --verify --deep --strict "$APP_DIR"
echo "$APP_DIR"
