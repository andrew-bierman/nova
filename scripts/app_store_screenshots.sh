#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=${BUILD_ROOT:-"$PWD/.build/screenshots"}
export TMPDIR="$root/tmp"
mkdir -p "$TMPDIR" "$root/raw"
scheme=$(plutil -extract app.scheme raw -o - scripts/screenshots.json)
nice -n 10 xcodebuild -jobs 3 -project Nova.xcodeproj -scheme "$scheme" -configuration Release \
  -destination 'platform=macOS' -derivedDataPath "$root" CODE_SIGNING_ALLOWED=NO build
swift scripts/capture-window.swift "$root/Build/Products/Release/Nova.app" "$root/raw/macos.png"
nice -n 10 uv run --with pillow==12.2.0 python scripts/frame_asc_screenshots.py "$root/raw"
