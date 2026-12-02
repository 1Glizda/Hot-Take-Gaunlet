import assert from "node:assert/strict";
import WebSocket from "ws";
import { createTeeKoServer } from "../server/app.mjs";

const srv = createTeeKoServer({ port: 0, checkpointPath: null, fastTimers: true });
const info = await srv.start();
const baseHttp = `http://127.0.0.1:${info.port}`;
const baseWs = `ws://127.0.0.1:${info.port}/ws`;

console.log(`=== Load Test Server Started on ${baseHttp} (Room ${info.roomCode}) ===`);

// Verify HTTP routes
for (const route of ["/screen", "/play", "/host", "/api/health", "/screen/screen.js", "/host/host.js"]) {
  const r = await fetch(baseHttp + route);
  assert.equal(r.status, 200, `Expected HTTP 200 on ${route}`);
}

function connectClient(role) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseWs}?role=${role}`);
    const client = { ws, state: null, msgs: [], id: null, token: null };
    ws.on("open", () => resolve(client));
    ws.on("error", reject);
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString("utf8"));
      client.msgs.push(m);
      if (m.type === "joined" || m.type === "state_sync") {
        client.id = m.playerId;
        client.token = m.reconnectToken;
        client.state = m.state;
      } else if (m.type === "player_state" || m.type === "screen_state" || m.type === "host_state") {
        client.state = m.state;
      }
    });
  });
}

async function waitUntil(pred, timeoutMs = 8000, label = "condition") {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for ${label} (phase=${srv.engine.phase})`);
}

// Connect Screen + Host + 150 Mobile Clients
const screen = await connectClient("screen");
const host = await connectClient("host");
const players = await Promise.all(Array.from({ length: 150 }, () => connectClient("play")));

for (let i = 0; i < players.length; i++) {
  players[i].ws.send(JSON.stringify({ type: "join", roomCode: info.roomCode, name: `Player_${i}` }));
}
await waitUntil(() => players.every((p) => p.id && p.state?.phase === "Lobby"), 10000, "150 joins");
console.log("  -> 150 WS players joined Lobby.");

// Upload 150 selfies (<15 KB JPEG)
const fakeSelfie = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4096, 0x22)]);
await Promise.all(
  players.map(async (p) => {
    const res = await fetch(`${baseHttp}/api/avatar`, {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        "x-player-id": p.id,
        "x-reconnect-token": p.token,
      },
      body: fakeSelfie,
    });
    const d = await res.json();
    assert.equal(d.ok, true);
  })
);
console.log("  -> 150 selfies uploaded (<15 KB each) and verified.");

// Drop & Reconnect 10 clients
for (let i = 0; i < 10; i++) {
  players[i].ws.close();
}
await new Promise((r) => setTimeout(r, 100));
for (let i = 0; i < 10; i++) {
  const nc = await connectClient("play");
  nc.id = players[i].id;
  nc.token = players[i].token;
  nc.ws.send(
    JSON.stringify({
      type: "rejoin",
      playerId: nc.id,
      reconnectToken: nc.token,
      roomCode: info.roomCode,
    })
  );
  players[i] = nc;
}
await waitUntil(() => players.slice(0, 10).every((p) => p.state?.phase === "Lobby"), 5000, "10 reconnects");
console.log("  -> 10 dropped clients reconnected via localStorage token.");

// Host starts game -> Stage 1
host.ws.send(JSON.stringify({ type: "start_game" }));
await waitUntil(() => srv.engine.phase === "Stage1_CreateShirt", 8000, "Stage1_CreateShirt");
await waitUntil(() => players.every((p) => p.state?.phase === "Stage1_CreateShirt"), 5000, "players Stage1_CreateShirt");

for (const p of players) {
  p.ws.send(
    JSON.stringify({
      type: "stage1_submit",
      payload: {
        bg: "#1a335c",
        baseId: p.state.dealtTemplates[0],
        s: [[1, 8, 25, 25, 160, 160, 290, 90]],
        sloganId: p.state.dealtSlogans[0].id,
      },
    })
  );
}
await waitUntil(() => srv.engine.phase === "Stage1_Voting", 8000, "Stage1_Voting");
await waitUntil(() => players.every((p) => p.state?.phase === "Stage1_Voting"), 5000, "players Stage1_Voting");

for (const p of players) {
  assert.ok(p.state.ballot?.entries?.length >= 2);
  p.ws.send(JSON.stringify({ type: "stage1_vote", shirtId: p.state.ballot.entries[0].id }));
}

await waitUntil(() => srv.engine.phase === "Stage2_Transition" || srv.engine.phase === "S2_Intro" || srv.engine.phase === "S2_Draw", 15000, "Stage 2 entry");
const finalists = srv.engine._activePlayers();
assert.ok(finalists.length > 0 && finalists.length < 32, `Expected <32 finalists, got ${finalists.length}`);
console.log(`  -> Stage 1 complete over live WS: 150 -> ${finalists.length} finalists.`);

