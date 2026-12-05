import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TeeKoEngine, validateDrawingPayload } from "../server/engine.mjs";
import { dealStage2Hands, partitionGroups, routeCrossGroupBallots } from "../server/routing.mjs";
import { AvatarStore } from "../server/store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");

console.log("=== 1. Verifying Extracted Tee K.O. Assets ===");
const requiredFiles = [
  "fonts/ChineseRocks-Bold.ttf",
  "fonts/ChineseRocks-Regular.ttf",
  "shirts/shirtCutFill.svg",
  "shirts/shirtOutlines.svg",
  "shirts/shirt-meta.json",
  "avatars/manifest.json",
  "backgrounds/manifest.json",
  "templates/base-templates.json",
  "content/canned-drawings.json",
  "content/slogans.json",
  "content/suggestions.json",
  "audio/audio-manifest.json",
];
for (const rel of requiredFiles) {
  const full = path.join(ASSETS, rel);
  assert.ok(fs.existsSync(full), `Missing asset: ${rel}`);
  assert.ok(fs.statSync(full).size > 0, `Empty asset: ${rel}`);
}

const characters = JSON.parse(fs.readFileSync(path.join(ASSETS, "avatars/manifest.json"), "utf8"));
assert.equal(characters.length, 16, "Expected 16 yokai avatars");
for (const c of characters) {
  assert.ok(fs.existsSync(path.join(ROOT, c.url)), `Missing avatar SVG: ${c.url}`);
}

const templatesData = JSON.parse(fs.readFileSync(path.join(ASSETS, "templates/base-templates.json"), "utf8"));
assert.equal(templatesData.templates.length, 80, "Expected 80 curated base templates");
const cannedData = JSON.parse(fs.readFileSync(path.join(ASSETS, "content/canned-drawings.json"), "utf8"));
assert.ok(cannedData.drawings.length >= 350, "Expected 350+ canned drawings");
const slogans = JSON.parse(fs.readFileSync(path.join(ASSETS, "content/slogans.json"), "utf8"));
assert.equal(slogans.length, 249, "Expected 249 canned slogans");
const suggestions = JSON.parse(fs.readFileSync(path.join(ASSETS, "content/suggestions.json"), "utf8"));
assert.equal(suggestions.drawing.length, 385, "Expected 385 drawing suggestions");
assert.equal(suggestions.slogan.length, 253, "Expected 253 slogan suggestions");
console.log("  -> All extracted assets verified OK.");

console.log("=== 2. Verifying Group Partitioning & Cross-Group Derangement ===");
for (const n of [32, 33, 37, 64, 150, 180]) {
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const groups = partitionGroups(ids, 5);
  assert.equal(groups.reduce((s, g) => s + g.memberIds.length, 0), n);
  for (const g of groups) {
    assert.ok(g.memberIds.length >= 2 && g.memberIds.length <= 6, `Invalid group size ${g.memberIds.length} for N=${n}`);
  }
  const votable = groups.map((g) => g.groupId);
  const map = routeCrossGroupBallots(votable, [-1]);
  for (const vg of votable) {
    assert.notEqual(map.get(vg), vg, `Self-vote detected for group ${vg}`);
  }
  assert.ok(votable.includes(map.get(-1)), "Spectator group must map to a valid ballot");
}
// Odd & edge M=3, M=1 checks
const m3 = routeCrossGroupBallots([0, 1, 2], [3]);
assert.notEqual(m3.get(0), 0);
assert.notEqual(m3.get(1), 1);
assert.notEqual(m3.get(2), 2);
assert.ok([0, 1, 2].includes(m3.get(3)));
const m1 = routeCrossGroupBallots([7], [8, 9]);
assert.equal(m1.get(8), 7);
assert.equal(m1.get(9), 7);
console.log("  -> Partitioning & derangement verified (0 self-votes).");

