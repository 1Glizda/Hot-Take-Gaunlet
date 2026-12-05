import {
  loadShirtAssets,
  renderAvatarMedallion,
  renderShirt,
} from "../shared/shirt-renderer.mjs";
import { mountDojoFx } from "../shared/dojo-fx.mjs";
import { applyBg, bgKey } from "../shared/bg-scenes.mjs";
import { DEMO, demoSocket } from "../shared/demo-socket.mjs";
import { DojoAudio } from "./audio.js";

const stageEl = document.getElementById("stage");
const bgLayer = document.getElementById("bg-layer");
const titleSafe = document.getElementById("title-safe");

const screenControls = document.getElementById("screen-controls");
let controlsIdleTimer = null;
function wakeControls() {
  screenControls.classList.remove("is-idle");
  clearTimeout(controlsIdleTimer);
  controlsIdleTimer = setTimeout(() => screenControls.classList.add("is-idle"), 3000);
}
for (const ev of ["pointermove", "pointerdown", "keydown"]) window.addEventListener(ev, wakeControls, { passive: true });
wakeControls();
const roomBug = document.getElementById("room-bug");
const bugQr = document.getElementById("bug-qr");
const bugCode = document.getElementById("bug-code");
const smokeWipe = document.getElementById("smoke-wipe");
const flashFx = document.getElementById("flash-fx");
const audioGate = document.getElementById("audio-gate");
const btnEnterDojo = document.getElementById("btn-enter-dojo");
const reactionLayer = document.getElementById("reaction-layer");
const challengerToast = document.getElementById("challenger-toast");
const tutorialOverlay = document.getElementById("tutorial-overlay");
const tutorialFrame = document.getElementById("tutorial-frame");
const btnScrTutorial = document.getElementById("btn-scr-tutorial");
const btnScrMute = document.getElementById("btn-scr-mute");
const btnScrFs = document.getElementById("btn-scr-fs");
const btnCloseTut = document.getElementById("btn-close-tut");

let localTutorialOpen = false;

const audio = new DojoAudio("./assets/audio/audio-manifest.json");
const dojoFx = mountDojoFx(document.getElementById("dojo-fx-canvas"));

let ws = null;
let screenState = null;
let lastPhaseId = -1;
let timerInterval = null;
let crowdCycleInterval = null;
let s1RotateInterval = null;
let s1SpotPage = 0;
let crowdPage = 0;
let lastTickSec = -1;
let lastChallengerAt = 0;
let challengerHideTimer = null;
let tutorialOpen = false;

function fitStage() {
  const vw = window.visualViewport?.width || window.innerWidth;
  const vh = window.visualViewport?.height || window.innerHeight;
  if (vw >= 960 && vh >= 540) {
    stageEl.style.width = `${Math.round(vw)}px`;
    stageEl.style.height = `${Math.round(vh)}px`;
    stageEl.style.setProperty("--stage-scale", "scale(1)");
    stageEl.style.transform = "none";
  } else {
    stageEl.style.width = "1280px";
    stageEl.style.height = "720px";
    const scale = Math.min(vw / 1280, vh / 720);
    stageEl.style.setProperty("--stage-scale", `scale(${scale})`);
    stageEl.style.transform = `scale(${scale})`;
  }
}
window.addEventListener("resize", fitStage);
window.addEventListener("orientationchange", fitStage);
window.visualViewport?.addEventListener("resize", fitStage);
fitStage();

btnEnterDojo.addEventListener("click", () => {
  audio.unlock();
  audioGate.hidden = true;
  if (screenState) syncMusicForPhase(screenState);
});

function syncScreenControls() {
  if (btnScrMute) {
    btnScrMute.textContent = audio.muted ? "MUTED" : "SOUND ON";
    btnScrMute.classList.toggle("is-muted", Boolean(audio.muted));
  }
  if (btnScrFs) {
    btnScrFs.textContent = document.fullscreenElement ? "EXIT FS" : "FULLSCREEN";
  }
  const tutOpen = Boolean(localTutorialOpen || screenState?.tutorialOverlay);
  if (btnScrTutorial) {
    btnScrTutorial.classList.toggle("is-active", tutOpen);
  }
}

function setLocalTutorial(open) {
  localTutorialOpen = Boolean(open);
  const wantTut = Boolean(localTutorialOpen || screenState?.tutorialOverlay);
  if (wantTut !== tutorialOpen) {
    tutorialOpen = wantTut;
    tutorialOverlay.hidden = !wantTut;
    if (wantTut) {
      audio.stopMusic();
      tutorialFrame.src = "./tutorial/";
    } else {
      tutorialFrame.src = "about:blank";
      if (screenState) syncMusicForPhase(screenState);
    }
  }
  syncScreenControls();
}

btnScrMute?.addEventListener("click", () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  syncScreenControls();
});
btnScrFs?.addEventListener("click", () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});
btnScrTutorial?.addEventListener("click", () => setLocalTutorial(!localTutorialOpen));
btnCloseTut?.addEventListener("click", () => setLocalTutorial(false));
document.addEventListener("fullscreenchange", syncScreenControls);

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && localTutorialOpen) {
    setLocalTutorial(false);
    return;
  }
  if (e.key === "m" || e.key === "M") {
    audio.setMuted(!audio.muted);
    syncScreenControls();
  }
  if (e.key === "f" || e.key === "F") {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  }
});
syncScreenControls();

