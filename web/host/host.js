const PIN_KEY = 'brk_host_pin_v1';

const elLogin = document.getElementById('login-card');
const elDash = document.getElementById('dash');
const elPinForm = document.getElementById('pin-form');
const elPinInput = document.getElementById('pin-input');
const elErr = document.getElementById('login-err');
const elDashErr = document.getElementById('dash-err');
const elRoom = document.getElementById('room-pill');
const elModePill = document.getElementById('mode-pill');
const elMeta = document.getElementById('sub-meta');
const elBtnLan = document.getElementById('btn-mode-lan');
const elBtnInternet = document.getElementById('btn-mode-internet');
const elBtnLock = document.getElementById('btn-lock-lobby');
const elHostingSub = document.getElementById('hosting-sub');
const elHostingUrl = document.getElementById('hosting-join-url');
const elHostingUrlLbl = document.getElementById('hosting-url-lbl');
const elCapPill = document.getElementById('cap-pill');
const elTunnelHint = document.getElementById('tunnel-hint');
const elBtnCopyJoin = document.getElementById('btn-copy-join');

let ws = null;
let state = null;
let authed = false;
let reconnectAttempt = 0;
let reconnectTimer = null;
let dashErrTimer = null;
let settingsSynced = false;

const urlParams = new URLSearchParams(location.search);
const urlPin = urlParams.get('pin');
if (urlPin) {
  sessionStorage.setItem(PIN_KEY, urlPin);
  history.replaceState(null, '', location.pathname);
}
let currentPin = urlPin || sessionStorage.getItem(PIN_KEY) || '';

function send(t, d = {}) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ t, v: 1, d }));
    return true;
  }
  return false;
}

function showDashError(msg) {
  elDashErr.textContent = msg;
  elDashErr.classList.remove('hidden');
  clearTimeout(dashErrTimer);
  dashErrTimer = setTimeout(() => elDashErr.classList.add('hidden'), 6000);
}

function connect(pin) {
  clearTimeout(reconnectTimer);
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  currentPin = String(pin || '').trim();
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  ws.addEventListener('open', () => {
    reconnectAttempt = 0;
    send('HOST_AUTH', { pin: currentPin });
  });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'HOST_AUTH_OK') {
      authed = true;
      sessionStorage.setItem(PIN_KEY, currentPin);
      elErr.classList.add('hidden');
      elLogin.classList.add('hidden');
      elDash.classList.remove('hidden');
      elRoom.textContent = m.d.roomCode;
    } else if (m.t === 'BIGSCREEN_STATE') {
      state = m.d;
      renderDash();
    } else if (m.t === 'PAUSE_STATE' && state) {
      state.paused = m.d.paused;
      renderDash();
    } else if (m.t === 'ERROR') {
      if (authed) {
        showDashError(m.d.message || 'Command failed.');
      } else {
        elErr.textContent = m.d.message;
        elErr.classList.remove('hidden');
      }
      if (m.d.code === 'BAD_PIN') {
        authed = false;
        sessionStorage.removeItem(PIN_KEY);
      }
    }
  });
  ws.addEventListener('close', () => {
    if (authed && currentPin) {
      elMeta.textContent = 'Reconnecting to server…';
      const delay = Math.min(5000, 500 * Math.pow(2, reconnectAttempt++));
      reconnectTimer = setTimeout(() => connect(currentPin), delay);
    }
  });
}

setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN) send('HEARTBEAT');
}, 15000);

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderHosting() {
  const h = state?.hosting;
  if (!h) return;

  const isInternet = h.mode === 'internet' || h.tunnelState === 'starting' || h.tunnelState === 'online';
  const isOnline = h.mode === 'internet' && h.tunnelState === 'online' && Boolean(h.publicJoinUrl);
  const isStarting = h.tunnelState === 'starting';

  elBtnLan.classList.toggle('active', !isInternet);
  elBtnInternet.classList.toggle('active', isInternet);
  elBtnInternet.disabled = isStarting;

  if (isStarting) {
    elModePill.textContent = 'STARTING TUNNEL…';
    elModePill.className = 'mode-pill starting';
    elHostingSub.textContent = 'Launching cloudflared quick tunnel. Big Screen QR updates automatically once online.';
    elHostingUrlLbl.textContent = 'LAN LINK (WAITING FOR HTTPS TUNNEL…)';
  } else if (isOnline) {
    elModePill.textContent = 'INTERNET · HTTPS';
    elModePill.className = 'mode-pill internet';
    elHostingSub.textContent = 'Cloudflare HTTPS/WSS Tunnel active, zero port forwarding. Closes automatically on exit.';
    elHostingUrlLbl.textContent = 'PUBLIC HTTPS JOIN LINK (LIVE ON BIG SCREEN QR)';
  } else {
    elModePill.textContent = 'OFFLINE LAN';
    elModePill.className = 'mode-pill lan';
    elHostingSub.textContent = '100% Offline LAN mode, zero external calls. Toggle Internet mode to host remote players.';
    elHostingUrlLbl.textContent = 'LOCAL LAN JOIN LINK';
  }

  elHostingUrl.textContent = h.joinUrl || '';
  elCapPill.textContent = `WS ${h.wsClients ?? 0} / ${h.maxConnections ?? 200}`;

  if (h.error || h.installHint) {
    const hintParts = [];
    if (h.error) hintParts.push(`<strong>Tunnel notice:</strong> ${esc(h.error)}`);
    if (h.installHint) hintParts.push(`Run once in Terminal: <code>${esc(h.installHint)}</code>`);
    elTunnelHint.innerHTML = hintParts.join(' · ');
    elTunnelHint.classList.remove('hidden');
  } else if (!h.cloudflaredAvailable && !isInternet) {
    elTunnelHint.innerHTML = 'Internet mode requires <code>cloudflared</code>. Install with: <code>brew install cloudflared</code>';
    elTunnelHint.classList.remove('hidden');
  } else {
    elTunnelHint.classList.add('hidden');
  }

  const locked = Boolean(state.lobbyLocked);
  elBtnLock.textContent = locked ? 'UNLOCK LOBBY (LOCKED)' : 'LOCK LOBBY';
  elBtnLock.className = locked ? 'btn danger' : 'btn warn';
}

const PHASE_LABELS = {
  LOBBY: 'LOBBY',
  STAGE1_INTRO: 'STAGE 1 · INTRO',
  STAGE1_WRITING: 'STAGE 1 · SCRIERE',
  STAGE1_VOTING: 'STAGE 1 · VOTARE',
  STAGE1_RESULTS: 'STAGE 1 · REZULTATE',
  STAGE2_TRANSITION: 'STAGE 2 · TRANZIȚIE',
  STAGE2_WRITING: 'STAGE 2 · SCRIERE',
  STAGE2_PREDICT: 'STAGE 2 · PARIURI',
  STAGE2_TWIST_REVEAL: 'STAGE 2 · TWIST',
  STAGE2_MATCHUP_INTRO: 'STAGE 2 · INTRO DUEL',
  STAGE2_MATCHUP_VOTE: 'STAGE 2 · VOT DUEL',
  STAGE2_OVERTIME: 'STAGE 2 · PRELUNGIRI',
  STAGE2_MATCHUP_RESULT: 'STAGE 2 · REZULTAT DUEL',
  STAGE2_SCOREBOARD: 'STAGE 2 · CLASAMENT',
  END_GAME: 'FINAL JOC',
};

