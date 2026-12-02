#!/usr/bin/env bash
# Build a 100% self-contained, zero-install 64-bit Windows playable app:
#   Bracketeering-Windows/Bracketeering LAN.exe  +  Bracketeering-Windows.zip
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$ROOT/Bracketeering-Windows"
OUT_ZIP="$ROOT/Bracketeering-Windows.zip"
CACHE_DIR="$ROOT/windows/.cache"
NODE_VER="v20.19.4"
NODE_URL="https://nodejs.org/dist/${NODE_VER}/win-x64/node.exe"
NODE_CACHE="$CACHE_DIR/node-${NODE_VER}-win-x64.exe"

export PATH="/usr/local/opt/node@20/bin:$PATH"

echo "[1/6] Generating Windows multi-size .ico icon..."
python3 "$ROOT/windows/make_ico.py" "$ROOT/windows/app.ico"

echo "[2/6] Compiling native 64-bit Windows GUI launcher (Bracketeering LAN.exe)..."
TMP_BUILD="$(mktemp -d)"
trap 'rm -rf "$TMP_BUILD"' EXIT

x86_64-w64-mingw32-windres \
  -I "$ROOT/windows" \
  "$ROOT/windows/resource.rc" \
  -O coff -o "$TMP_BUILD/resource.o"

x86_64-w64-mingw32-gcc \
  -O2 -Wall -Wextra -mwindows -municode \
  "$ROOT/windows/launcher.c" \
  "$TMP_BUILD/resource.o" \
  -o "$TMP_BUILD/Bracketeering LAN.exe" \
  -lcomctl32 -lshell32 -lgdi32 -luser32 -lkernel32

echo "[3/6] Fetching portable Windows x64 Node.js (${NODE_VER})..."
mkdir -p "$CACHE_DIR"
if [ ! -s "$NODE_CACHE" ]; then
  curl -fL --retry 3 --progress-bar "$NODE_URL" -o "$NODE_CACHE.tmp"
  mv "$NODE_CACHE.tmp" "$NODE_CACHE"
fi

echo "[4/6] Assembling self-contained Bracketeering-Windows/ folder..."
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/runtime" "$OUT_DIR/assets/audio/media"

cp "$TMP_BUILD/Bracketeering LAN.exe" "$OUT_DIR/Bracketeering LAN.exe"
cp "$NODE_CACHE" "$OUT_DIR/runtime/node.exe"
cp "$ROOT/package.json" "$OUT_DIR/package.json"

cp -R "$ROOT/server" "$OUT_DIR/server"
cp -R "$ROOT/web" "$OUT_DIR/web"
cp -R "$ROOT/tutorial" "$OUT_DIR/tutorial"
cp -R "$ROOT/node_modules" "$OUT_DIR/node_modules"

cp -R "$ROOT/assets/fonts" "$OUT_DIR/assets/fonts"
cp -R "$ROOT/assets/sprites" "$OUT_DIR/assets/sprites"
cp -R "$ROOT/assets/data" "$OUT_DIR/assets/data"

echo "[5/6] Copying real .ogg audio clips (zero symlinks)..."
node -e "
const fs = require('fs');
const path = require('path');
const root = process.argv[1];
const outDir = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'assets/data/audio-manifest.json'), 'utf8'));
const files = new Set();
for (const cue of Object.values(manifest.cues || {})) {
  for (const c of (cue.clips || [])) {
    if (c.url && c.url.startsWith('/assets/audio/media/')) {
      files.add(path.basename(c.url));
    }
  }
}
let copied = 0, totalBytes = 0;
for (const fname of files) {
  const src = path.join(root, 'assets/audio/media', fname);
  const dst = path.join(outDir, 'assets/audio/media', fname);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    totalBytes += fs.statSync(dst).size;
    copied++;
  }
}
console.log('Copied ' + copied + ' audio clips (' + (totalBytes / 1048576).toFixed(2) + ' MB)');
" "$ROOT" "$OUT_DIR"

# Fallback console launcher + quick start README
cat > "$OUT_DIR/Start-Console.bat" <<'EOF'
@echo off
title Bracketeering LAN Server
cd /d "%~dp0"
echo Starting Bracketeering LAN (150-Player Offline Edition)...
"%~dp0runtime\node.exe" "%~dp0server\index.mjs" --port 3000 --pin 2580 --no-mdns %*
pause
EOF

cat > "$OUT_DIR/README-WINDOWS.txt" <<'EOF'
======================================================================
  BRACKETEERING LAN — 150-Player Offline Party Game (Windows 64-bit)
======================================================================

HOW TO PLAY (ZERO INSTALLATION REQUIRED):
1. Extract the entire "Bracketeering-Windows" folder anywhere on your PC.
2. Double-click "Bracketeering LAN.exe".
3. Click "Open Big Screen (TV)" to put the lobby/QR code on your TV or projector.
4. Click "Open Tutorial" to play the animated 10-beat How-to-Play rundown.
5. Click "Open Host Admin" (static PIN: 2580) to start the game, pause,
   adjust settings, or toggle optional Internet (Cloudflare Tunnel) mode.

PLAYING OVER LOCAL WI-FI (100% OFFLINE LAN):
- Make sure your Windows PC and players' phones are on the same Wi-Fi router.
- If phones cannot reach the QR link on first run, click "Allow Firewall (LAN)"
  once inside Bracketeering LAN.exe to allow local incoming connections.
- Closing "Bracketeering LAN.exe" automatically stops the local server.

PORT CONFLICTS:
- If port 3000 is already used by another game (e.g. Tee K.O.), Bracketeering
  automatically switches to 3001, 3002, etc.

ADVANCED / CUSTOM FLAGS:
- Run "Start-Console.bat" if you want to pass custom CLI arguments
  (for example: Start-Console.bat --online --port 4000).
EOF

# Remove any macOS .DS_Store clutter
find "$OUT_DIR" -name ".DS_Store" -delete

echo "[6/6] Packing Bracketeering-Windows.zip..."
rm -f "$OUT_ZIP"
(cd "$ROOT" && zip -qr "$OUT_ZIP" "Bracketeering-Windows")

echo ""
echo "WINDOWS BUILD COMPLETE!"
echo "  Folder : $OUT_DIR"
echo "  Exe    : $OUT_DIR/Bracketeering LAN.exe"
echo "  Zip    : $OUT_ZIP ($(du -sh "$OUT_ZIP" | awk '{print $1}'))"
