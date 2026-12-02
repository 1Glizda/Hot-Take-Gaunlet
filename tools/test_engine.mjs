#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkDuplicateOrClose, stringCloseness } from '../server/engine/similarity.mjs';
import { partitionGroups, buildCrossVotingAssignments, Stage1Wave } from '../server/engine/stage1.mjs';
import { Stage2Bracket } from '../server/engine/stage2.mjs';
import { TournamentEngine, PromptsDeck, PHASES } from '../server/engine/tournament.mjs';
import { generateQrSvg, generateQrMatrix } from '../server/qr.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const promptsPath = path.resolve(__dirname, '../assets/data/prompts.json');
const prompts = JSON.parse(fs.readFileSync(promptsPath, 'utf8'));

// 1. BRKUtil similarity checks
assert.equal(checkDuplicateOrClose('Banana', ['banana']), 'duplicate');
assert.equal(checkDuplicateOrClose('Banana Bread', ['banana']), 'too_close');
assert.equal(checkDuplicateOrClose('Quantum Toaster', ['Banana']), null);
assert.ok(stringCloseness('Hot Dog Stand', 'Hot Dog') < 1);

// 2. Stage 1 partitioning bounds [2..6] across sizes N = 4..200
for (let n = 4; n <= 200; n++) {
  const ids = Array.from({ length: n }, (_, i) => `P${i + 1}`);
  for (const target of [4, 5, 6]) {
    const groups = partitionGroups(ids, target);
    let total = 0;
    for (const g of groups) {
      assert.ok(g.length >= 2 && g.length <= 6, `N=${n}, target=${target} bad group size=${g.length}`);
      total += g.length;
    }
    assert.equal(total, n);
  }
}

// 3. Cross-bracket cyclic derangement invariants: zero self-voting across even/odd/1-group/dropouts
const deck = new PromptsDeck(prompts, { allowExplicit: true });
for (const n of [5, 7, 13, 35, 150]) {
  const wave = new Stage1Wave({
    waveNumber: 1,
    activePlayerIds: Array.from({ length: n }, (_, i) => `P${i + 1}`),
    audienceIds: ['AUD1', 'AUD2'],
    promptsDeck: deck,
    targetGroupSize: 5,
  });
  for (let i = 1; i <= n; i++) {
    // drop 10% of players deliberately
    if (i % 10 === 0) continue;
    const wA = ['Alpaca', 'Biscuit', 'Cactus', 'Dolphin', 'Espresso', 'Flamingo', 'Gargoyle', 'Hammock', 'Igloo', 'Jalapeno', 'Kangaroo', 'Lantern', 'Meteor'];
    const wB = ['Tornado', 'Pineapple', 'Submarine', 'Astronaut', 'Accordion', 'Blizzard', 'Chameleon', 'Dynamite', 'Elephant', 'Fireworks', 'Glacier', 'Helicopter', 'Invention'];
    const res = wave.submitAnswer(`P${i}`, `${wA[i % wA.length]} ${wB[Math.floor(i / wA.length) % wB.length]} ${i * 31}`);
    assert.ok(res.ok, `Submit failed for P${i}: ${res.message}`);
  }
  wave.beginVoting();
  for (let i = 1; i <= n; i++) {
    const pid = `P${i}`;
    const ownGroup = wave.getGroupForPlayer(pid);
    const ballot = wave.getVotingBallotFor(pid);
    if (!ballot) continue;
    if (wave.groups.filter((g) => g.entries.length >= 2).length >= 2) {
      assert.notEqual(ballot.groupId, ownGroup.id, `Group self-vote leaked for ${pid}`);
    }
    for (const opt of ballot.options) {
      const entry = wave.getGroupById(ballot.groupId).entries.find((e) => e.id === opt.id);
      assert.notEqual(entry.authorId, pid, `Self-entry leaked onto ballot of ${pid}`);
    }
    const vRes = wave.castVote(pid, ballot.options[0].id);
    assert.ok(vRes.ok);
  }
  const audBallot = wave.getVotingBallotFor('AUD1');
  assert.ok(audBallot && audBallot.isBonusJudge);
  assert.ok(wave.castVote('AUD1', audBallot.options[0].id).ok);

  const resolved = wave.resolve({ stage2Target: 16, stage2Threshold: 32 });
  if (n === 150) {
    assert.ok(resolved.survivors.length <= 32, `Expected 150 -> <= 32, got ${resolved.survivors.length}`);
  }
}

