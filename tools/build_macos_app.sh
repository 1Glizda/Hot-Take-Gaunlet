#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Bracketeering LAN"
APP_BUNDLE="${ROOT}/${APP_NAME}.app"
CONTENTS="${APP_BUNDLE}/Contents"
MACOS_DIR="${CONTENTS}/MacOS"
RESOURCES="${CONTENTS}/Resources"
BUILD_TMP="$(mktemp -d)"
trap 'rm -rf "${BUILD_TMP}"' EXIT

echo "Building ${APP_BUNDLE}..."
rm -rf "${APP_BUNDLE}"
mkdir -p "${MACOS_DIR}" "${RESOURCES}"

# 1. Build .icns icon from extracted Bracketeering sprites
ICONSET="${BUILD_TMP}/AppIcon.iconset"
PYTHON_BIN="/opt/miniconda3/bin/python3"
if [ ! -x "${PYTHON_BIN}" ]; then
  PYTHON_BIN="$(command -v python3)"
fi
"${PYTHON_BIN}" "${ROOT}/macos/make_icon.py" "${ICONSET}"
iconutil -c icns "${ICONSET}" -o "${RESOURCES}/AppIcon.icns"

# 2. Compile native arm64 Swift AppKit + WebKit executable
SWIFT_SRC="${BUILD_TMP}/LauncherApp.swift"
sed "s|__PROJECT_ROOT__|${ROOT}|g" "${ROOT}/macos/LauncherApp.swift" > "${SWIFT_SRC}"
swiftc -O \
  -framework Cocoa \
  -framework WebKit \
  "${SWIFT_SRC}" \
  -o "${MACOS_DIR}/BracketeeringLAN"

# 3. Write Info.plist with local-network & high-DPI settings
cat > "${CONTENTS}/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>BracketeeringLAN</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.local.bracketeering-lan</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Bracketeering LAN</string>
  <key>CFBundleDisplayName</key>
  <string>Bracketeering LAN</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

# 4. Ad-hoc codesign so macOS launches cleanly without warnings
codesign --force --deep --sign - "${APP_BUNDLE}"

echo "Built successfully: ${APP_BUNDLE}"
ls -lh "${MACOS_DIR}/BracketeeringLAN" "${RESOURCES}/AppIcon.icns"
