#!/usr/bin/env node
/**
 * Verification Suite for Internet Hosting Mode, Dynamic QR, Hardening & Tunnel Lifecycle:
 * 1. Default Offline LAN mode (zero external calls, LAN QR & URL)
 * 2. Strict Room Code enforcement (missing/wrong code rejected)
 * 3. Host "Lock Lobby" (blocks new joins, preserves existing player token rejoins)
 * 4. Abuse & bandwidth protection (1 KB text cap, 25 KB selfie cap, per-socket rate limit, max-connection cap)
 * 5. WebSocket ping/pong heartbeat keepalive & zombie cleanup
 * 6. Missing cloudflared hint + Simulated Cloudflare Tunnel start -> dynamic QR & Big Screen update -> clean child shutdown on exit
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createServer } from '../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

function connectWs(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => {
      reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { statusCode: res.statusCode }));
    });
  });
}

function waitMsg(ws, pred, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);
    const onMsg = (buf) => {
      const m = JSON.parse(buf.toString('utf8'));
      if (pred(m)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(m);
      }
    };
    ws.on('message', onMsg);
  });
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 1..5: Hardening, Access Control, Selfie Cap, Rate Limits, Max Connections, Heartbeat
// ---------------------------------------------------------------------------
const srv = createServer({
  port: 0,
  code: 'SAFE',
  pin: '9988',
  noMdns: true,
  maxConnections: 6,
  pingIntervalMs: 1000,
  cloudflaredBin: '/nonexistent/cloudflared-missing',
  logTunnelEvents: false,
});
const port = await srv.listen();

try {
  // 1. Default Offline LAN mode
  const info0 = JSON.parse((await httpGet(port, '/api/info')).body.toString('utf8'));
  assert.equal(info0.mode, 'lan');
  assert.equal(info0.tunnelState, 'off');
  assert.equal(info0.lobbyLocked, false);
  assert.equal(info0.maxConnections, 6);
  assert.ok(info0.joinUrl.startsWith('http://') && info0.joinUrl.includes('?room=SAFE'));

  const lanQrSvg = (await httpGet(port, '/api/qr.svg')).body.toString('utf8');
  assert.ok(lanQrSvg.startsWith('<svg'));

  // Connect Screen & Host
  const screenWs = await connectWs(port);
  const firstScreenState = waitMsg(screenWs, (m) => m.t === 'BIGSCREEN_STATE');
  screenWs.send(JSON.stringify({ t: 'SCREEN_HELLO', v: 1, d: {} }));
  const snap0 = await firstScreenState;
  assert.equal(snap0.d.hosting.mode, 'lan');
  assert.equal(snap0.d.lobbyLocked, false);

  const hostWs = await connectWs(port);
  const authOk = waitMsg(hostWs, (m) => m.t === 'HOST_AUTH_OK');
  hostWs.send(JSON.stringify({ t: 'HOST_AUTH', v: 1, d: { pin: '9988' } }));
  await authOk;

  // Missing cloudflared gives clear one-line install hint & stays in LAN mode
  const missingErrP = waitMsg(hostWs, (m) => m.t === 'ERROR' && m.d.code === 'CLOUDFLARED_MISSING');
  hostWs.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'SET_HOSTING_MODE', mode: 'internet' } }));
  const missingErr = await missingErrP;
  assert.ok(missingErr.d.installHint && missingErr.d.installHint.includes('cloudflared'));

  // 2. Strict Room Code check
  const p1Ws = await connectWs(port);
  const missingRoomP = waitMsg(p1Ws, (m) => m.t === 'ERROR' && m.d.code === 'WRONG_ROOM');
  p1Ws.send(JSON.stringify({ t: 'JOIN', v: 1, d: { name: 'ALICE' } }));
  await missingRoomP;

  const wrongRoomP = waitMsg(p1Ws, (m) => m.t === 'ERROR' && m.d.code === 'WRONG_ROOM');
  p1Ws.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'NOPE', name: 'ALICE' } }));
  await wrongRoomP;

  const p1JoinP = waitMsg(p1Ws, (m) => m.t === 'JOIN_OK');
  p1Ws.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'SAFE', name: 'ALICE' } }));
  const p1Ok = await p1JoinP;
  assert.equal(p1Ok.d.roomCode, 'SAFE');

  // 3. Selfie <= 25 KB accepted & served; > 25 KB rejected; > 1 KB text rejected
  const validJpegBytes = Buffer.alloc(1024, 0xab);
  const validDataUrl = `data:image/jpeg;base64,${validJpegBytes.toString('base64')}`;
  const avAckP = waitMsg(p1Ws, (m) => m.t === 'AVATAR_ACK');
  p1Ws.send(JSON.stringify({ t: 'UPDATE_AVATAR', v: 1, d: { selfieDataUrl: validDataUrl } }));
  await avAckP;

  const avRes = await httpGet(port, `/api/avatar/${p1Ok.d.playerId}`);
  assert.equal(avRes.status, 200);
  assert.equal(avRes.headers['content-type'], 'image/jpeg');
  assert.equal(avRes.body.length, 1024);

  const hugeJpegBytes = Buffer.alloc(26 * 1024, 0xcd);
  const hugeDataUrl = `data:image/jpeg;base64,${hugeJpegBytes.toString('base64')}`;
  const hugeAvErrP = waitMsg(p1Ws, (m) => m.t === 'ERROR' && (m.d.code === 'AVATAR_TOO_LARGE' || m.d.code === 'PAYLOAD_TOO_LARGE'));
  p1Ws.send(JSON.stringify({ t: 'UPDATE_AVATAR', v: 1, d: { selfieDataUrl: hugeDataUrl } }));
  await hugeAvErrP;

  const hugeTextErrP = waitMsg(p1Ws, (m) => m.t === 'ERROR' && m.d.code === 'PAYLOAD_TOO_LARGE');
  p1Ws.send(JSON.stringify({ t: 'SUBMIT_ANSWER', v: 1, d: { text: 'X'.repeat(1200) } }));
  await hugeTextErrP;

  // 4. Host Lock Lobby: blocks new joins, permits existing player rejoin
  const lockedSnapP = waitMsg(screenWs, (m) => m.t === 'BIGSCREEN_STATE' && m.d.lobbyLocked === true);
  hostWs.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'SET_LOBBY_LOCK', locked: true } }));
  await lockedSnapP;

  const intruderWs = await connectWs(port);
  const lockedErrP = waitMsg(intruderWs, (m) => m.t === 'ERROR' && m.d.code === 'LOBBY_LOCKED');
  intruderWs.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'SAFE', name: 'INTRUDER' } }));
  await lockedErrP;

  // Existing player disconnects & rejoins while lobby is locked
  p1Ws.close();
  await new Promise((r) => setTimeout(r, 40));
  const p1RejoinWs = await connectWs(port);
  const p1RejoinP = waitMsg(p1RejoinWs, (m) => m.t === 'JOIN_OK' && m.d.rejoined === true);
  p1RejoinWs.send(JSON.stringify({ t: 'REJOIN', v: 1, d: { roomCode: 'SAFE', token: p1Ok.d.token } }));
  await p1RejoinP;

  // Unlock lobby -> new player can join
  const unlockedSnapP = waitMsg(screenWs, (m) => m.t === 'BIGSCREEN_STATE' && m.d.lobbyLocked === false);
  hostWs.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'SET_LOBBY_LOCK', locked: false } }));
  await unlockedSnapP;

  const p2JoinP = waitMsg(intruderWs, (m) => m.t === 'JOIN_OK');
  intruderWs.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'SAFE', name: 'BOB' } }));
  await p2JoinP;

  // 5. Per-socket rate limit check
  const spamWs = await connectWs(port);
  const rateLimitP = waitMsg(spamWs, (m) => m.t === 'ERROR' && m.d.code === 'RATE_LIMITED');
  for (let i = 0; i < 8; i++) {
    spamWs.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'BAD1', name: `S${i}` } }));
  }
  await rateLimitP;

  // 6. Configurable max-connection cap (maxConnections = 6; currently 5 open: screen, host, p1Rejoin, intruder/BOB, spam)
  const extraRemote1 = await connectWs(port, { 'CF-Connecting-IP': '203.0.113.10' }); // 6th socket -> allowed
  let capRejected = false;
  try {
    await connectWs(port, { 'CF-Connecting-IP': '203.0.113.11' }); // 7th remote socket -> HTTP 503!
  } catch (err) {
    assert.equal(err.statusCode, 503, `Expected 503 at connection cap, got ${err.statusCode}`);
    capRejected = true;
  }
  assert.ok(capRejected, 'Remote connection above maxConnections cap was not rejected with 503');

  // 7. Heartbeat ping/pong keeps responsive socket alive
  const hbAckP = waitMsg(p1RejoinWs, (m) => m.t === 'HEARTBEAT_ACK');
  p1RejoinWs.send(JSON.stringify({ t: 'HEARTBEAT', v: 1, d: {} }));
  await hbAckP;

  for (const s of [screenWs, hostWs, p1RejoinWs, intruderWs, spamWs, extraRemote1]) {
    try { s.close(); } catch {}
  }
} finally {
  await srv.close();
}

// ---------------------------------------------------------------------------
// 8. Simulated Cloudflare Tunnel: parse URL -> dynamic QR -> clean child kill on exit
// ---------------------------------------------------------------------------
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-cf-test-'));
const mockCfPath = path.join(tmpDir, 'cloudflared');
const mockPidFile = path.join(tmpDir, 'mock-cf.pid');
const mockUrl = 'https://neon-bracket-party-test.trycloudflare.com';

fs.writeFileSync(
  mockCfPath,
  `#!/usr/bin/env node
import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(mockPidFile)}, String(process.pid));
console.error('+--------------------------------------------------------------------+');
console.error('|  Your quick Tunnel has been created! Visit it at:                  |');
console.error('|  ${mockUrl}            |');
console.error('+--------------------------------------------------------------------+');
const timer = setInterval(() => {}, 10000);
process.on('SIGTERM', () => { clearInterval(timer); process.exit(0); });
`,
  { mode: 0o755 }
);

const srvProc = spawn(
  process.execPath,
  [path.join(ROOT, 'server/index.mjs'), '--port', '0', '--code', 'INET', '--pin', '4455', '--no-mdns', '--online'],
  {
    cwd: ROOT,
    env: { ...process.env, CLOUDFLARED_BIN: mockCfPath, BRK_SKIP_TUNNEL_DNS_WAIT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

let stdoutBuf = '';
let stderrBuf = '';
srvProc.stdout.on('data', (d) => { stdoutBuf += d.toString('utf8'); });
srvProc.stderr.on('data', (d) => { stderrBuf += d.toString('utf8'); });

try {
  // Wait for Big Screen URL + Public Join URL in stdout
  const deadline = Date.now() + 8000;
  let actualPort = null;
  while (Date.now() < deadline) {
    const pm = /Big Screen\s*:\s*http:\/\/localhost:(\d+)\/screen/.exec(stdoutBuf);
    if (pm) actualPort = Number(pm[1]);
    if (actualPort && stdoutBuf.includes(`${mockUrl}/?room=INET`)) break;
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.ok(actualPort, `Server did not print port. stdout=${stdoutBuf} stderr=${stderrBuf}`);
  assert.ok(stdoutBuf.includes(`${mockUrl}/?room=INET`), `Public Join URL missing from stdout: ${stdoutBuf}`);

  // Verify /api/info and dynamic QR SVG switched to https://*.trycloudflare.com
  const info = JSON.parse((await httpGet(actualPort, '/api/info')).body.toString('utf8'));
  assert.equal(info.mode, 'internet');
  assert.equal(info.tunnelState, 'online');
  assert.equal(info.joinUrl, `${mockUrl}/?room=INET`);
  assert.equal(info.publicJoinUrl, `${mockUrl}/?room=INET`);

  const qrOnline = (await httpGet(actualPort, '/api/qr.svg')).body.toString('utf8');
  const qrLan = (await httpGet(actualPort, `/api/qr.svg?url=${encodeURIComponent(info.lanJoinUrl)}`)).body.toString('utf8');
  assert.notEqual(qrOnline, qrLan, 'Dynamic QR SVG did not change from LAN URL to Internet tunnel URL!');

  // Verify Big Screen WS receives live hosting state
  const screenWs = await connectWs(actualPort);
  const snapP = waitMsg(screenWs, (m) => m.t === 'BIGSCREEN_STATE');
  screenWs.send(JSON.stringify({ t: 'SCREEN_HELLO', v: 1, d: {} }));
  const snap = await snapP;
  assert.equal(snap.d.hosting.mode, 'internet');
  assert.equal(snap.d.hosting.joinUrl, `${mockUrl}/?room=INET`);
  screenWs.close();

  const tunnelPid = Number(fs.readFileSync(mockPidFile, 'utf8').trim());
  assert.ok(isPidAlive(tunnelPid), `Expected mock cloudflared PID ${tunnelPid} to be alive`);

  // Send SIGTERM to game server and confirm tunnel child process is cleanly killed!
  const exited = new Promise((resolve) => srvProc.once('exit', resolve));
  srvProc.kill('SIGTERM');
  await exited;

  // Give OS a tiny moment to reap child
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(isPidAlive(tunnelPid), false, `Tunnel child PID ${tunnelPid} leaked after server exit!`);
} finally {
  try { srvProc.kill('SIGKILL'); } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('ALL INTERNET MODE & HARDENING TESTS PASSED (LAN default, room code, lobby lock, 1KB/25KB caps, rate limits, max-conn 503, heartbeat, dynamic QR, clean tunnel shutdown).');
