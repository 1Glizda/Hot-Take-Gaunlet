/**
 * Stage 2 Engine (< stage2Threshold players):
 * Classic Bracketeering across up to 3 Brackets:
 *  - Bracket 1 (Normal)
 *  - Bracket 2 (Blind Bracket - twist revealed before Round 1 voting)
 *  - Bracket 3 (Triple Blind Bracket - twists revealed round-by-round)
 * Supports BracketOf8, BracketOf16 (dual-prompt if 8 players, or 16-player single), and BracketOf32 (dual conference).
 */

import { checkDuplicateOrClose, normalizeAnswer } from './similarity.mjs';
import { shuffleInPlace } from './stage1.mjs';

export function buildMatchupTree(slotCount) {
  // Returns array of rounds, each containing matchup objects referencing feeder matchup IDs or initial slot indices.
  const rounds = [];
  const totalRounds = Math.log2(slotCount);
  let prevRoundIds = Array.from({ length: slotCount }, (_, i) => ({ type: 'slot', index: i }));

  const labelsByTotal = {
    3: ['Quarterfinals', 'Semifinals', 'Championship'],
    4: ['Round of 16', 'Quarterfinals', 'Semifinals', 'Championship'],
    5: ['Round of 32', 'Sweet 16', 'Quarterfinals', 'Semifinals', 'Championship'],
  };
  const roundNames = labelsByTotal[totalRounds] || [];

  for (let r = 0; r < totalRounds; r++) {
    const roundMatchups = [];
    const nextFeeders = [];
    for (let m = 0; m < prevRoundIds.length; m += 2) {
      const id = `R${r + 1}M${m / 2 + 1}`;
      roundMatchups.push({
        id,
        roundIndex: r,
        roundName: roundNames[r] || `Round ${r + 1}`,
        matchupIndex: m / 2,
        isFinal: r === totalRounds - 1,
        conference: slotCount === 32 && r < totalRounds - 1 ? (m < prevRoundIds.length / 2 ? 'WEST' : 'EAST') : null,
        leftSource: prevRoundIds[m],
        rightSource: prevRoundIds[m + 1],
        leftEntryId: null,
        rightEntryId: null,
        votes: new Map(), // voterId -> { side: 'left'|'right', isAudience: boolean }
        overtimeTaps: { left: 0, right: 0 },
        winnerEntryId: null,
        winnerSide: null,
        wasOvertime: false,
        wasUnanimous: false,
        wasUnderdog: false,
      });
      nextFeeders.push({ type: 'matchup', id });
    }
    rounds.push(roundMatchups);
    prevRoundIds = nextFeeders;
  }
  return rounds;
}

