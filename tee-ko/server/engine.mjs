import crypto from "node:crypto";
import { createRng, dealStage2Hands, partitionGroups, routeCrossGroupBallots, shuffle } from "./routing.mjs";
import { newReactionBudget, takeReaction } from "./reaction-limit.mjs";

export const MAX_DRAWING_BYTES = 20480; // 20 KB strict cap
export const MAX_STROKE_POINTS = 1800;
export const MAX_SLOGAN_LEN = 70;
export const MAX_SUGGESTION_LEN = 45;
export const MAX_NAME_LEN = 12;

export const SHIRT_COLORS = [
  "#626060", "#1a1a1e", "#f4f4f0", "#b81d2a", "#1a335c",
  "#1f5a3d", "#d9a426", "#4e2a68", "#c8551e", "#1a6b73",
];
export const INK_PALETTE = [
  "#000000", "#ffffff", "#f32938", "#f8e655",
  "#44d582", "#0046ae", "#ff7a1a", "#b54cff",
];

function generateRoomCode() {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ";
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += letters[Math.floor(Math.random() * letters.length)];
  }
  return out;
}

export function sanitizeText(str, maxLen, uppercase = false) {
  let clean = String(str ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLen);
  if (uppercase) clean = clean.toUpperCase();
  return clean;
}

export function validateDrawingPayload(payload, templateCount = 80) {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid drawing object" };
  }
  const encoded = JSON.stringify(payload);
  if (Buffer.byteLength(encoded, "utf8") > MAX_DRAWING_BYTES) {
    return { ok: false, error: `Drawing exceeds ${MAX_DRAWING_BYTES} byte limit` };
  }
  const bg = typeof payload.bg === "string" && /^#[0-9a-f]{6}$/i.test(payload.bg)
    ? payload.bg.toLowerCase()
    : "#626060";
  const baseId = payload.baseId === null || payload.baseId === undefined
    ? null
    : Number(payload.baseId);
  if (baseId !== null && (!Number.isInteger(baseId) || baseId < 0 || baseId >= templateCount)) {
    return { ok: false, error: "Invalid base template ID" };
  }
  const rawStrokes = Array.isArray(payload.s) ? payload.s : [];
  if (rawStrokes.length === 0 && baseId === null) {
    return { ok: false, error: "Drawing cannot be empty" };
  }
  const cleanStrokes = [];
  let totalPts = 0;
  for (const st of rawStrokes) {
    if (!Array.isArray(st) || st.length < 4 || st.length % 2 !== 0) continue;
    const cidx = Math.max(0, Math.min(INK_PALETTE.length - 1, Math.round(Number(st[0]) || 0)));
    const thick = Math.max(2, Math.min(24, Math.round(Number(st[1]) || 10)));
    const cleaned = [cidx, thick];
    for (let i = 2; i < st.length; i += 2) {
      if (totalPts >= MAX_STROKE_POINTS) break;
      const x = Math.max(0, Math.min(320, Math.round(Number(st[i]) || 0)));
      const y = Math.max(0, Math.min(320, Math.round(Number(st[i + 1]) || 0)));
      cleaned.push(x, y);
      totalPts++;
    }
    if (cleaned.length >= 4) cleanStrokes.push(cleaned);
    if (totalPts >= MAX_STROKE_POINTS) break;
  }
  if (cleanStrokes.length === 0 && baseId === null) {
    return { ok: false, error: "No valid stroke points found" };
  }
  return { ok: true, drawing: { bg, baseId, s: cleanStrokes } };
}

export class TeeKoEngine {
  constructor({
    characters = [],
    cannedDrawings = [],
    baseTemplates = [],
    slogans = [],
    suggestions = { drawing: [], slogan: [] },
    seed = Date.now(),
    onChange = () => {},
    onCue = () => {},
  } = {}) {
    this.characters = characters;
    this.cannedDrawings = cannedDrawings;
    this.baseTemplates = baseTemplates;
    this.slogans = slogans;
    this.suggestions = suggestions;
    this.rng = createRng(seed);
    this.onChange = onChange;
    this.onCue = onCue;

    this.roomCode = generateRoomCode();
    this.phase = "Lobby";
    this.phaseId = 1;
    this.endsAtMs = null;
    this.paused = false;
    this.hurryUp = false;
    this.tutorialOverlay = false;
    this.pauseRemainingMs = 0;
    this._timerHandle = null;
    this._earlyTimerHandle = null;
    this._reactionBudgets = new Map(); // playerId -> reaction budget (kept across games on purpose)

    this.settings = {
      stage1GroupSize: 5,
      stage2Threshold: 32, // strictly < 32 active players enter Stage 2
      quickTraining: true,
      extendedTimers: false,
      balancedAudience: true, // 50/50 finalists vs audience in Stage 2
      crowdCutEnabled: true,  // when 17..31 enter Stage 2
      fastTimers: false,      // test/debug acceleration
    };

    this.players = new Map(); // playerId -> player
    this.playerOrder = [];
    this.vipPlayerId = null;

    // Stage 1 state
    this.stage1 = null;
    // Stage 2 state
    this.stage2 = null;
    // Session leaderboard
    this.leaderboard = [];
  }

  _dur(normalSec, extendedSec = null) {
    if (this.settings.fastTimers) return 1500;
    const s = this.settings.extendedTimers && extendedSec !== null ? extendedSec : normalSec;
    return s * 1000;
  }

  _clearTimers() {
    if (this._timerHandle) {
      clearTimeout(this._timerHandle);
      this._timerHandle = null;
    }
    if (this._earlyTimerHandle) {
      clearTimeout(this._earlyTimerHandle);
      this._earlyTimerHandle = null;
    }
  }

  _scheduleNext(ms, fn) {
    this._clearTimers();
    this.endsAtMs = Date.now() + ms;
    this._timerHandle = setTimeout(() => {
      if (!this.paused) fn();
    }, ms);
  }

  _enterPhase(phase, durationMs = null, onTimeout = null, cue = null) {
    this._clearTimers();
    this.phase = phase;
    this.phaseId += 1;
    this.paused = false;
    this.hurryUp = false;
    this.pauseRemainingMs = 0;
    if (durationMs !== null && onTimeout) {
      this._scheduleNext(durationMs, onTimeout);
    } else {
      this.endsAtMs = null;
    }
    if (cue) this.onCue(cue);
    this.onChange({ checkpoint: true });
  }

  _maybeTrimAfkTimer(doneCount, expectedCount, onTimeout) {
    if (
      this.hurryUp ||
      this.paused ||
      this.settings.fastTimers ||
      !this.endsAtMs ||
      expectedCount < 5
    ) {
      return;
    }
    const ratio = doneCount / expectedCount;
    const remMs = this.endsAtMs - Date.now();
    if (ratio >= 0.92 && doneCount < expectedCount && remMs > 5500) {
      this.hurryUp = true;
      this._scheduleNext(5000, onTimeout);
      this.onCue({ type: "hurryUp" });
      this.onChange({ checkpoint: false });
    }
  }

  // ---------------------------------------------------------------------------
  // Lobby & Reconnects
  // ---------------------------------------------------------------------------
  joinPlayer({ name, roomCode, avatarId = null }) {
    if (String(roomCode || "").trim().toUpperCase() !== this.roomCode) {
      return { ok: false, error: "Invalid room code" };
    }
    const cleanName = sanitizeText(name, MAX_NAME_LEN, false) || `Player${this.players.size + 1}`;
    const playerId = `p_${crypto.randomBytes(6).toString("hex")}`;
    const reconnectToken = crypto.randomBytes(12).toString("hex");
    const chosenChar =
      this.characters.find((c) => c.id === avatarId) ||
      this.characters[this.players.size % Math.max(1, this.characters.length)] ||
      { id: "cat", name: "Cat", color: "#4155B1", controllerColor: "#5E9EF0" };

    const lateJoinAudience = this.phase !== "Lobby";
    const player = {
      id: playerId,
      name: cleanName,
      reconnectToken,
      avatarId: chosenChar.id,
      avatarHash: null,
      accentColor: chosenChar.controllerColor || "#5E9EF0",
      connected: true,
      isVIP: false, // the host picks the VIP from /host
      role: lateJoinAudience ? "audience" : "active",
      points: 0,
      stats: { gamesWon: 0, roundsWon: 0, streaksWon: 0, shirtalities: 0 },
    };

    this.players.set(playerId, player);
    this.playerOrder.push(playerId);
    this.onCue({ type: "joinPop", playerId, player: this._playerBadge(playerId) });
    this.onChange({ checkpoint: false });

    return {
      ok: true,
      playerId,
      reconnectToken,
      player,
    };
  }

