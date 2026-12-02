const metaEl = document.getElementById("host-meta");
const settingsEl = document.getElementById("settings-list");
const selfieGrid = document.getElementById("selfie-grid");
const selfieCnt = document.getElementById("selfie-cnt");

const btnStart = document.getElementById("btn-start");
const btnPause = document.getElementById("btn-pause");
const btnSkip = document.getElementById("btn-skip");
const btnAgain = document.getElementById("btn-again");
const btnCensorL = document.getElementById("btn-censor-l");
const btnCensorR = document.getElementById("btn-censor-r");

let ws = null;
function getBase() {
  const idx = window.location.pathname.indexOf("/host");
  return idx >= 0 ? window.location.pathname.slice(0, idx) : "";
}

function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function connect() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${window.location.host}${getBase()}/ws?role=host`);
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "host_state") render(msg.state);
  });
  ws.addEventListener("close", () => setTimeout(connect, 1000));
}

function render(st) {
  metaEl.textContent = `Room: ${st.roomCode} | Phase: ${st.phase} | Total Players: ${st.totalPlayers} | Active: ${st.activeCount} ${st.paused ? "| PAUSED" : ""}`;
  btnStart.disabled = st.phase !== "Lobby" || st.activeCount < 3;
  btnPause.disabled = st.phase === "Lobby" || st.phase === "PostGame";
  btnSkip.disabled = st.phase === "Lobby" || st.phase === "PostGame";
  btnCensorL.disabled = !st.canCensor || st.leftCensored;
  btnCensorR.disabled = !st.canCensor || st.rightCensored;
  btnCensorL.textContent = st.leftCensored ? "LEFT CENSORED ✓" : "CENSOR LEFT SHIRT";
  btnCensorR.textContent = st.rightCensored ? "RIGHT CENSORED ✓" : "CENSOR RIGHT SHIRT";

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

  selfieCnt.textContent = String(st.selfies.length);
  selfieGrid.innerHTML = "";
  for (const s of st.selfies) {
    const card = document.createElement("div");
    card.className = "selfie-item";
    card.innerHTML = `
      <img src="./api/avatar/${s.avatarHash}" alt="${s.name}" />
      <div style="font-size:12px;font-weight:700;">${s.name}</div>
      <button type="button" class="btn red" style="padding:4px 8px;font-size:11px;">Reset</button>
    `;
    card.querySelector("button").onclick = () => send({ type: "reset_avatar", playerId: s.playerId });
    selfieGrid.appendChild(card);
  }
}

btnStart.onclick = () => send({ type: "start_game" });
btnPause.onclick = () => send({ type: "pause_toggle" });
btnSkip.onclick = () => send({ type: "skip_phase" });
btnAgain.onclick = () => send({ type: "play_again" });
btnCensorL.onclick = () => send({ type: "censor_shirt", side: "left" });
btnCensorR.onclick = () => send({ type: "censor_shirt", side: "right" });

connect();