console.log("=== 3. Verifying Payload Caps & Selfie Store ===");
const hugePts = Array.from({ length: 12000 }, (_, i) => i % 300);
const tooBig = validateDrawingPayload({ bg: "#626060", baseId: null, s: [[0, 5, ...hugePts]] }, 80);
assert.equal(tooBig.ok, false, "Should reject >20 KB drawing");

const store = new AvatarStore();
const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1024, 0x11)]);
const putOk = store.put(fakeJpeg);
assert.equal(putOk.ok, true);
assert.equal(store.get(putOk.hash).mime, "image/jpeg");
const tooLargeAvatar = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16000, 0x11)]);
assert.equal(store.put(tooLargeAvatar).ok, false, "Should reject >15 KB selfie");
console.log("  -> Payload caps & AvatarStore verified.");

console.log("=== 4. End-to-End 150-Player Two-Stage Simulation ===");
const engine = new TeeKoEngine({
  characters,
  cannedDrawings: cannedData.drawings,
  baseTemplates: templatesData.templates,
  slogans,
  suggestions,
  seed: 42,
});
engine.settings.fastTimers = true;

const joined = [];
for (let i = 0; i < 150; i++) {
  const res = engine.joinPlayer({ name: `Player_${i}`, roomCode: engine.roomCode });
  assert.equal(res.ok, true);
  joined.push(res);
}
assert.equal(engine.players.size, 150);

// Test reconnect token preserves seat
engine.markDisconnected(joined[10].playerId);
const rej = engine.rejoinPlayer({
  playerId: joined[10].playerId,
  reconnectToken: joined[10].reconnectToken,
  roomCode: engine.roomCode,
});
assert.equal(rej.ok, true);
assert.equal(engine.players.get(joined[10].playerId).connected, true);

// Start -> Stage 1
// Nobody is VIP until the host picks one; until then only the host can start
assert.equal(engine.vipPlayerId, null);
assert.equal(engine.startGame(joined[0].playerId, false).ok, false);
assert.equal(engine.transferVip(joined[0].playerId).ok, true);
assert.equal(engine.startGame(joined[0].playerId, false).ok, true);
assert.equal(engine.phase, "Stage1_Intro");
engine.skipPhase();
assert.equal(engine.phase, "Stage1_CreateShirt");

{
  // Blank shirt (no base template) is allowed in Stage 1, but not empty and not an undealt template
  const j = joined[0];
  const pv = engine.getPlayerView(j.playerId);
  const undealt = [0, 1, 2, 3].find((t) => !pv.dealtTemplates.includes(t));
  assert.equal(engine.submitStage1Shirt(j.playerId, { bg: "#1a335c", baseId: null, s: [], sloganId: pv.dealtSlogans[0].id }).ok, false);
  assert.equal(engine.submitStage1Shirt(j.playerId, { bg: "#1a335c", baseId: undealt, s: [[1, 8, 20, 20, 120, 140]], sloganId: pv.dealtSlogans[0].id }).ok, false);
}
for (const [i, j] of joined.entries()) {
  const pv = engine.getPlayerView(j.playerId);
  assert.equal(pv.dealtTemplates.length, 3);
  assert.equal(pv.dealtSlogans.length, 5);
  const sub = engine.submitStage1Shirt(j.playerId, {
    bg: "#1a335c",
    baseId: i % 2 ? pv.dealtTemplates[0] : null,
    s: [[1, 8, 20, 20, 120, 140, 220, 100]],
    sloganId: pv.dealtSlogans[0].id,
  });
  assert.equal(sub.ok, true);
}
assert.equal(engine.phase, "Stage1_Voting");

// Cross-group voting
for (const j of joined) {
  const pv = engine.getPlayerView(j.playerId);
  assert.ok(pv.ballot && pv.ballot.entries.length >= 2);
  const vres = engine.submitStage1Vote(j.playerId, pv.ballot.entries[0].id);
  assert.equal(vres.ok, true);
}
// Could be Stage1_Runoff or Stage1_WaveResults
if (engine.phase === "Stage1_Runoff") {
  engine.skipPhase();
}
assert.equal(engine.phase, "Stage1_WaveResults");
engine.skipPhase();
assert.equal(engine.phase, "Stage2_Transition");