function renderDash() {
  if (!state) return;
  elRoom.textContent = state.roomCode;
  elMeta.textContent = state.paused
    ? 'PAUSED'
    : state.lobbyLocked
      ? 'Live Host Console · Lobby Locked'
      : 'Live Host Console · Room Code Required';
  document.getElementById('k-phase').textContent = PHASE_LABELS[state.phase] || state.phase;
  document.getElementById('k-players').textContent = state.playerCount;
  document.getElementById('k-conn').textContent = state.connectedCount;
  document.getElementById('k-active').textContent = state.activeCount;
  document.getElementById('btn-pause').textContent = state.paused ? 'RESUME' : 'PAUSE';
  const botPill = document.getElementById('bot-count-pill');
  if (botPill) botPill.textContent = `BOTS: ${state.botCount ?? 0}`;

  renderHosting();

  if (!settingsSynced && state.settings) {
    settingsSynced = true;
    document.getElementById('s-pod').value = String(state.settings.targetGroupSize ?? 5);
    document.getElementById('s-thresh').value = String(state.settings.stage2Threshold ?? 32);
    document.getElementById('s-brackets').value = String(state.settings.stage2Brackets ?? 3);
    document.getElementById('s-aud').value = String(state.settings.audienceWeight ?? 0.3);
    document.getElementById('s-lang').value = state.settings.language || 'ro';
    document.getElementById('s-sfx-only').checked = state.settings.sfxOnly !== false;
    document.getElementById('s-family').checked = Boolean(state.settings.familyFriendly);
    if (state.hosting?.maxConnections) {
      document.getElementById('s-max-conn').value = String(state.hosting.maxConnections);
    }
  }

  // Moderation entries (Stage 2 entries)
  const modList = document.getElementById('mod-list');
  const entries = [];
  if (state.stage2?.tree?.entries) {
    for (const e of Object.values(state.stage2.tree.entries)) {
      if (e.text && !e.isDecoy) entries.push({ id: e.id, text: e.text, censored: e.censored });
    }
  }
  modList.innerHTML = entries.length
    ? entries
        .map(
          (e) => `
          <div class="list-item">
            <span>${esc(e.text)}</span>
            <button class="btn danger" data-censor="${esc(e.id)}" ${e.censored ? 'disabled' : ''}>CENSOR</button>
          </div>`
        )
        .join('')
    : '<div class="hint">No Stage 2 entries to moderate yet (Stage 1 groups auto-filter duplicates).</div>';

  for (const btn of modList.querySelectorAll('[data-censor]')) {
    btn.addEventListener('click', () => send('HOST_COMMAND', { cmd: 'CENSOR', entryId: btn.dataset.censor }));
  }

  const rosterEl = document.getElementById('roster-list');
  const rows = [...(state.leaderboard || [])].sort((a, b) => {
    // Surface AFK & offline players cleanly while keeping rank visible
    const prio = (p) => (!p.connected ? 0 : p.afk ? 1 : 2);
    return prio(a) - prio(b) || a.rank - b.rank;
  });

  const afkCount = state.afkCount ?? rows.filter((p) => p.connected && p.afk).length;
  const offlineCount = state.offlineCount ?? rows.filter((p) => !p.connected).length;
  const afkPill = document.getElementById('afk-pill');
  const offPill = document.getElementById('offline-pill');
  const btnKickOff = document.getElementById('btn-kick-offline');
  if (afkPill) {
    afkPill.textContent = `AFK: ${afkCount}`;
    afkPill.classList.toggle('hidden', afkCount === 0);
  }
  if (offPill) {
    offPill.textContent = `OFFLINE: ${offlineCount}`;
    offPill.classList.toggle('hidden', offlineCount === 0);
  }
  if (btnKickOff) {
    btnKickOff.classList.toggle('hidden', offlineCount === 0);
  }

  rosterEl.innerHTML = rows.length
    ? rows
        .map((p) => {
          const badges = [];
          if (!p.connected) badges.push('<span class="status-pill danger">OFFLINE</span>');
          else if (p.afk) badges.push(`<span class="status-pill warn">AFK · ${p.missedActions}x</span>`);
          else badges.push('<span class="status-pill ok">ONLINE</span>');
          if (p.isBot) badges.push('<span class="status-pill muted">BOT</span>');
          if (p.isVip) badges.push('<span class="status-pill ok">VIP</span>');
          return `
          <div class="list-item ${!p.connected ? 'is-offline' : p.afk ? 'is-afk' : ''}">
            <div class="roster-row-info">
              <span>#${p.rank} <strong>${esc(p.name)}</strong> · ${p.role} · <span class="score-val">$${p.score}</span></span>
              <span class="roster-badges">${badges.join('')}</span>
            </div>
            <div style="display:flex;gap:6px;">
              ${p.isVip ? '' : `<button class="btn sm" data-vip="${esc(p.id)}">MAKE VIP</button>`}
              <button class="btn danger sm" data-kick="${esc(p.id)}">KICK</button>
            </div>
          </div>`;
        })
        .join('')
    : '<div class="hint">Waiting for players to join…</div>';

  for (const btn of rosterEl.querySelectorAll('[data-vip]')) {
    btn.addEventListener('click', () => send('HOST_COMMAND', { cmd: 'SET_VIP', playerId: btn.dataset.vip }));
  }
  for (const btn of rosterEl.querySelectorAll('[data-kick]')) {
    btn.addEventListener('click', () => send('HOST_COMMAND', { cmd: 'KICK', playerId: btn.dataset.kick }));
  }
}

elPinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  connect(elPinInput.value.trim());
});

elBtnLan.addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: 'SET_HOSTING_MODE', mode: 'lan' });
});
elBtnInternet.addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: 'SET_HOSTING_MODE', mode: 'internet' });
});
elBtnLock.addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: 'SET_LOBBY_LOCK', locked: !state?.lobbyLocked });
});
elBtnCopyJoin.addEventListener('click', async () => {
  const url = state?.hosting?.joinUrl;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    elBtnCopyJoin.textContent = 'COPIED!';
    setTimeout(() => { elBtnCopyJoin.textContent = 'COPY LINK'; }, 1500);
  } catch {
    showDashError('Copy failed. Select and copy the URL manually.');
  }
});

document.getElementById('btn-start').addEventListener('click', () => send('HOST_COMMAND', { cmd: 'START_GAME' }));
document.getElementById('btn-play-again')?.addEventListener('click', () => send('HOST_COMMAND', { cmd: 'PLAY_AGAIN' }));
for (const presetBtn of document.querySelectorAll('[data-bot-preset]')) {
  presetBtn.addEventListener('click', () => {
    document.getElementById('bot-count-inp').value = presetBtn.dataset.botPreset;
  });
}
document.getElementById('btn-spawn-bots')?.addEventListener('click', () => {
  const count = Number(document.getElementById('bot-count-inp').value || 15);
  send('HOST_COMMAND', { cmd: 'SPAWN_BOTS', count });
});
document.getElementById('btn-clear-bots')?.addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: 'CLEAR_BOTS' });
});
document.getElementById('btn-kick-offline')?.addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: 'KICK_OFFLINE' });
});
document.getElementById('btn-pause').addEventListener('click', () => {
  send('HOST_COMMAND', { cmd: state?.paused ? 'RESUME' : 'PAUSE' });
});
document.getElementById('btn-extend').addEventListener('click', () => send('HOST_COMMAND', { cmd: 'EXTEND_TIMER', seconds: 15 }));
document.getElementById('btn-skip').addEventListener('click', () => send('HOST_COMMAND', { cmd: 'SKIP_PHASE' }));
document.getElementById('btn-save-settings').addEventListener('click', () => {
  const audRaw = document.getElementById('s-aud').value;
  send('HOST_COMMAND', {
    cmd: 'UPDATE_SETTINGS',
    settings: {
      targetGroupSize: Number(document.getElementById('s-pod').value),
      stage2Threshold: Number(document.getElementById('s-thresh').value),
      stage2Brackets: Number(document.getElementById('s-brackets').value),
      audienceWeight: audRaw === 'classic' ? 'classic' : Number(audRaw),
      language: document.getElementById('s-lang').value,
      sfxOnly: document.getElementById('s-sfx-only').checked,
      maxConnections: Number(document.getElementById('s-max-conn').value),
      familyFriendly: document.getElementById('s-family').checked,
    },
  });
});

if (currentPin) connect(currentPin);
