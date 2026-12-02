#!/usr/bin/env node
/**
 * Comprehensive Headless 150-Player Load Test & 100% Offline Network Audit
 *
 * Runs the real standalone server (`server/index.mjs`) in a dedicated child process so
 * server RSS memory, CPU usage, event loop delay, and WebSocket broadcast latency are
 * measured cleanly without client-side distortion.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const NUM_CLIENTS = 150;
const CHURN_RATE = 0.15; // 15% of clients randomly disconnect & reconnect across phases
const PORT = 3456;
const ROOM_CODE = 'STRS';
const HOST_PIN = '7788';

function httpGet(urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        })
      );
    });
    req.on('error', reject);
  });
}

function connectWs() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function sendMsg(ws, t, d = {}) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ t, v: 1, d }));
    return true;
  }
  return false;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

// ---------------------------------------------------------------------------
// Step 1: Launch standalone server process with fast deterministic timers
// ---------------------------------------------------------------------------
const testSettings = {
  targetGroupSize: 5, // 150 -> 30 pods -> 30 survivors (<= 32) -> Stage 2 BracketOf32
  stage2Threshold: 32,
  stage2Target: 16,
  stage2Brackets: 3, // Full 3 brackets: Normal, Blind, Triple Blind
  audienceWeight: 0.3,
  timers: {
    s1IntroMs: 120,
    s1WriteMs: 5000,
    s1VoteMs: 5000,
    s1ResultsMs: 180,
    s2TransitionMs: 150,
    s2WriteMs: 5000,
    s2PredictMs: 350,
    s2TwistMs: 120,
    s2MatchIntroMs: 80,
    s2MatchVoteMs: 260,
    s2OvertimeMs: 300,
    s2MatchResultMs: 90,
    s2ScoreboardMs: 180,
  },
};

const serverProc = spawn(
  process.execPath,
  [path.join(ROOT, 'server/index.mjs'), '--port', String(PORT), '--code', ROOM_CODE, '--pin', HOST_PIN, '--no-mdns'],
  {
    cwd: ROOT,
    env: {
      ...process.env,
      BRK_TEST_SETTINGS: JSON.stringify(testSettings),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

let serverStderr = '';
serverProc.stderr.on('data', (d) => {
  serverStderr += d.toString('utf8');
});

async function waitForServerReady() {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const r = await httpGet('/api/info');
      if (r.status === 200) return JSON.parse(r.body.toString('utf8'));
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Server failed to start. stderr: ${serverStderr}`);
}

// ---------------------------------------------------------------------------
// Step 2: Exhaustive Offline Network & Asset Audit over live HTTP
// ---------------------------------------------------------------------------
async function runOfflineAudit() {
  const entryRoutes = ['/', '/play/', '/host/', '/screen/'];
  const htmlAssetsToFetch = new Set(['/api/info', '/api/qr.svg']);
  const externalViolations = [];
  const cspViolations = [];
  const brokenLinks = [];
  const auditedPaths = new Set();

  function scanTextForUrls(sourceLabel, text) {
    // Strip harmless SVG XML namespace and local URL display regex
    const scrubbed = text
      .replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')
      .replace(/https\?:\\\/\\\//g, '');
    const extMatches = scrubbed.match(/(?:https?:|\/\/)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const m of extMatches) {
      externalViolations.push(`${sourceLabel}: ${m}`);
    }

    // Collect local asset & script/style/img paths referenced in HTML/CSS/JS
    const attrRe = /(?:src|href)=["']([^"'#?]+)(?:\?[^"']*)?["']/g;
    let m;
    while ((m = attrRe.exec(text)) !== null) {
      if (m[1].startsWith('/') && !m[1].includes('${')) htmlAssetsToFetch.add(m[1]);
    }
    const cssUrlRe = /url\(['"]?([^'")]+)['"]?\)/g;
    while ((m = cssUrlRe.exec(text)) !== null) {
      if (m[1].startsWith('/') && !m[1].includes('${')) htmlAssetsToFetch.add(m[1]);
    }
    const assetStrRe = /['"](\/assets\/[^'"]+)['"]/g;
    while ((m = assetStrRe.exec(text)) !== null) {
      if (!m[1].includes('${')) htmlAssetsToFetch.add(m[1]);
    }
    // Check relative ES module imports in JS
    if (sourceLabel.endsWith('.js')) {
      const baseDir = path.posix.dirname(sourceLabel);
      const impRe = /from\s+['"](\.[^'"]+)['"]/g;
      while ((m = impRe.exec(text)) !== null) {
        htmlAssetsToFetch.add(path.posix.normalize(path.posix.join(baseDir, m[1])));
      }
    }
  }

  for (const route of entryRoutes) {
    const res = await httpGet(route);
    if (res.status !== 200) {
      brokenLinks.push(`${route} -> HTTP ${res.status}`);
      continue;
    }
    const csp = res.headers['content-security-policy'] || '';
    if (!csp.includes("default-src 'self'")) {
      cspViolations.push(`${route}: missing/weak CSP (${csp})`);
    }
    auditedPaths.add(route);
    scanTextForUrls(route, res.body.toString('utf8'));
  }

  // BFS over discovered local JS/CSS/JSON/images/fonts
  const queue = Array.from(htmlAssetsToFetch);
  while (queue.length > 0) {
    const p = queue.shift();
    if (auditedPaths.has(p)) continue;
    auditedPaths.add(p);
    const res = await httpGet(p);
    if (res.status !== 200) {
      brokenLinks.push(`${p} -> HTTP ${res.status}`);
      continue;
    }
    const ct = res.headers['content-type'] || '';
    if (ct.includes('javascript') || ct.includes('css') || ct.includes('html') || ct.includes('svg')) {
      const prevSize = htmlAssetsToFetch.size;
      scanTextForUrls(p, res.body.toString('utf8'));
      if (htmlAssetsToFetch.size > prevSize) {
        for (const nextP of htmlAssetsToFetch) {
          if (!auditedPaths.has(nextP)) queue.push(nextP);
        }
      }
    }
  }

  // Also audit every sprite in sprites-manifest.json and every cue clip in audio-manifest.json
  const spritesMan = JSON.parse((await httpGet('/assets/data/sprites-manifest.json')).body.toString('utf8'));
  const audioMan = JSON.parse((await httpGet('/assets/data/audio-manifest.json')).body.toString('utf8'));
  const promptsData = JSON.parse((await httpGet('/assets/data/prompts.json')).body.toString('utf8'));

  const extraAssets = [];
  for (const av of spritesMan.avatars) {
    extraAssets.push(av.full, av.sq);
  }
  for (const u of Object.values(spritesMan.ui)) extraAssets.push(u);
  for (const ic of spritesMan.icons) extraAssets.push(ic);
  for (const cue of Object.values(audioMan.cues)) {
    for (const clip of cue.clips) extraAssets.push(clip.url);
  }
  // Sample 25 prompt audio clips across the deck
  let sampledPromptAudio = 0;
  for (const pr of promptsData) {
    if (pr.audio?.prompt && sampledPromptAudio < 25) {
      extraAssets.push(pr.audio.prompt);
      sampledPromptAudio++;
    }
  }

  for (const assetUrl of extraAssets) {
    if (auditedPaths.has(assetUrl)) continue;
    auditedPaths.add(assetUrl);
    if (/^https?:\/\//i.test(assetUrl)) {
      externalViolations.push(`manifest: ${assetUrl}`);
      continue;
    }
    const headers = assetUrl.endsWith('.ogg') ? { Range: 'bytes=0-255' } : {};
    const res = await httpGet(assetUrl, headers);
    if (res.status !== 200 && res.status !== 206) {
      brokenLinks.push(`${assetUrl} -> HTTP ${res.status}`);
    }
  }

  return {
    totalResourcesAudited: auditedPaths.size,
    externalViolations,
    cspViolations,
    brokenLinks,
  };
}

// ---------------------------------------------------------------------------
// Step 3: 150-Player Headless Simulation with 15% Churn & Full Telemetry
// ---------------------------------------------------------------------------
const WORDS_A = [
  'Alpaca', 'Biscuit', 'Cactus', 'Dolphin', 'Espresso', 'Flamingo', 'Gargoyle', 'Hammock',
  'Igloo', 'Jalapeno', 'Kangaroo', 'Lantern', 'Meteor', 'Narwhal', 'Ocelot', 'Pretzel', 'Quokka',
];
const WORDS_B = [
  'Tornado', 'Pineapple', 'Submarine', 'Astronaut', 'Accordion', 'Blizzard', 'Chameleon', 'Dynamite',
  'Elephant', 'Fireworks', 'Glacier', 'Helicopter', 'Invention', 'Kryptonite', 'Labyrinth', 'Moonwalk', 'Nautilus',
];
const makeUniqueText = (seed) =>
  `${WORDS_A[seed % WORDS_A.length]}${seed} ${WORDS_B[Math.floor(seed / WORDS_A.length) % WORDS_B.length]}Q${seed * 29}`;

async function runSimulation() {
  const startMetrics = JSON.parse((await httpGet('/api/metrics')).body.toString('utf8'));
  const latenciesMs = [];
  const broadcastLatenciesByType = {
    BIGSCREEN_STATE: [],
    PLAYER_STATE: [],
    VOTE_LIVE_TICK: [],
  };
  const errors = [];
  const selfVoteViolations = [];
  let totalMessagesReceived = 0;
  let churnDrops = 0;
  let churnRejoins = 0;
  let overtimePhasesSeen = 0;
  let bracketsSeen = new Set();

  // Sample server CPU & RSS every 200 ms
  let peakRssBytes = startMetrics.rssBytes;
  let peakHeapBytes = startMetrics.heapUsedBytes;
  let peakCpuPct = 0;
  let prevCpuTotalUs = startMetrics.cpuUserUs + startMetrics.cpuSystemUs;
  let prevSampleTs = Date.now();
  const cpuSamples = [];
  let lastMetrics = startMetrics;

  const metricsTimer = setInterval(async () => {
    try {
      const m = JSON.parse((await httpGet('/api/metrics')).body.toString('utf8'));
      const now = Date.now();
      const dtMs = Math.max(1, now - prevSampleTs);
      const curCpuUs = m.cpuUserUs + m.cpuSystemUs;
      const cpuPct = ((curCpuUs - prevCpuTotalUs) / (dtMs * 1000)) * 100;
      prevCpuTotalUs = curCpuUs;
      prevSampleTs = now;
      cpuSamples.push(cpuPct);
      peakCpuPct = Math.max(peakCpuPct, cpuPct);
      peakRssBytes = Math.max(peakRssBytes, m.rssBytes);
      peakHeapBytes = Math.max(peakHeapBytes, m.heapUsedBytes);
      lastMetrics = m;
    } catch {}
  }, 200);

  // Connect Big Screen & Host Admin
  let bigScreenState = null;
  const screenWs = await connectWs();
  screenWs.on('message', (buf) => {
    const rxTs = Date.now();
    const m = JSON.parse(buf.toString('utf8'));
    totalMessagesReceived++;
    if (typeof m.ts === 'number') {
      const lat = Math.max(0, rxTs - m.ts);
      latenciesMs.push(lat);
      if (broadcastLatenciesByType[m.t]) broadcastLatenciesByType[m.t].push(lat);
    }
    if (m.t === 'BIGSCREEN_STATE') {
      bigScreenState = m.d;
      if (m.d.stage2?.tree) bracketsSeen.add(m.d.stage2.tree.bracketName);
    }
  });
  sendMsg(screenWs, 'SCREEN_HELLO');

  const hostWs = await connectWs();
  let hostAuthed = false;
  hostWs.on('message', (buf) => {
    const m = JSON.parse(buf.toString('utf8'));
    if (m.t === 'HOST_AUTH_OK') hostAuthed = true;
    if (m.t === 'ERROR') errors.push(`HOST: ${m.d.code} ${m.d.message}`);
  });
  sendMsg(hostWs, 'HOST_AUTH', { pin: HOST_PIN });

  // Connect 150 mobile bots
  const bots = [];
  function attachBotHandlers(bot, ws) {
    ws.on('message', (buf) => {
      const rxTs = Date.now();
      const m = JSON.parse(buf.toString('utf8'));
      totalMessagesReceived++;
      if (typeof m.ts === 'number') {
        const lat = Math.max(0, rxTs - m.ts);
        latenciesMs.push(lat);
        if (broadcastLatenciesByType[m.t]) broadcastLatenciesByType[m.t].push(lat);
      }
      if (m.t === 'JOIN_OK') {
        bot.token = m.d.token;
        bot.playerId = m.d.playerId;
        bot.view = m.d.view;
        if (m.d.rejoined) churnRejoins++;
      } else if (m.t === 'PLAYER_STATE') {
        bot.view = m.d;
      } else if (m.t === 'ERROR') {
        // Ignore expected race if a bot sends right as a timer ticks over
        if (m.d.code !== 'WRONG_PHASE') {
          errors.push(`${bot.name}: ${m.d.code} ${m.d.message}`);
        }
      }
    });
  }

  await Promise.all(
    Array.from({ length: NUM_CLIENTS }, async (_, idx) => {
      const ws = await connectWs();
      const bot = {
        idx,
        name: `P${idx + 1}`,
        ws,
        token: null,
        playerId: null,
        view: null,
        churning: false,
        submittedKeys: new Set(),
        votedKeys: new Set(),
        predictedKeys: new Set(),
        overtimeKeys: new Set(),
        ownStage1GroupId: null,
        ownStage1EntryText: null,
      };
      attachBotHandlers(bot, ws);
      sendMsg(ws, 'JOIN', { roomCode: ROOM_CODE, name: bot.name });
      bots.push(bot);
    })
  );

  const waitUntil = async (fn, ms, label) => {
    const dl = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > dl) throw new Error(`Timeout waiting for ${label} (phase=${bigScreenState?.phase})`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  await waitUntil(() => hostAuthed && bots.every((b) => b.token && b.playerId), 12000, '150 joins + host auth');

  // Helper to execute 15% churn wave (disconnect ~23 random active clients, then reconnect with token)
  async function triggerChurnWave(fraction = CHURN_RATE) {
    const count = Math.round(NUM_CLIENTS * fraction);
    const picked = [];
    const used = new Set();
    while (picked.length < count) {
      const i = Math.floor(Math.random() * bots.length);
      if (!used.has(i) && !bots[i].churning) {
        used.add(i);
        picked.push(bots[i]);
      }
    }
    for (const b of picked) {
      b.churning = true;
      churnDrops++;
      try { b.ws.close(); } catch {}
    }
    // Reconnect them staggered over 40..120ms to simulate realistic Wi-Fi blip recovery
    await Promise.all(
      picked.map(async (b, k) => {
        await new Promise((r) => setTimeout(r, 30 + (k % 6) * 15));
        const newWs = await connectWs();
        b.ws = newWs;
        attachBotHandlers(b, newWs);
        sendMsg(newWs, 'REJOIN', { roomCode: ROOM_CODE, token: b.token });
        b.churning = false;
      })
    );
  }

  // Churn Wave 1: Lobby churn (15% drop & rejoin before game starts)
  await triggerChurnWave(CHURN_RATE);
  await waitUntil(() => bots.every((b) => !b.churning && b.ws.readyState === WebSocket.OPEN), 8000, 'lobby churn recovery');

  // Start the tournament!
  sendMsg(hostWs, 'HOST_COMMAND', { cmd: 'START_GAME' });

  let didS1WriteChurn = false;
  let didS1VoteChurn = false;
  let didS2VoteChurn = false;
  let sawStage1 = false;
  let sawStage2 = false;
  let stage1Survivors = 0;
  let lastOvertimeMatchId = null;

  const simDeadline = Date.now() + 90000;
  while (Date.now() < simDeadline) {
    const ph = bigScreenState?.phase;

    if (ph === 'STAGE1_WRITING') {
      sawStage1 = true;
      if (!didS1WriteChurn) {
        didS1WriteChurn = true;
        // Drop & reconnect 15% mid-writing!
        triggerChurnWave(CHURN_RATE);
      }
      for (const b of bots) {
        if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
        const s1 = b.view?.stage1;
        const k = `S1W_${s1?.waveNumber}`;
        if (s1 && !s1.isBonusJudge && !s1.submitted && !b.submittedKeys.has(k)) {
          b.submittedKeys.add(k);
          b.ownStage1GroupId = s1.groupId;
          const ans = makeUniqueText(b.idx + 10);
          b.ownStage1EntryText = ans;
          sendMsg(b.ws, 'SUBMIT_ANSWER', { text: ans });
        }
      }
    } else if (ph === 'STAGE1_VOTING') {
      if (!didS1VoteChurn) {
        didS1VoteChurn = true;
        triggerChurnWave(CHURN_RATE);
      }
      for (const b of bots) {
        if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
        const ballot = b.view?.stage1?.ballot;
        const k = `S1V_${b.view?.stage1?.waveNumber}`;
        if (ballot && ballot.options.length > 0 && !b.votedKeys.has(k)) {
          // Strict cross-bracket invariant verification on live payloads!
          if (!ballot.isBonusJudge && b.ownStage1GroupId && ballot.groupId === b.ownStage1GroupId) {
            selfVoteViolations.push(`${b.name} received own group ${ballot.groupId}`);
          }
          if (b.ownStage1EntryText && ballot.options.some((o) => o.text === b.ownStage1EntryText)) {
            selfVoteViolations.push(`${b.name} received own answer on ballot`);
          }
          b.votedKeys.add(k);
          sendMsg(b.ws, 'CAST_VOTE', { entryId: ballot.options[b.idx % ballot.options.length].id });
        }
      }
    } else if (ph === 'STAGE1_RESULTS') {
      if (bigScreenState?.stage1?.lastResult) {
        stage1Survivors = bigScreenState.stage1.lastResult.survivorsCount;
      }
    } else if (ph === 'STAGE2_WRITING') {
      sawStage2 = true;
      const bName = bigScreenState?.stage2?.tree?.bracketName || 'B';
      for (const b of bots) {
        if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
        const s2 = b.view?.stage2;
        const k = `S2W_${bName}`;
        if (s2?.isContestant && s2.pendingSlots > 0 && !b.submittedKeys.has(k)) {
          b.submittedKeys.add(k);
          const seed = b.idx + 500 + bracketsSeen.size * 300;
          sendMsg(b.ws, 'SUBMIT_ANSWER', { text: makeUniqueText(seed) });
        }
      }
    } else if (ph === 'STAGE2_PREDICT') {
      const bName = bigScreenState?.stage2?.tree?.bracketName || 'B';
      for (const b of bots) {
        if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
        const s2 = b.view?.stage2;
        const k = `S2P_${bName}`;
        if (s2?.contenders?.length && !b.predictedKeys.has(k)) {
          b.predictedKeys.add(k);
          const pick = s2.contenders[b.idx % s2.contenders.length];
          sendMsg(b.ws, 'PREDICT_PICK', { entryId: pick.id });
        }
      }
    } else if (ph === 'STAGE2_MATCHUP_VOTE') {
      if (!didS2VoteChurn) {
        didS2VoteChurn = true;
        triggerChurnWave(CHURN_RATE);
      }
      const bName = bigScreenState?.stage2?.tree?.bracketName || 'B';
      const mid = bigScreenState?.stage2?.currentMatchup?.id;
      const k = `S2V_${bName}_${mid}`;
      if (mid) {
        for (const b of bots) {
          if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
          const s2 = b.view?.stage2;
          if (s2?.canVote && s2.matchupId === mid && !b.votedKeys.has(k)) {
            b.votedKeys.add(k);
            // Leave R1M1 tied (0 votes) on every bracket to force 3 real 150-bot Overtime mash bursts!
            if (mid === 'R1M1') continue;
            const side = b.idx % 5 === 0 ? 'right' : 'left';
            sendMsg(b.ws, 'CAST_VOTE', { side });
          }
        }
      }
    } else if (ph === 'STAGE2_OVERTIME') {
      const mid = bigScreenState?.stage2?.currentMatchup?.id;
      const bName = bigScreenState?.stage2?.tree?.bracketName || 'B';
      const k = `S2OT_${bName}_${mid}`;
      if (mid && lastOvertimeMatchId !== k) {
        lastOvertimeMatchId = k;
        overtimePhasesSeen++;
      }
      for (const b of bots) {
        if (b.churning || b.ws.readyState !== WebSocket.OPEN) continue;
        const s2 = b.view?.stage2;
        if (s2?.canVote && !b.overtimeKeys.has(k)) {
          b.overtimeKeys.add(k);
          sendMsg(b.ws, 'OVERTIME_TAP', { side: b.idx % 3 === 0 ? 'left' : 'right', count: 6 });
        }
      }
    } else if (ph === 'END_GAME') {
      break;
    }

    await new Promise((r) => setTimeout(r, 20));
  }

  clearInterval(metricsTimer);
  const endGameMetrics = JSON.parse((await httpGet('/api/metrics')).body.toString('utf8'));

  // Disconnect all 150 bots + screen + host and verify server cleans up all sockets & maps
  for (const b of bots) {
    try { b.ws.close(); } catch {}
  }
  try { screenWs.close(); } catch {}
  try { hostWs.close(); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  const afterCloseMetrics = JSON.parse((await httpGet('/api/metrics')).body.toString('utf8'));

  latenciesMs.sort((a, b) => a - b);
  const avgCpuPct = cpuSamples.length ? cpuSamples.reduce((a, b) => a + b, 0) / cpuSamples.length : 0;

  return {
    reachedEndGame: bigScreenState?.phase === 'END_GAME',
    winner: bigScreenState?.endStats?.podium?.[0] || null,
    sawStage1,
    stage1Survivors,
    sawStage2,
    bracketsCompleted: Array.from(bracketsSeen),
    overtimePhasesSeen,
    churnDrops,
    churnRejoins,
    errors,
    selfVoteViolations,
    totalMessagesReceived,
    latency: {
      p50: percentile(latenciesMs, 50),
      p95: percentile(latenciesMs, 95),
      p99: percentile(latenciesMs, 99),
      max: latenciesMs[latenciesMs.length - 1] || 0,
      count: latenciesMs.length,
    },
    serverMemory: {
      startRssMb: +(startMetrics.rssBytes / 1048576).toFixed(1),
      peakRssMb: +(peakRssBytes / 1048576).toFixed(1),
      endRssMb: +(endGameMetrics.rssBytes / 1048576).toFixed(1),
      afterCloseRssMb: +(afterCloseMetrics.rssBytes / 1048576).toFixed(1),
      peakHeapMb: +(peakHeapBytes / 1048576).toFixed(1),
    },
    serverCpu: {
      avgPct: +avgCpuPct.toFixed(1),
      peakPct: +peakCpuPct.toFixed(1),
    },
    eventLoopMs: {
      p50: endGameMetrics.elDelayP50Ms,
      p95: endGameMetrics.elDelayP95Ms,
      p99: endGameMetrics.elDelayP99Ms,
      max: endGameMetrics.elDelayMaxMs,
    },
    cleanup: {
      wsClientsAfterClose: afterCloseMetrics.wsClients,
      playerSocketsAfterClose: afterCloseMetrics.playerSockets,
      tapQuotaSize: afterCloseMetrics.tapQuotaSize,
    },
  };
}

try {
  await waitForServerReady();
  const audit = await runOfflineAudit();
  const sim = await runSimulation();

  console.log(JSON.stringify({ audit, sim }, null, 2));

  assert.equal(audit.externalViolations.length, 0, `External network references: ${audit.externalViolations.join(', ')}`);
  assert.equal(audit.cspViolations.length, 0, `CSP violations: ${audit.cspViolations.join(', ')}`);
  assert.equal(audit.brokenLinks.length, 0, `Broken local asset links: ${audit.brokenLinks.join(', ')}`);
  assert.equal(sim.reachedEndGame, true, 'Did not reach END_GAME');
  assert.equal(sim.sawStage1, true, 'Never ran Stage 1');
  assert.ok(sim.stage1Survivors > 0 && sim.stage1Survivors <= 32, `Unexpected Stage 1 survivors: ${sim.stage1Survivors}`);
  assert.equal(sim.sawStage2, true, 'Never ran Stage 2');
  assert.equal(sim.bracketsCompleted.length, 3, `Expected 3 Stage 2 brackets, got ${sim.bracketsCompleted.join(', ')}`);
  assert.ok(sim.overtimePhasesSeen >= 3, `Expected >= 3 overtime bursts, got ${sim.overtimePhasesSeen}`);
  assert.equal(sim.winner?.token, undefined, 'Security leak: player session token exposed on Big Screen winner!');
  assert.equal(sim.selfVoteViolations.length, 0, `Self-vote violations: ${sim.selfVoteViolations.join('; ')}`);
  assert.equal(sim.errors.length, 0, `Client/Host errors: ${sim.errors.slice(0, 10).join('; ')}`);
  assert.equal(sim.cleanup.wsClientsAfterClose, 0, 'Leaked wsClients after close');
  assert.equal(sim.cleanup.playerSocketsAfterClose, 0, 'Leaked playerSockets after close');
  assert.equal(sim.cleanup.tapQuotaSize, 0, 'Leaked tapQuota entries after Overtime');
} finally {
  serverProc.kill('SIGTERM');
}
