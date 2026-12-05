/**
 * Paid writing clues in tiers. The more you pay, the more of the prompt's hint is revealed:
 *   1 Shape    - only the word/letter layout
 *   2 Initials - the first letter of the longer words
 *   3 Half     - the first half of every word
 * The full hint is never sent to a phone; masking happens here, on the server.
 *
 * Anti-abuse: buying may not take a balance below HINT_DEBT_FLOOR, so a broke player can
 * afford only the cheapest tier, once. Upgrading pays only the difference to the tier you hold.
 */
export const HINT_TIERS = [
  { tier: 1, price: 150, ro: 'FORMĂ', en: 'SHAPE' },
  { tier: 2, price: 400, ro: 'INIȚIALE', en: 'INITIALS' },
  { tier: 3, price: 800, ro: 'JUMĂTATE', en: 'HALF' },
];
export const HINT_DEBT_FLOOR = -250;

const priceOf = (tier) => (tier > 0 ? HINT_TIERS[tier - 1].price : 0);

/** Cost to go from `owned` to `tier` (0 if already owned or higher). */
export function hintUpgradeCost(owned, tier) {
  return Math.max(0, priceOf(tier) - priceOf(owned));
}

export function canAffordHint(score, owned, tier) {
  return score - hintUpgradeCost(owned, tier) >= HINT_DEBT_FLOOR;
}

const WORD = /^([^\p{L}\p{N}]*)([\p{L}\p{N}]+)([^\p{L}\p{N}]*)$/u;

/** The hint as a player who bought `tier` may see it, with a word/letter count suffix. */
export function maskHint(hint, tier, ro = true) {
  const clean = String(hint || '').trim();
  if (!clean || tier < 1) return '';
  const words = clean.split(/\s+/).filter(Boolean);
  const masked = words
    .map((w, idx) => {
      const m = w.match(WORD);
      if (!m) return w.replace(/[\p{L}\p{N}]/gu, '•');
      const [, pre, core, post] = m;
      const chars = Array.from(core);
      let keep = 0;
      if (tier === 2) {
        const tooShort = chars.length <= 2 || (words.length === 1 && chars.length <= 4);
        keep = tooShort ? 0 : idx === 0 || chars.length >= 5 ? 1 : 0;
      } else if (tier >= 3) {
        keep = chars.length <= 2 ? chars.length : Math.ceil(chars.length / 2);
      }
      return pre + chars.slice(0, keep).join('') + '•'.repeat(chars.length - keep) + post;
    })
    .join(' ');
  const letters = Array.from(clean.replace(/[^\p{L}\p{N}]/gu, '')).length;
  const meta = words.length === 1
    ? `${letters} ${ro ? 'litere' : 'letters'}`
    : `${words.length} ${ro ? 'cuvinte' : 'words'}`;
  return `${masked} (${meta})`;
}
