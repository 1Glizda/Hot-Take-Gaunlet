/**
 * Per-player reaction budget, enforced on the server (the phone only mirrors it):
 * 10 reactions, then a 10 s cooldown; 5 such bursts in a row -> a 2 min cooldown.
 * A burst streak only resets after 30 s without reacting, so waiting out the short
 * cooldown and spamming again still counts. State is keyed by player id, so reloading
 * the page or reconnecting does not reset it.
 */
export const REACT_BURST = 10;
export const REACT_SHORT_MS = 10_000;
export const REACT_LONG_MS = 120_000;
export const REACT_LONG_AFTER_BURSTS = 5;
export const REACT_REST_MS = 30_000;
const REACT_MIN_GAP_MS = 120; // auto-clickers: taps closer than this are dropped, not counted

export function newReactionBudget() {
  return { used: 0, bursts: 0, lastAt: -Infinity, cooldownUntil: 0 };
}

/** Spend one reaction. Returns { ok, left, cooldownMs, dropped? }. Mutates `b`. */
export function takeReaction(b, now) {
  if (now < b.cooldownUntil) return { ok: false, left: 0, cooldownMs: b.cooldownUntil - now };
  if (now - b.lastAt < REACT_MIN_GAP_MS) return { ok: false, dropped: true, left: REACT_BURST - b.used, cooldownMs: 0 };
  if (now - b.lastAt > REACT_REST_MS) {
    b.used = 0;
    b.bursts = 0;
  }
  b.lastAt = now;
  b.used++;
  if (b.used < REACT_BURST) return { ok: true, left: REACT_BURST - b.used, cooldownMs: 0 };
  b.used = 0;
  b.bursts++;
  const long = b.bursts >= REACT_LONG_AFTER_BURSTS;
  if (long) b.bursts = 0;
  const cooldownMs = long ? REACT_LONG_MS : REACT_SHORT_MS;
  b.cooldownUntil = now + cooldownMs;
  return { ok: true, left: 0, cooldownMs };
}
