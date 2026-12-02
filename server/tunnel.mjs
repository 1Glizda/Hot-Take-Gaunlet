/**
 * Optional Cloudflare Quick Tunnel Manager (`cloudflared tunnel --url http://localhost:<PORT>`).
 * - Never spawned in default Offline LAN mode (zero external calls).
 * - Automatically detects `cloudflared`, parses `https://*.trycloudflare.com` in real time,
 *   and guarantees child cleanup on stop or parent process exit.
 */

import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const TRYCLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const ANSI_RE = /\x1b\[[0-9;]*m/g;

export const CLOUDFLARED_INSTALL_HINT =
  process.platform === 'darwin'
    ? 'brew install cloudflared'
    : 'Install cloudflared from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';

function isExecutableFile(filePath) {
  try {
    fs.accessSync(filePath, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function findCloudflared(customBin = process.env.CLOUDFLARED_BIN) {
  if (customBin !== undefined && customBin !== null && String(customBin).length > 0) {
    return isExecutableFile(customBin) ? customBin : null;
  }
  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'cloudflared.exe' : 'cloudflared';
  const home = os.homedir();
  const candidates = isWin
    ? [
        path.join(process.cwd(), 'runtime', 'cloudflared.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
        path.join(home, 'cloudflared.exe'),
      ]
    : [
        '/opt/homebrew/bin/cloudflared',
        '/usr/local/bin/cloudflared',
        '/usr/bin/cloudflared',
        path.join(home, '.local', 'bin', 'cloudflared'),
        path.join(home, 'bin', 'cloudflared'),
      ];
  for (const p of candidates) {
    if (isExecutableFile(p)) return p;
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const full = path.join(dir, exeName);
    if (isExecutableFile(full)) return full;
  }
  return null;
}

async function waitForPublicDnsReady(publicUrl, shouldAbort) {
  let hostname;
  try {
    hostname = new URL(publicUrl).hostname;
  } catch {
    return;
  }
  // Query Cloudflare's authoritative 1.1.1.1 directly so macOS mDNSResponder never caches NXDOMAIN
  const resolver = new dns.Resolver();
  try {
    resolver.setServers(['1.1.1.1', '1.0.0.1']);
  } catch {
    return;
  }
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline && !shouldAbort()) {
    try {
      const addrs = await resolver.resolve4(hostname);
      if (addrs && addrs.length > 0) {
        // Brief grace period for local ISP/cellular resolvers to see the new record
        await new Promise((r) => setTimeout(r, 1200));
        return;
      }
    } catch {
      // Not propagated yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

export function createTunnelManager({ onChange, binaryPath, startupTimeoutMs = 30000, verifyDns } = {}) {
  const shouldVerifyDns = verifyDns ?? (process.env.BRK_SKIP_TUNNEL_DNS_WAIT !== '1');
  let proc = null;
  let stopping = false;
  let startPromise = null;
  let startupTimer = null;
  let activePort = null;

  const status = {
    mode: 'lan', // 'lan' | 'internet'
    state: 'off', // 'off' | 'starting' | 'online' | 'error'
    publicUrl: null,
    error: null,
    installHint: null,
    pid: null,
  };

  function getStatus() {
    return { ...status };
  }

  function emitChange() {
    if (typeof onChange === 'function') {
      try {
        onChange(getStatus());
      } catch {
        // ignore listener errors
      }
    }
  }

  function clearStartupTimer() {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
  }

  function killSync() {
    clearStartupTimer();
    stopping = true;
    const child = proc;
    proc = null;
    status.pid = null;
    if (child && child.pid) {
      try {
        process.kill(child.pid, 'SIGTERM');
      } catch {
        // already exited
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }
  }

  function stop() {
    clearStartupTimer();
    startPromise = null;
    activePort = null;
    const child = proc;
    stopping = true;
    proc = null;

    const finalizeState = () => {
      status.mode = 'lan';
      status.state = 'off';
      status.publicUrl = null;
      status.error = null;
      status.installHint = null;
      status.pid = null;
      stopping = false;
      emitChange();
    };

    if (!child || child.exitCode !== null || child.signalCode !== null) {
      finalizeState();
      return Promise.resolve({ ok: true, status: getStatus() });
    }

    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceKillTimer);
        finalizeState();
        resolve({ ok: true, status: getStatus() });
      };

      const forceKillTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        done();
      }, 1500);

      child.once('exit', done);
      child.once('close', done);

      try {
        child.kill('SIGTERM');
      } catch {
        done();
      }
    });
  }

  async function start(port) {
    if (!port) {
      return { ok: false, code: 'INVALID_PORT', message: 'Server port is not ready.' };
    }

    if (proc && activePort === port && (status.state === 'starting' || status.state === 'online')) {
      if (status.state === 'online') {
        return { ok: true, publicUrl: status.publicUrl, status: getStatus() };
      }
      if (startPromise) return startPromise;
    }

    const bin = findCloudflared(binaryPath);
    if (!bin) {
      status.mode = 'lan';
      status.state = 'error';
      status.publicUrl = null;
      status.error = 'cloudflared is not installed.';
      status.installHint = CLOUDFLARED_INSTALL_HINT;
      status.pid = null;
      emitChange();
      return {
        ok: false,
        code: 'CLOUDFLARED_MISSING',
        message: `cloudflared is not installed. Install with: ${CLOUDFLARED_INSTALL_HINT}`,
        installHint: CLOUDFLARED_INSTALL_HINT,
        status: getStatus(),
      };
    }

    if (proc) {
      await stop();
    }

    stopping = false;
    activePort = port;
    status.mode = 'internet';
    status.state = 'starting';
    status.publicUrl = null;
    status.error = null;
    status.installHint = null;
    status.pid = null;
    emitChange();

    startPromise = new Promise((resolve) => {
      let resolved = false;
      let tailLog = '';

      const finish = (result) => {
        if (resolved) return;
        resolved = true;
        clearStartupTimer();
        startPromise = null;
        resolve(result);
      };

      let child;
      try {
        child = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        status.mode = 'lan';
        status.state = 'error';
        status.error = `Failed to launch cloudflared: ${err.message}`;
        status.installHint = CLOUDFLARED_INSTALL_HINT;
        emitChange();
        finish({
          ok: false,
          code: 'SPAWN_FAILED',
          message: status.error,
          installHint: CLOUDFLARED_INSTALL_HINT,
          status: getStatus(),
        });
        return;
      }

      proc = child;
      status.pid = child.pid || null;
      emitChange();

      let discoveredUrl = null;
      const inspectChunk = (buf) => {
        const txt = buf.toString('utf8').replace(ANSI_RE, '');
        tailLog = (tailLog + txt).slice(-1200);
        const match = TRYCLOUDFLARE_RE.exec(txt);
        if (match && !discoveredUrl) {
          discoveredUrl = match[0];
          const publish = () => {
            if (stopping || proc !== child || resolved) return;
            status.mode = 'internet';
            status.state = 'online';
            status.publicUrl = discoveredUrl;
            status.error = null;
            status.installHint = null;
            emitChange();
            finish({ ok: true, publicUrl: status.publicUrl, status: getStatus() });
          };
          if (shouldVerifyDns) {
            waitForPublicDnsReady(discoveredUrl, () => stopping || proc !== child || resolved).then(publish);
          } else {
            publish();
          }
        }
      };

      child.stdout?.on('data', inspectChunk);
      child.stderr?.on('data', inspectChunk);

      child.on('error', (err) => {
        if (proc === child) proc = null;
        if (stopping) {
          finish({ ok: false, code: 'STOPPED', message: 'Tunnel stopped.', status: getStatus() });
          return;
        }
        status.mode = 'lan';
        status.state = 'error';
        status.publicUrl = null;
        status.pid = null;
        status.error = `cloudflared error: ${err.message}`;
        emitChange();
        finish({ ok: false, code: 'TUNNEL_ERROR', message: status.error, status: getStatus() });
      });

      child.on('exit', (code, signal) => {
        if (proc === child) proc = null;
        status.pid = null;
        if (stopping) {
          finish({ ok: false, code: 'STOPPED', message: 'Tunnel stopped.', status: getStatus() });
          return;
        }
        const reason = signal ? `signal ${signal}` : `code ${code}`;
        const detail = tailLog.trim().split('\n').slice(-2).join(' ').slice(0, 180);
        status.mode = 'lan';
        status.state = 'error';
        status.publicUrl = null;
        status.error = detail ? `Cloudflare Tunnel exited (${reason}): ${detail}` : `Cloudflare Tunnel exited (${reason}).`;
        emitChange();
        finish({ ok: false, code: 'TUNNEL_EXITED', message: status.error, status: getStatus() });
      });

      startupTimer = setTimeout(() => {
        if (resolved) return;
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        if (proc === child) proc = null;
        status.mode = 'lan';
        status.state = 'error';
        status.publicUrl = null;
        status.pid = null;
        status.error = 'Timed out waiting for Cloudflare Tunnel URL.';
        emitChange();
        finish({ ok: false, code: 'TUNNEL_TIMEOUT', message: status.error, status: getStatus() });
      }, startupTimeoutMs);
    });

    return startPromise;
  }

  return {
    getStatus,
    start,
    stop,
    killSync,
    isAvailable: () => Boolean(findCloudflared(binaryPath)),
  };
}