const s2Finalists = engine._activePlayers();
assert.ok(s2Finalists.length > 0 && s2Finalists.length < 32, `Expected <32 finalists, got ${s2Finalists.length}`);
console.log(`  -> Stage 1 reduced 150 -> ${s2Finalists.length} finalists (<32).`);

// Stage 2 Intro -> Draw (blank + base image)
engine.skipPhase();
assert.equal(engine.phase, "S2_Intro");
engine.skipPhase();
assert.equal(engine.phase, "S2_Draw");

for (let idx = 0; idx < s2Finalists.length; idx++) {
  const fp = s2Finalists[idx];
  const pv = engine.getPlayerView(fp.id);
  for (let d = 0; d < pv.drawTarget; d++) {
    const useTemplate = (idx + d) % 2 === 0;
    const res = engine.submitStage2Drawing(fp.id, {
      bg: "#b81d2a",
      baseId: useTemplate ? templatesData.templates[d].tid : null,
      s: [[2, 10, 40, 40, 260, 260]],
    });
    assert.equal(res.ok, true);
  }
}
assert.equal(engine.phase, "S2_Slogans");

// Custom + pre-filled slogans
for (let idx = 0; idx < s2Finalists.length; idx++) {
  const fp = s2Finalists[idx];
  const pv = engine.getPlayerView(fp.id);
  for (let s = 0; s < pv.sloganTarget; s++) {
    const usePrefilled = (idx + s) % 2 === 0;
    const res = engine.submitStage2Slogan(
      fp.id,
      usePrefilled ? { sloganId: pv.dealtSlogans[s % pv.dealtSlogans.length].id } : { text: `CUSTOM SLOGAN ${idx}_${s}` }
    );
    assert.equal(res.ok, true);
  }
}
assert.equal(engine.phase, "S2_Assemble");

for (const fp of s2Finalists) {
  const pv = engine.getPlayerView(fp.id);
  assert.ok(pv.hand.drawings.length >= 2 && pv.hand.slogans.length >= 2);
  const res = engine.submitStage2Shirt(fp.id, {
    drawingId: pv.hand.drawings[0].id,
    sloganId: pv.hand.slogans[0].id,
    bg: "#1f5a3d",
  });
  assert.equal(res.ok, true);
}

// CrowdCut if >16
if (engine.phase === "S2_CrowdCut") {
  for (const j of joined) {
    const pv = engine.getPlayerView(j.playerId);
    for (const pr of pv.crowdCutPairs || []) {
      engine.submitCrowdCutVote(j.playerId, pr.pairIndex, pr.left.id);
    }
  }
  engine.skipPhase();
}

// Advance through Gauntlet 1 -> Gauntlet 2 -> Final -> PostGame
let safety = 0;
while (engine.phase !== "PostGame" && safety < 200) {
  safety++;
  if (engine.phase === "S2_BattleVote") {
    for (let i = 0; i < joined.length; i++) {
      engine.submitBattleVote(joined[i].playerId, i % 3 === 0 ? "right" : "left");
    }
    if (engine.phase === "S2_BattleVote") engine.skipPhase();
  } else {
    engine.skipPhase();
  }
}
assert.equal(engine.phase, "PostGame", "Expected match to reach PostGame");
assert.ok(engine.stage2.champion, "Expected a Tournament Champion shirt");
assert.ok(engine.leaderboard.length > 0, "Expected non-empty leaderboard");
console.log(`  -> Stage 2 completed cleanly! Champion slogan: "${engine.stage2.champion.sloganText}"`);
console.log("ALL MILESTONE 1 TESTS PASSED!");
process.exit(0);
