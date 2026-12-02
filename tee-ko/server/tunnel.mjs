import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEE_KO_ROOT = path.resolve(__dirname, "..");

const CANDIDATES =
  process.platform === "win32"
    ? [
        path.join(TEE_KO_ROOT, "runtime", "cloudflared.exe"),
        "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
        "C:\\Program Files\\cloudflared\\cloudflared.exe",
        "cloudflared.exe",
        "cloudflared",
      ]
    : [
        path.join(TEE_KO_ROOT, "runtime", "cloudflared"),
        path.join(os.homedir(), ".local/bin/cloudflared"),
        "/opt/homebrew/bin/cloudflared",
        "/usr/local/bin/cloudflared",
        "cloudflared",
      ];

function findCloudflared() {
  for (const p of CANDIDATES) {
    if (p === "cloudflared" || p === "cloudflared.exe" || fs.existsSync(p)) return p;
  }
  return null;
}

export function startCloudflareTunnel(port, onUrl, onLog = () => {}) {
  const bin = findCloudflared();
  if (!bin) {
    throw new Error("cloudflared binary not found for --online mode");
  }

  const proc = spawn(bin, ["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate"], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let resolvedUrl = null;
  const regex = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

  function handleChunk(chunk) {
    const text = chunk.toString("utf8");
    onLog(text);
    if (!resolvedUrl) {
      const m = text.match(regex);
      if (m) {
        resolvedUrl = m[0];
        onUrl(resolvedUrl);
      }
    }
  }

  proc.stdout.on("data", handleChunk);
  proc.stderr.on("data", handleChunk);

  return {
    proc,
    stop() {
      if (!proc.killed) {
        proc.kill("SIGTERM");
      }
    },
  };
}
