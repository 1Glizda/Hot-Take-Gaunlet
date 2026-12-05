import assert from 'node:assert/strict';
import { newReactionBudget, takeReaction } from '../server/engine/reaction-limit.mjs';
const b = newReactionBudget(); let t = 1000;
for (let burst = 1; burst <= 5; burst++) {
  for (let i = 1; i <= 10; i++) { const r = takeReaction(b, t); assert.equal(r.ok, true, `burst ${burst} tap ${i}`); t += 200; }
  const last = t - 200;
  const blocked = takeReaction(b, t); assert.equal(blocked.ok, false);
  const expect = burst < 5 ? 10_000 : 120_000;
  assert.equal(blocked.cooldownMs, last + expect - t, `burst ${burst} cooldown`);
  t = last + expect; // come back the moment the cooldown ends
}
// after a 2-min cooldown the streak starts over: next 10-burst gets the short cooldown
for (let i = 0; i < 10; i++) { assert.equal(takeReaction(b, t).ok, true); t += 200; }
assert.equal(takeReaction(b, t).cooldownMs, 10_000 - 200);
// resting 30 s resets the streak
const c = newReactionBudget(); t = 0;
for (let k = 0; k < 4; k++) { for (let i = 0; i < 10; i++) { takeReaction(c, t); t += 200; } t += 31_000; }
for (let i = 0; i < 10; i++) { takeReaction(c, t); t += 200; }
assert.equal(c.cooldownUntil - (t - 200), 10_000, 'rested streak gets short cooldown');
// auto-clicker taps are dropped, not counted
const d = newReactionBudget();
assert.equal(takeReaction(d, 0).ok, true); assert.equal(takeReaction(d, 50).dropped, true); assert.equal(takeReaction(d, 200).left, 8);
console.log('REACTION LIMIT TESTS PASSED (10/burst, 10s, 5 bursts -> 2 min, 30s rest resets, auto-click drop)');
