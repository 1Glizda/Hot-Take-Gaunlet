/**
 * Deterministic PRNG, Stage 1 group partitioning (size 2-6),
 * cyclic-shift cross-group ballot derangement (0 self-voting),
 * and Stage 2 ring content dealing.
 */

export function createRng(seed = Date.now()) {
  let s = (seed >>> 0) || 1;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Partition N >= 32 active players into G groups of strictly [2, 6] players.
 */
export function partitionGroups(playerIds, targetSize = 5, rng = Math.random) {
  const k = Math.max(4, Math.min(6, Math.round(targetSize || 5)));
  const shuffled = shuffle(playerIds, rng);
  const n = shuffled.length;
  if (n === 0) return [];
  const gCount = Math.max(1, Math.ceil(n / k));
  const base = Math.floor(n / gCount);
  const rem = n % gCount;

  const groups = [];
  let cursor = 0;
  for (let g = 0; g < gCount; g++) {
    const size = base + (g < rem ? 1 : 0);
    groups.push({
      groupId: g,
      memberIds: shuffled.slice(cursor, cursor + size),
    });
    cursor += size;
  }
  return groups;
}

/**
 * Cyclic shift derangement: every votable group votes on another group's ballot.
 * Extra voter groups (BYE groups or eliminated spectators) are distributed round-robin
 * across votable ballots and never own a ballot in votableGroupIds.
 */
export function routeCrossGroupBallots(votableGroupIds, extraVoterGroupIds = [], rng = Math.random) {
  const assignments = new Map(); // voterGroupId -> ballotGroupId
  const m = votableGroupIds.length;
  if (m === 0) return assignments;

  if (m === 1) {
    const onlyBallot = votableGroupIds[0];
    for (const vg of extraVoterGroupIds) {
      if (vg !== onlyBallot) assignments.set(vg, onlyBallot);
    }
    return assignments;
  }

  const ordered = shuffle(votableGroupIds, rng);
  const shift = 1 + Math.floor(rng() * (m - 1)); // guaranteed in [1, m-1]
  for (let j = 0; j < m; j++) {
    const voterGroup = ordered[j];
    const targetBallot = ordered[(j + shift) % m];
    assignments.set(voterGroup, targetBallot);
  }

  let rr = 0;
  for (const extraGroup of extraVoterGroupIds) {
    let target = ordered[rr % m];
    if (target === extraGroup) {
      target = ordered[(rr + 1) % m];
    }
    assignments.set(extraGroup, target);
    rr++;
  }
  return assignments;
}

/**
 * Stage 2 ring dealing: each finalist receives `drawHandSize` drawings and `sloganHandSize`
 * slogans, avoiding their own creations whenever possible, topping up from remaining pool
 * and then canned fallback decks.
 */
export function dealStage2Hands({
  playerIds,
  drawings,
  slogans,
  drawHandSize,
  sloganHandSize,
  cannedDrawings,
  cannedSlogans,
  rng = Math.random,
}) {
  const hands = new Map();
  for (const pid of playerIds) {
    hands.set(pid, { drawingIds: [], sloganIds: [] });
  }
  const n = playerIds.length;
  if (n === 0) return { hands, fallbackDrawings: [], fallbackSlogans: [] };

  // Helper to deal an item pool around shuffled rings without self-dealing
  function dealPool(pool, handSize, ownerKey, targetField) {
    const unused = shuffle(pool, rng);
    // Pass 1: non-self items
    for (let slot = 0; slot < handSize; slot++) {
      const ring = shuffle(playerIds, rng);
      for (const pid of ring) {
        const hand = hands.get(pid)[targetField];
        if (hand.length >= handSize) continue;
        const idx = unused.findIndex((item) => item[ownerKey] !== pid);
        if (idx !== -1) {
          const [picked] = unused.splice(idx, 1);
          hand.push(picked.id);
        }
      }
    }
    // Pass 2: allow remaining player items if pool was tight
    for (const pid of playerIds) {
      const hand = hands.get(pid)[targetField];
      while (hand.length < handSize && unused.length > 0) {
        hand.push(unused.pop().id);
      }
    }
  }

  dealPool(drawings, drawHandSize, "artistId", "drawingIds");
  dealPool(slogans, sloganHandSize, "authorId", "sloganIds");

  // Pass 3: pad any remaining shortfall with canned content
  const cannedD = shuffle(cannedDrawings, rng);
  const cannedS = shuffle(cannedSlogans, rng);
  let dc = 0;
  let sc = 0;
  const fallbackDrawings = [];
  const fallbackSlogans = [];

  for (const pid of playerIds) {
    const h = hands.get(pid);
    while (h.drawingIds.length < drawHandSize && cannedD.length > 0) {
      const src = cannedD[dc % cannedD.length];
      dc++;
      const id = `cd_${pid}_${dc}_${src.id}`;
      fallbackDrawings.push({
        id,
        artistId: null,
        canned: true,
        bg: src.bg || "#626060",
        baseId: null,
        s: src.s,
      });
      h.drawingIds.push(id);
    }
    while (h.sloganIds.length < sloganHandSize && cannedS.length > 0) {
      const text = cannedS[sc % cannedS.length];
      sc++;
      const id = `cs_${pid}_${sc}`;
      fallbackSlogans.push({
        id,
        authorId: null,
        canned: true,
        text,
      });
      h.sloganIds.push(id);
    }
  }

  return { hands, fallbackDrawings, fallbackSlogans };
}
