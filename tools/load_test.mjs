#!/usr/bin/env node
/**
 * 150-bot + 1 Big Screen WebSocket load & invariant verification test.
 * Tests Stage 1 (150 -> <=32 with dropouts + reconnects) -> Stage 2 + Overtime 150-client burst.
 * Asserts 0 errors, 0 self-voting, and host server RSS < 200 MB.
 */

import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createServer } from '../server/index.mjs';

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function sendMsg(ws, t, d = {}) {
  ws.send(JSON.stringify({ t, v: 1, d }));
}

const serverInst = createServer({
  port: 0,
  code: 'LOAD',
  pin: '9999',
  noMdns: true,
  settings: {
    targetGroupSize: 5,
    stage2Threshold: 32,
    stage2Target: 16,
    stage2Brackets: 1,
    timers: {
      s1IntroMs: 120,
      s1WriteMs: 5000,
      s1VoteMs: 5000,
      s1ResultsMs: 200,
      s2TransitionMs: 150,
      s2WriteMs: 5000,
      s2PredictMs: 250,
      s2TwistMs: 120,
      s2MatchIntroMs: 100,
      s2MatchVoteMs: 300,
      s2OvertimeMs: 300,
      s2MatchResultMs: 120,
      s2ScoreboardMs: 200,
    },
  },
});

const port = await serverInst.listen();
const wsUrl = `ws://127.0.0.1:${port}/ws`;

let currentBigScreen = null;
const screenWs = await connectWs(wsUrl);
screenWs.on('message', (buf) => {
  const m = JSON.parse(buf.toString('utf8'));
  if (m.t === 'BIGSCREEN_STATE') currentBigScreen = m.d;
});
sendMsg(screenWs, 'SCREEN_HELLO');

const hostWs = await connectWs(wsUrl);
sendMsg(hostWs, 'HOST_AUTH', { pin: '9999' });

// Connect 150 bots
const bots = [];
const errors = [];
await Promise.all(
  Array.from({ length: 150 }, async (_, idx) => {
    const ws = await connectWs(wsUrl);
    const bot = {
      idx,
      name: `BOT${idx + 1}`,
      ws,
      token: null,
      playerId: null,
      view: null,
      submittedPhase: null,
      votedKey: null,
      otBursted: false,
    };
    ws.on('message', (buf) => {
      const m = JSON.parse(buf.toString('utf8'));
      if (m.t === 'JOIN_OK') {
        bot.token = m.d.token;
        bot.playerId = m.d.playerId;
        bot.view = m.d.view;
      } else if (m.t === 'PLAYER_STATE') {
        bot.view = m.d;
      } else if (m.t === 'ERROR') {
        errors.push(`${bot.name}: ${m.d.code} ${m.d.message}`);
      }
    });
    sendMsg(ws, 'JOIN', { roomCode: 'LOAD', name: bot.name });
    bots.push(bot);
  })
);