function getBasePathPrefix() {
  const p = window.location.pathname;
  const idx = p.indexOf("/screen");
  return idx >= 0 ? p.slice(0, idx) : "";
}

function triggerWipe() {
  smokeWipe.classList.remove("active");
  void smokeWipe.offsetWidth;
  smokeWipe.classList.add("active");
}

function triggerFlashAndShake() {
  flashFx.classList.remove("active");
  stageEl.classList.remove("shake");
  void flashFx.offsetWidth;
  flashFx.classList.add("active");
  stageEl.classList.add("shake");
}

function connectWs() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const base = getBasePathPrefix();
  ws = DEMO ? demoSocket() : new WebSocket(`${proto}//${window.location.host}${base}/ws?role=screen`);
  ws.addEventListener("message", async (ev) => {
    let raw = ev.data;
    if (raw instanceof Blob) raw = await raw.text();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "screen_state") {
      handleCues(msg.cues || []);
      renderState(msg.state);
    }
  });
  ws.addEventListener("close", () => setTimeout(connectWs, 1200));
}

const SCREEN_REACT = {
  fire: { label: "HYPE", color: "#fb7185", emoji: "🔥" },
  laugh: { label: "HAHA", color: "#ffd23f", emoji: "😂" },
  ko: { label: "K.O.", color: "#f32938", emoji: "💀" },
  clap: { label: "BRAVO", color: "#b8ff61", emoji: "👏" },
  wow: { label: "GENIAL", color: "#8ff8ff", emoji: "🤯" },
  boo: { label: "NOPE", color: "#fda4af", emoji: "👎" },
};

let lastReactSfxAt = 0;

function spawnFloatingReaction(kind, senderName = "") {
  if (!reactionLayer) return;
  if (reactionLayer.children.length >= 16) {
    reactionLayer.firstElementChild?.remove();
  }
  const meta = SCREEN_REACT[kind] || SCREEN_REACT.fire;
  const el = document.createElement("div");
  el.className = "float-react";
  el.style.setProperty("--rc", meta.color);
  const pct = 8 + Math.random() * 76;
  el.style.left = `${pct.toFixed(1)}%`;
  el.style.setProperty("--hx1", `${Math.round((Math.random() - 0.5) * 34)}px`);
  el.style.setProperty("--hx2", `${Math.round((Math.random() - 0.5) * 44)}px`);
  el.innerHTML = `<span class="r-em" aria-hidden="true">${meta.emoji}</span><span>${meta.label}</span>`;
  if (senderName) {
    const who = document.createElement("span");
    who.className = "r-who";
    who.textContent = senderName; // player-chosen text: never via innerHTML
    el.appendChild(who);
  }
  reactionLayer.appendChild(el);
  setTimeout(() => el.remove(), 1950);

  const now = performance.now();
  if (now - lastReactSfxAt > 180) {
    lastReactSfxAt = now;
    audio.playSfx("votePop", { cooldownMs: 180, gain: 0.55 });
  }
  dojoFx.burst(pct / 100 + 0.04, 0.93, meta.color);
}

function showChallengerToast(player) {
  if (!challengerToast || !player || screenState?.phase !== "Lobby") return;
  const now = performance.now();
  if (now - lastChallengerAt < 2000) return;
  lastChallengerAt = now;
  challengerToast.innerHTML = "";
  challengerToast.appendChild(renderAvatarMedallion(player, { assetBase: "./assets", size: 42, apiBase: "." }));
  const txt = document.createElement("div");
  txt.innerHTML = `<div class="challenger-kicker">NEW CHALLENGER!</div><div class="challenger-name">${player.name}</div>`;
  challengerToast.appendChild(txt);
  challengerToast.hidden = false;
  clearTimeout(challengerHideTimer);
  challengerHideTimer = setTimeout(() => {
    challengerToast.hidden = true;
  }, 2400);
}

function handleCues(cues) {
  if (!Array.isArray(cues) || cues.length === 0) return;
  // Deduplicate high-frequency crowd cues per broadcast tick to prevent stacked clipping
  const seen = new Set();
  for (const c of cues) {
    if (!c || !c.type) continue;
    if (c.type === "reaction") {
      spawnFloatingReaction(c.emoji, c.senderName);
      continue;
    }
    if (c.type === "hurryUp") {
      audio.playSfx("timerWarn", { cooldownMs: 800, gain: 0.9 });
      continue;
    }
    if (c.type === "joinPop" || c.type === "taskDone" || c.type === "votePop") {
      if (seen.has(c.type)) continue;
      seen.add(c.type);
    }
    if (c.type === "joinPop") {
      audio.playSfx("joinPop", { cooldownMs: 180, gain: 0.75 });
      if (c.player) showChallengerToast(c.player);
    } else if (c.type === "taskDone") audio.playSfx("taskDone", { cooldownMs: 220, gain: 0.7 });
    else if (c.type === "votePop") audio.playSfx("votePop", { cooldownMs: 160, gain: 0.65 });
    else if (c.type === "battleIntro") audio.playSfx("shirtFlyIn", { cooldownMs: 300, gain: 0.85 });
    else if (c.type === "battleVote") {
      audio.playSfx("lightningStrike", { cooldownMs: 600, gain: 0.78 });
      audio.playSfx("hostFight", { cooldownMs: 800, gain: 0.85, delayMs: 200 });
    } else if (c.type === "battleResult") {
      if (c.isShirtality) {
        audio.playSfx("shirtality", { cooldownMs: 800, gain: 0.85 });
      } else {
        audio.playSfx("shirtSlice", { cooldownMs: 500, gain: 0.8 });
        audio.playSfx("matchWin", { cooldownMs: 600, gain: 0.85, delayMs: 180 });
      }
    } else if (c.type === "roundEnding") {
      // Play musical bumpers on the music bus so they cleanly replace battle music
      audio.playMusic("roundWinBumper", false);
    } else if (c.type === "gameEnding") {
      audio.playMusic("finalWinBumper", false);
    }
  }
}

