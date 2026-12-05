import {
  loadShirtAssets,
  renderAvatarMedallion,
  renderShirt,
} from "../shared/shirt-renderer.mjs";
import {
  drawStrokesToCanvas,
  encodeDrawingPayload,
  INK_PALETTE,
  isLightHex,
  SHIRT_COLORS,
  traceSmoothPointPairs,
} from "../shared/stroke-codec.mjs";
import { DEMO, demoSocket } from "../shared/demo-socket.mjs";

const SESSION_KEY = "teeko_session_v1";

const rootEl = document.getElementById("screen-root");
const statusBar = document.getElementById("status-bar");
const headerAvatar = document.getElementById("header-avatar");
const headerName = document.getElementById("header-name");
const headerPhase = document.getElementById("header-phase");
const headerTimer = document.getElementById("header-timer");
const connDot = document.getElementById("conn-dot");
const toastEl = document.getElementById("toast");
const pauseVeil = document.getElementById("pause-veil");

let ws = null;
let reconnectTimer = null;
let backoffMs = 500;
let timerInterval = null;
let assets = null;
let drawWakeLock = null;
let shouldKeepAwake = false;

async function syncDrawWakeLock(active) {
  shouldKeepAwake = Boolean(active);
  if (shouldKeepAwake) {
    if (!drawWakeLock && typeof navigator !== "undefined" && navigator.wakeLock?.request) {
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (!shouldKeepAwake) {
          sentinel.release?.().catch(() => {});
          return;
        }
        drawWakeLock = sentinel;
        sentinel.addEventListener("release", () => {
          if (drawWakeLock === sentinel) drawWakeLock = null;
        });
      } catch {
        // Ignore when browser denies or lacks Wake Lock support
      }
    }
  } else if (drawWakeLock) {
    const sentinel = drawWakeLock;
    drawWakeLock = null;
    try {
      await sentinel.release();
    } catch {
      // Ignore release errors
    }
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && shouldKeepAwake) {
    syncDrawWakeLock(true);
  }
});

const appState = {
  session: loadSession(),
  serverState: null,
  lastPhaseId: -1,
  lobbyTab: "yokai",
  // Drawing state
  strokes: [],
  redoStack: [],
  colorIdx: 1, // default chalk white on charcoal
  brushSize: 10,
  shirtBg: "#626060",
  baseId: null,
  stage1Step: "draw", // "draw" | "slogan"
  stage1SloganId: null,
  stage2DrawMode: "blank", // "blank" | "template"
  stage2SelectedDrawingId: null,
  stage2SelectedSloganId: null,
  stage2AssembleBg: null,
  draftSloganText: "",
};

function loadSession() {
  if (DEMO) return null; // never touch the real player session
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}
function saveSession(s) {
  appState.session = s;
  if (DEMO) return;
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

let toastTimer = null;
function vibrate(ms = 12) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore
  }
}

function showToast(msg, bg = "#f32938") {
  toastEl.textContent = msg;
  toastEl.style.background = bg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

// Keyboard-safe mobile viewport resizing (keeps Submit CTA visible on iOS/Android)
if (window.visualViewport) {
  const appEl = document.getElementById("app");
  const syncViewport = () => {
    if (appEl) appEl.style.height = `${window.visualViewport.height}px`;
  };
  window.visualViewport.addEventListener("resize", syncViewport);
}
function getBasePathPrefix() {
  const p = window.location.pathname;
  const idx = p.indexOf("/play");
  return idx >= 0 ? p.slice(0, idx) : "";
}

function connectWs() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const base = getBasePathPrefix();
  const url = `${proto}//${window.location.host}${base}/ws?role=play`;
  ws = DEMO ? demoSocket() : new WebSocket(url);

  ws.addEventListener("open", () => {
    connDot.classList.remove("offline");
    connDot.classList.add("online");
    backoffMs = 500;
    if (appState.session?.playerId && appState.session?.reconnectToken) {
      ws.send(
        JSON.stringify({
          type: "rejoin",
          playerId: appState.session.playerId,
          reconnectToken: appState.session.reconnectToken,
          roomCode: appState.session.roomCode,
        })
      );
    }
  });

  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "welcome") {
      if (!appState.session) renderJoinScreen(msg.roomCode);
    } else if (msg.type === "joined" || msg.type === "state_sync") {
      saveSession({
        playerId: msg.playerId,
        reconnectToken: msg.reconnectToken,
        roomCode: msg.roomCode,
      });
      onServerState(msg.state);
    } else if (msg.type === "player_state") {
      onServerState(msg.state);
    } else if (msg.type === "reaction_state") {
      reactLeft = msg.left;
      reactCooldownUntil = msg.cooldownMs > 0 ? Date.now() + msg.cooldownMs : 0;
      syncReactionBars();
    } else if (msg.type === "session_expired") {
      saveSession(null);
      appState.serverState = null;
      statusBar.hidden = true;
      renderJoinScreen("");
    } else if (msg.type === "error" || msg.type === "action_error") {
      showToast(msg.error || "Action failed");
    }
  });

  ws.addEventListener("close", () => {
    connDot.classList.remove("online");
    connDot.classList.add("offline");
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      backoffMs = Math.min(4000, Math.round(backoffMs * 1.6));
      connectWs();
    }, backoffMs);
  });
}

function send(obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  showToast("Reconnecting to host...");
  return false;
}

function onServerState(st) {
  if (!st) return;
  const phaseChanged = st.phaseId !== appState.lastPhaseId;
  appState.serverState = st;

  if (phaseChanged) {
    appState.lastPhaseId = st.phaseId;
    appState.strokes = [];
    appState.redoStack = [];
    appState.stage1Step = "draw";
    appState.stage1SloganId = st.dealtSlogans?.[0]?.id ?? null;
    appState.baseId = null; // Stage 1 starts on a blank shirt; templates are optional
    appState.shirtBg = "#626060";
    appState.stage2DrawMode = "blank";
    appState.stage2SelectedDrawingId = st.hand?.drawings?.[0]?.id ?? null;
    appState.stage2SelectedSloganId = st.hand?.slogans?.[0]?.id ?? null;
    appState.stage2AssembleBg = st.hand?.drawings?.[0]?.bg ?? "#626060";
    appState.draftSloganText = "";
  }

  updateHeader(st);
  if (pauseVeil) pauseVeil.hidden = !Boolean(st.paused);
  renderActivePhase(st, phaseChanged);
}

