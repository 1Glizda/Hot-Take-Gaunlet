#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST_DIR="${ROOT}/dist-win"
APP_DIR="${DIST_DIR}/Tee K.O. LAN"
CACHE_DIR="${ROOT}/.win-cache"
BUILD_TMP="$(mktemp -d)"
trap 'rm -rf "${BUILD_TMP}"' EXIT

NODE_VER="v20.19.4"
NODE_ZIP_NAME="node-${NODE_VER}-win-x64.zip"
NODE_URL="https://nodejs.org/dist/${NODE_VER}/${NODE_ZIP_NAME}"
CF_EXE_NAME="cloudflared-windows-amd64.exe"
CF_URL="https://github.com/cloudflare/cloudflared/releases/latest/download/${CF_EXE_NAME}"

echo "=== Building Portable Windows Playable App for Tee K.O. LAN ==="
mkdir -p "${CACHE_DIR}" "${DIST_DIR}"
rm -rf "${APP_DIR}"
mkdir -p "${APP_DIR}/runtime"

# 1. Generate multi-resolution Windows app.ico
PYTHON_BIN="/opt/miniconda3/bin/python3"
if [ ! -x "${PYTHON_BIN}" ]; then
  PYTHON_BIN="$(command -v python3)"
fi
"${PYTHON_BIN}" "${ROOT}/windows/make_ico.py" "${BUILD_TMP}/app.ico"
cp "${ROOT}/windows/app.manifest" "${BUILD_TMP}/app.manifest"
cp "${ROOT}/windows/resource.rc" "${BUILD_TMP}/resource.rc"

# 2. Compile Windows resource (.res) + native 64-bit Win32 GUI executable
echo "[1/4] Cross-compiling Tee K.O. LAN.exe (x86_64 Windows GUI)..."
(cd "${BUILD_TMP}" && x86_64-w64-mingw32-windres resource.rc -O coff -o resource.o)
x86_64-w64-mingw32-gcc -O2 -Wall -Wextra -mwindows -municode \
  "${ROOT}/windows/LauncherWin.c" \
  "${BUILD_TMP}/resource.o" \
  -o "${APP_DIR}/Tee K.O. LAN.exe" \
  -lcomctl32 -lshell32 -lgdi32 -luser32

# 3. Fetch & cache portable Windows node.exe + cloudflared.exe (zero-install on Windows!)
echo "[2/4] Bundling portable Windows runtime (node.exe ${NODE_VER} + cloudflared.exe)..."
if [ ! -f "${CACHE_DIR}/node.exe" ]; then
  echo "  -> Downloading official Node.js ${NODE_VER} Windows x64 binary..."
  curl -fsSL "${NODE_URL}" -o "${BUILD_TMP}/${NODE_ZIP_NAME}"
  unzip -joq "${BUILD_TMP}/${NODE_ZIP_NAME}" "node-${NODE_VER}-win-x64/node.exe" -d "${CACHE_DIR}"
fi
cp "${CACHE_DIR}/node.exe" "${APP_DIR}/runtime/node.exe"

if [ ! -f "${CACHE_DIR}/cloudflared.exe" ]; then
  echo "  -> Downloading official cloudflared Windows x64 binary..."
  curl -fsSL "${CF_URL}" -o "${CACHE_DIR}/cloudflared.exe"
fi
cp "${CACHE_DIR}/cloudflared.exe" "${APP_DIR}/runtime/cloudflared.exe"

# 4. Copy pure-JS server, frontend, offline assets, tutorial, and node_modules (zero native addons!)
echo "[3/4] Staging offline Tee K.O. game files & 1080p tutorial..."
cp -R "${ROOT}/server" "${APP_DIR}/server"
cp -R "${ROOT}/web" "${APP_DIR}/web"
cp -R "${ROOT}/assets" "${APP_DIR}/assets"
cp -R "${ROOT}/tutorial" "${APP_DIR}/tutorial"
cp -R "${ROOT}/node_modules" "${APP_DIR}/node_modules"
cp "${ROOT}/package.json" "${APP_DIR}/package.json"
cp "${ROOT}/game.manifest.json" "${APP_DIR}/game.manifest.json"

cat > "${APP_DIR}/README-WINDOWS.txt" << 'EOF'
============================================================
  TEE K.O. LAN — PORTABLE WINDOWS PLAYABLE APP (150 PLAYERS)
============================================================

ZERO INSTALL REQUIRED!
Node.js and Cloudflare Tunnel are already bundled in runtime\.

HOW TO PLAY:
1. Extract this entire "Tee K.O. LAN" folder anywhere on your Windows 10/11 PC.
2. Double-click "Tee K.O. LAN.exe".
   - If Windows Firewall prompts for Private/Public networks, click "Allow access"
     so mobile phones on your Wi-Fi can connect!
   - If Windows SmartScreen warns about an unsigned app, click
     "More info" -> "Run anyway".
3. Click "OPEN BIG SCREEN (TV)" for the projector/TV display.
4. Click "OPEN HOST PANEL" to start the game, moderate selfies, or censor shirts.
5. Click "OPEN 1080p TUTORIAL" for the presenter-friendly animated how-to-play rundown.
6. Optional: Click "MODE: OFFLINE LAN" to switch to "INTERNET TUNNEL" (trycloudflare.com)
   so players outside your Wi-Fi can join over cellular/internet.

Closing the Tee K.O. LAN window automatically shuts down the server cleanly.
EOF

# 5. Create ready-to-transfer ZIP package
echo "[4/4] Creating Tee-KO-LAN-Windows-x64.zip..."
rm -f "${DIST_DIR}/Tee-KO-LAN-Windows-x64.zip"
(cd "${DIST_DIR}" && zip -rq "Tee-KO-LAN-Windows-x64.zip" "Tee K.O. LAN")

echo ""
echo "BUILT SUCCESSFULLY!"
file "${APP_DIR}/Tee K.O. LAN.exe"
ls -lh "${APP_DIR}/Tee K.O. LAN.exe" "${APP_DIR}/runtime/node.exe" "${APP_DIR}/runtime/cloudflared.exe" "${DIST_DIR}/Tee-KO-LAN-Windows-x64.zip"