function syncMusicForPhase(st) {
  if (st.phase === "Lobby") audio.playMusic("lobbyLoop", true);
  else if (
    st.phase.includes("Create") ||
    st.phase === "Stage1_Voting" ||
    st.phase === "Stage1_Runoff" ||
    st.phase === "S2_Draw" ||
    st.phase === "S2_Slogans" ||
    st.phase === "S2_Assemble" ||
    st.phase === "S2_CrowdCut"
  ) {
    audio.playMusic("createLoops", true);
  } else if (st.phase === "S2_BattleVote" || st.phase === "S2_BattleIntro" || st.phase === "S2_GauntletIntro") {
    // Use upbeat Tee K.O. Theme for Round 1-2 battles & Final Battle Loop for Round 3 (avoids eerie quiet ambient bed)
    audio.playMusic(st.stage2?.round === 2 ? "finalBattleLoop" : "themeLoop", true);
  } else if (st.phase === "PostGame") {
    audio.playMusic("postGameLoop", true);
  }
}

function setBackgroundForPhase(st) {
  let img = "./assets/backgrounds/lobby.webp";
  let isArena = false;
  if (st.phase === "Stage1_Intro" || st.phase === "Stage1_CreateShirt") {
    img = "./assets/backgrounds/biome-sakura.webp";
  } else if (st.phase === "Stage1_Voting" || st.phase === "Stage1_Runoff" || st.phase === "Stage1_WaveResults") {
    img = "./assets/backgrounds/biome-swamp.webp";
  } else if (st.phase === "S2_Intro" || st.phase === "Stage2_Transition") {
    img = "./assets/backgrounds/intro-island.webp";
  } else if (st.phase === "S2_Draw") {
    img = st.stage2?.round === 1 ? "./assets/backgrounds/biome-jungle.webp" : "./assets/backgrounds/biome-snow.webp";
  } else if (st.phase === "S2_Slogans") {
    img = "./assets/backgrounds/biome-jungle.webp";
  } else if (st.phase === "S2_Assemble" || st.phase === "S2_CrowdCut") {
    img = "./assets/backgrounds/biome-spirit.webp";
  } else if (st.phase.startsWith("S2_Battle") || st.phase === "S2_GauntletIntro" || st.phase === "S2_RoundEnding") {
    const r = (st.stage2?.round || 0) + 1;
    img = `./assets/backgrounds/arena-r${Math.min(3, r)}.webp`;
    isArena = true;
  } else if (st.phase === "PostGame" || st.phase === "S2_GameEnding") {
    img = "./assets/backgrounds/postgame.webp";
  }
  bgLayer.classList.toggle("arena-mode", isArena);
  if (bgLayer.dataset.bg !== bgKey(img)) applyBg(bgLayer, img);
  dojoFx.setMood(
    isArena ? "arena" : img.includes("snow") ? "snow" : (img.includes("swamp") || img.includes("jungle") || img.includes("spirit")) ? "jade" : "sakura"
  );
}

function mountTimerBadge(elId = "screen-timer") {
  clearInterval(timerInterval);
  lastTickSec = -1;
  const tick = () => {
    const el = document.getElementById(elId);
    if (!el || !screenState) return;
    if (!screenState.endsAtMs || screenState.paused) {
      el.textContent = screenState.paused ? "PAUSED" : "--";
      el.classList.remove("urgent");
      return;
    }
    const rem = Math.max(0, Math.ceil((screenState.endsAtMs - Date.now()) / 1000));
    el.textContent = screenState.hurryUp ? `${rem}s!` : `${rem}s`;
    el.classList.toggle("urgent", rem <= 5 || Boolean(screenState.hurryUp));
    if (rem >= 1 && rem <= 5 && rem !== lastTickSec) {
      lastTickSec = rem;
      audio.playSfx("timerTick", { cooldownMs: 650, gain: 0.72 });
    }
  };
  tick();
  timerInterval = setInterval(tick, 200);
}