function updateHeader(st) {
  statusBar.hidden = false;
  headerName.textContent = st.player?.name || "PLAYER";
  const labels = {
    Lobby: "LOBBY",
    Stage1_Intro: "STAGE 1",
    Stage1_CreateShirt: "DESIGN SHIRT",
    Stage1_Voting: "GROUP VOTE",
    Stage1_Runoff: "TIE RUNOFF!",
    Stage1_WaveResults: "RESULTS",
    Stage2_Transition: "MAIN EVENT",
    S2_Intro: "DOJO OPENS",
    S2_Draw: `DRAW (${(st.drawDone || 0) + 1}/${st.drawTarget || 2})`,
    S2_Slogans: `SLOGANS (${Math.min(st.sloganDone || 0, st.sloganTarget || 3)}/${st.sloganTarget || 3})`,
    S2_Assemble: "BUILD SHIRT",
    S2_CrowdCut: "CROWD CUT",
    S2_GauntletIntro: "GAUNTLET",
    S2_BattleIntro: "MATCHUP",
    S2_BattleVote: "VOTE NOW!",
    S2_BattleResult: "WINNER!",
    S2_RoundEnding: "ROUND OVER",
    S2_GameEnding: "CHAMPION!",
    PostGame: "POST GAME",
  };
  headerPhase.innerHTML = st.paused
    ? "PAUSED"
    : `${labels[st.phase] || st.phase}${st.hurryUp ? `<span class="hurry-pill">HURRY UP!</span>` : ""}`;
  headerAvatar.innerHTML = "";
  headerAvatar.appendChild(renderAvatarMedallion(st.player, { assetBase: "./assets", size: 36, apiBase: "." }));

  clearInterval(timerInterval);
  function tick() {
    if (!appState.serverState?.endsAtMs || appState.serverState?.paused) {
      headerTimer.textContent = appState.serverState?.paused ? "||" : "--";
      headerTimer.classList.remove("urgent");
      return;
    }
    const rem = Math.max(0, Math.ceil((appState.serverState.endsAtMs - Date.now()) / 1000));
    headerTimer.textContent = `${rem}s`;
    headerTimer.classList.toggle("urgent", rem <= 5);
  }
  tick();
  timerInterval = setInterval(tick, 250);
}

// ---------------------------------------------------------------------------
// Join Screen
// ---------------------------------------------------------------------------
function renderJoinScreen(defaultCode = "") {
  const params = new URLSearchParams(window.location.search);
  const codePrefill = (params.get("room") || defaultCode || "").toUpperCase();
  rootEl.innerHTML = `
    <div style="margin:auto 0;">
      <h1 class="display-title">TEE K.O.</h1>
      <p class="subtitle">100% Offline LAN Edition · Join the Dojo</p>
      <form id="join-form" class="card" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="field-label" for="room-input">Room Code</label>
          <input id="room-input" class="text-input" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" style="text-transform:uppercase;letter-spacing:0.14em;" placeholder="ABCD" value="${codePrefill}" required />
        </div>
        <div>
          <label class="field-label" for="name-input">Your Name (Max 12)</label>
          <input id="name-input" class="text-input" maxlength="12" autocomplete="off" placeholder="NINJA" required />
        </div>
        <button type="submit" class="btn btn-primary">ENTER THE DOJO</button>
      </form>
    </div>
  `;
  const roomInp = document.getElementById("room-input");
  roomInp?.addEventListener("input", () => {
    const clean = roomInp.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    if (roomInp.value !== clean) roomInp.value = clean;
  });
  const form = document.getElementById("join-form");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const roomCode = document.getElementById("room-input").value.trim().toUpperCase();
    const name = document.getElementById("name-input").value.trim();
    if (!roomCode || !name) return;
    send({ type: "join", roomCode, name });
  });
}

// ---------------------------------------------------------------------------
// Phase Router
// ---------------------------------------------------------------------------
// Screens holding in-progress input (canvas, text box). While the key is unchanged, server
// updates must not rebuild them: that wiped the stroke under the finger and closed the keyboard.
function inputScreenKey(st) {
  const p = st.phaseId;
  const active = st.player?.role === "active";
  if (st.phase === "Stage1_CreateShirt" && !st.spectating && !st.submitted) return `${p}:s1:${appState.stage1Step}`;
  if (st.phase === "S2_Draw" && active && (st.drawDone || 0) < (st.drawTarget || 2)) return `${p}:s2draw:${st.drawDone || 0}`;
  if (st.phase === "S2_Slogans" && active) {
    return `${p}:s2sl:${st.sloganDone || 0}:${(st.dealtSlogans || []).map((c) => c.id).join(",")}`;
  }
  if ((st.phase === "S2_Draw" || st.phase === "S2_Slogans") && !active) return `${p}:aud`;
  return null;
}

function renderActivePhase(st, phaseChanged) {
  const screenKey = inputScreenKey(st);
  if (!phaseChanged && screenKey && rootEl.dataset.screenKey === screenKey) return;
  rootEl.dataset.screenKey = screenKey || "";
  const isDrawing =
    (st.phase === "Stage1_CreateShirt" && !st.spectating && !st.submitted && appState.stage1Step === "draw") ||
    (st.phase === "S2_Draw" && st.player?.role === "active" && (st.drawDone || 0) < (st.drawTarget || 2));
  syncDrawWakeLock(isDrawing);

  if (st.phase === "Lobby") return renderLobby(st);
  if (st.phase === "Stage1_CreateShirt") {
    if (st.spectating) return renderWaitCard("Spectating Stage 1", "Watch the Big Screen! You'll vote next.");
    if (st.submitted) return renderWaitCard("Shirt Submitted!", "Waiting for the rest of your group...");
    return renderStage1Creator(st, phaseChanged);
  }
  if (st.phase === "Stage1_Voting") return renderStage1Ballot(st, false);
  if (st.phase === "Stage1_Runoff") return renderStage1Ballot(st, true);
  if (st.phase === "Stage1_WaveResults") {
    return renderWaitCard(
      st.survived ? "YOU ADVANCED!" : "TO THE AUDIENCE!",
      st.survived
        ? "Your shirt won your group! Get ready for the next round."
        : "You're in the live Audience now — your votes still decide the champion!"
    );
  }
  if (st.phase === "S2_Draw") {
    if (st.player.role !== "active") return renderAudienceSuggestionScreen(st, "DRAWING ROUND");
    if ((st.drawDone || 0) >= (st.drawTarget || 2)) {
      return renderWaitCard("Drawings Complete!", "Waiting for the other finalists to finish...");
    }
    return renderStage2Draw(st, phaseChanged);
  }
  if (st.phase === "S2_Slogans") {
    if (st.player.role !== "active") return renderAudienceSuggestionScreen(st, "SLOGAN ROUND");
    return renderStage2Slogans(st);
  }
  if (st.phase === "S2_Assemble") {
    if (st.player.role !== "active") return renderWaitCard("Finalists Building Shirts", "Look up at the Big Screen!", true);
    if (st.assembled) return renderWaitCard("Shirt Locked In!", "Brace yourself for the Gauntlet!", true);
    return renderStage2Assemble(st);
  }
  if (st.phase === "S2_CrowdCut") return renderCrowdCut(st);
  if (st.phase === "S2_BattleVote") return renderStage2BattleVote(st);
  if (st.phase === "PostGame") return renderPostGame(st);

  const waitMap = {
    Stage1_Intro: ["Stage 1 Begins!", "Groups are forming. Look at the Big Screen!"],
    Stage2_Transition: ["Main Event!", "Top finalists enter the Tee K.O. Gauntlet!"],
    S2_Intro: ["Get Ready!", "Pick up your pens — the dojo is opening!"],
    S2_GauntletIntro: ["The Gauntlet!", "Two shirts enter. One shirt leaves."],
    S2_BattleIntro: ["Next Matchup!", "Check out the contenders on the Big Screen!"],
    S2_BattleResult: ["Result Is In!", "Watch the K.O. on the Big Screen!"],
    S2_RoundEnding: ["Gauntlet Complete!", "See who advances to the Final Round!"],
    S2_GameEnding: ["Tournament Champion!", "Celebrate the winning shirt on the Big Screen!"],
    PostGame: ["Game Over!", "Check out the shirt gallery or wait for the next match!"],
  };
  const [title, sub] = waitMap[st.phase] || [st.phase, "Watch the Big Screen!"];
  const allowReact = st.phase !== "Stage1_Intro" && st.phase !== "Lobby";
  return renderWaitCard(title, sub, allowReact);
}

