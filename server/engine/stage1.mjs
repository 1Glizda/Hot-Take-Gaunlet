/**
 * Stage 1 Engine (> stage2Threshold players):
 * Partitions active players into sub-brackets of [2..6] players,
 * assigns distinct prompts, routes answers to a disjoint voting group (cyclic derangement),
 * resolves per-group winners + bonus awards, and determines Stage 2 transition.
 */

import { checkDuplicateOrClose, normalizeAnswer } from './similarity.mjs';

export function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Partition `playerIds` into K groups strictly within size bounds [2, 6] (for N >= 4).
 */
export function partitionGroups(playerIds, targetGroupSize = 5, rng = Math.random) {
  const list = shuffleInPlace([...playerIds], rng);
  const n = list.length;
  if (n === 0) return [];
  if (n <= 3) return [list];
  if (n <= 6 && targetGroupSize >= n) return [list];

  const desired = Math.max(2, Math.min(6, targetGroupSize));
  const minK = Math.ceil(n / 6);
  const maxK = Math.floor(n / 2);
  const k = Math.max(minK, Math.min(maxK, Math.round(n / desired)));

  const baseSize = Math.floor(n / k);
  const rem = n % k;
  const groups = [];
  let offset = 0;
  for (let i = 0; i < k; i++) {
    const sz = baseSize + (i < rem ? 1 : 0);
    groups.push(list.slice(offset, offset + sz));
    offset += sz;
  }
  return groups;
}

/**
 * Build cyclic derangement: group[i] votes on group[(i + 1) % M].
 * Only groups with >= 2 voteable entries participate in normal cross-voting;
 * 0- or 1-entry groups resolve by bye/auto-win without stalling voters.
 */
export function buildCrossVotingAssignments(groups) {
  const voteable = groups.filter((g) => g.entries.length >= 2);
  const groupToTarget = new Map();

  if (voteable.length >= 2) {
    // Pair active groups in a single cycle; if a group was non-voteable, route its players to voteable[i % V].
    for (let i = 0; i < voteable.length; i++) {
      groupToTarget.set(voteable[i].id, voteable[(i + 1) % voteable.length].id);
    }
    let idx = 0;
    for (const g of groups) {
      if (!groupToTarget.has(g.id)) {
        groupToTarget.set(g.id, voteable[idx % voteable.length].id);
        idx++;
      }
    }
  } else if (voteable.length === 1) {
    // Edge case (e.g. very small room testing Stage 1): everyone votes on the lone group,
    // with per-ballot self-answer filtering enforced at vote/ballot build time.
    for (const g of groups) {
      groupToTarget.set(g.id, voteable[0].id);
    }
  }

  return groupToTarget;
}

export class Stage1Wave {
  constructor({ waveNumber, activePlayerIds, audienceIds = [], promptsDeck, targetGroupSize = 5, rng = Math.random }) {
    this.waveNumber = waveNumber;
    this.rng = rng;
    this.targetGroupSize = targetGroupSize;
    this.groups = [];
    this.playerToGroupId = new Map();
    this.voterGroupToTargetGroup = new Map();
    this.audienceTargets = new Map(); // playerId -> groupId (Bonus Judges)
    this.votes = new Map(); // voterId -> { targetGroupId, entryId }
    this.phase = 'WRITING'; // 'WRITING' | 'VOTING' | 'RESULTS'

    const chunks = partitionGroups(activePlayerIds, targetGroupSize, rng);
    const wavePromptCount = chunks.length > 1 ? 2 : 1;
    const wavePrompts = Array.from({ length: wavePromptCount }, () => promptsDeck.draw());
    chunks.forEach((memberIds, idx) => {
      const prompt = wavePrompts[idx % wavePrompts.length];
      const groupId = `W${waveNumber}G${idx + 1}`;
      const group = {
        id: groupId,
        index: idx,
        prompt,
        memberIds: [...memberIds],
        entries: [], // { id, authorId, isDecoy, text, censored, submittedAt, votes }
        winnerIds: [],
      };
      this.groups.push(group);
      for (const pid of memberIds) {
        this.playerToGroupId.set(pid, groupId);
      }
    });

    // Assign audience/eliminated players as Bonus Judges round-robin
    audienceIds.forEach((pid, idx) => {
      if (this.groups.length > 0) {
        this.audienceTargets.set(pid, this.groups[idx % this.groups.length].id);
      }
    });

    // Optional mini-quiz for eliminated Bonus Judges during STAGE1_WRITING
    this.audienceGuesses = new Map(); // playerId -> { choice, correct }
    const quizPrompt = promptsDeck.draw();
    const rawOpts = Array.from(new Set([
      ...(quizPrompt?.hint ? [quizPrompt.hint] : []),
      ...(Array.isArray(quizPrompt?.decoys) ? quizPrompt.decoys : []),
    ])).slice(0, 4);
    this.audienceChallenge = quizPrompt?.hint && rawOpts.length >= 2
      ? {
          prompt: quizPrompt.prompt,
          answer: quizPrompt.hint,
          options: shuffleInPlace(rawOpts, rng),
        }
      : null;
  }