function renderState(st) {
  if (!st) return;
  const phaseChanged = st.phaseId !== lastPhaseId;
  screenState = st;

  // Toggle In-Screen 1080p Tutorial Overlay cleanly from Host Control or Screen Button
  const wantTut = Boolean(st.tutorialOverlay || localTutorialOpen);
  if (wantTut !== tutorialOpen) {
    tutorialOpen = wantTut;
    tutorialOverlay.hidden = !wantTut;
    if (wantTut) {
      audio.stopMusic();
      tutorialFrame.src = "./tutorial/";
    } else {
      tutorialFrame.src = "about:blank";
      syncMusicForPhase(st);
    }
  }
  syncScreenControls();

  if (phaseChanged) {
    lastPhaseId = st.phaseId;
    clearInterval(crowdCycleInterval);
    clearInterval(s1RotateInterval);
    s1SpotPage = 0;
    if (st.phase !== "Lobby" && challengerToast) challengerToast.hidden = true;
    triggerWipe();
    setBackgroundForPhase(st);
    if (!tutorialOpen) syncMusicForPhase(st);
  }

  roomBug.hidden = st.phase === "Lobby";
  if (bugQr && bugQr.dataset.qr !== (st.qrSvg || "")) {
    bugQr.dataset.qr = st.qrSvg || "";
    bugQr.innerHTML = st.qrSvg || "";
  }
  bugCode.textContent = st.roomCode || "";

  if (st.phase === "Lobby") return renderLobby(st, phaseChanged);
  if (st.phase.startsWith("Stage1_")) return renderStage1(st, phaseChanged);
  if (st.phase === "Stage2_Transition") return renderStage2Transition(st);
  if (
    st.phase === "S2_Intro" ||
    st.phase === "S2_Draw" ||
    st.phase === "S2_Slogans" ||
    st.phase === "S2_Assemble" ||
    st.phase === "S2_CrowdCut"
  ) {
    return renderStage2Creation(st);
  }
  if (st.phase === "S2_GauntletIntro") return renderGauntletIntro(st);
  if (st.phase === "S2_BattleIntro" || st.phase === "S2_BattleVote") return renderBattle(st, phaseChanged);
  if (st.phase === "S2_BattleResult") return renderBattleResult(st, phaseChanged);
  if (st.phase === "S2_RoundEnding") return renderRoundEnding(st);
  if (st.phase === "S2_GameEnding") return renderGameEnding(st);
  if (st.phase === "PostGame") return renderPostGame(st);
}

// ---------------------------------------------------------------------------
// Lobby Screen (QR + Live 150-Player 6x5 Dojo Crowd Wall)
// ---------------------------------------------------------------------------
function renderLobby(st, phaseChanged) {
  if (phaseChanged || !document.getElementById("crowd-wall")) {
    titleSafe.innerHTML = `
      <div class="lobby-grid">
        <div class="lobby-left">
          <h1 class="hero-display">TEE K.O.</h1>
          <div class="qr-card">
            <div class="qr-white">${st.qrSvg || ""}</div>
            <div class="qr-info">
              <div style="font-size:13px;font-weight:800;letter-spacing:0.06em;color:var(--ink-muted);">SCAN TO JOIN</div>
              <div style="font-size:13px;font-weight:800;letter-spacing:0.06em;color:var(--ink-muted);margin-top:10px;">ROOM CODE</div>
              <div class="room-code-big">${st.roomCode}</div>
            </div>
          </div>
          <div class="player-counter-pill">
            <span id="lobby-count" style="color:var(--round2-lime);">${st.totalPlayers}</span>
            <span>PLAYERS IN THE DOJO</span>
          </div>
        </div>
        <div class="crowd-panel">
          <div class="crowd-header">
            <span>DOJO FIGHTERS</span>
            <span id="crowd-page-label" style="color:var(--sunburst-gold);">PAGE 1 / 1</span>
          </div>
          <div class="crowd-wall" id="crowd-wall"></div>
        </div>
      </div>
    `;
  } else {
    const cnt = document.getElementById("lobby-count");
    if (cnt) cnt.textContent = String(st.totalPlayers);
  }

  function drawCrowdPage() {
    const wall = document.getElementById("crowd-wall");
    const pageLbl = document.getElementById("crowd-page-label");
    if (!wall) return;
    const list = screenState?.lobbyPlayers || [];
    const pageSize = 30;
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const curPage = crowdPage % totalPages;
    if (pageLbl) pageLbl.textContent = `PAGE ${curPage + 1} / ${totalPages}`;
    const slice = list.slice(curPage * pageSize, (curPage + 1) * pageSize);
    wall.innerHTML = "";
    for (const p of slice) {
      const tile = document.createElement("div");
      tile.className = "crowd-tile";
      tile.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 64, apiBase: "." }));
      const nm = document.createElement("div");
      nm.className = "crowd-name";
      nm.textContent = p.name;
      tile.appendChild(nm);
      wall.appendChild(tile);
    }
  }
  drawCrowdPage();
  clearInterval(crowdCycleInterval);
  crowdCycleInterval = setInterval(() => {
    crowdPage++;
    drawCrowdPage();
  }, 5500);
}