const REACT_META = [
  { key: "fire", label: "HYPE", color: "#fb7185", emoji: "🔥" },
  { key: "laugh", label: "HAHA", color: "#ffd23f", emoji: "😂" },
  { key: "ko", label: "K.O.", color: "#f32938", emoji: "💀" },
  { key: "clap", label: "BRAVO", color: "#b8ff61", emoji: "👏" },
  { key: "wow", label: "GENIAL", color: "#8ff8ff", emoji: "🤯" },
  { key: "boo", label: "NOPE", color: "#fda4af", emoji: "👎" },
];

// Mirror of the server's reaction budget (server/reaction-limit.mjs); the server decides.
let reactCooldownUntil = 0;
let reactLeft = 10;

function reactStatusText() {
  const secs = Math.ceil((reactCooldownUntil - Date.now()) / 1000);
  if (secs > 0) {
    const t = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : `${secs}s`;
    return `REACTIONS COOLING DOWN · ${t}`;
  }
  if (reactLeft <= 3) return `${reactLeft} ${reactLeft === 1 ? "REACTION" : "REACTIONS"} LEFT`;
  return "";
}

function syncReactionBars() {
  const cooling = reactCooldownUntil > Date.now();
  if (!cooling && reactCooldownUntil) {
    reactCooldownUntil = 0;
    reactLeft = 10;
  }
  const status = reactStatusText();
  for (const el of document.querySelectorAll(".react-status")) {
    el.textContent = status;
    el.hidden = !status;
  }
  for (const bar of document.querySelectorAll(".reaction-bar")) {
    bar.classList.toggle("is-cooling", cooling);
    for (const b of bar.querySelectorAll(".react-btn")) b.disabled = cooling;
  }
}
setInterval(() => { if (reactCooldownUntil) syncReactionBars(); }, 500);

function attachReactionBar(container) {
  const status = document.createElement("div");
  status.className = "react-status";
  status.setAttribute("aria-live", "polite");
  container.appendChild(status);
  const bar = document.createElement("div");
  bar.className = "reaction-bar";
  for (const r of REACT_META) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "react-btn";
    b.style.setProperty("--rc", r.color);
    b.innerHTML = `<span class="r-em" aria-hidden="true">${r.emoji}</span><span>${r.label}</span>`;
    b.onclick = () => {
      vibrate(10);
      send({ type: "reaction", emoji: r.key });
      b.classList.remove("react-pop");
      void b.offsetWidth; // restart the pop animation on rapid taps
      b.classList.add("react-pop");
      const pop = document.createElement("span");
      pop.className = "react-sent";
      pop.textContent = "+1";
      b.appendChild(pop);
      setTimeout(() => pop.remove(), 440);
    };
    bar.appendChild(b);
  }
  container.appendChild(bar);
  syncReactionBars();
}

function renderWaitCard(title, msg, withReactions = false) {
  // Same card already up: keep it, so a server update doesn't wipe the reaction-button pop mid-tap
  const waitKey = `${title}|${msg}|${withReactions}`;
  if (rootEl.dataset.waitKey === waitKey && document.getElementById("wait-card")) return;
  rootEl.dataset.waitKey = waitKey;
  rootEl.innerHTML = `
    <div id="wait-card" class="card" style="margin:auto 0;text-align:center;padding:24px 16px;">
      <h2 class="display-title">${title}</h2>
      <p class="subtitle" style="margin-bottom:0;">${msg}</p>
    </div>
  `;
  if (withReactions) {
    const card = document.getElementById("wait-card");
    const lbl = document.createElement("div");
    lbl.className = "field-label";
    lbl.style.cssText = "margin-top:16px;margin-bottom:4px;";
    lbl.textContent = "Hype the Big Screen";
    card.appendChild(lbl);
    attachReactionBar(card);
  }
}

async function exportShirtPng(shirt) {
  const out = document.createElement("canvas");
  out.width = 640;
  out.height = 640;
  const ctx = out.getContext("2d");
  const bg = shirt?.bg || "#626060";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 640, 640);

  const tpl =
    shirt?.baseId !== null && shirt?.baseId !== undefined
      ? assets.templatesById.get(Number(shirt.baseId))
      : null;

  const art = document.createElement("canvas");
  art.width = 460;
  art.height = 460;
  const actx = art.getContext("2d");
  if (tpl?.s) drawStrokesToCanvas(actx, tpl.s, 460, 460, 1.0);
  if (shirt?.s) drawStrokesToCanvas(actx, shirt.s, 460, 460, 1.0);
  ctx.drawImage(art, 90, 40);

  if (shirt?.sloganText) {
    const light = isLightHex(bg);
    ctx.font = '700 42px "ChineseRocks", Impact, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const text = String(shirt.sloganText).toUpperCase();
    ctx.lineWidth = 8;
    ctx.strokeStyle = light ? "#ffffff" : "#0b1220";
    ctx.fillStyle = light ? "#111318" : "#ffffff";
    ctx.strokeText(text, 320, 560, 580);
    ctx.fillText(text, 320, 560, 580);
  }

  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "teeko-shirt.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast("Saved teeko-shirt.png!", "#44d582");
  }, "image/png");
}

function renderPostGame(st) {
  const sh = st.favoriteShirt;
  rootEl.innerHTML = `
    <div id="pg-card" class="card" style="margin:auto 0;text-align:center;padding:20px 16px;">
      <h2 class="display-title">GAME OVER!</h2>
      <p class="subtitle">Check out the Big Screen Hall of Shirts!</p>
      ${
        sh
          ? `
            <div class="keepsake-box">
              <div id="pg-my-shirt" class="keepsake-shirt"></div>
              <button type="button" id="btn-save-shirt" class="btn btn-primary">SAVE MY SHIRT (PNG)</button>
            </div>
          `
          : ""
      }
    </div>
  `;
  if (sh) {
    renderShirt(document.getElementById("pg-my-shirt"), sh, { assetBase: "./assets" });
    document.getElementById("btn-save-shirt").onclick = () => exportShirtPng(sh);
  }
  attachReactionBar(document.getElementById("pg-card"));
}

