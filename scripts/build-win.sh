#!/usr/bin/env bash
# Builds HologramLab-<version>-win-x64.zip: stock Electron runtime + the app in resources/app.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./app/package.json').version")
ELECTRON_VERSION=33.2.0
BUILD=build
WIN=$BUILD/win

mkdir -p "$BUILD"
if [ ! -f "$BUILD/electron-win.zip" ]; then
  curl -L -o "$BUILD/electron-win.zip" \
    "https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION/electron-v$ELECTRON_VERSION-win32-x64.zip"
fi

rm -rf "$WIN"
mkdir -p "$WIN"
( cd "$WIN" && 7z x -y ../electron-win.zip > /dev/null )

rm -rf "$WIN/resources/app" "$WIN/resources/default_app.asar"
mkdir -p "$WIN/resources/app"
rsync -a --exclude test app/ "$WIN/resources/app/"
mv "$WIN/electron.exe" "$WIN/HologramLab.exe"
( cd "$WIN/locales" && ls | grep -v '^en-US.pak$' | xargs -r rm -f )

rm -f "$BUILD/HologramLab-$VERSION-win-x64.zip"
( cd "$WIN" && 7z a -tzip -mx=5 "../HologramLab-$VERSION-win-x64.zip" . > /dev/null )
ls -la "$BUILD/HologramLab-$VERSION-win-x64.zip"