// ---------------------------------------------------------------------------
// Stage 1 Screen (Parallel Groups Progress + Centered Live Shirt Spotlight)
// ---------------------------------------------------------------------------
function renderStage1(st, phaseChanged) {
  const s1 = st.stage1;
  if (!s1) return;

  if (st.phase === "Stage1_Intro") {
    titleSafe.innerHTML = `
      <div style="margin:auto;text-align:center;">
        <h1 class="hero-display">STAGE 1: QUALIFIER WAVE ${s1.wave}</h1>
        <div class="hud-subtitle" style="font-size:24px;padding:10px 24px;margin-top:16px;">
          ${s1.activeCount} PLAYERS SPLIT INTO ${s1.groupCount} DOJO GROUPS!
        </div>
        <p style="font-size:22px;font-weight:800;color:#fff;text-shadow:0 3px 6px #000;margin-top:14px;">
          Draw over a template, pick a slogan &amp; beat your group!
        </p>
      </div>
    `;
    return;
  }

  if (st.phase === "Stage1_CreateShirt" || st.phase === "Stage1_Voting" || st.phase === "Stage1_Runoff") {
    const isCreate = st.phase === "Stage1_CreateShirt";
    const num = isCreate ? s1.submittedCount : s1.votesIn;
    const den = Math.max(1, isCreate ? s1.activeCount : st.totalPlayers);
    const pct = Math.min(100, Math.round((num / den) * 100));

    if (phaseChanged || !document.getElementById("s1-spotlight")) {
      titleSafe.innerHTML = `
        <div class="hud-top">
          <div>
            <h2 class="section-heading">
              ${isCreate ? `WAVE ${s1.wave}: REMIX YOUR SHIRT!` : st.phase === "Stage1_Runoff" ? `TIE RUNOFF (${s1.runoffCount} GROUPS)!` : `CROSS-GROUP VOTING!`}
            </h2>
            <div class="hud-subtitle">
              ${isCreate ? "Pick a base image, draw on top &amp; pair a slogan on your phone" : "Vote on another group's shirts — zero self-voting!"}
            </div>
          </div>
          <div class="hud-right-group">
            <div id="screen-timer" class="timer-badge">--</div>
          </div>
        </div>
        <div class="progress-bar-wrap">
          <div id="s1-bar" class="progress-bar-fill" style="width:${pct}%"></div>
          <div id="s1-bar-txt" class="progress-bar-text">${num} / ${den} READY</div>
        </div>
        <div id="s1-spotlight" class="spotlight-row"></div>
      `;
      mountTimerBadge("screen-timer");
    } else {
      document.getElementById("s1-bar").style.width = `${pct}%`;
      document.getElementById("s1-bar-txt").textContent = `${num} / ${den} READY`;
    }

    const spot = document.getElementById("s1-spotlight");
    const list = s1.spotlightShirts || [];
    function drawSpotlightBatch() {
      const sp = document.getElementById("s1-spotlight");
      const curList = screenState?.stage1?.spotlightShirts || [];
      if (!sp || curList.length === 0) return;
      const pageCount = Math.max(1, Math.ceil(curList.length / 4));
      const start = (s1SpotPage % pageCount) * 4;
      const slice = curList.slice(start, start + 4);
      sp.innerHTML = "";
      for (const sh of slice) {
        const card = document.createElement("div");
        card.className = "spotlight-card";
        const mount = document.createElement("div");
        card.appendChild(mount);
        sp.appendChild(card);
        renderShirt(mount, sh, { assetBase: "./assets" });
      }
    }
    if (spot && (spot.children.length === 0 || (spot.children.length < 4 && list.length > spot.children.length))) {
      drawSpotlightBatch();
    }
    if (phaseChanged) {
      clearInterval(s1RotateInterval);
      s1RotateInterval = setInterval(() => {
        const curList = screenState?.stage1?.spotlightShirts || [];
        if (curList.length > 4) {
          s1SpotPage++;
          drawSpotlightBatch();
        }
      }, 6000);
    }
    return;
  }

  if (st.phase === "Stage1_WaveResults") {
    titleSafe.innerHTML = `
      <h2 class="section-heading" style="text-align:center;margin-bottom:14px;">
        WAVE ${s1.wave} WINNERS (${s1.waveWinners.length} ADVANCE!)
      </h2>
      <div class="finalist-wall" id="s1-win-wall"></div>
    `;
    const wall = document.getElementById("s1-win-wall");
    for (const w of s1.waveWinners.slice(0, 30)) {
      const chip = document.createElement("div");
      chip.className = "finalist-chip done";
      chip.appendChild(renderAvatarMedallion(w, { assetBase: "./assets", size: 54, apiBase: "." }));
      const nm = document.createElement("div");
      nm.className = "crowd-name";
      nm.textContent = w.name;
      chip.appendChild(nm);
      wall.appendChild(chip);
    }
  }
}

function renderStage2Transition(st) {
  titleSafe.innerHTML = `
    <div style="text-align:center;margin:auto 0;">
      <h1 class="hero-display">TOP ${st.activeCount} ENTER THE DOJO!</h1>
      <div class="hud-subtitle" style="font-size:20px;padding:8px 20px;margin:10px 0;">
        Stage 2 Begins! Blank Canvas OR Base Templates &bull; Custom OR Pre-Filled Slogans!
      </div>
      <div class="finalist-wall" id="s2-trans-wall"></div>
    </div>
  `;
  const wall = document.getElementById("s2-trans-wall");
  for (const p of (st.finalists || []).slice(0, 31)) {
    const chip = document.createElement("div");
    chip.className = "finalist-chip done";
    chip.appendChild(renderAvatarMedallion(p, { assetBase: "./assets", size: 50, apiBase: "." }));
    const nm = document.createElement("div");
    nm.className = "crowd-name";
    nm.textContent = p.name;
    chip.appendChild(nm);
    wall.appendChild(chip);
  }
}

