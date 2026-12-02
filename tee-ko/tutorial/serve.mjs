import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEE_KO_ROOT = path.resolve(__dirname, "..");
const ASSETS_ROOT = path.join(TEE_KO_ROOT, "assets");
const SHARED_ROOT = path.join(TEE_KO_ROOT, "web", "shared");

const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const PORT = Number(portIdx !== -1 && args[portIdx + 1] ? args[portIdx + 1] : process.env.PORT || 3020);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".ogg": "audio/ogg",
};

function sendFile(res, rootDir, relPath) {
  const safe = path.posix.normalize("/" + relPath).slice(1);
  const full = path.join(rootDir, safe);
  if (!full.startsWith(rootDir) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }
  const ext = path.extname(full).toLowerCase();
  const noCache = ext === ".html" || ext === ".js" || ext === ".mjs" || ext === ".css";
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": noCache ? "no-cache, no-store" : "public, max-age=3600",
  });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const p = url.pathname;
  if (p === "/" || p === "/index.html") return sendFile(res, __dirname, "index.html");
  if (p.startsWith("/assets/")) return sendFile(res, ASSETS_ROOT, p.slice("/assets/".length));
  if (p.startsWith("/shared/")) return sendFile(res, SHARED_ROOT, p.slice("/shared/".length));
  return sendFile(res, __dirname, p.slice(1));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n==================================================`);
  console.log(`  TEE K.O. — ANIMATED TUTORIAL RUNDOWN (1080p)`);
  console.log(`==================================================`);
  console.log(`  Open: http://127.0.0.1:${PORT}`);
  console.log(`  Keys: Space (Play/Pause) | ←/→ (Step) | R (Replay)`);
  console.log(`        M (Mute SFX) | H (Hide Controls) | F (Fullscreen)`);
  console.log(`==================================================\n`);
});
