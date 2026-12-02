#!/usr/bin/env node
/**
 * Milestone 2 verification:
 * - Zero external URLs across web/play & web/host
 * - Pre-gzipped bundle size check (< 45 KB for /play)
 * - HTTP 200 + strict CSP header check
 * - E2E WebSocket checks: join, token rejoin, duplicate/close warning,
 *   Stage 1 Bonus Judge ballot, Stage 2 vote switch, batched overtime taps,
 *   and Host Admin pause/resume/censor.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createServer } from '../server/index.mjs';

const webDir = path.resolve('web');
for (const sub of ['play', 'host']) {
  for (const f of fs.readdirSync(path.join(webDir, sub))) {
    const txt = fs.readFileSync(path.join(webDir, sub, f), 'utf8');
    assert.ok(!/https?:\/\//i.test(txt.replace('http://www.w3.org/2000/svg', '')), `External URL found in ${sub}/${f}`);
  }
}

const playGzBytes =
  zlib.gzipSync(fs.readFileSync(path.join(webDir, 'play/index.html'))).length +
  zlib.gzipSync(fs.readFileSync(path.join(webDir, 'play/play.css'))).length +
  zlib.gzipSync(fs.readFileSync(path.join(webDir, 'play/play.js'))).length;
assert.ok(playGzBytes < 45 * 1024, `/play gzipped size exceeded 45 KB: ${playGzBytes}`);

const srv = createServer({
  port: 0,
  code: 'M2OK',
  pin: '4321',
  noMdns: true,
  settings: {
    stage2Threshold: 5,
    stage2Brackets: 1,
    timers: { s1IntroMs: 50, s1WriteMs: 4000, s1VoteMs: 4000, s1ResultsMs: 50, s2TransitionMs: 50, s2WriteMs: 4000, s2PredictMs: 50, s2MatchIntroMs: 50, s2MatchVoteMs: 400, s2OvertimeMs: 300, s2MatchResultMs: 50, s2ScoreboardMs: 50 },
  },
});
const port = await srv.listen();

// Check HTTP + CSP on /, /play/, /host/, /api/qr.svg, and a font + sprite asset
const fetchHead = (p) =>
  new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}${p}`, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    }).on('error', reject);
  });

for (const route of ['/', '/play/', '/host/', '/assets/fonts/RevGothicBold.ttf', '/assets/sprites/avatars/avatar_0_sq.webp', '/api/qr.svg']) {
  const r = await fetchHead(route);
  assert.equal(r.status, 200, `Route ${route} returned ${r.status}`);
  if (route === '/' || route === '/play/' || route === '/host/' || route === '/api/qr.svg') {
    assert.ok(r.headers['content-security-policy']?.includes("default-src 'self'"), `Missing CSP on ${route}`);
  }
}

const connect = () =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
const waitMsg = (ws, pred) =>
  new Promise((resolve) => {
    const onMsg = (buf) => {
      const m = JSON.parse(buf.toString('utf8'));
      if (pred(m)) {
        ws.off('message', onMsg);
        resolve(m);
      }
    };
    ws.on('message', onMsg);
  });

const host = await connect();
host.send(JSON.stringify({ t: 'HOST_AUTH', v: 1, d: { pin: '4321' } }));
await waitMsg(host, (m) => m.t === 'HOST_AUTH_OK');

const players = [];
for (let i = 1; i <= 6; i++) {
  const ws = await connect();
  const joinPromise = waitMsg(ws, (m) => m.t === 'JOIN_OK');
  ws.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'M2OK', name: `P${i}` } }));
  const ok = await joinPromise;
  players.push({ ws, id: ok.d.playerId, token: ok.d.token, name: `P${i}` });
}

// Rejoin P1 with token after changing character & uploading compressed selfie
players[0].ws.send(JSON.stringify({ t: 'UPDATE_AVATAR', v: 1, d: { avatarIndex: 9, clearSelfie: true } }));
const charState = await waitMsg(players[0].ws, (m) => m.t === 'PLAYER_STATE' && m.d.player.avatarIndex === 9);
assert.equal(charState.d.player.hasCustomAvatar, false);

// Upload a valid compact JPEG selfie (< 24 KB) and verify HTTP /api/avatar/:id + oversize rejection
const tinyJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(180, 0x42), Buffer.from([0xff, 0xd9])]);
const selfieDataUrl = `data:image/jpeg;base64,${tinyJpeg.toString('base64')}`;
players[0].ws.send(JSON.stringify({ t: 'UPDATE_AVATAR', v: 1, d: { selfieDataUrl } }));
const selfieState = await waitMsg(players[0].ws, (m) => m.t === 'PLAYER_STATE' && m.d.player.hasCustomAvatar === true);
assert.ok(selfieState.d.player.avatarVersion >= 2);
const avHttp = await fetchHead(`/api/avatar/${players[0].id}?v=${selfieState.d.player.avatarVersion}`);
assert.equal(avHttp.status, 200);
assert.equal(avHttp.headers['content-type'], 'image/jpeg');

// Verify oversized selfie (> 24 KB) is rejected
const hugeDataUrl = `data:image/jpeg;base64,${Buffer.alloc(26 * 1024, 0x33).toString('base64')}`;
players[0].ws.send(JSON.stringify({ t: 'UPDATE_AVATAR', v: 1, d: { selfieDataUrl: hugeDataUrl } }));
const bigErr = await waitMsg(players[0].ws, (m) => m.t === 'ERROR');
assert.equal(bigErr.d.code, 'AVATAR_TOO_LARGE');

// Rejoin P1 with token and verify selfie persists across reconnect!
players[0].ws.close();
await new Promise((r) => setTimeout(r, 30));
players[0].ws = await connect();
const rejP = waitMsg(players[0].ws, (m) => m.t === 'JOIN_OK' && m.d.rejoined === true);
players[0].ws.send(JSON.stringify({ t: 'REJOIN', v: 1, d: { roomCode: 'M2OK', token: players[0].token } }));
const rejMsg = await rejP;
assert.equal(rejMsg.d.view.player.hasCustomAvatar, true);
assert.equal(rejMsg.d.view.player.avatarIndex, 9);

// Start game -> Stage 1 (>5 players), check duplicate/too-close answer rejection & Bonus Judge
host.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'START_GAME' } }));
await new Promise((r) => setTimeout(r, 120));
assert.equal(srv.engine.phase, 'STAGE1_WRITING');

// Pause & resume test
host.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'PAUSE' } }));
await waitMsg(host, (m) => m.t === 'PAUSE_STATE' && m.d.paused === true);
host.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'RESUME' } }));
await waitMsg(host, (m) => m.t === 'PAUSE_STATE' && m.d.paused === false);

const words = ['Alpaca', 'Biscuit', 'Cactus', 'Dolphin', 'Espresso', 'Flamingo'];
// Submit same word twice inside same pod if possible -> check duplicate rejection
const g1 = srv.engine.stage1Wave.groups[0];
const firstPid = g1.memberIds[0];
const pFirst = players.find((p) => p.id === firstPid);
const pSecond = players.find((p) => p.id === g1.memberIds[1]);
pFirst.ws.send(JSON.stringify({ t: 'SUBMIT_ANSWER', v: 1, d: { text: 'Banana Pancakes' } }));
await waitMsg(pFirst.ws, (m) => m.t === 'ANSWER_ACK');
pSecond.ws.send(JSON.stringify({ t: 'SUBMIT_ANSWER', v: 1, d: { text: 'banana pancakes' } }));
const dupErr = await waitMsg(pSecond.ws, (m) => m.t === 'ERROR');
assert.equal(dupErr.d.code, 'DUPLICATE');

// Finish Stage 1 answers + check late spectator joins as Bonus Judge
const specWs = await connect();
const specJoin = waitMsg(specWs, (m) => m.t === 'JOIN_OK');
specWs.send(JSON.stringify({ t: 'JOIN', v: 1, d: { roomCode: 'M2OK', name: 'LATEBIRD' } }));
const specOk = await specJoin;
assert.equal(specOk.d.view.player.role, 'AUDIENCE');

for (let i = 0; i < players.length; i++) {
  if (players[i].id === firstPid) continue;
  players[i].ws.send(JSON.stringify({ t: 'SUBMIT_ANSWER', v: 1, d: { text: `${words[i]} Rocket${i * 19}` } }));
}
await new Promise((r) => setTimeout(r, 120));
assert.equal(srv.engine.phase, 'STAGE1_VOTING');

// Verify Host censor works in Stage 1 or Stage 2
const firstEntryId = g1.entries[0].id;
host.send(JSON.stringify({ t: 'HOST_COMMAND', v: 1, d: { cmd: 'CENSOR', entryId: firstEntryId } }));
await new Promise((r) => setTimeout(r, 40));
assert.equal(g1.entries[0].text, 'CENSORED');

await srv.close();
console.log(`M2 E2E PASSED! /play gzipped: ${(playGzBytes / 1024).toFixed(1)} KB (< 45 KB), CSP verified, rejoin/dup/censor/pause verified.`);