// ---------------------------------------------------------------------------
// Lobby + Yokai / Selfie Picker
// ---------------------------------------------------------------------------
function renderLobby(st) {
  const isSelfie = Boolean(st.player?.avatarHash);
  const tab = appState.lobbyTab;
  const activeYokai = assets.avatarsById?.get(st.player?.avatarId)?.name || "Yokai";

  const tilesHtml = assets.avatars
    .map((a) => {
      const sel = !isSelfie && st.player.avatarId === a.id ? "selected" : "";
      return `
        <button type="button" class="avatar-tile ${sel}" data-char="${a.id}">
          <img src="./assets/avatars/${a.id}.svg" alt="${a.name}" />
          <span>${a.name}</span>
        </button>
      `;
    })
    .join("");

  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;height:100%;">
      <div class="seg-tabs" style="margin-bottom:0;">
        <button type="button" class="seg-tab ${tab === "yokai" ? "active" : ""}" data-ltab="yokai">Yokai Fighters</button>
        <button type="button" class="seg-tab ${tab === "selfie" ? "active" : ""}" data-ltab="selfie">Take Selfie</button>
      </div>
      ${
        tab === "yokai"
          ? `<div class="avatar-grid">${tilesHtml}</div>`
          : `
            <div class="card selfie-box">
              <div id="selfie-preview-mount"></div>
              <p class="subtitle" style="margin:0;">Snap a front-camera photo! Compressed locally to &lt;15 KB.</p>
              <input id="selfie-input" class="visually-hidden" type="file" accept="image/*" capture="user" />
              <input id="photo-input" class="visually-hidden" type="file" accept="image/*" />
              <button type="button" id="btn-take-selfie" class="btn btn-primary">Take Selfie</button>
              <button type="button" id="btn-choose-photo" class="btn btn-secondary" style="width:100%;">Choose Existing Photo</button>
            </div>
          `
      }
      <div class="fighter-preview-card" style="margin-top:auto;">
        <div id="lobby-active-medallion"></div>
        <div class="fighter-preview-info">
          <span class="fighter-preview-tag">${isSelfie ? "CUSTOM SELFIE" : `YOKAI · ${activeYokai.toUpperCase()}`}</span>
          <span class="fighter-preview-name">${st.player?.name || "PLAYER"}</span>
        </div>
        <span class="fighter-ready-pill">READY</span>
      </div>
      <div>
        ${
          st.player?.isVIP
            ? `<button type="button" id="btn-vip-start" class="btn btn-lime" ${st.canStart ? "" : "disabled"}>
                 ${st.canStart ? `START GAME (${st.activeCount} IN)` : `NEED 3+ PLAYERS (${st.activeCount}/3)`}
               </button>`
            : `<p class="subtitle" style="margin:4px 0 0;">Sit tight! Waiting for VIP/Host to start (${st.totalPlayers} joined).</p>`
        }
      </div>
    </div>
  `;

  rootEl.querySelectorAll("[data-ltab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.lobbyTab = btn.dataset.ltab;
      renderLobby(appState.serverState);
    });
  });

  rootEl.querySelectorAll("[data-char]").forEach((btn) => {
    btn.addEventListener("click", () => {
      send({ type: "select_avatar", avatarId: btn.dataset.char });
    });
  });

  const activeMed = document.getElementById("lobby-active-medallion");
  if (activeMed) {
    activeMed.appendChild(renderAvatarMedallion(st.player, { assetBase: "./assets", size: 52, apiBase: "." }));
  }

  const previewMount = document.getElementById("selfie-preview-mount");
  if (previewMount) {
    previewMount.appendChild(renderAvatarMedallion(st.player, { assetBase: "./assets", size: 96, apiBase: "." }));
  }

  const camInput = document.getElementById("selfie-input");
  const galInput = document.getElementById("photo-input");
  document.getElementById("btn-take-selfie")?.addEventListener("click", () => camInput.click());
  document.getElementById("btn-choose-photo")?.addEventListener("click", () => galInput.click());
  camInput?.addEventListener("change", (e) => handleSelfieFile(e.target.files?.[0]));
  galInput?.addEventListener("change", (e) => handleSelfieFile(e.target.files?.[0]));

  document.getElementById("btn-vip-start")?.addEventListener("click", () => {
    send({ type: "vip_start" });
  });
}

async function handleSelfieFile(file) {
  if (!file || !appState.session) return;
  try {
    const blob = await compressSelfie(file);
    const base = getBasePathPrefix();
    const res = await fetch(`${base}/api/avatar`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type,
        "x-player-id": appState.session.playerId,
        "x-reconnect-token": appState.session.reconnectToken,
      },
      body: blob,
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Upload failed");
    showToast("Selfie updated!", "#44d582");
  } catch (err) {
    showToast(err.message || "Could not process selfie");
  }
}

async function compressSelfie(file) {
  let bmp;
  if (typeof createImageBitmap === "function") {
    bmp = await createImageBitmap(file);
  } else {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width;
  const h = bmp.height;
  const side = Math.min(w, h);
  const sx = (w - side) / 2;
  const sy = (h - side) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, sx, sy, side, side, 0, 0, 128, 128);
  if (bmp.close) bmp.close();

  const toBlob = (type, q) => new Promise((r) => canvas.toBlob(r, type, q));
  for (const type of ["image/webp", "image/jpeg"]) {
    for (const q of [0.74, 0.58, 0.45]) {
      const b = await toBlob(type, q);
      if (b && (b.type === "image/webp" || b.type === "image/jpeg") && b.size <= 15000) {
        return b;
      }
    }
  }
  return toBlob("image/jpeg", 0.4);
}

// ---------------------------------------------------------------------------
// Shared Portrait Touch Drawing Canvas Helper
// ---------------------------------------------------------------------------
function mountDrawingCanvas({
  stageEl,
  getBaseTemplate,
  getBg,
  onStrokeEnd = () => {},
}) {
  stageEl.style.background = getBg();
  const tplCanvas = document.createElement("canvas");
  tplCanvas.id = "tpl-canvas";
  tplCanvas.width = 320;
  tplCanvas.height = 320;
  const drawCanvas = document.createElement("canvas");
  drawCanvas.width = 320;
  drawCanvas.height = 320;
  stageEl.innerHTML = "";
  stageEl.appendChild(tplCanvas);
  stageEl.appendChild(drawCanvas);

  const tCtx = tplCanvas.getContext("2d");
  const dCtx = drawCanvas.getContext("2d");

  function redrawTemplate() {
    stageEl.style.background = getBg();
    tCtx.clearRect(0, 0, 320, 320);
    const tpl = getBaseTemplate();
    if (tpl?.s) drawStrokesToCanvas(tCtx, tpl.s, 320, 320, 1.0);
  }

  function redrawStrokes() {
    dCtx.clearRect(0, 0, 320, 320);
    for (const st of appState.strokes) {
      const color = INK_PALETTE[st.colorIdx] || "#000000";
      const pts = st.points;
      if (pts.length === 1) {
        dCtx.fillStyle = color;
        dCtx.beginPath();
        dCtx.arc(pts[0][0], pts[0][1], st.thickness / 2, 0, Math.PI * 2);
        dCtx.fill();
      } else if (pts.length > 1) {
        dCtx.strokeStyle = color;
        dCtx.lineWidth = st.thickness;
        dCtx.lineCap = "round";
        dCtx.lineJoin = "round";
        dCtx.beginPath();
        traceSmoothPointPairs(dCtx, pts, 1, 1);
        dCtx.stroke();
      }
    }
  }

  let activeStroke = null;
  function toLocal(ev) {
    const rect = drawCanvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(320, ((ev.clientX - rect.left) / rect.width) * 320));
    const y = Math.max(0, Math.min(320, ((ev.clientY - rect.top) / rect.height) * 320));
    return [x, y];
  }

  stageEl.addEventListener("selectstart", (ev) => ev.preventDefault());
  stageEl.addEventListener("contextmenu", (ev) => ev.preventDefault());
  drawCanvas.addEventListener("selectstart", (ev) => ev.preventDefault());
  drawCanvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

  // One finger draws. A second finger or a resting palm used to feed the same stroke, so the
  // line zig-zagged between the two touches (the random stripes): other pointers are ignored.
  let strokePointerId = null;
  drawCanvas.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    if (activeStroke) return;
    if (shouldKeepAwake && !drawWakeLock) syncDrawWakeLock(true);
    try { drawCanvas.setPointerCapture(ev.pointerId); } catch {}
    strokePointerId = ev.pointerId;
    const pt = toLocal(ev);
    activeStroke = {
      colorIdx: appState.colorIdx,
      thickness: appState.brushSize,
      points: [pt],
    };
    appState.strokes.push(activeStroke);
    appState.redoStack = [];
    redrawStrokes();
  });

  drawCanvas.addEventListener("pointermove", (ev) => {
    if (!activeStroke || ev.pointerId !== strokePointerId) return;
    ev.preventDefault();
    const events = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
    for (const ce of events) {
      const pt = toLocal(ce);
      const last = activeStroke.points[activeStroke.points.length - 1];
      if ((pt[0] - last[0]) ** 2 + (pt[1] - last[1]) ** 2 >= 6) {
        activeStroke.points.push(pt);
      }
    }
    redrawStrokes();
  });

  function finishPointer(ev) {
    if (!activeStroke || ev.pointerId !== strokePointerId) return;
    ev.preventDefault();
    activeStroke = null;
    onStrokeEnd();
  }
  drawCanvas.addEventListener("pointerup", finishPointer);
  drawCanvas.addEventListener("pointercancel", finishPointer);

  redrawTemplate();
  redrawStrokes();
  return { redrawTemplate, redrawStrokes };
}

const TOOL_ICON = {
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  clear: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  idea: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z"/>',
};
// Icon-only button with a visible-to-screen-readers label
function toolBtn(id, kind, label) {
  return `<button type="button" class="tool-btn" id="${id}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOOL_ICON[kind]}</svg></button>`;
}