  submitAudienceGuess(playerId, choice) {
    if (this.phase !== 'WRITING' || !this.audienceChallenge) {
      return { ok: false, code: 'WRONG_PHASE', message: 'Mini-quiz is closed.' };
    }
    if (this.playerToGroupId.has(playerId)) {
      return { ok: false, code: 'NOT_AUDIENCE', message: 'Only Bonus Judges can play the mini-quiz.' };
    }
    if (this.audienceGuesses.has(playerId)) {
      return { ok: false, code: 'ALREADY_GUESSED', message: 'You already locked in your guess.' };
    }
    const clean = String(choice || '').trim();
    if (!this.audienceChallenge.options.includes(clean)) {
      return { ok: false, code: 'INVALID_CHOICE', message: 'Invalid option.' };
    }
    const correct = clean === this.audienceChallenge.answer;
    this.audienceGuesses.set(playerId, { choice: clean, correct });
    return { ok: true, correct, bonus: correct ? 250 : 0 };
  }

  getAudienceChallengeFor(playerId) {
    if (!this.audienceChallenge) return null;
    const prev = this.audienceGuesses.get(playerId) || null;
    return {
      prompt: this.audienceChallenge.prompt,
      options: this.audienceChallenge.options,
      picked: prev?.choice || null,
      correct: prev ? prev.correct : null,
      answer: prev ? this.audienceChallenge.answer : null,
    };
  }

  getGroupById(groupId) {
    return this.groups.find((g) => g.id === groupId) || null;
  }

  getGroupForPlayer(playerId) {
    const gid = this.playerToGroupId.get(playerId);
    return gid ? this.getGroupById(gid) : null;
  }

  submitAnswer(playerId, rawText) {
    if (this.phase !== 'WRITING') {
      return { ok: false, code: 'WRONG_PHASE', message: 'Writing phase is over.' };
    }
    const group = this.getGroupForPlayer(playerId);
    if (!group) {
      return { ok: false, code: 'NOT_IN_WAVE', message: 'You are observing this wave as a Bonus Judge.' };
    }
    if (group.entries.some((e) => e.authorId === playerId)) {
      return { ok: false, code: 'ALREADY_SUBMITTED', message: 'Answer already submitted.' };
    }

    const clean = normalizeAnswer(rawText).slice(0, 64);
    if (!clean) {
      return { ok: false, code: 'EMPTY', message: 'Please enter an answer.' };
    }
    const issue = checkDuplicateOrClose(
      clean,
      group.entries.map((e) => e.text)
    );
    if (issue === 'duplicate') {
      return { ok: false, code: 'DUPLICATE', message: 'Someone in your pod already wrote that exact answer!' };
    }
    if (issue === 'too_close') {
      return { ok: false, code: 'TOO_CLOSE', message: 'Too similar to an answer already in your pod — try another angle!' };
    }

    const entry = {
      id: `${group.id}_E${group.entries.length + 1}`,
      groupId: group.id,
      authorId: playerId,
      isDecoy: false,
      text: clean,
      censored: false,
      submittedAt: Date.now(),
      votes: 0,
    };
    group.entries.push(entry);
    return { ok: true, entry };
  }