// ---------------------------------------------------------------------------
// Stage 2 Creation & CrowdCut
// ---------------------------------------------------------------------------
function renderStage2Creation(st) {
  const s2 = st.stage2;
  const titles = {
    S2_Intro: `ROUND ${s2.round + 1}: TRAINING GROUNDS`,
    S2_Draw: `DRAW ON YOUR DEVICE!`,
    S2_Slogans: `WRITE OR PICK SLOGANS!`,
    S2_Assemble: `ASSEMBLE YOUR CHAMPION SHIRT!`,
    S2_CrowdCut: `CROWD CUT: SEED THE TOP 16!`,
  };
  const subs = {
    S2_Draw: "Blank canvas OR remix a Base Image on your phone!",
    S2_Slogans: "Write a custom zinger OR tap a Pre-Filled Slogan!",
    S2_Assemble: "Combine your favorite drawing & slogan for the Gauntlet!",
    S2_CrowdCut: "Everyone votes on phones to seed the Top 16 shirts!",
  };
  const badges = s2.finalistBadges || [];
  const doneCnt = badges.filter((b) => b.done).length;

  titleSafe.innerHTML = `
    <div class="hud-top">
      <div>
        <h2 class="section-heading">${titles[st.phase] || st.phase}</h2>
        ${subs[st.phase] ? `<div class="hud-subtitle">${subs[st.phase]}</div>` : ""}
      </div>
      <div class="hud-right-group">
        ${badges.length ? `<div class="ready-pill">${doneCnt} / ${badges.length} READY</div>` : ""}
        <div id="screen-timer" class="timer-badge">--</div>
      </div>
    </div>
    <div class="finalist-wall" id="s2-finalist-wall"></div>
    <div class="suggestion-strip" id="s2-sug-strip"></div>
  `;
  mountTimerBadge("screen-timer");

  const wall = document.getElementById("s2-finalist-wall");
  for (const f of badges.slice(0, 31)) {
    const chip = document.createElement("div");
    chip.className = `finalist-chip ${f.done ? "done" : ""}`;
    chip.appendChild(renderAvatarMedallion(f, { assetBase: "./assets", size: 54, apiBase: "." }));
    const nm = document.createElement("div");
    nm.className = "crowd-name";
    nm.textContent = f.name;
    chip.appendChild(nm);
    const stLbl = document.createElement("div");
    stLbl.className = "finalist-status";
    stLbl.textContent = f.done ? "READY!" : "WORKING";
    chip.appendChild(stLbl);
    wall.appendChild(chip);
  }

  const sugs = document.getElementById("s2-sug-strip");
  for (const sg of s2.suggestions || []) {
    const pill = document.createElement("div");
    pill.className = "suggestion-cloud";
    pill.textContent = `"${sg.text}"`;
    sugs.appendChild(pill);
  }
}