function renderPaletteControls(container, { onRedraw }) {
  const inksHtml = INK_PALETTE.map(
    (c, idx) =>
      `<button type="button" class="swatch-btn ${appState.colorIdx === idx ? "active" : ""}" style="background:${c}" data-ink="${idx}"></button>`
  ).join("");
  const shirtHtml = SHIRT_COLORS.map(
    (c) =>
      `<button type="button" class="swatch-btn ${appState.shirtBg === c.hex ? "active" : ""}" style="background:${c.hex}" title="${c.name}" data-sbg="${c.hex}"></button>`
  ).join("");

  container.innerHTML = `
    <div class="palette-row">
      <div class="swatches">${inksHtml}</div>
      <div class="brush-sizes">
        ${[5, 10, 14]
          .map(
            (sz, i) =>
              `<button type="button" class="brush-btn ${appState.brushSize === sz ? "active" : ""}" data-bsz="${sz}" aria-label="Brush ${["small", "medium", "large"][i]}"><i style="width:${sz}px;height:${sz}px"></i></button>`
          )
          .join("")}
      </div>
    </div>
    <div class="shirt-row">
      <span class="shirt-row-label">SHIRT</span>
      <div class="swatches shirt-swatches">${shirtHtml}</div>
    </div>
  `;

  container.querySelectorAll("[data-ink]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.colorIdx = Number(b.dataset.ink);
      renderPaletteControls(container, { onRedraw });
    });
  });
  container.querySelectorAll("[data-bsz]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.brushSize = Number(b.dataset.bsz);
      renderPaletteControls(container, { onRedraw });
    });
  });
  container.querySelectorAll("[data-sbg]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.shirtBg = b.dataset.sbg;
      // Smart ink contrast: avoid drawing black-on-black or white-on-white on fresh canvas
      if (appState.strokes.length === 0) {
        if (!isLightHex(appState.shirtBg) && appState.colorIdx === 0) appState.colorIdx = 1;
        else if (isLightHex(appState.shirtBg) && appState.colorIdx === 1) appState.colorIdx = 0;
      }
      renderPaletteControls(container, { onRedraw });
      onRedraw();
    });
  });
}

