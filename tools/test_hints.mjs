import assert from 'node:assert/strict';
import { HINT_TIERS, HINT_DEBT_FLOOR, hintUpgradeCost, canAffordHint, maskHint } from '../server/engine/hints.mjs';

// Prices rise with the tier; upgrades pay only the difference
assert.deepEqual(HINT_TIERS.map((t) => t.price), [150, 400, 800]);
assert.equal(hintUpgradeCost(0, 2), 400);
assert.equal(hintUpgradeCost(1, 3), 650);
assert.equal(hintUpgradeCost(3, 2), 0);

// Broke at the start: only the cheapest tier, and only once
assert.equal(HINT_DEBT_FLOOR, -250);
assert.equal(canAffordHint(0, 0, 1), true);
assert.equal(canAffordHint(0, 0, 2), false);
assert.equal(canAffordHint(-150, 1, 2), false, 'upgrade would pass the floor');
assert.equal(canAffordHint(-150, 0, 1), false, 'second cheap clue would pass the floor');
assert.equal(canAffordHint(1000, 0, 3), true);
assert.equal(canAffordHint(550, 0, 3), true, 'exactly at the floor is allowed');
assert.equal(canAffordHint(549, 0, 3), false);

// Each tier reveals more, never the whole hint
const h = 'Categoria D, de la dialog.';
assert.equal(maskHint(h, 1), '••••••••• •, •• •• ••••••. (5 cuvinte)');
assert.equal(maskHint(h, 2), 'C•••••••• •, •• •• d•••••. (5 cuvinte)');
assert.equal(maskHint(h, 3), 'Categ•••• D, de la dia•••. (5 cuvinte)');
for (const t of [1, 2, 3]) assert.ok(!maskHint(h, t).includes('dialog'));
assert.equal(maskHint('Șaorma', 1, false), '•••••• (6 letters)');
assert.equal(maskHint(h, 0), '');

console.log('HINT TIER TESTS PASSED (prices, -$250 floor, upgrade diff, server-side masking)');
