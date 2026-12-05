/**
 * Top-level Two-Stage Tournament State Machine:
 * - Room & Player management with reconnect session tokens + host/VIP
 * - Stage 1 (> stage2Threshold): 2..6 player sub-brackets with cross-bracket cyclic voting
 * - Stage 2 (<= stage2Threshold): Classical Bracketeering (Normal / Blind / Triple Blind)
 * - Atomic state checkpoint serialization & resume
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import { Stage1Wave, shuffleInPlace } from './stage1.mjs';
import { Stage2Bracket } from './stage2.mjs';
import { sanitizeText } from './similarity.mjs';
import { newReactionBudget, takeReaction } from './reaction-limit.mjs';
import { HINT_TIERS, HINT_DEBT_FLOOR, hintUpgradeCost, canAffordHint, maskHint } from './hints.mjs';

const MAX_PLAYERS = 150;

function isValidImageBuffer(mime, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

export const PHASES = {
  LOBBY: 'LOBBY',
  STAGE1_INTRO: 'STAGE1_INTRO',
  STAGE1_WRITING: 'STAGE1_WRITING',
  STAGE1_VOTING: 'STAGE1_VOTING',
  STAGE1_RESULTS: 'STAGE1_RESULTS',
  STAGE2_TRANSITION: 'STAGE2_TRANSITION',
  STAGE2_WRITING: 'STAGE2_WRITING',
  STAGE2_PREDICT: 'STAGE2_PREDICT',
  STAGE2_TWIST_REVEAL: 'STAGE2_TWIST_REVEAL',
  STAGE2_MATCHUP_INTRO: 'STAGE2_MATCHUP_INTRO',
  STAGE2_MATCHUP_VOTE: 'STAGE2_MATCHUP_VOTE',
  STAGE2_OVERTIME: 'STAGE2_OVERTIME',
  STAGE2_MATCHUP_RESULT: 'STAGE2_MATCHUP_RESULT',
  STAGE2_SCOREBOARD: 'STAGE2_SCOREBOARD',
  END_GAME: 'END_GAME',
};

export class PromptsDeck {
  constructor(prompts, { allowExplicit = false, rng = Math.random } = {}) {
    this.allPrompts = prompts;
    this.allowExplicit = allowExplicit;
    this.rng = rng;
    this.usedIds = new Set();
  }

  setAllowExplicit(v) {
    this.allowExplicit = Boolean(v);
  }

  _pool(minTwists = 0) {
    const filtered = this.allPrompts.filter((p) => {
      if (!this.allowExplicit && p.x) return false;
      if ((p.twists?.length || 0) < minTwists) return false;
      return !this.usedIds.has(p.id);
    });
    if (filtered.length > 0) return filtered;
    // Reset only unused ids if exhausted
    this.usedIds.clear();
    return this.allPrompts.filter((p) => (this.allowExplicit || !p.x) && (p.twists?.length || 0) >= minTwists);
  }

  draw() {
    return this.drawWithTwists(0);
  }

  drawWithTwists(minTwists = 0) {
    const pool = this._pool(minTwists);
    if (pool.length === 0) {
      return {
        id: 0,
        category: 'CLASSIC',
        prompt: 'The worst thing to yell at a wedding',
        twists: ['...if said by the officiant', '...in a submarine'],
        decoys: ['Oops!', 'I object!', 'Wrong church!'],
        audio: {},
      };
    }
    const pick = pool[Math.floor(this.rng() * pool.length)];
    this.usedIds.add(pick.id);
    return pick;
  }
}

export class TournamentEngine {
  constructor({ prompts, roomCode, settings = {}, onEmit, onPhaseChange, rng = Math.random }) {
    this.roomCode = roomCode;
    this.rng = rng;
    this.onEmit = onEmit || (() => {});
    this.onPhaseChange = onPhaseChange || (() => {});

    this.settings = {
      familyFriendly: true,
      language: 'ro',
      sfxOnly: true,
      targetGroupSize: 5,
      stage2Threshold: 32,
      stage2Target: 16,
      stage2Brackets: 3,
      audienceWeight: 0.3,
      timers: {
        s1IntroMs: 4000,
        s1WriteMs: 45000,
        s1VoteMs: 25000,
        s1ResultsMs: 8000,
        s2TransitionMs: 6000,
        s2WriteMs: 55000,
        s2PredictMs: 20000,
        s2TwistMs: 4500,
        s2MatchIntroMs: 2000,
        s2MatchVoteMs: 15000,
        s2OvertimeMs: 10000,
        s2MatchResultMs: 4000,
        s2ScoreboardMs: 8000,
      },
      ...settings,
    };
    if (settings.timers) {
      this.settings.timers = { ...this.settings.timers, ...settings.timers };
    }

    this.promptsDeck = new PromptsDeck(prompts, {
      allowExplicit: !this.settings.familyFriendly,
      rng,
    });

    this.players = new Map(); // playerId -> { id, token, name, avatarIndex, score, role: 'PLAYER'|'FINALIST'|'AUDIENCE', isVip, connected, joinedAt, wins }
    this.tokenToPlayerId = new Map();
    this.vipPlayerId = null;
    this._nextPlayerSeq = 0;

    this.phase = PHASES.LOBBY;
    this.lobbyLocked = Boolean(this.settings.lobbyLocked || false);
    this.paused = false;
    this.phaseEndsAt = 0;
    this.remainingOnPauseMs = 0;

    this.stage1WaveNum = 0;
    this.stage1Wave = null;
    this.stage1LastResult = null;
    this.activePoolIds = []; // surviving active players heading into next wave / Stage 2
    this.wildcardIds = [];

    this.stage2BracketIndex = 0;
    this.stage2Bracket = null;
    this.lastMatchupResult = null;
    this.lockInActive = false;
    this.stage2AudienceChallenge = null;
    this.stage2AudienceGuesses = new Map();
    this.stage2Hype = { fire: 0, zap: 0, laugh: 0, clap: 0, wow: 0, boo: 0, total: 0 };
    this.unlockedHints = new Map();
    this.reactionBudgets = new Map(); // playerId -> reaction budget (kept across games on purpose)
    this.endStats = null;

    this._timer = null;
    this._tickInterval = null;
    this._overtimeTickInterval = null;
    this._leaderboardDirty = true;
    this._cachedLeaderboard = [];
    this._checkpointInFlight = false;
    this._checkpointPendingPath = null;
  }

  destroy() {
    if (this._timer) clearTimeout(this._timer);
    if (this._tickInterval) clearInterval(this._tickInterval);
    if (this._overtimeTickInterval) clearInterval(this._overtimeTickInterval);
    this._timer = null;
    this._tickInterval = null;
    this._overtimeTickInterval = null;
    this._leaderboardDirty = true;
    this._cachedLeaderboard = [];
    this._checkpointInFlight = false;
    this._checkpointPendingPath = null;
  }

  joinOrRejoin({ name, token, requestedId }) {
    // Attempt reconnect via session token
    if (token && this.tokenToPlayerId.has(token)) {
      const pid = this.tokenToPlayerId.get(token);
      const p = this.players.get(pid);
      if (p) {
        p.connected = true;
        p.disconnectedAt = null;
        p.lastActiveAt = Date.now();
        p.missedActions = 0;
        p.afk = false;
        this._leaderboardDirty = true;
        return { ok: true, player: p, rejoined: true };
      }
    }

    const cleanName = sanitizeText(name).slice(0, 14).toUpperCase();
    if (!cleanName) {
      return { ok: false, code: 'INVALID_NAME', message: 'Enter a name (1–14 chars).' };
    }

    if (this.lobbyLocked) {
      return { ok: false, code: 'LOBBY_LOCKED', message: 'Lobby is locked by the host.' };
    }

    if (this.players.size >= MAX_PLAYERS) {
      return { ok: false, code: 'ROOM_FULL', message: `Room is full (${MAX_PLAYERS} players max).` };
    }

    // Check duplicate active name (unless exact same player token above)
    for (const p of this.players.values()) {
      if (p.name === cleanName && p.connected) {
        return { ok: false, code: 'NAME_TAKEN', message: `Name "${cleanName}" is already in the room.` };
      }
    }

    const seq = ++this._nextPlayerSeq;
    const pid = requestedId || `P${seq}`;
    const newToken = `tok_${pid}_${crypto.randomBytes(12).toString('hex')}`;

    const lateJoin = this.phase !== PHASES.LOBBY;
    const role = lateJoin ? 'AUDIENCE' : 'PLAYER';
    const player = {
      id: pid,
      token: newToken,
      name: cleanName,
      avatarIndex: (seq - 1) % 16,
      customAvatar: null, // { mime: 'image/jpeg'|'image/webp', buf: Buffer }
      avatarVersion: 0,
      score: 0,
      role,
      isVip: false, // the host picks the VIP from /host
      connected: true,
      joinedAt: Date.now(),
      lastActiveAt: Date.now(),
      disconnectedAt: null,
      missedActions: 0,
      afk: false,
      wins: 0,
    };

    this.players.set(pid, player);
    this.tokenToPlayerId.set(newToken, pid);
    this._leaderboardDirty = true;
    return { ok: true, player, rejoined: false };
  }

  setLobbyLocked(locked) {
    this.lobbyLocked = Boolean(locked);
    return this.lobbyLocked;
  }

  markPlayerActive(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.lastActiveAt = Date.now();
    if (p.missedActions > 0 || p.afk) {
      p.missedActions = 0;
      p.afk = false;
      this._leaderboardDirty = true;
    }
  }

  _recordMissedPlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p || !p.connected || p.isBot) return;
    p.missedActions = (p.missedActions || 0) + 1;
    p.afk = p.missedActions >= 2;
    this._leaderboardDirty = true;
  }

  markDisconnected(playerId) {
    const p = this.players.get(playerId);
    if (p) {
      p.connected = false;
      p.disconnectedAt = Date.now();
      this._leaderboardDirty = true;
      // Do not let a suddenly disconnected phone stall early-finish
      const activeSet = this.getActiveParticipationSet();
      if (this.phase === PHASES.STAGE1_WRITING && this.stage1Wave?.allWritten(activeSet)) {
        this.skipPhase();
      } else if (this.phase === PHASES.STAGE1_VOTING && this.stage1Wave?.allVoted(activeSet)) {
        this.skipPhase();
      } else if (this.phase === PHASES.STAGE2_WRITING && this.stage2Bracket?.allWritten(activeSet)) {
        this.skipPhase();
      } else if (this.phase === PHASES.STAGE2_MATCHUP_VOTE && !this.lockInActive && this.stage2Bracket?.allVoted(activeSet)) {
        this._triggerMatchupLockIn();
      }
    }
  }

  _triggerMatchupLockIn() {
    if (this.lockInActive || this.phase !== PHASES.STAGE2_MATCHUP_VOTE) return;
    this.lockInActive = true;
    const remainingMs = Math.max(0, this.phaseEndsAt - Date.now());
    const lockDelayMs = Math.min(remainingMs, 3000, this.settings.timers.s2MatchVoteMs);
    this._scheduleNext(lockDelayMs, () => this._finishMatchupVote());
    this.onEmit('TIMER_SYNC', { phaseEndsAt: this.phaseEndsAt, phaseDurationMs: this.phaseDurationMs, paused: this.paused, lockIn: true });
  }

  updatePlayerAvatar(playerId, { avatarIndex, selfieDataUrl, clearSelfie } = {}) {
    if (this.phase !== PHASES.LOBBY) {
      return { ok: false, code: 'LOCKED_AFTER_START', message: 'Avatar can only be changed in the lobby.' };
    }
    const p = this.players.get(playerId);
    if (!p) return { ok: false, code: 'NOT_FOUND', message: 'Player not found.' };

    if (typeof selfieDataUrl === 'string' && selfieDataUrl.length > 0) {
      const m = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(selfieDataUrl);
      if (!m) {
        return { ok: false, code: 'INVALID_AVATAR', message: 'Selfie must be a compressed JPEG or WebP image.' };
      }
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length < 100 || buf.length > 25 * 1024) {
        return { ok: false, code: 'AVATAR_TOO_LARGE', message: 'Selfie image must be under 25 KB.' };
      }
      if (!isValidImageBuffer(m[1], buf)) {
        return { ok: false, code: 'INVALID_AVATAR', message: 'Selfie file signature is invalid.' };
      }
      p.customAvatar = { mime: m[1], buf };
      p.avatarVersion = (p.avatarVersion || 0) + 1;
      this._leaderboardDirty = true;
      return { ok: true, player: p };
    }

    if (avatarIndex !== undefined) {
      const idx = Number(avatarIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx > 15) {
        return { ok: false, code: 'INVALID_AVATAR', message: 'Character index must be 0..15.' };
      }
      p.avatarIndex = idx;
      if (clearSelfie !== false) p.customAvatar = null;
      p.avatarVersion = (p.avatarVersion || 0) + 1;
      this._leaderboardDirty = true;
      return { ok: true, player: p };
    }

    if (clearSelfie) {
      p.customAvatar = null;
      p.avatarVersion = (p.avatarVersion || 0) + 1;
      this._leaderboardDirty = true;
      return { ok: true, player: p };
    }

    return { ok: false, code: 'INVALID_AVATAR', message: 'No avatar change provided.' };
  }

  getPlayerAvatarAsset(playerId) {
    const p = this.players.get(playerId);
    return p?.customAvatar || null;
  }

  getConnectedSet() {
    const set = new Set();
    for (const p of this.players.values()) {
      if (p.connected) set.add(p.id);
    }
    return set;
  }

  getActiveParticipationSet() {
    const active = new Set();
    const connected = new Set();
    for (const p of this.players.values()) {
      if (p.connected) {
        connected.add(p.id);
        if (!p.afk) active.add(p.id);
      }
    }
    return active.size > 0 ? active : connected;
  }

  startGame() {
    if (this.phase !== PHASES.LOBBY) return { ok: false, message: 'Game already started.' };
    const connectedPlayers = Array.from(this.players.values()).filter((p) => p.connected);
    if (connectedPlayers.length < 3) {
      return { ok: false, message: 'Need at least 3 players to start.' };
    }

    this.stage2BracketIndex = 0;
    for (const p of this.players.values()) {
      p.score = 0;
      p.wins = 0;
    }
    this._beginBracketQualifierOrFinals();
    return { ok: true };
  }

  _beginBracketQualifierOrFinals() {
    const connectedPlayers = Array.from(this.players.values()).filter((p) => p.connected);
    const poolPlayers = connectedPlayers.length >= 3 ? connectedPlayers : Array.from(this.players.values());
    this.activePoolIds = poolPlayers.map((p) => p.id);
    this.wildcardIds = [];
    this.stage1LastResult = null;
    for (const p of this.players.values()) {
      p.role = p.connected ? 'PLAYER' : 'AUDIENCE';
    }

    if (this.activePoolIds.length > this.settings.stage2Threshold) {
      this._beginStage1Wave();
    } else {
      this._beginStage2Transition();
    }
  }

  _scheduleNext(ms, fn) {
    if (this._timer) clearTimeout(this._timer);
    if (this._tickInterval) clearInterval(this._tickInterval);
    if (this._overtimeTickInterval) clearInterval(this._overtimeTickInterval);
    this._timer = null;
    this._tickInterval = null;
    this._overtimeTickInterval = null;

    if (ms <= 0) {
      this.phaseEndsAt = 0;
      this.phaseDurationMs = 0;
      return;
    }
    this.phaseEndsAt = Date.now() + ms;
    this.phaseDurationMs = ms; // lets screens draw how much of the phase is left
    this._nextAction = fn;
    if (!this.paused) {
      this._timer = setTimeout(() => {
        this._timer = null;
        fn();
      }, ms);
    } else {
      this.remainingOnPauseMs = ms;
    }
  }

  setPaused(pause) {
    if (this.paused === pause) return;
    this.paused = pause;
    if (pause) {
      if (this._timer) clearTimeout(this._timer);
      this._timer = null;
      this.remainingOnPauseMs = Math.max(0, this.phaseEndsAt - Date.now());
    } else if (this._nextAction && this.remainingOnPauseMs > 0) {
      this.phaseEndsAt = Date.now() + this.remainingOnPauseMs;
      const fn = this._nextAction;
      this._timer = setTimeout(() => {
        this._timer = null;
        fn();
      }, this.remainingOnPauseMs);
    }
    this.onEmit('PAUSE_STATE', { paused: this.paused, phaseEndsAt: this.phaseEndsAt });
  }

  skipPhase() {
    if (this._nextAction) {
      const fn = this._nextAction;
      if (this._timer) clearTimeout(this._timer);
      this._timer = null;
      fn();
      return true;
    }
    return false;
  }

  extendTimer(seconds = 10) {
    if (!this._nextAction) return false;
    const addMs = seconds * 1000;
    if (this.paused) {
      this.remainingOnPauseMs += addMs;
    } else {
      const rem = Math.max(500, this.phaseEndsAt - Date.now()) + addMs;
      this._scheduleNext(rem, this._nextAction);
    }
    this.onEmit('TIMER_SYNC', { phase: this.phase, phaseEndsAt: this.phaseEndsAt, phaseDurationMs: this.phaseDurationMs });
    return true;
  }

  _beginStage1Wave() {
    this.stage1WaveNum++;
    const activeSet = new Set(this.activePoolIds);
    const audienceIds = Array.from(this.players.values())
      .filter((p) => !activeSet.has(p.id) && p.connected)
      .map((p) => p.id);

    this.stage1Wave = new Stage1Wave({
      waveNumber: this.stage1WaveNum,
      activePlayerIds: this.activePoolIds,
      audienceIds,
      promptsDeck: this.promptsDeck,
      targetGroupSize: this.settings.targetGroupSize,
      rng: this.rng,
    });

    this.phase = PHASES.STAGE1_INTRO;
    this._scheduleNext(this.settings.timers.s1IntroMs, () => this._beginStage1Writing());
    this.onPhaseChange(this.phase);
  }

  _beginStage1Writing() {
    this.phase = PHASES.STAGE1_WRITING;
    this._scheduleNext(this.settings.timers.s1WriteMs, () => this._beginStage1Voting());
    this.onPhaseChange(this.phase);
  }

  _beginStage1Voting() {
    this.stage1Wave.beginVoting();
    this.phase = PHASES.STAGE1_VOTING;
    this._scheduleNext(this.settings.timers.s1VoteMs, () => this._beginStage1Results());
    this.onPhaseChange(this.phase);
  }

  _beginStage1Results() {
    const scoreMap = new Map(Array.from(this.players.values()).map((p) => [p.id, p.score]));
    const res = this.stage1Wave.resolve({
      stage2Target: this.settings.stage2Target,
      stage2Threshold: this.settings.stage2Threshold,
      playerScores: scoreMap,
    });
    for (const [pid, delta] of res.scoreDeltas.entries()) {
      const p = this.players.get(pid);
      if (p) p.score += delta;
    }
    this._leaderboardDirty = true;
    const survSet = new Set(res.survivors);
    for (const p of this.players.values()) {
      if (survSet.has(p.id)) {
        p.role = 'PLAYER';
      } else {
        p.role = 'AUDIENCE';
      }
    }
    this.activePoolIds = res.survivors;
    this.wildcardIds = res.eliminated.map((e) => e.playerId);
    this.stage1LastResult = res;
    this.phase = PHASES.STAGE1_RESULTS;

    this._scheduleNext(this.settings.timers.s1ResultsMs, () => {
      if (this.activePoolIds.length > this.settings.stage2Threshold) {
        this._beginStage1Wave();
      } else {
        this._beginStage2Transition();
      }
    });
    this.onPhaseChange(this.phase);
  }

  _beginStage2Transition() {
    // Cap or keep <= stage2Threshold (preserve stage2BracketIndex across brackets 1..3)
    const activeSet = new Set(this.activePoolIds);
    for (const p of this.players.values()) {
      p.role = activeSet.has(p.id) ? 'FINALIST' : 'AUDIENCE';
    }
    this.phase = PHASES.STAGE2_TRANSITION;
    this._scheduleNext(this.settings.timers.s2TransitionMs, () => this._startStage2Bracket());
    this.onPhaseChange(this.phase);
  }

  _startStage2Bracket() {
    const names = ['BRACKET 1', 'BLIND BRACKET', 'TRIPLE BLIND'];
    this.stage2Bracket = new Stage2Bracket({
      bracketIndex: this.stage2BracketIndex,
      bracketName: names[this.stage2BracketIndex] || `BRACKET ${this.stage2BracketIndex + 1}`,
      totalBrackets: this.settings.stage2Brackets,
      finalistIds: this.activePoolIds,
      wildcardIds: this.wildcardIds,
      promptsDeck: this.promptsDeck,
      audienceWeight: this.settings.audienceWeight,
      rng: this.rng,
    });
    // Prepare interactive Audience VIP mini-quiz & crowd hype for STAGE2_WRITING (prevents 55s idle wait)
    this.stage2AudienceGuesses = new Map();
    this.stage2Hype = { fire: 0, zap: 0, laugh: 0, clap: 0, wow: 0, boo: 0, total: 0 };
    const quizPrompt = this.promptsDeck.draw();
    const rawOpts = Array.from(new Set([
      ...(quizPrompt?.hint ? [quizPrompt.hint] : []),
      ...(Array.isArray(quizPrompt?.decoys) ? quizPrompt.decoys : []),
    ])).slice(0, 4);
    this.stage2AudienceChallenge = quizPrompt?.hint && rawOpts.length >= 2
      ? {
          prompt: quizPrompt.prompt,
          answer: quizPrompt.hint,
          options: shuffleInPlace(rawOpts, this.rng),
        }
      : null;

    // Ensure wildcard slots promoted in Stage 2 count cleanly as finalists if used, or stay Decoy-less
    this.phase = PHASES.STAGE2_WRITING;
    this._scheduleNext(this.settings.timers.s2WriteMs, () => {
      if (this.stage2Bracket) {
        for (const [pid, slots] of this.stage2Bracket.assignments.entries()) {
          const missed = slots.some((idx) => this.stage2Bracket.slots[idx]?.text === null);
          if (missed) this._recordMissedPlayer(pid);
        }
      }
      if (this.stage2BracketIndex === 0) {
        this._beginStage2Predict();
      } else {
        this.stage2Bracket.fillMissingWithDecoys();
        this._beginStage2NextRound();
      }
    });
    this.onPhaseChange(this.phase);
  }

  _beginStage2Predict() {
    this.stage2Bracket.fillMissingWithDecoys();
    this.phase = PHASES.STAGE2_PREDICT;
    this._scheduleNext(this.settings.timers.s2PredictMs, () => this._beginStage2NextRound());
    this.onPhaseChange(this.phase);
  }

  _beginStage2NextRound() {
    if (this.stage2Bracket.twistMode !== 'NORMAL') {
      const twistInfo = this.stage2Bracket.getActivePromptForRound();
      this.stage2Bracket.currentPromptText = twistInfo.text;
      this.phase = PHASES.STAGE2_TWIST_REVEAL;
      this._scheduleNext(this.settings.timers.s2TwistMs, () => this._beginMatchupIntro());
      this.onPhaseChange(this.phase);
    } else {
      this._beginMatchupIntro();
    }
  }

  _beginMatchupIntro() {
    this.lastMatchupResult = null;
    this.stage2Bracket.getCurrentMatchup();
    this.phase = PHASES.STAGE2_MATCHUP_INTRO;
    this._scheduleNext(this.settings.timers.s2MatchIntroMs, () => this._beginMatchupVote());
    this.onPhaseChange(this.phase);
  }

  _beginMatchupVote() {
    this.lockInActive = false;
    this.phase = PHASES.STAGE2_MATCHUP_VOTE;
    const m = this.stage2Bracket?.getCurrentMatchup();
    let voteMs = this.settings.timers.s2MatchVoteMs;
    if (voteMs === 15000 && m) {
      if (m.roundName === 'ROUND OF 16') voteMs = 11000;
      else if (m.roundName === 'QUARTERFINALS') voteMs = 13000;
    }
    this._scheduleNext(voteMs, () => this._finishMatchupVote());
    this._tickInterval = setInterval(() => {
      const t = this.stage2Bracket.computeMatchupTally(undefined, false);
      if (t) this.onEmit('VOTE_LIVE_TICK', t);
    }, 100);
    this.onPhaseChange(this.phase);
  }

  _finishMatchupVote() {
    const m = this.stage2Bracket?.getCurrentMatchup();
    if (m) {
      for (const p of this.players.values()) {
        if (!p.connected || p.isBot) continue;
        const perm = this.stage2Bracket.playerCanVoteOnMatchup(p.id, m);
        if (perm.canVote && !m.votes.has(p.id)) {
          this._recordMissedPlayer(p.id);
        }
      }
    }
    const res = this.stage2Bracket.resolveCurrentMatchup(false);
    if (!res) return;
    if (res.needsOvertime) {
      this._beginOvertime();
      return;
    }
    this._applyMatchupResult(res);
  }

  _beginOvertime() {
    this.lockInActive = false;
    this.phase = PHASES.STAGE2_OVERTIME;
    this._scheduleNext(this.settings.timers.s2OvertimeMs, () => {
      const res = this.stage2Bracket.resolveCurrentMatchup(true);
      this._applyMatchupResult(res);
    });
    this._overtimeTickInterval = setInterval(() => {
      const t = this.stage2Bracket.computeMatchupTally(undefined, true);
      if (t) this.onEmit('VOTE_LIVE_TICK', t);
    }, 100);
    this.onPhaseChange(this.phase);
  }

  _applyMatchupResult(res) {
    this.lockInActive = false;
    for (const [pid, pts] of res.scoreDeltas.entries()) {
      const p = this.players.get(pid);
      if (p) {
        p.score += pts;
        if (res.winnerEntry?.authorId === pid) p.wins++;
      }
    }
    this._leaderboardDirty = true;
    this.lastMatchupResult = res;
    this.phase = PHASES.STAGE2_MATCHUP_RESULT;
    this._scheduleNext(this.settings.timers.s2MatchResultMs, () => {
      const cursor = this.stage2Bracket.advanceCursor();
      if (cursor.done) {
        this._beginScoreboard();
      } else if (cursor.roundChanged) {
        this._beginStage2NextRound();
      } else {
        this._beginMatchupIntro();
      }
    });
    this.onPhaseChange(this.phase);
  }

  _beginScoreboard() {
    this.phase = PHASES.STAGE2_SCOREBOARD;
    this._scheduleNext(this.settings.timers.s2ScoreboardMs, () => {
      if (this.stage2BracketIndex + 1 < this.settings.stage2Brackets) {
        this.stage2BracketIndex++;
        this._beginBracketQualifierOrFinals();
      } else {
        this._beginEndGame();
      }
    });
    this.onPhaseChange(this.phase);
  }

  _beginEndGame() {
    this.phase = PHASES.END_GAME;
    this._leaderboardDirty = true;
    const ranked = this.getLeaderboard(20);
    const champEntry = this.stage2Bracket?.championEntryId
      ? this.stage2Bracket.entries.get(this.stage2Bracket.championEntryId)
      : null;
    this.endStats = {
      podium: ranked.slice(0, 3),
      leaderboard: ranked,
      totalPlayers: this.players.size,
      championAnswer: champEntry?.text || this.lastMatchupResult?.winnerEntry?.text || null,
      championPrompt: this.stage2Bracket?.currentPromptText || this.stage2Bracket?.basePrompt?.prompt || null,
    };
    this._scheduleNext(0, null);
    this.onPhaseChange(this.phase);
  }

  // ---- Player Input Handlers ----
  handleSubmitAnswer(playerId, text) {
    if (this.phase === PHASES.STAGE1_WRITING && this.stage1Wave) {
      const res = this.stage1Wave.submitAnswer(playerId, text);
      if (res.ok) {
        this.markPlayerActive(playerId);
        if (this.stage1Wave.allWritten(this.getActiveParticipationSet())) {
          this.skipPhase();
        }
      }
      return res;
    }
    if (this.phase === PHASES.STAGE2_WRITING && this.stage2Bracket) {
      const res = this.stage2Bracket.submitAnswer(playerId, text);
      if (res.ok) {
        this.markPlayerActive(playerId);
        if (this.stage2Bracket.allWritten(this.getActiveParticipationSet())) {
          this.skipPhase();
        }
      }
      return res;
    }
    return { ok: false, code: 'WRONG_PHASE', message: 'Not accepting answers right now.' };
  }

  handleCastVote(playerId, payload) {
    if (this.phase === PHASES.STAGE1_VOTING && this.stage1Wave) {
      const res = this.stage1Wave.castVote(playerId, payload.entryId);
      if (res.ok) {
        this.markPlayerActive(playerId);
        if (this.stage1Wave.allVoted(this.getActiveParticipationSet())) {
          this.skipPhase();
        }
      }
      return res;
    }
    if (this.phase === PHASES.STAGE2_MATCHUP_VOTE && this.stage2Bracket) {
      const res = this.stage2Bracket.castVote(playerId, payload.side);
      if (res.ok) {
        this.markPlayerActive(playerId);
        if (!res.unchanged && !this.lockInActive && this.stage2Bracket.allVoted(this.getActiveParticipationSet())) {
          this._triggerMatchupLockIn();
        }
      }
      return res;
    }
    return { ok: false, code: 'WRONG_PHASE', message: 'Voting is closed.' };
  }

  handleAudienceGuess(playerId, choice) {
    if (this.phase === PHASES.STAGE2_WRITING && this.stage2Bracket && this.stage2AudienceChallenge) {
      if ((this.stage2Bracket.assignments.get(playerId) || []).length > 0) {
        return { ok: false, code: 'NOT_AUDIENCE', message: 'Finalists write entries in this phase.' };
      }
      if (this.stage2AudienceGuesses.has(playerId)) {
        return { ok: false, code: 'ALREADY_GUESSED', message: 'Already locked in.' };
      }
      const clean = String(choice || '').trim();
      if (!this.stage2AudienceChallenge.options.includes(clean)) {
        return { ok: false, code: 'INVALID_CHOICE', message: 'Invalid option.' };
      }
      const correct = clean === this.stage2AudienceChallenge.answer;
      this.stage2AudienceGuesses.set(playerId, { choice: clean, correct });
      const bonus = correct ? 250 : 0;
      if (bonus > 0) {
        const p = this.players.get(playerId);
        if (p) {
          p.score += bonus;
          this._leaderboardDirty = true;
        }
      }
      return { ok: true, correct, bonus };
    }
    if (this.phase !== PHASES.STAGE1_WRITING || !this.stage1Wave) {
      return { ok: false, code: 'WRONG_PHASE', message: 'Mini-quiz is closed.' };
    }
    const res = this.stage1Wave.submitAudienceGuess(playerId, choice);
    if (res.ok && res.bonus > 0) {
      const p = this.players.get(playerId);
      if (p) {
        p.score += res.bonus;
        this._leaderboardDirty = true;
      }
    }
    return res;
  }

  /** Hint fields for a player view: masked text for the tier owned + what they can still buy. */
  _hintView(playerId, hintCtx, p) {
    if (!hintCtx) return { hasHint: false, hintTier: 0, hint: null, hintOffers: [] };
    const owned = this.unlockedHints.get(`${playerId}:${hintCtx.key}`) || 0;
    const ro = this.settings.language !== 'en';
    return {
      hasHint: true,
      hintTier: owned,
      hint: owned ? maskHint(hintCtx.hint, owned, ro) : null,
      hintOffers: HINT_TIERS.filter((t) => t.tier > owned).map((t) => ({
        tier: t.tier,
        label: ro ? t.ro : t.en,
        cost: hintUpgradeCost(owned, t.tier),
        affordable: canAffordHint(p.score, owned, t.tier),
      })),
    };
  }

  _getCurrentWritingHintContext(playerId) {
    if (this.phase === PHASES.STAGE1_WRITING && this.stage1Wave) {
      const g = this.stage1Wave.getGroupForPlayer(playerId);
      if (!g?.prompt?.hint) return null;
      return { key: `S1:${this.stage1WaveNum}:${g.id}`, hint: g.prompt.hint };
    }
    if (this.phase === PHASES.STAGE2_WRITING && this.stage2Bracket) {
      const slots = this.stage2Bracket.assignments.get(playerId) || [];
      if (slots.length === 0 || !this.stage2Bracket.basePrompt?.hint) return null;
      return { key: `S2:${this.stage2BracketIndex}`, hint: this.stage2Bracket.basePrompt.hint };
    }
    return null;
  }

  handleBuyHint(playerId, tier) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, code: 'UNKNOWN_PLAYER', message: 'Player not found.' };
    const ctx = this._getCurrentWritingHintContext(playerId);
    if (!ctx) return { ok: false, code: 'NO_HINT', message: 'No hint available right now.' };
    const t = Number(tier);
    if (!Number.isInteger(t) || t < 1 || t > HINT_TIERS.length) {
      return { ok: false, code: 'BAD_TIER', message: 'Unknown clue level.' };
    }
    const unlockKey = `${playerId}:${ctx.key}`;
    const owned = this.unlockedHints.get(unlockKey) || 0;
    if (t <= owned) return { ok: true, alreadyUnlocked: true, cost: 0, score: p.score };
    if (!canAffordHint(p.score, owned, t)) {
      const ro = this.settings.language !== 'en';
      return {
        ok: false,
        code: 'HINT_TOO_EXPENSIVE',
        message: ro
          ? `Nu-ți permiți: poți coborî cel mult până la $${HINT_DEBT_FLOOR}.`
          : `Too expensive: you can go down to $${HINT_DEBT_FLOOR} at most.`,
      };
    }
    const cost = hintUpgradeCost(owned, t);
    p.score -= cost;
    this.unlockedHints.set(unlockKey, t);
    this._leaderboardDirty = true;
    this.markPlayerActive(playerId);
    return { ok: true, alreadyUnlocked: false, cost, score: p.score };
  }

  handleHypePulse(playerId, kind = 'fire') {
    const p = this.players.get(playerId);
    if (!p) return { ok: false };
    if (!this.reactionBudgets.has(playerId)) this.reactionBudgets.set(playerId, newReactionBudget());
    const budget = takeReaction(this.reactionBudgets.get(playerId), Date.now());
    if (!budget.ok) return { ok: false, budget };
    const allowed = new Set(['fire', 'zap', 'laugh', 'clap', 'wow', 'boo']);
    const k = allowed.has(kind) ? kind : 'fire';
    this.stage2Hype[k] = (this.stage2Hype[k] || 0) + 1;
    this.stage2Hype.total++;
    return {
      ok: true,
      event: { kind: k, name: p.name, ts: Date.now() },
      hype: { ...this.stage2Hype },
      budget,
    };
  }

  playAgainSamePlayers() {
    if (this._timer) clearTimeout(this._timer);
    if (this._tickInterval) clearInterval(this._tickInterval);
    if (this._overtimeTickInterval) clearInterval(this._overtimeTickInterval);
    this._timer = null;
    this._tickInterval = null;
    this._overtimeTickInterval = null;

    this.phase = PHASES.LOBBY;
    this.paused = false;
    this.phaseEndsAt = 0;
    this.remainingOnPauseMs = 0;
    this.stage1WaveNum = 0;
    this.stage1Wave = null;
    this.stage1LastResult = null;
    this.activePoolIds = [];
    this.wildcardIds = [];
    this.stage2BracketIndex = 0;
    this.stage2Bracket = null;
    this.lastMatchupResult = null;
    this.lockInActive = false;
    this.stage2AudienceChallenge = null;
    this.stage2AudienceGuesses = new Map();
    this.stage2Hype = { fire: 0, zap: 0, laugh: 0, clap: 0, wow: 0, boo: 0, total: 0 };
    this.unlockedHints = new Map();
    this.endStats = null;

    for (const p of this.players.values()) {
      p.score = 0;
      p.wins = 0;
      p.role = 'PLAYER';
    }
    this._leaderboardDirty = true;
    this.onPhaseChange(this.phase);
    return { ok: true };
  }

  handleOvertimeTap(playerId, side, count = 1) {
    if (this.phase !== PHASES.STAGE2_OVERTIME || !this.stage2Bracket) return false;
    this.markPlayerActive(playerId);
    return this.stage2Bracket.addOvertimeTaps(playerId, side, count);
  }

  handlePredictPick(playerId, entryId) {
    if (this.phase !== PHASES.STAGE2_PREDICT || !this.stage2Bracket) {
      return { ok: false, code: 'WRONG_PHASE', message: 'Prediction Zone is closed.' };
    }
    const res = this.stage2Bracket.submitPrediction(playerId, entryId);
    if (res.ok) this.markPlayerActive(playerId);
    return res;
  }

  censorEntry(entryId) {
    if (this.stage1Wave?.censorEntry(entryId)) return true;
    if (this.stage2Bracket?.censorEntry(entryId)) return true;
    return false;
  }

  /** Host-only: make one player the VIP (the phone that can start / replay the game). */
  setVip(playerId) {
    const p = this.players.get(playerId);
    if (!p) return false;
    for (const pl of this.players.values()) pl.isVip = false;
    p.isVip = true;
    this.vipPlayerId = playerId;
    this._leaderboardDirty = true;
    return true;
  }

  kickPlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) return false;
    p.connected = false;
    p.role = 'AUDIENCE';
    this.activePoolIds = this.activePoolIds.filter((id) => id !== playerId);
    this.players.delete(playerId);
    this.tokenToPlayerId.delete(p.token);
    if (this.vipPlayerId === playerId) this.vipPlayerId = null; // host picks a new one
    this._leaderboardDirty = true;
    return true;
  }

  kickOfflinePlayers() {
    const removed = [];
    for (const p of Array.from(this.players.values())) {
      if (!p.connected && !p.isBot) {
        if (this.kickPlayer(p.id)) removed.push(p.id);
      }
    }
    return removed;
  }

  getLeaderboard(limit = 150) {
    if (this._leaderboardDirty) {
      this._cachedLeaderboard = Array.from(this.players.values())
        .sort((a, b) => b.score - a.score || b.wins - a.wins)
        .map((p, idx) => ({
          rank: idx + 1,
          id: p.id,
          name: p.name,
          avatarIndex: p.avatarIndex,
          hasCustomAvatar: Boolean(p.customAvatar),
          avatarVersion: p.avatarVersion || 0,
          score: p.score,
          wins: p.wins,
          role: p.role,
          connected: p.connected,
          isVip: p.isVip,
          isBot: Boolean(p.isBot),
          afk: Boolean(p.afk),
          missedActions: p.missedActions || 0,
          disconnectedAt: p.disconnectedAt || null,
        }));
      this._leaderboardDirty = false;
    }
    return this._cachedLeaderboard.slice(0, limit);
  }

  getClientView(playerId) {
    const p = this.players.get(playerId);
    if (!p) return null;
    const base = {
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      paused: this.paused,
      language: this.settings.language || 'ro',
      player: {
        id: p.id,
        name: p.name,
        avatarIndex: p.avatarIndex,
        hasCustomAvatar: Boolean(p.customAvatar),
        avatarVersion: p.avatarVersion || 0,
        score: p.score,
        role: p.role,
        isVip: p.isVip,
      },
    };

    if (this.phase === PHASES.STAGE1_WRITING && this.stage1Wave) {
      const g = this.stage1Wave.getGroupForPlayer(playerId);
      const already = g?.entries.some((e) => e.authorId === playerId);
      const hintCtx = this._getCurrentWritingHintContext(playerId);
      base.stage1 = {
        waveNumber: this.stage1WaveNum,
        groupId: g?.id || null,
        groupSize: g?.memberIds.length || 0,
        submittedCount: g ? g.entries.filter((e) => !e.isDecoy).length : 0,
        prompt: g ? g.prompt.prompt : null,
        ...this._hintView(playerId, hintCtx, p),
        submitted: Boolean(already),
        isBonusJudge: !g,
        audienceChallenge: !g ? this.stage1Wave.getAudienceChallengeFor(playerId) : null,
        hypeCount: this.stage2Hype.total,
      };
    } else if (this.phase === PHASES.STAGE1_VOTING && this.stage1Wave) {
      base.stage1 = {
        waveNumber: this.stage1WaveNum,
        ballot: this.stage1Wave.getVotingBallotFor(playerId),
      };
    } else if (this.phase === PHASES.STAGE1_RESULTS && this.stage1LastResult) {
      const survSet = new Set(this.stage1LastResult.survivors);
      base.stage1 = {
        waveNumber: this.stage1WaveNum,
        advanced: survSet.has(playerId),
        delta: this.stage1LastResult.scoreDeltas.get(playerId) || 0,
        survivorsCount: this.stage1LastResult.survivors.length,
        stage2Ready: this.stage1LastResult.stage2Ready,
      };
    } else if (this.stage2Bracket) {
      if (this.phase === PHASES.STAGE2_WRITING) {
        const slots = this.stage2Bracket.assignments.get(playerId) || [];
        const pending = slots.filter((s) => this.stage2Bracket.slots[s].text === null).length;
        const audPrev = this.stage2AudienceGuesses.get(playerId) || null;
        const hintCtx = this._getCurrentWritingHintContext(playerId);
        base.stage2 = {
          bracketName: this.stage2Bracket.bracketName,
          prompt: this.stage2Bracket.basePrompt.prompt,
          ...this._hintView(playerId, hintCtx, p),
          isContestant: slots.length > 0,
          pendingSlots: pending,
          hypeCount: this.stage2Hype.total,
          audienceChallenge: slots.length === 0 && this.stage2AudienceChallenge
            ? {
                prompt: this.stage2AudienceChallenge.prompt,
                options: this.stage2AudienceChallenge.options,
                picked: audPrev?.choice || null,
                correct: audPrev ? audPrev.correct : null,
                answer: audPrev ? this.stage2AudienceChallenge.answer : null,
              }
            : null,
        };
      } else if (this.phase === PHASES.STAGE2_PREDICT) {
        base.stage2 = {
          bracketName: this.stage2Bracket.bracketName,
          contenders: Array.from(this.stage2Bracket.entries.values())
            .filter((e) => e.text)
            .map((e) => ({ id: e.id, text: e.text, isDecoy: e.isDecoy, isOwn: e.authorId === playerId })),
          pickedEntryId: this.stage2Bracket.predictions.get(playerId) || null,
        };
      } else if (
        this.phase === PHASES.STAGE2_MATCHUP_INTRO ||
        this.phase === PHASES.STAGE2_MATCHUP_VOTE ||
        this.phase === PHASES.STAGE2_OVERTIME
      ) {
        const m = this.stage2Bracket.getCurrentMatchup();
        const le = m ? this.stage2Bracket.entries.get(m.leftEntryId) : null;
        const re = m ? this.stage2Bracket.entries.get(m.rightEntryId) : null;
        const perm = m ? this.stage2Bracket.playerCanVoteOnMatchup(playerId, m) : { canVote: false };
        const curVote = m?.votes.get(playerId);
        base.stage2 = {
          bracketName: this.stage2Bracket.bracketName,
          prompt: this.stage2Bracket.currentPromptText,
          matchupId: m?.id || null,
          roundName: m?.roundName || '',
          left: le ? { id: le.id, text: le.text } : null,
          right: re ? { id: re.id, text: re.text } : null,
          canVote: perm.canVote,
          lockReason: perm.reason,
          isAudience: perm.isAudience,
          votedSide: curVote?.side || null,
          lockIn: this.lockInActive,
        };
      } else if (this.phase === PHASES.STAGE2_MATCHUP_RESULT && this.lastMatchupResult) {
        const lr = this.lastMatchupResult;
        const predBonus = lr.predictionPayouts?.get(playerId) || 0;
        const wonMatchup = lr.winnerEntry?.authorId === playerId;
        const lostMatchup = lr.loserEntry?.authorId === playerId;
        base.stage2 = {
          bracketName: this.stage2Bracket.bracketName,
          lastResult: {
            wonMatchup,
            lostMatchup,
            winnerName: lr.winnerEntry?.authorName || (lr.winnerEntry?.isDecoy ? 'BOT DECOY' : 'CHAMP'),
            winnerText: lr.winnerEntry?.text || '',
            pointsEarned: wonMatchup ? lr.pointsEarned : 0,
            predictionHit: predBonus > 0,
            predictionBonus: predBonus,
            underdog: lr.underdog,
            unanimous: lr.unanimous,
            isBracketFinal: lr.isBracketFinal,
          },
        };
      }
    }
    return base;
  }

  getBigScreenSnapshot() {
    let afkCount = 0;
    let offlineCount = 0;
    for (const p of this.players.values()) {
      if (!p.connected) offlineCount++;
      else if (p.afk) afkCount++;
    }
    const snap = {
      roomCode: this.roomCode,
      phase: this.phase,
      lobbyLocked: this.lobbyLocked,
      phaseEndsAt: this.phaseEndsAt,
      phaseDurationMs: this.phaseDurationMs || 0,
      paused: this.paused,
      playerCount: this.players.size,
      connectedCount: this.getConnectedSet().size,
      afkCount,
      offlineCount,
      activeCount: this.activePoolIds.length,
      audienceCount: Math.max(0, this.players.size - this.activePoolIds.length),
      settings: {
        familyFriendly: this.settings.familyFriendly,
        language: this.settings.language || 'ro',
        sfxOnly: this.settings.sfxOnly !== false,
        targetGroupSize: this.settings.targetGroupSize,
        stage2Threshold: this.settings.stage2Threshold,
        stage2Target: this.settings.stage2Target,
        stage2Brackets: this.settings.stage2Brackets,
        audienceWeight: this.settings.audienceWeight,
      },
      rosterPreview: Array.from(this.players.values())
        .slice(-150)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarIndex: p.avatarIndex,
          hasCustomAvatar: Boolean(p.customAvatar),
          avatarVersion: p.avatarVersion || 0,
          connected: p.connected,
          isVip: p.isVip,
          role: p.role,
          score: p.score,
        })),
      leaderboard: this.getLeaderboard(150),
    };

    if (this.stage1Wave && this.phase.startsWith('STAGE1')) {
      snap.stage1 = {
        waveNumber: this.stage1WaveNum,
        totalGroups: this.stage1Wave.groups.length,
        groups: this.stage1Wave.getOverview(),
        lastResult: this.stage1LastResult
          ? {
              survivorsCount: this.stage1LastResult.survivors.length,
              eliminatedCount: this.stage1LastResult.eliminated.length,
              stage2Ready: this.stage1LastResult.stage2Ready,
              spotlight: this.stage1LastResult.spotlight.map((s) => {
                const author = this.players.get(s.authorId);
                return {
                  ...s,
                  authorName: author?.name || 'PLAYER',
                  authorAvatarIndex: author?.avatarIndex ?? 0,
                  authorHasCustomAvatar: Boolean(author?.customAvatar),
                  authorAvatarVersion: author?.avatarVersion || 0,
                };
              }),
            }
          : null,
      };
    }

    if (this.stage2Bracket && this.phase.startsWith('STAGE2')) {
      const m = this.stage2Bracket.getCurrentMatchup();
      const le = m ? this.stage2Bracket.entries.get(m.leftEntryId) : null;
      const re = m ? this.stage2Bracket.entries.get(m.rightEntryId) : null;
      snap.stage2 = {
        tree: this.stage2Bracket.serializeTree(),
        lockIn: this.lockInActive,
        hype: { ...this.stage2Hype },
        currentMatchup: m
          ? {
              id: m.id,
              roundName: m.roundName,
              isFinal: m.isFinal,
              left: le
                ? (() => {
                    const author = le.authorId ? this.players.get(le.authorId) : null;
                    return {
                      id: le.id,
                      text: le.text,
                      authorId: le.authorId,
                      authorName: author?.name || (le.isDecoy ? 'DECOY' : 'PLAYER'),
                      avatarIndex: author?.avatarIndex ?? 0,
                      hasCustomAvatar: Boolean(author?.customAvatar),
                      avatarVersion: author?.avatarVersion || 0,
                      isDecoy: le.isDecoy,
                    };
                  })()
                : null,
              right: re
                ? (() => {
                    const author = re.authorId ? this.players.get(re.authorId) : null;
                    return {
                      id: re.id,
                      text: re.text,
                      authorId: re.authorId,
                      authorName: author?.name || (re.isDecoy ? 'DECOY' : 'PLAYER'),
                      avatarIndex: author?.avatarIndex ?? 1,
                      hasCustomAvatar: Boolean(author?.customAvatar),
                      avatarVersion: author?.avatarVersion || 0,
                      isDecoy: re.isDecoy,
                    };
                  })()
                : null,
              tally: this.stage2Bracket.computeMatchupTally(m, this.phase === PHASES.STAGE2_OVERTIME),
            }
          : null,
        lastResult: this.lastMatchupResult
          ? {
              winnerSide: this.lastMatchupResult.winnerSide,
              winnerText: this.lastMatchupResult.winnerEntry?.text,
              winnerName: this.lastMatchupResult.winnerEntry?.authorId
                ? this.players.get(this.lastMatchupResult.winnerEntry.authorId)?.name || 'PLAYER'
                : 'DECOY',
              pointsEarned: this.lastMatchupResult.pointsEarned,
              unanimous: this.lastMatchupResult.unanimous,
              underdog: this.lastMatchupResult.underdog,
              crowdSwing: Boolean(this.lastMatchupResult.crowdSwing),
              isBracketFinal: this.lastMatchupResult.isBracketFinal,
              predictionWinnersCount: this.lastMatchupResult.predictionPayouts.size,
            }
          : null,
      };
    }

    if (this.phase === PHASES.END_GAME) {
      snap.endStats = this.endStats;
    }
    return snap;
  }

  toCheckpoint() {
    return {
      savedAt: Date.now(),
      roomCode: this.roomCode,
      phase: this.phase,
      lobbyLocked: this.lobbyLocked,
      settings: this.settings,
      vipPlayerId: this.vipPlayerId,
      stage1WaveNum: this.stage1WaveNum,
      stage2BracketIndex: this.stage2BracketIndex,
      activePoolIds: this.activePoolIds,
      wildcardIds: this.wildcardIds,
      players: Array.from(this.players.values()).map((p) => ({
        ...p,
        customAvatar: p.customAvatar
          ? { mime: p.customAvatar.mime, b64: p.customAvatar.buf.toString('base64') }
          : null,
      })),
    };
  }

  restoreCheckpoint(cp) {
    if (!cp || !Array.isArray(cp.players)) return false;
    this.players.clear();
    this.tokenToPlayerId.clear();
    for (const p of cp.players) {
      p.connected = false;
      if (p.customAvatar?.b64 && p.customAvatar?.mime) {
        p.customAvatar = { mime: p.customAvatar.mime, buf: Buffer.from(p.customAvatar.b64, 'base64') };
      } else {
        p.customAvatar = null;
      }
      p.avatarVersion = p.avatarVersion || 0;
      this.players.set(p.id, p);
      this.tokenToPlayerId.set(p.token, p.id);
      const m = /^P(\d+)$/.exec(p.id);
      if (m) this._nextPlayerSeq = Math.max(this._nextPlayerSeq, Number(m[1]));
    }
    this._nextPlayerSeq = Math.max(this._nextPlayerSeq, this.players.size);
    this._leaderboardDirty = true;
    this.vipPlayerId = cp.vipPlayerId || null;
    this.activePoolIds = cp.activePoolIds || [];
    this.wildcardIds = cp.wildcardIds || [];
    this.stage1WaveNum = cp.stage1WaveNum || 0;
    this.stage2BracketIndex = cp.stage2BracketIndex || 0;
    if (typeof cp.lobbyLocked === 'boolean') this.lobbyLocked = cp.lobbyLocked;
    if (cp.settings) this.settings = { ...this.settings, ...cp.settings };
    return true;
  }

  saveCheckpointAtomic(filePath) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.toCheckpoint()), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  saveCheckpointAsync(filePath) {
    if (this._checkpointInFlight) {
      this._checkpointPendingPath = filePath;
      return;
    }
    this._checkpointInFlight = true;
    const payload = JSON.stringify(this.toCheckpoint());
    const tmp = `${filePath}.tmp`;
    fs.promises
      .writeFile(tmp, payload, 'utf8')
      .then(() => fs.promises.rename(tmp, filePath))
      .catch(() => {})
      .finally(() => {
        this._checkpointInFlight = false;
        const next = this._checkpointPendingPath;
        this._checkpointPendingPath = null;
        if (next) this.saveCheckpointAsync(next);
      });
  }
}