// ---------------------------------------------------------------------------
// Stage 1: Remix Over Pre-Made Base Template + Pick Pre-Filled Slogan
// ---------------------------------------------------------------------------
function renderStage1Creator(st) {
  rootEl.dataset.screenKey = inputScreenKey(st) || "";
  const step = appState.stage1Step;
  const tplIds = st.dealtTemplates || [];
  if (appState.baseId !== null && !tplIds.includes(appState.baseId)) appState.baseId = null;

  if (step === "draw") {
    rootEl.innerHTML = `
      <div class="draw-shell">
        <div class="seg-tabs" style="margin-bottom:0;">
          <button type="button" class="seg-tab active" data-s1="draw">1. Draw Art</button>
          <button type="button" class="seg-tab" data-s1="slogan">2. Pick Slogan →</button>
        </div>
        <div class="strip-scroll" id="s1-tpl-strip"></div>
        <div class="canvas-fit"><div class="canvas-stage" id="draw-stage"></div></div>
        <div class="tool-strip">
          ${toolBtn("btn-undo", "undo", "Undo")}
          ${toolBtn("btn-redo", "redo", "Redo")}
          ${toolBtn("btn-clear", "clear", "Clear")}
        </div>
        <div id="palette-mount"></div>
        <button type="button" id="btn-s1-next" class="btn btn-primary">NEXT: PICK SLOGAN →</button>
      </div>
    `;

    const strip = document.getElementById("s1-tpl-strip");
    const blankBtn = document.createElement("button");
    blankBtn.type = "button";
    blankBtn.className = `tpl-thumb tpl-blank ${appState.baseId === null ? "active" : ""}`;
    blankBtn.textContent = "BLANK";
    blankBtn.setAttribute("aria-label", "Blank shirt, draw from scratch");
    blankBtn.addEventListener("click", () => {
      appState.baseId = null;
      strip.querySelectorAll(".tpl-thumb").forEach((el) => el.classList.remove("active"));
      blankBtn.classList.add("active");
      canvasApi.redrawTemplate();
    });
    strip.appendChild(blankBtn);
    for (const tid of tplIds) {
      const btn = document.createElement("canvas");
      btn.width = 60;
      btn.height = 60;
      btn.className = `tpl-thumb ${appState.baseId === tid ? "active" : ""}`;
      const tpl = assets.templatesById.get(tid);
      if (tpl?.s) drawStrokesToCanvas(btn.getContext("2d"), tpl.s, 60, 60, 1.0);
      btn.addEventListener("click", () => {
        appState.baseId = tid;
        strip.querySelectorAll(".tpl-thumb").forEach((el) => el.classList.remove("active"));
        btn.classList.add("active");
        canvasApi.redrawTemplate();
      });
      strip.appendChild(btn);
    }

    const canvasApi = mountDrawingCanvas({
      stageEl: document.getElementById("draw-stage"),
      getBaseTemplate: () => (appState.baseId === null ? null : assets.templatesById.get(appState.baseId)),
      getBg: () => appState.shirtBg,
    });
    renderPaletteControls(document.getElementById("palette-mount"), {
      onRedraw: canvasApi.redrawTemplate,
    });

    document.getElementById("btn-undo").onclick = () => {
      if (appState.strokes.length) appState.redoStack.push(appState.strokes.pop());
      canvasApi.redrawStrokes();
    };
    document.getElementById("btn-redo").onclick = () => {
      if (appState.redoStack.length) appState.strokes.push(appState.redoStack.pop());
      canvasApi.redrawStrokes();
    };
    document.getElementById("btn-clear").onclick = () => {
      appState.strokes = [];
      appState.redoStack = [];
      canvasApi.redrawStrokes();
    };
    const goNext = () => {
      if (appState.baseId === null && appState.strokes.length === 0) {
        return showToast("Draw something first or pick a base image!");
      }
      appState.stage1Step = "slogan";
      syncDrawWakeLock(false);
      renderStage1Creator(appState.serverState);
    };
    document.getElementById("btn-s1-next").onclick = goNext;
    rootEl.querySelector('[data-s1="slogan"]').onclick = goNext;
  } else {
    const slogans = st.dealtSlogans || [];
    const selectedSlogan = slogans.find((s) => s.id === appState.stage1SloganId) || slogans[0];
    if (selectedSlogan) appState.stage1SloganId = selectedSlogan.id;
    const { payload } = encodeDrawingPayload({
      bg: appState.shirtBg,
      baseId: appState.baseId,
      strokes: appState.strokes,
    });

    rootEl.innerHTML = `
      <div class="draw-shell">
        <div class="seg-tabs" style="margin-bottom:0;">
          <button type="button" class="seg-tab" data-s1="draw">← 1. Draw Art</button>
          <button type="button" class="seg-tab active" data-s1="slogan">2. Pick Slogan</button>
        </div>
        <div id="s1-preview" class="assemble-preview"></div>
        <div class="slogan-chips" id="s1-slogans">
          ${slogans
            .map(
              (s) =>
                `<button type="button" class="slogan-chip ${s.id === appState.stage1SloganId ? "selected" : ""}" data-sl="${s.id}">${s.text}</button>`
            )
            .join("")}
        </div>
        <button type="button" id="btn-s1-submit" class="btn btn-lime">SUBMIT SHIRT</button>
      </div>
    `;

    const previewEl = document.getElementById("s1-preview");
    const updatePreview = () => {
      const slObj = slogans.find((s) => s.id === appState.stage1SloganId);
      renderShirt(previewEl, { ...payload, sloganText: slObj?.text || "" }, { assetBase: "./assets" });
    };
    updatePreview();

    rootEl.querySelectorAll("[data-sl]").forEach((b) => {
      b.addEventListener("click", () => {
        appState.stage1SloganId = Number(b.dataset.sl);
        rootEl.querySelectorAll("[data-sl]").forEach((x) => x.classList.remove("selected"));
        b.classList.add("selected");
        updatePreview();
      });
    });

    rootEl.querySelector('[data-s1="draw"]').onclick = () => {
      appState.stage1Step = "draw";
      syncDrawWakeLock(true);
      renderStage1Creator(appState.serverState);
    };
    document.getElementById("btn-s1-submit").onclick = () => {
      const { payload: finalP, bytes } = encodeDrawingPayload({
        bg: appState.shirtBg,
        baseId: appState.baseId,
        strokes: appState.strokes,
      });
      if (bytes > 20480) return showToast("Drawing too complex — please clear a few strokes");
      send({
        type: "stage1_submit",
        payload: { ...finalP, sloganId: appState.stage1SloganId },
      });
    };
  }
}

