import { loadShirtAssets, renderShirt } from "../shared/shirt-renderer.mjs";

const metaEl = document.getElementById("host-meta");
const settingsEl = document.getElementById("settings-list");
const selfieGrid = document.getElementById("selfie-grid");
const selfieCnt = document.getElementById("selfie-cnt");
const playerCnt = document.getElementById("player-cnt");
const offlinePill = document.getElementById("offline-pill");
const btnClearOffline = document.getElementById("btn-clear-offline");
const playerSearch = document.getElementById("player-search");
const playerListEl = document.getElementById("player-list");
const pinGate = document.getElementById("host-pin-gate");
const pinForm = document.getElementById("host-pin-form");
const pinInput = document.getElementById("host-pin-input");
const pinErr = document.getElementById("host-pin-err");

const btnTutOverlay = document.getElementById("btn-tut-overlay");
const btnStart = document.getElementById("btn-start");
const btnPause = document.getElementById("btn-pause");
const btnSkip = document.getElementById("btn-skip");
const btnAgain = document.getElementById("btn-again");
const btnCensorL = document.getElementById("btn-censor-l");
const btnCensorR = document.getElementById("btn-censor-r");
const censorLName = document.getElementById("censor-l-name");
const censorRName = document.getElementById("censor-r-name");
const censorLShirt = document.getElementById("censor-l-shirt");
const censorRShirt = document.getElementById("censor-r-shirt");

let ws = null;
let lastState = null;
let lastShirtSigL = "";
let lastShirtSigR = "";
let savedPin = sessionStorage.getItem("teeko_host_pin") || "";

function getBase() {
  const idx = window.location.pathname.indexOf("/host");
  return idx >= 0 ? window.location.pathname.slice(0, idx) : "";
}

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function connect() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const pinQs = savedPin ? `&pin=${encodeURIComponent(savedPin)}` : "";
  ws = new WebSocket(`${proto}//${window.location.host}${getBase()}/ws?role=host${pinQs}`);
  ws.addEventListener("message", async (ev) => {
    let raw = ev.data;
    if (raw instanceof Blob) raw = await raw.text();
    const msg = JSON.parse(raw);
    if (msg.type === "host_auth_required") {
      if (pinGate) pinGate.hidden = false;
      pinInput?.focus();
    } else if (msg.type === "host_auth_error") {
      savedPin = "";
      sessionStorage.removeItem("teeko_host_pin");
      if (pinGate) pinGate.hidden = false;
      if (pinErr) pinErr.hidden = false;
      pinInput?.select();
    } else if (msg.type === "host_auth_ok") {
      if (pinGate) pinGate.hidden = true;
      if (pinErr) pinErr.hidden = true;
    } else if (msg.type === "host_state") {
      if (pinGate) pinGate.hidden = true;
      lastState = msg.state;
      render(msg.state);
    }
  });
  ws.addEventListener("close", () => setTimeout(connect, 1000));
}

pinForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  const pin = (pinInput?.value || "").trim();
  if (!pin) return;
  savedPin = pin;
  sessionStorage.setItem("teeko_host_pin", pin);
  if (pinErr) pinErr.hidden = true;
  send({ type: "host_auth", pin });
});

function renderPlayerList(st) {
  const q = (playerSearch.value || "").trim().toLowerCase();
  const list = (st.players || []).filter((p) => !q || p.name.toLowerCase().includes(q));
  playerCnt.textContent = String((st.players || []).length);
  playerListEl.innerHTML = "";

  for (const p of list.slice(0, 60)) {
    const row = document.createElement("div");
    row.className = "player-row";
    row.innerHTML = `
      <div class="player-row-meta">
        <span style="opacity:${p.connected ? 1 : 0.45};">${p.name}</span>
        ${p.isVIP ? `<span class="pill-tag">VIP</span>` : ""}
        ${p.role === "audience" ? `<span class="pill-tag aud">AUD</span>` : ""}
      </div>
      <div style="display:flex;gap:5px;">
        ${!p.isVIP ? `<button type="button" class="btn gold sm" data-vip="${p.id}">Make VIP</button>` : ""}
        <button type="button" class="btn secondary sm" data-ren="${p.id}">Rename</button>
        <button type="button" class="btn red sm" data-kick="${p.id}">Kick</button>
      </div>
    `;
    row.querySelector("[data-vip]")?.addEventListener("click", () => {
      send({ type: "transfer_vip", playerId: p.id });
    });
    row.querySelector("[data-ren]")?.addEventListener("click", () => {
      const next = window.prompt(`Rename ${p.name} (max 12 chars):`, p.name);
      if (next && next.trim()) send({ type: "rename_player", playerId: p.id, name: next.trim() });
    });
    row.querySelector("[data-kick]")?.addEventListener("click", () => {
      send({ type: "kick_player", playerId: p.id });
    });
    playerListEl.appendChild(row);
  }
}