export class Stage2Bracket {
  constructor({
    bracketIndex,
    bracketName,
    totalBrackets = 3,
    finalistIds,
    wildcardIds = [],
    promptsDeck,
    audienceWeight = 0.3,
    rng = Math.random,
  }) {
    this.bracketIndex = bracketIndex; // 0=Normal, 1=Blind, 2=Triple Blind
    this.bracketName = bracketName;
    this.totalBrackets = totalBrackets;
    this.audienceWeight = audienceWeight;
    this.rng = rng;

    this.twistMode = bracketIndex === 0 ? 'NORMAL' : bracketIndex === 1 ? 'BLIND' : 'TRIPLE_BLIND';
    this.slotCount = finalistIds.length <= 8 ? (finalistIds.length >= 6 && totalBrackets > 1 && finalistIds.length === 8 ? 16 : 8) : finalistIds.length <= 16 ? 16 : 32;
    // Actually if <= 8 players and we have room, BracketOf8 (1 entry each) is super snappy unless exact 8 with dual entries.
    // Let's use BracketOf8 for <= 8 finalists (fast & readable), BracketOf16 for 9..16, BracketOf32 for 17..32!
    this.slotCount = finalistIds.length <= 8 ? 8 : finalistIds.length <= 16 ? 16 : 32;

    const minTwists = this.twistMode === 'TRIPLE_BLIND' ? 3 : this.twistMode === 'BLIND' ? 1 : 0;
    this.basePrompt = promptsDeck.drawWithTwists(minTwists);
    this.revealedTwistIndex = -1; // -1 = initial prompt, 0..2 = revealed twists
    this.currentPromptText = this.basePrompt.prompt;

    // Seed participants into slots: finalists + wildcards (if needed) + decoys
    this.participants = [...finalistIds];
    for (const wid of wildcardIds) {
      if (this.participants.length >= this.slotCount) break;
      if (!this.participants.includes(wid)) this.participants.push(wid);
    }

    this.slots = new Array(this.slotCount).fill(null); // each slot -> entry object once created or placeholder
    this.entries = new Map(); // entryId -> { id, slotIndex, authorId, isDecoy, isWildcard, text, censored, seedRank, submittedAt }
    this.assignments = new Map(); // playerId -> [slotIndex...]
    this.predictions = new Map(); // playerId -> entryId

    const orderedPlayers = shuffleInPlace([...this.participants], rng);
    orderedPlayers.forEach((pid, idx) => {
      this.assignments.set(pid, [idx]);
      const eId = `B${bracketIndex + 1}_S${idx}`;
      const entry = {
        id: eId,
        slotIndex: idx,
        authorId: pid,
        isDecoy: false,
        isWildcard: !finalistIds.includes(pid),
        text: null,
        censored: false,
        seedRank: idx,
        priorWins: 0,
        submittedAt: 0,
      };
      this.slots[idx] = entry;
      this.entries.set(eId, entry);
    });

    // Fill any empty slots up to power-of-2 with prompt decoys
    const decoys = shuffleInPlace([...(this.basePrompt.decoys || [])], rng);
    let decoyIdx = 0;
    for (let s = 0; s < this.slotCount; s++) {
      if (!this.slots[s]) {
        const text = decoys[decoyIdx % Math.max(1, decoys.length)] || `WILDCARD #${s + 1}`;
        decoyIdx++;
        const eId = `B${bracketIndex + 1}_S${s}`;
        const entry = {
          id: eId,
          slotIndex: s,
          authorId: null,
          isDecoy: true,
          isWildcard: false,
          text,
          censored: false,
          seedRank: s,
          priorWins: 0,
          submittedAt: 1,
        };
        this.slots[s] = entry;
        this.entries.set(eId, entry);
      }
    }

    // Interleave players vs decoys so Round 1 pairs stay fair
    this.rounds = buildMatchupTree(this.slotCount);
    this.currentRoundIndex = 0;
    this.currentMatchupIndex = 0;
    this.championEntryId = null;
  }

  getActivePromptForRound(roundIdx = this.currentRoundIndex) {
    const twists = this.basePrompt.twists || [];
    if (this.twistMode === 'NORMAL' || twists.length === 0) {
      return { text: this.basePrompt.prompt, isTwist: false, twistNumber: 0 };
    }
    if (this.twistMode === 'BLIND') {
      return { text: twists[0], isTwist: true, twistNumber: 1 };
    }
    // TRIPLE_BLIND: reveal twists progressively by round (capped at available twists)
    const idx = Math.min(roundIdx, twists.length - 1);
    return { text: twists[idx], isTwist: true, twistNumber: idx + 1 };
  }

  submitAnswer(playerId, rawText) {
    const slotList = this.assignments.get(playerId);
    if (!slotList || slotList.length === 0) {
      return { ok: false, code: 'NOT_CONTESTANT', message: 'You are in the Audience this round — get ready to vote!' };
    }
    const pendingSlotIdx = slotList.find((idx) => this.slots[idx].text === null);
    if (pendingSlotIdx === undefined) {
      return { ok: false, code: 'ALREADY_SUBMITTED', message: 'Your answer is locked in!' };
    }

    const clean = normalizeAnswer(rawText).slice(0, 64);
    if (!clean) {
      return { ok: false, code: 'EMPTY', message: 'Please enter an answer.' };
    }
    const existing = Array.from(this.entries.values())
      .filter((e) => e.text)
      .map((e) => e.text);
    const issue = checkDuplicateOrClose(clean, existing);
    if (issue === 'duplicate') {
      return { ok: false, code: 'DUPLICATE', message: 'Someone already submitted that exact answer!' };
    }
    if (issue === 'too_close') {
      return { ok: false, code: 'TOO_CLOSE', message: 'Too close to another answer in the bracket!' };
    }

    const entry = this.slots[pendingSlotIdx];
    entry.text = clean;
    entry.submittedAt = Date.now();
    return { ok: true, entry };
  }