// ---------------------------------------------------------------------------
// Stage 1 Voting & Runoff
// ---------------------------------------------------------------------------
function renderStage1Ballot(st, isRunoff) {
  const data = isRunoff ? st.runoff : st.ballot;
  if (!data) {
    return renderWaitCard(
      isRunoff ? "Other Group Runoff" : "Waiting on Other Groups",
      "You're all set — watch the Big Screen!"
    );
  }
  const twoUp = data.entries.length === 2;
  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;margin:${twoUp ? "auto 0" : "0"};">
      <h2 class="display-title" style="font-size:28px;">${isRunoff ? "TIE RUNOFF — PICK 1!" : "VOTE FOR THE BEST SHIRT!"}</h2>
      <div class="vote-grid ${twoUp ? "two-up" : ""}" id="s1-vote-grid"></div>
    </div>
  `;
  const grid = document.getElementById("s1-vote-grid");
  for (const entry of data.entries) {
    const picked = data.votedShirtId === entry.id;
    const card = document.createElement("button");
    card.type = "button";
    card.className = `vote-card ${picked ? "picked" : ""}`;
    const shirtMount = document.createElement("div");
    shirtMount.className = "vote-shirt-slot";
    const badge = document.createElement("div");
    badge.className = "vote-badge";
    badge.textContent = picked ? "VOTED!" : "VOTE THIS";
    card.appendChild(shirtMount);
    if (twoUp) {
      const meta = document.createElement("div");
      meta.className = "vote-meta";
      const sl = document.createElement("div");
      sl.className = "vote-slogan-readout";
      sl.textContent = `"${entry.sloganText || ""}"`;
      meta.appendChild(sl);
      meta.appendChild(badge);
      card.appendChild(meta);
    } else {
      card.appendChild(badge);
    }
    card.addEventListener("click", () => {
      vibrate(14);
      send({ type: isRunoff ? "stage1_runoff_vote" : "stage1_vote", shirtId: entry.id });
    });
    grid.appendChild(card);
    renderShirt(shirtMount, entry, { assetBase: "./assets", showShadow: false });
  }
}

// ---------------------------------------------------------------------------
// Stage 2: Drawing (Blank OR Base Template) + Slogans (Custom OR Pre-Filled) + Assemble
// ---------------------------------------------------------------------------
function renderStage2Draw(st) {
  rootEl.dataset.screenKey = inputScreenKey(st) || "";
  const mode = appState.stage2DrawMode;
  if (mode === "blank") appState.baseId = null;
  else if (appState.baseId === null) appState.baseId = 0;

  rootEl.innerHTML = `
    <div class="draw-shell">
      <div class="seg-tabs" style="margin-bottom:0;">
        <button type="button" class="seg-tab ${mode === "blank" ? "active" : ""}" data-dm="blank">Blank Canvas</button>
        <button type="button" class="seg-tab ${mode === "template" ? "active" : ""}" data-dm="template">Base Image</button>
      </div>
      <div class="strip-scroll" id="s2-tpl-strip" ${mode === "blank" ? "hidden" : ""}></div>
      <div class="canvas-fit"><div class="canvas-stage" id="draw-stage"></div></div>
      <div class="tool-strip">
        ${toolBtn("btn-undo", "undo", "Undo")}
        ${toolBtn("btn-redo", "redo", "Redo")}
        ${toolBtn("btn-clear", "clear", "Clear")}
        ${toolBtn("btn-idea", "idea", "Drawing idea")}
      </div>
      <div id="palette-mount"></div>
      <button type="button" id="btn-s2-draw-submit" class="btn btn-primary">SUBMIT DRAWING (${(st.drawDone || 0) + 1}/${st.drawTarget})</button>
    </div>
  `;

  if (mode === "template") {
    const strip = document.getElementById("s2-tpl-strip");
    for (const tpl of assets.templates.slice(0, 24)) {
      const btn = document.createElement("canvas");
      btn.width = 60;
      btn.height = 60;
      btn.className = `tpl-thumb ${appState.baseId === tpl.tid ? "active" : ""}`;
      drawStrokesToCanvas(btn.getContext("2d"), tpl.s, 60, 60, 1.0);
      btn.addEventListener("click", () => {
        appState.baseId = tpl.tid;
        strip.querySelectorAll(".tpl-thumb").forEach((el) => el.classList.remove("active"));
        btn.classList.add("active");
        canvasApi.redrawTemplate();
      });
      strip.appendChild(btn);
    }
  }

  const canvasApi = mountDrawingCanvas({
    stageEl: document.getElementById("draw-stage"),
    getBaseTemplate: () => (appState.stage2DrawMode === "template" ? assets.templatesById.get(appState.baseId) : null),
    getBg: () => appState.shirtBg,
  });
  renderPaletteControls(document.getElementById("palette-mount"), {
    onRedraw: canvasApi.redrawTemplate,
  });

  rootEl.querySelectorAll("[data-dm]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.stage2DrawMode = b.dataset.dm;
      renderStage2Draw(appState.serverState);
    });
  });

  document.getElementById("btn-undo").onclick = () => {
    if (appState.strokes.length) appState.redoStack.push(appState.strokes.pop());
    canvasApi.redrawStrokes();
  };
  document.getElementById("btn-redo").onclick = () => {
    if (appState.redoStack.length) appState.strokes.push(appState.redoStack.pop());
    canvasApi.redrawStrokes();
  };
  document.getElementById("btn-clear").onclick = () => {
    appState.strokes = [];
    appState.redoStack = [];
    canvasApi.redrawStrokes();
  };
  document.getElementById("btn-idea").onclick = async () => {
    const base = getBasePathPrefix();
    const res = await fetch(`${base}/assets/content/suggestions.json`).then((r) => r.json());
    const list = res.drawing || [];
    if (list.length) showToast(`Idea: ${list[Math.floor(Math.random() * list.length)]}`, "#1a6b73");
  };
  document.getElementById("btn-s2-draw-submit").onclick = () => {
    const baseId = appState.stage2DrawMode === "template" ? appState.baseId : null;
    if (baseId === null && appState.strokes.length === 0) {
      return showToast("Draw something first or pick a Base Image!");
    }
    const { payload, bytes } = encodeDrawingPayload({
      bg: appState.shirtBg,
      baseId,
      strokes: appState.strokes,
    });
    if (bytes > 20480) return showToast("Drawing too complex — undo a few strokes");
    // keep the drawing if the socket is down, so the player can press SUBMIT again once reconnected
    if (!send({ type: "stage2_draw", payload })) return;
    appState.strokes = [];
    appState.redoStack = [];
  };
}

function renderStage2Slogans(st) {
  const done = st.sloganDone || 0;
  const target = st.sloganTarget || 3;
  const bonus = done >= target;
  const choices = st.dealtSlogans || [];

  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span class="field-label" style="margin:0;">${bonus ? "BONUS SLOGAN!" : `WRITE A SLOGAN (${done + 1}/${target})`}</span>
          <span id="sl-len" style="font-size:12px;color:var(--ink-muted);">0/70</span>
        </div>
        <input id="sl-input" class="text-input" maxlength="70" placeholder="TYPE SOMETHING HILARIOUS..." value="${appState.draftSloganText}" />
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button type="button" id="btn-sl-inspire" class="btn btn-secondary" style="flex:1;">Inspire Me</button>
          <button type="button" id="btn-sl-send" class="btn btn-primary" style="flex:2;">SUBMIT SLOGAN</button>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span class="field-label" style="margin:0;">OR PICK A PRE-FILLED SLOGAN</span>
          <button type="button" id="btn-sl-reroll" class="btn btn-secondary" style="min-height:34px;padding:4px 10px;">Shuffle</button>
        </div>
        <div class="slogan-chips">
          ${choices
            .map((c) => `<button type="button" class="slogan-chip" data-prefill="${c.id}">${c.text}</button>`)
            .join("")}
        </div>
      </div>
    </div>
  `;

  const inp = document.getElementById("sl-input");
  const lenEl = document.getElementById("sl-len");
  inp.addEventListener("input", () => {
    appState.draftSloganText = inp.value;
    lenEl.textContent = `${inp.value.length}/70`;
  });
  document.getElementById("btn-sl-send").onclick = () => {
    const txt = inp.value.trim();
    if (!txt) return showToast("Write a slogan or tap one below!");
    if (send({ type: "stage2_slogan", text: txt })) appState.draftSloganText = "";
  };
  document.getElementById("btn-sl-reroll").onclick = () => send({ type: "stage2_reroll_slogans" });
  document.getElementById("btn-sl-inspire").onclick = async () => {
    const base = getBasePathPrefix();
    const res = await fetch(`${base}/assets/content/suggestions.json`).then((r) => r.json());
    const list = res.slogan || [];
    if (list.length) showToast(list[Math.floor(Math.random() * list.length)], "#1a6b73");
  };
  rootEl.querySelectorAll("[data-prefill]").forEach((b) => {
    b.addEventListener("click", () => {
      send({ type: "stage2_slogan", sloganId: Number(b.dataset.prefill) });
    });
  });
}

function renderAudienceSuggestionScreen(st, label) {
  rootEl.innerHTML = `
    <div class="card" style="margin:auto 0;display:flex;flex-direction:column;gap:12px;">
      <h2 class="display-title" style="font-size:26px;">AUDIENCE BOX</h2>
      <p class="subtitle" style="margin:0;">Send a prompt to the Big Screen during ${label}!</p>
      <input id="aud-sug-input" class="text-input" maxlength="45" placeholder="Something ridiculous (max 45)..." />
      <button type="button" id="btn-aud-sug" class="btn btn-primary">SEND SUGGESTION</button>
    </div>
  `;
  document.getElementById("btn-aud-sug").onclick = () => {
    const inp = document.getElementById("aud-sug-input");
    const txt = inp.value.trim();
    if (!txt) return;
    send({ type: "audience_suggestion", text: txt });
    inp.value = "";
    showToast("Sent to Big Screen!", "#44d582");
  };
}