function renderCensorPreviews(st) {
  const f = st.battleFighters;
  if (!f || !st.canCensor) {
    censorLName.textContent = "LEFT CONTENDER";
    censorRName.textContent = "RIGHT CONTENDER";
    if (lastShirtSigL !== "") {
      lastShirtSigL = "";
      censorLShirt.innerHTML = `<div class="censor-empty">No active battle</div>`;
    }
    if (lastShirtSigR !== "") {
      lastShirtSigR = "";
      censorRShirt.innerHTML = `<div class="censor-empty">No active battle</div>`;
    }
    return;
  }

  censorLName.textContent = `LEFT · ${f.left.designerName}`;
  censorRName.textContent = `RIGHT · ${f.right.designerName}`;

  const sigL = `${f.left.id}:${f.left.censored}:${f.left.sloganText}`;
  if (sigL !== lastShirtSigL) {
    lastShirtSigL = sigL;
    renderShirt(censorLShirt, f.left, { assetBase: "./assets", showShadow: false });
  }
  const sigR = `${f.right.id}:${f.right.censored}:${f.right.sloganText}`;
  if (sigR !== lastShirtSigR) {
    lastShirtSigR = sigR;
    renderShirt(censorRShirt, f.right, { assetBase: "./assets", showShadow: false });
  }
}

function render(st) {
  const off = st.offlineCount || 0;
  metaEl.textContent = `Room: ${st.roomCode} · Phase: ${st.phase} · Online: ${st.connectedCount ?? st.totalPlayers}/${st.totalPlayers}${off ? ` · Offline: ${off}` : ""}${st.paused ? " · PAUSED" : ""}${st.hurryUp ? " · HURRY UP!" : ""}`;
  if (offlinePill) {
    offlinePill.textContent = `OFFLINE: ${off}`;
    offlinePill.hidden = off === 0;
  }
  if (btnClearOffline) btnClearOffline.disabled = off === 0;
  btnStart.disabled = st.phase !== "Lobby" || st.activeCount < 3;
  btnPause.disabled = st.phase === "Lobby" || st.phase === "PostGame";
  btnSkip.disabled = st.phase === "Lobby" || st.phase === "PostGame";
  btnCensorL.disabled = !st.canCensor || st.leftCensored;
  btnCensorR.disabled = !st.canCensor || st.rightCensored;
  btnCensorL.textContent = st.leftCensored ? "LEFT CENSORED ✓" : "CENSOR LEFT SHIRT";
  btnCensorR.textContent = st.rightCensored ? "RIGHT CENSORED ✓" : "CENSOR RIGHT SHIRT";

  btnTutOverlay.textContent = st.tutorialOverlay ? "HIDE TUTORIAL ON TV" : "SHOW TUTORIAL ON TV";
  btnTutOverlay.classList.toggle("active-tut", Boolean(st.tutorialOverlay));

  const toggles = [
    ["quickTraining", "Quick Training (Faster Stage 2)"],
    ["extendedTimers", "Extended Timers"],
    ["balancedAudience", "Balanced 50/50 Audience Vote"],
    ["crowdCutEnabled", "Crowd Cut (17-31 Finalists)"],
  ];
  settingsEl.innerHTML = `
    <div class="setting-row">
      <span>Stage 1 Group Size</span>
      <select id="sel-gsize">
        ${[4, 5, 6].map((n) => `<option value="${n}" ${st.settings.stage1GroupSize === n ? "selected" : ""}>${n} Players</option>`).join("")}
      </select>
    </div>
    ${toggles
      .map(
        ([k, label]) => `
      <label class="setting-row">
        <span>${label}</span>
        <input type="checkbox" data-set="${k}" ${st.settings[k] ? "checked" : ""} />
      </label>
    `
      )
      .join("")}
  `;
  document.getElementById("sel-gsize").onchange = (e) => {
    send({ type: "update_settings", settings: { stage1GroupSize: Number(e.target.value) } });
  };
  settingsEl.querySelectorAll("[data-set]").forEach((cb) => {
    cb.onchange = () => {
      send({ type: "update_settings", settings: { [cb.dataset.set]: cb.checked } });
    };
  });

  renderCensorPreviews(st);
  renderPlayerList(st);

  selfieCnt.textContent = String(st.selfies.length);
  selfieGrid.innerHTML = "";
  for (const s of st.selfies) {
    const card = document.createElement("div");
    card.className = "selfie-item";
    card.innerHTML = `
      <img src="./api/avatar/${s.avatarHash}" alt="${s.name}" />
      <div style="font-size:12px;font-weight:700;">${s.name}</div>
      <button type="button" class="btn red sm">Reset</button>
    `;
    card.querySelector("button").onclick = () => send({ type: "reset_avatar", playerId: s.playerId });
    selfieGrid.appendChild(card);
  }
}

playerSearch.addEventListener("input", () => {
  if (lastState) renderPlayerList(lastState);
});

btnClearOffline?.addEventListener("click", () => send({ type: "kick_offline" }));
btnTutOverlay.onclick = () => send({ type: "toggle_tutorial" });
btnStart.onclick = () => send({ type: "start_game" });
btnPause.onclick = () => send({ type: "pause_toggle" });
btnSkip.onclick = () => send({ type: "skip_phase" });
btnAgain.onclick = () => send({ type: "play_again" });
btnCensorL.onclick = () => send({ type: "censor_shirt", side: "left" });
btnCensorR.onclick = () => send({ type: "censor_shirt", side: "right" });

loadShirtAssets("./assets").then(connect);