  fillMissingWithDecoys() {
    const fallbackPool = [
      'Un pui de somn urgent',
      'Cafeaua de dimineață',
      'Pisica pe tastatură',
      'Semaforul pe roșu',
      'Wi-Fi-ul de la metrou',
      'Șaorma cu de toate',
      'Laptopul fără baterie',
      'Vecinul cu bormașina',
      'Ploaia de luni',
      'Frigiderul gol',
      'Un flamingo în șlapi',
      'Bateria la 1%',
      'Controlorul din autobuz',
      'Cartoful prăjit suprem',
      'Sarmalele de sărbători',
      'Tastatura cu fir',
      'Un avocado nedumerit',
      'Luni dimineața la 7',
      'Bunică-mea pe trotinetă',
      'O rață cu ochelari',
      'Maimuța cu permis',
      'Pauza de masă',
      'Încărcătorul uitat acasă',
      'Alarma de la 6:30',
    ];
    const used = new Set(this.slots.filter((s) => s.text).map((s) => s.text.toLowerCase()));
    const candidates = shuffleInPlace(
      [...(this.basePrompt.decoys || []), ...fallbackPool],
      this.rng
    ).filter((txt) => !used.has(txt.toLowerCase()));
    let d = 0;
    for (const entry of this.slots) {
      if (!entry.text) {
        const pick = candidates[d] || `Varianta ${d + 1}`;
        used.add(pick.toLowerCase());
        entry.text = pick;
        entry.isDecoy = true;
        entry.authorId = null;
        entry.submittedAt = Number.MAX_SAFE_INTEGER;
        d++;
      }
    }
  }

  censorEntry(entryId) {
    const e = this.entries.get(entryId);
    if (!e) return false;
    e.censored = true;
    e.text = 'CENSORED';
    return true;
  }

  allWritten(connectedSet) {
    for (const [pid, slots] of this.assignments.entries()) {
      if (!connectedSet.has(pid)) continue;
      if (slots.some((s) => this.slots[s].text === null)) return false;
    }
    return true;
  }

  submitPrediction(playerId, entryId) {
    if (!this.entries.has(entryId)) {
      return { ok: false, code: 'INVALID_ENTRY', message: 'Unknown contender.' };
    }
    this.predictions.set(playerId, entryId);
    return { ok: true, entryId };
  }

  resolveSourceEntry(src) {
    if (src.type === 'slot') return this.slots[src.index];
    for (const round of this.rounds) {
      const m = round.find((x) => x.id === src.id);
      if (m && m.winnerEntryId) return this.entries.get(m.winnerEntryId);
    }
    return null;
  }

  getCurrentMatchup() {
    const r = this.rounds[this.currentRoundIndex];
    if (!r) return null;
    const m = r[this.currentMatchupIndex];
    if (!m) return null;
    if (!m.leftEntryId || !m.rightEntryId) {
      const le = this.resolveSourceEntry(m.leftSource);
      const re = this.resolveSourceEntry(m.rightSource);
      if (le) m.leftEntryId = le.id;
      if (re) m.rightEntryId = re.id;
    }
    return m;
  }

  playerCanVoteOnMatchup(playerId, matchup = this.getCurrentMatchup()) {
    if (!matchup) return { canVote: false, reason: 'NO_MATCHUP', isAudience: false };
    const le = this.entries.get(matchup.leftEntryId);
    const re = this.entries.get(matchup.rightEntryId);
    if ((le && le.authorId === playerId) || (re && re.authorId === playerId)) {
      return { canVote: false, reason: 'AUTHOR', isAudience: false };
    }
    const isFinalist = this.participants.includes(playerId);
    return { canVote: true, reason: null, isAudience: !isFinalist };
  }

  castVote(playerId, side, matchup = this.getCurrentMatchup()) {
    if (!matchup) return { ok: false, code: 'NO_MATCHUP', message: 'No active matchup.' };
    if (side !== 'left' && side !== 'right') {
      return { ok: false, code: 'INVALID_SIDE', message: 'Vote left or right.' };
    }
    const perm = this.playerCanVoteOnMatchup(playerId, matchup);
    if (!perm.canVote) {
      return { ok: false, code: 'AUTHOR_LOCKED', message: 'You cannot vote on your own matchup!' };
    }
    const prev = matchup.votes.get(playerId);
    if (prev && prev.side === side) {
      return { ok: true, side, isAudience: perm.isAudience, unchanged: true };
    }
    if (prev) {
      if (!matchup.voteChanges) matchup.voteChanges = new Map();
      const changes = matchup.voteChanges.get(playerId) || 0;
      if (changes >= 3) {
        return { ok: false, code: 'VOTE_LOCKED', message: 'Vote locked after 3 switches in this matchup.' };
      }
      matchup.voteChanges.set(playerId, changes + 1);
    }
    matchup.votes.set(playerId, { side, isAudience: perm.isAudience });
    return { ok: true, side, isAudience: perm.isAudience, unchanged: false };
  }

