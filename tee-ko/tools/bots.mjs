// Joins N bot players to a running Tee K.O. server and plays every phase for them.
// Usage: node tools/bots.mjs [count=31] [baseUrl=http://127.0.0.1:3001]
// The host still drives the game (start, skip) from /host, or a VIP the host picked there.
import WebSocket from "ws";

const count = Number(process.argv[2] || 31);
const base = process.argv[3] || "http://127.0.0.1:3001";
const { roomCode } = await (await fetch(`${base}/api/health`)).json();
const maxDelay = Number(process.env.BOT_MAX_DELAY_MS || 6000);
const wsUrl = base.replace(/^http/, "ws") + "/ws?role=play";

const NAMES = ["Sensei", "Ninja", "Ronin", "Kaiju", "Tofu", "Wasabi", "Bonsai", "Sumo", "Koi", "Panda"];
const SLOGANS = ["KICK FIRST ASK LATER", "DOJO DRIP", "BELT NOT INCLUDED", "HI-YAH!", "FEAR THE TOFU", "BOW TO THE SHIRT", "WAX ON, NAP OFF", "100% KARATE"];
const BGS = ["#1a335c", "#b81d2a", "#1f5a3d", "#e8b923", "#5b2a86", "#222222"];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const r = (lo, hi) => Math.floor(lo + Math.random() * (hi - lo));

// A few random polyline strokes: [colorIdx, width, x1, y1, x2, y2, ...] (even point count).
function doodle() {
  return Array.from({ length: r(2, 5) }, () => {
    const pts = [];
    for (let i = 0, n = r(3, 7); i < n; i++) pts.push(r(30, 370), r(30, 370));
    return [r(0, 8), r(6, 20), ...pts];
  });
}

function act(send, s) {
  switch (s.phase) {
    case "Stage1_CreateShirt":
      if (s.dealtTemplates?.length && s.dealtSlogans?.length)
        send({ type: "stage1_submit", payload: { bg: pick(BGS), baseId: pick([...s.dealtTemplates, null]), s: doodle(), sloganId: pick(s.dealtSlogans).id } });
      break;
    case "Stage1_Voting":
      if (s.ballot?.entries?.length) send({ type: "stage1_vote", shirtId: pick(s.ballot.entries).id });
      break;
    case "Stage1_Runoff":
      if (s.runoff?.entries?.length) send({ type: "stage1_runoff_vote", shirtId: pick(s.runoff.entries).id });
      break;
    case "S2_Draw":
      for (let k = 0; k < (s.drawTarget || 2); k++) send({ type: "stage2_draw", payload: { bg: pick(BGS), baseId: null, s: doodle() } });
      break;
    case "S2_Slogans":
      for (let k = 0; k < (s.sloganTarget || 3); k++) send({ type: "stage2_slogan", text: pick(SLOGANS) });
      break;
    case "S2_Assemble":
      if (s.hand?.drawings?.length && s.hand?.slogans?.length)
        send({ type: "stage2_assemble", drawingId: pick(s.hand.drawings).id, sloganId: pick(s.hand.slogans).id, bg: pick(BGS) });
      break;
    case "S2_CrowdCut":
      for (const pr of s.crowdCutPairs || []) send({ type: "stage2_crowdcut_vote", pairIndex: pr.pairIndex, shirtId: pick([pr.left, pr.right]).id });
      break;
    case "S2_BattleVote":
      send({ type: "stage2_battle_vote", side: pick(["left", "right"]) });
      break;
  }
}

function spawnBot(i) {
  const ws = new WebSocket(wsUrl);
  const send = (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
  let handled = null;
  ws.on("open", () => send({ type: "join", roomCode, name: `${pick(NAMES)}${i + 1}` }));
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString("utf8"));
    if (m.type === "error") console.warn(`bot ${i + 1}: ${m.error || m.message}`);
    if (!["joined", "state_sync", "player_state"].includes(m.type) || !m.state) return;
    const key = `${m.state.phase}:${m.state.phaseId}`;
    if (key === handled) return;
    handled = key;
    // Creation phases: finish at 50-97% of the timer. Bots done instantly would trip the
    // server's 92%-done hurry-up and cut the humans' drawing time to 5s.
    const left = m.state.endsAtMs ? m.state.endsAtMs - Date.now() : 0;
    const creating = /CreateShirt|S2_Draw|S2_Slogans|S2_Assemble/.test(m.state.phase);
    const delay = creating && left > 0 && maxDelay > 1000 ? r(left * 0.5, left * 0.97) : r(0, maxDelay);
    setTimeout(() => act(send, m.state), delay);
  });
  ws.on("close", () => console.log(`bot ${i + 1} disconnected`));
}

for (let i = 0; i < count; i++) spawnBot(i);
console.log(`${count} bots joining room ${roomCode} at ${base}. Ctrl+C to remove them.`);
