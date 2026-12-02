#!/usr/bin/env node
/**
 * Milestone 3 & Full-Stack Offline/CSP/Asset/Screen verification
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createServer } from '../server/index.mjs';

const webDir = path.resolve('web');
for (const sub of ['play', 'host', 'screen']) {
  for (const f of fs.readdirSync(path.join(webDir, sub))) {
    const txt = fs.readFileSync(path.join(webDir, sub, f), 'utf8');
    const cleaned = txt.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
    assert.ok(!/https?:\/\//i.test(cleaned), `External URL found in ${sub}/${f}`);
  }
}

const srv = createServer({ port: 0, code: 'TVOK', pin: '1122', noMdns: true });
const port = await srv.listen();

const getReq = (p, headers = {}) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

for (const route of [
  '/screen/',
  '/screen/screen.css',
  '/screen/backdrop.js',
  '/screen/audio.js',
  '/screen/bracket.js',
  '/screen/screen.js',
  '/api/info',
  '/api/qr.svg',
  '/assets/data/prompts.json',
  '/assets/data/brackets.json',
  '/assets/data/audio-manifest.json',
  '/assets/data/sprites-manifest.json',
  '/assets/sprites/ui/logo_main.webp',
  '/assets/sprites/ui/logo_end.webp',
  '/assets/sprites/ui/prediction_banner.webp',
  '/assets/sprites/ui/scoreboard_bg.webp',
]) {
  const r = await getReq(route);
  assert.equal(r.status, 200, `${route} returned ${r.status}`);
  if (route === '/screen/' || route === '/api/qr.svg') {
    assert.ok(r.headers['content-security-policy']?.includes("default-src 'self'"), `Missing CSP on ${route}`);
  }
}

// Verify audio symlink + Range streaming for Big Screen Web Audio / <audio>
const manifest = JSON.parse((await getReq('/assets/data/audio-manifest.json')).body.toString('utf8'));
const lobbyUrl = manifest.cues.music_lobby.clips[0].url;
const audioRes = await getReq(lobbyUrl, { Range: 'bytes=0-1023' });
assert.equal(audioRes.status, 206, `Audio range request failed: ${audioRes.status}`);
assert.equal(audioRes.body.length, 1024);

// Connect Big Screen via WS and confirm BIGSCREEN_STATE payload
const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
await new Promise((r) => ws.once('open', r));
const snapPromise = new Promise((resolve) => {
  ws.on('message', (b) => {
    const m = JSON.parse(b.toString('utf8'));
    if (m.t === 'BIGSCREEN_STATE') resolve(m.d);
  });
});
ws.send(JSON.stringify({ t: 'SCREEN_HELLO', v: 1, d: {} }));
const snap = await snapPromise;
assert.equal(snap.roomCode, 'TVOK');
assert.equal(snap.phase, 'LOBBY');

await srv.close();
console.log('M3 BIG-SCREEN E2E PASSED! Zero external URLs, strict CSP, range audio streaming (206), and SCREEN_HELLO verified.');