  allVoted(connectedSet) {
    const m = this.getCurrentMatchup();
    if (!m) return false;
    let eligible = 0;
    for (const pid of connectedSet) {
      const perm = this.playerCanVoteOnMatchup(pid, m);
      if (!perm.canVote) continue;
      eligible++;
      if (!m.votes.has(pid)) return false;
    }
    return eligible > 0;
  }

  addOvertimeTaps(playerId, side, count = 1, matchup = this.getCurrentMatchup()) {
    if (!matchup) return false;
    if (side !== 'left' && side !== 'right') return false;
    const perm = this.playerCanVoteOnMatchup(playerId, matchup);
    if (!perm.canVote) return false;
    matchup.overtimeTaps[side] += count;
    return true;
  }

  computeMatchupTally(matchup = this.getCurrentMatchup(), isOvertime = false) {
    if (!matchup) return null;
    if (isOvertime) {
      const l = matchup.overtimeTaps.left;
      const r = matchup.overtimeTaps.right;
      const tot = l + r;
      const leftPct = tot > 0 ? l / tot : 0.5;
      return {
        leftPlayerVotes: l,
        rightPlayerVotes: r,
        leftAudienceVotes: 0,
        rightAudienceVotes: 0,
        leftPct,
        rightPct: 1 - leftPct,
        tied: l === r,
        totalVotes: tot,
        isOvertime: true,
      };
    }

    let leftP = 0, rightP = 0, leftA = 0, rightA = 0;
    for (const v of matchup.votes.values()) {
      if (v.isAudience) {
        if (v.side === 'left') leftA++;
        else rightA++;
      } else {
        if (v.side === 'left') leftP++;
        else rightP++;
      }
    }

    const totP = leftP + rightP;
    const totA = leftA + rightA;
    let leftPct = 0.5;

    if (this.audienceWeight === 'classic') {
      const l = leftP + leftA;
      const r = rightP + rightA;
      const tot = l + r;
      leftPct = tot > 0 ? l / tot : 0.5;
    } else {
      const w = Math.max(0, Math.min(0.5, Number(this.audienceWeight) || 0.3));
      if (totP > 0 && totA > 0) {
        leftPct = (1 - w) * (leftP / totP) + w * (leftA / totA);
      } else if (totP > 0) {
        leftPct = leftP / totP;
      } else if (totA > 0) {
        leftPct = leftA / totA;
      } else {
        leftPct = 0.5;
      }
    }

    const rightPct = 1 - leftPct;
    const tied = totP + totA === 0 || Math.abs(leftPct - rightPct) < 1e-9;
    return {
      leftPlayerVotes: leftP,
      rightPlayerVotes: rightP,
      leftAudienceVotes: leftA,
      rightAudienceVotes: rightA,
      leftPct,
      rightPct,
      tied,
      totalVotes: totP + totA,
      isOvertime: false,
    };
  }