function renderGauntletIntro(st) {
  const r = st.stage2?.round || 0;
  const label = r === 2 ? "FINAL CHAMPIONSHIP GAUNTLET!" : `GAUNTLET ${r + 1}!`;
  titleSafe.innerHTML = `
    <div style="margin:auto;text-align:center;">
      <h1 class="hero-display">${label}</h1>
      <div class="hud-subtitle" style="font-size:24px;padding:10px 24px;margin-top:16px;">
        ${st.stage2.gauntlet.remainingCount} SHIRTS COMPETE &bull; WINNER STAYS ON STAGE!
      </div>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Stage 2 Head-to-Head Battle & Katana-Sliced K.O. Result
// ---------------------------------------------------------------------------
const LIGHTNING_SVG = `
  <svg class="lightning-svg" viewBox="0 0 96 480" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M54 0 L34 112 L62 126 L26 238 L66 254 L22 368 L56 382 L38 480"
          stroke="#8FF8FF" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" opacity="0.55"/>
    <path d="M54 0 L34 112 L62 126 L26 238 L66 254 L22 368 L56 382 L38 480"
          stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

let lastBattleLeftCensored = false;
let lastBattleRightCensored = false;

function renderBattle(st, phaseChanged) {
  const g = st.stage2.gauntlet;
  const { left, right } = g.fighters;
  const isVote = st.phase === "S2_BattleVote";

  if (phaseChanged || !document.getElementById("battle-arena")) {
    lastBattleLeftCensored = Boolean(left.censored);
    lastBattleRightCensored = Boolean(right.censored);
    if (isVote) triggerFlashAndShake();
    titleSafe.innerHTML = `
      <div class="hud-top">
        <div>
          <h2 class="section-heading">BATTLE #${g.battleIndex} ${g.streak >= 2 ? `• ${g.streak}x STREAK!` : ""}</h2>
          <div class="hud-subtitle">${isVote ? "TAP THE WINNING SHIRT ON YOUR PHONE!" : "CONTENDERS ENTER THE ARENA!"}</div>
        </div>
        <div class="hud-right-group">
          <div id="screen-timer" class="timer-badge">${isVote ? "--" : "VS"}</div>
        </div>
      </div>
      <div id="battle-arena" class="arena-grid">
        <div class="fighter-col">
          <div class="fighter-rays left"></div>
          <div id="shirt-left" class="battle-shirt-wrap ${!isVote ? "slam-left" : ""}"></div>
          <div class="fighter-plate left">
            <div id="av-left"></div>
            <span class="fighter-plate-name">${left.designer.name}</span>
          </div>
        </div>
        <div class="vs-column">
          ${LIGHTNING_SVG}
          <div class="vs-crest">VS</div>
        </div>
        <div class="fighter-col">
          <div class="fighter-rays right"></div>
          <div id="shirt-right" class="battle-shirt-wrap ${!isVote ? "slam-right" : ""}"></div>
          <div class="fighter-plate right">
            <div id="av-right"></div>
            <span class="fighter-plate-name">${right.designer.name}</span>
          </div>
        </div>
      </div>
      <div id="vote-count-bar" style="text-align:center;font-size:20px;font-weight:900;color:var(--round2-lime);margin-top:4px;text-shadow:0 2px 6px #000;">
        ${isVote ? `VOTES IN: ${g.voteCount}` : "GET READY TO VOTE!"}
      </div>
    `;
    document.getElementById("av-left").appendChild(renderAvatarMedallion(left.designer, { assetBase: "./assets", size: 42, apiBase: "." }));
    document.getElementById("av-right").appendChild(renderAvatarMedallion(right.designer, { assetBase: "./assets", size: 42, apiBase: "." }));
    renderShirt(document.getElementById("shirt-left"), left, { assetBase: "./assets", animateMs: isVote ? 0 : 750 });
    renderShirt(document.getElementById("shirt-right"), right, { assetBase: "./assets", animateMs: isVote ? 0 : 750 });
    if (isVote) mountTimerBadge("screen-timer");
  } else {
    const vbar = document.getElementById("vote-count-bar");
    if (vbar && isVote) vbar.textContent = `VOTES IN: ${g.voteCount}`;
    if (Boolean(left.censored) !== lastBattleLeftCensored) {
      lastBattleLeftCensored = Boolean(left.censored);
      renderShirt(document.getElementById("shirt-left"), left, { assetBase: "./assets", animateMs: 0 });
    }
    if (Boolean(right.censored) !== lastBattleRightCensored) {
      lastBattleRightCensored = Boolean(right.censored);
      renderShirt(document.getElementById("shirt-right"), right, { assetBase: "./assets", animateMs: 0 });
    }
  }
}

function renderBattleResult(st, phaseChanged) {
  const res = st.stage2.gauntlet.result;
  if (!res) return;
  if (phaseChanged) triggerFlashAndShake();

  const { left, right } = st.stage2.gauntlet.fighters;
  const leftWon = res.winnerSide === "left";
  titleSafe.innerHTML = `
    <div class="hud-top">
      <div>
        <h2 class="section-heading">${res.isTie ? "TIE! DEFENDER WINS!" : `${res.winDesigner.name} WINS!`}</h2>
        <div class="hud-subtitle">${res.isShirtality ? "UNANIMOUS SWEEP — SHIRTALITY!" : `${res.winDesigner.name} stays on stage!`}</div>
        <div class="mini-credit-strip">
          <span class="mini-credit-tag">ART: ${res.winArtist?.name || "Dojo"}</span>
          <span class="mini-credit-tag">SLOGAN: ${res.winAuthor?.name || "Dojo"}</span>
        </div>
      </div>
      <div class="hud-right-group">
        ${res.streak >= 2 ? `<div class="timer-badge" style="font-size:26px;padding:8px 18px;">${res.streak}x STREAK</div>` : ""}
      </div>
    </div>
    <div class="arena-grid">
      <div class="fighter-col">
        <div class="fighter-rays left ${leftWon ? "win" : "out"}"></div>
        <div id="res-left" class="battle-shirt-wrap ${leftWon ? "winner-pop" : "loser-sliced"}"></div>
        ${!leftWon ? '<div class="ko-overlay"><div class="katana-slash"></div><div class="ko-stamp">K.O.!</div></div>' : ""}
        <div class="fighter-plate left" style="${leftWon ? "border-color:var(--sunburst-gold);" : "opacity:0.65;"}">
          <div id="res-av-left"></div>
          <span class="fighter-plate-name">${left.designer.name}</span>
        </div>
      </div>
      <div class="vs-column">
        <div class="vs-crest" style="font-size:56px;">${res.isShirtality ? "KO!" : "VS"}</div>
      </div>
      <div class="fighter-col">
        <div class="fighter-rays right ${!leftWon ? "win" : "out"}"></div>
        <div id="res-right" class="battle-shirt-wrap ${!leftWon ? "winner-pop" : "loser-sliced"}"></div>
        ${leftWon ? '<div class="ko-overlay"><div class="katana-slash"></div><div class="ko-stamp">K.O.!</div></div>' : ""}
        <div class="fighter-plate right" style="${!leftWon ? "border-color:var(--sunburst-gold);" : "opacity:0.65;"}">
          <div id="res-av-right"></div>
          <span class="fighter-plate-name">${right.designer.name}</span>
        </div>
      </div>
    </div>
    <div class="tug-bar-wrap">
      <div id="tug-av-l"></div>
      <div class="tug-bar">
        <div class="tug-left" style="width:${res.leftPct}%">${left.designer.name} &bull; ${res.leftPct}%</div>
        <div class="tug-right" style="width:${res.rightPct}%">${res.rightPct}% &bull; ${right.designer.name}</div>
      </div>
      <div id="tug-av-r"></div>
    </div>
    ${res.isShirtality ? `<div class="shirtality-banner"><div class="shirtality-text">SHIRTALITY!</div></div>` : ""}
  `;
  document.getElementById("res-av-left").appendChild(renderAvatarMedallion(left.designer, { assetBase: "./assets", size: 38, apiBase: "." }));
  document.getElementById("res-av-right").appendChild(renderAvatarMedallion(right.designer, { assetBase: "./assets", size: 38, apiBase: "." }));
  document.getElementById("tug-av-l").appendChild(renderAvatarMedallion(left.designer, { assetBase: "./assets", size: 44, apiBase: "." }));
  document.getElementById("tug-av-r").appendChild(renderAvatarMedallion(right.designer, { assetBase: "./assets", size: 44, apiBase: "." }));
  // Winning shirt stays crisp & intact; losing shirt visibly bursts into the authentic 4-piece katana-sliced shirt!
  renderShirt(document.getElementById("res-left"), left, { assetBase: "./assets", sliced: !leftWon });
  renderShirt(document.getElementById("res-right"), right, { assetBase: "./assets", sliced: leftWon });
}

function renderRoundEnding(st) {
  const rs = st.stage2.roundSummary;
  const top5 = (st.stage2?.leaderboard || []).slice(0, 5);
  titleSafe.innerHTML = `
    <h2 class="section-heading" style="text-align:center;margin-bottom:10px;">GAUNTLET ${rs.round + 1} CHAMPIONS!</h2>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:center;flex:1;">
      <div class="fighter-col">
        <div class="sunburst-halo" style="width:340px;height:340px;margin-left:-170px;margin-top:-170px;"></div>
        <div style="font-size:20px;font-weight:900;color:var(--sunburst-gold);z-index:2;text-shadow:0 2px 4px #000;">GAUNTLET WINNER</div>
        <div id="re-gw" style="width:295px;position:relative;z-index:2;"></div>
        <div class="fighter-plate left" style="z-index:2;"><span class="fighter-plate-name">${rs.gauntletWinner?.designer?.name || ""}</span></div>
      </div>
      <div class="fighter-col">
        <div style="font-size:20px;font-weight:900;color:var(--round1-cyan);z-index:2;text-shadow:0 2px 4px #000;">LONGEST STREAK (${rs.longestStreak}x)</div>
        <div id="re-sw" style="width:295px;position:relative;z-index:2;"></div>
        <div class="fighter-plate right" style="z-index:2;"><span class="fighter-plate-name">${rs.streakWinner?.designer?.name || ""}</span></div>
      </div>
    </div>
    ${
      top5.length
        ? `<div class="round-lb-strip">${top5
            .map(
              (p, i) =>
                `<div class="round-lb-pill"><span style="color:var(--sunburst-gold);">#${i + 1}</span><span>${p.name}</span><span style="color:var(--round2-lime);font-variant-numeric:tabular-nums;">${p.points}</span></div>`
            )
            .join("")}</div>`
        : ""
    }
  `;
  if (rs.gauntletWinner) renderShirt(document.getElementById("re-gw"), rs.gauntletWinner, { assetBase: "./assets" });
  if (rs.streakWinner) renderShirt(document.getElementById("re-sw"), rs.streakWinner, { assetBase: "./assets" });
}

function renderGameEnding(st) {
  const ch = st.stage2.champion;
  if (!ch) return;
  titleSafe.innerHTML = `
    <div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;margin:auto 0;position:relative;">
      <h1 class="hero-display" style="position:relative;z-index:3;">TOURNAMENT CHAMPION!</h1>
      <div style="position:relative;display:flex;align-items:center;justify-content:center;">
        <div class="sunburst-halo" style="width:460px;height:460px;margin-left:-230px;margin-top:-230px;"></div>
        <div id="champ-shirt" style="width:380px;position:relative;z-index:2;"></div>
      </div>
      <div class="credit-row">
        <div id="cred-des" class="credit-pill"></div>
        <div id="cred-art" class="credit-pill"></div>
        <div id="cred-auth" class="credit-pill"></div>
      </div>
    </div>
  `;
  renderShirt(document.getElementById("champ-shirt"), ch, { assetBase: "./assets" });
  for (const [elId, role, badge] of [
    ["cred-des", "DESIGNER (+3)", ch.designer],
    ["cred-art", "ARTIST (+1)", ch.artist],
    ["cred-auth", "WRITER (+1)", ch.author],
  ]) {
    const box = document.getElementById(elId);
    box.appendChild(renderAvatarMedallion(badge, { assetBase: "./assets", size: 52, apiBase: "." }));
    const txt = document.createElement("div");
    txt.style.textAlign = "left";
    txt.innerHTML = `<div style="font-size:12px;color:var(--sunburst-gold);font-weight:900;letter-spacing:0.06em;">${role}</div><div style="font-size:20px;font-weight:900;">${badge?.name || "Dojo"}</div>`;
    box.appendChild(txt);
  }
}

function renderPostGame(st) {
  const gallery = st.stage2?.gallery || [];
  const lb = st.stage2?.leaderboard || [];
  titleSafe.innerHTML = `
    <h2 class="section-heading" style="text-align:center;margin-bottom:12px;">HALL OF SHIRTS &amp; LEADERBOARD</h2>
    <div style="display:grid;grid-template-columns:62% 38%;gap:22px;flex:1;min-height:0;">
      <div id="pg-gallery" style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;align-content:start;"></div>
      <div class="qr-card" style="flex-direction:column;align-items:stretch;gap:8px;height:100%;">
        <div style="font-size:20px;font-weight:900;color:var(--sunburst-gold);">SESSION LEADERS</div>
        ${lb
          .slice(0, 8)
          .map(
            (p, idx) => `
              <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.1);">
                <span>#${idx + 1} ${p.name}</span>
                <span style="color:var(--round2-lime);font-variant-numeric:tabular-nums;">${p.points} pts</span>
              </div>
            `
          )
          .join("")}
      </div>
    </div>
  `;
  const gal = document.getElementById("pg-gallery");
  for (const sh of gallery.slice(0, 6)) {
    const m = document.createElement("div");
    gal.appendChild(m);
    renderShirt(m, sh, { assetBase: "./assets" });
  }
}

(async function init() {
  await Promise.all([loadShirtAssets("./assets"), audio.init()]);
  connectWs();
})();