  censorEntry(entryId) {
    for (const g of this.groups) {
      const e = g.entries.find((x) => x.id === entryId);
      if (e) {
        e.censored = true;
        e.text = 'CENSORED';
        return true;
      }
    }
    return false;
  }

  allWritten(connectedPlayerSet) {
    for (const g of this.groups) {
      for (const pid of g.memberIds) {
        if (!connectedPlayerSet.has(pid)) continue;
        if (!g.entries.some((e) => e.authorId === pid)) return false;
      }
    }
    return true;
  }

  beginVoting() {
    this.phase = 'VOTING';
    // Pad any group that ended up with exactly 1 real answer with 1 prompt decoy so voters have a choice (single real author still advances cleanly)
    for (const g of this.groups) {
      shuffleInPlace(g.entries, this.rng);
      if (g.entries.length === 1) {
        const decoys = g.prompt.decoys || [];
        const decoyText = decoys[0] || 'NO COMMENT';
        g.entries.push({
          id: `${g.id}_DECOY`,
          groupId: g.id,
          authorId: null,
          isDecoy: true,
          text: decoyText,
          censored: false,
          submittedAt: Number.MAX_SAFE_INTEGER,
          votes: 0,
        });
      }
    }
    this.voterGroupToTargetGroup = buildCrossVotingAssignments(this.groups);
    // Re-balance audience Bonus Judges onto voteable groups
    const voteable = this.groups.filter((g) => g.entries.length >= 2);
    if (voteable.length > 0) {
      let i = 0;
      for (const pid of this.audienceTargets.keys()) {
        this.audienceTargets.set(pid, voteable[i % voteable.length].id);
        i++;
      }
    }
  }

  getVotingBallotFor(playerId) {
    if (this.phase !== 'VOTING') return null;
    const ownGroupId = this.playerToGroupId.get(playerId);
    let targetGroupId = ownGroupId
      ? this.voterGroupToTargetGroup.get(ownGroupId)
      : this.audienceTargets.get(playerId);

    if (!targetGroupId) {
      const voteable = this.groups.filter((g) => g.entries.length >= 2);
      if (voteable.length > 0) {
        targetGroupId = voteable[this.audienceTargets.size % voteable.length].id;
        if (!ownGroupId) this.audienceTargets.set(playerId, targetGroupId);
      }
    }
    const targetGroup = targetGroupId ? this.getGroupById(targetGroupId) : null;
    if (!targetGroup) return null;

    // Invariant: NEVER present a player's own answer on their ballot (even in M=1 edge case)
    const options = targetGroup.entries
      .filter((e) => e.authorId !== playerId)
      .map((e) => ({ id: e.id, text: e.text }));

    if (options.length === 0) return null;
    const current = this.votes.get(playerId);
    return {
      groupId: targetGroup.id,
      prompt: targetGroup.prompt.prompt,
      options,
      votedEntryId: current && current.targetGroupId === targetGroup.id ? current.entryId : null,
      isBonusJudge: !ownGroupId,
    };
  }

  castVote(playerId, entryId) {
    if (this.phase !== 'VOTING') {
      return { ok: false, code: 'WRONG_PHASE', message: 'Voting is not active.' };
    }
    const ballot = this.getVotingBallotFor(playerId);
    if (!ballot) {
      return { ok: false, code: 'NO_BALLOT', message: 'No ballot assigned.' };
    }
    if (!ballot.options.some((o) => o.id === entryId)) {
      return { ok: false, code: 'INVALID_OPTION', message: 'Invalid choice (cannot vote on own answer).' };
    }
    this.votes.set(playerId, { targetGroupId: ballot.groupId, entryId });
    return { ok: true, targetGroupId: ballot.groupId, entryId };
  }