  resolveCurrentMatchup(isOvertime = false) {
    const m = this.getCurrentMatchup();
    if (!m) return null;
    const tally = this.computeMatchupTally(m, isOvertime);
    if (!isOvertime && tally.tied) {
      return { needsOvertime: true, tally };
    }

    let winnerSide;
    if (Math.abs(tally.leftPct - tally.rightPct) < 1e-9) {
      winnerSide = this.rng() < 0.5 ? 'left' : 'right';
    } else {
      winnerSide = tally.leftPct > tally.rightPct ? 'left' : 'right';
    }

    const winnerId = winnerSide === 'left' ? m.leftEntryId : m.rightEntryId;
    const loserId = winnerSide === 'left' ? m.rightEntryId : m.leftEntryId;
    const winnerEntry = this.entries.get(winnerId);
    const loserEntry = this.entries.get(loserId);

    const loserPct = winnerSide === 'left' ? tally.rightPct : tally.leftPct;
    const unanimous = tally.totalVotes > 0 && loserPct === 0;
    const underdog = Boolean(
      winnerEntry &&
      loserEntry &&
      winnerEntry.seedRank > loserEntry.seedRank
    );
    const finalistMargin = tally.leftPlayerVotes - tally.rightPlayerVotes;
    const audienceMargin = tally.leftAudienceVotes - tally.rightAudienceVotes;
    const crowdSwing = Boolean(
      !isOvertime &&
      tally.leftAudienceVotes + tally.rightAudienceVotes > 0 &&
      ((finalistMargin > 0 && winnerSide === 'right') ||
        (finalistMargin < 0 && winnerSide === 'left') ||
        (finalistMargin === 0 && audienceMargin !== 0))
    );

    const roundMult = this.bracketIndex + 1; // 1000, 2000, 3000
    let points = roundMult * 1000;
    if (underdog) points = Math.round(points * 1.5);
    if (unanimous) points += 1000;
    if (m.isFinal) points += roundMult * 1000;

    m.winnerEntryId = winnerId;
    m.winnerSide = winnerSide;
    m.wasOvertime = isOvertime;
    m.wasUnanimous = unanimous;
    m.wasUnderdog = underdog;
    if (winnerEntry) winnerEntry.priorWins++;

    const scoreDeltas = new Map();
    if (winnerEntry?.authorId) {
      scoreDeltas.set(winnerEntry.authorId, (scoreDeltas.get(winnerEntry.authorId) || 0) + points);
    }

    const predictionPayouts = new Map();
    if (m.isFinal) {
      this.championEntryId = winnerId;
      const betPrize = roundMult * 1000;
      for (const [pid, pickedEntryId] of this.predictions.entries()) {
        if (pickedEntryId === winnerId) {
          predictionPayouts.set(pid, betPrize);
          scoreDeltas.set(pid, (scoreDeltas.get(pid) || 0) + betPrize);
        }
      }
    }

    return {
      needsOvertime: false,
      tally,
      matchup: m,
      winnerEntry,
      loserEntry,
      winnerSide,
      pointsEarned: points,
      unanimous,
      underdog,
      crowdSwing,
      isBracketFinal: m.isFinal,
      scoreDeltas,
      predictionPayouts,
    };
  }

  advanceCursor() {
    const round = this.rounds[this.currentRoundIndex];
    if (!round) return { done: true, roundChanged: false };
    if (this.currentMatchupIndex + 1 < round.length) {
      this.currentMatchupIndex++;
      return { done: false, roundChanged: false };
    }
    if (this.currentRoundIndex + 1 < this.rounds.length) {
      this.currentRoundIndex++;
      this.currentMatchupIndex = 0;
      return { done: false, roundChanged: true };
    }
    return { done: true, roundChanged: false };
  }

  serializeTree() {
    const entriesObj = {};
    for (const [id, e] of this.entries.entries()) {
      entriesObj[id] = {
        id: e.id,
        slotIndex: e.slotIndex,
        authorId: e.authorId,
        isDecoy: e.isDecoy,
        text: e.text,
        censored: e.censored,
      };
    }
    return {
      bracketIndex: this.bracketIndex,
      bracketName: this.bracketName,
      twistMode: this.twistMode,
      slotCount: this.slotCount,
      basePrompt: this.basePrompt.prompt,
      hint: this.basePrompt.hint || null,
      activePrompt: this.getActivePromptForRound(),
      promptAudio: this.basePrompt.audio || null,
      predictionCount: this.predictions.size,
      entries: entriesObj,
      rounds: this.rounds.map((r) =>
        r.map((m) => ({
          id: m.id,
          roundIndex: m.roundIndex,
          roundName: m.roundName,
          isFinal: m.isFinal,
          conference: m.conference,
          leftEntryId: m.leftEntryId || (m.leftSource.type === 'slot' ? this.slots[m.leftSource.index]?.id : null),
          rightEntryId: m.rightEntryId || (m.rightSource.type === 'slot' ? this.slots[m.rightSource.index]?.id : null),
          winnerEntryId: m.winnerEntryId,
          winnerSide: m.winnerSide,
          wasOvertime: m.wasOvertime,
        }))
      ),
      currentRoundIndex: this.currentRoundIndex,
      currentMatchupIndex: this.currentMatchupIndex,
      championEntryId: this.championEntryId,
    };
  }
}
