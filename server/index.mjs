#!/usr/bin/env node
/**
 * Bracketeering Host Server (100% Offline LAN Default + Optional Cloudflare Tunnel Internet Mode)
 * - Default: 100% Offline LAN on 0.0.0.0:3000 + optional macOS mDNS (`dns-sd`), zero external calls
 * - Optional Internet Mode (`--online` / `--tunnel` or Host Admin toggle): zero-port-forwarding
 *   HTTPS/WSS via `cloudflared tunnel --url http://localhost:<PORT>`, cleanly stopped on exit
 * - Hardened for ~150 players on M1 (8GB RAM): strict room code, lobby lock, per-socket rate
 *   limits, per-message payload caps (1 KB text / 25 KB selfie), max-connection cap, WS ping/pong
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { encodeEnvelope, parseClientMessage } from './protocol.mjs';
import { generateQrSvg } from './qr.mjs';
import { createTunnelManager, CLOUDFLARED_INSTALL_HINT } from './tunnel.mjs';
import { TournamentEngine, PHASES } from './engine/tournament.mjs';
import { BotManager } from './bots.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const WEB_DIR = path.join(ROOT, 'web');
const TUTORIAL_DIR = path.join(ROOT, 'tutorial');
const CHECKPOINT_PATH = path.join(ROOT, 'state-checkpoint.json');

const CSP_HEADER =
  "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:;";

const MAX_TEXT_FRAME_BYTES = 1024; // 1 KB cap for text answers & control messages
const MAX_SELFIE_BINARY_BYTES = 25 * 1024; // 25 KB cap for decoded selfie images
const MAX_WS_PAYLOAD_BYTES = 36 * 1024; // 36 KB raw frame ceiling (fits 25 KB base64 selfie + JSON wrapper)

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

export function parseCliArgs(argv) {
  const opts = {
    port: Number(process.env.PORT || 3000),
    code: null,
    pin: null,
    resume: false,
    noMdns: false,
    online: false,
    lockLobby: false,
    maxConnections: Number(process.env.MAX_CONNECTIONS || 200),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === '--code' && argv[i + 1]) opts.code = argv[++i].toUpperCase();
    else if (a === '--pin' && argv[i + 1]) opts.pin = argv[++i];
    else if (a === '--resume') opts.resume = true;
    else if (a === '--no-mdns') opts.noMdns = true;
    else if (a === '--online' || a === '--tunnel') opts.online = true;
    else if (a === '--lock-lobby') opts.lockLobby = true;
    else if (a === '--max-connections' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 1) opts.maxConnections = Math.floor(parsed);
    }
  }
  return opts;
}

function getLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        candidates.push({ name, address: info.address });
      }
    }
  }
  const preferred =
    candidates.find((c) => c.address.startsWith('192.168.')) ||
    candidates.find((c) => c.address.startsWith('10.')) ||
    candidates[0];
  return preferred ? preferred.address : '127.0.0.1';
}

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function getClientIp(req) {
  const remote = req.socket?.remoteAddress || 'unknown';
  // Only trust proxy headers when arriving from local reverse proxy / cloudflared tunnel
  if (isLoopbackAddress(remote)) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  }
  return remote;
}

function isDirectLocalRequest(req) {
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return false;
  return isLoopbackAddress(req.socket?.remoteAddress || '');
}

function buildStaticCache() {
  const cache = new Map(); // urlPath -> { raw, gz, mime }
  if (!fs.existsSync(WEB_DIR)) return cache;
  const walk = (dir, prefix) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const urlPath = `${prefix}/${ent.name}`;
      if (ent.isDirectory()) {
        walk(full, urlPath);
      } else {
        const ext = path.extname(ent.name).toLowerCase();
        const raw = fs.readFileSync(full);
        const gz = zlib.gzipSync(raw);
        cache.set(urlPath, { raw, gz, mime: MIME_TYPES[ext] || 'application/octet-stream' });
      }
    }
  };
  walk(WEB_DIR, '');
  return cache;
}

export function createServer(cliOpts = {}) {
  const promptsPath = path.join(ASSETS_DIR, 'data', 'prompts.json');
  if (!fs.existsSync(promptsPath)) {
    throw new Error('assets/data/prompts.json missing. Run `npm run extract` first.');
  }
  const prompts = JSON.parse(fs.readFileSync(promptsPath, 'utf8'));

  const roomCode = cliOpts.code || randomRoomCode();
  const hostPin = cliOpts.pin || '2580';
  const lanIp = getLanIp();
  const port = cliOpts.port ?? 3000;
  let maxConnections = Math.max(1, Math.min(1000, Number(cliOpts.maxConnections ?? process.env.MAX_CONNECTIONS ?? 200)));
  const pingIntervalMs = Math.max(1000, Number(cliOpts.pingIntervalMs || 8000));

  let seq = 0;
  const nextSeq = () => ++seq;

  const screenClients = new Set();
  const hostClients = new Set();
  const playerSockets = new Map(); // playerId -> ws
  const tapQuota = new Map(); // playerId -> { windowStart, count }
  const pinFailByIp = new Map(); // ip -> { windowStart, count }
  const joinByIp = new Map(); // ip -> { windowStart, count }
  let rateLimitedCount = 0;
  let rejectedConnectionsCount = 0;

  const elMonitor = monitorEventLoopDelay({ resolution: 10 });
  elMonitor.enable();
  const serverStartCpu = process.cpuUsage();
  const serverStartTime = Date.now();

  const envSettings = process.env.BRK_TEST_SETTINGS
    ? JSON.parse(process.env.BRK_TEST_SETTINGS)
    : {};
  const mergedSettings = {
    ...envSettings,
    ...(cliOpts.settings || {}),
    ...(cliOpts.lockLobby ? { lobbyLocked: true } : {}),
  };
  if (envSettings.timers || cliOpts.settings?.timers) {
    mergedSettings.timers = { ...(envSettings.timers || {}), ...(cliOpts.settings?.timers || {}) };
  }

  const staticCache = buildStaticCache();

  const engine = new TournamentEngine({
    prompts,
    roomCode,
    settings: mergedSettings,
    onEmit: (type, data) => {
      if (type === 'VOTE_LIVE_TICK' || type === 'TIMER_SYNC' || type === 'PAUSE_STATE') {
        const buf = encodeEnvelope(type, data, nextSeq());
        for (const ws of screenClients) {
          if (ws.readyState === 1 && (type !== 'VOTE_LIVE_TICK' || ws.bufferedAmount < 262144)) {
            ws.send(buf);
          }
        }
        if (type === 'PAUSE_STATE' || type === 'TIMER_SYNC') {
          for (const ws of hostClients) if (ws.readyState === 1) ws.send(buf);
          for (const ws of playerSockets.values()) if (ws.readyState === 1) ws.send(buf);
        }
      }
    },
    onPhaseChange: (phase) => {
      if (phase !== PHASES.STAGE2_OVERTIME && tapQuota.size > 0) {
        tapQuota.clear();
      }
      bots.onPhaseChange(phase);
      broadcastState();
      engine.saveCheckpointAsync(CHECKPOINT_PATH);
    },
  });

  const bots = new BotManager(engine, {
    onUpdate: () => markScreenDirty(),
  });

  if (cliOpts.resume && fs.existsSync(CHECKPOINT_PATH)) {
    try {
      const cp = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8'));
      engine.restoreCheckpoint(cp);
    } catch {
      // ignore corrupted checkpoint
    }
  }

  const mdnsHost = `${os.hostname().replace(/\.local$/, '')}.local`;

  function getHostingInfo() {
    const actualPort = server.address()?.port || port;
    const st = tunnel.getStatus();
    const lanJoinUrl = `http://${lanIp}:${actualPort}/?room=${engine.roomCode}`;
    const mdnsUrl = `http://${mdnsHost}:${actualPort}/?room=${engine.roomCode}`;
    const publicJoinUrl = st.publicUrl ? `${st.publicUrl}/?room=${engine.roomCode}` : null;
    const activeJoinUrl = st.mode === 'internet' && publicJoinUrl ? publicJoinUrl : lanJoinUrl;
    return {
      mode: st.mode,
      tunnelState: st.state,
      joinUrl: activeJoinUrl,
      lanJoinUrl,
      publicJoinUrl,
      publicBaseUrl: st.publicUrl,
      mdnsUrl,
      error: st.error,
      installHint: st.installHint,
      cloudflaredAvailable: tunnel.isAvailable(),
      maxConnections,
      wsClients: wss.clients.size,
      tunnelPid: st.pid,
    };
  }

  function getEnrichedBigScreenSnapshot() {
    const snap = engine.getBigScreenSnapshot();
    snap.hosting = getHostingInfo();
    snap.botCount = bots.getBotIds().length;
    return snap;
  }

  function broadcastScreenAndHost() {
    const snap = getEnrichedBigScreenSnapshot();
    const buf = encodeEnvelope('BIGSCREEN_STATE', snap, nextSeq());
    for (const ws of screenClients) if (ws.readyState === 1) ws.send(buf);
    for (const ws of hostClients) if (ws.readyState === 1) ws.send(buf);
  }

  let lastLoggedPublicUrl = null;
  const tunnel = createTunnelManager({
    binaryPath: cliOpts.cloudflaredBin,
    startupTimeoutMs: cliOpts.tunnelStartupTimeoutMs || 25000,
    onChange: (st) => {
      if (st.state === 'online' && st.publicUrl && st.publicUrl !== lastLoggedPublicUrl) {
        lastLoggedPublicUrl = st.publicUrl;
        if (cliOpts.logTunnelEvents !== false) {
          console.log(`  Public Join: ${st.publicUrl}/?room=${engine.roomCode}`);
        }
      } else if (st.state === 'off') {
        lastLoggedPublicUrl = null;
      }
      broadcastScreenAndHost();
    },
  });

  async function setHostingMode(mode) {
    const actualPort = server.address()?.port || port;
    if (mode === 'internet') {
      return tunnel.start(actualPort);
    }
    return tunnel.stop();
  }

  function sendPlayerView(pid) {
    const ws = playerSockets.get(pid);
    if (!ws || ws.readyState !== 1) return;
    const view = engine.getClientView(pid);
    if (view) ws.send(encodeEnvelope('PLAYER_STATE', view, nextSeq()));
  }

  function broadcastState() {
    broadcastScreenAndHost();
    for (const pid of playerSockets.keys()) {
      sendPlayerView(pid);
    }
  }

  // Throttle lobby/progress updates to Big Screen at 10 Hz max during heavy join bursts
  let screenDirty = false;
  const screenFlushTimer = setInterval(() => {
    if (screenDirty) {
      screenDirty = false;
      broadcastScreenAndHost();
    }
  }, 100);

  function markScreenDirty() {
    screenDirty = true;
  }

  // Lightweight per-socket fixed-window rate limiter
  function consumeRateLimit(ws, bucketKey, maxInWindow, windowMs) {
    const now = Date.now();
    let b = ws.rateBuckets.get(bucketKey);
    if (!b || now - b.windowStart >= windowMs) {
      b = { windowStart: now, count: 0 };
      ws.rateBuckets.set(bucketKey, b);
    }
    b.count++;
    return b.count <= maxInWindow;
  }

  function recordRateViolation(ws) {
    rateLimitedCount++;
    ws.rateViolations = (ws.rateViolations || 0) + 1;
    ws.send(encodeEnvelope('ERROR', { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' }, nextSeq()));
    if (ws.rateViolations >= 15) {
      try { ws.close(1008, 'Rate limit exceeded'); } catch {}
    }
  }

  function checkPinBruteForce(ip) {
    const now = Date.now();
    const rec = pinFailByIp.get(ip);
    if (!rec || now - rec.windowStart >= 60000) return true;
    return rec.count < 10;
  }

  function recordPinFailure(ip) {
    const now = Date.now();
    let rec = pinFailByIp.get(ip);
    if (!rec || now - rec.windowStart >= 60000) {
      rec = { windowStart: now, count: 0 };
      pinFailByIp.set(ip, rec);
    }
    rec.count++;
    if (pinFailByIp.size > 1000) {
      for (const [k, v] of pinFailByIp.entries()) {
        if (now - v.windowStart >= 60000) pinFailByIp.delete(k);
      }
    }
  }

  function consumeIpJoinQuota(ip, isDirectLocal) {
    if (isDirectLocal) return true;
    const now = Date.now();
    let rec = joinByIp.get(ip);
    if (!rec || now - rec.windowStart >= 60000) {
      rec = { windowStart: now, count: 0 };
      joinByIp.set(ip, rec);
    }
    rec.count++;
    if (joinByIp.size > 1000) {
      for (const [k, v] of joinByIp.entries()) {
        if (now - v.windowStart >= 60000) joinByIp.delete(k);
      }
    }
    return rec.count <= 15;
  }

  const resolvedAssetsRoot = fs.realpathSync(ASSETS_DIR);

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request');
      return;
    }

    // Friendly routes
    if (pathname === '/' || pathname === '/play') pathname = '/play/index.html';
    else if (pathname === '/screen') pathname = '/screen/index.html';
    else if (pathname === '/host') pathname = '/host/index.html';
    else if (pathname.endsWith('/')) pathname += 'index.html';

    // API routes
    if (pathname === '/api/info') {
      const actualPort = server.address()?.port || port;
      const hosting = getHostingInfo();
      const body = JSON.stringify({
        roomCode: engine.roomCode,
        lanIp,
        port: actualPort,
        joinUrl: hosting.joinUrl,
        lanJoinUrl: hosting.lanJoinUrl,
        publicJoinUrl: hosting.publicJoinUrl,
        mdnsUrl: hosting.mdnsUrl,
        mode: hosting.mode,
        tunnelState: hosting.tunnelState,
        tunnelError: hosting.error,
        installHint: hosting.installHint,
        cloudflaredAvailable: hosting.cloudflaredAvailable,
        lobbyLocked: engine.lobbyLocked,
        maxConnections,
        wsClients: wss.clients.size,
        phase: engine.phase,
        playerCount: engine.players.size,
        language: engine.settings.language || 'ro',
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }

    if (pathname === '/api/metrics') {
      const mem = process.memoryUsage();
      const cpu = process.cpuUsage(serverStartCpu);
      const nsToMs = (ns) => Math.round((ns / 1e6) * 100) / 100;
      const hosting = getHostingInfo();
      const body = JSON.stringify({
        pid: process.pid,
        uptimeMs: Date.now() - serverStartTime,
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        externalBytes: mem.external,
        cpuUserUs: cpu.user,
        cpuSystemUs: cpu.system,
        elDelayP50Ms: nsToMs(elMonitor.percentile(50)),
        elDelayP95Ms: nsToMs(elMonitor.percentile(95)),
        elDelayP99Ms: nsToMs(elMonitor.percentile(99)),
        elDelayMaxMs: nsToMs(elMonitor.max),
        wsClients: wss.clients.size,
        maxConnections,
        playerSockets: playerSockets.size,
        screenClients: screenClients.size,
        hostClients: hostClients.size,
        tapQuotaSize: tapQuota.size,
        rateLimitedCount,
        rejectedConnectionsCount,
        mode: hosting.mode,
        tunnelState: hosting.tunnelState,
        tunnelPid: hosting.tunnelPid,
        lobbyLocked: engine.lobbyLocked,
        phase: engine.phase,
        playerCount: engine.players.size,
        connectedCount: engine.getConnectedSet().size,
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }

    if (pathname === '/api/qr.svg') {
      const hosting = getHostingInfo();
      const customTarget = reqUrl.searchParams.get('url');
      const target = customTarget && customTarget.length <= 106 ? customTarget : hosting.joinUrl;
      const svg = generateQrSvg(target);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': CSP_HEADER,
      });
      res.end(svg);
      return;
    }

    if (pathname.startsWith('/api/avatar/')) {
      const playerId = pathname.slice('/api/avatar/'.length).replace(/[^A-Za-z0-9_-]/g, '');
      const asset = playerId ? engine.getPlayerAvatarAsset(playerId) : null;
      if (!asset) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Avatar not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': asset.mime,
        'Content-Length': asset.buf.length,
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': CSP_HEADER,
      });
      res.end(asset.buf);
      return;
    }

    // Serve static web UI (pre-gzipped if built)
    if (staticCache.has(pathname)) {
      const entry = staticCache.get(pathname);
      const acceptGzip = (req.headers['accept-encoding'] || '').includes('gzip');
      const headers = {
        'Content-Type': entry.mime,
        'Cache-Control': 'no-store, must-revalidate',
        'Content-Security-Policy': CSP_HEADER,
      };
      if (acceptGzip) {
        headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        res.end(entry.gz);
      } else {
        res.writeHead(200, headers);
        res.end(entry.raw);
      }
      return;
    }

    // Serve built-in 1080p animated tutorial at `/tutorial/`
    if (pathname === '/tutorial') {
      res.writeHead(302, { Location: '/tutorial/' });
      res.end();
      return;
    }
    if (pathname.startsWith('/tutorial/')) {
      const rel = pathname === '/tutorial/' ? 'index.html' : pathname.slice('/tutorial/'.length);
      if (rel.includes('..')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const tutTarget = path.normalize(path.join(TUTORIAL_DIR, rel));
      if (tutTarget.startsWith(TUTORIAL_DIR) && fs.existsSync(tutTarget) && fs.statSync(tutTarget).isFile()) {
        const ext = path.extname(tutTarget).toLowerCase();
        const raw = fs.readFileSync(tutTarget);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Security-Policy': CSP_HEADER,
          'Cache-Control': 'no-cache',
        });
        res.end(raw);
        return;
      }
    }

    // Serve disk files in `web/` dynamically
    if (!pathname.startsWith('/assets/')) {
      const webTarget = path.normalize(path.join(WEB_DIR, pathname));
      if (webTarget.startsWith(WEB_DIR) && fs.existsSync(webTarget) && fs.statSync(webTarget).isFile()) {
        const ext = path.extname(webTarget).toLowerCase();
        const raw = fs.readFileSync(webTarget);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Security-Policy': CSP_HEADER,
          'Cache-Control': 'no-cache',
        });
        res.end(raw);
        return;
      }
    }

    // Serve `/assets/...` (allowing symlinks into read-only Steam audio media/prompts)
    if (pathname.startsWith('/assets/')) {
      const rel = pathname.slice('/assets/'.length);
      if (rel.includes('..')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const candidate = path.join(resolvedAssetsRoot, rel);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const st = fs.statSync(candidate);
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
          const start = m && m[1] !== '' ? parseInt(m[1], 10) : 0;
          const end = m && m[2] !== '' ? Math.min(parseInt(m[2], 10), st.size - 1) : st.size - 1;
          if (!m || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= st.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${st.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': mime,
          });
          fs.createReadStream(candidate, { start, end }).pipe(res);
        } else {
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': st.size,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=86400',
          });
          fs.createReadStream(candidate).pipe(res);
        }
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const directLocal = isDirectLocalRequest(req);
    const effectiveCap = directLocal ? maxConnections + 8 : maxConnections;
    if (wss.clients.size >= effectiveCap) {
      rejectedConnectionsCount++;
      socket.write('HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nRoom connection cap reached');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.clientIp = getClientIp(req);
      ws.isDirectLocal = directLocal;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.role = null; // 'screen' | 'host' | 'player'
    ws.playerId = null;
    ws.isAlive = true;
    ws.rateBuckets = new Map();
    ws.rateViolations = 0;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      ws.isAlive = true;
      const rawBytes = Buffer.isBuffer(raw) ? raw.length : Buffer.byteLength(String(raw), 'utf8');
      if (rawBytes > MAX_WS_PAYLOAD_BYTES) {
        ws.send(encodeEnvelope('ERROR', { code: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeds server limit.' }, nextSeq()));
        return;
      }

      const msg = parseClientMessage(raw);
      if (!msg) return;

      // Strict per-message payload size caps (25 KB selfie / 1 KB text & control messages)
      const isSelfieMsg = msg.t === 'SET_AVATAR' || msg.t === 'UPDATE_AVATAR';
      if (!isSelfieMsg && rawBytes > MAX_TEXT_FRAME_BYTES) {
        ws.send(encodeEnvelope('ERROR', { code: 'PAYLOAD_TOO_LARGE', message: 'Message exceeds 1 KB limit.' }, nextSeq()));
        return;
      }

      // Per-socket rate limits (exempt only PIN-authenticated host control sockets)
      if (ws.role !== 'host') {
        if (msg.t === 'OVERTIME_TAP') {
          if (!consumeRateLimit(ws, 'overtime_tap', 15, 1000)) {
            recordRateViolation(ws);
            return;
          }
        } else {
          if (!consumeRateLimit(ws, 'global', 30, 5000)) {
            recordRateViolation(ws);
            return;
          }
          if (msg.t === 'HEARTBEAT' && !consumeRateLimit(ws, 'hb', 4, 10000)) {
            return;
          }
          if ((msg.t === 'JOIN' || msg.t === 'REJOIN') && !consumeRateLimit(ws, 'join', 6, 10000)) {
            recordRateViolation(ws);
            return;
          }
          if (isSelfieMsg && !consumeRateLimit(ws, 'avatar', 8, 10000)) {
            recordRateViolation(ws);
            return;
          }
          if (msg.t === 'HOST_AUTH' && !consumeRateLimit(ws, 'host_auth', 5, 30000)) {
            recordRateViolation(ws);
            return;
          }
          if (
            (msg.t === 'SUBMIT_ANSWER' || msg.t === 'CAST_VOTE' || msg.t === 'PREDICT_PICK' || msg.t === 'BUY_HINT') &&
            !consumeRateLimit(ws, 'game_act', 12, 5000)
          ) {
            recordRateViolation(ws);
            return;
          }
          // Flood guard only; the real 10-per-burst budget lives in the engine (reaction-limit.mjs)
          if (msg.t === 'HYPE_PULSE' && !consumeRateLimit(ws, 'hype', 14, 3000)) {
            return;
          }
        }
      }

      if (msg.t === 'HEARTBEAT') {
        ws.send(encodeEnvelope('HEARTBEAT_ACK', { t: Date.now() }, nextSeq()));
        return;
      }

      if (msg.t === 'SCREEN_HELLO') {
        ws.role = 'screen';
        screenClients.add(ws);
        ws.send(encodeEnvelope('BIGSCREEN_STATE', getEnrichedBigScreenSnapshot(), nextSeq()));
        return;
      }

      if (msg.t === 'HOST_AUTH') {
        if (!checkPinBruteForce(ws.clientIp)) {
          ws.send(encodeEnvelope('ERROR', { code: 'RATE_LIMITED', message: 'Too many invalid PIN attempts. Try again in 1 minute.' }, nextSeq()));
          return;
        }
        if (String(msg.d.pin || '') !== hostPin) {
          recordPinFailure(ws.clientIp);
          ws.send(encodeEnvelope('ERROR', { code: 'BAD_PIN', message: 'Invalid host PIN.' }, nextSeq()));
          return;
        }
        screenClients.delete(ws);
        ws.role = 'host';
        hostClients.add(ws);
        ws.send(encodeEnvelope('HOST_AUTH_OK', { roomCode: engine.roomCode }, nextSeq()));
        ws.send(encodeEnvelope('BIGSCREEN_STATE', getEnrichedBigScreenSnapshot(), nextSeq()));
        return;
      }

      if (msg.t === 'HOST_COMMAND') {
        const isVip = ws.role === 'player' && Boolean(engine.players.get(ws.playerId)?.isVip);
        const isVipAllowed =
          isVip &&
          ((msg.d.cmd === 'START_GAME' && engine.phase === PHASES.LOBBY) ||
            (msg.d.cmd === 'PLAY_AGAIN' && engine.phase === PHASES.END_GAME));
        if (ws.role !== 'host' && !isVipAllowed) {
          ws.send(encodeEnvelope('ERROR', { code: 'UNAUTHORIZED', message: 'Host privileges required.' }, nextSeq()));
          return;
        }
        const cmd = msg.d.cmd;
        if (cmd === 'START_GAME') {
          const res = engine.startGame();
          if (!res.ok) ws.send(encodeEnvelope('ERROR', { code: 'START_FAIL', message: res.message }, nextSeq()));
        } else if (cmd === 'PLAY_AGAIN') {
          engine.playAgainSamePlayers();
        } else if (cmd === 'SPAWN_BOTS') {
          const res = bots.spawn(msg.d.count);
          if (!res.ok) ws.send(encodeEnvelope('ERROR', { code: 'BOT_ERROR', message: res.message }, nextSeq()));
          else broadcastScreenAndHost();
        } else if (cmd === 'CLEAR_BOTS') {
          bots.clear();
          broadcastScreenAndHost();
        } else if (cmd === 'PAUSE') {
          engine.setPaused(true);
        } else if (cmd === 'RESUME') {
          engine.setPaused(false);
        } else if (cmd === 'SKIP_PHASE') {
          engine.skipPhase();
        } else if (cmd === 'EXTEND_TIMER') {
          const secs = Number(msg.d.seconds || 10);
          if (Number.isFinite(secs)) engine.extendTimer(Math.max(1, Math.min(300, Math.floor(secs))));
        } else if (cmd === 'SET_LOBBY_LOCK') {
          engine.setLobbyLocked(Boolean(msg.d.locked));
          broadcastScreenAndHost();
        } else if (cmd === 'SET_HOSTING_MODE') {
          const targetMode = msg.d.mode === 'internet' ? 'internet' : 'lan';
          setHostingMode(targetMode).then((res) => {
            if (!res?.ok && ws.readyState === 1) {
              ws.send(encodeEnvelope('ERROR', {
                code: res?.code || 'TUNNEL_ERROR',
                message: res?.message || 'Failed to update hosting mode.',
                installHint: res?.installHint || null,
              }, nextSeq()));
            }
          });
        } else if (cmd === 'CENSOR') {
          if (engine.censorEntry(msg.d.entryId)) broadcastState();
        } else if (cmd === 'KICK_OFFLINE') {
          const removedIds = engine.kickOfflinePlayers();
          for (const rid of removedIds) {
            tapQuota.delete(rid);
            const targetWs = playerSockets.get(rid);
            if (targetWs) {
              try { targetWs.close(); } catch {}
              playerSockets.delete(rid);
            }
          }
          if (removedIds.length > 0) broadcastState();
        } else if (cmd === 'SET_VIP') {
          if (engine.setVip(msg.d.playerId)) broadcastState();
        } else if (cmd === 'KICK') {
          const targetWs = playerSockets.get(msg.d.playerId);
          if (engine.kickPlayer(msg.d.playerId)) {
            tapQuota.delete(msg.d.playerId);
            if (targetWs) {
              targetWs.send(encodeEnvelope('ERROR', { code: 'KICKED', message: 'Removed by host.' }, nextSeq()));
              targetWs.close();
              playerSockets.delete(msg.d.playerId);
            }
            broadcastState();
          }
        } else if (cmd === 'UPDATE_SETTINGS') {
          const s = msg.d.settings || {};
          if (typeof s.familyFriendly === 'boolean') {
            engine.settings.familyFriendly = s.familyFriendly;
            engine.promptsDeck.setAllowExplicit(!s.familyFriendly);
          }
          if (s.language === 'ro' || s.language === 'en') {
            engine.settings.language = s.language;
          }
          if (typeof s.sfxOnly === 'boolean') {
            engine.settings.sfxOnly = s.sfxOnly;
          }
          if (s.targetGroupSize !== undefined) {
            const v = Number(s.targetGroupSize);
            if (Number.isFinite(v)) engine.settings.targetGroupSize = Math.max(2, Math.min(6, Math.floor(v)));
          }
          if (s.stage2Threshold !== undefined) {
            const v = Number(s.stage2Threshold);
            if (Number.isFinite(v)) engine.settings.stage2Threshold = Math.max(4, Math.min(64, Math.floor(v)));
          }
          if (s.stage2Brackets !== undefined) {
            const v = Number(s.stage2Brackets);
            if (Number.isFinite(v)) engine.settings.stage2Brackets = Math.max(1, Math.min(3, Math.floor(v)));
          }
          if (s.audienceWeight !== undefined) engine.settings.audienceWeight = s.audienceWeight;
          if (s.maxConnections !== undefined) {
            const nextCap = Number(s.maxConnections);
            if (Number.isFinite(nextCap)) maxConnections = Math.max(10, Math.min(500, Math.floor(nextCap)));
          }
          broadcastState();
        }
        return;
      }

      if (msg.t === 'JOIN' || msg.t === 'REJOIN') {
        const reqRoom = String(msg.d.roomCode || '').trim().toUpperCase();
        if (!reqRoom || reqRoom !== engine.roomCode) {
          ws.send(encodeEnvelope('ERROR', {
            code: 'WRONG_ROOM',
            message: reqRoom ? `Room "${reqRoom}" not found.` : 'Active room code is required.',
          }, nextSeq()));
          return;
        }
        const isKnownToken = Boolean(msg.d.token && engine.tokenToPlayerId.has(msg.d.token));
        // Prevent single socket from spawning multiple ghost players
        if (ws.role === 'player' && ws.playerId && (!isKnownToken || engine.tokenToPlayerId.get(msg.d.token) !== ws.playerId)) {
          ws.send(encodeEnvelope('ERROR', { code: 'ALREADY_JOINED', message: 'This connection is already joined as a player.' }, nextSeq()));
          return;
        }
        if (!isKnownToken && !consumeIpJoinQuota(ws.clientIp, ws.isDirectLocal)) {
          ws.send(encodeEnvelope('ERROR', { code: 'RATE_LIMITED', message: 'Too many new joins from this network. Please wait a minute.' }, nextSeq()));
          return;
        }
        const res = engine.joinOrRejoin({
          name: msg.d.name,
          token: msg.d.token,
        });
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
          return;
        }
        const p = res.player;
        const prevWs = playerSockets.get(p.id);
        screenClients.delete(ws);
        ws.role = 'player';
        ws.playerId = p.id;
        playerSockets.set(p.id, ws);
        if (prevWs && prevWs !== ws) {
          // 4001 tells the old tab it was replaced, so it stays down instead of reconnecting and
          // kicking this one back (two tabs of one player used to knock each other off every second)
          try { prevWs.close(4001, 'Opened on another tab'); } catch {}
          setTimeout(() => { try { prevWs.terminate(); } catch {} }, 2000);
        }
        ws.send(encodeEnvelope('JOIN_OK', {
          roomCode: engine.roomCode,
          token: p.token,
          playerId: p.id,
          rejoined: res.rejoined,
          view: engine.getClientView(p.id),
        }, nextSeq()));
        markScreenDirty();
        return;
      }

      if (ws.role !== 'player' || !ws.playerId) return;
      const pid = ws.playerId;

      if (msg.t === 'SET_AVATAR' || msg.t === 'UPDATE_AVATAR') {
        if (typeof msg.d.selfieDataUrl === 'string' && msg.d.selfieDataUrl.length > Math.ceil((MAX_SELFIE_BINARY_BYTES * 4) / 3) + 64) {
          ws.send(encodeEnvelope('ERROR', { code: 'AVATAR_TOO_LARGE', message: 'Selfie image must be under 25 KB.' }, nextSeq()));
          return;
        }
        const res = engine.updatePlayerAvatar(pid, {
          avatarIndex: msg.d.avatarIndex,
          selfieDataUrl: msg.d.selfieDataUrl,
          clearSelfie: msg.d.clearSelfie,
        });
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else {
          ws.send(encodeEnvelope('AVATAR_ACK', { ok: true, avatarVersion: res.player.avatarVersion }, nextSeq()));
          sendPlayerView(pid);
          markScreenDirty();
        }
      } else if (msg.t === 'SUBMIT_ANSWER') {
        if (typeof msg.d.text !== 'string' || Buffer.byteLength(msg.d.text, 'utf8') > MAX_TEXT_FRAME_BYTES) {
          ws.send(encodeEnvelope('ERROR', { code: 'PAYLOAD_TOO_LARGE', message: 'Answer exceeds 1 KB limit.' }, nextSeq()));
          return;
        }
        const phaseBefore = engine.phase;
        const res = engine.handleSubmitAnswer(pid, msg.d.text);
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else if (engine.phase === phaseBefore) {
          ws.send(encodeEnvelope('ANSWER_ACK', { ok: true, entryId: res.entry.id }, nextSeq()));
          sendPlayerView(pid);
          markScreenDirty();
        }
      } else if (msg.t === 'CAST_VOTE') {
        const phaseBefore = engine.phase;
        const res = engine.handleCastVote(pid, msg.d);
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else if (engine.phase === phaseBefore) {
          sendPlayerView(pid);
          if (phaseBefore === PHASES.STAGE1_VOTING) {
            markScreenDirty();
          }
        }
      } else if (msg.t === 'OVERTIME_TAP') {
        const now = Date.now();
        let q = tapQuota.get(pid);
        if (!q || now - q.windowStart >= 1000) {
          q = { windowStart: now, count: 0 };
          tapQuota.set(pid, q);
        }
        const rawCount = Number(msg.d.count ?? 1);
        const reqCount = Number.isFinite(rawCount) ? Math.max(1, Math.min(5, Math.floor(rawCount))) : 1;
        const allowed = Math.max(0, Math.min(reqCount, 15 - q.count));
        if (allowed > 0) {
          q.count += allowed;
          engine.handleOvertimeTap(pid, msg.d.side, allowed);
        }
      } else if (msg.t === 'PREDICT_PICK') {
        const res = engine.handlePredictPick(pid, msg.d.entryId);
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else {
          sendPlayerView(pid);
          markScreenDirty();
        }
      } else if (msg.t === 'AUDIENCE_GUESS') {
        const res = engine.handleAudienceGuess(pid, msg.d.choice);
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else {
          sendPlayerView(pid);
          markScreenDirty();
        }
      } else if (msg.t === 'BUY_HINT') {
        const res = engine.handleBuyHint(pid, msg.d?.tier);
        if (!res.ok) {
          ws.send(encodeEnvelope('ERROR', { code: res.code, message: res.message }, nextSeq()));
        } else {
          sendPlayerView(pid);
          if (!res.alreadyUnlocked) markScreenDirty();
        }
      } else if (msg.t === 'HYPE_PULSE') {
        const res = engine.handleHypePulse(pid, msg.d.kind);
        if (res.budget && !res.budget.dropped) {
          ws.send(encodeEnvelope('HYPE_STATE', { left: res.budget.left, cooldownMs: res.budget.cooldownMs }, nextSeq()));
        }
        if (res.ok) {
          const buf = encodeEnvelope('HYPE_EVENT', res.event, nextSeq());
          for (const sws of screenClients) {
            if (sws.readyState === 1 && sws.bufferedAmount < 262144) sws.send(buf);
          }
          if (engine.phase === PHASES.STAGE2_WRITING) markScreenDirty();
        }
      }
    });

    ws.on('close', () => {
      if (ws.role === 'screen') screenClients.delete(ws);
      else if (ws.role === 'host') hostClients.delete(ws);
      else if (ws.role === 'player' && ws.playerId) {
        if (playerSockets.get(ws.playerId) === ws) {
          playerSockets.delete(ws.playerId);
          engine.markDisconnected(ws.playerId);
          markScreenDirty();
        }
      }
    });
  });

  // WebSocket ping/pong heartbeat sweep (15s default) for cellular/Wi-Fi resilience & NAT keepalive
  const pingSweepTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        try { ws.terminate(); } catch {}
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, pingIntervalMs);

  let mdnsProc = null;
  function startMdns(listenPort) {
    if (cliOpts.noMdns || process.platform !== 'darwin') return;
    try {
      mdnsProc = spawn('/usr/bin/dns-sd', ['-R', 'Bracketeering LAN', '_http._tcp', 'local', String(listenPort)], {
        stdio: 'ignore',
      });
      mdnsProc.on('error', () => {});
    } catch {
      // optional
    }
  }

  // Last-resort synchronous cleanup so child tunnel/mDNS never survive unexpected parent exit
  const onProcessExit = () => {
    tunnel.killSync();
    if (mdnsProc) {
      try { mdnsProc.kill(); } catch {}
    }
  };
  process.on('exit', onProcessExit);

  return {
    server,
    wss,
    engine,
    tunnel,
    roomCode,
    hostPin,
    lanIp,
    getHostingInfo,
    setHostingMode,
    listen: () =>
      new Promise((resolve, reject) => {
        let attemptPort = port;
        const maxPort = port === 0 ? 0 : port + 30;
        const tryListen = () => {
          const onError = (err) => {
            server.off('listening', onListening);
            if (err && err.code === 'EADDRINUSE' && attemptPort !== 0 && attemptPort < maxPort) {
              attemptPort++;
              tryListen();
            } else {
              reject(err);
            }
          };
          const onListening = () => {
            server.off('error', onError);
            const actualPort = server.address().port;
            startMdns(actualPort);
            resolve(actualPort);
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(attemptPort, '0.0.0.0');
        };
        tryListen();
      }),
    close: async () => {
      process.off('exit', onProcessExit);
      elMonitor.disable();
      clearInterval(screenFlushTimer);
      clearInterval(pingSweepTimer);
      bots.destroy();
      engine.destroy();
      await tunnel.stop();
      if (mdnsProc) {
        try { mdnsProc.kill(); } catch {}
        mdnsProc = null;
      }
      for (const ws of wss.clients) {
        try { ws.terminate(); } catch {}
      }
      await new Promise((resolve) => {
        wss.close(() => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        });
      });
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv);
  const inst = createServer(opts);
  const actualPort = await inst.listen();
  const mdnsHost = `${os.hostname().replace(/\.local$/, '')}.local`;
  const modeLabel = opts.online ? 'INTERNET TUNNEL (CLOUDFLARE)' : '100% OFFLINE LAN';

  console.log(`\nBRACKETEERING SERVER READY [${modeLabel}]`);
  console.log(`  Big Screen : http://localhost:${actualPort}/screen`);
  console.log(`  Host Admin : http://localhost:${actualPort}/host  (PIN: ${inst.hostPin})`);
  console.log(`  Mobile Join: http://${inst.lanIp}:${actualPort}/?room=${inst.roomCode}`);
  console.log(`  mDNS Join  : http://${mdnsHost}:${actualPort}/?room=${inst.roomCode}`);
  console.log(`  Room Code  : ${inst.roomCode}`);
  console.log(`  Max Conns  : ${opts.maxConnections}`);
  if (opts.online) {
    console.log(`  Tunnel     : Starting Cloudflare Tunnel (cloudflared tunnel --url http://localhost:${actualPort})...`);
    inst.setHostingMode('internet').then((res) => {
      if (!res.ok) {
        console.error(`\n[Internet Mode] ${res.message}`);
        if (res.code === 'CLOUDFLARED_MISSING') {
          console.error(`[Internet Mode] Install cloudflared with one line:\n  ${CLOUDFLARED_INSTALL_HINT}`);
        }
        console.error(`[Internet Mode] Server remains active in Offline LAN mode.\n`);
      }
    });
  } else {
    console.log(`  Internet   : OFF (pass --online or --tunnel, or toggle in Host Admin)\n`);
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { inst.engine.saveCheckpointAtomic(CHECKPOINT_PATH); } catch {}
    await inst.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}