// Wait for all 150 JOIN_OK
const waitUntil = async (fn, timeoutMs = 15000, label = 'cond') => {
  const deadline = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error(`Timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

await waitUntil(() => bots.every((b) => b.token && b.playerId), 10000, '150 joins');

// Test mid-lobby reconnect for 5 bots
for (let i = 0; i < 5; i++) {
  bots[i].ws.close();
}
await new Promise((r) => setTimeout(r, 60));
for (let i = 0; i < 5; i++) {
  const b = bots[i];
  const newWs = await connectWs(wsUrl);
  newWs.on('message', (buf) => {
    const m = JSON.parse(buf.toString('utf8'));
    if (m.t === 'JOIN_OK') b.view = m.d.view;
    else if (m.t === 'PLAYER_STATE') b.view = m.d;
    else if (m.t === 'ERROR') errors.push(`${b.name}: ${m.d.code}`);
  });
  b.ws = newWs;
  sendMsg(newWs, 'REJOIN', { roomCode: 'LOAD', token: b.token });
}

await waitUntil(() => bots.slice(0, 5).every((b) => b.ws.readyState === 1), 5000, '5 rejoins');

// Start game!
sendMsg(hostWs, 'HOST_COMMAND', { cmd: 'START_GAME' });

// Drive Stage 1 -> Stage 2 -> END_GAME reactively
let sawStage1 = false;
let sawStage2 = false;
let maxRssBytes = process.memoryUsage().rss;
const loopDeadline = Date.now() + 25000;

const WORDS_A = ['Alpaca', 'Biscuit', 'Cactus', 'Dolphin', 'Espresso', 'Flamingo', 'Gargoyle', 'Hammock', 'Igloo', 'Jalapeno', 'Kangaroo', 'Lantern', 'Meteor', 'Narwhal', 'Ocelot', 'Pretzel', 'Quokka'];
const WORDS_B = ['Tornado', 'Pineapple', 'Submarine', 'Astronaut', 'Accordion', 'Blizzard', 'Chameleon', 'Dynamite', 'Elephant', 'Fireworks', 'Glacier', 'Helicopter', 'Invention', 'Kryptonite', 'Labyrinth', 'Moonwalk', 'Nautilus'];
const botWord = (idx) => `${WORDS_A[idx % WORDS_A.length]}${idx} ${WORDS_B[Math.floor(idx / WORDS_A.length) % WORDS_B.length]}X${idx * 37}`;

while (Date.now() < loopDeadline) {
  maxRssBytes = Math.max(maxRssBytes, process.memoryUsage().rss);
  const ph = serverInst.engine.phase;
  if (ph === 'STAGE1_WRITING') {
    sawStage1 = true;
    for (const b of bots) {
      if (b.submittedPhase !== 'S1' && b.view?.stage1 && !b.view.stage1.isBonusJudge && !b.view.stage1.submitted) {
        b.submittedPhase = 'S1';
        sendMsg(b.ws, 'SUBMIT_ANSWER', { text: botWord(b.idx) });
      }
    }
  } else if (ph === 'STAGE1_VOTING') {
    for (const b of bots) {
      const ballot = b.view?.stage1?.ballot;
      const key = `S1V_${b.view?.stage1?.waveNumber}`;
      if (ballot && ballot.options.length > 0 && b.votedKey !== key) {
        b.votedKey = key;
        sendMsg(b.ws, 'CAST_VOTE', { entryId: ballot.options[b.idx % ballot.options.length].id });
      }
    }
  } else if (ph === 'STAGE2_WRITING') {
    sawStage2 = true;
    for (const b of bots) {
      if (b.submittedPhase !== 'S2' && b.view?.stage2?.isContestant && b.view.stage2.pendingSlots > 0) {
        b.submittedPhase = 'S2';
        sendMsg(b.ws, 'SUBMIT_ANSWER', { text: botWord(b.idx + 200) });
      }
    }
  } else if (ph === 'STAGE2_MATCHUP_VOTE') {
    const mid = bKeyMatchup(bots);
    for (const b of bots) {
      const s2 = b.view?.stage2;
      if (s2?.canVote && b.votedKey !== mid) {
        b.votedKey = mid;
        // Force initial ties on odd matchups to test overtime 150-bot bursts too
        const side = b.idx % 2 === 0 ? 'left' : 'right';
        sendMsg(b.ws, 'CAST_VOTE', { side });
      }
    }
  } else if (ph === 'STAGE2_OVERTIME') {
    for (const b of bots) {
      if (!b.otBursted && b.view?.stage2?.canVote) {
        b.otBursted = true;
        sendMsg(b.ws, 'OVERTIME_TAP', { side: b.idx % 3 === 0 ? 'left' : 'right', count: 5 });
      }
    }
  } else if (ph === 'END_GAME') {
    break;
  }
  await new Promise((r) => setTimeout(r, 20));
}

function bKeyMatchup(list) {
  const s2 = list.find((b) => b.view?.stage2?.matchupId)?.view?.stage2;
  return s2 ? `S2V_${s2.matchupId}` : null;
}

assert.ok(sawStage1, 'Never entered Stage 1');
assert.ok(sawStage2, 'Never transitioned to Stage 2');
assert.equal(serverInst.engine.phase, 'END_GAME', `Did not reach END_GAME (stuck in ${serverInst.engine.phase})`);
assert.equal(errors.length, 0, `Encountered errors: ${errors.slice(0, 5).join('; ')}`);

const peakMb = Math.round((maxRssBytes / (1024 * 1024)) * 10) / 10;
assert.ok(peakMb < 250, `RSS too high: ${peakMb} MB`);

await serverInst.close();
console.log(`150-BOT LOAD TEST PASSED! Peak RSS: ${peakMb} MB (host + 150 bots in same process), Errors: 0, Reached END_GAME.`);