// Drive Stage 2 to PostGame via live WS
let safety = 0;
let submittedDrawPhase = -1;
let submittedSloganPhase = -1;
let submittedAssemblePhase = -1;
let votedCrowdPhase = -1;
let votedBattlePhase = -1;

while (srv.engine.phase !== "PostGame" && safety < 400) {
  safety++;
  const ph = srv.engine.phase;
  const pid = srv.engine.phaseId;

  if (ph === "S2_Draw" && submittedDrawPhase !== pid) {
    await waitUntil(() => players.some((p) => p.state?.phase === "S2_Draw"), 3000, "p S2_Draw");
    for (const p of players) {
      if (p.state?.player?.role === "active") {
        for (let k = 0; k < (p.state.drawTarget || 2); k++) {
          p.ws.send(JSON.stringify({
            type: "stage2_draw",
            payload: { bg: "#b81d2a", baseId: k === 0 ? 0 : null, s: [[2, 10, 40, 40, 250, 250]] },
          }));
        }
      }
    }
    submittedDrawPhase = pid;
  } else if (ph === "S2_Slogans" && submittedSloganPhase !== pid) {
    await waitUntil(() => players.some((p) => p.state?.phase === "S2_Slogans"), 3000, "p S2_Slogans");
    for (const p of players) {
      if (p.state?.player?.role === "active") {
        for (let k = 0; k < (p.state.sloganTarget || 3); k++) {
          p.ws.send(JSON.stringify({ type: "stage2_slogan", text: `DOJO POWER ${k}` }));
        }
      }
    }
    submittedSloganPhase = pid;
  } else if (ph === "S2_Assemble" && submittedAssemblePhase !== pid) {
    await waitUntil(() => players.some((p) => p.state?.phase === "S2_Assemble" && p.state?.hand), 3000, "p S2_Assemble");
    for (const p of players) {
      if (p.state?.player?.role === "active" && p.state?.hand) {
        p.ws.send(JSON.stringify({
          type: "stage2_assemble",
          drawingId: p.state.hand.drawings[0].id,
          sloganId: p.state.hand.slogans[0].id,
          bg: "#1f5a3d",
        }));
      }
    }
    submittedAssemblePhase = pid;
  } else if (ph === "S2_CrowdCut" && votedCrowdPhase !== pid) {
    await waitUntil(() => players.every((p) => p.state?.phase === "S2_CrowdCut"), 3000, "p S2_CrowdCut");
    for (const p of players) {
      for (const pr of p.state.crowdCutPairs || []) {
        p.ws.send(JSON.stringify({ type: "stage2_crowdcut_vote", pairIndex: pr.pairIndex, shirtId: pr.left.id }));
      }
    }
    votedCrowdPhase = pid;
    host.ws.send(JSON.stringify({ type: "skip_phase" }));
  } else if (ph === "S2_BattleVote" && votedBattlePhase !== pid) {
    await waitUntil(() => players.every((p) => p.state?.phase === "S2_BattleVote"), 3000, "p S2_BattleVote");
    for (let i = 0; i < players.length; i++) {
      players[i].ws.send(JSON.stringify({ type: "stage2_battle_vote", side: i % 2 === 0 ? "left" : "right" }));
    }
    votedBattlePhase = pid;
    host.ws.send(JSON.stringify({ type: "skip_phase" }));
  } else if (
    ph === "Stage2_Transition" ||
    ph === "S2_Intro" ||
    ph === "S2_GauntletIntro" ||
    ph === "S2_BattleIntro" ||
    ph === "S2_BattleResult" ||
    ph === "S2_RoundEnding" ||
    ph === "S2_GameEnding"
  ) {
    host.ws.send(JSON.stringify({ type: "skip_phase" }));
  }

  await new Promise((r) => setTimeout(r, 40));
}

assert.equal(srv.engine.phase, "PostGame", "Expected live 150-player WS load test to finish at PostGame");
await waitUntil(() => screen.state?.phase === "PostGame", 5000, "screen PostGame");

const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
assert.ok(rssMb < 512, `Server RSS too high: ${rssMb} MB`);
console.log(`  -> Stage 2 completed to PostGame! Screen champion: "${screen.state?.stage2?.champion?.sloganText}"`);
console.log(`  -> Server + 150-client harness peak RSS: ${rssMb} MB (< 512 MB limit)`);

for (const p of players) p.ws.close();
screen.ws.close();
host.ws.close();
await srv.stop();
console.log("150-PLAYER LOAD TEST PASSED!");
process.exit(0);