function renderStage2Assemble(st) {
  const hand = st.hand || { drawings: [], slogans: [] };
  const drawings = hand.drawings || [];
  const slogans = hand.slogans || [];
  if (!drawings.some((d) => d.id === appState.stage2SelectedDrawingId)) {
    appState.stage2SelectedDrawingId = drawings[0]?.id || null;
    appState.stage2AssembleBg = drawings[0]?.bg || "#626060";
  }
  if (!slogans.some((s) => s.id === appState.stage2SelectedSloganId)) {
    appState.stage2SelectedSloganId = slogans[0]?.id || null;
  }

  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div id="assemble-shirt" class="assemble-preview"></div>
      <div>
        <span class="field-label">1. Pick Drawing</span>
        <div class="strip-scroll" id="as-draw-strip"></div>
      </div>
      <div>
        <span class="field-label">Shirt Color</span>
        <div class="swatches shirt-swatches" id="as-colors">
          ${SHIRT_COLORS.map(
            (c) =>
              `<button type="button" class="swatch-btn ${appState.stage2AssembleBg === c.hex ? "active" : ""}" style="background:${c.hex}" data-abg="${c.hex}"></button>`
          ).join("")}
        </div>
      </div>
      <div>
        <span class="field-label">2. Pick Slogan</span>
        <div class="slogan-chips">
          ${slogans
            .map(
              (s) =>
                `<button type="button" class="slogan-chip ${s.id === appState.stage2SelectedSloganId ? "selected" : ""}" data-asl="${s.id}">${s.text}</button>`
            )
            .join("")}
        </div>
      </div>
      <button type="button" id="btn-as-lock" class="btn btn-lime">LOCK IN SHIRT!</button>
    </div>
  `;

  const previewMount = document.getElementById("assemble-shirt");
  function refreshPreview() {
    const d = drawings.find((x) => x.id === appState.stage2SelectedDrawingId) || drawings[0];
    const sl = slogans.find((x) => x.id === appState.stage2SelectedSloganId) || slogans[0];
    if (d && sl) {
      renderShirt(
        previewMount,
        { bg: appState.stage2AssembleBg || d.bg, baseId: d.baseId, s: d.s, sloganText: sl.text },
        { assetBase: "./assets" }
      );
    }
  }
  refreshPreview();

  const strip = document.getElementById("as-draw-strip");
  for (const d of drawings) {
    const c = document.createElement("canvas");
    c.width = 72;
    c.height = 72;
    c.className = `tpl-thumb ${d.id === appState.stage2SelectedDrawingId ? "active" : ""}`;
    c.style.flex = "0 0 72px";
    c.style.height = "72px";
    c.style.background = d.bg || "#626060";
    const ctx = c.getContext("2d");
    const baseTpl = d.baseId !== null && d.baseId !== undefined ? assets.templatesById.get(Number(d.baseId)) : null;
    if (baseTpl?.s) drawStrokesToCanvas(ctx, baseTpl.s, 72, 72, 1.0);
    if (d.s) drawStrokesToCanvas(ctx, d.s, 72, 72, 1.0);
    c.addEventListener("click", () => {
      appState.stage2SelectedDrawingId = d.id;
      appState.stage2AssembleBg = d.bg || "#626060";
      renderStage2Assemble(appState.serverState);
    });
    strip.appendChild(c);
  }

  rootEl.querySelectorAll("[data-abg]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.stage2AssembleBg = b.dataset.abg;
      rootEl.querySelectorAll("[data-abg]").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      refreshPreview();
    });
  });
  rootEl.querySelectorAll("[data-asl]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.stage2SelectedSloganId = b.dataset.asl;
      rootEl.querySelectorAll("[data-asl]").forEach((x) => x.classList.remove("selected"));
      b.classList.add("selected");
      refreshPreview();
    });
  });
  document.getElementById("btn-as-lock").onclick = () => {
    send({
      type: "stage2_assemble",
      drawingId: appState.stage2SelectedDrawingId,
      sloganId: appState.stage2SelectedSloganId,
      bg: appState.stage2AssembleBg,
    });
  };
}

function renderCrowdCut(st) {
  const pairs = st.crowdCutPairs || [];
  const nextPair = pairs.find((p) => !p.votedShirtId);
  if (!nextPair) {
    return renderWaitCard("Preliminary Votes In!", "Seeding the Top 16 Gauntlet on the Big Screen...");
  }
  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;margin:auto 0;">
      <h2 class="display-title" style="font-size:26px;">CROWD CUT (${nextPair.pairIndex + 1}/${pairs.length})</h2>
      <div class="vote-grid" id="cc-grid"></div>
    </div>
  `;
  const grid = document.getElementById("cc-grid");
  for (const sh of [nextPair.left, nextPair.right]) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "vote-card";
    const mount = document.createElement("div");
    const badge = document.createElement("div");
    badge.className = "vote-badge";
    badge.textContent = "PICK THIS";
    card.appendChild(mount);
    card.appendChild(badge);
    card.onclick = () => send({ type: "stage2_crowdcut_vote", pairIndex: nextPair.pairIndex, shirtId: sh.id });
    grid.appendChild(card);
    renderShirt(mount, sh, { assetBase: "./assets", showShadow: false });
  }
}

function renderStage2BattleVote(st) {
  const b = st.battle;
  if (!b) return renderWaitCard("Get Ready!", "Waiting for matchup...");
  rootEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;margin:auto 0;">
      <h2 class="display-title" style="font-size:28px;">WHICH SHIRT WINS?</h2>
      <div class="vote-grid two-up" id="s2-vote-grid"></div>
      ${b.votedSide ? `<p class="subtitle" style="color:var(--round2-lime);margin:0;">VOTE LOCKED IN! You can switch before time runs out.</p>` : ""}
    </div>
  `;
  const grid = document.getElementById("s2-vote-grid");
  for (const [side, sh] of [["left", b.left], ["right", b.right]]) {
    const picked = b.votedSide === side;
    const card = document.createElement("button");
    card.type = "button";
    card.className = `vote-card side-${side} ${picked ? "picked" : ""}`;
    const mount = document.createElement("div");
    mount.className = "vote-shirt-slot";
    const meta = document.createElement("div");
    meta.className = "vote-meta";
    const sl = document.createElement("div");
    sl.className = "vote-slogan-readout";
    sl.textContent = `"${sh.sloganText || ""}"`;
    const badge = document.createElement("div");
    badge.className = "vote-badge";
    badge.textContent = picked ? "VOTED!" : `VOTE ${side.toUpperCase()}`;
    meta.appendChild(sl);
    meta.appendChild(badge);
    card.appendChild(mount);
    card.appendChild(meta);
    card.onclick = () => {
      vibrate(14);
      send({ type: "stage2_battle_vote", side });
    };
    grid.appendChild(card);
    renderShirt(mount, sh, { assetBase: "./assets", showShadow: false });
  }
}

window.addEventListener("pagehide", () => {
  if (ws && ws.readyState === 1) {
    try { ws.close(1000, "pagehide"); } catch {}
  }
});

(async function init() {
  assets = await loadShirtAssets("./assets");
  connectWs();
})();