  allVoted(connectedSet) {
    let eligible = 0;
    for (const pid of connectedSet) {
      const b = this.getVotingBallotFor(pid);
      if (b && b.options.length > 0) {
        eligible++;
        if (!this.votes.has(pid)) return false;
      }
    }
    return eligible > 0;
  }

  resolve({ stage2Target = 16, stage2Threshold = 32, playerScores = new Map() } = {}) {
    this.phase = 'RESULTS';
    // Tally votes per entry
    for (const g of this.groups) {
      for (const e of g.entries) e.votes = 0;
    }
    for (const { targetGroupId, entryId } of this.votes.values()) {
      const g = this.getGroupById(targetGroupId);
      const e = g?.entries.find((x) => x.id === entryId);
      if (e) e.votes++;
    }

    const totalGroups = this.groups.length;
    // Decide winners per group: advance 2 per group if that keeps total <= stage2Target (or <= stage2Threshold on small rooms)
    let winnersPerGroup = 1;
    if (totalGroups * 2 <= stage2Target) {
      winnersPerGroup = 2;
    }

    const survivors = [];
    const eliminated = [];
    const scoreDeltas = new Map();
    const spotlight = [];

    for (const g of this.groups) {
      const realEntries = g.entries.filter((e) => !e.isDecoy);
      realEntries.sort((a, b) => {
        if (b.votes !== a.votes) return b.votes - a.votes;
        return a.submittedAt - b.submittedAt;
      });
      const totalGroupVotes = g.entries.reduce((s, e) => s + e.votes, 0);

      const take = Math.min(winnersPerGroup, realEntries.length);
      for (let i = 0; i < realEntries.length; i++) {
        const entry = realEntries[i];
        let pts = entry.votes * 500;
        if (i < take) {
          g.winnerIds.push(entry.authorId);
          survivors.push(entry.authorId);
          pts += 1500;
          if (totalGroupVotes > 0 && entry.votes === totalGroupVotes) {
            pts += 500; // unanimous group bonus
          }
          if (i === 0) {
            spotlight.push({
              groupId: g.id,
              prompt: g.prompt.prompt,
              hint: g.prompt.hint || null,
              winningText: entry.text,
              authorId: entry.authorId,
              votes: entry.votes,
              totalVotes: totalGroupVotes,
            });
          }
        } else {
          eliminated.push({
            playerId: entry.authorId,
            points: (playerScores.get(entry.authorId) || 0) + pts,
            votes: entry.votes,
            text: entry.text,
          });
        }
        scoreDeltas.set(entry.authorId, (scoreDeltas.get(entry.authorId) || 0) + pts);
      }

      // Members who did not submit at all are eliminated
      for (const pid of g.memberIds) {
        if (!realEntries.some((e) => e.authorId === pid)) {
          eliminated.push({
            playerId: pid,
            points: playerScores.get(pid) || 0,
            votes: 0,
            text: null,
          });
        }
      }
    }

    spotlight.sort((a, b) => b.votes - a.votes);
    eliminated.sort((a, b) => b.points - a.points || b.votes - a.votes);

    return {
      survivors,
      eliminated,
      scoreDeltas,
      spotlight: spotlight.slice(0, 6),
      totalGroups,
      stage2Ready: survivors.length <= stage2Threshold,
    };
  }

  getOverview() {
    const voteCounts = new Map();
    for (const v of this.votes.values()) {
      voteCounts.set(v.targetGroupId, (voteCounts.get(v.targetGroupId) || 0) + 1);
    }
    return this.groups.map((g) => {
      let realCount = 0;
      for (let i = 0; i < g.entries.length; i++) {
        if (!g.entries[i].isDecoy) realCount++;
      }
      return {
        id: g.id,
        index: g.index,
        memberCount: g.memberIds.length,
        submittedCount: realCount,
        voteCount: voteCounts.get(g.id) || 0,
        prompt: g.prompt.prompt,
      };
    });
  }
}