  rejoinPlayer({ playerId, reconnectToken, roomCode }) {
    if (roomCode && String(roomCode).trim().toUpperCase() !== this.roomCode) {
      return { ok: false, error: "Room code mismatch" };
    }
    const p = this.players.get(playerId);
    if (!p || p.reconnectToken !== reconnectToken) {
      return { ok: false, error: "Session expired" };
    }
    p.connected = true;
    this.onChange({ checkpoint: false });
    return { ok: true, player: p };
  }

  markDisconnected(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = false;
    this.onChange({ checkpoint: false });
  }

  kickOfflinePlayers() {
    let removed = 0;
    for (const [id, p] of [...this.players.entries()]) {
      if (!p.connected) {
        this.kickPlayer(id);
        removed++;
      }
    }
    return { ok: true, removed };
  }

  setPlayerAvatar({ playerId, avatarId = null, avatarHash = null }) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Player not found" };
    if (avatarHash) {
      p.avatarHash = avatarHash;
    } else if (avatarId) {
      const ch = this.characters.find((c) => c.id === avatarId);
      if (!ch) return { ok: false, error: "Unknown character" };
      p.avatarId = ch.id;
      p.avatarHash = null;
      p.accentColor = ch.controllerColor || "#5E9EF0";
    }
    this.onChange({ checkpoint: true });
    return { ok: true, player: p };
  }

  // ---------------------------------------------------------------------------
  // Game Lifecycle Start & Host Controls
  // ---------------------------------------------------------------------------
  startGame(requesterId = null, isHost = false) {
    if (this.phase !== "Lobby") return { ok: false, error: "Game already in progress" };
    if (!isHost && requesterId !== this.vipPlayerId) {
      return { ok: false, error: "Only the host or VIP can start" };
    }
    const active = this._activePlayers();
    if (active.length < 3) {
      return { ok: false, error: "Need at least 3 players to start" };
    }

    for (const p of this.players.values()) {
      p.role = "active";
      p.points = 0;
    }
    this.tutorialOverlay = false;
    this.stage1 = null;
    this.stage2 = null;

    if (active.length >= this.settings.stage2Threshold) {
      this._startStage1(1);
    } else {
      this._startStage2();
    }
    return { ok: true };
  }

  playAgain() {
    this._clearTimers();
    this.stage1 = null;
    this.stage2 = null;
    for (const p of this.players.values()) {
      p.role = "active";
      p.points = 0;
    }
    this._enterPhase("Lobby", null, null, { type: "lobby" });
    return { ok: true };
  }

  pauseToggle() {
    if (this.phase === "Lobby" || this.phase === "PostGame") return { ok: false };
    if (!this.paused) {
      this.paused = true;
      this.pauseRemainingMs = this.endsAtMs ? Math.max(500, this.endsAtMs - Date.now()) : 0;
      this._clearTimers();
      this.endsAtMs = null;
    } else {
      this.paused = false;
      const ms = this.pauseRemainingMs || 5000;
      this.pauseRemainingMs = 0;
      this._resumeCurrentPhaseTimer(ms);
    }
    this.onChange({ checkpoint: false });
    return { ok: true, paused: this.paused };
  }

  skipPhase() {
    if (this.phase === "Lobby" || this.phase === "PostGame") return { ok: false };
    this.paused = false;
    this._advanceOnTimeout();
    return { ok: true };
  }

  setTutorialOverlay(enabled) {
    this.tutorialOverlay = Boolean(enabled);
    this.onChange({ checkpoint: false });
    return { ok: true, tutorialOverlay: this.tutorialOverlay };
  }

  kickPlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Player not found" };
    this.players.delete(playerId);
    this.playerOrder = this.playerOrder.filter((id) => id !== playerId);
    if (this.vipPlayerId === playerId) this.vipPlayerId = null; // host picks a new one
    this.onChange({ checkpoint: true });
    return { ok: true };
  }

  transferVip(playerId) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Player not found" };
    for (const pl of this.players.values()) pl.isVIP = false;
    p.isVIP = true;
    this.vipPlayerId = playerId;
    this.onChange({ checkpoint: true });
    return { ok: true };
  }

  renamePlayer(playerId, newName) {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Player not found" };
    const clean = sanitizeText(newName, MAX_NAME_LEN, false);
    if (!clean) return { ok: false, error: "Invalid name" };
    p.name = clean;
    this.onChange({ checkpoint: true });
    return { ok: true };
  }

  sendReaction(playerId, emoji) {
    const ALLOWED = ["fire", "laugh", "ko", "clap", "wow", "boo"];
    if (!ALLOWED.includes(emoji)) return { ok: false, error: "Invalid reaction" };
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Not joined" };
    if (!this._reactionBudgets.has(playerId)) this._reactionBudgets.set(playerId, newReactionBudget());
    const budget = takeReaction(this._reactionBudgets.get(playerId), Date.now());
    if (!budget.ok) return { ok: false, error: "Reactions cooling down", budget };
    this.onCue({ type: "reaction", emoji, senderName: p.name });
    return { ok: true, budget };
  }

  _resumeCurrentPhaseTimer(ms) {
    this._scheduleNext(ms, () => this._advanceOnTimeout());
  }

  _advanceOnTimeout() {
    switch (this.phase) {
      case "Stage1_Intro": return this._beginStage1Create();
      case "Stage1_CreateShirt": return this._finishStage1Create();
      case "Stage1_Voting": return this._finishStage1Voting();
      case "Stage1_Runoff": return this._finishStage1Runoff();
      case "Stage1_WaveResults": return this._afterStage1WaveResults();
      case "Stage2_Transition": return this._startStage2();
      case "S2_Intro": return this._beginStage2Draw();
      case "S2_Draw": return this._finishStage2Draw();
      case "S2_Slogans": return this._finishStage2Slogans();
      case "S2_Assemble": return this._finishStage2Assemble();
      case "S2_CrowdCut": return this._finishStage2CrowdCut();
      case "S2_GauntletIntro": return this._beginNextBattle();
      case "S2_BattleIntro": return this._beginBattleVote();
      case "S2_BattleVote": return this._finishBattleVote();
      case "S2_BattleResult": return this._afterBattleResult();
      case "S2_RoundEnding": return this._afterRoundEnding();
      case "S2_GameEnding": return this._enterPostGame();
      default: return null;
    }
  }

  _activePlayers() {
    return this.playerOrder
      .map((id) => this.players.get(id))
      .filter((p) => p && p.role === "active");
  }

  // ---------------------------------------------------------------------------
  // STAGE 1: Parallel Remix Heats (N >= 32 -> strictly < 32)
  // ---------------------------------------------------------------------------
  _startStage1(wave) {
    const activeIds = this._activePlayers().map((p) => p.id);
    const groups = partitionGroups(activeIds, this.settings.stage1GroupSize, this.rng);
    const playerGroup = new Map();
    const dealtTemplates = new Map();
    const dealtSlogans = new Map();
    const tplCount = this.baseTemplates.length;
    const sloganCount = this.slogans.length;

    const allSloganIndices = shuffle([...Array(sloganCount).keys()], this.rng);
    let sCursor = 0;

    for (const g of groups) {
      const tplIndices = shuffle([...Array(tplCount).keys()], this.rng);
      let tCursor = 0;
      for (const pid of g.memberIds) {
        playerGroup.set(pid, g.groupId);
        const tIds = [];
        for (let i = 0; i < 3 && tplCount > 0; i++) {
          tIds.push(this.baseTemplates[tplIndices[(tCursor++) % tplCount]].tid);
        }
        dealtTemplates.set(pid, tIds);
        const sIds = [];
        for (let i = 0; i < 5 && sloganCount > 0; i++) {
          sIds.push(allSloganIndices[(sCursor++) % sloganCount]);
        }
        dealtSlogans.set(pid, sIds);
      }
    }

    this.stage1 = {
      wave,
      groups,
      playerGroup,
      dealtTemplates,
      dealtSlogans,
      shirts: new Map(), // playerId -> { id, designerId, bg, baseId, s, sloganId, sloganText, submittedAt }
      ballots: new Map(), // groupId -> { groupId, status, entries: [shirt], voterGroupIds: [], votes: Map }
      voterTarget: new Map(), // voterGroupId -> ballotGroupId
      runoffBallots: new Map(), // ballotGroupId -> { tiedShirtIds, votes: Map }
      runoffPlayers: new Set(),
      waveWinners: [],
      spotlightShirts: [],
    };

    this._enterPhase("Stage1_Intro", this._dur(3), () => this._beginStage1Create(), {
      type: "stage1Intro",
      wave,
    });
  }

  _beginStage1Create() {
    this._enterPhase(
      "Stage1_CreateShirt",
      this._dur(60, 75),
      () => this._finishStage1Create(),
      { type: "create", round: 0 }
    );
  }

  submitStage1Shirt(playerId, payload) {
    if (this.phase !== "Stage1_CreateShirt" || !this.stage1) {
      return { ok: false, error: "Not in Stage 1 creation phase" };
    }
    const p = this.players.get(playerId);
    if (!p || p.role !== "active") return { ok: false, error: "Not an active player" };
    if (this.stage1.shirts.has(playerId)) return { ok: false, error: "Already submitted" };

    const dealtT = this.stage1.dealtTemplates.get(playerId) || [];
    const dealtS = this.stage1.dealtSlogans.get(playerId) || [];
    const val = validateDrawingPayload(payload, this.baseTemplates.length);
    if (!val.ok) return val;
    // null baseId = drawn from scratch on a blank shirt (validateDrawingPayload rejects it empty)
    if (val.drawing.baseId !== null && !dealtT.includes(val.drawing.baseId)) {
      return { ok: false, error: "Pick one of your dealt base templates or a blank shirt" };
    }
    const sloganId = Number(payload.sloganId);
    if (!Number.isInteger(sloganId) || !dealtS.includes(sloganId)) {
      return { ok: false, error: "Must pick one of your dealt pre-filled slogans" };
    }

    const shirt = {
      id: `s1_${this.stage1.wave}_${playerId}`,
      designerId: playerId,
      bg: val.drawing.bg,
      baseId: val.drawing.baseId,
      s: val.drawing.s,
      sloganId,
      sloganText: this.slogans[sloganId],
      submittedAt: Date.now(),
    };
    this.stage1.shirts.set(playerId, shirt);
    if (this.stage1.spotlightShirts.length < 30) {
      this.stage1.spotlightShirts.push(shirt);
    }
    this.onCue({ type: "taskDone" });
    this.onChange({ checkpoint: false });

    if (this.stage1.shirts.size >= this._activePlayers().length) {
      this._finishStage1Create();
    } else {
      this._maybeTrimAfkTimer(this.stage1.shirts.size, this._activePlayers().length, () => this._finishStage1Create());
    }
    return { ok: true };
  }

  _finishStage1Create() {
    const s1 = this.stage1;
    const votableGroupIds = [];
    const extraVoterGroupIds = [];

    for (const g of s1.groups) {
      const entries = [];
      for (const pid of g.memberIds) {
        const sh = s1.shirts.get(pid);
        if (sh) {
          entries.push(sh);
        } else {
          // AFK players are eliminated for this wave so they don't steal Stage 2 slots
          const p = this.players.get(pid);
          if (p) p.role = "audience";
        }
      }
      if (entries.length === 0) {
        s1.ballots.set(g.groupId, { groupId: g.groupId, status: "DROPPED", entries: [], votes: new Map() });
      } else if (entries.length === 1) {
        s1.ballots.set(g.groupId, {
          groupId: g.groupId,
          status: "BYE",
          entries,
          winnerId: entries[0].designerId,
          votes: new Map(),
        });
        extraVoterGroupIds.push(g.groupId);
      } else {
        s1.ballots.set(g.groupId, {
          groupId: g.groupId,
          status: "VOTABLE",
          entries: shuffle(entries, this.rng),
          votes: new Map(),
        });
        votableGroupIds.push(g.groupId);
      }
    }

    // Include eliminated spectators from earlier waves as an extra spectator voter group (-1)
    if (votableGroupIds.length > 0) {
      const hasAudience = [...this.players.values()].some((p) => p.role === "audience");
      if (hasAudience) extraVoterGroupIds.push(-1);
    }

    s1.voterTarget = routeCrossGroupBallots(votableGroupIds, extraVoterGroupIds, this.rng);

    if (votableGroupIds.length === 0) {
      this._resolveStage1Wave();
      return;
    }
    this._enterPhase("Stage1_Voting", this._dur(25, 35), () => this._finishStage1Voting(), {
      type: "stage1Vote",
    });
  }

  submitStage1Vote(playerId, shirtId) {
    if (this.phase !== "Stage1_Voting" || !this.stage1) {
      return { ok: false, error: "Not in Stage 1 voting" };
    }
    const s1 = this.stage1;
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Unknown player" };
    const vg = p.role === "audience" ? -1 : s1.playerGroup.get(playerId);
    const ballotId = s1.voterTarget.get(vg);
    if (ballotId === undefined) return { ok: false, error: "No ballot assigned" };
    const ballot = s1.ballots.get(ballotId);
    if (!ballot || ballot.status !== "VOTABLE") return { ok: false, error: "Ballot not votable" };
    const entry = ballot.entries.find((e) => e.id === shirtId);
    if (!entry) return { ok: false, error: "Invalid shirt choice" };
    if (entry.designerId === playerId) return { ok: false, error: "Self-voting prohibited" };

    ballot.votes.set(playerId, shirtId);
    this.onCue({ type: "votePop" });
    this.onChange({ checkpoint: false });

    // Early finish if all assigned active voters voted
    const expectedVoters = [...this.players.values()].filter((pl) => {
      if (pl.role !== "active") return false;
      const g = s1.playerGroup.get(pl.id);
      return s1.voterTarget.has(g);
    });
    const votedCount = expectedVoters.filter((pl) => {
      const b = s1.ballots.get(s1.voterTarget.get(s1.playerGroup.get(pl.id)));
      return b && b.votes.has(pl.id);
    }).length;
    if (expectedVoters.length > 0 && votedCount >= expectedVoters.length) {
      this._finishStage1Voting();
    } else {
      this._maybeTrimAfkTimer(votedCount, expectedVoters.length, () => this._finishStage1Voting());
    }
    return { ok: true };
  }

  _finishStage1Voting() {
    const s1 = this.stage1;
    s1.runoffBallots.clear();
    s1.runoffPlayers.clear();

    for (const ballot of s1.ballots.values()) {
      if (ballot.status !== "VOTABLE") continue;
      const counts = new Map(ballot.entries.map((e) => [e.id, 0]));
      for (const sid of ballot.votes.values()) {
        counts.set(sid, (counts.get(sid) || 0) + 1);
      }
      const maxVotes = Math.max(...counts.values());
      const topIds = [...counts.entries()].filter(([, c]) => c === maxVotes).map(([id]) => id);
      if (topIds.length === 1) {
        const winEntry = ballot.entries.find((e) => e.id === topIds[0]);
        ballot.winnerId = winEntry.designerId;
      } else {
        s1.runoffBallots.set(ballot.groupId, { tiedShirtIds: topIds, votes: new Map() });
      }
    }

    if (s1.runoffBallots.size > 0) {
      for (const [pid, gid] of s1.playerGroup.entries()) {
        const p = this.players.get(pid);
        if (p?.role !== "active") continue;
        const target = s1.voterTarget.get(gid);
        if (s1.runoffBallots.has(target)) s1.runoffPlayers.add(pid);
      }
      this._enterPhase("Stage1_Runoff", this._dur(8, 12), () => this._finishStage1Runoff(), {
        type: "runoff",
      });
    } else {
      this._resolveStage1Wave();
    }
  }

  submitStage1RunoffVote(playerId, shirtId) {
    if (this.phase !== "Stage1_Runoff" || !this.stage1) return { ok: false, error: "Not in runoff" };
    const s1 = this.stage1;
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Unknown player" };
    const vg = p.role === "audience" ? -1 : s1.playerGroup.get(playerId);
    const ballotId = s1.voterTarget.get(vg);
    const runoff = s1.runoffBallots.get(ballotId);
    if (!runoff || !runoff.tiedShirtIds.includes(shirtId)) {
      return { ok: false, error: "Invalid runoff choice" };
    }
    runoff.votes.set(playerId, shirtId);
    this.onChange({ checkpoint: false });
    return { ok: true };
  }

  _finishStage1Runoff() {
    const s1 = this.stage1;
    for (const [ballotId, runoff] of s1.runoffBallots.entries()) {
      const ballot = s1.ballots.get(ballotId);
      const counts = new Map(runoff.tiedShirtIds.map((id) => [id, 0]));
      for (const sid of runoff.votes.values()) {
        counts.set(sid, (counts.get(sid) || 0) + 1);
      }
      const maxVotes = Math.max(...counts.values());
      const topIds = [...counts.entries()].filter(([, c]) => c === maxVotes).map(([id]) => id);
      const candidates = ballot.entries.filter((e) => topIds.includes(e.id));
      candidates.sort((a, b) => a.submittedAt - b.submittedAt);
      ballot.winnerId = candidates[0].designerId;
    }
    this._resolveStage1Wave();
  }

  _resolveStage1Wave() {
    const s1 = this.stage1;
    const winners = new Set();
    const winnerCards = [];

    for (const ballot of s1.ballots.values()) {
      if (ballot.winnerId) {
        winners.add(ballot.winnerId);
        const p = this.players.get(ballot.winnerId);
        const sh = s1.shirts.get(ballot.winnerId);
        if (p && sh) {
          winnerCards.push({
            playerId: p.id,
            name: p.name,
            avatarId: p.avatarId,
            avatarHash: p.avatarHash,
            accentColor: p.accentColor,
            shirt: sh,
          });
        }
      }
    }

    for (const p of this._activePlayers()) {
      if (!winners.has(p.id)) {
        p.role = "audience";
      }
    }
    s1.waveWinners = winnerCards;

    this._enterPhase("Stage1_WaveResults", this._dur(6), () => this._afterStage1WaveResults(), {
      type: "waveResults",
    });
  }

  _afterStage1WaveResults() {
    const remaining = this._activePlayers();
    if (remaining.length >= this.settings.stage2Threshold) {
      this._startStage1(this.stage1.wave + 1);
    } else {
      this._enterPhase("Stage2_Transition", this._dur(5), () => this._startStage2(), {
        type: "stage2Transition",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // STAGE 2: Big-Screen Tee K.O. Main Game (< 32 Active Players)
  // ---------------------------------------------------------------------------
  _startStage2() {
    const finalists = this._activePlayers();
    const n = finalists.length;
    const smallClassic = n <= 8;
    const drawHandSize = smallClassic && !this.settings.quickTraining ? 3 : 2;
    const sloganHandSize = smallClassic && !this.settings.quickTraining ? 4 : 3;

    this.stage2 = {
      round: 0, // 0 = Gauntlet 1, 1 = Gauntlet 2, 2 = Final Championship
      smallClassic,
      drawHandSize,
      sloganHandSize,
      drawTarget: drawHandSize,
      sloganTarget: sloganHandSize,
      drawingsDeck: [], // { id, artistId, canned, bg, baseId, s }
      slogansDeck: [],  // { id, authorId, canned, text }
      allGameShirts: [],
      finalists: [],    // up to 4 champion shirts entering Round 2
      drawProgress: new Map(),   // pid -> count in current S2_Draw
      sloganProgress: new Map(), // pid -> count in current S2_Slogans
      dealtHands: new Map(),     // pid -> { drawingIds, sloganIds }
      dealtSloganChoices: new Map(), // pid -> [sloganId] pre-filled options during S2_Slogans
      assembledShirts: new Map(), // pid -> shirt
      audienceSuggestions: [],
      crowdCut: null,
      gauntlet: null,
      roundSummary: null,
      champion: null,
    };

    this._enterPhase("S2_Intro", this._dur(4), () => this._beginStage2Draw(), {
      type: "s2Intro",
      round: 0,
    });
  }

  _beginStage2Draw() {
    const s2 = this.stage2;
    const finalists = this._activePlayers();
    if (s2.round === 0) {
      s2.drawTarget = s2.drawHandSize;
      s2.sloganTarget = s2.sloganHandSize;
    } else if (s2.round === 1) {
      s2.drawTarget = 1;
      s2.sloganTarget = 2;
    }
    s2.drawProgress.clear();
    for (const p of finalists) s2.drawProgress.set(p.id, 0);

    this._enterPhase("S2_Draw", this._dur(90, 120), () => this._finishStage2Draw(), {
      type: "create",
      round: s2.round,
    });
  }

  submitStage2Drawing(playerId, payload) {
    if (this.phase !== "S2_Draw" || !this.stage2) return { ok: false, error: "Not in drawing phase" };
    const p = this.players.get(playerId);
    if (!p || p.role !== "active") return { ok: false, error: "Only finalists draw in Stage 2" };
    const s2 = this.stage2;
    const done = s2.drawProgress.get(playerId) || 0;
    if (done >= s2.drawTarget) return { ok: false, error: "Drawing quota complete" };

    const val = validateDrawingPayload(payload, this.baseTemplates.length);
    if (!val.ok) return val;

    const drawing = {
      id: `d2_${s2.round}_${playerId}_${done}`,
      artistId: playerId,
      canned: false,
      bg: val.drawing.bg,
      baseId: val.drawing.baseId,
      s: val.drawing.s,
    };
    s2.drawingsDeck.push(drawing);
    s2.drawProgress.set(playerId, done + 1);
    this.onCue({ type: "taskDone" });
    this.onChange({ checkpoint: false });

    const active = this._activePlayers();
    const donePlayers = active.filter((pl) => (s2.drawProgress.get(pl.id) || 0) >= s2.drawTarget).length;
    if (donePlayers >= active.length) {
      this._finishStage2Draw();
    } else {
      this._maybeTrimAfkTimer(donePlayers, active.length, () => this._finishStage2Draw());
    }
    return { ok: true, completed: done + 1, target: s2.drawTarget };
  }

  _finishStage2Draw() {
    const s2 = this.stage2;
    const finalists = this._activePlayers();
    s2.sloganProgress.clear();
    s2.dealtSloganChoices.clear();

    const pool = shuffle([...Array(this.slogans.length).keys()], this.rng);
    let idx = 0;
    for (const p of finalists) {
      s2.sloganProgress.set(p.id, 0);
      const picks = [];
      for (let i = 0; i < 4 && pool.length > 0; i++) {
        const sid = pool[(idx++) % pool.length];
        picks.push({ id: sid, text: this.slogans[sid] });
      }
      s2.dealtSloganChoices.set(p.id, picks);
    }

    const normalSec = s2.round === 0 && s2.sloganTarget >= 4 ? 60 : 45;
    const extSec = s2.round === 0 && s2.sloganTarget >= 4 ? 90 : 60;
    this._enterPhase("S2_Slogans", this._dur(normalSec, extSec), () => this._finishStage2Slogans(), {
      type: "create",
      round: s2.round,
    });
  }

  rerollStage2Slogans(playerId) {
    if (this.phase !== "S2_Slogans" || !this.stage2) return { ok: false };
    const pool = shuffle([...Array(this.slogans.length).keys()], this.rng);
    const picks = pool.slice(0, 4).map((sid) => ({ id: sid, text: this.slogans[sid] }));
    this.stage2.dealtSloganChoices.set(playerId, picks);
    this.onChange({ checkpoint: false });
    return { ok: true, picks };
  }

  submitStage2Slogan(playerId, { text, sloganId = null }) {
    if (this.phase !== "S2_Slogans" || !this.stage2) return { ok: false, error: "Not in slogan phase" };
    const p = this.players.get(playerId);
    if (!p || p.role !== "active") return { ok: false, error: "Only finalists write slogans" };
    const s2 = this.stage2;

    let clean = "";
    let isCanned = false;
    if (sloganId !== null && sloganId !== undefined && Number.isInteger(Number(sloganId))) {
      const idx = Number(sloganId);
      if (idx < 0 || idx >= this.slogans.length) return { ok: false, error: "Invalid slogan choice" };
      clean = this.slogans[idx];
      isCanned = false; // counts toward player's submitted slogan credit in Stage 2
    } else {
      clean = sanitizeText(text, MAX_SLOGAN_LEN, true);
      if (!clean) return { ok: false, error: "Slogan cannot be empty" };
    }

    const done = s2.sloganProgress.get(playerId) || 0;
    s2.slogansDeck.push({
      id: `sl2_${s2.round}_${playerId}_${done}`,
      authorId: playerId,
      canned: isCanned,
      text: clean,
    });
    s2.sloganProgress.set(playerId, done + 1);
    this.onCue({ type: "taskDone" });
    this.onChange({ checkpoint: false });

    const active = this._activePlayers();
    const donePlayers = active.filter((pl) => (s2.sloganProgress.get(pl.id) || 0) >= s2.sloganTarget).length;
    if (donePlayers >= active.length) {
      this._finishStage2Slogans();
    } else {
      this._maybeTrimAfkTimer(donePlayers, active.length, () => this._finishStage2Slogans());
    }
    return { ok: true, completed: done + 1, target: s2.sloganTarget };
  }

  submitAudienceSuggestion(playerId, text) {
    if ((this.phase !== "S2_Draw" && this.phase !== "S2_Slogans") || !this.stage2) {
      return { ok: false, error: "Suggestions not active" };
    }
    const clean = sanitizeText(text, MAX_SUGGESTION_LEN, false);
    if (!clean) return { ok: false, error: "Empty suggestion" };
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Unknown player" };
    this.stage2.audienceSuggestions.push({
      id: `sug_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      author: p.name,
      text: clean,
    });
    if (this.stage2.audienceSuggestions.length > 24) {
      this.stage2.audienceSuggestions.shift();
    }
    this.onChange({ checkpoint: false });
    return { ok: true };
  }

  _finishStage2Slogans() {
    const s2 = this.stage2;
    const finalists = this._activePlayers().map((p) => p.id);
    const dealt = dealStage2Hands({
      playerIds: finalists,
      drawings: s2.drawingsDeck,
      slogans: s2.slogansDeck,
      drawHandSize: s2.drawHandSize,
      sloganHandSize: s2.sloganHandSize,
      cannedDrawings: this.cannedDrawings,
      cannedSlogans: this.slogans,
      rng: this.rng,
    });

    for (const fd of dealt.fallbackDrawings) s2.drawingsDeck.push(fd);
    for (const fs of dealt.fallbackSlogans) s2.slogansDeck.push(fs);
    s2.dealtHands = dealt.hands;
    s2.assembledShirts.clear();

    this._enterPhase("S2_Assemble", this._dur(60, 90), () => this._finishStage2Assemble(), {
      type: "assemble",
      round: s2.round,
    });
  }

  submitStage2Shirt(playerId, { drawingId, sloganId, bg = null }) {
    if (this.phase !== "S2_Assemble" || !this.stage2) return { ok: false, error: "Not in assembly phase" };
    const p = this.players.get(playerId);
    if (!p || p.role !== "active") return { ok: false, error: "Not a finalist" };
    const s2 = this.stage2;
    if (s2.assembledShirts.has(playerId)) return { ok: false, error: "Shirt already locked in" };

    const hand = s2.dealtHands.get(playerId);
    if (!hand || !hand.drawingIds.includes(drawingId) || !hand.sloganIds.includes(sloganId)) {
      return { ok: false, error: "Selected drawing or slogan is not in your dealt hand" };
    }
    const drawing = s2.drawingsDeck.find((d) => d.id === drawingId);
    const slogan = s2.slogansDeck.find((s) => s.id === sloganId);
    if (!drawing || !slogan) return { ok: false, error: "Missing dealt item" };

    const shirtBg = typeof bg === "string" && /^#[0-9a-f]{6}$/i.test(bg) ? bg.toLowerCase() : drawing.bg;
    const shirt = {
      id: `sh2_${s2.round}_${playerId}`,
      designerId: playerId,
      artistId: drawing.artistId,
      authorId: slogan.authorId,
      cannedArt: drawing.canned,
      cannedSlogan: slogan.canned,
      bg: shirtBg,
      baseId: drawing.baseId,
      s: drawing.s,
      sloganText: slogan.text,
      wins: 0,
      censored: false,
    };
    s2.assembledShirts.set(playerId, shirt);
    s2.allGameShirts.push(shirt);

    // Remove used items from shared decks
    s2.drawingsDeck = s2.drawingsDeck.filter((d) => d.id !== drawingId);
    s2.slogansDeck = s2.slogansDeck.filter((s) => s.id !== sloganId);

    this.onCue({ type: "taskDone" });
    this.onChange({ checkpoint: false });

    if (s2.assembledShirts.size >= this._activePlayers().length) {
      this._finishStage2Assemble();
    } else {
      this._maybeTrimAfkTimer(s2.assembledShirts.size, this._activePlayers().length, () => this._finishStage2Assemble());
    }
    return { ok: true };
  }

  _finishStage2Assemble() {
    const s2 = this.stage2;
    // Auto-assemble fallback shirts for any finalist who timed out
    for (const p of this._activePlayers()) {
      if (!s2.assembledShirts.has(p.id)) {
        const hand = s2.dealtHands.get(p.id);
        const d = s2.drawingsDeck.find((x) => x.id === hand?.drawingIds[0]) || s2.drawingsDeck[0];
        const sl = s2.slogansDeck.find((x) => x.id === hand?.sloganIds[0]) || s2.slogansDeck[0];
        if (d && sl) {
          const shirt = {
            id: `sh2_${s2.round}_${p.id}`,
            designerId: p.id,
            artistId: d.artistId,
            authorId: sl.authorId,
            cannedArt: d.canned,
            cannedSlogan: sl.canned,
            bg: d.bg,
            baseId: d.baseId,
            s: d.s,
            sloganText: sl.text,
            wins: 0,
            censored: false,
          };
          s2.assembledShirts.set(p.id, shirt);
          s2.allGameShirts.push(shirt);
          s2.drawingsDeck = s2.drawingsDeck.filter((x) => x.id !== d.id);
          s2.slogansDeck = s2.slogansDeck.filter((x) => x.id !== sl.id);
        }
      }
    }

    const roundShirts = [...s2.assembledShirts.values()];
    if (!s2.smallClassic && s2.round === 0 && roundShirts.length > 16 && this.settings.crowdCutEnabled) {
      // 17..31 finalists: run 20s CrowdCut phone pairs to seed Top 16 across Gauntlets 1 & 2
      this._startCrowdCut(roundShirts);
      return;
    }

    if (!s2.smallClassic && s2.round === 0 && roundShirts.length > 8) {
      // 9..16 finalists: split evenly across Gauntlet 1 & Gauntlet 2
      const shuffled = shuffle(roundShirts, this.rng);
      const mid = Math.ceil(shuffled.length / 2);
      s2.queuedRound1Shirts = shuffled.slice(mid);
      this._startGauntlet(shuffled.slice(0, mid));
      return;
    }

    this._startGauntlet(roundShirts);
  }

  _startCrowdCut(roundShirts) {
    const s2 = this.stage2;
    const pairsByPlayer = new Map();
    const scoreByShirt = new Map(roundShirts.map((sh) => [sh.id, { wins: 0, shown: 0 }]));

    for (const p of this.players.values()) {
      const eligible = roundShirts.filter((sh) => sh.designerId !== p.id);
      const list = shuffle(eligible.length >= 2 ? eligible : roundShirts, this.rng);
      const pairs = [];
      for (let i = 0; i + 1 < list.length && pairs.length < 3; i += 2) {
        pairs.push([list[i].id, list[i + 1].id]);
      }
      pairsByPlayer.set(p.id, pairs);
    }

    s2.crowdCut = {
      shirts: roundShirts,
      pairsByPlayer,
      votesByPlayer: new Map(), // pid -> { pairIndex: winnerShirtId }
      scoreByShirt,
    };

    this._enterPhase("S2_CrowdCut", this._dur(20, 30), () => this._finishStage2CrowdCut(), {
      type: "crowdCut",
    });
  }

  submitCrowdCutVote(playerId, pairIndex, shirtId) {
    if (this.phase !== "S2_CrowdCut" || !this.stage2?.crowdCut) return { ok: false };
    const cc = this.stage2.crowdCut;
    const pairs = cc.pairsByPlayer.get(playerId);
    if (!pairs || !pairs[pairIndex] || !pairs[pairIndex].includes(shirtId)) {
      return { ok: false, error: "Invalid pair vote" };
    }
    let rec = cc.votesByPlayer.get(playerId);
    if (!rec) {
      rec = {};
      cc.votesByPlayer.set(playerId, rec);
    }
    rec[pairIndex] = shirtId;
    this.onCue({ type: "votePop" });
    this.onChange({ checkpoint: false });
    return { ok: true };
  }

  _finishStage2CrowdCut() {
    const s2 = this.stage2;
    const cc = s2.crowdCut;
    for (const rec of cc.votesByPlayer.values()) {
      for (const sid of Object.values(rec)) {
        const entry = cc.scoreByShirt.get(sid);
        if (entry) entry.wins++;
      }
    }
    const ranked = cc.shirts.slice().sort((a, b) => {
      const wa = cc.scoreByShirt.get(a.id)?.wins || 0;
      const wb = cc.scoreByShirt.get(b.id)?.wins || 0;
      return wb - wa;
    });
    const top16 = ranked.slice(0, 16);
    s2.queuedRound1Shirts = top16.slice(8);
    s2.crowdCut = null;
    this._startGauntlet(top16.slice(0, 8));
  }

  // ---------------------------------------------------------------------------
  // King-of-the-Hill Gauntlet Loop
  // ---------------------------------------------------------------------------
  _startGauntlet(shirts) {
    const s2 = this.stage2;
    const order = shuffle(shirts, this.rng);
    s2.gauntlet = {
      order,
      battleIndex: 0,
      lastWinnerShirt: null,
      currentStreak: 0,
      longestStreak: 0,
      longestStreakShirt: order[0] || null,
      fighters: null,
      votesFinalists: new Map(), // pid -> "left" | "right"
      votesAudience: new Map(),  // pid -> "left" | "right"
      lastResult: null,
    };

    if (order.length < 2) {
      if (order[0]) {
        s2.gauntlet.lastWinnerShirt = order[0];
        s2.gauntlet.longestStreakShirt = order[0];
      }
      this._finishGauntlet();
      return;
    }

    this._enterPhase("S2_GauntletIntro", this._dur(3), () => this._beginNextBattle(), {
      type: "gauntletIntro",
      round: s2.round,
    });
  }

  _beginNextBattle() {
    const g = this.stage2.gauntlet;
    if (g.order.length < 2) {
      this._finishGauntlet();
      return;
    }
    g.battleIndex += 1;
    g.fighters = { left: g.order[0], right: g.order[1] };
    g.votesFinalists.clear();
    g.votesAudience.clear();
    g.lastResult = null;

    this._enterPhase("S2_BattleIntro", this._dur(3.5), () => this._beginBattleVote(), {
      type: "battleIntro",
      round: this.stage2.round,
      battleIndex: g.battleIndex,
    });
  }

  _beginBattleVote() {
    const hasAudience = [...this.players.values()].some((p) => p.role === "audience");
    const normal = hasAudience ? 15 : 10;
    this._enterPhase("S2_BattleVote", this._dur(normal, 30), () => this._finishBattleVote(), {
      type: "battleVote",
      round: this.stage2.round,
    });
  }

  submitBattleVote(playerId, side) {
    if (this.phase !== "S2_BattleVote" || !this.stage2?.gauntlet) {
      return { ok: false, error: "Not in battle vote" };
    }
    if (side !== "left" && side !== "right") return { ok: false, error: "Invalid side" };
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: "Unknown player" };
    const g = this.stage2.gauntlet;
    const map = p.role === "active" ? g.votesFinalists : g.votesAudience;
    const prev = map.get(playerId);
    if (prev === side) return { ok: true, unchanged: true };
    if (!g.voteSwitches) g.voteSwitches = new Map();
    if (prev) {
      const sw = (g.voteSwitches.get(playerId) || 0) + 1;
      if (sw > 3) return { ok: false, error: "Vote locked for this battle" };
      g.voteSwitches.set(playerId, sw);
    }
    map.set(playerId, side);
    this.onCue({ type: "votePop", side });
    this.onChange({ checkpoint: false });

    const connectedFinalists = this._activePlayers().filter((pl) => pl.connected);
    const hasAudience = [...this.players.values()].some((pl) => pl.role === "audience" && pl.connected);
    if (connectedFinalists.length > 0 && g.votesFinalists.size >= connectedFinalists.length) {
      if (!hasAudience) {
        this._finishBattleVote();
      } else if (!this._earlyTimerHandle && !this.settings.fastTimers) {
        // DELAY_WAITING_FOR_AUDIENCE = 4000 ms stabilization window
        this._earlyTimerHandle = setTimeout(() => {
          if (this.phase === "S2_BattleVote" && !this.paused) this._finishBattleVote();
        }, 4000);
      }
    }
    return { ok: true };
  }

  censorActiveShirt(side) {
    if (!this.stage2?.gauntlet?.fighters) return { ok: false };
    const sh = this.stage2.gauntlet.fighters[side];
    if (!sh) return { ok: false };
    sh.censored = true;
    sh.sloganText = "LOVE ALWAYS WINS";
    sh.baseId = null;
    sh.s = [[2, 10, 60, 60, 260, 260], [2, 10, 260, 60, 60, 260]];
    this.onChange({ checkpoint: true });
    return { ok: true };
  }

  _finishBattleVote() {
    const s2 = this.stage2;
    const g = s2.gauntlet;
    let fLeft = 0;
    let fRight = 0;
    for (const s of g.votesFinalists.values()) {
      if (s === "left") fLeft++;
      else fRight++;
    }
    let aLeft = 0;
    let aRight = 0;
    for (const s of g.votesAudience.values()) {
      if (s === "left") aLeft++;
      else aRight++;
    }

    const fTotal = fLeft + fRight;
    const aTotal = aLeft + aRight;

    let leftScore;
    let rightScore;
    if (this.settings.balancedAudience && aTotal > 0 && fTotal > 0) {
      leftScore = (fLeft / fTotal) * 50 + (aLeft / aTotal) * 50;
      rightScore = (fRight / fTotal) * 50 + (aRight / aTotal) * 50;
    } else {
      leftScore = fLeft + aLeft;
      rightScore = fRight + aRight;
    }

    const totalScore = leftScore + rightScore;
    let leftPct = totalScore > 0 ? Math.round((leftScore / totalScore) * 100) : 50;
    let rightPct = totalScore > 0 ? 100 - leftPct : 50;

    let isTie = false;
    let winnerSide;
    if (Math.abs(leftScore - rightScore) < 1e-6) {
      isTie = true;
      // Exact PP3 tie-break: defending Left incumbent wins; Match 1 uses 50/50 coin flip
      if (g.lastWinnerShirt && g.lastWinnerShirt.id === g.fighters.left.id) {
        winnerSide = "left";
      } else {
        winnerSide = this.rng() < 0.5 ? "left" : "right";
      }
      leftPct = 50;
      rightPct = 50;
    } else {
      winnerSide = leftScore > rightScore ? "left" : "right";
    }

    const loserSide = winnerSide === "left" ? "right" : "left";
    const winShirt = g.fighters[winnerSide];
    const loseShirt = g.fighters[loserSide];

    // Shirtality check: >= 5 finalist votes, 100% finalist votes, >= 50% audience votes
    const fWin = winnerSide === "left" ? fLeft : fRight;
    const aWin = winnerSide === "left" ? aLeft : aRight;
    const isShirtality =
      !isTie &&
      fTotal >= 5 &&
      fWin === fTotal &&
      (aTotal === 0 || aWin >= aTotal / 2);

    if (g.lastWinnerShirt && g.lastWinnerShirt.id === winShirt.id) {
      g.currentStreak += 1;
    } else {
      g.currentStreak = 1;
      g.lastWinnerShirt = winShirt;
    }
    if (g.currentStreak > g.longestStreak) {
      g.longestStreak = g.currentStreak;
      g.longestStreakShirt = winShirt;
    }
    winShirt.wins += 1;

    if (isShirtality) {
      const designer = this.players.get(winShirt.designerId);
      if (designer) designer.stats.shirtalities += 1;
    }

    // Splice loser out; winner stays on stage (always index 0)
    const loseOrderIdx = loserSide === "left" ? 0 : 1;
    g.order.splice(loseOrderIdx, 1);

    g.lastResult = {
      winnerSide,
      loserSide,
      winShirt,
      loseShirt,
      leftPct,
      rightPct,
      fLeft,
      fRight,
      aLeft,
      aRight,
      isTie,
      isShirtality,
      streak: g.currentStreak,
    };

    this._enterPhase("S2_BattleResult", this._dur(5), () => this._afterBattleResult(), {
      type: "battleResult",
      isShirtality,
      winnerSide,
    });
  }

  _afterBattleResult() {
    const g = this.stage2.gauntlet;
    if (g.order.length >= 2) {
      this._beginNextBattle();
    } else {
      this._finishGauntlet();
    }
  }

  _finishGauntlet() {
    const s2 = this.stage2;
    const g = s2.gauntlet;
    const gauntletWinner = g.lastWinnerShirt || g.order[0] || null;
    const streakWinner = g.longestStreakShirt || gauntletWinner;

    if (gauntletWinner) {
      const d = this.players.get(gauntletWinner.designerId);
      if (d) d.stats.roundsWon += 1;
    }
    if (streakWinner) {
      const d = this.players.get(streakWinner.designerId);
      if (d) d.stats.streaksWon += 1;
    }

    if (s2.round < 2) {
      if (gauntletWinner && !s2.finalists.some((x) => x.id === gauntletWinner.id)) {
        s2.finalists.push(gauntletWinner);
      }
      if (streakWinner && !s2.finalists.some((x) => x.id === streakWinner.id)) {
        s2.finalists.push(streakWinner);
      }
    }

    s2.roundSummary = {
      round: s2.round,
      gauntletWinner,
      streakWinner,
      longestStreak: g.longestStreak,
    };

    if (s2.round === 2) {
      this._finishStage2Game(gauntletWinner);
      return;
    }

    this._enterPhase("S2_RoundEnding", this._dur(6), () => this._afterRoundEnding(), {
      type: "roundEnding",
      round: s2.round,
    });
  }

  _afterRoundEnding() {
    const s2 = this.stage2;
    if (s2.round === 0) {
      s2.round = 1;
      if (!s2.smallClassic && Array.isArray(s2.queuedRound1Shirts) && s2.queuedRound1Shirts.length >= 2) {
        const q = s2.queuedRound1Shirts;
        s2.queuedRound1Shirts = null;
        this._startGauntlet(q);
      } else {
        this._beginStage2Draw();
      }
      return;
    }
    if (s2.round === 1) {
      s2.round = 2;
      this._startGauntlet(s2.finalists.slice());
    }
  }

  _finishStage2Game(championShirt) {
    const s2 = this.stage2;
    s2.champion = championShirt;
    if (championShirt) {
      const designer = this.players.get(championShirt.designerId);
      if (designer) {
        designer.points += 3;
        designer.stats.gamesWon += 1;
      }
      if (!championShirt.cannedArt && championShirt.artistId) {
        const artist = this.players.get(championShirt.artistId);
        if (artist) artist.points += 1;
      }
      if (!championShirt.cannedSlogan && championShirt.authorId) {
        const author = this.players.get(championShirt.authorId);
        if (author) author.points += 1;
      }
    }
    this._updateLeaderboard();
    this._enterPhase("S2_GameEnding", this._dur(8), () => this._enterPostGame(), {
      type: "gameEnding",
    });
  }

  _enterPostGame() {
    this._enterPhase("PostGame", null, null, { type: "postGame" });
  }

  _updateLeaderboard() {
    this.leaderboard = [...this.players.values()]
      .filter((p) => p.points > 0 || p.stats.roundsWon > 0 || p.stats.shirtalities > 0)
      .sort((a, b) => b.points - a.points || b.stats.gamesWon - a.stats.gamesWon || b.stats.roundsWon - a.stats.roundsWon)
      .slice(0, 16)
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        avatarHash: p.avatarHash,
        accentColor: p.accentColor,
        points: p.points,
        ...p.stats,
      }));
  }

  // ---------------------------------------------------------------------------
  // Projected Views (Zero Full-State Fan-Out)
  // ---------------------------------------------------------------------------
  _playerBadge(pid) {
    const p = this.players.get(pid);
    if (!p) return { id: null, name: "Canned Dojo", avatarId: "baku", avatarHash: null, accentColor: "#72C8FF" };
    return {
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      avatarHash: p.avatarHash,
      accentColor: p.accentColor,
      role: p.role,
      isVIP: p.isVIP,
      connected: p.connected,
      points: p.points,
    };
  }

  getScreenView(meta = {}) {
    const active = this._activePlayers();
    const audienceCount = [...this.players.values()].filter((p) => p.role === "audience").length;
    const base = {
      roomCode: this.roomCode,
      phase: this.phase,
      phaseId: this.phaseId,
      endsAtMs: this.endsAtMs,
      paused: this.paused,
      hurryUp: this.hurryUp,
      tutorialOverlay: this.tutorialOverlay,
      totalPlayers: this.players.size,
      activeCount: active.length,
      audienceCount,
      joinUrl: meta.joinUrl || "",
      qrSvg: meta.qrSvg || "",
    };

    if (this.phase === "Lobby") {
      base.lobbyPlayers = this.playerOrder
        .slice(-48)
        .map((id) => this._playerBadge(id));
      return base;
    }

    if (this.phase.startsWith("Stage1_") && this.stage1) {
      const s1 = this.stage1;
      const votableCount = [...s1.ballots.values()].filter((b) => b.status === "VOTABLE").length;
      let votesIn = 0;
      for (const b of s1.ballots.values()) votesIn += b.votes.size;
      base.stage1 = {
        wave: s1.wave,
        groupCount: s1.groups.length,
        submittedCount: s1.shirts.size,
        activeCount: active.length,
        votableCount,
        votesIn,
        runoffCount: s1.runoffBallots.size,
        spotlightShirts: s1.spotlightShirts.slice(0, 24),
        waveWinners: s1.waveWinners.slice(0, 32),
      };
      return base;
    }

    if (this.phase === "Stage2_Transition") {
      base.finalists = active.map((p) => this._playerBadge(p.id));
      return base;
    }

    if (this.stage2) {
      const s2 = this.stage2;
      base.stage2 = {
        round: s2.round,
        finalistBadges: active.map((p) => {
          const badge = this._playerBadge(p.id);
          if (this.phase === "S2_Draw") badge.done = (s2.drawProgress.get(p.id) || 0) >= s2.drawTarget;
          else if (this.phase === "S2_Slogans") badge.done = (s2.sloganProgress.get(p.id) || 0) >= s2.sloganTarget;
          else if (this.phase === "S2_Assemble") badge.done = s2.assembledShirts.has(p.id);
          return badge;
        }),
        suggestions: s2.audienceSuggestions.slice(-8),
      };
      if (s2.gauntlet) {
        const g = s2.gauntlet;
        base.stage2.gauntlet = {
          battleIndex: g.battleIndex,
          remainingCount: g.order.length,
          streak: g.currentStreak,
          fighters: g.fighters
            ? {
                left: {
                  ...g.fighters.left,
                  designer: this._playerBadge(g.fighters.left.designerId),
                },
                right: {
                  ...g.fighters.right,
                  designer: this._playerBadge(g.fighters.right.designerId),
                },
              }
            : null,
          voteCount: g.votesFinalists.size + g.votesAudience.size,
          finalistVoteCount: g.votesFinalists.size,
          audienceVoteCount: g.votesAudience.size,
          result: g.lastResult
            ? {
                ...g.lastResult,
                winDesigner: this._playerBadge(g.lastResult.winShirt.designerId),
                winArtist: this._playerBadge(g.lastResult.winShirt.artistId),
                winAuthor: this._playerBadge(g.lastResult.winShirt.authorId),
              }
            : null,
        };
      }
      if (s2.roundSummary) {
        base.stage2.roundSummary = {
          round: s2.roundSummary.round,
          longestStreak: s2.roundSummary.longestStreak,
          gauntletWinner: s2.roundSummary.gauntletWinner
            ? {
                ...s2.roundSummary.gauntletWinner,
                designer: this._playerBadge(s2.roundSummary.gauntletWinner.designerId),
              }
            : null,
          streakWinner: s2.roundSummary.streakWinner
            ? {
                ...s2.roundSummary.streakWinner,
                designer: this._playerBadge(s2.roundSummary.streakWinner.designerId),
              }
            : null,
        };
      }
      if (s2.champion) {
        base.stage2.champion = {
          ...s2.champion,
          designer: this._playerBadge(s2.champion.designerId),
          artist: this._playerBadge(s2.champion.artistId),
          author: this._playerBadge(s2.champion.authorId),
        };
      }
      if (this.phase === "S2_RoundEnding") {
        base.stage2.leaderboard = this.leaderboard;
      }
      if (this.phase === "PostGame") {
        base.stage2.gallery = s2.allGameShirts
          .slice()
          .sort((a, b) => b.wins - a.wins)
          .slice(0, 12)
          .map((sh) => ({ ...sh, designer: this._playerBadge(sh.designerId) }));
        base.stage2.leaderboard = this.leaderboard;
      }
    }
    return base;
  }

  getPlayerView(playerId) {
    const p = this.players.get(playerId);
    if (!p) return null;
    const activeCount = this._activePlayers().length;
    const view = {
      roomCode: this.roomCode,
      phase: this.phase,
      phaseId: this.phaseId,
      endsAtMs: this.endsAtMs,
      paused: this.paused,
      hurryUp: this.hurryUp,
      player: this._playerBadge(playerId),
      activeCount,
      totalPlayers: this.players.size,
    };

    if (this.phase === "Lobby") {
      view.canStart = p.isVIP && activeCount >= 3;
      return view;
    }

    if (this.phase.startsWith("Stage1_") && this.stage1) {
      const s1 = this.stage1;
      if (this.phase === "Stage1_CreateShirt") {
        if (p.role !== "active") {
          view.spectating = true;
          return view;
        }
        view.submitted = s1.shirts.has(playerId);
        view.dealtTemplates = s1.dealtTemplates.get(playerId) || [];
        view.dealtSlogans = (s1.dealtSlogans.get(playerId) || []).map((sid) => ({
          id: sid,
          text: this.slogans[sid],
        }));
      } else if (this.phase === "Stage1_Voting") {
        const vg = p.role === "audience" ? -1 : s1.playerGroup.get(playerId);
        const targetId = s1.voterTarget.get(vg);
        const ballot = targetId !== undefined ? s1.ballots.get(targetId) : null;
        view.ballot = ballot && ballot.status === "VOTABLE"
          ? {
              groupId: ballot.groupId,
              votedShirtId: ballot.votes.get(playerId) || null,
              entries: ballot.entries.map((e) => ({
                id: e.id,
                bg: e.bg,
                baseId: e.baseId,
                s: e.s,
                sloganText: e.sloganText,
              })),
            }
          : null;
      } else if (this.phase === "Stage1_Runoff") {
        const vg = p.role === "audience" ? -1 : s1.playerGroup.get(playerId);
        const targetId = s1.voterTarget.get(vg);
        const runoff = targetId !== undefined ? s1.runoffBallots.get(targetId) : null;
        const ballot = targetId !== undefined ? s1.ballots.get(targetId) : null;
        view.runoff = runoff && ballot
          ? {
              votedShirtId: runoff.votes.get(playerId) || null,
              entries: ballot.entries
                .filter((e) => runoff.tiedShirtIds.includes(e.id))
                .map((e) => ({ id: e.id, bg: e.bg, baseId: e.baseId, s: e.s, sloganText: e.sloganText })),
            }
          : null;
      } else if (this.phase === "Stage1_WaveResults") {
        view.survived = p.role === "active";
      }
      return view;
    }

    if (this.stage2) {
      const s2 = this.stage2;
      view.round = s2.round;
      if (this.phase === "S2_Draw") {
        view.drawDone = s2.drawProgress.get(playerId) || 0;
        view.drawTarget = s2.drawTarget;
      } else if (this.phase === "S2_Slogans") {
        view.sloganDone = s2.sloganProgress.get(playerId) || 0;
        view.sloganTarget = s2.sloganTarget;
        view.dealtSlogans = s2.dealtSloganChoices.get(playerId) || [];
      } else if (this.phase === "S2_Assemble") {
        if (p.role === "active") {
          const hand = s2.dealtHands.get(playerId);
          view.assembled = s2.assembledShirts.has(playerId);
          view.hand = hand
            ? {
                drawings: hand.drawingIds
                  .map((id) => s2.drawingsDeck.find((d) => d.id === id))
                  .filter(Boolean),
                slogans: hand.sloganIds
                  .map((id) => s2.slogansDeck.find((s) => s.id === id))
                  .filter(Boolean),
              }
            : null;
        }
      } else if (this.phase === "S2_CrowdCut" && s2.crowdCut) {
        const pairs = s2.crowdCut.pairsByPlayer.get(playerId) || [];
        const voted = s2.crowdCut.votesByPlayer.get(playerId) || {};
        view.crowdCutPairs = pairs.map(([lid, rid], idx) => ({
          pairIndex: idx,
          votedShirtId: voted[idx] || null,
          left: s2.crowdCut.shirts.find((x) => x.id === lid),
          right: s2.crowdCut.shirts.find((x) => x.id === rid),
        }));
      } else if (this.phase === "S2_BattleVote" && s2.gauntlet?.fighters) {
        const g = s2.gauntlet;
        view.battle = {
          left: {
            id: g.fighters.left.id,
            bg: g.fighters.left.bg,
            baseId: g.fighters.left.baseId,
            s: g.fighters.left.s,
            sloganText: g.fighters.left.sloganText,
          },
          right: {
            id: g.fighters.right.id,
            bg: g.fighters.right.bg,
            baseId: g.fighters.right.baseId,
            s: g.fighters.right.s,
            sloganText: g.fighters.right.sloganText,
          },
          votedSide: p.role === "active"
            ? g.votesFinalists.get(playerId) || null
            : g.votesAudience.get(playerId) || null,
        };
      } else if (this.phase === "PostGame") {
        const own = s2.allGameShirts
          .filter((sh) => sh.designerId === playerId || sh.artistId === playerId || sh.authorId === playerId)
          .sort((a, b) => b.wins - a.wins);
        view.favoriteShirt = own[0] || s2.champion || s2.allGameShirts[0] || null;
      }
    }
    return view;
  }

  getHostView() {
    const selfies = [];
    const players = [];
    for (const id of this.playerOrder) {
      const p = this.players.get(id);
      if (!p) continue;
      players.push(this._playerBadge(id));
      if (p.avatarHash) {
        selfies.push({ playerId: p.id, name: p.name, avatarHash: p.avatarHash, avatarId: p.avatarId });
      }
    }
    const f = this.stage2?.gauntlet?.fighters || null;
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      phaseId: this.phaseId,
      paused: this.paused,
      hurryUp: this.hurryUp,
      tutorialOverlay: this.tutorialOverlay,
      endsAtMs: this.endsAtMs,
      totalPlayers: this.players.size,
      connectedCount: [...this.players.values()].filter((pl) => pl.connected).length,
      offlineCount: [...this.players.values()].filter((pl) => !pl.connected).length,
      activeCount: this._activePlayers().length,
      settings: this.settings,
      selfies,
      players,
      canCensor: Boolean(
        (this.phase === "S2_BattleIntro" || this.phase === "S2_BattleVote" || this.phase === "S2_BattleResult") && f
      ),
      battleFighters: f
        ? {
            left: { ...f.left, designerName: this.players.get(f.left.designerId)?.name || "Dojo" },
            right: { ...f.right, designerName: this.players.get(f.right.designerId)?.name || "Dojo" },
          }
        : null,
      leftCensored: Boolean(f?.left?.censored),
      rightCensored: Boolean(f?.right?.censored),
    };
  }

  exportCheckpoint() {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      phaseId: this.phaseId,
      settings: this.settings,
      vipPlayerId: this.vipPlayerId,
      playerOrder: this.playerOrder,
      players: [...this.players.values()],
      leaderboard: this.leaderboard,
    };
  }
}