// 4. Stage 2 bracket rules: twists, predictions, author lockout, weighted audience, overtime
const finalists = Array.from({ length: 16 }, (_, i) => `F${i + 1}`);
const b2 = new Stage2Bracket({
  bracketIndex: 1,
  bracketName: 'BLIND BRACKET',
  finalistIds: finalists,
  promptsDeck: deck,
  audienceWeight: 0.3,
});
assert.equal(b2.twistMode, 'BLIND');
const b2Words = ['Noodle', 'Tornado', 'Penguin', 'Velvet', 'Waffle', 'Anchor', 'Blizzard', 'Compass', 'Dynamo', 'Eclipse', 'Falcon', 'Glacier', 'Horizon', 'Impulse'];
for (let i = 0; i < 14; i++) {
  assert.ok(b2.submitAnswer(`F${i + 1}`, `${b2Words[i]} Sparkle${(i + 1) * 13}`).ok);
}
b2.fillMissingWithDecoys();
assert.ok(b2.getActivePromptForRound(0).isTwist);

// Author lockout & weighted audience check
const m1 = b2.getCurrentMatchup();
const le = b2.entries.get(m1.leftEntryId);
const re = b2.entries.get(m1.rightEntryId);
if (le.authorId) {
  assert.equal(b2.castVote(le.authorId, 'left').code, 'AUTHOR_LOCKED');
}
// Case: 2 player votes left vs 0 right; 100 audience votes right -> 0.70*1 + 0.30*0 = 0.70 left!
const nonAuthors = finalists.filter((id) => id !== le.authorId && id !== re.authorId);
b2.castVote(nonAuthors[0], 'left');
b2.castVote(nonAuthors[1], 'left');
for (let a = 1; a <= 100; a++) {
  b2.castVote(`AUD_${a}`, 'right');
}
const weightedRes = b2.resolveCurrentMatchup(false);
assert.equal(weightedRes.winnerSide, 'left');

// Tied matchup -> overtime
b2.advanceCursor();
const m2 = b2.getCurrentMatchup();
const na2 = finalists.filter((id) => id !== b2.entries.get(m2.leftEntryId).authorId && id !== b2.entries.get(m2.rightEntryId).authorId);
b2.castVote(na2[0], 'left');
b2.castVote(na2[1], 'right');
const tieCheck = b2.resolveCurrentMatchup(false);
assert.equal(tieCheck.needsOvertime, true);
b2.addOvertimeTaps(na2[0], 'right', 10);
const otRes = b2.resolveCurrentMatchup(true);
assert.equal(otRes.winnerSide, 'right');

// 5. QR SVG generation sanity
const mat = generateQrMatrix('http://192.168.1.42:3000/?room=BRKT');
assert.ok(mat.length >= 25);
const svg = generateQrSvg('http://192.168.1.42:3000/?room=BRKT');
assert.ok(svg.startsWith('<svg') && svg.includes('shape-rendering="crispEdges"'));

// 6. Tournament Engine checkpoint & resume
const eng = new TournamentEngine({ prompts, roomCode: 'TEST' });
for (let i = 1; i <= 6; i++) eng.joinOrRejoin({ name: `USER${i}` });
const cp = eng.toCheckpoint();
const eng2 = new TournamentEngine({ prompts, roomCode: 'TEST' });
assert.ok(eng2.restoreCheckpoint(cp));
assert.equal(eng2.players.size, 6);
const rejoinRes = eng2.joinOrRejoin({ token: cp.players[0].token });
assert.ok(rejoinRes.ok && rejoinRes.rejoined);
eng.destroy();
eng2.destroy();

console.log('ALL ENGINE TESTS PASSED (similarity, partitioning [2..6], cyclic derangement, Stage 2 twists/weighted-audience/overtime, QR SVG, checkpoint).');
